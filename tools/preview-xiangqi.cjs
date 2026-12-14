'use strict';
// 真实 HTTP/WS 服务仅监听本机，全部房间在内存；不读取玩家数据。
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const root = path.join(__dirname, '..');
const appRequire = createRequire(path.join(root, 'apps/games-server/package.json'));
const app = appRequire('./xiangqi-server')(appRequire('ws'));
const files = {'/': ['apps/site/index.html', 'text/html'], '/xiangqi/': ['apps/site/xiangqi/index.html', 'text/html'], '/xiangqi/style.css': ['apps/site/xiangqi/style.css', 'text/css'], '/xiangqi/game.js': ['apps/site/xiangqi/game.js', 'text/javascript'], '/api/xiangqi/rules.js': ['apps/games-server/xiangqi-rules.js', 'text/javascript']};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/favicon-32.png') { res.writeHead(200, {'Content-Type':'image/png'}); return res.end(fs.readFileSync(path.join(root,'apps/site/favicon-32.png'))); }
  if (url.pathname === '/api/xiangqi/rooms') return app.handleHttp(req, res);
  const file = files[url.pathname];
  if (!file) { res.writeHead(404); return res.end(); }
  res.writeHead(200, {'Content-Type': `${file[1]}; charset=utf-8`, 'Cache-Control': 'no-store'}); res.end(fs.readFileSync(path.join(root, file[0])));
});
server.on('upgrade', (req, socket, head) => {
  if (req.url.split('?')[0] === '/xiangqi/ws') app.upgrade(req, socket, head); else socket.destroy();
});
server.listen(18885, '127.0.0.1', () => console.log('中国象棋本地预览：http://127.0.0.1:18885/xiangqi/'));
