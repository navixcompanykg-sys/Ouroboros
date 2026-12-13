#!/usr/bin/env node
// СРАВНЕНИЕ СБОРОК КОРАБЛЕЙ НАСТОЯЩИМ КОДОМ ИГРЫ (2026-12-13, слово пользователя: «просмотрим разные конфигурации
// разного размера, чтоб подобрать оптимальный для торговли; лучше пересобрать корабли по умолчанию под разные задачи —
// по назначению: транспортные, колониальные, военные; по дальности: система и ближние звёзды, средние, огромные»).
// Своих чисел нет: разгон, энергия, бак, скачок — shipStats/warpEstimate (ships.js), жизнеобеспечение и груз —
// Ship (colony.js), цена — shipCost/valueOfComps, урон и прочность — shipTotals (components.js). Ничего не пишет.
//   node tools/shipcfg.js            — все оснащённые корабли библиотеки (по типам)
//   node tools/shipcfg.js --cand     — плюс черновики CANDIDATES
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), GSEED = 2;
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame(), tbl = G.__tbl, { Ship, COL } = G;

// Сборки-кандидаты. Палубы — те же формы библиотеки (форма корабля — стандарт); [строка, столбец, модули].
// Цитадель [2,3] — 6 слотов, прочие палубы — 4; модуль 2 ур. — 2 слота, 3 ур. — 4.
const C = (name, decks) => ({ name, decks });
const CANDIDATES = [
  // --- Торговцы: шаттл → танкер, реактор вместо топлива (дальний) или генератор (ближний) ---
  C('Т1 шаттл, генератор', [[2, 3, ['life_support', 'radar', 'engine', 'generator', 'cargo', 'gun_kinetic']]]),
  C('Т2 челнок, реактор 2', [[2, 2, ['reactor_atomic@2', 'engine', 'gun_kinetic']], [2, 3, ['life_support', 'radar', 'life_support', 'cargo', 'cargo', 'cargo']]]),
  C('Т4 клипер, реактор 2', [
    [2, 2, ['reactor_atomic@2', 'engine', 'gun_kinetic']],
    [3, 3, ['cargo', 'cargo', 'cargo', 'cargo']],
    [1, 3, ['cargo', 'cargo', 'cargo', 'cargo']],
    [2, 3, ['life_support', 'radar', 'life_support', 'life_support', 'gun_missile', 'cargo']]]),
  C('Т4 клипер, генератор 2', [
    [2, 2, ['engine', 'engine', 'generator@2']],
    [3, 3, ['cargo', 'cargo', 'cargo', 'cargo']],
    [1, 3, ['cargo', 'cargo', 'cargo', 'cargo']],
    [2, 3, ['life_support', 'radar', 'life_support', 'gun_kinetic', 'gun_missile', 'cargo']]]),
  C('Т6 баржа, реактор 3', [
    [2, 2, ['reactor_atomic@3']],
    [3, 3, ['engine', 'engine', 'engine', 'engine']],
    [3, 4, ['cargo', 'cargo', 'cargo', 'cargo']],
    [1, 3, ['cargo', 'cargo', 'cargo', 'cargo']],
    [1, 4, ['cargo', 'cargo', 'cargo', 'cargo']],
    [2, 3, ['life_support', 'radar', 'life_support', 'life_support', 'gun_kinetic', 'gun_missile']]]),
  C('Т6 баржа, реактор 2 ×2', [
    [2, 2, ['reactor_atomic@2', 'reactor_atomic@2']],
    [3, 3, ['engine', 'engine', 'gun_kinetic', 'gun_missile']],
    [3, 4, ['cargo', 'cargo', 'cargo', 'cargo']],
    [1, 3, ['cargo', 'cargo', 'cargo', 'cargo']],
    [1, 4, ['cargo', 'cargo', 'cargo', 'cargo']],
    [2, 3, ['life_support', 'radar', 'life_support', 'life_support', 'cargo', 'cargo']]]),
  C('Т12 лайнер, реактор 3', [
    [2, 2, ['reactor_atomic@3']], [3, 3, ['engine', 'engine', 'engine', 'engine']],
    [1, 5, ['cargo', 'cargo', 'cargo', 'cargo']], [3, 5, ['cargo', 'cargo', 'cargo', 'cargo']],
    [3, 4, ['cargo', 'cargo', 'cargo', 'cargo']], [4, 4, ['cargo', 'cargo', 'cargo', 'cargo']],
    [3, 2, ['cargo', 'cargo', 'cargo', 'cargo']], [1, 2, ['cargo', 'cargo', 'cargo', 'cargo']],
    [0, 4, ['gun_kinetic', 'gun_kinetic', 'gun_missile', 'gun_missile']], [1, 3, ['cargo', 'cargo', 'cargo', 'cargo']],
    [1, 4, ['cargo', 'cargo', 'cargo', 'cargo']],
    [2, 3, ['life_support', 'radar', 'life_support', 'life_support', 'cargo', 'cargo']]]),
  C('Т12 лайнер, реактор 3 ×2', [
    [2, 2, ['reactor_atomic@3']], [3, 2, ['reactor_atomic@3']],
    [3, 3, ['engine', 'engine', 'engine', 'engine']], [1, 2, ['engine', 'engine', 'engine', 'engine']],
    [1, 5, ['cargo', 'cargo', 'cargo', 'cargo']], [3, 5, ['cargo', 'cargo', 'cargo', 'cargo']],
    [3, 4, ['cargo', 'cargo', 'cargo', 'cargo']], [4, 4, ['cargo', 'cargo', 'cargo', 'cargo']],
    [0, 4, ['gun_kinetic', 'gun_kinetic', 'gun_missile', 'gun_missile']], [1, 3, ['cargo', 'cargo', 'cargo', 'cargo']],
    [1, 4, ['cargo', 'cargo', 'cargo', 'cargo']],
    [2, 3, ['life_support', 'radar', 'life_support', 'life_support', 'cargo', 'cargo']]]),

  // --- Военные: перехватчик → линкор ---
  C('В1 перехватчик', [[2, 3, ['life_support', 'radar', 'engine', 'generator', 'gun_kinetic', 'gun_kinetic']]]),
  C('В2 фрегат', [[2, 2, ['engine', 'engine', 'generator', 'generator']], [2, 3, ['life_support', 'radar', 'gun_kinetic', 'gun_kinetic', 'gun_missile', 'gun_energy']]]),
  C('В4 эсминец ракетный', [
    [2, 2, ['engine', 'engine', 'generator', 'generator']],
    [3, 3, ['gun_missile', 'gun_missile', 'gun_missile', 'gun_missile']],
    [1, 3, ['gun_missile', 'gun_missile', 'armor', 'armor']],
    [2, 3, ['life_support', 'radar', 'generator', 'battery', 'gun_kinetic', 'gun_kinetic']]]),
  C('В4 рейдер, реактор 2', [
    [2, 2, ['reactor_atomic@2', 'engine', 'gun_kinetic']],
    [3, 3, ['gun_kinetic', 'gun_kinetic', 'gun_missile', 'gun_missile']],
    [1, 3, ['gun_kinetic', 'gun_kinetic', 'gun_missile', 'gun_missile']],
    [2, 3, ['life_support', 'radar', 'life_support', 'life_support', 'battery', 'gun_energy']]]),
  C('В6 крейсер, реактор 3', [
    [2, 2, ['reactor_atomic@3']],
    [3, 3, ['engine', 'engine', 'engine', 'engine']],
    [3, 4, ['gun_kinetic', 'gun_kinetic', 'gun_missile', 'gun_missile']],
    [1, 3, ['gun_kinetic', 'gun_kinetic', 'gun_missile', 'gun_missile']],
    [1, 4, ['armor', 'armor', 'shield', 'gun_energy']],
    [2, 3, ['life_support', 'radar', 'life_support', 'life_support', 'battery', 'gun_energy']]]),
  C('В12 линкор, реактор 3 ×2', [
    [2, 2, ['reactor_atomic@3']], [3, 2, ['reactor_atomic@3']],
    [3, 3, ['engine', 'engine', 'engine', 'engine']], [1, 2, ['engine', 'engine', 'engine', 'engine']],
    [1, 5, ['gun_kinetic', 'gun_kinetic', 'gun_kinetic', 'gun_kinetic']], [3, 5, ['gun_kinetic', 'gun_kinetic', 'gun_kinetic', 'gun_kinetic']],
    [3, 4, ['gun_missile', 'gun_missile', 'gun_missile', 'gun_missile']], [4, 4, ['armor', 'armor', 'armor', 'armor']],
    [0, 4, ['gun_missile', 'gun_missile', 'gun_missile', 'gun_missile']], [1, 3, ['armor', 'armor', 'shield', 'shield']],
    [1, 4, ['gun_energy', 'gun_energy', 'gun_energy', 'gun_energy']],
    [2, 3, ['life_support', 'radar', 'life_support', 'life_support', 'battery', 'battery']]]),
];

// С 2026-12-13 подобранные сборки лежат в библиотеке (SHIP_LIBRARY, поле kind — тип по назначению). По умолчанию
// сравниваются они; --cand — ещё и черновики CANDIDATES ниже (для новых проб).
const lib = G.SHIP_LIBRARY.filter(d => d.kind || d.role || d.name === G.START_DESIGN);
const list = process.argv.includes('--cand') ? lib.concat(CANDIDATES) : lib;

const n = x => !isFinite(x) ? '∞' : Math.round(x).toLocaleString('ru');
const t = s => !isFinite(s) ? '—' : s < 90 ? Math.round(s) + ' с' : s < 5400 ? (s / 60).toFixed(1) + ' мин' : (s / 3600).toFixed(1) + ' ч';
const pct = x => !isFinite(x) ? '—' : x === 0 ? '0' : Math.round(x * 100) + ' %';
const pad = (s, w) => String(s).padEnd(w), lp = (s, w) => String(s).padStart(w);
const REF_T = 4;   // масса единицы груза для «полного трюма» — реголит (data.js RESOURCES), допущение замера

vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/combat.js'), 'utf8').replace(/^const /gm, 'var '), G, { filename: 'js/combat.js' });
const Combat = G.Combat;
const fuelV = k => G.valueOfComps({ [k]: 1 });       // крипта за штуку энергоносителя
const TICK = COL.TICK_MIN ? COL.TICK_MIN * 60 : 600;
// РЕЙС ГРУЗОВОГО (допущения замера): в системе — плечо в полрадиуса системы туда гружёным и обратно пустым; между
// звёздами — выход из системы, скачок, вход, туда гружёным и обратно пустым. На каждом конце — такт стоянки (погрузка,
// покупка). Груз — полный трюм. Расход — топливо по баку (100 штук) на оба плеча, в крипте.
function trip(st, stL, inter, fuelKey) {
  const legs = [[st, false], [stL, true]];
  let sec = 2 * TICK, fuel = 0;
  for (const [x] of legs) {
    if (inter) { const w = G.warpEstimate(x, 'fast'); sec += w.accel + w.brake + G.travelTime(x.accel, G.SYSTEM_RADIUS); fuel += w.fuel; }
    else sec += G.travelTime(x.accel, G.SYSTEM_RADIUS / 2);
  }
  if (!inter) fuel += (G.travelTime(st.accel, G.SYSTEM_RADIUS / 2) * st.accel + G.travelTime(stL.accel, G.SYSTEM_RADIUS / 2) * stL.accel) / (st.dv || Infinity);
  return { sec, fuel, crypto: isFinite(st.dv) ? fuel * 100 * fuelV(fuelKey) : 0 };
}
const rows = [];
for (const d of list) {
  const used = G.designUsedSlots(d), slots = G.designSlots(d);
  const fuelKey = G.designFuel(d);
  const st = G.shipStats(d, fuelKey);
  const tot = Ship.stats(tbl, { design: d.name, cargo: {}, pax: 0 }) && G.shipTotals(tbl, d, 1, null, 1, 1);
  const cap = G.cargoCapacity(d);
  const kFull = G.loadFactor(st.mass || tot.mass, cap * REF_T);
  const stL = Ship.loaded(st, kFull);
  const wE = G.warpEstimate(st, 'fast'), wL = G.warpEstimate(stL, 'fast');
  const eE = G.warpEstimate(st, 'eco', 1), eL = G.warpEstimate(stL, 'eco', 1);
  const lifeT = Math.round(tot.lifeSupport * Ship.foodPerUnit(tbl)) / (COL.FOOD_PER_POP);
  const price = G.valueOfComps(G.shipCost(tbl, d));
  // Межзвёздно генераторный корабль берёт лучшее топливо (FUEL_PRIORITY.deep) — сколько скачков на баке по уровням.
  const jumpsBy = G.FUEL_KEYS.map(k => { const s2 = G.shipStats(d, k), w = G.warpEstimate(s2, 'fast'); return w.free ? Infinity : w.fuel > 0 ? 1 / w.fuel : 0; });
  const deepKey = 'energy3', stD = G.shipStats(d, deepKey), stDL = Ship.loaded(stD, kFull);
  const sys = trip(st, stL, false, fuelKey), far = trip(stD, stDL, true, deepKey);
  const P = Combat.profile(tbl, d, 1);
  rows.push({ d, used, slots, st, tot, cap, kFull, wE, wL, eE, eL, lifeT, price, fuelKey, jumpsBy, sys, far, P,
    dps0: Combat.dpsAt(P, 0), dpsFar: Combat.dpsAt(P, P.maxRange * 0.8) });
}

const isMil = r => G.shipKind(r.d) === 'mil' || ((r.tot.count.gun_kinetic || 0) + (r.tot.count.gun_missile || 0) + (r.tot.count.gun_energy || 0)) >= 4 && !r.cap;
const jt = r => r.jumpsBy.map(x => !isFinite(x) ? '∞' : x.toFixed(1)).join(' / ');
const au = x => (x / G.AU).toFixed(0) + ' а.е.';
console.log('СБОРКИ КОРАБЛЕЙ — настоящий код игры (модули 1 ур., кроме @2/@3). Полный трюм — реголит, 4 т на единицу.');
console.log('Скачок между звёздами мгновенный: время — разгон до 0,98 c и торможение, ОТ РАССТОЯНИЯ НЕ ЗАВИСИТ.');
console.log('Скачков на баке — по топливу дейтерий / углеводороды / энергоисточник 3 ур. (∞ — двигатели кормит реактор).\n');

console.log('=== ГРУЗОВЫЕ: рейс туда гружёным, обратно пустым, такт стоянки на каждом конце ===');
console.log(pad('сборка', 26) + lp('цена', 11) + lp('трюм', 8) + lp('разгон', 12) + lp('скачок', 18) + lp('скачков', 18)
  + lp('рейс сист.', 11) + lp('ед./сут', 9) + lp('топл./1000', 11) + lp('рейс межзв.', 12) + lp('ед./сут', 9) + lp('топл./1000', 11) + lp('цена/1000·сут', 14) + lp('ЖО', 6));
for (const r of rows.filter(r => r.cap > 0)) {
  const perDay = s => r.cap * 86400 / s;
  const sysDay = perDay(r.sys.sec), farDay = r.jumpsBy[2] >= 2 ? perDay(r.far.sec) : 0;
  console.log(pad(r.d.name, 26) + lp(n(r.price), 11) + lp(n(r.cap), 8)
    + lp((+r.st.accel).toFixed(1) + '/' + (+(r.st.accel * r.kFull)).toFixed(1), 12)
    + lp(t(r.wE.accel + r.wE.brake) + '/' + t(r.wL.accel + r.wL.brake), 18) + lp(jt(r), 18)
    + lp(t(r.sys.sec), 11) + lp(n(sysDay), 9) + lp(n(r.sys.crypto / r.cap * 1000), 11)
    + lp(farDay ? t(r.far.sec) : 'не долетит', 12) + lp(farDay ? n(farDay) : '—', 9) + lp(farDay ? n(r.far.crypto / r.cap * 1000) : '—', 11)
    + lp(n(r.price / Math.max(sysDay, farDay) * 1000), 14) + lp((r.lifeT / COL.DAY_TICKS).toFixed(0) + ' сут', 6));
}
console.log('  топл./1000 — крипта топлива на 1 000 единиц груза за рейс; цена/1000·сут — цена корабля на 1 000 единиц подвоза в сутки');
console.log('  (лучший из двух рейсов) — капитал на единицу пропускной способности: меньше — выгоднее.\n');

console.log('=== БОЕВЫЕ: скорость, дальность, огневая мощь ===');
console.log(pad('сборка', 26) + lp('цена', 11) + lp('разгон', 8) + lp('систему', 9) + lp('скачок', 9) + lp('скачков', 18) + lp('ЖО', 7)
  + lp('прочн.', 8) + lp('урон/с', 8) + lp('урон/с даль', 12) + lp('дальн.', 9) + lp('урон/с на млн', 14) + lp('прочн. на млн', 14));
for (const r of rows.filter(r => r.P.guns.length >= 2)) {
  console.log(pad(r.d.name, 26) + lp(n(r.price), 11) + lp((+r.st.accel).toFixed(1), 8) + lp(t(r.tot.crossSystem), 9)
    + lp(t(r.wE.accel + r.wE.brake), 9) + lp(jt(r), 18) + lp((r.lifeT / COL.DAY_TICKS).toFixed(0) + ' сут', 7)
    + lp(n(r.P.hp), 8) + lp(r.dps0.toFixed(1), 8) + lp(r.dpsFar.toFixed(1), 12) + lp(au(r.P.maxRange), 9)
    + lp((r.dps0 / r.price * 1e6).toFixed(1), 14) + lp(n(r.P.hp / r.price * 1e6), 14));
}
console.log('  урон/с — на нулевой дистанции (выстрел + перезарядка); «даль» — на 0,8 самой дальней дальности (спад по типу орудия).');
