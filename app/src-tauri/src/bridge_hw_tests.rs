// Hardware-only tests for bridge.rs (real MIDI loopback, real pedal); all #[ignore]d, included into its test module
// and left out of the coverage numbers (scripts/coverage-rust.sh).
    /// The loopback tests share one OS MIDI port, so they must not overlap.
    static LOOPBACK: Mutex<()> = Mutex::new(());

    /// Real MIDI through the OS: send a CC to a loopback port (macOS: the IAC Driver bus, which must be enabled in
    /// Audio MIDI Setup) and see the bridge write the parameter. Skipped by default: CI machines have no MIDI ports.
    /// Run with `cargo test -p stompstation-control -- --ignored loopback`.
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    #[test]
    #[ignore = "needs a loopback MIDI port (macOS IAC Driver)"]
    fn loopback_a_real_cc_through_the_os_moves_the_parameter() {
        let _one = LOOPBACK.lock().unwrap_or_else(|e| e.into_inner());
        let port = input_names()
            .unwrap()
            .into_iter()
            .find(|n| n.to_lowercase().contains("iac"))
            .expect("no IAC port");
        let (shared, st) = (Arc::new(Shared::default()), state(true));
        shared.set_rules(vec![rule(40, "root\\app\\delay\\fdbk", 0.0, 100.0)]);
        let _conn = connect(&port, shared.clone()).unwrap();
        let out = midir::MidiOutput::new("bridge-test").unwrap();
        let p = out
            .ports()
            .into_iter()
            .find(|p| out.port_name(p).is_ok_and(|n| n == port))
            .unwrap();
        let mut o = out.connect(&p, "bridge-test-out").unwrap();
        o.send(&[0xB0, 40, 64]).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        assert!(run(&shared, &st)
            .iter()
            .any(|o| matches!(o, Out::Changes(_))));
        let v = value(&st, "root\\app\\delay\\fdbk").as_f64().unwrap();
        assert!((v - 100.0 * 64.0 / 127.0).abs() < 0.01, "{v}");
    }

    /// The whole chain on this computer, with the simulated pedal standing in for the real one: a burst of five CCs
    /// through the OS MIDI loopback, the 20 ms worker loop, and the preset-change rule. Needs the IAC Driver.
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    #[test]
    #[ignore = "needs a loopback MIDI port (macOS IAC Driver)"]
    fn loopback_a_burst_of_five_ccs_lands_quickly_and_a_preset_change_drops_what_waits() {
        let _one = LOOPBACK.lock().unwrap_or_else(|e| e.into_inner());
        let port = input_names()
            .unwrap()
            .into_iter()
            .find(|n| n.to_lowercase().contains("iac"))
            .expect("no IAC port");
        let (shared, st) = (Arc::new(Shared::default()), state(true));
        let targets = [
            "root\\app\\delay\\fdbk",
            "root\\app\\delay\\mix",
            "root\\app\\reverb\\mix",
            "root\\app\\reverb\\decay",
            "root\\app\\chorus\\depth",
        ];
        shared.set_rules(
            targets
                .iter()
                .enumerate()
                .map(|(i, t)| rule(40 + i as u8, t, 0.0, 100.0))
                .collect(),
        );
        let _conn = connect(&port, shared.clone()).unwrap();
        let out = midir::MidiOutput::new("bridge-test").unwrap();
        let p = out
            .ports()
            .into_iter()
            .find(|p| out.port_name(p).is_ok_and(|n| n == port))
            .unwrap();
        let mut o = out.connect(&p, "bridge-test-out").unwrap();
        let before: Vec<f64> = targets
            .iter()
            .map(|t| value(&st, t).as_f64().unwrap())
            .collect();

        // the worker loop, as `spawn_worker` runs it
        let tick = |ms: u64| {
            std::thread::sleep(Duration::from_millis(ms));
            run(&shared, &st)
        };
        let t0 = std::time::Instant::now();
        for i in 0..5u8 {
            o.send(&[0xB0, 40 + i, 127]).unwrap(); // all at once
        }
        let mut written = 0;
        while written < 5 && t0.elapsed() < Duration::from_secs(2) {
            for out in tick(20) {
                if let Out::Changes(c) = out {
                    written += c.len();
                }
            }
        }
        let took = t0.elapsed();
        assert_eq!(written, 5, "all five parameters written");
        assert!(took < Duration::from_millis(500), "burst took {took:?}");
        for (t, b) in targets.iter().zip(&before) {
            assert_ne!(value(&st, t).as_f64().unwrap(), *b, "{t} moved");
        }
        eprintln!("burst of 5 CCs written in {took:?}");

        // a CC that is still waiting when the preset changes is never written
        let held = value(&st, targets[0]);
        o.send(&[0xB0, 40, 0]).unwrap();
        std::thread::sleep(Duration::from_millis(100)); // received, not flushed
        shared.clear(); // what `select_preset` does first
        assert!(tick(40).iter().all(|o| !matches!(o, Out::Changes(_))));
        assert_eq!(value(&st, targets[0]), held);
    }

    /// REAL PEDAL over USB (nothing else may be connected to it): a CC through the OS loopback moves reverb mix on the
    /// pedal, timed, and the original value is always put back. Run: `cargo test -- --ignored real_pedal --nocapture`.
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    #[test]
    #[ignore = "writes to a real pedal on USB and needs the IAC Driver"]
    fn real_pedal_a_cc_through_the_os_moves_reverb_mix_and_it_is_put_back() {
        use stomp_core::serial::SerialTransport;
        let _one = LOOPBACK.lock().unwrap_or_else(|e| e.into_inner());
        let mix = "root\\app\\reverb\\mix";
        let mut client: Client<crate::Boxed> = Client::new(Box::new(
            SerialTransport::open_first().expect("no pedal on USB"),
        ));
        let tree = client.browse("root\\app\\reverb").unwrap();
        let original = tree.get(mix).unwrap().value.clone();
        let st = AppState(Mutex::new(Some(Session {
            client,
            tree,
            source: "usb".into(),
            editing: true,
            broken: false,
        })));
        let restore = |st: &AppState| {
            let mut g = st.0.lock().unwrap();
            let s = g.as_mut().unwrap();
            s.client
                .write_checked(&mut s.tree, mix, &original)
                .expect("restore");
        };
        let port = input_names()
            .unwrap()
            .into_iter()
            .find(|n| n.to_lowercase().contains("iac"))
            .expect("no IAC port");
        let shared = Arc::new(Shared::default());
        shared.set_rules(vec![rule(40, mix, 0.0, 100.0)]);
        let _conn = connect(&port, shared.clone()).unwrap();
        let out = midir::MidiOutput::new("bridge-test").unwrap();
        let p = out
            .ports()
            .into_iter()
            .find(|p| out.port_name(p).is_ok_and(|n| n == port))
            .unwrap();
        let mut o = out.connect(&p, "bridge-test-out").unwrap();

        let mut result = Vec::new();
        for cc_value in [127u8, 0, 64] {
            let t0 = std::time::Instant::now();
            o.send(&[0xB0, 40, cc_value]).unwrap();
            let mut err = None;
            let mut wrote = false;
            while !wrote && t0.elapsed() < Duration::from_secs(2) {
                std::thread::sleep(Duration::from_millis(20));
                for out in run(&shared, &st) {
                    match out {
                        Out::Changes(_) => wrote = true,
                        Out::Error(e) => err = Some(e),
                        _ => {}
                    }
                }
            }
            result.push((cc_value, t0.elapsed(), wrote, err, value(&st, mix)));
        }
        restore(&st);
        let after = value(&st, mix);
        for (cc, took, wrote, err, v) in &result {
            eprintln!("CC {cc} -> reverb mix {v} on the pedal in {took:?} (written: {wrote}, error: {err:?})");
        }
        eprintln!("restored: {after} (was {original})");
        assert_eq!(after, original);
        assert!(result.iter().all(|r| r.2 && r.3.is_none()), "{result:?}");
        assert!(result[0].4.as_f64().unwrap() > result[1].4.as_f64().unwrap());
    }
