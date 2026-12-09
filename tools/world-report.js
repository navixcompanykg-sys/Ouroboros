#!/usr/bin/env node
// ПОЛНАЯ СВОДКА ПО КОЛОНИЯМ (просьба пользователя 2026-12-09: «нужна будет полная сводка всей информации
// по колониям»). Читает итог прогона мира (`tools/colony.js --world ... --json=файл`) и пишет Markdown:
// по каждой ячейке мира — все жизни, у живой колонии — здания с уровнями, склад, компоненты, экология,
// жители и безработные, пища, флот, вахты, улучшения. Своих расчётов нет — только то, что посчитал прогон.
//   node tools/world-report.js tools/.world-70.json [tools/.world-40.json] > "docs/Сводка колоний.md"
// Второй файл (необязательный) — более ранняя точка того же мира: тогда у живых колоний показан прирост.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const ctx = { console }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/data.js'), 'utf8'), ctx);
const RES = vm.runInContext('RESOURCES', ctx), COMPS = vm.runInContext('COMPONENTS', ctx);
const DAY = 144, day = t => t == null ? '—' : (t / DAY).toFixed(1);
const rawName = k => (RES.find(r => r.key === k) || {}).name || k;
const compName = k => { const c = COMPS.find(x => x.key === k.replace(/\d$/, '')); return c ? c.name + ' ' + k.slice(-1) + ' ур.' : k; };
const BNAME = { mine_s: 'Шахта наземная', mine_c: 'Шахта подводная', mine_e: 'Культиватор подводный', mine_b: 'Культиватор наземный',
  gen: 'Генератор', prod: 'Производство', farm: 'Ферма', mfarm: 'Майнинг-ферма', dome: 'Купол', port: 'Космодром',
  science: 'Научный центр', eco: 'Очистные', station: 'Станция', terraform: 'Терраформирование' };
const STAGES = [['base', 'база'], ['mfarm', 'майнинг-ферма'], ['prod2', 'производство 2 ур.'], ['comps', 'компоненты космодрома'], ['port', 'космодром'], ['science', 'научный центр']];

const [fileNow, fileWas] = process.argv.slice(2);
if (!fileNow) { console.error('нужен файл прогона: node tools/world-report.js tools/.world-70.json [tools/.world-40.json]'); process.exit(1); }
// Принимает и итог --json (массив жизней), и сохранение мира --wsave (slots[].lives).
const readLives = f => { const j = JSON.parse(fs.readFileSync(path.resolve(f), 'utf8')); return Array.isArray(j) ? j : j.slots.flatMap(s => s ? s.lives : []); };
const now = readLives(fileNow);
const was = fileWas ? readLives(fileWas) : null;
const key = L => L.slot + ':' + L.starId + ':' + L.planetIdx;
const before = new Map((was || []).map(L => [key(L), L]));
const end = now[0] && now[0].end != null ? now[0].end : Math.max(...now.map(L => L.died || 0));
const out = [];
const p = s => out.push(s);
const n0 = x => x == null ? '—' : Math.round(x).toLocaleString('ru-RU');
const delta = (a, b) => b == null || a == null ? '' : ' (' + (a - b >= 0 ? '+' : '') + Math.round(a - b).toLocaleString('ru-RU') + ')';

const alive = now.filter(L => L.died == null), dead = now.filter(L => L.died != null);
p('# Сводка колоний');
p('');
p('Источник: `' + path.relative(ROOT, path.resolve(fileNow)) + '`' + (was ? ', сравнение с `' + path.relative(ROOT, path.resolve(fileWas)) + '` (в скобках — прирост)' : '') + '.');
p('Собрано `node tools/world-report.js` из прогона мира `tools/colony.js --world`; своих расчётов нет.');
p('');
p('## Итог');
p('');
p('| | Всего |');
p('|---|---|');
p('| Жизней | ' + now.length + ' |');
p('| Погибло | ' + dead.length + ' |');
p('| Живых к концу | ' + alive.length + ' |');
for (const [k, name] of STAGES) p('| Дошли: ' + name + ' | ' + now.filter(L => L.miles[k] != null).length + ' |');
const A = alive.filter(L => L.detail);
p('| Жителей у живых | ' + A.reduce((a, L) => a + L.detail.pop, 0) + ' |');
p('| Безработных у живых | ' + A.reduce((a, L) => a + Math.max(0, L.detail.pop - L.detail.workers), 0) + ' |');
p('| Крипты у живых | ' + n0(A.reduce((a, L) => a + L.detail.crypto, 0)) + ' |');
p('| Вахт основано | ' + now.reduce((a, L) => a + (L.subs || []).length, 0) + ' |');
p('');
p('## Живые колонии');
p('');
p('| Яч | Планета | Звезда, зона | Гексов | Возраст, сут | Жителей (мест) | Безработных | Зданий | Космодром | Науч. центр | Крипта | Кораблей | Токсичность |');
p('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const L of alive) {
  const d = L.detail || {}, b = before.get(key(L)), bd = b && b.detail;
  p('| ' + [L.slot, L.planet + (L.life ? '' : ' (без жизни)'), L.starType + ', ' + L.zone, L.hexes, day(end - L.born),
    d.pop + ' (' + d.domeCap + ')' + delta(d.pop, bd && bd.pop), Math.max(0, d.pop - d.workers), L.buildings + delta(L.buildings, b && b.buildings),
    day(L.miles.port), day(L.miles.science), n0(d.crypto) + delta(d.crypto, bd && bd.crypto), L.ships, d.tox + ' (база ' + d.toxBase + ')'].join(' | ') + ' |');
}
p('');
for (const L of alive) {
  const d = L.detail || {}, b = before.get(key(L)), bd = b && b.detail;
  p('### Ячейка ' + L.slot + ' — ' + L.planet + ' (' + L.star + ')');
  p('');
  p('- **Планета:** ' + (d.planetType || '?') + ', гексов ' + L.hexes + ', жизнь: ' + (L.life || 'нет') + '; звезда ' + L.starType + ', зона ' + L.zone + '.');
  p('- **Родилась** на ' + day(L.born) + ' сут; вехи: ' + STAGES.map(([k, n]) => n + ' ' + day(L.miles[k])).join(', ') + '.');
  p('- **Жители:** ' + d.pop + ' из ' + d.domeCap + ' мест, работают ' + d.workers + ' (рабочих мест ' + d.jobs + '), безработных ' + Math.max(0, d.pop - d.workers)
    + '; рост сытого купола ' + d.grow1 + ' за такт' + (bd ? '; 30 суток назад — ' + bd.pop + ' жителей' : '') + '.');
  if (L.labor) p('- **Пища:** куполам ' + L.labor.meals.toFixed(1) + ' наборов за такт, фермы ' + (L.farms || '—') + ', загрузка ' + (L.labor.farmLoad == null ? '—' : Math.round(L.labor.farmLoad * 100) + ' %')
    + ', запас ' + (L.labor.foodDays == null ? '—' : L.labor.foodDays.toFixed(1) + ' сут') + ', свободная мощность ' + L.labor.spareSets.toFixed(1) + ' наборов за такт.');
  p('- **Экология:** токсичность ' + d.tox + ' (база планеты ' + d.toxBase + '), радиация ' + d.radiation + '.');
  p('- **Здания (уровни):** ' + Object.entries(d.buildings || {}).map(([k, v]) => (BNAME[k] || k) + ' ×' + v.length + ' [' + v.join(',') + ']').join('; ')
    + (d.sites && d.sites.length ? '; в стройке: ' + d.sites.map(x => (BNAME[x.replace('↑', '')] || x) + (x.endsWith('↑') ? ' (улучшение)' : '')).join(', ') : '') + '.');
  p('- **Улучшения автостройкой:** ' + Object.entries(L.ups || {}).filter(([, v]) => v).map(([k, v]) => k.toLowerCase() + ' ' + v).join(', ') + (Object.values(L.ups || {}).some(v => v) ? '' : 'нет') + '.');
  p('- **Цель стройки:** ' + (d.goal ? (BNAME[d.goal] || d.goal) + (d.upGoal ? ' (улучшение до ' + d.upGoal.lvl + ' ур.)' : '') : 'нет') + '.');
  p('- **Склад:** ' + Object.entries(d.stock || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => rawName(k) + ' ' + n0(v) + delta(v, bd && bd.stock && bd.stock[k])).join(', ') + '.');
  p('- **Компоненты:** ' + (Object.keys(d.comp || {}).length ? Object.entries(d.comp).map(([k, v]) => compName(k) + ' ' + n0(v)).join(', ') : 'нет') + '.');
  p('- **Крипта:** ' + n0(d.crypto) + delta(d.crypto, bd && bd.crypto) + '; кораблей построено ' + L.ships + '; флот: ' + ((d.fleet || []).join(', ') || '—')
    + '; постоянных маршрутов ' + d.lines + '; вахт ' + d.subs + '.');
  for (const x of L.subs || []) p('  - вахта ' + x.key + ' (порядок ' + x.order + '): основана ' + day(x.born) + ', выросла ' + day(x.grown) + ', жителей ' + x.pop
    + ' (макс ' + x.maxPop + '), зданий ' + x.blds + (x.auto ? ', живёт сама' : ', не сама: ' + x.notAuto) + '.');
  p('');
}
p('## Погибшие');
p('');
p('| Яч | Планета | Родилась | Погибла | Прожила | Причина | Корень | Макс. жителей | Космодром |');
p('|---|---|---|---|---|---|---|---|---|');
for (const L of dead) p('| ' + [L.slot, L.planet, day(L.born), day(L.died), day(L.died - L.born), L.cause, L.root || '—', L.maxPop, day(L.miles.port)].join(' | ') + ' |');
p('');
process.stdout.write(out.join('\n') + '\n');
