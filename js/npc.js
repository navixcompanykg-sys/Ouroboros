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
    return { star: starId, planet: i, gstar: st, p: sysBody(systemOf(st), i) };
  }

  // Случайная свободная звезда. Перебор, а не полный список: обитаемых планет в галактике тысячи,
  // строить их все — минуты. Занято = там уже есть колония игрока или NPC, либо это стартовая
  // звезда игрока.
  function pickSpot(taken, tries) {
    const stars = (World.galaxy().real || World.galaxy().stars).filter(World.startZone);   // только окраина — правило одно с игроком
    const busy = new Set(taken);
    if (!World.isTrader()) busy.add(World.startStarId());   // торговцу стартовая звезда отдана первой колонии NPC (refill)
    for (let n = 0; n < (tries || 400); n++) {
      const id = stars[Math.floor(Math.random() * stars.length)].id;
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
    col.born = col.t;                    // такт рождения — от него правило гибели «GRACE_DAYS без зданий» (dead)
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
  // ДАТА РОЖДЕНИЯ (слово пользователя 2026-12-19: «у колоний NPC не записывается дата основания — правь для любого числа дней с момента
  // рождения или при загрузке сохранения»): col.born — такт рождения; его ставит born(), а у колонии без даты (старое сохранение,
  // колония прогона) — первая же проверка здесь: отсчёт GRACE_DAYS идёт с загрузки. Раньше col.born не писал никто, и правило
  // «за GRACE_DAYS ни одного здания» не срабатывало никогда.
  const dead = col => {
    if (!col) return true;
    if (col.born == null) col.born = col.t || 0;
    return (col.pop <= 0 && !(col.ship && col.ship.pax > 0)) ||
      (Colony.live(col).length === 0 && (col.t - col.born) >= GRACE_DAYS * COL.DAY_TICKS);
  };

  // ---------- ЦВЕТ КОЛОНИИ (слово пользователя 2026-12-18: «дай 12 колониям 12 цветов») ----------
  // Цвет — по номеру места col.npcSlot (0…11), а не по звезде: погибшая колония отдаёт место, новая берёт первое свободное.
  // Старым сохранениям номер раздаётся при первом обращении. Только показ — на экономику не влияет.
  const NPC_COLORS = ZODIAC.map(z => z.color);   // цвет места = цвет его знака по стихии (ZODIAC, data.js)
  function slotOf(col) {
    if (!col || col.pirate) return null;                                                // пиратская станция — ничья
    if (col.npcSlot == null) {
      const used = new Set(World.npcList().map(e => e.col && e.col.npcSlot).filter(x => x != null));
      let s = 0; while (used.has(s) && s < NPC_COLORS.length - 1) s++;
      col.npcSlot = s;
    }
    return col.npcSlot;
  }
  const colorOf = col => { const s = slotOf(col); return s == null ? null : NPC_COLORS[s % NPC_COLORS.length]; };
  // ЗНАК ЗОДИАКА КОЛОНИИ (фракция, ZODIAC в data.js) — по тому же месту, что и цвет
  const signOf = col => { const s = slotOf(col); return s == null ? null : ZODIAC[s % ZODIAC.length]; };
  // ЗНАК ЛЮБОГО ХОЗЯЙСТВА: колония NPC — свой; её вахта или станция — знак дома (npcHome); станция торговца — знак колонии его системы;
  // колония игрока — знак фракции игрока (World.faction), не выбран — нет
  function signFor(col) {
    if (!col) return null;
    if (col.npcSlot != null || (col.npc && !col.station && col.npcHome == null && col.trader == null)) return signOf(col);
    if (col.npcHome != null) { const h = homeCol(col.npcHome); return h ? signOf(h) : null; }
    if (col.trader != null) { const t = World.traderList().find(x => x.id === col.trader); const h = t && homeCol(t.colStar); return h ? signOf(h) : null; }
    const f = World.faction ? World.faction() : null; return f != null ? ZODIAC[f] : null;
  }
  // Колония NPC по звезде её дома (вахты и станции помнят дом в col.npcHome / владельце 'npc:<звезда>').
  const homeCol = star => { const e = World.npcList().find(x => x.star === star && !(x.col && x.col.childNo)) || World.npcList().find(x => x.star === star); return e ? e.col : null; };
  // Хозяйства колоний NPC у звезды: [{ planet, col — то, что стоит на теле, home — колония-хозяин, color, pop, sub }].
  // Колония — всегда (и пока колонисты ещё на корабле), вахта или станция — когда на ней есть живые постройки.
  function ownedAt(star) {
    const out = [];
    for (const e of World.npcList()) {
      const color = colorOf(e.col);
      if (e.star === star) out.push({ planet: e.planet, col: e.col, home: e.col, color, pop: e.col.pop || 0 });
      for (const k in (e.col && e.col.npcSubs) || {}) {
        const [st, pl] = k.split(':').map(Number), sub = e.col.npcSubs[k];
        if (st === star && Colony.live(sub).length) out.push({ planet: pl, col: sub, home: e.col, color, pop: sub.pop || 0, sub: true });
      }
    }
    for (const t of (typeof World.traderList === 'function' ? World.traderList() : [])) for (const k in (t.station && t.station.npcSubs) || {}) {   // вахты станции торговца
      const [st, pl] = k.split(':').map(Number), sub = t.station.npcSubs[k];
      if (st === star && Colony.live(sub).length) out.push({ planet: pl, col: sub, home: t.station, color: colorOf(homeCol(t.colStar)), pop: sub.pop || 0, sub: true });
    }
    return out;
  }
  // ЧЕМ ЗАНЯТ КОРАБЛЬ (слово пользователя 2026-12-19: «на кораблях, которые видимы, не написано при наведении, чем они заняты
  // сейчас»): v — запись shipsView. Маршрут или путевой лист — Routes.status (корабли колоний и снабженцы станций), иначе — работа
  // торговца (job: летит / копает / стоит и почему), SOS и трос — первыми. Только текст, решений здесь нет.
  const placeCache = {};
  function placeName(star, planet) {
    const k = star + ':' + planet; if (placeCache[k]) return placeCache[k];
    const st = World.galaxy().stars[star]; if (!st) return '?';
    let b = null; if (planet != null) { try { b = sysBody(systemOf(st), planet); } catch (e) { b = null; } }
    return (placeCache[k] = b ? b.name : 'звезда ' + st.name);
  }
  function doing(v, now) {
    const sh = v.ship, j = v.job;
    const left = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 90 ? s + ' с' : s < 5400 ? Math.round(s / 60) + ' мин' : (s / 3600).toFixed(1).replace('.', ',') + ' ч'; };
    if (Ship.sosOf && Ship.sosOf(sh)) return 'SOS — жизнеобеспечение кончилось, ждёт помощи';
    if (sh.towedBy) return 'на тросе у спасателя';
    const rs = sh.route && typeof Routes !== 'undefined' && Routes.status ? Routes.status(sh, now) : null;
    if (rs) return rs;
    if (j && j.kind === 'fly' && j.to) return 'летит к ' + placeName(j.to.star, j.to.planet) + (j.why ? ' — ' + j.why : '') + (j.until > now ? ' · прилёт через ' + left(j.until - now) : '');
    if (j && j.kind === 'mine') return 'копает на ' + placeName(sh.star, sh.planet);
    const at = (sh.landed ? 'стоит на ' : 'на орбите ') + placeName(sh.star, sh.planet);
    if (j && j.kind === 'idle') return at + (j.why ? ' — ' + j.why : '') + (j.until > now ? ' · новое решение через ' + left(j.until - now) : ' · ждёт решения');
    return at + (v.kind === 'trader' ? ' · ждёт решения' : '');
  }
  // ЧТО ДАЛЬШЕ И ЧЕРЕЗ СКОЛЬКО (слово пользователя 2026-12-25: «показывай в подсказке, чем он сейчас занят, что планирует делать дальше
  // и через какое время»): рейс или маршрут — Routes.nextStep; работа торговца — по job (по прилёте — его цель, копает — до полного
  // трюма, ждёт — новое решение); перестройка — когда встанет новая сборка. Только текст.
  function nextOf(v, now, tbl) {
    const sh = v.ship, j = v.job;
    const left = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 90 ? s + ' с' : s < 5400 ? Math.round(s / 60) + ' мин' : (s / 3600).toFixed(1).replace('.', ',') + ' ч'; };
    if (sh.refit) return 'перестройка на верфи — новая сборка встанет через ' + left(sh.refit.until - now);
    if (Ship.sosOf && Ship.sosOf(sh)) return 'ждать спасателя или пищу в жизнеобеспечение';
    const rs = sh.route && typeof Routes !== 'undefined' && Routes.nextStep ? Routes.nextStep(sh, now) : null;
    if (rs) return rs;
    if (j && j.kind === 'fly' && j.to) return 'по прилёте — ' + (j.why || 'решить, что дальше') + (j.until > now ? ', через ' + left(j.until - now) : '');
    if (j && j.kind === 'mine') { let k = null; try { const st = Ship.stats(tbl || null, sh); k = st.capacity > 0 ? Ship.cargoUsed(sh) / st.capacity : null; } catch (e) { k = null; }
      return 'копать до полного трюма' + (k != null ? ' (заполнен на ' + Math.round(k * 100) + ' %)' : '') + ', потом решить: продать или на станцию'; }
    if (j && j.kind === 'idle') return 'новое решение' + (j.until > now ? ' через ' + left(j.until - now) : ' — вот-вот');
    return v.kind === 'own' ? 'ждёт ваших приказов' : 'решить, что дальше';
  }
  // Звёзды с колониями NPC для карты галактики: [{ star, color, pop }] — население дома и вахт вместе.
  function colonyStars() {
    return World.npcList().map(e => {
      let pop = e.col.pop || 0;
      for (const k in e.col.npcSubs || {}) pop += e.col.npcSubs[k].pop || 0;
      return { star: e.star, color: colorOf(e.col), pop, sign: signOf(e.col) };
    });
  }
  // Цвет корабля по хозяину (shipsView: v.home — звезда дома): флот колонии — цвет колонии; торговец — цвет колонии ЕГО
  // системы (слово пользователя 2026-12-18: «торговцам те же цвета, как у колоний в их системе»), отличает их форма метки.
  function shipColor(v) {
    if (v && v.kind === 'free') return '#c9ced8';   // вольный — без фракции, серый
    if (!v || (v.kind !== 'npc' && v.kind !== 'trader') || v.home == null) return null;
    return colorOf(homeCol(v.home));
  }
  const traderColor = t => t ? colorOf(homeCol(t.colStar)) : null;

  // ---------- посев и поддержание числа ----------
  // Доводит число живых колоний NPC до NPC_COLONIES. Зовётся и при первом запуске (посев), и
  // после смерти (возрождение на другой случайной звезде) — это одно и то же действие.
  function refill(now, surfaceOf) {
    const list = World.npcList();
    const taken = list.map(e => e.star).concat(World.colonyList().map(e => e.star));
    let made = 0;
    for (let n = list.filter(e => !(e.col && e.col.childNo)).length; n < NPC_COLONIES; n++) {   // независимые субколонии — сверх двенадцати
      // СТАРТ ТОРГОВЦЕМ (План «Старт торговцем», этап 2): первая колония NPC — на стартовой звезде игрока, у неё он и
      // появляется. Погибла — пересевается там же, пока звезда свободна (место старта игрока не пустеет).
      const home = World.isTrader() && !taken.includes(World.startStarId()) ? spotAt(World.startStarId()) : null;
      const spot = home || pickSpot(taken);
      if (!spot) break;                                   // свободных мест не нашлось — не зацикливаемся
      const surf = surfaceOf(spot.star, spot.planet);
      if (!surf) { taken.push(spot.star); continue; }
      const nc = born(now, spot, surf);
      World.putNpc(spot.star, spot.planet, nc);
      slotOf(nc);                                         // цвет — первое свободное место
      World.save();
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
      putColony: (s2, i2, c) => {
        ownPurse(c, col.station && col.trader != null ? 0 : c.crypto || 0); c.npc = true; c.npcHome = col.star; if (col.childNo) c.owner = col.owner; subs[s2 + ':' + i2] = c;
        if (col.station && col.trader != null) { c.owner = 'trader:' + col.trader; c.dig = true; col.digT = col.t; col.digNeed = null; }   // вахта станции торговца
      },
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
  // ПОТЕРЯ КОРАБЛЯ NPC (слова пользователя 2026-12-27: «чтоб не ломать мир, предлагаю возрождение потерянного корабля на планете приписки со списанием
  // денег за него со счёта NPC в счёт банка игры. Это сделает экономику стабильной»; «если денег нет — тогда уже пересчитывать маршрут и экономику»):
  // погибший корабль (бой, камни, голод, угон; не разобранный хозяином) снимается с маршрутов и заданий (Colony.shipGone — колония пересчитает план маршрутов
  // и флота) и, если это корабль снабжения (supplyShip) и хозяину по средствам его цена (valueOfComps состава — ДОПУЩЕНИЕ: без наценки верфи), — тот же корабль (номер, сборка, приписка)
  // встаёт у приписки целым, с полным ЖО и баком, без груза; деньги уходят из кошелька хозяина (банк игры — счёт REBORN). Не по средствам (после оплаты
  // меньше денежного запаса: колония — Colony.haulFund, сверх UPKEEP_RESERVE_DAYS суток жалованья и флота, мера биржи; торговец и его станция — keepOf) — корабль
  // списан навсегда (ship.lost). Остов в космосе остаётся отдельной записью (owner.wrecks): его так же разбирают и буксируют, живёт World.WRECK_MS.
  // На тросе у спасателя — не трогаем: его везут домой.
  // ДОЛГ БАНКУ (слово пользователя 2026-12-27: «колонии нет денег — замену оплачивает банк, да, фиксируй долг колонии банку, потом будем превращать его во
  // что-то иное, пока просто фиксируем»): корабль снабжения колонии без денег восстанавливает банк, цена копится в col.bankDebt — только запись, на решения
  // колонии она пока не влияет. Станции и торговцу банк не платит.
  const REBORN = { n: 0, sum: 0, lost: 0, bank: 0, bankSum: 0, by: {} };
  const wreckLive = s => !s.scrapped && (s.towedBy || Date.now() - (s.deadAt || 0) < (World.WRECK_MS || 3600000));
  function reborn(tbl, ship, home, owner, now) {
    if (ship.sx != null && !ship.stolen) {   // остов на месте гибели — отдельной записью
      const w = JSON.parse(JSON.stringify(ship)); w.id = ship.id + 1e9 * ((ship.lives || 0) + 1); w.wreckOf = ship.id; w.route = null; w.mine = null;
      (owner.wrecks = owner.wrecks || []).push(w); }
    for (const k of ['deadAt', 'deadWhy', 'sx', 'sy', 'sh', 'deckDead', 'backFrom', 'shieldQ', 'rescueBy', 'fuel', 'lost', 'unpaid']) delete ship[k];
    Object.assign(ship, { dead: false, stolen: false, scrapped: false, towedBy: null, tow: null, sos: null, route: null, mine: null, deckDmg: {}, cargo: {}, pax: 0,
      star: home.star, planet: home.planet, landed: true, at: now, tank: SHIP_GEN_KEEP, charge: 0, lives: (ship.lives || 0) + 1 });
    try { ship.food = Ship.lifeCap(tbl, Ship.stats(tbl, ship), ship); } catch (e) { ship.food = 0; }
  }
  // ships — корабли хозяина; pay(цена) → true, если оплачено; home(корабль) — приписка; owner — куда класть остовы; col — колония для уборки маршрутов
  function lossStep(tbl, ships, pay, homeOf, owner, col, now, supply) {
    if (owner.wrecks) owner.wrecks = owner.wrecks.filter(wreckLive);
    for (const s of ships) {
      if (!s || !s.dead || s.scrapped || s.lost || s.towedBy) continue;
      const sup = !!(supply && supply(s));   // до уборки: маршрут и вахта ещё записаны
      if (col) Colony.shipGone(col, s);
      const d = findDesign(s.design), price = d && d.name === s.design ? Math.ceil(valueOfComps(shipCost(null, d))) : Infinity, h = homeOf(s), why = s.deadWhy || 'погиб';
      const paid = sup && h && isFinite(price) ? pay(price) : false;
      if (paid) {
        reborn(tbl, s, h, owner, now); REBORN.n++; REBORN.sum += price; if (paid === 'bank') { REBORN.bank++; REBORN.bankSum += price; } const B = REBORN.by[s.design] = REBORN.by[s.design] || { n: 0, sum: 0 }; B.n++; B.sum += price;
        if (col) Colony.note(col, 'Корабль ' + s.design + ' #' + s.id + ' (' + why + ') восстановлен у приписки за ' + price.toLocaleString('ru') + ' крипты' + (paid === 'bank' ? ' — заплатил банк, долг колонии банку ' + Math.round(col.bankDebt || 0).toLocaleString('ru') : ''));
      } else { s.lost = true; REBORN.lost++; if (col) Colony.note(col, 'Корабль ' + s.design + ' #' + s.id + ' потерян (' + why + '): ' + (sup ? 'на замену ' + (isFinite(price) ? price.toLocaleString('ru') : '—') + ' крипты нет' : 'не корабль снабжения — не восстанавливается') + ' — маршруты пересчитаны без него'); }
    }
  }
  // КОРАБЛЬ СНАБЖЕНИЯ (слово пользователя 2026-12-27: «все не надо, только снабжения»; 2026-12-25: «не касается военных кораблей и торговых — только кораблей
  // снабжения и приписанных к вахтам»): ходил маршрутом колонии или станции, приписан к вахте или собран под добычу и снабжение (роли miner, sys, sysB,
  // explorer). Военные, грузовые биржи, спасатель, колониальный и корабли торговца — не возрождаются.
  const SUPPLY_ROLES = new Set(['miner', 'sys', 'sysB', 'explorer']);
  const supplyShip = (col, s) => s !== col.rescuer && !militaryRole(shipRole(s)) && !(s.route && s.route.sup === 'exch') && (!!(col.lines || {})[s.id] || (col.subs || []).some(x => x.line === s.id) || SUPPLY_ROLES.has(shipRole(s)));
  // кошелёк колонии — сверх денежного запаса (Colony.haulFund), нет — банк в долг (col.bankDebt); станции — кошелёк её торговца сверх keepOf
  function colLoss(tbl, col, fleet, now) {
    const list = fleet.concat(col.rescuer ? [col.rescuer] : []); if (!list.some(s => s && s.dead && !s.scrapped && !s.lost && !s.towedBy)) { if (col.wrecks) col.wrecks = col.wrecks.filter(wreckLive); return; }
    const T = col.station && typeof World.traderList === 'function' ? World.traderList().find(x => x.station === col) : null;
    const pay = p => { if (T) { if (T.crypto - p < keepOf(T)) return false; T.crypto -= p; return 'own'; }
      if (Colony.haulFund(col) >= p) { col.crypto -= p; return 'own'; }
      col.bankDebt = (col.bankDebt || 0) + p; return 'bank'; };   // денег нет — платит банк, долг колонии
    lossStep(tbl, list, pay, s => s.home || { star: col.star, planet: col.planet }, col, col, now, s => supplyShip(col, s));
  }
  function pilot(tbl, col, surf, now, env, opts = {}) {
    const fleet = opts.fleet || ownFleet(col), home = s => s.landed && s.star === col.star && s.planet === col.planet;
    try { colLoss(tbl, col, fleet, now); } catch (e) { col.lossWhy = String(e && e.message || e).slice(0, 200); }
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
        if (!s.route && home(s) && !s.dead && !s.towedBy && (Ship.hasMiner(s) || shipRole(s) === 'hauler')) {   // каждый такт (2026-12-29, прежде раз в час); без шахтёра — только грузовой (эсминцу рейс «нужды» не положен)
          const err = Routes.start(tbl, s, col, want, null, now, env);
          if (err && opts.onErr) opts.onErr(err);
        }
      }
      Routes.tick(tbl, fleet, now, env);
    }
    if (t % 6 === 3 && typeof Routes !== 'undefined') try { shipBuyStep(tbl, col, env, now, surf); } catch (e) { col.buyWhy = 'сбой: ' + String(e && e.stack || e).slice(0, 200); }   // раз в час — корабль у банка
    const ship = fleet.find(s => !s.scrapped);   // разобранный (Colony.scrapShip) — не в счёт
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
    // только буры 1 уровня, на сутки всех съёмов (2026-12-25: старшие — только для редкой дорогой добычи, Ship.harvest drillPick)
    if (Ship.miners(ship).length) {
      const dk = Ship.drillKey(1), have = (ship.cargo || {})[dk] || 0;
      const can = Math.min(Math.max(0, COL.DAY_TICKS * Ship.miners(ship).length - have), Math.floor((col.comp || {})[dk] || 0));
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
        subTick(tbl, col.npcSubs[key], sf, now, env);
      }
      promote(col, now);
    } finally { Colony.useFleet(null); }
  }
  // ТАКТ ВАХТЫ (субколонии) — одна реализация на игру и прогон. Вахта с космодромом или своими кораблями — ОТДЕЛЬНАЯ КОЛОНИЯ
  // (слово пользователя 2026-12-14): свой флот (sub.fleet) — его собирает её космодром и водит тот же пилот, что у колонии;
  // субколонии она основывает сама (путевой лист). Прежде корабли её космодрома ложились во флот базы и не ходили никуда:
  // пилот базы берёт в рейс только корабли, стоящие у базы. Независимость (Colony.independence) отмечается один раз — sub.indep.
  function subTick(tbl, sub, surf, now, env) {
    const own = Colony.live(sub).some(b => b.kind === 'port') || (sub.fleet || []).some(x => !x.dead);
    if (!own) { Colony.autoStep(sub, surf, null); Colony.step(sub, surf); return; }
    const fl = sub.fleet || (sub.fleet = []); sub.nextShip = sub.nextShip || 1e9 + sub.star * 1e6 + sub.planet * 400 + 1;   // номера не пересекаются с флотами мира: субколония может стать отдельной
    const [N, A] = Colony.fleetState();
    Colony.useFleet(fl, (name, star, planet) => { const sh = { id: sub.nextShip++, design: name, star, planet, landed: true, fuel: 1, cargo: {}, pax: 0, npc: true, home: { star: sub.star, planet: sub.planet } };
      fl.push(sh); return sh; });
    try {
      pilot(tbl, sub, surf, now, env, { fleet: fl });
      Colony.autoStep(sub, surf, null); Colony.step(sub, surf);
      if (sub.indep == null) { const I = Colony.independence(sub);
        if (I.ok) { sub.indep = sub.t; Colony.note(sub, 'НЕЗАВИСИМОСТЬ: свой флот привозит ' + Math.round(I.inflow) + ' крипты сырья в сутки при содержании ' + Math.round(I.upkeep)); } }
    } finally { Colony.useFleet(N, A); }
  }
  // НЕЗАВИСИМАЯ СУБКОЛОНИЯ — ОТДЕЛЬНАЯ КОЛОНИЯ (слово пользователя 2026-12-31: «субколонии, получившие автономию и пару собственных кораблей, космодром и
  // производство, становятся независимыми и работают как другие колонии, получая имя „Рак 1“, „Рак 2“, „Весы 1“»): знак — главной колонии, номер — следующий
  // у знака; свои кошелёк, флот и вахты (те, что основала сама); сверх двенадцати главных (refill, slotOf их не считают), погибла — не пересевается.
  const FREE_SHIPS = 2;
  function promote(col, now) {
    for (const key of Object.keys(col.npcSubs || {})) {
      const sub = col.npcSubs[key], L = sub.indep != null && !sub.station ? Colony.live(sub) : null;
      if (!L || !L.some(b => b.kind === 'port') || !L.some(b => b.kind === 'prod') || (sub.fleet || []).filter(s => !s.dead).length < FREE_SHIPS) continue;
      const [star, planet] = key.split(':').map(Number), slot = slotOf(col), at = x => x.star === star && x.planet === planet;
      if (World.npcList().some(e => at(e))) continue;
      sub.childNo = World.npcList().reduce((a, e) => e.col && e.col.npcSlot === slot ? Math.max(a, e.col.childNo || 0) : a, 0) + 1; sub.npcSlot = slot;
      sub.title = ZODIAC[slot % ZODIAC.length].name + ' ' + sub.childNo; sub.owner = 'npc:' + star + ':' + planet; delete sub.npcHome;
      delete col.npcSubs[key]; col.subs = (col.subs || []).filter(x => !at(x)); for (const k of ['subReq', 'subIn', 'subSent']) if (col[k]) delete col[k][key];
      for (const x of sub.subs || []) { const k = x.star + ':' + x.planet, c = col.npcSubs[k]; if (!c) continue; delete col.npcSubs[k]; c.npcHome = star; c.owner = sub.owner; (sub.npcSubs = sub.npcSubs || {})[k] = c; }
      for (const s of ownFleet(col)) { const r = s.route; if (!r) continue; let hit = false;   // корабли главной колонии сюда больше не ходят: доделают шаг и домой
        for (const q of [r.line, r.nextLine]) if (q && q.stops && q.stops.some(at)) { hit = true; q.stops = q.stops.filter(x => !at(x)); } if (hit && !(r.line && r.line.stops.length)) Routes.stop(s, now); }
      World.putNpc(star, planet, sub); Colony.note(sub, 'Независимая колония «' + sub.title + '»'); Colony.note(col, 'Субколония стала независимой: «' + sub.title + '»');
    }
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
    t.station = stationBorn(now, t, e.star); stationPurse(t);   // кошелёк станции — сразу торговца, не игрока
    if (t.station) for (const sh of [t.ship, t.ship2]) if (sh) { sh.star = t.station.star; sh.planet = t.station.planet; sh.landed = true; }   // старт — со станции
    return t;
  }
  // СТАРТОВАЯ СТАНЦИЯ ТОРГОВЦА (ТЗ §8.38, План «Торговцы NPC», этап C). Слово пользователя 2026-12-13: «стартовая станция на
  // краю системы без жителей и ускорителя — добавляй, иначе торговцу некуда покупать сырьё с планеты». Дальняя орбита звезды
  // колонии (farStationBody, 2000 + место, там по §8.36 разрешены порталы), основа уже стоит (дана на старте, как у колоний
  // стартовый набор), жителей и модулей нет. Склад — склад основы; содержание — по правилу станций (крипта, как за корабль × 2)
  // из кошелька торговца: кошелёк станции — окно в t.crypto (stationPurse).
  // РЕАКТОР И АККУМУЛЯТОРЫ НА КАЖДОЙ СТАНЦИИ (слово пользователя 2026-12-14: «атомный реактор поставь и аккумулятор на
  // станцию… на каждую»): ставятся готовыми, как основа станции (ДОПУЩЕНИЕ — даром, как основа), на свободную палубу; у
  // сохранений — при первом такте. Содержание платят по правилу зданий.
  function stationPower(S, surf, now) {
    for (const kind of ['st_reactor', 'st_accum']) {
      if ((S.buildings || []).some(b => !b.dead && b.kind === kind)) continue;
      const h = surf.hexes.find(h => !Colony.canBuild(S, kind, h, false, null, surf) || /^мало |^нет /.test(Colony.canBuild(S, kind, h, false, null, surf) || ''));
      if (!h) continue;
      S.buildings.push({ kind, q: h.q, r: h.r, lvl: 1, missed: 0 });
      Colony.note(S, 'Установлен: ' + COL_BUILDING[kind].name);
    }
  }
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
  const ENERGY_KEEP = 36;   // запас станции, который не отдаётся кораблям: 6 часов её построек (ДОПУЩЕНИЕ)
  const PRODK = { START_DAYS: 2, UPKEEP_DAYS: 10, CREW: 2, DAYS: 5, LOW: 2, RAW: 1000, ROOM: 1000, PAX_FOOD_DAYS: 2, CHAIN: { water: 2400, regolith: 400, hydrogen: 600 } };   // CHAIN: сутки рецептов + бронь очереди содержания (вода 1 600, водород 400 у вахты на производстве и ферме), иначе бронь съедала воду рецептов и батарей не было
  const liveB = (S, k) => (S.buildings || []).some(b => !b.dead && b.kind === k);
  function stationStock(S) {
    const C = S.comp || {};
    return { food: (C.food1 || 0) + (C.food2 || 0) + (C.food3 || 0) + (S.food || 0), energy: C.energy1 || 0 };
  }
  // Сколько вахте в сутки: пища 1 на жителя за такт, батареи — энергия производства (enOf) ÷ энергия батареи.
  function stationRate(S) {
    const en = Math.max(0, (S.buildings || []).filter(b => !b.dead && b.kind !== 'station').reduce((a, b) => a + Colony.enOf(b, S), 0) - Colony.reactorOut(S));   // здания кормит реактор
    return { food: (S.pop || 0) * COL.DAY_TICKS, energy: Math.ceil(en * COL.DAY_TICKS / COL.ENERGY_PER_COMP[1]) };
  }
  // Чего станции не хватает (с учётом того, что уже в трюме): колонисты, пища, батареи. null — станции нет или ей ничего не надо.
  // ЗАПАС СТАНЦИИ — ПО РИСКУ, как у колонии (Colony.keepDays): было PRODK.DAYS (5 суток) и PRODK.UPKEEP_DAYS (10 суток)
  const stDays = (S, k) => /^(food|energy)/.test(k) ? 1 + Colony.compKeepDays(S, k === 'food' ? 'food1' : k) : Colony.riskDays(S, k);   // норма запаса целиком
  function stationNeed(tbl, t) {
    const S = t.station; if (!S) return null;
    const ship = t.ship, C = ship.cargo || {}, own = Ship.crew(ship) * TR.FOOD_DAYS * COL.DAY_TICKS;
    const crew = (S.pop || 0) + (ship.pax || 0);
    // колонистов — только когда есть на чём работать: производство стоит или сырьё на него собрано (иначе вахта ждёт и ест)
    const ready = LIFE.every(k => liveB(S, k)) || !Object.keys(chainShort(t)).length;   // цепочка жизни стоит или сырьё на неё собрано
    // и только когда им есть что есть: пища станции и лишняя пища трюма на PRODK.PAX_FOOD_DAYS суток (ферма своя — ест
    // с фермы). Иначе вахта гибла: «Вахта без пищи: житель погиб» — колонии пищу почти не продают (игра, 2026-12-13).
    const fed = liveB(S, 'farm') || stationStock(S).food + Math.max(0, Ship.cargoRations(ship) - Ship.crew(ship) * 3 * COL.DAY_TICKS) >= PRODK.CREW * COL.DAY_TICKS * PRODK.PAX_FOOD_DAYS;
    // свой купол (веха станции) — вахтёров не покупаем, жители растут в нём; кроме пустой станции (некому работать вовсе)
    const ownDome = liveB(S, 'dome') && (S.pop || 0) >= 1;
    const pax = !ownDome && ready && fed && stationPays(S) ? Math.max(0, Math.min(stationCrew(S) - crew, paxCap(shipDesign(ship)) - (ship.pax || 0))) : 0;
    const pop = Math.max(crew, stationCrew(S)), have = stationStock(S);
    const enDay = liveB(S, 'prod') ? stationRate(S).energy : Math.ceil(30 * COL.DAY_TICKS / COL.ENERGY_PER_COMP[1]);   // до постройки — по производству 1 ур.
    const food = Math.max(0, Math.ceil(pop * COL.DAY_TICKS * stDays(S, 'food') - have.food - Math.max(0, Ship.cargoRations(ship) - own)));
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
  const FARM_CAP_K = Colony.FARM_CAP_K;
  const stationGoal = S => {
    if (!S) return null;
    const k0 = STATION_GOALS.find(k => !liveB(S, k) && !(S.sites || []).some(x => x.kind === k));
    if (k0) return k0;
    if ((S.farmCap || 0) > FARM_CAP_K && (S.farmMan == null || S.farmMan >= (S.farmCapN || 0)) && !(S.sites || []).some(x => x.kind === 'farm')) return 'farm';
    // МАЙНИНГ-ФЕРМА НА СОДЕРЖАНИЕ ФЛОТА (слово пользователя 2026-12-14: «научи майнинг-фермы торговцев строить для обеспечения
    // содержания флота и небольшой прибыли»): правило колонии, ступень 7 autoStep — номинал ферм покрывает содержание флота
    // станции (S.fleetCost, его платит payFleet в такте станции) с запасом 1,5 (Colony.tokensEnough). Ферма жжёт батареи —
    // их делает производство станции.
    if (S.fleetCost > 0 && !Colony.tokensEnough(S) && !(S.sites || []).some(x => x.kind === 'mfarm')) return 'mfarm';
    return null;
  };
  // Рабочих мест на станции: здания с рабочими (уровень = рабочих, как у колонии) и строящаяся ферма — вахта растёт под них.
  // Хватит ли станции на содержание рабочих модулей (ферма, производство) на сутки вперёд — со склада. Не хватит — вахту не
  // везём и не высаживаем: её тут же распустят (Colony.step, станция не ломает модуль, а снимает рабочих).
  function stationPays(S, fed) {   // fed — пищу вахте привезут с ней (задание банка): сырьё на пищу не требуется
    const L = stationLack(S, fed); return !L.comp && !Object.keys(L.raw).length;
  }
  // чего не хватает, чтобы принять вахту: { raw: { сырьё: штук }, comp: не хватает компонентов }. Одна мерка на «везти ли людей» и «что купить пустой станции»
  function stationLack(S, fed, crew) {   // crew — на скольких; без него — на полный штат
    const need = {}, comp = {};
    for (const b of (S.buildings || [])) if (!b.dead && (b.kind === 'prod' || b.kind === 'farm')) {
      const U = Colony.upkeepOf(COL_BUILDING[b.kind], b);
      for (const k in U.raw) need[k] = (need[k] || 0) + U.raw[k];
      for (const k in U.comp) comp[k] = (comp[k] || 0) + U.comp[k];
    }
    const out = {}, lack = k => { const n = Math.max(need[k] || 0, raw[k] || 0) - ((S.stock || {})[k] || 0); if (n > 0) out[k] = Math.ceil(n); };
    // и прокормит ли вахту: пища на складе или сырьё на неё и на энергию построек на PRODK.PAX_FOOD_DAYS суток (2026-12-14:
    // купленная вахта умерла за двое суток — склад забит реголитом и водородом, воды 604, батарей 55, ферма стоит без энергии)
    const days = PRODK.PAX_FOOD_DAYS, eat = fed ? 0 : Math.max(0, (crew || stationCrew(S)) * COL.DAY_TICKS * days - stationStock(S).food);
    const en = (S.buildings || []).filter(b => !b.dead && b.kind !== 'station').reduce((a, b) => a + (Colony.enOf(b, S) || 0), 0) * COL.DAY_TICKS * days / COL.ENERGY_PER_COMP[1];
    const raw = {};
    for (const [m, n] of [['food', eat], ['energy', Math.max(0, en - ((S.comp || {}).energy1 || 0))]]) { const c = Colony.compCost(m, 1); for (const k in c) raw[k] = (raw[k] || 0) + c[k] * n; }
    for (const k of new Set([...Object.keys(need), ...Object.keys(raw)])) lack(k);
    return { raw: out, comp: !Object.keys(comp).every(k => ((S.comp || {})[k] || 0) >= comp[k]) };
  }
  // Производство станции РАБОТАЕТ — есть здание и вахта. Здание без вахты буров не делает: торговец с таким производством
  // ждал «нет буров» у станции навсегда (2026-12-14) — у колоний буры покупаются, пока своё производство стоит.
  // ЭКИПАЖ ДЕЛАЕТ БУРЫ (2026-12-14, разбор вахт станций): вахты нет, но экипаж корабля на станции — её руки (dockHands, colony.js
  // crewPlan), поэтому производство с сырьём буров на складе тоже «живое» для торговца без буров. Иначе замкнутый круг: буров нет →
  // не копает воду → вахте нечего есть (stationPays) → вахту не везут → производство стоит → буров нет (база d20: 5 торговцев из 12
  // стояли «нет буров» у колоний, а на их станциях лежало до 11 тыс. реголита и 12 тыс. водорода).
  const drillRaw = S => { const mix = Colony.compCost('equip', 1); return Object.keys(mix).every(k => ((S.stock || {})[k] || 0) >= mix[k] * TR.DRILLS); };
  const prodOn = S => liveB(S, 'prod') && ((S.pop || 0) > 0 || drillRaw(S));
  // ВАХТА — ПО ВСЕМ РАБОЧИМ МЕСТАМ, И РУКА ПОД УЛУЧШЕНИЕ (слово пользователя 2026-12-23: «тут очевидно нужна правка и ничто само не
  // сдвинется»): новый уровень рабочего здания требует свободного жителя (Colony.canUpgrade), а вахту везли ровно по местам
  // производства и ферм — все 12 станций стояли на «производство 2 ур.». Места — той же меркой, что у колонии (works, crewOf).
  const upHand = S => { const g = S.upGoal, B = g && COL_BUILDING[g.kind]; return B && B.work && g.kind !== 'mfarm' ? 1 : 0; };
  // …и люди своим вахтам: рабочий новой вахте и на пустые места стоящих (заявки, которые привёз корабль).
  // Новой вахте — когда её набор уже лежит на станции: нанятый раньше только ест (пустой старт: 5 человек вместо 4 при пище меньше суток).
  const digReady = S => { const D = digRaw(S), K = Object.keys(D); return K.length > 0 && K.every(k => Colony.digSpare(S, k) >= D[k]); };
  const digHands = S => (S.digNeed && !S.digNeed.add && digReady(S) ? 1 : 0) + Object.values(S.subReq || {}).reduce((a, q) => a + (q.crew || 0), 0);
  const stationCrew = S => Math.max(PRODK.CREW, (S.buildings || []).filter(b => !b.dead && Colony.works(b)).reduce((a, b) => a + Colony.crewOf(b), 0) + upHand(S) + digHands(S)
    + (S.sites || []).filter(x => x.kind === 'farm').length + (stationGoal(S) === 'farm' && liveB(S, 'farm') ? 1 : 0));
  // Бронь станции: пища вахте на PRODK.DAYS суток и полный запас всем кораблям торговца; буры — TR.DRILLS каждому кораблю.
  // РОЛИ КОРАБЛЕЙ ТОРГОВЦА (слово пользователя 2026-12-15: «разделить корабли на торговые и добывающие»; «баржа торгует, клипер
  // копает»): у торговца со станцией главный корабль (t.ship, баржа) — ТОРГОВЫЙ: покупает, продаёт, возит, не копает и буров не
  // берёт; добывающие — флот станции (S.fleet, клиперы): копают нужды станции, товар — станции, его продаёт баржа.
  const tradeShip = (t, sh) => !!(t && t.station && sh === t.ship);
  // ПИЩА ВАХТЫ СТАНЦИИ — её доля в stationKeep; сверх неё станция кормит корабли (ЖО), даёт паёк в трюм торговца и зовёт его за
  // пищей домой. Одна мерка во всех трёх местах (прогон соседей 2026-12-15: кормили сверх pop × 2 суток, а ферма держала 1 сутки
  // — клиперы стояли на станции с ЖО 0). Пайки кораблей — в остальной части stationKeep (заказ фермы devWant), из неё и кормятся.
  // ПУСТАЯ СТАНЦИЯ ДЕРЖИТ ПИЩУ ПЕРВЫМ ДВОИМ (2026-12-24): экипаж баржи делал её на ферме станции и всю забирал пайком и на продажу — вода ушла, вахте не осталось
  const shiftFood = S => S.pop > 0 ? S.pop * COL.DAY_TICKS * stDays(S, 'food') : liveB(S, 'farm') || liveB(S, 'prod') ? PRODK.CREW * COL.DAY_TICKS * PRODK.PAX_FOOD_DAYS : 0;
  // ПРИВЕЗЁННОЕ БАРЖЕЙ И КУПЛЕННОЕ — ПРИХОД СТАНЦИИ (2026-12-25): тот же счёт, что у привезённого с поселений (Colony.balanceStep: subIn → subRate за сутки). Увезённое
  // излишком вычитается — иначе товар, полежавший на складе, выглядел бы приходом.
  const stIn = (S, k, n) => { if (RESOURCE_VALUE[k] == null || !n) return; const I = S.subIn = S.subIn || {}; I[k] = Math.max(0, (I[k] || 0) + n); };
  function stationKeep(t) {
    const ships = slotsOf(t).map(s => s.ship).concat(((t.station || {}).fleet || []).filter(x => !x.dead));
    return { food1: shiftFood(t.station) + ships.reduce((a, sh) => a + foodLoad(sh, (Ship.crew(sh)) * TRADER_FOOD_DAYS * COL.DAY_TICKS), 0),
      equip1: ships.filter(sh => !tradeShip(t, sh)).reduce((a, sh) => a + drillsFor(sh), 0) };   // буры — только добывающим
  }
  // Сырьё, которое станция копит (торговец копает его первым): постройка цели и рецепты буров, батарей и пищи 1 ур.
  // (реголит, водород, вода) до PRODK.RAW штук каждого — допущение.
  // НУЖДЫ СТАНЦИИ — ТЕМ ЖЕ РАСЧЁТОМ, ЧТО У КОЛОНИИ (слово пользователя 2026-12-13: «почему корабли станции торговли не
  // заботятся о подвозе сырья для фермы? там должны работать те же принципы, что и на планете, только последовательность
  // строений другая и чем заняты корабли отличается»): Colony.needs — недостача по очередям склада (содержание, буры и
  // энергоносители, запасы, стройка), её же везут корабли колонии по путевому листу. Плюс то, что копит лестница станции.
  // СЫРЬЁ УЛУЧШЕНИЯ — РАЗОВЫЙ НАБОР, А НЕ РАСХОД (2026-12-23): очередь «стройка» станции (Colony.needs), пока цель — улучшение (upGoal). Предел
  // «не больше срока риска × суточный расход» к нему не относится: криолёда станция тратит 8 в сутки, и вместо 3 500 просила крохи.
  // Набор своей вахты (digNeed) — такой же разовый.
  const digRaw = S => (S.digNeed && ((S.queues || {}).need || {}).outpost) || {};
  const upRaw = S => { const o = Object.assign({}, ((S.upGoal || (S.pendingKit || []).length) && ((S.queues || {}).need || {}).build) || {}), d = digRaw(S); for (const k in d) o[k] = (o[k] || 0) + d[k]; return o; };
  // НАБОР УЛУЧШЕНИЯ — НЕ ИЗЛИШЕК, ДАЖЕ КОГДА ВПЕРЕДИ ДРУГАЯ СТРОЙКА (2026-12-23): пока станция ставила ферму или трюм, очередь «стройка» была их, и
  // собранный под улучшение осмирид уходил лотом (станция #9: 8 424 → 2 155). upKeep только держит собранное, просит по-прежнему upRaw.
  // upStock — запас на содержание после стройки, которого приход не покрывает (Colony.stationKeepsUp): просим и держим вместе с набором.
  const upKeep = S => { const G = S.upGoal, U = G && Colony.upgradeSpec(COL_BUILDING[G.kind], G.lvl), o = Object.assign({}, (U && U.raw) || {}); for (const k in S.upStock || {}) o[k] = (o[k] || 0) + S.upStock[k]; return o; };
  function stationNeedRaw(t) {
    const S = t.station; if (!S) return {};
    const out = Object.assign({}, stationWantRaw(t));
    let N = null; try { N = Colony.needs(S); } catch (e) { N = null; }
    // НЕ БОЛЬШЕ, ЧЕМ КОРАБЛИ УСПЕВАЮТ ПРИВЕЗТИ (решение пользователя 2026-12-13, «да, все четыре»): недостача очередей станции
    // (воды ≈ 11 200 всегда) не закрывалась, и корабли торговца только и возили станции воду — на торговлю времени не было.
    // Просьба станции по каждому сырью — не больше PRODK.DAYS суток её настоящего расхода.
    const use = stationUse(S);
    // «КОРАБЛЬ НЕ ПРОСТАИВАЕТ» — НЕ НУЖДА (2026-12-18): очереди закрыты — Colony.needs называет впрок по 300 каждого ценного сырья (работа
    // кораблям колонии). Станция покупала эти 300 осмирида и криолёда (или просила у банка) и через час выставляла их излишком — по кругу.
    if (N && !Object.keys(N.byQ || {}).length) N = null;
    for (const k in (N && N.raw) || {}) out[k] = Math.max(out[k] || 0, use[k] > 0 ? Math.min(N.raw[k], use[k] * (Colony.riskDays ? Colony.riskDays(S, k) : 10) + (upRaw(S)[k] || 0)) : N.raw[k]);   // срок — по риску
    for (const k in S.upStock || {}) out[k] = Math.max(out[k] || 0, (upKeep(S)[k] || 0) - Colony.rawFree(S, k));
    { const sh = stationShare(S, out, use); if (sh) for (const k in out) if (use[k] > 0) out[k] = Math.min(out[k], Math.max(0, sh(k) - ((S.stock || {})[k] || 0))); }
    for (const k in out) if (!(out[k] >= 1)) delete out[k];
    return out;
  }
  // МЕСТО СКЛАДА — ПО СУТКАМ РАСХОДА ПОРОВНУ (2026-12-18): просьбы станции не влезают в свободное место — расходуемому сырью
  // достаётся место пропорционально его расходу, у всех одинаковое число суток. Без этого склад станции #3 забили вода и водород
  // (по отдельности каждый в пределах своего запаса), реголиту места не осталось: ферма встала, вахта вымерла, заданий не было 7 суток.
  // Сверх своей доли сырьё — излишек (stationSurplus), до неё — просьба (stationNeedRaw): одна мерка, круга «продал — купил» нет.
  function stationShare(S, ask, use0) {
    const vol = k => Colony.volOf(k), use = use0 || stationUse(S), raw = Object.keys(use).filter(k => use[k] > 0 && RAW_ALL.some(r => r.key === k));
    const sum = raw.reduce((a, k) => a + use[k] * vol(k), 0);
    if (!(sum > 0) || Object.keys(ask).reduce((a, k) => a + ask[k] * vol(k), 0) <= Colony.roomLeft(S)) return null;
    const up = upRaw(S); for (const k in S.upStock || {}) up[k] = (up[k] || 0) + S.upStock[k]; const upV = raw.reduce((a, k) => a + (up[k] || 0) * vol(k), 0);   // место под набор улучшения — отдельно от расхода
    const fixed = Colony.used(S) - raw.reduce((a, k) => a + ((S.stock || {})[k] || 0) * vol(k), 0), days = Math.max(0, Colony.capacity(S) - fixed - upV) / sum;
    return k => use[k] * days + (up[k] || 0);
  }
  // ВЫЖИВАНИЕ СТАНЦИИ — недостача очереди содержания (Colony.needs(S).byQ.upkeep: содержание, пища и питьё вахты), в пределах
  // расхода на срок риска, как stationNeedRaw. Её торговец покупает у колоний и при живом флоте станции: флот её не закрыл, раз она
  // есть (прогон соседей 2026-12-15: вокруг трёх колоний клиперы возвращались без воды — станция #1 вымерла от голода, у #2 вахту
  // распустили за долги). Это не развитие — платится деньгами сверх брони торговца (keepOf), не только прибылью (devCash).
  function stationSurvRaw(t) {
    const S = t.station; if (!S) return {};
    // ПУСТАЯ СТАНЦИЯ (2026-12-24): нужда — то, без чего вахту не везут (stationLack). Прежде нужд не было вовсе: баржи #8 и #9 сотни раз садились
    // у колонии, продающей реголит по 9, и не брали его, а без реголита не ехала вахта.
    if (!(S.pop > 0)) return liveB(S, 'farm') || liveB(S, 'prod') ? stationLack(S, false, PRODK.CREW).raw : {};   // на первых двоих (вахта по заданию банка): просьба на весь штат забирала последние деньги
    let N = null; try { N = Colony.needs(S); } catch (e) { N = null; }
    // БЕЗ ЧЕГО СТАНЦИЯ НЕ РАБОТАЕТ (слово пользователя 2026-12-29: «покупать для станции нужно то, без чего она не может работать, не покупать развитие: если есть
    // буры и базовые потребности содержания закрыты, остальное накопится»): очередь «содержание» и сырьё на буры до брони (stationKeep) сверх склада. Батареи
    // и прочее из очереди «буры и энергоносители» — нет: в ней вода на батареи, 4–9 тыс. на станцию, торговец #0 купил её на 767 тыс. за 3 суток.
    // СОДЕРЖАНИЕ — ТОЛЬКО ТО, ЧЕГО ФЛОТ НЕ ДОБУДЕТ (вариант 1, слово пользователя 2026-12-29): у флота станции и добывающих кораблей торговца нет буров ни в трюмах,
    // ни на складе станции, или этого сырья нет в системе станции. Иначе содержание копает флот: торговый корабль, покупавший его при каждой посадке, перестал торговать
    // (прогон общего мира 3 суток: кошельки 5 торговцев из 12 — у границы запаса, по 100+ посадок «купить нужды станции»).
    const miners = slotsOf(t).map(x => x.ship).filter(sh => !tradeShip(t, sh)).concat((S.fleet || []).filter(x => !x.dead)).filter(sh => Ship.hasMiner(sh));
    const canDig = miners.length > 0 && (((S.comp || {}).equip1 || 0) >= 1 || miners.some(sh => ((sh.cargo || {}).equip1 || 0) >= 1));
    const inSys = k => Colony.sysHexOut(S.star).some(o => (o[k] || 0) > 0);
    const BQ = (N && N.byQ) || {}, U = {}, use = stationUse(S), out = {};
    // нет в системе — весь запас; есть, но флот сейчас без буров — сутки расхода, до возвращения буров (страховка «сутки до подвоза», 2026-12-16): буры у станций то
    // кончаются, то появляются, и в такой час станция скупала с биржи весь запас содержания на весь кошелёк (станция #6 — воды на 70 тыс. при 126 бурах через час)
    for (const k in BQ.upkeep || {}) { if (!inSys(k)) U[k] = BQ.upkeep[k]; else if (!canDig) U[k] = Math.min(BQ.upkeep[k], use[k] > 0 ? use[k] : BQ.upkeep[k]); }
    { const lackD = Math.max(0, stationKeep(t).equip1 - ((S.comp || {}).equip1 || 0)), mix = Colony.compCost('equip', 1), per = (COMPONENTS.find(c => c.key === 'equip') || { out: [1] }).out[0] || 1;
      for (const k in mix) { const v = mix[k] * lackD / per - ((S.stock || {})[k] || 0); if (v > 0) U[k] = Math.max(U[k] || 0, v); } }
    for (const k in U) { const v = use[k] > 0 ? Math.min(U[k], use[k] * (Colony.riskDays ? Colony.riskDays(S, k) : 10)) : U[k]; if (v >= 1) out[k] = v; }
    return out;
  }
  // СУТОЧНЫЙ РАСХОД СТАНЦИИ — ТОТ ЖЕ БАЛАНС, ЧТО У КОЛОНИИ (Colony.ledger). Станция только говорит ему, кого кормит (S.stUse): вахта — полная, даже пока люди не
  // наняты (пустая станция просит за будущую вахту), экипажи всех кораблей торговца, буры добывающим.
  function stationUse(S) {
    const T = World.traderList().find(x => x.station === S), ships = (T ? slotsOf(T).map(s => s.ship) : []).concat((S.fleet || []).filter(x => !x.dead));
    // буры кораблям: один на съём, корабль копает каждый такт — по такту на каждый корабль торговца (их рецепт — реголит и
    // водород; без этой строки водород станции не просил никто, и буры не из чего было делать)
    // БУРЫ — ПО НАСТОЯЩИМ СЪЁМАМ (2026-12-15): корабль на маршруте копает только на стоянках — съёмов круга (Σ n остановок) ×
    // шахтёров ÷ сутки круга. Прежде — бур каждому шахтёру каждый такт (720 в сутки на клипер, ≈ 5 000 реголита): нужда в
    // реголите раздувалась вчетверо, и маршрут возил его вместо всего остального. Без маршрута — прежняя мерка.
    const drillsOf = sh => { const L = sh.route && sh.route.line, m = Math.max(1, Ship.miners(sh).length);
      if (!L || !(L.stops || []).length) return m * COL.DAY_TICKS;
      // съёмы круга (Σ n) идут всеми шахтёрами разом (2026-12-25): стоянка — ⌈n ÷ m⌉ тактов, бур — на каждый съём
      const hv = L.stops.reduce((a, x) => a + (x.n || 0), 0), ticks = L.stops.reduce((a, x) => a + Math.ceil((x.n || 0) / m), 0), secs = (L.legs || []).reduce((a, l) => a + (isFinite(l.sec) ? l.sec : 0), 0);
      const days = (secs + ticks * COL.TICK_MS / 1000) / 86400;
      return days > 0 ? hv / days : m * COL.DAY_TICKS; };
    const drills = ships.filter(sh => !tradeShip(T, sh)).reduce((a, sh) => a + drillsOf(sh), 0);   // торговый не копает   // бур на съём каждым шахтёром
    S.stUse = { pop: Math.max(S.pop || 0, stationCrew(S)), crews: ships.reduce((a, sh) => a + Ship.crew(sh), 0), drills };
    const out = {}; try { const L = Colony.ledger(S); for (const k in L.raw || {}) if (L.raw[k].out > 0) out[k] = L.raw[k].out; } catch (e) { /* без ведомости */ }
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
    const it = S && (S.pendingKit || [])[0], out = it ? Object.assign({}, Colony.buildCost(COL_BUILDING[it.kind], 1).comp || {}) : {};
    // и на улучшение (2026-12-23): вычислители под «производство 2 ур.» станция делала из привезённого криолёда и тут же продавала
    const G = S && S.upGoal, U = G && Colony.upgradeSpec(COL_BUILDING[G.kind], G.lvl);
    if (U) for (const m in U.comp || {}) if (U.comp[m] > 0) { const k = m + (U.tier || 1); out[k] = (out[k] || 0) + U.comp[m]; }
    return out;
  }
  // сырьё на заказ — копает торговец, со станции его не выгружают
  // СКОЛЬКО СЫРЬЯ СТАНЦИЯ ПРИМЕТ С КОРАБЛЯ — той же меркой, которой баржа решает его везти (2026-12-24): недостача нужд (stationNeedRaw) и выживания
  // (stationSurvRaw), прочее — до полного запаса. Прежде из недостачи второй раз вычитали склад, а выживания не видели: груз возвращался в трюме.
  function stationLackRaw(t) {
    const S = t.station, full = stationWantRaw(t, true), N = stationNeedRaw(t), V = stationSurvRaw(t), out = {};
    for (const k of new Set([...Object.keys(full), ...Object.keys(N), ...Object.keys(V)])) { const n = Math.max(N[k] != null ? N[k] : (full[k] || 0) - ((S.stock || {})[k] || 0), V[k] || 0); if (n > 0) out[k] = n; }
    return out;
  }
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
    if (t.holdOrd || !(devCash(t) > 0)) return;   // заказ трюма — развитие: только на прибыль торговли
    for (const [k, n] of Object.entries(holdShort(t))) {
      const r = Colony.jobPlace(e.col, surf, ship, k.slice(0, -1), 1, n, owner, P);
      if (r.qty) { t.holdOrd = { at: key, star: e.star, planet: e.planet, n: { [k]: r.qty } }; (t.stats = t.stats || {}).holdFee = (t.stats.holdFee || 0) + r.fee; devSpend(t, r.fee); return; }
    }
  }
  // full — весь запас, иначе недостача. Мерка — бронь колонии с целью стройки (Colony.reserveRaw), плюс набор текущей ступени и сырьё на заказ трюма.
  function stationWantRaw(t, full) {
    const S = t.station; if (!S) return {};
    const out = {}, need = Object.assign({}, kitShort(t));
    if (full) for (const k of STATION_GOALS) if (!liveB(S, k)) for (const [r, n] of Object.entries(Colony.buildCost(COL_BUILDING[k], 1).raw)) need[r] = Math.max(need[r] || 0, n);
    for (const r of RAW_ALL) { const v = Colony.reserveRaw(S, r.key, { goal: true }) - (full ? 0 : (S.stock || {})[r.key] || 0); if (v > 0) need[r.key] = Math.max(need[r.key] || 0, v); }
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
  const CREW_KEEP = 3, hungryS = S => (S.pop || 0) > 0 && stationStock(S).food < S.pop * COL.DAY_TICKS;   // суток пайка остаётся экипажу; вахта голодна — пищи меньше суток
  function stationDuty(tbl, t, now) {
    const S = t.station; if (!S) return null;
    const ship = t.ship, at = ship.star === S.star && ship.planet === S.planet, go = why => at ? null : (flyTo(tbl, t, { star: S.star, planet: S.planet }, now, why), true);   // flyTo ничего не возвращает — без true decide перезаписывал полёт следующим делом
    const hasProd = liveB(S, 'prod'), have = stationStock(S), rate = stationRate(S), C = ship.cargo || {};
    const own = rationOf(ship, t.near);   // паёк — той же меркой, что при сдаче (atStation): иначе баржа летела «снабжать вахту» и не отдавала ничего
    // 1. вахта на станции, запаса меньше LOW суток — везти (если есть что) или купить
    if ((S.pop || 0) > 0) {
      const lowF = have.food < rate.food * PRODK.LOW, lowE = have.energy < rate.energy * PRODK.LOW;
      if ((lowF && Ship.cargoRations(ship) > (hungryS(S) ? Ship.crew(ship) * CREW_KEEP * COL.DAY_TICKS : own)) || (lowE && (C.energy1 || 0) > 0)) return go('снабжение вахты');   // своё в трюме — довезти; покупать вахте не летим (станция снабжает себя сама)
    }
    // 1а. ВАХТЫ НЕТ ИЛИ МАЛО, А РАБОТА ЕСТЬ (слово пользователя 2026-12-14: «если вахты нет, она умерла — можно же снова
    // купить и начать производство пищи сразу»): ферма или производство стоят без рабочих, содержание на сутки есть —
    // вахта в трюме — на станцию, иначе купить у колонии (прежде вахту покупали только под стройку новой ступени, и станция с
    // готовой фермой оставалась пустой навсегда).
    if ((S.pop || 0) < stationCrew(S) && (liveB(S, 'farm') || liveB(S, 'prod')) && stationPays(S)) {
      if ((ship.pax || 0) > 0) { const r = go('везти вахту'); if (r) return r; }
      else if (t.crypto > keepOf(t) && !(now < (t.dutyCool || 0))) { const c = buyAt(t, true); if (c) { t.dutyCool = now + TR.DUTY_MS; return (flyTo(tbl, t, c, now, 'купить вахту'), true); } }
    }
    // 1б. компоненты трюма: готовы у колонии — забрать; в трюме корабля — на станцию; сырьё на заказ собрано — сдать заказ
    if ((S.pendingKit || []).some(x => x.kind === 'hold')) {
      if (HOLD_MATS.some(m => (C[m + '1'] || 0) >= 1)) return go('везти компоненты трюма');
      const O = t.holdOrd, oc = O && marketAt(O.star, O.planet, t);
      if (oc && (((oc.col.held || {})[trOwner(t)] || {}).goods || {})[HOLD_MATS[0] + '1'] >= 1 && !(oc.col.jobs || []).some(j => j.owner === trOwner(t)))
        return (flyTo(tbl, t, { star: O.star, planet: O.planet }, now, 'забрать заказ: компоненты трюма'), true);
      const R = holdRaw(t);
      if (!O && Object.keys(R).length && Object.entries(R).every(([k, n]) => (C[k] || 0) >= n) && !(now < (t.holdCool || 0))) {
        const c = jobAt(t); if (c) { t.holdCool = now + TR.DUTY_MS; return (flyTo(tbl, t, c, now, 'заказ производству: трюм станции'), true); }
      }
    }
    // 2. цель лестницы не построена, сырьё на неё собрано — нужны колонисты и запас; всё есть — на станцию строить
    const goal = stationGoal(S);
    if (goal && !Object.keys(kitShort(t)).length && t.crypto > keepOf(t)) {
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
      if (pax ? !(m.pax && m.pax.qty > 0 && m.pax.ask <= Math.max(0, t.crypto - keepOf(t))) : !m.q.some(q => q.key === 'food' && q.sellQty > 0)) continue;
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
  // ЗАДАНИЕ «ДОСТАВИТЬ ВАХТУ В СУБКОЛОНИЮ» (решение пользователя 2026-12-15: «отдельным заданием»): база выставляет его, когда
  // у субколонии пустые рабочие места, а у базы свободные жители (Colony.crewTask). Торговец берёт задание (одно на субколонию —
  // crewClaims), летит на базу, забирает жителей и пищу им (Colony.crewTake), везёт в субколонию, высаживает и получает награду
  // (Colony.crewDeliver — здесь же, по прилёту). Жители на борту едят ЖО корабля.
  const crewClaims = {};
  // НАГРАДА ЗА ВАХТУ — ДОРОГА ТУДА И ОБРАТНО И ЗАРАБОТОК РЕЙСА (слово пользователя 2026-12-15: «нужна значимая награда, чтоб покрыть
  // дорогу туда и обратно»): база → субколония → база этим кораблём с вахтой на борту — топливо (legFuel) по цене энергоносителя,
  // пища экипажу и вахте за время пути и пища скачков, плюс не меньше TR.ARB_MIN — та же выгода, ниже которой торговец не берёт
  // рейс перепродажи.
  function crewFee(tbl, t, base, sub, n) {
    const ship = t.ship, st = Ship.stats(tbl, ship), fs = Ship.loaded(st, Ship.cargoK(tbl, ship, st));
    const A = bodyOf(base.star, base.planet), B = bodyOf(sub.star, sub.planet); if (!A || !B) return Infinity;
    const sec = Routes.legSec(fs, base.star, A, sub.star, B) + Routes.legSec(fs, sub.star, B, base.star, A);
    if (!isFinite(sec)) return Infinity;
    const fuelK = Ship.fuelKeyOf ? Ship.fuelKeyOf(ship) : 'energy1', tier = +String(fuelK).slice(-1) || 1;
    const fuel = (Routes.legFuel(fs, base.star, A, sub.star, B) + Routes.legFuel(fs, sub.star, B, base.star, A)) * (st.fuelUnits || 0) * valueOfComp('energy', tier);
    const food1 = valueOfComp('food', 1), people = Ship.crew(ship) + n;
    const kpc = base.star !== sub.star ? starKpc(base.star, sub.star) : 0;
    const food = (people * COL.FOOD_PER_POP * sec / (COL.TICK_MS / 1000) + (kpc > 0 ? 2 * Ship.jumpFood(ship, kpc) : 0)) * food1;
    const cost = fuel + food;
    return cost + Math.max(TR.ARB_MIN, cost * Colony.TRADE.MARGIN);
  }
  // ЗАДАНИЕ БАНКА «ВАХТА И ПИЩА ПОД НЕЁ» (слова пользователя 2026-12-24: «если людей нет на вахтах и станциях, задание создай отдельное на привоз вахты и пищи
  // под неё с оплатой, чтоб было выгодно»; «за счёт банка»). Место — станция торговца, её вахта или вахта колонии: жителей ноль, рабочие здания есть,
  // суточное содержание и энергия есть чем оплатить (иначе вахту тут же распустят). Людей и пищу на норму запаса банк оплачивает сразу, в колонии: своих
  // денег перевозчику не нужно. Люди — безработные колонии по её цене (popPrice), пища — её излишек сверх брони, недостача — паёк баржи сверх CREW_KEEP
  // суток. При высадке — дорога туда и обратно и заработок: BANK_PAY к покупке и дороге, не меньше TR.ARB_MIN. База — самая дешёвая из известных, иначе
  // торговцу выгоднее была бы самая дорогая. Не чаще раза в сутки на место. СВОЕЙ станции хозяин везёт сам и вперёд прочих дел (чужие баржи до неё чаще не
  // долетают): банк платит людей, пищу и дорогу, но без заработка — держать станцию пустой ради награды незачем. Если на станции лежит сырьё, из которого
  // ферма сделает пищу (farmable), её засчитывают; недостачу банк берёт со своей биржи (makeBuy) прямо на станцию.
  const bankCrew = () => { const B = Colony.bankStat(); return (B.crew = B.crew || { take: 0, done: 0, fail: 0, people: 0, food: 0, sum: 0, pay: 0 }); };
  function crewPlace(sk) {
    const [star, planet] = sk.split(':').map(Number);
    for (const t of World.traderList()) { const S = t.station; if (!S) continue;
      if (S.star === star && S.planet === planet) return { col: S, trader: t.id, station: true };
      if ((S.npcSubs || {})[sk]) return { col: S.npcSubs[sk], trader: t.id }; }
    for (const e of World.npcList()) { const c = (subsOf(e) || {})[sk]; if (c) return { col: c }; }
    return null;
  }
  function crewEmpty(P) {   // сколько людей просит пустое место; 0 — не просит
    const c = P.col; if (c.pop > 0 || c.crewT != null && (c.t || 0) - c.crewT < COL.DAY_TICKS) return 0;
    if (P.station) return (liveB(c, 'farm') || liveB(c, 'prod')) && stationPays(c, true) ? PRODK.CREW : 0;
    return Colony.live(c).some(b => b.off) ? 0 : Math.max(0, Colony.subCrew(c));
  }
  function crewCalls(me) {
    const out = [], put = (c, trader, station) => { const P = { col: c, trader, station }, n = crewEmpty(P); if (n >= 1) out.push({ sk: c.star + ':' + c.planet, star: c.star, planet: c.planet, n, col: c, station, own: trader != null && trader === me }); };
    for (const t of World.traderList()) if (t.station) { put(t.station, t.id, true); for (const k in t.station.npcSubs || {}) put(t.station.npcSubs[k], t.id); }
    for (const e of World.npcList()) for (const c of Object.values(subsOf(e) || {})) if (!c.station) put(c);
    return out;
  }
  const crewFood = (c, n) => Math.ceil(n * COL.DAY_TICKS * COL.FOOD_PER_POP * stDays(c, 'food'));
  const stockFood = (c, station) => station ? stationStock(c).food : (c.comp || {}).food1 || 0;   // что уже лежит на месте
  const crewFoodMin = n => n * COL.DAY_TICKS * COL.FOOD_PER_POP * PRODK.PAX_FOOD_DAYS;   // везём норму; меньше этого — не везём вовсе (мерка stationPays)
  const holdSpare = ship => Math.max(0, Ship.cargoRations(ship) - Ship.crew(ship) * CREW_KEEP * COL.DAY_TICKS);
  // сколько пищи ферма станции сделает из сырья на складе сверх суточного содержания построек
  function farmable(S) {
    if (!liveB(S, 'farm')) return 0;
    const up = {}; for (const b of S.buildings) if (!b.dead && (b.kind === 'prod' || b.kind === 'farm')) { const R = Colony.upkeepOf(COL_BUILDING[b.kind], b).raw; for (const k in R) up[k] = (up[k] || 0) + R[k]; }
    const c = Colony.compCost('food', 1), o = compOut('food', 1); return Math.max(0, Math.floor(Math.min(...Object.keys(c).map(k => ((S.stock[k] || 0) - (up[k] || 0)) * o / c[k]))));
  }
  // ПИЩА ВАХТЕ — И У ДРУГИХ КОЛОНИЙ (2026-12-24, станция #9): у колонии с людьми лишней пищи нет, а соседние вахты её продают — задание не бралось вовсе, и станция стояла
  // пустой при 900 тыс. крипты у хозяина. Продавцы — из памяти рынка (t.mem), дешёвые первыми; пища 2–3 ур. — в пайках (мерка buyRation).
  const foodIn = k => k === 'food' ? 1 : COL.DOME_MEAL[1].food / COL.DOME_MEAL[+k.slice(-1)].food;
  function foodShops(tbl, t, want, skip) {
    const out = []; let left = want, cost = 0;
    const L = Object.keys(t.mem).filter(k => k !== skip).map(k => { const [star, planet] = k.split(':').map(Number), Q = (t.mem[k].q || []).filter(q => /^food[23]?$/.test(q.key) && q.sellQty >= 1 && q.ask > 0);
      const qty = Q.reduce((a, q) => a + Math.floor(q.sellQty) * foodIn(q.key), 0), sum = Q.reduce((a, q) => a + Math.floor(q.sellQty) * q.ask, 0); return { star, planet, qty, unit: sum / qty }; })
      .filter(x => x.qty >= 1 && npcAt(x.star, x.planet) && canReach(tbl, t, x.star)).sort((a, b) => a.unit - b.unit);
    for (const x of L) { if (!(left >= 1)) break; const n = Math.min(left, x.qty); out.push({ star: x.star, planet: x.planet }); left -= n; cost += n * x.unit; }
    return { list: out, qty: want - Math.max(0, left), cost };
  }
  function bankCrewPick(tbl, t, now, ownOnly) {
    const ship = t.ship, gs = World.galaxy().stars, me = gs[ship.star], room = paxCap(shipDesign(ship)) - (ship.pax || 0), v = valueOfComp('food', 1); let best = null;
    for (const C of crewCalls(t.id)) {
      if (ownOnly && !C.own) continue;
      const c = crewClaims[C.sk]; if (c && c.by !== t.id && now < c.until || !canReach(tbl, t, C.star)) continue;
      const n = Math.min(C.n, room); let B = null;
      for (const e of World.npcList()) {
        const m = (t.mem[e.star + ':' + e.planet] || {}).pax; if (!m || !(m.qty >= n) || !canReach(tbl, t, e.star)) continue;
        const need = Math.max(0, crewFood(C.col, n) - stockFood(C.col, C.station)), got = Math.max(0, Colony.spareOf(e.col, 'food1')) + holdSpare(ship) + (C.station ? makeQty('food1') : 0), food = Math.min(need, got);
        const F = need - got >= 1 ? foodShops(tbl, t, Math.min(need - got, Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship)) / Colony.volOf('food1')), e.star + ':' + e.planet) : { list: [], qty: 0, cost: 0 };
        if (got + F.qty + (C.station ? farmable(C.col) : 0) < Math.min(need, crewFoodMin(n) - stockFood(C.col, C.station))) continue;
        const road = crewFee(tbl, t, { star: e.star, planet: e.planet }, C, n) + F.list.reduce((a, x) => a + crewFee(tbl, t, x, { star: e.star, planet: e.planet }, 0) / 2, 0), buy = n * m.ask + food * v + F.cost; if (!isFinite(road)) continue;   // заезд за пищей — дорога в один конец
        if (!B || buy + road < B.buy + B.road) B = { buy, road, shops: F.list, base: { star: e.star, planet: e.planet }, d: Math.hypot(gs[e.star].x - me.x, gs[e.star].y - me.y) };
      }
      if (!B) continue;
      const fee = C.own ? B.road : B.road + Math.max(TR.ARB_MIN, (B.buy + B.road) * (Colony.BANK_PAY - 1)), sc = fee / (1 + 10 * B.d);
      if (!best || sc > best.sc) best = { sc, fee, n, shops: B.shops, base: B.base, sub: { star: C.star, planet: C.planet }, sk: C.sk };
    }
    return best;
  }
  function crewStart(t, K, now) {
    crewClaims[K.sk] = { by: t.id, until: now + TR.CREW_MS }; bankCrew().take++;
    t.crewJob = { bank: true, base: K.base, sub: K.sub, t0: now, fee: K.fee, n: K.n, shops: K.shops, fb: 0, fs: 0 };
  }
  function bankCrewStep(tbl, t, surfaceOf, now) {
    const ship = t.ship, here = ship.star + ':' + ship.planet, J = t.crewJob, sk = J.sub.star + ':' + J.sub.planet, P = crewPlace(sk), base = npcAt(J.base.star, J.base.planet), Z = bankCrew();
    // сорвалось — пища, купленная за счёт банка, остаётся хозяину, деньги за неё возвращаются
    const drop = () => { if (J.fs > 0) { const back = Math.min(t.crypto, J.fs); t.crypto -= back; Z.sum -= back; } delete crewClaims[sk]; t.crewJob = null; Z.fail++; return null; };
    if (!P || !base || now - J.t0 > TR.CREW_MS) {
      if (J.took) { if (base) base.pop += ship.pax || 0; ship.pax = 0; const back = Math.min(t.crypto, J.adv || 0); t.crypto -= back; Z.sum -= back; }   // не довёз — аванс банку
      return drop();
    }
    if (!J.took) {
      if (!crewEmpty(P)) return drop();                       // люди уже есть — задание закрыто
      const need = Math.max(0, crewFood(P.col, J.n) - stockFood(P.col, P.station));
      while ((J.shops || []).length) {                        // сначала — за пищей, платит банк
        const x = J.shops[0], C0 = ship.cargo = ship.cargo || {};
        if (here !== x.star + ':' + x.planet) { flyTo(tbl, t, x, now, 'за пищей для вахты по заданию банка'); return true; }
        J.shops.shift(); const e = marketAt(x.star, x.planet, t), sf = e && surfaceOf(x.star, x.planet), was = C0.food || 0; if (!sf) continue;
        { const sm = buyRation(e, sf, ship, need - J.fb, () => Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship)), { get: () => Infinity, set: () => {}, owner: trOwner(t) }); J.fs += sm; Z.sum += sm; }
        J.fb += (ship.cargo.food || 0) - was;
      }
      if (here !== J.base.star + ':' + J.base.planet) { flyTo(tbl, t, J.base, now, 'взять вахту по заданию банка'); return true; }
      const v = valueOfComp('food', 1), room = Math.floor(Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship)) / Colony.volOf('food1'));
      const shop = Math.min(need, J.fb || 0, (ship.cargo || {}).food || 0), fromBase = Math.max(0, Math.min(need - shop, room, Math.floor(Colony.spareOf(base, 'food1')))), own = Math.max(0, Math.min(need - shop - fromBase, Math.floor(holdSpare(ship) - shop))), food = shop + fromBase + own;
      const fromEx = P.station ? Math.min(need - food, makeQty('food1')) : 0; if (food + fromEx + (P.station ? farmable(P.col) : 0) < Math.min(need, crewFoodMin(J.n) - stockFood(P.col, P.station))) return drop();
      let paid = 0; const r = Colony.sellPax(base, surfaceOf(J.base.star, J.base.planet), ship, J.n, { get: () => Infinity, set: () => {} }); if (!r.qty) return drop();
      paid = r.sum + (fromBase + own) * v;
      if (fromEx >= 1) { const m = makeBuy({ get: () => Infinity, set: () => {} }, 'food1', fromEx); if (m.qty) { Colony.add(P.col.comp = P.col.comp || {}, 'food1', m.qty); Z.sum += m.sum; Z.food += m.qty; } }   // за счёт банка, сразу на станцию
      if (fromBase > 0) { base.comp.food1 -= fromBase; base.crypto = (base.crypto || 0) + fromBase * v; Colony.add(ship.cargo = ship.cargo || {}, 'food', fromBase); }
      if (own > 0) t.crypto += own * v;                       // свой паёк банк покупает по той же цене
      J.took = 1; J.food = food; J.adv = paid; Z.sum += paid;
      flyTo(tbl, t, J.sub, now, 'везти вахту по заданию банка'); return true;
    }
    if (here !== sk) { flyTo(tbl, t, J.sub, now, 'везти вахту по заданию банка'); return true; }
    const c = P.col, n = Math.floor(ship.pax || 0), f = Ship.unloadOne(ship, c, 'food', Math.min(J.food, (ship.cargo || {}).food || 0)).got;
    c.pop = (c.pop || 0) + n; ship.pax = 0; c.crewT = c.t || 0; t.crypto += J.fee;
    Z.done++; Z.people += n; Z.food += f; Z.sum += J.fee; Z.pay += J.fee;
    Colony.note(c, 'Задание банка: прибыла вахта ' + n + ', пищи ' + Math.round(f));
    t.stats = t.stats || {}; t.stats.bank = (t.stats.bank || 0) + J.fee; t.stats.crewBank = (t.stats.crewBank || 0) + 1;
    delete crewClaims[sk]; t.crewJob = null; return null;
  }
  function crewStep(tbl, t, surfaceOf, now) {
    if (t.crewJob && t.crewJob.bank) return bankCrewStep(tbl, t, surfaceOf, now);
    const ship = t.ship, here = ship.star + ':' + ship.planet;
    let J = t.crewJob;
    if (J) {
      const sk = J.sub.star + ':' + J.sub.planet, base = npcAt(J.base.star, J.base.planet);
      const sub = (World.npcList().map(e => subsOf(e)[sk]).find(Boolean)) || null;   // субколония без жителей — не рынок (dead), но цель задания
      if (!base || !sub || now - J.t0 > TR.CREW_MS) { if (ship.pax >= 1 && base) { base.pop += ship.pax; ship.pax = 0; } delete crewClaims[sk]; t.crewJob = null; return null; }
      if (J.took && ship.pax >= 1) {
        if (here !== sk) { flyTo(tbl, t, J.sub, now, 'везти вахту в субколонию'); return true; }
        const r = Colony.crewDeliver(sub, ship, base, J.fee || 0, trPurse(t));
        if (r.qty) { t.stats = t.stats || {}; t.stats.crewN = (t.stats.crewN || 0) + 1; t.stats.crewPeople = (t.stats.crewPeople || 0) + r.qty; t.stats.crewPaid = (t.stats.crewPaid || 0) + (r.pay || 0); }
        delete crewClaims[sk]; t.crewJob = null; return null;
      }
      if (!J.took) {
        if (here !== J.base.star + ':' + J.base.planet) { flyTo(tbl, t, J.base, now, 'взять вахту для субколонии'); return true; }
        const r = Colony.crewTake(base, surfaceOf(J.base.star, J.base.planet), ship, sub, J.fee);
        if (r.qty) { J.took = 1; { flyTo(tbl, t, J.sub, now, 'везти вахту в субколонию'); return true; } }
      }
      delete crewClaims[sk]; t.crewJob = null; return null;
    }
    if ((ship.pax || 0) >= 1 || t.plan || !(paxCap(shipDesign(ship)) >= 1)) return null;
    const gs = World.galaxy().stars, me = gs[ship.star]; let best = null;
    for (const e of World.npcList()) {
      for (const [sk, sub] of Object.entries(subsOf(e) || {})) {
        const c = crewClaims[sk]; if (c && c.by !== t.id && now < c.until) continue;
        const [s2, p2] = sk.split(':').map(Number);
        if (!canReach(tbl, t, e.star) || !canReach(tbl, t, s2)) continue;
        const T0 = Colony.crewTask(e.col, sub, surfaceOf(e.star, e.planet)); if (!T0) continue;
        const fee = crewFee(tbl, t, { star: e.star, planet: e.planet }, { star: s2, planet: p2 }, T0.n);
        const T = Colony.crewTask(e.col, sub, surfaceOf(e.star, e.planet), fee); if (!T) continue;   // база должна суметь заплатить
        const d = Math.hypot(gs[e.star].x - me.x, gs[e.star].y - me.y), sc = fee / (1 + 10 * d);
        if (!best || sc > best.sc) best = { sc, fee, base: { star: e.star, planet: e.planet }, sub: { star: s2, planet: p2 }, sk };
      }
    }
    const K = bankCrewPick(tbl, t, now); if (K && (!best || K.sc > best.sc)) best = Object.assign(K, { bank: true });
    if (!best) return null;
    if (best.bank) { crewStart(t, best, now); return bankCrewStep(tbl, t, surfaceOf, now); }
    crewClaims[best.sk] = { by: t.id, until: now + TR.CREW_MS };
    t.crewJob = { base: best.base, sub: best.sub, t0: now, fee: best.fee };
    return crewStep(tbl, t, surfaceOf, now);
  }
  // На станции: высадить вахту, сдать припасы, построить производство, выбрать заказ.
  // ПАЁК КОРАБЛЯ СО СТАНЦИИ — ОДНА МЕРКА НА «ВЗЯТЬ» И «ОСТАВИТЬ СЕБЕ» (2026-12-18): stationSupply грузил 30 суток, atStation тут же
  // выгружал всё сверх 10 — каждая посадка переводила пищу фермы на склад, и ферма делала её заново.
  const rationOf = (ship, near) => foodLoad(ship, Ship.crew(ship) * (near ? TR.FOOD_DAYS : TRADER_FOOD_DAYS) * COL.DAY_TICKS);
  function atStation(tbl, t, S, surf, now) {
    const ship = t.ship, C = ship.cargo || {}, own = rationOf(ship, t.near);
    // привезли — высаживаем всегда (вопрос пользователя 2026-12-14: «зачем тогда было покупать, если не высадить?»): проверка
    // «станция оплатит и прокормит» стоит на ПОКУПКЕ (stationNeed), а на борту колонисты только едят ЖО корабля
    if (ship.pax > 0 && !t.crewJob) { S.pop = (S.pop || 0) + ship.pax; Colony.note(S, 'Вахта прибыла: ' + ship.pax); ship.pax = 0; }
    if (t.extra && t.extra[ship.id + ':food'] && !(t.plan && t.plan.key === 'food')) t.extra[ship.id + ':food'] = 0;   // рейс с пищей кончился — остаток станции
    { const g = t.plan && t.plan.key === 'food' ? (t.extra || {})[ship.id + ':food'] || 0 : 0; if ((C.food || 0) > own + g) Ship.unloadOne(ship, S, 'food', C.food - own - g); }
    // ПАЁК ГОЛОДНОЙ ВАХТЕ (слово пользователя 2026-12-24: «Да, отдавать»): своей фермы нет или пищи у людей меньше суток (ферма стоит без сырья) — баржа
    // делится пайком сверх 3 суток своему экипажу, до нормы запаса вахты.
    const own3 = Ship.crew(ship) * CREW_KEEP * COL.DAY_TICKS, vNeed = (S.pop || 0) * COL.DAY_TICKS * stDays(S, 'food') - stationStock(S).food;
    if ((!liveB(S, 'farm') || hungryS(S)) && vNeed > 0 && (C.food || 0) > own3) Ship.unloadOne(ship, S, 'food', Math.min(vNeed, C.food - own3));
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
  // БУРЫ ИЗ СУТОЧНОЙ ПЛАТЫ ('dry') — ТОЛЬКО КРИТИЧЕСКАЯ ПАРТИЯ (ROUTE.DRILL_KEEP_CRIT), чтобы корабль начал копать (бур 7 реголита
  // даёт съём ≈ 20); остальное — сверх платы ('all'). Станция #9 сделала из платы 200 буров и через полсуток распустила вахту.
  const DRY_DRILLS = typeof ROUTE !== 'undefined' ? ROUTE.DRILL_KEEP_CRIT : 40;
  function stationOrder(t, S, surf) {
    const can = mat => { const mix = Colony.compCost(mat, 1); return Object.keys(mix).every(k => ((S.stock || {})[k] || 0) + ((S.comp || {})[k] || 0) >= mix[k]); };
    const have = stationStock(S), rate = stationRate(S);
    // ГЕНЕРАТОРА НА СТАНЦИИ НЕТ (слово пользователя: «производство сначала, а не генератор») — батареи делает производство,
    // это единственное отличие от колонии; остальное — заказ производству колонии (Colony.autoOrder: содержание, буры флоту,
    // запас, цель стройки), сырьё — из очередей самого заказа.
    if (surf) {
      if (have.energy < rate.energy * PRODK.LOW && can('energy')) return { kind: 'comp', mat: 'energy', tier: 1, queue: 'all' };
      const o = Colony.autoOrder(S, surf);
      // буры — из всего склада сверх суточной платы ('all'): шахт у станции нет, водород лежит в брони содержания (её батареи
      // станция делает сама), и заказ очередью «буры и энергоносители» стоял — снабженец ждал буров, буры ждали водорода
      // корабли станции без буров — и из суточной платы ('dry'): бур — единственный путь к сырью, которым она платится
      const dryShip = (S.fleet || []).some(sh => !sh.dead && Ship.hasMiner(sh) && !(((sh.cargo || {}).equip1 || 0) >= 1)) && ((S.comp || {}).equip1 || 0) < DRY_DRILLS;
      if (o && o.drill) { o.queue = dryShip ? 'dry' : 'all'; if (dryShip) o.until = DRY_DRILLS; }
      if (o && o.kind !== 'idle') return o;
      return { kind: 'idle' };   // своего заказа нет — батареи (stBatt) и товар из излишка (sellMake), как у колонии
    }
    // батареи на сутки — первыми (без них стоит всё), потом пища вахте, потом батареи до PRODK.LOW суток: батареи вперёд пищи
    // выпивали всю воду, и вахта гибла с тремя сотнями батарей на складе (2026-12-13)
    if (have.energy < rate.energy && can('energy')) return { kind: 'comp', mat: 'energy', tier: 1, queue: 'all' };
    // БУРЫ КОРАБЛЯМ — СРАЗУ ЗА БАТАРЕЯМИ НА СУТКИ: корабль без буров не копает, станции не везут ни воды, ни водорода, и
    // станция встаёт вслед за ним (2026-12-13: 10 суток — у 11 торговцев из 12 корабли стояли «нет буров»)
    { const ships = slotsOf(t).map(s => s.ship), dry = ships.filter(sh => !(((sh.cargo || {}).equip1 || 0) >= 1)).length;
      if (dry && ((S.comp || {}).equip1 || 0) < dry * TR.DRILLS && can('equip')) return { kind: 'comp', mat: 'equip', tier: 1, queue: ((S.comp || {}).equip1 || 0) < DRY_DRILLS ? 'dry' : 'all', until: DRY_DRILLS }; }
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
    const CC = S.comp = S.comp || {}, K = stationKeep(t);
    // вахта станции — первая: корабль берёт пищу только сверх её запаса на PRODK.DAYS суток (иначе прилетевшая баржа
    // забирала всю пищу пайком на месяц, и вахта гибла на 2–4-е сутки при работающем производстве, 2026-12-13)
    const shiftKeep = shiftFood(S);   // пища вахты — одна мерка с кормлением кораблей (2026-12-15)
    const fw = Math.floor(Math.min(Math.max(0, (CC.food1 || 0) - shiftKeep), rationOf(ship, near) - Ship.cargoRations(ship)));
    if (fw > 0) { CC.food1 -= fw; Colony.add(ship.cargo, 'food', fw); t.stats = t.stats || {}; t.stats.ownFood = (t.stats.ownFood || 0) + fw; }
    const dw = tradeShip(t, ship) ? 0 : Math.floor(Math.min(CC.equip1 || 0, drillsFor(ship) - ((ship.cargo || {}).equip1 || 0)));   // торговому буры не нужны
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
      S.comp.food1 = (S.comp.food1 || 0) + PRODK.CREW * COL.DAY_TICKS * PRODK.START_DAYS;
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
  // Склад станции почти полон — сырьё, которое станции не нужно и которого никто из знакомых колоний не берёт, — лотом на биржу (выброса нет, слово пользователя 2026-12-22: «все лишнее свозится
  // на станции»; лоты — мировая биржа, места на станции не занимают).
  function stationTidy(t, S) {
    if (Colony.roomLeft(S) >= PRODK.ROOM) return;
    const want = stationWantRaw(t, true), bid = bestBid(t, null); let n = 0;
    if (liveB(S, 'farm')) for (const k in Colony.compCost('food', 1)) want[k] = Math.max(want[k] || 0, 1);   // сырьё пищи ферма переработает (2026-12-14)
    for (const k of Object.keys(S.stock || {})) if (!(want[k] > 0) && !(bid[k] > 0) && S.stock[k] >= 1) { const L = exList(trOwner(t), t.id, k, S.stock[k], exMean(k) || RESOURCE_VALUE[k] || 0, nowEx()); if (L) { n += L.qty; S.stock[k] -= L.qty; } }
    if (n) { Colony.note(S, 'Склад станции: на биржу лотом ' + Math.round(n) + ' ненужного сырья'); t.stats = t.stats || {}; t.stats.tidy = (t.stats.tidy || 0) + n; }
  }
  // Ферма станции держит пищу 1 ур. на бронь и на продажу (вдвое — допущение): тот же «заказ на развитие» (col.devWant),
  // что у колоний, — своих правил фермы нет. Обновляется на каждом шаге станции (заказ живёт двое суток).
  function stationFarm(t, S) {
    if (!liveB(S, 'farm')) return;
    const K = stationKeep(t).food1;
    // + паёк на дорогу угнанному кораблю, который ждёт выкупа (ransomStep, 2026-12-19): станция заказать его не умела, и баржа стояла у неё 18 суток
    const rw = S.ransomWant, rf = rw && (S.t || 0) - (rw.t || 0) <= COL.DAY_TICKS ? rw.food : 0;
    S.farmWant = { t: S.t || 0, food1: 2 * K + rf }; delete S.devWant;   // заказ ферме, а не бронь: двойной паёк на 30 суток делал бронь больше склада (2026-12-25)
    // ПАЁК КОРАБЛЕЙ В СОДЕРЖАНИИ — ТОЙ ЖЕ МЕРКОЙ, ЧТО ПИЩА ВАХТЫ (экипажи × сутки × срок риска): полный паёк торговца (30 суток,
    // stationKeep) в очереди содержания — 20 тыс. реголита, станция скупала его через торговца, деньги торговцев за 3 суток
    // таяли до нуля, производству не хватало реголита на содержание (повтор шага 0→5, 2026-12-15). Остальное — заказ фермы (devWant).
    const ships = slotsOf(t).map(x => x.ship).concat((S.fleet || []).filter(x => !x.dead));
    S.rationWant = Math.max(0, ships.reduce((a, sh) => a + Ship.crew(sh), 0) * COL.FOOD_PER_POP * COL.DAY_TICKS - (Colony.lineUpkeep(S).food1 || 0)) * stDays(S, 'food');   // экипажи маршрутов — уже в содержании (lineUpkeep)
  }
  // Корабль снабжения — во флот станции (S.fleet), как корабль колонии: из слотов торговца он уходит (слово пользователя
  // 2026-12-13: «баржа торговая, клипер снабженец… работать как снабженец колонии постоянно по маршруту»).
  function stationFleet(t, S) {
    S.fleet = S.fleet || []; S.nextShip = S.nextShip || 1;
    if (t.ship2 && !t.ship2.dead) {
      const sh = t.ship2;
      if (!(t.job2 && t.job2.kind === 'fly' && t.job2.until > (sh.at || 0))) { sh.star = S.star; sh.planet = S.planet; }
      else { sh.star = t.job2.to.star; sh.planet = t.job2.to.planet; }
      sh.landed = true; sh.mine = null; sh.route = null; delete sh.anchor;   // дальше — маршрутами станции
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
  // ВАХТЫ СТАНЦИИ (слово пользователя 2026-12-24: «шахты под воду пусть ставят лучше торговцы с вахтой, они им нужней, а реголит будут покупать»; «всё, что
  // нужно станциям из критического, должны делать торговцы, а не колонии»). Критичное — сырьё суточного расхода станции (lineDay). Подвоз своих
  // маршрутов его не покрывает и на бирже суток расхода нет — станция копит набор вахты (Colony.queueNeeds, S.digNeed), корабль её маршрута ставит шахту
  // тем же путём, что корабли колоний (Routes.lineLoop → Colony.subPlan). Реголит — только покупкой. Вода первой: на ней батареи, пища и питьё;
  // прочее — чего осталось на меньше суток. Одна вахта за раз, следующая — через сутки, когда виден подвоз прошлой. Планета с сырьём уже под своей
  // вахтой — ей ещё одна шахта на лучший свободный гекс (набор и рабочего везёт тот же корабль: subAsk, subCrew).
  function stationDig(t, S, surfaceOf) {
    const day = S.lineDay || {}, rate = k => Object.values(S.lines || {}).reduce((a, x) => a + ((x.rate || {})[k] || 0), 0), subs = S.npcSubs || {}, was = S.digNeed;
    for (const k in subs) if (!Colony.live(subs[k]).length && !(subs[k].pendingKit || []).length) { delete subs[k]; S.subs = (S.subs || []).filter(x => x.star + ':' + x.planet !== k); if (S.subReq) delete S.subReq[k]; }   // разобранная за долги — место свободно
    S.digNeed = null;
    // сначала сама станция: люди сыты на срок запаса и сверх того есть провизия новой вахте (проверка с пустого старта: набор вахты забирал пищу у станций,
    // где её меньше суток, — пять станций из 12 вымерли)
    if (!liveB(S, 'prod') || !liveB(S, 'farm') || !(S.pop > 0) || Colony.digSpare(S, 'food1') < Colony.SUB.DAYS * COL.DAY_TICKS) return;
    if (S.digT != null && S.t - S.digT < COL.DAY_TICKS || Object.values(subs).some(c => (c.pendingKit || []).length)) return;
    const left = k => (S.stock[k] || 0) / Math.max(1e-9, day[k]), first = k => k === 'water' ? -2 : was && was.key === k ? -1 : left(k);
    // СПОСОБ ВЫБИРАЕТ ОБЩАЯ РАЗВИЛКА КОЛОНИИ (Colony.rawFork: свободный снабженец, остановка в круге, вахта, ещё шахта вахте, корабль, заказ): здесь — только «вахта» и «ещё шахта»
    const pick = k => { const p = Colony.rawPickOf(S, k); return p && !p.done && (p.how === 'sub' || p.how === 'grow') ? p : null; };
    const list = Object.keys(day).filter(k => k !== 'regolith' && day[k] > 0 && rate(k) < day[k] && (pick(k) || !Colony.rawPickOf(S, k) && was && was.key === k)).sort((a, b) => first(a) - first(b));
    for (const key of list) {
      const P = pick(key), tg = P ? P.tg || { star: P.star, planet: P.planet, name: P.name } : was.tg, c = subs[tg.star + ':' + tg.planet];
      if (!c) { if (Colony.mineForeign(trOwner(t), tg.star, tg.planet)) continue; S.digNeed = { key, tg }; return; }
      const sf = surfaceOf(tg.star, tg.planet); if (!sf) continue;
      let best = null;
      for (const h of sf.hexes) { if (!((h.res[key] || 0) > 0) || c.buildings.some(b => !b.dead && b.q === h.q && b.r === h.r) || best && best.h.res[key] >= h.res[key]) continue;
        const kind = Object.keys(COL_MINES).find(m => mineKeys(m, h).includes(key)); if (kind) best = { h, kind }; }
      if (!best) continue;
      const site = { kind: best.kind, q: best.h.q, r: best.h.r }, cost = (Colony.buildCost(COL_BUILDING[best.kind], 1) || {}).raw || {};
      S.digNeed = { key, tg: Object.assign({}, tg, { q: site.q, r: site.r, mine: site.kind }), add: true };
      const op = (S.queues || {}).outpost || {};
      if (was && was.add && was.key === key && Object.keys(cost).every(k => (op[k] || 0) >= cost[k])) {   // набор собран — заказ вахте, корабль отвезёт
        c.pendingKit = [site]; if (!(c.want || []).includes(key)) c.want = (c.want || []).concat(key);
        if (P) P.done = true; S.digT = S.t; S.digNeed = null; Colony.note(S, 'Вахте ' + (tg.name || '') + ' — ещё одна шахта: ' + key);
      }
      return;
    }
  }
  // ЛЕСТНИЦА МОДУЛЕЙ СТАНЦИИ — в очередь стройки станции (S.pendingKit), строит её стройка колонии (Colony.stationAuto:
  // руки вахты и материалы со склада). Цель — stationGoal (ступень 1: производство, ферма; ещё ферма при упоре в мощность).
  // ТРЮМ, КОГДА СКЛАД ЗАБИТ (слово пользователя 2026-12-13): склад станции занят больше HOLD_AT — в очередь трюм (одна палуба,
  // +10 000), раньше следующей ступени лестницы. ДОПУЩЕНИЕ: HOLD_AT = 0,85 — как «склад полон» у колонии с запасом на подвоз.
  const HOLD_AT = Colony.HOLD_AT;
  // КУПОЛ СТАНЦИИ ОКУПАЕТСЯ? (слово пользователя 2026-12-15: «станция и купол может построить, если может отбить его»; «и население
  // будет расти»): выгода в сутки = траты на покупных вахтёров (по факту: S.paxCost за прожитые сутки) + прирост жителей в куполе по
  // цене колониста (рост сытого купола domeRates × тактов, не больше вместимости за срок) − содержание купола; окупает цену купола
  // за TRADE.PAYBACK_DAYS — та же мерка, что у трат колонии. Флаг S.domePays читает milestoneNow (colony.js).
  function domePays(S, surf) {
    if (liveB(S, 'dome')) return true;
    const B = COL_BUILDING.dome, bc = Colony.buildCost(B, 1), val = (o, isComp) => Object.keys(o || {}).reduce((a, k) => a + (o[k] || 0) * (isComp ? valueOfComp(k.slice(0, -1), +k.slice(-1)) : (RESOURCE_VALUE[k] || 0)), 0);
    const cost = val(bc.raw) + val(bc.comp, true);
    const U = Colony.upkeepOf(B, { lvl: 1 }), upDay = val(U.raw) + Object.keys(U.comp || {}).reduce((a, m) => a + U.comp[m] * valueOfComp(m, U.tier || 1), 0);
    const P = Colony.TRADE.PAYBACK_DAYS, days = Math.max(1, ((S.t || 0) - (S.born || 0)) / COL.DAY_TICKS);
    // цена колониста — своих покупок, а пока их нет — средняя цена колонистов на биржах из памяти торговца
    const tr = World.traderList().find(x => x.station === S), asks = tr ? Object.values(tr.mem || {}).map(m => m.pax && m.pax.ask).filter(v => v > 0) : [];
    const crewDay = (S.paxCost || 0) / days, each = S.paxN > 0 ? S.paxCost / S.paxN : asks.length ? asks.reduce((a, v) => a + v, 0) / asks.length : 0;
    let grow = 0; try { grow = Math.max(0, Colony.domeRates(S, surf).grow1) * COL.DAY_TICKS; } catch (e) { grow = 0; }
    const growDay = Math.min(grow, COL.DOME_CAP / P) * each;
    S.domeEcon = { cost: Math.round(cost), crewDay: Math.round(crewDay), growDay: Math.round(growDay), upDay: Math.round(upDay) };
    return (crewDay + growDay - upDay) * P >= cost;
  }
  function stationLadder(S, surf) {
    S.domePays = domePays(S, surf);
    if (!liveB(S, 'prod') && (S.pendingKit || []).some(x => x.kind === 'hold')) S.pendingKit = S.pendingKit.filter(x => x.kind !== 'hold');   // производство снесли — трюм ждать нечем
    // только при живом производстве: компоненты трюма делает оно, а без него трюм вставал первым в очередь навсегда и
    // заслонял саму ступень «производство» (проверка 2026-12-13: 12 из 12 трюмов в очереди, ни одного построенного)
    if (liveB(S, 'prod') && Colony.used(S) > HOLD_AT * Colony.capacity(S) && !(S.pendingKit || []).some(x => x.kind === 'hold')) {
      // палуба — по МЕСТУ: компонентов на трюм ещё может не быть, их закажет производство станции (цель стройки — buildGoal)
      const h = surf.hexes.find(h => { const e = Colony.canBuild(S, 'hold', h, false, null, surf); return !e || /^мало |^нет /.test(e); });
      if (h) { S.pendingKit = [{ kind: 'hold', q: h.q, r: h.r }].concat(S.pendingKit || []); Colony.note(S, 'В очередь стройки: трюм станции — склад забит'); return; }
    }
    let g = stationGoal(S), fromMs = false;
    // ВЕХИ СТАНЦИИ (ступени 2–4, Colony.milestoneNow — STATION_MILESTONES): после автономности (производство и ферма стоят,
    // ступень 1 ничего не просит). Новое здание — в очередь стройки, как ступень 1; улучшение — цель стройки (upGoal: под неё
    // производство заказывает компоненты, биржа просит недостачу — prices «спрос под план»), собрано — улучшаем.
    if (!g && liveB(S, 'prod') && liveB(S, 'farm')) {
      const M = Colony.milestoneNow(S), free = !(S.pendingKit || []).length;
      if (M && M.of) {   // улучшение исполняет стройка станции (Colony.stationAuto) — теми же проверками, что колония
        if ((S.sites || []).some(x => x.upgrade)) return;
        S.upGoal = { kind: M.kind, lvl: M.lvl }; if (free) S.buildGoal = M.kind; return;
      }
      if (S.upGoal) { delete S.upGoal; delete S.upStock; if (free && S.buildGoal && !S.buildGoal.startsWith('ship')) S.buildGoal = null; }
      if (M && free) { g = M.kind; fromMs = true; }
    }
    if (!g || (S.pendingKit || []).some(x => x.kind === g)) return;
    // веха — в очередь и без материалов (под неё закажет производство и биржа), ступень 1 — когда можно строить сразу
    const h = surf.hexes.find(h => { const e = Colony.canBuild(S, g, h, false, null, surf); return !e || fromMs && /^мало |^нет /.test(e); }); if (!h) { if (fromMs) S.msWhy = COL_BUILDING[g].name + ': нет места'; return; }
    S.pendingKit = (S.pendingKit || []).concat([{ kind: g, q: h.q, r: h.r }]);
    Colony.note(S, 'В очередь стройки: ' + COL_BUILDING[g].name.toLowerCase());
  }
  // ИЗЛИШЕК СКЛАДА СТАНЦИИ — НА ПРОДАЖУ (слово пользователя 2026-12-13: «торговый корабль должен сбывать излишки на складе
  // куда-то — какой смысл их там копить»): сырьё сверх того, что станция держит, — та же мерка, что у маршрута колонии
  // («склад полон» = срок по риску × суточная нужда, col.lineDay), плюс сырьё на модуль в очереди стройки и бронь содержания.
  function stationSurplus(S) {
    const keep = {};   // срок запаса — по риску, как у колонии (Colony.riskDays)
    // Расход меряется как бронь колонии (reserveRaw: сутки × (1 + срок риска)): содержание платится раз в сутки целиком, и при
    // сроке риска в часы (сырьё подвозит маршрут) бронь была меньше одного платежа — баржа увозила осмирид содержания на продажу,
    // и на вторые сутки вахту распускали (разбор 2026-12-15).
    const rk = k => (Colony.riskDays ? Colony.riskDays(S, k) : 10);
    for (const r of RAW_ALL) { const v = Colony.reserveRaw(S, r.key); if (v > 0) keep[r.key] = v; }   // бронь колонии
    // И СЫРЬЁ НА СВОЙ РАСХОД — пищу вахте и экипажам, батареи, буры (stationUse, тот же расчёт, что нужды станции; 2026-12-14:
    // воду и реголит фермы корабль увозил как излишек, и на 11 станциях из 12 лежало что-то одно — ферма стояла, вахты не было)
    { const use = stationUse(S); for (const k in use) keep[k] = Math.max(keep[k] || 0, use[k] * rk(k)); }
    const it = (S.pendingKit || [])[0];
    if (it) for (const [k, n] of Object.entries(Colony.buildCost(COL_BUILDING[it.kind], 1).raw || {})) keep[k] = (keep[k] || 0) + n;
    // НАБОР СТРОЙКИ — НЕ ИЗЛИШЕК (2026-12-18): очередь стройки берёт BUILD_SHARE остатка (allocate), поэтому полной она бывает при
    // запасе «очереди выше + набор ÷ BUILD_SHARE» — столько станция и просит (Colony.needs). Без этого станция #10 каждый час
    // выставляла осмирид стройки лотом и на следующий выкупала обратно с комиссией.
    { const Q = (S.queues || {}).need || {}; for (const k in Q.build || {}) if (Q.build[k] > 0)
      keep[k] = Math.max(keep[k] || 0, ['upkeep', 'energy', 'subs', 'reserve'].reduce((a, q) => a + ((Q[q] || {})[k] || 0), 0) + Q.build[k] / Colony.TRADE.BUILD_SHARE);
      for (const k in digRaw(S)) keep[k] = Math.max(keep[k] || 0, ['upkeep', 'energy', 'subs', 'reserve'].reduce((a, q) => a + ((Q[q] || {})[k] || 0), 0));
      const U = upKeep(S); for (const k in U) keep[k] = Math.max(keep[k] || 0, ['upkeep', 'energy', 'subs', 'reserve'].reduce((a, q) => a + ((Q[q] || {})[k] || 0), 0) + U[k] + ((Q.build || {})[k] || 0)); }
    // ЧТО СТАНЦИЯ ПРОСИТ, ТО НЕ ИЗЛИШЕК (прогон 2026-12-18): просьбы (stationNeedRaw, stationWantRaw) меряются сырьём рецептов и
    // запасом, а бронь излишка — только расходом. Станция заказывала сырьё у банка и через час отдавала его же в заказ другой
    // станции: 12 станций гоняли по кругу 2,3 млн криолёда, банк выплатил 193 млн. Мерка одна: просит — не отдаёт вовсе, не просит —
    // отдаёт только сверх того же полного запаса (stationWantRaw full).
    const t = World.traderList().find(x => x.station === S), ask = t ? stationNeedRaw(t) : {}, full = t ? stationWantRaw(t, true) : {};
    for (const k in full) keep[k] = Math.max(keep[k] || 0, full[k]);
    { const use = stationUse(S), sh = stationShare(S, Object.keys(keep).reduce((o, k) => (o[k] = Math.max(0, keep[k] - ((S.stock || {})[k] || 0)), o), {}), use); if (sh) { const U = upKeep(S); for (const k in keep) if (use[k] > 0) keep[k] = Math.min(keep[k], Math.max(sh(k), U[k] || 0)); } }
    for (const k in ask) if (ask[k] >= 1) keep[k] = Infinity;
    const out = {};
    for (const k in S.stock || {}) { const n = Math.floor((S.stock[k] || 0) - (keep[k] || 0)); if (n >= 1) out[k] = n; }
    return out;
  }
  // ПРЕДЕЛЫ БИРЖИ СТАНЦИИ (ТЗ §8.38 «Биржа станции»): продаёт только излишек (stationSurplus — сырьё; компоненты сверх брони
  // stationKeep и компонентов модуля в очереди), покупает только на деньги сверх пайка флота и вахты (keepOf). Мерки — те
  // же, по которым торговец сам забирает излишек со станции; новых брони и порогов нет.

  // ---------- ОБЩАЯ БИРЖА ТОРГОВЫХ СТАНЦИЙ (План «Общая биржа…», слова пользователя 2026-12-16) ----------
  // «Общую биржу и бесконечный склад для всех торговых станций… каждая партия — единый лот с возможностью частичного выкупа»;
  // «товар нужно физически привезти на станцию; продавец выставляет цену; покупатель может купить этот товар на любой торговой
  // станции по заданной цене плюс комиссия станции в 10 процентов пополам между владельцами станций»; «при выставлении товара
  // продавец сравнивает свою среднюю цену на единицу с тем же товаром на бирже и усредняет свою желаемую цену со средней ценой
  // по бирже». Лот: { id, owner (кому деньги), st (торговец-владелец станции выставления), key, qty, price, t }. Склад общий:
  // выставленное на одной станции выкупается на любой, места на складе станции не занимает. Комиссия — сверх цены лота:
  // половина владельцу станции выставления, половина — станции выкупа.
  const EX = { FEE: 0.10 };
  // КОМИССИЯ БИРЖИ — У КАЖДОЙ СТАНЦИИ СВОЯ ПОЛОВИНА: станции лота и станции выкупа (at); у пиратской она двойная (слово пользователя 2026-12-31): обычная сделка 10 %,
  // одна из станций пиратская — 15 %, обе — 20 %. Без at — выкуп на торговой станции (расчёты NPC: они покупают там)
  const feeAt = st => EX.FEE / 2 * (String(st).startsWith('pirate:') ? 2 : 1), feeOf = (L, at) => feeAt(L.st) + feeAt(at), lotUnit = (L, at) => L.price * (1 + feeOf(L, at));
  const feePay = (L, v, at) => { for (const st of [L.st, at]) { const P = stOwnerPurse(st); if (P) P.set(P.get() + v * feeAt(st)); } return v * feeOf(L, at); };
  let exLocal = null;
  const exch = () => (typeof World.exchange === 'function' ? World.exchange() : (exLocal = exLocal || {}));
  const exLots = () => { const X = exch(); X.lots = X.lots || []; return X.lots; };
  function exStats() { const X = exch(); return (X.stats = X.stats || { listed: 0, listedQty: 0, deals: 0, qty: 0, sum: 0, fee: 0, consign: 0, consignFee: 0, take: 0 }); }
  // Кошелёк по хозяину: 'trader:<id>' — торговец, 'npc:<звезда>' — колония NPC (её кошелёк — col.crypto).
  function ownerPurse(owner) {
    const o = String(owner || '');
    if (o === Colony.me()) return { get: () => World.crypto || 0, set: v => { World.crypto = v; } };
    if (Colony.isHuman(o)) return World.purseOf ? World.purseOf(o) : null;   // лот другого игрока сетевой игры — кошелёк даёт сервер   // лот игрока (js/exchange-ui.js): без этого деньги за него пропадали
    for (const t of World.traderList()) if (trOwner(t) === o || 'trader:' + t.id === o) return trPurse(t);
    if (o.startsWith('pirate:') && World.pirateList) { const p = World.pirateList().find(x => x.id === o); if (p && !(p.ship && p.ship.dead)) { const c = Free.baseCol(p); return { get: () => c.crypto || 0, set: v => { c.crypto = v; } }; } }   // лоты пиратской станции (пища её ферм)
    if (o.startsWith('free:') && World.freeList) { const b = World.freeList().find(x => 'free:' + x.id === o); if (b) return { get: () => b.crypto || 0, set: v => { b.crypto = v; } }; }   // вольный (автобот)
    for (const e of World.npcList()) if (e.col && World.npcKey(e) === o) { const c = e.col; return { get: () => c.crypto || 0, set: v => { c.crypto = v; } }; }
    return null;
  }
  // пиратская станция — та же площадка биржи: доля комиссии идёт в её казну
  const stOwnerPurse = tid => { const t = World.traderList().find(x => x.id === tid); if (t) return trPurse(t); const p = (World.pirateList ? World.pirateList() : []).find(x => x.id === tid); if (!p || p.ship && p.ship.dead) return null;
    const c = Free.baseCol(p); return { get: () => c.crypto || 0, set: v => { c.crypto = v; } }; };
  function exAvg(key) {
    let q = 0, v = 0; for (const L of exLots()) if (L.key === key && L.qty > 0 && L.owner !== EXB) { q += L.qty; v += L.qty * L.price; }
    return q > 0 ? v / q : 0;
  }
  // ЗАДАНИЯ БАНКА НА ОБЩЕЙ БИРЖЕ (слово пользователя 2026-12-18: «на торговых станциях, если какой-то ресурс просаживается — выкуп
  // больше выставления на биржу, — тоже давай задание по тому же принципу по подвозу ресурса на всех станциях (одинаковое задание),
  // так как биржа одна»). Оборот товара за скользящие сутки — X.flow[k] = { d, i, o, pi, po, by } (выставлено и выкуплено сегодня и
  // вчера). Выкуплено больше, и разница стоит рейса (TRADE.LOT крипты), — задание X.tasks[k] = { k, qty, left, t0, why } на разницу.
  // Закрывают его и доставки, и обычные лоты. Сданное — лот банка по средней цене биржи; выручка с него уходит в банк.
  // Свою долю выкупа его создатель не закрывает (X.flow.by): иначе лот по цене + 10 % сдавался бы обратно по + 20 % без конца.
  const DAY = 86400000, nowEx = () => exch().now || 0;
  function exFlow(k) {
    const X = exch(), F = (X.flow = X.flow || {})[k] = X.flow[k] || { d: 0, i: 0, o: 0, pi: 0, po: 0, by: {}, pby: {} }, d = Math.floor(nowEx() / DAY);
    if (F.d !== d) { const near = d - F.d === 1; F.pi = near ? F.i : 0; F.po = near ? F.o : 0; F.pov = near ? F.ov || 0 : 0; F.ov = 0; F.pxo = near ? F.xo || 0 : 0; F.xo = 0; F.pby = near ? F.by : {}; F.i = F.o = 0; F.by = {}; F.d = d; }
    return F;
  }
  const exTasks = () => { const X = exch(); return Object.values(X.tasks = X.tasks || {}); };
  function exIn(k, n) { makeC.id = ''; const F = exFlow(k), T = (exch().tasks || {})[k]; F.i += n; if (T && !T.food) { T.left -= n; if (!(T.left >= 1)) { delete exch().tasks[k]; exStats().taskDone = (exStats().taskDone || 0) + 1; } } }
  // ЛОТЫ САМОЙ БИРЖИ (EXB) — В СПРОС, НО НЕ В ЦЕНУ (слово пользователя 2026-12-18: «чтоб такие лоты не считались»): она продаёт дороже
  // средней, и её же продажи поднимали бы среднюю по кругу. F.xo — выкуплено у биржи: в объём выкупа входит, в среднюю — нет.
  const EXB = 'bank';
  function exOut(k, n, who, price, owner) { makeC.id = ''; const F = exFlow(k); F.o += n; F.by[who] = (F.by[who] || 0) + n;
    if (owner === EXB) { F.xo = (F.xo || 0) + n; const Z = exStats(); Z.ownSell = (Z.ownSell || 0) + n * price; } else F.ov = (F.ov || 0) + n * price; }
  // ЗАПАС БАНКА: сырьё на постоянный запас буров и пищи; bankHold — он же с заявками покупателей. Свои лоты в этих пределах банк НЕ продаёт: он купил их по заданию
  // на свои изделия (2026-12-22: воды привозили 31 тыс. в сутки, столько же выкупали станции торговцев, и банк не мог сделать ни бура, ни пищи). На выживание
  // станций отдаёт (surv — сколько штук): до суток расхода станции, дальше — чужие лоты и копка; без предела станции выбирали всё впрок и банк снова стоял пустой. Чужие лоты продаются всем, как прежде.
  function bankStock() {
    const W = {}, addW = (N, q) => { for (const r in N) W[r] = (W[r] || 0) + N[r] * q; };
    addW(rawPerComp('equip', 1), COL.DRILL_KEEP * World.npcList().length); addW(rawPerComp('food', 1), COL.DAY_TICKS * COL.FOOD_PER_POP * World.traderList().length);
    return W;
  }
  const bankHold = k => { if (RESOURCE_VALUE[k] == null) return 0; let n = bankStock()[k] || 0; const W = exch().wants || {}; for (const id in W) n += (W[id].m || {})[k] || 0; return n; };
  // лоты, которые покупатель может взять: [{ L, q }] — у лотов банка только сверх его запаса
  // ЧТО ВИДИТ И ПОКУПАЕТ ИГРОК (слово пользователя 2026-12-31: «ограничить только лотами торговых станций (общая биржа) и ближайших звёзд к станции, на которой
  // делается запрос»): лоты торговых станций — все, лоты прочих площадок (пиратские станции) — только у ближайших звёзд станции at (Free.nearStars — то же
  // соседство, по которому летают вольные). at — номер станции запроса; без него — всё (расчёты NPC).
  function lotSight(at) {
    const T = World.traderList(), P = World.pirateList ? World.pirateList() : [], home = (T.find(t => t.id === at && t.station) || {}).station || P.find(p => p.id === at);
    const far = new Map(P.map(p => [p.id, p.star])), near = home ? new Set([home.star].concat(Free.nearStars(home.star))) : null;
    return L => !far.has(L.st) || !!near && near.has(far.get(L.st));
  }
  function openLots(key, notOwner, surv, at) {
    const see = at != null ? lotSight(at) : null, A = exLots().filter(L => L.key === key && L.qty >= 1 && L.owner !== notOwner && (!see || see(L))).sort((a, b) => lotUnit(a, at) - lotUnit(b, at)); let own = 0; for (const L of A) if (L.owner === EXB) own += L.qty;
    let free = own > 0 ? Math.max(0, own - bankHold(key)) + (surv || 0) : 0;
    return A.map(L => { if (L.owner !== EXB) return { L, q: L.qty }; const q = Math.floor(Math.min(L.qty, free)); free -= q; return { L, q }; }).filter(x => x.q >= 1);
  }
  // ВЫКУП ИЗЛИШКА СЫРЬЯ БАНКОМ (слова пользователя 2027-01-01: «чтоб на биржах не копилось ресурсов много, пусть банк выкупает каждые сутки 5 процентов самых дешёвых
  // лотов пропорционально числу каждого вида сырья»): раз в сутки — 5 % лежащего в лотах по каждому виду сырья, с самых дешёвых; хозяину — цена его лота, сырьё уходит из мира.
  // В оборот биржи (exOut) не входит: иначе выкуп считался бы спросом, банк тут же давал бы задание подвезти столько же, а средняя цена съезжала бы к дешёвым лотам.
  // Лоты самого банка (EXB) не в счёт.
  const GLUT_BUY = 0.05;
  function bankGlut(now) {
    const X = exch(); if (now - (X.glutAt || -Infinity) < DAY) return; X.glutAt = now;
    const by = {}; for (const L of exLots()) if (isRawK(L.key) && L.owner !== EXB && L.qty >= 1) (by[L.key] = by[L.key] || []).push(L);
    const G = exStats(), Z = G.glut = G.glut || { days: 0, n: 0, sum: 0, by: {} }; Z.days++;
    for (const k in by) { let left = Math.floor(by[k].reduce((a, L) => a + L.qty, 0) * GLUT_BUY);
      for (const L of by[k].sort((a, b) => a.price - b.price)) { const n = Math.min(left, Math.floor(L.qty)); if (!(n >= 1)) break;
        L.qty -= n; left -= n; lotPay(L, n); Z.n += n; Z.sum += n * L.price; const z = Z.by[k] = Z.by[k] || { n: 0, sum: 0 }; z.n += n; z.sum += n * L.price; } }
    X.lots = exLots().filter(L => L.qty >= 1); makeC.id = ''; offC.id = '';
  }
  function exTaskStep(now, surfaceOf, tbl) {
    const X = exch(); X.now = now; if (now - (X.taskAt || -Infinity) < 3600000) return; X.taskAt = now;
    bankGlut(now);
    stageTidy(now); if (surfaceOf) taskAudit(now, surfaceOf);
    shipLotExpire(now);   // лоты кораблей старше 7 суток — назад владельцам
    haulRefresh(tbl, now, surfaceOf);
    foodTask(now);
    // ЗАЯВКИ БАНКА (2026-12-22, «если чего нет — даёт задания на сбор»): чего не хватило покупателям за двое суток, и постоянный запас — сырьё на сутки буров
    // каждой колонии (COL.DRILL_KEEP) и сутки пищи каждому торговцу (ДОПУЩЕНИЕ под слова «всегда держал») сверх того, что уже в лотах.
    const W = bankStock(), addW = (N, q) => { for (const r in N) W[r] = (W[r] || 0) + N[r] * q; };
    for (const r in W) W[r] = Math.max(0, W[r] - vLots(vNew(), r).reduce((a, x) => a + x.left, 0));
    for (const id in X.wants || {}) { const w = X.wants[id]; if (now - w.t > 2 * DAY) delete X.wants[id]; else addW(w.m, 1); }
    for (const r in W) if (W[r] >= 1) { const D = X.dealAvg = X.dealAvg || {}, n = Math.ceil(W[r]), T = (X.tasks = X.tasks || {})[r]; if (!(D[r] > 0)) D[r] = RESOURCE_VALUE[r] || 0;
      if (!T) { X.tasks[r] = { k: r, qty: n, left: n, t0: now, why: 'банку станции не хватает сырья на буры, пищу и корабли' }; exStats().taskMade = (exStats().taskMade || 0) + 1; }
      else if (n > T.left) { T.qty += n - T.left; T.left = n; } }
    for (const k of Object.keys(X.flow || {})) {
      if (k === 'food' || k === 'food1') continue;   // пища — по голоду станций (foodTask); 'food' — учёт покупок пайка
      const F = exFlow(k), w = 1 - (now % DAY) / DAY, lack = Math.floor(F.o + F.po * w - F.i - F.pi * w), T = (X.tasks = X.tasks || {})[k], m = exMean(k);
      if (T) { if (lack > T.left) { T.qty += lack - T.left; T.left = lack; } }
      else if (m > 0 && lack * m >= Colony.TRADE.LOT) { X.tasks[k] = { k, qty: lack, left: lack, t0: now, why: 'на бирже выкупают больше, чем выставляют' }; exStats().taskMade = (exStats().taskMade || 0) + 1; }
    }
  }
  // ЗАДАНИЕ НА ПИЩУ (слово пользователя 2026-12-18: «пищи нет — задание давай на пищу»): станциям торговцев, где пищи не хватает
  // вахте (shiftFood) и голодным кораблям хозяина (в SOS или с запасом меньше суток — сутки экипажу). Штука стоит ~200 крипты, человек
  // ест 144 в сутки: станция без денег пищу не купит, поэтому платит банк, а пища ложится сразу на склад голодной станции.
  // Сдать — на любой торговой станции. Себя хозяин за счёт банка не кормит. Порог «сутки» — ДОПУЩЕНИЕ (мерка срочности заданий колонии).
  function foodLack(t, noRoom) {   // noRoom — сколько не хватает, не глядя на место
    const S = t.station; if (!S) return 0;
    const ships = [t.ship, t.ship2, t.rescue].concat(S.fleet || []).filter(s => s && !s.dead);
    const hungry = ships.reduce((a, s) => { const day = (Ship.crew(s)) * COL.FOOD_PER_POP * COL.DAY_TICKS; return a + (Ship.sosOf(s) || (s.food || 0) + ((s.cargo || {}).food || 0) < day ? day : 0); }, 0);
    const have = [1, 2, 3].reduce((a, l) => a + ((S.comp || {})['food' + l] || 0) * COL.DOME_MEAL[1].food / COL.DOME_MEAL[l].food, 0);
    if (!(hungry > 0) && have >= (S.pop || 0) * COL.FOOD_PER_POP * COL.DAY_TICKS) return 0;   // сутки вахте есть, голодных нет — не нужда
    return Math.max(0, Math.floor(Math.min(shiftFood(S) + hungry - have, noRoom ? Infinity : Colony.roomLeft(S) / Colony.volOf('food1'))));
  }
  const foodLacks = who => World.traderList().filter(t => t.station && trOwner(t) !== who).map(t => ({ t, n: foodLack(t) })).filter(x => x.n >= 1).sort((a, b) => b.n - a.n);
  function foodTask(now) {
    const X = exch(), M = X.tasks = X.tasks || {}, S = World.traderList().find(t => t.station), n = foodLacks(null).reduce((a, x) => a + x.n, 0), T = M.food1;
    if (!(n >= 1) || !S || !(Colony.bankPrice(S.station, 'food1') > 0)) { if (T) delete M.food1; return; }
    if (T) { T.qty = Math.max(T.qty + n - T.left, n); T.left = n; return; }
    M.food1 = { k: 'food1', food: true, qty: n, left: n, t0: now, why: 'на станциях торговцев кончается пища' }; exStats().taskMade = (exStats().taskMade || 0) + 1;
  }
  function foodGive(n, who) {
    let left = n; const T = exch().tasks.food1;
    for (const x of foodLacks(who)) { const m = Math.min(left, x.n); if (!(m >= 1)) break; const C = x.t.station.comp = x.t.station.comp || {}; C.food1 = (C.food1 || 0) + m; left -= m; Colony.note(x.t.station, 'Пища по заданию банка: ' + m); }
    T.left -= n - left; if (!(T.left >= 1)) { delete exch().tasks.food1; exStats().taskDone = (exStats().taskDone || 0) + 1; }
    return n - left;
  }
  // сколько может сдать этот хозяин: задание без доли, которую создал он сам своим выкупом за эти и прошлые сутки
  const exAllow = (k, who) => { if (k === 'food') k = 'food1'; const T = (exch().tasks || {})[k], F = exFlow(k); if (T && T.food) return Math.min(T.left, foodLacks(who).reduce((a, x) => a + x.n, 0)); return T ? Math.max(0, Math.floor(T.left - (F.by[who] || 0) - (F.pby[who] || 0))) : 0; };
  function exGive(k, qty, S, who) {
    const t = World.traderList().find(x => x.station === S), n = Math.floor(Math.min(qty, exAllow(k, who))); if (!t || !(n >= 1)) return 0;
    const pr = Colony.bankExPrice(S, k), m = Math.min(pr, (exMean(k) || pr) * Colony.EX_PAY) / Colony.EX_PAY * Colony.EX_SELL; if (!slotOk(who, 'ex', 'e' + exch().tasks[k].t0)) return 0; const tid = 'e' + exch().tasks[k].t0;
    exch().tasks[k].at = nowEx();   // сдали — рост оплаты задания биржи с нуля (лот банка — по цене без роста)
    if (exch().tasks[k].food) { const g = foodGive(n, who); if (g) slotTake(who, 'ex', tid); return g; }
    if (!exList(EXB, t.id, k, n, m, nowEx(), { price: m })) return 0; const Z = exStats(); Z.ownBuy = (Z.ownBuy || 0) + n * pr; slotTake(who, 'ex', tid); return n;
  }
  // СРЕДНЯЯ ЦЕНА СДЕЛОК за скользящие сутки (без комиссии); за сутки сделок нет — последняя известная; не было никогда — 0. Выставленные
  // лоты не в счёт: дорогой лот, который никто не берёт, держал среднюю батарей на 1 364 при ценности 204 (прогон 20→25 2026-12-18).
  function exMean(k) {
    const X = exch(), D = X.dealAvg = X.dealAvg || {};
    if ((X.flow || {})[k]) { const F = exFlow(k), w = 1 - (nowEx() % DAY) / DAY, q = F.o - (F.xo || 0) + (F.po - (F.pxo || 0)) * w; if (q > 0 && (F.ov || 0) + (F.pov || 0) * w > 0) D[k] = ((F.ov || 0) + (F.pov || 0) * w) / q; }
    const off = offerNow(k); return off > 0 && D[k] > 0 ? Math.min(D[k], off) : D[k] || 0;
  }
  // НЕ ДОРОЖЕ ТОГО, ЧТО МОЖНО КУПИТЬ ПРЯМО СЕЙЧАС (2026-12-18): без сделок средняя стояла на старой цене (вода 44), когда рядом лежал товар
  // дешевле, и банк платил по ней. Предложение — самая низкая цена, по которой набирается партия в TRADE.LOT крипты: лот в одну штуку
  // награду не сбивает.
  let offC = { id: '', m: {} };
  function offerNow(k) {
    const id = nowEx() + '|' + exLots().length + '|' + (exch().n || 0); if (offC.id !== id) offC = { id, m: {} };
    if (offC.m[k] != null) return offC.m[k];
    let v = 0, p = 0; for (const L of exLots().filter(x => x.key === k && x.qty >= 1 && x.owner !== EXB).sort((x, y) => x.price - y.price)) { v += L.qty * L.price; if (v >= Colony.TRADE.LOT) { p = L.price; break; } }
    return offC.m[k] = p;
  }
  // ОДНО ЗАДАНИЕ ОДНОЙ КОЛОНИИ НА ИСПОЛНИТЕЛЯ ЗА 30 МИНУТ (слово пользователя 2026-12-18: «1 задание на одного игрока, включая торговца, за
  // 30 минут… от одной колонии, на других объектах можно»): X.slot['кто|колония'] = { id, t }. Общая биржа — один объект 'ex'. То же
  // задание можно довозить частями. Отсчёт — от сдачи, у второго этапа — от получения груза.
  const SLOT_MS = 1800000, slotNow = who => Colony.isHuman(who) ? Date.now() : nowEx(), slots = () => { const X = exch(); return X.slot = X.slot || {}; };
  const slotLeft = (who, obj, id) => { const a = slots()[who + '|' + obj]; return !a || (id && a.id === id) ? 0 : Math.max(0, a.t + SLOT_MS - slotNow(who)); };
  const slotOk = (who, obj, id) => !who || slotLeft(who, obj, id) <= 0;
  function slotTake(who, obj, id) { if (!who) return; const S = slots(), k = who + '|' + obj, now = slotNow(who); if (!(S[k] && S[k].id === id && now - S[k].t < SLOT_MS)) S[k] = { id, t: now }; }
  // ЗАДАНИЕ КОЛОНИИ ДВУМЯ ЭТАПАМИ (слово пользователя 2026-12-18: «разбей это на два задания: один начал и получил свою часть оплаты,
  // другой закончил»). Колонии живут у разных звёзд, биржа общая. Этап 1 — привезти товар на ЛЮБУЮ торговую станцию: банк сразу
  // платит среднюю цену и половину надбавки (STAGE1 от цены задания). Этап 2 — забрать груз банка на любой торговой станции и довезти
  // в колонию: вторая половина надбавки; покупать товар не нужно. Груз в пути — ship.bankBox (продать нельзя), ждущий перевозчика —
  // X.carry['звезда:планета|товар'] = { star, planet, k, n, pay }. Раздел надбавки поровну — ДОПУЩЕНИЕ.
  const STAGE1 = 11 / 12, STAGE2 = 1 / 12;   // от bankPrice колонии = средняя × 1,2: 1,1 и 0,1 средней
  const carryAll = () => { const X = exch(); return X.carry = X.carry || {}; };
  // ЗАКАЗЧИКИ БАНКА: колонии NPC и их автономные субколонии — выросли и под куполом (Colony.selfStand)
  const askers = () => World.npcList().reduce((a, e) => a.concat([e], Object.values(subsOf(e) || {}).filter(c => c && Colony.selfStand(c) && !dead(c)).map(c => ({ star: c.star, planet: c.planet, col: c }))), []);
  // Какое сырьё сейчас просят задания колоний и станций (сверх уже везомого) — Colony.setWantProbe; набор собирается раз на момент биржи
  let WANT = { t: null, set: new Set() };
  function wantedNow(k) {
    const now = exch().now || 0;
    if (WANT.t !== now) { const set = new Set();
      for (const e of askers()) { const c = e.col, x = c && c.bankTask; if (x && x.left - wayOf(c, x.k) >= 1) set.add(x.k); }
      for (const t of World.traderList()) { const x = t.station && t.station.bankTask; if (x && x.left >= 1) set.add(x.k); }
      WANT = { t: now, set }; }
    return WANT.set.has(k);
  }
  const taskCol = (star, planet) => (askers().find(e => e.star === star && e.planet === planet) || {}).col || null;
  const boxShips = () => World.traderList().reduce((a, t) => a.concat([t.ship, t.ship2]), [])
    .concat(typeof World.playerFleets === 'function' ? World.playerFleets().reduce((a, P) => a.concat(P.fleet), []) : typeof World.fleet === 'function' ? World.fleet() || [] : [])
    .filter(s => s && !s.dead && s.bankBox);
  const inBoxes = (star, planet, k) => boxShips().reduce((a, s) => a + (s.bankBox.star === star && s.bankBox.planet === planet && s.bankBox.k === k ? s.bankBox.n : 0), 0);
  const wayOf = (c, k) => ((carryAll()[c.star + ':' + c.planet + '|' + k] || {}).n || 0) + inBoxes(c.star, c.planet, k);
  // НУЖДЫ СТАНЦИИ ТОРГОВЦА — ЕЁ СОБСТВЕННОЕ ЗАДАНИЕ (S.bankTask, Colony.bankStep): снабжение (недостача выживания), развитие (сырьё и
  // компоненты модуля в очереди стройки), потом прочие нужды. Мерки — те же, по которым станцию снабжают её корабли (stationSurvRaw,
  // kitComp, stationNeedRaw). Пища — общим заданием (foodTask). Станция без хозяина-торговца — не заказчик (null).
  function stationWants(S) {
    const t = World.traderList().find(x => x.station === S); if (!t) return null;
    const out = [], use = stationUse(S), days = k => use[k] > 0 ? ((S.stock || {})[k] || 0) / use[k] : undefined;
    const sv = stationSurvRaw(t); for (const k of Object.keys(sv).sort((a, b) => (days(a) ?? 99) - (days(b) ?? 99))) out.push({ k, n: sv[k], why: 'снабжение станции', days: days(k) });
    const it = (S.pendingKit || [])[0];
    if (it) { const B = COL_BUILDING[it.kind], c = Colony.buildCost(B, 1), why = 'развитие станции: ' + B.name.toLowerCase();
      for (const k in c.raw || {}) out.push({ k, n: c.raw[k] + (use[k] || 0) - ((S.stock || {})[k] || 0), why });
      for (const k in c.comp || {}) out.push({ k, n: c.comp[k] - ((S.comp || {})[k] || 0), why }); }
    else if (S.upGoal) { const c = kitComp(S), why = 'развитие станции: улучшение'; for (const k in c) out.push({ k, n: c[k] - ((S.comp || {})[k] || 0), why }); }
    const nd = stationNeedRaw(t); for (const k in nd) out.push({ k, n: nd[k], why: 'запас станции' });
    return out;
  }
  // Сдать станции её заказ из чужого трюма (рейс колонии, exArrive): платит банк
  function stationGive(S, k, qty, who) {
    const T = S.bankTask, obj = S.star + ':' + S.planet, id = T && 'd' + T.id, pr = Colony.bankPrice(S, k); if (!T || T.k !== k || !(pr > 0) || !slotOk(who, obj, id)) return { qty: 0, sum: 0 };
    let n = Math.floor(Math.min(qty, T.left, Colony.roomLeft(S) / Math.max(1e-9, Colony.volOf(k)))); if (!(n >= 1)) return { qty: 0, sum: 0 };
    if (RAW_ALL.some(r => r.key === k)) { n = Math.floor(Colony.store(S, k, n)); stIn(S, k, n); } else { S.comp = S.comp || {}; S.comp[k] = (S.comp[k] || 0) + n; }
    if (n >= 1) { slotTake(who, obj, id); Colony.bankDone(S, n, n * pr); } return { qty: Math.max(0, n), sum: Math.max(0, n) * pr };
  }
  const stAt = (s, p) => World.traderList().some(t => t.station && t.station.star === s && t.station.planet === p);
  function stageOpen(R, who) {
    const out = [];
    for (const e of askers()) { const c = e.col, T = c && c.bankTask; if (!T || (R && R.has(e.star)) || !(Colony.bankPrice(c, T.k) > 0) || !slotOk(who, e.star + ':' + e.planet, 's' + T.id)) continue;
      const left = Math.floor(Math.min(T.left - wayOf(c, T.k), Colony.roomLeft(c) / Math.max(1e-9, Colony.volOf(T.k))));
      if (left >= 1) out.push({ c, k: T.k, left, price: Colony.bankPrice(c, T.k) * STAGE1 }); }
    // ЗАКАЗЫ СТАНЦИЙ — ЧЕРЕЗ ЛЮБУЮ ТОРГОВУЮ СТАНЦИЮ: станции у разных звёзд, чужой торговец туда не долетает. Второй этап не нужен —
    // товар общей биржи станция получает у себя, поэтому цена полная. Хозяин свою станцию за счёт банка не снабжает.
    for (const t of World.traderList()) { const S = t.station, T = S && S.bankTask; if (!T || trOwner(t) === who || !(Colony.bankPrice(S, T.k) > 0) || !slotOk(who, S.star + ':' + S.planet, 'd' + T.id)) continue;
      const left = Math.floor(Math.min(T.left, Colony.roomLeft(S) / Math.max(1e-9, Colony.volOf(T.k)))); if (left >= 1) out.push({ c: S, st: true, k: T.k, left, price: Colony.bankPrice(S, T.k) }); }
    return out.sort((a, b) => b.price - a.price);
  }
  function stageKeys(R, who) { const m = {}; for (const G of stageOpen(R, who)) { const x = m[G.k]; if (x) { x.left += G.left; x.price = Math.min(x.price, G.price); } else m[G.k] = { k: G.k, left: G.left, price: G.price }; } return Object.values(m); }
  // ЗАДАНИЯ СТАНЦИЙ НА ОДИН РЕСУРС — ОДНО, СДАННОЕ ПОРОВНУ (слово пользователя 2026-12-26: «надо объединять схожие задания у станций по ресурсам
  // в одно, просто результат распределять поровну между всеми просителями»): сданное на станции сначала делится между станциями-просителями
  // этого ресурса поровну (каждой — не больше её остатка, что не влезло одной, — остальным), остаток — колониям первого этапа по порядку.
  function stageGive(k, qty, R, who) {
    let n = 0, sum = 0;
    { let open = stageOpen(R, who).filter(G => G.st && G.k === k);
      while (qty - n >= 1 && open.length) {
        const per = Math.max(1, Math.floor((qty - n) / open.length)), next = [];
        for (const G of open) { const m = Math.floor(Math.min(per, qty - n, G.left)); if (!(m >= 1)) continue;
          const r = stationGive(G.c, k, m, who); n += r.qty; sum += r.sum; G.left -= r.qty; if (r.qty >= m && G.left >= 1) next.push(G); }
        if (next.length === open.length && per === 1 && qty - n < 1) break;
        open = next;
      } }
    for (const G of stageOpen(R, who)) { if (G.k !== k) continue; const m = Math.floor(Math.min(qty - n, G.left)); if (!(m >= 1)) continue;
      if (G.st) continue;
      const id = G.c.star + ':' + G.c.planet + '|' + k, B = carryAll()[id] = carryAll()[id] || { star: G.c.star, planet: G.c.planet, k, n: 0, pay: 0, since: Date.now() }, p2 = Colony.bankPrice(G.c, k) * STAGE2;
      B.pay = (B.pay * B.n + p2 * m) / (B.n + m); B.n += m; n += m; sum += m * G.price; slotTake(who, G.c.star + ':' + G.c.planet, 's' + G.c.bankTask.id); G.c.bankTask.at = G.c.t || 0; Colony.bankCount(k, m, m * G.price); }
    return { qty: n, sum };
  }
  // ЗАЛОГ (слово пользователя 2026-12-18: «любые задания, где игроку выдаются ресурсы, требуют залога»): purse — кошелёк игрока; берётся
  // средняя цена груза, возвращается при сдаче; корабль погиб — залог остаётся банку. Торговцы NPC возят без залога: груз им не продать.
  // Кредита банка у игрока нет (слово пользователя 2026-12-29: «у игрока нет такого, это помощь NPC — только торговцам»).
  // КРЕДИТ БАНКА ПОД ЗАДАНИЕ (слово пользователя 2026-12-29: «торговцам позволь брать кредит у банка на выполнение заданий (покупку сырья к перевозке)
  // и возвратом его сразу по выполнению задания; в случае гибели корабля кредит возвращать не надо»; «это касается любых заданий, где нужно внести залог»):
  // своих свободных денег (own) не хватило на закупку под задание банка или на залог — недостачу даёт банк, долг пишется на корабль (ship.loan). Предел —
  // то, что банк сам заплатит за этот груз (room): цена задания × штук. Только торговцам NPC — у игрока кредита нет (слово пользователя); залог возят они без него. Гасится из кошелька, как только задание сдано или груз
  // возвращён (loanRepay); не хватило — остаток гасится при следующей сдаче. Корабль погиб — долг списан (loanForgive). Счёт — Colony.bankStat().loan.
  const loanStat = () => { const B = Colony.bankStat(); return (B.loan = B.loan || { n: 0, sum: 0, back: 0, lost: 0 }); };
  function onLoan(purse, ship, own, room, act) {
    if (!(room > 0) || !ship) return act();
    const c0 = purse.get(); purse.set(c0 + room); let r;
    try { r = act(); } finally { const spent = c0 + room - purse.get(), loan = Math.min(room, Math.max(0, spent - Math.max(0, own)));
      purse.set(purse.get() - (room - loan)); if (loan > 0) { ship.loan = (ship.loan || 0) + loan; const L = loanStat(); L.n++; L.sum += loan; } }
    return r;
  }
  function loanRepay(purse, ship) {
    const d = (ship && ship.loan) || 0; if (!(d > 0) || !purse) return 0;
    const p = Math.min(d, Math.max(0, purse.get())); purse.set(purse.get() - p); ship.loan = d - p; if (!(ship.loan > 1e-6)) delete ship.loan; loanStat().back += p; return p;
  }
  function loanForgive(ship) { if (ship && ship.loan > 0) { loanStat().lost += ship.loan; delete ship.loan; } }
  const stageDep = id => { const B = carryAll()[id], c = B && taskCol(B.star, B.planet); return c ? Colony.bankPrice(c, B.k) / Colony.BANK_PAY : 0; };
  // ---------- ЗАДАНИЯ ВАХТ (слово пользователя 2026-12-25) ----------
  // Колония NPC раз в час выставляет перевозки со своими вахтами (Colony.haulLists): X.hauls[id] = { id, dir, base, sub, from, to, k, n, pay, why }. Груз даёт колония
  // или вахта, исполнитель только везёт: игрок — под залог, торговец — без (как второй этап). Оплата — дорога туда и обратно и заработок (crewFee, та же мерка, что у доставки
  // вахты), делится на партию; платит колония, нет денег — банк (Colony.haulFund). Перевозка дороже груза не выставляется, кроме груза на выживание вахты без своего корабля.
  const HAUL_KEEP = 6 * 3600000;   // ДОПУЩЕНИЕ: невзятое задание вахты снимается через 6 ч
  const haulAll = () => { const X = exch(); return X.hauls = X.hauls || {}; };
  const haulStat = () => { const B = Colony.bankStat(); return (B.haul = B.haul || { take: 0, done: 0, n: 0, sumCol: 0, sumBank: 0 }); };
  const haulBase = H => { const e = World.npcList().find(x => x.star === H.base.star && x.planet === H.base.planet); return e && e.col ? e : null; };
  const haulSub = (e, H) => { const c = (subsOf(e) || {})[H.sub.star + ':' + H.sub.planet]; return c && Colony.live(c).length ? c : null; };
  const keyVal = k => RESOURCE_VALUE[k] != null ? RESOURCE_VALUE[k] : valueOfComp(k.slice(0, -1), +k.slice(-1)) || 0;
  function haulRefresh(tbl, now, surfaceOf) {
    const old = haulAll(), out = {}, t0 = World.traderList().find(t => t.ship && !t.ship.dead); if (!tbl || !t0) return;
    const hold = cargoCapacity(shipDesign(t0.ship));
    for (const e of World.npcList()) for (const x of (e.col && e.col.subs) || []) {
      const v = (subsOf(e) || {})[x.star + ':' + x.planet]; if (!v || v.station || !Colony.live(v).length) continue;
      // ПОСЕЛЕНИЕ БЕЗ СВОЕГО КОРАБЛЯ ПРОСИТ САМО (2026-12-25): заявку вахты привозит её корабль, а сюда ни один не ходит — снабженцы возят только главной колонии
      if (x.self) { const key = x.star + ':' + x.planet, sf = surfaceOf(x.star, x.planet), R = e.col.subReq = e.col.subReq || {}; if (sf) R[key] = Colony.subMerge(R[key], Colony.subRequest(v, sf, Colony.SUB.DAYS)); }
      const L = Colony.haulLists(e.col, x.star + ':' + x.planet), base = { star: e.star, planet: e.planet }, sub = { star: x.star, planet: x.planet };
      if (!Object.keys(L.in).length && !Object.keys(L.out).length) continue;
      const bare = !Colony.subShip(e.col, x, e.fleet || e.col.fleet || []);   // своего корабля нет — выживание вахты везут и в убыток; есть — довезёт он
      const fee = crewFee(tbl, t0, base, sub, 0); if (!isFinite(fee)) continue;
      for (const dir of ['in', 'out']) for (const k in L[dir]) {
        const n = L[dir][k], lot = Math.min(n, Math.floor(hold / Colony.volOf(k))), live = dir === 'in' && L.live[k === 'food2' ? 'food1' : k] > 0; if (!(lot >= 1) || !(live && bare) && lot * keyVal(k) < fee) continue;
        const id = ['h', dir, base.star, base.planet, sub.star, sub.planet, k].join('|'), by = (old[id] || {}).by, since = (old[id] || {}).since || now;
        out[id] = { id, dir, base, sub, from: dir === 'in' ? base : sub, to: dir === 'in' ? sub : base, k, n, since, pay: fee / lot * (1 + CARRY_RISE * Math.max(0, (now - since) / 3600000)), live, by: by && now < by.until ? by : null, why: dir === 'in' ? 'снабжение вахты ' + (x.name || '') : 'забрать у вахты ' + (x.name || '') + ' для главной колонии' };
      }
    }
    // ЗАДАНИЕ ДЕРЖИТСЯ, ПОКА ЕГО НЕ ВЗЯЛИ (слово пользователя 2027-01-02: «задание там же, где груз, и как только его взяли — задание снимется»; прежде
    // список собирался заново раз в час, и задание, за которым уже летели, пропадало — 152 срыва из 152 за сутки): прежнее, которого нет в новом списке,
    // остаётся, пока живы база и вахта и не прошло HAUL_KEEP от выставления (его берут — haulPick — или груза у места не станет — тогда не отдадут).
    for (const id in old) { const H = old[id]; if (out[id] || !(H.n >= 1) || now - (H.since || now) > HAUL_KEEP) continue; const e = haulBase(H); if (e && haulSub(e, H)) out[id] = H; }
    exch().hauls = out;
  }
  const haulBusy = (key, col) => Object.values(haulAll()).some(H => H.sub.star + ':' + H.sub.planet === key && H.base.star === col.star && H.base.planet === col.planet && H.by && (exch().now || 0) < H.by.until);
  function haulPick(ship, H, room, purse, who) {
    if (ship.bankBox || !ship.landed || ship.star !== H.from.star || ship.planet !== H.from.planet) return 0;
    const e = haulBase(H), sub = e && haulSub(e, H); if (!sub) return 0;
    const dst = H.dir === 'in' ? sub : e.col, dep = purse ? keyVal(H.k) : 0;
    const want = Math.floor(Math.min(H.n, room / Math.max(1e-9, Colony.volOf(H.k)), Colony.roomLeft(dst) / Math.max(1e-9, Colony.volOf(H.k)), dep > 0 ? purse.get() / dep : Infinity)); if (!(want >= 1)) return 0;
    const n = Colony.haulTake(e.col, sub, H.dir, H.k, want, (e.col.t || 0) + TR.CREW_MS / COL.TICK_MS); if (!(n >= 1)) return 0;
    H.since = Date.now();   // взяли — рост оплаты с нуля
    if (dep) purse.set(purse.get() - n * dep);
    ship.bankBox = { star: H.to.star, planet: H.to.planet, k: H.k, n, pay: H.pay, dep, haul: { base: H.base, sub: H.sub, dir: H.dir, from: H.from } };
    H.n -= n; if (!(H.n >= 1)) delete haulAll()[H.id]; haulStat().take++;
    return n;
  }
  // Сдать некому или не влезло — остаток банк продаёт лотом на бирже (как stageTidy): добро не пропадает
  function haulLeft(ship) {
    const b = ship.bankBox, S = World.traderList().find(t => t.station); if (!b) return;
    if (S && b.n >= 1) exList(EXB, S.id, b.k, Math.floor(b.n), exMean(b.k) || keyVal(b.k) || 1, exch().now || 0);
    delete ship.bankBox;
  }
  function haulDrop(ship, purse) {
    const b = ship.bankBox, none = { qty: 0, sum: 0 }, e = haulBase(b.haul), sub = e && haulSub(e, b.haul);
    // заказчика не стало — груз исполнителю не нужен, залог назад
    if (!e || b.haul.dir === 'in' && !sub) { if (b.dep) purse.set(purse.get() + b.n * b.dep); loanRepay(purse, ship); haulLeft(ship); return none; }
    const n = Colony.haulPut(b.haul.dir === 'in' ? sub : e.col, b.haul.dir, b.k, b.n); if (!(n >= 1)) return none;   // места нет — груз на борту, попробовать позже
    const sum = n * b.pay, M = haulStat(), own = Colony.haulFund(e.col) >= sum;
    if (own) { e.col.crypto -= sum; M.sumCol += sum; } else M.sumBank += sum;
    M.done++; M.n += n; b.n -= n; if (!(b.n >= 1)) delete ship.bankBox;
    purse.set(purse.get() + sum + n * (b.dep || 0)); loanRepay(purse, ship);
    Colony.note(e.col, 'Задание вахты ' + b.haul.sub.star + ':' + b.haul.sub.planet + ' выполнено: ' + (b.haul.dir === 'in' ? 'привезено вахте ' : 'забрано у вахты ') + n + ' ' + b.k + ', оплата ' + Math.round(sum) + (own ? '' : ' — платит банк'));
    return { qty: n, sum, dep: n * (b.dep || 0), key: b.k };
  }
  function haulBack(ship, purse) {   // вернуть взятое туда, где взял
    const b = ship.bankBox; if (!b || !b.haul || !ship.landed || ship.star !== b.haul.from.star || ship.planet !== b.haul.from.planet) return 0;
    const e = haulBase(b.haul), c = e && (b.haul.dir === 'in' ? e.col : haulSub(e, b.haul)), n = c ? Colony.haulPut(c, null, b.k, b.n) : 0; if (!(n >= 1)) return 0;
    if (purse && b.dep) purse.set(purse.get() + n * b.dep); loanRepay(purse, ship); b.n -= n; if (!(b.n >= 1)) delete ship.bankBox; return n;
  }
  // Торговец: свободен — берёт самую выгодную перевозку; к месту погрузки и к сдаче летит по одному разу
  function haulStep(tbl, t, now) {
    const ship = t.ship, at = p => ship.star === p.star && ship.planet === p.planet, end = () => { const H = J && haulAll()[J.id]; if (H) H.by = null; t.haulJob = null; return null; };
    let J = t.haulJob;
    if (!J) {
      if (t.plan || t.crewJob || ship.bankBox || (ship.pax || 0) >= 1) return null;
      const gs = World.galaxy().stars, me = gs[ship.star], free = Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship)); let best = null;
      for (const H of Object.values(haulAll())) { if (H.by && now < H.by.until || !(H.n >= 1) || !canReach(tbl, t, H.from.star) || !canReach(tbl, t, H.to.star)) continue;
        const n = Math.min(H.n, Math.floor(free / Colony.volOf(H.k))), g = n * H.pay; if (g < TR.ARB_MIN) continue;
        const sc = g / (1 + 10 * Math.hypot(gs[H.from.star].x - me.x, gs[H.from.star].y - me.y)); if (!best || sc > best.sc) best = { sc, H }; }
      if (!best) return null;
      best.H.by = { id: t.id, until: now + TR.CREW_MS }; J = t.haulJob = { id: best.H.id, from: best.H.from, to: best.H.to, t0: now };
    }
    const box = ship.bankBox && ship.bankBox.haul;
    if (!box) {
      const H = haulAll()[J.id]; if (!H || now - J.t0 > TR.CREW_MS) return end();
      if (!at(J.from)) { if (J.went) return end(); J.went = 1; flyTo(tbl, t, J.from, now, 'взять груз по заданию вахты'); return true; }
      ship.landed = true; if (!haulPick(ship, H, Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship)), null, trOwner(t))) return end();
    }
    if (!at(J.to)) { if (J.sent) { haulLeft(ship); return end(); } J.sent = 1; flyTo(tbl, t, J.to, now, 'везти груз по заданию вахты'); return true; }
    ship.landed = true; const r = haulDrop(ship, trPurse(t)); haulLeft(ship);
    if (r.qty) { t.stats = t.stats || {}; t.stats.hauls = (t.stats.hauls || 0) + 1; t.stats.bank = (t.stats.bank || 0) + r.sum; }
    return end();
  }
  // ДОСТАВКА ВТОРОГО ЭТАПА — ТОЛЬКО В СВОЕЙ СИСТЕМЕ И У СОСЕДНИХ ЗВЁЗД (слово пользователя 2027-01-02: «отображай только доставки внутри системы и
  // соседние звёзды; задумка этих заданий в том, что один везёт на станцию, другой от станции, а биржа — посредник, который может реализовать доставку
  // лота между планетами в разных частях галактики»): груз банка доступен на любой торговой станции, поэтому игроку — только заказы этой звезды и
  // TASK_NEAR_STARS ближайших к ней (ДОПУЩЕНИЕ). Торговцы NPC выбирают рейсы своей выгодой (arbPlans) — их это не касается.
  const TASK_NEAR_STARS = 6, taskNearMemo = { S: null, m: new Map() };
  function taskNear(a, b) {
    if (a === b) return true; const G = World.galaxy(), S = G.real || G.stars, o = G.stars[a]; if (!o) return false;
    if (taskNearMemo.S !== S) { taskNearMemo.S = S; taskNearMemo.m.clear(); }
    let L = taskNearMemo.m.get(a);
    if (!L) taskNearMemo.m.set(a, L = S.filter(x => x !== o).map(x => [x.id, Math.hypot(x.x - o.x, x.y - o.y)]).sort((x, y) => x[1] - y[1]).slice(0, TASK_NEAR_STARS).map(x => x[0]));
    return L.includes(b);
  }
  // ОПЛАТА НЕВЗЯТОЙ ДОСТАВКИ РАСТЁТ (слово пользователя 2027-01-02: «если нет — сделать постепенное повышение оплаты, если задание никто не берёт»):
  // второй этап — STAGE2 цены плюс CARRY_RISE за каждый час, пока груз никто не брал (B.since — создан или последняя погрузка). ДОПУЩЕНИЕ.
  const CARRY_RISE = 0.2, carryPay = B => B.pay * (1 + CARRY_RISE * Math.max(0, (Date.now() - (B.since || Date.now())) / 3600000));
  // ГРУЗ БАНКА ЛЕЖИТ НА ОДНОЙ СТАНЦИИ (слово пользователя 2027-01-02: «задание там же, где груз, и как только его взяли — задание снимется»; прежде
  // одна запись была видна на всех станциях, и 152 срыва из 152 за сутки — «груза уже нет, забрали»): биржа переносит сданное на торговую станцию,
  // ближайшую к колонии-получателю (carryAt); взять — только там; взяли весь — задания нет.
  function carryAt(B) {
    const G = World.galaxy().stars, d = G[B.star]; let best = null;
    for (const t of World.traderList()) { const S = t.station; if (!S || !G[S.star] || !d) continue; const k = Math.hypot(G[S.star].x - d.x, G[S.star].y - d.y) + (S.star === B.star ? 0 : 1e-6);
      if (!best || k < best.k) best = { k, star: S.star, planet: S.planet }; }
    return best;
  }
  // ДОПЛАТА ЗА ДОРОГУ (слово пользователя 2027-01-02: «оплата довоза не зависит от расстояния, стоит делать доплату к базе за расстояние»): за рейс, не за
  // штуку — пища одному едоку на скачок туда и обратно (станция груза → колония) по ценности пищи 1 ур.; в своей системе скачка нет — 0.
  const carryTrip = B => { const A = carryAt(B); if (!A || A.star === B.star) return 0; return Math.round(2 * starKpc(A.star, B.star) * jumpDaysPerKpc() * COL.DAY_TICKS * COL.FOOD_PER_POP * valueOfComp('food', 1)); };
  function stagePick(ship, id, room, purse, qty, who) {
    if (haulAll()[id]) return haulPick(ship, haulAll()[id], room, purse, who);
    const B = carryAll()[id]; if (!B || ship.bankBox || !slotOk(who, B.star + ':' + B.planet)) return 0;
    { const A = carryAt(B); if (!A || ship.star !== A.star || ship.planet !== A.planet) return 0; }   // груз лежит на одной станции — брать только там
    const c = taskCol(B.star, B.planet); if (!c) return 0;
    const n = Math.floor(Math.min(B.n, room / Math.max(1e-9, Colony.volOf(B.k)), Colony.roomLeft(c) / Math.max(1e-9, Colony.volOf(B.k)), qty > 0 ? qty : Infinity, purse ? purse.get() / Math.max(1e-9, stageDep(id)) : Infinity)); if (!(n >= 1)) return 0;
    const dep = purse ? stageDep(id) : 0; if (dep) purse.set(purse.get() - n * dep);
    ship.bankBox = { star: B.star, planet: B.planet, k: B.k, n, pay: carryPay(B), dep, trip: carryTrip(B) }; slotTake(who, B.star + ':' + B.planet, 'c' + B.k + slotNow(who || '')); B.n -= n; B.since = Date.now(); if (!(B.n >= 1)) delete carryAll()[id];
    return n;
  }
  function stageBack(ship, purse) {   // груз не довезён — снова ждёт перевозчика, залог назад
    const b = ship.bankBox; if (!b) return; if (b.haul) return haulBack(ship, purse); delete ship.bankBox; if (purse && b.dep) purse.set(purse.get() + b.n * b.dep); loanRepay(purse, ship); if (!(b.n >= 1)) return;
    const id = b.star + ':' + b.planet + '|' + b.k, B = carryAll()[id] = carryAll()[id] || { star: b.star, planet: b.planet, k: b.k, n: 0, pay: b.pay };
    B.pay = (B.pay * B.n + b.pay * b.n) / (B.n + b.n); B.n += b.n;
  }
  function stageDrop(ship, purse) {
    const b = ship.bankBox; if (!b || !ship.landed || ship.star !== b.star || ship.planet !== b.planet) return { qty: 0, sum: 0 };
    if (b.haul) return haulDrop(ship, purse);
    const c = taskCol(b.star, b.planet), n = c ? Colony.bankReceive(c, b.k, b.n, b.pay) : 0; b.n -= n; stageBack(ship, purse);   // не вошло — обратно банку
    const trip = n ? b.trip || 0 : 0;   // доплата за дорогу — за рейс, при сдаче
    if (n) purse.set(purse.get() + n * (b.pay + (b.dep || 0)) + trip); loanRepay(purse, ship);
    return { qty: n, sum: n * b.pay + trip, dep: n * (b.dep || 0), key: b.k };
  }
  function stageTidy(now) {   // колонии больше нет — её груз банк продаёт лотом
    const S = World.traderList().find(t => t.station); if (!S) return;
    for (const [id, B] of Object.entries(carryAll())) if (!taskCol(B.star, B.planet)) { exList(EXB, S.id, B.k, Math.floor(B.n), exMean(B.k) || RESOURCE_VALUE[B.k] || valueOfComp(B.k.slice(0, -1), +B.k.slice(-1)) || 1, now); delete carryAll()[id]; }
  }
  // СЧЁТ ЗАДАНИЙ (слово пользователя 2026-12-18: «добавь в прогоны счётчики взятых заданий и прибыли от них с вычетом расхода»):
  // X.tk[вид] = { take, done, fail, n, rev, buy, exp, loss, lossSum }. Расход: закупка проданного + пища экипажа за рейс и скачки.
  function tkOf(kind) { const X = exch(), M = X.tk = X.tk || {}; return M[kind] = M[kind] || { take: 0, done: 0, fail: 0, n: 0, rev: 0, buy: 0, exp: 0, loss: 0, lossSum: 0 }; }
  function tkDone(kind, n, rev, buy, exp) { const A = tkOf(kind), g = rev - buy - exp; A.done++; A.n += n; A.rev += rev; A.buy += buy; A.exp += exp; if (g < 0) { A.loss++; A.lossSum += g; } }
  const tkKind = P => P.leg2 ? 'этап 2: станция → колония' : P.toEx ? 'этап 1: покупка → станция' : P.task === 'ex' ? 'задание биржи' : stAt(P.sell.star, P.sell.planet) ? 'нужды станции' : 'напрямую в колонию';
  function taskTake(t, now) { const P = t.plan; if (!P || !P.task) return; P.t0 = now; tkOf(tkKind(P)).take++; t.stats = t.stats || {}; t.stats.taskRuns = (t.stats.taskRuns || 0) + 1; }
  function taskSold(P, n, sum) { P.soldN = (P.soldN || 0) + n; P.rev = (P.rev || 0) + sum; }
  function taskEnd(t, ship, now) {
    const P = t.plan; t.plan = null; if (!P) return; if (P.leg2) stageBack(ship); loanRepay(trPurse(t), ship); if (!P.task) return;   // задание сдано — кредит банку сразу
    const exp = (Ship.crew(ship) * COL.FOOD_PER_POP * Math.max(0, now - (P.t0 || now)) / COL.TICK_MS + (P.hopF || 0)) * valueOfComp('food', 1), k = tkKind(P);
    if (P.soldN > 0) tkDone(k, P.soldN, P.rev, (P.unit || 0) * P.soldN, exp); else { const A = tkOf(k); A.fail++; A.exp += exp; }
  }
  // РЕНТАБЕЛЬНОСТЬ КАЖДОГО ЗАДАНИЯ КОЛОНИИ (раз в час, только счёт): есть ли где купить товар дешевле оплаты первого этапа и окупит ли
  // партия (трюм торговца) два часа пищи экипажа; запоминается лучший случай за жизнь задания. X.audit[id] = { k, r, g, got, why }
  // r: 0 — нигде не продаётся, 1 — дороже оплаты, 2 — прибыль меньше TR.ARB_MIN, 3 — рентабельно
  const S2 = () => World.traderList().filter(t => t.station).map(t => ({ star: t.station.star, planet: t.station.planet, col: t.station, st: true }));
  function taskAudit(now, surfaceOf) {
    const X = exch(), A = X.audit = X.audit || {}, t0 = World.traderList()[0]; if (!t0 || !t0.ship) return;
    const hold = cargoCapacity(shipDesign(t0.ship)), food = Ship.crew(t0.ship) * COL.FOOD_PER_POP * 12 * valueOfComp('food', 1), M = marketAll(now, surfaceOf);
    for (const e of askers().concat(S2())) { const T = e.col && e.col.bankTask; if (!T || !(T.left >= 1)) continue;
      const id = (e.st ? 'st' : '') + e.star + ':' + T.k + ':' + T.t0 + ':' + T.id, a = A[id] = A[id] || { k: T.k, r: 0, g: 0, why: T.why, v: 0, st: e.st }, price = Colony.bankPrice(e.col, T.k) * (e.st ? 1 : STAGE1);
      a.got = 1 - T.left / T.qty; a.v = T.qty * Colony.bankPrice(e.col, T.k);
      const src = M.filter(m => !(m.star === e.star && m.planet === e.planet)).map(m => m.q.find(q => q.key === (T.k === 'food1' ? 'food' : T.k))).filter(q => q && q.sellQty >= 1 && q.ask > 0).map(q => [q.ask, q.sellQty]);
      { const ask = exAsk(T.k, null); if (isFinite(ask)) src.push([ask, exQty(T.k, null, price)]); }
      for (const [ask, q] of src) { const g = Math.min(T.qty, q, hold / Colony.volOf(T.k)) * (price - ask) - food, r = ask >= price ? 1 : g < TR.ARB_MIN ? 2 : 3; if (r > a.r || (r === a.r && g > a.g)) { a.r = r; a.g = g; } } }
  }
  // ВСЕ ОТКРЫТЫЕ ЗАДАНИЯ БАНКА — игроку (слово пользователя 2026-12-18: «все задания показываются игроку»): колонии NPC — место
  // сдачи, задания биржи — любая торговая станция. Только читает.
  function taskList() {
    const out = [], S = World.traderList().filter(t => t.station);
    const stBy = {};   // задания станций на один ресурс — одной строкой (поровну между станциями при сдаче — stageGive)
    for (const e of askers().concat(S2())) { const c = e.col, T = c && c.bankTask; if (!T || !(T.left >= 1) || !(Colony.bankPrice(c, T.k) > 0)) continue;
      const row = { id: T.id, star: e.star, planet: e.planet, key: T.k, left: T.left, qty: T.qty, price: Colony.bankPrice(c, T.k), why: T.why, way: wayOf(c, T.k), leg1: S.length && !e.st ? Colony.bankPrice(c, T.k) * STAGE1 : 0, st: e.st };
      if (!e.st) { out.push(row); continue; }
      const m = stBy[T.k];
      if (!m) { stBy[T.k] = Object.assign(row, { n: 1, of: [{ star: e.star, planet: e.planet, left: T.left }] }); out.push(row); continue; }
      m.price = (m.price * m.left + row.price * row.left) / (m.left + row.left);   // средняя по остаткам: сдача платит каждой станцией её цену
      m.left += row.left; m.qty += row.qty; m.way += row.way; m.n++; m.of.push({ star: e.star, planet: e.planet, left: T.left });
      if (m.n === 2) m.why = 'снабжение станций'; }
    if (S.length) for (const [id, B] of Object.entries(carryAll())) if (B.n >= 1 && taskCol(B.star, B.planet)) out.push({ leg2: id, dep: stageDep(id), star: B.star, planet: B.planet, trip: carryTrip(B), at: carryAt(B) ? [carryAt(B)] : [], key: B.k, left: B.n, qty: B.n, price: carryPay(B), why: 'второй этап: груз уже на торговой станции, покупать не нужно' });
    for (const H of Object.values(haulAll())) if (H.n >= 1) out.push({ leg2: H.id, haul: H.dir, dep: keyVal(H.k), star: H.to.star, planet: H.to.planet, at: [H.from], key: H.k, left: H.n, qty: H.n, price: H.pay, why: H.why });
    // задания игроков (Colony.taskPost): привезти в их колонию, награда — из кошелька игрока
    for (const x of World.playerColonies ? World.playerColonies() : []) for (const T of (x.col && x.col.ptasks) || []) if (T.left >= 1)
      out.push({ ptask: T.id, id: 'p' + T.id, star: x.star, planet: x.planet, key: T.k, left: T.left, qty: T.qty, price: T.price, way: 0,
        owner: Colony.colOwner(x.col), why: 'задание ' + (World.playerName && World.playerName(Colony.colOwner(x.col)) || 'игрока') });
    // задания пиратских станций (Free.baseTasks): награда — из казны станции, берут все
    for (const p of World.pirateList ? World.pirateList() : []) if (p.col && !(p.ship && p.ship.dead)) for (const T of p.col.ptasks || []) if (T.left >= 1)
      out.push({ ptask: T.id, pirate: true, id: p.id + ':' + T.id, star: p.star, planet: p.planet, key: T.k, left: T.left, qty: T.qty, price: T.price, way: 0, owner: p.id, why: T.why });
    if (S.length) for (const T of exTasks()) if (T.left >= 1) out.push({ ex: true, t0: T.t0, at: S.map(t => ({ star: t.station.star, planet: t.station.planet })), key: T.k, left: T.left, qty: T.qty, price: Colony.bankExPrice(S[0].station, T.k), why: T.why });
    return out;
  }
  // СО СКЛАДА СВОЕЙ СТАНЦИИ ИЛИ ИЗ ТРЮМА У НЕЁ — в задание биржи: box — откуда, lim(k) — сколько можно отдать
  function exOwnGive(t, box, lim, R) {
    let sum = 0;
    for (const T of exTasks()) { const k = T.k, can = Math.floor(Math.min(lim(k), box[k] || 0)); if (!(can >= 1)) continue;
      const pr = Colony.bankExPrice(t.station, k), n = exGive(k, can, t.station, trOwner(t)); if (!(n >= 1)) continue;
      box[k] -= n; if (!(box[k] > 0)) delete box[k]; t.crypto += n * pr; sum += n * pr; Colony.bankCount(k, n, n * pr, 'ex'); tkDone('задание биржи: своё', n, n * pr, n * ((t.paidAvg || {})[k] || 0), 0); }
    for (const G of stageKeys(R, trOwner(t))) { const k = G.k, can = Math.floor(Math.min(lim(k), box[k] || 0)); if (!(can >= 1)) continue;   // первый этап заданий колоний
      const r = stageGive(k, can, R, trOwner(t)); if (!(r.qty >= 1)) continue;
      box[k] -= r.qty; if (!(box[k] > 0)) delete box[k]; t.crypto += r.sum; sum += r.sum; tkDone('этап 1: своё со станции', r.qty, r.sum, r.qty * ((t.paidAvg || {})[k] || 0), 0); }
    if (sum) { t.stats = t.stats || {}; t.stats.bank = (t.stats.bank || 0) + sum; }
    return sum;
  }
  // цена лота — своя средняя, усреднённая со средней по бирже (если товар там есть)
  const exPrice = (key, own) => { const a = exAvg(key); return a > 0 && own > 0 ? (own + a) / 2 : own > 0 ? own : a; };
  const lotPrice = (key, own, floor) => Math.max(exPrice(key, own), floor || 0);   // по чём встанет лот — ею же колония меряет выручку рейса (exPlan)
  function exList(owner, st, key, qty, own, now, carry) {
    const n = Math.floor(qty); if (!(n >= 1)) return null;
    // лот колонии («на биржу») — не дешевле её цены продажи: усреднение с биржей опускало его ниже себестоимости (2026-12-18)
    const price = carry && carry.price > 0 ? carry.price : lotPrice(key, own, carry && carry.floor); if (!(price > 0)) return null;
    const X = exch(), L = { id: (X.n = (X.n || 0) + 1), owner, st, key, qty: n, price, t: now };
    if (carry && carry.fee > 0) L.carry = { by: carry.by, unit: Math.min(price, carry.fee / n) };   // плата перевозчику — из выручки, за штуку
    exLots().push(L); const S = exStats(); S.listed++; S.listedQty += n; exIn(key, n);
    return L;
  }
  // БАНК СТАНЦИИ ДЕЛАЕТ БУРЫ, ПИЩУ И КОРАБЛИ (слова пользователя 2026-12-22: «чтоб банк станции всегда держал буры в продажу и пищу, перерабатывая сырьё…
  // с той же наценкой, как с кораблями, так же забирая ресурсы с биржи»; «только из реального»). Штука делается в момент покупки ТОЛЬКО из того, что лежит в
  // лотах: сырьё по рецепту или готовый компонент — что дешевле; хозяевам лотов — их цена, покупатель платит × MAKE_K. Чего не хватило — продажи нет,
  // недостача ложится в заявки банка (X.wants), задание на подвоз ставит exTaskStep.
  const MAKE_K = 1.5, makes = k => /^(equip|food)[123]$/.test(k), isRawK = k => RESOURCE_VALUE[k] != null;
  const recC = {}, recOf = k => { if (recC[k]) return recC[k]; const m = k.slice(0, -1), t = +k.slice(-1), c = Colony.compCost(m, t), o = compOut(m, t), R = {}; for (const x in c) R[x] = c[x] / o; return (recC[k] = R); };
  // V — вид на лоты без изменения самих лотов: сколько ещё можно взять. P — набранное: cost, take (лот → сколько), miss (сырьё, которого нет)
  const vNew = () => ({ m: {} }), pNew = () => ({ cost: 0, take: new Map(), miss: {} });
  const vLots = (V, k) => V.m[k] || (V.m[k] = exLots().filter(L => L.key === k && L.qty >= 1).sort((a, b) => a.price - b.price).map(L => ({ L, left: L.qty })));
  const vFirst = (V, k) => vLots(V, k).find(x => x.left > 1e-9) || null;
  const vHas = (V, k) => vLots(V, k).reduce((a, x) => a + x.left, 0) + (isRawK(k) ? 0 : vCan(V, k));
  function vCan(V, k) { const R = recOf(k); let n = Infinity; for (const c in R) n = Math.min(n, vHas(V, c) / R[c]); return n; }
  const vUnit = (V, k) => { const f = vFirst(V, k); return Math.min(f ? f.L.price : Infinity, isRawK(k) ? Infinity : vMake(V, k)); };
  function vMake(V, k) { const R = recOf(k); let v = 0; for (const c in R) v += R[c] * vUnit(V, c); return v; }
  function vGet(V, k, n, P, top) {   // top — саму штуку не из лотов (готовую покупатель берёт с биржи сам)
    for (let i = 0; i < 500 && n > 1e-9; i++) {
      const f = top ? null : vFirst(V, k), raw = isRawK(k), can = raw ? 0 : vCan(V, k);
      if (f && (raw || can < 1e-6 || f.L.price <= vMake(V, k))) { const x = Math.min(n, f.left); f.left -= x; n -= x; P.cost += x * f.L.price; P.take.set(f.L, (P.take.get(f.L) || 0) + x); continue; }
      if (can >= 1e-6) { const m = Math.min(n, can), R = recOf(k); for (const c in R) vGet(V, c, m * R[c], P); n -= m; continue; }
      break;
    }
    // недостача — только то, чего в лотах НЕТ: штуку, которую не собрать, разбираем по рецепту до сырья (весь рецепт в заявку — банк просил биомассу, которой в лотах 550 тыс.)
    if (n > 1e-6) { if (isRawK(k)) P.miss[k] = (P.miss[k] || 0) + n; else { const R = recOf(k); for (const c in R) vGet(V, c, n * R[c], P); } }
    return P;
  }
  const missing = P => Object.keys(P.miss).length > 0;
  const missCost = P => Object.keys(P.miss).reduce((a, r) => a + P.miss[r] * (RESOURCE_VALUE[r] || 0), 0);
  // заявка банка: чего не хватило покупателю id (новая попытка заменяет прежнюю, не складывается); сделка состоялась — снята
  function bankWant(id, miss) { const W = exch().wants = exch().wants || {}; if (miss) W[id] = { t: nowEx(), m: miss }; else delete W[id]; }
  let makeC = { id: '', m: {} };
  function makeInfo(k) {
    const id = nowEx() + '|' + exLots().length + '|' + (exch().n || 0); if (makeC.id !== id) makeC = { id, m: {} };
    if (!makeC.m[k]) { const V = vNew(), n = Math.floor(vCan(V, k) + 1e-6); makeC.m[k] = { n, u: n >= 1 ? vMake(V, k) * MAKE_K : Infinity }; }
    return makeC.m[k];
  }
  const makeUnit = k => makes(k) ? makeInfo(k).u : Infinity, makeQty = k => makes(k) ? makeInfo(k).n : 0;
  // деньги хозяину лота за n штук (перевозчику — его доля)
  function lotPay(L, n) {
    const cu = L.carry ? L.carry.unit : 0, cp = cu > 0 ? ownerPurse(L.carry.by) : null, sp = ownerPurse(L.owner);
    if (sp) sp.set(sp.get() + n * (L.price - (cp ? cu : 0))); if (cp) { cp.set(cp.get() + n * cu); exStats().carryPaid = (exStats().carryPaid || 0) + n * cu; }
  }
  // Забрать набранное из лотов: хозяевам — цена лота; M — счёт
  function bankTake(P, M) {
    for (const [L, x] of P.take) { L.qty -= x; lotPay(L, x); M.lots += x * L.price; exOut(L.key, x, EXB, L.price, L.owner); }
    const X = exch(); X.lots = exLots().filter(L => L.qty >= 1); makeC.id = '';
  }
  // ── КОРАБЛИ У БАНКА СТАНЦИИ (слова пользователя 2026-12-22: «постройка мгновенная, корабль выдаётся на станции вместе с экипажем, с полным
  // баком и снабжением, что тоже входит в цену; банк делает наценку на всё сырьё 50 процентов»; «научить колонии покупать корабли, когда у них много
  // денег, и торговцев; корабли должны браться под задачу») ── Цена — ВСЁ, что в корабле (модули, корпус, бак, заряд, жизнеобеспечение, трюм), сырьём по
  // цепочке (или готовыми компонентами из лотов) × MAKE_K + экипаж. Человек — наборы купола 1 ур., за которые вырастает житель при лучших условиях (1 за такт), × MAKE_K (ДОПУЩЕНИЕ).
  function shipQuote(tbl, ship) {
    const d = findDesign(ship.design), G = Object.assign({}, shipCost(null, d)), T = shipTank(ship), put = (k, n) => { if (n > 0) G[k] = (G[k] || 0) + n; };
    if (T) put(T.key, T.cap + T.store / T.Y);
    put('food1', Ship.lifeCap(tbl, Ship.stats(tbl, ship)));
    for (const k in ship.cargo || {}) put(k === 'food' ? 'food1' : k, ship.cargo[k]);
    const V = vNew(), P = pNew(), M = COL.DOME_MEAL[1]; for (const k in G) vGet(V, k, G[k], P);
    const man = M.food * compValue('food', 1) + M.water * (RESOURCE_VALUE.water || 0);
    P.price = Math.ceil((P.cost + missCost(P) + Ship.crew(ship) * man) * MAKE_K); return P;
  }
  // Оплатить собранный корабль: who — 'col' | 'trader' | 'station' (счётчик покупок и суммы сделок — просьба пользователя 2026-12-22)
  function shipPay(ship, P, purse, who, why, now) {
    const price = P.price; if (missing(P) || !(purse.get() >= price)) return false;
    const S = exStats(), M = S.ships = S.ships || { n: 0, sum: 0, lots: 0, who: {}, by: {}, log: [] };
    bankTake(P, M);
    purse.set(purse.get() - price); M.n++; M.sum += price;
    for (const [m, k] of [[M.who, who], [M.by, ship.design]]) { const x = m[k] = m[k] || { n: 0, sum: 0 }; x.n++; x.sum += price; }
    M.log.push({ t: now, who, name: ship.design, price, why }); if (M.log.length > 100) M.log.shift();
    return true;
  }
  // КОРАБЛЬ У БАНКА СТАНЦИИ — ИГРОКУ (слова пользователя 2026-12-30: «на станциях ещё и корабли продаются уже собранные от банка, это тоже надо учесть»):
  // та же цена и оплата, что у колонии NPC (shipQuote/shipPay): состав по бирже станции, бак, ЖО и экипаж; добытчику — буры 1 ур. на сутки съёмов.
  // Корабль встаёт во флот игрока у станции. Ответ { name, price } или { err, miss }.
  function bankShipQuote(tbl, name, S, now) {
    const d = findDesign(name); if (!d || d.name !== name || !S) return { err: 'нет такой сборки' };
    const sh = { id: -1, design: name, star: S.star, planet: S.planet, landed: true, at: now || Date.now(), fuel: 1, cargo: {}, pax: 0, seeded: true };
    if (Ship.hasMiner(sh)) sh.cargo[Ship.drillKey(1)] = COL.DAY_TICKS * Ship.miners(sh).length;
    const P = shipQuote(tbl, sh); return { sh, P, price: P.price, miss: missing(P) ? P.miss : null };
  }
  function bankShipBuy(tbl, name, S, purse, now) {
    const q = bankShipQuote(tbl, name, S, now); if (q.err) return q;
    if (Colony.isHuman(purse.owner || Colony.me()) && Colony.dipK) { q.P.price = q.price = Math.ceil(q.price * Colony.dipK(S, purse.owner || Colony.me())); }   // наценка порога отношения к игроку (Dip)
    if (q.miss) return { err: 'на бирже станции нет: ' + Object.keys(q.miss).map(r => r + ' ' + Math.ceil(q.miss[r])).join(', '), miss: q.miss };
    if (!(purse.get() >= q.price)) return { err: 'не хватает денег: нужно ' + q.price.toLocaleString('ru') };
    if (!shipPay(q.sh, q.P, purse, 'player', 'покупка игрока', now || Date.now())) return { err: 'банк не продал' };
    const s0 = World.addShip(name, S.star, S.planet), id = s0.id; Object.assign(s0, q.sh, { id }); delete s0.seeded;
    return { name, price: q.price, ship: s0 };
  }
  const nearStation = star => { const gs = World.galaxy().stars, a = gs[star]; let b = null;
    for (const t of World.traderList()) { const g = t.station && gs[t.station.star]; if (!g || !a) continue; const d = Math.hypot(g.x - a.x, g.y - a.y); if (!b || d < b.d) b = { d, S: t.station }; } return b && b.S; };
  // КОЛОНИЯ ПОКУПАЕТ КОРАБЛЬ ПОД ЗАДАЧУ: что нужно — её план флота (fleetPlan: дальний, добытчик на маршрут, поселенческий, спасатель,
  // военные — патруль системы, js/law.js). Свой космодром может начать этот корабль сейчас — строит сам (дешевле). «Много денег» — та же мерка, что у плана флота:
  // содержание по средствам (affordLong), и после покупки остаётся месяц содержания всего флота и жалованья. Корабль летит домой сам (Routes.bringHome).
  const BUY_ROLES = new Set(['rescue', 'colonial', 'miner', 'hauler', 'explorer', 'defense', 'guard', 'scout']), BUY_KEEP_DAYS = 30;
  function shipBuyStep(tbl, col, env, now, surf) {
    if (!col.auto || col.station || col.role === 'supply' || col.powered === false || typeof World.traderList !== 'function' || !Routes.bringHome) return null;
    const S = nearStation(col.star); if (!S) return null;
    // ВОЗИТЬ ИЗЛИШКИ НЕКОМУ (слово пользователя 2026-12-22: «чтоб колонии продавали излишки на станцию, а если кораблей не хватает — докупали их»): рейс на биржу
    // стоит того, а корабля под него нет — грузовой корабль в план флота (fleetPlan, col.haulWant). Окупаемость: выручка одного рейса в сутки за 3 суток ≥ цены, или за сутки пропадёт
    // полтрюма сырья.
    // заказ общей развилки, которого на бирже нет, — банку: он даёт торговцам задание на сбор
    for (const r of RAW_ALL) { const k = r.key, id = 'raw:' + col.star + ':' + col.planet + ':' + k, o = (col.rawOrder || {})[k], n = o ? Math.floor(o.gap - lotQty(k, Colony.colOwner(col))) : 0; bankWant(id, n >= 1 ? { [k]: n } : null); }
    // ТОРГОВЫХ КОРАБЛЕЙ МАЛО (вопрос пользователя 2026-12-25: «когда колония решает, что ей не хватает торговых кораблей»): торгового нет — сразу; есть — когда все они в рейсе,
    // а дома сутки подряд лежит товар ещё на один такой рейс. Стоит дома хоть один торговый — возить некому не потому, что кораблей мало.
    const HD = findDesign(HAULERS[S.star === col.star ? 0 : 1]), TS = Colony.traders(col), away = s => !!s.route && s.route.sup === 'exch', full = TS.every(away) && (TS.length || (col.jobsTaken || {}).exch == null); if (!full) col.haulT = null;
    // Рейс нового корабля проходит тот же расчёт, что у стоящего (Routes.exchNet): выручка минус топливо, и батареи — свободные или те, что он сам привезёт.
    if (HD && full && surf) { const pl = exPlan(col, surf, null, S.star !== col.star ? false : true), sh0 = { id: -1, design: HD.name, star: col.star, planet: col.planet, landed: true, at: now, cargo: {}, pax: 0, home: { star: col.star, planet: col.planet } };
      const E = pl ? Routes.exchNet(tbl, sh0, col, env, pl) : { net: 0, no: 'везти нечего' }, rev = E.no ? 0 : E.net; col.haulWhy = E.no || null;
      if (E.no) col.haulT = null; else if (!(rev * 3 >= valueOfComps(shipCost(null, HD)) || pl && pl.lost >= cargoCapacity(HD) / 2)) col.haulT = null; else { if (col.haulT == null) col.haulT = col.t;
        if (!TS.length || col.t - col.haulT >= COL.DAY_TICKS) col.haulWant = { t: col.t, rev: Math.round(rev), have: TS.length, design: HD.name }; } }
    const fp = Colony.fleetPlan(col); if (!fp.affordLong || fp.broke) return null;
    const cash = (col.crypto || 0) - (fp.upkeep + (col.wage || 0)) * COL.DAY_TICKS * BUY_KEEP_DAYS; if (!(cash > 0)) return null;
    for (const p of fp.now.concat(fp.later)) {
      const name = BUY_ROLES.has(p.role) && (p.design || Colony.shipDesignFor(col, p)), d = name && findDesign(name); if (!d || d.name !== name) continue;
      // свой космодром может начать сейчас — дешевле; сырья не хватает уже сутки, а он не начал — покупаем
      if (Colony.shipOrderQuote(col, name, 'rescue').ok && !(p.want && col.t - p.want.since >= COL.DAY_TICKS)) continue;
      const sh = { id: -1, design: name, star: S.star, planet: S.planet, landed: true, at: now, fuel: 1, cargo: {}, pax: p.role === 'rescue' ? 1 : 0, seeded: true, home: { star: col.star, planet: col.planet } };
      if (Ship.hasMiner(sh)) sh.cargo[Ship.drillKey(1)] = COL.DAY_TICKS * Ship.miners(sh).length;   // снабжение: буры 1 уровня на сутки всех съёмов (старшие — только для редкой добычи)
      if (p.role !== 'rescue' && !Routes.bringHome(tbl, sh, col, env, now)) { col.buyWhy = name + ': от станции не долетит'; continue; }
      const P = shipQuote(tbl, sh), price = P.price, wid = 'ship:' + col.star + ':' + name; if (price > cash) { col.buyWhy = name + ': нужно ' + price + ', свободно ' + Math.round(cash); continue; }
      // под нехватку сырья — только если по цене станции всё ещё выгоднее шахты и вернёт цену за срок службы
      if (p.want && (p.want.V * COL.LIFE_DAYS <= price || (p.want.mineDays != null && p.want.mineDays <= price / p.want.V))) { col.buyWhy = name + ': за ' + price + ' не окупится — везёт на ' + p.want.V + ' в сутки'; continue; }
      // ЛОТ ДЕШЕВЛЕ БАНКА — ЛОТ (корабли лотами, «торгуют все»): готовый корабль той же сборки у станции лота, свой лот не берём
      { const me = col.owner || 'npc:' + col.star, L = shipLotFor(name, Math.min(price, cash), me);
        if (L) { const r = shipLotBuy(me, { get: () => col.crypto || 0, set: v => { col.crypto = v; } }, L.id, now);
          if (r.ship) { (col.shipsBought = col.shipsBought || []).push({ t: col.t, name, price: r.price, lot: true }); col.buyWhy = null;
            Colony.note(col, 'Куплен корабль лотом на бирже: ' + name + ' за ' + r.price.toLocaleString('ru') + ' — ' + p.why); return name; } } }
      if (missing(P)) { bankWant(wid, P.miss); col.buyWhy = name + ': на бирже нет ' + Object.keys(P.miss).map(r => r + ' ' + Math.ceil(P.miss[r])).join(', '); continue; }
      bankWant(wid, null);
      if (!shipPay(sh, P, { get: () => col.crypto || 0, set: v => { col.crypto = v; } }, 'col', p.why, now)) continue;
      if (p.role === 'rescue') col.rescuer = Object.assign(sh, { id: 900000 + (col.rescueN = (col.rescueN || 0) + 1), star: col.star, planet: col.planet, npc: true, rescuer: true });   // спасатель — сразу на базе, как у торговца (orderStep)
      else { const add = Colony.fleetState()[1] || World.addShip, s0 = add(name, S.star, S.planet), id = s0.id; Object.assign(s0, sh, { id }); if (s0.planet == null) s0.landed = false; env.placed(s0); }
      (col.shipsBought = col.shipsBought || []).push({ t: col.t, name, price }); col.buyWhy = null;
      Colony.note(col, 'Куплен корабль у банка станции: ' + name + ' за ' + price.toLocaleString('ru') + ' — ' + p.why);
      return name;
    }
    return null;
  }
  function makeBuy(purse, key, qty, maxUnit) {
    const M = exStats().make = exStats().make || { n: 0, sum: 0, lots: 0, by: {} }, top = Math.min(Math.floor(qty), makeQty(key));
    const tryN = n => { const P = vGet(vNew(), key, n, pNew(), true); P.sum = P.cost * MAKE_K; P.ok = !missing(P) && P.sum <= purse.get() && !(maxUnit != null && P.sum / n > maxUnit); return P; };
    if (!(top >= 1)) return { qty: 0, sum: 0 };
    let lo = 0, best = null, P = tryN(top); if (P.ok) { lo = top; best = P; } else for (let a = 1, b = top - 1; a <= b;) { const m = (a + b) >> 1; P = tryN(m); if (P.ok) { lo = m; best = P; a = m + 1; } else b = m - 1; }   // больше штук — дороже лоты
    if (!best) return { qty: 0, sum: 0 };
    bankTake(best, M); purse.set(purse.get() - best.sum); M.n += lo; M.sum += best.sum; M.by[key] = (M.by[key] || 0) + lo;
    return { qty: lo, sum: best.sum };
  }
  // самая дешёвая цена для покупателя (с комиссией), не считая своих лотов; буры и пищу всегда продаёт банк (makeUnit)
  function exAsk(key, notOwner, surv, at) {
    const O = openLots(key, notOwner, surv), best = O.length ? lotUnit(O[0].L, at) : Infinity;
    return Math.min(best, makeUnit(key));
  }
  // предела цены нет — лоты; их нет — банк (смешать нельзя: рейс перепродажи считает всю партию по цене самого дешёвого лота)
  const exQty = (key, notOwner, maxUnit) => { const q = lotQty(key, notOwner, maxUnit); return makes(key) && (maxUnit == null ? !(q >= 1) : makeUnit(key) <= maxUnit) ? q + makeQty(key) : q; };
  const lotQty = (key, notOwner, maxUnit) => openLots(key, notOwner).reduce((a, x) => a + (!(lotUnit(x.L) > (maxUnit == null ? Infinity : maxUnit)) ? x.q : 0), 0);
  // ВЫКУП (частичный) на станции at: дешёвые лоты первыми, не дороже maxUnit за штуку с комиссией
  function exBuy(buyer, purse, at, key, qty, maxUnit, surv) {
    let left = Math.floor(qty), got = 0, sum = 0;
    for (const { L, q } of openLots(key, buyer, surv, Colony.isHuman(buyer) ? at : null)) {
      if (!(left >= 1)) break;
      const unit = lotUnit(L, at); if (maxUnit != null && unit > maxUnit || unit > makeUnit(key)) break;   // дальше дешевле у банка
      const n = Math.floor(Math.min(left, q, purse.get() / unit)); if (!(n >= 1)) break;
      purse.set(purse.get() - n * unit);
      lotPay(L, n);   // хозяину лота; перевозка по заказу «продать» — по факту продажи
      const fee = feePay(L, n * L.price, at);
      L.qty -= n; left -= n; got += n; sum += n * unit; exOut(key, n, buyer, L.price, L.owner);
      const S = exStats(); S.deals++; S.qty += n; S.sum += n * unit; S.fee += fee;
    }
    const X = exch(); X.lots = exLots().filter(L => L.qty >= 1);
    if (left >= 1 && makes(key)) { const r = makeBuy(purse, key, left, maxUnit); got += r.qty; sum += r.sum; }
    return { qty: got, sum };
  }
  // ВЫКУП СВОЕГО ЛОТА (слово пользователя 2026-12-16: «выкупать свои же лоты обратно можно, уплатив 10 процентов; перечисление средств
  // с продажи и комиссия выплачиваются только по факту сделки»): владелец платит только комиссию — пополам станциям выставления и выкупа
  function exTake(owner, purse, at, key, qty) {
    let left = Math.floor(qty), got = 0;
    for (const L of exLots()) { if (L.owner !== owner || L.key !== key || !(left >= 1)) continue;
      const fu = L.price * feeOf(L, at), n = Math.floor(Math.min(left, L.qty, purse.get() / fu)); if (!(n >= 1)) continue;
      purse.set(purse.get() - n * fu); exStats().fee += feePay(L, n * L.price, at);
      L.qty -= n; left -= n; got += n; }
    const X = exch(); X.lots = exLots().filter(L => L.qty >= 1); if (got) exStats().take += got;
    return got;
  }
  // ---------- КОРАБЛИ ЛОТАМИ НА БИРЖЕ СТАНЦИЙ (слова пользователя 2026-12-30) ----------
  // «там же можно выставить корабль на продажу как лот и видеть чужие корабли на продажу»; «уходит покупателю: экипаж (без колонистов), бак; груз
  // выкладывается на склад или в трюм другого корабля»; «нельзя продать последний корабль игрока»; «комиссия биржи 10 процентов (владельцу верфи)»;
  // «лот живёт 7 суток, потом возвращается владельцу за вычетом комиссии биржи»; «торгуют все». Лот — { id, owner, tid (торговец станции), star, planet,
  // price, t, ship } — корабль целиком в лоте, стоит у станции выставления; видно все лоты всех станций; покупатель получает его там же. Комиссия
  // (SHIP_LOT.FEE от цены) — владельцу станции ВПЕРЁД, при выставлении (слово пользователя: «10 процентов комиссии платится вперёд при выставлении лота»);
  // продано — продавцу вся цена, снят или срок вышел — корабль назад без доплаты.
  const SHIP_LOT = { FEE: 0.10, DAYS: 7 };
  const shipLots = () => { const X = exch(); return (X.shipLots = X.shipLots || []); };
  function shipLotList(owner, ship, tid, price, now, purse) {
    const t = World.traderList().find(x => x.id === tid), S = t && t.station; if (!S) return { err: 'нет станции' };
    if (owner !== Colony.me()) return { err: 'выставить можно только свой корабль' };
    const F = World.fleet(); if (!F.includes(ship)) return { err: 'это не ваш корабль' };
    if (F.filter(s => !s.dead).length <= 1) return { err: 'последний корабль продать нельзя' };
    if (ship.dead) return { err: 'корабль погиб' };
    if (ship.star !== S.star || ship.planet !== S.planet || !ship.landed) return { err: 'корабль должен стоять у этой станции' };
    if (ship.route || ship.task || ship.leg) return { err: 'корабль занят — снимите рейс или задачу' };
    if ((ship.pax || 0) > 0 || (ship.bots || 0) > 0) return { err: 'сначала высадите колонистов и роботов' };
    price = Math.floor(+price || 0); if (!(price >= 1)) return { err: 'укажите цену' };
    purse = purse || ownerPurse(owner); const fee0 = Math.round(price * SHIP_LOT.FEE);
    if (!purse || !(purse.get() >= fee0)) return { err: 'не хватает на комиссию биржи: ' + fee0.toLocaleString('ru') + ' (10 % цены, вперёд)' };
    // груз — в трюмы своих кораблей у станции, остаток — на ваш склад у станции (аренда)
    const tbl = typeof partsTable === 'function' ? partsTable() : null, C = ship.cargo = ship.cargo || {};
    const others = F.filter(s => s !== ship && !s.dead && s.star === S.star && s.planet === S.planet && s.landed);
    for (const k of Object.keys(C)) {
      for (const o of others) { if (!(C[k] >= 1) || !tbl) break;
        const n = Math.floor(Math.min(C[k], Ship.cargoFree(tbl, o, Ship.stats(tbl, o)) / Math.max(1e-9, Colony.volOf(k)))); if (!(n >= 1)) continue;
        C[k] -= n; Colony.add(o.cargo = o.cargo || {}, k, n); }
      if (C[k] >= 1) Colony.rentPut(S, ship, k, C[k], owner);
      if (!(C[k] >= 1)) delete C[k];
    }
    if (Object.keys(C).some(k => C[k] >= 1)) return { err: 'груз некуда выложить: трюмы своих кораблей и склад станции полны' };
    purse.set(purse.get() - fee0); { const sp = stOwnerPurse(tid); if (sp) sp.set(sp.get() + fee0); } exStats().fee += fee0;   // комиссия — вперёд
    F.splice(F.indexOf(ship), 1);
    if (World.activeId() === ship.id) { const nx = F.find(s => !s.dead); if (nx) World.setActive(nx.id); }
    const L = { id: 'S' + (now || Date.now()).toString(36) + Math.random().toString(36).slice(2, 5), owner, tid, star: S.star, planet: S.planet, price, fee: fee0, t: now || Date.now(), ship };
    shipLots().push(L); const Z = exStats(); Z.shipLots = (Z.shipLots || 0) + 1; World.save();
    return L;
  }
  // Корабль — новому хозяину у станции лота. Игрок — во флот (новый номер); торговец — во второй слот или во флот станции; колония NPC — во флот.
  function shipLotDeliver(owner, sh, L) {
    Object.assign(sh, { star: L.star, planet: L.planet, landed: true, route: null, mine: null }); delete sh.task; delete sh.leg;
    if (owner === Colony.me()) { const F = World.fleet(); sh.id = F.reduce((a, s) => Math.max(a, s.id), 0) + 1; delete sh.home; F.push(sh); return sh; }
    for (const t of World.traderList()) if (trOwner(t) === owner) {
      sh.id = 7000000 + (t.id - TRADER_ID) * 1000 + (t.orderN = (t.orderN || 0) + 1);
      if (!t.ship2 || t.ship2.dead) { t.ship2 = sh; t.job2 = null; } else if (t.station) { sh.home = { star: t.station.star, planet: t.station.planet }; (t.station.fleet = t.station.fleet || []).push(sh); } else t.ship2 = sh;
      return sh; }
    for (const e of World.npcList()) if (World.npcKey(e) === owner) { const c = e.col;
      sh.id = c.childNo ? c.nextShip++ : 1000000 + e.star * 100 + 50 + ((c.lotN = (c.lotN || 0) + 1) % 50); sh.home = { star: e.star, planet: e.planet }; (c.fleet = c.fleet || []).push(sh); return sh; }
    return null;
  }
  function shipLotBuy(buyer, purse, id, now) {
    const L = shipLots().find(x => x.id === id); if (!L) return { err: 'лота уже нет' };
    if (L.owner === buyer) return { err: 'это ваш лот — его можно снять' };
    if (!(purse.get() >= L.price)) return { err: 'не хватает денег: нужно ' + L.price.toLocaleString('ru') };
    purse.set(purse.get() - L.price);
    const seller = ownerPurse(L.owner); if (seller) seller.set(seller.get() + L.price);   // комиссия уже заплачена при выставлении
    exch().shipLots = shipLots().filter(x => x !== L);
    const Z = exStats(); Z.shipDeals = (Z.shipDeals || 0) + 1; Z.shipSum = (Z.shipSum || 0) + L.price;
    const sh = shipLotDeliver(buyer, L.ship, L); World.save();
    return { ship: sh, price: L.price, name: L.ship.design };
  }
  // Снять свой лот (или срок вышел): корабль — владельцу у станции; комиссия заплачена при выставлении и не возвращается
  function shipLotBack(owner, id, now) {
    const L = shipLots().find(x => x.id === id); if (!L) return { err: 'лота уже нет' };
    if (L.owner !== owner) return { err: 'это не ваш лот' };
    const fee = L.fee || 0;
    exch().shipLots = shipLots().filter(x => x !== L);
    const sh = shipLotDeliver(owner, L.ship, L); World.save();
    return { ship: sh, fee };
  }
  // Срок лота вышел — назад владельцу (раз в час, exTaskStep)
  function shipLotExpire(now) {
    for (const L of shipLots().slice()) if (now - L.t >= SHIP_LOT.DAYS * DAY) shipLotBack(L.owner, L.id, now);
  }
  // Лот под сборку name, не дороже cap и не свой — для покупателей NPC (дешевле банка и верфи — берут лот)
  const shipLotFor = (name, cap, notOwner) => shipLots().filter(L => L.ship.design === name && L.owner !== notOwner && L.price <= cap).sort((a, b) => a.price - b.price)[0] || null;
  // ЗАКАЗ КОЛОНИИ «ЗАБРАТЬ НА БИРЖУ» (слово пользователя 2026-12-16: «научить колонии размещать заказы на забор товаров с колоний на
  // биржу с целью продажи»): то, что колония продаёт (котировка act 'sell'), корабль торговца со станцией забирает, везёт на
  // станцию и выставляет лотом от имени колонии по её цене (ask, усреднённой с биржей); деньги колонии — при выкупе. Перевозку
  // колония оплачивает наградой при погрузке — дорога до станции и обратно с заработком рейса (crewFee, как доставка вахты).
  // ДОПУЩЕНИЕ: колония берёт заказ, только если награда не больше наценки торговли (TRADE.MARGIN) от цены партии.
  function exConsign(tbl, t, e, surf, ship, room) {
    if (!t.station || !e.main || !e.col || colFreeShip(e)) return;   // есть свободный корабль — колония везёт сама (exPlan)
    const S = t.station, spill = Colony.spillSoon(e.col), Q = (Colony.tradeQuote(e.col, surf) || []).filter(q => q.act === 'sell' && q.sellQty >= 1 && q.ask > 0).map(q => Object.assign({}, q, { sellQty: Math.floor(exSpare(e.col, q.key, q.sellQty, spill)) })).filter(q => q.sellQty >= 1);
    if (!Q.length) return;
    const fee = crewFee(tbl, t, { star: e.star, planet: e.planet }, { star: S.star, planet: S.planet }, 0);
    if (!isFinite(fee)) return;
    const pick = []; let val = 0, free = room();
    for (const q of Q.sort((a, b) => b.ask * b.sellQty - a.ask * a.sellQty)) {
      const n = Math.floor(Math.min(q.sellQty, free / Math.max(1e-9, Colony.volOf(q.key)))); if (!(n >= 1)) continue;
      pick.push([q.key, n, q.ask]); val += n * q.ask; free -= n * Colony.volOf(q.key);
    }
    if (!pick.length || fee > val * Colony.TRADE.MARGIN) return;
    const C = t.consign = t.consign || {}, mine = C[ship.id] = C[ship.id] || [], owner = World.npcKey(e);
    for (const [k, n, ask] of pick) {
      const isRaw = (e.col.stock || {})[k] != null, have = isRaw ? e.col.stock[k] : ((e.col.comp || {})[k] || 0), m = Math.floor(Math.min(n, have || 0));
      if (!(m >= 1)) continue;
      if (isRaw) e.col.stock[k] -= m; else e.col.comp[k] -= m;
      Colony.add(ship.cargo = ship.cargo || {}, k, m); mine.push({ owner, key: k, n: m, own: ask, fee: fee * m * ask / val, by: trOwner(t) });
    }
    if (!mine.length) return;
    const X = exStats(); X.consign++; X.consignFee += fee;
    Colony.note(e.col, 'Заказ «на биржу»: торговец забрал ' + mine.map(x => x.key + ' ' + x.n).join(', ') + ', перевозка ' + Math.round(fee) + ' — из выручки');
  }

  // КОЛОНИЯ НА БИРЖЕ СВОИМ КОРАБЛЁМ (слово пользователя 2026-12-16: «колонии нужно научить покупать и продавать товары на бирже или
  // размещать задания… если нет свободных кораблей»; ответ «Корабли колоний»): свободный корабль колонии NPC (routes.js exchJob) летит
  // к ближайшей торговой станции, выставляет её излишек (котировка act 'sell') лотами от её имени и выкупает то, что колония берёт
  // (buyQty), по лотам не дороже её цены покупки. Рейс — только при выгоде не меньше TR.ARB_MIN (мерка рейса перепродажи).
  // НА БИРЖУ — ТОЛЬКО ЛИШНЕЕ: сырьё, которое колония выбрасывает при полном складе (Colony.dumpSell), и компоненты на продажу. Котировка 'sell'
  // для проходящего торговца шире: прогон 0→10 2026-12-16 — Працеце c в первые часы отдала на биржу 5 894 осмирида стартового трюма,
  // через 9 суток погибла без осмирида; выставлено 3,8 млн, выкуплено 0,3 млн, космодромов 4 против 8 без биржи.
  // ВЫБРОСА НЕ ДОЛЖНО БЫТЬ (2026-12-22): заранее везём только то, что за сутки не поместится на склад (Colony.spillSoon), остальное сырьё лежит у колонии
  // и едет лишь по заданиям станций. exSpare — сколько можно выставить лотом: склад уже полон — весь излишек, как прежде.
  const exSpare = (col, k, n, spill) => !RAW_ALL.some(r => r.key === k) ? n : Colony.dumpSell && Colony.dumpSell(col, k) ? n : Math.min(n, spill[k] || 0);
  // БУРЫ — СПЕРВА СВОИ ЛОТЫ (2026-12-22, 2975: 0 буров на складе, 1 588 своих в лотах, 6 кораблей ждут): не хватает до брони (Colony.drillLack) —
  // забираем свои за комиссию 10 % (exTake), остальное — по заявке колонии у других и у банка. drill — рейс только за бурами.
  // ТОПЛИВО РЕЙСА С САМОЙ БИРЖИ (слово пользователя 2026-12-25: рейс судим «с учётом его подвоза… например сырьё для батарей»): лишних батарей у колонии нет — корабль
  // на выручку покупает столько батарей или воды и водорода на них, сколько сжёг (en — энергия рейса). Берём дешёвое. null — на бирже их нет.
  function fuelBuy(col, en) {
    const own = Colony.colOwner(col), set = [], cost = B => B.reduce((a, x) => a + x[1] * x[3], 0);
    const one = (k, n) => { n = Math.ceil(n); let q = 0, a = Infinity;   // a — цена, по которой набирается вся партия
      for (const x of openLots(k, own)) { q += x.q; if (q >= n) { a = lotUnit(x.L); break; } }
      return isFinite(a) ? [k, n, a, a] : null; };
    for (const l of [1, 2, 3]) { const x = one('energy' + l, en / COL.ENERGY_PER_COMP[l]); if (x) set.push([x]); }
    const mx = rawPerComp('energy', 1), n = Math.ceil(en / COL.ENERGY_PER_COMP[1]) + 1, R = Object.keys(mx).map(k => one(k, n * mx[k]));
    if (R.every(Boolean)) set.push(R);
    return set.sort((a, b) => cost(a) - cost(b)).map(B => ({ buy: B, cost: cost(B) })).find(x => Colony.fuelBack(col, Object.fromEntries(x.buy.map(y => [y[0], y[1]]))) >= en) || null;
  }
  function exPlan(col, surf, ship, sysOnly, drill) {
    // ХОЗЯИН — Colony.colOwner (2026-12-29): col.owner ставит только общий мир прогона, в игре его у колоний NPC нет — и биржа у них не работала вовсе
    if (!col || col.role === 'supply' || col.station || !/^npc:/.test(String(Colony.colOwner(col) || ''))) return null;
    const gs = World.galaxy().stars, me = gs[col.star]; let best = null;
    for (const t of World.traderList()) { const S = t.station; if (!S || (sysOnly && S.star !== col.star)) continue;
      const g = gs[S.star]; if (!g || !me) continue; const d = Math.hypot(g.x - me.x, g.y - me.y); if (!best || d < best.d) best = { d, t, S }; }
    if (!best) return null;
    const Q = Colony.tradeQuote(col, surf) || [], own = Colony.colOwner(col);
    // ЗАДАНИЯ СТАНЦИЙ (слово пользователя 2026-12-18: «научи колонии видеть задания станций и, если есть свободные корабли и ресурсы в
    // складе торговли, выполнять их»): задания биржи, пища и первый этап заданий других колоний. Везём излишек склада торговли (act 'sell'
    // — сверх брони и цели стройки), если банк платит больше своей цены продажи (она не ниже себестоимости).
    const TP = {}, see = (k, price, left) => { if (!(price > 0) || !(left >= 1)) return; const x = TP[k]; if (x) { x.left += left; x.price = Math.min(x.price, price); } else TP[k] = { price, left }; };
    for (const T of exTasks()) if (T.left >= 1 && slotOk(own, 'ex', 'e' + T.t0)) see(T.k, Colony.bankExPrice(best.S, T.k), exAllow(T.k, own));
    { const T = best.S.bankTask; if (T && T.left >= 1 && slotOk(own, best.S.star + ':' + best.S.planet, 'd' + T.id)) see(T.k, Colony.bankPrice(best.S, T.k), T.left); }   // нужды самой станции
    for (const G of stageKeys(null, own)) see(G.k, G.price, G.left);
    const sell = [], spill = Colony.spillSoon(col); let gain = 0, lots = 0;
    for (const q of Q) { if (q.act !== 'sell' || !(q.sellQty >= 1) || !(q.ask > 0)) continue;
      const k = q.colKey || q.key, T = TP[k] && TP[k].price > taskMin(col, k, q.ask) ? TP[k] : null, nT = T ? Math.floor(Math.min(q.sellQty, T.left)) : 0, n = Math.floor(Math.max(nT, k !== 'food1' ? exSpare(col, k, q.sellQty, spill) : 0)); if (!(n >= 1)) continue;
      // выручка — по цене, по которой это уйдёт: задание — цена банка, остальное — цена лота, а не своя цена колонии (2026-12-22, Скан-500 d: склад полон, своя цена
      // реголита 0,58, лот встал бы по 6 — рейс «не окупал топлива», 110 тыс. реголита ушло в отходы)
      const lp = lotPrice(k, q.ask, q.ask), x = [k, n, q.ask, nT, lp, T ? T.price : 0]; if (nT) { sell.unshift(x); gain += nT * (T.price - taskMin(col, k, q.ask)); } else sell.push(x); lots += (n - nT) * lp; }
    // первым — то, что сейчас пропадает, потом по заданиям станций, дальше — самая большая гора
    const heap = x => (Colony.dumping(col, x[0]) ? 1e9 : 0) + (spill[x[0]] >= 1 ? 7e8 : 0) + (x[3] >= 1 ? 5e8 : 0) + x[1] * Colony.volOf(x[0]); sell.sort((a, b) => heap(b) - heap(a));
    // СПЕРВА СВОИ ЛОТЫ, И НЕ ТОЛЬКО БУРЫ (2026-12-25, 4627: 3 596 своих ЭВМ лежали в лотах, а корабль за 3 суток купил 317 чужих по 1 925): свой лот — комиссия 10 %.
    const back = [], mine = {}; for (const L of exLots()) if (L.owner === own) (mine[L.key] = mine[L.key] || []).push(L);
    const buy = []; for (const q of Q) { if (!(q.buyQty >= 1) || !(q.bid > 0)) continue; let need = q.buyQty;
      if (q.key !== 'equip1') { const M = (mine[q.key] || []).filter(L => L.price * feeOf(L) <= q.bid), n = Math.floor(Math.min(need, M.reduce((x, L) => x + L.qty, 0))); if (n >= 1) { back.push([q.key, n, q.bid, Math.max(...M.map(L => L.price * feeOf(L)))]); need -= n; } }
      const a = exAsk(q.key, own); if (!(need >= 1) || !(a <= q.bid)) continue;
      const n = Math.min(need, exQty(q.key, own, q.bid)); if (n >= 1) buy.push([q.key, n, q.bid, a]); }
    // колония купила бы у банка, но сырья на бирже нет — заявка банку
    for (const q of Q) if (makes(q.key)) { const id = 'buy:' + own + ':' + q.key, N = rawPerComp(q.key.slice(0, -1), +q.key.slice(-1)); let u = 0; for (const r in N) u += N[r] * (RESOURCE_VALUE[r] || 0) * MAKE_K;
      const n = q.buyQty >= 1 && q.bid >= u ? Math.floor(q.buyQty - exQty(q.key, own, q.bid)) : 0; const P = n >= 1 ? vGet(vNew(), q.key, n, pNew(), true) : null; bankWant(id, P && missing(P) ? P.miss : null); }
    const lack = Colony.drillLack(col), take = lack >= 1 ? Math.floor(Math.min(lack, exLots().reduce((a, L) => a + (L.owner === own && L.key === 'equip1' ? L.qty : 0), 0))) : 0;
    // БУРЫ — НА ВЕСЬ БЮДЖЕТ ЗАЯВОК (2026-12-22, Працеце c): деньги делятся между заявками, и батареи, которых на бирже нет, забирали их у буров — 2 бура за рейс
    // при нехватке 137. Чего на бирже нет, за то платить не придётся: буры берём до нехватки на сумму всех заявок, не дороже своей цены.
    if (lack - take >= 1) { const q = Q.find(x => x.key === 'equip1'), a = q && q.bid > 0 ? exAsk('equip1', own) : Infinity;
      if (q && a <= q.bid) { const money = Q.reduce((s, x) => s + (x.buyQty > 0 && x.bid > 0 ? x.buyQty * x.bid : 0), 0) - buy.reduce((s, x) => s + (x[0] === 'equip1' ? 0 : x[1] * x[3]), 0);
        const n = Math.floor(Math.min(lack, exQty('equip1', own, q.bid), money / a)), b = buy.find(x => x[0] === 'equip1');
        if (b) b[1] = Math.max(b[1], n); else if (n >= 1) buy.push(['equip1', n, q.bid, a]); } }
    if (take >= 1) { const b = buy.find(x => x[0] === 'equip1'); if (b && !((b[1] -= take) >= 1)) buy.splice(buy.indexOf(b), 1); }
    const drills = take + (lack >= 1 ? (buy.find(x => x[0] === 'equip1') || [0, 0])[1] : 0);
    if (drill && !(drills >= 1)) return null;
    const value = gain + lots * EX.FEE + buy.concat(back).reduce((a, x) => a + x[1] * (x[2] - x[3]), 0);   // выгода: биржа вместо выброса/ожидания — комиссия как мерка; закупка — разница цен
    const lost = sell.reduce((a, x) => a + (spill[x[0]] > 0 ? x[1] * Colony.volOf(x[0]) : 0), 0);   // пропадёт на складе — везём и дешёвое (выброса быть не должно), от одного трюмного модуля
    if (!(value >= TR.ARB_MIN) && !(drills >= 1) && !(lost >= CARGO_PER_MODULE)) return null;   // без буров флот стоит — выгоду рейса не меряем
    return { star: best.S.star, planet: best.S.planet, tid: best.t.id, name: 'станция торговца #' + (best.t.id % 100), sell, buy, back, value, take, lost };
  }
  // ЛИШНЕЕ СЫРЬЁ ЗАДАНИЮ — НЕ НИЖЕ СЕБЕСТОИМОСТИ, а не своей биржевой цены (2026-12-22, Вемор-762 c: 14 384 лишней воды стояли — просила 14,3, задание платило 14,2).
  // Компоненты — по-прежнему не ниже своей цены: в ней работа.
  const taskMin = (col, k, ask) => RESOURCE_VALUE[k] != null ? Math.min(ask, Colony.saleFloor(col, k)) : ask;
  // выручка за q единиц строки плана продажи: сперва задание, остаток — лотом
  const sellRev = (x, q) => { const t = Math.min(q, x[3] || 0); return t * (x[5] || 0) + (q - t) * (x[4] || x[2]); };
  function exArrive(col, ship, plan, gave, room, now) {
    const own = Colony.colOwner(col), P = { get: () => col.crypto || 0, set: v => { col.crypto = v; } }, ask = {};
    for (const [k, , a] of plan.sell || []) ask[k] = a;
    let listed = 0, bought = 0, paid = 0; const X0 = exStats();
    for (const [k, , a, nT] of plan.sell || []) { if (!(nT >= 1)) continue;   // сперва задания станций, остаток — лотом
      const can = () => Math.floor(Math.min(nT, (gave || {})[k] || 0, (ship.cargo || {})[k] || 0)), A = tkOf('колония: задание станции'); A.take++; let n = 0, sum = 0;
      const off = (m, v) => { if (!(m >= 1)) return; ship.cargo[k] -= m; if (!(ship.cargo[k] > 0)) delete ship.cargo[k]; gave[k] -= m; n += m; sum += v; };
      const S = (World.traderList().find(t => t.id === plan.tid) || {}).station, pr = S ? Colony.bankExPrice(S, k) : 0;
      if (S && can() >= 1) { const r = stationGive(S, k, can(), own); off(r.qty, r.sum); }
      if (S && (exch().tasks || {})[k] && can() >= 1 && pr > taskMin(col, k, a)) { const m = exGive(k, can(), S, own); off(m, m * pr); if (m) Colony.bankCount(k, m, m * pr, 'ex'); }
      if (can() >= 1) { const r = stageGive(k, can(), null, own); off(r.qty, r.sum); }
      if (n >= 1) { P.set(P.get() + sum); paid += sum; tkDone('колония: задание станции', n, sum, n * a, 0); } else A.fail++; }
    for (const k in gave || {}) { const n = Math.floor(Math.min(gave[k], (ship.cargo || {})[k] || 0)); if (!(n >= 1)) continue;
      if (exList(own, plan.tid, k, n, ask[k] || RESOURCE_VALUE[k] || 0, now, { floor: ask[k] || 0 })) { ship.cargo[k] -= n; if (!(ship.cargo[k] > 0)) delete ship.cargo[k]; listed += n;
        if (Colony.noteSold) Colony.noteSold(col, k === 'food' ? 'food1' : k, n, ask[k] || RESOURCE_VALUE[k] || 0); } }   // выставленное лотом — не выкупать дороже
    if (plan.take >= 1) { const n = exTake(own, P, plan.tid, 'equip1', Math.min(plan.take, room() / Math.max(1e-9, Colony.volOf('equip1')))); if (n) { Colony.add(ship.cargo = ship.cargo || {}, 'equip1', n); X0.colDrills = (X0.colDrills || 0) + n; } }
    for (const [k, n0] of plan.back || []) { const n = exTake(own, P, plan.tid, k, Math.min(n0, room() / Math.max(1e-9, Colony.volOf(k)))); if (n >= 1) { Colony.add(ship.cargo = ship.cargo || {}, k, n); X0.colBack = (X0.colBack || 0) + n; } }
    for (const [k, n0, bid] of plan.buy || []) {
      const n = Math.floor(Math.min(n0, room() / Math.max(1e-9, Colony.volOf(k)))); if (!(n >= 1)) continue;
      const r = exBuy(own, P, plan.tid, k, n, bid); if (r.qty) { Colony.add(ship.cargo = ship.cargo || {}, k, r.qty); bought += r.sum; Colony.notePaid(col, k, r.qty, r.sum / r.qty); }
    }
    const X = exStats(); X.colTrips = (X.colTrips || 0) + 1; X.colListed = (X.colListed || 0) + listed; X.colBought = (X.colBought || 0) + bought;
    Colony.note(col, 'Биржа (' + plan.name + '): выставлено ' + listed + ' ед., куплено на ' + Math.round(bought) + (paid ? ', заданий на ' + Math.round(paid) : ''));
    return { listed, bought };
  }
  // свободный корабль колонии стоит дома — задание «продать» торговцу не нужно, колония везёт сама
  const colFreeShip = e => (e.fleet || (e.col && e.col.fleet) || []).some(sh => sh && !sh.dead && sh.landed && sh.star === e.star && sh.planet === e.planet && (!sh.route || sh.route.phase === 'idle'));
  // корабль сел на торговую станцию (свою или чужую): выставить взятое по заказам колоний
  function exDeliver(t, ship, stTid, now) {
    const mine = (t.consign || {})[ship.id]; if (!mine || !mine.length) return;
    for (const x of mine) { const n = Math.floor(Math.min(x.n, (ship.cargo || {})[x.key] || 0)); if (!(n >= 1)) continue;
      ship.cargo[x.key] -= n; if (!(ship.cargo[x.key] > 0)) delete ship.cargo[x.key]; exList(x.owner, stTid, x.key, n, x.own, now, { fee: (x.fee || 0) * n / x.n, by: x.by, floor: x.own }); }
    delete t.consign[ship.id];
  }
  const consigned = (t, ship, k) => ((t.consign || {})[ship.id] || []).reduce((a, x) => a + (x.key === k ? x.n : 0), 0);
  // СТАНЦИЯ НА БИРЖЕ (раз в час): недостача выживания и нужд — сначала свои лоты, потом выкуп у других (дорого — только сутки
  // выживания, «страховка», остальное копать — t.digAsk); излишек, который никто из знакомых колоний не берёт, — лотом по своей
  // средней цене (заплаченной, иначе лучшей известной цене покупки, иначе базовой ценности), склад станции освобождается.
  function stationMarket(tbl, t, S, now) {
    if (now - (t.exAt || -Infinity) < 3600000) return; t.exAt = now;
    const me = trOwner(t), P = trPurse(t);
    const surv = stationSurvRaw(t), need = stationNeedRaw(t), dayUse = Object.keys(surv).length ? stationUse(S) : {};
    for (const k of new Set(Object.keys(surv).concat(Object.keys(need)))) {
      let lack = Math.floor(Math.max(surv[k] || 0, need[k] || 0) - (S.pop > 0 ? 0 : (t.ship.cargo || {})[k] || 0)); if (!(lack >= 1)) continue;   // нужды — уже недостача
      const back = exTake(me, P, t.id, k, lack); if (back) { stIn(S, k, back); Colony.add(S.stock, k, back); lack -= back; }
      if (!(lack >= 1)) continue;
      const svK = surv[k] > 0, empty = svK && !(S.pop > 0), svN = !svK ? 0 : empty ? Math.ceil(surv[k]) : Math.max(0, Math.ceil((dayUse[k] || 0) - (S.stock[k] || 0))), ask = exAsk(k, me, svN); if (!isFinite(ask)) continue;
      // ПУСТОЙ СТАНЦИИ — ВСЁ СРАЗУ, И ДОРОГОЕ (2026-12-24, «прям с биржи научи покупать»): её недостача — минимум, с которым едет вахта, треть его ничего не даёт
      const dear = !empty && RESOURCE_VALUE[k] > 0 && ask > 2 * RESOURCE_VALUE[k];
      if (dear && now < ((t.dearAt || {})[k] || 0)) continue;   // дорогое — страховка раз в сутки (как прежняя закупка у колоний)
      const want = svK ? (dear ? Math.min(lack, surv[k] / Colony.riskDays(S, k)) : empty && ask > 2 * RESOURCE_VALUE[k] ? Math.min(lack, surv[k]) : lack) : (dear ? 0 : lack);
      const cash = svK ? Math.max(0, t.crypto - keepOf(t)) : devCash(t);
      const n = Math.floor(Math.min(want, Colony.roomLeft(S) / Math.max(1e-9, Colony.volOf(k))));
      if (!(n >= 1) || !(cash >= ask)) continue;
      let cap = cash; const cp = { get: () => Math.min(P.get(), cap), set: v => { P.set(P.get() - (cap - v)); cap = v; } };
      const r = exBuy(me, cp, t.id, k, n, null, svN);
      if (r.qty) { stIn(S, k, r.qty); Colony.add(S.stock, k, r.qty); if (!svK) devSpend(t, r.sum); t.stats = t.stats || {}; t.stats.exBought = (t.stats.exBought || 0) + r.sum;
        if (dear) (t.dearAt = t.dearAt || {})[k] = now + 86400000;
        const EB = t.stats.exBy = t.stats.exBy || {}; EB[k] = EB[k] || { n: 0, sum: 0, surv: 0 }; EB[k].n += r.qty; EB[k].sum += Math.round(r.sum); if (svK) EB[k].surv += Math.round(r.sum);
        if (dear && svK) (t.digAsk = t.digAsk || {})[k] = { ask: r.sum / r.qty, until: now + 86400000 }; }
    }
    { const s0 = stationSurplus(S); exOwnGive(t, S.stock, k => s0[k] || 0, reachStars(tbl, t)); exOwnGive(t, S.comp = S.comp || {}, k => k === 'food1' ? (S.sellCap || {}).food1 || 0 : 0, reachStars(tbl, t)); stageLots(t); }   // излишек — сперва в задания биржи и в первый этап заданий колоний
    const sur = stationSurplus(S), R = reachStars(tbl, t), dem = bidDemand(t, now, false, R), bid = bestBid(t, null, null, false, R);
    // СКЛАД ПОЛОН, А НУЖНОГО НЕТ (2026-12-18) — излишек уходит лотом, даже если его берёт знакомая колония: баржа за ним могла и не
    // прийти (станция #0: вода и водород заняли весь склад, реголиту на пищу и пище по заданию места не было, баржа стояла в SOS).
    // Освобождаем ровно место под недостачу, не меньше PRODK.ROOM.
    const vol = k => Math.max(1e-9, Colony.volOf(k)), want = stationNeedRaw(t);
    let room = Math.max(PRODK.ROOM, Object.keys(want).reduce((a, k) => a + want[k] * vol(k), 0) + foodLack(t, true) * vol('food1')) - Colony.roomLeft(S);
    for (const k of Object.keys(sur)) {
      const n = Math.floor(dem[k] > 0 ? Math.min(sur[k], Math.max(0, room) / vol(k)) : sur[k]); if (!(n >= 1)) continue;
      const own = (t.paidAvg || {})[k] || bid[k] || RESOURCE_VALUE[k] || 0;
      if (exList(me, t.id, k, n, own, now)) { stIn(S, k, -n); S.stock[k] -= n; room -= n * vol(k); t.stats = t.stats || {}; t.stats.exListed = (t.stats.exListed || 0) + n; }
    }
  }
  // Первый этап далёких заданий (stageOpen): до чужой звезды торговец обычно не долетает — везёт на ближайшую торговую станцию.
  function farTasks(R, who) { const out = {}; for (const G of stageKeys(R, who)) out[G.k] = { bid: G.price, qty: G.left }; return out; }
  const exTransit = (k, self) => World.traderList().reduce((a, x) => a + [[x.plan, x.ship], [x.plan2, x.ship2]].reduce((b, [P, sh]) => b + (P && P.toEx && P.key === k && sh && !sh.dead && sh !== self.ship ? P.got || P.n || 0 : 0), 0), 0);
  // Корабль рейса первого этапа сел на торговую станцию: сдать банку; задание успели закрыть другие — остаток лотом
  function planList(t, ship, now) {
    const P = t.plan; if (!P || !P.toEx || !(ship.star === P.sell.star && ship.planet === P.sell.planet) || !planHas(t, ship, P)) return false;
    const T0 = World.traderList().find(x => x.station && x.station.star === ship.star && x.station.planet === ship.planet); if (!T0) return false;
    const n = Math.floor(Math.min(P.key === 'food' ? Math.min((t.extra || {})[ship.id + ':food'] || 0, ship.cargo.food - homeFood(t, ship, ship.star)) : ship.cargo[P.key], P.got || Infinity)), r = stageGive(P.key === 'food' ? 'food1' : P.key, n, null, trOwner(t));
    let out = r.qty; if (r.qty) { t.crypto += r.sum; taskSold(P, r.qty, r.sum); t.stats = t.stats || {}; t.stats.bank = (t.stats.bank || 0) + r.sum; }
    if (n - out >= 1 && exList(trOwner(t), T0.id, P.key === 'food' ? 'food1' : P.key, n - out, P.unit || P.toEx, now)) out = n;
    ship.cargo[P.key] -= out; if (!(ship.cargo[P.key] > 0)) delete ship.cargo[P.key];
    if (ownToo(P.key) && t.extra) t.extra[ship.id + ':' + P.key] = 0;
    t.stats = t.stats || {}; t.stats.taskLots = (t.stats.taskLots || 0) + 1; taskEnd(t, ship, now); return true;
  }
  // Корабль с грузом банка сел у колонии — второй этап сдан
  function legDrop(t, ship, now) {
    const r = stageDrop(ship, trPurse(t)); if (!r.qty) return; t.stats = t.stats || {}; t.stats.bank = (t.stats.bank || 0) + r.sum;
    if (t.plan && t.plan.leg2) { taskSold(t.plan, r.qty, r.sum); taskEnd(t, ship, now); }
  }
  // ПЕРВЫЙ ЭТАП ТОВАРОМ, КОТОРЫЙ УЖЕ ЛЕЖИТ НА БИРЖЕ (раз в час): свой лот — за комиссию, чужой — если дешевле оплаты этапа
  function stageLots(t) {
    const me = trOwner(t), PU = trPurse(t);
    for (const G of stageKeys(null, me)) { const k = G.k; let left = G.left, n = 0, buy = 0;
      const own = exLots().find(L => L.owner === me && L.key === k && L.qty >= 1), paid = (t.paidAvg || {})[k] || 0;
      if (own && paid + own.price * feeOf(own) < G.price) { const c0 = PU.get(), m = exTake(me, PU, t.id, k, left); n += m; left -= m; buy += c0 - PU.get() + m * paid; }
      const ask = exAsk(k, me), free0 = Math.max(0, t.crypto - keepOf(t)), cr = left * G.price; let cash = free0 + cr;   // недостачу своих — кредит банка (onLoan)
      if (left >= 1 && ask < G.price && Math.min(left, exQty(k, me, G.price), cash / ask) * (G.price - ask) >= TR.ARB_MIN) {
        onLoan(PU, t.ship, free0, cr, () => { const cp = { get: () => Math.min(PU.get(), cash), set: v => { PU.set(PU.get() - (cash - v)); cash = v; } }, r = exBuy(me, cp, t.id, k, left, G.price); n += r.qty; buy += r.sum; }); }
      if (!(n >= 1)) continue;
      const r = stageGive(k, n, null, me); t.crypto += r.sum; loanRepay(PU, t.ship); t.stats = t.stats || {}; t.stats.bank = (t.stats.bank || 0) + r.sum; tkDone('этап 1: лотом с биржи', r.qty, r.sum, buy * r.qty / n, 0);
      if (n - r.qty >= 1) exList(me, t.id, k, n - r.qty, buy / n, nowEx()); }
  }
  // КОРАБЛЬ НА СТАНЦИИ — ПЕРЕПРОДАЖА С БИРЖИ: лоты, которые знакомые колонии берут по свежей цене не ниже лота с комиссией ÷ TR.ARB
  // (та же мерка, что рейс перепродажи), выкупаются в трюм под спрос; купленное помечено ship.paid — дешевле не продаётся.
  function shipExArb(tbl, t, ship, at, now) {
    const me = trOwner(t), P = trPurse(t), R = reachStars(tbl, t), bid = bestBid(t, null, now, true, R), dem = bidDemand(t, now, true, R);   // выкуп — только под того, до кого долетит
    // ЗАДАНИЕ КОЛОНИИ «КУПИТЬ» (слово пользователя 2026-12-16: «размещать задания на закупку или продажу на биржу, если нет свободных
    // кораблей»): заявка колонии с наградой (reward, Colony.prices) — лот выкупается до её цены покупки; без награды — с выгодой TR.ARB
    const task = {}; for (const [mk, m] of Object.entries(t.mem)) if (R.has(+mk.split(':')[0]) && !(now - m.t > TR.FRESH_MS)) for (const q of m.q) if (q.reward > 0 && q.buyQty > 0) task[q.key] = Math.max(task[q.key] || 0, q.bid);
    const free = () => Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship));
    let cash = Math.max(0, (t.crypto - keepOf(t)) * TR.ARB_SHARE), took = 0;
    for (const k of Object.keys(bid)) {
      const lim = task[k] > 0 ? task[k] : TR.ARB * bid[k], ask = exAsk(k, me); if (!isFinite(ask) || ask > lim) continue;
      const n = Math.floor(Math.min((dem[k] || 0) - ((ship.cargo || {})[k] || 0), free() / Math.max(1e-9, Colony.volOf(k)), cash / ask));
      if (!(n >= 1)) continue;
      const cp = { get: () => Math.min(P.get(), cash), set: v => { P.set(P.get() - (cash - v)); cash = v; } };
      const r = exBuy(me, cp, at, k, n, lim); if (!r.qty) continue;
      Colony.add(ship.cargo = ship.cargo || {}, k, r.qty); took += r.qty;
      const pd = (ship.paid = ship.paid || {})[k] || { n: 0, v: 0 }; pd.v = (pd.v * pd.n + r.sum) / (pd.n + r.qty); pd.n += r.qty; ship.paid[k] = pd;
      t.stats = t.stats || {}; t.stats.exArb = (t.stats.exArb || 0) + r.sum; t.stats.arbCost = (t.stats.arbCost || 0) + r.sum;
    }
    if (took) t.sellNow = true;
  }
  function stationExchange(t, S) {
    const cap = Object.assign({}, stationSurplus(S)), keep = stationKeep(t), kit = kitComp(S);
    for (const k in S.comp || {}) cap[k] = Math.max(0, Math.floor((S.comp[k] || 0) - (keep[k] || 0) - (kit[k] || 0)));
    S.sellCap = cap; S.buyCash = Math.max(0, (t.crypto || 0) - keepOf(t));
  }
  function stationPurse(t) {
    const st = t.station; if (!st) return null;
    if (st.food > 0) { st.comp = st.comp || {}; st.comp.food1 = (st.comp.food1 || 0) + st.food; st.food = 0; }   // прежний отдельный счёт пайка — в общий запас
    const d = Object.getOwnPropertyDescriptor(st, 'crypto');
    // Colony.blank уже повесил на станцию окно в кошелёк ИГРОКА (Colony.wallet) — его заменяем тоже (найдено 2026-12-18: колонии
    // платили торговцам за товар со станции деньгами игрока — стартовая 1 000 уходила за пару часов). Окно прогона (__purse) не трогаем.
    const g = d && d.get;
    if (!g || (!g.__trader && !g.__purse)) {
      const get = () => t.crypto; get.__trader = true;
      Object.defineProperty(st, 'crypto', { get, set: v => { t.crypto = v; }, enumerable: false, configurable: true });
    }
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
  // ДЕНЬГИ НА ПАЁК НЕ ТРАТЯТСЯ (2026-12-14, 11 кораблей торговцев в SOS на 40-х сутках): торговцы спускали кошелёк на буры,
  // нужды станции и заказы до нуля (8 из 12 — меньше 7 000 крипты) и потом не могли купить пищу. Запас — паёк всего флота и
  // вахты станции на TR.FOOD_DAYS суток по цене пищи 1 ур. (тот же срок пайка, нового нет), не меньше прежних TR.KEEP.
  function keepOf(t) {
    const ships = [t.ship, t.ship2, t.rescue].concat((t.station && t.station.fleet) || []).filter(x => x && !x.dead);
    const people = ships.reduce((a, x) => a + Ship.crew(x), 0) + ((t.station && t.station.pop) || 0);
    // ПАЁК, КОТОРЫЙ УЖЕ ЕСТЬ, ДЕНЕГ НЕ ДЕРЖИТ (2026-12-15): ферма станции кормит людей торговца сама, пища на складе станции и в
    // трюмах уже куплена. Прежде бронь была на всю пищу 10 суток по 204 крипты за штуку — 1,18 млн при кошельке 100 тыс.: свободных
    // денег не было ни у одного торговца, и за 20 суток ни одного рейса перепродажи (arbPlans: cash = 0).
    const S = t.station, F = (S && S.comp) || {};
    if (S && liveB(S, 'farm')) return TR.KEEP;
    const have = [1, 2, 3].reduce((a, l) => a + (F['food' + l] || 0), 0) + ships.reduce((a, x) => a + Ship.cargoRations(x), 0);
    return Math.max(TR.KEEP, (people * COL.FOOD_PER_POP * COL.DAY_TICKS * TR.FOOD_DAYS - have) * valueOfComp('food', 1));
  }
  // РАЗВИТИЕ — ТОЛЬКО НА ПРИБЫЛЬ ТОРГОВЛИ (слово пользователя 2026-12-15: «торговцам следует следить за торговым балансом, чтоб на
  // развитие покупать то, что выручено торговлей с плюсом, а не уходить в минус»): прибыль = продано − куплено на перепродажу;
  // развитие (нужды станции, сырьё фермы и пищи, буры, заказ компонентов) тратит не больше прибыли за вычетом прежних трат на
  // развитие и не больше свободных денег сверх пайка. Прогон 0→20 2026-12-15: без этого 432 тыс. на нужды станций при выручке 189 тыс.
  function devCash(t) {
    const st = t.stats || {}, earned = (st.sold || 0) - (st.arbCost || 0);
    return Math.max(0, Math.min(t.crypto - keepOf(t), earned - (st.devSpent || 0)));
  }
  const devSpend = (t, v) => { if (v > 0) { t.stats = t.stats || {}; t.stats.devSpent = (t.stats.devSpent || 0) + v; } };
  const TR = { PROC_K: 0.7, PROC_HOLD: 0.5, PROC_CASH: 0.5,   // переработка: сырьё ≤ 70 % цены пищи, ≤ половины трюма и свободных денег (ДОПУЩЕНИЯ, 2026-12-14)
    MEM: 1000, FULL: 0.9, ARB: 0.7, ARB_SHARE: 0.5, FOOD_DAYS: 10,   /* ближнему — риск ниже (колонии рядом) */ DRILLS: 200, IDLE_MS: 600000 /* такт (2026-12-29, прежде час) */, HUNT_MS: 12 * 3600000, NOMINE_MS: 24 * 3600000, KEEP: 3000 , DUTY_MS: 6 * 3600000, HOP_SEC: 600, ARB_MIN: 1000, ARB_BAD_MS: 24 * 3600000, SCOUT_MS: 3600000, SWITCH: 1.2, FRESH_MS: 6 * 3600000, CREW_MS: 2 * 86400000, FAR_TRY: 12 };   // FAR_TRY — сколько ближайших звёзд проверять на досягаемость при поиске добычи (допущение)   // CREW_MS — срок задания «доставить вахту» (допущение)   // FRESH_MS — цены для плана перепродажи не старше 6 ч (допущение)   // ARB_MIN — выгода рейса перепродажи; SCOUT_MS — разведка и пересмотр заданий кораблей раз в час (слово пользователя 2026-12-13: «12 часов долго, можно раз в час»); SWITCH — новое дело должно быть выгоднее нынешнего в 1,2 раза (допущения)   // HOP_SEC — посадка между прыжками (допущение)
  // БУРОВ НА КОРАБЛЬ — TR.DRILLS НА КАЖДЫЙ ШАХТЁР (2026-12-25, «рост расхода буров не забудь учесть»): корабль снимает всеми
  // шахтёрами за такт (Ship.advance), бур — на съём; прежде 200 на корабль — сутки с лишним одного шахтёра, у клипера с 5 — 7 часов.
  const drillsFor = ship => TR.DRILLS * Math.max(1, ship ? Ship.miners(ship).length : 1);
  const sysCache = {};
  const sysOf = star => sysCache[star] || (sysCache[star] = systemOf(World.galaxy().stars[star]));
  const bodyOf = (star, i) => sysBody(sysOf(star), i);
  const trPurse = t => ({ owner: trOwner(t), get: () => t.crypto, set: v => { t.crypto = v; } });
  const trOwner = t => t.owner || 'trader:' + t.id;   // t.owner — колония со спасателем (colRescuer), 'npc:<звезда>'
  // Что известно о ценах: лучшая цена покупки (bid) каждого товара среди запомненных колоний, кроме except.
  // now — только свежие цены (не старше TR.FRESH_MS, как у плана перепродажи): по старой памяти «кто-то купит» корабль забирал со
  // станции то, что сам выгрузил прошлой посадкой, и колония не брала (круг «станция ↔ корабль», 2026-12-14).
  // Сколько всего купят колонии по свежим ценам (buyQty уже с пределом места и денег колонии, tradeQuote) — столько и забирать
  // со станции на продажу (2026-12-14: торговец #0 забирал 17 тыс. криолёда при спросе всех колоний ≈ 9 тыс. — остаток вёз назад).
  // Задание биржи (bank 'ex') стоит на всех станциях сразу, но оно одно — считается один раз. noEx — без заданий биржи (выкуп лотов).
  // reach — только места, куда торговец долетит (Set звёзд, reachStars): товар под недосягаемого покупателя идёт лотом на биржу
  const reachStars = (tbl, t) => { const out = new Set(), no = new Set(); for (const k in t.mem) { const s = +k.split(':')[0]; if (out.has(s) || no.has(s)) continue; (canReach(tbl, t, s) ? out : no).add(s); } return out; };
  function bidDemand(t, now, noEx, reach) {
    const out = {}, ex = {};
    for (const k in t.mem) if (!(reach && !reach.has(+k.split(':')[0])) && !(now - t.mem[k].t > TR.FRESH_MS)) for (const q of t.mem[k].q) if (q.buyQty > 0) {
      if (q.bank === 'ex') { if (noEx || ex[q.key]) continue; ex[q.key] = 1; }
      out[q.key] = (out[q.key] || 0) + q.buyQty; }
    return out;
  }
  function bestBid(t, except, now, noEx, reach) {
    const out = {};
    for (const k in t.mem) if (k !== except && !(reach && !reach.has(+k.split(':')[0])) && !(now != null && now - t.mem[k].t > TR.FRESH_MS)) for (const q of t.mem[k].q) if (q.buyQty > 0 && !(noEx && q.bank === 'ex') && !(out[q.key] >= q.bid)) out[q.key] = q.bid;
    return out;
  }
  // РЫНОК ТОРГОВЦА — ВСЕ КОЛОНИИ ГАЛАКТИКИ И ВАХТЫ В ДАЛЬНОСТИ ПОЛЁТА (слово пользователя 2026-12-13: «дай возможность торговцу
  // видеть все субколонии в радиусе полёта и все колонии галактики основные, чтоб они могли шире смотреть на торговлю»).
  // Прежде торговец знал цены только 5 последних посещённых колоний (t.mem), вахт колоний не видел вовсе. Место торговли —
  // колония NPC или её вахта (col.npcSubs); сделка с вахтой — тем же Colony.trade, кошелёк у вахты свой.
  // БИРЖА СТАНЦИИ ТОРГОВЦА (ТЗ §8.38 «Биржа станции», слово пользователя 2026-12-14: «установить цены на торговых станциях
  // на бирже»): станция — колония, цены ей считает тот же Colony.prices, сделка — тот же Colony.trade. С ней торгуют игрок и
  // ДРУГИЕ торговцы; своему торговцу станция не рынок, а свой склад (me — торговец, который спрашивает).
  // Субколонии колонии NPC: в игре — col.npcSubs, в прогоне tools/colony.js — e.subs (их ведёт прогон). Одна точка доступа.
  const subsOf = e => e.subs || (e.col && e.col.npcSubs) || {};
  function marketAt(star, planet, me) {
    if (me && me.station && me.station.star === star && me.station.planet === planet) return null;   // свой дом — не рынок, даже если на том же месте чужая станция (2026-12-24, #3)
    for (const e of World.npcList()) {
      if (e.star === star && e.planet === planet) return { star, planet, col: e.col, main: true };
      const c = (subsOf(e) || {})[star + ':' + planet];
      if (c && !dead(c)) return { star, planet, col: c, main: false, home: e };
    }
    for (const x of World.traderList()) { const S = x.station;
      if (S && S.star === star && S.planet === planet && !(me && me === x)) { stationPurse(x); return { star, planet, col: S, main: false, station: x.id }; } }
    for (const x of playerMarkets()) if (x.star === star && x.planet === planet) return x;
    return null;
  }
  // КОЛОНИИ ИГРОКОВ С АВТОУПРАВЛЕНИЕМ — РЫНОК ТОРГОВЦЕВ (слово пользователя 2026-12-30): цены и количества — col.mgmt (Colony.tradeQuote); товар
  // торговец на биржу у них не забирает и свой склад там не держит — это порядок колоний NPC
  const playerMarkets = () => (World.playerColonies ? World.playerColonies() : World.colonyList ? World.colonyList() : []).filter(x => x.col && Colony.isPlayerCol(x.col))
    .map(x => ({ star: x.star, planet: x.planet, col: x.col, main: false, player: true }))
    .concat((World.pirateList ? World.pirateList() : []).filter(p => p.col && p.col.ptasks && !(p.ship && p.ship.dead)).map(p => ({ star: p.star, planet: p.planet, col: p.col, main: false, player: true })));   // задания пиратских станций берут и торговцы
  const npcAt = (star, planet) => (marketAt(star, planet) || {}).col || null;
  // ВСЕ РЫНКИ ДЛЯ РАЗВЕДКИ — КОЛОНИИ И ИХ СУБКОЛОНИИ (2026-12-15): разведка ходила только по World.npcList(), субколоний
  // в памяти торговцев не было ни одной, и их заявки (вода и водород тысячами, бюджет базы ~1 млн) за 20 суток никто не видел.
  function marketList() {
    const out = [];
    for (const e of World.npcList()) { out.push({ star: e.star, planet: e.planet });
      for (const [k, c] of Object.entries(subsOf(e) || {})) { if (dead(c)) continue; const [s2, p2] = k.split(':').map(Number); out.push({ star: s2, planet: p2, sub: true }); } }
    return out;
  }
  // Тела звезды, где копают колонии NPC: остановки маршрутов их кораблей и места их субколоний. Баржа торговца, копающая на продажу,
  // туда не садится (прогон 0→20 2026-12-15: баржи копали криолёд на остановках маршрутов родных колоний, две колонии остались
  // без криолёда на содержание, снос ферм и купола, гибель).
  function colonyBusy(star) {
    const out = new Set();
    for (const e of World.npcList()) {
      for (const k of Object.keys(subsOf(e) || {})) { const [s2, p2] = k.split(':').map(Number); if (s2 === star) out.add(p2); }
      for (const sh of (e.fleet || e.col.fleet || [])) { const r = sh && sh.route; if (!r) continue;
        for (const x of [].concat((r.line && r.line.stops) || [], (r.nextLine && r.nextLine.stops) || [])) if (x.star === star) out.add(x.planet); }
    }
    return out;
  }
  // СКАН РЫНКА — ПЕРЕД КАЖДЫМ ПОИСКОМ СДЕЛКИ ИЛИ ЗАДАНИЯ (слово пользователя 2026-12-15: «нужно делать сканирование каждый раз,
  // когда биржа собирается найти новую сделку или взять новое задание»; marketView в decide и в dispatch). Котировки — одни на всех
  // торговцев на такт колонии: цены колонии от того, кто спрашивает, не зависят и меняются только тактом.
  // Память — по тактам, последние 3: торговцы догоняют время вперемешку, и память одного такта пересчитывала рынок по 8–21 разу за такт (замер 2026-12-31)
  const mktCache = new Map();
  function marketAll(now, surfaceOf) {
    const slot = Math.floor(now / COL.TICK_MS);
    const kept = mktCache.get(slot); if (kept) return kept;
    const list = [], groups = World.npcList().map(e => [{ star: e.star, planet: e.planet, col: e.col, main: true }].concat(
      Object.keys(subsOf(e) || {}).filter(key => subsOf(e)[key] && !dead(subsOf(e)[key])).map(key => { const [s2, p2] = key.split(':').map(Number); return { star: s2, planet: p2, col: subsOf(e)[key], main: false }; })));
    // станции торговцев — тоже рынок (ТЗ §8.38 «Биржа станции»); свою торговец пропускает в marketView
    groups.push(World.traderList().filter(x => x.station).map(x => { stationPurse(x); return { star: x.station.star, planet: x.station.planet, col: x.station, main: false, station: x.id }; }));
    groups.push(playerMarkets());   // колонии игроков с автоуправлением
    for (const places of groups) {
      for (const m of places) {
        const sf = surfaceOf(m.star, m.planet); if (!sf) continue;
        let Q = null, PQ = null; try { Q = Colony.tradeQuote(m.col, sf) || []; PQ = m.main ? Colony.paxQuote(m.col, sf) : null; } catch (err) { continue; }
        list.push(Object.assign({}, m, { q: Q.map(q => ({ key: q.key, bid: q.bid, ask: q.ask, buyQty: q.bank && q.bank.stage ? 0 : q.buyQty, sellQty: q.sellQty, bank: q.bank && !q.bank.stage ? (q.bank.ex ? 'ex' : 'col') : undefined })), pax: PQ ? { qty: PQ.qty, ask: PQ.ask } : null }));
      }
    }
    mktCache.set(slot, list); if (mktCache.size > 3) mktCache.delete(Math.min(...mktCache.keys()));
    return list;
  }
  // задание биржи этому торговцу — без доли, которую создал его же выкуп (exAllow)
  const exMine = (t, q, m) => q.bank && !slotOk(trOwner(t), q.bank === 'ex' ? 'ex' : m.star + ':' + m.planet) ? Object.assign({}, q, { buyQty: 0 }) : q.bank === 'ex' ? Object.assign({}, q, { buyQty: Math.min(q.buyQty, exAllow(q.key, trOwner(t))) }) : q;
  // Память торговца = весь видимый рынок: основные колонии — все, вахты — те, до которых он долетает.
  function marketView(tbl, t, now, surfaceOf) {
    const seen = {};
    for (const m of marketAll(now, surfaceOf)) {
      if (m.station === t.id) continue;   // своя станция — не рынок
      if (!m.main && !m.player && !canReach(tbl, t, m.star)) continue;   // колония игрока — рынок наравне с основными колониями NPC
      const k = m.star + ':' + m.planet; seen[k] = 1;
      t.mem[k] = { t: now, q: m.q.map(q => exMine(t, q, m)), pax: m.pax, sub: !m.main && !m.player };
    }
    for (const k in t.mem) if (!seen[k] && !marketAt(...k.split(':').map(Number), t)) delete t.mem[k];
  }
  function remember(t, e, surf, now) {
    const Q = Colony.tradeQuote(e.col, surf) || [];
    const PQ = Colony.paxQuote(e.col, surf);
    t.mem[e.star + ':' + e.planet] = { t: now, q: Q.map(q => ({ key: q.key, bid: q.bid, ask: q.ask, buyQty: q.bank && q.bank.stage ? 0 : q.buyQty, sellQty: q.sellQty, reward: q.reward || 0, bank: q.bank && !q.bank.stage ? (q.bank.ex ? 'ex' : 'col') : undefined })).map(q => exMine(t, q, e)),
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
    const deal = (q, v) => { const F = exFlow('food'); F.o += q; F.ov = (F.ov || 0) + v; };   // средняя цена пищи — по покупкам пайка у колоний (на бирже её почти нет)
    if (r.qty) { sum += r.sum; left -= r.qty; deal(r.qty, r.sum); }
    for (const l of [2, 3]) {
      if (!(left >= 1)) break;
      const v = COL.DOME_MEAL[1].food / COL.DOME_MEAL[l].food, key = 'food' + l;
      const n = Math.min(Math.ceil(left / v), Math.floor(room() / v)); if (!(n >= 1)) break;
      const before = (ship.cargo || {})[key] || 0, r2 = Colony.trade(e.col, surf, ship, key, n, 'buy', room(), P);
      if (!r2.qty) continue;
      sum += r2.sum; left -= r2.qty * v; deal(r2.qty * v, r2.sum);
      // купленное остаётся пищей своего уровня: паёк из неё — по общей мере (Ship.cargoRations), в ЖО — со своей сытостью (holdToLife, 2026-12-29)
    }
    return sum;
  }
  // Корабль сел у колонии: запомнить цены, продать, что она берёт, докупить пищу и буры, закупиться на перепродажу.
  // СКОЛЬКО ТОВАРА ТРЮМА ПРОДАМ ПО ЭТОЙ ЦЕНЕ — ОДНА МЕРКА НА «ЛЕТЕТЬ ПРОДАТЬ» И НА СДЕЛКУ (2026-12-24): decide летел с биомассой, купленной по 33, к покупателю по 24, сделка
  // её дешевле купленного не отдавала, и баржа #9 кружила станция — вахта по кругу раз в четыре минуты.
  function saleQty(t, ship, k, bid) {
    const C = ship.cargo || {}, kc = kitComp(t.station)[k] ? Math.max(0, kitComp(t.station)[k] - ((t.station.comp || {})[k] || 0)) : 0;
    const free = (C[k] || 0) - kc - ((t.stRaw || {})[ship.id + ':' + k] || 0) - consigned(t, ship, k), pd = (ship.paid || {})[k], n = pd ? Math.min(pd.n, C[k] || 0) : 0;
    return Math.max(0, Math.floor(n >= 1 && !(bid > pd.v) ? Math.min(free, (C[k] || 0) - n) : free));
  }
  // СКОЛЬКО ПАЙКА КОРАБЛЬ КУПИТ У КОЛОНИИ ЗВЕЗДЫ star — ОДНА МЕРКА НА СДЕЛКУ И НА «ЗА ПИЩЕЙ К КОЛОНИИ» (2026-12-24, #9: летел за пищей, а при посадке в системе своей
  // станции с фермой её не брал — 50 вылетов за 12 часов). Без фермы главному — месяц: пища в трюме = дальность прыжков.
  function rationWant(t, ship, star) {
    const crew = Ship.crew(ship), ownFarm = t.station && liveB(t.station, 'farm');
    if (ownFarm && star === t.station.star && (ship.food || 0) >= crew * COL.DAY_TICKS) return 0;
    return foodLoad(ship, Math.max(homeFood(t, ship, star), crew * (ownFarm ? PRODK.LOW : t.near ? TR.FOOD_DAYS : TRADER_FOOD_DAYS) * COL.DAY_TICKS)) - Ship.cargoRations(ship);
  }
  function atColony(tbl, t, e, surf, now) {
    const ship = t.ship, P = trPurse(t), key = e.star + ':' + e.planet;
    remember(t, e, surf, now);
    let sold = 0, bought = 0;
    const room = () => Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship));
    for (const k of Object.keys(ship.cargo || {})) {
      // своё жизнеобеспечение и буры не продаём — кроме излишков станции, взятых на продажу (t.extra)
      const xk = ship.id + ':' + k, kc = kitComp(t.station)[k] ? Math.max(0, kitComp(t.station)[k] - ((t.station.comp || {})[k] || 0)) : 0;
      const extra = (k === 'food' || k === 'equip1') ? Math.min((t.extra || {})[xk] || 0, ship.cargo[k] - (k === 'food' ? homeFood(t, ship, ship.star) : 0)) : ship.cargo[k] - kc - ((t.stRaw || {})[xk] || 0) - consigned(t, ship, k);   // взятое на биржу — не продаём   // купленное на ферму станции — не продаём
      if (!(extra >= 1)) continue;
      // НЕ ДЕШЕВЛЕ ЦЕНЫ ПОКУПКИ (проверка «туда-сюда» 2026-12-14; продавец решает сам): купленное (ship.paid — сколько и по
      // средней цене, пишет Colony.trade) продаётся только дороже, иначе торговец, купив у колонии, тут же сдавал бы ей же
      // товар обратно по её цене покупки — она всегда ниже цены продажи.
      const pd = (ship.paid || {})[k]; if (pd) { pd.n = Math.min(pd.n, ship.cargo[k] || 0); if (!(pd.n >= 1)) delete ship.paid[k]; }
      // держим только купленные штуки, накопанное рядом с ними продаём (2026-12-18: одна купленная партия запирала весь трюм)
      let out = extra;
      if (pd && pd.n >= 1) { const q0 = (Colony.tradeQuote(e.col, surf) || []).find(x => x.key === k); if (!(q0 && q0.bid > pd.v)) { out = k === 'food' || k === 'equip1' ? Math.min(extra, (ship.cargo[k] || 0) - pd.n) : saleQty(t, ship, k, q0 ? q0.bid : 0); if (!(out >= 1)) continue; } }
      const r = Colony.trade(e.col, surf, ship, k, Math.floor(out), 'sell', 0, P);
      if (r.qty && (k === 'food' || k === 'equip1')) { t.extra[xk] -= r.qty; t.stats = t.stats || {}; t.stats.ownSold = (t.stats.ownSold || 0) + r.sum; }
      if (r.qty) sold += r.sum;
      if (r.qty && r.bank) { t.stats = t.stats || {}; t.stats.bank = (t.stats.bank || 0) + r.sum;
        if (t.plan && t.plan.task && t.plan.key === k && t.plan.got) taskSold(t.plan, r.qty, r.sum); else tkDone('попутно: накопанное и своё', r.qty, r.sum, r.qty * (pd ? pd.v : 0), 0); }   // заработок на заданиях банка
      if (r.qty && t.arb && t.arb[k] > 0) {                       // перепродажа: выручка минус цена покупки
        t.stats = t.stats || {}; t.stats.arbProfit = (t.stats.arbProfit || 0) + r.sum - r.qty * t.arb[k];
        t.stats.arbQty = (t.stats.arbQty || 0) + r.qty;
        if (!(ship.cargo[k] >= 1)) delete t.arb[k];
      }
    }
    if (t.station && !e.player) holdAtColony(t, e, surf, room, P);
    if (e.station != null) { exDeliver(t, ship, e.station, now); shipExArb(tbl, t, ship, e.station, now); }   // чужая торговая станция — та же биржа
    else if (!e.player) exConsign(tbl, t, e, surf, ship, room);   // колония NPC: забрать её товар на биржу (заказ «продать»)
    // ПАЁК — СВОЕЙ ВЫРАБОТКОЙ (слово пользователя 2026-12-13): есть ферма на станции — у колонии берём только на дорогу домой
    // (PRODK.LOW суток), полный паёк даёт станция (stationSupply). Покупка на месяц у колоний съедала все деньги торговца:
    // штука пищи 400–1 600 крипты, член экипажа ест 144 в сутки (≈ 100 тыс. за 10 суток у большинства торговцев).
    const crew = Ship.crew(ship), ownFarm = t.station && liveB(t.station, 'farm');   // НЕ требовать живой вахты: 2026-12-14 пробовал — торговцы с деньгами спустили на паёк 96–167 тыс. за двое суток
    // В СИСТЕМЕ СВОЕЙ СТАНЦИИ С ФЕРМОЙ — НЕ ПОКУПАЕМ (разбор SOS 2026-12-15): дорога домой — часы, ЖО корабля их покрывает, а паёк на
    // PRODK.LOW суток по цене колонии (до 1 600 за штуку) за раз съедал 26 тыс.; торговцы #2, #7, #9 так разорились и встали в SOS
    const foodWant = rationWant(t, ship, e.star);
    const byK = (k, v) => { t.stats = t.stats || {}; const B = t.stats.byKey = t.stats.byKey || {}; B[k] = (B[k] || 0) + Math.round(v); };
    if (foodWant > 0) { const s1 = buyRation(e, surf, ship, foodWant, room, P); if (s1) { bought += s1; byK('food', s1); } }
    // СЫРЬЁ НА ФЕРМУ СТАНЦИИ (решение пользователя 2026-12-14: «торговцы всё тратят на пищу, которую могли бы производить сами… и ещё
    // покупая излишки на колониях»): на станции есть ферма — недостачу её сырья (stationNeedRaw, тот же расчёт нужд) докупаем
    // здесь, если пища из него (рецепт пищи 1 ур. ÷ выход фермы) дешевле готовой пищи у этой колонии. Дешёвым оно бывает, когда
    // колония его выбрасывает (TRADE.F_DUMP). Деньги — доля TR.ARB_SHARE кошелька, без брони пайка: это и есть деньги на пищу. Купленное помечено
    // (t.stRaw) — по дороге не продаётся, на станции выгружается (нужды станции).
    // АВТОНОМНОСТЬ СТАНЦИИ (слово пользователя 2026-12-15: «жить автономно без планеты донора торговли сначала»): сырьё фермы
    // копает добывающий флот станции — торговый корабль его у колоний не покупает (прогон 0→7: 139 тыс. на сырьё фермы, склад
    // переполнен, купленное ушло за борт).
    if (ownFarm && !(tradeShip(t, ship) && (t.station.fleet || []).some(x => !x.dead))) {
      const M = (t.mem[key] || { q: [] }).q, qk = k => M.find(q => q.key === k) || {}, R = Colony.compCost('food', 1);
      const fl = Math.max(1, ...(t.station.buildings || []).filter(b => !b.dead && b.kind === 'farm').map(b => b.lvl || 1));
      const y = FARM_FOOD_YIELD[1][Math.min(3, fl) - 1] || 1;
      const via = Object.keys(R).reduce((a, k) => a + R[k] * (qk(k).ask > 0 ? qk(k).ask : Infinity), 0) / y;
      const fAsk = qk('food').ask > 0 ? qk('food').ask : valueOfComp('food', 1);
      t.farmLast = { via: Math.round(via), fAsk: Math.round(fAsk), at: key, need: stationNeedRaw(t) };   // для разбора: пища из сырья против готовой
      if (via < fAsk) {
        const need = stationNeedRaw(t), xs = t.stRaw = t.stRaw || {};
        // ПАРОЙ ПО РЕЦЕПТУ (прогон 0→20 2026-12-14: торговец #0 купил сырья фермы на 94 тыс., вахты так и не было — одна вода без
        // реголита пищи не даёт): наборов — сколько соберётся из склада станции, трюма и продажи здесь; каждого — до этих наборов.
        const hasK = k => ((t.station.stock || {})[k] || 0) + ((ship.cargo || {})[k] || 0);
        const sets = Math.min(...Object.keys(R).map(k => (hasK(k) + (qk(k).sellQty || 0)) / R[k]));
        for (const k of Object.keys(R)) {
          const q = qk(k), have = (ship.cargo || {})[k] || 0, cash = devCash(t);   // это деньги на пищу — запас на паёк (keepOf) их не держит: паёк buyRation тоже покупается без него
          const n = Math.floor(Math.min((need[k] || 0) - have, sets * R[k] - hasK(k), q.sellQty || 0, cash / q.ask, room() / Math.max(1e-9, Colony.volOf(k))));
          if (!(n >= 1)) continue;
          const r = Colony.trade(e.col, surf, ship, k, n, 'buy', room(), P);
          if (r.qty) { bought += r.sum; byK('farmRaw', r.sum); devSpend(t, r.sum); xs[ship.id + ':' + k] = (xs[ship.id + ':' + k] || 0) + r.qty; }
        }
      }
    }
    const drillWant = drillsFor(ship) - ((ship.cargo || {}).equip1 || 0);
    // Буры — не дороже двойной цены рецепта и не больше 30 % свободных денег: в молодом мире буры редки и дороги, и первый
    // прогон показал, что торговцы спускали на них весь кошелёк, а продать накопанное было некому.
    const dq = (t.mem[key].q.find(q => q.key === 'equip1') || {}), dCap = dq.ask > 0 && dq.ask <= 2 * valueOfComp('equip', 1)
      ? Math.floor(devCash(t) / dq.ask) : 0;
    // БУРЫ ДЕЛАЕМ САМИ (слово пользователя 2026-12-13): производство на станции стоит — у колоний буры не покупаем, за ними
    // летим на станцию (решение «за бурами на станцию» в decide); покупка — только пока своего производства нет.
    if (drillWant > 0 && dCap > 0 && !(t.station && prodOn(t.station))) { const r = Colony.trade(e.col, surf, ship, 'equip1', Math.min(drillWant, dCap), 'buy', room(), P); if (r.qty) { bought += r.sum; byK('equip1', r.sum); devSpend(t, r.sum); } }
    // ДЛЯ СТАНЦИИ — ТОЛЬКО КОЛОНИСТЫ (слово пользователя 2026-12-13 «убрать закупку для станций»): сырьё на постройки, пищу и
    // батареи станция берёт сама, как колония (заказ производству, ферма, генератор, маршрут клипера). Закупка у колоний
    // съедала деньги торговца: батареи станции — 969 тыс. крипты у 12 торговцев за 10 суток, 9 из 12 разорились.
    // Людей станция сама не делает — колонистов на вахту по-прежнему покупает торговец.
    // НЕДОСТАЧА СТАНЦИИ — ПОКУПКОЙ, КАК У КОЛОНИИ НА БИРЖЕ (слово пользователя 2026-12-14: «купить-то можно»; «станция должна
    // уметь то, что умеют колонии»). Сводка по статьям (d24): у каждой станции нет одного базового сырья — водорода, воды,
    // реголита или криолёда, — из-за него стоят пища, батареи, буры и компоненты содержания реактора; единственный подвозчик
    // (клипер станции) — в SOS без пищи. Покупаем то, что просит Colony.needs станции (stationNeedRaw — та же мерка, что
    // путевой лист колонии), у колонии, где сели; раз в сутки, не больше половины денег сверх запаса.
    // СЫРЬЁ НА ПЕРЕРАБОТКУ (решение пользователя 2026-12-14: «продавать тем, кто знает, что с этим делать: колония получает деньги
    // за отходы, торговец — товар с наценкой; нужно научить торговцев скупать это»; «торговцы смогут зарабатывать на переработке
    // лишнего сырья в продукт и кормить свои вахты»). Есть ферма на станции — покупаем воду и реголит по рецепту пищи 1 ур.
    // (Colony.compCost('food', 1)), если сырьё на штуку дешевле лучшей известной цены покупки пищи × PROC_K; не больше
    // PROC_HOLD трюма и PROC_CASH денег сверх паёчного запаса. Везёт на станцию (выгрузка — как добыча), ферма станции
    // перерабатывает всё, что есть (farmFood: станция — без предела запаса), пища вахте и кораблям, излишек — на продажу.
    if (t.station && liveB(t.station, 'farm')) {
      const R = Colony.compCost('food', 1), Q = t.mem[key].q || [], fb = bestBid(t, key).food || 0;
      const qs = Object.keys(R).map(k => Q.find(x => x.key === k));
      const unit = qs.every(q => q && q.sellQty > 0 && q.ask > 0) ? Object.keys(R).reduce((a, k, i) => a + R[k] * qs[i].ask, 0) : Infinity;
      if (fb > 0 && unit < fb * TR.PROC_K) {
        const per = Object.values(R).reduce((a, v) => a + v, 0);   // единиц сырья на штуку пищи
        let n = Math.floor(Math.min(room() * TR.PROC_HOLD / per, devCash(t) / unit,
          ...Object.keys(R).map((k, i) => qs[i].sellQty / R[k])));
        if (n >= 1) for (const k of Object.keys(R)) { const r = Colony.trade(e.col, surf, ship, k, n * R[k], 'buy', room(), P); if (r.qty) { bought += r.sum; byK('сырьё на пищу', r.sum); devSpend(t, r.sum); } }
      }
    }
    // НАБОР СВОЕЙ ВАХТЫ — ПОКУПКОЙ (слово пользователя 2026-12-24: «а реголит будут покупать»): чего станции не хватает до набора шахты сверх её очередей
    if (t.station && t.station.digNeed) { const S = t.station, Q = (S.queues || {}).need || {}, D = digRaw(S);
      for (const k in D) {
        const q = (t.mem[key].q || []).find(x => x.key === k); if (!q || !(q.sellQty > 0) || !(q.ask > 0) || q.ask > 2 * RESOURCE_VALUE[k]) continue;
        const lack = ['upkeep', 'energy', 'subs', 'reserve'].reduce((a, z) => a + ((Q[z] || {})[k] || 0), 0) - (S.stock[k] || 0) - ((ship.cargo || {})[k] || 0);
        const n = Math.floor(Math.min(lack, q.sellQty, Math.max(0, t.crypto - keepOf(t)) / q.ask, room() / Colony.volOf(k)));
        if (n >= 1) { const r = Colony.trade(e.col, surf, ship, k, n, 'buy', room(), P); if (r.qty) { bought += r.sum; byK('набор вахты станции', r.sum); } }
      } }
    // ТО, БЕЗ ЧЕГО СТАНЦИЯ НЕ РАБОТАЕТ (stationSurvRaw: содержание, буры и энергоносители) — ПОКУПКОЙ У КОЛОНИЙ (слова пользователя 2026-12-29: «разрешаю покупать
    // лоты и сырьё на колониях станции»; «зачем такое ограничение… не надо»; «не покупать развитие»): при каждой посадке и со своим флотом станции, на кошелёк
    // сверх запаса (keepOf), по цене продавца; дорогое — только сутки до подвоза (2026-12-16). Развитие станции (stationNeedRaw) не покупается — его копит флот:
    // проба с ним разорила торговцев за 3 суток (кошельки 95–737 тыс. → 3 тыс., продаж 0).
    const survN = stationSurvRaw(t);
    if (t.station && Object.keys(survN).length) {
      const NR = survN, surv = () => true, xs = t.stRaw = t.stRaw || {}, empty = !(t.station.pop > 0);   // пустой станции — всё сразу, и дорогое
      const cash = () => Math.max(0, t.crypto - keepOf(t));
      for (const k of Object.keys(NR).sort((a, b) => (RESOURCE_VALUE[a] || 0) - (RESOURCE_VALUE[b] || 0))) {   // дешёвое — первым
        const lack = Math.floor(NR[k] - ((ship.cargo || {})[k] || 0)), q = (t.mem[key].q || []).find(x => x.key === k);
        if (!(lack >= 1) || !q || !(q.sellQty > 0) || !(q.ask > 0)) continue;
        // СТРАХОВКА, А НЕ ЗАПАС (слово пользователя 2026-12-16: «вопрос в цене закупа и страховании риска»): дороже двойной цены (мерка
        // буров) — только сутки выживания до подвоза (нужда на срок риска ÷ срок риска; stationUse не годится — в нём и ферма на продажу),
        // остальное копает баржа по цене этой закупки (t.digAsk); дёшево — весь срок риска. Торговец #3 купил 910 воды на 102 тыс.
        const dear = !empty && RESOURCE_VALUE[k] > 0 && q.ask > 2 * RESOURCE_VALUE[k], day1 = NR[k] / Colony.riskDays(t.station, k);
        const n = Math.floor(Math.min(dear ? Math.min(lack, day1) : lack, q.sellQty, cash() / q.ask, room() / Colony.volOf(k)));
        if (n >= 1) { const r = Colony.trade(e.col, surf, ship, k, n, 'buy', room(), P); if (r.qty) { bought += r.sum; byK('выживание станции', r.sum);
          xs[ship.id + ':' + k] = (xs[ship.id + ':' + k] || 0) + r.qty;   // везём станции — по дороге не продаётся (как сырьё фермы)
          const SB = t.stats.survBy = t.stats.survBy || {}; SB[k] = SB[k] || { n: 0, sum: 0 }; SB[k].n += r.qty; SB[k].sum += Math.round(r.sum);
          // ДОРОГАЯ ПОКУПКА — ЗНАЧИТ, ДОБЫВАТЬ (слово пользователя 2026-12-16: «потолок цен может стать тормозом торговли… если ресурс
          // не доступен и приходится покупать, а покупка дорогая — это значит его нужно добывать»): цена закупки на выживание — цена
          // улова этого сырья для баржи на сутки (шаг «КОПАТЬ»); потолка цены нет
          (t.digAsk = t.digAsk || {})[k] = { ask: r.sum / r.qty, until: now + 86400000 }; } }
      }
    }
    const N = stationNeed(tbl, t);
    if (N) {
      const spare = () => Math.max(0, t.crypto - keepOf(t));
      const pq = t.mem[key].pax;
      if (N.pax > 0 && pq && pq.ask > 0 && !t.crewJob) { const r = Colony.sellPax(e.col, surf, ship, paxHome(tbl, t, Math.min(N.pax, Math.floor(spare() / pq.ask))), P); if (r.qty) { bought += r.sum; byK('колонисты', r.sum); if (t.station) { t.station.paxCost = (t.station.paxCost || 0) + r.sum; t.station.paxN = (t.station.paxN || 0) + r.qty; } } }
    }
    // ПЕРЕПРОДАЖА — ТОЛЬКО ПО ПЛАНУ (вопрос пользователя 2026-12-14: «зачем закупать на перепродажу, если не купят или товар
    // ещё в пути?»; ответ «перепродажа по плану»). Попутной закупки «дешевле, чем где-то запомнено» больше нет: она тратила
    // половину свободных денег на каждой посадке по старой памяти цен, не глядя, везут ли туда уже другие, и разорила 9 из 12
    // торговцев за 20 суток (4,9 млн закупок). Покупаем только товар своего рейса (t.plan) у его продавца — и только если
    // покупатель всё ещё берёт: свежая цена (TR.FRESH_MS), выгода не меньше TR.ARB, спрос за вычетом того, что туда уже везут
    // все торговцы (inTransit).
    const P0 = t.plan;
    if (P0 && !P0.lots && !planHas(t, ship, P0) && P0.buy.star === e.star && P0.buy.planet === e.planet) {
      const q = (t.mem[key].q || []).find(x => x.key === P0.key), B = P0.sell.star + ':' + P0.sell.planet, mB = t.mem[B];
      const qb = mB && now - mB.t <= TR.FRESH_MS ? mB.q.find(x => x.key === P0.key) : null;
      if (P0.toEx && q && q.sellQty > 0 && q.ask < P0.toEx) {             // под далёкое задание — на биржу
        const own = Math.max(0, t.crypto - keepOf(t)) * TR.ARB_SHARE, n = Math.floor(Math.min(P0.n, q.sellQty, room() / Colony.volOf(P0.key)));   // недостачу своих — кредит банка
        if (n > 0) { const r = onLoan(P, ship, own, n * P0.toEx, () => Colony.trade(e.col, surf, ship, P0.key, n, 'buy', room(), P)); if (r.qty) { bought += r.sum; planBought(t, ship, P0, r); byK(P0.key, r.sum); } }
      }
      const left = qb && !P0.toEx ? Math.max(0, qb.buyQty - inTransit(qb.bank === 'ex' ? null : B, P0.key, t)) : 0;
      if (q && qb && q.sellQty > 0 && q.ask < (qb.bank ? 1 : TR.ARB) * qb.bid && left > 0) {
        const own = Math.max(0, t.crypto - keepOf(t)) * TR.ARB_SHARE, cr = qb.bank ? Math.min(P0.n, left) * qb.bid : 0, cash = own + cr;   // задание банка — недостачу своих даёт кредит
        const n = Math.floor(Math.min(P0.n, q.sellQty, left, cash / q.ask, room() / Colony.volOf(P0.key)));
        // дальний рейс: сперва паёк; не набрался — товар не берём
        if (n > 0 && P0.food) { const lackF = P0.food - Ship.cargoRations(ship); if (lackF > 0) { const sF = buyRation(e, surf, ship, lackF, room, P); bought += sF; byK('паёк', sF); } }
        if (n > 0 && (!P0.food || canReach(tbl, t, P0.sell.star))) { const m = Math.min(n, Math.floor(room() / Colony.volOf(P0.key))), r = onLoan(P, ship, Math.max(0, t.crypto - keepOf(t)) * TR.ARB_SHARE, cr, () => Colony.trade(e.col, surf, ship, P0.key, m, 'buy', room(), P)); if (r.qty) { bought += r.sum; planBought(t, ship, P0, r); byK(P0.key, r.sum); } }
      }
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
  // НА СОСЕДНЕЕ ТЕЛО ВМЕСТО ОЖИДАНИЯ ТАКТА (слово пользователя 2026-12-25: «ограничение 10 минут действует для одной планеты… это может
  // мотивировать корабли летать между планетами, чтоб добыть больше»; «проверь, умеют ли корабли использовать, если это рентабельно»):
  // шахтёры на этой планете в этом такте выработаны, перелёт успевает до конца такта, улов там (bodyWorth по свободным гексам) дороже
  // батарей на перелёт (Routes.legFuel, как в crewFee) — летим. Иначе ждём такт здесь. Только своя звезда.
  function hopBody(tbl, t, ship, surfaceOf, now) {
    if (!Ship.hasMiner(ship) || ship.planet == null) return null;
    const Q = Ship.quickLeft(ship, now, ship.star, ship.planet); if (Q.left > 0) return null;
    const st = Ship.stats(tbl, ship), fs = Ship.loaded(st, Ship.cargoK(tbl, ship, st)), A = bodyOf(ship.star, ship.planet); if (!A) return null;
    const fuelK = Ship.fuelKeyOf ? Ship.fuelKeyOf(ship) : 'energy1', unitV = (st.fuelUnits || 0) * valueOfComp('energy', +String(fuelK).slice(-1) || 1);
    const blind = !Object.keys(t.mem).length || !!(t.station && Colony.roomLeft(t.station) >= 1), bid = bestBid(t, null), share = Ship.mineShare(ship);
    let best = null;
    for (const p of sysOf(ship.star).bodies) {
      if (p.index === ship.planet || !PLANET_TYPES[p.type].landable || Colony.mineForeign(trOwner(t), ship.star, p.index)) continue;
      const sec = Routes.legSec(fs, ship.star, A, ship.star, p); if (!isFinite(sec) || sec >= Q.sec) continue;
      const surf = surfaceOf(ship.star, p.index); if (!surf) continue;
      const B = bodyWorth(ship, surf, ship.star, p.index, bid, share, blind, now + sec * 1000); if (!B) continue;
      const net = B.v - Routes.legFuel(fs, ship.star, A, ship.star, p) * unitV;
      if (net > 0 && (!best || net > best.net)) best = { net, to: { star: ship.star, planet: p.index, hex: { q: B.h.q, r: B.h.r } } };
    }
    if (best) { t.stats = t.stats || {}; t.stats.digHop = (t.stats.digHop || 0) + 1; }
    return best ? best.to : null;
  }
  // Ценность тела за такт стоянки: сумма лучших незастроенных гексов на все шахтёры корабля (каждый съём окупает бур); h — лучший гекс.
  // now — свободные в этом такте (журнал гексов), иначе — все.
  function bodyWorth(ship, surf, star, planet, bid, share, blind, now) {
    const M = Math.max(1, Ship.miners(ship).length), drillV = compValue('equip', 1), L = [];
    for (const h of surf.hexes) {
      if (Colony.hexBuilt(star, planet, h)) continue;
      if (now != null && !Ship.harvestReady({ hv: {} }, star, planet, h, now)) continue;
      const v = hexWorth(h, bid, share, blind); if (v > 0) L.push({ h, v });
    }
    if (!L.length) return null;
    L.sort((a, b) => b.v - a.v);
    // лучший гекс — как прежде (по улову); остальные шахтёры — только где съём дороже бура (Ship.advance так и копает)
    return { h: L[0].h, v: L[0].v + L.slice(1, M).reduce((a, e) => a + Math.max(0, e.v - drillV), 0) };
  }
  const starKpc = (a, b) => { const g = World.galaxy().stars; return Math.hypot(g[a].x - g[b].x, g[a].y - g[b].y); };
  // Достанет ли торговец до звезды (слово пользователя 2026-12-13): прыжками через звёзды, каждый не длиннее ЖО, между
  // ними посадка и ЖО из трюма — пищи (ЖО + трюм) должно хватить на весь путь с запасом на обратную дорогу домой
  // (половина пути — допущение). Второй корабль торговца (t.near) летает только в свою систему и на один скачок.
  // ПИЩА НА ДОРОГУ ДОМОЙ (2026-12-19) — одна мерка: сколько нужно от звезды star до своей станции и сутки экипажу. Ею меряются вылет
  // (туда, откуда хватит вернуться), покупка пайка у чужой колонии и то, сколько пайка не продаём. Прежде вылет требовал половину
  // пути назад, а продажа оставляла сутки: баржи улетали на 2–4,6 кпк и вставали там, станции оставались без вахты.
  const homeFood = (t, ship, star) => dayFood(ship) + (t.station && t.station.star !== star && ship !== t.rescue ? Ship.jumpFood(ship, starKpc(star, t.station.star)) : 0);
  function hopReserve(tbl, t, star) {
    const ship = t.ship, S = t.station, way = k => Ship.jumpFood(ship, starKpc(ship.star, k));
    if (ship.star === star) return 0;
    if (!S || ship === t.rescue) return 0.5 * way(star);
    if (star === S.star) return 0;   // домой — лететь всегда, если хватает на дорогу
    if (Ship.cargoRations(ship) + Ship.lifeLeft(tbl, ship, Ship.stats(tbl, ship)) < way(S.star)) return 0.5 * way(star);   // домой отсюда уже не долететь — ищем пищу
    let sells = 0; for (const k in t.mem || {}) if (+k.split(':')[0] === star) for (const q of t.mem[k].q || []) if (q.key === 'food') sells = Math.max(sells, q.sellQty || 0);
    return Math.max(0, homeFood(t, ship, star) - sells);   // пищу продают на месте — столько можно докупить там
  }
  const hopFor = (tbl, t, star) => Ship.hopPlan(tbl, t.ship, World.galaxy().stars, t.ship.star, star, hopReserve(tbl, t, star));
  // СКОЛЬКО ВАХТЁРОВ ДОВЕЗЁМ ДОМОЙ (2026-12-18): пассажиры едят в пути наравне с экипажем — с двумя расход втрое. Четыре баржи из 12
  // купили по двое у далёкой колонии и остались там без пищи, а их станции — без вахты.
  function paxHome(tbl, t, n) {
    const ship = t.ship, p0 = ship.pax || 0;
    try { for (; n >= 1; n--) { ship.pax = p0 + n; if (canReach(tbl, t, t.station.star)) return n; } } finally { ship.pax = p0; }
    return 0;
  }
  const canReach = (tbl, t, star) => { const ship = t.ship, st = Ship.stats(tbl, ship);
    if (star === ship.star || Colony.portalLink(ship.star, star, st.decks || 0)) return true;
    if (Ship.teleportCheck(tbl, ship, starKpc(ship.star, star)).ok) return true;   // накопитель телепорта заряжен на прыжок
    if (t.near) return Ship.jumpFood(ship, starKpc(ship.star, star)) <= Ship.lifeLeft(tbl, ship, st);
    return hopFor(tbl, t, star).ok; };
  // ПИЩА 2–3 УР. В ТРЮМЕ — ТОЖЕ ПАЁК (2026-12-25, баржа станции 4627:2000: 1 225 пищи 2 ур. товаром, а экипаж без пайка — стояла сутками, вахта станции погибла без
  // реголита): не хватает на дорогу — столько, сколько не хватает, переходит из товара в паёк (как в buyRation). Чужое, взятое на биржу по заказу, не трогаем.
  function cargoRation(tbl, t, ship, food) {   // food — сколько съест весь путь
    // общая механика (2026-12-29): пища 2–3 ур. в трюме и так идёт в ЖО со своей сытостью (holdToLife), паёк трюма считается Ship.cargoRations
    let need = food + Ship.crew(ship) * COL.DAY_TICKS - Ship.lifeLeft(tbl, ship, Ship.stats(tbl, ship)) - Ship.cargoRations(ship), got = 0;
    const st0 = Ship.stats(tbl, ship), was = Ship.lifeLeft(tbl, ship, st0); Ship.rechargeFromHold(tbl, ship); got = Ship.lifeLeft(tbl, ship, st0) - was;
    if (got > 0) { t.stats = t.stats || {}; t.stats.goodsEaten = (t.stats.goodsEaten || 0) + Math.round(got); }
    return got > 0 || !(need > 0);
  }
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
      let H = t.near ? null : hopFor(tbl, t, to.star);
      if ((!H || !H.ok) && cargoRation(tbl, t, ship, Math.max(Ship.jumpFood(ship, kpc), H && H.food || 0) + (t.near ? 0 : hopReserve(tbl, t, to.star)))) H = Ship.jumpFood(ship, kpc) <= Ship.lifeLeft(tbl, ship, st) ? { ok: true, hops: [kpc] } : t.near ? null : hopFor(tbl, t, to.star);
      if (!H || !H.ok) { t.job = { kind: 'idle', until: now + TR.IDLE_MS, why: 'жизнеобеспечения не хватит на скачок' }; (t.noReach = t.noReach || {})[to.star] = now; return; }
      hops = H.hops;
    }
    if (hops.length) { if (t.plan && t.plan.task) t.plan.hopF = (t.plan.hopF || 0) + hops.reduce((a, h) => a + Ship.jumpFood(ship, h), 0); Ship.hopEat(tbl, ship, hops); }
    const hopSec = Math.max(0, hops.length - 1) * TR.HOP_SEC;   // промежуточные посадки — время
    if (from && dest && to.star !== ship.star) Routes.legSec(fs, ship.star, from, to.star, dest, true);   // вылет: тариф ускорителя (2026-12-29: торговцы летали им даром)
    ship.landed = false; ship.mine = null;
    t.job = { kind: 'fly', to, until: now + Math.max(1, sec + hopSec) * 1000, why, hops: hops.length, t0: now,
      from: { star: ship.star, planet: ship.planet != null ? ship.planet : 0 } };
  }
  // РЕЙС ПЕРЕПРОДАЖИ по памяти цен: товар, который колония A продаёт (sellQty) не дороже TR.ARB лучшей цены покупки колонии B
  // (buyQty). Партия — меньшее из предложения, спроса, места в трюме и доли свободных денег (TR.ARB_SHARE). Выгода — разница
  // цен минус пища на скачки (по цене пищи 1 ур.); рейс берётся, если выгода ≥ TR.ARB_MIN, лучший — по выгоде в час пути
  // (секунды полёта грубо: своя звезда — минута, чужая — по пище скачков в тактах). Пары, где рейс сорвался, сутки не берутся.
  // Занято другими кораблями торговца: их рейсы перепродажи (покупка у колонии этого товара) и цели разведки.
  // Сколько товара k уже везут на продажу к колонии B все торговцы (рейсы перепродажи — t.plan/t.plan2: в трюме или ещё
  // только куплено по плану), кроме корабля, который сейчас решает (self.ship).
  function inTransit(B, k, self) {
    let n = 0;
    for (const x of World.traderList()) for (const [P, sh] of [[x.plan, x.ship], [x.plan2, x.ship2]]) {
      if (!P || !sh || sh.dead || sh === self.ship || P.key !== k || P.toEx || (B ? P.sell.star + ':' + P.sell.planet !== B : P.task !== 'ex')) continue;   // B = null — задание биржи, станция любая
      n += planHas(x, sh, P) ? (ownToo(k) ? P.n || 0 : sh.cargo[k]) : (P.n || 0);
    }
    return n;
  }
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
  // Товар рейса уже в трюме? Буры — только взятые на продажу (t.extra), свои не в счёт.
  const ownToo = k => k === 'equip1' || k === 'food';   // свой запас корабля и товар рейса — в одной куче, товар отмечен t.extra
  const planHas = (t, ship, P) => P.leg2 ? !!ship.bankBox : ownToo(P.key) ? Math.min((t.extra || {})[ship.id + ':' + P.key] || 0, (ship.cargo || {})[P.key] || 0) >= 1 : (ship.cargo || {})[P.key] >= 1;
  // Сколько лотов товара можно выкупить не дороже maxUnit на cash крипты и почём в среднем (с комиссией)
  function exOffer(k, me, want, maxUnit, cash) {
    let n = 0, v = 0;
    for (const { L, q } of openLots(k, me)) {
      const u = lotUnit(L); if (!(u < maxUnit)) break;
      const m = Math.floor(Math.min(want - n, q, (cash - v) / u)); if (!(m >= 1)) break; n += m; v += m * u; }
    return { n, unit: n > 0 ? v / n : 0 };
  }
  // Выкуп лотов под рейс (t.plan.lots): корабль стоит на любой торговой станции at
  function planLots(tbl, t, at, now) {
    const P = t.plan, ship = t.ship, me = trOwner(t), PU = trPurse(t), m = t.mem[P.sell.star + ':' + P.sell.planet], qb = m && m.q.find(x => x.key === P.key);
    if (!qb || !(qb.buyQty > 0)) return 0;
    const free = Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship)), own = Math.max(0, t.crypto - keepOf(t)) * TR.ARB_SHARE;
    const n = Math.floor(Math.min(P.n, qb.buyQty - inTransit(P.sell.star + ':' + P.sell.planet, P.key, t), free / Colony.volOf(P.key))); if (!(n >= 1)) return 0;
    const cr = qb.bank ? n * qb.bid : 0; let cash = own + cr;   // задание банка — недостачу своих даёт кредит
    const r = onLoan(PU, ship, own, cr, () => { const cp = { get: () => Math.min(PU.get(), cash), set: v => { PU.set(PU.get() - (cash - v)); cash = v; } }; return exBuy(me, cp, at, P.key, n, (qb.bank ? 1 : TR.ARB) * qb.bid); }); if (!r.qty) return 0;
    Colony.add(ship.cargo = ship.cargo || {}, P.key, r.qty); planBought(t, ship, P, r);
    const pd = (ship.paid = ship.paid || {})[P.key] || { n: 0, v: 0 }; pd.v = (pd.v * pd.n + r.sum) / (pd.n + r.qty); pd.n += r.qty; ship.paid[P.key] = pd;
    return r.qty;
  }
  function planBought(t, ship, P, r) {
    (t.arb = t.arb || {})[P.key] = r.sum / r.qty; P.got = r.qty; P.unit = r.sum / r.qty; t.stats = t.stats || {}; t.stats.arbCost = (t.stats.arbCost || 0) + r.sum;
    if (ownToo(P.key)) { const xk = ship.id + ':' + P.key; (t.extra = t.extra || {})[xk] = ((t.extra || {})[xk] || 0) + r.qty; }
  }
  const dayFood = sh => (Ship.crew(sh)) * COL.FOOD_PER_POP * COL.DAY_TICKS;   // сутки экипажу — с товаром не отдаём
  const arbPlan = (tbl, t, now) => arbPlans(tbl, t, now)[0] || null;
  function arbPlans(tbl, t, now) {
    const ship = t.ship, st = Ship.stats(tbl, ship), free = Ship.cargoFree(tbl, ship, st), cash = Math.max(0, t.crypto - keepOf(t)) * TR.ARB_SHARE;
    if (!(free > 0)) return [];
    const C = claims(t), list = [];
    const keys = Object.keys(t.mem).filter(k => { const [s, p] = k.split(':').map(Number); return npcAt(s, p) && canReach(tbl, t, s); });
    // К ЧУЖИМ ЗВЁЗДАМ — ЕСЛИ ВЫГОДНО (слово пользователя 2026-12-18: «летают, если это рентабельно, просто обычно дешевле через общую
    // биржу»): пищи на борту до покупателя не хватает — рейс всё равно считается, с докупкой пайка у продавца (P.food); цена пайка и
    // так в выгоде (ticks), место под него — из трюма. Рядом в списке стоит тот же товар через биржу (toEx) — берётся лучшее.
    const near = new Set(keys), keysB = t.near ? keys : Object.keys(t.mem).filter(k => near.has(k) || (([s, p]) => npcAt(s, p))(k.split(':').map(Number)));
    const foodV = valueOfComp('food', 1), pos = k => k.split(':').map(Number);
    const legT = (a, b) => a === b ? 0 : Ship.jumpTicks(starKpc(a, b));    // тактов пищи в скачке ~ время пути для экипажа
    // ОТКУДА ВЕЗТИ ПОД ЗАДАНИЕ (слово пользователя 2026-12-18: «научи их искать задания и выполнять, покупая в одном месте и выполняя
    // задание в другом»): колонии и склады станций (строки рынка) и ЛОТЫ ОБЩЕЙ БИРЖИ — их выкупают на любой торговой станции,
    // берём досягаемую, ближайшую к кораблю. Платит банк твёрдую цену, поэтому рейсу под задание запас TR.ARB (риск, что цена
    // сменится) не нужен — нужна выгода после пайка (gain >= TR.ARB_MIN). Буры под задание — сверх своих (t.extra).
    const me = trOwner(t), toStar = s => legT(ship.star, s);
    const base = World.traderList().filter(x => x.station && canReach(tbl, t, x.station.star)).sort((a, b) => toStar(a.station.star) - toStar(b.station.star))[0];
    const src = []; for (const A of keys) for (const qa of t.mem[A].q) src.push([A, qa]);
    if (base) { const A = base.station.star + ':' + base.station.planet;
      for (const k of new Set(exLots().map(L => L.key))) src.push([A, { key: k, ask: exAsk(k, me), sellQty: exQty(k, me), lots: true }]); }
    for (const [A, qa] of src) {
      if (!(qa.sellQty > 0) || !isFinite(qa.ask) || !(qa.ask > 0) || C.buy[A + ':' + qa.key]) continue;
      for (const B of keysB) {
        if (B === A || now - ((t.arbBad || {})[A + '>' + B + ':' + qa.key] || -Infinity) < TR.ARB_BAD_MS) continue;
        if (!qa.lots && now - t.mem[A].t > TR.FRESH_MS || now - t.mem[B].t > TR.FRESH_MS) continue;   // цены старше TR.FRESH_MS — не план
        const qb = t.mem[B].q.find(q => q.key === qa.key);
        if (!qb || !(qb.buyQty > 0) || !(qa.ask < (qb.bank ? 1 : TR.ARB) * qb.bid) || (ownToo(qa.key) && !qb.bank) || (qa.lots && qb.bank === 'ex')) continue;
        const want = qb.buyQty - inTransit(qb.bank === 'ex' ? null : B, qa.key, t);   // туда уже везут — спрос меньше
        const fd = near.has(B) ? 0 : 1.5 * Ship.jumpFood(ship, starKpc(+A.split(':')[0], +B.split(':')[0])) + Ship.crew(ship) * COL.DAY_TICKS;   // с половиной пути назад (мерка hopFor) и сутками стоянки
        if (fd > 0 && (qa.lots || fd >= free)) continue;
        // задание банка: товар — в кредит банка (onLoan), своими — только паёк дороги
        if (qb.bank && cash < fd * foodV) continue;
        const cr = qb.bank ? Math.max(0, want) * qb.bid : 0;
        let n = Math.floor(Math.min(qa.sellQty, want, (free - fd) / Colony.volOf(qa.key), (cash + cr - fd * foodV) / qa.ask)), ask = qa.ask;
        if (n > 0 && qa.lots) { const o = exOffer(qa.key, me, n, (qb.bank ? 1 : TR.ARB) * qb.bid, cash + cr); n = o.n; ask = o.unit; }   // лоты — от дешёвых к дорогим
        if (!(n > 0)) continue;
        const [sa, pa] = pos(A), [sb, pb] = pos(B), ticks = legT(ship.star, sa) + legT(sa, sb);
        const gain = n * (qb.bid - ask) - ticks * Ship.crew(ship) * COL.FOOD_PER_POP * foodV;
        if (gain < TR.ARB_MIN) continue;
        const hours = ticks / 6 + 1;
        list.push({ sc: gain / hours, hours, key: qa.key, n, lots: !!qa.lots, food: fd > 0 ? Math.ceil(fd) : 0, task: qb.bank || null, bid: qb.bid, gain: Math.round(gain), buy: { star: sa, planet: pa }, sell: { star: sb, planet: pb } });
      }
    }
    // под далёкие задания — закупка здесь, лот на ближайшую станцию (farTasks)
    if (base) { const R = new Set(keys.map(k => +k.split(':')[0])), far = farTasks(R, me), sb = base.station.star, pb = base.station.planet;
      for (const [A, qa] of src) { const F = far[qa.key === 'food' ? 'food1' : qa.key];
        if (!F || qa.lots || !(qa.sellQty > 0) || !(qa.ask > 0) || !isFinite(qa.ask) || C.buy[A + ':' + qa.key] || now - t.mem[A].t > TR.FRESH_MS) continue;
        if (now - ((t.arbBad || {})[A + '>' + sb + ':' + pb + ':' + qa.key] || -Infinity) < TR.ARB_BAD_MS) continue;
        const L = F.bid, n = Math.floor(Math.min(qa.sellQty, F.qty - exTransit(qa.key, t), free / Colony.volOf(qa.key))); if (!(L > qa.ask) || !(n >= 1)) continue;   // под задание — в кредит банка
        const [sa, pa] = pos(A), ticks = legT(ship.star, sa) + legT(sa, sb), gain = n * (L - qa.ask) - ticks * Ship.crew(ship) * COL.FOOD_PER_POP * foodV; if (gain < TR.ARB_MIN) continue;
        const hours = ticks / 6 + 1;
        list.push({ sc: gain / hours, hours, key: qa.key, n, toEx: L, task: 'col', bid: L, gain: Math.round(gain), buy: { star: sa, planet: pa }, sell: { star: sb, planet: pb } });
      }
      // второй этап: груз банка со станции — в колонию, до которой долетаем (денег не нужно)
      if (!ship.bankBox) for (const [id, B] of Object.entries(carryAll())) {
        const c = taskCol(B.star, B.planet); if (!c || !canReach(tbl, t, B.star) || !slotOk(me, B.star + ':' + B.planet) || C.buy[sb + ':' + pb + ':' + B.k]) continue;
        { const A = carryAt(B); if (!A || A.star !== sb || A.planet !== pb) continue; }   // груз лежит на одной станции
        if (now - ((t.arbBad || {})[sb + ':' + pb + '>' + id.replace('|', ':')] || -Infinity) < TR.ARB_BAD_MS) continue;
        const went = World.traderList().reduce((a, x) => a + [[x.plan, x.ship], [x.plan2, x.ship2]].reduce((b, [P, sh]) => b + (P && P.leg2 === id && sh && !sh.dead && !sh.bankBox && sh !== ship ? P.n : 0), 0), 0);
        const n = Math.floor(Math.min(B.n - went, free / Colony.volOf(B.k), Colony.roomLeft(c) / Colony.volOf(B.k))); if (!(n >= 1)) continue;
        const ticks = legT(ship.star, sb) + legT(sb, B.star), gain = n * B.pay + carryTrip(B) - (ticks + 1) * Ship.crew(ship) * COL.FOOD_PER_POP * foodV; if (!(gain > 0)) continue;   // денег в рейсе нет — хватает любой прибыли
        const hours = ticks / 6 + 1;
        list.push({ sc: gain / hours, hours, key: B.k, n, leg2: id, task: 'col', bid: B.pay, gain: Math.round(gain), buy: { star: sb, planet: pb }, sell: { star: B.star, planet: B.planet } });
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
      const nu = marketList().filter(e => !t.mem[e.star + ':' + e.planet] && !C.go[e.star + ':' + e.planet] && canReach(tbl, t, e.star)).sort((a, b) => dist(a) - dist(b))[0];
      if (nu) return { star: nu.star, planet: nu.planet };
    }
    const old = Object.keys(t.mem).filter(k => !C.go[k] && canReach(tbl, t, +k.split(':')[0])).sort((a, b) => t.mem[a].t - t.mem[b].t)[0];
    if (old && now - t.mem[old].t > TR.HUNT_MS) { const [s, p] = old.split(':').map(Number); if (!(s === ship.star && p === ship.planet)) return { star: s, planet: p }; }
    return null;
  }
  // Решить, что делать: продать (трюм полон / копать нечем), разведать новую колонию (продать некому), копать.
  // ГДЕ КУПИТЬ НЕДОСТАЧУ СТАНЦИИ — одна мерка на рейс «купить нужды станции» и на место в трюме под неё: больше недостающего и ближе. vol — объём покупки.
  const survPays = (t, D) => Object.keys(D).length > 0 && t.crypto - keepOf(t) > 0;
  function needShop(tbl, t, NR) {
    const ship = t.ship, gs = World.galaxy().stars, me = gs[ship.star]; let best = null;
    for (const k in t.mem) { const [s2, p2] = k.split(':').map(Number); if (!npcAt(s2, p2) || !canReach(tbl, t, s2)) continue;
      let v = 0, vol = 0; for (const q of t.mem[k].q || []) if (NR[q.key] >= 1 && q.sellQty > 0) { const n = Math.min(NR[q.key], q.sellQty); v += n; vol += n * Colony.volOf(q.key); }
      const d = Math.hypot(gs[s2].x - me.x, gs[s2].y - me.y);
      if (v >= 1 && (!best || v / (1 + d) > best.sc)) best = { sc: v / (1 + d), to: { star: s2, planet: p2 }, vol }; }
    return best;
  }
  const survShop = (tbl, t) => { const D = stationSurvRaw(t); return survPays(t, D) ? needShop(tbl, t, D) : null; };
  // Сколько покупатель из памяти цен возьмёт у ЭТОГО торговца: задание банка — без доли, которую торговец сам выкупил с биржи, и не чаще слота
  const memBuy = (t, q) => { if (q.bank !== 'ex') return q.buyQty; const T = (exch().tasks || {})[q.key === 'food' ? 'food1' : q.key];
    return T && slotOk(trOwner(t), 'ex', 'e' + T.t0) ? Math.min(q.buyQty, exAllow(q.key, trOwner(t))) : 0; };
  function decide(tbl, t, surfaceOf, now, depth) {
    const ship = t.ship, st = Ship.stats(tbl, ship), cap = st.capacity || cargoCapacity(shipDesign(ship));
    const used = Ship.cargoUsed(ship), goods = Object.keys(ship.cargo || {}).filter(k => k !== 'food' && k !== 'equip1' && ship.cargo[k] >= 1);
    let drills = (ship.cargo || {}).equip1 || 0; const here = ship.star + ':' + ship.planet;
    const trade = tradeShip(t, ship); if (trade) drills = Infinity;   // торговый корабль: буры ему не нужны, «нет буров» не про него
    if (!depth) marketView(tbl, t, now, surfaceOf);   // свежие цены перед выбором дела (скан рынка, см. marketAll)
    // начатое задание «доставить вахту» — вперёд дел станции: иначе дела станции перебивали его каждый раз, и за 2 суток
    // торговец не долетал до базы (быстрый прогон 2026-12-15)
    if (!t.near && t.crewJob) { const cj = crewStep(tbl, t, surfaceOf, now); if (cj) return cj; }
    // СВОЯ СТАНЦИЯ БЕЗ ЛЮДЕЙ — задание банка на вахту вперёд дел станции: без вахты сырьё, которое на неё возят, лежит
    if (!t.near && !t.crewJob && t.station && !(t.station.pop > 0) && !((ship.pax || 0) >= 1)) { const K = bankCrewPick(tbl, t, now, true); if (K) { crewStart(t, K, now); const cj = crewStep(tbl, t, surfaceOf, now); if (cj) return cj; } }
    const duty = t.near ? null : stationDuty(tbl, t, now); if (duty) return duty;
    if (!t.near && !t.crewJob && !t.haulJob) { const cj = crewStep(tbl, t, surfaceOf, now); if (cj) return cj; }
    if (!t.near && !t.crewJob) { const hj = haulStep(tbl, t, now); if (hj) return hj; }
    // ПИЩА НА ДОРОГУ ДОМОЙ (быстрый прогон соседей 2026-12-15: три баржи из трёх искали добычу по чужим звёздам и встали в SOS —
    // паёк у колоний берётся только на дорогу домой, а поиск уводил дальше): пищи (трюм + ЖО) осталось на скачок до станции и
    // сутки — домой; станция недосягаема — к ближайшей колонии, которая пищу ПРОДАЁТ (память цен), а не к любой: у колонии без
    // продажи пищи корабль в SOS купить не может.
    if (!t.near) { const foodNow = Ship.cargoRations(ship) + Ship.lifeLeft(tbl, ship, st), crewN = Ship.crew(ship);
      const S0 = t.station, atS0 = S0 && ship.star === S0.star && ship.planet === S0.planet;
      // НА СВОЕЙ СТАНЦИИ ТОЖЕ (прогон соседей 2026-12-15: баржи #0 и #2 стояли на станции «копать негде» полтора суток, станция
      // не могла дать пищу — самой не хватало, ЖО кончилось, SOS и угон): ЖО со станции уже залито (шаг торговца) — если пищи
      // всё равно мало, к колонии, которая пищу продаёт.
      if (crewN > 0) {
        const homeK = S0 ? starKpc(ship.star, S0.star) : 0, needHome = (homeK > 0 ? Ship.jumpFood(ship, homeK) : 0) + crewN * COL.DAY_TICKS * (atS0 ? 2 : 1);   // со станции — ещё сутки на дорогу к продавцу (ДОПУЩЕНИЕ)
        if (foodNow < needHome) {
          if (S0 && !atS0 && canReach(tbl, t, S0.star)) return flyTo(tbl, t, { star: S0.star, planet: S0.planet }, now, 'домой за пищей');
          const gsF = World.galaxy().stars, meF = gsF[ship.star];
          const sells = Object.keys(t.mem).filter(k => (t.mem[k].q || []).some(q => /^food/.test(q.key) && q.sellQty >= 1)).map(k => k.split(':').map(Number))
            .filter(([s2]) => rationWant(t, ship, s2) >= 1 && canReach(tbl, t, s2)).sort((a, b) => Math.hypot(gsF[a[0]].x - meF.x, gsF[a[0]].y - meF.y) - Math.hypot(gsF[b[0]].x - meF.x, gsF[b[0]].y - meF.y));
          if (sells[0] && !(sells[0][0] === ship.star && sells[0][1] === ship.planet)) return flyTo(tbl, t, { star: sells[0][0], planet: sells[0][1] }, now, 'за пищей к колонии');
        } } }
    // СВОЁ СНАБЖЕНИЕ (ступень 1): буров нет или пищи меньше чем на 2 суток — а на станции они есть — на станцию.
    { const S0 = t.station, CC = (S0 && S0.comp) || {};
      if (S0 && !(ship.star === S0.star && ship.planet === S0.planet) && canReach(tbl, t, S0.star)) {
        // буры есть на станции — или станция их делает (живое производство): ждать там, а не стоять «нет буров» у колонии
        if (drills < 1 && ((CC.equip1 || 0) >= 1 || prodOn(S0))) return flyTo(tbl, t, { star: S0.star, planet: S0.planet }, now, 'за бурами на станцию');
        if (Ship.cargoRations(ship) < (Ship.crew(ship)) * 2 * COL.DAY_TICKS && (CC.food1 || 0) - shiftFood(S0) >= 1) return flyTo(tbl, t, { star: S0.star, planet: S0.planet }, now, 'за пищей на станцию');
      } }
    // НУЖДЫ СТАНЦИИ ВПЕРЁД ПРОДАЖИ: везу то, чего станции не хватает, — на станцию, как корабль колонии везёт путевой лист
    // домой. Рейс — когда в трюме недостача целиком или четверть трюма её (не гонять корабль за десятком единиц).
    // есть снабженец — возит он; но выживание станции (stationSurvRaw: снабженец его не закрыл) везёт и торговец
    { const surv1 = t.station ? stationSurvRaw(t) : {}, hasSurv = Object.keys(surv1).length > 0;
      const S1 = t.station && (hasSurv || !(t.station.fleet || []).some(x => !x.dead)) ? t.station : null;
      if (S1 && !(ship.star === S1.star && ship.planet === S1.planet) && canReach(tbl, t, S1.star)) {
        const N1 = hasSurv && (t.station.fleet || []).some(x => !x.dead) ? surv1 : stationNeedRaw(t); let carry = 0, need = 0;
        for (const k in N1) { need += N1[k]; carry += Math.min(N1[k], (ship.cargo || {})[k] || 0); }
        if (carry >= 1 && (carry >= need - 1 || carry >= 0.25 * cap || used >= TR.FULL * cap))
          return flyTo(tbl, t, { star: S1.star, planet: S1.planet }, now, 'везти на станцию');
      } }
    // ЗА ИЗЛИШКОМ НА СТАНЦИЮ: трюм больше чем наполовину свободен, а на станции излишка по известным ценам на рейс
    // (TR.ARB_MIN) — или склад станции почти полон
    { const S2 = t.station;
      if (S2 && !(ship.star === S2.star && ship.planet === S2.planet) && used < 0.5 * cap && canReach(tbl, t, S2.star) && !(now < (t.surCool || 0))) {
        const sur = stationSurplus(S2), bidS = bestBid(t, null, now); let v = 0;   // свежие цены — та же мерка, что у забора на станции
        for (const k in sur) v += sur[k] * (bidS[k] || 0);
        if (v >= TR.ARB_MIN || Colony.roomLeft(S2) < 0.2 * Colony.capacity(S2) && Object.keys(sur).length) { t.surCool = now + TR.DUTY_MS; return flyTo(tbl, t, { star: S2.star, planet: S2.planet }, now, 'забрать излишки со станции'); }
      } }
    // на своей станции без буров, а станция их сделает руками экипажа — ждать такт здесь (буры берёт stationSupply)
    if (drills < 1 && t.station && ship.star === t.station.star && ship.planet === t.station.planet) {
      // готовые — взять тем же правилом, что stationSupply (до TR.DRILLS, даром); прежде корабль ждал рядом с 600 бурами на складе
      const CC = t.station.comp = t.station.comp || {}, dw = Math.floor(Math.min(CC.equip1 || 0, drillsFor(ship)));
      if (dw > 0) { CC.equip1 -= dw; Colony.add(ship.cargo, 'equip1', dw); t.stats = t.stats || {}; t.stats.ownDrills = (t.stats.ownDrills || 0) + dw; drills += dw; }
      else if (liveB(t.station, 'prod') && drillRaw(t.station)) { t.job = { kind: 'idle', until: now + COL.TICK_MS, why: 'экипаж делает буры на станции' }; return; }
    }
    // НУЖДЫ СТАНЦИИ — КУПИТЬ, ЕСЛИ КОПАТЬ НЕЧЕМ (2026-12-14, разбор вахт станций): буров нет, станции нужно сырьё (вода на пищу
    // вахте, реголит и водород на буры), деньги есть, а колонии это продают (выбрасывают миллионами) — лететь покупать. Покупка —
    // Прежде такой торговец стоял «нет буров» с 231 тыс. крипты. Только то, без чего станция не работает (stationSurvRaw), со своим флотом тоже (2026-12-29).
    const survD = {}; { const D0 = stationSurvRaw(t); for (const k in D0) { const v = D0[k] - ((t.ship.cargo || {})[k] || 0); if (v >= 1) survD[k] = v; } }   // что уже в трюме — не покупать снова
    if (t.station && survPays(t, survD)) {
      const bestC = needShop(tbl, t, survD);
      if (bestC && bestC.to.star + ':' + bestC.to.planet !== here) return flyTo(tbl, t, bestC.to, now, 'купить нужды станции');
    }
    const wantSell = used >= TR.FULL * cap || drills < 1 || t.sellNow || trade && goods.length > 0;   // торговый везёт любой товар
    t.sellNow = false;
    if (wantSell || !goods.length && drills < 1) {
      // лучшая известная колония: выручка ÷ (секунды пути + минута)
      let best = null;
      for (const k in t.mem) {
        const [s2, p2] = k.split(':').map(Number); if (!npcAt(s2, p2)) { delete t.mem[k]; continue; }
        if (!canReach(tbl, t, s2)) continue;   // жизнеобеспечения на скачок не хватит
        let v = 0; for (const q of t.mem[k].q) if (q.buyQty > 0 && ship.cargo[q.key] >= 1 && q.key !== 'food' && q.key !== 'equip1') v += Math.min(memBuy(t, q), saleQty(t, ship, q.key, q.bid)) * q.bid;
        // за бурами — только если их здесь купят: при живом производстве станции буры у колоний не покупаем (atColony), и
        // корабль «летел продавать» в ту же колонию, где стоит, раз в такт — 6 103 посадки за 10 суток (2026-12-13)
        const forDrills = drills < 1 && !(t.station && prodOn(t.station)) && t.mem[k].q.some(q => q.key === 'equip1' && q.sellQty > 0); if (forDrills) v += 1;
        if (!(v >= (forDrills ? 1 : TR.ARB_MIN))) continue;   // рейс ради нескольких штук — не рейс: выгода та же, что у перепродажи (2026-12-24, #2: 51 вылет за 12 часов с партиями по 2–9 водорода); за бурами — и без выручки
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
      const fresh = Object.keys(t.mem).length >= TR.MEM && drills >= 1 ? null : marketList()
        .filter(e => !t.mem[e.star + ':' + e.planet] && !hunt.seen[e.star + ':' + e.planet] && e.star + ':' + e.planet !== here && canReach(tbl, t, e.star))
        .sort((a, b) => Math.hypot(gs[a.star].x - me.x, gs[a.star].y - me.y) - Math.hypot(gs[b.star].x - me.x, gs[b.star].y - me.y))[0];
      if (fresh) return flyTo(tbl, t, { star: fresh.star, planet: fresh.planet }, now, 'разведать цены');
      if (best && best.to.star + ':' + best.to.planet !== here) return flyTo(tbl, t, best.to, now, 'продать');
      // НА СВОЮ СТАНЦИЮ (этап C): то, что колониям не продать, свозим на склад станции, пока там есть место.
      const S = t.station;
      if (S && goods.length && !(ship.star === S.star && ship.planet === S.planet)) return flyTo(tbl, t, { star: S.star, planet: S.planet }, now, 'на станцию');
      // НИКОМУ НЕ НУЖНОЕ — ЛОТОМ НА БИРЖУ со своей станции (выброса нет, 2026-12-22); станции ещё нет — биржи тоже, тогда за борт: освободить трюм под то, что берут
      const bidK = bestBid(t, null, now); let dumped = 0;   // покупатель — по свежей цене (одна мерка с выгрузкой и забором на станции)
      for (const k of goods) if (!(bidK[k] > 0) && !((t.stRaw || {})[ship.id + ':' + k] > 0)) {
        const L = S && RAW_ALL.some(r => r.key === k) ? exList(trOwner(t), t.id, k, ship.cargo[k], exMean(k) || RESOURCE_VALUE[k] || 0, now) : null;
        if (!L) dumped += ship.cargo[k]; delete ship.cargo[k]; }   // сырьё фермы станции — не трогаем
      if (dumped) { t.stats = t.stats || {}; t.stats.dumped = (t.stats.dumped || 0) + dumped; }
      // без буров — сначала рейс перепродажи по плану (есть деньги — есть дело), простой — только если рейса нет (2026-12-14:
      // торговец со 165 тыс. стоял «нет буров», ни одного рейса перепродажи за 20 суток)
      if (drills < 1 && !t.plan && !arbPlan(tbl, t, now)) { t.job = { kind: 'idle', until: now + TR.IDLE_MS, why: 'нет буров' }; return; }
    }
    // ПЕРЕПРОДАЖА МЕЖДУ КОЛОНИЯМИ (слово пользователя 2026-12-13: «торговцы возят между колониями»; разница цен — законный
    // заработок, ТЗ §8.38). Везу товар рейса — к покупателю; иначе — лучший известный рейс «купить у A, продать B»; иначе —
    // узнать цены ещё одной досягаемой колонии. Любой корабль торговца — в пределах своей досягаемости (второй — близко).
    {
      planList(t, ship, now); legDrop(t, ship, now);
      const P = t.plan;
      if (P) {
        const atBuy = ship.star === P.buy.star && ship.planet === P.buy.planet;
        if (P.lots && atBuy && !P.tried && !planHas(t, ship, P)) { P.tried = 1; const T0 = World.traderList().find(x => x.station && x.station.star === ship.star && x.station.planet === ship.planet); if (T0) planLots(tbl, t, T0.id, now); }
        if (P.leg2 && atBuy && !P.tried && !ship.bankBox) { P.tried = 1; stagePick(ship, P.leg2, Ship.cargoFree(tbl, ship, st), null, 0, trOwner(t)); }
        const carry = planHas(t, ship, P);
        if (carry && !P.sent && npcAt(P.sell.star, P.sell.planet) && canReach(tbl, t, P.sell.star)) {
          // и к покупателю — один раз: не взял всё — остаток продаётся обычным порядком, а не тем же рейсом по кругу
          if (!(ship.star === P.sell.star && ship.planet === P.sell.planet)) { P.sent = 1; return flyTo(tbl, t, P.sell, now, 'везти на продажу'); }
        } else if (!carry && !P.went && !P.got && npcAt(P.buy.star, P.buy.planet) && !(ship.star === P.buy.star && ship.planet === P.buy.planet) && canReach(tbl, t, P.buy.star)) {
          // К ПРОДАВЦУ — ОДИН РАЗ НА РЕЙС (2026-12-24, #3 и #9): купили и продали (P.got) или слетали и не купили — рейс окончен. Прежде баржа, которую от
          // продавца уводило на станцию другое дело, возвращалась к нему по тому же плану без конца: 97 вылетов за сутки, трюм не меняется.
          P.went = 1; return flyTo(tbl, t, P.buy, now, 'купить на перепродажу');
        }
        else if (!carry && !P.tried && ship.star === P.buy.star && ship.planet === P.buy.planet && (depth || 0) < 3) {
          // уже у продавца (назначил диспетчер) — сделка сейчас, как при посадке, и решить заново
          const e = marketAt(ship.star, ship.planet, t), sf = e && surfaceOf(e.star, e.planet);
          if (e && sf) { P.tried = 1; ship.landed = true; atColony(tbl, t, e, sf, now); return decide(tbl, t, surfaceOf, now, (depth || 0) + 1); }
        }
        // купить не вышло (цены сменились), продано или цель пропала — рейс окончен; пару не повторять сутки
        (t.arbBad = t.arbBad || {})[P.buy.star + ':' + P.buy.planet + '>' + P.sell.star + ':' + P.sell.planet + ':' + P.key] = now;
        taskEnd(t, ship, now);
      }
      const best2 = arbPlan(tbl, t, now);
      if (best2) { t.plan = best2; t.stats = t.stats || {}; t.stats.arbRuns = (t.stats.arbRuns || 0) + 1; taskTake(t, now);
        if (!(ship.star === best2.buy.star && ship.planet === best2.buy.planet)) { best2.went = 1; return flyTo(tbl, t, best2.buy, now, 'купить на перепродажу'); }
        // уже здесь — сделка сейчас (как при посадке), дальше — решить заново (глубина ограничена: сорванная пара метится)
        if ((best2.lots || best2.leg2) && (depth || 0) < 3) return decide(tbl, t, surfaceOf, now, (depth || 0) + 1);   // лоты биржи выкупит ветка рейса выше
        const e = marketAt(ship.star, ship.planet, t), sf = e && surfaceOf(e.star, e.planet);
        if (e && sf && (depth || 0) < 3) { ship.landed = true; atColony(tbl, t, e, sf, now); return decide(tbl, t, surfaceOf, now, (depth || 0) + 1); }
      }
      const sc = scoutTarget(tbl, t, now);
      if (sc) { t.scoutAt = now; return flyTo(tbl, t, sc, now, 'разведать цены'); }
    }
    // ТОРГОВЫЙ КОРАБЛЬ НЕ КОПАЕТ: продавать нечего и везти нечего — ждёт у станции (там добывающие копят товар).
    if (trade) {
      const S = t.station, atS = ship.star === S.star && ship.planet === S.planet;
      // излишек станции под известную цену — забрать (забор идёт посадкой на станцию, та же, что у прилёта)
      if (atS && !(now < (t.surCool || 0))) {
        const sur = stationSurplus(S), bidS = bestBid(t, null, now); let v = 0;
        for (const k in sur) v += sur[k] * (bidS[k] || 0);
        if (v >= TR.ARB_MIN) { t.surCool = now + TR.DUTY_MS; return flyTo(tbl, t, { star: S.star, planet: S.planet }, now, 'забрать излишки со станции'); }
      }
      // цен не знает (или память не полна) — разведать ближайшую колонию; старые цены — обновить (как у копающего торговца)
      const gs = World.galaxy().stars, me = gs[ship.star], dist = e => Math.hypot(gs[e.star].x - me.x, gs[e.star].y - me.y);
      const nu = Object.keys(t.mem).length < TR.MEM ? marketList().filter(e => !t.mem[e.star + ':' + e.planet] && canReach(tbl, t, e.star)).sort((a, b) => dist(a) - dist(b))[0] : null;
      if (nu) return flyTo(tbl, t, { star: nu.star, planet: nu.planet }, now, 'разведать цены');
      const old = Object.keys(t.mem).filter(k => canReach(tbl, t, +k.split(':')[0])).sort((a, b) => t.mem[a].t - t.mem[b].t)[0];
      if (old && now - t.mem[old].t > TR.HUNT_MS) { const [s3, p3] = old.split(':').map(Number); return flyTo(tbl, t, { star: s3, planet: p3 }, now, 'обновить цены'); }
      // ТОРГОВАТЬ НЕЧЕМ — КОПАТЬ НА ПРОДАЖУ (слово пользователя 2026-12-15: «если торговать нечем — добывают ресурсы на продажу»):
      // буры — свои или со станции сверх брони её флота (stationKeep), копается только то, что берут (bestBid, ниже)
      const own = (ship.cargo || {}).equip1 || 0;
      if (own < 1 && atS) { const CC = S.comp = S.comp || {}, spare = Math.floor(Math.min(drillsFor(ship), (CC.equip1 || 0) - (stationKeep(t).equip1 || 0)));
        if (spare > 0) { CC.equip1 -= spare; Colony.add(ship.cargo, 'equip1', spare); } }
      if (!(((ship.cargo || {}).equip1 || 0) >= 1) || !Ship.hasMiner(ship)) {
        if (canReach(tbl, t, S.star) && !atS) return flyTo(tbl, t, { star: S.star, planet: S.planet }, now, 'на станцию');
        t.job = { kind: 'idle', until: now + TR.IDLE_MS, why: 'торговый: товара нет' }; return;
      }
      t.stats = t.stats || {}; t.stats.mineSale = (t.stats.mineSale || 0) + 1;
    }
    // КОПАТЬ: лучшая ничья планета своей звезды по цене улова.
    const bid = bestBid(t, null), share = Ship.mineShare(ship);
    // сырьё, которое копит станция (стройка цели, буры, батареи, пища), ценится не ниже 1,5 базовой ценности — копаем его первым
    // нужды станции (Colony.needs) — первыми: цена не ниже 3 базовых ценностей (выше любой продажи по базовой цене)
    if (!trade) for (const [k] of Object.entries(stationNeedRaw(t))) bid[k] = Math.max(bid[k] || 0, 3 * (RESOURCE_VALUE[k] || 0));
    for (const [k, d] of Object.entries(t.digAsk || {})) if (now < d.until) bid[k] = Math.max(bid[k] || 0, d.ask); else delete t.digAsk[k];   // дорогая закупка — копать   // торговую баржу станция не ждёт — её снабжает клипер
    // Цен не знает — или есть станция с местом (этап C: туда свозится то, что пока некому продать) — копает всё по базовой
    // ценности; иначе только то, что кто-то берёт.
    // Станция с ЛЮБЫМ местом — копаем вслепую (было «места на весь трюм»: у Клипера трюм больше склада станции 6 000,
    // и в общем мире 8 торговцев из 12 простояли 19 суток «копать негде», зная одну колонию без спроса).
    // ДОБЫЧА ПОД СПРОС (2026-12-14, «все три»): вслепую — только пока цен не знает вовсе. Прежде станция с местом включала
    // копку всего подряд: за 20 суток 45 % добытого (445 тыс. ед.) ушло за борт — водород, воду и осмирид колонии не берут.
    const blind = !Object.keys(t.mem).length;
    let best = null; const busy = trade ? colonyBusy(ship.star) : null;
    // ТЕЛО — ПО СУММЕ ЛУЧШИХ ГЕКСОВ НА ВСЕ ШАХТЁРЫ (2026-12-25): на стоянке копают все шахтёры (Ship.advance), каждый — свой гекс,
    // съём окупает бур. Прежде тело ценилось одним лучшим гексом.
    for (const p of sysOf(ship.star).bodies) {
      if (!PLANET_TYPES[p.type].landable) continue;
      if (busy && busy.has(p.index)) continue;
      if (Colony.mineForeign(trOwner(t), ship.star, p.index)) continue;   // планета игрока — копать можно (mineForeign)
      const surf = surfaceOf(ship.star, p.index); if (!surf) continue;
      const B = bodyWorth(ship, surf, ship.star, p.index, bid, share, blind);
      if (B && (!best || B.v > best.v)) best = { v: B.v, p, h: B.h };
    }
    if (!best) {
      // КОПАТЬ НЕГДЕ У ЭТОЙ ЗВЕЗДЫ (нет того, что берут) — к звезде запомненного покупателя, где ещё не искали за сутки
      const no = t.noMine = t.noMine || {}; no[ship.star] = now;
      const go = Object.keys(t.mem).map(k => k.split(':').map(Number)).find(([s2]) => !(now - (no[s2] || -Infinity) < TR.NOMINE_MS) && canReach(tbl, t, s2));
      if (go) return flyTo(tbl, t, { star: go[0], planet: go[1] }, now, 'искать добычу');
      // ШИРЕ — БЛИЖАЙШИЕ ЗВЁЗДЫ В ДОСЯГАЕМОСТИ (слово пользователя 2026-12-15: «можно расширить радиус поиска, ведь баржа может
      // летать далеко»): у звёзд колоний тела заняты их маршрутами (colonyBusy) — ищем у ближайших звёзд, где ещё не искали за
      // TR.NOMINE_MS, звёзды без колоний первыми; проверяем досягаемость у TR.FAR_TRY ближайших (canReach дорогой).
      { const gs3 = World.galaxy().stars, me3 = gs3[ship.star], colStars = new Set(World.npcList().map(e => e.star));
        const cand = [];
        for (const g of gs3) { if (g.id === ship.star || now - (no[g.id] || -Infinity) < TR.NOMINE_MS) continue;
          const d = Math.hypot(g.x - me3.x, g.y - me3.y) * (colStars.has(g.id) ? 2 : 1); cand.push([d, g.id]); }
        cand.sort((a, b) => a[0] - b[0]);
        // пищи (трюм + ЖО) — на скачок туда, обратно к станции и 2 суток работы, иначе дальше не ищем
        const foodNow = Ship.cargoRations(ship) + Ship.lifeLeft(tbl, ship, Ship.stats(tbl, ship)), crewN = Ship.crew(ship);
        const homeS = t.station ? t.station.star : ship.star;
        for (const [, sid] of cand.slice(0, TR.FAR_TRY)) {
          const needF = Ship.jumpFood(ship, starKpc(ship.star, sid)) + (sid !== homeS ? Ship.jumpFood(ship, starKpc(sid, homeS)) : 0) + crewN * 2 * COL.DAY_TICKS;
          if (foodNow < needF || !canReach(tbl, t, sid)) continue;
          const body = sysOf(sid).bodies.find(p => PLANET_TYPES[p.type].landable && !Colony.mineForeign(trOwner(t), sid, p.index));
          if (body) return flyTo(tbl, t, { star: sid, planet: body.index }, now, 'искать добычу дальше');
          no[sid] = now;
        } }
      // Копать нечего — узнать цены у колонии, где ещё не был (память не полна), иначе обновить самую старую запись:
      // спрос колоний меняется, а память обновляется только посадкой (прежде торговец стоял на месте до конца прогона).
      const gs2 = World.galaxy().stars, me2 = gs2[ship.star], dist = e => Math.hypot(gs2[e.star].x - me2.x, gs2[e.star].y - me2.y);
      const nu = Object.keys(t.mem).length < TR.MEM ? marketList().filter(e => !t.mem[e.star + ':' + e.planet] && canReach(tbl, t, e.star)).sort((a, b) => dist(a) - dist(b))[0] : null;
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
  // РЕМОНТ КОРАБЛЕЙ ТОРГОВЦА (слово пользователя 2026-12-27: «проверь, что после боя при посещении космодрома NPC ремонтируются»): севший повреждённый корабль
  // торговца чинится на космодроме — своей станции (даром, сверх её брони) или колонии NPC, у которой сел (по цене колонии с наценкой верфи, Colony.repairQuote),
  // если после оплаты в кошельке остаётся его запас (keepOf). Правило — то же, что у корабля игрока.
  function traderRepair(t) {
    for (const s of [t.ship, t.ship2]) {
      if (!s || s.dead || !s.landed || !Object.values(s.deckDmg || {}).some(v => v > 0)) continue;
      const st = t.station && t.station.star === s.star && t.station.planet === s.planet ? t.station : null;
      const e = st ? null : World.npcList().find(x => x.star === s.star && x.planet === s.planet), col = st || (e && (e.col || e)); if (!col) continue;
      const q = Colony.repairQuote(s, col); if (!q.ok) continue;
      if (q.price > 0 && t.crypto - q.price < keepOf(t)) continue;
      Colony.repairDo(s, col, { get: () => t.crypto, set: v => { t.crypto = v; } });
    }
  }
  // корабли торговца (главный, второй, спасатель) — торговые: не возрождаются (supply = null), только снимаются с маршрутов и заданий станции
  function traderLoss(tbl, t, now) {
    const list = [t.ship, t.ship2, t.rescue]; for (const s of list) if (s && s.dead) loanForgive(s);   // погиб — кредит под задание списан
    if (!list.some(s => s && s.dead && !s.scrapped && !s.lost && !s.towedBy)) { if (t.wrecks) t.wrecks = t.wrecks.filter(wreckLive); return; }
    const e = World.npcList().find(x => x.star === t.colStar);
    const homeOf = () => t.station ? { star: t.station.star, planet: t.station.planet } : e ? { star: e.star, planet: e.planet } : null;
    lossStep(tbl, list, p => { if (t.crypto - p < keepOf(t)) return false; t.crypto -= p; return true; }, homeOf, t, t.station || null, now, null);   // торговые — не возрождаются
  }
  // ПРЫЖОК СТАНЦИИ ТОРГОВЦА СВОИМ ПОРТАЛОМ (ТЗ §8.40.9; слова пользователя 2026-12-13: «станция может прыгнуть с помощью своего портала, который нужно полностью
  // зарядить, на 25 % расстояния портала»; 2026-12-29: «станция с порталом телепортирует себя… для того ей нужно достаточно энергии»; «колония может построить свой
  // портал, и тогда торговая станция с порталом телепортируется в какую-нибудь богатую свободную систему в радиусе их связи»; решения: заряд — свободная энергия
  // станции, пристыкованные корабли прыгают с ней, промежуточный прыжок — в открытый космос).
  // Цель — свободная звезда (ни колоний, ни станций), до которой от портала колонии NPC не дальше меньшей из двух дальностей порталов; из них — самая богатая
  // (улов съёма по всем гексам тел системы × RESOURCE_VALUE, Colony.sysHexOut). Заряд — свободная энергия станции сверх такта её построек, до накопителя портала
  // (portalTpCap); полный — прыжок на ¼ дальности портала × доля массы станции в массе со стоящими у неё кораблями. Дошла — дальняя орбита цели.
  const STATION_MASS_T = 30000;   // ДОПУЩЕНИЕ: масса станции (План, «станция ≈ 30 000 т»)
  const JUMP_PICK_TICKS = 144;    // ДОПУЩЕНИЕ: цель прыжка пересматривается раз в сутки, пока станция не прыгнула
  const sysValue = star => Colony.sysHexOut(star).reduce((a, o) => a + Object.keys(o).reduce((b, k) => b + o[k] * (RESOURCE_VALUE[k] || 0), 0), 0);
  function jumpPick(S, L) {
    const gal = World.galaxy(), busy = new Set(), me = S.space || gal.stars[S.star], far = Colony.PORTAL_LY[L] || 0;   // не дальше 4 прыжков (дальность портала)
    for (const e of World.npcList()) { busy.add(e.star); for (const k in e.col.npcSubs || {}) busy.add(+k.split(':')[0]); }
    for (const e of World.colonyList ? World.colonyList() : []) busy.add(e.star);
    for (const x of World.traderList()) if (x.station && x.station !== S) { busy.add(x.station.star); if (x.station.jump) busy.add(x.station.jump.to); }   // и куда уже летит другая станция
    let best = null;
    for (const A of Colony.hubs('portal')) { if (A.col.trader != null || A.col === S || Colony.isHuman(Colony.colOwner(A.col))) continue;   // портал колонии NPC — якорь
      const R = Math.min(Colony.PORTAL_LY[A.b.lvl || 1] || 0, Colony.PORTAL_LY[L] || 0);
      for (const st of gal.real || gal.stars) { if (busy.has(st.id) || Colony.starLy(A.col.star, st.id) > R || !me || Math.hypot(st.x - me.x, st.y - me.y) * 3261.56 > far) continue;
        const v = sysValue(st.id); if (v > 0 && (!best || v > best.v)) best = { to: st.id, name: st.name, anchor: A.col.star, v }; } }
    return best;
  }
  function stationJump(tbl, t, S, now) {
    const P = (S.buildings || []).find(b => !b.dead && b.kind === 'portal' && !b.off); if (!P) return;
    const L = P.lvl || 1, gal = World.galaxy();
    if (!S.space && !S.jump && Colony.portalStars(S.star, 0).length) return;   // уже связана порталами — на месте
    // ДОШЛА ДО ЦЕЛИ — СТОИТ, ПОКА ЖИВ ПОРТАЛ-ЯКОРЬ (2026-12-29): якорь на такт без энергии рвал связь, станция выбирала цель заново — свою же звезду — и «прыгала» на
    // место (47 прыжков у станции #0 за 2 суток)
    if (!S.space && S.jumped && S.jumped.star === S.star && (S.buildings || []).length && World.npcList().some(e => Object.values(e.col.npcSubs || {}).some(c => c.star === S.jumped.anchor && (c.buildings || []).some(b => !b.dead && b.kind === 'portal')))) return;
    // цель в силе: не дальше дальности портала от станции и не занята другой станцией (в космосе — тоже: цель, выбранная по прежнему правилу, вела за десятки тысяч св. лет)
    const bad = J => { const T0 = gal.stars[J.to], me0 = S.space || gal.stars[S.star]; return !T0 || !me0 || Math.hypot(T0.x - me0.x, T0.y - me0.y) * 3261.56 > (Colony.PORTAL_LY[L] || 0)
      || World.traderList().some(x => x.station && x.station !== S && (x.station.star === J.to || x.station.jump && x.station.jump.to === J.to)); };
    if (!S.jump || bad(S.jump) || (!S.space && (S.t || 0) - (S.jump.t || 0) >= JUMP_PICK_TICKS)) { let J = jumpPick(S, L);
      // в открытом космосе без цели — к ближайшей свободной звезде, чтобы не остаться в пустоте
      if (!J && S.space) { const busy = new Set(World.traderList().filter(x => x.station && x.station !== S).flatMap(x => [x.station.star].concat(x.station.jump ? [x.station.jump.to] : []))); let b = null;
        for (const st of gal.real || gal.stars) { if (busy.has(st.id)) continue; const dd = Math.hypot(st.x - S.space.x, st.y - S.space.y); if (!b || dd < b.dd) b = { dd, to: st.id, name: st.name }; } if (b) J = { to: b.to, name: b.name, anchor: null }; }
      if (!J) { if (!S.space) delete S.jump; return; } S.jump = Object.assign(J, { t: S.t || 0 }); }
    const cap = typeof portalTpCap === 'function' ? portalTpCap(L) : 0; if (!(cap > 0)) return;
    const free = Math.max(0, (S.energy || 0) - (S.enNeed || 0)), take = Math.min(free, cap - (S.tpE || 0));
    if (take > 0) { S.energy -= take; S.tpE = (S.tpE || 0) + take; }
    if ((S.tpE || 0) < cap - 1e-6) return;
    const here = x => x && !x.dead && !x.towedBy && x.landed && x.star === S.star && x.planet === S.planet;
    const docked = [t.ship, t.ship2, t.rescue].concat(S.fleet || []).filter(here);
    const mass = docked.reduce((a, x) => a + (Ship.stats(tbl, x).mass || 0), 0), hop = (Colony.PORTAL_LY[L] || 0) / 4 * STATION_MASS_T / (STATION_MASS_T + mass);
    const T = gal.stars[S.jump.to], from = S.space || gal.stars[S.star]; if (!T || !from) { delete S.jump; return; }
    const d = Math.hypot(T.x - from.x, T.y - from.y) * 3261.56;
    if (!S.space && T.id === S.star) { S.jumped = { star: T.id, anchor: S.jump.anchor }; delete S.jump; return; }   // уже у цели — не прыгает
    S.tpE = 0;
    if (d <= hop) {
      const idx = farStationSlots(Colony.stationsBusy(T.id))[0]; if (idx == null) { delete S.jump; return; }
      const was = gal.stars[S.star]; S.star = T.id; S.planet = idx; delete S.space; S.jumped = { star: T.id, anchor: S.jump.anchor }; delete S.jump;
      for (const x of docked) { x.star = T.id; x.planet = idx; }
      (t.stats = t.stats || {}).jumps = (t.stats.jumps || 0) + 1;
      Colony.note(S, 'Прыжок порталом: станция у ' + (T.name || T.id) + (was ? ' (от ' + (was.name || was.id) + ' ' + Math.round(d) + ' св. лет)' : '') + ', с ней кораблей ' + docked.length);
    } else {
      const f = hop / d; S.space = { x: from.x + (T.x - from.x) * f, y: from.y + (T.y - from.y) * f };
      (t.stats = t.stats || {}).jumps = (t.stats.jumps || 0) + 1;
      Colony.note(S, 'Прыжок порталом: станция в открытом космосе, до ' + (T.name || T.id) + ' ' + Math.round(d - hop) + ' св. лет, с ней кораблей ' + docked.length);
    }
  }
  function traderStep(tbl, t, surfaceOf, now) {
    traderRepair(t);
    try { traderLoss(tbl, t, now); } catch (e) { t.lossWhy = String(e && e.message || e).slice(0, 200); }
    if (!t.ship2 && !t.station && !t.supplyMoved && typeof TRADER_DESIGN2 === 'string') t.ship2 = traderShip(now, t.id + 1000000, TRADER_DESIGN2, t.ship.star, t.ship.planet != null ? t.ship.planet : 0);
    if (t.ship2 && t.ship2.cargo && t.ship2.cargo.food > foodLoad(t.ship2, Infinity) + ((t.extra || {})[t.ship2.id + ':food'] || 0) + 1) t.ship2.cargo.food = foodLoad(t.ship2, Infinity);   // сохранения до правки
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
      stationExchange(t, S0);
      stationMarket(tbl, t, S0, now);
      if (sf0) { S0.auto = true; stationFarm(t, S0); stationAsk(t, S0); stationDig(t, S0, surfaceOf); stationLadder(S0, sf0); S0.order = stationOrder(t, S0, sf0);
        stationPower(S0, sf0, now);
        // руки станции на этот такт — экипажи и пассажиры её кораблей, стоящих на ней (Colony.crewPlan, col.dockHands)
        S0.dockHands = [t.ship, t.ship2, t.rescue].concat(S0.fleet || []).filter(x => x && !x.dead && !x.towedBy && x.star === S0.star && x.planet === S0.planet)
          .reduce((a, x) => a + Ship.people(x), 0);   // руки — все люди на борту (пассажиры на стоянке не в анабиозе)
        catchUp(tbl, S0, sf0, now, () => World.galaxy(), surfaceOf);
        S0.dockHands = 0; }
      stationDock(tbl, t, S0, now);
      stationJump(tbl, t, S0, now);
    }
    const S = slotsOf(t);
    for (const s of S) withSlot(t, s, () => shipStep(tbl, t, surfaceOf, now, s.main));
    // диспетчер — каждый такт (2026-12-29, прежде раз в TR.SCOUT_MS)
    if (now - (t.dispAt || -Infinity) >= COL.TICK_MS) { t.dispAt = now; marketView(tbl, t, now, surfaceOf); dispatch(tbl, t, surfaceOf, now); }
    rescueStep(tbl, t, surfaceOf, now);
  }

  // КОРАБЛЬ НА СТАНЦИИ — ЖО И ЭКИПАЖ СО СТАНЦИИ (слово пользователя 2026-12-14: «если корабль погиб на станции, он не у
  // станции, он на станции, и для его оживления достаточно загрузить системы жизнеобеспечения и экипаж (1 колониста); если
  // ты не сделал автопополнение систем ЖО на станциях — сделай»). Каждый шаг торговца: любой его корабль, стоящий на своей
  // станции (оба корабля, спасатель, флот станции, добыча), заряжает ЖО пищей со склада станции — сверх запаса вахты на
  // PRODK.LOW суток, пища старшего уровня сытнее (как у Ship.recharge). Экипаж погиб (не угнан) — новый экипаж: 1 колонист из
  // вахты станции, нет вахты — из колониального модуля спасателя на станции; ЖО — сразу пищей станции.
  // ЦЕНА ЭНЕРГИИ СТАНЦИИ (слово пользователя 2026-12-14: «торговцам нужно продавать энергию так, чтоб её покупали, иначе излишек
  // просто сгорит»): за единицу, взятую со станции, — дешевле батареи С УЧЁТОМ ПОТЕРИ при зарядке (доходит CHARGE_KEEP):
  // полезная единица обходится покупателю в (1 − EN_DISC) цены энергии из батареи. EN_DISC — ДОПУЩЕНИЕ (20 %).
  // ЦЕНА ПЛАВАЕТ (слово пользователя 2026-12-14: «от избытка энергии и баланса на счету: чем меньше денег, тем дороже энергия,
  // но так, чтоб покупали»): скидка от цены батареи — между EN_DISC.MIN и EN_DISC.MAX, растёт с долей свободной энергии
  // в аккумуляторах станции (избыток) и с деньгами торговца (бедный — дорого; богатым считается TRADER_CRYPTO и больше).
  // Никогда не дороже батареи: при MIN покупатель всё равно экономит 5 %. MIN и MAX — ДОПУЩЕНИЯ.
  const EN_DISC = { MIN: 0.05, MAX: 0.5 };
  function enPrice(t, S) {
    let surplus = 0, rich = 0;
    if (S) { const cap = Colony.enCap ? Colony.enCap(S) : 0, spare = Math.max(0, (S.energy || 0) - (S.enNeed || 0) * ENERGY_KEEP);
      surplus = cap > 0 ? Math.min(1, spare / cap) : 0; }
    if (t) rich = Math.max(0, Math.min(1, (t.crypto || 0) / TRADER_CRYPTO));
    // избыток — главное («если энергии много в запасах — цену надо снижать»): полный запас даёт скидку и бедному торговцу;
    // бедность срезает её не больше чем вдвое
    const disc = EN_DISC.MIN + (EN_DISC.MAX - EN_DISC.MIN) * surplus * (0.5 + 0.5 * rich);
    return COL.TOKEN_PER_EN * CHARGE_KEEP * (1 - disc);
  }
  // ПРЕДЛОЖЕНИЕ ЗАРЯДКИ КОРАБЛЮ КОЛОНИИ (2026-12-14): станция торговца в системе колонии со свободной энергией. Маршрут
  // (Routes.lineLoop) решает, стоит ли заход, и зовёт sell — энергия в аккумуляторы корабля, платит колония.
  function chargeOffer(ship, col) {
    let best = null;
    for (const t of World.traderList()) { const S = t.station;
      if (!S || S.star !== col.star || trOwner(t) === Colony.colOwner(col)) continue;
      const spare = Math.max(0, (S.energy || 0) - (S.enNeed || 0) * ENERGY_KEEP);
      if (spare >= 1 && (!best || spare > best.spare)) best = { t, S, spare };
    }
    if (!best) return null;
    const { t, S } = best, price = enPrice(t, S);
    return { star: S.star, planet: S.planet, price, keep: CHARGE_KEEP, spare: best.spare,
      sell(sh, want) {   // want — сколько взять со станции; вернёт взятое
        const spare = Math.max(0, (S.energy || 0) - (S.enNeed || 0) * ENERGY_KEEP);
        const n = Math.floor(Math.min(want, spare, Math.max(0, col.crypto || 0) / price)); if (!(n >= 1)) return 0;
        col.crypto -= n * price; t.crypto += n * price; S.energy -= n; sh.charge = (sh.charge || 0) + n * CHARGE_KEEP;
        t.stats = t.stats || {}; t.stats.enSold = (t.stats.enSold || 0) + n; t.stats.enSoldSum = (t.stats.enSoldSum || 0) + n * price;
        t.stats.enCol = (t.stats.enCol || 0) + 1;
        return n;
      } };
  }
  function stationDock(tbl, t, S, now) {
    // ЗАРЯД ОТ СТАНЦИИ (слово пользователя 2026-12-14: «научи корабли заряжать свои аккумуляторы на станции и продавать
    // станции свою энергию кораблям чужим для зарядки»): энергия станции (S.energy, реактор и аккумуляторы) — в аккумуляторы
    // кораблей (ship.charge до ёмкости модулей), сверх запаса станции на ENERGY_KEEP тактов своих построек. Свои — даром;
    // чужие (корабли других хозяев на станции) — по цене энергии COL.TOKEN_PER_EN × (1 + TRADE.MARGIN), платит хозяин.
    {
      const keep = (S.enNeed || 0) * ENERGY_KEEP, spare = () => Math.max(0, (S.energy || 0) - keep), own = trOwner(t);
      const price = enPrice(t, S);
      for (const x of allShips()) {
        const sh = x.ship; if (sh.star !== S.star || sh.planet !== S.planet || sh.towedBy || !(spare() > 0)) continue;
        const T = shipTank(sh); if (!T || !(T.store > 0)) continue;
        let add = Math.min(spare(), (T.store - (sh.charge || 0)) / CHARGE_KEEP); if (!(add >= 1)) continue;   // взято со станции; доходит половина
        if (x.owner !== own) {
          const payer = x.from || (World.npcOf(x.owner) || {}).col;
          if (!payer) continue;
          add = Math.min(add, Math.floor(Math.max(0, payer.crypto || 0) / price)); if (!(add >= 1)) continue;
          payer.crypto -= add * price; t.crypto += add * price;
          t.stats = t.stats || {}; t.stats.enSold = (t.stats.enSold || 0) + add; t.stats.enSoldSum = (t.stats.enSoldSum || 0) + add * price;
        } else { t.stats = t.stats || {}; t.stats.enOwn = (t.stats.enOwn || 0) + add; }
        sh.charge = (sh.charge || 0) + add * CHARGE_KEEP; S.energy -= add;   // платят за взятое, доходит CHARGE_KEEP (2026-12-14)
      }
      // НАКОПИТЕЛЬ ТЕЛЕПОРТА — тоже от станции (2026-12-14, «учим все корабли пользоваться телепортами»): те же правила —
      // доходит половина, чужие платят за взятое.
      for (const x of allShips()) {
        const sh = x.ship; if (sh.star !== S.star || sh.planet !== S.planet || sh.towedBy || !(spare() > 0)) continue;
        const c = Ship.teleportCheck(null, sh, 0); if (!c || !c.has) continue;
        let add = Math.min(spare(), (c.cap - (sh.tpE || 0)) / CHARGE_KEEP); if (!(add >= 1)) continue;
        if (x.owner !== own) {
          const payer = x.from || (World.npcOf(x.owner) || {}).col;
          if (!payer) continue;
          add = Math.min(add, Math.floor(Math.max(0, payer.crypto || 0) / price)); if (!(add >= 1)) continue;
          payer.crypto -= add * price; t.crypto += add * price;
          t.stats = t.stats || {}; t.stats.enSold = (t.stats.enSold || 0) + add; t.stats.enSoldSum = (t.stats.enSoldSum || 0) + add * price;
        } else { t.stats = t.stats || {}; t.stats.enOwn = (t.stats.enOwn || 0) + add; }
        sh.tpE = (sh.tpE || 0) + add * CHARGE_KEEP; S.energy -= add;
      }
    }
    // РАСПУЩЕННАЯ ВАХТА (Colony.step, S.offPax): корабль торговца на станции забирает людей в колониальный модуль (будущая
    // вахта, когда станции будет чем платить); корабля нет или места нет — вахта распущена насовсем (слово пользователя:
    // «увезя колонистов обратно или убив»).
    if (S.offPax > 0) {
      for (const sh of [t.ship, t.ship2].filter(x => x && !x.dead && x.star === S.star && x.planet === S.planet)) {
        const n = Math.min(S.offPax, Math.max(0, paxCap(shipDesign(sh)) - (sh.pax || 0)));
        if (n > 0) { sh.pax = (sh.pax || 0) + n; S.offPax -= n; }
      }
      if (S.offPax > 0) { t.stats = t.stats || {}; t.stats.paxLost = (t.stats.paxLost || 0) + S.offPax; Colony.note(S, 'Вахта распущена: ' + S.offPax); }
      S.offPax = 0;
    }
    const CC = S.comp = S.comp || {}, here = s => s && s.star === S.star && s.planet === S.planet;
    const list = [t.ship, t.ship2, t.rescue].concat(S.fleet || [], t.prizes || []).filter(s => here(s) && !s.scrapped && (s.landed || s.dead || Ship.sosOf(s)) && !s.towedBy);
    // корабли кормятся сверх пищи вахты (shiftFood) — их пайки в заказе фермы станции (stationFarm → devWant)
    const keep1 = shiftFood(S);
    const foodHave = () => Math.max(0, (CC.food1 || 0) - keep1) + [2, 3].reduce((a, l) => a + (CC['food' + l] || 0) * COL.DOME_MEAL[1].food / COL.DOME_MEAL[l].food, 0);
    t.stats = t.stats || {};
    for (const s of list) {
      if (s.dead) {
        if (s.stolen || !/пища|ЖО|жизнеобесп/i.test(s.deadWhy || 'пища') || !(foodHave() >= 1)) continue;
        const r = t.rescue && here(t.rescue) && !t.rescue.dead && (t.rescue.pax || 0) >= 1 ? t.rescue : null;
        if ((S.pop || 0) >= 1) S.pop -= 1; else if (r) r.pax -= 1; else continue;
        s.dead = false; s.deadWhy = null; s.pax = 0; s.food = 0; s.sos = null; s.route = null; s.mine = null; s.at = now; s.landed = true;
        t.stats.dockRevive = (t.stats.dockRevive || 0) + 1;
        Colony.note(S, 'Станция: новый экипаж на ' + (s.design || 'корабль') + ' #' + s.id);
      }
      const st = Ship.stats(tbl, s), left = Ship.lifeLeft(tbl, s, st);
      let need = Math.max(0, Ship.lifeCap(tbl, st, s) - left), got = 0;
      for (const l of [1, 2, 3]) {
        if (!(need > 1e-9)) break;
        const v = COL.DOME_MEAL[1].food / COL.DOME_MEAL[l].food, avail = Math.max(0, (CC['food' + l] || 0) - (l === 1 ? keep1 : 0));
        const n = Math.min(avail, Math.ceil(need / v - 1e-9)); if (!(n > 0)) continue;
        CC['food' + l] -= n; got += Math.min(need, n * v); need -= n * v;
      }
      if (got > 0) { s.food = left + got; t.stats.dockFood = (t.stats.dockFood || 0) + got; }
      Ship.sosMark(s, now);
    }
  }

  // ===== СПАСЕНИЕ И УГОН КОРАБЛЕЙ В SOS (слово пользователя 2026-12-13) =====
  // «Предусмотреть спасательный корабль и операцию по возврату корабля на базу, причём другая сторона может найти корабль
  // первее и угнать, если у неё есть ремонтный корабль; второй способ спасения помимо буксира — передать пассажира с
  // колониального модуля, заселив заново корабль, и ремонтным модулем пополнить модуль жизнеобеспечения»; «корабли с
  // сигналом SOS видно на карте галактики». У каждого торговца — спасатель (RESCUE_DESIGN, t.rescue, работа t.rjob), он
  // стоит на базе (станция, без неё — колония рождения) и раз в час смотрит сигналы SOS — их видят ВСЕ (сигнал открытый):
  //   свой корабль — пища из трюма спасателя в ЖО (ремонтный модуль, Ship.lifeGive); пищи нет — трос и домой, ЖО — с базы;
  //   чужой корабль — угон: колонист спасателя — новый экипаж, ЖО из трюма (Ship.recrew), прежний экипаж — в колониальный
  //   модуль спасателя; колониста или пищи нет — трос, а угон на базе (прежний экипаж — вахта станции).
  // Кто первым долетел, тот и сделал: остальные, прилетев, видят, что сигнала уже нет, и возвращаются. Свои — первыми,
  // чужие — если долетим. Угнанный корабль — добыча торговца (t.prizes): стоит у станции, груз — на склад станции; у прежнего
  // хозяина корабль числится погибшим (deadWhy «угнан»). ДОПУЩЕНИЯ: 1 колонист на спасателе с рождения (пассажир ест ЖО
  // наравне с пилотом: с одним скачок 0,66 кпк, с двумя — 0,5), раз в час.
  const RESCUE = { PAX: 1, IDLE_MS: 600000 };   // такт (2026-12-29, прежде час)
  const rescueOn = () => typeof RESCUE_DESIGN === 'string';
  function rescueHome(t) {
    const S = t.station; if (S) return { star: S.star, planet: S.planet, S };
    const e = World.npcList().find(x => x.star === t.colStar);
    return e ? { star: e.star, planet: e.planet } : { star: t.ship.star, planet: t.ship.planet != null ? t.ship.planet : 0 };
  }
  function rescueShip(now, t) {
    const h = rescueHome(t), r = traderShip(now, t.id + 2000000, RESCUE_DESIGN, h.star, h.planet);
    r.trader = t.id; r.pax = RESCUE.PAX; r.landed = true; r.rescuer = true; delete r.cargo.equip1;   // не копает — буры не нужны
    r.cargo.food = foodLoad(r, Ship.crew(r) * TRADER_FOOD_DAYS * COL.DAY_TICKS);
    return r;
  }
  // Все корабли мира с хозяином: торговцы (оба корабля, спасатель, флот станции, добыча), флоты колоний NPC и флоты игроков (их SOS и останки
  // видят все — слово пользователя 2026-12-26; в сетевой игре — флоты всех игроков, World.playerFleets). mode: 'alive' — живые; 'wreck' — останки (погибшие, не разобранные, не угнанные, не на тросе,
  // моложе World.WRECK_MS); 'any' — все.
  const wreckOk = s => s.dead && !s.scrapped && !s.stolen && !s.towedBy && Date.now() - (s.deadAt || (s.deadAt = Date.now())) < (World.WRECK_MS || 3600000);
  function allShips(mode = 'alive') {
    const out = [], ok = mode === 'any' ? () => true : mode === 'wreck' ? wreckOk : s => !s.dead;
    const add = (ship, owner, from) => { if (ship && ok(ship)) out.push({ ship, owner, from }); };
    if (typeof World.playerFleets === 'function') { for (const P of World.playerFleets()) { for (const s of P.fleet) add(s, P.owner, null); for (const s of P.wrecks) add(s, P.owner, null); } }
    else if (typeof World.fleetList === 'function') { for (const s of World.fleetList()) add(s, Colony.me(), null); for (const s of World.wrecks()) add(s, Colony.me(), null); }
    for (const x of World.traderList()) {
      const o = trOwner(x);
      add(x.ship, o, x); add(x.ship2, o, x); add(x.rescue, o, x);
      for (const s of (x.station && x.station.fleet) || []) add(s, o, x);
      for (const s of x.prizes || []) add(s, o, x);
      for (const s of x.wrecks || []) add(s, o, x); for (const s of (x.station && x.station.wrecks) || []) add(s, o, x);
    }
    for (const e of World.npcList()) { const c = e.col || e;
      for (const s of e.fleet || c.fleet || []) add(s, World.npcKey(e), null);
      add(c.rescuer, World.npcKey(e), null); for (const s of c.prizes || []) add(s, World.npcKey(e), null); for (const s of c.wrecks || []) add(s, World.npcKey(e), null); }
    return out;
  }
  // КОРАБЛИ ДЛЯ БОЯ И ЗАКОНА (js/law.js, game-server.js, js/autotask.js): все корабли мира плюс вольные (автоботы, bot — их запись) и пиратские станции (base).
  // Отдельно от allShips: спасатели, угон и разбор останков вольных кораблей не касаются.
  // ГАРНИЗОН КИЛЕОБОТОВ МЁРТВОЙ СТАНЦИИ (ТЗ §3.1; слова пользователя 2027-01-01: «назначаем гарнизон автоботов вооружённой охраны, которые патрулируют систему»;
  // «килеоботами назовём»; «без содержания, это как данж в играх»; «атакуют всех, кого видят в радаре»; сетевая игра — «внедрить»): корабли — в общем мире
  // (World.kileoShip: повреждения и гибель), патруль — кольца sys.garrison (gen.js). Номер корабля — KILEO.id0 + звезда × 10 + номер в гарнизоне: по нему
  // сервер находит корабль в бою (battleShips → npcShipAt), даже если его ещё не создавали. Сбитый возрождается через KILEO.respawn. Сборка и срок — ДОПУЩЕНИЯ.
  const KILEO = { design: 'Клипер Охраны', id0: 9000000, respawn: 24 * 3600 * 1000 };
  function kileo(star, now = Date.now()) {
    const g = World.galaxy().stars[star]; if (!g || g.poi !== 'ruin' || !World.kileoShip) return [];
    const sys = systemOf(g), out = [];
    for (const p of sys.garrison || []) {
      const id = KILEO.id0 + star * 10 + p.n;
      const sh = World.kileoShip(id, () => ({ id, design: p.design || KILEO.design, owner: 'kileo:' + star, star, planet: null, robot: true, cargo: {} }));   // класс — по уровню данжа
      if (sh.dead && now - (sh.deadAt || 0) > KILEO.respawn) { delete sh.dead; delete sh.deadAt; delete sh.deadWhy; sh.deckDmg = {}; sh.deckDead = []; }
      out.push({ ship: sh, patrol: p, star });
    }
    return out;
  }
  // корабль гарнизона по номеру (сервер: бой с килеоботом, которого ещё не было в мире)
  function kileoById(id) { const k = id - KILEO.id0; if (!(k >= 0) || k >= 1e6) return null; return kileo(Math.floor(k / 10)).find(x => x.ship.id === id) || null; }
  // ОГРАБЛЕННЫЕ СТАНЦИИ ПЕРЕЕЗЖАЮТ (World.ruinCheck/poiRelocate): когда в системе не осталось ни одного корабля (игроков, NPC, вольных)
  function poiStep() {
    if (!World.poiGoneList) return;
    for (const id of World.poiGoneList()) if (!battleShips('alive').some(x => x.ship.star === id && !x.kileo)) World.poiRelocate(id);
  }
  // ===== ЗАДАНИЯ НА РЕЙД МЁРТВЫХ СТАНЦИЙ (слова пользователя 2027-01-01: «на планетах-столицах фракции при отношении к игроку больше 20 сделай задания на рейд
  // заброшенных станций с наградой за выполнение… трофей… нужно привезти в колонию… награду соразмерно уровню данжа; такое же задание должно быть на станциях
  // торговых и пиратских, но на другие объекты рядом, чтоб у игрока был выбор»; «выплата за счёт банка»). Место задания — планета колонии NPC (столица
  // фракции; отношение фракции к игроку > RAID.REL), торговая станция, пиратская станция. Цели не пересекаются по видам мест: станция с номером % 3 = 0 — у
  // колоний, 1 — у торговцев, 2 — у пиратов; место предлагает RAID.N ближайших своих. Взять — код маяка и метка цели; сдать трофей этой станции (того же
  // переезда, gen) — награда DUNGEON.reward её уровня от банка (кошелёк игрока пополняется, ничей не убывает). RAID.N, RAID.REL — ДОПУЩЕНИЕ и слово пользователя.
  const RAID = { N: 3, REL: 20, MAX: 5 };
  function raidPlace(star, planet) {
    for (const e of World.npcList()) if (e.col && e.star === star && e.planet === planet) return { key: 'c' + star, kind: 0, star, planet, name: 'колония ' + (World.galaxy().stars[star] || {}).name, col: e.col };
    for (const t of World.traderList()) if (t.station && t.station.star === star && t.station.planet === planet) return { key: 't' + t.id, kind: 1, star, planet, name: 'торговая станция' };
    for (const p of World.pirateList ? World.pirateList() : []) if (p.star === star && p.planet === planet) return { key: String(p.id), kind: 2, star, planet, name: p.name || 'пиратская станция' };
    return null;
  }
  function raidOffers(star, planet) {
    const P = raidPlace(star, planet); if (!P) return { place: null, list: [] };
    // отношение фракции задания на рейд не ограничивает (слово пользователя 2027-01-01: «рейд на мёртвые станции — ограничение для NPC, зачем игроку запрещаешь?»)
    const G = World.galaxy(), me = G.stars[star], L = [];
    for (const q of G.pois || []) { const kpc = Math.hypot(q.x - me.x, q.y - me.y); if (q.poi === 'ruin' && q.id % 3 === P.kind && kpc <= TASK_REACH_KPC && !(World.poiGoneList && World.poiGoneList().includes(q.id))) L.push({ q, kpc }); }   // не дальше TASK_REACH_KPC (слово пользователя 2027-01-02)
    L.sort((a, b) => a.kpc - b.kpc);
    return { place: P, list: L.slice(0, RAID.N).map(({ q, kpc }) => { const lv = ruinLevel(q); return { id: q.id, gen: q.gen || 0, name: q.name, level: lv, reward: DUNGEON.levels[lv - 1].reward, kpc, taken: World.raids().some(r => r.id === q.id && r.from.key === P.key) }; }) };
  }
  function raidTake(star, planet, id) {
    const O = raidOffers(star, planet), o = O.list.find(x => x.id === id); if (!o) return { err: O.why || 'задания нет' };
    const R0 = World.raids(); if (R0.some(r => r.id === id && r.from.key === O.place.key)) return { err: 'задание уже взято' };
    if (R0.length >= RAID.MAX) return { err: 'взято заданий на рейд: ' + RAID.MAX + ' — сначала выполните' };
    R0.push({ id, gen: o.gen, level: o.level, reward: o.reward, name: o.name, from: { key: O.place.key, star, planet, name: O.place.name }, at: Date.now() });
    if (World.poiLearn) World.poiLearn('beacon', id);
    if (World.poiMarkSet) World.poiMarkSet(id, 'ruin');   // метка цели на карте галактики
    return { ok: true, o };
  }
  function raidDrop(id, key) { const R0 = World.raids(), i = R0.findIndex(r => r.id === id && (key == null || r.from.key === key)); if (i < 0) return { err: 'задания нет' }; R0.splice(i, 1); return { ok: 'Задание снято' }; }
  function raidGive(ship, star, planet) {
    const P = raidPlace(star, planet); if (!P) return { n: 0, sum: 0 };
    if (!(ship.landed && ship.star === star && ship.planet === planet)) return { n: 0, sum: 0, err: 'корабль должен стоять здесь' };
    const R0 = World.raids(), Rel = ship.relics || []; let n = 0, sum = 0;
    for (let i = R0.length - 1; i >= 0; i--) { const r = R0[i]; if (r.from.key !== P.key) continue;
      const j = Rel.findIndex(x => x.star === r.id && (x.gen || 0) === (r.gen || 0)); if (j < 0) continue;
      Rel.splice(j, 1); R0.splice(i, 1); n++; sum += r.reward; }
    if (sum) { const pu = World.purse(); pu.set(pu.get() + sum); }   // платит банк игры: деньги создаются, ничей кошелёк не убывает
    return { n, sum };
  }
  // ===== ШТУРМ МЁРТВЫХ СТАНЦИЙ КОЛОНИЯМИ NPC (слова пользователя 2027-01-01: «научи колонии, когда они накапливают войска, самим производить зачистки с
  // целью добычи ресурсов»; «на штурм колонии идут, если у них перевес более чем вдвое кораблями, которые они отправят, при условии, что ещё охрана останется»;
  // «и нужен расчёт, конечно, дальности и снабжения (питания), что на туда-сюда хватит»). Раз в RAID_CD: военные корабли колонии (роль охраны/обороны/дозора)
  // у дома делятся на охрану (роль охраны, обороны, дозора или сборка «охрана системы», range 'sys') и экспедиционные (остальные: 'mid', 'far' и прочие
  // военные; слово пользователя: «есть разделение на корабли охраны и экспедиционные, которые позволяют себе далёкие перелёты»). Охрана остаётся вся (нужен
  // хотя бы один корабль охраны), в отряд — экспедиционные. Путь — прыжками через звёзды (слова пользователя: «перелёт может быть в несколько прыжков»;
  // «с пополнением ЖО пищей из трюма на промежуточных станциях с посадкой»): Ship.hopPlan каждого корабля (шаг — его ЖО), пищи на туда и обратно — ЖО и
  // трюм, недостачу колония выдаёт в трюм только сверх брони (Colony.compFree пищи); в походе пища съедается (Ship.hopEat туда и обратно). Цель — мёртвая
  // станция не дальше RAID_KPC по прямой; отряд под неё — сильнейшие экспедиционные, пока сила не больше силы гарнизона вдвое (меньше кораблей — меньше
  // пищи); из RAID_EVAL лучших по «награда ÷ путь» — с наибольшей чистой выгодой: всё, что лежит на палубах и складе станции, по цене минус вся пища похода
  // туда и обратно по цене пищи 1 ур.; не в плюс — не идут. Трофей (если не забран) — награда уровня от банка колонии при победе, и в выгоду. Исход — расчётом (игрока в системе нет): шанс отряда A^1,5 ÷ (A^1,5 + V^1,5); победа — гарнизон сбит, сырьё и
  // компоненты палуб и склада — на склад колонии (Colony.store, что влезет), станция ограблена (переедет); поражение — погибает сильнейший корабль отряда.
  // Полёт отряда не рисуется (ПЛАН). RAID_CD и KEEP — ДОПУЩЕНИЯ.
  const RAID_CD = 24 * 3600 * 1000, RAID_TRY = 3600 * 1000, RAID_KPC = 4, RAID_EVAL = 24;
  const guardClass = s => { const D = shipDesign(s) || {}; return guardRole(shipRole(s)) || D.range === 'sys'; };   // охрана системы — дома; экспедиционные — в отряд
  function raidStep(tbl, e, surfaceOf, now) {
    const col = e.col; if (!col || typeof Combat === 'undefined' || !Combat.powerOf || now - (col.raidAt || 0) < RAID_CD || now - (col.raidTry || 0) < RAID_TRY) return null;
    col.raidTry = now;   // проба — раз в RAID_TRY; штурм — не чаще RAID_CD (col.raidAt)
    const mil = ownFleet(col).filter(s => { const D = findDesign(s.design) || {}; return !s.dead && (militaryRole(shipRole(s)) || D.kind === 'military' || D.battle) && s.star === e.star && !s.route; });   // военные — по роли, виду сборки или боевой сборке
    const send = mil.filter(s => !guardClass(s)); if (!send.length || !mil.some(guardClass)) { col.raidDbg = { why: !send.length ? 'нет экспедиционных кораблей' : 'нет охраны дома', n: mil.length }; return null; }   // охрана остаётся дома, в отряд — экспедиционные
    const pw = s => Combat.powerOf(tbl, [shipDesign(s)]); send.sort((a, b) => pw(b) - pw(a));
    const A = Combat.powerOf(tbl, send.map(s => shipDesign(s))); if (!(A > 0)) return null;
    // отряд под цель — сильнейшие первыми, пока сила не больше силы гарнизона вдвое (меньше кораблей — меньше пищи)
    const squad = V => { const out = []; for (const s of send) { out.push(s); if (Combat.powerOf(tbl, out.map(x => shipDesign(x))) > 2 * V) return out; } return null; };
    // ЦЕННОСТЬ СТАНЦИИ (слово пользователя 2027-01-01: «важно учитывать ресурсы, что там будут при разборе и в трюме»): всё, что сейчас лежит на палубах и
    // на складе (с вычетом разобранного), по цене (compValue / RESOURCE_VALUE)
    const unitV = k => RESOURCE_VALUE[k] != null ? RESOURCE_VALUE[k] : /\d$/.test(k) ? compValue(k.slice(0, -1), +k.slice(-1)) : 0;
    // ТРОФЕЙ — ЗАДАНИЕ С ВЫПЛАТОЙ БАНКА (слово пользователя 2027-01-01: «денежный трофей выполняется как задание с выплатой от банка, остальное колония оценивает как
    // сырьё и компоненты, что можно как продать, так и использовать в своём строительстве»): трофей на месте — + награда уровня (DUNGEON.reward)
    const trophyOf = (q, S) => S.hexes.some(h => h.store && h.relic && !h.relicTaken) ? DUNGEON.levels[ruinLevel(q) - 1].reward : 0;
    const stationValue = q => { const S = generateSurface(systemOf(q).ruin, q); let v = trophyOf(q, S); for (const h of S.hexes) for (const k in h.res) v += h.res[k] * unitV(k); return v; };
    const G = World.galaxy(), me = G.stars[e.star], cand = [];
    for (const q of G.pois || []) { if (q.poi !== 'ruin' || (World.poiGoneList && World.poiGoneList().includes(q.id))) continue;
      const kpc = Math.hypot(q.x - me.x, q.y - me.y); if (kpc > RAID_KPC) continue;
      const dead = new Set(((World.kileoAll && World.kileoAll()) || []).filter(x => x.dead && now - (x.deadAt || 0) <= KILEO.respawn).map(x => x.id));
      const gs = (systemOf(q).garrison || []).filter(g => !dead.has(KILEO.id0 + q.id * 10 + g.n));
      const V = Combat.powerOf(tbl, gs.map(g => g.design || KILEO.design));   // гарнизон — по кольцам генерации: записи килеоботов не создаются
      if (!(A > 2 * V)) continue;   // перевес больше чем вдвое
      const lv = ruinLevel(q); cand.push({ q, kpc, V, lv, sc: DUNGEON.levels[lv - 1].reward / (kpc + 0.1) }); }
    cand.sort((a, b) => b.sc - a.sc);
    let best = null, free = Colony.compFree ? Colony.compFree(col, 'food1') : 0;
    for (const c of cand.slice(0, RAID_EVAL)) {   // путь прыжками и пища на туда и обратно — каждому кораблю
      const plans = []; let lack = 0, eat = 0, ok = true;
      const team = squad(c.V); if (!team) continue;
      for (const s of team) { const P = Ship.hopPlan(tbl, s, G.stars, e.star, c.q.id); if (!P.hops) { ok = false; break; }
        const have = Ship.lifeLeft(tbl, s, Ship.stats(tbl, s)) + ((s.cargo || {}).food || 0), need = 2 * P.food; lack += Math.max(0, need - have); eat += need; plans.push({ s, P, add: Math.max(0, need - have) }); }
      // чистая выгода: награда уровня (мерка добычи, DUNGEON.reward) минус съеденная в походе пища по цене компонента — невыгодный поход не идёт
      const gain = ok ? stationValue(c.q) : 0, net = gain - eat * compValue('food', 1);   // добыча станции минус пища похода
      if (ok && lack <= free && net > 0) { if (!best || net > best.net) best = Object.assign(c, { plans, net, eat, gain, team }); continue; }
      (col.raidDbg = col.raidDbg && col.raidDbg.t === now ? col.raidDbg : { t: now, why: 'цели не подошли', tried: [] }).tried.push({ id: c.q.id, kpc: +c.kpc.toFixed(2), path: ok, lack: Math.round(lack), free: Math.round(free), net: Math.round(net) }); }
    if (!best) { if (!cand.length) col.raidDbg = { why: 'нет цели, где отряд сильнее гарнизона больше чем вдвое', A: Math.round(A) }; return null; }
    for (const x of best.plans) if (x.add > 0) { const got = Ship.takeColFood(col, Math.ceil(x.add)); x.s.cargo = x.s.cargo || {}; x.s.cargo.food = (x.s.cargo.food || 0) + got; }   // провизия сверх брони
    for (const x of best.plans) { Ship.hopEat(tbl, x.s, x.P.hops); Ship.hopEat(tbl, x.s, x.P.hops.slice().reverse()); }   // поход туда и обратно: пища съедена
    const A2 = Combat.powerOf(tbl, best.team.map(s => shipDesign(s))), p = Math.pow(A2, 1.5) / (Math.pow(A2, 1.5) + Math.pow(best.V, 1.5)), win = Math.random() < p, q = best.q;
    const log = col.raidLog = col.raidLog || [];
    if (!win) { col.raidAt = now; const s = best.team[0]; Object.assign(s, { dead: true, deadAt: now, deadWhy: 'погиб при штурме мёртвой станции ' + q.name }); log.push({ at: now, star: q.id, win: false }); Colony.note && Colony.note(col, 'Штурм мёртвой станции ' + q.name + ' отбит, погиб ' + s.design); return { win: false }; }
    col.raidAt = now;
    for (const x of kileo(q.id, now)) if (!x.ship.dead) Object.assign(x.ship, { dead: true, deadAt: now, deadWhy: 'сбит при штурме колонией' });
    const sys = systemOf(q), S = generateSurface(sys.ruin, q), got = {}, pay = trophyOf(q, S);
    if (pay) { col.crypto = (col.crypto || 0) + pay; if (Colony.note) Colony.note(col, 'Трофей мёртвой станции ' + q.name + ' сдан: банк заплатил ' + pay.toLocaleString('ru')); }   // банк игры: деньги создаются
    for (const h of S.hexes) { const take = {}; for (const k in h.res) { const n = Math.floor(h.res[k]); if (n >= 1) { const put = Colony.store(col, k, n); const v = typeof put === 'number' ? put : n; take[k] = n; got[k] = (got[k] || 0) + v; } }
      if (Object.keys(take).length || (h.store && h.relic)) World.ruinMark(q.id, h.q, take, !!h.guard, !!(h.store && h.relic)); }
    World.ruinCheck(q.id);
    log.push({ at: now, star: q.id, win: true, got, pay }); if (log.length > 20) log.shift();
    if (Colony.note) Colony.note(col, 'Штурм мёртвой станции ' + q.name + ' (уровень ' + best.lv + '): гарнизон сбит, добыча на складе');
    return { win: true, got, q };
  }
  function battleShips(mode = 'alive') {
    const out = allShips(mode); if (!World.freeList) return out;
    if (World.kileoAll) for (const sh of World.kileoAll()) if (mode === 'any' || (mode === 'alive') === !sh.dead) out.push({ ship: sh, owner: 'kileo:' + sh.star, from: null, kileo: true });
    for (const b of World.freeList()) if (b.ship && (mode === 'any' || (mode === 'alive') === !b.ship.dead)) out.push({ ship: b.ship, owner: 'free:' + b.id, from: null, bot: b });
    for (const p of World.pirateList ? World.pirateList() : []) { const sh = Free.baseShip(p); if (sh && (mode === 'any' || (mode === 'alive') === !sh.dead)) out.push({ ship: sh, owner: p.id, from: null, base: p }); }
    return out;
  }
  // Ключ корабля — хозяин и номер: номера флотов колоний повторяются (у каждой свои #1, #2, 1000+).
  const keyOf = x => x.owner + '#' + x.ship.id;
  const shipByKey = k => allShips('any').find(x => keyOf(x) === k) || null;
  // У себя дома не угнать: тело, где стоит, — база хозяина (колония, вахта, станция).
  const atOwnerBase = x => {
    const s = x.ship, p = s.planet != null ? s.planet : 0;
    if (typeof World.planetOwner === 'function' && World.planetOwner(s.star, p) === x.owner) return true;
    return !!(x.from && x.from.station && x.from.station.star === s.star && x.from.station.planet === p);
  };
  // Корабль автомата колонии (Routes) В ПУТИ SOS не замечает и долетает — его место ненадёжно, не трогаем; стоит на остановке (l-stay) — спасаем, как всех
  // (2027-01-01: добытчик 1246 девять суток стоял в SOS у чужой звезды, а спасатель на базе «ждал сигнала»).
  const sosList = () => allShips().filter(x => Ship.sosOf(x.ship) && !x.ship.towedBy && !x.ship.rescuer && !(x.ship.route && x.ship.route.phase !== 'l-stay' && /^npc:/.test(x.owner)));
  // Пища базы в ЖО корабля (станция: пища 1–3 ур. со склада сверх запаса вахты; Ship.takeColFood считает сытость уровней).
  function feedFromBase(tbl, ship, S, now) {
    Ship.advance(tbl, ship, null, now);
    if (S) { const st = Ship.stats(tbl, ship), need = Math.max(0, Ship.lifeCap(tbl, st, ship) - Ship.lifeLeft(tbl, ship, st));
      const got = need > 0 ? Ship.takeColFood(S, need) : 0; if (got > 0) ship.food = Ship.lifeLeft(tbl, ship, st) + got; }
    Ship.holdToLife(tbl, ship, ship);
    Ship.sosMark(ship, now);
  }
  // Угон: прежний хозяин теряет корабль (погиб — «угнан»), торговец получает копию с новым номером.
  // ВЫКУП (слово пользователя 2026-12-14: «нужно прописать возможность возврата за вознаграждение (20–30 процентов стоимости
  // корабля)»; «свои 20, чужие 30»): вернули на месте (новый экипаж) — 20 %, тащили тросом на базу — 30 % цены корабля.
  const RANSOM = { CREW: 0.2, TOW: 0.3, DAY_MS: 86400000 };
  function capture(t, tg, now, tow) {
    const old = tg.ship, n = t.id - TRADER_ID;
    const prize = JSON.parse(JSON.stringify(old));
    t.prizeN = (t.prizeN || 0) + 1;
    const id = t.colony ? 6000000 + t.colStar * 100 + t.prizeN : 5000000 + n * 1000 + t.prizeN;
    Object.assign(prize, { id, owner: trOwner(t), trader: t.colony ? null : t.id, npc: true, route: null, mine: null,
      rescueBy: null, towedBy: null, tow: null, towT: 0, prize: { from: tg.owner, at: now, was: old.id, pct: tow ? RANSOM.TOW : RANSOM.CREW } });
    old.dead = true; old.deadWhy = 'угнан: ' + (t.colony ? 'колония ' + t.colStar : 'торговец #' + n); old.sos = null; old.route = null; old.mine = null; old.stolen = now;
    (t.prizes = t.prizes || []).push(prize);
    const v = tg.from; if (v) { v.stats = v.stats || {}; v.stats.lostShips = (v.stats.lostShips || 0) + 1; }
    t.stats = t.stats || {}; t.stats.captured = (t.stats.captured || 0) + 1;
    return prize;
  }
  function asRescuer(t, fn) {
    const a = [t.ship, t.job, t.near]; t.ship = t.rescue; t.job = t.rjob; t.near = false;
    try { return fn(); } finally { t.rjob = t.job; [t.ship, t.job, t.near] = a; }
  }
  function rescueGo(tbl, t, to, now, why, extra) {
    asRescuer(t, () => flyTo(tbl, t, to, now, why));
    if (t.rjob && t.rjob.kind === 'fly') { Object.assign(t.rjob, extra); return true; }
    return false;
  }
  function goHome(tbl, t, now, escort) {
    const r = t.rescue, h = rescueHome(t);
    if (r.star === h.star && r.planet === h.planet) { t.rjob = { kind: 'fly', to: { star: h.star, planet: h.planet }, until: now, phase: 'home', escort }; return; }
    if (!rescueGo(tbl, t, { star: h.star, planet: h.planet }, now, r.tow ? 'спасение: тащит домой' : 'спасение: домой', { phase: 'home', escort })) {
      // домой не долететь (с тросом тяжело или пищи мало) — отцепить и ждать здесь
      if (r.tow) { const x = shipByKey(r.towKey); Ship.towDetach(r, x && x.ship); }
      t.rjob = { kind: 'idle', until: now + RESCUE.IDLE_MS, why: 'спасение: домой не долететь' };
    }
  }
  function operate(tbl, t, key, now) {
    const r = t.rescue, st = (t.stats = t.stats || {});
    const tg = sosList().concat(allShips('wreck')).find(x => keyOf(x) === key && (x.owner === trOwner(t) || !atOwnerBase(x)));
    if (!tg || tg.ship.star !== r.star || (tg.ship.planet != null ? tg.ship.planet : 0) !== r.planet) {
      if (tg) tg.ship.rescueBy = null; st.rescueLate = (st.rescueLate || 0) + 1; return goHome(tbl, t, now);   // опоздали: спасли или угнали
    }
    const own = tg.owner === trOwner(t), food = Ship.cargoRations(r) > 0;
    if (tg.ship.dead) {                                                  // останки: свои — на трос домой, чужие — разбор на месте
      tg.ship.rescueBy = null;
      if (own) { const a = Ship.towAttach(tbl, r, tg.ship); if (a.ok) { r.towKey = keyOf(tg); st.wreckTow = (st.wreckTow || 0) + 1; return goHome(tbl, t, now); } }
      salvageInSpace(tbl, t, tg, now); return goHome(tbl, t, now);
    }
    Ship.advance(tbl, tg.ship, null, now);
    tg.ship.rescueBy = null;
    if (own && food) { const g = Ship.lifeGive(tbl, r, tg.ship); if (g.got) { st.rescueLife = (st.rescueLife || 0) + 1; return goHome(tbl, t, now); } }
    if (!own && food && (r.pax || 0) >= 1) {
      const g = Ship.recrew(tbl, r, tg.ship);
      if (!g.err) { const p = capture(t, tg, now); p.at = now; st.captureCrew = (st.captureCrew || 0) + 1; return goHome(tbl, t, now, p.id); }
    }
    const h = rescueHome(t);
    if (own && tg.ship.star === h.star && (tg.ship.planet != null ? tg.ship.planet : 0) === h.planet) return goHome(tbl, t, now);   // уже дома — трос не нужен
    const a = Ship.towAttach(tbl, r, tg.ship);
    if (a.ok) { r.towKey = keyOf(tg); st.rescueTow = (st.rescueTow || 0) + 1; }
    return goHome(tbl, t, now);
  }
  function arriveHome(tbl, t, now) {
    const r = t.rescue, h = rescueHome(t), S = h.S ? stationPurse(t) : null;
    const place = s => { s.star = h.star; s.planet = h.planet; s.landed = true; s.at = Math.max(s.at || 0, now); };
    if (r.tow) {
      const x = shipByKey(r.towKey), s = x && x.ship; Ship.towDetach(r, s);
      if (s) {
        place(s);
        if (s.dead) wreckHome(tbl, t, s, S, now);
        else if (x.owner !== trOwner(t)) {   // чужой на тросе — угон на базе: экипаж — вахта станции (без станции — пассажиры спасателя)
          const p = capture(t, x, now, true), n = p.pax || 0; p.pax = 0;
          if (S) S.pop = (S.pop || 0) + n; else r.pax = Math.min(paxCap(shipDesign(r)), (r.pax || 0) + n);
          t.stats.captureTow = (t.stats.captureTow || 0) + 1;
          feedFromBase(tbl, p, S, now);
        } else { feedFromBase(tbl, s, S, now); if (s.route && s.route.target === 'line') Object.assign(s.route, { phase: 'l-idle', next: now, on: null }); }   // притащили домой — круг сначала
      }
    }
    for (const p of t.prizes || []) if (!p.dead && !p.parked && p.id === (t.rjob || {}).escort) place(p);
    // добыча — у станции: груз на склад, корабль стоит (prize.parked)
    for (const p of t.prizes || []) if (!p.dead && !p.parked && p.star === h.star && p.planet === h.planet && !(t.rjob && t.rjob.escort === p.id && t.rjob.until > now)) {
      p.parked = true;
      if (t.colony) { const col = t.colony; p.home = { star: col.star, planet: col.planet }; p.owner = null; (t.fleetArr || (col.fleet = col.fleet || [])).push(p);
        t.prizes = t.prizes.filter(x => x !== p); Colony.note(col, 'Во флот колонии: угнанный корабль ' + (p.design || '') + ' #' + p.id); continue; }
      if (S) for (const k of Object.keys(p.cargo || {})) if (k !== 'food') Ship.unloadOne(p, S, k, p.cargo[k]);
    }
    // снятые экипажи и пленные сверх своих колонистов — вахта станции
    if (S && (r.pax || 0) > RESCUE.PAX) { S.pop = (S.pop || 0) + r.pax - RESCUE.PAX; r.pax = RESCUE.PAX; }
  }
  // Пополнить спасателя дома: пища в трюм со станции — сверх запаса вахты на PRODK.DAYS суток.
  function rescueSupply(tbl, t) {
    const r = t.rescue, h = rescueHome(t);
    if (t.colony && r.star === h.star && r.planet === h.planet) {   // спасатель колонии — пища со склада колонии, сверх её брони
      const col = t.colony, want = foodLoad(r, Ship.crew(r) * TRADER_FOOD_DAYS * COL.DAY_TICKS) - Ship.cargoRations(r);
      const spare = Math.floor(Colony.compFree(col, 'food1'));   // сверх ОДНОЙ брони колонии: спасатель теперь есть у каждой
      const n = Math.min(want, spare); if (n >= 1) { col.comp.food1 -= n; Colony.add(r.cargo, 'food', n); }
      return;
    }
    if (!h.S || r.star !== h.star || r.planet !== h.planet) return;
    const S = stationPurse(t), want = foodLoad(r, Ship.crew(r) * TRADER_FOOD_DAYS * COL.DAY_TICKS) - Ship.cargoRations(r);
    const spare = Math.floor(((S.comp || {}).food1 || 0) - (S.pop || 0) * COL.FOOD_PER_POP * COL.DAY_TICKS * PRODK.DAYS);
    const n = Math.min(want, spare); if (n >= 1) { S.comp.food1 -= n; Colony.add(r.cargo, 'food', n); }
  }
  function pickTarget(tbl, t) {
    const r = t.rescue, me = trOwner(t);
    const h = rescueHome(t), food = Ship.cargoRations(r) > 0;
    const atHome = x => x.ship.star === h.star && (x.ship.planet != null ? x.ship.planet : 0) === h.planet;
    // свой на базе: помочь можно только пищей (трос домой бессмыслен — он уже дома); чужой у себя дома — не угнать
    const L = sosList().filter(x => !(x.ship.rescueBy && x.ship.rescueBy.owner === me) && (x.owner === me ? food || !atHome(x) : !atOwnerBase(x)));
    const key = x => starKpc(r.star, x.ship.star) + (x.owner === me ? 0 : 1000);
    const W = allShips('wreck').filter(x => !(x.ship.rescueBy && x.ship.rescueBy.owner === me) && (x.owner === me ? !atHome(x) : !atOwnerBase(x)));
    for (const x of L.sort((a, b) => key(a) - key(b)).concat(W.sort((a, b) => key(a) - key(b)))) {   // SOS — первыми: там живой экипаж
      if (now0 - ((t.rescueNo || {})[keyOf(x)] || -Infinity) < 6 * RESCUE.IDLE_MS) continue;
      if (x.ship.star === r.star || asRescuer(t, () => canReach(tbl, t, x.ship.star))) return x;
    }
    return null;
  }
  // ===== ОСТАНКИ ПОГИБШИХ КОРАБЛЕЙ (слово пользователя 2026-12-26: «проверь, что NPC-корабли погибший корабль игрока могут забрать на ремонт,
  // или на утилизацию, или разобрать прямо в космосе на запчасти, а груз из трюма будет висеть в космосе сундуком, который можно двойным щелчком
  // мыши подобрать, как и антиматерию») ===== Спасатель без SOS в очереди берёт останки (любого хозяина, игрока тоже):
  //   свои — на трос и домой: у колонии с космодромом и компонентами — ремонт и новый экипаж (колонист спасателя), иначе — утилизация на базе
  //   (компоненты уцелевших палуб — на склад);
  //   чужие — разбор прямо в космосе: компоненты уцелевших палуб (повреждённой — по остатку прочности) — в трюм спасателя, сколько влезет;
  //   груз трюма останков — «сундук» на месте (World.lootAdd), его подберёт любой корабль. Останки и сундук живут час (World.WRECK_MS).
  function wreckComps(s) {
    const M = s.deckDmg || {}, gone = new Set(s.deckDead || []), out = {};
    for (const x of Colony.deckDurs(s)) {
      if (gone.has(x.key) || !(x.dur > 0)) continue;
      const k = 1 - Math.min(x.dur, M[x.key] || 0) / x.dur;
      for (const m of x.mods) { const c = partComp(modKey(m)), tr = modTier(m); for (const ck in c) if (c[ck]) out[ck + tr] = (out[ck + tr] || 0) + c[ck] * k; }
    }
    for (const k in out) { out[k] = Math.floor(out[k]); if (!(out[k] > 0)) delete out[k]; }
    return out;
  }
  const who = t => t.colony ? 'колония NPC' : 'торговец #' + (t.id - TRADER_ID);
  function wreckGone(s, why) {
    Object.assign(s, { scrapped: true, cargo: {}, deadWhy: (s.deadWhy || 'погиб') + ' · ' + why });
    if (s.owner == null && World.fleetList && World.fleetList().includes(s)) Core.emit('shipAlert', { ship: s, id: 'wreck', kind: 'bad', text: 'Останки ' + (s.design || '') + ' #' + s.id + ': ' + why });
  }
  function salvageInSpace(tbl, t, tg, now) {
    const r = t.rescue, s = tg.ship, got = Ship.pickUp(r, wreckComps(s)), goods = {};
    for (const k in s.cargo || {}) if (s.cargo[k] >= 1) goods[k] = Math.floor(s.cargo[k]);
    if (Object.keys(goods).length && World.lootAdd) World.lootAdd({ star: s.star, planet: s.planet != null ? s.planet : null, x: s.sx, y: s.sy, goods, from: (s.design || '') + ' #' + s.id, t: now });
    const st = t.stats = t.stats || {}; st.salvaged = (st.salvaged || 0) + 1;
    wreckGone(s, 'разобраны на запчасти (' + who(t) + ')' + (Object.keys(goods).length ? ', груз — сундуком в космосе' : ''));
    return got;
  }
  function wreckHome(tbl, t, s, S, now) {
    const col = t.colony, purse = { get: () => Infinity, set: () => {} };
    if (col && (t.rescue.pax || 0) >= 1 && Colony.repairQuote(Object.assign({}, s, { dead: false }), col).ok) {   // ремонт и новый экипаж
      s.dead = false; Colony.repairDo(s, col, purse); delete s.deadWhy; delete s.deadAt; t.rescue.pax -= 1; s.food = null; feedFromBase(tbl, s, S, now);
      (t.stats.wreckRepair = (t.stats.wreckRepair || 0) + 1); return;
    }
    const store = S || col, C = wreckComps(s);
    if (store) { store.comp = store.comp || {}; for (const k in C) store.comp[k] = (store.comp[k] || 0) + C[k]; for (const k in s.cargo || {}) if (s.cargo[k] >= 1) Colony.add(store.stock = store.stock || {}, k, Math.floor(s.cargo[k])); }
    (t.stats.wreckScrap = (t.stats.wreckScrap || 0) + 1);
    wreckGone(s, 'утилизированы на базе (' + who(t) + ')');
  }
  let now0 = 0;
  function rescueStep(tbl, t, surfaceOf, now) {
    if (!rescueOn()) return;
    // СПАСАТЕЛЯ СО СТАРТА НЕТ (слово пользователя 2026-12-14: «у нас два корабля у торговой станции на старте, откуда взялся
    // третий? Речь шла о постройке ремонтного корабля»): спасатель — купленный на верфи (orderStep) или собранный колонией.
    if (!t.rescue) return;
    const r = t.rescue; if (r.dead) return;
    now0 = now;
    for (let guard = 0; guard < 6; guard++) {
      const j = t.rjob || { kind: 'idle', until: 0 };
      if (j.kind === 'fly') {
        const tw = r.tow ? shipByKey(r.towKey) : null, es = j.escort ? (t.prizes || []).find(p => p.id === j.escort) : null;
        if (j.until > now) { Ship.advance(tbl, r, null, now); if (tw) Ship.advance(tbl, tw.ship, null, now); if (es) Ship.advance(tbl, es, null, now); return; }
        Ship.advance(tbl, r, null, j.until);
        r.star = j.to.star; r.planet = j.to.planet; r.landed = true;
        Ship.rechargeFromHold(tbl, r);
        if (j.phase === 'go') { t.rjob = { kind: 'idle', until: 0 }; operate(tbl, t, j.target, j.until); continue; }
        arriveHome(tbl, t, j.until); t.rjob = { kind: 'idle', until: 0 }; continue;
      }
      if (j.until > now) { Ship.advance(tbl, r, null, now); return; }
      Ship.advance(tbl, r, null, now);
      rescueSupply(tbl, t);
      const x = pickTarget(tbl, t);
      if (!x) { t.rjob = { kind: 'idle', until: now + RESCUE.IDLE_MS, why: 'ждёт сигнала SOS' }; return; }
      x.ship.rescueBy = { id: r.id, owner: trOwner(t), at: now };
      const to = { star: x.ship.star, planet: x.ship.planet != null ? x.ship.planet : 0 };
      if (to.star === r.star && to.planet === r.planet) { operate(tbl, t, keyOf(x), now); continue; }
      const nm = x.owner === trOwner(t) ? 'спасение своего' : 'к чужому SOS';
      if (!rescueGo(tbl, t, to, now, nm + ' #' + x.ship.id, { phase: 'go', target: keyOf(x) })) {
        x.ship.rescueBy = null; (t.rescueNo = t.rescueNo || {})[keyOf(x)] = now;
        t.rjob = { kind: 'idle', until: now + RESCUE.IDLE_MS, why: 'до SOS не долететь' };
      }
      return;
    }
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
    if (!h) return 0;   // за час — 6 тактов стоянки, в такт копают все шахтёры (bodyWorth: свой гекс + лучшие остальные)
    const B = bodyWorth(ship, surf, ship.star, ship.planet, bestBid(t, null), Ship.mineShare(ship), blind);
    return Math.max(hexWorth(h, bestBid(t, null), Ship.mineShare(ship), blind), B ? B.v : 0) * 6;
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
        t.plan = c.P; t.stats.arbRuns = (t.stats.arbRuns || 0) + 1; taskTake(t, now);
        if (!(ship.star === c.P.buy.star && ship.planet === c.P.buy.planet)) { c.P.went = 1; return flyTo(tbl, t, c.P.buy, now, 'купить на перепродажу'); }
        decide(tbl, t, surfaceOf, now);   // уже у продавца: решение доведёт сделку (ветка «уже здесь»)
      });
    }
  }
  // МЕСТО ЯКОРЯ (Ship.anchorOf): станция торговца или колония — NPC, её вахта, колония игрока — с живым космодромом.
  function dockProbe(star, planet) {
    let e = null; try { e = marketAt(star, planet); } catch (err) { return false; } if (e) return e.station != null || !!(e.col && Colony.live(e.col).some(b => b.kind === 'port'));
    if (typeof World.colonyList === 'function') for (const x of World.colonyList()) if (x.star === star && x.planet === planet)
      return !!(x.col && Colony.live(x.col).some(b => b.kind === 'port'));
    return false;
  }
  function shipStep(tbl, t, surfaceOf, now, withStation) {
    const ship = t.ship; if (ship.dead) return;
    if (ship.towedBy) return;   // на тросе у спасателя — едет с ним (rescueStep), сам ничего не решает
    // SOS (ЖО кончилось): не летит. Стоит у колонии, которая продаёт пищу, — купить на 3 суток; ЖО пополнится из трюма в
    // Ship.advance (посадка). Иначе ждёт помощи.
    if (Ship.sosOf(ship) && !(t.job && t.job.kind === 'fly')) {
      if (ship.planet != null) ship.landed = true;   // не в полёте — корабль торговца стоит на теле
      const e = ship.landed ? marketAt(ship.star, ship.planet, t) : null, sf = e && surfaceOf(e.star, e.planet);
      if (e && sf && !(Ship.cargoRations(ship) >= 1)) buyRation(e, sf, ship, Ship.crew(ship) * 3 * COL.DAY_TICKS, () => Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship)), trPurse(t));
      Ship.advance(tbl, ship, null, now);
      if (Ship.sosOf(ship)) { t.job = { kind: 'idle', until: now + TR.IDLE_MS, why: 'SOS: нет пищи' }; ship.anchor = true; return; }
    }
    for (let guard = 0; guard < 20; guard++) {
      const j = t.job || { kind: 'idle', until: 0 };
      // НА ЯКОРЕ (слова пользователя 2026-12-17): простой — флаг для Ship.advance (место проверяет dockProbe)
      ship.anchor = j.kind === 'idle';
      if (j.kind === 'fly') {
        if (j.until > now) { Ship.advance(tbl, ship, null, now); return; }
        Ship.advance(tbl, ship, null, j.until);
        ship.star = j.to.star; ship.planet = j.to.planet; ship.landed = true; planList(t, ship, j.until); legDrop(t, ship, j.until);
        const e = marketAt(j.to.star, j.to.planet, t);
        const S = t.station && t.station.star === j.to.star && t.station.planet === j.to.planet ? stationPurse(t) : null;
        if (e) { const surf = surfaceOf(e.star, e.planet); if (surf) atColony(tbl, t, e, surf, j.until); }
        else if (S) {                                              // своя станция: выгрузить всё сырьё и купленное под неё
          let put = 0; const putK = {};
          // Выгружать то, что станции нужно или кто-то берёт; прочее остаётся в трюме и уйдёт за борт (склад не забивать:
          // в игре станции стояли полные осмирида и родия, и стройка вставала — 2026-12-13).
          exDeliver(t, ship, t.id, j.until);   // взятое по заказам колоний — лотами на бирже
          // БУРЫ ТОРГОВОГО КОРАБЛЯ — НА СТАНЦИЮ (сам не копает): в запас добывающим и в задания биржи; под спрос колоний stationSupply даст снова
          if (tradeShip(t, ship) && (ship.cargo || {}).equip1 >= 1 && !(t.plan && t.plan.key === 'equip1')) { const xk = ship.id + ':equip1', n = Math.floor(Math.min(ship.cargo.equip1, Colony.roomLeft(S) / Math.max(1e-9, Colony.volOf('equip1'))));
            if (n >= 1) { ship.cargo.equip1 -= n; if (!(ship.cargo.equip1 > 0)) delete ship.cargo.equip1; Colony.add(S.comp = S.comp || {}, 'equip1', n); }
            if (ship.cargo.equip1 >= 1) (t.extra = t.extra || {})[xk] = ship.cargo.equip1; else if (t.extra) delete t.extra[xk]; }
          { const kd = stationKeep(t).equip1; exOwnGive(t, S.comp = S.comp || {}, k => k === 'equip1' ? (S.comp.equip1 || 0) - kd : 0, reachStars(tbl, t)); }
          const lackR = stationLackRaw(t);
          { const nd = lackR, kr = holdRaw(t);   // задания биржи — из трюма сверх нужд станции
            exOwnGive(t, ship.cargo || {}, k => (k === 'food' || k === 'equip1') ? 0 : ((t.plan && t.plan.key === k) ? 0 : (ship.cargo[k] || 0) - (nd[k] || 0) - (kr[k] || 0) - (kitComp(S)[k] || 0) - consigned(t, ship, k)), reachStars(tbl, t)); }
          const want0 = lackR, bid0 = bestBid(t, null, j.until), keepR = holdRaw(t);   // «кто-то берёт» — по свежей цене, как и забор ниже
          for (const k of Object.keys(ship.cargo || {})) {
            if (k === 'food' || k === 'equip1') continue;
            const hc = HOLD_MATS.some(m => k === m + '1') && (S.pendingKit || []).some(x => x.kind === 'hold');   // компоненты трюма — станции
            if (!hc && !(want0[k] > 0) && Object.keys(t.mem).length) continue;
            let q = Math.max(0, (ship.cargo[k] || 0) - (keepR[k] || 0));   // сырьё на заказ трюма остаётся в трюме корабля
            // ВЫГРУЖАЕМ НЕДОСТАЮЩЕЕ, А НЕ ВЕСЬ ТРЮМ (2026-12-14, круг «станция ↔ корабль»: станции нужна была единица криолёда на
            // содержание — корабль выгружал 17 тыс., станция тут же отдавала их обратно как излишек, 3 570 посадок у торговца #0):
            // есть свежий покупатель — станции только до её нужды, остальное везём продавать; покупателя нет — станция хранит всё.
            // Товар, станции не нужный, со свежим покупателем — не выгружаем (прежде выгружали и забирали назад).
            if (!hc && bid0[k] > 0) q = Math.min(q, want0[k] || 0);
            if (q > 0) { const g = Ship.unloadOne(ship, S, k, q).got || 0; put += g; stIn(S, k, g); if (g > 0) { putK[k] = 1; const PB = (t.stats = t.stats || {}).putBy = t.stats.putBy || {}; PB[k] = (PB[k] || 0) + Math.round(g); } }
          }
          if (t.stRaw) for (const xk of Object.keys(t.stRaw)) if (xk.startsWith(ship.id + ':')) delete t.stRaw[xk];   // сырьё фермы доставлено
          // МЕСТО В ТРЮМЕ ПОД НУЖДЫ СТАНЦИИ (2026-12-24, #6: 18 780 конструктивов в трюме, воду станции баржа возила по 34–129 штук): есть где купить
          // недостачу выживания — товар ложится на склад станции, обратно в трюм берётся только то, что влезает сверх этой покупки.
          const shop = survShop(tbl, t), hold = shop ? shop.vol : 0;
          if (hold > 0) for (const k of Object.keys(ship.cargo || {})) {
            const need = hold - Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship)); if (!(need > 0)) break;
            if (k === 'food' || k === 'equip1' || t.plan && t.plan.key === k) continue;
            const q = Math.min(ship.cargo[k] - (keepR[k] || 0) - consigned(t, ship, k), need / Math.max(1e-9, Colony.volOf(k)));
            if (q >= 1 && (Ship.unloadOne(ship, S, k, Math.ceil(q)).got || 0) > 0) putK[k] = 1;
          }
          stationTidy(t, S);
          // СНАБЖЕНИЕ КОРАБЛЯ СО СТАНЦИИ (ступень 1): пища до полного запаса, буры до TR.DRILLS — из своих запасов, даром;
          // сверх брони станции — пища и буры на продажу колониям.
          // сперва сдать лишнее и остаток рейса, потом взять паёк и товар: в обратном порядке товар выгружался, не покинув станции
          atStation(tbl, t, S, surfaceOf(S.star, S.planet), j.until);
          stationSupply(tbl, t, S, ship, t.near, bid0);
          t.stats = t.stats || {}; t.stats.toStation = (t.stats.toStation || 0) + put;
          // СО СКЛАДА СТАНЦИИ — ТО, ЧТО КТО-ТО БЕРЁТ: станция — запас товара торговца; известная цена покупки есть — везём продавать
          const R = reachStars(tbl, t), demand = bidDemand(t, j.until, false, R), bid = bestBid(t, null, j.until, false, R), free = () => Math.max(0, Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship)) - hold);   // забрать — только под свежую цену
          let took = 0;
          // ИЗЛИШЕК — на продажу (stationSurplus): с известной ценой покупки — первым; склад станции заполнен больше чем на
          // 80 % — и без неё (продать, разведав цены), иначе подвоз снабженца выбрасывается «склад полон»
          const sur = stationSurplus(S), tight = Colony.roomLeft(S) < 0.2 * Colony.capacity(S);
          for (const k of Object.keys(sur).sort((a, b) => (bid[b] || 0) - (bid[a] || 0) || (RESOURCE_VALUE[b] || 0) - (RESOURCE_VALUE[a] || 0))) {
            if (!(bid[k] > 0) && !tight) continue;
            if (putK[k]) continue;   // только что выгруженное назад не берём (круг «станция ↔ корабль», 2026-12-14)
            const dem = bid[k] > 0 ? Math.max(0, (demand[k] || 0) - ((ship.cargo || {})[k] || 0)) : Infinity;   // под цену — не больше спроса
            const n = Math.floor(Math.min(sur[k], dem, free() / Math.max(1e-9, Colony.volOf(k))));
            if (n > 0) { stIn(S, k, -n); S.stock[k] -= n; Colony.add(ship.cargo, k, n); took += n; t.stats.surplus = (t.stats.surplus || 0) + n; const TB = t.stats.tookBy = t.stats.tookBy || {}; TB[k] = (TB[k] || 0) + n + (tight && !(bid[k] > 0) ? 0 : 0); if (tight && !(bid[k] > 0)) t.stats.tookTight = (t.stats.tookTight || 0) + n; }
          }
          for (const k of Object.keys(S.comp || {})) {             // готовые компоненты производства — продавать (кроме припасов вахты)
            const kk = kitComp(S)[k] || 0;
            // буры — только через stationSupply (товар отмечен t.extra): взятые здесь торговец считал своими и не продавал — 70 тыс. в трюмах, а станция
            // делала новые и скупала под них реголит (прогон 0→20 2026-12-22: 619 тыс. за 7,7 млн)
            if (putK[k] || /^(food|energy)\d$|^equip1$/.test(k) || !(bid[k] > 0) || !(S.comp[k] - kk >= 1)) continue;
            const n = Math.floor(Math.min(S.comp[k] - kk, free() / Colony.volOf(k)));
            if (n > 0) { S.comp[k] -= n; Colony.add(ship.cargo, k, n); took += n; t.stats.made = (t.stats.made || 0) + n; }
          }
          if (took) t.sellNow = true;
          if (!(hold > 0)) shipExArb(tbl, t, ship, t.id, j.until);   // биржа: выкуп под спрос колоний; место под нужды станции им не занимаем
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
        { const go = hopBody(tbl, t, ship, surfaceOf, now); if (go) { ship.mine = null; return flyTo(tbl, t, go, now, 'копать на соседнем теле'); } }
        return;   // бросить добычу ради рейса или разведки решает диспетчер торговца (dispatch) раз в час
      }
      if (j.until > now) { Ship.advance(tbl, ship, null, now); return; }
      decide(tbl, t, surfaceOf, Math.max(j.until || 0, ship.at || now));
      if (t.job.kind === 'idle' && t.job.until > now) return;
    }
  }
  // ВСЕ КОРАБЛИ NPC ДЛЯ КАРТ (2026-12-13): флоты колоний (где они — Routes.where) и оба корабля каждого торговца (где — его
  // работа: летит — откуда, куда, доля пути по времени; иначе — звезда и тело). Только читает.
  // ДОЛЯ ПУТИ СЕЙЧАС (слово пользователя 2026-12-25: «другой корабль я вижу летящим рывками; клиент должен принимать пакеты, может, и
  // рывками, но построение других объектов должно быть плавным»): снимок shipsView карты берут раз в секунду, а положение в перелёте
  // считают каждый кадр по времени вылета и прилёта (t0/t1); нет времени — доля из снимка.
  const flyK = (a, now) => a && a.t1 > a.t0 ? Math.max(0, Math.min(1, (now - a.t0) / (a.t1 - a.t0))) : (a && a.k) || 0;
  function shipsView(now) {
    const out = [], gs = World.galaxy().stars;
    const pos = (ship, job) => {
      if (job && job.kind === 'fly' && job.from && job.t0 != null && job.until > now)
        // t0/t1 — время вылета и прилёта (мс): снимок берут раз в секунду, а долю пути карта пересчитывает каждый кадр (Npc.flyK)
        return { fly: true, from: job.from, to: { star: job.to.star, planet: job.to.planet }, k: Math.max(0, Math.min(1, (now - job.t0) / Math.max(1, job.until - job.t0))), t0: job.t0, t1: job.until };
      return { star: ship.star, planet: ship.planet, landed: !!ship.landed };
    };
    for (const e of World.npcList()) {
      const home = World.npcTitle(World.npcKey(e)), okey = World.npcKey(e);
      for (const sh of (e.col && e.col.fleet) || []) if (!sh.dead)
        out.push({ ship: sh, kind: 'npc', home: e.star, okey, owner: 'колония ' + home, at: typeof Routes !== 'undefined' && Routes.where ? Routes.where(sh, now) : pos(sh) });
      // спасатель колонии и угнанные ею корабли (colRescuer) живут вне col.fleet — без этого их не было на картах
      const c = e.col || {};
      if (c.rescuer && !c.rescuer.dead) out.push({ ship: c.rescuer, kind: 'npc', home: e.star, okey, owner: 'колония ' + home + ', спасатель', job: c.rjob, at: pos(c.rescuer, c.rjob) });
      for (const sh of c.prizes || []) if (!sh.dead) out.push({ ship: sh, kind: 'npc', home: e.star, okey, owner: 'колония ' + home + ', угнанный', at: pos(sh) });
    }
    // свои корабли игрока (кроме активного — его рисует экран отдельно): опознаны всегда
    if (typeof World.fleet === 'function') { const act = World.activeId(); for (const sh of World.fleet()) if (!sh.dead && sh.id !== act)
      out.push({ ship: sh, kind: 'own', owner: 'мой корабль', at: typeof Routes !== 'undefined' && Routes.where ? Routes.where(sh, now) : pos(sh) }); }
    if (typeof World.traderList === 'function') for (const t of World.traderList()) {
      const nm = 'торговец #' + (t.id - TRADER_ID);
      if (t.ship && !t.ship.dead) out.push({ ship: t.ship, kind: 'trader', home: t.colStar, owner: nm, job: t.job, at: pos(t.ship, t.job) });
      if (t.ship2 && !t.ship2.dead) out.push({ ship: t.ship2, kind: 'trader', home: t.colStar, owner: nm, job: t.job2, at: pos(t.ship2, t.job2) });
      for (const sh of (t.station && t.station.fleet) || []) if (!sh.dead)
        out.push({ ship: sh, kind: 'trader', home: t.colStar, owner: nm + ', снабжение станции', at: typeof Routes !== 'undefined' && Routes.where ? Routes.where(sh, now) : pos(sh) });
      if (t.rescue && !t.rescue.dead) out.push({ ship: t.rescue, kind: 'trader', home: t.colStar, owner: nm + ', спасатель', job: t.rjob, at: pos(t.rescue, t.rjob) });
      for (const sh of t.prizes || []) if (!sh.dead) out.push({ ship: sh, kind: 'trader', home: t.colStar, owner: nm + ', угнанный', at: pos(sh) });
    }
    for (const x of Free.views(now)) out.push({ ship: x.b.ship, kind: 'free', home: null, owner: x.name, job: x.b.job, at: x.b.ship.leg ? Routes.where(x.b.ship, now) : pos(x.b.ship, x.b.job) });   // вольные (автоботы); у нанятого — нога автозадачи
    for (const p of World.pirateList ? World.pirateList() : []) { const sh = Free.baseShip(p); if (sh && !sh.dead) out.push({ ship: sh, kind: 'free', base: true, home: null, owner: p.name, at: pos(sh) }); }   // пиратские станции — цель и стрелок в бою
    // SOS (слово пользователя 2026-12-13: «корабли с сигналом SOS видно на карте галактики»): сигнал открытый — его видят все,
    // и вне зоны обсерватории тоже (карта рисует его отдельно).
    for (const v of out) { v.sos = Ship.sosOf(v.ship); if (v.ship.towedBy) v.towed = true; }
    return out;
  }
  // ── ВЕРФЬ ДЛЯ ТОРГОВЦА (слово пользователя 2026-12-14: «торговцы не могут заказывать корабли — надо учить»; окупаемость
  // «30 суток») ── Раз в сутки: забрать готовое (col.shipsReady), иначе решить, нужен ли корабль, и заказать у колонии с
  // космодромом (Colony.shipOrder: компоненты колонии сверх брони + 20 % за работу) или на космодроме своей станции.
  //   спасатель (RESCUE_DESIGN) — когда свой корабль в SOS, а спасателя нет;
  //   торговый корабль — во свободный второй слот, если окупится доходом торговца за ORDER.PAYBACK суток.
  const ORDER = { PAYBACK: 30, DAY_MS: 86400000, MIN_AGE: 2 };
  const yards = t => World.npcList().map(e => ({ col: e.col || e, star: e.star, planet: e.planet }))
    .concat(t.station ? [{ col: stationPurse(t), star: t.station.star, planet: t.station.planet, own: true }] : []);
  // Новый корабль торговца (с верфи или у банка) и куда его: спасатель, флот станции, второй слот
  function orderShip(t, name, star, planet, now) {
    const sh = traderShip(now, 7000000 + (t.id - TRADER_ID) * 1000 + (t.orderN || 0) + 1, name, star, planet); sh.landed = true; sh.bought = now; return sh;
  }
  function shipToTrader(t, sh, role, name) {
    t.orderN = (t.orderN || 0) + 1;
    if (role === 'rescue') { sh.rescuer = true; sh.pax = RESCUE.PAX; delete sh.cargo.equip1; t.rescue = sh; t.rjob = null;
      // сразу на базе, как снабженец станции ниже (то же ДОПУЩЕНИЕ): верфь бывает за 10+ кпк, оттуда буксир ни до своих, ни домой не долетит
      const h = rescueHome(t); sh.star = h.star; sh.planet = h.planet; }
    else if (role === 'station' && t.station) {
      // снабженец станции — сразу во флот станции и дома, как stationFleet (ДОПУЩЕНИЕ: перегон с верфи не моделируем)
      const S = t.station; sh.star = S.star; sh.planet = S.planet; sh.landed = true; sh.route = null; sh.home = { star: S.star, planet: S.planet };
      (S.fleet = S.fleet || []).push(sh); Colony.note(S, 'Корабль снабжения станции с верфи: ' + name + ' #' + sh.id); }
    else if (!t.ship2 || t.ship2.dead) { t.ship2 = sh; t.job2 = null; t.plan2 = null; }
    else if (t.station) (t.station.fleet = t.station.fleet || []).push(sh);
    else { t.ship2 = sh; t.job2 = null; t.plan2 = null; }
    (t.stats = t.stats || {}).shipsGot = (t.stats.shipsGot || 0) + 1;
  }
  function orderStep(tbl, t, now) {
    const me = trOwner(t), n = t.id - TRADER_ID;
    // 1. забрать готовые
    for (const y of yards(t)) {
      const R = y.col.shipsReady || []; if (!R.some(x => x.owner === me)) continue;
      for (const x of R.filter(x => x.owner === me)) {
        shipToTrader(t, orderShip(t, x.name, y.star, y.planet, now), x.role, x.name);
      }
      y.col.shipsReady = R.filter(x => x.owner !== me);
      t.order = null;
    }
    if (t.order || now - (t.orderAt || -Infinity) < ORDER.DAY_MS) return;
    t.orderAt = now;
    const slots = slotsOf(t), age = (now - (t.born || now)) / ORDER.DAY_MS;
    const want = [];
    // ПЕРВЫЙ ЗАКАЗ — СПАСАТЕЛЬ (слово пользователя 2026-12-18: «колонии и станции пусть первый корабль делают с ремонтным модулем»): пока
    // его нет, других кораблей торговец и станция не заказывают — иначе те же компоненты верфи уходили бы им.
    if (rescueOn() && (!t.rescue || t.rescue.dead)) want.push({ name: RESCUE_DESIGN, role: 'rescue', why: slots.some(x => Ship.sosOf(x.ship)) ? 'свой корабль в SOS' : 'первый корабль — спасатель' });
    else {
    // Станция есть — второй корабль уходит в её флот (stationFleet), слот снова пуст: заказ «во второй слот» повторялся бы каждые сутки без конца
    // (проверка 2026-12-22). Поэтому торговцу со станцией корабли — только по плану флота станции ниже: там же и дело для корабля.
    if (!t.station && age >= ORDER.MIN_AGE && (!t.ship2 || t.ship2.dead)) {
      const ships = slots.length + ((t.station && t.station.fleet) || []).filter(x => !x.dead).length;
      const perDay = (t.crypto + (t.stats && t.stats.shipsPaid || 0) - TRADER_CRYPTO) / age / Math.max(1, ships);
      for (const nm of [TRADER_DESIGN2, TRADER_DESIGN].filter(x => typeof x === 'string')) want.push({ name: nm, role: 'trade', perDay, why: 'окупаемость' });
    }
    // КОРАБЛЬ СТАНЦИИ — ПО ПЛАНУ ФЛОТА КОЛОНИИ (слово пользователя 2026-12-14: «аналогию под станцию»): Colony.shipPick
    // на флоте станции (useFleet) — что собрал бы её космодром; своего космодрома нет — заказываем это на верфи колонии.
    // С реактором станции это «Шаттл Аккумуляторный» для маршрутов своей системы (battShuttleWanted), иначе Баржа Телепортная.
    if (t.station && !Colony.live(t.station).some(b => b.kind === 'port')) {
      const S = t.station; let pk = null;
      Colony.useFleet((S.fleet || []).filter(x => !x.dead), () => null);
      try { pk = Colony.shipPick(S); } catch (e) { pk = null; } finally { Colony.useFleet(null); }
      if (pk) want.push({ name: pk.name, role: 'station', why: 'флот станции: ' + pk.why });
    }
    }
    for (const w of want) {
      let best = null;
      for (const y of yards(t)) { const q = Colony.shipOrderQuote(y.col, w.name, w.role); if (!q.ok) continue;
        const price = y.own ? 0 : q.price;   // своя станция: деньги остаются у торговца, платит компонентами склада
        if (w.role === 'trade' && !(w.perDay > 0 && q.price / w.perDay <= ORDER.PAYBACK)) continue;
        if (t.crypto - price < keepOf(t)) continue;
        if (!best || price < best.price) best = { y, price, q }; }
      // ЛОТ ДЕШЕВЛЕ ВЕРФИ — ЛОТ (корабли лотами, «торгуют все»): не спасатель (у него своё место — t.rescue); деньги — сверх пайка keepOf
      if (w.role !== 'rescue') { const L = shipLotFor(w.name, Math.min(best ? best.price : Infinity, t.crypto - keepOf(t)), me);
        if (L) { const r = shipLotBuy(me, { get: () => t.crypto, set: v => { t.crypto = v; } }, L.id, now); if (r.ship) { (t.stats = t.stats || {}).lotShips = (t.stats.lotShips || 0) + 1; t.order = null; return; } } }
      if (!best) {
        // НИ ОДНА ВЕРФЬ НЕ МОЖЕТ — БАНК СТАНЦИИ (2026-12-22): сразу, дороже (сырьё × MAKE_K). Те же пределы: пайковые деньги keepOf и окупаемость.
        const S = t.station || nearStation(t.ship ? t.ship.star : t.colStar); if (!S) continue;
        const sh = orderShip(t, w.name, S.star, S.planet, now); if (w.role === 'rescue') sh.pax = RESCUE.PAX;
        const P = shipQuote(tbl, sh), price = P.price, wid = 'ship:' + me + ':' + w.name; if (w.role === 'trade' && !(w.perDay > 0 && price / w.perDay <= ORDER.PAYBACK) || t.crypto - price < keepOf(t)) continue;
        if (missing(P)) { bankWant(wid, P.miss); t.orderAt = now - ORDER.DAY_MS + 3600000; continue; }   // подвезут — спросит через час, а не через сутки
        bankWant(wid, null);
        if (!shipPay(sh, P, { get: () => t.crypto, set: v => { t.crypto = v; } }, w.role === 'station' ? 'station' : 'trader', w.why, now)) continue;
        shipToTrader(t, sh, w.role, w.name); (t.stats = t.stats || {}).bankShips = (t.stats.bankShips || 0) + 1; t.stats.bankShipsPaid = (t.stats.bankShipsPaid || 0) + price;
        return;
      }
      const r = Colony.shipOrder(best.y.col, w.name, me, w.role, v => { if (best.y.own) return true; if (t.crypto - v < keepOf(t)) return false; t.crypto -= v; return true; });
      if (!r.ok) continue;
      t.stats = t.stats || {}; t.stats.shipsPaid = (t.stats.shipsPaid || 0) + best.price; t.stats.orders = (t.stats.orders || 0) + 1;
      t.order = { star: best.y.star, planet: best.y.planet, name: w.name, at: now, price: best.price };
      Colony.note(best.y.col, 'Заказ торговца #' + n + ': ' + w.name + ' (' + w.why + ')');
      return;
    }
  }
  // ── СПАСАТЕЛЬ КОЛОНИИ (2026-12-14) ── тот же rescueStep, что у торговца: колония подставлена «торговцем» (owner 'npc:<звезда>'),
  // спасатель — col.rescuer, добыча — col.prizes, на базе уходит во флот колонии. Поля держит сама колония (сохраняются с ней).
  function colRescuer(e) {
    const col = e.col || e;
    return { id: TRADER_ID - 1, owner: World.npcKey({ star: e.star, col }), colStar: e.star, colony: col, fleetArr: e.fleet || col.fleet || (col.fleet = []), crypto: col.crypto || 0,
      get rescue() { return col.rescuer; }, set rescue(v) { col.rescuer = v; },
      get rjob() { return col.rjob || null; }, set rjob(v) { col.rjob = v; },
      get prizes() { return col.prizes || (col.prizes = []); }, set prizes(v) { col.prizes = v; },
      get prizeN() { return col.prizeN || 0; }, set prizeN(v) { col.prizeN = v; },
      get stats() { return col.rescueStats || (col.rescueStats = {}); }, set stats(v) { col.rescueStats = v; },
      get rescueNo() { return col.rescueNo || (col.rescueNo = {}); }, set rescueNo(v) { col.rescueNo = v; },
      mem: {}, ship: null, job: null };
  }
  // Колония видит сигнал SOS чужого корабля не дальше SOS_KPC (ДОПУЩЕНИЕ: дальность скачка спасателя 1 ур. без пересадок).
  const SOS_KPC = 1;
  function sosProbe(col) {
    const me = col.owner || 'npc:' + col.star;
    try { return sosList().some(x => x.owner !== me && starKpc(col.star, x.ship.star) <= SOS_KPC); } catch (e) { return false; }
  }
  // ── ВЫКУП (2026-12-14) ── Прежний хозяин угнанного корабля платит держателю pct цены корабля (компоненты по compValue) и
  // получает его обратно: свой прежний корабль оживает на месте, где стоит угнанный. Торговец платит сверх keepOf(t), колония —
  // если после выкупа у неё останется вдвое больше цены.
  // ПИЩА НА ДОРОГУ ДОМОЙ — ВМЕСТЕ С КОРАБЛЁМ (2026-12-19; прогон 20→40: баржу торговца #9 угнали и выкупили 5 раз на 1,6 млн — её
  // возвращали без пищи, за несколько часов она снова вставала в SOS у того же держателя). Держатель догружает паёк до «сутки +
  // дорога домой» из свободного сверх своей брони, хозяин платит за него ценой пищи. Нечем накормить (колония заказывает паёк своей
  // ферме) или корабль не на базе держателя — возврата пока нет: корабль остаётся у держателя.
  const ransomNeed = (tbl, p, home) => Math.max(0, Math.ceil(dayFood(p) + (home !== p.star ? Ship.jumpFood(p, starKpc(p.star, home)) : 0)
    - Ship.lifeLeft(tbl, p, Ship.stats(tbl, p)) - Ship.cargoRations(p)));
  function ransomStep(tbl, now) {
    const holders = [];
    for (const t of World.traderList()) holders.push({ list: () => t.prizes || [], drop: p => { t.prizes = (t.prizes || []).filter(x => x !== p); }, pay: v => { t.crypto += v; }, who: t, base: rescueHome(t),
      // пища станции — сверх запаса вахты, как у спасателя (rescueSupply)
      S: t.station ? stationPurse(t) : null, spare: S => Math.floor(((S.comp || {}).food1 || 0) - (S.pop || 0) * COL.FOOD_PER_POP * COL.DAY_TICKS * PRODK.DAYS) });
    for (const e of World.npcList()) { const c = e.col || e;
      const F = e.fleet || c.fleet || [];
      holders.push({ list: () => F.concat(c.prizes || []), drop: p => { const i = F.indexOf(p); if (i >= 0) F.splice(i, 1); c.prizes = (c.prizes || []).filter(x => x !== p); }, pay: v => { c.crypto = (c.crypto || 0) + v; }, col: c, base: { star: c.star, planet: c.planet }, S: c, spare: S => Math.floor(Colony.compFree(S, 'food1', { orders: false })) }); }
    for (const H of holders) for (const p of H.list().slice()) {
      const P = p.prize; if (!P || p.dead || p.towedBy || !P.from || P.paid) continue;
      const d = findDesign(p.design); if (!d) continue;
      if (p.star !== H.base.star || (p.planet != null ? p.planet : 0) !== H.base.planet) continue;   // ещё в пути или в рейсе держателя
      let back = null, pay = null;
      const T = /^trader:/.test(P.from) ? World.traderList().find(x => trOwner(x) === P.from) : null;
      const home = T ? (T.station ? T.station.star : p.star) : +P.from.split(':')[1];
      const food = ransomNeed(tbl, p, home), room = foodLoad(p, Infinity) - Ship.cargoRations(p);
      if (food > room) continue;
      if (food > 0 && (!H.S || food > H.spare(H.S))) {
        // ферма колонии держит пищу ровно на бронь — паёк заказываем ей тем же заказом на развитие (devWant), сверх брони
        if (H.col) { const D = H.col.devWant, old = D && H.col.t - (D.t || 0) <= 2 * COL.DAY_TICKS ? D : {}; H.col.devWant = Object.assign({}, old, { food1: Math.max(old.food1 || 0, food), t: H.col.t }); }
        else if (H.S) H.S.ransomWant = { t: H.S.t || 0, food };   // станция — тем же заказом своей ферме (stationFarm)
        continue;
      }
      const price = Math.ceil(valueOfComps(shipCost(null, d)) * (P.pct || RANSOM.CREW) + food * valueOfComp('food', 1));
      if (T) {
        back = [T.ship, T.ship2, T.rescue].concat((T.station && T.station.fleet) || []).find(x => x && x.id === P.was && x.dead && x.stolen);
        pay = T.crypto - price >= keepOf(T) ? v => { T.crypto -= v; } : null;
      } else if (/^npc:/.test(P.from)) {
        const e = World.npcOf(P.from), c = e && (e.col || e);
        back = c && (e.fleet || c.fleet || []).find(x => x.id === P.was && x.dead && x.stolen);
        pay = c && (c.crypto || 0) >= 2 * price ? v => { c.crypto -= v; } : null;
      }
      if (!back || !pay) continue;
      pay(price); H.pay(price); H.drop(p);
      if (food > 0) { H.S.comp.food1 -= food; Colony.add(p.cargo = p.cargo || {}, 'food', food); }
      Object.assign(back, { star: p.star, planet: p.planet, landed: true, at: Math.max(back.at || 0, now), cargo: p.cargo || {}, food: p.food, pax: p.pax || 0,
        tank: p.tank, charge: p.charge, tpE: p.tpE, dead: false, deadWhy: null, stolen: null, sos: null, route: null, mine: null, ransomed: now });
      Ship.holdToLife(tbl, back, back); Ship.sosMark && Ship.sosMark(back, now);
      const st = s => { s.stats = s.stats || {}; return s.stats; };
      if (T) { st(T).ransomPaid = (st(T).ransomPaid || 0) + price; st(T).ransomN = (st(T).ransomN || 0) + 1; }
      if (H.who) { st(H.who).ransomGot = (st(H.who).ransomGot || 0) + price; st(H.who).ransomGotN = (st(H.who).ransomGotN || 0) + 1; }
      if (H.col) { H.col.ransomGot = (H.col.ransomGot || 0) + price; H.col.ransomGotN = (H.col.ransomGotN || 0) + 1; Colony.note(H.col, 'Выкуп: ' + (p.design || '') + ' за ' + price); }
    }
  }
  // СУНДУКИ ПОДБИРАЮТ И NPC (слово пользователя 2026-12-26: «NPC подбирают сундуки, если пролетают, и они в их радаре, и полёт к ним рентабелен»):
  // корабль NPC в той же системе, живой, не на тросе, со свободным трюмом; «в радаре» — сундук у того же тела или разница расстояний от звезды
  // (сундука и тела корабля) не больше дальности его радара; «рентабелен» — ценность груза (сырьё — RESOURCE_VALUE, компоненты — compValue)
  // не меньше LOOT_MIN крипты (допущение: окупает подлёт). Берёт, сколько влезет (Ship.pickUp); остаток висит.
  const LOOT_MIN = 500;
  const lootValue = g => { let v = 0; for (const k in g) v += g[k] * (RESOURCE_VALUE[k] != null ? RESOURCE_VALUE[k] : /\d$/.test(k) ? valueOfComp(k.slice(0, -1), +k.slice(-1)) : 0); return v; };
  function lootStep(tbl, now) {
    if (typeof World.lootList !== 'function') return;
    const L = World.lootList(null, now); if (!L.length) return;
    for (const x of allShips()) {
      if (Colony.isHuman(x.owner)) continue;
      const s = x.ship; if (s.towedBy || s.tow || Ship.sosOf(s)) continue;
      for (const c of L.filter(c => c.star === s.star && c.goods && Object.keys(c.goods).length)) {
        if (lootValue(c.goods) < LOOT_MIN) continue;
        if (c.planet !== s.planet) {
          const gs = World.galaxy().stars[s.star], sys = gs ? systemOf(gs) : null, b = sys && s.planet != null ? sysBody(sys, s.planet) : null;
          const rc = c.x != null ? Math.hypot(c.x, c.y) : (sys && c.planet != null && sysBody(sys, c.planet) ? sysBody(sys, c.planet).a || 0 : 0);
          const radar = radarRange(Math.max(1, ...G_radarTiers(s)));
          if (!b || Math.abs((b.a || 0) - rc) > radar) continue;
        }
        const got = Ship.pickUp(s, c.goods), n = Object.values(got).reduce((a, v) => a + v, 0); if (!(n > 0)) continue;
        World.lootTake(c.id, got);
        if (x.from) { x.from.stats = x.from.stats || {}; x.from.stats.lootN = (x.from.stats.lootN || 0) + 1; }
      }
    }
  }
  const G_radarTiers = s => { const d = shipDesign(s); return designPlaced(d).filter(p => p.key === 'radar').map(p => p.tier); };
  function traderBeat(tbl, surfaceOf, now, deadline) {
    if (typeof Routes === 'undefined' || typeof World.traderList !== 'function') return;
    try { lootStep(tbl, now); } catch (err) { /* сундуки — не главное: ошибка не должна останавливать торговцев */ }
    for (const t of World.traderList()) {
      if (deadline && Date.now() > deadline) break;
      try { traderStep(tbl, t, surfaceOf, now); } catch (err) { t.err = String(err && err.stack || err).slice(0, 300); t.job = { kind: 'idle', until: now + TR.IDLE_MS }; }
      try { orderStep(tbl, t, now); } catch (err) { t.err = 'верфь: ' + String(err && err.stack || err).slice(0, 300); }
    }
    Core.provide('sos', sosProbe);   // услуги ядра для colony.js / routes.js (План «Ядро игры», шаг 3)
    Core.provide('dock', dockProbe);
    exTaskStep(now, surfaceOf, tbl);
    Core.provide('market', (col, k) => exAsk(k, col.owner || 'npc:' + col.star));   // сверка «производить или покупать»
    Core.provide('lots', (col, k) => { const me = col.owner || 'npc:' + col.star; return exLots().reduce((a, L) => a + (L.owner === me && L.key === k ? L.qty : 0), 0); });
    Core.provide('want', wantedNow);
    Core.provide('pax', col => crewCalls(null).filter(x => x.col !== col).reduce((a, x) => a + x.n, 0));
    Core.provide('charge', chargeOffer);
    for (const e of World.npcList()) { const c = e.col || e; if (!c.rescuer || c.rescuer.dead) continue;
      try { rescueStep(tbl, colRescuer(e), surfaceOf, now); } catch (err) { c.rescueErr = String(err && err.stack || err).slice(0, 300); } }
    try { ransomStep(tbl, now); } catch (err) { /* выкуп — не ломать такт */ }
  }

  // Шаг жизни: догнать все колонии до «сейчас», похоронить погибшие, доселить мир до двенадцати.
  //   budgetMs — сколько пульс может потратить (в браузере ~60 мс из пяти секунд; без него — до конца).
  // ТАКТ В ТАКТ (2026-12-29, как общий мир прогона): мир отстал — идёт шагами по такту, на каждом все колонии, потом торговцы. Прежде колония за колонией
  // догоняла «сейчас», а торговцы сразу действовали в «сейчас» и торговали с колониями из прошлого.
  function beat(tbl, surfaceOf, now, budgetMs) {
    if (typeof Colony === 'undefined' || typeof World.npcList !== 'function') return null;
    const deadline = budgetMs ? Date.now() + budgetMs : 0, end = Colony.tickAt(now), L0 = World.npcList();
    let T = Math.min(end, (L0.length ? Math.min(...L0.map(e => e.col.t)) : end) + 1), res = null;
    for (;;) {
      res = beatAt(tbl, surfaceOf, T >= end ? now : T * COL.TICK_MS, deadline);
      if (T >= end || deadline && Date.now() > deadline) break;
      T++;
    }
    return res;
  }
  function beatAt(tbl, surfaceOf, now, deadline) {
    let died = 0;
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
    if (typeof Law !== 'undefined') Law.beat(tbl, surfaceOf, now);   // закон: патрули, погоня, арест, задания (js/law.js)
    Free.beat(tbl, surfaceOf, now);
    poiStep();   // ограбленные мёртвые станции — на новое место
    for (const e of World.npcList()) { try { raidStep(tbl, e, surfaceOf, now); } catch (err) { if (e.col) e.col.raidWhy = String(err && err.message || err).slice(0, 160); } }   // штурм мёртвых станций колониями   // вольные корабли (автоботы)
    if (died || born) World.save();
    return { died, born, alive: World.npcList().length };
  }

  // МИР ДЛЯ СТАНЦИЙ В ИГРЕ (2026-12-29): Colony.setWorld прежде ставил только прогон — порталы, ускорители, хабы, заказ станций колоний, дочерние колонии и
  // экспедиции в игре не работали (allCols() пуст, galaxyOf() — null). Колонии: игрока, NPC и их вахты, станции торговцев и их вахты; список — раз в секунду
  // (в ускоренном прогоне игры — раз в такт: часы игровые). Прогон tools/colony.js ставит свой мир поверх.
  if (typeof World !== 'undefined' && typeof World.npcList === 'function' && Colony.setWorld) {
    let GW = { at: -Infinity, list: [], map: {} };
    const gw = () => { const t = Date.now(); if (t >= GW.at && t - GW.at < 1000) return GW; const list = [], map = {};
      const put = (s, p, c) => { if (!c || map[s + ':' + p]) return; map[s + ':' + p] = c; list.push(c); };
      const subs = c => { for (const k in (c && c.npcSubs) || {}) { const [s, p] = k.split(':').map(Number); put(s, p, c.npcSubs[k]); } };
      for (const e of World.colonyList ? World.colonyList() : []) put(e.star, e.planet, e.col);
      for (const e of World.npcList()) { put(e.star, e.planet, e.col); subs(e.col); }
      for (const tr of World.traderList ? World.traderList() : []) if (tr.station) { put(tr.station.star, tr.station.planet, tr.station); subs(tr.station); }
      for (const p of World.pirateList ? World.pirateList() : []) if (!(p.ship && p.ship.dead)) put(p.star, p.planet, Free.baseCol(p));   // пиратские станции — ускоритель, производства
      return (GW = { at: t, list, map }); };
    Colony.setWorld({ galaxy: () => World.galaxy(), colonies: () => gw().list, colonyAt: (s, p) => gw().map[s + ':' + p] || null });
  }
  Core.provide('bank', { mean: exMean, exTasks, exGive, exIdle: k => { const T = exch().tasks && exch().tasks[k]; return T ? Math.max(0, (nowEx() - (T.at || T.t0 || nowEx())) / 3600000) : 0; }, way: wayOf, stationWants, stationAsks: S => World.traderList().some(x => x.station === S), stageKeys, stageGive, slotOk, slotTake, makeUnit, makeQty, makeBuy });   // сразу: экраны читают цены до первого пульса
  // СДЕЛКИ БИРЖИ С ТРЮМОМ КОРАБЛЯ — ОДНОЙ КОМАНДОЙ (План «Ядро игры», шаг 4; прежде экран js/exchange-ui.js дописывал трюм сам после ответа биржи):
  // ck — ключ товара в трюме, lk — на бирже (пища трюма 'food' — лот 'food1'). Ответ — как у exList / exTake / exBuy.
  // price — своя цена лота за штуку (слово пользователя 2026-12-31: «при выставлении лота игроком нельзя задать свою цену»); нет — по lotPrice
  function exShipSell(ship, owner, tid, ck, lk, n, own, now, price) {
    n = Math.min(n, (ship.cargo || {})[ck] || 0); if (!(n >= 1)) return null;
    const L = exList(owner, tid, lk, n, own, now, +price > 0 ? { price: +price } : null); if (!L) return null;
    ship.cargo[ck] -= n; if (ship.cargo[ck] <= 1e-9) delete ship.cargo[ck];
    const P = (ship.paid || {})[ck]; if (P) { P.n -= n; if (!(P.n > 0)) delete ship.paid[ck]; }
    return L;
  }
  function exShipBack(ship, owner, purse, tid, k, hk, n) {
    const got = n >= 1 ? exTake(owner, purse, tid, k, n) : 0;
    if (got) Colony.add(ship.cargo = ship.cargo || {}, hk, got);
    return got;
  }
  function exShipBuy(ship, owner, purse, tid, k, hk, n) {
    const r = exBuy(owner, purse, tid, k, n); if (!(r && r.qty >= 1)) return r;
    const C = ship.cargo = ship.cargo || {}, P = ship.paid = ship.paid || {}, o = P[hk] || { n: 0, v: 0 };
    Colony.add(C, hk, r.qty); P[hk] = { n: o.n + r.qty, v: (o.n * o.v + r.sum) / (o.n + r.qty) };
    return r;
  }

  // ===== ВОЛЬНЫЕ КОРАБЛИ (АВТОБОТЫ), ЭТАП 1 (слова пользователя 2026-12-31, План «Вольные корабли») =====
  // «Вольные корабли без принадлежности фракции, штук 24, управляются роботами — для их содержания не требуется ЖО; чтоб жить, им нужно в сутки в 5 раз больше
  // крипты, чем обычно; их главная задача — качать корабль»; «летают по планетам, добывают ресурсы на продажу, заказывают буры на производствах и снова добывают»;
  // «работают только быстрой добычей — нет смысла торчать на планетах до полного трюма… есть смысл летать в далёкие системы за ресурсами»; «если такой корабль умер,
  // он возродится у случайной другой системы, где есть колония»; «стартовый баланс 5 000». Ответ пользователя: содержание — ×5 корабля колонии (250 за такт).
  // Робот — экипажа нет (ship.robot: Ship.crew = 0 — ни пищи на скачки, ни SOS). Ход — раз в такт мира NPC (Npc.beat): прилёт → съём всеми шахтёрами с
  // лучших гексов → следующее тело (выгода ÷ дорога, своя система и ближние звёзды) или продажа колонии NPC с лучшей ценой и покупка буров; буров не купить —
  // заказ производству колонии из своего сырья (готовое — в трюм, пока корабль у колонии). Пиратство, патрули, найм, смена корабля — следующие этапы Плана.
  const Free = (() => {
    const N = 24, ID0 = 5000000, START = 5000, UPKEEP = 250, RESPAWN_MS = 10 * 60 * 1000, DRILLS = 40, LOW = 12, FULL = 0.9, NEAR_STARS = 4, NEAR_KPC = 2.5, EXTRA_CRYPTO = 500000;
    const L = () => World.freeList();
    const purse = b => ({ owner: 'free:' + b.id, get: () => b.crypto, set: v => { b.crypto = v; } });
    const name = b => 'вольный #' + b.id;
    function spawn(b, now) {
      const C0 = World.npcList().filter(e => e.col && !e.col.childNo && (b.tie != null ? e.star === b.tie : !(b.ship && b.ship.star === e.star))), C = C0; if (!C.length) return false;
      const e = C[Math.floor(Math.random() * C.length)];
      return birth(b, now, e);
    }
    const newId = () => L().reduce((a, x) => Math.max(a, x.id), 0) + 1;
    // НОВОЕ РОЖДЕНИЕ — НЕ С НУЛЯ (слово пользователя 2027-01-02: «при смерти он начинает не заново, со сборки, которая между стартовой и его последней,
    // на которой он умер, по деньгам»): ступень лестницы (FREE_LADDER), самая дорогая не дороже середины цены стартовой и последней (b.last — при гибели)
    const ladderPrice = nm => Law.shipPrice(nm);
    function rebirthDesign(b) {
      if (!b.last || typeof Law === 'undefined' || FREE_LADDER.indexOf(b.last) <= 0) return FREE_DESIGN;
      const mid = (ladderPrice(FREE_DESIGN) + ladderPrice(b.last)) / 2;
      return FREE_LADDER.slice(0, FREE_LADDER.indexOf(b.last) + 1).filter(nm => ladderPrice(nm) <= mid).pop() || FREE_DESIGN;
    }
    function birth(b, now, e) {
      b.gen = (b.gen || 0) + 1; b.crypto = START; b.job = { kind: 'idle', until: now }; b.born = now; b.deadAt = null; b.tick = Colony.tickAt(now); b.mem = {}; b.earned = 0;
      for (const k of ['hire', 'arrest', 'hide', 'hold', 'quest', 'tried', 'paidBy', 'order', 'noDrill', 'baseDue', 'fixNo', 'mined', 'fresh', 'hunt', 'huntAt', 'sellTo', 'tryOther', 'lastMarket', 'lastRate', 'lastSaleAt', 'know', 'carry', 'carryNo', 'carryMissN', 'carryOff']) delete b[k];
      b.ship = { id: ID0 + b.id * 1000 + b.gen, design: rebirthDesign(b), star: e.star, planet: e.planet, landed: true, robot: true, owner: 'free:' + b.id,
        cargo: Object.assign({ equip1: DRILLS }, drillRaw(DRILLS)), food: null, pax: 0, at: now, fuel: 1, mine: null, seen: {} };   // буры и сырьё ещё на столько же
      return true;
    }
    const surfOf = (surfaceOf, star, pl) => { try { return surfaceOf(star, pl); } catch (_) { return null; } };
    const val = k => RESOURCE_VALUE[k] || 0;
    // лучшие гексы тела: незастроенные, по ценности сырья (под долю бура — на месте съёма)
    // glut — сырьё, которого у автобота уже лежит непроданный лот: ещё столько же не продать, ценится в GLUT_K раз (ДОПУЩЕНИЕ; не ноль — чтобы было куда лететь, когда не берут ничего)
    const GLUT_K = 0.1, glutOf = b => new Set(exLots().filter(L => L.owner === b.ship.owner && L.qty >= 1).map(L => L.key));
    const hexVal = (h, G) => { let v = 0; for (const k in h.res || {}) v += (h.res[k] || 0) * val(k) * (G && G.has(k) ? GLUT_K : 1); return v; };
    const bodyMemo = new Map();
    // n — сколько автоботов уже там или летит туда: снятый гекс закрыт для всех до конца такта, следующему достаются следующие четыре
    function bodyWorth(surfaceOf, star, pl, n, G, sig) {
      const key = star + ':' + pl + ':' + sig; let w = bodyMemo.get(key); if (w != null) return w[n] || 0;
      const S = surfOf(surfaceOf, star, pl); if (!S || !S.hexes) { bodyMemo.set(key, []); return 0; }
      const V = S.hexes.map(h => h.field ? 0 : hexVal(h, G)).sort((a, b) => b - a); w = [0, 1, 2, 3, 4, 5].map(i => V.slice(4 * i, 4 * i + 4).reduce((a, v) => a + v, 0)); bodyMemo.set(key, w); return w[n] || 0;
    }
    const stars = () => World.galaxy().stars, realStars = () => World.galaxy().real || stars();   // real — без точек интереса
    const nearMemo = { S: null, m: new Map() };   // звёзды неподвижны — соседство считается раз
    function nearStars(star) {
      const S = stars(), a = S[star]; if (!a) return [star];
      if (nearMemo.S !== S) { nearMemo.S = S; nearMemo.m.clear(); }
      let L = nearMemo.m.get(star); if (!L) nearMemo.m.set(star, L = nearCalc(S, a, star)); return L.slice();
    }
    function nearCalc(S, a, star) {
      return [star].concat(realStars().filter(s => s !== a && Math.hypot(s.x - a.x, s.y - a.y) <= NEAR_KPC).sort((x, y) => Math.hypot(x.x - a.x, x.y - a.y) - Math.hypot(y.x - a.x, y.y - a.y)).slice(0, NEAR_STARS).map(s => s.id));
    }
    // следующее тело для добычи: выгода (4 лучших гекса) ÷ (дорога + такт); чужие планеты (Colony.mineForeign) — нет
    function nextBody(tbl, b, surfaceOf, now) {
      const sh = b.ship, st = Ship.stats(tbl, sh), fs = Ship.loaded(st, Ship.cargoK(tbl, sh, st)), from = bodyOf(sh.star, sh.planet != null ? sh.planet : 0);
      // РАЗЛЁТ ПО СИСТЕМАМ (слово пользователя 2027-01-01: «автоботы разлетаются в разные системы, а не только в одной торчат»): после сбыта (b.fresh) — в другую систему, не ту,
      // где копал в прошлый выход (b.mined); выбора нет — куда есть. Задание банка важнее.
      const busy = new Map(); for (const x of L()) { if (x === b || x.deadAt || !x.ship) continue; const q = x.job && x.job.kind === 'fly' ? x.job.to : x.ship, k = q.star + ':' + q.planet; busy.set(k, (busy.get(k) || 0) + 1); }
      const G = glutOf(b), sig = [...G].filter(k => RESOURCE_VALUE[k] != null).sort().join(); let best = null, other = null; const away = b.fresh && !b.quest ? b.mined : null;
      for (const sid of nearStars(sh.star)) { const sys = sysOf(sid); if (!sys) continue;
        for (const p of sys.bodies || sys.planets) { if (!(PLANET_TYPES[p.type] || {}).landable || p.station) continue;
          if (sid === sh.star && p.index === sh.planet) continue;
          if (Colony.mineForeign(sh.owner, sid, p.index)) continue;
          const w = bodyWorth(surfaceOf, sid, p.index, busy.get(sid + ':' + p.index) || 0, G, sig) + questBody(b, surfaceOf, sid, p.index); if (!(w > 0)) continue;
          const sec = from ? Routes.legSec(fs, sh.star, from, sid, p) : Infinity; if (!isFinite(sec)) continue;
          const sc = w / (sec + COL.TICK_MS / 1000); if (!best || sc > best.sc) best = { star: sid, planet: p.index, sc }; if (sid !== away && (!other || sc > other.sc)) other = { star: sid, planet: p.index, sc }; } }
      if (other) best = other; if (best) { b.mined = best.star; b.fresh = false; }
      return best;
    }
    // рынок: колония NPC, которая больше всех заплатит за трюм (в своей системе и ближних), и есть ли там буры
    // РЫНОК: колонии NPC и торговые станции (там банк делает буры из сырья биржи — makeBuy). Буров нет — рынок с бурами в приоритете и поиск по всей галактике
    // (тупик прогона 2026-12-31: 23 вольных из 24 стояли у колоний «ждёт буры» — колонии буры почти не продают). Где буров не дождались — b.noDrill (час).
    function markets(surfaceOf) {
      const out = [];
      for (const e of World.npcList()) if (e.col) out.push({ col: e.col, star: e.star, planet: e.planet, st: false });
      for (const t of World.traderList()) if (t.station) out.push({ col: t.station, star: t.station.star, planet: t.station.planet, st: true });
      return out;
    }
    const qMemo = { t: null, m: new Map() };
    const quoteAt = (m, S, now) => { let Q = qMemo.t === now ? qMemo.m.get(m.col) : null; if (!Q) { try { Q = Colony.tradeQuote(m.col, S) || []; } catch (_) { Q = []; } if (qMemo.t !== now) { qMemo.t = now; qMemo.m = new Map(); } qMemo.m.set(m.col, Q); } return Q; };
    // ЗНАНИЕ АВТОБОТА — ТОЛЬКО УВИДЕННОЕ (слово пользователя 2027-01-02: «они летают между системами, станциями, планетами, смотря задания и цены»):
    // стоит у рынка (колония или станция) — запоминает его цены покупки (b.know); решает по памяти, а она стареет. Задания банка видит общим списком —
    // как игрок на карте галактики (и так же может прилететь, когда задание уже сделал другой).
    function observe(b, surfaceOf, now) {
      const sh = b.ship; if (!sh.landed) return;
      const m = markets(surfaceOf).find(x => x.star === sh.star && x.planet === sh.planet); if (!m) return;
      const S = surfOf(surfaceOf, m.star, m.planet); if (!S) return;
      const bids = {}; for (const q of quoteAt(m, S, now)) if (q.buyQty >= 1 && q.bid > 0) bids[q.colKey === 'food1' ? 'food' : q.key] = [q.bid, q.buyQty];
      (b.know = b.know || {})[m.star + ':' + m.planet] = { t: now, bids };
    }
    // РЫНОК СБЫТА — ПО СВОЕЙ ПРИБЫЛИ В ЧАС («если прибыль часа выше, чем прошлого, остаётся там; если меньше — следующий раз пробует другой объект»):
    // после продажи — выручка ÷ часы от прошлой продажи (sold); упала против прошлой — в следующий раз другой рынок (b.tryOther): сперва ещё не
    // виденный ближний, иначе лучший по памяти цен. Выбранный рынок держится до продажи (b.sellTo). Рынок буров — как прежде (наличие буров).
    function sold(b, key, g, now) {
      const h = Math.max(0.05, (now - (b.lastSaleAt || b.born || now)) / 3600000), r = g / h;
      if (b.lastMarket != null && b.lastRate != null && r < b.lastRate) b.tryOther = key;
      b.lastRate = r; b.lastSaleAt = now; b.lastMarket = key; delete b.sellTo; stat('saleHour', Math.round(r));
    }
    function market(tbl, b, surfaceOf, needDrills, now) {
      if (!needDrills) return marketKnown(b, surfaceOf);
      const sh = b.ship, C = sh.cargo || {}, near = new Set(nearStars(sh.star)), S0 = stars(), a = S0[sh.star]; let best = null;
      for (const m of markets(surfaceOf)) {
        if (!needDrills && !near.has(m.star)) continue;
        const key = m.star + ':' + m.planet; if (needDrills && b.noDrill && now - (b.noDrill[key] || -1e15) < 3600 * 1000) continue;
        const S = surfOf(surfaceOf, m.star, m.planet); if (!S) continue;
        let Q = qMemo.t === now ? qMemo.m.get(m.col) : null; if (!Q) { try { Q = Colony.tradeQuote(m.col, S) || []; } catch (_) { continue; } if (qMemo.t !== now) { qMemo.t = now; qMemo.m = new Map(); } qMemo.m.set(m.col, Q); }   // котировки — раз на такт (половина времени вольных)
        let sum = 0; for (const q of Q) { const k = q.colKey === 'food1' ? 'food' : q.key; if (q.buyQty >= 1 && C[k] >= 1 && q.bid > 0) sum += Math.min(C[k], q.buyQty) * q.bid; }
        const dr = m.st ? makeQty('equip1') >= 1 : !!Q.find(q => q.key === 'equip1' && q.sellQty >= 1) || Colony.live(m.col).some(x => x.kind === 'prod');   // производство колонии — заказ буров
        const g = S0[m.star], far = a && g ? Math.hypot(g.x - a.x, g.y - a.y) : 0;
        const held = (((m.col.held || {})[sh.owner] || {}).goods || {}), mineHere = !m.st && (Object.keys(held).length || (m.col.jobs || []).some(j => j.owner === sh.owner));
        const sc = (needDrills ? (dr ? 1e7 : 0) + (mineHere ? 3e7 : 0) : 0) + sum - far * 2000 - (m.star === sh.star ? 0 : 500);
        if (!best || sc > best.sc) best = { e: m, S, sum, drills: dr, sc, key }; }
      return best;
    }
    function marketKnown(b, surfaceOf) {
      const sh = b.ship, C = sh.cargo || {}, near = new Set(nearStars(sh.star)), S0 = stars(), a = S0[sh.star], K = b.know || {}, L = [];
      for (const m of markets(surfaceOf)) { if (!near.has(m.star)) continue; const key = m.star + ':' + m.planet, S = surfOf(surfaceOf, m.star, m.planet); if (!S) continue;
        const k = K[key]; let sum = null; if (k) { sum = 0; for (const g in k.bids) if (C[g] >= 1) sum += Math.min(C[g], k.bids[g][1]) * k.bids[g][0]; }
        const g = S0[m.star], far = a && g ? Math.hypot(g.x - a.x, g.y - a.y) : 0; L.push({ e: m, S, sum, key, far }); }
      if (!L.length) return null;
      const got = x => (x.sum || 0) - x.far * 2000 - (x.e.star === sh.star ? 0 : 500);
      let pick = b.sellTo && L.find(x => x.key === b.sellTo);
      if (!pick && b.lastMarket && !b.tryOther) pick = L.find(x => x.key === b.lastMarket);
      if (!pick) { const other = L.filter(x => x.key !== b.tryOther), pool = other.length ? other : L, fresh = pool.filter(x => x.sum == null);
        pick = fresh.length ? fresh.reduce((u, x) => !u || x.far < u.far ? x : u, null) : pool.reduce((u, x) => !u || got(x) > got(u) ? x : u, null); delete b.tryOther; }
      b.sellTo = pick.key; return Object.assign({ drills: false, sc: got(pick) }, pick, { sum: pick.sum || 0, unknown: pick.sum == null });   // unknown — не видел: летит посмотреть
    }
    // ЗАПАС СЫРЬЯ ПОД БУРЫ (тупик прогона 2026-12-31: вольные продавали весь реголит и водород, и заказать буры было не из чего): сырьё на DRILLS буров
    // по рецепту (rawPerComp) не продаётся
    const drillRaw = n => { const R = rawPerComp('equip', 1), o = {}; for (const k in R) o[k] = Math.ceil(R[k] * n); return o; };
    function sellAll(tbl, b, e, S) {
      const sh = b.ship, P = purse(b), keep = drillRaw(DRILLS); let got = 0;
      for (const k of Object.keys(sh.cargo || {})) { if (k === 'equip1') continue; const n = Math.floor((sh.cargo[k] || 0) - (keep[k] || 0)); if (!(n >= 1)) continue;
        const r = Colony.trade(e.col, S, sh, k, n, 'sell', 0, P); if (r && r.sum) got += r.sum; }
      return got;
    }
    // СВОЁ СО СКЛАДА ВНАЁМ (тупик прогона 2026-12-31: заказ буров исполнялся, пока корабль летал, готовое ложилось на склад колонии для хозяина, а вольный его
    // не забирал — сырьё ушло, буров нет): у колонии — всё своё в трюм
    function takeHeld(tbl, b, e) {
      const sh = b.ship, H = ((e.col.held || {})[sh.owner] || {}).goods || {};
      for (const k of Object.keys(H)) { const st = Ship.stats(tbl, sh); Colony.rentTake(e.col, sh, k, H[k], sh.owner, Ship.cargoFree(tbl, sh, st), purse(b)); }
    }
    function buyDrills(tbl, b, e, S, now) {
      if (!e.st) takeHeld(tbl, b, e);
      const sh = b.ship, have = (sh.cargo || {}).equip1 || 0, want = DRILLS - have; if (want < 1) return true;
      const st = Ship.stats(tbl, sh), room = Ship.cargoFree(tbl, sh, st);
      const r = Colony.trade(e.col, S, sh, 'equip1', want, 'buy', room, purse(b));
      if (e.st && ((sh.cargo || {}).equip1 || 0) < DRILLS) { const m = makeBuy(purse(b), 'equip1', DRILLS - ((sh.cargo || {}).equip1 || 0)); if (m.qty) Colony.add(sh.cargo = sh.cargo || {}, 'equip1', m.qty); }   // банк станции делает буры
      if (((sh.cargo || {}).equip1 || 0) >= 1) return true;
      // «заказывают буры на производствах»: купить нечего — заказ производству колонии из своего сырья (готовое — в трюм, пока корабль здесь); своего сырья
      // мало — недостающее покупается у этой колонии. Заказ уже есть — ждать его (Colony.jobEta), не дольше 2 ч.
      const mine = !e.st && Colony.jobEta ? Colony.jobEta(e.col, sh.owner, now).filter(j => /^Оборудование|equip/i.test(j.name || '') || true) : [];
      if (!e.st && !mine.length) {
        const need = drillRaw(want); for (const k in need) { const lack = Math.ceil(need[k] - ((sh.cargo || {})[k] || 0)); if (lack >= 1) Colony.trade(e.col, S, sh, k, lack, 'buy', Ship.cargoFree(tbl, sh, st), purse(b)); }
        const j = Colony.jobPlace(e.col, S, sh, 'equip', 1, want, sh.owner, purse(b)); if (j && j.qty) { b.order = now; b.log = 'заказ буров ' + j.qty; b.orderAt = e.star + ':' + e.planet; }
        else b.log = 'заказ не принят: ' + ((j && j.err) || '');
      }
      const eta = mine.length ? Math.max(...mine.map(j => isFinite(j.at) ? j.at : Infinity)) : (b.order === now ? now + COL.TICK_MS : Infinity);
      b.drillEta = eta; return false;
    }
    // ===== ПИРАТСКИЕ СТАНЦИИ АВТОБОТОВ (слова пользователя 2026-12-31: «у каждой колонии в пустом космосе на небольшом удалении создай пиратскую станцию
    // автоботов, вооружённую, без содержания, с производствами и реактором, где автоботы могут производить буры за бесплатно, отсидеться от преследования и куда
    // можно сбыть товар на биржу общую и закупить там же; это же будет база игроков-пиратов в будущем»; «станцию на карту нанеси, станция должна быть вооружена
    // для защиты»). Место — дальняя орбита (farStationBody, место BASE_SLOT) ближайшей к колонии NPC звезды без колоний, станций торговцев и других баз, не дальше
    // BASE_KPC (ДОПУЩЕНИЯ). Без содержания; товар — лотом на общую биржу (место лота — база), деньги — по факту продажи; закупка — та же биржа (exBuy).
    // СТАНЦИЯ — 60 ПАЛУБ (слова пользователя 2026-12-31, раскладка — baseDesign в ships.js): два производства и две фермы 3 ур., ускоритель, космодром, трюм 100 000,
    // роботы вместо жителей (не едят), три реактора, радар 3 ур., РЭБ, орудия всех видов. Постройки — на палубах: разбили палубу — постройка стоит до починки.
    // Деньги станции — на свои корабли (baseBuild), ремонт платит банк (baseTasks). Автоботам буры делаются бесплатно и первыми; остальная мощность — внаём всем (baseCol). Сырьё сдаёт автобот — за буры, что берёт. Склад — трюм станции
    // (ship.cargo): разбили — он в контейнере. Содержания нет. Колония погибла — база остаётся.
    const BASE_KPC = 3, BASE_SLOT = 5, BASE_JOB_K = 2, BASE_YARD_K = 0.4;
    function baseStar(star, P) {
      const S0 = stars(), a = S0[star]; if (!a) return null;
      const busy = new Set([star].concat(World.npcList().map(e => e.star), World.traderList().filter(t => t.station).map(t => t.station.star), P.map(p => p.star),
        (World.colonyList ? World.colonyList() : []).map(e => e.star)));
      let best = null, bd = Infinity;
      for (const s of realStars()) { if (busy.has(s.id)) continue; const d = Math.hypot(s.x - a.x, s.y - a.y); if (d <= BASE_KPC && d < bd) { bd = d; best = s; } }
      return best;
    }
    function bases() {
      if (!World.pirateList) return [];
      const P = World.pirateList(), fresh = [];
      for (const e of World.npcList()) { if (!e.col || P.some(p => p.home === e.star)) continue;
        const s = baseStar(e.star, P); if (!s) continue;
        P.push({ id: 'pirate:' + (P.reduce((a, x) => Math.max(a, +String(x.id).slice(7) || 0), 0) + 1), home: e.star, star: s.id, planet: farStationIndex(BASE_SLOT), name: 'Пиратская станция у ' + s.name, born: Date.now() }); fresh.push(P[P.length - 1]); }
      for (const p of fresh) baseShip(p).cargo = { equip1: baseNeed() };   // новая станция — с полным запасом буров (ДОПУЩЕНИЕ)
      return P;
    }
    // СТАНЦИЯ КАК КОРАБЛЬ БОЯ (слова пользователя 2026-12-31: «станция должна быть вооружена для защиты», «отсидеться от преследования»): запись p.ship — сборка
    // BASE_DESIGN без двигателей, урон палуб хранится в ней. Урон чинится сам за BASE_FIX_MS после последнего боя; разрушенная — встаёт заново через BASE_BACK_MS,
    // до того ни буров, ни укрытия (оба срока — ДОПУЩЕНИЯ).
    const BASE_FIX_MS = 3600000, BASE_BACK_MS = 86400000;
    function baseShip(p) {
      const n = +String(p.id).slice(7) || 0;
      if (!p.ship) p.ship = { id: 5900000 + n, design: BASE_DESIGN, star: p.star, planet: p.planet, landed: false, robot: true, base: true, owner: p.id, cargo: {}, pax: 0 };
      return p.ship;
    }
    function baseCare(p, now) {
      const s = baseShip(p);
      if (s.dead) { if (now - (s.deadAt || now) >= BASE_BACK_MS) { p.ship = null; p.born = now; } return; }   // встала заново — склад пуст, прежние сдачи сырья сгорели
      const hurt = Object.keys(s.deckDmg || {}).length + (s.deckDead || []).length;
      if (!hurt) { delete p.hurtAt; return; }
      const sig = JSON.stringify([s.deckDmg, s.deckDead]); if (p.hurtSig !== sig) { p.hurtSig = sig; p.hurtAt = now; }
      if (now - p.hurtAt >= BASE_FIX_MS) fixDecks(p, s);
    }
    // РЕМОНТ — ЗА КОМПОНЕНТЫ (слово пользователя 2026-12-31: «задания на подвоз нужных ей ресурсов для производств и ремонта»): час без боя — чинит палубу за палубой,
    // на которую хватает компонентов в трюме; смета — та же, что у ремонта корабля (Colony.repairQuote). Недостающее — заданиями (baseTasks). Порядок: реакторы, трюмы, постройки, прочее.
    const FIX_ORDER = d => { const K = (d[2] || []).map(modKey); return K.includes('reactor_atomic') ? 0 : K.includes('cargo') ? 1 : d[3] ? 2 : 3; };
    const hurtDecks = s => { const D = findDesign(s.design).decks, M = s.deckDmg || {}, G = new Set(s.deckDead || []); return D.filter(d => { const k = d[0] + ':' + d[1]; return M[k] > 0 || G.has(k); }).sort((a, b) => FIX_ORDER(a) - FIX_ORDER(b)).map(d => d[0] + ':' + d[1]); };
    const deckBill = (s, k) => { const x = Colony.deckDurs(s).find(q => q.key === k), full = (s.deckDead || []).includes(k); return Colony.repairQuote(full ? Object.assign({}, s, { deckDmg: { [k]: x.dur } }) : s, null, k).cost; };
    function fixDecks(p, s) {
      const C = s.cargo = s.cargo || {}; let n = 0;
      for (const k of hurtDecks(s)) { const bill = deckBill(s, k); if (Object.keys(bill).some(c => (C[c] || 0) < bill[c])) continue;
        for (const c in bill) { C[c] -= bill[c]; if (!(C[c] > 1e-9)) delete C[c]; }
        if (s.deckDmg) { delete s.deckDmg[k]; if (!Object.keys(s.deckDmg).length) delete s.deckDmg; } if (s.deckDead) { s.deckDead = s.deckDead.filter(x => x !== k); if (!s.deckDead.length) delete s.deckDead; } n++; }
      if (n) { stat('baseFixed', n); Colony.note(baseCol(p), 'Отремонтировано палуб: ' + n); p.hurtSig = JSON.stringify([s.deckDmg, s.deckDead]); }   // свой ремонт — не новый урон: час покоя не начинается заново
      if (!s.deckDmg && !s.deckDead) { delete p.hurtAt; delete p.hurtSig; }
    }
    // ЗАДАНИЯ СТАНЦИИ — ТОЛЬКО НА РЕМОНТ, ПЛАТИТ БАНК ИГРЫ (слова пользователя 2026-12-31: «здания пиратской станции платит банк», «покупать ресурсы станции особо не
    // надо, у неё нет содержания»): компоненты разбитых и повреждённых палуб. Механизм — задания колонии игрока (col.ptasks, Colony.trade), T.bank — платит банк.
    // Цена штуки — с наценкой BASE_REWARD (ДОПУЩЕНИЕ). Сдают все. Сырьё на буры станция не покупает — его сдают автоботы (baseVisit).
    const BASE_REWARD = 1.5;
    const priceOf = k => Math.max(exMean(k) || 0, RESOURCE_VALUE[k] != null ? RESOURCE_VALUE[k] : valueOfComp(k.slice(0, -1), +k.slice(-1)) || 0) * BASE_REWARD;
    function baseTasks(p) {
      const s = baseShip(p), c = baseCol(p), C = s.cargo = s.cargo || {}, need = {}, old = c.ptasks || [], L = []; let room = Colony.roomLeft(c);
      for (const k of hurtDecks(s)) { const b = deckBill(s, k); for (const x in b) need[x] = (need[x] || 0) + b[x]; }
      for (const k in need) { const price = priceOf(k), n = Math.floor(Math.min(Math.ceil(need[k] - (C[k] || 0)), room / Colony.volOf(k))); if (!(price > 0) || !(n >= 1)) continue; room -= n * Colony.volOf(k);
        const T = old.find(x => x.k === k), N = { left: n, price, why: 'ремонт станции', bank: true }; L.push(T ? Object.assign(T, N, { qty: Math.max(T.qty, n) }) : Object.assign({ id: (c.ptaskN = (c.ptaskN || 0) + 1), k, qty: n, t: Date.now() }, N)); }
      if (L.length) c.ptasks = L; else delete c.ptasks;
    }
    // КАЗНА — НА СВОИ КОРАБЛИ (слово пользователя 2026-12-31: «копит деньги только на корабли»): доход — аренда, космодром, комиссия биржи; накопила — её космодром
    // собирает автобота FREE_DESIGN: части с общей биржи по их цене, работа своя, и START крипты ему на дорогу. Он привязан к станции (b.tie = её id): погиб — сам не
    // возрождается, станция копит на нового. Проверка — раз в час; стапель занят заказом — ждёт. Кто именно «свои корабли» — ДОПУЩЕНИЕ.
    function baseBuild(p, now) {
      const c = baseCol(p), y = Colony.live(c).find(b => b.kind === 'port'), R = c.shipsReady || [], i = R.findIndex(x => x.owner === p.id);
      if (i >= 0) { R.splice(i, 1); const b = { id: newId(), tie: p.id }; L().push(b); birth(b, now, { star: p.star, planet: p.planet }); b.ship.cargo = {}; stat('baseShips'); }
      if (!y || y.off || c.yard || now - (p.buildAt || 0) < 3600000) return; p.buildAt = now;
      const n = { design: FREE_DESIGN, robot: true, cargo: {}, pax: 0, id: -1 }, q = shipQuote(partsTable(), n), price = Math.ceil(q.price / MAKE_K); p.want = { name: FREE_DESIGN, price: price + START, miss: missing(q) };
      if (missing(q) || !((c.crypto || 0) >= price + START)) return;
      q.price = price; if (!shipPay(n, q, { get: () => c.crypto, set: v => { c.crypto = v; } }, 'pirate', 'станция строит себе автобота', now)) return;
      c.crypto -= START; c.yard = { name: FREE_DESIGN, left: shipBuildTicks(findDesign(FREE_DESIGN)), role: 'own', owner: p.id }; stat('baseShipSum', price + START); Colony.note(c, 'Космодром строит станции автобота: ' + FREE_DESIGN + ' за ' + (price + START));
    }
    // ЗАПАС СТАНЦИИ — по полному набору буров на каждого автобота, что на неё приходится: из него берёт тот, кто прилетел без сырья
    const baseNeed = () => DRILLS * Math.max(1, Math.ceil(Math.max(N, L().filter(b => !b.deadAt).length) / Math.max(1, World.pirateList().length)));
    const drillUnits = (...G) => { const R = rawPerComp('equip', 1); let n = Infinity; for (const k in R) n = Math.min(n, G.reduce((a, g) => a + Math.max(0, (g || {})[k] || 0), 0) / R[k]); return Math.floor(n + 1e-6); };   // на сколько буров хватит сырья
    const moveRaw = (from, to, n) => { const R = rawPerComp('equip', 1); for (const k in R) { if (from) { from[k] = (from[k] || 0) - R[k] * n; if (!(from[k] > 1e-9)) delete from[k]; } if (to) to[k] = (to[k] || 0) + R[k] * n; } };
    // ХОЗЯЙСТВО СТАНЦИИ — ТА ЖЕ КОЛОНИЯ (станция = механизмы колонии): p.col — запись, с которой работают заказы производству, ферме и склад внаём (Colony.jobPlace,
    // rentPut…), космодром и ускоритель (Colony.hubs). Постройки выводятся из палуб сборки и в записи не хранятся. Слова пользователя 2026-12-31: «не у автоботов
    // станция берёт деньги за аренду производств дороже колоний в 2 раза, но зато там сразу есть все уровни, и она принимает всех, не имея отношения» — jobK = 2,
    // фракции у станции нет (Npc.signFor → null). Плата — в казну станции.
    const baseBlds = (() => { let memo = null; return () => { if (memo) return memo;
      const D = baseDesign(), out = [], by = {}; let q = 1;
      const dk = kind => D.decks.filter(d => !d[3] && (d[2] || []).some(m => modKey(m) === kind)).map(d => d[0] + ':' + d[1]);
      for (const d of D.decks) if (d[3]) { const B = d[3]; (by[B.id] = by[B.id] || Object.assign({ keys: [] }, B)).keys.push(d[0] + ':' + d[1]); }
      for (const id of ['a', 'p1', 'p2', 'f1', 'f2', 'y']) { const B = by[id]; out.push({ kind: B.kind, lvl: B.lvl, q, r: 0, keys: B.keys }); q += B.keys.length; }
      for (const k of dk('cargo')) out.push({ kind: 'hold', lvl: 1, q: q++, r: 0, keys: [k] });
      for (const k of dk('reactor_atomic')) out.push({ kind: 'st_reactor', lvl: 3, q: q++, r: 0, keys: [k] });
      const seen = new Set(out.flatMap(b => b.keys)), cit = D.decks.find(d => deckSector(d[0], d[1]) === CITADEL_SECTOR);
      const mods = D.decks.filter(d => !seen.has(d[0] + ':' + d[1])).map(d => ({ q: d === cit ? 0 : q++, key: d[0] + ':' + d[1], mods: d[2] }));   // палубы модулей — только показ
      return (memo = { blds: out, mods }); }; })();
    const partName = m => (SHIP_PART[modKey(m)] || {}).name + ' ' + modTier(m) + ' ур.';
    const MOD_MODEL = [['hangar', 'barracks'], ['gun_missile', 'battery'], ['gun_kinetic', 'battery'], ['shield', 'observatory'], ['colonist', 'dome'], ['radar', 'observatory'], ['ecm', 'science']];
    // палубы модулей для рисунка кольца станции (js/planet-ui.js marks)
    function baseMarks(p) { const G = new Set(baseShip(p).deckDead || []);
      return baseBlds().mods.map(x => { const n = {}; for (const m of x.mods) n[partName(m)] = (n[partName(m)] || 0) + 1; const K = x.mods.map(modKey);
        return { q: x.q, r: 0, model: (MOD_MODEL.find(y => K.includes(y[0])) || [0, 'battery'])[1], label: Object.entries(n).map(e => e[0] + (e[1] > 1 ? ' × ' + e[1] : '')).join(', ') + (G.has(x.key) ? ' · разбита' : '') }; }); }
    function baseCol(p) {
      const s = baseShip(p);
      if (!p.col) p.col = { t: Colony.tickAt(Date.now()), star: p.star, planet: p.planet, owner: p.id, pirate: true, npc: true, name: p.name, station: { far: true, host: null }, stock: {}, comp: {}, food: 0, crypto: TRADER_CRYPTO, pop: 0, uniq: 0, held: {}, jobs: [], energy: 0, log: [] };
      const c = p.col; if (!c.buildings) Object.defineProperty(c, 'buildings', { value: baseBlds().blds.map(b => ({ kind: b.kind, lvl: b.lvl, q: b.q, r: b.r })), enumerable: false, writable: true, configurable: true });
      // РАЗБИТАЯ ПАЛУБА ВЫКЛЮЧАЕТ ПОСТРОЙКУ; роботы работают вместо жителей (рабочих на постройку — её уровень): колониальных модулей мало — работает доля;
      // реакторы не покрывают постоянный спрос (РЭБ, радар, ангары, роботы) — стоит всё, кроме них и трюмов
      const sig = (s.deckDead || []).join() + (s.dead ? '!' : ''); if (c.buildings.sig !== sig) { const G = new Set(s.deckDead || []), D = shipDesign(s), P = designPlaced(D), sum = f => P.reduce((a, m) => a + f(m), 0);
        const net = sum(m => m.key === 'reactor_atomic' ? SHIP_REACTOR_GEN[m.tier - 1] : 0) - sum(m => SHIP_PART_ENERGY[m.key] === 'enPassive' ? partEnergy(m.key, m.tier) : 0);
        baseBlds().blds.forEach((b, i) => { c.buildings[i].off = !!s.dead || b.keys.some(k => G.has(k)) || (net <= 0 && b.kind !== 'st_reactor' && b.kind !== 'hold'); });
        const need = c.buildings.reduce((a, b) => a + (!b.off && COL_BUILDING[b.kind].work ? b.lvl : 0), 0), bots = s.dead ? 0 : paxCap(D);
        c.buildings.sig = sig; c.robots = bots; c.crewPeople = need; c.botsWork = c.botsOn = Math.min(bots, need); c.net = net; }
      return c;
    }
    const baseShare = c => c.crewPeople > 0 ? c.botsWork / c.crewPeople : 0;
    // сколько буров станция делает за такт — её производства целиком
    const baseRate = c => Colony.live(c).reduce((a, b) => a + (b.kind === 'prod' && !b.off ? COL.PROD_RATE[b.lvl] : 0), 0) * baseShare(c);
    function baseMake(p, now) {
      const s = baseShip(p); if (s.dead) return; const C = s.cargo = s.cargo || {}, c = baseCol(p);
      for (const G of [c.stock, c.comp]) for (const k in G || {}) { if (G[k] > 0) C[k] = (C[k] || 0) + G[k]; delete G[k]; } if (c.food > 0) { C.food1 = (C.food1 || 0) + c.food; c.food = 0; } c.ownVol = Colony.volSum(C);   // сданное по заданиям — в трюм станции
      const T = Colony.tickAt(now), dt = p.tick == null ? 1 : T - p.tick; if (!(dt >= 1)) return; p.tick = T; const rate = baseRate(c);
      const n = Math.min(Math.floor(rate * dt), drillUnits(C)); if (n >= 1) { moveRaw(C, null, n); C.equip1 = (C.equip1 || 0) + n; stat('baseMade', n); }
      Colony.pirateStep(c, T, dt, rate > 0 ? Math.min(1, Math.max(0, n) / (rate * dt)) : 1, baseShare(c), Colony.volSum(C), Math.max(0, c.net) * COL.TICK_MS / 1000);
      c.ownVol = Colony.volSum(C); baseTasks(p); baseBuild(p, now);
    }
    // КОСМОДРОМ СТАНЦИИ — ВСЕМ (слово пользователя 2026-12-31: «космодром там тоже нужен для сборки кораблей»): своих компонентов у станции нет — части корабля с
    // общей биржи (shipQuote, как у банка), работа — BASE_YARD_K их цены: вдвое дороже колонии (ДОПУЩЕНИЕ, как у производств); строит столько же, сколько
    // космодром колонии (shipBuildTicks), по одному. Готовый забирает заказчик (Colony.yardTake) — с баком, пищей и экипажем.
    function yardQuote(tbl, name, c, now) {
      if (!c || !c.pirate) return { err: 'не пиратская станция' }; const y = Colony.live(c).find(b => b.kind === 'port');
      if (!y || y.off) return { err: 'космодром разбит' };
      const q = bankShipQuote(tbl, name, c, now); if (q.err) return q;
      const base = q.price / MAKE_K, price = Math.ceil(base * (1 + BASE_YARD_K)); q.P.price = price;
      return Object.assign(q, { price, work: price - base, ticks: shipBuildTicks(findDesign(name)) });
    }
    function yardOrder(tbl, name, c, owner, pay, now) {
      now = now || Date.now(); if (c && c.yard) return { err: 'космодром занят' };
      const q = yardQuote(tbl, name, c, now); if (q.err) return q; if (q.miss) return { err: 'на бирже нет частей', miss: q.miss };
      if (!(pay.get() >= q.price)) return { err: 'не хватает денег: нужно ' + q.price.toLocaleString('ru') };
      if (!shipPay(q.sh, q.P, pay, 'player', 'космодром пиратской станции', now)) return { err: 'не вышло' };
      const fit = Object.assign({}, q.sh); for (const k of ['id', 'design', 'star', 'planet', 'landed', 'at', 'seeded']) delete fit[k];
      c.crypto = (c.crypto || 0) + q.work; c.yard = { name, left: q.ticks, role: 'order', owner, fit };
      Colony.note(c, 'Космодром принял заказ: ' + name + ' для ' + owner); return { ok: true, name, price: q.price, ticks: q.ticks };
    }
    const atBase = sh => (World.pirateList ? World.pirateList() : []).find(p => p.star === sh.star && p.planet === sh.planet && !(p.ship && p.ship.dead)) || null;
    // b — только станция, где автобот получит буры: готовые на складе или из сырья склада и его трюма
    function nearBase(sh, b, ok) { const S0 = stars(), a = S0[sh.star]; let best = null, bd = Infinity;
      for (const p of bases()) { if (p.ship && p.ship.dead || ok && !ok(p)) continue; if (b) { const C = baseShip(p).cargo || {}; if ((C.equip1 || 0) + drillUnits(C, sh.cargo) < 1) continue; } const g = S0[p.star], d = a && g ? Math.hypot(g.x - a.x, g.y - a.y) : Infinity; if (d < bd) { bd = d; best = p; } } return best; }
    const stat = (k, v = 1) => { if (!World.freeStat) return; const S = World.freeStat(); S[k] = (S[k] || 0) + v; };
    const unitVal = k => RESOURCE_VALUE[k] != null ? RESOURCE_VALUE[k] : k === 'food' ? valueOfComp('food', 1) : /d$/.test(k) ? valueOfComp(k.slice(0, -1), +k.slice(-1)) : 0;
    const goodsVal = g => { let v = 0; for (const k in g) v += (g[k] || 0) * unitVal(k); return v; };
    // у базы: сырьё под буры — в её производство, готовые буры — в трюм, остальное (сверх запаса сырья под буры) — лотами на общую биржу. Сданное и ещё не
    // полученное — b.baseDue (второй раз за те же буры не платит). Сырья нет — берёт из запаса станции; запаса мало, а буров меньше LOW — докупает сырьё на бирже.
    // РЕМОНТ АВТОБОТА ЗА СЧЁТ БАНКА (слово пользователя 2027-01-01): повреждённый летит на ближайшую пиратскую станцию с живым космодромом. Смета — repairQuote, компоненты банк
    // берёт, как на постройку корабля: лоты биржи с оплатой хозяевам и сырьё по рецепту; чего на бирже нет (антиматерия в деталях реактора 3 ур. — не бывает никогда), ставит
    // сам, в счёт идёт цена (missCost). Автобот не платит. Станции с космодромом нет — час работает повреждённым и ищет снова (ДОПУЩЕНИЕ).
    const FIX_RETRY = 3600000, hurtBot = s => Object.values(s.deckDmg || {}).some(v => v > 0) || (s.deckDead || []).length > 0;
    const portOk = p => Colony.live(baseCol(p)).some(x => x.kind === 'port' && !x.off);
    function baseFix(b) {
      const sh = b.ship, M = sh.deckDmg = sh.deckDmg || {}; for (const d of Colony.deckDurs(sh)) if ((sh.deckDead || []).includes(d.key)) M[d.key] = d.dur;
      const cost = Colony.repairQuote(sh, null).cost, V = vNew(), P = pNew(); for (const k in cost) vGet(V, k, cost[k], P);
      const X = exStats(), R = X.botFix = X.botFix || { n: 0, sum: 0, lots: 0, own: 0 }, own = Math.round(missCost(P)), sum = Math.round(P.cost) + own;
      bankTake(P, R); R.n++; R.sum += sum; R.own += own; delete sh.deckDmg; delete sh.deckDead; delete b.fixNo;
      stat('botFixed'); stat('botFixSum', sum); b.log = 'ремонт на станции: ' + sum + ' за счёт банка';
    }
    // true — улетел на ремонт
    function fixStep(tbl, b, now) {
      const sh = b.ship; if (!hurtBot(sh) || now < (b.fixNo || 0)) return false;
      const B = atBase(sh); if (B && portOk(B)) { baseFix(b); return false; }
      const p = nearBase(sh, null, portOk); if (p) { flyTo(tbl, b, { star: p.star, planet: p.planet }, now, 'на станцию: ремонт'); if (b.job && b.job.kind === 'fly') { b.log = 'повреждён: летит на ремонт'; stat('botFixFly'); return true; } }
      b.fixNo = now + FIX_RETRY; return false;
    }
    function baseVisit(b, B, now, fullHold) {
      const sh = b.ship, C = sh.cargo = sh.cargo || {}, W = baseShip(B).cargo = baseShip(B).cargo || {}, want = Math.max(0, Math.floor(DRILLS - (C.equip1 || 0)));
      const keep = drillRaw(DRILLS), key = B.id + '@' + B.born; if (!b.baseDue || b.baseDue.key !== key) b.baseDue = { key, n: 0 };
      const due = b.baseDue, give = u => { if (!(u >= 1)) return; moveRaw(C, W, u); stat('basePaid', u); };
      const pay = Math.min(want - due.n, drillUnits(C)); if (pay >= 1) { give(pay); due.n += pay; }
      const lack = want - Math.floor(W.equip1 || 0) - drillUnits(W);
      if (lack >= 1 && (C.equip1 || 0) < LOW) {   // закупка — деньгами сверх содержания ближайшего такта
        const P = { get: () => Math.max(0, b.crypto - UPKEEP), set: v => { b.crypto -= Math.max(0, b.crypto - UPKEEP) - v; } }, R = rawPerComp('equip', 1); let u = lack, unit = 0;
        for (const k in R) { u = Math.min(u, Math.floor((lotQty(k, sh.owner) + (W[k] || 0)) / R[k] - drillUnits(W))); unit += R[k] * (exAsk(k, sh.owner, 0, B.id) || 0); }
        if (unit > 0 && isFinite(unit)) u = Math.min(u, Math.floor(P.get() / unit));
        if (u >= 1) { const n0 = drillUnits(W); for (const k in R) { const q = Math.ceil(R[k] * (n0 + u) - (W[k] || 0) - 1e-6); if (q >= 1) { const r = exBuy(sh.owner, P, B.id, k, q); W[k] = (W[k] || 0) + r.qty; stat('baseBuySum', Math.round(r.sum)); } }
          const got = Math.max(0, drillUnits(W) - n0); due.n += got; stat('baseBought', got); }
        if (!(W.equip1 >= 1) && drillUnits(W) < 1 && !((C.equip1 || 0) >= 1)) { const r = exBuy(sh.owner, P, B.id, 'equip1', want); if (r.qty) { C.equip1 = (C.equip1 || 0) + r.qty; stat('baseBuyDrills', r.qty); } }   // сырья нет и на бирже — готовые буры
      }
      const add = Math.min(Math.floor(DRILLS - (C.equip1 || 0)), Math.floor(W.equip1 || 0));
      if (add >= 1) { W.equip1 -= add; if (!(W.equip1 > 1e-9)) delete W.equip1; C.equip1 = (C.equip1 || 0) + add; due.n = Math.max(0, due.n - add); stat('baseDrills', add); }
      { const over = {}; for (const k in keep) over[k] = (C[k] || 0) - keep[k]; give(Math.min(drillUnits(over), baseNeed() - Math.floor(W.equip1 || 0) - drillUnits(W))); }   // запас станции — из лишнего сырья, прежде биржи
      let n = 0;
      for (const k of Object.keys(C)) { if (k === 'equip1') continue; const q = Math.floor((C[k] || 0) - (keep[k] || 0)); if (!(q >= 1)) continue;
        const lk = k === 'food' ? 'food1' : k, pr = exMean(lk) || unitVal(k); if (!(pr > 0)) continue;
        // прежний лот того же товара не продан: пока в трюме есть место — не добавлять; трюм полон — добавить к нему (иначе 34 автобота из 49 сутками возили непроданное между
        // базой и колонией и не копали, разбор 2027-01-01). Расти лотам не даёт glut: такое сырьё автобот больше не ищет.
        const old = exLots().find(L => L.owner === sh.owner && L.key === lk && L.qty >= 1); if (old) { if (!fullHold) continue; old.qty += q; exIn(lk, q); C[k] -= q; if (!(C[k] > 1e-9)) delete C[k]; n += q; continue; }
        if (exList(sh.owner, B.id, lk, q, pr, now, { price: pr })) { C[k] -= q; if (!(C[k] > 1e-9)) delete C[k]; n += q; } }
      if (n) { stat('baseListed', n); b.log = 'база: выставлено на биржу ' + n; }
      b.waitN = 0;
    }
    // ===== ГРУЗ В КОСМОСЕ (слово пользователя 2026-12-31: «научи автоботов прежде подбирать награбленное»): сундуки своей системы — первыми, до добычи
    function lootHere(b, now) {
      if (!World.lootList) return 0; const sh = b.ship; let v = 0;
      for (const c of World.lootList(sh.star, now)) { if (!c.goods || !Object.keys(c.goods).length) continue;
        const got = Ship.pickUp(sh, c.goods); if (!Object.keys(got).length) break; World.lootTake(c.id, got); v += goodsVal(got); }
      if (v) { stat('lootPick'); stat('lootSum', Math.round(v)); }
      return v;
    }
    function jettisonOf(s, share, star, planet) {
      const C = s.cargo || {}, g = {};
      for (const k of Object.keys(C)) { const q = Math.floor((C[k] || 0) * share); if (q >= 1) { g[k] = q; C[k] -= q; if (!(C[k] > 1e-9)) delete C[k]; } }
      if (Object.keys(g).length && World.lootAdd) World.lootAdd({ goods: g, star, planet: planet != null ? planet : 0, t: Date.now() });
      return g;
    }
    // ===== ПИРАТСТВО (слова пользователя 2026-12-31, План «Вольные корабли»): «при балансе ниже 4 000 — пиратство»; «требование — 10 % баланса, не больше 10 000»;
    // ответ жертвы — выбросить 50 % груза, заплатить, драться или бежать; «журнал оплат защищает сутки»; «в системах без колоний пиратство безусловное, если
    // награда выше потенциальных повреждений в бою». Жертва — корабль колонии NPC, торговца или игрока в той же системе; игроку — требование с ожиданием ответа
    // (Law.askShip). Сила — сумма уровней орудий + половина уровней щитов; РЭБ 1 ур. глушит двигатель (×0,5 тяги за модуль сверх РЭБ жертвы). РИСК: патрули,
    // которых пират видит своим радаром, — против него; шанс победы меньше BOLD и не уйти — не нападает. В пустой системе — ожидаемая цена потери корабля
    // меньше награды. Бой — Law.battle: расчётом, а при игроке в системе — боевым ядром. Пороги 1,2 и 0,6 — ДОПУЩЕНИЯ.
    const PIRATE_LOW = 4000, DEMAND_K = 0.1, DEMAND_MAX = 10000, PAID_MS = 86400000, TRY_MS = 3600000, BOLD = 0.6;
    // единая боевая сила (Combat.power, слово пользователя 2027-01-01: «она будет единая для всех оценок ИИ»); разбитые палубы — пустые (их модули не в счёт)
    const powOf = (d, gone) => { if (!d || typeof Combat === 'undefined' || !Combat.powerOf) return 0; const G = new Set(gone || []);
      const D2 = G.size ? Object.assign({}, d, { decks: d.decks.map(dk => G.has(dk[0] + ':' + dk[1]) ? [dk[0], dk[1], []] : dk) }) : d; return Combat.powerOf(partsTable(), [D2]); };
    const ecm1 = d => designPlaced(d).filter(m => m.key === 'ecm' && m.tier === 1).length;
    const chance = (A, V) => Math.pow(A, 1.5) / (Math.pow(A, 1.5) + Math.pow(Math.max(V, 0.01), 1.5));   // шанс А в бою расчётом (ДОПУЩЕНИЕ)
    const demandOf = cash => Math.min(DEMAND_MAX, Math.round(Math.max(0, cash) * DEMAND_K));
    // РЕШЕНИЕ ЖЕРТВЫ — одно на автобота и на игрока-пирата: сильнее в 1,2 раза — бой; быстрее с учётом РЭБ — уходит; половина трюма дешевле выкупа — выброс;
    // иначе платит; денег нет — выброс; пустой трюм и нет денег — бой
    function answer(q) {
      if (q.V >= q.A * 1.2) return 'fight';
      if (q.vAcc > q.aAcc) return 'flee';
      if (q.cargoV >= 100 && q.cargoV * 0.5 < q.D) return 'drop';
      if (q.D >= 100 && q.cash >= q.D) return 'pay';
      return q.cargoV >= 100 ? 'drop' : 'fight';
    }
    function victims(b) {
      const sh = b.ship, me = 'free:' + b.id, out = [];
      for (const x of allShips()) { const s = x.ship; if (!s || s.dead || s.star !== sh.star || x.owner === me) continue;
        if (s.towedBy || s.robot || s.arrest || s.sleep) continue;
        if (Colony.isHuman(x.owner) && (s.landed || !Law.canAsk(x))) continue;   // севший игрок укрыт; второе требование тому же кораблю не шлём
        if (militaryRole(shipRole(s))) continue;                                  // патруль и охрана — не добыча
        out.push(x); }
      return out;
    }
    function piracy(tbl, b, now) {
      if (typeof Law === 'undefined') return false;
      const sh = b.ship, noCol = !World.npcList().some(e => e.star === sh.star) && !(World.colonyList ? World.colonyList() : []).some(e => e.star === sh.star);
      if (!(b.crypto < PIRATE_LOW || noCol)) return false;
      const T = b.tried = b.tried || {}, PD = b.paidBy = b.paidBy || {};
      for (const k in T) if (now - T[k] > TRY_MS) delete T[k];
      for (const k in PD) if (now - PD[k] > PAID_MS) delete PD[k];
      const L = victims(b).filter(x => !T[x.owner + '#' + x.ship.id] && !PD[x.owner]); if (!L.length) return false;
      const myD = findDesign(sh.design), A = powOf(myD, sh.deckDead) || 1, myAcc = Law.accOf(tbl, sh) || 1;
      const x = L.reduce((a, y) => !a || goodsVal(y.ship.cargo || {}) > goodsVal(a.ship.cargo || {}) ? y : a, null), s = x.ship;
      const P = Law.purse(x.owner), cash = P ? P.get() : 0, D = demandOf(cash), cargoV = goodsVal(s.cargo || {});
      if (D < 100 && cargoV < 100) { T[x.owner + '#' + s.id] = now; return false; }                          // взять нечего
      const vd = Law.designOf(x), V = vd ? powOf(vd, s.deckDead) : 0, gain = Math.max(D, cargoV * 0.5);
      const guard = Law.risk(tbl, b, now);
      if (guard.V > 0 && chance(A, guard.V) < BOLD && !(myAcc * guard.jam > guard.acc)) { b.log = 'патруль рядом — не нападает'; stat('scared'); return false; }
      // ОТВЕТ ЖЕРТВЫ ПРЕДСКАЗУЕМ (слово пользователя 2027-01-02: «автобот может просто денег потребовать, не обязательно же ему бой, так он дань чаще
      // собирать будет»): жертва отвечает тем же правилом answer — пират считает его заранее. Уйдёт — требование не тратит; заплатит или выбросит груз —
      // риска нет; бой — в пустой системе нападает, только если (1 − шанс победы) × цена своего корабля не больше награды (прежде это мерилось
      // при ЛЮБОМ ответе, и автобот почти никогда не требовал: корабль 1,3 млн против награды ≤ 10 000 и половины груза)
      const vAcc0 = (Law.accOf(tbl, s) || 0) * Math.pow(0.5, Math.max(0, ecm1(myD) - (vd ? ecm1(vd) : 0))), act0 = answer({ A, V, aAcc: myAcc, vAcc: vAcc0, D, cash, cargoV });
      if (act0 === 'flee') { T[x.owner + '#' + s.id] = now; stat('skipFlee'); return false; }
      if (act0 === 'fight' && noCol && V > 0 && (1 - chance(A, V)) * Law.shipPrice(sh.design) > gain) { T[x.owner + '#' + s.id] = now; stat('skipFight'); return false; }
      T[x.owner + '#' + s.id] = now; stat('demand');
      const who = x.owner, tag = (s.design || 'корабль') + ' #' + s.id + ' (' + who + ')';
      if (Colony.isHuman(who) && Law.online(who)) { Law.askShip(tbl, b, x, D, cargoV, now); b.log = 'требование: ' + tag; return true; }
      const vAcc = (Law.accOf(tbl, s) || 0) * Math.pow(0.5, Math.max(0, ecm1(myD) - (vd ? ecm1(vd) : 0)));
      const act = answer({ A, V, aAcc: myAcc, vAcc, D, cash, cargoV });
      const crime = (kind, sum, goods) => { b.robbed = (b.robbed || 0) + 1; PD[who] = now; Law.crime(tbl, { owner: 'free:' + b.id, sid: sh.id, name: name(b), star: sh.star, kind, sum, goods, val: Math.round(goodsVal(goods || {})), victim: who }, now); };
      if (act === 'flee') { stat('fled'); b.log = 'ушёл: ' + tag; return true; }
      if (act === 'pay') { P.set(cash - D); b.crypto += D; stat('paid'); stat('paidSum', D); b.log = 'выкуп ' + D + ' от ' + tag; crime('pay', D, null); return true; }
      if (act === 'drop') { const g = jettisonOf(s, 0.5, s.star, s.planet); stat('jettison'); stat('jettisonSum', Math.round(goodsVal(g))); b.log = 'выброс груза: ' + tag; crime('drop', 0, g); return true; }
      stat('fight'); b.log = 'бой: ' + tag;
      Law.battle(tbl, { star: sh.star, a: [{ o: 'free:' + b.id, id: sh.id }], b: [{ o: who, id: s.id }], kind: 'rob' }, now);
      return true;
    }
    // ===== ОХОТНИЧЬИ ВЫЛЕТЫ (слово пользователя 2027-01-02: «давай оба варианта» — отдалённые системы опасны не на бумаге): раз в HUNT_EVERY автобот без
    // задания банка смотрит системы БЕЗ колоний в HUNT_KPC от себя, где сейчас стоят корабли, которые заплатят или выбросят груз (тот же прогноз answer);
    // летит к лучшей по награде и ждёт там HUNT_STAY (пиратство в пустой системе — каждый шаг). Числа — ДОПУЩЕНИЯ.
    const HUNT_EVERY = 6 * 3600000, HUNT_STAY = 2 * 3600000, HUNT_KPC = 3;
    const emptySys = st => !World.npcList().some(e => e.star === st) && !(World.colonyList ? World.colonyList() : []).some(e => e.star === st);
    function huntStep(tbl, b, now) {
      const sh = b.ship, H = b.hunt;
      if (H) {
        if (now >= H.until || b.hire) { delete b.hunt; b.huntAt = now; return false; }
        if (sh.star === H.star) { b.job = { kind: 'wait', until: now + COL.TICK_MS, why: 'охота: ждёт добычу' }; return true; }
        flyTo(tbl, b, { star: H.star, planet: H.planet }, now, 'охота'); return true;
      }
      if (b.quest || now - (b.huntAt || b.born || 0) < HUNT_EVERY || typeof Law === 'undefined') return false;
      b.huntAt = now;
      const S = stars(), a = S[sh.star], me = 'free:' + b.id, myD = findDesign(sh.design), A = powOf(myD, sh.deckDead) || 1, myAcc = Law.accOf(tbl, sh) || 1, score = new Map();
      for (const x of allShips()) { const s = x.ship; if (!s || s.dead || x.owner === me || s.robot || s.towedBy || s.arrest || s.sleep || s.star == null) continue;
        if (militaryRole(shipRole(s)) || (Colony.isHuman(x.owner) && s.landed) || !emptySys(s.star)) continue;
        const o = S[s.star]; if (!o || !a || Math.hypot(o.x - a.x, o.y - a.y) > HUNT_KPC) continue;
        const P = Law.purse(x.owner), cash = P ? P.get() : 0, D = demandOf(cash), cargoV = goodsVal(s.cargo || {}), vd = Law.designOf(x), V = vd ? powOf(vd, s.deckDead) : 0;
        const vAcc = (Law.accOf(tbl, s) || 0) * Math.pow(0.5, Math.max(0, ecm1(myD) - (vd ? ecm1(vd) : 0))), act = answer({ A, V, aAcc: myAcc, vAcc, D, cash, cargoV });
        const g = act === 'pay' ? D : act === 'drop' ? cargoV * 0.5 : 0; if (!(g >= 100)) continue;
        const c = score.get(s.star) || { g: 0, planet: s.planet != null ? s.planet : 0 }; c.g += g; score.set(s.star, c); }
      let best = null; for (const [st, c] of score) if (!best || c.g > best.g) best = { star: st, planet: c.planet, g: c.g };
      if (!best) return false;
      b.hunt = { star: best.star, planet: best.planet, until: now + HUNT_STAY, g: Math.round(best.g) }; stat('hunt'); b.log = 'охота: звезда ' + best.star + ', добычи ≈ ' + Math.round(best.g);
      if (sh.star !== best.star) flyTo(tbl, b, { star: best.star, planet: best.planet }, now, 'охота');
      return true;
    }
    // ===== ДОСТАВКИ БАНКА (слово пользователя 2027-01-02: «научи брать доставки автоботов»): роботы не едят, реактор топлива не тратит — им доставка
    // почти даром. Автобот без задания и с трюмом не больше чем на треть берёт доставку там, где стоит (ниже); сдаёт — stageDrop, без залога (как торговцы).
    // почему груз не взялся (счётчик прогона carryWhy:…): груза уже нет у банка, склад получателя полон, «через N мин», получателя нет, у вахты нечего
    function carryWhy(sh, id, who) {
      const H = haulAll()[id]; if (H) return H.n >= 1 ? 'забор: не отдали' : 'забор: пусто';
      const B = carryAll()[id]; if (!B) return 'груза нет — забрали';
      if (!slotOk(who, B.star + ':' + B.planet)) return 'через N мин';
      const c = taskCol(B.star, B.planet); if (!c) return 'получателя нет';
      if (Colony.roomLeft(c) < Colony.volOf(B.k)) return 'склад получателя полон';
      return 'другое';
    }
    function carryStep(tbl, b, now) {
      const sh = b.ship, box = sh.bankBox;
      if (box) {
        if (sh.star === box.star && sh.planet === box.planet) { const r = stageDrop(sh, purse(b));
          if (r.qty) { b.carryMissN = 0; stat('carryDone'); stat('carrySum', Math.round(r.sum)); b.earned = (b.earned || 0) + r.sum; b.log = 'доставка банка: ' + r.qty + ' сдано за ' + Math.round(r.sum); return false; }
          stageBack(sh, null); stat('carryLate'); return false; }   // получатель уже не берёт (сделал кто-то другой) — груз банку, как у игрока
        flyTo(tbl, b, { star: box.star, planet: box.planet }, now, 'доставка банка'); return true;
      }
      // ДОСТАВКА — КАК У ИГРОКА (слово пользователя 2027-01-02: «их поведение должно быть таким же, как у реального игрока… даже если проверить, не взял ли
      // кто задание, его мог выполнить реальный игрок»): видит общий список (карта галактики), погрузка — станция у получателя (своя система или соседняя
      // звезда, taskNear) или вахта забора; летит туда (b.carry), груз уже забрали — ищет снова (carryMiss). Порог и выбор — как у заданий.
      const X = b.carry;
      if (X) { if (sh.star !== X.at.star || sh.planet !== X.at.planet) { flyTo(tbl, b, { star: X.at.star, planet: X.at.planet }, now, 'за грузом банка'); return true; }
        delete b.carry; const st0 = Ship.stats(tbl, sh), n0 = stagePick(sh, X.id, Math.max(0, (st0.capacity || 0) - Ship.cargoUsed(sh)), null, 0, 'free:' + b.id);
        if (n0) { stat('carryTake'); flyTo(tbl, b, { star: sh.bankBox.star, planet: sh.bankBox.planet }, now, 'доставка банка'); return true; }
        (b.carryNo = b.carryNo || {})[X.id] = now; stat(X.here ? 'carryNoHere' : 'carryMiss'); stat('carryWhy:' + carryWhy(sh, X.id, 'free:' + b.id) + (String(X.id).startsWith('h|') ? ' (вахта)' : ' (станция)'));
        // сорвалась — прибыль рейса 0, меньше прошлой: следующий раз другое дело (добыча и сбыт), доставки — через 1 ч × срывов подряд, не дольше 6 ч
        b.carryMissN = (b.carryMissN || 0) + 1; b.carryOff = now + 3600000 * Math.min(6, b.carryMissN); }   // не вышло — это задание ему час не предлагать
      if (b.quest || now - (b.carryAt || 0) < 600000 || now < (b.carryOff || 0)) return false; b.carryAt = now;
      const st = Ship.stats(tbl, sh), cap = st.capacity || 0; if (!(cap > 0) || Ship.cargoUsed(sh) > cap / 3) return false;
      const fs = Ship.loaded(st, Ship.cargoK(tbl, sh, st)), S = stars(), a = S[sh.star];
      const legH = (f, fb, t, tb) => { const x = bodyOf(f, fb), y = bodyOf(t, tb), s = x && y ? Routes.legSec(fs, f, x, t, y) : Infinity; return s / 3600; };
      let best = null;
      const NO = b.carryNo = b.carryNo || {}; for (const k in NO) if (now - NO[k] > 3600000) delete NO[k];
      for (const T of taskList()) { if (!T.leg2 || !(T.left >= 1) || !(T.price > 0) || NO[T.leg2]) continue;
        if (!T.haul && !slotOk('free:' + b.id, T.star + ':' + T.planet)) continue;   // «через N мин» — как у игрока на кнопке задания
        const room = Math.floor((cap - Ship.cargoUsed(sh)) / Math.max(1e-9, Colony.volOf(T.key))); if (!(room >= 1)) continue;
        for (const P of T.at || []) { const o = S[P.star]; if (!o || !a) continue;
          const h = legH(sh.star, sh.planet != null ? sh.planet : 0, P.star, P.planet) + legH(P.star, P.planet, T.star, T.planet), g = Math.min(room, T.left) * T.price + (T.trip || 0);
          if (!isFinite(h) || g / Math.max(h, 0.05) < QUEST_HOUR) continue;
          const v = questScore(g, Math.hypot(o.x - a.x, o.y - a.y) + Math.hypot(S[T.star].x - o.x, S[T.star].y - o.y)); if (!best || v > best.v) best = { v, id: T.leg2, at: { star: P.star, planet: P.planet } }; } }
      if (!best) return false;
      b.carry = { id: best.id, at: best.at, here: sh.star === best.at.star && sh.planet === best.at.planet }; stat('carryPick'); return carryStep(tbl, b, now);
    }
    // ===== СМЕНА КОРАБЛЯ НА ЛУЧШИЙ (слова пользователя 2026-12-31: «накопив, автобот покупает корабль лучше, разбирая старый»): следующий по FREE_LADDER, у своей
    // пиратской станции (там производства). Цена — банк игры, как у всех (shipQuote: компоненты с биржи и × наценка), и после покупки остаётся неделя содержания
    // (GROW_DAYS — ДОПУЩЕНИЕ). Старый разбирается: половина его компонентов (RAZE_BACK, как у колоний) — лотами автобота на общую биржу.
    const GROW_DAYS = 7;
    function grow(tbl, b, B, now) {
      if (!Colony.live(baseCol(B)).some(x => x.kind === 'port' && !x.off)) return;   // космодром станции разбит
      const sh = b.ship, i = FREE_LADDER.indexOf(sh.design), nm = FREE_LADDER[i + 1]; if (i < 0 || !nm || now - (b.growAt || 0) < 3600000) return;
      b.growAt = now;
      // ДОПЛАТА ЗА РАЗНИЦУ (ступени — по палубе, 2027-01-02): покупаются только добавленные части (компоненты новой сборки сверх старой, цена — как у
      // корабля: биржа и × наценка), снятые — половиной лотами автобота на биржу; прежде — новый корабль целиком и половина старого на биржу
      const n = { design: nm, robot: true, cargo: {}, pax: 0, id: -1 }, was = shipCost(null, findDesign(sh.design)), now2 = shipCost(null, findDesign(nm));
      const V = vNew(), q = pNew(); for (const k in now2) { const d = (now2[k] || 0) - (was[k] || 0); if (d > 0) vGet(V, k, d, q); }
      q.price = Math.ceil((q.cost + missCost(q)) * MAKE_K);
      if (missing(q) || b.crypto - q.price < UPKEEP * COL.DAY_TICKS * GROW_DAYS) { b.log = missing(q) ? 'ждёт частей на бирже для ' + nm : 'копит на ' + nm + ': нужно ' + q.price; return; }
      if (!shipPay(n, q, purse(b), 'free', 'автобот улучшает корабль', now)) return;
      for (const k in was) { const c = Math.floor(Math.max(0, (was[k] || 0) - (now2[k] || 0)) * 0.5), pr = exMean(k) || unitVal(k); if (c >= 1 && pr > 0) exList(sh.owner, B.id, k, c, pr, now, { price: pr }); }
      sh.design = nm; for (const k of ['deckDmg', 'deckDead', 'mods', 'shieldQ', 'tank', 'charge', 'tpE']) delete sh[k]; sh.fuel = 1;
      stat('grown'); stat('grownSum', q.price); b.log = 'корабль улучшен: ' + nm + ' за ' + q.price;
    }
    // ===== ЗАДАНИЯ БАНКА (слово пользователя 2026-12-31: «научи их задания тоже брать и копать ресурсы под задания, посещая соседние системы»): задание колонии или
    // станции рядом (nearStars) на сырьё, дороже его обычной цены; пока оно открыто, тела с этим сырьём ценятся по цене задания (nextBody, съём), набрал — везёт
    // туда, где просят (сдача — обычной продажей: колония платит цену задания). Список — раз на такт.
    let taskMemo = { t: null, L: [] };
    // QUEST_HOUR — порог заработка сверх обычной продажи в час: содержание роботов за час (UPKEEP × 6 тактов). mineHour — добыча в час: шахтёры ×
    // средний гекс (HEX_AVG — ТЗ §5.3.1: 14…54 за такт) × доля бура 1 ур. × 6 тактов. ДОПУЩЕНИЯ.
    const QUEST_HOUR = UPKEEP * 6, HEX_AVG = 30;
    const mineHour = b => (Ship.miners(b.ship) || []).length * HEX_AVG * COL.SHIP_MINER_SHARE[0] * 6;
    // ВЫБОР — ОПЛАТА НА РАССТОЯНИЕ (слово пользователя 2027-01-02: «выбирать задания, которые проходят порог рентабельности, единый, ещё и по размеру
    // оплаты на расстояние, чтоб они не зацикливались на одном месте, пока есть задания»): из прошедших порог QUEST_HOUR (один для добычи под задание и
    // доставки) — наибольшая оплата ÷ (путь в кпк + QUEST_D0); QUEST_D0 — чтобы задание своей системы не было «бесконечно» выгодным (ДОПУЩЕНИЕ).
    const QUEST_D0 = 0.1, questScore = (pay, kpc) => pay / (kpc + QUEST_D0);
    const holdOf = b => { try { return Ship.stats(partsTable(), b.ship).capacity || 0; } catch (_) { return 0; } };
    function pickQuest(b, now) {
      const T = Colony.tickAt(now); if (taskMemo.t !== T) { taskMemo = { t: T, L: [] }; try { taskMemo.L = taskList().filter(x => !x.leg2 && !x.ex && (!x.ptask || x.pirate) && RESOURCE_VALUE[x.key] != null && x.left - (x.way || 0) >= 1); } catch (_) { /* биржа ещё пуста */ } }
      const q = b.quest; if (q) { const t = taskMemo.L.find(x => x.star === q.star && x.planet === q.planet && x.key === q.key); if (t) { q.price = t.price; q.left = t.left - (t.way || 0); return; } delete b.quest; }
      // ПОРОГ ЗАРАБОТКА В ЧАС, ДАЛЬШЕ — ОПЛАТА НА РАССТОЯНИЕ (questScore; слово пользователя 2027-01-02: «чтоб не перегружать расчётами, сделай просто порог заработка выше N в час,
      // и он берёт ближайшее по расстоянию задание, которое в этот порог попадает»; выбор — ниже, questScore): заработок — надбавка задания к обычной цене × добыча автобота в час
      // (mineHour); звёзды — любые. БОЛЬШОЕ ЗАДАНИЕ — НЕСКОЛЬКИМ («задание и так можно выполнить частично»): берёт, пока трюмы уже взявших не покрывают остаток.
      const sh = b.ship, S = stars(), a = S[sh.star], rate = mineHour(b), took = {}; let best = null;
      for (const x of L()) if (x !== b && x.quest && !x.deadAt && x.ship) { const k = x.quest.star + ':' + x.quest.planet + ':' + x.quest.key; took[k] = (took[k] || 0) + holdOf(x); }
      for (const t of taskMemo.L) { const k = t.star + ':' + t.planet + ':' + t.key, o = S[t.star]; if (!o || !a) continue;   // список банка — как у игрока на карте галактики
        if ((t.price - val(t.key)) * rate < QUEST_HOUR || (took[k] || 0) >= t.left - (t.way || 0)) continue;
        const v = questScore((t.price - val(t.key)) * Math.min(t.left - (t.way || 0) - (took[k] || 0), holdOf(b)), Math.hypot(o.x - a.x, o.y - a.y)); if (!best || v > best.v) best = { v, t }; }
      if (best) { const t = best.t; b.quest = { star: t.star, planet: t.planet, key: t.key, price: t.price, left: t.left - (t.way || 0), t: now }; stat('quest'); }
    }
    const questVal = (b, h) => b.quest ? ((h.res || {})[b.quest.key] || 0) * Math.max(0, b.quest.price - val(b.quest.key)) : 0;
    function questBody(b, surfaceOf, star, pl) { if (!b.quest) return 0; const S = surfOf(surfaceOf, star, pl); if (!S || !S.hexes) return 0;
      return S.hexes.map(h => h.field ? 0 : questVal(b, h)).sort((x, y) => y - x).slice(0, 4).reduce((a, v) => a + v, 0); }
    function arrive(b, now) { const sh = b.ship, J = b.job; sh.star = J.to.star; sh.planet = J.to.planet; sh.landed = true; sh.at = now; b.job = { kind: 'idle', until: now }; }
    function step(tbl, b, surfaceOf, now) {
      const sh = b.ship; if (!sh || sh.dead) return;
      if (sh.leg) { if (now < sh.leg.t1 || b.hire) return; Object.assign(sh, { star: sh.leg.to.star, planet: sh.leg.to.planet, landed: true }); delete sh.leg; b.job = { kind: 'idle', until: now }; }   // нога автозадачи после найма
      if (typeof Law !== 'undefined' && Law.botBusy(tbl, b, surfaceOf, now)) return;   // бой, погоня, арест, укрытие, найм (js/law.js)
      if (b.job && b.job.kind === 'fly') { if (now < b.job.until) return; arrive(b, now); }
      if (!sh.landed && sh.planet != null && !b.hire) sh.landed = true;                         // взлетал на погоню, требование или бой (Law) — снова на теле
      if (b.job && b.job.kind === 'wait' && now < b.job.until) return;
      const B = atBase(sh); if (B) { baseVisit(b, B, now, Ship.cargoUsed(sh) >= (Ship.stats(tbl, sh).capacity || 1) * FULL); grow(tbl, b, B, now); b.fresh = true; }
      if (b.hide && now < b.hide.until || b.hire) return;                                        // долетел в укрытие — отсиживается час; нанятый ждёт дел хозяина
      if (fixStep(tbl, b, now)) return;                                                          // повреждён — сперва на ремонт
      // сданное сырьё ещё в производстве — ждёт такт здесь
      if (B && ((sh.cargo || {}).equip1 || 0) < DRILLS && (b.baseDue && b.baseDue.n >= 1 || !((sh.cargo || {}).equip1 >= 1)) && drillUnits(baseShip(B).cargo) >= 1) { b.job = { kind: 'wait', until: now + COL.TICK_MS, why: 'станция делает буры' }; return; }
      lootHere(b, now);
      observe(b, surfaceOf, now);
      if (piracy(tbl, b, now)) { if (Law.pursue(tbl, b, now) || Law.engaged(sh.id)) return; lootHere(b, now); if (fixStep(tbl, b, now)) return; }
      if (huntStep(tbl, b, now)) return;
      if (carryStep(tbl, b, now)) return;
      pickQuest(b, now);
      const st = Ship.stats(tbl, sh), cap = st.capacity || 1, used = Ship.cargoUsed(sh), drills = (sh.cargo || {}).equip1 || 0;
      // буры кончились или рынок колоний не берёт трюм — к своей пиратской базе (буры её производства, товар — на биржу); у рынка, где буры ещё ищет, — не к базе
      if (!B && (used >= cap * FULL || drills < 1)) {
        const seek = drills < 1 && markets(surfaceOf).some(m => m.star === sh.star && m.planet === sh.planet) && !(b.noDrill && now - (b.noDrill[sh.star + ':' + sh.planet] || -1e15) < 3600 * 1000);
        const PB = seek ? null : nearBase(sh, drills < 1 ? b : null), M0 = used >= cap * FULL && drills >= 1 ? market(tbl, b, surfaceOf, false, now) : null, hv = goodsVal(sh.cargo || {});
        if (PB && (drills < 1 || !M0 || (!M0.unknown && M0.sum < hv * 0.3))) { flyTo(tbl, b, { star: PB.star, planet: PB.planet }, now, drills < 1 ? 'на базу за бурами' : 'на базу: сбыт'); return; }
      }
      // задание банка набрано (или трюм полон) — везёт, где просят
      const Q = b.quest, qn = Q ? (sh.cargo || {})[Q.key] || 0 : 0;
      // задание у дальней звезды — к ней (там и копать: добыча смотрит свою и ближние звёзды)
      if (Q && drills >= 1 && qn < 1 && used < cap * FULL && !nearStars(sh.star).includes(Q.star)) { flyTo(tbl, b, { star: Q.star, planet: Q.planet }, now, 'к заданию банка'); return; }
      if (Q && drills >= 1 && qn >= 1 && (qn >= Q.left || used >= cap * FULL)) {
        if (sh.star === Q.star && sh.planet === Q.planet) { const PB = World.pirateList().find(p => p.star === Q.star && p.planet === Q.planet && !(p.ship && p.ship.dead)), M = PB ? { col: baseCol(PB) } : markets(surfaceOf).find(m => m.star === Q.star && m.planet === Q.planet), S = M && surfOf(surfaceOf, Q.star, Q.planet);
          const r = S ? Colony.trade(M.col, S, sh, Q.key, Math.floor(qn), 'sell', 0, purse(b)) : null; if (r && r.sum) { b.earned = (b.earned || 0) + r.sum; stat('questDone'); stat('questSum', Math.round(r.sum)); }
          delete b.quest; }
        else { flyTo(tbl, b, { star: Q.star, planet: Q.planet }, now, 'задание банка'); return; } }
      // продать и докупить буры: трюм почти полон или буров нет
      // на рынок — трюм почти полон или буры кончились (тупик прогона 2026-12-31: при «буров меньше LOW» корабль улетал с планеты, не копнув, и кружил); у рынка
      // буры докупаются до DRILLS, а искать рынок с бурами по галактике — только когда их нет совсем
      if (used >= cap * FULL || drills < 1) {
        const M = market(tbl, b, surfaceOf, drills < 1, now);
        if (M) { if (M.e.star === sh.star && M.e.planet === sh.planet) { const g = sellAll(tbl, b, M.e, M.S); b.fresh = true; if (g) { b.earned = (b.earned || 0) + g; sold(b, M.key, g, now); } const ok = buyDrills(tbl, b, M.e, M.S, now);
            if (!ok && drills < 1) { b.waitN = (b.waitN || 0) + 1;
              // заказ идёт и будет не позже 2 ч — ждём его здесь; нет заказа или долго — к другому рынку
              const longW = !(b.drillEta - now <= 6 * 3600 * 1000) && !(M.e.col.jobs || []).some(j => j.owner === sh.owner);   // свой заказ идёт — ждём его здесь
              if (longW && b.waitN > 2) { (b.noDrill = b.noDrill || {})[M.key] = now; b.waitN = 0; }
              b.job = { kind: 'wait', until: now + COL.TICK_MS, why: longW ? 'ждёт буры' : 'ждёт заказ буров' }; return; }
            b.waitN = 0; }
          else { flyTo(tbl, b, { star: M.e.star, planet: M.e.planet }, now, drills < 1 ? 'за бурами' : 'продать добычу'); return; } }
        else if (drills < 1) { b.job = { kind: 'wait', until: now + COL.TICK_MS, why: 'буров нигде нет' }; return; }
      }
      // съём на месте всеми свободными шахтёрами, лучшие гексы первыми
      const S = surfOf(surfaceOf, sh.star, sh.planet);
      if (S && S.hexes && ((sh.cargo || {}).equip1 || 0) >= 1) {
        // сырья под буры меньше запаса — гексы с ним в цене втрое (иначе без буров и сырья на них вольный застревал навсегда)
        const glut = glutOf(b), keep = drillRaw(DRILLS), short = new Set(Object.keys(keep).filter(k => ((sh.cargo || {})[k] || 0) < keep[k]));
        const hv = h => { let v = 0; for (const k in h.res || {}) v += (h.res[k] || 0) * val(k) * (short.has(k) ? 3 : glut.has(k) ? GLUT_K : 1); return v + questVal(b, h); };
        const H = S.hexes.filter(h => !h.deck).map(h => ({ h, v: h.field ? 1 : hv(h) })).sort((x, y) => y.v - x.v);
        for (const x of H) { const r = Ship.harvest(tbl, sh, x.h, sh.star, sh.planet, now, true); if (r && r.err && /шахтёры корабля уже|нет буров|трюм полон/.test(r.err)) break; }
      }
      // дальше — следующее тело (быстрая добыча: не ждать такта на месте)
      const nb = nextBody(tbl, b, surfaceOf, now);
      if (nb) flyTo(tbl, b, { star: nb.star, planet: nb.planet }, now, 'добыча');
      else b.job = { kind: 'wait', until: now + COL.TICK_MS, why: 'нечего добывать рядом' };
    }
    function beat(tbl, surfaceOf, now) {
      if (typeof FREE_DESIGN === 'undefined' || !World.freeList) return;
      const B = L(); bases();
      for (const p of World.pirateList ? World.pirateList() : []) { baseCare(p, now); baseMake(p, now); }
      while (B.filter(b => b.tie == null).length < N) { const b = { id: newId() }; if (!spawn(b, now)) break; B.push(b); }
      // ЕЩЁ АВТОБОТЫ ПО БАЛАНСУ КОЛОНИИ (слово пользователя 2026-12-31: «число дополнительных автоботов растёт в системе, привязанных к ней, на каждые 500 000
      // баланса колонии»): привязанный (b.tie — звезда) рождается у своей колонии; баланс упал — погибший не возвращается. За ход — по одному на колонию.
      const extra = e => Math.floor(Math.max(0, e.col.crypto || 0) / EXTRA_CRYPTO), tied = st => B.filter(b => b.tie === st);
      for (const e of World.npcList()) if (e.col && !e.col.childNo && tied(e.star).length < extra(e)) { const b = { id: newId(), tie: e.star }; if (spawn(b, now)) B.push(b); }
      const T = Colony.tickAt(now), gone = new Set();
      for (const b of B) {
        if (b.deadAt) { if (now - b.deadAt < RESPAWN_MS) continue;
          if (b.tie != null) { const e = World.npcList().find(x => x.star === b.tie && x.col && !x.col.childNo); if (!e || tied(b.tie).filter(x => !x.deadAt).length >= extra(e)) { gone.add(b); continue; } }
          spawn(b, now); continue; }
        // содержание роботов: UPKEEP за такт; деньги кончились — смерть и новое рождение в другой системе с колонией
        if (b.tick == null) b.tick = T; if (T > b.tick) { b.crypto -= UPKEEP * (T - b.tick); b.tick = T; }
        if (b.crypto < 0 || (b.ship && b.ship.dead)) { stat(b.crypto < 0 ? 'deadMoney' : 'deadFight'); if (b.ship) Object.assign(b.ship, { dead: true, deadAt: now, deadWhy: b.crypto < 0 ? 'кончились деньги на содержание роботов' : b.ship.deadWhy }); if (b.ship) b.last = b.ship.design; b.deadAt = now; continue; }
        try { step(tbl, b, surfaceOf, now); } catch (err) { b.job = { kind: 'wait', until: now + COL.TICK_MS, why: 'сбой: ' + (err && err.message) }; }
      }
      if (gone.size) for (let i = B.length - 1; i >= 0; i--) if (gone.has(B[i])) B.splice(i, 1);
    }
    const views = now => L().filter(b => b.ship && !b.ship.dead && !b.deadAt).map(b => ({ b, name: name(b) }));
    return { beat, views, bases, atBase, nearBase, baseShip, nearStars, powOf, ecm1, chance, answer, demandOf, goodsVal, jettisonOf, purse, stat, PAID_MS, BOLD, N, START, UPKEEP, name, BASE_JOB_K, BASE_YARD_K, baseTasks, baseBuild, baseCare, baseCol, baseMarks, baseRate, yardQuote, yardOrder, baseVisit, baseMake, baseNeed };
  })();

  const baseYardOrder = (...a) => Free.yardOrder(...a);
  return { taskNear, raidOffers, raidTake, raidGive, raidDrop, raidStep, RAID, poiStep, kileo, kileoById, KILEO, Free, feeAt, feeOf, lotUnit, lotSight, baseYardOrder, battleShips, ownerPurse, bodyOf, sysOf, flyTo, exShipSell, exShipBack, exShipBuy, bankShipQuote, bankShipBuy, shipLots, shipLotList, shipLotBuy, shipLotBack, SHIP_LOT, loan: { onLoan, loanRepay, loanForgive, stat: loanStat }, fuelBuy, haulBusy, shipQuote, sellRev, makeQty, shipBuyStep, NPC_COLORS, slotOf, colorOf, signOf, signFor, ownedAt, colonyStars, shipColor, traderColor, stationPurse, doing, nextOf, beat, refill, born, dead, spotAt, pickSpot, tick, catchUp, pilot, subTick, traderFill, traderBeat, traderStep, traderRepair, REBORN, lossStep, colLoss, traderLoss, shipsView, flyK, allShips, sosList, keyOf, rescueStep, wreckComps, lootStep, lootValue, TRADER_ID, TRADER_CRYPTO, TR, RESCUE, exch, exLots, openLots, lotPrice, exStats, exList, exTake, exBuy, exAsk, exMean, exTasks, exTaskStep, exAllow, arbPlans, taskList, stageOpen, stageKeys, stageGive, slotLeft, carryAll, stagePick, stageDrop, stageBack, wayOf, EX, exPlan, exArrive, makeUnit, makeBuy };
})();
// КОЛОНИИ NPC, ВАХТЫ, СТАНЦИИ И ТОРГОВЦЫ — ШАГ ТАКТА ЯДРА (План «Ядро игры», шаг 3): тот же Npc.beat, бюджет — env.budget (0 — без предела)
const Free = Npc.Free;   // вольные корабли (этап 1, План «Вольные корабли»)
Core.stage('npc', (t, env) => Npc.beat(env.tbl, env.surfaceOf, t, env.budget || 0), 10);
// КОМАНДЫ ЯДРА: биржа и задания банка (План «Ядро игры», шаг 4)
Core.wrap(Npc, 'Npc', ['raidTake', 'raidGive', 'raidDrop', 'exList', 'exTake', 'exBuy', 'exShipSell', 'exShipBack', 'exShipBuy', 'bankShipBuy', 'baseYardOrder', 'shipLotList', 'shipLotBuy', 'shipLotBack', 'stagePick', 'stageDrop', 'stageBack']);

// ===== ДИПЛОМАТИЯ (слова пользователя 2026-12-31, ТЗ §8.42) =====
// Отношение каждой фракции (знак зодиака, ZODIAC) к игроку: −100…100 = события (state.dip.ev) + 10 за гражданство − 10, пока игрок запрещает фракции добычу
// на своей территории. События: сбитый корабль фракции −4; агрессия без уничтожения −1 за стычку; своя колония в системе, где есть фракция, −10 (раз при
// основании); торговля и задания +1 за каждые 10 000 оборота (остаток меньше 10 000 копится). Пороги (band) — что фракция разрешает. Числа — слова
// пользователя; «резкие» множители цен — его выбор из предложенных (2026-12-31). Земля на чужой планете (право на гекс, налог 20 %) — План, этап 2.
const Dip = (() => {
  const DAY = 86400000, CIT_MAX = 2, CIT_K = 10, BAN_K = 10, TURN_STEP = 10000, RANSOM_PT = 10000, FIGHT_GAP = 10 * 60 * 1000;
  const D = () => World.dip();
  const clamp = v => Math.max(-100, Math.min(100, v));
  // фракция хозяина: 'npc:<звезда>' — колония этой звезды; 'trader:<номер>' — колония системы торговца
  function signOfOwner(o) {
    o = String(o || ''); const W = World.npcList();
    if (o.startsWith('npc:')) { const e = World.npcOf(o); return e ? Npc.slotOf(e.col) : null; }
    if (o.startsWith('trader:')) { const t = World.traderList().find(x => x.id === +o.slice(7)); const e = t && W.find(x => x.star === t.colStar); return e ? Npc.slotOf(e.col) : null; }
    return null;
  }
  // фракция колонии NPC, её вахты или станции торговца; своя колония и колонии игроков — null
  const signOfCol = col => !col || col.pirate || (!col.npc && !col.station) || Colony.isPlayerCol(col) ? null : (S => S ? S.i : null)(Npc.signFor(col));
  const homeOf = i => World.npcList().find(x => x.col && x.col.npcSlot === i && !x.col.childNo) || null;
  const cit = () => D().cit;
  const base = i => D().ev[i] || 0;
  const rel = i => i == null ? 0 : clamp(base(i) + (cit().includes(i) ? CIT_K : 0) - (D().ban[i] ? BAN_K : 0));
  function add(i, d, why) {
    if (i == null || !d) return; const E = D().ev;
    E[i] = Math.max(-200, Math.min(200, (E[i] || 0) + d));
    const L = D().log; L.push({ t: Date.now(), i, d, why }); if (L.length > 60) L.splice(0, L.length - 60);
    if (typeof Core !== 'undefined' && Core.emit) Core.emit('note', { text: ZODIAC[i].sym + ' ' + ZODIAC[i].name + ': отношение ' + (d > 0 ? '+' : '') + d + ' (' + why + ') → ' + rel(i) });
  }
  // ЧТО РАЗРЕШАЕТ ФРАКЦИЯ ПРИ ОТНОШЕНИИ r (слова пользователя): пороги снизу вверх, права выше нуля копятся
  function band(r) {
    const B = { r, war: r <= -80, noTrade: r < -60, buyK: 1, noLand: r < 0, noMine: r < -40, mineK: 1, noTasks: r < -20, taskK: 1,
      citBuy: r >= 20, citFree: r >= 60, special: r >= 40, landK: 1, tax: 0.2, mineFree: r >= 80, name: '' };
    if (r <= -80) B.name = 'война: на посадке — выкуп или бой';
    else if (r < -60) B.name = 'не торгуют и не производят для вас; посадка, ремонт и заправка — можно';
    else if (r < -40) { B.buyK = 1.5; B.name = 'всё дороже на 50 %, земли и добычи нет'; }
    else if (r < -20) { B.buyK = 1.2; B.mineK = 1.2; B.name = 'всё дороже на 20 %, земли нет, добыча дороже, заданий нет'; }
    else if (r < 0) { B.taskK = 0.7; B.name = 'земли нет, цены обычные, задания на 30 % дешевле'; }
    else if (r < 20) B.name = 'земля и задания доступны';
    else if (r < 40) B.name = 'можно купить гражданство';
    else if (r < 60) B.name = 'хорошие отношения (спецзадания — позже)';
    else if (r < 80) { B.buyK = 0.8; B.name = 'гражданство бесплатно, цены на 20 % ниже'; }
    else { B.buyK = 0.8; B.landK = 0.5; B.tax = 0.1; B.name = 'земля вдвое дешевле, налог 10 %, добыча без платы'; }
    return B;
  }
  const bandOf = i => band(rel(i));
  // оборот торговли и заданий: +1 за каждые полные 10 000 (мелкие сделки копятся, пока не наберут 10 000)
  function turnover(i, sum) {
    if (i == null || !(sum > 0)) return; const T = D().turn; T[i] = (T[i] || 0) + sum;
    const n = Math.floor(T[i] / TURN_STEP); if (n >= 1) { T[i] -= n * TURN_STEP; add(i, n, 'оборот ' + (n * TURN_STEP).toLocaleString('ru')); }
  }
  // стычка с кораблём фракции: −1 раз за стычку (новая — после FIGHT_GAP без огня); уничтожен — итого −4
  function aggress(owner, shipId) {
    const i = signOfOwner(owner); if (i == null) return; const F = D().fight, k = String(shipId), now = Date.now();
    if (!F[k] || now - F[k] > FIGHT_GAP) add(i, -1, 'агрессия против корабля');
    F[k] = now; World.save();
  }
  function kill(owner, shipId) {
    const i = signOfOwner(owner); if (i == null) return; const F = D().fight, k = String(shipId);
    add(i, F[k] ? -3 : -4, 'уничтожен корабль'); delete F[k]; World.save();
  }
  // СВОЯ КОЛОНИЯ В СИСТЕМЕ ФРАКЦИИ: −10 каждой фракции, у которой в этой системе есть хозяйство (колония, вахта, станция) — раз при основании
  function step() {
    const S = D().colSeen; let ch = false;
    for (const e of World.colonyList()) {
      const k = e.star + ':' + e.planet; if (S[k]) continue;
      const signs = new Set(); for (const o of Npc.ownedAt(e.star)) { const z = Npc.signFor(o.col); if (z) signs.add(z.i); }
      for (const t of World.traderList()) if (t.station && t.station.star === e.star) { const z = Npc.signFor(t.station); if (z) signs.add(z.i); }
      S[k] = [...signs]; ch = true; for (const i of signs) add(i, -10, 'ваша колония в системе ' + ((World.galaxy().stars[e.star] || {}).name || ''));
    }
    if (ch) World.save();
  }
  // ГРАЖДАНСТВО: на старте — своей фракции (World.restart); купить — при 20+ (цена — суточная прибыль колонии фракции), при 60+ — даром; не больше двух
  function citPrice(i, surf) {
    const e = homeOf(i); if (!e) return null;
    if (bandOf(i).citFree) return 0;
    let p = 0; try { const d = Colony.dashboard(e.col, surf); p = Math.max(0, (d.profit || 0) * COL.DAY_TICKS); } catch (_) { p = 0; }
    return Math.ceil(p);
  }
  function citBuy(i, surf, purse) {
    i = +i; const C = cit(); if (C.includes(i)) return { err: 'вы уже гражданин' }; if (C.length >= CIT_MAX) return { err: 'гражданств не больше ' + CIT_MAX };
    if (rel(i) < 20) return { err: 'нужно отношение 20 и выше' };
    const e = homeOf(i); if (!e) return { err: 'у фракции сейчас нет колонии' };
    const price = citPrice(i, surf); if (price > 0 && !(purse.get() >= price)) return { err: 'не хватает денег: нужно ' + price.toLocaleString('ru') };
    if (price > 0) { purse.set(purse.get() - price); e.col.crypto = (e.col.crypto || 0) + price; }
    C.push(i); World.save();
    return { ok: true, price };
  }
  // ЗАПРЕТ ДОБЫЧИ ФРАКЦИИ НА ВАШЕЙ ТЕРРИТОРИИ: −10, пока действует (rel); по умолчанию разрешено
  function setBan(i, on) { i = +i; if (on) D().ban[i] = Date.now(); else delete D().ban[i]; World.save(); return rel(i); }
  const banned = i => i != null && !!D().ban[i];
  // ПРАВО ДОБЫЧИ КОРАБЛЯМИ НА ПЛАНЕТАХ ФРАКЦИИ НА СУТКИ: 5 % её баланса (× наценка порога); 80+ — без платы; ниже −40 — не продают
  function minePrice(i) { const e = homeOf(i), B = bandOf(i); if (!e || B.noMine) return null; return B.mineFree ? 0 : Math.ceil(0.05 * Math.max(0, e.col.crypto || 0) * B.mineK); }
  function mineBuy(i, purse) {
    i = +i; const e = homeOf(i), p = minePrice(i); if (p == null) return { err: e ? 'фракция не разрешает вам добычу' : 'у фракции сейчас нет колонии' };
    if (p > 0 && !(purse.get() >= p)) return { err: 'не хватает денег: нужно ' + p.toLocaleString('ru') };
    if (p > 0) { purse.set(purse.get() - p); e.col.crypto = (e.col.crypto || 0) + p; turnover(i, p); }
    D().mine[i] = Date.now() + DAY; World.save(); return { ok: true, price: p, until: D().mine[i] };
  }
  const mineOk = i => i != null && (bandOf(i).mineFree || (D().mine[i] || 0) > Date.now());
  // ВОЙНА (−80 и ниже): выкуп при посадке — 10 000 за каждый пункт до −79 (слово пользователя), отношение становится −79
  function ransomOf(i) { const r = rel(i); return r <= -80 ? (-79 - r) * RANSOM_PT : 0; }
  function ransom(i, purse) {
    i = +i; const p = ransomOf(i); if (!(p > 0)) return { ok: true, price: 0 };
    if (!(purse.get() >= p)) return { err: 'не хватает денег: нужно ' + p.toLocaleString('ru') };
    const e = homeOf(i); purse.set(purse.get() - p); if (e) e.col.crypto = (e.col.crypto || 0) + p;
    add(i, -79 - rel(i), 'выкуп'); World.save(); return { ok: true, price: p };
  }
  // ЗЕМЛЯ НА ПЛАНЕТЕ ФРАКЦИИ (слова пользователя 2026-12-31: «купить право постройки на гексе, где уже есть у фракции колония. Каждый гекс стоит суточной
  // прибыли среднего гекса планеты и потом 20 % налог на добычу чистой продукцией (поступает на склад колонии владельца) — выдаётся в инвентарь, действует
  // сутки, потом аннулируется (без сноса постройки)»; «80…100 земля дешевле, налог ниже» — −50 % и 10 %; земли нет при отношении ниже нуля).
  // Право — запись state.dip.land { star, planet, q, r, o — хозяин планеты, i, until, used }; заложенная по нему стройка помнит хозяина (site.tax → b.tax),
  // налог с добычи здания — в такте колонии (colony.js, «1. добыча»). Сутки прошли, право не использовано — пропадает.
  // Суточная прибыль среднего гекса: на каждом гексе — лучшая из четырёх шахт 1 уровня (Colony.mineOutput) по ценности сырья, среднее × тактов в сутках.
  const MINES = ['mine_s', 'mine_c', 'mine_e', 'mine_b'];
  function hexDay(surf) {
    if (!surf || !surf.hexes) return 0; let sum = 0, n = 0;
    for (const h of surf.hexes) { if (h.deck) continue; let best = 0;
      for (const k of MINES) { const o = Colony.mineOutput(h, k, 1); let v = 0; for (const r in o) v += o[r] * (RESOURCE_VALUE[r] || 0); best = Math.max(best, v); }
      sum += best; n++; }
    return n ? sum / n * COL.DAY_TICKS : 0;
  }
  const lands = () => { const L = D().land = (D().land || []).filter(x => x.used || x.until > Date.now()); return L; };
  const landAt = (star, planet, q, r) => lands().find(x => !x.used && x.star === star && x.planet === planet && x.q === q && x.r === r) || null;
  const landPlanet = (star, planet) => lands().some(x => !x.used && x.star === star && x.planet === planet);
  function landPrice(star, planet, surf) {
    const o = World.planetOwner(star, planet), i = signOfOwner(o); if (i == null) return { err: 'планета не принадлежит фракции' };
    const B = bandOf(i); if (B.noLand) return { err: 'фракция не продаёт вам землю (отношение ' + rel(i) + ', нужно 0 и выше)', i };
    return { i, o, price: Math.ceil(hexDay(surf) * B.landK), tax: B.tax };
  }
  function landBuy(star, planet, q, r, surf, purse) {
    const P = landPrice(star, planet, surf); if (P.err) return P;
    const hex = surf && surf.hexes.find(h => h.q === q && h.r === r); if (!hex || hex.deck) return { err: 'нет такого гекса' };
    if (Colony.hexBuilt(star, planet, hex)) return { err: 'гекс застроен' };
    if (landAt(star, planet, q, r)) return { err: 'право на этот гекс у вас уже есть' };
    if (!(purse.get() >= P.price)) return { err: 'не хватает денег: нужно ' + P.price.toLocaleString('ru') };
    const e = homeOf(P.i); purse.set(purse.get() - P.price); if (e) e.col.crypto = (e.col.crypto || 0) + P.price; turnover(P.i, P.price);
    const x = { star, planet, q, r, o: P.o, i: P.i, until: Date.now() + DAY, used: false }; lands().push(x); World.save();
    return { ok: true, price: P.price, until: x.until };
  }
  function landUse(star, planet, q, r) { const x = landAt(star, planet, q, r); if (x) { x.used = true; World.save(); } return x; }
  // налог с добычи здания на чужой земле: 20 %, при отношении 80+ — 10 %; колония хозяина — дом фракции или станция торговца
  const taxRate = o => { const i = signOfOwner(o); return i == null ? 0.2 : bandOf(i).tax; };
  function taxCol(o) {
    o = String(o || ''); if (o.startsWith('npc:')) { const e = World.npcOf(o); return e ? e.col : null; }
    if (o.startsWith('trader:')) { const t = World.traderList().find(x => x.id === +o.slice(7)); return t ? t.station : null; }
    return null;
  }
  return { rel, band, bandOf, signOfOwner, signOfCol, homeOf, cit, citPrice, citBuy, setBan, banned, minePrice, mineBuy, mineOk, ransomOf, ransom,
    aggress, kill, turnover, step, add, log: () => D().log, CIT_MAX, TURN_STEP,
    hexDay, lands, landAt, landPlanet, landPrice, landBuy, landUse, taxRate, taxCol };
})();
Core.wrap(Dip, 'Dip', ['citBuy', 'setBan', 'mineBuy', 'ransom', 'aggress', 'kill', 'landBuy']);
