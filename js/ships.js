// Корабли: модули, классы, палубы, библиотека готовых дизайнов и расчёт массы/энергии/тяги/топлива.
// Перенос конструктора v2 (client/ship-deck-sectors.html, server/ship_defaults.json, ТЗ_Корабль.md)
// без цен: экономика v3 другая. Массы — ПО УМОЛЧАНИЮ (допущение, т), потом подставим настоящие.
// Используется конструктором (shipyard.html) и полётом в системе (system.js — разгон и топливо).

// Сетка палуб 5 × 7, нос справа. Сектор обстрела каждой палубы задан вручную (v2 MANUAL_SECTOR_ROWS):
// 0 — нос, 1–2 — правый борт, 3 — корма, 4–5 — левый борт, «Ц» — центральная палуба (цитадель).
const DECK_ROWS = 5, DECK_COLS = 7, CITADEL_SECTOR = 6;
const DECK_SECTOR_ROWS = ['3445550', '3345500', '333Ц000', '3321100', '3221110'];
// СТАНЦИЯ В БОЮ — СВОЯ СЕТКА (слово пользователя 2026-12-31: «переделывай на станцию полноценную… заполни всё пространство станции»): 60 палуб станции — диск 8 × 8 без
// углов, координаты с STATION_GRID.base, поэтому палуба сама говорит, что она станции; сектор — по углу от центра (те же шесть по 60°, sectorOfAngle).
const STATION_GRID = { base: 100, n: 8, cit: [3, 4] };
const deckSector = (r, c) => { const b = STATION_GRID.base;
  if (r >= b) { if (r - b === STATION_GRID.cit[0] && c - b === STATION_GRID.cit[1]) return CITADEL_SECTOR; const m = (STATION_GRID.n - 1) / 2; return sectorOfAngle(Math.atan2(r - b - m, c - b - m)); }
  const ch = DECK_SECTOR_ROWS[r][c]; return ch === 'Ц' ? CITADEL_SECTOR : +ch; };
const SECTOR_NAMES = ['Нос', 'Правый борт (носовой)', 'Правый борт (кормовой)', 'Корма',
  'Левый борт (кормовой)', 'Левый борт (носовой)', 'Центральная палуба (цитадель)'];
// На цитадели всегда стоят жизнеобеспечение и радар (v2, требование пользователя).
const CITADEL_MANDATORY = ['life_support', 'radar'];

// Класс — по числу палуб. СЛОТЫ ФИКСИРОВАННЫЕ (ТЗ §7.0, решение пользователя 2026-12-06):
// цитадель 6, любая другая палуба 4. Раньше число модулей на палубу падало с числом палуб —
// пользователь назвал это усложнением. Формы библиотеки от этого не меняются.
const SHIP_CLASSES = [
  { decks: 1,  name: 'Корвет / Шаттл' },
  { decks: 2,  name: 'Фрегат / Челнок' },
  { decks: 4,  name: 'Эсминец / Клипер' },
  { decks: 6,  name: 'Крейсер / Баржа' },
  { decks: 12, name: 'Линкор / Лайнер' },
  { decks: 22, name: 'Дредноут / Танкер' },
  { decks: 60, name: 'Станция / Ковчег' },
];
const shipClass = n => SHIP_CLASSES.find(c => c.decks >= Math.max(1, n)) || SHIP_CLASSES[SHIP_CLASSES.length - 1];
// ВОЕННЫЙ ИЛИ ГРАЖДАНСКИЙ — ПО ЗАНЯТЫМ СЛОТАМ (решение пользователя 2026-12-09): «выбор зависит от
// числа орудий по отношению к числу модулей грузовых и колониальных… раз гражданских секций палуб
// больше занято, значит баржа». До этого показывали ОБА имени через косую черту — просто потому,
// что выбор не делался.
// Считаем СЛОТЫ, а не модули: модуль 3 уровня занимает вчетверо больше места, чем модуль 1 уровня,
// и «две пушки против двух трюмов» — это не одно и то же.
// Ничья и корабль, у которого нет ни того ни другого (разведчик, шахтёр), — ГРАЖДАНСКИЙ: военным
// корабль делает оружие, а не его отсутствие.
const CIVIL_PARTS = ['cargo', 'colonist'];
function shipKind(design) {
  let mil = 0, civ = 0;
  for (const m of designPlaced(design)) {
    if ((SHIP_PART[m.key] || {}).group === 'guns') mil += m.size;
    else if (CIVIL_PARTS.includes(m.key)) civ += m.size;
  }
  return mil > civ ? 'mil' : 'civ';
}
// Имя класса — ОДНО слово. В таблице они парой «военное / гражданское», выбор делает shipKind.
const classWords = cls => String((cls || {}).name || '').split('/').map(s => s.trim());
function shipClassName(design) {
  const w = classWords(shipClass((design.decks || []).length));
  return shipKind(design) === 'mil' ? w[0] : (w[1] || w[0]);
}
// Слотов у палубы: цитадель шире прочих (CITADEL_SLOTS/DECK_SLOTS в data.js).
const deckSlots = (r, c) => deckSector(r, c) === CITADEL_SECTOR ? CITADEL_SLOTS : DECK_SLOTS;
const designSlots = d => d.decks.reduce((s, dk) => s + deckSlots(dk[0], dk[1]), 0);

// ---------- Модуль с уровнем ----------
// В дизайне модуль записан строкой: 'engine' — 1 уровень, 'engine@2' — второй, 'engine@3' —
// третий (ТЗ §7.0: уровень модуля = уровень его компонентов, улучшения модуля нет). Размер
// модуля в слотах растёт с уровнем — partSlotSize (data.js).
const modKey = x => typeof x === 'string' ? x.split('@')[0] : '';
const modTier = x => { const t = typeof x === 'string' ? +x.split('@')[1] : 0; return t >= 1 && t <= 3 ? t : 1; };
const modId = (key, tier) => key + (tier > 1 ? '@' + tier : '');
const modName = x => { const p = SHIP_PART[modKey(x)]; if (!p) return modKey(x); const t = modTier(x);
  return p.name + (p.tiers ? ' — ' + p.tiers[t - 1] : t > 1 ? ' ' + t + ' ур.' : ''); };

// Модули — ЕДИНЫЙ перечень SHIP_PARTS (data.js, ТЗ §7.0): 18 видов. Масса и прочность выводятся
// из состава и степени прочности (partMass/partDurability) и зависят от УРОВНЯ модуля, поэтому
// в списке они для 1 уровня, а расчёт берёт уровень каждого модуля отдельно.
// Энергия (в секунду: gen — выработка, active — при действии, passive — постоянно) — ДОПУЩЕНИЕ,
// перенесённое с прежних 24 модулей; настоящие числа ведёт таблица влияния (components.js),
// этот набор нужен ручному полёту, пока таблица не загружена.
const SHIP_ENERGY = {
  engine:       { gen: 0, active: 5, passive: 0 },   // по уровню — ENGINE_POWER
  generator:    { gen: 0, active: 0, passive: 0 },   // энергию даёт сжиганием топлива, не gen
  reactor_atomic: { gen: SHIP_REACTOR_GEN[0], active: 0, passive: 0 },
  battery:      { gen: 0, active: 0, passive: 0 },
  gun_kinetic:  { gen: 0, active: 1, passive: 0 },
  gun_energy:   { gen: 0, active: 5, passive: 0 },   // стреляет энергией (цена выстрела — ТЗ, не задана)
  gun_missile:  { gen: 0, active: 1, passive: 0 },
  ecm:          { gen: 0, active: 0, passive: 3 },
  radar:        { gen: 0, active: 1, passive: 1 },
  shield:       { gen: 0, active: 5, passive: 0 },
  armor:        { gen: 0, active: 0, passive: 0 },
  life_support: { gen: 0, active: 0, passive: 2 },
  colonist:     { gen: 0, active: 0, passive: 2 },
  miner:        { gen: 0, active: 3, passive: 0 },
  repair:       { gen: 0, active: 2, passive: 0 },
  cargo:        { gen: 0, active: 0, passive: 0 },
  hangar:       { gen: 0, active: 0, passive: 1 },
  teleport:     { gen: 0, active: 40, passive: 0 },
};
const SHIP_MODULES = SHIP_PARTS.map(p => ({
  key: p.key, name: p.name, group: p.group, grade: p.grade, tiers: p.tiers,
  mass: partMass(p.key, 1), dur: partDurability(p.key, 1), ...(SHIP_ENERGY[p.key] || { gen: 0, active: 0, passive: 0 }),
}));
const SHIP_MODULE = Object.fromEntries(SHIP_MODULES.map(m => [m.key, m]));
// Масса палубы — из состава корпуса (DECK_FRAME в data.js), тем же правилом, что у модулей.
// Прежние 50 т были допущением тех времён, когда модуль весил 10–60 т; сейчас модуль весит
// сотни тонн, и каркас под него не может быть легче грузовика.
const SHIP_FRAME_MASS = deckMass();
// ДОПУЩЕНИЕ, перенос прежних модулей на уровни: бывший «двигатель» — 1 уровень, «ионный» — 2,
// третий продолжает ряд (тяга вдвое, энергии вчетверо). Парус и солнечные панели убраны (ТЗ §7.0:
// энергия только сжиганием топлива), поэтому движитель один — двигатель.
const ENGINE_REL = [1, 2, 4];
const ENGINE_POWER = [5, 100, 400];
const isEngine = k => modKey(k) === 'engine';

// ---------- Топливо и тяга ----------
// Три топлива — три класса скорости (пользователь): водород — медленные, тритий — средние,
// антиматерия — быстрые. Отношение тяги 1 : 10 : 100 — по ТЗ v2 §2.7.4 (разгон до 200 000 у.е.:
// водородный 10 ч, ядерный 1 ч, на металлическом водороде 6 мин). rel — тяга двигателя на этом
// топливе в долях «тритиевой»; yield — энергии за единицу топлива (газохранилище жжёт ≤ 1 ед. в
// секунду); tank — единиц на газохранилище (водород и тритий — v2 водород/гелий-3, у антиматерии
// ×10 плотнее — допущение). Топливо — настройка дизайна (d.fuel); нет — водород, у ионных — тритий.
// yield — ЭНЕРГОЁМКОСТЬ единицы топлива. Она ОДНА на всю игру (требование пользователя:
// «энергоёмкость должна быть универсальной»): по ней летит корабль, жгут генератор и здания
// колонии, майнит крипту майнинг-ферма. Источник — таблица пользователя (data/parts.json, поле
// fuel, страница components.html); loadParts переписывает эти числа, как только таблица
// загрузилась (applyFuelEnergy в components.js). Здесь — только значение до загрузки, равное
// таблице пользователя. Раньше тут жили старые 10 / 100 / 1000, и корабль с майнинг-фермой
// считали по ним, а здания и конструктор — по таблице 100 / 300 / 800.
// ТОПЛИВО — ЭТО ЭНЕРГОНОСИТЕЛИ, КОМПОНЕНТ «ЭНЕРГИЯ» ТРЁХ УРОВНЕЙ (ТЗ §5.4, решение пользователя
// 2026-12-06: «у нас нет больше генератора на водороде, есть энергоносители разного уровня начиная
// с дейтерия, соответственно выработка зависит от них»). Водород, тритий и антиматерия как топливо
// отменены: водород остался сырьём, из которого энергоноситель делают.
//   yield — сколько энергии даёт ОДНА единица при сжигании (200 / 500 / 1300, таблица пользователя; до 2026-12-09 — 100 / 300 / 800);
//   tank  — предел запаса на корабле, ТЗ §7.0 «ограничь сотней» (SHIP_GEN_KEEP), один на корабль;
//   rel   — прежний «класс скорости», нужен только запасному расчёту до загрузки таблицы.
// Ключи совпадают с ключами компонентов, поэтому заправка берёт энергоносители прямо из трюма
// и со склада колонии (Ship.refuel), а не из воздуха.
const FUEL = {
  energy1: { name: 'Дейтерий',             tier: '1 уровень', rel: 0.1, yield: 200, tank: SHIP_GEN_KEEP },
  energy2: { name: 'Углеводороды',         tier: '2 уровень', rel: 1,   yield: 500, tank: SHIP_GEN_KEEP },
  energy3: { name: 'Аннигилят', tier: '3 уровень', rel: 10,  yield: 1300, tank: SHIP_GEN_KEEP },
};
const FUEL_KEYS = Object.keys(FUEL);
// ПРИОРИТЕТ ТОПЛИВА МЕНЯЕТСЯ С РЕЖИМОМ (решение пользователя 2026-12-06: «научи в разных режимах жечь
// разное топливо»; «сейчас стоит приоритет на сжигание дешёвого топлива, а приоритет должен меняться
// с режимом»). В системе — сначала дешёвое: короткие перелёты, бака хватает и на дейтерии. В
// межзвёздном пространстве — сначала дорогое: батарея старше даёт в разы больше времени тяги, и
// перелёт к соседней звезде умещается в несколько баков вместо десятков.
const FUEL_PRIORITY = { sys: ['energy1', 'energy2', 'energy3'], deep: ['energy3', 'energy2', 'energy1'] };
// ЭНЕРГИЯ И ТОПЛИВО СЧИТАЮТСЯ ЗА КАЖДУЮ СЕКУНДУ РАБОТЫ ДВИГАТЕЛЯ (решение пользователя 2026-11-27:
// «считать энергопотребление и сжигание топлива за каждую секунду разгона; только инерционный
// полёт не жжёт энергии, торможение тоже жжёт»). Раньше это был 60-секундный цикл v2, и полёт
// выходил в 60 раз дешевле: межзвёздный скачок шаттла стоил меньше одного трития. Разгон и
// торможение жгут (system.js — ∫тяга dt, galaxy.js — по времени тяги с долей AP_BRAKE на
// торможении), инерция и скачок — нет.
const ENERGY_CYCLE = 1;
// Чем корабль заправлен: выбор игрока (d.fuel), по умолчанию — энергоноситель уровня двигателя.
const designFuel = d => FUEL[d.fuel] ? d.fuel
  : 'energy' + Math.max(1, Math.max(0, ...d.decks.map(x => Math.max(0, ...x[2].map(k => isEngine(k) ? modTier(k) : 0)))));

// Средний корабль библиотеки: средняя масса и среднее число «двигателей» (в единицах ENGINE_REL)
// среди дизайнов с двигателями. Калибровка (thrustK): средний корабль на тритии пересекает систему
// (2 × SYSTEM_RADIUS) за SHIP_CROSS_T с с разгоном и торможением (data.js, требование пользователя).
// ЭТАЛОН КАЛИБРОВКИ — отдельная встроенная сборка, не корабль из библиотеки. Раньше средние
// брались по библиотеке, и стоило снять с кораблей оборудование (а это делает пользователь
// в конструкторе), как двигателей не оставалось и калибровка рушилась делением на ноль.
// Эталон — «средний крейсер» прежней библиотеки: 6 палуб, 3 двигателя, девять генераторов
// (газохранилище и реактор слиты в генератор — ТЗ §7.0), четыре кинетических орудия вместо
// прежних оружейных модулей, жизнеобеспечение и радар. ВСЁ 1 УРОВНЯ (решение пользователя
// 2026-12-06: «стартовые модули на всех кораблях ставь 1 уровня») — так сборка целиком влезает
// в слоты: модуль 2 уровня занял бы два слота, и три двигателя на палубу уже не вошли бы.
// Менять эталон = менять масштаб времени во всей игре.
const CAL_SHIP = { name: 'эталон калибровки', fuel: 'tritium', decks: [
  [2, 4, ['gun_kinetic', 'gun_kinetic', 'battery']],
  [2, 5, []],
  [3, 3, ['gun_kinetic', 'gun_kinetic', 'generator', 'generator']],
  [2, 2, ['engine', 'engine', 'engine', 'generator']],
  [1, 3, ['generator', 'generator', 'generator', 'generator']],
  [2, 3, ['life_support', 'radar', 'generator', 'generator']],
] };
let _avg = null;
function avgShip() {
  if (_avg) return _avg;
  const mods = designPlaced(CAL_SHIP);
  const eng = mods.reduce((s, m) => s + (isEngine(m.key) ? ENGINE_REL[m.tier - 1] : 0), 0);
  const mass = CAL_SHIP.decks.length * SHIP_FRAME_MASS + mods.reduce((s, m) => s + partMass(m.key, m.tier), 0);
  _avg = { mass, engines: eng || 1, n: 1 };
  return _avg;
}
// ---------- ДВА РЕЖИМА ТЯГИ (решение пользователя 2026-12-06: «подход хороший, пробуем») ----------
// Одна формула не могла дать сразу и спокойный полёт между планетами, и быстрый разгон до скачка:
// время между планетами задаёт ускорение на малой скорости, расход на скачок — секунды тяги до
// света, а потребление двигателей пользователь трогать не велел. Поэтому режимы разведены по месту:
//
// 1) В СИСТЕМЕ (внутри её границы) — ПОСТОЯННОЕ ускорение a₀ = тяга × доля энергии ÷ масса
//    (THRUST_SCALE, components.js). Эталон CAL_SHIP — SHIP_SYS_A = 20 ед./с² (с 2026-12-07, было 40):
//    ближняя планета (5 а. е.) за ~12 с, вся система (500 а. е.) за ~123 с с торможением автопилота.
//    Функции accelAt / timeToSpeed / stopDistance / brakeSpeed / travelTime — этот режим.
// 2) В МЕЖЗВЁЗДНОМ ПРОСТРАНСТВЕ — двигатель даёт больше тяги на ту же энергию (DEEP_THRUST — во
//    сколько раз; число выводится из эталона, а не из таблицы) и ускорение ПАДАЕТ со скоростью
//    («в начале ускорение большое и потом падает логарифмически»):
//        a(v) = a₀ · DEEP_THRUST / (1 + K·ln(1 + B·u)),  u = v/c
//    Эталон доходит до 0,98 c за SHIP_LIGHT_T = 30 с (с 2026-12-07, было 60: расход на перелёт вдвое меньше). Функции deepAccelAt / deepTimeTo / deepStop /
//    deepBrakeSpeed — этот режим (карта галактики, оценки скачка). Им передаётся a₀ корабля В СИСТЕМЕ,
//    множитель они берут сами. Расход за секунду тяги в обоих режимах ОДИН — потребление двигателей
//    не меняется, дешевле становится только потому, что до скорости скачка короче.
// Формулы падающего закона (m — доля тяги на торможении), I(u) = ∫₀ᵘ ln(1 + Bx) dx, J(u) = ∫₀ᵘ x·ln(1 + Bx) dx:
//   время разгона 0 → v:      t = c / a · (u + K·I(u))
//   путь разгона/торможения:  s = c² / (m·a) · (u²/2 + K·J(u))
// B, K — ДОПУЩЕНИЕ формы: при K = 0,5 у света ускорение 0,45 от стартового.
const ACCEL_FALL_K = 0.5, ACCEL_FALL_B = 10;
const fallI = u => { const B = ACCEL_FALL_B, Y = 1 + B * u; return (Y * Math.log(Y) - B * u) / B; };
const fallJ = u => { const B = ACCEL_FALL_B, Y = 1 + B * u, L = Math.log(Y); return (Y * Y / 2 * L - Y * Y / 4 - Y * L + Y - 0.75) / (B * B); };
function timeToSpeedK(v, a0, K) { const u = Math.max(0, v) / SHIP_LIGHT; return SHIP_LIGHT / a0 * (u + K * fallI(u)); }
function stopDistK(v, a0, K, m) { const u = Math.max(0, v) / SHIP_LIGHT; return SHIP_LIGHT * SHIP_LIGHT / (m * a0) * (u * u / 2 + K * fallJ(u)); }
function brakeSpeedK(s, a0, K, m) {
  if (!(s > 0)) return 0;
  if (stopDistK(SHIP_LIGHT, a0, K, m) <= s) return SHIP_LIGHT;
  let lo = 0, hi = 1;
  for (let i = 0; i < 50; i++) { const u = (lo + hi) / 2; if (stopDistK(u * SHIP_LIGHT, a0, K, m) > s) hi = u; else lo = u; }
  return lo * SHIP_LIGHT;
}
// calibrate().a — ускорение эталона в системе (запасному расчёту thrustK, пока таблица не загружена).
let _cal = null;
function calibrate() { return _cal || (_cal = { a: SHIP_SYS_A, K: ACCEL_FALL_K }); }
// Во сколько раз межзвёздная тяга больше системной: эталон (a₀ = SHIP_SYS_A) до 0,98 c за SHIP_LIGHT_T.
// Выводится из ДВУХ КОНСТАНТ, а не из таблицы пользователя, — поэтому не съедает правки тяги.
let _deep = null;
function deepThrust() {
  if (_deep) return _deep;
  let lo = 1e-3, hi = 1e6;
  for (let i = 0; i < 100; i++) { const m = Math.sqrt(lo * hi); if (timeToSpeedK(0.98 * SHIP_LIGHT, SHIP_SYS_A * m, ACCEL_FALL_K) > SHIP_LIGHT_T) lo = m; else hi = m; }
  return (_deep = Math.sqrt(lo * hi));
}
// Автопилот (пользователь: «полёты естественнее — инерция, развороты, пересчёт курса»):
//  - тяга только вдоль носа, нос разворачивается не быстрее TURN_RATE рад/с — повороты дугой,
//    перед торможением корабль разворачивается кормой вперёд (~2 с на 180°);
//  - торможение планируется на AP_BRAKE доли тяги: начинается раньше и мягче, запас остаётся
//    на разворот и догон графика.
// СИЛУЭТ КОРАБЛЯ ПО ПАЛУБАМ (перенесено из viewport.js: та же геометрия нужна и без экрана — ядру боя js/battle-sim.js). Столбец сетки —
// вдоль корпуса (больший — к носу), строка — поперёк; нос в +X. Рисуют viewport.js (drawShipBody) и scene3d.js (hull, hullLen).
const SHIP_ART = { gap: 0.06, nose: 0.85, tail: 0.35 };   // доли клетки: зазор, вынос носа, срез кормы

// Клетки корпуса в единицах сетки, центр — в середине габарита, +X к носу.
function shipCells(design) {
  const d = design && design.decks && design.decks.length ? design : null;
  if (!d) return [{ x: 0, y: 0, nose: true, tail: true }];
  let minC = Infinity, maxC = -Infinity, minR = Infinity, maxR = -Infinity;
  for (const [r, c] of d.decks) {
    if (c < minC) minC = c; if (c > maxC) maxC = c;
    if (r < minR) minR = r; if (r > maxR) maxR = r;
  }
  const cx = (minC + maxC) / 2, cy = (minR + maxR) / 2;
  return d.decks.map(([r, c]) => ({
    x: c - cx, y: r - cy,
    nose: c === maxC,                       // передняя палуба — с клином
    tail: c === minC,                       // задняя — срез под двигатели
  }));
}

// Габарит силуэта в клетках: сколько клеток вдоль и поперёк.
function shipSpan(design) {
  const cells = shipCells(design);
  const xs = cells.map(p => p.x), ys = cells.map(p => p.y);
  return { w: Math.max(...xs) - Math.min(...xs) + 1, h: Math.max(...ys) - Math.min(...ys) + 1 };
}

// МЕСТА ОРУДИЙ: направление — от центра рамки палуб к палубе орудия (центральная палуба стреляет как носовая — слово пользователя 2026-12-19),
// половина сектора — по виду орудия (GUN_ARC, ТЗ §10.2), 360° — полная сфера. Одна мерка на экран системы (shipGuns) и ядро боя.
function gunMounts(design) {
  const d = design; if (!d || !d.decks) return [];
  let minC = Infinity, maxC = -Infinity, minR = Infinity, maxR = -Infinity;
  for (const [r, c] of d.decks) { minC = Math.min(minC, c); maxC = Math.max(maxC, c); minR = Math.min(minR, r); maxR = Math.max(maxR, r); }
  const cx = (minC + maxC) / 2, cy = (minR + maxR) / 2;
  return designPlaced(d).filter(m => GUN_ANIM[m.key]).map((g, i) => {
    const lx = g.deck[1] - cx, ly = g.deck[0] - cy, mid = Math.hypot(lx, ly) < 0.5, half = GUN_ARC[g.key] != null ? GUN_ARC[g.key] : Math.PI / 2;
    return Object.assign({}, g, { id: g.key + ':' + i, full: half >= Math.PI - 1e-9, dir: mid ? 0 : Math.atan2(ly, lx), half, range: gunRange(g.key, g.tier) });
  });
}
const AP_BRAKE = 0.5, TURN_RATE = 1.6;
// ПОВОРОТ — ОТ РАЗГОНА, ИНЕРЦИЯ ПОВОРОТА — ОТ МАССЫ (слова пользователя 2026-12-26: «поворот должен зависеть от ускорения корабля, нужно
// задать зависимость»; «а от размера должна зависеть инерция поворота и скорость гашения поворота» — «по массе»; «правила единые как для
// боевой комнаты, так и для мира»). Предельная скорость поворота = TURN_RATE × √(разгон ÷ TURN_REF_A): эталон с разгоном 20 поворачивает
// на прежних 1,6 рад/с, вдесятеро медленный — втрое медленнее. Время раскрутки вращения до предела и гашения до нуля = TURN_SPIN_T ×
// √(масса ÷ TURN_REF_MASS), масса — с грузом; опора — Перехватчик Юркий (2 600 т, 0,25 с). Числа — допущения, подбираются в боевой комнате.
const TURN_REF_A = 20, TURN_SPIN_T = 0.25, TURN_REF_MASS = 2600;
const turnRateOf = accel => accel > 0 ? TURN_RATE * Math.sqrt(accel / TURN_REF_A) : 0;
const turnSpinOf = mass => TURN_SPIN_T * Math.sqrt(Math.max(1, mass || TURN_REF_MASS) / TURN_REF_MASS);
// Шаг вращения к курсу want: o.heading, o.wTurn — угол и скорость вращения; wMax — предел (turnRateOf), spin — время раскрутки (turnSpinOf).
// Разгоняет вращение не быстрее wMax ÷ spin и гасит заранее, чтобы встать на курс (как торможение автопилота, только по углу).
function turnStep(o, want, dt, wMax, spin) {
  if (!(wMax > 0) || !(dt > 0)) { o.wTurn = 0; return; }
  const al = wMax / Math.max(0.02, spin || 0), d = Math.atan2(Math.sin(want - o.heading), Math.cos(want - o.heading)), w0 = o.wTurn || 0;
  if (Math.abs(d) < 1e-4 && Math.abs(w0) <= al * dt) { o.heading = want; o.wTurn = 0; return; }
  const vStop = Math.sign(d) * Math.min(wMax, Math.sqrt(2 * al * Math.abs(d)));
  o.wTurn = w0 + Math.max(-al * dt, Math.min(al * dt, vStop - w0));
  // не перескочить курс за один шаг, если вращение уже гасится
  const step = o.wTurn * dt; o.heading += Math.abs(step) > Math.abs(d) && Math.sign(step) === Math.sign(d) && Math.abs(o.wTurn) <= al * dt * 2 ? d : step;
}
// ПОВОРОТ В БОЮ СТОИТ СКОРОСТИ (слово пользователя 2026-12-31: «при поворотах в режиме боя сделай потери скорости частичную, которую нужно компенсировать
// включением тяги, чтоб скорость сохранить»): курс (направление скорости) сменился на dA радиан — скорость × exp(−K·|dA|): 90° — минус 21 %, 180° — минус 38 %.
// Одно правило на ядро боя (stepShip) и полёт игрока в боевом режиме или в бою (system.js). Аппаратов и ракет не касается. K — ДОПУЩЕНИЕ.
const BATTLE_TURN = { K: 0.15 };
function turnLoss(o, vx0, vy0) {
  const a = Math.hypot(vx0, vy0), b = Math.hypot(o.vx, o.vy); if (!(BATTLE_TURN.K > 0) || a < 1e-6 || b < 1e-6) return;
  const d = Math.abs(Math.atan2(vx0 * o.vy - vy0 * o.vx, vx0 * o.vx + vy0 * o.vy)); if (!(d > 0)) return;
  const k = Math.exp(-BATTLE_TURN.K * d); o.vx *= k; o.vy *= k;
}
// Ручное вращение: dir = −1 / 0 / +1 — к пределу в свою сторону или к остановке, с той же инерцией.
function turnHold(o, dir, dt, wMax, spin) {
  const al = wMax / Math.max(0.02, spin || 0), w0 = o.wTurn || 0, want = dir * wMax;
  o.wTurn = w0 + Math.max(-al * dt, Math.min(al * dt, want - w0));
  o.heading += o.wTurn * dt;
}
// МАНЁВР ПО ВЫСОТЕ (F у игрока, уклонение ИИ в бою) — одно правило на мир и бой (слова пользователя 2026-12-26: «корабль очень быстро меняет
// высоту, лучше сделать это не так быстро, а для уворачивания от астероидов при манёвре надо гасить скорость, чтоб успеть увернуться»;
// «скорость изменения высоты должна зависеть от скорости корабля, а не быть абсолютным значением»; «11 с у тяжёлого и 24 с на месте очень
// долго… возможно, тоже нужна не прямая зависимость»; «думаю, от 3 до 12 секунд достаточно»). Предел вертикальной скорости растёт с корнем
// скорости корабля: V0 + K × √скорость, не больше VCAP (на месте — V0, маневровыми); разгон по высоте — A0 + AK × разгон корабля. Вся толща
// высот (24 ед.) проходится за 3 с (быстрый юркий) … 12 с (тяжёлый на месте). Смысл торможения: медленнее летишь — камень дальше по времени,
// а предел по высоте падает лишь корнем. Числа — допущения под слова пользователя.
const DODGE_RULE = { V0: 2.2, K: 0.8, VCAP: 10, A0: 1.5, AK: 0.25 };
const dodgeVmax = v => Math.min(DODGE_RULE.VCAP, DODGE_RULE.V0 + DODGE_RULE.K * Math.sqrt(Math.abs(v || 0)));
// Шаг манёвра. o.dodge — смещение от своей высоты, o.dodgeV — вертикальная скорость, o.dodgeDir — направление (±1; 0 — домой).
// v — скорость корабля, accel — его разгон, lo/hi — пределы смещения (толща высот − своя высота). hold — манёвр идёт (иначе — домой).
// У края толщи — к противоположному краю.
function dodgeStep(o, hold, v, accel, dt, lo, hi, rnd = Math.random) {
  const vm = dodgeVmax(v), a = DODGE_RULE.A0 + DODGE_RULE.AK * Math.max(0, accel || 0), off = o.dodge || 0, w0 = o.dodgeV || 0;
  let want;
  if (hold) {
    if (!o.dodgeDir) { const dn = -lo, up = hi; o.dodgeDir = Math.abs(dn - up) < 1 ? (rnd() < 0.5 ? -1 : 1) : dn < up ? -1 : 1; }
    if (off >= hi - 1e-6) o.dodgeDir = -1; else if (off <= lo + 1e-6) o.dodgeDir = 1;
    const edge = o.dodgeDir > 0 ? hi - off : off - lo;                         // успеть остановиться у края
    want = o.dodgeDir * Math.min(vm, Math.sqrt(2 * a * Math.max(0, edge)));
  } else { o.dodgeDir = 0; want = -Math.sign(off) * Math.min(vm, Math.sqrt(2 * a * Math.abs(off))); }
  let w = w0 + Math.max(-a * dt, Math.min(a * dt, want - w0));
  let n = off + w * dt;
  if (n > hi) { n = hi; w = 0; } else if (n < lo) { n = lo; w = 0; }
  if (!hold && Math.sign(n) !== Math.sign(off) && off !== 0) { n = 0; w = 0; }   // дома
  o.dodge = n; o.dodgeV = w;
}
// Время уйти по высоте на dh (с места, с нынешней вертикальной скоростью vh в нужную сторону): разгон a до предела vm, дальше — ровно.
function dodgeTime(dh, vh, v, accel) {
  const vm = dodgeVmax(v), a = DODGE_RULE.A0 + DODGE_RULE.AK * Math.max(0, accel || 0), v0 = Math.max(0, Math.min(vm, vh || 0));
  const t1 = (vm - v0) / a, d1 = v0 * t1 + a * t1 * t1 / 2;
  if (dh <= d1) return (-v0 + Math.sqrt(v0 * v0 + 2 * a * dh)) / a;
  return t1 + (dh - d1) / vm;
}
// ЩИТЫ — одно правило на мир и бой (ТЗ §10.3; слова пользователя 2026-12-26: щит «20 — 50 — 100»; прикрывает свой сектор и два соседних,
// щит цитадели — носовой; урон делится поровну между щитами, прикрывающими сектор удара, сверх их заряда — пропадает; «щит должен защищать от
// потоков частиц, принимая урон на себя… должен садить щиты… щит должен быть с борта, с которого идёт поток частиц»). Гасит: лучи, взрыв
// ракеты рядом, волну реактора, метеорный поток. Подзаряд — энергией корабля, не быстрее PART_ENERGY_VALUE.shield в секунду; единица заряда
// стоит PART_CAP_VALUE.shield ÷ ёмкость (полный подзаряд 1 000 / 2 000 / 3 000 — пробно).
// × 2,5 вслед за уроном лучей (слово пользователя 2026-12-26: «подняв урон лучам, мы не подняли щиты — преимущество кинетики обход щитов»)
// шаг 5 калибровки (2026-12-27) — ещё × 1,6: один луч 2 ур. (100) щит 2 ур. не пробивает, три (300) пробивают; лучи с дальности 4 / 6 / 8 не должны снимать
// щиты кинетики, пока та сближается
// слово пользователя 2026-12-27: «щиты как полтора выстрела в упор лучей — 30 — 90 — 180»
const SHIELD_CAP = [30, 90, 180];   // слова пользователя 2026-12-27: «увеличь щиты до 100 — 200 — 400»; затем «щиты × 1,5 + кинетика × 1,5 — тогда вот этот вариант»
const SHIELD_KINDS = new Set(['beam', 'blast', 'flak', 'wave', 'stream']);
const shieldRing = sec => [sec, (sec + 5) % 6, (sec + 1) % 6];
// ПОДЗАРЯД ЩИТА — ЗА SHIELD_CHARGE_T с ПРИ ПОЛНОЙ ПОДАЧЕ (слова пользователя 2026-12-26: «нужна скорость зарядки щита примерно в 4 секунды
// при полной подаче энергии»; «чтоб щиты чуть дольше перезаряжались, чем орудия лазерные — иначе можно сделать непробиваемые сборки»; луч —
// 3 с): полная подача — потребление щита PART_ENERGY_VALUE.shield в секунду, значит единица заряда стоит потребление × 4 ÷ ёмкость.
const SHIELD_CHARGE_T = 4;
const shieldUnitE = tier => PART_ENERGY_VALUE.shield[tier - 1] * SHIELD_CHARGE_T / SHIELD_CAP[tier - 1];
// Сектор по углу удара относительно носа (рад): 0 нос, 1–2 правый борт (носовой, кормовой), 3 корма, 4–5 левый (кормовой, носовой).
function sectorOfAngle(a) {
  const d = Math.atan2(Math.sin(a), Math.cos(a)) * 180 / Math.PI;
  if (Math.abs(d) <= 30) return 0; if (d > 30 && d <= 90) return 1; if (d > 90 && d <= 150) return 2;
  if (d < -30 && d >= -90) return 5; if (d < -90 && d >= -150) return 4; return 3;
}
const SECTOR_MID = [0, 60, 120, 180, -120, -60].map(x => x * Math.PI / 180);   // середина сектора от носа
// Щиты сборки: { id, deck, tier, cover, cap, mid } — mid — середина прикрытой дуги от носа (свой сектор).
function shieldMounts(d) {
  return designPlaced(d).filter(p => p.key === 'shield').map((p, i) => {
    const sec = deckSector(p.deck[0], p.deck[1]), own = sec === CITADEL_SECTOR ? 0 : sec;
    return { id: p.deck[0] + ':' + p.deck[1] + ':' + i, deck: p.deck[0] + ':' + p.deck[1], tier: p.tier, cover: shieldRing(own), cap: SHIELD_CAP[p.tier - 1], mid: SECTOR_MID[own] };
  });
}
// Принять урон щитами: list — щиты (с полем charge), sec — сектор удара. Делят поровну; есть хоть один заряженный щит — урон в корпус не идёт
// (сверх заряда пропадает). Возврат { left (в корпус), took, hit: [щиты, принявшие урон] }.
function shieldTake(list, sec, dmg) {
  const H = list.filter(h => !h.dead && h.charge > 1e-9 && h.cover.includes(sec));
  if (!H.length) return { left: dmg, took: 0, hit: [] };
  const per = dmg / H.length; let took = 0;
  for (const h of H) { const t = Math.min(h.charge, per); h.charge -= t; took += t; }
  // ЩИТ ПРОБИВАЕМ (слово пользователя 2026-12-27: «что щиты пробиваемы и что один луч не пробьёт щит»): щит снимает с удара не больше своего заряда,
  // остаток идёт в корпус
  return { left: Math.max(0, dmg - took), took, hit: H };
}
// ПИТАНИЕ ЩИТОВ (слово пользователя 2026-12-26: «если мощности не хватает для щитов, то в полёте они работают только когда не работает
// двигатель»): потребность щитов — сумма PART_ENERGY_VALUE.shield; выработки (shipTotals.energySupply) хватает на щиты сверх пассивных систем
// и двигателей — щиты работают всегда, не хватает — только пока двигатель не тянет. Выключенный щит не держит удар и не заряжается.
// Подзаряд — из избытка выработки над пассивными системами и (на тяге) двигателями. tot — shipTotals корабля, thrusting — двигатель тянет.
// АККУМУЛЯТОРЫ ДЕРЖАТ ЩИТЫ (слово пользователя 2026-12-26: «щиты можно усилить аккумуляторами, если энергии не хватает, чтоб в бою брать
// оттуда»): на тяге с нехваткой выработки щиты работают из накопленного store (заряд аккумуляторов и прочих накопителей), пока его хватает —
// забирают своё потребление (need × dt) на работу и подзаряд; fromStore — сколько взять из накопленного.
// storeOnly — вся энергия корабля уже сведена в накопленное (ядро боя: выработка сверх двигателей копится в store): щиты берут своё
// потребление оттуда, сколько есть.
function shieldPower(tot, thrusting, list, dt, store = 0, storeOnly = false) {
  const need = list.reduce((a, h) => a + (h.dead ? 0 : PART_ENERGY_VALUE.shield[h.tier - 1]), 0);
  if (storeOnly) { const e = Math.min(need * dt, Math.max(0, store)); return { on: store > 0, need, pool: e, fromStore: e }; }
  const sup = (tot && tot.energySupply) || 0, pas = (tot && tot.energyPassive) || 0, drv = (tot && tot.energyDrive) || 0;
  const enough = sup - pas - drv >= need;
  if (enough || !thrusting) return { on: true, enough, need, pool: Math.max(0, sup - pas - (thrusting ? drv : 0)) * dt, fromStore: 0 };
  const e = need * dt;
  return store >= e ? { on: true, enough, need, pool: e, fromStore: e, battery: true } : { on: false, enough, need, pool: 0, fromStore: 0 };
}
// Подзаряд щитов за шаг: pool — энергия, отданная щитам (shieldPower); каждый щит — не быстрее своего потребления
// PART_ENERGY_VALUE.shield. Возврат — потраченная энергия.
function shieldRegen(list, dt, pool) {
  let used = 0;
  for (const h of list) { if (h.dead || h.charge >= h.cap) continue;
    const per = shieldUnitE(h.tier), e = Math.min(pool - used, PART_ENERGY_VALUE.shield[h.tier - 1] * dt, (h.cap - h.charge) * per);
    if (!(e > 0)) continue; h.charge += e / per; used += e; }
  return used;
}
// ВЗЛЁТ (ТЗ §6.0, TAKEOFF в data.js): секунды t и секунды ПОЛНОЙ тяги thrust (весь взлёт — полная тяга).
// body — тело системы, accel — разгон корабля С ГРУЗОМ (в нём уже мощь двигателей и масса), lift — у
// колонии этого тела есть космический лифт. Луна, крупный астероид, сектор поля и лифт — бесплатно, за
// минимальное время; газовый гигант — уход с низкой орбиты, не взлёт с поверхности: бесплатно (допущение).
// ОДНА функция на экран, авторейсы, NPC и прогоны — второй формулы не заводить.
function takeoffSpec(body, accel, lift) {
  const T0 = TAKEOFF.t[0], T1 = TAKEOFF.t[1];
  if (!body) return { t: T0, thrust: 0, free: 'нет тела' };
  const why = lift ? 'космический лифт' : body.sector ? 'поле астероидов'
    : body.inBelt || body.type === 'asteroid' ? 'астероид' : body.moonOf != null ? 'луна'
    : PLANET_TYPES[body.type] && PLANET_TYPES[body.type].lowOrbit ? 'низкая орбита' : null;
  if (why) return { t: T0, thrust: 0, free: why };
  const g = (body.gSurf || 0) / 9.81, a = accel > 0 ? accel : 1e-9;
  const t = Math.min(T1, Math.max(T0, TAKEOFF.base + TAKEOFF.k * g * SHIP_SYS_A / a));
  return { t, thrust: t, free: null, g };
}
// В СИСТЕМЕ — постоянное ускорение.
const accelAt = (a0, v) => a0;
const timeToSpeed = (a0, v) => a0 > 0 ? Math.max(0, v) / a0 : Infinity;
const stopDistance = (v, a0, m = 0.85) => v * v / (2 * m * a0);
const brakeSpeed = (s, a0, m = 0.85) => Math.min(SHIP_LIGHT, Math.sqrt(Math.max(0, 2 * m * a0 * s)));
// В МЕЖЗВЁЗДНОМ ПРОСТРАНСТВЕ — усиленная тяга, ускорение падает со скоростью. a0 — системное.
const deepAccelAt = (a0, v) => a0 * deepThrust() / (1 + ACCEL_FALL_K * Math.log(1 + ACCEL_FALL_B * Math.max(0, v) / SHIP_LIGHT));
const deepTimeTo = (a0, v) => a0 > 0 ? timeToSpeedK(v, a0 * deepThrust(), ACCEL_FALL_K) : Infinity;
const deepStop = (v, a0, m = 0.85) => stopDistK(v, a0 * deepThrust(), ACCEL_FALL_K, m);
const deepBrakeSpeed = (s, a0, m = 0.85) => brakeSpeedK(s, a0 * deepThrust(), ACCEL_FALL_K, m);
// Скорость, с которой корабль из межзвёздного пространства входит в систему: такая, чтобы системной
// тягой (на торможении AP_BRAKE) успеть остановиться на 80 % радиуса системы. Межзвёздное торможение
// заканчивается на ней у границы, а не у звезды: иначе системная тяга не погасила бы скорость.
// ПОТОЛОК СКОРОСТИ ВХОДА (слово пользователя 2027-01-02: «корабль после прыжка влетает в систему на огромной скорости… можно не успеть
// среагировать на угрозы сразу после влёта; нужно начинать торможение раньше, чтоб скорость влёта была комфортной»): угрозу на курсе видно на
// 360 ед. (Scene3D.NEAR: 20 × 18) и не дальше 4 с пути (system.js DODGE.LOOK) — на 90 ед./с её видно за все 4 с. Остальное гасит межзвёздное
// торможение до границы (тяга там сильнее). ДОПУЩЕНИЕ: меняется здесь, прочие (galaxy.js, flight.js, прикидки) берут edgeSpeed.
const ENTRY_V_MAX = 90;
const edgeSpeed = a0 => Math.min(ENTRY_V_MAX, brakeSpeed(0.8 * SYSTEM_RADIUS, a0, AP_BRAKE));

let _thrustK = null;
function thrustK() {
  if (_thrustK) return _thrustK;
  _thrustK = calibrate().a * avgShip().mass / avgShip().engines;   // тяга тритиевого двигателя, т·ед./с²
  return _thrustK;
}

// Дизайн: { name, fuel?, decks: [[row, col, [модули…]], …] }; модуль — 'ключ' или 'ключ@уровень'.
// В палубу влезает столько модулей, сколько позволяют её СЛОТЫ: модуль 1 уровня занимает 1 слот,
// 2 уровня — 2, 3 уровня — 4 (ТЗ §7.0). Что не влезло — не установлено, как и прежде.
// Раскладка сборки из библиотеки (findDesign) и собственной сборки корабля (shipDesign) не меняется — считается раз и ОБЩАЯ, только читать. Дизайн, который
// правит конструктор, сюда не входит и считается каждый раз.
const placedKeep = new WeakMap();
function designPlaced(d) {
  const k = placedKeep.get(d); if (k) return k;
  const out = designPlacedCalc(d); if (k === null) placedKeep.set(d, out);
  return out;
}
function designPlacedCalc(d) {
  const out = [];
  for (const [r, c, mods] of d.decks) {
    let free = deckSlots(r, c);
    for (const x of mods || []) {
      const key = modKey(x); if (!key || !SHIP_PART[key]) continue;
      const tier = modTier(x), size = partSlotSize(tier, key);   // ангар — 4 слота при любом уровне
      if (size > free) continue;
      free -= size;
      out.push({ key, tier, size, deck: [r, c] });
    }
  }
  return out;
}
const designModules = d => designPlaced(d).map(m => m.key);
// ЁМКОСТЬ ТРЮМА (решение пользователя 2026-12-07): «ёмкость грузового отсека 2000 на 1 занимаемый
// модуль, и 8000 будет застройка всей палубы, с бонусом +2000 за специализацию отсека под груз;
// прокачка грузового отсека не ведёт к росту вместимости, но увеличивает дальность и силу захвата
// грузов в открытом космосе — пока фиксируем захват на уровне ТЗ». Ёмкость больше НЕ выводится из
// таблицы влияния (capSolid × число компонентов): после смены состава трюма (ТЗ §5.7, 20
// конструктивных вместо 2) она молча выросла вдесятеро, до 290 400 у фрегата.
// Палуба целиком из грузовых отсеков (все слоты заняты ими) — 4 × 2 000 + 2 000 = 10 000
// (прочтение «8000 … с бонусом +2000» как 8 000 плюс бонус — уточнить у пользователя).
const CARGO_PER_MODULE = 2000, CARGO_DECK_BONUS = 2000;
function cargoCapacity(d) {
  const placed = designPlaced(d), cargo = placed.filter(m => m.key === 'cargo');
  let cap = cargo.length * CARGO_PER_MODULE;
  for (const dk of d.decks || []) {
    const on = placed.filter(m => m.deck && m.deck[0] === dk[0] && m.deck[1] === dk[1]);
    const used = on.reduce((a, m) => a + m.size, 0);
    if (on.length && on.every(m => m.key === 'cargo') && used >= deckSlots(dk[0], dk[1])) cap += CARGO_DECK_BONUS;
  }
  return cap;
}
const designUsedSlots = d => designPlaced(d).reduce((s, m) => s + m.size, 0);
// Захват груза в космосе (CAPTURE в data.js): радиус в мировых единицах и сила — от числа и уровня грузовых модулей.
function captureOf(d) {
  let reach = 0, force = 0;
  for (const m of designPlaced(d)) if (m.key === 'cargo') { reach += CAPTURE.reachAU[m.tier - 1] * AU; force += CAPTURE.force[m.tier - 1] * AU; }
  return { reach, force };
}
// Скорость груза (мировые ед./с) под лучами захвата: каждый корабль тянет к себе с силой × (1 − d ÷ радиус), вне
// радиуса не тянет; несколько кораблей — векторная сумма, перетягивает сильнейший. pullers: [{ x, y, reach, force }].
function captureVel(item, pullers) {
  let vx = 0, vy = 0;
  for (const p of pullers) {
    const dx = p.x - item.x, dy = p.y - item.y, d = Math.hypot(dx, dy);
    if (!(p.reach > 0) || d >= p.reach || d < 1e-9) continue;
    const v = p.force * (1 - d / p.reach);
    vx += dx / d * v; vy += dy / d * v;
  }
  return { x: vx, y: vy };
}

// Всё о корабле по дизайну. Ускорение — мировые ед./с² (как SHIP_LIGHT), dv — запас Δv (мировые ед./с;
// Infinity — двигатели кормит реактор, топливо не тратится).
//
// ОДИН РАСЧЁТ ТЯГИ НА ВСЮ ИГРУ (2026-12-06). Раньше тяга считалась ДВАЖДЫ: здесь — по встроенным
// числам модулей (ENGINE_REL/ENGINE_POWER, допущение), а в таблице компонентов — по числам
// пользователя. На одной странице конструктора стояли два ускорения, расходившиеся впятеро.
// Теперь, как только таблица загружена (её помнит loadParts), полёт считается ПО НЕЙ — тем же
// shipTotals, что и конструктор; встроенные числа остаются только запасным вариантом на случай,
// когда таблицы ещё нет (экран открылся раньше, чем ответил сервер).
function shipStats(d, fuelKey = designFuel(d)) {
  const tbl = typeof partsTable === 'function' ? partsTable() : null;
  if (tbl) {
    // Итог зависит только от таблицы, дизайна и топлива: считаем раз на тройку (результат только читают).
    // Авторейсы спрашивают бак корабля (tankOf) сотни раз за такт.
    // Ключ — СОСТАВ палуб, а не объект: конструктор правит дизайн на месте, и старый итог не должен вернуться.
    let m = statsMemo.get(tbl); if (!m) { m = new Map(); statsMemo.set(tbl, m); }
    const key = fuelKey + '|' + JSON.stringify(d && d.decks);
    let r = m.get(key);
    if (!r) { if (m.size > 500) m.clear(); r = shipStatsFromParts(tbl, d, fuelKey); m.set(key, r); }
    return r;
  }
  return shipStatsBuiltin(d, fuelKey);
}
const statsMemo = new WeakMap();
// По таблице компонентов: тяга, масса, энергия и ёмкости — её числа, формулы топлива и запаса
// Δv — здешние (они про полёт, а не про оборудование).
function shipStatsFromParts(tbl, d, fuelKey) {
  const F = FUEL[fuelKey], fuelTier = Math.max(1, FUEL_KEYS.indexOf(fuelKey) + 1);
  const st = shipTotals(tbl, d, 1, null, fuelTier, 1);
  const mods = designPlaced(d), count = st.count, n = k => count[k] || 0;
  const reactor = st.energyGen;                       // атомный реактор — энергия без топлива
  // Запас энергоносителей ОДИН НА КОРАБЛЬ и ограничен сотней (ТЗ §7.0), а не копится по генератору.
  const tankUnits = n('generator') > 0 ? F.tank : 0;
  const burnPerCycle = Math.max(0, Math.min(st.energyThrust, st.energySupply) - reactor) / F.yield;
  const burnIdle = Math.max(0, Math.min(st.energyPassive, st.energySupply) - reactor) / F.yield;
  // БАК В ШТУКАХ (решение пользователя 2026-12-10): сжигается штука целиком, излишек её энергии
  // ложится в аккумуляторы (у генератора свой маленький — PART_CAP_VALUE). Поэтому полный запас
  // энергии корабля = бак × энергоёмкость + ёмкость аккумуляторов, и тяга идёт на всё это.
  // КОРАБЛЬ НА АККУМУЛЯТОРАХ (решение пользователя 2026-12-14): без генератора бака нет, но аккумуляторы работают — их
  // заряжает реактор колонии или станции (Ship.refuel). Раньше ёмкость без генератора обнулялась: «нет бака — кормит реактор».
  const store = tankUnits > 0 || burnPerCycle > 0 ? (st.energyStore || 0) : 0;
  const burnTime = burnPerCycle > 0 ? (tankUnits + store / F.yield) / burnPerCycle * ENERGY_CYCLE : Infinity;
  const accel = st.accel;
  return {
    cls: st.cls, clsName: st.clsName || shipClassName(d), decks: st.decks, slots: designSlots(d), used: designUsedSlots(d), modules: mods.length, count,
    mass: st.mass, durability: st.durability, energyGen: reactor, energyPassive: st.energyPassive,
    energyDemand: st.energyDrive, energyCombat: st.energyCombat,
    reactor, supply: st.energySupply, ratio: st.energyRatio, thrust: st.thrust, accel,
    fuelKey, fuelName: F.name, fuelUnits: tankUnits, store, burnPerCycle, burnIdle, burnTime,
    dv: accel > 0 ? burnTime * accel : 0,
    idleDv: burnPerCycle > 0 ? burnIdle * accel / burnPerCycle : 0,
    weapons: n('gun_kinetic') + n('gun_energy') + n('gun_missile'), engines: n('engine'),
    battery: st.energyStore, cargo: n('cargo'),
  };
}
function shipStatsBuiltin(d, fuelKey) {
  const cls = shipClass(d.decks.length), mods = designPlaced(d), F = FUEL[fuelKey], K = thrustK();
  const count = {};
  for (const m of mods) count[m.key] = (count[m.key] || 0) + 1;
  const n = k => count[k] || 0;
  let mass = d.decks.length * SHIP_FRAME_MASS, dur = d.decks.length * 3, gen = 0, passive = 0, demand = 0, combat = 0, thrust = 0;
  let burnCap = 0, tankUnits = 0;
  for (const m of mods) {
    const e = SHIP_ENERGY[m.key] || { gen: 0, active: 0, passive: 0 };
    mass += partMass(m.key, m.tier); dur += partDurability(m.key, m.tier); passive += e.passive;
    if (m.key === 'reactor_atomic') gen += SHIP_REACTOR_GEN[m.tier - 1];      // энергия БЕЗ топлива (ТЗ §7.0)
    else if (m.key === 'generator') {
      burnCap += SHIP_GEN_BURN[m.tier - 1];                            // энергоносителей в секунду
      tankUnits = F.tank;                                              // предел один на корабль (ТЗ §7.0)
    }
    if (isEngine(m.key)) { demand += ENGINE_POWER[m.tier - 1]; thrust += ENGINE_REL[m.tier - 1] * F.rel * K; }
    else combat += e.active;
  }
  const reactor = gen;
  const supply = reactor + burnCap * F.yield;                   // энергии в секунду при сжигании во всех генераторах
  // ПАССИВНЫЕ СИСТЕМЫ (жизнеобеспечение, радар, ЭВМ…) едят энергию КАЖДУЮ СЕКУНДУ, пока корабль
  // в космосе, — и на разгоне, и по инерции (решение пользователя: «поддержание систем, пассивно
  // потребляющих энергию, нужно учитывать»). Энергия идёт им ПЕРВЫМ, двигателям — остаток:
  // не хватает — тяга падает долей.
  const ratio = demand > 0 ? Math.max(0, Math.min(1, (supply - passive) / demand)) : 1;
  const accel = mass > 0 ? thrust * ratio / mass : 0;
  // Топливо: реактор покрывает спрос первым, газохранилища — остаток.
  const burnPerCycle = Math.max(0, Math.min(demand + passive, supply) - reactor) / F.yield; // ед. топлива в секунду тяги
  // По инерции двигатели молчат, но пассивные системы работают: чего не покрыл реактор — из бака.
  const burnIdle = Math.max(0, Math.min(passive, supply) - reactor) / F.yield;            // ед. топлива в секунду дрейфа
  const fuelUnits = tankUnits;
  // Аккумуляторы — те же числа по уровням, что у расчёта по таблице (PART_CAP_VALUE, data.js).
  const store = tankUnits > 0 || burnPerCycle > 0 ? mods.reduce((a, m) => a + partCap(m.key, m.tier), 0) : 0;   // аккумуляторный корабль — без бака
  const burnTime = burnPerCycle > 0 ? (fuelUnits + store / F.yield) / burnPerCycle * ENERGY_CYCLE : Infinity; // с полной тяги
  const dv = accel > 0 ? burnTime * accel : 0;
  return {
    cls, clsName: shipClassName(d), decks: d.decks.length, slots: designSlots(d), used: designUsedSlots(d), modules: mods.length, count,
    mass, durability: dur, energyGen: gen, energyPassive: passive, energyDemand: demand, energyCombat: combat,
    reactor, supply, ratio, thrust, accel, fuelKey, fuelName: F.name, fuelUnits, store, burnPerCycle, burnIdle, burnTime, dv,
    // сколько Δv «стоит» секунда дрейфа: единица топлива = accel / burnPerCycle Δv
    idleDv: burnPerCycle > 0 ? burnIdle * accel / burnPerCycle : 0,
    weapons: n('gun_kinetic') + n('gun_energy') + n('gun_missile'), engines: n('engine'),
    battery: store, cargo: n('cargo'),
  };
}

// Перевод ускорения в настоящие м/с²: 1 мировая ед./с² = 11,4 км/с за секунду игры (≈ 1,52 сут).
const MS2_PER_UNIT = KMS_PER_UNIT * 1000 / (365.25 * 86400 / 240);

// Расчётная таблица справочника: ЭТАЛОН на каждом топливе.
// ТОПЛИВО БОЛЬШЕ НЕ МНОЖИТ ТЯГУ (решение пользователя, ТЗ §7.3): двигатель ест ЭНЕРГИЮ, а топливо
// задаёт, сколько энергии даёт одна его единица. Поэтому ускорение на всех топливах одинаково,
// пока энергии хватает, а отличается ВЫНОСЛИВОСТЬ: на водороде бак кончится в разы быстрее.
// Прежний «класс скорости» (водород 0,1 / тритий 1 / антиматерия 10) остался только в запасном
// расчёте, который работает до загрузки таблицы.
function fuelTable() {
  return FUEL_KEYS.map(k => {
    const F = FUEL[k], st = shipStats(CAL_SHIP, k), a = st.accel;
    return { key: k, ...F, thrustPerEngine: st.engines > 0 ? st.thrust / st.engines : 0,
      accel: a, ms2: a * MS2_PER_UNIT, ratio: st.ratio, burnTime: st.burnTime, dv: st.dv,
      toLight: timeToSpeed(a, SHIP_LIGHT), cross: travelTime(a, 2 * SYSTEM_RADIUS), hop: travelTime(a, 9 * AU) };
  });
}

// Межзвёздный перелёт: «Быстро» — разгон до 0,98 c и мгновенный скачок к точке торможения у цели;
// «Экономно» — БЕЗ СКАЧКА (решение пользователя 2026-12-06: «чтоб перелететь со звезды на звезду, не
// обязательно делать прыжок, можно пересекать пространство на досветовой скорости»): разгон до своей
// скорости, полёт по инерции (тяга не работает, топливо на разгон не идёт), торможение у цели.
// Расстояния настоящие, поэтому такой перелёт длится сутки реального времени — это и есть цена
// экономии. Мощность двигателей в обоих режимах полная (p = 1; поле оставлено для старых сохранений).
const WARP_MODES = { fast: { name: 'Быстро', p: 1 }, eco: { name: 'Экономно', p: 1 } };
const WARP_JUMP_U = 0.98;   // скорость скачка «Быстро», доля c
// «ЭКОНОМНО» = ДЕСЯТАЯ ЧАСТЬ ТОПЛИВА «БЫСТРО» (решение пользователя: «сделай экономно как 1 к 10
// к быстро, чтоб совсем медленно не летали»). Одно правило на оба полёта: в системе — самая
// быстрая дуга, укладывающаяся в 1/10 топлива быстрого полёта (orbit.js planEco, dvCap), между
// звёздами — скорость скачка, при которой разгон и торможение стоят 1/10 топлива (warpEcoU).
// Раньше экономный режим был жёстко «половина мощности»: шаттлу это давало 46 % бака против 100 %,
// а в системе — 1/18 топлива ценой полёта в разы дольше.
const ECO_FUEL_SHARE = 0.1;
// ЦЕНА СКОРОСТИ — ползунок 1…10 под кнопками «Быстро»/«Экономно» (решение пользователя: «игрок может
// задать своё значение от 1 до 10, насколько он готов заплатить за скорость полёта»). Значение N —
// сколько десятых топлива быстрого полёта готов потратить «Экономно»: 1 — десятая часть (по
// умолчанию), 10 — как «Быстро». Одно значение на всю игру, хранится в хранилище игры (Core.store).
const ECO_PAY_KEY = 'ouro.v3.ecoPay';
function ecoPay() {
  const v = Math.round(+Core.store.get(ECO_PAY_KEY)); return v >= 1 && v <= 10 ? v : 1;
}
function setEcoPay(v) {
  Core.store.set(ECO_PAY_KEY, String(Math.max(1, Math.min(10, Math.round(v)))));
}
const ecoShare = () => ecoPay() * ECO_FUEL_SHARE;
// Мощность экономного скачка: самая высокая (то есть самая быстрая), при которой топлива уходит не
// больше ECO_FUEL_SHARE от полной мощности. Топливо скачка ∝ fuelK(p) — время тяги растёт как 1/p,
// тяга падает как p, и это сокращается. Если 1/10 недостижима (нет реактора — каждая секунда
// тяги стоит одинаково), берётся самый экономный режим из возможных; не медленнее 1/10 мощности.
// Крейсерская скорость «Экономно»: та, при которой разгон и торможение стоят ecoShare() (ползунок
// «Цена скорости», по умолчанию 1/10) топлива перелёта «Быстро». Расход идёт по времени тяги, а торможение на
// AP_BRAKE тяги длится в 1/AP_BRAKE раз дольше при той же доле тяги — оба плеча равны t(v).
function warpEcoU(st) {
  const a = st.accel, full = deepTimeTo(a, WARP_JUMP_U * SHIP_LIGHT), share = ecoShare();
  if (!(a > 0) || share >= 1 - 1e-9) return WARP_JUMP_U;
  let lo = 0.001, hi = WARP_JUMP_U;
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (deepTimeTo(a, m * SHIP_LIGHT) > share * full) hi = m; else lo = m; }
  return lo;
}
function warpFuelK(st, p) {
  // пассивные системы работают при любой мощности двигателей
  const pas = st.energyPassive || 0;
  const full = Math.max(0, Math.min(st.energyDemand + pas, st.supply) - st.reactor);
  const part = Math.max(0, Math.min(st.energyDemand * p + pas, st.supply) - st.reactor);
  return full > 0 ? part / p / full : 0;
}
// Прикидка межзвёздного перелёта: время разгона до c, торможения и доля бака. Топливо идёт по ВРЕМЕНИ
// работы двигателя (запас st.dv = время горения × a₀): секунда тяги на мощности p стоит a₀·p·fuelK.
// kpc — длина перелёта: для «Экономно» по ней считается время полёта по инерции (cruise, с).
// u0 — скорость, с которой корабль уже выходит из системы (ускоритель станции, ТЗ §8.36): разгон
// начинается с неё, торможение — как обычно.
// ПЕРЕХОД МЕЖДУ СИСТЕМАМИ У КОРАБЛЯ ПОД УПРАВЛЕНИЕМ ИГРОКА — 10 секунд отсчёта (слово пользователя 2026-12-23): весь межзвёздный
// участок проигрывается за это время, а топливо и пища списываются за настоящий срок (galaxy.js stepWarp). Авторейсов не касается.
const PLAYER_WARP_S = 10;
function warpEstimate(st, mode, kpc, u0) {
  // ЕСЛИ ДВИГАТЕЛИ ЦЕЛИКОМ КОРМИТ РЕАКТОР — экономить нечего: «Экономно» летит как «Быстро».
  const free = warpFuelK(st, 1) === 0;
  const p = 1, a = st.accel, fk = warpFuelK(st, 1);
  const u = !free && mode === 'eco' ? warpEcoU(st) : WARP_JUMP_U, v = u * SHIP_LIGHT;
  const eco = u < WARP_JUMP_U - 1e-6;   // цена скорости 10 — «Экономно» = «Быстро», со скачком
  // Межзвёздный участок: разгон от скорости выхода из системы, торможение до скорости входа в систему.
  const ve = Math.min(v, edgeSpeed(a));
  const va = Math.min(v, Math.max(ve, (u0 || 0) * SHIP_LIGHT));
  const ta = Math.max(0, deepTimeTo(a, v) - deepTimeTo(a, va)), tb = Math.max(0, deepTimeTo(AP_BRAKE * a, v) - deepTimeTo(AP_BRAKE * a, ve));
  let cruise = 0;
  if (eco && kpc != null) cruise = Math.max(0, kpc * UNITS_PER_KPC - 2 * SYSTEM_RADIUS - (deepStop(v, a, 1) - deepStop(ve, a, 1)) - (deepStop(v, a, AP_BRAKE) - deepStop(ve, a, AP_BRAKE))) / v;
  return { accel: ta, brake: tb, fuelK: fk, p, free, jumpU: u, noJump: eco, cruise,
    fuel: isFinite(st.dv) && st.dv > 0 ? st.accel * fk * (ta + AP_BRAKE * tb) / st.dv : 0 };
}

// Время перелёта «с места до места» по прямой (разгон до середины — торможение; на скорости света —
// участок по инерции), с ускорением, падающим со скоростью (accelAt). accel — базовое a₀ корабля.
function travelTime(accel, dist) {
  if (!(accel > 0)) return Infinity;
  const vp = brakeSpeed(dist / 2, accel, 1);
  return 2 * timeToSpeed(accel, vp) + (vp >= SHIP_LIGHT ? Math.max(0, dist - 2 * stopDistance(SHIP_LIGHT, accel, 1)) / SHIP_LIGHT : 0);
}

// ---------- Библиотека готовых кораблей (v2 server/ship_defaults.json, 26 дизайнов) ----------
// Библиотека — ФОРМЫ и КЛАССЫ кораблей (решение пользователя): палубы на месте, оборудования
// нет, кроме цитадели — там всегда жизнеобеспечение и радар. Всё остальное игрок ставит сам
// в конструкторе.
// Повторяющиеся палубы готовых сборок (ниже в SHIP_LIBRARY).
const CG=['cargo','cargo','cargo','cargo'], CL=['colonist','colonist','colonist','colonist'], EN=['engine','engine','engine','engine'];
const KG=['gun_kinetic','gun_kinetic','gun_kinetic','gun_kinetic'], MS=['gun_missile','gun_missile','gun_missile','gun_missile'];
const SHIP_LIBRARY = [
  { name: "Корвет Патрульный", decks: [[2, 3, ["life_support","radar"]]] },
  { name: "Шатл Грузовой", decks: [[2, 3, ["life_support","radar"]]] },
  { name: "Фрегат", decks: [[2, 4, []], [2, 3, ["life_support","radar"]]] },
  { name: "Челнок", decks: [[2, 2, []], [2, 3, ["life_support","radar"]]] },
  { name: "Эсминец 1", decks: [[2, 4, []], [3, 3, []], [1, 3, []], [2, 3, ["life_support","radar"]]] },
  { name: "Клипер 1", decks: [[3, 3, []], [2, 2, []], [1, 3, []], [2, 3, ["life_support","radar"]]] },
  { name: "Эсминец 2", decks: [[2, 4, []], [2, 5, []], [2, 2, []], [2, 3, ["life_support","radar"]]] },
  { name: "Клипер 2", decks: [[3, 2, []], [2, 2, []], [1, 2, []], [2, 3, ["life_support","radar"]]] },
  { name: "Крейсер 1", decks: [[2, 4, []], [2, 5, []], [3, 3, []], [2, 2, []], [1, 3, []], [2, 3, ["life_support","radar"]]] },
  { name: "Баржа 1", decks: [[3, 3, []], [3, 4, []], [2, 2, []], [1, 3, []], [1, 4, []], [2, 3, ["life_support","radar"]]] },
  { name: "Крейсер 2", decks: [[2, 4, []], [3, 4, []], [3, 2, []], [1, 2, []], [1, 4, []], [2, 3, ["life_support","radar"]]] },
  { name: "Баржа 2", decks: [[1, 5, []], [3, 5, []], [3, 4, []], [2, 2, []], [1, 4, []], [2, 3, ["life_support","radar"]]] },
  { name: "Лайнер 1", decks: [[1, 5, []], [3, 5, []], [3, 3, []], [3, 4, []], [4, 4, []], [3, 2, []], [2, 2, []], [1, 2, []], [0, 4, []], [1, 3, []], [1, 4, []], [2, 3, ["life_support","radar"]]] },
  { name: "Лайнер 2", decks: [[2, 4, []], [2, 5, []], [3, 3, []], [3, 2, []], [4, 2, []], [1, 1, []], [2, 2, []], [3, 1, []], [0, 2, []], [1, 2, []], [1, 3, []], [2, 3, ["life_support","radar"]]] },
  { name: "Линкор 1", decks: [[1, 5, []], [2, 4, []], [2, 5, []], [3, 5, []], [3, 3, []], [3, 4, []], [3, 2, []], [2, 2, []], [1, 2, []], [1, 3, []], [1, 4, []], [2, 3, ["life_support","radar"]]] },
  { name: "Линкор 2", decks: [[2, 4, []], [3, 3, []], [4, 3, []], [4, 4, []], [4, 5, []], [3, 2, []], [1, 2, []], [0, 3, []], [0, 4, []], [0, 5, []], [1, 3, []], [2, 3, ["life_support","radar"]]] },
  { name: "Дредноут 1", decks: [[0, 6, []], [2, 4, []], [4, 6, []], [3, 3, []], [3, 4, []], [4, 4, []], [4, 5, []], [3, 2, []], [4, 1, []], [1, 0, []], [1, 1, []], [2, 1, []], [2, 2, []], [3, 0, []], [3, 1, []], [0, 1, []], [1, 2, []], [0, 4, []], [0, 5, []], [1, 3, []], [1, 4, []], [2, 3, ["life_support","radar"]]] },
  { name: "Танкер 1", decks: [[1, 5, []], [2, 4, []], [2, 5, []], [2, 6, []], [3, 5, []], [3, 3, []], [3, 4, []], [4, 4, []], [3, 2, []], [4, 2, []], [1, 0, []], [1, 1, []], [2, 1, []], [2, 2, []], [3, 0, []], [3, 1, []], [0, 2, []], [1, 2, []], [0, 4, []], [1, 3, []], [1, 4, []], [2, 3, ["life_support","radar"]]] },
  { name: "Танкер 2", decks: [[2, 4, []], [2, 5, []], [2, 6, []], [3, 3, []], [3, 4, []], [3, 2, []], [4, 1, []], [4, 2, []], [0, 0, []], [1, 0, []], [1, 1, []], [2, 1, []], [2, 2, []], [3, 0, []], [3, 1, []], [4, 0, []], [0, 1, []], [0, 2, []], [1, 2, []], [1, 3, []], [1, 4, []], [2, 3, ["life_support","radar"]]] },
  { name: "Дредноут 2", decks: [[0, 6, []], [1, 5, []], [1, 6, []], [2, 4, []], [2, 5, []], [2, 6, []], [3, 5, []], [3, 6, []], [4, 6, []], [3, 3, []], [3, 4, []], [4, 3, []], [3, 2, []], [1, 1, []], [2, 1, []], [2, 2, []], [3, 1, []], [1, 2, []], [0, 3, []], [1, 3, []], [1, 4, []], [2, 3, ["life_support","radar"]]] },
  { name: "Корвет 2 Боевой", decks: [[2, 3, ["life_support","radar"]]] },
  { name: "Шатл 2 Скоростной", decks: [[2, 3, ["life_support","radar"]]] },
  // ЕДИНСТВЕННЫЙ УКОМПЛЕКТОВАННЫЙ КОРАБЛЬ — стартовый (START_DESIGN): иначе первый же вылет
  // невозможен, у остальных кораблей библиотеки оборудование снимает игрок. Класс — ФРЕГАТ, на
  // класс больше шаттла (ТЗ §7.0, решение пользователя 2026-12-06: «на старте просто нужно
  // сделать стартовый корабль классом больше на 1»): минимальный набор для полёта (двигатель,
  // генератор, трюм, жизнеобеспечение, радар) плюс шахтёр и колониальный модуль — без шахтёра
  // корабль не добывает (js/colony.js), без колониального модуля некого высаживать.
  // Слотов 10 (цитадель 6 + палуба 4). Форма — «Челнока»: двигатель можно поставить только на
  // палубу кормовее цитадели в том же ряду.
  // ТРИ ГЕНЕРАТОРА, А НЕ ОДИН. В ТЗ §7.0 у стартового корабля «3 слота свободны», но на водороде
  // (топливо корабля с двигателем 1 уровня) один генератор даёт 100 энергии в секунду, а двигателю
  // с пассивом цитадели нужно 227 — корабль вышел бы в космос на 39 % тяги. Три генератора дают
  // 300: полная тяга, свободным остаётся один слот. Замер — node tools/shipspec.js, раздел 9.
  // ПОСЛЕДНИЙ СВОБОДНЫЙ СЛОТ — ВТОРОЙ ДВИГАТЕЛЬ (решение пользователя 2026-12-06: «дополнить
  // корабль с пустыми модулями, например ещё двигатель или генератор» — нужно для рейсов в соседние
  // системы). Сравнение (замер 2026-12-06): +двигатель на дейтерии — a₀ 17,0 → 22,6, разгон до
  // света 164 → 124 с, систему 106 → 92 с при доле энергии 72 %, на углеводородах — a₀ 31,2 и
  // доля 100 %; бака на скачок уходит столько же (707 → 744 %). +генератор не даёт ничего: тяга
  // и так полная, разгон падает от массы (17,0 → 15,9), а батареи генератор корабля делает по
  // своему УРОВНЮ, не по числу генераторов (Ship.makeFuel).
  // Топливо сборки — дейтерий (по уровню двигателя), но в межзвёздном рейсе корабль берёт лучшие
  // батареи, какие есть (FUEL_PRIORITY.deep, Ship.setFuelKey): на дейтерии рейс к соседней звезде за
  // осмиридом стоил бы 27 баков, на углеводородах — около четырёх.
  // СТАРТОВЫЙ КОРАБЛЬ — БАРЖА (решение пользователя 2026-12-07: «нужно поднять класс стартового
  // корабля, чтоб добавить ему грузовых отсеков под стартовый набор, и остальные слоты занять хотя бы
  // парой орудий или одним и тем, что увеличит его скорость»; «можешь поднять уровень двигателей до 2
  // и генератора, чтоб ещё места освободить»). Стартовый набор — 31 360 объёма; четыре палубы целиком
  // под груз — 4 × 10 000 = 40 000. Корма: два двигателя 1 уровня и генератор 2 уровня (жжёт 3 батареи
  // в секунду — за три генератора 1 уровня, освободил целую палубу под груз); в цитадели ещё генератор
  // 1 уровня и кинетическое орудие. Энергии на 96 % тяги на дейтерии. Двигатели 2 уровня НЕ взяты:
  // каждый ест 1 000 энергии против 200 — на дейтерии тяга падала до 15–49 %, скачок дорожал в 2–3 раза.
  // Масса 15,9 тыс. т — порожней вдвое с лишним медленнее фрегата (a₀ 7,6 против 19,3), с набором 1,6.
  { name: "Баржа Стартовая", kind: 'transport', task: 'старт игры: груз стартового набора, шахтёр и колонисты', decks: [
    [3, 3, ["cargo", "cargo", "cargo", "cargo"]],
    [3, 4, ["cargo", "cargo", "cargo", "cargo"]],
    [1, 3, ["cargo", "cargo", "cargo", "cargo"]],
    [1, 4, ["cargo", "cargo", "cargo", "cargo"]],
    [2, 2, ["engine", "engine", "generator@2"]],
    [2, 3, ["life_support", "radar", "miner", "colonist", "generator", "gun_kinetic"]]] },
  { name: "Фрегат Стартовый", kind: 'transport', task: 'прежний стартовый корабль: малый груз, шахтёр, колонисты', decks: [
    [2, 2, ["engine", "generator", "generator", "engine"]],
    [2, 3, ["life_support","radar","generator","cargo","miner","colonist"]]] },
  // ШАТТЛ СНАБЖЕНИЯ — второй корабль стартовой колонии (решение пользователя 2026-12-07: «добавим
  // стартовой колонии ещё один корабль… самого маленького класса, который будем использовать для
  // подвоза ресурсов внутри системы»). Одна палуба-цитадель на 6 слотов: жизнеобеспечение, радар,
  // двигатель, генератор, шахтёр, трюм. role: 'sys' — в межзвёздные рейсы его не посылаем.
  // ШАТТЛ АККУМУЛЯТОРНЫЙ (решение пользователя 2026-12-14: «корабли на аккумуляторах без генератора для перелётов из
  // центральной колонии для недалёких рейсов»): генератора и бака нет, 5 аккумуляторов 1 ур. = 25 000 энергии (у шаттла
  // снабжения бак 100 дейтерия = 20 000). Заряжается у колонии с реактором (Ship.refuel берёт её col.energy). role 'sysB' —
  // колония берёт его вместо шаттла снабжения, только когда у неё есть реактор (fleetPlan).
  { name: "Шаттл Аккумуляторный", kind: 'mining', task: 'подвоз сырья в своей системе от колонии с реактором', role: 'sysB', decks: [
    [2, 2, ["battery", "battery", "battery", "battery"]],
    [2, 3, ["life_support","radar","engine","battery","miner","cargo"]]] },
  { name: "Шаттл Снабжения", kind: 'mining', task: 'подвоз сырья внутри своей системы', role: 'sys', decks: [[2, 3, ["life_support","radar","engine","generator","miner","cargo"]]] },
  // КОРАБЛИ ПОД ЦЕЛИ (решение пользователя 2026-12-08: «научить колонии собирать корабли под цели»).
  // Колония заказывает их сама (Colony.fleetPlan). role — цель; гражданские — 'miner' (шахтёрский) и
  // 'colonial' (колониальный). Всё оборудование 1 УРОВНЯ: генератор 2 ур. просит компоненты 2 ур. из
  // родия, которого у большинства колоний нет. Замер (shipTotals, 1 ур., дейтерий) — в комментарии.
  //   Охрана — «быстрые, хорошо вооружённые»: 7 орудий, 2 двигателя на 5 генераторах (энергии 100 %
  //     тяги): a₀ 16,3, урон 18, прочность 70, 378 компонентов.
  { name: "Клипер Охраны", kind: 'military', task: 'охрана колонии: быстрый, 7 орудий', role: 'guard', decks: [
    [2, 2, ["engine", "engine", "generator", "generator"]],
    [3, 3, ["gun_kinetic", "gun_kinetic", "gun_missile", "gun_missile"]],
    [1, 3, ["gun_kinetic", "gun_kinetic", "gun_energy", "generator"]],
    [2, 3, ["life_support", "radar", "generator", "generator", "battery", "gun_missile"]]] },
  //   Оборона — «медленные, хорошо бронированные, средне вооружённые»: 9 брони, щит, 2 орудия, один
  //     двигатель: a₀ 5,0, прочность 91, урон 5, 591 компонент.
  { name: "Эсминец Обороны", kind: 'military', task: 'оборона: медленный, бронированный', role: 'defense', decks: [
    [2, 4, ["armor", "armor", "armor", "armor"]],
    [3, 3, ["armor", "armor", "armor", "gun_kinetic"]],
    [1, 3, ["armor", "armor", "shield", "gun_missile"]],
    [2, 3, ["life_support", "radar", "engine", "generator", "generator", "generator"]]] },
  //   Дозор (слово пользователя 2027-01-01: «нужны корабли с радарами мощными и РЭБ сборки, чтоб периодически такие корабли появлялись»): дальний радар видит разбой,
  //     РЭБ 1 ур. глушит двигатели беглеца. Радар 2 ур. — 16 а. е., 4 РЭБ, 3 ракеты: a₀ 17,3; радар 3 ур. — 20 а. е., 4 РЭБ 1 ур. и РЭБ 2 ур. (орудия), 3 ракеты, щит: a₀ 15,3. Состав — ДОПУЩЕНИЕ.
  { name: "Клипер Дозорный", kind: 'military', task: 'дозор: радар 2 ур., 4 РЭБ против двигателей', role: 'scout', decks: [
    [2, 2, ["engine", "engine", "generator", "generator"]],
    [3, 3, ["gun_missile", "gun_missile", "ecm", "ecm"]],
    [1, 3, ["ecm", "ecm", "gun_missile", "generator"]],
    [2, 3, ["life_support", "radar@2", "generator", "generator", "battery"]]] },
  { name: "Эсминец Дозорный", kind: 'military', task: 'дозор: радар 3 ур., 5 РЭБ, щит', role: 'scout', decks: [
    [2, 2, ["engine", "engine", "generator", "generator"]],
    [3, 3, ["gun_missile", "gun_missile", "gun_missile", "shield"]],
    [1, 3, ["ecm", "ecm", "ecm", "ecm"]],
    [3, 4, ["ecm@2", "generator", "generator"]],
    [2, 3, ["life_support", "radar@3", "generator"]]] },
  //   Дальний полёт — «через несколько звёзд, слабо вооружены». КОМПЛЕКТАЦИЯ ПОДОБРАНА РАСЧЁТОМ (2026-12-12, слова пользователя:
  //     «подбери оптимальную комплектацию, главное чтоб трюм хотя бы один был»; «зачем ему столько трюмов? может лучше больше
  //     шахтёров, чтоб быстрее добыча была, он же не увезёт столько груза… или оставить генератор для подгазовки»).
  //     Условие — полёт БЕЗ ТОПЛИВА: реактор 2 ур. (200) кормит один двигатель 1 ур. целиком. Остановка маршрута — LINE.STAY
  //     = 36 съёмов за круг, это сотни–пара тысяч единиц: 2 трюма (4 000) хватает, а 8 трюмов (20 000) только утяжеляли круг
  //     (полный трюм: скачок 38 мин вместо 18) и портили прикидку маршрута (lineLegs считает обратный путь с ПОЛНЫМ трюмом).
  //     3 шахтёра и 2 орудия (2026-12-25: дальнему кораблю — орудие, большому — два; прежде 5 шахтёров, стоянка 1,2 ч). Генератор со вторым двигателем «для подгазовки» отвергнут: на скачок 116–275 %
  //     бака — дальний перелёт становится невозможен. Итог: скачок на 1 кпк 7,6 мин пустым, 18–25 мин с полным трюмом.
  //     Реактор 2 ур. — исключение из «всё 1 уровня»: на 1 ур. дальнего корабля нет (мини-реактор 50 не тянет двигатель).
  { name: "Клипер Дальний", kind: 'mining', task: 'добыча у дальних звёзд без топлива, 3 шахтёра, 2 орудия', role: 'explorer', decks: [
    [2, 2, ["reactor_atomic@2", "engine", "gun_kinetic"]],
    [3, 3, ["miner", "miner", "miner", "gun_kinetic"]],
    // ТЕЛЕПОРТ (2026-12-14, «учим все корабли пользоваться телепортами»): пустая палуба — телепорт 2 ур. и два аккумулятора;
    // накопитель заряжает свой реактор (tpCharge) и колония (Ship.refuel). Прыжок пищи не тратит.
    [1, 3, ["teleport@2", "battery", "battery"]],
    [2, 3, ["life_support", "radar", "cargo", "cargo"]]] },
  //   Добыча и логистика (шахтёрский подкласс) — «слабовооружены, медленные, дешёвые, больше шахтного»:
  //     4 шахтёра (4 съёма за такт), трюм 20 000, без орудий: a₀ 7,0, 386 компонентов (стартовая баржа — 582).
  // БАРЖА ТЕЛЕПОРТНАЯ (2026-12-14, «учим все корабли пользоваться телепортами»): шахтёрская баржа, у которой палуба трюмов
  // отдана телепорту 1 ур. и трём аккумуляторам. Колония строит её вместо шахтёрской, когда у неё есть реактор (накопитель
  // заряжается от него при заправке, доходит половина) — межзвёздные рейсы без пищи в пути. Своя система — аккумуляторному шаттлу.
  { name: "Баржа Телепортная", kind: 'mining', task: 'добыча у соседних звёзд прыжками телепорта от колонии с реактором', role: 'miner', decks: [
    [2, 2, ["engine", "engine", "generator", "generator"]],
    [3, 3, ["cargo", "cargo", "cargo", "cargo"]],
    [1, 3, ["teleport", "battery", "battery", "battery"]],
    [2, 3, ["life_support", "radar", "miner", "miner", "gun_kinetic", "gun_kinetic"]]] },
  // СПАСАТЕЛЬ КОЛОНИИ (2026-12-14): всё 1 уровня, чтобы колония собрала его своим космодромом без научного центра:
  // 2 ремонтных (пища в ЖО, трос), 2 колониальных (новый экипаж, снятый экипаж), ЖО ×4, трюм под пищу.
  { name: "Буксир Ремонтный", kind: 'transport', task: 'спасатель колонии: трос, пища в ЖО, новый экипаж (всё 1 ур.)', role: 'rescue', decks: [
    [2, 2, ["engine", "engine", "generator", "generator"]],
    [3, 3, ["repair", "repair", "colonist", "cargo"]],
    [1, 3, ["life_support", "life_support", "life_support", "cargo"]],
    [2, 3, ["life_support", "radar", "colonist", "cargo", "cargo", "cargo"]]] },
  // СПАСАТЕЛЬ СТАНЦИИ И ТОРГОВЦА (2026-12-18): те же модули, но питание — четыре аккумулятора 1 ур.: станции не берут корабли на
  // генераторах, «только аккумуляторы или атомные реакторы» (слово пользователя), а на четырёх реакторах 1 ур. буксир стоил
  // 391 тыс. крипты против 84 тыс. у «Буксира Ремонтного». Всё 1 уровня: компонентов 3 ур. под «Буксир Спасательный» нет ни у кого.
  { name: "Буксир Аккумуляторный", kind: 'transport', task: 'спасатель станции: трос, пища в ЖО, новый экипаж, на аккумуляторах (всё 1 ур.)', role: 'rescue', decks: [
    [2, 2, ["battery", "battery", "battery", "battery"]],
    [3, 3, ["repair", "repair", "colonist", "engine"]],
    [1, 3, ["life_support", "life_support", "life_support", "cargo"]],
    [2, 3, ["life_support", "radar", "colonist", "cargo", "cargo", "cargo"]]] },
  { name: "Баржа Шахтёрская", kind: 'mining', task: 'добыча и логистика: 4 шахтёра, трюм 20 000', role: 'miner', decks: [
    [2, 2, ["engine", "engine", "generator", "generator"]],
    [3, 3, ["cargo", "cargo", "cargo", "cargo"]],
    [1, 3, ["cargo", "cargo", "cargo", "cargo"]],
    [2, 3, ["life_support", "radar", "miner", "miner", "miner", "miner"]]] },
  //   Колониальный подкласс: 4 колониальных модуля (40 пассажиров), 3 жизнеобеспечения, трюм 10 000
  //     под стартовый набор, шахтёр: a₀ 6,4, 397 компонентов.
  { name: "Клипер Колониальный", kind: 'colonial', task: '40 колонистов со стартовым набором к соседним планетам', role: 'colonial', decks: [
    [2, 2, ["engine", "engine", "generator", "generator"]],
    [3, 3, ["colonist", "colonist", "colonist", "colonist"]],
    [1, 3, ["cargo", "cargo", "cargo", "cargo"]],
    [2, 3, ["life_support", "radar", "life_support", "life_support", "miner", "gun_kinetic"]]] },
  // ПОСЕЛЕНЧЕСКАЯ БАРЖА (2026-12-19, слово пользователя «часть шахт и производств надо выносить за пределы родной планеты, развивая
  // автономные планеты»): скачок к соседней звезде — 1…4 суток в один конец, а у рабочих кораблей жизнеобеспечения сутки, поэтому
  // дочерние колонии не закладывались. Десять ЖО (10 суток на одного), два трюма под набор целиком, два шахтёра — везти сырьё
  // обратно. Всё 1 уровня: её соберёт любой космодром.
  { name: "Баржа Поселенческая", kind: 'colonial', task: 'дочерние колонии у соседних звёзд: набор и поселенцы, ЖО 6 сут, трюм 20 000', role: 'colonial', decks: [[2,2,["engine","engine","generator","generator"]],[3,3,["cargo","cargo","cargo","cargo"]],[1,3,["cargo","cargo","cargo","cargo"]],[3,4,["cargo","cargo","cargo","cargo"]],[1,4,["miner","miner","life_support","life_support"]],[2,3,["life_support","life_support","life_support","life_support","radar","colonist"]]] },
  // ---------- ГОТОВЫЕ СБОРКИ ПО НАЗНАЧЕНИЮ (решение пользователя 2026-12-13) ----------
  // «Ты конструировал корабли разного назначения — теперь надо их в библиотеку сохранить. У нас три типа: транспортные,
  // военные и колониальные. Колониальные в будущем понадобятся не только для переброски колонистов, но и армий»;
  // «проверь, что представлены все классы и типы под разные задачи»; добывающие отделены от грузовых (там же).
  // kind — тип (группа в конструкторе), task — задача.
  // Подобраны и сверены tools/shipcfg.js (настоящий расчёт игры): каждый класс 1…22 палуб есть в каждом типе.
  // Дальность: «шаттлы/фрегаты/клиперы на генераторе» — система и соседняя звезда (скачок 44–190 % бака), с реактором —
  // межзвёздные без топлива. Колонистам жизнеобеспечения хватает на часы: пища в перелёте ещё не списывается (ТЗ §7.0),
  // когда начнёт — колониальным понадобятся трюмы с пищей или телепорт. Автоматика колоний их НЕ строит (ROLE_DESIGN прежний).

  // ---------- ТРАНСПОРТНЫЕ ----------
  { name: "Шаттл Торговый", kind: 'transport', task: 'подвоз внутри системы и к соседней звезде, дёшево', preset: true, decks: [[2,3,['life_support','radar','engine','generator','cargo','gun_kinetic']]] },
  { name: "Челнок Дальний", kind: 'transport', task: 'малый груз к дальним звёздам без топлива (реактор)', preset: true, decks: [[2,2,['reactor_atomic@2','engine','gun_kinetic']],[2,3,['life_support','radar','life_support','cargo','cargo','cargo']]] },
  { name: "Клипер Грузовой", kind: 'transport', task: 'рабочая лошадка системы: быстрый и дешёвый трюм 22 000', preset: true, decks: [[2,2,['engine','engine','generator@2']],[3,3,CG],[1,3,CG],[2,3,['life_support','radar','life_support','gun_kinetic','gun_missile','cargo']]] },
  { name: "Клипер Грузовой Дальний", kind: 'transport', task: 'трюм 22 000 между звёздами без топлива, медленный', preset: true, decks: [[2,2,['reactor_atomic@2','engine','gun_kinetic']],[3,3,CG],[1,3,CG],[2,3,['life_support','radar','life_support','life_support','gun_missile','cargo']]] },
  // ТОРГОВЕЦ NPC (ТЗ §8.38, слова пользователя 2026-12-13: «корабль торговый и вооружённый с атомным двигателем 2 уровня и
  // повышенным жизнеобеспечением для дальних межзвёздных перелётов»; «пока нечем торговать — летает по планетам, собирает
  // ресурсы и продаёт колонии»): реактор 2 ур. + двигатель + кинетическое | 2 палубы трюма | ЖО ×3, радар, 2 шахтёра.
  { name: "Клипер Торговый", kind: 'transport', task: 'торговец NPC: трюм 20 000, шахтёр, колониальный модуль (вахта станции), орудие, между звёздами без топлива', preset: true, decks: [[2,2,['reactor_atomic@2','engine','gun_kinetic']],[3,3,CG],[1,3,CG],[2,3,['life_support','radar','life_support','life_support','miner','colonist']]] },
  { name: "Баржа Грузовая", kind: 'transport', task: 'межзвёздные рейсы с трюмом 30 000, быстрая (реактор 3)', preset: true, decks: [[2,2,['reactor_atomic@3']],[3,3,EN],[3,4,CG],[1,3,CG],[1,4,CG],[2,3,['life_support','radar','life_support','life_support','gun_kinetic','gun_missile']]] },
  { name: "Баржа Двухреакторная", kind: 'transport', task: 'трюм 34 000 между звёздами, дешевле реактора 3, медленнее', preset: true, decks: [[2,2,['reactor_atomic@2','reactor_atomic@2']],[3,3,['engine','engine','gun_kinetic','gun_missile']],[3,4,CG],[1,3,CG],[1,4,CG],[2,3,['life_support','radar','life_support','life_support','cargo','cargo']]] },
  { name: "Лайнер Грузовой", kind: 'transport', task: 'магистраль между звёздами: трюм 84 000, самый дешёвый на единицу груза', preset: true, decks: [[2,2,["cargo","cargo","cargo","shield"]],[3,2,["engine","engine","engine","engine"]],[1,5,["shield","cargo","cargo","cargo"]],[3,5,["cargo","cargo","cargo","cargo"]],[3,4,["reactor_atomic@3"]],[4,4,["cargo","cargo","cargo","cargo"]],[3,3,["cargo","cargo","cargo","cargo"]],[1,2,["shield","cargo","cargo","cargo"]],[0,4,["gun_kinetic","gun_kinetic","gun_missile","gun_missile"]],[1,3,["cargo","cargo","cargo","cargo"]],[1,4,["cargo","cargo","cargo","cargo"]],[2,3,["life_support","radar","life_support","life_support","cargo","cargo"]]] },
  { name: "Лайнер Скоростной", kind: 'transport', task: 'срочные грузы между звёздами: два реактора 3, вдвое быстрее', preset: true, decks: [[2,2,["cargo","cargo","cargo","shield"]],[3,3,["reactor_atomic@3"]],[3,2,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[1,5,["shield","cargo","cargo","cargo"]],[3,5,["cargo","cargo","cargo","cargo"]],[3,4,["reactor_atomic@3"]],[4,4,["cargo","cargo","cargo","cargo"]],[0,4,["gun_kinetic","gun_kinetic","gun_missile","gun_missile"]],[1,3,["shield","cargo","cargo","cargo"]],[1,4,["cargo","cargo","cargo","cargo"]],[2,3,["life_support","radar","life_support","life_support","cargo","cargo"]]] },
  { name: "Танкер Грузовой", kind: 'transport', task: 'огромные партии сырья для станций и столиц: трюм 150 000+', preset: true, decks: [[2,1,["cargo","cargo","cargo","cargo"]],[2,2,["reactor_atomic@3"]],[1,0,["engine","engine","engine","engine"]],[3,0,["engine","engine","engine","engine"]],[1,1,["cargo","cargo","cargo","cargo"]],[3,1,["cargo","cargo","cargo","cargo"]],[1,2,["cargo","cargo","cargo","cargo"]],[3,2,["shield","cargo","cargo","cargo"]],[1,3,["shield","cargo","cargo","cargo"]],[3,3,["cargo","cargo","cargo","cargo"]],[1,4,["cargo","cargo","cargo","cargo"]],[3,4,["cargo","cargo","cargo","cargo"]],[1,5,["cargo","cargo","cargo","cargo"]],[3,5,["cargo","cargo","cargo","cargo"]],[2,4,["reactor_atomic@3"]],[2,5,["cargo","cargo","cargo","cargo"]],[2,6,["cargo","cargo","cargo","cargo"]],[0,2,["cargo","cargo","cargo","cargo"]],[4,2,["cargo","cargo","cargo","cargo"]],[4,4,["cargo","cargo","cargo","cargo"]],[0,4,["gun_kinetic","gun_kinetic","gun_missile","gun_missile"]],[2,3,["life_support","radar","life_support","life_support","cargo","cargo"]]] },
  // ---------- ВОЕННЫЕ ----------
  { name: "Перехватчик", kind: 'military', task: 'дешёвый и быстрый: стаей, перехват и ПВО', preset: true, decks: [[2,3,['life_support','radar','engine','generator','gun_kinetic','gun_kinetic']]] },
  { name: "Фрегат Боевой", kind: 'military', task: 'самый быстрый корабль: догнать, ударить, уйти', preset: true, decks: [[2,2,['engine','engine','generator','generator']],[2,3,['life_support','radar','gun_kinetic','gun_kinetic','gun_missile','gun_energy']]] },
  { name: "Эсминец Ракетный", kind: 'military', task: 'ракетный залп с дистанции, бронированный', preset: true, decks: [[2,2,['engine','engine','generator','generator']],[3,3,MS],[1,3,['gun_missile','gun_missile','armor','armor']],[2,3,['life_support','radar','generator','battery','gun_kinetic','gun_kinetic']]] },
  { name: "Рейдер Дальний", kind: 'military', task: 'набеги на чужие звёзды без топлива (реактор 2)', preset: true, decks: [[2,2,['reactor_atomic@2','engine','gun_kinetic']],[3,3,['gun_kinetic','gun_kinetic','gun_missile','gun_missile']],[1,3,['gun_kinetic','gun_kinetic','gun_missile','gun_missile']],[2,3,['life_support','radar','life_support','life_support','battery','gun_energy']]] },
  { name: "Крейсер Ударный", kind: 'military', task: 'ударная сила межзвёздного флота: реактор 3, щит, броня', preset: true, decks: [[2,2,['reactor_atomic@3']],[3,3,EN],[3,4,['gun_kinetic','gun_kinetic','gun_missile','gun_missile']],[1,3,['gun_kinetic','gun_kinetic','gun_missile','gun_missile']],[1,4,['armor','armor','shield','gun_energy']],[2,3,['life_support','radar','life_support','life_support','battery','gun_energy']]] },
  { name: "Линкор", kind: 'military', task: 'флагман: держит удар и выигрывает затяжной бой', preset: true, decks: [[2,2,["gun_missile","gun_missile","gun_missile","gun_missile"]],[3,3,["reactor_atomic@3"]],[3,2,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[1,5,["shield","gun_kinetic","gun_kinetic","gun_kinetic"]],[3,5,["gun_kinetic","gun_kinetic","gun_kinetic","gun_kinetic"]],[3,4,["reactor_atomic@3"]],[4,4,["armor","armor","armor","armor"]],[0,4,["gun_missile","gun_missile","gun_missile","gun_missile"]],[1,3,["armor","armor","shield","shield"]],[1,4,["gun_energy","gun_energy","gun_energy","gun_energy"]],[2,3,["life_support","radar","life_support","life_support","battery","battery"]]] },
  { name: "Дредноут", kind: 'military', task: 'осада планет и станций: четыре реактора, вся огневая мощь', preset: true, decks: [[2,1,["gun_energy","gun_energy","gun_energy","gun_energy"]],[2,2,["reactor_atomic@3"]],[0,1,["gun_missile","gun_missile","gun_missile","gun_missile"]],[4,1,["gun_missile","gun_missile","gun_missile","gun_missile"]],[1,0,["engine","engine","engine","engine"]],[1,1,["engine","engine","engine","engine"]],[3,0,["engine","engine","engine","engine"]],[3,1,["engine","engine","engine","engine"]],[1,2,["gun_kinetic","gun_kinetic","gun_kinetic","gun_kinetic"]],[3,2,["gun_kinetic","gun_kinetic","gun_kinetic","gun_kinetic"]],[1,3,["reactor_atomic@3"]],[3,3,["reactor_atomic@3"]],[1,4,["reactor_atomic@3"]],[3,4,["gun_energy","gun_energy","gun_energy","gun_energy"]],[2,4,["armor","armor","armor","armor"]],[0,4,["armor","armor","shield","shield"]],[4,4,["armor","armor","shield","shield"]],[0,5,["gun_kinetic","gun_kinetic","gun_kinetic","gun_kinetic"]],[4,5,["gun_kinetic","gun_kinetic","gun_kinetic","gun_kinetic"]],[0,6,["gun_missile","gun_missile","gun_missile","gun_missile"]],[4,6,["gun_missile","gun_missile","gun_missile","gun_missile"]],[2,3,["life_support","radar","life_support","life_support","battery","battery"]]] },
  // ---------- БОЕВЫЕ СБОРКИ ДЛЯ БОЕВОЙ КОМНАТЫ (План «Боевая комната», слова пользователя 2026-12-26: «прежде нужно собрать разные
  // компоновки боевых кораблей»; «смесь, чтоб протестировать разные сборки»; «кораблям тоже нужно летать меж звёзд… а есть корабли чисто для
  // охраны систем, там не нужно большого бака, атомной энергии и большого запаса ЖО»; «делай два варианта сборки»; «сделай обязательно юркие
  // быстрые корабли»). battle — сборка боевой комнаты; range: 'sys' — охрана системы (генератор, ЖО обязательное), 'far' — дальние (реактор:
  // скачки без топлива, ЖО на скачок к соседней звезде). В каждой — трюм под боеприпасы. Расчёт и сравнение — node tools/battleships.js.
  { name: "Штурмовик Охраны", kind: 'military', battle: true, range: 'sys', task: 'кинетика 1 ур. в упор, дёшево, стаей', preset: true, decks: [
    [2, 2, ['engine', 'engine', 'generator', 'cargo']],
    [2, 3, ['life_support', 'radar', 'gun_kinetic', 'gun_kinetic', 'gun_kinetic', 'gun_kinetic']]] },
  { name: "Ракетный Сторож", kind: 'military', battle: true, range: 'sys', task: 'ракеты 2 ур. издалека, ПВО кинетикой', preset: true, decks: [
    [2, 2, ['engine', 'engine', 'generator', 'generator']],
    [3, 3, ['gun_missile@2', 'gun_missile@2']],
    [1, 3, ['gun_missile@2', 'gun_missile@2']],
    [2, 3, ['life_support', 'radar', 'cargo', 'battery', 'gun_kinetic', 'gun_kinetic']]] },
  { name: "Перехватчик Юркий", kind: 'military', battle: true, range: 'sys', task: 'одна палуба: разгон и поворот, кинетика в упор, уходит из-под турелей', preset: true, decks: [
    [2, 3, ['life_support', 'radar', 'engine', 'generator', 'gun_kinetic', 'cargo']]] },
  { name: "Истребитель Юркий", kind: 'military', battle: true, range: 'sys', task: 'две палубы: три двигателя, кинетика и ракета, бьёт и уходит', preset: true, decks: [
    [2, 2, ['engine', 'engine', 'engine', 'generator']],
    [2, 3, ['life_support', 'radar', 'generator', 'gun_kinetic', 'gun_missile', 'cargo']]] },
  { name: "Лучевой Рейдер", kind: 'military', battle: true, range: 'far', task: 'лучи 2 ур. со средней дистанции, реактор кормит лучи и скачки; тяжёлый и медленный', preset: true, decks: [
    [2, 2, ['reactor_atomic@2', 'engine', 'engine']],
    [3, 3, ['gun_energy@2', 'gun_energy@2']],
    [1, 3, ['gun_energy@2', 'life_support', 'cargo']],
    [2, 3, ['life_support', 'radar', 'life_support', 'battery', 'gun_kinetic', 'gun_kinetic']]] },
  { name: "Щитоносец Дальний", kind: 'military', battle: true, range: 'far', task: 'танк: щиты и броня 2 ур., ПВО кинетикой, принимает огонь звена; тяжёлый и медленный', preset: true, decks: [
    [2, 2, ['reactor_atomic@2', 'engine', 'engine']],
    [3, 3, ['engine', 'engine', 'life_support', 'life_support']],
    [3, 4, ['shield@2', 'armor@2']],
    [1, 4, ['shield@2', 'armor@2']],
    [1, 3, ['gun_kinetic', 'gun_kinetic', 'gun_kinetic', 'gun_kinetic']],
    [2, 3, ['life_support', 'radar', 'cargo', 'battery', 'gun_kinetic', 'gun_kinetic']]] },
  // скоростные дальние: реактор 3 ур. (800 в секунду) целиком кормит четыре двигателя 1 ур. (двигатель 2 ур. ест 1 000 — не прокормить)
  // ЛУЧИ С ЗАПАСОМ ЭНЕРГИИ (слово пользователя 2026-12-27: «сделай отдельные сборки, где для лучей есть запас энергии в аккумуляторе, и посмотрим, изменится ли
  // картина, или если появится реактор»): Лучевой Рейдер — реактор 2 ур. (200/с) и аккумулятор 1 ур. при зарядке трёх лучей 2 ур. 3 000/с. «Акк» — плюс две палубы
  // аккумуляторов 3 ур. (запас +60 000); «Реактор» — реактор 3 ур. на всю палубу (800/с) в корме, двигатели и аккумулятор 2 ур. рядом, плюс палуба аккумуляторов 3 ур.
  { name: "Лучевой Рейдер Акк", kind: 'military', battle: true, range: 'far', task: 'лучи 2 ур. с запасом энергии: две палубы аккумуляторов 3 ур.', preset: true, decks: [
    [2, 2, ['reactor_atomic@2', 'engine', 'engine']],
    [3, 3, ['gun_energy@2', 'gun_energy@2']],
    [1, 3, ['gun_energy@2', 'life_support', 'cargo']],
    [2, 3, ['life_support', 'radar', 'life_support', 'battery', 'gun_kinetic', 'gun_kinetic']],
    [3, 2, ['battery@3']],
    [1, 2, ['battery@3']]] },
  { name: "Лучевой Рейдер Реактор", kind: 'military', battle: true, range: 'far', task: 'лучи 2 ур., реактор 3 ур. и палуба аккумуляторов 3 ур.', preset: true, decks: [
    [2, 2, ['reactor_atomic@3']],
    [3, 2, ['engine', 'engine', 'battery@2']],
    [3, 3, ['gun_energy@2', 'gun_energy@2']],
    [1, 3, ['gun_energy@2', 'life_support', 'cargo']],
    [2, 3, ['life_support', 'radar', 'life_support', 'battery', 'gun_kinetic', 'gun_kinetic']],
    [1, 2, ['battery@3']]] },
  { name: "Лучевой Рейдер Скоростной", kind: 'military', battle: true, range: 'far', task: 'лучи 2 ур., реактор 3 кормит четыре двигателя: догнать и держать дистанцию', preset: true, decks: [
    [2, 2, ['reactor_atomic@3']],
    [3, 3, ['engine', 'engine', 'engine', 'engine']],
    [3, 4, ['gun_energy@2', 'gun_energy@2']],
    [1, 3, ['gun_energy@2', 'life_support', 'cargo']],
    [1, 4, ['gun_kinetic', 'gun_kinetic', 'life_support', 'armor']],
    [2, 3, ['life_support', 'radar', 'battery', 'battery', 'gun_kinetic', 'gun_kinetic']]] },
  // НОСИТЕЛИ (ТЗ §10.6; слово пользователя 2026-12-26: «4 звено ангарное с небольшим числом орудий»): корпус Лучевого Рейдера Скоростного
  // (реактор 3, четыре двигателя), ангары, две кинетики для своей защиты, щит, аккумуляторы, трюм под боепитание аппаратов.
  { name: "Носитель Истребителей", kind: 'military', battle: true, range: 'far', task: 'два ангара 1 ур. — 8 истребителей (ПВО и охота на аппараты)', preset: true, decks: [
    [2, 2, ['reactor_atomic@3']],
    [3, 3, ['engine', 'engine', 'engine', 'engine']],
    [3, 4, ['hangar']],
    [1, 4, ['hangar']],
    [1, 3, ['life_support', 'cargo', 'gun_kinetic', 'gun_kinetic']],
    [2, 3, ['life_support', 'radar', 'battery', 'battery', 'shield', 'armor']]] },
  { name: "Носитель Штурмовой", kind: 'military', battle: true, range: 'far', task: 'два ангара 2 ур. — 6 штурмовиков (кружат и бьют очередями)', preset: true, decks: [
    [2, 2, ['reactor_atomic@3']],
    [3, 3, ['engine', 'engine', 'engine', 'engine']],
    [3, 4, ['hangar@2']],
    [1, 4, ['hangar@2']],
    [1, 3, ['life_support', 'cargo', 'gun_kinetic', 'gun_kinetic']],
    [2, 3, ['life_support', 'radar', 'battery', 'battery', 'shield', 'armor']]] },
  { name: "Носитель Торпедный", kind: 'military', battle: true, range: 'far', task: 'два ангара 3 ур. — 4 бомбардировщика (по 2 торпеды)', preset: true, decks: [
    [2, 2, ['reactor_atomic@3']],
    [3, 3, ['engine', 'engine', 'engine', 'engine']],
    [3, 4, ['hangar@3']],
    [1, 4, ['hangar@3']],
    [1, 3, ['life_support', 'cargo', 'cargo', 'gun_kinetic']],
    [2, 3, ['life_support', 'radar', 'battery', 'battery', 'shield', 'gun_kinetic']]] },
  { name: "Щитоносец Скоростной", kind: 'military', battle: true, range: 'far', task: 'танк: щиты и броня 2 ур., реактор 3 кормит четыре двигателя', preset: true, decks: [
    [2, 2, ['reactor_atomic@3']],
    [3, 3, ['engine', 'engine', 'engine', 'engine']],
    [3, 4, ['shield@2', 'armor@2']],
    [1, 4, ['shield@2', 'armor@2']],
    [1, 3, ['gun_kinetic', 'gun_kinetic', 'life_support', 'life_support']],
    [2, 3, ['life_support', 'radar', 'cargo', 'battery', 'gun_kinetic', 'gun_kinetic']]] },
  // ---------- ДОБЫВАЮЩИЕ (слово пользователя 2026-12-13: «добывающие стоит отделить от грузовых: задача грузовых — больше
  // груза оптимально по энергии везти и расстоянию, а добывающих — эффективней добывать и возить, опять же в зависимости
  // от расстояния добычи»). Шахтёр — съём гекса за такт; трюм — под то, что успеют накопать за стоянку. Ещё три добывающих
  // — выше: Шаттл Снабжения (1 палуба), Баржа Шахтёрская и Клипер Дальний (4 палубы). ----------
  { name: "Челнок Шахтёрский", kind: 'mining', task: 'два съёма за такт по своей системе и полям астероидов, дёшево', preset: true, decks: [[2,2,['engine','generator','generator','engine']],[2,3,['life_support','radar','miner','miner','cargo','cargo']]] },
  // ДАЛЬНИЕ ДОБЫТЧИКИ НА РЕАКТОРЕ 1 УРОВНЯ (слова пользователя 2026-12-25: «если не хватает сборок, можно новых добавить», «по хотя бы одному орудию на каждый корабль
  // дальний, для больших хотя бы 2»). Подобраны перебором 415 сборок по чистому доходу с кругов: гекс даёт одну норму за такт, поэтому выигрывает малый корабль.
  { name: "Челнок Атомный", kind: 'mining', task: 'добыча у ближних звёзд и в своей системе без топлива, дёшево (реактор 1)', preset: true, decks: [[2,2,['reactor_atomic','engine','engine','gun_kinetic']],[2,3,['life_support','radar','miner','miner','cargo','cargo']]] },
  { name: "Клипер Атомный", kind: 'mining', task: 'добыча у дальних звёзд без топлива: жизнеобеспечение 3 суток (реактор 1)', preset: true, decks: [[2,2,['reactor_atomic','reactor_atomic','engine','engine']],[3,3,['engine','gun_kinetic','miner','miner']],[2,3,['life_support','radar','life_support','life_support','cargo','cargo']]] },
  { name: "Баржа Атомная", kind: 'mining', task: 'снабжение дальних вахт и большие партии без топлива: трюм 20 000 (реактор 1)', preset: true, decks: [[2,2,['reactor_atomic','reactor_atomic','reactor_atomic','reactor_atomic']],[3,3,CG],[1,3,CG],[2,3,['life_support','radar','engine','engine','miner','miner']],[1,4,['gun_kinetic','gun_kinetic','life_support','life_support']]] },
  { name: "Баржа Карьерная", kind: 'mining', task: 'восемь съёмов за такт в своей системе, трюм 20 000, на генераторах', preset: true, decks: [[2,2,['engine','engine','generator','generator']],[3,3,['miner','miner','miner','miner']],[3,4,CG],[1,3,['miner','miner','miner','miner']],[1,4,CG],[2,3,['life_support','radar','generator','generator','cargo','cargo']]] },
  { name: "Баржа Добывающая", kind: 'mining', task: 'восемь съёмов у дальних звёзд без топлива (реактор 3)', preset: true, decks: [[2,2,['reactor_atomic@3']],[3,3,EN],[3,4,['miner','miner','miner','miner']],[1,3,['miner','miner','miner','miner']],[1,4,CG],[2,3,['life_support','radar','life_support','life_support','gun_kinetic','gun_kinetic']]] },
  // СТАРТ ИГРОКА — ТОРГОВЕЦ (решения пользователя 2026-12-13: «кораблём для дальних перелётов и шахтным оборудованием, как
  // обычный торговец»; «должен содержать колониальный модуль (пока без колонистов), иначе игрок не сможет основать колоний»;
  // класс — «Баржа с реактором 3»). Реактор 3 ур. кормит двигатели — между звёздами без топлива; 2 палубы трюма, 4 шахтёра.
  // Носовой щит и кинетика (слова пользователя 2026-12-26: «стартовому кораблю нужен щит и кинетическое орудие хоть одно… и примерно 50
  // боеприпасов на старте»; «щит носовой»): щит — в цитадели (щит цитадели прикрывает нос и носовые борта), третий ЖО — на грузовой палубе
  // вместо трюма (корма целиком под реактором 3 ур.): ЖО прежние 3 суток, трюм 16 000. Двигатели, шахтёры и трюмы — поровну на оба борта
  // («шахтное и грузовое лучше разместить симметрично, а то я одну палубу потерял и с ней всех шахтёров»).
  // МЕНЬШЕ ТРЮМОВ, БОЛЬШЕ ЖИЗНЕОБЕСПЕЧЕНИЯ (слова пользователя 2026-12-29: «у стартового корабля не надо иметь много трюмов, лучше больше жизнеобеспечения»;
  // «сократи до 4 трюмов, 3 уйдёт в жизнеобеспечение, а то я колонистов не могу увезти даже»): палуба из 4 трюмов (10 000), палуба из 4 ЖО; ЖО 6 вместо 3.
  // ВОЛЬНЫЙ КОРАБЛЬ (автобот, Npc.Free; слово пользователя 2026-12-31: «стартовый корабль может не иметь модулей ЖО, так как ему оно не нужно, их лучше заменить на РЭБ,
  // доп. двигатели и орудия для боя»): «Баржа Вольная» без палубы ЖО и колониального модуля — на их месте РЭБ, орудия, щит; ЖО и радар цитадели обязательны.
  // Двигатель на палубу 1·4 нельзя (кормовее — шахтёры, не двигатели), поэтому там РЭБ и орудия.
  { name: "Баржа Роботов", task: 'вольный корабль роботов: добыча, РЭБ и орудия, без ЖО', decks: [[2,2,['reactor_atomic@3']],[3,3,['engine','engine','miner','miner']],[1,3,['engine','engine','miner','miner']],[3,4,CG],[1,4,['ecm','gun_kinetic','gun_kinetic','shield']],[2,3,['life_support','radar','gun_kinetic','shield','ecm','battery']]] },
  // КОРАБЛИ АВТОБОТОВ НА ВЫРОСТ (слова пользователя 2026-12-31: «накопив, автобот покупает корабль лучше, разбирая старый»; «автоботы только на атомных реакторах»;
  // «РЭБ нужна, которая двигатели гасит»): тот же корпус «Баржи Роботов» плюс палубы — РЭБ 1 ур., орудия, щиты, трюм. Состав — ДОПУЩЕНИЕ. По силе — FREE_LADDER.
  { name: "Крейсер Роботов", task: 'вольный корабль роботов: два реактора, РЭБ против двигателей, 8 орудий', decks: [[2,2,['reactor_atomic@3']],[2,1,['reactor_atomic@3']],[3,3,['engine','engine','miner','miner']],[1,3,['engine','engine','miner','miner']],[3,2,['engine','engine','engine','armor']],[1,2,['engine','engine','engine','armor']],[3,4,CG],[1,4,['ecm','gun_kinetic','gun_kinetic','shield']],[2,4,['gun_missile','gun_missile','gun_kinetic','gun_kinetic']],[2,3,['life_support','radar','gun_kinetic','shield','ecm','gun_kinetic']]] },
  { name: "Линкор Роботов", task: 'вольный корабль роботов: три реактора, 14 орудий, 4 щита, РЭБ против двигателей', decks: [[2,2,['reactor_atomic@3']],[2,1,['reactor_atomic@3']],[2,0,['reactor_atomic@3']],[3,3,['engine','engine','miner','miner']],[1,3,['engine','engine','miner','miner']],[3,2,['engine','engine','engine','engine']],[1,2,['engine','engine','engine','engine']],[3,1,['engine','engine','armor','armor']],[1,1,['engine','engine','armor','armor']],[3,4,CG],[1,4,CG],[2,4,['gun_missile','gun_missile','gun_kinetic','gun_kinetic']],[3,5,['gun_kinetic','gun_kinetic','gun_missile','shield']],[1,5,['gun_kinetic','gun_kinetic','gun_missile','shield']],[2,5,['gun_kinetic','gun_kinetic','gun_energy','shield']],[2,3,['life_support','radar','gun_kinetic','shield','ecm','ecm']]] },
  { name: "Баржа Вольная", kind: 'transport', task: 'стартовый корабль игрока: торговля, добыча и колония без топлива (реактор 3), носовой щит и кинетика; трюм 10 000, ЖО 3 сут (3 кпк), 6 шахтёров, 2 щита', preset: true, decks: [[2,2,["reactor_atomic@3"]],[3,3,["engine","engine","miner","miner"]],[1,3,["engine","engine","miner","miner"]],[3,4,["cargo","cargo","cargo","cargo"]],[1,4,["life_support","miner","miner","shield"]],[2,3,["life_support","radar","life_support","shield","colonist","gun_kinetic"]]] },
  // ТОРГОВЕЦ NPC С 2026-12-13 (слово пользователя: «торговцам нужен корабль помощнее стартового — баржа», «подбери оптимальный
  // из готовых для полётов к другим колониям»). Готовые баржи держат ЖО 3 суток = скачок 0,33 кпк, а прыжками такой длины
  // связаны лишь 22 из 60 пар звёзд на 2–12 кпк (у 1 кпк — все 60): между рукавами пустоты. Поэтому — «Вольная», где
  // цитадель отдала орудие и ЖО 1 ур. под два ЖО 2 ур., а палуба шахтёров — два места под ЖО 2 ур.: ЖО 9 суток, скачок
  // 0,99 кпк, трюм тот же 20 000, шахтёров 2 (копает второй корабль — Клипер Дальний), без орудий.
  { name: "Баржа Торговая", kind: 'transport', task: 'торговец: прыжками к другим колониям (ЖО 3 сут — 3 кпк), 6 шахтёров, щит и кинетика, трюм 20 000, без топлива (реактор 3)', preset: true, decks: [[2,2,["reactor_atomic@3"]],[3,3,["engine","engine","engine","engine"]],[3,4,["cargo","cargo","cargo","cargo"]],[1,3,["cargo","cargo","cargo","cargo"]],[1,4,["miner","miner","miner","miner"]],[2,3,["life_support@2","shield","gun_kinetic","radar","colonist"]]] },
  // СПАСАТЕЛЬ ТОРГОВЦА (слово пользователя 2026-12-13: «предусмотреть спасательный корабль и операцию по возврату корабля на
  // базу»; «второй способ спасения помимо буксира — передать пассажира с колониального модуля, заселив заново корабль, и
  // ремонтным модулем пополнить модуль жизнеобеспечения»). Ход и дальность — как у «Баржи Торговой» (реактор 3, ЖО 9 суток,
  // скачок 0,99 кпк у одного пилота); два ремонтных модуля (трос и пища в чужое ЖО), три колониальных (30 мест: свой
  // колонист на новый экипаж и снятый экипаж обратно), трюм 10 000 под пищу, четвёртый ЖО 2 ур. — ЖО 12 суток: пассажир
  // ест наравне с пилотом, с одним колонистом на борту скачок 0,66 кпк. Без шахтёров и орудий.
  { name: "Буксир Спасательный", kind: 'transport', task: 'спасение кораблей в SOS: трос, пища в ЖО, новый экипаж (реактор 3, ЖО 12 сут)', preset: true, decks: [[2,2,['reactor_atomic@3']],[3,3,EN],[3,4,CG],[1,3,['repair','repair','life_support@2']],[1,4,['colonist','colonist','life_support@2']],[2,3,['life_support@2','life_support@2','radar','colonist']]] },
  { name: "Лайнер Добывающий", kind: 'mining', task: 'шестнадцать съёмов за такт и трюм 48 000 на дальней добыче', preset: true, decks: [[2,2,["miner","miner","miner","miner"]],[3,2,["engine","engine","engine","engine"]],[1,5,["miner","miner","miner","miner"]],[3,5,["miner","miner","miner","miner"]],[3,4,["reactor_atomic@3"]],[4,4,["miner","miner","miner","miner"]],[3,3,["shield","cargo","cargo","cargo"]],[1,2,["shield","cargo","cargo","cargo"]],[0,4,["gun_kinetic","gun_kinetic","gun_missile","gun_missile"]],[1,3,["cargo","cargo","cargo","cargo"]],[1,4,["cargo","cargo","cargo","cargo"]],[2,3,["life_support","radar","life_support","life_support","cargo","cargo"]]] },
  { name: "Танкер Добывающий", kind: 'mining', task: 'плавучий карьер: 32 съёма за такт, трюм 80 000+, реакторы 3', preset: true, decks: [[2,1,["cargo","cargo","cargo","cargo"]],[2,2,["reactor_atomic@3"]],[1,0,["engine","engine","engine","engine"]],[3,0,["engine","engine","engine","engine"]],[1,1,["shield","miner","miner","miner"]],[3,1,["miner","miner","miner","miner"]],[1,2,["miner","miner","miner","miner"]],[3,2,["miner","miner","miner","miner"]],[1,3,["miner","miner","miner","miner"]],[3,3,["miner","miner","miner","miner"]],[1,4,["miner","miner","miner","miner"]],[3,4,["miner","miner","miner","miner"]],[1,5,["shield","cargo","cargo","cargo"]],[3,5,["cargo","cargo","cargo","cargo"]],[2,4,["reactor_atomic@3"]],[2,5,["cargo","cargo","cargo","cargo"]],[2,6,["cargo","cargo","cargo","cargo"]],[0,2,["cargo","cargo","cargo","cargo"]],[4,2,["cargo","cargo","cargo","cargo"]],[4,4,["cargo","cargo","cargo","cargo"]],[0,4,["gun_kinetic","gun_kinetic","gun_missile","gun_missile"]],[2,3,["life_support","radar","life_support","life_support","cargo","cargo"]]] },
  // ---------- КОЛОНИАЛЬНЫЕ (колонисты и в будущем армии) ----------
  { name: "Шаттл Колонистов", kind: 'colonial', task: '10 колонистов или солдат по системе', preset: true, decks: [[2,3,['life_support','radar','engine','generator','colonist','life_support']]] },
  { name: "Челнок Колонистов", kind: 'colonial', task: '20 человек быстро: вахты на соседних планетах, десант', preset: true, decks: [[2,2,['engine','generator','generator','engine']],[2,3,['life_support','radar','colonist','colonist','life_support','life_support']]] },
  { name: "Транспорт Десантный", kind: 'colonial', task: '80 солдат под бронёй до соседней звезды', preset: true, decks: [[2,4,CL],[2,5,CL],[3,3,['engine','engine','generator','generator']],[2,2,['engine','engine','generator','generator']],[1,3,['life_support@2','gun_kinetic','gun_missile']],[2,3,['life_support','radar','life_support@2','armor','armor']]] },
  { name: "Лайнер Переселенцев", kind: 'colonial', task: '160 колонистов с запасами к дальним звёздам (реактор 3)', preset: true, decks: [[2,2,["colonist","colonist","colonist","colonist"]],[3,2,["engine","engine","engine","engine"]],[1,5,["colonist","colonist","colonist","colonist"]],[3,5,["colonist","colonist","colonist","colonist"]],[3,4,["reactor_atomic@3"]],[3,3,["colonist","colonist","colonist","colonist"]],[4,4,["life_support@3"]],[1,2,["life_support@3"]],[0,4,["gun_kinetic","gun_kinetic","gun_missile","gun_missile"]],[1,3,["shield","cargo","cargo","cargo"]],[1,4,["life_support@2","life_support@2"]],[2,3,["life_support","radar","life_support@2","shield","cargo"]]] },
  { name: "Ковчег", kind: 'colonial', task: 'целая колония или армия разом: 400 человек, реакторы 3', preset: true, decks: [[2,1,["cargo","cargo","cargo","shield"]],[2,2,["reactor_atomic@3"]],[1,0,["engine","engine","engine","engine"]],[3,0,["engine","engine","engine","engine"]],[1,1,["colonist","colonist","colonist","colonist"]],[3,1,["colonist","colonist","colonist","colonist"]],[1,2,["colonist","colonist","colonist","colonist"]],[3,2,["colonist","colonist","colonist","colonist"]],[1,3,["colonist","colonist","colonist","colonist"]],[3,3,["colonist","colonist","colonist","colonist"]],[1,4,["colonist","colonist","colonist","colonist"]],[3,4,["colonist","colonist","colonist","colonist"]],[1,5,["colonist","colonist","colonist","colonist"]],[3,5,["colonist","colonist","colonist","colonist"]],[0,2,["life_support@3"]],[4,2,["life_support@3"]],[0,4,["life_support@3"]],[4,4,["life_support@3"]],[2,4,["reactor_atomic@3"]],[2,5,["cargo","cargo","cargo","cargo"]],[2,6,["gun_kinetic","gun_kinetic","gun_missile","gun_missile"]],[2,3,["life_support","radar","life_support@2","cargo","cargo"]]] },
  { name: "Фрегат 2", decks: [[2, 4, []], [2, 3, ["life_support","radar"]]] },
  { name: "Челнок 2", decks: [[2, 2, []], [2, 3, ["life_support","radar"]]] },
  { name: "Дредноут 3", decks: [[1, 5, []], [1, 6, []], [2, 4, []], [2, 5, []], [2, 6, []], [3, 5, []], [3, 6, []], [3, 3, []], [3, 4, []], [4, 3, []], [4, 4, []], [3, 2, []], [4, 2, []], [1, 1, []], [3, 1, []], [0, 2, []], [1, 2, []], [0, 3, []], [0, 4, []], [1, 3, []], [1, 4, []], [2, 3, ["life_support","radar"]]] },
  { name: "Стартовый", decks: [[2, 4, []], [3, 3, []], [2, 2, []], [1, 3, []], [2, 3, ["life_support","radar"]]] },
];
// >>> ОПЫТНЫЕ БОЕВЫЕ (tools/trialships.js --write; не править руками)
// Слово пользователя 2026-12-27: «расширь библиотеку разными кораблями, потом выявим рабочие, а нерабочие удалим». trial: true — опытные; в библиотеку
// игрока (конструктор) дописываются один раз (PRESET_DESIGNS). Итог боёв — tools/battle-trials.js.
SHIP_LIBRARY.push(
  {"name":"Опыт Охрана Корвет К сим Р1","kind":"military","battle":true,"trial":true,"range":"sys","task":"кинетический штурм: сблизиться и задавить плотностью огня в обход щитов; охрана (ЖО 1 сутки); орудия симметрично, реактор 1 ур.","decks":[[2,3,["life_support","radar","reactor_atomic","engine","gun_kinetic","gun_kinetic"]]]},
  {"name":"Опыт Охрана Корвет К сим Ген1","kind":"military","battle":true,"trial":true,"range":"sys","task":"кинетический штурм: сблизиться и задавить плотностью огня в обход щитов; охрана (ЖО 1 сутки); орудия симметрично, генератор 1 ур.","decks":[[2,3,["life_support","radar","generator","battery","engine","gun_kinetic"]]]},
  {"name":"Опыт Охрана Корвет КЛ сим Р1","kind":"military","battle":true,"trial":true,"range":"sys","task":"кинетика + лучи: ближний и дальний бой; охрана (ЖО 1 сутки); орудия симметрично, реактор 1 ур.","decks":[[2,3,["life_support","radar","reactor_atomic","engine","gun_kinetic","gun_energy"]]]},
  {"name":"Опыт Охрана Корвет КЛ сим Ген1","kind":"military","battle":true,"trial":true,"range":"sys","task":"кинетика + лучи: ближний и дальний бой; охрана (ЖО 1 сутки); орудия симметрично, генератор 1 ур.","decks":[[2,3,["life_support","radar","generator","battery","engine","gun_kinetic"]]]},
  {"name":"Опыт Охрана Корвет ЛР сим Р1","kind":"military","battle":true,"trial":true,"range":"sys","task":"лучи + ракеты: дальний бой с ПВО; охрана (ЖО 1 сутки); орудия симметрично, реактор 1 ур.","decks":[[2,3,["life_support","radar","reactor_atomic","engine","gun_energy","gun_missile"]]]},
  {"name":"Опыт Охрана Корвет КР сим Р1","kind":"military","battle":true,"trial":true,"range":"sys","task":"кинетика + ракеты: ракеты издалека, кинетика вблизи и ПВО; охрана (ЖО 1 сутки); орудия симметрично, реактор 1 ур.","decks":[[2,3,["life_support","radar","reactor_atomic","engine","gun_missile","gun_kinetic"]]]},
  {"name":"Опыт Корвет К сим Р1","kind":"military","battle":true,"trial":true,"range":"mid","task":"кинетический штурм: сблизиться и задавить плотностью огня в обход щитов; средняя дальность (ЖО 2 суток); орудия симметрично, реактор 1 ур.","decks":[[2,3,["life_support","life_support","radar","reactor_atomic","engine","gun_kinetic"]]]},
  {"name":"Опыт Корвет КЛ сим Р1","kind":"military","battle":true,"trial":true,"range":"mid","task":"кинетика + лучи: ближний и дальний бой; средняя дальность (ЖО 2 суток); орудия симметрично, реактор 1 ур.","decks":[[2,3,["life_support","life_support","radar","reactor_atomic","engine","gun_kinetic"]]]},
  {"name":"Опыт Экспедиционный Корвет К сим Р1","kind":"military","battle":true,"trial":true,"range":"far","task":"кинетический штурм: сблизиться и задавить плотностью огня в обход щитов; экспедиционный (ЖО 3 суток); орудия симметрично, реактор 1 ур.","decks":[[2,3,["life_support@2","radar","reactor_atomic","engine","gun_kinetic"]]]},
  {"name":"Опыт Экспедиционный Корвет КЛ сим Р1","kind":"military","battle":true,"trial":true,"range":"far","task":"кинетика + лучи: ближний и дальний бой; экспедиционный (ЖО 3 суток); орудия симметрично, реактор 1 ур.","decks":[[2,3,["life_support@2","radar","reactor_atomic","engine","gun_kinetic"]]]},
  {"name":"Опыт Экспедиционный Фрегат КР сим Р1","kind":"military","battle":true,"trial":true,"range":"far","task":"кинетика + ракеты: ракеты издалека, кинетика вблизи и ПВО; экспедиционный (ЖО 3 суток); орудия симметрично, реактор 1 ур.","decks":[[2,4,["reactor_atomic","engine","shield","gun_missile"]],[2,3,["life_support@2","radar","gun_kinetic","gun_missile","gun_kinetic"]]]},
  {"name":"Опыт Экспедиционный Крейсер К сим Ген","kind":"military","battle":true,"trial":true,"range":"far","task":"кинетический штурм: сблизиться и задавить плотностью огня в обход щитов; экспедиционный (ЖО 3 суток); орудия симметрично, генератор","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["shield@2","shield@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@2","battery","battery"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support@2","radar","gun_kinetic@2","armor"]]]},
  {"name":"Опыт Экспедиционный Крейсер КР сим Р3","kind":"military","battle":true,"trial":true,"range":"far","task":"кинетика + ракеты: ракеты издалека, кинетика вблизи и ПВО; экспедиционный (ЖО 3 суток); орудия симметрично, реактор 3 ур.","decks":[[2,4,["reactor_atomic@3"]],[2,5,["shield@2","shield@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["gun_missile@2","gun_kinetic@2"]],[1,3,["gun_missile@2","gun_kinetic@2"]],[2,3,["life_support@2","radar","gun_missile@2","armor"]]]});
// <<< ОПЫТНЫЕ БОЕВЫЕ
// >>> ТИПОВЫЕ БОЕВЫЕ (tools/battle-types.js --write; не править руками)
// План «Типовые сборки и расположение модулей»: составы по цели (оружие × скорость × питание × дальность), отобраны боями (2026-12-28: счёт ≥ 1,0).
// в библиотеку игрока (конструктор) дописываются один раз (PRESET_DESIGNS). Замер — docs/Замеры/2026-12-27-бой-расположение.txt.
SHIP_LIBRARY.push(
  {"name":"Тип Охрана Корвет К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика (1 ур.), скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,3,["life_support","radar","gun_kinetic","gun_kinetic","generator","engine"]]]},
  {"name":"Тип Корвет К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика (1 ур.), скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,3,["life_support","life_support","radar","gun_kinetic","generator","engine"]]]},
  {"name":"Тип Экспедиционный Корвет К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика (1 ур.), скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,3,["life_support@2","radar","gun_kinetic","generator","engine"]]]},
  {"name":"Тип Охрана Фрегат К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика (1 ур.), скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic","gun_kinetic","gun_kinetic","gun_kinetic"]],[2,3,["life_support","radar","gun_kinetic","shield","generator","engine"]]]},
  {"name":"Тип Фрегат К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика (1 ур.), скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic","gun_kinetic","gun_kinetic","gun_kinetic"]],[2,3,["life_support","life_support","radar","shield","generator","engine"]]]},
  {"name":"Тип Экспедиционный Фрегат К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика (1 ур.), скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic","gun_kinetic","gun_kinetic","gun_kinetic"]],[2,3,["life_support@2","radar","shield","generator","engine"]]]},
  {"name":"Тип Охрана Фрегат КЛ Тяж ГенАкк нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика + лучи (1 ур.), скорость тяж, питание ГенАкк (лучи покрыты генерацией на 50 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic","gun_energy","gun_kinetic","gun_energy"]],[2,3,["life_support","radar","shield","generator","engine","battery"]]]},
  {"name":"Тип Охрана Фрегат КЛ Тяж ГенАкк щиты напротив","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика + лучи (1 ур.), скорость тяж, питание ГенАкк (лучи покрыты генерацией на 50 %), раскладка «щиты напротив» — орудия — вперёд, щиты — назад и по бортам (напротив орудий)","decks":[[2,4,["gun_kinetic","gun_energy","gun_kinetic","gun_energy"]],[2,3,["life_support","radar","shield","generator","engine","battery"]]]},
  {"name":"Тип Фрегат КЛ Тяж ГенАкк нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика + лучи (1 ур.), скорость тяж, питание ГенАкк (лучи покрыты генерацией на 50 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic","gun_energy","gun_kinetic","shield"]],[2,3,["life_support","life_support","radar","generator","engine","battery"]]]},
  {"name":"Тип Фрегат КЛ Тяж ГенАкк щиты напротив","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика + лучи (1 ур.), скорость тяж, питание ГенАкк (лучи покрыты генерацией на 50 %), раскладка «щиты напротив» — орудия — вперёд, щиты — назад и по бортам (напротив орудий)","decks":[[2,4,["gun_kinetic","gun_energy","gun_kinetic","battery"]],[2,3,["life_support","life_support","radar","shield","generator","engine"]]]},
  {"name":"Тип Экспедиционный Фрегат КЛ Тяж ГенАкк нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика + лучи (1 ур.), скорость тяж, питание ГенАкк (лучи покрыты генерацией на 50 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic","gun_energy","gun_kinetic","shield"]],[2,3,["life_support@2","radar","generator","engine","battery"]]]},
  {"name":"Тип Экспедиционный Фрегат КЛ Тяж ГенАкк щиты напротив","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика + лучи (1 ур.), скорость тяж, питание ГенАкк (лучи покрыты генерацией на 50 %), раскладка «щиты напротив» — орудия — вперёд, щиты — назад и по бортам (напротив орудий)","decks":[[2,4,["gun_kinetic","gun_energy","gun_kinetic","battery"]],[2,3,["life_support@2","radar","shield","generator","engine"]]]},
  {"name":"Тип Охрана Эсминец К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["gun_kinetic@2","engine","engine"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","radar","shield@2","generator@2"]]]},
  {"name":"Тип Охрана Эсминец К Тяж Ген один борт","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «один борт» — орудия и щиты — на левый борт и вперёд (асимметрия); двигатели, питание, запас — на правый борт","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["generator@2","engine","engine"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","radar","gun_kinetic@2","shield@2"]]]},
  {"name":"Тип Эсминец К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["generator@2","engine","battery"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Эсминец К Тяж Ген один борт","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «один борт» — орудия и щиты — на левый борт и вперёд (асимметрия); двигатели, питание, запас — на правый борт","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["generator@2","engine","engine"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","life_support","radar","shield@2","battery"]]]},
  {"name":"Тип Экспедиционный Эсминец К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["generator@2","engine","battery"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Эсминец К Тяж Ген один борт","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «один борт» — орудия и щиты — на левый борт и вперёд (асимметрия); двигатели, питание, запас — на правый борт","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["generator@2","engine","engine"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support@2","radar","shield@2","battery"]]]},
  {"name":"Тип Охрана Эсминец К Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["generator","generator","engine","engine"]],[1,3,["gun_kinetic@2","engine","engine"]],[2,3,["life_support","radar","shield@2","generator@2"]]]},
  {"name":"Тип Эсминец К Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["generator@2","engine","engine"]],[1,3,["gun_kinetic@2","engine","battery"]],[2,3,["life_support","life_support","radar","shield@2","generator"]]]},
  {"name":"Тип Экспедиционный Эсминец К Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["generator@2","engine","engine"]],[1,3,["gun_kinetic@2","engine","battery"]],[2,3,["life_support@2","radar","shield@2","generator"]]]},
  {"name":"Тип Охрана Крейсер К Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","battery"]],[2,2,["generator@2","generator@2"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","radar","shield@2","engine","engine"]]]},
  {"name":"Тип Крейсер К Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@2","generator@2"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Крейсер К Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@2","generator@2"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Охрана Крейсер К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["gun_kinetic@2","gun_kinetic@2"]],[2,2,["generator@2","generator","engine"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","radar","shield@2","engine","engine"]]]},
  {"name":"Тип Охрана Крейсер К Тяж Ген борта","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «борта» — орудия и щиты по бортам, поровну слева и справа (симметрия); двигатели и питание — по оси","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["gun_kinetic@2","gun_kinetic@2"]],[2,2,["shield@2","generator@2"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","radar","generator","engine","engine","engine"]]]},
  {"name":"Тип Крейсер К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["gun_kinetic@2","engine","battery"]],[2,2,["generator@2","generator","engine"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Крейсер К Тяж Ген борта","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «борта» — орудия и щиты по бортам, поровну слева и справа (симметрия); двигатели и питание — по оси","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","shield@2"]],[3,3,["gun_kinetic@2","gun_kinetic@2"]],[2,2,["generator@2","generator","engine"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","life_support","radar","engine","engine","battery"]]]},
  {"name":"Тип Экспедиционный Крейсер К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["gun_kinetic@2","engine","battery"]],[2,2,["generator@2","generator","engine"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Крейсер К Тяж Ген борта","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «борта» — орудия и щиты по бортам, поровну слева и справа (симметрия); двигатели и питание — по оси","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","shield@2"]],[3,3,["gun_kinetic@2","gun_kinetic@2"]],[2,2,["generator@2","generator","engine"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support@2","radar","engine","engine","battery"]]]},
  {"name":"Тип Охрана Крейсер К Сред Реактор нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость сред, питание Реактор (лучи покрыты генерацией на 50 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["reactor_atomic@3"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["gun_kinetic@2","gun_kinetic@2"]],[1,3,["gun_kinetic@2","engine","battery"]],[2,3,["life_support","radar","shield@2","generator","generator"]]]},
  {"name":"Тип Крейсер К Сред Реактор нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость сред, питание Реактор (лучи покрыты генерацией на 50 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["reactor_atomic@3"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["generator","engine","engine","engine"]],[2,2,["gun_kinetic@2","gun_kinetic@2"]],[1,3,["gun_kinetic@2","engine","engine"]],[2,3,["life_support","life_support","radar","shield@2","generator"]]]},
  {"name":"Тип Экспедиционный Крейсер К Сред Реактор нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость сред, питание Реактор (лучи покрыты генерацией на 50 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["reactor_atomic@3"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["generator","engine","engine","engine"]],[2,2,["gun_kinetic@2","gun_kinetic@2"]],[1,3,["gun_kinetic@2","engine","engine"]],[2,3,["life_support@2","radar","shield@2","generator"]]]},
  {"name":"Тип Охрана Крейсер КЛ Тяж ГенАкк нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика + лучи, скорость тяж, питание ГенАкк (лучи покрыты генерацией на 50 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["gun_kinetic@2","gun_energy@2"]],[3,3,["gun_kinetic@2","engine","engine"]],[2,2,["generator@2","battery@2"]],[1,3,["gun_kinetic@2","gun_energy@2"]],[2,3,["life_support","radar","shield@2","generator","engine"]]]},
  {"name":"Тип Крейсер КЛ Тяж ГенАкк нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика + лучи, скорость тяж, питание ГенАкк (лучи покрыты генерацией на 50 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["gun_kinetic@2","gun_energy@2"]],[3,3,["gun_kinetic@2","engine","battery"]],[2,2,["generator@2","generator","engine"]],[1,3,["gun_kinetic@2","gun_energy@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Крейсер КЛ Тяж ГенАкк нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика + лучи, скорость тяж, питание ГенАкк (лучи покрыты генерацией на 50 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["gun_kinetic@2","gun_energy@2"]],[3,3,["gun_kinetic@2","engine","battery"]],[2,2,["generator@2","generator","engine"]],[1,3,["gun_kinetic@2","gun_energy@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Охрана Крейсер К Быстр Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость быстр, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,3,["engine","engine","engine","battery"]],[2,3,["life_support","radar","shield@2","generator","engine"]]]},
  {"name":"Тип Крейсер К Быстр Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость быстр, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,3,["engine","engine","engine","engine"]],[2,3,["life_support","life_support","radar","shield@2","generator"]]]},
  {"name":"Тип Экспедиционный Крейсер К Быстр Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость быстр, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,3,["engine","engine","engine","engine"]],[2,3,["life_support@2","radar","shield@2","generator"]]]},
  {"name":"Тип Охрана Линкор К Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","shield@2"]],[3,2,["generator@2","generator","generator"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["engine","engine","engine","battery"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","radar","shield@2","shield@2"]]]},
  {"name":"Тип Охрана Линкор К Сред Ген один борт","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «один борт» — орудия и щиты — на левый борт и вперёд (асимметрия); двигатели, питание, запас — на правый борт","decks":[[1,5,["gun_kinetic@2","shield@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,5,["shield@2","shield@2"]],[3,3,["generator@2","generator","generator"]],[3,4,["generator@3"]],[3,2,["engine","engine","engine","engine"]],[2,2,["engine","engine","engine","engine"]],[1,2,["gun_kinetic@2","gun_kinetic@2"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","radar","engine","engine","engine","battery"]]]},
  {"name":"Тип Линкор К Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["generator@2","engine","engine"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["shield@2","shield@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","life_support","radar","shield@2","generator"]]]},
  {"name":"Тип Линкор К Сред Ген один борт","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «один борт» — орудия и щиты — на левый борт и вперёд (асимметрия); двигатели, питание, запас — на правый борт","decks":[[1,5,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,5,["shield@2","shield@2"]],[3,3,["generator@2","generator","engine"]],[3,4,["generator@3"]],[3,2,["engine","engine","engine","engine"]],[2,2,["engine","engine","engine","engine"]],[1,2,["gun_kinetic@2","gun_kinetic@2"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Линкор К Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["generator@2","engine","engine"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["shield@2","shield@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support@2","radar","shield@2","generator"]]]},
  {"name":"Тип Экспедиционный Линкор К Сред Ген один борт","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «один борт» — орудия и щиты — на левый борт и вперёд (асимметрия); двигатели, питание, запас — на правый борт","decks":[[1,5,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,5,["shield@2","shield@2"]],[3,3,["generator@2","generator","engine"]],[3,4,["generator@3"]],[3,2,["engine","engine","engine","engine"]],[2,2,["engine","engine","engine","engine"]],[1,2,["gun_kinetic@2","gun_kinetic@2"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Охрана Линкор К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["gun_kinetic@2","gun_kinetic@2"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,2,["shield@2","engine","engine"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","radar","shield@2","shield@2"]]]},
  {"name":"Тип Охрана Линкор К Тяж Ген рассредоточено","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «рассредоточено» — орудия и щиты по одному на палубу по кругу (нос, левый, правый, корма); прочее — где осталось","decks":[[1,5,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["gun_kinetic@2","gun_kinetic@2"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["shield@2","engine","engine"]],[2,2,["generator@3"]],[1,2,["shield@2","engine","engine"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","radar","shield@2","engine","engine"]]]},
  {"name":"Тип Линкор К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["gun_kinetic@2","shield@2"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,2,["shield@2","engine","battery"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Линкор К Тяж Ген рассредоточено","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «рассредоточено» — орудия и щиты по одному на палубу по кругу (нос, левый, правый, корма); прочее — где осталось","decks":[[1,5,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,5,["gun_kinetic@2","shield@2"]],[3,3,["gun_kinetic@2","gun_kinetic@2"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["shield@2","engine","engine"]],[2,2,["generator@3"]],[1,2,["shield@2","engine","battery"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","life_support","radar","engine","engine","engine"]]]},
  {"name":"Тип Экспедиционный Линкор К Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,5,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["gun_kinetic@2","shield@2"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,2,["shield@2","engine","battery"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Линкор К Тяж Ген рассредоточено","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «рассредоточено» — орудия и щиты по одному на палубу по кругу (нос, левый, правый, корма); прочее — где осталось","decks":[[1,5,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["gun_kinetic@2","gun_kinetic@2"]],[3,5,["gun_kinetic@2","shield@2"]],[3,3,["gun_kinetic@2","gun_kinetic@2"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["shield@2","engine","engine"]],[2,2,["generator@3"]],[1,2,["shield@2","engine","battery"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support@2","radar","engine","engine","engine"]]]},
  {"name":"Тип Охрана Линкор КР Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","gun_missile@2"]],[2,4,["gun_kinetic@2","gun_missile@2"]],[2,5,["gun_kinetic@2","gun_missile@2"]],[3,5,["gun_kinetic@2","gun_missile@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","shield@2"]],[3,2,["generator@2","generator","generator"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["engine","engine","engine","battery"]],[1,4,["gun_kinetic@2","gun_missile@2"]],[2,3,["life_support","radar","shield@2","shield@2"]]]},
  {"name":"Тип Линкор КР Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","gun_missile@2"]],[2,4,["gun_kinetic@2","gun_missile@2"]],[2,5,["gun_kinetic@2","gun_missile@2"]],[3,5,["gun_kinetic@2","gun_missile@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_missile@2"]],[3,2,["generator@2","engine","engine"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["shield@2","shield@2"]],[1,4,["gun_kinetic@2","gun_missile@2"]],[2,3,["life_support","life_support","radar","shield@2","generator"]]]},
  {"name":"Тип Экспедиционный Линкор КР Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","gun_missile@2"]],[2,4,["gun_kinetic@2","gun_missile@2"]],[2,5,["gun_kinetic@2","gun_missile@2"]],[3,5,["gun_kinetic@2","gun_missile@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_missile@2"]],[3,2,["generator@2","engine","engine"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["shield@2","shield@2"]],[1,4,["gun_kinetic@2","gun_missile@2"]],[2,3,["life_support@2","radar","shield@2","generator"]]]},
  {"name":"Тип Охрана Линкор КР Щит Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: undefined, скорость щит, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","gun_missile@2"]],[2,4,["gun_kinetic@2","gun_missile@2"]],[2,5,["gun_kinetic@2","gun_missile@2"]],[3,5,["gun_kinetic@2","shield@2"]],[3,3,["engine","engine","engine","battery"]],[3,4,["shield@2","shield@2"]],[3,2,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["shield@2","shield@2"]],[1,4,["shield@2","shield@2"]],[2,3,["life_support","radar","generator@3"]]]},
  {"name":"Тип Линкор КР Щит Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: undefined, скорость щит, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","gun_missile@2"]],[2,4,["gun_kinetic@2","gun_missile@2"]],[2,5,["gun_kinetic@2","gun_missile@2"]],[3,5,["gun_kinetic@2","shield@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["shield@2","shield@2"]],[3,2,["generator@2","generator@2"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["shield@2","engine","battery"]],[1,4,["shield@2","shield@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Линкор КР Щит Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: undefined, скорость щит, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","gun_missile@2"]],[2,4,["gun_kinetic@2","gun_missile@2"]],[2,5,["gun_kinetic@2","gun_missile@2"]],[3,5,["gun_kinetic@2","shield@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["shield@2","shield@2"]],[3,2,["generator@2","generator@2"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["shield@2","engine","battery"]],[1,4,["shield@2","shield@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Охрана Линкор КЛА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","shield@2"]],[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["gun_kinetic@2","gun_energy@2"]],[3,5,["shield@2","shield@2"]],[3,3,["generator@2","generator@2"]],[3,4,["engine","engine","engine","engine"]],[3,2,["hangar@2"]],[2,2,["generator@3"]],[1,2,["hangar@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["engine","engine","engine","battery"]],[2,3,["life_support","radar","hangar@2"]]]},
  {"name":"Тип Линкор КЛА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","shield@2"]],[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["gun_kinetic@2","gun_energy@2"]],[3,5,["shield@2","shield@2"]],[3,3,["hangar@2"]],[3,4,["engine","engine","engine","engine"]],[3,2,["hangar@2"]],[2,2,["generator@3"]],[1,2,["hangar@2"]],[1,3,["generator","engine","engine","engine"]],[1,4,["engine","engine","engine","battery"]],[2,3,["life_support","life_support","radar","generator@2","generator"]]]},
  {"name":"Тип Экспедиционный Линкор КЛА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_kinetic@2","shield@2"]],[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["gun_kinetic@2","gun_energy@2"]],[3,5,["shield@2","shield@2"]],[3,3,["hangar@2"]],[3,4,["engine","engine","engine","engine"]],[3,2,["hangar@2"]],[2,2,["generator@3"]],[1,2,["hangar@2"]],[1,3,["generator","engine","engine","engine"]],[1,4,["engine","engine","engine","battery"]],[2,3,["life_support@2","radar","generator@2","generator"]]]},
  {"name":"Тип Охрана Крейсер КР Щит Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: undefined, скорость щит, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_missile@2"]],[2,5,["gun_kinetic@2","shield@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,3,["shield@2","engine","battery"]],[2,3,["life_support","radar","shield@2","shield@2"]]]},
  {"name":"Тип Крейсер КР Щит Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: undefined, скорость щит, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_missile@2"]],[2,5,["gun_kinetic@2","gun_missile@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,3,["shield@2","shield@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Крейсер КР Щит Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: undefined, скорость щит, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_missile@2"]],[2,5,["gun_kinetic@2","gun_missile@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,3,["shield@2","shield@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Крейсер КА Щит Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: undefined, скорость щит, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["shield@2","shield@2"]],[3,3,["hangar@2"]],[2,2,["generator@3"]],[1,3,["engine","engine","engine","engine"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Крейсер КА Щит Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: undefined, скорость щит, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_kinetic@2"]],[2,5,["shield@2","shield@2"]],[3,3,["hangar@2"]],[2,2,["generator@3"]],[1,3,["engine","engine","engine","engine"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Охрана Крейсер КЛА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["shield@2","engine","battery"]],[3,3,["hangar@2"]],[2,2,["generator@3"]],[1,3,["engine","engine","engine","engine"]],[2,3,["life_support","radar","hangar@2"]]]},
  {"name":"Тип Крейсер КЛА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["gun_kinetic@2","gun_energy@2"]],[3,3,["hangar@2"]],[2,2,["generator@3"]],[1,3,["engine","engine","engine","engine"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Крейсер КЛА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["gun_kinetic@2","gun_energy@2"]],[3,3,["hangar@2"]],[2,2,["generator@3"]],[1,3,["engine","engine","engine","engine"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Охрана Дредноут КРА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_missile@2"]],[2,4,["gun_kinetic@2","gun_missile@2"]],[4,6,["gun_kinetic@2","gun_missile@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_missile@2"]],[4,4,["engine","engine","engine","battery"]],[4,5,["gun_kinetic@2","gun_missile@2"]],[3,2,["hangar@2"]],[4,1,["hangar@2"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@3"]],[2,2,["hangar@2"]],[3,0,["hangar@2"]],[3,1,["hangar@2"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["shield@2","shield@2"]],[0,5,["gun_kinetic@2","shield@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["shield@2","shield@2"]],[2,3,["life_support","radar","hangar@2"]]]},
  {"name":"Тип Дредноут КРА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_missile@2"]],[2,4,["gun_kinetic@2","gun_missile@2"]],[4,6,["gun_kinetic@2","gun_missile@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_missile@2"]],[4,4,["shield@2","engine","engine"]],[4,5,["gun_kinetic@2","gun_missile@2"]],[3,2,["hangar@2"]],[4,1,["hangar@2"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@3"]],[2,2,["hangar@2"]],[3,0,["hangar@2"]],[3,1,["hangar@2"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["shield@2","shield@2"]],[0,5,["gun_kinetic@2","gun_missile@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["gun_kinetic@2","shield@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Дредноут КРА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_missile@2"]],[2,4,["gun_kinetic@2","gun_missile@2"]],[4,6,["gun_kinetic@2","gun_missile@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_missile@2"]],[4,4,["shield@2","engine","engine"]],[4,5,["gun_kinetic@2","gun_missile@2"]],[3,2,["hangar@2"]],[4,1,["hangar@2"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@3"]],[2,2,["hangar@2"]],[3,0,["hangar@2"]],[3,1,["hangar@2"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["shield@2","shield@2"]],[0,5,["gun_kinetic@2","gun_missile@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["gun_kinetic@2","shield@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Охрана Дредноут ЛА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_energy@2","gun_energy@2"]],[2,4,["gun_energy@2","gun_energy@2"]],[4,6,["gun_energy@2","gun_energy@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_energy@2","gun_energy@2"]],[4,4,["engine","engine","engine","engine"]],[4,5,["gun_energy@2","gun_energy@2"]],[3,2,["hangar@2"]],[4,1,["hangar@2"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@3"]],[2,2,["hangar@2"]],[3,0,["hangar@2"]],[3,1,["hangar@2"]],[0,1,["generator","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["shield@2","shield@2"]],[0,5,["gun_energy@2","shield@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["shield@2","shield@2"]],[2,3,["life_support","radar","hangar@2"]]]},
  {"name":"Тип Дредноут ЛА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_energy@2","gun_energy@2"]],[2,4,["gun_energy@2","gun_energy@2"]],[4,6,["gun_energy@2","gun_energy@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_energy@2","gun_energy@2"]],[4,4,["engine","engine","engine","battery"]],[4,5,["gun_energy@2","gun_energy@2"]],[3,2,["hangar@2"]],[4,1,["hangar@2"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@3"]],[2,2,["hangar@2"]],[3,0,["hangar@2"]],[3,1,["hangar@2"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["shield@2","shield@2"]],[0,5,["gun_energy@2","gun_energy@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["shield@2","shield@2"]],[2,3,["life_support","life_support","radar","shield@2","generator"]]]},
  {"name":"Тип Экспедиционный Дредноут ЛА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_energy@2","gun_energy@2"]],[2,4,["gun_energy@2","gun_energy@2"]],[4,6,["gun_energy@2","gun_energy@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_energy@2","gun_energy@2"]],[4,4,["engine","engine","engine","battery"]],[4,5,["gun_energy@2","gun_energy@2"]],[3,2,["hangar@2"]],[4,1,["hangar@2"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@3"]],[2,2,["hangar@2"]],[3,0,["hangar@2"]],[3,1,["hangar@2"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["shield@2","shield@2"]],[0,5,["gun_energy@2","gun_energy@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["shield@2","shield@2"]],[2,3,["life_support@2","radar","shield@2","generator"]]]},
  {"name":"Тип Охрана Дредноут КА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[4,6,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[4,4,["engine","engine","engine","battery"]],[4,5,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["hangar@2"]],[4,1,["hangar@2"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@3"]],[2,2,["hangar@2"]],[3,0,["hangar@2"]],[3,1,["hangar@2"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["shield@2","shield@2"]],[0,5,["gun_kinetic@2","shield@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["shield@2","shield@2"]],[2,3,["life_support","radar","hangar@2"]]]},
  {"name":"Тип Дредноут КА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[4,6,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[4,4,["shield@2","engine","engine"]],[4,5,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["hangar@2"]],[4,1,["hangar@2"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@3"]],[2,2,["hangar@2"]],[3,0,["hangar@2"]],[3,1,["hangar@2"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["shield@2","shield@2"]],[0,5,["gun_kinetic@2","gun_kinetic@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["gun_kinetic@2","shield@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Дредноут КА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[4,6,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[4,4,["shield@2","engine","engine"]],[4,5,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["hangar@2"]],[4,1,["hangar@2"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@3"]],[2,2,["hangar@2"]],[3,0,["hangar@2"]],[3,1,["hangar@2"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["shield@2","shield@2"]],[0,5,["gun_kinetic@2","gun_kinetic@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["gun_kinetic@2","shield@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Охрана Дредноут КР Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_missile@2"]],[2,4,["gun_kinetic@2","gun_missile@2"]],[4,6,["gun_kinetic@2","gun_missile@2"]],[3,3,["gun_kinetic@2","gun_missile@2"]],[3,4,["gun_kinetic@2","gun_missile@2"]],[4,4,["gun_kinetic@2","gun_missile@2"]],[4,5,["gun_kinetic@2","gun_missile@2"]],[3,2,["engine","engine","engine","engine"]],[4,1,["engine","engine","engine","battery"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@2","generator@2"]],[2,2,["engine","engine","engine","engine"]],[3,0,["engine","engine","engine","engine"]],[3,1,["engine","engine","engine","engine"]],[0,1,["gun_kinetic@2","shield@2"]],[1,2,["shield@2","shield@2"]],[0,4,["gun_kinetic@2","gun_missile@2"]],[0,5,["gun_kinetic@2","gun_missile@2"]],[1,3,["gun_kinetic@2","gun_missile@2"]],[1,4,["gun_kinetic@2","gun_missile@2"]],[2,3,["life_support","radar","shield@2","shield@2"]]]},
  {"name":"Тип Дредноут КР Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_missile@2"]],[2,4,["gun_kinetic@2","gun_missile@2"]],[4,6,["gun_kinetic@2","gun_missile@2"]],[3,3,["gun_kinetic@2","gun_missile@2"]],[3,4,["gun_kinetic@2","gun_missile@2"]],[4,4,["gun_kinetic@2","gun_missile@2"]],[4,5,["gun_kinetic@2","gun_missile@2"]],[3,2,["shield@2","engine","engine"]],[4,1,["engine","engine","engine","engine"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@2","generator@2"]],[2,2,["engine","engine","engine","engine"]],[3,0,["engine","engine","engine","engine"]],[3,1,["engine","engine","engine","engine"]],[0,1,["gun_kinetic@2","shield@2"]],[1,2,["shield@2","shield@2"]],[0,4,["gun_kinetic@2","gun_missile@2"]],[0,5,["gun_kinetic@2","gun_missile@2"]],[1,3,["gun_kinetic@2","gun_missile@2"]],[1,4,["gun_kinetic@2","gun_missile@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Дредноут КР Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_missile@2"]],[2,4,["gun_kinetic@2","gun_missile@2"]],[4,6,["gun_kinetic@2","gun_missile@2"]],[3,3,["gun_kinetic@2","gun_missile@2"]],[3,4,["gun_kinetic@2","gun_missile@2"]],[4,4,["gun_kinetic@2","gun_missile@2"]],[4,5,["gun_kinetic@2","gun_missile@2"]],[3,2,["shield@2","engine","engine"]],[4,1,["engine","engine","engine","engine"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@2","generator@2"]],[2,2,["engine","engine","engine","engine"]],[3,0,["engine","engine","engine","engine"]],[3,1,["engine","engine","engine","engine"]],[0,1,["gun_kinetic@2","shield@2"]],[1,2,["shield@2","shield@2"]],[0,4,["gun_kinetic@2","gun_missile@2"]],[0,5,["gun_kinetic@2","gun_missile@2"]],[1,3,["gun_kinetic@2","gun_missile@2"]],[1,4,["gun_kinetic@2","gun_missile@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Охрана Дредноут КЛА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_energy@2"]],[2,4,["gun_kinetic@2","gun_energy@2"]],[4,6,["gun_kinetic@2","gun_energy@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_energy@2"]],[4,4,["engine","engine","engine","battery"]],[4,5,["gun_kinetic@2","gun_energy@2"]],[3,2,["hangar@2"]],[4,1,["hangar@2"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@3"]],[2,2,["hangar@2"]],[3,0,["hangar@2"]],[3,1,["hangar@2"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["shield@2","shield@2"]],[0,5,["gun_kinetic@2","shield@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["shield@2","shield@2"]],[2,3,["life_support","radar","hangar@2"]]]},
  {"name":"Тип Дредноут КЛА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_energy@2"]],[2,4,["gun_kinetic@2","gun_energy@2"]],[4,6,["gun_kinetic@2","gun_energy@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_energy@2"]],[4,4,["shield@2","engine","engine"]],[4,5,["gun_kinetic@2","gun_energy@2"]],[3,2,["hangar@2"]],[4,1,["hangar@2"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@3"]],[2,2,["hangar@2"]],[3,0,["hangar@2"]],[3,1,["hangar@2"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["shield@2","shield@2"]],[0,5,["gun_kinetic@2","gun_energy@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["gun_kinetic@2","shield@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Дредноут КЛА Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: undefined, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_energy@2"]],[2,4,["gun_kinetic@2","gun_energy@2"]],[4,6,["gun_kinetic@2","gun_energy@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_kinetic@2","gun_energy@2"]],[4,4,["shield@2","engine","engine"]],[4,5,["gun_kinetic@2","gun_energy@2"]],[3,2,["hangar@2"]],[4,1,["hangar@2"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@3"]],[2,2,["hangar@2"]],[3,0,["hangar@2"]],[3,1,["hangar@2"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["shield@2","shield@2"]],[0,5,["gun_kinetic@2","gun_energy@2"]],[1,3,["engine","engine","engine","engine"]],[1,4,["gun_kinetic@2","shield@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]},
  {"name":"Тип Охрана Дредноут К Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[4,6,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["gun_kinetic@2","gun_kinetic@2"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[4,4,["gun_kinetic@2","gun_kinetic@2"]],[4,5,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["engine","engine","engine","engine"]],[4,1,["engine","engine","engine","battery"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@2","generator@2"]],[2,2,["engine","engine","engine","engine"]],[3,0,["engine","engine","engine","engine"]],[3,1,["engine","engine","engine","engine"]],[0,1,["gun_kinetic@2","shield@2"]],[1,2,["shield@2","shield@2"]],[0,4,["gun_kinetic@2","gun_kinetic@2"]],[0,5,["gun_kinetic@2","gun_kinetic@2"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","radar","shield@2","shield@2"]]]},
  {"name":"Тип Дредноут К Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[4,6,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["gun_kinetic@2","gun_kinetic@2"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[4,4,["gun_kinetic@2","gun_kinetic@2"]],[4,5,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["shield@2","engine","engine"]],[4,1,["engine","engine","engine","engine"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@2","generator@2"]],[2,2,["engine","engine","engine","engine"]],[3,0,["engine","engine","engine","engine"]],[3,1,["engine","engine","engine","engine"]],[0,1,["gun_kinetic@2","shield@2"]],[1,2,["shield@2","shield@2"]],[0,4,["gun_kinetic@2","gun_kinetic@2"]],[0,5,["gun_kinetic@2","gun_kinetic@2"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]]},
  {"name":"Тип Экспедиционный Дредноут К Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: кинетика, скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[0,6,["gun_kinetic@2","gun_kinetic@2"]],[2,4,["gun_kinetic@2","gun_kinetic@2"]],[4,6,["gun_kinetic@2","gun_kinetic@2"]],[3,3,["gun_kinetic@2","gun_kinetic@2"]],[3,4,["gun_kinetic@2","gun_kinetic@2"]],[4,4,["gun_kinetic@2","gun_kinetic@2"]],[4,5,["gun_kinetic@2","gun_kinetic@2"]],[3,2,["shield@2","engine","engine"]],[4,1,["engine","engine","engine","engine"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["generator@2","generator@2"]],[2,2,["engine","engine","engine","engine"]],[3,0,["engine","engine","engine","engine"]],[3,1,["engine","engine","engine","engine"]],[0,1,["gun_kinetic@2","shield@2"]],[1,2,["shield@2","shield@2"]],[0,4,["gun_kinetic@2","gun_kinetic@2"]],[0,5,["gun_kinetic@2","gun_kinetic@2"]],[1,3,["gun_kinetic@2","gun_kinetic@2"]],[1,4,["gun_kinetic@2","gun_kinetic@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]]});
// <<< ТИПОВЫЕ БОЕВЫЕ
// >>> ЛУЧЕВЫЕ ЛУЧШИЕ (tools/battle-types.js --write; не править руками)
// Лучшие лучевые сборки каждого класса (слово пользователя 2026-12-28: «для лучевых оставь лучшие отдельно, на них лучи улучшим»), beam: true.
SHIP_LIBRARY.push(
  {"name":"Тип Охрана Фрегат Л Тяж Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 2 ур. (1 ур.), скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[2,4,["shield","generator","generator","engine"]],[2,3,["life_support","radar","gun_energy","gun_energy","gun_energy","gun_energy"]]],"beam":true},
  {"name":"Тип Охрана Фрегат Л Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 2 ур. (1 ур.), скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_energy","gun_energy","gun_energy","gun_energy"]],[2,3,["life_support","radar","shield","generator","generator","engine"]]],"beam":true},
  {"name":"Тип Фрегат Л Тяж Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 2 ур. (1 ур.), скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[2,4,["shield","generator","generator","engine"]],[2,3,["life_support","life_support","radar","gun_energy","gun_energy","gun_energy"]]],"beam":true},
  {"name":"Тип Фрегат Л Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 2 ур. (1 ур.), скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_energy","gun_energy","gun_energy","shield"]],[2,3,["life_support","life_support","radar","generator","generator","engine"]]],"beam":true},
  {"name":"Тип Экспедиционный Фрегат Л Тяж Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 2 ур. (1 ур.), скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[2,4,["shield","generator","generator","engine"]],[2,3,["life_support@2","radar","gun_energy","gun_energy","gun_energy"]]],"beam":true},
  {"name":"Тип Экспедиционный Фрегат Л Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 2 ур. (1 ур.), скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_energy","gun_energy","gun_energy","shield"]],[2,3,["life_support@2","radar","generator","generator","engine"]]],"beam":true},
  {"name":"Тип Охрана Эсминец Л Тяж Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 2 ур., скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[2,4,["generator@2","generator","engine"]],[3,3,["gun_energy@2","gun_energy@2"]],[1,3,["shield@2","engine","battery"]],[2,3,["life_support","radar","gun_energy@2","gun_energy@2"]]],"beam":true},
  {"name":"Тип Охрана Эсминец Л Тяж Ген один борт","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 2 ур., скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «один борт» — орудия и щиты — на левый борт и вперёд (асимметрия); двигатели, питание, запас — на правый борт","decks":[[2,4,["gun_energy@2","gun_energy@2"]],[3,3,["generator@2","generator","engine"]],[1,3,["gun_energy@2","gun_energy@2"]],[2,3,["life_support","radar","shield@2","engine","battery"]]],"beam":true},
  {"name":"Тип Охрана Эсминец Л Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 2 ур., скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_energy@2","gun_energy@2"]],[3,3,["generator","engine","engine","battery"]],[1,3,["gun_energy@2","gun_energy@2"]],[2,3,["life_support","radar","shield@2","generator@2"]]],"beam":true},
  {"name":"Тип Эсминец Л Тяж Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 2 ур., скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[2,4,["generator@2","generator","engine"]],[3,3,["gun_energy@2","gun_energy@2"]],[1,3,["gun_energy@2","shield@2"]],[2,3,["life_support","life_support","radar","gun_energy@2","engine"]]],"beam":true},
  {"name":"Тип Эсминец Л Тяж Ген один борт","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 2 ур., скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «один борт» — орудия и щиты — на левый борт и вперёд (асимметрия); двигатели, питание, запас — на правый борт","decks":[[2,4,["gun_energy@2","gun_energy@2"]],[3,3,["generator@2","generator","engine"]],[1,3,["gun_energy@2","gun_energy@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]],"beam":true},
  {"name":"Тип Эсминец Л Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 2 ур., скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_energy@2","gun_energy@2"]],[3,3,["generator@2","engine","engine"]],[1,3,["gun_energy@2","gun_energy@2"]],[2,3,["life_support","life_support","radar","shield@2","generator"]]],"beam":true},
  {"name":"Тип Экспедиционный Эсминец Л Тяж Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 2 ур., скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[2,4,["generator@2","generator","engine"]],[3,3,["gun_energy@2","gun_energy@2"]],[1,3,["gun_energy@2","shield@2"]],[2,3,["life_support@2","radar","gun_energy@2","engine"]]],"beam":true},
  {"name":"Тип Экспедиционный Эсминец Л Тяж Ген один борт","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 2 ур., скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «один борт» — орудия и щиты — на левый борт и вперёд (асимметрия); двигатели, питание, запас — на правый борт","decks":[[2,4,["gun_energy@2","gun_energy@2"]],[3,3,["generator@2","generator","engine"]],[1,3,["gun_energy@2","gun_energy@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]],"beam":true},
  {"name":"Тип Экспедиционный Эсминец Л Тяж Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 2 ур., скорость тяж, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_energy@2","gun_energy@2"]],[3,3,["generator@2","engine","engine"]],[1,3,["gun_energy@2","gun_energy@2"]],[2,3,["life_support@2","radar","shield@2","generator"]]],"beam":true},
  {"name":"Тип Охрана Крейсер Л Сред Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 2 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[2,4,["generator@3"]],[2,5,["engine","engine","engine","engine"]],[3,3,["gun_energy@2","gun_energy@2"]],[2,2,["gun_energy@2","gun_energy@2"]],[1,3,["shield@2","engine","battery"]],[2,3,["life_support","radar","gun_energy@2","gun_energy@2"]]],"beam":true},
  {"name":"Тип Охрана Крейсер Л Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 2 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_energy@2","gun_energy@2"]],[2,5,["gun_energy@2","gun_energy@2"]],[3,3,["engine","engine","engine","battery"]],[2,2,["generator@3"]],[1,3,["gun_energy@2","gun_energy@2"]],[2,3,["life_support","radar","shield@2","engine","engine"]]],"beam":true},
  {"name":"Тип Крейсер Л Сред Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 2 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[2,4,["generator@3"]],[2,5,["engine","engine","engine","engine"]],[3,3,["gun_energy@2","gun_energy@2"]],[2,2,["gun_energy@2","gun_energy@2"]],[1,3,["gun_energy@2","shield@2"]],[2,3,["life_support","life_support","radar","gun_energy@2","engine"]]],"beam":true},
  {"name":"Тип Крейсер Л Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 2 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_energy@2","gun_energy@2"]],[2,5,["gun_energy@2","gun_energy@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,3,["gun_energy@2","gun_energy@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]],"beam":true},
  {"name":"Тип Экспедиционный Крейсер Л Сред Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 2 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[2,4,["generator@3"]],[2,5,["engine","engine","engine","engine"]],[3,3,["gun_energy@2","gun_energy@2"]],[2,2,["gun_energy@2","gun_energy@2"]],[1,3,["gun_energy@2","shield@2"]],[2,3,["life_support@2","radar","gun_energy@2","engine"]]],"beam":true},
  {"name":"Тип Экспедиционный Крейсер Л Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 2 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_energy@2","gun_energy@2"]],[2,5,["gun_energy@2","gun_energy@2"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,3,["gun_energy@2","gun_energy@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]],"beam":true},
  {"name":"Тип Охрана Крейсер Л3 Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 3 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_energy@3"]],[2,5,["gun_energy@3"]],[3,3,["engine","engine","engine","battery"]],[2,2,["generator@3"]],[1,3,["gun_energy@3"]],[2,3,["life_support","radar","shield@2","engine","engine"]]],"beam":true},
  {"name":"Тип Охрана Крейсер Л3 Сред Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 3 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[2,4,["generator@3"]],[2,5,["engine","engine","engine","engine"]],[3,3,["gun_energy@3"]],[2,2,["gun_energy@3"]],[1,3,["shield@2","engine","battery"]],[2,3,["life_support","radar","gun_energy@3"]]],"beam":true},
  {"name":"Тип Крейсер Л3 Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 3 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_energy@3"]],[2,5,["gun_energy@3"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,3,["gun_energy@3"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]],"beam":true},
  {"name":"Тип Крейсер Л3 Сред Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 3 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[2,4,["generator@3"]],[2,5,["engine","engine","engine","engine"]],[3,3,["gun_energy@3"]],[2,2,["gun_energy@3"]],[1,3,["gun_energy@3"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]],"beam":true},
  {"name":"Тип Экспедиционный Крейсер Л3 Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 3 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[2,4,["gun_energy@3"]],[2,5,["gun_energy@3"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,3,["gun_energy@3"]],[2,3,["life_support@2","radar","shield@2","engine"]]],"beam":true},
  {"name":"Тип Экспедиционный Крейсер Л3 Сред Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 3 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[2,4,["generator@3"]],[2,5,["engine","engine","engine","engine"]],[3,3,["gun_energy@3"]],[2,2,["gun_energy@3"]],[1,3,["gun_energy@3"]],[2,3,["life_support@2","radar","shield@2","engine"]]],"beam":true},
  {"name":"Тип Охрана Линкор Л Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 2 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_energy@2","gun_energy@2"]],[2,4,["gun_energy@2","gun_energy@2"]],[2,5,["gun_energy@2","gun_energy@2"]],[3,5,["gun_energy@2","gun_energy@2"]],[3,3,["engine","engine","engine","battery"]],[3,4,["gun_energy@2","shield@2"]],[3,2,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["shield@2","shield@2"]],[1,4,["gun_energy@2","gun_energy@2"]],[2,3,["life_support","radar","generator@3"]]],"beam":true},
  {"name":"Тип Охрана Линкор Л Сред Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 2 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[1,5,["engine","engine","engine","engine"]],[2,4,["generator@3"]],[2,5,["generator@3"]],[3,5,["engine","engine","engine","engine"]],[3,3,["gun_energy@2","gun_energy@2"]],[3,4,["shield@2","shield@2"]],[3,2,["gun_energy@2","gun_energy@2"]],[2,2,["gun_energy@2","gun_energy@2"]],[1,2,["gun_energy@2","gun_energy@2"]],[1,3,["gun_energy@2","shield@2"]],[1,4,["engine","engine","engine","battery"]],[2,3,["life_support","radar","gun_energy@2","gun_energy@2"]]],"beam":true},
  {"name":"Тип Линкор Л Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 2 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_energy@2","gun_energy@2"]],[2,4,["gun_energy@2","gun_energy@2"]],[2,5,["gun_energy@2","gun_energy@2"]],[3,5,["gun_energy@2","gun_energy@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_energy@2","shield@2"]],[3,2,["generator@2","generator@2"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["shield@2","engine","battery"]],[1,4,["gun_energy@2","gun_energy@2"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]],"beam":true},
  {"name":"Тип Линкор Л Сред Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 2 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[1,5,["engine","engine","engine","engine"]],[2,4,["generator@3"]],[2,5,["generator@2","generator@2"]],[3,5,["engine","engine","engine","engine"]],[3,3,["gun_energy@2","gun_energy@2"]],[3,4,["shield@2","shield@2"]],[3,2,["gun_energy@2","gun_energy@2"]],[2,2,["gun_energy@2","gun_energy@2"]],[1,2,["gun_energy@2","gun_energy@2"]],[1,3,["gun_energy@2","gun_energy@2"]],[1,4,["shield@2","engine","engine"]],[2,3,["life_support","life_support","radar","gun_energy@2","battery"]]],"beam":true},
  {"name":"Тип Экспедиционный Линкор Л Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 2 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_energy@2","gun_energy@2"]],[2,4,["gun_energy@2","gun_energy@2"]],[2,5,["gun_energy@2","gun_energy@2"]],[3,5,["gun_energy@2","gun_energy@2"]],[3,3,["engine","engine","engine","engine"]],[3,4,["gun_energy@2","shield@2"]],[3,2,["generator@2","generator@2"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["shield@2","engine","battery"]],[1,4,["gun_energy@2","gun_energy@2"]],[2,3,["life_support@2","radar","shield@2","engine"]]],"beam":true},
  {"name":"Тип Экспедиционный Линкор Л Сред Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 2 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[1,5,["engine","engine","engine","engine"]],[2,4,["generator@3"]],[2,5,["generator@2","generator@2"]],[3,5,["engine","engine","engine","engine"]],[3,3,["gun_energy@2","gun_energy@2"]],[3,4,["shield@2","shield@2"]],[3,2,["gun_energy@2","gun_energy@2"]],[2,2,["gun_energy@2","gun_energy@2"]],[1,2,["gun_energy@2","gun_energy@2"]],[1,3,["gun_energy@2","gun_energy@2"]],[1,4,["shield@2","engine","engine"]],[2,3,["life_support@2","radar","gun_energy@2","battery"]]],"beam":true},
  {"name":"Тип Охрана Линкор Л3 Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 3 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_energy@3"]],[2,4,["gun_energy@3"]],[2,5,["gun_energy@3"]],[3,5,["gun_energy@3"]],[3,3,["engine","engine","engine","engine"]],[3,4,["shield@2","shield@2"]],[3,2,["battery@2","engine","engine"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["shield@2","engine","battery"]],[1,4,["gun_energy@3"]],[2,3,["life_support","radar","generator@3"]]],"beam":true},
  {"name":"Тип Охрана Линкор Л3 Сред Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"sys","task":"типовая: лучи 3 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[1,5,["battery@2","engine","engine"]],[2,4,["generator@3"]],[2,5,["generator@3"]],[3,5,["engine","engine","engine","engine"]],[3,3,["gun_energy@3"]],[3,4,["shield@2","engine","battery"]],[3,2,["gun_energy@3"]],[2,2,["gun_energy@3"]],[1,2,["gun_energy@3"]],[1,3,["shield@2","shield@2"]],[1,4,["engine","engine","engine","engine"]],[2,3,["life_support","radar","gun_energy@3"]]],"beam":true},
  {"name":"Тип Линкор Л3 Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 3 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_energy@3"]],[2,4,["gun_energy@3"]],[2,5,["gun_energy@3"]],[3,5,["gun_energy@3"]],[3,3,["engine","engine","engine","engine"]],[3,4,["shield@2","shield@2"]],[3,2,["generator@2","generator@2"]],[2,2,["generator@3"]],[1,2,["battery@2","engine","engine"]],[1,3,["engine","engine","engine","battery"]],[1,4,["gun_energy@3"]],[2,3,["life_support","life_support","radar","shield@2","engine"]]],"beam":true},
  {"name":"Тип Линкор Л3 Сред Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"mid","task":"типовая: лучи 3 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[1,5,["battery@2","engine","engine"]],[2,4,["generator@3"]],[2,5,["generator@2","generator@2"]],[3,5,["engine","engine","engine","engine"]],[3,3,["gun_energy@3"]],[3,4,["shield@2","shield@2"]],[3,2,["gun_energy@3"]],[2,2,["gun_energy@3"]],[1,2,["gun_energy@3"]],[1,3,["gun_energy@3"]],[1,4,["shield@2","engine","engine"]],[2,3,["life_support","life_support","radar","engine","engine","battery"]]],"beam":true},
  {"name":"Тип Экспедиционный Линкор Л3 Сред Ген нос","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 3 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «нос» — орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме","decks":[[1,5,["gun_energy@3"]],[2,4,["gun_energy@3"]],[2,5,["gun_energy@3"]],[3,5,["gun_energy@3"]],[3,3,["engine","engine","engine","engine"]],[3,4,["shield@2","shield@2"]],[3,2,["generator@2","generator@2"]],[2,2,["generator@3"]],[1,2,["battery@2","engine","engine"]],[1,3,["engine","engine","engine","battery"]],[1,4,["gun_energy@3"]],[2,3,["life_support@2","radar","shield@2","engine"]]],"beam":true},
  {"name":"Тип Экспедиционный Линкор Л3 Сред Ген корма","kind":"military","battle":true,"trial":true,"typ":true,"range":"far","task":"типовая: лучи 3 ур., скорость сред, питание Ген (лучи покрыты генерацией на 100 %), раскладка «корма» — орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу","decks":[[1,5,["battery@2","engine","engine"]],[2,4,["generator@3"]],[2,5,["generator@2","generator@2"]],[3,5,["engine","engine","engine","engine"]],[3,3,["gun_energy@3"]],[3,4,["shield@2","shield@2"]],[3,2,["gun_energy@3"]],[2,2,["gun_energy@3"]],[1,2,["gun_energy@3"]],[1,3,["gun_energy@3"]],[1,4,["shield@2","engine","engine"]],[2,3,["life_support@2","radar","engine","engine","battery"]]],"beam":true});
// <<< ЛУЧЕВЫЕ ЛУЧШИЕ
// >>> ДАЛЬНИЕ (tools/far-ships.js --write; не править руками)
// Дальние корабли с трюмом и самозащитой (2026-12-28): ЖО 3 ур. — длина скачка, трюм — пища на число скачков и топливо; far: true.
SHIP_LIBRARY.push(
  {"name":"Дальний Крейсер ЖО1 Ген","kind":"transport","battle":true,"trial":true,"far":true,"range":"far","decks":[[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["shield@2","cargo","cargo"]],[3,3,["engine","engine","engine","engine"]],[2,2,["generator@3"]],[1,3,["cargo","cargo","cargo","cargo"]],[2,3,["life_support","radar","life_support@3"]]],"o":{"ls":1,"eng":0.15,"pw":"G"},"cls":"Крейсер","task":"дальний: скачок 0,99 кпк на ЖО, с полным трюмом пищи — 12 кпк; трюм 14 000; защита — кинетика и лучи 2 ур., щиты 2 ур.; генераторы, топливо — в трюме (≈ 66 ед. энергоносителя 3 ур. за перелёт)"},
  {"name":"Дальний Крейсер ЖО2 Ген","kind":"transport","battle":true,"trial":true,"far":true,"range":"far","decks":[[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["shield@2","cargo","cargo"]],[3,3,["cargo@3"]],[2,2,["generator@3"]],[1,3,["engine","engine","engine","engine"]],[2,3,["life_support","radar","life_support@3"]]],"o":{"ls":2,"eng":0.15,"pw":"G"},"cls":"Крейсер","task":"дальний: скачок 1,88 кпк на ЖО, с полным трюмом пищи — 5 кпк; трюм 4 000; защита — кинетика и лучи 2 ур., щиты 2 ур.; генераторы, топливо — в трюме (≈ 60 ед. энергоносителя 3 ур. за перелёт)"},
  {"name":"Дальний Линкор ЖО2 Ген","kind":"transport","battle":true,"trial":true,"far":true,"range":"far","decks":[[1,5,["shield@2","shield@2"]],[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["gun_kinetic@2","gun_energy@2"]],[3,5,["cargo","cargo","cargo","cargo"]],[3,3,["engine","engine","engine","engine"]],[3,4,["cargo","cargo","cargo","cargo"]],[3,2,["cargo@3"]],[2,2,["generator@3"]],[1,2,["life_support@3"]],[1,3,["engine","engine","engine","cargo"]],[1,4,["cargo","cargo","cargo","cargo"]],[2,3,["life_support","radar","generator@3"]]],"o":{"ls":2,"eng":0.15,"pw":"G"},"cls":"Линкор","task":"дальний: скачок 1,88 кпк на ЖО, с полным трюмом пищи — 26 кпк; трюм 32 000; защита — кинетика и лучи 2 ур., щиты 2 ур.; генераторы, топливо — в трюме (≈ 125 ед. энергоносителя 3 ур. за перелёт)"},
  {"name":"Дальний Линкор ЖО4 Ген","kind":"transport","battle":true,"trial":true,"far":true,"range":"far","decks":[[1,5,["shield@2","shield@2"]],[2,4,["gun_kinetic@2","gun_energy@2"]],[2,5,["gun_kinetic@2","gun_energy@2"]],[3,5,["cargo","cargo","cargo","cargo"]],[3,3,["cargo@3"]],[3,4,["engine","engine","engine","engine"]],[3,2,["cargo@3"]],[2,2,["generator@3"]],[1,2,["cargo@3"]],[1,3,["life_support@3"]],[1,4,["engine","engine","engine","cargo"]],[2,3,["life_support","radar","generator@3"]]],"o":{"ls":4,"eng":0.15,"pw":"G"},"cls":"Линкор","task":"дальний: скачок 3,64 кпк на ЖО, с полным трюмом пищи — 13 кпк; трюм 12 000; защита — кинетика и лучи 2 ур., щиты 2 ур.; генераторы, топливо — в трюме (≈ 114 ед. энергоносителя 3 ур. за перелёт)"},
  {"name":"Дальний Линкор ЖО2 Реак+Ген","kind":"transport","battle":true,"trial":true,"far":true,"range":"far","decks":[[1,5,["gun_kinetic@2","gun_energy@2"]],[2,4,["reactor_atomic@3"]],[2,5,["gun_kinetic@2","gun_energy@2"]],[3,5,["reactor_atomic@3"]],[3,3,["engine","engine","engine","cargo"]],[3,4,["cargo","cargo","cargo","cargo"]],[3,2,["cargo@3"]],[2,2,["generator@3"]],[1,2,["engine","engine","engine","engine"]],[1,3,["cargo","cargo","cargo","cargo"]],[1,4,["shield@2","shield@2"]],[2,3,["life_support","radar","life_support@3"]]],"o":{"ls":2,"eng":0.15,"pw":"RG"},"cls":"Линкор","task":"дальний: скачок 1,88 кпк на ЖО, с полным трюмом пищи — 19 кпк; трюм 22 000; защита — кинетика и лучи 2 ур., щиты 2 ур.; реактор на половину привода + генератор (≈ 0 ед. топлива за перелёт)"},
  {"name":"Дальний Дредноут ЖО2 Ген","kind":"transport","battle":true,"trial":true,"far":true,"range":"far","decks":[[0,6,["gun_kinetic@2","gun_energy@2"]],[2,4,["gun_kinetic@2","gun_energy@2"]],[4,6,["gun_kinetic@2","gun_energy@2"]],[3,3,["cargo","cargo","cargo","cargo"]],[3,4,["shield@2","shield@2"]],[4,4,["cargo","cargo","cargo","cargo"]],[4,5,["cargo","cargo","cargo","cargo"]],[3,2,["engine","engine","engine","engine"]],[4,1,["engine","cargo","cargo","cargo"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["cargo@3"]],[2,2,["life_support@3"]],[3,0,["engine","engine","engine","engine"]],[3,1,["engine","engine","engine","engine"]],[0,1,["cargo","cargo","cargo","cargo"]],[1,2,["cargo","cargo","cargo","cargo"]],[0,4,["cargo","cargo","cargo","cargo"]],[0,5,["cargo","cargo","cargo","cargo"]],[1,3,["cargo","cargo","cargo","cargo"]],[1,4,["cargo","cargo","cargo","cargo"]],[2,3,["life_support","radar","shield@2","shield@2"]]],"o":{"ls":2,"eng":0.15,"pw":"G"},"cls":"Дредноут","task":"дальний: скачок 1,88 кпк на ЖО, с полным трюмом пищи — 75 кпк; трюм 96 000; защита — кинетика и лучи 2 ур., щиты 2 ур.; генераторы, топливо — в трюме (≈ 249 ед. энергоносителя 3 ур. за перелёт)"},
  {"name":"Дальний Дредноут ЖО4 Ген","kind":"transport","battle":true,"trial":true,"far":true,"range":"far","decks":[[0,6,["gun_kinetic@2","gun_energy@2"]],[2,4,["gun_kinetic@2","gun_energy@2"]],[4,6,["gun_kinetic@2","gun_energy@2"]],[3,3,["cargo","cargo","cargo","cargo"]],[3,4,["shield@2","shield@2"]],[4,4,["cargo","cargo","cargo","cargo"]],[4,5,["cargo","cargo","cargo","cargo"]],[3,2,["engine","engine","engine","engine"]],[4,1,["engine","engine","engine","engine"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["cargo@3"]],[2,2,["cargo@3"]],[3,0,["cargo@3"]],[3,1,["life_support@3"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","cargo","cargo","cargo"]],[0,4,["cargo","cargo","cargo","cargo"]],[0,5,["cargo","cargo","cargo","cargo"]],[1,3,["cargo","cargo","cargo","cargo"]],[1,4,["cargo","cargo","cargo","cargo"]],[2,3,["life_support","radar","shield@2","shield@2"]]],"o":{"ls":4,"eng":0.15,"pw":"G"},"cls":"Дредноут","task":"дальний: скачок 3,64 кпк на ЖО, с полным трюмом пищи — 62 кпк; трюм 76 000; защита — кинетика и лучи 2 ур., щиты 2 ур.; генераторы, топливо — в трюме (≈ 238 ед. энергоносителя 3 ур. за перелёт)"},
  {"name":"Дальний Дредноут ЖО6 Ген","kind":"transport","battle":true,"trial":true,"far":true,"range":"far","decks":[[0,6,["gun_kinetic@2","gun_energy@2"]],[2,4,["gun_kinetic@2","gun_energy@2"]],[4,6,["gun_kinetic@2","gun_energy@2"]],[3,3,["engine","cargo","cargo","cargo"]],[3,4,["shield@2","shield@2"]],[4,4,["cargo","cargo","cargo","cargo"]],[4,5,["shield@2","shield@2"]],[3,2,["cargo@3"]],[4,1,["engine","engine","engine","engine"]],[1,0,["generator@3"]],[1,1,["generator@3"]],[2,1,["cargo@3"]],[2,2,["cargo@3"]],[3,0,["cargo@3"]],[3,1,["cargo@3"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","engine","engine","engine"]],[0,4,["cargo","cargo","cargo","cargo"]],[0,5,["cargo","cargo","cargo","cargo"]],[1,3,["cargo","cargo","cargo","cargo"]],[1,4,["cargo","cargo","cargo","cargo"]],[2,3,["life_support","radar","life_support@3"]]],"o":{"ls":6,"eng":0.15,"pw":"G"},"cls":"Дредноут","task":"дальний: скачок 5,41 кпк на ЖО, с полным трюмом пищи — 48 кпк; трюм 56 000; защита — кинетика и лучи 2 ур., щиты 2 ур.; генераторы, топливо — в трюме (≈ 227 ед. энергоносителя 3 ур. за перелёт)"},
  {"name":"Дальний Дредноут ЖО4 Реак+Ген","kind":"transport","battle":true,"trial":true,"far":true,"range":"far","decks":[[0,6,["gun_kinetic@2","gun_energy@2"]],[2,4,["reactor_atomic@3"]],[4,6,["gun_kinetic@2","gun_energy@2"]],[3,3,["cargo","cargo","cargo","cargo"]],[3,4,["shield@2","shield@2"]],[4,4,["cargo","cargo","cargo","cargo"]],[4,5,["shield@2","shield@2"]],[3,2,["engine","engine","engine","engine"]],[4,1,["engine","engine","engine","engine"]],[1,0,["generator@3"]],[1,1,["cargo@3"]],[2,1,["cargo@3"]],[2,2,["reactor_atomic@3"]],[3,0,["cargo@3"]],[3,1,["gun_kinetic@2","gun_energy@2"]],[0,1,["engine","engine","engine","engine"]],[1,2,["engine","cargo","cargo","cargo"]],[0,4,["cargo","cargo","cargo","cargo"]],[0,5,["cargo","cargo","cargo","cargo"]],[1,3,["cargo","cargo","cargo","cargo"]],[1,4,["cargo","cargo","cargo","cargo"]],[2,3,["life_support","radar","life_support@3"]]],"o":{"ls":4,"eng":0.15,"pw":"RG"},"cls":"Дредноут","task":"дальний: скачок 3,64 кпк на ЖО, с полным трюмом пищи — 54 кпк; трюм 66 000; защита — кинетика и лучи 2 ур., щиты 2 ур.; реактор на половину привода + генератор (≈ 127 ед. топлива за перелёт)"});
// <<< ДАЛЬНИЕ

// ПЕРЕНОС СОХРАНЁННЫХ ДИЗАЙНОВ НА 18 МОДУЛЕЙ (ТЗ §7.0). Виды, которых больше нет, стали
// УРОВНЯМИ одного модуля: ионный двигатель — двигатель 2 уровня, рельсотрон — кинетическое
// 2 уровня, лазер и плазма — энергетическое 1 и 2, торпеды — ракеты 3 уровня, вычислительный
// модуль ушёл в радар, газохранилище и прежний реактор слиты в генератор. Убраны совсем:
// солнечный парус и панели (энергия только сжиганием топлива), оружейный модуль и каркас
// палубы (не выбираются игроком) — их слоты просто пустеют.
// ВСЁ ПЕРЕНОСИТСЯ НА 1 УРОВЕНЬ (решение пользователя 2026-12-06: «стартовые модули на всех
// кораблях ставь 1 уровня, и всё будет влазить»). Модуль 2 уровня занимает 2 слота, 3 уровня —
// четыре, поэтому ионный двигатель, ставший двигателем 2 уровня, мог бы не поместиться в ту же
// палубу, где стоял. Уровень — выбор игрока в конструкторе, а не след прежнего названия.
const MOD_MIGRATE = {
  engine_ion: 'engine',
  gas_storage: 'generator', reactor: 'generator',
  gun_autocannon: 'gun_kinetic', gun_railgun: 'gun_kinetic',
  gun_laser: 'gun_energy', gun_plasma: 'gun_energy',
  gun_torpedo: 'gun_missile',
  computer: 'radar',
  solar_sail: null, solar_panel: null, weapon_mount: null, frame: null, shield_field: null, dock: null,
};
function migrateModule(x) {
  const key = modKey(x);
  if (MOD_MIGRATE[key] !== undefined) return MOD_MIGRATE[key];     // вид стал уровнем — ставим первый
  return SHIP_PART[key] ? modId(key, modTier(x)) : null;
}
// Дизайны игрока — своя копия библиотеки в браузере (правки конструктора); нет — исходная библиотека.
// ЩИТЫ НА ЗАВОДСКИЕ СБОРКИ (слова пользователя 2026-12-26: «проверь все конфигурации кораблей и тем, где есть куда ставить и запас энергии,
// поставь щиты»; «решать по типу, жертвуя тем, что менее критично для типа»). Таблицу собирает node tools/shieldfit.js: палуба и модуль,
// который уступает место щиту 1 ур. (транспорт, добыча, колониальные — трюм или лишний шахтёр; военные — одно орудие самого частого вида,
// трюм у них — место под боеприпасы). Сборки экономики (роли колоний, стартовые, торговцев) не тронуты. Прежняя раскладка каждой сборки
// уходит в PRESET_UPDATES — нетронутая игроком копия обновится, изменённая — нет.
const SHIELD_SWAP = {
  "Баржа Телепортная":[[3,3,"cargo"]],
  "Буксир Аккумуляторный":[[1,3,"cargo"]],
  "Клипер Колониальный":[[1,3,"cargo"]],
  "Челнок Дальний":[[2,3,"cargo"]],
  "Клипер Грузовой Дальний":[[3,3,"cargo"]],
  "Клипер Торговый":[[3,3,"cargo"]],
  "Баржа Грузовая":[[3,4,"cargo"],[1,3,"cargo"]],
  "Баржа Двухреакторная":[[3,4,"cargo"],[1,3,"cargo"]],
  "Перехватчик":[[2,3,"gun_kinetic"]],
  "Фрегат Боевой":[[2,3,"gun_kinetic"]],
  "Эсминец Ракетный":[[3,3,"gun_missile"]],
  "Рейдер Дальний":[[3,3,"gun_kinetic"]],
  "Крейсер Ударный":[[3,4,"gun_kinetic"]],
  "Штурмовик Охраны":[[2,3,"gun_kinetic"]],
  "Ракетный Сторож":[[2,3,"gun_kinetic"]],
  "Лучевой Рейдер":[[2,3,"gun_kinetic"]],
  "Лучевой Рейдер Скоростной":[[1,4,"gun_kinetic"],[2,3,"gun_kinetic"]],
  "Челнок Шахтёрский":[[2,3,"cargo"]],
  "Клипер Атомный":[[2,3,"cargo"]],
  "Баржа Атомная":[[3,3,"cargo"]],
  "Баржа Карьерная":[[3,4,"cargo"],[1,4,"cargo"]],
  "Баржа Добывающая":[[1,4,"cargo"],[3,4,"miner"]],
  "Буксир Спасательный":[[3,4,"cargo"]],
};
const SHIELD_SWAP_FROM = {};
for (const [name, list] of Object.entries(SHIELD_SWAP)) {
  const L = SHIP_LIBRARY.find(d => d.name === name); if (!L) continue;
  SHIELD_SWAP_FROM[name] = JSON.stringify(L.decks);
  L.decks = L.decks.map(dk => [dk[0], dk[1], dk[2].slice()]);
  for (const [r, c, from] of list) { const dk = L.decks.find(d => d[0] === r && d[1] === c); if (!dk) continue;
    if (from == null) dk[2].push('shield'); else { const j = dk[2].indexOf(from); if (j >= 0) dk[2][j] = 'shield'; } }
}
// Прежние заводские раскладки сборок, у которых раскладка менялась (JSON палуб) — см. loadDesigns.
const PRESET_UPDATES = [
  // ЖО под скачок «1 кпк = 1 сутки» (2027-01-01): прежние раскладки
  { name: "Дальний Крейсер ЖО1 Ген", from: ["[[2,4,[\"gun_kinetic@2\",\"gun_energy@2\"]],[2,5,[\"shield@2\",\"cargo\",\"cargo\"]],[3,3,[\"engine\",\"engine\",\"engine\",\"engine\"]],[2,2,[\"generator@3\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"life_support@3\"]]]"] },
  { name: "Дальний Крейсер ЖО2 Ген", from: ["[[2,4,[\"gun_kinetic@2\",\"gun_energy@2\"]],[2,5,[\"shield@2\",\"cargo\",\"cargo\"]],[3,3,[\"life_support@3\"]],[2,2,[\"generator@3\"]],[1,3,[\"engine\",\"engine\",\"engine\",\"engine\"]],[2,3,[\"life_support\",\"radar\",\"life_support@3\"]]]"] },
  { name: "Дальний Линкор ЖО2 Ген", from: ["[[1,5,[\"shield@2\",\"shield@2\"]],[2,4,[\"gun_kinetic@2\",\"gun_energy@2\"]],[2,5,[\"gun_kinetic@2\",\"gun_energy@2\"]],[3,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,3,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,2,[\"life_support@3\"]],[2,2,[\"generator@3\"]],[1,2,[\"life_support@3\"]],[1,3,[\"engine\",\"engine\",\"engine\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"generator@3\"]]]"] },
  { name: "Дальний Линкор ЖО4 Ген", from: ["[[1,5,[\"shield@2\",\"shield@2\"]],[2,4,[\"gun_kinetic@2\",\"gun_energy@2\"]],[2,5,[\"gun_kinetic@2\",\"gun_energy@2\"]],[3,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,3,[\"life_support@3\"]],[3,4,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,2,[\"life_support@3\"]],[2,2,[\"generator@3\"]],[1,2,[\"life_support@3\"]],[1,3,[\"life_support@3\"]],[1,4,[\"engine\",\"engine\",\"engine\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"generator@3\"]]]"] },
  { name: "Дальний Линкор ЖО2 Реак+Ген", from: ["[[1,5,[\"gun_kinetic@2\",\"gun_energy@2\"]],[2,4,[\"reactor_atomic@3\"]],[2,5,[\"gun_kinetic@2\",\"gun_energy@2\"]],[3,5,[\"reactor_atomic@3\"]],[3,3,[\"engine\",\"engine\",\"engine\",\"cargo\"]],[3,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,2,[\"life_support@3\"]],[2,2,[\"generator@3\"]],[1,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"shield@2\",\"shield@2\"]],[2,3,[\"life_support\",\"radar\",\"life_support@3\"]]]"] },
  { name: "Дальний Дредноут ЖО2 Ген", from: ["[[0,6,[\"gun_kinetic@2\",\"gun_energy@2\"]],[2,4,[\"gun_kinetic@2\",\"gun_energy@2\"]],[4,6,[\"gun_kinetic@2\",\"gun_energy@2\"]],[3,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,4,[\"shield@2\",\"shield@2\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[4,1,[\"engine\",\"cargo\",\"cargo\",\"cargo\"]],[1,0,[\"generator@3\"]],[1,1,[\"generator@3\"]],[2,1,[\"life_support@3\"]],[2,2,[\"life_support@3\"]],[3,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,1,[\"engine\",\"engine\",\"engine\",\"engine\"]],[0,1,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"shield@2\",\"shield@2\"]]]"] },
  { name: "Дальний Дредноут ЖО4 Ген", from: ["[[0,6,[\"gun_kinetic@2\",\"gun_energy@2\"]],[2,4,[\"gun_kinetic@2\",\"gun_energy@2\"]],[4,6,[\"gun_kinetic@2\",\"gun_energy@2\"]],[3,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,4,[\"shield@2\",\"shield@2\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[4,1,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,0,[\"generator@3\"]],[1,1,[\"generator@3\"]],[2,1,[\"life_support@3\"]],[2,2,[\"life_support@3\"]],[3,0,[\"life_support@3\"]],[3,1,[\"life_support@3\"]],[0,1,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,2,[\"engine\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"shield@2\",\"shield@2\"]]]"] },
  { name: "Дальний Дредноут ЖО6 Ген", from: ["[[0,6,[\"gun_kinetic@2\",\"gun_energy@2\"]],[2,4,[\"gun_kinetic@2\",\"gun_energy@2\"]],[4,6,[\"gun_kinetic@2\",\"gun_energy@2\"]],[3,3,[\"engine\",\"cargo\",\"cargo\",\"cargo\"]],[3,4,[\"shield@2\",\"shield@2\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,5,[\"shield@2\",\"shield@2\"]],[3,2,[\"life_support@3\"]],[4,1,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,0,[\"generator@3\"]],[1,1,[\"generator@3\"]],[2,1,[\"life_support@3\"]],[2,2,[\"life_support@3\"]],[3,0,[\"life_support@3\"]],[3,1,[\"life_support@3\"]],[0,1,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[0,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"life_support@3\"]]]"] },
  { name: "Дальний Дредноут ЖО4 Реак+Ген", from: ["[[0,6,[\"gun_kinetic@2\",\"gun_energy@2\"]],[2,4,[\"reactor_atomic@3\"]],[4,6,[\"gun_kinetic@2\",\"gun_energy@2\"]],[3,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,4,[\"shield@2\",\"shield@2\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,5,[\"shield@2\",\"shield@2\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[4,1,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,0,[\"generator@3\"]],[1,1,[\"life_support@3\"]],[2,1,[\"life_support@3\"]],[2,2,[\"reactor_atomic@3\"]],[3,0,[\"life_support@3\"]],[3,1,[\"gun_kinetic@2\",\"gun_energy@2\"]],[0,1,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,2,[\"engine\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"life_support@3\"]]]"] },
  { name: "Ковчег", from: ["[[2,1,[\"cargo\",\"cargo\",\"cargo\",\"shield\"]],[2,2,[\"reactor_atomic@3\"]],[1,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,1,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,1,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[1,2,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,2,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[1,3,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,3,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[1,4,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,4,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[1,5,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,5,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[0,2,[\"life_support@3\"]],[4,2,[\"life_support@3\"]],[0,4,[\"life_support@3\"]],[4,4,[\"life_support@3\"]],[2,4,[\"reactor_atomic@3\"]],[2,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,6,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[2,3,[\"life_support\",\"radar\",\"life_support@2\",\"cargo\",\"cargo\"]]]"] },
  { name: "Лайнер Переселенцев", from: ["[[2,2,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,5,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,5,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,4,[\"reactor_atomic@3\"]],[3,3,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[4,4,[\"life_support@3\"]],[1,2,[\"life_support@3\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[1,3,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"life_support@2\",\"life_support@2\"]],[2,3,[\"life_support\",\"radar\",\"life_support@2\",\"shield\",\"cargo\"]]]"] },
  { name: "Баржа Поселенческая", from: ["[[2,2,[\"engine\",\"engine\",\"generator\",\"generator\"]],[3,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,4,[\"life_support\",\"life_support\",\"life_support\",\"life_support\"]],[1,4,[\"miner\",\"miner\",\"life_support\",\"life_support\"]],[2,3,[\"life_support\",\"life_support\",\"life_support\",\"life_support\",\"radar\",\"colonist\"]]]"] },
  { name: "Баржа Торговая", from: ["[[2,2,[\"reactor_atomic@3\"]],[3,3,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"miner\",\"miner\",\"life_support@2\"]],[2,3,[\"life_support@2\",\"life_support@2\",\"radar\",\"colonist\"]]]"] },
  { name: "Баржа Вольная", from: ["[[2,2,[\"reactor_atomic@3\"]],[3,3,[\"engine\",\"engine\",\"miner\",\"miner\"]],[1,3,[\"engine\",\"engine\",\"miner\",\"miner\"]],[3,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"life_support\",\"life_support\",\"life_support\",\"life_support\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"shield\",\"colonist\",\"gun_kinetic\"]]]"] },
  ...Object.entries(SHIELD_SWAP_FROM).map(([name, from]) => ({ name, from: [from] })),
  { name: 'Баржа Вольная', from: [JSON.stringify([[2,2,['reactor_atomic@3']],[3,3,['engine','engine','miner','miner']],[1,3,['engine','engine','miner','miner']],[3,4,CG],[1,4,['cargo','cargo','cargo','life_support']],[2,3,['life_support','radar','life_support','shield','colonist','gun_kinetic']]])] },   // до 2026-12-29: 7 трюмов, ЖО 3
  { name: 'Баржа Вольная', from: [JSON.stringify([[2,2,['reactor_atomic@3']],[3,3,EN],[3,4,CG],[1,3,CG],[1,4,['miner','miner','miner','miner']],[2,3,['life_support','radar','life_support','life_support','colonist','gun_kinetic']]])] },   // до 2026-12-26: без щита
  { name: "Лайнер Грузовой", from: ["[[2,2,[\"reactor_atomic@3\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"cargo\",\"cargo\"]]]", "[[2,2,[\"reactor_atomic@3\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,5,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[3,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,4,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,2,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"cargo\",\"cargo\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Лайнер Скоростной", from: ["[[2,2,[\"reactor_atomic@3\"]],[3,3,[\"reactor_atomic@3\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"cargo\",\"cargo\"]]]", "[[2,2,[\"reactor_atomic@3\"]],[3,3,[\"reactor_atomic@3\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,5,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[3,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,4,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[1,3,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"cargo\",\"cargo\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Танкер Грузовой", from: ["[[2,1,[\"reactor_atomic@3\"]],[2,2,[\"reactor_atomic@3\"]],[1,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,1,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,1,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,6,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"cargo\",\"cargo\"]]]", "[[2,1,[\"reactor_atomic@3\"]],[2,2,[\"reactor_atomic@3\"]],[1,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,1,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,1,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,2,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[1,3,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[3,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,6,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"cargo\",\"cargo\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Линкор", from: ["[[2,2,[\"reactor_atomic@3\"]],[3,3,[\"reactor_atomic@3\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,5,[\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\"]],[3,5,[\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\"]],[3,4,[\"gun_missile\",\"gun_missile\",\"gun_missile\",\"gun_missile\"]],[4,4,[\"armor\",\"armor\",\"armor\",\"armor\"]],[0,4,[\"gun_missile\",\"gun_missile\",\"gun_missile\",\"gun_missile\"]],[1,3,[\"armor\",\"armor\",\"shield\",\"shield\"]],[1,4,[\"gun_energy\",\"gun_energy\",\"gun_energy\",\"gun_energy\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"battery\",\"battery\"]]]", "[[2,2,[\"reactor_atomic@3\"]],[3,3,[\"reactor_atomic@3\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,5,[\"shield\",\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\"]],[3,5,[\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\"]],[3,4,[\"gun_missile\",\"gun_missile\",\"gun_missile\",\"gun_missile\"]],[4,4,[\"armor\",\"armor\",\"armor\",\"armor\"]],[0,4,[\"gun_missile\",\"gun_missile\",\"gun_missile\",\"gun_missile\"]],[1,3,[\"armor\",\"armor\",\"shield\",\"shield\"]],[1,4,[\"gun_energy\",\"gun_energy\",\"gun_energy\",\"gun_energy\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"battery\",\"battery\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Дредноут", from: ["[[2,1,[\"reactor_atomic@3\"]],[2,2,[\"reactor_atomic@3\"]],[0,1,[\"reactor_atomic@3\"]],[4,1,[\"reactor_atomic@3\"]],[1,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,1,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,1,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,2,[\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\"]],[3,2,[\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\"]],[1,3,[\"gun_missile\",\"gun_missile\",\"gun_missile\",\"gun_missile\"]],[3,3,[\"gun_missile\",\"gun_missile\",\"gun_missile\",\"gun_missile\"]],[1,4,[\"gun_energy\",\"gun_energy\",\"gun_energy\",\"gun_energy\"]],[3,4,[\"gun_energy\",\"gun_energy\",\"gun_energy\",\"gun_energy\"]],[2,4,[\"armor\",\"armor\",\"armor\",\"armor\"]],[0,4,[\"armor\",\"armor\",\"shield\",\"shield\"]],[4,4,[\"armor\",\"armor\",\"shield\",\"shield\"]],[0,5,[\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\"]],[4,5,[\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\",\"gun_kinetic\"]],[0,6,[\"gun_missile\",\"gun_missile\",\"gun_missile\",\"gun_missile\"]],[4,6,[\"gun_missile\",\"gun_missile\",\"gun_missile\",\"gun_missile\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"battery\",\"battery\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Лайнер Добывающий", from: ["[[2,2,[\"reactor_atomic@3\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,5,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,5,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,4,[\"miner\",\"miner\",\"miner\",\"miner\"]],[4,4,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"cargo\",\"cargo\"]]]", "[[2,2,[\"reactor_atomic@3\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,5,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,5,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,4,[\"miner\",\"miner\",\"miner\",\"miner\"]],[4,4,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,3,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[1,2,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"cargo\",\"cargo\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Танкер Добывающий", from: ["[[2,1,[\"reactor_atomic@3\"]],[2,2,[\"reactor_atomic@3\"]],[1,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,1,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,1,[\"miner\",\"miner\",\"miner\",\"miner\"]],[1,2,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,2,[\"miner\",\"miner\",\"miner\",\"miner\"]],[1,3,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,3,[\"miner\",\"miner\",\"miner\",\"miner\"]],[1,4,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,4,[\"miner\",\"miner\",\"miner\",\"miner\"]],[1,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,6,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"cargo\",\"cargo\"]]]", "[[2,1,[\"reactor_atomic@3\"]],[2,2,[\"reactor_atomic@3\"]],[1,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,1,[\"shield\",\"miner\",\"miner\",\"miner\"]],[3,1,[\"miner\",\"miner\",\"miner\",\"miner\"]],[1,2,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,2,[\"miner\",\"miner\",\"miner\",\"miner\"]],[1,3,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,3,[\"miner\",\"miner\",\"miner\",\"miner\"]],[1,4,[\"miner\",\"miner\",\"miner\",\"miner\"]],[3,4,[\"miner\",\"miner\",\"miner\",\"miner\"]],[1,5,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[3,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,6,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,2,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[2,3,[\"life_support\",\"radar\",\"life_support\",\"life_support\",\"cargo\",\"cargo\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Лайнер Переселенцев", from: ["[[2,2,[\"reactor_atomic@3\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,5,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,5,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,4,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,3,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[4,4,[\"life_support@3\"]],[1,2,[\"life_support@3\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"life_support@2\",\"life_support@2\"]],[2,3,[\"life_support\",\"radar\",\"life_support@2\",\"cargo\",\"cargo\"]]]", "[[2,2,[\"reactor_atomic@3\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,5,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,5,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,4,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,3,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[4,4,[\"life_support@3\"]],[1,2,[\"life_support@3\"]],[0,4,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[1,3,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"life_support@2\",\"life_support@2\"]],[2,3,[\"life_support\",\"radar\",\"life_support@2\",\"shield\",\"cargo\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Ковчег", from: ["[[2,1,[\"reactor_atomic@3\"]],[2,2,[\"reactor_atomic@3\"]],[1,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,1,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,1,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[1,2,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,2,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[1,3,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,3,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[1,4,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,4,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[1,5,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,5,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[0,2,[\"life_support@3\"]],[4,2,[\"life_support@3\"]],[0,4,[\"life_support@3\"]],[4,4,[\"life_support@3\"]],[2,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,6,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[2,3,[\"life_support\",\"radar\",\"life_support@2\",\"cargo\",\"cargo\"]]]", "[[2,1,[\"reactor_atomic@3\"]],[2,2,[\"reactor_atomic@3\"]],[1,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[3,0,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,1,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,1,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[1,2,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,2,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[1,3,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,3,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[1,4,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,4,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[1,5,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[3,5,[\"colonist\",\"colonist\",\"colonist\",\"colonist\"]],[0,2,[\"life_support@3\"]],[4,2,[\"life_support@3\"]],[0,4,[\"life_support@3\"]],[4,4,[\"life_support@3\"]],[2,4,[\"shield\",\"cargo\",\"cargo\",\"cargo\"]],[2,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,6,[\"gun_kinetic\",\"gun_kinetic\",\"gun_missile\",\"gun_missile\"]],[2,3,[\"life_support\",\"radar\",\"life_support@2\",\"cargo\",\"cargo\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Опыт Экспедиционный Крейсер КР сим Р3", from: ["[[2,4,[\"gun_missile@2\",\"gun_kinetic@2\"]],[2,5,[\"shield@2\",\"shield@2\"]],[3,3,[\"engine\",\"engine\",\"engine\",\"engine\"]],[2,2,[\"reactor_atomic@3\"]],[1,3,[\"gun_missile@2\",\"gun_kinetic@2\"]],[2,3,[\"life_support@2\",\"radar\",\"gun_missile@2\",\"armor\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Тип Охрана Крейсер К Сред Реактор нос", from: ["[[2,4,[\"gun_kinetic@2\",\"gun_kinetic@2\"]],[2,5,[\"gun_kinetic@2\",\"gun_kinetic@2\"]],[3,3,[\"engine\",\"engine\",\"engine\",\"engine\"]],[2,2,[\"reactor_atomic@3\"]],[1,3,[\"gun_kinetic@2\",\"engine\",\"battery\"]],[2,3,[\"life_support\",\"radar\",\"shield@2\",\"generator\",\"generator\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Тип Крейсер К Сред Реактор нос", from: ["[[2,4,[\"gun_kinetic@2\",\"gun_kinetic@2\"]],[2,5,[\"gun_kinetic@2\",\"gun_kinetic@2\"]],[3,3,[\"generator\",\"engine\",\"engine\",\"engine\"]],[2,2,[\"reactor_atomic@3\"]],[1,3,[\"gun_kinetic@2\",\"engine\",\"engine\"]],[2,3,[\"life_support\",\"life_support\",\"radar\",\"shield@2\",\"generator\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Тип Экспедиционный Крейсер К Сред Реактор нос", from: ["[[2,4,[\"gun_kinetic@2\",\"gun_kinetic@2\"]],[2,5,[\"gun_kinetic@2\",\"gun_kinetic@2\"]],[3,3,[\"generator\",\"engine\",\"engine\",\"engine\"]],[2,2,[\"reactor_atomic@3\"]],[1,3,[\"gun_kinetic@2\",\"engine\",\"engine\"]],[2,3,[\"life_support@2\",\"radar\",\"shield@2\",\"generator\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Дальний Линкор ЖО2 Реак+Ген", from: ["[[1,5,[\"reactor_atomic@3\"]],[2,4,[\"gun_kinetic@2\",\"gun_energy@2\"]],[2,5,[\"gun_kinetic@2\",\"gun_energy@2\"]],[3,5,[\"reactor_atomic@3\"]],[3,3,[\"engine\",\"engine\",\"engine\",\"cargo\"]],[3,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,2,[\"life_support@3\"]],[2,2,[\"generator@3\"]],[1,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"shield@2\",\"shield@2\"]],[2,3,[\"life_support\",\"radar\",\"life_support@3\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
  { name: "Дальний Дредноут ЖО4 Реак+Ген", from: ["[[0,6,[\"gun_kinetic@2\",\"gun_energy@2\"]],[2,4,[\"gun_kinetic@2\",\"gun_energy@2\"]],[4,6,[\"gun_kinetic@2\",\"gun_energy@2\"]],[3,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[3,4,[\"shield@2\",\"shield@2\"]],[4,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[4,5,[\"shield@2\",\"shield@2\"]],[3,2,[\"engine\",\"engine\",\"engine\",\"engine\"]],[4,1,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,0,[\"generator@3\"]],[1,1,[\"life_support@3\"]],[2,1,[\"life_support@3\"]],[2,2,[\"life_support@3\"]],[3,0,[\"reactor_atomic@3\"]],[3,1,[\"reactor_atomic@3\"]],[0,1,[\"engine\",\"engine\",\"engine\",\"engine\"]],[1,2,[\"engine\",\"cargo\",\"cargo\",\"cargo\"]],[0,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[0,5,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,3,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[1,4,[\"cargo\",\"cargo\",\"cargo\",\"cargo\"]],[2,3,[\"life_support\",\"radar\",\"life_support@3\"]]]"] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)
];
const SHIPS_KEY = 'ouro.v3.ships';
function loadDesigns() {
  try {
    const s = JSON.parse(Core.store.get(SHIPS_KEY));
    if (Array.isArray(s) && s.length) {
      for (let i = s.length - 1; i >= 0; i--) if (s[i].name === BASE_DESIGN) s.splice(i, 1);   // станция — не корабль игрока
      for (const d of s) for (const deck of d.decks || []) {
        if (Array.isArray(deck[2])) deck[2] = deck[2].map(migrateModule).filter(Boolean);
        if (Array.isArray(deck.modules)) deck.modules = deck.modules.map(migrateModule).filter(Boolean);
      }
      // Стартовый корабль — единственный укомплектованный; если его в сохранённом списке нет
      // (сохранялись до смены перечня), ДОБАВЛЯЕМ, не трогая остальное: иначе игроку не на чем
      // лететь. Правки пользователя при этом остаются его правками.
      // Так же — корабли под цели (ROLE_DESIGNS): их заказывает колония, без них автоматике нечего строить.
      // Готовые сборки по назначению (2026-12-13) дописываются ОДИН РАЗ: удалённую игроком не возвращаем (список
      // предложенных — ouro.v3.ships.seeded). Имя занято своим кораблём игрока — не трогаем его.
      const seeded = Core.store.json(SHIPS_KEY + '.seeded', []);
      let added = 0;
      for (const nm of PRESET_DESIGNS()) if (!seeded.includes(nm)) {
        if (!s.some(d => d.name === nm)) { s.push(JSON.parse(JSON.stringify(SHIP_LIBRARY.find(d => d.name === nm)))); added++; }
        seeded.push(nm);
      }
      // дописанное — сразу в сохранённый список (2026-12-28): прежде помечалось «предложено», но список не записывался, пока игрок что-нибудь не изменит
      // в конструкторе, — со следующей загрузкой дописанные сборки пропадали насовсем (пометка не давала дописать их снова)
      { if (added) Core.store.setJson(SHIPS_KEY, s); Core.store.setJson(SHIPS_KEY + '.seeded', seeded); }
      // ОБНОВЛЁННЫЕ ЗАВОДСКИЕ СБОРКИ: копия игрока, совпадающая с ПРЕЖНЕЙ заводской раскладкой до модуля (игрок её не правил), заменяется
      // новой; изменённую игроком — не трогаем (его ввод — источник истины).
      // все записи сборки, а не первая: у одной сборки бывает несколько прежних раскладок разных лет (прежде вторая запись не срабатывала никогда)
      for (const d of s) { const ups = PRESET_UPDATES.filter(u => u.name === d.name), L = ups.length && SHIP_LIBRARY.find(x => x.name === d.name);
        if (L && ups.some(u => u.from.includes(JSON.stringify(d.decks)))) d.decks = JSON.parse(JSON.stringify(L.decks)); }
      // Тип и задача у заводских кораблей — из библиотеки (у сохранённых до 2026-12-13 их нет); оснастку не трогаем.
      for (const d of s) { const L = SHIP_LIBRARY.find(x => x.name === d.name); if (L && L.kind && !d.kind) { d.kind = L.kind; d.task = L.task; } }
      for (const nm of [START_DESIGN, SUPPLY_DESIGN].concat(FREE_BIG, ROLE_DESIGNS)) if (!s.some(d => d.name === nm)) {
        const st = SHIP_LIBRARY.find(d => d.name === nm);
        if (st) s.push(JSON.parse(JSON.stringify(st)));
      }
      // Второй двигатель стартового фрегата (2026-12-06): сохранённую сборку обновляем, ТОЛЬКО если
      // она в точности прежняя заводская (двигатель и два генератора на кормовой палубе) — значит,
      // игрок её не правил. Иначе это его сборка, и она остаётся как есть.
      const sd = s.find(d => d.name === 'Фрегат Стартовый'), lib = SHIP_LIBRARY.find(d => d.name === 'Фрегат Стартовый');
      if (sd && lib && sd.decks && sd.decks[0] && JSON.stringify(sd.decks[0][2]) === '["engine","generator","generator"]'
        && JSON.stringify(sd.decks[1]) === JSON.stringify(lib.decks[1])) sd.decks[0][2] = lib.decks[0][2].slice();
      return s;
    }
  } catch (_) { /* нет или испорчено */ }
  return JSON.parse(JSON.stringify(SHIP_LIBRARY));
}
function saveDesigns(list) { Core.store.setJson(SHIPS_KEY, list); }
// УДАЛЁННЫЕ СБОРКИ (2027-01-01): из списков пропали, но построенный по ним корабль остаётся собой. Прежде findDesign подставлял ему START_DESIGN — без реактора, а без
// энергии экипаж гибнет сразу. Чертёж хранится отдельно, его видит только findDesign.
const GONE_KEY = SHIPS_KEY + '.gone';
function dropDesigns(ds) {
  const names = ds.map(d => d.name), G = Core.store.json(GONE_KEY, []).filter(d => !names.includes(d.name));
  Core.store.setJson(GONE_KEY, G.concat(JSON.parse(JSON.stringify(ds))));
}
let goneCache = { raw: undefined, by: null };
function goneDesign(name) {
  const raw = Core.store.get(GONE_KEY); if (!raw) return null;
  if (goneCache.raw !== raw) { const by = new Map(); for (const d of Core.store.json(GONE_KEY, [])) { by.set(d.name, d); placedKeep.set(d, null); } goneCache = { raw, by }; }
  return goneCache.by.get(name) || null;
}
// Стартовый корабль игрока — самый быстрый из стартового флота v2 (4 малых дизайна), пока игрок
// не выбрал другой в конструкторе.
const START_DESIGN = 'Баржа Стартовая';   // до 2026-12-07 — «Фрегат Стартовый» (остался в библиотеке)
const SUPPLY_DESIGN = 'Шаттл Снабжения';
const PLAYER_START_DESIGN = 'Баржа Вольная';
// ЛЕСТНИЦА АВТОБОТА — ПО ПАЛУБЕ (слово пользователя 2027-01-02: «автоботы должны постепенно улучшать свои корабли, если есть деньги»): между
// тремя сборками (FREE_BIG) — промежуточные: следующая получает ОДНУ палубу старшей сборки (новую или с её оснасткой), ДЕШЁВЫЕ ПЕРВЫМИ (цена
// модулей — partPrice; палуба дешевле прежней идёт вместе со следующей) — реактор 3 ур. (≈ 1,2 млн) последним, иначе первая ступень стоила бы полкорабля.
// Имена — «Баржа Роботов · 2»… (выводятся из библиотеки без случайности: в сети и в прогоне одинаковы). Смена ступени — доплата за разницу (npc.js grow).
const FREE_BIG = ['Баржа Роботов', 'Крейсер Роботов', 'Линкор Роботов'];
const FREE_LADDER = (() => {
  const out = [FREE_BIG[0]], key = dk => dk[0] + ':' + dk[1];
  for (let i = 0; i + 1 < FREE_BIG.length; i++) {
    const A = SHIP_LIBRARY.find(d => d.name === FREE_BIG[i]), B = SHIP_LIBRARY.find(d => d.name === FREE_BIG[i + 1]); if (!A || !B) continue;
    let cur = JSON.parse(JSON.stringify(A.decks)), n = 1;
    const mp = L => (L || []).reduce((a, m) => { const [k, t] = String(m).split('@'); return a + partPrice(k, +t || 1); }, 0);
    const delta = dk => { const c = cur.find(x => key(x) === key(dk)); return mp(dk[2]) - (c ? mp(c[2]) : 0); };
    const todo = B.decks.filter(dk => { const c = cur.find(x => key(x) === key(dk)); return !c || JSON.stringify(c[2]) !== JSON.stringify(dk[2]); })
      .map(dk => ({ dk, d: delta(dk) })).sort((x, y) => x.d - y.d);
    for (let j = 0; j + 1 < todo.length; j++) {
      const dk = JSON.parse(JSON.stringify(todo[j].dk)), at = cur.findIndex(x => key(x) === key(dk)); if (at >= 0) cur[at] = dk; else cur.push(dk);
      if (!(todo[j].d > 0)) continue;                                              // подешевле — вместе со следующей
      const name = FREE_BIG[i] + ' · ' + (++n);
      if (!SHIP_LIBRARY.some(d => d.name === name)) SHIP_LIBRARY.push({ name, task: 'вольный корабль роботов: ступень от «' + FREE_BIG[i] + '» к «' + FREE_BIG[i + 1] + '»', decks: JSON.parse(JSON.stringify(cur)) });
      out.push(name);
    }
    out.push(FREE_BIG[i + 1]);
  }
  return out;
})();
const FREE_DESIGN = 'Баржа Роботов', BASE_DESIGN = 'Станция Пиратская';   // вольный корабль (автобот), его замены по силе, станция автоботов в бою
// ПИРАТСКАЯ СТАНЦИЯ — 60 ПАЛУБ (слова пользователя 2026-12-31: «два производства 3 уровня, две фермы 3 уровня, ускоритель, колониальные модули, заселённые роботами,
// реактор, который всё это тянет, трюмы, чтоб хранить 100 000 материала, мощный радар 3 уровня и РЭБ-системы, оружейные модули всех типов во все стороны с перевесом
// в сторону ангаров и ракет, заполни всё пространство станции»; «космодром там тоже нужен»). BASE_MAP — диск 8 × 8 без углов, столбец — к «носу», строка — поперёк.
// Обод (24 палубы): в каждом из шести секторов ангар H, ракеты M, кинетика с лучами G, щит S. Внутри: A — ускоритель (10 палуб), P / p — производства, F / f — фермы,
// Y — космодром (по 2), T — трюм (10 × 10 000), R — реакторы 3 ур., K — роботы и РЭБ 1 ур., E — РЭБ 3 ур., Ц — цитадель. Раскладка и уровни орудий — ДОПУЩЕНИЕ.
// Палубы построек несут постройку четвёртым полем { kind, lvl, id }: модулей корабля на них нет, прочность — как у палубы трюма уровня постройки (ДОПУЩЕНИЕ, bldDur).
const BASE_MAP = ['AAAAAY', 'AAAAAY', 'PPRЦFF', 'ppRRff', 'TTKETT', 'TTTTTT'];
const BASE_BLD = { A: ['accel', 3, 'a'], P: ['prod', 3, 'p1'], p: ['prod', 3, 'p2'], F: ['farm', 3, 'f1'], f: ['farm', 3, 'f2'], Y: ['port', 3, 'y'] };
let _baseD = null;
function baseDesign() {
  if (_baseD) return _baseD;
  const b = STATION_GRID.base, n = STATION_GRID.n, T1 = ['cargo', 'cargo', 'cargo', 'cargo'], decks = [], ring = [0, 0, 0, 0, 0, 0];
  const IN = { T: T1, R: ['reactor_atomic@3'], K: ['colonist', 'colonist', 'ecm', 'ecm'], E: ['ecm@3'], 'Ц': ['radar@3', 'ecm@2'] };
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const er = r === 0 || r === n - 1, ec = c === 0 || c === n - 1; if (er && ec) continue;
    if (!er && !ec) { const x = BASE_MAP[r - 1][c - 1], B = BASE_BLD[x]; decks.push(B ? [b + r, b + c, [], { kind: B[0], lvl: B[1], id: B[2] }] : [b + r, b + c, IN[x].slice()]); continue; }
    const s = deckSector(b + r, b + c), k = ring[s]++;                                                     // обод: четыре палубы каждого сектора
    const M = [['hangar@' + (1 + s % 3)], s % 2 ? ['gun_missile@3'] : ['gun_missile@2', 'gun_missile@2'], ['gun_kinetic@2', 'gun_energy@2'], ['shield@3']];
    decks.push([b + r, b + c, M[k]]);
  }
  return (_baseD = { name: BASE_DESIGN, station: true, task: 'пиратская станция автоботов', decks });
}
const bldMods = B => B ? new Array(B.lvl === 1 ? DECK_SLOTS : B.lvl === 2 ? 2 : 1).fill('cargo@' + B.lvl) : [];
const bldDur = B => B ? partDurability('cargo', B.lvl) * bldMods(B).length : 0;
const TRADER_DESIGN = 'Баржа Торговая';    // с 2026-12-13 (слово пользователя: «торговцам нужен корабль помощнее — баржа»); прежде «Клипер Торговый»
const RESCUE_DESIGN = 'Буксир Аккумуляторный';   // спасатель торговца и станции (всё 1 ур.; до 2026-12-18 — «Буксир Спасательный», 3 ур.)
const TRADER_DESIGN2 = 'Клипер Дальний';   // второй корабль торговца — близкие полёты (там же)   // корабль торговца NPC (ТЗ §8.38, План «Торговцы NPC»)   // старт игрока торговцем у колонии NPC (План «Старт торговцем», этап 1); NPC — START_DESIGN   // второй корабль стартовой колонии — подвоз внутри системы
// Корабли под цели (2026-12-08): дизайн по роли. Гражданские — шахтёрский, колониальный, снабжения и
// стартовые без роли; военные — охрана и оборона; дальний — разведка через несколько звёзд.
const ROLE_DESIGN = { guard: 'Клипер Охраны', defense: 'Эсминец Обороны', explorer: 'Клипер Дальний',
  scout: 'Клипер Дозорный', miner: 'Баржа Шахтёрская', colonial: 'Баржа Поселенческая', rescue: 'Буксир Ремонтный', hauler: 'Клипер Грузовой' };
const SCOUT_DESIGN3 = 'Эсминец Дозорный';   // дозор с радаром 3 ур. — когда компоненты 3 ур. есть на складе
// РАЗНЫЕ ВОЕННЫЕ КОРАБЛИ КОЛОНИЙ (слова пользователя 2027-01-01: «колонии должны строить разные корабли, а не одного типа»; «для рейдов использовать
// экспедиционные силы»; «есть разделение на корабли охраны и экспедиционные, которые позволяют себе далёкие перелёты»): на роль — набор сборок библиотеки,
// колония берёт ту, которой у неё меньше (Colony.poolPick), из тех, на что хватает компонентов 2–3 уровня сверх брони. guard/defense — охрана системы
// (ЖО 1 ур.), expedition — экспедиционные (ЖО 2 ур. и больше, прыжок 0,22…1,9 кпк; первыми в наборе — на компонентах 1 ур.). Состав наборов — ДОПУЩЕНИЕ.
const ROLE_POOL = {
  guard: ['Клипер Охраны', 'Штурмовик Охраны', 'Тип Охрана Фрегат К Тяж Ген нос', 'Тип Охрана Фрегат КЛ Тяж ГенАкк нос', 'Истребитель Юркий', 'Тип Охрана Фрегат Л Тяж Ген нос'],
  defense: ['Эсминец Обороны', 'Эсминец Ракетный', 'Тип Охрана Эсминец К Тяж Ген нос'],
  expedition: ['Тип Фрегат К Тяж Ген нос', 'Тип Фрегат КЛ Тяж ГенАкк нос', 'Тип Фрегат Л Тяж Ген нос', 'Тип Корвет К Тяж Ген нос',
    'Тип Экспедиционный Фрегат К Тяж Ген нос', 'Тип Экспедиционный Эсминец К Сред Ген нос', 'Тип Экспедиционный Крейсер К Сред Ген нос',
    'Дальний Крейсер ЖО1 Ген', 'Дальний Крейсер ЖО2 Ген', 'Дальний Линкор ЖО2 Ген'],
};
const ROLE_DESIGNS = Object.values(ROLE_DESIGN).concat(SCOUT_DESIGN3);
// Типы кораблей по назначению (группы библиотеки конструктора, решение пользователя 2026-12-13).
const SHIP_KINDS = [['transport', 'Транспортные'], ['mining', 'Добывающие'], ['military', 'Военные'], ['colonial', 'Колониальные (колонисты и армии)']];
// В КОНСТРУКТОР — ВСЕ СБОРКИ (слово пользователя 2026-12-28: «добавляй все сборки в конструктор»): готовые (preset), типовые и лучевые лучшие (typ / beam,
// tools/battle-types.js), дальние (far, tools/far-ships.js) и оставшиеся опытные («Опыт …») дописываются в библиотеку игрока один раз (ouro.v3.ships.seeded).
const PRESET_DESIGNS = () => SHIP_LIBRARY.filter(d => d.preset || d.typ || d.beam || d.far || /^Опыт /.test(d.name)).map(d => d.name);
const ROLE_NAME = { guard: 'охрана', scout: 'дозор', defense: 'оборона', explorer: 'дальний полёт', miner: 'добыча и логистика',
  colonial: 'колониальный', sys: 'снабжение системы', hauler: 'грузовой', rescue: 'спасение' };
// грузовые — по имени: в сохранённых библиотеках у этих сборок роли нет, и корабль без роли не получал ни одного рейса (2026-12-25)
const HAULERS = ['Клипер Грузовой', 'Клипер Грузовой Дальний'];   // своя система — на топливе; чужая звезда — с реактором
const shipRole = ship => ship.role || (findDesign(ship.design) || {}).role || (HAULERS.includes(ship.design) ? 'hauler' : null);   // роль корабля — с верфи (ship.role), иначе — у сборки
const militaryRole = r => r === 'guard' || r === 'defense' || r === 'scout' || r === 'expedition';
const guardRole = r => r === 'guard' || r === 'defense' || r === 'scout';   // охрана системы (не экспедиционные)
const militaryDesign = name => { const d = findDesign(name) || {}; return d.name === name && (d.kind === 'military' || militaryRole(d.role)); };   // военная сборка — по типу или роли (счёт выпуска, World.countYard)
// Корабль только для своей системы (роль сборки 'sys'): в межзвёздные задания не идёт.
const sysOnlyShip = ship => ['sys', 'sysB'].includes((findDesign(ship.design) || {}).role);   // sysB — аккумуляторный, только своя система
// КЭШ ПО СОХРАНЁННОЙ СТРОКЕ (2026-12-09): findDesign зовётся на каждый расчёт корабля (Ship.stats — каждый
// такт каждого корабля), а loadDesigns разбирает и чинит весь список заново. С флотами колоний NPC это
// съедало 80 % времени такта. Список перечитывается, как только меняется сохранённая строка (конструктор
// сохранил правку); вызывающие findDesign дизайн только читают.
let designCache = { raw: undefined, list: null };
function findDesign(name) {
  if (name === BASE_DESIGN) return baseDesign();   // станция — не корабль: в библиотеке и конструкторе её нет
  const raw = Core.store.get(SHIPS_KEY);
  if (designCache.raw !== raw || !designCache.list) designCache = { raw, list: loadDesigns() };
  // по имени — указателем, а не перебором двух сотен сборок (ускорение прогона 2026-12-31); при одинаковых именах — первая, как у перебора
  const L = designCache.list; let by = designCache.by;
  if (!by) { by = designCache.by = new Map(); for (const d of L) { if (!by.has(d.name)) by.set(d.name, d); placedKeep.set(d, null); } }
  // ступени автобота (FREE_LADDER) в библиотеку игрока не дописываются — берутся из заводской (иначе корабль робота становился «Баржей Стартовой»)
  return by.get(name) || goneDesign(name) || (FREE_LADDER.includes(name) && SHIP_LIBRARY.find(d => d.name === name)) || by.get(START_DESIGN) || L[0];
}

// СВОЯ СБОРКА У КАЖДОГО КОРАБЛЯ (ТЗ §7.0, План §0д, решение пользователя 2026-12-09: меню корабля
// правит сборку КОНКРЕТНОГО корабля, а не дизайн). `ship.mods` — его собственное оборудование по
// палубам, ключ «r,c»; дизайн при этом остаётся ЧЕРТЕЖОМ: по нему строят новые корабли, и правка
// одного корабля соседей не трогает.
//
// ФОРМА БЕРЁТСЯ У ДИЗАЙНА И НЕ МЕНЯЕТСЯ (стандарт формы, CLAUDE.md): `ship.mods` задаёт только то,
// ЧТО стоит на уже существующих палубах. Палубы, которой у дизайна нет, в сборке не появится.
//
// Корабль без `mods` (все прежние сохранения, корабли NPC, заказы колоний) идёт по дизайну как
// раньше — поэтому ни миграции, ни новых чисел не нужно.
//
// ВСЕ, КОМУ НУЖНА СБОРКА КОРАБЛЯ, ЗОВУТ shipDesign(ship), а не findDesign(ship.design): иначе
// правка меню корабля не дойдёт до тяги, трюма и расхода. Второго пути к сборке не заводить.
const shipDesignCache = new WeakMap();
function shipDesign(ship) {
  const d = findDesign(ship && ship.design);
  // РАЗРУШЕННАЯ ПАЛУБА НЕ РАБОТАЕТ (слово пользователя 2026-12-25: «уничтожение модулей влияет на поведение корабля»):
  // её модули выпадают из сборки — тяга, трюм, ЖО, энергия считаются без них, пока корабль не отремонтирован (Colony.repairDo).
  const dead = ship && ship.deckDead && ship.deckDead.length ? ship.deckDead : null;
  if (!ship || (!ship.mods && !dead) || !d || !Array.isArray(d.decks)) return d;
  const sig = d.name + '|' + JSON.stringify(ship.mods || null) + '|' + (dead ? dead.join(' ') : '');
  const c = shipDesignCache.get(ship);
  if (c && c.sig === sig && c.src === d) return c.out;
  const decks = d.decks.map(dk => {
    const own = ship.mods && ship.mods[dk[0] + ',' + dk[1]];
    if (dead && dead.includes(dk[0] + ':' + dk[1])) return [dk[0], dk[1], []];
    const o = [dk[0], dk[1], Array.isArray(own) ? own.slice() : (dk[2] || []).slice()]; if (dk[3]) o.push(dk[3]); return o;   // dk[3] — постройка палубы станции
  });
  const out = Object.assign({}, d, { decks });
  shipDesignCache.set(ship, { sig, src: d, out }); placedKeep.set(out, null);
  return out;
}
// ---------- БАК В ШТУКАХ И ЗАРЯД АККУМУЛЯТОРОВ (решение пользователя 2026-12-10) ----------
// «Сжигается штука, избыток энергии идёт в аккумуляторы; генератор имеет небольшой аккумулятор
// в комплекте для сохранения излишков энергии». Корабль хранит:
//   ship.tank   — штук энергоносителя в баке (вид — shipFuelKey), предел — st.fuelUnits (100);
//   ship.charge — энергии в аккумуляторах, предел — st.store (ёмкость всех модулей, PART_CAP_VALUE).
// Нужна энергия — она берётся из заряда; кончился — генератор сжигает ЦЕЛУЮ штуку из бака, её
// энергия ложится в заряд, а следующая штука ждёт, пока заряд не израсходуют.
// Доля «топлива» 0…1 для экранов и расчётов полёта — это энергия бака и заряда к полному запасу
// (бак полон и аккумуляторы заряжены). Её отдают shipFuel / setShipFuel, а World.fuel — через них.
// Прежнее поле ship.fuel (доля) переводится при первом обращении: штуки по доле, заряд полный
// только у полного бака.
function shipFuelKey(ship) { return ship.fuelKey && FUEL[ship.fuelKey] ? ship.fuelKey : designFuel(shipDesign(ship)); }
// Бак корабля: null — бака нет (двигатели целиком кормит реактор). units — сколько ШТУК стоит полная
// доля (бак + заряд в пересчёте на штуки): им пользуются расчёты «доля × штуки».
function shipTank(ship) {
  const d = shipDesign(ship); if (!d) return null;
  const st = shipStats(d, shipFuelKey(ship));
  if (!(st.burnPerCycle > 0 && (st.fuelUnits > 0 || st.store > 0))) return null;   // аккумуляторный: бак 0, только заряд
  const Y = FUEL[st.fuelKey].yield, store = st.store || 0;
  const T = { key: st.fuelKey, cap: st.fuelUnits, Y, store, full: st.fuelUnits * Y + store };
  T.units = T.full / Y;
  if (typeof ship.tank !== 'number') {
    const f = typeof ship.fuel === 'number' ? Math.max(0, Math.min(1, ship.fuel)) : 1;
    ship.tank = f >= 1 - 1e-9 ? T.cap : Math.min(T.cap, Math.round(f * T.full / Y));
    ship.charge = f >= 1 - 1e-9 ? store : 0;
    delete ship.fuel;
  }
  if (typeof ship.charge !== 'number') ship.charge = 0;
  if (ship.charge > store) ship.charge = store;
  return T;
}
// Энергии в баке и заряде (единицы энергии).
function shipEnergy(ship, T) { T = T || shipTank(ship); return T ? ship.tank * T.Y + ship.charge : Infinity; }
// НЕПРИКОСНОВЕННЫЙ ОСТАТОК НА ЖИЗНЕОБЕСПЕЧЕНИЕ (слово пользователя 2026-12-28: «проверь, что орудия, двигатели и щиты не могут потратить энергию в ноль —
// всегда остаётся чуть, чтоб они не могли убить корабль»; «90 суток — это заблокирует огромное число энергии, зачем, если есть ежесекундный приток»): дно —
// пассивное потребление корабля (ЖО, радар) × LIFE_KEEP_S = 1 игровая секунда (единицы энергии). Двигатели, телепорт (и в бою — лучи и щиты) не опускают запас
// ниже дна, поэтому сами корабль не убивают; ЖО кормит выработка генератора или реактора, а без источников корабль гибнет, когда ЖО доест и дно.
const LIFE_KEEP_S = 1;
function lifeKeep(ship) { const d = shipDesign(ship), st = d && shipStats(d); return st ? (st.energyPassive || 0) * LIFE_KEEP_S : 0; }
// Доля запаса 0…1, которой могут пользоваться двигатели (сверх остатка на ЖО); без бака — 1.
function shipFuel(ship) {
  const T = shipTank(ship); if (!T) return 1;
  const keep = Math.min(lifeKeep(ship), T.full * 0.5);
  return Math.max(0, Math.min(1, (shipEnergy(ship, T) - keep) / Math.max(1e-9, T.full - keep)));
}
// Потратить энергию E: сперва заряд, потом штука за штукой из бака. Возвращает, сколько не хватило.
function shipSpend(ship, E, T) {
  T = T || shipTank(ship); if (!T || !(E > 0)) return 0;
  // остаток на ЖО (lifeKeep) не тратится — недостача возвращается как «не хватило»
  const keep = Math.min(lifeKeep(ship), T.full * 0.5), short = Math.max(0, E - Math.max(0, shipEnergy(ship, T) - keep));
  let need = E - short;
  const fromCharge = Math.min(ship.charge, need); ship.charge -= fromCharge; need -= fromCharge;
  while (need > 1e-9 && ship.tank > 1e-9) {
    const unit = Math.min(1, ship.tank);           // штука целиком (дробь — только остаток старого бака)
    ship.tank = Math.max(0, ship.tank - unit); if (ship.tank < 1e-9) ship.tank = 0;
    // Счётчик сожжённых штук по видам (2026-12-11): по нему маршрут знает свой НАСТОЯЩИЙ расход топлива в сутки
    // (Routes.lineBook → col.lines[id].burn), прикидка ног занижала его в разы.
    (ship.burnU = ship.burnU || {})[T.key] = (ship.burnU[T.key] || 0) + unit;
    ship.charge = Math.min(T.store > 0 ? Math.max(T.store, T.Y) : T.Y, unit * T.Y);
    const t = Math.min(ship.charge, need); ship.charge -= t; need -= t;
  }
  if (ship.charge < 1e-9) ship.charge = 0;
  return need + short;
}
// Поставить долю f: меньше нынешней — сжечь разницу; больше — добавить (сперва заряд, потом бак).
function setShipFuel(ship, f) {
  const T = shipTank(ship); if (!T) return;
  const keep = Math.min(lifeKeep(ship), T.full * 0.5);   // доля f — сверх остатка на ЖО (shipFuel)
  const want = keep + Math.max(0, Math.min(1, f)) * (T.full - keep), cur = shipEnergy(ship, T);
  if (want < cur - 1e-9) { shipSpend(ship, cur - want, T); return; }
  let add = want - cur;
  const c = Math.min(add, T.store - ship.charge); if (c > 0) { ship.charge += c; add -= c; }
  if (add > 0) ship.tank = Math.min(T.cap, ship.tank + add / T.Y);
}
// Бак словами для карточек: «37 из 100 шт. · заряд 1 400 / 5 000».
function shipTankText(ship) {
  const T = shipTank(ship); if (!T) return 'нет — реактор';
  const n = x => Math.round(x).toLocaleString('ru-RU');
  return n(Math.floor(ship.tank + 1e-9)) + ' из ' + n(T.cap) + ' шт. ' + FUEL[T.key].name.toLowerCase() +
    ' · заряд ' + n(ship.charge) + ' / ' + n(T.store);
}
// Сколько штук стоит полная доля по итогу shipStats: бак плюс аккумуляторы в пересчёте на штуки.
const statsFullUnits = st => (st.fuelUnits || 0) + (st.store || 0) / ((FUEL[st.fuelKey] || {}).yield || 1);
// Полный бак и заряд (новый корабль, смена сборки).
function fillShipFuel(ship) { delete ship.fuel; delete ship.tank; delete ship.charge; ship.fuel = 1; shipTank(ship); }

// Снимок сборки корабля в его собственное поле: меню корабля правит уже ЕГО палубы, а не чертёж.
function shipOwnMods(ship) {
  if (ship.mods) return ship.mods;
  const d = findDesign(ship.design), m = {};
  for (const dk of (d && d.decks) || []) m[dk[0] + ',' + dk[1]] = (dk[2] || []).slice();
  ship.mods = m;
  return m;
}
// Имя корабля — своё, если игрок его задал; иначе дизайн с номером, как в списке кораблей.
const shipName = ship => (ship && ship.name) || ((ship && ship.design) || '—') + ' #' + ((ship && ship.id) || 0);
