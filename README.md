# Signal Oscilloscope

A two-input instrument for turning electrical signals into moving translucent surfaces and spatial music. The bench stays on and listens between recordings. Each input has its own receiver, sample clock, analysis state and audio voices. Recorded excerpts arrive as paced sensor packets over a local connection. The instrument generates the sound and image as samples arrive.

## Connect a signal

From the project directory on a Mac with Python 3.10 or later, run the command below. The local instrument also opens from the included macOS launcher. Running the instrument requires no package installation.

```sh
python3 tools/serve.py --open
```

1. Open the [local instrument](http://127.0.0.1:8790/). It powers on with empty sockets. **Uptime** measures time since power-on. Under **CH 1**, choose a source group and signal.
2. Connect **CH 2** whenever you want. Each recording plays from its own first sample. With two 30-second recordings connected 20 seconds apart, both play during seconds 20–30, only CH 2 plays during seconds 30–50, and the powered bench listens in silence after second 50. Each socket has its own **File position**, **Pause**, **Replay** and **Unplug** controls.
3. Both colour sculptures overlap on the left. The right screen shows the raw electrical traces on one grid, with a white solid line for CH 1 and a grey dashed line for CH 2. The two traces start at the same vertical position. Choose one electrode per socket, use each channel’s **Position** to move the two traces apart, and set each scale in the source’s own units per division. **Time/div**, the edge trigger and **Freeze** operate on the shared sweep. This follows the vertical position, scale and time-base controls of a conventional scope. [Tektronix front-panel guide](https://www.tek.com/en/documents/primer/oscilloscope-systems-and-controls)
4. **Stereo separation** starts at **Centered mix**, with both inputs audible in both ears. Move it toward **Split L / R** to put CH 1 progressively farther left and CH 2 farther right. At full split each input, including its echoes, reaches only its own speaker. Trace position and stereo placement are independent controls.
5. Open **Signal workbench** to inspect either source’s measured bands, dictionary readout and sound controls. **Power** disconnects both sockets and stops the bench clock. Switch it on again to start with an empty bench.

On the Mac server, select a FACED participant and recording on either input, e.g. **sub-000 → video-03 · City of Life and Death**. The seven excerpts are indexed by the original participant, stimulus number and film title. Each selection fetches a verified NEMAR excerpt on first use and then plays from local storage. **Test signals** also offers a dual waveform and a pulse train. [Recording list and offline use](docs/catalog.md)

## Signal path

```mermaid
flowchart LR
  F[FACED waveform and optional window features] --> R[Paced Mac replay]
  M[Muse headband] --> L[Bluetooth acquisition and local LSL]
  U[Arduino or STM32] --> S[USB serial]
  L --> B[Local bridge]
  S --> B
  R -->|sensor.v1| V[One receiver per slot]
  B -->|sensor.v1| V
  V --> O[Raw electrode trace]
  V --> E[One-second features and dictionary readout]
  E --> P[Continuous expressive weights]
  P --> A[Harmonic parts and stereo output]
  P --> G[Colour and translucent geometry]
```

The nine expressive colours are an authored musical and visual vocabulary. The decoder receives signal measurements and latent mixtures. The selector identifies FACED recordings by participant, stimulus index and original title. The archived EEG model scored worse than its same-film baseline on the earlier six-person evaluation. The instrument has not been validated for estimating a person's emotions. [Mapping, score and studies](docs/method.md)

| Source | How to connect |
|---|---|
| FACED or another recording | Register a waveform and optional paired DE in the ignored `local-data/` directory. [Local catalogue](docs/catalog.md) |
| Software sensor | Run `python3 tools/bridge.py --demo` and connect a slot to `http://127.0.0.1:8765/stream`. [Device inputs](docs/inputs.md) |
| Muse | Select a compatible headset's local LSL outlet. The adapter reads its actual sampling rate, labels and units. [Muse guide](docs/inputs.md) |
| Arduino or STM32 | Connect a board over USB serial. Firmware examples cover Arduino Uno and NUCLEO-F446RE. [Wiring and firmware](docs/hardware.md) |
| Another program | Send a handshake, ordered sample packets and an end frame over SSE or WebSocket. [Protocol and embedding](docs/protocol.md) |

## Research replay and availability

The distributed instrument fetches the seven indexed FACED excerpts and processes them through the calibrated proxy. The full-channel DE and frozen encoder profiles used for three research excerpts are separate local research artifacts. Registering those profiles enables archived-coefficient replay; downloading the raw excerpts alone uses the proxy path. The repository includes the proxy calibration and dictionary, while full encoder training and the six-participant evaluation belong to the separate research workflow. [Archive registration](docs/catalog.md#verified-full-channel-archives) · [Processing method](docs/method.md)

## Use the processing core without a browser

Node.js 20 or later can read sensor.v1 NDJSON and emit one JSON state per sample packet, with raw contours, representation provenance, expressive weights, four surfaces, lighting and audio controls. The bench example contains two seconds of synthetic ADC counts.

```sh
node tools/map.mjs < examples/bench.ndjson
```

To send the same file over the local bridge, run `python3 tools/bridge.py --input examples/bench.ndjson`.

For a listening comparison, the following command exports a stereo WAV through the live score and Web Audio graph. Start the preview server first and install the browser driver as shown below. Substitute the IDs from your catalogue. Exports are optional listening copies. The live interface always computes from the incoming samples.

```sh
node tools/render-audition.mjs --participant test-signals --record two-channel --from 2 --seconds 12 --out /tmp/scope-audition.wav
```

## Verify a build

```sh
npm test
python3 -m unittest discover -s tests -p 'test_*.py'
npm ci
npx playwright-core install chromium
npm run test:browser
```

For a computer with Google Chrome installed, set `SCOPE_BROWSER_CHANNEL=chrome` to use that browser instead of downloading Chromium. The browser check exercises independently timed inputs, the shared display, stereo routing and the power cycle. To audit registered FACED archives locally, start the instrument and run `node tools/verify-replay.mjs`. This compares all samples, all supplied DE windows and all 32 coefficients per window. Device integration tests use local TCP, a pseudo-terminal and, when pylsl is installed, a real software LSL outlet.

The distributed voices are two CC0 actor vowels. The other instruments are synthesized. The repository distributes the FACED segment index and sample fingerprints. Downloaded waveforms and optional research profiles stay in local storage. [Voice credits and provenance](assets/voices/CREDITS.md) · [FACED dataset](https://doi.org/10.1038/s41597-023-02650-w)
