#!/usr/bin/env python3
"""Pagină temporară de încărcare fișiere în ~/facepass/incoming (PUT /upload?name=...)."""
import os
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DEST = os.path.expanduser("~/facepass/incoming")
MAX = 200 * 1024 * 1024

PAGE = """<!doctype html><html lang="ro"><meta charset="utf-8"><title>FacePass - incarcare fisiere</title>
<style>body{font-family:system-ui;max-width:640px;margin:40px auto;padding:0 16px}
#drop{border:3px dashed #4a7;border-radius:12px;padding:60px 20px;text-align:center;font-size:20px;cursor:pointer}
#drop.over{background:#eef8f0}li{margin:6px 0}</style>
<h2>Trimite fișierele pe placa Arduino</h2>
<div id="drop">Trage fișierele aici<br><small>sau apasă ca să le alegi</small></div>
<input id="pick" type="file" multiple hidden><ul id="log"></ul>
<script>
const d=document.getElementById('drop'),p=document.getElementById('pick'),log=document.getElementById('log');
d.onclick=()=>p.click();p.onchange=()=>send(p.files);
d.ondragover=e=>{e.preventDefault();d.classList.add('over')};d.ondragleave=()=>d.classList.remove('over');
d.ondrop=e=>{e.preventDefault();d.classList.remove('over');send(e.dataTransfer.files)};
async function send(files){for(const f of files){const li=document.createElement('li');li.textContent=f.name+' ...';log.append(li);
 try{const r=await fetch('/upload?name='+encodeURIComponent(f.name),{method:'PUT',body:f});
 li.textContent=(r.ok?'✅ ':'❌ ')+f.name+' ('+f.size+' B) '+await r.text();}catch(e){li.textContent='❌ '+f.name+' '+e}}}
</script></html>"""


class H(BaseHTTPRequestHandler):
    def do_GET(self):
        body = PAGE.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_PUT(self):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        name = os.path.basename(q.get("name", [""])[0]).strip()
        n = int(self.headers.get("Content-Length", 0))
        if not name or name.startswith(".") or n <= 0 or n > MAX:
            return self._reply(400, "nume sau mărime invalidă")
        path = os.path.join(DEST, name)
        with open(path + ".part", "wb") as f:
            left = n
            while left:
                chunk = self.rfile.read(min(left, 1 << 20))
                if not chunk:
                    break
                f.write(chunk)
                left -= len(chunk)
        if left:
            os.remove(path + ".part")
            return self._reply(400, "transfer incomplet")
        os.replace(path + ".part", path)
        print(f"primit {name} ({n} B)", flush=True)
        self._reply(200, "salvat")

    def _reply(self, code, text):
        b = text.encode()
        self.send_response(code)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    os.makedirs(DEST, exist_ok=True)
    print("pagina de incarcare pe portul 8081", flush=True)
    ThreadingHTTPServer(("0.0.0.0", 8081), H).serve_forever()
