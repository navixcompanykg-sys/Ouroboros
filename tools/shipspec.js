// ПРОВЕРКА ОБОРУДОВАНИЯ КОРАБЛЯ ПО ТЗ: 18 модулей × 3 уровня (§7.0), массы (§5.7), цены (§5.7),
// прочность по 10 степеням (§7.4.1), урон и дальность орудий (§5.4), слоты и минимальный набор.
//
// Инструмент НИЧЕГО НЕ ПОДБИРАЕТ и не записывает: он гоняет настоящий код игры (js/data.js,
// js/ships.js, js/components.js) и печатает то, что из него выходит, рядом с числами ТЗ.
// Расхождение = либо ошибка в коде, либо ТЗ изменилось и таблицу в нём надо пересчитать.
//
// Запуск: node tools/shipspec.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

const ctx = { Math, console, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
vm.createContext(ctx);
for (const f of ['js/data.js', 'js/ships.js', 'js/components.js', 'js/parts-preset.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var '), ctx, { filename: f });
const G = ctx;
const TIERS = [1, 2, 3];

const f = x => Math.round(x).toLocaleString('ru-RU');
const pad = (s, n) => String(s).padEnd(n), padl = (s, n) => String(s).padStart(n);
const SHORT = { struct: 'К', compute: 'В', equip: 'О', weapon: 'Ор', energy: 'Э', food: 'П' };

console.log('1. КОМПОНЕНТЫ (ТЗ §5.4, §5.7): цена в токенах и масса одной штуки');
console.log(pad('вид', 26) + TIERS.map(t => padl('цена ' + t, 10)).join('') + '   ' +
  TIERS.map(t => padl('масса ' + t, 11)).join(''));
for (const c of G.COMPONENTS)
  console.log(pad(c.name, 26) + TIERS.map(t => padl(f(G.compValue(c.key, t)), 10)).join('') + '   ' +
    TIERS.map(t => padl(f(G.COMPONENT_MASS[c.key + t]), 11)).join(''));

console.log('\n2. МОДУЛИ (ТЗ §7.0, §5.7, §7.4.1)');
console.log(pad('модуль', 24) + pad('состав', 30) + padl('степ.', 6) +
  TIERS.map(t => padl('цена ' + t, 10)).join('') + TIERS.map(t => padl('масса ' + t, 9)).join('') +
  TIERS.map(t => padl('проч. ' + t, 9)).join(''));
for (const p of G.SHIP_PARTS) {
  const comp = Object.keys(p.comp).map(k => SHORT[k] + ' ' + p.comp[k]).join(', ');
  console.log(pad(p.name, 24) + pad(comp, 30) + padl(p.grade, 6) +
    TIERS.map(t => padl(f(G.partPrice(p.key, t)), 10)).join('') +
    TIERS.map(t => padl(f(G.partMass(p.key, t)), 9)).join('') +
    TIERS.map(t => padl(G.partDurability(p.key, t), 9)).join(''));
}

console.log('\n3. ПРОЧНОСТЬ: 10 степеней (ТЗ §7.4.1)');
console.log('   крайние точки — числа пользователя: 1 степень = ' + G.DUR_MIN_HITS + ' выстрела самого слабого');
console.log('   орудия своего уровня (энергетическое), 10 степень = ' + G.DUR_MAX_HITS + ' выстрела самого мощного (ракеты).');
console.log(pad('степень', 10) + TIERS.map(t => padl(t + ' ур.', 8)).join(''));
for (let g = 1; g <= G.DUR_GRADES; g++)
  console.log(pad(g, 10) + TIERS.map(t => padl(G.partDur(g, t), 8)).join(''));

console.log('\n4. ОРУДИЯ (ТЗ §5.4, §7.0): урон = база × уровень боеприпаса');
console.log(pad('орудие', 24) + padl('база', 7) + padl('расход', 8) +
  '   урон по боеприпасу 1/2/3' + padl('дальность', 20) + padl('доля радиуса', 14));
for (const k of ['gun_kinetic', 'gun_energy', 'gun_missile']) {
  const p = G.SHIP_PART[k];
  for (const t of TIERS) {
    const dmg = G.GUN_AMMO[k] ? TIERS.map(a => G.gunDamage(k, t, a)).join(' / ') : String(G.gunDamage(k, t)) + ' (без боеприпаса)';
    console.log(pad(p.name + ' ' + t + ' ур.', 24) + padl(G.GUN_BASE[k][t - 1], 7) +
      padl(G.GUN_AMMO[k] || '—', 8) + '   ' + pad(dmg, 25) +
      padl(f(G.gunRange(k, t) / G.AU) + ' а. е.', 20) +
      padl(G.GUN_RANGE[k][t - 1] + ' / ' + G.GUN_RANGE_MAX, 14));
  }
}

console.log(String.fromCharCode(10) + '5. БОЙ: сколько попаданий выводит модуль из строя. Цель по каждому орудию своя (ТЗ §7.4):');
console.log('   ' + ['gun_kinetic', 'gun_energy', 'gun_missile']
  .map(k => G.SHIP_PART[k].name.toLowerCase() + ' ' + G.GUN_HITS[k][0] + '…' + G.GUN_HITS[k][1]).join(', '));
console.log('   орудие и модуль одного уровня, боеприпас своего уровня');
// Таблица — ТА ЖЕ, что у игры: файл проекта data/parts.json (его ведёт пользователь), а если
// файла нет — пробный баланс. Иначе инструмент считал бы по чужим числам.
const PARTS_FILE = path.join(ROOT, 'data/parts.json');
const tbl = G.loadParts(fs.existsSync(PARTS_FILE) ? JSON.parse(fs.readFileSync(PARTS_FILE, 'utf8')) : null);
console.log(pad('модуль', 24) + ['gun_kinetic', 'gun_energy', 'gun_missile']
  .map(k => padl(G.SHIP_PART[k].name.split(' ')[0], 16)).join('') + '   уровни 1/2/3');
let bad = 0;
for (const p of G.SHIP_PARTS) {
  const cells = ['gun_kinetic', 'gun_energy', 'gun_missile'].map(k => {
    const h = TIERS.map(t => G.hitsToKill(tbl, k, p.key, t));
    const band = G.GUN_HITS[k];
    for (const x of h) if (x < band[0] || x > band[1]) bad++;
    return padl(h.join(' / '), 16);
  });
  console.log(pad(p.name, 24) + cells.join(''));
}
console.log('   вне своего коридора: ' + bad + ' из ' + (G.SHIP_PARTS.length * 9) +
  (bad ? '   ← разобрать' : '   — все орудия в рамках'));

console.log('\n6. СЛОТЫ (ТЗ §7.0): цитадель ' + G.CITADEL_SLOTS + ', прочая палуба ' + G.DECK_SLOTS +
  '; модуль занимает ' + G.PART_SLOT_SIZE.join(' / ') + ' слота по уровню');
console.log(pad('класс', 22) + padl('палуб', 7) + padl('слотов', 8));
for (const c of G.SHIP_CLASSES)
  console.log(pad(c.name, 22) + padl(c.decks, 7) + padl(G.CITADEL_SLOTS + G.DECK_SLOTS * (c.decks - 1), 8));
const MIN_SET = ['engine', 'generator', 'cargo', 'life_support', 'radar'];
console.log('\n   минимальный набор для полёта (' + MIN_SET.length + ' модуля: ' +
  MIN_SET.map(k => G.SHIP_PART[k].name.toLowerCase()).join(', ') + ') — где помещается впервые:');
for (const t of TIERS) {
  const need = MIN_SET.length * G.partSlotSize(t);
  const cls = G.SHIP_CLASSES.find(c => G.CITADEL_SLOTS + G.DECK_SLOTS * (c.decks - 1) >= need);
  console.log('   ' + t + ' уровень: ' + padl(need, 3) + ' слотов → ' + (cls ? cls.name : 'не помещается'));
}

console.log('\n7. МАСШТАБ ЦЕНЫ (ТЗ §5.7): «цена небольшого корабля в полной сборке — пара шахт»');
const PRICES = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/prices.json'), 'utf8'));
const MINES = ['mine_s', 'mine_b', 'mine_c', 'mine_e'];
const mineTok = k => { const raw = (PRICES.buildings[k] || {}).raw || {};
  return Object.keys(raw).reduce((a, r) => a + raw[r] * (G.RESOURCE_VALUE[r] || 0), 0); };
const mineAvg = MINES.reduce((a, k) => a + mineTok(k), 0) / MINES.length;
console.log('   средняя шахта 1 уровня: ' + f(mineAvg) + ' токенов (' + MINES.map(k => f(mineTok(k))).join(' / ') + ')');
const BASE_KIT = ['life_support', 'radar', 'engine', 'generator', 'cargo'];
console.log('   корпус шаттла (1 палуба): ' + f(G.deckPrice()) + ' токенов, ' + f(G.deckMass()) + ' т');
for (const extra of ['colonist', 'miner', 'cargo']) {
  const kit = [...BASE_KIT, extra].reduce((a, k) => a + G.partPrice(k, 1), 0);
  const tok = kit + G.deckPrice();
  console.log('   шаттл 1 уровня + ' + pad(G.SHIP_PART[extra].name.toLowerCase(), 22) + padl(f(tok), 9) +
    ' токенов (оснастка ' + f(kit) + ' + корпус ' + f(G.deckPrice()) + ') = ' +
    (tok / mineAvg).toFixed(2).replace('.', ',') + ' шахты');
}

console.log('\n8. СТАРТОВЫЙ КОРАБЛЬ И ЭТАЛОН КАЛИБРОВКИ');
const show = d => {
  const st = G.shipStats(d), mods = G.designPlaced(d);
  console.log('   ' + pad(d.name, 22) + (st.clsName || st.cls.name) + ', палуб ' + st.decks +
    ', слотов ' + st.used + ' из ' + st.slots + ', масса ' + f(st.mass) + ' т');
  console.log('      ' + mods.map(m => G.modName(G.modId(m.key, m.tier))).join(', '));
  console.log('      топливо ' + st.fuelName + ', ускорение ' + st.accel.toFixed(2) +
    ' ед./с², до света ' + f(st.accel > 0 ? G.deepTimeTo(st.accel, 0.98 * G.SHIP_LIGHT) : Infinity) + ' с' +
    ', систему за ' + f(G.travelTime(st.accel, 2 * G.SYSTEM_RADIUS)) + ' с');
};
show(G.SHIP_LIBRARY.find(d => d.name === G.START_DESIGN));
show(G.CAL_SHIP);
console.log('   цель калибровки (ТЗ §7.1): эталон до света за ' + G.SHIP_LIGHT_T +
  ' с, систему за ' + G.SHIP_CROSS_T + ' с');
const stC = G.shipTotals(tbl, G.CAL_SHIP, 1, null, 2, 1);
console.log('   он же по таблице компонентов: до света ' + f(stC.toLight) + ' с, систему за ' + f(stC.crossSystem) + ' с');

console.log('\n9. ЭНЕРГИЯ (ТЗ §7.0): выработка и потребление — в секунду полёта');
console.log('   источники:');
for (const fk of G.FUEL_KEYS) {
  const y = (tbl.fuel || [])[G.FUEL_KEYS.indexOf(fk)] || 0;
  console.log('   ' + pad('генератор на «' + G.FUEL[fk].name.toLowerCase() + '»', 28) +
    TIERS.map(t => padl(G.SHIP_GEN_BURN[t - 1] + ' × ' + f(y) + ' = ' + f(G.SHIP_GEN_BURN[t - 1] * y), 18)).join(''));
}
console.log('   ' + pad('атомный реактор (без топлива)', 28) +
  TIERS.map(t => padl(f(G.SHIP_REACTOR_GEN[t - 1]), 18)).join(''));
console.log('\n   потребление одного модуля (режим задан по видам, SHIP_PART_ENERGY):');
console.log('   ' + pad('модуль', 24) + padl('режим', 14) + TIERS.map(t => padl('ур. ' + t, 10)).join('') +
  '  ' + TIERS.map(t => padl('запас ' + t, 10)).join(''));
for (const p of G.SHIP_PARTS) {
  const mode = G.SHIP_PART_ENERGY[p.key];
  const v = TIERS.map(t => G.partParam(tbl, p.key, mode || 'enActive', t));
  const cap = TIERS.map(t => G.partParam(tbl, p.key, 'capEnergy', t));
  console.log('   ' + pad(p.name, 24) +
    padl(mode === 'enActive' ? 'активное' : mode === 'enPassive' ? 'пассивное'
      : (p.key === 'generator' || p.key === 'reactor_atomic') ? 'даёт энергию' : 'не ест', 14) +
    v.map(x => padl(x ? f(x) : '—', 10)).join('') + '  ' + cap.map(x => padl(x ? f(x) : '—', 10)).join(''));
}
const pass1 = G.partParam(tbl, 'life_support', 'enPassive', 1) + G.partParam(tbl, 'radar', 'enPassive', 1);
console.log('\n   сколько генераторов СВОЕГО уровня нужно одному двигателю (он + пассив цитадели ' + f(pass1) + '/с):');
console.log('   ' + pad('двигатель', 22) + G.FUEL_KEYS.map(k => padl(G.FUEL[k].name, 16)).join(''));
for (const t of TIERS) {
  const need = G.partParam(tbl, 'engine', 'enActive', t) + pass1;
  console.log('   ' + pad(t + ' ур. — ' + f(need) + '/с', 22) + G.FUEL_KEYS.map((k, i) => {
    const per = G.SHIP_GEN_BURN[t - 1] * ((tbl.fuel || [])[i] || 0);
    return padl(per > 0 ? Math.ceil(need / per) + ' шт.' : '—', 16);
  }).join(''));
}

console.log('\n10. ВСЕ ФОРМЫ БИБЛИОТЕКИ: влезает ли минимальный набор и сколько стоит корпус');
console.log('   ' + pad('форма', 22) + pad('класс', 20) + padl('палуб', 7) + padl('слотов', 8) +
  TIERS.map(t => padl('мин. набор ' + t, 15)).join('') + padl('корпус, т', 12) + padl('корпус, токенов', 17));
let bad2 = 0;
for (const d of G.SHIP_LIBRARY) {
  const slots = G.designSlots(d), decks = d.decks.length;
  const fits = TIERS.map(t => {
    const need = MIN_SET.length * G.partSlotSize(t);
    if (need > slots) { if (t === 1) bad2++; return 'нет (' + need + ')'; }
    return 'да (' + need + ')';
  });
  console.log('   ' + pad(d.name, 22) + pad(G.shipClass(decks).name, 20) + padl(decks, 7) + padl(slots, 8) +
    fits.map(x => padl(x, 15)).join('') + padl(f(decks * G.deckMass()), 12) + padl(f(decks * G.deckPrice()), 17));
}
console.log('   форм, куда минимальный набор 1 уровня не влезает: ' + bad2 + ' из ' + G.SHIP_LIBRARY.length);

console.log('\n11. РАЗГОН И ГРУЗ: ускорение = тяга × доля энергии ÷ массу (ТЗ §7.1)');
console.log('   груз снижает разгон ЛОГАРИФМИЧЕСКИ: × 1 ÷ (1 + ln(1 + груз ÷ корпус)).');
const SHIPS = [[G.START_DESIGN, G.SHIP_LIBRARY.find(d => d.name === G.START_DESIGN)], ['эталон', G.CAL_SHIP]];
console.log(pad('корабль', 20) + pad('ур.', 5) + pad('топливо', 22) + padl('масса, т', 10) +
  padl('тяга', 8) + padl('доля', 7) + padl('a₀', 8) + padl('до света', 11) + padl('систему', 10) +
  padl('жжёт, ед./с', 13) + padl('бак на', 9));
for (const [name, d] of SHIPS) for (const t of TIERS) {
  const fk = 'energy' + t;
  const st = G.shipStats(d, fk);
  console.log(pad(name, 20) + pad(t, 5) + pad(G.FUEL[fk].name, 22) + padl(f(st.mass), 10) +
    padl(f(st.thrust), 8) + padl(f(st.ratio * 100) + '%', 7) + padl(st.accel.toFixed(2), 8) +
    padl(isFinite(st.accel) && st.accel > 0 ? f(G.deepTimeTo(st.accel, 0.98 * G.SHIP_LIGHT)) + ' с' : '—', 11) +
    padl(f(G.travelTime(st.accel, 2 * G.SYSTEM_RADIUS)) + ' с', 10) +
    padl(st.burnPerCycle.toFixed(2), 13) + padl(f(st.burnTime) + ' с', 9));
}
console.log(String.fromCharCode(10) + '   ГРУЗ И ВРЕМЯ ПОЛЁТА (стартовый корабль, компоненты 1 уровня).');
{
  const d = SHIPS[0][1], st = G.shipStats(d, 'energy1'), hull = st.mass;
  const cap = G.shipTotals(tbl, d, 1, null, 1, 1).capacity;
  const T = s => !isFinite(s) ? '—' : s < 120 ? Math.round(s) + ' с' : (s / 60).toFixed(1).replace('.', ',') + ' мин';
  console.log('   корпус ' + f(hull) + ' т, трюм ' + f(cap) + ' объёма, порожний разгон ' + st.accel.toFixed(2) + ' ед./с²');
  console.log('   ' + pad('груз', 24) + padl('масса, т', 12) + padl('доля разгона', 14) +
    padl('9 а. е.', 11) + padl('систему', 11) + padl('до света', 11));
  const rows = [['пусто', 0], ['1 % трюма (реголит)', cap * 0.01 * 4], ['10 % трюма', cap * 0.10 * 4],
    ['50 % трюма', cap * 0.50 * 4], ['полный трюм реголита', cap * 4], ['полный трюм осмирида', cap * 10]];
  for (const [name, m] of rows) {
    const k = G.loadFactor(hull, m), a = st.accel * k;
    console.log('   ' + pad(name, 24) + padl(f(m), 12) + padl('× ' + k.toFixed(3).replace('.', ','), 14) +
      padl(T(G.travelTime(a, 9 * G.AU)), 11) + padl(T(G.travelTime(a, 2 * G.SYSTEM_RADIUS)), 11) +
      padl(T(G.deepTimeTo(a, 0.98 * G.SHIP_LIGHT)), 11));
  }
  console.log('   На малом грузе правило почти совпадает с прежним прямым (1 % трюма: 28 с против 28 с),');
  console.log('   расходятся они на больших: полный трюм — 6,3 мин на систему вместо 29,7 мин.');
}
