(function () {
  'use strict';

  // 子路径部署支持：自动检测基础路径（如 /dice/），直连根路径时为空
  var APP_BASE = '';
  (function () {
    var m = location.pathname.match(/^(\/[^/]+)\/(?:index\.html|rooms\.html|room\.html|)$/);
    if (m && m[1]) APP_BASE = m[1];
  })();

  const player = (function () {
    try { return JSON.parse(localStorage.getItem('dicePlayer')); } catch (e) { return null; }
  })();

  if (!player || !player.nickname) {
    location.href = 'index.html';
    return;
  }

  const el = (id) => document.getElementById(id);
  el('nickname-label').textContent = player.nickname;

  // 轮次选项 1~10
  const roundsSelect = el('rounds-select');
  [1, 2, 3, 5, 10].forEach((n) => {
    const opt = document.createElement('option');
    opt.value = n;
    opt.textContent = `${n} 轮`;
    if (n === 3) opt.selected = true;
    roundsSelect.appendChild(opt);
  });

  // 房间类型提示
  const MODE_TIP = {
    lucky: '欧皇杯：每轮 1 颗骰子，3 轮总分最大获胜 · 连续 3 轮均为 1 点通杀',
    ghost: '黑鬼杯：每轮 1 颗骰子，3 轮总分最小获胜 · 连续 3 轮均为 6 点通杀',
  };
  function updateModeTip() {
    const mode = document.querySelector('input[name="mode"]:checked').value;
    el('mode-tip').textContent = MODE_TIP[mode] || '';
  }
  document.querySelectorAll('input[name="mode"]').forEach((r) => r.addEventListener('change', updateModeTip));
  updateModeTip();

  // 创建房间
  el('create-btn').addEventListener('click', async () => {
    const maxPlayers = parseInt(document.querySelector('input[name="maxPlayers"]:checked').value, 10);
    const totalRounds = parseInt(roundsSelect.value, 10);
    const mode = document.querySelector('input[name="mode"]:checked').value;
    const btn = el('create-btn');
    btn.disabled = true;
    btn.textContent = '创建中...';
    try {
      const res = await fetch(APP_BASE + '/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: player.nickname, maxPlayers, totalRounds, mode }),
      });
      const data = await res.json();
      if (data.ok) {
        location.href = `room.html?roomId=${encodeURIComponent(data.roomId)}`;
        return;
      }
      alert(data.error || '创建失败');
    } catch (err) {
      alert('网络错误，请重试');
    }
    btn.disabled = false;
    btn.textContent = '🚀 创建房间';
  });

  const STATUS_TEXT = {
    waiting: '🟢 等待中',
    playing: '🟡 游戏中',
    finished: '⚪ 已结束',
  };

  // 房间列表渲染
  function renderRooms(rooms) {
    const tbody = el('rooms-body');
    tbody.innerHTML = '';
    el('empty-tip').hidden = rooms.length > 0;

    rooms.forEach((r) => {
      const tr = document.createElement('tr');
      const canJoin = r.status === 'waiting' && r.playerCount < r.maxPlayers;
      const modeText = r.mode === 'ghost' ? '💀黑鬼杯' : '👑欧皇杯';

      tr.innerHTML = `
        <td class="room-id">#${r.id}</td>
        <td>${escapeHtml(r.host)}</td>
        <td>${r.playerCount} / ${r.maxPlayers}</td>
        <td>${r.totalRounds} 轮<br><span class="mode-badge">${modeText}</span></td>
        <td>${STATUS_TEXT[r.status] || r.status}</td>
        <td></td>
      `;
      const tdOp = tr.lastElementChild;
      if (canJoin) {
        const btn = document.createElement('button');
        btn.className = 'btn-primary btn-sm';
        btn.textContent = '加入';
        btn.addEventListener('click', () => {
          location.href = `room.html?roomId=${encodeURIComponent(r.id)}`;
        });
        tdOp.appendChild(btn);
      } else if (r.status === 'playing') {
        const span = document.createElement('span');
        span.className = 'disabled-text';
        span.textContent = '进行中';
        tdOp.appendChild(span);
      } else {
        const span = document.createElement('span');
        span.className = 'disabled-text';
        span.textContent = '—';
        tdOp.appendChild(span);
      }
      tbody.appendChild(tr);
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }

  // 每 2 秒刷新房间列表
  async function refreshRooms() {
    try {
      const res = await fetch(APP_BASE + '/api/rooms');
      const data = await res.json();
      if (data.ok) renderRooms(data.rooms);
    } catch (err) {
      /* 忽略瞬时错误 */
    }
  }

  refreshRooms();
  setInterval(refreshRooms, 2000);
})();
