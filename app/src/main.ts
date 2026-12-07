import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";
import { applyAppearance, loadAccent, loadDiagnostics, loadTheme } from "./lib/prefs";
import { setDiagnostics } from "./lib/api";
import { i18n } from "./lib/i18n.svelte";

applyAppearance(loadTheme(), loadAccent()); // before the first paint, so there is no flash
i18n.init();

// Diagnostics stays on across restarts once chosen, so a connection problem at launch is captured too.
if (loadDiagnostics()) void setDiagnostics(true).catch(() => {});

const app = mount(App, { target: document.getElementById("app")! });
// The app has mounted: drop the boot screen from index.html.
requestAnimationFrame(() => document.getElementById("boot")?.remove());
export default app;
