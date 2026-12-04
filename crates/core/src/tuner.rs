//! Frequency to note conversion for the tuner display.

const NAMES: [&str; 12] = [
    "C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B",
];

/// The note nearest to a frequency, and how far off it is.
#[derive(Debug, Clone, PartialEq)]
pub struct NoteReading {
    /// MIDI note number (A4 = 69).
    pub midi: i32,
    pub name: &'static str,
    /// Scientific pitch octave (A4 -> 4).
    pub octave: i32,
    /// Offset from the note in cents, -50..=50, fractional.
    pub cents: f64,
}

/// `ref_hz` is the frequency of A4 (432..448 on the pedal). `None` for silence or garbage.
pub fn note_from_freq(freq: f64, ref_hz: f64) -> Option<NoteReading> {
    if !(freq.is_finite() && freq > 0.0 && ref_hz.is_finite() && ref_hz > 0.0) {
        return None;
    }
    let semis = 12.0 * (freq / ref_hz).log2() + 69.0;
    let midi = semis.round() as i32;
    Some(NoteReading {
        midi,
        name: NAMES[midi.rem_euclid(12) as usize],
        octave: midi.div_euclid(12) - 1,
        cents: (semis - midi as f64) * 100.0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn freq(midi: i32, cents: f64, refhz: f64) -> f64 {
        refhz * 2f64.powf((midi as f64 - 69.0 + cents / 100.0) / 12.0)
    }

    #[test]
    fn reference_notes() {
        let a = note_from_freq(440.0, 440.0).unwrap();
        assert_eq!((a.name, a.octave, a.midi), ("A", 4, 69));
        assert!(a.cents.abs() < 1e-9);
        let e2 = note_from_freq(82.41, 440.0).unwrap();
        assert_eq!((e2.name, e2.octave), ("E", 2));
        let c4 = note_from_freq(261.63, 440.0).unwrap();
        assert_eq!((c4.name, c4.octave), ("C", 4));
    }

    #[test]
    fn every_octave_and_every_reference_pitch() {
        for refhz in (432..=448).step_by(2) {
            let refhz = refhz as f64;
            for midi in 24..=96 {
                for cents in [-40.0, -4.0, 0.0, 12.5, 40.0] {
                    let r = note_from_freq(freq(midi, cents, refhz), refhz).unwrap();
                    assert_eq!(r.midi, midi, "ref {refhz} midi {midi} cents {cents}");
                    assert_eq!(r.name, NAMES[(midi % 12) as usize]);
                    assert_eq!(r.octave, midi / 12 - 1);
                    assert!((r.cents - cents).abs() < 1e-6);
                }
            }
        }
    }

    #[test]
    fn a_reference_shifts_the_cents() {
        // 440 Hz against A=442 is about 7.85 cents flat
        let r = note_from_freq(440.0, 442.0).unwrap();
        assert_eq!(r.name, "A");
        assert!((r.cents + 7.85).abs() < 0.01);
    }

    #[test]
    fn silence_and_garbage_give_nothing() {
        for f in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert!(note_from_freq(f, 440.0).is_none());
        }
        assert!(note_from_freq(440.0, 0.0).is_none());
    }
}
