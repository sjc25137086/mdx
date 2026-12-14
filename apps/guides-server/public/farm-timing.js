'use strict';
// 目标站点作物目录：id、稀有度、成长分钟、固定经验（空值按站点公式计算）。
const farmCropEconomy = Object.fromEntries(`
barley|normal|25|;oat|normal|40|;rye|normal|60|;sorghum|normal|90|;buckwheat|fine|120|;corn|normal|60|;carrot|normal|30|;cabbage|normal|45|;tomato|normal|60|;cucumber|normal|75|;pepper|normal|90|;eggplant|normal|105|;pea|normal|90|;celery|normal|100|;potato|normal|120|;onion|normal|150|;bean|normal|135|;pumpkin|fine|180|;broccoli|fine|210|;cauliflower|fine|240|;asparagus|fine|270|;artichoke|rare|360|;strawberry|normal|45|;grape|normal|120|;watermelon|normal|150|;melon|fine|180|;apple|normal|240|;pear|normal|210|;cherry|fine|195|;peach|fine|270|;lemon|fine|300|;orange|fine|330|;banana|fine|360|;mango|rare|390|;pineapple|rare|420|;coconut|rare|480|;pomegranate|rare|450|;dragon_fruit|rare|540|;sunflower|normal|60|;tulip|normal|90|;daisy|normal|75|;carnation|normal|120|;rose|fine|150|;lily|fine|180|;lavender|fine|210|;jasmine|fine|240|;peony|rare|330|;orchid|rare|360|;lotus|rare|420|;sakura|rare|480|;blue_rose|legend|600|;ginseng|rare|720|;saffron|rare|600|;truffle|legend|900|;golden_wheat|rare|120|;star_fruit|rare|480|;snow_pear|rare|540|;ice_flower|legend|660|;moon_grass|legend|840|;phoenix_fruit|legend|960|;dragon_pearl|legend|1080|;eternal_bloom|legend|1200|;quinoa|legend|120|15;acai|legend|90|22;vanilla|legend|120|26;matsutake|legend|240|41;black_truffle|legend|420|65;ghost_orchid|legend|600|88;kadupul|legend|840|120;rafflesia|legend|900|71;cordyceps|legend|2880|200;tian_shan_snow|legend|1080|151;mid_autumn_moon_rabbit_radish|normal|240|41;mid_autumn_osmanthus_blossom|fine|360|57;mid_autumn_palace_pumpkin|fine|480|73;mid_autumn_rabbit_lantern_flower|rare|720|104;mid_autumn_moon_pear|legend|1080|151;christmas_snowbell_carrot|normal|240|41;christmas_holly_star_blossom|fine|360|57;christmas_golden_bell_pumpkin|fine|480|73;christmas_dragon_lantern_lily|rare|720|104;christmas_dragon_song_fruit|legend|1080|151`
  .trim().split(';').map(item => { const [id, rarity, growth, fixed] = item.split('|'); return [id, { rarity, growth: Number(growth), fixed: fixed ? Number(fixed) : null }]; }));
function farmGrowthMinutes(id, landLevel = 1) {
  const land = Math.min(9, Math.max(1, Number(landLevel) || 1));
  const reduction = [0, .02, .035, .05, .07, .09, .11, .14, .18][land - 1];
  return farmCropEconomy[id]?.growth * (1 - reduction);
}
function farmEveningTime(id, landLevel) {
  const growth = farmGrowthMinutes(id || 'golden_wheat', landLevel);
  if (!Number.isFinite(growth)) return '23:00';
  const cutoff = Math.floor(((23 * 60 + 50) * 60000 - Math.round(growth * 60000)) / 60000);

  const start = Math.max(6 * 60, Math.min(23 * 60 + 30, cutoff));
  return String(Math.floor(start / 60)).padStart(2, '0') + ':' + String(start % 60).padStart(2, '0');
}
if (typeof module !== 'undefined') module.exports = { farmEveningTime };
