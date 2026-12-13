// МИНИМУМ СТАНЦИИ ТОРГОВЦА (ТЗ §8.38, 2026-12-13): суточный расход вариантов станции НАСТОЯЩИМ кодом —
// Colony.ledger на искусственной колонии-станции (основа + модули, все 1 уровня). Своих чисел нет.
// node tools/station-min.js
const path = require('path'), fs = require('fs'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), GSEED = 2;
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));   // тот же загрузчик, что у прогона
const G = loadGame(), { Colony } = G;
const KITS = {
  'основа': ['station'],
  'основа + ускоритель (без жителей)': ['station', 'accel'],
  'основа + портал (без жителей)': ['station', 'portal'],
  'основа + ускоритель + портал (без жителей)': ['station', 'accel', 'portal'],
  'основа + купол (10 жителей)': ['station', 'dome'],
  'основа + купол, генератор, ферма, производство': ['station', 'dome', 'gen', 'farm', 'prod'],
  'основа + майнинг-ферма (без жителей)': ['station', 'mfarm'],
  'основа + купол + майнинг-ферма': ['station', 'dome', 'mfarm'],
  'основа + ускоритель + майнинг-ферма (без жителей)': ['station', 'accel', 'mfarm'],
};
// майнинг-ферма: крипта за такт — COL.MFARM (тот же расчёт, что в такте колонии). Все цены — в крипте.
const V = k => G.RESOURCE_VALUE[k] || 0, n = Math.round;
for (const name in KITS) {
  const col = Colony.blank(Date.now(), 0, 2000); col.station = { far: true }; col.role = 'supply';
  col.buildings = KITS[name].map((k, i) => ({ kind: k, q: i, r: 0, lvl: 1, missed: 0 }));
  col.pop = KITS[name].includes('dome') ? 10 : 0; col.stock = {}; col.comp = {};
  const L = Colony.ledger(col, null);
  const raw = Object.entries(L.raw).filter(([, r]) => r.out > 0), tot = raw.reduce((a, [, r]) => a + r.out, 0);
  const ue = raw.reduce((a, [k, r]) => a + r.out * V(k), 0);
  const comp = Object.entries(L.comp).map(([k, v]) => k + ' ' + n(v.out));
  const mf = KITS[name].filter(k => k === 'mfarm').length * G.COL.MFARM[1].crypto * G.COL.DAY_TICKS;
  console.log(name.padEnd(48) + ' энергия/такт ' + String(n(L.energy.demand)).padStart(4) + ' · сырья в сутки ' + String(n(tot)).padStart(6)
    + ' (' + n(ue) + ' крипты) · компонентов в сутки: ' + (comp.join(', ') || '—')
    + (mf ? ' · майнинг ' + n(mf) + ' крипты/сут' : ''));
}
