"""Keep the preview and acquisition bridge accessible to local pages only."""
from http.server import ThreadingHTTPServer
from socketserver import TCPServer
from urllib.parse import urlsplit


LOCAL_NAMES = {"localhost", "127.0.0.1", "::1"}


class LoopbackHTTPServer(ThreadingHTTPServer):
    def server_bind(self):
        # HTTPServer's default also reverse-resolves the bound address before
        # listening. Both local tools advertise the numeric address directly.
        TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]


def is_local_request(headers, *, homepage=False):
    origin = headers.get("Origin")
    try:
        host = urlsplit("//" + headers.get("Host", ""))
        if host.hostname not in LOCAL_NAMES or host.username is not None:
            return False
        if origin is None:
            if headers.get("Sec-Fetch-Site") != "cross-site":
                return True
            return (homepage and headers.get("Sec-Fetch-Mode") == "navigate"
                    and headers.get("Sec-Fetch-Dest") == "document")
        site = urlsplit(origin)
        return (site.scheme in ("http", "https") and site.hostname in LOCAL_NAMES
                and site.username is None)
    except ValueError:
        return False
