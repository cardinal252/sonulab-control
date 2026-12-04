# Capturing how VoidX edits the pedal (safe, no hardware)

`stompsim` is a fake StompStation on `127.0.0.1:5555` that accepts any write and logs every
request to `traces/capture.log` (git-ignored). VoidX discovers it through an mDNS announcement.

```bash
cargo build -p stompsim && ./target/debug/stompsim            # terminal 1
dns-sd -P voidxFAKE01 _http._tcp local 5555 fakestomp.local 127.0.0.1 \
  id=voidx name="Fake Stomp" MAC=02:00:00:00:00:01            # terminal 2 (announce)
tail -f traces/capture.log                                    # terminal 3
```

Then in VoidX pick the "Fake Stomp" device and, ONE action at a time with a pause between,
do the checklist below. Lines starting `>> WRITE` are accepted writes, `!! UNHANDLED` are
verbs the fake does not implement yet (their exact text is what we need).

Checklist: 1) toggle a block on/off; 2) change one slider; 3) change a dropdown;
4) drag a block to a new slot; 5) remove a block; 6) add a block to an empty slot;
7) switch preset; 8) rename a preset; 9) save a preset; 10) reorder presets.
