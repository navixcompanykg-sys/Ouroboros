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

// gstar — звезда из generateGalaxy: тип, имя, зона и seed уже заданы галактикой.
function generateSystem(gstar) {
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
  let hasBelt = false;
  const letters = 'bcdefghijk';

  for (let i = 0; i < count; i++) {
    const d = a / (AU * sqrtL);
    let type;
    if (d < 0.55) type = chance(0.3) ? 'core' : 'hot';
    else if (d < 1.7) type = d > 1.3 && chance(0.3) ? 'cold' : 'rocky';
    else if (d < 3.5 && !hasBelt && chance(0.4)) { type = 'asteroid'; hasBelt = true; }
    else if (d < 3.5) type = chance(0.45) ? 'gas' : 'cold';
    else type = chance(0.6) ? 'gas' : 'cold';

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
    const period = 240 * Math.pow(a / AU, 1.5) / Math.sqrt(star.mass);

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
      index: i,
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

  // Пояс астероидов — полоса вокруг орбиты крупнейшего астероида. Её полуширина
  // ограничена зазором до соседних планет (с их телом и орбитой парковки корабля),
  // чтобы пояс никогда не ложился на чужую орбиту. Не больше 9% радиуса орбиты.
  const belt = planets.find(p => p.type === 'asteroid');
  if (belt) {
    let room = belt.a * 0.09;
    for (const p of planets) {
      if (p === belt) continue;
      const gap = Math.abs(p.a - belt.a) - p.r - p.clearR - belt.clearR;
      room = Math.min(room, gap * 0.8);
    }
    belt.beltHalfWidth = Math.max(1, room);
  }

  const outer = planets[planets.length - 1].a; // последняя орбита; граница системы — SYSTEM_RADIUS у всех
  const { comets, streams } = generateSmallBodies(gstar, star);
  return { seed: gstar.seed, gstar, star, planets, galR, galAngle, zone, outer, radius: SYSTEM_RADIUS, comets, streams };
}

// Кометы и метеорные потоки системы. Детерминированы от seed звезды (а значит — от seed галактики)
// СВОИМ rng: броски планет не сдвигаются, мир прежний. Число малых тел — SMALL_BODIES.min…max:
// чем ближе звезда к центру галактики, тем больше (у края ~min, у шара хаоса ~max, ±SMALL_BODIES.jitter).
// Орбиты — кеплеровы эллипсы вокруг звезды (μ = MU_SUN × масса): a — большая полуось, e —
// эксцентриситет, w — угол перицентра, m0 — средняя аномалия при t = 0, dir — +1 против часовой, −1 по ней.
// Кометы: перицентр у звезды, афелий — не дальше края системы (пользователь). Время малых тел
// ускорено в SMALL_BODIES.timeK раз — иначе они почти стоят (на них корабль и планеты не завязаны).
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
    } else {
      // Доли радиуса системы (при 250 а. е. было 0,4…30 и +2…60 а. е.; сжато вместе с системой).
      const q = rand(0.4 * AU, 0.12 * R);
      o = orbit(q, Math.min(R, q + rand(0.4 * AU, 0.24 * R)), 0.15);
    }
    const age = rng();
    streams.push({
      ...o, parent, age,
      arc: age < 0.5 ? rand(0.02, 0.08) : rand(0.25, 1),          // доля оборота
      width: (age < 0.5 ? rand(20, 60) : rand(60, 200)),            // полуширина, мировые ед.
      strands: age < 0.5 ? 2 + Math.floor(rng() * 3) : 1,
      seed: Math.floor(rng() * 4294967296),
    });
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
    p.period = 240 * Math.pow(p.a / AU, 1.5) / Math.sqrt(star.mass);
    p.omega = (Math.PI * 2) / p.period;
    p.tempK = Math.round(278 * Math.pow(star.lum, 0.25) / Math.sqrt(p.a / AU));
  }
}

// Положение тела на кеплеровой орбите в момент t: уравнение Кеплера E − e·sinE = M методом Ньютона.
function keplerPos(o, t) {
  const M = o.m0 + o.dir * o.n * t;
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
