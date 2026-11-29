"""sensor.v1 validation and UTF-8 NDJSON helpers shared by the Mac inputs."""
import json
import math
import os
import sys


MAX_LINE = 1024 * 1024
MAX_INDEX = 2**53 - 1


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def index(value):
    return type(value) in (int,float) and 0 <= value <= MAX_INDEX and value==int(value)


def sample_count(packet, channel_count):
    rows = packet.get("channels")
    if not isinstance(rows, list) or len(rows) != channel_count:
        raise ValueError("Sample channel count differs from the handshake.")
    if not all(isinstance(row, list) and row for row in rows):
        raise ValueError("Each channel requires a nonempty sample array.")
    n = len(rows[0])
    if any(len(row) != n or not all(map(finite,row)) for row in rows):
        raise ValueError("Every channel must contain the same number of finite samples.")
    if packet.get("de") is not None:
        de = packet["de"]
        if not isinstance(de,list) or len(de) != 5 or not all(map(finite,de)):
            raise ValueError("DE requires five finite values.")
    return n


def check_de_boundary(packet,start,n,rate):
    if packet.get("de") is None:
        return
    window = math.floor((start+n-1)/rate+1e-10)
    if start+n != math.ceil((window+1)*rate-1e-9):
        raise ValueError("A DE packet must close its one-second window.")


class Writer:
    def __init__(self, stream_id, sample_rate, unit, channels):
        if (not isinstance(stream_id,str) or not stream_id.strip() or
            len(stream_id.encode("utf-16-le","surrogatepass"))>256):
            raise ValueError("streamId must contain 1 to 128 UTF-16 code units.")
        if not finite(sample_rate) or not 1 <= sample_rate <= 50000:
            raise ValueError("Sample rate must be finite and between 1 and 50000 Hz.")
        if not isinstance(unit,str) or not unit.strip():
            raise ValueError("Specify a unit. Use a.u. for arbitrary units.")
        if (not isinstance(channels,list) or not 1 <= len(channels) <= 64 or
            not all(isinstance(name,str) and name.strip() for name in channels) or
            len({name.strip().lower() for name in channels}) != len(channels)):
            raise ValueError("Provide 1 to 64 unique channel names.")
        self.stream_id, self.rate, self.unit, self.channels = stream_id, sample_rate, unit, channels[:]
        self.seq, self.count = 0, 0

    def header(self, kind):
        return {"v": 1, "type": kind, "streamId": self.stream_id}

    def hello(self):
        return {**self.header("hello"), "sampleRate": self.rate, "unit": self.unit, "channels": self.channels[:]}

    def samples(self, channels, de=None):
        frame = {**self.header("samples"), "seq": self.seq, "firstSample": self.count, "channels": channels}
        if de is not None:
            frame["de"] = de
        n = sample_count(frame,len(self.channels))
        check_de_boundary(frame,self.count,n,self.rate)
        if self.count+n > MAX_INDEX or self.seq == MAX_INDEX:
            raise ValueError("Sample index exceeds the safe integer range.")
        self.count += n
        self.seq += 1
        return frame

    def end(self):
        return {**self.header("end"), "seq": self.seq, "nextSample": self.count}


def chunks_from(fd):
    while True:
        chunk = os.read(fd,65536)
        if not chunk:
            return
        yield chunk


def objects_from(chunks):
    pending = bytearray()
    number = 0
    for chunk in chunks:
        for i, part in enumerate(chunk.split(b"\n")):
            if i:
                if pending.strip():
                    number += 1
                    yield parse_line(pending,number)
                pending.clear()
            pending.extend(part)
            if len(pending)>MAX_LINE:
                raise ValueError("The line exceeds 1 MiB. Use smaller packets.")
    if pending.strip():
        yield parse_line(pending,number+1)


def parse_line(line,number):
    try:
        obj = json.loads(line.decode("utf-8"))
        if not isinstance(obj,dict):
            raise ValueError("Each line must contain one JSON object.")
        return obj
    except (ValueError,RecursionError) as error:
        raise ValueError(f"Invalid line {number}. {error}") from error


def to_protocol(objects, legacy, *, finite_file=False):
    """Validate formal input; wrap a legacy stream with its declared metadata."""
    writer, formal = None, None
    objects = iter(objects)
    for number, obj in enumerate(objects,1):
        try:
            if formal is None:
                formal = any(k in obj for k in ("v","type","seq","firstSample","streamId","nextSample"))
                if not formal:
                    writer = Writer(*legacy)
                    yield writer.hello()
            if not formal:
                if any(k in obj for k in ("v","type","seq","firstSample","streamId","nextSample")):
                    raise ValueError("Protocol formats changed during the acquisition.")
                sample_count(obj,len(writer.channels))
                yield writer.samples(obj["channels"],obj.get("de"))
                continue
            if not index(obj.get("v")) or obj["v"]!=1:
                raise ValueError("Expected sensor.v1.")
            kind = obj.get("type")
            if writer is None:
                if kind!="hello":
                    raise ValueError("The first frame must be hello.")
                writer = Writer(obj.get("streamId"),obj.get("sampleRate"),obj.get("unit"),obj.get("channels"))
            else:
                if obj.get("streamId")!=writer.stream_id or not index(obj.get("seq")) or obj["seq"]!=writer.seq:
                    raise ValueError("Unexpected stream ID or packet sequence.")
                if kind=="samples":
                    if not index(obj.get("firstSample")) or obj["firstSample"]!=writer.count:
                        raise ValueError("Sample indices contain a gap or overlap.")
                    n = sample_count(obj,len(writer.channels))
                    check_de_boundary(obj,writer.count,n,writer.rate)
                    if writer.count+n>MAX_INDEX or writer.seq==MAX_INDEX:
                        raise ValueError("Sample or packet index exceeds the safe range.")
                    writer.count += n
                    writer.seq += 1
                elif kind=="end":
                    if not index(obj.get("nextSample")) or obj["nextSample"]!=writer.count:
                        raise ValueError("The end frame has the wrong sample index.")
                    if finite_file and next(objects,None) is not None:
                        raise ValueError("Additional data follows the end frame.")
                    yield obj
                    return
                else:
                    raise ValueError("Expected a samples or end frame.")
            yield obj
        except (ValueError,OverflowError,RecursionError) as error:
            raise ValueError(f"Invalid frame {number}. {error}") from error
    if writer is None:
        raise ValueError("Input closed before the first frame.")
    if formal:
        raise ValueError("Stream disconnected before the end frame.")
    yield writer.end()


def write_frame(frame):
    encoded = json.dumps(frame, ensure_ascii=False, separators=(",",":"), allow_nan=False).encode("utf-8")
    sys.stdout.buffer.write(encoded+b"\n")
    sys.stdout.buffer.flush()
