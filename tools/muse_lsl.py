"""Read a same-Mac LSL EEG outlet (e.g. MuseLSL), emit sensor.v1 NDJSON."""
import argparse
import math
import os
from pathlib import Path
import sys
from time import monotonic
from xml.etree import ElementTree

from sensor_v1 import Writer, write_frame


def unit_name(value):
    name = value.strip().replace("μ","u").replace("µ","u").lower()
    for canonical, aliases in (("µV",("uv","microvolt","microvolts","uvolt","uvolts")),
                               ("mV",("mv","millivolt","millivolts")),
                               ("V",("v","volt","volts")),("nV",("nv","nanovolt","nanovolts"))):
        if name in aliases:
            return canonical
    return value.strip()


def metadata(info, declared_unit, declared_labels):
    count = info.channel_count()
    desc = ElementTree.fromstring(info.as_xml()).findall("./desc/channels/channel")
    names = [c.findtext("label", "").strip() for c in desc]
    if declared_labels:
        supplied = [v.strip() for v in declared_labels.split(",")]
        if any(old and old!=new for old,new in zip(names,supplied)):
            raise ValueError("Supplied labels conflict with the LSL channel order.")
        names = supplied
    if len(names)!=count or any(not v for v in names):
        raise ValueError("Incomplete channel names. Check the source order and supply --labels.")
    units = [unit_name(c.findtext("unit","")) for c in desc]
    known = {v for v in units if v}
    if len(known)>1:
        raise ValueError("Normalize mixed LSL channel units at the source.")
    if declared_unit:
        declared_unit = unit_name(declared_unit)
        if known and known != {declared_unit}:
            raise ValueError("The supplied unit conflicts with the LSL metadata.")
        return names, declared_unit
    if len(units)!=count or any(not v for v in units):
        raise ValueError("Missing LSL unit. Check the device values and supply --unit.")
    return names, units[0]


def main():
    parser = argparse.ArgumentParser(description="Read a local MuseLSL or other EEG outlet.")
    parser.add_argument("--list",action="store_true",help="List local EEG outlets")
    parser.add_argument("--name",default="Muse",help="Exact LSL outlet name (default Muse)")
    parser.add_argument("--source-id",help="LSL source_id for selecting between outlets with the same name")
    parser.add_argument("--stream-id",default="muse-local",help="Stream ID for the sensor.v1 session")
    parser.add_argument("--labels",help="Verified channel labels in order, separated by commas")
    parser.add_argument("--unit",help="Verified unit to use when metadata is missing")
    parser.add_argument("--samples",type=int,help="End normally after this many samples per channel")
    parser.add_argument("--idle-timeout",type=float,default=8)
    parser.add_argument("--max-gap-periods",type=float,default=1.8,help="Maximum allowed timestamp gap in nominal sample periods")
    args = parser.parse_args()
    if (args.samples is not None and args.samples<1 or not math.isfinite(args.idle_timeout)
        or args.idle_timeout<=0 or not math.isfinite(args.max_gap_periods) or args.max_gap_periods<1):
        parser.error("Check --samples, --idle-timeout and --max-gap-periods.")
    os.environ["LSLAPICFG"] = str(Path(__file__).with_name("lsl-local.cfg").resolve())
    try:
        import pylsl
    except (ImportError,RuntimeError) as error:
        parser.exit(1,f"Install pylsl and its liblsl runtime. {error}\n")
    inlet = writer = None
    try:
        candidates = [s for s in pylsl.resolve_streams(wait_time=2) if s.type().upper()=="EEG"]
        if args.list:
            for s in candidates:
                print(f"{s.name()}  {s.source_id()}  {s.nominal_srate():g} Hz  {s.channel_count()} ch")
            return
        matches = [s for s in candidates if s.name()==args.name and
                   (args.source_id is None or s.source_id()==args.source_id)]
        if len(matches)!=1:
            raise ValueError(f"Found {len(matches)} matching EEG outlets. Use --list and specify name and source ID.")
        inlet = pylsl.StreamInlet(matches[0],max_buflen=5,recover=False)
        inlet.open_stream(timeout=5)
        info = inlet.info(timeout=5)
        if info.channel_format() in (pylsl.cf_string,pylsl.cf_undefined):
            raise ValueError("This LSL outlet requires a numeric sample format.")
        names, unit = metadata(info,args.unit,args.labels)
        rate = info.nominal_srate()
        writer = Writer(args.stream_id,rate,unit,names)
        write_frame(writer.hello())
        latest, previous = monotonic(), None
        while args.samples is None or writer.count<args.samples:
            rows, timestamps = inlet.pull_chunk(timeout=.2,max_samples=min(256,max(1,round(rate*.04))))
            if not rows:
                if monotonic()-latest>args.idle_timeout:
                    raise ValueError("The LSL outlet timed out while waiting for samples.")
                continue
            latest = monotonic()
            n = len(rows) if args.samples is None else min(len(rows),args.samples-writer.count)
            if len(timestamps)!=len(rows) or any(len(row)!=len(names) for row in rows[:n]):
                raise ValueError("LSL samples disagree with the declared channels or timestamps.")
            for stamp in timestamps[:n]:
                if not math.isfinite(stamp) or (previous is not None and
                    (stamp<=previous or (stamp-previous)*rate>args.max_gap_periods)):
                    raise ValueError("Acquisition stopped after a reversed timestamp or a sampling gap.")
                previous = stamp
            write_frame(writer.samples([list(channel) for channel in zip(*rows[:n])]))
        write_frame(writer.end())
    except KeyboardInterrupt:
        if writer is not None:
            write_frame(writer.end())
    except (ValueError,RuntimeError,OSError,OverflowError,ElementTree.ParseError) as error:
        parser.exit(1,f"Muse / LSL acquisition ended. {error}\n")
    finally:
        if inlet is not None:
            inlet.close_stream()


if __name__=="__main__":
    main()
