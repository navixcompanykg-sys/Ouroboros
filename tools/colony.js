// Прогон экономики колонии — НАСТОЯЩИМ кодом игры. Сценарий пользователя: корабль с 10
// колонистами, шахтёрским оборудованием и стартовым сырьём в трюме садится на планету и
// поднимает колонию с нуля. Такт — 10 РЕАЛЬНЫХ минут, содержание зданий раз в час (ТЗ §8.7).
//
// ЗДЕСЬ НЕТ СВОЕЙ ЭКОНОМИКИ. Числа, формулы и правила берутся из js/colony.js, цены — из
// data/prices.json (их ведёт пользователь на prices.html), таблица компонентов — из
// data/parts.json. Раньше инструмент считал всё сам, второй реализацией, и неизбежно отставал
// от игры: к ноябрю у него остались цены вида «шахта 800 силикатов», содержание шахт сырьём и
// энергия без водорода — то есть прогон показывал экономику, которой в игре давно нет
// (docs/Уроки.md §3: второй реализации расчёта не заводить).
//
// Своё у инструмента ровно одно — ИГРОК: в каком порядке он строит, на какие гексы ставит шахты,
// куда гоняет корабль и когда разгружает трюм. Это и есть предмет прогона, всё помечено ИГРОК.
//
// Запуск:
//   node tools/colony.js                     — прогон на стартовой планете игрока
//   node tools/colony.js --star=333 --planet=2
//   node tools/colony.js --spread --n=60     — разброс по обитаемым планетам галактики #1
//   node tools/colony.js --up=2              — всё содержание (сырьё и энергия) ×2: поиск порога
//   node tools/colony.js --sub               — ИГРОК вкладывает излишки в колонии-снабженцы
//                                              (ТЗ §8.31): основывает их и гоняет корабль за
//                                              накопленным. --brief — одна строка итога для
//                                              сравнения, --trace=N — такт за тактом с такта N.
//   node tools/colony.js --route=crypto      — корабль не копает на месте, а ходит авторейсами
//                                              (js/routes.js) за целью: need (путевой лист), crypto, e, s, c, b, value
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

// ───────────────────────── игра в одном контексте ─────────────────────────
// Порядок как на странице: data → gen → galaxy-gen → surface → ships → components → preset → colony.
// World в node нужен только космодрому (Colony.step зовёт World.addShip, когда собран корабль) —
// заглушка складывает такие корабли в массив, чтобы прогон их видел.
// ГАЛАКТИКА ПРОГОНА — --gseed=N (по умолчанию #1, как раньше). Читается до загрузки игры: настоящий
// World (js/world.js, ниже) берёт seed из своего хранилища, а оно в node — заглушка.
const GSEED = +((process.argv.find(x => x.startsWith('--gseed=')) || '').split('=')[1] || 1);
function loadGame() {
  const built = [];
  const ctx = {
    Math, console, Date, JSON, Object, Array, Number, String, Set, Map, isFinite, isNaN,
    parseInt, parseFloat, Infinity, NaN, URLSearchParams,
    location: { search: '' },
    localStorage: { getItem: k => (k === 'ouro.v3' ? JSON.stringify({ g: GSEED }) : null), setItem() {}, removeItem() {} },
    World: {
      // Собранный космодромом корабль сразу во флоте прогона (ctx.__fleet): его водят авторейсы, его видит
      // план флота колонии (Colony.fleetPlan через World.fleet). Номера — с 1000, чтобы не совпасть со стартовыми.
      addShip(name, star, planet) {
        const s = { id: ctx.__nextId++, design: name, star, planet, landed: true, fuel: 1, cargo: {}, pax: 0 };
        (ctx.__built || built).push(s); if (ctx.__fleet) ctx.__fleet.push(s); return s;
      },
      fleet: () => ctx.__fleet || [],
      save() {}, galaxy: () => null, design: () => null,
      // ХОЗЯИН ПЛАНЕТЫ — как World.planetOwner в игре (2026-12-29, слово пользователя «чтоб прогон и тест давали схожие значения»): живые постройки
      // на теле → Colony.colOwner их колонии; колонии — из мира прогона (Colony.setWorld). Без этого прогон не видел запрета стройки на «чужой» планете.
      planetOwner(star, planet) {
        const w = ctx.__wref; if (!w) return null;
        const now = Date.now(); if (!ctx.__own || now - ctx.__ownAt > 2000) { ctx.__own = {}; ctx.__ownAt = now;
          const built = c => c && Array.isArray(c.buildings) && c.buildings.some(b => !b.dead);
          for (const c of (w.colonies && w.colonies()) || []) if (built(c) && c.star != null) ctx.__own[c.star + ':' + c.planet] = ctx.Colony.colOwner(c); }
        if (ctx.__own[star + ':' + planet] !== undefined) return ctx.__own[star + ':' + planet];
        const c = w.colonyAt && w.colonyAt(star, planet);
        return (ctx.__own[star + ':' + planet] = c && Array.isArray(c.buildings) && c.buildings.some(b => !b.dead) ? ctx.Colony.colOwner(c) : null);
      },
    },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ['js/core.js', 'js/data.js', 'js/gen.js', 'js/galaxy-gen.js', 'js/hexsphere.js', 'js/surface.js',
    'js/ships.js', 'js/components.js', 'js/parts-preset.js', 'js/colony.js', 'js/routes.js'])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var ').replace(/^let /gm, 'var '), ctx, { filename: f });
  // НАСТОЯЩИЙ World — под другим именем (RealWorld): из него берутся галактика по seed и правила
  // выбора стартовой звезды и планеты (startStarId, startPlanetIndex) — те же, что сеют игрока и NPC.
  // Имя World занято заглушкой выше: её addShip/fleet нужны космодрому и плану флота в прогоне.
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/world.js'), 'utf8').replace(/^const World = /m, 'var RealWorld = ')
    .replace(/^const /gm, 'var '), ctx, { filename: 'js/world.js' });
  // Колонии NPC (js/npc.js) — отсюда берётся ПРАВИЛО СМЕРТИ колонии (Npc.dead), то же, что в игре.
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/npc.js'), 'utf8').replace(/^const /gm, 'var '), ctx, { filename: 'js/npc.js' });
  ctx.__built = built;
  ctx.__nextId = 1000;
  { const sw = ctx.Colony.setWorld; ctx.Colony.setWorld = w => { ctx.__wref = w; ctx.__own = null; sw(w); }; }   // мир прогона — и для planetOwner
  // Полный журнал колонии в прогоне (в игре он обрезан до 40 записей) — для --detail.
  ctx.__log = [];
  // --notes=ШАБЛОН: журнал держит записи по шаблону и всё о долгах (иначе предел 20 000 забивался в первые сутки)
  const NRE = (process.argv.find(x => x.startsWith('--notes=')) || '').slice(8);
  ctx.__logCap = 20000;
  ctx.COL_LOG_HOOK = (col, text) => { if (ctx.__log.length < ctx.__logCap && (!NRE || new RegExp(NRE + '|Разобрано за долги|не собран').test(text))) ctx.__log.push({ t: col.t, sup: col.role === 'supply', text }); };

  // Таблица компонентов и цены — те же файлы, что читает экран (js/planet-ui.js строки 20–26).
  const tbl = ctx.loadParts(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/parts.json'), 'utf8')));
  ctx.Colony.setHoldUnit(ctx.partParam(tbl, 'cargo', 'capSolid', 1) + ctx.partParam(tbl, 'cargo', 'capGas', 1));
  ctx.Colony.setMasses(tbl);
  const pricesFile = path.join(ROOT, 'data/prices.json');
  if (fs.existsSync(pricesFile)) ctx.Colony.setPrices(JSON.parse(fs.readFileSync(pricesFile, 'utf8')));
  ctx.__tbl = tbl;
  return ctx;
}

const G = loadGame();
const { COL, COL_GROUPS, COL_BUILDING, COL_BUILDINGS, Colony, Ship, Routes } = G;
const galaxy = () => G.RealWorld.galaxy();       // галактика --gseed, одна на весь прогон
const ROUTE_ARG = (process.argv.find(x => x.startsWith('--route=')) || '').split('=')[1] || null;
// --sub — ИГРОК вкладывает излишки в колонии-снабженцы (ТЗ §8.31) и гоняет за накопленным корабль.
const SUB_ON = process.argv.includes('--sub');
const TRACE = +((process.argv.find(x => x.startsWith('--trace=')) || '').split('=')[1] || 0);
const tbl = G.__tbl;
const GROUP_NAME = G.COL_GROUP_NAME;
const GROUPS = COL_GROUPS;

// --food=N — норма еды на жителя за такт (COL.FOOD_PER_POP) — для подбора: сколько съедают люди.
{
  const a = process.argv.find(x => x.startsWith('--food='));
  if (a) COL.FOOD_PER_POP = +a.split('=')[1];
}
// --up=K множит ВСЁ содержание (сырьё и энергию) — так ищется порог рентабельности: цель
// пользователя «рентабельно 20–30 % планет, всё что ниже среднего не рентабельно».
{
  const a = process.argv.find(x => x.startsWith('--up='));
  if (a) { const k = +a.split('=')[1]; for (const B of COL_BUILDINGS) { B.up = (B.up || 0) * k; B.h2 = (B.h2 || 0) * k; } }
}

// ───────────────────────── мир ─────────────────────────
// Стартовая планета игрока — та же, что в игре: жёлтая звезда зоны 1, самая дальняя от центра
// (js/world.js startStarId), первая планета в кольце жизни.
function startStar(gal) {
  // То же правило, что в игре (js/world.js startStarId): дальняя жёлтая звезда окраины, у которой
  // есть обитаемая планета С ЖИЗНЬЮ — без биомассы колония не прокормится.
  const far = gal.stars.filter(s => s.type.key === 'yellow' && s.zone === 1)
    .sort((x, y) => (y.x * y.x + y.y * y.y) - (x.x * x.x + x.y * x.y));
  for (const s of far.slice(0, 400)) {
    const sys = G.generateSystem(s);
    if (sys.planets.some(p => p.habitable && G.PLANET_TYPES[p.type].landable && p.life !== 'none')) return s;
  }
  return far[0] || gal.stars[0];
}
function pickWorld(starId, planetIdx) {
  const gal = galaxy();
  const st = starId != null ? gal.stars[starId] : startStar(gal);
  const sys = G.generateSystem(st);
  const p = planetIdx != null ? G.sysBody(sys, planetIdx)   // номер может быть и луной (ТЗ §5.9)
    : sys.planets.find(x => x.habitable && G.PLANET_TYPES[x.type].landable && x.life !== 'none')
      || sys.planets.find(x => x.habitable && G.PLANET_TYPES[x.type].landable)
      || sys.planets.find(x => G.PLANET_TYPES[x.type].landable);
  return { st, p, surf: G.generateSurface(p, st) };
}

// ───────────────────────── ИГРОК ─────────────────────────
// Гексы под шахты группы — по убыванию ценности. ИГРОК: ценность — сумма, взвешенная редкостью
// (RESOURCE_STATS.avg по галактике), то есть единица сверхплотных дороже десятка силикатов.
// Исключение — энергоносители: там ценность это ЭНЕРГИЯ (содержание × энергоёмкость), колонии
// нужны киловатты, а не коллекция.
// ГЛАВНОЕ: у групп кроме энергоносителей гексы с сырьём 3 УРОВНЯ идут первыми. Без него не
// делается планетарная единица (§8.5), а без неё нет ни ферм, ни майнинг-фермы, ни купола —
// колония умирает от голода посреди полного склада.
// Ранжирование гексов под шахты — то же, что у автостройки (Colony.hexRank, js/colony.js).
const hexRank = (surf, group) => Colony.hexRank(surf, group);

// ИГРОК: порядок стройки. Вынужденный: без генератора колония жжёт только водород, без шахт нет
// сырья, без производства нет планетарных единиц, а купол, фермы и майнинг-ферма стоят по одной.
// Купол, генератор и ферма уже стоят на стартовой планете (Colony.startKit), поэтому в плане
// они идут последними — на других планетах их приходится ставить самому.
const PLAN = ['mine_e', 'mine_s', 'mine_c', 'prod', 'farm', 'mfarm', 'dome', 'gen', 'mine_b'];
const LABEL = k => COL_BUILDING[k].name.toLowerCase();
const LABEL2 = k => COL_BUILDING[k] ? LABEL(k) : k;   // 'camp' — развёртывание лагеря, не здание
const FIX_EVERY = COL.DAY_TICKS;     // ИГРОК: раз в сутки смотрит, чего не хватает, и ставит шахту
const AUTO_HOLD = COL.DAY_TICKS;     // автономность засчитывается только после суток равновесия

// ───────────────────────── прогон ─────────────────────────
// Прогон одной колонии — ГЕНЕРАТОР: отдаёт управление после каждого такта (yield). Так общий мир (--world --shared) ведёт
// все колонии и торговцев такт в такт в одном процессе; simulate — тот же прогон целиком, как раньше.
function simulate(world, ticks, opts = {}) { const g = simulateGen(world, ticks, opts); let x; do { x = g.next(); } while (!x.done); return x.value; }
function* simulateGen(world, ticks, opts = {}) {
  const { st: gstar, p, surf } = world;
  const T0 = 0;                                  // виртуальные часы: такт = COL.TICK_MS
  const nowAt = t => T0 + t * COL.TICK_MS;

  // Колония и стартовый набор — ровно как в игре (js/planet-ui.js: startKit до выгрузки трюма).
  Ship.resetHexLog();                            // журнал снятых гексов — свой у каждого прогона
  // ПРОДОЛЖЕНИЕ ИЗ СНИМКА (--load): колония и корабль берутся как были, часы продолжаются с col.t.
  // Виртуальные часы здесь — чистая функция такта (nowAt = t × TICK_MS), поэтому снимок годится
  // как есть: ship.at и col.t остаются согласованными.
  // Кошелёк игрока общий на все его колонии (ТЗ §8.31), но у КАЖДОГО прогона он свой — иначе
  // 20 колоний посева считались бы одним игроком и делили одну кассу.
  // При продолжении кошелёк берётся из снимка (col.crypto там записан числом): раньше resetPurse(0)
  // шёл первым, и wallet() уже не заводил кошелёк из сохранённого — крипта обнулялась на каждом --load.
  const resume = opts.state || null;
  if (opts.purse) Colony.usePurse(opts.purse);   // общий мир: у колонии свой кошелёк
  Colony.resetPurse(resume ? (resume.purse != null ? resume.purse : +resume.col.crypto || 0) : 0);
  const col = resume ? Colony.wallet(resume.col) : Colony.blank(nowAt(0), gstar.id, p.index);
  if (!resume) {
    // СТАРТ «СТРОЮ САМ» (opts.fresh, ТЗ §8.35, как у игрока и NPC с 2026-12-09): колония пустая,
    // колонисты — пассажиры корабля, весь запас в его трюме; лагерь разворачивает автостройка.
    col.pop = opts.fresh ? 0 : G.START_LOAD.pax;
    col.crypto = COL.CRYPTO_START;      // стартовый капитал игрока — в общий кошелёк
    if (opts.startKit !== false && !opts.fresh) Colony.startKit(col, surf);
  }
  col.auto = true;                               // прогон — это колония на автостройке

  // Корабль игрока — стартовый шаттл с его настоящей загрузкой (js/colony.js START_LOAD).
  const ship = resume ? resume.ship
    : { id: 1, design: G.START_DESIGN, star: gstar.id, planet: p.index, landed: true, at: nowAt(0) };
  if (!resume) {
    Ship.ensureStart(ship);
    if (!opts.fresh) ship.pax = 0;   // колонисты высажены (как в игре, planet-ui found) — иначе экипаж 11 и жизнеобеспечения на 13 тактов
  }
  // ВТОРОЙ КОРАБЛЬ СТАРТА — шаттл снабжения для своей системы (решение пользователя 2026-12-07).
  // --oneship — без него, для сравнения.
  const ship2 = resume ? (resume.ship2 || null) : (argv.includes('--oneship') ? null
    : { id: 2, design: G.SUPPLY_DESIGN, star: gstar.id, planet: p.index, landed: true, at: nowAt(0), fuel: 1, cargo: {}, pax: 0 });
  // Корабли, собранные космодромом (2026-12-08), — в снимке полем more.
  const fleet = [ship, ship2].concat(resume && resume.more ? resume.more : []).filter(Boolean);
  G.__fleet = fleet;
  for (const s of fleet) if (s.id >= G.__nextId) G.__nextId = s.id + 1;
  const shipSt = Ship.stats(tbl, ship);
  if (!resume && !opts.fresh) Ship.unload(ship, col);          // сырьё на склад, пища в запас колонии
  // «Строю сам»: корабль — КОРАБЛЬ КОЛОНИИ (col.ship), как у NPC: с него стройка берёт сырьё, с него
  // Colony.step высаживает колонистов в купола. Отвязывается, когда на борту никого не осталось.
  if (opts.fresh && !resume) col.ship = ship;
  // Где и отчего убывало население (opts.fresh — разбор смертей): такт, сколько, причина, что было на складе.
  const losses = resume && resume.losses ? resume.losses.slice() : [];
  const T1 = resume ? col.t : 0;                 // с какого такта продолжаем

  const rank = {}, used = {};
  for (const g in GROUPS) { rank[g] = hexRank(surf, g); used[g] = new Set(); }
  const taken = () => new Set(col.buildings.map(b => b.q + ',' + b.r));
  const nextHex = (g, want3) => {
    const busy = taken();
    return rank[g].find(h => !used[g].has(h) && !busy.has(h.q + ',' + h.r)
      && (!want3 || (h.res[GROUPS[g][2]] || 0) > 0)) || null;
  };

  const events = [], hist = [];
  const subStat = (resume && resume.subStat) || {};
  let labor = null, labDay = null;   // безработные и пища за последние полные сутки
  // Окружение авторейсов: галактика и поверхности из seed, колония — эта (других у прогона нет).
  const gal = galaxy(), surfs = {};
  // СУБКОЛОНИИ (ТЗ §8.31): в прогоне живут все колонии системы, а не одна. Ключ — «звезда:планета».
  // колонии-снабженцы (вахты), которые основал корабль; в снимке хранятся вместе с колонией (2026-12-08)
  const subs = resume && resume.subs ? resume.subs : {};
  for (const k in subs) Colony.wallet(subs[k]);
  const colAt = (s2, i2) => (s2 === gstar.id && i2 === p.index) ? col : subs[s2 + ':' + i2] || null;
  const surfOf = (s2, i2) => {
    if (surfs[s2 + ':' + i2]) return surfs[s2 + ':' + i2];
    const sf = (pl => pl ? G.generateSurface(pl, gal.stars[s2]) : null)(G.sysBody(G.generateSystem(gal.stars[s2]), i2));
    if (sf && sf.station && sf.host != null) sf.hostSurf = surfOf(s2, sf.host);   // шахта станции берёт газ с гиганта
    return (surfs[s2 + ':' + i2] = sf);
  };
  // МИР ДЛЯ СТАНЦИЙ (ТЗ §8.36): кто где стоит — для порталов, ускорителей, занятых орбит и гексов под постройками.
  Colony.setWorld({ galaxy: () => gal, colonies: () => [col].concat(Object.values(subs)), colonyAt: colAt });
  const routeEnv = {
    galaxy: () => gal,
    surface: surfOf,
    colony: colAt,
    putColony: (s2, i2, c) => { subs[s2 + ':' + i2] = c; },
    advanceColony() {},   // колонии двигает сам прогон, такт за тактом
    placed() {},
  };
  let routeErr = null, routeTrips = 0;
  const supErrSeen = {};
  let auto = null, autoRun = 0, firstUniq = false, shipAt = null;
  const groupStock = g => Colony.inGroup(col, g);
  const planDone = () => PLAN.every(k => col.buildings.some(b => b.kind === k));
  // ВЕХИ ПУТИ К КОСМОДРОМУ (миссия колонии, решение пользователя 2026-11-27): такт, когда достигнута.
  const miles = resume && resume.miles ? Object.assign({}, resume.miles) : {};   // вехи продолжаются из снимка мира
  const PORT = COL_BUILDING.port;
  const mark = (k, ok) => { if (ok && miles[k] == null) miles[k] = col.t; };

  for (let t = T1 + 1; t <= T1 + ticks; t++) {
    if (opts.onTick) opts.onTick({ col, fleet, subs });   // общий мир: свои кошелёк, флот, журнал этой колонии на время такта
    G.__fleet = fleet;
    const now = nowAt(t);
    const live = Colony.live(col);
    // ── ИГРОК: флот, рейсы и копка дома — ТОТ ЖЕ пилот, что у колоний NPC в игре (Npc.pilot, js/npc.js).
    // Своей копии этого поведения у прогона больше нет (2026-12-09). Без --route — без рейсов; с целью,
    // отличной от need, баржа возит недостающую группу, пока не встанет майнинг-ферма.
    if (SUB_ON && ship.route && ship.route.sup) Routes.tick(tbl, [ship], now, routeEnv);
    if (TRACE && t >= TRACE && t <= TRACE + 24) {
      const k0 = Object.keys(subs)[0];
      console.log('  такт ' + t + ' рейс=' + (ship.route ? ship.route.sup + '/' + ship.route.phase : '—')
        + ' трюм=' + JSON.stringify(ship.cargo || {}).slice(0, 90)
        + ' | склад суб=' + (k0 ? JSON.stringify(subs[k0].stock).slice(0, 90) : 'нет')
        + ' | дал=' + (ship.route && ship.route.gave ? JSON.stringify(ship.route.gave).slice(0, 60) : '—'));
    }
    const SL = process.env.STOCKLOG && t >= +process.env.STOCKLOG, slog = w => { if (process.env.TRACE && t >= +process.env.TRACE) G.__trace = m => require('fs').writeSync(2, '  [' + t + ' ' + m + ']\n'); if (process.env.TRACE && t >= +process.env.TRACE) require('fs').writeSync(2, '[TR ' + t + ' ' + w + ' ' + Date.now() % 100000 + ']\n'); if (SL) (G.__pop = G.__pop || []).push('[STK ' + t + ' ' + w + '] рег ' + Math.round(col.stock.regolith || 0) + ' крио ' + Math.round(col.stock.cryo || 0) + ' вода ' + Math.round(col.stock.water || 0) + ' e1 ' + Math.round((col.comp || {}).energy1 || 0) + ' f1 ' + Math.round((col.comp || {}).food1 || 0) + ' трюм-вода ' + Math.round(((col.ship || ship || {}).cargo || {}).water || 0)); };
    slog('начало');
    if (process.env.PROGRESS && t % 72 === 0) process.stderr.write('[PROG ' + (t / COL.DAY_TICKS).toFixed(1) + ' сут ' + ((Date.now() - (G.__t0 || (G.__t0 = Date.now()))) / 1000).toFixed(0) + ' с] ' + col.buildings.filter(b => !b.dead).length + ' зд, маршр ' + Object.keys(col.lines || {}).length + ', флот ' + fleet.length + ', вахт ' + Object.keys(subs).length + '\n');
    {
      const pr = G.Npc.pilot(tbl, col, surf, now, routeEnv, {
        fleet,
        want: !ROUTE_ARG ? null : ROUTE_ARG === 'need' ? 'need' : (pick => Colony.has(col, 'mfarm') ? ROUTE_ARG : pick),
        onErr: err => { if (!routeErr) { routeErr = err; events.push([t, 'авторейс не начат: ' + err]); } },
      });
      shipAt = pr.route ? 'route' : pr.pick;
    }

    slog('после пилота');
    // ── АВТОСТРОЙКА — настоящий Colony.autoStep (тот же, что в игре при включённой автостройке):
    // заказ производству и стройка. Своей логики стройки у прогона больше нет. Корабль у колонии
    // даёт на стройку свой трюм, как у игрока.
    {
      const here = ship.landed && ship.star === gstar.id && ship.planet === p.index;
      // «Строю сам» — как в игре (Colony.advance): за такт автостройка занимает все свободные руки.
      let plan = Colony.autoStep(col, surf, here ? ship : null);
      if (opts.fresh) for (let k = 0; k < 23 && plan; k++) {
        events.push([t, 'начата стройка: ' + LABEL2(plan.kind) + (plan.why ? ' (' + plan.why + ')' : '')]);
        plan = Colony.autoStep(col, surf, here ? ship : null);
      }
      if (plan) events.push([t, 'начата стройка: ' + LABEL2(plan.kind) + (plan.why ? ' (' + plan.why + ')' : '')
        + (Colony.ecology(col, surf).extra ? ' · токсичность ' + Colony.ecology(col, surf).tox : '')]);
    }

    // ── ТАКТ КОЛОНИИ — настоящий Colony.step: добыча, стройка, энергия, содержание, пища,
    // население, крипта, производство.
    if (ship.route && ship.route.trips > routeTrips) {
      routeTrips = ship.route.trips;
      if (routeTrips <= 3 || routeTrips % 10 === 0) events.push([t, 'авторейс #' + routeTrips + ' с ' + ship.route.last.from + ': '
        + Math.round(ship.route.last.brought || 0) + ' (' + ((G.ROUTE_TARGETS[ship.route.target] || {}).unit || ship.route.target) + ')']);
    }
    slog('после автостройки');
    const uniqWas = col.uniq, deadWas = col.buildings.filter(b => b.dead).length;
    const foodWas = col.food, cryptoWas = col.crypto, popWas = col.pop, logWas = G.__log.length;
    Colony.step(col, surf); slog("после такта");
    // БЕЗРАБОТНЫЕ И ИЗБЫТОК ПИЩИ (просьба пользователя 2026-12-09: безработные понадобятся для расчёта цены
    // колониста). Только наблюдение: за последние полные сутки — среднее безработных, загрузка ферм и
    // запас мощности ферм в наборах купола за такт (свободные сборки × наборов на сборку).
    {
      const D = col.domes || {}, F = D.farm || {};
      const w = labDay || (labDay = { n: 0, jobless: 0, ops: 0, made: 0, rawOps: 0, sets: 0, meals: 0, spare: 0 });
      if (F.full) w.spare += (F.ops || 0) - (F.made || 0);   // простой фермы из-за полного запаса, а не нехватки сырья
      w.n++; w.jobless += Colony.freePop(col, surf); w.ops += F.ops || 0; w.made += F.made || 0;
      w.rawOps += F.rawOps || 0; w.sets += F.sets || 0;
      w.meals += Colony.domeLoad(col).reduce((a, d) => a + (d.n > 0 ? d.lvl : 0), 0);
      if (t % COL.DAY_TICKS === 0) {
        const perOp = w.rawOps ? w.sets / w.rawOps : COL.FARM_FOOD_YIELD[1][0] / COL.DOME_MEAL[1].food;
        labor = { pop: col.pop, jobless: w.jobless / w.n, farmLoad: w.ops ? w.made / w.ops : null,
          spareSets: w.spare / w.n * perOp, meals: w.meals / w.n, foodDays: w.meals ? (F.stock || 0) / (w.meals / w.n) / COL.DAY_TICKS : null };
        labDay = null;
      }
    }
    if (col.ship && !(col.ship.pax > 0)) delete col.ship;   // все сошли — корабль снова обычный
    if (opts.fresh && col.pop < popWas) {
      const notes = G.__log.slice(logWas).filter(l => !l.sup).map(l => l.text);
      const cm = col.comp || {}, food = (cm.food1 || 0) + (cm.food2 || 0) + (cm.food3 || 0);
      const cause = notes.some(x => /^Голод/.test(x)) ? 'голод: купол вымер'
        : notes.some(x => /^Нет жилья/.test(x)) ? 'нет жилья (купол снесён или обесточен)'
        : food < 1 && (col.stock.water || 0) < 1 ? 'неполный набор: нет ни пищи, ни воды'
        : food < 1 ? 'неполный набор: нет пищи' : (col.stock.water || 0) < 1 ? 'неполный набор: нет воды'
        : ((col.domes || {}).part || 0) > 0 ? 'неполный набор: пищи меньше набора'
        : 'убыль сытого купола (условия хуже нормы)';
      losses.push({ t, n: popWas - col.pop, cause });
      if (process.env.POPLOG) {   // отладка: откуда убыль жителей
        const dl = Colony.domeLoad(col).map(d => d.n + '/' + (d.cap || '?') + (d.fed === false ? '!' : '')).join(' ');
        const fl = fleet.length, crew = fleet.reduce((a, x) => a + (x.pax || 0), 0) + ' (' + fleet.map(x => x.pax || 0).join(',') + ') вахты ' + Object.values(subs).reduce((a, c) => a + (c.pop || 0), 0) + ' (' + Object.keys(subs).length + ')';
        (G.__pop = G.__pop || []).push('[POP ' + (t / COL.DAY_TICKS).toFixed(2) + '] ' + popWas + '→' + col.pop + ' ' + cause + ' | купола ' + dl + ' | флот ' + fl + ' экипажи ' + crew + ' | grow ' + (col.grow || 0).toFixed(2) + ' | tox ' + Math.round((Colony.ecology ? (Colony.ecology(col, surf) || {}).tox : 0) || 0) + ' | ' + G.__log.slice(logWas).map(l => l.text).filter(x => /жител|купол|Купол|экипаж/.test(x)).join(' ; ').slice(0, 200));
      }
    }
    // Такт субколоний — тем же настоящим кодом (ТЗ §8.31).
    for (const key in subs) {
      const [s2, i2] = key.split(':').map(Number);
      G.Npc.subTick(tbl, subs[key], surfOf(s2, i2), now, routeEnv);   // вахта с космодромом — отдельная колония со своим флотом (2026-12-14)
      // УЧЁТ ВАХТ (вопрос пользователя 2026-12-09: «вырос ли кто до автономии, начал жить самостоятельно
      // и научился ли сам создавать колонии 3 порядка»). Только наблюдение — в ход колонии не вмешивается.
      const sb = subs[key], ss = subStat[key] || (subStat[key] = { born: t, parent: sb.parent ? sb.parent.star + ':' + sb.parent.planet : null, pops: [] });
      if (sb.grown != null && ss.grown == null) ss.grown = t;
      const L3 = Colony.live(sb);
      for (const k of ['port', 'science']) if (ss[k] == null && L3.some(b => b.kind === k)) ss[k] = t;
      if (t % COL.DAY_TICKS === 0) ss.pops.push(sb.pop || 0);
      ss.pop = sb.pop || 0; ss.maxPop = Math.max(ss.maxPop || 0, ss.pop);
      ss.domes = L3.filter(b => b.kind === 'dome').length; ss.blds = L3.length;
      ss.need = !!(sb.growNeed && Object.keys(sb.growNeed).length) || (sb.lineNeed || []).length > 0;
      ss.needWhat = ss.need ? Object.keys(sb.growNeed || {}).concat(sb.lineNeed || []).join(',') : '';
      ss.port2 = L3.some(b => b.kind === 'port'); ss.goal = sb.buildGoal || null; ss.why = sb.growWhy || null;
      ss.fleetSubs = Object.keys(sb.npcSubs || {}).length + (sb.subs || []).length;
      // НЕЗАВИСИМОСТЬ (2026-12-14): первый свой корабль и день независимости (Npc.subTick → sb.indep)
      if (ss.ownShip == null && (sb.fleet || []).some(x => !x.dead)) ss.ownShip = t;
      if (ss.indep == null && sb.indep != null) { ss.indep = t; const I = Colony.independence(sb); ss.indepIn = Math.round(I.inflow); ss.indepUp = Math.round(I.upkeep); }
      ss.ships = (sb.fleet || []).filter(x => !x.dead).length;
      if (ss.settle == null && sb.settle != null && sb.grown != null) ss.settle = t;   // вахтовый посёлок встал (2026-12-14)
    }
    {
      const L2 = Colony.live(col);
      mark('base', planDone());
      mark('mfarm', L2.some(b => b.kind === 'mfarm'));
      mark('prod2', L2.some(b => b.kind === 'prod' && b.lvl >= 2));
      mark('comps', Object.keys(PORT.comp || {}).every(m => ((col.comp || {})[m + (PORT.compTier || 1)] || 0) >= PORT.comp[m]));
      mark('port', L2.some(b => b.kind === 'port'));
      mark('science', L2.some(b => b.kind === 'science'));
    }
    if (col.uniq > uniqWas && !firstUniq) { firstUniq = true; events.push([t, 'первая планетарная единица']); }
    const demolished = col.buildings.filter(b => b.dead).length - deadWas;
    if (demolished > 0) events.push([t, 'РАЗОБРАНО за долги: ' + demolished + ' шт.']);

    // ── АВТОНОМНОСТЬ (критерий инструмента, в игре его нет): всё построено, ЖИЗНЕННЫЙ МИНИМУМ
    // укомплектован, энергия есть, долгов нет, пища не убывает, крипта не проедается,
    // сырьё 3 уровня под планетарную единицу есть и склад не тает.
    // РАНЬШЕ ТРЕБОВАЛОСЬ «все места укомплектованы» (workers === jobs) — с правилом «колония живёт
    // по средствам» (ТЗ §8.30) это недостижимо и не нужно: колония НАМЕРЕННО держит часть мест
    // пустыми, пока доход их не окупает, и копит разницу. Проверяем то, что важно: минимум работает.
    const sum = Colony.summary(col, surf);
    const back = hist[hist.length - AUTO_HOLD];
    const drain = back && (groupStock('s') < back.s - 1 || groupStock('c') < back.c - 1 || groupStock('e') < back.e - 1);
    const ok = planDone() && !col.site && !demolished && sum.workers >= sum.vital && sum.jobs > 0
      && col.powered !== false && Colony.live(col).every(b => b.missed === 0)
      && col.food >= foodWas - 1e-6 && col.crypto >= cryptoWas - 1e-6
      && !!Colony.uniqPick(col) && !drain;
    autoRun = ok ? autoRun + 1 : 0;
    if (!auto && autoRun >= AUTO_HOLD) { auto = t - AUTO_HOLD + 1; events.push([auto, '*** АВТОНОМНОСТЬ ***']); }

    // СМЕРТЬ КОЛОНИИ — правилом игры (Npc.dead, js/npc.js): некому работать и на борту никого.
    if (opts.deadCheck && G.Npc.dead(col)) { hist.push({ t, pop: 0, paid: 0, jobs: 0, mined: 0, alive: Colony.live(col).length });
      if (opts.shared) yield { t, col: null };
      return { col, ship, ship2, shipSt, events, hist, auto, routeTrips, miles, subs, subStat, surfOf, losses, labor, diedAt: t, more: fleet.filter(s => s !== ship && s !== ship2) }; }
    hist.push({ t, pop: col.pop, paid: sum.workers, jobs: sum.jobs,
      food: Math.round(col.food), crypto: Math.round(col.crypto), uniq: col.uniq,
      s: Math.round(groupStock('s')), c: Math.round(groupStock('c')), e: Math.round(groupStock('e')),
      b: Math.round(groupStock('b')),
      mined: Math.round(Object.values(sum.rate).reduce((a, v) => a + v, 0)),
      alive: Colony.live(col).length, powered: col.powered !== false, shipAt,
      hold: Math.round(Ship.cargoUsed(ship)), cap: Math.round(sum.cap), usedCap: Math.round(sum.used) });
    if (opts.shared) yield { t, col, subs, fleet, star: gstar.id, planet: p.index };
  }
  return { col, ship, ship2, shipSt, events, hist, auto, routeTrips, miles, subs, subStat, surfOf, losses, labor, more: fleet.filter(s => s !== ship && s !== ship2) };
}

const fmtT = t => { const m = t * 10, d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60); return String(d).padStart(2) + 'д ' + String(h).padStart(2) + 'ч'; };

// ───────────────────────── отчёт ─────────────────────────
const argv = process.argv.slice(2);
const arg = (n, d) => { const a = argv.find(x => x.startsWith('--' + n + '=')); return a ? +a.split('=')[1] : d; };
const TICKS = arg('ticks', 2016); // 14 реальных суток
// --tox=old — прежнее правило экологии для сравнения: +10 за каждое здание на гексе сверх первого и без
// предела секций (все здания по 1 секции, TOX_PER_EXTRA = 10). Механику игры не меняет — только прогон.
if ((argv.find(x => x.startsWith('--tox=')) || '').split('=')[1] === 'old') {
  for (const B of G.COL_BUILDINGS) B.cells = 1;
  G.COL.TOX_PER_EXTRA = 10;
}

// ───────────────────────── ПОСЕВ: выживаемость колоний ─────────────────────────
// Цель пользователя (2026-11-27): «не все колонии должны выживать, чтоб мотивировать игрока искать
// пригодные планеты или обеспечивать колонии на старте. Посев из 20 колоний в разных системах:
// колония встаёт в случайной системе на периферии галактики. Без рейсов должно выживать примерно
// 50 %, с рейсами почти все — допускается, что кто-то не выживет, но не более 20 %».
// Колония получает то же, что стартовая игрока: набор (купол, генератор, ферма, 10 000 силикатов)
// и шаттл с загрузкой. Планета в системе — как у старта: обитаемая с жизнью, иначе обитаемая,
// иначе любая твёрдая.
// ВЫЖИЛА — к концу прогона рабочие работают, шахты добывают, население за последние сутки не
// убыло, и крипта либо не убывает, либо её хватит ещё на неделю при нынешнем расходе.
// ЖИВА ЛИ КОЛОНИЯ — КРИТЕРИЙ НОВОЙ ЭКОНОМИКИ (решение пользователя 2026-12-07 «обновить критерий»).
// Прежний (крипта на неделю, жалованье, убыль населения за последние сутки) остался от старой экономики:
// жалованья нет, а суточная убыль — колебание, не гибель (у 7 из 10 «гибнущих» не было ни одного сноса).
// Жива — население есть, базовые здания (купол, генератор, ферма) целы, шахты добывают и за последние
// сутки за долги ничего не снесено.
function survived(r) {
  const h = r.hist, last = h[h.length - 1];
  const has = k => Colony.live(r.col).some(b => b.kind === k);
  const since = r.col.t - COL.DAY_TICKS;
  const demolished = (G.__log || []).some(l => !l.sup && l.t > since && /Разобрано за долги/.test(l.text));
  const why = r.col.pop <= 0 ? 'населения нет'
    : !['dome', 'gen', 'farm'].every(has) ? 'нет базовых зданий: ' + ['dome', 'gen', 'farm'].filter(k => !has(k)).map(k => COL_BUILDING[k].name.toLowerCase()).join(', ')
    : last.mined <= 0 ? 'добыча стоит'
    : demolished ? 'сносы за долги за последние сутки' : null;
  return { ok: !why, why, last };
}
// ───────────────────────── СНИМОК КОЛОНИЙ (--save / --load) ─────────────────────────
// Решение пользователя 2026-11-28: «сохрани успешные колонии, чтоб развивать их дальше, не
// прогоняя заново опять старые циклы, чтоб на них тестировать дальнейшее развитие»; «после
// 60 дней»; «нам нужны колонии, что смогли построить космодром за это время».
//
// УСПЕШНАЯ = ДОШЛА ДО КОСМОДРОМА. Снимок — это состояние колонии и её корабля как есть, плюс
// звезда и планета: поверхность и система в снимок не идут, они пересоздаются из seed (мир
// детерминирован). Виртуальные часы прогона — чистая функция такта, поэтому продолжение просто
// идёт с col.t дальше.
//   node tools/colony.js --survive --ticks=8640 --save     — прогнать 60 суток и сохранить дошедших
//   node tools/colony.js --load --ticks=1440               — продолжить сохранённых ещё на 10 суток
//   node tools/colony.js --load --ticks=1440 --save        — ...и перезаписать снимок новой точкой
// ВЫЖИВШИЕ (--alive, решение пользователя 2026-12-07: «по колониям выживаемости будем тестировать
// дальше на тех, кто выжил; 13 значит не выживают, и это нормально»): в снимок идут все ЖИВЫЕ
// колонии, а не только с космодромом; свой файл tools/.colonies-alive.json. С --load --alive
// погибшие за продолжение из снимка выпадают.
//   node tools/colony.js --survive --route=need --save --alive
//   node tools/colony.js --load --alive --route=need --ticks=2880 --save
const SNAP_ALIVE = argv.includes('--alive');
// Откуда читать (--load=файл) и куда писать (--save=файл) — разные пути: продолжить снимок 34-х суток
// и сохранить итог в другой файл, не затирая исходный. Без имени — общий файл по умолчанию.
const snapArg = k => (argv.find(x => x.startsWith('--' + k + '=')) || '').split('=')[1];
const SNAP_DEF = SNAP_ALIVE ? 'tools/.colonies-alive.json' : 'tools/.colonies-port.json';
const SNAP_IN = path.resolve(ROOT, snapArg('load') || SNAP_DEF);
const SNAP = path.resolve(ROOT, snapArg('save') || snapArg('load') || SNAP_DEF);
const SNAP_ON = argv.includes('--save') || argv.some(x => x.startsWith('--save='));
const snapshot = { made: new Date().toISOString().slice(0, 16), seed: arg('seed', 20261127), gseed: GSEED, ticks: 0, colonies: [] };
function snapAdd(w, r, alive) {
  if (!SNAP_ON) return;
  if (SNAP_ALIVE ? !alive : !Colony.has(r.col, 'port')) return;   // успешная — живая (--alive) или с космодромом
  const col = Object.assign({}, r.col, { log: (r.col.log || []).slice(0, 30) });   // журнал не тащим целиком
  snapshot.ticks = Math.max(snapshot.ticks, r.col.t);
  snapshot.colonies.push({ star: w.st.id, planet: w.p.index, name: w.p.name, alive, t: r.col.t, col, ship: r.ship, ship2: r.ship2 || null, subs: r.subs || {}, more: r.more || [] });
}
function snapWrite() {
  if (!SNAP_ON) return;
  fs.writeFileSync(SNAP, JSON.stringify(snapshot, null, 1));
  console.log('\nСНИМОК: ' + snapshot.colonies.length + (SNAP_ALIVE ? ' живых колоний' : ' колоний с космодромом') + ' на такте '
    + snapshot.ticks + ' (' + (snapshot.ticks / COL.DAY_TICKS).toFixed(1) + ' сут) → ' + path.relative(ROOT, SNAP)
    + (snapshot.colonies.length ? '\n  продолжить: node tools/colony.js --load' + (SNAP_ALIVE ? ' --alive --route=need' : '') + ' --ticks=1440' : ''));
}

// ───────────────────────── ПРОДОЛЖЕНИЕ ИЗ СНИМКА ─────────────────────────
if (argv.includes('--load') || argv.some(x => x.startsWith('--load='))) {
  if (!fs.existsSync(SNAP_IN)) {
    console.log('Снимка нет: ' + path.relative(ROOT, SNAP_IN)
      + '\nСперва сделайте его: node tools/colony.js --survive --ticks=8640 --save');
    process.exit(1);
  }
  const snap = JSON.parse(fs.readFileSync(SNAP_IN, 'utf8'));
  if ((snap.gseed || 1) !== GSEED) { console.log('Снимок сделан на галактике #' + (snap.gseed || 1) + ' — запускайте с --gseed=' + (snap.gseed || 1)); process.exit(1); }
  const gal = galaxy();
  console.log('ПРОДОЛЖЕНИЕ ИЗ СНИМКА ' + path.relative(ROOT, SNAP_IN) + ' (' + snap.made + '): '
    + snap.colonies.length + (SNAP_ALIVE ? ' живых колоний' : ' колоний с космодромом') + ', такт ' + snap.ticks
    + ' (' + (snap.ticks / COL.DAY_TICKS).toFixed(1) + ' сут) + ' + TICKS + ' тактов ('
    + (TICKS / COL.DAY_TICKS).toFixed(1) + ' сут)');
  console.log('планета                 насел  раб/мест  крипта   доход  план.ед  добыча  кораблей  итог');
  const out = { made: new Date().toISOString().slice(0, 16), seed: snap.seed, gseed: GSEED, ticks: 0, colonies: [] };
  for (const c of snap.colonies) {
    G.__log.length = 0;
    const shipsWas = (G.__built || []).length;
    const st = gal.stars[c.star];
    const p = G.generateSystem(st).planets[c.planet];
    const surf = G.generateSurface(p, st);
    const r = simulate({ st, p, surf }, TICKS, { state: { col: c.col, ship: c.ship, ship2: c.ship2 || null, subs: c.subs || {}, more: c.more || [] } });
    const v = survived(r), sum = Colony.summary(r.col, surf);
    const ships = (G.__built || []).length - shipsWas;   // собрано космодромом за это продолжение
    console.log(c.name.padEnd(24) + String(r.col.pop).padStart(5)
      + (sum.workers + '/' + sum.jobs).padStart(10) + String(Math.round(r.col.crypto)).padStart(9)
      + String(Math.round(sum.income)).padStart(8) + String(r.col.uniq).padStart(9)
      + String(v.last.mined).padStart(8) + String(ships).padStart(10)
      + '  ' + (v.ok ? 'ЖИВА' : 'гибнет: ' + v.why));
    // --detail: на чём колония стоит — здания, склад по видам, батареи и пища, журнал
    if (argv.includes('--detail')) {
      const cnt = {}; for (const b of Colony.live(r.col)) cnt[b.kind] = (cnt[b.kind] || 0) + 1;
      const sk = r.col.stock || {}, cm = r.col.comp || {};
      console.log('    здания: ' + Object.keys(cnt).map(k => k + (cnt[k] > 1 ? '×' + cnt[k] : '')).join(' ')
        + (r.col.site ? ' · строится ' + r.col.site.kind : ''));
      console.log('    сырьё: ' + Object.keys(sk).filter(k => sk[k] > 0.5).map(k => k + ' ' + Math.round(sk[k])).join(', '));
      console.log('    компоненты: ' + Object.keys(cm).filter(k => cm[k] > 0.5).map(k => k + ' ' + Math.round(cm[k])).join(', ')
        + ' · энергия ' + Math.round(r.col.energy || 0));
      const fl = (r.more || []).map(x => x.design);
      if (fl.length) console.log('    собрано космодромом: ' + fl.join(', ') + (r.col.yard ? ' · собирается ' + r.col.yard.name : ''));
      else if (r.col.yard) console.log('    собирается ' + r.col.yard.name);
      if (r.col.buildGoal) console.log('    цель стройки: ' + (r.col.buildGoal === 'ship' ? 'корабль ' + r.col.shipGoal : r.col.buildGoal));
      for (const id in r.col.lines || {}) {
        const L = r.col.lines[id];
        console.log('    маршрут #' + id + ': ' + L.stops.join(' → ') + ' · кругов ' + L.loops + ' · подвоз/сут ' + (L.measured ? Object.keys(L.rate).map(k => k + ' ' + Math.round(L.rate[k])).join(', ') : 'нет, прикидка ' + Object.keys(L.est || {}).map(k => k + ' ' + Math.round(L.est[k])).join(', ')));
      }
      for (const k in r.subs || {}) { const c2 = r.subs[k]; console.log('    вахта ' + k + ': насел ' + c2.pop + ', здания ' + Colony.live(c2).map(b => b.kind).join(' ') + ', склад ' + Object.keys(c2.stock).filter(x => c2.stock[x] > 0.5).map(x => x + ' ' + Math.round(c2.stock[x])).join(', ') + (c2.grown ? ' · КОЛОНИЯ с такта ' + c2.grown : c2.growWhy ? ' · ' + c2.growWhy : '') + (c2.buildGoal ? ' · цель ' + c2.buildGoal : '') + ((c2.log || [])[0] ? ' · ' + c2.log[0].text : '')); }
      const seen = new Set();
      const notes = (r.col.log || []).filter(l => !/Авторейс #|выгрузил|Заправка|Нет жилья|Авторейс: /.test(l.text))
        .filter(l => { const k = l.text.replace(/[0-9]+/g, '#'); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);
      for (const l of notes) console.log('    такт ' + l.t + '  ' + l.text);
      // --notes=ШАБЛОН — все записи журнала колонии по шаблону (разбор, например --notes=Маршрут)
      const NRE = (argv.find(x => x.startsWith('--notes=')) || '').slice(8);
      if (NRE) for (const l of G.__log.filter(l => new RegExp(NRE).test(l.text))) console.log('      · такт ' + l.t + (l.sup ? '  [вахта] ' : '  ') + l.text);
    }
    out.ticks = Math.max(out.ticks, r.col.t);
    if (SNAP_ALIVE && !v.ok) continue;            // погибшая выпадает из снимка выживших
    out.colonies.push({ star: c.star, planet: c.planet, name: c.name, alive: v.ok, t: r.col.t,
      col: Object.assign({}, r.col, { log: (r.col.log || []).slice(0, 30) }), ship: r.ship, ship2: r.ship2 || null, subs: r.subs || {}, more: r.more || [] });
  }
  if (SNAP_ON) {
    fs.writeFileSync(SNAP, JSON.stringify(out, null, 1));
    console.log('\nСНИМОК ОБНОВЛЁН: такт ' + out.ticks + ' (' + (out.ticks / COL.DAY_TICKS).toFixed(1) + ' сут) → '
      + path.relative(ROOT, SNAP));
  }
  process.exit(0);
}

// ───────────────────────── МИР ИЗ 12 КОЛОНИЙ С ПЕРЕРОЖДЕНИЕМ (--world) ─────────────────────────
// Решение пользователя 2026-12-09: прогоны до космодрома «как положено» — 12 колоний (NPC_COLONIES),
// погибшая перерождается на другой случайной звезде того же мира, смерти и их причины считаются.
// Всё как в игре: звезда случайная, планета — World.startPlanetIndex(strict) (обитаемая, с жизнью),
// старт «строю сам» (колония пустая, запас и колонисты в трюме, лагерь разворачивает автостройка),
// смерть — правилом Npc.dead. Корабли водит путевой лист (как --route=need): у колонии игрока флот
// есть, а условия у всех одинаковые.
// Колонии друг на друга не влияют (общего у них только занятые звёзды), поэтому каждая из 12 «ячеек»
// мира считается своим процессом: ячейка — цепочка жизней, новая рождается в такт смерти прежней и
// живёт до конца прогона. Звёзды не повторяются внутри ячейки; совпадение между ячейками возможно,
// но на тысячах звёзд почти невероятно.
//   node tools/colony.js --world --gseed=2 --ticks=4320          — 12 колоний, 30 суток, галактика #2
//   --n=K — число ячеек (по умолчанию NPC_COLONIES), --seed — бросок звёзд, --slot=i — одна ячейка
// СОХРАНЕНИЕ МИРА (просьба пользователя 2026-12-09: «делай сохранение и дальше мотаем ещё 30 дней»):
//   --wsave[=файл] — в конце записать мир (живые колонии как есть, прожитые жизни, занятые звёзды);
//   --wload[=файл] — продолжить с того такта ещё --ticks тактов (жизни и вехи — с начала мира).
// Файл по умолчанию — tools/.world-save.json. Перерождения после загрузки берут звёзды из своего потока
// случайных чисел (seed + 104729), занятые звёзды не повторяются.
const WFILE = k => { const a = argv.find(x => x === '--' + k || x.startsWith('--' + k + '=')); return a ? path.resolve(ROOT, a.includes('=') ? a.split('=')[1] : 'tools/.world-save.json') : null; };
const WSAVE = WFILE('wsave'), WLOAD = WFILE('wload');
function worldSlot(slot) { const g = worldSlotGen(slot); let x; do { x = g.next(); } while (!x.done); return x.value; }
let NEAR_ANCHOR = null;
function* worldSlotGen(slot, shared) {
  G.__logCap = 400000;
  const W = G.RealWorld, gal = galaxy();
  const saved = WLOAD ? JSON.parse(fs.readFileSync(WLOAD, 'utf8')).slots[slot] : null;
  const rnd = G.mulberry32((arg('seed', 20261209) + slot * 7919 + (saved ? 104729 : 0)) >>> 0);
  const taken = new Set([W.startStarId()].concat(saved ? saved.taken : []));      // стартовая звезда игрока занята
  // Общий мир: занятые звёзды — одни на все ячейки (иначе две колонии садились на одну планету: Улсуряр-794 b в ячейках 3 и 7)
  if (shared) { for (const x of taken) shared.taken.add(x); }
  const takenSet = shared ? shared.taken : taken;
  // --near=R (кпк): соседние колонии — первая на случайной звезде, остальные на случайных звёздах не дальше R от неё
  // (просьба пользователя 2026-12-15: «прогон 3 случайных соседствующих колоний»)
  const NEAR = +arg('near', 0);
  const near = NEAR > 0 && NEAR_ANCHOR ? gal.stars.filter(g => Math.hypot(g.x - NEAR_ANCHOR.x, g.y - NEAR_ANCHOR.y) <= NEAR && W.startZone(g)).map(g => g.id) : null;
  const edge = gal.stars.filter(W.startZone).map(g => g.id);   // посев только на окраине — правило игры (World.startZone)
  const spot = () => {
    for (let n = 0; n < 5000; n++) {
      const id = near && near.length ? near[Math.floor(rnd() * near.length)] : edge[Math.floor(rnd() * edge.length)];
      if (takenSet.has(id)) continue;
      takenSet.add(id); taken.add(id);
      const i = W.startPlanetIndex(id, true);
      if (i == null) continue;
      const st = gal.stars[id];
      if (NEAR > 0 && !NEAR_ANCHOR) NEAR_ANCHOR = st;
      return { st, p: G.generateSystem(st).planets[i] };
    }
    return null;
  };
  const lives = saved ? saved.lives.filter(L => L.died != null) : [];
  const END = (saved ? saved.t : 0) + TICKS;
  let t0 = saved ? saved.t : 0, cont = saved && saved.alive ? saved.alive : null, state = null;
  while (t0 < END) {
    let w, prev = null;
    if (cont) {
      prev = cont.life; const st = gal.stars[prev.starId];
      w = { st, p: G.generateSystem(st).planets[prev.planetIdx] };
      t0 = prev.born;
      const rel = {}; for (const k in prev.miles) if (prev.miles[k] != null) rel[k] = prev.miles[k] - prev.born;
      state = Object.assign({}, cont.state, { miles: rel });
    } else { w = spot(); if (!w) break; state = null; }
    if (shared) { G.__log = shared.log; G.__built = shared.built; }
    G.__log.length = 0;
    const shipsWas = G.__built.length;
    const surf = G.generateSurface(w.p, w.st);
    const sim = { fresh: true, deadCheck: true, state };
    if (shared) Object.assign(sim, { shared: true, purse: shared.purse, onTick: x => shared.onTick(x) });
    const r = shared ? yield* simulateGen({ st: w.st, p: w.p, surf }, END - (cont ? saved.t : t0), sim)
      : simulate({ st: w.st, p: w.p, surf }, END - (cont ? saved.t : t0), sim);
    if (shared) { G.__log = shared.log; G.__built = shared.built; }
    cont = null;
    const abs = x => x == null ? null : t0 + x;
    if (process.env.POPLOG) for (const x of G.__pop || []) console.error(x.replace('[POP ', '[POP яч ' + slot + ' +' + (t0 / COL.DAY_TICKS).toFixed(1) + ' '));
    if (process.env.LOGGREP) { const re = new RegExp(process.env.LOGGREP); for (const l of G.__log) if (re.test(l.text)) console.error('[яч ' + slot + ' ' + ((t0 + (l.t || 0)) / COL.DAY_TICKS).toFixed(2) + '] ' + l.text); }
    const miles = {}; for (const k in r.miles) miles[k] = abs(r.miles[k]);
    // Причины: непосредственная — последняя убыль населения; корень — первый снос за долги
    // (чего не хватило) и нехватка энергии.
    const dem = G.__log.filter(l => !l.sup && /Разобрано за долги/.test(l.text));
    const byCause = {}; for (const x of r.losses) byCause[x.cause] = (byCause[x.cause] || 0) + x.n;
    const last = r.losses[r.losses.length - 1];
    const landed = G.__log.some(l => !l.sup && /Высажено колонистов/.test(l.text));
    const v = r.diedAt == null ? survived(r) : null;
    lives.push({ slot, starId: w.st.id, planetIdx: w.p.index, star: w.st.name, starType: w.st.type.key, zone: w.st.zone, planet: w.p.name, life: w.p.life,
      hexes: surf.hexes.length, born: t0, died: abs(r.diedAt), miles,
      cause: r.diedAt == null ? null : !landed && !last ? 'колонисты так и не сошли (не встал купол)' : last ? last.cause : '?',
      root: dem[0] ? (dem[0].text.match(/не хватило: ([^)]*)/) || [, '?'])[1] + ' (снос ' + (abs(dem[0].t) / COL.DAY_TICKS).toFixed(1) + ' сут: '
        + dem[0].text.replace(/^Разобрано за долги: /, '').replace(/ \(.*$/, '') + ')' : null,
      demolished: dem.length, noPower: G.__log.some(l => !l.sup && /Не хватает энергии/.test(l.text)),
      byCause, maxPop: Math.max(prev ? prev.maxPop : 0, ...r.hist.map(h => h.pop || 0)), pop: r.col.pop, crypto: Math.round(r.col.crypto || 0),
      buildings: Colony.live(r.col).length, ships: G.__built.length - shipsWas + (prev ? prev.ships : 0), routeTrips: r.routeTrips || 0,
      ok: v ? v.ok : false, why: v ? v.why : null, labor: r.labor,
      // УЛУЧШЕНИЯ, начатые автостройкой (вопрос пользователя 2026-12-09: «шахты умеет наш бот улучшать?»).
      ups: ['Шахт', 'Культиватор', 'Ферм', 'Купол', 'Производств'].reduce((m, k) => (m[k] = G.__log.filter(l => !l.sup && new RegExp('Автостройка: улучшение («)?' + k, 'i').test(l.text)).length + ((prev && prev.ups && prev.ups[k]) || 0), m), {}),
      // ПОЛНАЯ СВОДКА ПО КОЛОНИИ (просьба пользователя 2026-12-09): здания с уровнями, склад, компоненты,
      // экология, жители и безработные, флот, улучшения.
      detail: colonyDetail(r, surf, w),
      farms: Colony.live(r.col).filter(b => b.kind === 'farm').map(b => b.lvl).join(','),
      subs: Object.entries(r.subStat || {}).map(([key, x]) => {
        const p2 = x.pops, d1 = p2[p2.length - 1], d0 = p2[p2.length - 2];
        // АВТОНОМИЯ вахты (критерий инструмента): выросла в колонию, купол заселён, население за
        // последние сутки не убыло и у базы она ничего не просит (ни на набор, ни маршрутом).
        const auto = x.grown != null && x.pop > 0 && x.domes > 0 && d1 != null && (d0 == null || d1 >= d0) && !x.need;
        const notAuto = auto ? null : x.grown == null ? 'не выросла' + (x.why ? ': ' + x.why : '')
          : !(x.pop > 0) ? 'жителей нет' : !(x.domes > 0) ? 'нет купола'
          : d0 != null && d1 < d0 ? 'население убывает (' + d0 + ' → ' + d1 + ')' : x.need ? 'просит у базы: ' + x.needWhat : '?';
        const base = w.st.id + ':' + w.p.index;
        return { key, born: abs(x.born), grown: abs(x.grown), port: abs(x.port), science: abs(x.science),
          pop: x.pop, maxPop: x.maxPop, blds: x.blds, auto, notAuto, goal: x.goal, own: x.fleetSubs || 0, order: x.parent === base ? 2 : 3,
          settle: abs(x.settle), ownShip: abs(x.ownShip), ships: x.ships || 0, indep: abs(x.indep), indepIn: x.indepIn, indepUp: x.indepUp };
      }) });
    if (prev) {   // продолженная жизнь: прежний снос и нехватка энергии не забываются
      const L = lives[lives.length - 1];
      if (!L.root && prev.root) L.root = prev.root;
      L.demolished += prev.demolished || 0; L.noPower = L.noPower || prev.noPower;
      for (const k in prev.byCause || {}) L.byCause[k] = (L.byCause[k] || 0) + prev.byCause[k];
    }
    if (r.diedAt == null) {
      if (WSAVE) state = { col: r.col, ship: r.ship, ship2: r.ship2 || null, more: r.more || [], subs: r.subs || {}, subStat: r.subStat || {},
        losses: r.losses, purse: r.col.crypto };
      break;
    }
    t0 += Math.max(1, r.diedAt);
  }
  for (const L of lives) L.end = END;   // конец прогона — для возраста живых в сводке
  const alive = lives.find(L => L.died == null);
  const save = WSAVE ? { t: END, taken: [...taken], lives, alive: alive && state ? { life: alive, state } : null } : null;
  return { lives, save };
}
// Сводка одной колонии к концу прогона — для отчёта «по колониям».
function colonyDetail(r, surf, w) {
  const col = r.col, L = Colony.live(col), by = {};
  for (const b of L) (by[b.kind] = by[b.kind] || []).push(b.lvl);
  const e = Colony.ecology(col, surf), sum = Colony.summary(col, surf);
  const stock = {}; for (const k in col.stock) if (col.stock[k] >= 1) stock[k] = Math.round(col.stock[k]);
  const comp = {}; for (const k in col.comp || {}) if (col.comp[k] >= 1) comp[k] = Math.round(col.comp[k]);
  return { buildings: by, sites: (col.sites || []).map(x => x.kind + (x.upgrade ? '↑' : '')), stock, comp,
    tox: e.tox, toxBase: e.base, radiation: e.radiation, pop: col.pop, workers: sum.workers, jobs: sum.jobs,
    domeCap: Colony.domeRates(col, surf).slots, grow1: +Colony.domeRates(col, surf).grow1.toFixed(2),
    crypto: Math.round(col.crypto || 0), goal: col.buildGoal || null, upGoal: col.upGoal || null,
    money: { income: col.income, wage: col.wage, crypto: col.crypto, mfBurn: col.mfBurn },
    fp: (() => { try { const p = Colony.fleetPlan(col); const keep = {}; for (const k of ["struct1","equip1","compute1","energy1","food1","weapon1"]) keep[k] = Math.round(Colony.upkeepKeep(col, k)); return { keep, order: col.order, upkeep: p.upkeep, nAll: (Colony.fleetOf(col)||[]).length, now: p.now, afford: p.afford, miners: p.miners, lines: p.lines, pay: p.pay, yard: col.yard || null, shipGoal: col.shipGoal || null }; } catch (e) { return String(e); } })(),
    // ОДНА БРОНЬ КОЛОНИИ (2026-12-14): бронь и запас по каждому сырью и компоненту — для разбора (tools/ledger.js)
    reserve: (() => { try { const o = {}; for (const k of ["hydrogen","regolith","water","cryo","biomass","osmirid","rhodium"]) o[k] = [Math.round(col.stock[k] || 0), Math.round(Colony.reserveRaw(col, k, { goal: true }))];
      for (const k of ['energy1', 'equip1', 'food1', 'food2', 'food3']) o[k] = [Math.round((col.comp || {})[k] || 0), Math.round(Colony.reserveComp(col, k, { goal: true })), Math.round(Colony.compFree(col, k, { goal: true }))];
      o.e1parts = { upkeep: Math.round(Colony.upkeepKeep(col, 'energy1')), all: Math.round(Colony.reserveComp(col, 'energy1')), noOrders: Math.round(Colony.reserveComp(col, 'energy1', { orders: false })), noFleet: Math.round(Colony.reserveComp(col, 'energy1', { fleet: false, orders: false })) };
      return o; } catch (e) { return { err: String(e && e.stack || e).slice(0, 300) }; } })(),
    ...(() => { try { const G = Colony.ledger(col, surf); let P; try { P = Colony.prices(col, G, surf); } catch (e) { P = { err: String(e && e.stack || e).slice(0, 300) }; } return { ledger: G, prices: P }; }
      catch (e) { return { ledger: { err: String(e && e.stack || e).slice(0, 300) } }; } })(),
    prodLoad: col.prodLoad, farmTight: col.farmTight, mined: col.minedNow || null, daughterWhy: col.daughterWhy || null, subWhy: col.subWhy || null, order: col.order || null, queues: col.queues ? { build: col.queues.pool && col.queues.pool.build, upkeep: col.queues.pool && col.queues.pool.upkeep } : null, plan: col.plan || null, energy: col.energy, enNeed: col.enNeed, enGot: col.enGot, genRes: col.gen || null, keepE1: Colony.upkeepKeep ? Colony.upkeepKeep(col, "energy1") : null, keepF1: Colony.upkeepKeep(col, "food1"), dayE1: Colony.dayUpkeep ? Colony.dayUpkeep(col).comp.energy1 : null, growth: (() => { const g = Colony.growthView(col); return g && { m: g.m.name, bottleneck: g.bottleneck, kind: g.kind, limit: g.limit, after: g.after, eta: g.eta, prodDays: g.prodDays, days: g.days, need: g.need, supply: g.supply, use: g.use }; })(),
    fleet: [r.ship, r.ship2].concat(r.more || []).filter(Boolean).map(s => (s.design || s.name || '?') + (s.dead ? ' †' : '')),
    lines: Object.keys(col.lines || {}).length, linesFull: col.lines || null, routes: [r.ship, r.ship2].concat(r.more || []).filter(Boolean).map(s => s.route && s.route.line ? { stops: s.route.line.stops, i: s.route.line.i, fieldLast: s.fieldLast || null, phase: s.route.phase, note: s.route.note || s.route.why || null } : { id: s.id, target: s.route && s.route.target, phase: s.route && s.route.phase, why: s.route && (s.route.note || s.route.why), landed: s.landed, planet: s.planet, star: s.star, tank: s.tank, charge: s.charge, burnU: s.burnU, e1: (s.cargo || {}).energy1, home: s.home }), subs: Object.keys(r.subs || {}).length, hexes: surf.hexes.length,
    planetType: w.p.type && (w.p.type.key || w.p.type), life: w.p.life, zone: w.st.zone, starType: w.st.type.key };
}
// ОБЩИЙ МИР (--shared, решение пользователя 2026-12-13: «торговцы и колонии должны жить в одном мире и взаимодействовать»).
// 12 ячеек и 12 торговцев — в ОДНОМ процессе, такт в такт: каждая ячейка — генератор (worldSlotGen → simulateGen), после
// такта всех колоний раз в час (6 тактов) ходят торговцы — тем же кодом, что в игре (Npc.traderFill/traderBeat). У каждой
// колонии свой кошелёк (Colony.usePurse) и свой хозяин 'npc:<звезда>' (колония, её вахты и корабли): правило чужих планет
// работает между колониями и торговцами. Цены, сделки, колонисты, аренда — настоящие функции colony.js. Без --shared —
// прежние 12 отдельных процессов (колонии друг друга не видят).
const SHARED = argv.includes('--shared');
let SHARED_OUT = null;
// СЛЕД ВЕХ — раз в сутки по каждой колонии и станции торговца: какая веха следующая, чего на неё не хватает, куда уходит это сырьё
// (слово пользователя 2026-12-23: «посмотрим, почему не приходят к научному центру и движутся ли станции к порталу»). Считается на
// КОПИИ (JSON), поэтому ход мира не трогает; расчёты — игры (milestoneNow, growthView, canUpgrade, ledger). Лежит в сохранении: trace.
const VEHA_TRACE = [];
function traceVeha(day, id, col, star) {
  if (!col) return;
  const c = JSON.parse(JSON.stringify(col)), L = (c.buildings || []).filter(b => !b.dead), top = k => Math.max(0, ...L.filter(b => b.kind === k).map(b => b.lvl || 1));
  const x = { day, id, star, crypto: Math.round(c.crypto || 0), pop: c.pop || 0, n: L.length, prods: L.filter(b => b.kind === 'prod').length, load: +(c.prodLoad || 0).toFixed(2), goal: c.buildGoal || null,
    lvl: { prod: top('prod'), port: top('port'), reactor: top('reactor'), science: top('science'), dome: top('dome'), portal: top('portal') } };
  try {
    const M = Colony.milestoneNow(c), V = Colony.growthView(c), m = (V && V.m) || M;
    x.next = M && M.kind + M.lvl; x.step = m && m.kind + m.lvl;
    if (m) {
      const G = Colony.ledger(c, null).raw; x.need = {};
      for (const k in m.raw) { const r = G[k] || {}; x.need[k] = { need: m.raw[k], have: Math.round((c.stock || {})[k] || 0), free: Math.round(Colony.rawFree(c, k)), in: Math.round(r.in || 0), out: Math.round(r.out || 0) }; }
      for (const k in m.comp) x.need[k] = { need: m.comp[k], have: Math.round((c.comp || {})[k] || 0) };
      const pr = L.filter(b => b.kind === m.kind).sort((a, b) => b.lvl - a.lvl)[0];
      x.stop = (m.lvl > 1 && pr ? Colony.canUpgrade(c, pr) : null) || c.growWhy || c.msWhy || null; x.limit = (V && V.limit) || [];
    }
  } catch (e) { x.err = String(e.message || e); }
  VEHA_TRACE.push(x);
}
async function runShared(N) {
  const gal = galaxy(), W = G.World, saved = WLOAD ? JSON.parse(fs.readFileSync(WLOAD, 'utf8')) : null;
  const traders = saved && saved.traders ? saved.traders : [];
  const exchange = saved && saved.exchange ? saved.exchange : { lots: [], n: 0 };   // общая биржа торговых станций
  const slots = [];
  const surfs = {};
  const surfAll = (s, i) => { const k = s + ':' + i; if (surfs[k] !== undefined) return surfs[k];
    const b = G.sysBody(G.generateSystem(gal.stars[s]), i); return (surfs[k] = b ? G.generateSurface(b, gal.stars[s]) : null); };
  const cols = () => slots.filter(S => S.cur && S.cur.col).flatMap(S => [S.cur.col].concat(Object.values(S.cur.subs || {})));
  let ownTick = -1, ownMap = {};
  Object.assign(W, {
    galaxy: () => gal, isTrader: () => false, startStarId: () => G.RealWorld.startStarId(),
    npcList: () => slots.filter(S => S.cur && S.cur.col).map(S => ({ star: S.cur.star, planet: S.cur.planet, col: S.cur.col, fleet: S.cur.fleet, subs: S.cur.subs || {} })),
    exchange: () => exchange,
    traderList: () => traders, putTrader: t => { traders.push(t); }, dropTrader: id => { const i = traders.findIndex(t => t.id === id); if (i >= 0) traders.splice(i, 1); },
    planetOwner(star, planet) {
      if (ownTick !== TICK) {
        ownTick = TICK; ownMap = {};
        const built = c => c && c.buildings && c.buildings.some(b => !b.dead);
        for (const c of cols()) if (built(c)) ownMap[c.star + ':' + c.planet] = c.owner;
        for (const t of traders) if (t.station) {
          if (built(t.station)) ownMap[t.station.star + ':' + t.station.planet] = 'trader:' + t.id;
          for (const k in t.station.npcSubs || {}) if (built(t.station.npcSubs[k])) ownMap[k] = 'trader:' + t.id;
        }
      }
      return ownMap[star + ':' + planet] || null;
    },
  });
  const world = { galaxy: () => gal, colonies: cols, colonyAt: (s, i) => cols().find(c => c.star === s && c.planet === i) || traders.reduce((a, t) => a || ((t.station || {}).npcSubs || {})[s + ':' + i], null) || null };
  const TR_HOLD = { v: 0 }, SHARED_TAKEN = new Set();
  const CHAIN = new Set(((argv.find(x => x.startsWith('--nochain=')) || '').slice(10)).split(',').filter(Boolean).map(Number));
  let TICK = saved ? saved.slots[0].t : 0;
  for (let i = 0; i < N; i++) {
    const S = { purse: { v: 0 }, log: [], built: [], cur: null, done: false, taken: SHARED_TAKEN };
    S.onTick = x => {
      Colony.usePurse(S.purse); G.__log = S.log; G.__built = S.built; Colony.setWorld(world);
      const o = 'npc:' + x.col.star;
      x.col.owner = o; x.col.npc = true; x.col.npcHome = x.col.star;
      if (CHAIN.has(i)) x.col.needsChain = false;   // --nochain=0,3 — без цепочки нужд на этих ячейках (сравнение с прежним порядком)
      for (const k in x.subs || {}) { x.subs[k].owner = o; x.subs[k].npc = true; x.subs[k].npcHome = x.col.star; }
      for (const s of x.fleet || []) s.owner = o;
    };
    S.gen = worldSlotGen(i, S);
    slots.push(S);
  }
  const END = TICK + TICKS;
  while (slots.some(S => !S.done)) {
    TICK++;
    for (const S of slots) {
      if (S.done) continue;
      const x = S.gen.next();
      if (x.done) { S.done = true; S.res = x.value; S.cur = null; } else { S.cur = x.value && x.value.col ? x.value : null; if (S.cur) S.last = S.cur.col; }
    }
    if (TICK <= END && !argv.includes('--notraders')) {   // торговцы — каждый такт, как пульс игры (2026-12-29; было раз в час). --notraders — общий мир без них
      Colony.usePurse(TR_HOLD);
      const now = TICK * COL.TICK_MS;
      G.Npc.traderFill(now);
      // эпизоды SOS (2026-12-13): корабль, хозяин, начало — до шага торговцев (спасатель снимает сигнал в тот же час) и после
      const sosSeen = () => { for (const x of G.Npc.sosList()) { const k = G.Npc.keyOf(x) + ':' + x.ship.sos; if (!SOS_SEEN[k]) SOS_SEEN[k] = { id: x.ship.id, key: G.Npc.keyOf(x), sos: x.ship.sos, design: (x.ship.design || '?') + (x.ship.planet >= 2000 ? ', у станции' : ''), owner: x.owner, t: now, star: x.ship.star }; } };
      sosSeen();
      G.Npc.traderBeat(tbl, surfAll, now, 0);
      sosSeen();
    }
    if (TICK % COL.DAY_TICKS === 0 && TICK <= END && !argv.includes('--notrace')) {
      for (const S of slots) if (S.cur) { Colony.usePurse(S.purse); traceVeha(TICK / COL.DAY_TICKS, 'к' + S.cur.star, S.cur.col, S.cur.star); }
      Colony.usePurse(TR_HOLD); for (const t of traders) if (t.station) traceVeha(TICK / COL.DAY_TICKS, 'ст' + (t.id % 100), Object.assign({}, t.station, { crypto: t.crypto }), t.station.star);
    }
    if (TICK % COL.DAY_TICKS === 0) process.stderr.write('  общий мир: ' + (TICK / COL.DAY_TICKS) + ' сут\n');
  }
  return { slots: slots.map(S => S.res), traders, exchange, colonies: slots.map(S => S.last).filter(Boolean) };
}
const SOS_SEEN = {};
if (argv.includes('--world') && argv.some(x => x.startsWith('--slot='))) {
  const res = worldSlot(arg('slot', 0));
  if (process.send) process.send(res, () => process.exit(0)); else { console.log(JSON.stringify(res.lives, null, 1)); process.exit(0); }
} else if (argv.includes('--world')) {
  const N = arg('n', G.NPC_COLONIES);
  const day = t => t == null ? '—' : (t / COL.DAY_TICKS).toFixed(1);
  const T_FROM = WLOAD ? JSON.parse(fs.readFileSync(WLOAD, 'utf8')).slots[0].t : 0, T_END = T_FROM + TICKS;
  console.log('МИР: галактика #' + GSEED + ', ' + N + ' колоний, ' + (WLOAD ? 'продолжение с ' + day(T_FROM) + ' сут до ' + day(T_END) + ' сут' : TICKS + ' тактов (' + day(TICKS) + ' сут)') + ', старт «строю сам», путевой лист, '
    + 'гибель — правилом Npc.dead, погибшая перерождается на другой звезде');
  const { fork } = require('child_process');
  const jobs = [];
  if (SHARED) jobs.push(runShared(N).then(x => { SHARED_OUT = x; }));
  else for (let i = 0; i < N; i++) jobs.push(new Promise((res, rej) => {
    const ch = fork(__filename, process.argv.slice(2).concat('--slot=' + i), { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    let got = null; ch.on('message', m => { got = m; }); ch.on('exit', c => got ? res(got) : rej(new Error('ячейка ' + i + ' упала, код ' + c)));
  }));
  Promise.all(jobs).then(all => {
    if (SHARED) all = SHARED_OUT.slots;
    const lives = all.flatMap(x => x.lives);
    if (WSAVE) {
      fs.writeFileSync(WSAVE, JSON.stringify({ made: new Date().toISOString().slice(0, 16), gseed: GSEED, seed: arg('seed', 20261209), slots: all.map(x => x.save),
        shared: SHARED || undefined, traders: SHARED ? SHARED_OUT.traders : undefined, exchange: SHARED ? SHARED_OUT.exchange : undefined, trace: VEHA_TRACE.length ? VEHA_TRACE : undefined }));
      console.log('СОХРАНЕНО: мир на ' + day(all[0].save.t) + ' сут → ' + path.relative(ROOT, WSAVE) + ' · продолжить: --world --wload --ticks=N');
    }
    const STAGES = [['base', 'база'], ['mfarm', 'майн.ферма'], ['prod2', 'произв.2'], ['comps', 'компоненты'], ['port', 'КОСМОДРОМ'], ['science', 'НАУЧ.ЦЕНТР']];
    console.log('\nЖИЗНИ (сутки от начала мира)');
    console.log('яч  планета              звезда  зона гексов  рожд   итог           ' + STAGES.map(x => x[1].padStart(11)).join('') + '  насел  крипта  кораб');
    for (const L of lives) {
      const res = L.died != null ? ('† ' + day(L.died)) : L.ok ? 'жива' : 'жива, плохо';
      console.log(String(L.slot).padStart(2) + '  ' + L.planet.padEnd(20) + L.starType.padEnd(8) + String(L.zone).padStart(4) + String(L.hexes).padStart(7)
        + day(L.born).padStart(6) + '   ' + res.padEnd(15) + STAGES.map(x => day(L.miles[x[0]]).padStart(11)).join('')
        + String(L.died != null ? L.maxPop + '↓' : L.pop).padStart(7) + String(L.crypto).padStart(8) + String(L.ships).padStart(7));
    }
    const dead = lives.filter(L => L.died != null), alive = lives.filter(L => L.died == null);
    console.log('\nСМЕРТИ: ' + dead.length + ' за ' + day(T_END) + ' сут (на ' + N + ' ячеек), всего жизней ' + lives.length);
    const tally = (arr, f) => { const m = {}; for (const x of arr) { const k = f(x); m[k] = (m[k] || 0) + 1; } return Object.entries(m).sort((a, b) => b[1] - a[1]); };
    if (dead.length) {
      console.log('  непосредственная причина (последняя убыль населения):');
      for (const [k, n] of tally(dead, L => L.cause)) console.log('    ' + String(n).padStart(3) + '  ' + k);
      console.log('  корень (первый снос за долги — чего не хватило):');
      for (const [k, n] of tally(dead, L => L.root ? L.root.replace(/ \(снос.*$/, '') : 'сносов не было')) console.log('    ' + String(n).padStart(3) + '  ' + k);
      console.log('  была нехватка энергии: ' + dead.filter(L => L.noPower).length + ' из ' + dead.length
        + ' · прожили медиана ' + day(dead.map(L => L.died - L.born).sort((a, b) => a - b)[dead.length >> 1]) + ' сут');
      console.log('  по каждой:');
      for (const L of dead) console.log('    яч ' + L.slot + ' ' + L.planet.padEnd(20) + ' † ' + day(L.died).padStart(5) + ' (прожила ' + day(L.died - L.born) + ') · '
        + L.cause + ' · корень: ' + (L.root || '—') + ' · убыль: ' + Object.entries(L.byCause).map(([k, n]) => k + ' ' + n).join(', '));
    }
    const first = lives.filter(L => L.born === 0);
    const port = lives.filter(L => L.miles.port != null);
    console.log('\nПЕРВОЕ ПОКОЛЕНИЕ (' + first.length + '): дожили до конца ' + first.filter(L => L.died == null).length
      + ', из них в порядке ' + first.filter(L => L.died == null && L.ok).length + ' · дошли до космодрома ' + first.filter(L => L.miles.port != null).length);
    console.log('ВСЕ ЖИЗНИ: до космодрома дошли ' + port.length + ' из ' + lives.length
      + (port.length ? ' · медиана ' + day(port.map(L => L.miles.port - L.born).sort((a, b) => a - b)[port.length >> 1]) + ' сут от рождения' : '')
      + ' · погибли после космодрома ' + port.filter(L => L.died != null).length);
    console.log('В МИРЕ К КОНЦУ: ' + alive.length + ' живых, в порядке ' + alive.filter(L => L.ok).length
      + (alive.some(L => !L.ok) ? ' (плохо: ' + alive.filter(L => !L.ok).map(L => L.planet + ' — ' + L.why).join('; ') + ')' : ''));
    // ВАХТЫ (субколонии) — сколько основано, выросли ли в колонии, живут ли сами, основали ли своих.
    const subsAll = lives.flatMap(L => (L.subs || []).map(x => Object.assign({ life: L }, x)));
    console.log('\nВАХТЫ: основано ' + subsAll.length + ' (у ' + lives.filter(L => (L.subs || []).length).length + ' жизней из ' + lives.length + ')'
      + ' · выросли в колонию ' + subsAll.filter(x => x.grown != null && x.settle == null).length + ' · вахтовых посёлков ' + subsAll.filter(x => x.settle != null).length
      + ' · живут сами (автономия) ' + subsAll.filter(x => x.auto).length
      + ' · с космодромом ' + subsAll.filter(x => x.port != null).length + ' · с научным центром ' + subsAll.filter(x => x.science != null).length
      + ' · 3-го порядка (основаны вахтой) ' + subsAll.filter(x => x.order === 3).length);
    // НЕЗАВИСИМОСТЬ ВАХТ — отдельные события (слово пользователя 2026-12-14: «фиксируем эти события тоже отдельно»)
    { const I = subsAll.filter(x => x.port != null || x.ownShip != null || x.indep != null);
      console.log('НЕЗАВИСИМОСТЬ ВАХТ: с космодромом ' + subsAll.filter(x => x.port != null).length + ' · свой флот ' + subsAll.filter(x => x.ownShip != null).length
        + ' (кораблей к концу ' + subsAll.reduce((a, x) => a + (x.ships || 0), 0) + ') · независимы ' + subsAll.filter(x => x.indep != null).length);
      for (const x of I) console.log('    яч ' + x.life.slot + ' ' + x.life.planet.padEnd(20) + ' → ' + x.key.padEnd(11) + ' выросла ' + day(x.grown)
        + ' · космодром ' + day(x.port) + ' · первый свой корабль ' + day(x.ownShip) + ' · кораблей ' + (x.ships || 0)
        + ' · независимость ' + (x.indep != null ? day(x.indep) + ' (приток ' + x.indepIn + ' при содержании ' + x.indepUp + ' крипты в сутки)' : '—')); }
    for (const x of subsAll) console.log('    яч ' + x.life.slot + ' ' + x.life.planet.padEnd(20) + ' → ' + x.key.padEnd(11) + ' порядок ' + x.order
      + ' · основана ' + day(x.born) + ' · выросла ' + day(x.grown) + ' · жителей ' + x.pop + ' (макс ' + x.maxPop + ') · зданий ' + x.blds
      + (x.port != null ? ' · космодром ' + day(x.port) : '') + (x.science != null ? ' · науч.центр ' + day(x.science) : '')
      + (x.auto ? ' · САМА' : ' · не сама: ' + x.notAuto) + (x.goal ? ' · цель стройки: ' + x.goal : '')
      + (x.own ? ' · своих вахт ' + x.own : '') + (x.life.died != null ? ' · база погибла ' + day(x.life.died) : ''));
    const sci = lives.filter(L => L.miles.science != null);
    console.log('НАУЧНЫЙ ЦЕНТР: дошли ' + sci.length + ' из ' + lives.length
      + (sci.length ? ' · медиана ' + day(sci.map(L => L.miles.science - L.born).sort((a, b) => a - b)[sci.length >> 1]) + ' сут от рождения' : ''));
    // НАСЕЛЕНИЕ И ПИЩА у живых к концу (за последние полные сутки).
    {
      const A = alive.filter(L => L.labor), f1 = (x, d) => x == null ? '—' : x.toFixed(d);
      console.log('\nНАСЕЛЕНИЕ И ПИЩА (живые к концу, средние за последние сутки): безработных ' + f1(A.reduce((a, L) => a + L.labor.jobless, 0), 0)
        + ' из ' + A.reduce((a, L) => a + L.labor.pop, 0) + ' жителей · свободная мощность ферм ' + f1(A.reduce((a, L) => a + L.labor.spareSets, 0), 1) + ' наборов за такт');
      console.log('    яч  планета              жит  безраб  куп.наб/такт  фермы  загрузка  запас пищи  своб. наборов/такт');
      for (const L of A) console.log('    ' + String(L.slot).padStart(2) + '  ' + L.planet.padEnd(20) + String(L.labor.pop).padStart(4) + f1(L.labor.jobless, 1).padStart(8)
        + f1(L.labor.meals, 1).padStart(14) + (L.farms || '—').padStart(7) + (L.labor.farmLoad == null ? '—' : Math.round(L.labor.farmLoad * 100) + '%').padStart(10)
        + (L.labor.foodDays == null ? '—' : f1(L.labor.foodDays, 1) + ' сут').padStart(12) + f1(L.labor.spareSets, 1).padStart(20));
    }
    { const U = {}; for (const L of lives) for (const k in L.ups || {}) U[k] = (U[k] || 0) + L.ups[k];
      console.log('УЛУЧШЕНИЯ АВТОСТРОЙКОЙ (все жизни): шахты ' + ((U['Шахт'] || 0) + (U['Культиватор'] || 0)) + ' · фермы ' + (U['Ферм'] || 0)
        + ' · купола ' + (U['Купол'] || 0) + ' · производство ' + (U['Производств'] || 0)); }
    const avg = a => a.length ? (a.reduce((x, L) => x + L.hexes, 0) / a.length).toFixed(1) : '—';
    // ЗАПАС ЭНЕРГИИ (2026-12-14): средний запас в % ёмкости аккумуляторов и доля тактов с полными —
    // по классам колоний (с реактором / без). Копит Colony (col.enStat) с начала мира или с загрузки сохранения.
    { const L = all.map(x => x.save && x.save.alive && x.save.alive.state && x.save.alive.state.col).filter(c => c && c.enStat && c.enStat.n);
      const cls = [['с реактором', c => (c.buildings || []).some(b => b.kind === 'reactor' && !b.dead)], ['без реактора', c => !(c.buildings || []).some(b => b.kind === 'reactor' && !b.dead)]];
      console.log('ЗАПАС ЭНЕРГИИ (% ёмкости аккумуляторов, среднее по тактам):');
      for (const [nm, fn] of cls) { const A = L.filter(fn); if (!A.length) { console.log('  ' + nm + ': —'); continue; }
        const g = k => A.reduce((a, c) => a + c.enStat[k], 0), n = g('n');
        console.log('  ' + nm + ' (' + A.length + '): запас ' + (100 * g('fill') / n).toFixed(0) + '% · полные ' + (100 * g('full') / n).toFixed(0) + '% тактов'); } }
    console.log('ГЕКСОВ НА ПЛАНЕТЕ: у погибших в среднем ' + avg(dead) + ', у живых ' + avg(alive) + ', у дошедших до космодрома ' + avg(port));
    if (SHARED) {   // ТОРГОВЦЫ общего мира: деньги, сделки, станция и вахта
      const f = n => Math.round(n).toLocaleString('ru-RU'), gs = galaxy().stars;
      const T = SHARED_OUT.traders;
      console.log('\nТОРГОВЦЫ (' + T.length + '): старт ' + f(G.Npc.TRADER_CRYPTO) + ' крипты');
      for (const t of T) {
        const S = t.stats || {}, st = t.station;
        console.log('  #' + (t.id - 2000000) + ' ' + (gs[t.colStar] ? gs[t.colStar].name : '?').padEnd(16) + f(t.crypto).padStart(9) + ' крипты · продано ' + f(S.sold || 0)
          + ' · куплено ' + f(S.bought || 0) + ' · накопано ' + f(S.mined || 0) + ' · посадок ' + (S.visits || 0) + ' · ' + (t.job ? t.job.kind + (t.job.why ? ' (' + t.job.why + ')' : '') : '—') + (t.ship2 ? ' · клипер: ' + (t.job2 ? t.job2.kind + (t.job2.why ? ' (' + t.job2.why + ')' : '') : '—') : '')
          + (st ? ' · станция: вахта ' + (st.pop || 0) + ', производство ' + (st.buildings.some(b => b.kind === 'prod' && !b.dead) ? 'есть' : 'нет') + ', заказ ' + ((st.order || {}).mat || '—') + ', сделано ' + f(S.made || 0) : '')
          + ' · перепродажа: рейсов ' + (S.arbRuns || 0) + ', продано ' + f(S.arbQty || 0) + ' ед., прибыль ' + f(S.arbProfit || 0) + ', знает колоний ' + Object.keys(t.mem || {}).length+ ' · купил ' + JSON.stringify(S.byKey || {}) + (t.err ? ' · ОШИБКА ' + t.err : ''));
      }
      // СРЕЗ ПО ТОРГОВЦАМ (2026-12-14, слово пользователя: «не хватает среза по торговцам касательно их флота, торгового оборота и
      // построек станций и вех, к которым они пришли»). Только читает состояние; своих расчётов нет.
      console.log('\nТОРГОВЦЫ — СРЕЗ (флот, оборот, станция, вехи лестницы станции):');
      const shipState = x => !x ? '—' : x.dead ? 'погиб' : x.sos ? 'SOS' : x.towedBy ? 'на тросе' : x.landed ? 'сел' : x.planet != null ? 'на орбите' : 'в полёте';
      const sum = { sold: 0, bought: 0, mined: 0, arb: 0, enSold: 0, ships: 0, dead: 0, sos: 0, step: [0, 0, 0, 0, 0, 0] };
      for (const t of T) {
        const S = t.stats || {}, st = t.station, id = '#' + (t.id - 2000000);
        const fleet = [['баржа', t.ship], ['клипер', t.ship2], ['спасатель', t.rescue]].concat(((st && st.fleet) || []).map(x => ['станции', x])).filter(([, x]) => x);
        for (const [, x] of fleet) { sum.ships++; if (x.dead) sum.dead++; if (x.sos) sum.sos++; }
        sum.sold += S.sold || 0; sum.bought += S.bought || 0; sum.mined += S.mined || 0; sum.arb += S.arbProfit || 0; sum.enSold += S.enSoldSum || 0;
        console.log('  ' + id + ' ' + (gs[t.colStar] ? gs[t.colStar].name : '?') + ' · крипта ' + f(t.crypto) + ' (старт ' + f(G.Npc.TRADER_CRYPTO) + ')');
        console.log('     флот ' + fleet.length + ': ' + fleet.map(([r, x]) => r + ' «' + x.design + '» ' + shipState(x)
          + ', трюм ' + f(G.Ship.cargoUsed ? G.Ship.cargoUsed(x) : 0) + (x.tpUsed ? ', телепорт ' + x.tpUsed : '')).join(' · '));
        const top = Object.entries(S.byKey || {}).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 6).map(([k, v]) => k + ' ' + f(v)).join(', ');
        const nD = fleet.reduce((a, [, x]) => ({ buy: a.buy + ((x.deals || {}).buy || 0), sell: a.sell + ((x.deals || {}).sell || 0) }), { buy: 0, sell: 0 });
        sum.nBuy = (sum.nBuy || 0) + nD.buy; sum.nSell = (sum.nSell || 0) + nD.sell;
        console.log('     оборот ' + f((S.sold || 0) + (S.bought || 0)) + ' крипты: продано на ' + f(S.sold || 0) + ' (сделок ' + nD.sell + '), куплено на ' + f(S.bought || 0) + ' (сделок ' + nD.buy + '), накопано ' + f(S.mined || 0) + ' ед., посадок ' + (S.visits || 0)
          + ' · перепродажа: рейсов ' + (S.arbRuns || 0) + ', прибыль ' + f(S.arbProfit || 0) + ' · энергия чужим: ' + f(S.enSold || 0) + ' за ' + f(S.enSoldSum || 0) + (S.enSold ? ' (по ' + (S.enSoldSum / S.enSold).toFixed(2) + ')' : '') + ', зарядок кораблей колоний ' + (S.enCol || 0) + ', своим ' + f(S.enOwn || 0)
          + ' · прыжков телепортом ' + (S.tp || 0) + (top ? ' · по статьям: ' + top : ''));
        console.log('     верфь: заказов ' + (S.orders || 0) + ' на ' + f(S.shipsPaid || 0) + ', получено кораблей ' + (S.shipsGot || 0) + (t.order ? ', ждёт: ' + t.order.name : '')
          + ' · угнал ' + (S.captured || 0) + ', потерял угоном ' + (S.lostShips || 0) + ' · выкуп: заплатил ' + (S.ransomN || 0) + ' на ' + f(S.ransomPaid || 0) + ', получил ' + (S.ransomGotN || 0) + ' на ' + f(S.ransomGot || 0)
          + (t.err ? ' · ОШИБКА: ' + String(t.err).slice(0, 140) : ''));
        if (!st) { console.log('     станции нет'); continue; }
        const L = st.buildings.filter(b => !b.dead), has = k => L.some(b => b.kind === k);
        const cnt = {}; for (const b of L) { const k = b.kind + (b.lvl > 1 ? ' ' + b.lvl + ' ур.' : ''); cnt[k] = (cnt[k] || 0) + 1; }
        let cap = 0, used = 0; try { cap = G.Colony.capacity(st); used = G.Colony.used(st); } catch (e) {}
        console.log('     станция: ' + Object.entries(cnt).map(([k, n]) => k + (n > 1 ? ' ×' + n : '')).join(', ') + ' · в стройке ' + ((st.sites || []).map(x => x.kind).join(', ') || '—')
          + ' · вахта ' + (st.pop || 0) + ' · склад ' + f(used) + ' из ' + f(cap) + ' · энергия ' + f(st.energy || 0));
        // Лестница целей станции (План, 6 ступеней): 1 автономность — производство и ферма с вахтой; 2 космодром и свои корабли;
        // 3 атомный реактор и колониальный модуль (реактор ставится даром — stationPower, поэтому засчитывается только с космодромом);
        // 4 портал; 5 телепорт станции (в коде нет); 6 вторая станция.
        const steps = [has('prod') && has('farm') && (st.pop || 0) > 0, has('port'), has('port') && has('st_reactor'), has('portal'), false, !!t.station2];
        steps.forEach((v, i) => { if (v) sum.step[i]++; });
        console.log('     вехи: ' + ['автономность', 'космодром', 'реактор+колон.', 'портал', 'телепорт станции', 'вторая станция'].map((n, i) => (steps[i] ? '✓ ' : '— ') + n).join(' · '));
      }
      { const C = (SHARED_OUT.colonies || []).filter(Boolean);
        const R = C.filter(c => c.rescuer), RS = C.reduce((a, c) => { const x = c.rescueStats || {}; a.cap += (x.captureCrew || 0) + (x.captureTow || 0); a.life += x.rescueLife || 0; return a; }, { cap: 0, life: 0 });
        console.log('  КОЛОНИИ: спасателей ' + R.length + ' (живых ' + R.filter(c => !c.rescuer.dead).length + '), угнали кораблей ' + RS.cap + ', спасли пищей ' + RS.life
          + ', выкупов получили ' + C.reduce((a, c) => a + (c.ransomGotN || 0), 0) + ' на ' + f(C.reduce((a, c) => a + (c.ransomGot || 0), 0))
          + ', заказов кораблей принято ' + C.reduce((a, c) => a + ((c.notes || []).filter(n => /принял заказ/.test(n.text || n)).length), 0)
          + (C.some(c => c.rescueErr) ? ' · ОШИБКА спасателя: ' + String(C.find(c => c.rescueErr).rescueErr).slice(0, 140) : '')); }
      { const C = (SHARED_OUT.colonies || []).filter(Boolean), T = C.reduce((a, c) => { const x = c.tradeIn || {}; a.n += x.n || 0; a.sum += x.sum || 0; a.ln += x.lotN || 0; a.ls += x.lotSum || 0; a.bn += x.bountyN || 0; a.bs += x.bountySum || 0; if (x.n) a.cols++; return a; }, { n: 0, sum: 0, ln: 0, ls: 0, bn: 0, bs: 0, cols: 0 });
        // заказ с запасом (2026-12-14): сколько колонии купили у торговцев и сколько из этого — по заявкам, поднятым до лота
        console.log('  ПОКУПКИ КОЛОНИЙ У ТОРГОВЦЕВ: сделок ' + T.n + ' на ' + f(T.sum) + ' у ' + T.cols + ' колоний; по заявкам с запасом ' + T.ln + ' на ' + f(T.ls) + '; по заданиям с наградой ' + T.bn + ', наград выплачено ' + f(T.bs)); 
        { const B = G.Colony.bankStat(); console.log('  ЗАДАНИЯ БАНКА ИГРЫ за прогон: открыто ' + B.made + ', выполнено ' + B.done + ', доставок ' + B.n + ', выплачено ' + f(B.sum)
            + ' · из них общей биржи: ' + (B.exN || 0) + ' доставок на ' + f(B.exSum || 0) + ' · заработали торговцы ' + f((SHARED_OUT.traders || []).reduce((a, t) => a + ((t.stats || {}).bank || 0), 0)) + ', рейсов под задания ' + (SHARED_OUT.traders || []).reduce((a, t) => a + ((t.stats || {}).taskRuns || 0), 0)
            + ' (' + Object.entries(B.by).sort((a, b) => b[1].sum - a[1].sum).slice(0, 8).map(([k, v]) => k + ' ' + f(v.n)).join(', ') + ')'); }
        { const W = G.Colony.bankStat().crew || {}; console.log('  ЗАДАНИЯ «ВАХТА И ПИЩА» (банк): взято ' + (W.take || 0) + ', довезено ' + (W.done || 0) + ', сорвано ' + (W.fail || 0) + ', людей ' + (W.people || 0) + ', пищи ' + f(W.food || 0) + ' · банк потратил ' + f(W.sum || 0) + ', из них перевозчикам за рейс ' + f(W.pay || 0)); }
        { const X = SHARED_OUT.exchange || {}, K = X.tk || {}, A0 = Object.values(X.audit || {}); let A = A0; const pc = n => A.length ? Math.round(100 * n / A.length) + ' %' : '—';
          console.log('  ЗАДАНИЯ У ТОРГОВЦЕВ (с начала счёта): вид | взято | сдано | сорвано | выручка | закупка | пища в рейсе | прибыль | убыточных (на сумму)');
          const S0 = { take: 0, done: 0, fail: 0, n: 0, rev: 0, buy: 0, exp: 0, loss: 0, lossSum: 0 };
          const line = (k, v) => console.log('    ' + k + ' | ' + v.take + ' | ' + v.done + ' | ' + v.fail + ' | ' + f(v.rev) + ' | ' + f(v.buy) + ' | ' + f(v.exp) + ' | ' + f(v.rev - v.buy - v.exp) + ' | ' + v.loss + ' (' + f(v.lossSum) + ')');
          for (const k of Object.keys(K)) { line(k, K[k]); for (const q in S0) S0[q] += K[k][q]; } line('ВСЕГО', S0);
          for (const st of [false, true]) { A = A0.filter(a => !!a.st === st);
          const R = [0, 1, 2, 3].map(r => A.filter(a => a.r === r)), sum = L => f(L.reduce((a, x) => a + x.v, 0));
          console.log('  РЕНТАБЕЛЬНОСТЬ ЗАДАНИЙ ' + (st ? 'СТАНЦИЙ' : 'КОЛОНИЙ') + ' (' + A.length + ', лучший случай за жизнь задания): рентабельно ' + R[3].length + ' (' + pc(R[3].length) + ', на ' + sum(R[3]) + '), прибыль меньше порога ' + R[2].length + ' (' + pc(R[2].length) + '), в продаже только дороже оплаты ' + R[1].length + ' (' + pc(R[1].length) + ', на ' + sum(R[1]) + '), нигде не продаётся ' + R[0].length + ' (' + pc(R[0].length) + ', на ' + sum(R[0]) + ')');
          for (const r of [0, 1, 2, 3]) { const B = {}; for (const a of R[r]) B[a.k] = (B[a.k] || 0) + 1; if (R[r].length) console.log('    ' + ['не продаётся', 'дороже оплаты', 'мало прибыли', 'рентабельно'][r] + ': ' + Object.entries(B).sort((a, b) => b[1] - a[1]).map(x => x.join(' ')).join(', ')); } }
          console.log('  БИРЖА СВОИМИ ЛОТАМИ: куплено по заданиям на ' + f((X.stats || {}).ownBuy || 0) + ', продано на ' + f((X.stats || {}).ownSell || 0) + ', лежит на ' + f((X.lots || []).filter(l => l.owner === 'bank').reduce((a, l) => a + l.qty * l.price, 0)));
          const C = Object.values(X.carry || {}); console.log('    ждёт второго этапа: партий ' + C.length + ', штук ' + f(C.reduce((a, b) => a + b.n, 0))); }
        { const X = G.Colony.scrapStat(); console.log('  РАЗОБРАНО КОРАБЛЕЙ: ' + X.n + ', из них с заменой на совершеннее ' + X.swap); }
        { const R = G.Colony.REFIT || {}; console.log('  ПЕРЕСТРОЕНО КОРАБЛЕЙ NPC: ' + (R.n || 0) + ' (смена задачи ' + (R.role || 0) + ', улучшение шахтёров ' + (R.up || 0) + ')'); }
        { const ST = G.Colony.subTrade(), TT = SHARED_OUT.traders || []; const g = k => TT.reduce((a, t) => a + ((t.stats || {})[k] || 0), 0);
          { const X = SHARED_OUT.exchange || {}, XS = X.stats || {}, L = X.lots || [], byK = {};
            for (const l of L) byK[l.key] = (byK[l.key] || 0) + l.qty;
            console.log('  ОБЩАЯ БИРЖА: выставлено лотов ' + (XS.listed || 0) + ' (' + f(XS.listedQty || 0) + ' ед.), выкуплено сделок ' + (XS.deals || 0) + ' (' + f(XS.qty || 0) + ' ед. на ' + f(XS.sum || 0)
              + ', комиссия ' + f(XS.fee || 0) + '), снято своих ' + f(XS.take || 0) + ' · заказов колоний «на биржу» ' + (XS.consign || 0) + ' (перевозка обещана ' + f(XS.consignFee || 0) + ', оплачено из выручки ' + f(XS.carryPaid || 0) + ')'
              + ' · рейсов колоний на биржу ' + (XS.colTrips || 0) + ' (выставлено ' + f(XS.colListed || 0) + ' ед., куплено на ' + f(XS.colBought || 0) + ')' + ' · в лотах сейчас ' + L.length + ': ' + Object.entries(byK).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => k + ' ' + f(n)).join(', '));
            console.log('  ТОРГОВЦЫ НА БИРЖЕ: куплено станциями ' + f(g('exBought')) + ', выставлено ' + f(g('exListed')) + ' ед., перепродажа с биржи ' + f(g('exArb'))); }
          { const M = (((SHARED_OUT.exchange || {}).stats || {}).make) || { n: 0, sum: 0, lots: 0, out: 0, by: {} };
            console.log('  БУРЫ И ПИЩА ОТ БАНКА: ' + f(M.n) + ' ед. на ' + f(M.sum) + ' (сырьё из лотов на ' + f(M.lots) + ') ' + JSON.stringify(M.by) + ' · буров колонии забрали из своих лотов ' + f(((SHARED_OUT.exchange || {}).stats || {}).colDrills || 0)); }
          { const X = SHARED_OUT.exchange || {}, r = o => Object.values(o || {}).map(T => T.k + ' ' + f(T.left) + ' из ' + f(T.qty)).join(', ') || 'нет'; console.log('  ЗАДАНИЯ БИРЖИ сейчас: ' + r(X.tasks) + ' · заявок банка ' + Object.keys(X.wants || {}).length); }
          { const M = (((SHARED_OUT.exchange || {}).stats || {}).ships) || { n: 0, sum: 0, lots: 0, out: 0, who: {}, by: {} }, w = k => { const x = M.who[k] || { n: 0, sum: 0 }; return x.n + ' на ' + f(x.sum); };
            console.log('  КОРАБЛИ У БАНКА: ' + M.n + ' на ' + f(M.sum) + ' — колонии ' + w('col') + ', торговцы ' + w('trader') + ', станции ' + w('station') + ' · по сборкам: ' + (Object.entries(M.by).map(([k, x]) => k + ' ' + x.n + ' на ' + f(x.sum)).join(', ') || 'нет')
              + ' · сырьё и компоненты из лотов на ' + f(M.lots) + ' · с верфей: заказов ' + g('orders') + ' на ' + f(g('shipsPaid'))); }
          console.log('  ПОКУПКИ СУБКОЛОНИЙ У ТОРГОВЦЕВ: сделок ' + ST.n + ' на ' + f(ST.sum) + ', по заданиям ' + ST.bountyN);
          console.log('  ТОРГОВЦЫ: рейсов перепродажи ' + g('arbRuns') + ', выходов копать на продажу (баржа) ' + g('mineSale') + ', накопано ' + f(g('mined')) + ' ед., продано на ' + f(g('sold')) + ', куплено на ' + f(g('bought')) + ' (на развитие ' + f(g('devSpent')) + ')'
            + ' · вахт в субколонии ' + g('crewN') + ' (' + g('crewPeople') + ' чел., наград ' + f(g('crewPaid')) + ')');
          const CC = (SHARED_OUT.colonies || []).filter(Boolean); console.log('  КОЛОНИИ: крипта всего ' + f(CC.reduce((a, c) => a + (c.crypto || 0), 0)) + ' · бюджет биржи всего ' + f(CC.reduce((a, c) => { try { return a + (G.Colony.prices(c)._budget || 0); } catch (e) { return a; } }, 0)) + ' · заявок на покупку ' + CC.reduce((a, c) => { try { const P = G.Colony.prices(c); return a + Object.keys(P).filter(k => P[k] && P[k].act === 'buy').length; } catch (e) { return a; } }, 0)); } }
      // ВЫБРОШЕНО (2026-12-14, «заведи счётчики выброшенных избытков, чтоб понимать, что выбрасывается»): с начала мира, по видам,
      // по причинам (своя добыча не влезла / вытеснено ради редкого / трюм корабля) и по цене биржи RESOURCE_VALUE
      { const C = (SHARED_OUT.colonies || []).filter(Boolean), RV = (typeof RESOURCE_VALUE !== 'undefined' ? RESOURCE_VALUE : G.RESOURCE_VALUE) || {};
        const tot = {}, by = {}, cols = {};
        for (const c of C) { for (const k in c.waste || {}) { tot[k] = (tot[k] || 0) + c.waste[k]; if (c.waste[k] > 0) cols[k] = (cols[k] || 0) + 1; }
          for (const w in c.wasteBy || {}) for (const k in c.wasteBy[w]) { const b = by[k] = by[k] || {}; b[w] = (b[w] || 0) + c.wasteBy[w][k]; } }
        const keys = Object.keys(tot).sort((a, b) => tot[b] - tot[a]), why = { mine: 'добыча не влезла', push: 'вытеснено', buy: 'место под покупку', ship: 'трюм', other: 'до учёта причин' };
        console.log('  ВЫБРОШЕНО КОЛОНИЯМИ (с начала мира): ' + f(keys.reduce((a, k) => a + tot[k], 0)) + ' ед. на ' + f(keys.reduce((a, k) => a + tot[k] * (RV[k] || 0), 0)) + ' крипты');
        for (const k of keys) { const b = by[k] || {}, known = Object.values(b).reduce((a, v) => a + v, 0);
          if (tot[k] - known > 1) b.other = tot[k] - known;
          console.log('    ' + k.padEnd(9) + f(tot[k]).padStart(12) + ' ед. · ' + f(tot[k] * (RV[k] || 0)).padStart(11) + ' крипты · у ' + cols[k] + ' колоний · '
            + Object.keys(b).sort((x, y) => b[y] - b[x]).map(w => why[w] + ' ' + f(b[w])).join(', ')); } }
      console.log('  ИТОГО: оборот ' + f(sum.sold + sum.bought) + ' крипты (продано на ' + f(sum.sold) + ' — сделок ' + (sum.nSell || 0) + ', куплено на ' + f(sum.bought) + ' — сделок ' + (sum.nBuy || 0) + '), накопано ' + f(sum.mined) + ', перепродажа ' + f(sum.arb)
        + ', энергия чужим на ' + f(sum.enSold) + ' (зарядок кораблей колоний ' + T.reduce((x, t) => x + ((t.stats || {}).enCol || 0), 0) + ')' + ' · кораблей ' + sum.ships + ' (погибло ' + sum.dead + ', в SOS ' + sum.sos + ') · вехи: '
        + ['автономность', 'космодром', 'реактор+колон.', 'портал', 'телепорт станции', 'вторая станция'].map((n, i) => n + ' ' + sum.step[i] + '/' + T.length).join(', '));
      // СТАНЦИИ ПО СТАТЬЯМ (2026-12-14, слово пользователя: «нужно применять решения, что есть у колоний, но для станций») —
      // тот же Colony.ledger, что у колоний (tools/ledger.js): приход и расход каждого сырья в сутки, энергия, флаги; плюс
      // состояние рабочих модулей. Своих расчётов здесь нет.
      console.log('\nСТАНЦИИ ПО СТАТЬЯМ (Colony.ledger, в сутки):');
      for (const t of T) { const st = t.station; if (!st) continue;
        let Lg; try { Lg = G.Colony.ledger(st); } catch (e) { console.log('  #' + (t.id - 2000000) + ' ошибка баланса: ' + String(e).slice(0, 120)); continue; }
        const ships = [t.ship, t.ship2, t.rescue].concat(st.fleet || []).filter(x => x && !x.dead && x.star === st.star && x.planet === st.planet);
        const hands = ships.reduce((a, x) => a + G.Ship.crew(x), 0);
        const B = st.buildings.filter(b => !b.dead && b.kind !== 'station' && b.kind !== 'hold')
          .map(b => b.kind + (b.lvl || 1) + (b.unpaid > st.t ? ' стоит: нечем платить' : '') + (b.off ? ' без энергии' : '') + (b.missed ? ' долг ' + b.missed : ''));
        const E = Lg.energy || {};
        console.log('  #' + (t.id - 2000000) + ' вахта ' + (st.pop || 0) + ' + экипажей на станции ' + hands + ' · ' + (B.join(', ') || 'рабочих модулей нет')
          + ' · крипта ' + f(t.crypto) + ' · батарей ' + f((st.comp || {}).energy1 || 0) + ', пищи ' + f((st.comp || {}).food1 || 0) + ', буров ' + f((st.comp || {}).equip1 || 0)
          + ', паёк ' + f(st.food || 0) + ' · кораблей ' + (st.fleet || []).filter(x => !x.dead).length + ', с верфей ' + ((t.stats || {}).shipsGot || 0));
        console.log('     энергия за такт: спрос ' + f(E.demand || 0) + ' · получено ' + f(E.got || 0) + ' из ' + f(E.need || 0) + ' · батарей делать до ' + f(E.makeDay || 0) + '/сут, расход ' + f(E.battOut || 0) + '/сут');
        for (const [k, r] of Object.entries(Lg.raw || {}).sort((a, b) => (a[1].days ?? 1e9) - (b[1].days ?? 1e9)))
          console.log('     ' + k.padEnd(9) + ' приход ' + f(r.in).padStart(7) + ' · расход ' + f(r.out).padStart(7) + ' · запас ' + f(r.stock).padStart(8)
            + (r.days != null && isFinite(r.days) ? ' · на ' + r.days.toFixed(1) + ' сут' : '') + ' · ' + Object.entries(r.why).map(([w, v]) => w + ' ' + f(v)).join(', '));
        for (const fl of Lg.flags || []) console.log('     ⚠ ' + fl);
      }
      // СПАСЕНИЕ И УГОН (2026-12-13): спасатели торговцев, эпизоды SOS и чем кончились
      const nm = o => /^trader:/.test(o) ? 'торговец #' + (+o.slice(7) - 2000000) : /^npc:/.test(o) ? 'колония ' + (gs[+o.slice(4)] ? gs[+o.slice(4)].name : '?') : o;
      { const by = o => Object.keys(o).sort((a, b) => o[b] - o[a]).map(k => k + ' ' + o[k]).join(', ') || 'нет';   // 2026-12-23
    if (SHARED) { const V = G.World.traderList().filter(t => t.station).map(t => ({ n: t.id % 100, S: t.station, subs: Object.values(t.station.npcSubs || {}) }));   // вахты станций торговцев (stationDig)
      console.log('\nВАХТЫ СТАНЦИЙ ТОРГОВЦЕВ: ' + V.reduce((a, x) => a + x.subs.length, 0) + ' у ' + V.filter(x => x.subs.length).length + ' станций из ' + V.length);
      for (const x of V) console.log('  #' + x.n + ' ' + (x.subs.map(c => c.name || c.star + ':' + c.planet).map((nm, i) => { const c = x.subs[i]; return nm + ' за ' + (c.want || []).join(', ') + ': шахт ' + Colony.live(c).length + ', рабочих ' + c.pop + ', добыча ' + JSON.stringify(c.minedNow || {}) + ', склад ' + Math.round(Colony.volSum(c.stock)); }).join('; ') || 'нет')
        + (x.S.digNeed ? ' · копит набор: ' + x.S.digNeed.key + (x.S.digNeed.add ? ' (ещё шахта)' : '') + ' — ' + (x.S.digWhy || '') : '') + ' · от вахт получено ' + JSON.stringify(Object.fromEntries(Object.entries(x.S.fromSubs || {}).map(([k, v]) => [k, Math.round(v)])))); }
        console.log('\nСТРОЙКИ ИЗ ЗАПАСА (приход после них не в минусе): ' + by(G.Colony.RES_N) + '\nПАРАЛЛЕЛЬНЫЕ СТРОЙКИ: ' + by(G.Colony.PAR_N) + '\nСНЕСЕНО СТАНЦИЯМИ НЕНУЖНОГО: ' + (by(G.Colony.RAZE_ST || {}) || 'ничего')); }
      console.log('\nСПАСАТЕЛИ: ' + T.filter(t => t.rescue).length + ' из ' + T.length + ' · ЖО своим ' + T.reduce((a, t) => a + ((t.stats || {}).rescueLife || 0), 0)
        + ' · трос ' + T.reduce((a, t) => a + ((t.stats || {}).rescueTow || 0), 0) + ' · угнано новым экипажем ' + T.reduce((a, t) => a + ((t.stats || {}).captureCrew || 0), 0)
        + ', тросом ' + T.reduce((a, t) => a + ((t.stats || {}).captureTow || 0), 0) + ' · ЖО со склада станции ' + f(T.reduce((a, t) => a + ((t.stats || {}).dockFood || 0), 0)) + ' пищи, новый экипаж на станции ' + T.reduce((a, t) => a + ((t.stats || {}).dockRevive || 0), 0) + ' · опоздали ' + T.reduce((a, t) => a + ((t.stats || {}).rescueLate || 0), 0));
      for (const t of T) if (t.rescue) { const r = t.rescue, j = t.rjob || {};
        console.log('  #' + (t.id - 2000000) + ' спасатель: ' + (gs[r.star] ? gs[r.star].name : '?') + ':' + r.planet + ' · ' + (j.kind === 'fly' ? 'летит (' + (j.why || j.phase) + ')' : (j.why || j.kind)) + ' · колонистов ' + (r.pax || 0) + ' · пища ' + f((r.cargo || {}).food || 0)
          + (r.tow ? ' · на тросе #' + r.tow : '') + ((t.prizes || []).length ? ' · добыча: ' + t.prizes.map(p => p.design + ' (у ' + nm(p.prize.from) + ')').join(', ') : '') + ((t.stats || {}).lostShips ? ' · потерял угоном ' + t.stats.lostShips : '')); }
      const all = G.Npc.allShips(), byKey = k => all.find(x => G.Npc.keyOf(x) === k), stolen = {};
      for (const t of T) for (const p of t.prizes || []) stolen[p.prize.from + '#' + p.prize.was] = t;
      const eps = Object.values(SOS_SEEN);
      console.log('ЭПИЗОДЫ SOS: ' + eps.length);
      for (const e of eps) {
        const x = byKey(e.key), th = stolen[e.key];
        const res = th ? 'угнан торговцем #' + (th.id - 2000000) : !x ? 'погиб' : G.Ship.sosOf(x.ship) ? (x.ship.sos !== e.sos ? 'спасён, потом снова SOS' : x.ship.towedBy ? 'на тросе' : 'ждёт помощи') : 'спасён';
        console.log('  ' + day(e.t / COL.TICK_MS) + ' сут  #' + e.id + ' ' + (e.design || '?') + ' (' + nm(e.owner) + ') у ' + (gs[e.star] ? gs[e.star].name : '?') + ' → ' + res);
      }
    }
    if (argv.some(x => x === '--json' || x.startsWith('--json='))) fs.writeFileSync(path.resolve(ROOT, argv.find(x => x.startsWith('--json=')) ? argv.find(x => x.startsWith('--json=')).slice(7) : 'tools/.world.json'), JSON.stringify(lives, null, 1));
    process.exit(0);
  }).catch(e => { console.error(e.stack); process.exit(1); });
}

else if (argv.includes('--survive')) {
  const gal = galaxy();
  const rnd = G.mulberry32(arg('seed', 20261127));
  const pool = gal.stars.filter(s => s.zone === 1);
  // ПОСЕВ — ТОЛЬКО ПРИГОДНЫЕ МИРЫ (решение пользователя 2026-12-07: «засев только в мирах, где есть
  // жизнь в системе и есть осмирид в системе старта; в других случаях после проверки засев не
  // делаем»; «20 много для тестов… 5 чтоб просто проверить алгоритмы»). По умолчанию — 5 колоний.
  const N = arg('n', 5), picks = [];
  let skipped = 0;
  const hasOsmirid = (s, sys) => sys.planets.some(pl => G.PLANET_TYPES[pl.type].landable
    && G.generateSurface(pl, s).hexes.some(h => (h.res.osmirid || 0) > 0));
  while (picks.length < N && pool.length) {
    const s = pool.splice(Math.floor(rnd() * pool.length), 1)[0];
    const sys = G.generateSystem(s);
    const solid = x => G.PLANET_TYPES[x.type].landable && !G.PLANET_TYPES[x.type].lowOrbit;
    const pl = sys.planets.find(x => x.habitable && solid(x) && x.life !== 'none');
    if (!pl || !hasOsmirid(s, sys)) { skipped++; continue; }
    picks.push({ st: s, p: pl });
  }
  console.log('отбор: пропущено ' + skipped + ' систем без жизни или без осмирида');
  console.log('ПОСЕВ: ' + picks.length + ' колоний на периферии (зона 1), ' + TICKS + ' тактов, '
    + (ROUTE_ARG ? 'авторейсы «' + ROUTE_ARG + '»' : 'без рейсов') + ', seed ' + arg('seed', 20261127));
  console.log('планета                 звезда   жизнь     итог      насел  раб    крипта  план.ед  добыча  рейсов  токс(база+гексы−очист)  K    причина');
  let ok = 0; const toxAll = [], portRows = [];
  const details = [];
  for (const w of picks) {
    G.__log.length = 0;
    const r = simulate({ st: w.st, p: w.p, surf: G.generateSurface(w.p, w.st) }, TICKS, { startKit: true });
    const v = survived(r);
    // --detail: причина гибели по колонии — первые сносы (чего не хватило), склад, рейсы к соседям.
    if (argv.includes('--detail')) {
      const dem = G.__log.filter(l => !l.sup && /Разобрано за долги/.test(l.text));
      const why = [...new Set(dem.map(l => (l.text.match(/не хватило: ([^)]*)/) || [, '?'])[1]))].slice(0, 3).join(' | ');
      const crit = G.__log.filter(l => /не собран/.test(l.text)).map(l => l.text.replace(/.*не собран: /, '')).map(t => t.replace(/[0-9 %]+/g, '#'));
      const critTop = Object.entries(crit.reduce((a, k) => (a[k] = (a[k] || 0) + 1, a), {})).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, n]) => k + ' ×' + n).join('; ');
      const sk = r.col.stock;
      details.push(w.p.name.padEnd(22) + (v.ok ? 'ЖИВА ' : 'гибнет') + ' первый снос: ' + (dem[0] ? (dem[0].t / COL.DAY_TICKS).toFixed(1) + ' сут' : '—')
        + ' · не хватило: ' + (why || '—') + '\n      рейсов к соседям ' + JSON.stringify(r.col.critTrips || {}) + ' · дальний не собран: ' + (critTop || '—')
        + '\n      склад: осм ' + Math.round(sk.osmirid || 0) + ' крио ' + Math.round(sk.cryo || 0) + ' био ' + Math.round(sk.biomass || 0) + ' H2 ' + Math.round(sk.hydrogen || 0) + ' вода ' + Math.round(sk.water || 0) + ' рег ' + Math.round(sk.regolith || 0)
        + ' · буры ' + Math.round((r.col.comp || {}).equip1 || 0) + ' · здания: ' + Colony.live(r.col).map(b => b.kind).join(','));
    }
    if (v.ok) ok++;
    portRows.push({ name: w.p.name, m: r.miles, ok: v.ok, col: r.col });
    snapAdd(w, r, v.ok);
    const surf = G.generateSurface(w.p, w.st), e = Colony.ecology(r.col, surf), pr = r.col.popRates || {};
    toxAll.push({ tox: e.tox, extra: e.extra * COL.TOX_PER_EXTRA, base: e.base, ok: v.ok });
    const toxS = (e.tox + ' (' + e.base + '+' + e.extra * COL.TOX_PER_EXTRA + '−' + e.clean * COL.TOX_CLEAN + ')').padStart(22);
    console.log(w.p.name.padEnd(24) + w.st.type.key.padEnd(9) + String(w.p.life).padEnd(10)
      + (v.ok ? 'ЖИВА' : 'гибнет').padEnd(10) + String(v.last.pop).padStart(5) + (v.last.paid + '/' + v.last.jobs).padStart(6)
      + String(v.last.crypto).padStart(10) + String(v.last.uniq).padStart(9) + String(v.last.mined).padStart(8)
      + String(r.routeTrips || 0).padStart(8) + '  ' + toxS + String(Math.floor(pr.K || 0)).padStart(5) + '  ' + (v.why || ''));
  }
  const avg = f => (toxAll.reduce((a, x) => a + f(x), 0) / toxAll.length).toFixed(1);
  console.log('\nТОКСИЧНОСТЬ: средняя ' + avg(x => x.tox) + ', из неё от застройки гексов +' + avg(x => x.extra) + ' (максимум +' + Math.max(...toxAll.map(x => x.extra)) + ')');
  // Путь к космодрому: на каком такте пройдена каждая веха; где колония застряла.
  const STAGES = [['base', 'базовый набор'], ['mfarm', 'майнинг-ферма'], ['prod2', 'производство 2 ур.'], ['comps', 'компоненты на космодром'], ['port', 'КОСМОДРОМ']];
  const day = t => t == null ? '—' : (t / COL.DAY_TICKS).toFixed(1);
  console.log('\nПУТЬ К КОСМОДРОМУ (сутки)    ' + STAGES.map(x => x[1].slice(0, 12).padStart(13)).join('') + '   застряла на');
  for (const x of portRows) {
    const stuck = STAGES.find(st => x.m[st[0]] == null);
    const pr = Colony.live(x.col).find(b => b.kind === 'prod');
    const why = !stuck ? '' : stuck[0] === 'prod2' && pr ? ' (' + Colony.canUpgrade(x.col, pr) + ')'
      : stuck[0] === 'comps' ? ' (заказ ' + JSON.stringify(x.col.order) + ')' : '';
    console.log(x.name.padEnd(28) + STAGES.map(st => day(x.m[st[0]]).padStart(13)).join('') + '   ' + (stuck ? stuck[1] : 'дошла') + why + (x.ok ? '' : ' · гибнет'));
  }
  console.log('ДОШЛИ ДО КОСМОДРОМА: ' + portRows.filter(x => x.m.port != null).length + ' из ' + portRows.length
    + STAGES.map(st => ' · ' + st[1] + ' ' + portRows.filter(x => x.m[st[0]] != null).length).join(''));
  console.log('ВЫЖИЛО: ' + ok + ' из ' + picks.length + ' = ' + Math.round(ok / picks.length * 100) + '%');
  if (details.length) { console.log('\nПОДРОБНО (--detail):'); details.forEach(d => console.log('  ' + d)); }
  snapWrite();
  process.exit(0);
}

if (argv.includes('--spread')) {
  // Разброс по обитаемым планетам: где колония выходит в автономность, а где умирает. Стартовый
  // набор даётся ТОЛЬКО на планете спавна, поэтому в разбросе его нет — колония поднимается
  // с одного корабля, как любая вторая колония игрока.
  const gal = galaxy();
  const rows = [];
  for (let i = 0; i < gal.stars.length && rows.length < arg('n', 60); i++) {
    const star = gal.stars[i];
    const sys = G.generateSystem(star);
    const pl = sys.planets.find(x => x.habitable && G.PLANET_TYPES[x.type].landable);
    if (!pl) continue;
    const surf = G.generateSurface(pl, star);
    const r = simulate({ st: star, p: pl, surf }, TICKS, { startKit: argv.includes('--kit') });
    const last = r.hist[r.hist.length - 1], prev = r.hist[r.hist.length - 1 - COL.DAY_TICKS] || r.hist[0];
    rows.push({ name: pl.name, zone: star.zone, life: pl.life, auto: r.auto, pop: last.pop, uniq: last.uniq,
      alive: last.alive, mined: last.mined,
      acc: Math.round((last.s + last.c + last.e - prev.s - prev.c - prev.e) / COL.DAY_TICKS) });
  }
  console.log('разброс по ' + rows.length + ' обитаемым планетам (' + TICKS + ' тактов, набор '
    + (argv.includes('--kit') ? 'даётся' : 'не даётся') + '):');
  console.log('планета              зона жизнь    автоном  насел  план.ед  зданий  добыча  копит/такт');
  for (const r of rows) console.log(r.name.padEnd(20) + String(r.zone).padStart(4) + ' ' + r.life.padEnd(8)
    + (r.auto ? fmtT(r.auto) : '   нет  ').padStart(9) + String(r.pop).padStart(7) + String(r.uniq).padStart(9)
    + String(r.alive).padStart(8) + String(r.mined).padStart(8) + String(r.acc).padStart(12));
  const good = rows.filter(r => r.auto);
  const mines = rows.map(r => r.mined).sort((a, b) => a - b);
  console.log('\nрентабельны (вышли в автономность): ' + good.length + ' из ' + rows.length
    + ' = ' + Math.round(good.length / rows.length * 100) + '%'
    + (good.length ? ', медиана времени ' + fmtT(good.map(r => r.auto).sort((a, b) => a - b)[good.length >> 1]).trim() : ''));
  console.log('добыча по выборке: средняя ' + Math.round(mines.reduce((a, b) => a + b, 0) / Math.max(1, mines.length))
    + ', медиана ' + mines[mines.length >> 1]
    + ', у рентабельных минимум ' + (good.length ? Math.min(...good.map(r => r.mined)) : '—') + ' ед./такт');
  process.exit(0);
}

// --world отвечает асинхронно (ячейки — дочерние процессы): одиночный прогон ниже тогда не нужен.
if (!argv.includes('--world')) (function mainRun() {
const world = pickWorld(arg('star', null), arg('planet', null));
const r = simulate(world, TICKS, { startKit: !argv.includes('--nokit'), fresh: argv.includes('--fresh') });

if (argv.includes('--brief')) {
  const last = r.hist[r.hist.length - 1];
  const cm = r.col.comp || {};
  const subVol = Object.keys(r.subs || {}).reduce((x, k) => x + Colony.volSum(r.subs[k].stock), 0);
  const subPop = Object.keys(r.subs || {}).reduce((x, k) => x + (r.subs[k].pop || 0), 0);
  const port = Colony.has(r.col, 'port');
  console.log([
    'план.ед ' + r.col.uniq,
    'компонентов ' + Math.round(Colony.volSum(cm)),
    'космодром ' + (r.miles.port != null ? (r.miles.port / COL.DAY_TICKS).toFixed(1) + ' сут' : 'нет'),
    'кораблей ' + (G.__built || []).length,
    'насел ' + r.col.pop,
    'крипта ' + Math.round(r.col.crypto),
    'склад ' + Math.round(Colony.volSum(r.col.stock)),
    'добыча ' + last.mined,
    'отходы ' + Math.round(Object.values(r.col.waste || {}).reduce((x, v) => x + v, 0)),
    'снабженцев ' + Object.keys(r.subs || {}).length + (subPop ? ' (насел ' + subPop + ', склад ' + Math.round(subVol) + ')' : ''),
  ].join(' · '));
  process.exit(0);
}
console.log('ПЛАНЕТА: ' + world.p.name + ' (' + world.st.name + ', зона ' + world.st.zone + ', ' + world.p.type
  + ', кольцо жизни: ' + (world.p.habitable ? 'да' : 'нет') + ', жизнь: ' + world.p.life
  + ', гексов ' + world.surf.hexes.length + ')');
console.log('КОРАБЛЬ: ' + G.START_DESIGN + ' — трюм ' + Math.round(r.shipSt.capacity) + ' объёма, жизнеобеспечение на '
  + Ship.lifeCap(tbl, r.shipSt) + ' пищи (' + Ship.lifeTicks(tbl, r.ship, r.shipSt) + ' тактов при '
  + Ship.crew(r.ship) + ' душах), пассажиров ' + (r.ship.pax || 0));
console.log('ЦЕНЫ: шахта ' + (COL_BUILDING.mine_s.cost.s || 0) + ' структурного, производство '
  + (COL_BUILDING.prod.cost.s || 0) + '+' + (COL_BUILDING.prod.cost.c || 0) + ', ферма '
  + (COL_BUILDING.farm.cost.s || 0) + '+' + (COL_BUILDING.farm.cost.c || 0) + '+' + (COL_BUILDING.farm.cost.b || 0)
  + ', купол ' + (COL_BUILDING.dome.cost.s || 0) + '+' + (COL_BUILDING.dome.cost.c || 0) + '+' + (COL_BUILDING.dome.cost.b || 0)
  + '  (data/prices.json)');
console.log('ЭНЕРГИЯ: шахта ' + COL_BUILDING.mine_s.h2 + ' водорода за такт, купол ' + COL_BUILDING.dome.h2
  + ', производство ' + COL_BUILDING.prod.h2 + '; содержание сырьём: купол ' + COL_BUILDING.dome.up
  + ', ферма ' + COL_BUILDING.farm.up + ', генератор ' + COL_BUILDING.gen.up + ', шахты ' + COL_BUILDING.mine_s.up);

console.log('\nГЕКСЫ ПОД ПЕРВЫЕ ШАХТЫ (следующие садятся на следующие по ценности):');
for (const g in GROUPS) {
  const h = hexRank(world.surf, g)[0];
  const row = h ? GROUPS[g].map(k => k + ' ' + Math.round(h.res[k] || 0)).join(', ') : 'ресурса нет';
  const out = h ? GROUPS[g].reduce((a, k) => a + COL.MINE_K * (h.res[k] || 0), 0) : 0;
  console.log('  ' + GROUP_NAME[g].padEnd(16) + (h ? (h.q + ',' + h.r).padEnd(7) + h.type.padEnd(11) : ''.padEnd(18))
    + row.padEnd(46) + '→ ' + Math.round(out) + ' ед./такт');
}

console.log('\nХОД СТРОЙКИ:');
for (const [t, s] of r.events) console.log('  ' + fmtT(t) + '  (такт ' + String(t).padStart(4) + ')  ' + s);

console.log('\nСОСТОЯНИЕ КОЛОНИИ:');
console.log('  время      такт  насел  раб  пища  крипта  план.ед  структ  вычисл  энергонос  добыча  трюм  корабль');
for (const h of r.hist) {
  if (h.t % COL.DAY_TICKS !== 0 && h.t !== r.hist.length && h.t !== r.auto) continue;
  console.log('  ' + fmtT(h.t) + ' ' + String(h.t).padStart(5) + String(h.pop).padStart(7)
    + (h.paid + '/' + h.jobs).padStart(6)
    + String(h.food).padStart(6) + String(h.crypto).padStart(8) + String(h.uniq).padStart(9)
    + String(h.s).padStart(8) + String(h.c).padStart(8) + String(h.e).padStart(11)
    + String(h.mined).padStart(8) + String(h.hold).padStart(7)
    + (h.shipAt === 'route' ? '  авторейс' : h.shipAt ? '  ' + GROUP_NAME[h.shipAt] : '  —')
    + (h.powered ? '' : '  БЕЗ ЭНЕРГИИ')
    + (h.t === r.auto ? '   ← автономность' : ''));
}

const last = r.hist[r.hist.length - 1], prev = r.hist[r.hist.length - 1 - COL.DAY_TICKS] || r.hist[0];
console.log('\nИТОГ: ' + (r.auto ? 'автономность на такте ' + r.auto + ' (' + fmtT(r.auto).trim() + ' реального времени)' : 'АВТОНОМНОСТИ НЕТ'));
console.log('  живых зданий ' + last.alive + ' из ' + PLAN.length + ', население ' + last.pop
  + ', планетарных единиц ' + last.uniq + ', склад ' + last.usedCap + ' из ' + last.cap + ' объёма');
const per = n => (n >= 0 ? '+' : '') + Math.round(n / COL.DAY_TICKS) + ' ед./такт';
const dS = last.s - prev.s, dC = last.c - prev.c, dE = last.e - prev.e;
console.log('  накопление за последние сутки: структурные ' + per(dS) + ', вычислительные ' + per(dC)
  + ', энергоносители ' + per(dE) + '  (добыча шахт ' + last.mined + ' ед./такт)');
const acc = (dS + dC + dE) / COL.DAY_TICKS, share = last.mined ? acc / last.mined : 0;
console.log('  копит ' + Math.round(share * 100) + '% добычи'
  + (Math.abs(share) < 0.1 ? ' — равновесие' : share > 0 ? ' — копит слишком много' : ' — проедает запас'));
// Отходы: что колония выбросила за прогон, когда склад был полон (col.waste, js/colony.js).
{
  const w = r.col.waste || {}, keys = Object.keys(w).filter(k => w[k] >= 1).sort((a, b) => w[b] - w[a]);
  console.log('  отходы (выброшено при полном складе): ' + (keys.length
    ? keys.map(k => k + ' ' + Math.round(w[k]).toLocaleString('ru')).join(', ') : 'нет'));
  const cm = r.col.comp || {};
  console.log('  на складе: сырьё ' + Math.round(Colony.volSum(r.col.stock)).toLocaleString('ru') + ' объёма, пища '
    + Math.round(r.col.food) + ', компоненты ' + Math.round(Colony.volSum(cm)).toLocaleString('ru') + ' объёма ('
    + Object.keys(cm).filter(k => cm[k] > 0.5).map(k => k + ' ' + Math.round(cm[k]) + ' шт. по ' + Colony.volOf(k)).join(', ') + ')');
  // По видам: в новой экономике содержание платится КАЖДЫМ сырьём цены, и гибнут от одного вида.
  const sk = r.col.stock || {};
  console.log('  сырьё по видам: ' + Object.keys(sk).filter(k => sk[k] > 0.5).map(k => k + ' ' + Math.round(sk[k]).toLocaleString('ru')).join(', '));
  console.log('  майнинг-ферма 1 ур.: ' + COL.MFARM_CRYPTO + ' крипты за такт из ' + Math.round(COL.MFARM_H2) + ' водорода'
    + (ROUTE_ARG ? '; авторейсов ' + (r.routeTrips || 0) : ''));
}
// СНАБЖЕНЦЫ (ТЗ §8.31)
if (Object.keys(r.subs || {}).length) {
  console.log('\nКОЛОНИИ-СНАБЖЕНЦЫ:');
  console.log('  планета              насел  раб/мест  зданий  добыча  на складе  готово отдать  крипта');
  for (const key in r.subs) {
    const c = r.subs[key], [s2, i2] = key.split(':').map(Number);
    const sf = r.surfOf(s2, i2), sm = Colony.summary(c, sf);
    const give = Colony.subGive(c);
    const rate = Math.round(Object.values(sm.rate).reduce((a, v) => a + v, 0));
    console.log('  ' + (c.name || ('планета ' + i2)).padEnd(20) + String(c.pop).padStart(5)
      + (sm.workers + '/' + sm.jobs).padStart(10) + String(Colony.live(c).length).padStart(8)
      + String(rate).padStart(8) + String(Math.round(Colony.volSum(c.stock))).padStart(11)
      + String(Math.round(Colony.volSum(give))).padStart(15) + String(Math.round(c.crypto)).padStart(8));
    console.log('      склад: ' + JSON.stringify(c.stock) + ' · пропущено: ' + JSON.stringify(c.autoSkip || {}) + ' · здания: ' + Colony.live(c).map(b=>b.kind).join(',') + ' · want: ' + JSON.stringify(c.want));
    for (const l of (c.log || []).slice(0, 6)) console.log('      такт ' + l.t + ': ' + l.text);
  }
}
if (r.col.log.length) {
  console.log('\nПОСЛЕДНИЕ ЗАПИСИ ЖУРНАЛА КОЛОНИИ (его же видит игрок на экране):');
  for (const l of r.col.log.slice(0, +(process.env.LOGN || 12))) console.log('  такт ' + String(l.t).padStart(4) + '  ' + l.text);
}
})();
