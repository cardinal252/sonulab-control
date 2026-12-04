#!/usr/bin/env python3
"""Minimal StompStation PRO USB-serial client (NUL-terminated text frames).

    usb_client.py 'read root\\sys\\_name'         one request, print the reply
    usb_client.py --out traces/tree.txt 'browse root'
Request:  "<verb> <path>[:<json>]" + NUL        Reply: "<path>:<json>" + NUL
VoidX must not be talking to the port at the same time.
"""
import os, sys, time, glob, select, termios, tty, fcntl, struct

def open_port(path=None):
    path = path or (glob.glob("/dev/cu.usbmodem*") or [None])[0]
    if not path: sys.exit("no /dev/cu.usbmodem* port found")
    fd = os.open(path, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK); tty.setraw(fd)
    a = termios.tcgetattr(fd); a[4] = a[5] = termios.B115200; a[2] |= termios.CLOCAL | termios.CREAD
    termios.tcsetattr(fd, termios.TCSANOW, a)
    fcntl.ioctl(fd, 0x8004746c, struct.pack("I", 6))   # assert DTR|RTS
    return fd

def request(fd, req, timeout=5.0):
    os.write(fd, req.encode() + b"\0")
    buf, end = b"", time.time() + timeout
    while time.time() < end:
        r, _, _ = select.select([fd], [], [], 0.1)
        if r:
            try: buf += os.read(fd, 65536)
            except BlockingIOError: continue
            if buf.endswith(b"\0"): return buf[:-1].decode("utf-8", "replace")
    return buf.decode("utf-8", "replace") if buf else None

if __name__ == "__main__":
    args = sys.argv[1:]; out = None
    if args[:1] == ["--out"]: out, args = args[1], args[2:]
    fd = open_port(); resp = request(fd, args[0])
    if out: open(out, "w").write(resp or ""); print(f"wrote {len(resp or '')} chars to {out}")
    else: print(resp)
