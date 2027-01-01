#!/usr/bin/env node
// ДАНЖИ — ОКУПАЕМОСТЬ МЁРТВЫХ СТАНЦИЙ (слово пользователя 2027-01-01: «разные уровни данжей, от которого зависит класс и количество кораблей охраны и
// количество награды; прикинь так, чтоб данж окупался хотя бы по цене боеприпасов»). Настоящее боевое ядро (js/battle-sim.js): нападающие — гарнизон ×2 (правило
// штурма колоний: перевес больше чем вдвое) против гарнизона уровня (DUNGEON в gen.js), --seeds боёв; цена боя — потраченные «Оружие» и энергоблоки по compValue плюс откуп охраняемых палуб
// (RUIN_AMMO × охраняемых палуб по средней станции уровня); награда — компоненты уцелевших модулей и склада (ruinSurface) по compValue, плюс трофей.
// node tools/dungeon.js [--seeds=6] [--sec=240]
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame(), tbl = G.__tbl;
for (const f of ['js/streams.js', 'js/scene3d.js', 'js/battle-sim.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var '), G, { filename: f });
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; };
const SEEDS = +arg('seeds', 6), SEC = +arg('sec', 240), DT = 0.05;
const gal = G.generateGalaxy(1), ruins = gal.pois.filter(p => p.poi === 'ruin');
// система боя — спокойная (без потоков): бой у мёртвой станции, полей мало
const S = { star: ruins[0], sys: G.generateSystem(ruins[0]) };
const val = k => { const m = /^([a-z]+)(\d)$/.exec(k); return m ? G.compValue(m[1], +m[2]) : (G.RESOURCE_VALUE[k] || 0); };
const n0 = v => Math.round(v).toLocaleString('ru');
console.log('уровень | гарнизон | нападающий | побед | время, с | боезапас, крипты | откуп палуб | награда станции (ср.) | трофей | награда ÷ цена');
for (let L = 1; L <= G.DUNGEON.levels.length; L++) {
  const D = G.DUNGEON.levels[L - 1];
  let win = 0, cost = 0, t = 0;
  for (let sd = 1; sd <= SEEDS; sd++) {
    const B = G.BattleSim.create({ seed: sd * 13 + L, tbl, ai: true, wings: [D.guard.concat(D.guard)], wingsB: [D.guard], sys: S.sys, star: S.star });
    const a0 = B.ships.filter(s => s.side === 0).map(s => Object.assign({}, s.ammo));
    for (let i = 0; i < SEC / DT && !B.over; i++) G.BattleSim.step(B, DT);
    const A = B.ships.filter(s => s.side === 0), alive = k => B.ships.some(s => s.side === k && !s.craft && G.BattleSim.alive(s));
    if (alive(0) && !alive(1)) win++;
    A.forEach((s, i) => { for (const k in a0[i] || {}) cost += Math.max(0, (a0[i][k] || 0) - (s.ammo[k] || 0)) * val(k); });
    t += B.t;
  }
  // средняя станция уровня: награда палуб и склада, охраняемые палубы
  let rew = 0, guards = 0, n = 0;
  for (const r of ruins.filter(p => G.ruinLevel(p) === L).slice(0, 40)) {
    const sys = G.generateSystem(r), Sf = G.generateSurface(sys.ruin, r); n++;
    for (const h of Sf.hexes) { for (const k in h.res) rew += h.res[k] * val(k); if (h.guard) guards++; }
  }
  rew /= Math.max(1, n); guards /= Math.max(1, n);
  const bribe = guards * G.RUIN_AMMO * val('weapon1'), total = cost / SEEDS + bribe, trophy = G.DUNGEON.levels[L - 1].reward;
  console.log(`${L} | ${D.guard.join(', ')} | те же ×2 | ${win}/${SEEDS} | ${(t / SEEDS).toFixed(0)} | ${n0(cost / SEEDS)} | ${n0(bribe)} (${guards.toFixed(1)} пал.) | ${n0(rew)} (станций ${n}) | ${n0(trophy)} | ${(rew / total).toFixed(2)} / с трофеем ${((rew + trophy) / total).toFixed(2)}`);
}
