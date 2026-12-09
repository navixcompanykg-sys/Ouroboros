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
    busy.add(World.startStarId());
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
    col.floraBase = Math.round((spot.p.composition.find(x => x.key === 'flora') || {}).value || 0);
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
      const spot = pickSpot(taken);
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
      putColony: (s2, i2, c) => { ownPurse(c, c.crypto || 0); c.npc = true; subs[s2 + ':' + i2] = c; },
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
    if (died || born) World.save();
    return { died, born, alive: World.npcList().length };
  }

  return { beat, refill, born, dead, spotAt, pickSpot, tick, catchUp, pilot };
})();
