#!/usr/bin/env node
// МОДУЛИ КОРАБЛЯ — ТАБЛИЦА ИЗ КОДА ИГРЫ (слово пользователя 2026-12-30: «сохрани таблицу, чтоб потом не искать»). Масса — сумма параметров роли «масса»
// таблицы влияния (data/parts.json, как в shipTotals), места на палубе — partSlotSize, прочность в бою — partDurability (шкала степени, свои числа — durT).
// Ничего не подбирает: печатает то, что считает игра.
//   node tools/modules-table.js            — записать docs/Модули корабля.md
//   node tools/modules-table.js --ship "Баржа Вольная"   — характеристики сборки
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'docs', 'Модули корабля.md');
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame(), tbl = G.__tbl;
const mass = (k, t) => { let m = 0; for (let i = 0; i < G.PARAM_SLOTS; i++) { const p = G.slotParam(tbl, k, i); if (p && p.role === 'mass') m += G.slotValue(tbl, k, i, t) || 0; } return m; };
const n = v => Math.round(v).toLocaleString('ru-RU'), n2 = v => (Math.round(v * 100) / 100).toLocaleString('ru-RU');
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const ship = arg('--ship');
if (ship) {
  const d = G.findDesign(ship); if (!d || d.name !== ship) { console.log('нет сборки «' + ship + '»'); process.exit(1); }
  const t = G.shipTotals(tbl, d), D = G.Colony.deckDurs({ design: d.name }), st = G.flightStats ? G.flightStats(d) : null;
  const L = [];
  L.push(d.name + (d.task ? ' — ' + d.task : '') + ' · ' + (t.clsName || '') + ', палуб ' + d.decks.length + ', модулей ' + t.modules + ', мест занято ' + G.designUsedSlots(d) + ' из ' + G.designSlots(d));
  L.push('Палубы (ряд:столбец · сектор · модули · прочность в бою):');
  for (const dk of d.decks) { const k = dk[0] + ':' + dk[1], x = D.find(y => y.key === k);
    L.push('  ' + k + ' · ' + G.SECTOR_NAMES[G.deckSector(dk[0], dk[1])] + ' · ' + (dk[2] || []).join(', ') + ' · ' + (x ? x.dur : 0)); }
  L.push('Масса ' + n(t.mass) + ' т (корпус ' + n(d.decks.length * G.deckMass()) + ' т) · тяга ' + n(t.thrust) + ' · разгон ' + n2(t.accel) + ' ед./с² · поворот ' + n2(t.turnRate) + ' °/с');
  L.push('Прочность в бою (сумма палуб) ' + n(D.reduce((a, x) => a + x.dur, 0)) + ' · по таблице влияния ' + n(t.durability));
  L.push('Энергия: выработка ' + n(t.energyGen) + ' · пассивное ' + n(t.energyPassive) + ' · активное ' + n(t.energyActive) + ' · запас батарей ' + n(t.battery));
  L.push('Трюм ' + n(G.cargoCapacity(d)) + ' · жизнеобеспечение ' + n(t.lifeSupport) + ' · радар ' + n(t.range) + ' · дальность огня ' + n(t.fireRange));
  L.push('Модули: ' + Object.entries(t.count).map(([k, c]) => ((G.SHIP_PART[k] || {}).name || k) + ' × ' + c).join(', '));
  console.log(L.join('\n'));
} else {
  const rows = G.SHIP_PARTS.map(p => { const k = p.key, T = [1, 2, 3];
    return '| ' + (p.name || k) + ' `' + k + '` | ' + T.map(t => n(mass(k, t))).join(' / ') + ' | ' + T.map(t => G.partSlotSize(t, k)).join(' / ') + ' | ' + T.map(t => G.partDurability(k, t)).join(' / ') + ' |'; });
  const md = `# Модули корабля

Сгенерировано из кода игры: \`node tools/modules-table.js\` (${new Date().toISOString().slice(0, 10)}). Не править руками — перезапустить инструмент после
правки данных. Масса — сумма параметров роли «масса» таблицы влияния (\`data/parts.json\`); места на палубе — обычная палуба ${G.DECK_SLOTS}, цитадель
${G.CITADEL_SLOTS}; прочность — то, что модуль даёт палубе в бою (шкала степени \`DUR_RANGE\`, свои числа модуля — \`durT\` в \`js/data.js\`).

Корпус: каждая палуба — **${n(G.deckMass())} т**.

| Модуль | Масса, т (1 / 2 / 3 ур.) | Места на палубе (1 / 2 / 3 ур.) | Прочность в бою (1 / 2 / 3 ур.) |
|---|---|---|---|
${rows.join('\n')}

Характеристики сборки: \`node tools/modules-table.js --ship "Имя сборки"\`.
`;
  fs.writeFileSync(OUT, md); console.log('записано: ' + path.relative(ROOT, OUT) + ' (' + rows.length + ' модулей)');
}
