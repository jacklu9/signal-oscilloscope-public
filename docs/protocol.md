# sensor.v1 wire format

One connection carries one regularly sampled stream with a shared unit and sampling clock across its physical channels. A browser input slot owns one receiver. Two slots independently accept different sources, rates, units and packet sizes. Sample j occurred at j / sampleRate seconds relative to that stream's start. After N samples the covered interval is [0, N / sampleRate). Network jitter, wall time and repaint rate do not alter this clock. For irregular or asynchronous devices, preserve the upstream timestamps and resample to a declared grid, or use separate sessions.

The front panel measures uptime on the Mac's monotonic clock. An input can open at any point in that session. Its first sample has index 0. A valid end frame clears that input's trace, sculpture and sound while the other receiver keeps acquiring. The instrument remains ready for another connection until power-off. The shared sweep compares the recent samples as received on the Mac. Device-to-device synchronization would require a shared acquisition clock or timestamps from both devices.

## Complete example

Each line below is a complete UTF-8 JSON object. The outer sample array selects a channel. The inner array holds that channel's consecutive measurements.

```jsonl
{"v":1,"type":"hello","streamId":"pot-test","sampleRate":100,"unit":"counts","channels":["A0","A1"]}
{"v":1,"type":"samples","streamId":"pot-test","seq":0,"firstSample":0,"channels":[[501,509,518],[227,219,208]]}
{"v":1,"type":"samples","streamId":"pot-test","seq":1,"firstSample":3,"channels":[[528,536],[201,194]]}
{"v":1,"type":"end","streamId":"pot-test","seq":2,"nextSample":5}
```

| Frame | Contract |
|---|---|
| `hello` | First frame only. Version 1, stream ID of 1–128 UTF-16 code units, finite 1–50,000 Hz rate, a unit, and 1–64 named channels. Channel names must be unique after trimming and case folding. Keep channel order and units for the session. |
| `samples` | Sequence and first sample index begin at zero. Increment sequence by one, and the sample index by the preceding packet length per channel. All arrays are nonempty, equally long and finite. Packet lengths may vary. |
| `samples.de` | Optional existing DE, in delta/theta/alpha/beta/gamma order. Include five finite values in the packet that completes the relevant second. Split at each window boundary. The exclusive sample index for window j is ceil((j+1) × sampleRate). Omit DE to request online estimation. |
| `end` | Send the next sequence number and the next expected sample index. Flush pending samples first. |

All indices are nonnegative JSON safe integers. The receiver validates a whole packet before advancing its cursor. On gaps, overlaps, wrong IDs or malformed samples, the input reports an error. Start a fresh receiver and handshake to begin a new session. The acquisition side must report discontinuities it can detect. Sequence checks cannot reveal measurements interpolated by upstream software.

## Transport

- **USB serial and subprocesses** send one object per LF- or CRLF-terminated line. Write logs to stderr or a separate port. The bridge accepts up to 1 MiB per line. The example MCU firmware batches five samples every 50 ms.
- **SSE** sends one JSON packet per ordinary message event. The supplied bridge listens on `127.0.0.1:8765/stream`. A named transport event `end` carries `{"reason":"eof"}` on success or an error reason and message. The client closes the connection on completion. [Bridge implementation](../tools/bridge.py)
- **WebSocket** sends one packet per text message. The handshake metadata takes precedence over legacy manual settings. [Browser routing](../src/app.js)
- **Registered file replay** uses `GET /api/replay?participant=...&id=...`. The server emits approximately 40 ms of data per packet, paced with a monotonic clock and split at one-second boundaries. To seek, open a fresh connection with an integer sample index in `from`. The server transmits the prefix immediately and emits a named `ready` event. It then resumes paced transmission, or stops at that position if `hold=1`. [Replay implementation](../tools/replay.py)
- **Local DOM events** may be routed explicitly with `window.dispatchEvent(new CustomEvent('eeg-frame',{detail:{slot:2,packet}}))`, where `packet` is a sensor.v1 object and slot numbers are 1 and 2. An unaddressed packet can be delivered when exactly one slot is listening for events.
- **Stalls** leave the source clock at the last delivered sample. A live instrument can pause display and sound while acquisition continues. Each bridge process serves one acquisition. Two separate live sources can use different local bridge ports. [Setup examples](inputs.md)

## Embed the processor

```js
import {createReceiver} from './src/protocol.js';
import {createInstrument} from './src/instrument.js';

let instrument;
const receive = createReceiver({
  hello(config) { instrument = createInstrument(config); },
  samples(packet) {
    instrument.push(packet);
    const state = instrument.output();
    console.log(state.time, state.expression.intensity, state.layers[0].hueDegrees);
  }
});
for (const packet of packetsFromYourDevice) receive(packet);
```

Supply the packet sequence from your adapter. For two sources, construct two receivers and two instruments and mix their outputs after decoding. [Runnable input](../examples/bench.ndjson) · [Command-line mapper](../tools/map.mjs) · [JavaScript receiver](../src/protocol.js) · [Python writer](../tools/sensor_v1.py)
