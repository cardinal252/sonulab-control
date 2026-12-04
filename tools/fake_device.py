#!/usr/bin/env python3
"""Logging fake StompStation: listens on localhost TCP and records what VoidX sends.

Point VoidX's "connect by IP" at 127.0.0.1:<port>. Every received chunk is logged
(timestamp, repr, hex) to stdout and to --log. Replies are configurable:
    --reply ""             (default) stay silent, just log the first request(s)
    --reply " n\\r\\n"      append this text to each request line and echo it back
"""
import argparse, socketserver, time, threading
ap = argparse.ArgumentParser()
ap.add_argument("--port", type=int, default=5555)
ap.add_argument("--log", default="fake_device.log")
ap.add_argument("--reply", default="")
a = ap.parse_args(); reply = a.reply.encode().decode("unicode_escape")
lock = threading.Lock()
def log(s):
    line = f"{time.strftime('%H:%M:%S')} {s}"
    with lock:
        print(line, flush=True)
        with open(a.log, "a") as f: f.write(line + "\n")
class H(socketserver.BaseRequestHandler):
    def handle(self):
        log(f"CONNECT from {self.client_address}")
        buf = b""
        while True:
            d = self.request.recv(4096)
            if not d: break
            log(f"RX {len(d)}B {d!r}")
            buf += d
            while b"\r\n" in buf:
                line, buf = buf.split(b"\r\n", 1)
                if reply:
                    out = line + reply.encode(); self.request.sendall(out); log(f"TX {out!r}")
        log("DISCONNECT")
class S(socketserver.ThreadingTCPServer): allow_reuse_address = True; daemon_threads = True
log(f"listening on 127.0.0.1:{a.port}")
S(("127.0.0.1", a.port), H).serve_forever()
