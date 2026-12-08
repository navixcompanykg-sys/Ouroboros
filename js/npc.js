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
    return { star: starId, planet: i, gstar: st, p: generateSystem(st).planets[i] };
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
    col.ship = { id: -1, npc: true, landed: true, pax: NPC_POP, cargo: {} };
    col.auto = true;                     // автостройка: NPC играет сам (ТЗ §8.22)
    col.npc = true;
    // Колония поднимается ПУСТОЙ, а весь запас лежит в ТРЮМЕ её корабля — ровно как у игрока
    // (ТЗ §8.35). Берём тот же START_LOAD и тот же складской набор, не вторым списком чисел.
    const stock = Colony.startStock();
    for (const k in stock) Colony.add(col.ship.cargo, k, stock[k]);
    for (const k in START_LOAD) if (k !== 'pax') Colony.add(col.ship.cargo, k, START_LOAD[k]);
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

  // Шаг жизни: догнать все колонии до «сейчас», похоронить погибшие, доселить мир до двенадцати.
  function beat(tbl, surfaceOf, now) {
    if (typeof Colony === 'undefined' || typeof World.npcList !== 'function') return null;
    let died = 0;
    for (const e of World.npcList()) {
      const surf = surfaceOf(e.star, e.planet);
      if (!surf) continue;
      Colony.advance(e.col, surf, now);
      if (dead(e.col)) { World.dropNpc(e.star, e.planet); died++; }
    }
    const born = refill(now, surfaceOf);
    if (died || born) World.save();
    return { died, born, alive: World.npcList().length };
  }

  return { beat, refill, born, dead, spotAt, pickSpot };
})();
