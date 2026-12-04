#!/usr/bin/env python3
"""Read-only BLE probe for the StompStation PRO (Nordic UART service).

Scans, connects to the first device that looks like a StompStation / advertises the
Nordic UART service, then sends harmless text lines and prints whatever comes back.
Close VoidX first (a BLE peripheral usually accepts one central at a time).

    python3 -m venv .venv && .venv/bin/pip install bleak
    .venv/bin/python tools/ble_probe.py            # scan, auto-pick, probe
    .venv/bin/python tools/ble_probe.py --list     # just list devices
"""
import asyncio, sys
from bleak import BleakScanner, BleakClient

NUS = "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
RX  = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"   # we write here
TX  = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"   # device notifies here
# Frames end with NUL (not CRLF), as verified over USB. Read-only requests only.
PROBES = [b"read root\\sys\\_name\0", b"read root\\sys\\_ver\0"]

async def main():
    found = await BleakScanner.discover(timeout=10, return_adv=True)
    cands = []
    for addr, (d, adv) in found.items():
        print(f"{addr}  {d.name!r:28} rssi={adv.rssi}  svc={[u[:8] for u in adv.service_uuids]}")
        n = (d.name or "").lower()
        if NUS in [u.lower() for u in adv.service_uuids] or any(k in n for k in ("stomp", "voidx", "sonu")):
            cands.append(d)
    if "--list" in sys.argv: return
    if not cands: print("\nNo StompStation-like device found (is Bluetooth on the unit enabled / VoidX closed?)"); return
    d = cands[0]; print(f"\nConnecting to {d.name!r} {d.address}")
    async with BleakClient(d) as c:
        print("MTU:", getattr(c, "mtu_size", "?"))
        for s in c.services:
            print("service", s.uuid, [ch.uuid[:8] + str(ch.properties) for ch in s.characteristics])
        buf = []
        await c.start_notify(TX, lambda _h, data: (buf.append(bytes(data)), print("  <-", bytes(data))))
        for p in PROBES:
            print("->", p)
            for i in range(0, len(p), 20): await c.write_gatt_char(RX, p[i:i+20], response=False)
            await asyncio.sleep(3)
        print("total bytes received:", sum(map(len, buf)))
asyncio.run(main())
