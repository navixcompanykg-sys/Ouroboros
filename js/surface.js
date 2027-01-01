// Поверхность планеты: гекс-карта и раскладка ресурсов по гексам.
// Перенесено из v2 (server/planets.go: planetHexRadius, generateSurface, markFreshWater,
// hexBioWeight); раскладка сырья переписана под 8 ресурсов (ТЗ §5.2).
// Поверхность не хранится — пересоздаётся детерминированно из seed звезды и номера планеты
// своим rng (на мир — звёзды, планеты, состав — не влияет).

// Типы местности и цвета — как в v2 (client/world.js SURFACE_TYPES).
const SURFACE_TYPES = {
  deck:      { name: 'Палуба',        color: '#33445c' },   // палуба станции (ТЗ §8.36)
  water:     { name: 'Вода',          color: '#2a6fdd' },
  icecap:    { name: 'Ледяная шапка', color: '#d8f2ff' },
  mountains: { name: 'Горы',          color: '#887766' },
  hills:     { name: 'Холмы',         color: '#a08868' },
  wasteland: { name: 'Пустошь',       color: '#9c9464' },
  steppe:    { name: 'Степь',         color: '#8fa050' },
  desert:    { name: 'Пустыня',       color: '#cc9944' },
  forest:    { name: 'Леса',          color: '#336633' },
  jungle:    { name: 'Джунгли',       color: '#1f7a3d' },
  // Газовый гигант: «поверхность» — верхние слои атмосферы, корабль берёт газ с них.
  clouds:    { name: 'Светлая зона',  color: '#d9c9a6' },
  belt:      { name: 'Тёмный пояс',   color: '#9a7850' },
  storm:     { name: 'Вихрь',         color: '#c96a4a' },
  // Море без воды — жидкий водород (ТЗ §5.2): у планет, где воды нет.
  hsea:      { name: 'Водородное море', color: '#6f5fd0' },
  // Метановое море — у лун вроде Титана (ТЗ §5.9): жидкие углеводороды, сырьё — водород.
  msea:      { name: 'Метановое море', color: '#b0783a' },
  // Сектор поля астероидов (ТЗ §5.10): не гекс поверхности, а место добычи без посадки.
  field:     { name: 'Сектор поля астероидов', color: '#8a8070' },
};

// Радиус гекс-карты по диаметру — как v2 planetHexRadius: шкала 1–3 по общему диапазону
// core..ice, округление делит её 25% / 50% / 25% (средняя — самый частый исход).
// Астероид (в v2 его не было) — всегда радиус 1, 7 гексов.
function planetHexRadius(diameter, type) {
  if (type === 'asteroid') return 1;
  const dMin = 0.50, dMax = 0.87;
  const size = 1 + 2 * Math.min(1, Math.max(0, (diameter - dMin) / (dMax - dMin)));
  return size < 1.5 ? 2 : size < 2.5 ? 3 : 4;
}
const SIZE_NAMES = { 1: 'крошечная', 2: 'малая', 3: 'средняя', 4: 'большая' };
// ПОВЕРХНОСТЬ — ЯЧЕЙКИ ШАРА (полиэдр Голдберга, js/hexsphere.js; решение пользователя 2026-12-09:
// «плоской карты больше нет, число гексов теперь по шару»). Класс размера R (1…4) — это дробление T:
// 10·R² + 2 ячейки — 12 (астероиды), 42 / 92 / 162 (малая, средняя, большая планета). Раньше гекс-карта
// радиуса R давала 3R² + 3R + 1 = 7 / 19 / 37 / 61.
const hexCount = R => 10 * R * R + 2;

// СЕКТОР ПОЛЯ АСТЕРОИДОВ (ТЗ §5.10): «поверхность» из ОДНОГО гекса — места добычи без посадки. На гексе
// лежит ОЖИДАНИЕ улова за такт (шанс × середина интервала) — по нему планируют авторейсы и показывается
// сводка; сам улов случайный (Ship.harvest → Colony.fieldRoll). Строить здесь нельзя (surf.field).
function fieldSurface(sec) {
  const res = {};
  for (const k in sec.probs) { const r = sec.probs[k]; res[k] = Math.round(r.p * (r.v[0] + r.v[1]) / 2 * 10) / 10; }
  const hex = { q: sec.sectorNo, r: 0, pole: 0, nb: [], type: 'field', crater: false, res, waste: 0, field: sec.probs };
  return { radius: 0, field: true, env: { water: 0, life: false, atmo: false, tectonic: 0, heatBias: 0,
    volcanic: 0, pressure: 0, radiation: 0, toxicity: 0, tempK: sec.tempK }, hexes: [hex] };
}

// ПАЛУБЫ СТАНЦИИ ВМЕСТО ГЕКСОВ (ТЗ §8.36): 60 палуб класса «Станция / Ковчег», на палубе слоты, как секции
// гекса: цитадель 6, прочие 4 (ТЗ §7.0) — всего 242. Сырья на палубах нет; шахта станции (mine_g) берёт
// газ с гекса газового гиганта (hex.src — номер гекса планеты-хозяина, ставит Colony.stationBind).
// Условия станции всегда оптимальны (слово пользователя).
const STATION_DECKS = 60;
function stationSurface(body) {
  const hexes = [];
  for (let i = 0; i < STATION_DECKS; i++)
    hexes.push({ q: i, r: 0, pole: 0, nb: [i - 1, i + 1].filter(x => x >= 0 && x < STATION_DECKS), type: 'deck',
      deck: true, far: !!body.starOrbit, cells: i === 0 ? 6 : 4, crater: false, res: {}, waste: 0 });
  return { radius: 0, station: true, starOrbit: !!body.starOrbit, host: body.moonOf, env: { water: 0, life: false, atmo: true, tectonic: 0, heatBias: 0,
    volcanic: 0, pressure: 1, radiation: 0, toxicity: 0, tempK: 288, optimal: true }, hexes };
}

// СЫРЬЁ ПЛАНЕТ ТОЧЕК ИНТЕРЕСА (слова пользователя 2027-01-01: мёртвая планета — «ресурсов мало, в основном пустая порода, но бывают редкие ресурсы»;
// разрушенная система — «доля редких ресурсов там больше»; «ресурсы на них не вписываются в общий баланс ресурсов»): обычная раскладка × k, порода
// прибавляет недостающее; с шансом rare на гексе — осмирид или родий 10–40. СВОЙ rng — раскладка rng поверхности не сдвигается. Числа — ДОПУЩЕНИЯ (gen.js POI_SYS.res).
function poiExtras(hexes, planet, gstar) {
  const P = planet.poiRes; if (!P) return;
  const rng = mulberry32(hashSeed((gstar.seed ^ Math.imul(planet.index + 7, 0x3c6ef372) ^ 0x9015) >>> 0));
  for (const h of hexes) {
    let cut = 0; for (const k in h.res) { const v = Math.round(h.res[k] * P.k); cut += h.res[k] - v; if (v > 0) h.res[k] = v; else delete h.res[k]; }
    h.waste = Math.min(100, (h.waste || 0) + Math.round(cut));
    if (rng() < P.rare) { const key = rng() < 0.6 ? 'osmirid' : 'rhodium'; h.res[key] = (h.res[key] || 0) + Math.round(10 + rng() * 30); }
  }
}
// ПАЛУБЫ МЁРТВОЙ СТАНЦИИ (слова пользователя 2027-01-01: «станция имеет небольшое число установленных и сохранившихся модулей, которые можно разобрать после
// посадки и получить ресурсы; для разбора используются буры, так же как и для добычи; часть палуб находится под охраной роботов (гарнизон), так что разборка
// несёт риски»): палуба станции (stationSurface) с долей RUIN.mod несёт 1–2 модуля корабля (SHIP_PARTS, кроме реактора) уровня 1–3, сохранность 30–100 %:
// на палубе — их компоненты (struct2, compute1…), их снимает съём бурами (Ship.harvest). Доля RUIN.guard таких палуб — под охраной гарнизона (h.guard).
// Разобранное и откуп — в мире (World.ruinTaken): поверхность станции выводится из seed, а снятое вычитается. Своим rng. Доли — ДОПУЩЕНИЯ.
// Уровень данжа (gen.js DUNGEON, ruinLevel): доля палуб с модулями и их уровни. ПАЛУБА 0 — СКЛАД СТАНЦИИ (слово пользователя: «трофей, что есть в трюме — на
// складе станции, помимо ресурсов, что могут лежать там, и игрок может их забрать»): сырьё на DUNGEON.stock (виды — случайно из сырья, кроме антиматерии)
// и трофей (блок информации или модуль ИИ) — забираются без буров (Ship.ruinLoot), трофей — для задания на рейд.
const RUIN = { guard: 0.35 };
function ruinSurface(body, gstar) {
  const S = stationSurface(body), rng = mulberry32(hashSeed((gstar.seed ^ 0x5a1f0e) >>> 0)), P = SHIP_PARTS.filter(p => p.key !== 'reactor_atomic');
  const L = body.level || ruinLevel(gstar) || 1, D = DUNGEON.levels[L - 1];
  const store = S.hexes[0]; store.store = true; store.level = L; store.relic = DUNGEON.relics[Math.floor(rng() * DUNGEON.relics.length)];
  { const raws = RESOURCES.filter(r => r.key !== 'antimatter').map(r => r.key); let left = D.stock;
    while (left > 0) { const k = raws[Math.floor(rng() * raws.length)], q = Math.min(left, Math.round(D.stock * (0.15 + 0.35 * rng()))); store.res[k] = (store.res[k] || 0) + q; left -= q; } }
  for (const h of S.hexes) {
    h.ruin = true; if (h.store || rng() >= D.mod) continue;
    const mods = [];
    for (let m = rng() < 0.3 ? 2 : 1; m > 0; m--) {
      const u = rng(), p = P[Math.floor(rng() * P.length)], tier = u < D.tiers[0] ? 1 : u < D.tiers[0] + D.tiers[1] ? 2 : 3, keep = 0.3 + 0.7 * rng();
      for (const ck in p.comp) { const v = Math.round(p.comp[ck] * keep); if (v > 0) h.res[ck + tier] = (h.res[ck + tier] || 0) + v; }
      mods.push(p.name + ' ' + tier + ' ур. (' + Math.round(keep * 100) + ' %)');
    }
    h.salvage = mods; if (rng() < (D.guardShare != null ? D.guardShare : RUIN.guard)) h.guard = true;
  }
  const T = typeof World !== 'undefined' && World.ruinTaken ? World.ruinTaken(gstar.id) : null;
  if (T) for (const h of S.hexes) { const t = T[h.q]; if (!t) continue;
    for (const k in t.got || {}) { h.res[k] = (h.res[k] || 0) - t.got[k]; if (!(h.res[k] > 0.5)) delete h.res[k]; }
    if (t.paid) h.guardPaid = true; if (t.relic) h.relicTaken = true; }
  S.ruin = true; return S;
}
function generateSurface(planet, gstar) {
  if (planet.ruin) return ruinSurface(planet, gstar);
  if (planet.station) return stationSurface(planet);
  if (planet.sector) return fieldSurface(planet);
  // У газового гиганта твёрдой поверхности нет, но гексы есть: это верхние слои атмосферы,
  // с них корабль и забирает газ (решение пользователя). Садиться на него нельзя — корабль
  // встаёт на НИЗКУЮ ОРБИТУ, см. planet.js.
  const rng = mulberry32(hashSeed((gstar.seed ^ Math.imul(planet.index + 1, 0x9e3779b1)) >>> 0));
  const R = planet.hexRadius, t = planet.type;
  const env = surfaceEnv(planet, rng);
  // Условия среды для колонии (ТЗ §8.21): радиация и токсичность по формулам v2, температура планеты.
  Object.assign(env, planetConditions(planet, gstar, env));

  // Ячейка шара = гекс. q и r остаются ИМЕНЕМ гекса (по ним стоят здания, копает корабль):
  // r — широтный пояс от экватора, q — место в поясе. Широта — pole = |sin широты| (0 экватор,
  // 1 полюс), та же роль, что прежнее |r| ÷ R; соседи — nb, номера в hexes (порядок ячеек шара).
  // ИМЕННО СИНУС, А НЕ УГОЛ: доля площади шара выше |sin| = x равна 1 − x (Архимед) — ровно как доля
  // строк прежней карты выше |r| ÷ R. С углом приполярных ячеек втрое меньше, и криолёд шапок падал
  // вдвое мимо цели пользователя (0,08 к водороду).
  const S = HexSphere.build(R), mid = Math.floor(S.bands / 2);
  const hexes = S.cells.map(c => {
    const pole = Math.abs(c.p[1]);
    return { q: c.pos, r: c.band - mid, pole, nb: c.nb, ...terrainAt(t, env, pole, rng), res: {} };
  });
  if (t === 'gas') markStorms(rng, hexes, R);
  distributeHexResources(hexes, planet, gstar, R);   // может поменять местность (океан, водородное море)
  beltExtras(hexes, planet, gstar);                  // криолёд на шапках и осмирид в горах пояса жизни
  debrisExtras(hexes, planet, gstar);                // крупный астероид поля обломков — осмирид и родий
  poiExtras(hexes, planet, gstar);                   // планета точки интереса — своё сырьё (вне общего баланса)
  markFreshWater(hexes);
  return { radius: R, env, hexes };
}

// Условия планеты для рельефа. В v3 нет отдельных параметров воды/давления/вулканизма —
// берём из типа планеты (диапазоны воды — как v2 waterRange) и температуры.
function surfaceEnv(p, rng) {
  const rand = (a, b) => a + (b - a) * rng();
  let water = { core: 0, hot: rand(0, 0.02), rocky: rand(0.05, 0.6), cold: rand(0.5, 0.9), asteroid: 0, gas: 0 }[p.type];
  if (p.waterMin) water = Math.max(water, p.waterMin);   // ледяная луна — лёд почти везде
  const life = p.life !== 'none';
  // У луны шанс атмосферы — свой (MOON_KINDS[вид].atmo): мелкие тела газ не держат. Бросок тот же
  // один, поэтому у планет поток rng прежний.
  const atmo = p.type === 'gas' ? true
    : p.type === 'core' || p.type === 'asteroid' ? false
    : life || rng() < (p.atmoChance != null ? p.atmoChance : ({ rocky: 0.75, cold: 0.45, hot: 0.55 }[p.type] || 0));
  const tectonic = { hot: rand(0.3, 0.8), rocky: rand(0.05, 0.35), cold: rand(0.02, 0.2), core: 0.05, asteroid: 0, gas: 0 }[p.type];
  // −1 холодная целиком, 0 нейтрально, +1 жаркая (по температуре планеты, 288 K — земная).
  const heatBias = Math.min(1, Math.max(-1, (p.tempK - 288) / 250));
  if (p.dead) return { water, life: false, atmo: false, tectonic: 0, heatBias };   // планета точки интереса: без атмосферы и вулканизма (броски rng те же)
  return { water, life, atmo, tectonic, heatBias };
}

// УСЛОВИЯ СРЕДЫ ПЛАНЕТЫ, 0…100 — формулы v2 (server/planets.go envRoll). Решения пользователя:
// «у планет уже есть показатель токсичности — не плодим сущности, учитываем её как базовую»;
// «добавляй радиацию и делаем по аналогии с версией 2». Без бросков rng — мир не сдвигается.
//   вулканизм = тектоника карты × 100 (в v2 тектоника и была вулканизм / 100);
//   давление  = есть атмосфера ? база по типу (горячая 15, скалистая 25, холодная 10, газ 90)
//               + вулканизм × 0,3 : 0;
//   радиация  = 100 × (d₀ / d)² × (1 − экран). d — «солнечное» расстояние планеты
//               (a / √L, gen.js), d₀ — где в v2 было 100: граница выжженного ядра z0. В v2 лава
//               кончалась на z1, в v3 — на d = 0,55, отсюда d₀ = 0,55 × z0 / z1 по типу звезды
//               (красная и белая 3/5, жёлтая 4/7, синяя и нейтронная 5/10; протозвезда и туманность
//               — как жёлтая, чёрная дыра — как нейтронная: ДОПУЩЕНИЕ). Экран атмосферы — до 85 %
//               (давление / 100 × 0,85). Фона от пород НЕТ (решение пользователя 2026-12-10: радиация —
//               «от радиоактивного излучения звезды»): прежний фон брался из изотопов СТАРОГО состава.
//               Излучение звезды без экрана — starRadiation: им же меряется радиация в открытом
//               космосе системы, растёт с приближением к звезде;
//   токсичность = тип (ядро 5, горячая 40, скалистая 10, холодная 15, газ 60, астероид 5)
//               + вулканизм × 0,4 + радиация × 0,2 + давление × 0,1.
// Условия планеты БЕЗ гекс-карты (для статуса пригодности и среднего по галактике): тот же rng и
// те же первые броски, что у generateSurface, — значения совпадают, а 33 тысячи планет считаются
// за доли секунды.
function planetEnv(planet, gstar) {
  if (planet.sector) return fieldSurface(planet).env;
  const rng = mulberry32(hashSeed((gstar.seed ^ Math.imul(planet.index + 1, 0x9e3779b1)) >>> 0));
  const env = surfaceEnv(planet, rng);
  return Object.assign(env, planetConditions(planet, gstar, env));
}

const RAD_Z = { red: [3, 5], white: [3, 5], yellow: [4, 7], protostar: [4, 7], nebula: [4, 7],
  blue: [5, 10], neutron: [5, 10], blackhole: [5, 10] };
// ИЗЛУЧЕНИЕ ЗВЕЗДЫ БЕЗ ЭКРАНА, 0…100, на «солнечном» расстоянии d (= a / (а. е. × √L), как p.d).
// Это радиация открытого космоса системы: растёт к звезде по обратному квадрату. Планета берёт её
// же и гасит атмосферой (planetConditions). Для точки в мире — starRadiationAt.
function starRadiation(typeKey, d) {
  const z = RAD_Z[typeKey] || RAD_Z.yellow;
  const d0 = 0.55 * z[0] / z[1];
  return Math.max(0, Math.min(100, 100 * Math.pow(d0 / Math.max(1e-6, d), 2)));
}
// ПРЕДЕЛ РАДИАЦИИ КОСМОСА У САМОЙ ЗВЕЗДЫ — ПО ЕЁ ТИПУ (слово пользователя 2026-12-28: «100 — это уже опасная зона, до 90 вполне допустимо;
// 100 может быть вблизи опасных звёзд; от типа звезды должна зависеть радиация, которая уменьшается с расстоянием»): 100 — только у нейтронной,
// чёрной дыры и синей, у прочих ниже. Числа — ДОПУЩЕНИЕ.
const STAR_RAD_MAX = { neutron: 100, blackhole: 100, blue: 100, protostar: 90, white: 90, yellow: 80, nebula: 75, red: 70 };
// РАДИАЦИЯ КОСМОСА на расчётном расстоянии d (p.d планеты): обратный квадрат, у звезды — предел типа; к месту, где кривая даёт 100, предел ниже
// на 10 %: ближе к звезде всегда больше. ОДНА функция на космос и на планету: планета = космос × (1 − экран атмосферы) (planetConditions).
function spaceRadiation(key, d) {
  const z = RAD_Z[key] || RAD_Z.yellow, x = Math.sqrt(d / (0.55 * z[0] / z[1]));
  return Math.min(starRadiation(key, d), (STAR_RAD_MAX[key] || STAR_RAD_MAX.yellow) * (1 - 0.1 * Math.min(1, x)));
}
// Радиация космоса в точке карты: r — мировые единицы от звезды. Расчётное расстояние берётся ПО ПЛАНЕТАМ системы: на орбите планеты — ровно её p.d,
// между планетами — плавно (в логарифмах), ближе первой и дальше последней — по обратному переводу орбит (orbitWas).
function starRadiationAt(gstar, star, r, planets) {
  const key = gstar && gstar.type ? gstar.type.key : 'yellow', P = planets || [];
  r = Math.max(1e-6, r);
  let d;
  if (!P.length) d = orbitWas(r) / (AU * Math.sqrt(star.lum || 1));
  else if (r <= P[0].a) d = P[0].d * orbitWas(r) / orbitWas(P[0].a);
  else {
    let i = 1; while (i < P.length && P[i].a < r) i++;
    const A = P[i - 1], B = P[i];
    d = B ? A.d * Math.pow(B.d / A.d, Math.log(r / A.a) / Math.log(B.a / A.a)) : A.d * orbitWas(r) / orbitWas(A.a);
  }
  return spaceRadiation(key, d);
}
function planetConditions(p, gstar, env) {
  const clamp = x => Math.max(0, Math.min(100, x));
  const volc = clamp((env.tectonic || 0) * 100);
  const pressure = env.atmo ? clamp(({ core: 0, hot: 15, rocky: 25, cold: 10, gas: 90, asteroid: 0 }[p.type] || 0) + volc * 0.3) : 0;
  const shield = Math.min(0.85, pressure / 100 * 0.85);
  const radiation = Math.round(spaceRadiation(gstar && gstar.type ? gstar.type.key : 'yellow', p.d > 0 ? p.d : 1) * (1 - shield));
  const base = { core: 5, hot: 40, rocky: 10, cold: 15, gas: 60, asteroid: 5 }[p.type] || 10;
  const toxicity = Math.round(clamp(base + volc * 0.4 + radiation * 0.2 + pressure * 0.1));
  // gSurf — тяжесть на поверхности, следствие массы и радиуса тела (planetPhysics в gen.js), не
  // бросок. Условие заселения наравне с прочими (RACES.human.norm.grav), поэтому идёт в env.
  return { volcanic: Math.round(volc), pressure: Math.round(pressure), radiation, toxicity,
    tempK: p.tempK, gSurf: p.gSurf };
}


// БУРЯ НА ГАЗОВОМ ГИГАНТЕ ЗАНИМАЕТ НЕСКОЛЬКО ГЕКСОВ, а не один (решение пользователя).
// Раньше каждый гекс сам бросал 5 % на «вихрь», и бури получались россыпью одиночных точек —
// на газовом гиганте так не бывает: это вихрь размером с планету (Большое красное пятно вдвое
// шире Земли). Ставим одно-два пятна: центр и его соседи, у крупной карты иногда второе кольцо.
function markStorms(rng, hexes, R) {
  const count = R >= 4 && rng() < 0.3 ? 2 : 1;            // обычно одно пятно, иногда два
  for (let n = 0; n < count; n++) {
    const c = hexes[Math.floor(rng() * hexes.length)];
    const ring = R >= 4 && rng() < 0.25 ? 2 : 1;           // изредка пятно пошире
    c.type = 'storm';
    let wave = [c];
    for (let d = 0; d < ring; d++) {
      const next = [];
      for (const h of wave) for (const j of h.nb) {
        const nb = hexes[j];
        if (nb && nb.type !== 'storm') { nb.type = 'storm'; next.push(nb); }
      }
      wave = next;
    }
  }
}

// Тип гекса по широте и условиям — логика v2 generateSurface (пояса сдвигает heatBias,
// горы/холмы растут с тектоникой, лес/джунгли/степь — только при жизни и атмосфере).
function terrainAt(t, env, lat, rng) {
  const { water: w, atmo, tectonic, heatBias, life } = env;
  if (t === 'gas') { // полосы по широте: светлые зоны и тёмные пояса; вихри ставятся отдельно
    // Полосы через синус, а не делением широты: широта квантуется радиусом карты, и
    // при делении на целые полосы почти всё сваливалось в один тип.
    const band = Math.sin(lat * Math.PI * 3.5 + (rng() - 0.5) * 0.5);
    return { type: band > 0 ? 'clouds' : 'belt', crater: false };
  }
  const effLat = Math.min(1, Math.max(0, lat - heatBias * 0.32 + (rng() - 0.5) * 0.22));
  const heat = 1 - effLat;
  const icecapThreshold = 0.85 - Math.max(0, -heatBias) * 0.35;

  if (t === 'core' || t === 'asteroid') { // голое ядро / астероид — кратеры, редкие горы
    return { type: rng() < (t === 'asteroid' ? 0.2 : 0.08) ? 'mountains' : 'wasteland', crater: true };
  }
  if (effLat > icecapThreshold && w > 0.08) return { type: 'icecap', crater: !atmo && rng() < 0.4 };
  if (atmo && w > 0.05 && rng() < w * (1 - effLat * 0.6) * 1.1) return { type: 'water', crater: false };
  if (rng() < 0.06 + tectonic * 0.6) {
    if (w > 0.08 && rng() < 0.25 * (1 - heat * 0.5)) return { type: 'icecap', crater: !atmo && rng() < 0.4 };
    return { type: 'mountains', crater: !atmo && rng() < 0.5 };
  }
  if (rng() < 0.09 + tectonic * 0.12) return { type: 'hills', crater: !atmo && rng() < 0.35 };
  const dry = 1 - w;
  if (life && atmo && heat > 0.5 && rng() < Math.min(0.92, 0.18 + w * 0.75)) return { type: 'jungle', crater: false };
  if (life && atmo && heat <= 0.4 && rng() < Math.min(0.85, 0.14 + w * 0.65)) return { type: 'forest', crater: false };
  if (life && atmo && rng() < Math.min(0.75, 0.14 + w * 0.55)) return { type: 'steppe', crater: false };
  if (dry > 0.6 || (heat > 0.7 && dry > 0.4)) return { type: 'desert', crater: !atmo && rng() < 0.5 };
  return { type: 'wasteland', crater: !atmo && rng() < 0.4 };
}

// Пресная вода — по связности (v2 markFreshWater): шапка всегда пресная; вода без соседей-воды —
// озеро (пресное), с соседями — море (солёное); соседи пресного источника — родники.
function markFreshWater(hexes) {
  const nb = h => h.nb;
  for (const h of hexes) {
    if (h.type === 'icecap') h.fresh = true;
    else if (h.type === 'water') h.fresh = !nb(h).some(i => hexes[i].type === 'water');
  }
  const sources = hexes.filter(h => h.fresh && (h.type === 'icecap' || h.type === 'water'));
  for (const s of sources) for (const i of nb(s)) hexes[i].fresh = true;
}

// РАСКЛАДКА СЫРЬЯ ПО ГЕКСАМ (ТЗ §5.2, решения пользователя 2026-12-04). Заменила прежнюю схему
// «состав планеты из таблицы, поделённый на гексы» (фон + месторождения по правилам v2).
// Теперь у каждого ресурса — ВЕРОЯТНОСТЬ появиться на гексе (тип планеты × местность × зона
// галактики) и интервал количества; гекс вмещает HEX_CAP = 100: пустая порода (у газового — примеси)
// HEX_WASTE = 10…60, остальное делят ресурсы гекса. Числа — RES_DIST в data.js.
// Бросает СВОЙ rng от seed звезды, номера планеты и соли — rng рельефа не трогается, поэтому
// местность прежняя; меняют её только водные решения ниже (океаническая планета, водородное море).
// Порядок бросков — часть мира: новое добавлять в конец.
// ДОБАВКА ПОЯСА ЖИЗНИ: криолёд на снежных шапках, осмирид вулканическими отложениями в горах
// (решение пользователя 2026-12-06, числа — RES_DIST[k].belt в data.js). Пояс жизни по определению
// скалистый и тёплый, поэтому криолёда и осмирида там не было вовсе: криолёд живёт на холодных
// планетах, осмирид на горячих. Правило терраформированием не трогается.
//
// ОТДЕЛЬНЫЙ ПРОХОД СО СВОИМ rng — не трогать. В distributeHexResources поток rng ОДИН на все ресурсы
// и броски идут по порядку ключей: добавь осмириду вероятность на скалистой планете там, и сдвинутся
// все броски после него — родий и биомасса поменялись бы на каждой скалистой планете галактики
// (CLAUDE.md: новое — в конец или своим rng). У каждого ресурса добавки свой поток, поэтому они
// независимы и друг друга не сдвигают.
function beltExtras(hexes, planet, gstar) {
  if (planet.type !== 'rocky') return;
  const zi = (gstar.zone || 3) - 1;
  Object.keys(RES_DIST).filter(k => RES_DIST[k].belt).forEach((k, i) => {
    const m = RES_DIST[k], b = m.belt;
    const rng = mulberry32(hashSeed((gstar.seed ^ Math.imul(planet.index + 1, 0x85ebca6b)
      ^ Math.imul(i + 1, 0x27d4eb2f) ^ 0xc2b2ae35) >>> 0));
    if (rng() >= b.gate * (m.zone ? m.zone[zi] : 1)) return;   // на этой планете его нет
    const between = r => r[0] + rng() * (r[1] - r[0]);
    for (const h of hexes) {
      const p = b.terr[h.type] || 0;
      if (!p || rng() >= p) continue;
      // Осмирид вытесняет реголит — то же правило, что в основном проходе («Да, уменьшить»).
      if (k === 'osmirid' && h.res.regolith) {
        h.waste += h.res.regolith;
        h.res.regolith = Math.max(1, Math.round(between(RES_DIST.regolith.withOsmirid)));
        h.waste -= h.res.regolith;
      }
      // Гекс по-прежнему вмещает 100, пустой породы остаётся не меньше 10 (§5.3).
      const v = Math.min(Math.round(between(b.range)), h.waste - HEX_WASTE[0]);
      if (v < 1) continue;
      h.res[k] = v; h.waste -= v;
      if (m.deposit) (h.deposits ||= []).push(k);
    }
  });
}

// КРУПНЫЙ АСТЕРОИД ПОЛЯ ОБЛОМКОВ (ТЗ §5.10): кусок ядра разрушенной планеты — осмирид и родий в его
// породе. Отдельный проход СВОИМ rng (как beltExtras), основной поток раскладки не сдвигается. ДОПУЩЕНИЕ:
// осмирид на 35 % гексов (15…40), родия — немного и не всегда (слово пользователя «бывает немного родия,
// незначительно»): в половине случаев одна точка 3…10. Пустой породы остаётся не меньше 10.
// Морей у астероида нет (атмосферы нет, surfaceEnv) — вода и водород лежат в руде и берутся наземной шахтой.
function debrisExtras(hexes, planet, gstar) {
  if (planet.type !== 'asteroid' || planet.origin !== 'debris') return;
  const rng = mulberry32(hashSeed((gstar.seed ^ Math.imul(planet.index + 1, 0x7feb352d) ^ 0xdeb415) >>> 0));
  const between = r => r[0] + rng() * (r[1] - r[0]);
  const put = (h, k, v) => { v = Math.min(Math.round(v), h.waste - HEX_WASTE[0]); if (v < 1) return;
    h.res[k] = (h.res[k] || 0) + v; h.waste -= v; if (RES_DIST[k].deposit && !(h.deposits || []).includes(k)) (h.deposits ||= []).push(k); };
  for (const h of hexes) if (rng() < 0.35) put(h, 'osmirid', between([15, 40]));
  if (rng() < 0.5) put(hexes[Math.floor(rng() * hexes.length)], 'rhodium', between([3, 10]));
}

function distributeHexResources(hexes, planet, gstar, R) {
  const rng = mulberry32(hashSeed((gstar.seed ^ Math.imul(planet.index + 1, 0x9e3779b1) ^ 0x5bd1e995) >>> 0));
  const D = RES_DIST, keys = Object.keys(D), t = planet.type, zi = (gstar.zone || 3) - 1;
  const between = r => r[0] + rng() * (r[1] - r[0]);
  // 1. Есть ли ресурс на планете вообще (gate) — по разу на ресурс.
  const on = {};
  for (const k of keys) {
    const m = D[k];
    let b = m.planet[t] || 0;
    if (m.lifeOnly && planet.life === 'none') b = 0;
    if (m.gate && rng() >= (m.gate[t] || 0)) b = 0;
    if (k === 'water' && planet.life !== 'none') b = 1;     // жизнь — там, где вода (ТЗ §5)
    on[k] = b;
  }
  // 2. Месторождения-«точки» (родий): 1…N случайных гексов.
  const picks = {};
  for (const k of keys) {
    const m = D[k];
    if (!m.pick || !on[k]) continue;
    const n = Math.min(hexes.length, m.pick[0] + Math.floor(rng() * (m.pick[1] - m.pick[0] + 1)));
    const set = new Set();
    while (set.size < n) set.add(Math.floor(rng() * hexes.length));
    picks[k] = set;
  }
  // 3. Вода меняет местность. Скалистая с водой — часто ОКЕАНИЧЕСКАЯ: равнины уходят под воду
  //    (у живой — нет, иначе тонут леса). У планеты без воды море — ВОДОРОДНОЕ (решение пользователя:
  //    «водородные — хороший вариант»). Астероид с водой — ЛЕДЯНОЙ: вода на каждом гексе.
  // Безвоздушная луна океаном не становится (вода у неё — лёд в грунте); проверка стоит ДО броска,
  // поэтому у планет поток rng прежний.
  if (t === 'rocky' && on.water && planet.life === 'none' && !(planet.atmoChance < 0.5) && rng() < D.water.ocean)
    for (const h of hexes) if (!['mountains', 'hills', 'icecap'].includes(h.type)) { h.type = 'water'; h.crater = false; }
  // Луна с метановыми морями (ТЗ §5.9): её моря — углеводороды, а не вода и не водород.
  if (planet.methane) for (const h of hexes) if (h.type === 'water') h.type = 'msea';
  if (!on.water) for (const h of hexes) if (h.type === 'water') h.type = 'hsea';
  const icy = t === 'asteroid' && on.water;
  // 4. Каждый гекс: какие ресурсы есть, сколько, затем сведение к ёмкости 100.
  hexes.forEach((h, i) => {
    const res = {};
    for (const k of keys) {
      const m = D[k];
      if (!on[k]) continue;
      let P;
      if (k === 'water' && icy) P = 1;
      else if (k === 'water' && h.type === 'water') P = 1;
      else if (m.pick) P = picks[k].has(i) ? 1 : 0;
      else {
        P = on[k] * (m.zone ? m.zone[zi] : 1);
        if (m.terr) P *= h.type in m.terr ? m.terr[h.type] : (m.terr._ || 0);
        // ПОЛЯРНЫЕ ШАПКИ — НА ОБОИХ ПОЛЮСАХ (решение пользователя 2026-12-09: «должно быть на обеих
        // шапках»). Было `h.r <= -R / 3` — только северная треть карты, хотя сам рельеф ставит шапки
        // симметрично (широта считается как |r| / R). Теперь полоса берётся по модулю строки, то есть
        // и сверху, и снизу; m.polar — доля радиуса, с которой полоса начинается.
        // На шаре полоса — по широте ячейки (pole = |sin широты|), а не по строке карты.
        if (m.polar) P *= h.pole >= m.polar ? 1 : 0;
      }
      if (rng() < P) {
        const r = k === 'water' && icy ? D.water.icyAsteroid : (m.range[h.type] || m.range._);
        if (r) res[k] = { v: between(r), r };
      }
    }
    if (res.osmirid && res.regolith) { const r = D.regolith.withOsmirid; res.regolith = { v: between(r), r }; }
    const sum = Object.values(res).reduce((a, x) => a + x.v, 0);
    if (!sum) { h.waste = HEX_CAP; return; }
    // Ресурсы растягиваются или сжимаются так, чтобы пустая порода попала в 10…60, но ни один
    // ресурс не выходит за верх своего интервала; целые, не меньше 1.
    // У луны пустой породы больше (MOONS.waste, слово пользователя).
    const f = (HEX_CAP - between(planet.waste || HEX_WASTE)) / sum;
    let tot = 0;
    for (const k in res) {
      const v = Math.max(1, Math.round(Math.min(res[k].r[1], res[k].v * f)));
      h.res[k] = v; tot += v;
      if (D[k].deposit) (h.deposits ||= []).push(k);
    }
    h.waste = HEX_CAP - tot;
  });
}
