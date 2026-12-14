'use strict';
const fs = require('node:fs/promises');
const { randomInt } = require('node:crypto');

function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status });
}
function label(s) {
  check(typeof s === 'string' && s.trim() && s.length <= 80 && !/[,，\t\r\n]/.test(s), '名称须为 1 到 80 个字符，不能包含逗号、制表符或换行');
  return s.trim();
}
function quantity(n) {
  check(Number.isSafeInteger(n) && n > 0 && n <= 1000000, '礼物数量须为 1 到 1000000 的整数');
  return n;
}

function draw(state, request) {
  const { members, gifts } = request;
  check(Array.isArray(members) && members.length && Array.isArray(gifts) && gifts.length, '请选择参与人和礼物');
  const pool = new Map();
  for (const i of new Set(members)) {
    check(Number.isInteger(i) && state.members[i], '名单已变化');
    const [name, group] = state.members[i];
    if (!pool.has(name)) pool.set(name, []);
    pool.get(name).push(group);
  }
  const names = [...pool.keys()], seen = new Set(), winners = [];
  for (const gift of gifts) {
    const i = gift?.index, count = quantity(gift?.count);
    check(Number.isInteger(i) && state.gifts[i] && !seen.has(i), '礼物无效或重复');
    seen.add(i);
    const [title, left] = state.gifts[i];
    check(count <= left && count <= names.length, '礼物库存或参与人数不足');
    state.gifts[i][1] -= count;
    for (let j = 0; j < count; j++) {
      const k = randomInt(names.length), name = names[k];
      names[k] = names[names.length - 1];
      names.pop();
      winners.push([name, pool.get(name).join('、'), title]);
    }
  }
  state.rounds.push({ time: Date.now(), participants: pool.size, winners });
}

// Called inside the server's exclusive write queue. Failed changes only affect the local copy.
module.exports = async function lottery(file, request) {
  let state;
  try { state = JSON.parse(await fs.readFile(file, 'utf8')); }
  catch (e) {
    if (e.code !== 'ENOENT') throw e;
    state = { revision: 0, members: [], gifts: [], rounds: [] };
  }
  if (request === undefined) return state;
  check(request?.revision === state.revision, '数据已更新，请重新进入随机抽奖核对记录', 409);
  const { action, rows } = request;
  if (action === 'draw') draw(state, request);
  else {
    check(['members', 'gifts'].includes(action) && Array.isArray(rows) && rows.length <= 10000, '每份清单最多 10000 行');
    const unique = new Map();
    for (const row of rows) {
      check(Array.isArray(row) && row.length === 2, '每行需要两列');
      const name = label(row[0]);
      if (action === 'members') {
        const group = label(row[1]);
        unique.set(JSON.stringify([name, group]), [name, group]);
      } else {
        const count = quantity(row[1]);
        unique.set(name, [name, quantity((unique.get(name)?.[1] || 0) + count)]);
      }
    }
    state[action] = [...unique.values()];
  }
  state.revision++;
  await fs.writeFile(file + '.tmp', JSON.stringify(state), { mode: 0o600 });
  await fs.rename(file + '.tmp', file);
  return state;
};
