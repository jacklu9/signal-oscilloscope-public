"""Serve the instrument and merge project/local catalogues on the loopback interface."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler
import json
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit
import webbrowser

from faced import add_to_catalog, ensure_recording
from local_http import LoopbackHTTPServer, is_local_request

ROOT = Path(__file__).resolve().parents[1]


def merged_catalog(root=ROOT):
    participants = {}
    for path in [root / "local-data" / "catalog.json", root / "catalog.json"]:
        if not path.is_file() and path.parent.name == "local-data":
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        if data.get("version") != 1 or not isinstance(data.get("participants"), list):
            raise ValueError(f"Invalid catalogue {path.name}")
        for person in data["participants"]:
            group = participants.setdefault(person["id"], {**person, "trials": []})
            known = {row["id"] for row in group["trials"]}
            for trial in person["trials"]:
                if trial["id"] in known:
                    raise ValueError(f"Duplicate trial {person['id']}/{trial['id']}")
                group["trials"].append(trial)
                known.add(trial["id"])
    add_to_catalog(participants)
    return {"version": 1, "participants": list(participants.values())}


class Preview(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".md": "text/plain; charset=utf-8"}

    def parse_request(self):
        if not super().parse_request():
            return False
        homepage = self.command == "GET" and self.path.partition("?")[0] in ("/", "/index.html")
        if not is_local_request(self.headers, homepage=homepage):
            self.send_error(403)
            return False
        return True

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/api/catalog":
            try:
                content = json.dumps(merged_catalog(), ensure_ascii=False).encode()
            except (ValueError, KeyError, OSError, TypeError) as error:
                self.send_error(500, "Invalid catalogue", str(error))
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)
        elif url.path == "/api/replay":
            from replay import serve_replay
            serve_replay(self, ROOT, merged_catalog(), parse_qs(url.query))
        else:
            super().do_GET()

    def send_head(self):
        segments = unquote(urlsplit(self.path).path).replace("\\", "/").split("/")
        if any(part.startswith(".") for part in segments):
            self.send_error(404)
            return None
        path = Path(self.translate_path(self.path)).resolve()
        try:
            relative = path.relative_to(ROOT)
        except ValueError:
            self.send_error(404)
            return None
        if any(part.startswith(".") or part == "__pycache__" for part in relative.parts):
            self.send_error(404)
            return None
        public = relative.as_posix() in {".", "index.html", "style.css", "catalog.json", "README.md", "LICENSE"}
        public = public or (relative.parts and relative.parts[0] in {"src", "assets", "docs", "examples"})
        if not public:
            # A private data directory may contain other experiments. Only
            # the raw, feature and model files actually named in a trial are served.
            entries = merged_catalog()["participants"]
            allowed = {(ROOT / trial[key]).resolve()
                       for group in entries for trial in group["trials"]
                       for key in ("raw", "signal", "profile") if trial.get(key)}
            if path in allowed:
                try:
                    ensure_recording(ROOT, relative.as_posix())
                except (OSError, ValueError) as error:
                    self.send_error(503, "FACED source unavailable", str(error))
                    return None
            if path not in allowed or not path.is_file():
                self.send_error(404)
                return None
        return super().send_head()

    def list_directory(self, path):
        self.send_error(404)
        return None


class LocalServer(LoopbackHTTPServer):
    request_queue_size = 128


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--open", action="store_true", help="Open the instrument in your browser")
    args = parser.parse_args()
    handler = partial(Preview, directory=str(ROOT))
    with LocalServer(("127.0.0.1", args.port), handler) as server:
        address = f"http://127.0.0.1:{server.server_port}/"
        print(address, flush=True)
        if args.open:
            webbrowser.open(address)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
