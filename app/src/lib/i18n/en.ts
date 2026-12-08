// English: the source of truth. Every other language must have exactly these keys (messages.test.ts).
// `{name}` is replaced by a parameter. A plural is a set of keys ending `.one`, `.other` (and any other
// CLDR category the language needs), chosen by `tn()`. Keep each text a whole sentence or phrase: never
// build a sentence out of pieces, because word order differs between languages.
import { enChrome } from "./areas/chrome.en";
import { enPrefs } from "./areas/prefs.en";
import { enLibrary } from "./areas/library.en";
import { enEditor } from "./areas/editor.en";

const base = {
  "lang.name": "English",
  "lang.auto": "Match system",
  "lang.pseudo": "Pseudo (for testing)",

  "settings.language": "Language",
  "settings.languageNote": "Kept on this computer only. Effect, model and parameter names come from the pedal and are not translated.",

  "header.sidebarToggle": "Show or hide presets sidebar",
  "header.undo": "Undo",
  "header.undoTip": "Undo: {label}",
  "header.undoNone": "Nothing to undo",
  "header.redo": "Redo",
  "header.redoTip": "Redo: {label}",
  "header.redoNone": "Nothing to redo",
  "header.compare": "Compare A/B",
  "header.compareSaved": "Showing the saved preset (A). Press to show your edits (B).",
  "header.compareEdited": "Showing your edits (B). Press to show the saved preset (A).",
  "header.compareIdle": "Flip between the saved preset and your edits",
  "header.prevPreset": "Previous preset",
  "header.nextPreset": "Next preset",
  "header.presetNamed": "Preset {label}",
  "header.preset": "Preset",
  "header.edited": "Edited",
  "header.library": "Library and setlists",
  "header.libraryTip": "Library, changes and setlists",
  "header.live": "Live mode",
  "header.settings": "Settings",
  "header.save": "Save",
  "header.saveTip": "Save the current state into this preset",
  "header.saveTipClean": "Save (no unsaved changes)",
  "header.saveTipSim": "Saving is only available in the simulator for now",
  "header.disconnect": "Disconnect",

  "source.usb": "USB",
  "source.ble": "Bluetooth",
  "source.wifi": "Wi-Fi",
  "source.sim": "Demo",

  "connect.title": "StompStation Control",
  "connect.looking": "Looking for your StompStation…",
  "connect.found": "Found",
  "connect.none": "Nothing found yet",
  "connect.rescan": "Rescan",
  "connect.viaUsbCable": "USB cable",
  "connect.viaWifi": "Wi-Fi {address}",
  "connect.viaBluetooth": "Bluetooth",
  "connect.fastest": "fastest",
  "connect.signal": "Signal {level} ({dbm} dBm)",
  "connect.signal.strong": "strong",
  "connect.signal.fair": "fair",
  "connect.signal.weak": "weak",
  "connect.connect": "Connect",
  "connect.connecting": "Connecting…",
  "connect.emptyNoBt": "No StompStation found over USB or Wi-Fi. Check it is on and, for USB, that VoidX-Control is closed. After a disconnect the pedal can take up to 30 seconds to be found again.",
  "connect.emptyBt": "No StompStation found over USB, Wi-Fi or Bluetooth. Check it is on and, for USB, that VoidX-Control is closed. After a disconnect the pedal can take up to 30 seconds to be found again.",
  "connect.alsoBluetooth": "Also look over Bluetooth",
  "connect.browserOnly": "USB, Bluetooth and Wi-Fi need the desktop app; this browser build only offers the demo.",
  "connect.kbReceived": "{kb} KB received",
  "connect.stage": "{stage}…",
  "connect.quiet": "Nothing has arrived for a few seconds; still waiting.",
  "connect.stillLooking": "Still looking: check the pedal is on and not connected to another app. This can take up to 30 seconds.",
  "connect.overUsb": "Connecting over USB…",
  "connect.overBle": "Connecting over Bluetooth…",
  "connect.overWifi": "Connecting over Wi-Fi…",
  "connect.toDemo": "Connecting to the demo…",
  "connect.fewSeconds": "This can take a few seconds.",
  "connect.other": "Other ways to connect",
  "connect.usb": "Connect via USB",
  "connect.ble": "Connect via Bluetooth",
  "connect.wifi": "Connect via Wi-Fi",
  "connect.demo": "Try the demo",
  "connect.wifiAddress": "Wi-Fi address (optional; leave empty to find the pedal on this network)",
  "connect.trouble": "Having trouble connecting?",
  "connect.quitVoidx": "Quit VoidX-Control first — only one app can talk to the pedal at a time.",
} as const;

export const en = { ...base, ...enChrome, ...enPrefs, ...enLibrary, ...enEditor } as const;
export type BaseKey = keyof typeof base;
export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;
