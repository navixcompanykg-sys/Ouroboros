// Пульс экономики на экранах, где нет панели колонии (карта системы и карта галактики).
// Колонии добывают сами по тактам реального времени, корабль ест пищу где бы ни был — значит и
// оповещения («трюм забит», «жизнеобеспечение истощено больше чем наполовину») должны доходить
// до игрока, пока он летит в другом месте. Щелчок по оповещению ведёт к кораблю (js/notify.js).
//
// Раз в пять секунд: догнать активный корабль и все колонии. Поверхности колоний
// пересоздаются из seed (generateSurface) и кэшируются — в хранилище они не лежат.
(() => {
  if (typeof Colony === 'undefined' || typeof Ship === 'undefined') return;
  let tbl = null;
  const surfaces = {};

  function surfaceOf(star, planet) {
    const k = star + ':' + planet;
    if (surfaces[k] !== undefined) return surfaces[k];
    const gstar = World.galaxy().stars[star];
    if (!gstar) return (surfaces[k] = null);
    const p = sysBody(generateSystem(gstar), planet);
    return (surfaces[k] = p ? generateSurface(p, gstar) : null);
  }

  function beat() {
    if (!tbl) return;
    // Стартовая колония: игрок начинает на своей планете, и хозяйство у него уже есть — вместе
    // со стартовым капиталом (ТЗ §8.8). Ставится один раз, общим кодом из colony.js.
    Ship.ensureStartColony(tbl, surfaceOf);
    // Двенадцать чужих колоний живут своим ходом (ТЗ §8.32): догнать, похоронить погибшие,
    // досеять до двенадцати. Экономика у них общая с игроком — js/colony.js.
    // Бюджет 60 мс на пульс: такт NPC с рейсами дорогой, отставание догоняется за несколько пульсов.
    if (typeof Npc !== 'undefined') Npc.beat(tbl, surfaceOf, Date.now(), 60);
    const now = Date.now();
    // Масса корпуса — для ручного полёта с грузом (Ship.flightK): у экранов системы и галактики
    // таблицы нет при открытии, они берут её отсюда.
    // Первый такт с таблицей — тоже повод пересчитать: до неё экраны считали корабль запасным
    // расчётом (shipStatsBuiltin), и если масса корпуса уже была сохранена, события не было вовсе —
    // ручной полёт так и шёл на чужих числах (найдено 2026-12-06: разгон 2,9 вместо 28,5).
    let hullChanged = !beat.done; beat.done = true;
    for (const s of World.fleet()) { const was = s.hullT; Ship.rememberHull(tbl, s); if (s.hullT !== was) hullChanged = true; }
    if (hullChanged) dispatchEvent(new Event('ouro:hull'));
    // Авторейсы всего флота (js/routes.js): события по порядку времени, колонии доводятся до
    // минуты прилёта — раньше, чем ниже их догонят до «сейчас».
    if (typeof Routes !== 'undefined') { Routes.tickWorld(tbl, now); Routes.guard(); }
    const ship = World.active();
    // Корабль в рейсе живёт по своим фазам — его ведёт Routes, здесь не трогаем.
    if (ship.route) { World.save(); for (const { star, planet, col } of World.colonyList()) { const s = surfaceOf(star, planet); if (s) Colony.advance(col, s, now); } World.save(); return; }
    // Корабль: добыча идёт только там, где он сел; здесь поверхности нет — значит только пища.
    // Корабль на добыче в секторе поля астероидов (ТЗ §5.10) копает и здесь: поверхности-экрана у сектора нет.
    const fieldSurf = ship.landed && ship.mine && typeof isSectorIndex === 'function' && isSectorIndex(ship.planet) ? surfaceOf(ship.star, ship.planet) : null;
    const r = Ship.advance(tbl, ship, fieldSurf, now);
    if (r.full) Notify.shipAlert(ship, 'full', 'Трюм забит: ' + (ship.design || 'корабль') + ' #' + ship.id + ' больше не берёт добычу', '');
    else Notify.drop('ship' + ship.id + ':full');
    if (r.justLow) Notify.shipAlert(ship, 'low',
      'Жизнеобеспечение ' + (ship.design || 'корабль') + ' #' + ship.id + ' истощено больше чем наполовину — нужно пополнить пищей', 'bad');
    if (!r.low) Notify.drop('ship' + ship.id + ':low');
    // БЕЗ ЭНЕРГИИ (решение пользователя 2026-12-06): час на то, чтобы заметить, потом экипаж гибнет.
    if (r.died) Notify.shipAlert(ship, 'power',
      'Экипаж ' + (ship.design || 'корабля') + ' #' + ship.id + ' погиб: энергия кончилась, жизнеобеспечение встало', 'bad');
    else if (r.noPower) Notify.shipAlert(ship, 'power',
      (ship.design || 'Корабль') + ' #' + ship.id + ' без энергии: нет ни заряда в баке, ни сырья на новый — экипаж продержится час', 'bad');
    else Notify.drop('ship' + ship.id + ':power');
    // SOS (слово пользователя 2026-12-13): жизнеобеспечение кончилось — корабль встал и ждёт помощи.
    if (r.sos) Notify.shipAlert(ship, 'sos', 'SOS: ' + (ship.design || 'корабль') + ' #' + ship.id + ' — жизнеобеспечение кончилось, корабль встал. Нужна пища: колония или ремонтный корабль', 'bad');
    else Notify.drop('ship' + ship.id + ':sos');

    for (const { star, planet, col } of World.colonyList()) {
      const surf = surfaceOf(star, planet);
      if (surf) Colony.advance(col, surf, now);
    }
    World.save();
  }

  Store.load('parts').then(got => {
    tbl = loadParts(got.data);
    Colony.setHoldUnit(partParam(tbl, 'cargo', 'capSolid', 1) + partParam(tbl, 'cargo', 'capGas', 1));
    Colony.setMasses(tbl);   // трюм и склад меряются массой
    // Расценки зданий ведёт пользователь (prices.html → data/prices.json).
    Store.load('prices').then(r => Colony.setPrices(r.data));
    beat();
  });
  setInterval(beat, 5000);
})();
