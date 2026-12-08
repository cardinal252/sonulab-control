// Issue #41: connection lifecycle races in the store. A connect that was overtaken by a disconnect must not
// resurrect the connection. Red tests use `it.fails` (they pass while the bug exists and start failing once it
// is fixed, which is the cue to change them to plain `it`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fx from "../public/tree.json";
import * as api from "./lib/api";
import { store } from "./lib/store.svelte";

type Snap = Awaited<ReturnType<typeof api.connect>>;

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

let snapshot: Snap;
beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx))));
  snapshot = await api.connect("sim");
});
afterEach(async () => {
  vi.restoreAllMocks();
  await store.disconnect();
  vi.unstubAllGlobals();
});

describe("store connection lifecycle", () => {
  it.fails("stays idle when a disconnect overtakes a pending connect", async () => {
    const pending = deferred<Snap>();
    vi.spyOn(api, "connect").mockReturnValueOnce(pending.promise);
    const connecting = store.connect("sim");
    expect(store.status).toBe("connecting");
    await store.disconnect();
    pending.resolve(snapshot);
    await connecting;
    expect(store.status).toBe("idle");
    expect(store.tree).toBeNull();
  });

  it.fails("does not show an error from a connect the user already cancelled", async () => {
    const pending = deferred<Snap>();
    vi.spyOn(api, "connect").mockReturnValueOnce(pending.promise);
    const connecting = store.connect("sim");
    await store.disconnect();
    store.error = "";
    pending.reject(new Error("late failure"));
    await connecting;
    expect(store.error).toBe("");
    expect(store.status).toBe("idle");
  });

  it("can reconnect straight after a disconnect", async () => {
    await store.connect("sim");
    expect(store.status).toBe("connected");
    await store.disconnect();
    expect(store.status).toBe("idle");
    await store.connect("sim");
    expect(store.status).toBe("connected");
    expect(store.tree).not.toBeNull();
  });

  it("tolerates repeated disconnects", async () => {
    await store.connect("sim");
    await Promise.all([store.disconnect(), store.disconnect()]);
    await store.disconnect();
    expect(store.status).toBe("idle");
    expect(store.tree).toBeNull();
  });

  it.fails("a second connect during a pending one does not run two opens at once", async () => {
    const first = deferred<Snap>();
    const open = vi.spyOn(api, "connect").mockReturnValueOnce(first.promise).mockResolvedValue(snapshot);
    const a = store.connect("sim");
    const b = store.connect("sim");
    await new Promise((r) => setTimeout(r, 50));
    expect(open).toHaveBeenCalledTimes(1);
    first.resolve(snapshot);
    await Promise.all([a, b]);
    expect(open.mock.calls.length).toBeLessThanOrEqual(2);
    expect(store.status).toBe("connected");
  });
});
