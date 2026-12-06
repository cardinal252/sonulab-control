//! MIDI bridge rules: what a control change from a MIDI source should do to a parameter. No I/O here: the
//! desktop app listens on an OS MIDI port and writes the result with the ordinary checked write, so a bridged change
//! is a live change of the working preset exactly like moving a slider (never stored unless the user saves).
//! This is not the pedal's own controller mapping (`Client::assign_controller`), which works without a computer but
//! is limited to 6 CCs with 3 links each; a bridge rule can point any CC at any parameter.

use crate::error::{Error, Result};
use crate::node::{is_protected_path, Kind, Tree};
use crate::policy::{is_controller_path, TUNER_ON};
use serde_json::{json, Value};

/// One mapping: control change `cc` (on `channel` 1-16, or any channel) drives `target` over `min..max` percent of
/// the parameter's range (min above max inverts it).
#[derive(Debug, Clone, PartialEq)]
pub struct BridgeRule {
    pub channel: Option<u8>,
    pub cc: u8,
    pub target: String,
    pub min: f64,
    pub max: f64,
}

/// A control change from raw MIDI bytes: `(channel 1-16, cc, value)`. Anything else (notes, program changes, clock,
/// running status, a short message) is `None`.
pub fn parse_cc(msg: &[u8]) -> Option<(u8, u8, u8)> {
    match msg {
        [s, cc, v] if s & 0xF0 == 0xB0 && *cc < 128 && *v < 128 => Some(((s & 0x0F) + 1, *cc, *v)),
        _ => None,
    }
}

impl BridgeRule {
    pub fn matches(&self, channel: u8, cc: u8) -> bool {
        self.cc == cc && self.channel.is_none_or(|c| c == channel)
    }
}

/// Whether a rule may be used with this tree: a known, writable float or enum under `root\app` (or the global
/// tuner on/off switch), never a controller, the router or the preset node; a real CC; a 0-100 percent range.
pub fn validate_rule(tree: &Tree, r: &BridgeRule) -> Result<()> {
    let bad = |why: &str| Err(Error::Rejected(format!("{}: {why}", r.target)));
    if r.cc > 127 || r.channel.is_some_and(|c| !(1..=16).contains(&c)) {
        return Err(Error::Rejected(
            "CC must be 0 to 127 and the channel 1 to 16".into(),
        ));
    }
    if ![r.min, r.max]
        .iter()
        .all(|x| x.is_finite() && (0.0..=100.0).contains(x))
    {
        return Err(Error::Rejected(
            "the range goes from 0 to 100 percent".into(),
        ));
    }
    let t = r.target.as_str();
    let app_param = t.starts_with("root\\app\\")
        && !t.starts_with("root\\app\\router")
        && !t.starts_with("root\\app\\preset");
    if !(app_param || t == TUNER_ON) || is_controller_path(t) || is_protected_path(t) {
        return bad("not a parameter the bridge may change");
    }
    match tree.get(t) {
        Some(n)
            if !n.is_read_only() && matches!(n.kind, Kind::Float { .. } | Kind::Enum { .. }) =>
        {
            Ok(())
        }
        Some(_) => bad("not a writable parameter"),
        None => bad("unknown parameter"),
    }
}

/// The value to write for CC `value` (0-127): a float over its range, an ON/OFF switch at halfway, any other enum
/// spread evenly over its options.
pub fn rule_value(tree: &Tree, r: &BridgeRule, value: u8) -> Result<Value> {
    validate_rule(tree, r)?;
    let frac = (r.min + (r.max - r.min) * (f64::from(value.min(127)) / 127.0)) / 100.0;
    match tree.get(&r.target).map(|n| &n.kind) {
        Some(Kind::Float { min, max, .. }) => Ok(json!(min + (max - min) * frac)),
        Some(Kind::Enum { options, .. })
            if options.iter().any(|o| o == "ON") && options.iter().any(|o| o == "OFF") =>
        {
            Ok(json!(if frac >= 0.5 { "ON" } else { "OFF" }))
        }
        Some(Kind::Enum { options, .. }) if !options.is_empty() => {
            let i = ((frac * options.len() as f64) as usize).min(options.len() - 1);
            Ok(json!(options[i]))
        }
        _ => Err(Error::Rejected(format!("{}: cannot be set", r.target))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FX: &str = include_str!("../../../tests/fixtures/pro_tree.txt");
    fn tree() -> Tree {
        Tree::from_browse(FX).unwrap()
    }
    fn rule(target: &str, min: f64, max: f64) -> BridgeRule {
        BridgeRule {
            channel: Some(1),
            cc: 40,
            target: target.into(),
            min,
            max,
        }
    }

    #[test]
    fn only_control_changes_are_read_from_midi_bytes() {
        assert_eq!(parse_cc(&[0xB0, 40, 127]), Some((1, 40, 127)));
        assert_eq!(parse_cc(&[0xBF, 1, 0]), Some((16, 1, 0)));
        for other in [
            &[0xC0u8, 5][..],
            &[0x90, 60, 100],
            &[0xF8],
            &[0xB0, 40],
            &[0xB0, 200, 1],
            &[0xB0, 1, 200],
            &[],
        ] {
            assert_eq!(parse_cc(other), None, "{other:?}");
        }
    }

    #[test]
    fn a_rule_matches_its_cc_on_its_channel_or_on_any() {
        let mut r = rule("root\\app\\reverb\\mix", 0.0, 100.0);
        assert!(r.matches(1, 40) && !r.matches(2, 40) && !r.matches(1, 41));
        r.channel = None;
        assert!(r.matches(9, 40));
    }

    #[test]
    fn floats_scale_over_the_percent_range_and_can_be_inverted() {
        let t = tree();
        let mix = "root\\app\\delay\\fdbk"; // 0..100
        let v = |r: &BridgeRule, x| rule_value(&t, r, x).unwrap().as_f64().unwrap();
        let full = rule(mix, 0.0, 100.0);
        assert_eq!((v(&full, 0), v(&full, 127)), (0.0, 100.0));
        let part = rule(mix, 20.0, 60.0);
        assert_eq!((v(&part, 0), v(&part, 127)), (20.0, 60.0));
        let inv = rule(mix, 100.0, 0.0);
        assert_eq!((v(&inv, 0), v(&inv, 127)), (100.0, 0.0));
        // a parameter with its own range (reverb mix is 0..1)
        assert_eq!(v(&rule("root\\app\\reverb\\mix", 0.0, 100.0), 127), 1.0);
    }

    #[test]
    fn switches_flip_at_halfway_and_other_enums_are_spread_over_their_options() {
        let t = tree();
        let sw = rule("root\\app\\gate\\on_off", 0.0, 100.0);
        assert_eq!(rule_value(&t, &sw, 63).unwrap(), "OFF");
        assert_eq!(rule_value(&t, &sw, 64).unwrap(), "ON");
        let mode = rule("root\\app\\reverb\\mode", 0.0, 100.0);
        let first = rule_value(&t, &mode, 0).unwrap();
        let last = rule_value(&t, &mode, 127).unwrap();
        assert_ne!(first, last);
        let Some(Kind::Enum { options, .. }) =
            t.get("root\\app\\reverb\\mode").map(|n| n.kind.clone())
        else {
            panic!()
        };
        assert_eq!(
            (first, last),
            (json!(options[0]), json!(options[options.len() - 1]))
        );
    }

    #[test]
    fn the_tuner_switch_is_a_global_target_on_at_127_off_at_0() {
        let t = tree();
        let r = rule(TUNER_ON, 0.0, 100.0);
        assert!(validate_rule(&t, &r).is_ok());
        assert_eq!(rule_value(&t, &r, 127).unwrap(), json!("ON"));
        assert_eq!(rule_value(&t, &r, 0).unwrap(), json!("OFF"));
        // a tree without the node (older firmware) refuses it instead of sending something else
        assert!(validate_rule(&Tree::default(), &r).is_err());
    }

    #[test]
    fn rules_that_could_do_harm_or_make_no_sense_are_refused() {
        let t = tree();
        for (r, why) in [
            (rule("root\\sys\\key", 0.0, 100.0), "sys"),
            (rule("root\\app\\router", 0.0, 100.0), "router"),
            (rule("root\\app\\preset", 0.0, 100.0), "preset"),
            (
                rule("root\\app\\output\\pst\\ctl1\\opt1_address", 0.0, 100.0),
                "controller",
            ),
            (
                rule("root\\settings\\tuner\\tuner\\ref", 0.0, 100.0),
                "outside the app tree",
            ),
            (
                rule("root\\settings\\tuner\\tuner\\lvl", 0.0, 100.0),
                "read-only tuner level",
            ),
            (rule("root\\app\\nope\\x", 0.0, 100.0), "unknown"),
            (rule("root\\app\\reverb", 0.0, 100.0), "a folder"),
            (rule("root\\app\\reverb\\mix", 0.0, 101.0), "range"),
            (rule("root\\app\\reverb\\mix", f64::NAN, 100.0), "nan"),
            (
                BridgeRule {
                    cc: 128,
                    ..rule("root\\app\\reverb\\mix", 0.0, 100.0)
                },
                "cc",
            ),
            (
                BridgeRule {
                    channel: Some(17),
                    ..rule("root\\app\\reverb\\mix", 0.0, 100.0)
                },
                "channel",
            ),
        ] {
            assert!(validate_rule(&t, &r).is_err(), "{why}");
            assert!(rule_value(&t, &r, 64).is_err(), "{why}");
        }
    }
}
