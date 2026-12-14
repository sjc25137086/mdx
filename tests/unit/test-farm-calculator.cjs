'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../../apps/site/farm-calculator/index.html'), 'utf8');
const code = html.split('<script>')[1].split('function calc()')[0];
const context = { document: { getElementById: () => ({ add() {} }) }, Option: function() {} };
vm.runInNewContext(code, context);
const { crops, recommend, choices, overnight } = context;
for (const level of [1, 5, 7, 8, 9]) {
  for (const member of [false, true]) {
    const items = crops(level, member, false);
    if (!member) assert(!items.some(c => c.type === '会员'));
    for (const wait of [60, 180]) {
      const base = recommend(items, wait, false, false);
      for (const day of [false, true]) for (const night of [false, true]) {
        const plan = recommend(items, wait, day, night);
        assert(Number.isFinite(plan.daily) && plan.daily >= base.daily - 1e-8);
        if (!day) assert.notEqual(plan.day.mode, '加速＋双倍');
        if (!night) assert.notEqual(plan.night.mode, '加速＋双倍');
        assert(overnight(plan.night, plan.start));
      }
    }
  }
}
const items = crops(9, true, false);
const acai = items.find(c => c.id === 'acai');
assert.equal(acai.both.minutes.toFixed(1), '13.8');
assert.equal(acai.both.net.toFixed(2), '9.88');
assert.equal(choices(items.find(c => c.id === 'barley'), true).length, 1);
const plan = recommend(items, 60, true, true);
assert.equal(plan.day.mode, '加速＋双倍');
assert.equal(plan.night.mode, '双倍');
const black = crops(9, true, true);
assert(black.every(c => !c.both));
assert.equal(black.find(c => c.id === 'acai').doubled.toFixed(2), '57.82');
console.log('计算器日间、跨夜、加速卡成本、黑土地及等待组合通过');
