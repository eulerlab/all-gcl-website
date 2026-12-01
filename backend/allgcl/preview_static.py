"""Serve the static edition locally, exactly as GitHub Pages would (plain files, no API).

The built site (frontend/dist-static) is served at /, and the exported data folder at /data/.
"""
from __future__ import annotations

import functools
import http.server
import mimetypes
import webbrowser
from pathlib import Path

mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("application/javascript", ".js")


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, site: Path, data: Path, **kw):
        self.site, self.data = site, data
        super().__init__(*args, directory=str(site), **kw)

    def translate_path(self, path: str) -> str:
        p = path.split("?", 1)[0].split("#", 1)[0]
        if p.startswith("/data/"):
            rel = Path(*[x for x in p[len("/data/"):].split("/") if x not in ("", ".", "..")])
            return str(self.data / rel)
        return super().translate_path(path)

    def log_message(self, *a):
        pass


def serve(site: Path, data: Path, port: int = 8080, open_browser: bool = False):
    if not (site / "index.html").exists():
        raise SystemExit(f"{site} not found - build it first: cd frontend; npm run build:static")
    if not (data / "manifest.json").exists():
        raise SystemExit(f"{data} not found - export it first: uv run allgcl export-static")
    url = f"http://127.0.0.1:{port}/"
    print(f"static edition at {url} (site: {site}, data: {data}); Ctrl+C to stop")
    if open_browser:
        webbrowser.open(url)
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler, site=site, data=data))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
