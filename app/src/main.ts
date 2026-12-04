import { mount } from "svelte";
import "./app.css";
import App from "./App.svelte";
import { applyAppearance, loadAccent, loadTheme } from "./lib/prefs";

applyAppearance(loadTheme(), loadAccent()); // before the first paint, so there is no flash

export default mount(App, { target: document.getElementById("app")! });
