// Česky. Koncept: potřebuje kontrolu rodilým mluvčím.
// Czech has a "few" plural form (2–4) that the other languages lack: those `.few` keys live beside the
// area texts (csChromeFew, …) and are the only keys allowed beyond the English set (messages.test.ts).
import type { BaseKey, Messages } from "./en";
import { csChrome, csChromeFew } from "./areas/chrome.cs";
import { csPrefs, csPrefsFew } from "./areas/prefs.cs";
import { csLibrary, csLibraryFew } from "./areas/library.cs";
import { csEditor, csEditorFew } from "./areas/editor.cs";

const base: Record<BaseKey, string> = {
  "lang.name": "Čeština",
  "lang.auto": "Podle systému",
  "lang.pseudo": "Pseudo (pro testování)",

  "settings.language": "Jazyk",
  "settings.languageNote": "Uloží se jen v tomto počítači. Názvy efektů, modelů a parametrů pocházejí z pedálu a nepřekládají se.",

  "header.sidebarToggle": "Zobrazit nebo skrýt postranní panel s presety",
  "header.undo": "Zpět",
  "header.undoTip": "Zpět: {label}",
  "header.undoNone": "Není co vrátit",
  "header.redo": "Znovu",
  "header.redoTip": "Znovu: {label}",
  "header.redoNone": "Není co opakovat",
  "header.compare": "Porovnat A/B",
  "header.compareSaved": "Zobrazen uložený preset (A). Stisknutím zobrazíte své úpravy (B).",
  "header.compareEdited": "Zobrazeny vaše úpravy (B). Stisknutím zobrazíte uložený preset (A).",
  "header.compareIdle": "Přepnout mezi uloženým presetem a vašimi úpravami",
  "header.prevPreset": "Předchozí preset",
  "header.nextPreset": "Další preset",
  "header.presetNamed": "Preset {label}",
  "header.preset": "Preset",
  "header.edited": "Upraveno",
  "header.library": "Knihovna a setlisty",
  "header.libraryTip": "Knihovna, změny a setlisty",
  "header.live": "Režim Live",
  "header.settings": "Nastavení",
  "header.save": "Uložit",
  "header.saveTip": "Uložit aktuální stav do tohoto presetu",
  "header.saveTipClean": "Uložit (žádné neuložené změny)",
  "header.saveTipSim": "Ukládání je zatím dostupné jen v simulátoru",
  "header.disconnect": "Odpojit",

  "source.usb": "USB",
  "source.ble": "Bluetooth",
  "source.wifi": "Wi-Fi",
  "source.sim": "Demo",

  "connect.title": "StompStation Control",
  "connect.looking": "Hledám váš StompStation…",
  "connect.found": "Nalezeno",
  "connect.none": "Zatím nic nenalezeno",
  "connect.rescan": "Hledat znovu",
  "connect.viaUsbCable": "Kabel USB",
  "connect.viaWifi": "Wi-Fi {address}",
  "connect.viaBluetooth": "Bluetooth",
  "connect.fastest": "nejrychlejší",
  "connect.signal": "Signál {level} ({dbm} dBm)",
  "connect.signal.strong": "silný",
  "connect.signal.fair": "střední",
  "connect.signal.weak": "slabý",
  "connect.connect": "Připojit",
  "connect.connecting": "Připojuji…",
  "connect.emptyNoBt": "Přes USB ani Wi-Fi nebyl nalezen žádný StompStation. Zkontrolujte, že je zapnutý a že u USB je zavřený VoidX-Control. Po odpojení může trvat až 30 sekund, než se pedál znovu najde.",
  "connect.emptyBt": "Přes USB, Wi-Fi ani Bluetooth nebyl nalezen žádný StompStation. Zkontrolujte, že je zapnutý a že u USB je zavřený VoidX-Control. Po odpojení může trvat až 30 sekund, než se pedál znovu najde.",
  "connect.alsoBluetooth": "Hledat i přes Bluetooth",
  "connect.browserOnly": "USB, Bluetooth a Wi-Fi vyžadují desktopovou aplikaci; tato verze pro prohlížeč nabízí jen demo.",
  "connect.kbReceived": "Přijato {kb} KB",
  "connect.stage": "{stage}…",
  "connect.quiet": "Několik sekund nic nepřišlo; stále čekám.",
  "connect.stillLooking": "Stále hledám: zkontrolujte, že je pedál zapnutý a není připojen k jiné aplikaci. Může to trvat až 30 sekund.",
  "connect.overUsb": "Připojuji přes USB…",
  "connect.overBle": "Připojuji přes Bluetooth…",
  "connect.overWifi": "Připojuji přes Wi-Fi…",
  "connect.toDemo": "Připojuji k demu…",
  "connect.fewSeconds": "Může to trvat několik sekund.",
  "connect.other": "Další způsoby připojení",
  "connect.usb": "Připojit přes USB",
  "connect.ble": "Připojit přes Bluetooth",
  "connect.wifi": "Připojit přes Wi-Fi",
  "connect.demo": "Vyzkoušet demo",
  "connect.wifiAddress": "Adresa Wi-Fi (volitelná; nechte prázdné pro hledání pedálu v této síti)",
  "connect.trouble": "Potíže s připojením?",
  "connect.quitVoidx": "Nejdřív ukončete VoidX-Control — s pedálem může v jednu chvíli komunikovat jen jedna aplikace.",
};

export const cs: Messages = { ...base, ...csChrome, ...csPrefs, ...csLibrary, ...csEditor, ...csChromeFew, ...csPrefsFew, ...csLibraryFew, ...csEditorFew };
