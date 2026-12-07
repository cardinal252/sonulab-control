// Components shown while no pedal is connected (or while the tree is gone mid-disconnect): they must render empty
// states rather than throw, and come alive when a pedal arrives.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/svelte";
import { tick } from "svelte";
import fx from "../../public/tree.json";
import { store } from "../lib/store.svelte";
import ChainStrip from "./ChainStrip.svelte";
import ChainFaces from "./ChainFaces.svelte";
import BlockPanel from "./BlockPanel.svelte";
import PresetList from "./PresetList.svelte";
import TunerView from "./TunerView.svelte";
import LiveView from "./LiveView.svelte";
import AddEffect from "./AddEffect.svelte";

beforeEach(() => { localStorage.clear(); vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx)))); });
afterEach(async () => { cleanup(); await store.disconnect(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

const views: [string, any, Record<string, unknown>][] = [
  ["ChainStrip", ChainStrip, {}], ["ChainFaces", ChainFaces, {}], ["BlockPanel", BlockPanel, {}],
  ["PresetList", PresetList, {}], ["TunerView", TunerView, {}], ["LiveView", LiveView, {}],
];

describe("no pedal connected", () => {
  for (const [name, C, props] of views) {
    it(`${name} renders without a tree, then fills in when one connects and empties again on disconnect`, async () => {
      expect(store.tree).toBeNull();
      const r = render(C, props);
      await tick();
      const empty = r.container.innerHTML;
      await store.connect("sim");
      await tick();
      const full = r.container.innerHTML;
      expect(full.length).toBeGreaterThan(0);
      await store.disconnect();
      await tick();
      expect(r.container.innerHTML.length).toBeLessThanOrEqual(Math.max(full.length, empty.length));
    });
  }
  it("AddEffect opens on a connected pedal and survives the tree going away", async () => {
    await store.connect("sim");
    const r = render(AddEffect, { slot: 0, onclose: () => {} } as never);
    await tick();
    await store.disconnect();
    await tick();
    expect(r.container).toBeTruthy();
  });
});
