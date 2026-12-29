#!/usr/bin/env node
// ОТПЕЧАТОК БОЯ (проверка ускорений боевого ядра без смены исхода, 2026-12-30): тот же бой, что tools/battle-load.js (зерно 7, звенья BattleSim.WINGS и
// носители, система с потоками и полем), — md5 итога (время, положения, урон палуб, боезапас каждого корабля, снаряды, журнал). Ускорение верно, если
// отпечаток до и после совпал. node tools/battle-fp.js [--wings=4,8] [--sec=40]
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

const crypto = require('crypto');
for (const n of WINGS) { const B = G.BattleSim.create({ seed: 7, tbl, ai: true, wings: wingsN(n), wingsB: wingsN(n), sys: S.sys, star: S.star });
  const t0 = Date.now(); for (let i = 0; i < SEC / DT && !B.over; i++) G.BattleSim.step(B, DT);
  const h = crypto.createHash('md5').update(JSON.stringify([B.t, B.ships.map(s => [s.x, s.y, s.h, s.decks.map(d => d.dmg), s.ammo]), B.shots.length, B.log.length])).digest('hex');
  console.log('звеньев ' + n + ': отпечаток ' + h + ', ' + (Date.now() - t0) + ' мс'); }