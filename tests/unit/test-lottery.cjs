'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const lottery = require('../../apps/guides-server/lottery.cjs');

(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mdx-lottery-'));
  const file = path.join(dir, 'lottery.json');
  const save = request => lottery(file, request);
  const roster = await save({ revision: 0, action: 'members', rows: [
    ['甲', 'A'], ['甲', 'B'], ['乙', 'B'], ['乙', 'B'], ['丙', 'A']
  ] });
  assert.equal(roster.members.length, 4);
  await save({ revision: 1, action: 'gifts', rows: [['书', 2], ['书', 1], ['笔', 1]] });
  const request = { action: 'draw', revision: 2, members: [0, 1, 2],
    gifts: [{ index: 0, count: 1 }, { index: 1, count: 1 }] };
  for (const count of [0, 1.5, -1, 2, 4]) {
    await assert.rejects(save({ ...request, gifts: [{ index: 0, count }, request.gifts[1]] }), { status: 400 });
  }
  const result = await save(request);
  assert.deepEqual(result.gifts, [['书', 2], ['笔', 0]]);
  const winners = result.rounds[0].winners;
  assert.deepEqual(new Set(winners.map(w => w[0])), new Set(['甲', '乙']));
  assert.equal(winners.find(w => w[0] === '甲')[1], 'A、B');
  await assert.rejects(save(request), { status: 409 });
  await assert.rejects(save({ ...request, revision: 3 }), { status: 400 });
  assert.deepEqual(await lottery(file), result);
  await fs.unlink(file);
  await fs.rmdir(dir);
  console.log('抽奖分组、库存、版本冲突及持久化测试通过');
})();
