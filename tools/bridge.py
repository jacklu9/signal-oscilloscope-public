"""Send a sensor's newline-delimited JSON to one local oscilloscope via SSE."""
import argparse
import json
import math
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from queue import Empty, Full, Queue
import subprocess
import sys
from threading import Event, Lock, Thread
from time import monotonic
from local_http import LoopbackHTTPServer, is_local_request
from sensor_v1 import chunks_from, objects_from, to_protocol


def demo_packets(rate, seconds):
    total = max(1, round(rate * seconds))
    batch = max(1, round(rate * .02))
    for start in range(0, total, batch):
        rows = [[], []]
        for i in range(start, min(start+batch, total)):
            t = i/rate
            envelope = .55 + .35*math.sin(math.tau*.3*t)
            slow = math.sin(math.tau*3*t)
            rows[0].append(round(20*envelope*math.sin(math.tau*10*t) + 4*slow, 6))
            rows[1].append(round(7*math.sin(math.tau*6*t + .45) + 3*envelope*math.sin(math.tau*28*t), 6))
        yield {"channels": rows}


def deliver(handler, args):
    stop, queue = handler.server.stopping, Queue(maxsize=4)
    process = source = None
    input_closed = False

    def records(fd):
        nonlocal input_closed
        yield from objects_from(chunks_from(fd))
        input_closed = True

    def enqueue(item):
        while not stop.is_set():
            try:
                queue.put(item, timeout=.25)
                return
            except Full:
                pass

    def produce(packets):
        try:
            last = None
            for frame in packets:
                if stop.is_set():
                    return
                # End is delivered only after validating the source's termination.
                if frame["type"] == "end":
                    last = frame
                else:
                    enqueue(("data", frame))
            if process:
                # A formal end may arrive while a physical port remains open.
                # Legacy sources terminate at stdout EOF, so verify their exit.
                try:
                    status = process.wait(timeout=2 if input_closed else .2)
                except subprocess.TimeoutExpired:
                    if input_closed:
                        raise ValueError("Device closed its output without exiting.")
                    status = None
                if status:
                    raise ValueError(f"Device program exited with status {status}.")
            if last is not None:
                enqueue(("data", last))
            enqueue(("end", {"reason": "eof"}))
        except (ValueError, OSError, OverflowError) as error:
            enqueue(("end", {"reason": "error", "message": str(error)}))

    try:
        if args.demo:
            objects = demo_packets(args.rate, args.seconds)
        else:
            if args.command:
                process = subprocess.Popen(args.command, stdout=subprocess.PIPE, stdin=subprocess.DEVNULL)
                source = process.stdout
            elif args.input:
                if not args.input.is_file():
                    raise ValueError("Replay requires an existing local file.")
                source = args.input.open("rb", buffering=0)
            fd = source.fileno() if source else sys.stdin.fileno()
            objects = records(fd)
        names = [s.strip() for s in args.channels.split(",")] if args.channels else []
        legacy = (args.stream_id, args.rate, args.unit, names)
        packets = to_protocol(objects, legacy, finite_file=bool(args.input))
        Thread(target=produce, args=(packets,), daemon=True).start()
        clock, rate = monotonic(), args.rate
        while not stop.is_set():
            try:
                kind, value = queue.get(timeout=.75)
            except Empty:
                handler.write(b": waiting\n\n")
                continue
            if kind == "end":
                return value
            # Hardware supplies its own clock. Files and the demonstration are
            # replayed at the declared sample rate instead of a burst at disk speed.
            if value["type"] == "hello":
                rate = value["sampleRate"]
            if (args.input or args.demo) and value["type"] == "samples":
                clock += len(value["channels"][0])/rate
                while not stop.is_set():
                    remaining = clock-monotonic()
                    if remaining <= 0:
                        break
                    stop.wait(min(.75, remaining))
                    if remaining > .75:
                        handler.write(b": waiting\n\n")
            if not stop.is_set():
                handler.send_event(value)
        return {"reason": "eof"}
    finally:
        stop.set()
        if process and process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=1.5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=1.5)
        if source:
            source.close()


class Bridge(BaseHTTPRequestHandler):
    timeout = 4

    def write(self, message):
        self.wfile.write(message)
        self.wfile.flush()

    def send_event(self, value, name=None):
        payload = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        prefix = f"event: {name}\n" if name else ""
        self.write(f"{prefix}data: {payload}\n\n".encode("utf-8"))

    def do_GET(self):
        if self.path != "/stream":
            self.send_error(404)
            return
        origin = self.headers.get("Origin")
        if not is_local_request(self.headers):
            self.send_error(403)
            return
        if not self.server.listener.acquire(blocking=False):
            self.send_error(409, "A listener is already connected")
            return
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            if origin:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
            self.end_headers()
            self.write(b": connected\n\n")
            try:
                ending = deliver(self, self.server.args)
            except (BrokenPipeError, ConnectionResetError, TimeoutError):
                return
            except (OSError, ValueError) as error:
                ending = {"reason": "error", "message": str(error)}
            if ending["reason"] == "error":
                print(ending["message"], file=sys.stderr, flush=True)
            self.send_event(ending, "end")
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass
        finally:
            # One run represents one acquisition. A fresh run restarts at sample zero.
            self.server.shutdown()
            self.server.finished.set()


def main():
    parser = argparse.ArgumentParser(description="Stream UTF-8 sensor data from a local device to the oscilloscope.")
    parser.add_argument("--port", type=int, default=8765, help="Local port (default 8765)")
    parser.add_argument("--rate", type=float, help="Actual sample rate for legacy input (demo defaults to 1000 Hz)")
    parser.add_argument("--stream-id", default="local-input", help="Stream ID for legacy input")
    parser.add_argument("--unit", help="Unit for legacy input")
    parser.add_argument("--channels", help="Ordered, comma-separated channel names for legacy input")
    parser.add_argument("--seconds", type=float, default=12, help="Demo duration in seconds (default 12)")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--demo", action="store_true", help="Stream a reproducible two-channel test signal")
    modes.add_argument("--input", type=Path, help="Replay a local NDJSON file at its sample rate")
    modes.add_argument("--command", nargs=argparse.REMAINDER, help="Start this device program when a listener connects. Put this option last.")
    args = parser.parse_args()
    if args.demo:
        args.rate = 1000 if args.rate is None else args.rate
        args.unit = args.unit or "µV"
        args.channels = args.channels or "Oz,Cz"
    if not 0 <= args.port <= 65535 or (args.rate is not None and not 1 <= args.rate <= 50000):
        parser.error("Port must be 0–65535 and sample rate must be 1–50000 Hz.")
    if not math.isfinite(args.seconds) or not 0 < args.seconds <= 86400:
        parser.error("Demo duration must be positive and at most one day.")
    if args.command == []:
        parser.error("Specify a device program after --command.")
    try:
        with LoopbackHTTPServer(("127.0.0.1", args.port), Bridge) as server:
            server.args, server.listener, server.finished = args, Lock(), Event()
            server.stopping = Event()
            print(f"http://127.0.0.1:{server.server_port}/stream", flush=True)
            print("Waiting for the local instrument. Press Ctrl+C to stop.", file=sys.stderr, flush=True)
            try:
                server.serve_forever(poll_interval=.1)
            except KeyboardInterrupt:
                server.stopping.set()
            if server.listener.locked():
                server.finished.wait(timeout=5)
    except OSError as error:
        parser.exit(1, f"Cannot start the acquisition bridge. {error}\n")


if __name__ == "__main__":
    main()
