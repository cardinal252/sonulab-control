import { afterEach, describe, expect, it, vi } from "vitest";

const mount = vi.fn(() => ({ mounted: true }));
vi.mock("svelte", () => ({ mount: (...a: unknown[]) => (mount as any)(...a) }));
vi.mock("./App.svelte", () => ({ default: { app: true } }));

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-theme");
  localStorage.clear();
  mount.mockClear();
  vi.resetModules();
});

describe("main", () => {
  it("applies the saved appearance, then mounts the app into #app", async () => {
    localStorage.setItem("stomp.theme", "light");
    localStorage.setItem("stomp.accent", "#30D158");
    document.body.innerHTML = '<div id="app"></div>';
    const m = await import("./main");
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement.style.getPropertyValue("--color-accent")).toBe("#30D158");
    expect(mount).toHaveBeenCalledWith({ app: true }, { target: document.getElementById("app") });
    expect(m.default).toEqual({ mounted: true });
  });
});
