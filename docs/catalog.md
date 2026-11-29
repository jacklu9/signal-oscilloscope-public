# Recording catalogue

The Mac server offers the last 30 seconds of seven FACED viewings. Each contains 30,000 original samples per electrode (Oz and Cz, 1,000 Hz, µV). Select a participant and use the original stimulus index or title to find a recording. Two different participants can play the same stimulus on separate inputs.

| Participant | Stimulus | Dataset title |
| --- | --- | --- |
| sub-000, sub-001, sub-122 | video-03 | City of Life and Death |
| sub-122 | video-04 | Trainspotting |
| sub-122 | video-12 | Gangs of New York |
| sub-122 | video-21 | The Theory of Everything |
| sub-122 | video-24 | Night at the Museum Ⅲ |

On first use, the server reads the required byte range from the public BDF recording, extracts the two channels, verifies their signed 24-bit samples against the segment fingerprint, and converts them to microvolts. Later playback works offline. The [index](../assets/faced/segments.json) specifies the starting sample on the original recording clock. Replay time starts at zero for each input. The browser-only static preview includes the synthetic sources.

Data credit: Jingjing Chen et al., FACED, NEMAR nm000112 v1.1.4 (CC BY 4.0). These excerpts select two electrodes and round calibrated voltages to five decimal places. [Dataset and licence](https://doi.org/10.82901/nemar.nm000112) · [Original stimulus table](https://data.nemar.org/nm000112/v1.1.4/stimuli/stimuli.tsv) · [Publication](https://doi.org/10.1038/s41597-023-02650-w)

## Register a local source

Place recordings you have permission to use in `local-data/`. The Mac service merges its `local-data/catalog.json` with the distributed `catalog.json`. Reload the instrument to see the new source in either channel. Labels are display names. Paths start at the project root. Each trial ID must be unique within its participant or source group.

Put this entry in `local-data/catalog.json`.

```json
{
  "version": 1,
  "participants": [{
    "id": "bench",
    "label": "Bench",
    "trials": [{
      "id": "run-01",
      "label": "Potentiometer",
      "raw": "local-data/bench/raw-scope.json"
    }]
  }]
}
```

A minimal `local-data/bench/raw-scope.json` follows. Time is in seconds. Channels have names, equal lengths and a common sampling rate and unit. The trace works immediately on short recordings. The spectral readout needs a full one-second window.

```json
{"startTime":0,"sampleRate":100,"unit":"counts","channels":[
  {"name":"A0","values":[501,509,518,528,536]},
  {"name":"A1","values":[227,219,208,201,194]}
]}
```

For an existing sequence of one-second DE windows, add `"signal":"local-data/bench/signal.json"` to the entry. The DE file contains `featureNames` (delta, theta, alpha, beta and gamma) and `frames` (each with start time `t` and five `values`). Frames start at the waveform's `startTime`, step by one second and cover the waveform exactly. The five-sample example above is intended for raw-only use. Use the same `recordId`, or `participantId` and `trialId`, in both source files. The browser import limit is 25 MiB per file.

## Verified full-channel archives

The downloadable excerpts use the calibrated proxy by default. The full-channel DE and frozen encoder profiles are separate local research artifacts and are not included in this repository. A research installation with those outputs can additionally register `profile`, `rawHash`, a nonempty `signalHashes` array, `profileHash` and the integer FACED video index `video`. Hashes are lowercase SHA-256 digests of the exact file bytes. The profile carries ordered coefficient windows, paired DE, a dictionary, readout calibration and a sourced story condition. The three supported historical archives are 30 one-second windows, 1,000 Hz, µV and their original two-channel order. Recompute the live transport audit with `node tools/verify-replay.mjs` against the local server. An unregistered recording enters the signal-derived proxy path. [Processing method](method.md) · [FACED data](https://doi.org/10.1038/s41597-023-02650-w)
