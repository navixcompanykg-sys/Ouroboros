#!/usr/bin/env node
// ДУЭЛИ ДЛЯ ПРОВЕРКИ ПРАВИЛ (слово пользователя 2026-12-27: «проверь, что 2–3 лучевых корабля пробьют 1 кинетический с щитами, 1 к 3, или 3 орудия лучевых
// пробьют 1 щит, а 1 не пробьёт, если энергии на зарядку хватает… что щиты пробиваемы и что один луч не пробьёт щит, и что лучевой корабль, зашедший на
// щитовой с тыла, победит его, если не допустит, чтоб тот мог развернуть на себя орудия за счёт кругового вращения»). Настоящее ядро боя (BattleSim) в
// одном процессе. Опыт «щит»: стрелок с N лучами 2 ур. на носу (форма Крейсер 1, реактор 3, аккумуляторы) против ТКщ без огня (его орудия выключены),
// оба стоят носом друг к другу, ИИ выключен, 20 с; итог — урон в палубы цели и погашенное щитами.
//   node tools/battle-duel.js
const fs = require('fs'), path = require('path'), vm = require('vm'); const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8'); eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame(), tbl = G.__tbl;
for (const f of ['js/streams.js', 'js/scene3d.js', 'js/battle-sim.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var '), G, { filename: f });
const bt = fs.readFileSync(path.join(__dirname, 'battle.js'), 'utf8'), td = bt.slice(bt.indexOf('const TEST_DESIGNS'), bt.indexOf('// --laserK'));
vm.runInContext(td.replace('const TEST_DESIGNS', 'var TEST_DESIGNS') + ';for (const d of TEST_DESIGNS) if (!SHIP_LIBRARY.some(x => x.name === d.name)) SHIP_LIBRARY.push(d);', G);
const S = G.BattleSim;
const shooter = n => ({ name: 'Дуэль Л' + n, kind: 'military', battle: true, test: true, decks: [
  [2, 2, ['reactor_atomic@3']], [3, 3, ['engine', 'engine', 'engine', 'engine']], [1, 3, ['battery', 'battery', 'battery', 'battery']],
  [2, 3, ['life_support', 'radar', 'battery', 'battery', 'battery', 'battery']],
  [2, 5, Array(Math.min(2, n)).fill('gun_energy@2').concat(n < 2 ? ['armor', 'armor'] : [])],
  [2, 4, Array(Math.max(0, n - 2)).fill('gun_energy@2').concat(n < 3 ? ['armor', 'armor'] : n < 4 ? ['armor', 'armor'] : [])]] });
for (let n = 1; n <= 4; n++) G.SHIP_LIBRARY.push(shooter(n));
const hp = s => s.decks.reduce((a, d) => a + Math.max(0, d.dur - d.dmg), 0);
function shieldTest(n, dist) {
  const B = S.create({ seed: 1, gseed: 1, tbl, ai: false, wings: [['Дуэль Л' + n]], wingsB: [['ТКщ']], sep: dist });
  B.noHazards = true;
  const A = B.ships.find(s => s.side === 0), T = B.ships.find(s => s.side === 1);
  for (const g of T.guns) g.dead = true;                                       // цель не стреляет
  const ax = T.x - A.x, ay = T.y - A.y; A.heading = Math.atan2(ay, ax); T.heading = Math.atan2(-ay, -ax);
  const h0 = hp(T), cap0 = T.shields.reduce((a, h) => a + h.cap, 0); let firstT = null;
  for (let t = 0; t < 20; t += 0.05) { A.vx = A.vy = T.vx = T.vy = 0; S.step(B, 0.05); if (firstT == null && hp(T) < h0) firstT = B.t; if (!S.alive(T)) break; }
  const sh = T.stats.shieldBlocked || T.stats.dmgShieldTaken || 0;
  return { n, dist, deck: Math.round(h0 - hp(T)), firstT: firstT == null ? '—' : firstT.toFixed(1), shieldCap: cap0, absorbed: Math.round((A.stats.dmgShield || 0)), shots: ((A.stats.w || {}).gun_energy || {}).shots || 0, dead: !S.alive(T) };
}
console.log('ОПЫТ «ЩИТ»: N лучей 2 ур. на носу против ТКщ без огня, носом друг к другу, 20 с (щит 2 ур. — ' + G.SHIELD_CAP[1] + ', подзаряд за ' + G.SHIELD_CHARGE_T + ' с; импульс луча 2 ур. — ' + G.gunDamage('gun_energy', 2) + ' вблизи, спад квадратичный)');
console.log('  лучей  дистанция  нажатий  в щиты  в палубы  первый урон палубам, с');
for (const dist of [600, 1500, 2300]) for (let n = 1; n <= 4; n++) { const r = shieldTest(n, dist);
  console.log('  ' + String(n).padStart(5) + String(dist).padStart(11) + String(r.shots).padStart(9) + String(r.absorbed).padStart(8) + String(r.deck).padStart(10) + String(r.firstT).padStart(12) + (r.dead ? '  уничтожен' : '')); }
