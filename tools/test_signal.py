"""Procedural bench signals, mirrored by the static-host fallback in src/catalog.js."""
import math


def two_channel_signal():
    rate = 250
    channels = []
    for k, name in enumerate(("A", "B")):
        phase = (0.0, 1.2)[k]
        values = []
        for i in range(30 * rate):
            t = i / rate
            frequency = 10 + 5 * math.sin(t * .37 + k * 1.8) + k * 6
            phase += 2 * math.pi * frequency / rate
            values.append((4 + 1.9 * math.cos(.63 * t + k)) * math.sin(phase)
                          + 2.4 * math.sin(2 * math.pi * (3 + k) * t + .3))
        channels.append({"name": name, "values": values})
    return {"sampleRate": rate, "startTime": 0, "unit": "µV", "channels": channels}


def pulse_train():
    """Four six-second settings of a triangular pulse generator."""
    rate = 125
    values = []
    for period, width, height in ((24, 4, 140), (11, 2, 230), (36, 7, 90), (16, 3, 180)):
        for i in range(6 * rate):
            phase = i % period
            pulse = max(0, width - abs(phase - width))
            values.append(400 + height * pulse // width)
    return {"sampleRate": rate, "startTime": 0, "unit": "counts",
            "channels": [{"name": "Pulse", "values": values}]}


GENERATORS = {"two-channel": two_channel_signal, "pulse-train": pulse_train}
