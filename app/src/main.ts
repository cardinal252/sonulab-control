import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";
import { applyAppearance, loadAccent, loadTheme } from "./lib/prefs";

applyAppearance(loadTheme(), loadAccent()); // before the first paint, so there is no flash

const app = mount(App, { target: document.getElementById("app")! });
// The app has mounted: drop the boot screen from index.html.
requestAnimationFrame(() => document.getElementById("boot")?.remove());
export default app;
