#!/usr/bin/env node
// НАГРУЗКА БОЯ НА СЕРВЕР (План «Сетевая игра: бой в живой системе», шаг 0; слово пользователя 2026-12-30: «нужно будет сделать замер, сколько сервер
// может обрабатывать кораблей в бою в одной системе без лагов»). Настоящий код игры + js/battle-sim.js в node, бой — BattleSim.create (ИИ обеих
// сторон, звенья по 3 корабля из BattleSim.WINGS и звено носителей — с аппаратами), в настоящей системе галактики с полем астероидов и метеорными потоками.
// Мерка «без лагов»: шаг боя FIGHT_DT = 0,05 с игры должен считаться не дольше 0,05 с настоящего времени; с запасом под прочую работу сервера —
// у 95 % шагов не дольше BUDGET мс (по умолчанию 25). Ничего не пишет.
//   node tools/battle-load.js [--wings=1,2,4,8,12,16] [--sec=120] [--budget=25] [--calm]  (--calm — система без потоков)
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame(), tbl = G.__tbl;
for (const f of ['js/streams.js', 'js/scene3d.js', 'js/battle-sim.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var '), G, { filename: f });
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; };
const WINGS = arg('wings', '1,2,4,6,8,12,16').split(',').map(Number), SEC = +arg('sec', 120), BUDGET = +arg('budget', 25), CALM = process.argv.includes('--calm'), DT = 0.05;
// система: с полем астероидов; с наибольшим числом метеорных потоков (худший случай) или без них (--calm)
const gal = G.generateGalaxy(1), cand = [];
for (const s of gal.stars) { const sys = G.generateSystem(s); if (sys.planets.some(p => p.type === 'asteroid' && p.sectors)) cand.push({ star: s, sys, n: (sys.streams || []).length }); if (cand.length > 400) break; }
cand.sort((a, b) => CALM ? a.n - b.n : b.n - a.n); const S = cand[0];
const CARRIERS = ['Носитель Истребителей', 'Носитель Штурмовой', 'Носитель Торпедный'];
const W = G.BattleSim.WINGS.concat(CARRIERS.every(n => G.findDesign(n) && G.findDesign(n).name === n) ? [CARRIERS] : []), wingsN = n => Array.from({ length: n }, (_, i) => W[i % W.length]);
const q = (L, p) => L[Math.min(L.length - 1, Math.floor(L.length * p))];
console.log('Система: ' + S.star.name + ' (#' + S.star.id + '), метеорных потоков ' + S.n + ', поле астероидов — есть. Бой — до ' + SEC + ' с, шаг ' + DT + ' с; мерка: 95 % шагов ≤ ' + BUDGET + ' мс.');
console.log('звеньев | кораблей | аппаратов (пик) | снарядов (пик) | шагов | шаг, мс: среднее / 95 % / макс | доля реального времени | ≤ мерки');
let best = null;
for (const n of WINGS) {
  const B = G.BattleSim.create({ seed: 7, tbl, ai: true, wings: wingsN(n), wingsB: wingsN(n), sys: S.sys, star: S.star });
  const ships = B.ships.filter(s => !s.craft).length, T = []; let craftMax = 0, shotMax = 0;
  for (let i = 0; i < SEC / DT && !B.over; i++) {
    const t0 = process.hrtime.bigint(); G.BattleSim.step(B, DT); T.push(Number(process.hrtime.bigint() - t0) / 1e6);
    if (i % 20 === 0) { craftMax = Math.max(craftMax, B.ships.filter(s => s.craft && G.BattleSim.alive(s)).length); shotMax = Math.max(shotMax, (B.shots || []).length); }
  }
  const sorted = T.slice().sort((a, b) => a - b), avg = T.reduce((a, v) => a + v, 0) / T.length, p95 = q(sorted, 0.95), mx = sorted[sorted.length - 1];
  const okB = p95 <= BUDGET; if (okB) best = { n, ships, p95, avg };
  console.log(String(n).padStart(7) + ' | ' + String(ships).padStart(8) + ' | ' + String(craftMax).padStart(15) + ' | ' + String(shotMax).padStart(14) + ' | ' + String(T.length).padStart(5) +
    ' | ' + avg.toFixed(2).padStart(6) + ' / ' + p95.toFixed(2).padStart(6) + ' / ' + mx.toFixed(1).padStart(6) + ' | ' + (avg / (DT * 1000) * 100).toFixed(1).padStart(5) + ' % | ' + (okB ? 'да' : 'нет') + (B.over ? ' (бой кончился за ' + Math.round(B.t) + ' с)' : ''));
}
if (best) console.log('Наибольший бой в мерке: ' + best.ships + ' кораблей (' + best.n + ' звеньев на сторону), 95 % шагов ' + best.p95.toFixed(1) + ' мс; одно ядро ЦП держит таких боёв одновременно ≈ ' + Math.floor(DT * 1000 / best.avg));
