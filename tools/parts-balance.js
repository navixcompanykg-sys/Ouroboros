// Пробный баланс компонентов для components.html (data/parts.json, зеркало ouro.v3.parts).
//
// ЧИСЛА ВЛИЯНИЯ — РУКА ПОЛЬЗОВАТЕЛЯ (его таблица, лист «Сжигание топлива / компоненты»).
// Скрипт их НЕ подбирает и не правит: он собирает таблицу (влияние + список мест), считает,
// что из этого выходит, и проверяет правила ТЗ.
//
// ЧТО ТЕПЕРЬ НЕ ЕГО ДЕЛО (ТЗ §5.4, §5.7, §7.0, решения 2026-12-06): состав оборудования, массы,
// цены, прочность, урон и дальность орудий заданы в ТЗ и живут в js/data.js (SHIP_PARTS,
// COMPONENT_MASS, partPrice, partDur, GUN_BASE). Проверка этих чисел — node tools/shipspec.js.
// Здесь остаётся то, что по-прежнему выводится из влияния компонентов: тяга, ёмкости,
// жизнеобеспечение, энергия, РЭБ и дальность радара.
//
// Запуск: node tools/parts-balance.js [--write]  (--write → js/parts-preset.js).
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

// ---------- загрузка игрового кода ----------
const ctx = { Math, console, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
vm.createContext(ctx);
for (const f of ['js/core.js', 'js/data.js', 'js/ships.js', 'js/components.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var '), ctx);
const G = ctx;

// ---------- ВЛИЯНИЕ КОМПОНЕНТОВ: таблица пользователя ----------
// Строка — параметр, в ней тройки по уровням компонента (1, 2, 3).
// КОНСТРУКТИВНЫЕ (struct), ВЫЧИСЛИТЕЛИ (compute) и ЭНЕРГИЯ (energy) — числа пользователя,
// перенесены с прежних «конструктивный», «ЭВМ», «энергетический» один в один.
// ОБОРУДОВАНИЕ (equip) — прежний «биохимический»: в его рецепте биомасса, и роль та же —
// улучшения и спецнавыки.
// ПИЩА (food) и ОРУЖИЕ (weapon) — ВИДОВ, КОТОРЫХ РАНЬШЕ НЕ БЫЛО. Числа ЗАСЕЯНЫ от ближайшего
// прежнего вида (пища — от биохимического, оружие — от конструктивного) и ждут руки
// пользователя: это не его ввод, а заглушка, чтобы расчёт не остался без данных.
const INF = {
  mass:      { struct: [10, 12, 16], compute: [5, 15, 12], equip: [5, 7, 9], energy: [3, 4, 10], food: [5, 7, 9], weapon: [10, 12, 16] },
  dur:       { struct: [3, 2, 5],    compute: [0, 1, 3],   equip: [0, 0, 2], energy: [0, 0, 0],  food: [0, 0, 2], weapon: [3, 2, 5] },
  heat:      { struct: [2, 1, 3],    compute: [1, 0, 0],   equip: [0, 0, 3], energy: [0, 0, 0],  food: [0, 0, 3], weapon: [2, 1, 3] },
  rad:       { struct: [1, 3, 2],    compute: [0, 0, 2],   equip: [0, 0, 5], energy: [0, 0, 0],  food: [0, 0, 5], weapon: [1, 3, 2] },
  thrust:    { struct: [100, 200, 300], compute: [100, 300, 800], equip: [50, 100, 200], energy: [0, 0, 300], food: [0, 0, 0], weapon: [0, 0, 0] },
  turn:      { struct: [2, 2, 2],    compute: [2, 3, 5],   equip: [1, 1, 2], energy: [0, 0, 4],  food: [0, 0, 0], weapon: [0, 0, 0] },
  enPassive: { struct: [0, 0, 0],    compute: [6, 4, 2],   equip: [8, 3, 1], energy: [0, 0, 0],  food: [0, 0, 0], weapon: [0, 0, 0] },
  enActive:  { struct: [0, 0, 0],    compute: [12, 8, 4],  equip: [24, 9, 3], energy: [0, 0, 0], food: [0, 0, 0], weapon: [0, 0, 0] },
  enGen:     { struct: [10, 20, 30], compute: [4, 20, 100], equip: [20, 30, 50], energy: [0, 0, 500], food: [0, 0, 0], weapon: [0, 0, 0] },
  durRegen:  { struct: [1, 2, 3],    compute: [2, 3, 5],   equip: [20, 30, 50], energy: [0, 0, 0], food: [0, 0, 0], weapon: [0, 0, 0] },
  capSolid:  { struct: [1000, 1500, 2000], compute: [0, 0, 0], equip: [0, 0, 0], energy: [0, 0, 0], food: [0, 0, 0], weapon: [0, 0, 0] },
  capGas:    { struct: [100, 150, 200], compute: [0, 0, 0], equip: [0, 0, 0], energy: [0, 0, 0], food: [0, 0, 0], weapon: [0, 0, 0] },
  capEnergy: { struct: [200, 300, 500], compute: [100, 200, 300], equip: [100, 200, 300], energy: [100, 200, 300], food: [0, 0, 0], weapon: [0, 0, 0] },
  lifeSup:   { struct: [1, 1, 1],    compute: [1, 2, 3],   equip: [2, 3, 5], energy: [0, 0, 0],  food: [2, 3, 5], weapon: [0, 0, 0] },
  // Урон и дальность стрельбы в таблице БОЛЬШЕ НЕ СЧИТАЮТСЯ: их задаёт ТЗ §5.4 по уровню
  // орудия и боеприпаса (GUN_BASE / GUN_RANGE в data.js). Строки оставлены пустыми, чтобы
  // параметры не исчезли из справочника пользователя.
  dmgPhys:   {}, dmgRad: {}, dmgHeat: {}, fireRange: {},
  radar:     { struct: [20, 30, 50], compute: [300, 600, 1200], equip: [0, 0, 0], energy: [0, 0, 400], food: [0, 0, 0], weapon: [0, 0, 0] },
  ecmPower:  { struct: [0, 0, 0],    compute: [150, 300, 600], equip: [20, 30, 50], energy: [0, 0, 200], food: [0, 0, 0], weapon: [0, 0, 0] },
  ecmFreq:   { struct: [0, 0, 0],    compute: [1, 2, 3],   equip: [0, 0, 0], energy: [0, 0, 1],  food: [0, 0, 0], weapon: [0, 0, 0] },
  ecmDef:    { struct: [20, 30, 50], compute: [60, 120, 240], equip: [0, 0, 0], energy: [0, 0, 100], food: [0, 0, 0], weapon: [0, 0, 0] },
  overheat:  { struct: [1, 2, 3],    compute: [2, 3, 5],   equip: [0, 0, 0], energy: [0, 0, 10], food: [0, 0, 0], weapon: [1, 2, 3] },
  cooldown:  { struct: [1, 1, 2],    compute: [0, 0, 0],   equip: [2, 3, 5], energy: [0, 0, 0],  food: [2, 3, 5], weapon: [0, 0, 0] },
};
// Сжигание топлива: сколько энергии даёт одна единица за цикл (таблица пользователя).
const FUEL_ENERGY = [200, 500, 1300];   // 2026-12-09: было 100 / 300 / 800 (решение пользователя)

// ---------- сборка таблицы ----------
// Состав и список мест берутся ИЗ КОДА (SHIP_PARTS, SHIP_PART_SLOTS — ТЗ §5.7, §7.0): здесь
// их больше не дублируем, иначе числа разъехались бы (docs/Уроки.md §3).
// ЧИСЛА ВЛИЯНИЯ БЕРЁМ ИЗ ФАЙЛА ПОЛЬЗОВАТЕЛЯ (data/parts.json), если он есть: там его настоящая,
// правленая на странице таблица. Константа INF ниже — только исходный набор для пустого места,
// иначе пресет жил бы своей жизнью и расходился с игрой (docs/Уроки.md §3).
function build() {
  const file = path.join(ROOT, 'data/parts.json');
  if (fs.existsSync(file)) {
    const t = G.loadParts(JSON.parse(fs.readFileSync(file, 'utf8')));
    console.log('числа влияния — из data/parts.json (таблица пользователя)');
    return t;
  }
  const t = G.blankParts();
  t.fuel = FUEL_ENERGY.slice();
  for (const m of G.MAT_TYPES) for (const p of t.params) {
    const row = INF[p.key];
    t.inf[m.key][p.key] = row && row[m.key] ? row[m.key].slice() : [null, null, null];
  }
  return t;
}

const tbl = build();
const designs = G.loadDesigns();
const design = name => designs.find(d => d.name === name) || G.CAL_SHIP;
const withEngines = designs.filter(d => G.designModules(d).some(k => G.isEngine(k)));

// ---------- отчёт ----------
const f = (x, k = 1) => !isFinite(x) ? '—' : x.toLocaleString('ru-RU', { minimumFractionDigits: k, maximumFractionDigits: k });
const T = s => !isFinite(s) ? '—' : s < 120 ? f(s, 1) + ' с' : f(s / 60, 1) + ' мин';
const pad = (s, n) => String(s).padEnd(n);
const padl = (s, n) => String(s).padStart(n);

console.log('ВЛИЯНИЕ КОМПОНЕНТОВ — числа пользователя, скрипт их не меняет.');
console.log('Масштаб тяги подобран под ТЗ: ' + f(G.thrustScale(tbl), 4) +
  ' ед./с² на единицу тяги при массе 1 т (эталон — встроенная сборка CAL_SHIP, компоненты 1 ур., тритий).');
console.log('Состав, массы, цены, прочность и орудия — из ТЗ: node tools/shipspec.js.\n');

console.log('1. ОДИН ПРЕДМЕТ (компоненты 1 / 2 / 3 уровня).');
const show = ['engine', 'generator', 'reactor_atomic', 'battery', 'radar', 'life_support', 'cargo'];
console.log('   ' + pad('предмет', 24) + ['масса', 'прочность', 'тяга', 'выработка', 'расход', 'запас']
  .map(h => padl(h, 16)).join(''));
for (const k of show) {
  const v = p => G.TIERS.map(t => f(G.partParam(tbl, k, p, t), 0)).join(' / ');
  console.log('   ' + pad(G.PART[k].name, 24) +
    [v('mass'), v('dur'), v('thrust'), v('enGen'), v('enActive'), v('capEnergy')]
      .map(s => padl(s, 16)).join(''));
}

console.log('\n1a. ПОТРЕБЛЕНИЕ ЭНЕРГИИ (компоненты 2 уровня).');
{
  const kind = k => {
    const has = p => (tbl.slots[k] || []).includes(p);
    return has('enActive') ? 'активное' : has('enPassive') ? 'пассивное'
      : has('enGen') || k === 'generator' ? 'сам даёт энергию' : 'не потребляет';
  };
  for (const g of G.PART_GROUPS) {
    const list = G.PARTS.filter(p => p.group === g.key);
    console.log('   ' + pad(g.name, 20) + list.map(p => {
      const v = G.partParam(tbl, p.key, 'enActive', 2) || G.partParam(tbl, p.key, 'enPassive', 2);
      return p.name + ' — ' + kind(p.key) + (v ? ' ' + f(v, 0) : '');
    }).join('; '));
  }
}

console.log('\n2. РАЗГОН. Цель ТЗ: до света ' + G.SHIP_LIGHT_T + ' с, система (500 а. е.) ' + G.SHIP_CROSS_T + ' с.');
console.log('   ' + pad('корабль', 22) + pad('ур.', 5) + pad('топливо', 12) + padl('масса, т', 10) +
  padl('тяга', 10) + padl('a₀', 9) + padl('до света', 11) + padl('система', 11) + padl('энергия', 9));
const rows = [[G.START_DESIGN, 1, 1], ['эталон', 1, 1], ['эталон', 2, 2], ['эталон', 3, 3], ['Дредноут 1', 2, 2]];
for (const [name, tier, fuel] of rows) {
  const d = name === 'эталон' ? G.CAL_SHIP : design(name);
  const st = G.shipTotals(tbl, d, tier, null, fuel, tier);
  console.log('   ' + pad(name, 22) + pad(tier, 5) + pad(['водород', 'тритий', 'антиматерия'][fuel - 1], 12) +
    padl(f(st.mass, 0), 10) + padl(f(st.thrust, 0), 10) + padl(f(st.accel, 1), 9) +
    padl(T(st.toLight), 11) + padl(T(st.crossSystem), 11) + padl(f(st.energyRatio * 100, 0) + '%', 9));
}

console.log('\n3. СБОРКИ КОНСТРУКТОРА С ДВИГАТЕЛЯМИ: хватает ли энергии на полную тягу.');
if (!withEngines.length) console.log('   в библиотеке нет кораблей с двигателями — ставит игрок.');
else {
  console.log('   ' + pad('корабль', 22) + ['всё 1 ур.', 'источники отстают', 'всё 2 ур.', 'всё 3 ур.']
    .map(h => padl(h, 21)).join(''));
  const cell = (d, tier, fuel, power) => {
    const st = G.shipTotals(tbl, d, tier, null, fuel, power);
    return f(st.energyRatio * 100, 0) + '% · ' + T(st.toLight);
  };
  for (const d of withEngines)
    console.log('   ' + pad(d.name, 22) +
      [cell(d, 1, 1, 1), cell(d, 2, 1, 1), cell(d, 2, 2, 2), cell(d, 3, 3, 3)].map(s => padl(s, 21)).join(''));
}

console.log('\n4. РЭБ (ТЗ §7.5): радиус подавления против такого же корабля.');
for (const tier of G.TIERS) {
  const st = G.shipTotals(tbl, G.CAL_SHIP, tier, null, tier, tier);
  console.log('   ' + tier + ' уровень: мощность ' + f(st.ecmPower, 0) + ', защита ' + f(st.ecmDef, 0) +
    ', радар ' + f(st.range, 0) + ' → подавление до ' + f(st.ecmReachSelf, 0) + ' ед.');
}

// ---------- проверки ----------
const problems = [];
const mid = G.shipTotals(tbl, G.CAL_SHIP, 1, null, 2, 1);
if (Math.abs(mid.toLight - G.SHIP_LIGHT_T) > 1) problems.push('до света ' + f(mid.toLight) + ' с вместо ' + G.SHIP_LIGHT_T);
if (Math.abs(mid.crossSystem - G.SHIP_CROSS_T) > 2) problems.push('система ' + f(mid.crossSystem) + ' с вместо ' + G.SHIP_CROSS_T);
for (const [tier, fuel, what] of [[1, 1, 'всё 1 уровня'], [2, 2, 'всё 2 уровня'], [3, 3, 'всё 3 уровня']]) {
  for (const d of withEngines) {
    const st = G.shipTotals(tbl, d, tier, null, fuel, tier);
    if (st.energyRatio < 1) { problems.push(`${what}: «${d.name}» выжимает ${f(st.energyRatio * 100, 0)} % тяги`); break; }
  }
}
console.log('\nПРОВЕРКА: ' + (problems.length ? 'не сходится —\n  ' + problems.join('\n  ') : 'всё в рамках ТЗ'));

if (process.argv.includes('--write')) {
  tbl.build = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const out = path.join(ROOT, 'js', 'parts-preset.js');
  fs.writeFileSync(out,
    '// Таблица компонентов — СОБРАНА АВТОМАТОМ из tools/parts-balance.js, правки сюда бессмысленны.\n' +
    '// Числа влияния и сжигания топлива — из таблицы пользователя; список мест — настройка по\n' +
    '// умолчанию из ТЗ. Состав, массы, цены, прочность и орудия сюда НЕ входят: они в ТЗ (data.js).\n' +
    '// Это только НАЧАЛЬНОЕ заполнение: всё правится на странице компонентов.\n' +
    'const PARTS_PRESET = ' + JSON.stringify(tbl, null, 1) + ';\n');
  console.log('\nЗаписано: ' + path.relative(ROOT, out));
}
