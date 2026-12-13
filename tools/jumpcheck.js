// ДАЛЬНОСТЬ СКАЧКА И ТЕЛЕПОРТА ПО СБОРКАМ (ТЗ §7.0, 2026-12-13): скачок тратит жизнеобеспечение (1 кпк ≈ 9 суток на
// человека, Ship.jumpTicks), телепорт — энергию K × масса × кпк (Ship.teleportCheck). Ничего не пишет, гоняет код игры.
//   node tools/jumpcheck.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), GSEED = 2;
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame(), tbl = G.__tbl, { Ship } = G;
const perKpc = Ship.jumpTicks(1) / 144;
console.log('1 кпк скачка = ' + perKpc.toFixed(2) + ' сут жизнеобеспечения на человека (' + Math.round(Ship.jumpTicks(1)) + ' тактов)\n');
console.log('сборка                         экипаж  ЖО, сут   скачок туда, кпк   телепорт: ТО / масса → кпк');
for (const d of G.SHIP_LIBRARY) {
  const ship = { id: 1, design: d.name, cargo: {}, pax: 0 };
  let st; try { st = Ship.stats(tbl, ship); } catch (e) { continue; }
  const days = Ship.lifeCap(tbl, st) / 144 / Ship.crew(ship), tc = Ship.teleportCheck(tbl, ship, 1);
  console.log(d.name.padEnd(30) + String(Ship.crew(ship)).padStart(6) + days.toFixed(1).padStart(9) + (days / perKpc).toFixed(2).padStart(19)
    + (tc.has ? '   ' + tc.cap + ' / ' + Math.round(tc.mass) + ' т → ' + tc.maxKpc.toFixed(2) : ''));
}
