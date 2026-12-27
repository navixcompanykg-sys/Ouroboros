#!/usr/bin/env node
// БОИ ОПЫТНЫХ КОРАБЛЕЙ БИБЛИОТЕКИ (trial: true, tools/trialships.js; слово пользователя 2026-12-27: «расширь библиотеку разными кораблями, потом выявим
// рабочие, а нерабочие удалим»). Каждый опытный корабль — флот 12 (4 звена по 3) против эталонов СВОЕЙ формы: «<форма> К сим Р3», «Л сим Р3», «Р сим Р3»,
// «А сим Р3» (у Эсминца носителя нет) — по --seeds зёрен. Счёт боя — победа 1 / поражение 0 / предел 0,5 + разность остатка прочности ÷ 100.
// Бои — настоящим ядром (tools/battle.js --ai --json). Итог — docs/Замеры/<дата>-бой-опытные.txt.
//   node tools/battle-trials.js [--seeds=1] [--jobs=6] [--sec=400] [--form=Крейсер]
const fs = require('fs'), path = require('path'), cp = require('child_process'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const range = s => { const [a, b] = s.split('-').map(Number); const r = []; for (let k = a; k <= (b || a); k++) r.push(k); return r; };
const SEEDS = range(arg('seeds') || '1'), JOBS = +(arg('jobs') || 6), SEC = arg('sec') || '400';
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8'); eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame(), tbl = G.__tbl;
const T = G.SHIP_LIBRARY.filter(d => d.trial && (!arg('form') || d.name.includes(' ' + arg('form') + ' ')));
const formOf = d => d.name.split(' ')[1];
const REFK = ['К', 'Л', 'Р', 'А'], refName = (f, k) => 'Опыт ' + f + ' ' + k + ' сим Р3';
const fleetOf = n => Array(4).fill([n, n, n].join('+')).join(',');
const jobs = [];
for (const d of T) for (const k of REFK) { const R = refName(formOf(d), k); if (!G.SHIP_LIBRARY.some(x => x.name === R)) continue;
  for (const seed of SEEDS) jobs.push({ key: d.name + '|' + k, fleet: fleetOf(d.name) + '|' + fleetOf(R), seed }); }
function battles(list) {
  return new Promise(done => { const out = {}; let next = 0, running = 0, fin = 0; if (!list.length) return done(out);
    const go = () => { while (running < JOBS && next < list.length) { const j = list[next++]; running++;
      cp.execFile(process.execPath, [path.join(__dirname, 'battle.js'), '--ai', '--json', '--seed=' + j.seed, '--sec=' + SEC, '--fleet=' + j.fleet], { cwd: ROOT, maxBuffer: 1 << 26 }, (err, so) => {
        running--; fin++; let r = null; try { r = JSON.parse(so.trim().split('\n').pop()); } catch (e) { r = null; }
        (out[j.key] = out[j.key] || []).push(r && { win: r.over ? (r.winner === 0 ? 1 : r.winner === 1 ? 0 : 0.5) : 0.5, hp: r.hpLeft, act: r.act });
        if (fin % 6 === 0 || fin === list.length) process.stderr.write(`\r  боёв ${fin} из ${list.length}`);
        if (fin === list.length) { process.stderr.write('\n'); done(out); } else go(); }); } };
    go(); });
}
const score = rs => { const ok = (rs || []).filter(Boolean); return ok.length ? ok.reduce((a, r) => a + r.win + (r.hp[0] - r.hp[1]) / 100, 0) / ok.length : null; };
(async () => {
  process.stderr.write(`опытных ${T.length}, боёв ${jobs.length}\n`);
  const R = await battles(jobs);
  const L = [], Q = (...x) => L.push(x.join('')), pad = (x, n) => String(x).padEnd(n), lp = (x, n) => String(x).padStart(n), f2 = x => x == null ? '—' : x.toFixed(2).replace('.', ',');
  Q('БОЕВАЯ КОМНАТА — ОПЫТНЫЕ КОРАБЛИ БИБЛИОТЕКИ. ', new Date().toLocaleDateString('sv'), '. node tools/battle-trials.js ', process.argv.slice(2).join(' '));
  Q('Флот 12 кораблей (4 звена по 3) против эталонов своей формы (К / Л / Р / А — «<форма> <вид> сим Р3»), зёрен ', SEEDS.length, '. В клетке — побед и счёт (победа 1 + разность остатка прочности ÷ 100).');
  Q('Роли: К — кинетический штурм, Л — лучевой дальний, Р — ракетоносец, ПВО — лучи и лишний щит, КЛ / ЛР / КР — смеси, А — носитель. Расстановка: сим / борт / нос.');
  Q('Питание: Р3 — реактор 3 ур.; Р2Бр — реактор 2 ур. под бронёй; Ген — генератор 2 ур. и аккумуляторы; Акк — аккумуляторы.');
  const forms = [...new Set(T.map(formOf))];
  for (const f of forms) {
    Q(''); Q(f.toUpperCase());
    Q('   ', pad('корабль', 32), lp('цена', 9), lp('разгон', 8), '   ', REFK.map(k => pad('против ' + k, 14)).join(''), 'среднее');
    const rows = T.filter(d => formOf(d) === f).map(d => { const cells = REFK.map(k => { const rs = (R[d.name + '|' + k] || []).filter(Boolean); return rs.length ? { w: rs.reduce((a, r) => a + r.win, 0), s: score(rs) } : null; });
      const v = cells.filter(Boolean); return { d, cells, avg: v.length ? v.reduce((a, c) => a + c.s, 0) / v.length : -9,
        price: G.designPlaced(d).reduce((a, p) => a + (G.partPrice(p.key, p.tier) || 0), 0), accel: G.shipTotals(tbl, d, 1, null, 1, 1).accel }; }).sort((a, b) => b.avg - a.avg);
    for (const r of rows) Q('   ', pad(r.d.name.replace('Опыт ' + f + ' ', ''), 32), lp(Math.round(r.price / 1000) + ' т.', 9), lp(r.accel.toFixed(1).replace('.', ','), 8), '   ',
      r.cells.map(c => pad(c ? c.w + ' · ' + f2(c.s) : '—', 14)).join(''), f2(r.avg), r.avg >= 0.6 ? '   рабочий' : r.avg < 0.25 ? '   нерабочий' : '');
    Q('   эталоны между собой (строка против столбца, побед из ', SEEDS.length, '):');
    for (const a of REFK) { const nA = refName(f, a); if (!T.some(d => d.name === nA)) continue;
      Q('      ', pad(a, 4), REFK.map(b => { const rs = (R[nA + '|' + b] || []).filter(Boolean); return pad(b + ' ' + (rs.length ? rs.reduce((x, r) => x + r.win, 0) : '—'), 8); }).join('')); }
  }
  Q(''); Q('рабочий — средний счёт ≥ 0,6; нерабочий — < 0,25 (по одному-двум зёрнам — предварительно).');
  const out = path.join(ROOT, 'docs', 'Замеры', new Date().toLocaleDateString('sv') + '-бой-опытные.txt');
  fs.writeFileSync(out, L.join('\n') + '\n'); process.stderr.write('записано: ' + path.relative(ROOT, out) + '\n');
})();
