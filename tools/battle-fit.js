#!/usr/bin/env node
// ПЕРЕБОР КОМПОНОВОК В БОЮ (слова пользователя 2026-12-26: «по конфигурации кораблей нужно перебрать разные конфигурации, когда идёт бой, и найти самые
// эффективные для каждого типа; важно экспериментировать в смешении типов»; щиты — «если позволяет место»). Корпус — тестовый корпус tools/battle.js
// (6 палуб: реактор 3 ур., 4 двигателя, ЖО, радар, трюм). Свободное место — 7 блоков по 2 слота: на боковых палубах [3,4] и [1,4] по два, на [1,3] один,
// в цитадели [2,3] два. В блок — кинетика / луч / ракета 2 ур., щит 2 ур. или два аккумулятора; боковая палуба целиком — ангар 1–3 ур.
// Этап 1: каждая компоновка (12 кораблей: 4 звена по 3) против эталонного смешанного флота (звенья ТКщ×3, ТЛщ+ТЛ+ТЛ, ТРщ+ТР+ТР, носители) — --seeds1 зёрен.
// Этап 2: лучшие --top по группам (кинетика, лучи, ракеты, ангары, смешанные) — против каждого чистого вида по --seeds2 зёрен.
// Счёт боя — победа 1 / поражение 0 (предел времени — 0,5) плюс разность остатка прочности сторон ÷ 100. Бои — настоящим ядром (tools/battle.js --ai --json).
//   node tools/battle-fit.js [--seeds1=1] [--seeds2=1-3] [--top=3] [--jobs=6] [--sec=400]
const fs = require('fs'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..'), DIR = path.join(__dirname, '.battle-matrix');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const range = s => { const [a, b] = s.split('-').map(Number); const r = []; for (let k = a; k <= (b || a); k++) r.push(k); return r; };
const SEEDS1 = range(arg('seeds1') || '1'), SEEDS2 = range(arg('seeds2') || '1-3'), TOP = +(arg('top') || 3), JOBS = +(arg('jobs') || 6), SEC = arg('sec') || '400';
fs.mkdirSync(DIR, { recursive: true });
// ---------- компоновки ----------
const U = { К: ['gun_kinetic@2'], Л: ['gun_energy@2'], Р: ['gun_missile@2'], Щ: ['shield@2'], Б: ['battery', 'battery'] };
const SLOT = { P1: [3, 4], P2: [3, 4], P3: [1, 4], P4: [1, 4], P5: [1, 3], P6: [2, 3], P7: [2, 3] };
function build(name, c) {                       // c: { К, Л, Р, Щ, Б, H: [уровни ангаров] }
  const put = {}, free = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'], take = order => { const i = free.findIndex(p => order.includes(p)); return i < 0 ? null : free.splice(i, 1)[0]; };
  const hang = []; (c.H || []).forEach((t, i) => { const d = i === 0 ? ['P1', 'P2'] : ['P3', 'P4']; d.forEach(p => free.splice(free.indexOf(p), 1)); hang.push([SLOT[d[0]], 'hangar@' + t]); });
  for (let i = 0; i < (c.Щ || 0); i++) put[take(['P5', 'P6', 'P7'])] = 'Щ';                 // щиты — нос и цитадель (как у ТКщ)
  for (const k of ['К', 'Л', 'Р']) for (let i = 0; i < (c[k] || 0); i++) put[take(['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'])] = k;
  for (let i = 0; i < (c.Б || 0); i++) put[take(['P6', 'P7', 'P5', 'P1', 'P2', 'P3', 'P4'])] = 'Б';
  if (Object.keys(put).some(p => p === 'null')) return null;
  const mods = key => ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'].filter(p => SLOT[p].join() === key && put[p]).flatMap(p => U[put[p]]);
  const decks = [[2, 2, ['reactor_atomic@3']], [3, 3, ['engine', 'engine', 'engine', 'engine']]];
  for (const [rc, h] of hang) decks.push([rc[0], rc[1], [h]]);
  for (const key of ['3,4', '1,4']) if (!hang.some(([rc]) => rc.join() === key)) decks.push([+key[0], +key[2], mods(key)]);
  decks.push([1, 3, ['life_support', 'cargo'].concat(mods('1,3'))], [2, 3, ['life_support', 'radar'].concat(mods('2,3'))]);
  return { name, kind: 'military', battle: true, test: true, decks };
}
const cfgs = [];
const tag = c => ['К', 'Л', 'Р', 'Щ', 'Б'].filter(k => c[k]).map(k => k + c[k]).join('') + ((c.H || []).length ? 'А' + c.H.join('') : '');
const group = c => (c.H || []).length ? 'ангары' : [c.К, c.Л, c.Р].filter(Boolean).length > 1 ? 'смешанные' : c.К ? 'кинетика' : c.Л ? 'лучи' : 'ракеты';
for (const H of [[], [1], [2], [3], [1, 1], [2, 2], [3, 3], [1, 3]]) for (let Щ = 0; Щ <= 2; Щ++) for (let Б = 0; Б <= 2; Б++) {
  const nG = 7 - 2 * H.length - Щ - Б; if (nG < (H.length ? 0 : 2)) continue;
  for (let К = 0; К <= nG; К++) for (let Л = 0; Л <= nG - К; Л++) { const Р = nG - К - Л;
    if (Б && !Л) continue;                                                         // аккумуляторы — только при лучах
    if (H.length && [К, Л, Р].filter(Boolean).length > 1) continue;                // у носителя — один вид своих орудий
    const c = { К, Л, Р, Щ, Б, H }, d = build('Т-' + tag(c), c); if (d) cfgs.push({ c, d, tag: tag(c), group: group(c) }); }
}
const designs = path.join(DIR, 'fit-designs.json');
fs.writeFileSync(designs, JSON.stringify(cfgs.map(x => x.d)));
if (process.argv.includes('--dry')) { const g = {}; for (const x of cfgs) g[x.group] = (g[x.group] || 0) + 1; console.log('компоновок', cfgs.length, JSON.stringify(g)); process.exit(0); }
// ---------- бои ----------
const REF = { кинетика: 'ТКщ+ТКщ+ТКщ', лучи: 'ТЛщ+ТЛ+ТЛ', ракеты: 'ТРщ+ТР+ТР', ангары: 'Носитель Истребителей+Носитель Штурмовой+Носитель Торпедный' };
const MIX = Object.values(REF).join(',');
const fleetOf = name => Array(4).fill([name, name, name].join('+')).join(',');
function battles(list) {                        // list: [{ key, fleet, seed }] → Promise<{ key: [результаты] }>
  return new Promise(done => { const out = {}; let next = 0, running = 0, fin = 0;
    const go = () => { while (running < JOBS && next < list.length) { const j = list[next++]; running++;
      cp.execFile(process.execPath, [path.join(__dirname, 'battle.js'), '--ai', '--json', '--seed=' + j.seed, '--sec=' + SEC, '--designs=' + designs, '--fleet=' + j.fleet], { cwd: ROOT, maxBuffer: 1 << 26 }, (err, so) => {
        running--; fin++; let r = null; try { r = JSON.parse(so.trim().split('\n').pop()); } catch (e) { r = null; }
        (out[j.key] = out[j.key] || []).push(r && { win: r.over ? (r.winner === 0 ? 1 : r.winner === 1 ? 0 : 0.5) : 0.5, hp: r.hpLeft, act: r.act });
        if (fin % 10 === 0 || fin === list.length) process.stderr.write(`\r  боёв ${fin} из ${list.length}`);
        if (fin === list.length) { process.stderr.write('\n'); done(out); } else go(); }); } };
    go(); });
}
const score = rs => { const ok = (rs || []).filter(Boolean); return ok.length ? ok.reduce((a, r) => a + r.win + (r.hp[0] - r.hp[1]) / 100, 0) / ok.length : -9; };
(async () => {
  process.stderr.write(`компоновок ${cfgs.length}; этап 1 — против смешанного флота, зёрен ${SEEDS1.length}\n`);
  const r1 = await battles(cfgs.flatMap(x => SEEDS1.map(seed => ({ key: x.tag, fleet: fleetOf(x.d.name) + '|' + MIX, seed }))));
  for (const x of cfgs) { x.s1 = score(r1[x.tag]); x.w1 = (r1[x.tag] || []).filter(Boolean).reduce((a, r) => a + r.win, 0); }
  const best = {}; for (const x of cfgs.slice().sort((a, b) => b.s1 - a.s1)) { const g = best[x.group] = best[x.group] || []; if (g.length < TOP) g.push(x); }
  const fin = Object.values(best).flat();
  process.stderr.write(`этап 2 — лучшие ${fin.length} против каждого вида, зёрен ${SEEDS2.length}\n`);
  const r2 = await battles(fin.flatMap(x => Object.entries(REF).flatMap(([k, w]) => SEEDS2.map(seed => ({ key: x.tag + '|' + k, fleet: fleetOf(x.d.name) + '|' + Array(4).fill(w).join(','), seed })))));
  // цена компоновки — partPrice модулей (тот же код игры, что у отчёта боя)
  const vm = require('vm'), src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8'); eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
  const G = loadGame(), price = d => G.designPlaced(d).reduce((a, p) => a + (G.partPrice(p.key, p.tier) || 0), 0);
  const L = [], Q = (...x) => L.push(x.join('')), pad = (x, n) => String(x).padEnd(n), lp = (x, n) => String(x).padStart(n), f2 = x => x.toFixed(2).replace('.', ',');
  Q('БОЕВАЯ КОМНАТА — ПЕРЕБОР КОМПОНОВОК. ', new Date().toLocaleDateString('sv'), '. node tools/battle-fit.js ', process.argv.slice(2).join(' '));
  Q('Корпус — тестовый (реактор 3 ур., 4 двигателя); блоки по 2 слота: К — кинетика 2 ур., Л — луч 2 ур., Р — ракета 2 ур., Щ — щит 2 ур., Б — два аккумулятора; А<уровни> — ангары на боковых палубах.');
  Q('Счёт боя — победа 1 / поражение 0 / предел 0,5 + разность остатка прочности сторон ÷ 100 (от −1 до 2). Компоновок ', cfgs.length, '.');
  Q('');
  Q('ЭТАП 1 — против смешанного флота (', MIX, '), зёрен ', SEEDS1.length, '; лучшие 10 и по группам');
  Q('   компоновка              группа        счёт   побед   цена модулей');
  for (const x of cfgs.slice().sort((a, b) => b.s1 - a.s1).slice(0, 10)) Q('   ', pad(x.tag, 22), pad(x.group, 12), lp(f2(x.s1), 6), lp(x.w1 + '/' + SEEDS1.length, 8), lp(Math.round(price(x.d)), 14));
  for (const [g, xs] of Object.entries(best)) Q('   ', pad(g, 12), ': ', xs.map(x => x.tag + ' ' + f2(x.s1)).join(', '));
  Q('');
  Q('ЭТАП 2 — против каждого вида (4 звена), зёрен ', SEEDS2.length, '; в клетке — побед из ', SEEDS2.length, ' и счёт');
  Q('   компоновка              группа        цена       ', Object.keys(REF).map(k => pad(k, 16)).join(''), 'среднее');
  for (const x of fin.sort((a, b) => a.group.localeCompare(b.group))) { const cells = Object.keys(REF).map(k => { const rs = (r2[x.tag + '|' + k] || []).filter(Boolean); return { w: rs.reduce((a, r) => a + r.win, 0), s: score(rs) }; });
    Q('   ', pad(x.tag, 22), pad(x.group, 12), lp(Math.round(price(x.d)), 8), '   ', cells.map(c => pad(c.w + ' · ' + f2(c.s), 16)).join(''), f2(cells.reduce((a, c) => a + c.s, 0) / cells.length)); }
  const out = path.join(ROOT, 'docs', 'Замеры', new Date().toLocaleDateString('sv') + '-бой-компоновки.txt');
  fs.writeFileSync(out, L.join('\n') + '\n'); process.stderr.write('записано: ' + path.relative(ROOT, out) + '\n');
})();
