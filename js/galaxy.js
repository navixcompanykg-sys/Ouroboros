// Экран «Галактика»: спираль из неподвижных звёзд, сетка 5 зон × 12 секторов,
// выбор звезды/сектора, прыжок корабля к звезде (пока мгновенный).
(() => {
  const cvs = document.getElementById('view');
  const mainCtx = cvs.getContext('2d');
  let ctx = mainCtx; // на время отрисовки слоя указывает на его контекст
  const $ = id => document.getElementById(id);

  const gal = World.galaxy();
  const K = GALAXY.kpc;                 // мировых единиц на кпк
  const RW = GALAXY_RADIUS_KPC * K;     // радиус галактики в мировых единицах
  let selected = null, selSector = null, hovered = null, showGrid = true, t = 0;

  // ---------- Межзвёздный перелёт (межзвёздное пространство) ----------
  // Корабль покинул свою систему (system.js leaveSystem) — дальше перелёт идёт здесь, на карте:
  // разгон до скорости света → скачок (корабль проносится по линии маршрута) → торможение → у края
  // системы назначения — переход в неё (system.js jumpIn). Состояние — World.travel (переживает
  // перезагрузку). Скорость и путь — в мировых ед. (как в системе), на карту — через UNITS_PER_KPC.
  // Масштаб настоящий: разгон до c — ~50 тыс. а. е., это доли процента пути до соседней звезды, поэтому
  // до скачка корабль на карте почти не сдвигается — видно по панели скорости и линии маршрута.
  let travel = World.travel(), travelSave = 0, fuelBurn = 0, foodSec = 0, warpReady = false, warpWait = 0;
  // С ГРУЗОМ (flightStats, colony.js): гружёный корабль разгоняется до c и тормозит дольше.
  let myShip = flightStats(shipDesign(World.active()), World.active());
  addEventListener('ouro:hull', () => { myShip = flightStats(shipDesign(World.active()), World.active()); });
  // ПЕРЕЛЁТ НА КАРТЕ — РАВНОМЕРНО ЗА PLAYER_WARP_S (слово пользователя 2027-01-01: «рисуй его перемещение… каким бы ни было расстояние, перелёт будет
  // занимать 10 секунд»): метка корабля идёт по прямой от звезды к звезде по доле отсчёта перехода (T.left); полёт, пища и топливо — прежние (stepTravel)
  const travelPos = () => { const f = gal.stars[travel.from], to = gal.stars[travel.to];
    if (to && travel.left != null) { const k = Math.max(0, Math.min(1, 1 - travel.left / PLAYER_WARP_S)); return { x: f.x + (to.x - f.x) * k, y: f.y + (to.y - f.y) * k }; }
    const k = travel.along / UNITS_PER_KPC; return { x: f.x + travel.dx * k, y: f.y + travel.dy * k }; };
  // перелёты других игроков сетевой игры (Online.views.trips, сервер): точка с именем и пунктир пути, тоже за PLAYER_WARP_S
  function drawTrips() {
    const V = typeof Online !== 'undefined' && Online.views && Online.views.trips; if (!V || !V.length) return;
    ctx.save(); ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineJoin = 'round';
    for (const q of V) { const A = gal.stars[q.from], B = gal.stars[q.to]; if (!A || !B) continue;
      const k = Math.max(0, Math.min(1, (Date.now() - q.t0) / (PLAYER_WARP_S * 1000))), pa = starPos(A), pb = starPos(B);
      const p = cam.toScreen((A.x + (B.x - A.x) * k) * K, (A.y + (B.y - A.y) * k) * K);
      ctx.strokeStyle = 'rgba(120,255,200,0.35)'; ctx.setLineDash([3, 4]); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#78ffc8'; ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(4,7,16,0.85)'; ctx.strokeText(q.name, p.x, p.y - 9); ctx.fillStyle = '#c8ffe8'; ctx.fillText(q.name, p.x, p.y - 9); }
    ctx.restore();
  }
  // Хватит ли жизнеобеспечения активного корабля на скачок в kpc (Ship.jumpCheck) — для карточки звезды.
  const jumpFoodCheck = (kpc, e) => typeof Ship !== 'undefined' && World.active() && kpc > 0
    ? Ship.jumpCheck(typeof partsTable === 'function' ? partsTable() : null, World.active(), e.noJump ? 0 : kpc, e.accel + e.cruise + e.brake) : null;
  const tpCheck = kpc => typeof Ship !== 'undefined' && World.active() && kpc > 0
    ? Ship.teleportCheck(typeof partsTable === 'function' ? partsTable() : null, World.active(), kpc, Date.now()) : null;
  function stepTravel(dt) {
    // МЕЖЗВЁЗДНЫЙ РЕЖИМ ТЯГИ (ships.js deep*): a — ускорение корабля В СИСТЕМЕ, усиление берут deep-функции.
    // Торможение заканчивается не у звезды, а у ГРАНИЦЫ системы назначения на скорости входа edgeSpeed:
    // дальше корабль гасит её системной тягой (system.js jumpIn).
    // КИНЕМАТИКА — ЯДРО ИГРЫ (js/flight.js Flight.travelStep, План «Ядро игры», шаг 6); здесь — пища за скачок, топливо, прибытие
    const T = travel, a = myShip.accel * (T.p || 1);
    const st = Flight.travelStep(T, a, dt), burn = st.burn;
    if (st.jumped) {
      // ПИЩА ЗА СКАЧОК (ТЗ §7.0): экипаж тратит жизнеобеспечение, как за пройденный путь со скоростью света игры.
      const sh = World.active(), tb = typeof partsTable === 'function' ? partsTable() : null;
      if (sh && typeof Ship !== 'undefined') { const r = Ship.jumpEat(tb, sh, st.jumped / UNITS_PER_KPC); World.save();
        if (r.short > 0 && typeof Notify !== 'undefined') Notify.shipAlert(sh, 'jumpdead', 'Экипаж погиб в скачке: жизнеобеспечения не хватило', 'bad'); }
    }
    if (st.arrived) return arriveTravel();
    // Топливо — по тяге (доля бака); сохраняем не каждый кадр. Расход за секунду тот же, что в системе.
    if (burn && isFinite(myShip.dv) && myShip.dv > 0) fuelBurn += myShip.accel * (T.p || 1) * (T.fuelK ?? 1) * (T.phase === 'accel' ? 1 : AP_BRAKE) * dt / myShip.dv; // по времени тяги
    // За кадр проходят десятки секунд пути: бак проверяем через каждые 2 %, иначе расход сверх остатка пропал бы мимо подпитки.
    if (travelSave > 0.5 || fuelBurn > 0.02) {
      travelSave = 0; payTravel();
      // Бак опустел — подпитка батареями из трюма (Ship.topUp), межзвёздно — сначала дорогие.
      if (World.fuel() <= 0.05) {
        const r = Ship.topUp(World.active(), 'deep');
        if (r) { World.save(); if (r === 'switched') myShip = flightStats(shipDesign(World.active()), World.active()); }
      }
      World.setTravel(T);
    }
  }
  // Списать накопленное: топливо за тягу и пищу за сокращённое время.
  function payTravel() {
    if (fuelBurn) { World.setFuel(World.fuel() - fuelBurn); fuelBurn = 0; }
    if (foodSec > 0) { Ship.flightEat(typeof partsTable === 'function' ? partsTable() : null, World.active(), foodSec); foodSec = 0; }
  }
  // Сколько настоящего времени осталось до системы назначения.
  function realLeft(T, a) {
    if (T.phase === 'brake') return brakeLeft(T, a);
    const v = T.phase === 'cruise' ? T.v : (T.jumpU || WARP_JUMP_U) * SHIP_LIGHT, ve = Math.min(v, edgeSpeed(a));
    const tb = Math.max(0, deepTimeTo(AP_BRAKE * a, v) - deepTimeTo(AP_BRAKE * a, ve));
    if (T.phase === 'cruise') return cruiseLeft(T, a) + tb;
    const ta = Math.max(0, deepTimeTo(a, v) - deepTimeTo(a, T.v)), path = Math.max(0, deepStop(v, a, 1) - deepStop(T.v, a, 1));
    const cr = (T.jumpU || WARP_JUMP_U) < WARP_JUMP_U ? cruiseLeft(Object.assign({}, T, { v, along: T.along + path }), a) : 0;
    return ta + cr + tb;
  }
  // ПЕРЕХОД ЗА PLAYER_WARP_S СЕКУНД (слово пользователя 2026-12-23): тот же полёт тем же шагом stepTravel, только прокручен быстрее;
  // топливо и пища — за настоящее время. T.left — остаток отсчёта, хранится с перелётом (перезагрузка его не сбрасывает).
  function stepWarp(dt) {
    const T = travel; if (T.left == null) T.left = PLAYER_WARP_S;
    // Ждём таблицу модулей: до неё тяга и расход — запасным расчётом, а разгон укладывается в первые кадры и списался бы не по тем числам.
    if (!warpReady) {
      if (!(typeof partsTable === 'function' && partsTable()) && (warpWait += dt) < 5) return;
      warpReady = true; myShip = flightStats(shipDesign(World.active()), World.active());
    }
    if (T.jumpAnim != null && (T.jumpAnim += dt) > 1.2) T.jumpAnim = null;
    travelSave += dt;
    if (!(myShip.accel > 0)) return;
    const a = () => myShip.accel * (T.p || 1);
    let go = T.left > dt ? realLeft(T, a()) * dt / T.left : Infinity; T.left = Math.max(0, T.left - dt);
    foodSec -= dt;   // это время экипаж проживает и по часам (heartbeat)
    for (let i = 0; i < 400000 && go > 0 && travel; i++) {
      const h = Math.min(go, T.phase === 'cruise' ? Math.max(0.05, cruiseLeft(T, a())) : 0.05);
      foodSec += h; go -= h; stepTravel(h);
    }
  }
  // Сколько до начала торможения (по инерции) и до границы системы (торможение + по инерции).
  function cruiseLeft(T, a) {
    const ve = edgeSpeed(a), at = T.D - SYSTEM_RADIUS - Math.max(0, deepStop(T.v, a, AP_BRAKE) - deepStop(Math.min(T.v, ve), a, AP_BRAKE));
    return Math.max(0, (at - T.along) / T.v);
  }
  function brakeLeft(T, a) {
    const ve = edgeSpeed(a);
    const tb = Math.max(0, deepTimeTo(AP_BRAKE * a, T.v) - deepTimeTo(AP_BRAKE * a, ve));
    const rest = Math.max(0, T.D - SYSTEM_RADIUS - T.along - Math.max(0, deepStop(T.v, a, AP_BRAKE) - deepStop(Math.min(T.v, ve), a, AP_BRAKE)));
    return tb + rest / Math.max(1, Math.min(T.v, ve));
  }
  function arriveTravel() {
    const T = travel;
    payTravel();
    World.setArrival({ dx: T.dx, dy: T.dy, dest: T.dest, v: T.v, dist: Math.max(1, T.D - T.along), from: T.from });
    World.setCurrent(T.to);
    World.setTravel(null);
    travel = null;
    screenFade(1, 400);
    setTimeout(() => { location.href = World.systemUrl(T.to) + '&jumpin=1'; }, 450);
  }
  // «Экономно» без скачка идёт сутками — длинные сроки пишем часами и сутками.
  const fmtLong = s => s < 2 * 86400 ? Math.floor(s / 3600) + ' ч ' + Math.round(s % 3600 / 60) + ' мин' : (s / 86400).toFixed(1).replace('.', ',') + ' сут';
  function travelText() {
    const T = travel, ly = (T.D - T.along) / AU / AU_PER_LY;
    const left = ly > 1 ? Math.round(ly).toLocaleString('ru-RU') + ' св. лет' : Math.round((T.D - T.along) / AU).toLocaleString('ru-RU') + ' а. е.';
    const mode = (T.jumpU || WARP_JUMP_U) < WARP_JUMP_U ? 'экономно' : 'быстро';
    const what = T.phase === 'accel' ? 'разгон' : T.phase === 'cruise' ? 'по инерции' : 'торможение';
    return `Перелёт к ${T.name} (${mode}): ${what} · переход через ${Math.ceil(T.left ?? PLAYER_WARP_S)} с · до цели ${left}`;
  }
  // Панель скорости и топлива — всегда видна (как в системе).
  function renderGauges() {
    const v = travel ? travel.v : 0, pc = v / SHIP_LIGHT * 100;
    document.getElementById('g-speed').innerHTML = `<span>Скорость</span><b>${Math.round(v * KMS_PER_UNIT).toLocaleString('ru-RU')} км/с</b>` +
      `<i>${!v ? 'у звезды' : pc >= 0.1 ? pc.toFixed(pc < 10 ? 1 : 0).replace('.', ',') + '% c' : '&lt;0,1% c'}</i>`;
    // Крупный отсчёт под панелью (пользователь): до скачка — при разгоне, до системы — при торможении.
    const gj = document.getElementById('g-jump');
    gj.hidden = !travel;
    if (travel) {
      gj.firstElementChild.textContent = 'Переход через';
      gj.lastElementChild.textContent = '0:' + String(Math.ceil(travel.left ?? PLAYER_WARP_S)).padStart(2, '0');
    }
    const f = World.fuel() - fuelBurn;
    document.getElementById('g-fuel').innerHTML = `<span>Топливо</span><b>${isFinite(myShip.dv) ? (f * 100).toFixed(f < 0.1 ? 2 : 1).replace('.', ',') + '%' : 'реактор'}</b>`;
  }

  const cam = createViewport(cvs, {
    onTap: handleTap,
    onHover: (x, y) => { hovered = starAt(x, y); hoverXY = { x, y }; },
    minZoom: () => fitZoom(), // дальше «всё в экран» не отдаляем
    maxZoom: () => fitZoom() * 60,
    panLimit: () => RW, // центр обзора — внутри галактики
    onResize: () => {},
  });
  const fitZoom = () => (Math.min(cam.W, cam.H) * 0.48) / (RW * 1.04);
  function fit() { cam.zoom = fitZoom(); cam.x = 0; cam.y = 0; cam.zoomGoal = 0; }

  // ---------- Свечение галактики: рисуется один раз во внеэкранный canvas ----------
  const glow = document.createElement('canvas');
  const GS = 2000;                       // разрешение текстуры свечения
  const gExt = RW * HALO_R * 1.02;       // мировой полуразмер, который покрывает текстура

  // Звёзды за краем круга — декорация без имён и выбора, из ТОГО ЖЕ распределения, что и
  // настоящие (sampleGalaxyPoint с внешним краем): берём выборку того же размера, что дала бы
  // GALAXY.stars звёзд внутри, и оставляем только внешние — плотность на границе непрерывна.
  // Свой rng — на мир (звёзды, планеты) это не влияет.
  const haloStars = (() => {
    const rng = mulberry32(hashSeed(gal.seed) ^ 0xa10), R = GALAXY_RADIUS_KPC, out = [];
    const kinds = ['white', 'yellow', 'red', 'red', 'blue'];
    for (let inside = 0; inside < GALAXY.stars;) {
      const p = sampleGalaxyPoint(rng, false);
      if (p.r < GALAXY.chaosR) continue; // внутри шара хаоса — только свечение
      if (p.r < R) { inside++; continue; }
      const k = kinds[Math.floor(rng() * kinds.length)];
      // Тот же размер, что у настоящей звезды того же цвета; яркость гаснет плавно с удалением.
      out.push({ x: p.x, y: p.y, k, col: STAR_TYPES.find(t => t.key === k).color, a: 0.9 * Math.exp(-(p.r - R) / (R * 0.5)) });
    }
    return out;
  })();
  (function paintGlow() {
    glow.width = glow.height = GS;
    const g = glow.getContext('2d');
    const k = GS / 2 / gExt, rng = mulberry32(hashSeed(gal.seed) ^ 0x51ed);
    const px = (xk, yk) => [GS / 2 + xk * K * k, GS / 2 + yk * K * k];

    // Ядро — тёплый градиент.
    const core = g.createRadialGradient(GS / 2, GS / 2, 0, GS / 2, GS / 2, 3.6 * K * k);
    core.addColorStop(0, 'rgba(255,240,215,1)');
    core.addColorStop(0.15, 'rgba(255,200,140,0.75)');
    core.addColorStop(0.5, 'rgba(200,120,70,0.25)');
    core.addColorStop(1, 'rgba(120,60,40,0)');
    g.fillStyle = core; g.fillRect(0, 0, GS, GS);

    // Звёздная пыль рукавов и диска (аддитивно).
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 180000; i++) {
      const pt = sampleGalaxyPoint(rng, false);
      const [x, y] = px(pt.x, pt.y);
      const warm = Math.max(0, 1 - pt.r / 4.5);
      const pink = pt.inArm && pt.r > 3 && rng() < 0.02;
      g.fillStyle = pink ? 'rgba(255,120,190,0.3)'
        : `rgba(${110 + 145 * warm | 0},${150 + 50 * warm | 0},${255 - 135 * warm | 0},${pt.inArm ? 0.13 : 0.09})`;
      const s = rng() < 0.03 ? 3.5 : 2.4;
      g.fillRect(x, y, s, s);
    }

    // Пылевые прожилки по внутреннему краю рукавов.
    g.globalCompositeOperation = 'source-over';
    for (let i = 0; i < 26000; i++) {
      const r = 1.5 + rng() * (GALAXY_RADIUS_KPC * HALO_R - 2);
      if (rng() > galaxyTaper(r)) continue;
      const arm = Math.floor(rng() * GALAXY.arms);
      const w = GALAXY.armWidth + r * GALAXY.armWidthGrow;
      const th = armAngle(r, arm) - 0.7 * w / r + gauss(rng) * 0.2 * w / r; // по внутреннему краю рукава
      const [x, y] = px(Math.cos(th) * r, Math.sin(th) * r);
      g.fillStyle = 'rgba(40,18,10,0.10)';
      g.fillRect(x, y, 2, 2);
    }
  })();

  // ТУМАННОСТИ (gal.nebulae, galaxy-gen.js) — один раз во внеэкранный canvas того же охвата, что свечение: облако — сотни мягких клубов вокруг его
  // пятен (свой rng от облака), светящиеся — сложением света, пылевая — поверх, с тёмными прожилками; у остатка сверхновой — волокна дугами.
  const nebTex = document.createElement('canvas');
  (function paintNebulae() {
    nebTex.width = nebTex.height = GS;
    const g = nebTex.getContext('2d'), k = GS / 2 / gExt;
    const px = (xk, yk) => [GS / 2 + xk * K * k, GS / 2 + yk * K * k], pr = rk => rk * K * k;
    const puff = (x, y, r, col, a) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, hexA(col, a)); gr.addColorStop(0.5, hexA(col, a * 0.45)); gr.addColorStop(1, hexA(col, 0));
      g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); };
    for (const N of gal.nebulae || []) {
      const rng = mulberry32(N.seed), dust = N.kind === 'dust';
      g.globalCompositeOperation = dust ? 'source-over' : 'screen';   // screen, а не lighter: слои облака не выгорают в белое
      for (const b of N.blobs) {
        const [bx, by] = px(b.x, b.y), br = pr(b.r);
        for (let j = 0; j < 70; j++) {                       // тело облака
          const d = Math.abs(gauss(rng)) * br * 0.6, a = rng() * Math.PI * 2;
          puff(bx + Math.cos(a) * d, by + Math.sin(a) * d, br * (0.2 + rng() * 0.45), N.color, dust ? 0.07 : 0.06);
        }
        for (let j = 0; j < 14; j++) {                       // яркие сгустки
          const d = Math.abs(gauss(rng)) * br * 0.45, a = rng() * Math.PI * 2;
          puff(bx + Math.cos(a) * d, by + Math.sin(a) * d, br * (0.06 + rng() * 0.12), N.glow, dust ? 0.07 : 0.08);
        }
        if (dust) {                                          // тёмные прожилки пыли
          g.globalCompositeOperation = 'source-over';
          for (let j = 0; j < 18; j++) { const d = Math.abs(gauss(rng)) * br * 0.5, a = rng() * Math.PI * 2;
            puff(bx + Math.cos(a) * d, by + Math.sin(a) * d, br * (0.08 + rng() * 0.14), '#1a0f06', 0.12); }
        }
        if (N.kind === 'remnant') {                          // волокна — дуги оболочки
          g.lineCap = 'round';
          for (let j = 0; j < 9; j++) { const a0 = rng() * Math.PI * 2, rr = br * (0.4 + rng() * 0.5);
            g.strokeStyle = hexA(N.glow, 0.10); g.lineWidth = 1 + rng() * 2.5;
            g.beginPath(); g.arc(bx, by, rr, a0, a0 + 0.6 + rng() * 1.4); g.stroke(); }
        }
      }
    }
    g.globalCompositeOperation = 'source-over';
  })();

  // ---------- Отрисовка ----------
  const bgStars = (() => { const r = mulberry32(7); return Array.from({ length: 350 }, () => ({ x: r(), y: r(), s: r() * 1.2 + 0.2, a: r() * 0.5 + 0.15 })); })();
  const starPos = s => cam.toScreen(s.x * K, s.y * K);
  const zoomRel = () => cam.zoom / fitZoom();
  const DOT = { red: 0.9, yellow: 1.2, white: 1.2, blue: 1.7, neutron: 1, protostar: 1.4, blackhole: 1.6, nebula: 1.4 };
  // ТОЧКИ ИНТЕРЕСА (galaxy-gen.js POI_KINDS, План «Точки интереса»; слово пользователя 2027-01-01: «делай такие объекты точками, и игроку не видно, что
  // именно там»): на карте все виды — одинаковая тусклая серая точка без имени; что это, игрок узнаёт, побывав там (World.poiKnown('seen')). Мёртвая
  // станция — не видна вовсе, пока нет кода маяка (World.poiSeen). Размер и яркость — ДОПУЩЕНИЯ.
  const poiShown = () => true;
  function drawPoi(s, p, scale) {
    if (!World.poiSeen(s)) return;
    ctx.fillStyle = 'rgba(150,158,172,0.6)'; ctx.beginPath(); ctx.arc(p.x, p.y, 0.7 * scale, 0, Math.PI * 2); ctx.fill();
  }
  // МЕТКИ ЦЕЛЕЙ «ПОЛУЧИТЬ ДАННЫЕ» (World.poiMarks): кольцо и подпись при любом приближении, пока игрок их не снимет (карточка цели)
  function drawPoiMarks() {
    if (!World.poiMarks) return;
    ctx.save(); ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineJoin = 'round';
    for (const m of World.poiMarks()) { const s = gal.stars[m.id]; if (!s) continue; const p = starPos(s), col = m.kind === 'gate' ? '#5fe0ff' : '#9fffd0';
      ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p.x, p.y - 11); ctx.lineTo(p.x, p.y - 7); ctx.moveTo(p.x, p.y + 7); ctx.lineTo(p.x, p.y + 11); ctx.moveTo(p.x - 11, p.y); ctx.lineTo(p.x - 7, p.y); ctx.moveTo(p.x + 7, p.y); ctx.lineTo(p.x + 11, p.y); ctx.stroke();
      const t = (m.kind === 'gate' ? 'Врата · ' : 'Станция · ') + s.name; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(4,7,16,0.85)'; ctx.strokeText(t, p.x, p.y - 15); ctx.fillStyle = col; ctx.fillText(t, p.x, p.y - 15); }
    ctx.restore();
  }
  const MAP_COLOR = { nebula: '#d08cff' }; // у туманности на карте свой цвет, а не цвет звезды внутри

  // ЛИНИИ ПОРТАЛОВ (решение пользователя 2026-12-11: «звёзды, соединённые порталами, — линии, чтоб показывать,
  // что между ними можно пройти через портал; такие маршруты видны всем игрокам вселенной»). Пара — станции
  // с порталом у одного хозяина (у игрока все свои, у NPC — колония и её станции), расстояние не больше
  // меньшей дальности из двух (Colony.portalLink — то же правило для кораблей). Пересчёт раз в 5 с.
  const PORTAL_LY = (typeof Colony !== 'undefined' && Colony.PORTAL_LY) || [0, 4000, 12000, 20000];
  let portalLinks = [], portalSig = '', portalAt = -1;
  // СВЯЗИ ПОРТАЛОВ — ТЕМ ЖЕ Colony.portalLink, ПО КОТОРОМУ ЛЕТАЮТ КОРАБЛИ (2026-12-29): прежде своя копия правила по группам хозяев — станций торговцев она
  // не видела, союзных связей колоний и торговцев тоже. Узлы — Colony.hubs('portal') (мир станций — Colony.setWorld, его ставит npc.js).
  function portalScan() {
    const out = [], seen = new Set();
    // сетевая игра: связи считает сервер по всему миру (у страницы только видимые станции)
    if (typeof Online !== 'undefined' && Online.views) { const L = (Online.views.links || []).filter(([a, b]) => gal.stars[a] && gal.stars[b]); portalLinks = L.map(([a, b]) => ({ a: gal.stars[a], b: gal.stars[b] })); portalSig = L.map(x => x.join('-')).join(); return; }
    const H = typeof Colony !== 'undefined' && Colony.hubs ? Colony.hubs('portal') : [], stars = [...new Set(H.map(h => h.col.star))];
    for (let i = 0; i < stars.length; i++) for (let j = i + 1; j < stars.length; j++) {
      const a = stars[i], b = stars[j]; if (!Colony.portalLink(a, b, 0)) continue;
      const A = gal.stars[a], B = gal.stars[b]; if (!A || !B) continue;
      const key = Math.min(a, b) + '-' + Math.max(a, b); if (seen.has(key)) continue;
      seen.add(key); out.push({ a: A, b: B });
    }
    portalLinks = out; portalSig = [...seen].sort().join();
  }
  function drawPortalLinks() {
    if (!portalLinks.length) return;
    ctx.save();
    ctx.lineCap = 'round';
    for (const { a, b } of portalLinks) {
      const p = starPos(a), q = starPos(b);
      ctx.strokeStyle = 'rgba(170,120,255,0.18)'; ctx.lineWidth = 5;            // мягкое сияние
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(200,170,255,0.85)'; ctx.lineWidth = 1.2; ctx.setLineDash([6, 4]);
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      ctx.setLineDash([]);
      for (const e of [p, q]) {                                                   // кольцо портала у звезды
        ctx.strokeStyle = 'rgba(200,170,255,0.9)'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(e.x, e.y, 6, 0, Math.PI * 2); ctx.stroke();
      }
    }
    ctx.restore();
  }

  const layer = document.createElement('canvas');
  let layerKey = '';
  function renderLayer() {
    if (layer.width !== cvs.width || layer.height !== cvs.height) { layer.width = cvs.width; layer.height = cvs.height; }
    ctx = layer.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, layer.width, layer.height);
    ctx.setTransform(cam.DPR, 0, 0, cam.DPR, 0, 0);
    const c = cam.toScreen(0, 0), zr = zoomRel();
    const size = gExt * 2 * cam.zoom;
    ctx.globalAlpha = Math.max(0.35, Math.min(1, 1.6 / Math.sqrt(zr)));
    ctx.drawImage(glow, c.x - size / 2, c.y - size / 2, size, size);
    // яркость облаков — по приближению (слово пользователя 2026-12-30: «сильным при увеличении, а при виде всей галактики — не таким контрастным»):
    // вся галактика (zr = 1) — 0,25, ×8 и ближе — 0,8, между — плавно по логарифму масштаба
    // ЧИТАЕМОСТЬ ВБЛИЗИ (слово пользователя 2026-12-30: «нужно что-то делать с читабельностью в туманностях»): пик 0,6 при ×4, к ×12 (подписи звёзд — с ×9)
    // облако бледнеет до 0,3; точка текстуры крупнее 2 px — размытие по её размеру, иначе проступает клетка
    { const sm = u => (u = Math.max(0, Math.min(1, u)), u * u * (3 - 2 * u)), L = Math.log(Math.max(1, zr));
      ctx.globalAlpha = 0.25 + 0.35 * sm(L / Math.log(4)) - 0.3 * sm((L - Math.log(4)) / Math.log(3));
      const texel = size / GS; if (texel > 2) ctx.filter = 'blur(' + Math.min(40, texel * 0.8).toFixed(1) + 'px)'; }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(nebTex, c.x - size / 2, c.y - size / 2, size, size);   // туманности — над свечением, под звёздами
    ctx.filter = 'none'; ctx.globalAlpha = 1;

    // Звёзды за краем: декорация, без имён и без выбора.
    const hs = Math.min(4, Math.max(1, Math.sqrt(zr)));
    for (const s of haloStars) {
      const p = cam.toScreen(s.x * K, s.y * K);
      if (p.x < -5 || p.y < -5 || p.x > cam.W + 5 || p.y > cam.H + 5) continue;
      ctx.globalAlpha = s.a;
      if (hs > 1.6) { // ореол — как у настоящих звёзд при приближении
        ctx.fillStyle = hexA(s.col, 0.25);
        ctx.beginPath(); ctx.arc(p.x, p.y, DOT[s.k] * hs * 2.4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = s.col;
      ctx.beginPath(); ctx.arc(p.x, p.y, DOT[s.k] * hs, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (showGrid) drawScaleGrid();
    drawChaosCore();
    if (selSector && !selSector.chaos) drawSectorFill(selSector);
    if (showGrid) drawGrid(c);

    // Звёзды.
    const scale = Math.min(4, Math.max(1, Math.sqrt(zr)));
    const holes = [];
    for (const s of gal.stars) {
      const p = starPos(s);
      if (p.x < -10 || p.y < -10 || p.x > cam.W + 10 || p.y > cam.H + 10) continue;
      if (s.poi) { drawPoi(s, p, scale); continue; }
      const k = s.type.key, r = DOT[k] * scale;
      if (k === 'blackhole') {
        // Чёрная дыра — неброско: маленькая тёмная точка с тонким тусклым ободком,
        // чтобы у ядра (где их много) не перебивала остальные звёзды.
        holes.push({ id: s.id, x: p.x, y: p.y, bh: r * 0.7 }); // рисуются после всех звёзд — см. drawHoles
        continue;
      }
      const col = MAP_COLOR[k] || s.type.color;
      if (k === 'nebula') {
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 3);
        g.addColorStop(0, hexA(col, 0.4)); g.addColorStop(1, hexA(col, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, r * 3, 0, Math.PI * 2); ctx.fill();
      }
      if (scale > 1.6) {
        ctx.fillStyle = hexA(col, 0.25);
        ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
    }

    drawStreams(scale);
    drawHoles(holes);
    drawPoiMarks();
    drawPortalLinks();

    // Подписи при сильном приближении.
    if (zr > 9) {
      ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center';
      // тёмная обводка — подпись читается и на светлой туманности (жалоба пользователя 2026-12-30)
      ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(4,7,16,0.85)'; ctx.fillStyle = 'rgba(215,228,248,0.92)';
      for (const s of gal.stars) {
        const p = starPos(s);
        if (p.x < 0 || p.y < 0 || p.x > cam.W || p.y > cam.H || (s.poi && !World.poiKnown('seen', s.id))) continue;
        ctx.strokeText(s.name, p.x, p.y + 14); ctx.fillText(s.name, p.x, p.y + 14);
      }
    }

    ctx = mainCtx;
  }

  // ВСЕ КОРАБЛИ НА КАРТЕ ГАЛАКТИКИ — ТОЧКИ (слова пользователя 2026-12-13: «должны быть видны все корабли в виде точек, но
  // посмотреть, что это за корабли, если они вне зоны обсерватории, нельзя; если несколько кораблей в одной точке — точка
  // больше, а не множество точек»). Где корабль — Npc.shipsView; в перелёте — на линии между звёздами по доле пути, стоящий —
  // у своей звезды. Точки ближе CLUSTER_PX на экране сливаются в одну, радиус растёт с числом. Вне зоны обсерватории
  // (Colony.observeZones) корабль безлик: серая точка, без цвета владельца и без линии пути; при наведении — только число.
  // Свои корабли игрока опознаны всегда. Станции торговцев — жёлтый ромб у звезды (это не корабль).
  const CLUSTER_PX = 8;
  let npcGView = [], npcGAt = 0, shipDots = [], hoverXY = null, shipTip = null;   // shipTip — липкая подсказка точки корабля
  const KIND_RGB = { trader: '255,214,90', npc: '255,120,100', own: '111,255,176' }, UNKNOWN_RGB = '190,200,220';
  function drawNpcGalaxy() {
    if (typeof Npc === 'undefined' || !Npc.shipsView) return;
    const now = Date.now();
    if (now - npcGAt > 1000) {
      npcGAt = now;
      try {
        npcGView = Npc.shipsView(now);
        const Z = typeof Colony !== 'undefined' && Colony.observeZones ? Colony.observeZones() : [];
        for (const v of npcGView) {
          const a = v.at, st = gal.stars[a.fly ? a.from.star : a.star], st1 = a.fly ? gal.stars[a.to.star] : null;
          v.kx = st ? (st1 ? st.x + (st1.x - st.x) * a.k : st.x) : null; v.ky = st ? (st1 ? st.y + (st1.y - st.y) * a.k : st.y) : null;
          v.known = v.kind === 'own' || !!v.sos || (v.kx != null && Z.some(z => Math.hypot(z.x - v.kx, z.y - v.ky) <= z.kpc));   // SOS — сигнал открытый
        }
      } catch (_) { npcGView = []; }
    }
    const S = gal.stars;
    // ЗВЁЗДЫ КОЛОНИЙ NPC (слово пользователя 2026-12-18): кольцо цвета колонии и число жителей (дом и вахты вместе).
    if (Npc.colonyStars) {
      ctx.save(); ctx.font = 'bold 10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const c of Npc.colonyStars()) {
        if (!S[c.star]) continue;
        const p = starPos(S[c.star]);
        if (p.x < -40 || p.y < -40 || p.x > cam.W + 40 || p.y > cam.H + 40) continue;
        ctx.strokeStyle = c.color; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(p.x, p.y, 9, 0, Math.PI * 2); ctx.stroke();
        const txt = (c.sign ? c.sign.sym + ' ' : '') + Math.round(c.pop), w = ctx.measureText(txt).width + 8;   // знак фракции слева от жителей
        ctx.fillStyle = c.color; ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(p.x - w / 2, p.y - 25, w, 13, 6); else ctx.rect(p.x - w / 2, p.y - 25, w, 13);
        ctx.fill(); ctx.fillStyle = '#0b1020'; ctx.fillText(txt, p.x, p.y - 18.5);
      }
      ctx.restore();
    }
    // СВОИ КОЛОНИИ — кольцо и плашка «★ жители» цвета игрока (PLAYER_COLOR, viewport.js), поверх меток NPC
    if (typeof World.colonyList === 'function') {
      ctx.save(); ctx.font = 'bold 10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const byStar = new Map();
      for (const e of World.colonyList()) { const c = e.col || World.colony(e.star, e.planet) || {}; byStar.set(e.star, (byStar.get(e.star) || 0) + (c.pop || 0) + (c.robots || 0)); }
      for (const [star, pop] of byStar) {
        if (!S[star]) continue;
        const p = starPos(S[star]);
        if (p.x < -40 || p.y < -40 || p.x > cam.W + 40 || p.y > cam.H + 40) continue;
        ctx.strokeStyle = PLAYER_COLOR; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p.x, p.y, 10, 0, Math.PI * 2); ctx.stroke();
        const zs = World.faction && World.faction() != null ? ZODIAC[World.faction()] : null;
        const txt = '★ ' + (zs ? zs.sym + ' ' : '') + Math.round(pop), w = ctx.measureText(txt).width + 8;
        ctx.fillStyle = PLAYER_COLOR; ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(p.x - w / 2, p.y - 27, w, 13, 6); else ctx.rect(p.x - w / 2, p.y - 27, w, 13);
        ctx.fill(); ctx.fillStyle = '#0b1020'; ctx.fillText(txt, p.x, p.y - 20.5);
      }
      ctx.restore();
    }
    // сетевая игра: станции всей галактики — сводка сервера (у страницы только видимые торговцы)
    const NETV = typeof Online !== 'undefined' && Online.views, STL = NETV ? (NETV.stations || []).map(x => ({ station: { star: x.star }, color: x.color })) : (typeof World.traderList === 'function' ? World.traderList() : []);
    for (const t of STL) {
      if (!t.station || !S[t.station.star]) continue;
      const p = starPos(S[t.station.star]), r = 4;
      ctx.fillStyle = t.color || (Npc.traderColor && Npc.traderColor(t)) || 'rgba(255,210,90,0.9)'; ctx.beginPath();
      ctx.moveTo(p.x + 9, p.y - r - 5); ctx.lineTo(p.x + 9 + r, p.y - 5); ctx.lineTo(p.x + 9, p.y + r - 5); ctx.lineTo(p.x + 9 - r, p.y - 5); ctx.fill();
    }
    // пиратские станции автоботов (Npc.Free.bases): серый ромб с красной каймой слева от звезды
    for (const B of (typeof World.pirateList === 'function' ? World.pirateList() : [])) {
      if (!S[B.star]) continue; const p = starPos(S[B.star]), r = 4.5, x = p.x - 10, y = p.y - 5;
      ctx.fillStyle = '#c9ced8'; ctx.strokeStyle = '#ff4a4a'; ctx.lineWidth = 1.5; ctx.beginPath();
      ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    // точки на экране: стоящий — со сдвигом от звезды (не закрывать её), летящий — на линии пути
    const pts = [], sosPts = [];
    for (const v of npcGView) {
      // в перелёте — по часам кадра (Npc.flyK), снимок берётся раз в секунду: иначе точка стояла и прыгала
      if (v.at.fly && Npc.flyK && S[v.at.from.star] && S[v.at.to.star]) { const k = Npc.flyK(v.at, now), A = S[v.at.from.star], B = S[v.at.to.star]; v.kx = A.x + (B.x - A.x) * k; v.ky = A.y + (B.y - A.y) * k; }
      if (v.kx == null) continue;
      if (v.sos) { const p = cam.toScreen(v.kx * K, v.ky * K); p.x += 7; p.y += 7; sosPts.push({ x: p.x, y: p.y, v }); continue; }   // SOS — отдельной меткой
      const a = v.at, flying = a.fly && a.from.star !== a.to.star;
      const p = cam.toScreen(v.kx * K, v.ky * K);
      if (!flying) { p.x += 7; p.y += 7; }
      if (p.x < -20 || p.y < -20 || p.x > cam.W + 20 || p.y > cam.H + 20) continue;
      if (flying && v.known && S[a.from.star] && S[a.to.star]) {      // линия пути — только опознанным
        const p0 = starPos(S[a.from.star]), p1 = starPos(S[a.to.star]);
        ctx.strokeStyle = 'rgba(' + KIND_RGB[v.kind] + ',0.25)'; ctx.setLineDash([2, 4]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke(); ctx.setLineDash([]);
      }
      pts.push({ x: p.x, y: p.y, v });
    }
    // слияние близких точек: жадно, к центру уже собранной группы
    const groups = [];
    for (const q of pts) {
      const g = groups.find(g => Math.hypot(g.x - q.x, g.y - q.y) < CLUSTER_PX);
      if (g) { g.list.push(q.v); g.x += (q.x - g.x) / g.list.length; g.y += (q.y - g.y) / g.list.length; }
      else groups.push({ x: q.x, y: q.y, list: [q.v] });
    }
    for (const g of groups) {
      const n = g.list.length, kinds = new Set(g.list.map(v => v.known ? v.kind : '?'));
      g.r = 2.5 + 1.6 * Math.sqrt(n - 1);
      const rgb = kinds.size === 1 && !kinds.has('?') ? KIND_RGB[g.list[0].kind] : UNKNOWN_RGB;
      // тёмная обводка и светлое кольцо — чтобы точку корабля не спутать со звездой
      ctx.fillStyle = 'rgba(' + rgb + ',0.95)'; ctx.strokeStyle = 'rgba(8,12,24,0.95)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      // кольцо — цвет колонии-хозяина, если вся группа опознана и одного цвета (слово пользователя 2026-12-18); торговец — ромб
      const cols = new Set(g.list.map(v => v.known && Npc.shipColor ? Npc.shipColor(v) : null));
      const oc = cols.size === 1 ? [...cols][0] : null, R = g.r + 3;
      ctx.strokeStyle = oc || 'rgba(' + rgb + ',0.55)'; ctx.lineWidth = oc ? 1.4 : 1; ctx.beginPath();
      if (oc && kinds.size === 1 && kinds.has('trader')) { ctx.moveTo(g.x, g.y - R); ctx.lineTo(g.x + R, g.y); ctx.lineTo(g.x, g.y + R); ctx.lineTo(g.x - R, g.y); ctx.closePath(); }
      else ctx.arc(g.x, g.y, g.r + 2.5, 0, Math.PI * 2);
      ctx.stroke();
      if (n > 1 && g.r >= 5) { ctx.font = '9px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#0b1020'; ctx.fillText(String(n), g.x, g.y + 3); }
    }
    // КОРАБЛИ С СИГНАЛОМ SOS (слово пользователя 2026-12-13: «корабли с сигналом SOS видно на карте галактики»): красная
    // мигающая метка и подпись, не сливаются с прочими точками и видны вне зоны обсерватории — сигнал слышат все.
    const blink = 0.55 + 0.45 * Math.sin(Date.now() / 260), sosGroups = [];
    for (const q of sosPts) {
      if (q.x < -20 || q.y < -20 || q.x > cam.W + 20 || q.y > cam.H + 20) continue;
      const g = sosGroups.find(g => Math.hypot(g.x - q.x, g.y - q.y) < CLUSTER_PX);
      if (g) g.list.push(q.v); else sosGroups.push({ x: q.x, y: q.y, list: [q.v], r: 3.5, sos: true });
    }
    for (const g of sosGroups) {
      ctx.fillStyle = 'rgba(255,70,60,' + (0.6 + 0.4 * blink).toFixed(2) + ')'; ctx.strokeStyle = 'rgba(8,12,24,0.95)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,70,60,' + (0.25 + 0.5 * blink).toFixed(2) + ')'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(g.x, g.y, g.r + 3 + 3 * blink, 0, Math.PI * 2); ctx.stroke();
      ctx.font = 'bold 9px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.fillStyle = '#ff6a5a';
      ctx.fillText('SOS' + (g.list.length > 1 ? ' × ' + g.list.length : ''), g.x + g.r + 5, g.y + 3);
    }
    groups.push(...sosGroups);
    shipDots = groups; window.__shipDots = groups;   // для отладки из консоли
    // подсказка при наведении: опознанные — кто это, прочие — только число
    // ЛИПКАЯ (слово пользователя 2026-12-18: «пусть текст не исчезает, пока игрок не сдвинет мышь»): точка уехала из-под неподвижного
    // курсора — подсказка остаётся на месте, пока курсор в пределах 10 px от того, где она появилась.
    if (hoverXY) {
      const g = groups.find(g => Math.hypot(g.x - hoverXY.x, g.y - hoverXY.y) <= g.r + 4);
      if (g) {
        const known = g.list.filter(v => v.known), unk = g.list.length - known.length, by = {};
        for (const v of known) { const k = (v.sos ? 'SOS — ' : '') + v.owner + (v.sos ? ' (' + (v.ship.design || 'корабль') + (v.towed ? ', на тросе' : '') + ')' : ''); by[k] = (by[k] || 0) + 1; }
        const lines = Object.entries(by).map(([o, c]) => o + (c > 1 ? ' × ' + c : ''));
        if (unk) lines.push((known.length ? 'ещё не опознано: ' : 'Корабли: ') + unk + (known.length ? '' : ' — вне зоны обсерватории'));
        // чем занят (Npc.doing) — у опознанных, до трёх строк
        if (Npc.doing) for (const v of known.slice(0, 3)) lines.push('  ' + (v.ship.design || 'корабль') + ': ' + Npc.doing(v, Date.now()));
        const keep = shipTip && Math.hypot(shipTip.ax - hoverXY.x, shipTip.ay - hoverXY.y) <= 10;
        shipTip = { ax: keep ? shipTip.ax : hoverXY.x, ay: keep ? shipTip.ay : hoverXY.y, lines, gx: g.x, gy: g.y + g.r };
      } else if (!(shipTip && Math.hypot(shipTip.ax - hoverXY.x, shipTip.ay - hoverXY.y) <= 10)) shipTip = null;
    } else shipTip = null;
    if (shipTip) {
      const { lines } = shipTip;
      ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'left';
      const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 12, h = lines.length * 15 + 8;
      const x = Math.min(shipTip.gx + 10, cam.W - w - 4), y = Math.min(shipTip.gy + 8, cam.H - h - 4);   // под точкой: над ней — имя звезды
      ctx.fillStyle = 'rgba(10,16,32,0.88)'; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#dbe5f7'; lines.forEach((l, i) => ctx.fillText(l, x + 6, y + 16 + i * 15));
    }
  }
  function draw() {
    ctx.setTransform(cam.DPR, 0, 0, cam.DPR, 0, 0);
    drawBackdrop(ctx, cam, bgStars);

    // Неподвижная часть (свечение, сетка, звёзды) кэшируется и перерисовывается,
    // только когда сдвинулась камера или сменилось выделение сектора.
    if (portalAt < 0 || t - portalAt > 5) { portalAt = t; portalScan(); }
    const key = [cam.x, cam.y, cam.zoom, cam.W, cam.H, cam.DPR, showGrid, selSector && selSector.key, portalSig].join();
    if (key !== layerKey) { layerKey = key; renderLayer(); }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(layer, 0, 0);
    ctx.setTransform(cam.DPR, 0, 0, cam.DPR, 0, 0);

    drawStreamParticles();
    drawTasks();
    drawNpcGalaxy();
    drawTrips();

    // Корабль — пульсирующее кольцо у текущей звезды.
    const cur = gal.stars[World.currentStarId()];
    const cp = travel ? (q => cam.toScreen(q.x * K, q.y * K))(travelPos()) : starPos(cur);
    const pulse = 8 + Math.sin(t * 3) * 2;

    // Перекрестие через корабль на весь экран — чтобы быстро найти его на карте.
    // Тонкое и полупрозрачное, с разрывом вокруг метки, чтобы не закрывать звезду.
    const gap = 16;
    ctx.strokeStyle = 'rgba(80,140,255,0.55)'; ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, cp.y); ctx.lineTo(cp.x - gap, cp.y);
    ctx.moveTo(cp.x + gap, cp.y); ctx.lineTo(cam.W, cp.y);
    ctx.moveTo(cp.x, 0); ctx.lineTo(cp.x, cp.y - gap - 12); // над меткой — ещё и треугольник
    ctx.moveTo(cp.x, cp.y + gap); ctx.lineTo(cp.x, cam.H);
    ctx.stroke();

    ctx.strokeStyle = '#6fffb0'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(cp.x, cp.y, pulse, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#6fffb0'; ctx.beginPath();
    ctx.moveTo(cp.x, cp.y - pulse - 3); ctx.lineTo(cp.x - 4, cp.y - pulse - 10); ctx.lineTo(cp.x + 4, cp.y - pulse - 10); ctx.fill();

    for (const [s, color] of [[hovered, 'rgba(255,255,255,0.5)'], [selected, '#7fb6ff']]) {
      if (!s) continue;
      const p = starPos(s);
      ctx.strokeStyle = color; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, 11, 0, Math.PI * 2); ctx.stroke();
      if (s === hovered && s !== selected) {
        ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#dbe5f7';
        ctx.fillText(s.name, p.x, p.y - 16);
      }
    }
    // Перелёт: линия маршрута к звезде назначения и росчерк скачка.
    if (travel) {
      const p = starPos(gal.stars[travel.to]);
      ctx.setLineDash([6, 6]); ctx.strokeStyle = 'rgba(255,210,140,0.75)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(cp.x, cp.y); ctx.lineTo(p.x, p.y); ctx.stroke(); ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(255,210,140,0.9)'; ctx.beginPath(); ctx.arc(p.x, p.y, 12, 0, Math.PI * 2); ctx.stroke();
      if (travel.jumpAnim != null) {
        const f = gal.stars[travel.from], k0 = travel.jumpFrom / UNITS_PER_KPC, u = travel.jumpAnim / 1.2;
        const a0 = cam.toScreen((f.x + travel.dx * k0) * K, (f.y + travel.dy * k0) * K);
        const g = ctx.createLinearGradient(a0.x, a0.y, cp.x, cp.y);
        g.addColorStop(0, 'rgba(160,210,255,0)'); g.addColorStop(1, 'rgba(220,240,255,' + (1 - u) + ')');
        ctx.strokeStyle = g; ctx.lineWidth = 3 * (1 - u) + 1;
        ctx.beginPath(); ctx.moveTo(a0.x, a0.y); ctx.lineTo(cp.x, cp.y); ctx.stroke();
      }
    }
    // Линия прыжка от корабля к выбранной звезде.
    if (!travel && selected && selected !== cur) {
      const p = starPos(selected);
      ctx.setLineDash([4, 5]); ctx.strokeStyle = 'rgba(111,255,176,0.5)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(cp.x, cp.y); ctx.lineTo(p.x, p.y); ctx.stroke(); ctx.setLineDash([]);
    }
  }

  // Масштабная сетка (линии — drawGridLines в viewport.js): всегда 100 × 100 клеток.
  // Подпись — световых лет в клетке и в экране. 1 кпк = 3261,56 св. года (реальные размеры: радиус ≈ 48 900 св. лет).
  const LY_PER_KPC = 3261.56, GRID_N = 100;
  function drawScaleGrid() {
    const cell = drawGridLines(ctx, cam, GRID_N); // мировых единиц в клетке
    const ly = cell / K * LY_PER_KPC;
    $('h-scale').textContent = `Сетка 100 × 100 · клетка ≈ ${niceNum(ly)} св. лет · экран ≈ ${niceNum(ly * GRID_N)} св. лет`;
  }

  // Шар абсолютного хаоса в центре: ослепительное ядро и рваный край из вспышек.
  // Край — заранее разыгранные «вспышки» в оболочке шара (свой rng, на мир не влияет).
  const chaosSpecks = (() => {
    const rng = mulberry32(hashSeed(gal.seed) ^ 0xc4a0);
    return Array.from({ length: 900 }, () => {
      // Разброс шире границы, яркость гаснет наружу — край растворяется в окружающих звёздах.
      const ang = rng() * Math.PI * 2, f = 0.4 + Math.pow(rng(), 0.8) * 1.4, r = GALAXY.chaosR * f;
      return { x: Math.cos(ang) * r, y: Math.sin(ang) * r, s: 0.6 + rng() * 1.6, a: (0.06 + rng() * 0.22) * Math.min(1, 1.6 - f * 0.75),
        col: ['255,240,210', '255,190,120', '255,120,80', '200,170,255'][Math.floor(rng() * 4)] };
    });
  })();
  function drawChaosCore() {
    const c = cam.toScreen(0, 0), R = GALAXY.chaosR * K * cam.zoom;
    // Мягкое свечение, далеко выходящее за границу шара: без резкого края и не слепит.
    const G = R * 2.4;
    const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, G);
    g.addColorStop(0, 'rgba(255,240,215,0.5)');
    g.addColorStop(0.15, 'rgba(255,220,175,0.4)');
    g.addColorStop(0.3, 'rgba(255,180,120,0.3)');
    g.addColorStop(0.45, 'rgba(230,140,95,0.15)');
    g.addColorStop(0.7, 'rgba(180,100,80,0.05)');
    g.addColorStop(1, 'rgba(120,60,60,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(c.x, c.y, G, 0, Math.PI * 2); ctx.fill();
    ctx.globalCompositeOperation = 'lighter';
    const k = Math.min(2.5, Math.max(1, Math.sqrt(zoomRel())));
    for (const p of chaosSpecks) {
      const q = cam.toScreen(p.x * K, p.y * K);
      ctx.fillStyle = `rgba(${p.col},${p.a})`;
      ctx.beginPath(); ctx.arc(q.x, q.y, p.s * k, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
    // Граница доступа — тонкий красноватый пунктир.
    ctx.setLineDash([3, 6]); ctx.strokeStyle = 'rgba(255,120,90,0.28)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(c.x, c.y, R, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
  }
  // Поток вещества от звезды-донора к чёрной дыре — движущиеся частицы (drawBezierFlow
  // в viewport.js): срываются по всей ширине звезды, к дыре сужаются, ускоряются и раскаляются.
  // Сам конус не рисуется — пользователь: «резкий переход, неестественно».
  // Геометрия одна на слой (диск у дыры) и на покадровые частицы — streamGeom.
  const diskAngle = new Map(), flowParts = new Map();
  function streamGeom(s, scale) {
    const b = gal.stars[s.bh.id], p = starPos(s), q = starPos(b);
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 6) return null; // слишком мелко — не видно
    if (Math.max(p.x, q.x) < -60 || Math.min(p.x, q.x) > cam.W + 60 || Math.max(p.y, q.y) < -60 || Math.min(p.y, q.y) > cam.H + 60) return null;
    // Изгиб — поток закручивается вокруг дыры (против часовой стрелки).
    const m = { x: (p.x + q.x) / 2 - (q.y - p.y) * 0.3, y: (p.y + q.y) / 2 + (q.x - p.x) * 0.3 };
    const W0 = Math.max(1.5, Math.min(len * 0.35, DOT[s.type.key] * scale * (1.6 + 1.6 * s.bh.index)));
    return { b, p, q, m, W0 };
  }
  function drawStreams(scale) { // в слое: только направление подлёта к дыре — для диска
    diskAngle.clear();
    for (const s of gal.stars) {
      if (!s.bh) continue;
      const gm = streamGeom(s, scale);
      if (gm && !diskAngle.has(gm.b.id)) diskAngle.set(gm.b.id, Math.atan2(gm.q.y - gm.m.y, gm.q.x - gm.m.x));
    }
  }
  function drawStreamParticles() { // каждый кадр поверх слоя
    const scale = Math.min(4, Math.max(1, Math.sqrt(zoomRel())));
    for (const s of gal.stars) {
      if (!s.bh) continue;
      const gm = streamGeom(s, scale);
      if (!gm) continue;
      if (!flowParts.has(s.id)) flowParts.set(s.id, makeFlowParticles(s.seed, 110));
      drawBezierFlow(ctx, gm.p, gm.m, gm.q, gm.W0, flowParts.get(s.id), t * (0.6 + s.bh.index * 0.8),
        MAP_COLOR[s.type.key] || s.type.color, Math.min(1.6, Math.max(0.6, scale * 0.45)));
    }
  }

  // Чёрные дыры с гравитационной линзой: картинка вокруг (свечение и звёзды) «стягивается»
  // к дыре — кольцами, чем ближе к центру, тем сильнее сжатие; затем затемнение у горизонта
  // и тонкое светящееся кольцо. Линза — по снимку уже нарисованного слоя, поэтому рисуется
  // после всех звёзд. Мелкие (при отдалённой карте) — без линзы, просто тёмная точка.
  const lensSrc = document.createElement('canvas');
  function drawHoles(holes) {
    const D = cam.DPR, RINGS = 12, LENS = 11; // LENS — радиус линзы в радиусах дыры
    const lensed = holes.filter(h => h.bh * LENS >= 12);
    if (lensed.length) {
      if (lensSrc.width !== layer.width || lensSrc.height !== layer.height) { lensSrc.width = layer.width; lensSrc.height = layer.height; }
      const lc = lensSrc.getContext('2d');
      lc.clearRect(0, 0, lensSrc.width, lensSrc.height);
      lc.drawImage(layer, 0, 0);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (const h of lensed) {
        const x = h.x * D, y = h.y * D, R = h.bh * LENS * D;
        for (let i = RINGS; i >= 1; i--) {
          const ro = R * i / RINGS, ri = R * (i - 1) / RINGS;
          const s = 1 - 0.7 * (1 - i / RINGS) ** 1.1; // у края 1 (без искажения), к центру — сильное сжатие
          ctx.save();
          ctx.beginPath(); ctx.arc(x, y, ro, 0, Math.PI * 2); ctx.arc(x, y, ri, 0, Math.PI * 2, true); ctx.clip();
          ctx.clearRect(x - ro, y - ro, ro * 2, ro * 2); // иначе копия ляжет поверх оригинала и удвоит яркость
          ctx.translate(x, y); ctx.scale(s, s); ctx.translate(-x, -y);
          ctx.drawImage(lensSrc, 0, 0);
          ctx.restore();
        }
        const gr = ctx.createRadialGradient(x, y, 0, x, y, R);
        gr.addColorStop(0, 'rgba(0,0,0,1)');
        gr.addColorStop(0.12, 'rgba(0,0,0,0.9)');
        gr.addColorStop(0.35, 'rgba(0,0,0,0.3)');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
        // Кольцо света, обогнувшего дыру, — мягкое свечение у горизонта.
        const ringR = h.bh * 2.2 * D;
        const rg = ctx.createRadialGradient(x, y, ringR * 0.75, x, y, ringR * 1.6);
        rg.addColorStop(0, 'rgba(255,200,140,0)');
        rg.addColorStop(0.3, 'rgba(255,200,140,0.35)');
        rg.addColorStop(1, 'rgba(255,200,140,0)');
        ctx.fillStyle = rg;
        ctx.beginPath(); ctx.arc(x, y, ringR * 1.6, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    for (const h of holes) {
      const lens = h.bh * 11 >= 12;
      // Аккреционный диск у дыры, которая питается от звезды: сплюснутый голубоватый эллипс
      // в плоскости подлёта потока.
      if (lens && diskAngle.has(h.id)) {
        const ang = diskAngle.get(h.id), rx = h.bh * 4, ry = h.bh * 1.3;
        ctx.save();
        ctx.translate(h.x, h.y); ctx.rotate(ang); ctx.scale(1, ry / rx);
        const dg = ctx.createRadialGradient(0, 0, h.bh * 0.9, 0, 0, rx);
        dg.addColorStop(0, 'rgba(235,245,255,0.95)');
        dg.addColorStop(0.35, 'rgba(150,200,255,0.7)');
        dg.addColorStop(1, 'rgba(80,130,255,0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = dg;
        ctx.beginPath(); ctx.arc(0, 0, rx, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = lens ? '#000' : 'rgba(10,6,4,0.55)';
      ctx.beginPath(); ctx.arc(h.x, h.y, h.bh, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = lens ? 'rgba(255,190,120,0.55)' : 'rgba(255,150,60,0.4)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(h.x, h.y, h.bh * (lens ? 1.5 : 1) + 0.8, 0, Math.PI * 2); ctx.stroke();
    }
  }

  function drawGrid(c) {
    const ringW = GALAXY_RADIUS_KPC / 5;
    ctx.strokeStyle = 'rgba(140,170,230,0.16)'; ctx.lineWidth = 1;
    for (let i = 1; i <= 5; i++) {
      ctx.beginPath(); ctx.arc(c.x, c.y, i * ringW * K * cam.zoom, 0, Math.PI * 2); ctx.stroke();
    }
    const wedge = Math.PI * 2 / GALAXY.sectorsAround, R = RW * cam.zoom;
    for (let i = 0; i < GALAXY.sectorsAround; i++) {
      const a = i * wedge;
      ctx.beginPath(); ctx.moveTo(c.x + Math.cos(a) * ringW * K * cam.zoom, c.y + Math.sin(a) * ringW * K * cam.zoom);
      ctx.lineTo(c.x + Math.cos(a) * R, c.y + Math.sin(a) * R); ctx.stroke();
    }
    // Номера зон вдоль одного луча, номера секторов по внешнему краю.
    ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(160,185,235,0.55)';
    for (let z = 1; z <= 5; z++) {
      const rr = ((5 - z) + 0.5) * ringW * K * cam.zoom;
      ctx.fillText('зона ' + z, c.x + Math.cos(-wedge / 2) * rr, c.y + Math.sin(-wedge / 2) * rr);
    }
    for (let i = 0; i < GALAXY.sectorsAround; i++) {
      const a = (i + 0.5) * wedge, rr = R + 14;
      ctx.fillText(String(i + 1), c.x + Math.cos(a) * rr, c.y + Math.sin(a) * rr + 4);
    }
  }

  function drawSectorFill(sec) {
    const c = cam.toScreen(0, 0), ringW = GALAXY_RADIUS_KPC / 5 * K * cam.zoom;
    const r0 = (5 - sec.zone) * ringW, r1 = r0 + ringW, wedge = Math.PI * 2 / GALAXY.sectorsAround;
    const a0 = sec.sector * wedge, a1 = a0 + wedge;
    ctx.fillStyle = 'rgba(111,168,255,0.12)'; ctx.strokeStyle = 'rgba(111,168,255,0.6)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(c.x, c.y, r1, a0, a1); ctx.arc(c.x, c.y, r0, a1, a0, true); ctx.closePath();
    ctx.fill(); ctx.stroke();
  }

  // ---------- Ввод ----------
  function starAt(sx, sy) {
    let best = null, bd = 16;
    for (const s of gal.stars) {
      if (s.poi && !World.poiSeen(s)) continue;
      const p = starPos(s), d = Math.hypot(p.x - sx, p.y - sy);
      if (d < bd) { best = s; bd = d; }
    }
    return best;
  }
  function handleTap(sx, sy) {
    const s = starAt(sx, sy);
    if (s) { selected = s; selSector = gal.sectors[s.sectorKey]; renderCard(); return; }
    const w = cam.toWorld(sx, sy), r = Math.hypot(w.x, w.y) / K;
    selected = null;
    selSector = r < GALAXY.chaosR ? { chaos: true }
      : r <= GALAXY_RADIUS_KPC ? gal.sectors[sectorKey(zoneOf(r), sectorOf(w.x, w.y))] : null;
    renderCard();
  }

  // ---------- Интерфейс ----------
  const distKpc = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const fmt = n => n.toFixed(n < 10 ? 2 : 1).replace('.', ',');

  function renderHud() {
    const cur = World.currentStar();
    $('h-star').textContent = 'Галактика';
    $('h-seed').textContent = '#' + gal.seed;
    $('h-class').textContent = `Звёзд: ${(gal.real || gal.stars).length} · точек интереса: ${(gal.pois || []).length} · секторов: ${Object.keys(gal.sectors).length}`;
    $('h-gal').textContent = travel ? travelText() : `Корабль у звезды ${cur.name} (сектор ${cur.sectorKey})`;
  }

  // ВСЕ ЗАДАНИЯ БАНКА — ИГРОКУ (слово пользователя 2026-12-18: «все задания показываются игроку»): список кнопкой «Задания» и
  // золотое кольцо у звезды колонии с заданием. Данные — Npc.taskList, своих расчётов нет.
  let showTasks = false, taskAt = 0, tasks = [];
  const tasksNow = () => { const now = Date.now(); if (now - taskAt > 5000) { taskAt = now; try { tasks = typeof Npc !== 'undefined' && Npc.taskList ? Npc.taskList() : []; } catch (_) { tasks = []; } } return tasks; };
  function drawTasks() {
    for (const T of tasksNow()) { if (T.ex || !gal.stars[T.star]) continue; const p = starPos(gal.stars[T.star]);
      ctx.strokeStyle = 'rgba(255,200,70,0.9)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(p.x, p.y, 11, 0, Math.PI * 2); ctx.stroke(); }
    // РОЗЫСК И ОХРАНА (js/law.js, слово пользователя 2026-12-31: «не через меню, а меткой в системе и на карте»): красный пунктир — где разбой или цель, у взятого — где цель сейчас
    for (const m of lawHere()) { const p = starPos(gal.stars[m.at]); ctx.save(); ctx.strokeStyle = m.by === World.me() ? '#ff3b3b' : 'rgba(255,110,90,0.75)'; ctx.lineWidth = m.by === World.me() ? 2.5 : 1.5; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.arc(p.x, p.y, 15, 0, Math.PI * 2); ctx.stroke(); ctx.restore(); }
  }
  let lawL = [], lawAt = 0;
  function lawHere() { const now = Date.now(); if (now - lawAt < 1000 || typeof Law === 'undefined' || !World.law) return lawL; lawAt = now;
    lawL = World.law().missions.filter(m => !m.res && (!m.by || m.by === World.me())).map(m => { const x = m.by && m.kind === 'kill' ? Law.find(m.target.owner, m.target.sid) : null; return Object.assign({ at: x && gal.stars[x.ship.star] ? x.ship.star : m.star }, m); }).filter(m => gal.stars[m.at]);
    return lawL; }
  function renderTasks() {
    const cur = World.currentStar(), nf = v => Math.round(v).toLocaleString('ru');
    const name = k => { const r = RAW_ALL.find(x => x.key === k); return r ? r.name : FUEL[k] ? FUEL[k].name : Colony.compName(k.slice(0, -1), +k.slice(-1)); };
    const dist = id => distKpc(gal.stars[id], cur), L = tasksNow().map(T => { const at = T.leg2 ? T.at[0] || T : T.ex ? T.at.slice().sort((a, b) => dist(a.star) - dist(b.star))[0] : T; return Object.assign({ go: at, d: dist(at.star) }, T); }).filter(T => !T.leg2 || (T.at || []).length).sort((a, b) => a.d - b.d);   // доставка (второй этап, забор с вахты) — место груза (станция у получателя или вахта)
    $('c-swatch').style.background = 'radial-gradient(circle, transparent 45%, #ffc846 50%, #ffc846 62%, transparent 66%)';
    $('c-name').textContent = 'Задания'; $('c-type').textContent = 'Платит банк игры, везти можно частями';
    $('c-facts').innerHTML = `<div><span>Открыто</span>${L.length}</div>`;
    $('c-desc').textContent = L.length ? 'Нажмите на задание, чтобы показать звезду.' : 'Открытых заданий нет.';
    for (const id of ['b-jump', 'b-warp-eco', 'b-tp', 'c-dest-wrap', 'c-pay']) $(id).hidden = true;
    const list = $('c-list'); list.hidden = !L.length;
    list.innerHTML = L.map(T => { const st = gal.stars[T.go.star], b = sysBody(generateSystem(st), T.go.planet);
      return `<button class="li task" data-id="${st.id}"><b>${nf(T.left * T.price)} крипты</b>${name(T.key)} — ${nf(T.left)} по ${nf(T.price)}` +
        `<span>${T.ex ? 'любая торговая станция, ближайшая: ' : T.st ? 'примет любая торговая станция, ' + (T.n > 1 ? 'заказчиков ' + T.n + ' — сданное поровну, ближняя: ' : 'заказчик: ') : T.haul ? T.why + ': взять груз под залог ' + nf(T.left * T.dep) + ' и довезти до ' + (sysBody(generateSystem(gal.stars[T.star]), T.planet) || {}).name + ', взять: ' : T.leg2 ? 'второй этап: взять груз на торговой станции (залог ' + nf(T.left * T.dep) + ') и довезти в ' : ''}${b ? b.name : st.name}${T.d > 0 ? ' · ' + fmt(T.d) + ' кпк' : ' · здесь'}</span><span>${T.why}${T.leg1 ? ' · или первый этап: на любую торговую станцию по ' + nf(T.leg1) : ''}</span></button>`; }).join('');
  }
  setInterval(() => { if (showTasks && !selected && !selSector) { const y = $('c-list').scrollTop; renderTasks(); $('c-list').scrollTop = y; } }, 5000);
  function renderCard() {
    const card = $('card');
    if (showTasks && !selected && !selSector) { card.hidden = false; renderTasks(); return; }
    if (!selected && !selSector) { card.hidden = true; return; }
    card.hidden = false;
    const cur = World.currentStar();
    if (selSector && selSector.chaos) {
      $('c-swatch').style.background = 'radial-gradient(circle, #fff 10%, #ffd9a0 35%, #c0582a 65%, transparent 75%)';
      $('c-name').textContent = 'Ядро галактики';
      $('c-type').textContent = 'Зона абсолютного хаоса';
      $('c-facts').innerHTML = `<div><span>Радиус</span>${fmt(GALAXY.chaosR)} кпк</div><div><span>Доступ</span>закрыт</div>`;
      $('c-desc').innerHTML = '<div class="bhwarn">Сверхплотное скопление звёзд, чёрных дыр и раскалённого газа. Гравитация и излучение рвут любой корабль — залететь сюда нельзя.</div>';
      $('b-jump').hidden = true; $('b-warp-eco').hidden = true; $('b-tp').hidden = true; $('c-dest-wrap').hidden = true; $('c-pay').hidden = true;
      $('c-list').hidden = true;
      return;
    }
    if (selected) {
      const s = selected, sys = generateSystem(s);
      const here = s.id === cur.id;
      const counts = {};
      for (const p of sys.planets) counts[p.type] = (counts[p.type] || 0) + 1;
      $('c-swatch').style.background = s.poi && !World.poiKnown('seen', s.id) ? 'radial-gradient(circle, #96a0b0 30%, transparent 60%)' : s.type.key === 'blackhole'
        ? 'radial-gradient(circle, #000 45%, #ff9a3c 60%, transparent 72%)'
        : `radial-gradient(circle at 40% 40%, #fff, ${MAP_COLOR[s.type.key] || s.type.color} 55%, transparent 75%)`;
      const poiHid = s.poi && !World.poiKnown('seen', s.id);   // точка интереса до посещения — без имени и вида
      $('c-name').textContent = poiHid ? 'Неизвестный объект' : s.name;
      $('c-type').textContent = (poiHid ? 'Точка в межзвёздной пустоте' : s.type.name) + (s.inArm ? ' · рукав' : '') + (s.bh ? ' · донор чёрной дыры' : '');
      $('c-facts').innerHTML =
        `<div><span>Зона</span>${GALAXY_ZONES[s.zone - 1].name}</div>` +
        `<div><span>Сектор</span>${s.sectorKey}</div>` +
        `<div><span>От центра</span>${fmt(s.r)} кпк</div>` +
        `<div><span>От корабля</span>${here ? 'здесь' : fmt(distKpc(s, cur)) + ' кпк'}</div>` +
        (() => { const M = lawHere().filter(m => m.at === s.id); return M.length ? `<div><span>Розыск и охрана</span>${M.length} <button type="button" onclick="LawUI.list()">Открыть</button></div>` : ''; })() +
        (here ? '' : (() => {
          const st = flightStats(shipDesign(World.active()), World.active());
          if (!(st.accel > 0)) return '<div><span>Перелёт</span>нет двигателей</div>';
          const m = x => x < 120 ? Math.round(x) + ' с' : x < 3600 ? (x / 60).toFixed(1).replace('.', ',') + ' мин' : fmtLong(x);
          const f = x => !isFinite(st.dv) || x === 0 ? 'не тратится (реактор)' : (x * 100 < 1 ? (x * 100).toFixed(2) : (x * 100).toFixed(1)).replace('.', ',') + '%';
          // Двигатели, которые целиком кормит реактор, в экономном режиме только теряют время:
          // топлива не тратится ни там, ни там. Такому кораблю показываем ОДНУ строку (warpEstimate.free).
          const e1 = warpEstimate(st, 'fast');
          const dd = d => d < 1 ? Math.round(d * 24) + ' ч' : d.toFixed(1).replace('.', ',') + ' сут';
          const foodOf = e => { const j = jumpFoodCheck(distKpc(s, cur), e); return j ? ` · пища: путь ${dd(j.needDays)}, в запасе ${dd(j.haveDays)}${j.ok ? '' : ' — <b>не хватит</b>'}` : ''; };
          if (e1.free) return `<div class="wide"><span>Перелёт</span>переход ${PLAYER_WARP_S} с${foodOf(e1)} · топливо не тратится: двигатели кормит реактор, поэтому полная тяга и в экономном режиме</div>`;
          // Не хватает бака на быстрый скачок — так и задумано (пользователь: «маленький шаттл без
          // доп. обвеса не тянет такой перелёт на максимальной скорости — хорошо, так и должно быть»):
          // строка говорит об этом прямо и предлагает «Экономно».
          const have = World.fuel();
          const kpc = distKpc(s, cur);
          const rows = ['fast', 'eco'].map(k => { const e = warpEstimate(st, k, kpc), short = isFinite(st.dv) && e.fuel > have + 1e-9;
            return `<div class="wide"><span>${WARP_MODES[k].name}</span>переход ${PLAYER_WARP_S} с${e.noJump ? ' (без скачка, полёт ' + m(e.accel + e.cruise + e.brake) + ')' : ''} · топливо ${f(e.fuel)}${short ? ' — <b>не хватит</b>' : ''}${foodOf(e)}</div>`; }).join('');
          const fastShort = isFinite(st.dv) && warpEstimate(st, 'fast').fuel > have + 1e-9;
          const ecoShort = isFinite(st.dv) && warpEstimate(st, 'eco').fuel > have + 1e-9;
          // ПИЩА ЗА СКАЧОК (ТЗ §7.0): экипаж тратит жизнеобеспечение, как за путь со скоростью света игры; «Экономно» — без скачка.
          const jc = jumpFoodCheck(kpc, e1);
          const foodRow = jc && !jc.ok ? '<div class="wide"><span>Пища</span>На скачок жизнеобеспечения не хватит. Летите прыжками через ближние звёзды — при посадке ЖО пополнится из трюма</div>' : '';
          const tc = tpCheck(kpc), n0 = x => Math.round(x).toLocaleString('ru-RU');
          const tpRow = tc && tc.has ? `<div class="wide"><span>Телепорт</span>энергия ${n0(tc.E)} · накоплено ${n0(tc.have)} из ${n0(tc.cap)} · достаёт до ${tc.maxKpc.toFixed(2).replace('.', ',')} кпк · пищу не тратит${tc.ok ? '' : ' — <b>' + tc.why + '</b>'}</div>` : '';
          return rows + foodRow + tpRow + (fastShort && !ecoShort
            ? `<div class="wide"><span>Совет</span>На максимальной скорости корабль этот перелёт не тянет: в баке ${f(have)}. Летите экономно (ползунок «Цена скорости» — сколько топлива готовы отдать за скорость). Быстро смогут корабли с бо́льшим запасом топлива или сильнее реактором.</div>`
            : fastShort && ecoShort ? `<div class="wide"><span>Совет</span>Топлива не хватит даже экономно: в баке ${f(have)}. Заправьтесь при посадке.</div>` : '');
        })());
      const mk = s.poi && World.poiMarks ? World.poiMarks().find(m => m.id === s.id) : null, unmark = mk ? '<div><button type="button" onclick="World.poiUnmark(' + s.id + ');location.reload()">Снять метку</button></div>' : '';
      if (s.poi && !World.poiKnown('seen', s.id)) $('c-desc').innerHTML = '<div>' + (mk ? (mk.kind === 'gate' ? 'Звёздные врата — по данным маяка мёртвой станции' : 'Мёртвая станция — по данным маяка') : 'Что здесь — неизвестно: звезды нет, приборы видят только точку. Узнать можно, долетев.') + '</div>' + unmark;
      else if (s.poi) $('c-desc').innerHTML = '<div>' + s.type.desc + '</div>' + (s.poi === 'gate' ? '<div>' + (World.poiKnown('gate', s.id) ? 'Код этих врат известен' : 'Код врат неизвестен — узнать его можно, только побывав у них') + '</div>' : '') +
        (sys.planets.length ? '<div>' + sys.planets.filter(p => p.type !== 'asteroid').length + ' планет, ' + sys.planets.filter(p => p.type === 'asteroid').length + ' астероидных полей</div>' : '') +
        (s.am ? '<div>Появляется антиматерия</div>' : '') + unmark;
      else $('c-desc').innerHTML = `Планет: ${sys.planets.length} — ` +
        Object.entries(counts).map(([k, n]) => `${PLANET_TYPES[k].name.toLowerCase()} ${n}`).join(', ') +
        (s.bh ? `<div class="bhwarn">Чёрная дыра ${gal.stars[s.bh.id].name} вытягивает вещество звезды. Индекс влияния ${fmt(s.bh.index)} — мир нестабилен: жизни нет, больше антиматерии, изотопов и трития, меньше водорода и силикатов.</div>` : '');
      // Кнопка «Экономно» скрыта, когда экономить нечего (реактор кормит двигатели): полёт был бы
      // точно таким же, как по «Быстро» (warpEstimate ставит полную тягу). Тогда и у главной кнопки
      // имя без выбора — просто «Лететь».
      const freeThrust = (st => st && st.accel > 0 && warpEstimate(st, 'fast').free)(flightStats(shipDesign(World.active()), World.active()));
      $('b-jump').hidden = false;
      $('b-jump').textContent = here ? 'Открыть систему' : freeThrust ? 'Лететь' : 'Быстро';
      $('b-warp-eco').hidden = here || !!travel || freeThrust;
      // Быстро не тянет — «Быстро» неактивна, главной становится «Экономно».
      const stW = flightStats(shipDesign(World.active()), World.active());
      const shortFast = !here && !freeThrust && stW.accel > 0 && isFinite(stW.dv) && warpEstimate(stW, 'fast').fuel > World.fuel() + 1e-9;
      const shortEco = !here && !freeThrust && stW.accel > 0 && isFinite(stW.dv) && warpEstimate(stW, 'eco').fuel > World.fuel() + 1e-9;
      const foodShortAny = !here && (jc => jc && !jc.ok)(jumpFoodCheck(distKpc(s, cur), warpEstimate(stW, 'fast', distKpc(s, cur))));
      const foodShortEco = !here && (jc => jc && !jc.ok)(jumpFoodCheck(distKpc(s, cur), warpEstimate(stW, 'eco', distKpc(s, cur))));
      $('b-jump').disabled = shortFast || foodShortAny;
      { const tc = here || travel ? null : tpCheck(distKpc(s, cur));
        $('b-tp').hidden = !(tc && tc.has); $('b-tp').disabled = !(tc && tc.ok); if (tc) $('b-tp').title = tc.ok ? 'Корабль долетит до края системы, остановится и прыгнет' : tc.why; }
      $('b-jump').title = foodShortAny ? 'Жизнеобеспечения не хватит на скачок — экипаж погибнет' : shortFast ? 'Не хватит топлива на перелёт на максимальной скорости — летите экономно' : '';
      $('b-warp-eco').disabled = shortEco || foodShortEco;
      $('b-warp-eco').classList.toggle('primary', shortFast && !shortEco && !foodShortEco);
      mountEcoPay($('c-pay'), () => renderCard());
      $('c-pay').hidden = $('b-warp-eco').hidden;
      if (!$('c-pay').hidden) updateEcoPay($('c-pay'), { warp: true, eco: isFinite(stW.dv) ? warpEstimate(stW, 'eco').fuel : 0,
        fast: isFinite(stW.dv) ? warpEstimate(stW, 'fast').fuel : 0, have: isFinite(stW.dv) ? World.fuel() : Infinity });
      $('b-jump').classList.toggle('primary', !shortFast);
      // Цель внутри системы назначения: планета из списка — после скачка автопилот сразу ведёт к ней;
      // «к звезде» — корабль тормозит к звезде, планету игрок укажет на месте.
      $('c-dest-wrap').hidden = here || !!travel;
      if (travel) $('b-jump').hidden = true; // в перелёте — новый не начать
      if (!here) $('c-dest').innerHTML = '<option value="">К звезде — планету выберу на месте</option>' +
        sys.planets.map(p => `<option value="${p.index}">${p.name} — ${PLANET_TYPES[p.type].name.toLowerCase()}${PLANET_TYPES[p.type].landable ? '' : ' (без посадки)'}</option>`).join('');
      $('c-list').hidden = true;
    } else {
      const sec = selSector, byType = {};
      for (const s of sec.stars) byType[s.type.key] = (byType[s.type.key] || 0) + 1;
      $('c-swatch').style.background = 'conic-gradient(from 0deg, #2f6fe0 0 30deg, transparent 30deg)';
      $('c-name').textContent = 'Сектор ' + sec.key;
      $('c-type').textContent = GALAXY_ZONES[sec.zone - 1].name;
      $('c-facts').innerHTML = STAR_TYPES.filter(t => byType[t.key])
        .map(t => `<div><span>${t.name}</span>${byType[t.key]}</div>`).join('');
      $('c-desc').textContent = `Звёзд в секторе: ${sec.stars.length}`;
      $('b-jump').hidden = true; $('b-warp-eco').hidden = true; $('b-tp').hidden = true; $('c-dest-wrap').hidden = true;
      // Список звёзд сектора — нажатие выбирает звезду.
      const list = $('c-list');
      list.hidden = false;
      list.innerHTML = sec.stars.slice().sort((a, b) => a.name.localeCompare(b.name, 'ru'))
        .map(s => `<button class="li" data-id="${s.id}"><i style="background:${MAP_COLOR[s.type.key] || s.type.color}"></i>${s.name}<span>${s.type.name}</span></button>`).join('');
    }
  }
  $('c-list').addEventListener('click', e => {
    const b = e.target.closest('.li'); if (!b) return;
    selected = gal.stars[+b.dataset.id]; showTasks = false;
    const p = selected;
    cam.x = p.x * K; cam.y = p.y * K;
    if (zoomRel() < 6) cam.zoomGoal = fitZoom() * 6;
    renderCard();
  });
  $('c-close').onclick = () => { selected = null; selSector = null; showTasks = false; renderCard(); };
  $('b-tasks').onclick = () => { showTasks = !(showTasks && !selected && !selSector); selected = null; selSector = null; renderCard(); };
  const startWarpTo = mode => {
    if (!selected) return;
    const cur = World.currentStarId();
    if (selected.id === cur) { location.href = World.systemUrl(cur); return; }
    // Межзвёздный перелёт (system.js startWarp): в своей системе корабль разгоняется к выбранной звезде
    // до скорости света, уходит в скачок и сразу оказывается в её системе, на подлёте — тормозит.
    const dest = $('c-dest').value;
    location.href = World.systemUrl(cur) + '&warp=' + selected.id + (dest !== '' ? '&dest=' + dest : '') + '&wmode=' + mode;
  };
  $('b-jump').onclick = () => startWarpTo('fast');
  $('b-warp-eco').onclick = () => startWarpTo('eco');
  $('b-tp').onclick = () => startWarpTo('tp');
  // «Корабль» — камера ныряет к звезде корабля (приближение + затемнение) и открывается его система;
  // там пролёт продолжается до самого корабля (system.html?arrive=1).
  $('b-ship').onclick = () => {
    if (cam.fly) return;
    if (travel) { const q = travelPos(); cam.x = q.x * K; cam.y = q.y * K; cam.zoomGoal = fitZoom() * 60; return; }
    const s = World.currentStar(), p = { x: s.x * K, y: s.y * K };
    const DUR = 1.8;
    cam.flyTo(() => p, Math.max(cam.zoom, fitZoom() * 120), DUR,
      () => { location.href = World.systemUrl(s.id) + '&arrive=1'; });
    setTimeout(() => screenFade(1, 600), DUR * 1000 - 600);
  };
  // Возврат назад из истории браузера (bfcache) — снять затемнение.
  window.addEventListener('pageshow', e => { if (e.persisted) { cam.fly = null; screenFade(0, 0); } });
  $('b-fit').onclick = fit;
  $('b-grid').onclick = () => { showGrid = !showGrid; $('b-grid').classList.toggle('on', showGrid); $('h-scale').hidden = !showGrid; };
  $('b-newgal').onclick = () => {
    if (!confirm('Сгенерировать новую галактику? Корабль окажется у стартовой звезды нового мира.')) return;
    location.href = `index.html?g=${(Math.random() * 2 ** 31) >>> 0}`;
  };

  // ---------- Цикл ----------
  let last = performance.now();
  let hudT = 1;
  function frame(now) {
    const raw = Math.max(0, Math.min(1, (now - last) / 1000)), dt = Math.min(0.05, raw); last = now; t += dt;
    if (travel) {
      stepWarp(raw);
      if (travel) {
        // Камера держит корабль в кадре (без постоянного сдвига — слой карты не перерисовывается зря).
        const q = travelPos(), sp = cam.toScreen(q.x * K, q.y * K);
        if (Math.abs(sp.x - cam.W / 2) > cam.W * 0.3 || Math.abs(sp.y - cam.H / 2) > cam.H * 0.3) { cam.x = q.x * K; cam.y = q.y * K; }
      }
    }
    if ((hudT += dt) > 0.2) { hudT = 0; renderGauges(); if (travel) renderHud(); }
    cam.step(dt);
    cam.flyStep(dt);
    draw();
    requestAnimationFrame(frame);
  }

  // __dbg().run(с) — прокрутить межзвёздный перелёт (проверка без ожидания).
  window.__dbg = () => ({ gal, cam, selected, selSector, travel, screenOf: id => starPos(gal.stars[id]),
    select: id => { selected = gal.stars[id]; selSector = null; renderCard(); },
    slow: sec => { for (let x = 0; x < sec && travel; x += 0.05) { foodSec += 0.05; stepTravel(0.05); } return travel && travel.phase; },   // без сокращения — для сверки расхода
    run: sec => { for (let x = 0; x < sec && travel; x += 0.05) stepWarp(0.05); return travel && { phase: travel.phase, v: travel.v / SHIP_LIGHT }; } });

  history.replaceState(null, '', World.galaxyUrl());
  // В перелёте — камера на корабле, крупно.
  fit();
  if (travel) { const q = travelPos(); cam.zoom = fitZoom() * 60; cam.x = q.x * K; cam.y = q.y * K; screenFade(1, 0); screenFade(0, 500); }
  renderHud();
  requestAnimationFrame(frame);
})();
