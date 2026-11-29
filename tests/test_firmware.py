"""Host-side checks for the NDJSON sender shared by Uno and STM32."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
HEADER_DIR = ROOT / "examples/arduino/sensor_stream"

HARNESS = r'''
#include "sensor_sender.h"
#include <stdlib.h>
#include <string.h>
static bool blocked;
static uint16_t reads;
static bool sample(uint16_t *a, uint16_t *b) {
    *a = 100 + reads; *b = 600 + reads++; return true;
}
static size_t serial(const char *src, size_t len) {
    if (blocked) return 0;
    return fwrite(src, 1, len > 3 ? 3 : len, stdout);
}
int main(int argc, char **argv) {
    SensorSender sender = {0};
    sender.id="mock"; sender.channel_a="A0"; sender.channel_b="A1";
    bool stall = argc > 1 && strcmp(argv[1],"stall") == 0;
    bool missed = argc > 1 && strcmp(argv[1],"missed") == 0;
    for (uint32_t t=0; t<360000; t+=250) {
        blocked = stall && t>=80000 && t<250000;
        if (missed && t>=92000 && t<121000) continue;
        sensor_poll(&sender, UINT32_MAX-65000u+t, t>=10000 && t<184000, sample, serial);
    }
    return 0;
}
'''


@unittest.skipUnless(shutil.which("cc"), "uses the system C compiler")
class FirmwareWireTest(unittest.TestCase):
    def test_sample_order_end_and_backpressure(self):
        with tempfile.TemporaryDirectory() as work:
            src = Path(work) / "sender.c"
            binary = Path(work) / "sender"
            src.write_text(HARNESS)
            subprocess.run(["cc", "-std=c11", "-Wall", "-Wextra", "-Werror",
                            "-I", str(HEADER_DIR), str(src), "-o", str(binary)], check=True)
            for mode, total in (("normal", 17), ("stall", 10), ("missed", 5)):
                with self.subTest(mode=mode):
                    output = subprocess.check_output([str(binary), mode], text=True)
                    messages = [json.loads(line) for line in output.splitlines()]
                    self.assertEqual(messages[0], {"v": 1, "type": "hello", "streamId": "mock",
                                     "sampleRate": 100, "unit": "counts", "channels": ["A0", "A1"]})
                    next_sample = 0
                    samples = messages[1:-1]
                    for seq, packet in enumerate(samples):
                        a, b = packet["channels"]
                        self.assertEqual((packet["v"], packet["type"], packet["streamId"],
                                          packet["seq"], packet["firstSample"]),
                                         (1, "samples", "mock", seq, next_sample))
                        self.assertTrue(1 <= len(a) <= 5)
                        self.assertEqual(a, list(range(100 + next_sample, 100 + next_sample + len(a))))
                        self.assertEqual(b, [v + 500 for v in a])
                        next_sample += len(a)
                    self.assertEqual(next_sample, total)
                    self.assertEqual(messages[-1], {"v": 1, "type": "end", "streamId": "mock",
                                                   "seq": len(samples), "nextSample": total})


if __name__ == "__main__":
    unittest.main()
