"""Read a local USB CDC serial port on macOS/Linux and emit sensor.v1 NDJSON."""
import argparse
from glob import glob
import math
import os
import select
import sys
import termios
from time import monotonic
import tty

from sensor_v1 import objects_from, to_protocol, write_frame


def serial_bytes(fd, idle):
    last = monotonic()
    while True:
        ready, _, _ = select.select([fd],[],[],min(idle, .5))
        if ready:
            try:
                data = os.read(fd,65536)
            except BlockingIOError:
                continue
            if not data:
                raise ValueError("Serial port disconnected.")
            last = monotonic()
            yield data
        elif monotonic()-last >= idle:
            raise ValueError("Serial input timed out. Check the port, device and baud rate.")


def main():
    parser = argparse.ArgumentParser(description="Read sensor packets from an Arduino or STM32 USB serial port.")
    parser.add_argument("--list",action="store_true",help="List local USB serial ports")
    parser.add_argument("--port",help="For example /dev/cu.usbmodem1101")
    parser.add_argument("--baud",type=int,default=115200)
    parser.add_argument("--idle-timeout",type=float,default=20)
    parser.add_argument("--rate",type=float,help="Sample rate of legacy packets")
    parser.add_argument("--unit",help="Unit for legacy samples, e.g. counts or mV")
    parser.add_argument("--channels",help="Comma-separated channel names for legacy packets")
    parser.add_argument("--stream-id",default="usb-sensor",help="Stream ID for legacy packets")
    args = parser.parse_args()
    if args.list:
        for path in sorted(set(glob("/dev/cu.*")+glob("/dev/ttyACM*")+glob("/dev/ttyUSB*"))):
            print(path)
        return
    speed = getattr(termios,"B"+str(args.baud),None)
    if not args.port or speed is None or not math.isfinite(args.idle_timeout) or args.idle_timeout<=0:
        parser.error("Provide a serial port, supported baud rate and positive idle timeout.")
    names = [v.strip() for v in args.channels.split(",")] if args.channels else None
    legacy = (args.stream_id,args.rate,args.unit,names)
    try:
        fd = os.open(args.port, os.O_RDWR|os.O_NOCTTY|os.O_NONBLOCK)
        try:
            original = termios.tcgetattr(fd)
            try:
                tty.setraw(fd,termios.TCSANOW)
                mode = termios.tcgetattr(fd)
                mode[2] |= termios.CLOCAL|termios.CREAD
                mode[2] &= ~getattr(termios,"CRTSCTS",0)
                mode[4] = mode[5] = speed
                termios.tcsetattr(fd,termios.TCSANOW,mode)
                for frame in to_protocol(objects_from(serial_bytes(fd,args.idle_timeout)),legacy):
                    write_frame(frame)
            finally:
                try:
                    termios.tcsetattr(fd,termios.TCSANOW,original)
                except (OSError,termios.error):
                    pass  # A disconnected USB device cannot restore its terminal attributes.
        finally:
            os.close(fd)
    except KeyboardInterrupt:
        return
    except (OSError,ValueError,termios.error) as error:
        parser.exit(1,f"Serial acquisition ended. {error}\n")


if __name__=="__main__":
    main()
