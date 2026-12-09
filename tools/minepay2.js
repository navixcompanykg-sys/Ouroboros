// ЦЕНА УЛУЧШЕНИЯ ЗДАНИЙ — ИЗ ОКУПАЕМОСТИ (решение пользователя 2026-12-06: «задать цену улучшений
// в компонентах 1 уровня для 2 уровня шахты и 2 уровня для 3 уровня шахты… так чтоб улучшение было
// рентабельно но не во всех случаях, следуя той же логике что была в старой системе»).
//
// ЛОГИКА СТАРОЙ СИСТЕМЫ, перенесённая на новую экономику: ступень стоит столько, чтобы окупиться за
// PAY_DAYS суток на СРЕДНЕМ гексе. Тогда на богатом гексе улучшать выгодно, на бедном — нет, и
// игрок выбирает, а не улучшает всё подряд.
//
// ЧТО ДАЁТ И ЧТО СТОИТ СТУПЕНЬ ШАХТЫ, за такт:
//   прибавка  = (MINE_LVL[L] − MINE_LVL[L−1]) × ценность гекса в токенах;
//   энергия   = (MINE_H2[L] − MINE_H2[L−1]) × базовая энергия здания, 1 энергия = 1 токен
//               (криптоферма 1 уровня: 100 энергии → 100 токенов, §8.4);
//   содержание= цена ступени за месяц (COL.COMP_UPKEEP_HOURS), размазанная по тактам.
// Окупаемость = цена ступени / (прибавка − энергия − содержание) в сутках.
//
// Ценность гекса — по ценам сырья из редкости (RESOURCE_VALUE, степенная шкала 1:100, §8.15).
//
// Запуск: node tools/minepay2.js [--days=30] [--stars=800]
//         node tools/minepay2.js --write     — записать цены ступеней в data/prices.json
const fs = require('fs');
const path = require('path');
const { ROOT, load } = require('./lib.js');

const ctx = load();
const argv = process.argv.slice(2);
const arg = (n, d) => { const a = argv.find(x => x.startsWith('--' + n + '=')); return a ? +a.split('=')[1] : d; };
const PAY_DAYS = arg('days', 30);          // цель: средний гекс окупает ступень за столько суток
const STARS = arg('stars', 800);
const WRITE = argv.includes('--write');

const PRICES = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/prices.json'), 'utf8'));
const V = ctx.RESOURCE_VALUE;
const COL = { DAY_TICKS: 144, MINE_LVL: { 1: 1, 2: 1.2, 3: 1.3 }, MINE_H2: { 1: 1, 2: 1.5, 3: 2 }, COMP_UPKEEP_HOURS: 720 };
const TICKS_PER_MONTH = COL.COMP_UPKEEP_HOURS * 6;

// Что копает каждая шахта (colony.js COL_MINES) и на какой местности.
const SOLID = ['regolith', 'cryo', 'osmirid', 'rhodium'];
const MINES = {
  mine_s: { sea: false, keys: SOLID, name: 'Шахта наземная' },
  mine_c: { sea: true,  keys: SOLID, name: 'Шахта подводная' },
  mine_b: { sea: false, keys: ['biomass', 'hydrogen', 'water'], name: 'Культиватор наземный' },
  mine_e: { sea: true,  keys: ['water', 'hydrogen', 'biomass'], name: 'Культиватор подводный' },
};
const isSea = h => h.type === 'water' || h.type === 'hsea';

// ---------- 1. Разброс ценности гексов по галактике ----------
const vals = Object.fromEntries(Object.keys(MINES).map(k => [k, []]));
for (const star of ctx.generateGalaxy(1).stars.slice(0, STARS))
  for (const p of ctx.generateSystem(star).planets) {
    if (!ctx.PLANET_TYPES[p.type].landable || ctx.PLANET_TYPES[p.type].lowOrbit) continue;
    for (const h of ctx.generateSurface(p, star).hexes)
      for (const k in MINES) {
        const M = MINES[k];
        if (isSea(h) !== M.sea) continue;
        const v = M.keys.reduce((a, r) => a + (h.res[r] || 0) * (V[r] || 0), 0);
        if (v > 0) vals[k].push(v);
      }
  }
for (const k in vals) vals[k].sort((a, b) => a - b);
const pct = (a, q) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * q))] : 0;

const f = (x, d = 0) => x.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
const pad = (s, n) => String(s).padEnd(n), padl = (s, n) => String(s).padStart(n);

console.log('ЦЕННОСТЬ ГЕКСА ПОД ШАХТОЙ, токенов за такт (' + STARS + ' звёзд галактики #1)');
console.log(pad('шахта', 24) + padl('гексов', 10) + padl('25 %', 9) + padl('медиана', 10) + padl('75 %', 9) + padl('95 %', 9));
for (const k in MINES)
  console.log(pad(MINES[k].name, 24) + padl(f(vals[k].length), 10) + padl(f(pct(vals[k], 0.25)), 9) +
    padl(f(pct(vals[k], 0.5)), 10) + padl(f(pct(vals[k], 0.75)), 9) + padl(f(pct(vals[k], 0.95)), 9));

// ---------- 2. Цена ступени из окупаемости ----------
// Чистая прибавка за такт = dYield × V − dEnergy − цена/TICKS_PER_MONTH.
// Окупаемость PAY_DAYS суток: цена = (dYield × V − dEnergy) × PAY_DAYS × 144 / (1 + PAY_DAYS × 144 / TICKS)
function stepPrice(hexV, lvl, baseEn) {
  const dY = (COL.MINE_LVL[lvl] - COL.MINE_LVL[lvl - 1]) * hexV;
  const dE = (COL.MINE_H2[lvl] - COL.MINE_H2[lvl - 1]) * baseEn;
  const gross = dY - dE;
  if (gross <= 0) return 0;
  const T = PAY_DAYS * COL.DAY_TICKS;
  return gross * T / (1 + T / TICKS_PER_MONTH);
}
// Доля гексов, где ступень окупается за PAY_DAYS при такой цене.
function shareOk(arr, price, lvl, baseEn) {
  let n = 0;
  for (const v of arr) {
    const dY = (COL.MINE_LVL[lvl] - COL.MINE_LVL[lvl - 1]) * v;
    const dE = (COL.MINE_H2[lvl] - COL.MINE_H2[lvl - 1]) * baseEn;
    const net = dY - dE - price / TICKS_PER_MONTH;
    if (net > 0 && price / (net * COL.DAY_TICKS) <= PAY_DAYS) n++;
  }
  return arr.length ? n / arr.length : 0;
}

// Состав ступени — машинное оборудование на каркасе (ДОПУЩЕНИЕ, доли как у очистных).
const MIX = { struct: 6, equip: 4 };
const nice = v => v < 10 ? 10 : v < 100 ? Math.round(v / 10) * 10 : Math.round(v / 100) * 100;
// Стоимость компонента в токенах — из рецепта, как в tools/buildprice.js.
const isRaw = k => ctx.RESOURCES.some(r => r.key === k);
const cv = {};
function valueOf(key, tier) {
  const id = key + tier;
  if (cv[id] != null) return cv[id];
  const mix = ctx.compMix(key, tier), out = ctx.compOut(key, tier);
  let v = 0;
  for (const k in mix) v += mix[k] * (isRaw(k) ? (V[k] || 0) : valueOf(k.slice(0, -1), +k.slice(-1)));
  return (cv[id] = v / out);
}

console.log('\nЦЕНА СТУПЕНИ ИЗ ОКУПАЕМОСТИ ЗА ' + PAY_DAYS + ' СУТОК НА СРЕДНЕМ ГЕКСЕ');
console.log('   ступень 2 уровня — компонентами 1 уровня, 3 уровня — компонентами 2 (решение пользователя)');
console.log(pad('шахта', 24) + padl('ступень', 9) + padl('токенов', 11) + padl('состав', 30) + padl('окупается у', 13));
const out = {};
for (const k in MINES) {
  const baseEn = (PRICES.buildings[k] || {}).en || 10;
  out[k] = {};
  for (const lvl of [2, 3]) {
    const med = pct(vals[k], 0.5);
    const tok = stepPrice(med, lvl, baseEn);
    const tier = lvl - 1;                       // 2 уровень — компоненты 1, 3 уровень — компоненты 2
    const wSum = Object.values(MIX).reduce((a, b) => a + b, 0);
    const comp = {};
    for (const m in MIX) comp[m] = nice(tok * MIX[m] / wSum / valueOf(m, tier));
    const real = Object.keys(comp).reduce((a, m) => a + comp[m] * valueOf(m, tier), 0);
    out[k][lvl] = { tier, comp, tok: real };
    console.log(pad(MINES[k].name, 24) + padl(lvl + ' ур.', 9) + padl(f(real), 11) +
      padl(Object.keys(comp).map(m => m + ' ' + comp[m]).join(', '), 30) +
      padl(f(100 * shareOk(vals[k], real, lvl, baseEn), 0) + ' % гексов', 13));
  }
}

if (WRITE) {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  fs.writeFileSync(path.join(ROOT, 'data/prices.' + stamp + '.bak.json'), JSON.stringify(PRICES, null, 1));
  for (const k in out) {
    const b = PRICES.buildings[k] || (PRICES.buildings[k] = {});
    b.upgrades = {};
    for (const lvl of [2, 3]) b.upgrades[lvl] = { tier: out[k][lvl].tier, comp: out[k][lvl].comp };
    b.maxLvl = 3;
  }
  PRICES.v = 8;
  fs.writeFileSync(path.join(ROOT, 'data/prices.json'), JSON.stringify(PRICES, null, 1));
  console.log('\nЗАПИСАНО в data/prices.json (версия 8), копия прежнего рядом.');
} else {
  console.log('\n(ничего не записано — для записи: node tools/minepay2.js --write)');
}
