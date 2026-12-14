(function () {
  'use strict';

  // 子路径部署支持：自动检测基础路径（如 /dice/），直连根路径时为空
  var APP_BASE = '';
  (function () {
    var m = location.pathname.match(/^(\/[^/]+)\/(?:index\.html|rooms\.html|room\.html|)$/);
    if (m && m[1]) APP_BASE = m[1];
  })();

  const el = (id) => document.getElementById(id);

  const nicknameInput = el('nickname-input');
  const enterBtn = el('enter-btn');
  const errorTip = el('error-tip');

  // 首页静态骰子渲染
  const PIPS = {
    1: [[1, 1]],
    2: [[0, 0], [2, 2]],
    3: [[0, 0], [1, 1], [2, 2]],
    4: [[0, 0], [0, 2], [2, 0], [2, 2]],
    5: [[0, 0], [0, 2], [1, 1], [2, 0], [2, 2]],
    6: [[0, 0], [0, 2], [1, 0], [1, 2], [2, 0], [2, 2]],
  };
  document.querySelectorAll('.die[data-face]').forEach((die) => {
    const v = parseInt(die.dataset.face, 10) || 1;
    die.dataset.face = v;
    let html = '';
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const on = PIPS[v].some(([pr, pc]) => pr === r && pc === c);
        html += `<span class="pip ${on ? 'on' : ''}"></span>`;
      }
    }
    die.innerHTML = html;
  });

  // 普通进入时沿用已保存昵称；主动更换昵称时停留在输入页，避免被自动跳转送回列表。
  const changingNickname = new URLSearchParams(location.search).get('changeNickname') === '1';
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('dicePlayer')); } catch (e) { /* ignore */ }
  if (saved && saved.nickname && !changingNickname) {
    location.href = 'rooms.html';
    return;
  }

  // 提交成功前保留旧身份，取消或网络失败时仍可使用；预填并选中旧昵称方便修改。
  if (changingNickname && saved && saved.nickname) {
    nicknameInput.value = saved.nickname;
    nicknameInput.focus();
    nicknameInput.select();
  }

  function showError(text) {
    errorTip.textContent = text;
    errorTip.hidden = false;
  }

  function hideError() {
    errorTip.hidden = true;
  }

  async function enterGame() {
    const nickname = nicknameInput.value.trim();
    if (!nickname) {
      showError('请输入昵称');
      nicknameInput.focus();
      return;
    }
    if (nickname.length > 12) {
      showError('昵称最多 12 个字符');
      nicknameInput.focus();
      return;
    }

    enterBtn.disabled = true;
    enterBtn.textContent = '进入中...';
    hideError();

    try {
      const res = await fetch(APP_BASE + '/api/player', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname }),
      });
      const data = await res.json();
      if (data.ok) {
        localStorage.setItem('dicePlayer', JSON.stringify(data.player));
        location.href = 'rooms.html';
        return;
      }
      showError(data.error || '注册失败，请重试');
    } catch (err) {
      showError('网络错误，请重试');
    }

    enterBtn.disabled = false;
    enterBtn.textContent = '进入游戏 →';
  }

  enterBtn.addEventListener('click', enterGame);
  nicknameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') enterGame();
  });
  nicknameInput.addEventListener('input', hideError);
})();
