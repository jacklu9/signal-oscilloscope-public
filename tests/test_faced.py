import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import faced
from serve import merged_catalog


class FacedTests(unittest.TestCase):
    def test_participant_keys_and_existing_archives(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "local-data").mkdir()
            (root / "catalog.json").write_text('{"version":1,"participants":[]}')
            archive = {"id": "anger", "label": "Anger", "video": 3, "profile": "original"}
            local = {"version": 1, "participants": [{"id": "sub-122", "trials": [archive]}]}
            (root / "local-data/catalog.json").write_text(json.dumps(local))
            groups = merged_catalog(root)["participants"]
        trials = {(g["id"], t["id"]): t for g in groups for t in g["trials"]}
        self.assertEqual(len(trials), 7)
        self.assertEqual(trials["sub-122", "video-03"]["profile"], "original")
        self.assertNotIn("profile", trials["sub-000", "video-03"])
        self.assertEqual(trials["sub-001", "video-03"]["label"], "video-03 · City of Life and Death")

    def test_bad_upstream_samples_are_not_cached(self):
        path, segment = next(iter(faced.BY_PATH.items()))
        start = segment["startSample"]
        first = faced.HEADER + (start // 1000) * faced.STRIDE
        size = 31 * faced.STRIDE
        response = io.BytesIO(bytes(size))
        response.status = 206
        response.headers = {"Content-Range": f"bytes {first}-{first+size-1}/999999999"}
        with tempfile.TemporaryDirectory() as folder, patch.object(faced, "urlopen", return_value=response):
            with self.assertRaisesRegex(ValueError, "fingerprint"):
                faced.ensure_recording(Path(folder), path)
            self.assertFalse((Path(folder) / path).exists())
