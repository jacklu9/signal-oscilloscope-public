# Connect a live source

Each instrument input accepts its own recording or stream. Use **Live input** on the desired channel and enter a loopback SSE or WebSocket address. Each source declares its own sampling clock, units and electrode order. For two separate live devices, run one bridge per device, on different ports. Each bridge serves one connection. A recording can play alongside either device.

## Try the receiver without hardware

```sh
python3 tools/bridge.py --demo --seconds 30
```

Connect to `http://127.0.0.1:8765/stream`. This demonstration generates two waveforms at 1,000 Hz in µV. For an independent second source, run the following in another terminal and connect the other slot to `http://127.0.0.1:8766/stream`. The example file contains two seconds of ADC counts at 16 Hz. The scope keeps the units and the sample rate of each source.

```sh
python3 tools/bridge.py --port 8766 --input examples/bench.ndjson
```

## Arduino or STM32 over USB serial

1. Make the board send a sensor.v1 handshake followed by continuous, ordered sample packets. Use the actual sensor units. The supplied board examples send ADC counts.
2. Run `python3 tools/serial_input.py --list`, identify the port and close any serial monitor using it.
3. Substitute that port in the command below. Connect the desired slot to the bridge URL shown in the terminal, then start sampling on the board. The bridge opens the serial adapter after a listener connects. Opening a port may reset the board.

```sh
python3 tools/bridge.py --command python3 tools/serial_input.py --port /dev/cu.usbmodem1101 --baud 115200
```

Serial uses 8N1 without flow control. The adapter waits 20 seconds for activity by default, configurable with `--idle-timeout`. For an older device sending bare channel arrays, also specify its actual metadata on the adapter command, for example `--rate 250 --unit counts --channels A0,A1`. A new session must start with its first packet. Units, pin assignments and firmware setup are documented in the [board guide](hardware.md).

## Muse over local LSL

1. Create an EEG outlet with a supported headband and acquisition app. With MuseLSL, check your Bluetooth model and backend against its compatibility information, then use the device name reported by `muselsl list`. Use the same local discovery configuration on both ends. [MuseLSL](https://github.com/alexandrebarachant/muse-lsl#usage) · [liblsl configuration](https://labstreaminglayer.readthedocs.io/projects/liblsl/guide/configuration.html)

   ```sh
   muselsl list
   LSLAPICFG="$PWD/tools/lsl-local.cfg" muselsl stream --name YOUR_DEVICE_NAME
   ```

2. From a second terminal at the project root, install the Python binding and check the outlet. Some platforms require a separate liblsl installation. [pylsl installation](https://pypi.org/project/pylsl/)

   ```sh
   python3 -m venv .venv
   .venv/bin/python -m pip install pylsl
   .venv/bin/python tools/muse_lsl.py --list
   ```

3. Select the outlet by its actual name and source ID, start the bridge and connect a slot to its URL.

   ```sh
   python3 tools/bridge.py --command .venv/bin/python tools/muse_lsl.py --name Muse --source-id YOUR_LSL_SOURCE_ID
   ```

The adapter preserves channel order, reads the actual rate and units, and includes AUX when present. Fill missing verified metadata with `--labels` and `--unit`. Sampling stops at a reversed timestamp, a gap over 1.8 nominal periods, or eight seconds of inactivity. Adjust `--max-gap-periods` or `--idle-timeout` if required by the outlet. Set `--samples 2560` to end normally at a specific count. The adapter can only evaluate timing as reported by the upstream source. [MuseLSL outlet metadata](https://github.com/alexandrebarachant/muse-lsl/blob/master/muselsl/lsl_outlet.py) · [pylsl inlet](https://github.com/labstreaminglayer/pylsl/blob/main/src/pylsl/inlet.py)

## Other acquisition programs

```sh
python3 tools/bridge.py --command python3 -u my_sensor.py
python3 -u my_sensor.py | python3 tools/bridge.py
python3 tools/bridge.py --input session.ndjson
```

The bridge accepts sensor.v1 NDJSON. Bare legacy samples require explicit rate, units and ordered channel names. A file is paced using its handshake. A device program supplies its own timing. Send optional five-band DE only with the packet that closes its one-second window. Run the bridge again to begin another session. [Wire format and discontinuities](protocol.md)

## Verification

```sh
python3 -m unittest discover -s tests -p 'test_sensor_inputs.py' -v
```

Local tests cover an HTTP client, a pseudo-terminal, fragmented serial bytes, malformed sequences, early termination and timed file replay. Installing pylsl enables tests between an actual synthetic LSL outlet, its inlet and the HTTP receiver, including detection of a timestamp gap. Physical Muse, Arduino and STM32 devices still require bench testing.
