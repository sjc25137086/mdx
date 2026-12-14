'use strict';
const assert = require('node:assert/strict');
const { harvestFigures, isNightWindow, selectCrop, nightHarvestAt } = require('../../apps/guides-server/farm-runner.cjs');

const schedule = { crop: 'vanilla', eveningCrop: 'ghost_orchid', eveningTime: '22:00' };
const nightPlot = { cropId: 'ghost_orchid', plantedAt: '2026-12-13 14:00:00' };
const open = Date.parse('2026-12-14T06:30:00+08:00');
assert.equal(nightHarvestAt(nightPlot, schedule, true), open);
assert.equal(nightHarvestAt({ ...nightPlot, plantedAt: '2026-12-14T00:15:00+08:00' }, schedule, true), open);
assert.equal(nightHarvestAt({ ...nightPlot, cropId: 'vanilla', plantedAt: '2026-12-13T21:59:00+08:00' }, schedule, true), 0);
assert.equal(nightHarvestAt(nightPlot, { ...schedule, crop: 'ghost_orchid' }, true), open);
assert.equal(nightHarvestAt({}, schedule, false), 0);

const slots = [
  { cropId: 'quinoa', seedCostExp: 7, expReward: 15, doubleExp: false },
  { cropId: 'matsutake', seedCostExp: 20, expReward: 40, doubleExp: true },
];
assert.deepEqual(harvestFigures(slots, 2, [{ data: { expGained: 15 } },
  { data: { expGained: 80 } }], 100, 195, false),
{ harvestCount: 2, harvestIncome: 95, seedExpenses: 27, estimated: false });
assert.deepEqual(harvestFigures(slots, 2, [{ data: {} }], 100, 195, true),
  { harvestCount: 2, harvestIncome: 95, seedExpenses: 27, estimated: false });
assert.deepEqual(harvestFigures(slots, 1, [{ data: {} }], NaN, NaN, true),
  { harvestCount: 1, harvestIncome: 15, seedExpenses: 14, estimated: true });
assert.equal(selectCrop({}, false, '22:59'), 'golden_wheat');
assert.equal(selectCrop({}, false, '23:00'), 'blue_rose');
assert.equal(isNightWindow('23:30', '23:00'), true);
assert.equal(isNightWindow('05:59', '23:00'), true);
assert.equal(isNightWindow('06:00', '23:00'), false);
assert.equal(isNightWindow('22:59', '23:00'), false);
assert.equal(selectCrop({}, false, '00:30'), 'blue_rose');
assert.equal(selectCrop({}, false, '05:59'), 'blue_rose');
assert.equal(selectCrop({}, false, '06:00'), 'golden_wheat');
assert.equal(selectCrop({}, true, '22:59'), 'quinoa');
assert.equal(selectCrop({}, true, '23:00'), 'ghost_orchid');
assert.equal(selectCrop({ crop: 'truffle', eveningCrop: 'moon_grass' }, false, '23:00'), 'moon_grass');
assert.equal(selectCrop({ crop: 'quinoa', eveningCrop: 'ghost_orchid' }, false, '23:00'), 'blue_rose');
console.log('PASS: 农场默认作物、收获收入与成本统计');
