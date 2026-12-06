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

## Still to capture (not yet seen)
Do each one ALONE against `stompsim`, then read `traces/capture.log` for `!! UNHANDLED` and `>> WRITE` lines.
- **F1-F4 assignment**: on VoidX (or on the real pedal with `stompctl tree root > before.txt`, change one knob's assignment on the pedal, `stompctl tree root > after.txt`, `diff`): long-press a knob and pick another parameter. Note which node changed (a `lnk` value? something under `root\app\output\pst`?) and whether it is per preset.
- **Create, rename and delete a preset** (VoidX lists every slot, Empty ones with a pencil, and has up/down arrows and a delete): the exact write for the pencil on an Empty slot, for a rename, and for delete, and whether the content goes through `dwrite`. Use the recording proxy below (`stompsim --forward`) against the real pedal, one action at a time; the app's own save-with-a-new-name write was NOT taken by the real pedal. Read-only first; any real write to stored presets needs the user's go-ahead (write-policy.md).

- **Models and IRs on the pedal** (needed for the manager in [tone3000.md](tone3000.md)): in VoidX, with the proxy below on the real pedal, one action at a time, a pause between each: (1) add a small throwaway `.nam` to an empty slot of a model list; (2) add a `.wav` IR to an empty IR slot; (3) rename one; (4) delete one; (5) reorder one if VoidX can. Before and after each, `stompctl tree root > before.txt` / `after.txt` and `diff` (quit VoidX and the proxy first: one client at a time). **Done against the fake pedal (2026-12-06):** the wire format of a model and an IR upload is in [protocol.md](protocol.md) ("Adding a model or IR"). **Still to do:** the same through the proxy to the REAL pedal (what it answers, when the slot appears, name clashes, a full slot), the same model uploaded twice, a tiny hand-made `.nam`, and a 44.1 kHz, a stereo and a very short IR, with the SOURCE FILES kept (the first model and IR pair is decoded; see protocol.md), and a rename, a delete and a reorder of a model or IR. Note the verbs and their order, chunk sizes, the lists' `size` and `chunk` fields (`root\nam_amp`, `root\nam_drive`, `root\ir_list`), how a name is set (32-byte limit?), progress or status nodes, and whether anything goes over a channel other than this one. Run it against `stompsim` first to see the verbs, then the proxy for what the real pedal answers.

## Recording what VoidX sends to the REAL pedal (proxy)
The fake pedal accepts anything, so it cannot show what the real one needs (save as, found 2026-12-05: the plain "save with a new name" write that VoidX sent to the fake did nothing on the pedal). `stompsim --forward HOST:PORT` is a recording proxy: VoidX talks to it, every request goes to the real pedal unchanged, the pedal's answers go back, and the requests (not the reads) and the first line of each answer are logged. Anything under `root\sys` is logged as `<redacted: system area>`. It really writes to the pedal, so only do what you would do in VoidX anyway, and the pedal must be on Wi-Fi.
```bash
./target/debug/stompsim --port 5556 --forward usb              # terminal 1 (or HOST:PORT from `stompctl scan`)
dns-sd -P voidxPROXY1 _http._tcp local 5556 fakeproxy.local 127.0.0.1 id=voidx name="Proxy Stomp" MAC=02:00:00:00:00:02   # terminal 2
```
Pick "Proxy Stomp" in VoidX, do one action at a time, then read `traces/capture.log`. Quit the app and `stompctl` first: the pedal takes one client at a time.

**Captured (delete, 2026-12-05):** VoidX deleting a middle preset is one `dwrite` of a blank record (see protocol.md); it is now the app's delete. Reorder (`dmove`) was captured the same day (see protocol.md). Next to capture: anything else on the unconfirmed list in write-policy.md.
