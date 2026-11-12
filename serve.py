"""Tiny local server for Without Number Worldmaker (disables caching so edits show up immediately).
Usage:  python serve.py   then open http://localhost:8765
"""
import http.server, os, sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
os.chdir(os.path.dirname(os.path.abspath(__file__)))

class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

print(f'Serving Without Number Worldmaker at http://localhost:{PORT}')
http.server.ThreadingHTTPServer(('127.0.0.1', PORT), NoCache).serve_forever()
