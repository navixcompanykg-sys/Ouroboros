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
        while (t < end && performance.now() < lim) { Core.tick(t, { tbl, surfaceOf, budget: 0, only: ['npc'] }); t = Math.min(end, t + COL.TICK_MS); }
      } catch (err) { console.error('прокрутка мира', err); t = end; }
      const k = Math.max(0, Math.min(1, (t - t0) / Math.max(1, end - t0)));
      document.getElementById('warm-bar').style.width = (k * 100).toFixed(1) + '%';
      document.getElementById('warm-txt').textContent = totalH > 48 ? Math.round(k * totalH / 24 * 10) / 10 + ' сут из ' + Math.round(totalH / 24) : Math.round(k * totalH) + ' ч из ' + totalH;
      if (t < end) { World.setWarm({ t0, t }); setTimeout(step, 0); return; }
      Core.tick(Date.now(), { tbl, surfaceOf, budget: 0, only: ['npc'] });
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
    Core.setSurfaces(surfaceOf);
    if (typeof Npc !== 'undefined' && warmUp()) return;
    if (typeof Dip !== 'undefined') { try { Dip.step(); } catch (err) { console.error('дипломатия', err); } }   // своя колония в системе фракции — −10 (Dip.step)
    // ПОГИБЛИ ВСЕ КОРАБЛИ (слово пользователя 2026-12-31: «выбор на старте… и возрождение после смерти — потери всех кораблей; при этом колонии игрока тоже все
    // снимаются»): сразу выбор старта; новый старт (World.restart) снимает флот, колонии, склады внаём и заказы игрока
    { const F = World.fleet(); if (F.length && F.every(s => s.dead) && World.askStart && !World.pickStart()) World.askStart(); }
    // ВЫБОР СТАРТА (World.pickStart, start.html): мир прокручен — новая игра и «Начать заново» сперва выбирают знак и корабль
    if (World.pickStart && World.pickStart() && !/start.html$/.test(location.pathname) && window.top === window) { location.replace('start.html'); return; }
    // Стартовая колония: игрок начинает на своей планете, и хозяйство у него уже есть — вместе
    // со стартовым капиталом (ТЗ §8.8). Ставится один раз, общим кодом из colony.js.
    // ТАКТ МИРА — ЯДРО (js/core.js Core.tick, План «Ядро игры», шаг 3): start (стартовая колония) → npc (двенадцать чужих колоний,
    // торговцы; бюджет 60 мс — такт NPC дорогой, отставание догоняется за несколько пульсов; в сетевой игре — сервер) → hull (масса
    // корпуса для ручного полёта) → fleet (авторейсы) → ship (активный корабль) → colonies (колонии игрока). Здесь — только показ.
    const now = Date.now();
    const res = Core.tick(now, { tbl, surfaceOf, budget: 60, only: ['start', 'hull', 'fleet', 'tasks', 'ship', 'colonies'].concat(typeof Npc !== 'undefined' && !NET ? ['npc'] : []) });
    // Масса корпуса — для ручного полёта с грузом (Ship.flightK): у экранов системы и галактики
    // таблицы нет при открытии, они берут её отсюда.
    // Первый такт с таблицей — тоже повод пересчитать: до неё экраны считали корабль запасным
    // расчётом (shipStatsBuiltin), и если масса корпуса уже была сохранена, события не было вовсе —
    // ручной полёт так и шёл на чужих числах (найдено 2026-12-06: разгон 2,9 вместо 28,5).
    const hullChanged = !beat.done || res.hull; beat.done = true;
    if (hullChanged) dispatchEvent(new Event('ouro:hull'));
    // Авторейсы всего флота (js/routes.js): события по порядку времени, колонии доводятся до
    // минуты прилёта — раньше, чем ниже их догонят до «сейчас».
    if (typeof Routes !== 'undefined') routeGuard();
    const ship = World.active();
    // Корабль в рейсе живёт по своим фазам — его ведёт Routes (шаг fleet), оповещений шага ship нет.
    if (ship.route || !res.ship) { World.save(); return; }
    const r = res.ship;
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
    if (!ship.route && !ship.task) { if (el) location.reload(); return; }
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
        if (b.dataset.g === 'stop') { if (s.task) Ship.setTask(s, null); else Routes.stop(s, Date.now()); World.save(); routeGuard(); }
        if (b.dataset.g === 'pick') { const o = World.fleet().find(x => x.id === +b.dataset.id); if (o) { World.setActive(o.id); location.href = Notify.shipUrl(o); } }
      });
    }
    const others = World.fleet().filter(x => x.id !== ship.id && !x.route && !x.task);
    const btn = 'style="margin:4px;padding:8px 14px;border-radius:8px;border:1px solid #3a4a66;background:#16203a;color:#dfe6f2;cursor:pointer"';
    el.innerHTML = '<div style="max-width:440px;padding:18px 20px;border-radius:12px;background:#0d1424;border:1px solid #2a3858">'
      + '<div style="font-weight:600;margin-bottom:6px">' + shipLabel(ship) + (ship.task ? ' на автозадаче' : ' в авторейсе') + '</div>'
      + '<div style="opacity:.85;margin-bottom:12px">' + (ship.task ? AutoTask.status(ship) : Routes.status(ship, Date.now())) + '. Корабль ведёт автомат — вручную им сейчас не управлять.</div>'
      + '<button data-g="colony" ' + btn + '>К колонии</button>'
      + (ship.route && ship.route.stop ? '' : '<button data-g="stop" ' + btn + '>' + (ship.task ? 'Снять задачу' : 'Снять с рейса') + '</button>')
      + others.map(o => '<button data-g="pick" data-id="' + o.id + '" ' + btn + '>Взять ' + shipLabel(o) + '</button>').join('')
      + '</div>';
  }
})();
