// Общее состояние мира для всех экранов: какая галактика (seed), ФЛОТ игрока и КОЛОНИИ.
// Галактика не хранится — пересоздаётся из seed (детерминированно). В localStorage лежат seed,
// текущая звезда, корабли и колонии; адрес (?g=, ?star=) имеет приоритет.
//
// Корабль игрока — это АКТИВНЫЙ корабль флота. Старые обращения (World.design/fuel/ship) читают
// и пишут именно его, поэтому экраны галактики и системы о флоте знать не обязаны.
// ОДИН МИР НА ЭКРАН И ЕГО ПОПАП (слова пользователя 2026-12-30: «автопилот продолжает приказ, бой тоже продолжается; если так проще, можно сделать
// попапом»): меню корабля, открытое окном поверх карты системы (system.html → iframe ship.html?embed=1), берёт мир СТРАНИЦЫ-ХОЗЯИНА (window.OURO_WORLD),
// а не свою копию из хранилища: иначе две копии затирали бы друг друга при сохранении. Своё у попапа — только код и таблицы; команды мира — хозяина.
const WORLD_SHARED = (() => { try { return window.parent !== window && /[?&]embed=1/.test(location.search) && window.parent.OURO_WORLD || null; } catch (_) { return null; } })();
const World = WORLD_SHARED || (() => {
  // СЕТЕВАЯ ИГРА (js/online.js, game-server.js): мир живёт на сервере, страница хранит его копию под своим ключом — одиночная игра
  // в 'ouro.v3' не трогается. OURO_KEY ставит online.js до загрузки этого файла.
  const KEY = (typeof OURO_KEY === 'string' && OURO_KEY) || 'ouro.v3';
  const qs = new URLSearchParams(location.search);
  const load = () => Core.store.json(KEY, {}) || {};   // хранилище — услуга хозяина (js/core.js): localStorage страницы или память
  // ПЕСОЧНИЦА БОЕВОЙ КОМНАТЫ (system.html?room=1, 2026-12-27): мир читается как обычно, но ничего не записывается — ни в хранилище, ни в автосохранение
  // (Saves) и оповещения (Notify): полёт, урон и бой комнаты живут только в памяти страницы.
  const SANDBOX = qs.has('room');
  const save = () => { if (SANDBOX) return; Core.store.setJson(KEY, state); };

  let state = load();
  const seed = (parseInt(qs.get('g') || state.g || '1', 10) >>> 0) || 1;
  if (state.g !== seed) state = { g: seed }; // другая галактика — прежнее положение корабля не годится

  // ЧАСЫ МИРА ИЗ ПРОГОНА (tools/run2save.js): мир прогона живёт с нулевого такта, игра — по настенным часам. Все времена мира (такты,
  // рейсы, лоты) остаются как были, а «сейчас» этой страницы сдвигается: при первой загрузке мир продолжается ровно с того момента,
  // на котором прогон кончился (state.clockAt), дальше идёт вместе с настоящим временем (state.clock — сдвиг). Обычных игр не касается.
  { const real = Date.now.bind(Date);
    if (state.clockAt != null) { state.clock = real() - state.clockAt; delete state.clockAt; save(); }
    if (state.clock) { const d = state.clock; Date.now = () => real() - d; } }

  let gal = null;
  // ПЕРЕЕЗД ТОЧЕК ИНТЕРЕСА (state.poiMoves[номер] = { x, y, seed, gen, at }): ограбленная мёртвая станция исчезает вместе с локацией и появляется в новом
  // месте (poiRelocate) — галактика из seed, переезды накладываются поверх; счётчик state.poiMovesN — чтобы страница сетевой игры увидела переезд сервера
  let movesSeen = -1;
  function applyPoiMoves(g) {
    const M = state.poiMoves || {};
    for (const id in M) { const s = g.stars[+id], m = M[id]; if (!s || !s.poi || s.movedAt === m.at) continue;
      const r = Math.hypot(m.x, m.y), zone = zoneOf(Math.min(r, GALAXY_RADIUS_KPC * 0.999)), sector = sectorOf(m.x, m.y);
      Object.assign(s, { x: m.x, y: m.y, r, zone, sector, sectorKey: sectorKey(zone, sector), seed: m.seed, movedAt: m.at, gen: m.gen });
      if (s.poi === 'ruin') s.variant = (m.seed >>> 0) % 3;
      delete s.am; if (typeof systemForget === 'function') systemForget(s); }
    movesSeen = state.poiMovesN || 0; return g;
  }
  const galaxy = () => { if (!gal) gal = applyPoiMoves(generateGalaxy(seed)); else if ((state.poiMovesN || 0) !== movesSeen) applyPoiMoves(gal); return gal; };

  // Стартовая звезда — жёлтая на ОКРАИНЕ галактики (решение пользователя: «первоначальный
  // корабль нужно размещать на внешних звёздах вселенной на окраине, а не ближе к центру»).
  // Зона 1 — самый край (data.js GALAXY_ZONES), внутри неё берём самую дальнюю от центра: так
  // игрок начинает в бедном спокойном углу и растёт к центру, а не наоборот.
  //
  // И ОБЯЗАТЕЛЬНО С ЖИЗНЬЮ: на стартовой планете должна расти биомасса. Без неё пища только
  // искусственная, а она стоит 2000 энергии за единицу (ТЗ §8.7) — это 200 водорода, тогда как
  // лучший водородный гекс даёт 650 за такт на всю колонию. Прогон tools/colony.js показал, что
  // на безжизненной планете десять колонистов съедают вчетверо больше энергии, чем колония
  // способна добыть: население вымирает к десятым суткам, что бы игрок ни делал. Поэтому из
  // дальних жёлтых звёзд окраины берётся первая, у которой есть обитаемая планета с жизнью.
  // СТАРТ — ТОЛЬКО НА ОКРАИНЕ (слово пользователя 2026-12-23: «стартовое расселение у нас только на окраинных кругах»): одно правило для игрока, посева
  // и пересева колоний NPC (npc.js pickSpot) и прогона мира (tools/colony.js).
  const startZone = st => st.zone === 1;
  function startStarId() {
    const far = galaxy().stars
      .filter(st => st.type.key === 'yellow' && startZone(st))
      .sort((x, y) => (y.x * y.x + y.y * y.y) - (x.x * x.x + x.y * x.y));
    // Условие звезды — ТО ЖЕ, что у выбора планеты (startPlanetIndex со strict): годится звезда, у
    // которой есть планета, где колония ЖИВЁТ, а не только садится. Раньше здесь стоял свой список
    // признаков, и с порогом пригодности (2026-12-10) звезда и планета разошлись бы: звезда выбрана,
    // а планета на ней обречена, и игрок уходил в запасной вариант.
    for (const st of far.slice(0, 400)) if (startPlanetIndex(st.id, true) != null) return st.id;
    if (far[0]) return far[0].id;
    const any = galaxy().stars.find(st => st.type.key === 'yellow');
    return any ? any.id : 0;
  }

  // НОМЕР СТАРТОВОЙ ПЛАНЕТЫ — по тому же правилу, по которому выбрана стартовая звезда:
  // обитаемая, пригодная для посадки, С ЖИЗНЬЮ. Раньше корабль ставился на орбиту СЛУЧАЙНОЙ
  // пригодной для посадки планеты системы (system.js), и на голом камне игрок оставался без
  // стартовой колонии: её условие (planet.habitable) не выполнялось, а вместе с колонией не
  // появлялись ни стартовый капитал, ни склад. Теперь игра начинается там, где задумано.
  // УСЛОВИЕ ОДНО И ТО ЖЕ ДЛЯ ИГРОКА И ДЛЯ NPC (решение пользователя 2026-12-09: «и тоже старт у
  // обитаемого мира с жизнью, как и у NPC, всё идентично по условиям старта»). Поэтому правило живёт
  // здесь одно, а не копией в js/npc.js.
  //   strict — вернуть планету ТОЛЬКО если она обитаема, пригодна для посадки и С ЖИЗНЬЮ. Так сеются
  //   колонии NPC: на безжизненной планете колония гибнет от цены искусственной пищи, и сеять там
  //   бессмысленно. У игрока запасные варианты остаются на случай вырожденного мира — стартовая
  //   звезда всё равно выбрана по наличию такой планеты (startStarId).
  // ПОРОГ ПРИГОДНОСТИ У СТАРТОВОЙ ПЛАНЕТЫ (решение пользователя 2026-12-10, План §0е).
  // Купол убывает, когда Q < 0,5 (рост 2Q − 1, ТЗ §5.6), и с тяжестью пятым условием (§5.6.1)
  // появились миры тяжелее примерно 1,6 g, где колония обречена с первого такта — 6 % подходящих
  // по прочим признакам планет. Такие миры остаются в игре как трудная цель, но на СТАРТЕ не
  // выпадают ни игроку, ни NPC: правило выбора одно на обоих (ТЗ §8.35).
  // Q считается теми же raceFactors/planetEnv, что и рост купола, — своего порога тут нет.
  // С ЗАПАСОМ НА ПЕРВЫЕ ЗДАНИЯ (решение пользователя 2026-12-11: «да, с запасом»). Порог проверялся по голой
  // планете, и Варскну b / Улвеэл d (рост купола 0,01…0,05 при природной токсичности) вымирали от первой же шахты:
  // секция сверх первой на гексе — +1 токсичности, и рост уходил в минус, а очистным нужны компоненты 2 ур.,
  // которых без производства (+2) не сделать. Теперь условия меряются при токсичности ПОСЛЕ минимального набора
  // (производство + две шахты: вода и твёрдое — START_BUILT), и сытый купол должен при этом расти не меньше
  // START_GROW за такт (2Q − 1).
  const START_Q = 0.5;
  const START_GROW = 0.05;   // ДОПУЩЕНИЕ: запас роста сытого купола на старте
  const START_BUILT = ['prod', 'mine_b', 'mine_s'];
  const startToxAdd = () => {
    const cells = typeof BUILDING_CELLS === 'object' ? BUILDING_CELLS : { prod: 3, mine_b: 2, mine_s: 2 };
    const per = typeof COL === 'object' && COL.TOX_PER_EXTRA != null ? COL.TOX_PER_EXTRA : 1;
    return START_BUILT.reduce((a, k) => a + Math.max(0, (cells[k] || 1) - 1), 0) * per;
  };
  const startQ = (p, st) => {
    if (typeof raceFactors !== 'function' || typeof planetEnv !== 'function') return 1;
    const env = planetEnv(p, st);
    const k = raceFactors(env, (env.toxicity || 0) + startToxAdd());
    return k && isFinite(k.all) ? k.all : 0;
  };
  function startPlanetIndex(starId, strict) {
    const st = galaxy().stars[starId]; if (!st) return null;
    const ps = systemOf(st).planets;
    const live = p => p.habitable && PLANET_TYPES[p.type].landable && p.life !== 'none';
    let i = ps.findIndex(p => live(p) && 2 * startQ(p, st) - 1 >= Math.max(2 * START_Q - 1, START_GROW));
    if (i < 0 && strict) return null;        // посев NPC без запасных вариантов — ищем другую звезду
    // Запасные варианты для ИГРОКА: пусть мир будет трудным, но игра начнётся.
    if (i < 0) i = ps.findIndex(live);
    if (i < 0) i = ps.findIndex(p => p.habitable && PLANET_TYPES[p.type].landable);
    if (i < 0) i = ps.findIndex(p => PLANET_TYPES[p.type].landable);
    return i < 0 ? null : i;
  }

  // ---------- ФЛОТ ----------
  // Корабль: {id, design, star, planet, landed, fuel, cargo, food, pax, mine, seen}
  //   cargo — сырьё в трюме {ключ ресурса: единицы}; food — пища в жизнеобеспечении;
  //   pax    — пассажиры (колонисты, армия) сверх экипажа: каждый ест пищу как колонист;
  //   mine   — гекс, который корабль добывает: {q, r, since} (мс);
  //   seen   — какие оповещения игрок уже видел.
  // СТАРТ ТОРГОВЦЕМ (решение пользователя 2026-12-13, План «Старт торговцем», этап 2): НОВАЯ игра начинается на орбите
  // планеты, где рождается первая колония NPC (та же стартовая звезда и планета, что раньше были у игрока), на корабле
  // PLAYER_START_DESIGN, без своей колонии. Признак state.trader — у старых сохранений его нет, у них всё по-прежнему
  // (стартовая колония игрока, Ship.ensureStartColony).
  const PLAYER_START_CRYPTO = 1000;
  // СКОЛЬКО МИР ЖИВЁТ ДО ИГРОКА — выбор при «Новом мире» (слово пользователя 2026-12-28: «при нажатии новой игры позволь выбрать число дней с момента
  // старта (сколько отматывать вперёд)»): menu.html передаёт ?days=N (0…60), по умолчанию — сутки.
  const WARM_DAYS = qs.has('days') ? Math.max(0, Math.min(60, +qs.get('days') || 0)) : 1, WARM_MS = WARM_DAYS * 86400000;
  function initFleet() {
    const fresh = !(state.star >= 0) && !state.ship;
    if (!(state.star >= 0)) state.star = startStarId();
    if (fresh && typeof PLAYER_START_DESIGN === 'string') {
      state.trader = true;
      // КОШЕЛЁК БЕЗ КОЛОНИИ (этап 4, слово пользователя 2026-12-13: «стартовый баланс пока 1000 кредитов сделаем игроку»;
      // кредит = крипта, единица одна). Первая колония игрока стартового капитала COL.CRYPTO_START уже не получает —
      // кошелёк заведён (Colony.purseFunded).
      state.crypto = PLAYER_START_CRYPTO;
      // ВЫБОР СТАРТА (слово пользователя 2026-12-31): перед стартом — круг знаков зодиака и корабль (start.html); до выбора страницы игры ведут туда
      state.pickStart = true;
      // МИР ЖИВЁТ ДО ИГРОКА (слово пользователя 2026-12-18: «старт игрока делай спустя сутки со старта мира перемоткой, чтоб
      // мир был уже более-менее оживлённым»): колонии NPC и торговцы рождаются WARM_MS назад, пульс (heartbeat.js) прокручивает
      // их до «сейчас» по тактам; state.warm.t — докуда дошли (перезагрузка продолжает с него), null — готово.
      state.warm = WARM_MS > 0 ? { t: Date.now() - WARM_MS } : null;
    }
    state.fleet = [{
      id: 1, design: state.design || (state.trader ? PLAYER_START_DESIGN : typeof START_DESIGN === 'string' ? START_DESIGN : null),
      star: state.star, planet: state.ship ? state.ship.planet : startPlanetIndex(state.star),
      landed: state.ship ? !!state.ship.landed : !state.trader,   // торговец — на орбите колонии NPC
      fuel: typeof state.fuel === 'number' ? state.fuel : 1,
      cargo: {}, food: null, pax: 0, mine: null, seen: {},
    }];
    state.active = 1;
    // Экран системы читает положение корабля из state.ship — на новой игре его ещё нет.
    if (!state.ship && state.fleet[0].planet != null)
      state.ship = { planet: state.fleet[0].planet, landed: !!state.fleet[0].landed };
    save();
  }
  function fleet() {
    if (!Array.isArray(state.fleet) || !state.fleet.length) initFleet();
    return state.fleet;
  }
  function active() {
    const f = fleet();
    const a = f.find(s => s.id === state.active) || f[0];
    fixFlyable(a);
    // СТАРТОВАЯ ЗАГРУЗКА (ТЗ §5.8: реголит 300, водород 600, пища 200, буры, 10 колонистов).
    // Раньше её выдавал только экран планеты (planet-ui), поэтому игрок, начавший с карты
    // галактики, летал с пустым трюмом и без колонистов — основать колонию было некем.
    if (!a.seeded && typeof Ship !== 'undefined' && Ship.ensureStart) Ship.ensureStart(a);
    return a;
  }
  // ПЕРЕХОД НА 18 МОДУЛЕЙ (ТЗ §7.0, 2026-12-06): раньше укомплектованным был «Шатл 2 Скоростной»,
  // теперь стартовый корабль — фрегат (START_DESIGN), а прежний шаттл стал обычной формой без
  // оборудования. У тех, кто начал играть до этого, корабль остался бы без двигателей — такой
  // не летает вовсе. Поэтому один раз переводим его на стартовый фрегат; если игрок собрал свой
  // корабль сам и двигатели на нём есть, ничего не трогаем.
  function fixFlyable(s) {
    if (!s || s.fixed18 || typeof findDesign !== 'function' || typeof designModules !== 'function') return;
    s.fixed18 = true;
    const d = s.design && shipDesign(s);
    if (d && !designModules(d).some(k => isEngine(k)) && typeof START_DESIGN === 'string') {
      s.design = START_DESIGN; delete s.tank; delete s.charge; s.fuel = 1;
      if (state.design) state.design = START_DESIGN;
    }
    save();
  }
  function addShip(design, star, planet) {
    const f = fleet();
    const id = f.reduce((a, s) => Math.max(a, s.id), 0) + 1;
    const s = { id, design, star, planet, landed: true, fuel: 1, cargo: {}, food: null, pax: 0, mine: null, seen: {} };
    f.push(s); save();
    return s;
  }
  // Переключение корабля: активный корабль — он же «корабль игрока», значит текущая звезда и
  // положение в системе берутся от него.
  function setActive(id) {
    const s = fleet().find(x => x.id === id); if (!s) return null;
    state.active = id; state.star = s.star;
    state.ship = s.planet == null ? null : { planet: s.planet, landed: !!s.landed };
    save();
    return s;
  }

  function currentStarId() {
    const n = galaxy().stars.length;
    const fromUrl = parseInt(qs.get('star'), 10);
    if (fromUrl >= 0 && fromUrl < n) { setCurrent(fromUrl); return fromUrl; }
    if (state.star >= 0 && state.star < n) return state.star;
    setCurrent(startStarId());
    return state.star;
  }
  function setCurrent(id) {
    // Флот — ДО сравнения: на новой игре fleet() сам ставит state.star и корабль на стартовую планету. Раньше сравнение шло
    // первым, initFleet срабатывал внутри ветки, и только что поставленный корабль тут же терял планету (найдено 2026-12-13).
    fleet(); { const A = jailed(); if (A && A.star !== id) return; }
    if (state.star !== id) { state.ship = null; const a = active(); a.planet = null; a.landed = false; a.mine = null; }
    state.star = id; active().star = id; towSync(); save();
  }
  // БУКСИР (ремонтник тащит корабль, слово пользователя 2026-12-13): корабль на тросе всегда там же, где тягач.
  function towSync() {
    const a = active(); if (!a || !a.tow) return;
    // на тросе — свой корабль или чужой остов (слово пользователя 2026-12-27: «остов можно отбуксировать»): ищем и среди кораблей NPC
    const t = fleet().find(s => s.id === a.tow) || (typeof Npc !== 'undefined' && Npc.allShips ? (Npc.allShips('any').find(x => x.ship.id === a.tow) || {}).ship : null);
    if (!t) { a.tow = null; a.towT = 0; return; }
    t.star = a.star; t.planet = a.planet; t.landed = a.landed; t.sx = a.sx; t.sy = a.sy;
  }
  // Где корабль внутри системы текущей звезды: номер планеты и сел ли он на неё.
  // АРЕСТ (js/law.js): сутки корабль стоит на планете колонии — ни взлёта, ни перелёта
  const jailed = () => { const a = active(); return a && a.arrest && Date.now() < a.arrest.until ? a.arrest : null; };
  function setShip(planet, landed) {
    { const A = jailed(); if (A && !(landed && planet === A.planet)) return; }
    state.ship = planet == null ? null : { planet, landed: !!landed };
    const a = active();
    a.planet = planet == null ? null : planet; a.landed = !!landed;
    if (!landed) a.mine = null; // взлетел — добыча прекращается
    towSync(); save();
  }
  // Корабль игрока — имя дизайна из конструктора (ships.js). Топливо — ДОЛЯ полного запаса энергии
  // (0…1): бак в штуках и заряд аккумуляторов живут у корабля (ship.tank/ship.charge, ships.js
  // shipFuel/setShipFuel), доля из них выводится. Экраны полёта по-прежнему считают в доле.
  const design = () => active().design || null;
  function setDesign(name) {
    const a = active(); a.design = name; delete a.tank; delete a.charge; a.fuel = 1; state.design = name; save();
  }
  const fuel = () => {
    const a = active();
    if (typeof shipFuel === 'function') return shipFuel(a);
    return typeof a.fuel === 'number' ? a.fuel : 1;
  };
  function setFuel(f) {
    const a = active();
    if (typeof setShipFuel === 'function' && shipTank(a)) setShipFuel(a, f);
    else if (typeof shipTank !== 'function') a.fuel = Math.max(0, Math.min(1, Math.round(f * 1e6) / 1e6));
    save();
  }
  // КОГДА ПО КОРАБЛЮ ПОСЛЕДНИЙ РАЗ ПОПАЛИ — настенные миллисекунды (Date.now). Запрет посадки и ухода
  // из системы длится COMBAT_LOCK_T секунд (ТЗ §5.5), а часы системы идут 1:1 с настоящими, поэтому
  // одного числа хватает. Храним у КОРАБЛЯ, а не у экрана: иначе запрет снимался бы уходом на карту
  // галактики и обратно — то есть ровно тем, что он должен запрещать.
  const hitAt = () => active().hitAt || 0;
  function setHitAt(ms) { active().hitAt = ms || Date.now(); save(); }
  // Сколько секунд запрета осталось сейчас.
  const hitLeft = () => Math.max(0, COMBAT_LOCK_T - (Date.now() - hitAt()) / 1000);
  // Межзвёздный скачок: откуда шёл корабль (единичный вектор по карте галактики) — система
  // назначения ставит его на подлёте с этой стороны. Читается один раз.
  function setArrival(a) { state.arrival = a; save(); }
  function takeArrival() { const a = state.arrival || null; delete state.arrival; save(); return a; }
  // Межзвёздный перелёт в межзвёздном пространстве (карта галактики): откуда, куда, где и с какой скоростью.
  const travel = () => state.travel || null;
  function setTravel(t) { if (t && jailed()) return; if (t) state.travel = t; else delete state.travel; save(); }

  // ---------- КОЛОНИИ ----------
  // Ключ — звезда и номер планеты. Колония живёт по реальному времени (js/colony.js), поэтому
  // хранится целиком: склад, здания, население, крипта, номер последнего посчитанного такта.
  const colKey = (star, planet) => star + ':' + planet;
  const colonies = () => (state.col = state.col || {});
  // КОШЕЛЁК ОБЩИЙ НА ИГРОКА (ТЗ §8.31): колония, поднятая из хранилища, получает «окно» в один
  // общий баланс (Colony.wallet), иначе у неё окажется свой собственный crypto из JSON.
  const colony = (star, planet) => {
    const c = colonies()[colKey(star, planet)] || null;
    return c && typeof Colony !== 'undefined' && Colony.wallet ? Colony.wallet(c) : c;
  };
  function putColony(star, planet, col) {
    if (col && !col.owner && !col.npc) col.owner = state.me || 'player';   // хозяин колонии игрока — его имя в сетевой игре (задания, рынок)
    colonies()[colKey(star, planet)] = typeof Colony !== 'undefined' && Colony.wallet ? Colony.wallet(col) : col;
    save();
  }
  // ---------- ТОРГОВЦЫ NPC (ТЗ §8.38) ----------
  // Отдельные хозяева со своим кошельком: { id, colStar, crypto, ship, mem, born }. Список, не карта: торговец не привязан
  // к планете. Логика — js/npc.js (Trader).
  const traders = () => (state.traders = state.traders || []);
  const traderList = () => traders();
  function putTrader(t) { traders().push(t); save(); }
  function dropTrader(id) { state.traders = traders().filter(t => t.id !== id); save(); }
  // ОБЩАЯ БИРЖА ТОРГОВЫХ СТАНЦИЙ (План «Общая биржа…»): лоты и счёт сделок — в состоянии мира (логика — js/npc.js)
  const exchange = () => (state.exchange = state.exchange || { lots: [], n: 0 });

  // ---------- КОЛОНИИ NPC (ТЗ §8.32) ----------
  // Лежат ОТДЕЛЬНО от колоний игрока: у них свой кошелёк (у игрока он общий на все его колонии,
  // §8.31), их не видит панель колонии и не трогают авторейсы. Ключ тот же — звезда и планета.
  const npcs = () => (state.npc = state.npc || {});
  const npcList = () => Object.entries(npcs()).map(([k, col]) => {
    const [star, planet] = k.split(':').map(Number);
    return { star, planet, col };
  });
  function putNpc(star, planet, col) { npcs()[colKey(star, planet)] = col; ownMap = null; save(); }
  // КЛЮЧ КОЛОНИИ NPC — 'npc:<звезда>'; у независимой субколонии («Рак 1», col.childNo) — 'npc:<звезда>:<планета>' (col.owner): она может стоять у той же
  // звезды, что и главная. Искать колонию по ключу — только npcOf, самим ключ не разбирать. npcTitle — «Рак 1» или имя звезды.
  const npcKey = e => (e.col && e.col.owner) || 'npc:' + e.star;
  const npcOf = o => npcList().find(e => npcKey(e) === String(o)) || null;
  function npcTitle(o) { const e = npcOf(o), g = galaxy().stars[+String(o).split(':')[1]]; return (e && e.col && e.col.title) || (g ? g.name : 'NPC'); }
  function dropNpc(star, planet) { delete npcs()[colKey(star, planet)]; save(); }

  function colonyList() {
    return Object.entries(colonies()).map(([k, col]) => {
      const [star, planet] = k.split(':').map(Number);
      return { star, planet, col };
    });
  }

  // ВЛАДЕЛЕЦ ПЛАНЕТЫ (решение пользователя 2026-12-13: «игрок и другие NPC пока не могут вести добычу и строительство на
  // планетах, принадлежащих другому игроку — есть его постройки»). Владеет тот, чьи ЖИВЫЕ постройки стоят на теле: 'player' —
  // колонии и вахты игрока, 'npc:<звезда колонии>' — колония NPC и её вахты (col.npcSubs). Нет построек — ничья.
  // Карта пересобирается не чаще раза в 2 с (зовут на каждый съём). Проверки — Colony.foreign (colony.js).
  let ownMap = null, ownAt = 0;
  function planetOwner(star, planet) {
    const now = Date.now();
    if (!ownMap || now - ownAt > 2000) {
      ownMap = {}; ownAt = now;
      const built = c => c && Array.isArray(c.buildings) && c.buildings.some(b => !b.dead);
      // ХОЗЯИН — ТЕМ ЖЕ Colony.colOwner, ЧЕМ СЕБЯ МЕРИТ КОЛОНИЯ (2026-12-29): своя копия правила здесь разошлась с ним (col.trader у колонии — её
      // торговый корабль), и колонии NPC считали свою планету чужой. Запасное — прежнее правило, пока colony.js не загружен.
      const own = (c, alt) => typeof Colony !== 'undefined' && Colony.colOwner ? Colony.colOwner(c) : alt;
      for (const e of colonyList()) if (built(e.col)) ownMap[e.star + ':' + e.planet] = own(e.col, 'player');
      for (const e of npcList()) {
        const who = npcKey(e);
        if (built(e.col)) ownMap[e.star + ':' + e.planet] = own(e.col, who);
        for (const k in (e.col && e.col.npcSubs) || {}) if (built(e.col.npcSubs[k])) ownMap[k] = own(e.col.npcSubs[k], who);
      }
      for (const t of traders()) if (t.station) {
        if (built(t.station)) ownMap[t.station.star + ':' + t.station.planet] = own(t.station, 'trader:' + t.id);
        for (const k in t.station.npcSubs || {}) if (built(t.station.npcSubs[k])) ownMap[k] = own(t.station.npcSubs[k], 'trader:' + t.id);   // вахты станции торговца
      }
    }
    if (state.ext) for (const k in state.ext) if (!ownMap[k]) ownMap[k] = state.ext[k];   // планеты других игроков сетевой игры (game-server.js)
    return ownMap[star + ':' + planet] || null;
  }

  // Журнал снятых гексов текущего такта (js/colony.js, Ship.harvest): только снятые, сбрасывается
  // каждые 10 минут.
  const hexLog = () => (state.hexLog = state.hexLog || { t: -1, taken: {} });
  // Подобранная антиматерия (ТЗ §5.2): { 'звезда:такт': { номер сгустка: взято штук } }. Хранится только текущий
  // такт — сгустки живут один такт, старое чистится при каждой записи.
  function amTaken(star, tick) { const m = state.amTaken || {}; return m[star + ':' + tick] || {}; }
  function amTake(star, tick, id, q) {
    const key = star + ':' + tick, m = state.amTaken = state.amTaken || {};
    for (const k in m) if (+k.split(':')[1] < tick) delete m[k];
    const e = m[key] = m[key] || {}; e[id] = (e[id] || 0) + q; save();
  }

  // ОСТАНКИ И ГРУЗ В КОСМОСЕ (слова пользователя 2026-12-26: «груз из трюма будет висеть в космосе сундуком, который можно двойным щелчком мыши
  // подобрать, как и антиматерию»; «сундуки лежат лишь час, как и погибшие корабли, потом исчезают»). Сундук — {id, star, planet, x, y, goods,
  // t}: x, y — место в системе (если известно), иначе — у тела planet. Живёт WRECK_MS от t.
  const WRECK_MS = 3600000;
  function lootList(star, now = Date.now()) {
    const L = state.loot || [], keep = L.filter(x => now - (x.t || 0) < WRECK_MS);
    if (keep.length !== L.length) { state.loot = keep; save(); }
    return star == null ? keep : keep.filter(x => x.star === star);
  }
  function lootAdd(x) {
    const L = state.loot = state.loot || [];
    x.id = x.id || 'L' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); x.t = x.t || Date.now();
    L.push(x); save(); return x;
  }
  function lootTake(id, got) {
    const L = state.loot || [], x = L.find(y => y.id === id); if (!x) return;
    for (const k in got) { x.goods[k] = (x.goods[k] || 0) - got[k]; if (!(x.goods[k] > 1e-9)) delete x.goods[k]; }
    if (!Object.keys(x.goods).length) state.loot = L.filter(y => y !== x);
    save();
  }
  // ВРАЖДА ХОЗЯЕВ КОРАБЛЕЙ NPC (слово пользователя 2026-12-27: «атакуют сами тогда, когда шансы победы выше»): после стычки хозяин атакованного корабля
  // ('npc:<звезда колонии>' или 'trader:<номер>') враждебен игроку — state.hostile[ключ] = время начала. Срок вражды пользователь не задал — пока навсегда.
  const hostile = key => !!(state.hostile && state.hostile[key]);
  function setHostile(key) { const H = state.hostile = state.hostile || {}; if (!H[key]) { H[key] = Date.now(); save(); } }
  // НОВЫЙ СТАРТ (слова пользователя 2026-12-26: «игрок бы начал заново в новой системе внутри того же мира»; «что сохраняется — ничего, старт
  // как с нуля»; «где начинать — у одной из автономных колоний рандомно»): живых кораблей нет — мир (колонии NPC, торговцы) остаётся, у игрока
  // всё с нуля: колонии, флот, кошелёк, склады внаём и заказы у колоний NPC; стартовый корабль — у случайной колонии NPC, на орбите.
  // Погибшие корабли прежнего флота остаются в мире останками (state.wrecks) — их час ещё могут разобрать.
  // ВЫБОР СТАРТА (слова пользователя 2026-12-31: «при возрождении игрока перед стартом делаем круг, в котором он может выбрать знак зодиака (фракцию
  // стартовую, которой будет принадлежать как гражданин колонии), и в середине круга корабль, который можно выбрать из списка или собрать свой, по
  // умолчанию тот, что сейчас; собрать нужно на ту же сумму, стартовые ресурсы выбрать нельзя; остаток неиспользованных средств отдаётся деньгами;
  // нельзя выбрать или собрать корабль без атомного реактора, без минимального набора скорости, комфортного для игры, и без базовых модулей»).
  // opts = { sign — номер знака (ZODIAC), design — имя сборки }: старт у колонии этого знака (нет её — у случайной), корабль — если проходит
  // Ship.startCheck (иначе стартовый по умолчанию), к кошельку — остаток бюджета. Без opts — прежний старт (сервер сетевой игры, старые вызовы).
  function restart(opts) {
    opts = opts || {};
    const L0 = typeof npcList === 'function' ? npcList() : (state.npc || []), mine = opts.sign != null ? L0.filter(x => (x.col || x).npcSlot === +opts.sign && !(x.col || x).childNo) : [];
    const L = mine.length ? mine : L0, e = L.length ? L[Math.floor(Math.random() * L.length)] : null;
    const chk = opts.design && typeof Ship !== 'undefined' && Ship.startCheck && typeof partsTable === 'function' && partsTable() ? Ship.startCheck(partsTable(), findDesign(opts.design)) : null;
    const design = chk && chk.ok ? opts.design : PLAYER_START_DESIGN, change = chk && chk.ok ? Math.max(0, Math.floor(chk.budget - chk.price)) : 0;
    state.wrecks = (state.wrecks || []).concat((state.fleet || []).filter(s => s.dead && !s.scrapped && !s.stolen));
    state.col = {};
    for (const x of L) { const c = x.col || x; const me = state.me || 'player'; if (c.held) delete c.held[me]; if (Array.isArray(c.jobs)) c.jobs = c.jobs.filter(j => j.owner !== me); }
    state.crypto = PLAYER_START_CRYPTO + change; state.trader = true;
    if (opts.sign != null && ZODIAC[+opts.sign]) state.faction = +opts.sign;
    // гражданство на старте — своей фракции; прежние отношения новый старт не переносит (всё с нуля)
    state.dip = null; dip();
    state.pickStart = false; delete state.pickBack;
    state.travel = null; state.arrival = null;
    if (e) state.star = e.star;
    const planet = e ? e.planet : startPlanetIndex(state.star);
    const id = Math.max(0, ...(state.fleet || []).map(s => s.id || 0), ...(state.wrecks || []).map(s => s.id || 0)) + 1;
    state.fleet = [{ id, fresh: true, design, star: state.star, planet, landed: false, fuel: 1, cargo: {}, food: null, pax: 0, mine: null, seen: {} }];
    state.active = id; state.ship = { planet, landed: false };
    save();
    return { star: state.star, planet, design, change };
  }
  // ВОЛЬНЫЕ КОРАБЛИ (Npc.Free): общий мир, как торговцы
  const freeList = () => (state.free = state.free || []);
  // ПИРАТСКИЕ СТАНЦИИ АВТОБОТОВ (Npc.Free.bases) и счёт событий вольных (пиратство, бои, выбросы, подбор) — общий мир
  const pirateList = () => (state.pirates = state.pirates || []);
  // ТОЧКИ ИНТЕРЕСА (План «Точки интереса»): state.poiKnown = { beacon: {номер: время}, gate: {номер: время} } — код маяка (мёртвая станция видна на карте;
  // первый — заданием, дальше — маяк открывает путь к следующему) и код врат («можно узнать, посетив их, и только так»)
  // seen — побывал в системе точки: до того на карте она безымянная точка, что там — не видно (слово пользователя 2027-01-01)
  const poiKnownAll = () => { const K = state.poiKnown = state.poiKnown || {}; for (const k of ['beacon', 'gate', 'seen']) K[k] = K[k] || {}; return K; };
  // знание о точке — только после её последнего переезда (иначе код маяка вёл бы в новое место)
  const movedAt = id => ((state.poiMoves || {})[id] || {}).at || 0;
  const poiKnown = (kind, id) => { const t = poiKnownAll()[kind][id]; return !!t && t > movedAt(id); };
  function poiLearn(kind, id) { const K = poiKnownAll(); if (!K[kind] || K[kind][id]) return false; K[kind][id] = Date.now(); save(); return true; }
  // видна ли точка на карте: мёртвая станция — только по коду маяка
  // МЁРТВЫЕ СТАНЦИИ: state.ruin[звезда][палуба] = { got: {ключ: снято}, paid } — что разобрано и откуп гарнизону палубы; state.kileo[номер] — корабль
  // гарнизона килеоботов (повреждения, гибель; возрождается system.js KILEO.respawn)
  const ruinTaken = star => ((state.ruin = state.ruin || {})[star] = (state.ruin || {})[star] || {});
  function ruinMark(star, deck, got, paid, relic) { const T = ruinTaken(star), t = T[deck] = T[deck] || { got: {} };
    for (const k in got || {}) t.got[k] = (t.got[k] || 0) + got[k]; if (paid) t.paid = true; if (relic) t.relic = true; }
  // ЗАДАНИЯ НА РЕЙД (Npc.raidOffers): взятые игроком — state.raids [{ id: станция, gen, from: { key, star, planet, name }, reward, level, at }] (свои у игрока)
  const raids = () => (state.raids = state.raids || []);
  // ЗАПИСАННЫЕ ЦЕНЫ (слово пользователя 2027-01-02: кнопка на бирже — «чтоб игрок мог сохранить себе в журнал снимок, хранится сутки»): state.priceNotes
  // [{ id, t, star, planet, name, rows: [{ key, have, buyQty, bid, sellQty, ask }] }], свои у игрока (PLAYER_KEYS); старше NOTE_MS — убираются
  const NOTE_MS = 86400000;
  const priceNotes = () => { const L = state.priceNotes = state.priceNotes || [], now = Date.now(); for (let i = L.length - 1; i >= 0; i--) if (now - L[i].t > NOTE_MS) L.splice(i, 1); return L; };
  function notePrices(rec) {
    if (!rec || !(Array.isArray(rec.rows) || Array.isArray(rec.lines))) return { err: 'нечего записать' };
    const L = priceNotes(), id = (L.reduce((a, x) => Math.max(a, x.id || 0), 0) || 0) + 1;
    L.unshift({ id, t: Date.now(), star: rec.star, planet: rec.planet, name: String(rec.name || '').slice(0, 80), rows: (rec.rows || []).slice(0, 60).map(r => ({ key: String(r.key), have: +r.have || 0, buyQty: +r.buyQty || 0, bid: +r.bid || 0, sellQty: +r.sellQty || 0, ask: +r.ask || 0 })),
      kind: rec.lines ? 'tasks' : 'prices', lines: (rec.lines || []).slice(0, 40).map(x => ({ head: String(x.head || '').slice(0, 120), sub: String(x.sub || '').slice(0, 200) })) });   // задания — текстом строк раздела
    save(); return { ok: true, id };
  }
  function dropNote(id) { const L = priceNotes(), i = L.findIndex(x => x.id === id); if (i >= 0) { L.splice(i, 1); save(); } return { ok: i >= 0 }; }
  const kileoShip = (id, make) => { const K = state.kileo = state.kileo || {}; return K[id] || (K[id] = make()); };
  const kileoAll = () => Object.values(state.kileo || {});
  // ОГРАБЛЕННАЯ СТАНЦИЯ (слово пользователя 2027-01-01: «когда станция ограблена и всё с неё снято, она исчезает, как и вся локация, и спавнится в новом
  // случайном месте»): снята последняя палуба — state.poiGone[номер] = время; переезд — когда в системе не осталось кораблей (Npc.poiStep), чтобы не унести
  // их вместе с локацией. Новое место — как при создании точки (вид, вес места, не ближе POI.minD к звезде), новый seed — новая станция и гарнизон.
  function ruinCheck(star) {
    const g = galaxy().stars[star]; if (!g || g.poi !== 'ruin' || (state.poiGone || {})[star]) return false;
    const sys = systemOf(g); if (!sys.ruin) return false;
    const S = generateSurface(sys.ruin, g);
    if (S.hexes.some(h => (h.salvage || h.store) && Object.keys(h.res).some(k => h.res[k] >= 1)) || S.hexes.some(h => h.store && h.relic && !h.relicTaken)) return false;   // палубы, склад и трофей
    (state.poiGone = state.poiGone || {})[star] = Date.now(); save(); return true;
  }
  const poiGoneList = () => Object.keys(state.poiGone || {}).map(Number);
  function poiRelocate(id) {
    const G = galaxy(), s = G.stars[id]; if (!s || !s.poi) return null;
    const gen = (s.gen || 0) + 1, rng = mulberry32((hashSeed(seed) ^ Math.imul(id + 1, 0x2545f491) ^ Math.imul(gen, 0x9e3779b1)) >>> 0), kind = POI_KIND[s.poi];
    let p = null;
    for (let t = 0; t < 2000 && !p; t++) { const q = sampleGalaxyPoint(rng); if (kind && kind.accept && rng() > kind.accept(q)) continue;
      if ((G.real || G.stars).some(o => Math.abs(o.x - q.x) < POI.minD && Math.abs(o.y - q.y) < POI.minD && Math.hypot(o.x - q.x, o.y - q.y) < POI.minD)) continue; p = q; }
    if (!p) return null;
    const at = Date.now();
    (state.poiMoves = state.poiMoves || {})[id] = { x: p.x, y: p.y, seed: hashSeed((seed * 7919 + id * 104729 + gen) >>> 0), gen, at };
    state.poiMovesN = (state.poiMovesN || 0) + 1;
    if (state.ruin) delete state.ruin[id]; if (state.poiGone) delete state.poiGone[id];
    if (state.kileo) for (let n = 0; n < 10; n++) delete state.kileo[9000000 + id * 10 + n];   // гарнизон прежнего места (Npc.KILEO.id0)
    applyPoiMoves(G); save(); return state.poiMoves[id];
  }
  // «ПОЛУЧИТЬ ДАННЫЕ» НА МЁРТВОЙ СТАНЦИИ (слово пользователя 2027-01-01: «вместо кнопок меню есть кнопка получить данные, и там будут даны координаты
  // ближайшей другой станции и ближайших врат сообщением (так же появятся постоянные метки на карте галактики), пока не будут сняты»): код маяка этой и
  // ближайшей другой станции, метки обеих целей — state.poiMarks (свои у игрока), снимает игрок (poiUnmark). Метка старше переезда цели — не действует.
  function poiData(star) {
    const G = galaxy(), me = G.stars[star]; if (!me || me.poi !== 'ruin') return null;
    poiLearn('beacon', star);
    const near = k => { let b = null, bd = Infinity; for (const q of G.pois || []) if (q.poi === k && q.id !== star) { const d = Math.hypot(q.x - me.x, q.y - me.y); if (d < bd) { bd = d; b = q; } } return b ? { s: b, kpc: bd } : null; };
    const ruin = near('ruin'), gate = near('gate'), M = state.poiMarks = state.poiMarks || {}, at = Date.now();
    if (ruin) { poiLearn('beacon', ruin.s.id); M[ruin.s.id] = { kind: 'ruin', at }; }
    if (gate) M[gate.s.id] = { kind: 'gate', at };
    save(); return { ruin, gate };
  }
  const poiMarks = () => { const M = state.poiMarks || {}, out = []; for (const id in M) if (M[id].at > movedAt(+id)) out.push(Object.assign({ id: +id }, M[id])); return out; };
  function poiMarkSet(id, kind) { (state.poiMarks = state.poiMarks || {})[id] = { kind, at: Date.now() }; save(); }   // метка цели (задание на рейд)
  function poiUnmark(id) { if (state.poiMarks && state.poiMarks[id]) { delete state.poiMarks[id]; save(); return true; } return false; }
  const poiSeen = s => !s || !s.poi || !(s.type && s.type.hidden) || poiKnown('beacon', s.id);
  const freeStat = () => (state.freeStat = state.freeStat || {});
  // СЧЁТ КОРАБЛЕЙ МИРА (слово пользователя 2027-01-01: «сбитые в бою корабли… считай» и «сколько выпущено военных кораблей в счётчик добавь») — там же, в freeStat:
  //   fightDown — сбито в бою, fightDown_<чей> — по хозяину (player, col, trader, free, pirate); yardShips — выпущено космодромами, yardWar — из них военных.
  // Сбитый считается один раз за гибель (ship.fell = deadAt; поднятый остов, сбитый снова, — новая): гибель пишут разные места — закон, живой бой экрана и сервера, автоохрана. Только счёт, ничего не решает.
  const countUp = k => { const S = freeStat(); S[k] = (S[k] || 0) + 1; };
  function countDown(ship, owner) { if (!ship || ship.fell && ship.fell === ship.deadAt) return; ship.fell = ship.deadAt || Date.now(); const o = String(owner || '').split(':')[0];
    countUp('fightDown'); countUp('fightDown_' + ({ player: 'player', npc: 'col', trader: 'trader', free: 'free' }[o] || 'pirate')); }
  function countYard(name) { countUp('yardShips'); if (militaryDesign(name)) countUp('yardWar'); }
  // ЗАКОН (js/law.js): преступления, требования кораблям игроков, задания «уничтожить» и «охрана», бои, сообщения — общий мир
  function law() { const L = state.law = state.law || { n: 0 }; for (const k of ['crimes', 'asks', 'missions', 'fights', 'msgs']) L[k] = L[k] || []; L.paid = L.paid || {}; return L; }
  // экран выбора старта: нужен ли (новая игра, «Начать заново»), выбранная фракция (номер знака или null)
  const pickStart = () => !!state.pickStart;
  // ДИПЛОМАТИЯ (Dip в npc.js): события отношений, гражданства, запреты добычи, права добычи, стычки, учтённые колонии, оборот, журнал
  function dip() {
    const D = state.dip = state.dip || {};
    for (const k of ['ev', 'ban', 'mine', 'fight', 'colSeen', 'turn']) D[k] = D[k] || {};
    D.cit = D.cit || (state.faction != null ? [state.faction] : []); D.log = D.log || [];
    return D;
  }
  // back — выбор открыт кнопкой «Начать заново» при живых кораблях: возврат в меню отменяет его (cancelStart), до «Начать» ничего не потеряно
  function askStart(back) { state.pickStart = true; if (back && (state.fleet || []).some(s => !s.dead)) state.pickBack = true; else delete state.pickBack; save(); }
  function cancelStart() { if (!state.pickBack) return; delete state.pickBack; state.pickStart = false; save(); }
  const faction = () => state.faction != null && ZODIAC[state.faction] ? state.faction : null;

  return {
    // ОБЩИЙ КОШЕЛЁК ИГРОКА (ТЗ §8.31) — в хранилище (state.crypto), а не только в колониях: у торговца колоний нет.
    // Старые сохранения без state.crypto: undefined → кошелёк заводит первая колония (Colony.wallet), как раньше.
    get crypto() { return state.crypto; },
    set crypto(v) { state.crypto = v; },
    // Кошелёк игрока для сделок — командой ядра (План «Ядро игры», шаг 2): экраны берут World.purse(), а не пишут World.crypto
    setCrypto: v => { state.crypto = v; return v; },
    purse: () => ({ owner: state.me || 'player', get: () => state.crypto || 0, set: v => { World.setCrypto(v); } }),
    // ХОЗЯИН-ИГРОК (сетевая игра): 'player' в одиночной игре, 'player:<номер>' — у каждого игрока сервера (state.me из его среза).
    // Кошелёк другого игрока (лот, купленный у него) даёт сервер: purseOf; raw/adopt — подмена состояния сервером на время действия игрока.
    me: () => state.me || 'player', purseOf: o => (World.purseHook ? World.purseHook(o) : null), purseHook: null, playerName: o => (state.names || {})[o] || null,
    raw: () => state, adopt: s => { state = s; ownMap = null; }, keyName: KEY,
    hexLog, amTaken, amTake, planetOwner, towSync, lootList, lootAdd, lootTake, restart, WRECK_MS, hostile, setHostile, sandbox: () => SANDBOX,
    // ФЛОТЫ ИГРОКОВ ДЛЯ NPC (спасение SOS, трос, угон, разбор останков, груз банка в трюмах — Npc.allShips/boxShips): в одиночной игре — свой флот
    // и останки; на сервере сетевой игры — флоты всех игроков, каждый со своим хозяином 'player:<номер>' (fleetsHook ставит game-server.js).
    playerFleets: () => World.fleetsHook ? World.fleetsHook() : [{ owner: state.me || 'player', fleet: state.fleet || [], wrecks: World.wrecks() }], fleetsHook: null,
    // КОЛОНИИ ИГРОКОВ (задания игроков, их колонии как рынок торговцев NPC): в одиночной игре — свои; на сервере — всех игроков (colsHook)
    playerColonies: () => World.colsHook ? World.colsHook() : colonyList(), colsHook: null,
    fleetList: () => state.fleet || [], wrecks: () => (state.wrecks = (state.wrecks || []).filter(s => !s.scrapped && Date.now() - (s.deadAt || 0) < WRECK_MS)), isTrader: () => { fleet(); return !!state.trader; },
    warm: () => (fleet(), state.warm || null), setWarm: v => { state.warm = v; save(); },
    seed, galaxy, setCurrent, setShip, design, setDesign, fuel, setFuel, setArrival, takeArrival, travel, setTravel,
    priceNotes, notePrices, dropNote,
    hitAt, setHitAt, hitLeft, pickStart, askStart, cancelStart, faction, dip, freeList, pirateList, freeStat, poiKnown, poiLearn, poiSeen, ruinTaken, ruinMark, kileoShip, kileoAll, ruinCheck, raids, poiGoneList, poiRelocate, poiData, poiMarks, poiMarkSet, poiUnmark, countDown, countYard, law,
    ship: () => state.ship || null,
    currentStarId,
    currentStar: () => galaxy().stars[currentStarId()],
    fleet, active, addShip, setActive, activeId: () => active().id,
    startStarId, startZone, startPlanetIndex,   // где игрок начал: там его стартовая колония
    colony, putColony, colonyList, npcList, putNpc, dropNpc, npcKey, npcOf, npcTitle, save, traderList, putTrader, dropTrader, exchange,
    galaxyUrl: () => `index.html?g=${seed}`,
    systemUrl: id => `system.html?g=${seed}&star=${id}`,
    planetUrl: (id, p) => `planet.html?g=${seed}&star=${id}&p=${p}`,
  };
})();
// КОМАНДЫ ЯДРА (План «Ядро игры», шаг 1): место корабля, перелёт, топливо, флот, груз в космосе, вражда — Core.do('World.…')
// Мир хозяина (попап) уже обёрнут его ядром — второй раз не оборачиваем
if (!WORLD_SHARED) Core.wrap(World, 'World', ['setShip', 'setCurrent', 'setTravel', 'setArrival', 'takeArrival', 'setFuel', 'setActive', 'addShip', 'setHitAt',
  'setDesign', 'restart', 'lootAdd', 'lootTake', 'amTake', 'setHostile', 'towSync', 'setCrypto', 'poiLearn', 'poiData', 'poiUnmark', 'notePrices', 'dropNote']);
// Сетевая игра (js/online.js): смена места корабля уходит серверу приказом — обёртки ставятся до того, как экраны начнут звать World
if (!WORLD_SHARED && typeof OURO_WORLD_HOOK === 'function') OURO_WORLD_HOOK(World);
if (!WORLD_SHARED && typeof window !== 'undefined') window.OURO_WORLD = World;   // попап меню корабля берёт этот мир (см. WORLD_SHARED)
