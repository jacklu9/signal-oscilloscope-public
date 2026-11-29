"""Paced, loopback sensor.v1 replay of a registered raw recording."""
import json
import math
import time
from pathlib import Path
from faced import ensure_recording
from sensor_v1 import Writer, finite

BANDS = ("delta", "theta", "alpha", "beta", "gamma")


def registered_path(root, name):
    path = (root / name).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError("Catalog asset outside project")
    return path


def packets(raw, signal, stream_id, target=0, hold=False, *, sleep=time.sleep, now=time.monotonic):
    rate = raw["sampleRate"]
    names = [c["name"] for c in raw["channels"]]
    rows = [c["values"] for c in raw["channels"]]
    writer = Writer(stream_id, rate, raw.get("unit") or "a.u.", names)
    size = len(rows[0])
    if not (size and all(len(row) == size and all(map(finite, row)) for row in rows) and 0 <= target <= size):
        raise ValueError("Invalid sampling rate, channel lengths or seek position")
    if signal:
        labels = [s.strip().lower() for s in signal["featureNames"]]
        frames = signal["frames"]
        if sorted(labels) != sorted(BANDS) or len(frames) * rate != size:
            raise ValueError("Raw signal and DE windows do not align")
        order = [labels.index(band) for band in BANDS]
        for i, row in enumerate(frames):
            if (not finite(row["t"]) or abs(row["t"] - raw["startTime"] - i) > 1e-6 or
                    len(row["values"]) != 5 or not all(map(finite, row["values"]))):
                raise ValueError("Invalid DE window")
    yield "message", writer.hello()
    pos = 0
    def block(stop):
        nonlocal pos
        window = math.floor(pos / rate + 1e-10)
        boundary = math.ceil((window + 1) * rate - 1e-9)
        stop = min(stop, boundary)
        de = [frames[window]["values"][i] for i in order] if signal and stop == boundary else None
        p = writer.samples([r[pos:stop] for r in rows], de)
        pos = stop
        return p
    while pos < target:
        yield "message", block(target)
    yield "ready", {"nextSample": pos}
    if hold:
        return
    origin = now()
    while pos < size:
        p = block(min(size, pos + max(1, round(.040 * rate))))
        due = origin + (pos-target) / rate
        sleep(max(0., due-now()))
        yield "message", p
    yield "message", writer.end()


def serve_replay(handler, root, catalog, query):
    root = Path(root)
    def arg(name, fallback=""):
        return query.get(name, [fallback])[0]
    selection = [(p, t) for p in catalog["participants"] for t in p["trials"]
                 if arg("id") and arg("id") in (t["id"], t.get("previousId")) and (not arg("participant") or p["id"] == arg("participant"))]
    if len(selection) != 1:
        handler.send_error(404, "No unique registered recording")
        return
    person, trial = selection[0]
    try:
        if trial.get("generator"):
            from test_signal import GENERATORS
            raw = GENERATORS[trial["generator"]]()
        else:
            path = registered_path(root, trial["raw"])
            ensure_recording(root, trial["raw"])
            raw = json.loads(path.read_text(encoding="utf-8-sig"))
        de = json.loads(registered_path(root, trial["signal"]).read_text(encoding="utf-8-sig")) if trial.get("signal") else None
        stream = packets(raw, de, person["id"]+"/"+trial["id"], int(arg("from", "0")), arg("hold") == "1")
        first = next(stream)
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        handler.send_error(400, "Invalid registered recording or seek position")
        return
    handler.send_response(200)
    handler.send_header("Content-Type", "text/event-stream; charset=utf-8")
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Connection", "close")
    handler.end_headers()
    def emit(event, item):
        data = json.dumps(item, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        handler.wfile.write(("event: "+event+"\ndata: "+data+"\n\n").encode("utf-8"))
        handler.wfile.flush()
    try:
        emit(*first)
        for event, item in stream:
            emit(event, item)
    except (BrokenPipeError, ConnectionResetError):
        pass
    finally:
        handler.close_connection = True
