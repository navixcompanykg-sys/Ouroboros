#!/usr/bin/env node
// БОЕВЫЕ СБОРКИ ДЛЯ БОЕВОЙ КОМНАТЫ — сравнение настоящим кодом игры (План «Боевая комната», слова пользователя 2026-12-26:
// «прежде нужно собрать разные компоновки боевых кораблей»; «смесь, чтоб протестировать разные сборки» — разные классы и уровни).
// Своих чисел нет: цена — shipCost/valueOfComps, разгон и энергия — shipStats/shipTotals, урон в секунду — Combat.profile/dpsAt,
// прочность палуб — partDurability. Щит в бою — предложение Плана (10 / 40 / 90 урона по уровню), здесь только показан. Ничего не пишет.
//   node tools/battleships.js          — сборки BATTLE (черновики), поодиночке и звеньями
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame(), tbl = G.__tbl;
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/combat.js'), 'utf8').replace(/^const /gm, 'var '), G, { filename: 'js/combat.js' });
const Combat = G.Combat;

// Черновики. Формы — формы библиотеки (2, 4 и 6 палуб); цитадель [2,3] — 6 слотов, прочие — 4; модуль 2 ур. — 2 слота, 3 ур. — 4.
// В каждой — трюм под боеприпасы (слово пользователя: «боевым кораблям нужен запас снарядов»).
// ДВА НАЗНАЧЕНИЯ (слово пользователя 2026-12-26: «кораблям тоже нужно летать меж звёзд, так что сразу закладывай это; а есть корабли чисто
// для охраны систем, и там не нужно большого бака, атомной энергии и большого запаса ЖО»): range 'sys' — охрана системы (генератор,
// ЖО только обязательное), 'far' — дальние (реактор: скачки без топлива, ЖО на скачок к соседней звезде).
const BATTLE = G.SHIP_LIBRARY.filter(d => d.battle);   // сборки лежат в библиотеке (ships.js, battle: true)
const NEAR_KPC = 0.3;   // скачок «к соседней звезде» для оценки — допущение замера (ближняя звезда обычно 0,2–0,4 кпк)

const n = x => !isFinite(x) ? '∞' : Math.round(x).toLocaleString('ru');
const f1 = x => !isFinite(x) ? '∞' : x.toFixed(1).replace('.', ',');
const pad = (s, w) => String(s).padEnd(w), lp = (s, w) => String(s).padStart(w);
const au = x => (x / G.AU).toFixed(0);
const SHIELD = [20, 50, 100];  // План: щит держит 20 / 50 / 100 урона лучей по уровню (слово пользователя 2026-12-26)

let bad = 0;
const rows = BATTLE.map(d => {
  const used = G.designUsedSlots(d), slots = G.designSlots(d), placed = G.designPlaced(d);
  if (placed.length !== d.decks.reduce((a, x) => a + x[2].length, 0)) { bad++; console.log('!! ' + d.name + ': не все модули влезли в слоты'); }
  const fuelKey = G.designFuel(d), st = G.shipStats(d, fuelKey), tot = G.shipTotals(tbl, d, 1, null, 1, 1);
  const P = Combat.profile(tbl, d, 1), price = G.valueOfComps(G.shipCost(tbl, d));
  const guns = {}; for (const g of P.guns) { const k = g.key.replace('gun_', '') + '@' + g.tier; guns[k] = (guns[k] || 0) + 1; }
  const shield = placed.filter(p => p.key === 'shield').reduce((a, p) => a + SHIELD[p.tier - 1], 0);
  const decks = d.decks.map(dk => dk[2].reduce((a, x) => a + (G.SHIP_PART[G.modKey(x)] ? G.partDurability(G.modKey(x), G.modTier(x)) : 0), 0));
  const S = { design: d.name, cargo: {}, pax: 0 }, w = G.warpEstimate(st, 'fast', NEAR_KPC);
  const lifeDays = G.Ship.lifeCap(tbl, G.Ship.stats(tbl, S)) / Math.max(1, G.Ship.crew(S) * G.COL.FOOD_PER_POP) / G.COL.DAY_TICKS;
  return { d, used, slots, st, tot, P, price, guns, shield, decks, cap: G.cargoCapacity(d), lifeDays, reach: G.Ship.lifeKpc(tbl, S), jumps: w.free ? Infinity : w.fuel > 0 ? 1 / w.fuel : 0, crew: G.Ship.crew(S),
    dps0: Combat.dpsAt(P, 0), dpsMid: Combat.dpsAt(P, P.maxRange * 0.5), dpsFar: Combat.dpsAt(P, P.maxRange * 0.9) };
});

console.log('БОЕВЫЕ СБОРКИ (черновики) — настоящий код игры. Урон в секунду — выстрел + перезарядка, без промахов, щитов и ПВО.');
console.log('Дальность — а. е.; энергия в бою — спрос всех активных систем против выработки (реактор + сжигание топлива), в секунду.\n');
console.log(pad('сборка', 16) + lp('палуб', 6) + lp('слоты', 7) + lp('цена', 10) + lp('масса', 8) + lp('разгон', 8) + lp('поворот', 8) + lp('раскр.', 7)
  + lp('прочн.', 7) + lp('щит', 5) + lp('урон/с 0', 9) + lp('½ дальн.', 9) + lp('0,9', 6) + lp('дальн.', 7)
  + lp('энерг. бой', 11) + lp('выраб.', 8) + lp('трюм', 7) + lp('назнач.', 9) + lp('ЖО', 9) + lp('кпк', 6) + lp('скач.', 6) + '  орудия');
console.log('  поворот — предел, рад/с (от разгона); раскр. — секунды раскрутки и гашения вращения (от массы)');
console.log('  ЖО — сутки на экипаж; кпк — длина скачка, на которую хватает ЖО; скач. — скачков на 0,3 кпк на баке «Быстро» (∞ — реактор)');
for (const r of rows) {
  console.log(pad(r.d.name, 16) + lp(r.d.decks.length, 6) + lp(r.used + '/' + r.slots, 7) + lp(n(r.price), 10) + lp(n(r.tot.mass), 8)
    + lp(f1(r.st.accel), 8) + lp(G.turnRateOf(r.st.accel).toFixed(2), 8) + lp(G.turnSpinOf(r.tot.mass).toFixed(2), 7) + lp(n(r.P.hp), 7) + lp(r.shield || '—', 5)
    + lp(f1(r.dps0), 9) + lp(f1(r.dpsMid), 9) + lp(f1(r.dpsFar), 6) + lp(au(r.P.maxRange), 7)
    + lp(n(r.tot.energyCombat), 11) + lp(n(r.tot.energySupply), 8) + lp(n(r.cap), 7)
    + lp(r.d.range === 'far' ? 'дальний' : 'система', 9) + lp(f1(r.lifeDays) + ' сут', 9) + lp(r.reach.toFixed(2), 6) + lp(r.jumps === Infinity ? '∞' : f1(r.jumps), 6)
    + '  ' + Object.entries(r.guns).map(([k, v]) => v + '×' + k).join(' '));
}
console.log('\nПрочность палуб (по порядку палуб сборки): ');
for (const r of rows) console.log('  ' + pad(r.d.name, 16) + r.decks.join(' / ') + '   задача: ' + r.d.task);

// Звено — 3 корабля; флот — 4 звена. Предложенный зеркальный флот: по звену каждого вида и одно смешанное.
const by = Object.fromEntries(rows.map(r => [r.d.name, r]));
const K = 'Штурмовик Охраны', M = 'Ракетный Сторож', L = 'Лучевой Рейдер', S = 'Щитоносец Дальний';
const I = 'Истребитель Юркий', P2 = 'Перехватчик Юркий', LF = 'Лучевой Рейдер Скоростной', SF = 'Щитоносец Скоростной';
const WINGS = [[I, I, P2], [K, M, M], [S, L, L], [SF, LF, M]];
console.log('\nЗВЕНЬЯ (предложение для зеркального флота 12 кораблей):');
let tot = { price: 0, hp: 0, dps: 0, sh: 0 };
for (const w of WINGS) {
  const R = w.map(x => by[x]), price = R.reduce((a, r) => a + r.price, 0), hp = R.reduce((a, r) => a + r.P.hp, 0), dps = R.reduce((a, r) => a + r.dpsMid, 0), sh = R.reduce((a, r) => a + r.shield, 0);
  const slow = Math.min(...R.map(r => r.st.accel));
  tot.price += price; tot.hp += hp; tot.dps += dps; tot.sh += sh;
  console.log('  ' + pad(w.join(' + '), 46) + ' цена ' + lp(n(price), 9) + ' · прочн. ' + lp(n(hp), 5) + ' · щит ' + lp(sh, 4) + ' · урон/с (½) ' + lp(f1(dps), 6) + ' · разгон звена ' + f1(slow));
}
console.log('  ФЛОТ: цена ' + n(tot.price) + ' · прочн. ' + n(tot.hp) + ' · щит ' + tot.sh + ' · урон/с (½ дальности) ' + f1(tot.dps)
  + ' → флот противника (столько же прочности и щита) гибнет за ' + f1((tot.hp + tot.sh) / tot.dps) + ' с огня всех орудий без промахов');
process.exit(bad ? 1 : 0);
