// Универсальный конструктор: сырьё → компоненты → оборудование → корабль.
//
// ГЛАВНОЕ (модель пользователя): параметры принадлежат КОМПОНЕНТАМ, а не оборудованию.
// У оборудования задаётся только СОСТАВ — сколько компонентов каждого типа в него входит —
// и ПОРЯДОК ПАРАМЕТРОВ: свои 10 мест (слотов), в каждое ставится параметр из справочника,
// пустое место допустимо. Влияние компонентов задано ПО НОМЕРУ МЕСТА (Параметр 1…10), одно
// на всё оборудование: значение = Σ (компонентов в составе × влияние компонента на это место).
// Поэтому новое оборудование добавляется строкой состава и списком мест — числа появятся сами.
//
// Числа влияния, состав и перечень параметров вносит ПОЛЬЗОВАТЕЛЬ (components.html,
// localStorage 'ouro.v3.parts'). В коде — структура и расчёт. Исключение — масса: место, где
// стоит параметр с ролью «масса», считается из массы сырья (правило v2), влияние не читается.

// ---------- Компоненты: 6 видов × 3 уровня (ТЗ §5.4) ----------
// Прежние четыре типа (конструктивный, ЭВМ, биохимический, энергетический) заменены шестью
// видами пользователя: добавились «Оборудование», «Оружие» и «Пища», биохимический убран.
// Перечень, рецепты (1 + 1), массы и цены живут в data.js (COMPONENTS, COMPONENT_MASS,
// compValue) — здесь только ссылка на них, второго набора чисел не заводим.
//   res — ключи СЫРЬЯ рецепта по уровням (справка для старых расчётов цен, где компонент
//         считался «50 единиц своего сырья»); у нового рецепта ингредиентов два, поэтому
//         берётся первый — тот, которого в рецепте больше.
const MAT_TYPES = COMPONENTS.map(c => ({
  key: c.key, name: c.name, group: c.name, names: c.names,
  res: [1, 2, 3].map(t => { const mix = compMix(c.key, t) || {};
    return Object.keys(mix).filter(k => RESOURCES.some(r => r.key === k)).sort((a, b) => mix[b] - mix[a])[0] || 'regolith'; }),
}));
const MAT_TYPE = Object.fromEntries(MAT_TYPES.map(m => [m.key, m]));
const TIERS = [1, 2, 3];

// Сборка компонента из сырья СВОЕГО типа (решение пользователя): need — сколько сырья
// 1-го/2-го/3-го уровня уходит на один компонент этого уровня.
// Сколько сырья уходит на ОДИН компонент. Числа — решение пользователя: «20 ресурсов 3 уровня,
// 30 ресурсов 2 уровня и 50 ресурсов 1 уровня на компонент, в зависимости от того какие ресурсы
// требуются». Пропорции внутри уровня прежние: у второго вдвое больше своего сырья, чем чужого,
// у третьего — поровну всех трёх.
// Было 3 / 3 / 3 единиц — компонент стоил гроши, и корабль выходил дешевле шахты.
const CRAFT = [
  { tier: 1, need: [50, 0, 0], text: '50 × сырьё 1 ур.' },
  { tier: 2, need: [10, 20, 0], text: '20 × сырьё 2 ур. + 10 × сырьё 1 ур.' },
  { tier: 3, need: [7, 7, 6], text: '7 × сырьё 1 ур. + 7 × 2 ур. + 6 × 3 ур.' },
];

// ---------- Сырьё на компонент (справка) ----------
// Сколько сырья уходит на один компонент — нужно для производства, но НА ПАРАМЕТРЫ больше не
// влияет: пользователь отказался от вывода массы из сырья («с сырьём слишком сложно»), масса
// стала обычным параметром компонента и вводится в таблице влияния наравне с остальными.
function rawPerItem(comp, tier) {
  const out = {};
  for (const m of MAT_TYPES) out[m.key] = CRAFT[tier - 1].need.map(x => x * (comp[m.key] || 0));
  return out;
}

// ---------- Параметры: справочник ведёт ПОЛЬЗОВАТЕЛЬ ----------
// Список, названия и порядок правятся на странице и хранятся вместе с числами. В коде —
// только начальный перечень пользователя и РОЛИ: роль говорит расчёту корабля, что это за
// число (масса, тяга, энергия…). Параметр без роли просто складывается по кораблю и показан
// отдельной строкой — добавлять такие можно сколько угодно, расчёт от этого не ломается.
const PARAM_SLOTS = 10;                       // мест под параметры у одного предмета
// Порядок и названия — из таблицы пользователя (его Лист «Сжигание топлива / компоненты»).
const DEFAULT_PARAMS = [
  { key: 'mass',      name: 'Масса',                     unit: 'т',       role: 'mass' },
  { key: 'dur',       name: 'Прочность',                 unit: '',        role: 'dur' },
  { key: 'heat',      name: 'Термостойкость',            unit: '',        role: 'heat' },
  { key: 'rad',       name: 'Радиозащита',               unit: '',        role: 'rad' },
  { key: 'thrust',    name: 'Тяга',                      unit: '',        role: 'thrust' },
  { key: 'turn',      name: 'Угол поворота',             unit: '°/с',     role: 'turn' },
  { key: 'enPassive', name: 'Пассивное потребление',     unit: 'в секунду', role: 'enPassive' },
  { key: 'enActive',  name: 'Активное потребление',      unit: 'в секунду', role: 'enActive' },
  { key: 'enGen',     name: 'Выработка энергии',         unit: 'в секунду', role: 'enGen' },
  { key: 'durRegen',  name: 'Восстановление прочности',  unit: 'за цикл', role: 'repair' },
  { key: 'capSolid',  name: 'Грузовая ёмкость твёрдое',  unit: 'ед.',     role: 'cap' },
  { key: 'capGas',    name: 'Грузовая ёмкость газовая',  unit: 'ед.',     role: 'cap' },
  { key: 'capEnergy', name: 'Ёмкость аккумулятора',      unit: 'ед.',     role: 'enCap' },
  { key: 'lifeSup',   name: 'Запас жизнеобеспечения',    unit: 'суток',   role: 'life' },
  { key: 'dmgPhys',   name: 'Урон физический',           unit: '',        role: 'dmg' },
  { key: 'dmgRad',    name: 'Урон радиоактивный',        unit: '',        role: 'dmg' },
  { key: 'dmgHeat',   name: 'Урон тепловой',             unit: '',        role: 'dmg' },
  { key: 'fireRange', name: 'Дальность стрельбы',        unit: 'ед.',     role: 'fire' },
  { key: 'radar',     name: 'Дальность радара',          unit: 'ед.',     role: 'range' },
  { key: 'ecmPower',  name: 'Мощность РЭБ воздействия',  unit: '',        role: 'ecm' },
  { key: 'ecmFreq',   name: 'РЭБ частот',                unit: '' },
  { key: 'ecmDef',    name: 'РЭБ защита',                unit: '',        role: 'ecmDef' },
  { key: 'overheat',  name: 'Перегрев',                  unit: '' },
  { key: 'cooldown',  name: 'Остывание',                 unit: '' },
];
const paramList = tbl => (tbl && tbl.params) || DEFAULT_PARAMS;
const paramByKey = (tbl, key) => paramList(tbl).find(p => p.key === key) || null;
const isMass = p => !!p && p.role === 'mass';
// Новый параметр: ключ не повторяется, иначе его числа перепутаются с чужими.
function newParamKey(tbl, base = 'p') {
  let i = 1; const has = k => paramList(tbl).some(p => p.key === k);
  while (has(base + i)) i++;
  return base + i;
}

// ---------- Оборудование: 18 модулей × 3 уровня (ТЗ §7.0) ----------
// Перечень — ЕДИНЫЙ, из data.js (SHIP_PARTS): те же ключи, что у модулей конструктора, тот же
// состав в компонентах (§5.7) и та же степень прочности (§7.4.1). Второго списка оборудования,
// как было (PARTS здесь и SHIP_MODULES в ships.js), больше нет.
const PART_GROUPS = SHIP_PART_GROUPS;
const PARTS = SHIP_PARTS.map(p => ({ key: p.key, group: p.group, name: p.name, tiers: p.tiers }));
const PART = Object.fromEntries(PARTS.map(p => [p.key, p]));

// ---------- Энергоёмкость топлива ----------
// Топливо корабля — компонент «Энергия» трёх уровней (ТЗ §5.4: дейтерий, углеводороды,
// энергоисточник 3 ур.). Сжигая ОДНУ единицу в секунду, генератор выдаёт столько энергии,
// сколько задано здесь; дальше она тратится оборудованием наравне с выработкой атомного реактора.
// По умолчанию — FUEL.yield из ships.js (200 / 500 / 1300, до 2026-12-09 — 100 / 300 / 800). Таблица пользователя — ЕДИНСТВЕННЫЙ
// источник энергоёмкости: applyFuelEnergy разносит её в FUEL, по которому считают все остальные.
// FUEL_RES — ключи FUEL по уровням; перевод бака на компоненты «Энергия» ещё не сделан
// (План §0 п. 12), поэтому названия топлива пока прежние.
const FUEL_RES = FUEL_KEYS;
const FUEL_ENERGY_DEFAULT = FUEL_KEYS.map(k => FUEL[k].yield);
// Сколько энергии в секунду даёт одно газохранилище на топливе уровня tier.
const fuelEnergy = (tbl, tier) => +(tbl.fuel || [])[tier - 1] || 0;

// ЗАКРЕПЛЁННЫЕ МЕСТА: масса, прочность, термостойкость, радиозащита есть у ВСЕГО оборудования
// (прямое указание пользователя: «это есть у всего»), поэтому места 1–4 заняты ими всегда
// и не выбираются. Считаются они так же, как остальные параметры, — из влияния компонентов.
const FIXED_SLOTS = ['mass', 'dur', 'heat', 'rad'];

// ---------- Хранилище ----------
// params — справочник параметров; slots[оборудование] = 10 мест (какие параметры у него есть);
// inf[типКомпонента][ключПараметра] = [ур1, ур2, ур3] — влияние ОДНОГО компонента на параметр
// (решение пользователя: «делаем привязку параметров к компонентам, это проще»);
// comp[оборудование][типКомпонента] = сколько штук входит (от уровня не зависит).
const PARTS_KEY = 'ouro.v3.parts';
// 1 — влияние по именам, 2 — по местам, 3 — снова по именам (4 типа компонентов),
// 4 — ШЕСТЬ видов компонентов и 18 модулей (ТЗ §5.4, §7.0): состав и масса ушли в ТЗ,
//     в таблице остаётся влияние, список мест и энергоёмкость топлива.
const PARTS_VER = 4;
// ПЕРЕНОС КЛЮЧЕЙ ОБОРУДОВАНИЯ со прежних 24 модулей на 18 (тот же список, что у дизайнов —
// MOD_MIGRATE в ships.js): виды, ставшие уровнями, сводятся к одному модулю; убранные отпадают.
const PART_MIGRATE = {
  engine_ion: 'engine', solar_sail: null, solar_panel: null,
  gas_storage: 'generator', reactor: 'generator',
  gun_autocannon: 'gun_kinetic', gun_railgun: 'gun_kinetic',
  gun_laser: 'gun_energy', gun_plasma: 'gun_energy',
  gun_torpedo: 'gun_missile',
  computer: 'radar', weapon_mount: null, frame: null,
};
// ПЕРЕНОС ВИДОВ КОМПОНЕНТОВ с четырёх на шесть. Прежние конструктивный, ЭВМ и энергетический
// совпадают с новыми К, В и Э по смыслу; биохимический стал «Оборудованием» (в его рецепте
// биомасса) и из него же засеяны «Пища» и «Оружие» — засеяны, а не назначены: НАСТОЯЩИЕ числа
// для новых видов вносит пользователь на странице компонентов. Так числа, которые он уже ввёл,
// не пропадают, но и не выдаются за его ввод по новым видам.
const MAT_MIGRATE = { struct: 'struct', compute: 'compute', energy: 'energy', bio: 'equip' };
const MAT_SEED_FROM = { equip: 'bio', food: 'bio', weapon: 'struct' };
// ПРОБНЫЙ БАЛАНС годится только своей версии формата: пресет собирается скриптом
// (tools/parts-balance.js --write) и после смены формата таблицы устаревает — тогда страница
// открывается на ПУСТОЙ таблице, а не на чужих числах под новыми ключами.
const usablePreset = () => typeof PARTS_PRESET !== 'undefined' && PARTS_PRESET && PARTS_PRESET.inf
  && (PARTS_PRESET.v || 0) === PARTS_VER;
// Пустая таблица: влияние не заполнено, места — начальный список из ТЗ (SHIP_PART_SLOTS).
function blankParts() {
  const inf = {}, comp = {}, slots = {};
  for (const m of MAT_TYPES) {
    inf[m.key] = {};
    for (const p of DEFAULT_PARAMS) inf[m.key][p.key] = [null, null, null];
  }
  for (const p of PARTS) {
    comp[p.key] = { ...partComp(p.key) };     // состав из ТЗ §5.7, не ввод (см. partComp)
    const list = [...FIXED_SLOTS, ...(SHIP_PART_SLOTS[p.key] || [])];
    slots[p.key] = Array.from({ length: PARAM_SLOTS }, (_, i) => list[i] || null);
  }
  return { v: PARTS_VER, params: DEFAULT_PARAMS.map(p => ({ ...p })), seeded: DEFAULT_PARAMS.map(p => p.key),
    slots, inf, comp, fuel: FUEL_ENERGY_DEFAULT.slice() };
}
// saved — то, что уже прочитано из файла data/parts.json или из зеркала в браузере
// (js/store.js). Без аргумента читает зеркало сам — так удобнее в node-проверках.
// ЭНЕРГОЁМКОСТЬ УНИВЕРСАЛЬНА (требование пользователя): числа из таблицы переносятся в FUEL, и
// по ним считают ВСЕ — полёт корабля (shipStats), генератор и здания колонии (COL.H2_PER_UNIT),
// майнинг-ферма. Пустую клетку таблицы не переносим — остаётся прежнее число.
function applyFuelEnergy(tbl) {
  FUEL_KEYS.forEach((k, i) => { const v = +(tbl && tbl.fuel || [])[i]; if (v > 0) FUEL[k].yield = v; });
}
// ПОСЛЕДНЯЯ ЗАГРУЖЕННАЯ ТАБЛИЦА. Её запоминает loadParts, которую вызывает каждый экран после
// Store.load, — и по ней же считает полёт (shipStats в ships.js). Так тяга считается ОДНИМ
// расчётом: до загрузки таблицы работает запасной допущенческий расчёт, после — настоящий.
let PARTS_TABLE = null;
const partsTable = () => PARTS_TABLE;
function loadParts(saved) {
  const tbl = loadPartsRaw(saved);
  applyFuelEnergy(tbl);
  PARTS_TABLE = tbl;
  return tbl;
}
function loadPartsRaw(saved) {
  let s = saved === undefined ? null : saved;
  if (saved === undefined)
    try { s = JSON.parse(localStorage.getItem(PARTS_KEY)); } catch (_) { /* испорчено — шаблон */ }
  const old = s && s.v !== PARTS_VER;         // формат сменился (см. PARTS_VER)
  // Ничего своего ещё нет — открываем страницу на ПРОБНОМ БАЛАНСЕ (js/parts-preset.js, собран
  // tools/parts-balance.js): сразу видны живые числа.
  if (!s && usablePreset())
    return JSON.parse(JSON.stringify(PARTS_PRESET));
  // ФОРМАТ СМЕНИЛСЯ. Раньше я просто подменял всё пресетом — и стёр пользователю состав
  // оборудования, который он вносил руками. Больше так нельзя: из старых данных переносим всё,
  // что от формата не зависит, — СОСТАВ, энергоёмкость топлива и список мест по ключам
  // параметров (ключи, которых уже нет, отбрасываем). Пропадают только числа влияния, они
  // действительно лежали иначе.
  if (old) {
    const t = usablePreset() ? JSON.parse(JSON.stringify(PARTS_PRESET)) : blankParts();
    t.v = PARTS_VER;
    const keys = new Set(t.params.map(p => p.key));
    // Параметры, которые сменили ключ при смене формата: место в списке не должно пропасть.
    const RENAME = { accel100: 'thrust', turn100: 'turn', heatUp: 'overheat', coolTime: 'cooldown', dmg: 'dmgPhys' };
    if (s.slots) for (const k in s.slots) if (Array.isArray(s.slots[k]))
      s.slots[k] = s.slots[k].map(x => RENAME[x] || x);
    // ВЛИЯНИЕ: числа пользователя переносим по видам компонентов (MAT_MIGRATE), новым видам —
    // засев от ближайшего прежнего (MAT_SEED_FROM). Это ввод пользователя, он важнее пресета.
    if (s.inf) {
      for (const m of MAT_TYPES) {
        const from = Object.keys(MAT_MIGRATE).find(o => MAT_MIGRATE[o] === m.key) || MAT_SEED_FROM[m.key];
        const row = from && s.inf[from];
        if (!row) continue;
        for (const key in row) if (Array.isArray(row[key]) && t.inf[m.key])
          t.inf[m.key][RENAME[key] || key] = row[key].slice(0, 3);
      }
    }
    // МЕСТА: список параметров у предмета — тоже ввод пользователя; ключи оборудования
    // переносим (PART_MIGRATE), закреплённые места 1–4 ставим заново.
    // СЛИВАЕМ, А НЕ ПЕРЕЗАПИСЫВАЕМ: в один модуль сходятся несколько прежних (лазер и плазма — в
    // энергетическое орудие, вычислительный модуль — в радар), и список последнего затирал бы
    // параметры остальных. Так радар терял дальность, а орудия — расход энергии.
    if (s.slots) {
      const merged = {};
      for (const ok in s.slots) {
        const nk = PART_MIGRATE[ok] !== undefined ? PART_MIGRATE[ok] : ok;
        if (!nk || !t.slots[nk] || !Array.isArray(s.slots[ok])) continue;
        const list = merged[nk] || (merged[nk] = []);
        for (const x of s.slots[ok]) {
          if (!x || !keys.has(x) || FIXED_SLOTS.includes(x) || list.includes(x)) continue;
          // Чужой режим потребления не переносим: он задан по видам оборудования
          // (SHIP_PART_ENERGY, слова пользователя), а не тем, что было у слитого модуля.
          if (ENERGY_PARAMS.includes(x) && SHIP_PART_ENERGY[nk] !== x) continue;
          list.push(x);
        }
      }
      for (const nk in merged) {
        // Своё (из ТЗ) добавляем в конец, если места остались: у нового модуля могут быть
        // параметры, которых не было ни у одного прежнего (щит, броня, телепорт).
        const kept = merged[nk].slice();
        for (const x of (SHIP_PART_SLOTS[nk] || []))
          if (!kept.includes(x) && !FIXED_SLOTS.includes(x)) kept.push(x);
        if (!kept.length) continue;
        for (let i = 0; i < PARAM_SLOTS; i++)
          t.slots[nk][i] = i < FIXED_SLOTS.length ? FIXED_SLOTS[i] : (kept[i - FIXED_SLOTS.length] || null);
      }
    }
    for (const k in t.comp) t.comp[k] = { ...partComp(k) };   // состав — из ТЗ §5.7
    if (Array.isArray(s.fuel)) t.fuel = s.fuel.slice(0, 3);
    return t;
  }
  const base = blankParts();
  if (s) {
    if (Array.isArray(s.params) && s.params.length) {
      base.params = s.params.map(p => ({ ...p }));
      // Параметр, добавленный в код ПОСЛЕ того, как пользователь сохранил свой список,
      // дописывается в конец один раз. `seeded` помнит, что он уже предлагался: удалил —
      // значит удалил, обратно не вернётся.
      // Роль — техническая связь с расчётом, пользователь её не правит: берём из кода по ключу,
      // иначе новая роль (как у РЭБ) не дошла бы до тех, кто уже сохранил свой список.
      for (const p of base.params) {
        const d = DEFAULT_PARAMS.find(x => x.key === p.key);
        if (d) { if (d.role) p.role = d.role; else delete p.role; }
      }
      const seen = new Set([...base.params.map(p => p.key), ...(s.seeded || [])]);
      for (const p of DEFAULT_PARAMS) if (!seen.has(p.key)) base.params.push({ ...p });
    }
    if (!old && s.inf) for (const m of MAT_TYPES) if (s.inf[m.key])
      for (const key in s.inf[m.key])
        if (Array.isArray(s.inf[m.key][key])) base.inf[m.key][key] = s.inf[m.key][key].slice(0, 3);
    if (!old && s.slots) for (const k in base.slots) if (Array.isArray(s.slots[k]))
      for (let i = 0; i < PARAM_SLOTS; i++) base.slots[k][i] = s.slots[k][i] || null;
    for (const k in base.slots)                            // места 1–4 закреплены за всеми
      FIXED_SLOTS.forEach((p, i) => { base.slots[k][i] = p; });
    // Состав из хранилища НЕ читается: он задан в ТЗ §5.7 (partComp), иначе числа разъехались бы.
    if (Array.isArray(s.fuel)) base.fuel = s.fuel.slice(0, 3);
    if (s.build) base.build = s.build;        // от какой сборки пресета пошли эти числа
  }
  base.seeded = [...new Set([...(s && s.seeded || []), ...DEFAULT_PARAMS.map(p => p.key), ...base.params.map(p => p.key)])];
  // Числа влияния пересобраны (у пресета новая отметка build) — подхватываем их САМИ, просто
  // при обновлении страницы, без всяких кнопок. Состав оборудования, места и справочник
  // параметров при этом НЕ трогаем: это ввод пользователя (я уже стирал ему состав — больше нет).
  if (usablePreset() && base.build !== PARTS_PRESET.build) {
    for (const m of MAT_TYPES) {
      const row = PARTS_PRESET.inf[m.key] || {};
      for (const key in row) if (Array.isArray(row[key])) base.inf[m.key][key] = row[key].slice();
    }
    if (Array.isArray(PARTS_PRESET.fuel)) base.fuel = PARTS_PRESET.fuel.slice();
    base.build = PARTS_PRESET.build;
  }
  return base;
}
function saveParts(t) { try { localStorage.setItem(PARTS_KEY, JSON.stringify(t)); } catch (_) { /* приватный режим */ } }

// Влияние одного компонента типа t на ПАРАМЕТР при уровне tier.
const influence = (tbl, t, paramKey, tier) => {
  const a = tbl.inf[t] && tbl.inf[t][paramKey];
  return a ? (+a[tier - 1] || 0) : 0;
};
// Какой параметр стоит на месте slot у предмета partKey.
const slotParam = (tbl, partKey, slot) => {
  const k = tbl.slots[partKey] && tbl.slots[partKey][slot];
  return k ? paramByKey(tbl, k) : null;
};
// СОСТАВ ОБОРУДОВАНИЯ БЕРЁТСЯ ИЗ ТЗ §5.7 (SHIP_PARTS в data.js), а не из таблицы: пользователь
// задал его целиком 2026-12-06 («оборудование 1 уровня собирается из компонентов 1 уровня…»,
// доли «по логике реального мира»), и от него же выводятся масса и цена. Держать состав в двух
// местах нельзя — числа разъехались бы (docs/Уроки.md §3). Старые значения из хранилища
// остаются лежать в файле, но больше не читаются.
const partComp = partKey => (SHIP_PART[partKey] || {}).comp || {};
// ГЛАВНАЯ ФОРМУЛА: значение параметра у предмета = Σ (компонентов в составе × влияние
// компонента на ЭТОТ ПАРАМЕТР).
// ИСКЛЮЧЕНИЯ — то, что задано прямо в ТЗ и из влияния не выводится:
//   масса     (§5.7)  = Σ компонентов × масса компонента × 0,8;
//   прочность (§7.4.1) = степень прочности модуля на этом уровне;
//   урон и дальность орудий (§5.4, §7.0) — числа пользователя по уровням.
function paramValue(tbl, partKey, paramKey, tier) {
  if (!paramKey || !SHIP_PART[partKey]) return 0;
  const role = (paramByKey(tbl, paramKey) || {}).role;
  if (role === 'mass') return partMass(partKey, tier);
  if (role === 'dur') return partDurability(partKey, tier);
  if (role === 'dmg' && isGun(partKey)) return paramKey === GUN_DMG_PARAM[partKey] ? gunDamage(partKey, tier) : 0;
  if (role === 'fire' && isGun(partKey)) return gunRange(partKey, tier);
  // Дальность радара — тоже число ТЗ (RADAR_RANGE 5/8/13 по шкале дальности), а не влияние
  // компонентов: пользователь задал её по уровням прямо, как дальность орудий.
  if (role === 'range' && partKey === 'radar') return radarRange(tier);
  if (role === 'enGen' && partKey === 'reactor_atomic') return SHIP_REACTOR_GEN[tier - 1];
  // У ГЕНЕРАТОРА СВОЕЙ ВЫРАБОТКИ НЕТ: он жжёт топливо, и его отдача = SHIP_GEN_BURN × энергоёмкость
  // единицы (считается в shipTotals, где известно топливо). Если бы он ещё и копил «выработку» из
  // влияния компонентов, энергия считалась бы дважды — так и было у прежнего реактора, чьё место
  // он занял.
  if (role === 'enGen' && partKey === 'generator') return 0;
  // ПОТРЕБЛЕНИЕ — ЧИСЛА ПОЛЬЗОВАТЕЛЯ ПО УРОВНЯМ (PART_ENERGY_VALUE в data.js), а не влияние
  // компонентов: режим задан видом модуля (SHIP_PART_ENERGY), значение — уровнем.
  if (role === 'enActive' || role === 'enPassive')
    return SHIP_PART_ENERGY[partKey] === role ? partEnergy(partKey, tier) : 0;
  // Запас энергии — тоже число по уровню, а не из влияния (PART_CAP_VALUE в data.js).
  if (role === 'enCap') return partCap(partKey, tier);
  // Жизнеобеспечение — сутки на одного по уровню (PART_LIFE_DAYS в data.js), не влияние компонентов.
  if (role === 'life') return partLife(partKey, tier);
  const c = partComp(partKey);
  let s = 0;
  for (const m of MAT_TYPES) {
    const n = +c[m.key] || 0; if (!n) continue;
    s += n * influence(tbl, m.key, paramKey, tier);
  }
  return s;
}
// На какой параметр урона ложится урон орудия: у кинетики и ракет он физический, у
// энергетического — тепловой (ТЗ §7.4; у энергетического в ТЗ ещё и радиоактивный «мало» —
// пока весь урон кладём в один параметр, чтобы сумма совпадала с числами §5.4).
const GUN_DMG_PARAM = { gun_kinetic: 'dmgPhys', gun_missile: 'dmgPhys', gun_energy: 'dmgHeat' };
// Значение на месте: место — это просто «какой параметр у предмета есть», число берётся
// по имени параметра.
function slotValue(tbl, partKey, slot, tier) {
  const p = slotParam(tbl, partKey, slot); if (!p) return null;
  return paramValue(tbl, partKey, p.key, tier);
}
// Крайние значения (как в примере пользователя: столбцы «Мин» и «Макс»): предмет собран
// целиком из компонентов 1 уровня и целиком из компонентов 3 уровня. Игрок мешает уровни
// как хочет, поэтому настоящее значение всегда между ними.
const slotMin = (tbl, k, slot) => slotValue(tbl, k, slot, 1);
const slotMax = (tbl, k, slot) => slotValue(tbl, k, slot, TIERS.length);
// Значение параметра у предмета — только если этот параметр у него вообще есть (стоит на месте).
function partParam(tbl, partKey, paramKey, tier) {
  const has = (tbl.slots[partKey] || []).includes(paramKey);
  return has ? paramValue(tbl, partKey, paramKey, tier) : 0;
}
// ---------- Бой: как орудие ведёт себя с расстоянием ----------
// Требование пользователя: у разных орудий урон и точность падают с дальностью по-разному,
// и это свойство ТИПА орудия, а не число компонента.
//   dmg: 'none' — урон не падает, 'linear' — падает линейно, 'quad' — квадратично (быстро);
//   acc: 'none' — точность не падает, 'linear' — падает линейно (снаряд летит дольше);
//   у ракет и торпед наведение, поэтому точность держится, зато их перехватывает ПВО.
// Доля дальности r = расстояние ÷ дальность стрельбы; за пределами дальности — ноль.
// Орудий теперь три вида (ТЗ §7.0): кинетическое — урон выше, дальность меньше, падает точность;
// энергетическое — урон ниже, дальность вдвое больше, точное, но урон спадает; ракеты — тяжёлый
// урон с наведением, зато их сбивает ПВО.
const GUN_RULES = {
  gun_kinetic: { dmg: 'none', acc: 'linear', note: 'урон не падает, падает точность; каждый выстрел — снаряд «Оружие» из трюма' },
  gun_energy:  { dmg: 'linear', acc: 'none', note: 'точность не падает, урон спадает линейно; стреляет энергией' },   // слово пользователя 2026-12-28: «сделай спад урона линейным» (прежде 'quad')
  gun_missile: { dmg: 'none', acc: 'none',   note: 'наведение, урон и точность не падают; расход «Оружия» двойной, сбивается ПВО' },
};
const falloff = (kind, r) => kind === 'quad' ? Math.pow(Math.max(0, 1 - r), 2)
  : kind === 'linear' ? Math.max(0, 1 - r) : 1;
// Доля урона и точности на расстоянии d (мировые единицы).
function gunAt(tbl, gunKey, tier, d) {
  const rng = partParam(tbl, gunKey, 'fireRange', tier);
  const rules = GUN_RULES[gunKey] || { dmg: 'none', acc: 'none' };
  if (rng <= 0) return { inRange: false, dmg: 0, acc: 0, damage: 0 };
  const r = d / rng, inRange = r <= 1;
  const dmg = inRange ? falloff(rules.dmg, r) : 0, acc = inRange ? falloff(rules.acc, r) : 0;
  return { inRange, dmg, acc, damage: damageTotal(tbl, gunKey, tier) * dmg };
}
// Перехват ПВО: уязвимость цели против её же наведения. Ракета с наведением уходит от ПВО,
// тяжёлая торпеда без него — нет.
function interceptChance(tbl, gunKey, tier) {
  const v = partParam(tbl, gunKey, 'aaVuln', tier);
  if (v <= 0) return 0;                       // не перехватывается (луч, снаряд)
  const g = partParam(tbl, gunKey, 'guidance', tier);
  return v / (v + g);
}

// ---------- Бой: сколько попаданий выводит модуль из строя ----------
// Правило пользователя: урон идёт СНАЧАЛА по каркасу палубы (обшивке) и только потом по самому
// модулю, поэтому на вывод одного модуля нужно пробить прочность каркаса + прочность модуля.
// Цель баланса — 1…5 попаданий при компонентах одного уровня.
// Коридор попаданий у каждого орудия свой (GUN_HITS в data.js). Эти два числа остались для
// совместимости и означают самый широкий из коридоров.
const HITS_MIN = 1, HITS_MAX = 10;
const hitsBand = gunKey => GUN_HITS[gunKey] || [HITS_MIN, HITS_MAX];
const DAMAGE_ROLES = ['dmg'];                       // все параметры с ролью «урон» складываются
function damageTotal(tbl, gunKey, tier) {
  return paramList(tbl).filter(p => DAMAGE_ROLES.includes(p.role))
    .reduce((s, p) => s + partParam(tbl, gunKey, p.key, tier), 0);
}
// КАРКАС ПАЛУБЫ В РАСЧЁТ БОЛЬШЕ НЕ ВХОДИТ: он убран из перечня (ТЗ §7.0 — «не выбирается
// игроком»), а разлёт прочности §7.4.1 задан пользователем прямо по модулям («радар держит
// 1 выстрел самого слабого, броня — 2 выстрела самого мощного»). Прибавлять к этому обшивку
// значило бы ломать его числа.
function hitsToKill(tbl, gunKey, partKey, gunTier, hullTier = gunTier) {
  const d = damageTotal(tbl, gunKey, gunTier); if (d <= 0) return Infinity;
  return Math.ceil(partDurability(partKey, hullTier) / d);
}

// Сколько всего компонентов в предмете (для подписи «состав»).
const partSize = (tbl, k) => partCompCount(k);

// ---------- РЭБ ----------
// Правило пользователя: РЭБ действует в радиусе радара; воздействие удаётся, когда оно сильнее
// защиты цели, и с расстоянием падает ЛИНЕЙНО — у самого радара (d = R) от него ничего не
// остаётся. Поэтому вблизи мощность почти всегда пробивает, а на удалении достаточная защита
// делает корабль неуязвимым для подавления.
//   действующая мощность = P × (1 − d/R),  подавление идёт, пока она больше защиты D
//   отсюда радиус подавления: d < R × (1 − D/P)
const ecmAt = (power, radar, d) => radar > 0 ? power * Math.max(0, 1 - d / radar) : 0;
function ecmReach(power, defense, radar) {
  if (power <= 0 || radar <= 0) return 0;
  return Math.max(0, radar * (1 - defense / power));
}

// ---------- Масштаб тяги ----------
// Пользователь вводит «тягу» в своих единицах; ускорение = THRUST_SCALE × тяга × доля энергии ÷ масса.
// ЗАМОРОЖЕНО ОДНИМ ЧИСЛОМ (решение пользователя 2026-12-06: «нужно отвязать тягу от времени, это
// создаёт ловушку»). Раньше множитель ПЕРЕСЧИТЫВАЛСЯ по эталону CAL_SHIP под каноничное время, и любая
// правка тяги, энергии или массы тут же съедалась.
// Число получено ОДИН РАЗ (2026-12-06): эталон на компонентах 1 уровня и таблице data/parts.json того
// дня имеет В СИСТЕМЕ ускорение SHIP_SYS_A (два режима тяги, ships.js). Межзвёздная тяга — это
// же ускорение × deepThrust(). Менять THRUST_SCALE = менять масштаб времени во всей игре.
// 2026-12-07 — вдвое меньше (было 93,1, эталон 40 ед./с²; стало 20): решение пользователя «уменьшим
// в 2 раза тягу внутри звёздной системы».
const THRUST_SCALE = 46.55;
function thrustScale() { return THRUST_SCALE; }

// ---------- Итоги корабля ----------
// Галактический сектор: пятая часть радиуса галактики (толщина зоны), пересекается по модели
// межзвёздного перелёта (разгон до 0,98 c → сверхсветовой скачок → торможение).
const SECTOR_UNITS = (GALAXY_RADIUS_KPC / GALAXY_ZONES.length) * UNITS_PER_KPC;
const WARP_V = 0.98 * SHIP_LIGHT;

// Источник энергии — атомный реактор (энергия без топлива) и генератор (сжигает топливо).
// У генератора своего числа выработки нет: её задают уровень генератора (SHIP_GEN_BURN) и
// уровень ТОПЛИВА, поэтому он тоже считается источником — ему идёт powerTier.
const isPowerSource = (tbl, partKey) => {
  if (partKey === 'reactor_atomic' || partKey === 'generator') return true;
  for (let i = 0; i < PARAM_SLOTS; i++) {
    const p = slotParam(tbl, partKey, i);
    if (p && p.role === 'enGen') return true;
  }
  return false;
};
// powerTier — уровень компонентов У ИСТОЧНИКОВ ЭНЕРГИИ, он задаётся отдельно (правило
// пользователя): всё одного уровня — энергии хватает; источники слабее потребителей —
// не хватает; всё топовое — работает на полную.
// УРОВЕНЬ У КАЖДОГО МОДУЛЯ СВОЙ (ТЗ §7.0): он записан прямо в дизайне ('engine@2'). Аргумент
// tier — уровень для модулей, у которых он не указан (то есть первого): им пользуются страницы,
// когда показывают, какой выйдет сборка «вся на компонентах 2 уровня». Размер модуля в слотах
// при этом считается по ЕГО уровню из дизайна, а не по выбранному на странице.
function shipTotals(tbl, design, tier = 1, gun = null, fuelTier = tier, powerTier = tier) {
  const placed = designPlaced(design), decks = design.decks.length;
  const count = {};
  for (const m of placed) count[m.key] = (count[m.key] || 0) + 1;

  // Складываем ПО ПАРАМЕТРАМ: на каком месте параметр стоит у конкретного предмета — его дело.
  const sum = {}, best = {};
  for (const p of paramList(tbl)) sum[p.key] = best[p.key] = 0;
  let drive = 0;                                    // активный расход только двигателей
  let burnCap = 0;                                  // энергоносителей в секунду во всех генераторах
  for (const m of placed) {
    const k = m.key; if (!PART[k]) continue;
    const lvl = m.tier > 1 ? m.tier : (isPowerSource(tbl, k) ? powerTier : tier);
    if (k === 'generator') burnCap += SHIP_GEN_BURN[lvl - 1];
    for (let i = 0; i < PARAM_SLOTS; i++) {
      const p = slotParam(tbl, k, i); if (!p) continue;
      const one = slotValue(tbl, k, i, lvl) || 0;
      sum[p.key] = (sum[p.key] || 0) + one;
      best[p.key] = Math.max(best[p.key] || 0, one);   // дальности: лучшее на корабле, не сумма
      if (p.role === 'enActive' && isEngine(k)) drive += one;
    }
  }
  // Роль говорит, что это за число: параметров одной роли может быть несколько (три вида урона,
  // две ёмкости) — тогда в итог идёт их сумма. Параметр без роли просто показывается отдельно.
  const byRole = r => paramList(tbl).filter(p => p.role === r).reduce((s, p) => s + (sum[p.key] || 0), 0);
  // Дальность радара и дальность стрельбы складывать нельзя (два радара не видят вдвое дальше) —
  // по кораблю берём лучшую из установленных. Допущение, в таблице пользователя этого нет.
  const bestRole = r => paramList(tbl).filter(p => p.role === r).reduce((s, p) => Math.max(s, best[p.key] || 0), 0);
  // Тяга двигателей не зависит от топлива напрямую: двигатель потребляет ЭНЕРГИЮ, а её дают
  // реактор и сжигание топлива в газохранилище (поправка пользователя). Класс топлива виден
  // через энергию: на водороде её меньше, значит тяги хватает не на полную.
  // МАССА КОРАБЛЯ = оборудование + КОРПУС (число палуб × масса палубы, ТЗ §5.7): раньше корпус
  // считал только shipStats, и две оценки массы расходились.
  const mass = byRole('mass') + decks * deckMass(), thrust = byRole('thrust'), turn = byRole('turn');
  const enGen = byRole('enGen'), enActive = byRole('enActive'), enPassive = byRole('enPassive');
  // Два источника энергии: атомный реактор (без топлива, роль enGen) и сжигание топлива
  // генераторами. Генератор жжёт SHIP_GEN_BURN единиц в секунду по своему уровню (1 / 3 / 8,
  // ТЗ §7.0), поэтому энергия от топлива = сжигаемые единицы × энергоёмкость единицы.
  const tanks = count.generator || 0;
  const burn = burnCap * fuelEnergy(tbl, fuelTier);
  // Пассивный расход идёт всегда, активный — только у работающих модулей.
  // На разгоне работают ТОЛЬКО двигатели, в бою — ВСЕ системы (требование пользователя).
  const needThrust = enPassive + drive, needCombat = enPassive + enActive;
  // КОРАБЛЬ НА АККУМУЛЯТОРАХ (решение пользователя 2026-12-14): ни генератора, ни реактора — источник аккумуляторы, пока
  // в них есть заряд (его заряжают у колонии или станции с реактором). Отдают столько, сколько просят системы; сколько
  // секунд — решает заряд (burnTime в ships.js). Корабли с генератором или реактором не меняются.
  const battOnly = !tanks && !(enGen > 0) && byRole('enCap') > 0;
  const supply = enGen + burn + (battOnly ? Math.max(needThrust, needCombat) : 0);
  const ratio = needThrust > 0 ? Math.min(1, supply / needThrust) : 1;
  // Запас энергии (решение пользователя): откуда энергия пришла — неважно, она копится в
  // аккумуляторе ВНУТРИ оборудования (двигатель, реактор, газохранилище, парус) и в отдельных
  // аккумуляторах, которые просто увеличивают общий запас. Пока запас не исчерпан, нехватка
  // выработки тягу не режет: корабль доедает накопленное. Доля ratio — устойчивый режим,
  // то есть то, что останется, когда запас кончится.
  const store = byRole('enCap');
  const cycles = need => { const d = need - supply; return d > 0 ? (store > 0 ? store / d : 0) : Infinity; };
  // Ускорение считается из ТЯГИ НА МАССУ (решение пользователя). Сама величина условна:
  // ускорение всё равно растёт со скоростью (accelAt в ships.js), поэтому важно не число a₀,
  // а каноничное время разгона до скорости света — под него и подобран масштаб тяги
  // (thrustScale: средний корабль библиотеки идёт за SHIP_LIGHT_T).
  const accel = mass > 0 ? thrustScale(tbl) * thrust * ratio / mass : 0;
  const turnRate = mass > 0 ? turn * 100 / mass : 0;
  // Параметры без роли — отдельным списком, чтобы добавленное пользователем было видно в итогах.
  const extra = paramList(tbl).filter(p => !p.role && sum[p.key]).map(p => ({ ...p, value: sum[p.key] }));
  return {
    name: design.name, cls: shipClass(decks), clsName: shipClassName(design), decks, modules: placed.length, count, tier, powerTier, gun, sum, extra,
    thrust,
    mass, durability: byRole('dur'), rad: byRole('rad'), heat: byRole('heat'), damage: byRole('dmg'),
    capacity: cargoCapacity(design), battery: byRole('enCap'), lifeSupport: byRole('life'),
    ecmPower: byRole('ecm'), ecmDef: byRole('ecmDef'), repair: byRole('repair'),
    range: bestRole('range'), fireRange: bestRole('fire'),
    // Радиус подавления против такого же корабля: наглядно видно, кто кого глушит.
    ecmReachSelf: ecmReach(byRole('ecm'), byRole('ecmDef'), bestRole('range')),
    fuelTier, tanks, energyBurn: burn, energyGen: enGen, energySupply: supply,
    energyPassive: enPassive, energyActive: enActive, energyDrive: drive,
    energyThrust: needThrust, energyCombat: needCombat, energyRatio: ratio,
    energyStore: store, cyclesThrust: cycles(needThrust), cyclesCombat: cycles(needCombat),
    deficitThrust: Math.max(0, needThrust - supply), deficitCombat: Math.max(0, needCombat - supply),
    accel, ms2: accel * MS2_PER_UNIT, turnRate,
    toLight: accel > 0 ? deepTimeTo(accel, 0.98 * SHIP_LIGHT) : Infinity,   // в межзвёздном режиме
    crossSystem: travelTime(accel, 2 * SYSTEM_RADIUS),
    crossSector: accel > 0 ? sectorTime(accel) : Infinity,
  };
}
// Пересечение сектора: разгон до 0,98 c, скачок (мгновенно), торможение на AP_BRAKE доли тяги.
function sectorTime(a) {
  // межзвёздный режим: разгон до 0,98 c, скачок, торможение (сектор всегда длиннее пути разгона)
  return deepTimeTo(a, WARP_V) + deepTimeTo(AP_BRAKE * a, WARP_V);
}
