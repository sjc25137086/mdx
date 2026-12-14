from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit
import json, mimetypes
PUBLIC = Path(__file__).resolve().parent.parent / 'apps/dice-game/public'
class Handler(BaseHTTPRequestHandler):
    def send(self, status, data, mime):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        path = urlsplit(self.path).path
        if path == '/single-die-fixture.js':
            return self.send(200, (Path(__file__).parent / 'fixtures/single-die.js').read_bytes(), 'text/javascript')
        if path == '/dice/api/rooms':
            return self.send(200, b'{"ok":true,"rooms":[]}', 'application/json')
        if not path.startswith('/dice/'):
            return self.send(404, b'not found', 'text/plain')
        relative = path[len('/dice/'):] or 'index.html'
        file = (PUBLIC / relative).resolve()
        if not file.is_relative_to(PUBLIC.resolve()) or not file.is_file():
            return self.send(404, b'not found', 'text/plain')
        data = file.read_bytes()
        if file.name == 'room.html':
            data = data.replace(b'<script src="room.js', b'<script src="/single-die-fixture.js"></script><script src="room.js')
        self.send(200, data, mimetypes.guess_type(str(file))[0] or 'application/octet-stream')
    def do_POST(self):
        # 本机预览只返回内存中的模拟玩家，不连接线上服务或读写玩家数据库。
        if urlsplit(self.path).path != '/dice/api/player':
            return self.send(404, b'not found', 'text/plain')
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))))
        data = json.dumps({'ok':True,'player':{'nickname':body['nickname'],'gamesPlayed':0,'gamesWon':0}}).encode('utf-8')
        self.send(200, data, 'application/json')
ThreadingHTTPServer(('127.0.0.1', 18765), Handler).serve_forever()
