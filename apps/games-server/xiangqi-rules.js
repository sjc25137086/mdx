/* 中国象棋规则由浏览器同屏模式和服务端共同使用，避免两套走法发生分歧。 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Xiangqi = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const side = p => p ? (p === p.toUpperCase() ? 'red' : 'black') : null;
  const other = s => s === 'red' ? 'black' : 'red';
  const inside = (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < 9 && y >= 0 && y < 10;
  const palace = (x, y, s) => x >= 3 && x <= 5 && (s === 'red' ? y >= 7 && y <= 9 : y >= 0 && y <= 2);
  function initialBoard() {
    const b = Array.from({length: 10}, () => Array(9).fill(''));
    b[0] = 'rheakaehr'.split(''); b[9] = 'RHEAKAEHR'.split('');
    for (const x of [1, 7]) { b[2][x] = 'c'; b[7][x] = 'C'; }
    for (const x of [0, 2, 4, 6, 8]) { b[3][x] = 'p'; b[6][x] = 'P'; }
    return b;
  }
  function rawMove(b, fx, fy, tx, ty) {
    if (!inside(fx, fy) || !inside(tx, ty) || (fx === tx && fy === ty)) return false;
    const p = b[fy][fx], s = side(p), target = b[ty][tx];
    if (!p || side(target) === s) return false;
    const dx = tx - fx, dy = ty - fy, ax = Math.abs(dx), ay = Math.abs(dy);
    let count = 0;
    if (dx === 0 || dy === 0) {
      const sx = Math.sign(dx), sy = Math.sign(dy);
      for (let x = fx + sx, y = fy + sy; x !== tx || y !== ty; x += sx, y += sy) if (b[y][x]) count++;
    }
    switch (p.toLowerCase()) {
      case 'r': return (dx === 0 || dy === 0) && count === 0;
      case 'c': return (dx === 0 || dy === 0) && count === (target ? 1 : 0);
      case 'h': return ax === 2 && ay === 1 ? !b[fy][fx + Math.sign(dx)] : ax === 1 && ay === 2 && !b[fy + Math.sign(dy)][fx];
      case 'e': return ax === 2 && ay === 2 && (s === 'red' ? ty >= 5 : ty <= 4) && !b[fy + dy / 2][fx + dx / 2];
      case 'a': return ax === 1 && ay === 1 && palace(tx, ty, s);
      // 飞将用于检测将帅照面；普通移动仍只能在九宫内走一步。
      case 'k': return (dx === 0 && target.toLowerCase() === 'k' && count === 0) || (ax + ay === 1 && palace(tx, ty, s));
      case 'p': return (dx === 0 && dy === (s === 'red' ? -1 : 1)) || (dy === 0 && ax === 1 && (s === 'red' ? fy <= 4 : fy >= 5));
      default: return false;
    }
  }
  function checked(b, s) {
    let king;
    for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) if (b[y][x] === (s === 'red' ? 'K' : 'k')) king = [x, y];
    if (!king) return true;
    for (let y = 0; y < 10; y++) for (let x = 0; x < 9; x++) if (side(b[y][x]) === other(s) && rawMove(b, x, y, ...king)) return true;
    return false;
  }
  function legal(b, fx, fy, tx, ty, s) {
    if (!inside(fx, fy) || side(b[fy][fx]) !== s || !rawMove(b, fx, fy, tx, ty)) return false;
    const copy = b.map(row => row.slice()); copy[ty][tx] = copy[fy][fx]; copy[fy][fx] = '';
    return !checked(copy, s);
  }
  function moves(b, s) {
    const result = [];
    for (let fy = 0; fy < 10; fy++) for (let fx = 0; fx < 9; fx++) if (side(b[fy][fx]) === s) {
      for (let ty = 0; ty < 10; ty++) for (let tx = 0; tx < 9; tx++) if (legal(b, fx, fy, tx, ty, s)) result.push({fx, fy, tx, ty});
    }
    return result;
  }
  const key = g => g.board.map(r => r.map(p => p || '.').join('')).join('/') + g.turn;
  function newGame() {
    const g = {board: initialBoard(), turn: 'red', over: false, winner: null, reason: '', check: false, lastMove: null, ply: 0, quiet: 0, positions: {}};
    g.positions[key(g)] = 1; return g;
  }
  function move(g, m, s) {
    if (!m || g.over || s !== g.turn || !legal(g.board, m.fx, m.fy, m.tx, m.ty, s)) return false;
    const captured = g.board[m.ty][m.tx];
    g.board[m.ty][m.tx] = g.board[m.fy][m.fx]; g.board[m.fy][m.fx] = '';
    g.lastMove = {fx: m.fx, fy: m.fy, tx: m.tx, ty: m.ty}; g.ply++; g.quiet = captured ? 0 : g.quiet + 1;
    g.turn = other(s); g.check = checked(g.board, g.turn);
    if (!moves(g.board, g.turn).length) {
      g.over = true; g.winner = s; g.reason = g.check ? '将死' : '困毙';
    } else {
      // 休闲房采用明确的简化和棋规则，不冒充赛事长将/长捉裁定。
      const k = key(g); g.positions[k] = (g.positions[k] || 0) + 1;
      if (g.positions[k] >= 3 || g.quiet >= 120) { g.over = true; g.reason = g.positions[k] >= 3 ? '同局面三次重复，和棋' : '连续120步未吃子，和棋'; }
    }
    return true;
  }
  return {side, other, initialBoard, rawMove, checked, legal, moves, newGame, move};
});
