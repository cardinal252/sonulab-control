// Transport states and the fastest pedal found.
import { describe, expect, it } from "vitest";
import { fastest, signalLevel, transportInfo } from "./transports";

describe("transports", () => {
  const none = { found: [], checked: true, bluetooth: true };
  it("explains every state", () => {
    const by = (a: Parameters<typeof transportInfo>[0], s: string[], l: Parameters<typeof transportInfo>[2]) => Object.fromEntries(transportInfo(a, s, l).map((t) => [t.id, t]));
    let t = by("usb", ["usb", "wifi", "ble"], none);
    expect(t.usb.state).toBe("active");
    expect(t.wifi.state).toBe("unavailable");
    expect(t.ble.detail).toMatch(/not found over Bluetooth/);
    t = by(null, ["wifi"], none);
    expect(t.usb.state).toBe("unsupported");
    expect(t.usb.detail).toMatch(/USB is not supported/);
    expect(t.ble.detail).toMatch(/Bluetooth is not supported/);
    t = by(null, ["usb", "wifi", "ble"], { found: [{ source: "wifi", address: "1.2.3.4" } as never], checked: true, bluetooth: false });
    expect(t.wifi).toMatchObject({ state: "available", address: "1.2.3.4" });
    expect(t.ble.state).toBe("unknown");
    expect(t.usb.detail).toMatch(/charge-only/);
    t = by(null, ["usb", "wifi", "ble"], { found: [], checked: false, bluetooth: true });
    expect(t.usb.detail).toBe("Looking for USB…");
    expect(t.wifi.state).toBe("unknown");
  });
  it("picks the fastest found", () => {
    const d = (source: string) => ({ source }) as never;
    expect(fastest([d("ble"), d("wifi")])?.source).toBe("wifi");
    expect(fastest([d("ble"), d("usb")])?.source).toBe("usb");
    expect(fastest([])).toBeUndefined();
  });
  it("puts a Bluetooth signal into words", () => {
    expect(signalLevel(-45)).toBe("strong");
    expect(signalLevel(-60)).toBe("strong");
    expect(signalLevel(-61)).toBe("fair");
    expect(signalLevel(-75)).toBe("fair");
    expect(signalLevel(-76)).toBe("weak");
  });
});
