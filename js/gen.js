// Генератор одной звёздной системы (планеты и их состав) для звезды галактики.
// Детерминирован по seed звезды — планеты нигде не хранятся, а пересоздаются.

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Перемешивание seed: у mulberry32 первые значения для «соседних» seed похожи.
function hashSeed(h) {
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

// СИСТЕМА ДЛЯ РАСЧЁТОВ — ОБЩАЯ, ИЗ ПАМЯТИ (ускорение прогона 2026-12-31): система звезды неизменна, а такт мира спрашивал её заново десятки тысяч раз (≈ 20 % времени).
// Ответ — ТОЛЬКО ЧИТАТЬ; кому нужна своя копия (экран системы, бой) — generateSystem. Держим последние SYS_KEEP звёзд.
const SYS_KEEP = 1000, sysKept = new Map();
const systemForget = gstar => sysKept.delete(gstar);   // точка интереса переехала (World.poiRelocate) — система из памяти устарела
function systemOf(gstar) {
  let s = sysKept.get(gstar); if (s) return s;
  s = generateSystem(gstar); if (sysKept.size >= SYS_KEEP) sysKept.delete(sysKept.keys().next().value);
  sysKept.set(gstar, s); return s;
}
// gstar — звезда из generateGalaxy: тип, имя, зона и seed уже заданы галактикой.
function generateSystem(gstar) {
  if (gstar.poi) return generatePoiSystem(gstar);
  const rng = mulberry32(gstar.seed);
  const rand = (a, b) => a + (b - a) * rng();
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  const chance = p => rng() < p;

  // --- Звезда ---
  const sc = gstar.type;
  const star = {
    name: gstar.name, type: sc,
    color: sc.color, lum: sc.lum * rand(0.8, 1.25), mass: sc.mass, radius: sc.radius,
  };
  star.excl = star.radius * 1.7; // ближе этого корабль к звезде не подходит

  const zone = GALAXY_ZONES[gstar.zone - 1];
  const galR = gstar.r, galAngle = Math.atan2(gstar.y, gstar.x);

  // --- Планеты ---
  // Расстояние меряем в «солнечных а.е.»: d = a / sqrt(L) — одинаковый нагрев
  // на одинаковом d у любой звезды. От d зависит тип планеты.
  const sqrtL = Math.sqrt(star.lum);
  const count = randInt(2, 9);
  const planets = [];
  let a = Math.max(star.radius * 3 + 20, rand(0.25, 0.45) * AU * sqrtL);
  let hasBelt = false, belts = 0;
  const letters = 'bcdefghijk';
  // ПОЛЯ АСТЕРОИДОВ (ТЗ §5.10, решение пользователя 2026-12-09, мир пересобран): их бывает несколько.
  // Поле обломков — на месте разрушенной планеты, в любом поясе температуры, чаще у центра галактики;
  // несформировавшееся — за линией снега (как главный пояс) и на месте последней дальней планеты (как пояс
  // Койпера), чаще на краю. ct — близость к центру: 0 на краю, 1 у шара хаоса. Числа — FIELD.gen (допущение).
  const ct = Math.max(0, Math.min(1, 1 - (gstar.r - GALAXY.chaosR) / (GALAXY_RADIUS_KPC - GALAXY.chaosR)));
  const FG = FIELD.gen;

  for (let i = 0; i < count; i++) {
    const d = a / (AU * sqrtL);
    let type, origin = null;
    if (belts < FG.max && chance(FG.debris[0] + FG.debris[1] * ct)) { type = 'asteroid'; origin = 'debris'; }
    else if (d < 0.55) type = chance(0.3) ? 'core' : 'hot';
    else if (d < 1.7) type = d > 1.3 && chance(0.3) ? 'cold' : 'rocky';
    else if (d < 3.5 && !hasBelt && chance(FG.primordial[0] + FG.primordial[1] * (1 - ct))) { type = 'asteroid'; origin = 'primordial'; hasBelt = true; }
    else if (d < 3.5) type = chance(0.45) ? 'gas' : 'cold';
    else if (i === count - 1 && belts < FG.max && chance(FG.kuiper)) { type = 'asteroid'; origin = 'primordial'; }
    else type = chance(0.6) ? 'gas' : 'cold';
    if (type === 'asteroid') belts++;

    // Диаметр — как v2 (server/planets.go planetDiameter; горячая = lava, холодная = ice),
    // астероида в v2 не было — 0,2–0,3. От диаметра — размер гекс-карты (2/3/4) и видимый размер.
    const dr = PLANET_DIAMETER[type];
    const diameter = type === 'asteroid' ? 0.25 : rand(dr[0], dr[1]); // у астероида без броска — не сдвигать rng
    const size = diameter * 12;
    const hexRadius = planetHexRadius(diameter, type);

    // Зазор до предыдущей орбиты: тела и орбиты парковки соседей не должны пересекаться,
    // а рядом с поясом астероидов — ещё место под его полосу (с обеих сторон).
    const prev = planets[planets.length - 1];
    if (prev) {
      const beltRoom = (type === 'asteroid' || prev.type === 'asteroid') ? 2 * Math.max(6, a * 0.06) : 0;
      const need = prev.clearR + (size * 2 + 8) + 10 + beltRoom;
      if (a - prev.a < need) a = prev.a + need;
    }

    // Период обращения по 3-му закону Кеплера: T ∝ a^1.5 / sqrt(M).
    // 240 реальных секунд на оборот на 1 а.е. у звезды массой Солнца.
    const period = 240 * Math.pow(a / AU, 1.5) / Math.sqrt(star.mass) * ORBIT_SLOW;   // × ORBIT_SLOW — data.js

    // Состояние жизни: только там, где у типа планеты есть биомасса в базе.
    const habitable = type === 'rocky' && d > 0.8 && d < 1.4;
    // Бросок жизни — по старой таблице (RESOURCES_OLD): условие менять нельзя, иначе сдвинется мир.
    const hasBioBase = BIOMASS.some(k => PLANET_TYPES[type].base[RESOURCES_OLD.findIndex(r => r.key === k)] > 0);
    let life = 'none';
    if (hasBioBase) {
      const w = LIFE_CHANCE[habitable ? 'habitable' : type];
      let lr = rng() * 100;
      for (const k in w) { if ((lr -= w[k]) < 0) { life = k; break; } }
    }
    // Донор чёрной дыры — нестабильный мир, жизни нет (бросок выше всё равно делается,
    // чтобы не сдвинуть последовательность случайных чисел и не поменять остальной мир).
    if (gstar.bh) life = 'none';

    planets.push({
      index: i, origin,
      name: star.name + ' ' + letters[i],
      type, a, d, r: size, diameter, hexRadius,
      ...planetPhysics(type, diameter), // настоящие радиус, масса, μ — без бросков rng
      phase: rand(0, Math.PI * 2),
      omega: (Math.PI * 2) / period,
      period,
      tempK: Math.round(278 * Math.pow(star.lum, 0.25) / Math.sqrt(a / AU)),
      habitable, life,
      composition: composition(type, sc, zone, life, gstar.bh ? gstar.bh.index : 0, gstar.r),
      // clearR — «зона» планеты для зазоров между орбитами и поясом (прежний радиус парковки;
      // не менять — от него зависят орбиты, а значит и весь мир). orbitR — низкая орбита парковки
      // корабля, ~1,3–1,4 радиуса нарисованной планеты (пользователь: «высоту орбиты снизить»).
      clearR: size * 2 + 8,
      orbitR: size * 1.2 + 1.5,
    });

    a = a * rand(1.45, 1.9) + 15;
  }

  fitOrbits(planets, star, sqrtL);
  growStar(planets, star);
  spreadOrbits(planets, star);

  // Пояс астероидов — полоса вокруг орбиты крупнейшего астероида. Её полуширина
  // ограничена зазором до соседних планет (с их телом и орбитой парковки корабля),
  // чтобы пояс никогда не ложился на чужую орбиту. Не больше 9% радиуса орбиты.
  // Полей может быть несколько — полоса у каждого.
  for (const belt of planets.filter(p => p.type === 'asteroid')) {
    let room = orbitWas(belt.a) * 0.09;   // ширина — от орбиты до растяжения: с широким поясом пролёт сквозь него губит корабль
    for (const p of planets) {
      if (p === belt) continue;
      const gap = Math.abs(p.a - belt.a) - p.r - p.clearR - belt.clearR;
      room = Math.min(room, gap * (p.type === 'asteroid' ? 0.45 : 0.8));   // соседнее поле — зазор пополам: полосы не налезают
    }
    belt.beltHalfWidth = Math.max(1, room);
  }

  const outer = planets[planets.length - 1].a; // последняя орбита; граница системы — SYSTEM_RADIUS у всех
  const { comets, streams } = bhStrip(gstar, generateSmallBodies(gstar, star));
  const moons = [];
  const sectors = [];
  for (const p of planets) {
    if (p.type === 'asteroid') { generateField(gstar, star, p); moons.push(...p.moons); sectors.push(...p.sectors); continue; }
    p.moons = generateMoons(gstar, star, p); moons.push(...p.moons);
  }
  // bodies — планеты и луны одним списком: по нему ходят те, кому нужно ВСЁ, на что можно сесть
  // (путевой лист, скан сырья, карта системы). planets — по-прежнему только планеты: от них старт,
  // замеры галактики и орбиты (решение 2026-12-09: луны мир и баланс не сдвигают).
  // bodies — и сектора полей: они тоже места добычи (путевой лист, маршруты), но колонию там не основать.
  return { seed: gstar.seed, gstar, star, planets, moons, sectors, bodies: planets.concat(moons, sectors),
    galR, galAngle, zone, outer, radius: SYSTEM_RADIUS, comets, streams };
}

// ===== СИСТЕМА БЕЗ ЗВЕЗДЫ — ТОЧКА ИНТЕРЕСА (слова пользователя 2027-01-01, galaxy-gen.js POI_KINDS) =====
// Тот же вид ответа, что у generateSystem; свой rng от seed точки. «Звезда» — центр системы: у мёртвой планеты, поля и станции — почти без массы
// (поля и кометы почти неподвижны, тяги к центру нет), у врат — сами врата (размер — чуть меньше самой малой планеты, слово пользователя), у
// разрушенной системы — распадающаяся звезда, у туманности — белый карлик. Планеты точек — мёртвые (p.dead: без атмосферы, без вулканизма, без
// жизни); сырьё — по своему правилу (p.poiRes, surface.js poiExtras): «ресурсы на них не вписываются в общий баланс». Числа — ДОПУЩЕНИЯ.
// УРОВНИ ДАНЖЕЙ — МЁРТВЫХ СТАНЦИЙ (слово пользователя 2027-01-01: «разные уровни данжей, от которого зависит класс и количество кораблей охраны и количество
// награды; прикинь так, чтоб данж окупался хотя бы по цене боеприпасов»): уровень 1…5 — из seed станции и зоны (к центру галактики выше, ruinLevel).
// guard — гарнизон килеоботов (сборки библиотеки; замер tools/dungeon.js — против него же ×2), mod — доля палуб с уцелевшими модулями, guardShare — доля их под охраной,
// tiers — доли уровней модулей 1/2/3, stock — сырья на складе станции (палуба 0), reward — награда банка за трофей (задание на рейд). Числа подобраны
// замером tools/dungeon.js (Журнал 2027-01-01): награда станции и трофея не меньше цены боезапаса боя и откупа охраняемых палуб. ДОПУЩЕНИЯ.
const DUNGEON = { levels: [
  { guard: ['Перехватчик', 'Перехватчик'], mod: 0.25, guardShare: 0.2, tiers: [0.85, 0.15, 0], stock: 400, reward: 300000 },
  { guard: ['Клипер Охраны', 'Клипер Охраны', 'Клипер Охраны'], mod: 0.25, guardShare: 0.3, tiers: [0.6, 0.35, 0.05], stock: 800, reward: 600000 },
  { guard: ['Эсминец Обороны', 'Эсминец Обороны', 'Клипер Охраны', 'Клипер Охраны'], mod: 0.3, guardShare: 0.35, tiers: [0.4, 0.45, 0.15], stock: 1500, reward: 1200000 },
  { guard: ['Крейсер Ударный', 'Эсминец Обороны', 'Эсминец Обороны', 'Эсминец Ракетный'], mod: 0.35, guardShare: 0.4, tiers: [0.2, 0.5, 0.3], stock: 2500, reward: 2400000 },
  { guard: ['Линкор', 'Крейсер Ударный', 'Крейсер Ударный', 'Эсминец Ракетный'], mod: 0.4, guardShare: 0.45, tiers: [0.1, 0.4, 0.5], stock: 4000, reward: 5000000 },
], relics: ['Блок информации', 'Модуль ИИ'] };
function ruinLevel(gstar) {
  if (!gstar || gstar.poi !== 'ruin') return 0;
  const u = mulberry32((gstar.seed ^ 0x1e7e1) >>> 0)();
  return Math.max(1, Math.min(DUNGEON.levels.length, Math.round((gstar.zone || 1) * 0.8 + (u - 0.5) * 2.2)));
}
const POI_SYS = {
  rogue: { fields: [1, 3], fieldA: [6, 40] },
  field: { fields: [4, 8], fieldA: [3, 44] },
  wreck: { planets: [2, 6], comets: 3, am: 0.6 },
  dwarf: { streams: 4, am: 0.5 },
  res: { rogue: { k: 0.25, rare: 0.12 }, wreck: { k: 0.8, rare: 0.35 }, lost: { k: 0.3, rare: 0.15 } },
};
function generatePoiSystem(gstar) {
  const rng = mulberry32((gstar.seed ^ 0x5017c0de) >>> 0);
  const rand = (a, b) => a + (b - a) * rng(), randInt = (a, b) => Math.floor(rand(a, b + 1));
  const k = gstar.poi, T = gstar.type, C = POI_SYS[k] || {};
  const star = { name: gstar.name, type: T, color: T.color, lum: T.lum, mass: T.mass, radius: T.radius, poi: k };
  star.excl = Math.max(0.5, star.radius * 1.7);
  const zone = GALAXY_ZONES[gstar.zone - 1], planets = [], letters = 'bcdefghijk', garrison = [];
  let ruin = null;
  const mk = (type, a, diameter, extra) => {
    const i = planets.length, period = a > 0 ? 240 * Math.pow(a / AU, 1.5) / Math.sqrt(star.mass) * ORBIT_SLOW : Infinity, size = diameter * 12;
    const p = Object.assign({ index: i, origin: null, name: gstar.name + ' ' + letters[i], type, a, d: a > 0 ? a / (AU * Math.sqrt(star.lum)) : 50,
      r: size, diameter, hexRadius: planetHexRadius(diameter, type), ...planetPhysics(type, diameter), phase: rand(0, Math.PI * 2),
      omega: isFinite(period) ? 2 * Math.PI / period : 0, period, tempK: a > 0 ? Math.max(3, Math.round(278 * Math.pow(star.lum, 0.25) / Math.sqrt(a / AU))) : 4,
      habitable: false, life: 'none', dead: true, atmoChance: 0, composition: composition(type, T, zone, 'none', 0, gstar.r),
      clearR: size * 2 + 8, orbitR: size * 1.2 + 1.5, moons: [] }, extra || {});
    planets.push(p); return p;
  };
  const field = (a, rich) => { const p = mk('asteroid', a, 0.25, { origin: rng() < 0.5 ? 'debris' : 'primordial', poiRich: rich }); return p; };
  if (k === 'rogue') {
    mk(rng() < 0.6 ? 'cold' : 'core', 0, rand(0.55, 0.8), { poiRes: POI_SYS.res.rogue, center: true });
    const n = randInt(...C.fields); for (let i = 0; i < n; i++) field(AU * rand(...C.fieldA), 1);
  } else if (k === 'field') {
    // «чем ближе к центру системы, тем гуще»: богатство поля × (1,6 − расстояние ÷ радиус системы)
    const n = randInt(...C.fields); for (let i = 0; i < n; i++) { const a = AU * rand(...C.fieldA); field(a, 1.6 - a / SYSTEM_RADIUS); }
  } else if (k === 'ruin') {
    // МЁРТВАЯ СТАНЦИЯ — тело в центре (номер RUIN_INDEX, sysBody): к ней стыкуются, её палубы разбирают (surface.js ruinSurface); ГАРНИЗОН КИЛЕОБОТОВ
    // (слова пользователя 2027-01-01: «назначаем гарнизон автоботов вооружённой охраны, которые патрулируют систему»; «килеоботами назовём»; «без содержания,
    // это как данж в играх»; «атакуют всех, кого видят в радаре») — 2–4 корабля на кольцах патруля вокруг станции. Число, кольца и скорость — ДОПУЩЕНИЯ.
    ruin = { index: RUIN_INDEX, station: true, starOrbit: false, ruin: true, type: 'station', name: gstar.name + ' — мёртвая станция', a: 0, d: 50, phase: 0,
      omega: 0, period: Infinity, tempK: 4, r: 2.5, clearR: 6, orbitR: 4, radiusKm: 0, massE: 0, gSurf: 0, mu: 0, rReal: 0, habitable: false, life: 'none',
      composition: {}, hexRadius: 0, moons: [] };
    ruin.level = ruinLevel(gstar);   // гарнизон — по уровню данжа (DUNGEON)
    DUNGEON.levels[ruin.level - 1].guard.forEach((design, n) => { const a = AU * rand(2, 14); garrison.push({ n, design, a, phase: rand(0, Math.PI * 2), dir: rng() < 0.5 ? -1 : 1, w: AU * rand(0.3, 0.8) / a }); });
    if (gstar.variant === 1) for (let i = randInt(1, 3); i > 0; i--) field(AU * rand(4, 30), 1);
    if (gstar.variant === 2) mk('cold', AU * rand(2, 6), rand(0.55, 0.75), { poiRes: POI_SYS.res.lost, lost: true });
  } else if (k === 'wreck') {
    let a = AU * rand(0.6, 1.5);
    for (let i = randInt(...C.planets); i > 0; i--) { const t = ['core', 'hot', 'cold', 'rocky'][Math.floor(rng() * 4)]; mk(t, a, rand(...PLANET_DIAMETER[t]), { poiRes: POI_SYS.res.wreck }); a = a * rand(1.5, 2.1) + 15; if (a > SYSTEM_RADIUS * 0.9) break; }
  }
  planets.sort((x, y) => x.a - y.a).forEach((p, i) => { p.index = i; p.name = gstar.name + ' ' + letters[i]; });
  const moons = [], sectors = [];
  for (const p of planets) if (p.type === 'asteroid') {
    generateField(gstar, star, p); if (p.poiRich) p.field.rich *= p.poiRich;
    moons.push(...p.moons); sectors.push(...p.sectors);
  }
  // кометы и пыль: разрушенная — кометы ×C.comets, туманность — потоки ×C.streams (пылевые облака уходят за край: перигелий у карлика)
  let comets = [], streams = [];
  if (k === 'wreck' || k === 'dwarf') {
    const times = k === 'wreck' ? C.comets : C.streams;
    for (let j = 0; j < times; j++) { const sb = generateSmallBodies(Object.assign({}, gstar, { seed: (gstar.seed ^ Math.imul(j + 1, 0x68e31da4)) >>> 0 }), star);
      const base = comets.length; comets.push(...sb.comets.map((c, q) => Object.assign(c, { name: c.name + (j ? '·' + j : '') })));
      streams.push(...sb.streams.map(o => o.parent != null ? Object.assign({}, o, { parent: o.parent + base }) : o)); }
    if (k === 'dwarf') comets = comets.slice(0, 2), streams = streams.map(o => Object.assign({}, o, { parent: o.parent != null && o.parent < 2 ? o.parent : null }));
  }
  if (C.am) gstar.am = C.am;   // антиматерия (antimatterAt): «здесь появляется антиматерия»
  const outer = planets.length ? planets[planets.length - 1].a : SYSTEM_RADIUS * 0.6;
  return { seed: gstar.seed, gstar, star, planets, moons, sectors, bodies: planets.concat(moons, sectors),
    galR: gstar.r, galAngle: Math.atan2(gstar.y, gstar.x), zone, outer, radius: SYSTEM_RADIUS, comets, streams, poi: k, ruin, garrison };
}

// ---------- ЛУНЫ (ТЗ §5.9) ----------
// НОМЕР ЛУНЫ В СИСТЕМЕ = 10 × (номер планеты + 1) + номер луны: у планеты 3 луны — 40…45. Планет не
// больше 9 (номера 0…8), поэтому номера не пересекаются. По этому номеру луну находят колония,
// посадка, авторейсы и сохранения — ровно как планету (sysBody). Номер входит в seed поверхности,
// поэтому у каждой луны свой рельеф и своё сырьё.
// СЕКТОР ПОЛЯ АСТЕРОИДОВ (ТЗ §5.10) = 100 + 12 × номер поля-планеты + номер сектора (100…207): с лунами
// (10…95) не пересекается. Крупные астероиды поля, кроме первого (он — само тело поля с номером планеты),
// числятся «лунами» поля: тот же номер 10 × (планета + 1) + k, на планете-экране они соседи.
const moonIndex = (pi, k) => 10 * (pi + 1) + k;
const sectorIndex = (pi, k) => 100 + FIELD.sectors * pi + k;
const isMoonIndex = i => i >= 10 && i < 100;
const isSectorIndex = i => i >= 100 && i < 1000;
// СТАНЦИИ (ТЗ §8.36, решения пользователя 2026-12-10…11): станция обращается вокруг планеты, как луна, и
// занимает одну из 6 орбит лун (луны и станции вместе — не больше STATION_ORBITS). Номер станции —
// 1000 + 10 × планета + место; место = номер орбиты луны (0…5), свободной от настоящих лун. Тело станции
// ВЫВОДИТСЯ из номера (seed не нужен, бросков нет — мир не сдвигается); есть ли станция на этом месте,
// знает мир (колонии), а не генератор.
const STATION_ORBITS = 6;
const stationIndex = (pi, slot) => 1000 + 10 * pi + slot;
const isStationIndex = i => i >= 1000;
// СТАНЦИИ НА ОРБИТЕ ЗВЕЗДЫ (решение пользователя 2026-12-11: «порталы строить только на станциях,
// вращающихся на орбитах вокруг солнца, и только на дальних орбитах, иначе будут прям с планеты на планету
// телепортироваться»). Номер 2000 + место; орбита — дальняя, за последней планетой (последняя орбита —
// PLANET_MAX_A радиуса системы): STATION_FAR_A радиуса, мест STATION_FAR_SLOTS, разнесены по фазе (ДОПУЩЕНИЕ).
const STATION_FAR_A = 0.97, STATION_FAR_SLOTS = 6;
const farStationIndex = slot => 2000 + slot;
const isFarStationIndex = i => i >= 2000;
function farStationBody(sys, i) {
  const slot = i - 2000; if (slot < 0 || slot >= STATION_FAR_SLOTS) return null;
  const a = STATION_FAR_A * SYSTEM_RADIUS, p0 = sys.planets[0];
  const omega = p0 ? p0.omega * Math.pow(p0.a / a, 1.5) : 0;
  return { index: i, station: true, starOrbit: true, slot, name: (sys.star && sys.star.name ? sys.star.name : 'Звезда') + ' — дальняя станция ' + (slot + 1),
    type: 'station', a, d: a / AU, phase: slot * 2 * Math.PI / STATION_FAR_SLOTS, omega, period: omega ? 2 * Math.PI / omega : Infinity,
    tempK: p0 ? Math.round(p0.tempK * Math.sqrt(orbitWas(p0.a) / orbitWas(a))) : 30, r: 0.5, clearR: 1, orbitR: 0.9,
    radiusKm: 0, massE: 0, gSurf: 0, mu: 0, rReal: 0, habitable: false, life: 'none', composition: {}, hexRadius: 0 };
}
function farStationSlots(busy) {
  const out = [];
  for (let k = 0; k < STATION_FAR_SLOTS; k++) { const i = farStationIndex(k); if (!(busy || []).includes(i)) out.push(i); }
  return out;
}
function stationBody(sys, i) {
  if (isFarStationIndex(i)) return farStationBody(sys, i);
  const host = sys.planets[Math.floor((i - 1000) / 10)], slot = (i - 1000) % 10;
  if (!host || slot >= STATION_ORBITS || slot < (host.moons || []).length) return null;
  const lo = host.orbitR + 2.5, hi = host.clearR - 1.5;
  const ma = lo + (hi - lo) * (slot + 0.5) / STATION_ORBITS;
  const period = MOONS.period0 * Math.pow(Math.max(1, ma) / Math.max(1, lo), 1.5) * ORBIT_SLOW;
  return { index: i, moonOf: host.index, station: true, slot, name: host.name + ' — станция ' + (slot + 1),
    type: 'station', a: host.a, d: host.d, phase: host.phase, omega: host.omega, period: host.period, tempK: host.tempK,
    ma, mphase: slot * 1.047, momega: 2 * Math.PI / period, r: 0.5, clearR: 1, orbitR: 0.9,
    radiusKm: 0, massE: 0, gSurf: 0, mu: 0, rReal: 0, habitable: false, life: 'none', composition: {}, hexRadius: 0 };
}
// Свободные места станций у планеты: орбиты лун, не занятые лунами, минус занятые станциями (busy — номера).
function stationSlots(sys, pi, busy) {
  const host = sys.planets[pi]; if (!host || host.moonOf != null) return [];
  const out = [];
  for (let k = (host.moons || []).length; k < STATION_ORBITS; k++) {
    const i = stationIndex(pi, k); if (!(busy || []).includes(i)) out.push(i);
  }
  return out;
}
const RUIN_INDEX = 2999;   // мёртвая станция точки интереса (generatePoiSystem)
function sysBody(sys, i) {
  if (!sys || i == null) return null;
  if (i === RUIN_INDEX) return sys.ruin || null;
  if (isStationIndex(i)) return stationBody(sys, i);
  if (isSectorIndex(i)) {
    const p = sys.planets[Math.floor((i - 100) / FIELD.sectors)];
    return (p && p.sectors && p.sectors[(i - 100) % FIELD.sectors]) || null;
  }
  if (!isMoonIndex(i)) return sys.planets[i] || null;
  const p = sys.planets[Math.floor(i / 10) - 1];
  return (p && p.moons && p.moons[i % 10]) || null;
}
// Планета, вокруг которой ходит тело (у планеты — она сама; у сектора и крупного астероида — тело поля).
const parentBody = (sys, b) => b && b.moonOf != null ? sys.planets[b.moonOf] : b;
// Тело на своей орбите вокруг звезды (планета, крупный астероид, сектор поля), а не вокруг планеты.
const onStarOrbit = b => b.moonOf == null || b.inBelt || b.sector;

// Луны планеты — СВОИМ rng от seed звезды и номера планеты (броски планет не сдвигаются, мир
// прежний). Числа и логика — MOONS / MOON_KINDS в data.js (допущения по Солнечной системе).
function generateMoons(gstar, star, p) {
  const rng = mulberry32(hashSeed((gstar.seed ^ Math.imul(p.index + 1, 0x632be5ab) ^ 0x6d0045) >>> 0));
  const rand = (a, b) => a + (b - a) * rng();
  const pickW = w => { let s = 0; for (const k in w) s += w[k]; let x = rng() * s;
    for (const k in w) { if ((x -= w[k]) < 0) return k; } return Object.keys(w)[0]; };
  const zi = (gstar.zone || 3) - 1;
  // Сколько лун: вес по типу планеты × расстояние до звезды × зона галактики.
  const cw = MOONS.count[p.type] || [100];
  const n0 = Number(pickW(Object.assign({}, cw)));
  const n = Math.max(0, Math.min(MOONS.max, Math.round(n0 * MOONS.near(p.d) * MOONS.zone[zi])));
  if (!n) return [];
  // Пояс температуры — как у типа планеты в generateSystem (0,55 и 1,7 солнечных а. е.).
  const belt = p.d < 0.55 ? 'hot' : p.d < 1.7 ? 'mild' : 'cold';
  // Орбиты лун — внутри «зоны» планеты clearR (её держат свободной зазоры орбит), снаружи орбиты
  // парковки корабля. Нарисовано, как и планеты, в тысячи раз крупнее настоящего.
  const lo = p.orbitR + 2.5, hi = p.clearR - 1.5;
  const out = [];
  for (let k = 0; k < n; k++) {
    const w = Object.assign({}, MOONS.kinds[belt]);
    for (const x of ['cold', 'icy', 'methane']) if (w[x]) w[x] *= ZONE_COLD[zi];
    for (const x of ['barren', 'volcanic']) if (w[x]) w[x] *= ZONE_DENSE[zi];
    if (w.temperate && !(p.d > 0.8 && p.d < 1.4)) w.temperate *= 0.2;        // умеренная — в поясе жизни
    if (w.volcanic && p.type === 'gas' && k < 2) w.volcanic *= 2.5;          // ближние у гиганта — приливный разогрев
    if (w.volcanic && p.type !== 'gas' && belt === 'cold') w.volcanic = 0;   // без гиганта греть некому
    const big = rng() < (MOONS.big[p.type] || 0) * (p.type === 'gas' && k >= 4 ? 0 : 1);
    let kind = pickW(w);
    if (kind === 'methane' && !big) kind = 'cold';                         // метан держит только крупная луна
    const K = MOON_KINDS[kind], type = K.type;
    const km = rand(...MOONS.km[big ? 'big' : 'small']);
    const massE = (km / 6371) ** 3 * (MOONS.rho[type] || 2.5) / 5.51;
    // Жизнь — только у умеренной (в поясе жизни), ледяной и метановой; у донора ЧД жизни нет.
    let life = 'none';
    const lw = MOONS.life[kind];
    const lr = rng();
    if (lw && !gstar.bh && (kind !== 'temperate' || p.habitable || (p.d > 0.8 && p.d < 1.4))) {
      let x = lr * 100;
      for (const s in lw) { if ((x -= lw[s]) < 0) { life = s; break; } }
    }
    const ma = lo + (hi - lo) * (k + 0.5 + rand(-0.3, 0.3)) / n;
    const size = big ? rand(1.3, 1.7) : rand(0.7, 1.1);
    const retro = k === n - 1 && n >= 3 && rng() < 0.25;                  // дальняя — иногда захваченная, обратная
    const period = MOONS.period0 * Math.pow(Math.max(1, ma) / Math.max(1, lo), 1.5) * ORBIT_SLOW;
    const idx = moonIndex(p.index, k);
    out.push({
      index: idx, moonOf: p.index, moonNo: k, kind, kindName: K.name,
      name: p.name + ' ' + ['I', 'II', 'III', 'IV', 'V', 'VI'][k],
      // Поверхность ЛЮБОЙ луны — 12 ячеек (самый малый шар Голдберга), независимо от размера (слово
      // пользователя: «луны у нас 12 гексов»); крупная луна отличается радиусом, массой и метаном.
      type, diameter: km * 2 / 12742, hexRadius: 1,   // km — РАДИУС (как radiusKm ниже), 12742 — диаметр Земли
      // Для расчётов «по системе» луна стоит там же, где планета: a, d, температура — планеты.
      a: p.a, d: p.d, phase: p.phase, omega: p.omega, period: p.period, tempK: p.tempK,
      ma, mphase: rand(0, Math.PI * 2), momega: (retro ? -1 : 1) * 2 * Math.PI / period,
      r: size, clearR: size * 2, orbitR: size * 1.6 + 0.8,
      radiusKm: Math.round(km), massE, gSurf: 9.81 * massE / (km / 6371) ** 2,
      mu: MU_SUN * massE / EARTHS_PER_SUN, rReal: km / KM_PER_UNIT,
      habitable: kind === 'temperate' && p.d > 0.8 && p.d < 1.4, life,
      atmoChance: K.atmo, waterMin: K.water || 0, methane: kind === 'methane',
      waste: MOONS.waste,
      composition: composition(type, star.type, GALAXY_ZONES[gstar.zone - 1], life, gstar.bh ? gstar.bh.index : 0, gstar.r),
    });
  }
  return out;
}

// ПОЛЕ АСТЕРОИДОВ (ТЗ §5.10): крупные астероиды (1…4) и 12 секторов добычи — СВОИМ rng от seed звезды и
// номера поля, без бросков в потоке планет. Тело поля p (номер планеты) — первый крупный астероид: на нём
// можно сесть и основать колонию, как раньше; остальные — «луны» поля на той же орбите. Числа — FIELD.
function generateField(gstar, star, p) {
  const rng = mulberry32(hashSeed((gstar.seed ^ Math.imul(p.index + 1, 0x2f6b8d3b) ^ 0xf1e1d) >>> 0));
  const rand = (a, b) => a + (b - a) * rng();
  const zi = (gstar.zone || 3) - 1, R = FIELD.rich;
  const origin = p.origin || 'primordial';
  const rich = R.zone[zi] * (R.star[star.type.key] || 1) * (gstar.bh ? 1 + R.bh * gstar.bh.index : 1);
  const fieldName = p.name + ' · ' + FIELD_NAMES[origin].toLowerCase();
  // Имена крупных астероидов — слоги, как у звёзд (galaxy-gen.js uniqueStarName), без номера.
  const syl = ['Ве', 'Ста', 'Пал', 'Ла', 'Ги', 'Ю', 'Но', 'Це', 'Ре', 'Ир', 'Ида', 'Эр', 'Ос', 'Та', 'Ми', 'Кор', 'Ан', 'Тэ', 'Вар', 'Ли', 'Дар'];
  const used = new Set();
  const nameOf = () => { for (;;) { let n = ''; for (let i = 2 + (rng() < 0.4 ? 1 : 0); i > 0; i--) n += syl[Math.floor(rng() * syl.length)];
    n = n[0] + n.slice(1).toLowerCase(); if (!used.has(n)) { used.add(n); return n; } } };
  const W = FIELD.big.w; let x = rng() * W.reduce((a, v) => a + v, 0), nBig = 1;
  for (let k = 0; k < W.length; k++) { if ((x -= W[k]) < 0) { nBig = k + 1; break; } }
  const field = { origin, rich, name: fieldName, desc: FIELD_DESC[origin] };
  // Первый крупный — само тело поля: имя и размер (рисуется заметно крупнее камней пояса).
  Object.assign(p, { field, fieldName, kindName: 'Крупный астероид', bigName: nameOf() });
  p.name = p.bigName + ' (' + p.name + ')';
  p.r = rand(...FIELD.big.r); p.orbitR = p.r * 1.2 + 1.5;
  p.moons = [];
  for (let k = 0; k < nBig - 1; k++) {
    const dphi = (k % 2 ? -1 : 1) * (0.5 + k * 0.45 + rand(0, 0.3));     // по орбите поля, в стороне от первого
    const nm = nameOf(), r = rand(...FIELD.big.r) * 0.85;
    p.moons.push({
      index: moonIndex(p.index, k), moonOf: p.index, moonNo: k, inBelt: true, origin, field,
      name: nm + ' (' + star.name + ')', kindName: 'Крупный астероид', type: 'asteroid', diameter: 0.25, hexRadius: 1,
      a: p.a + rand(-0.4, 0.4) * (p.beltHalfWidth || 1), d: p.d, phase: p.phase + dphi, omega: p.omega, period: p.period, tempK: p.tempK,
      ma: 2 * p.a * Math.sin(Math.abs(dphi) / 2),
      r, clearR: r * 2, orbitR: r * 1.2 + 1.5,
      radiusKm: p.radiusKm, massE: p.massE, gSurf: p.gSurf, mu: p.mu, rReal: p.rReal,
      habitable: false, life: 'none', composition: p.composition,
    });
  }
  // Сектора — 12 равных дуг поля; движутся вместе с камнями пояса (0,9 угловой скорости, как на карте).
  const ice = p.d >= 1.7, RS = FIELD.res[origin], n = FIELD.sectors;
  p.sectors = [];
  for (let k = 0; k < n; k++) {
    const probs = {};
    for (const key in RS) {
      const r = RS[key];
      if (r.ice && !ice) continue;
      probs[key] = { p: Math.min(1, r.p * rand(0.6, 1.4)), v: [Math.max(1, Math.round(r.v[0] * rich)), Math.max(1, Math.round(r.v[1] * rich))] };
    }
    // Нижний порог улова (FIELD.floor, решение 2026-12-11) — без бросков rng.
    const ex = r => r ? r.p * (r.v[0] + r.v[1]) / 2 : 0;
    for (const key in FIELD.floor || {}) {
      const f = FIELD.floor[key], fv = [Math.max(1, Math.round(f.v[0] * rich)), Math.max(1, Math.round(f.v[1] * rich))];
      if (ex(probs[key]) < f.p * (fv[0] + fv[1]) / 2) probs[key] = { p: f.p, v: fv };
    }
    const dphi = (k + 0.5) * 2 * Math.PI / n;
    p.sectors.push({
      index: sectorIndex(p.index, k), sector: true, sectorNo: k, moonOf: p.index, origin, field, probs,
      name: p.fieldName + ' · сектор ' + (k + 1), kindName: 'Сектор поля астероидов', type: 'asteroid', hexRadius: 0,
      a: p.a, d: p.d, phase: p.phase + dphi, omega: p.omega * 0.9, period: p.period, tempK: p.tempK,
      ma: 2 * p.a * Math.sin(Math.abs(dphi) / 2),
      r: 0, clearR: 0, orbitR: 2, mu: 0, rReal: 0, massE: 0, radiusKm: 0, gSurf: 0,
      habitable: false, life: 'none', composition: [],
    });
  }
}

// Положение тела в системе в момент t: у планеты — круговая орбита вокруг звезды, у луны — круговая
// орбита вокруг своей планеты (ma, mphase, momega). Одна функция для карты, полёта и авторейсов.
function bodyPos(sys, b, t) {
  const P = onStarOrbit(b) ? b : parentBody(sys, b);
  const ang = P.phase + P.omega * t;
  const x = Math.cos(ang) * P.a, y = Math.sin(ang) * P.a;
  if (b === P) return { x, y };
  const m = b.mphase + b.momega * t;
  return { x: x + Math.cos(m) * b.ma, y: y + Math.sin(m) * b.ma };
}
function bodyVel(sys, b, t) {
  const P = onStarOrbit(b) ? b : parentBody(sys, b);
  const ang = P.phase + P.omega * t;
  const vx = -Math.sin(ang) * P.a * P.omega, vy = Math.cos(ang) * P.a * P.omega;
  if (b === P) return { x: vx, y: vy };
  const m = b.mphase + b.momega * t;
  return { x: vx - Math.sin(m) * b.ma * b.momega, y: vy + Math.cos(m) * b.ma * b.momega };
}

// Кометы и метеорные потоки системы. Детерминированы от seed звезды (а значит — от seed галактики)
// СВОИМ rng: броски планет не сдвигаются, мир прежний. Число малых тел — SMALL_BODIES.min…max:
// чем ближе звезда к центру галактики, тем больше (у края ~min, у шара хаоса ~max, ±SMALL_BODIES.jitter).
// Орбиты — кеплеровы эллипсы вокруг звезды (μ = MU_SUN × масса): a — большая полуось, e —
// эксцентриситет, w — угол перицентра, m0 — средняя аномалия при t = 0, dir — +1 против часовой, −1 по ней.
// Кометы: перицентр у звезды, афелий — не дальше края системы (пользователь). Время малых тел
// ускорено в SMALL_BODIES.timeK раз — иначе они почти стоят (на них корабль и планеты не завязаны).
// СИСТЕМА-ДОНОР ТЕРЯЕТ МАЛЫЕ ТЕЛА (решение пользователя 2026-12-13: «если чёрная дыра поглощает систему, астероидов и
// комет там меньше — они втянутся быстрее, если это верно физически»). Физически так: приливное поле дыры первыми
// срывает слабее всего связанные тела — кометы на вытянутых орбитах, уходящих к краю системы, и их потоки; пояс
// астероидов связан крепче и редеет медленнее (это — только рисунок камней, BH_STRIP.belt в system.js; поля и сектора
// с сырьём не тронуты). Доля оставшихся = 1 − BH_STRIP × индекс донора. Отбрасываются ПОСЛЕДНИЕ — бросков rng нет.
function bhStrip(gstar, sb) {
  if (!gstar.bh) return sb;
  const keep = k => Math.max(0, 1 - k * gstar.bh.index);
  const nC = Math.round(sb.comets.length * keep(BH_STRIP.comets)), nS = Math.round(sb.streams.length * keep(BH_STRIP.streams));
  const comets = sb.comets.slice(0, nC);
  const streams = sb.streams.slice(0, nS).map(o => (o.parent != null && o.parent >= nC ? Object.assign({}, o, { parent: null }) : o));
  return { comets, streams };
}
function generateSmallBodies(gstar, star) {
  const rng = mulberry32(hashSeed(gstar.seed) ^ 0xc0e75);
  const rand = (x, y) => x + (y - x) * rng();
  const SB = SMALL_BODIES, R = SYSTEM_RADIUS;
  const t = Math.max(0, Math.min(1, 1 - (gstar.r - GALAXY.chaosR) / (GALAXY_RADIUS_KPC - GALAXY.chaosR)));
  const n = Math.max(SB.min, Math.min(SB.max, Math.round(SB.min + (SB.max - SB.min) * t + rand(-SB.jitter, SB.jitter))));
  const mu = MU_SUN * star.mass;
  const orbit = (q, Q, retro) => {
    const A = (q + Q) / 2, e = (Q - q) / (Q + q);
    return { a: A, e, w: rand(0, 2 * Math.PI), m0: rand(0, 2 * Math.PI), dir: rng() < retro ? -1 : 1,
      n: Math.sqrt(mu / (A * A * A)) * SB.timeK }; // средняя угловая скорость, рад/с (× ускорение времени малых тел)
  };
  const comets = [], streams = [];
  let nC = 0;
  for (let i = 0; i < n; i++) if (rng() < SB.cometShare) nC++;
  for (let i = 0; i < nC; i++) {
    const q = AU * rand(0.3, 6) * Math.sqrt(star.lum) + star.radius * 3; // перицентр — у звезды
    // Афелий — не дальше края системы, чаще короткие орбиты (как кометы семейства Юпитера):
    // 6…100 % от (радиус системы + SMALL_BODIES.over), то есть 4…70 а. е.: квадрат броска сдвигает к
    // малым (пользователь: «короче орбиты»). 2026-12-09 система сжата с 250 до 50 а. е. — кометы вместе
    // с ней (было 15…250), и им разрешено уходить за границу до 20 а. е. (слово пользователя: «чуть
    // выходить за пределы границ системы на 10–20 а. е.»). Потоки, лежащие на орбите кометы, — тоже.
    const Qmax = R + SB.over * AU;
    const o = orbit(q, Math.min(Qmax, Math.max(q * 1.5, Qmax * (0.06 + 0.94 * rng() ** 2))), 0.3); // кометы бывают обратными
    comets.push({ ...o, name: 'Комета ' + gstar.name.slice(0, 3).toUpperCase() + '-' + (i + 1), nucleus: rand(1.6, 2.8) });
  }
  // Метеорные потоки — ленты вдоль орбиты, как в жизни (пользователь выбрал все 4 пункта):
  //  1) частицы — по дуге орбиты длиной arc (доля оборота), лента изгибается по эллипсу;
  //  2) у «головы» (место кометы-родителя / средняя аномалия m0) гуще; молодые — узкие, 2–4 нитки
  //     (каждая — от своего прохода кометы), старые — длинные широкие, вплоть до кольца;
  //  3) часть потоков лежит на орбите кометы системы (parent) и тянется за ней, остальные — «сироты»;
  //  4) частицы медленно текут вдоль ленты (system.js).
  // age 0 — молодой, 1 — старый; width — полуширина ленты, мировые ед. Частицы строит экран системы
  // из seed (их тысячи, а генератор проходит всю галактику).
  const free = comets.map((c, i) => i);
  for (let i = nC; i < n; i++) {
    let o, parent = null;
    if (free.length && rng() < SB.parentShare) {
      parent = free.splice(Math.floor(rng() * free.length), 1)[0];
      const c = comets[parent];
      o = { a: c.a, e: c.e, w: c.w, m0: c.m0, dir: c.dir, n: c.n };
      // ПОТОК НЕ ЗА КРАЙ СИСТЕМЫ (слово пользователя 2026-12-30: «длина по пути и не за край»): комете можно уходить за край на SMALL_BODIES.over, её потоку — нет:
      // перицентр тот же, апоцентр — не дальше края (средняя скорость — по новой орбите)
      const q0 = c.a * (1 - c.e), Q0 = c.a * (1 + c.e);
      if (Q0 > R) { const A = (q0 + R) / 2; Object.assign(o, { a: A, e: (R - q0) / (R + q0), n: Math.sqrt(mu / (A * A * A)) * SB.timeK }); }
    } else {
      // ДЛИННЫЕ ОРБИТЫ ПО ВСЕЙ СИСТЕМЕ (слова пользователя 2026-12-26: «потоки… сильно концентрированы у планет и звезды, при этом большая
      // часть системы пустая»; «задай потокам длинные орбиты»): перицентр — от 0,4 а. е. до STREAM_ORBIT.qMax радиуса, равномерно по площади
      // (корень броска), апоцентр — дальше на STREAM_ORBIT.span радиуса, не дальше края системы. Бросков столько
      // же, сколько было, — кометы и остальной мир не сдвигаются.
      const q = 0.4 * AU + (STREAM_ORBIT.qMax * R - 0.4 * AU) * Math.sqrt(rng());
      o = orbit(q, Math.min(R, q + rand(STREAM_ORBIT.span[0] * R, STREAM_ORBIT.span[1] * R)), 0.15);
    }
    const age = rng();
    streams.push({
      ...o, parent, age,
      arc: age < 0.5 ? rand(0.02, 0.08) : rand(STREAM_ORBIT.oldArc[0], STREAM_ORBIT.oldArc[1]),   // доля оборота (старые — не длиннее четверти орбиты)
      width: (age < 0.5 ? rand(20, 60) : rand(60, 200)),            // полуширина, мировые ед.
      strands: age < 0.5 ? 2 + Math.floor(rng() * 3) : 1,
      seed: Math.floor(rng() * 4294967296),
    });
    // и лентой целиком внутри края: апоцентр — не дальше края минус размах ленты поперёк (нити и разброс, расширение к хвосту × 1,4 — как rangeOf в
    // streams.js), перицентр тот же
    { const S = streams[streams.length - 1], q0 = S.a * (1 - S.e), Qc = R - S.width * ((S.strands > 1 ? (S.strands - 1) / 2 * 0.7 + 0.18 : 0.6) * 1.4 + 0.5);
      if (S.a * (1 + S.e) > Qc && Qc > q0) { const A = (q0 + Qc) / 2; Object.assign(S, { a: A, e: (Qc - q0) / (Qc + q0), n: Math.sqrt(mu / (A * A * A)) * SB.timeK }); } }
  }
  return { comets, streams };
}

// ВСЕ ПЛАНЕТЫ — ВНУТРИ СИСТЕМЫ (решение пользователя 2026-12-09: система сжата до 50 а. е., «планеты,
// что вышли за пределы, нужно пересчитать, чтоб все помещались»). Орбиты, тип и жизнь уже выбраны
// циклом generateSystem — здесь ни одного броска rng, поэтому остальной мир не сдвигается. Системе,
// чья последняя орбита дальше PLANET_MAX_A × радиус, поджимаем ВНЕШНЮЮ часть: планеты не дальше
// половины предела остаются на месте (пояс жизни и ближние миры не трогаем), дальше — сжатие в
// логарифме расстояния (соотношения соседних орбит сохраняются как степень), последняя — ровно на
// пределе. Затем те же зазоры, что в цикле (тело и орбита парковки соседей, место под пояс). Период,
// температура и d пересчитываются от новой орбиты; тип планеты остаётся прежним. Галактика #1:
// 534 системы из 6000, в основном у голубых звёзд.
function fitOrbits(planets, star, sqrtL) {
  const L = PLANET_MAX_A * SYSTEM_RADIUS, n = planets.length;
  if (planets[n - 1].a <= L) return;
  const gap = (prev, p) => prev.clearR + (p.r * 2 + 8) + 10 +
    ((p.type === 'asteroid' || prev.type === 'asteroid') ? 2 * Math.max(6, p.a * 0.06) : 0);
  let k = 0;
  while (k + 1 < n && planets[k + 1].a <= L / 2) k++;
  const K = planets[k].a, s = Math.log(L / K) / Math.log(planets[n - 1].a / K);
  for (let i = k + 1; i < n; i++) planets[i].a = K * Math.pow(planets[i].a / K, s);
  for (let i = k + 1; i < n; i++) planets[i].a = Math.max(planets[i].a, planets[i - 1].a + gap(planets[i - 1], planets[i]));
  if (planets[n - 1].a > L) {
    planets[n - 1].a = L;
    for (let i = n - 2; i > k; i--) planets[i].a = Math.min(planets[i].a, planets[i + 1].a - gap(planets[i], planets[i + 1]));
  }
  for (let i = k + 1; i < n; i++) {
    const p = planets[i];
    p.d = p.a / (AU * sqrtL);
    p.period = 240 * Math.pow(p.a / AU, 1.5) / Math.sqrt(star.mass) * ORBIT_SLOW;
    p.omega = (Math.PI * 2) / p.period;
    p.tempK = Math.round(278 * Math.pow(star.lum, 0.25) / Math.sqrt(p.a / AU));
  }
}

// ЗВЕЗДА КРУПНЕЕ ПЛАНЕТ, ОРБИТЫ ЧУТЬ ДАЛЬШЕ (слова пользователя 2026-12-19: «сейчас планеты больше солнца — я бы увеличил звёзды, а
// орбиты чуть сдвинул, сохранив размер системы»; «если двигать, то так, чтоб ничего не сломалось и всё осталось так же, только
// расстояния изменятся»). ПОСЛЕ генерации и fitOrbits, без бросков rng: радиус звезды × STAR_GROW.k (не меньше STAR_GROW.min —
// крупнейшая планета рисуется радиусом до 12), запретная зона — от нового радиуса; орбиты сдвигаются наружу на 3 × прирост радиуса у
// звезды и тем меньше, чем дальше (последняя — у предела PLANET_MAX_A, размер системы прежний). Тип, жизнь, d и tempK планеты НЕ
// пересчитываются — от них условия, поверхность и ресурсы, мир остаётся прежним; меняются только расстояния (и период — от новой
// орбиты). До генерации радиус трогать нельзя: от него первая орбита, а от орбиты — d и тип планеты.
function growStar(planets, star) {
  const R0 = star.radius, R1 = Math.max(STAR_GROW.k * R0, STAR_GROW.min);
  if (!(R1 > R0)) return;
  star.radius = R1; star.excl = R1 * 1.7;
  const L = PLANET_MAX_A * SYSTEM_RADIUS, D = 3 * (R1 - R0);
  for (const p of planets) p.a += D * Math.max(0, 1 - p.a / L);
  // ЯДРО У САМОЙ ЗВЕЗДЫ (слово пользователя 2026-12-19: «можно чуть придвинуть, чтоб на эти планеты трудно было садиться из-за
  // радиации»): первая планета-ядро (звезда сорвала с неё поверхность) — на STAR_GROW.core × запретная зона + её орбита стоянки,
  // корабль на стоянке вне запретной зоны. Только ближе, не дальше; условия ядра — по прежнему d.
  const p0 = planets[0];
  if (p0 && p0.type === 'core') p0.a = Math.min(p0.a, star.excl * STAR_GROW.core + p0.orbitR);
  for (const p of planets) {
    p.period = 240 * Math.pow(p.a / AU, 1.5) / Math.sqrt(star.mass) * ORBIT_SLOW;
    p.omega = (Math.PI * 2) / p.period;
  }
}

// ОРБИТЫ ПО ВСЕЙ СИСТЕМЕ (слово пользователя 2026-12-28 «раздвинуть»): после growStar, без бросков rng. Одна и та же кривая у всех
// систем: порядок планет прежний, предел PLANET_MAX_A — на месте. Тип, жизнь, d и tempK НЕ пересчитываются — от них условия,
// поверхность и ресурсы. Первое ядро остаётся у самой звезды (growStar). orbitWas — обратный перевод: «солнечное» расстояние точки,
// от которого считаются излучение (starRadiationAt) и температура дальней станции, — так они сходятся с условиями планеты рядом.
const orbitSpread = a => { const L = PLANET_MAX_A * SYSTEM_RADIUS; return L * Math.pow(a / L, ORBIT_SPREAD); };
const orbitWas = a => { const L = PLANET_MAX_A * SYSTEM_RADIUS; return L * Math.pow(a / L, 1 / ORBIT_SPREAD); };
function spreadOrbits(planets, star) {
  planets.forEach((p, i) => {
    if (i === 0 && p.type === 'core') return;
    p.a = orbitSpread(p.a);
    p.period = 240 * Math.pow(p.a / AU, 1.5) / Math.sqrt(star.mass) * ORBIT_SLOW;
    p.omega = (Math.PI * 2) / p.period;
  });
}

// Положение тела на кеплеровой орбите в момент t: уравнение Кеплера E − e·sinE = M методом Ньютона.
// M приводится к 0…2π (найдено 2026-12-30, жалоба пользователя «комета мельтешит»): время экрана системы теперь от общей эпохи (simT ≈ 3·10⁷ с), M — десятки
// тысяч радиан, и у вытянутых орбит (e > 0,8, старт с π) 12 шагов Ньютона не сходились — комета прыгала до двух полуосей за кадр (4 426 комет, после — 0,0006)
function keplerPos(o, t) {
  const M0 = o.m0 + o.dir * o.n * t, M = ((M0 % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  let E = o.e > 0.8 ? Math.PI : M;
  for (let k = 0; k < 12; k++) E -= (E - o.e * Math.sin(E) - M) / (1 - o.e * Math.cos(E));
  const x = o.a * (Math.cos(E) - o.e), y = o.a * Math.sqrt(1 - o.e * o.e) * Math.sin(E);
  const c = Math.cos(o.w), sn = Math.sin(o.w);
  return { x: x * c - y * sn, y: x * sn + y * c };
}

// Настоящие числа планеты (PLANET_REAL): радиус, км; масса, M⊕; поверхностная g, м/с²;
// μ и радиус в мировых единицах — для гравитации корабля. Нарисована планета крупнее (p.r).
function planetPhysics(type, diameter) {
  const R = PLANET_REAL[type], d = PLANET_DIAMETER[type];
  const t = Math.max(0, Math.min(1, (diameter - d[0]) / (d[1] - d[0])));
  const km = R.km[0] + (R.km[1] - R.km[0]) * t;
  const massE = R.massE ? R.massE[0] + (R.massE[1] - R.massE[0]) * t : (km / 6371) ** 3 * R.rho / 5.51;
  return {
    radiusKm: Math.round(km), massE, gSurf: 9.81 * massE / (km / 6371) ** 2,
    mu: MU_SUN * massE / EARTHS_PER_SUN, rReal: km / KM_PER_UNIT,
  };
}

// Состав планеты, единиц массы на 100 единиц массы планеты. Каждый ресурс считается
// НЕЗАВИСИМО от остальных (прямое требование пользователя — один не влияет на другой):
//   значение = (база + поправка звезды, не ниже 0) × множитель зоны × множитель жизни (только биомасса);
//   база 0 → ресурса нет вовсе, поправка звезды его не создаёт;
//   у донора чёрной дыры (bhIndex > 0) — ещё × (1 + (BH_EFFECT − 1) × bhIndex).
// Сумма ≤ 100 обеспечивается САМОЙ таблицей (база, поправки, множители), а не формулой:
// перебор сумм по всем сочетаниям — страница table-check.html. Остаток до 100 — пустая порода.
// Каждый ресурс возвращается вместе со слагаемыми — карточка показывает, откуда число.
// МНОЖИТЕЛЬ ЗОНЫ — НЕПРЕРЫВНАЯ ФУНКЦИЯ РАССТОЯНИЯ ДО ЦЕНТРА, а не пять ступенек.
// Решение пользователя: «формула от центра галактики до звезды лучше, чем чёткие значения —
// тогда каждая звезда по ресурсам станет уникальнее в силу разной удалённости».
//
// Числа пользователя (GALAXY_ZONES) становятся ОПОРНЫМИ ТОЧКАМИ в серединах своих колец:
// зона 5 (центр) — на 1,5 кпк, зона 1 (край) — на 13,5 кпк. Между точками линейная
// интерполяция, за крайними — крайнее значение. Поэтому в серединах колец всё ровно как в его
// таблице, средние по зонам почти не меняются, а предел суммы 100 не нарушается: новых
// экстремумов интерполяция не создаёт, значения лежат МЕЖДУ опорными.
//
// ZONE_GAIN — ручка «рост и падение»: 1 — ровно таблица пользователя, 0 — плоско (зоны не
// влияют), 2 — вдвое круче. Считается как отклонение от среднего по ресурсу, поэтому нули
// (ресурса в этой части галактики нет вовсе) остаются нулями.
const ZONE_GAIN = 1;
const ZONE_POINTS = GALAXY_ZONES
  .map(z => ({ r: GALAXY_RADIUS_KPC * (GALAXY_ZONES.length - z.n + 0.5) / GALAXY_ZONES.length, mult: z.mult }))
  .sort((a, b) => a.r - b.r); // от центра к краю
const ZONE_MEAN = RESOURCES_OLD.map((r, i) => ZONE_POINTS.reduce((a, p) => a + p.mult[i], 0) / ZONE_POINTS.length);

function zoneMultAt(rKpc, i) {
  const P = ZONE_POINTS;
  let v;
  if (rKpc <= P[0].r) v = P[0].mult[i];
  else if (rKpc >= P[P.length - 1].r) v = P[P.length - 1].mult[i];
  else {
    let k = 0;
    while (k < P.length - 2 && rKpc > P[k + 1].r) k++;
    const t = (rKpc - P[k].r) / (P[k + 1].r - P[k].r);
    v = P[k].mult[i] + (P[k + 1].mult[i] - P[k].mult[i]) * t;
  }
  if (ZONE_GAIN !== 1) v = ZONE_MEAN[i] + (v - ZONE_MEAN[i]) * ZONE_GAIN;
  return Math.max(0, v);
}

// rKpc — расстояние звезды от центра галактики. Если не передано (инструменты, что считают по
// сочетаниям зон), берётся ступенчатый множитель зоны, как раньше.
// УСТАРЕЛО: состав по старой таблице 12 ресурсов. Ресурсы на гексах из него больше не берутся
// (surface.js, RES_DIST); его ещё читают радиация планеты (изотопы) и экономика колонии (флора).
function composition(typeKey, starType, zone, lifeKey, bhIndex = 0, rKpc = null) {
  const T = PLANET_TYPES[typeKey], L = LIFE_STATES[lifeKey];
  return RESOURCES_OLD.map((r, i) => {
    const base = T.base[i], mod = starType.mod[i];
    const zm = rKpc == null ? zone.mult[i] : zoneMultAt(rKpc, i);
    const bi = BIOMASS.indexOf(r.key);
    const lm = bi >= 0 ? L.mult[bi] : 1;
    const bm = 1 + (BH_EFFECT[i] - 1) * bhIndex;
    const value = base > 0 ? Math.round(Math.max(0, base + mod) * zm * lm * bm * 100) / 100 : 0;
    return { key: r.key, bio: bi >= 0, value, base, mod, zoneMult: zm, lifeMult: bi >= 0 ? lm : null, bhMult: bhIndex ? bm : null };
  });
}

// ---------- АНТИМАТЕРИЯ В КАНАЛЕ ЧЁРНОЙ ДЫРЫ (ТЗ §5.2, решение пользователя 2026-12-13) ----------
// Канал — та же кривая, что рисует поток донор → дыра (bhChannel): от звезды на 1,8 радиуса системы к дыре, с изгибом.
// Сгустки рождаются В ПУСТОТЕ на ОДИН такт (10 минут) и исчезают; в следующий такт — новые. Всё из seed звезды и номера
// такта своим rng (мир не сдвигается), поэтому одинаково у всех игроков и на всех экранах.
// Координаты — мировые единицы системы, центр — звезда. Что уже подобрано, хранит World.amTaken.
function bhChannel(gstar, stars, radius) {
  if (!gstar.bh) return null;
  const b = stars[gstar.bh.id];
  const ang = Math.atan2(b.y - gstar.y, b.x - gstar.x), L = radius * 1.8;
  const q = { x: Math.cos(ang) * L, y: Math.sin(ang) * L };
  const m = { x: q.x / 2 - Math.sin(ang) * L * 0.22, y: q.y / 2 + Math.cos(ang) * L * 0.22 };
  const at = t => { const u = 1 - t; return { x: 2 * u * t * m.x + t * t * q.x, y: 2 * u * t * m.y + t * t * q.y }; };
  const tan = t => { const u = 1 - t; let dx = 2 * u * m.x + 2 * t * (q.x - m.x), dy = 2 * u * m.y + 2 * t * (q.y - m.y); const l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l }; };
  return { ang, L, m, q, at, tan };
}
// МЕСТО — В ПОЯСЕ ПЛАНЕТ (решение пользователя 2026-12-13: «антиматерия должна появляться в поясе планет, не за пределами
// дальней орбиты, и чем ближе к поясу жизни, тем больше концентрация — чтоб мотивировать игрока уворачиваться от потоков
// планет и потока солнца, которые в будущем будут наносить урон»): радиус — гаусс в логарифме вокруг середины пояса жизни
// (d = 1,1, как у habitable 0,8…1,4: d = а. е. ÷ √светимости), σ = 0,45 по ln; не ближе двух запретных радиусов звезды и
// не дальше последней орбиты планеты; угол — любой. Радиус растянут той же кривой, что орбиты (orbitSpread). Число за такт — по редкости (ANTIMATTER.perTick × индекс).
function antimatterAt(gstar, sys, tick) {
  const amK = gstar.bh ? gstar.bh.index : gstar.am || 0; if (!(amK > 0)) return [];
  const rng = mulberry32(hashSeed((gstar.seed ^ Math.imul(tick | 0, 0x2c1b3c6d) ^ 0x7a17) >>> 0));
  const lum = sys.star.lum, hz = 1.1 * AU * Math.sqrt(lum);
  const rMin = Math.max(2 * (sys.star.excl || 0), 0.15 * AU), rMax = Math.max(rMin * 1.5, sys.outer);
  let left = Math.round(ANTIMATTER.perTick * amK);
  const out = [];
  for (let i = 0; left > 0 && i < 400; i++) {
    const [a, b] = ANTIMATTER.clump;
    const q = Math.min(left, a + Math.floor(rng() * (b - a + 1)));
    const g = (rng() + rng() + rng() + rng() - 2) * Math.sqrt(3);             // ≈ гаусс, σ = 1
    const r = Math.max(rMin, Math.min(rMax, orbitSpread(hz * Math.exp(ANTIMATTER.sigmaLn * g))));
    const an = rng() * Math.PI * 2;
    left -= q;
    out.push({ id: i, x: Math.cos(an) * r, y: Math.sin(an) * r, q, ph: rng() });
  }
  return out;
}
