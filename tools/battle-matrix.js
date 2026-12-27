#!/usr/bin/env node
// КАЖДЫЙ ВИД ПРОТИВ КАЖДОГО (слова пользователя 2026-12-26: «проверь кинетику против лучей лоб в лоб, как изменится статистика, если кинетика
// заходит издалека и если стартуют сразу рядом на дальности кинетики; ракеты против ангаров, ракеты против кинетики и т. п., т. е. каждый вид
// против каждого, и сводную делаем и смотрим аномалии»). Каждая пара — tools/battle.js --cal --report по зёрнам (настоящее ядро боя), отчёты пар —
// в tools/.battle-matrix/, сводная — docs/Замеры/<дата>-бой-матрица.txt. Своих расчётов боя нет: сводная читает отчёты пар.
//   node tools/battle-matrix.js [--seeds=1-4] [--jobs=4] [--only=К-Л,К-Л-близко] [--reuse] (--reuse — сводная по готовым отчётам пар, без боёв)
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), DIR = path.join(__dirname, '.battle-matrix');
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.slice(k.length + 3) : null; };
const SEEDS = arg('seeds') || '1-4', JOBS = arg('jobs') || '4';
// виды — звено ×4 одной сборки (тестовые корпуса tools/battle.js и носители библиотеки)
const KIND = {
  К: { name: 'кинетика', wing: 'ТКщ+ТКщ+ТКщ', ships: ['ТКщ'] },   // всем кинетическим — щиты (слово пользователя 2026-12-26)
  Л: { name: 'лучи', wing: 'ТЛщ+ТЛ+ТЛ', ships: ['ТЛщ', 'ТЛ'] },
  Р: { name: 'ракеты', wing: 'ТРщ+ТР+ТР', ships: ['ТРщ', 'ТР'] },
  // смеси (слово пользователя 2026-12-27: «ракеты тестируем в смеси: ракеты и лучи против ангаров и лучей») — wings: звенья по порядку
  РЛ: { name: 'ракеты + лучи', wings: ['ТРщ+ТР+ТР', 'ТЛщ+ТЛ+ТЛ', 'ТРщ+ТР+ТР', 'ТЛщ+ТЛ+ТЛ'], ships: ['ТРщ', 'ТР', 'ТЛщ', 'ТЛ'] },
  АЛ: { name: 'ангары + лучи', wings: ['ТА1+ТА2+ТА3', 'ТЛщ+ТЛ+ТЛ', 'ТА1+ТА2+ТА3', 'ТЛщ+ТЛ+ТЛ'], ships: ['ТА1', 'ТА2', 'ТА3', 'Истребитель', 'Штурмовик', 'Бомбардировщик', 'ТЛщ', 'ТЛ'] },
  РК: { name: 'ракеты + кинетика', wings: ['ТРщ+ТР+ТР', 'ТКщ+ТКщ+ТКщ', 'ТРщ+ТР+ТР', 'ТКщ+ТКщ+ТКщ'], ships: ['ТРщ', 'ТР', 'ТКщ'] },   // «и ракеты и кинетика, и ангары и кинетика»
  АК: { name: 'ангары + кинетика', wings: ['ТА1+ТА2+ТА3', 'ТКщ+ТКщ+ТКщ', 'ТА1+ТА2+ТА3', 'ТКщ+ТКщ+ТКщ'], ships: ['ТА1', 'ТА2', 'ТА3', 'Истребитель', 'Штурмовик', 'Бомбардировщик', 'ТКщ'] },
  А: { name: 'ангары', wing: 'ТА1+ТА2+ТА3', ships: ['ТА1', 'ТА2', 'ТА3', 'Истребитель', 'Штурмовик', 'Бомбардировщик'] },   // носители на генераторе (tools/battle.js)
};
// «близко» — флоты стартуют на дальности кинетики 2 ур. (1 250 ед. между центрами флотов)
const PAIRS = [['К', 'Л'], ['К', 'Л', 1250], ['К', 'Р'], ['К', 'А'], ['Л', 'Р'], ['Л', 'А'], ['Р', 'А'], ['РЛ', 'АЛ'], ['РК', 'АК']];
const only = arg('only') ? arg('only').split(',') : null;
const label = ([a, b, sep]) => a + '-' + b + (sep ? '-близко' : '') + (TAG ? '-' + TAG : '');
// --pass="--misK=0.6 --evadeK=0.5" — ключи прогона для всех пар (подбор чисел без правки данных); --tag — метка отчётов и сводной
const PASS = arg('pass') ? arg('pass').split(/\s+/).filter(Boolean) : [], TAG = arg('tag') || '';
fs.mkdirSync(DIR, { recursive: true });
const num = s => +String(s).replace(/\s/g, '').replace(',', '.');
const rows = [];
for (const P of PAIRS) {
  if (only && !only.includes(label(P).replace(TAG ? '-' + TAG : '', ''))) continue;
  const [a, b, sep] = P, out = path.join(DIR, label(P) + '.txt');
  const fleet = [a, b].map(k => (KIND[k].wings || Array(4).fill(KIND[k].wing)).join(',')).join('|');
  const args = ['tools/battle.js', '--cal', '--seeds=' + SEEDS, '--jobs=' + JOBS, '--report', '--out=' + out, '--fleet=' + fleet].concat(sep ? ['--sep=' + sep] : []).concat(PASS);
  process.stderr.write(label(P) + '… ');
  if (!(process.argv.includes('--reuse') && fs.existsSync(out))) execFileSync(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
  const T = fs.readFileSync(out, 'utf8').split('\n'), sec = h => { const i = T.findIndex(l => l.startsWith(h)); if (i < 0) return []; const r = []; for (let j = i + 1; j < T.length && T[j].trim(); j++) r.push(T[j]); return r; };
  // 3. бои по зёрнам: исход и «осталось»
  const fights = sec('3. БОИ').filter(l => /^\s+\d+\s/.test(l)).map(l => { const m = l.match(/(победа А|победа Б|ничья|время вышло|[^\s]+)\s+(\d+)\s*:\s*(\d+)\s*\/\s*(\d+)\s*:\s*(\d+)/); return m ? { w: m[1], aL: +m[2], bL: +m[3] } : null; }).filter(Boolean);
  const phase = (T.find(l => l.includes('активная фаза: медиана')) || '').match(/медиана ([\d,]+) с, среднее ([\d,]+) с, от ([\d,]+) до ([\d,]+)/);
  // 5. итоги по сборкам → по сторонам
  const side = k => { const r = { n: 0, dead: 0, live: 0, dDeck: 0, dSh: 0, got: 0 };
    for (const l of sec('5. ИТОГИ')) { const c = l.trim().split(/\s{2,}/); if (!KIND[k].ships.includes(c[0])) continue;
      r.n += num(c[1]); r.dead += num(c[2]); r.live += num(c[4]); const d = (c[6] || '').split('/'); r.dDeck += num(d[0]); r.dSh += num(d[1]); r.got += num((c[7] || '').split('/')[0]); }
    return r; };
  // 6а — по видам оружия; 6б — перехват; 6в — окупаемость с боезапасом; 7 — от чего гибли; по своим
  const w6a = {}; for (const l of sec('6а.').slice(1)) { const c = l.trim().split(/\s{2,}/); if (c.length > 6) w6a[c[0]] = { deck: c[3], craft: c[5], ff: c[6], down: c[7] }; }
  const pay = {}; for (const l of sec('6в.').slice(1)) { const c = l.trim().split(/\s{2,}/); if (c.length > 6) pay[c[0]] = c[6]; }
  const intercept = (T.find(l => /^\s+пущено \d+, сбито всего/.test(l)) || '').trim();
  const ff = (T.find(l => l.includes('всего: в палубы врага')) || '').match(/по своим (\d+) \(([\d,]+) %/);
  const why = sec('7. ЧЕМ').map(l => l.trim().split(/\s{2,}/)).filter(c => c.length >= 2).slice(0, 4).map(c => c[0].replace('погиб — ', '') + ' ' + c[1]).join(', ');
  const mis = sec('11а.').slice(1).map(l => l.match(/^\s+(.+?)\s{2,}(\d+)\s+(\d+ \+ \d+ \([^)]*\))\s*(\d+ \([^)]*\))\s+(\d+ \([^)]*\))/)).filter(Boolean)
    .map(m => m[1] + ': пущено ' + m[2] + ', попали ' + m[3] + ', сбиты ' + m[4] + ', за дальность ' + m[5]);
  rows.push({ P, fights, phase, A: side(a), B: side(b), w6a, pay, intercept, ff, why, mis, out });
}
// ---------- сводная ----------
const L = [], Q = (...x) => L.push(x.join('')), pad = (x, n) => String(x).padEnd(n), lp = (x, n) => String(x).padStart(n);
Q('БОЕВАЯ КОМНАТА — КАЖДЫЙ ВИД ПРОТИВ КАЖДОГО. ', new Date().toLocaleDateString('sv'), '. node tools/battle-matrix.js --seeds=', SEEDS, PASS.length ? ' --pass="' + PASS.join(' ') + '"' : '');
Q('Стороны: А — первый вид, Б — второй; у каждой 4 звена одной сборки: ', Object.entries(KIND).map(([k, v]) => k + ' — ' + v.name + ' (' + (v.wing || v.wings.join(', ')) + ')').join('; '), '.');
Q('Старт — обычная расстановка (две наибольшие дальности орудий между флотами); «близко» — 1 250 ед. (дальность кинетики 2 ур.). Отчёты пар — tools/.battle-matrix/.');
Q('');
Q('   пара                 победы А : Б   активная фаза: медиана (от–до)   выжило (с аппаратами) А / Б   урон в палубы А / Б   получено А / Б   по своим        ракет сбито');
const anom = [];
for (const r of rows) { const [a, b, sep] = r.P, wA = r.fights.filter(f => f.w === 'победа А').length, wB = r.fights.filter(f => f.w === 'победа Б').length;
  const nm = KIND[a].name + ' × ' + KIND[b].name + (sep ? ' (близко)' : '');
  const ph = r.phase ? r.phase[1] + ' с (' + r.phase[3] + '–' + r.phase[4] + ')' : '—';
  const shipsA = r.A, shipsB = r.B;
  Q('   ', pad(nm, 22), lp(wA + ' : ' + wB, 12), lp(ph, 33), lp(r.fights.reduce((x, f) => x + f.aL, 0) + ' / ' + r.fights.reduce((x, f) => x + f.bL, 0), 24),
    lp(Math.round(shipsA.dDeck) + ' / ' + Math.round(shipsB.dDeck), 22), lp(Math.round(shipsA.got) + ' / ' + Math.round(shipsB.got), 17), lp(r.ff ? r.ff[1] + ' (' + r.ff[2] + ' %)' : '—', 16), '   ', (r.intercept.match(/сбито всего (\d+ \([\d,]+ %\))/) || [, '—'])[1]);
  // аномалии: всухую, слишком короткий / длинный бой, много урона по своим, оружие без урона, окупаемость вне 0,3…3
  const n = r.fights.length;
  if (n && (wA === n || wB === n)) anom.push(nm + ': ' + (wA === n ? 'А' : 'Б') + ' выигрывает все ' + n + ' боёв');
  if (r.phase && num(r.phase[1]) < 60) anom.push(nm + ': бой короче минуты (медиана ' + r.phase[1] + ' с)');
  if (r.phase && num(r.phase[4]) >= 850) anom.push(nm + ': бой доходит до предела времени (до ' + r.phase[4] + ' с)');
  if (r.ff && num(r.ff[2]) > 10) anom.push(nm + ': по своим ' + r.ff[2] + ' % урона по палубам');
  for (const [k, v] of Object.entries(r.w6a)) if (/^0 /.test(v.deck) && /^0 /.test(v.craft || '0 ') && String(v.down).trim() === '0') anom.push(nm + ': ' + k + ' — ни урона кораблям, ни аппаратам');
  for (const [k, v] of Object.entries(r.pay)) { const p = String(v).split('/').map(num); if (p.length === 2 && isFinite(p[1]) && (p[1] > 3 || p[1] < 0.3)) anom.push(nm + ': окупаемость ' + k + ' — ' + v + ' (весь урон с боезапасом на 1 000 крипты вне 0,3…3)'); }
}
Q('');
Q('ПО ПАРАМ — урон по видам оружия (в палубы кораблей врага / по аппаратам), окупаемость с боезапасом (в палубы / весь урон на 1 000 крипты), гибель, ракеты по классам');
for (const r of rows) { const [a, b, sep] = r.P;
  Q('   ', KIND[a].name, ' × ', KIND[b].name, sep ? ' (близко)' : '', ':');
  for (const [k, v] of Object.entries(r.w6a)) Q('      ', pad(k, 27), ' в палубы ', lp(v.deck, 16), ', по аппаратам ', lp(v.craft, 16), ', сбито ракет ', lp(v.down, 4), ', окупаемость ', r.pay[k] || '—');
  Q('      гибель: ', r.why || '—');
  for (const m of r.mis) Q('      ', m);
}
Q('');
Q('АНОМАЛИИ (автоматически: всухую, бой короче минуты или до предела, по своим > 10 %, оружие без урона, окупаемость вне 0,3…3)');
if (!anom.length) Q('   нет'); else for (const x of anom) Q('   — ', x);
const out = path.join(ROOT, 'docs', 'Замеры', new Date().toLocaleDateString('sv') + '-бой-матрица' + (TAG ? '-' + TAG : '') + '.txt');
fs.writeFileSync(out, L.join('\n') + '\n');
process.stderr.write('\nзаписано: ' + path.relative(ROOT, out) + '\n');
