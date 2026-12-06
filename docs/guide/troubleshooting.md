# Troubleshooting

Back to the [guide index](README.md).

**The app cannot connect.**
- The pedal accepts one connection at a time. Quit VoidX-Control (and any other copy of this app, or `stompctl`) first.
- USB is available in the desktop app only.
- Wi-Fi: the pedal and your computer or iPad must be on the same network. On iPadOS, allow Local Network access when asked. If the pedal is not found, type its address as `host:port`.
- Bluetooth: allow Bluetooth access the first time the system asks. Bluetooth is not built for Android, and the browser build only offers the demo.

**I can see everything but cannot change anything.** Editing is locked. Press the padlock at the bottom right to unlock it. Live mode locks it while it is open and restores it when you leave.

**A change was refused, with a message about the pedal.** Some writes are only allowed in the demo and simulator until they have been tried on a real pedal, such as choosing amp models and applying a snapshot. The message names the reason. [Known limits](limits.md) lists what is allowed.

**Changes from the MIDI bridge disappeared.** That is by design: the bridge never saves. Choosing a preset again brings back what is stored. Use **Save** to keep an edit.

**macOS says the app cannot be opened, or Windows shows SmartScreen.** The builds may not be code-signed. On macOS, right-click the app and choose **Open**. On Windows, choose **More info**, then **Run anyway**.

**TONE3000 will not sign in.** Sign-in opens in a window of the app. If it stays on "waiting" after you closed that window, start the sign-in again; a new attempt ends the old one. Real TONE3000 sign-in has not been tried end to end; see [Models and IRs](models-irs.md).

**The Library does not remember my snapshots.** They are stored in the browser storage of the app on this computer and are not sent to the pedal. If that storage is full the app says so; export snapshots to files and delete some.
