// Панель колонии и флота на экране планеты.
//
// ОРГАНИЗАЦИЯ МЕНЮ — КАК В V2 (`client/planet.html`, требование пользователя): наверху строка
// разделов, ниже один раздел за раз; у склада — полоса вместимости и «⇄ Перегрузка», у стройки —
// список построек и модалка с ценой, описанием и кнопкой «Построить».
//   КОРАБЛЬ · СКЛАД · СТРОИТЕЛЬСТВО · ВЕРФЬ · ФЛОТ
//
// Расчёт колонии и корабля — в js/colony.js (общие числа с tools/colony.js), здесь только
// интерфейс. Карту рисует js/planet.js, он же даёт выбранный гекс через PlanetUI.init.
const PlanetUI = (() => {
  const $ = id => document.getElementById(id);
  let tbl = null, col = null, ctxRef = null, view = 'ship', modal = null, lowOrbit = false;
  let rTarget = 'need', rScan = null;   // раздел «Рейсы»: цель и последний скан (кэш на 10 с)

  // Раздел открыт поверх карты (sectOpen) и окно гекса (hexOpen) — состояние экрана планеты.
  let sectOpen = false, hexOpen = null, sectShown = null;
  // закрыть попап конструктора: сборки могли смениться — раздел перерисовать (findDesign перечитает библиотеку сам)
  window.OURO_INSIDE_CLOSE = () => { const w = document.getElementById('inside'); if (!w) return; w.hidden = true; document.getElementById('inside-f').src = 'about:blank'; sectShown = null; render(); };   // sectShown — какой раздел сейчас нарисован
  // Подвкладка склада (решение пользователя 2026-12-10): что лежит, что добывается, что делают.
  let whTab = 'have';
  const VIEWS = [['ship', 'Корабль'], ['wh', 'Склад'], ['build', 'Строительство'],
    ['prod', 'Производство'], ['route', 'Рейсы'], ['yard', 'Верфь'], ['fleet', 'Флот']];

  async function init(c) {
    ctxRef = c;
    lowOrbit = !!(PLANET_TYPES[ctxRef.planet.type] || {}).lowOrbit;
    const got = await Store.load('parts');
    tbl = loadParts(got.data);
    // «постройка = два трюма»: размер трюма берём из таблицы пользователя, а не из головы
    Colony.setHoldUnit(partParam(tbl, 'cargo', 'capSolid', 1) + partParam(tbl, 'cargo', 'capGas', 1));
    Colony.setMasses(tbl);   // трюм и склад меряются массой
    // Расценки зданий ведёт пользователь (prices.html → data/prices.json).
    Store.load('prices').then(r => Colony.setPrices(r.data));
    col = World.colony(ctxRef.gstar.id, ctxRef.planet.index);
    Ship.ensureStart(World.active());
    // СТАРТОВАЯ КОЛОНИЯ: условие и постройка — в colony.js (Ship.ensureStartColony), чтобы она
    // появлялась и на картах системы и галактики, а не только при заходе на экран планеты.
    if (!col && !World.colonyList().length && !World.isTrader() && ctxRef.gstar.id === World.startStarId()
        && ctxRef.planet.habitable && !lowOrbit) {
      found(World.active(), true);
    }
    // ?sect=route — открыть раздел сразу: меню корабля (ship.html) шлёт сюда за настройкой авторейса.
    const want = new URLSearchParams(location.search).get('sect');
    if (want && SECTIONS.some(v => v[0] === want)) { view = want; sectOpen = true; }
    bind();
    tick();
    setInterval(tick, 1000); // раз в секунду: пища расходуется непрерывно, такт — раз в 10 минут
  }

  // ---------- такт ----------
  let npcAt = 0; const npcSurfs = {};
  const npcSurf = (star, planet) => { const k = star + ':' + planet; if (npcSurfs[k] !== undefined) return npcSurfs[k];
    const g = World.galaxy().stars[star], p = g && sysBody(generateSystem(g), planet); return (npcSurfs[k] = p ? generateSurface(p, g) : null); };
  function tick() {
    const now = Date.now();
    // Авторейсы всего флота — первыми: прилёт к колонии доводит её до своей минуты и выгружается.
    Routes.tickWorld(tbl, now);
    Core.tick(now, { tbl, only: ['tasks'] });   // автозадачи кораблей игрока (js/autotask.js)
    // ПУЛЬС МИРА NPC И НА ЭКРАНЕ ПЛАНЕТЫ (2026-12-30): прежде колонии NPC крутились только на картах (heartbeat.js) — заказ у чужой колонии стоял, пока игрок
    // здесь. Раз в 5 с, бюджет 60 мс, как пульс карт; сетевая игра — мир считает сервер; мир ещё не прокручен (World.warm) — его прокрутят карты.
    if (now - npcAt >= 5000 && !(typeof OURO_NET !== 'undefined' && OURO_NET) && typeof Npc !== 'undefined' && !(World.warm && World.warm())) {
      npcAt = now; Core.tick(now, { tbl, surfaceOf: npcSurf, budget: 60, only: ['npc'] }); }
    const ship = World.active();
    Ship.rememberHull(tbl, ship);   // масса корпуса для ручного полёта с грузом (Ship.flightK)
    const here = ship.star === ctxRef.gstar.id && ship.planet === ctxRef.planet.index && ship.landed;
    // Корабль в рейсе ведёт Routes — второй раз его не двигаем.
    const r = ship.route ? { full: false, justLow: false, low: false } : Ship.advance(tbl, ship, here ? ctxRef.surf : null, now);
    if (r.full) Notify.shipAlert(ship, 'full', 'Трюм забит: ' + shipName(ship) + ' больше не берёт добычу', '');
    else Notify.drop('ship' + ship.id + ':full');
    if (r.justLow) Notify.shipAlert(ship, 'low',
      'Жизнеобеспечение ' + shipName(ship) + ' истощено больше чем наполовину — нужно пополнить пищей', 'bad');
    if (!r.low) Notify.drop('ship' + ship.id + ':low');
    // БЕЗ ЭНЕРГИИ (решение пользователя 2026-12-06): час на то, чтобы заметить, потом экипаж гибнет.
    if (r.died) Notify.shipAlert(ship, 'power',
      'Экипаж ' + shipName(ship) + ' погиб: энергия кончилась, жизнеобеспечение встало', 'bad');
    else if (r.noPower) Notify.shipAlert(ship, 'power',
      shipName(ship) + ' без энергии: нет ни заряда в баке, ни сырья на новый — экипаж продержится час', 'bad');
    else Notify.drop('ship' + ship.id + ':power');
    // SOS (слово пользователя 2026-12-13): жизнеобеспечение кончилось — корабль встал и ждёт помощи.
    if (r.sos) Notify.shipAlert(ship, 'sos', 'SOS: ' + shipName(ship) + ' — жизнеобеспечение кончилось, корабль встал. Нужна пища: колония или ремонтный корабль', 'bad');
    else Notify.drop('ship' + ship.id + ':sos');
    if (col) Colony.advance(col, ctxRef.surf, now);
    World.save();
    render();
  }

  // Имя корабля — своё, если игрок задал его в меню корабля (ships.js shipName), иначе дизайн с номером.
  const shipName = s => s.name || (s.design || 'корабль') + ' #' + s.id;
  const n0 = v => Math.round(v).toLocaleString('ru');
  // Буры шахтёра в трюме (компонент «Оборудование» уровня шахтёров): 1 штука на съём.
  const drillCount = ship => Ship.miners(ship).filter((t, i, a) => a.indexOf(t) === i)
    .reduce((s, t) => s + ((ship.cargo || {})[Ship.drillKey(t)] || 0), 0);
  const drillText = ship => n0(drillCount(ship)) + ' · доля гекса ' + Math.round(Ship.mineShare(ship) * 100) + ' %';
  const resName = k => k === 'food' ? 'Пища'
    : (RAW_ALL.find(r => r.key === k) || {}).name
    || (MAT_TYPE[k.slice(0, -1)] ? Colony.compName(k.slice(0, -1), +k.slice(-1)) : k);
  const hrs = ticks => {
    const m = ticks * 10;
    return m >= 1440 ? Math.floor(m / 1440) + ' сут ' + Math.round(m % 1440 / 60) + ' ч'
      : m >= 60 ? Math.floor(m / 60) + ' ч ' + Math.round(m % 60) + ' мин' : Math.round(m) + ' мин';
  };
  const bar = (frac, warn) => '<div class="bar' + (warn ? ' warn' : '') + '"><i style="width:' +
    Math.max(0, Math.min(1, frac)) * 100 + '%"></i></div>';
  const kv = (k, v) => '<div class="kv"><span>' + k + '</span><b>' + v + '</b></div>';

  // ---------- отрисовка ----------
  // ПАНЕЛЬ ПЕРЕСОБИРАЕТСЯ, ТОЛЬКО КОГДА СМЕНИЛОСЬ СОДЕРЖИМОЕ (жалоба пользователя 2026-12-30 «кнопка Добыча не кликабельна»): render раз в секунду
  // менял кнопки под курсором — попавший между нажатием и отпусканием щелчок терялся
  // прокрутка панели при пересборке сохраняется (список «Построить здесь» не уезжал вверх раз в секунду)
  const put = (id, html) => { const el = $(id); if (el._h !== html) { const st = el.scrollTop; el._h = html; el.innerHTML = html; if (st) el.scrollTop = st; } };
  // раскрытые игроком свёртки классов построек (окно гекса): название класса → открыт ли
  const clsOpen = {};
  document.addEventListener('toggle', e => { const d = e.target; if (d && d.matches && d.matches('details[data-cls]')) { clsOpen[d.dataset.cls] = d.open; if (/^bank:/.test(d.dataset.cls) && d.open && !d.querySelector('.trade-row')) render(); } }, true);   // свёртка банка считает цены только раскрытой
  function render() {
    if (!tbl) return;
    const ship = World.active();
    const st = Ship.stats(tbl, ship);
    const here = ship.star === ctxRef.gstar.id && ship.planet === ctxRef.planet.index && ship.landed;
    const sel = ctxRef.selected();
    // Четыре угла (эскиз пользователя 2026-12-09) и кнопки разделов внизу по центру.
    quickBar(ship); gainPop(ship);
    put('p-lt', panelPlanet());
    // Под курсором корабль — список не пересобирать: подсказка (title с отсчётом в секундах) пропадала и мигала раз в секунду (жалоба пользователя 2026-12-30)
    if (!$('p-lb').querySelector('.shp:hover')) put('p-lb', panelShips());
    put('p-rt', panelColony());
    put('p-rm', panelBuildings());   // здания — свой блок, не часть сводки колонии
    // поле автоуправления в работе — не сбивать ввод; только ПОЛЕ ввода (жалоба пользователя 2026-12-30 «кнопка Добыча не кликабельна»: фокус оставался на
    // нажатой кнопке вкладки, и склад переставал перерисовываться)
    { const a = document.activeElement; if (!(a && $('p-rb').contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName))) put('p-rb', panelStock()); }
    if (ctxRef && ctxRef.planet && ctxRef.planet.ruin) for (const id of ['p-rt', 'p-rm', 'p-rb']) { const e = $(id); if (e) e.style.display = 'none'; }   // панели колонии, зданий и склада — не у мёртвой станции
    put('vtabs', SECTIONS.filter(v => !(ctxRef && ctxRef.planet && ctxRef.planet.ruin)).map(v =>   // мёртвая станция — без разделов (слово пользователя 2027-01-01: «убери их вовсе, она же мёртвая»)
 '<button class="vt' + (view === v[0] && sectOpen ? ' on' : '') +
      '" data-view="' + v[0] + '">' + v[1] + '</button>').join(''));
    if (PlanetUI.renderLayersHook) PlanetUI.renderLayersHook();   // кнопки слоёв живут в панели планеты
    stackPanels();                                                // нижние панели — сразу под верхними
    // Раздел — поверх карты, открывается кнопкой снизу.
    $('sect-wrap').hidden = !sectOpen;
    const typing = document.activeElement && /^(INPUT|SELECT)$/.test(document.activeElement.tagName) && $('sect-body').contains(document.activeElement);
    // сменили раздел — перерисовать, даже если курсор остался в поле прежнего (прежде «Задания» показывали биржу, где стоял курсор, 2027-01-02)
    if (sectOpen && (!typing || sectShown !== view)) {   // игрок печатает число — раздел не перерисовываем, иначе поле теряет фокус
      sectShown = view;
      tradeSnap = null; $('sect-note').hidden = true;   // снимок цен и кнопку «Запомнить цены» задаёт биржа (tradeView) при отрисовке
      put('sect-body', (view === 'ship' ? shipView(ship, st, here, sel) + (col ? '<div class="sect"><div class="rg-h">Автоуправление колонии</div>' + whAuto(col) + '</div>' : '')
        : view === 'wh' ? whView(ship, st, here)
        : view === 'build' ? buildView(ship, here, sel)
        : view === 'prod' ? prodView()
        : view === 'route' ? routeView(ship, here)
        : view === 'task' ? ($('sect-note').hidden = false, '<div class="sect"><div class="rg-h">Задания' + (taskMsg ? ' · ' + taskMsg : '') + '</div>' + TasksUI.html(ship, ctxRef.gstar.id, ctxRef.planet.index) + '</div>')
        : view === 'yard' ? yardView()
        : view === 'dip' ? (typeof DipUI !== 'undefined' ? DipUI.html((F0 => F0 && typeof Dip !== 'undefined' ? Dip.signOfCol(F0.col) : null)(!col ? foreign() : null)) : '')   // колония фракции — только её дипломатия
        : fleetView(ship)) + logBlock());
    }
    // Окно гекса.
    $('hex-wrap').hidden = !hexOpen;
    if (hexOpen) put('hex-body', hexWindow(hexOpen));
    $('con-wrap').hidden = !modal;
    if (modal) renderModal(sel);
  }
  // ---------- ЧЕТЫРЕ ПАНЕЛИ ПО УГЛАМ (эскиз пользователя 2026-12-09) ----------
  // Слева вверху — планета и переходы, слева внизу — корабли на ней, справа вверху — колония,
  // справа внизу — склад. Числа берутся у Colony (dashboard/upkeepGap) и Ship — своих расчётов тут нет.
  let taskMsg = '';
  const SECTIONS = [['build', 'Строительство'], ['prod', 'Производство'], ['route', 'Рейсы'], ['task', 'Задания'],
    ['yard', 'Верфь'], ['ship', 'Управление'], ['wh', 'Биржа'], ['dip', 'Дипломатия']];   // дипломатия — js/diplomacy-ui.js (слово пользователя 2026-12-31)

  // Строка «название — значение» внутри одной сетки .kv (у planet-ui есть свой kv, он оборачивает
  // каждую пару в свой блок — здесь это дало бы вложенные сетки).
  const row = (k, v) => '<span>' + k + '</span><b>' + v + '</b>';
  // Температура, гравитация и атмосфера — числом, словом и цветом пригодности.
  // Множители (× 0,82 и т. п.) — те же, что множат рост купола: цифра объясняет цвет.
  function envRows(p, env) {
    const H = typeof Habitat !== 'undefined' ? Habitat : null;
    if (!H || !H.status) return row('Температура', Math.round(env.tempK || 0) + ' K');
    // ТОКСИЧНОСТЬ И РАДИАЦИЯ (слово пользователя 2026-12-30: «здесь не хватает токсичности и радиации в блоке „Планета“»): есть колония — нынешние, с
    // её постройками и очистными (Colony.ecology), нет — природные; цвет и множитель — Habitat, как у температуры
    const c0 = col || (foreign() || {}).col || null, eco = c0 && Colony.ecology ? Colony.ecology(c0, ctxRef.surf) : null;
    const s = H.status(p, ctxRef.gstar, null, eco ? eco.tox : undefined);
    const paint = (tone, text) => '<b style="color:' + H.COLORS[tone] + '">' + text + '</b>';
    const f = x => x.toFixed(2).replace('.', ',');
    // Множитель показываем, только когда он что-то значит: «×0,98» в узкой панели переносит строку
    // ради числа, которое ни на что не влияет.
    const mul = k => k <= 0 ? ' · смертельно' : k >= 0.95 ? '' : ' · ×' + f(k);
    if (!s.solid) return row('Поверхность', paint('bad', 'твёрдой нет'));
    const K = Math.round(s.env.tempK), t = H.tempTone(K, s.k.temp);
    const gs = p.gSurf || 0;
    return row('Температура', paint(t, K + ' K · ' + H.tempName[t] + mul(s.k.temp))) +
      row('Гравитация', paint(H.tone(s.k.grav), f(gs / 9.81) + ' g' + mul(s.k.grav))) +
      row('Атмосфера', paint(H.tone(s.k.press),
        (s.env.pressure > 0 ? 'есть · ' + s.env.pressure + ' / 100' : 'нет') + mul(s.k.press))) +
      row('Токсичность', paint(H.tone(s.k.tox), (eco ? eco.tox : s.env.toxicity) + ' / 100' + mul(s.k.tox))) +
      row('Радиация', paint(H.tone(s.k.rad), (eco && eco.radiation != null ? eco.radiation : s.env.radiation) + ' / 100' + mul(s.k.rad)));
  }
  function panelPlanet() {
    const p = ctxRef.planet, st = !!p.station, T = PLANET_TYPES[p.type] || { name: 'Станция' };   // у станции типа планеты нет
    const env = ctxRef.surf.env || {};
    const big = !!(p.inBelt || p.field), moon = p.moonOf != null && !big && !st;   // крупный астероид поля — не луна (ТЗ §5.10)
    return '<div class="ph">' + (big ? 'Крупный астероид' : moon ? 'Луна' : st ? 'Станция' : 'Планета') + '</div>' +
      '<div style="font-weight:600;font-size:14px;margin-bottom:2px">' + p.name + '</div>' +
      '<div class="kv">' +
      row('Тип', big ? FIELD_NAMES[p.origin] : moon ? p.kindName : T.name + (p.moons && p.moons.length ? ' · лун ' + p.moons.length : '')) +
      row('Размер', ctxRef.surf.hexes.length + (st ? ' палуб' : ' гексов')) +
      // УСЛОВИЯ С ЦВЕТОМ ПРИГОДНОСТИ (просьба пользователя 2026-12-09: «не хватает гравитации и
      // атмосферы с индикацией пригодности, и у температуры — как сделано при обзоре планеты в окне
      // системы»). Цвет и множители берутся у Habitat — тем же кодом, что красит карточку системы и
      // считает рост купола; своих порогов здесь нет. Исключение — гравитация: в модели расы её нет,
      // и её цвет помечен в colony.js как допущение (на расчёт колонии он не влияет).
      (st ? '' : envRows(p, env) + row('Жизнь', LIFE_STATES[p.life].name)) +
      '</div>' +
      // БАЛАНС ИГРОКА (просьба пользователя 2026-12-09). Кошелёк ОБЩИЙ на все колонии (ТЗ §8.31),
      // поэтому стоит в панели игрока, а не в сводке конкретной колонии.
      '<div class="kv" style="margin-top:6px;border-top:1px solid var(--line);padding-top:6px">' +
      row('Баланс', n0(Math.round(World.crypto != null ? World.crypto : (col ? col.crypto : 0))) + ' крипты') +
      '</div>' +
      '<div class="acts">' +
      (ctxRef.planet.ruin ? '<button data-go="ruindata">Получить данные</button>' : '<button data-go="system">Система</button>' +
      '<button data-go="galaxy">Галактика</button>') +
      '<button data-go="takeoff" class="primary">' + (st ? 'Отстыковка' : 'Взлёт') + '</button>' +
      (ctxRef.planet.ruin ? '' : repairBtn()) +
      '</div>' +
      '<div class="acts" id="layers"></div>';
  }

  // КОРАБЛИ НА ЭТОЙ ПЛАНЕТЕ — СВОИ И ЧУЖИЕ (слово пользователя 2026-12-25: «корабли, ведущие добычу на планете, должны быть
  // видимы как на гексе, где ведут добычу, так и в списке»; «чужие корабли… увидеть можно, но нельзя с ними что-то делать»).
  // Свои — флот игрока (севшие или добывающие здесь); чужие — Npc.shipsView (флоты колоний NPC, торговцы, спасатели), только показ.
  // Гекс добычи — по журналу съёма корабля (ship.hv: гекс и такт): гекс снят в этом или прошлом такте. Гекс снимает ОДИН корабль за
  // такт (журнал гексов), поэтому на гексе показан только снявший ПОСЛЕДНИМ; стоящий на добыче (ship.mine), которому гекс в этом
  // такте не достался, — в списке «ждёт гекс», не на гексе (раньше показывались оба: прошлый такт одного и стоянка другого).
  const hvHere = s => { const H = (s.hv || {})[ctxRef.gstar.id + ':' + ctxRef.planet.index]; return H && H.t != null ? H : null; };
  function shipsHere(now) {
    const sid = ctxRef.gstar.id, pi = ctxRef.planet.index, out = [], T = Colony.tickAt(now);
    for (const s of World.fleet()) if (!s.dead && s.star === sid && s.planet === pi && (s.landed || s.mine || hvHere(s)))
      out.push({ ship: s, own: true, owner: 'ваш', color: '#3fb950', landed: !!s.landed, v: { ship: s, kind: 'own', owner: 'мой корабль' } });
    if (typeof Npc !== 'undefined' && Npc.shipsView) {
      let V = []; try { V = Npc.shipsView(now); } catch (e) { V = []; }
      for (const v of V) {
        const a = v.at || {};
        if (v.kind === 'own' || a.fly || a.star !== sid || a.planet !== pi) continue;
        out.push({ ship: v.ship, own: false, owner: v.owner, color: (Npc.shipColor && Npc.shipColor(v)) || '#f0883e', landed: !!a.landed, v });
      }
    }
    const last = new Map();   // гекс → запись последнего снявшего
    for (const E of out) { const H = hvHere(E.ship); if (!H || H.t < T - 1) continue;
      const k = H.q + ',' + H.r, o = last.get(k); if (!o || H.t > o.t) last.set(k, { t: H.t, E }); }
    for (const [k, o] of last) { const [q, r] = k.split(',').map(Number); o.E.hex = { q, r }; }
    for (const E of out) if (E.ship.mine && !E.hex) E.wait = true;
    return out;
  }
  // «Сейчас: … / Дальше: …» для подсказок кораблей (список и подпись на шаре)
  function shipPlan(v) {
    if (!v || typeof Npc === 'undefined' || !Npc.doing) return '';
    const now = Date.now(), a = Npc.doing(v, now), b = Npc.nextOf ? Npc.nextOf(v, now, tbl) : '';
    return 'Сейчас: ' + a + (b ? '\nДальше: ' + b : '');
  }
  function panelShips() {
    const here = shipsHere(Date.now());
    const ph = '<div class="ph">Корабли на ' + (ctxRef.planet.station ? 'станции' : 'планете') + '</div>';
    if (!here.length) return ph +
      '<div class="note">Здесь нет ни одного корабля.</div>';
    const act = World.activeId();
    return ph + here.map(E => {
      const s = E.ship;
      let cargo = 0, fuel = 0, cls = '—';
      try { const st = Ship.stats(tbl, s); cargo = st.capacity > 0 ? Math.min(1, Ship.cargoUsed(s) / st.capacity) : 0;
        fuel = shipFuel(s); cls = shipDesign(s) ? shipClassName(shipDesign(s)) : '—'; } catch (e) { /* чужая сборка не нашлась — без шкал */ }
      const sub = [cls, E.own ? '' : E.owner, E.hex ? '⛏ гекс ' + E.hex.q + ', ' + E.hex.r : E.wait ? 'на добыче, ждёт гекс ' + E.ship.mine.q + ', ' + E.ship.mine.r : '',
        E.landed ? '' : 'на орбите'].filter(Boolean).join(' · ');
      const inner = '<span class="dot" style="background:' + E.color + '" title="' + (E.own ? 'ваш' : 'чужой') + '"></span>' +
        '<span class="nm">' + shipName(s) + '<i>' + sub + '</i></span>' +
        // трюм чужого корабля скрыт (План «Чужие корабли на планете», слово пользователя 2026-12-13: «трюм скрыт»)
        '<span class="gg">' + (E.own ? gauge(cargo, '#8fb4ff', 'трюм') : '') + gauge(fuel, '#ffd48a', 'энергия') +
        (E.own && s.fleet ? '<span class="fl">#' + s.fleet + '</span>' : '') + '</span>';
      // чужой — открывается тот же экран корабля в режиме просмотра (ship.html?view=1): сборка и характеристики, трюм скрыт
      // подсказка — чем занят сейчас и что дальше, через сколько (Npc.doing / Npc.nextOf, слово пользователя 2026-12-25)
      const tip = esc(shipPlan(E.v) + (E.own ? '' : '\nЩелчок — посмотреть сборку (трюм скрыт)'));
      return E.own ? '<button class="bl shp' + (s.id === act ? ' on' : '') + '" data-shipto="' + s.id + '" title="' + tip + '">' + inner + '</button>'
        : '<button class="bl shp foreign" data-shipview="' + s.id + '" title="' + tip + '">' + inner + '</button>';
    }).join('');
  }
  const gauge = (v, color, title) => '<span title="' + title + '"><i style="width:' +
    Math.round(Math.max(0, Math.min(1, v)) * 100) + '%;background:' + color + '"></i></span>';

  // НИЖНЯЯ ПАНЕЛЬ БОРТА — СРАЗУ ПОД ВЕРХНЕЙ (решение пользователя 2026-12-09: «чтоб пустоты между
  // боковыми контейнерами не было, только пространство разграничения»). Высота верхней панели
  // зависит от содержимого — перечня ресурсов слева и списка зданий справа, — поэтому положение
  // нижней считается ПОСЛЕ отрисовки, а не задаётся в стилях. Низ прибит в CSS (bottom), так что
  // панель растягивается ровно на остаток борта.
  const GAP = 10;
  // ТЕЛЕФОН: панели не стоят по углам, а показываются по одной листом под картой (css/style.css, то же условие @media).
  const PHONE_MQ = window.matchMedia('(max-width: 700px), (max-height: 520px)'), PNL_KEY = 'ouro.v3.planetPanel';
  const pnlTabs = () => [['p-lt', ctxRef.planet.station ? 'Станция' : 'Планета'], ['p-lb', 'Корабли'], ['p-rt', 'Колония'], ['p-rm', 'Здания'], ['p-rb', 'Склад']]
    .filter(() => !ctxRef.planet.ruin);   // мёртвая станция — без вкладок: только сведения о станции, палубы и «Разобрать» (слово пользователя 2027-01-01)
  function setPnl(id) { if (id) document.body.dataset.pnl = id; else delete document.body.dataset.pnl; }
  { let p = null; try { p = localStorage.getItem(PNL_KEY); } catch (_) { /* хранилище закрыто — вид по умолчанию */ } setPnl(p == null ? 'p-lt' : p); }
  $('ptabs').addEventListener('click', e => {
    const b = e.target.closest('[data-pnl]'); if (!b) return;
    const id = document.body.dataset.pnl === b.dataset.pnl ? '' : b.dataset.pnl;     // повторный щелчок сворачивает лист
    setPnl(id); try { localStorage.setItem(PNL_KEY, id); } catch (_) { /* не запомнится */ }
    render();
  });
  PHONE_MQ.addEventListener('change', () => { if (ctxRef) render(); });
  function stackPanels() {
    if (ctxRef && ctxRef.planet && ctxRef.planet.ruin && document.body.dataset.pnl !== 'p-lt') setPnl('p-lt');   // мёртвая станция: вкладок нет, панель станции (Отстыковка) — всегда
    $('ptabs').innerHTML = PHONE_MQ.matches ? pnlTabs().map(([id, name]) => '<button class="vt' + (document.body.dataset.pnl === id ? ' on' : '') +
      '" data-pnl="' + id + '">' + name + '</button>').join('') : '';
    if (PHONE_MQ.matches) return;
    // Борт — ЦЕПОЧКА панелей сверху вниз: каждая следующая встаёт под предыдущей.
    for (const col of [['p-lt', 'p-lb'], ['p-rt', 'p-rm', 'p-rb']]) {
      let y = null;
      for (const id of col) {
        const E = $(id); if (!E) continue;
        if (y != null) { E.style.top = y + 'px'; E.style.height = 'auto'; }
        y = E.offsetTop + E.offsetHeight + GAP;
      }
    }
  }

  // Колония для показа в панелях: своя, а нет её — чужая на этом теле (колония NPC, вахта, станция торговца; только смотреть).
  const shownCol = () => col || (foreign() || {}).col || null;
  // ЗАДАНИЯ ЧУЖОЙ КОЛОНИИ В ЕЁ ПАНЕЛИ (слово пользователя 2026-12-18: «игрок не видит чужой колонии и заданий этой колонии —
  // справа пишется „нет“; пусть игрок видит»): что колония просит привезти, по какой цене. Сдать — раздел «Задания».
  function colTasks() {
    if (typeof Npc === 'undefined' || !Npc.taskList) return '';
    const st = ctxRef.gstar.id, pl = ctxRef.planet.index;
    const L = Npc.taskList().filter(T => !T.leg2 && !T.ex && T.star === st && T.planet === pl && T.left - (T.way || 0) >= 1);
    const nm = k => k === 'food' ? 'Пища' : (RAW_ALL.find(r => r.key === k) || {}).name || (FUEL[k] || {}).name || Colony.compName(k.slice(0, -1), +k.slice(-1));
    return '<div class="ph" style="margin-top:8px">Задания колонии</div>' + (L.length
      ? '<div class="kv">' + L.map(T => row(nm(T.key), n0(Math.floor(T.left - (T.way || 0))) + ' × ' + n0(Math.round(T.price)))).join('') + '</div>' +
        '<div class="note">Привезти и сдать — раздел «Задания» внизу (корабль должен сесть).</div>'
      : '<div class="note">Сейчас заданий нет.</div>');
  }
  // КОГДА ±1 ЖИТЕЛЬ (Colony.popNext; слово пользователя 2026-12-30: «+1 зелёным, если прирост, и −1, если убыль, красным»)
  function popNextText(c) {
    const P = Colony.popNext && Colony.popNext(c, ctxRef.surf, Date.now()); if (!P) return '';
    if (!P.d) return ' <i style="opacity:.7" title="' + esc(P.why || '') + '">· ' + esc(P.why || '') + '</i>';
    const s = Math.max(0, Math.round((P.at - Date.now()) / 1000)), t = s < 3600 ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : Math.floor(s / 3600) + ' ч ' + Math.round(s % 3600 / 60) + ' мин';
    return ' <b style="color:' + (P.d > 0 ? '#3fb950' : '#f85149') + '" title="' + esc(P.why || 'рост при нынешних условиях и пище') + '">' + (P.d > 0 ? '+1' : '−1') + ' через ' + t + '</b>';
  }
  // причина «−1» — строкой под сводкой (жалоба пользователя 2026-12-30: «пишет, что житель умрёт, но почему — узнать невозможно»)
  function popWhy(c) { const P = Colony.popNext && Colony.popNext(c, ctxRef.surf, Date.now()); return P && P.d < 0 && P.why ? '<div class="note bad">−1 житель: ' + esc(P.why) + '</div>' : ''; }
  // ПИРАТСКАЯ СТАНЦИЯ (Npc.Free.baseCol): ни содержания, ни жителей — казна, роботы, трюм, палубы
  function panelBase(F) {
    const c = F.col, W = F.pirate.want, s = Npc.Free.baseShip(F.pirate), D = findDesign(s.design).decks, dead = (s.deckDead || []).length, hurt = Object.keys(s.deckDmg || {}).filter(k => !(s.deckDead || []).includes(k)).length;
    return '<div class="ph">Станция — <span style="color:' + F.color + '">' + F.who + '</span></div><div class="kv">' +
      row('Фракция', 'нет, принимает всех') + row('Казна', n0(Math.round(c.crypto || 0)) + ' крипты') +
      row('Роботы', c.botsWork + ' из ' + c.crewPeople + ' рабочих мест') + row('Трюм', n0(Math.round(Colony.used(c))) + ' из ' + n0(Colony.capacity(c))) +
      row('Палубы', dead || hurt ? '<b style="color:#f85149">разбито ' + dead + ', повреждено ' + hurt + '</b>' : 'целы, ' + D.length) +
      row('Работа по заказу', Math.round(Colony.jobShare(c) * 100) + ' % цены') + row('Комиссия биржи', Math.round(Npc.feeAt(F.pirate.id) * 100) + ' % со своей стороны') +
      row('Космодром', c.yard ? (c.yard.role === 'own' ? 'строит станции: ' : 'заказ: ') + esc(c.yard.name) : W ? (W.miss && c.crypto >= W.price ? 'ждёт частей на бирже для ' : 'станция копит на ') + esc(W.name) + ', нужно ' + n0(W.price) : 'свободен') + '</div>' + colTasks();
  }
  function panelColony() {
    const F = !col ? foreign() : null, col0 = col || (F && F.col);
    if (!col0) return '<div class="ph">Колония</div><div class="note">Колонии здесь нет.</div>';
    if (F && F.pirate) return panelBase(F);
    const d = Colony.dashboard(col0, ctxRef.surf);
    const m = x => n0(Math.round(x)) + ' крипты';
    return '<div class="ph">Колония' + (F ? ' — <span style="color:' + F.color + '">' + F.who + '</span>' : '') + '</div>' +
      '<div class="kv">' +
      // ФРАКЦИЯ — ЗНАК ЗОДИАКА (Npc.signFor; своя — знак, выбранный на старте); символ — слева от числа жителей
      row('Фракция', (Z => (Z ? Z.sym + ' ' + Z.name + ' · ' : '') + (F || d.npc ? (Z && Z.i === World.faction() ? 'ваша фракция' : 'чужая') : 'ваша'))(typeof Npc !== 'undefined' && Npc.signFor ? Npc.signFor(col0) : null)) +
      (F ? row('Казна', m(col0.crypto || 0)) : '') +
      row('Население', (Z => Z ? '<span class="zsym">' + Z.sym + '</span> ' : '')(typeof Npc !== 'undefined' && Npc.signFor ? Npc.signFor(col0) : null) + n0(d.pop) + popNextText(col0)) +
      row('Производство', m(d.prod) + ' / такт') +
      row('Содержание', m(d.upkeep) + ' / такт') +
      row('Прибыльность', '<b style="color:' + (d.profit >= 0 ? '#3fb950' : '#f85149') + '">' +
        (d.profit >= 0 ? '+' : '−') + m(Math.abs(d.profit)) + '</b>') +
      row('Прирост населения', (d.grow >= 0 ? '+' : '−') + Math.abs(d.grow).toFixed(2).replace('.', ',') + ' / такт') +
      // места — сразу по экологии (слово пользователя 2026-12-30: «тут число мест сразу по экологии пиши»); вместимость куполов — в подсказке
      row('Купола', d.domes + ' · мест ' + d.cap) +   // настоящие места; прежняя «вместимость по экологии» (места × условия) нигде не действовала и путала (2027-01-02)
      row('Заселено', d.pop + ' из ' + d.cap) +
      (F && !d.age ? '' : row('Срок жизни', hrs(d.age))) +   // у колоний NPC col.born не задан — срок неизвестен
      '</div>' + popWhy(col0) + (F ? colTasks() : '');
  }

  // ПЕРЕЧЕНЬ ВСЕХ ЗДАНИЙ ПЛАНЕТЫ, ВКЛЮЧАЯ НУЛЕВЫЕ (решение пользователя 2026-12-09: «перечень всех
  // зданий на планете, и даже если их ноль, пиши ноль»). Нулевая строка приглушена: список полный,
  // но глаз цепляется за то, что построено. Рядом с числом — уровни, если здание улучшено.
  // Своих списков не заводим: здания берутся из COL_BUILDINGS, живые — у Colony.live.
  // ГДЕ ЗДАНИЯ ВИДА kind — список гексов, наименее эффективные первыми (слово пользователя 2026-12-25): стоящие → по добыче за такт
  // в ценности (RESOURCE_VALUE; у зданий без добычи — 0) → по уровню; стройки и улучшения — в конце. Данные — Colony.hexInfo.
  let bJump = { kind: null, idx: 0 };
  function bldFind(col, kind) {
    const rows = Colony.live(col).filter(b => b.kind === kind).map(b => {
      const I = (Colony.hexInfo(col, ctxRef.surf, b.q, b.r) || []).find(x => x.kind === kind) || {};
      let v = 0; for (const k in I.mine || {}) v += (I.mine[k] || 0) * (RESOURCE_VALUE[k] || 0);
      return { q: b.q, r: b.r, key: [I.working ? 1 : 0, v, b.lvl || 1] };
    }).sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2]);
    for (const st of Colony.sites(col)) if (st.kind === kind) rows.push({ q: st.q, r: st.r });
    return rows;
  }
  function panelBuildings() {
    const col = shownCol();   // своя колония или чужая на этом теле (только смотреть)
    if (!col) return '<div class="ph">Здания на ' + (ctxRef.planet.station ? 'станции' : 'планете') + '</div><div class="note">Колонии здесь нет.</div>';
    const live = Colony.live(col);
    const S = Colony.sites(col);
    return '<div class="ph">Здания на ' + (ctxRef.planet.station ? 'станции' : 'планете') + '</div><div class="wh bl-list">' +
      COL_BUILDINGS.map(B => {
        const mine = live.filter(b => b.kind === B.key);
        const lv = [...new Set(mine.map(b => b.lvl || 1))].sort().join('/');
        // ЧТО СЕЙЧАС СТРОИТСЯ — «+1» и процент (решение пользователя 2026-12-10: «показывать +1 и
        // прогресс в процентах, чтоб быстро видеть, что уже в процессе стройки, без текстовых
        // подписей, что перегрузят интерфейс»). Несколько строек одного вида — берём самую готовую.
        const own = S.filter(st => st.kind === B.key && !st.upgrade);
        const up = S.filter(st => st.kind === B.key && st.upgrade);
        const best = own.concat(up).reduce((m, st) => Math.max(m, Colony.siteDone(st)), -1);
        const mark = own.length ? '+' + own.length : up.length ? '↑' + up.length : '';
        // щелчок по имени — к гексу здания этого вида, ещё раз — к следующему (наименее эффективные первыми, bldFind)
        const n = mine.length + own.length + up.length, at = bJump.kind === B.key && n ? ' ' + (bJump.idx + 1) + '/' + n : '';
        return '<span' + (mine.length || mark ? ' class="bfind" data-bfind="' + B.key + '" title="Показать на планете: сначала наименее эффективные, ещё раз — следующее"' : ' class="zero"') + '>' + B.name + (at ? '<i class="go">' + at + '</i>' : '') + '</span>' +
          '<span class="v">' + mine.length + (mark ? '<i class="go">' + mark + '</i>' : '') + '</span>' +
          '<span class="' + (mark ? 'go' : mine.length ? 'ok' : 'zero') + '">' +
          (mark ? Math.round(best * 100) + ' %' : mine.length && lv !== '1' ? 'ур. ' + lv : '·') + '</span>';
      }).join('') + '</div>';
  }

  // Склад: сперва сырьё, потом компоненты по уровням A/B/C; рядом — сколько не хватает на содержание.
  // автоуправление — в разделе «Управление» (слово пользователя 2026-12-30: «автоуправление уноси внутрь раздела управление»)
  const WH_TABS = [['have', 'На складе'], ['mine', 'Добыча'], ['prod', 'Производство']];
  // АВТОУПРАВЛЕНИЕ КОЛОНИЕЙ ИГРОКА (Colony.setMgmt; слово пользователя 2026-12-30): по товару — держать, минимум, цена продажи, цена покупки.
  // Продаётся всё сверх минимума, покупается недостача до «держать», производство делает компонент с наибольшей недостачей.
  // Не введённое игроком — ПО УМОЛЧАНИЮ (Colony.mgmtDefaults: держать и минимум — бронь содержания, цены — как у NPC), серым; «↺» — строку к умолчанию.
  // Товары — сырьё нынешних 8 видов (RESOURCES, не прежний перечень) и компоненты, что есть, заданы или нужны содержанию.
  function whAuto(col) {
    if (!Colony.isPlayerCol(col) || Colony.colOwner(col) !== Colony.me()) return '<div class="note">Автоуправление — только у своей колонии.</div>';   // колония другого игрока — не ваша
    const M = col.mgmt || {}, isRaw = k => RESOURCES.some(r => r.key === k), have = k => isRaw(k) ? (col.stock || {})[k] || 0 : (col.comp || {})[k] || 0;
    const D = Colony.mgmtDefaults(col, ctxRef.surf);
    const raw = RESOURCES.map(r => r.key), comp = [];
    for (const c of COMPONENTS) for (const t of [1, 2, 3]) comp.push(c.key + t);
    const keys = raw.concat(comp.filter(k => M[k] || have(k) >= 1 || (D[k] || {}).keep > 0));
    const inp = (k, f) => { const own = M[k] && M[k][f] != null, v = own ? M[k][f] : (D[k] || {})[f] || 0;
      return '<input type="number" min="0" step="any" data-mg="' + k + '|' + f + '" value="' + v + '"' + (own ? '' : ' class="def" title="по умолчанию — очистите поле, чтобы вернуть"') + '>'; };
    const val = k => RESOURCE_VALUE[k] != null ? RESOURCE_VALUE[k] : typeof valueOfComp === 'function' ? valueOfComp(k.slice(0, -1), +k.slice(-1)) : 0;
    const row = k => '<span title="ценность ' + n0(val(k)) + '">' + resName(k) + '</span><span class="v">' + n0(have(k)) + '</span>' +
      inp(k, 'keep') + inp(k, 'min') + inp(k, 'sell') + inp(k, 'buy') +
      (M[k] ? '<button class="mg-reset" data-mgreset="' + k + '" title="вернуть значения по умолчанию">↺</button>' : '<span></span>');
    return '<div class="note">Сверх минимума — продажа по цене продажи, до «держать» — покупка по цене покупки, недостачу компонентов делает производство. ' +
      'Серым — по умолчанию: держать и минимум — запас содержания, цены — как посчитала бы колония NPC; введите своё, чтобы заменить, 0 — не торговать. ' +
      'Стройка — только по вашему приказу.</div>' +
      (col.mgmt ? '<button class="mg-reset" data-mgreset="*">Сбросить всё к умолчанию</button>' : '') +
      '<div class="mgmt"><b>Товар</b><b>Есть</b><b>Держать</b><b>Минимум</b><b>Продажа</b><b>Покупка</b><b></b>' + keys.map(row).join('') + '</div>';
  }
  // ДОБЫЧА ПРОТИВ СОДЕРЖАНИЯ (решение пользователя 2026-12-10: «сколько добывается, сколько нужно на
  // содержание и разница — зелёным чего больше, красным чего меньше»). Добыча — Colony.summary.rate
  // (за такт), содержание — Colony.upkeepGap.needRaw (за сутки), приводим к такту. Своих расчётов
  // здесь нет: оба числа считает тот же код, что и такт колонии.
  function whMine(col) {
    const s = Colony.summary(col, ctxRef.surf), G = Colony.upkeepGap(col);
    const per = k => (G.needRaw[k] || 0) / COL.DAY_TICKS;
    const keys = RESOURCES.map(r => r.key).filter(k => (s.rate[k] || 0) > 0 || per(k) > 0)
      .concat(RESOURCES.map(r => r.key).filter(k => !((s.rate[k] || 0) > 0 || per(k) > 0)));
    const row = k => {
      const got = s.rate[k] || 0, need = per(k), d = got - need;
      const name = (RAW_ALL.find(r => r.key === k) || { name: k }).name;
      return '<span' + (got || need ? '' : ' class="zero"') + '>' + name + '</span>' +
        '<span class="v">' + n2(got) + ' / ' + n2(need) + '</span>' +
        '<span class="' + (Math.abs(d) < 0.005 ? 'zero' : d > 0 ? 'ok' : 'need') + '">' +
        (Math.abs(d) < 0.005 ? '·' : (d > 0 ? '+' : '−') + n2(Math.abs(d))) + '</span>';
    };
    return '<div class="note">Добыча / содержание за такт и разница</div>' +
      '<div class="wh">' + keys.map(row).join('') + '</div>' +
      '<div class="note">Энергия: нужно ' + n2(s.en) + ' за такт.</div>';
  }
  // ЧТО В ОЧЕРЕДИ НА ПРОИЗВОДСТВАХ (решение пользователя: «что в очереди на производствах и сколько
  // производится — листы заказов; показ свободной производственной мощности»). Заказ ведёт
  // автозаказ (Colony.autoOrder → col.order), выпуск за такт — col.made, предел — COL.PROD_RATE.
  function whProd(col) {
    const L = Colony.live(col).filter(b => b.kind === 'prod');
    if (!L.length) return '<div class="note">Производства нет — строить компоненты некому.</div>';
    const o = col.order || { kind: 'idle' };
    const lim = L.reduce((a, b) => a + (COL.PROD_RATE[b.lvl] || COL.PROD_RATE[1]), 0);
    const made = col.made || 0;
    const what = o.kind === 'comp' ? Colony.compName(o.mat, o.tier) + ' · ' + o.tier + ' ур.'
      : o.kind === 'uniq' ? 'Планетарная единица' : 'ничего — заказа нет';
    const queue = o.kind === 'comp' && o.queue ? ' · очередь «' + o.queue + '»' : '';
    return '<div class="wh">' +
      '<span>Производств</span><span class="v">' + L.length + '</span><span class="zero">ур. ' +
      [...new Set(L.map(b => b.lvl || 1))].sort().join('/') + '</span>' +
      '<span>Делает</span><span class="v">' + what + '</span><span class="zero">' + (queue ? '·' : '·') + '</span>' +
      '<span>Выпуск за такт</span><span class="v">' + n2(made) + ' / ' + n2(lim) + '</span>' +
      '<span class="' + (lim - made > 0.005 ? 'need' : 'ok') + '">' +
      (lim - made > 0.005 ? 'свободно ' + n2(lim - made) : 'полная') + '</span>' +
      '</div>' + (queue ? '<div class="note">Сырьё берётся из пула' + queue + ' (ТЗ §8.10б).</div>' : '') +
      (o.kind === 'idle' ? '<div class="note">Заказ ставит автозаказ колонии, когда появится, что делать.</div>' : '');
  }
  function panelStock() {
    const col = shownCol();
    const FP = foreign(); if (FP && FP.pirate) { const C = Npc.Free.baseShip(FP.pirate).cargo || {}, K = Object.keys(C).filter(k => C[k] >= 1).sort((a, b) => C[b] - C[a]);   // трюм станции: содержания и нехватки у неё нет
      return '<div class="ph">Трюм станции</div><div class="wh">' + K.map(k => '<span>' + resName(k) + '</span><span class="v">' + n0(Math.round(C[k])) + '</span><span></span>').join('') + '</div>' + (K.length ? '' : '<div class="note">Пусто.</div>'); }
    if (!col) return '<div class="ph">Склад</div><div class="note">Колонии здесь нет.</div>';
    const tabs = '<div class="whtabs">' + WH_TABS.map(t =>
      '<button class="vt' + (whTab === t[0] ? ' on' : '') + '" data-wh="' + t[0] + '">' + t[1] + '</button>').join('') + '</div>';
    if (whTab === 'mine') return '<div class="ph">Склад</div>' + tabs + whMine(col);
    if (whTab === 'prod') return '<div class="ph">Склад</div>' + tabs + whProd(col);
    const G = Colony.upkeepGap(col);
    let out = '<div class="ph">Склад</div>' + tabs + '<div class="wh">';
    // ВЕСЬ ПЕРЕЧЕНЬ СЫРЬЯ, ДАЖЕ НУЛЕВОЙ (решение пользователя 2026-12-09: «склад должен показывать
    // весь список ресурсов, даже если их всех сейчас 0»): видно не только что есть, но и чего нет,
    // и строки не прыгают при каждой добыче. Старое сырьё (RESOURCES_OLD, экономика ещё переводится)
    // показываем по-прежнему только когда оно есть, иначе список вдвое длиннее из одних нулей.
    for (const r of RAW_ALL) {
      const have = col.stock[r.key] || 0, gap = G.gapRaw[r.key] || 0;
      const core = RESOURCES.some(x => x.key === r.key);
      if (!core && !have && !gap && !G.needRaw[r.key]) continue;
      out += '<span' + (have ? '' : ' class="zero"') + '>' + r.name + '</span><span class="v">' + n0(Math.round(have)) + '</span>' +
        '<span class="' + (gap > 0 ? 'need' : 'ok') + '">' + (gap > 0 ? '−' + n0(Math.ceil(gap)) : '·') + '</span>';
    }
    out += '</div><div class="ph" style="margin-top:8px">Компоненты (1/2/3 ур.)</div><div class="wh">';
    for (const t of MAT_TYPES) {
      const v = [1, 2, 3].map(l => Math.round((col.comp || {})[t.key + l] || 0));
      const gaps = [1, 2, 3].map(l => Math.ceil(G.gapComp[t.key + l] || 0));
      if (!v.some(x => x) && !gaps.some(x => x)) continue;
      out += '<span>' + t.name + '</span><span class="v">' + v.join(' / ') + '</span>' +
        '<span class="' + (gaps.some(x => x > 0) ? 'need' : 'ok') + '">' +
        (gaps.some(x => x > 0) ? '−' + gaps.join('/') : '·') + '</span>';
    }
    return out + '</div>';
  }

  // ---------- ОКНО ГЕКСА (эскиз пользователя 2026-12-09) ----------
  // «Щелчок по пустому гексу открывает всплывающее окно гекса, где видно ресурсы на нём и строения
  // и можно сделать постройку, остановить здание, разобрать его».
  // Что на гексе лежит и что на нём стоит — спрашиваем у Colony.hexInfo, своих расчётов нет.
  const deckTitle = h => { const n = (marks().find(m => m.span && m.q === h.q) || {}).span || 1;
    return !h.q ? 'Основа станции' : n > 1 ? 'Палубы ' + h.q + '–' + (h.q + n - 1) : 'Палуба ' + h.q; };
  function hexWindow(h) {
    if (!h) return '';
    const ST = SURFACE_TYPES[h.type];
    const ship = World.active();
    const here = ship.star === ctxRef.gstar.id && ship.planet === ctxRef.planet.index && ship.landed;
    let out = '<div style="font-weight:600;font-size:15px">' + (h.deck ? deckTitle(h) : ST.name) + '</div>' +
      '<div class="sub">' + (h.deck ? ctxRef.planet.name : 'Гекс ' + h.q + ', ' + h.r) + (h.crater ? ' · кратеры' : '') +
      (h.fresh ? ' · пресная вода' : '') + (h.deposits ? ' · месторождение' : '') + '</div>';

    // 0. ПАЛУБА МЁРТВОЙ СТАНЦИИ (surface.js ruinSurface): уцелевшие модули, охрана, компоненты — разбираются бурами (Ship.harvest)
    if (h.ruin) {
      const C = Object.keys(h.res || {}).filter(k => h.res[k] >= 1), nm = k => Colony.compName(k.slice(0, -1), +k.slice(-1)) || k;
      if (h.store) {   // склад станции: сырьё и трофей — забираются без буров (Ship.ruinLoot)
        const rn = k => (RAW_ALL.find(r => r.key === k) || {}).name || nm(k), S0 = Object.keys(h.res || {}).filter(k => h.res[k] >= 1);
        out += '<div class="sect"><div class="rg-h">Склад станции · уровень данжа ' + (h.level || 1) + '</div>' +
          (S0.length ? '<div class="kv">' + S0.map(k => '<span>' + rn(k) + '</span><b>' + n0(h.res[k]) + '</b>').join('') + '</div>' : '<div class="note">Сырья нет.</div>') +
          '<div class="note">' + (h.relic && !h.relicTaken ? 'Трофей: <b>' + h.relic + '</b> — его ждут по заданиям на рейд (столицы фракций, торговые и пиратские станции).' : 'Трофея нет — его уже забрали.') + '</div>' +
          '<div class="actions"><button data-act="ruinloot" class="primary"' + (S0.length || (h.relic && !h.relicTaken) ? '' : ' disabled') + '>Забрать со склада</button></div></div>';
      } else
      out += '<div class="sect"><div class="rg-h">Уцелевшее на палубе</div>' + (h.salvage ? '<div class="note">' + h.salvage.join(', ') + '</div>' : '<div class="note">Ничего не сохранилось.</div>') +
        (C.length ? '<div class="kv">' + C.map(k => '<span>' + nm(k) + '</span><b>' + n0(h.res[k]) + '</b>').join('') + '</div>' : h.salvage ? '<div class="note">Палуба разобрана.</div>' : '') +
        (h.guard && !h.guardPaid ? '<div class="note" style="color:#ff9a8a">Палубу охраняет гарнизон килеоботов: первая разборка — стычка (50 боеприпасов, иначе погибнет колонист, а без колонистов — экипаж).</div>' : '') + '</div>';
    }
    // 1. что лежит на гексе
    const res = RESOURCES.filter(r => h.res[r.key] > 0);
    if (!h.ruin && (!h.deck || res.length)) out += '<div class="sect"><div class="rg-h">Сырьё на ' + (h.deck ? 'палубе' : 'гексе') + '</div>' +
      (res.length ? '<div class="kv">' + res.map(r =>
        '<span>' + r.name + (h.deposits && h.deposits.includes(r.key) ? ' ◆' : '') + '</span><b>' +
        n0(h.res[r.key]) + '</b>').join('') + '</div>'
        : '<div class="note">Ресурсов нет.</div>') +
      '<div class="note">Гекс вмещает 100: сырьё и пустая порода (' + n0(h.waste) + ').</div></div>';

    // 1б. ДОБЫЧА КОРАБЛЁМ С ЭТОГО ГЕКСА (слово пользователя 2026-12-19: «при щелчке на гекс нет кнопки добывать») — те же действия, что
    // в разделе «Управление» (act: harvest / park / unpark → Ship.harvest), чужая планета — отказ с причиной (Colony.foreign).
    if (!h.deck || (h.ruin && h.salvage)) {            // с палубы станции корабль не копает; мёртвую станцию — разбирает
      const ship = World.active(), st = Ship.stats(tbl, ship);
      const here = ship.star === ctxRef.gstar.id && ship.planet === ctxRef.planet.index && (ship.landed || lowOrbit);
      const fo = Colony.foreign(Colony.shipOwner(ship), ctxRef.gstar.id, ctxRef.planet.index);
      let mine = '';
      if (ship.route) mine = '<div class="note">Корабль в авторейсе — добычей управляет колония (раздел «Рейсы»).</div>';
      else if (!here) mine = '<div class="note">Корабль не на этой планете — посадите его, чтобы добывать.</div>';
      else if (!Ship.hasMiner(ship)) mine = '<div class="note">Нет модуля «Шахтёр» — снимать добычу нечем.</div>';
      else if (fo) mine = '<div class="note">Планета занята: на ней постройки ' + Colony.ownerName(fo) + ' — добывать нельзя.</div>';
      else {
        const y = Object.values(Colony.shipOutput(h, Ship.mineShare(ship))).reduce((a, v) => a + v, 0);
        // ждать: корабль уже снимал в этом такте (harvestWait) или этот гекс снят кем-то в этом такте (Ship.hexesTaken) — до следующего такта
        // + журнал самого корабля (ship.hv): этот гекс он уже снимал в этом такте
        const now0 = Date.now(), hv = (ship.hv || {})[ctxRef.gstar.id + ':' + ctxRef.planet.index];
        const taken = Ship.hexesTaken(ctxRef.gstar.id, ctxRef.planet.index, now0).some(x => x.q === h.q && x.r === h.r) || !!(hv && hv.t >= Colony.tickAt(now0) && hv.q === h.q && hv.r === h.r);
        const wait = Ship.harvestWait(ship, ctxRef.gstar.id, ctxRef.planet.index, h, now0) || (taken ? Math.ceil((COL.TICK_MS - (now0 % COL.TICK_MS)) / 1000) : 0), free = Ship.cargoFree(tbl, ship, st);
        const parked = ship.mine && ship.mine.q === h.q && ship.mine.r === h.r;
        mine = '<div class="kv"><span>Отдаст кораблю за съём</span><b>' + n0(y) + ' ед.</b></div>' +
          '<div class="actions"><button data-act="harvest" class="primary" ' + (wait || free <= 0 ? 'disabled' : '') + '>' +
          (wait ? 'Быстрый съём через ' + Math.floor(wait / 60) + ':' + String(wait % 60).padStart(2, '0') : free <= 0 ? 'Трюм полон' : h.ruin ? 'Разобрать' : lowOrbit ? 'Зачерпнуть газ' : 'Снять добычу') + '</button>' +   // отсчёт до следующего такта — окно перерисовывается раз в секунду
          '<button data-act="' + (parked ? 'unpark' : 'park') + '">' + (parked ? 'Снять с добычи' : 'Добывать до полного трюма') + '</button></div>' +
          (parked ? '<div class="note">Корабль стоит на этом гексе и берёт добычу каждые 10 минут до полного трюма (пока есть пища и топливо).</div>'
            : wait ? '<div class="note">С этого гекса в этом такте уже снимали. Оставьте корабль на добыче — он снимет сам в следующий такт и дальше до полного трюма.</div>' : '');
      }
      out += '<div class="sect"><div class="rg-h">Добыча кораблём</div>' + mine + '</div>';
    }

    // 2. что на нём стоит — и что с этим можно сделать
    const list = col ? Colony.hexInfo(col, ctxRef.surf, h.q, h.r) : [];
    if (list.length) {
      out += '<div class="sect"><div class="rg-h">Постройки на ' + (h.deck ? 'палубе' : 'гексе') + '</div><div class="bld">' +
        list.map(b => {
          const mine = RESOURCES.filter(r => b.mine[r.key] > 0).map(r =>
            '<div class="rr"><span class="rn">' + r.name + '</span><span class="rv">' + n2(b.mine[r.key]) +
            '</span><span class="rv">' + n2(b.mine[r.key] * b.dayK) + '</span></div>').join('');
          const up = b.upkeep.filter(u => u.day > 0).map(u => u.name + ' ' + n2(u.day)).join(', ');
          const id = b.q + ',' + b.r + ',' + b.kind;
          const off = (col.buildings.find(x => !x.dead && x.q === b.q && x.r === b.r && x.kind === b.kind) || {}).shut;
          return '<div class="bli">' +
            '<div class="blh"><b>' + b.name + (b.lvl > 1 ? ' · ур. ' + b.lvl : '') + '</b>' +
            '<i class="' + (b.working ? 'ok' : 'no') + '">' + (b.working ? 'работает' : b.why) + '</i></div>' +
            (b.dome ? '<div class="blf">Заселено ' + b.dome.n + ' из ' + b.dome.cap + '</div>' : '') +
            (mine ? '<div class="blf">Добыча — за такт и за сутки:</div>' + mine : '') +
            (b.miner && !mine ? '<div class="blf">Добыча: на этом гексе брать нечего</div>' : '') +
            '<div class="blf">Энергия ' + n2(b.en) + ' за такт' + (b.h2 > 0 ? ', водород ' + n2(b.h2) : '') + '</div>' +
            (up ? '<div class="blf">Содержание за сутки: ' + up + '</div>' : '') +
            '<div class="acts">' +
            '<button data-shut="' + id + '">' + (off ? 'Включить' : 'Остановить') + '</button>' +
            '<button data-raze="' + id + '">Разобрать</button>' +
            '</div></div>';
        }).join('') + '</div></div>';
    }

    // 2б. ЧУЖИЕ ПОСТРОЙКИ (колония NPC, её вахта, станция торговца) — только смотреть: имя, уровень, работает ли, хозяин
    const F = !col ? foreign() : null;
    const fl = F ? Colony.hexInfo(F.col, ctxRef.surf, h.q, h.r) : [];
    if (fl.length) {
      out += '<div class="sect"><div class="rg-h">Постройки на ' + (h.deck ? 'палубе' : 'гексе') + ' — <span style="color:' + F.color + '">' + F.who + '</span></div><div class="bld">' +
        fl.map(b => '<div class="bli"><div class="blh"><b>' + b.name + (b.lvl > 1 ? ' · ур. ' + b.lvl : '') + '</b>' +
          '<i class="' + (b.working ? 'ok' : 'no') + '">' + (b.working ? 'работает' : b.why) + '</i></div>' +
          (b.dome ? '<div class="blf">Заселено ' + b.dome.n + ' из ' + b.dome.cap + '</div>' : '') + '</div>').join('') + '</div></div>';
    }

    // 2в. ЗЕМЛЯ ФРАКЦИИ (Dip.landPrice/landBuy; слово пользователя 2026-12-31): на планете фракции — право стройки на этот гекс на сутки, потом налог с добычи
    if (typeof Dip !== 'undefined' && !h.deck && !ctxRef.planet.sector && Colony.foreign(Colony.me(), ctxRef.gstar.id, ctxRef.planet.index)) {
      const sid = ctxRef.gstar.id, pid = ctxRef.planet.index, x = Dip.landAt(sid, pid, h.q, h.r), P = Dip.landPrice(sid, pid, ctxRef.surf);
      const mineHere = col && Colony.live(col).some(b => b.tax && b.q === h.q && b.r === h.r);
      out += '<div class=sect><div class=rg-h>Земля фракции</div>' + (mineHere ? '<div class=note>Гекс ваш по праву: стройте здесь; налог с добычи — ' + Math.round(Dip.taxRate(Colony.live(col).find(b => b.tax && b.q === h.q && b.r === h.r).tax) * 100) + ' % на склад хозяина планеты.</div>'
        : x ? '<div class=note>Право на этот гекс — до ' + new Date(x.until).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) + ': заложите стройку из списка ниже. После — налог с добычи ' + Math.round((P.tax || 0.2) * 100) + ' % хозяину планеты.</div>'
        : Colony.hexBuilt(sid, pid, h) ? '<div class=note>Гекс застроен — земли под стройку нет.</div>'
        : P.err ? '<div class=note>' + esc(P.err) + '</div>'
        : '<div class=note>Право стройки на этот гекс на сутки — суточная прибыль среднего гекса планеты; потом налог ' + Math.round(P.tax * 100) + ' % с добычи на склад хозяина планеты. Не использовали за сутки — право пропадает.</div>' +
          '<div class="actions"><button class="primary" data-land="' + h.q + ',' + h.r + '" ' + ((World.crypto || 0) >= P.price ? '' : 'disabled') + '>Купить право · ' + n0(P.price) + '</button></div>') + '</div>';
    }

    // 3. СТРОЙКИ НА ЭТОМ ГЕКСЕ — кружок прогресса прямо здесь, щелчок по нему отменяет
    // (решение пользователя 2026-12-10: «пойдёт кружок прогресса сразу в этом же окне, и щёлкнув по
    // нему можно отменить, если случайно нажал»).
    const mine = col ? Colony.sites(col).filter(st => st.q === h.q && st.r === h.r) : [];
    if (mine.length) {
      out += '<div class="sect"><div class="rg-h">Строится здесь</div>' + mine.map(st => {
        const p = Colony.siteDone(st);
        return '<button class="bl site" data-cancel="' + st.kind + '" title="Отменить стройку">' +
          ring(p) + '<span>' + (COL_BUILDING[st.kind] || {}).name + (st.upgrade ? ' · улучшение' : '') +
          '<i>отменить</i></span></button>';
      }).join('') + '</div>';
    }

    // 4. ЧТО ЗДЕСЬ МОЖНО ПОСТРОИТЬ — выпадающими списками по классам (решение пользователя: «чтоб
    // список не был длинным»), щелчок СРАЗУ начинает стройку, без второго окна.
    // НИЧЬЯ ПЛАНЕТА (слово пользователя 2026-12-25: «не хватает варианта построить, если не заблокирована стройка»): тот же список
    // по пробной пустой колонии (не сохраняется); первая стройка закладывает колонию без жителей (Ship.foundBare в startBuild).
    const bare = !col && bareOk(h) ? Colony.blank(Date.now(), ctxRef.gstar.id, ctxRef.planet.index) : null;
    if (!col && !bare && !h.deck && !foreign() && !ctxRef.planet.sector)
      out += '<div class="sect"><div class="rg-h">Построить здесь</div><div class="note">Посадите сюда корабль — стройка берёт сырьё из его трюма.</div></div>';
    const BC = col || bare;
    if (BC) {
      const adv = col ? Colony.advice(col, ctxRef.surf, here ? ship : null) : null;
      out += '<div class="sect"><div class="rg-h">Построить здесь</div>' +
        (bare ? '<div class="note">Своей колонии здесь нет: первая стройка заложит её, без жителей. Сырьё — из трюма корабля. Планета станет вашей, когда здание будет готово.</div>' : '');
      for (const C of COL_CLASSES) {
        const list2 = COL_BUILDINGS.filter(B => !!B.orbital === lowOrbit && colClassOf(B.key) === C.key
          && (!h.deck || B.where === 'station' || B.where === 'both'));
        if (!list2.length) continue;
        const rows = list2.map(B => {
          const err = Colony.canBuild(BC, B.key, h, lowOrbit, here ? ship : null, ctxRef.surf);
          const n = Colony.live(BC).filter(b => b.kind === B.key).length;
          // ЧТО ДОБЫВАЕТ (слово пользователя 2026-12-31: «при наведении на шахту и культиватор покажи, что они добывают — по описанию не понятно отличие»):
          // своё сырьё и где стоит (COL_MINES), и сколько взяла бы на этом гексе за такт на 1 уровне (Colony.mineOutput — тот же расчёт, что такт)
          const MI = COL_MINES[B.key], mo = MI && !h.deck ? Colony.mineOutput(h, B.key, 1) : null;
          // «сюда напиши отличие» — строкой в самой кнопке: что берёт и где стоит; на гексе за такт — тоже строкой и в подсказке
          const mineWhat = MI ? 'добывает: ' + MI.keys.map(k => resName(k).toLowerCase()).join(', ') + (MI.deck ? ' — с гекса газового гиганта' : MI.sea ? ' — на море' : ' — на суше') : '';
          const mineHere = mo ? 'здесь за такт: ' + (Object.keys(mo).filter(k => mo[k] > 0).map(k => resName(k).toLowerCase() + ' ' + n2(mo[k])).join(', ') || 'ничего') : '';
          const tip = esc(B.name + ' — ' + costText(B, here ? ship : null) + (B.desc ? '. ' + B.desc : '') + (MI ? '\n' + mineWhat + (mineHere ? '\n' + mineHere : '') : ''));
          const best = adv && adv.kind === B.key && !err;
          return '<button class="bl' + (best ? ' adv' : '') + '" data-build="' + B.key + '" ' +
            (err ? 'disabled' : '') + ' title="' + tip + '"><span>' + B.name + (n ? ' · ' + n : '') +
            (MI ? '<i class="mine-what">' + esc(mineWhat) + (mineHere && !err ? ' · ' + esc(mineHere) : '') + '</i>' : '') +
            '<i>' + (err || costText(B, here ? ship : null)) + '</i></span><span>' +
            (best ? 'советуем' : err ? '' : 'строить') + '</span></button>';
        }).join('');
        // Класс, где есть что строить, открыт сразу; где всё закрыто — свёрнут.
        // раскрыл или свернул игрок — так и держим (clsOpen): окно перерисовывается раз в секунду (отсчёт съёма), и список сворачивался (жалоба пользователя 2026-12-30)
        const open = C.name in clsOpen ? clsOpen[C.name] : list2.some(B => !Colony.canBuild(BC, B.key, h, lowOrbit, here ? ship : null, ctxRef.surf));
        out += '<details class="bcls" data-cls="' + esc(C.name) + '"' + (open ? ' open' : '') + '><summary>' + C.name +
          '<i>' + list2.length + '</i></summary>' + rows + '</details>';
      }
      out += '</div>';
    }
    return out;
  }
  // Подсказка уходит в атрибут title — кавычки и угловые скобки экранируем.
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // Кружок прогресса: доля 0…1. Рисуется conic-gradient'ом — без картинок и без канваса.
  const ring = p => '<span class="ring" style="--p:' + Math.round(Math.max(0, Math.min(1, p)) * 100) + '">' +
    Math.round(Math.max(0, Math.min(1, p)) * 100) + '</span>';
  // ЦЕНА ЗДАНИЯ ОДНОЙ СТРОКОЙ (решение пользователя 2026-12-10: «нельзя нигде увидеть, сколько
  // спишется; нужно это отобразить при наведении на здание в списке построек»). Числа берутся у
  // Colony.buildCost — тем же кодом, что списывает стройка.
  // ОТКУДА ВОЗЬМЁТСЯ ЦЕНА, ВИДНО СРАЗУ (замечание пользователя 2026-12-10: «я начал стройку, забыв
  // выгрузить ресурсы с корабля»). Стройка берёт со склада, а чего не хватило — из трюма стоящего
  // рядом корабля: на этом держится старт «строю сам», где весь запас ещё на борту. Раньше этого
  // нигде не было написано, и игрок не понимал, что платит трюмом. Теперь в строке так и сказано.
  function costText(B, ship) {
    const c = Colony.buildCost(B, 1);
    const hold = (ship && ship.cargo) || {};
    const raw = Object.keys(c.raw || {}).map(k => {
      const need = c.raw[k], have = (col && col.stock[k]) || 0;
      const fromHold = Math.max(0, Math.min(need - have, hold[k] || 0));
      return resName(k) + ' ' + n0(need) + (fromHold > 0 ? ' (из трюма ' + n0(fromHold) + ')' : '');
    });
    const comp = Object.keys(c.comp || {}).map(k =>
      Colony.compName(k.slice(0, -1), +k.slice(-1)).toLowerCase() + ' ' + n0(c.comp[k]));
    const all = raw.concat(comp).concat((B.cost || {}).uniq ? ['планетарная единица ' + B.cost.uniq] : []);
    return all.length ? all.join(', ') : 'бесплатно';
  }
  const n2 = x => x >= 100 ? n0(x) : (Math.round(x * 10) / 10).toLocaleString('ru');

  // ---------- верхняя полоса: то, на что игрок смотрит постоянно ----------
  function topStats(ship, st) {
    const used = Ship.cargoUsed(ship), lifeF = Ship.lifeShare(tbl, ship, st);
    const cell = (name, val, frac, warn) => '<div class="st"><u>' + name + '</u><b>' + val + '</b>' +
      (frac == null ? '' : bar(frac, warn)) + '</div>';
    let out = cell('Трюм', n0(used) + ' / ' + n0(st.capacity), used / st.capacity) +
      cell('Буры шахтёра', drillText(ship), Math.min(1, drillCount(ship) / 20), drillCount(ship) < 1) +
      cell('Жизнеобеспечение', hrs(Ship.lifeTicks(tbl, ship, st)), lifeF, lifeF <= COL.ALERT_LIFE) +
      (Ship.tankOf(ship) ? cell('Бак', Math.round(shipFuel(ship) * 100) + ' % · ' + shipTankText(ship),
        shipFuel(ship), shipFuel(ship) < 0.2) : '');
    if (col) {
      const s = Colony.summary(col, ctxRef.surf);
      out += cell('Склад', n0(s.used) + ' / ' + n0(s.cap), s.used / s.cap, s.room <= 0) +
        cell('Население', s.pop + ' / ' + (s.popCap || 0), s.popCap ? s.pop / s.popCap : 0) +
        cell('Планет. единиц', s.uniq) + cell('Крипта', n0(s.crypto));
    }
    return out;
  }

  // ---------- раздел «Корабль» ----------
  function shipView(ship, st, here, sel) {
    const used = Ship.cargoUsed(ship), free = Ship.cargoFree(tbl, ship, st);
    const lifeF = Ship.lifeShare(tbl, ship, st), lt = Ship.lifeTicks(tbl, ship, st);
    const y = sel ? Object.values(Colony.shipOutput(sel, Ship.mineShare(ship))).reduce((a, v) => a + v, 0) : 0;
    const wait = sel ? Ship.harvestWait(ship, ctxRef.gstar.id, ctxRef.planet.index, sel, Date.now()) : 0;

    let acts = '';
    if (ship.route) acts = '<div class="note">В авторейсе: ' + Routes.status(ship, Date.now()) +
      '. Корабль ведёт колония — управление в разделе «Рейсы».</div>';
    else if (!here) acts = '<div class="note">Корабль не у этой планеты — он у звезды ' + World.galaxy().stars[ship.star].name + '.</div>';
    else if (!Ship.hasMiner(ship)) acts = '<div class="note">Нет модуля «Шахтёр» — снимать добычу нечем. Поставьте его в конструкторе.</div>';
    else if (!sel) acts = '<div class="note">Выберите гекс на карте — с него можно снять добычу.</div>';
    else {
      const parked = ship.mine && ship.mine.q === sel.q && ship.mine.r === sel.r;
      acts = kv('Гекс ' + sel.q + ', ' + sel.r + ' отдаст', n0(y) + ' ед.') +
        '<div class="actions"><button data-act="harvest" class="primary" ' + (wait || free <= 0 ? 'disabled' : '') + '>' +
        (wait ? 'Восстановится через ' + wait + ' с' : free <= 0 ? 'Трюм полон' : lowOrbit ? 'Зачерпнуть газ' : 'Снять добычу') +
        '</button><button data-act="' + (parked ? 'unpark' : 'park') + '">' +
        (parked ? 'Снять с добычи' : 'Оставить на добыче') + '</button></div>' +
        (ship.mine ? '<div class="note">Стоит на гексе ' + ship.mine.q + ', ' + ship.mine.r +
          ' и берёт добычу каждые 10 минут, пока есть пища и топливо и не забит трюм.</div>' : '') +
        '<div class="note">Съём берёт 40 / 60 / 80 % гекса по уровню бура (бур — не выше уровня шахтёра; своего нет — младше); шахтёр 1 / 2 / 3 уровня снимает 1 / 3 / 8 разных гексов за такт на каждой планете; шахтёры складываются — ' +
        'каждый съём берёт свой гекс. Съём стоит 1 бур ' +
        '(«Оборудование» уровня шахтёра) и энергию шахтёра из бака. Снятый гекс закрыт и для других кораблей до конца такта.</div>';
    }
    // МЕНЮ КОРАБЛЯ — ОТДЕЛЬНАЯ СТРАНИЦА (План §0д): сборка, имя, флот, перегрузка и заправка там.
    // Здесь остаётся то, ради чего раздел и нужен на карте: съём добычи с выбранного гекса.
    const menu = '<div class="actions"><button data-act="shipmenu" class="primary">Меню корабля</button></div>';
    return '<h4>' + shipName(ship) + '<span class="tag">' + (st.clsName || (st.cls ? st.cls.name : '')) + '</span></h4>' + menu +
      '<div class="sub">' + (here ? 'Корабль ' + (lowOrbit ? 'на низкой орбите' : 'на поверхности') : 'Корабль в другом месте') +
      ' · экипаж ' + Ship.crew(ship) + ' (' + (ship.pax || 0) + ' пассажиров), ест ' + Ship.crew(ship) + ' пищи за такт</div>' +
      kv('Трюм', n0(used) + ' / ' + n0(st.capacity)) + bar(used / st.capacity) +
      kv('Буры шахтёра', drillText(ship)) +
      kv('Жизнеобеспечение', n0(Ship.lifeLeft(tbl, ship, st)) + ' пищи · ' + hrs(lt)) + bar(lifeF, lifeF <= COL.ALERT_LIFE) +
      acts;
  }

  // ---------- раздел «Склад»: вместимость и перегрузка в обе стороны (как в v2) ----------
  // БИРЖА ЧУЖОЙ КОЛОНИИ (слово пользователя 2026-12-18: «биржа игроку тоже не доступна колонии»): цены колонии NPC или станции
  // торговца — Colony.tradeQuote, сделка — Colony.trade (те же, что на экране корабля); цены видны всегда, сделка — когда
  // активный корабль сел на эту планету.
  let tradeMsg = '', tradeQ = {}, tradeSnap = null;   // tradeSnap — цены биржи на экране (кнопка «Запомнить цены» → World.notePrices)   // введённое игроком количество — раздел перерисовывается каждую секунду
  document.addEventListener('input', e => { const q = e.target.dataset && e.target.dataset.q; if (q && q.startsWith('trade:')) tradeQ[q.slice(6)] = e.target.value; });
  function tradeView(F, ship, st, here) {
    if (F.col.pirate) return '<h4>Биржа — <span style="color:' + F.color + '">' + F.who + '</span></h4>' + (tradeMsg ? '<div class="note">' + tradeMsg + '</div>' : '') + ExchangeUI.html(tbl, ship, F.col.star, F.col.planet);   // своих цен у станции нет — общая биржа
    const free = Ship.cargoFree(tbl, ship, st), Q = (Colony.tradeQuoteFor ? Colony.tradeQuoteFor(F.col, ctxRef.surf, Colony.me()) : Colony.tradeQuote(F.col, ctxRef.surf)) || [], wallet = World.crypto || 0;   // цены — по отношению фракции (Dip)
    $('sect-note').hidden = false;
    tradeSnap = { star: F.col.star, planet: F.col.planet, name: F.who, rows: Q.map(q => { const ck = q.colKey || q.key; return { key: q.key, have: /^[a-z]+[123]$/.test(ck) && !RESOURCES.some(r => r.key === ck) ? ((F.col.comp || {})[ck] || 0) : ((F.col.stock || {})[ck] || 0), buyQty: q.buyQty, bid: q.bid, sellQty: q.sellQty, ask: q.ask }; }) };
    let h = '<h4>Биржа — <span style="color:' + F.color + '">' + F.who + '</span></h4>' +
      '<div class="sub">деньги ' + (F.col.station ? 'станции' : 'колонии') + ' ' + n0(F.col.crypto || 0) + ' · ваши ' + n0(wallet) + '</div>' +
      (tradeMsg ? '<div class="note">' + tradeMsg + '</div>' : '') +
      '<div class="note">Цены — свои у колонии: продаёте по её цене покупки, покупаете по её цене продажи. Число справа — сколько у вас в трюме; склад колонии — «у колонии» в строке.' +
      (here ? '' : ' Чтобы торговать, посадите сюда активный корабль.') + '</div>';
    h += ExchangeUI.html(tbl, ship, F.col.star, F.col.planet) + (F.col.station ? '<div class="ex-h">Склад этой станции</div>' : '');   // общая биржа станций
    h += Q.map(q => {
      const have = (ship.cargo || {})[q.key] || 0;
      const nSell = Math.min(have, q.buyQty), nBuy = Math.min(q.sellQty, Math.floor(free), Math.floor(wallet / Math.max(1e-9, q.ask)));
      // У КОЛОНИИ И В ТРЮМЕ — ОБА ЧИСЛА (2026-12-25: пользователь принял число строки — трюм — за склад колонии: «сдал воду, но у колонии
      // их всё равно 0»; в сохранении у колонии 10 835). Жирное — в трюме, как прежде; склад колонии — в описании строки.
      const ck = q.colKey || q.key, atCol = /^[a-z]+[123]$/.test(ck) && !RESOURCES.some(r => r.key === ck) ? ((F.col.comp || {})[ck] || 0) : ((F.col.stock || {})[ck] || 0);
      const what = 'у колонии ' + n0(atCol) + ' · ' + (q.buyQty > 0 ? 'берёт ' + n0(q.buyQty) + ' по ' + n0(Math.round(q.bid)) : 'не берёт') + ' · ' +
        (q.make ? 'банк сделает ' + n0(q.sellQty) + ' по ' + n0(Math.round(q.ask)) : q.sellQty > 0 ? 'даёт ' + n0(q.sellQty) + ' по ' + n0(Math.round(q.ask)) : 'не даёт');
      return '<div class="trade-row' + (q.buyQty > 0 || q.sellQty > 0 ? '' : ' zero') + '"><span>' + resName(q.key) + ' <i style="opacity:.7">' + what + '</i></span>' +
        '<b title="в трюме корабля">' + n0(have) + '</b><input type="number" min="0" step="1" style="width:70px" value="' + (tradeQ[q.key] != null ? tradeQ[q.key] : Math.max(0, Math.floor(nSell || nBuy))) + '" data-q="trade:' + q.key + '">' +
        '<button data-tsell="' + q.key + '" ' + (here && nSell > 0 ? '' : 'disabled') + '>Продать</button>' +
        '<button data-tbuy="' + q.key + '" ' + (here && nBuy > 0 ? '' : 'disabled') + '>Купить</button></div>';
    }).join('');
    // КОЛОНИСТЫ — в обе стороны (Colony.paxQuote/paxBid, те же, что на экране корабля)
    const P = Colony.paxQuote(F.col, ctxRef.surf), B = Colony.paxBid(F.col, ctxRef.surf);
    if (P || B) {
      const room = Math.max(0, paxCap(shipDesign(ship)) - (ship.pax || 0));
      const nBuy = P ? Math.min(P.qty, room, Math.floor(wallet / Math.max(1e-9, P.ask))) : 0, nSell = B ? Math.min(B.qty, ship.pax || 0) : 0;
      const what = (B && B.qty > 0 ? 'берёт ' + n0(B.qty) + ' по ' + n0(Math.round(B.bid)) : 'не берёт') + ' · ' +
        (P && P.qty > 0 ? 'даёт ' + n0(P.qty) + ' по ' + n0(Math.round(P.ask)) : 'безработных нет') + ' · мест на борту ' + n0(room);
      h += '<div class="trade-row' + (nBuy > 0 || nSell > 0 || (P && P.qty > 0) || (B && B.qty > 0) ? '' : ' zero') + '"><span>Колонисты <i style="opacity:.7">' + what + '</i></span>' +
        '<b>' + n0(ship.pax || 0) + '</b><input type="number" min="0" step="1" style="width:70px" value="' + (tradeQ.pax != null ? tradeQ.pax : Math.max(0, nSell || nBuy)) + '" data-q="trade:pax">' +
        '<button data-tsell="pax" ' + (here && nSell > 0 ? '' : 'disabled') + '>Продать</button>' +
        '<button data-tbuy="pax" ' + (here && nBuy > 0 ? '' : 'disabled') + '>Купить</button></div>';
    }
    return h;
  }
  function whView(ship, st, here) {
    const free = Ship.cargoFree(tbl, ship, st);
    const hold = Object.entries(ship.cargo || {}).filter(e => e[1] > 0.5).sort((a, b) => b[1] - a[1]);
    const holdRows = hold.length ? hold.map(e =>
      '<div class="tr"><span>' + resName(e[0]) + '</span><b>' + n0(e[1]) + '</b>' +
      (here && col ? '<button data-put="' + e[0] + '" title="Выгрузить на склад">→ склад</button>' : '') + '</div>'
    ).join('') : '<div class="note">Трюм пуст.</div>';
    const holdBlock = '<div class="sect"><div class="rg-h">Трюм корабля · ' + n0(Ship.cargoUsed(ship)) +
      ' / ' + n0(st.capacity) + '</div>' + bar(Ship.cargoUsed(ship) / st.capacity) + holdRows + '</div>';
    if (!col) { const F = foreign(); return F ? tradeView(F, ship, st, here) + holdBlock
      : '<h4>Трюм корабля</h4>' + holdRows + '<div class="note">Колонии нет — выгружать некуда.</div>'; }

    const sum = Colony.summary(col, ctxRef.surf);
    const goods = Ship.colonyGoods(col);
    const rows = goods.length ? goods.map(g =>
      '<div class="tr"><span>' + g.name + '</span><b>' + n0(g.qty) + '</b>' +
      (here ? '<button data-take="' + g.key + '" ' + (free > 0 ? '' : 'disabled') + ' title="Взять в трюм">→ трюм</button>' : '') + '</div>'
    ).join('') : '<div class="note">Склад пуст.</div>';
    const lifeF = Ship.lifeShare(tbl, ship, st);
    const acts = here ? '<div class="actions">' +
      '<button data-act="unload" ' + (Ship.cargoUsed(ship) > 0 ? '' : 'disabled') + '>Выгрузить всё</button>' +
      '<button data-act="recharge" ' + (col.food > 0 && lifeF < 1 ? '' : 'disabled') + '>Зарядить пищей</button>' +
      '<button data-act="holdfood" ' + ((ship.cargo || {}).food > 0 && lifeF < 1 && Ship.atPort(ship, col) ? '' : 'disabled') + ' title="Из трюма — при посадке (пополняется и само)">Зарядить из трюма</button>' +
      (Ship.tankOf(ship) ? '<button data-act="refuel" ' + (shipFuel(ship) < 1 - 1e-6 ? '' : 'disabled') + '>Заправить (' +
        FUEL[Ship.tankOf(ship).key].name.toLowerCase() + ': трюм, склад)</button>' : '') +
      ((I => I ? '<button data-act="tpfill" ' + (ship.tpE < I.cap - 1 ? '' : 'disabled') + ' title="Накопитель телепорта батареями из трюма и со склада; сам заряжается от топлива за час">Зарядить телепорт (' +
        n0(ship.tpE) + ' / ' + n0(I.cap) + ')</button>' : '')(Ship.tpCharge(tbl, ship, Date.now()))) + '</div>'
      : '<div class="note">Перегрузка возможна, только когда корабль у этой планеты.</div>';

    return '<h4>Склад планеты</h4>' +
      '<div class="sub">' + n0(sum.used) + ' / ' + n0(sum.cap) + ' ед. · постройка даёт два трюма (' +
      n0(sum.cap / Math.max(1, sum.live.length)) + ' ед.)</div>' + bar(sum.used / sum.cap, sum.room <= 0) +
      (sum.room <= 0 ? '<div class="note bad">Склад полон: добыча пропадает. Стройте дальше или вывозите.</div>' : '') +
      rows + '<div class="sect"><div class="rg-h">⇄ Перегрузка</div>' + acts + '</div>' + holdBlock + wasteBlock();
  }

  // ---------- токсичность планеты (ТЗ §8.21) ----------
  function ecoBlock() {
    if (!col) return '';
    const e = Colony.ecology(col, ctxRef.surf);
    const tf = col.tf, tdl = Colony.tfDaysLeft(col, ctxRef.surf);
    const tfLine = !e.terra ? '' : kv('Терраформирование', tf && !tf.done ? 'идёт · до нормы ~' + Math.ceil(tdl) + ' сут' : 'завершено') +
      '<div class="note">' + (tf && !tf.done
        ? 'Температура ' + Math.round(tf.tempK) + ' K, давление ' + Math.round(tf.pressure) + ', токсичность ' + Math.round(tf.toxicity) + ', радиация ' + Math.round(tf.radiation) +
          // Посев — биомасса (2026-12-10): микробиота и флора были ресурсами старой дюжины, их
          // на гексах нет. Список сеемого один (Colony TF_BIO), здесь только показ.
          '; посев на гекс: биомасса ' + ((tf.bio || {}).biomass || 0).toFixed(1).replace('.', ',') +
          '. Содержание — 10 % цены в сутки.'
        : 'Условия планеты — по норме расы, жизнь засеяна.') + ' Разберут за долги — планета вернётся к своим условиям.</div>';
    return tfLine +
      kv('Токсичность', e.tox + ' из 100') +
      '<div class="note">База планеты ' + e.base + (e.extra ? ' · +' + e.extra * COL.TOX_PER_EXTRA + ' за ' + e.extra + ' секций гексов сверх первой' : '') +
      (e.clean ? ' · −' + e.clean * COL.TOX_CLEAN + ' очистные' : '') + '. Биомасса −' + e.tox + ' %.</div>' +
      kv('Радиация', e.radiation + ' из 100' + (e.radAdd || e.radCut ? ' (' + [e.radAdd ? '+' + e.radAdd + ' реакторы' : '', e.radCut ? '−' + e.radCut + ' очистные' : ''].filter(Boolean).join(', ') + ')' : '')) +
      (D => kv('Купола', D.lived + ' заселено из ' + D.domes + ', мест ' + D.slots) +
        kv('Рост сытого купола', (D.grow1 >= 0 ? '+' : '−') + Math.abs(D.grow1).toFixed(2).replace('.', ',') + ' жит. за такт (Q планеты ×' + D.Q.toFixed(2).replace('.', ',') + ')') +
        (D.Q < 1 && D.byLvl ? kv('… по уровню купола', D.byLvl.map(x => x.lvl + ' ур. ' + (x.grow >= 0 ? '+' : '−') + Math.abs(x.grow).toFixed(2).replace('.', ',') + (x.n ? ' (' + x.n + ')' : '')).join(' · ')) : '') +
        (col.domes ? kv('Прошлый такт', 'сыты ' + col.domes.fed + ', впроголодь ' + col.domes.part + ', без еды ' + col.domes.starve) : '') +
        '<div class="note">Купол за такт ест один набор: 8 пищи 1 ур. + 3 воды, или 3 пищи 2 ур. + 2 воды, или 1 пищу 3 ур. + 1 воду — сначала лучший. Часть набора — −1 житель, ничего — купол вымирает.</div>')(Colony.domeRates(col, ctxRef.surf)) +
      (b => kv('Условия', '×' + b.all.toFixed(2).replace('.', ',')) +
        '<div class="note">' + b.race + ', относительно нормы расы: токсичность ×' + b.tox.toFixed(2).replace('.', ',') +
        ', радиация ×' + b.rad.toFixed(2).replace('.', ',') + ', температура ' + (e.tempK != null ? Math.round(e.tempK) + ' K ' : '') +
        '×' + b.temp.toFixed(2).replace('.', ',') + ', давление ' + (Colony.envOf(col, ctxRef.surf).pressure ?? '—') + ' ×' + b.press.toFixed(2).replace('.', ',') +
        '. Больше 1 — лучше нормы и покрывает слабые стороны; 0 — смертельно.</div>')(Colony.birthEnv(col, ctxRef.surf));
  }

  // ---------- отходы: что выбросил полный склад (col.waste, js/colony.js) ----------
  // Решение пользователя: склад переполнен — колония выбрасывает ненужное, а счётчик показывает,
  // какие ресурсы и в каких объёмах уходят в отходы (потом их можно будет продавать на бирже или
  // утилизировать).
  function wasteBlock() {
    const w = (col && col.waste) || {};
    const keys = Object.keys(w).filter(k => w[k] >= 0.5).sort((a, b) => w[b] * Colony.volOf(b) - w[a] * Colony.volOf(a));
    const total = keys.reduce((a, k) => a + w[k] * Colony.volOf(k), 0);
    return '<div class="sect"><div class="rg-h">Отходы · выброшено при полном складе' +
      (keys.length ? ' · ' + n0(total) + ' объёма' : '') + '</div>' +
      (keys.length ? keys.map(k => '<div class="tr"><span>' + resName(k) + '</span><b>' + n0(w[k]) + '</b></div>').join('')
        : '<div class="note">Пока ничего не выброшено.</div>') +
      '<div class="note">Склад полон — уходит то, чего на нём больше всего; бронь энергии и сырья на содержание не трогается.</div></div>';
  }

  // ---------- раздел «Рейсы»: колония сама гоняет корабль за ресурсом (js/routes.js) ----------
  const fmtSec = s => s < 90 ? Math.round(s) + ' с' : s < 5400 ? Math.round(s / 60) + ' мин' : (s / 3600).toFixed(1).replace('.', ',') + ' ч';
  function scanNow(ship) {
    const now = Date.now();
    if (rScan && rScan.target === rTarget && rScan.ship === ship.id && now - rScan.at < 10000) return rScan.rows;
    const rows = Routes.scan(tbl, ship, { star: col.star, planet: col.planet }, rTarget, {
      galaxy: () => World.galaxy(),
      surface: (st, pl) => {
        if (st === ctxRef.gstar.id && pl === ctxRef.planet.index) return ctxRef.surf;
        const g = World.galaxy().stars[st], p = g && sysBody(generateSystem(g), pl);
        return p ? generateSurface(p, g) : null;
      },
      colony: (st, pl) => World.colony(st, pl),
    });
    rScan = { target: rTarget, ship: ship.id, at: now, rows };
    return rows;
  }
  // Путевой лист: нужды колонии, снятые при вылете (в пути корабль с ними не сверяется), и стоянки.
  function waybill(r) {
    const G = { s: 'структурных', c: 'вычислительных', e: 'энергии (в водородах)', b: 'биомассы' };
    const need = r.need ? Object.keys(r.need.def).filter(g => r.need.def[g] > 0).map(g => n0(r.need.def[g]) + ' ' + G[g]).join(', ') : '';
    const stops = (r.sheet || []).slice(-8).map(x => x.name + ' (' + x.q + ', ' + x.r + ') — ' + n0(x.vol)).join(' · ');
    return kv('Путевой лист', (r.sheet || []).length + ' съёмов') +
      '<div class="note">Задание при вылете: ' + (need || 'нужды закрыты — берёт сверх, что ценнее') + '.' +
      (stops ? ' Стоянки: ' + stops + '.' : '') + ' В пути корабль задание не меняет; новый лист — дома.</div>';
  }
  // РАЗДЕЛ «РЕЙСЫ» — АВТОЗАДАЧИ (js/autotask-ui.js); прежний авторейс колонии у активного корабля — ниже, только чтобы его снять
  function routeView(ship, here) {
    return AutoTaskUI.html({ star: ctxRef.gstar.id, planet: ctxRef.planet.index }) + (ship.route ? oldRouteView(ship, here) : '');
  }
  function oldRouteView(ship, here) {
    const T = ROUTE_TARGETS;
    let head = '<h4>Авторейсы</h4><div class="sub">Колония сама гоняет корабль: долетел → копает гекс, пока не забит трюм → ' +
      'везёт домой → выгружает и выбирает следующую цель. Сканер смотрит свою систему и ' + Routes.ROUTE.STARS +
      ' ближайших звёзд (до ' + Routes.ROUTE.KPC + ' кпк).</div>';
    if (ship.route && (ship.route.target === 'line' || ship.route.sup)) {
      // Постоянный маршрут (ТЗ §8.32) и рейс снабжения (§8.31) — своя сводка: у них нет цели сканера.
      const r = ship.route, L = r.line, book = L && col && (col.lines || {})[ship.id];
      const nm = k => ((RAW_ALL.find(x => x.key === k) || { name: k }).name).toLowerCase();
      const rate = book ? Object.keys(book.measured ? book.rate : book.est || {}).map(k => nm(k) + ' ' + n0((book.measured ? book.rate : book.est)[k])).join(', ') : '';
      return head + kv('Задание', L ? 'постоянный маршрут' : 'снабжение: ' + r.dest.name) + kv('Сейчас', Routes.status(ship, Date.now()) || '—') +
        (L ? kv('Кольцо', L.stops.map(s => s.name + ' (' + s.keys.map(nm).join(', ') + ', ' + s.n + ' съёмов)').join(' → ') + ' → домой') +
          kv('Кругов', L.loops) + (rate ? kv(book.measured ? 'Подвоз в сутки' : 'Прикидка в сутки', rate) : '') : '') +
        (r.last && r.last.goods ? kv('Последний круг', Object.keys(r.last.goods).filter(k => r.last.goods[k] >= 1).map(k => nm(k) + ' ' + n0(r.last.goods[k])).join(', ')) : '') +
        '<div class="actions"><button data-act="routestop" ' + (r.stop ? 'disabled' : '') + '>' +
        (r.stop ? 'Возвращается — будет снят' : 'Вернуть и снять') + '</button></div>';
    }
    if (ship.route) {
      const r = ship.route;
      return head + kv('Цель', T[r.target].name) + kv('Сейчас', Routes.status(ship, Date.now())) +
        kv('Куда', r.dest.name + ' · гекс ' + r.dest.q + ', ' + r.dest.r + (r.auto ? ' · выбирает сама' : ' · выбран вручную')) +
        (r.target === 'need' ? waybill(r) : kv('План рейса', '~' + r.plan.n + ' съёмов · +' + n0(r.plan.perHour) + ' ' + T[r.target].unit + '/ч')) +
        kv('Рейсов сделано', r.trips) +
        (r.last ? kv('Последний', 'с ' + r.last.from + ': ' + n0(r.last.brought) + ' ' + T[r.target].unit) : '') +
        '<div class="actions"><button data-act="routestop" ' + (r.stop ? 'disabled' : '') + '>' +
        (r.stop ? 'Возвращается — рейс будет снят' : 'Вернуть и снять с рейса') + '</button></div>';
    }
    if (!col) return head + '<div class="note">Колонии нет — возить некуда.</div>';
    const tabs = '<div class="actions">' + Object.keys(T).map(k => '<button data-rtarget="' + k + '"' +
      (k === rTarget ? ' class="primary"' : '') + '>' + T[k].name + '</button>').join('') + '</div>';
    const why = !Ship.hasMiner(ship) ? 'Нет модуля «Шахтёр» — копать нечем.'
      : !here ? 'Корабль должен стоять у этой колонии — отсюда он уходит и сюда возвращается.' : null;
    const rows = scanNow(ship);
    const ok = rows.filter(x => !x.err);
    const list = ok.slice(0, 10).map((x, i) =>
      '<button class="bl" data-rgo="' + i + '" ' + (why || !(x.net > 0) ? 'disabled' : '') + '><span>' + x.name +
      (x.home ? ' · своя планета' : x.star === col.star ? ' · своя система' : ' · ' + x.kpc.toFixed(2).replace('.', ',') + ' кпк') +
      (x.gas ? ' · газовый гигант' : '') +
      '<i>гекс ' + x.q + ', ' + x.r + ' · ' + x.n + ' съёмов · рейс ' + fmtSec(x.sec) + ' (полёт ' + fmtSec(x.tOut + x.tBack) + ')' +
'</i></span><b>+' + n0(x.perHour) + '/ч</b></button>').join('');
    const bad = rows.filter(x => x.err).length;
    return head + '<div class="rg-h">Что возить</div>' + tabs +
      (why ? '<div class="note bad">' + why + '</div>' : '') +
      '<div class="actions"><button data-act="routeauto" class="primary" ' + (why || !ok.some(x => x.net > 0) ? 'disabled' : '') +
      '>Лучшая цель, выбирать самой</button></div>' +
      '<div class="sect"><div class="rg-h">Сканер · чистая выгода в час (' + T[rTarget].unit + ')</div>' +
      (list || '<div class="note">Рентабельных планет не найдено.</div>') +
      (bad ? '<div class="note">Недоступно ' + bad + ' планет (жизнеобеспечение или топливо).</div>' : '') + '</div>' +
      '<div class="note">Корабль берёт ВСЕ ресурсы гекса — долю по шахтёрам (50 / 70 / 100 %), за съём тратит 1 бур и энергию шахтёра. Выгода — привезённое, делённое на время рейса с полётом туда и обратно. Буры на рейс корабль берёт со склада колонии. ' +
      'Что не влезло на склад — уходит в отходы.</div>';
  }

  // ---------- раздел «Производство»: компоненты на склад или уникальный ресурс ----------
  // ЗАКАЗ ПРОИЗВОДСТВУ ЧУЖОЙ КОЛОНИИ (слово пользователя 2026-12-25: «тут игрок должен иметь возможность заказать любые производства,
  // доступные колонии, чтоб арендовать свободные мощности для своих нужд на свои ресурсы на складе планеты и в трюме корабля»): мощность и
  // цена работы — Colony.jobQuote, заказ — Colony.jobPlace (сырьё — со склада внаём, потом из трюма), готовое — на ваш склад у колонии.
  let jobMsg = '';
  // Три здания, что принимают заказы (Colony.jobKind): производство — компоненты, кроме пищи, и батареи; ферма — пища; генератор — батареи
  const JOB_UI = [['prod', 'Производство', 'компоненты и батареи'], ['farm', 'Ферма', 'пища'], ['gen', 'Генератор', 'батареи']];
  const jobHere = (kind, mat) => Colony.jobKind(mat) === kind || kind === 'prod' && mat === 'energy';   // батареи — и производству (jobPlace via)
  function jobView(F) {
    const ship = World.active(), here = ship.star === ctxRef.gstar.id && ship.planet === ctxRef.planet.index && ship.landed;
    let h = '<h4>Заказ производствам — <span style="color:' + F.color + '">' + F.who + '</span></h4>' + (jobMsg ? '<div class="note">' + esc(jobMsg) + '</div>' : '') +
      '<div class="note">Сырьё по рецепту — с вашего склада у этой колонии, затем из трюма ' + (here ? 'корабля' : '(корабль должен сесть здесь)') + '. Работают свободные мощности — после работы самой колонии. Работа — ' + Math.round(Colony.jobShare(F.col) * 100) + ' % цены. Заказ выдаётся целиком: в трюм вашего корабля, если он стоит здесь, что не влезло — на ваш склад у колонии (забрать кнопкой «→ трюм» в меню корабля).</div>';
    const mine = Colony.jobEta(F.col, Colony.me(), Date.now());   // выдаются целиком: готово из скольких и когда (Colony.jobEta)
    const eta = at => !isFinite(at) ? 'ждёт свободной мощности' : (s => s <= 0 ? 'вот-вот' : 'через ' + (s < 3600 ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : Math.floor(s / 3600) + ' ч ' + Math.round(s % 3600 / 60) + ' мин'))(Math.round((at - Date.now()) / 1000));
    if (mine.length) h += '<div class="sect"><div class="rg-h">Ваши заказы — выдаются целиком на ваш склад у колонии</div>' + mine.map(j => kv(j.name, n0(j.done) + ' из ' + n0(j.n) + ' · ' + eta(j.at))).join('') + '</div>';
    const G = ((F.col.held || {})[Colony.me()] || {}).goods || {}, C = here ? (ship.cargo || {}) : {};
    let any = false;
    for (const [kind, title, what] of JOB_UI) {
      const J = Colony.jobQuote(F.col, ctxRef.surf, kind); if (!J || !J.lvl) continue; any = true;
      h += '<div class="sect"><div class="rg-h">' + title + ' ' + J.lvl + ' ур. · ' + what + ' · свободно ' + n0(J.freePerDay) + ' шт. в сутки · в очереди ' + n0(J.queued) + '</div>';
      for (const m of COMPONENTS) { if (!jobHere(kind, m.key)) continue;
        for (let t = 1; t <= J.lvl; t++) {
          const R = Colony.jobRecipe(F.col, kind, m.key, t, J.lvl), mix = R.mix, out = R.out;
          const can = Object.keys(mix).reduce((a, k) => Math.min(a, Math.floor(((G[k] || 0) + (C[k] || 0)) / mix[k])), Infinity) * out;
          const rec = Object.keys(mix).map(k => resName(k) + ' ' + mix[k] + ' (есть ' + n0((G[k] || 0) + (C[k] || 0)) + ')').join(', ');
          h += '<div class="trade-row' + (can > 0 ? '' : ' zero') + '"><span>' + esc(Colony.compName(m.key, t)) + ' <i style="opacity:.7">' + esc(rec) + ' → ' + out + ' шт. · работа ' + n0(Math.round(J.fee(m.key, t) * out * (Colony.dipK ? Colony.dipK(F.col) : 1))) + ' за партию</i></span>' +
            '<b title="сколько выйдет из вашего сырья">' + n0(isFinite(can) ? can : 0) + '</b><input type="number" min="0" step="1" style="width:70px" value="' + Math.max(0, Math.min(isFinite(can) ? can : 0, J.freePerDay)) + '" data-q="job:' + kind + m.key + t + '">' +
            '<button data-job="' + m.key + ':' + t + ':' + kind + '" ' + (can > 0 && J.freePerDay > 0 ? '' : 'disabled') + '>Заказать</button></div>';
        } }
      h += '</div>';
    }
    return any ? h : h + '<div class="note">У этой колонии нет ни производства, ни фермы, ни генератора — заказать нечего.</div>';
  }
  // РОБОТЫ (План «Роботы»): сколько есть, накормлено и занято; заказ фабрике — сколько держать (Colony.setBotWant)
  function robotsBox() {
    if (!col || !(Colony.has(col, 'robots') || col.robots > 0)) return '';
    const C = COL.ROBOT, cost = Object.keys(C.cost).map(k => resName(k) + ' ' + C.cost[k]).join(', ');
    return '<div class="sect"><div class="rg-h">Роботы</div>' +
      kv('Роботов', n0(col.robots || 0) + ' · работают ' + n0(col.botsWork || 0) + ' · накормлено ' + n0(col.botsOn || 0)) +
      (Colony.has(col, 'robots') ? '<div class="trade-row"><span>Держать роботов <i style="opacity:.7">фабрика собирает 1 за такт: ' + esc(cost) + '</i></span>' +
        '<input type="number" min="0" step="1" style="width:70px" value="' + (col.botWant || 0) + '" data-q="botwant"><button data-act="botwant">Заказать</button></div>' : '') +
      '<div class="note">Робот работает вместо жителя, куполов не нужно, на вахте — в полную силу и без токсичности. Тариф — ' +
      Object.keys(C.eat).map(k => C.eat[k] + ' ' + resName(k).toLowerCase()).join(' и ') + ' за такт на каждого робота, занят он или нет; не хватило — стоит.</div></div>';
  }
  // ФЕРМА В РАЗДЕЛЕ «ПРОИЗВОДСТВО» (слово пользователя 2026-12-30: «не вижу фермы, производит она или нет, какое число продукции, а если не производит —
  // чего ей не хватает»): Colony.farmStatus — итог прошлого такта и причина простоя; своих расчётов нет
  function farmBox() {
    const S = col && Colony.farmStatus ? Colony.farmStatus(col, ctxRef.surf) : null; if (!S) return '';
    const L = S.last, out = L ? L.out.map((v, i) => v > 0 ? 'пища ' + (i + 1) + ' ур. +' + n0(v) : '').filter(Boolean).join(', ') : '';
    const on = L && L.made > 0;
    return '<div class="sect"><div class="rg-h">Фермы · ' + S.farms + ' (ур. ' + S.lvl.join(', ') + ')</div>' +
      kv('Состояние', '<b style="color:' + (on ? '#3fb950' : '#f85149') + '">' + (on ? 'производит' : 'стоит') + '</b>') +
      kv('Сборок за такт', L ? n0(L.made) + ' из ' + n0(L.ops) : '— (такт ещё не прошёл)') +
      (out ? kv('Вышло за такт', out) : '') +
      (S.why ? '<div class="note' + (on ? '' : ' bad') + '">' + esc(S.why) + '</div>' : '') +
      '<div class="note">Сборка — ' + Object.keys(S.recipe).map(k => resName(k).toLowerCase() + ' ' + S.recipe[k]).join(' + ') + ' (или биомасса); ферма держит запас пищи куполам, вахтам и кораблям и сверх него не делает.</div></div>';
  }
  function prodView() {
    if (!col) { const F = foreign(); return F && F.col.npc ? jobView(F) : '<h4>Производство</h4><div class="note">Колонии нет.</div>'; }
    if (!Colony.has(col, 'prod')) return '<h4>Производство</h4>' + farmBox() + robotsBox() +
      '<div class="note">Нужна постройка «Производство» — поставьте её в разделе «Строительство».</div>';
    const order = col.order || { kind: 'uniq' };
    const compRows = col.comp && Object.keys(col.comp).some(k => col.comp[k] > 0.5)
      ? Object.keys(col.comp).filter(k => col.comp[k] > 0.5).map(k => kv(resName(k), n0(col.comp[k]))).join('')
      : '<div class="note">Компонентов пока нет.</div>';
    const uniqOn = order.kind === 'uniq';
    const pick = Colony.uniqPick(col);
    const orders = '<button class="bl" data-order="uniq" ' + (uniqOn ? 'disabled' : '') + '>' +
      '<span>Уникальный ресурс планеты<i>' + (pick ? '10 + 10 + 10 сырья трёх уровней разных типов: ' +
        pick.map(resName).join(', ') : 'не хватает сырья трёх уровней разных типов') +
      ' · одна единица в сутки</i></span><b>' + (uniqOn ? 'делается' : 'заказать') + '</b></button>' +
      MAT_TYPES.map(m => TIERS.map(t => {
        const on = order.kind === 'comp' && order.mat === m.key && order.tier === t;
        const cost = Colony.compCost(m.key, t);
        const lvl = Colony.live(col).filter(b => b.kind === 'prod').reduce((a, b) => Math.max(a, b.lvl), 0);
        const locked = t > lvl;   // производство делает компоненты не выше своего уровня
        const txt = locked ? 'нужно производство ' + t + ' уровня — улучшение в «Строительстве»' : Object.keys(cost).map(k => resName(k) + ' ' + cost[k]).join(' + ');
        return '<button class="bl" data-order="comp:' + m.key + ':' + t + '" ' + (on || locked ? 'disabled' : '') + '>' +
          '<span>' + Colony.compName(m.key, t) + '<i>' + txt + (locked ? '' : ' за штуку · до ' + COL.PROD_COMP + ' за такт') + '</i></span>' +
          '<b>' + (on ? 'делается' : 'заказать') + '</b></button>';
      }).join('')).join('');
    return '<h4>Производство</h4>' +
      '<div class="sub">Делает из сырья склада. Заказ один: либо компоненты, либо уникальный ресурс.</div>' +
      kv('Планетарных единиц', col.uniq) +
      '<div class="sect"><div class="rg-h">Компоненты на складе</div>' + compRows + '</div>' +
      '<div class="sect"><div class="rg-h">Что делать</div>' + orders + '</div>' + farmBox() + robotsBox();
  }

  // ---------- раздел «Строительство» ----------
  function buildView(ship, here, sel) {
    if (!col) {
      const can = here && (ship.pax || 0) > 0 && !lowOrbit;
      return '<h4>Колонии нет</h4>' +
        '<div class="sub">Высадите колонистов: они станут населением, трюм — складом, пища — запасом колонии.</div>' +
        '<div class="actions"><button data-act="found" class="primary" ' + (can ? '' : 'disabled') + '>' +
        'Высадить ' + (ship.pax || 0) + ' колонистов</button></div>' +
        (lowOrbit ? '<div class="note">Газовый гигант: поверхности нет, высаживать некуда. Здесь строят только орбитальную станцию.</div>'
          : here ? '' : '<div class="note">Корабль должен сесть на эту планету.</div>');
    }
    // КОЛОНИСТЫ ЖИВУТ В ТРЮМЕ, ПОКА НЕТ ЖИЛЬЯ (решение пользователя 2026-12-09). Пока на борту есть
    // люди, показываем высадку: Colony.landPax пустит ровно столько, сколько влезает в купола.
    const pax = ship.pax || 0;
    const freeBeds = Math.max(0, Colony.domeCap(col) - (col.pop || 0));
    // без куполов, но со зданиями — высадка ВАХТОЙ (Colony.landPax): каждый ест 1 пищу за такт со склада
    const shiftOk = Colony.domeCap(col) <= 0 && (col.buildings || []).some(b => !b.dead);
    const landBox = pax > 0 ? '<div class="sect"><div class="rg-h">Колонисты на борту: ' + pax + '</div>' +
      '<div class="actions"><button data-act="land" class="primary" ' +
      (here && (freeBeds > 0 || shiftOk) ? '' : 'disabled') + '>' + (shiftOk ? 'Высадить вахту: ' + pax : 'Высадить ' + Math.min(pax, freeBeds || pax)) + '</button></div>' +
      '<div class="note">' + (!here ? 'Корабль должен сесть на эту планету.'
        : shiftOk ? 'Куполов нет — колонисты сойдут вахтой на работу в зданиях. Каждый ест 1 пищу за такт со склада колонии: выгрузите пищу из трюма, без неё вахтовик гибнет.'
        : freeBeds > 0 ? 'Свободных мест: ' + freeBeds + '. Пока люди в трюме, они едят корабельную пищу.'
        : 'Жилья нет — постройте купол. На планете без купола жители гибнут, поэтому держим их на борту.') +
      '</div></div>' : '';
    const s = Colony.summary(col, ctxRef.surf);
    const rateSum = Object.values(s.rate).reduce((a, v) => a + v, 0);
    const stats = kv('Население', s.pop + ' / ' + (s.popCap || 0)
      + (s.domes ? ' · куполов сыто ' + s.domes.fed + ' из ' + s.domes.lived : '')) +
      // Рабочие: отдельно жизненный минимум (работает всегда, без жалованья) и оплачиваемый рост.
      // Без этой подписи игрок видит «13 из 20» и думает, что колония сломалась, — а она намеренно
      // держит места пустыми, пока доход их не окупает (ТЗ §8.30).
      kv('Рабочих', s.workers + ' из ' + s.jobs
        + (s.workers < s.jobs ? ' · ' + (s.jobs - s.workers) + ' мест без жителей (на здание — по уровню)' : '')) +
      kv('Минимум', s.vital + ' мест · без жалованья') +
      kv('Крипта', n0(s.crypto) + ' · доход ' + n0(s.income) + ', жалованье ' + n0(s.wage) + ' за такт') +
      kv('Планетарные единицы', s.uniq) + kv('Добыча', n0(rateSum) + ' ед./такт') +
      kv('Содержание', n0(s.upkeep) + ' ед. сырья/час') +
      kv('Энергия', n0(s.h2) + ' водорода/такт' + (s.gen ? ' · генератор жжёт и тритий' : '') +
        (s.powered ? '' : ' · НЕ ХВАТАЕТ')) +
      (s.site ? kv('Строится ' + COL_BUILDING[s.site.kind].name, hrs(s.site.left)) : '') +
      (sel && !lowOrbit ? kv('Гекс ' + sel.q + ', ' + sel.r, 'занято ' + Colony.hexCells(col, sel) + ' из ' + HEX_CELLS + ' секций') : '') +
      ecoBlock();
    const rows = COL_BUILDINGS.filter(B => !!B.orbital === lowOrbit).map(B => {
      const err = Colony.canBuild(col, B.key, sel, lowOrbit, here ? ship : null, ctxRef.surf);
      const n = Colony.live(col).filter(b => b.kind === B.key).length;
      return '<button class="bl" data-open="' + B.key + '"><span>' + B.name + (n ? ' ×' + n : '') + ' · ' + B.cells + '/' + HEX_CELLS +
        '<i>' + (err || B.desc) + '</i></span><b>' + (err ? '—' : 'можно') + '</b></button>';
    }).join('');
    const auto = '<div class="note">Колония сама не строит — только по вашему приказу. Содержание и добыча идут сами; не хватает на содержание — ' +
      'сносится последнее построенное. Склад, цены и производство — «Склад → Автоуправление».</div>';
    // Улучшения стоящих зданий (пока — очистные: компоненты 3 уровня, −10 радиации за ступень).
    const ups = Colony.live(col).filter(b => COL_BUILDING[b.kind].upgrade || COL_BUILDING[b.kind].upgrades).map(b => {
      const U = Colony.upgradeSpec(COL_BUILDING[b.kind], b.lvl + 1), err = Colony.canUpgrade(col, b);
      const price = U ? Object.keys(U.comp || {}).map(m => n0(U.comp[m]) + ' × ' + Colony.compName(m, U.tier).toLowerCase())
        .concat(Object.keys(U.raw || {}).map(k => n0(U.raw[k]) + ' ' + resName(k).toLowerCase())).join(' + ') : '';
      const effect = b.kind === 'prod' ? 'компоненты ' + (b.lvl + 1) + ' уровня' : U && U.radiation ? 'ещё −' + U.radiation + ' радиации' : b.kind === 'dome' ? '+' + COL.DOME_CAP + ' мест, закроет ' + COL.DOME_SHIELD[b.lvl] * 100 + ' % плохих условий' : '';
      return '<button class="bl" data-upg="' + b.q + ',' + b.r + ',' + b.kind + '" ' + (err ? 'disabled' : '') + '><span>' +
        COL_BUILDING[b.kind].name + ' (' + b.q + ', ' + b.r + ') · уровень ' + b.lvl + '<i>' + (err && !price ? err : (err ? err.replace(/\.$/, '') + '. ' : '') + 'Улучшить: ' + price + (effect ? ' — ' + effect : '')) +
        '</i></span><b>' + (err ? '—' : 'улучшить') + '</b></button>';
    }).join('');
    // ПИТАНИЕ: здание можно отключить от энергии (решение пользователя 2026-12-06). Выключенное
    // не ест энергию, не просит рабочего и не работает, но остаётся целым и требует содержания.
    // b.shut — выключил игрок; b.off — энергии не хватило в этот такт (это разные вещи).
    const pw = Colony.live(col).filter(b => COL_BUILDING[b.kind].work).map(b => {
      const need = Colony.enOf(Object.assign({}, b, { shut: false }), col);
      const state = b.shut ? 'выключено' : b.off ? 'нет энергии' : 'работает';
      return '<button class="bl' + (b.shut ? '' : ' on') + '" data-shut="' + b.q + ',' + b.r + ',' + b.kind + '"><span>' +
        COL_BUILDING[b.kind].name + ' (' + b.q + ', ' + b.r + ')' + (b.lvl > 1 ? ' · уровень ' + b.lvl : '') +
        '<i>' + state + (need > 0 ? ' · ' + n0(need) + ' энергии за такт' : ' · энергии не требует') + '</i>' +
        '</span><b>' + (b.shut ? 'включить' : 'выключить') + '</b></button>';
    }).join('');
    const energy = '<div class="rg-h">Питание · в аккумуляторе ' + n0(col.energy || 0) +
      ' из ' + n0(Colony.enCap(col)) + '</div>';
    return '<h4>Колония</h4><div class="sub">Такт 10 минут · содержание раз в час</div>' + stats + auto +
      (pw ? '<div class="sect">' + energy + pw +
        '<div class="note">Отключённое здание не тратит энергию и освобождает рабочего, но ' +
        'содержание платит по-прежнему — это пауза, а не снос.</div></div>' : '') +
      (ups ? '<div class="sect"><div class="rg-h">Улучшения</div>' + ups + '</div>' : '') +
      landBox +
      '<div class="sect"><div class="rg-h">Постройки' + (sel ? ' · гекс ' + sel.q + ', ' + sel.r : ' · выберите гекс') +
      '</div>' + rows + '</div>';
  }

  // Модалка постройки — как в v2: название, цена, описание, «Построить» и «Закрыть».
  function renderModal(sel) {
    const B = COL_BUILDING[modal];
    const here = World.active().star === ctxRef.gstar.id && World.active().planet === ctxRef.planet.index && World.active().landed;
    const err = col ? Colony.canBuild(col, modal, sel, lowOrbit, here ? World.active() : null, ctxRef.surf) : 'колонии нет';
    const cost = [B.cost.s ? n0(B.cost.s) + ' структурного сырья' : '', B.cost.c ? n0(B.cost.c) + ' вычислительного сырья' : '',
      B.cost.b ? n0(B.cost.b) + ' биомассы' : '']
      .concat(Object.keys(B.comp || {}).map(m => n0(B.comp[m]) + ' × ' + Colony.compName(m, B.compTier || 1).toLowerCase()))
      .concat(B.cost.uniq ? [B.cost.uniq + ' планетарная единица'] : []).filter(Boolean).join(' · ');
    $('con-modal').innerHTML = '<div class="cm-t">' + B.name + '</div>' +
      '<div class="sub">1 уровень · ' +
      (B.up ? 'содержание ' + n0(B.up) + ' ед. (' + COL_GROUP_NAME[B.upkeep].toLowerCase() + ') в час' : 'содержания нет') +
      (B.h2 ? ' · энергия ' + B.h2 + ' водорода за такт' : '') +
      ' · ' + (B.work ? 'нужен рабочий' : 'рабочий не нужен') +
      ' · стройка ' + hrs(COL.BUILD_TICKS) + '</div>' +
      '<div class="cm-c">Цена: ' + cost + '</div><div class="cm-d">' + B.desc + '</div>' +
      (err ? '<div class="note bad">' + err + '</div>' : '<div class="note">Гекс ' + sel.q + ', ' + sel.r + '</div>') +
      '<div class="actions"><button data-act="dobuild" class="primary" ' + (err ? 'disabled' : '') + '>Построить</button>' +
      '<button data-act="closemodal">Закрыть</button></div>';
  }

  // РЕМОНТ КОРАБЛЯ (слово пользователя 2026-12-25: «кнопкой в меню космодрома и в меню самого корабля, там же, где взлёт»): активный
  // корабль, севший здесь; верфь — своя колония или колония NPC с космодромом. Смета и списание — Colony.repairQuote/repairDo.
  const compBag = bag => Object.keys(bag).map(k => esc(Colony.compName(k.slice(0, -1), +k.slice(-1)) || k) + ' ' + n0(bag[k])).join(', ') || '—';
  // откуда компоненты ремонта: из трюма, со склада колонии (Colony.repairQuote fromHold/fromCol)
  const repWhere = q => [Object.keys(q.fromHold || {}).length ? 'из трюма: ' + compBag(q.fromHold) : '', Object.keys(q.fromHeld || {}).length ? 'со своего склада у колонии: ' + compBag(q.fromHeld) : '', Object.keys(q.fromCol || {}).length ? 'со склада колонии: ' + compBag(q.fromCol) : ''].filter(Boolean).join(' · ') || compBag(q.cost);
  function repairQ() {
    const ship = World.active(); if (!ship || !(ship.landed && ship.star === ctxRef.gstar.id && ship.planet === ctxRef.planet.index)) return null;
    const F = !col ? foreign() : null;
    return { ship, at: col || (F && F.col.npc ? F.col : null) };
  }
  // ОКНО СПИСАНИЯ РЕМОНТА (слово пользователя 2026-12-30: «должно появиться окно списания, как при добыче ресурсов»): что ушло из трюма, со склада колонии, крипта
  function repairPop(r, ship, W) {
    if (typeof GainPop === 'undefined') { alert(r.ok ? 'Корабль отремонтирован' : 'Ремонт не вышел: ' + r.err); return; }
    if (!r.ok) { GainPop.show('Ремонт не вышел: ' + r.err, [], true); return; }
    const C = (ship && ship.cargo) || {}, rows = [];
    for (const k in r.fromHold || {}) rows.push({ name: Colony.compName(k.slice(0, -1), +k.slice(-1)) + ' (трюм)', was: (C[k] || 0) + r.fromHold[k], d: -r.fromHold[k] });
    for (const k in r.fromCol || (r.fromHold ? {} : r.cost)) rows.push({ name: Colony.compName(k.slice(0, -1), +k.slice(-1)) + ' (склад колонии)', was: null, d: -(r.fromCol || r.cost)[k] });
    if (r.price) rows.push({ name: 'Крипта', was: W.get() + r.price, d: -r.price });
    GainPop.show('Корабль отремонтирован · прочность +' + n0(r.dmg), rows);
  }
  function repairBtn() {
    const R = repairQ(); if (!R) return '';
    const q = Colony.repairQuote(R.ship, R.at); if (!(q.dmg > 0)) return '';
    const tip = q.ok ? repWhere(q) + (q.price ? ' · плата ' + n0(q.price) + ' крипты' : ' · своя верфь — работа даром') : 'Нельзя: ' + q.err;
    return '<button data-act="repair" ' + (q.ok ? '' : 'disabled') + ' title="' + esc(tip) + '">Ремонт · ' + Math.round(100 * (1 - q.dmg / q.total)) + ' %</button>';
  }
  function repairBlock() {
    const R = repairQ(); if (!R) return '';
    const q = Colony.repairQuote(R.ship, R.at);
    if (!(q.dmg > 0)) return kv('Ремонт ' + esc(R.ship.name || R.ship.design), 'повреждений нет');
    return '<div class="sub">Ремонт ' + esc(R.ship.name || R.ship.design) + ': прочность ' + n0(q.total - q.dmg) + ' из ' + n0(q.total) +
      ' · ' + (q.ok ? repWhere(q) + (q.price ? ' · плата ' + n0(q.price) + ' крипты (свои — 10 % стоимости за работу, колонии — стоимость + 20 %)' : '') : esc(q.err)) + '</div>' +
      '<div class="acts"><button data-act="repair" class="primary" ' + (q.ok ? '' : 'disabled') + '>Отремонтировать</button>' + (q.canOrder ? '<button data-act="repairorder">Заказать недостающее к ремонту</button>' : '') + '</div>';
  }
  // ---------- раздел «Верфь» ----------
  // ВЕРФЬ ЧУЖОЙ КОЛОНИИ И СТАНЦИИ (жалоба пользователя 2026-12-30: «открываю верфь чужой колонии, а там пишется „колонии нет“ — не смогу заказать корабль,
  // продать или купить»; «на станциях ещё и корабли продаются уже собранные от банка»): готовое по вашему заказу — забрать (Colony.yardTake); космодром
  // колонии — заказ сборки из её компонентов + 20 % за работу (Colony.shipOrderQuote/shipOrder); станция торговца — корабль у банка по цене станции
  // (Npc.bankShipQuote/bankShipBuy). Деньги — ваш кошелёк (World.purse).
  let yardMsg = '';
  // ПОСМОТРЕТЬ КОРАБЛЬ (js/design-view.js): схема палуб и модулей, характеристики — попапом
  const dvBtn = (attr, v) => ' <button class="dv-open" ' + attr + '="' + esc(v) + '" title="схема палуб, модули и характеристики">схема</button>';
  function yardForeign(F) {
    const C = F.col, me = Colony.me(), cash = World.crypto || 0, D = loadDesigns(), A = World.active(), here = !!A && A.landed && A.star === ctxRef.gstar.id && A.planet === ctxRef.planet.index;
    let h = '<h4>Верфь — <span style="color:' + F.color + '">' + esc(F.who) + '</span></h4>' + (yardMsg ? '<div class="note">' + esc(yardMsg) + '</div>' : '');
    const ready = (C.shipsReady || []).filter(x => x.owner === me);
    if (ready.length) h += '<div class="sect"><div class="rg-h">Готово по вашему заказу</div>' + kv(ready.map(x => esc(x.name)).join(', '), '') +
      '<div class="actions"><button class="primary" data-act="ytake">Забрать во флот</button></div></div>';
    const mineOrder = C.yard && C.yard.owner === me ? kv('Собирается для вас: ' + esc(C.yard.name), hrs(C.yard.left)) : '';
    if (Colony.live(C).some(b => b.kind === 'port') && !C.station) {
      h += '<div class="sect"><div class="rg-h">Заказать на космодроме колонии · из её компонентов, +20 % за работу</div>' + mineOrder +
        (C.yard && C.yard.owner !== me ? '<div class="note">Космодром занят: ' + esc(C.yard.name) + '</div>' : '') +
        D.map(d => { const q0 = Colony.shipOrderQuote(C, d.name), q = q0.ok && Colony.dipK ? Object.assign({}, q0, { price: Math.ceil(q0.price * Colony.dipK(C)) }) : q0;   // наценка порога (Dip)
          return '<div class="trade-row' + (q.ok ? '' : ' zero') + '"><span>' + esc(d.name) + dvBtn('data-dview', d.name) + ' <i style="opacity:.7">' + (q.ok ? hrs(q.ticks) : esc(q.err)) + '</i></span>' +
            '<b>' + (q.ok ? n0(q.price) : '—') + '</b><button data-yorder="' + esc(d.name) + '" ' + (q.ok && cash >= q.price ? '' : 'disabled') + '>Заказать</button></div>'; }).join('') + '</div>';
    }
    // КОСМОДРОМ ПИРАТСКОЙ СТАНЦИИ (Npc.Free.yardQuote, Npc.baseYardOrder): части — с общей биржи, работа 40 %, для всех; список — как у банка станции
    if (C.pirate) {
      const port = Colony.live(C).find(b => b.kind === 'port'), libNames = new Set(SHIP_LIBRARY.map(x => x.name));
      const line = d => { const q = Npc.Free.yardQuote(tbl, d.name, C), no = q.err || q.miss || C.yard;
        return '<div class="trade-row' + (no ? ' zero' : '') + '"><span>' + esc(d.name) + dvBtn('data-dview', d.name) + ' <i style="opacity:.7">' + (q.err ? esc(q.err) : q.miss ? 'на бирже нет: ' + esc(Object.keys(q.miss).map(k => resName(k) + ' ' + Math.ceil(q.miss[k])).join(', ')) : hrs(q.ticks)) + '</i></span><b>' + (q.err ? '—' : n0(q.price)) + '</b><button data-yorder="' + esc(d.name) + '" ' + (!no && here && cash >= q.price ? '' : 'disabled') + '>Заказать</button></div>'; };
      const grp = (id, title, list) => { const open = clsOpen[id] === true; return '<details data-cls="' + esc(id) + '"' + (open ? ' open' : '') + '><summary>' + esc(title) + ' · ' + list.length + '</summary>' + (open ? list.map(line).join('') : '') + '</details>'; };
      h += '<div class="sect"><div class="rg-h">Заказать на космодроме станции · части с общей биржи, работа ' + Math.round(Npc.Free.BASE_YARD_K * 100) + ' %</div>' + mineOrder +
        (port && port.off ? '<div class="note bad">Космодром разбит — станция чинится.</div>' : '') + (C.yard && C.yard.owner !== me ? '<div class="note">Космодром занят: ' + esc(C.yard.name) + '</div>' : '') +
        (here ? '' : '<div class="note">Чтобы заказать, пристыкуйте сюда активный корабль.</div>') +
        grp('py:own', 'Ваши сборки', D.filter(d => !libNames.has(d.name) && designPlaced(d).some(m => m.key === 'engine')));
      for (const [k, title] of SHIP_KINDS) { const L = SHIP_LIBRARY.filter(d => d.kind === k && !/^(Опыт|Тип) /.test(d.name) && designPlaced(d).some(m => m.key === 'engine')); if (L.length) h += grp('py:' + k, title, L); }
      return h + '</div>';
    }
    // КОРАБЛИ У БАНКА СТАНЦИИ (слова пользователя 2026-12-30: «продавать у банка только оснащённые сборки (транспортные, добывающие, военные,
    // колониальные)»; «самым первым пунктом — заказать свою сборку, чтоб игрок мог собрать как ему нужно»): сначала ВАШИ сборки из конструктора
    // (не формы и не заводские сборки библиотеки), потом заводские сборки по назначению (SHIP_LIBRARY: есть тип и двигатель, без стендов боя) свёртками по типам. Пустые формы
    // библиотеки банк не продаёт. Цена — по бирже станции (Npc.bankShipQuote) и считается только у раскрытой свёртки: сборок больше сотни.
    if (C.station && typeof Npc !== 'undefined' && Npc.bankShipQuote) {
      const libNames = new Set(SHIP_LIBRARY.map(x => x.name));
      const bankRow = d => { const q0 = Npc.bankShipQuote(tbl, d.name, C), q = !q0.err && Colony.dipK ? Object.assign({}, q0, { price: Math.ceil(q0.price * Colony.dipK(C)) }) : q0;   // наценка порога (Dip)
        return '<div class="trade-row' + (q.err || q.miss ? ' zero' : '') + '"><span>' + esc(d.name) + dvBtn('data-dview', d.name) +
          (d.task ? ' <i style="opacity:.7">' + esc(d.task) + '</i>' : '') +
          (q.miss ? ' <i style="opacity:.7">на бирже нет: ' + esc(Object.keys(q.miss).map(k => resName(k) + ' ' + Math.ceil(q.miss[k])).join(', ')) + '</i>' : '') +
          (q.err ? ' <i style="opacity:.7">' + esc(q.err) + '</i>' : '') + '</span>' +
          '<b>' + (q.err ? '—' : n0(q.price)) + '</b><button data-ybuy="' + esc(d.name) + '" ' + (!q.err && !q.miss && cash >= q.price ? '' : 'disabled') + '>Купить</button></div>'; };
      const group = (id, title, list) => { const open = clsOpen[id] === true;
        return '<details data-cls="' + esc(id) + '"' + (open ? ' open' : '') + '><summary>' + esc(title) + ' · ' + list.length + '</summary>' + (open ? list.map(bankRow).join('') : '') + '</details>'; };
      const own = D.filter(d => !libNames.has(d.name) && designPlaced(d).some(m => m.key === 'engine'));
      h += '<div class="sect"><div class="rg-h">Корабли у банка станции · собраны, с баком, пищей и экипажем</div>' +
        '<div class="sub">Своя сборка — соберите корабль в конструкторе, как вам нужно, и банк соберёт его здесь.</div>' +
        (own.length ? group('bank:own', 'Ваши сборки', own) : '<div class="note">Своих сборок с двигателем пока нет.</div>');
      for (const [k, title] of SHIP_KINDS) {
        const L = SHIP_LIBRARY.filter(d => d.kind === k && !/^(Опыт|Тип) /.test(d.name) && designPlaced(d).some(m => m.key === 'engine'));   // стенды боя («Опыт», «Тип») — не ассортимент
        if (L.length) h += group('bank:' + k, title, L);
      }
      h += '</div>';
    }
    // КОРАБЛИ ЛОТАМИ (Npc.shipLots — все станции): купить чужой, снять свой; выставить свой, стоящий у этой станции (комиссия 10 % вперёд, 7 суток)
    if (C.station && typeof Npc !== 'undefined' && Npc.shipLots) {
      const T = World.traderList().find(t => t.station && t.station.star === C.star && t.station.planet === C.planet), gs = World.galaxy().stars, now = Date.now();
      const who = o => o === me ? 'вы' : /^trader:/.test(o) ? 'торговец #' + (+o.split(':')[1] - Npc.TRADER_ID) : /^npc:/.test(o) ? 'колония ' + World.npcTitle(o) : (World.playerName && World.playerName(o)) || o;
      const left = L => { const ms = L.t + Npc.SHIP_LOT.DAYS * 86400000 - now, d = Math.floor(ms / 86400000); return d >= 1 ? d + ' сут ' + Math.floor(ms % 86400000 / 3600000) + ' ч' : Math.max(0, Math.floor(ms / 3600000)) + ' ч'; };
      const lots = Npc.shipLots().slice().sort((a, b) => a.price - b.price);
      h += '<div class="sect"><div class="rg-h">Корабли на продаже · все станции · с экипажем и баком</div>' + (lots.length ? lots.map(L =>
        '<div class="trade-row"><span>' + esc(L.ship.design) + dvBtn('data-dvlot', L.id) + ' <i style="opacity:.7">' + esc(who(L.owner)) + ' · у ' + esc((gs[L.star] || {}).name || '') + ' · ещё ' + left(L) + '</i></span><b>' + n0(L.price) + '</b>' +
        (L.owner === me ? '<button data-lback="' + L.id + '">Снять</button>' : '<button data-lbuy="' + L.id + '" ' + (cash >= L.price ? '' : 'disabled') + '>Купить</button>') + '</div>').join('')
        : '<div class="note">Лотов пока нет.</div>') + '</div>';
      const mine = World.fleet().filter(s => !s.dead && s.star === C.star && s.planet === C.planet && s.landed), last = World.fleet().filter(s => !s.dead).length <= 1;
      if (T && mine.length) h += '<div class="sect"><div class="rg-h">Выставить свой корабль · комиссия ' + Math.round(Npc.SHIP_LOT.FEE * 100) + ' % вперёд, лот — ' + Npc.SHIP_LOT.DAYS + ' суток</div>' +
        mine.map(s => { const P = Npc.shipQuote ? Npc.shipQuote(tbl, s) : null, def = P ? P.price : 0;
          return '<div class="trade-row"><span>' + esc(s.name || (s.design + ' #' + s.id)) + dvBtn('data-dvship', s.id) + ' <i style="opacity:.7">цена банка ' + n0(def) + '</i></span>' +
            '<input type="number" min="1" step="1" style="width:100px" value="' + def + '" data-q="ylot:' + s.id + '"><button data-ylist="' + s.id + ':' + T.id + '" ' + (last ? 'disabled title="последний корабль продать нельзя"' : '') + '>Выставить</button></div>'; }).join('') +
        '<div class="note">С кораблём уходят экипаж и бак; груз — в трюмы ваших кораблей здесь, остаток — на ваш склад у станции; колонистов и роботов высадите заранее. Не продан за ' + Npc.SHIP_LOT.DAYS + ' суток — вернётся вам (комиссия не возвращается).' + (last ? ' Последний корабль продать нельзя.' : '') + '</div></div>';
    }
    if (!/sect/.test(h)) h += '<div class="note">Здесь нет ни космодрома колонии, ни станции с банком — корабли не заказать и не купить.</div>';
    return h + '<div class="note">Готовый корабль встаёт в ваш флот здесь же. Баланс: ' + n0(cash) + ' крипты.</div>';
  }
  // КНОПКА «КОНСТРУКТОР» — отдельно, наверху раздела верфи; открывает конструктор в окне #inside поверх экрана (shipyard.html?embed=1)
  const yardBtn = '<div class="acts"><button data-act="yardopen" title="Конструктор кораблей — поверх экрана">Конструктор</button></div>';
  function yardView() {
    return yardView0().replace('</h4>', '</h4>' + yardBtn);
  }
  function yardView0() {
    if (!col) { const F = foreign(); return F ? yardForeign(F) : '<h4>Верфь</h4><div class="note">Колонии нет.</div>'; }
    if (!Colony.has(col, 'port')) return '<h4>Верфь</h4><div class="note">Нужен космодром — постройте его в разделе «Строительство».</div>';
    const busy = col.yard ? kv('Собирается ' + col.yard.name, hrs(col.yard.left)) : '';
    const rows = loadDesigns().map(d => {
      const cost = Ship.cost(tbl, d), tot = Ship.costTotal(cost);
      const have = k => (col.comp || {})[k] || 0;
      const ok = !col.yard && Object.keys(cost).every(k => have(k) >= cost[k]);
      const txt = Object.keys(cost).map(k => resName(k) + ' ' + n0(cost[k]) + ' (есть ' + n0(have(k)) + ')').join(' · ');
      return '<button class="bl" data-ship="' + d.name + '" ' + (ok ? '' : 'disabled') + '><span>' + d.name +
        '<i>' + txt + '</i></span><b>' + n0(tot) + ' комп. · ' + hrs(shipBuildTicks(d)) + '</b></button>';
    }).join('');
    return '<h4>Верфь</h4>' + repairBlock() + '<div class="sub">Корабль собирается ИЗ КОМПОНЕНТОВ со склада — их делает ' +
      'производство. Всё оборудование 1 уровня, базовые настройки.</div>' + busy + rows;
  }

  // ---------- раздел «Флот» ----------
  function fleetView(active) {
    const rows = World.fleet().map(s => {
      const st = World.galaxy().stars[s.star];
      const where = s.route ? 'авторейс: ' + Routes.status(s, Date.now())
        : s.landed && s.planet != null ? 'у планеты' : s.planet != null ? 'на орбите' : 'в системе';
      return '<button class="bl" data-pick="' + s.id + '" ' + (s.id === active.id ? 'disabled' : '') +
        '><span>' + shipName(s) + '<i>' + (st ? st.name : '?') + ' · ' + where + '</i></span><b>' +
        (s.id === active.id ? 'активный' : 'выбрать') + '</b></button>';
    }).join('');
    return '<h4>Флот</h4><div class="sub">Пока один корабль в пути, другим можно отдавать приказы</div>' + rows;
  }

  function logBlock() {
    if (!col || !col.log || !col.log.length) return '';
    return '<div class="sect"><div class="rg-h">Журнал колонии</div>' +
      col.log.slice(0, 6).map(e => '<div class="note">' + e.text + '</div>').join('') + '</div>';
  }

  // ---------- действия ----------
  function bind() {
    ExchangeUI.bind(() => ({ tbl, ship: World.active() }));
    if (typeof DipUI !== 'undefined') DipUI.onRedraw(() => render());
    // право на гекс фракции (Dip.landBuy)
    document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-land]'); if (!b || typeof Dip === 'undefined') return; e.stopPropagation();
      const [q, r] = b.dataset.land.split(',').map(Number), res = Dip.landBuy(ctxRef.gstar.id, ctxRef.planet.index, q, r, ctxRef.surf, World.purse());
      if (typeof GainPop !== 'undefined') GainPop.show(res.err ? 'Право не куплено: ' + res.err : 'Право на гекс до ' + new Date(res.until).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }), res.err ? [] : [{ name: 'Крипта', was: (World.crypto || 0) + res.price, d: -res.price }], !!res.err);
      World.save(); render(); }, true);
    AutoTaskUI.bind(() => ({ star: ctxRef.gstar.id, planet: ctxRef.planet.index }), () => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); render(); });
    // поле автоуправления: держать / минимум / цены — командой ядра (Colony.setMgmt)
    document.addEventListener('change', e => { const i = e.target.closest && e.target.closest('#sect-body [data-mg]'); if (!i) return;
      if (!col) return; const [k, f] = i.dataset.mg.split('|'); Colony.setMgmt(col, k, f, i.value); World.save(); i.blur(); render(); });
    document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-dview],[data-dvlot],[data-dvship]'); if (!b || typeof DesignView === 'undefined') return;
      e.stopPropagation();
      if (b.dataset.dview) { const d = findDesign(b.dataset.dview); if (d) DesignView.show(d, d.name); return; }
      const sh = b.dataset.dvlot ? ((Npc.shipLots().find(L => String(L.id) === b.dataset.dvlot) || {}).ship) : World.fleet().find(x => String(x.id) === b.dataset.dvship);
      if (sh) DesignView.show(shipDesign(sh), sh.name || sh.design); }, true);
    document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('#sect-body [data-mgreset]'); if (!b || !col) return;
      Colony.setMgmt(col, b.dataset.mgreset, 'reset'); World.save(); render(); });
    document.addEventListener('click', e => {
      // Вкладки живут в НИЖНЕЙ ЛЕНТЕ (#vtabs), а не в панели: после переноса их перестало
      // ловить, и разделы не переключались.
      // Панели по углам, окно гекса и окно раздела слушаются здесь же.
      const b = e.target.closest('#vtabs [data-view],[data-go],[data-shipto],[data-shipview],[data-bfind],[data-raze],' +
        '#sect-body [data-task],#sect-body [data-job],#sect-body [data-ex],#sect-body [data-tsell],#sect-body [data-tbuy],#sect-body [data-act],#sect-body [data-open],#sect-body [data-ship],#sect-body [data-pick],' +
        '#sect-body [data-order],#sect-body [data-yorder],#sect-body [data-ybuy],#sect-body [data-ylist],#sect-body [data-lbuy],#sect-body [data-lback],#sect-body [data-take],#sect-body [data-put],#sect-body [data-rgo],' +
        '#sect-body [data-rtarget],#sect-body [data-upg],#sect-body [data-shut],' +
        '#hex-body [data-open],#hex-body [data-shut],#hex-body [data-build],#hex-body [data-cancel],#hex-body [data-act],' +
        '#p-rb [data-wh],#p-lt [data-act="repair"],' +   // «Ремонт» в панели планеты (жалоба пользователя 2026-12-30: «нажимая на ремонт, ничего не происходит»)

        '#colony [data-act],#colony [data-open],' +
        '#colony [data-ship],#colony [data-pick],#colony [data-order],#colony [data-take],' +
        '#colony [data-put],#colony [data-rgo],#colony [data-rtarget],#colony [data-upg],#colony [data-shut],#con-modal [data-act]');
      if (!b || b.disabled) return;
      const ship = World.active(), sel = ctxRef.selected();
      if (b.dataset.ex) { const m = ExchangeUI.click(b, tbl, ship); if (m) tradeMsg = m; World.save(); render(); return; }   // общая биржа станций
      if (b.dataset.task) { taskMsg = TasksUI.click(b, tbl, ship, ctxRef.surf); World.save(); render(); return; }   // сдать или взять задание банка
      // верфь чужой колонии и станции (yardForeign): заказ, покупка у банка
      // лоты кораблей (yardForeign): выставить свой, купить чужой, снять свой
      if (b.dataset.ylist || b.dataset.lbuy || b.dataset.lback) {
        const purse = World.purse(), now = Date.now(); let r;
        if (b.dataset.ylist) { const [sid, tid] = b.dataset.ylist.split(':').map(Number), s = World.fleet().find(x => x.id === sid), inp = document.querySelector('#sect-body [data-q="ylot:' + sid + '"]');
          r = s ? Npc.shipLotList(Colony.me(), s, tid, inp ? inp.value : 0, now, purse) : { err: 'корабля нет' };
          yardMsg = r.err ? 'Не вышло: ' + r.err : 'Выставлено: ' + s.design + ' за ' + n0(r.price) + ', комиссия ' + n0(r.fee) + ' заплачена'; }
        else if (b.dataset.lbuy) { r = Npc.shipLotBuy(Colony.me(), purse, b.dataset.lbuy, now); yardMsg = r.err ? 'Не вышло: ' + r.err : 'Куплен ' + r.name + ' за ' + n0(r.price) + ' — в вашем флоте у станции лота'; }
        else { r = Npc.shipLotBack(Colony.me(), b.dataset.lback, now); yardMsg = r.err ? 'Не вышло: ' + r.err : 'Лот снят — корабль снова в вашем флоте (комиссия не возвращается)'; }
        World.save(); render(); return;
      }
      if (b.dataset.yorder || b.dataset.ybuy) {
        const F = foreign(); if (!F) return; const purse = World.purse(), name = b.dataset.yorder || b.dataset.ybuy;
        const r = b.dataset.yorder && F.col.pirate ? Npc.baseYardOrder(tbl, name, F.col, Colony.me(), purse) : b.dataset.yorder ? Colony.shipOrder(F.col, name, Colony.me(), 'order', v => { if (purse.get() < v) return false; purse.set(purse.get() - v); return true; })
          : Npc.bankShipBuy(tbl, name, F.col, purse, Date.now());
        yardMsg = r.err ? 'Не вышло: ' + r.err : (b.dataset.yorder ? 'Заказано: ' + name + ' за ' + n0(r.price) + ' — соберут за ' + hrs(r.ticks) : 'Куплен ' + name + ' за ' + n0(r.price) + ' — в вашем флоте здесь');
        World.save(); render(); return;
      }
      if (b.dataset.job) {                      // заказ производству чужой колонии (jobView): сырьё — склад внаём, потом трюм
        const F = foreign(); if (!F) return;
        const [m, t, via] = b.dataset.job.split(':'), inp = document.querySelector('#sect-body [data-q="job:' + via + m + t + '"]'), n = Math.max(0, Math.floor(+(inp && inp.value) || 0));
        const here = ship.star === ctxRef.gstar.id && ship.planet === ctxRef.planet.index && ship.landed, cash = World.crypto || 0;
        const r = Colony.jobPlace(F.col, ctxRef.surf, here ? ship : null, m, +t, n, Colony.me(), null, via);
        jobMsg = r.err ? 'Не вышло: ' + r.err : 'Заказано ' + n0(r.qty) + ' шт. · за работу ' + n0(Math.round(r.fee)) + ' крипты';
        if (typeof GainPop !== 'undefined') { if (r.err) GainPop.show(jobMsg, [], true);
          else GainPop.show('Заказ производству', Object.keys(r.raw).map(k => ({ name: resName(k), was: null, d: -r.raw[k] })).concat([{ name: 'Крипта', was: cash, d: -r.fee }])); }
        World.save(); render(); return;
      }
      if (b.dataset.tsell || b.dataset.tbuy) {  // сделка с чужой колонией (Colony.trade — та же, что на экране корабля)
        const F = foreign(); if (!F) return;
        const key = b.dataset.tsell || b.dataset.tbuy, side = b.dataset.tsell ? 'sell' : 'buy';
        const inp = document.querySelector('#sect-body [data-q="trade:' + key + '"]'), q = Math.max(0, Math.floor(+(inp && inp.value) || 0));
        const was = { goods: key === 'pax' ? ship.pax || 0 : (ship.cargo || {})[key] || 0, cash: World.crypto || 0 };   // для всплывающих цифр
        const r = key === 'pax'   // колонисты: колония продаёт безработных (sellPax), покупает на свободные места (buyPax)
          ? (side === 'buy' ? Colony.sellPax(F.col, ctxRef.surf, ship, q) : Colony.buyPax(F.col, ctxRef.surf, ship, q))
          : Colony.trade(F.col, ctxRef.surf, ship, key, q, side, Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship)));
        delete tradeQ[key];
        const what = key === 'pax' ? ' колонистов ' : ' ';
        tradeMsg = r.err ? 'Сделка не прошла: ' + r.err : (side === 'sell' ? 'Продано' : 'Куплено') + what + n0(r.qty) + ' · ' + n0(Math.round(r.sum)) + ' крипты';
        GainPop.trade(r, side, key === 'pax' ? 'Колонисты' : resName(key), was);
        World.save(); render(); return;
      }
      if (b.dataset.go) {                       // переходы из панели планеты
        if (b.dataset.go === 'system') location.href = World.systemUrl(ctxRef.gstar.id);
        if (b.dataset.go === 'ruindata') {   // «Получить данные» мёртвой станции: ближайшая станция и врата — сообщением и метками на карте галактики
          const r = World.poiData(ctxRef.gstar.id), at = x => x ? x.s.name + ' — ' + x.kpc.toFixed(2).replace('.', ',') + ' кпк, сектор ' + x.s.sectorKey + ', x ' + x.s.x.toFixed(2).replace('.', ',') + ' · y ' + x.s.y.toFixed(2).replace('.', ',') + ' кпк' : 'нет';
          alert('Данные маяка станции:\nближайшая станция: ' + at(r && r.ruin) + '\nближайшие врата: ' + at(r && r.gate) + '\nОбе цели отмечены на карте галактики — метку снимает кнопка в карточке цели.');
        }
        else if (b.dataset.go === 'galaxy') location.href = World.galaxyUrl();
        else if (b.dataset.go === 'takeoff') location.href = World.systemUrl(ctxRef.gstar.id) + '&takeoff=1';
        return;
      }
      if (b.dataset.shipview) { location.href = 'ship.html?ship=' + b.dataset.shipview + '&view=1&at=' + ctxRef.gstar.id + ':' + ctxRef.planet.index; return; }   // чужой — только смотреть
      if (b.dataset.bfind) {                    // здание в списке — к его гексу, ещё раз — к следующему (bldFind)
        const C = shownCol(), k = b.dataset.bfind, L = C ? bldFind(C, k) : []; if (!L.length) return;
        bJump = bJump.kind === k ? { kind: k, idx: (bJump.idx + 1) % L.length } : { kind: k, idx: 0 };
        const p = L[bJump.idx]; if (window.PlanetGlobe) PlanetGlobe.focus(p.q, p.r); else render();
        return;
      }
      if (b.dataset.shipto) {                   // щелчок по кораблю — его МЕНЮ (ship.html, План §0д)
        World.setActive(+b.dataset.shipto);
        location.href = 'ship.html?ship=' + b.dataset.shipto; return;
      }
      if (b.dataset.raze && col) {              // снос здания из окна гекса
        const [q, r, kind] = b.dataset.raze.split(',');
        const bl = Colony.live(col).find(x => x.kind === kind && x.q === +q && x.r === +r);
        const err = bl ? Colony.demolish(col, bl) : 'здание не найдено';
        if (err) alert(err);
        World.save(); render(); return;
      }
      if (b.dataset.view) { sectOpen = !(sectOpen && view === b.dataset.view); view = b.dataset.view; }
      // СТРОЙКА НАЧИНАЕТСЯ ПО ЩЕЛЧКУ, БЕЗ ВТОРОГО ОКНА (решение пользователя 2026-12-10):
      // «проще просто сразу начать строить здание по нажатию». Окно гекса остаётся открытым —
      // в нём тут же появляется кружок прогресса.
      else if (b.dataset.wh) whTab = b.dataset.wh;          // подвкладка склада
      else if (b.dataset.build) startBuild(b.dataset.build, ship);
      else if (b.dataset.cancel) cancelBuild(b.dataset.cancel);
      else if (b.dataset.open) modal = b.dataset.open;
      else if (b.dataset.act) act(b.dataset.act, ship, b.closest('#hex-body') && hexOpen ? hexOpen : sel);   // кнопки окна гекса — для этого гекса
      else if (b.dataset.ship) buildShip(b.dataset.ship);
      else if (b.dataset.pick) pickShip(+b.dataset.pick);
      else if (b.dataset.order) setOrder(b.dataset.order);
      else if (b.dataset.take) { Ship.load(tbl, ship, col, b.dataset.take, Infinity); World.save(); }
      else if (b.dataset.put) putOne(ship, b.dataset.put);
      else if (b.dataset.rtarget) { rTarget = b.dataset.rtarget; rScan = null; }
      else if (b.dataset.shut && col) {
        const [q, r, kind] = b.dataset.shut.split(',');
        const bl = Colony.live(col).find(x => x.kind === kind && x.q === +q && x.r === +r);
        if (bl) Colony.setShut(col, bl, !bl.shut);
        World.save();
      }
      else if (b.dataset.upg && col) {
        const [q, r, kind] = b.dataset.upg.split(',');
        const bl = Colony.live(col).find(x => x.kind === kind && x.q === +q && x.r === +r);
        const err = bl ? Colony.upgrade(col, bl) : 'здания нет';
        if (err) alert(err); World.save();
      }
      else if (b.dataset.rgo) routeGo(ship, rScan && rScan.rows.filter(x => !x.err)[+b.dataset.rgo]);
      tick();
    });
  }

  // Заказ производства: 'uniq' или 'comp:<тип>:<уровень>'.
  function setOrder(v) {
    if (!col) return;
    if (v === 'uniq') Colony.setOrder(col, { kind: 'uniq' });
    else { const parts = v.split(':'); Colony.setOrder(col, { kind: 'comp', mat: parts[1], tier: +parts[2] }); }
    World.save();
  }
  // Выгрузить на склад одну позицию трюма: подсовываем Ship.unload корабль с одной строкой,
  // чтобы правило «что не влезло — остаётся в трюме» было общим и не раздваивалось.
  function putOne(ship, key) {
    if (!col) return;
    Ship.putOne(ship, col, key);
    World.save();
  }

  // Начать стройку на открытом гексе. Проверки и списание — Colony.build, тот же код, что у
  // автостройки; здесь только показ ошибки, если место не подошло.
  // Можно ли заложить колонию стройкой: корабль сел здесь, планета ничья, не палуба и не сектор поля
  function bareOk(h) {
    const ship = World.active();
    const land = typeof Dip !== 'undefined' && !!h && !!Dip.landAt(ctxRef.gstar.id, ctxRef.planet.index, h.q, h.r);   // чужая планета — по праву на гекс
    return !!h && !h.deck && !ctxRef.planet.sector && (land || !foreign()) && !ship.route
      && ship.star === ctxRef.gstar.id && ship.planet === ctxRef.planet.index && (ship.landed || lowOrbit)
      && (land || !Colony.foreign(Colony.shipOwner(ship), ctxRef.gstar.id, ctxRef.planet.index));
  }
  function startBuild(key, ship) {
    const h = hexOpen || ctxRef.selected(); if (!h) return;
    const here = ship.star === ctxRef.gstar.id && ship.planet === ctxRef.planet.index && (ship.landed || lowOrbit);
    if (!col) {                                  // ничья планета: проверить на пробной колонии, потом заложить настоящую
      if (!bareOk(h)) return;
      const tmp = Colony.blank(Date.now(), ctxRef.gstar.id, ctxRef.planet.index);
      const e0 = Colony.canBuild(tmp, key, h, lowOrbit, ship, ctxRef.surf); if (e0) { alert(e0); return; }
      col = Ship.foundBare(ship, ctxRef.gstar, ctxRef.planet); if (!col) return;
    }
    const err = Colony.build(col, key, h, lowOrbit, here ? ship : null, ctxRef.surf);
    if (err) alert(err);
  }
  // Отменить стройку: площадку убираем, потраченное возвращаем на склад — игрок мог нажать случайно
  // (слова пользователя), и наказывать за промах нечем.
  function cancelBuild(key) {
    const h = hexOpen || ctxRef.selected(); if (!col || !h) return;
    const r = Colony.cancelSite(col, key, h.q, h.r);
    if (r) alert(r);
  }
  function act(a, ship, sel) {
    if (a === 'shipmenu') { location.href = 'ship.html?ship=' + ship.id; return; }
    if (a === 'harvest' && sel) {
      const r = Ship.harvest(tbl, ship, sel, ctxRef.gstar.id, ctxRef.planet.index, Date.now());
      if (r.err) alert(r.err); else if (r.guard) alert(r.guard);   // стычка с гарнизоном палубы мёртвой станции
    }
    if (a === 'ruinloot') { const r = Ship.ruinLoot(tbl, ship, ctxRef.gstar.id, ctxRef.planet.index, ctxRef.surf);
      if (r.err) alert(r.err); else alert('Со склада станции: ' + (Object.keys(r.got).length ? Object.entries(r.got).map(([k, n]) => ((RAW_ALL.find(x => x.key === k) || {}).name || k) + ' ' + n).join(', ') : 'сырья не взято') + (r.relic ? '\nТрофей: ' + r.relic.name : '')); }
    if (a === 'park' && sel) Ship.park(ship, sel.q, sel.r);
    if (a === 'unpark') Ship.park(ship, null);
    if (a === 'unload' && col) Ship.unload(ship, col);
    if (a === 'recharge' && col) Ship.recharge(tbl, ship, col);
    if (a === 'holdfood' && !Ship.rechargeFromHold(tbl, ship) && !Ship.atPort(ship)) alert('Жизнеобеспечение из трюма пополняется только при посадке');
    if (a === 'refuel') { const r = Ship.refuel(ship, col); if (!(r.got > 0)) alert('Нечем заправить: нет ' + FUEL[Ship.tankOf(ship).key].name.toLowerCase() + ' ни в трюме, ни на складе'); }
    if (a === 'tpfill') { const r = Ship.tpFill(tbl, ship, col, Date.now()); if (!(r.units > 0)) alert('Нечем зарядить телепорт: нет батарей ни в трюме, ни на складе'); }
    if (a === 'found') found(ship);
    if (a === 'land' && col) { const r = Colony.landPax(col, ship); if (r.err) alert(r.err); }
    if (a === 'ytake') { const F = foreign(); const n = F ? Colony.yardTake(F.col) : 0; yardMsg = n ? 'Забрано во флот: ' + n : 'Забирать нечего'; }
    if (a === 'botwant' && col) { const inp = document.querySelector('#sect-body [data-q="botwant"]'); Colony.setBotWant(col, inp ? inp.value : 0); }
    if (a === 'dobuild' && modal) {
      const here = ship.star === ctxRef.gstar.id && ship.planet === ctxRef.planet.index && ship.landed;
      const err = Colony.build(col, modal, sel, lowOrbit, here ? ship : null, ctxRef.surf);
      if (err) alert(err); else modal = null;
    }
    if (a === 'closemodal') modal = null;
    if (a === 'yardopen') { $('inside-f').src = 'shipyard.html?embed=1'; $('inside').hidden = false; }
    if (a === 'repairorder') {
      const R = repairQ(), r = R ? Colony.repairOrder(R.ship, R.at, World.purse(), ctxRef.surf) : { err: 'корабль не здесь' };
      if (typeof GainPop !== 'undefined') GainPop.show(r.ok ? 'Заказ к ремонту: ' + r.placed.map(x => Colony.compName(x.key.slice(0, -1), +x.key.slice(-1)) + ' ' + x.qty).join(', ') + (r.err ? ' · не всё: ' + r.err : '') : 'Заказ не вышел: ' + r.err, [], !r.ok);
      World.save();
    }
    if (a === 'repair') {
      const R = repairQ(), W = World.purse(), r = R ? Colony.repairDo(R.ship, R.at, W) : { err: 'корабль не здесь' };
      repairPop(r, R && R.ship, W);
      World.save();
    }
    if (a === 'auto' && col) Colony.setAuto(col, !col.auto);
    if (a === 'routeauto') routeGo(ship, null);
    if (a === 'routestop') Routes.stop(ship, Date.now());
    World.save();
  }

  // Высадка колонистов. Сам расчёт — в colony.js (Ship.found): им же поднимается стартовая колония
  // на экранах, где панели колонии нет. Второй реализации не заводить (docs/Уроки.md §3).
  function found(ship, isStart) {
    col = Ship.found(tbl, ship, ctxRef.gstar, ctxRef.planet, ctxRef.surf, isStart);
  }

  function routeGo(ship, pick) {
    if (!col) return;
    const env = {
      galaxy: () => World.galaxy(),
      surface: (st, pl) => {
        if (st === ctxRef.gstar.id && pl === ctxRef.planet.index) return ctxRef.surf;
        const g = World.galaxy().stars[st], p = g && sysBody(generateSystem(g), pl);
        return p ? generateSurface(p, g) : null;
      },
      colony: (st, pl) => World.colony(st, pl),
      placed: s => { if (World.activeId() === s.id) World.setActive(s.id); },
    };
    const err = Routes.start(tbl, ship, col, rTarget, pick || null, Date.now(), env);
    if (err) alert(err);
    rScan = null;
    World.save();
  }

  function buildShip(name) {
    const d = loadDesigns().find(x => x.name === name); if (!d || !col) return;
    const err = Colony.yardStart(col, d, tbl); if (err) return alert(err);
    World.save();
  }

  function pickShip(id) {
    const s = World.setActive(id); if (!s) return;
    if (s.star !== ctxRef.gstar.id || !(s.landed && s.planet === ctxRef.planet.index)) location.href = Notify.shipUrl(s);
  }

  // Что нарисовать на карте: постройки колонии, стройка, гекс добычи и стоянка корабля.
  // ЧУЖОЕ ХОЗЯЙСТВО НА ТЕЛЕ (слово пользователя 2026-12-18: «убедись, что здания видимы»): колония NPC, её вахта или станция
  // торговца — только показ (метки и карточка гекса); стройка и панель колонии работают лишь со своей колонией (col).
  function foreign() {
    if (!ctxRef || typeof Npc === 'undefined' || !Npc.ownedAt) return null;
    const st = ctxRef.gstar.id, pl = ctxRef.planet.index;
    const o = Npc.ownedAt(st).find(x => x.planet === pl);
    const gs = World.galaxy().stars;
    if (o) return { col: o.col, color: o.color, who: (o.sub ? 'вахта колонии ' : 'колония ') + ((gs[o.home.star] || {}).name || '') };
    { const oc = (World.raw().ocol || {})[st + ':' + pl]; if (oc) return { col: oc, color: '#7fb6ff', who: 'колония игрока ' + (World.playerName(oc.owner) || '') }; }   // сетевая игра
    for (const t of (typeof World.traderList === 'function' ? World.traderList() : []))
      if (t.station && t.station.star === st && t.station.planet === pl)
        return { col: Npc.stationPurse ? Npc.stationPurse(t) : t.station, color: Npc.traderColor(t), who: 'станция торговца #' + (t.id - Npc.TRADER_ID) };   // кошелёк станции — торговца
    for (const p of (typeof World.pirateList === 'function' ? World.pirateList() : []))
      if (p.star === st && p.planet === pl && !(p.ship && p.ship.dead)) return { col: Npc.Free.baseCol(p), color: '#c9ced8', who: 'пиратская станция автоботов', pirate: p };
    return null;
  }
  // Полная подпись постройки на глобусе: имя, уровень, хозяин.
  const bldLabel = (b, who) => (COL_BUILDING[b.kind] ? COL_BUILDING[b.kind].name : b.kind) + ((b.lvl || 1) > 1 ? ' · ур. ' + b.lvl : '') +
    (b.off ? ' · стоит' : '') + (who ? ' — ' + who : '');
  let statusAt = 0, statusCol = null, statusMap = new Map();
  function marks() {
    const out = [];
    if (!ctxRef) return out; // карта рисуется раньше, чем догрузится таблица компонентов
    const F = !col ? foreign() : null;
    if (F && F.pirate) for (const m of Npc.Free.baseMarks(F.pirate)) out.push(Object.assign({ kind: 'b', span: 1, color: F.color }, m));   // палубы модулей станции: орудия, ангары, щиты
    if (F) {
      for (const b of Colony.live(F.col)) out.push({ q: b.q, r: b.r, kind: 'b', model: b.kind, span: deckSpan(COL_BUILDING[b.kind]), label: bldLabel(b, F.who), color: F.color });
      for (const st of Colony.sites(F.col)) out.push({ q: st.q, r: st.r, kind: 'site', span: deckSpan(COL_BUILDING[st.kind]), ring: Colony.siteDone(st), text: '', color: F.color });
    }
    if (col) {
      // ЗНАЧОК НАД ЗДАНИЕМ, КОГДА ЧЕГО-ТО НЕ ХВАТАЕТ (Colony.bldStatus — та же мерка, что в карточке гекса); пересчёт не чаще раза в секунду — шар рисуется каждый кадр
      const now = Date.now(); if (!statusAt || now - statusAt > 1000 || statusCol !== col) { statusAt = now; statusCol = col; statusMap = Colony.bldStatus(col, ctxRef.surf); }
      for (const b of Colony.live(col)) { const S = statusMap.get(b);
        out.push({ q: b.q, r: b.r, kind: 'b', model: b.kind, span: deckSpan(COL_BUILDING[b.kind]), label: bldLabel(b, 'ваша колония') + (S ? ' · ' + S.icon + ' ' + S.text : ''), color: PLAYER_COLOR, badge: S ? { icon: S.icon, warn: !!S.warn } : null }); }
      // КРУЖОК ПРОГРЕССА НА ГЕКСЕ, ГДЕ ИДЁТ СТРОЙКА (решение пользователя 2026-12-10: «когда на гексе
      // идёт стройка, этого не видно — сделай там кружок прогресса»). Строек на гексе может быть
      // несколько; показываем самую готовую — она встанет первой. Раньше рисовалось многоточие и
      // только у ПЕРВОЙ стройки колонии (col.site), а не у той, что на этом гексе.
      const byHex = new Map();
      for (const st of Colony.sites(col)) {
        const k = st.q + ',' + st.r, p = Colony.siteDone(st);
        if (!byHex.has(k) || byHex.get(k).p < p) byHex.set(k, { q: st.q, r: st.r, p, span: deckSpan(COL_BUILDING[st.kind]) });
      }
      for (const s of byHex.values()) out.push({ q: s.q, r: s.r, kind: 'site', span: s.span, ring: s.p, text: '' });
    }
    const ship = World.active(), now = Date.now();
    // КОРАБЛИ НА ГЕКСЕ ДОБЫЧИ — моделька корабля цвета хозяина, подпись при наведении (свои и чужие, shipsHere)
    const busy = new Set();
    if (!ctxRef.surf.station) for (const E of shipsHere(now)) if (E.hex) {
      busy.add(E.hex.q + ',' + E.hex.r);
      out.push({ q: E.hex.q, r: E.hex.r, kind: 'ship', model: 'ship', color: E.color, sid: E.ship.id,   // sid — сцену съёма активного рисует planet.js
        label: shipName(E.ship) + ' — ' + (E.own ? 'ваш' : E.owner) + ' · ' + shipPlan(E.v).replace(/\n/g, ' · ') });   // чем занят и что дальше
    }
    // Снятые в этом такте гексы — любым кораблём — затемнены на глобусе (planet.js → Globe opts.dim), значок не нужен.
    // На палубах станции затемнения нет — там значок остаётся.
    if (ctxRef.surf.station) for (const h of Ship.hexesTaken(ctxRef.gstar.id, ctxRef.planet.index, now)) if (!busy.has(h.q + ',' + h.r)) out.push({ q: h.q, r: h.r, text: '⛏', kind: 'ship' });
    if (ship.star === ctxRef.gstar.id && ship.planet === ctxRef.planet.index) {
      if (ship.mine) out.push({ q: ship.mine.q, r: ship.mine.r, text: '⏻', kind: 'site' });
    }
    return out;
  }

  // БЫСТРАЯ ДОБЫЧА НАД ПЛАНЕТОЙ (слово пользователя 2026-12-23): корабль здесь — сколько съёмов осталось из скольких в этом такте; чужая
  // планета — «добыча недоступна». Числа — Ship.quickLeft, своих расчётов нет.
  function quickBar(ship) {
    const el = document.getElementById('quick'); if (!el) return;
    const here = ship.star === ctxRef.gstar.id && ship.planet === ctxRef.planet.index && (ship.landed || lowOrbit);
    const Q = here && !ctxRef.surf.station ? Ship.quickLeft(ship, Date.now(), ctxRef.gstar.id, ctxRef.planet.index) : null;   // счёт — на эту планету
    el.hidden = !Q; if (!Q) return;
    const fo = Colony.foreign(Colony.shipOwner(ship), ctxRef.gstar.id, ctxRef.planet.index);
    const off = fo || !Q.of;
    el.className = off ? 'off' : Q.left ? '' : 'wait';
    el.innerHTML = fo ? 'Чужая колония — добыча недоступна' : !Q.of ? 'Нет шахтёра — добыча недоступна'
      : 'Быстрая добыча: осталось <b>' + Q.left + '</b> из ' + Q.of + (Q.left < Q.of ? '<i>полностью через ' + Math.floor(Q.sec / 60) + ':' + String(Q.sec % 60).padStart(2, '0') + '</i>' : '');
  }
  // ВСПЛЫВАЮЩИЕ ЦИФРЫ ДОБЫЧИ: было в трюме + добыто. Источник — счёт съёмов корабля (ship.hvStat): ловит и кнопку, и добычу «до полного трюма».
  let gainSeen = null;
  function gainPop(ship) {
    const H = ship.hvStat || { n: 0, got: {} }, was = gainSeen;
    gainSeen = { id: ship.id, n: H.n, got: Object.assign({}, H.got) };
    const el = document.getElementById('gain');
    if (!el || !was || was.id !== ship.id || H.n <= was.n) return;
    if (ship.star !== ctxRef.gstar.id || ship.planet !== ctxRef.planet.index) return;   // авторейс снял на другом теле
    const rows = RESOURCES.map(r => ({ r, d: (H.got[r.key] || 0) - (was.got[r.key] || 0) })).filter(x => x.d >= 0.5);
    GainPop.show(rows.length ? 'В трюме + добыто' : 'Улов пуст', rows.map(x => ({ name: x.r.name, was: ((ship.cargo || {})[x.r.key] || 0) - x.d, d: x.d })));
  }

  // Окно гекса открывает экран планеты (щелчок по карте или шару).
  function openHex(h) { hexOpen = h || null; render(); }
  // Крестики и щелчок по затемнению закрывают окна.
  document.addEventListener('click', e => {
    if (e.target.id === 'hex-x' || e.target.id === 'hex-wrap') { hexOpen = null; render(); }
    if (e.target.id === 'sect-x' || e.target.id === 'sect-wrap') { sectOpen = false; render(); }
    if (e.target.id === 'inside') OURO_INSIDE_CLOSE();   // щелчок по затемнению вокруг конструктора
    if (e.target.id === 'sect-note') {
      const sys = (World.galaxy().stars[ctxRef.gstar.id] || {}).name || '';
      if (view === 'task') {   // СНИМОК ЗАДАНИЙ (слово пользователя 2027-01-02: «снимок в разделе задания тоже сделай»): строки раздела как есть, текстом
        const lines = [...$('sect-body').querySelectorAll('.task-row')].map(x => ({ head: (x.querySelector('b') || {}).textContent || '', sub: (x.querySelector('span') || {}).textContent || '' })).filter(x => x.head);
        const r = lines.length ? World.notePrices({ star: ctxRef.gstar.id, planet: ctxRef.planet.index, name: 'Задания · ' + ctxRef.planet.name, lines }) : { err: 'заданий здесь нет — записывать нечего' };
        taskMsg = r.ok ? 'записано в журнал (' + lines.length + ', система ' + sys + ') — хранится сутки' : r.err;
      } else { const r = tradeSnap ? World.notePrices(tradeSnap) : { err: 'нечего записать' }; tradeMsg = r.ok ? 'Цены записаны в журнал заданий (' + (tradeSnap.name || '') + ', система ' + sys + ') — хранятся сутки' : r.err; }
      World.save(); render();
    }
  });
  return { init, render, openHex, tick, marks, colony: () => col, shown: () => col || (foreign() || {}).col || null, table: () => tbl, lowOrbit: () => lowOrbit };
})();
