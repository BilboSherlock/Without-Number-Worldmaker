"""Local server for Worldmaker 2.

Usage:  python serve.py [port] [--vault PATH]
Then open http://localhost:8766

Serves the app (caching disabled so edits show up at once) and a read-only window onto the Obsidian vault, so the app can
take its sector straight from your notes instead of from an exported CSV:

  GET /api/vault/info    vault name, whether it was found, how many notes, and a change stamp
  GET /api/vault/stamp   just the change stamp (newest modification time and note count), cheap enough to poll
  GET /api/vault/bundle  the notes of the folders the app uses, as JSON: [{path, mtime, text}]
                         optional ?dirs=Systems,Factions to choose folders

Nothing is ever written to the vault. Only .md files under the vault root are read; folder names are checked so a request
cannot leave the vault, and links that point outside it are not followed. The vault is found from --vault, then the
WM_VAULT environment variable, then the path written in vault.local beside this file. The server listens on this machine only.
"""
import argparse
import http.server
import json
import os
import sys
import urllib.parse

APP_ROOT = os.path.dirname(os.path.abspath(__file__))
def local_vault():
    """The vault named in vault.local beside this file (yours alone: git ignores it), or "" when there is none."""
    try:
        with open(os.path.join(APP_ROOT, "vault.local"), encoding="utf-8-sig") as f:
            return f.read().strip()
    except OSError:
        return ""


DEFAULT_DIRS = ["Systems", "Factions", "Campaign Starts", "Megacorps", "Timeline", "NPCs", "Settlements"]
SKIP_DIRS = {".obsidian", ".git", ".trash", "node_modules", "__meta__"}
MAX_NOTE_BYTES = 600 * 1024
API_PREFIX = "/api/vault/"


def vault_root(args):
    # with none named, a folder that is not there: never fall back to serving the app's own folder as a vault
    return os.path.realpath(args.vault or os.environ.get("WM_VAULT") or local_vault() or os.path.join(APP_ROOT, "no-vault-set"))


def inside(root, path):
    """True if path, with links resolved, is root or lies below it."""
    try:
        return os.path.commonpath([root, os.path.realpath(path)]) == root
    except ValueError:  # different drives
        return False


def safe_dirs(root, names):
    """Keep only folder names that exist below the vault root, do not escape it and are not housekeeping folders."""
    out = []
    for name in names:
        name = name.strip().strip("/\\")
        if not name:
            continue
        full = os.path.abspath(os.path.join(root, name))
        parts = os.path.relpath(full, root).split(os.sep) if inside(root, full) else [".."]
        if ".." not in parts and os.path.isdir(full) and not SKIP_DIRS.intersection(parts) and full not in out:
            out.append(full)
    return out


def walk_notes(root, dirs):
    """Yield (vault-relative path, absolute path, stat) for every readable .md note under dirs."""
    for base in dirs:
        for folder, subdirs, files in os.walk(base):
            subdirs[:] = sorted(d for d in subdirs if d not in SKIP_DIRS)
            for name in sorted(files):
                if not name.lower().endswith(".md"):
                    continue
                full = os.path.join(folder, name)
                try:
                    st = os.stat(full)
                except OSError:  # deleted or locked between listing and reading
                    continue
                if inside(root, full):
                    yield os.path.relpath(full, root).replace(os.sep, "/"), full, st


def stamp_of(notes):
    """Change stamp for a list of (rel, full, stat): note count and newest modification time in ms."""
    newest = max((st.st_mtime_ns for _rel, _full, st in notes), default=0)
    return "%d:%d" % (len(notes), newest // 1000000)


class Handler(http.server.SimpleHTTPRequestHandler):
    vault = None
    protocol_version = "HTTP/1.1"  # keep-alive: the page polls the stamp every few seconds

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=APP_ROOT, **kwargs)

    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml"}

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_request(self, code="-", size="-"):  # keep the console quiet except for errors
        if str(getattr(code, "value", code)).startswith(("4", "5")):
            super().log_request(code, size)

    def send_json(self, obj, code=200):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        url = urllib.parse.urlparse(self.path)
        if not url.path.startswith(API_PREFIX):
            return super().do_GET()
        try:
            self.vault_api(url.path[len(API_PREFIX):], urllib.parse.parse_qs(url.query))
        except (BrokenPipeError, ConnectionError):
            pass  # the page went away mid-answer
        except Exception as exc:  # a bad note must not take the server down
            self.log_error("vault API failed: %r", exc)
            try:
                self.send_json({"ok": False, "error": "the server could not read the vault: %s" % exc}, 500)
            except OSError:
                pass

    def vault_api(self, route, query):
        root = Handler.vault
        if not os.path.isdir(root):
            return self.send_json({"ok": False, "error": "vault folder not found", "root": root}, 404)
        if route not in ("info", "stamp", "bundle"):
            return self.send_json({"ok": False, "error": "unknown route"}, 404)
        names = query["dirs"][0].split(",") if "dirs" in query else DEFAULT_DIRS
        dirs = safe_dirs(root, names)
        notes = list(walk_notes(root, dirs))
        stamp = stamp_of(notes)
        if route == "stamp":
            return self.send_json({"ok": True, "stamp": stamp})
        name = os.path.basename(root)
        if route == "info":
            return self.send_json({"ok": True, "name": name, "root": root, "notes": len(notes), "stamp": stamp,
                                   "dirs": [os.path.relpath(d, root).replace(os.sep, "/") for d in dirs]})
        files = []
        for rel, full, st in notes:
            if st.st_size > MAX_NOTE_BYTES:
                continue
            try:
                with open(full, "r", encoding="utf-8-sig", errors="replace") as fh:
                    files.append({"path": rel, "mtime": int(st.st_mtime), "text": fh.read()})
            except OSError:
                continue
        return self.send_json({"ok": True, "name": name, "stamp": stamp, "files": files})


class Server(http.server.ThreadingHTTPServer):
    # On Windows the usual address-reuse option lets a second copy bind the same port and steal half the requests;
    # without it a second copy fails at once with a clear message.
    allow_reuse_address = os.name != "nt"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("port", nargs="?", type=int, default=8766)
    ap.add_argument("--vault", help="path to the Obsidian vault (default: WM_VAULT, or the path written in vault.local)")
    args = ap.parse_args()
    Handler.vault = vault_root(args)
    try:
        server = Server(("127.0.0.1", args.port), Handler)
    except OSError as exc:
        sys.exit("Cannot listen on port %d (%s). Is another copy running? Try: python serve.py %d" % (args.port, exc, args.port + 1))
    found = os.path.isdir(Handler.vault)
    print("Serving Worldmaker at http://localhost:%d" % args.port)
    print("Vault: %s  (%s)" % (Handler.vault, "found" if found else "NOT FOUND - the app will fall back to a generated sector"))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
