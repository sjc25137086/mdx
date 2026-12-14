// 此脚本只由本机预览包装注入，部署的主站不会引用它。
const previewPanel = document.createElement('div');
previewPanel.className = 'panel';
previewPanel.style.marginTop = '20px';
previewPanel.innerHTML = '<strong>本机内存预览</strong><button id="previewBot">连接测试对手</button><button id="previewDisconnect">模拟断线</button><input id="previewNickname" placeholder="切换预览昵称"><button id="previewChange">切换预览昵称</button>';
document.body.appendChild(previewPanel);
for (const [id, route] of [['previewBot', 'bot'], ['previewDisconnect', 'disconnect']]) {
  document.getElementById(id).onclick = () => fetch('/__preview/' + route + '?nickname=' + encodeURIComponent(localStorage.getItem('gomoku_nick')), {method: 'POST'});
}
document.getElementById('previewChange').onclick = () => {
  const nickname = document.getElementById('previewNickname').value.trim();
  if (nickname) { localStorage.setItem('gomoku_nick', nickname); location.reload(); }
};
