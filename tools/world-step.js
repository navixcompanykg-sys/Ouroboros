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
// СУБКОЛОНИИ (слово пользователя 2026-12-19: «раньше вахты развивались в автономные субколонии — сейчас этот показатель не видим») —
// из сохранений, одинаково для «было» и «стало». Автономная — выросла и под своим куполом (Colony.selfStand).
const subs = sv => { const o = { all: 0, out: 0, settle: 0, dau: 0, dome: 0, port: 0, fleet: 0, zd: 0, pop: 0, hands: 0, task: 0, kids: 0, from: 0, to: 0 };
  for (const s of sv.slots) { const a = s.alive && s.alive.state; if (!a) continue; const c = a.col;
    for (const k in c.fromSubs || {}) o.from += c.fromSubs[k]; for (const k in c.toSubs || {}) o.to += c.toSubs[k];
    for (const x of Object.values(a.subs || {})) { if (x.station) continue; const L = (x.buildings || []).filter(b => !b.dead), dome = L.some(b => b.kind === 'dome'); o.all++; o.zd += L.length; o.pop += x.pop || 0;
      if (x.daughter) o.dau++; if (x.grown != null && x.settle != null) o.settle++; if (x.grown == null && !x.daughter) o.out++; if (x.grown != null && dome) o.dome++; if (!(x.pop > 0)) o.hands++;
      if (L.some(b => b.kind === 'port')) o.port++; o.fleet += (x.fleet || []).filter(y => !y.dead).length; if (x.bankTask || x.bankN) o.task += x.bankN || 1; o.kids += (x.subs || []).length; } }
  return o; };
{ const A = subs(after), B = before ? subs(before) : null, row = (n, f) => P('| ' + n + ' | ' + (B ? f(B) : '—') + ' | ' + f(A) + ' |');
  row('Субколоний живых: всего (вахты / посёлки / дочерние)', o => o.all + ' (' + o.out + ' / ' + o.settle + ' / ' + o.dau + ')');
  row('Субколоний автономных (выросли, есть купол)', o => o.dome);
  row('Субколоний без жителей', o => o.hands);
  row('Зданий в субколониях: всего / на одну', o => o.zd + ' / ' + (o.all ? (o.zd / o.all).toFixed(1) : 0));
  row('Жителей в субколониях', o => o.pop);
  row('Субколоний с космодромом / своих кораблей / своих вахт', o => o.port + ' / ' + o.fleet + ' / ' + o.kids);
  row('Заданий банка открыто автономными субколониями', o => o.task);
  row('Метрополии отправили субколониям / получили от них, ед.', o => o.to || o.from ? fmt(o.to) + ' / ' + fmt(o.from) : 'не считалось'); }
P('| Торговцы продали колониям / купили у них | — | ' + fmt(tr.sold) + ' / ' + fmt(tr.bought) + ' |');
// ТОРГОВЛЯ, ЗАДАНИЯ, СПАСЕНИЕ — из текста прогона; «было» — из отчёта базы (--basereport=…; у эталона он назван в docs/Замеры/база/отчёт.txt)
const refFile = path.join(baseDir, 'отчёт.txt');
const lab = base && (path.basename(base).match(/^\.world-save-(.+)\.json$/) || [])[1];
const baseRep = opt('basereport', base === etalon && fs.existsSync(refFile) ? path.join(ROOT, 'docs/Замеры', fs.readFileSync(refFile, 'utf8').trim())
  : lab ? (fs.readdirSync(path.join(ROOT, 'docs/Замеры')).filter(f => f.endsWith('-' + lab + '.txt')).map(f => path.join(ROOT, 'docs/Замеры', f))[0] || null) : null);
const tB = baseRep && fs.existsSync(baseRep) ? fs.readFileSync(baseRep, 'utf8') : '';
const pick = (t, re) => { const m = t.match(re); return m ? m.slice(1).map(x => x.trim()).join(' / ') : '—'; };
const N = '([\\d \\u00a0\\u202f-]+)', R = (...x) => new RegExp(x.join(N));
for (const [name, re] of [
  ['Оборот торговцев', R('ИТОГО: оборот ', ' крипты')],
  ['Прибыль от перепродажи', R('ИТОГО: оборот .*?перепродажа ', ',')],
  ['Накопано торговцами', R('ИТОГО: оборот .*?накопано ', ',')],
  ['Задания банка: открыто / выполнено / доставок', R('ЗАДАНИЯ БАНКА ИГРЫ за прогон: открыто ', ', выполнено ', ', доставок ', ',')],
  ['Выплачено банком', R('доставок [^,]*, выплачено ', '(?: ·|\\n)')],
  ['Прибыль торговцев и колоний с заданий', /\n    ВСЕГО \|(?:[^|]*\|){6}([^|]*)\|/],
  ['Колонии купили у торговцев: сделок / на сумму', R('ПОКУПКИ КОЛОНИЙ У ТОРГОВЦЕВ: сделок ', ' на ', ' у ')],
  ['Биржа: выставлено лотов / выкуплено сделок', R('ОБЩАЯ БИРЖА: выставлено лотов ', ' \\([^)]*\\), выкуплено сделок ', ' ')],
  ['Основано вахт / выросли в колонию / в посёлок', R('ВАХТЫ: основано ', ' .*?выросли в колонию ', ' · вахтовых посёлков ', ' ·')],
  ['Субколоний живут сами / с космодромом / 3-го порядка', R('живут сами \\(автономия\\) ', ' · с космодромом ', ' ·.*?3-го порядка \\(основаны вахтой\\) ', '(?:\\D|$)')],
  ['Свободная мощность ферм, наборов за такт', /свободная мощность ферм ([\d.]+)/],
  ['Спасено: пищей / тросом', R('СПАСАТЕЛИ: .*?ЖО своим ', ' · трос ', ' ·')],
  ['Угнано спасателями / опоздали', R('СПАСАТЕЛИ: .*?угнано новым экипажем ', ', .*?опоздали ', '(?:\\D|$)')],
  ['Эпизодов SOS', R('ЭПИЗОДЫ SOS: ', '(?:\\D|$)')],
]) P('| ' + name + ' | ' + pick(tB, re) + ' | ' + pick(text, re) + ' |');
for (const k of ['ВАХТЫ:', 'НЕЗАВИСИМОСТЬ ВАХТ', 'НАСЕЛЕНИЕ И ПИЩА', 'УЛУЧШЕНИЯ АВТОСТРОЙКОЙ']) { const m = text.split('\n').find(l => l.startsWith(k)); if (m) P('\n' + m); }
// ПУТЬ К НАУЧНОМУ ЦЕНТРУ И К ПОРТАЛУ — след вех (trace в сохранении, tools/colony.js traceVeha): когда сменился шаг и чего не хватает.
if ((after.trace || []).length) {
  const T = after.trace, ids = [...new Set(T.map(x => x.id))], last = {}; for (const x of T) last[x.id] = x;
  for (const [title, pre] of [['ПУТЬ КОЛОНИЙ К НАУЧНОМУ ЦЕНТРУ', 'к'], ['ПУТЬ СТАНЦИЙ К ПОРТАЛУ', 'ст']]) {
    P('\n## ' + title + '\n'); P('| Кто | шаги (сутки начала) | сейчас нужно: есть / свободно / надо · приход / расход в сутки | мешает |'); P('|---|---|---|---|');
    for (const id of ids.filter(i => i.startsWith(pre))) { const R = T.filter(x => x.id === id), st = []; let p = null;
      for (const x of R) if (x.step !== p) { st.push((x.step || '—') + (x.next && x.next !== x.step ? '→' + x.next : '') + ' (' + x.day + ')'); p = x.step; }
      const x = last[id], nd = Object.entries(x.need || {}).filter(([, v]) => (v.free != null ? v.free : v.have) < v.need).map(([k, v]) => k + ' ' + v.have + (v.free != null ? ' / ' + v.free : '') + ' / ' + v.need + (v.in != null ? ' · ' + v.in + ' / ' + v.out : ''));
      P('| ' + id + ' | ' + st.join(' → ') + ' | ' + (nd.join('; ') || 'всё есть') + ' | ' + (x.err || x.stop || '—') + ' |'); } }
}
fs.appendFileSync(report, lines.join('\n') + '\n');
console.log('готово: ' + path.relative(ROOT, report));
