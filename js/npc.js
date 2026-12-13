// КОЛОНИИ NPC: двенадцать чужих колоний живут в мире одновременно с игроком (ТЗ §8.32).
// Слова пользователя 2026-12-09: «Одновременно с игроком должны стартовать и другие колонии что
// живут вместе с ним. Закрепим что в игре стартует 12 колоний помимо игрока, и в случае смерти
// какой-то она заново стартует на другой звезде случайной заново в этом же мире, и таким образом
// их всегда 12».
//
// СВОЕЙ ЭКОНОМИКИ ЗДЕСЬ НЕТ. Колония NPC — обычная колония из js/colony.js: тот же стартовый набор,
// та же автостройка (Colony.autoStep), тот же расчёт тактов (Colony.advance). Этот файл отвечает
// только за ПОСЕВ (где родиться), СМЕРТЬ (когда считать погибшей) и ВОЗРОЖДЕНИЕ (чтобы всегда было
// двенадцать). Второй реализации экономики не заводить (docs/Уроки.md §3).
// Номера кораблей NPC — далеко от флота игрока (1, 2, … и 1000+ у прогона): 1 000 000 + звезда × 100.
const NPC_SHIP_ID = 1000000;
const Npc = (() => {
  // Кошелёк у каждой колонии NPC СВОЙ. Colony.blank вешает новую колонию на общий кошелёк игрока
  // (ТЗ §8.31) — для чужой колонии это значит, что её доход платил бы игроку. Снимаем «окно» и
  // кладём обычное число.
  function ownPurse(col, crypto) {
    Object.defineProperty(col, 'crypto', { value: crypto, writable: true, enumerable: true, configurable: true });
    return col;
  }

  // Где может родиться колония — ТЕМ ЖЕ правилом, что выбирает стартовую планету игрока
  // (world.js startPlanetIndex): обитаемая, пригодная для посадки, С ЖИЗНЬЮ. Условия старта у игрока
  // и у NPC одинаковые (решение пользователя 2026-12-09), поэтому и правило одно, без копии здесь.
  // strict = true: без жизни колония гибнет от цены искусственной пищи, запасные варианты не нужны.
  function spotAt(starId) {
    const st = World.galaxy().stars[starId]; if (!st) return null;
    const i = World.startPlanetIndex(starId, true);
    if (i == null) return null;
    return { star: starId, planet: i, gstar: st, p: sysBody(generateSystem(st), i) };
  }

  // Случайная свободная звезда. Перебор, а не полный список: обитаемых планет в галактике тысячи,
  // строить их все — минуты. Занято = там уже есть колония игрока или NPC, либо это стартовая
  // звезда игрока.
  function pickSpot(taken, tries) {
    const stars = World.galaxy().stars;
    const busy = new Set(taken);
    if (!World.isTrader()) busy.add(World.startStarId());   // торговцу стартовая звезда отдана первой колонии NPC (refill)
    for (let n = 0; n < (tries || 400); n++) {
      const id = Math.floor(Math.random() * stars.length);
      if (busy.has(id)) continue;
      const spot = spotAt(id);
      if (spot) return spot;
    }
    return null;
  }

  // Рождение колонии: ровно тот же стартовый набор, что получает игрок (Colony.startKit),
  // те же десять жителей и тот же стартовый капитал — чужие начинают на равных.
  function born(now, spot, surf) {
    const col = Colony.blank(now, spot.star, spot.planet);
    ownPurse(col, COL.CRYPTO_START);
    // ЖИТЕЛЕЙ ПОКА НЕТ: колонисты сидят на СВОЁМ КОРАБЛЕ (решение пользователя 2026-12-09: «у него же
    // есть корабль на старте с колониальным модулем»). Сойдут, когда автостройка поставит купол —
    // ровно как у игрока. Без этого их убивает правило «Нет жилья: население −1 за такт».
    col.pop = 0;
    col.auto = true;                     // автостройка: NPC играет сам (ТЗ §8.22)
    col.npc = true;
    // ФЛОТ КАК У ИГРОКА (решение пользователя 2026-12-09: «есть же логика, есть корабли — если старое
    // сломалось, надо возвращать»): Баржа Стартовая с колонистами и всем запасом в трюме и Шаттл
    // Снабжения своей системы. Раньше вместо баржи стояла заглушка без двигателей: рейсов не было, и
    // колония, проев реголит, гибла на четвёртые сутки (tools/npc.js: 9 из 12).
    const id0 = NPC_SHIP_ID + spot.star * 100;
    const ship = { id: id0, design: START_DESIGN, star: spot.star, planet: spot.planet, landed: true, at: now,
      fuel: 1, cargo: {}, pax: NPC_POP, seeded: true, npc: true };
    // Колония поднимается ПУСТОЙ, а весь запас лежит в ТРЮМЕ её корабля — ровно как у игрока
    // (ТЗ §8.35). Берём тот же START_LOAD и тот же складской набор, не вторым списком чисел.
    const stock = Colony.startStock();
    for (const k in stock) Colony.add(ship.cargo, k, stock[k]);
    for (const k in START_LOAD) if (k !== 'pax') Colony.add(ship.cargo, k, START_LOAD[k]);
    fillStartHold(ship);                 // трюм доверху — тем же кодом, что у игрока
    col.fleet = [ship, { id: id0 + 1, design: SUPPLY_DESIGN, star: spot.star, planet: spot.planet, landed: true,
      at: now, fuel: 1, cargo: {}, pax: 0, seeded: true, npc: true }];
    col.nextShip = id0 + 2;
    col.ship = ship;                     // корабль колонии: с него стройка берёт сырьё, с него сходят колонисты
    col.shipId = ship.id;
    Colony.note(col, 'Колония основана');
    return col;
  }

  // Когда колония считается погибшей. ОСТОРОЖНО с «нет зданий»: с 2026-12-09 колония рождается
  // ПУСТОЙ и строится сама, поэтому первые часы зданий у неё нет по замыслу. Прежнее правило
  // «нет живых зданий — мертва» хоронило всех в первый же такт: за 14 суток выходило 168 похорон
  // и столько же посевов. Теперь: мертва, когда некому работать (население 0), либо когда за
  // GRACE_DAYS суток не построила НИ ОДНОГО здания — значит не поднимется уже никогда.
  const GRACE_DAYS = 2;
  const dead = col => !col || (col.pop <= 0 && !(col.ship && col.ship.pax > 0)) ||
    (Colony.live(col).length === 0 && (col.t - (col.born || col.t)) >= GRACE_DAYS * COL.DAY_TICKS);

  // ---------- посев и поддержание числа ----------
  // Доводит число живых колоний NPC до NPC_COLONIES. Зовётся и при первом запуске (посев), и
  // после смерти (возрождение на другой случайной звезде) — это одно и то же действие.
  function refill(now, surfaceOf) {
    const list = World.npcList();
    const taken = list.map(e => e.star).concat(World.colonyList().map(e => e.star));
    let made = 0;
    for (let n = list.length; n < NPC_COLONIES; n++) {
      // СТАРТ ТОРГОВЦЕМ (План «Старт торговцем», этап 2): первая колония NPC — на стартовой звезде игрока, у неё он и
      // появляется. Погибла — пересевается там же, пока звезда свободна (место старта игрока не пустеет).
      const home = World.isTrader() && !taken.includes(World.startStarId()) ? spotAt(World.startStarId()) : null;
      const spot = home || pickSpot(taken);
      if (!spot) break;                                   // свободных мест не нашлось — не зацикливаемся
      const surf = surfaceOf(spot.star, spot.planet);
      if (!surf) { taken.push(spot.star); continue; }
      World.putNpc(spot.star, spot.planet, born(now, spot, surf));
      taken.push(spot.star);
      made++;
    }
    return made;
  }

  // ---------- ПИЛОТ: как колония NPC водит свой флот ----------
  // Это ТО ЖЕ поведение, что у «игрока» в прогонах tools/colony.js (--route=need), на котором колонии
  // доходили до космодрома: каждый корабль, стоящий дома без дела, раз в час берёт путевой лист
  // (Routes, цель 'need' — колония сама решает, что везти); баржа без рейса копает на своей планете ту
  // группу сырья, которой колонии не хватает, разгружается при 90 % трюма, берёт пищу, водород на съём
  // и буры со склада. Своих чисел здесь нет — всё из Ship, Colony и Routes.
  const UNLOAD_AT = 0.9;
  let rot = 0;
  const ownFleet = col => col.fleet || (col.fleet = []);
  // Окружение авторейсов: колония NPC и её вахты (col.npcSubs) — своё хозяйство, не мир игрока.
  function envOf(col, galaxy, surfaceOf) {
    const subs = col.npcSubs || (col.npcSubs = {});
    return {
      galaxy,
      surface: surfaceOf,
      colony: (s2, i2) => (s2 === col.star && i2 === col.planet) ? col : subs[s2 + ':' + i2] || null,
      putColony: (s2, i2, c) => { ownPurse(c, c.crypto || 0); c.npc = true; c.npcHome = col.star; subs[s2 + ':' + i2] = c; },
      advanceColony() {},                 // колонии двигает сам такт (tick), по одному
      placed() {},
    };
  }
  // ОДНА РЕАЛИЗАЦИЯ на игру и прогон (2026-12-09): tools/colony.js зовёт этот же пилот, своей копии
  // «игрока» у него больше нет. opts:
  //   fleet — корабли (по умолчанию col.fleet; прогон держит флот у себя);
  //   want  — цель рейса: строка, функция (группа сырья, которой не хватает) → цель, или null — без рейсов;
  //   onErr — куда сообщить, что рейс не начат (прогон пишет в события).
  // Возвращает { pick, route } — что копает баржа и в рейсе ли она.
  function pilot(tbl, col, surf, now, env, opts = {}) {
    const fleet = opts.fleet || ownFleet(col), home = s => s.landed && s.star === col.star && s.planet === col.planet;
    Colony.payFleet(fleet, 1, col);                       // содержание флота (первый корабль бесплатен)
    const t = col.t + 1;
    // Чего колонии не хватает больше всего: цель стройки, энергия зданий и содержание на 6 часов вперёд.
    const live = Colony.live(col), next = col.buildGoal && COL_BUILDING[col.buildGoal];
    let pick = 'e', worst = -Infinity;
    for (const g of ['s', 'c', 'e', 'b']) {
      const need = ((next && next.cost && next.cost[g]) || 0)
        + (g === 'e' ? 6 * live.reduce((a, b) => a + (COL_BUILDING[b.kind].h2 || 0), 0) : 0)
        + 6 * live.reduce((a, b) => a + (COL_BUILDING[b.kind].upkeep === g ? (COL_BUILDING[b.kind].up || 0) : 0), 0)
        - Colony.inGroup(col, g);
      if (need > worst) { worst = need; pick = g; }
    }
    const want = 'want' in opts ? (typeof opts.want === 'function' ? opts.want(pick) : opts.want) : 'need';
    if (want && typeof Routes !== 'undefined') {
      for (const s of fleet) {
        if (s.route && s.route.target !== want && s.route.target !== 'line' && !s.route.stop) Routes.stop(s, now);   // постоянный маршрут не снимаем
        if (s === col.ship) continue;                     // колонисты на борту — корабль не уходит
        if (!s.route && home(s) && t % 6 === 1) {         // раз в час
          const err = Routes.start(tbl, s, col, want, null, now, env);
          if (err && opts.onErr) opts.onErr(err);
        }
      }
      Routes.tick(tbl, fleet, now, env);
    }
    const ship = fleet[0];
    if (!ship || ship.dead) return { pick: null, route: false };
    if (ship.route) return { pick: null, route: true };
    if (!home(ship)) return { pick: null, route: false };
    // Баржа без рейса копает дома, разгружается при 90 % трюма, берёт пищу и буры со склада.
    const h = Colony.hexRank(surf, pick)[0] || Colony.hexRank(surf, 's')[0] || surf.hexes[0];
    if (h) ship.mine = { q: h.q, r: h.r };
    Ship.advance(tbl, ship, surf, now);
    const st = Ship.stats(tbl, ship);
    if (Ship.cargoUsed(ship) >= st.capacity * UNLOAD_AT) Ship.unload(ship, col);
    if (Ship.lifeShare(tbl, ship, st) < 0.5) Ship.recharge(tbl, ship, col);
    // Буры шахтёра: в трюме запас на сутки съёмов, со склада колонии.
    for (const tr of new Set(Ship.miners(ship))) {
      const dk = Ship.drillKey(tr), have = (ship.cargo || {})[dk] || 0;
      const can = Math.min(Math.max(0, COL.DAY_TICKS - have), Math.floor((col.comp || {})[dk] || 0));
      if (can > 0) { col.comp[dk] -= can; ship.cargo = ship.cargo || {}; ship.cargo[dk] = have + can; }
    }
    return { pick: h ? pick : null, route: false };
  }

  // ОДИН ТАКТ КОЛОНИИ NPC: флот, стройка (за такт — все свободные руки, как Colony.advance), такт
  // колонии и её вахт. Флот на время такта подставляется колонии (Colony.useFleet): её план флота
  // считает свои корабли, а собранный космодромом корабль ложится к ней, не игроку.
  function tick(tbl, col, surf, now, galaxy, surfaceOf) {
    const fleet = ownFleet(col);
    if (col.ship && col.shipId != null) col.ship = fleet.find(s => s.id === col.shipId) || col.ship;   // после загрузки — тот же объект
    Colony.useFleet(fleet, (name, star, planet) => {
      const sh = { id: col.nextShip++, design: name, star, planet, landed: true, fuel: 1, cargo: {}, pax: 0, npc: true };
      fleet.push(sh); return sh;
    });
    try {
      const env = envOf(col, galaxy, surfaceOf);
      pilot(tbl, col, surf, now, env);
      const here = col.ship || null;
      for (let k = 0; k < 24 && Colony.autoStep(col, surf, here); k++) { /* пока есть что и кем строить */ }
      Colony.step(col, surf);
      if (col.ship && !(col.ship.pax > 0)) { delete col.ship; delete col.shipId; }   // все сошли
      for (const key in col.npcSubs || {}) {
        const [s2, i2] = key.split(':').map(Number), sf = surfaceOf(s2, i2);
        if (!sf) continue;
        Colony.autoStep(col.npcSubs[key], sf, null);
        Colony.step(col.npcSubs[key], sf);
      }
    } finally { Colony.useFleet(null); }
  }
  // Догнать колонию NPC до «сейчас» по тактам. Такт с рейсами дорогой, поэтому у пульса есть
  // БЮДЖЕТ ВРЕМЕНИ (deadline, мс по часам машины): не успели — колония догонит на следующем пульсе,
  // а страница не зависает после долгого отсутствия игрока. Часы такта — его собственные (col.t),
  // поэтому догонять можно частями без потерь. Отставание больше 4 032 тактов (4 недели) — как в
  // Colony.advance — сбрасывается.
  function catchUp(tbl, col, surf, now, galaxy, surfaceOf, deadline) {
    const target = Colony.tickAt(now);
    if (target - col.t > 4032) col.t = target - 4032;
    while (col.t < target) {
      tick(tbl, col, surf, (col.t + 1) * COL.TICK_MS, galaxy, surfaceOf);
      if (deadline && Date.now() > deadline) return false;
    }
    return true;
  }

  // ---------- ТОРГОВЦЫ NPC (ТЗ §8.38, План «Торговцы NPC», этап A) ----------
  // «Торговцев так же 12 на старте» — по одному при каждой колонии NPC, «но отдельный хозяин со своим кошельком»; стартовый
  // баланс — «10000». Корабль — TRADER_DESIGN на орбите планеты колонии, при которой родился. Колония погибла — торговец
  // живёт дальше (он не её часть). В трюме — запас пищи и буры по тому же правилу, что у игрока-торговца (месяц экипажу, буры
  // START_LOAD) — ДОПУЩЕНИЕ. Поведения (рейсы, торговля) пока нет — этап B.
  const TRADER_ID = 2000000, TRADER_CRYPTO = 100000;
  // ПАЁК ТОРГОВЦА — РИСК ВЫСОКИЙ, ПОЭТОМУ ДЛИННЫЙ (2026-12-13, перевод «всё по риску»): своего надёжного источника пищи у
  // торговца нет — ферма станции стоит без сырья, колонии пищу почти не продают, а кончилась пища — SOS и гибель. Проба
  // пайка «купить» (2–3 суток) на одном мире (g=777, зерно 42): вахта гибла на 6 станциях из 12, SOS 6, паёк 1,02 млн
  // крипты — против 0, 0 и 20 тыс. при 30 / 10 сутках (стартовый паёк даётся даром и кормит и вахту). Есть живая ферма на
  // станции — паёк по риску «своё» (PRODK.LOW), это в atColony.
  const TRADER_FOOD_DAYS = 30;
  // Пища в трюм — не больше четверти трюма (допущение): «Клипер Дальний» (трюм 4 000) с месячным запасом 4 320 был забит
  // едой и не мог копать (найдено в игре 2026-12-13).
  const foodLoad = (ship, want) => Math.min(want, 0.25 * cargoCapacity(shipDesign(ship)));
  function traderShip(now, id, design, star, planet) {
    const tid = id >= TRADER_ID + 1000000 ? id - 1000000 : id;   // второй корабль — номер торговца + 1 000 000
    const ship = { id, design, star, planet, landed: false, at: now, fuel: 1, cargo: {}, pax: 0, seeded: true, npc: true, trader: tid };
    const crew = Ship.crew ? Ship.crew(ship) : 1;
    Colony.add(ship.cargo, 'food', foodLoad(ship, crew * TRADER_FOOD_DAYS * COL.DAY_TICKS));
    Colony.add(ship.cargo, 'equip1', START_LOAD.equip1);
    return ship;
  }
  function traderBorn(now, e, n) {
    const id = TRADER_ID + n;
    const ship = traderShip(now, id, TRADER_DESIGN, e.star, e.planet);
    const t = { id, colStar: e.star, crypto: TRADER_CRYPTO, ship, mem: {}, born: now };
    if (typeof TRADER_DESIGN2 === 'string') t.ship2 = traderShip(now, id + 1000000, TRADER_DESIGN2, e.star, e.planet);
    t.station = stationBorn(now, t, e.star);
    if (t.station) for (const sh of [t.ship, t.ship2]) if (sh) { sh.star = t.station.star; sh.planet = t.station.planet; sh.landed = true; }   // старт — со станции
    return t;
  }
  // СТАРТОВАЯ СТАНЦИЯ ТОРГОВЦА (ТЗ §8.38, План «Торговцы NPC», этап C). Слово пользователя 2026-12-13: «стартовая станция на
  // краю системы без жителей и ускорителя — добавляй, иначе торговцу некуда покупать сырьё с планеты». Дальняя орбита звезды
  // колонии (farStationBody, 2000 + место, там по §8.36 разрешены порталы), основа уже стоит (дана на старте, как у колоний
  // стартовый набор), жителей и модулей нет. Склад — склад основы; содержание — по правилу станций (крипта, как за корабль × 2)
  // из кошелька торговца: кошелёк станции — окно в t.crypto (stationPurse).
  function stationBorn(now, t, star) {
    const busy = World.traderList().filter(x => x.station && x.station.star === star).map(x => x.station.planet);
    const free = farStationSlots(busy); if (!free.length) return null;
    const st = Colony.blank(now, star, free[0]);
    st.station = { far: true }; st.role = 'trader'; st.trader = t.id; st.npc = true; st.pop = 0; st.auto = false;
    st.name = 'Станция торговца #' + (t.id - TRADER_ID);
    st.buildings = [{ kind: 'station', q: 0, r: 0, lvl: 1, missed: 0 }];
    st.comp = st.comp || {};
    return st;
  }
  // ===== ЭТАП D′: СВОЁ ПРОИЗВОДСТВО ТОРГОВЦА (слово пользователя 2026-12-13: «торговцам нужно делать своё производство…
  // можно строить на станциях производство и привозить туда вахту для работы и снабжать её»; рабочих — «покупать у колоний»).
  // Станция без купола — вахта (выпуск × 0,5 × качество пищи), модуль без рабочих содержания не ест (хак станций). Торговец:
  // копит на станции сырьё на производство (цена — buildCost, своих чисел нет), покупает колонистов у колонии (sellPax),
  // везёт их с пищей и батареями, строит производство, ставит заказ (что дороже берут знакомые колонии — или что кончается у
  // вахты: пища, батареи) и вывозит готовое продавать. ДОПУЩЕНИЯ: вахта PRODK.CREW человек, запас вахте PRODK.DAYS суток,
  // в путь к станции — когда запаса меньше PRODK.LOW суток.
  const PRODK = { START_DAYS: 2, UPKEEP_DAYS: 10, CREW: 2, DAYS: 5, LOW: 2, RAW: 1000, ROOM: 1000, PAX_FOOD_DAYS: 2, CHAIN: { water: 2400, regolith: 400, hydrogen: 600 } };   // CHAIN: сутки рецептов + бронь очереди содержания (вода 1 600, водород 400 у вахты на производстве и ферме), иначе бронь съедала воду рецептов и батарей не было
  const liveB = (S, k) => (S.buildings || []).some(b => !b.dead && b.kind === k);
  function stationStock(S) {
    const C = S.comp || {};
    return { food: (C.food1 || 0) + (C.food2 || 0) + (C.food3 || 0) + (S.food || 0), energy: C.energy1 || 0 };
  }
  // Сколько вахте в сутки: пища 1 на жителя за такт, батареи — энергия производства (enOf) ÷ энергия батареи.
  function stationRate(S) {
    const en = (S.buildings || []).filter(b => !b.dead && b.kind !== 'station').reduce((a, b) => a + Colony.enOf(b, S), 0);
    return { food: (S.pop || 0) * COL.DAY_TICKS, energy: Math.ceil(en * COL.DAY_TICKS / COL.ENERGY_PER_COMP[1]) };
  }
  // Чего станции не хватает (с учётом того, что уже в трюме): колонисты, пища, батареи. null — станции нет или ей ничего не надо.
  // ЗАПАС СТАНЦИИ — ПО РИСКУ, как у колонии (Colony.keepDays): было PRODK.DAYS (5 суток) и PRODK.UPKEEP_DAYS (10 суток)
  const stDays = (S, k) => Colony.keepDays ? Colony.keepDays(S, k) : PRODK.DAYS;
  function stationNeed(tbl, t) {
    const S = t.station; if (!S) return null;
    const ship = t.ship, C = ship.cargo || {}, own = Ship.crew(ship) * TR.FOOD_DAYS * COL.DAY_TICKS;
    const crew = (S.pop || 0) + (ship.pax || 0);
    // колонистов — только когда есть на чём работать: производство стоит или сырьё на него собрано (иначе вахта ждёт и ест)
    const ready = LIFE.every(k => liveB(S, k)) || !Object.keys(chainShort(t)).length;   // цепочка жизни стоит или сырьё на неё собрано
    // и только когда им есть что есть: пища станции и лишняя пища трюма на PRODK.PAX_FOOD_DAYS суток (ферма своя — ест
    // с фермы). Иначе вахта гибла: «Вахта без пищи: житель погиб» — колонии пищу почти не продают (игра, 2026-12-13).
    const fed = liveB(S, 'farm') || stationStock(S).food + Math.max(0, (C.food || 0) - Ship.crew(ship) * 3 * COL.DAY_TICKS) >= PRODK.CREW * COL.DAY_TICKS * PRODK.PAX_FOOD_DAYS;
    const pax = ready && fed ? Math.max(0, Math.min(stationCrew(S) - crew, paxCap(shipDesign(ship)) - (ship.pax || 0))) : 0;
    const pop = Math.max(crew, stationCrew(S)), have = stationStock(S);
    const enDay = liveB(S, 'prod') ? stationRate(S).energy : Math.ceil(30 * COL.DAY_TICKS / COL.ENERGY_PER_COMP[1]);   // до постройки — по производству 1 ур.
    const food = Math.max(0, Math.ceil(pop * COL.DAY_TICKS * stDays(S, 'food') - have.food - Math.max(0, (C.food || 0) - own)));
    const energy = Math.max(0, Math.ceil(enDay * stDays(S, 'energy1') - have.energy - (C.energy1 || 0)));
    return pax || food || energy ? { pax, food, energy } : null;
  }
  // ЛЕСТНИЦА ЦЕЛЕЙ СТАНЦИИ (слово пользователя 2026-12-13, План «Станция торговца — лестница целей»). Ступень 1 —
  // автономность: производство (буры, батареи) и ферма (пища своим кораблям и вахте), излишки — колониям. Дальше (не сделано):
  // космодром и свои корабли, атомный реактор и колониальный модуль, портал, телепорт станции, вторая станция.
  // Порядок (слово пользователя 2026-12-13: «производство сначала ставить надо вахтой, а не генератор»): производство — оно
  // само делает буры, батареи и пищу 1 ур. по рецептам; потом ферма (пища вахте и кораблям). Генератора в лестнице нет.
  const STATION_GOALS = ['prod', 'farm'];
  // ЕЩЁ ФЕРМА (слово пользователя 2026-12-13: «паёк — собственной выработкой пищи; если своей выработки не хватает — значит,
  // ещё ферму строить надо, на станции»): ферма упирается в свою мощность (S.farmCap — доля тактов, когда все сборки истрачены,
  // а запас не добран; colony.js) больше FARM_CAP_K суток из каждых — ставим следующую. Упор в сырьё — не повод: тогда
  // корабли везут воду и реголит (нужды станции). FARM_CAP_K — допущение.
  const FARM_CAP_K = 0.5;
  const stationGoal = S => {
    if (!S) return null;
    const k0 = STATION_GOALS.find(k => !liveB(S, k) && !(S.sites || []).some(x => x.kind === k));
    if (k0) return k0;
    return (S.farmCap || 0) > FARM_CAP_K && !(S.sites || []).some(x => x.kind === 'farm') ? 'farm' : null;
  };
  // Рабочих мест на станции: здания с рабочими (уровень = рабочих, как у колонии) и строящаяся ферма — вахта растёт под них.
  const stationCrew = S => Math.max(PRODK.CREW, (S.buildings || []).filter(b => !b.dead && (b.kind === 'prod' || b.kind === 'farm')).reduce((a, b) => a + (b.lvl || 1), 0)
    + (S.sites || []).filter(x => x.kind === 'farm').length + (stationGoal(S) === 'farm' && liveB(S, 'farm') ? 1 : 0));
  // Бронь станции: пища вахте на PRODK.DAYS суток и полный запас всем кораблям торговца; буры — TR.DRILLS каждому кораблю.
  function stationKeep(t) {
    const ships = slotsOf(t).map(s => s.ship).concat(((t.station || {}).fleet || []).filter(x => !x.dead));
    return { food1: (t.station.pop || 0) * COL.DAY_TICKS * stDays(t.station, 'food') + ships.reduce((a, sh) => a + foodLoad(sh, (Ship.crew(sh) + (sh.pax || 0)) * TRADER_FOOD_DAYS * COL.DAY_TICKS), 0),
      equip1: TR.DRILLS * ships.length };
  }
  // Сырьё, которое станция копит (торговец копает его первым): постройка цели и рецепты буров, батарей и пищи 1 ур.
  // (реголит, водород, вода) до PRODK.RAW штук каждого — допущение.
  // НУЖДЫ СТАНЦИИ — ТЕМ ЖЕ РАСЧЁТОМ, ЧТО У КОЛОНИИ (слово пользователя 2026-12-13: «почему корабли станции торговли не
  // заботятся о подвозе сырья для фермы? там должны работать те же принципы, что и на планете, только последовательность
  // строений другая и чем заняты корабли отличается»): Colony.needs — недостача по очередям склада (содержание, буры и
  // энергоносители, запасы, стройка), её же везут корабли колонии по путевому листу. Плюс то, что копит лестница станции.
  function stationNeedRaw(t) {
    const S = t.station; if (!S) return {};
    const out = Object.assign({}, stationWantRaw(t));
    let N = null; try { N = Colony.needs(S); } catch (e) { N = null; }
    // НЕ БОЛЬШЕ, ЧЕМ КОРАБЛИ УСПЕВАЮТ ПРИВЕЗТИ (решение пользователя 2026-12-13, «да, все четыре»): недостача очередей станции
    // (воды ≈ 11 200 всегда) не закрывалась, и корабли торговца только и возили станции воду — на торговлю времени не было.
    // Просьба станции по каждому сырью — не больше PRODK.DAYS суток её настоящего расхода.
    const use = stationUse(S);
    for (const k in (N && N.raw) || {}) out[k] = Math.max(out[k] || 0, use[k] > 0 ? Math.min(N.raw[k], use[k] * (Colony.riskDays ? Colony.riskDays(S, k) : 10)) : N.raw[k]);   // срок — по риску
    for (const k in out) if (!(out[k] >= 1)) delete out[k];
    return out;
  }
  // Суточный расход сырья станцией: содержание (ledger) + пища вахте (рецепт пищи 1 ур.) + батареи зданиям (рецепт батареи).
  // Ведомость колонии фермы и батарей вахты не видит — без этой добавки вода выходила 288 в сутки при настоящих ≈ 2 000.
  function stationUse(S) {
    const out = {};
    try { const L = Colony.ledger(S); for (const k in L.raw || {}) out[k] = (out[k] || 0) + (L.raw[k].out || 0); } catch (e) { /* без ведомости — только пища и батареи */ }
    // пища — вахте и экипажам кораблей торговца: паёк им делает ферма станции (слово пользователя 2026-12-13)
    const T = World.traderList().find(x => x.station === S), ships = (T ? slotsOf(T).map(s => s.ship) : []).concat((S.fleet || []).filter(x => !x.dead));
    const crews = ships.reduce((a, sh) => a + Ship.crew(sh) + (sh.pax || 0), 0);
    const eat = ((S.pop || 0) + crews) * COL.DAY_TICKS;
    const en = (S.buildings || []).filter(b => !b.dead).reduce((a, b) => a + (Colony.enOf(b, S) || 0), 0) * COL.DAY_TICKS / COL.ENERGY_PER_COMP[1];
    // буры кораблям: один на съём, корабль копает каждый такт — по такту на каждый корабль торговца (их рецепт — реголит и
    // водород; без этой строки водород станции не просил никто, и буры не из чего было делать)
    const drills = ships.reduce((a, sh) => a + Math.max(1, Ship.miners(sh).length), 0) * COL.DAY_TICKS;   // бур на съём каждым шахтёром
    for (const [m, n] of [['food', eat], ['energy', en], ['equip', drills]]) { const c = Colony.compCost(m, 1); for (const k in c) out[k] = (out[k] || 0) + c[k] * n; }
    return out;
  }
  // КОМПОНЕНТЫ ТРЮМА — ЗАКАЗОМ У КОЛОНИИ NPC (выбор пользователя 2026-12-13 «заказ у колонии»): своё производство станции
  // стоит без энергии и реголита, и трюм не строился ни у одной станции. Торговец сдаёт колонии сырьё по рецепту
  // (Colony.jobPlace: сырьё заказчика, 20 % цены компонента за работу), колония делает свободной мощностью и держит готовое
  // у себя (аренда 1 % в сутки), торговец забирает (Colony.rentTake) и везёт на станцию. Оборудование трюма (4 шт.) не
  // заказываем — его делает производство станции на буры, а буры в трюме корабля — не запас станции.
  const HOLD_MATS = ['struct'];
  function holdShort(t) {
    const S = t.station; if (!S || !(S.pendingKit || []).some(x => x.kind === 'hold')) return {};
    const C = t.ship.cargo || {}, ord = (t.holdOrd || {}).n || {}, need = Colony.buildCost(COL_BUILDING.hold, 1).comp, out = {};
    for (const m of HOLD_MATS) { const k = m + '1', n = (need[k] || 0) - ((S.comp || {})[k] || 0) - (C[k] || 0) - (ord[k] || 0); if (n > 0) out[k] = Math.ceil(n); }
    return out;
  }
  // компоненты на первую стройку очереди станции — не товар: со склада станции на продажу не берутся, из трюма не продаются
  // (проверка 2026-12-13: заказанные у колонии конструктивные торговец забирал и тут же продавал следующей колонии)
  function kitComp(S) {
    const it = S && (S.pendingKit || [])[0]; return it ? Colony.buildCost(COL_BUILDING[it.kind], 1).comp || {} : {};
  }
  // сырьё на заказ — копает торговец, со станции его не выгружают
  function holdRaw(t) {
    const out = {};
    for (const [k, n] of Object.entries(holdShort(t))) { const mix = Colony.compCost(k.slice(0, -1), 1), bt = Math.ceil(n / compOut(k.slice(0, -1), 1));
      for (const r in mix) out[r] = (out[r] || 0) + mix[r] * bt; }
    return out;
  }
  // У колонии: забрать готовое по заказу, сдать новый заказ из сырья трюма.
  function holdAtColony(t, e, surf, room, P) {
    const ship = t.ship, owner = trOwner(t), key = e.star + ':' + e.planet, O = t.holdOrd;
    if (O && O.at === key) {
      const H = (e.col.held || {})[owner], got = {};
      for (const k of Object.keys((H && H.goods) || {})) { const r = Colony.rentTake(e.col, ship, k, H.goods[k], owner, room(), P); if (r.qty) got[k] = r.qty; }
      for (const k in got) if (O.n[k]) { O.n[k] -= got[k]; if (O.n[k] <= 0) delete O.n[k]; }
      // заказ закрыт и готовое забрано целиком — заказ снят; недоделанный остаток (сырья не хватило) закажем снова
      const open = (e.col.jobs || []).some(j => j.owner === owner), left = H && Object.values(H.goods).some(v => v >= 1);
      if (!open && !left) t.holdOrd = null;
      if (Object.keys(got).length) Colony.note(t.station, 'Компоненты трюма забраны у колонии: ' + Object.entries(got).map(([k, n]) => k + ' ' + Math.floor(n)).join(', '));
    }
    if (t.holdOrd) return;
    for (const [k, n] of Object.entries(holdShort(t))) {
      const r = Colony.jobPlace(e.col, surf, ship, k.slice(0, -1), 1, n, owner, P);
      if (r.qty) { t.holdOrd = { at: key, star: e.star, planet: e.planet, n: { [k]: r.qty } }; (t.stats = t.stats || {}).holdFee = (t.stats.holdFee || 0) + r.fee; return; }
    }
  }
  function stationWantRaw(t, full) {
    const S = t.station; if (!S) return {};
    const g = stationGoal(S), out = {}, need = Object.assign({}, kitShort(t));
    if (full) for (const k of STATION_GOALS) if (!liveB(S, k)) for (const [r, n] of Object.entries(Colony.buildCost(COL_BUILDING[k], 1).raw)) need[r] = Math.max(need[r] || 0, n);
    for (const m of ['equip', 'energy', 'food']) for (const k in Colony.compCost(m, 1)) need[k] = Math.max(need[k] || 0, full ? PRODK.RAW : PRODK.RAW - ((S.stock || {})[k] || 0));
    // содержание построек станции на PRODK.UPKEEP_DAYS суток (доля цены в сутки): без него склад выбрасывал осмирид и криолёд
    // как «ненужные», и производство разбиралось за долги на вторые сутки
    const up = {};
    for (const b of (S.buildings || [])) if (!b.dead && b.kind !== 'station') for (const [r, n] of Object.entries(Colony.upkeepOf(COL_BUILDING[b.kind], b).raw)) up[r] = (up[r] || 0) + n * stDays(S, r);   // было PRODK.UPKEEP_DAYS (10 суток) — по риску
    for (const k in up) need[k] = (need[k] || 0) + (full ? up[k] : Math.max(0, up[k] - ((S.stock || {})[k] || 0)));
    // бронь очереди содержания (питьё вахты и пр., allocate в colony.js) идёт ПОВЕРХ сырья рецептов: без неё производство
    // не получало воды на батареи и пищу, хотя вода на складе была (2026-12-13)
    const UQ = ((S.queues || {}).need || {}).upkeep || {};
    for (const k in UQ) need[k] = (need[k] || 0) + (full ? UQ[k] : Math.max(0, UQ[k] - Math.max(0, ((S.stock || {})[k] || 0) - (need[k] || 0))));
    for (const [k, n] of Object.entries(holdRaw(t))) need[k] = (need[k] || 0) + n;   // сырьё на заказ трюма — копать
    for (const k in need) if (need[k] > 0) out[k] = need[k];
    return out;
  }
  // ЖИЗНЕННАЯ ЦЕПОЧКА (LIFE) ставится РАЗОМ, вахта приезжает только к собранному сырью на обе постройки и на
  // первые сутки работы (рецепты пищи и батарей, PRODK.CHAIN): в игре вахта приезжала к одному генератору и умирала от голода,
  // пока копилось сырьё на ферму (2026-12-13). Недостача — на складе станции и в трюме.
  const LIFE = ['prod'];   // с чем вахта может жить: производство делает и батареи, и пищу
  function chainShort(t) {
    const S = t.station, C = t.ship.cargo || {}, need = {};
    for (const k of LIFE) if (!liveB(S, k)) for (const [r, n] of Object.entries(Colony.buildCost(COL_BUILDING[k], 1).raw)) need[r] = (need[r] || 0) + n;
    if (!Object.keys(need).length) return {};
    for (const [r, n] of Object.entries(PRODK.CHAIN)) need[r] = (need[r] || 0) + n;
    const out = {};
    for (const k in need) { const l = need[k] - ((S.stock || {})[k] || 0) - (C[k] || 0); if (l > 0) out[k] = l; }
    return out;
  }
  // Сырьё на постройку текущей цели (buildCost): на складе станции и в трюме.
  function kitShort(t, kind) {
    if (!kind && LIFE.some(k => stationGoal(t.station) === k)) return chainShort(t);
    kind = kind || stationGoal(t.station); if (!kind) return {};
    const S = t.station, need = Colony.buildCost(COL_BUILDING[kind], 1).raw, C = t.ship.cargo || {}, out = {};
    for (const k in need) { const l = need[k] - ((S.stock || {})[k] || 0) - (C[k] || 0); if (l > 0) out[k] = l; }
    return out;
  }
  // Долг перед станцией важнее добычи: вахта голодает — вези; есть с чем строить — вези; нужно купить — к колонии.
  function stationDuty(tbl, t, now) {
    const S = t.station; if (!S) return null;
    const ship = t.ship, at = ship.star === S.star && ship.planet === S.planet, go = why => at ? null : (flyTo(tbl, t, { star: S.star, planet: S.planet }, now, why), true);   // flyTo ничего не возвращает — без true decide перезаписывал полёт следующим делом
    const hasProd = liveB(S, 'prod'), have = stationStock(S), rate = stationRate(S), C = ship.cargo || {};
    const own = Ship.crew(ship) * TR.FOOD_DAYS * COL.DAY_TICKS;
    // 1. вахта на станции, запаса меньше LOW суток — везти (если есть что) или купить
    if ((S.pop || 0) > 0) {
      const lowF = have.food < rate.food * PRODK.LOW, lowE = have.energy < rate.energy * PRODK.LOW;
      if ((lowF && (C.food || 0) > own) || (lowE && (C.energy1 || 0) > 0)) return go('снабжение вахты');   // своё в трюме — довезти; покупать вахте не летим (станция снабжает себя сама)
    }
    // 1б. компоненты трюма: готовы у колонии — забрать; в трюме корабля — на станцию; сырьё на заказ собрано — сдать заказ
    if ((S.pendingKit || []).some(x => x.kind === 'hold')) {
      if (HOLD_MATS.some(m => (C[m + '1'] || 0) >= 1)) return go('везти компоненты трюма');
      const O = t.holdOrd, oc = O && marketAt(O.star, O.planet);
      if (oc && (((oc.col.held || {})[trOwner(t)] || {}).goods || {})[HOLD_MATS[0] + '1'] >= 1 && !(oc.col.jobs || []).some(j => j.owner === trOwner(t)))
        return (flyTo(tbl, t, { star: O.star, planet: O.planet }, now, 'забрать заказ: компоненты трюма'), true);
      const R = holdRaw(t);
      if (!O && Object.keys(R).length && Object.entries(R).every(([k, n]) => (C[k] || 0) >= n) && !(now < (t.holdCool || 0))) {
        const c = jobAt(t); if (c) { t.holdCool = now + TR.DUTY_MS; return (flyTo(tbl, t, c, now, 'заказ производству: трюм станции'), true); }
      }
    }
    // 2. цель лестницы не построена, сырьё на неё собрано — нужны колонисты и запас; всё есть — на станцию строить
    const goal = stationGoal(S);
    if (goal && !Object.keys(kitShort(t)).length && t.crypto > TR.KEEP) {
      const N = stationNeed(tbl, t);
      if (!N || !N.pax && (ship.pax || 0) + (S.pop || 0) >= 1) return go('строить: ' + COL_BUILDING[goal].name.toLowerCase());
      if (N.pax > 0 && !(now < (t.dutyCool || 0))) { const c = buyAt(t, true); if (c) { t.dutyCool = now + TR.DUTY_MS; return (flyTo(tbl, t, c, now, 'купить колонистов'), true); } }   // только люди
    }
    return null;
  }
  // Колония для закупки: из памяти, где продают колонистов (если нужны) или пищу; ближайшая.
  function buyAt(t, pax) {
    const gs = World.galaxy().stars, me = gs[t.ship.star]; let best = null;
    for (const k in t.mem) {
      const [s2, p2] = k.split(':').map(Number); if (!npcAt(s2, p2)) continue;
      const m = t.mem[k];
      if (pax ? !(m.pax && m.pax.qty > 0 && m.pax.ask <= Math.max(0, t.crypto - TR.KEEP)) : !m.q.some(q => q.key === 'food' && q.sellQty > 0)) continue;
      if (t.ship.star === s2 && t.ship.planet === p2) continue;
      const d = Math.hypot(gs[s2].x - me.x, gs[s2].y - me.y);
      if (!best || d < best.d) best = { d, star: s2, planet: p2 };
    }
    return best ? { star: best.star, planet: best.planet } : null;
  }
  // Колония для заказа производству: ближайшая знакомая колония NPC с живым производством.
  function jobAt(t) {
    const gs = World.galaxy().stars, me = gs[t.ship.star]; let best = null;
    for (const k in t.mem) {
      const [s2, p2] = k.split(':').map(Number), col = npcAt(s2, p2); if (!col) continue;
      const Q = Colony.jobQuote(col); if (!Q || !(Q.lvl >= 1) || !(Q.freePerDay > 0)) continue;
      const d = Math.hypot(gs[s2].x - me.x, gs[s2].y - me.y);
      if (!best || d < best.d) best = { d, star: s2, planet: p2 };
    }
    return best ? { star: best.star, planet: best.planet } : null;
  }
  // На станции: высадить вахту, сдать припасы, построить производство, выбрать заказ.
  function atStation(tbl, t, S, surf, now) {
    const ship = t.ship, C = ship.cargo || {}, own = Ship.crew(ship) * TR.FOOD_DAYS * COL.DAY_TICKS;
    if (ship.pax > 0) { S.pop = (S.pop || 0) + ship.pax; Colony.note(S, 'Вахта прибыла: ' + ship.pax); ship.pax = 0; }
    if ((C.food || 0) > own) Ship.unloadOne(ship, S, 'food', C.food - own);
    // своей фермы нет, вахта есть — поделиться пайком сверх 3 суток экипажу (до фермы вахте есть нечего)
    const own3 = Ship.crew(ship) * 3 * COL.DAY_TICKS, vNeed = (S.pop || 0) * COL.DAY_TICKS * stDays(S, 'food') - stationStock(S).food;
    if (!liveB(S, 'farm') && vNeed > 0 && (C.food || 0) > own3) Ship.unloadOne(ship, S, 'food', Math.min(vNeed, C.food - own3));
    if (!surf) return;
    // стройку модулей ведёт сама станция (stationLadder → Colony.stationAuto), заказ производству — её такт (traderStep)
  }
  // Что делать производству: батареи или пищу, если вахте не хватает на LOW суток и сырьё есть; иначе — компонент 1 ур.,
  // который дороже всего берут знакомые колонии (по цене покупки × выход партии), из того, на что хватает сырья станции.
  // Своё (батареи, пища вахте, буры кораблям) — из пула очереди «буры и энергоносители» (allocate в colony.js кладёт туда
  // воду и водород); на продажу — из пула торговли. С очередью 'trade' станция не делала ничего: вода и водород лежали
  // в пуле energy, производство стояло, вахта гибла (2026-12-13).
  // Батареи вахты — очередью СОДЕРЖАНИЯ (выживание): водород брони содержания иначе не брал никто, и станция без генератора
  // стояла обесточенной с водородом на складе (2026-12-13). Производство из пула содержания берёт только сверх суточной платы.
  // Буры кораблям — тоже очередью содержания (2026-12-13): водород станции целиком сидел в брони содержания (бронь 400 при
  // запасе 197), в пуле «буры и энергоносители» водорода был ноль — пять суток заказ «буры» и ни одного бура, корабли стояли
  // «нет буров» с первых суток. Из пула содержания производство берёт только сверх суточной платы (poolBatches).
  function stationOrder(t, S, surf) {
    const can = mat => { const mix = Colony.compCost(mat, 1); return Object.keys(mix).every(k => ((S.stock || {})[k] || 0) + ((S.comp || {})[k] || 0) >= mix[k]); };
    const have = stationStock(S), rate = stationRate(S);
    // ГЕНЕРАТОРА НА СТАНЦИИ НЕТ (слово пользователя: «производство сначала, а не генератор») — батареи делает производство,
    // это единственное отличие от колонии; остальное — заказ производству колонии (Colony.autoOrder: содержание, буры флоту,
    // запас, цель стройки), а без заказа — товар, который дороже берут знакомые колонии.
    if (surf) {
      if (have.energy < rate.energy * PRODK.LOW && can('energy')) return { kind: 'comp', mat: 'energy', tier: 1, queue: 'all' };
      const o = Colony.autoOrder(S, surf);
      // буры — из всего склада сверх суточной платы ('all'): шахт у станции нет, водород лежит в брони содержания (её батареи
      // станция делает сама), и заказ очередью «буры и энергоносители» стоял — снабженец ждал буров, буры ждали водорода
      if (o && o.drill) o.queue = 'all';
      if (o && o.kind !== 'idle') return o;
      const bid = bestBid(t, null); let best = null;
      for (const c of COMPONENTS) {
        if (!can(c.key)) continue;
        const v = (bid[c.key === 'food' ? 'food' : c.key + '1'] || 0) * (c.out ? c.out[0] : 1);
        if (v > 0 && (!best || v > best.v)) best = { v, mat: c.key };
      }
      return best ? { kind: 'comp', mat: best.mat, tier: 1, queue: 'trade' } : { kind: 'idle' };
    }
    // батареи на сутки — первыми (без них стоит всё), потом пища вахте, потом батареи до PRODK.LOW суток: батареи вперёд пищи
    // выпивали всю воду, и вахта гибла с тремя сотнями батарей на складе (2026-12-13)
    if (have.energy < rate.energy && can('energy')) return { kind: 'comp', mat: 'energy', tier: 1, queue: 'all' };
    // БУРЫ КОРАБЛЯМ — СРАЗУ ЗА БАТАРЕЯМИ НА СУТКИ: корабль без буров не копает, станции не везут ни воды, ни водорода, и
    // станция встаёт вслед за ним (2026-12-13: 10 суток — у 11 торговцев из 12 корабли стояли «нет буров»)
    { const ships = slotsOf(t).map(s => s.ship), dry = ships.filter(sh => !(((sh.cargo || {}).equip1 || 0) >= 1)).length;
      if (dry && ((S.comp || {}).equip1 || 0) < dry * TR.DRILLS && can('equip')) return { kind: 'comp', mat: 'equip', tier: 1, queue: 'all' }; }
    if (have.food < rate.food * PRODK.LOW && can('food')) return { kind: 'comp', mat: 'food', tier: 1, queue: 'all' };
    if (have.energy < rate.energy * PRODK.LOW && can('energy')) return { kind: 'comp', mat: 'energy', tier: 1, queue: 'all' };
    // буры своим кораблям (ступень 1 лестницы); пищу, пока нет фермы, — тоже производством
    const K = stationKeep(t), C = S.comp || {};
    if ((C.equip1 || 0) < K.equip1 && can('equip')) return { kind: 'comp', mat: 'equip', tier: 1, queue: 'all' };
    if (!liveB(S, 'farm') && (C.food1 || 0) < K.food1 && can('food')) return { kind: 'comp', mat: 'food', tier: 1, queue: 'all' };
    const bid = bestBid(t, null); let best = null;
    for (const c of COMPONENTS) {
      if (!can(c.key)) continue;
      const v = (bid[c.key === 'food' ? 'food' : c.key + '1'] || 0) * (c.out ? c.out[0] : 1);
      if (v > 0 && (!best || v > best.v)) best = { v, mat: c.key };
    }
    return best ? { kind: 'comp', mat: best.mat, tier: 1, queue: ['food', 'energy', 'equip'].includes(best.mat) ? 'all' : 'trade' } : { kind: 'idle' };
  }
  // Корабль у станции берёт своё: пищу до полного пайка, буры до TR.DRILLS — даром; сверх брони станции — пищу и буры на продажу
  // колониям (bid — известные цены покупки; без них излишек не берётся).
  function stationSupply(tbl, t, S, ship, near, bid) {
    const CC = S.comp = S.comp || {}, K = stationKeep(t), crew = Ship.crew(ship) + (ship.pax || 0);
    // вахта станции — первая: корабль берёт пищу только сверх её запаса на PRODK.DAYS суток (иначе прилетевшая баржа
    // забирала всю пищу пайком на месяц, и вахта гибла на 2–4-е сутки при работающем производстве, 2026-12-13)
    const shiftKeep = (S.pop || 0) * COL.DAY_TICKS * PRODK.LOW;   // 2 суток: при 5 корабли у станции с пищей уходили в SOS
    const fw = Math.floor(Math.min(Math.max(0, (CC.food1 || 0) - shiftKeep), foodLoad(ship, crew * (near ? TR.FOOD_DAYS : TRADER_FOOD_DAYS) * COL.DAY_TICKS) - ((ship.cargo || {}).food || 0)));
    if (fw > 0) { CC.food1 -= fw; Colony.add(ship.cargo, 'food', fw); t.stats = t.stats || {}; t.stats.ownFood = (t.stats.ownFood || 0) + fw; }
    const dw = Math.floor(Math.min(CC.equip1 || 0, TR.DRILLS - ((ship.cargo || {}).equip1 || 0)));
    if (dw > 0) { CC.equip1 -= dw; Colony.add(ship.cargo, 'equip1', dw); t.stats = t.stats || {}; t.stats.ownDrills = (t.stats.ownDrills || 0) + dw; }
    const room1 = () => Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship));
    for (const [ck, sk] of [['food1', 'food'], ['equip1', 'equip1']]) {
      const n = Math.floor(Math.min((CC[ck] || 0) - K[ck], room1() / Colony.volOf(ck), 0.25 * cargoCapacity(shipDesign(ship))));
      if (n > 0 && bid && (bid[sk] > 0 || bid[ck] > 0)) { CC[ck] -= n; Colony.add(ship.cargo, sk, n); (t.extra = t.extra || {})[ship.id + ':' + sk] = ((t.extra || {})[ship.id + ':' + sk] || 0) + n; t.sellNow = true; }
    }
  }
  // СТАРТОВЫЙ ЛАГЕРЬ СТАНЦИИ (слово пользователя 2026-12-13: «дай станции готовое производство на старте и ферму с 2 вахтёрами
  // сразу»): на складе — сырьё на производство и ферму по их цене (buildCost), 2 вахтёра (PRODK.CREW), и обе постройки
  // закладываются обычной стройкой (Colony.build: руки вахты — минуты). К ним — запас на первые сутки, ДОПУЩЕНИЕ: сырьё
  // рецептов PRODK.CHAIN, пища вахте на PRODK.START_DAYS суток и батареи на столько же работы. Один раз (S.camp); старые
  // сохранения без производства получают лагерь так же.
  // Стартовый запас кораблей — на станции (слово пользователя 2026-12-13: «стартовые ресурсы двух кораблей на станцию помести,
  // зачем они в трюме; корабли стартуют со станции и возьмут нужное для полёта»): новый торговец рождается у станции, всё из
  // трюмов (паёк — как пища 1 ур., буры) сдаётся на склад, и каждый корабль берёт себе паёк и буры (stationSupply).
  function stationStart(tbl, t, surfaceOf, now) {
    const S = t.station;
    const cost = k => (Colony.buildCost(COL_BUILDING[k], 1) || {}).raw || {};
    if (!Object.keys(cost('prod')).length) return;            // цены (data/prices.json) ещё не загружены — подождать
    const surf = surfaceOf(S.star, S.planet); if (!surf) return;
    S.started = now;
    S.stock = S.stock || {}; S.comp = S.comp || {};
    if (!S.camp) {                                             // запас — один раз; постройки — каждая сразу по своей цене,
      S.camp = now;                                            // иначе склад станции (6 000) переполнялся бы до стройки
      for (const k of ['prod', 'farm']) {
        if (liveB(S, k) || (S.sites || []).some(x => x.kind === k)) continue;
        for (const [r, n] of Object.entries(cost(k))) S.stock[r] = (S.stock[r] || 0) + n;
        const h = surf.hexes.find(h => !Colony.canBuild(S, k, h, false, null, surf));
        const err = h ? Colony.build(S, k, h, false, null, surf) : 'нет места (' + [...new Set(surf.hexes.map(h => Colony.canBuild(S, k, h, false, null, surf)))].join('; ') + ')';
        if (err && typeof err === 'string') { t.err = 'стартовый лагерь станции, «' + COL_BUILDING[k].name + '»: ' + err; continue; }
        // ГОТОВОЕ (слово пользователя: «дай станции готовое производство на старте»): площадка сразу становится постройкой —
        // иначе вторая стройка ждала первую (одна стройка на руки вахты) и ферма не вставала.
        const i = (S.sites || []).findIndex(x => x.kind === k && !x.upgrade);
        if (i >= 0) { const st = S.sites.splice(i, 1)[0]; S.buildings.push({ kind: k, q: st.q, r: st.r, lvl: 1, missed: 0 }); S.site = S.sites[0] || null; }
      }
      for (const [r, n] of Object.entries(PRODK.CHAIN)) S.stock[r] = (S.stock[r] || 0) + n;
      // запас содержания: постройки станции платят долю цены в сутки (COL.UPKEEP_SHARE) — без него их разбирали за долги
      // в первые сутки. PRODK.UPKEEP_DAYS — ДОПУЩЕНИЕ.
      for (const k of ['prod', 'farm']) for (const [r, n] of Object.entries(cost(k))) S.stock[r] = (S.stock[r] || 0) + Math.ceil(n * COL.UPKEEP_SHARE * PRODK.UPKEEP_DAYS);
      S.pop = Math.max(S.pop || 0, PRODK.CREW);
      S.food = (S.food || 0) + PRODK.CREW * COL.DAY_TICKS * PRODK.START_DAYS;
      const enTick = ['prod', 'farm'].reduce((a, k) => a + Colony.enOf({ kind: k, lvl: 1, q: 0, r: 0 }, S), 0);   // та же мерка, что у stationRate
      S.comp.energy1 = (S.comp.energy1 || 0) + Math.ceil(enTick * COL.DAY_TICKS * PRODK.START_DAYS / COL.ENERGY_PER_COMP[1]) + 1;
      Colony.note(S, 'Стартовый лагерь: производство, ферма, вахта ' + PRODK.CREW);
    }
    for (const s of slotsOf(t)) {
      const sh = s.ship; if (!(sh.star === S.star && sh.planet === S.planet)) continue;
      const C = sh.cargo || {};
      if (C.food > 0) { S.comp.food1 = (S.comp.food1 || 0) + C.food; delete C.food; }
      if (C.equip1 > 0) { S.comp.equip1 = (S.comp.equip1 || 0) + C.equip1; delete C.equip1; }
      stationSupply(tbl, t, S, sh, !s.main, null);
    }
  }
  // Склад станции почти полон — сырьё, которое станции не нужно и которого никто из знакомых колоний не берёт, — за борт.
  function stationTidy(t, S) {
    if (Colony.roomLeft(S) >= PRODK.ROOM) return;
    const want = stationWantRaw(t, true), bid = bestBid(t, null); let n = 0;
    for (const k of Object.keys(S.stock || {})) if (!(want[k] > 0) && !(bid[k] > 0) && S.stock[k] >= 1) { n += S.stock[k]; S.stock[k] = 0; }
    if (n) { Colony.note(S, 'Склад станции: за борт ' + Math.round(n) + ' ненужного сырья'); t.stats = t.stats || {}; t.stats.tidy = (t.stats.tidy || 0) + n; }
  }
  // Ферма станции держит пищу 1 ур. на бронь и на продажу (вдвое — допущение): тот же «заказ на развитие» (col.devWant),
  // что у колоний, — своих правил фермы нет. Обновляется на каждом шаге станции (заказ живёт двое суток).
  function stationFarm(t, S) {
    if (!liveB(S, 'farm')) return;
    S.devWant = { t: S.t || 0, food1: 2 * stationKeep(t).food1 };
  }
  // Корабль снабжения — во флот станции (S.fleet), как корабль колонии: из слотов торговца он уходит (слово пользователя
  // 2026-12-13: «баржа торговая, клипер снабженец… работать как снабженец колонии постоянно по маршруту»).
  function stationFleet(t, S) {
    S.fleet = S.fleet || []; S.nextShip = S.nextShip || 1;
    if (t.ship2 && !t.ship2.dead) {
      const sh = t.ship2;
      if (!(t.job2 && t.job2.kind === 'fly' && t.job2.until > (sh.at || 0))) { sh.star = S.star; sh.planet = S.planet; }
      else { sh.star = t.job2.to.star; sh.planet = t.job2.to.planet; }
      sh.landed = true; sh.mine = null; sh.route = null;
      if (sh.star !== S.star || sh.planet !== S.planet) { sh.star = S.star; sh.planet = S.planet; }   // снабженец начинает дома
      S.fleet.push(sh); Colony.note(S, 'Корабль снабжения станции: ' + (sh.design || 'корабль') + ' #' + sh.id);
    }
    t.ship2 = null; t.job2 = null; t.plan2 = null; t.supplyMoved = true;
  }
  // ЧТО СТАНЦИЯ ПРОСИТ МАРШРУТОМ — как колония (col.lineNeed + col.lineDay: Routes.lineJob берёт маршрут под них, lineShort
  // меряет подвоз против суточной нужды). Колонии их ставит autoStep; у станции autoStep — только стройка модулей
  // (stationAuto), поэтому просьбу ставим здесь: суточный расход сырья (stationUse) и сырьё на модуль в очереди стройки.
  function stationAsk(t, S) {
    const use = stationUse(S), day = {}, need = [];
    for (const k in use) if (RAW_ALL.some(r => r.key === k) && use[k] > 0) { day[k] = use[k]; need.push(k); }
    const it = (S.pendingKit || [])[0];
    if (it) for (const [k, n] of Object.entries(Colony.buildCost(COL_BUILDING[it.kind], 1).raw || {})) if (n > ((S.stock || {})[k] || 0) && !need.includes(k)) need.push(k);
    S.lineDay = day; S.lineNeed = need;
  }
  // ЛЕСТНИЦА МОДУЛЕЙ СТАНЦИИ — в очередь стройки станции (S.pendingKit), строит её стройка колонии (Colony.stationAuto:
  // руки вахты и материалы со склада). Цель — stationGoal (ступень 1: производство, ферма; ещё ферма при упоре в мощность).
  // ТРЮМ, КОГДА СКЛАД ЗАБИТ (слово пользователя 2026-12-13): склад станции занят больше HOLD_AT — в очередь трюм (одна палуба,
  // +10 000), раньше следующей ступени лестницы. ДОПУЩЕНИЕ: HOLD_AT = 0,85 — как «склад полон» у колонии с запасом на подвоз.
  const HOLD_AT = 0.85;
  function stationLadder(S, surf) {
    if (!liveB(S, 'prod') && (S.pendingKit || []).some(x => x.kind === 'hold')) S.pendingKit = S.pendingKit.filter(x => x.kind !== 'hold');   // производство снесли — трюм ждать нечем
    // только при живом производстве: компоненты трюма делает оно, а без него трюм вставал первым в очередь навсегда и
    // заслонял саму ступень «производство» (проверка 2026-12-13: 12 из 12 трюмов в очереди, ни одного построенного)
    if (liveB(S, 'prod') && Colony.used(S) > HOLD_AT * Colony.capacity(S) && !(S.pendingKit || []).some(x => x.kind === 'hold')) {
      // палуба — по МЕСТУ: компонентов на трюм ещё может не быть, их закажет производство станции (цель стройки — buildGoal)
      const h = surf.hexes.find(h => { const e = Colony.canBuild(S, 'hold', h, false, null, surf); return !e || /^мало |^нет /.test(e); });
      if (h) { S.pendingKit = [{ kind: 'hold', q: h.q, r: h.r }].concat(S.pendingKit || []); Colony.note(S, 'В очередь стройки: трюм станции — склад забит'); return; }
    }
    const g = stationGoal(S); if (!g || (S.pendingKit || []).some(x => x.kind === g)) return;
    const h = surf.hexes.find(h => !Colony.canBuild(S, g, h, false, null, surf)); if (!h) return;
    S.pendingKit = (S.pendingKit || []).concat([{ kind: g, q: h.q, r: h.r }]);
    Colony.note(S, 'В очередь стройки: ' + COL_BUILDING[g].name.toLowerCase());
  }
  // ИЗЛИШЕК СКЛАДА СТАНЦИИ — НА ПРОДАЖУ (слово пользователя 2026-12-13: «торговый корабль должен сбывать излишки на складе
  // куда-то — какой смысл их там копить»): сырьё сверх того, что станция держит, — та же мерка, что у маршрута колонии
  // («склад полон» = срок по риску × суточная нужда, col.lineDay), плюс сырьё на модуль в очереди стройки и бронь содержания.
  function stationSurplus(S) {
    const keep = {};   // срок запаса — по риску, как у колонии (Colony.riskDays)
    for (const k in S.lineDay || {}) keep[k] = S.lineDay[k] * (Colony.riskDays ? Colony.riskDays(S, k) : 10);
    const it = (S.pendingKit || [])[0];
    if (it) for (const [k, n] of Object.entries(Colony.buildCost(COL_BUILDING[it.kind], 1).raw || {})) keep[k] = (keep[k] || 0) + n;
    const UQ = ((S.queues || {}).need || {}).upkeep || {};
    for (const k in UQ) keep[k] = Math.max(keep[k] || 0, UQ[k]);
    const out = {};
    for (const k in S.stock || {}) { const n = Math.floor((S.stock[k] || 0) - (keep[k] || 0)); if (n >= 1) out[k] = n; }
    return out;
  }
  function stationPurse(t) {
    const st = t.station; if (!st) return null;
    const d = Object.getOwnPropertyDescriptor(st, 'crypto');
    if (!d || !d.get) Object.defineProperty(st, 'crypto', { get: () => t.crypto, set: v => { t.crypto = v; }, enumerable: false, configurable: true });
    return st;
  }
  function traderFill(now) {
    if (typeof World.traderList !== 'function' || typeof TRADER_DESIGN !== 'string') return 0;
    const T = World.traderList(), have = new Set(T.map(t => t.colStar));
    let made = 0, n = T.reduce((a, t) => Math.max(a, t.id - TRADER_ID + 1), 0);
    for (const e of World.npcList()) {
      if (World.traderList().length >= NPC_COLONIES) break;   // список живой: putTrader дописывает в него же
      if (have.has(e.star)) continue;
      World.putTrader(traderBorn(now, e, n++)); have.add(e.star); made++;
    }
    return made;
  }

  // ---------- ТОРГОВЕЦ БЕЗ СТАНЦИИ (ТЗ §8.38, План «Торговцы NPC», этап B) ----------
  // Слова пользователя: «пока нечем торговать — летает по планетам, собирает ресурсы и продаёт колонии»; «торгует и на себя,
  // если видит, что в одном месте дешевле, а в другом дороже, из последних, которые он посещал». Цены знает только тех
  // колоний, где садился (t.mem, последние TR.MEM посещений). Своих расчётов нет: полёт — Routes.legSec, добыча — Ship.advance
  // (тот же съём, что у игрока), сделка — Colony.trade по ценам колонии, кошелёк — свой (t.crypto).
  // Работы (t.job): fly — летит до job.until к job.to; mine — сидит на ничьей планете, копает гекс; idle — решить заново.
  // ДОПУЩЕНИЯ (своих чисел пользователя нет): помнит 5 колоний; везёт продавать, когда трюм на 90 % или копать нечем;
  // закупка на себя — если её цена продажи ниже 0,7 лучшей известной цены покупки в другом месте, не больше половины денег;
  // пищи держит 10 суток, буров — на 200 съёмов; на перепродажу не трогает последние 3 000 крипты (на пищу и буры).
  const TR = { MEM: 1000, FULL: 0.9, ARB: 0.7, ARB_SHARE: 0.5, FOOD_DAYS: 10,   /* ближнему — риск ниже (колонии рядом) */ DRILLS: 200, IDLE_MS: 3600000, HUNT_MS: 12 * 3600000, NOMINE_MS: 24 * 3600000, KEEP: 3000 , DUTY_MS: 6 * 3600000, HOP_SEC: 600, ARB_MIN: 1000, ARB_BAD_MS: 24 * 3600000, SCOUT_MS: 3600000, SWITCH: 1.2 };   // ARB_MIN — выгода рейса перепродажи; SCOUT_MS — разведка и пересмотр заданий кораблей раз в час (слово пользователя 2026-12-13: «12 часов долго, можно раз в час»); SWITCH — новое дело должно быть выгоднее нынешнего в 1,2 раза (допущения)   // HOP_SEC — посадка между прыжками (допущение)
  const sysCache = {};
  const sysOf = star => sysCache[star] || (sysCache[star] = generateSystem(World.galaxy().stars[star]));
  const bodyOf = (star, i) => sysBody(sysOf(star), i);
  const trPurse = t => ({ get: () => t.crypto, set: v => { t.crypto = v; } });
  const trOwner = t => 'trader:' + t.id;
  // Что известно о ценах: лучшая цена покупки (bid) каждого товара среди запомненных колоний, кроме except.
  function bestBid(t, except) {
    const out = {};
    for (const k in t.mem) if (k !== except) for (const q of t.mem[k].q) if (q.buyQty > 0 && !(out[q.key] >= q.bid)) out[q.key] = q.bid;
    return out;
  }
  // РЫНОК ТОРГОВЦА — ВСЕ КОЛОНИИ ГАЛАКТИКИ И ВАХТЫ В ДАЛЬНОСТИ ПОЛЁТА (слово пользователя 2026-12-13: «дай возможность торговцу
  // видеть все субколонии в радиусе полёта и все колонии галактики основные, чтоб они могли шире смотреть на торговлю»).
  // Прежде торговец знал цены только 5 последних посещённых колоний (t.mem), вахт колоний не видел вовсе. Место торговли —
  // колония NPC или её вахта (col.npcSubs); сделка с вахтой — тем же Colony.trade, кошелёк у вахты свой.
  function marketAt(star, planet) {
    for (const e of World.npcList()) {
      if (e.star === star && e.planet === planet) return { star, planet, col: e.col, main: true };
      const c = (e.col.npcSubs || {})[star + ':' + planet];
      if (c && !dead(c)) return { star, planet, col: c, main: false, home: e };
    }
    return null;
  }
  const npcAt = (star, planet) => (marketAt(star, planet) || {}).col || null;
  // Котировки всех мест раз в час (TR.SCOUT_MS) — одни на всех торговцев: цены колонии от того, кто спрашивает, не зависят.
  let mktCache = null;
  function marketAll(now, surfaceOf) {
    const slot = Math.floor(now / TR.SCOUT_MS);
    if (mktCache && mktCache.slot === slot) return mktCache.list;
    const list = [];
    for (const e of World.npcList()) {
      const places = [{ star: e.star, planet: e.planet, col: e.col, main: true }];
      for (const key in e.col.npcSubs || {}) { const c = e.col.npcSubs[key]; if (c && !dead(c)) { const [s2, p2] = key.split(':').map(Number); places.push({ star: s2, planet: p2, col: c, main: false }); } }
      for (const m of places) {
        const sf = surfaceOf(m.star, m.planet); if (!sf) continue;
        let Q = null, PQ = null; try { Q = Colony.tradeQuote(m.col, sf) || []; PQ = m.main ? Colony.paxQuote(m.col, sf) : null; } catch (err) { continue; }
        list.push(Object.assign(m, { q: Q.map(q => ({ key: q.key, bid: q.bid, ask: q.ask, buyQty: q.buyQty, sellQty: q.sellQty })), pax: PQ ? { qty: PQ.qty, ask: PQ.ask } : null }));
      }
    }
    mktCache = { slot, list };
    return list;
  }
  // Память торговца = весь видимый рынок: основные колонии — все, вахты — те, до которых он долетает.
  function marketView(tbl, t, now, surfaceOf) {
    const seen = {};
    for (const m of marketAll(now, surfaceOf)) {
      if (!m.main && !canReach(tbl, t, m.star)) continue;
      const k = m.star + ':' + m.planet; seen[k] = 1;
      t.mem[k] = { t: now, q: m.q, pax: m.pax, sub: !m.main };
    }
    for (const k in t.mem) if (!seen[k] && !npcAt(...k.split(':').map(Number))) delete t.mem[k];
  }
  function remember(t, e, surf, now) {
    const Q = Colony.tradeQuote(e.col, surf) || [];
    const PQ = Colony.paxQuote(e.col, surf);
    t.mem[e.star + ':' + e.planet] = { t: now, q: Q.map(q => ({ key: q.key, bid: q.bid, ask: q.ask, buyQty: q.buyQty, sellQty: q.sellQty })),
      pax: PQ ? { qty: PQ.qty, ask: PQ.ask } : null };
    // память не обрезается: торговец видит весь рынок (marketView)
  }
  // ПАЁК ИЗ ПИЩИ ЛЮБОГО УРОВНЯ (решение пользователя 2026-12-13, «да, все четыре»): колонии продают в основном пищу 2 ур.,
  // а корабль брал только паёк (= пища 1 ур.) — и стоял в SOS у колонии с тысячей штук пищи 2 ур. Сперва паёк; не хватило —
  // пища 2, потом 3 ур., в трюме она сразу становится пайком: штука = 2,67 / 8 пайков (DOME_MEAL — то же, что у Ship.recharge).
  function buyRation(e, surf, ship, want, room, P) {
    let sum = 0, left = want;
    if (!(left >= 1)) return 0;
    const r = Colony.trade(e.col, surf, ship, 'food', Math.ceil(left), 'buy', room(), P);
    if (r.qty) { sum += r.sum; left -= r.qty; }
    for (const l of [2, 3]) {
      if (!(left >= 1)) break;
      const v = COL.DOME_MEAL[1].food / COL.DOME_MEAL[l].food, key = 'food' + l;
      const n = Math.min(Math.ceil(left / v), Math.floor(room() / v)); if (!(n >= 1)) break;
      const before = (ship.cargo || {})[key] || 0, r2 = Colony.trade(e.col, surf, ship, key, n, 'buy', room(), P);
      if (!r2.qty) continue;
      sum += r2.sum; left -= r2.qty * v;
      ship.cargo[key] = before; if (!(ship.cargo[key] > 0)) delete ship.cargo[key];   // купленное — в паёк
      ship.cargo.food = (ship.cargo.food || 0) + r2.qty * v;
    }
    return sum;
  }
  // Корабль сел у колонии: запомнить цены, продать, что она берёт, докупить пищу и буры, закупиться на перепродажу.
  function atColony(tbl, t, e, surf, now) {
    const ship = t.ship, P = trPurse(t), key = e.star + ':' + e.planet;
    remember(t, e, surf, now);
    let sold = 0, bought = 0;
    const room = () => Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship));
    for (const k of Object.keys(ship.cargo || {})) {
      // своё жизнеобеспечение и буры не продаём — кроме излишков станции, взятых на продажу (t.extra)
      const xk = ship.id + ':' + k, kc = kitComp(t.station)[k] ? Math.max(0, kitComp(t.station)[k] - ((t.station.comp || {})[k] || 0)) : 0;
      const extra = (k === 'food' || k === 'equip1') ? Math.min((t.extra || {})[xk] || 0, ship.cargo[k]) : ship.cargo[k] - kc;
      if (!(extra >= 1)) continue;
      const r = Colony.trade(e.col, surf, ship, k, Math.floor(extra), 'sell', 0, P);
      if (r.qty && (k === 'food' || k === 'equip1')) { t.extra[xk] -= r.qty; t.stats = t.stats || {}; t.stats.ownSold = (t.stats.ownSold || 0) + r.sum; }
      if (r.qty) sold += r.sum;
      if (r.qty && t.arb && t.arb[k] > 0) {                       // перепродажа: выручка минус цена покупки
        t.stats = t.stats || {}; t.stats.arbProfit = (t.stats.arbProfit || 0) + r.sum - r.qty * t.arb[k];
        t.stats.arbQty = (t.stats.arbQty || 0) + r.qty;
        if (!(ship.cargo[k] >= 1)) delete t.arb[k];
      }
    }
    if (t.station) holdAtColony(t, e, surf, room, P);
    // ПАЁК — СВОЕЙ ВЫРАБОТКОЙ (слово пользователя 2026-12-13): есть ферма на станции — у колонии берём только на дорогу домой
    // (PRODK.LOW суток), полный паёк даёт станция (stationSupply). Покупка на месяц у колоний съедала все деньги торговца:
    // штука пищи 400–1 600 крипты, член экипажа ест 144 в сутки (≈ 100 тыс. за 10 суток у большинства торговцев).
    const crew = Ship.crew(ship) + (ship.pax || 0), ownFarm = t.station && liveB(t.station, 'farm');
    const foodWant = foodLoad(ship, crew * (ownFarm ? PRODK.LOW : t.near ? TR.FOOD_DAYS : TRADER_FOOD_DAYS) * COL.DAY_TICKS) - ((ship.cargo || {}).food || 0);   // без фермы главному — месяц: пища в трюме = дальность прыжков
    const byK = (k, v) => { t.stats = t.stats || {}; const B = t.stats.byKey = t.stats.byKey || {}; B[k] = (B[k] || 0) + Math.round(v); };
    if (foodWant > 0) { const s1 = buyRation(e, surf, ship, foodWant, room, P); if (s1) { bought += s1; byK('food', s1); } }
    const drillWant = TR.DRILLS - ((ship.cargo || {}).equip1 || 0);
    // Буры — не дороже двойной цены рецепта и не больше 30 % свободных денег: в молодом мире буры редки и дороги, и первый
    // прогон показал, что торговцы спускали на них весь кошелёк, а продать накопанное было некому.
    const dq = (t.mem[key].q.find(q => q.key === 'equip1') || {}), dCap = dq.ask > 0 && dq.ask <= 2 * valueOfComp('equip', 1)
      ? Math.floor(Math.max(0, t.crypto - TR.KEEP) * 0.3 / dq.ask) : 0;
    // БУРЫ ДЕЛАЕМ САМИ (слово пользователя 2026-12-13): производство на станции стоит — у колоний буры не покупаем, за ними
    // летим на станцию (решение «за бурами на станцию» в decide); покупка — только пока своего производства нет.
    if (drillWant > 0 && dCap > 0 && !(t.station && liveB(t.station, 'prod'))) { const r = Colony.trade(e.col, surf, ship, 'equip1', Math.min(drillWant, dCap), 'buy', room(), P); if (r.qty) { bought += r.sum; byK('equip1', r.sum); } }
    // ДЛЯ СТАНЦИИ — ТОЛЬКО КОЛОНИСТЫ (слово пользователя 2026-12-13 «убрать закупку для станций»): сырьё на постройки, пищу и
    // батареи станция берёт сама, как колония (заказ производству, ферма, генератор, маршрут клипера). Закупка у колоний
    // съедала деньги торговца: батареи станции — 969 тыс. крипты у 12 торговцев за 10 суток, 9 из 12 разорились.
    // Людей станция сама не делает — колонистов на вахту по-прежнему покупает торговец.
    const N = stationNeed(tbl, t);
    if (N) {
      const spare = () => Math.max(0, t.crypto - TR.KEEP);
      const pq = t.mem[key].pax;
      if (N.pax > 0 && pq && pq.ask > 0) { const r = Colony.sellPax(e.col, surf, ship, Math.min(N.pax, Math.floor(spare() / pq.ask)), P); if (r.qty) { bought += r.sum; byK('колонисты', r.sum); } }
    }
    // НА СЕБЯ: товар, который здесь дешевле, чем его берут в другом запомненном месте.
    const bid = bestBid(t, key), q0 = t.mem[key].q;
    for (const q of q0.slice().sort((a, b) => (bid[b.key] || 0) / b.ask - (bid[a.key] || 0) / a.ask)) {
      if (!(q.sellQty > 0) || !(bid[q.key] > 0) || q.ask > TR.ARB * bid[q.key] || q.key === 'food' || q.key === 'equip1') continue;
      const cash = Math.max(0, t.crypto - TR.KEEP) * TR.ARB_SHARE, n = Math.floor(Math.min(q.sellQty, cash / q.ask, room()));
      if (n > 0) { const r = Colony.trade(e.col, surf, ship, q.key, n, 'buy', room(), P); if (r.qty) { bought += r.sum; (t.arb = t.arb || {})[q.key] = q.ask; byK(q.key, r.sum); } }
    }
    remember(t, e, surf, now);                                     // заявки после сделок
    t.log = { t: now, at: key, sold: Math.round(sold), bought: Math.round(bought) };
    // поля — по одному: статистику раньше заводит станция ({ ownFood, … }), и «+=» к пустому полю давало NaN — в отчётах
    // «sold: null», будто торговли не было вовсе (2026-12-13)
    t.stats = t.stats || {};
    t.stats.sold = (t.stats.sold || 0) + sold; t.stats.bought = (t.stats.bought || 0) + bought; t.stats.visits = (t.stats.visits || 0) + 1;
  }
  // Ценность гекса для торговца: улов съёма × лучшая известная цена покупки (иначе 0,9 базовой ценности сырья).
  // Пока цен не знает (память пуста) — по базовой ценности; знает — только то, что кто-то берёт: копать никому не нужное
  // незачем (первый прогон: трюмы забивались непродаваемым, и торговцы метались по галактике в поисках покупателя).
  function hexWorth(hex, bid, share, blind) {
    const out = Colony.shipOutput(hex, share); let v = 0;
    for (const k in out) v += out[k] * (bid[k] || (blind ? 0.9 * (RESOURCE_VALUE[k] || 0) : 0));
    return v;
  }
  const starKpc = (a, b) => { const g = World.galaxy().stars; return Math.hypot(g[a].x - g[b].x, g[a].y - g[b].y); };
  // Достанет ли торговец до звезды (слово пользователя 2026-12-13): прыжками через звёзды, каждый не длиннее ЖО, между
  // ними посадка и ЖО из трюма — пищи (ЖО + трюм) должно хватить на весь путь с запасом на обратную дорогу домой
  // (половина пути — допущение). Второй корабль торговца (t.near) летает только в свою систему и на один скачок.
  const hopFor = (tbl, t, star) => { const ship = t.ship;
    return Ship.hopPlan(tbl, ship, World.galaxy().stars, ship.star, star, ship.star === star ? 0 : 0.5 * Ship.jumpFood(ship, starKpc(ship.star, star))); };
  const canReach = (tbl, t, star) => { const ship = t.ship, st = Ship.stats(tbl, ship);
    if (star === ship.star || Colony.portalLink(ship.star, star, st.decks || 0)) return true;
    if (Ship.teleportCheck(tbl, ship, starKpc(ship.star, star)).ok) return true;   // накопитель телепорта заряжен на прыжок
    if (t.near) return Ship.jumpFood(ship, starKpc(ship.star, star)) <= Ship.lifeLeft(tbl, ship, st);
    return hopFor(tbl, t, star).ok; };
  function flyTo(tbl, t, to, now, why) {
    const ship = t.ship, st = Ship.stats(tbl, ship), fs = Ship.loaded(st, Ship.cargoK(tbl, ship, st));
    const from = bodyOf(ship.star, ship.planet != null ? ship.planet : 0), dest = bodyOf(to.star, to.planet);
    const sec = from && dest ? Routes.legSec(fs, ship.star, from, to.star, dest) : Infinity;
    if (!isFinite(sec)) { t.job = { kind: 'idle', until: now + TR.IDLE_MS, why: 'не долететь' }; return; }
    // СКАЧОК — ПИЩА ИЗ ЖИЗНЕОБЕСПЕЧЕНИЯ (ТЗ §7.0, 2026-12-13): прыжками через звёзды, на посадках — ЖО из трюма.
    const kpc = to.star !== ship.star && !Colony.portalLink(ship.star, to.star, st.decks || 0) ? starKpc(ship.star, to.star) : 0;
    let hops = kpc > 0 ? [kpc] : [];
    // ТЕЛЕПОРТ (2026-12-13): накопитель заряжен на этот перелёт — прыжок им: пищи не тратит, время — подход к краю своей
    // системы и от края чужой (Routes.legSec через портал — та же дорога «тело → край → тело»).
    if (kpc > 0 && Ship.teleportCheck(tbl, ship, kpc, now).ok) {
      Ship.teleportSpend(tbl, ship, kpc, now);
      const tsec = from && dest ? Routes.tpSec(fs, from, dest) : sec;
      ship.landed = false; ship.mine = null; t.stats = t.stats || {}; t.stats.tp = (t.stats.tp || 0) + 1;
      t.job = { kind: 'fly', to, until: now + Math.max(1, tsec) * 1000, why, tp: true, t0: now, from: { star: ship.star, planet: ship.planet != null ? ship.planet : 0 } };
      return;
    }
    if (kpc > 0 && Ship.jumpFood(ship, kpc) > Ship.lifeLeft(tbl, ship, st)) {
      const H = t.near ? null : hopFor(tbl, t, to.star);
      if (!H || !H.ok) { t.job = { kind: 'idle', until: now + TR.IDLE_MS, why: 'жизнеобеспечения не хватит на скачок' }; (t.noReach = t.noReach || {})[to.star] = now; return; }
      hops = H.hops;
    }
    if (hops.length) Ship.hopEat(tbl, ship, hops);
    const hopSec = Math.max(0, hops.length - 1) * TR.HOP_SEC;   // промежуточные посадки — время
    ship.landed = false; ship.mine = null;
    t.job = { kind: 'fly', to, until: now + Math.max(1, sec + hopSec) * 1000, why, hops: hops.length, t0: now,
      from: { star: ship.star, planet: ship.planet != null ? ship.planet : 0 } };
  }
  // РЕЙС ПЕРЕПРОДАЖИ по памяти цен: товар, который колония A продаёт (sellQty) не дороже TR.ARB лучшей цены покупки колонии B
  // (buyQty). Партия — меньшее из предложения, спроса, места в трюме и доли свободных денег (TR.ARB_SHARE). Выгода — разница
  // цен минус пища на скачки (по цене пищи 1 ур.); рейс берётся, если выгода ≥ TR.ARB_MIN, лучший — по выгоде в час пути
  // (секунды полёта грубо: своя звезда — минута, чужая — по пище скачков в тактах). Пары, где рейс сорвался, сутки не берутся.
  // Занято другими кораблями торговца: их рейсы перепродажи (покупка у колонии этого товара) и цели разведки.
  function claims(t) {
    const out = { buy: {}, go: {} };
    for (const s of slotsOf(t)) {
      if (s.ship === t.ship) continue;
      const P = s.plan, J = s.job;
      if (P) out.buy[P.buy.star + ':' + P.buy.planet + ':' + P.key] = 1;
      if (J && J.kind === 'fly' && /цены/.test(J.why || '')) out.go[J.to.star + ':' + J.to.planet] = 1;
    }
    return out;
  }
  const arbPlan = (tbl, t, now) => arbPlans(tbl, t, now)[0] || null;
  function arbPlans(tbl, t, now) {
    const ship = t.ship, st = Ship.stats(tbl, ship), free = Ship.cargoFree(tbl, ship, st), cash = Math.max(0, t.crypto - TR.KEEP) * TR.ARB_SHARE;
    if (!(free > 0) || !(cash > 0)) return [];
    const C = claims(t), list = [];
    const keys = Object.keys(t.mem).filter(k => { const [s, p] = k.split(':').map(Number); return npcAt(s, p) && canReach(tbl, t, s); });
    const foodV = valueOfComp('food', 1), pos = k => k.split(':').map(Number);
    const legT = (a, b) => a === b ? 0 : Ship.jumpTicks(starKpc(a, b));    // тактов пищи в скачке ~ время пути для экипажа
    for (const A of keys) for (const qa of t.mem[A].q) {
      if (!(qa.sellQty > 0) || qa.key === 'food' || qa.key === 'equip1' || !(qa.ask > 0) || C.buy[A + ':' + qa.key]) continue;
      for (const B of keys) {
        if (B === A || now - ((t.arbBad || {})[A + '>' + B + ':' + qa.key] || -Infinity) < TR.ARB_BAD_MS) continue;
        const qb = t.mem[B].q.find(q => q.key === qa.key);
        if (!qb || !(qb.buyQty > 0) || qa.ask > TR.ARB * qb.bid) continue;
        const n = Math.floor(Math.min(qa.sellQty, qb.buyQty, free / Colony.volOf(qa.key), cash / qa.ask));
        if (!(n > 0)) continue;
        const [sa, pa] = pos(A), [sb, pb] = pos(B), ticks = legT(ship.star, sa) + legT(sa, sb);
        const gain = n * (qb.bid - qa.ask) - ticks * Ship.crew(ship) * COL.FOOD_PER_POP * foodV;
        if (gain < TR.ARB_MIN) continue;
        const hours = ticks / 6 + 1;
        list.push({ sc: gain / hours, hours, key: qa.key, n, gain: Math.round(gain), buy: { star: sa, planet: pa }, sell: { star: sb, planet: pb } });
      }
    }
    return list.sort((a, b) => b.sc - a.sc);
  }
  // Разведка: ближайшая досягаемая колония, чьих цен нет в памяти, — не чаще TR.SCOUT_MS; память полна — самая старая запись
  // старше TR.HUNT_MS (обновить).
  function scoutTarget(tbl, t, now, anyTime) {
    if (!anyTime && now - (t.scoutAt || -Infinity) < TR.SCOUT_MS) return null;
    const C = claims(t), ship = t.ship, gs = World.galaxy().stars, me = gs[ship.star], dist = e => Math.hypot(gs[e.star].x - me.x, gs[e.star].y - me.y);
    if (Object.keys(t.mem).length < TR.MEM) {
      const nu = World.npcList().filter(e => !t.mem[e.star + ':' + e.planet] && !C.go[e.star + ':' + e.planet] && canReach(tbl, t, e.star)).sort((a, b) => dist(a) - dist(b))[0];
      if (nu) return { star: nu.star, planet: nu.planet };
    }
    const old = Object.keys(t.mem).filter(k => !C.go[k] && canReach(tbl, t, +k.split(':')[0])).sort((a, b) => t.mem[a].t - t.mem[b].t)[0];
    if (old && now - t.mem[old].t > TR.HUNT_MS) { const [s, p] = old.split(':').map(Number); if (!(s === ship.star && p === ship.planet)) return { star: s, planet: p }; }
    return null;
  }
  // Решить, что делать: продать (трюм полон / копать нечем), разведать новую колонию (продать некому), копать.
  function decide(tbl, t, surfaceOf, now, depth) {
    const ship = t.ship, st = Ship.stats(tbl, ship), cap = st.capacity || cargoCapacity(shipDesign(ship));
    const used = Ship.cargoUsed(ship), goods = Object.keys(ship.cargo || {}).filter(k => k !== 'food' && k !== 'equip1' && ship.cargo[k] >= 1);
    const drills = (ship.cargo || {}).equip1 || 0, here = ship.star + ':' + ship.planet;
    const duty = t.near ? null : stationDuty(tbl, t, now); if (duty) return duty;
    // СВОЁ СНАБЖЕНИЕ (ступень 1): буров нет или пищи меньше чем на 2 суток — а на станции они есть — на станцию.
    { const S0 = t.station, CC = (S0 && S0.comp) || {};
      if (S0 && !(ship.star === S0.star && ship.planet === S0.planet) && canReach(tbl, t, S0.star)) {
        // буры есть на станции — или станция их делает (живое производство): ждать там, а не стоять «нет буров» у колонии
        if (drills < 1 && ((CC.equip1 || 0) >= 1 || liveB(S0, 'prod'))) return flyTo(tbl, t, { star: S0.star, planet: S0.planet }, now, 'за бурами на станцию');
        if (((ship.cargo || {}).food || 0) < (Ship.crew(ship) + (ship.pax || 0)) * 2 * COL.DAY_TICKS && (CC.food1 || 0) - (S0.pop || 0) * COL.DAY_TICKS * PRODK.LOW >= 1) return flyTo(tbl, t, { star: S0.star, planet: S0.planet }, now, 'за пищей на станцию');
      } }
    // НУЖДЫ СТАНЦИИ ВПЕРЁД ПРОДАЖИ: везу то, чего станции не хватает, — на станцию, как корабль колонии везёт путевой лист
    // домой. Рейс — когда в трюме недостача целиком или четверть трюма её (не гонять корабль за десятком единиц).
    { const S1 = (t.station && !(t.station.fleet || []).some(x => !x.dead)) ? t.station : null;   // есть снабженец — возит он
      if (S1 && !(ship.star === S1.star && ship.planet === S1.planet) && canReach(tbl, t, S1.star)) {
        const N1 = stationNeedRaw(t); let carry = 0, need = 0;
        for (const k in N1) { need += N1[k]; carry += Math.min(N1[k], (ship.cargo || {})[k] || 0); }
        if (carry >= 1 && (carry >= need - 1 || carry >= 0.25 * cap || used >= TR.FULL * cap))
          return flyTo(tbl, t, { star: S1.star, planet: S1.planet }, now, 'везти на станцию');
      } }
    // ЗА ИЗЛИШКОМ НА СТАНЦИЮ: трюм больше чем наполовину свободен, а на станции излишка по известным ценам на рейс
    // (TR.ARB_MIN) — или склад станции почти полон
    { const S2 = t.station;
      if (S2 && !(ship.star === S2.star && ship.planet === S2.planet) && used < 0.5 * cap && canReach(tbl, t, S2.star) && !(now < (t.surCool || 0))) {
        const sur = stationSurplus(S2), bidS = bestBid(t, null); let v = 0;
        for (const k in sur) v += sur[k] * (bidS[k] || 0);
        if (v >= TR.ARB_MIN || Colony.roomLeft(S2) < 0.2 * Colony.capacity(S2) && Object.keys(sur).length) { t.surCool = now + TR.DUTY_MS; return flyTo(tbl, t, { star: S2.star, planet: S2.planet }, now, 'забрать излишки со станции'); }
      } }
    const wantSell = used >= TR.FULL * cap || drills < 1 || t.sellNow;
    t.sellNow = false;
    if (wantSell || !goods.length && drills < 1) {
      // лучшая известная колония: выручка ÷ (секунды пути + минута)
      let best = null;
      for (const k in t.mem) {
        const [s2, p2] = k.split(':').map(Number); if (!npcAt(s2, p2)) { delete t.mem[k]; continue; }
        if (!canReach(tbl, t, s2)) continue;   // жизнеобеспечения на скачок не хватит
        let v = 0; for (const q of t.mem[k].q) if (q.buyQty > 0 && ship.cargo[q.key] >= 1 && q.key !== 'food' && q.key !== 'equip1') v += Math.min(q.buyQty, ship.cargo[q.key]) * q.bid;
        // за бурами — только если их здесь купят: при живом производстве станции буры у колоний не покупаем (atColony), и
        // корабль «летел продавать» в ту же колонию, где стоит, раз в такт — 6 103 посадки за 10 суток (2026-12-13)
        if (drills < 1 && !(t.station && liveB(t.station, 'prod')) && t.mem[k].q.some(q => q.key === 'equip1' && q.sellQty > 0)) v += 1;
        if (!(v > 0)) continue;
        const sc = v / (60 + (s2 === ship.star ? 1 : 600));       // своя звезда — секунды, чужая — минуты (грубо, до legSec)
        if (!best || sc > best.sc) best = { sc, to: { star: s2, planet: p2 } };
      }
      if (best && best.to.star + ':' + best.to.planet !== here) return flyTo(tbl, t, best.to, now, 'продать');
      // продать некому из известных — ближайшая колония NPC, которой нет в памяти, но только пока память не полна:
      // иначе торговец бесконечно облетает галактику (первый прогон — 300 посадок за 3 суток)
      const gs = World.galaxy().stars, me = gs[ship.star];
      // Без буров копать нечем — тогда ищем продавца буров и сверх памяти (старое забудется в remember).
      // Обход за бурами — не чаще одного круга по всем колониям за TR.HUNT_MS (иначе 755 посадок за 6 суток в молодом мире,
      // где буров не продаёт никто): посещённые в этом круге помнит t.hunt.
      const hunt = t.hunt && now - t.hunt.t < TR.HUNT_MS ? t.hunt : (t.hunt = { t: now, seen: {} });
      hunt.seen[here] = 1;
      const fresh = Object.keys(t.mem).length >= TR.MEM && drills >= 1 ? null : World.npcList()
        .filter(e => !t.mem[e.star + ':' + e.planet] && !hunt.seen[e.star + ':' + e.planet] && e.star + ':' + e.planet !== here && canReach(tbl, t, e.star))
        .sort((a, b) => Math.hypot(gs[a.star].x - me.x, gs[a.star].y - me.y) - Math.hypot(gs[b.star].x - me.x, gs[b.star].y - me.y))[0];
      if (fresh) return flyTo(tbl, t, { star: fresh.star, planet: fresh.planet }, now, 'разведать цены');
      if (best && best.to.star + ':' + best.to.planet !== here) return flyTo(tbl, t, best.to, now, 'продать');
      // НА СВОЮ СТАНЦИЮ (этап C): то, что колониям не продать, свозим на склад станции, пока там есть место.
      const S = t.station;
      if (S && goods.length && Colony.roomLeft(S) >= 0.2 * Colony.capacity(S)) {   // почти полный склад — не назад (излишек оттуда и везём)
        if (!(ship.star === S.star && ship.planet === S.planet)) return flyTo(tbl, t, { star: S.star, planet: S.planet }, now, 'на станцию');
      }
      // НИКОМУ НЕ НУЖНОЕ — ЗА БОРТ (освободить трюм под то, что берут): товар без известной цены покупки
      const bidK = bestBid(t, null); let dumped = 0;
      for (const k of goods) if (!(bidK[k] > 0)) { dumped += ship.cargo[k]; delete ship.cargo[k]; }
      if (dumped) { t.stats = t.stats || {}; t.stats.dumped = (t.stats.dumped || 0) + dumped; }
      if (drills < 1) { t.job = { kind: 'idle', until: now + TR.IDLE_MS, why: 'нет буров' }; return; }
    }
    // ПЕРЕПРОДАЖА МЕЖДУ КОЛОНИЯМИ (слово пользователя 2026-12-13: «торговцы возят между колониями»; разница цен — законный
    // заработок, ТЗ §8.38). Везу товар рейса — к покупателю; иначе — лучший известный рейс «купить у A, продать B»; иначе —
    // узнать цены ещё одной досягаемой колонии. Любой корабль торговца — в пределах своей досягаемости (второй — близко).
    {
      const P = t.plan;
      if (P) {
        const carry = (ship.cargo || {})[P.key] >= 1;
        if (carry && npcAt(P.sell.star, P.sell.planet) && canReach(tbl, t, P.sell.star)) {
          if (!(ship.star === P.sell.star && ship.planet === P.sell.planet)) return flyTo(tbl, t, P.sell, now, 'везти на продажу');
        } else if (!carry && npcAt(P.buy.star, P.buy.planet) && !(ship.star === P.buy.star && ship.planet === P.buy.planet) && canReach(tbl, t, P.buy.star))
          return flyTo(tbl, t, P.buy, now, 'купить на перепродажу');
        else if (!carry && !P.tried && ship.star === P.buy.star && ship.planet === P.buy.planet && (depth || 0) < 3) {
          // уже у продавца (назначил диспетчер) — сделка сейчас, как при посадке, и решить заново
          const e = marketAt(ship.star, ship.planet), sf = e && surfaceOf(e.star, e.planet);
          if (e && sf) { P.tried = 1; ship.landed = true; atColony(tbl, t, e, sf, now); return decide(tbl, t, surfaceOf, now, (depth || 0) + 1); }
        }
        // купить не вышло (цены сменились), продано или цель пропала — рейс окончен; пару не повторять сутки
        (t.arbBad = t.arbBad || {})[P.buy.star + ':' + P.buy.planet + '>' + P.sell.star + ':' + P.sell.planet + ':' + P.key] = now;
        t.plan = null;
      }
      const best2 = arbPlan(tbl, t, now);
      if (best2) { t.plan = best2; t.stats = t.stats || {}; t.stats.arbRuns = (t.stats.arbRuns || 0) + 1;
        if (!(ship.star === best2.buy.star && ship.planet === best2.buy.planet)) return flyTo(tbl, t, best2.buy, now, 'купить на перепродажу');
        // уже здесь — сделка сейчас (как при посадке), дальше — решить заново (глубина ограничена: сорванная пара метится)
        const e = marketAt(ship.star, ship.planet), sf = e && surfaceOf(e.star, e.planet);
        if (e && sf && (depth || 0) < 3) { ship.landed = true; atColony(tbl, t, e, sf, now); return decide(tbl, t, surfaceOf, now, (depth || 0) + 1); }
      }
      const sc = scoutTarget(tbl, t, now);
      if (sc) { t.scoutAt = now; return flyTo(tbl, t, sc, now, 'разведать цены'); }
    }
    // КОПАТЬ: лучшая ничья планета своей звезды по цене улова.
    const bid = bestBid(t, null), share = Ship.mineShare(ship);
    // сырьё, которое копит станция (стройка цели, буры, батареи, пища), ценится не ниже 1,5 базовой ценности — копаем его первым
    // нужды станции (Colony.needs) — первыми: цена не ниже 3 базовых ценностей (выше любой продажи по базовой цене)
    for (const [k] of Object.entries(stationNeedRaw(t))) bid[k] = Math.max(bid[k] || 0, 3 * (RESOURCE_VALUE[k] || 0));
    // Цен не знает — или есть станция с местом (этап C: туда свозится то, что пока некому продать) — копает всё по базовой
    // ценности; иначе только то, что кто-то берёт.
    // Станция с ЛЮБЫМ местом — копаем вслепую (было «места на весь трюм»: у Клипера трюм больше склада станции 6 000,
    // и в общем мире 8 торговцев из 12 простояли 19 суток «копать негде», зная одну колонию без спроса).
    const blind = !Object.keys(t.mem).length || !!(t.station && Colony.roomLeft(t.station) >= 1);
    let best = null;
    for (const p of sysOf(ship.star).bodies) {
      if (!PLANET_TYPES[p.type].landable) continue;
      if (Colony.foreign(trOwner(t), ship.star, p.index)) continue;
      const surf = surfaceOf(ship.star, p.index); if (!surf) continue;
      for (const h of surf.hexes) {
        if (Colony.hexBuilt(ship.star, p.index, h)) continue;
        const v = hexWorth(h, bid, share, blind); if (v > 0 && (!best || v > best.v)) best = { v, p, h };
      }
    }
    if (!best) {
      // КОПАТЬ НЕГДЕ У ЭТОЙ ЗВЕЗДЫ (нет того, что берут) — к звезде запомненного покупателя, где ещё не искали за сутки
      const no = t.noMine = t.noMine || {}; no[ship.star] = now;
      const go = Object.keys(t.mem).map(k => k.split(':').map(Number)).find(([s2]) => !(now - (no[s2] || -Infinity) < TR.NOMINE_MS) && canReach(tbl, t, s2));
      if (go) return flyTo(tbl, t, { star: go[0], planet: go[1] }, now, 'искать добычу');
      // Копать нечего — узнать цены у колонии, где ещё не был (память не полна), иначе обновить самую старую запись:
      // спрос колоний меняется, а память обновляется только посадкой (прежде торговец стоял на месте до конца прогона).
      const gs2 = World.galaxy().stars, me2 = gs2[ship.star], dist = e => Math.hypot(gs2[e.star].x - me2.x, gs2[e.star].y - me2.y);
      const nu = Object.keys(t.mem).length < TR.MEM ? World.npcList().filter(e => !t.mem[e.star + ':' + e.planet] && canReach(tbl, t, e.star)).sort((a, b) => dist(a) - dist(b))[0] : null;
      if (nu) return flyTo(tbl, t, { star: nu.star, planet: nu.planet }, now, 'разведать цены');
      const old = Object.keys(t.mem).filter(k => canReach(tbl, t, +k.split(':')[0])).sort((a, b) => t.mem[a].t - t.mem[b].t)[0];
      if (old && now - t.mem[old].t > TR.HUNT_MS) { const [s3, p3] = old.split(':').map(Number); return flyTo(tbl, t, { star: s3, planet: p3 }, now, 'обновить цены'); }
      t.job = { kind: 'idle', until: now + TR.IDLE_MS, why: 'копать негде' }; return;
    }
    if (ship.planet === best.p.index && ship.landed) { ship.mine = { q: best.h.q, r: best.h.r, since: now }; t.job = { kind: 'mine' }; return; }
    flyTo(tbl, t, { star: ship.star, planet: best.p.index, hex: { q: best.h.q, r: best.h.r } }, now, 'копать');
  }
  // Шаг торговца до «сейчас»: события по порядку — прилёт, торговля или посадка на добычу, добыча тактами.
  // ДВА КОРАБЛЯ ТОРГОВЦА (слово пользователя 2026-12-13): «торговцам нужен корабль помощнее стартового — баржа, а Клипер
  // Дальний вторым кораблём для близких полётов». Главный (t.ship, TRADER_DESIGN) — дальние рейсы, станция, колонии;
  // второй (t.ship2, TRADER_DESIGN2) — то же поведение, но только своя система и один скачок, без забот станции (t.near).
  // Работа второго хранится в t.job2; на время его шага t.ship/t.job подменяются — правило решения одно.
  function traderStep(tbl, t, surfaceOf, now) {
    if (!t.ship2 && !t.station && !t.supplyMoved && typeof TRADER_DESIGN2 === 'string') t.ship2 = traderShip(now, t.id + 1000000, TRADER_DESIGN2, t.ship.star, t.ship.planet != null ? t.ship.planet : 0);
    if (t.ship2 && t.ship2.cargo && t.ship2.cargo.food > foodLoad(t.ship2, Infinity) + 1) t.ship2.cargo.food = foodLoad(t.ship2, Infinity);   // сохранения до правки
    if (t.station && !t.station.camp) stationStart(tbl, t, surfaceOf, now);
    // СТАНЦИЯ ЖИВЁТ СВОИМИ ТАКТАМИ, КАЖДЫЙ ШАГ (как колония NPC в beat): прежде её двигал шаг главного корабля — в SOS или с
    // ошибкой он выходил раньше, и станция догоняла сотни тактов разом (434 такта за один пульс): заказ производства и ферма
    // стояли на одном решении трое суток, вахта гибла от голода при полных трюмах (2026-12-13).
    // СТАНЦИЯ = КОЛОНИЯ NPC (слово пользователя 2026-12-13: «у нас же есть уже работающая система колоний — почему ты не
    // применяешь её для станций?»): такт тот же, что у колоний NPC (tick: флот и авторейсы, стройка, экономика), корабль
    // снабжения станции — «Клипер» в её флоте (S.fleet), маршрут ему даёт тот же путевой лист колонии (Routes: lineJob по
    // S.lineNeed). Своё у станции — только что просить (stationAsk), лестница модулей (stationLadder) и заказ батарей без
    // генератора (stationOrder).
    if (t.station) {
      const S0 = stationPurse(t), sf0 = surfaceOf(S0.star, S0.planet);
      stationFleet(t, S0);
      if (sf0) { S0.auto = true; stationFarm(t, S0); stationAsk(t, S0); stationLadder(S0, sf0); S0.order = stationOrder(t, S0, sf0);
        catchUp(tbl, S0, sf0, now, () => World.galaxy(), surfaceOf); }
    }
    const S = slotsOf(t);
    for (const s of S) withSlot(t, s, () => shipStep(tbl, t, surfaceOf, now, s.main));
    if (now - (t.dispAt || -Infinity) >= TR.SCOUT_MS) { t.dispAt = now; marketView(tbl, t, now, surfaceOf); dispatch(tbl, t, surfaceOf, now); }
  }
  // КОРАБЛИ ТОРГОВЦА — СЛОТЫ: главный (t.ship/t.job/t.plan) и второй (t.ship2/t.job2/t.plan2, near). На время шага слота его
  // поля подставляются в t.ship/t.job/t.plan — правило решения одно на все корабли. Новый корабль = ещё один слот здесь.
  function slotsOf(t) {
    const out = [];
    if (t.ship && !t.ship.dead) out.push({ main: true, ship: t.ship, job: t.job, plan: t.plan });
    if (t.ship2 && !t.ship2.dead) out.push({ main: false, ship: t.ship2, job: t.job2, plan: t.plan2 });
    return out;
  }
  function withSlot(t, s, fn) {
    if (s.main) return fn();
    // слоты меняются местами целиком: внутри шага второй — «главный», главный — «второй» (claims видит оба верно)
    const swap = () => { const a = [t.ship, t.job, t.plan]; t.ship = t.ship2; t.job = t.job2; t.plan = t.plan2; [t.ship2, t.job2, t.plan2] = a; };
    swap(); t.near = true;
    try { return fn(); } finally { swap(); t.near = false; }
  }
  // Сколько корабль сейчас добывает в час (крипта по известным ценам; вслепую — по базовой ценности): с этим сравнивается
  // рейс перепродажи или разведка — «продолжать делать то же, что и раньше».
  function mineRate(tbl, t, surfaceOf) {
    const ship = t.ship; if (!(t.job && t.job.kind === 'mine') || !ship.mine) return 0;
    const surf = surfaceOf(ship.star, ship.planet), h = surf && surf.hexes.find(x => x.q === ship.mine.q && x.r === ship.mine.r);
    const blind = !Object.keys(t.mem).length || !!(t.station && Colony.roomLeft(t.station) >= 1);
    return h ? hexWorth(h, bestBid(t, null), Ship.mineShare(ship), blind) * 6 : 0;
  }
  // ДИСПЕТЧЕР ТОРГОВЦА (слово пользователя 2026-12-13: «кораблей может быть несколько у торговца, так что он сразу
  // определяет, кому куда лучше подлететь, что купить и продать, или продолжать делать то же, что и раньше»). Раз в час:
  // каждому свободному кораблю (копает или стоит; не в полёте, не с рейсом, не SOS) — лучшие рейсы перепродажи и разведка;
  // назначения по убыванию выгоды в час, один рейс (колония-продавец + товар) и одна цель разведки — одному кораблю; корабль
  // меняет дело, только если новое выгоднее нынешнего в TR.SWITCH раз. Разведка оценивается как рейс на TR.ARB_MIN в час.
  function dispatch(tbl, t, surfaceOf, now) {
    const cand = [], cur = new Map();
    for (const s of slotsOf(t)) {
      const j = s.job || {};
      if (j.kind === 'fly' || s.plan || Ship.sosOf(s.ship)) continue;
      if (j.kind === 'idle' && j.until > now && /станц/.test(j.why || '')) continue;
      withSlot(t, s, () => {
        cur.set(s, mineRate(tbl, t, surfaceOf));
        for (const P of arbPlans(tbl, t, now).slice(0, 3)) cand.push({ s, P, sc: P.sc });
        const sc = scoutTarget(tbl, t, now, true); if (sc) cand.push({ s, go: sc, sc: TR.ARB_MIN });
      });
    }
    cand.sort((a, b) => b.sc - a.sc);
    const done = new Set(), took = {};
    for (const c of cand) {
      if (done.has(c.s) || !(c.sc > TR.SWITCH * (cur.get(c.s) || 0))) continue;
      const key = c.P ? 'b' + c.P.buy.star + ':' + c.P.buy.planet + ':' + c.P.key : 'g' + c.go.star + ':' + c.go.planet;
      if (took[key]) continue;
      took[key] = 1; done.add(c.s);
      withSlot(t, c.s, () => {
        const ship = t.ship; ship.mine = null; t.job = { kind: 'idle', until: 0 };
        t.stats = t.stats || {}; t.stats.disp = (t.stats.disp || 0) + 1;
        if (c.go) { t.scoutAt = now; return flyTo(tbl, t, c.go, now, 'разведать цены'); }
        t.plan = c.P; t.stats.arbRuns = (t.stats.arbRuns || 0) + 1;
        if (!(ship.star === c.P.buy.star && ship.planet === c.P.buy.planet)) return flyTo(tbl, t, c.P.buy, now, 'купить на перепродажу');
        decide(tbl, t, surfaceOf, now);   // уже у продавца: решение доведёт сделку (ветка «уже здесь»)
      });
    }
  }
  function shipStep(tbl, t, surfaceOf, now, withStation) {
    const ship = t.ship; if (ship.dead) return;
    // SOS (ЖО кончилось): не летит. Стоит у колонии, которая продаёт пищу, — купить на 3 суток; ЖО пополнится из трюма в
    // Ship.advance (посадка). Иначе ждёт помощи.
    if (Ship.sosOf(ship) && !(t.job && t.job.kind === 'fly')) {
      if (ship.planet != null) ship.landed = true;   // не в полёте — корабль торговца стоит на теле
      const e = ship.landed ? marketAt(ship.star, ship.planet) : null, sf = e && surfaceOf(e.star, e.planet);
      if (e && sf && !((ship.cargo || {}).food >= 1)) buyRation(e, sf, ship, Ship.crew(ship) * 3 * COL.DAY_TICKS, () => Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship)), trPurse(t));
      Ship.advance(tbl, ship, null, now);
      if (Ship.sosOf(ship)) { t.job = { kind: 'idle', until: now + TR.IDLE_MS, why: 'SOS: нет пищи' }; return; }
    }
    for (let guard = 0; guard < 20; guard++) {
      const j = t.job || { kind: 'idle', until: 0 };
      if (j.kind === 'fly') {
        if (j.until > now) { Ship.advance(tbl, ship, null, now); return; }
        Ship.advance(tbl, ship, null, j.until);
        ship.star = j.to.star; ship.planet = j.to.planet; ship.landed = true;
        const e = marketAt(j.to.star, j.to.planet);
        const S = t.station && t.station.star === j.to.star && t.station.planet === j.to.planet ? stationPurse(t) : null;
        if (e) { const surf = surfaceOf(e.star, e.planet); if (surf) atColony(tbl, t, e, surf, j.until); }
        else if (S) {                                              // своя станция: выгрузить всё сырьё и купленное под неё
          let put = 0;
          // Выгружать то, что станции нужно или кто-то берёт; прочее остаётся в трюме и уйдёт за борт (склад не забивать:
          // в игре станции стояли полные осмирида и родия, и стройка вставала — 2026-12-13).
          const want0 = Object.assign(stationWantRaw(t, true), stationNeedRaw(t)), bid0 = bestBid(t, null), keepR = holdRaw(t);
          for (const k of Object.keys(ship.cargo || {})) {
            if (k === 'food' || k === 'equip1') continue;
            const hc = HOLD_MATS.some(m => k === m + '1') && (S.pendingKit || []).some(x => x.kind === 'hold');   // компоненты трюма — станции
            if (!hc && !(want0[k] > 0) && !(bid0[k] > 0) && Object.keys(t.mem).length) continue;
            const q = Math.max(0, (ship.cargo[k] || 0) - (keepR[k] || 0));   // сырьё на заказ трюма остаётся в трюме корабля
            if (q > 0) put += Ship.unloadOne(ship, S, k, q).got || 0;
          }
          stationTidy(t, S);
          // СНАБЖЕНИЕ КОРАБЛЯ СО СТАНЦИИ (ступень 1): пища до полного запаса, буры до TR.DRILLS — из своих запасов, даром;
          // сверх брони станции — пища и буры на продажу колониям.
          stationSupply(tbl, t, S, ship, t.near, bid0);
          atStation(tbl, t, S, surfaceOf(S.star, S.planet), j.until);
          t.stats = t.stats || {}; t.stats.toStation = (t.stats.toStation || 0) + put;
          // СО СКЛАДА СТАНЦИИ — ТО, ЧТО КТО-ТО БЕРЁТ: станция — запас товара торговца; известная цена покупки есть — везём продавать
          const bid = bestBid(t, null), free = () => Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship));
          let took = 0;
          // ИЗЛИШЕК — на продажу (stationSurplus): с известной ценой покупки — первым; склад станции заполнен больше чем на
          // 80 % — и без неё (продать, разведав цены), иначе подвоз снабженца выбрасывается «склад полон»
          const sur = stationSurplus(S), tight = Colony.roomLeft(S) < 0.2 * Colony.capacity(S);
          for (const k of Object.keys(sur).sort((a, b) => (bid[b] || 0) - (bid[a] || 0) || (RESOURCE_VALUE[b] || 0) - (RESOURCE_VALUE[a] || 0))) {
            if (!(bid[k] > 0) && !tight) continue;
            const n = Math.floor(Math.min(sur[k], free() / Math.max(1e-9, Colony.volOf(k))));
            if (n > 0) { S.stock[k] -= n; Colony.add(ship.cargo, k, n); took += n; t.stats.surplus = (t.stats.surplus || 0) + n; }
          }
          for (const k of Object.keys(S.comp || {})) {             // готовые компоненты производства — продавать (кроме припасов вахты)
            const kk = kitComp(S)[k] || 0;
            if (/^(food|energy)\d$/.test(k) || !(bid[k] > 0) || !(S.comp[k] - kk >= 1)) continue;
            const n = Math.floor(Math.min(S.comp[k] - kk, free() / Colony.volOf(k)));
            if (n > 0) { S.comp[k] -= n; Colony.add(ship.cargo, k, n); took += n; t.stats.made = (t.stats.made || 0) + n; }
          }
          if (took) t.sellNow = true;
        }
        else if (j.to.hex) ship.mine = { q: j.to.hex.q, r: j.to.hex.r, since: j.until };
        Ship.rechargeFromHold(tbl, ship);   // любая посадка — ЖО из трюма (слово пользователя 2026-12-13)
        t.job = j.to.hex && !e ? { kind: 'mine' } : { kind: 'idle', until: 0 };
        continue;
      }
      if (j.kind === 'mine') {
        // копать нечем (Ship.advance снял гекс: буры кончились) — решить заново; иначе корабль «копал» пустоту сутками
        if (!ship.mine) { t.job = { kind: 'idle', until: 0 }; continue; }
        const surf = surfaceOf(ship.star, ship.planet), before = Ship.cargoUsed(ship);
        const r = Ship.advance(tbl, ship, surf, now);
        t.stats = t.stats || {}; t.stats.mined = (t.stats.mined || 0) + Math.max(0, Ship.cargoUsed(ship) - before);
        const st = Ship.stats(tbl, ship);
        if (r.stop && r.stop !== 'гекс занят' || Ship.cargoUsed(ship) >= TR.FULL * st.capacity) { t.job = { kind: 'idle', until: 0 }; ship.mine = null; continue; }
        return;   // бросить добычу ради рейса или разведки решает диспетчер торговца (dispatch) раз в час
      }
      if (j.until > now) { Ship.advance(tbl, ship, null, now); return; }
      decide(tbl, t, surfaceOf, Math.max(j.until || 0, ship.at || now));
      if (t.job.kind === 'idle' && t.job.until > now) return;
    }
  }
  // ВСЕ КОРАБЛИ NPC ДЛЯ КАРТ (2026-12-13): флоты колоний (где они — Routes.where) и оба корабля каждого торговца (где — его
  // работа: летит — откуда, куда, доля пути по времени; иначе — звезда и тело). Только читает.
  function shipsView(now) {
    const out = [], gs = World.galaxy().stars;
    const pos = (ship, job) => {
      if (job && job.kind === 'fly' && job.from && job.t0 != null && job.until > now)
        return { fly: true, from: job.from, to: { star: job.to.star, planet: job.to.planet }, k: Math.max(0, Math.min(1, (now - job.t0) / Math.max(1, job.until - job.t0))) };
      return { star: ship.star, planet: ship.planet, landed: !!ship.landed };
    };
    for (const e of World.npcList()) {
      const home = gs[e.star] ? gs[e.star].name : '?';
      for (const sh of (e.col && e.col.fleet) || []) if (!sh.dead)
        out.push({ ship: sh, kind: 'npc', owner: 'колония ' + home, at: typeof Routes !== 'undefined' && Routes.where ? Routes.where(sh, now) : pos(sh) });
    }
    // свои корабли игрока (кроме активного — его рисует экран отдельно): опознаны всегда
    if (typeof World.fleet === 'function') { const act = World.activeId(); for (const sh of World.fleet()) if (!sh.dead && sh.id !== act)
      out.push({ ship: sh, kind: 'own', owner: 'мой корабль', at: typeof Routes !== 'undefined' && Routes.where ? Routes.where(sh, now) : pos(sh) }); }
    if (typeof World.traderList === 'function') for (const t of World.traderList()) {
      const nm = 'торговец #' + (t.id - TRADER_ID);
      if (t.ship && !t.ship.dead) out.push({ ship: t.ship, kind: 'trader', owner: nm, job: t.job, at: pos(t.ship, t.job) });
      if (t.ship2 && !t.ship2.dead) out.push({ ship: t.ship2, kind: 'trader', owner: nm, job: t.job2, at: pos(t.ship2, t.job2) });
      for (const sh of (t.station && t.station.fleet) || []) if (!sh.dead)
        out.push({ ship: sh, kind: 'trader', owner: nm + ', снабжение станции', at: typeof Routes !== 'undefined' && Routes.where ? Routes.where(sh, now) : pos(sh) });
    }
    return out;
  }
  function traderBeat(tbl, surfaceOf, now, deadline) {
    if (typeof Routes === 'undefined' || typeof World.traderList !== 'function') return;
    for (const t of World.traderList()) {
      if (deadline && Date.now() > deadline) break;
      try { traderStep(tbl, t, surfaceOf, now); } catch (err) { t.err = String(err && err.stack || err).slice(0, 300); t.job = { kind: 'idle', until: now + TR.IDLE_MS }; }
    }
  }

  // Шаг жизни: догнать все колонии до «сейчас», похоронить погибшие, доселить мир до двенадцати.
  //   budgetMs — сколько пульс может потратить (в браузере ~60 мс из пяти секунд; без него — до конца).
  function beat(tbl, surfaceOf, now, budgetMs) {
    if (typeof Colony === 'undefined' || typeof World.npcList !== 'function') return null;
    let died = 0;
    const deadline = budgetMs ? Date.now() + budgetMs : 0;
    // По кругу с разных колоний: иначе при нехватке бюджета догоняли бы всегда первые в списке.
    const list = World.npcList(), off = (rot = (rot + 1) % Math.max(1, list.length));
    for (const e of list.slice(off).concat(list.slice(0, off))) {
      const surf = surfaceOf(e.star, e.planet);
      if (!surf) continue;
      if (deadline && Date.now() > deadline) break;
      catchUp(tbl, e.col, surf, now, () => World.galaxy(), surfaceOf, deadline);
      if (dead(e.col)) { World.dropNpc(e.star, e.planet); died++; }
    }
    const born = refill(now, surfaceOf);
    traderFill(now);
    traderBeat(tbl, surfaceOf, now, deadline);
    if (died || born) World.save();
    return { died, born, alive: World.npcList().length };
  }

  return { beat, refill, born, dead, spotAt, pickSpot, tick, catchUp, pilot, traderFill, traderBeat, traderStep, shipsView, TRADER_CRYPTO, TR };
})();
