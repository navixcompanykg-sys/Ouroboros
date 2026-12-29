// СОДЕРЖАНИЕ ЗДАНИЙ И МИНИМАЛЬНЫЙ НАБОР ВЫЖИВАНИЯ (решения пользователя 2026-12-06).
//
//   содержание = COL.UPKEEP_SHARE (10 %) от цены здания, РАЗ В СУТКИ, тем же, из чего построено.
//   Суточное — «чтоб у игрока было время среагировать или застроить колонию прежде чем она умрёт».
//
// Инструмент отвечает на три вопроса пользователя:
//   1. сколько стоит минимальный набор выживания — купол, три наземные шахты, генератор, ферма;
//   2. сколько он требует содержания в сутки и чем;
//   3. что окупается, а что нет: сравнивает суточную добычу шахты с суточным содержанием.
// Ценность считается в токенах по RESOURCE_VALUE (степенная шкала 1:100, §8.15).
//
// Запуск: node tools/upkeep.js [--stars=600]
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const ctx = {
  Math, console, Date, JSON, Object, Array, Number, String, Boolean, Set, Map,
  isFinite, isNaN, parseInt, parseFloat, Infinity, NaN, World: null, localStorage: null,
};
vm.createContext(ctx);
for (const f of ['js/core.js', 'js/data.js', 'js/gen.js', 'js/galaxy-gen.js', 'js/hexsphere.js', 'js/surface.js', 'js/ships.js',
  'js/components.js', 'js/parts-preset.js', 'js/colony.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var '), ctx, { filename: f });
const { Colony, COL, RESOURCE_VALUE: V } = ctx;
Colony.setPrices(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/prices.json'), 'utf8')));
const argv = process.argv.slice(2);
const arg = (n, d) => { const a = argv.find(x => x.startsWith('--' + n + '=')); return a ? +a.split('=')[1] : d; };

const f = (x, d = 0) => x.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
const pad = (s, n) => String(s).padEnd(n), padl = (s, n) => String(s).padStart(n);
const rName = k => (ctx.RAW_ALL.find(r => r.key === k) || { name: k }).name;
const B = k => ctx.COL_BUILDING[k];

// Стоимость компонента в токенах — по рецепту, с учётом выхода партии.
const isRaw = k => ctx.RESOURCES.some(r => r.key === k);
const cv = {};
function compValue(key, tier) {
  const id = key + tier;
  if (cv[id] != null) return cv[id];
  const mix = ctx.compMix(key, tier), out = ctx.compOut(key, tier);
  let v = 0;
  for (const k in mix) v += mix[k] * (isRaw(k) ? (V[k] || 0) : compValue(k.slice(0, -1), +k.slice(-1)));
  return (cv[id] = v / out);
}
const tokensOf = c => {
  let v = 0;
  for (const k in c.raw) v += c.raw[k] * (V[k] || 0);
  for (const k in c.comp) v += c.comp[k] * compValue(k.slice(0, -1), +k.slice(-1));
  return v;
};

// ---------- 1. СОДЕРЖАНИЕ ВСЕХ ЗДАНИЙ ----------
console.log('СОДЕРЖАНИЕ — базовые 1 ур. ' + f(100 * COL.UPKEEP_SHARE) + ' % цены сырьём, со 2 ур. и прочие — ' + f(100 * COL.UPKEEP_SHARE_UP) + ' % цены (улучшений) ЗА СУТКИ (' +
  COL.UPKEEP_EVERY + ' тактов); долг ' + COL.GRACE + ' суток подряд — здание разбирают');
console.log(pad('здание', 24) + padl('цена, токенов', 15) + padl('содержание/сутки', 18) + '  чем');
for (const b of ctx.COL_BUILDINGS) {
  const one = { kind: b.key, lvl: 1 };
  const cost = Colony.buildCost(B(b.key), 1), up = Colony.upkeepOf(B(b.key), one);
  const parts = Object.keys(up.raw).map(k => rName(k) + ' ' + f(up.raw[k], 1))
    .concat(Object.keys(up.comp).map(k => Colony.compName(k.slice(0, -1), +k.slice(-1)) + ' ' + f(up.comp[k], 1)));
  console.log(pad(b.name, 24) + padl(f(tokensOf(cost)), 15) + padl(f(tokensOf(up)), 18) + '  ' +
    (parts.join(', ') || '—'));
}

// ---------- 2. МИНИМАЛЬНЫЙ НАБОР ВЫЖИВАНИЯ ----------
// Слова пользователя: «чтоб игроку хватило на купол, три шахты наземных, генератор и ферму».
const MIX = (argv.find(x => x.startsWith('--mix=')) || '--mix=mine_s:1,mine_b:2').split('=')[1];
const KIT = [['dome', 1], ['gen', 1], ['farm', 1]].concat(
  MIX.split(',').map(x => [x.split(':')[0], +x.split(':')[1]]));
const need = {}, upDay = {};
for (const [k, n] of KIT) {
  const cost = Colony.buildCost(B(k), 1), up = Colony.upkeepOf(B(k), { kind: k, lvl: 1 });
  for (const r in cost.raw) need[r] = (need[r] || 0) + cost.raw[r] * n;
  for (const r in up.raw) upDay[r] = (upDay[r] || 0) + up.raw[r] * n;
}
console.log('\nМИНИМАЛЬНЫЙ НАБОР ВЫЖИВАНИЯ: ' + KIT.map(([k, n]) => B(k).name.toLowerCase() + (n > 1 ? ' ×' + n : '')).join(', '));
console.log(pad('сырьё', 14) + padl('на стройку', 13) + padl('содержание/сутки', 18) + padl('есть на планете?', 19));
// Что добывается на стартовой планете — из замера §5.3.1.
const ON_START = { regolith: 'да, 44,7 гекса', water: 'да, 25,6 гекса', biomass: 'да, 18,5 гекса',
  hydrogen: 'да, 5,4 гекса', cryo: 'НЕТ', osmirid: 'НЕТ', rhodium: 'НЕТ', antimatter: 'НЕТ' };
for (const k of Object.keys(need))
  console.log(pad(rName(k), 14) + padl(f(need[k]), 13) + padl(f(upDay[k], 1), 18) + padl(ON_START[k] || '?', 19));
console.log('   итого в токенах: стройка ' + f(tokensOf({ raw: need, comp: {} })) +
  ', содержание ' + f(tokensOf({ raw: upDay, comp: {} })) + ' за сутки');

// ---------- 3. ЧТО ОКУПАЕТСЯ ----------
// Шахта окупается, если её суточная добыча в токенах больше суточного содержания плюс энергии.
const SOLID = ['regolith', 'cryo', 'osmirid', 'rhodium'];
const MINES = { mine_s: { sea: false, keys: SOLID }, mine_c: { sea: true, keys: SOLID },
  mine_b: { sea: false, keys: ['biomass', 'hydrogen', 'water'] },
  mine_e: { sea: true, keys: ['water', 'hydrogen', 'biomass'] } };
const isSea = h => h.type === 'water' || h.type === 'hsea';
const vals = Object.fromEntries(Object.keys(MINES).map(k => [k, []]));
for (const star of ctx.generateGalaxy(1).stars.slice(0, arg('stars', 600)))
  for (const p of ctx.generateSystem(star).planets) {
    if (!ctx.PLANET_TYPES[p.type].landable || ctx.PLANET_TYPES[p.type].lowOrbit) continue;
    for (const h of ctx.generateSurface(p, star).hexes)
      for (const k in MINES) {
        if (isSea(h) !== MINES[k].sea) continue;
        const v = MINES[k].keys.reduce((a, r) => a + (h.res[r] || 0) * (V[r] || 0), 0);
        if (v > 0) vals[k].push(v);
      }
  }
console.log('\nОКУПАЕМОСТЬ ЗДАНИЙ: суточная отдача против суточного содержания и энергии');
console.log(pad('здание', 24) + padl('содержание', 12) + padl('энергия', 10) + padl('отдача', 12) + padl('итог', 12) + padl('окупается', 12));
for (const k in MINES) {
  const up = tokensOf(Colony.upkeepOf(B(k), { kind: k, lvl: 1 }));
  const en = Colony.enOf({ kind: k, lvl: 1 }, null) * COL.DAY_TICKS;     // 1 энергия = 1 токен (§8.4)
  const arr = vals[k].slice().sort((a, b2) => a - b2);
  const med = arr.length ? arr[Math.floor(arr.length / 2)] * COL.DAY_TICKS : 0;
  const okN = arr.filter(v => v * COL.DAY_TICKS > up + en).length;
  console.log(pad(B(k).name, 24) + padl(f(up), 12) + padl(f(en), 10) + padl(f(med), 12) +
    padl(f(med - up - en), 12) + padl(f(100 * okN / Math.max(1, arr.length), 0) + ' % гексов', 12));
}
for (const k of ['gen', 'dome', 'farm', 'prod', 'mfarm', 'eco', 'port']) {
  const up = tokensOf(Colony.upkeepOf(B(k), { kind: k, lvl: 1 }));
  const en = Colony.enOf({ kind: k, lvl: 1 }, null) * COL.DAY_TICKS;
  let give = '—', tot = '';
  if (k === 'mfarm') { const g = COL.MFARM[1].crypto * COL.DAY_TICKS; give = f(g); tot = f(g - up - en); }
  // Генератор жжёт GEN_BURN БАТАРЕЙ за такт (энергоносителей-компонентов), а не водород: водород
  // перестал быть топливом 2026-12-06, и `FUEL.hydrogen.yield` здесь не находился — инструмент падал.
  // Энергию на батарею берём оттуда же, откуда берёт колония, и по самой дешёвой: генератор жжёт
  // дешёвую первой (ENERGY_PER_COMP[1]).
  if (k === 'gen') { const g = COL.GEN_BURN * COL.ENERGY_PER_COMP[1] * COL.DAY_TICKS; give = f(g) + ' энергии'; tot = f(g - up); }
  console.log(pad(B(k).name, 24) + padl(f(up), 12) + padl(f(en), 10) + padl(give, 12) + padl(tot, 12) + padl('', 12));
}

// ---------- 4. СТАРТОВЫЙ НАБОР ----------
// Слова пользователя: «нужно пересчитать стартовые ресурсы чтоб игроку хватило на купол, три шахты
// наземных, генератор и ферму, это минимальный набор выживания».
// Набор обязан покрыть ТРИ вещи, иначе колония не доживёт до первой добычи:
//   1. стройку всех зданий набора;
//   2. содержание на DAYS суток (оно теперь суточное — это и есть запас времени игроку);
//   3. расходники на DAYS суток: пищу и питьё купола, сырьё генератора на батареи.
const DAYS = arg('days', 3);
const kit = {};
const addK = (k, v) => { if (v > 0) kit[k] = (kit[k] || 0) + v; };

// 1. стройка
for (const k in need) addK(k, need[k]);
// 2. содержание
for (const k in upDay) addK(k, upDay[k] * DAYS);
// 3а. пища и питьё купола: набор 1 уровня за такт, рецепт пищи 1 ур. из data.js
function foodDay(lvl) {
  const meal = COL.DOME_MEAL[lvl], mix = ctx.compMix('food', lvl), out = ctx.compOut('food', lvl), d = {};
  for (const k in mix) d[k] = (d[k] || 0) + mix[k] * meal.food * COL.DAY_TICKS / out;
  d.water = (d.water || 0) + meal.water * COL.DAY_TICKS;              // питьё
  return d;
}
const FOOD_LVL = arg('food', 1);
const perDay = foodDay(FOOD_LVL);
// 3б. батареи генератора: по одной за такт, иначе колонии нечем питаться
const bat = ctx.compMix('energy', 1);
for (const k in bat) perDay[k] = (perDay[k] || 0) + bat[k] * COL.GEN_BURN * COL.DAY_TICKS / ctx.compOut('energy', 1);
for (const k in perDay) addK(k, perDay[k] * DAYS);

const round = v => v < 100 ? Math.ceil(v / 10) * 10 : v < 1000 ? Math.ceil(v / 50) * 50 : Math.ceil(v / 500) * 500;
console.log('\nСТАРТОВЫЙ НАБОР — на стройку минимального набора плюс ' + DAYS + ' суток жизни');
console.log(pad('сырьё', 14) + padl('стройка', 10) + padl('содержание', 12) + padl('пища и батареи', 16) +
  padl('итого', 10) + padl('округлено', 11) + padl('есть на планете?', 19));
const final = {};
for (const k of Object.keys(kit)) {
  const b = need[k] || 0, u = (upDay[k] || 0) * DAYS, p = (perDay[k] || 0) * DAYS;
  final[k] = round(kit[k]);
  console.log(pad(rName(k), 14) + padl(f(b), 10) + padl(f(u), 12) + padl(f(p), 16) +
    padl(f(kit[k]), 10) + padl(f(final[k]), 11) + padl(ON_START[k] || '?', 19));
}
console.log('   в токенах: ' + f(tokensOf({ raw: final, comp: {} })));
console.log('   строкой для кода: ' + JSON.stringify(final));

// Что из этого колония НЕ умеет добывать своим минимальным набором.
const MINED = ['regolith', 'cryo', 'osmirid', 'rhodium'];     // три наземные шахты берут только твёрдое
const gap = Object.keys(final).filter(k => !MINED.includes(k));
if (gap.length) {
  console.log('\n   ВНИМАНИЕ: минимальный набор не добывает ' + gap.map(rName).join(', ') +
    ' — наземная шахта берёт только твёрдое.');
  console.log('   Когда набор кончится, колония встанет: без воды и водорода генератор не сделает батарею,');
  console.log('   а без батареи встанет всё. Нужен культиватор (вода, водород, биомасса на суше).');
}

// ---------- 5. БАЛАНС СУТОК: ДОБЫЧА ПРОТИВ РАСХОДА ----------
// Добыча считается по СРЕДНЕМУ гексу стартовой планеты (замер §5.3.1, токенов и единиц на гекс).
// Это и есть ответ на вопрос «хватит ли набора»: если по какому-то сырью минус, колония
// проедает стартовый запас и однажды встанет.
const START_HEX = {                       // среднее на гексе, где сырьё есть (стартовая планета)
  regolith: 25.8, water: 41.3, biomass: 24.2, hydrogen: 14.5,
};
const TAKES = { mine_s: ['regolith'], mine_c: ['regolith'],
  mine_b: ['biomass', 'hydrogen', 'water'], mine_e: ['water', 'hydrogen', 'biomass'] };
const mined = {};
for (const [k, n] of KIT) {
  if (!TAKES[k]) continue;
  for (const r of TAKES[k]) mined[r] = (mined[r] || 0) + (START_HEX[r] || 0) * COL.DAY_TICKS * n;
}
console.log('\nБАЛАНС СУТОК при составе ' + KIT.filter(([k]) => TAKES[k]).map(([k, n]) => B(k).name.toLowerCase() + ' ×' + n).join(', '));
console.log(pad('сырьё', 14) + padl('добыча', 11) + padl('содержание', 12) + padl('пища и батареи', 16) + padl('итог за сутки', 15));
const keys = new Set([...Object.keys(mined), ...Object.keys(upDay), ...Object.keys(perDay)]);
let bad = [];
for (const k of keys) {
  const got = mined[k] || 0, u = upDay[k] || 0, p = perDay[k] || 0, net = got - u - p;
  if (net < 0) bad.push(rName(k));
  console.log(pad(rName(k), 14) + padl(f(got), 11) + padl(f(u, 1), 12) + padl(f(p), 16) +
    padl((net >= 0 ? '+' : '') + f(net), 15) + (net < 0 ? '   ← минус' : ''));
}
console.log(bad.length
  ? '   В минусе: ' + bad.join(', ') + '. По ним колония проедает запас — нужен рейс или ещё здание.'
  : '   Набор самодостаточен: по каждому виду сырья добыча покрывает расход.');
console.log('   Криолёд и осмирид на содержание (' + f(upDay.cryo || 0, 1) + ' и ' + f(upDay.osmirid || 0, 1) +
  ' в сутки) на стартовой планете не добываются вовсе — их возит корабль (решение пользователя).');

// ---------- 6. ПИЩА 1 И 2 УРОВНЯ: ОТЧЕГО ЗАВИСИТ БАЛАНС ----------
console.log('\nСКОЛЬКО СЫРЬЯ ЕСТ КУПОЛ В СУТКИ, по уровню пищи (COL.DOME_MEAL + рецепт)');
console.log(pad('уровень пищи', 16) + padl('штук за такт', 14) + '  сырья за сутки');
for (const lvl of [1, 2, 3]) {
  const d = foodDay(lvl);
  console.log(pad(lvl + ' уровень', 16) + padl(COL.DOME_MEAL[lvl].food + ' + ' + COL.DOME_MEAL[lvl].water + ' воды', 14) +
    '  ' + Object.keys(d).map(k => rName(k) + ' ' + f(d[k])).join(', '));
}
console.log('   Ферма берёт лучшую доступную (ТЗ §5.6). Пища 2 ур. — биомасса плюс вода, её даёт');
console.log('   культиватор, и купол ест 3 штуки вместо 8: расход падает в разы.');
