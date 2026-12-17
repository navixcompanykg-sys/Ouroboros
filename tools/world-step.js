// ШАГ ПРОГОНА МИРА С ПОЛНЫМ ОТЧЁТОМ — одна команда (просьба пользователя 2026-12-17: «чтоб не было проблем, большой скрипт
// прогона сохрани, чтоб всегда полный отчёт»). Правила прогона и что меряем — ТЗ §9 (docs/ТЗ/Прогоны.md).
// Своих расчётов игры нет: гоняет tools/colony.js (настоящий код), потом читает сохранения и текст прогона.
//
//   node tools/world-step.js <метка> [--from=<сохранение>] [--base=<сохранение для сравнения>] [--ticks=2880] [--days=20]
//   [--report=<вывод уже сделанного прогона>] — без прогона, только собрать отчёт
//
// --from — продолжить с сохранения (шаг 20→40 и дальше); без него — мир с нуля (0→20).
// --base — с чем сравнивать; по умолчанию — то же, что --from, а без него — эталон docs/Замеры/база/*.save.json.
// Пишет: tools/.world-save-<метка>.json (сохранение конца шага), docs/Замеры/<дата>-<метка>.txt (вывод прогона + полный отчёт).
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const label = argv.find(a => !a.startsWith('--'));
if (!label) { console.error('нужна метка: node tools/world-step.js <метка> [--from=…] [--base=…] [--ticks=2880]'); process.exit(1); }
const opt = (n, d) => { const a = argv.find(x => x.startsWith('--' + n + '=')); return a ? a.slice(n.length + 3) : d; };
const ticks = +opt('ticks', +opt('days', 20) * 144);
const from = opt('from', null);
const baseDir = path.join(ROOT, 'docs/Замеры/база');
const etalon = fs.existsSync(baseDir) ? fs.readdirSync(baseDir).filter(f => f.endsWith('.save.json')).map(f => path.join(baseDir, f))[0] : null;
const base = opt('base', from || etalon);
const date = new Date().toISOString().slice(0, 10);
const save = path.join(ROOT, 'tools/.world-save-' + label + '.json');
const report = path.join(ROOT, 'docs/Замеры', date + '-' + label + '.txt');

// 1. ПРОГОН — всегда общий мир: 12 колоний NPC и 12 торговцев такт в такт, галактика 2, путевые листы «нужда».
const args = ['tools/colony.js', '--world', '--shared', '--gseed=2', '--route=need', '--ticks=' + ticks, '--wsave=' + save];
if (from) args.push('--wload=' + from);
console.log('прогон: node ' + args.join(' '));
// --report=<файл вывода> — не гонять, а дособрать отчёт к уже сделанному шагу (сохранение — tools/.world-save-<метка>.json).
const only = opt('report', null);
if (only) fs.copyFileSync(path.resolve(only), report);
else {
  const out = fs.openSync(report, 'w');
  const r = spawnSync('node', args, { cwd: ROOT, stdio: ['ignore', out, out] });
  fs.closeSync(out);
  if (r.status !== 0) { console.error('прогон упал, код ' + r.status + ' — см. ' + report); process.exit(r.status || 1); }
}

// 2. ПОЛНЫЙ ОТЧЁТ — дописывается в тот же файл.
const text = fs.readFileSync(report, 'utf8');
const lines = [];
const P = s => lines.push(s);
const num = x => +String(x).replace(/\D/g, '');
const fmt = v => Math.round(v).toLocaleString('ru-RU').replace(/ |,/g, ' ');
P('\n\n# ПОЛНЫЙ ОТЧЁТ ШАГА «' + label + '» (tools/world-step.js, ТЗ §9)');
P('Шаг: ' + (from ? 'с ' + path.relative(ROOT, from) : 'мир с нуля') + ', тактов ' + ticks + ' (' + ticks / 144 + ' сут); сохранение ' + path.relative(ROOT, save) + '.');
P('Сравнение: «было» — ' + (base ? path.relative(ROOT, base) : 'нет') + ', «стало» — конец шага.\n');

// 2а. Сводная таблица колоний и станций (tools/world-stats.js).
const ws = spawnSync('node', ['tools/world-stats.js'].concat(base ? ['было=' + base] : [], ['стало=' + save]), { cwd: ROOT, encoding: 'utf8' });
P(ws.stdout || ws.stderr);

// 2б. Числа, которых нет в сохранении колонии: выброс, улучшения шахт, торговля, SOS, реакторы — из сохранений и текста.
const S = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const waste = d => { const W = {}; for (const sl of d.slots) for (const [k, v] of Object.entries((sl.alive.state.col.waste) || {})) if (typeof v === 'number') W[k] = (W[k] || 0) + v; return W; };
const mineUps = d => { let n = 0; for (const sl of d.slots) for (const b of sl.alive.state.col.buildings || []) if (/^mine/.test(b.kind) && !b.dead && (b.lvl || 1) > 1) n++; return n; };
const reactors = d => d.slots.reduce((a, sl) => a + (sl.alive.state.col.buildings || []).filter(b => b.kind === 'reactor' && !b.dead).length, 0);
const tradeOf = t => { const m = t.match(/ИТОГО: оборот ([\d\s ]+?) крипты \(продано на ([\d\s ]+?) —[^,]*?, куплено на ([\d\s ]+?) —/);
  return m ? { turnover: num(m[1]), sold: num(m[2]), bought: num(m[3]) } : { turnover: 0, sold: 0, bought: 0 }; };
const after = S(save), before = base ? S(base) : null;
const wA = waste(after), wB = before ? waste(before) : {};
const wF = from ? waste(S(from)) : {};   // «за шаг» — от начала шага (--from), а не от «было»
const tot = o => Object.values(o).reduce((a, b) => a + b, 0);
const top = o => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => k + ' ' + fmt(v)).join(', ');
const tr = tradeOf(text);
const sos = (text.match(/ЭПИЗОДЫ SOS: (\d+)/) || [])[1];
P('## Сверх сводки\n');
P('| Показатель | было | стало |');
P('|---|---|---|');
P('| Выброшено сырья с начала мира | ' + (before ? fmt(tot(wB)) : '—') + ' | ' + fmt(tot(wA)) + ' (' + top(wA) + ') |');
P('| Выброшено за шаг | — | ' + fmt(tot(wA) - tot(wF)) + ' |');
P('| Шахт выше 1 уровня | ' + (before ? mineUps(before) : '—') + ' | ' + mineUps(after) + ' |');
P('| Реакторов | ' + (before ? reactors(before) : '—') + ' | ' + reactors(after) + ' |');
P('| Оборот торговцев с начала мира | — | ' + fmt(tr.turnover) + ' |');
P('| Торговцы продали колониям / купили у них | — | ' + fmt(tr.sold) + ' / ' + fmt(tr.bought) + ' |');
P('| Эпизодов SOS за шаг | — | ' + (sos || '0') + ' |');
for (const k of ['ВАХТЫ:', 'НАСЕЛЕНИЕ И ПИЩА', 'УЛУЧШЕНИЯ АВТОСТРОЙКОЙ']) { const m = text.split('\n').find(l => l.startsWith(k)); if (m) P('\n' + m); }
fs.appendFileSync(report, lines.join('\n') + '\n');
console.log('готово: ' + path.relative(ROOT, report));
