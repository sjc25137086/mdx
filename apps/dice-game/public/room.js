(function () {
  'use strict';

  // 子路径部署支持：自动检测基础路径（如 /dice/），直连根路径时为空
  var APP_BASE = '';
  (function () {
    var m = location.pathname.match(/^(\/[^/]+)\/(?:index\.html|rooms\.html|room\.html|)$/);
    if (m && m[1]) APP_BASE = m[1];
  })();

  const params = new URLSearchParams(location.search);
  const roomId = params.get('roomId');

  const player = (function () {
    try { return JSON.parse(localStorage.getItem('dicePlayer')); } catch (e) { return null; }
  })();

  if (!player || !player.nickname || !roomId) {
    location.href = 'index.html';
    return;
  }

  const el = (id) => document.getElementById(id);
  el('nickname-label').textContent = player.nickname;

  /* ---------- 状态 ---------- */
  let ws = null;
  let room = null;          // 服务端推送的完整房间状态
  let rollTimeout = 30000;  // 自动投掷超时（服务端下发）
  let skipReconnect = false;
  let countdownTimer = null;
  let countdownLeft = 0;
  let animTimer = null;     // 摇骰动画定时器
  let lastRolledCell = null; // 最近一次更新的格子（高亮）

  /* ---------- 骰子渲染（1~6 点） ---------- */
  const PIPS = {
    1: [[1, 1]],
    2: [[0, 0], [2, 2]],
    3: [[0, 0], [1, 1], [2, 2]],
    4: [[0, 0], [0, 2], [2, 0], [2, 2]],
    5: [[0, 0], [0, 2], [1, 1], [2, 0], [2, 2]],
    6: [[0, 0], [0, 2], [1, 0], [1, 2], [2, 0], [2, 2]],
  };

  function setFace(die, value) {
    die.dataset.face = value;
    let html = '';
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const on = PIPS[value].some(([pr, pc]) => pr === r && pc === c);
        html += `<span class="pip ${on ? 'on' : ''}"></span>`;
      }
    }
    die.innerHTML = html;
  }

  // 服务端每轮只下发一个 points，显示和动画共用同一颗骰子。
  const dieEl = el('my-dice').querySelector('.die');
  function setDie(value) { setFace(dieEl, value); }
  setDie(1);

  /* ---------- 工具 ---------- */
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  function show(id) { el(id).hidden = false; }
  function hide(id) { el(id).hidden = true; }

  function notify(text) {
    const bar = el('notify-bar');
    bar.textContent = text;
    show('notify-bar');
    clearTimeout(notify._t);
    notify._t = setTimeout(() => hide('notify-bar'), 4000);
  }

  /* ---------- 倒计时 ---------- */
  function startCountdown() {
    stopCountdown();
    countdownLeft = Math.max(1, Math.ceil(rollTimeout / 1000));
    el('countdown').textContent = `⏱ ${countdownLeft}s`;
    show('countdown');
    countdownTimer = setInterval(() => {
      countdownLeft -= 1;
      el('countdown').textContent = `⏱ ${countdownLeft}s`;
      if (countdownLeft <= 0) {
        stopCountdown();
        // 服务端会自动投掷；客户端也补发一次，保证幂等同步
        send({ type: 'roll' });
      }
    }, 1000);
  }

  function stopCountdown() {
    if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
    hide('countdown');
  }

  /* ---------- 摇骰动画 ---------- */
  function startRollAnimation() {
    stopRollAnimation();
    const btn = el('roll-btn');
    btn.disabled = true;
    btn.textContent = '🎲 投掷中...';
    animTimer = setInterval(() => {
      setDie(1 + Math.floor(Math.random() * 6));
    }, 80);
  }

  function stopRollAnimation() {
    if (animTimer) { clearInterval(animTimer); animTimer = null; }
  }

  /* ---------- 渲染 ---------- */
  function render() {
    if (!room) return;
    el('room-id').textContent = room.id;
    el('room-host').textContent = room.host;
    el('room-count').textContent = `${room.players.length}/${room.maxPlayers}`;
    el('room-rounds').textContent = room.totalRounds;
    el('room-mode').textContent = room.mode === 'ghost' ? '💀 黑鬼杯' : '👑 欧皇杯';

    if (room.status === 'waiting') {
      hide('playing-section');
      hide('finished-section');
      show('waiting-section');
      renderWaiting();
    } else if (room.status === 'playing') {
      hide('waiting-section');
      hide('finished-section');
      show('playing-section');
      show('roll-panel');
      renderPlaying();
    } else {
      // finished：表格继续显示 + 结束横幅
      hide('waiting-section');
      show('playing-section');
      hide('roll-panel');
      show('finished-section');
      renderFinished();
    }
  }

  function renderWaiting() {
    const list = el('player-list');
    list.innerHTML = '';
    room.players.forEach((p) => {
      const li = document.createElement('li');
      li.className = 'player-chip' + (p.nickname === player.nickname ? ' me' : '');
      li.innerHTML = `
        <span class="p-name">${escapeHtml(p.nickname)}${p.nickname === room.host ? ' 👑' : ''}</span>
        <span class="p-status ${p.ready ? 'ready' : ''}">${p.ready ? '✅ 已准备' : '⏳ 未准备'}</span>
      `;
      list.appendChild(li);
    });

    const me = room.players.find((p) => p.nickname === player.nickname);
    const readyBtn = el('ready-btn');
    readyBtn.disabled = !me;
    readyBtn.textContent = me && me.ready ? '取消准备' : '准备';

    const startBtn = el('start-btn');
    const isHost = room.host === player.nickname;
    startBtn.hidden = !isHost;
    if (isHost) {
      const allReady = room.players.length >= 2 && room.players.every((p) => p.ready);
      startBtn.disabled = !allReady;
      startBtn.textContent = allReady
        ? '🚀 开始游戏'
        : `等待全员准备 (${room.players.filter((p) => p.ready).length}/${room.players.length})`;
    }
  }

  function renderTable() {
    renderTableHead();
    const tbody = el('table-body');
    tbody.innerHTML = '';

    for (let r = 1; r <= room.totalRounds; r++) {
      const tr = document.createElement('tr');
      if (room.status === 'playing' && r === room.round) tr.className = 'current-round';

      const th = document.createElement('td');
      th.className = 'round-label';
      th.textContent = `第 ${r} 轮`;
      tr.appendChild(th);

      room.players.forEach((p) => {
        const td = document.createElement('td');
        td.className = 'cell';
        const pts = room.results[p.nickname] ? room.results[p.nickname][r - 1] : undefined;
        if (pts !== undefined) {
          td.textContent = pts;
          td.classList.add('filled');
        } else if (room.status === 'playing' && r === room.round) {
          td.textContent = '…';
          td.classList.add('pending');
        } else {
          td.textContent = '—';
          td.classList.add('pending');
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }

    // 汇总行
    const tr = document.createElement('tr');
    tr.className = 'total-row';
    const th = document.createElement('td');
    th.textContent = '总分';
    tr.appendChild(th);

    const totals = room.players.map((p) => ({
      nickname: p.nickname,
      total: (room.results[p.nickname] || []).reduce((a, b) => a + b, 0),
    }));
    // 通杀可以覆盖普通总分规则，始终使用后端赢家名单，兼容并列通杀与普通同分。
    const winners = new Set(room.status === 'finished' ? (room.winner || []) : []);

    totals.forEach((t) => {
      const td = document.createElement('td');
      td.textContent = t.total;
      if (winners.has(t.nickname)) td.classList.add('winner-cell');
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }

  function renderTableHead() {
    const thead = el('table-head');
    thead.innerHTML = '';
    const th0 = document.createElement('th');
    th0.textContent = '轮次';
    thead.appendChild(th0);
    room.players.forEach((p) => {
      const th = document.createElement('th');
      th.textContent = `${p.nickname}${p.nickname === room.host ? ' 👑' : ''}`;
      if (p.nickname === player.nickname) th.classList.add('me-col');
      thead.appendChild(th);
    });
  }

  function renderPlaying() {
    el('round-label').textContent = `第 ${room.round} / ${room.totalRounds} 轮`;
    renderTable();

    const myPoints = room.results[player.nickname];
    const rolled = myPoints && myPoints[room.round - 1] !== undefined;
    const btn = el('roll-btn');
    if (rolled) {
      stopRollAnimation();
      stopCountdown();
      // 完整房间快照也包含 points；重连后直接还原本轮骰面，不依赖已错过的投掷事件。
      setDie(myPoints[room.round - 1]);
      el('my-sum').textContent = `本轮 ${myPoints[room.round - 1]} 点`;
      show('my-sum');
      btn.disabled = true;
      btn.textContent = '✅ 已投掷';
    } else {
      hide('my-sum');
      // 其他玩家的结果也会触发渲染，不能因此解锁正在投掷的按钮或重置本轮倒计时。
      btn.disabled = !!animTimer;
      btn.textContent = animTimer ? '🎲 投掷中...' : '🎲 投掷';
      if (!countdownTimer) startCountdown();
    }
  }

  function renderFinished() {
    renderTable();
    const winners = room.winner || [];
    if (room.instant) {
      const target = room.mode === 'ghost' ? 6 : 1;
      el('winner-text').textContent = `💥 ${winners.join('、')} 连续 3 轮均为 ${target} 点，通杀获胜！🎉`;
    } else if (winners.length > 1) {
      el('winner-text').textContent = `🏆 并列获胜：${winners.join('、')}`;
    } else {
      el('winner-text').textContent = `🏆 获胜者：${winners[0] || '无'} 🎉`;
    }
  }

  /* ---------- WebSocket ---------- */
  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}${APP_BASE}/ws?roomId=${encodeURIComponent(roomId)}&nickname=${encodeURIComponent(player.nickname)}`);

    ws.onopen = () => {};

    ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch (err) { return; }
      handleMessage(msg);
    };

    ws.onclose = () => {
      ws = null;
      if (skipReconnect) return;
      notify('⚠️ 连接断开，正在重连...');
      setTimeout(connect, 1000);
    };

    ws.onerror = () => { /* onclose 会触发 */ };
  }

  function handleMessage(msg) {
    switch (msg.type) {
      case 'room_state':
        room = msg.room;
        render();
        break;

      case 'game_start':
        room = msg.room;
        hide('waiting-section');
        show('playing-section');
        render();
        break;

      case 'round_start':
        if (!room) room = { totalRounds: msg.totalRounds, results: {}, players: [], round: 1, host: '', id: roomId, status: 'playing', mode: 'lucky' };
        room.round = msg.round;
        room.totalRounds = msg.totalRounds;
        rollTimeout = msg.rollTimeout || 30000;
        stopRollAnimation();
        // 只在新轮次重建倒计时，上一轮的点数提示由 renderPlaying 隐藏。
        stopCountdown();
        render();
        break;

      case 'roll_result':
        if (!room) return;
        if (!room.results[msg.nickname]) room.results[msg.nickname] = [];
        room.results[msg.nickname][msg.round - 1] = msg.points;
        if (msg.nickname === player.nickname) {
          stopRollAnimation();
          setDie(msg.points);
          el('my-sum').textContent = `本轮 ${msg.points} 点`;
          show('my-sum');
        }
        render();
        break;

      case 'game_over':
        if (!room) return;
        room.status = 'finished';
        room.winner = msg.winner;
        room.instant = msg.instant;
        room.instantWinner = msg.instantWinner;
        msg.totals.forEach((t) => { room.results[t.nickname] = t.points; });
        stopRollAnimation();
        stopCountdown();
        render();
        break;

      case 'notify':
        notify(msg.message);
        break;

      case 'error':
        alert(msg.message);
        if (ws) ws.close();
        skipReconnect = true;
        setTimeout(() => { location.href = 'rooms.html'; }, 500);
        break;

      default:
        break;
    }
  }

  /* ---------- 事件 ---------- */
  el('ready-btn').addEventListener('click', () => {
    if (!room) return;
    const me = room.players.find((p) => p.nickname === player.nickname);
    send({ type: me && me.ready ? 'unready' : 'ready' });
  });

  el('start-btn').addEventListener('click', () => {
    send({ type: 'start' });
  });

  el('roll-btn').addEventListener('click', () => {
    send({ type: 'roll' });
    startRollAnimation();
  });

  el('leave-btn').addEventListener('click', () => {
    skipReconnect = true;
    if (ws) ws.close();
    location.href = 'rooms.html';
  });

  /* ---------- 启动 ---------- */
  connect();
})();
