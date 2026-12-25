// СВОДНЫЕ ЧИСЛА ПО ВСЕМ КОЛОНИЯМ МИРА — среднее, минимум, максимум (просьба пользователя 2026-12-10:
// «подробный отчёт по средним, минимальным и максимальным показателям по всем колониям в сумме»).
// Читает сохранения прогона мира (tools/colony.js --world --wsave) и ставит их рядом столбцами.
// Своих расчётов игры нет — только статистика по тому, что записал прогон.
//   node tools/world-stats.js метка=файл.save.json [метка=файл …] > отчёт.md
const fs = require('fs');
const runs = process.argv.slice(2).map(a => { const i = a.indexOf('='); return { name: a.slice(0, i), f: JSON.parse(fs.readFileSync(a.slice(i + 1), 'utf8')) }; });
const DAY = 144;
const fmt = v => v == null || !isFinite(v) ? '—' : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('ru-RU').replace(/,/g, ' ') : (Math.round(v * 10) / 10).toString().replace('.', ',');
const stat = xs => { xs = xs.filter(x => x != null && isFinite(x)); if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b); return { n: xs.length, avg: xs.reduce((a, b) => a + b, 0) / xs.length, min: s[0], max: s[s.length - 1], med: s[Math.floor((s.length - 1) / 2)] }; };
const cell = st => st ? fmt(st.avg) + ' · ' + fmt(st.min) + '…' + fmt(st.max) + (st.n ? ' (' + st.n + ')' : '') : '—';

const data = runs.map(r => {
  const lives = [].concat(...r.f.slots.map(s => s.lives));
  const alive = lives.filter(L => L.died == null);
  const age = L => ((L.died == null ? L.end : L.died) - L.born) / DAY;
  const mile = (L, k) => L.miles && L.miles[k] != null ? (L.miles[k] - L.born) / DAY : null;
  const det = L => L.detail || {};
  const sumObj = o => Object.values(o || {}).reduce((a, b) => a + b, 0);
  const nBld = L => sumObj(Object.fromEntries(Object.entries(det(L).buildings || {}).map(([k, v]) => [k, v.length])));
  const trShips = t => [t.ship, t.ship2, t.rescue].concat((t.station || {}).fleet || [], t.prizes || []).filter(Boolean);
  const count = (L, k) => ((det(L).buildings || {})[k] || []).length;
  return { name: r.name, lives, alive, rows: {
    'Жизней всего': { v: lives.length },
    'Смертей': { v: lives.length - alive.length },
    'Живых к концу': { v: alive.length },
    'Дошли до космодрома (все жизни)': { v: lives.filter(L => mile(L, 'port') != null).length },
    'Дошли до научного центра (все жизни)': { v: lives.filter(L => mile(L, 'science') != null).length },
    'Возраст погибших, сут': { s: stat(lives.filter(L => L.died != null).map(age)) },
    'Майнинг-ферма, сут от рождения': { s: stat(lives.map(L => mile(L, 'mfarm'))) },
    'Компоненты на космодром, сут': { s: stat(lives.map(L => mile(L, 'comps'))) },
    'Космодром, сут от рождения': { s: stat(lives.map(L => mile(L, 'port'))) },
    'Производство 2 ур., сут': { s: stat(lives.map(L => mile(L, 'prod2'))) },
    'Научный центр, сут': { s: stat(lives.map(L => mile(L, 'science'))) },
    '— живые к концу —': { h: true },
    'Население': { s: stat(alive.map(L => L.pop)) },
    'Население, максимум за жизнь': { s: stat(alive.map(L => L.maxPop)) },
    'Работники / места': { s: stat(alive.map(L => det(L).jobs ? det(L).workers / det(L).jobs * 100 : null)), unit: '%' },
    // ЛЮДИ И ПИЩА (просьба пользователя 2026-12-19: «уровень безработицы не вижу») — средние за последние сутки (L.labor)
    'Безработных всего, из жителей': { v: (() => { const A = alive.filter(L => L.labor), j = A.reduce((a, L) => a + L.labor.jobless, 0), n = A.reduce((a, L) => a + L.labor.pop, 0); return Math.round(j) + ' из ' + n + ' (' + (n ? Math.round(j / n * 100) : 0) + ' %)'; })() },
    'Безработных в колонии': { s: stat(alive.map(L => L.labor ? L.labor.jobless : null)) },
    'Мест в куполах занято': { s: stat(alive.map(L => det(L).domeCap ? L.pop / det(L).domeCap * 100 : null)), unit: '%' },
    'Рост купола в сутки (сытый)': { s: stat(alive.map(L => det(L).grow1)) },
    'Вахтовиков в вахтах всего': { v: alive.reduce((a, L) => a + (L.subs || []).reduce((x, S) => x + (S.pop || 0), 0), 0) },
    'Запас пищи, суток': { s: stat(alive.map(L => L.labor ? L.labor.foodDays : null)) },
    'Пища на складе (в штуках 1 ур.)': { s: stat(alive.map(L => { const C = det(L).comp || {}; return (C.food1 || 0) + (C.food2 || 0) * 8 / 3 + (C.food3 || 0) * 8; })) },
    'Загрузка ферм': { s: stat(alive.map(L => L.labor && L.labor.farmLoad != null ? L.labor.farmLoad * 100 : null)), unit: '%' },
    'Загрузка производств': { s: stat(alive.map(L => det(L).prodLoad != null ? det(L).prodLoad * 100 : null)), unit: '%' },
    'Энергии зданиям хватает': { s: stat(alive.map(L => det(L).enNeed ? det(L).enGot / det(L).enNeed * 100 : null)), unit: '%' },
    'Батарей 1 ур. на складе': { s: stat(alive.map(L => (det(L).comp || {}).energy1 || 0)) },
    'Буров 1 ур. на складе': { s: stat(alive.map(L => (det(L).comp || {}).equip1 || 0)) },
    'Зданий': { s: stat(alive.map(nBld)) },
    'Шахт и культиваторов': { s: stat(alive.map(L => ['mine_s', 'mine_c', 'mine_e', 'mine_b'].reduce((a, k) => a + count(L, k), 0))) },
    'Куполов': { s: stat(alive.map(L => count(L, 'dome'))) },
    'Майнинг-ферм': { s: stat(alive.map(L => count(L, 'mfarm'))) },
    'Ферм': { s: stat(alive.map(L => count(L, 'farm'))) },
    'Производств': { s: stat(alive.map(L => count(L, 'prod'))) },
    'Кораблей во флоте': { s: stat(alive.map(L => (det(L).fleet || []).filter(x => !/†/.test(x)).length)) },
    'Постоянных маршрутов': { s: stat(alive.map(L => det(L).lines)) },
    'Вахт': { s: stat(alive.map(L => det(L).subs)) },
    'Крипта': { s: stat(alive.map(L => L.crypto)) },
    'Токсичность': { s: stat(alive.map(L => det(L).tox)) },
    'Реголит на складе': { s: stat(alive.map(L => (det(L).stock || {}).regolith || 0)) },
    'Осмирид на складе': { s: stat(alive.map(L => (det(L).stock || {}).osmirid || 0)) },
    'Криолёд на складе': { s: stat(alive.map(L => (det(L).stock || {}).cryo || 0)) },
    'Водород на складе': { s: stat(alive.map(L => (det(L).stock || {}).hydrogen || 0)) },
    'Вода на складе': { s: stat(alive.map(L => (det(L).stock || {}).water || 0)) },
    'Биомасса на складе': { s: stat(alive.map(L => (det(L).stock || {}).biomass || 0)) },
    'Компонентов на складе (штук)': { s: stat(alive.map(L => sumObj(det(L).comp))) },
    'Сносов за долги (все жизни)': { s: stat(lives.map(L => L.demolished || 0)) },
    // СТАНЦИИ И ТОРГОВЦЫ (просьба пользователя 2026-12-17: «по ним нет данных в прогоне») — из r.f.traders, только читает
    '— торговцы и их станции —': { h: true },
    'Торговцев': { v: (r.f.traders || []).length },
    'Крипта торговца': { s: stat((r.f.traders || []).map(t => t.crypto)) },
    'Кораблей у торговцев (живых)': { v: (r.f.traders || []).reduce((a, t) => a + trShips(t).filter(x => !x.dead).length, 0) },
    'Из них в SOS': { v: (r.f.traders || []).reduce((a, t) => a + trShips(t).filter(x => !x.dead && x.sos).length, 0) },
    'Погибших кораблей торговцев': { v: (r.f.traders || []).reduce((a, t) => a + trShips(t).filter(x => x.dead).length, 0) },
    'Станций с вахтой': { v: (r.f.traders || []).filter(t => t.station && (t.station.pop || 0) > 0).length },
    'Вахта станции, жителей': { s: stat((r.f.traders || []).filter(t => t.station).map(t => t.station.pop || 0)) },
    'Построек на станции': { s: stat((r.f.traders || []).filter(t => t.station).map(t => (t.station.buildings || []).filter(b => !b.dead).length)) },
    // КОРАБЛИ СТАНЦИЙ (просьба пользователя 2026-12-18) — флот снабжения (station.fleet) и полученное с верфей (stats.shipsGot)
    'Кораблей у станции': { s: stat((r.f.traders || []).filter(t => t.station).map(t => (t.station.fleet || []).filter(x => !x.dead).length)) },
    'Кораблей станций всего, по сборкам': { v: (() => { const m = {}; let n = 0; for (const t of r.f.traders || []) for (const x of (t.station || {}).fleet || []) if (!x.dead) { n++; m[x.design] = (m[x.design] || 0) + 1; }
      return n + (n ? ' (' + Object.entries(m).map(([k, v]) => k + ' ' + v).join(', ') + ')' : ''); })() },
    'Кораблей получено торговцами с верфей': { v: (r.f.traders || []).reduce((a, t) => a + ((t.stats || {}).shipsGot || 0), 0) },
    'Построек станций всего, по видам': { v: (() => { const m = {}; let n = 0; for (const t of r.f.traders || []) for (const b of (t.station || {}).buildings || []) if (!b.dead) { n++; m[b.kind] = (m[b.kind] || 0) + 1; }
      return n + (n ? ' (' + Object.entries(m).map(([k, v]) => k + ' ' + v).join(', ') + ')' : ''); })() },
    'Паёк на складе станции (отдельный счёт)': { s: stat((r.f.traders || []).filter(t => t.station).map(t => t.station.food || 0)) },
    'Пища на станции (в штуках 1 ур.)': { s: stat((r.f.traders || []).filter(t => t.station).map(t => { const C = t.station.comp || {}; return (C.food1 || 0) + (C.food2 || 0) * 8 / 3 + (C.food3 || 0) * 8; })) },
    'Склад станции, сырья': { s: stat((r.f.traders || []).filter(t => t.station).map(t => sumObj(t.station.stock))) },
    // СЧЁТЧИК ПОКУПОК КОРАБЛЕЙ (просьба пользователя 2026-12-22)
    ...(() => { const M = ((r.f.exchange || {}).stats || {}).ships || { n: 0, sum: 0, who: {}, by: {} }, n0 = v => Math.round(v).toLocaleString('ru'), w = k => { const x = M.who[k] || { n: 0, sum: 0 }; return x.n + ' на ' + n0(x.sum); };
      return { 'Кораблей куплено у банка': { v: M.n }, 'Сумма покупок кораблей у банка': { v: n0(M.sum) }, '… колонии / торговцы / станции': { v: w('col') + ' / ' + w('trader') + ' / ' + w('station') },
        '… по сборкам': { v: Object.entries(M.by).map(([k, x]) => k + ' ' + x.n + ' на ' + n0(x.sum)).join(', ') || 'нет' },
        'Заказов торговцев на верфях колоний, сумма': { v: (r.f.traders || []).reduce((a, t) => a + ((t.stats || {}).orders || 0), 0) + ' на ' + n0((r.f.traders || []).reduce((a, t) => a + ((t.stats || {}).shipsPaid || 0), 0)) } }; })(),
    'Лотов на общей бирже': { v: ((r.f.exchange || {}).lots || []).length },
  } };
});

console.log('# Сводка мира: среднее · мин…макс (число колоний)\n');
console.log('Источники: ' + runs.map((r, i) => r.name).join(' | ') + '. Прогон `tools/colony.js --world --gseed=2 --ticks=8640 --route=need` — 12 колоний, 60 суток. Собрано `node tools/world-stats.js`.\n');
console.log('| Показатель | ' + data.map(d => d.name).join(' | ') + ' |');
console.log('|---|' + data.map(() => '---').join('|') + '|');
for (const k of Object.keys(data[0].rows)) {
  if (data[0].rows[k].h) { console.log('| **' + k.replace(/—/g, '').trim() + '** |' + data.map(() => '').join(' |') + ' |'); continue; }
  console.log('| ' + k + ' | ' + data.map(d => { const x = d.rows[k]; return x.v != null ? String(x.v) : cell(x.s) + (x.unit && x.s ? ' ' + x.unit : ''); }).join(' | ') + ' |');
}
// Причины гибели
console.log('\n## Причины гибели (последняя убыль населения)\n');
const causes = new Set(); data.forEach(d => d.lives.forEach(L => L.cause && causes.add(L.cause)));
console.log('| Причина | ' + data.map(d => d.name).join(' | ') + ' |'); console.log('|---|' + data.map(() => '---').join('|') + '|');
for (const c of causes) console.log('| ' + c + ' | ' + data.map(d => d.lives.filter(L => L.cause === c).length).join(' | ') + ' |');
console.log('\n## Корень гибели (первый снос за долги — чего не хватило)\n');
const roots = new Set(); const rootOf = L => L.died == null ? null : L.root ? L.root.split(' (')[0] : 'сносов не было';
data.forEach(d => d.lives.forEach(L => rootOf(L) && roots.add(rootOf(L))));
console.log('| Корень | ' + data.map(d => d.name).join(' | ') + ' |'); console.log('|---|' + data.map(() => '---').join('|') + '|');
for (const c of roots) console.log('| ' + c + ' | ' + data.map(d => d.lives.filter(L => rootOf(L) === c).length).join(' | ') + ' |');
