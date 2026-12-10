// Редкость сырья в галактике (ТЗ §5.2): прогоняет НАСТОЯЩИЙ генератор поверхности (surface.js,
// RES_DIST из data.js) по всем планетам галактики #1 и печатает для каждого из 8 видов сырья:
// сколько планет его имеют, сколько месторождений (гексов с ним) на такой планете, среднее на гексе
// и запас в галактике относительно водорода (водород = 1, решение пользователя).
// Цели пользователя по запасу: вода 0,4, криолёд 0,08, биомасса 0,02.
//
// Запуск: node tools/resource-stats.js        (~5 с)
// Своих чисел у инструмента нет — только счёт по тому, что выдал генератор.
const { load } = require('./lib.js');

const ctx = load();
const t0 = Date.now();
const keys = ctx.RESOURCES.map(r => r.key);
const st = Object.fromEntries(keys.map(k => [k, { planets: 0, dep: 0, sum: 0, max: 0 }]));
let planets = 0, hexes = 0, waste = 0, empty = 0, poor = 0, hsea = 0, ocean = 0, waterPlanets = 0;
for (const star of ctx.generateGalaxy(1).stars) for (const p of ctx.generateSystem(star).planets) {
  planets++;
  const surf = ctx.generateSurface(p, star);
  const per = {};
  for (const h of surf.hexes) {
    hexes++; waste += h.waste;
    if (h.waste >= 100) empty++; else if (h.waste > 60) poor++;
    if (h.type === 'hsea') hsea++;
    for (const k in h.res) {
      const o = st[k];
      per[k] = 1; o.dep++; o.sum += h.res[k]; if (h.res[k] > o.max) o.max = h.res[k];
    }
  }
  for (const k in per) st[k].planets++;
}
const ref = st.hydrogen.sum || 1;
const f = (x, d = 1) => x.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
const pad = (s, n) => String(s).padEnd(n), padl = (s, n) => String(s).padStart(n);
console.log(`СЫРЬЁ НА ГЕКСАХ — галактика #1: ${planets} планет, ${hexes} гексов (${((Date.now() - t0) / 1000).toFixed(1)} с)`);
console.log(pad('сырьё', 13) + padl('планет', 9) + padl('мест./план.', 13) + padl('ср. на гексе', 14) + padl('макс', 6) + padl('к водороду', 12));
for (const r of ctx.RESOURCES) {
  const o = st[r.key];
  console.log(pad(r.name, 13) + padl(f(100 * o.planets / planets) + ' %', 9) +
    padl(f(o.dep / Math.max(1, o.planets)), 13) + padl(f(o.sum / Math.max(1, o.dep)), 14) +
    padl(o.max, 6) + padl(f(o.sum / ref, 3), 12));
}
console.log(`\nпустая порода в среднем ${f(waste / hexes)} на гекс; пустых гексов ${f(100 * empty / hexes)} %, ` +
  `бедных (порода > 60) ${f(100 * poor / hexes)} %; водородных морей ${hsea} гексов`);

// ---------- --write: ТАБЛИЦА РЕДКОСТИ RESOURCE_STATS В js/data.js ----------
// avg — средний запас сырья на ГЕКС галактики (по всем гексам, а не только где оно есть): ею колония
// взвешивает сырьё по редкости (склад кладёт редкое вперёд, выбор гекса). rel — запас к водороду.
// Антиматерии на планетах нет (§5.2) — её редкость та же, что в цене (tools/buildprice.js AM_RARER):
// вдесятеро реже родия. Иначе avg = 0 и деление на ноль.
if (process.argv.includes('--write')) {
  const fs = require('fs'), path = require('path');
  const AM_RARER = 10;
  const avg = {}, rel = {};
  for (const k of keys) { avg[k] = st[k].sum / hexes; rel[k] = st[k].sum / ref; }
  if (!(avg.antimatter > 0)) { avg.antimatter = avg.rhodium / AM_RARER; rel.antimatter = rel.rhodium / AM_RARER; }
  const r4 = x => +x.toPrecision(4);
  const dp = path.join(__dirname, '..', 'js', 'data.js');
  const d0 = fs.readFileSync(dp, 'utf8'); let d = d0.replace(/\r\n/g, '\n');
  const from = d.indexOf('const RESOURCE_STATS = {');
  if (from < 0) throw new Error('RESOURCE_STATS не найден');
  const to = d.indexOf('};', from) + 2;
  const block = 'const RESOURCE_STATS = {\n' +
    keys.map(k => `  ${k}: { avg: ${r4(avg[k])}, rel: ${r4(rel[k])} },`).join('\n') + '\n};';
  d = d.slice(0, from) + block + d.slice(to);
  fs.writeFileSync(dp, d0.includes('\r\n') ? d.replace(/\n/g, '\r\n') : d);
  console.log('\nRESOURCE_STATS в js/data.js обновлён (8 видов сырья, галактика #1).');
}
