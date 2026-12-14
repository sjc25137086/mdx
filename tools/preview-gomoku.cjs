'use strict';
// 仅监听本机：复用真实五子棋服务和页面，测试房间全部在内存，不连接线上。
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const {createRequire} = require('node:module');
const root = path.join(__dirname, '..');
const appRequire = createRequire(path.join(root, 'apps/games-server/package.json'));
const wsModule = appRequire('ws');
const port = 18881;
let previewState;
const bots = new Set();
function control(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/__preview/controls.js') {
    res.writeHead(200, {'Content-Type': 'text/javascript; charset=utf-8'});
    res.end(fs.readFileSync(path.join(__dirname, 'fixtures/gomoku-controls.js')));
    return true;
  }
  if (req.method !== 'POST' || !url.pathname.startsWith('/__preview/')) return false;
  const nickname = url.searchParams.get('nickname');
  const room = [...previewState.rooms.values()].find(r => r.players.some(p => p.nickname === nickname && p.ws?.readyState === 1));
  if (!room) { res.writeHead(404); res.end('No active preview room'); return true; }
  if (url.pathname === '/__preview/bot') {
    const bot = new wsModule.WebSocket(`ws://127.0.0.1:${port}/gomoku/ws?roomId=${room.id}&nickname=preview-bot`);
    bots.add(bot); bot.on('close', () => bots.delete(bot)); bot.on('error', () => {});
  } else if (url.pathname === '/__preview/disconnect') {
    // 只关闭本机 VM 中对应玩家连接，浏览器按真实关闭事件触发重连。
    room.players.find(p => p.nickname === nickname).ws.close();
  } else { res.writeHead(404); res.end(); return true; }
  res.writeHead(200); res.end('ok'); return true;
}
const context = {
  __dirname: path.join(root, 'apps/games-server'),
  console, process: {env: {PORT: String(port)}}, URL, Buffer, setInterval,
  require(name) {
    if (name === 'ws') return wsModule;
    if (name === 'http') return {...http, createServer(handler) {
      const server = http.createServer((req, res) => {
        if (control(req, res)) return;
        if (req.url === '/gomoku/' || req.url === '/gomoku') {
          const html = fs.readFileSync(path.join(root, 'apps/site/gomoku/index.html'), 'utf8');
          res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
          res.end(html.replace('</body>', '<script src="/__preview/controls.js"></script></body>')); return;
        }
        handler(req, res);
      });
      const listen = server.listen.bind(server);
      // 测试包装只改变监听地址，避免本机预览暴露给局域网；线上源码不做替换。
      server.listen = (p, callback) => listen(p, '127.0.0.1', callback);
      return server;
    }};
    return appRequire(name);
  },
};
vm.runInNewContext(fs.readFileSync(path.join(root, 'apps/games-server/server.js'), 'utf8') + '\nglobalThis.previewState={rooms:gomokuRooms};', context);
previewState = context.previewState;
console.log(`Local preview: http://127.0.0.1:${port}/gomoku/`);
