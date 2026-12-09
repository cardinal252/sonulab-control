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
- **Rename a preset** (VoidX lists every slot, Empty ones with a pencil, and has up/down arrows and a delete): the exact write for a rename and for the pencil on an Empty slot (create is known to be save as and delete a blank `dwrite`, both in protocol.md; reorder is `dmove`). Use the recording proxy below (`stompsim --forward`) against the real pedal, one action at a time. Any real write to stored presets needs the user's go-ahead (write-policy.md).

- **Models and IRs on the pedal** (needed for the manager in [tone3000.md](tone3000.md)): in VoidX, with the proxy below on the real pedal, one action at a time, a pause between each: (1) add a small throwaway `.nam` to an empty slot of a model list; (2) add a `.wav` IR to an empty IR slot; (3) rename one; (4) delete one; (5) reorder one if VoidX can. Before and after each, `stompctl tree root > before.txt` / `after.txt` and `diff` (quit VoidX and the proxy first: one client at a time). **Done:** the wire format of a model and an IR upload against the fake pedal (2026-12-06, [protocol.md](protocol.md), "Adding a model or IR"), and one IR and one model uploaded to empty slots of the REAL pedal through the proxy over USB (2026-12-06; the pedal acknowledged every chunk and listed both names). **Still to do:** the real pedal's answer to a name clash and a full slot, when the slot appears in the list, the same model uploaded twice, a tiny hand-made `.nam`, and a 44.1 kHz, a stereo and a very short IR, with the SOURCE FILES kept (the first model and IR pair is decoded; see protocol.md), and a rename, a delete and a reorder of a model or IR. Note the verbs and their order, chunk sizes, the lists' `size` and `chunk` fields (`root\nam_amp`, `root\nam_drive`, `root\ir_list`), how a name is set (32-byte limit?), progress or status nodes, and whether anything goes over a channel other than this one. Run it against `stompsim` first to see the verbs, then the proxy for what the real pedal answers.

## Capture recipe: delete, reorder and copy-off for models and IRs
Use the proxy below on the real pedal, with a throwaway model and a throwaway IR you added for this (never your only copy of anything). One action at a time, a pause of about five seconds between, and note the clock time of each so the log can be matched.
1. Quit this app and `stompctl`. Start the proxy (`--forward usb`), announce it, pick "Proxy Stomp" in VoidX.
2. In VoidX's model list: **delete** the throwaway model; then do the same in the IR list.
3. **Reorder**: move one entry up or down, if VoidX has arrows or drag for models and IRs (it may not; say so if not).
4. **Copy off the pedal**: look for any download, export, save-to-computer or share action on a model or IR. If VoidX has none, then this cannot be done with that protocol as far as VoidX shows, and nothing more is needed.
5. Stop the proxy, keep `traces/capture.log`, and run `stompctl tree root > after.txt` to compare the lists with what they were before.
The log's `>> DWRITE` and `>> WRITE` lines for steps 2 and 3 are what the app needs (a blank record for delete, like presets? a `dmove`?).

## Recording what VoidX sends to the REAL pedal (proxy)
The fake pedal accepts anything, so it cannot show what the real one needs (save as, found 2026-12-05: the plain "save with a new name" write that VoidX sent to the fake did nothing on the pedal). `stompsim --forward HOST:PORT` is a recording proxy: VoidX talks to it, every request goes to the real pedal unchanged, the pedal's answers go back, and the requests (not the reads) and the first line of each answer are logged. Anything under `root\sys` is logged as `<redacted: system area>`. It really writes to the pedal, so only do what you would do in VoidX anyway, and the pedal must be reachable from the proxy: `--forward usb` (or a serial port path) for USB, or `HOST:PORT` for a pedal on Wi-Fi.
```bash
./target/debug/stompsim --port 5556 --forward usb              # terminal 1 (or HOST:PORT from `stompctl scan`)
dns-sd -P voidxPROXY1 _http._tcp local 5556 fakeproxy.local 127.0.0.1 id=voidx name="Proxy Stomp" MAC=02:00:00:00:00:02   # terminal 2
```
Pick "Proxy Stomp" in VoidX, do one action at a time, then read `traces/capture.log`. Quit the app and `stompctl` first: the pedal takes one client at a time.

**Captured (delete, 2026-12-05):** VoidX deleting a middle preset is one `dwrite` of a blank record (see protocol.md); it is now the app's delete. Reorder (`dmove`) was captured the same day (see protocol.md), as were save as, Clear Chain and Wi-Fi join (2026-12-05) and an IR and a model upload (2026-12-06). Still open: a preset rename, F1-F4 assignment, model upload footer (write-policy.md, "Simulator only"). The proxy logs `dwrite` and writes; its log markers are `>> WRITE`, `>> DWRITE`, `>> TOKEN` and `!! UNHANDLED`.

**Firmware update (never captured):** see [firmware-update-capture.md](firmware-update-capture.md) for the staged plan (fake pedal first, then the proxy on a same-version re-flash). Do not send `supd`/`upd` to a real pedal outside that plan.
