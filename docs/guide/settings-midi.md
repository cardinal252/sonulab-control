# Settings and MIDI

The pedal's global settings, and controlling it with MIDI. Back to the [guide index](README.md).

Screenshots are from the built-in demo (`pnpm dev`), which runs against the simulated unit.

## Settings

The gear in the toolbar opens the pedal's global settings, grouped by page: Input and output, Controllers, MIDI, Tuner, Chain, Device, Theme and About, plus a **Captures and IRs…** entry that opens the [Captures and IRs](models-irs.md) sheet. They are written to the pedal like any other parameter and need editing unlocked. The Chain page (clear chain, load default, factory reset) is shown only in the demo and simulator, or on a real pedal when **Development features** is on, and the pedal's own protections still refuse those actions.

| Input and output | Controllers |
|---|---|
| ![Settings: input and output](../screenshots/settings-io.png) | ![Settings: controllers](../screenshots/settings-controllers.png) |

![Settings: MIDI address and the control changes the pedal receives](../screenshots/settings-midi.png)

*Input and output* has the two input gains and which inputs are connected, plus headphone mode, ground lift and encoder direction. *Controllers* sets the source (control input or MIDI CC), learn mode and address for each global controller, and calibrates the expression pedal. *MIDI* sets the pedal's MIDI address and lists which control changes (CC) and program changes it receives and what each one does, such as switching a block on or off; the CC and program numbers are read-only on a real pedal until **Development features** is on, and even then the pedal refuses to change them over USB, Bluetooth and Wi-Fi (not confirmed). *Tuner* has the tuner switch, reference pitch and level. *Device* shows how you are connected, lets you join the pedal to a Wi-Fi network, backs up every preset (**Back up whole pedal…**, **Restore from a backup file…**) and opens the Captures and IRs sheet; with Development features on it also has **Whole setup**. *Theme* has the light, dark or system theme, the accent colour, the control style (sliders, dials or faceplates) and the **Language**, and is stored on this computer only and never sent to the pedal:

![Settings: theme, accent colour and control style with a live preview](../screenshots/settings-theme.png)

**Language.** Settings > Theme > Language shows the interface in German, Dutch, Italian, French, Spanish or Czech; *Auto* follows the system language and English is the fallback for any missing text. The translations are machine-made drafts that still need a native speaker's review. Effect, capture and parameter names come from the pedal and are not translated, and this guide and some Rust-side messages are English only. The screenshots in this guide are in English.

## MIDI control

There are two ways to control the pedal with MIDI, and the app helps with both.

**1. MIDI straight into the pedal.** The pedal has its own MIDI input (a 3.5 mm jack, with a 3.5 mm MIDI output beside it) and answers on the MIDI address set on the Settings > MIDI page (the screenshot above). Out of the box it acts on these messages:
- a control change (CC) with value 127 on its channel turns a block on or off (CC 1 to 16), or sets the global volume (CC 20); CC 21 and 22 step to the next and previous preset;
- a program change selects a preset;
- six *controllers* can each listen to one CC from 32 to 127 and move up to three parameters between a minimum and a maximum.

The page lists exactly what your pedal does with each number. To set up a controller, open **Settings > MIDI > Assign a CC to a parameter** (editing must be unlocked): choose the controller and the link (1 to 3), enter the CC (32 to 127), pick the parameter (reverb mix, delay mix, an EQ band, any level or on/off switch), set the min and max percentages and press **Assign**. A controller listens to one CC, so all its links share it. **Clear** removes a link.

![Assign a CC to a parameter: controller 1 moves Reverb Dry-Wet on CC 40](../screenshots/midi-assign-cc.png)

Writing the controllers was confirmed over USB. What the pedal then does when it receives that CC has not been tested here. The app cannot send MIDI to the pedal's MIDI input itself; use your own MIDI interface or controller, with a cable or adapter that suits the 3.5 mm jack. Nothing here has been tried through that jack, and the pedal's settings have nothing for its MIDI output.

**2. MIDI bridge: a controller plugged into your computer.** In the desktop and iPad apps (not Android or the browser demo), **Settings > MIDI > MIDI bridge (live)** listens on the MIDI input ports of your computer (every port is ticked; untick any you do not want) and writes each CC that matches a rule straight to a parameter on the pedal, over the connection you already use. There is no limit of three parameters.

1. Connect a USB MIDI keyboard or controller (or a virtual port) and open the bridge panel. Leave its port ticked (or untick the ports you do not want); **Rescan** looks again. A port plugged in after you press Start is picked up the next time you press Start.
2. **Add a rule** for each control: a channel (or *any*), a CC number and a parameter, and the range in percent that the CC's 0 to 127 covers. Press **Learn** on a rule and move the control on your device to fill in its channel and CC.
3. Press **Start**. Moving a control now moves its parameter on the pedal in real time. **Stop** ends it.

![MIDI bridge: three MIDI inputs ticked and four rules, one switching the tuner](../screenshots/midi-bridge.png)

A rule can also target the pedal's global **tuner on/off** switch (CC 127 turns it on, 0 turns it off). It is offered only when the pedal has that node. The tuner's reference pitch and level are not reachable from the bridge. **Export rules…** saves the rules (not the port) as a file, and **Import rules…** on another device adds them after the ones already there, which moves a setup between a desktop, an iPad and an iPhone.

The bridge changes sounds live only. Nothing is saved to the pedal, the preset is not marked as edited, and choosing a preset again brings back what is stored. It works only while the app is open and connected, and editing must be unlocked. Mapping a CC to a block's on/off switch turns the block on at half or more. The rules and the ports you unticked are remembered on this computer, and Disconnect stops the bridge. A checked write over USB takes about 21 ms, but the bridge sends the parameters that moved together as one message of up to 16 writes, which also takes about 21 ms over USB (and over Wi-Fi in the same test), and it writes at most every 40 ms. Batching has not been measured over Bluetooth. The screenshot is of the desktop panel with example rules typed in and no port running (the browser demo has no MIDI ports).

The tuner rule has not been tried through the bridge on a pedal. Tested: a real CC through the macOS IAC loopback port moved the reverb mix on a pedal over USB (127, 0 and 64 gave 1.0, 0.0 and 0.504) in about 41 ms each, and the value was restored. Not tested: a physical MIDI keyboard, two controllers at once, unplugging one controller while another runs, a long run, and Bluetooth or Wi-Fi connections.

**Several controllers.** The bridge listens on all ticked ports at once, and every rule matches on channel and CC only, so controllers are told apart by their MIDI channel. Give each controller its own channel, then add a rule for each channel (a rule with a blank channel answers to any). This also works when controllers are chained or merged into one port by a hardware merger or hub, as long as their channels differ. Two controllers on the same channel sending the same CC cannot be separated, because a message does not say which port it came from: change one controller's channel instead. Whether the pedal's own USB port can host a MIDI hub, and which of MIDI, USB audio and editor control work together on it, has not been tested; do not rely on it. A hub or merger goes between the controllers and your computer or iPad, not the pedal.

**Trying MIDI without a controller.** `stompmidi` is a small command-line MIDI sender and listener (build it with `cargo build -p stompmidi`): `stompmidi ports` lists the computer's MIDI ports, `stompmidi cc --port NAME CHANNEL CC VALUE` sends a control change, `pc` a program change, `sweep` runs a CC through a range, and `listen` prints what arrives on a port. To try the bridge on a Mac with no hardware, turn on the **IAC Driver** in Audio MIDI Setup (open the MIDI Studio window and enable it), choose it as the bridge's port, add a rule for CC 1, press Start, then run `stompmidi cc --port iac 1 1 127`. The pedal's USB serial link is not a MIDI port, so `stompmidi` cannot talk to the pedal directly.

## About: updates and diagnostics

**Settings > About** shows the device, firmware and (masked) device ID, and in the desktop app an **Updates** card. *Check for updates at start* is on by default. **Check now** looks at the project's GitHub releases, and a newer version is only downloaded when you press **Install and restart**; nothing downloads until you ask. An update is accepted only if it is signed with the project's key, and the card needs a published (not draft) release to see. The iPad and Android apps update through TestFlight and the APK. An update has not yet been seen to install end to end on a real release.

**Diagnostics** is an opt-in log of the scan, each step of a connection with its timing, and a short preview of each request and reply, kept in memory on this device. Turn it on, try to connect, then **Copy log** or **Save log** and send it to us. It never records the licence, `key`, `pwd`, Wi-Fi details or the device ID. You can also start it from the connect screen under *Having trouble connecting?*. It has not been checked on iOS, Android or every pedal.

**Development features** shows controls that have not been tried on a real pedal: the factory reset, assigning the Live knobs, the Whole setup backup and the pedal firmware card. (The MIDI test, the Chain page's actions, editing the MIDI page's CC numbers, effect templates and choosing captures are shown without it; the app refuses the ones the pedal has not been shown to accept, and says why.) The pedal's own protections stay on, so writes it has not been shown to accept are still refused over USB, Bluetooth and Wi-Fi.

![Settings > About: updates, diagnostics and development features](../screenshots/settings-about.png)

**Pedal firmware** (also in About, shown only with *Development features* on) compares the firmware the pedal reports with the versions listed on the vendor's StompStation PRO page and tells you if a newer one is listed, with a button that opens that page. The app reads the page only; it does not download or install firmware, so follow the vendor's firmware guide to update. If the page changes layout the check says it could not read the list rather than claiming you are up to date.

**Unit report** (also in About) saves or copies a plain text file describing the connected unit: its name, firmware, the node tree it reported and which nodes the app expects but the unit lacks, plus an optional note from you. It is meant for bug reports and leaves out the licence key, passwords and Wi-Fi details; read it before you send it anyway. The connect screen offers the same report under *Trouble connecting?* when the app cannot connect: choose USB, Bluetooth or Wi-Fi and it reads the unit once, read only, and notes what failed. It is refused while a unit is connected, and has not been tried on a real unit.
