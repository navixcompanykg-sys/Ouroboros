#!/usr/bin/env node
// ПЕРЕБОР ЛУЧШИХ СОСТАВОВ ФЛОТА (слово пользователя 2026-12-27: «сделай перебор лучших комбинаций кораблей и попутно как раз соберёшь статистику
// орудий и сборок»; «для каждого класса кораблей отдельно»; «для каждого класса дальности так же отдельно, потому что дальность тоже требует занятых
// модулей: мощные, но не дальние корабли — это охрана, а дальние — экспедиционные, средней дальности — без префикса»). Перебор — по ЯЧЕЙКАМ «класс корабля ×
// класс дальности»: дальность — скачок на жизнеобеспечении (`Ship.lifeCap`): до 0,15 кпк — охрана, до 0,27 — средняя, дальше — экспедиционные. Флот —
// 12 кораблей, 4 звена по 3 одной сборки; сборки — боевые библиотеки и опытные (battle, «Опыт …», носители) этой ячейки. Отбор эволюцией:
// поколение — --pop флотов; каждый бьётся с эталонами ячейки (чистые виды, какие в ней есть, и смесь всех видов) и с --rivals соседями по поколению; счёт боя —
// победа 1 / предел времени 0,5 / поражение 0 плюс (остаток прочности своих − чужих) ÷ 2; лучшие --elite переходят дальше, остальные — потомки (замена
// звена, смесь двух флотов). Сыгранный бой (составы + зерно) не переигрывается. Попутно — статистика по всем боям: сборки (выжил, урон нанесённый и
// полученный, убийства, цена, урон на 1 000 крипты) и орудия (вид × уровень: выстрелы, попадания, урон по палубам, щитам, аппаратам, сбито ракет).
// Бои — настоящим ядром (js/battle-sim.js) в --jobs процессах. Итог — docs/Замеры/<дата>-бой-перебор.txt.
//   node tools/battle-mix.js [--gens=6] [--pop=16] [--elite=6] [--rivals=2] [--seed=1] [--sec=400] [--jobs=6]
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const ROOT = path.join(__dirname, '..'), GSEED = 2;
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; };
function loadAll() {
  const src = fs.readFileSync(path.join(ROOT, 'tools/colony.js'), 'utf8');
  eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')).replace('function loadGame()', 'var loadGame = function()'));
  const G = loadGame();
  for (const f of ['js/streams.js', 'js/scene3d.js', 'js/battle-sim.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var '), G, { filename: f });
  return G;
}

// ---------- процесс-боец: бой по заданию, в ответ — итог и статистика кораблей ----------
if (process.argv.includes('--worker')) {
  const G = loadAll();
  process.on('message', job => {
    let out;
    try {
      const B = G.BattleSim.create({ seed: job.seed, gseed: 1, tbl: G.__tbl, ai: true, wings: job.a, wingsB: job.b });
      for (let i = 0; i < job.sec * 20 && !B.over; i++) G.BattleSim.step(B, 0.05);
      const hp = k => { const L = B.ships.filter(s => s.side === k && !s.craft); return L.reduce((a, s) => a + (G.BattleSim.alive(s) ? s.decks.reduce((x, d) => x + Math.max(0, d.dur - d.dmg), 0) : 0), 0) / Math.max(1, L.reduce((a, s) => a + s.decks.reduce((x, d) => x + d.dur, 0), 0)); };
      const ships = B.ships.map(s => ({ side: s.side, craft: s.craft ? s.craft.type : 0, parent: s.craft ? (B.ships.find(p => p.id === s.craft.parent) || {}).design : null, design: s.design,
        alive: G.BattleSim.alive(s), dealt: (s.stats.dmgDecks || 0) + (s.stats.dmgShield || 0), toCraft: s.stats.dmgToCraft || 0, taken: s.stats.dmgTaken || 0,
        kills: (s.stats.killsShip || 0), killsCraft: s.stats.killsCraft || 0, shot: s.stats.missilesShot || 0, w: s.stats.w || {} }));
      out = { id: job.id, winner: B.over ? B.winner : null, t: B.t, hpA: hp(0), hpB: hp(1), ships };
    } catch (e) { out = { id: job.id, err: String(e && e.stack || e).slice(0, 400) }; }
    process.send(out);
  });
  return;
}

// ---------- главный процесс ----------
const G = loadAll();
const GENS = +arg('gens', 6), POP = +arg('pop', 16), ELITE = +arg('elite', 6), RIVALS = +arg('rivals', 2), SEED = +arg('seed', 1), SEC = +arg('sec', 400), JOBS = +arg('jobs', 6);
// ячейки: класс × дальность; вид сборки — каких орудий больше по слотам (ангар — носитель), иначе «смешанный»
const KPC_DAY = G.Ship.jumpTicks(1) / 144;
const jumpOf = d => { try { G.findDesign(d.name); const sh = { id: 1, design: d.name, cargo: {}, pax: 0 }; return G.Ship.lifeCap(G.__tbl, G.Ship.stats(G.__tbl, sh)) / 144 / G.Ship.crew(sh) / KPC_DAY; } catch (e) { return 0; } };
const rangeName = k => k < 0.15 ? 'охрана' : k < 0.27 ? 'средняя дальность' : 'экспедиционные';
const KIND = { gun_kinetic: 'кинетика', gun_energy: 'лучи', gun_missile: 'ракеты', hangar: 'носители' };
function kindOf(d) { const c = {}; for (const p of G.designPlaced(d)) if (KIND[p.key]) c[p.key] = (c[p.key] || 0) + p.size; const t = Object.values(c).reduce((a, b) => a + b, 0);
  const [k, v] = Object.entries(c).sort((a, b) => b[1] - a[1])[0] || []; return !t ? null : v / t >= 0.6 ? KIND[k] : 'смешанные'; }
const CELLS = {};
for (const d of G.SHIP_LIBRARY.filter(d => d.battle || /^Опыт /.test(d.name) || /Носитель/.test(d.name))) { const kind = kindOf(d); if (!kind) continue;
  const cell = G.shipClass(d.decks.length).name.split(' ')[0] + ' · ' + rangeName(jumpOf(d)); (CELLS[cell] = CELLS[cell] || []).push({ name: d.name, kind }); }
function refsOf(pool) {   // эталоны ячейки: чистые виды (сборка вида ×12) и смесь (по звену каждого вида)
  const R = {}, by = {}; for (const x of pool) (by[x.kind] = by[x.kind] || []).push(x.name);
  for (const k of ['кинетика', 'лучи', 'ракеты', 'носители']) if (by[k]) { const L = by[k]; R['эталон: ' + k] = [0, 1, 2, 3].map(i => [L[i % L.length], L[(i + 1) % L.length], L[(i + 2) % L.length]]); }
  const kinds = Object.keys(by); if (kinds.length > 1) R['эталон: смесь'] = [0, 1, 2, 3].map(i => { const L = by[kinds[i % kinds.length]]; return [L[0], L[0], L[0]]; });
  return R; }
let REF = {}, POOL = [];
const refWings = w => w.length === 4 ? w : [w[0], w[0], w[0], w[0]];
const rnd = G.mulberry32((G.hashSeed(SEED) >>> 0) || 1), pick = a => a[Math.floor(rnd() * a.length)];
const fleetW = f => f.map(n => [n, n, n]);   // флот — 4 сборки (звено по 3 одной)
const keyOf = f => f.slice().sort().join(' + ');
const priceOf = n => { const d = G.findDesign(n); return d ? G.valueOfComps(G.shipCost(null, d)) : 0; };
const fleetPrice = f => f.reduce((a, n) => a + 3 * priceOf(n), 0);

// бойцы
const workers = [], queue = [], waiting = new Map(); let nextId = 1;
for (let i = 0; i < JOBS; i++) { const w = cp.fork(__filename, ['--worker'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }); w.busy = false;
  w.on('message', r => { w.busy = false; const cb = waiting.get(r.id); waiting.delete(r.id); cb(r); pump(); }); workers.push(w); }
function pump() { for (const w of workers) { if (w.busy || !queue.length) continue; const j = queue.shift(); w.busy = true; w.send(j); } }
const run = (a, b, seed) => new Promise(res => { const id = nextId++; waiting.set(id, res); queue.push({ id, a, b, seed, sec: SEC }); pump(); });

// статистика: по ячейке (сбрасывается) и общая по орудиям
let byDesign = {}, byGun = {}, byCraft = {}; const gunAll = {}; let battles = 0, errors = 0, cellBattles = 0;
function collect(r) {
  battles++; cellBattles++;
  for (const s of r.ships) {
    if (s.craft) { const C = byCraft[s.craft] = byCraft[s.craft] || { n: 0, lost: 0, dealt: 0, toCraft: 0, shot: 0 }; C.n++; if (!s.alive) C.lost++; C.dealt += s.dealt; C.toCraft += s.toCraft; C.shot += s.shot; }
    else { const D = byDesign[s.design] = byDesign[s.design] || { n: 0, alive: 0, dealt: 0, toCraft: 0, taken: 0, kills: 0, killsCraft: 0, shot: 0 };
      D.n++; if (s.alive) D.alive++; D.dealt += s.dealt; D.toCraft += s.toCraft; D.taken += s.taken; D.kills += s.kills; D.killsCraft += s.killsCraft; D.shot += s.shot; }
    const d = !s.craft && G.findDesign(s.design);
    for (const k in s.w) { const w = s.w[k], tier = s.craft ? G.CRAFT_KIND[s.craft].gt : ((d ? (G.gunMounts(d).find(g => g.key === k) || {}).tier : 0) || '?');
      const gk = (s.craft ? 'аппарат ' + G.CRAFT_KIND[s.craft].name + ': ' : '') + k + ' ' + tier;
      for (const T of [byGun, gunAll]) { const W = T[gk] = T[gk] || {}; for (const f of ['shots', 'shells', 'pulses', 'hits', 'flakHits', 'dmg', 'dmgSh', 'dmgCraft', 'aaKill', 'aaKillFlak', 'miss', 'burstCut', 'ff', 'arcWait']) W[f] = (W[f] || 0) + (w[f] || 0); } }
  }
}
const scoreOf = r => r.err ? 0 : (r.winner === 0 ? 1 : r.winner === 1 ? 0 : 0.5) + (r.hpA - r.hpB) / 2;   // счёт флота A
const played = new Map();
async function duel(fa, fb, seed) {
  const k = keyOf(fa) + ' | ' + (fb.ref ? JSON.stringify(fb.ref) : keyOf(fb)) + ' | ' + seed; if (played.has(k)) return played.get(k);
  const p = run(fleetW(fa), fb.ref ? refWings(fb.ref) : fleetW(fb), seed).then(r => { if (r.err) { errors++; console.error(r.err); } else collect(r); return scoreOf(r); });
  played.set(k, p); return p;
}
const f = (v, n = 0) => (+v).toLocaleString('ru-RU', { maximumFractionDigits: n }), pad = (s, n) => String(s).padEnd(n), lp = (s, n) => String(s).padStart(n);
const gunHead = 'нажатий · снарядов / импульсов · попаданий (прямых + подрывом) · урон в палубы · в щиты · по аппаратам · сбито ракет · промахов · очередей оборвано · ждали сектор, с';
const gunRow = (k, W) => '   ' + pad(k, 34) + lp(f(W.shots), 8) + lp(f(W.shells || W.pulses || 0), 9) + lp(f(W.hits) + ' + ' + f(W.flakHits || 0), 14) + lp(f(W.dmg), 9) + lp(f(W.dmgSh), 9) + lp(f(W.dmgCraft), 9) + lp(f((W.aaKill || 0) + (W.aaKillFlak || 0)), 7) + lp(f(W.miss), 8) + lp(f(W.burstCut), 7) + lp(f(W.arcWait), 9);

(async () => {
  const t0 = Date.now(), L = [];
  L.push('ПЕРЕБОР СОСТАВОВ ФЛОТА ПО КЛАССУ КОРАБЛЯ И КЛАССУ ДАЛЬНОСТИ. ' + new Date().toISOString().slice(0, 10) + '. node tools/battle-mix.js --gens=' + GENS + ' --pop=' + POP + ' --elite=' + ELITE + ' --rivals=' + RIVALS + ' --seed=' + SEED + ' --sec=' + SEC);
  L.push('Флот — 4 звена по 3 одной сборки (12 кораблей). Счёт боя — победа 1 / предел 0,5 / поражение 0 + (остаток прочности своих − чужих) ÷ 2; счёт флота — среднее по эталонам ячейки и соперникам.');
  L.push('Дальность — скачок на жизнеобеспечении: охрана < 0,15 кпк, средняя < 0,27, экспедиционные — дальше. Вид сборки — каких орудий больше по слотам (≥ 60 %), иначе смешанные.');
  L.push('', 'ЯЧЕЙКИ (сборок по видам):');
  const cells = Object.keys(CELLS).sort();
  for (const c of cells) { const by = {}; for (const x of CELLS[c]) by[x.kind] = (by[x.kind] || 0) + 1; L.push('   ' + pad(c, 34) + CELLS[c].length + ' · ' + Object.entries(by).map(([k, n]) => k + ' ' + n).join(', ')); }
  for (const c of cells) {
    POOL = CELLS[c].map(x => x.name); REF = refsOf(CELLS[c]); byDesign = {}; byGun = {}; byCraft = {}; cellBattles = 0;
    L.push('', '═════ ' + c.toUpperCase() + ' ═════');
    if (POOL.length < 2) { L.push('   сборок ' + POOL.length + ' (' + POOL.join(', ') + ') — перебирать не из чего'); continue; }
    const combos = (() => { const n = POOL.length; return (n + 3) * (n + 2) * (n + 1) * n / 24; })(), P = Math.min(POP, combos);
    let pop = Array.from({ length: P }, () => [pick(POOL), pick(POOL), pick(POOL), pick(POOL)]);
    const hist = [];
    for (let g = 1; g <= GENS; g++) {
      const res = await Promise.all(pop.map(async (fl, i) => {
        const ops = Object.entries(REF).map(([name, ref]) => ({ name, ref })).concat(Array.from({ length: Math.min(RIVALS, pop.length - 1) }, (_, j) => ({ fleet: pop[(i + 1 + j * 3) % pop.length] })));
        const sc = await Promise.all(ops.map(o => duel(fl, o.ref ? { ref: o.ref } : o.fleet, SEED)));
        return { f: fl, score: sc.reduce((a, b) => a + b, 0) / sc.length, vsRef: sc.slice(0, Object.keys(REF).length) };
      }));
      res.sort((a, b) => b.score - a.score); hist.push({ g, res });
      console.error(c + ' · поколение ' + g + ' · лучший ' + res[0].score.toFixed(2) + ' · ' + res[0].f.join(', ') + ' · боёв ' + battles + ' · ' + Math.round((Date.now() - t0) / 1000) + ' с');
      const elite = res.slice(0, Math.min(ELITE, P)).map(x => x.f), kids = [];
      while (elite.length + kids.length < P) { const a = pick(elite), b = pick(elite), ch = rnd() < 0.5 ? a.map((n, i) => rnd() < 0.5 ? n : b[i]) : a.slice(); ch[Math.floor(rnd() * 4)] = pick(POOL); kids.push(ch); }
      pop = elite.concat(kids);
    }
    const refN = Object.keys(REF);
    L.push('   сборок ' + POOL.length + ', боёв ' + cellBattles + '; эталоны: ' + refN.map(n => n.replace('эталон: ', '') + ' (' + REF[n].map(w => w[0]).filter((v, i, a) => a.indexOf(v) === i).join(', ') + ')').join('; '));
    L.push('', '   ЛУЧШИЕ СОСТАВЫ (последнее поколение; против эталонов — счёт каждого боя):');
    L.push('      ' + pad('счёт', 6) + pad('цена флота', 14) + refN.map(n => lp(n.replace('эталон: ', ''), 11)).join('') + '   состав');
    const seen = new Set();
    for (const x of hist[hist.length - 1].res) { const k = keyOf(x.f); if (seen.has(k)) continue; seen.add(k); if (seen.size > 8) break;
      L.push('      ' + pad(x.score.toFixed(2), 6) + pad(f(fleetPrice(x.f)), 14) + x.vsRef.map(v => lp(v.toFixed(2), 11)).join('') + '   ' + x.f.map(n => n.replace('Опыт ', '') + ' ×3').join(', ')); }
    L.push('   Лучший по поколениям: ' + hist.map(h => h.g + ': ' + h.res[0].score.toFixed(2)).join(' · '));
    L.push('', '   СБОРКИ (на корабль в бою): вид · боёв · выжил · урон по кораблям · по аппаратам · получено · убито кораблей / аппаратов · сбито ракет · цена · урон на 1 000 крипты');
    for (const [n, D] of Object.entries(byDesign).filter(([n]) => POOL.includes(n)).sort((a, b) => (b[1].dealt + b[1].toCraft) / b[1].n - (a[1].dealt + a[1].toCraft) / a[1].n)) {
      const pr = priceOf(n), kd = (CELLS[c].find(x => x.name === n) || {}).kind || '';
      L.push('      ' + pad(n.replace('Опыт ', ''), 26) + pad(kd, 11) + lp(D.n, 5) + lp(Math.round(D.alive / D.n * 100) + ' %', 7) + lp(f(D.dealt / D.n), 8) + lp(f(D.toCraft / D.n), 7) + lp(f(D.taken / D.n), 8) + lp(f(D.kills / D.n, 2) + ' / ' + f(D.killsCraft / D.n, 1), 13) + lp(f(D.shot / D.n, 1), 7) + lp(f(pr), 12) + lp(f((D.dealt + D.toCraft) / D.n / Math.max(1, pr) * 1000, 2), 8)); }
    if (Object.keys(byCraft).length) { L.push('', '   АППАРАТЫ (на аппарат): вылетов · погибло · урон по кораблям · по аппаратам · сбито ракет');
      for (const [t, C] of Object.entries(byCraft)) L.push('      ' + pad(G.CRAFT_KIND[t].name, 16) + lp(C.n, 7) + lp(Math.round(C.lost / C.n * 100) + ' %', 7) + lp(f(C.dealt / C.n, 1), 8) + lp(f(C.toCraft / C.n, 1), 8) + lp(f(C.shot / C.n, 2), 8)); }
    L.push('', '   ОРУДИЯ (сумма по боям ячейки): ' + gunHead);
    for (const [k, W] of Object.entries(byGun).sort()) L.push('   ' + gunRow(k, W));
    fs.writeFileSync(path.join(ROOT, 'docs/Замеры', new Date().toISOString().slice(0, 10) + '-бой-перебор.txt'), L.join('\n') + '\n');   // запись по ходу — отчёт растёт по ячейкам
  }
  L.push('', '═════ ОРУДИЯ — ВСЕ ЯЧЕЙКИ ВМЕСТЕ ═════', '   ' + gunHead);
  for (const [k, W] of Object.entries(gunAll).sort()) L.push(gunRow(k, W));
  L.push('', 'Боёв всего ' + battles + (errors ? ', ошибок ' + errors : '') + ', ' + Math.round((Date.now() - t0) / 60000) + ' мин.');
  for (const w of workers) w.kill();
  const out = path.join(ROOT, 'docs/Замеры', new Date().toISOString().slice(0, 10) + '-бой-перебор.txt');
  fs.writeFileSync(out, L.join('\n') + '\n'); console.error('записано: ' + path.relative(ROOT, out));
})();
