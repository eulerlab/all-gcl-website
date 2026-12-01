"""Command line entry point.

    uv run allgcl build-cache [--force]   build/refresh the cache from all_GCL_table.parquet
    uv run allgcl serve [--port 8000]     start the website (API + built frontend)
    uv run allgcl validate                reproduce published dataset statistics from the cache
    uv run allgcl info                    show configured paths
    uv run allgcl export-static           export the data of the static (GitHub Pages) edition
    uv run allgcl preview-static          serve the static edition locally (after `npm run build:static`)
"""
from __future__ import annotations

import argparse
import webbrowser


def main():
    ap = argparse.ArgumentParser(prog="allgcl", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("build-cache", help="build the cache from all_GCL_table.parquet")
    b.add_argument("--force", action="store_true")
    s = sub.add_parser("serve", help="run the web server")
    s.add_argument("--host", default="127.0.0.1")
    s.add_argument("--port", type=int, default=8000)
    s.add_argument("--open", action="store_true", help="open the browser")
    s.add_argument("--reload", action="store_true", help="auto-reload on code changes (development)")
    sub.add_parser("info", help="print configured paths")
    sub.add_parser("validate", help="compare cache statistics with the manuscript notebooks")
    e = sub.add_parser("export-static", help="export data files for the static (GitHub Pages) edition")
    e.add_argument("--out", default=None, help="output folder (default: static-data in the repository)")
    e.add_argument("--no-fields", action="store_true", help="skip recording-field images (needs the NWB files)")
    e.add_argument("--no-movies", action="store_true", help="skip stimulus and natural movies")
    e.add_argument("--tar", default=None, help="also write an uncompressed tar archive (for a GitHub release)")
    p = sub.add_parser("preview-static", help="serve the static edition locally")
    p.add_argument("--port", type=int, default=8080)
    p.add_argument("--site", default=None, help="built site (default: frontend/dist-static)")
    p.add_argument("--data", default=None, help="exported data (default: static-data)")
    p.add_argument("--open", action="store_true")
    a = ap.parse_args()

    if a.cmd == "build-cache":
        from .build_cache import build
        build(force=a.force)
    elif a.cmd == "serve":
        import uvicorn
        if a.open:
            webbrowser.open(f"http://{a.host}:{a.port}/")
        uvicorn.run("allgcl.api:app", host=a.host, port=a.port, reload=a.reload, log_level="info")
    elif a.cmd == "validate":
        from .validate import main as vmain
        vmain()
    elif a.cmd == "export-static":
        from pathlib import Path

        from .config import REPO_DIR
        from .export_static import export
        export(Path(a.out) if a.out else REPO_DIR / "static-data", fields=not a.no_fields, movies=not a.no_movies,
               tar=Path(a.tar) if a.tar else None)
    elif a.cmd == "preview-static":
        from pathlib import Path

        from .config import REPO_DIR
        from .preview_static import serve
        serve(Path(a.site) if a.site else REPO_DIR / "frontend" / "dist-static",
              Path(a.data) if a.data else REPO_DIR / "static-data", a.port, a.open)
    elif a.cmd == "info":
        from .config import REPO_DIR, get_settings
        st = get_settings()
        print(f"repository : {REPO_DIR}")
        print(f"dataset    : {st.dataset_dir}  (table exists: {st.table_path.exists()})")
        print(f"cache      : {st.cache_dir}  (built: {(st.cache_dir / 'manifest.json').exists()})")
        print(f"frontend   : {st.frontend_dist}  (built: {st.frontend_dist.exists()})")


if __name__ == "__main__":
    main()
