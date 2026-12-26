#!/usr/bin/env node
// ЩИТЫ НА СБОРКИ БИБЛИОТЕКИ (слова пользователя 2026-12-26: «проверь все конфигурации кораблей и тем, где есть куда ставить и запас энергии,
// поставь щиты»; на вопрос «что отдавать под щит» — «решать по типу, жертвуя тем, что менее критично для типа»). Разбор настоящим кодом игры:
//  • энергия — щит 1 ур. держится, если выработки хватает на него сверх пассивных систем хотя бы без тяги (shieldPower: на тяге — только если
//    хватает и сверх двигателей);
//  • место — свободный слот, иначе модуль, наименее важный для назначения сборки (SACRIFICE по kind; последний модуль своего вида не трогаем);
//  • где — палуба, чей щит закроет больше ещё не прикрытых секторов, нос — первым; щитов — до SHIELDS_MAX (больше палуб — больше щитов).
// Сборки экономики (роли колоний, стартовые, торговцев) не трогаем: их цена и трюм двигают прогоны мира.
// Ничего не пишет: печатает таблицу «до → после» и строку SHIELD_SWAP для ships.js.
//   node tools/shieldfit.js [--all]
const fs = require('fs'), path = require('path'), vm = require('vm'); const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame(), tbl = G.__tbl;
const ECON = new Set([G.START_DESIGN, G.SUPPLY_DESIGN, G.TRADER_DESIGN, G.TRADER_DESIGN2, G.PLAYER_START_DESIGN].concat(G.ROLE_DESIGNS));
const all = process.argv.includes('--all');
const SH = G.PART_ENERGY_VALUE.shield[0];
// что отдавать под щит — по назначению (первое в списке — наименее важное)
const SACRIFICE = {
  transport: ['cargo', 'miner'],
  mining: ['cargo', 'miner'],
  military: ['cargo', 'miner', 'colonist', 'GUN'],
  colonial: ['cargo', 'miner'],
};
const SHIELDS_MAX = decks => decks >= 12 ? 3 : decks >= 6 ? 2 : 1;
const slotsOf = (r, c) => G.deckSector(r, c) === G.CITADEL_SECTOR ? G.CITADEL_SLOTS : G.DECK_SLOTS;
const used = mods => mods.reduce((a, m) => a + G.partSlotSize(G.modTier(m), G.modKey(m)), 0);
const NAMES = { cargo: 'трюм', miner: 'шахтёр', colonist: 'колониальный', gun_kinetic: 'кинетика', gun_energy: 'лучевое', gun_missile: 'ракеты' };
const swap = {}, rows = [];
for (const L of G.SHIP_LIBRARY) {
  if (!L.decks || !L.decks.some(d => (d[2] || []).length)) continue;          // голые формы — не оснащены
  if (ECON.has(L.name) && !all) { rows.push([L.name, '—', 'экономика — не трогаю']); continue; }
  const D = JSON.parse(JSON.stringify(L)), kind = L.kind || 'transport', order = SACRIFICE[kind] || SACRIFICE.transport;
  const tot = () => G.shipTotals(tbl, D, 1, null, 1, 1);
  const cov = new Set(G.shieldMounts(D).flatMap(h => h.cover)), had = G.shieldMounts(D).length, ch = [];
  const t0 = tot(), cap0 = G.cargoCapacity(D);
  let spare = t0.energySupply - t0.energyPassive - had * SH;
  const countOf = k => D.decks.reduce((a, d) => a + d[2].filter(m => G.modId(m) === k).length, 0);
  const guns = () => ['gun_kinetic', 'gun_energy', 'gun_missile'].map(k => [k, countOf(k)]).sort((a, b) => b[1] - a[1]);
  for (let n = had; n < SHIELDS_MAX(D.decks.length); n++) {
    if (spare < SH || cov.size >= 6) break;
    let best = null;
    for (const dk of D.decks) {
      const [r, c, mods] = dk, sec = G.deckSector(r, c), own = sec === G.CITADEL_SECTOR ? 0 : sec, ring = G.shieldRing(own), gain = ring.filter(x => !cov.has(x)).length;
      if (!gain) continue;
      let take = null, pri = -1;
      if (slotsOf(r, c) - used(mods) >= 1) { take = null; pri = 99; }               // свободный слот — лучше всего
      else order.forEach((k, i) => { if (pri >= 0) return;
        const key = k === 'GUN' ? (guns()[0][1] >= 2 ? guns()[0][0] : null) : k; if (!key) return;
        const j = mods.findIndex(m => G.modId(m) === key && G.modTier(m) === 1); if (j < 0 || countOf(key) < 2) return;
        take = j; pri = order.length - i; });
      if (pri < 0) continue;
      const score = gain * 100 + (ring.includes(0) ? 50 : 0) + pri;
      if (!best || score > best.score) best = { dk, ring, take, score };
    }
    if (!best) break;
    const was = best.take == null ? null : best.dk[2][best.take];
    if (best.take == null) best.dk[2].push('shield'); else best.dk[2][best.take] = 'shield';
    ch.push([best.dk[0], best.dk[1], was]); best.ring.forEach(x => cov.add(x)); spare -= SH;
  }
  const t = tot(), nSh = had + ch.length, thr = Math.round(t.energySupply - t.energyPassive - t.energyDrive - nSh * SH);
  const what = ch.map(([r, c, w]) => `${r}:${c} ${w ? '− ' + (NAMES[G.modId(w)] || G.modId(w)) : 'своб. слот'}`).join(', ');
  rows.push([L.name, kind, (had ? 'было ' + had + '; ' : '') + (ch.length ? '+ щит: ' + what : 'не встаёт') +
    ` · прикрыто ${cov.size}/6 · трюм ${cap0}${G.cargoCapacity(D) !== cap0 ? ' → ' + G.cargoCapacity(D) : ''} · разгон ${t0.accel.toFixed(1)}${Math.abs(t.accel - t0.accel) > 0.05 ? ' → ' + t.accel.toFixed(1) : ''}` +
    (nSh ? (thr >= 0 ? ' · щиты и на тяге' : ' · щиты только без тяги') : '')]);
  if (ch.length) swap[L.name] = ch;
}
for (const [n, k, s] of rows) console.log(n.padEnd(28), k.padEnd(10), s);
console.log('\nSHIELD_SWAP = ' + JSON.stringify(swap));
