'use strict';
(() => {
  const R = window.Xiangqi, $ = id => document.getElementById(id);
  const labels = {K: '帅', A: '仕', E: '相', H: '马', R: '车', C: '炮', P: '兵', k: '将', a: '士', e: '象', h: '马', r: '车', c: '炮', p: '卒'};
  const storage = {get(k) { try { return localStorage.getItem(k) || ''; } catch { return ''; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* 禁用存储时仍可对局，但刷新后无法恢复座位。 */ } }};
  let game = R.newGame(), selected = null, local = false, mySide = null, activeRoom = null, mode = 'play';
  let ws = null, generation = 0, connected = false, retries = 0, retryTimer, joinTimer, pollTimer, pollController, busy = false;
  let players = [], online = 0, spectators = 0;
  $('nickname').value = storage.get('xiangqi_nick');
  const notice = text => { $('notice').textContent = text; };
  const sideName = s => s === 'red' ? '红方' : '黑方';
  const canPlay = () => local || (connected && online === 2 && mySide === game.turn);
  function render() {
    const fragment = document.createDocumentFragment();
    for (const cls of ['board-lines', 'palace top', 'palace bottom', 'river']) {
      const el = document.createElement('div'); el.className = cls;
      if (cls === 'river') { const a = document.createElement('span'), b = document.createElement('span'); a.textContent = '楚河'; b.textContent = '汉界'; el.append(a, b); }
      fragment.append(el);
    }
    // 黑方视角翻转坐标，规则和网络始终使用红方在下的原始坐标。
    const flipped = !local && mySide === 'black';
    for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) {
      const p = game.board[y][x], button = document.createElement('button');
      button.className = 'square'; button.style.left = `${(flipped ? 8 - x : x) * 100 / 9}%`; button.style.top = `${(flipped ? 9 - y : y) * 10}%`;
      button.dataset.x = x; button.dataset.y = y;
      button.setAttribute('aria-label', `${x + 1}列${y + 1}行${p ? sideName(R.side(p)) + labels[p] : '空位'}`);
      if (p) { const piece = document.createElement('span'); piece.className = `piece ${R.side(p)}`; piece.textContent = labels[p]; button.append(piece); }
      if (selected?.x === x && selected?.y === y) { button.classList.add('selected'); button.setAttribute('aria-pressed', 'true'); }
      if (selected && canPlay() && R.legal(game.board, selected.x, selected.y, x, y, game.turn)) button.classList.add('possible');
      if (game.lastMove && ((game.lastMove.fx === x && game.lastMove.fy === y) || (game.lastMove.tx === x && game.lastMove.ty === y))) button.classList.add('last');
      fragment.append(button);
    }
    const focused = document.activeElement?.closest('.square');
    const focusKey = focused ? [focused.dataset.x, focused.dataset.y] : null;
    $('board').replaceChildren(fragment);
    if (focusKey) $('board').querySelector(`[data-x="${focusKey[0]}"][data-y="${focusKey[1]}"]`)?.focus({preventScroll: true});
    const upper = flipped ? 'red' : 'black', lower = R.other(upper);
    const playerName = s => `${sideName(s)} · ${players[s === 'red' ? 0 : 1] || '等待棋友'}`;
    $('topPlayer').textContent = playerName(upper); $('bottomPlayer').textContent = playerName(lower);
    $('identity').textContent = local ? '同屏对弈' : mySide ? `你执${sideName(mySide)[0]}` : '观战中';
    $('roomLabel').textContent = local ? '本地棋局' : `房间 ${activeRoom}`;
    $('status').textContent = game.over ? (game.winner ? `${sideName(game.winner)}胜 · ${game.reason}` : game.reason) : !local && !connected ? '连接已断开' : !local && online !== 2 ? '等待双方在线' : `${sideName(game.turn)}行棋${game.check ? ' · 将军！' : ''}`;
    $('detail').textContent = local ? `第 ${game.ply + 1} 手 · 两人轮流操作` : `在线 ${online}/2 · 观战 ${spectators} 人${!connected ? ' · 正在尝试恢复棋局' : ''}`;
    $('restartBtn').hidden = !game.over || (!local && (!mySide || !connected || online !== 2));
    $('resignBtn').hidden = game.over || (!local && !mySide); $('resignBtn').disabled = !canPlay() && !local && (!connected || online !== 2);
    $('copyBtn').hidden = local; $('retryBtn').hidden = local || connected;
  }
  function apply(data) {
    game = data; players = data.players; online = data.online; spectators = data.spectators; selected = null; render();
  }
  function send(data) { if (connected && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); }
  $('board').addEventListener('click', event => {
    const button = event.target.closest('.square');
    if (!button || game.over || !canPlay()) return;
    const x = Number(button.dataset.x), y = Number(button.dataset.y);
    if (R.side(game.board[y][x]) === game.turn) { selected = selected?.x === x && selected?.y === y ? null : {x, y}; render(); return; }
    if (!selected) return;
    const m = {type: 'move', fx: selected.x, fy: selected.y, tx: x, ty: y};
    if (!R.legal(game.board, m.fx, m.fy, x, y, game.turn)) { notice('这里不能落子，请检查走法或先应将。'); return; }
    notice('');
    if (local) { R.move(game, m, game.turn); selected = null; render(); } else send(m);
  });
  function stopConnection() {
    generation++; clearTimeout(retryTimer); clearTimeout(joinTimer);
    connected = false;
    if (ws) { const old = ws; ws = null; old.close(); }
  }
  function connect() {
    const current = ++generation;
    const query = new URLSearchParams({roomId: activeRoom, nickname: $('nickname').value.trim(), mode});
    const token = storage.get(`xiangqi_token_${activeRoom}`);
    const socket = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/xiangqi/ws?${query}`, token ? ['xiangqi', `seat-${token}`] : ['xiangqi']);
    connected = false; render();
    // 只接受当前连接代次，避免旧连接事件覆盖已恢复的新棋局。
    joinTimer = setTimeout(() => { if (current === generation && !connected) socket.close(); }, 8000);
    let rejected = false;
    socket.onmessage = event => {
      if (current !== generation) return;
      let data; try { data = JSON.parse(event.data); } catch { return; }
      if (data.type === 'error') { notice(data.message); if (!connected) { rejected = true; clearTimeout(joinTimer); socket.close(); } return; }
      if (data.type === 'joined') {
        clearTimeout(joinTimer); connected = true; retries = 0; mySide = data.side;
        if (data.token) storage.set(`xiangqi_token_${activeRoom}`, data.token);
        notice(''); apply(data);
      } else if (data.type === 'state' && connected) apply(data);
    };
    socket.onerror = () => {};
    socket.onclose = () => {
      if (current !== generation) return;
      clearTimeout(joinTimer); connected = false; selected = null; render();
      if (!rejected && retries++ < 30) retryTimer = setTimeout(connect, 2000);
      else notice(rejected ? $('notice').textContent : '暂时无法连接，请点击重新连接，或返回大厅。');
    };
  }
  function enter(id, watch = false) {
    if (!$('nickname').reportValidity() || !$('nickname').value.trim()) { notice('请先填写昵称。'); return; }
    storage.set('xiangqi_nick', $('nickname').value.trim());
    stopConnection(); clearTimeout(pollTimer); pollController?.abort();
    local = false; mySide = null; activeRoom = id; mode = watch ? 'watch' : 'play'; retries = 0;
    game = R.newGame(); players = []; online = 0; spectators = 0;
    $('lobby').hidden = true; $('match').hidden = false; connect();
  }
  async function loadRooms() {
    if ($('lobby').hidden) return;
    clearTimeout(pollTimer); pollController?.abort(); const controller = pollController = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch('/api/xiangqi/rooms', {signal: controller.signal}); if (!res.ok) throw Error('读取失败');
      const data = await res.json(); if (pollController !== controller || $('lobby').hidden) return;
      $('rooms').replaceChildren();
      if (!data.rooms.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = '还没有棋局，创建一间邀好友来吧。'; $('rooms').append(p); }
      const invited = new URLSearchParams(location.search).get('room');
      for (const room of data.rooms) {
        const el = document.createElement('div'), title = document.createElement('p'), info = document.createElement('p'), actions = document.createElement('div');
        el.className = 'room'; title.className = 'room-title'; title.textContent = `${room.name}${room.id === invited ? ' · 邀请的房间' : ''}`;
        info.className = 'muted small'; info.textContent = `${room.id} · ${room.players.length}/2 席 · ${room.online} 人在线 · ${room.spectators} 人观战${room.over ? ' · 已结束' : ''}`;
        actions.className = 'row';
        const hasSeat = !!storage.get(`xiangqi_token_${room.id}`);
        if (room.players.length < 2 || hasSeat) { const join = document.createElement('button'); join.textContent = hasSeat ? '返回棋局' : '加入对弈'; join.onclick = () => enter(room.id); actions.append(join); }
        const watch = document.createElement('button'); watch.className = 'secondary'; watch.textContent = '观战'; watch.onclick = () => enter(room.id, true); actions.append(watch);
        el.append(title, info, actions); $('rooms').append(el);
      }
    } catch { if (pollController === controller && !$('lobby').hidden) $('rooms').textContent = '房间读取失败，请刷新重试。同屏模式仍可使用。'; }
    finally { clearTimeout(timeout); if (pollController === controller && !$('lobby').hidden) pollTimer = setTimeout(loadRooms, 5000); }
  }
  $('createForm').addEventListener('submit', async event => {
    event.preventDefault(); if (busy || !$('nickname').value.trim()) return;
    const creationGeneration = generation;
    busy = true; $('createBtn').disabled = true; $('createBtn').textContent = '正在创建…'; notice('');
    try {
      const res = await fetch('/api/xiangqi/rooms', {method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(8000), body: JSON.stringify({nickname: $('nickname').value, roomName: $('roomName').value})});
      const data = await res.json(); if (!res.ok) throw Error(data.error || '创建失败');
      // 建房等待期间若用户已切到同屏或其他房间，迟到响应不能把页面拉回。
      if (generation === creationGeneration && !$('lobby').hidden) enter(data.roomId);
    } catch (error) { notice(error.name === 'TimeoutError' ? '建房超时，请稍后重试。' : error.message); }
    finally { busy = false; $('createBtn').disabled = false; $('createBtn').textContent = '创建联机房间'; }
  });
  $('localBtn').onclick = () => {
    stopConnection(); clearTimeout(pollTimer); pollController?.abort(); local = true; selected = null; game = R.newGame(); players = ['同屏红方', '同屏黑方'];
    $('lobby').hidden = true; $('match').hidden = false; notice(''); render();
  };
  $('leaveBtn').onclick = () => {
    stopConnection(); local = false; activeRoom = null; selected = null; $('match').hidden = true; $('lobby').hidden = false; notice(''); loadRooms();
  };
  $('retryBtn').onclick = () => { stopConnection(); retries = 0; connect(); };
  $('resignBtn').onclick = () => {
    if (!confirm('确认认输，结束本局？')) return;
    if (local) { game.over = true; game.winner = R.other(game.turn); game.reason = '认输'; render(); } else send({type: 'resign'});
  };
  $('restartBtn').onclick = () => { if (local) { game = R.newGame(); selected = null; render(); } else send({type: 'restart'}); };
  $('copyBtn').onclick = async () => {
    const url = `${location.origin}/xiangqi/?room=${activeRoom}`;
    try { await navigator.clipboard.writeText(url); notice('邀请链接已复制，发给好友后可在大厅加入。'); } catch { notice(`邀请链接：${url}`); }
  };
  $('refreshBtn').onclick = loadRooms;
  window.addEventListener('pagehide', () => { stopConnection(); clearTimeout(pollTimer); pollController?.abort(); });
  window.addEventListener('pageshow', event => { if (event.persisted) { if (activeRoom && !local) connect(); else if (!$('lobby').hidden) loadRooms(); } });
  loadRooms();
})();
