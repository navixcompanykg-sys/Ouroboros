// Проверка куполов (ТЗ §5.6) — НАСТОЯЩИМ кодом игры: Colony.step (domeStep, farmFood), Colony.birthEnv,
// условия планет surface.js planetConditions. Своих формул у инструмента нет.
//
// Правила пользователя (2026-12-04): купол за такт ест ОДИН набор — 8 пищи 1 ур. + 3 воды, 3 пищи 2 ур. +
// 2 воды или 1 пищу 3 ур. + 1 воду, сначала лучший; пустой не ест. Часть набора — −1 житель купола за такт,
// ничего — купол вымирает. Сытый купол растёт на 2 × Q − 1 за такт (−1…+1), Q — условия планеты.
//
// 1. Условия по типам планет: доля планет, где сытый купол растёт (Q > 0,5), и средний рост за такт.
// 2. Сценарии на одной планете: 2 купола, 15 жителей, ферма — сырья вдоволь / только вода / ничего /
//    сырья на половину нужды.
//
// Запуск: node tools/popcheck.js [--stars=1500] [--ticks=36]
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const ctx = {
  Math, console, Date, JSON, Object, Array, Number, String, Set, Map, isFinite, isNaN, parseInt, parseFloat, Infinity, NaN,
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, World: { addShip() {}, save() {} },
};
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ['js/core.js', 'js/data.js', 'js/gen.js', 'js/galaxy-gen.js', 'js/hexsphere.js', 'js/surface.js', 'js/ships.js', 'js/components.js',
  'js/parts-preset.js', 'js/colony.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var ').replace(/^let /gm, 'var '), ctx, { filename: f });
const { Colony, COL } = ctx;
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? +a.split('=')[1] : d; };
const STARS = arg('stars', 1500), TICKS = arg('ticks', 36);
const f2 = x => x.toFixed(2).replace('.', ',');

// ---------- 1. условия по типам планет ----------
const byType = {};
let pick = null;
for (const st of ctx.generateGalaxy(1).stars.slice(0, STARS)) for (const p of ctx.generateSystem(st).planets) {
  if (p.type === 'gas') continue;                         // без поверхности
  const surf = ctx.generateSurface(p, st);
  const col = Colony.blank(0, st.id, p.index);
  const k = Colony.birthEnv(col, surf), g = Math.max(-1, Math.min(1, 2 * k.all - 1));
  const o = byType[p.type] || (byType[p.type] = { n: 0, grow: 0, sum: 0, dead: 0 });
  o.n++; o.sum += g; if (g > 0) o.grow++; if (k.all <= 0) o.dead++;
  if (!pick && g > 0.5 && p.type === 'rocky') pick = { st, p, surf };
}
console.log('УСЛОВИЯ ПО ТИПАМ ПЛАНЕТ (' + STARS + ' звёзд): рост сытого купола 2 × Q − 1 за такт');
console.log('тип'.padEnd(10) + 'планет'.padStart(8) + 'растут'.padStart(9) + 'смертельно'.padStart(12) + 'ср. рост'.padStart(10));
for (const t in byType) {
  const o = byType[t];
  console.log(t.padEnd(10) + String(o.n).padStart(8) + (Math.round(100 * o.grow / o.n) + ' %').padStart(9) +
    (Math.round(100 * o.dead / o.n) + ' %').padStart(12) + f2(o.sum / o.n).padStart(10));
}

// ---------- 2. сценарии ----------
if (!pick) { console.log('нет подходящей планеты'); process.exit(0); }
const { st, p, surf } = pick;
const center = surf.hexes.slice().sort((a, b) => (Math.abs(a.q) + Math.abs(a.r)) - (Math.abs(b.q) + Math.abs(b.r)));
function scenario(name, stock) {
  const col = Colony.blank(0, st.id, p.index);
  col.buildings = ['dome', 'dome', 'farm', 'gen'].map((kind, i) => ({ kind, q: center[i].q, r: center[i].r, lvl: 1, missed: 0 }));
  col.pop = 15;
  Object.assign(col.stock, { hydrogen: 30000, silicates: 20000 }, stock);
  col.crypto = 1e6;
  const line = [];
  for (let t = 1; t <= TICKS; t++) {
    Colony.step(col, surf);
    if (t % 6 === 0 || t === 1) {
      // Пища куполов лежит на общем складе компонентов (col.comp): отдельного col.meal больше
      // нет — его убрали как вторую сущность на ту же вещь (js/colony.js §5.6).
      const D = col.domes, C = col.comp || {};
      const M = { 1: C.food1 || 0, 2: C.food2 || 0, 3: C.food3 || 0 };
      line.push('т' + t + ': ' + col.pop + ' жит. (сыто ' + D.fed + ', впроголодь ' + D.part + ', без еды ' + D.starve +
        '; пища ' + Math.round(M[1]) + '/' + Math.round(M[2]) + '/' + Math.round(M[3]) + ', вода ' + Math.round(col.stock.water || 0) + ')');
    }
  }
  console.log('\n' + name + '\n  ' + line.join('\n  '));
}
console.log('\nСЦЕНАРИИ: ' + p.name + ' (' + p.type + '), Q ×' + f2(Colony.domeRates({ buildings: [], pop: 0 }, surf).Q || 0) +
  ', 2 купола по ' + COL.DOME_CAP + ' мест, 15 жителей, ферма 1 ур. (' + COL.FARM_OPS + ' сборок за такт)');
scenario('Сырья вдоволь (реголит, вода, биомасса)', { regolith: 5000, water: 5000, biomass: 5000 });
scenario('Только реголит и вода', { regolith: 5000, water: 5000 });
scenario('Только вода', { water: 5000 });
scenario('Ничего', {});
scenario('Сырья мало (реголит 40, вода 60)', { regolith: 40, water: 60 });
