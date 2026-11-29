"""Replay excerpts from NEMAR nm000112 v1.1.4; cache verified data on the Mac."""
import hashlib
import json
import re
import threading
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
SEGMENTS = json.loads((ROOT / "assets/faced/segments.json").read_text())
RATE = 1000
COUNT = 30 * RATE
# These three BDF headers use 32 channels of 1,000 signed 24-bit values per record.
HEADER = 8448
STRIDE = 32 * RATE * 3
LEGACY = {("sub-122", 3): "anger", ("sub-122", 4): "contrast", ("sub-122", 21): "inspiration"}


def trial_id(segment):
    return f"video-{segment['video']:02d}"


def cache_path(segment):
    return f"local-data/faced/{segment['participant']}/{trial_id(segment)}/raw-scope.json"


BY_PATH = {cache_path(segment): segment for segment in SEGMENTS}
LOCKS = {path: threading.Lock() for path in BY_PATH}


def add_to_catalog(participants):
    for segment in SEGMENTS:
        person = segment["participant"]
        video = segment["video"]
        group = participants.setdefault(person, {"id": person, "label": person, "trials": []})
        key = trial_id(segment)
        legacy = LEGACY.get((person, video))
        trial = next((r for r in group["trials"] if r["id"] == key or
                      (legacy and r["id"] == legacy and r.get("video") == video)), None)
        if trial is None:
            trial = {"raw": cache_path(segment)}
            group["trials"].append(trial)
        trial.update(id=key, label=key + " · " + segment["title"], video=video,
                     detail=f"FACED/{person}/{key}/last30s · Oz / Cz")
        if legacy:
            trial["previousId"] = legacy
    for person in {s["participant"] for s in SEGMENTS}:
        participants[person]["trials"].sort(key=lambda row: row.get("video") if isinstance(row.get("video"), int) else float("inf"))


def download(segment):
    person = segment["participant"]
    start = segment["startSample"]
    first_record, offset = divmod(start, RATE)
    records = (offset + COUNT + RATE - 1) // RATE
    first = HEADER + first_record * STRIDE
    last = first + records * STRIDE - 1
    url = (f"https://data.nemar.org/nm000112/v1.1.4/{person}/eeg/"
           f"{person}_task-watchingVideoClips_eeg.bdf?range={first}")
    request = Request(url, headers={"Range": f"bytes={first}-{last}"})
    with urlopen(request, timeout=30) as response:
        if response.status != 206 or not re.fullmatch(
                rf"bytes {first}-{last}/\d+", response.headers.get("Content-Range", "")):
            raise ValueError("NEMAR did not return the requested FACED interval")
        data = response.read(last - first + 2)
    if len(data) != records * STRIDE:
        raise ValueError("Incomplete FACED recording interval")
    channels = []
    digest = hashlib.sha256()
    for name, index in (("Oz", segment["ozChannel"]), ("Cz", 11)):
        pos = index * RATE * 3
        packed = b"".join(data[i + pos:i + pos + RATE * 3] for i in range(0, len(data), STRIDE))
        packed = packed[offset * 3:(offset + COUNT) * 3]
        digest.update(packed)
        values = []
        for i in range(0, len(packed), 3):
            adc = int.from_bytes(packed[i:i+3], "little", signed=True)
            values.append(round((adc + 8388608) * 750000 / 16777215 - 375000, 5))
        channels.append({"name": name, "values": values})
    if digest.hexdigest() != segment["sha256"]:
        raise ValueError("FACED sample fingerprint mismatch")
    return {"recordId": f"FACED/{person}/{trial_id(segment)}/last30s",
            "participantId": person, "trialId": f"{segment['video']:02d}", "segmentId": "last30s",
            "startTime": 0, "sampleRate": RATE, "unit": "µV", "channels": channels}


def ensure_recording(root, relative):
    segment = BY_PATH.get(relative)
    if segment is None:
        return
    target = Path(root) / relative
    with LOCKS[relative]:
        if target.is_file():
            return
        recording = download(segment)
        target.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile("w", dir=target.parent, encoding="utf-8", delete=False) as stream:
            temporary = Path(stream.name)
            try:
                json.dump(recording, stream, separators=(",", ":"), ensure_ascii=False)
                stream.flush()
                temporary.replace(target)
            finally:
                temporary.unlink(missing_ok=True)
