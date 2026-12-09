# Troubleshooting

Back to the [guide index](README.md).

**The app cannot connect.**
- The pedal accepts one connection at a time. Quit VoidX-Control (and any other copy of this app, or `stompctl`) first.
- USB is available in the desktop app only.
- Wi-Fi: the pedal and your computer or iPad must be on the same network. On iPadOS, allow Local Network access when asked. If the pedal is not found, type its address as `host:port`.
- The pedal can take up to 30 seconds to be found again after a disconnect. Release builds scan Bluetooth from the start; other builds only when you tick *Also look over Bluetooth* on the connect screen.
- Bluetooth: allow Bluetooth access the first time the system asks. Bluetooth is not built for Android, and the browser build only offers the demo.

**A connection fails and I do not know why.** Turn on **Diagnostics** (the connect screen's *Having trouble connecting?*, or Settings > About), try to connect again, then **Copy log** or **Save log** and send it with your report. The log is kept in memory and never records the licence, `key`, `pwd`, Wi-Fi details or the device ID. See [Settings](settings-midi.md#about-updates-and-diagnostics).

**I want to switch from USB to Wi-Fi or Bluetooth without disconnecting.** The USB, Wi-Fi and Bluetooth icons in the bottom bar show which one is in use and what else was found; click one to switch. A pedal that is not found, or a transport the platform does not support, is greyed out.

**The pedal is on firmware 2.5.3.** Replies from 2.5.3 start with a `token` line, which the app now drops before reading them. This has not been tried on a 2.5.3 pedal, so a diagnostics log would be welcome if something looks wrong.

**I can see everything but cannot change anything.** Editing is locked. Press the padlock at the bottom right to unlock it. Live mode locks it while it is open and restores it when you leave.

**A change was refused, with a message about the pedal.** Some writes are only allowed in the demo and simulator until they have been tried on a real pedal, such as choosing amp captures and applying a snapshot. The message names the reason. [Known limits](limits.md) lists what is allowed.

**Changes from the MIDI bridge disappeared.** That is by design: the bridge never saves. Choosing a preset again brings back what is stored. Use **Save** to keep an edit.

**macOS says the app cannot be opened, or Windows shows SmartScreen.** The builds may not be code-signed. On macOS, right-click the app and choose **Open**. On Windows, choose **More info**, then **Run anyway**.

**TONE3000 will not sign in.** Sign-in opens tone3000.com in your web browser and the app waits for it. If it stays on "waiting" after you closed that tab, start the sign-in again; a new attempt ends the old one. A build without a TONE3000 key cannot browse at all. Real TONE3000 sign-in has not been tried end to end; see [Captures and IRs](models-irs.md).

**A MIDI controller moves nothing in the bridge.** Check that its port is ticked and that you pressed **Start** (a port plugged in afterwards is picked up at the next Start), that a rule matches its channel and CC (press **Learn** and move it), and that editing is unlocked. Two controllers on the same channel and CC cannot be told apart; give each its own channel.

**The Library does not remember my snapshots.** They are stored in the browser storage of the app on this computer and are not sent to the pedal. If that storage is full the app says so; export snapshots to files and delete some.
