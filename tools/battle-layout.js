#!/usr/bin/env node
// РАССТАНОВКА И ТАКТИКА В БОЮ (слова пользователя 2026-12-26: «можно ставить все орудия на один борт и щит, а на другой — остальные системы, можно всё
// выносить вперёд или назад, нужно экспериментировать, чтоб понять рабочие тактики: может симметрия, может фокус, а может круговое вращение, чтоб
// перезарядки почти не было — пока один борт ведёт огонь, второй перезаряжается»; «атомные реакторы нужно выносить в места, где нет орудий, или
// бронировать»). Опытный корпус 9 палуб: корма [2,1] двигатели, [2,2] реактор; цитадель [2,3]; нос [2,4] [2,5]; левый борт [1,3] [1,4]; правый [3,3] [3,4].
// Свободно 14 блоков по 2 слота. Состав по виду одинаков во всех расстановках: орудия 2 ур., 2 щита 2 ур., у лучей — 2 блока аккумуляторов, прочее — броня.
// Расстановки: «сим» — орудия поровну по бортам, щиты на нос; «борт» — орудия и щиты на левый борт и нос, системы — на правый; «нос» — орудия на нос
// и носовые места бортов, щиты по бортам. Реактор: R3 — 3 ур. на своей палубе; R2Бр — 2 ур. + броня на ней же; R3пал — 3 ур. и ещё палуба брони [2,0] в
// том же кормовом секторе (слово пользователя 2026-12-26: «если на этом секторе больше палуб, значит, меньше вероятность попадания именно в эту»);
// Ген — генератор 2 ур. + 2 аккумулятора, Акк — 4 аккумулятора (слово пользователя: «не всегда реактор — это хорошо, иногда военным лучше использовать
// генераторы или аккумуляторы»; генератор и аккумуляторы не взрываются). Разворот ИИ (AI.FACE_A, сторона А):
// shield / guns / ready (tools/battle.js --aiset). Этап 1 — против смешанного флота, этап 2 — лучшие по виду против каждого вида.
//   node tools/battle-layout.js [--seeds1=1] [--seeds2=1-2] [--top=2] [--jobs=6] [--sec=400]
const fs = require('fs'), path = require('path'), cp = require('child_process');
const ROOT = path.join(__dirname, '..'), DIR = path.join(__dirname, '.battle-matrix');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const range = s => { const [a, b] = s.split('-').map(Number); const r = []; for (let k = a; k <= (b || a); k++) r.push(k); return r; };
const SEEDS1 = range(arg('seeds1') || '1'), SEEDS2 = range(arg('seeds2') || '1-2'), TOP = +(arg('top') || 2), JOBS = +(arg('jobs') || 6), SEC = arg('sec') || '400';
fs.mkdirSync(DIR, { recursive: true });
const DECK = { нос1: [2, 4], нос2: [2, 5], лев1: [1, 3], лев2: [1, 4], пр1: [3, 3], пр2: [3, 4], цит: [2, 3] };
const UNIT = { К: ['gun_kinetic@2'], Л: ['gun_energy@2'], Р: ['gun_missile@2'], Щ: ['shield@2'], Б: ['battery', 'battery'], Бр: ['armor', 'armor'] };
// состав по виду: 14 блоков
const MIX = { К: { К: 10, Щ: 2, Бр: 2 }, Л: { Л: 8, Щ: 2, Б: 2, Бр: 2 }, Р: { Р: 10, Щ: 2, Бр: 2 }, КЛ: { К: 5, Л: 4, Щ: 2, Б: 2, Бр: 1 } };
// порядок мест по расстановке: [для орудий], [для щитов], [для систем]; в цитадели всегда ЖО и радар + 2 блока
const ORDER = {
  сим: { g: ['лев1', 'пр1', 'лев2', 'пр2', 'лев1', 'пр1', 'лев2', 'пр2', 'нос2', 'нос1', 'нос2', 'нос1', 'цит', 'цит'], s: ['нос2', 'нос1'], o: ['цит', 'цит', 'нос1', 'нос1', 'нос2', 'нос2'] },
  борт: { g: ['лев2', 'лев2', 'лев1', 'лев1', 'нос2', 'нос2', 'нос1', 'нос1', 'цит', 'цит', 'пр2', 'пр2', 'пр1', 'пр1'], s: ['лев1', 'лев2'], o: ['пр1', 'пр1', 'пр2', 'пр2', 'цит', 'цит'] },
  нос: { g: ['нос2', 'нос2', 'нос1', 'нос1', 'лев2', 'пр2', 'лев2', 'пр2', 'лев1', 'пр1', 'лев1', 'пр1', 'цит', 'цит'], s: ['лев1', 'пр1'], o: ['цит', 'цит', 'лев1', 'пр1', 'лев1', 'пр1'] },
};
function build(name, mix, lay, reactor) {
  const cap = { нос1: 2, нос2: 2, лев1: 2, лев2: 2, пр1: 2, пр2: 2, цит: 2 }, put = {}; for (const k in cap) put[k] = [];
  const place = (u, order) => { const p = order.find(x => cap[x] > 0) || Object.keys(cap).find(x => cap[x] > 0); cap[p]--; put[p].push(...UNIT[u]); };
  const O = ORDER[lay];
  for (let i = 0; i < (mix.Щ || 0); i++) place('Щ', O.s);
  for (const k of ['К', 'Л', 'Р']) for (let i = 0; i < (mix[k] || 0); i++) place(k, O.g);
  for (const k of ['Б', 'Бр']) for (let i = 0; i < (mix[k] || 0); i++) place(k, O.o);
  const POW = { R3: ['reactor_atomic@3'], R3пал: ['reactor_atomic@3'], R2Бр: ['reactor_atomic@2', 'armor', 'armor'], Ген: ['generator@2', 'battery', 'battery'], Акк: ['battery', 'battery', 'battery', 'battery'] };
  const decks = [[2, 1, ['engine', 'engine', 'engine', 'engine']], [2, 2, POW[reactor]]];
  if (reactor === 'R3пал') decks.unshift([2, 0, ['armor', 'armor', 'armor', 'armor']]);
  for (const [k, rc] of Object.entries(DECK)) decks.push([rc[0], rc[1], (k === 'цит' ? ['life_support', 'radar'] : []).concat(put[k])]);
  return { name, kind: 'military', battle: true, test: true, decks };
}
const cfgs = [];
for (const t of Object.keys(MIX)) for (const lay of Object.keys(ORDER)) for (const reactor of ['R3', 'R2Бр', 'R3пал', 'Ген', 'Акк']) {
  const name = 'Р9-' + t + '-' + lay + '-' + reactor, d = build(name, MIX[t], lay, reactor);
  for (const face of ['shield', 'guns', 'ready']) cfgs.push({ t, lay, reactor, face, d, key: name + '/' + face });
}
const designs = path.join(DIR, 'layout-designs.json');
fs.writeFileSync(designs, JSON.stringify([...new Map(cfgs.map(x => [x.d.name, x.d])).values()]));
if (process.argv.includes('--dry')) { console.log('опытов', cfgs.length, 'сборок', new Set(cfgs.map(x => x.d.name)).size); process.exit(0); }
const REF = { кинетика: 'ТКщ+ТКщ+ТКщ', лучи: 'ТЛщ+ТЛ+ТЛ', ракеты: 'ТРщ+ТР+ТР', ангары: 'Носитель Истребителей+Носитель Штурмовой+Носитель Торпедный' };
const MIXF = Object.values(REF).join(',');
const fleetOf = name => Array(4).fill([name, name, name].join('+')).join(',');
function battles(list) {
  return new Promise(done => { const out = {}; let next = 0, running = 0, fin = 0; if (!list.length) return done(out);
    const go = () => { while (running < JOBS && next < list.length) { const j = list[next++]; running++;
      cp.execFile(process.execPath, [path.join(__dirname, 'battle.js'), '--ai', '--json', '--seed=' + j.seed, '--sec=' + SEC, '--designs=' + designs, '--fleet=' + j.fleet, '--aiset=FACE_A:' + j.face], { cwd: ROOT, maxBuffer: 1 << 26 }, (err, so) => {
        running--; fin++; let r = null; try { r = JSON.parse(so.trim().split('\n').pop()); } catch (e) { r = null; }
        (out[j.key] = out[j.key] || []).push(r && { win: r.over ? (r.winner === 0 ? 1 : r.winner === 1 ? 0 : 0.5) : 0.5, hp: r.hpLeft, act: r.act });
        if (fin % 6 === 0 || fin === list.length) process.stderr.write(`\r  боёв ${fin} из ${list.length}`);
        if (fin === list.length) { process.stderr.write('\n'); done(out); } else go(); }); } };
    go(); });
}
const score = rs => { const ok = (rs || []).filter(Boolean); return ok.length ? ok.reduce((a, r) => a + r.win + (r.hp[0] - r.hp[1]) / 100, 0) / ok.length : -9; };
(async () => {
  process.stderr.write(`опытов ${cfgs.length}; этап 1 — против смешанного флота, зёрен ${SEEDS1.length}\n`);
  const r1 = await battles(cfgs.flatMap(x => SEEDS1.map(seed => ({ key: x.key, fleet: fleetOf(x.d.name) + '|' + MIXF, seed, face: x.face }))));
  for (const x of cfgs) x.s1 = score(r1[x.key]);
  const best = {}; for (const x of cfgs.slice().sort((a, b) => b.s1 - a.s1)) { const g = best[x.t] = best[x.t] || []; if (g.length < TOP) g.push(x); }
  const fin = Object.values(best).flat();
  process.stderr.write(`этап 2 — лучшие ${fin.length} против каждого вида, зёрен ${SEEDS2.length}\n`);
  const r2 = await battles(fin.flatMap(x => Object.entries(REF).flatMap(([k, w]) => SEEDS2.map(seed => ({ key: x.key + '|' + k, fleet: fleetOf(x.d.name) + '|' + Array(4).fill(w).join(','), seed, face: x.face })))));
  const L = [], Q = (...x) => L.push(x.join('')), pad = (x, n) => String(x).padEnd(n), lp = (x, n) => String(x).padStart(n), f2 = x => x.toFixed(2).replace('.', ',');
  const avg = f => { const v = cfgs.filter(f); return v.length ? f2(v.reduce((a, x) => a + x.s1, 0) / v.length) : '—'; };
  Q('БОЕВАЯ КОМНАТА — РАССТАНОВКА И ТАКТИКА. ', new Date().toLocaleDateString('sv'), '. node tools/battle-layout.js ', process.argv.slice(2).join(' '));
  Q('Корпус 9 палуб (корма — двигатели и реактор; нос, левый и правый борта по 2 палубы; цитадель). Состав: ', Object.entries(MIX).map(([k, m]) => k + ' — ' + Object.entries(m).map(([u, n]) => u + n).join(' ')).join('; '), '.');
  Q('Счёт — победа 1 / поражение 0 / предел 0,5 + разность остатка прочности ÷ 100. Разворот: shield — щитом к цели, guns — больше стволов, ready — заряженным бортом.');
  Q('');
  Q('ЭТАП 1 — против смешанного флота (', MIXF, '), зёрен ', SEEDS1.length, '. Средний счёт по признаку:');
  for (const [nm, vals, f] of [['вид', Object.keys(MIX), (v, x) => x.t === v], ['расстановка', Object.keys(ORDER), (v, x) => x.lay === v], ['питание', ['R3', 'R2Бр', 'R3пал', 'Ген', 'Акк'], (v, x) => x.reactor === v], ['разворот', ['shield', 'guns', 'ready'], (v, x) => x.face === v]])
    Q('   ', pad(nm, 12), vals.map(v => v + ' ' + avg(x => f(v, x))).join(' · '));
  Q('   по виду × разворот: ', Object.keys(MIX).map(t => t + ': ' + ['shield', 'guns', 'ready'].map(fc => fc + ' ' + avg(x => x.t === t && x.face === fc)).join(' / ')).join(';  '));
  Q('   по виду × расстановка: ', Object.keys(MIX).map(t => t + ': ' + Object.keys(ORDER).map(l => l + ' ' + avg(x => x.t === t && x.lay === l)).join(' / ')).join(';  '));
  Q('   лучшие 12:');
  for (const x of cfgs.slice().sort((a, b) => b.s1 - a.s1).slice(0, 12)) Q('      ', pad(x.key, 34), f2(x.s1));
  Q('');
  Q('ЭТАП 2 — лучшие ', TOP, ' каждого вида против каждого вида (4 звена), зёрен ', SEEDS2.length, '; в клетке — побед и счёт');
  Q('   опыт                              ', Object.keys(REF).map(k => pad(k, 14)).join(''), 'среднее');
  for (const x of fin) { const cells = Object.keys(REF).map(k => { const rs = (r2[x.key + '|' + k] || []).filter(Boolean); return { w: rs.reduce((a, r) => a + r.win, 0), s: score(rs) }; });
    Q('   ', pad(x.key, 34), cells.map(c => pad(c.w + ' · ' + f2(c.s), 14)).join(''), f2(cells.reduce((a, c) => a + c.s, 0) / cells.length)); }
  const out = path.join(ROOT, 'docs', 'Замеры', new Date().toLocaleDateString('sv') + '-бой-расстановка.txt');
  fs.writeFileSync(out, L.join('\n') + '\n'); process.stderr.write('записано: ' + path.relative(ROOT, out) + '\n');
})();
