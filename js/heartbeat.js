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

  // ПРОКРУТКА МИРА НА СТАРТЕ (World.warm, слово пользователя 2026-12-18): колонии NPC и торговцы живут сутки до игрока.
  // Те же Npc.beat по тактам, что и в игре, только время задано, а не настенное, и без бюджета; кусками по ~40 мс, чтобы
  // страница рисовала полосу. Корабль игрока не двигается — его часы начинаются «сейчас».
  let warming = false;
  // СЕТЕВАЯ ИГРА (js/online.js): мир NPC считает сервер — страница его не крутит и не прокручивает
  const NET = typeof OURO_NET !== 'undefined' && !!OURO_NET;
  function warmUp() {
    if (NET) return false;
    const w = World.warm(); if (!w || warming) return !!w;
    warming = true;
    const t0 = w.t0 || w.t, box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;' +
      'background:rgba(4,8,18,0.82);color:#dce7ff;font:15px system-ui,sans-serif;text-align:center';
    const totalH = Math.max(1, Math.round((Date.now() - t0) / 3600000)), days = Math.round(totalH / 24);
    const dw = n => n % 10 === 1 && n % 100 !== 11 ? 'сутки' : 'суток';
    box.innerHTML = '<div style="width:min(320px,80vw)"><div>Мир живёт ' + (days <= 1 ? 'сутки' : days + ' ' + dw(days)) + ' до вашего прилёта…</div>' +
      '<div style="margin-top:12px;height:6px;border-radius:3px;background:#1c2a44;overflow:hidden">' +
      '<div id="warm-bar" style="height:100%;width:0;background:#7fb6ff"></div></div>' +
      '<div id="warm-txt" style="margin-top:8px;font-size:13px;opacity:.7"></div></div>';
    document.body.appendChild(box);
    let t = w.t;
    const step = () => {
      const end = Date.now(), lim = performance.now() + 40;
      try {
        while (t < end && performance.now() < lim) { Npc.beat(tbl, surfaceOf, t, 0); t = Math.min(end, t + COL.TICK_MS); }
      } catch (err) { console.error('прокрутка мира', err); t = end; }
      const k = Math.max(0, Math.min(1, (t - t0) / Math.max(1, end - t0)));
      document.getElementById('warm-bar').style.width = (k * 100).toFixed(1) + '%';
      document.getElementById('warm-txt').textContent = totalH > 48 ? Math.round(k * totalH / 24 * 10) / 10 + ' сут из ' + Math.round(totalH / 24) : Math.round(k * totalH) + ' ч из ' + totalH;
      if (t < end) { World.setWarm({ t0, t }); setTimeout(step, 0); return; }
      Npc.beat(tbl, surfaceOf, Date.now(), 0);
      World.setWarm(null);
      box.remove(); warming = false;
      beat();
    };
    World.setWarm({ t0, t });
    setTimeout(step, 0);
    return true;
  }

  function beat() {
    if (!tbl || warming) return;
    if (typeof Npc !== 'undefined' && warmUp()) return;
    // Стартовая колония: игрок начинает на своей планете, и хозяйство у него уже есть — вместе
    // со стартовым капиталом (ТЗ §8.8). Ставится один раз, общим кодом из colony.js.
    Ship.ensureStartColony(tbl, surfaceOf);
    // Двенадцать чужих колоний живут своим ходом (ТЗ §8.32): догнать, похоронить погибшие,
    // досеять до двенадцати. Экономика у них общая с игроком — js/colony.js.
    // Бюджет 60 мс на пульс: такт NPC с рейсами дорогой, отставание догоняется за несколько пульсов.
    if (typeof Npc !== 'undefined' && !NET) Npc.beat(tbl, surfaceOf, Date.now(), 60);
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
    if (typeof Routes !== 'undefined') { Routes.tickWorld(tbl, now); routeGuard(); }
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
  // ЗАСЛОН АВТОРЕЙСА — интерфейс (перенесён из routes.js: логика игры экрана не трогает)
  // ---------- заслон на экранах системы и галактики ----------
  // Корабль в рейсе ведёт колония — вручную его не водят (ни щелчком по карте, ни скачком).
  // Пока активен такой корабль, экран показывает, где он, и предлагает колонию, снятие с рейса
  // или другой корабль флота. Рейс кончился — страница перезагружается и корабль снова в руках.
  const shipLabel = s => (s.design || 'корабль') + ' #' + s.id;
  function routeGuard() {
    const ship = World.active();
    let el = document.getElementById('route-guard');
    if (!ship.route) { if (el) location.reload(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'route-guard';
      el.style.cssText = 'position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;'
        + 'background:rgba(4,6,12,.62);font:14px system-ui,sans-serif;color:#dfe6f2';
      document.body.appendChild(el);
      el.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        const s = World.active();
        if (b.dataset.g === 'colony') location.href = World.planetUrl(s.route ? s.route.home.star : s.star, s.route ? s.route.home.planet : s.planet);
        if (b.dataset.g === 'stop') { Routes.stop(s, Date.now()); World.save(); routeGuard(); }
        if (b.dataset.g === 'pick') { const o = World.fleet().find(x => x.id === +b.dataset.id); if (o) { World.setActive(o.id); location.href = Notify.shipUrl(o); } }
      });
    }
    const others = World.fleet().filter(x => x.id !== ship.id && !x.route);
    const btn = 'style="margin:4px;padding:8px 14px;border-radius:8px;border:1px solid #3a4a66;background:#16203a;color:#dfe6f2;cursor:pointer"';
    el.innerHTML = '<div style="max-width:440px;padding:18px 20px;border-radius:12px;background:#0d1424;border:1px solid #2a3858">'
      + '<div style="font-weight:600;margin-bottom:6px">' + shipLabel(ship) + ' в авторейсе</div>'
      + '<div style="opacity:.85;margin-bottom:12px">' + Routes.status(ship, Date.now()) + '. Корабль ведёт колония — вручную им сейчас не управлять.</div>'
      + '<button data-g="colony" ' + btn + '>К колонии</button>'
      + (ship.route.stop ? '' : '<button data-g="stop" ' + btn + '>Снять с рейса</button>')
      + others.map(o => '<button data-g="pick" data-id="' + o.id + '" ' + btn + '>Взять ' + shipLabel(o) + '</button>').join('')
      + '</div>';
  }
})();
