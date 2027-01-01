// Экран «Звёздная система»: отрисовка, ввод (мышь + тач), корабль.
(() => {
  const cvs = document.getElementById('view');
  const ctx = cvs.getContext('2d');
  const $ = id => document.getElementById(id);

  let sys, ship, simT = 0, selected = null;
  const S3 = typeof Scene3D !== 'undefined' && typeof THREE !== 'undefined' ? Scene3D.create($('view3d')) : null;   // null — нет WebGL, остаётся плоская карта
  let camReady = false;
  const cam = createViewport(cvs, {
    onTap: (x, y, e) => { if (!(v3 && turning(e))) handleTap(x, y); },
    onHover: (x, y) => hoverPlanet(x, y),
    // в бою (ручной режим или стычка) перетаскивание не отцепляет камеру от корабля — поворачивает её вокруг него (жалоба пользователя 2026-12-27: «в какой-то
    // момент исчезает привязка камеры к кораблю, и корабль улетает отдельно» — щелчок по цели со сдвигом мыши срабатывал как сдвиг карты)
    onPanStart: e => { if (!(v3 && turning(e)) && !combatOn()) setFollow(false); },
    onDrag: (dx, dy, e) => v3 && drag3(dx, dy, e),
    onTwist: da => { if (v3) { view3.off -= da; saveView3(); } },
    zoomCenter: () => v3,
    onResize: () => { if (S3 && camReady) S3.resize(cam.W, cam.H, cam.DPR); },
    minZoom: () => (Math.min(cam.W, cam.H) * 0.46) / sys.radius, // вся система в экран — дальше не отдаляем
    maxZoom: () => 40,
    panLimit: () => cam.follow && ship ? Math.max(sys.radius, Math.hypot(ship.x, ship.y) + 10) : sys.radius, // внутри системы; за кораблём — и за край
  });
  // ---------- 3D-ВИД (js/scene3d.js, ТЗ §4.1) ----------
  // Два вида одной системы: «Корабль» — 3D, камера сзади корабля; «Система» — плоская карта сверху. Расчёты общие и плоские,
  // высота — только место на экране. Всё, что рисуется на 2D-холсте, берёт место через toScreen/toWorld/kAt и ringPath/polyPath —
  // они одни знают, какой сейчас вид. cam.zoom в обоих видах — пикселей на мировую единицу в точке обзора.
  let v3 = !!S3; camReady = true;
  if (S3) S3.resize(cam.W, cam.H, cam.DPR);
  const VIEW3 = { pitch: 0.42, dist: 85, min: 0.06, max: 1.5 };   // наклон по умолчанию, рад; расстояние, мировые ед.; пределы наклона (ДОПУЩЕНИЯ)
  // off — поворот камеры игроком относительно кормы, base — курс (course3), за которым камера идёт плавно.
  const view3 = { off: 0, pitch: VIEW3.pitch, base: 0, dx: 0, dy: 0, was: false };
  // холст при загрузке бывает нулевого размера (вкладка в фоне) — масштаб из него выходил NaN и не восстанавливался (экран системы пустой, сетка «не число»)
  const zoom3 = () => Math.max(1, cam.H) / 2 / Math.tan(Math.PI * 25 / 180) / (VIEW3.dist * Math.max(1, 0.9 * Math.max(1, cam.H) / Math.max(1, cam.W)));
  function saveView3() { try { localStorage.setItem('ouro.v3.cam3', JSON.stringify({ pitch: view3.pitch, zoom: cam.zoom })); } catch (_) { /* приватный режим */ } }
  // Камера вращается с зажатым Ctrl (слово пользователя: «контрл, так как кнопки альт нет на макбуках») или правой кнопкой мыши:
  // на Mac Ctrl + щелчок и есть правая кнопка, а с Ctrl + W в ручном полёте браузер закрывает вкладку.
  const turning = e => !!e && (e.ctrlKey || e.button === 2 || (e.buttons & 2) !== 0);
  function drag3(dx, dy, e) {
    if (turning(e) || combatOn()) {
      view3.off -= dx * 0.006; view3.pitch = Math.max(VIEW3.min, Math.min(VIEW3.max, view3.pitch + dy * 0.005)); view3.hold = true; saveView3();
    } else {                                          // обзор: мир едет за курсором
      const y = view3.base + view3.off, k = dy / Math.max(0.25, Math.sin(view3.pitch));
      cam.x += (Math.sin(y) * dx + Math.cos(y) * k) / cam.zoom; cam.y += (-Math.cos(y) * dx + Math.sin(y) * k) / cam.zoom; cam.clampPan();
    }
    return true;
  }
  cvs.addEventListener('contextmenu', e => { if (v3) e.preventDefault(); });
  cvs.addEventListener('wheel', () => { if (v3) saveView3(); }, { passive: true });
  function setView3(on) { v3 = on && !!S3; $('view3d').style.display = v3 ? 'block' : 'none'; lastScale = ''; }
  function homeView3() { view3.off = 0; view3.pitch = VIEW3.pitch; cam.zoomGoal = zoom3(); saveView3(); }   // вид по умолчанию — «Корабль»
  const ME_PX = 44;   // корабль игрока на экране не мельче
  const CAM_WAR = { turn: 0.6, gain: 0.9 };   // доворот камеры в бою: предел, рад/с, и доля угла в секунду (ДОПУЩЕНИЕ)
  const CAM_KEY = { turn: 0.8, tilt: 0.5, soft: 4 };   // рад/с: вращение и наклон камеры клавишами (ДОПУЩЕНИЕ)
  const CAM_TURN = 1.4;   // рад/с (80° в секунду): быстрее камера не поворачивается — сход с орбиты без рывка (ДОПУЩЕНИЕ)
  // КУРС КАМЕРЫ (слово пользователя 2026-12-22: «камера повёрнута по курсу; когда корабль разворачивается на торможение, камера всё равно по курсу»; «при
  // вращении вокруг планеты, при выходе на орбиту камеру не вращать, пока корабль не сойдёт с орбиты»): куда корабль ЛЕТИТ, а не куда смотрит нос.
  // null — камера стоит, как стояла: орбита, посадка, взлёт, стоянка и последний участок подлёта (там курс круто загибается на орбиту).
  const CAM_AIM = 5;   // ДОПУЩЕНИЕ: скорость кружения на орбите около 2 ед./с, полёта — десятки
  // Рейс — то, что меняется с каждым новым приказом лететь; null — стоянка, дрейф и ручной режим.
  const trip3 = () => { const s = ship; return !['flying', 'coast', 'warpout'].includes(s.state) ? null : s.eco || s.warp || (s.target && s.target.follow) || s.target || s.planet || s.state; };
  function course3() {
    const s = ship, st = s.state;
    // КАМЕРА — ПО НОСУ КОРАБЛЯ (слово пользователя 2026-12-27: «привязку камеры делай по носу корабля; если игрок крутит камеру вручную, возврат камеры по носу
    // корабля делай только по нажатию пробела»): в полёте и в бою курс камеры — нос (heading); поворот игрока (view3.off) держится до Пробела (camBack).
    if (['manual', 'flying', 'coast', 'adrift', 'warpout', 'mstop'].includes(st)) return s.heading ?? null;
    if (!['flying', 'coast', 'adrift', 'warpout', 'mstop'].includes(st)) return null;
    const G = st === 'flying' ? (s.planet ? planetPos(s.planet, simT) : s.target) : null;
    if (!G) return Math.hypot(s.vx, s.vy) > 1 ? Math.atan2(s.vy, s.vx) : null;
    const dx = G.x - s.x, dy = G.y - s.y, d = Math.hypot(dx, dy); if (d < (s.planet ? s.planet.orbitR * 4 : 20)) return null;
    const pv = s.planet ? planetVel(s.planet, simT) : { x: 0, y: 0 }, vx = s.vx - pv.x, vy = s.vy - pv.y, v = Math.hypot(vx, vy);   // скорость относительно цели
    // Курс — куда корабль ДВИЖЕТСЯ. Цель подмешана весом CAM_AIM ед./с: она решает, только пока скорость мала (сход с орбиты, разворот через ноль).
    // Прежде корабль, летящий мимо новой цели, показывался боком и задом: камера смотрела на цель, пока он не гасил старую скорость (проверка: 138° 13 секунд).
    return Math.atan2(vy + dy / d * CAM_AIM, vx + dx / d * CAM_AIM);
  }
  function stepView3(dt) {
    // Клавиши камеры (js/keys.js, режим полёта): против часовой — если смотреть сверху, как на плоской карте (ось y вниз).
    const kr = (camKeys.camR ? 1 : 0) - (camKeys.camL ? 1 : 0), kp = (camKeys.camUp ? 1 : 0) - (camKeys.camDown ? 1 : 0);
    // Плавно (слово пользователя 2026-12-23: «слишком сильный заворот, сделай плавнее»): скорость набирается и гаснет, а не включается рывком.
    const ks = 1 - Math.exp(-CAM_KEY.soft * dt), ease = (v, to) => { const n = v + (to - v) * ks; return !to && Math.abs(n) < 0.004 ? 0 : n; };
    view3.vr = ease(view3.vr || 0, kr * CAM_KEY.turn); view3.vp = ease(view3.vp || 0, kp * CAM_KEY.tilt);
    if (view3.vr) { view3.off += view3.vr * dt; view3.hold = true; }
    if (view3.vp) view3.pitch = Math.max(VIEW3.min, Math.min(VIEW3.max, view3.pitch + view3.vp * dt));
    // Подъём над планетой на стоянке — плавно, чтобы приход на орбиту и уход с неё были без скачка.
    const D = shipDesign(World.active()), pk = ship.planet && ['orbit', 'landing', 'landed', 'takeoff'].includes(ship.state) && !ship.planet.sector;
    const need = pk ? Math.max(0, parkH(ship.planet, ship.planet.orbitR, S3.shipLen(D)) - Scene3D.shipHeight(D)) : 0;
    view3.lift = view3.lift == null ? need : view3.lift + (need - view3.lift) * (1 - Math.exp(-3 * dt));
    // За кораблём камера держится жёстко (на скорости света отставание — тысячи единиц); при возврате к нему сдвиг гаснет плавно.
    // НОВЫЙ РЕЙС — СНОВА ПО КУРСУ (слово пользователя 2026-12-23: «камера смотрит не по курсу»): поворот игрока, сделанный раньше, переходит в курс камеры
    // без рывка, и она доворачивается сама. В пути повернуть можно — поворот держится до следующего приказа.
    view3.trip = trip3();   // поворот игрока на новом рейсе не сбрасывается — только Пробелом (camBack)
    if (cam.follow) {
      if (!view3.was) { view3.dx = cam.x - ship.x; view3.dy = cam.y - ship.y; }
      const k = Math.exp(-5 * dt); view3.dx *= k; view3.dy *= k; cam.x = ship.x + view3.dx; cam.y = ship.y + view3.dy;
      // на орбите и стоянке камера не вращается и после ручного поворота (слово пользователя 2026-12-30: «убери кручение камеры, когда корабль крутится на орбите
      // планеты, пока он не полетит куда-то»): нос там кружит с орбитой — камера за ним крутилась
      const parked = ['orbit', 'landed', 'landing', 'takeoff'].includes(ship.state);
      const go = parked ? null : view3.hold ? ship.heading : course3(), d = go == null ? 0 : Math.atan2(Math.sin(go - view3.base), Math.cos(go - view3.base));
      // В бою камера идёт за тягой мягче: W и D вместе или порознь меняют направление тяги сразу на 45…90°, и прежний доворот был рывком.
      const war = ship.state === 'manual', want = war ? Math.max(-CAM_WAR.turn, Math.min(CAM_WAR.turn, d * CAM_WAR.gain)) : 0;
      view3.wr = war ? (view3.wr || 0) + (want - (view3.wr || 0)) * (1 - Math.exp(-CAM_KEY.soft * dt)) : 0;
      view3.base += war ? view3.wr * dt : Math.max(-CAM_TURN * dt, Math.min(CAM_TURN * dt, d * Math.min(1, dt * 1.8)));
    }
    view3.was = cam.follow;
  }
  // ПРОБЕЛ — ОБЫЧНЫЙ ВИД (слово пользователя 2026-12-30: «пробел должен возвращать к нормальному масштабу и привязке камеры как в режиме боя, так и в режиме
  // полёта; так же, как в режиме боя, ручной поворот камеры фиксирует её относительно корабля до нажатия пробела»): поворот и наклон игрока снять, камера —
  // за нос корабля со слежением, масштаб — обычный: в бою боевой (combatView), в полёте — вид «Корабль» (homeView3). Ручной поворот (view3.hold) до Пробела
  // держит камеру относительно носа корабля и на орбите, и на стоянке (без него там камера стоит, курса нет — course3).
  // ЛЕТЕТЬ И СЕСТЬ НА ВЫДЕЛЕННОЕ (Пробел; слово пользователя 2026-12-31: «пробел очень удобно для полёта»): окно цели открыто — станция: долететь и пристыковаться,
  // корабль — следовать, точка — лететь; карточка тела — где можно сесть или добывать — долететь и сразу сесть (как «Лететь и сесть»), иначе — «Быстро» к телу.
  function flyLandSel() {
    if (pt && pt.target) { const T = pt.target;
      if (T.planet && T.planet.station) { if (!$('pt-land').hidden) $('pt-land').click(); else if (!$('pt-dock').hidden) $('pt-dock').click(); return; }
      if (!$('pt-fly').disabled) $('pt-fly').click(); return; }
    if (selected) { if (!$('b-mine').hidden) { $('b-mine').click(); return; } if (!$('b-fly').hidden && !$('b-fly').disabled) { $('b-fly').click(); return; }
      if (ship.planet === selected && ship.state === 'orbit') { startLanding(); return; } }
    say('Пробел — лететь и сесть: сначала выделите планету, станцию или корабль');
  }
  function camBack() { view3.hold = false; view3.off = 0; if (!cam.follow) setFollow(true);
    if (v3) { view3.pitch = VIEW3.pitch; if (combatOn()) combatView(); else cam.zoomGoal = zoom3(); saveView3(); } }
  const placeCam3 = () => S3.setView(cam.x, cam.y, shipH(), view3.base + view3.off, view3.pitch, cam.zoom);
  const shipH = () => shipPose().h;
  // Севший на планету, луну, астероид или пристыкованный к станции корабль на карте не рисуется (слово пользователя 2026-12-22). В секторе поля — виден.
  const onGround = (st, p) => !!(st && p && !p.sector);
  // СТОЯНКА У ТЕЛА: высота, с которой корабль длиной len (как он виден на экране) стоит НАД диском планеты, а не поперёк него
  // (вид по умолчанию: наклон VIEW3.pitch), d — расстояние от центра тела.
  const parkH = (p, d, len) => ((p.station ? stationR3(p) : p.r) + len / 2 + 1 + Math.sin(VIEW3.pitch) * d) / Math.cos(VIEW3.pitch);
  // ВИД КОРАБЛЯ ПО МАСШТАБУ (слово пользователя 2026-12-30: «нужно приводить размеры к одному значению, не меняющемуся от масштаба карты, просто при высоком
  // отдалении камеры обозначение корабля становится условным (символ и ещё мельче точка с подписью); это касается и чужих кораблей»): корпус — всегда в
  // настоящий размер (прежде корабль мельче ME_PX / SHIP_MIN_PX раздувался до них — размер на карте зависел от масштаба); корпус на экране короче
  // SHIP_HULL_PX — условный символ (стрелка по курсу), короче SHIP_DOT_PX — точка с подписью. Свой корабль, корабли NPC, других игроков, боя, остовы — одно правило.
  const SHIP_HULL_PX = 14, SHIP_DOT_PX = 4;
  const shipPx = (d, x, y, h) => d ? (v3 ? S3.shipLen(d) : Scene3D.hullLen(d)) * kAt(x, y, h) : 0;   // длина корпуса на экране, px
  const shipLod = px => px >= SHIP_HULL_PX ? 'hull' : px >= SHIP_DOT_PX ? 'sym' : 'dot';
  function shipSign(sx, sy, ang, lod, color, label) {
    ctx.save();
    if (lod === 'sym') { ctx.translate(sx, sy); ctx.rotate(ang); ctx.fillStyle = color; ctx.strokeStyle = 'rgba(0,0,0,0.65)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(7, 0); ctx.lineTo(-5, -4.5); ctx.lineTo(-2.5, 0); ctx.lineTo(-5, 4.5); ctx.closePath(); ctx.fill(); ctx.stroke(); }
    else { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(sx, sy, 2.3, 0, Math.PI * 2); ctx.fill();
      if (label) { ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = 'rgba(220,230,255,0.85)'; ctx.fillText(label, sx + 5, sy); } }
    ctx.restore();
  }
  // Где рисовать корабль у тела p: стоянка — на своём слое; посадка — спуск на верх планеты, стыковка — к станции (слой тел).
  function poseAt(x, y, h, p, k) {
    if (!p || !(k > 0)) return { x, y, h };
    const c = planetPos(p, simT), s = p.sector ? 1 : p.station ? 1 - k : 1 - 0.55 * k, X = c.x + (x - c.x) * s, Y = c.y + (y - c.y) * s, d = Math.hypot(X - c.x, Y - c.y);
    const top = p.sector ? 1.5 : p.station ? stationR3(p) * 0.5 : Math.sqrt(Math.max(0, p.r * p.r - d * d)) + 0.2;
    return { x: X, y: Y, h: h + (top - h) * k };
  }
  function shipPose() {
    const k = ship.state === 'landed' ? 1 : ship.state === 'landing' ? smooth(ship.anim) : ship.state === 'takeoff' ? 1 - smooth(ship.anim) : 0;
    return poseAt(ship.x, ship.y, Scene3D.shipHeight(shipDesign(World.active())) + (view3.lift || 0) + (ship.dodge || 0), ship.planet, k);
  }
  const toScreen = (x, y, h) => v3 ? S3.project(x, y, h) : cam.toScreen(x, y);
  const toWorld = (sx, sy, h) => v3 ? S3.ground(sx, sy, h) : cam.toWorld(sx, sy);
  const kAt = (x, y, h) => v3 ? S3.scaleAt(x, y, h) : cam.zoom;                       // пикселей на мировую единицу в этой точке
  const meOnScreen = () => { if (!v3) return toScreen(ship.x, ship.y); const p = shipPose(); return toScreen(p.x, p.y, p.h); };
  const lineH = () => v3 ? shipH() : 0;                                                 // линии корабля (след, курс, дуги) — на его слое
  const scrAng = (x, y, a, h) => { if (!v3) return a; const d = 2, p = toScreen(x, y, h), q = toScreen(x + Math.cos(a) * d, y + Math.sin(a) * d, h); return Math.atan2(q.y - p.y, q.x - p.x); };
  // Путь по точкам мира; кусок за спиной камеры пропускается.
  function polyPath(pts, h) {
    ctx.beginPath(); let on = false;
    for (const p of pts) { const s = toScreen(p.x, p.y, h); if (s.behind) { on = false; continue; } on ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); on = true; }
  }
  // Окружность или дуга мира радиуса R (мировые ед.): на карте — дуга, в 3D — ломаная в перспективе.
  function ringPath(x, y, R, h, a0 = 0, a1 = Math.PI * 2) {
    if (!v3) { const s = toScreen(x, y); ctx.beginPath(); ctx.arc(s.x, s.y, R * cam.zoom, a0, a1); return; }
    const n = Math.max(12, Math.ceil((a1 - a0) / 0.03)), pts = [];
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push({ x: x + Math.cos(a) * R, y: y + Math.sin(a) * R }); }
    polyPath(pts, h);
  }
  let bgStars = [], belt = [], nebula = [], nebSky = null;

  // ---------- Мир ----------
  // Планета — по орбите вокруг звезды, луна — вокруг своей планеты (gen.js bodyPos/bodyVel).
  function planetPos(p, t) { return bodyPos(sys, p, t); }
  function planetVel(p, t) { return bodyVel(sys, p, t); }

  function loadSystem(gstar) {
    sys = generateSystem(gstar);
    bhParticles = null; planetFlows = null;
    simT = sysClock();   // общее время системы (data.js): планеты и стоянки NPC у всех игроков на одних местах
    selected = null;
    const rng = mulberry32(gstar.seed ^ 0x9e3779b9);
    bgStars = Array.from({ length: 450 }, () => ({
      x: rng(), y: rng(), s: rng() * 1.3 + 0.2, a: rng() * 0.7 + 0.2,
    }));
    // Камни — у КАЖДОГО поля (их бывает несколько, ТЗ §5.10). Первое поле берёт прежние броски rng,
    // остальные — свой поток, чтобы фон и камни первого не сдвинулись.
    belt = Scene3D.makeBelt(sys, gstar, rng);   // камни полей — общая сборка (scene3d.js): тот же поток rng, что был здесь
    const palette = ['#7a4cff', '#ff4f9a', '#3fb6ff', '#5fffc0'];
    nebula = sys.star.type.key !== 'nebula' ? [] : Array.from({ length: 16 }, () => {
      const ang = rng() * Math.PI * 2, d = Math.sqrt(rng()) * sys.radius * 1.2;
      return { x: Math.cos(ang) * d, y: Math.sin(ang) * d, r: sys.radius * (0.25 + rng() * 0.45),
        color: palette[Math.floor(rng() * palette.length)], a: 0.08 + rng() * 0.1 };
    });
    nebSky = paintNebulaSky(gstar, 'flat');   // своим rng от звезды — броски выше не сдвигаются; 3D-купол — Scene3D.load
    // Корабль стартует на орбите случайной планеты, где можно сесть.
    const landable = sys.planets.filter(p => PLANET_TYPES[p.type].landable);
    // Корабль — там, где его оставили (World.ship), иначе на орбите случайной планеты, где можно сесть.
    const saved = World.ship();
    const pick = landable.length ? landable[Math.floor(rng() * landable.length)] : sys.planets[0];
    const home = (saved && sysBody(sys, saved.planet)) || pick || null;   // у точки интереса без тел (врата, карлик, пустая станция) — открытый космос
    const startLanded = !!(home && saved && saved.landed && (home.station || (PLANET_TYPES[home.type] || {}).landable));
    const pp = home ? planetPos(home, simT) : { x: 3 * AU, y: 0 };
    ship = {
      x: pp.x + (home ? home.orbitR : 0), y: pp.y, vx: 0, vy: 0, heading: -Math.PI / 2,
      state: !home ? 'idle' : startLanded ? 'landed' : 'orbit', planet: home, target: null, orbitAng: 0, orbitRad: home ? home.orbitR : 0,
      anim: 0, thrust: false, trail: [], pending: null, eco: null,
      maxSpeed: SHIP_LIGHT, ...shipFromDesign(),
    };
    // Запрет после попадания (ТЗ §5.5) живёт у корабля флота в настоящих миллисекундах, а экран
    // считает свои секунды от нуля: переносим ОСТАТОК, чтобы уход на карту и обратно его не снимал.
    // ВЕРНУЛИСЬ ИЗНУТРИ КОРАБЛЯ (goInside): в открытом космосе — та же точка, скорость и курс; движется — по инерции (adrift), стоял — стоит
    { const a = World.active(), sp = a && a.space;
      if (sp && sp.star === gstar.id && !(saved && saved.planet != null)) {
        Object.assign(ship, { x: sp.x, y: sp.y, vx: sp.vx, vy: sp.vy, heading: sp.heading, planet: null, target: null, orbitAng: 0 });
        ship.state = Math.hypot(sp.vx, sp.vy) > 1 ? 'adrift' : 'idle';
        if (sp.to) resumeTo = sp;   // приказ автопилота — продолжить после загрузки (ниже, когда камера на месте)
      }
      if (a) delete a.space; }
    const left = World.hitLeft();
    if (left > 0) ship.hitT = simT - (COMBAT_LOCK_T - left);
    selected = home;
    if (gstar.poi && World.poiLearn) { World.poiLearn('seen', gstar.id); if (gstar.poi === 'gate') World.poiLearn('gate', gstar.id); }   // точка интереса узнана; код врат — «посетив их»
    if (gstar.poi === 'ruin' && World.poiLearn) World.poiLearn('beacon', gstar.id);   // станция, куда долетели, видна; код следующей — «Получить данные» на станции

    if (S3) S3.load(sys, belt, nebula);
    if (v3) {                                    // 3D: сразу за кораблём; наклон и расстояние — какие оставил игрок, поворот не хранится
      cam.follow = true; cam.x = ship.x; cam.y = ship.y; cam.zoomGoal = 0; view3.base = ship.heading; cam.zoom = zoom3();
      try { const c = JSON.parse(localStorage.getItem('ouro.v3.cam3') || 'null'); if (c && isFinite(c.pitch) && c.zoom > 0) { view3.pitch = c.pitch; cam.zoom = c.zoom; } } catch (_) { /* приватный режим */ }
      placeCam3();
    } else {
      fitCamera();
      cam.follow = false; // после прыжка — обзор всей системы; «Корабль» включает слежение
    }
    $('h-ship').textContent = shipStatus();
    renderHud();
    renderCard(true);
    if (resumeTo) { const sp = resumeTo; resumeTo = null; const P = sp.to.planet != null ? sysBody(sys, sp.to.planet) : null;
      try { orderFlyTo(P ? { planet: P } : { x: sp.to.x, y: sp.to.y }, sp.mode || 'fast'); } catch (e) { console.error('продолжение полёта', e); } }
  }
  let resumeTo = null;

  // Корабль игрока — дизайн из конструктора: разгон, запас Δv, имя.
  function cargoNote() {
    const sh = World.active(), t = Ship.cargoMass(sh), k = Ship.flightK(sh);
    return t >= 1 ? ' · груз ' + Math.round(t).toLocaleString('ru') + ' т — разгон ×' + k.toFixed(2).replace('.', ',') : '';
  }
  // С ГРУЗОМ: ускорение и запас Δv — с учётом массы трюма (flightStats, colony.js).
  function shipFromDesign() {
    const d = shipDesign(World.active()), st = flightStats(d, World.active());
    const fuelMax = st.dv, frac = World.fuel();
    const a = World.active(), mass = (a.hullT || st.mass || 0) + Ship.cargoMass(a) + (a.towT || 0);   // масса с грузом и тросом — инерция поворота
    return { design: d.name, stats: st, accel: st.accel, fuelMax, idleDv: st.idleDv || 0, fuel: isFinite(fuelMax) ? fuelMax * frac : Infinity,
      turnW: turnRateOf(st.accel), turnSpin: turnSpinOf(mass) };
  }

  // Масса корпуса стала известна (heartbeat загрузил таблицу) — пересчитать разгон с грузом.
  addEventListener('ouro:hull', () => { if (ship) Object.assign(ship, shipFromDesign()); renderCard(true); });

  // ---------- Камера ----------
  function fitCamera() {
    cam.zoom = (Math.min(cam.W, cam.H) * 0.46) / sys.radius;
    cam.x = 0; cam.y = 0; cam.zoomGoal = 0;
  }

  // ---------- Корабль ----------
  // Вспышки сверхсветового скачка (мировые координаты): out — уход в скачок, иначе выход из него.
  const flashes = [], FLASH_T = 0.7;
  // АНИМАЦИИ ПЕРЕХОДА (решение пользователя 2026-12-13): скачок — «от разгона до световой скорости как вытягивание
  // корабля в линию и его исчезновение»; телепорт — «как возмущение пространства и растворение корабля». Идут по
  // НАСТОЯЩЕМУ времени (performance.now), а не по времени игры: ускорение игры не должно их проглатывать.
  // kind: 'out'/'in' — скачок, 'tpout'/'tpin' — телепорт; follow — эффект привязан к кораблю (выход: корабль уже летит).
  const jumpFx = [];
  const FX_T = { out: 0.8, in: 0.7, tpout: 1.8, tpin: 1.6 };
  function addFx(kind, x, y, h, opts) {
    const f = Object.assign({ kind, x, y, h, t0: performance.now(), T: FX_T[kind] }, opts || {});
    if (kind === 'tpout' || kind === 'tpin') {   // частицы растворения: точки корпуса, разлёт наружу с завихрением
      const rnd = mulberry32((Math.random() * 1e9) | 0);
      f.parts = Array.from({ length: 90 }, () => {
        const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd());
        return { x: Math.cos(a) * r, y: Math.sin(a) * r * 0.45, d: 0.1 + rnd() * 0.45, sp: 0.6 + rnd() * 1.4, sw: (rnd() - 0.5) * 3 };
      });
    }
    jumpFx.push(f);
    return f;
  }
  const fxU = f => (performance.now() - f.t0) / 1000 / f.T;
  let veilUntil = 0;   // корабль скрыт и между уходом и выходом (показ __dbg().fx)
  const shipVeiled = () => performance.now() < veilUntil || jumpFx.some(f => f.veil && fxU(f) < 1);
  // Угловая скорость корабля на орбите парковки, рад/с: виток ≈ 30 с (было 0,9 — виток за 7 с,
  // пользователь: «крутится очень быстро»). Орбита парковки условная, не по Кеплеру.
  const DEPART_TOL = 0.15;     // рад (~9°): допуск «скорость кружения смотрит на цель» при сходе с орбиты
  const PARK_ORBIT_W = 0.2 / ORBIT_SLOW;   // кружение у планеты медленнее в ORBIT_SLOW раз (data.js), как планеты и луны
  // Уход с орбиты и захват на орбиту — плавные (пользователь: «корабль как останавливается и
  // начинает лететь»): настоящий импульс длится доли секунды, но орбита парковки нарисована в
  // тысячи раз крупнее настоящей, и мгновенная смена скорости выглядит остановкой. За ESC_T с
  // скорость корабля переходит от кружения вокруг планеты к скорости дуги (и обратно у цели).
  const ESC_T = 1.5, CAP_T = 1.5;
  const smooth = k => k * k * (3 - 2 * k);
  const ORBIT_W_ACC = 0.25; // рад/с² — предел изменения угловой скорости кружения
  const shipPlanetBusy = () => ['landing', 'landed', 'takeoff'].includes(ship.state);

  // ---------- Приказ «лететь» ----------
  // Два режима (выбор пользователя): 'fast' — тяга всё время, разгон до скорости света и скачок;
  // 'eco' — короткий импульс, дальше по инерции по дуге под притяжением звезды (orbit.js planEco),
  // с ожиданием окна старта и гравманёвром, если он выгоднее. Разгон и топливо — у корабля игрока
  // (конструктор, ships.js shipStats): топливо — запас Δv; Infinity — двигатели кормит реактор.
  let flightMode = (() => { try { return localStorage.getItem('ouro.v3.mode') || 'eco'; } catch (_) { return 'eco'; } })();
  let notice = '', noticeT = 0; // короткое сообщение в строке состояния (нет топлива и т. п.)
  const say = msg => { notice = msg; noticeT = 4; };
  const orbitWorld = () => ({ mu: MU_SUN * sys.star.mass, excl: sys.star.excl, planets: sys.planets, pos: planetPos, vel: planetVel });
  const ecoStart = () => ship.state === 'orbit' ? { planet: ship.planet }
    : { x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy, moving: ship.state !== 'idle' };

  // SOS И ТРОС (слово пользователя 2026-12-13): без жизнеобеспечения корабль стоит и ждёт помощи; корабль на тросе
  // летит только вместе с ремонтником.
  function sosBlock() {
    const a = World.active();
    if (Ship.sosOf(a)) { say('SOS: жизнеобеспечение кончилось — корабль стоит. Нужна пища: колония или ремонтный корабль'); return true; }
    if (a && a.towedBy) { say('Корабль на тросе у ремонтника — летит вместе с ним'); return true; }
    return false;
  }
  function orderFlyTo(target, mode = flightMode, opts = {}) {
    if (sosBlock()) return;
    ship.jumpIn = false; ship.cruise = null;
    if (!opts.keepAfter) ship.after = null;   // «после прилёта — добывать» держится только через взлёт и ожидание курса
    if (!opts.tp) ship.tp = null;   // новый приказ отменяет ожидание телепорта
    // target: {planet} или {x, y}
    if (ship.state === 'landed') { ship.pending = { target, mode, slow: opts.slow }; startTakeoff(); return; }
    if (ship.state === 'landing' || ship.state === 'takeoff') { ship.pending = { target, mode, slow: opts.slow }; return; }
    if (target.planet && ship.state === 'orbit' && ship.planet === target.planet) return;
    if (mode === 'eco') {
      ship.depart = null;
      // Экономно = 1/10 топлива быстрого полёта к той же цели (ECO_FUEL_SHARE), самой быстрой дугой.
      const plan = planEco(orbitWorld(), ecoStart(), target, simT, { dvCap: estimateFast(target).fuel * ecoShare() });
      if (!plan) { say('Дугу к цели не найти — попробуйте быстрый режим'); return; }
      if (plan.dv > ship.fuel) { say(`Не хватит топлива: нужно ${fmtDv(plan.dv)}, есть ${fmtDv(ship.fuel)}`); return; }
      plan.target = target; plan.leg = 0; plan.phase = 'wait'; plan.nextFix = 0;
      setArrivalOffset(plan);
      ship.eco = plan;
      if (ship.state !== 'orbit' && ship.state !== 'idle') launchEco(); // в полёте — сразу
    } else {
      if (!(ship.accel > 0)) { say('У корабля нет двигателей — лететь нечем'); return; }
      const est = estimateFast(target);
      if (est.fuel > ship.fuel) { say(`Не хватит топлива: нужно ${fmtDv(est.fuel)}, есть ${fmtDv(ship.fuel)}`); return; }
      ship.eco = null;
      // СХОД С ОРБИТЫ НА КУРСЕ (слово пользователя 2026-12-19: «у корабля, который вращается по орбите планеты, стартовая скорость не
      // нулевая — он может дождаться поворота в нужную сторону и сойти с орбиты с унаследованной скоростью вращения»): с орбиты корабль
      // ждёт точки, где скорость кружения смотрит на цель (DEPART_TOL), и уходит оттуда (opts.now — уже дождался).
      // ТОЛЬКО НА СКОРОСТИ ДО ПОЛОВИНЫ (opts.slow; слово пользователя 2026-12-22: «при режиме быстро и более половины скорости стартовать сразу… в этих режимах
      // не экономим топливо, а стремимся к более быстрому старту»).
      if (ship.state === 'orbit' && opts.slow && !opts.now) { ship.depart = { target }; say('Ждём выхода на курс — корабль сойдёт с орбиты, когда скорость кружения повернётся к цели'); renderCard(true); return; }
      ship.depart = null;
      ship.state = 'flying';
      World.setShip(null);
      ship.planet = target.planet || null;
      ship.target = target.planet ? null : { x: target.x, y: target.y, follow: target.follow };   // follow — погоня за кораблём NPC
    }
    setFollow(true);
    // Камера отъезжает, чтобы в кадре были и корабль, и цель (у дуги — вся дуга).
    const pts = ship.eco ? ship.eco.path : [target.planet ? planetPos(target.planet, simT) : target];
    let far = 1;
    for (const p of pts) far = Math.max(far, Math.hypot(p.x - ship.x, p.y - ship.y));
    if (cam.follow && !v3) cam.zoomGoal = Math.min(cam.zoom, (Math.min(cam.W, cam.H) * 0.42) / far);
    renderCard(true);
  }
  // Под обстрелом корабль не садится и не уходит из системы: 5 секунд после последнего попадания
  // (COMBAT_LOCK_T, ТЗ §5.5). Остаток запрета спрашиваем у Combat — второго места с этим правилом нет.
  // ПО КОРАБЛЮ ПОПАЛИ — одна точка входа: отмечает время и на экране, и в сохраняемом состоянии.
  // Боя в игре ещё нет, поэтому зовёт её пока только отладка (__dbg().hit()).
  function takeHit() {
    Combat.hit(ship, simT);
    World.setHitAt(Date.now());
  }
  function combatLocked(what) {
    const left = Combat.lockLeft(ship, simT);
    if (left > 0) say(`Под обстрелом: ${what} через ${left < 1 ? left.toFixed(1) : Math.ceil(left)} с`);
    return left > 0;
  }
  function startLanding() {
    if (ship.state === 'landed' && ship.planet.sector) {      // в секторе: снова встать на добычу
      const me = World.active(); Ship.park(me, ship.planet.sectorNo, 0, Date.now()); World.save(); renderCard(true); return;
    }
    ship.depart = null;   // посадка отменяет ожидание выхода на курс
    if (ship.state !== 'orbit' || !(ship.planet.station || (PLANET_TYPES[ship.planet.type] || {}).landable)) return;   // станция — стыковка
    if (combatLocked('посадка')) return;
    if (warLanding()) return;
    ship.eco = null;
    ship.state = 'landing'; ship.anim = 0; renderCard();
  }
  // ВОЙНА ПРИ ПОСАДКЕ (Dip, отношение −80 и ниже; слова пользователя 2026-12-31: «при посадке на планету вам будет предложено заплатить выкуп, эквивалентный
  // отношениям более чем −80, либо вступить в бой; если армии на корабле нет, корабль уничтожен; перед посадкой вывести окно, что планета вражеская»):
  // выкуп — 10 000 за пункт до −79 (Dip.ransom); бой без армии — гибель корабля (армии в игре пока нет). true — посадка ждёт ответа.
  let warOk = null;
  function warLanding() {
    if (typeof Dip === 'undefined' || !ship.planet || ship.planet.station) return false;
    const idx = ship.planet.index, o = World.planetOwner(sys.gstar.id, idx), i = o && Dip.signOfOwner(o);
    if (i == null || !Dip.bandOf(i).war || warOk === sys.gstar.id + ':' + idx) return false;
    const Z = ZODIAC[i], price = Dip.ransomOf(i), W = World.purse(), box = document.createElement('div');
    box.id = 'warbox';
    box.innerHTML = '<div class="wb-win"><h4>Планета вражеская</h4><div class="note">' + Z.sym + ' ' + Z.name + ' — отношение ' + Dip.rel(i) + ' (война). Уверены, что хотите сесть?</div>' +
      '<div class="note">Выкуп — ' + price.toLocaleString('ru') + ' крипты (10 000 за пункт до −79), у вас ' + Math.floor(W.get()).toLocaleString('ru') + '. Без выкупа — бой; армии на корабле нет — корабль будет уничтожен.</div>' +
      '<div class="wb-acts"><button data-w="pay" ' + (W.get() >= price ? '' : 'disabled') + '>Заплатить и сесть</button><button data-w="fight" class="bad">Бой</button><button data-w="no">Не садиться</button></div></div>';
    document.body.appendChild(box);
    box.addEventListener('click', e => { const b = e.target.closest('[data-w]'); if (!b) return; box.remove();
      if (b.dataset.w === 'pay') { const r = Dip.ransom(i, W); if (r.err) { say('Выкуп не прошёл: ' + r.err); return; } say('Выкуп ' + r.price.toLocaleString('ru') + ' — отношение −79'); warOk = sys.gstar.id + ':' + idx; startLanding(); return; }
      if (b.dataset.w === 'fight') { const a = World.active(); Object.assign(a, { dead: true, deadAt: Date.now(), deadWhy: 'уничтожен обороной вражеской планеты' }); World.countDown(a, World.me());
        wreckOut(a, { x: ship.x, y: ship.y, heading: ship.heading || 0 }); shipLost(a, 'бой', true); World.save(); } });
    return true;
  }
  // ВЗЛЁТ (ТЗ §6.0): время 2…6 с по тяготению, мощи двигателей и грузу, всё это время — ПОЛНАЯ тяга
  // (слово пользователя: «двигатель жжёт топливо на взлёте на полной тяге, пока не покинет планету»).
  // Луна, астероид, сектор поля, космический лифт — бесплатно. Расчёт один — takeoffSpec (ships.js).
  function takeoffOf(p) {
    const col = p && World.colony(sys.gstar.id, p.index);
    return takeoffSpec(p, ship.accel, !!(col && Colony.has(col, 'elevator')));
  }
  function startTakeoff() {
    if (ship.state !== 'landed') return;
    if (sosBlock()) return;
    { const A = typeof Law !== 'undefined' && Law.arrested(World.active()); if (A) { say('Корабль под арестом: работает на колонию ещё ' + Math.ceil((A.until - Date.now()) / 3600000) + ' ч'); return; } }
    { const R = World.active().refit; if (R) { if (!Colony.refitStep(World.active(), Date.now())) { say('Идёт перестройка корабля — взлёт через ' + Math.ceil((R.until - Date.now()) / 60000) + ' мин'); return; } World.save(); } }   // перестройка — корабль стоит
    const T = takeoffOf(ship.planet), cost = T.thrust * ship.accel;
    if (cost > 0 && isFinite(ship.fuelMax) && ship.fuel < cost) {
      const sh = World.active(), r = Ship.topUp(sh, 'sys');           // попробовать долить из трюма
      if (r) { World.save(); Object.assign(ship, (({ x, y }) => ({ x, y }))(ship), r === 'switched' ? shipFromDesign() : { fuel: ship.fuelMax * World.fuel() }); }
      if (ship.fuel < cost) { say(`Не хватит топлива на взлёт: нужно ${Math.ceil(cost / ship.fuelMax * 100)} % бака`); return; }
    }
    ship.takeoffT = T.t; ship.takeoffBurn = T.thrust > 0 ? ship.accel : 0;
    ship.state = 'takeoff'; ship.anim = 0; renderCard();
  }
  const fmtDv = dv => `${(dv * KMS_PER_UNIT).toFixed(dv * KMS_PER_UNIT < 100 ? 1 : 0).replace('.', ',')} км/с`;
  function useFuel(dv) {
    if (!isFinite(ship.fuelMax)) return;
    ship.fuel = Math.max(0, ship.fuel - dv); World.setFuel(ship.fuelMax ? ship.fuel / ship.fuelMax : 0);
    // Бак опустел — подпитка батареями из трюма, автоматом и в ручном полёте (Ship.topUp). Сменилось
    // топливо — разгон и запас пересчитываются под него.
    if (ship.fuel <= 0.05 * ship.fuelMax) {
      const sh = World.active(), r = Ship.topUp(sh, 'sys');
      if (r) {
        World.save();
        const keep = { x: ship.x, y: ship.y };
        if (r === 'switched') Object.assign(ship, shipFromDesign());
        else ship.fuel = ship.fuelMax * World.fuel();
        Object.assign(ship, keep);
        say('Бак долит из трюма: ' + FUEL[Ship.fuelKeyOf(sh)].name.toLowerCase());
      }
    }
  }

  // ПОЛЁТ — ЯДРО ИГРЫ (js/flight.js, План «Ядро игры», шаг 6): обход звезды, гравитация, шаг автопилота и прикидка быстрого полёта считает
  // Flight тем же кодом; экран даёт ему мир полёта — систему, положения и скорости тел, цель-погоню, кружение у планеты, предел гравитации.
  function flightW() { return { sys, pos: planetPos, vel: planetVel, track: npcTrack, parkW: PARK_ORBIT_W, capAccel: ship.accel }; }
  function avoidStar(fx, fy, tx, ty) { return Flight.avoidStar(flightW(), fx, fy, tx, ty); }
  function gravityAt(x, y, t) { return Flight.gravityAt(flightW(), x, y, t); }
  function flightStep(f, t, dt) { return Flight.step(flightW(), f, t, dt); }
  // Прикидка быстрого полёта тем же шагом: время и топливо. cruise — потолок скорости, peak — наибольшая скорость в пути.
  function estimateFast(target, cruise) { return Flight.estimate(flightW(), ship, target, cruise, simT); }
  const AP_TAU = Flight.AP_TAU, AP_ALIGN = Flight.AP_ALIGN;

  // ---------- Экономный полёт по дуге ----------
  // Конец текущего участка дуги: планета (её место в момент tb) или точка.
  // Конец дуги к планете — не её центр, а точка орбиты парковки со стороны подлёта (endOff):
  // планета нарисована в тысячи раз крупнее настоящей, и в центр корабль влетел бы сквозь диск,
  // а в орбиту парковки входил бы задолго до встречи.
  function legEnd(L) {
    if (!L.end) return L.r2;
    const p = planetPos(L.end, L.tb);
    return L.endOff ? { x: p.x + L.endOff.x, y: p.y + L.endOff.y } : p;
  }
  function setArrivalOffset(e) {
    const L = e.legs[e.legs.length - 1];
    if (!L.end || !L.v2) return;
    const pv = planetVel(L.end, L.tb), vx = L.v2.x - pv.x, vy = L.v2.y - pv.y, v = Math.hypot(vx, vy) || 1;
    L.endOff = { x: -vx / v * L.end.orbitR, y: -vy / v * L.end.orbitR }; // откуда корабль приходит к планете
  }
  // Старт: импульс с низкой орбиты (Δv с выигрышем Оберта — уже в плане) или из точки.
  // Дугу пересчитываем от настоящего места корабля (он на орбите парковки, не в центре планеты).
  function launchEco() {
    const e = ship.eco, L = e.legs[0];
    const tof = Math.max(0.5, L.tb - simT);
    const sol = lambert({ x: ship.x, y: ship.y }, legEnd(L), tof, MU_SUN * sys.star.mass, L.short);
    const v = sol ? sol.v1 : L.v1;
    e.esc = { t: 0, v0: { x: ship.vx, y: ship.vy }, v1: { x: v.x, y: v.y } }; // скорость сменится плавно (updateCoast)
    useFuel(e.dvDep);
    e.phase = 'coast'; e.nextFix = simT + 2;
    ship.state = 'coast'; ship.planet = null; ship.target = null;
    World.setShip(null);
    ship.burnT = 0.6; ship.heading = Math.atan2(v.y, v.x);
    renderCard(true);
  }
  // Полёт по инерции + коррекции: раз в 2 с дуга до конца участка пересчитывается от текущего
  // места, разница скоростей — маленький импульс (тоже топливо). Конец участка — гравманёвр или прибытие.
  function updateCoast(dt) {
    const s = ship, e = s.eco, L = e.legs[e.leg], mu = MU_SUN * sys.star.mass;
    if (e.esc) { // уход с орбиты: скорость от кружения к скорости дуги
      e.esc.t += dt;
      const k = smooth(Math.min(1, e.esc.t / ESC_T));
      s.vx = e.esc.v0.x + (e.esc.v1.x - e.esc.v0.x) * k; s.vy = e.esc.v0.y + (e.esc.v1.y - e.esc.v0.y) * k;
      s.x += s.vx * dt; s.y += s.vy * dt;
      turnTo(Math.atan2(s.vy, s.vx), dt, 2);
      // Дальше — коррекция дуги от места, где закончился переход; она — часть того же импульса
      // ухода (уже учтён в dvDep), топливо за неё не берём.
      if (e.esc.t >= ESC_T) { e.esc = null; e.nextFix = simT; e.freeFix = true; }
      return;
    }
    propagate(s, dt, mu);
    const end = legEnd(L);
    if (L.end && !L.flyby) { // прибытие к планете — захват, как только вошли в орбиту парковки
      const pp = planetPos(L.end, simT);
      // Захват — при входе в орбиту парковки, если скорость относительно планеты близка к плановой
      // (v∞ дуги): случайный ранний пролёт рядом с планетой идёт на чужой скорости, и захват на ней
      // стоил бы втрое дороже плана. Целиться в центр до конца нельзя — корабль влетит в диск планеты.
      const pv = planetVel(L.end, simT), vinf = L.v2 ? Math.hypot(L.v2.x - planetVel(L.end, L.tb).x, L.v2.y - planetVel(L.end, L.tb).y) : 0;
      const rel = Math.hypot(s.vx - pv.x, s.vy - pv.y);
      if ((Math.hypot(pp.x - s.x, pp.y - s.y) < L.end.orbitR * 1.1 && rel < vinf * 1.5 + 0.5 && simT > L.tb - 3) || simT >= L.tb) return arriveEco();
    } else if (simT >= L.tb) {
      if (L.flyby) return flybyEco();
      return arriveEco();
    }
    if (simT >= e.nextFix && L.tb - simT > 1.5) {
      e.nextFix = simT + 2;
      const sol = lambert({ x: s.x, y: s.y }, end, L.tb - simT, mu, L.short);
      if (sol) {
        const dv = Math.hypot(sol.v1.x - s.vx, sol.v1.y - s.vy);
        if (dv > 1e-6) {
          s.vx = sol.v1.x; s.vy = sol.v1.y;
          if (!e.freeFix) { useFuel(dv); e.fixDv = (e.fixDv || 0) + dv; }
        }
        e.freeFix = false;
      }
    }
    s.heading = Math.atan2(s.vy, s.vx);
  }
  // Пролёт у планеты: притяжение поворачивает скорость бесплатно (в пределах δmax), остальное —
  // двигатель (flybyDv). Дальше — следующий участок дуги.
  function flybyEco() {
    const s = ship, e = s.eco, B = e.legs[e.leg].end, next = e.legs[e.leg + 1];
    const bp = planetPos(B, simT), bv = planetVel(B, simT);
    s.x = bp.x; s.y = bp.y; // настоящая планета крошечная — мы в её центре с точностью дуги
    const sol = lambert({ x: s.x, y: s.y }, legEnd(next), Math.max(0.5, next.tb - simT), MU_SUN * sys.star.mass);
    const vout = sol ? sol.v1 : next.v1;
    const dv = flybyDv({ x: s.vx - bv.x, y: s.vy - bv.y }, { x: vout.x - bv.x, y: vout.y - bv.y }, B);
    s.vx = vout.x; s.vy = vout.y; useFuel(dv);
    flashes.push({ x: s.x, y: s.y, t: 0, out: false, sling: true });
    e.leg++; e.nextFix = simT + 2;
  }
  function arriveEco() {
    const s = ship, e = s.eco, tp = e.target.planet;
    if (tp) {
      // Захват — по плану (Оберт для v∞ дуги «центр в центр»), как и взлёт: подлёт к нарисованной
      // орбите парковки (она в тысячи раз крупнее настоящей) меняет скорость — это не физика.
      useFuel(e.dvArr);
      s.eco = null; s.burnT = 0.6;
      enterOrbit(tp);
    } else {
      useFuel(Math.hypot(s.vx, s.vy));
      s.vx = s.vy = 0; s.eco = null; s.state = 'idle'; s.burnT = 0.6; renderCard(true);
    }
  }

  // ---------- Ручная тяга: «Газ» (W) и «Тормоз» (S) ----------
  // Маршрут к цели — разгон, полёт по инерции, торможение (пользователь). «Газ» — включить двигатель
  // вдоль движения и набрать бо́льшую скорость, «Тормоз» — сбросить. Отпустили — маршрут пересчитан:
  // корабль летит к той же цели по инерции с новой скоростью (крейсерский полёт: flightStep с cruise —
  // доворачивает курс без потери скорости и тормозит, когда пора). Газ блокируется, когда пора тормозить
  // (скорость к цели — та, с которой едва успеть остановиться). Экономная дуга после газа переходит в
  // крейсерский маршрут (пересчитать дугу с набранной скоростью обычно нельзя — изогнутая дуга уводит
  // разогнанный корабль с курса). Без маршрута (орбита, дрейф) — ручной полёт по инерции. В быстром режиме
  // двигатель и так на полной тяге — газ не нужен.
  // Мощность нарастает: короткое нажатие — 10%, полная — за THR_RAMP с (секунда полной тяги — полтора
  // дня игры при ~0,6 g, +80 км/с: мгновенная полная тяга выглядела рывком).
  let throttle = 0, thrPower = 0, gasBlocked = false;
  const THR_RAMP = 2, THR_MIN = 0.1;
  // Скорость к цели крейсерского маршрута и та, с которой ещё успеть остановиться.
  function routeSpeeds(s) {
    const tp = s.planet ? planetPos(s.planet, simT) : s.target, tv = s.planet ? planetVel(s.planet, simT) : { x: 0, y: 0 };
    const d = Math.max(0, Math.hypot(tp.x - s.x, tp.y - s.y) - (s.planet ? s.planet.orbitR : 0));
    return { v: Math.hypot(s.vx - tv.x, s.vy - tv.y), safe: brakeSpeed(d, s.accel, AP_BRAKE) };
  }
  // Ручная тяга за кадр: газ — вдоль скорости (стоит — по носу), тормоз — против (до остановки).
  // Ускорение растёт со скоростью; топливо — по времени тяги × мощность.
  function manualThrust(s, dt) {
    if (!(s.fuel > 0 && s.accel > 0)) return;
    const v0 = Math.hypot(s.vx, s.vy);
    if (throttle > 0 && s.state === 'flying') {
      const r = routeSpeeds(s);
      if (r.v >= r.safe * 0.9) { if (!gasBlocked) { gasBlocked = true; say('Пора тормозить — газ недоступен'); } return; }
    }
    thrPower = Math.min(1, thrPower + dt / THR_RAMP);
    const pw = THR_MIN + (1 - THR_MIN) * smooth(thrPower);
    let used = accelAt(s.accel, v0) * pw * dt;
    // ТОРМОЗ — БЕЗ РАЗВОРОТА (слова пользователя 2026-12-29: «сделай торможение без разворота корабля: двигатели тоже работают, но струя направлена вперёд
    // (появляется впереди)»; «позже смоделируем корабли с разворотом двигателей»): скорость гасится против хода, нос остаётся где был, огонь — у носа (thrustRev).
    if (throttle < 0) {
      if (!(v0 > 0)) return;
      used = Math.min(used, v0); s.vx -= s.vx / v0 * used; s.vy -= s.vy / v0 * used;
      useFuel(used * s.accel / accelAt(s.accel, v0)); s.thrust = true; s.thrustRev = true; return;
    }
    // Газ: нос разворачивается (TURN_RATE) по движению; тяга только вдоль носа.
    const want = v0 > 1e-3 ? Math.atan2(s.vy, s.vx) : s.heading;
    turnTo(want, dt);
    const hx = Math.cos(s.heading), hy = Math.sin(s.heading);
    used *= Math.max(0, Math.cos(s.heading - want));
    if (throttle > 0) {
      s.vx += hx * used; s.vy += hy * used;
      const v = Math.hypot(s.vx, s.vy);
      if (v > s.maxSpeed) { s.vx *= s.maxSpeed / v; s.vy *= s.maxSpeed / v; }
    } else if (v0 > 0) {
      used = Math.min(used, v0); // тормоз — до остановки
      s.vx += hx * used; s.vy += hy * used;
    } else used = 0;
    used += turnUsed;
    if (used > 0) { useFuel(used * s.accel / accelAt(s.accel, v0)); s.thrust = true; }
    if (s.state === 'flying' && s.cruise != null) s.cruise = Math.max(1, routeSpeeds(s).v); // маршрут — с новой скоростью
  }
  function setThrottle(mode) {
    if (ship.state === 'manual') {                   // ручной режим (R): экранные «Газ»/«Тормоз» — те же W/S
      manKeys.gas = mode > 0; manKeys.brake = mode < 0;
      $('b-gas').classList.toggle('on', mode === 1); $('b-brake').classList.toggle('on', mode === -1);
      return;
    }
    if (mode === throttle) return;
    const st = ship.state;
    if (mode && (st === 'landed' || st === 'landing' || st === 'takeoff' || st === 'warpout' || st === 'jumping')) return;
    if (mode > 0 && st === 'flying' && ship.cruise == null) { say('Быстрый режим: двигатель и так на полной тяге'); return; }
    throttle = mode; thrPower = 0; gasBlocked = false;
    $('b-gas').classList.toggle('on', mode === 1);
    $('b-brake').classList.toggle('on', mode === -1);
    if (!mode) return;
    if (st === 'coast' || (st === 'orbit' && ship.eco)) {
      // Маршрут по дуге (или ожидание её старта) → крейсерский маршрут к той же цели.
      const tg = ship.eco.target;
      if (st === 'orbit') World.setShip(null);
      ship.eco = null; ship.capturing = false;
      ship.state = 'flying'; ship.planet = tg.planet || null; ship.target = tg.planet ? null : { x: tg.x, y: tg.y };
      ship.cruise = Math.max(1, routeSpeeds(ship).v);
      setFollow(true); renderCard(true);
    } else if (st === 'flying') {
      if (ship.cruise == null) ship.cruise = Math.max(1, routeSpeeds(ship).v); // тормоз в быстром режиме
    } else if (st !== 'adrift') {
      // Без маршрута (орбита, дрейф у точки) — ручной полёт по инерции.
      if (st === 'orbit') World.setShip(null);
      ship.state = 'adrift'; ship.planet = null; ship.target = null; ship.capturing = false;
      if (Math.hypot(ship.vx, ship.vy) > 1e-3) ship.heading = Math.atan2(ship.vy, ship.vx);
      setFollow(true); renderCard(true);
    }
  }

  // РУЧНОЕ УПРАВЛЕНИЕ КЛАВИШАМИ (слово пользователя 2026-12-19: «кнопка R переводит корабль в режим управления клавишами: Q вращение
  // против часовой, E по часовой, W газ, S тормоз, A боковое ускорение влево, D — вправо; повторное нажатие R отключает режим, и корабль
  // гасит ускорения во все стороны, останавливая движение»). Состояние 'manual': тяга та же (accelAt), топливо — по времени тяги, как у
  // manualThrust, притяжение звезды — propagate, как в дрейфе. Тормоз S — против скорости до остановки, без разворота (маневровые).
  // Выход — состояние 'mstop': полная тяга против скорости до остановки, потом стоп ('idle').
  // ПОВОРОТ КУРСА НА ГАЗУ (слово пользователя 2026-12-27: «A и D должны давать поворот влево и вправо» → «поворот курса на газу»): A/D поворачивают нос, и
  // скорость заворачивает вслед за ним (полёт дугой); Q/E — разворот носа на месте, курс прежний. Поворот курса берёт поперечный разгон двигателя (не больше
  // полного разгона корабля: на большой скорости курс заворачивает медленнее носа) и тратит топливо, как тяга. Боковой тяги больше нет.
  const manKeys = {}; let manAcc = null;             // manAcc — куда сейчас тянут двигатели в ручном режиме, рад (null — тяги нет)
  const manText = () => { const K = Keys.of; return `Ручное управление · ${K('left')}/${K('right')} поворот курса, ${K('turnL')}/${K('turnR')} разворот носа на месте, ${K('gas')} газ, ${K('brake')} тормоз · ${K('mode')} — выход`; };
  // МАСШТАБ БОЕВОГО РЕЖИМА (слово пользователя 2026-12-27: «во время боя камеру нужно приближать к кораблю при переходе в боевой режим, чтоб объекты были видимы
  // в поле зрения (снаряды, лучи, истребители); нужно определиться, на каком масштабе они прорисовываются, а на каком нет, чтоб понять пределы масштаба
  // боевого режима»). Рисуются они при любом масштабе (наименьший размер на экране: корабль 24 px, аппарат 5, снаряд 9, импульс луча 14); в настоящем размере
  // корабль (≈ 15 ед.) виден, пока до края экрана не больше ≈ 4 а. е., истребитель (≈ 1,2 ед.) — ≈ 1,7 а. е.; снаряды одной очереди кинетики (шаг ≈ 82 ед.)
  // различимы до ≈ 58 а. е. Поэтому: вход в боевой режим — камера плавно к обзору «дальность своего самого дальнобойного орудия × COMBAT_VIEW.k» до края экрана;
  // дальше масштаб в бою — свободный (combatZoomStep). Числа — ДОПУЩЕНИЯ.
  const COMBAT_VIEW = { k: 1.15 };
  let combatZ = null;
  const combatOn = () => ship.state === 'manual' || !!(fight && fight.me);
  const viewR = () => Math.min(cam.W, cam.H) / 2;   // пикселей от корабля до края экрана
  function combatRadar() { const d = shipDesign(World.active()); return radarRange(Math.max(1, ...(d ? designPlaced(d).filter(p => p.key === 'radar').map(p => p.tier) : [1]))); }
  function combatView() {
    const d = shipDesign(World.active()), far = Math.max(0, ...(d ? gunMounts(d).map(g => g.range) : [])) || combatRadar() / 2;
    combatZ = viewR() / Math.min(combatRadar(), far * COMBAT_VIEW.k);
  }
  // МАСШТАБ В БОЮ — СВОБОДНЫЙ (слово пользователя 2027-01-02: «боевую карту позволь менять масштаб, убери привязку, на практике оказалось неудобным»):
  // прежде масштаб держался между COMBAT_VIEW.min а. е. и дальностью радара. Вход в бой по-прежнему плавно подводит камеру (combatView), но игрок
  // крутит колесо — наезд снимается сразу; пределы — общие, как вне боя (minZoom «всё в экран», vp.step).
  let combatSet = null;
  function combatZoomStep(dt) {
    if (!combatOn() || !combatZ) { combatZ = null; combatSet = null; return; }
    if (combatSet != null && Math.abs(cam.zoom / combatSet - 1) > 1e-6) { combatZ = null; combatSet = null; return; }   // игрок сменил масштаб сам
    cam.zoom *= Math.pow(combatZ / cam.zoom, Math.min(1, dt * 3)); combatSet = cam.zoom;
    if (Math.abs(cam.zoom / combatZ - 1) < 0.01) { combatZ = null; combatSet = null; }
  }
  function manualToggle() {
    const s = ship, st = s.state;
    if (st === 'manual') { s.state = 'mstop'; say('Ручное управление выключено — корабль гасит скорость'); renderCard(true); return; }
    if (['landed', 'landing', 'takeoff', 'warpout', 'jumping'].includes(st) || s.tp) { say('Сейчас ручное управление недоступно — сначала взлёт'); return; }
    if (sosBlock()) return;
    if (st === 'orbit') World.setShip(null);
    setThrottle(0); s.depart = null;
    s.eco = null; s.pending = null; s.cruise = null; s.capturing = false; s.planet = null; s.target = null; s.jumpIn = false;
    s.state = 'manual'; manAcc = null;
    // поворот камеры игроком при входе в бой не сбрасывается — только Пробелом (camBack)
    if (s.heading == null) s.heading = Math.hypot(s.vx, s.vy) > 1e-3 ? Math.atan2(s.vy, s.vx) : -Math.PI / 2;
    pt = null; renderPt(); setFollow(true); combatView();   // боевой режим — камера к кораблю, на дальность своих орудий
    say(manText()); renderCard(true);
  }
  // Тяга за кадр в ручном режиме (k — нажатые действия (js/keys.js)); возвращает, была ли тяга.
  const NOSE_BACK = 0.5;   // доля скорости поворота корабля, с которой нос возвращается по курсу (ДОПУЩЕНИЕ)
  function manualStep(s, dt) {
    if (s.edgeAP) return;                                // край системы под запретом выхода — ведёт автопилот (edgeStep)
    const k = manKeys, can = s.fuel > 0 && s.accel > 0 && !Ship.sosOf(World.active()) && !World.active().dead;
    const steer = (k.right ? 1 : 0) - (k.left ? 1 : 0), h0 = s.heading;
    turnHold(s, Math.max(-1, Math.min(1, (k.turnR ? 1 : 0) - (k.turnL ? 1 : 0) + steer)), dt, s.turnW ?? TURN_RATE, s.turnSpin ?? 0);   // против часовой — Q/A (ось y экрана вниз); инерция от массы
    const v0 = Math.hypot(s.vx, s.vy), a = can ? accelAt(s.accel, v0) * dt : 0;
    let turnUsed = 0;
    if (steer && v0 > 1e-6 && a > 0) {                // курс — вместе с носом (слово пользователя 2026-12-27: «A и D не заворачивают корабль»), топливо — по поперечной Δv
      const dh = Math.atan2(Math.sin(s.heading - h0), Math.cos(s.heading - h0)), d = dh, c = Math.cos(d), sn = Math.sin(d);
      const vx = s.vx * c - s.vy * sn, vy = s.vx * sn + s.vy * c; s.vx = vx; s.vy = vy; turnUsed = Math.abs(d) * v0;
    }
    // НОС ВОЗВРАЩАЕТСЯ ПО КУРСУ (слово пользователя 2026-12-30: «нужно, чтоб при поворотах, газе и торможении постепенно корабль возвращался к нормальной
    // ориентации носа по курсу; в режиме полёта оставляем как есть»): нос, развёрнутый Q/E, пока жмут A/D, W или S (и не жмут Q/E), доворачивается к
    // направлению скорости со скоростью NOSE_BACK × поворот корабля; только боевой (ручной) режим.
    if ((k.gas || k.brake || steer) && !k.turnL && !k.turnR && Math.hypot(s.vx, s.vy) > 1e-3) {
      const cv = Math.atan2(s.vy, s.vx), err = Math.atan2(Math.sin(cv - s.heading), Math.cos(cv - s.heading)), mx = (s.turnW ?? TURN_RATE) * NOSE_BACK * dt;
      s.heading += Math.max(-mx, Math.min(mx, err)); }
    const hx = Math.cos(s.heading), hy = Math.sin(s.heading);
    let ax = 0, ay = 0, used = 0;
    if (a > 0) {
      if (k.gas) { ax += hx * a; ay += hy * a; used += a; }
      if (k.brake && v0 > 1e-6) { const b = Math.min(a, v0); ax -= s.vx / v0 * b; ay -= s.vy / v0 * b; used += b; }
    }
    manAcc = Math.hypot(ax, ay) > 1e-9 ? Math.atan2(ay, ax) : null;
    if (k.brake && !k.gas && used > 0) s.thrustRev = true;   // тормоз без разворота — огонь у носа (2026-12-29)
    s.vx += ax; s.vy += ay;
    const v = Math.hypot(s.vx, s.vy);
    if (v > s.maxSpeed) { s.vx *= s.maxSpeed / v; s.vy *= s.maxSpeed / v; }
    if (used > 0) { useFuel(used * s.accel / accelAt(s.accel, v0)); s.thrust = true; }
  }
  // СТРЕЛЬБА В БОЕВОМ РЕЖИМЕ (слово пользователя 2026-12-19: «клавиша R включает ручное управление… это боевой режим; в нём щелчок
  // мыши по объекту вызывает стрельбу по нему»). Бьют ВСЕ орудия корабля (designPlaced), каждое — после своего выстрела и перезарядки gunCycle (игровые с);
  // выстрел — GunFx (вид, скорость, дальность из data.js), цель — живая точка (`at()` объекта), ракеты доворачивают за ней.
  // Урона нет: боя в игре ещё нет (ТЗ §5.5, План §0г) — только выстрел.
  // РАСХОД (слово пользователя 2026-12-19: «не забудь о расходе снарядов в трюме и энергии»): боеприпас — компонент «Оружие»
  // (weapon1…3) из трюма, GUN_AMMO на нажатие (очередь кинетики — 1, ракета — 1, луч — 0); сперва своего уровня, нет — любого.
  // Ракета берёт ещё энергоблок своего уровня (GUN_CELL, батарея energy<ур.>). Энергия — потребление орудия в секунду (PART_ENERGY_VALUE) × время выстрела
  // (GUN_ANIM.time), из бака и заряда той же долей запаса, что тяга (useFuel); без бака (реактор) — даром. Не хватает — орудие молчит.
  const shots = [], gunReady = {}, gunQ = {}, beamEnd = {};   // gunQ — заряд луча 0…1, beamEnd — когда погас луч (с него идёт зарядка)
  // СЕКТОРЫ ОБСТРЕЛА (слово пользователя 2026-12-19: «у разных орудий разная дальность и сектор обстрела в зависимости от
  // расположения на корабле»). Палуба орудия — в осях силуэта (как shipCells: столбец — к носу, строка — поперёк, от центра рамки
  // палуб): сектор в сторону от центра корабля, орудие в центре — вперёд, как носовое; ширина — по виду орудия (GUN_ARC: кинетика 180°,
  // луч 90°, ракеты 360°, ТЗ §10.2), расчёт — gunMounts (ships.js).
  let gunsKey = '', gunsList = [];
  function shipGuns() {
    const W = World.active(), d = shipDesign(W); if (!d || !d.decks) return [];
    const key = d.name + '|' + JSON.stringify(d.decks); if (key === gunsKey) return gunsList;
    gunsKey = key;
    gunsList = gunMounts(d);   // направление и сектор по виду орудия — ships.js (общее с ядром боя)
    return gunsList;
  }
  const gunReadyK = g => Math.max(0, Math.min(1, 1 - ((gunReady[g.id] || 0) - simT) / gunCycle(g.key), g.key === 'gun_energy' ? (gunQ[g.id] ?? 1) : 1));   // 1 — готово
  // ЛУЧ ЗАРЯЖАЕТСЯ, А НЕ ПЛАТИТ В МОМЕНТ ВЫСТРЕЛА — правило ядра боя (battle-sim.js gunCharge; слова пользователя 2026-12-26: «лазер потребляет
  // энергию, пока заряжается… скорость зарядки падает, если подача энергии не полная»; «в режим боя тоже в игре»): погасший луч берёт из энергии
  // корабля (бак и заряд, shipEnergy) до PART_ENERGY_VALUE в секунду; полный заряд — за gunReload при полной подаче, при нехватке — дольше.
  // Выстрел — только полным зарядом. Снятия тяги на зарядке, как в бою, в полёте нет: двигатель здесь жжёт бак, а не накопленное.
  function laserCharge(dt) {
    if (!(dt > 0)) return;
    const W = World.active(); if (!W) return;
    const Tk = shipTank(W);
    for (const g of shipGuns()) {
      if (g.key !== 'gun_energy' || (gunQ[g.id] ?? 1) >= 1 || simT < (beamEnd[g.id] || 0)) continue;
      const rate = (PART_ENERGY_VALUE[g.key] || [])[g.tier - 1] || 0; if (!rate) { gunQ[g.id] = 1; continue; }
      const have = Tk ? Math.max(0, shipEnergy(W, Tk)) : Math.max(0, W.charge || 0), take = Math.min(rate * dt, have);
      if (take > 0) { if (Tk) useFuel(take / Tk.full * ship.fuelMax); else W.charge = have - take; }
      gunQ[g.id] = Math.min(1, (gunQ[g.id] || 0) + take / (rate * gunReload(g.key)));
    }
  }
  // ВКЛ/ВЫКЛ И АВТООГОНЬ ПО ОРУДИЮ (слово пользователя 2026-12-19: «нажимая на орудия, можно отключить или включить их, а также включить
  // и выключить автоогонь»). Хранится на корабль (localStorage ouro.v3.guns.<номер>): { off: {id: true}, auto: {id: true} }.
  // Автоогонь — по выделенной цели (pick), как только орудие готово, цель в его секторе и на дальности.
  const gunSetKey = () => 'ouro.v3.guns.' + World.activeId();
  let gunSet = null;
  function gunPrefs() {
    if (gunSet && gunSet.k === gunSetKey()) return gunSet;
    let v = null; try { v = JSON.parse(localStorage.getItem(gunSetKey()) || 'null'); } catch (_) { v = null; }
    return (gunSet = { k: gunSetKey(), off: (v && v.off) || {}, auto: (v && v.auto) || {}, prio: (v && v.prio) || {}, mode: (v && v.mode) || {} });
  }
  function gunPrefsSave() { const p = gunPrefs(); try { localStorage.setItem(p.k, JSON.stringify({ off: p.off, auto: p.auto, prio: p.prio, mode: p.mode })); } catch (_) { /* приватный режим */ } }
  // РЕЖИМ ОРУДИЯ (слова пользователя 2026-12-27 — см. extTarget в battle-sim.js): по умолчанию auto; щелчок по орудию — auto → manual → aa → off → auto.
  // Прежнее «выкл» (off) читается как режим off.
  const GUN_MODES = ['auto', 'manual', 'aa', 'off'], GUN_MODE_NAME = { auto: 'А', manual: 'Р', aa: 'ПВО', off: 'выкл' }, GUN_MODE_TIP = { auto: 'автоогонь', manual: 'ручной огонь (левая кнопка мыши)', aa: 'ПВО: ракеты и аппараты', off: 'выключено' };
  const gunMode = (g, P = gunPrefs()) => P.mode[g.id] || (P.off[g.id] ? 'off' : 'auto');
  function gunModeNext(id) { const P = gunPrefs(), g = shipGuns().find(x => x.id === id); if (!g) return; const m = GUN_MODES[(GUN_MODES.indexOf(gunMode(g, P)) + 1) % GUN_MODES.length];
    P.mode[id] = m; delete P.off[id]; gunPrefsSave(); }
  // ОТМЕЧЕННЫЕ ЦЕЛИ (правая кнопка мыши в боевом режиме): по ним автоматические орудия бьют первыми, по порядку отметки
  let prioList = [];
  function prioToggle(T) { if (!T || T.key === 'pt') { prioList = []; pick = null; return; } const i = prioList.findIndex(x => x.key === T.key);
    if (i >= 0) prioList.splice(i, 1); else prioList.push(T); pick = prioList[0] || null; }
  // корабль ядра боя по цели игры: корабль комнаты (rm) — по номеру ядра, корабль NPC в стычке (sh) — по номеру NPC
  const simIdOf = T => !fight || !T ? null : T.live ? ((plShip(T.live) || {}).id ?? null) : T.key.slice(0, 2) === 'rm' ? +T.key.slice(2) : T.key.slice(0, 2) === 'sh' ? ((fightShip(+T.key.slice(2)) || {}).id ?? null) : null;
  const inSector = (g, x, y) => g.full || Math.abs((d => Math.atan2(Math.sin(d), Math.cos(d)))(Math.atan2(y - ship.y, x - ship.x) - (ship.heading || 0) - g.dir)) <= g.half;
  // opts.only(g) — какими орудиями (автоогонь — одним), opts.quiet — без сообщения.
  // Скорость цели — для упреждения (leadPoint, data.js): корабль NPC — по его пути (npcTrack), камень поля — по обращению пояса, планета и
  // станция — по орбите; прочее — стоит.
  function targetVel(T) {
    if (T.vel) return T.vel();
    if (T.rk) { const an = T.rk.a0 + T.rk.p.omega * 0.9 * simT, w = T.rk.r * T.rk.p.omega * 0.9; return { x: -Math.sin(an) * w, y: Math.cos(an) * w }; }
    if (T.key.slice(0, 2) === 'sh') { const k = npcTrack(+T.key.slice(2), simT); return k ? { x: k.vx, y: k.vy } : { x: 0, y: 0 }; }
    return { x: 0, y: 0 };
  }
  const trackOf = T => () => { const p = T.at(); if (!p) return null; const v = targetVel(T); return { x: p.x, y: p.y, h: targetH(T), vx: v.x, vy: v.y, vh: 0 }; };
  const srcOf = () => ({ x: ship.x, y: ship.y, h: shipH(), vx: ship.vx, vy: ship.vy });
  // КАМНИ РАЗБИВАЕТ ТОЛЬКО КИНЕТИКА (слово пользователя 2026-12-26: «так как лучи не уничтожают камни, нужно это делать только кинетическим
  // оружием с расходом боеприпасов»): по астероиду стреляют лишь кинетические орудия (очередь — «Оружие» из трюма), лучи и ракеты молчат.
  function fireAt(T, opts = {}) {
    const W = World.active(), P = gunPrefs(), guns = shipGuns().filter(g => !P.off[g.id] && (!opts.only || opts.only(g)) && (!T.rk || g.key === 'gun_kinetic'));
    if (!shipGuns().length) { say('Орудий нет — на корабле нет оружия (конструктор: кинетическое, энергетическое, ракеты)'); return; }
    if (T.key && ['sh', 'rm', 'pl'].includes(T.key.slice(0, 2)) && typeof BattleSim !== 'undefined') return fightFire(T, guns, opts);   // pl — корабль другого игрока (бой у сервера)   // корабль NPC — настоящий бой (стычка)
    if (T.rk && !shipGuns().some(g => g.key === 'gun_kinetic')) { if (!opts.quiet) say('Астероид разбивает только кинетическое орудие — его на корабле нет'); return 0; }
    const p0 = T.at(); if (!p0) return;
    if (T.rk && rockKill.some(k => k.rk.key === T.rk.key)) return 0;   // в камень уже летит очередь — он рассыпется, второе орудие не тратим
    const aim = { x: p0.x, y: p0.y, at: T.at, h: targetH(T) }, Tk = shipTank(W), C = W.cargo = W.cargo || {};
    let n = 0, ammo = 0, energy = 0, cellsUsed = 0; const why = new Set();
    guns.forEach(g => {
      if (opts.max && n >= opts.max) return;                      // распределение огня: не больше max орудий на эту цель
      const id = g.id; if (simT < (gunReady[id] || 0)) { why.add('перезарядка ' + gunReload(g.key) + ' с'); return; }
      if (!inSector(g, p0.x, p0.y)) { why.add('цель вне сектора обстрела'); return; }
      if (Math.hypot(p0.x - ship.x, p0.y - ship.y) > g.range) { why.add('цель дальше дальности'); return; }
      const A = GUN_ANIM[g.key], per = GUN_AMMO[g.key] || 0, cells = GUN_CELL[g.key] || 0, ck = 'energy' + g.tier;
      let ak = null;
      if (per > 0) {                                                 // «Оружие» на нажатие (очередь целиком / ракета)
        ak = [g.tier, 3, 2, 1].map(t => 'weapon' + t).find(k => (C[k] || 0) >= per) || null;
        if (!ak) { why.add('нет боеприпасов («Оружие» в трюме)'); return; }
      }
      if (cells > 0 && (C[ck] || 0) < cells) { why.add('нет энергоблока ' + g.tier + ' ур. для ракеты'); return; }
      if (g.key === 'gun_energy' && (gunQ[id] ?? 1) < 1) { why.add('луч заряжается (' + Math.round((gunQ[id] || 0) * 100) + ' %)'); return; }
      let to = aim;
      if (g.key === 'gun_energy') { const r = Scene3D.rockOnSeg(sys.planets, simT, ship.x, ship.y, shipH(), p0.x, p0.y, aim.h || shipH()); if (r) to = { x: ship.x + (p0.x - ship.x) * r.k, y: ship.y + (p0.y - ship.y) * r.k, h: aim.h }; }   // луч обрывается на камне (камень цел)
      const sh = GunFx.fire(g.key, g.tier, { x: ship.x, y: ship.y }, to, { vel: { x: ship.vx, y: ship.vy }, track: to === aim ? trackOf(T) : null, src: srcOf });   // упреждение — gunfx
      if (!sh) return;
      if (ak) { C[ak] -= per; ammo += per; if (C[ak] <= 1e-9) delete C[ak]; }
      if (cells > 0) { C[ck] -= cells; cellsUsed += cells; if (C[ck] <= 1e-9) delete C[ck]; }
      if (g.key === 'gun_energy') { gunQ[id] = 0; beamEnd[id] = simT + (A.time || 0); energy += ((PART_ENERGY_VALUE[g.key] || [])[g.tier - 1] || 0) * gunReload(g.key); }
      shots.push(sh); gunReady[id] = simT + gunCycle(g.key); n++;
      if (T.rk) rockKill.push({ rk: T.rk, t: simT + (typeof gunFlightTime === 'function' ? gunFlightTime(g.key, g.tier, Math.hypot(p0.x - ship.x, p0.y - ship.y)) : 0.5) });
    });
    if (n) { takeHit(); World.save(); }   // свой выстрел тоже закрывает посадку и выход на COMBAT_LOCK_T (слово пользователя 2026-12-26: «после получения урона или выстрела»)
    if (opts.quiet) return n;
    if (!guns.length) { say('Все орудия выключены — включите щелчком по орудию вверху'); return 0; }
    say(n ? (T.rk ? 'Огонь по астероиду: орудий ' + n : 'Огонь по цели «' + T.name + '»: орудий ' + n) + (ammo ? ', «Оружия» ' + ammo : '') + (cellsUsed ? ', энергоблоков ' + cellsUsed : '') + (energy ? ', луч зарядится на ' + Math.round(energy) + ' энергии' : '') +
      (why.size ? ' · остальные: ' + [...why].join(', ') : '') + (T.rk ? '' : ' (урона пока нет — боя в игре ещё нет)')
      : 'Не стреляет: ' + [...why].join(', '));
  }
  // СТЫЧКА — БОЙ В ИГРЕ (слова пользователя 2026-12-27: «вшивай бой в игру»; противник — «корабли NPC по выбору»: игрок атакует выбранный корабль NPC,
  // атакованный и его союзники отвечают). Первый выстрел по кораблю NPC поднимает ядро боя (BattleSim.skirmish) в этой системе: корабль игрока — внешний
  // (его ведёт игра, стреляет по запросу — fireReq, боезапас — трюм), атакованный и корабли того же хозяина в радаре (radarRange 1 ур.) — под ИИ боя.
  // Каждый кадр: положение игрока — в ядро, шаги ядра по 0,05 с, обратно — прочность палуб (deckDmg), щиты (shieldQ), боезапас (трюм), готовность орудий.
  // Корабли NPC в стычке летят по ядру, а не по маршруту; рисунок выстрелов — общий BattleDraw. Конец — врагов не осталось, игрок погиб или оторвался
  // дальше FIGHT_FAR на FIGHT_LOST с: урон и гибель кораблей NPC пишутся им (deckDmg, dead), выжившие возвращаются на маршрут. Остов — следующий этап (План).
  let fight = null, ROOM = null;   // ROOM — боевая комната на карте системы (roomInit ниже)
  const FIGHT_DT = 0.05, FIGHT_FAR = 2 * radarRange(1), FIGHT_LOST = 15;
  // хозяин корабля NPC — ключ вражды: колония — по звезде, торговец — по номеру
  const hostKey = v => v.kind === 'free' ? v.ship.owner : v.kind === 'trader' ? 'trader:' + ((String(v.owner || '').match(/#(\d+)/) || [])[1] || v.home) : v.okey || 'npc:' + v.home;
  // ВРАЖДЕБНЫЕ НАПАДАЮТ САМИ, КОГДА ШАНСЫ ВЫШЕ (слово пользователя 2026-12-27: «атакуют сами тогда, когда шансы победы выше, для чего нужно оценивать
  // соотношение урона и прочности кораблей»): раз в HOST_DT с корабли враждебного хозяина, видящие игрока радаром (radarRange 1 ур.), считают размен
  // Combat.trade (combat.js: урон в секунду с дальностями и спадом, прочность; несколько — складываются): прочность — оставшаяся (палубы минус урон) плюс заряд
  // щитов. Добивают игрока быстрее, чем он их, в HOST_EDGE раз и больше — начинают стычку сами. Числа — ДОПУЩЕНИЯ.
  const HOST_DT = 3, HOST_EDGE = 1.2;
  // ВИДИМОСТЬ ПО РАДАРУ ВНЕ БОЯ (слова пользователя 2026-12-31: «на карте показывать только корабли в вашем радаре (или радаре ваших кораблей), а NPC замечают вас
  // своим настоящим радаром — тогда глушение радара работает и вне боя»; «важно для скрытых операций»). Правило РЭБ — то же, что в бою (BattleSim.ECM, ТЗ §7.5):
  // РЭБ 3 ур. глушит радар (−20 % за модуль, не ниже 20 %) в 50 % целого радара, один модуль — один корабль; ваш РЭБ в режиме ПВО гасит по одному их модулю.
  // Ваши РЭБ (А / Р, панель боя) — на враждебных NPC в радиусе, ближних первыми; их РЭБ (у NPC всегда авто) — на вас, если они враждебны. Пересчёт раз в HOST_DT.
  let npcJam = new Map(), myJamK = 1;
  const EC = () => (typeof BattleSim !== 'undefined' && BattleSim.ECM) || { R_K: 0.5, RADAR_K: 0.2, RADAR_MIN: 0.2 };
  const radarOfDesign = d => radarRange(Math.max(1, ...(d ? designPlaced(d).filter(p => p.key === 'radar').map(p => p.tier) : [1])));
  const npcRadar = v => radarOfDesign(shipDesign(v.ship)) * Math.max(EC().RADAR_MIN, 1 - EC().RADAR_K * (npcJam.get(v.ship.id) || 0));
  const myRadar = () => combatRadar() * myJamK;
  function radarWorld() {
    npcJam = new Map(); myJamK = 1; if (fight || ROOM) return;
    const a = World.active(); if (!a || a.dead) return;
    const P = gunPrefs(), mine = shipEcms(), on = e => { const m = gunMode(e, P); return m === 'auto' || m === 'manual'; };
    const jam3 = mine.filter(e => e.tier === 3 && on(e)).length, aa = mine.filter(e => gunMode(e, P) === 'aa').length, Rme = EC().R_K * combatRadar();
    const near = [];
    for (const v of npcView) { if (v.ship.dead || npcGrounded(v) || !World.hostile(hostKey(v))) continue; const Q = npcPosAt(v, simT); if (!Q) continue; near.push({ v, d: Math.hypot(Q.w.x - ship.x, Q.w.y - ship.y) }); }
    near.sort((x, y) => x.d - y.d);
    const inMe = near.filter(x => x.d <= Rme);
    for (let i = 0; i < jam3 && inMe.length; i++) { const x = inMe[i % inMe.length]; npcJam.set(x.v.ship.id, (npcJam.get(x.v.ship.id) || 0) + 1); }
    let n = 0; for (const x of near) { const d = shipDesign(x.v.ship); if (!d) continue; const k = designPlaced(d).filter(p => p.key === 'ecm' && p.tier === 3).length;
      if (k && x.d <= EC().R_K * radarOfDesign(d)) n += k; }
    n = Math.max(0, n - aa); myJamK = Math.max(EC().RADAR_MIN, 1 - EC().RADAR_K * n);
  }
  // зоны радара игрока в этой системе: активный корабль (с глушением) и остальные свои корабли у тел системы
  let zones = [];
  function radarZones() {
    const here = sys.gstar.id, a = World.active(); zones = [{ x: ship.x, y: ship.y, R: myRadar() }];
    for (const s of World.fleet()) { if (s.dead || !a || s.id === a.id || s.star !== here) continue;
      const b = s.planet != null ? sysBody(sys, s.planet) : null, q = b ? planetPos(b, simT) : s.space && s.space.star === here ? s.space : null; if (!q) continue;
      zones.push({ x: q.x, y: q.y, R: radarOfDesign(shipDesign(s)) }); }
  }
  const inRadar = (x, y) => zones.some(z => Math.hypot(x - z.x, y - z.y) <= z.R);
  let hostT = 0, hostLast = null;   // последняя оценка — для отладки (__dbg().host())
  function hpNow(sh, shQ) {
    const M = sh.deckDmg || {}; let hp = 0; for (const x of Colony.deckDurs(sh)) if (x.dur > 0) hp += Math.max(0, x.dur - Math.min(x.dur, M[x.key] || 0));
    for (const h of shieldMounts(shipDesign(sh))) hp += shQ && shQ[h.id] != null ? shQ[h.id] : h.cap; return hp;
  }
  function profNow(sh, shQ) { const d = shipDesign(sh), tbl = partsTable(); if (!d || !tbl) return null; const p = Combat.profile(tbl, d, 1); p.hp = hpNow(sh, shQ); return p; }
  function hostileStep(dt) {
    if (fight || ROOM || (hostT += dt) < HOST_DT) return; hostT = 0;
    const a = World.active(); if (!a || a.dead || !World.hostile || ['landed', 'landing'].includes(ship.state)) return;
    const groups = {}; radarWorld();
    for (const v of npcView) { if (v.ship.dead || npcGrounded(v) || !(v.kind === 'kileo' || World.hostile(hostKey(v)))) continue; const P = npcPosAt(v, simT); if (!P || Math.hypot(P.w.x - ship.x, P.w.y - ship.y) > npcRadar(v)) continue;   // замечает своим радаром (с глушением)
      (groups[hostKey(v)] = groups[hostKey(v)] || []).push(v); }
    for (const k in groups) { const G = groups[k];
      if (k.startsWith('kileo:')) { if (fightStart(G[0].ship.id, true)) hzFeed('Гарнизон килеоботов атакует: вы в их радаре', true); return; }   // килеоботы — без оценки шансов
      const foe = G.map(v => profNow(v.ship)).filter(Boolean), me = profNow(a, a.shieldQ); if (!foe.length || !me) continue;
      if (!foe.some(p => p.guns.length)) continue;
      const t = { edge: Combat.power(me) > 0 ? Combat.power(foe) / Combat.power(me) : Infinity }; hostLast = { key: k, edge: t.edge, meHp: me.hp, foeHp: foe.reduce((x, p) => x + p.hp, 0), n: G.length };   // единая боевая сила (Combat.power)
      if (t.edge >= HOST_EDGE) { if (fightStart(G[0].ship.id, true)) hzFeed('На вас напали: ' + (G[0].owner || 'враждебные корабли') + ' — у них перевес (размен ' + (t.edge === Infinity ? '∞' : t.edge.toFixed(1).replace('.', ',')) + ')', true); return; } }
  }
  const fightShip = id => fight && !fight.room && fight.byNpc.get(id);
  // ОДНА СТОРОНА: корабли одного хозяина; вольный и пиратская станция, у которой он стоит (js/law.js — станция защищает своих)
  const flies = v => !!(v.at && v.at.fly), allied = (u, v) => !!(u.owner && u.owner === v.owner) || u.kind === 'free' && v.kind === 'free' && (u.base || v.base) && !flies(u) && !flies(v) && u.ship.planet === v.ship.planet;
  const myHired = () => typeof Law !== 'undefined' && Law.hired ? new Set(Law.hired(World.me()).map(s => s.id)) : new Set();
  function fightStart(npcId, def) {
    if (window.OURO_NET) return netStart(npcId, null, def);   // сетевая игра — бой считает сервер
    if (fight && fight.local) return joinLocal(npcId, def);   // в системе уже дерутся корабли мира — вступаем против цели
    const v = npcView.find(x => x.ship.id === npcId), P0 = v && npcPosAt(v, simT); if (!v || !P0) return null;
    const a = World.active(), d = shipDesign(a), C = a.cargo || {}, ammo = {};
    for (const k of ['weapon1', 'weapon2', 'weapon3', 'energy1', 'energy2', 'energy3']) ammo[k] = C[k] || 0;
    const ships = [{ key: 'me', design: d.name, side: 0, ext: true, x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy, heading: ship.heading, h: shipH(), deckDmg: a.deckDmg || {}, ammo }];
    const R = radarRange(1), join = [], HI = myHired(); if (HI.has(npcId)) { say('Это ваш нанятый корабль'); return null; }
    for (const u of npcView) { if (u.ship.dead || npcGrounded(u)) continue; const Q = npcPosAt(u, simT); if (!Q || !isFinite(Q.w.x) || !isFinite(Q.w.y)) continue;
      const help = HI.has(u.ship.id) && Math.hypot(Q.w.x - ship.x, Q.w.y - ship.y) <= FIGHT_FAR;   // нанятый рядом — на моей стороне
      if (!help && u !== v && !(allied(u, v) && Math.hypot(Q.w.x - P0.w.x, Q.w.y - P0.w.y) <= R)) continue;
      const tr = npcTrack(u.ship.id, simT), sd = shipDesign(u.ship); if (!sd) continue;
      ships.push({ key: 'n' + u.ship.id, design: sd.name, side: help ? 0 : 1, wing: String(u.owner || u.ship.id), x: Q.w.x, y: Q.w.y, vx: tr ? tr.vx : 0, vy: tr ? tr.vy : 0, heading: Q.h, deckDmg: u.ship.deckDmg || {}, ...(u.ship.base ? { body: u.ship.planet, sysT: simT } : {}) });
      join.push(u); }
    let B; try { B = BattleSim.skirmish({ sys, star: sys.gstar, tbl: partsTable(), seed: (Date.now() % 100000) + 1, ships }); } catch (e) { say('Бой не начался: ' + e.message); return null; }
    const me = B.ships.find(x => x.ext), byNpc = new Map();
    for (const u of join) { const x = B.ships.find(y => y.key === 'n' + u.ship.id); if (x) byNpc.set(u.ship.id, x); }
    for (const h of me.shields) { const q = (a.shieldQ || {})[h.id]; if (q != null) h.charge = Math.min(h.cap, q); }
    fight = { B, me, byNpc, views: join, acc: 0, farT: 0, owner: v.owner, def: !!def };
    if (World.setHostile) World.setHostile(hostKey(v));   // хозяин атакованного — враждебен
    if (typeof Dip !== 'undefined') for (const u of join) if (!HI.has(u.ship.id)) Dip.aggress(hostKey(u), u.ship.id);   // дипломатия: −1 фракции за стычку (Dip.aggress)
    hzFeed('Бой: «' + (v.ship.design || 'корабль') + ' #' + v.ship.id + '»' + (join.length > 1 ? ' и ещё ' + (join.length - 1) + ' корабля того же хозяина' : '') + ' — отвечают огнём', true);
    return fight;
  }
  // ---------- бой кораблей мира на этом экране (одиночная игра; Law.battle → Law.liveHook) ----------
  // Смотрит игрок — считает боевое ядро страницы, корабля игрока в бою нет (fight.local, форма зрителя, как в сети); открыл огонь — вступает против цели.
  const LAW_MAX = 600;   // с: дольше — расходятся (ДОПУЩЕНИЕ, как у сервера NPC_BAT_MAX)
  function lawLive(f, A, Bs) {
    if (window.OURO_NET || fight || ROOM || !sys || f.star !== sys.gstar.id || A.concat(Bs).some(x => Colony.isHuman(x.owner))) return false;
    const list = Law.entries(f, A, Bs, Date.now()); if (!list) return false;
    let B; try { B = BattleSim.skirmish({ sys, star: sys.gstar, tbl: partsTable(), seed: (Date.now() % 100000) + 1, ships: list }); } catch (e) { return false; }
    const byNpc = new Map(); for (const x of B.ships) if (x.key && x.key[0] === 'n') byNpc.set(+x.key.slice(1), x);
    fight = { net: true, local: true, law: f.id, B, me: null, meId: null, byNpc, views: [], all: A.concat(Bs), acc: 0, farT: 0, t0: B.t };
    hzFeed('В системе бой: ' + Law.who(A[0].owner) + ' против — ' + Law.who(Bs[0].owner), true); return true;
  }
  function localStep(dt) {
    const F = fight, B = F.B; F.acc += Math.min(dt, 1); let n = 0; while (F.acc >= FIGHT_DT && n < 40) { keepPrev(B); BattleSim.step(B, FIGHT_DT); F.acc -= FIGHT_DT; n++; }
    const live = k => B.ships.some(x => x.side === k && !x.craft && BattleSim.alive(x)); if (live(0) && live(1) && B.t - F.t0 < LAW_MAX && !B.over) return;   // B.over при живых сторонах — затишье: ядро дальше не шагает (AI.LULL)
    localEnd(live(0) && !live(1) ? 0 : live(1) && !live(0) ? 1 : null);
  }
  function localEnd(win) {
    const F = fight; if (!F || !F.all) return []; fight = null; drawCPanel();
    const L = F.all.map(x => ({ x, s: F.byNpc.get(x.ship.id) })).filter(q => q.s), dead = Law.writeBack(L, sys.gstar.id, Date.now(), 'уничтожен в бою');
    for (const q of L) if (!q.s.dead) q.x.ship.backFrom = { x: q.s.x, y: q.s.y, t: simT };
    Law.fought(partsTable(), F.law, win, dead); hzFeed('Бой в системе окончен' + (dead.length ? ' · уничтожено кораблей: ' + dead.length : ''), true); World.save(); return dead;
  }
  function joinLocal(npcId, def) {
    const F = fight, T = F.byNpc.get(npcId), a = World.active(), d = a && shipDesign(a); if (!T || !d) return null;
    const C = a.cargo || {}, ammo = {}; for (const k of ['weapon1', 'weapon2', 'weapon3', 'energy1', 'energy2', 'energy3']) ammo[k] = C[k] || 0;
    const [me] = BattleSim.join(F.B, [{ key: 'me', design: d.name, side: 1 - T.side, ext: true, x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy, heading: ship.heading, h: shipH(), deckDmg: a.deckDmg || {}, ammo }], partsTable()).filter(x => !x.craft);
    for (const h of me.shields) { const q = (a.shieldQ || {})[h.id]; if (q != null) h.charge = Math.min(h.cap, q); }
    Object.assign(F, { net: false, local: false, me, def: !!def, farT: 0 });
    const v = F.all.find(x => x.ship.id === npcId); if (v) { if (World.setHostile) World.setHostile(v.owner); if (typeof Dip !== 'undefined') Dip.aggress(v.owner, npcId); }
    hzFeed('Вы вступили в бой', true); return F;
  }
  function fightFire(T, guns, opts) {
    const id = +T.key.slice(2); let S;
    if (window.OURO_NET && !(fight && fight.room)) {   // сетевая игра: огонь — серверу; нет боя или меня в нём нет — запрос боя с этой целью
      const ids = guns.map(g => g.id), S0 = T.live ? plShip(T.live) : fightShip(id);
      if (fight && fight.me && S0 && (!T.live || S0.side !== fight.me.side)) { if (!BattleSim.alive(S0)) { if (!opts.quiet) say('Цель уже уничтожена'); return 0; }
        fight.me.target = S0.id; Online.send({ t: 'bfire', ts: simT, star: sys.gstar.id, fire: { target: S0.id, ids } }); }
      else if (T.live ? !netPvp(T.live, { ids }) : !netStart(id, { npc: id, ids })) return 0;
      takeHit(); World.save();
      if (!opts.quiet) say('Огонь по «' + T.name + '»: орудия ' + guns.length + ' — стреляют, как только цель в секторе и на дальности');
      return guns.length; }
    if (fight && fight.room) S = BattleSim.ship(fight.B, id);   // боевая комната: цель — корабль ядра по номеру
    else { if ((!fight || fight.local) && !fightStart(id)) return 0; S = fightShip(id);
      if (!S) { fightEnd('новая цель'); if (!fightStart(id)) return 0; S = fightShip(id); } }
    if (!S || !BattleSim.alive(S)) { if (!opts.quiet) say('Цель уже уничтожена'); return 0; }
    const me = fight.me; me.target = S.id;
    const ids = new Set(guns.map(g => g.id)); me.fireReq = { until: fight.B.t + 0.3, ids };
    takeHit(); World.save();
    if (!opts.quiet) say('Огонь по «' + T.name + '»: орудия ' + guns.length + ' — стреляют, как только цель в секторе и на дальности');
    return guns.length;
  }
  function fightStep(dt) {
    if (!fight) return;
    if (fight.local) return localStep(dt);
    if (fight.net) return netStep(dt);
    const a = World.active(), { B, me } = fight;
    // ГИБЕЛЬ ВНЕ ОРУЖИЯ В КОМНАТЕ (слово пользователя 2026-12-28: «когда умирает игрок в бою в комнате, комната зависает», «в частности после того, как разбился
    // об астероид»): камень или поток убил корабль мира (hzHit), а в ядре боя корабль игрока жив — шаг боя выходил здесь каждый кадр, пересадка (roomCheck ждёт
    // гибели в ядре) не срабатывала, бой стоял. Гибель передаётся в ядро — дальше обычная пересадка на живой корабль своей стороны.
    if (fight.room && a && a.dead && BattleSim.alive(me)) Object.assign(me, { dead: true, deadT: B.t, deadWhy: a.deadWhy || 'столкновение' });
    if (!a || a.dead) { if (fight.room) { roomCheck(); return; } fightEnd('корабль игрока погиб'); return; }
    Object.assign(me, { x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy, heading: ship.heading, thrust: !!ship.thrust, h: shipH(), ghost: ship.state !== 'manual' });   // режим полёта — сквозь корабли (BattleSim collisions)
    { const P = gunPrefs(); me.gunMode = {}; for (const g of me.guns) me.gunMode[g.id] = gunMode(g, P); for (const e of shipEcms()) me.gunMode[e.id] = gunMode(e, P);   // режимы орудий и отмеченные цели — ядру (extTarget)
      me.prio = prioList.map(simIdOf).filter(x => x != null); if (me.prio.length) me.target = me.prio[0]; }
    const hit0 = me.hitT, shot0 = me.shotT, hull0 = me.decks.reduce((x, d) => x + (d.dmg || 0), 0);
    fight.acc += Math.min(dt, 1); let n = 0;
    while (fight.acc >= FIGHT_DT && n < 40) { keepPrev(B); BattleSim.step(B, FIGHT_DT); fight.acc -= FIGHT_DT; n++; me.x += me.vx * FIGHT_DT; me.y += me.vy * FIGHT_DT; }
    // обратно в игру: палубы, щиты, боезапас, готовность орудий
    // итог боя в корабль — командой ядра (Ship.battleSync, План «Ядро игры», шаг 8): палубы, щиты, боезапас
    const dmg = {}, shields = {}; for (const d of me.decks) if (d.dmg > 0) dmg[d.key] = d.dmg; for (const h of me.shields) shields[h.id] = h.charge;
    const lost = Ship.battleSync(a, { dmg, dead: me.decks.filter(d => d.dead).map(d => d.key), shields, ammo: me.ammo });
    if (lost.length) { for (const k of lost) { const [rr, cc] = k.split(':').map(Number); hzFeed('Разрушена палуба «' + SECTOR_NAMES[deckSector(rr, cc)] + '» (' + k + ') — её модули не работают', true); } }
    for (const g of me.guns) { gunReady[g.id] = simT + Math.max(0, (g.ready || 0) - B.t); if (g.key === 'gun_energy') { gunQ[g.id] = g.q ?? 1; beamEnd[g.id] = g.beam ? simT + 1 : 0; } }
    // ядро отмечает удар (me.hitT) и тогда, когда его целиком принял щит; посадку закрывает только урон корпусу или свой выстрел (слово пользователя 2026-12-28)
    if (me.hitT !== hit0 && (me.decks.reduce((x, d) => x + (d.dmg || 0), 0) > hull0 + 1e-6 || me.shotT !== shot0)) takeHit();
    if (fight.room) { roomCheck(); return; }
    if (!BattleSim.alive(me)) {
      Object.assign(a, { dead: true, deadAt: Date.now(), deadWhy: 'уничтожен в бою' }); World.countDown(a, World.me()); wreckOut(a, me); shipLost(a, 'бой', me.decks.some(d => d.sector === CITADEL_SECTOR && d.dead));
      fightEnd('корабль игрока погиб'); return;
    }
    // конец: врагов не осталось или игрок оторвался
    const foes = [...fight.byNpc.values()].filter(x => BattleSim.alive(x) && x.side !== me.side);
    if (!foes.length) { fightEnd('противник уничтожен или ушёл'); return; }
    if (B.over) { fightEnd('минута без попаданий — разошлись'); return; }   // затишье: ядро остановилось (AI.LULL)
    const near = Math.min(...foes.map(x => Math.hypot(x.x - ship.x, x.y - ship.y)));
    fight.farT = near > FIGHT_FAR ? fight.farT + dt : 0;
    if (fight.farT > FIGHT_LOST) fightEnd('оторвались от противника');
  }
  // ОСТОВ И ГРУЗ (слово пользователя 2026-12-27: «остаётся остов корабля из неуничтоженных палуб и модулей на них, весь груз за вычетом доли, приходящейся на
  // уничтоженные палубы грузовых отсеков; остов можно отбуксировать или разобрать на запчасти, а груз подобрать в трюм»): погибший в стычке корабль остаётся на
  // месте гибели (star, sx, sy, sh — курс) из уцелевших палуб (deckDead — разрушенные); груз — сундуком рядом (World.lootAdd, подбор лучом захвата), в доле
  // вместимости трюма уцелевших палуб к полной (cargoCapacity). Живёт World.WRECK_MS, как прочие останки; разбирают его спасатели NPC (npc.js) и — этап 4 — игрок.
  const wreckOut = (sh, x) => Ship.wreckOut(sh, sys.gstar.id, x.x, x.y, x.heading, Date.now());   // остов и груз — ядро (colony.js Ship.wreckOut)
  function fightEnd(why) {
    if (fight && fight.local) { localEnd(null); return; }   // ушёл из системы — бой кораблей мира кончается вничью тем, что было
    if (fight && fight.net) { fight = null; drawCPanel(); return; }
    if (!fight || fight.room) return; const f = fight;
    if (f.all) {   // вступал в бой кораблей мира: вышел из него, а обе стороны ещё живы — бой идёт дальше без меня
      const live = k => f.B.ships.some(x => x !== f.me && x.side === k && !x.craft && BattleSim.alive(x)), side = f.me.side, id0 = World.active().id; if (BattleSim.alive(f.me)) f.me.fled = true; if (World.active().dead && World.active().sx == null) wreckOut(World.active(), f.me);
      Object.assign(f, { net: true, local: true, me: null }); hzFeed('Вы вышли из боя: ' + why, true); if (live(0) && live(1)) { drawCPanel(); return; }
      const dead = localEnd(live(0) ? 0 : live(1) ? 1 : null).filter(q => f.byNpc.get(q.id).side !== side); if (typeof Dip !== 'undefined') for (const q of dead) Dip.kill(q.o, q.id); if (!f.def) Law.killedBy(World.me(), id0, sys.gstar.id, dead); return; }
    fight = null; drawCPanel();
    const a = World.active(); if (a && a.dead && !BattleSim.alive(f.me) && a.sx == null) wreckOut(a, f.me);
    let dead = 0; const killed = [];
    for (const u of f.views) { const x = f.byNpc.get(u.ship.id); if (!x) continue;
      const M = u.ship.deckDmg = u.ship.deckDmg || {}; for (const d of x.decks) if (d.dmg > 0) M[d.key] = d.dmg;
      u.ship.deckDead = x.decks.filter(d => d.dead).map(d => d.key);
      if (x.dead) { dead++; const mine = x.side === f.me.side, val = Npc.Free ? Math.round(Npc.Free.goodsVal(u.ship.cargo || {})) : 0; Object.assign(u.ship, { dead: true, deadAt: Date.now(), deadWhy: mine ? 'погиб в бою, охраняя игрока' : 'уничтожен в бою с игроком' }); World.countDown(u.ship, hostKey(u)); const r = wreckOut(u.ship, x); if (!mine) { killed.push({ o: hostKey(u), id: u.ship.id, val, goods: r && r.goods }); if (typeof Dip !== 'undefined') Dip.kill(hostKey(u), u.ship.id); } }
      else u.ship.backFrom = { x: x.x, y: x.y, t: simT }; }   // выживший — плавно на свой маршрут (npcPosAt)
    if (typeof Law !== 'undefined') { Law.ended(sys.gstar.id); if (killed.length && !f.def && a) Law.killedBy(World.me(), a.id, sys.gstar.id, killed); }   // закон: сбитый корабль колонии или торговца — преступление
    hzFeed('Бой окончен: ' + why + (dead ? ' · уничтожено кораблей: ' + dead : ''), true);
    World.save();
  }
  // БОЙ В СЕТЕВОЙ ИГРЕ — У СЕРВЕРА (ТЗ §11.7): страница просит бой (bstart — атакованный и корабли того же хозяина в радаре, места по общему времени),
  // сервер считает его и 10 раз в секунду шлёт перемены всем в системе (js/battle-net.js: выстрелы — событиями, приказы — с меткой времени ts); страница держит ЗЕРКАЛО боя (fight.B в форме ядра — его рисуют drawFight,
  // drawNpcShips, панель боя) и ничего не считает. Свой корабль в зеркале (внешний, owner — я, sid — активный корабль): из него — итог в корабль
  // (Ship.battleSync, как прежде), готовность орудий, запрет посадки; режимы орудий, отмеченные цели и ручной прицел — серверу (bctl). Погиб — гибель
  // корабля (остов и груз кладёт сервер); вышел из боя — дальше зритель. Зритель (меня в бою нет) видит бой целиком, панели боя у него нет.
  const netFight = () => ({ net: true, bid: null, ...BatNet.view(simT), me: null, meId: null, byNpc: new Map(), views: [], acc: 0, dt: 0.1, ctlT: 0 });
  function netStart(npcId, fire, def) {
    const v = npcView.find(x => x.ship.id === npcId), P0 = v && npcPosAt(v, simT); if (!v || !P0) return null;
    if (!Online.live) { say('Нет связи с сервером — бой недоступен'); return null; }
    const R = radarRange(1), list = [];
    for (const u of npcView) { if (u.ship.dead || npcGrounded(u)) continue; const Q = npcPosAt(u, simT); if (!Q || !isFinite(Q.w.x) || !isFinite(Q.w.y)) continue;
      if (u !== v && !(allied(u, v) && Math.hypot(Q.w.x - P0.w.x, Q.w.y - P0.w.y) <= R)) continue;
      const tr = npcTrack(u.ship.id, simT); list.push({ id: u.ship.id, x: Q.w.x, y: Q.w.y, vx: tr ? tr.vx : 0, vy: tr ? tr.vy : 0, hd: Q.h }); }
    liveStep(0, true);   // свежее движение — серверу раньше запроса
    Online.send({ t: 'bstart', ts: simT, star: sys.gstar.id, list, fire, def: !!def });
    if (World.setHostile) World.setHostile(hostKey(v));
    if (typeof Dip !== 'undefined') Dip.aggress(hostKey(v), v.ship.id);
    if (!fight) fight = netFight(); fight.asked = true;
    hzFeed('Бой: «' + (v.ship.design || 'корабль') + ' #' + v.ship.id + '»' + (list.length > 1 ? ' и ещё ' + (list.length - 1) + ' корабля того же хозяина' : '') + ' — отвечают огнём', true);
    return fight;
  }
  // ИГРОК ПРОТИВ ИГРОКА (ТЗ §11.7): цель — корабль другого игрока на связи в этой системе (live {me, id}); сервер ставит меня на сторону против него
  const plShip = L => fight && fight.net ? fight.B.ships.find(x => x && x.ext && x.owner === L.me && x.sid === L.id) || null : null;
  const liveNow = (me, id) => (window.Online && Online.liveShips ? Online.liveShips(sys.gstar.id, simT) : []).find(r => r.m.me === me && r.m.id === id) || null;
  function netPvp(L, fire) {
    if (!Online.live) { say('Нет связи с сервером — бой недоступен'); return null; }
    liveStep(0, true);
    Online.send({ t: 'bstart', ts: simT, star: sys.gstar.id, pvp: L, fire });
    if (!fight) fight = netFight(); fight.asked = true;
    const r = liveNow(L.me, L.id); hzFeed('Нападение на игрока «' + ((r && r.m.name) || L.me) + '» — бой', true);
    return fight;
  }
  function netBattle(m) {
    if (!sys || m.star !== sys.gstar.id || ROOM) return;
    if (m.t === 'bno') { if (fight && fight.net && !fight.bid) fight = null; say('Бой: ' + m.why); return; }
    if (fight && !fight.net) return;
    if (!fight || (fight.bid && fight.bid !== m.bid)) fight = netFight();
    const F = fight, B = F.B; F.bid = m.bid;
    keepPrev(B); const bt0 = B.t; BatNet.read(F, m);   // формат — battle-net.js
    if (!m.full) F.dt = Math.max(0.05, Math.min(0.4, m.bt - bt0));   // показ — между двумя последними сообщениями: редкие — длиннее шаг, без рывков
    F.byNpc = new Map(); for (const x of B.ships) if (x && x.key && x.key[0] === 'n') F.byNpc.set(+x.key.slice(1), x);
    const a = World.active(), mine = a && B.ships.find(x => x && x.ext && x.owner === Online.net.me && x.sid === a.id);
    if (mine && F.meId == null && !mine.dead && !mine.fled) { F.meId = mine.id;
      // ВЕРНУЛСЯ В ИДУЩИЙ БОЙ (корабль без связи вёл ИИ боя — ТЗ §11.7): корабль страницы — туда, где он в бою, в ручной режим
      if (Math.hypot(mine.x - ship.x, mine.y - ship.y) > 30) { if (ship.state !== 'manual') manualToggle(); Object.assign(ship, { x: mine.x, y: mine.y, vx: mine.vx, vy: mine.vy, heading: mine.heading }); if (!mine.ai) hzFeed('Связь восстановлена — корабль снова в ваших руках', true); }
      else if (!F.asked && !mine.ai) hzFeed('На вас напали — бой', true); }
    F.me = mine && F.meId === mine.id && !mine.dead && !mine.fled ? mine : null;
    // корабль ведёт ИИ боя (связи не было): страница идёт за ним, пока сервер не вернёт управление
    if (F.me && mine.ai) { if (ship.state !== 'manual') manualToggle(); Object.assign(ship, { x: mine.x, y: mine.y, vx: mine.vx, vy: mine.vy, heading: mine.heading }); F.ai = true; }
    else if (F.ai && F.me) { F.ai = false; hzFeed('Связь восстановлена — корабль снова в ваших руках', true); }
    F.acc = 0; F.fresh = true;
    netStep(0);   // гибель и выход — сразу, даже если это последнее сообщение боя
    if (m.over && fight === F && typeof Dip !== 'undefined') for (const id of m.dead || []) { const v = npcView.find(x => x.ship.id === id); if (v) Dip.kill(hostKey(v), id); }   // дипломатия: сбитый корабль фракции −4 (участник боя)
    if (m.over && fight === F) { if (F.asked && typeof Law !== 'undefined') Law.ended(sys.gstar.id); fight = null; drawCPanel(); hzFeed('Бой окончен: ' + m.why + (m.dead && m.dead.length ? ' · уничтожено кораблей: ' + m.dead.length : ''), true); }
  }
  function netStep(dt) {
    const F = fight; if (!F || !F.net) return; F.acc += dt;
    const a = World.active(), B = F.B;
    if (F.meId != null) { const x = B.ships[F.meId - 1];
      if (x && x.dead) { F.meId = null; F.me = null;
        if (a && !a.dead) { Object.assign(a, { dead: true, deadAt: Date.now(), deadWhy: 'уничтожен в бою' }); shipLost(a, 'бой', x.decks.some(d => d.sector === CITADEL_SECTOR && d.dead)); }
        return; }
      if (x && x.fled) { F.meId = null; F.me = null; hzFeed('Вы вышли из боя' + (x.fledWhy ? ': ' + x.fledWhy : ''), true); drawCPanel(); return; } }
    const me = F.me; if (!me || !a || a.dead) return;
    Object.assign(me, { x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy, heading: ship.heading, h: shipH() });
    const P = gunPrefs(), mode = {}; for (const g of me.guns) mode[g.id] = gunMode(g, P); for (const e of shipEcms()) mode[e.id] = gunMode(e, P);   // и режимы РЭБ
    const prio = prioList.map(simIdOf).filter(x => x != null); if (prio.length) me.target = prio[0];
    const A = me.manualAim && me.manualAim.until >= B.t ? me.manualAim : null;
    F.ctlT += dt; if (F.ctlT >= (A ? 0.15 : 0.5) || !!A !== !!F.aimSent) { F.ctlT = 0; F.aimSent = !!A; Online.send({ t: 'bctl', ts: simT, star: sys.gstar.id, mode, prio, ghost: ship.state !== 'manual', aim: A ? { id: A.id, x: A.x, y: A.y, h: A.h } : null }); }   // нажали или отпустили кнопку — серверу сразу
    if (!F.fresh) return; F.fresh = false;
    const dmg = {}, shields = {}; for (const d of me.decks) if (d.dmg > 0) dmg[d.key] = d.dmg; for (const h of me.shields) shields[h.id] = h.charge;
    const lost = Ship.battleSync(a, { dmg, dead: me.decks.filter(d => d.dead).map(d => d.key), shields, ammo: me.ammo });
    for (const k of lost) { const [rr, cc] = k.split(':').map(Number); hzFeed('Разрушена палуба «' + SECTOR_NAMES[deckSector(rr, cc)] + '» (' + k + ') — её модули не работают', true); }
    for (const g of me.guns) { gunReady[g.id] = simT + Math.max(0, (g.ready || 0) - B.t); if (g.key === 'gun_energy') { gunQ[g.id] = g.q ?? 1; beamEnd[g.id] = g.beam ? simT + 1 : 0; } }
    const hull = me.decks.reduce((x, d) => x + (d.dmg || 0), 0);
    if (F.hull0 != null && me.hitT !== F.hit0 && (hull > F.hull0 + 1e-6 || me.shotT !== F.shot0)) takeHit();
    F.hit0 = me.hitT; F.shot0 = me.shotT; F.hull0 = hull;
  }
  if (window.Online && Online.onBattle) Online.onBattle(m => netBattle(m));
  // закон (js/law.js): бои кораблей мира — на этом экране; требование истекло или игрок выбрал бой — бой начинает страница
  if (typeof Law !== 'undefined') { Law.liveHook = lawLive;
    if (typeof LawUI !== 'undefined') LawUI.onAttack = a => { if (fight && fight.me || !sys || a.star !== sys.gstar.id || (World.active() || {}).id !== a.toSid || ['landed', 'landing'].includes(ship.state)) return false;
      if (Colony.isHuman(a.from)) return !!(window.OURO_NET && liveNow(a.from, a.sid) && netPvp({ me: a.from, id: a.sid }));   // требовал игрок — бой с ним у сервера (ТЗ §11.7)
      if (!npcView.some(v => v.ship.id === a.sid)) npcView = Npc.shipsView(Date.now()).concat(kileoViews()); return !!fightStart(a.sid, a.kind === 'demand'); }; }
  // ОСТОВЫ В ЭТОЙ СИСТЕМЕ: погибшие корабли игрока, колоний NPC, торговцев и их станций с местом в космосе (sx, sy), не разобранные, не на тросе, моложе
  // World.WRECK_MS. Рисунок — серый корпус из уцелевших палуб; наведение — что это и сколько палуб уцелело.
  let wreckDrawn = [];
  function wrecksHere() {
    const here = sys.gstar.id, now = Date.now(), out = [], ttl = World.WRECK_MS || 3600000;
    const me = World.active(), mine = sh => me && sh.towedBy === me.id;   // свой трос — остов при корабле, срок не идёт
    const add = (sh, who) => { if (sh && sh.dead && !sh.scrapped && !sh.stolen && (!sh.towedBy || mine(sh)) && sh.star === here && sh.sx != null && (mine(sh) || now - (sh.deadAt || now) < ttl) && !out.some(x => x.sh === sh)) out.push({ sh, who }); };
    for (const sh of World.fleet()) if (sh !== World.active()) add(sh, 'ваш корабль');   // активный рисует экран сам
    for (const sh of (World.wrecks ? World.wrecks() : [])) add(sh, 'ваш прежний корабль');
    for (const e of World.npcList()) { const c = e.col || {}; for (const sh of (c.fleet || []).concat(c.rescuer ? [c.rescuer] : [], c.prizes || [], c.wrecks || [])) add(sh, 'колония NPC'); }
    for (const t of (World.traderList ? World.traderList() : [])) for (const sh of [t.ship, t.ship2, t.rescue].concat((t.station && t.station.fleet) || [], t.prizes || [], t.wrecks || [], (t.station && t.station.wrecks) || [])) add(sh, 'торговец #' + (t.id - Npc.TRADER_ID));
    return out;
  }
  const wreckDesign = sh => { const D = shipDesign(sh); if (!D) return null; const gone = new Set(sh.deckDead || []); return Object.assign({}, D, { decks: D.decks.filter(k => !gone.has(k[0] + ':' + k[1])) }); };
  function drawWrecks() {
    wreckDrawn = [];
    const style = { fill: '#5d6270', stroke: '#2f333c', line: 1 };
    for (const w of wrecksHere()) { const d = wreckDesign(w.sh); if (!d || !d.decks.length) continue;
      if (w.sh.towedBy) { const back = (Scene3D.hullLen(d) + Scene3D.hullLen(shipDesign(World.active()))) * 0.8; w.sh.sx = ship.x - Math.cos(ship.heading) * back; w.sh.sy = ship.y - Math.sin(ship.heading) * back; w.sh.sh = ship.heading; }   // на тросе — за кормой
      const hh = v3 ? Scene3D.shipHeight(d) : 0, p = toScreen(w.sh.sx, w.sh.sy, hh); if (p.behind || p.x < -30 || p.y < -30 || p.x > cam.W + 30 || p.y > cam.H + 30) continue;
      wreckDrawn.push({ x: p.x, y: p.y, w });
      const wl = shipLod(shipPx(d, w.sh.sx, w.sh.sy, hh));
      if (wl !== 'hull') { shipSign(p.x, p.y, scrAng(w.sh.sx, w.sh.sy, w.sh.sh || 0, hh), wl, '#8a909c', wl === 'dot' ? 'остов' : null); continue; }
      if (v3) { npcMesh.push({ id: 'w' + w.sh.id, design: d, style, minPx: 0, x: w.sh.sx, y: w.sh.sy, h: hh, heading: w.sh.sh || 0 }); continue; }
      const L = Scene3D.hullLen(d) * kAt(w.sh.sx, w.sh.sy, 0);
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(w.sh.sh || 0); drawShipBody(ctx, d, L, style); ctx.restore(); }
  }
  const wreckAt = (sx, sy) => { let best = null; for (const n of wreckDrawn) { const d = Math.hypot(n.x - sx, n.y - sy); if (d < 12 && (!best || d < best.d)) best = { d, w: n.w }; } return best; };
  // рисунок стычки: выстрелы, вспышки, аппараты, щиты и прочность кораблей в бою (общий BattleDraw)
  // ПЛАВНЫЙ ПОКАЗ (жалоба пользователя 2026-12-27: «трясётся в полёте»): ядро шагает по FIGHT_DT, кадры чаще — рисуем между двумя последними шагами,
  // на время рисунка подставляя положение и курс в корабли ядра (кроме корабля игрока — его ведёт игра), потом возвращаем.
  function keepPrev(B) { for (const s of B.ships) { s._px = s.x; s._py = s.y; s._ph = s.heading; } }
  function lerpIn(B, a) { const out = [];
    for (const s of B.ships) { if (s.ext || s._px == null) continue; out.push([s, s.x, s.y, s.heading]); let dh = s.heading - s._ph; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      s.x = s._px + (s.x - s._px) * a; s.y = s._py + (s.y - s._py) * a; s.heading = s._ph + dh * a; }
    return () => { for (const [s, x, y, h] of out) { s.x = x; s.y = y; s.heading = h; } }; }
  let roomDrawn = [];
  function drawFight() {
    if (!fight) return; const B = fight.B, dF = fight.dt || FIGHT_DT, lag = Math.max(0, dF - fight.acc), back = lerpIn(B, 1 - lag / dF); roomDrawn = [];
    if (fight.net && !fight.local) BatNet.shotsAt(fight, B.t - dF + Math.min(fight.acc, dF * 2));   // выстрелы — по событиям, на мгновение показа
    try {
      BattleDraw.shots(ctx, B, toScreen, fight.net && !fight.local ? 0 : lag); BattleDraw.fx(ctx, B, toScreen, kAt); if (BattleDraw.ecm) BattleDraw.ecm(ctx, B, toScreen, kAt);   // РЭБ: радиолуч и всполохи
      for (const x of B.ships) { if (!BattleSim.alive(x)) continue; const hh = BattleDraw.hOf(x), p = toScreen(x.x, x.y, hh); if (p.behind) continue;
        // корпус корабля комнаты — как корабль NPC на карте (3D — сеткой по палубам, 2D — силуэтом палуб), в цвете стороны; корабль игрока рисует игра
        if (fight.room && !x.craft && !x.ext && x.D) { const st = BattleDraw.SIDE[x.side], rl = shipLod(shipPx(x.D, x.x, x.y, hh));
          if (rl !== 'hull') shipSign(p.x, p.y, scrAng(x.x, x.y, x.heading, hh), rl, st.stroke, rl === 'dot' ? x.design : null);
          else if (v3) npcMesh.push({ id: 'rm' + x.id, design: x.D, style: st, minPx: 0, x: x.x, y: x.y, h: hh, heading: x.heading });
          else { const Lb = Scene3D.hullLen(x.D) * kAt(x.x, x.y, hh); ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(x.heading); drawShipBody(ctx, x.D, Lb, st); ctx.restore(); }
          roomDrawn.push({ x: p.x, y: p.y, s: x }); }
        const L = Math.max(x.craft ? 5 : 9, x.len * kAt(x.x, x.y, hh) * 0.6);
        if (x.craft) BattleDraw.craft(ctx, x, p, L); else BattleDraw.bars(ctx, x, p, L); }
    } finally { back(); }
  }
  // ---------- БОЕВАЯ КОМНАТА НА КАРТЕ СИСТЕМЫ ----------
  // Слова пользователя 2026-12-27: «добейся того, чтоб в боевой комнате всё было 1 в 1, как при бое в системе 12 на 12»; «случайную систему для того из галактики
  // бери реальную»; «и давай игроку 1 корабль», «полностью под управление»; «в конце боя статистику показывай его».
  // system.html?room=1[&seed=N][&fleet=K][&star=ID] — ПЕСОЧНИЦА (World.sandbox: мир читается, ничего не сохраняется). Звезда — настоящая звезда галактики
  // игры по зерну; бой — то же ядро BattleSim.create (звенья 4 × 3 на сторону), рисунок — тот же, что у стычки в игре (drawFight). Корабль игрока — ведущий
  // первого звена стороны А, внешний (ext): его ведёт игрок ручным управлением, стреляют его орудия; остальные 23 — ИИ боя. Корабли NPC мира в комнате не
  // показаны. Конец — одна сторона уничтожена или прошло ROOM_LIMIT с — таблица итога (BattleDraw.report), строка игрока помечена.
  const ROOM_LIMIT = 900;
  const ROOM_FLEETS = {
    // ВСЕ ТИПЫ (слово пользователя 2026-12-27: «в боевой комнате смесь сделай, чтоб были и кинетические корабли щитовые и ангарные — все типы»): звенья —
    // кинетика со щитами, лучи, ракеты, носители всех трёх видов аппаратов; корабль игрока — Щитоносец Дальний (кинетика)
    all: { name: 'Все типы', w: () => [['Щитоносец Дальний', 'Щитоносец Скоростной', 'Штурмовик Охраны'], ['Лучевой Рейдер Скоростной', 'Лучевой Рейдер', 'Лучевой Рейдер'],
      ['Ракетный Сторож', 'Ракетный Сторож', 'Ракетный Сторож'], ['Носитель Истребителей', 'Носитель Штурмовой', 'Носитель Торпедный']] },
    mixed: { name: 'Смешанные звенья', w: () => BattleSim.WINGS },
    typed: { name: 'Звенья по типу оружия', w: () => BattleSim.WINGS_TYPED },
    hangar: { name: 'Носители, кинетика, лучи', w: () => [
      ['Щитоносец Скоростной', 'Штурмовик Охраны', 'Щитоносец Дальний'],
      ['Лучевой Рейдер Скоростной', 'Лучевой Рейдер', 'Лучевой Рейдер'],
      ['Носитель Истребителей', 'Носитель Штурмовой', 'Носитель Торпедный'],
      ['Носитель Истребителей', 'Штурмовик Охраны', 'Лучевой Рейдер']] },
  };
  function roomInit() {
    const q = new URLSearchParams(location.search), gal = World.galaxy();
    let seed = +q.get('seed'); if (!(seed > 0)) seed = 1 + Math.floor(Math.random() * 99999);
    const fleet = ROOM_FLEETS[q.get('fleet')] ? q.get('fleet') : 'all', star = parseInt(q.get('star'), 10);
    if (!(star >= 0 && star < gal.stars.length)) {   // звезда по зерну — в адрес, чтобы World прочёл её как текущую (World.currentStarId)
      const r = mulberry32(hashSeed(seed) >>> 0); location.replace('system.html?room=1&seed=' + seed + '&fleet=' + fleet + '&star=' + Math.floor(r() * gal.stars.length)); return null; }
    return { seed, fleet, star: gal.stars[star], over: false, meDead: false };
  }
  // ВЫБОР КОРАБЛЕЙ ПЕРЕД БОЕМ (слово пользователя 2026-12-27: «в боевой комнате перед боем дай выбрать корабли сторон списком кораблей справа и слева, где
  // корабль игрока первый в списке (тоже можно выбрать из библиотеки); при нажатии в списке можно посмотреть модули и характеристики корабля»): две колонки по
  // 12 мест (4 звена × 3), в каждом — любая сборка библиотеки; первое место стороны А — корабль игрока. Щелчок по месту — карточка сборки (roomInfo): модули
  // по палубам, масса, разгон, поворот, энергия, прочность, щиты, радар, орудия, ангары, цена. Выбор помнится (ouro.v3.room.sides) для «Нового боя» и «Заново».
  const ROOM_SIDES_KEY = 'ouro.v3.room.sides', ROOM_N = 12;
  const roomLib = () => { const L = typeof loadDesigns === 'function' ? loadDesigns() : SHIP_LIBRARY, seen = new Set(), out = [];
    for (const d of L) if (d && d.name && d.decks && d.decks.length && !seen.has(d.name)) { seen.add(d.name); out.push(d); } return out; };
  const armed = d => designPlaced(d).some(p => GUN_ANIM[p.key] || p.key === 'hangar');
  function roomSides() {
    const names = new Set(roomLib().map(d => d.name)), base = ROOM_FLEETS[ROOM.fleet].w().flat();
    let S = null; try { S = JSON.parse(localStorage.getItem(ROOM_SIDES_KEY) || 'null'); } catch (_) { /* нет — из состава */ }
    const fix = a => Array.from({ length: ROOM_N }, (_, i) => a && names.has(a[i]) ? a[i] : base[i % base.length]);
    return { a: fix(S && S.a), b: fix(S && S.b) };
  }
  function roomInfo(name) {
    const d = findDesign(name), tbl = partsTable(); if (!d || d.name !== name) return '<i>нет сборки</i>';
    const st = shipStats(d, designFuel(d)), tot = tbl ? shipTotals(tbl, d, 1, null, 1, 1) : null, P = designPlaced(d), f = (v, n = 0) => (+v).toLocaleString('ru-RU', { maximumFractionDigits: n });
    const hp = Colony.deckDurs({ design: name }).reduce((a, x) => a + (x.dur || 0), 0), sh = shieldMounts(d), radT = Math.max(1, ...P.filter(p => p.key === 'radar').map(p => p.tier));
    const guns = {}; for (const g of gunMounts(d)) { const k = g.key + ':' + g.tier; (guns[k] = guns[k] || { g, n: 0 }).n++; }
    const gunRows = Object.values(guns).map(({ g, n }) => `<tr><td>${(SHIP_PART[g.key] || {}).name || g.key} ${g.tier} ур. × ${n}</td><td>урон ${gunDamage(g.key, g.tier)}</td><td>${f(g.range / AU, 1)} а. е.</td><td>${g.key === 'gun_missile' ? f(missileVmax(g.tier) / AU, 1) : f(gunSpeed(g.key, g.tier) / AU, 1)} а. е./с</td></tr>`).join('');
    const hang = P.filter(p => p.key === 'hangar').map(p => (CRAFT_KIND[p.tier] || {}).name + ' × ' + ((CRAFT_KIND[p.tier] || {}).n || 0)).join(', ');
    const decks = d.decks.map(([r, c, mods]) => { const ms = P.filter(p => p.deck[0] === r && p.deck[1] === c).map(p => ((SHIP_PART[p.key] || {}).name || p.key) + (p.tier > 1 ? ' ' + p.tier : '')).join(', ');
      return `<tr><td>${r}:${c}</td><td>${SECTOR_NAMES[deckSector(r, c)]}</td><td>${ms || '—'}</td></tr>`; }).join('');
    const price = typeof valueOfComps === 'function' ? valueOfComps(shipCost(null, d)) : 0;
    return `<b>${name}</b> · ${typeof shipClassName === 'function' ? shipClassName(d) : ''} · палуб ${d.decks.length}<div class="rs-kv">` +
      `<span>Масса</span><b>${f(tot ? tot.mass : st.mass)} т</b><span>Разгон</span><b>${f(st.accel, 1)} ед./с² (${f(st.accel / AU, 2)} а. е./с²)</b><span>Поворот</span><b>${f(turnRateOf(st.accel || 0), 2)} рад/с</b>` +
      `<span>Энергия</span><b>даёт ${f(tot ? tot.energySupply : 0)}/с, тяга берёт ${f(tot ? tot.energyThrust || 0 : 0)}/с</b><span>Прочность палуб</span><b>${f(hp)}</b>` +
      `<span>Щиты</span><b>${sh.length ? sh.map(h => h.cap).join(' + ') : 'нет'}</b><span>Радар</span><b>${f(radarRange(radT) / AU)} а. е.</b><span>Ангары</span><b>${hang || 'нет'}</b><span>Цена</span><b>${f(price)} крипты</b></div>` +
      (gunRows ? `<table class="rs-t"><tr><th>Орудие</th><th>Урон</th><th>Дальность</th><th>Скорость</th></tr>${gunRows}</table>` : '<div>орудий нет</div>') +
      `<table class="rs-t"><tr><th>Палуба</th><th>Сектор</th><th>Модули</th></tr>${decks}</table>`;
  }
  function roomSetup() {
    const tbl = typeof partsTable === 'function' ? partsTable() : null; if (!tbl) { setTimeout(roomSetup, 200); return; }   // таблица компонентов грузится с сервера
    // ТИП И КЛАСС НА СТОРОНЕ (слово пользователя 2026-12-28: «сделай там в настройках возможность выбора типа кораблей на стороне и размера (класса)»): у каждой
    // стороны — фильтр «тип» (по оружию: каких орудий ≥ 60 % слотов, ангар — носители, иначе смешанные) и «класс» (по числу палуб, shipClass); списки мест стороны
    // показывают только подходящие сборки, «Заполнить» ставит их по звеньям (звено — 3 одной сборки). Фильтры помнятся (ouro.v3.room.filt).
    const S = roomSides(), lib = roomLib();
    const KIND_OF = { gun_kinetic: 'кинетика', gun_energy: 'лучи', gun_missile: 'ракеты', hangar: 'носители' };
    const kindOf = d => { const c = {}; for (const q of designPlaced(d)) if (KIND_OF[q.key]) c[q.key] = (c[q.key] || 0) + q.size; const t = Object.values(c).reduce((x, y) => x + y, 0);
      if (!t) return 'без оружия'; if (c.hangar) return 'носители'; const [k, v] = Object.entries(c).sort((x, y) => y[1] - x[1])[0]; return v / t >= 0.6 ? KIND_OF[k] : 'смешанные'; };
    const clsOf = d => shipClass(d.decks.length).name.split(' ')[0];
    const KINDS = ['кинетика', 'лучи', 'ракеты', 'смешанные', 'носители'], CLASSES = [...new Set(lib.filter(armed).map(clsOf))].sort((x, y) => SHIP_CLASSES.findIndex(c => c.name.startsWith(x)) - SHIP_CLASSES.findIndex(c => c.name.startsWith(y)));
    const FILT_KEY = 'ouro.v3.room.filt'; let filt = { a: { kind: '', cls: '' }, b: { kind: '', cls: '' } }; try { Object.assign(filt, JSON.parse(localStorage.getItem(FILT_KEY) || '{}')); } catch (_) { /* по умолчанию — все */ }
    const fits = (d, k) => (!filt[k].kind || kindOf(d) === filt[k].kind) && (!filt[k].cls || clsOf(d) === filt[k].cls);
    // группы: проверенные боями (лучевые лучшие, отобранные типовые) — первыми; «Боевые» — только боевые сборки библиотеки (battle: true); гражданские с орудием
    // (клиперы, баржи) — в «Прочих» и в «Заполнить» не идут (слово пользователя 2026-12-28: «почему типовые сборки в кинетике вместо боевых сборок протестированных»)
    const tested = d => d.beam || d.typ || /^Опыт /.test(d.name);
    const grp = L => [['Лучевые лучшие', L.filter(d => d.beam)], ['Типовые', L.filter(d => d.typ && !d.beam)], ['Боевые', L.filter(d => d.battle && !tested(d))],
      ['Опытные', L.filter(d => /^Опыт /.test(d.name))], ['Прочие', L.filter(d => !d.battle && !tested(d))]];
    const opts = (sel, k) => grp(lib.filter(d => d.name === sel || fits(d, k))).map(([g, L]) => L.length ? '<optgroup label="' + g + '">' + L.map(d => '<option' + (d.name === sel ? ' selected' : '') + '>' + d.name + '</option>').join('') + '</optgroup>' : '').join('');
    const col = (k, side) => S[k].map((n, i) => `<div class="rs-row${k === 'a' && !i ? ' me' : ''}" data-k="${k}" data-i="${i}"><span>${k === 'a' && !i ? 'вы' : (Math.floor(i / 3) + 1) + '.' + (i % 3 + 1)}</span><select>${opts(n, k)}</select></div>`).join('');
    const fbar = k => `<div class="rs-filt" data-k="${k}"><select class="rs-kind" title="Тип кораблей стороны"><option value="">все типы</option>${KINDS.map(x => '<option' + (filt[k].kind === x ? ' selected' : '') + '>' + x + '</option>').join('')}</select>` +
      `<select class="rs-cls" title="Класс (размер) кораблей стороны"><option value="">все классы</option>${CLASSES.map(x => '<option' + (filt[k].cls === x ? ' selected' : '') + '>' + x + '</option>').join('')}</select><button class="rs-fill" title="Поставить подходящие сборки по звеньям">Заполнить</button><span class="rs-note"></span></div>`;
    let box = $('room-setup'); if (!box) { box = document.createElement('div'); box.id = 'room-setup'; box.className = 'glass'; document.body.appendChild(box); }
    box.innerHTML = `<div class="rs-head"><b>Боевая комната · ${sys.gstar.name}</b> · выберите корабли сторон (звенья по 3), щелчок по строке — модули и характеристики</div>` +
      `<div class="rs-cols"><div class="rs-col"><div class="rs-h A">Сторона А</div>${fbar('a')}<div class="rs-list" data-k="a">${col('a')}</div></div><div id="rs-info" class="rs-info"></div><div class="rs-col"><div class="rs-h B">Сторона Б</div>${fbar('b')}<div class="rs-list" data-k="b">${col('b')}</div></div></div>` +
      `<div class="rs-foot"><select id="rs-preset"><option value="">Состав…</option>${Object.entries(ROOM_FLEETS).map(([k, f]) => '<option value="' + k + '">' + f.name + '</option>').join('')}</select> <button id="rs-mirror">Б = А</button> <button id="rs-go" class="primary">В бой</button> <a class="btn" href="menu.html">Выйти</a></div>`;
    box.hidden = false;
    const read = () => { const o = { a: [], b: [] }; for (const r of box.querySelectorAll('.rs-row')) o[r.dataset.k][+r.dataset.i] = r.querySelector('select').value; return o; };
    const keep = () => { try { localStorage.setItem(ROOM_SIDES_KEY, JSON.stringify(read())); } catch (_) { /* не запомнится */ } };
    const show = r => { for (const x of box.querySelectorAll('.rs-row.on')) x.classList.remove('on'); r.classList.add('on'); $('rs-info').innerHTML = roomInfo(r.querySelector('select').value); };
    for (const r of box.querySelectorAll('.rs-row')) { r.addEventListener('click', () => show(r)); r.querySelector('select').addEventListener('change', () => { keep(); show(r); }); }
    show(box.querySelector('.rs-row'));
    const bindRows = el => { for (const r of el.querySelectorAll('.rs-row')) { r.addEventListener('click', () => show(r)); r.querySelector('select').addEventListener('change', () => { keep(); show(r); }); } };
    const relist = k => { const o = read(); S[k] = o[k]; const el = box.querySelector('.rs-list[data-k="' + k + '"]'); el.innerHTML = col(k); bindRows(el); };
    for (const fb of box.querySelectorAll('.rs-filt')) { const k = fb.dataset.k;
      const upd = () => { filt[k] = { kind: fb.querySelector('.rs-kind').value, cls: fb.querySelector('.rs-cls').value }; try { localStorage.setItem(FILT_KEY, JSON.stringify(filt)); } catch (_) { /* не запомнится */ } relist(k); };
      fb.querySelector('.rs-kind').onchange = upd; fb.querySelector('.rs-cls').onchange = upd;
      // «все типы» — звенья по очереди разных типов (кинетика, лучи, ракеты, смешанные, носители — какие есть), внутри типа — разные сборки по порядку групп
      // (слово пользователя 2026-12-28: «выбираю все типы … и всё равно только лучевые в команде»); нет сборок — надпись в окне, места не меняются
      fb.querySelector('.rs-fill').onclick = () => { const L = grp(lib.filter(d => armed(d) && fits(d, k))).filter(([g]) => g !== 'Прочие').flatMap(([, x]) => x);
        const note = fb.querySelector('.rs-note'); note.textContent = L.length ? '' : 'нет сборок: ' + (filt[k].kind || 'все типы') + ' · ' + (filt[k].cls || 'все классы');
        if (!L.length) return;
        const by = {}; for (const d of L) (by[kindOf(d)] = by[kindOf(d)] || []).push(d);
        const kinds = filt[k].kind ? [filt[k].kind] : KINDS.filter(x => by[x]), used = {};
        const wing = j => { const kd = kinds[j % kinds.length], list = by[kd], n = used[kd] = (used[kd] || 0); used[kd]++; return list[n % list.length].name; };
        const W4 = [0, 1, 2, 3].map(wing);
        S[k] = Array.from({ length: ROOM_N }, (_, i) => W4[Math.floor(i / 3)]); const el = box.querySelector('.rs-list[data-k="' + k + '"]'); el.innerHTML = col(k); bindRows(el); keep(); show(el.querySelector('.rs-row')); }; }
    $('rs-preset').onchange = e => { const f = ROOM_FLEETS[e.target.value]; if (!f) return; const L = f.w().flat(); for (const r of box.querySelectorAll('.rs-row')) r.querySelector('select').value = L[+r.dataset.i % L.length]; keep(); show(box.querySelector('.rs-row')); };
    $('rs-mirror').onclick = () => { const o = read(); for (const r of box.querySelectorAll('.rs-row[data-k="b"]')) r.querySelector('select').value = o.a[+r.dataset.i]; keep(); };
    $('rs-go').onclick = () => { keep(); box.hidden = true; const o = read(), w = a => [0, 1, 2, 3].map(j => a.slice(j * 3, j * 3 + 3)); roomStart(w(o.a), w(o.b)); };
  }
  function roomStart(wa, wb) {
    const tbl = partsTable();
    const B = BattleSim.create({ seed: ROOM.seed, tbl, ai: true, wings: wa, wingsB: wb, sys, star: sys.gstar });
    // корабль игрока — ведущий звена стороны А с первой сборкой списка (звенья ядро ставит в своём порядке)
    const me = B.ships.find(s => s.side === 0 && !s.craft && s.slot === 0 && s.design === wa[0][0]) || B.ships.find(s => s.side === 0 && !s.craft); me.ext = true; me.key = 'me';
    const a = World.active();   // песочница: корабль игрока меняется только в памяти страницы
    for (const k of ['deckDead', 'shieldQ', 'mods', 'sos', 'route', 'tow', 'towedBy', 'mine', 'deadAt', 'deadWhy', 'sx', 'sy']) delete a[k];
    Object.assign(a, { design: me.design, deckDmg: {}, dead: false, cargo: Object.assign({}, me.ammo), tank: SHIP_GEN_KEEP, pax: 0 });
    try { a.food = Ship.lifeCap(tbl, Ship.stats(tbl, a), a); } catch (_) { /* без ЖО ручное управление закрыто SOS */ }
    Object.assign(ship, shipFromDesign()); if (ship.state === 'landed') ship.state = 'orbit';
    manualToggle();
    Object.assign(ship, { x: me.x, y: me.y, vx: 0, vy: 0, heading: me.heading });
    fight = { B, me, byNpc: new Map(), views: [], acc: 0, farT: 0, owner: null, room: true };
    ROOM.B = B; selected = null; pick = null; renderCard(true); roomUi();   // карточка стартовой планеты в комнате не нужна
    hzFeed('Боевая комната: ' + sys.gstar.name + ' · вы — «' + me.design + '» (сторона А) · орудия в автоогне, левая кнопка — ручные орудия, правая — отметить цель, Пробел — камера за нос', true);
  }
  // ПЕРЕСАДКА (слово пользователя 2026-12-27: «когда корабль погиб в боевой комнате, нет переключения на другой»): погиб корабль игрока — управление переходит
  // к живому кораблю своей стороны (сначала своего звена, затем любому): он становится внешним (ext), его сборка, урон палуб, щиты и боезапас — кораблю
  // игрока (песочница, в памяти), камера и ручное управление — на нём.
  function roomSwitch() {
    const { B, me } = fight, L = B.ships.filter(x => x.side === me.side && !x.craft && !x.ext && BattleSim.alive(x)), n = L.find(x => x.wing === me.wing) || L[0];
    if (!n) return false;
    me.ext = false; n.ext = true; n.key = 'me'; n.fireReq = null; fight.me = n;
    const a = World.active(), tbl = partsTable();
    Object.assign(a, { design: n.design, cargo: Object.assign({}, n.ammo), dead: false, deckDmg: {}, shieldQ: {} });
    for (const d of n.decks) if (d.dmg > 0) a.deckDmg[d.key] = d.dmg; a.deckDead = n.decks.filter(d => d.dead).map(d => d.key); if (!a.deckDead.length) delete a.deckDead;
    for (const h of n.shields) a.shieldQ[h.id] = h.charge;
    try { a.food = Ship.lifeCap(tbl, Ship.stats(tbl, a), a); } catch (_) { /* ЖО — как было */ }
    Object.assign(ship, shipFromDesign(), { x: n.x, y: n.y, vx: n.vx, vy: n.vy, heading: n.heading, state: 'manual' });
    view3.base = n.heading; view3.off = 0; setFollow(true); combatView();
    hzFeed('Ваш корабль уничтожен — управление на «' + n.design + '»', true);
    return true;
  }
  function roomCheck() {
    const { B, me } = fight;
    if (!ROOM.meDead && !BattleSim.alive(me) && !roomSwitch()) { ROOM.meDead = true; hzFeed('Ваш корабль уничтожен, своих кораблей не осталось — бой идёт дальше', true); }
    if (!ROOM.over && (B.over || B.t >= ROOM_LIMIT)) { ROOM.over = true; roomResults(); }
  }
  const roomShipAt = (sx, sy) => { let best = null, bd = 14; for (const n of roomDrawn) { const d = Math.hypot(n.x - sx, n.y - sy); if (d < bd) { bd = d; best = n.s; } } return best; };
  function roomTarget(s) {
    let last = { x: s.x, y: s.y, vx: s.vx, vy: s.vy, h: BattleDraw.hOf(s) };
    return { key: 'rm' + s.id, name: s.design + ' (' + (s.side ? 'Б' : 'А') + ')', open: () => {},
      at: () => { const x = fight && BattleSim.ship(fight.B, s.id); if (x && BattleSim.alive(x)) last = { x: x.x, y: x.y, vx: x.vx, vy: x.vy, h: BattleDraw.hOf(x) }; return last; } };
  }
  const roomTargets = () => fight && fight.room ? fight.B.ships.filter(x => BattleSim.alive(x) && !x.craft && x.side !== fight.me.side).map(x => ({ w: { x: x.x, y: x.y }, T: roomTarget(x) })) : [];
  function roomUi() {
    // ПАНЕЛЬ КОМНАТЫ — в левом нижнем углу, в общем потоке панелей (#bot-l), не поверх приборов (слово пользователя 2026-12-27: «окно боевой комнаты никак не
    // убрать без последствий, убери его, чтоб не мешало, в иное место»); щелчок по заголовку сворачивает до строки (помнится)
    let bar = $('room-bar'); if (!bar) { bar = document.createElement('div'); bar.id = 'room-bar'; bar.className = 'glass'; const L = $('bot-l'); if (L) L.insertBefore(bar, L.firstChild); else document.body.appendChild(bar); }
    try { bar.classList.toggle('min', localStorage.getItem('ouro.v3.roombar') !== 'open'); } catch (_) { /* не запомнится */ }   // свёрнута, пока игрок сам не развернул (слово пользователя 2026-12-28)
    bar.innerHTML = '<b id="rm-head" title="Свернуть / развернуть">Боевая комната ▾</b> <span id="rm-info"></span> <span class="rm-more"><select id="rm-fleet">' + Object.entries(ROOM_FLEETS).map(([k, f]) => '<option value="' + k + '"' + (k === ROOM.fleet ? ' selected' : '') + '>' + f.name + '</option>').join('') + '</select>' +
      ' <button id="rm-new">Новый бой</button> <button id="rm-again">Заново</button> <a class="btn" href="menu.html">Выйти</a></span>';
    $('rm-head').onclick = () => { const m = bar.classList.toggle('min'); try { localStorage.setItem('ouro.v3.roombar', m ? 'min' : 'open'); } catch (_) { /* не запомнится */ } };
    $('rm-new').onclick = () => { location.href = 'system.html?room=1&fleet=' + $('rm-fleet').value; };
    $('rm-again').onclick = () => { location.href = 'system.html?room=1&seed=' + ROOM.seed + '&fleet=' + $('rm-fleet').value + '&star=' + sys.gstar.id; };
    roomHud();
  }
  function roomHud() {
    const el = $('rm-info'); if (!el || !fight || !fight.room) return; const B = fight.B, n = k => B.ships.filter(s => s.side === k && !s.craft && BattleSim.alive(s)).length;
    el.innerHTML = sys.gstar.name + ' · бой ' + Math.floor(B.t) + ' с · <b style="color:' + BattleDraw.SIDE[0].ui + '">А ' + n(0) + '</b> · <b style="color:' + BattleDraw.SIDE[1].ui + '">Б ' + n(1) + '</b>' + (ROOM.meDead ? ' · вы погибли' : '');
  }
  function roomResults() {
    let box = $('room-res'); if (!box) { box = document.createElement('div'); box.id = 'room-res'; box.className = 'glass'; document.body.appendChild(box); }
    box.innerHTML = BattleDraw.report(fight.B, fight.me.id) + '<div style="margin-top:10px"><button id="rm-res-new">Новый бой</button> <button id="rm-res-close">Смотреть дальше</button> <a class="btn" href="menu.html">В меню</a></div>';
    box.hidden = false; $('rm-res-new').onclick = () => $('rm-new').onclick(); $('rm-res-close').onclick = () => { box.hidden = true; };
  }
  // БОЕВАЯ ПАНЕЛЬ (ТЗ §10.8, этап 6 боя в игре, слово пользователя 2026-12-27: «да, этап 6»): справа внизу, только в стычке — схема палуб своего корабля
  // (сетка 5 × 7 конструктора, нос вправо, цвет — доля прочности: зелёный → жёлтый → красный, разрушенная — тёмная с крестом, цитадель — золотая рамка,
  // орудие — точка цвета уровня, щит — синяя рамка), заряд щитов полосками, орудия значками (квадрат — кинетика, круг — луч, треугольник — ракеты; заливка
  // снизу — готовность, крест — палуба разрушена), боезапас трюма («Оружие» и энергоблоки по уровням) и цель — её палубы и прочность. Числа — из ядра боя
  // (fight.me / fight.B), своих расчётов нет. Щелчок — свернуть до строки (помнится в localStorage). Радар вне боя — План.
  const cpEl = document.getElementById('cpanel'), cpCv = document.getElementById('cp-cv'), CP_KEY = 'ouro.v3.cpanel';
  let cpMin = false, cpT = 0; try { cpMin = localStorage.getItem(CP_KEY) === 'min'; } catch (e) {}
  if (cpEl) cpEl.addEventListener('click', () => { cpMin = !cpMin; try { localStorage.setItem(CP_KEY, cpMin ? 'min' : ''); } catch (e) {} cpT = 0; drawCPanel(true); });
  const cpGun = t => (gunColor(t) || {}).body || '#ffd84d';
  const cpHue = f => 'hsl(' + Math.round(120 * Math.max(0, Math.min(1, f))) + ',62%,' + (38 + 8 * f) + '%)';
  const cpShare = S => { let d = 0, t = 0; for (const x of S.decks) { t += x.dur; d += Math.min(x.dur, x.dmg || 0); } const sh = S.shields.reduce((a, h) => a + h.charge, 0), shT = S.shields.reduce((a, h) => a + h.cap, 0);
    return { hull: t ? 1 - d / t : 0, sh: shT ? sh / shT : null }; };
  function cpDecks(g, S, x0, y0, cell) {
    const st = S.decks.length && S.decks[0].r >= STATION_GRID.base ? STATION_GRID.base : 0; if (st) { cell = cell * DECK_ROWS / STATION_GRID.n; x0 -= st * cell; y0 -= st * cell; }   // станция — сетка 8 × 8 в той же высоте
    const gunDeck = {}; for (const q of S.guns) gunDeck[q.deck[0] + ':' + q.deck[1]] = Math.max(gunDeck[q.deck[0] + ':' + q.deck[1]] || 0, q.tier);
    const shDeck = new Set(S.shields.map(h => h.deck));
    for (const d of S.decks) { const x = x0 + d.c * cell, y = y0 + d.r * cell, w = cell - 2;
      if (d.dead || !(d.dur > 0)) { g.fillStyle = '#23262d'; g.fillRect(x, y, w, w); g.strokeStyle = '#6b707c'; g.lineWidth = 1; g.beginPath(); g.moveTo(x + 2, y + 2); g.lineTo(x + w - 2, y + w - 2); g.moveTo(x + w - 2, y + 2); g.lineTo(x + 2, y + w - 2); g.stroke(); continue; }
      g.fillStyle = cpHue(1 - Math.min(d.dur, d.dmg || 0) / d.dur); g.fillRect(x, y, w, w);
      if (d.sector === CITADEL_SECTOR) { g.strokeStyle = '#e8c35a'; g.lineWidth = 1.5; g.strokeRect(x + 0.75, y + 0.75, w - 1.5, w - 1.5); }
      if (shDeck.has(d.key)) { g.strokeStyle = '#7fc4ff'; g.lineWidth = 1.5; g.strokeRect(x + 2.5, y + 2.5, w - 5, w - 5); }
      const gt = gunDeck[d.key]; if (gt && cell >= 12) { g.fillStyle = cpGun(gt); g.beginPath(); g.arc(x + w / 2, y + w / 2, Math.max(2, cell * 0.16), 0, Math.PI * 2); g.fill(); } }
  }
  function drawCPanel(force) {
    if (!cpEl) return;
    if (!fight || !fight.me) { if (!cpEl.hidden) cpEl.hidden = true; return; }
    const now = performance.now(); if (!force && now - cpT < 100) return; cpT = now;
    if (cpEl.hidden) cpEl.hidden = false;
    const { B, me } = fight, dpr = window.devicePixelRatio || 1, W = 264;
    const tgt = B.ships.find(x => x.id === me.target && BattleSim.alive(x)) || (fight.room || fight.net ? fight.B.ships.filter(x => x && !x.craft && x.side !== me.side) : [...fight.byNpc.values()].filter(x => x.side !== me.side)).filter(x => BattleSim.alive(x)).sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))[0];
    const perRow = 13, gunRows = Math.ceil(me.guns.length / perRow) || 0, H = cpMin ? 20 : 150 + gunRows * 20;
    if (cpCv.width !== Math.round(W * dpr) || cpCv.height !== Math.round(H * dpr)) { cpCv.width = Math.round(W * dpr); cpCv.height = Math.round(H * dpr); cpCv.style.height = H + 'px'; document.body.style.setProperty('--cpanel', cpEl.getBoundingClientRect().height + 'px'); }
    const g = cpCv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    g.font = '11px system-ui, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
    const my = cpShare(me), pct = v => Math.round(v * 100) + ' %';
    g.fillStyle = '#e6ecf7'; g.fillText('Бой · корпус ' + pct(my.hull) + (my.sh != null ? ' · щиты ' + pct(my.sh) : ''), 2, 9);
    g.textAlign = 'right'; g.fillStyle = '#8b97ad'; g.fillText(cpMin ? '▴' : '▾', W - 2, 9); g.textAlign = 'left';
    if (cpMin) return;
    // свой корабль — сетка 5 × 7, нос вправо
    cpDecks(g, me, 2, 22, 17);
    // щиты — полоски под схемой
    let y = 22 + 5 * 17 + 4;
    me.shields.forEach((h, i) => { const x = 2 + i * 30; g.fillStyle = '#1b2333'; g.fillRect(x, y, 26, 6); g.fillStyle = '#7fc4ff'; g.fillRect(x, y, 26 * (h.cap ? h.charge / h.cap : 0), 6); });
    if (!me.shields.length) { g.fillStyle = '#6b7690'; g.fillText('щитов нет', 2, y + 3); }
    // цель — справа
    const tx = 128;
    if (tgt) { const ts = cpShare(tgt), nm = (tgt.design || '') ;
      g.fillStyle = '#ff9a8a'; g.fillText('Цель', tx, 22 + 4); g.fillStyle = '#c9d3e6'; g.fillText(nm.length > 20 ? nm.slice(0, 19) + '…' : nm, tx + 30, 22 + 4);
      cpDecks(g, tgt, tx, 34, 10);
      const by = 34 + 5 * 10 + 4; g.fillStyle = '#1b2333'; g.fillRect(tx, by, 128, 6); g.fillStyle = cpHue(ts.hull); g.fillRect(tx, by, 128 * ts.hull, 6);
      if (ts.sh != null) { g.fillStyle = '#1b2333'; g.fillRect(tx, by + 9, 128, 4); g.fillStyle = '#7fc4ff'; g.fillRect(tx, by + 9, 128 * ts.sh, 4); }
      g.fillStyle = '#8b97ad'; g.fillText(pct(ts.hull) + (ts.sh != null ? ' · щиты ' + pct(ts.sh) : '') + ' · ' + Math.round(Math.hypot(tgt.x - me.x, tgt.y - me.y)) + ' ед.', tx, by + 22); }
    else { g.fillStyle = '#6b7690'; g.fillText('цели нет', tx, 26); }
    // орудия — значки: форма по типу, цвет по уровню, заливка снизу — готовность
    y = 122; const dead = new Set(me.decks.filter(d => d.dead).map(d => d.key));
    me.guns.forEach((q, i) => { const x = 2 + (i % perRow) * 20, yy = y + Math.floor(i / perRow) * 20, s = 15, c = cpGun(q.tier);
      const rd = q.key === 'gun_energy' ? (q.q ?? 1) : Math.max(0, Math.min(1, 1 - ((q.ready || 0) - B.t) / gunCycle(q.key)));
      const path = () => { g.beginPath(); if (q.key === 'gun_energy') g.arc(x + s / 2, yy + s / 2, s / 2, 0, Math.PI * 2); else if (q.key === 'gun_missile') { g.moveTo(x + s / 2, yy); g.lineTo(x + s, yy + s); g.lineTo(x, yy + s); g.closePath(); } else g.rect(x, yy, s, s); };
      g.save(); path(); g.clip(); g.fillStyle = '#1b2333'; g.fillRect(x, yy, s, s); g.globalAlpha = rd >= 1 ? 1 : 0.55; g.fillStyle = c; g.fillRect(x, yy + s * (1 - rd), s, s * rd); g.restore();
      path(); g.strokeStyle = rd >= 1 ? c : '#55607a'; g.lineWidth = 1.2; g.stroke();
      if (dead.has(q.deck[0] + ':' + q.deck[1])) { g.strokeStyle = '#ff5a4a'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, yy); g.lineTo(x + s, yy + s); g.moveTo(x + s, yy); g.lineTo(x, yy + s); g.stroke(); } });
    if (!me.guns.length) { g.fillStyle = '#6b7690'; g.fillText('орудий нет', 2, y + 7); }
    // боезапас — «Оружие» и энергоблоки по уровням
    const A = me.ammo || {}, part = (p, nm) => [1, 2, 3].map(t => A[p + t] > 0 ? t + ':' + Math.floor(A[p + t]) : '').filter(Boolean).join(' ') || '0';
    g.fillStyle = '#c9d3e6'; g.fillText('Оружие ' + part('weapon') + ' · энергоблоки ' + part('energy'), 2, y + gunRows * 20 + 8);
  }
  // ПРИОРИТЕТ ЦЕЛЕЙ АВТООГНЯ (слово пользователя 2026-12-19: «а также выбор приоритета целей»), на орудие (prefs.prio[id]):
  // выделенная цель; ближайший корабль; ближайшая станция. Цель годится, если она в секторе и на дальности орудия.
  const PRIO = [['pick', 'выделенная цель'], ['ship', 'ближайший корабль'], ['station', 'ближайшая станция']];
  function autoTarget(g, prio) {
    const ok = w => w && Math.hypot(w.x - ship.x, w.y - ship.y) <= g.range && inSector(g, w.x, w.y);
    if (prio === 'ship' || prio === 'station') {
      let best = null, bd = Infinity;
      const list = prio === 'ship'
        ? ROOM ? roomTargets() : npcView.filter(v => !npcGrounded(v)).map(v => ({ v, P: npcPosAt(v, simT) })).filter(x => x.P).map(x => ({ w: x.P.w, T: { key: 'sh' + x.v.ship.id, name: (x.v.ship.design || 'корабль') + ' #' + x.v.ship.id, at: () => { const k = npcTrack(x.v.ship.id, simT); return k; } } }))
        : stationsHere().map(({ b }) => ({ w: planetPos(b, simT), T: { key: 'st' + b.index, name: b.name, at: () => planetPos(b, simT) } }));
      for (const x of list) { const d = Math.hypot(x.w.x - ship.x, x.w.y - ship.y); if (d < bd && ok(x.w)) { bd = d; best = x.T; } }
      return best;
    }
    return pick && ok(pick.at()) ? pick : null;
  }
  // Автоогонь: в бою — каждое орудие с «авто», как только готово, по цели своего приоритета.
  function autoFire() {
    if (ship.state !== 'manual' || (fight && fight.me)) return;   // в бою режимы орудий ведёт ядро (extTarget)
    const P = gunPrefs();
    for (const g of shipGuns()) {
      if (gunMode(g, P) !== 'auto' || gunReadyK(g) < 1) continue;
      const T = prioList.find(x => { const w = x.at(); return w && Math.hypot(w.x - ship.x, w.y - ship.y) <= g.range && inSector(g, w.x, w.y); }); if (!T) continue;   // вне боя — только отмеченные цели (иначе автоогонь сам нападал бы на нейтральных)
      fireAt(T, { only: x => x.id === g.id, quiet: true });
    }
  }
  // Строка орудий вверху (в бою): ЛЕВЫЙ щелчок — вкл/выкл, ПРАВЫЙ — меню орудия: характеристики, автоогонь, приоритет целей
  // (слово пользователя 2026-12-19: «левая — включить/выключить, правая — открыть меню оружия: смотреть характеристики или включить и
  // выключить автоогонь»). Состояние — готово / перезарядка / выкл; «А» — автоогонь включён.
  const GUN_SHORT = { gun_kinetic: 'Кинетика', gun_energy: 'Луч', gun_missile: 'Ракеты' };
  let gunMenu = null;   // id орудия, чьё меню открыто
  function magOf(g) {
    if (g.key !== 'gun_kinetic') return null; const full = GUN_ANIM.gun_kinetic.shots;
    const c = fight && fight.me ? fight.me.guns.find(x => x.id === g.id) : null; if (!c) return { n: full, full };
    return { n: c.mag > 0 ? c.mag : c.burst ? 0 : (c.ready || 0) > fight.B.t ? 0 : full, full };
  }
  // МОДУЛИ РЭБ КОРАБЛЯ ИГРОКА (ядро — BattleSim ecmStep, режим — s.gunMode['ecm:i'], те же кнопки, что у орудий): А — глушит того, кто нанёс больше урона;
  // Р — выделенную цель; ПВО — анти-РЭБ, гасит один модуль РЭБ врага; выкл. Уровень — что глушит: 1 двигатель, 2 орудие, 3 радар.
  let ecmKey = null, ecmList = [];
  function shipEcms() { const d = shipDesign(World.active()); if (!d || !d.decks) return []; const k = JSON.stringify(d.decks); if (k === ecmKey) return ecmList; ecmKey = k;
    return (ecmList = designPlaced(d).filter(m => m.key === 'ecm').map((m, i) => ({ id: 'ecm:' + i, key: 'ecm', tier: m.tier }))); }
  const ECM_WHAT = { 1: 'двигатель', 2: 'орудие', 3: 'радар' }, ECM_TIP = { auto: 'глушит того, кто нанёс больше урона', manual: 'глушит выделенную цель', aa: 'анти-РЭБ: гасит один модуль РЭБ врага', off: 'выключен' };
  const ecmRows = P => shipEcms().map(e => { const m = gunMode(e, P); return '<span class="gg m-' + m + (m === 'off' ? ' off' : '') + '"><button title="РЭБ ' + e.tier + ' ур.: глушит ' + ECM_WHAT[e.tier] + ' цели в 50 % радара. Режим: ' + ECM_TIP[m] + '" style="border-color:#5af0dc"><em class="gm-' + m + '">' + GUN_MODE_NAME[m] + '</em> <b style="color:#5af0dc">РЭБ ' + e.tier + '</b> <i>' + ECM_WHAT[e.tier] + '</i></button>' +
    GUN_MODES.map(x => '<button data-gmode="' + x + '" data-g="' + e.id + '" class="' + (x === m ? 'on' : '') + '" title="' + ECM_TIP[x] + '">' + GUN_MODE_NAME[x] + '</button>').join('') + '</span>'; }).join('');
  function renderGuns() {
    const box = $('g-guns'), on = ship.state === 'manual'; box.hidden = !on;
    if (!on) { gunMenu = null; $('gun-menu').hidden = true; return; }
    const G = shipGuns(), P = gunPrefs(), C = World.active().cargo || {};
    const ammo = [1, 2, 3].map(t => C['weapon' + t] || 0).reduce((a, b) => a + b, 0);
    box.innerHTML = !G.length ? '<span class="gg-none">орудий нет</span>' : G.map(g => {
      const k = gunReadyK(g), m = gunMode(g, P), off = m === 'off', col = gunColor(g.tier).body;
      const st = off ? '' : k >= 1 ? 'готово' : 'перезарядка ' + (gunCycle(g.key) * (1 - k)).toFixed(1).replace('.', ',') + ' с';
      // СЧЁТЧИК ОБОЙМЫ (слово пользователя 2026-12-30: «сделай счётчик обоймы на панели орудий»): кинетика — снарядов в обойме из GUN_ANIM.shots; в бою — из
      // ядра (g.mag; пустая и перезаряжается — 0, готова к новой — полная), вне боя — полная
      const mg = magOf(g), magTxt = mg ? ` <i class="gg-mag" title="Снарядов в обойме">обойма ${mg.n}/${mg.full}</i>` : '';
      // строка орудия: название (щелчок — меню орудия) и четыре кнопки режима (слово пользователя 2026-12-28: «напротив каждого орудия … кнопки режима»)
      return `<span class="gg m-${m}${off ? ' off' : ''}"><button data-gun="${g.id}" title="Режим: ${GUN_MODE_TIP[m]}. Щелчок — характеристики орудия; режим — кнопками справа (А авто, Р ручной, ПВО, выкл)" style="border-color:${col}">` +
        `<em class="gm-${m}">${GUN_MODE_NAME[m]}</em> <b style="color:${col}">${GUN_SHORT[g.key] || g.key} ${g.tier}</b> <i>${st}</i>${magTxt}</button>` +
        GUN_MODES.map(x => `<button data-gmode="${x}" data-g="${g.id}" class="${x === m ? 'on' : ''}" title="${GUN_MODE_TIP[x]}">${GUN_MODE_NAME[x]}</button>`).join('') + '</span>';
    }).join('') + ecmRows(P) + `<span class="gg-ammo" title="«Оружие» в трюме (все уровни)">боеприпас ${ammo}</span>`;
  }
  // Меню орудия: характеристики — из data.js (gunDamage, GUN_ANIM, gunRange, gunSpeed, PART_ENERGY_VALUE, GUN_AMMO/GUN_CELL).
  function renderGunMenu() {
    const box = $('gun-menu'), g = gunMenu && shipGuns().find(x => x.id === gunMenu);
    if (!g) { box.hidden = true; return; }
    const P = gunPrefs(), A = GUN_ANIM[g.key], f = (v, n) => (+v).toFixed(n == null ? 1 : n).replace('.', ',');
    const side = g.full ? 'круговой' : (d => d < 0.4 ? 'носовой' : d > 2.7 ? 'кормовой' : 'бортовой')(Math.abs(g.dir));
    const en = (PART_ENERGY_VALUE[g.key] || [])[g.tier - 1] || 0;
    const rows = [
      ['Урон за попадание', f(gunDamage(g.key, g.tier), 0) + (GUN_AMMO[g.key] ? ' (на боеприпасе своего уровня)' : '')],
      ['Попаданий за нажатие', A.hits],
      ['Дальность', f(g.range / AU) + ' а. е.'],
      ['Скорость', g.key === 'gun_missile' ? 'разгон до c' : f(gunSpeed(g.key, g.tier) / SHIP_LIGHT * 100, 0) + ' % c'],
      ['Перезарядка', g.key === 'gun_kinetic' ? gunReload(g.key) + ' с после последнего снаряда обоймы (' + A.shots + ')' : gunReload(g.key) + ' с после выстрела'],
      ...(g.key === 'gun_kinetic' ? [['Огонь', 'ручной: нажатие — один снаряд, удержание — очередь; авто — очередь']] : []),
      ['Сектор', side + (g.full ? '' : ', 180°')],
      ['Расход', [GUN_AMMO[g.key] ? GUN_AMMO[g.key] + ' «Оружие»' : '', GUN_CELL[g.key] ? GUN_CELL[g.key] + ' энергоблок ' + g.tier + ' ур.' : '', en * (A.time || 0) ? 'энергия ' + f(en * (A.time || 0), 0) : ''].filter(Boolean).join(' + ') || '—'],
    ];
    box.innerHTML = `<div class="gm-h"><b style="color:${gunColor(g.tier).body}">${SHIP_PART[g.key].name} ${g.tier} ур.</b><button data-gm="close">✕</button></div>` +
      '<div class="kv">' + rows.map(r => `<span>${r[0]}</span><b>${r[1]}</b>`).join('') + '</div>' +
      '<div class="gm-row">' + GUN_MODES.map(m => `<button data-gm="${m}" class="${gunMode(g, P) === m ? 'on' : ''}" title="${GUN_MODE_TIP[m]}">${GUN_MODE_NAME[m]}</button>`).join('') + '</div>';
    box.hidden = false;
  }
  // ПОТОКИ НА ПУТИ ВЫСТРЕЛА — и в полёте, не только в бою (слова пользователя 2026-12-26: «частиц потоки так же наносят урон ракете»;
  // «на кинетику поток частиц влияет случайно детонацией части снарядов от плотности потока, на лучи — никак»; «анимацию детонации
  // кинетических зарядов не забудь»; камни полей мешают только лучам — «исключи их, чтоб не тратить зря вычисления», «камни останутся только для
  // лучей»: луч обрывается на камне, камень цел): снаряд кинетики в потоке рвётся с
  // вероятностью 1 − e^(−путь × плотность ÷ заложенная ÷ SHELL_MFP); ракета в потоке теряет здоровье (missileHp) с
  // уроном потока; лучи поток не трогает. Те же числа, что у ядра боя (js/battle-sim.js).
  const SHELL_MFP = 400;
  function stepShots(dt) {
    for (let i = shots.length - 1; i >= 0; i--) {
      const sh = shots[i], a = sh.to && sh.to.at && sh.to.at();   // цель движется — точка прицела за ней
      if (a) { sh.to.x = a.x; sh.to.y = a.y; }
      const before = sh.parts.map(p => ({ x: p.x, y: p.y, live: p.live, done: p.done }));
      if (!GunFx.step(sh, dt)) { shots.splice(i, 1); continue; }
      const h = shipH();
      sh.parts.forEach((p, j) => {
        const b = before[j]; if (!p.live || p.done || b.done || p.x == null || b.x == null) return;
        if (sh.A.kind === 'burst') {
          const q = Streams.dps(sys.streams, simT, p.x, p.y, 0) / Streams.DPS;
          if (q > 0 && Math.random() < 1 - Math.exp(-Math.hypot(p.x - b.x, p.y - b.y) * q / SHELL_MFP)) GunFx.pop(sh, p);
        } else if (sh.A.kind === 'missile') {
          if (p.hp == null) p.hp = missileHp(sh.tier);
          p.hp -= Streams.dps(sys.streams, simT, p.x, p.y, 0) * dt; if (p.hp <= 0) GunFx.pop(sh, p);
        }
      });
    }
  }
  // ДУГИ ОБСТРЕЛА вокруг корабля в бою: на дальности каждого орудия — его сектор (цвет уровня, gunColor); ЯРКОСТЬ ГРАНИЦЫ — готовность
  // (слово пользователя 2026-12-19: «перезарядку (перегрев) отображай яркостью этой границы дальности стрельбы»): тусклая — перезаряжается,
  // яркая — готово.
  function drawGunArcs() {
    if (ship.state !== 'manual') return;
    const h = ship.heading || 0;
    ctx.save();
    for (const g of shipGuns()) {
      if (g.range * cam.zoom < 6) continue;
      // КРАСНАЯ И НЕБРОСКАЯ (слово пользователя 2026-12-19: «круг обстрела красным и не таким броским, чтоб не отвлекал и не закрывал
      // собою цели; он идёт самым нижним слоем») — выключенное орудие серое
      const off = gunMode(g) === 'off', k = off ? 0 : gunReadyK(g), col = off ? '#7a8494' : '#e0584a';
      const a0 = g.full ? 0 : h + g.dir - g.half, a1 = g.full ? Math.PI * 2 : h + g.dir + g.half;
      // только граница (слово пользователя 2026-12-19: «круг внутри прозрачный, рисуем только границу круга с учётом секторов
      // обстрела, обрезаем с учётом поворота корабля») — дуга сектора на дальности, без заливки и без краёв
      ctx.globalAlpha = 0.1 + 0.3 * k; ctx.strokeStyle = col; ctx.lineWidth = 1.2;
      ringPath(ship.x, ship.y, g.range, lineH(), a0, a1); ctx.stroke();
    }
    ctx.restore();
    drawGunDots();
  }
  // НАПРАВЛЕНИЯ ОРУДИЙ НА КРУГЕ ВОКРУГ КОРАБЛЯ (слово пользователя 2026-12-27: «на круге вокруг корабля стоит показать точками направления орудий, чтоб можно было
  // вращением корабля направлять их на врага»): круг у корабля на экране, на нём — точка каждого орудия туда, куда сейчас смотрит турель (в бою — наводка ядра
  // g.aim, иначе середина сектора), цвет уровня, яркость — готовность, выключенное — блёклое; рамка точки — режим (жёлтая — ручной, синяя — ПВО); короткая
  // черта — середина сектора орудия. Направление на экране — по проекции (3D тоже).
  function drawGunDots() {
    const H = shipH(), S = toScreen(ship.x, ship.y, H); if (S.behind) return;
    const R = ME_PX * 0.9 + 14, P = gunPrefs(), sim = fight && fight.me ? new Map(fight.me.guns.map(g => [g.id, g])) : null, wl = 60 / Math.max(1e-6, kAt(ship.x, ship.y, H));
    const scr = a => { const q = toScreen(ship.x + Math.cos(a) * wl, ship.y + Math.sin(a) * wl, H); return Math.atan2(q.y - S.y, q.x - S.x); };
    ctx.save(); ctx.strokeStyle = 'rgba(200,210,230,0.22)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(S.x, S.y, R, 0, Math.PI * 2); ctx.stroke();
    for (const g of shipGuns()) {
      const m = gunMode(g, P), sg = sim && sim.get(g.id), mid = (ship.heading || 0) + g.dir, aim = mid + (sg ? sg.aim || 0 : 0), k = m === 'off' ? 0 : gunReadyK(g), C = gunColor(g.tier);
      const am = scr(mid); ctx.globalAlpha = 0.5; ctx.strokeStyle = C.body; ctx.beginPath(); ctx.moveTo(S.x + Math.cos(am) * (R - 4), S.y + Math.sin(am) * (R - 4)); ctx.lineTo(S.x + Math.cos(am) * (R + 4), S.y + Math.sin(am) * (R + 4)); ctx.stroke();
      const aa = scr(aim), x = S.x + Math.cos(aa) * R, y = S.y + Math.sin(aa) * R;
      ctx.globalAlpha = m === 'off' ? 0.25 : 0.45 + 0.55 * k; ctx.fillStyle = C.body; ctx.beginPath(); ctx.arc(x, y, 3.6, 0, Math.PI * 2); ctx.fill();
      if (m === 'manual' || m === 'aa') { ctx.globalAlpha = 0.9; ctx.strokeStyle = m === 'manual' ? '#ffd84d' : '#7fc4ff'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.arc(x, y, 5.6, 0, Math.PI * 2); ctx.stroke(); }
    }
    ctx.restore();
  }
  function drawShots() {
    if (!shots.length) return;
    // В 3D выстрел идёт со слоя корабля на слой цели — высота по доле пути.
    const h0 = lineH();
    for (const sh of shots) {
      const L = Math.hypot(sh.to.x - sh.from.x, sh.to.y - sh.from.y) || 1, h1 = sh.to.h == null ? h0 : sh.to.h;
      GunFx.draw(ctx, sh, { k: cam.zoom, px: (x, y) => { const s = toScreen(x, y, h0 + (h1 - h0) * Math.min(1, Math.hypot(x - sh.from.x, y - sh.from.y) / L)); return [s.x, s.y]; } });
    }
  }
  // Выход из ручного режима: гасим скорость полной тягой, без притяжения (иначе у звезды не встать), потом стоп.
  function manualStop(s, dt) {
    const v0 = Math.hypot(s.vx, s.vy), can = s.fuel > 0 && s.accel > 0, a = can ? accelAt(s.accel, v0) * dt : 0;
    if (v0 <= Math.max(a, 1e-3) || !can) {
      s.vx = s.vy = 0; s.state = 'idle'; renderCard(true);
      if (!can && v0 > 1e-3) say('Нет энергии — корабль встал');
      return;
    }
    s.vx -= s.vx / v0 * a; s.vy -= s.vy / v0 * a; s.thrust = true;
    useFuel(a * s.accel / accelAt(s.accel, v0));
    s.x += s.vx * dt; s.y += s.vy * dt;
  }

  // БЕЗ ЭНЕРГИИ КОРАБЛЬ ВСТАЁТ (решение пользователя 2026-12-06): «хоть физически и должен лететь
  // по инерции, мы делаем так, чтоб корабли можно было найти, иначе они улетят далеко в межзвёздное
  // пространство». Скорость гасится за DRIFT_HALT секунд игрового времени (ДОПУЩЕНИЕ: числа в ТЗ
  // нет), после чего корабль стоит на месте, пока игрок не привезёт топливо или генератор не
  // сделает его из сырья трюма.
  const DRIFT_HALT = 30;
  function haltNoPower(s, dt) {
    if (s.fuel > 0 && !Ship.sosOf(World.active())) { s.halted = false; return; }
    const k = Math.max(0, 1 - dt / DRIFT_HALT);
    s.vx *= k; s.vy *= k;
    if (Math.hypot(s.vx, s.vy) < 1e-4) { s.vx = 0; s.vy = 0; s.halted = true; }
  }

  // ---------- Межзвёздный перелёт ----------
  // Только время разгона (пользователь): корабль разгоняется к выбранной звезде (направление — по карте
  // галактики) до скорости света, уходит в скачок и сразу оказывается в системе назначения — на расстоянии
  // торможения от цели, со скоростью света, со стороны, откуда летел. Цель — планета, выбранная на карте
  // галактики, или звезда: тогда корабль тормозит к ней, а планету игрок укажет на месте (кнопки карточки
  // перестраивают курс на ходу). Расстояние торможения со скорости света — десятки тысяч а. е., поэтому
  // корабль приходит из глубокого космоса, а камера, следящая за ним, может уйти за край системы.
  const WARP_STAR_STOP = 3 * AU; // без выбранной планеты — остановка в 3 а. е. от звезды, со стороны подлёта
  // ---------- БЛИЖНИЕ ЗВЁЗДЫ НА ГОРИЗОНТЕ (слово пользователя 2026-12-25: «на горизонте системы сделай ближайшие звёзды видимыми, чтоб их
  // можно было выбрать для полёта, не переходя в окно галактики; ярче обычных и подписаны, чуть выше горизонта, и на краю системы метки
  // перехода — точка на уровне горизонта»; «при наведении чтоб считало время и расход процента топлива и пищи на полёт») ----------
  // Направление — то же, каким уходит корабль при скачке (startWarp: разность координат звёзд на карте галактики). В 3D-виде звезда —
  // яркая точка с подписью на NB.ELEV над горизонтом в своей стороне, метка перехода — точка на краю системы на высоте тел (0); на плоской
  // карте — только метки на краю. Щелчок — карточка перелёта (те же startWarp / startTeleport, что приказ с карты галактики), наведение —
  // прикидка: время, топливо, пища (warpEstimate, Ship.jumpCheck, Ship.teleportCheck — как карточка звезды на карте галактики).
  // сколько звёзд, высота над горизонтом ближней (рад) и прибавка за каждую следующую, даль неба, радиус щелчка px — ДОПУЩЕНИЯ
  const NB = { N: 6, ELEV: 0.035, STEP: 0.008, FAR: 1e6, HIT: 14 };
  let nbList = null;
  function nearStars() {
    if (nbList) return nbList;
    const g = World.galaxy().real || World.galaxy().stars, me = sys.gstar;
    nbList = g.filter(s => s.id !== me.id).map(s => ({ s, kpc: Math.hypot(s.x - me.x, s.y - me.y) })).sort((a, b) => a.kpc - b.kpc).slice(0, NB.N)
      .map(o => { const l = o.kpc || 1; return Object.assign(o, { dx: (o.s.x - me.x) / l, dy: (o.s.y - me.y) / l }); });
    return nbList;
  }
  // экранные места: sky — звезда над горизонтом (только 3D), edge — метка перехода на краю системы
  // Подписи не накладываются (замечание пользователя 2026-12-25: «более большая разница высоты должна быть, чтоб не накладывались
  // названия»): каждая следующая по удалённости звезда выше на NB.STEP, и если её рамка (имя сверху, расстояние снизу) всё равно задевает
  // уже поставленные — звезда поднимается на экране, пока не освободится место. Щелчок и наведение берут те же места.
  function nbScreens() {
    const out = [], c = { x: ship.x, y: ship.y }, boxes = [];   // камера смотрит на корабль; небо — в NB.FAR от него
    ctx.save(); ctx.font = 'bold 12px system-ui, sans-serif';
    nearStars().forEach((o, i) => {
      const e = toScreen(o.dx * sys.radius, o.dy * sys.radius, 0);
      let k = null;
      if (v3) {
        const el = NB.ELEV + NB.STEP * i, k0 = toScreen(c.x + o.dx * NB.FAR, c.y + o.dy * NB.FAR, NB.FAR * Math.tan(el));
        if (!k0.behind) {
          k = { x: k0.x, y: k0.y };
          const w = Math.max(ctx.measureText(o.s.name).width, 70) / 2 + 6, hit = b => Math.abs(b.x - k.x) < b.w + w && k.y - 24 < b.y + 21 && k.y + 21 > b.y - 24;
          for (let n = 0; n < 60 && boxes.some(hit); n++) k.y -= 3;   // ровно настолько, чтобы рамки разошлись
          boxes.push({ x: k.x, y: k.y, w });
        }
      }
      out.push({ o, sky: k, edge: e.behind ? null : e });
    });
    ctx.restore();
    return out;
  }
  const lyOf = kpc => Math.round(kpc * 3261.56).toLocaleString('ru-RU') + ' св. лет';
  function drawNear() {
    ctx.save(); ctx.textAlign = 'center';
    for (const { o, sky, edge } of nbScreens()) {
      const col = (typeof MAP_COLOR !== 'undefined' && MAP_COLOR[o.s.type.key]) || o.s.type.color || '#fff', on = nbSel === o.s.id || nbHover === o.s.id;
      if (edge && edge.x > -20 && edge.y > -20 && edge.x < cam.W + 20 && edge.y < cam.H + 20) {
        ctx.fillStyle = col; ctx.globalAlpha = on ? 1 : 0.8; ctx.beginPath(); ctx.arc(edge.x, edge.y, on ? 4.5 : 3.2, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(160,210,255,' + (on ? 0.95 : 0.5) + ')'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(edge.x, edge.y, on ? 9 : 7, 0, Math.PI * 2); ctx.stroke();
        if (!v3 || on) { ctx.globalAlpha = 0.85; ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = '#cfe2ff'; ctx.fillText('→ ' + o.s.name, edge.x, edge.y - 12); }
      }
      if (sky && sky.x > -40 && sky.y > -40 && sky.x < cam.W + 40 && sky.y < cam.H + 40) {
        const g = ctx.createRadialGradient(sky.x, sky.y, 0, sky.x, sky.y, on ? 8 : 6);
        g.addColorStop(0, '#ffffff'); g.addColorStop(0.25, col); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sky.x, sky.y, on ? 8 : 6, 0, Math.PI * 2); ctx.fill();
        ctx.font = (on ? 'bold ' : '') + '12px system-ui, sans-serif'; ctx.fillStyle = on ? '#ffffff' : 'rgba(225,235,255,0.9)';
        ctx.fillText(o.s.name, sky.x, sky.y - 10); ctx.font = '10px system-ui, sans-serif'; ctx.fillStyle = 'rgba(190,205,230,0.75)'; ctx.fillText(lyOf(o.kpc), sky.x, sky.y + 17);
      }
    }
    ctx.restore();
  }
  function nbAt(sx, sy) {
    let best = null, bd = NB.HIT;
    for (const { o, sky, edge } of nbScreens()) for (const p of [sky, edge]) if (p) { const d = Math.hypot(p.x - sx, p.y - sy); if (d < bd) { bd = d; best = o; } }
    return best;
  }
  // Прикидка перелёта к звезде: строки «режим — время · топливо · пища» и телепорт; ok — можно ли этим режимом.
  function nbEstimate(o) {
    const st = ship.stats, a = World.active(), tbl = tpTbl(), out = { rows: [], ok: {} };
    if (!(ship.accel > 0)) { out.rows.push('<div>У корабля нет двигателей — лететь нечем</div>'); return out; }
    const m = x => x < 120 ? Math.round(x) + ' с' : x < 3600 ? (x / 60).toFixed(1).replace('.', ',') + ' мин' : x < 86400 ? (x / 3600).toFixed(1).replace('.', ',') + ' ч' : (x / 86400).toFixed(1).replace('.', ',') + ' сут';
    const free = warpEstimate(st, 'fast', o.kpc).free;
    for (const k of free ? ['fast'] : ['fast', 'eco']) {
      const e = warpEstimate(st, k, o.kpc), short = isFinite(ship.fuelMax) && ship.fuel < e.fuel * ship.fuelMax - 1e-9;
      const jc = Ship.jumpCheck(tbl, a, e.noJump ? 0 : o.kpc, e.accel + e.cruise + e.brake);
      const food = jc ? 'пища ' + fmtDays(jc.needDays) + (jc.haveDays > 0 && isFinite(jc.haveDays) ? ' (' + Math.round(jc.needDays / jc.haveDays * 100) + ' % ЖО)' : '') + (jc.ok ? '' : ' — <b>не хватит</b>') : '';
      const lift = ['landed', 'landing'].includes(ship.state) ? ' после взлёта' : '', te = m(edgeTime(o, e, false));
      const time = e.noJump ? 'до края' + lift + ' ' + te + ', дальше полёт ' + m(e.accel + e.cruise + e.brake) : 'до прыжка' + lift + ' ' + te;
      out.rows.push(`<div><span>${free ? 'Перелёт' : WARP_MODES[k].name}:</span> ${time} · топливо ${free ? 'не тратится (реактор)' : fuelPct(e.fuel * ship.fuelMax)}${short ? ' — <b>не хватит</b>' : ''} · ${food}</div>`);
      out.ok[k] = !short && (!jc || jc.ok);
    }
    const tc = Ship.teleportCheck(tbl, a, o.kpc, Date.now());
    if (tc && tc.has) { const n0 = x => Math.round(x).toLocaleString('ru-RU');
      out.rows.push(`<div><span>Телепорт:</span> до края ${m(edgeTime(o, warpEstimate(st, 'fast', o.kpc), true))} · энергия ${n0(tc.E)} · накоплено ${n0(tc.have)} из ${n0(tc.cap)} · пищу не тратит${tc.ok ? '' : ' — <b>' + tc.why + '</b>'}</div>`); out.tp = tc; }
    out.free = free;
    return out;
  }
  // Время до прыжка (слово пользователя 2026-12-25: «не надо писать переход 10 секунд… пиши время полёта до прыжка; до края же долететь
  // ещё надо»): разгон от места корабля к краю системы в сторону звезды — тот же шаг, что у warpout (accelAt × p, «Экономно» — до своей
  // крейсерской, дальше по инерции); поворот носа не учтён. Телепорт — до точки у края и стоп: половину пути разгон, половину торможение.
  function edgeTime(o, e, tp) {
    const R = tp ? (TELEPORT.EDGE + 0.05) * SYSTEM_RADIUS : sys.radius, b = ship.x * o.dx + ship.y * o.dy, c = ship.x * ship.x + ship.y * ship.y - R * R;
    const D = Math.max(0, -b + Math.sqrt(Math.max(0, b * b - c))), a = ship.accel * (e.p || 1);
    if (!(a > 0)) return Infinity;
    if (tp) return 2 * Math.sqrt(D / a);
    const cap = Math.min(ship.maxSpeed || Infinity, e.jumpU && e.jumpU < WARP_JUMP_U ? e.jumpU * SHIP_LIGHT : Infinity);
    let v = Math.max(0, ship.vx * o.dx + ship.vy * o.dy), x = 0, t = 0;
    const dt = Math.max(0.02, Math.sqrt(2 * D / a) / 400);
    for (let n = 0; n < 4000 && x < D; n++) { if (v >= cap) { t += (D - x) / v; x = D; break; } v = Math.min(cap, v + accelAt(a, v) * dt); x += v * dt; t += dt; }
    return t;
  }
  let nbSel = null, nbHover = null;
  const NB_EDGE_DEG = 20;   // щелчок у края системы в пределах стольких градусов от направления на звезду — её карточка (ДОПУЩЕНИЕ)
  function openNear(o) {
    nbSel = o.s.id; selected = null; pt = null; renderPt(); renderCard(true);
    const E = nbEstimate(o);
    $('nb-name').textContent = o.s.name; $('nb-type').textContent = o.s.type.name + ' · ' + lyOf(o.kpc) + ' (' + o.kpc.toFixed(2).replace('.', ',') + ' кпк)';
    $('nb-est').innerHTML = E.rows.join('');
    $('nb-fast').textContent = E.free ? 'Лететь' : 'Быстро'; $('nb-fast').disabled = !E.ok.fast;
    $('nb-eco').hidden = !!E.free; $('nb-eco').disabled = !E.ok.eco;
    $('nb-tp').hidden = !E.tp; $('nb-tp').disabled = !(E.tp && E.tp.ok);
    $('nb-card').hidden = false;
  }
  function closeNear() { nbSel = null; $('nb-card').hidden = true; }
  $('nb-close').onclick = closeNear;
  $('nb-fast').onclick = () => { const id = nbSel; closeNear(); startWarp(id, null, 'fast'); };
  $('nb-eco').onclick = () => { const id = nbSel; closeNear(); startWarp(id, null, 'eco'); };
  $('nb-tp').onclick = () => { const id = nbSel; closeNear(); startTeleport(id, null); };
  // ---------- ТЕЛЕПОРТ (ТЗ §7.0, TELEPORT в data.js; Ship.teleportCheck/teleportSpend в colony.js) ----------
  // Приказ с карты галактики (?warp=ID&wmode=tp): корабль летит к точке у края своей системы в сторону цели, останавливается
  // и прыгает — если там нет планеты ближе PLANET_AU а. е. Выход — у края системы назначения со стороны, откуда пришёл, стоя.
  const tpTbl = () => typeof partsTable === 'function' ? partsTable() : null;
  function startTeleport(id, dest) {
    const to = World.galaxy().stars[id], from = sys.gstar;
    if (!to || to.id === from.id) return;
    if (sosBlock()) return;
    if (combatLocked('уход из системы')) return;
    const kpc = Math.hypot(to.x - from.x, to.y - from.y), c = Ship.teleportCheck(tpTbl(), World.active(), kpc, Date.now());
    if (!c.ok) { say('Телепорт: ' + c.why); return; }
    let dx = to.x - from.x, dy = to.y - from.y; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    ship.tp = { id, dest, dx, dy, kpc, name: to.name };
    const R = (TELEPORT.EDGE + 0.05) * SYSTEM_RADIUS;
    if (tpReady()) return doTeleport();
    orderFlyTo({ x: dx * R, y: dy * R }, 'fast', { tp: true });
    say('Телепорт к ' + to.name + ': корабль идёт к краю системы, там остановится и прыгнет');
  }
  // Можно ли прыгать отсюда: стоит, у края, планеты далеко. Возвращает null или причину.
  function tpBlock() {
    const s = ship, r = Math.hypot(s.x, s.y), v = Math.hypot(s.vx || 0, s.vy || 0);
    if (['landed', 'landing', 'takeoff', 'orbit', 'jumping', 'warpout'].includes(s.state)) return 'корабль не в открытом космосе';
    if (v > TELEPORT.V) return 'корабль не остановился';
    if (r < TELEPORT.EDGE * SYSTEM_RADIUS) return 'слишком близко к звезде — нужен край системы';
    for (const p of sys.bodies || sys.planets) { const pp = planetPos(p, simT); if (Math.hypot(pp.x - s.x, pp.y - s.y) < TELEPORT.PLANET_AU * AU) return 'рядом ' + p.name + ' — гравитация мешает прыжку'; }
    return null;
  }
  const tpReady = () => !tpBlock();
  function tpStep() {
    const s = ship, T = s.tp;
    if (!T || s.state !== 'idle') return;
    const why = tpBlock();
    if (why) { say('Телепорт отменён: ' + why); s.tp = null; renderCard(true); return; }
    doTeleport();
  }
  function doTeleport() {
    const s = ship, T = s.tp, sh = World.active();
    const c = Ship.teleportSpend(tpTbl(), sh, T.kpc, Date.now());
    if (!c.ok) { say('Телепорт: ' + c.why); s.tp = null; return; }
    if (typeof shipFuel === 'function' && isFinite(s.fuelMax)) s.fuel = shipFuel(sh) * s.fuelMax;   // экранный запас — по баку
    World.setArrival({ tp: true, dx: T.dx, dy: T.dy, dest: T.dest ?? null, v: 0, dist: (TELEPORT.EDGE + 0.05) * SYSTEM_RADIUS, from: sys.gstar.id });
    World.setCurrent(T.id);
    s.state = 'jumping'; s.tp = null; World.setShip(null); World.save();
    addFx('tpout', s.x, s.y, s.heading, { veil: true });
    setTimeout(() => screenFade(1, 400), FX_T.tpout * 1000);
    setTimeout(() => { location.href = World.systemUrl(T.id) + '&jumpin=1'; }, FX_T.tpout * 1000 + 450);
  }
  const fmtDays = d => !isFinite(d) ? '∞' : d < 1 ? Math.round(d * 24) + ' ч' : d.toFixed(1).replace('.', ',') + ' сут';
  function startWarp(id, dest, mode = 'fast') {
    if (sosBlock()) return;
    const to = World.galaxy().stars[id], from = sys.gstar;
    if (!to || to.id === from.id) return;
    if (['landed', 'landing', 'takeoff'].includes(ship.state)) { say('Сначала взлетите с планеты'); return; }
    if (combatLocked('уход из системы')) return;
    if (!(ship.accel > 0)) { say('У корабля нет двигателей — лететь нечем'); return; }
    const kpc = Math.hypot(to.x - from.x, to.y - from.y), est = warpEstimate(ship.stats, WARP_MODES[mode] ? mode : 'fast', kpc);
    // ПИЩА ЗА СКАЧОК — ИЗ ЖИЗНЕОБЕСПЕЧЕНИЯ (ТЗ §7.0, 2026-12-13): не хватит — экипаж погибнет, поэтому не пускаем.
    // «Экономно» — без скачка, но экипаж ест все часы и сутки пути, хотя переход у игрока занимает 10 секунд.
    if (typeof Ship !== 'undefined') {
      const jc = Ship.jumpCheck(typeof partsTable === 'function' ? partsTable() : null, World.active(), est.noJump ? 0 : kpc, est.accel + est.cruise + est.brake);
      if (!jc.ok) { say(`Жизнеобеспечения не хватит на ${est.noJump ? 'перелёт «Экономно»' : 'скачок'}: путь — ${fmtDays(jc.needDays)} пищи экипажа, в запасе ${fmtDays(jc.haveDays)}. Летите прыжками через ближние звёзды — при посадке ЖО пополнится из трюма`); return; }
    }
    if (isFinite(ship.fuelMax) && ship.fuel < est.fuel * ship.fuelMax) {
      // Быстро не тянет, экономно хватает — предлагаем экономный режим (решение пользователя).
      const eco = mode !== 'eco' ? warpEstimate(ship.stats, 'eco') : null;
      if (eco && ship.fuel >= eco.fuel * ship.fuelMax) say(`На максимальной скорости не долететь: нужно ${fuelPct(est.fuel * ship.fuelMax)} бака, есть ${fuelPct(ship.fuel)}. Летите экономно — ${fuelPct(eco.fuel * ship.fuelMax)} бака`);
      else say(`Не хватит топлива: нужно ${fuelPct(est.fuel * ship.fuelMax)} бака, есть ${fuelPct(ship.fuel)}`);
      return;
    }
    let dx = to.x - from.x, dy = to.y - from.y; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    ship.eco = null;
    if (ship.state === 'orbit') World.setShip(null);
    ship.state = 'warpout'; ship.planet = null; ship.target = null; ship.capturing = false;
    ship.warp = { id, dest, dx, dy, name: to.name, p: est.p, fuelK: est.fuelK, jumpU: est.jumpU }; ship.warpWait = false;
    setFollow(true);
    renderCard(true);
  }
  // Корабль пересёк край системы — дальше межзвёздное пространство: перелёт продолжается на карте
  // галактики (galaxy.js stepTravel: разгон до c → скачок → торможение → вход в систему назначения).
  function leaveSystem() {
    const s = ship, w = s.warp, from = sys.gstar, to = World.galaxy().stars[w.id];
    World.setTravel({
      from: from.id, to: w.id, dest: w.dest ?? null, dx: w.dx, dy: w.dy, name: w.name,
      D: Math.hypot(to.x - from.x, to.y - from.y) * UNITS_PER_KPC,   // путь, мировые ед.
      along: s.x * w.dx + s.y * w.dy,                                  // пройдено от звезды
      v: Math.max(0, s.vx * w.dx + s.vy * w.dy), phase: 'accel', p: w.p, fuelK: w.fuelK, jumpU: w.jumpU || WARP_JUMP_U,
    });
    s.state = 'jumping'; World.setShip(null);
    addFx('out', s.x, s.y, s.heading, { veil: true });   // вытянулся в линию и исчез — потом карта галактики
    setTimeout(() => screenFade(1, 400), FX_T.out * 1000);
    setTimeout(() => { location.href = World.galaxyUrl(); }, FX_T.out * 1000 + 450);
  }
  // Выход из скачка в этой системе (по ?jumpin=1 и World.takeArrival()).
  function jumpIn(a) {
    if (a.tp) return tpIn(a);
    const s = ship, c = SHIP_LIGHT, dx = a.dx, dy = a.dy;
    const dest = a.dest != null ? sysBody(sys, a.dest) : null;
    const v0 = a.v ?? c, brake = a.dist ?? stopDistance(c, s.accel, AP_BRAKE); // с межзвёздного участка — у края системы
    let tx, ty, tvx = 0, tvy = 0, stop;
    if (dest) { const pp = planetPos(dest, simT), pv = planetVel(dest, simT); tx = pp.x; ty = pp.y; tvx = pv.x; tvy = pv.y; stop = dest.orbitR; }
    else { tx = -dx * WARP_STAR_STOP; ty = -dy * WARP_STAR_STOP; stop = 0; }
    const R = a.dist != null ? a.dist : stop + brake;             // от центра звезды / до цели
    if (a.dist != null) { s.x = -dx * R; s.y = -dy * R; } else { s.x = tx - dx * R; s.y = ty - dy * R; }
    s.vx = tvx + dx * v0; s.vy = tvy + dy * v0; s.heading = Math.atan2(dy, dx);
    s.eco = null; s.capturing = false; s.trail = [];
    s.state = 'flying'; s.planet = dest; s.target = dest ? null : { x: tx, y: ty };
    s.jumpIn = true;
    World.setShip(null);
    addFx('in', s.x, s.y, s.heading, { follow: true, veil: true });
    selected = dest;
    setFollow(true);
    renderCard(true);
  }

  // Выход из телепорта: у края системы со стороны, откуда пришёл, стоя; цель (если выбрана) — выделена.
  function tpIn(a) {
    const s = ship, R = a.dist || (TELEPORT.EDGE + 0.05) * SYSTEM_RADIUS;
    s.x = -a.dx * R; s.y = -a.dy * R; s.vx = s.vy = 0; s.heading = Math.atan2(a.dy, a.dx);
    s.eco = null; s.capturing = false; s.trail = []; s.state = 'idle'; s.planet = null; s.target = null; s.jumpIn = true;
    World.setShip(null);
    addFx('tpin', s.x, s.y, s.heading, { follow: true, veil: true });
    selected = a.dest != null ? sysBody(sys, a.dest) : null;
    setFollow(true);
    renderCard(true);
  }
  function updateShip(dt) {
    const s = ship;
    stepShots(dt);
    laserCharge(dt);
    autoFire();
    fightStep(dt);
    hostileStep(dt);
    if (s.tp) tpStep();
    // SOS в полёте: маршрут сброшен, корабль гасит скорость и встаёт (как без энергии — чтоб его можно было найти).
    if ((s.state === 'flying' || s.state === 'coast') && Ship.sosOf(World.active())) {
      s.state = 'adrift'; s.eco = null; s.target = null; s.planet = null; s.tp = null;
      say('SOS: жизнеобеспечение кончилось — корабль гасит скорость и встаёт'); renderCard(true);
    }
    // Пассивные системы едят энергию каждую секунду в космосе; на тяге это уже в расходе двигателя
    // (burnPerCycle), в дрейфе — здесь. На поверхности корабль на земле — не тратит (заправка).
    // ОРБИТА БЕСПЛАТНА (решение пользователя 2026-12-10: «пусть вращение вокруг планеты будет
    // бесплатным»): стоянка на орбите не ест энергию, как и стоянка на поверхности.
    if (!s.thrust && s.idleDv > 0 && !['landed', 'landing', 'takeoff', 'jumping', 'orbit'].includes(s.state)) useFuel(s.idleDv * dt);
    s.thrust = false; s.thrustRev = false;
    if (s.hidden > 0) s.hidden -= dt;
    if (s.burnT > 0) { s.burnT -= dt; s.thrust = true; }
    if (noticeT > 0) noticeT -= dt;
    flashes.forEach(f => { f.t += dt; });
    while (flashes.length && flashes[0].t > FLASH_T) flashes.shift();
    // Ожидание окна старта экономного полёта (на орбите или в дрейфе).
    if (s.eco && s.eco.phase === 'wait' && simT >= s.eco.legs[0].ta && (s.state === 'orbit' || s.state === 'idle')) launchEco();

    if (s.state === 'warpout') {
      // Разгон к звезде назначения: полная тяга по направлению на неё, до скорости света — скачок.
      const w = s.warp;
      turnTo(Math.atan2(w.dy, w.dx), dt);
      // «Экономно» (без скачка) не разгоняется выше своей крейсерской — дальше по инерции.
      const cruise = w.jumpU && w.jumpU < WARP_JUMP_U && Math.hypot(s.vx, s.vy) >= w.jumpU * SHIP_LIGHT;
      const aw = cruise ? 0 : accelAt(s.accel * (w.p || 1), Math.hypot(s.vx, s.vy));
      const hx = Math.cos(s.heading), hy = Math.sin(s.heading), kh = Math.max(0, hx * w.dx + hy * w.dy); // тяга вдоль носа
      s.vx += hx * aw * kh * dt; s.vy += hy * aw * kh * dt;
      const v = Math.hypot(s.vx, s.vy);
      if (v > s.maxSpeed) { s.vx *= s.maxSpeed / v; s.vy *= s.maxSpeed / v; }
      if (!cruise) useFuel(s.accel * (w.p || 1) * w.fuelK * dt); // по времени тяги
      s.x += s.vx * dt; s.y += s.vy * dt;
      s.thrust = !cruise;
      // ПОПАЛИ НА РАЗГОНЕ — СКАЧОК ЖДЁТ, А НЕ СРЫВАЕТСЯ (жалоба пользователя 2026-12-30 «полетел к звезде, но прыжка не произошло»: удар камня или потока на разгоне
      // переводил корабль в дрейф, и приказ пропадал): из системы не уйти, пока идёт запрет COMBAT_LOCK_T (правило держится: под огнём — бьют снова и снова),
      // корабль разгоняется дальше и уходит в скачок у края, как только запрет кончится.
      if (Math.hypot(s.x, s.y) > sys.radius) {
        if (!Combat.locked(s, simT)) leaveSystem();
        else if (!s.warpWait) { s.warpWait = true; say('После попадания скачок — через ' + Math.ceil(Combat.lockLeft(s, simT)) + ' с'); }
      }
    }
    else if (s.state === 'coast') updateCoast(dt);
    else if (s.state === 'manual') {                 // ручное управление клавишами (R)
      { const vx0 = s.vx, vy0 = s.vy; manualStep(s, dt); turnLoss(s, vx0, vy0); }   // боевой режим: смена курса стоит скорости (ships.js)
      propagate(s, dt, MU_SUN * sys.star.mass);
    }
    else if (s.state === 'mstop') manualStop(s, dt);
    else if (s.state === 'adrift') {
      // Ручной полёт без маршрута: по инерции под притяжением звезды; газ/тормоз — manualThrust.
      if (throttle && !Ship.sosOf(World.active()) && !World.active().dead) manualThrust(s, dt);
      propagate(s, dt, MU_SUN * sys.star.mass);
      haltNoPower(s, dt);
    }
    else if (s.state === 'flying') {
      if (s.fuel <= 0) { s.state = 'adrift'; say('Энергия кончилась — корабль гасит скорость и встаёт'); renderCard(true); return; }
      if (throttle) { // ручная тяга на маршруте; автопилот продолжит с новой крейсерской скоростью
        manualThrust(s, dt); s.x += s.vx * dt; s.y += s.vy * dt; return;
      }
      if (streamGuard(s, dt)) { propagate(s, dt, MU_SUN * sys.star.mass); s.thrust = false; s.th = 0; return; }   // поток — щитом к нему, по инерции
      const before = s.fuelUsed || 0;
      const vx0 = s.vx, vy0 = s.vy, ev = flightStep(s, simT, dt); if (fight && fight.me) turnLoss(s, vx0, vy0);
      useFuel((s.fuelUsed || 0) - before);
      if (ev && ev.jump) {
        addFx('out', ev.jump.x, ev.jump.y, ev.jump.h, { veil: false });
        addFx('in', s.x, s.y, s.heading, { follow: true, veil: true, delay: 0.25 });
        s.trail = [];
        if (cam.follow && !v3) cam.zoomGoal = (Math.min(cam.W, cam.H) * 0.4) / ev.jump.R;
        return;
      }
      s.thrust = s.th > s.accel * 0.05; s.thrustRev = s.thrust && !!s.rev;   // тормоз без разворота — пламя у носа (Flight.step, f.rev)
      // Нос корабля — по направлению тяги; торможение — без разворота, тягой назад (f.rev).
      // Нос и развороты — внутри flightStep (тяга только вдоль носа).
      if (ev === 'arrived') {
        if (s.planet) enterOrbit(s.planet);
        else { s.vx = s.vy = 0; s.state = 'idle'; s.target = null; renderCard(); }
      }
    } else if (s.state === 'orbit' || s.state === 'landing' || s.state === 'landed' || s.state === 'takeoff') {
      const p = s.planet, pp = planetPos(p, simT), pv = planetVel(p, simT);
      // Высота кружения выходит на орбиту парковки «пружиной» с критическим затуханием: радиальная
      // скорость (при захвате — скорость сближения) гасится плавно, без рывка.
      const OM = 2.5;
      s.orbitRadV = (s.orbitRadV || 0) + (-OM * OM * (s.orbitRad - p.orbitR) - 2 * OM * (s.orbitRadV || 0)) * dt;
      s.orbitRad = Math.max(p.r * 1.15, s.orbitRad + s.orbitRadV * dt);
      // Угловая скорость кружения: на поверхности корабль стоит; при взлёте она плавно растёт от 0
      // до орбитальной, при посадке — падает до 0 (пользователь: «на взлёте постепенно разгоняться»).
      // Кружит корабль в ту сторону, в какую подлетел (orbitDir: +1 — против часовой, −1 — по ней).
      // У СТАНЦИИ кружит с её вращением и в ту же сторону — на орбите, при стыковке и отстыковке (слово пользователя 2026-12-19:
      // «пусть после отстыковки кружит со скоростью станции»).
      const dir = p.station ? 1 : (s.orbitDir || 1), W = p.station ? STATION_SPIN : dir * PARK_ORBIT_W;
      let w = W;
      if (s.state === 'orbit' && s.eco && s.eco.phase === 'wait') w = phaseRate(s);
      // ПРИСТЫКОВАННЫЙ К СТАНЦИИ ВРАЩАЕТСЯ С НЕЙ (слово пользователя 2026-12-19: «станция вращается — пристыкованный корабль должен
      // вращаться вместе с ней»): угловая скорость — та же, что у рисунка станции (STATION_SPIN, drawStations); на планете стоит.
      else if (s.state === 'landed') w = p.station ? STATION_SPIN : 0;
      else if (s.state === 'takeoff') w = p.station ? W : W * smooth(s.anim);   // у станции — без провала скорости
      else if (s.state === 'landing') w = p.station ? W : W * (1 - smooth(s.anim));
      const cur = s.orbitW ?? w;
      if (s.capturing) {
        // После захвата корабль кружит со скоростью подлёта и плавно замедляется до орбитальной
        // (пользователь: «по прибытии вращается очень быстро — надо замедляться постепенно»).
        s.orbitW = cur + (w - cur) * Math.min(1, dt / CAP_T);
        if (Math.abs(s.orbitW - w) < 0.01) s.capturing = false;
      } else {
        // Угловая скорость меняется не скачком, а с ограниченным ускорением — без рывков скорости.
        const lim = ORBIT_W_ACC * dt;
        s.orbitW = cur + Math.max(-lim, Math.min(lim, w - cur));
      }
      w = s.orbitW;
      s.orbitAng += dt * w;
      const ox = pp.x + Math.cos(s.orbitAng) * s.orbitRad;
      const oy = pp.y + Math.sin(s.orbitAng) * s.orbitRad;
      // Скорость на орбите — скорость планеты + кружение вокруг неё: с ней корабль и уходит.
      const ca = Math.cos(s.orbitAng), sa = Math.sin(s.orbitAng), vr = s.orbitRadV || 0;
      const ovx = pv.x - sa * s.orbitRad * w + ca * vr, ovy = pv.y + ca * s.orbitRad * w + sa * vr;

      if (s.state === 'orbit') {
        s.x = ox; s.y = oy; s.vx = ovx; s.vy = ovy;
        turnTo(s.orbitAng + Math.sign(w || dir) * Math.PI / 2, dt, 2);
        // ждём выхода на курс: скорость кружения (касательная) смотрит на цель — сходим с орбиты с ней
        if (s.depart) {
          const T = s.depart.target, tp = T.planet ? planetPos(T.planet, simT) : T;
          const want = Math.atan2(tp.y - s.y, tp.x - s.x), tang = s.orbitAng + Math.sign(w || dir) * Math.PI / 2;
          const diff = Math.atan2(Math.sin(want - tang), Math.cos(want - tang));
          s.departLeft = Math.abs(w) > 1e-6 ? (((Math.sign(w) * diff) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) / Math.abs(w) : 0;
          if (Math.abs(diff) < DEPART_TOL) { const D = s.depart; s.depart = null; orderFlyTo(D.target, 'fast', { now: true, keepAfter: true }); if (D.cruise && s.state === 'flying') s.cruise = D.cruise; }
        }
      } else {
        // Посадка/взлёт: корабль скользит между орбитой и поверхностью.
        if (s.state === 'landing') s.anim = Math.min(1, s.anim + dt / 1.6);
        else if (s.state === 'takeoff') {                       // взлёт: время по takeoffSpec, полная тяга всё время
          const T = s.takeoffT || 1.6, da = Math.min(1 - s.anim, dt / T);
          if (s.takeoffBurn > 0) useFuel(s.takeoffBurn * da * T);
          s.anim += da;
        }
        let k = s.state === 'landing' ? s.anim : s.state === 'takeoff' ? 1 - s.anim : 1;
        k = k * k * (3 - 2 * k);
        const sx = pp.x + Math.cos(s.orbitAng) * p.r, sy = pp.y + Math.sin(s.orbitAng) * p.r;
        s.x = ox + (sx - ox) * k; s.y = oy + (sy - oy) * k;
        const rr = Math.hypot(s.x - pp.x, s.y - pp.y); // кружение на текущей высоте
        s.vx = pv.x - Math.sin(s.orbitAng) * rr * w; s.vy = pv.y + Math.cos(s.orbitAng) * rr * w;
        turnTo(s.orbitAng + dir * Math.PI / 2 * (1 - k), dt, 3);
        s.thrust = s.state === 'takeoff' || (s.state === 'landing' && s.anim > 0.6);
        if (s.anim >= 1 && s.state === 'landing') {
          s.state = 'landed'; renderCard();
          // Как в v2: после посадки — экран поверхности планеты. ЗАПРАВКА НЕ БЕСПЛАТНАЯ (решение
          // пользователя): бак доливается своим топливом из трюма, у колонии — с её склада (Ship.refuel).
          World.setFuel(isFinite(s.fuelMax) && s.fuelMax > 0 ? s.fuel / s.fuelMax : 1);
          const me = World.active(), col = World.colony(sys.gstar.id, s.planet.index);
          Ship.refuel(me, col); World.save();
          s.fuel = isFinite(s.fuelMax) ? s.fuelMax * World.fuel() : Infinity;
          World.setShip(s.planet.index, true);
          // СЕКТОР ПОЛЯ АСТЕРОИДОВ (ТЗ §5.10): посадки нет — корабль встаёт в секторе на добычу (каждые
          // 10 минут — случайный улов, Ship.advance), экрана поверхности нет.
          if (s.planet.sector) { Ship.park(me, s.planet.sectorNo, 0, Date.now()); World.save(); renderCard(true); }
          else setTimeout(() => { location.href = World.planetUrl(sys.gstar.id, s.planet.index); }, 350);
        }
        else if (s.anim >= 1 && s.state === 'takeoff') {
          s.state = 'orbit'; renderCard();
          World.setShip(s.planet.index, false);
          if (s.pending) { const p = s.pending; s.pending = null; orderFlyTo(p.target, p.mode, { keepAfter: true, slow: p.slow }); if (p.cruise && s.state === 'flying') s.cruise = p.cruise; else if (p.cruise && s.depart) s.depart.cruise = p.cruise; }
        }
      }
    }

    // Не пускаем корабль внутрь запретного радиуса звезды.
    const sd = Math.hypot(s.x, s.y);
    if (sd < sys.star.excl) { s.x *= sys.star.excl / sd; s.y *= sys.star.excl / sd; }

    if (s.state === 'flying' || s.state === 'coast' || s.state === 'adrift' || s.state === 'warpout' || s.state === 'manual' || s.state === 'mstop') {
      const last = s.trail[s.trail.length - 1];
      if (!last || Math.hypot(last.x - s.x, last.y - s.y) > 3 / cam.zoom) s.trail.push({ x: s.x, y: s.y });
      if (s.trail.length > 400) s.trail.shift();
    } else if (s.trail.length) s.trail.shift();
  }
  // k — во сколько раз быстрее обычного (переходы на орбиту и с неё — нос выравнивается по кружению).
  function turnTo(target, dt, k = 1) { turnStep(ship, target, dt, (ship.turnW ?? TURN_RATE) * k, (ship.turnSpin ?? 0) / k); }
  // Пока корабль ждёт окна старта, он подстраивает своё место на орбите парковки: к моменту
  // старта нос (касательная кружения против часовой) смотрит туда, куда уходит дуга, — уход плавный.
  function phaseRate(s) {
    const L = s.eco.legs[0], left = L.ta - simT;
    if (left <= 0) return (s.orbitDir || 1) * PARK_ORBIT_W;
    const pv = planetVel(s.planet, L.ta);
    const dir = s.orbitDir || 1;
    const want = Math.atan2(L.v1.y - pv.y, L.v1.x - pv.x) - dir * Math.PI / 2; // касательная кружения
    let diff = want - (s.orbitAng + dir * PARK_ORBIT_W * left);
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    const w = dir * PARK_ORBIT_W + diff / Math.max(2, left);
    return dir * Math.max(0.3 * PARK_ORBIT_W, Math.min(3 * PARK_ORBIT_W, dir * w));
  }

  function enterOrbit(p) {
    const pp = planetPos(p, simT), pv = planetVel(p, simT);
    // Захват: корабль продолжает кружить с угловой скоростью и в сторону подлёта (место и скорость
    // по касательной без скачка), дальше плавно замедляется до орбитальной (capturing, CAP_T).
    const rx = ship.x - pp.x, ry = ship.y - pp.y, r2 = rx * rx + ry * ry || 1;
    const w0 = (rx * (ship.vy - pv.y) - ry * (ship.vx - pv.x)) / r2;
    ship.orbitDir = w0 < 0 ? -1 : 1;
    ship.orbitW = Math.max(-3, Math.min(3, w0));
    ship.orbitRadV = (rx * (ship.vx - pv.x) + ry * (ship.vy - pv.y)) / Math.sqrt(r2); // скорость сближения
    ship.capturing = true;
    ship.state = 'orbit';
    World.setShip(p.index, false);
    ship.planet = p;
    ship.orbitAng = Math.atan2(ship.y - pp.y, ship.x - pp.x);
    ship.orbitRad = Math.hypot(ship.y - pp.y, ship.x - pp.x);
    // На орбите камера приближается к планете.
    if (cam.follow && !v3) cam.zoomGoal = (Math.min(cam.W, cam.H) * 0.14) / p.orbitR;
    renderCard();
    // ПРИЛЕТЕЛ К СТАНЦИИ — сразу её окно со «Стыковкой» (иначе пришлось бы снова искать станцию двойным щелчком)
    if (p.station) { selected = null; pick = null; renderCard(true); openPoint({ planet: p }, p.name, 'станция'); }   // открыто одно окно
    // «ЛЕТЕТЬ И ДОБЫВАТЬ» (слово пользователя 2026-12-19: «при выделении поля астероидов нет кнопок встать на орбиту или добывать»):
    // прилетел к сектору — сразу на добычу (та же посадка, startLanding)
    if (ship.after && ship.after.land === p.index) { ship.after = null; startLanding(); }
  }

  // ---------- Отрисовка ----------
  // Высота цели выделения и огня в 3D: корабль NPC и точка — на слое кораблей, тела и станции — внизу.
  function targetH(T) {
    if (!v3 || !T) return 0;
    if (T.key === 'pt') return shipH();
    if (T.rk) return T.rk.h;
    if (T.key.slice(0, 2) !== 'sh') return 0;
    const v = npcView.find(x => 'sh' + x.ship.id === T.key); const P = v && npcPosAt(v, simT); return P ? npcH(v, P.w) : 0;
  }
  // 3D: мир рисует Scene3D, 2D-холст поверх прозрачен — на нём подписи, метки, прицелы и эффекты.
  function draw3() {
    placeCam3();
    ctx.setTransform(cam.DPR, 0, 0, cam.DPR, 0, 0); ctx.clearRect(0, 0, cam.W, cam.H);
    const cell = S3.placeGrid(showGrid) / AU;
    if (showGrid) { const txt = `Сетка · клетка ${niceNum(cell)} а. е. (${lightTime(cell)})`; if (txt !== lastScale) { lastScale = txt; $('h-scale').textContent = txt; } }
    const c = toScreen(0, 0);
    drawGunArcs(); labels3(); drawAntimatter(); drawLoot(); npcMesh = []; stMesh = [];
    drawOverlay(c);
    const P = shipPose(), hid = ship.hidden > 0 || shipVeiled() || onGround(ship.state === 'landed', ship.planet), list = npcMesh.slice(), beta = Math.hypot(ship.vx || 0, ship.vy || 0) / SHIP_LIGHT;
    const st = beta > 0.2 && ['flying', 'warpout', 'coast', 'adrift'].includes(ship.state) ? Math.min(1, ((beta - 0.2) / 0.78) ** 2) : 0;   // вытягивание от скорости — как на карте
    const pitch = Math.max(-1, Math.min(1, (ship.dodgeV || 0) / dodgeVmax(Math.hypot(ship.vx, ship.vy)))) * DODGE.PITCH, roll = Math.max(-1, Math.min(1, (ship.wTurn || 0) / Math.max(0.05, ship.turnW || TURN_RATE))) * DODGE.ROLL;
    const meD = shipDesign(World.active()), meLod = shipLod(shipPx(meD, P.x, P.y, P.h));
    if (!hid && meLod !== 'hull') { const q = toScreen(P.x, P.y, P.h); if (!q.behind) shipSign(q.x, q.y, scrAng(P.x, P.y, ship.heading, P.h), meLod, '#9cc6ff', 'вы'); }
    if (!hid && meLod === 'hull') list.push({ id: 'me', minPx: 0, scale: landScale(), design: meD, style: { fill: '#e8f0ff', stroke: '#4c8dff' }, ...P, heading: ship.heading, pitch, roll, stretch: st, va: Math.atan2(ship.vy, ship.vx), thrust: ship.thrust, rev: !!ship.thrustRev });
    S3.render({ t: simT, pos: p => planetPos(p, simT), radPx: planetScreenR, moons: moonsVisible, selected, hover: hoverKey, mine: ship.planet, ships: list, stations: stMesh, dust: dust3, broken: brokenKeys });
    jumpFx.forEach(drawFx); drawNear(); drawHazFx();
  }
  // Имена тел, кольцо выделения, номера секторов.
  function labels3() {
    ctx.textAlign = 'center'; ctx.lineWidth = 1;
    const label = (b, name, on, small) => {
      const w = planetPos(b, simT), s = toScreen(w.x, w.y); if (s.behind || s.x < -60 || s.y < -60 || s.x > cam.W + 60 || s.y > cam.H + 60) return;
      const r = planetScreenR(b), sel = b === selected;
      if (sel) { ctx.strokeStyle = '#7fb6ff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(s.x, s.y, r + 6, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1; }
      if (!sel && !on) return;
      ctx.font = (small ? 11 : 12) + 'px system-ui, sans-serif'; ctx.fillStyle = sel ? '#cfe2ff' : small ? 'rgba(200,215,240,0.5)' : 'rgba(200,215,240,0.7)';
      ctx.fillText(name, s.x, s.y + r + (small ? 13 : 16));
    };
    for (const p of sys.planets) {
      const w = planetPos(p, simT), k = kAt(w.x, w.y);
      label(p, p.type === 'asteroid' ? p.name.split(' (')[0] : p.name, cam.zoom * p.a > 60, false);
      if (p.type === 'asteroid') {
        for (const m of p.moons) label(m, m.name.split(' (')[0], cam.zoom * m.a > 60, false);
        for (const q of p.sectors || []) {
          const a = sectorAngle(q, simT), rr = p.a + (p.beltHalfWidth || 1) + 4, x = Math.cos(a) * rr, y = Math.sin(a) * rr, s = toScreen(x, y);
          if (s.behind || kAt(x, y) * p.a * 2 * Math.PI / p.sectors.length < 60) continue;
          ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = q === selected || q === hoverKey ? '#cfe2ff' : 'rgba(200,190,170,0.55)'; ctx.fillText(String(q.sectorNo + 1), s.x, s.y);
        }
      } else if (moonsVisible(p)) for (const m of p.moons) label(m, m.name, (m.ma - p.r) * k > 40, true);
    }
  }
  // Частицы мира: метеорные потоки, хвосты комет, вещество к чёрной дыре. add(x, высота, y, r, g, b, a, размер px).
  function dust3(add) {
    const LY = Scene3D.LAYER, lo = LY.big, up = LY.small - LY.big, skip = cam.W < 768 ? 2 : 1;   // на телефоне — каждая вторая
    for (const o of sys.streams) eachStream(o, skip, (x, y, a, q) => add(x, lo + up * (q.ph / 6.28), y, 1, (190 + (q.ph * 9 | 0) % 50) / 255, 0.59, a, q.s * 1.6));
    for (const o of sys.comets) {
      const T = cometTails(o, 1), p = T.p;
      add(p.x, 0, p.y, 0.91, 0.96, 1, 1, Math.max(3, o.nucleus * 2 * (1 + 0.02 * kAt(p.x, p.y))));
      for (const F of T.flows) flow3(add, F, skip);
    }
    for (const F of bhFlows(cam.zoom)) bez3(add, F, skip);
  }
  const bez = (p, m, q, t) => { const u = 1 - t; let dx = 2 * u * (m.x - p.x) + 2 * t * (q.x - m.x), dy = 2 * u * (m.y - p.y) + 2 * t * (q.y - m.y); const l = Math.hypot(dx, dy) || 1;
    return { x: u * u * p.x + 2 * u * t * m.x + t * t * q.x, y: u * u * p.y + 2 * u * t * m.y + t * t * q.y, dx: dx / l, dy: dy / l }; };
  function flow3(add, F, skip) {                       // хвост кометы — те же частицы, что drawTailFlow, в мировых координатах
    for (let i = 0; i < F.parts.length; i += skip) {
      const pa = F.parts[i], t = (pa.ph + pa.sp * simT) % 1, u = 1 - t, b = bez(F.p, F.m, F.q, t), w = (F.W0 + (F.W1 - F.W0) * Math.sqrt(t)) * pa.off;
      const a = pa.a * Math.min(1, t * 8) * Math.pow(u, 1.3) * (0.35 + 0.65 * F.k);
      if (a > 0.02) add(b.x - b.dy * w, w * Math.sin(pa.ph * 40) * 0.6, b.y + b.dx * w, F.rgb[0] / 255, F.rgb[1] / 255, F.rgb[2] / 255, a, pa.sz * 1.6);
    }
  }
  function bez3(add, F, skip) {                        // поток к дыре — те же частицы, что drawBezierFlow
    const c = [1, 3, 5].map(i => parseInt(F.col.slice(i, i + 2), 16) / 255);
    for (let i = 0; i < F.parts.length; i += skip) {
      const pa = F.parts[i], tl = (pa.phase + pa.speed * F.time) % 1, t = Math.pow(tl, 1.6), b = bez(F.p, F.m, F.q, t), w = F.W0 * Math.pow(1 - t, 1.25) * pa.off, hot = Math.min(1, t * 1.4);
const al = pa.a * Math.min(1, tl * 6) * Math.min(1, (1 - tl) * 5);
      for (let j = 0; j < 5; j++) add(b.x - b.dy * w - b.dx * j * 3, w * Math.sin(pa.phase * 40), b.y + b.dx * w - b.dy * j * 3,   // чёрточка из пяти точек — в перспективе одиночные теряются
        c[0] + (1 - c[0]) * hot, c[1] + (0.67 - c[1]) * hot, c[2] + (0.31 - c[2]) * hot, al * (1 - j * 0.18), pa.size * 2.6 * F.k);
    }
  }

  function draw() {
    if (v3) { draw3(); return; }
    ctx.setTransform(cam.DPR, 0, 0, cam.DPR, 0, 0);
    drawBackdrop(ctx, cam, bgStars);
    drawNebulaBackdrop(ctx, cam, nebSky);   // звезда в туманности галактики — облака по краям (viewport.js paintNebulaSky)
    if (showGrid) drawScaleGrid();

    const c = toScreen(0, 0);
    drawNebula();
    drawGunArcs();   // дуги обстрела — самый нижний слой (под орбитами, телами и кораблями)

    // Граница системы — одна для всех звёзд (SYSTEM_RADIUS).
    ctx.save();
    ctx.setLineDash([6, 8]); ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(140,170,220,0.22)';
    ctx.beginPath(); ctx.arc(c.x, c.y, sys.radius * cam.zoom, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();

    // Орбиты.
    ctx.lineWidth = 1;
    for (const p of sys.planets) {
      if (p.type === 'asteroid') continue;
      ctx.strokeStyle = p === selected ? 'rgba(120,180,255,0.45)' : 'rgba(120,150,200,0.16)';
      ctx.beginPath(); ctx.arc(c.x, c.y, p.a * cam.zoom, 0, Math.PI * 2); ctx.stroke();
    }

    // Пояса астероидов.
    if (belt.length) {
      drawSectors(c);
      for (const b of belt) {
        const ang = b.ang + b.f.omega * 0.9 * simT;
        const x = c.x + Math.cos(ang) * b.r * cam.zoom, y = c.y + Math.sin(ang) * b.r * cam.zoom;
        const R = b.size * cam.zoom;
        if (x < -R - 5 || y < -R - 5 || x > cam.W + R + 5 || y > cam.H + R + 5) continue;
        const [cr, cg, cb] = b.col;
        if (R < 1.6) { // издалека — точка
          ctx.fillStyle = `rgba(${cr},${cg},${cb},0.85)`;
          const d = Math.max(1, R * 1.6); ctx.fillRect(x - d / 2, y - d / 2, d, d);
          continue;
        }
        // Вблизи — неровный камень, освещённый со стороны звезды (тёмная сторона — от неё).
        const rot = b.rot + b.spin * simT, cs = Math.cos(rot), sn = Math.sin(rot);
        // Контур сглажен: кривые через середины рёбер — округлый бугристый камень, а не кристалл.
        const P = b.pts.map(([px, py]) => [x + (px * cs - py * sn) * R, y + (px * sn + py * cs) * R]);
        const mid = (A, B) => [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
        ctx.beginPath();
        let m0 = mid(P[P.length - 1], P[0]); ctx.moveTo(m0[0], m0[1]);
        for (let i = 0; i < P.length; i++) { const m = mid(P[i], P[(i + 1) % P.length]); ctx.quadraticCurveTo(P[i][0], P[i][1], m[0], m[1]); }
        ctx.closePath();
        const lx = -Math.cos(ang), ly = -Math.sin(ang); // к звезде
        const g = ctx.createLinearGradient(x + lx * R, y + ly * R, x - lx * R, y - ly * R);
        g.addColorStop(0, `rgb(${cr + 40},${cg + 35},${cb + 30})`); g.addColorStop(0.55, `rgb(${cr - 40},${cg - 40},${cb - 40})`);
        g.addColorStop(1, `rgb(${cr - 110},${cg - 110},${cb - 110})`);
        ctx.fillStyle = g; ctx.fill();
        if (R > 6) {
          ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1; ctx.stroke();
          // Кратеры на крупных: 2–3 тёмных пятна, повёрнуты вместе с камнем.
          ctx.fillStyle = 'rgba(0,0,0,0.22)';
          for (const [cx0, cy0, cr0] of b.craters) {
            const X = x + (cx0 * cs - cy0 * sn) * R, Y = y + (cx0 * sn + cy0 * cs) * R;
            ctx.beginPath(); ctx.arc(X, Y, cr0 * R, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
    }

    drawSmallBodies(c);
    drawStar(c);
    drawAntimatter(); drawLoot();

    // Планеты.
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const p of sys.planets) {
      const pp = planetPos(p, simT), s = toScreen(pp.x, pp.y);
      const r = planetScreenR(p);
      const col = PLANET_TYPES[p.type].colors;
      // Освещённая сторона — к звезде.
      const lx = (c.x - s.x), ly = (c.y - s.y), ll = Math.hypot(lx, ly) || 1;
      const g = ctx.createRadialGradient(s.x + lx / ll * r * 0.5, s.y + ly / ll * r * 0.5, r * 0.1, s.x, s.y, r);
      g.addColorStop(0, col[0]); g.addColorStop(0.6, col[1]); g.addColorStop(1, col[2]);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, Math.PI * 2); ctx.fill();
      if (p.type === 'gas' && r > 6) {
        ctx.strokeStyle = 'rgba(255,230,190,0.25)';
        ctx.beginPath(); ctx.ellipse(s.x, s.y, r * 1.7, r * 0.45, -0.4, 0, Math.PI * 2); ctx.stroke();
      }
      if (p === selected) {
        ctx.strokeStyle = '#7fb6ff'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(s.x, s.y, r + 6, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (p === selected || cam.zoom * p.a > 60) {
        ctx.fillStyle = p === selected ? '#cfe2ff' : 'rgba(200,215,240,0.6)';
        ctx.fillText(p.name, s.x, s.y + r + 16);
      }
      drawMoons(p, s, c);
      if (p.type === 'asteroid') for (const m of p.moons) drawBig(m, c);
    }
    drawOverlay(c);
    if (!(ship.hidden > 0) && !shipVeiled()) drawShip();
    drawNear(); drawHazFx();
    jumpFx.forEach(drawFx);
  }
  // Общее для обоих видов: станции, хозяева, корабли NPC, рамка, выстрелы, курс, вспышки.
  function drawOverlay(c) {
    ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center';
    drawStations(c);
    drawOwners();
    drawNpcShips();
    drawLive();
    drawWrecks();
    drawPick();
    drawShots();
    drawFight();
    drawCPanel();

    // Точка назначения.
    if (ship.state === 'flying' && ship.target) {
      const t = toScreen(ship.target.x, ship.target.y, lineH());
      ctx.strokeStyle = 'rgba(127,182,255,0.8)';
      ctx.beginPath(); ctx.arc(t.x, t.y, 6, 0, Math.PI * 2);
      ctx.moveTo(t.x - 11, t.y); ctx.lineTo(t.x - 3, t.y); ctx.moveTo(t.x + 3, t.y); ctx.lineTo(t.x + 11, t.y);
      ctx.moveTo(t.x, t.y - 11); ctx.lineTo(t.x, t.y - 3); ctx.moveTo(t.x, t.y + 3); ctx.lineTo(t.x, t.y + 11);
      ctx.stroke();
    }

    // След.
    if (ship.trail.length > 1) {
      polyPath(ship.trail.concat({ x: ship.x, y: ship.y }), lineH());
      ctx.strokeStyle = 'rgba(127,182,255,0.35)'; ctx.stroke();
    }

    // Экономный курс: дуга (пунктир), место встречи с целью и планета гравманёвра — где они будут
    // в момент встречи (кольцо), а не где сейчас.
    if (ship.eco) {
      const e = ship.eco;
      ctx.save(); ctx.setLineDash([4, 6]); ctx.strokeStyle = 'rgba(255,200,120,0.55)'; ctx.lineWidth = 1.2;
      polyPath(e.path, lineH());
      ctx.stroke(); ctx.setLineDash([]);
      for (const L of e.legs) if (L.end) {
        const q = toScreen(...Object.values(planetPos(L.end, L.tb)));
        ctx.strokeStyle = L.flyby ? 'rgba(255,170,90,0.8)' : 'rgba(255,220,150,0.8)';
        ctx.beginPath(); ctx.arc(q.x, q.y, 7, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }

    flashes.forEach(drawFlash);
    for (let i = jumpFx.length - 1; i >= 0; i--) if (fxU(jumpFx[i]) >= 1) jumpFx.splice(i, 1);
    drawRescue();
  }

  // Частицы хвоста кометы — свои у каждой кометы, детерминированы от seed системы и номера кометы.
  function makeTailParts(seed, i) {
    const rng = mulberry32(hashSeed(seed ^ (i * 7919 + 0x7a11)));
    const mk = (n, v0, v1) => Array.from({ length: n }, () => ({
      ph: rng(), sp: v0 + rng() * (v1 - v0), off: (rng() + rng() + rng() - 1.5) / 1.5, sz: 0.6 + rng() * 1.1, a: 0.5 + rng() * 0.5,
    }));
    // Хвост втрое длиннее и шире прежнего — частиц ~×7, плотность прежняя (пользователь).
    return { ion: mk(300, 0.25, 0.5), dust: mk(560, 0.06, 0.15) };
  }
  // Поток частиц хвоста вдоль кривой Безье p → m → q (экранные координаты): частицы вылетают из ядра,
  // летят к концу (sp — доля хвоста в секунду), расходятся от ширины W0 до W1 и гаснут к концу.
  // rgb — цвет, k — активность кометы (0…1), streak — длина чёрточки частицы.
  function drawTailFlow(p, m, q, W0, W1, parts, time, rgb, k, streak) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const pa of parts) {
      const t = (pa.ph + pa.sp * time) % 1, u = 1 - t;
      const x = u * u * p.x + 2 * u * t * m.x + t * t * q.x, y = u * u * p.y + 2 * u * t * m.y + t * t * q.y;
      let dx = 2 * u * (m.x - p.x) + 2 * t * (q.x - m.x), dy = 2 * u * (m.y - p.y) + 2 * t * (q.y - m.y);
      const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
      const w = (W0 + (W1 - W0) * Math.sqrt(t)) * pa.off;         // хвост расширяется от ядра
      const cx = x - dy * w, cy = y + dx * w;
      const fade = Math.min(1, t * 8) * Math.pow(u, 1.3);           // вспыхивают у ядра, гаснут к концу
      const len = (1 + t * 3) * streak;
      ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${pa.a * fade * (0.35 + 0.65 * k)})`;
      ctx.lineWidth = pa.sz;
      ctx.beginPath(); ctx.moveTo(cx - dx * len, cy - dy * len); ctx.lineTo(cx + dx * len * 0.3, cy + dy * len * 0.3); ctx.stroke();
    }
    ctx.restore();
  }

  // Метеорные потоки — общий модуль js/streams.js (частицы нужны и ядру боя: урон кораблям и ракетам).
  const eachStream = (o, skip, fn) => Streams.each(o, simT, skip, fn), STREAM_DENSITY = Streams.DENSITY;

  // ХВОСТЫ КОМЕТЫ в мировых координатах — один расчёт на оба вида. z — масштаб, при котором хвост не короче 18 px.
  // Два хвоста, как у настоящих комет (пользователь заметил «хвост по направлению движения»):
  //  - газовый (ионный) — его сдувает звёздный ветер, ВСЕГДА строго от звезды, даже если комета уходит от звезды и хвост
  //    оказывается впереди; тонкий, голубоватый;
  //  - пылевой — пыль отстаёт от ядра: тянется ПОЗАДИ вдоль орбиты, изгибаясь от звезды; широкий, желтоватый — главный видимый хвост.
  // Хвосты — потоки частиц (пользователь: «анимируй потоком частиц, а не плашкой»). Длина растёт к перицентру.
  function cometTails(o, z) {
    const p = keplerPos(o, simT), r = Math.hypot(p.x, p.y), k = Math.max(0, 1 - r / (40 * AU)); // активность — у звезды
    if (!(k > 0)) return { p, k, flows: [] };
    const L = Math.max(18 / z, (6 + 50 * k * k) * Math.sqrt(AU / Math.max(r, 0.2 * AU)) * 4.5);
    const ux = p.x / r, uy = p.y / r;                                   // от звезды
    const p2 = keplerPos(o, simT + 0.05);
    let vx = p2.x - p.x, vy = p2.y - p.y; const vl = Math.hypot(vx, vy) || 1; vx /= vl; vy /= vl; // по движению
    const tp = o.tail || (o.tail = makeTailParts(sys.seed, sys.comets.indexOf(o)));
    // Пылевой: изогнутая дуга — от ядра назад по орбите, к концу уходит от звезды; шире и медленнее.
    let dx = ux - vx * 1.3, dy = uy - vy * 1.3; const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    const Ld = L * 0.85, at = (x, y) => ({ x: p.x + x, y: p.y + y });
    return { p, k, flows: [
      { p, m: at(ux * L * 0.55, uy * L * 0.55), q: at(ux * L * 1.1, uy * L * 1.1), W0: 1 / z, W1: L * 0.07, parts: tp.ion, rgb: [150, 205, 255], k, streak: 1.4 },
      { p, m: at(-vx * Ld * 0.55, -vy * Ld * 0.55), q: at(dx * Ld, dy * Ld), W0: 2 / z, W1: Ld * (0.22 + 0.2 * k), parts: tp.dust, rgb: [255, 228, 185], k, streak: 1 }] };
  }
  // Кометы и метеорные потоки (gen.js generateSmallBodies, keplerPos): кеплеровы орбиты вокруг звезды.
  // Комета — бледная орбита, ядро с комой и хвост от звезды: у звезды длинный и яркий, дальше
  // ~40 а. е. хвоста нет. Поток метеоров — облако частиц, вытянутое вдоль орбиты.
  function drawSmallBodies(c) {
    const z = cam.zoom;
    ctx.save();
    for (const o of sys.comets) {
      // Орбита: центр эллипса смещён от фокуса (звезды) на a·e против направления перицентра.
      ctx.strokeStyle = 'rgba(150,200,255,0.07)'; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(c.x - Math.cos(o.w) * o.a * o.e * z, c.y - Math.sin(o.w) * o.a * o.e * z,
        o.a * z, o.a * Math.sqrt(1 - o.e * o.e) * z, o.w, 0, Math.PI * 2);
      ctx.stroke();
      const p = keplerPos(o, simT), sp = toScreen(p.x, p.y);
      const r = Math.hypot(p.x, p.y), k = Math.max(0, 1 - r / (40 * AU)); // активность — у звезды
      if (sp.x < -900 || sp.y < -900 || sp.x > cam.W + 900 || sp.y > cam.H + 900) continue; // длинный хвост виден и при ядре за краем
      if (k > 0) {
        const T = cometTails(o, z), S = w => toScreen(w.x, w.y);
        for (const F of T.flows) drawTailFlow(S(F.p), S(F.m), S(F.q), F.W0 * z, F.W1 * z, F.parts, simT, F.rgb, F.k, F.streak);
        // Кома.
        const cg = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, 4 + 8 * k);
        cg.addColorStop(0, `rgba(220,240,255,${0.5 * k + 0.15})`); cg.addColorStop(1, 'rgba(220,240,255,0)');
        ctx.fillStyle = cg; ctx.beginPath(); ctx.arc(sp.x, sp.y, 4 + 8 * k, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#e8f4ff';
      ctx.beginPath(); ctx.arc(sp.x, sp.y, o.nucleus, 0, Math.PI * 2); ctx.fill();
    }
    for (const o of sys.streams) eachStream(o, 1, (wx, wy, a, q) => {
      const x = (wx - cam.x) * z + cam.W / 2, y = (wy - cam.y) * z + cam.H / 2;
      if (x < -4 || y < -4 || x > cam.W + 4 || y > cam.H + 4) return;
      ctx.fillStyle = `rgba(255,${190 + (q.ph * 9 | 0) % 50},150,${a})`;
      const qs = q.s * 1.4;
      ctx.fillRect(x - qs / 2, y - qs / 2, qs, qs);
    });
    ctx.restore();
  }

  // Вспышка скачка: яркое ядро гаснет, кольцо расходится; у ухода — ещё световой росчерк по курсу.
  function drawFlash(f) {
    const s = toScreen(f.x, f.y, lineH()), fa = scrAng(f.x, f.y, f.h || 0, lineH()), u = f.t / FLASH_T, a = 1 - u;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const core = 22 * (f.out ? 1 - u * 0.6 : 0.4 + u * 0.6);
    const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, core);
    g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(0.4, `rgba(150,200,255,${a * 0.6})`); g.addColorStop(1, 'rgba(80,140,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, core, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = `rgba(170,210,255,${a * 0.8})`; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(s.x, s.y, 6 + u * 46, 0, Math.PI * 2); ctx.stroke();
    if (f.out && f.h !== undefined) {
      const L = 90 * (0.3 + u);
      ctx.strokeStyle = `rgba(200,225,255,${a})`; ctx.lineWidth = 2 * a + 0.5;
      ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x + Math.cos(fa) * L, s.y + Math.sin(fa) * L); ctx.stroke();
    }
    ctx.restore();
  }

  // Поток вещества, который чёрная дыра вытягивает из звезды-донора: движущиеся частицы
  // (drawBezierFlow в viewport.js) от звезды в сторону дыры (направление — как на карте
  // галактики); дыра — за пределами системы. Конус не рисуется — только частицы.
  let bhParticles = null;
  // Скорость — в а. е. во времени игры, как у планет (год на 1 а. е. = 240 с, т. е. игра
  // ≈ в 131 000 раз быстрее реального времени): ~500 км/с у звезды ≈ 0,44 а. е./с — примерно
  // в 17 раз быстрее Земли по орбите; к дыре частицы разгоняются, в среднем ~1 а. е./с,
  // чем ближе донор к дыре (индекс), тем быстрее. Поток привязан к миру (1,8 радиуса системы),
  // поэтому от масштаба экрана скорость не зависит.
  const FLOW_AU_PER_S = 1;
  // Поток к чёрной дыре: центральная струя от звезды (канал — bhChannel в gen.js, по нему же рождается антиматерия) и
  // СТРУИ С ПЛАНЕТ (решение пользователя 2026-12-13: «высасывание с планет — меньшими струями, что идут к центральной
  // дугой»): от планеты к точке канала чуть дальше её проекции, входят в канал по касательной. Планеты обращаются —
  // струи следуют за ними. Только частицы, без заливки (правило карты галактики).
  let planetFlows = null;
  function drawBhStream() {
    const S = w => toScreen(w.x, w.y);
    for (const F of bhFlows(cam.zoom)) drawBezierFlow(ctx, S(F.p), S(F.m), S(F.q), F.W0 * cam.zoom, F.parts, F.time, F.col, F.k);
  }
  // Струи в мировых координатах — один расчёт на оба вида; z — масштаб для наименьшей толщины в пикселях.
  function bhFlows(z) {
    const bh = sys.gstar.bh, out = [];
    if (!bh) return out;
    const ch = bhChannel(sys.gstar, World.galaxy().stars, sys.radius);
    const sr = Math.max(4, sys.star.radius * z);
    const W0 = Math.max(sr * (1.3 + 0.8 * bh.index), sys.star.radius * 4 * z, 4);
    if (!bhParticles) bhParticles = makeFlowParticles(sys.gstar.seed, 420);
    // makeFlowParticles: средняя скорость ~0,1 пути за единицу времени → переводим в а. е./с.
    const rate = FLOW_AU_PER_S * (0.6 + 0.8 * bh.index) / (0.1 * (ch.L / AU));
    out.push({ p: { x: 0, y: 0 }, m: ch.m, q: ch.q, W0: W0 / z, parts: bhParticles, time: simT * rate, col: sys.star.color, k: 1.3 });
    if (!planetFlows) planetFlows = sys.planets.map((p, i) => makeFlowParticles((sys.gstar.seed ^ Math.imul(i + 1, 0x9e37)) >>> 0, 160));
    sys.planets.forEach((p, i) => {
      if (p.type === 'asteroid') return;
      const P = planetPos(p, simT);
      // Струя уходит от планеты В СТОРОНУ ДЫРЫ (вдоль канала) и дугой вливается в канал впереди планеты — без петель:
      // в осях канала (s — вдоль, l — поперёк) вход J дальше планеты по s, вершина C — на полпути с поперечным сдвигом
      // планеты; планеты за звездой обходят её сбоку (сдвиг не меньше 1,5 а. е.).
      const ax = { x: Math.cos(ch.ang), y: Math.sin(ch.ang) }, pr = { x: -ax.y, y: ax.x };
      const sP = P.x * ax.x + P.y * ax.y, lP = P.x * pr.x + P.y * pr.y;
      const want = Math.max(sP, 0) + 2 * AU + 0.6 * Math.abs(lP);
      let tj = 0.95;
      for (let t = 0.02; t <= 0.95; t += 0.01) { const a = ch.at(t); if (a.x * ax.x + a.y * ax.y >= want) { tj = t; break; } }
      const J = ch.at(tj), sJ = J.x * ax.x + J.y * ax.y;
      const lC = sP < 0 ? Math.sign(lP || 1) * Math.max(Math.abs(lP), 1.5 * AU) : lP;
      const sC = (Math.min(sP, sJ) + sJ) / 2;
      const C = { x: ax.x * sC + pr.x * lC, y: ax.y * sC + pr.y * lC };
      const dj = Math.hypot(C.x - P.x, C.y - P.y) + Math.hypot(J.x - C.x, J.y - C.y);
      const col = PLANET_TYPES[p.type].colors[0];
      // Струя планеты НЕ толще и НЕ гуще центральной (слово пользователя): ширина — меньше трети ширины канала в точке
      // входа, частиц — по длине струи с плотностью вдвое ниже, чем у канала.
      const W = Math.max(1, Math.min(Math.max(4, p.r * z) * 0.6, W0 * Math.pow(1 - tj, 1.25) * 0.3));
      const nP = Math.max(6, Math.min(planetFlows[i].length, Math.round(bhParticles.length * 0.5 * dj / ch.L)));
      const r2 = FLOW_AU_PER_S * (0.6 + 0.8 * bh.index) / (0.1 * Math.max(1, dj / AU));
      out.push({ p: P, m: C, q: J, W0: W / z, parts: planetFlows[i].slice(0, nP), time: simT * r2, col: /^#[0-9a-f]{6}$/i.test(col) ? col : sys.star.color, k: 0.7 });
    });
    return out;
  }

  // ---------- АНТИМАТЕРИЯ В КАНАЛЕ (ТЗ §5.2) И ЗАХВАТ ГРУЗА ----------
  // Сгустки на один такт (10 минут настоящего времени) — antimatterAt в gen.js; подобранное — World.amTaken.
  // ПЕРВЫЙ щелчок по грузу — карточка у груза: что, сколько, масса, когда рассеется (как будет у контейнера обломков и
  // выброшенного груза); ВТОРОЙ — корабль летит к нему, и, когда груз в радиусе захвата (captureOf: число и уровень
  // грузовых отсеков), луч тянет его к кораблю тем медленнее, чем дальше (captureVel); ближе CAPTURE.catchAU — в трюме.
  // Смещение груза лучом — только в памяти экрана (amMove), до конца такта.
  const amTick = () => Math.floor(Date.now() / COL.TICK_MS);
  let amCache = { key: '', list: [] }, amMove = {}, amSel = null;
  function amList() {
    if (!sys.gstar.bh && !sys.gstar.am) return [];   // донор ЧД или точка интереса с антиматерией (разрушенная система, карлик)
    const t = amTick(), key = sys.gstar.id + ':' + t;
    if (amCache.key !== key) { amCache = { key, list: antimatterAt(sys.gstar, sys, t) }; amMove = {}; }
    const taken = World.amTaken(sys.gstar.id, t);
    return amCache.list.map(a => { const mv = amMove[a.id]; return Object.assign({}, a, mv ? { x: mv.x, y: mv.y } : null, { left: a.q - (taken[a.id] || 0) }); }).filter(a => a.left > 0);
  }
  const resMass = k => (RESOURCES.find(r => r.key === k) || { mass: 1 }).mass;
  function drawAntimatter() {
    const list = amList(); if (!list.length) return;
    const inT = (Date.now() % COL.TICK_MS) / 1000, live = COL.TICK_MS / 1000;
    const fade = Math.min(1, inT / 15, (live - inT) / 15);       // рождаются и гаснут на стыке тактов
    const tgt = ship.amPick && ship.amPick.tick === amTick() ? ship.amPick.id : -1;
    const sel = amSel && amSel.tick === amTick() ? amSel.id : -1;
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    for (const a of list) {
      const s = toScreen(a.x, a.y);
      if (s.x < -40 || s.y < -40 || s.x > cam.W + 40 || s.y > cam.H + 40) continue;
      const fl = 0.75 + 0.25 * Math.sin(simT * 5 + a.ph * 40);
      const r = Math.max(3, Math.min(14, (2.2 + a.left * 0.35) * Math.max(0.6, Math.min(2, cam.zoom * AU / 40))));
      const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, r * 2.4);
      g.addColorStop(0, `rgba(255,255,255,${0.95 * fade})`); g.addColorStop(0.18, `rgba(235,140,255,${0.85 * fade * fl})`);
      g.addColorStop(0.5, `rgba(150,60,255,${0.35 * fade * fl})`); g.addColorStop(1, 'rgba(90,20,200,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, r * 2.4, 0, Math.PI * 2); ctx.fill();
      for (let k = 0; k < 3; k++) {                               // искры: пространство вокруг «кипит»
        const an = simT * (1.5 + k) + a.ph * 20 + k * 2.1, rr = r * (1.2 + 0.5 * Math.sin(simT * 3 + k));
        ctx.fillStyle = `rgba(255,200,255,${0.7 * fade})`;
        ctx.fillRect(s.x + Math.cos(an) * rr - 0.8, s.y + Math.sin(an) * rr - 0.8, 1.6, 1.6);
      }
      if (a.id === tgt || a.id === sel) {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = a.id === tgt ? 'rgba(235,160,255,0.9)' : 'rgba(200,210,255,0.7)'; ctx.setLineDash([3, 4]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(s.x, s.y, r * 2.8, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        if (a.id === sel) {
          const min = Math.max(0, Math.ceil((live - inT) / 60));
          const lines = ['Антиматерия · ' + a.left + ' шт.', 'масса ' + (a.left * resMass('antimatter')).toLocaleString('ru') + ' т · объём ' + a.left,
            'рассеется через ' + min + ' мин', a.id === tgt ? 'подбираем…' : 'щёлкните ещё раз — подобрать'];
          ctx.font = '12px system-ui'; ctx.textAlign = 'left';
          const w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 16;
          let x0 = s.x + r * 3, y0 = Math.max(8, Math.min(cam.H - lines.length * 16 - 20, s.y - 34));
          if (x0 + w > cam.W - 8) x0 = s.x - r * 3 - w;              // у правого края — карточка слева от груза
          ctx.fillStyle = 'rgba(14,18,34,0.88)'; ctx.strokeStyle = 'rgba(200,150,255,0.5)';
          ctx.beginPath(); ctx.roundRect(x0, y0, w, lines.length * 16 + 10, 6); ctx.fill(); ctx.stroke();
          lines.forEach((l, i) => { ctx.fillStyle = i === 0 ? '#f0d8ff' : i === 3 ? '#b9c4ff' : '#c9c9e0'; ctx.fillText(l, x0 + 8, y0 + 18 + i * 16); });
        }
        ctx.globalCompositeOperation = 'lighter';
      }
    }
    ctx.restore();
    // Луч захвата — от корабля к грузу, пока он в радиусе.
    if (ship.amBeam) {
      const a = meOnScreen(), b = toScreen(ship.amBeam.x, ship.amBeam.y);
      ctx.save(); ctx.strokeStyle = 'rgba(190,150,255,0.45)'; ctx.lineWidth = 2; ctx.setLineDash([2, 5]);
      ctx.lineDashOffset = -simT * 30; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.restore();
    }
  }
  // СУНДУК — ГРУЗ РАЗОБРАННЫХ ОСТАНКОВ В КОСМОСЕ (слово пользователя 2026-12-26: «груз из трюма будет висеть в космосе сундуком, который можно
  // двойным щелчком мыши подобрать, как и антиматерию, если они в радиусе захвата»; «сундуки лежат лишь час»): World.lootList. Место — где
  // разобрали (x, y), иначе — у тела. 1-й щелчок — выделение, 2-й — лететь и подобрать: в радиусе захвата (captureOf, как у антиматерии) груз
  // уходит в трюм, сколько влезет (Ship.pickUp), остаток висит дальше.
  let ltSel = null;
  function lootPos(L) {
    if (L.x != null) return { x: L.x, y: L.y };
    const b = L.planet != null ? sysBody(sys, L.planet) : null; if (!b) return { x: 0, y: 0 };
    const p = planetPos(b, simT), r = (b.orbitR || 4) * 1.6; return { x: p.x + r, y: p.y };
  }
  const lootHere = () => (World.lootList ? World.lootList(sys.gstar.id) : []);
  function drawLoot() {
    const L = lootHere(); if (!L.length) return;
    ctx.save();
    for (const x of L) {
      const w = lootPos(x), s = toScreen(w.x, w.y, v3 ? shipH() : 0); if (s.behind || s.x < -30 || s.y < -30 || s.x > cam.W + 30 || s.y > cam.H + 30) continue;
      const left = 1 - (Date.now() - x.t) / (World.WRECK_MS || 3600000), fl = 0.8 + 0.2 * Math.sin(simT * 4 + x.t % 7), on = ltSel === x.id || ship.ltPick === x.id;
      const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, 14); g.addColorStop(0, 'rgba(255,220,140,' + 0.5 * fl + ')'); g.addColorStop(1, 'rgba(255,180,60,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, 14, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#c98a3a'; ctx.strokeStyle = '#ffe2a8'; ctx.lineWidth = 1.2; ctx.fillRect(s.x - 5, s.y - 4, 10, 8); ctx.strokeRect(s.x - 5, s.y - 4, 10, 8);
      ctx.beginPath(); ctx.moveTo(s.x - 5, s.y - 1); ctx.lineTo(s.x + 5, s.y - 1); ctx.stroke();
      if (on) { ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.arc(s.x, s.y, 13, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffe2a8';
        ctx.fillText('Груз ' + (x.from || '') + ' · ' + Math.max(0, Math.ceil(left * 60)) + ' мин', s.x, s.y - 16); }
    }
    ctx.restore();
  }
  function lootAt(sx, sy) {
    let best = null, bd = 16;
    for (const x of lootHere()) { const w = lootPos(x), s = toScreen(w.x, w.y, v3 ? shipH() : 0), d = Math.hypot(s.x - sx, s.y - sy); if (d < bd) { bd = d; best = x; } }
    return best;
  }
  function lootPickStep() {
    const id = ship.ltPick; if (!id) return;
    const L = lootHere().find(x => x.id === id); if (!L) { ship.ltPick = null; return; }
    if (['landed', 'landing', 'warpout'].includes(ship.state)) return;
    const me = World.active(), cap = captureOf(shipDesign(me)); if (!(cap.reach > 0)) { ship.ltPick = null; say('Нет грузового отсека — захватывать нечем'); return; }
    const w = lootPos(L), d = Math.hypot(ship.x - w.x, ship.y - w.y);
    if (d > cap.reach) return;
    ship.amBeam = w;
    const got = Ship.pickUp(me, L.goods), n = Object.values(got).reduce((a, v) => a + v, 0);
    ship.ltPick = null; ltSel = null;
    if (n > 0) { World.lootTake(id, got); World.save(); say('Груз в трюме: ' + Object.keys(got).map(k => k + ' ' + got[k]).join(', ') + (lootHere().some(x => x.id === id) ? ' · остальное не влезло' : '')); }
    else say('Трюм полон — груз некуда взять');
    renderCard(true);
  }
  function amAt(sx, sy) {
    let best = null, bd = 16;
    for (const a of amList()) { const s = toScreen(a.x, a.y), d = Math.hypot(s.x - sx, s.y - sy); if (d < bd) { bd = d; best = a; } }
    return best;
  }
  // Захват: каждый кадр, пока у корабля есть цель-груз. Тянет только свой корабль — других на экране системы нет,
  // но captureVel принимает список, и второй корабль просто добавится в pullers.
  function amPickStep(dt) {
    ship.amBeam = null;
    const P = ship.amPick; if (!P) return;
    if (P.tick !== amTick()) { ship.amPick = null; say('Груз рассеялся — такт сменился'); return; }
    const a = amList().find(x => x.id === P.id);
    if (!a) { ship.amPick = null; return; }
    if (ship.state === 'landed' || ship.state === 'landing' || ship.state === 'warpout') return;
    const me = World.active(), cap = captureOf(shipDesign(me));
    if (!(cap.reach > 0)) { ship.amPick = null; say('Нет грузового отсека — захватывать нечем'); return; }
    const d = Math.hypot(ship.x - a.x, ship.y - a.y);
    if (d > CAPTURE.catchAU * AU) {
      if (d >= cap.reach) return;
      const v = captureVel(a, [{ x: ship.x, y: ship.y, reach: cap.reach, force: cap.force }]);
      amMove[a.id] = { x: a.x + v.x * dt, y: a.y + v.y * dt };
      ship.amBeam = amMove[a.id];
      return;
    }
    const got = Ship.pickUp(me, { antimatter: a.left });
    ship.amPick = null; amSel = null;
    if (got.antimatter) { World.amTake(sys.gstar.id, P.tick, a.id, got.antimatter); say(`Антиматерия в трюме: +${got.antimatter}`); }
    else say('Трюм полон — антиматерию некуда взять');
    renderCard(true);
  }

  // Масштабная сетка 100 × 100 (линии — drawGridLines в viewport.js). Подпись — в а. е.
  // и в световом времени: 1 а. е. ≈ 8,317 световой минуты.
  let showGrid = true, lastScale = '';
  function lightTime(au) {
    const min = au * 8.317;
    if (min < 1) return niceNum(min * 60) + ' св. с';
    if (min < 60) return niceNum(min) + ' св. мин';
    if (min < 60 * 48) return niceNum(min / 60) + ' св. ч';
    return niceNum(min / 1440) + ' св. сут';
  }
  function drawScaleGrid() {
    const au = drawGridLines(ctx, cam, 100) / AU;
    const txt = `Сетка 100 × 100 · клетка ≈ ${niceNum(au)} а. е. (${lightTime(au)}) · экран ≈ ${niceNum(au * 100)} а. е. (${lightTime(au * 100)})`;
    if (txt !== lastScale) { lastScale = txt; $('h-scale').textContent = txt; }
  }

  function drawStar(c) {
    const st = sys.star, kind = st.type.key, col = st.color;
    const sr = Math.max(4, st.radius * cam.zoom);
    const disc = (r, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.fill(); };

    if (st.poi) { drawPoiCenter(c, st, sr); return; }
    if (kind === 'blackhole') {
      // Аккреционный диск — сплюснутое светящееся кольцо, в центре чёрный горизонт.
      ctx.save();
      ctx.translate(c.x, c.y); ctx.rotate(-0.35); ctx.scale(1, 0.32);
      const g = ctx.createRadialGradient(0, 0, sr * 0.9, 0, 0, sr * 3.4);
      g.addColorStop(0, hexA(col, 0.95)); g.addColorStop(0.35, hexA(col, 0.45)); g.addColorStop(1, hexA(col, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, sr * 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      disc(sr, '#000');
      ctx.strokeStyle = hexA(col, 0.9); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(c.x, c.y, sr * 1.05, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 1;
      return;
    }

    const glowR = sr * (kind === 'neutron' ? 7 : kind === 'protostar' ? 6 : 4);
    const glow = ctx.createRadialGradient(c.x, c.y, sr * 0.3, c.x, c.y, glowR);
    glow.addColorStop(0, col); glow.addColorStop(0.25, hexA(col, 0.35)); glow.addColorStop(1, hexA(col, 0));
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(c.x, c.y, glowR, 0, Math.PI * 2); ctx.fill();

    if (kind === 'neutron') {
      // Пульсар: два вращающихся луча.
      ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(simT * 2.5);
      for (const s of [1, -1]) {
        const g = ctx.createLinearGradient(0, 0, s * sr * 16, 0);
        g.addColorStop(0, hexA(col, 0.6)); g.addColorStop(1, hexA(col, 0));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(s * sr * 16, -sr * 1.2); ctx.lineTo(s * sr * 16, sr * 1.2); ctx.fill();
      }
      ctx.restore();
    }
    if (kind === 'protostar') {
      // Пылевой протопланетный диск.
      ctx.strokeStyle = 'rgba(190,120,70,0.35)'; ctx.lineWidth = Math.max(2, sr * 0.6);
      ctx.beginPath(); ctx.ellipse(c.x, c.y, sr * 3, sr * 0.9, -0.3, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 1;
    }
    drawBhStream();
    disc(sr * 0.9, '#fff');
    disc(sr, hexA(col, 0.8));
  }

  // ЦЕНТР ТОЧКИ ИНТЕРЕСА (План «Точки интереса»): мёртвая планета и поле — центра нет (планета сама на месте центра, gen.js generatePoiSystem); мёртвая
  // станция — кольцо со спицами, тусклый маяк мигает; врата — кольцо (размер — чуть меньше самой малой планеты), внутри тёмная гладь; разрушенная
  // система — два сливающихся ядра и выброс (по образцу пользователя — столкновение двух звёзд); распылившаяся звезда — белый карлик в облаке.
  function drawPoiCenter(c, st, sr) {
    const k = st.poi, R = Math.max(5, st.radius * cam.zoom), disc = (x, y, r, f) => { ctx.fillStyle = f; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); };
    ctx.save();
    if (k === 'ruin') {   // сама станция — тело (sys.ruin), её рисует drawStations; здесь — огонь маяка
      if (Math.floor(Date.now() / 900) % 2 === 0) disc(c.x + R * 0.9, c.y - R * 0.9, Math.max(1.5, R * 0.12), '#9fffd0');   // маяк
    } else if (k === 'gate') {
      const g = ctx.createRadialGradient(c.x, c.y, R * 0.6, c.x, c.y, R * 1.8);
      g.addColorStop(0, 'rgba(95,224,255,0.35)'); g.addColorStop(1, 'rgba(95,224,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, R * 1.8, 0, Math.PI * 2); ctx.fill();
      disc(c.x, c.y, R * 0.8, 'rgba(8,20,40,0.9)');
      ctx.strokeStyle = '#5fe0ff'; ctx.lineWidth = Math.max(2, R * 0.22); ctx.beginPath(); ctx.arc(c.x, c.y, R, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(200,250,255,0.7)'; ctx.lineWidth = 1;
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(c.x + Math.cos(a) * R * 0.85, c.y + Math.sin(a) * R * 0.85); ctx.lineTo(c.x + Math.cos(a) * R * 1.15, c.y + Math.sin(a) * R * 1.15); ctx.stroke(); }
    } else if (k === 'wreck') {
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, R * 7);
      g.addColorStop(0, 'rgba(255,230,190,0.95)'); g.addColorStop(0.2, 'rgba(255,160,80,0.45)'); g.addColorStop(1, 'rgba(255,120,40,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, R * 7, 0, Math.PI * 2); ctx.fill();
      ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(-0.9);
      for (const s of [1, -1]) { const j = ctx.createLinearGradient(0, 0, 0, s * R * 14); j.addColorStop(0, 'rgba(255,245,220,0.75)'); j.addColorStop(1, 'rgba(255,200,140,0)');
        ctx.fillStyle = j; ctx.beginPath(); ctx.moveTo(-R * 0.35, 0); ctx.lineTo(R * 0.35, 0); ctx.lineTo(R * 0.9, s * R * 14); ctx.lineTo(-R * 0.9, s * R * 14); ctx.fill(); }
      ctx.restore();
      disc(c.x - R * 0.55, c.y + R * 0.2, R * 0.75, '#fff6e6'); disc(c.x + R * 0.6, c.y - R * 0.25, R * 0.6, '#eaf2ff');
    } else if (k === 'dwarf') {
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, R * 9);
      g.addColorStop(0, 'rgba(225,238,255,0.9)'); g.addColorStop(0.15, 'rgba(170,200,255,0.35)'); g.addColorStop(1, 'rgba(120,150,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, R * 9, 0, Math.PI * 2); ctx.fill();
      disc(c.x, c.y, R * 0.6, '#ffffff');
    }
    ctx.restore();
  }
  function drawNebula() {
    for (const b of nebula) {
      const s = toScreen(b.x, b.y), r = b.r * cam.zoom;
      if (s.x + r < 0 || s.y + r < 0 || s.x - r > cam.W || s.y - r > cam.H) continue;
      const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, r);
      g.addColorStop(0, hexA(b.color, b.a)); g.addColorStop(1, hexA(b.color, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, Math.PI * 2); ctx.fill();
    }
  }

  // Размер корабля при посадке и взлёте: подходит и уменьшается до 0,45 (как всегда было на плоской карте), у самого тела исчезает; в секторе поля остаётся виден.
  function landScale() {
    const u = ship.state === 'landing' ? smooth(ship.anim) : ship.state === 'takeoff' ? 1 - smooth(ship.anim) : ship.state === 'landed' ? 1 : 0;
    return onGround(u, ship.planet) ? Math.max(0.01, (1 - 0.55 * u) * Math.min(1, (1 - u) / 0.12)) : v3 ? 1 : 1 - 0.55 * u;
  }
  function drawShip() {
    if (onGround(ship.state === 'landed', ship.planet)) return;
    const s = toScreen(ship.x, ship.y), meD = shipDesign(World.active()), px = shipPx(meD, ship.x, ship.y, 0), lod = shipLod(px);
    if (lod !== 'hull') { shipSign(s.x, s.y, ship.heading, lod, '#9cc6ff', 'вы'); return; }
    const L = px * landScale();
    ctx.save();
    ctx.translate(s.x, s.y);
    // ВЫТЯГИВАНИЕ ОТ СКОРОСТИ: с 20 % c корпус тянется вдоль скорости и сужается, у 0,98 c — втрое длиннее.
    // Тянется по СКОРОСТИ, а не по носу: при торможении нос развёрнут назад, а след скорости — нет.
    const beta = Math.hypot(ship.vx || 0, ship.vy || 0) / SHIP_LIGHT;
    if (beta > 0.2 && ['flying', 'warpout', 'coast', 'adrift'].includes(ship.state)) {
      const e = Math.min(1, ((beta - 0.2) / 0.78) ** 2), va = Math.atan2(ship.vy, ship.vx);
      ctx.rotate(va); ctx.scale(1 + 2 * e, 1 - 0.45 * e); ctx.rotate(ship.heading - va);
    } else ctx.rotate(ship.heading);
    if (ship.thrust) {
      ctx.fillStyle = `rgba(255,${150 + Math.random() * 80 | 0},80,0.9)`;
      ctx.beginPath();
      const f = ship.thrustRev ? -1 : 1;   // торможение без разворота — струя вперёд, у носа (2026-12-29)
      ctx.moveTo(-f * L * 0.6, -L * 0.25); ctx.lineTo(-f * L * (1.2 + Math.random() * 0.5), 0); ctx.lineTo(-f * L * 0.6, L * 0.25);
      ctx.fill();
    }
    // КОРПУС — ПО ПАЛУБАМ ИЗ КОНСТРУКТОРА (viewport.js drawShipBody): форма не выдумана, это те же
    // клетки сетки 5 × 7, что игрок занял в конструкторе. Треугольник остаётся запасным вариантом,
    // если дизайн почему-то не нашёлся.
    shipBody(L);
    ctx.restore();
  }
  function shipBody(L) {
    const design = typeof shipDesign === 'function' ? shipDesign(World.active()) : null;
    if (design && typeof drawShipBody === 'function') drawShipBody(ctx, design, L);
    else {
      ctx.fillStyle = '#e8f0ff';
      ctx.strokeStyle = '#4c8dff';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(L, 0); ctx.lineTo(-L * 0.7, -L * 0.6); ctx.lineTo(-L * 0.4, 0); ctx.lineTo(-L * 0.7, L * 0.6);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    }
  }

  // ---------- Анимации скачка и телепорта ----------
  const fxSmooth = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  function drawFx(f) {
    let u = fxU(f);
    if (f.delay) { const d = f.delay / f.T; if (u < d) return; u = (u - d) / (1 - d); }
    const wx = f.follow ? ship.x : f.x, wy = f.follow ? ship.y : f.y, h = f.follow ? ship.heading : f.h;
    const hh = lineH(), p = toScreen(wx, wy, hh), L = v3 ? Math.max(13, S3.shipLen(shipDesign(World.active())) * kAt(wx, wy, hh) / 1.7) : 13, ha = scrAng(wx, wy, h, hh);
    if (f.kind === 'out' || f.kind === 'in') drawStreak(p, ha, L, f.kind === 'out' ? u : 1 - u, f.kind === 'out' ? 1 : -1);
    else drawTeleport(f, p, ha, L, u);
  }
  // СКАЧОК: фаза А — корпус тянется вперёд в линию и сужается; фаза Б — линия срывается вперёд, хвост догоняет нос,
  // и она гаснет. Выход из скачка — то же в обратную сторону (u идёт от 1 к 0), линия приходит СЗАДИ (dir = −1).
  function drawStreak(p, h, L, u, dir) {
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(h);
    if (u < 0.55) {
      const e = (u / 0.55) ** 2;
      ctx.save(); ctx.translate(dir * e * 3 * L, 0); ctx.scale(1 + 8 * e, Math.max(0.08, 1 - 0.9 * e)); shipBody(L); ctx.restore();
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createLinearGradient(-6 * L * e, 0, 12 * L * e, 0);
      g.addColorStop(0, 'rgba(120,170,255,0)'); g.addColorStop(0.6, `rgba(200,225,255,${0.8 * e})`); g.addColorStop(1, `rgba(255,255,255,${e})`);
      ctx.strokeStyle = g; ctx.lineWidth = 1 + 2 * e;
      ctx.beginPath(); ctx.moveTo(dir * (-L - 6 * L * e), 0); ctx.lineTo(dir * (L + 12 * L * e), 0); ctx.stroke();
    } else {
      const w = (u - 0.55) / 0.45;
      const head = dir * (13 * L + w * 40 * L), tail = dir * (-7 * L + w * w * 53 * L);
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = `rgba(225,240,255,${1 - w})`; ctx.lineWidth = 2.5 * (1 - w) + 0.4;
      ctx.beginPath(); ctx.moveTo(tail, 0); ctx.lineTo(head, 0); ctx.stroke();
      if (w < 0.35) {   // вспышка в точке срыва
        const r = 10 + 30 * w, a = 1 - w / 0.35, gr = ctx.createRadialGradient(dir * 13 * L, 0, 0, dir * 13 * L, 0, r);
        gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(1, 'rgba(120,170,255,0)');
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(dir * 13 * L, 0, r, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }
  // ТЕЛЕПОРТ: рябь пространства — кольца вокруг корабля с картинкой фона, сжатой и растянутой по волне (как линза
  // чёрной дыры на карте галактики); корпус тает и рассыпается частицами, рябь стягивается в точку. Прибытие —
  // наоборот: частицы сходятся, корпус проявляется.
  const fxCanvas = document.createElement('canvas'), fxCtx = fxCanvas.getContext('2d');
  function drawTeleport(f, p, h, L, u) {
    const into = f.kind === 'tpin', v = into ? 1 - u : u;   // v: 0 — корабль цел, 1 — растворился
    const env = fxSmooth(u / 0.25) * (1 - fxSmooth((u - 0.75) / 0.25));
    const R = 90, D = cam.DPR;
    // 1) рябь: снимок области под кораблём, кольцами с волной масштаба
    if (env > 0.01) {
      const S = Math.ceil(2 * R * D);
      if (fxCanvas.width !== S) { fxCanvas.width = S; fxCanvas.height = S; }
      fxCtx.clearRect(0, 0, S, S);
      fxCtx.drawImage(cvs, (p.x - R) * D, (p.y - R) * D, S, S, 0, 0, S, S);
      const N = 14, ph = performance.now() / 1000 * 9 * (into ? -1 : 1);
      for (let i = N - 1; i >= 0; i--) {
        const r0 = R * i / N, r1 = R * (i + 1) / N, rm = (r0 + r1) / 2;
        const k = 1 + 0.12 * env * Math.sin(rm / R * 9 - ph) * (1 - rm / R);
        ctx.save(); ctx.beginPath(); ctx.arc(p.x, p.y, r1, 0, Math.PI * 2); ctx.arc(p.x, p.y, r0, 0, Math.PI * 2, true); ctx.clip();
        ctx.clearRect(p.x - r1, p.y - r1, 2 * r1, 2 * r1);
        ctx.drawImage(fxCanvas, p.x - R * k, p.y - R * k, 2 * R * k, 2 * R * k);
        ctx.restore();
      }
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (let j = 0; j < 3; j++) {
        const rr = ((performance.now() / 1000 * 0.9 + j / 3) % 1) * R, ra = rr / R;
        ctx.strokeStyle = `rgba(170,140,255,${0.55 * env * (into ? ra : 1 - ra)})`; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(p.x, p.y, into ? R - rr : rr, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.restore();
    }
    // 2) корпус тает (и дрожит), 3) частицы разлетаются с завихрением
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(h);
    const body = 1 - fxSmooth((v - 0.1) / 0.5);
    if (body > 0.01) {
      ctx.save(); ctx.globalAlpha = body;
      const j = (1 - body) * 2.5; ctx.translate((Math.random() - 0.5) * j, (Math.random() - 0.5) * j);
      ctx.scale(1, 1 - 0.3 * (1 - body)); shipBody(L); ctx.restore();
    }
    ctx.globalCompositeOperation = 'lighter';
    for (const q of f.parts) {
      const w = (v - q.d) / 0.45; if (w <= 0 || w >= 1) continue;
      const dist = w * q.sp * 2.2 * L, ang = Math.atan2(q.y, q.x) + q.sw * w;
      const x = q.x * L + Math.cos(ang) * dist, y = q.y * L + Math.sin(ang) * dist;
      ctx.fillStyle = `rgba(${190 + 60 * (1 - w) | 0},${200 + 40 * (1 - w) | 0},255,${(1 - w) * 0.9})`;
      ctx.beginPath(); ctx.arc(x, y, 1.6 * (1 - w) + 0.4, 0, Math.PI * 2); ctx.fill();
    }
    // 4) стягивание в точку в конце ухода (в начале прибытия — раскрытие из точки)
    const pinch = into ? 1 - fxSmooth(u / 0.3) : fxSmooth((u - 0.7) / 0.2) * (1 - fxSmooth((u - 0.9) / 0.1));
    if (pinch > 0.01) {
      const r = 4 + 14 * pinch, g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
      g.addColorStop(0, `rgba(255,255,255,${pinch})`); g.addColorStop(1, 'rgba(160,120,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  const kBody = p => { if (!v3) return cam.zoom; const w = planetPos(p, simT); return kAt(w.x, w.y); };
  const planetScreenR = p => p.moonOf != null ? Math.max(1.5, p.r * kBody(p)) : Math.max(p.type === 'asteroid' ? 2.5 : 4, p.r * kBody(p));
  // Луны видны, когда их орбиты на экране отходят от планеты (иначе — каша из точек на диске).
  const moonsVisible = p => p.type !== 'asteroid' && p.moons && p.moons.length && (p.moons[0].ma - p.r) * kBody(p) > 6;
  // КРУПНЫЙ АСТЕРОИД ПОЛЯ (ТЗ §5.10): заметно больше камней пояса, с именем; на нём можно сесть.
  function drawBig(m, c) {
    const mp = planetPos(m, simT), ms = toScreen(mp.x, mp.y), r = Math.max(2.5, m.r * cam.zoom);
    if (ms.x < -r - 40 || ms.y < -r - 40 || ms.x > cam.W + r + 40 || ms.y > cam.H + r + 40) return;
    const col = PLANET_TYPES.asteroid.colors;
    const lx = c.x - ms.x, ly = c.y - ms.y, ll = Math.hypot(lx, ly) || 1;
    const g = ctx.createRadialGradient(ms.x + lx / ll * r * 0.5, ms.y + ly / ll * r * 0.5, r * 0.1, ms.x, ms.y, r);
    g.addColorStop(0, col[0]); g.addColorStop(0.6, col[1]); g.addColorStop(1, col[2]);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ms.x, ms.y, r, 0, Math.PI * 2); ctx.fill();
    if (m === selected) { ctx.strokeStyle = '#7fb6ff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(ms.x, ms.y, r + 6, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1; }
    if (m === selected || cam.zoom * m.a > 60) {
      ctx.fillStyle = m === selected ? '#cfe2ff' : 'rgba(200,215,240,0.6)';
      ctx.fillText(m.name.split(' (')[0], ms.x, ms.y + r + 16);
    }
  }
  // СЕКТОРА ПОЛЕЙ (ТЗ §5.10): 12 дуг на каждое поле, поворачиваются вместе с камнями. Видны границы, номер,
  // и подсвечен выбранный (или тот, под курсором) — сектор и есть место добычи.
  function sectorAngle(sec, t) { return sec.phase + sec.omega * t; }
  function drawSectors(c) {
    ctx.save();
    for (const p of sys.planets) {
      if (p.type !== 'asteroid' || !p.sectors) continue;
      const hw = p.beltHalfWidth || 1, r0 = (p.a - hw) * cam.zoom, r1 = (p.a + hw) * cam.zoom, n = p.sectors.length;
      if (r1 - r0 < 3 && cam.zoom * p.a < 40) continue;
      for (const sec of p.sectors) {
        const a0 = sectorAngle(sec, simT) - Math.PI / n, a1 = a0 + 2 * Math.PI / n;
        const on = sec === selected || sec === hoverKey, mine = ship.planet === sec;
        if (on || mine) {
          ctx.fillStyle = on ? 'rgba(127,182,255,0.14)' : 'rgba(255,205,120,0.12)';
          ctx.beginPath(); ctx.arc(c.x, c.y, r1 + 2, a0, a1); ctx.arc(c.x, c.y, Math.max(0, r0 - 2), a1, a0, true); ctx.closePath(); ctx.fill();
        }
        ctx.strokeStyle = 'rgba(160,150,130,0.22)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(c.x + Math.cos(a0) * (r0 - 2), c.y + Math.sin(a0) * (r0 - 2));
        ctx.lineTo(c.x + Math.cos(a0) * (r1 + 2), c.y + Math.sin(a0) * (r1 + 2)); ctx.stroke();
        if (r1 * 2 * Math.PI / n > 40) {
          const am = (a0 + a1) / 2, rr = r1 + 12;
          ctx.fillStyle = on ? '#cfe2ff' : 'rgba(200,190,170,0.55)'; ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center';
          ctx.fillText(String(sec.sectorNo + 1), c.x + Math.cos(am) * rr, c.y + Math.sin(am) * rr + 4);
        }
      }
    }
    ctx.restore();
  }
  // Сектор под курсором: точка в полосе поля, угол — в системе, повёрнутой вместе с полем.
  function sectorAt(sx, sy) {
    const w = toWorld(sx, sy), d = Math.hypot(w.x, w.y), ang = Math.atan2(w.y, w.x);
    for (const p of sys.planets) {
      if (p.type !== 'asteroid' || !p.sectors) continue;
      const hw = Math.max(p.beltHalfWidth || 1, 8 / kAt(w.x, w.y));
      if (Math.abs(d - p.a) > hw) continue;
      const n = p.sectors.length, base = sectorAngle(p.sectors[0], simT) - Math.PI / n;
      let k = Math.floor((((ang - base) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) / (2 * Math.PI / n));
      return p.sectors[Math.min(n - 1, k)];
    }
    return null;
  }
  // Подсказка сектора: шанс каждого ресурса за такт, интервал, кораблей в секторе и их теснота.
  function sectorRows(sec) {
    const rows = RESOURCES.filter(r => sec.probs[r.key]).sort((a, b) => sec.probs[b.key].p - sec.probs[a.key].p);
    const ships = Ship.fieldShips(sys.gstar.id, sec.index, Date.now()), k = Ship.fieldCrowd(Math.max(1, ships + 1));
    return '<div class="kv">' + rows.map(r => { const q = sec.probs[r.key];
      return `<span>${r.name}</span><b>${Math.round(q.p * 100)} % · ${q.v[0]}…${q.v[1]}</b>`; }).join('') + '</div>' +
      `<div class="note">Шанс за такт (10 минут) и сколько выпадет; богатство поля ×${sec.field.rich.toFixed(2).replace('.', ',')}. ` +
      `Кораблей в секторе: ${ships}; каждый следующий снижает добычу всех на ${Math.round(FIELD.crowd * 100)} % — придёте сюда, будет ×${k.toFixed(2).replace('.', ',')}.</div>`;
  }
  // СТАНЦИИ (ТЗ §8.36): колонии на телах-станциях этой звезды — свои, NPC и их вахты. Рисуются кольцом
  // со спицами, ядром и панелями — чтобы читались как станция, и КРУПНЕЕ лун (слово пользователя: «для
  // заметности»): радиус — 1,6 самой крупной луны хозяина и не меньше трети планеты (на экране), не меньше 9 px. Модули видны цветом:
  // портал — фиолетовое сияние, ускоритель — голубое, сборщик — оранжевое.
  function stationsHere() {
    const out = [], star = sys.gstar.id, seen = new Set();
    const take = (st, pl, col) => {
      if (st !== star || !(isStationIndex(pl) || isFarStationIndex(pl)) || seen.has(pl)) return;
      const b = sysBody(sys, pl); if (b) { seen.add(pl); out.push({ b, col }); }
    };
    if (typeof World === 'undefined') return out;
    for (const e of (World.colonyList ? World.colonyList() : [])) take(e.star, e.planet, e.col);
    for (const e of (World.npcList ? World.npcList() : [])) {
      take(e.star, e.planet, e.col);
      for (const k in (e.col && e.col.npcSubs) || {}) { const [st, pl] = k.split(':').map(Number); take(st, pl, e.col.npcSubs[k]); }
    }
    for (const t of (typeof World.traderList === 'function' ? World.traderList() : [])) if (t.station) take(t.station.star, t.station.planet, t.station);
    for (const p of (typeof World.pirateList === 'function' ? World.pirateList() : [])) take(p.star, p.planet, { pirate: p, buildings: [] });   // пиратская станция автоботов
    if (sys.ruin && !seen.has(RUIN_INDEX)) { seen.add(RUIN_INDEX); out.push({ b: sys.ruin, col: { ruin: true, buildings: [] } }); }   // мёртвая станция точки интереса
    return out;
  }
  // ---------- КОРАБЛИ NPC (2026-12-13, слово пользователя: «корабли и станции NPC не рисуются на картах — это первым делом») ----
  // Где корабль — Npc.shipsView (флоты колоний через Routes.where, торговцы — по их работе). Стоит — у своего тела (на кольце
  // вокруг него, разнесены по номеру); летит в системе — по прямой между телами по доле времени; межзвёздный — первая
  // половина времени уходит от тела к краю системы в сторону цели, вторая — от края к телу назначения. Цвет: колонии NPC —
  // красноватые, торговцы — жёлтые. Рисунок только показывает: расчёты полёта остаются у Routes и Npc.
  let npcDrawn = [], npcView = [], npcViewAt = 0, npcMesh = [], stMesh = [];   // npcMesh, stMesh — корабли NPC и станции этого кадра для 3D-сцены
  const npcGrounded = v => onGround(v.at.landed && !v.at.fly && v.at.planet != null, v.at.planet != null ? sysBody(sys, v.at.planet) : null);
  const npcShipAt = (sx, sy) => { let best = null; for (const n of npcDrawn) { const d = Math.hypot(n.x - sx, n.y - sy); if (d < 12 && (!best || d < best.d)) best = { d, v: n.v }; } return best; };
  function npcBodyPos(planet) {
    const b = planet != null ? sysBody(sys, planet) : null;
    return b ? { p: planetPos(b, simT), r: b.orbitR || b.r * 1.35 } : { p: { x: 0, y: 0 }, r: sys.star.r * 3 };
  }
  function npcEdge(fromStar, toStar) {
    const g = World.galaxy().stars, a = g[fromStar], b = g[toStar];
    let dx = b.x - a.x, dy = b.y - a.y; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    return { x: dx * SYSTEM_RADIUS, y: dy * SYSTEM_RADIUS };
  }
  // Где корабль NPC в мире системы в момент t (simT): { w — точка, h — курс, L — размер рисунка } или null (не в этой системе).
  // Одна функция на рисунок и на погоню за кораблём (npcTrack).
  const BACK_T = 20;
  // ГАРНИЗОН КИЛЕОБОТОВ МЁРТВОЙ СТАНЦИИ (ТЗ §3.1): корабли системы — Npc.kileo (общая логика: их знает и сервер сетевой игры), патруль — круг вокруг станции
  // (sys.garrison). Нападают сами (hostileStep) на всё в радаре без оценки шансов; в сетевой игре — тем же запросом боя серверу (netStart), сервер находит их по номеру (Npc.kileoById).
  function kileoViews() {
    if (!sys || !sys.ruin || typeof Npc === 'undefined' || !Npc.kileo) return [];
    return Npc.kileo(sys.gstar.id).filter(x => !x.ship.dead).map(x => ({ ship: x.ship, kind: 'kileo', owner: 'Килеоботы', okey: 'kileo:' + x.star, home: null, job: null,
      at: { star: x.star, planet: null, landed: false }, patrol: x.patrol }));
  }
  function npcPosAt(v, tt) {
    if (v.patrol) { const g = v.patrol, an = g.phase + g.dir * g.w * tt, w0 = { x: Math.cos(an) * g.a, y: Math.sin(an) * g.a };
      const bf = v.ship.backFrom; let w = w0; if (bf) { const k = (tt - bf.t) / BACK_T; if (k < 0 || k >= 1) delete v.ship.backFrom; else { const e = k * k * (3 - 2 * k); w = { x: bf.x + (w0.x - bf.x) * e, y: bf.y + (w0.y - bf.y) * e }; } }
      return { w, h: an + g.dir * Math.PI / 2, L: 7 }; }
    const here = sys.gstar.id, a0 = v.at; let w = null, h = 0, L = 7;
    // доля пути — по часам кадра, не из снимка раз в секунду (Npc.flyK): иначе корабль стоял секунду и прыгал
    const a = a0.fly && Npc.flyK ? Object.assign({}, a0, { k: Npc.flyK(a0, Date.now() + (tt - simT) * 1000) }) : a0;
    const bodyAt = pl => { const b = pl != null ? sysBody(sys, pl) : null; return b ? planetPos(b, tt) : { x: 0, y: 0 }; };
    // ВЗЛЁТ И ПОСАДКА ВИДНЫ (жалоба пользователя 2026-12-31: «взлетающие корабли NPC сразу появляются в стороне от планеты взлёта, не видно, как они садятся
    // и взлетают»): путь — от края диска тела вылета (со стороны цели) к краю диска тела прилёта, с разгоном у старта и торможением у цели (ease), а не
    // от центра к центру с постоянной скоростью. Только рисунок: где корабль по маршруту — Npc.shipsView, своих расчётов полёта нет.
    const ease = u => u * u * (3 - 2 * u);
    const rim = pl => { const b = pl != null ? sysBody(sys, pl) : null; return b ? b.r * 0.9 : 0; };
    const seg = (A, ra, Bp, rb, u, ea, eb) => { const dx = Bp.x - A.x, dy = Bp.y - A.y, l = Math.hypot(dx, dy) || 1, nx = dx / l, ny = dy / l;
      const S = { x: A.x + nx * ra, y: A.y + ny * ra }, E = { x: Bp.x - nx * rb, y: Bp.y - ny * rb }, q = ea && eb ? ease(u) : ea ? u * u : eb ? 1 - (1 - u) * (1 - u) : u;   // разгон у тела вылета, торможение у тела прилёта
      return { w: { x: S.x + (E.x - S.x) * q, y: S.y + (E.y - S.y) * q }, h: Math.atan2(ny, nx) }; };
    if (a.fly) {
      const f = a.from, t = a.to; let r = null;
      if (f.star === here && t.star === here) r = seg(bodyAt(f.planet), rim(f.planet), bodyAt(t.planet), rim(t.planet), a.k, true, true);
      else if (f.star === here && a.k < 0.5) r = seg(bodyAt(f.planet), rim(f.planet), npcEdge(here, t.star), 0, a.k * 2, true, false);
      else if (t.star === here && a.k >= 0.5) r = seg(npcEdge(here, f.star), 0, bodyAt(t.planet), rim(t.planet), (a.k - 0.5) * 2, false, true);
      if (r) { w = r.w; h = r.h; }
    } else if (a.star === here) {
      const B = npcBodyPos(a.planet), p = bodyAt(a.planet), ang = (v.ship.id * 2.399) % (Math.PI * 2) + tt * (a.landed ? 0 : 0.15 / ORBIT_SLOW);
      const rr = B.r * (a.landed ? 0.6 : 1.25);
      w = { x: p.x + Math.cos(ang) * rr, y: p.y + Math.sin(ang) * rr }; h = ang + Math.PI / 2;
      if (a.landed) L = 6;
      if (v.base) { w = p; h = 0; }   // пиратская станция — на своём теле, рисуется станцией (drawStations)
    }
    // ПОСЛЕ СТЫЧКИ — ПЛАВНО НА МАРШРУТ: BACK_T с от места, где корабль кончил бой, к точке маршрута (иначе он прыгал на неё)
    const bf = v.ship.backFrom; if (bf && w) { const k = (tt - bf.t) / BACK_T; if (k < 0 || k >= 1) delete v.ship.backFrom; else { const e = k * k * (3 - 2 * k); w = { x: bf.x + (w.x - bf.x) * e, y: bf.y + (w.y - bf.y) * e }; } }
    return w ? { w, h, L } : null;
  }
  // ПОГОНЯ ЗА КОРАБЛЁМ (слово пользователя 2026-12-18: «пока корабль летел на станцию, станция улетела — нет корректировки курса
  // под движение»): цель-корабль — где он в момент t и с какой скоростью (по разности положений), null — ушёл из системы.
  function npcTrack(id, tt) {
    const F = fightShip(id); if (F) return BattleSim.alive(F) ? { x: F.x, y: F.y, vx: F.vx, vy: F.vy } : null;   // в стычке — по ядру боя
    const v = npcView.find(x => x.ship.id === id); if (!v) return null;
    const a = npcPosAt(v, tt), b = npcPosAt(v, tt + 0.25); if (!a) return null;
    return { x: a.w.x, y: a.w.y, vx: b ? (b.w.x - a.w.x) / 0.25 : 0, vy: b ? (b.w.y - a.w.y) / 0.25 : 0 };
  }
  // Высота корабля NPC в 3D: свой слой, на стоянке у тела — над его диском.
  function npcH(v, w) {
    const d = shipDesign(v.ship), h = Scene3D.shipHeight(d), b = !v.at.fly && !v.at.landed && v.at.planet != null ? sysBody(sys, v.at.planet) : null;
    if (!b || b.sector) return h;
    const c = planetPos(b, simT);
    return Math.max(h, parkH(b, Math.hypot(w.x - c.x, w.y - c.y), S3.shipLen(d)));
  }
  // цели взятых заданий «уничтожить» и грабители охраняемой системы — видны и вне радара (js/law.js Law.marked)
  // WANT — на кого есть невзятое задание: метка, когда корабль и так виден (в радаре)
  let LM = new Set(), WANT = new Map(), lmAt = 0; function lawMarks(now) { if (now - lmAt < 1000) return; lmAt = now; if (typeof Law === 'undefined' || !Law.marked) return; LM = Law.marked();
    WANT = new Map(World.law().missions.filter(m => m.kind === 'kill' && !m.res && !m.by && m.target.owner !== World.me()).map(m => [m.target.sid, m])); }
  function drawNpcShips() {
    if (typeof Npc === 'undefined' || !Npc.shipsView || ROOM) return;   // боевая комната: только корабли боя
    const now = Date.now();
    if (now - npcViewAt > 1000) { npcViewAt = now; try { npcView = Npc.shipsView(now).concat(kileoViews()); } catch (_) { npcView = []; } }
    const here = sys.gstar.id; npcDrawn = [];
    radarZones(); lawMarks(now);
    let i = 0;
    for (const v of npcView) {
      const F = fightShip(v.ship.id); if (F && !BattleSim.alive(F)) continue;   // погиб в стычке
      const P = F ? { w: { x: F.x, y: F.y }, h: F.heading, L: 7 } : npcPosAt(v, simT); i++;
      if (!P || (!F && npcGrounded(v)) || v.ship.dead || v.base) continue;
      if (!F && !inRadar(P.w.x, P.w.y) && !LM.has(v.ship.id)) continue;   // вне радара ваших кораблей — не видно (ВИДИМОСТЬ ПО РАДАРУ)
      const { h } = P, d = typeof shipDesign === 'function' ? shipDesign(v.ship) : null;
      let { w, L } = P, hh = 0;
      if (v3) {                                       // на слое по размеру, в секторе поля — у камней
        const b = !v.at.fly && v.at.planet != null ? sysBody(sys, v.at.planet) : null;
        const q = F ? { x: F.x, y: F.y, h: BattleDraw.hOf(F) } : poseAt(w.x, w.y, npcH(v, w), v.at.landed ? b : null, v.at.landed ? 1 : 0);   // в стычке — высота из ядра
        w = q; hh = q.h; L = S3.shipLen(d) * kAt(q.x, q.y, hh) / 1.7;
      } else if (d) L = Scene3D.hullLen(d) * kAt(w.x, w.y, 0);
      const lod = shipLod(shipPx(d, w.x, w.y, hh));
      const s = toScreen(w.x, w.y, hh);
      if (s.x < -20 || s.y < -20 || s.x > cam.W + 20 || s.y > cam.H + 20) continue;
      const trader = v.kind === 'trader';
      if (LM.has(v.ship.id) || WANT.has(v.ship.id)) { ctx.save(); ctx.strokeStyle = '#ff4d4d'; ctx.lineWidth = 2; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.arc(s.x, s.y, 22, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = '#ff8a8a'; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(LM.has(v.ship.id) ? 'цель задания' : 'разыскивается', s.x, s.y - 28); ctx.restore(); }
      // МЕТКА ХОЗЯИНА ПОД КОРАБЛЁМ (слово пользователя 2026-12-18): цвет колонии; колония — круг, торговец — ромб; контур без
      // заливки, корабль рисуется поверх.
      const oc = Npc.shipColor ? Npc.shipColor(v) : null;
      if (oc && lod !== 'dot') markShape(s.x, s.y, (lod === 'hull' ? L : 6) + 5, oc, trader);
      const style = trader ? { fill: '#fff0b8', stroke: '#e0a92a', line: 1 } : { fill: '#ffd0c8', stroke: '#e0584a', line: 1 };
      if (lod !== 'hull') { shipSign(s.x, s.y, scrAng(w.x, w.y, h, hh), lod, oc || style.stroke, lod === 'dot' ? (v.ship.design || 'корабль') : null); npcDrawn.push({ x: s.x, y: s.y, v }); continue; }
      if (v3) { npcMesh.push({ id: v.ship.id, design: d, style, minPx: 0, x: w.x, y: w.y, h: hh, heading: h }); npcDrawn.push({ x: s.x, y: s.y, v }); continue; }
      ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(h);
      if (d && typeof drawShipBody === 'function') drawShipBody(ctx, d, L, style);
      else { ctx.fillStyle = style.fill; ctx.beginPath(); ctx.moveTo(L, 0); ctx.lineTo(-L * 0.7, -L * 0.6); ctx.lineTo(-L * 0.7, L * 0.6); ctx.fill(); }
      ctx.restore();
      npcDrawn.push({ x: s.x, y: s.y, v });
    }
  }
  // ЖИВАЯ СИСТЕМА (План «Бой в живой системе», шаг 1): своё движение — серверу (Online.kin): при смене тяги, состояния или курса (шаг 15°) — не чаще
  // 10 раз в секунду, без перемен — раз в 0,5 с в полёте и раз в 1 с на стоянке; сборка корпуса — раз в 10 с (номер dv — по её палубам). Сервер шлёт это
  // другим игрокам в системе; их корабли рисует drawLive по досчёту (Online.liveShips).
  let kinAt = -1e9, kinSig = '', kinDAt = -1e9, kinDv = null, liveDrawn = [];   // отсчёт — по настоящим часам: кадр урезан до 0,05 с, в фоновой вкладке кадры редки
  const fnv = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
  function liveStep(dt, force) {
    if (!window.Online || !Online.kin || !Online.live || ROOM) return;
    const a = World.active(); if (!a || a.dead) return;
    const now = performance.now() / 1000, el = now - kinAt;
    const sig = (ship.thrust ? 1 : 0) + '|' + ship.state + '|' + Math.round(ship.heading * 12 / Math.PI), moving = ship.state === 'flying' || Math.hypot(ship.vx, ship.vy) > 1;
    if (!force && (el < 0.1 || (sig === kinSig && el < (fight && fight.me ? 0.1 : moving ? 0.5 : 1)))) return;   // в бою — 10 раз в секунду
    kinAt = now; kinSig = sig;
    const d = shipDesign(a), dk = { name: d.name, decks: d.decks }, dv = fnv(JSON.stringify(dk));
    const m = { id: a.id, star: sys.gstar.id, design: a.design, dv, x: ship.x, y: ship.y, vx: ship.vx, vy: ship.vy, hd: ship.heading, h: shipH(), th: !!ship.thrust, st: ship.state,
      at: ship.planet ? ship.planet.index : null, ts: simT };
    if (now - kinDAt >= 10 || dv !== kinDv) { kinDAt = now; kinDv = dv; m.D = dk; }
    Online.kin(m);
  }
  function drawLive() {
    liveDrawn = []; if (!window.Online || !Online.liveShips || ROOM) return;
    const style = { fill: '#c8f4ff', stroke: '#22a9d6', line: 1 };
    for (const r of Online.liveShips(sys.gstar.id, simT)) { const m = r.m; if (m.st === 'landed' || m.st === 'landing') continue;
      if (!inRadar(r.x, r.y)) continue;   // другой игрок вне вашего радара — не видно
      const d = r.D || findDesign(m.design), hh = v3 ? m.h || 0 : 0, s = toScreen(r.x, r.y, hh);
      if (s.behind || s.x < -40 || s.y < -40 || s.x > cam.W + 40 || s.y > cam.H + 40) continue;
      const L = v3 ? S3.shipLen(d) * kAt(r.x, r.y, hh) / 1.7 : Scene3D.hullLen(d) * kAt(r.x, r.y, 0), lod = shipLod(shipPx(d, r.x, r.y, hh));
      if (lod !== 'hull') { if (lod === 'sym') markShape(s.x, s.y, 11, style.stroke, false); shipSign(s.x, s.y, scrAng(r.x, r.y, m.hd, hh), lod, style.stroke, lod === 'dot' ? m.name || 'игрок' : null);
        if (lod === 'sym') { ctx.save(); ctx.fillStyle = '#9fe6ff'; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(m.name || 'игрок', s.x, s.y - 16); ctx.restore(); }
        liveDrawn.push({ x: s.x, y: s.y, r }); continue; }
      markShape(s.x, s.y, L + 5, style.stroke, false);
      if (v3) npcMesh.push({ id: 'p' + m.me + ':' + m.id, design: d, style, minPx: 0, x: r.x, y: r.y, h: hh, heading: m.hd });
      else { ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(m.hd); drawShipBody(ctx, d, L, style); ctx.restore(); }
      ctx.save(); ctx.fillStyle = '#9fe6ff'; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(m.name || 'игрок', s.x, s.y - L - 9); ctx.restore();
      liveDrawn.push({ x: s.x, y: s.y, r }); }
  }
  // Контур метки хозяина: круг (колония NPC) или ромб (торговец), без заливки.
  function markShape(x, y, R, color, diamond) {
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.beginPath();
    if (diamond) { ctx.moveTo(x, y - R); ctx.lineTo(x + R, y); ctx.lineTo(x, y + R); ctx.lineTo(x - R, y); ctx.closePath(); }
    else ctx.arc(x, y, R, 0, Math.PI * 2);
    ctx.stroke(); ctx.restore();
  }
  // ХОЗЯЙСТВА КОЛОНИЙ NPC НА ТЕЛАХ (слово пользователя 2026-12-18: «дай 12 колониям 12 цветов и планеты их выделяй этим цветом
  // меткой с указанием населения»): кольцо цвета колонии вокруг тела и плашка с числом жителей над ним; вахты и станции —
  // так же. Станция торговца — ромб цвета колонии его системы. Данные — Npc.ownedAt, своих расчётов нет.
  function drawOwners() {
    if (typeof Npc === 'undefined' || !Npc.ownedAt) return;
    const here = sys.gstar.id;
    ctx.save(); ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const pill = (x, y, text, color) => {
      const w = ctx.measureText(text).width + 10, hh = 15;
      ctx.fillStyle = color; ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x - w / 2, y - hh / 2, w, hh, 7); else ctx.rect(x - w / 2, y - hh / 2, w, hh);
      ctx.fill(); ctx.fillStyle = '#0b1020'; ctx.fillText(text, x, y + 0.5);
    };
    for (const o of Npc.ownedAt(here)) {
      const b = sysBody(sys, o.planet); if (!b) continue;
      const bp = planetPos(b, simT), s = toScreen(bp.x, bp.y), r = Math.max(4, planetScreenR(b));
      if (s.x < -60 || s.y < -60 || s.x > cam.W + 60 || s.y > cam.H + 60) continue;
      const R = (isStationIndex(o.planet) || isFarStationIndex(o.planet)) ? (v3 ? stationPx(b) * 2.1 + 3 : Math.max(14, r * 2)) : r + 7;
      markShape(s.x, s.y, R, o.color, false);
      const zs = Npc.signFor && Npc.signFor(o.col);   // знак фракции слева от жителей (слово пользователя 2026-12-31)
      pill(s.x, s.y - R - 10, (zs ? zs.sym : '👤') + ' ' + Math.round(o.pop), o.color);
    }
    // СВОИ КОЛОНИИ — кольцо и плашка «★ ваша · жители» цвета игрока (PLAYER_COLOR, viewport.js)
    for (const e of (typeof World.colonyList === 'function' ? World.colonyList() : [])) {
      if (e.star !== here) continue;
      const b = sysBody(sys, e.planet), c = e.col || World.colony(e.star, e.planet) || {}; if (!b) continue;
      const bp = planetPos(b, simT), s = toScreen(bp.x, bp.y), r = Math.max(4, planetScreenR(b));
      if (s.x < -60 || s.y < -60 || s.x > cam.W + 60 || s.y > cam.H + 60) continue;
      const R = (isStationIndex(e.planet) || isFarStationIndex(e.planet)) ? (v3 ? stationPx(b) * 2.1 + 3 : Math.max(14, r * 2)) : r + 7;
      markShape(s.x, s.y, R, PLAYER_COLOR, false);
      const zs = World.faction && World.faction() != null ? ZODIAC[World.faction()] : null;
      pill(s.x, s.y - R - 10, '★ ваша · ' + (zs ? zs.sym : '👤') + ' ' + Math.round((c.pop || 0) + (c.robots || 0)), PLAYER_COLOR);
    }
    for (const t of (typeof World.traderList === 'function' ? World.traderList() : [])) {
      const S = t.station; if (!S || S.star !== here) continue;
      const b = sysBody(sys, S.planet), c = Npc.traderColor(t); if (!b || !c) continue;
      const bp = planetPos(b, simT), s = toScreen(bp.x, bp.y), R = v3 ? stationPx(b) * 2.5 + 3 : Math.max(16, planetScreenR(b) * 2.2);
      if (s.x < -60 || s.y < -60 || s.x > cam.W + 60 || s.y > cam.H + 60) continue;
      markShape(s.x, s.y, R, c, true);
      pill(s.x, s.y - R - 10, '◆ торговец #' + (t.id - Npc.TRADER_ID), c);
    }
    ctx.restore();
  }
  // Радиус станции на экране, px. В 3D она ещё и не меньше ST_R3 мировых единиц — вблизи сопоставима с кораблём (ДОПУЩЕНИЕ).
  const ST_R3 = 4;
  function stationPx(b) {
    const host = b.moonOf != null ? sys.planets[b.moonOf] : null;
    const moonR = host && host.moons && host.moons.length ? Math.max(...host.moons.map(m => planetScreenR(m))) : planetScreenR(b);
    return Math.max(9, moonR * 1.6, host ? planetScreenR(host) * 0.3 : 0, v3 ? ST_R3 * kBody(b) : 0);
  }
  const stationR3 = b => stationPx(b) / kBody(b);
  function drawStations(c) {
    const list = stationsHere(); if (!list.length) return;
    ctx.save();
    for (const { b, col } of list) {
      const host = b.moonOf != null ? sys.planets[b.moonOf] : null;
      if (host && !moonsVisible(host) && (b.ma - host.r) * kBody(host) < 6) continue;
      const bp = planetPos(b, simT), s = toScreen(bp.x, bp.y);
      const R = stationPx(b);
      if (s.behind || s.x < -R - 40 || s.y < -R - 40 || s.x > cam.W + R + 40 || s.y > cam.H + R + 40) continue;
      if (b.starOrbit) {                                     // дальняя орбита — тонкая окружность у края системы
        ctx.strokeStyle = 'rgba(170,150,230,0.10)'; ctx.lineWidth = 1;
        ringPath(0, 0, b.a, 0); ctx.stroke();
      } else if (host) {
        const hp = planetPos(host, simT);
        ctx.strokeStyle = 'rgba(160,190,220,0.14)'; ctx.lineWidth = 1;
        ringPath(hp.x, hp.y, b.ma, 0); ctx.stroke();
      }
      const kinds = new Set(((col && col.buildings) || []).filter(x => !x.dead).map(x => x.kind));
      const glow = col && col.pirate ? '255,60,60' : kinds.has('portal') ? '170,120,255' : kinds.has('accel') ? '110,210,255' : kinds.has('collector') ? '255,150,70' : null;
      const rot = stationRot(b.index, simT), owner = col && col.ruin ? '#7d8896' : col && col.pirate ? '#c9ced8' : col && col.station && col.trader != null ? '#ffd25a' : col && col.npc ? '#ff6a5a' : '#6dff9a';
      if (v3) stMesh.push({ id: b.index, x: bp.x, y: bp.y, r: stationR3(b), rot, glow, owner, blink: Math.floor(Date.now() / 600) % 2 === 0 });
      else {
      if (glow) {
        const g = ctx.createRadialGradient(s.x, s.y, R * 0.6, s.x, s.y, R * 2.2);
        g.addColorStop(0, 'rgba(' + glow + ',0.35)'); g.addColorStop(1, 'rgba(' + glow + ',0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, R * 2.2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(rot);
      // Солнечные панели — два крыла поперёк оси.
      const pw = R * 0.32, pl = R * 0.95;
      for (const sg of [-1, 1]) {
        ctx.fillStyle = '#2f5d99'; ctx.strokeStyle = '#8fb4e6'; ctx.lineWidth = 1;
        ctx.fillRect(sg > 0 ? R * 1.05 : -R * 1.05 - pl, -pw / 2, pl, pw);
        ctx.strokeRect(sg > 0 ? R * 1.05 : -R * 1.05 - pl, -pw / 2, pl, pw);
        ctx.beginPath();
        for (let k = 1; k < 3; k++) { const x = (sg > 0 ? R * 1.05 : -R * 1.05 - pl) + pl * k / 3; ctx.moveTo(x, -pw / 2); ctx.lineTo(x, pw / 2); }
        ctx.moveTo(sg * R * 0.95, 0); ctx.lineTo(sg * R * 1.05, 0); ctx.stroke();
      }
      // Кольцо жилых палуб и спицы.
      ctx.strokeStyle = '#b8c7d8'; ctx.lineWidth = Math.max(1.5, R * 0.2);
      ctx.beginPath(); ctx.arc(0, 0, R * 0.85, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = Math.max(1, R * 0.08); ctx.strokeStyle = '#8796a8';
      ctx.beginPath();
      for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4; ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * R * 0.85, Math.sin(a) * R * 0.85); }
      ctx.stroke();
      // Огни кольца.
      ctx.fillStyle = 'rgba(255,225,150,0.9)';
      for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; ctx.beginPath(); ctx.arc(Math.cos(a) * R * 0.85, Math.sin(a) * R * 0.85, Math.max(0.8, R * 0.05), 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
      // Ядро — цитадель.
      const hg = ctx.createRadialGradient(s.x - R * 0.12, s.y - R * 0.12, R * 0.05, s.x, s.y, R * 0.38);
      hg.addColorStop(0, '#f2f6fb'); hg.addColorStop(1, '#6d7c8f');
      ctx.fillStyle = hg; ctx.beginPath(); ctx.arc(s.x, s.y, R * 0.36, 0, Math.PI * 2); ctx.fill();
      // Маячок: мигает раз в секунду.
      if (Math.floor(Date.now() / 600) % 2 === 0) {
        ctx.fillStyle = owner;
        ctx.beginPath(); ctx.arc(s.x, s.y - R * 0.36 - 2, Math.max(1.2, R * 0.08), 0, Math.PI * 2); ctx.fill();
      }
      }
      if (b === selected) { ctx.strokeStyle = '#7fb6ff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(s.x, s.y, R * 2.2 + 4, 0, Math.PI * 2); ctx.stroke(); }
      if (b === selected || kBody(b) * (b.ma || b.a) > 40) {
        ctx.fillStyle = 'rgba(200,215,240,0.7)'; ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(b.name, s.x, s.y + R * 2.2 + 12);
      }
    }
    ctx.restore();
  }
  function drawMoons(p, s, c) {
    if (!moonsVisible(p)) return;
    ctx.lineWidth = 1;
    for (const m of p.moons) {
      ctx.strokeStyle = m === selected ? 'rgba(120,180,255,0.45)' : 'rgba(120,150,200,0.12)';
      ctx.beginPath(); ctx.arc(s.x, s.y, m.ma * cam.zoom, 0, Math.PI * 2); ctx.stroke();
    }
    for (const m of p.moons) {
      const mp = planetPos(m, simT), ms = toScreen(mp.x, mp.y), r = planetScreenR(m);
      const col = PLANET_TYPES[m.type].colors, mc = MOON_COLORS[m.kind] || col;
      const lx = c.x - ms.x, ly = c.y - ms.y, ll = Math.hypot(lx, ly) || 1;
      const g = ctx.createRadialGradient(ms.x + lx / ll * r * 0.5, ms.y + ly / ll * r * 0.5, r * 0.1, ms.x, ms.y, r);
      g.addColorStop(0, mc[0]); g.addColorStop(0.6, mc[1]); g.addColorStop(1, mc[2]);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(ms.x, ms.y, r, 0, Math.PI * 2); ctx.fill();
      if (m === selected) {
        ctx.strokeStyle = '#7fb6ff'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(ms.x, ms.y, r + 5, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (m === selected || (m.ma - p.r) * cam.zoom > 40) {
        ctx.fillStyle = m === selected ? '#cfe2ff' : 'rgba(200,215,240,0.5)';
        ctx.font = '11px system-ui, sans-serif';
        ctx.fillText(m.name, ms.x, ms.y + r + 13);
        ctx.font = '12px system-ui, sans-serif';
      }
    }
  }
  function planetAt(sx, sy) {
    // Планета под пальцем — с запасом, чтобы маленькие легко попадались на телефоне. Луна — только когда
    // видна, и она точнее планеты: щелчок рядом с луной выбирает луну, а не её планету.
    let best = null, bestD = Infinity;
    for (const p of sys.planets) {
      if (p.type === 'asteroid') for (const m of p.moons) {          // крупные астероиды поля
        const mp = planetPos(m, simT), ms = toScreen(mp.x, mp.y), dm = Math.hypot(ms.x - sx, ms.y - sy);
        if (dm < Math.max(planetScreenR(m) + 8, 16) && dm < bestD) { best = m; bestD = dm; }
      }
      const pp = planetPos(p, simT), s = toScreen(pp.x, pp.y);
      const d = Math.hypot(s.x - sx, s.y - sy);
      if (d < Math.max(planetScreenR(p) + 10, 22) && d < bestD) { best = p; bestD = d; }
      if (!moonsVisible(p)) continue;
      for (const m of p.moons) {
        const mp = planetPos(m, simT), ms = toScreen(mp.x, mp.y);
        const dm = Math.hypot(ms.x - sx, ms.y - sy);
        if (dm < Math.max(planetScreenR(m) + 6, 12) && dm - 6 < bestD) { best = m; bestD = dm - 6; }
      }
    }
    return best || sectorAt(sx, sy);
  }
  // СЫРЬЁ ПЛАНЕТЫ = СУММА ПО ЕЁ ГЕКСАМ (ТЗ §5.2, пользователь: «считаться она будет по сумме
  // месторождений»). Поверхность пересоздаётся из seed — тот же generateSurface, что на экране планеты.
  const totalsCache = new Map();
  function planetTotals(p) {
    if (totalsCache.has(p)) return totalsCache.get(p);
    const surf = generateSurface(p, sys.gstar), sum = {};
    for (const h of surf.hexes) for (const k in h.res) sum[k] = (sum[k] || 0) + h.res[k];
    const out = { sum, hexes: surf.hexes.length };
    totalsCache.set(p, out);
    return out;
  }
  const fmtN = n => Math.round(n).toLocaleString('ru-RU');
  function totalsRows(p) {
    const { sum } = planetTotals(p);
    const rows = RESOURCES.filter(r => sum[r.key]);
    if (!rows.length) return '<div class="note">Сырья нет.</div>';
    const mx = Math.max(...rows.map(r => sum[r.key]));
    return rows.map(r => `<div class="rr"><span class="rn">${r.name}</span>` +
      `<span class="rb"><i style="width:${sum[r.key] / mx * 100}%"></i></span><span class="rv">${fmtN(sum[r.key])}</span></div>`).join('');
  }
  // Наведение на планету — подсказка с суммой сырья (пользователь: «наведение на планету так же
  // будет показывать сумму ресурсов того или иного типа»).
  // ЛИПКАЯ ПОДСКАЗКА (слово пользователя 2026-12-18: «когда наводишься на корабль или планету, они движутся и выделение с них спадает;
  // пусть текст не исчезает, пока игрок не сдвинет мышь»): объект уехал из-под неподвижного курсора — подсказка остаётся, пока курсор
  // в пределах HOVER_KEEP px от места, где она появилась. Сдвинул дальше — ищем заново.
  const HOVER_KEEP = 10;
  let hoverKey = null, hoverAnchor = null;
  // ТАЙМЕР ДОБЫЧИ В ПОДСКАЗКЕ ПЛАНЕТЫ (слово пользователя 2026-12-25: «при наведении на планету показывай, сколько ещё там таймер
  // добычи — через сколько на ней повторно можно добывать»): съёмы активного корабля на этом теле в этом такте (Ship.quickLeft —
  // тот же счёт, что «Быстрая добыча» над шаром) и через сколько они вернутся. Строка обновляется раз в секунду, пока подсказка открыта.
  const mmss = s => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  function mineTimer(p) {
    const el = document.getElementById('tip-mine'); if (!el || !p) return;
    const ship = World.active(), canDig = p.sector || (PLANET_TYPES[p.type] || {}).landable || (PLANET_TYPES[p.type] || {}).lowOrbit;
    if (!ship || !canDig || !Ship.hasMiner(ship)) { el.textContent = ''; return; }
    if (Colony.mineForeign(Colony.shipOwner(ship), sys.gstar.id, p.index)) { el.textContent = 'Добыча недоступна: планета занята'; return; }
    const Q = Ship.quickLeft(ship, Date.now(), sys.gstar.id, p.index);
    el.textContent = Q.left >= Q.of ? 'Быстрая добыча: доступно ' + Q.of + ' из ' + Q.of
      : Q.left > 0 ? 'Быстрая добыча: осталось ' + Q.left + ' из ' + Q.of + ' · полностью через ' + mmss(Q.sec)
      : 'Добыча здесь снова через ' + mmss(Q.sec) + ' (все ' + Q.of + ' съёмов в этом такте сделаны)';
  }
  setInterval(() => { if (!$('tip').hidden && hoverKey) mineTimer(hoverKey); }, 1000);
  function hoverPlanet(sx, sy) {
    const tip = $('tip');
    if (!tip.hidden && hoverAnchor && Math.hypot(sx - hoverAnchor.x, sy - hoverAnchor.y) <= HOVER_KEEP) return;
    hoverAnchor = null;
    const shown = hoverFind(sx, sy);
    if (shown) hoverAnchor = { x: sx, y: sy };
  }
  // НАВЕДЕНИЕ НА СУНДУК — ЕГО СОДЕРЖИМОЕ (слово пользователя 2026-12-26: «при наведении на сундук видно его содержание»)
  const lootName = k => { const r = (typeof RAW_ALL !== 'undefined' ? RAW_ALL : RESOURCES).find(x => x.key === k); if (r) return r.name; if (k === 'food') return 'Пища';
    return /\d$/.test(k) && Colony.compName ? Colony.compName(k.slice(0, -1), +k.slice(-1)) : k; };
  function hoverFind(sx, sy) {
    const tip = $('tip'), lt = lootAt(sx, sy);
    if (lt) {
      hoverKey = null;
      const min = Math.max(0, Math.ceil((1 - (Date.now() - lt.t) / (World.WRECK_MS || 3600000)) * 60));
      tip.innerHTML = '<b>Груз в космосе</b><div class="note">' + (lt.from ? 'от ' + lt.from + ' · ' : '') + 'исчезнет через ' + min + ' мин · двойной щелчок — подобрать</div>' +
        Object.keys(lt.goods).map(k => '<div>' + lootName(k) + ': <b>' + Math.round(lt.goods[k]).toLocaleString('ru-RU') + '</b></div>').join('');
      tip.hidden = false;
      tip.style.left = Math.min(sx + 16, cam.W - tip.offsetWidth - 8) + 'px';
      tip.style.top = Math.min(sy + 16, cam.H - tip.offsetHeight - 8) + 'px';
      return true;
    }
    const nb = nbAt(sx, sy);
    nbHover = nb ? nb.s.id : null;
    if (nb) {
      hoverKey = null;
      tip.innerHTML = '<b>' + nb.s.name + '</b><div class="note">' + nb.s.type.name + ' · ' + lyOf(nb.kpc) + ' · щелчок — перелёт</div>' + nbEstimate(nb).rows.join('');
      tip.hidden = false;
      tip.style.left = Math.min(sx + 16, cam.W - tip.offsetWidth - 8) + 'px';
      tip.style.top = Math.min(sy + 16, cam.H - tip.offsetHeight - 8) + 'px';
      return true;
    }
    const wr = wreckAt(sx, sy);
    if (wr) {
      hoverKey = null; const sh = wr.w.sh, D = shipDesign(sh), all = D ? D.decks.length : 0, alive = all - (sh.deckDead || []).length;
      const min = Math.max(0, Math.ceil(((World.WRECK_MS || 3600000) - (Date.now() - (sh.deadAt || Date.now()))) / 60000));
      tip.innerHTML = `<b>Остов: ${sh.design || 'корабль'} #${sh.id}</b><div class="note">${wr.w.who} · ${sh.deadWhy || 'погиб'}</div><div>Уцелело палуб: ${alive} из ${all} · исчезнет через ${min} мин</div><div class="note">Груз — сундуком рядом (подобрать лучом захвата); буксир и разбор на запчасти — скоро</div>`;
      tip.hidden = false;
      tip.style.left = Math.min(sx + 16, cam.W - tip.offsetWidth - 8) + 'px';
      tip.style.top = Math.min(sy + 16, cam.H - tip.offsetHeight - 8) + 'px';
      return true;
    }
    const n = npcShipAt(sx, sy);
    if (n) {
      hoverKey = null;
      // чем занят — Npc.doing, что дальше и через сколько — Npc.nextOf (слово пользователя 2026-12-25)
      const now = Date.now(), d = n.v.ship.design || 'корабль', what = Npc.doing ? Npc.doing(n.v, now) : '', next = Npc.nextOf ? Npc.nextOf(n.v, now) : '';
      const who = n.v.kind === 'own' ? 'Ваш корабль' : n.v.kind === 'trader' ? 'Торговец NPC · ' + n.v.owner : 'Корабль NPC · ' + n.v.owner;
      tip.innerHTML = `<b>${d}</b><div class="note">${who}</div><div><b>Сейчас:</b> ${what}</div>` + (next ? `<div><b>Дальше:</b> ${next}</div>` : '');
      tip.hidden = false;
      tip.style.left = Math.min(sx + 16, cam.W - tip.offsetWidth - 8) + 'px';
      tip.style.top = Math.min(sy + 16, cam.H - tip.offsetHeight - 8) + 'px';
      return true;
    }
    const p = planetAt(sx, sy);
    if (!p) { tip.hidden = true; hoverKey = null; return false; }
    if (hoverKey !== p) {
      hoverKey = p;
      tip.innerHTML = (p.sector
        ? `<b>${p.name}</b><div class="note">${FIELD_NAMES[p.origin]} · добыча без посадки, улов случайный</div>` + sectorRows(p)
        : `<b>${p.name}</b><div class="note">${p.kindName || PLANET_TYPES[p.type].name} · сырьё — сумма по гексам, столько же за такт со всех</div>` + totalsRows(p))
        + '<div class="note" id="tip-mine"></div>';
    }
    mineTimer(p);
    tip.hidden = false;
    tip.style.left = Math.min(sx + 16, cam.W - tip.offsetWidth - 8) + 'px';
    tip.style.top = Math.min(sy + 16, cam.H - tip.offsetHeight - 8) + 'px';
    return true;
  }

  // ЩЕЛЧОК ПО ОБЪЕКТУ — ВЫДЕЛИТЬ И ОТКРЫТЬ ЕГО ОКНО, прежнее выделение и окно снимаются (слово пользователя 2026-12-22: «при разовом выделении
  // объекта по первому клику должно появляться окно объекта, со старого выделение снимается»). Корабль от щелчка никуда не летит — только кнопкой окна.
  // Двойной нужен там, где он — действие: пустое место (лететь в точку) и сгусток антиматерии (подобрать). tapTarget — что под курсором:
  // { key — тот же объект при повторе, name, at() — где он в мире сейчас (для рамки выделения), open() — окно или действие }.
  // Двойной — второй щелчок по тому же объекту не позже DBL_MS и не дальше DBL_PX от первого.
  const DBL_MS = 450, DBL_PX = 16;
  let pick = null, lastTap = null;
  function tapTarget(sx, sy) {
    const lt = lootAt(sx, sy);
    if (lt) return { key: 'lt' + lt.id, name: 'Груз в космосе', at: () => lootHere().some(x => x.id === lt.id) ? lootPos(lt) : null,
      first: () => { ltSel = lt.id; }, open: () => { ship.ltPick = lt.id; const w = lootPos(lt); orderFlyTo({ x: w.x, y: w.y }); say('Лечу за грузом: подберу, когда он будет в радиусе захвата'); } };
    const nb = nbAt(sx, sy);
    if (nb) return { key: 'nb' + nb.s.id, name: nb.s.name, at: () => null, open: () => openNear(nb) };
    const am = amAt(sx, sy);
    if (am) return { key: 'am' + am.id, name: 'Антиматерия', at: () => am,
      first: () => { amSel = { tick: amTick(), id: am.id }; },              // выделение — карточка сгустка
      open: () => { ship.amPick = { tick: amTick(), id: am.id }; orderFlyTo({ x: am.x, y: am.y }); } };   // двойной — подобрать
    // Станция и корабль NPC стоят у планет и при мелком масштабе сливаются с ними: берут щелчок, только если к ним заметно ближе,
    // чем к центру планеты.
    if (ROOM) { const rs = roomShipAt(sx, sy); if (rs) return roomTarget(rs); }   // боевая комната: корабль боя — цель
    { let lv = null, ld = 14; for (const n of liveDrawn) { const d = Math.hypot(n.x - sx, n.y - sy); if (d < ld) { ld = d; lv = n.r.m; } }   // корабль другого игрока — цель
      if (lv) { const L = { me: lv.me, id: lv.id }, name = 'Игрок ' + (lv.name || '') + ' · ' + (lv.design || 'корабль'), at = () => { const r = liveNow(L.me, L.id); return r ? { x: r.x, y: r.y } : null; };
        return { key: 'pl' + L.me + '|' + L.id, name, live: L, at, vel: () => { const r = liveNow(L.me, L.id); return r ? { x: r.m.vx, y: r.m.vy } : { x: 0, y: 0 }; },
          open: () => { const w = at(); if (w) openPoint({ x: w.x, y: w.y }, name, 'корабль игрока'); } }; } }
    const nShip = npcShipAt(sx, sy), pHit = planetAt(sx, sy);
    const pD = pHit ? (s => Math.hypot(s.x - sx, s.y - sy))(toScreen(planetPos(pHit, simT).x, planetPos(pHit, simT).y)) : Infinity;
    // СТАНЦИЯ (своя, NPC, торговца) — цель-тело: автопилот ведёт к ней, как к планете, с поправкой на её движение по орбите.
    let stHit = null, stD = 18;
    for (const { b, col } of stationsHere()) { const p = planetPos(b, simT), s = toScreen(p.x, p.y), dd = Math.hypot(s.x - sx, s.y - sy); if (dd < stD) { stD = dd; stHit = { b, col }; } }
    if (stHit && stD + 3 < pD) {
      const T = (World.traderList ? World.traderList() : []).find(x => x.station === stHit.col), b = stHit.b;
      const PA = stHit.col && stHit.col.pirate, PC = PA && Npc.Free.baseCol(PA), arm = PA ? designPlaced(shipDesign(PA.ship)).reduce((o, m) => (o[m.key] = (o[m.key] || 0) + 1, o), {}) : {},
        ar = [['hangar', 'ангары'], ['gun_missile', 'ракеты'], ['gun_kinetic', 'кинетика'], ['gun_energy', 'лучи'], ['shield', 'щиты'], ['ecm', 'РЭБ']].filter(x => arm[x[0]]).map(x => x[1] + ' ' + arm[x[0]]).join(', ');
      const who = stHit.col && stHit.col.ruin ? 'мёртвая станция древней цивилизации · охраняет гарнизон килеоботов' : PA ? 'пиратская станция автоботов · вооружена: ' + ar + ' · производства внаём всем, ' + Math.round(Colony.jobShare(PC) * 100) + ' % за работу · буров на складе: ' + Math.floor((((PA.ship || {}).cargo) || {}).equip1 || 0) : T ? 'торговец #' + (T.id - Npc.TRADER_ID) : stHit.col && stHit.col.npc ? 'колония NPC' : 'станция';
      return { key: 'st' + b.index, name: b.name, at: () => planetPos(b, simT), open: () => openPoint({ planet: b }, b.name, who) };
    }
    // Севших на планету на карте нет; стоящий у станции — щелчок выбирает станцию.
    if (nShip && !(nShip.v.at && nShip.v.at.landed) && nShip.d + 3 < pD) {
      const v = nShip.v, id = v.ship.id, name = (v.ship.design || 'Корабль') + ' #' + id;
      return { key: 'sh' + id, name, at: () => { const k = npcTrack(id, simT); return k || null; },
        open: () => { const k = npcTrack(id, simT); if (k) openPoint({ x: k.x, y: k.y, follow: id }, name, v.owner || ''); } };
    }
    // АСТЕРОИД ПОЛЯ — ЦЕЛЬ (слово пользователя 2026-12-29: «астероиды в режиме боевом не выделяются, чтоб по ним огонь отдельно можно было вести»): камень под курсором
    // (ближайший на экране, не дальше его видимого радиуса + 6 px) — цель щелчка и отметки: огонь по нему, как по камню на пути (rockTarget → rockKill).
    if (Scene3D && Scene3D.rocksAround) { const w0 = toWorld(sx, sy, lineH()); let rb = null, rd = Infinity;
      for (const p of sys.planets) { if (p.type !== 'asteroid' || !p.sectors) continue;
        Scene3D.rocksAround(p, w0.x, w0.y, simT, 2, rk => { if (brokenKeys.has(rk.key)) return; const q = toScreen(rk.x, rk.y, rk.h); if (q.behind) return;
          const dd = Math.hypot(q.x - sx, q.y - sy), rr = Math.max(4, rk.size * kAt(rk.x, rk.y, rk.h)) + 6; if (dd < rr && dd < rd) { rd = dd; rb = Object.assign({ p }, rk); } }); }
      if (rb && (rd < pD || pHit && typeof isSectorIndex === 'function' && isSectorIndex(pHit.index))) return rockTarget(rb); }   // сектор поля — область, камень в нём важнее
    if (pHit) return { key: 'p' + pHit.index, name: pHit.name, at: () => planetPos(pHit, simT), vel: () => { const a = planetPos(pHit, simT), b = planetPos(pHit, simT + 0.1); return { x: (b.x - a.x) / 0.1, y: (b.y - a.y) / 0.1 }; }, r: () => planetScreenR(pHit),
      open: () => { selected = pHit; pt = null; renderPt(); renderCard(true); } };   // карточка: как лететь — кнопками в ней
    const w = toWorld(sx, sy, lineH());   // пустое место — на слое корабля
    // Точку внутри звезды выносим на границу запретной зоны.
    const wd = Math.hypot(w.x, w.y), ex = sys.star.excl * 1.6; // не зависать в сильной гравитации у звезды
    if (wd < ex) { w.x *= ex / (wd || 1); w.y *= ex / (wd || 1); if (!wd) w.x = ex; }
    // ЩЕЛЧОК У КРАЯ В СТОРОНУ СОСЕДНЕЙ ЗВЕЗДЫ — ЕЁ КАРТОЧКА, А НЕ ТОЧКА (жалоба пользователя 2026-12-30: «полетел к звезде, но прыжка не произошло»; «видимо, есть
    // разница между выбором точки на окраине системы и звезды на горизонте»): мимо метки «→ звезда» щелчок ставил точку на границе — корабль долетал и вставал.
    // У края (≥ 95 % радиуса) и направление не дальше NB_EDGE_DEG от звезды — карточка звезды (скачок, как по её метке).
    if (wd >= sys.radius * 0.95) { const a = Math.atan2(w.y, w.x); let o0 = null, best = NB_EDGE_DEG * Math.PI / 180;
      for (const o of nearStars()) { const d = Math.abs(Math.atan2(Math.sin(Math.atan2(o.dy, o.dx) - a), Math.cos(Math.atan2(o.dy, o.dx) - a))); if (d < best) { best = d; o0 = o; } }
      if (o0) return { key: 'nb' + o0.s.id, name: o0.s.name, at: () => ({ x: o0.dx * sys.radius, y: o0.dy * sys.radius }), open: () => openNear(o0) }; }
    // За границу системы не летаем — точку снаружи ставим на границу.
    if (wd > sys.radius) { w.x *= sys.radius / wd; w.y *= sys.radius / wd; }
    return { key: 'pt', name: 'Точка', at: () => w,
      open: () => flyPoint({ x: w.x, y: w.y }) };   // пустое место: двойной щелчок — сразу лететь (скорость — последняя из окна)
  }
  function handleTap(sx, sy) {
    const T = tapTarget(sx, sy), now = performance.now();
    if (ship.state === 'manual') return;   // боевой режим (R): левая — ручной огонь (manualFire), цели — правой кнопкой (prioToggle)
    const dbl = lastTap && lastTap.key === T.key && now - lastTap.t < DBL_MS && Math.hypot(sx - lastTap.x, sy - lastTap.y) < DBL_PX;
    const act = T.key === 'pt' || T.key.slice(0, 2) === 'am' || T.key.slice(0, 2) === 'lt';   // двойной щелчок — действие, а не окно
    if (!act && pick && pick.key === T.key && (selected || pt)) return;   // окно этого объекта уже открыто — выбранную в нём скорость не сбрасывать
    if (T.key.slice(0, 2) !== 'am') amSel = null;
    selected = null; pt = null; renderPt(); if (T.key.slice(0, 2) !== 'nb') closeNear();
    lastTap = act && !dbl ? { key: T.key, t: now, x: sx, y: sy } : null;
    pick = T;
    if (act && !dbl && T.first) T.first();
    renderCard(true);
    if (!act || dbl) T.open();
  }
  // Рамка выделения (одиночный щелчок): уголки вокруг объекта и имя — объект движется, рамка за ним.
  // отмеченные цели боевого режима — рамки с номером очереди (первая — выделенная цель pick); погибшие и пропавшие снимаются сами
  function drawPrio() {
    prioList = prioList.filter(T => { const w = T.at(); if (!w) return false; if (fight && T.key.slice(0, 2) === 'rm') { const x = BattleSim.ship(fight.B, +T.key.slice(2)); return !!x && BattleSim.alive(x); } return true; });
    if (pick && pick.key !== 'pt' && !prioList.includes(pick) && ship.state === 'manual') pick = prioList[0] || null;
    prioList.forEach((T, i) => { if (!i) return; const w = T.at(), s = toScreen(w.x, w.y, targetH(T)), R = Math.max(10, (T.r ? T.r() : 0) + 6);
      ctx.save(); ctx.strokeStyle = 'rgba(255,150,120,0.8)'; ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]); ctx.strokeRect(s.x - R, s.y - R, 2 * R, 2 * R);
      ctx.setLineDash([]); ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(255,200,190,0.95)'; ctx.fillText((i + 1) + '. ' + T.name, s.x, s.y - R - 5); ctx.restore(); });
  }
  function drawPick() {
    if (ship.state === 'manual') drawPrio();
    if (!pick) return;
    if (pick.key.slice(0, 2) === 'sh' && npcView.some(v => 'sh' + v.ship.id === pick.key && npcGrounded(v))) { pick = null; return; }   // цель села
    const w = pick.at(); if (!w) { pick = null; return; }
    const s = toScreen(w.x, w.y, targetH(pick)), R = Math.max(12, (pick.r ? pick.r() : 0) + 8), L = Math.max(5, R * 0.45);
    const war = ship.state === 'manual';   // боевой режим: рамка — прицел, красная
    ctx.save(); ctx.strokeStyle = war ? 'rgba(255,110,95,0.95)' : 'rgba(160,210,255,0.95)'; ctx.lineWidth = 1.6; ctx.beginPath();
    for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const cx = s.x + dx * R, cy = s.y + dy * R;
      ctx.moveTo(cx, cy - dy * L); ctx.lineTo(cx, cy); ctx.lineTo(cx - dx * L, cy);
    }
    ctx.stroke();
    ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = war ? 'rgba(255,200,190,0.95)' : 'rgba(200,225,255,0.95)';
    if (war || !/^(p\d|st)/.test(pick.key)) ctx.fillText((war && prioList.length ? '1. ' : '') + pick.name + (war ? ' · цель' : pick.key === 'pt' ? ' · двойной щелчок — лететь' : pick.key.slice(0, 2) === 'am' ? ' · двойной щелчок — подобрать' : ''), s.x, s.y - R - 6);
    ctx.restore();
  }

  // ОКНО ПОЛЁТА В ТОЧКУ И К КОРАБЛЮ (слово пользователя 2026-12-18: «когда щёлкаю по торговцу или точке в системе, не предлагается
  // скорость, как при выборе планеты… нужно просто окно подтверждения, как при выборе скорости полёта, только скорость одна —
  // максимально выкрученная, но игрок может сам решить лететь медленнее»). Полёт — тот же «Быстро» (flightStep), ползунок задаёт
  // потолок скорости ship.cruise долей наибольшей скорости этого перелёта (100 % — без потолка). Прикидка — тем же estimateFast.
  // Корабль без реактора видит и «Экономно» (дуга, planEco).
  let pt = null;
  function openPoint(target, title, sub) {
    pt = { target, title, sub, k: 100, est: null };   // окно — с наибольшей скорости; выбранная запоминается (ptKSet) для двойного щелчка
    pt.full = ship.accel > 0 ? estimateFast(target) : null;
    $('pt-k').value = 100;
    renderPt();
  }
  function renderPt() {
    const box = $('pt-card');
    if (!pt) { box.hidden = true; return; }
    box.hidden = false;
    $('pt-name').textContent = pt.title; $('pt-type').textContent = pt.sub; ptExtra();
    // СТЫКОВКА ИЗ ОКНА СТАНЦИИ (слово пользователя 2026-12-19: «нет кнопки посадки на станцию при её выделении — кораблю невозможно
    // сесть»): корабль на орбите станции — «Стыковка» (та же посадка, startLanding), пристыкован — «Отстыковка» (взлёт).
    const atSt = pt.target.planet && pt.target.planet.station && ship.planet && ship.planet.index === pt.target.planet.index;
    $('pt-dock').hidden = !(atSt && (ship.state === 'orbit' || ship.state === 'landed'));
    $('pt-dock').textContent = ship.state === 'landed' ? 'Отстыковка' : 'Стыковка';
    if (pt.target.planet && ship.planet && ship.planet.index === pt.target.planet.index && ship.state !== 'flying') {   // уже здесь — лететь некуда
      $('pt-v').textContent = '—'; $('pt-est').innerHTML = '<div>Корабль здесь' + (ship.state === 'landed' ? ' (пристыкован)' : ' (на орбите)') + '.</div>';
      $('pt-fly').disabled = true; $('pt-fly').hidden = !$('pt-dock').hidden; $('pt-eco').hidden = true; return;
    }
    $('pt-fly').hidden = false;
    const F = pt.full, k = pt.k / 100;
    const cap = F && k < 1 ? Math.max(1, F.peak * k) : null;
    const E = F ? (cap ? estimateFast(pt.target, cap) : F) : null;
    $('pt-v').textContent = F ? (k < 1 ? 'до ' : 'макс. ') + fmtDv(cap || F.peak) : '—';
    $('pt-est').innerHTML = !F ? '<div>У корабля нет двигателей — лететь нечем</div>'
      : `<div><b>В пути</b> ${fmtT(E.t)} · топливо ${fuelPct(E.fuel)}</div>` +
        (isFinite(ship.fuelMax) || k < 1 ? `<div class="note">${isFinite(ship.fuelMax) ? 'в баке ' + fuelPct(ship.fuel) + (k < 1 ? ' · ' : '') : ''}${k < 1 ? 'медленнее — дольше, но торможение мягче' : ''}</div>` : '');
    $('pt-fly').disabled = !F;
    $('pt-eco').hidden = !isFinite(ship.fuelMax);
    ptExtra();
  }
  // ДЕЙСТВИЯ С КОРАБЛЁМ И «ЛЕТЕТЬ И СЕСТЬ» У СТАНЦИИ (слова пользователя 2026-12-31: «для станции тоже нужна кнопка сразу лететь и сесть»; «при наведении на другие
  // корабли — 4 кнопки сеткой 2 на 2: следовать (двигаться за целью, идя на сближение), атаковать (двигаться для атаки и начать бой, как будет в радиусе орудий),
  // общение (окно обмена сообщениями — пока затычка), сканировать (характеристики корабля и содержимое трюма)»). Следовать — тот же полёт за кораблём (follow);
  // атаковать — он же плюс ship.attack: бой (fightStart) начинается, как только цель ближе дальности орудий (attackStep); сканировать — окно корабля (DesignView)
  // со сборкой и трюмом цели. Корабль другого игрока — следовать к его месту, общение, сканировать сборку (трюм — у его хозяина).
  function ptExtra() {
    if (!pt) return;
    const T = pt.target, st = T.planet && T.planet.station, here = st && ship.planet && ship.planet.index === T.planet.index;
    $('pt-land').hidden = !st || here || !!(ship.after && ship.after.land === T.planet.index);
    const isShip = T.follow != null || pt.sub === 'корабль игрока';
    $('pt-ship').hidden = !isShip; { const B = T.planet && baseHere(T.planet.index), bt = $('pt-base'); if (bt) { bt.hidden = !B; bt.disabled = !shipGuns().length; } }
    if (isShip) { const atk = $('pt-ship').querySelector('[data-sa="attack"]'); atk.disabled = T.follow == null || !shipGuns().length; atk.textContent = ship.attack && ship.attack.id === T.follow ? 'Атака…' : 'Атаковать';
      const kb = $('pt-ship').querySelector('[data-sa="kill"]'), m = T.follow != null && WANT.get(T.follow); if (kb) { kb.hidden = !m; if (m) kb.textContent = 'Задание: ' + m.price.toLocaleString('ru'); } }
  }
  // ПИРАТСКАЯ СТАНЦИЯ — ЦЕЛЬ: атака станции — подлёт и бой с ней и вольными у неё
  const baseHere = i => npcView.find(v => v.base && v.ship.star === sys.gstar.id && v.ship.planet === i) || null;
  if ($('pt-base')) $('pt-base').onclick = () => { const T = pt && pt.target, v = T && T.planet && baseHere(T.planet.index); if (!v) return; pt = null; renderPt(); orderFlyTo({ planet: T.planet }, 'fast'); ship.attack = { id: v.ship.id, name: 'Пиратская станция' }; say('Атака пиратской станции: бой начнётся в дальности орудий'); };
  $('pt-land').onclick = () => { if (!pt || !pt.target.planet) return; const p = pt.target.planet; pt = null; renderPt(); orderFlyTo({ planet: p }, 'fast'); ship.after = { land: p.index }; };
  $('pt-ship').addEventListener('click', e => {
    const b = e.target.closest('[data-sa]'); if (!b || !pt) return; const T = pt.target, a = b.dataset.sa, name = pt.title;
    if (a === 'follow') { const t = Object.assign({}, T); pt = null; renderPt(); flyCapped(t, null, 100); ship.attack = null; return; }
    if (a === 'attack') { if (T.follow == null) return; const t = Object.assign({}, T); pt = null; renderPt(); flyCapped(t, null, 100); ship.attack = { id: t.follow, name }; say('Атака: сближаемся с «' + name + '» — бой начнётся в дальности орудий'); return; }
    if (a === 'talk') { const v = T.follow != null ? npcView.find(x => x.ship.id === T.follow) : null, L = pick && pick.live;
      if (typeof LawUI !== 'undefined' && (v || L)) LawUI.talk(v ? { owner: hostKey(v), id: v.ship.id, name, kind: v.kind, star: sys.gstar.id } : { owner: L.me, id: L.id, name, kind: 'player', star: sys.gstar.id }); return; }
    if (a === 'scan') { scanShip(T, name); return; }
    if (a === 'kill') { const m = WANT.get(T.follow), r = m && Law.take(m.id, World.active().id); say(r ? r.err || r.ok : 'Задание закрыто'); lmAt = 0; ptExtra(); return; }
  });
  function scanShip(T, name) {
    if (typeof DesignView === 'undefined') return;
    const v = T.follow != null ? npcView.find(x => x.ship.id === T.follow) : null;
    const live = v ? null : (window.Online && Online.liveShips ? Online.liveShips(sys.gstar.id, simT).find(r => Math.hypot(r.x - T.x, r.y - T.y) < 1) : null);
    const D = v ? shipDesign(v.ship) : live ? (live.D || findDesign(live.m.design)) : null; if (!D) { say('Скан: корабль не отвечает'); return; }
    // РЭБ ЦЕЛИ ПРОТИВ РАДАРОВ (слово пользователя 2026-12-31: «сканирование не сработает, если уровень суммарный радаров меньше совокупного уровня РЭБ»): Σ уровней
    // радаров вашего корабля против Σ уровней модулей РЭБ цели; меньше — скан не проходит
    const sum = (d, k) => designPlaced(d).filter(m => m.key === k).reduce((x, m) => x + m.tier, 0), myR = sum(shipDesign(World.active()), 'radar'), theirE = sum(D, 'ecm');
    if (myR < theirE) { say('Скан не прошёл: РЭБ цели (уровней ' + theirE + ') сильнее ваших радаров (уровней ' + myR + ')'); return; }
    DesignView.show(D, 'Скан · ' + name);
    const C = v ? v.ship.cargo || {} : null, keys = C ? Object.keys(C).filter(k => C[k] >= 1) : [];
    const nm = k => (RAW_ALL.find(r => r.key === k) || {}).name || (k === 'food' ? 'Пища' : Colony.compName(k.slice(0, -1), +k.slice(-1)) || k);
    const box = document.querySelector('#dview .dv-foot'); if (box) box.innerHTML = '<div class="dv-check"><b>Трюм</b>: ' + (!C ? 'скрыт (корабль игрока)' : keys.length ? keys.sort((a, b) => C[b] - C[a]).map(k => nm(k) + ' ' + Math.round(C[k]).toLocaleString('ru')).join(', ') : 'пуст') +
      (v ? ' · экипаж ' + Ship.crew(v.ship) + (v.ship.pax ? ' + ' + v.ship.pax + ' пасс.' : '') + ' · хозяин ' + (v.owner || '') : '') + '</div>';
  }
  // атака: цель в дальности орудий — бой (тот же fightStart, что и первый выстрел)
  function attackStep() {
    const A = ship.attack; if (!A || fight && (fight.me || fight.room)) { if (A) ship.attack = null; return; }   // бой чужих кораблей (зритель) атаке не мешает — вступаем в него
    const k = npcTrack(A.id, simT); if (!k) { ship.attack = null; say('Атака отменена: цель ушла'); return; }
    const R = Math.max(0, ...shipGuns().map(g => g.range || 0)); if (!(R > 0)) { ship.attack = null; return; }
    if (Math.hypot(k.x - ship.x, k.y - ship.y) <= R) { ship.attack = null; if (fightStart(A.id)) say('Бой с «' + A.name + '»'); }
  }
  $('pt-k').addEventListener('input', () => { if (pt) { pt.k = +$('pt-k').value; renderPt(); } });
  $('pt-close').onclick = () => { pt = null; pick = null; renderPt(); };
  // Последняя выбранная скорость окна (%, localStorage) — ею же летит двойной щелчок по пустому месту (слово пользователя 2026-12-19:
  // «двойной щелчок по пустому космосу — лететь в выбранную точку без расчёта скорости, с последней выбранной»).
  const ptKGet = () => { try { const v = +localStorage.getItem('ouro.v3.ptk'); return v >= 5 && v <= 100 ? v : 100; } catch (_) { return 100; } };
  const ptKSet = v => { try { localStorage.setItem('ouro.v3.ptk', String(v)); } catch (_) { /* приватный режим */ } };
  const SLOW_K = 50;   // %: выше — старт с орбиты сразу, до неё включительно — ждём выхода на курс (слово пользователя: «более половины скорости»)
  function flyCapped(target, cap, k) {
    orderFlyTo(target, 'fast', { slow: k <= SLOW_K });
    if (cap && ship.state === 'flying') ship.cruise = cap;   // orderFlyTo сбрасывает cruise — потолок ставим после
    else if (cap && ship.pending) ship.pending.cruise = cap;
    else if (cap && ship.depart) ship.depart.cruise = cap;   // ждёт выхода на курс
  }
  function flyPoint(target) {                          // без окна, с последней скоростью
    if (!(ship.accel > 0)) { say('У корабля нет двигателей — лететь нечем'); return; }
    const k = ptKGet();
    flyCapped(target, k < 100 ? Math.max(1, estimateFast(target).peak * k / 100) : null, k);
    if (k < 100) say('Полёт в точку: скорость ' + k + ' % от наибольшей');
  }
  $('pt-fly').onclick = () => {
    if (!pt || !pt.full) return;
    const k = pt.k, cap = k < 100 ? Math.max(1, pt.full.peak * k / 100) : null, target = pt.target;
    ptKSet(pt.k);
    pt = null; renderPt();
    flyCapped(target, cap, k);
  };
  // Кнопка стыковки следует за состоянием корабля (посадка и взлёт идут анимацией) — раз в 0,2 с, без пересчёта полёта.
  function ptDockSync() {
    if (!pt || !pt.target.planet || !pt.target.planet.station) return;
    const here = ship.planet && ship.planet.index === pt.target.planet.index, on = here && (ship.state === 'orbit' || ship.state === 'landed');
    $('pt-dock').hidden = !on; $('pt-dock').textContent = ship.state === 'landed' ? 'Отстыковка' : 'Стыковка';
    if (here && ship.state !== 'flying') {
      $('pt-fly').hidden = on; $('pt-est').innerHTML = '<div>Корабль здесь' + (ship.state === 'landed' ? ' (пристыкован)' : ship.state === 'orbit' ? ' (на орбите)' : '') + '.</div>';
    }
  }
  $('pt-dock').onclick = () => { if (ship.state === 'landed') startTakeoff(); else startLanding(); renderPt(); };   // стыковка / отстыковка у станции
  $('pt-eco').onclick = () => { if (!pt) return; const target = pt.target; pt = null; renderPt(); orderFlyTo(target, 'eco'); };

  // ---------- Интерфейс ----------
  function setFollow(on) {
    cam.follow = on;
    $('b-follow').classList.toggle('on', on);
  }
  // «Корабль» — всегда вид по умолчанию: 3D, камера сзади корабля, исходные наклон и расстояние (без WebGL — слежение на карте).
  $('b-follow').onclick = () => {
    if (!S3) { setFollow(!cam.follow); return; }
    if (!v3) { setView3(true); view3.base = course3() ?? ship.heading; view3.was = true; view3.dx = view3.dy = 0; cam.zoom = zoom3(); }
    setFollow(true); homeView3();
  };
  // «Газ»: удержание пальцем/мышью и клавиша W (по коду клавиши — работает и в русской раскладке).
  // «Газ» (W) и «Тормоз» (S): удержание пальцем/мышью или клавишей (по коду — и в русской раскладке).
  for (const [id, mode] of [['b-gas', 1], ['b-brake', -1]]) {
    $(id).addEventListener('pointerdown', e => { e.preventDefault(); $(id).setPointerCapture(e.pointerId); setThrottle(mode); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) $(id).addEventListener(ev, () => { if (throttle === mode) setThrottle(0); });
  }
  // КЛАВИШИ — по привязке игрока (js/keys.js, «Настройки» в меню). В полёте A/D вращают камеру, Q/E меняют её наклон; в бою те же клавиши — корабль.
  const camKeys = {}, THR = { gas: 1, brake: -1 };
  let thrKey = null;                                 // клавиша, которой держат «Газ»/«Тормоз»
  const keysUp = () => { thrKey = null; dodgeKey = null; fireKey = null; setThrottle(0); for (const k in manKeys) manKeys[k] = false; for (const k in camKeys) delete camKeys[k]; };
  const typing = t => t && t.matches && t.matches('input:not([type=range]), textarea, select');
  addEventListener('keydown', e => {
    if (typing(e.target) || e.metaKey || e.altKey) return;
    const war = ship.state === 'manual', a = Keys.actionOf(e.code, war ? 'war' : 'fly'); if (!a) return;
    if (/^(Arrow|Space|Page|Home|End|Slash|Quote|Tab)/.test(e.code)) e.preventDefault();   // не прокручивать страницу, не нажимать кнопку в фокусе, Tab — не переход фокуса
    if (a === 'inside') { if (!e.repeat) goInside(); return; }
    if (a === 'mode') { if (!e.repeat) { for (const k in camKeys) delete camKeys[k]; manualToggle(); } return; }
    if (a === 'dodge') { dodgeKey = e.code; return; }
    if (a === 'rockFire') { fireKey = e.code; return; }   // сбить астероид на курсе (держать) — threatStep
    if (a === 'fire') { if (!e.repeat) camBack(); return; }   // Shift — камера снова за нос корабля
    if (a === 'flyLand') { if (!e.repeat) flyLandSel(); return; }   // Пробел — лететь и сесть на выделенное   // Пробел — камера снова за нос корабля (огнём больше не служит: в бою стреляет левая кнопка)
    if (war) { manKeys[a] = e.code; return; }
    if (THR[a]) { if (!e.repeat) { thrKey = e.code; setThrottle(THR[a]); } return; }
    camKeys[a] = e.code;
  });
  addEventListener('keyup', e => {
    if (e.key === 'Meta') { keysUp(); return; }      // пока зажат Cmd, macOS не сообщает об отпущенных клавишах
    for (const M of [manKeys, camKeys]) for (const k in M) if (M[k] === e.code) { delete M[k]; if (M === camKeys) saveView3(); }
    if (thrKey === e.code) { thrKey = null; setThrottle(0); }
    if (dodgeKey === e.code) dodgeKey = null;
    if (fireKey === e.code) fireKey = null;
    if (fireKey === e.code) fireKey = null;
  });
  addEventListener('blur', keysUp);
  { const K = Keys.of; $('b-gas').textContent = `Газ (${K('gas')})`; $('b-brake').textContent = `Тормоз (${K('brake')})`;
    $('b-gas').title = `Газ: пока зажато — двигатель тянет по носу корабля (клавиша ${K('gas')})`;
    $('b-brake').title = `Тормоз: пока зажато — двигатель тянет против скорости, до остановки (клавиша ${K('brake')})`;
    $('g-mode').title = `Режим: полёт или бой (клавиша ${K('mode')}). Бой — ручное управление ${K('turnL')}/${K('turnR')}, ${K('gas')}/${K('brake')}, ${K('left')}/${K('right')}, щелчок по объекту — огонь`;
    $('hint-keys').textContent = `${K('camL')}/${K('camR')} — вращать камеру, ${K('camUp')}/${K('camDown')} — выше и ниже · ${K('mode')} — ручное управление · ${K('gas')}/${K('brake')} — газ и тормоз`; }
  // ВНУТРЬ КОРАБЛЯ (слово пользователя 2026-12-30: «в открытом космосе нужна кнопка перехода внутрь корабля, чтоб посмотреть трюм и палубы, и сделать
  // её по кнопке Tab»): меню корабля (ship.html). В открытом космосе место, скорость и курс сохраняются у корабля (a.space) — loadSystem вернёт его
  // туда же; на орбите и посадке место и так хранит World.ship. Не во время скачка, посадки и взлёта и не после попадания (COMBAT_LOCK_T).
  function goInside() {
    const st = ship.state, a = World.active(); if (!a) return;
    // ПОПАП (слова пользователя: «автопилот продолжает приказ, бой тоже продолжается; если так проще, можно сделать попапом»): меню корабля окном поверх
    // карты — карта живёт дальше (автопилот, бой, скачок), мир у окна общий (world.js WORLD_SHARED). Сетевая игра — прежний переход ниже
    // (второе соединение с сервером из окна не открываем).
    if (!(typeof OURO_NET !== 'undefined' && OURO_NET)) {
      if (!$('inside').hidden) { closeInside(); return; }
      keysUp(); $('inside-f').src = 'ship.html?ship=' + a.id + '&embed=1'; $('inside').hidden = false; $('inside-f').focus(); return;
    }
    if (['warpout', 'jumping', 'landing', 'takeoff'].includes(st) || ship.tp) { say('Сейчас нельзя: корабль ' + ({ warpout: 'уходит в скачок', jumping: 'в скачке', landing: 'садится', takeoff: 'взлетает' }[st] || 'готовится к телепорту')); return; }
    if (combatLocked('переход внутрь корабля')) return;
    if (!['orbit', 'landed'].includes(st)) a.space = { star: sys.gstar.id, x: ship.x, y: ship.y, vx: ship.vx || 0, vy: ship.vy || 0, heading: ship.heading || 0 };
    else delete a.space;
    World.save();
    location.href = 'ship.html?ship=' + a.id;
  }
  // закрыть попап: трюм и палубы могли смениться — разгон, бак и карточку пересчитать по кораблю мира
  function closeInside() {
    $('inside').hidden = true; $('inside-f').src = 'about:blank';
    Object.assign(ship, shipFromDesign()); renderCard(true); try { $('h-ship').textContent = shipStatus(); } catch (_) { /* нет шапки */ }
  }
  window.OURO_INSIDE_CLOSE = closeInside;
  $('inside').addEventListener('click', e => { if (e.target.id === 'inside') closeInside(); });   // щелчок по затемнению вокруг окна
  $('b-inside').onclick = goInside;
  if ($('b-dip')) $('b-dip').onclick = () => { if (typeof DipUI !== 'undefined') DipUI.show(); };   // дипломатия — попап (js/diplomacy-ui.js)
  $('b-inside').textContent = 'Внутрь (' + Keys.of('inside') + ')'; $('b-inside').title = 'Внутрь корабля: трюм и палубы (клавиша ' + Keys.of('inside') + ')';
  $('g-mode').onclick = () => manualToggle();
  $('b-menu').onclick = () => $('tools').classList.toggle('open');
  // Орудие вверху: левый щелчок — вкл/выкл, правый (и долгое нажатие на телефоне — contextmenu) — меню орудия.
  const gunToggle = (map, id) => { const P = gunPrefs(); if (P[map][id]) delete P[map][id]; else P[map][id] = true; gunPrefsSave(); };
  $('g-guns').addEventListener('click', e => {
    const mb = e.target.closest('button[data-gmode]');
    if (mb) { const P = gunPrefs(); P.mode[mb.dataset.g] = mb.dataset.gmode; delete P.off[mb.dataset.g]; gunPrefsSave(); renderGuns(); renderGunMenu(); return; }
    const b = e.target.closest('button[data-gun]'); if (!b) return;
    gunMenu = gunMenu === b.dataset.gun ? null : b.dataset.gun; renderGunMenu();   // название орудия — меню (режим — кнопками рядом)
  });
  $('g-guns').addEventListener('contextmenu', e => {
    const b = e.target.closest('button[data-gun]'); if (!b) return;
    e.preventDefault(); gunMenu = gunMenu === b.dataset.gun ? null : b.dataset.gun; renderGunMenu();
  });
  $('gun-menu').addEventListener('click', e => {
    const b = e.target.closest('button[data-gm]'); if (!b || !gunMenu) return;
    if (b.dataset.gm === 'close') gunMenu = null;
    else if (GUN_MODES.includes(b.dataset.gm)) { const P = gunPrefs(); P.mode[gunMenu] = b.dataset.gm; delete P.off[gunMenu]; gunPrefsSave(); }
    renderGuns(); renderGunMenu();
  });
  $('gun-menu').addEventListener('change', e => {
    if (e.target.dataset.gm !== 'prio' || !gunMenu) return;
    gunPrefs().prio[gunMenu] = e.target.value; gunPrefsSave(); renderGunMenu();
  });   // индикатор режима — тот же переключатель, что R (на телефоне клавиши нет)
  $('b-grid').onclick = () => { showGrid = !showGrid; $('b-grid').classList.toggle('on', showGrid); $('h-scale').hidden = !showGrid; };
  $('b-fit').onclick = () => { setView3(false); setFollow(false); fitCamera(); };
  $('b-galaxy').onclick = () => { location.href = World.galaxyUrl(); };
  $('minigal').onclick = () => { location.href = World.galaxyUrl(); };
  $('c-close').onclick = () => { selected = null; pick = null; renderCard(true); };
  $('b-fly').onclick = () => selected && orderFlyTo({ planet: selected }, 'fast');
  $('b-eco').onclick = () => selected && orderFlyTo({ planet: selected }, 'eco');
  // БЫСТРАЯ ДОБЫЧА ИДЁТ QMINE_T СЕКУНД С АНИМАЦИЕЙ (слово пользователя 2026-12-28: «при быстрой добыче секунд 10 сделай анимированную добычу в полях астероидов»):
  // нажатие начинает процесс (лучи бура, искры, на кнопке — остаток), улов снимается в конце (Ship.harvest); ушёл из сектора — добыча отменена, бур цел.
  const QMINE_T = 10; let qmine = null;
  function qmineStep() {
    if (!qmine) return;
    const p = ship.planet;
    if (ship.state !== 'landed' || p !== qmine.p) { qmine = null; say('Быстрая добыча прервана — корабль ушёл из сектора'); renderCard(true); return; }
    const left = QMINE_T - (simT - qmine.t0), b = $('b-qmine');
    if (left > 0) { if (b && !b.hidden) b.textContent = 'Добыча… ' + Math.ceil(left) + ' с'; return; }
    qmine = null; qmineDone();
  }
  $('b-qmine').onclick = () => {
    if (qmine) return;
    const p = ship.planet, me = World.active(); if (!p || !p.sector || !me) return;
    const Q = Ship.quickLeft(me, Date.now(), sys.gstar.id, p.index);
    if (!(Q.left > 0)) { say('Все шахтёры корабля в этом такте уже работали — через ' + Q.sec + ' с'); return; }
    qmine = { t0: simT, p }; say('Быстрая добыча: бур работает ' + QMINE_T + ' с');
  };
  function qmineDone() {
    const p = ship.planet, me = World.active(), tbl = partsTable(); if (!p || !p.sector || !me || !tbl) return;
    const surf = generateSurface(p, sys.gstar), hex = surf && surf.hexes && surf.hexes[0]; if (!hex) return;
    const r = Ship.harvest(tbl, me, hex, sys.gstar.id, p.index, Date.now());
    if (r.err) { say(r.err); renderCard(true); return; }
    const got = RESOURCES.filter(x => r.got[x.key] > 0).map(x => x.name + ' ' + Math.round(r.got[x.key])).join(', ');
    say(r.empty ? 'Быстрая добыча: пустой улов — бур и энергия потрачены' : 'Быстрая добыча: ' + got + (r.full ? ' · трюм полон' : ''));
    mineBurst(r.empty ? 'пусто' : '+' + Math.round(r.total));
    World.save(); renderCard(true);
  }
  $('b-mine').onclick = () => { if (!selected) return; const p = selected; orderFlyTo({ planet: p }, 'fast'); ship.after = { land: p.index }; renderCard(true); };
  // Режим для щелчка по карте (к планете или в точку); в карточке — обе кнопки.
  function renderMode() { $('b-mode').textContent = flightMode === 'eco' ? 'Режим: экономно' : 'Режим: быстро'; }
  $('b-mode').onclick = () => { flightMode = flightMode === 'eco' ? 'fast' : 'eco'; try { localStorage.setItem('ouro.v3.mode', flightMode); } catch (_) { /* приватный режим */ } renderMode(); };
  renderMode();
  $('b-land').onclick = startLanding;
  $('b-takeoff').onclick = startTakeoff;
  $('b-surface').onclick = () => { location.href = World.planetUrl(sys.gstar.id, ship.planet.index); };
  $('b-scan').onclick = () => { showScan = !showScan; renderCard(true); };
  let showScan = false;

  function renderHud() {
    const st = sys.star;
    $('h-star').textContent = st.name;
    $('h-class').textContent = `${st.type.name} · светимость ${st.lum.toFixed(2)}`;
    $('h-gal').textContent = `${sys.galR.toFixed(1)} кпк от центра · ${sys.zone.name}`;
    $('h-bh').hidden = !sys.gstar.bh;
    if (sys.gstar.bh) $('h-bh').textContent = `Донор чёрной дыры ${World.galaxy().stars[sys.gstar.bh.id].name} · индекс ${String(sys.gstar.bh.index).replace('.', ',')} · жизни нет`;
    $('h-planets').textContent = `Планет: ${sys.planets.length}`;
    $('h-seed').textContent = 'сектор ' + sys.gstar.sectorKey;
    $('h-dot').style.background = st.color;
    drawMiniGalaxy();
  }

  function drawMiniGalaxy() {
    const g = $('minigal'), gc = g.getContext('2d'), S = 56;
    g.width = S * cam.DPR; g.height = S * cam.DPR; gc.setTransform(cam.DPR, 0, 0, cam.DPR, 0, 0);
    gc.clearRect(0, 0, S, S);
    // Настоящие звёзды текущей галактики, текущая — красным кружком.
    const k = (S / 2 - 2) / GALAXY_RADIUS_KPC;
    for (const st of World.galaxy().stars) {
      gc.fillStyle = st.r < 3 ? 'rgba(255,210,160,0.8)' : 'rgba(160,185,255,0.55)';
      gc.fillRect(S / 2 + st.x * k, S / 2 + st.y * k, 1, 1);
    }
    const rr = sys.galR / GALAXY_RADIUS_KPC * (S / 2 - 3);
    const x = S / 2 + Math.cos(sys.galAngle) * rr, y = S / 2 + Math.sin(sys.galAngle) * rr;
    gc.strokeStyle = '#ff5a5a'; gc.lineWidth = 1.5;
    gc.beginPath(); gc.arc(x, y, 3.5, 0, Math.PI * 2); gc.stroke();
  }

  function shipStatus() {
    const s = ship, pn = s.planet ? s.planet.name : '';
    if (noticeT > 0) return notice;
    const e = s.eco, en = e && e.target.planet ? e.target.planet.name : 'точке';
    const fly = e && e.flyby ? ` через ${e.flyby.name}` : '';
    if (e && e.phase === 'wait') return `Ждём окна: старт к ${en} через ${Math.max(0, Math.ceil(e.legs[0].ta - simT))} с`;
    switch (s.state) {
      case 'flying': return s.jumpIn ? (s.planet ? `После скачка — торможение к ${pn}` : 'После скачка — торможение к звезде · выберите планету') : s.planet ? `Курс на ${pn}` : 'Полёт к точке';
      case 'warpout': return `Разгон к звезде ${s.warp.name}${s.warp.p < 1 ? ' (экономно)' : ''}: ${Math.round(Math.hypot(s.vx, s.vy) / SHIP_LIGHT * 100)}% скорости света`;
      case 'jumping': return 'Скачок…';
      case 'coast': return `По дуге к ${en}${fly} · прибытие через ${Math.max(0, Math.ceil(e.legs[e.legs.length - 1].tb - simT))} с`;
      case 'adrift': return s.fuel > 0 ? (throttle > 0 ? 'Ручной полёт · газ' : throttle < 0 ? 'Ручной полёт · тормоз' : 'Ручной полёт · по инерции')
        : s.halted ? 'Нет энергии — корабль встал' : 'Нет энергии — корабль гасит скорость';
      case 'manual': return manText();
      case 'mstop': return 'Гасим скорость…';
      case 'orbit': return s.depart ? `Ждём выхода на курс: ${Math.ceil(s.departLeft || 0)} с · на орбите ${pn}` : `На орбите ${pn}`;
      case 'landing': return `Посадка на ${pn}…`;
      case 'landed': return s.planet && s.planet.sector ? `Добыча: ${pn}` : `На поверхности ${pn}`;
      case 'takeoff': return `Взлёт с ${pn}…`;
      default: return 'Дрейф';
    }
  }
  const fmtT = t => !isFinite(t) ? '—' : t < 120 ? `${Math.round(t)} с` : `${(t / 60).toFixed(1).replace('.', ',')} мин`;
  const fuelPct = dv => {
    if (!isFinite(ship.fuelMax)) return isFinite(dv) ? 'не тратится (реактор)' : '∞';
    if (!(ship.fuelMax > 0)) return isFinite(dv) && dv > 0 ? '∞' : '0%';   // бака нет (разрушен корабль) — не делить 0 на 0
    const p = dv / ship.fuelMax * 100;
    return (p < 0.01 ? '<0,01' : p < 1 ? p.toFixed(2) : p < 10 ? p.toFixed(1) : Math.round(p)).toString().replace('.', ',') + '%';
  };
  // Прикидка обоих режимов к планете — для карточки (раз при выборе; ~десятки мс).
  function estimates(p) {
    const f = estimateFast({ planet: p });
    const e = planEco(orbitWorld(), ecoStart(), { planet: p }, simT, { dvCap: f.fuel * ecoShare() });
    return { fast: f, eco: e };
  }

  // Всегда видимая панель вверху: скорость (относительно звезды) и топливо (пользователь).
  function renderGauges() {
    const v = Math.hypot(ship.vx, ship.vy), kms = v * KMS_PER_UNIT, pc = v / SHIP_LIGHT * 100;
    // ИНДИКАТОР РЕЖИМА (слово пользователя 2026-12-19: «нужен индикатор вверху боевого режима и режима полёта»); щелчок — как R
    const combat = ship.state === 'manual', mode = combat ? 'combat' : ship.state === 'mstop' ? 'stop' : 'fly';
    if ($('g-mode').dataset.m !== mode) {
      $('g-mode').dataset.m = mode;
      $('g-mode').textContent = combat ? '⚔ БОЙ' : mode === 'stop' ? '⚔ → ✈ гасим скорость' : '✈ ПОЛЁТ';
      $('g-mode').className = combat ? 'combat' : '';
    }
    { let w = document.getElementById('g-warn');
      if (!w) { w = document.createElement('div'); w.id = 'g-warn'; $('g-speed').after(w); }
      // ТАЙМЕР ЗАПРЕТА (слово пользователя 2026-12-26: «где-то нужно расположить таймер, который показывает, сколько времени кораблю нельзя садиться
      // куда-либо и покидать систему после получения урона или выстрела»): своя строка под скоростью, пока идёт запрет.
      let L = document.getElementById('g-lock'); if (!L) { L = document.createElement('div'); L.id = 'g-lock'; w.after(L); }
      const left = Combat.lockLeft(ship, simT); L.hidden = !(left > 0);
      if (left > 0) L.textContent = '🔒 Посадка и выход из системы — через ' + (left < 1 ? left.toFixed(1).replace('.', ',') : Math.ceil(left)) + ' с';
      w.hidden = !threat && !ship.edgeAP;
      if (ship.edgeAP) w.innerHTML = '⟲ Автопилот — край системы: разворот' + (left > 0 ? ' (выход закрыт ещё ' + Math.ceil(left) + ' с)' : '');
      else if (threat) w.innerHTML = '⚠ Астероид на курсе через ' + threatT.toFixed(1).replace('.', ',') + ' с · <b>' + Keys.of('dodge') + '</b> — манёвр · держите <b>' + Keys.of('rockFire') + '</b> — сбить'; }
    $('g-speed').innerHTML = `<span>Скорость</span><b>${Math.round(kms).toLocaleString('ru-RU')} км/с</b>` +
      `<i>${pc >= 0.1 ? pc.toFixed(pc < 10 ? 1 : 0).replace('.', ',') + '% c' : '&lt;0,1% c'}</i>`;
    $('g-fuel').innerHTML = `<span>Топливо</span><b>${isFinite(ship.fuelMax) ? fuelPct(ship.fuel) : 'реактор'}</b>`;
    // Радиация космоса в точке корабля — излучение звезды без экрана (starRadiationAt, surface.js),
    // та же формула, что у планет до атмосферы. Звезда — в начале координат.
    const rad = Math.round(starRadiationAt(sys.gstar, sys.star, Math.hypot(ship.x, ship.y), sys.planets));
    $('g-rad').innerHTML = `<span>Радиация</span><b>${rad}</b>`;
  }

  let lastCardKey = '';
  // Температура планеты словом и цветом — те же классы, что в карточке заселения (Habitat).
  function tempText(p) {
    if (typeof Habitat === 'undefined' || !Habitat.tempTone) return p.tempK + ' K';
    const k = raceNormK((RACES[RACE_DEFAULT] || {}).norm.tempK, p.tempK);
    const t = Habitat.tempTone(p.tempK, k);
    return `<b style="color:${Habitat.COLORS[t]}">${p.tempK} K · ${Habitat.tempName[t]}</b>`;
  }
  // Карточка сектора поля: тип поля, шансы улова, теснота, последний улов корабля здесь.
  function sectorFacts(p) {
    const me = World.active(), L = me && me.fieldLast && me.fieldLast.planet === p.index && me.fieldLast.star === sys.gstar.id ? me.fieldLast : null;
    const got = L ? RESOURCES.filter(r => L.got[r.key]).map(r => r.name + ' ' + Math.round(L.got[r.key])).join(', ') || 'пусто' : null;
    return `<div class="wide">${sectorRows(p)}</div>` +
      (ship.planet === p && ship.state === 'landed' ? (me && me.mine
        ? `<div class="wide"><span>На добыче</span>улов раз в 10 минут, пока есть буры, пища и место в трюме</div>`
        : `<div class="wide"><span>Добыча стоит</span>нужны пища, буры и место в трюме — пополните и встаньте заново</div>`) : '') +
      (got ? `<div class="wide"><span>Последний улов</span>${got} · кораблей ${L.ships}, ×${L.k.toFixed(2).replace('.', ',')}</div>` : '');
  }
  // Взлёт в карточке: время и доля бака на полной тяге (разгон — текущего корабля с грузом).
  function takeoffText(p) {
    const T = takeoffOf(p);
    if (T.free) return `бесплатно · ${T.free}`;
    const pct = isFinite(ship.fuelMax) && ship.fuelMax > 0 ? T.thrust * ship.accel / ship.fuelMax * 100 : 0;
    return `${T.t.toFixed(1).replace('.', ',')} с · ${pct < 1 ? '<1' : Math.round(pct)} % бака`;
  }
  function renderCard(force) {
    const key = [selected && selected.index, ship.state, ship.planet && ship.planet.index, showScan].join('|');
    if (!force && key === lastCardKey) return;
    lastCardKey = key;

    const card = $('card');
    if (!selected) { card.hidden = true; showScan = false; return; }
    card.hidden = false;
    // СТАНЦИЯ — не планета (типа планеты у неё нет): своя короткая карточка — кто хозяин, «Лететь» или «на орбите»; ни посадки,
    // ни скана. Корабль может прилететь к станции и встать у неё на орбиту (окно полёта, openPoint).
    if (selected.station) {
      const p = selected, here0 = ship.planet === p;
      const T0 = (World.traderList ? World.traderList() : []).find(x => x.station && x.station.star === sys.gstar.id && x.station.planet === p.index);
      $('c-name').textContent = p.name;
      $('c-type').textContent = 'Станция' + (T0 ? ' · торговец #' + (T0.id - Npc.TRADER_ID) : '');
      $('c-swatch').style.background = 'radial-gradient(circle at 35% 35%, #f2f6fb, #8796a8 60%, #3a4456)';
      $('c-facts').innerHTML = `<div><span>Орбита</span>${(p.a / AU).toFixed(2)} а.е.</div>`;
      $('c-desc').textContent = here0 ? 'Корабль на орбите станции.' : '';
      for (const id of ['b-eco', 'b-mine', 'b-scan', 'c-pay', 'c-est', 'c-res']) $(id).hidden = true;
      $('b-fly').hidden = here0; $('b-fly').disabled = false; $('b-fly').textContent = 'Лететь';
      // СТЫКОВКА — та же посадка (startLanding): у станции торгуют и берут задания, когда корабль «сел» (экран корабля, планеты)
      $('b-land').hidden = !(here0 && ship.state === 'orbit'); $('b-land').textContent = 'Стыковка';
      $('b-takeoff').hidden = !(here0 && ship.state === 'landed'); $('b-takeoff').textContent = 'Отстыковка';
      $('b-surface').hidden = !(here0 && ship.state === 'landed'); $('b-surface').textContent = 'Станция';
      return;
    }
    const p = selected, T = PLANET_TYPES[p.type];
    const here = ship.planet === p;
    $('c-name').textContent = p.name;
    const par = p.moonOf != null && !p.inBelt && !p.sector ? sys.planets[p.moonOf] : null;
    const fld = p.field || null;          // поле астероидов: сектор или крупный астероид (ТЗ §5.10)
    $('c-type').textContent = (p.sector ? FIELD_NAMES[p.origin] + ' · без посадки'
      : fld ? 'Крупный астероид · ' + FIELD_NAMES[p.origin].toLowerCase()
      : par ? p.kindName + ' · спутник ' + par.name : T.name + (p.moons && p.moons.length ? ' · лун: ' + p.moons.length : '')) + (p.habitable ? ' · зона жизни' : '');
    $('c-swatch').style.background = `radial-gradient(circle at 35% 35%, ${T.colors[0]}, ${T.colors[1]} 60%, ${T.colors[2]})`;
    $('c-facts').innerHTML = p.sector ? sectorFacts(p) :
      `<div><span>Орбита</span>${(p.a / AU).toFixed(2)} а.е.${par ? ' (у планеты)' : ''}</div>` +
      (par ? `<div><span>Оборот</span>${Math.round(2 * Math.PI / Math.abs(p.momega))} с${p.momega < 0 ? ' · обратный' : ''}</div>`
        : `<div><span>Год</span>${p.period < 120 ? Math.round(p.period) + ' с' : Math.round(p.period / 60) + ' мин'}</div>`) +
      // Температура — цветом и словом (ТЗ §8.21): холодная синим, жаркая красным, нормальная зелёным,
      // умеренная жёлтым. Классы и цвета — у Habitat, второго набора не заводим.
      `<div><span>Температура</span>${tempText(p)}</div>` +
      `<div><span>Посадка</span>${T.lowOrbit ? 'низкая орбита' : T.landable ? 'возможна' : 'нет'}</div>` +
      (T.landable && !T.lowOrbit ? `<div><span>Взлёт</span>${takeoffText(p)}</div>` : '') +
      `<div><span>Жизнь</span>${LIFE_STATES[p.life].name}</div>` +
      `<div><span>Масса</span>${p.massE < 10 ? p.massE.toFixed(2).replace('.', ',') : Math.round(p.massE)} M⊕</div>` +
      `<div><span>Радиус</span>${p.radiusKm.toLocaleString('ru-RU')} км · g ${p.gSurf.toFixed(1).replace('.', ',')} м/с²</div>` +
      (T.landable ? `<div><span>Размер</span>${SIZE_NAMES[p.hexRadius]} · ${hexCount(p.hexRadius)} гексов</div>` : '') +
      // Пригодность для заселения: факторы цветом и процент от среднего по галактике (Habitat, colony.js).
      (typeof Habitat !== 'undefined' ? Habitat.html(p, sys.gstar, World.galaxy()).replace(/class="hab"/g, 'class="wide"') : '');
    $('c-desc').textContent = fld ? fld.desc : par ? (MOON_DESC[p.kind] || '') : T.desc;

    const show = (id, on) => { $(id).hidden = !on; };
    const ecoTo = ship.eco && ship.eco.target.planet === p;
    const enRoute = (here && ship.state === 'flying') || ecoTo;
    show('b-fly', !here || enRoute);
    show('b-eco', !here && !enRoute);
    // ДОЛЕТЕТЬ И СЕСТЬ / ДОБЫВАТЬ (слово пользователя 2026-12-19: «та же проблема, что и со станциями, с крупными астероидами в поясе»):
    // у любого тела, где можно сесть (планета, луна, крупный астероид, сектор поля), — долететь «Быстро» и сразу сесть (ship.after)
    show('b-mine', (!!p.sector || !!T.landable) && !here && !(ship.after && ship.after.land === p.index));
    $('b-mine').textContent = p.sector ? 'Лететь и добывать' : T.lowOrbit ? 'Лететь на низкую орбиту' : 'Лететь и сесть';
    show('c-pay', !here && !enRoute);
    mountEcoPay($('c-pay'), () => renderCard(true));
    $('b-fly').disabled = enRoute;
    $('b-fly').textContent = enRoute ? 'В пути…' : 'Быстро';
    // Прикидка: время и топливо в обоих режимах.
    const est = $('c-est');
    est.hidden = here || enRoute;
    if (!est.hidden) {
      const E = estimates(p), e = E.eco;
      est.innerHTML =
        `<div><b>Быстро</b> — ${fmtT(E.fast.t)}, топливо ${fuelPct(E.fast.fuel)}</div>` +
        (e ? `<div><b>Экономно</b> — ${e.wait > 0.5 ? 'старт через ' + fmtT(e.wait) + ', ' : ''}в пути ${fmtT(e.tof)}, топливо ${fuelPct(e.dv)}` +
          (e.flyby ? `, гравманёвр у ${e.flyby.name}` : '') + '</div>' : '<div><b>Экономно</b> — дуги нет</div>') +
        '';
      updateEcoPay($('c-pay'), { eco: e ? e.dv / ship.fuelMax : NaN, fast: E.fast.fuel / ship.fuelMax, have: isFinite(ship.fuelMax) ? ship.fuel / ship.fuelMax : Infinity });
      est.innerHTML +=
        `<div class="note">${ship.design} · ${isFinite(ship.fuelMax) ? 'в баке ' + fuelPct(ship.fuel) + ' (' + fmtDv(ship.fuel) + ' Δv)' : 'двигатели кормит реактор — топливо не тратится'}${cargoNote()}</div>`;
    }
    const me0 = World.active();
    show('b-land', here && T.landable && (ship.state === 'orbit' || (p.sector && ship.state === 'landed' && !(me0 && me0.mine))));
    $('b-takeoff').textContent = p.sector ? 'Уйти из сектора' : 'Взлёт'; $('b-surface').textContent = 'Поверхность';
    // У газового гиганта садиться некуда: корабль уходит на НИЗКУЮ ОРБИТУ и черпает газ с
    // верхних слоёв атмосферы (ТЗ §8.13) — кнопка та же, называется иначе.
    $('b-land').textContent = p.sector ? 'Добывать' : T.lowOrbit ? 'Низкая орбита' : 'Посадка';
    show('b-takeoff', here && ship.state === 'landed');
    // БЫСТРАЯ ДОБЫЧА В ПОЛЕ (слово пользователя 2026-12-28: «нет способа быстрой добычи, чтоб сразу снять добычу за такт, потратив бур»): тот же Ship.harvest,
    // что у быстрой добычи на гексе планеты, — 1 бур и энергия, улов поля (случайный, с теснотой); шахтёры такта общие с добычей «на стоянке»
    const qm = here && ship.state === 'landed' && !!p.sector && me0;
    show('b-qmine', !!qm);
    if (qm) { const Q = Ship.quickLeft(me0, Date.now(), sys.gstar.id, p.index);
      $('b-qmine').textContent = Q.left > 0 ? 'Быстрая добыча · 1 бур' : 'Быстрая добыча — через ' + Q.sec + ' с'; }
    show('b-surface', here && ship.state === 'landed' && !p.sector);
    const canScan = !p.sector && here && (ship.state === 'orbit' || ship.state === 'landed');
    show('b-scan', canScan);
    $('b-scan').textContent = showScan ? 'Скрыть скан' : 'Сканирование';
    if (!canScan) showScan = false;

    const res = $('c-res');
    res.hidden = !showScan;
    if (showScan) {
      const { hexes } = planetTotals(p);
      res.innerHTML =
        `<div class="note">${sys.star.type.name} · ${sys.zone.name} · жизнь: ${LIFE_STATES[p.life].name.toLowerCase()}</div>` +
        totalsRows(p) +
        `<div class="note">Сумма по ${hexes} гексам планеты. Добыча за такт с гекса — столько, сколько на нём лежит; гекс вмещает 100, остальное — пустая порода.</div>`;
    }
  }
  $('c-res').addEventListener('click', e => {
    const row = e.target.closest('.rr');
    if (row) row.classList.toggle('open');
  });

  // ---------- Цикл ----------
  let last = performance.now(), hudTimer = 0;
  // ---------- SOS, РЕМОНТНИКИ, ТРОС (слово пользователя 2026-12-13) ----------
  // Свои корабли в этой системе: где стоят (планета или точка в космосе — ship.sx/sy, её пишет экран, пока корабль активный),
  // в беде ли. Активный ремонтник рядом (RESCUE_R) может переложить пищу из трюма в их ЖО или взять корабль на трос.
  const RESCUE_R = 2 * AU;   // «рядом» — допущение
  const fleetPos = f => f.planet != null ? (b => b ? planetPos(b, simT) : null)(sysBody(sys, f.planet))
    : f.sx != null ? { x: f.sx, y: f.sy } : null;
  // свои корабли и остовы этой системы (чужие — для троса и разбора, слово пользователя 2026-12-27: «остов можно отбуксировать или разобрать на запчасти»)
  const fleetHere = () => { const a = World.active(), own = World.fleet().filter(f => f !== a && f.star === sys.gstar.id && !f.route);
    return own.concat(wrecksHere().map(w => w.sh).filter(sh => !own.includes(sh) && sh !== a)); };
  const shipById = id => fleetHere().find(x => x.id === id) || World.fleet().find(x => x.id === id);
  // РАЗБОР ОСТОВА НА ЗАПЧАСТИ — то же правило, что у спасателей NPC (Npc.wreckComps): компоненты уцелевших палуб (повреждённой — по остатку прочности)
  // — в трюм, сколько влезет; груз трюма остова — сундуком на месте; остов исчезает. Нужен ремонтный модуль и остов рядом (RESCUE_R).
  function salvage(me, f) {
    if (!Ship.hasRepair(me)) return { err: 'нет ремонтного модуля' };
    if (!f.dead) return { err: 'корабль цел — разбирают только остов' };
    const comps = Npc.wreckComps(f), got = Ship.pickUp(me, comps), n = Object.values(got).reduce((a, v) => a + v, 0), goods = {};
    for (const k in f.cargo || {}) if (f.cargo[k] >= 1) goods[k] = Math.floor(f.cargo[k]);
    if (Object.keys(goods).length) World.lootAdd({ star: sys.gstar.id, planet: null, x: f.sx, y: f.sy, goods, from: (f.design || '') + ' #' + f.id, t: Date.now() });
    if (f.towedBy) Ship.towDetach(me, f);
    Object.assign(f, { scrapped: true, cargo: {}, deadWhy: (f.deadWhy || 'погиб') + ' · разобран игроком' });
    const lost = Object.keys(comps).filter(k => (comps[k] || 0) > (got[k] || 0));
    return { ok: true, msg: 'Разобрано: ' + (n ? Object.keys(got).map(k => k + ' ' + got[k]).join(', ') : 'ничего не влезло') + (lost.length ? ' · не влезло в трюм — пропало' : '') + (Object.keys(goods).length ? ' · груз остова — сундуком рядом' : '') };
  }
  let rescueT = 0, rescueKey = '';
  function rescueStep(dt) {
    const a = World.active(); if (!a) return;
    a.sx = ship.x; a.sy = ship.y;
    if ((rescueT += dt) < 0.5) return;
    rescueT = 0;
    if (a.tow) { World.towSync(); }
    const tbl = typeof partsTable === 'function' ? partsTable() : null;
    const rep = Ship.hasRepair(a), list = fleetHere().map(f => {
      const p = fleetPos(f), d = p ? Math.hypot(p.x - ship.x, p.y - ship.y) : Infinity;
      return { f, d, near: a.tow === f.id || d <= RESCUE_R || (f.planet != null && f.planet === a.planet) };
    }).filter(x => Ship.sosOf(x.f) || x.f.dead || (rep && x.near) || a.tow === x.f.id);
    let box = $('rescue');
    if (!list.length) { if (box) box.hidden = true; rescueKey = ''; return; }
    if (!box) {
      box = document.createElement('div'); box.id = 'rescue';
      box.style.cssText = 'max-width:340px;padding:8px 10px;border-radius:8px;background:rgba(10,14,24,.9);border:1px solid rgba(255,255,255,.15);font-size:13px;line-height:1.4';
      $('bot-l').prepend(box);
      box.addEventListener('click', e => {
        const b = e.target.closest('button[data-r]'); if (!b) return;
        const f = shipById(+b.dataset.id), me = World.active(), tb = typeof partsTable === 'function' ? partsTable() : null;
        if (!f || !tb) return;
        let r = null;
        if (b.dataset.r === 'give') r = Ship.lifeGive(tb, me, f);
        if (b.dataset.r === 'tow') { r = Ship.towAttach(tb, me, f); World.towSync(); }
        if (b.dataset.r === 'untow') { Ship.towDetach(me, f); f.sx = ship.x; f.sy = ship.y; r = { ok: true }; }
        if (b.dataset.r === 'go') { const p = fleetPos(f); if (p) orderFlyTo({ x: p.x, y: p.y }); return; }
        if (b.dataset.r === 'salvage') { r = salvage(me, f); if (r.msg) say(r.msg); }
        if (r && r.err) say(r.err); else if (r && r.got) say('Передано пищи: ' + Math.round(r.got));
        Object.assign(ship, (({ x, y, vx, vy }) => ({ x, y, vx, vy }))(ship), (({ accel, stats, turnW, turnSpin }) => ({ accel, stats, turnW, turnSpin }))(shipFromDesign()));   // трос и груз меняют и разгон, и инерцию поворота
        World.save(); rescueKey = '';
      });
    }
    const key = list.map(x => [x.f.id, x.near, Ship.sosOf(x.f), Math.round(x.f.food || 0), a.tow, Math.round(x.d / AU)].join(':')).join('|') + rep + ((a.cargo || {}).food || 0);
    if (key === rescueKey && !box.hidden) return;
    rescueKey = key; box.hidden = false;
    box.innerHTML = list.map(({ f, d, near }) => {
      const st = f.dead ? 'экипаж погиб' : Ship.sosOf(f) ? '<b style="color:#ff6a5a">SOS</b> — нет жизнеобеспечения' : 'ЖО ' + Math.round(Ship.lifeShare(tbl, f, Ship.stats(tbl, f)) * 100) + ' %';
      const where = a.tow === f.id ? 'на тросе' : isFinite(d) ? (d / AU).toFixed(1).replace('.', ',') + ' а. е.' : 'место неизвестно';
      const btn = (r, t, off) => `<button data-r="${r}" data-id="${f.id}" ${off ? 'disabled' : ''}>${t}</button> `;
      const acts = !rep ? (near ? '' : btn('go', 'Лететь')) + '<span class="note">Помочь может корабль с ремонтным модулем</span>'
        : !near ? btn('go', 'Лететь')
        : (f.dead ? '' : btn('give', 'Передать пищу в ЖО', !((a.cargo || {}).food > 0))) + (a.tow === f.id ? btn('untow', 'Отцепить') : btn('tow', 'Взять на трос', !!a.tow)) + (f.dead ? btn('salvage', 'Разобрать на запчасти') : '');
      return `<div style="margin:2px 0">${shipName(f)} · ${st} · ${where}<br>${acts}</div>`;
    }).join('');
  }
  // Метки своих кораблей в беде и трос до буксира.
  function drawRescue() {
    const a = World.active(); if (!a) return;
    const blink = 0.5 + 0.5 * Math.sin(performance.now() / 250);
    for (const f of fleetHere()) {
      const p = fleetPos(f); if (!p) continue;
      const s = toScreen(p.x, p.y, v3 ? Scene3D.shipHeight(shipDesign(f)) : 0);
      if (a.tow === f.id) {
        const m = meOnScreen();
        ctx.save(); ctx.strokeStyle = 'rgba(200,220,255,.6)'; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(s.x + 14, s.y); ctx.stroke(); ctx.restore();
        continue;
      }
      if (!Ship.sosOf(f) && !f.dead) continue;
      ctx.save();
      ctx.strokeStyle = f.dead ? 'rgba(160,160,160,.8)' : `rgba(255,90,70,${0.4 + 0.6 * blink})`; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(s.x, s.y, 8 + 4 * blink, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle; ctx.font = '11px sans-serif'; ctx.fillText(f.dead ? 'погиб' : 'SOS', s.x + 12, s.y - 8);
      ctx.restore();
    }
  }
  // ---------- СТОЛКНОВЕНИЯ: АСТЕРОИДЫ И КОМЕТЫ (слово пользователя 2026-12-25) ----------
  // «Сделай столкновения, наносящие повреждения (пока только игроку) в виде урона сектору… 3–5 столкновений разрушат стартовый корабль»;
  // «при столкновении астероид рассыпается (потом появится на старом месте, когда исчезнет из зоны видимости)»; «столкновение с кометой
  // полностью уничтожает корабль, попадание в её хвост — урон в секунду, эквивалентный столкновению с астероидом, её поток, который
  // сдувается солнцем, — вдвое меньше». Камни — ТОТ ЖЕ генератор, что рисует их в 3D (Scene3D.rocksAround), поэтому бьёт ровно то,
  // что видно; урон — Colony.shipDamage (палуба, лишнее — на соседние). Ядро и хвосты комет — по всей высоте слоёв (на 3D-карте комета
  // плоская, у плоскости тел), проверка в плоскости. Только активный корабль игрока и только в космосе.
  const HZ_FREE = new Set(['orbit', 'landing', 'landed', 'takeoff']);
  const broken = new Map();               // ключ камня → {p, r, a0}: рассыпанные, пока корабль рядом
  const brokenKeys = new Set();
  const hzFx = [];                        // всплывающие цифры урона и обломки
  let hzAcc = 0, hzAccT = 0, hzN = 0, msAcc = 0, msAccT = 0, msFlash = 0;
  // Метеорный поток — урон в секунду (слово пользователя 2026-12-25: «небольшой урон порядка 5 в секунду»; «у нас потоки разной плотности,
  // это стоит учесть»): STREAM_DPS — при плотности STREAM_DENSITY (её заложено в ленты, streamParts), дальше — пропорционально числу
  // частиц в круге STREAM_PROBE ед. вокруг корабля: голова и жилы потока бьют сильнее, разреженный хвост и длинная лента — слабее.
  const STREAM_DPS = Streams.DPS, STREAM_PROBE = Streams.PROBE;
  const rockK = sz => 0.8 + 0.6 * Math.max(0, Math.min(1, (sz - 0.3) / 2.4));   // крупнее камень — больнее: ×0,8…1,4 → 3–5 ударов
  function hzFeed(text, bad) {
    let el = document.getElementById('hz-feed');
    if (!el) { el = document.createElement('div'); el.id = 'hz-feed'; document.body.appendChild(el); }
    const row = document.createElement('div'); row.className = 'hz-row' + (bad ? ' bad' : ''); row.textContent = text; el.prepend(row);
    setTimeout(() => row.classList.add('out'), 7000); setTimeout(() => row.remove(), 7800);
    while (el.children.length > 6) el.lastChild.remove();
  }
  function hzHit(dmg, seed, why, x, y, h, quiet) {
    const a = World.active(); if (!a || a.dead) return;
    const r = Colony.shipDamage(a, dmg, seed, why); if (!r) return;
    // ЗАПРЕТ ПОСАДКИ — ТОЛЬКО ЗА УРОН КОРПУСУ (слово пользователя 2026-12-28: «потоки частиц, проходящие над планетой, сейчас мешают на неё сесть, это касается
    // и других объектов; если повреждения корпусу нет, только щитам — позволь кораблю садиться»): удар, целиком принятый щитом, сюда не доходит
    if (r.dmg > 1e-6) takeHit();                                          // урон корпусу закрывает посадку и выход на COMBAT_LOCK_T
    hzFx.push({ t: simT, x, y, h, txt: '−' + Math.round(r.dmg), kind: 'num' });
    for (const k of r.lost || []) { const [rr, cc] = k.split(':').map(Number);
      hzFeed('Разрушена палуба «' + SECTOR_NAMES[deckSector(rr, cc)] + '» (' + k + ') — её модули не работают', true); }
    if (r.dead) shipLost(a, why, r.citadel);
    else if (!quiet && !(r.lost || []).length) hzFeed('Удар: ' + why + ' −' + Math.round(r.dmg) + ' прочности (осталось ' + Math.round(r.left) + ' из ' + Math.round(r.total) + ')');
    World.save();
  }
  // КОРАБЛЬ ИГРОКА ПОГИБ — одна точка (удар камня и потока — hzHit, бой — fightStep): лента, оповещение, корабль без хода
  function shipLost(a, why, citadel) {
    {
      const alive = World.fleet().filter(s => !s.dead).length;
      hzFeed(citadel ? 'Разрушена цитадель — экипаж погиб' : 'Корабль разрушен: ' + why, true);
      if (alive) hzFeed('Другой корабль флота — в меню корабля («К кораблю» в оповещении)', true);
      if (typeof Notify !== 'undefined') Notify.shipAlert(a, 'wreck', 'Корабль ' + (a.name || a.design) + ' погиб: ' + a.deadWhy, 'bad');
      ship.state = 'adrift'; ship.eco = null; ship.target = null; ship.planet = null; ship.tp = null; ship.thrust = 0;
      say('Корабль погиб: ' + a.deadWhy); renderCard(true);
    }
    World.save();
  }
  // МАНЁВР И УГРОЗА НА КУРСЕ (клавиши — огонь Пробел, манёвр F: «лучше наоборот — пробелом стрельба по выделенной цели, а манёвр уклонения F»;
  // первоначально, слово пользователя 2026-12-26: «надо дать какую-то механику манёвра, если на пути угроза: вовремя нажать пробел,
  // чтоб сменить высоту полёта, и после того как пробел будет отпущен, корабль вернётся на прежнюю; и чтоб сигнал появлялся „манёвр — нажмите
  // пробел“ вверху под скоростью, или „зажмите F, чтоб сбить“ — тогда корабль откроет огонь по астероиду (расходует боезапас); и вообще
  // сделать по этой кнопке огонь по выделенной цели. Астероид на пути автоматом должен выделяться»). Пробел держат — корабль поднимается на
  // DODGE.H над своим слоем, отпустили — возвращается. Угроза — камень, который корабль на нынешнем курсе и высоте
  // заденет в ближайшие DODGE.LOOK секунд (тот же генератор камней и та же мерка касания, что у удара). F держат — огонь по выделенной цели
  // всеми орудиями, готовыми к выстрелу (fireAt: сектор, перезарядка, боезапас). Камень, по которому стреляли, рассыпается, когда до него
  // долетит первый снаряд (gunFlightTime). Числа — допущения.
  // МАНЁВР F (уточнение пользователя 2026-12-26: «корабль случайно снижается или повышается по высоте, стремясь к ближайшему краю доступных
  // высот, пока кнопка держится, и когда достигает его — идёт к противоположному краю; а если кнопку отпустить — возвращается на свою
  // нормальную»; «но надо не забывать накренять»; «чтоб было понятно, вверх корабль уходит или вниз»): доступные высоты — толща камней полей
  // (Scene3D.ROCK_H); при нажатии — к ближнему краю (поровну — случайно), у края — к противоположному, отпустили — домой; скорость и разгон
  // по высоте — dodgeStep (ships.js): от скорости корабля и его тяги.
  // Нос по ходу задирается или опускается (pitch), на повороте корабль кренится (roll); над кораблём — ▲ или ▼.
  const DODGE = { LOOK: 4, PITCH: 0.35, ROLL: 0.5 };
  // ГАСИТЬ СКОРОСТЬ НА МАНЁВРЕ (слово пользователя 2026-12-26: «для уворачивания от астероидов при манёвре надо гасить скорость, чтоб успеть
  // увернуться»): F держат, камень на пути, а по высоте до него не уйти (dodgeTime дольше, чем лететь до камня) — корабль сбрасывает ход до
  // скорости, на которой успевает (вертикальный предел тоже падает со скоростью — ищется несколькими приближениями). Ручной полёт и дрейф —
  // маневровыми против скорости, как тормоз S (топливо — так же); автопилот — пределом скорости (ship.vSlow → vWant в flightStep).
  function dodgeBrake(best, sh, sr, v, ux, uy, dt) {
    const rk = best.rk, need = rk.size * 0.7 + sr + 1, dir = ship.dodgeDir || 1;
    const dh = dir > 0 ? rk.h + need - sh : sh - (rk.h - need); if (!(dh > 0)) return;
    const dist = best.t * v, vh = (ship.dodgeV || 0) * dir;
    if (dodgeTime(dh, vh, v, ship.accel) <= best.t) return;
    let vs = v; for (let i = 0; i < 4; i++) vs = Math.min(v, dist / Math.max(1e-3, dodgeTime(dh, vh, vs, ship.accel)));
    if (ship.state === 'flying') { ship.vSlow = vs; return; }
    if (!['manual', 'adrift', 'coast'].includes(ship.state) || !(ship.fuel > 0) || !(ship.accel > 0)) return;
    const aNow = accelAt(ship.accel, v), b = Math.min(aNow * dt, v - vs); if (!(b > 0)) return;
    ship.vx -= ux * b; ship.vy -= uy * b; useFuel(b * ship.accel / aNow); ship.thrust = true;
  }
  let dodgeKey = null, fireKey = null, threat = null, threatT = 0;
  // РУЧНОЙ ОГОНЬ В БОЕВОМ РЕЖИМЕ (слово пользователя 2026-12-26: «в ручном режиме стрельбы левая кнопка мыши — все кинетические орудия, которые
  // достают до цели и не в перезарядке, открывают огонь; правая кнопка мыши — все лазерные орудия; пробел — ракетные; огонь ведётся туда, куда
  // указывает стрелка мыши»): держат — стреляют, как только орудие готово (fireAt: сектор, дальность, перезарядка, боезапас). Правая кнопка,
  // которую тянут, по-прежнему вращает камеру (огонь — только пока мышь стоит). Цель — объект под курсором, иначе точка под курсором на высоте
  // корабля. Пробел — камера за нос корабля (camBack), огнём он больше не служит.
  let lmb = false, rmb = false, rmbMoved = 0, curX = 0, curY = 0;
  cvs.addEventListener('pointermove', e => { const r = cvs.getBoundingClientRect(); curX = e.clientX - r.left; curY = e.clientY - r.top; if (rmb) rmbMoved += Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0); });
  cvs.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') return; const r = cvs.getBoundingClientRect(); curX = e.clientX - r.left; curY = e.clientY - r.top;
    if (e.button === 0 && !e.ctrlKey) lmb = true; if (e.button === 2) { rmb = true; rmbMoved = 0; } });
  addEventListener('pointerup', e => { if (e.button === 0) lmb = false;
    if (e.button === 2) { if (rmb && rmbMoved < 6 && ship.state === 'manual' && e.target === cvs) prioToggle(tapTarget(curX, curY)); rmb = false; } });
  addEventListener('blur', () => { lmb = rmb = false; });
  // РУЧНОЙ ОГОНЬ И ОТМЕТКА ЦЕЛЕЙ (слова пользователя 2026-12-27): левая кнопка держат — орудия в ручном режиме бьют в область мыши: объект под
  // курсором, иначе точка под курсором на высоте корабля; правая кнопка (щелчок без сдвига) — отметить цель / снять отметку, по пустому — снять все.
  // В бою прицел уходит ядру (me.manualAim), вне боя — выстрел игры (fireAt). Пробел — не огонь, а камера за нос (camBack).
  function manualFire() {
    if (ship.state !== 'manual') { lmb = rmb = false; return; }
    const hold = lmb;   // Пробел больше не огонь (слово пользователя 2026-12-27)
    if (fight && fight.me) { const me = fight.me;
      if (!hold) { me.manualAim = null; return; }
      const T = tapTarget(curX, curY), id = simIdOf(T), w = T && T.key !== 'pt' ? null : toWorld(curX, curY, shipH());
      me.manualAim = id != null ? { id, until: fight.B.t + 0.25, at: fight.B.t } : { x: (w || T.at()).x, y: (w || T.at()).y, h: shipH(), until: fight.B.t + 0.25, at: fight.B.t };   // at — когда прицел обновлён: кнопку держат (обойма кинетики, battle-sim.js)
      takeHit(); return; }
    if (!hold) return;
    const P = gunPrefs(), T = tapTarget(curX, curY); if (!T) return;
    fireAt(T, { only: g => gunMode(g, P) === 'manual', quiet: true });
  }
  const rockKill = [];
  const rockAt = rk => { const an = rk.a0 + rk.p.omega * 0.9 * simT; return { x: Math.cos(an) * rk.r, y: Math.sin(an) * rk.r }; };
  const rockTarget = rk => ({ key: 'rk' + rk.key, name: 'Астероид', rk, at: () => brokenKeys.has(rk.key) ? null : rockAt(rk), r: () => Math.max(6, rk.size * kAt(rockAt(rk).x, rockAt(rk).y, rk.h)) });
  function breakRock(rk) {
    if (brokenKeys.has(rk.key)) return;
    broken.set(rk.key, { p: rk.p, r: rk.r, a0: rk.a0 }); brokenKeys.add(rk.key);
    const w = rockAt(rk); for (let j = 0; j < 7; j++) hzFx.push({ t: simT, x: w.x, y: w.y, h: rk.h, kind: 'bit', a: j / 7 * Math.PI * 2 + rk.q(9), v: 0.6 + rk.q(10 + j) });
    if (pick && pick.rk === rk) pick = null;
  }
  function threatStep(dt, a) {
    { const h0 = a ? Scene3D.shipHeight(shipDesign(a)) + (view3.lift || 0) : 0, [lo, hi] = Scene3D.ROCK_H;
      if (dt > 0) dodgeStep(ship, !!(dodgeKey || ship.edgeAP), Math.hypot(ship.vx, ship.vy), ship.accel, dt, lo - h0, hi - h0); }   // правило — ships.js
    ship.vSlow = null;
    for (let i = rockKill.length - 1; i >= 0; i--) if (simT >= rockKill[i].t) { breakRock(rockKill[i].rk); rockKill.splice(i, 1); }
    manualFire();
    threat = null;
    if (!a || a.dead || HZ_FREE.has(ship.state) || ship.hidden > 0) return;
    const v = Math.hypot(ship.vx, ship.vy); if (v < 0.5) return;
    const d = shipDesign(a), sh = Scene3D.shipHeight(d) + (view3.lift || 0) + (ship.dodge || 0), sr = S3.shipLen(d) / 2;
    shieldTick(a, dt);
    const reach = Math.min(v * DODGE.LOOK, Scene3D.NEAR.step * Scene3D.NEAR.cells), ux = ship.vx / v, uy = ship.vy / v;
    // УГРОЗЫ — СПИСКОМ ПО ВРЕМЕНИ СТОЛКНОВЕНИЯ (жалоба пользователя 2027-01-02: «открыл огонь, уничтожился один астероид, а столкновение произошло с
    // другим»; «распределять огонь на несколько, если за одной угрозой возникает другая»). Прежде — точки пути через 6–9 ед. по НЫНЕШНЕМУ месту камней:
    // мелкий камень между точками и камень, который пояс подносит сбоку, не видели. Теперь каждый камень у пути — встречей двух движений: корабль прямо,
    // камень по орбите пояса (скорость ω × r вдоль орбиты — за 4 с поворот пояса доли градуса), время входа в радиус столкновения.
    const found = new Map(), T = reach / v;
    for (const p of sys.planets) {
      if (p.type !== 'asteroid' || !p.sectors) continue;
      if (Math.abs(Math.hypot(ship.x, ship.y) - p.a) > (p.beltHalfWidth || 1) + reach + Scene3D.NEAR.step) continue;
      const w = p.omega * 0.9, cells = 1 + Math.ceil(Math.abs(w) * p.a * T / Scene3D.NEAR.step), n = Math.min(40, Math.max(1, Math.ceil(reach / 10)));
      for (let i = 0; i <= n; i++) {
        const tx = ship.x + ux * reach * i / n, ty = ship.y + uy * reach * i / n;
        Scene3D.rocksAround(p, tx, ty, simT, cells, rk => {
          if (found.has(rk.key) || brokenKeys.has(rk.key)) return;
          const R = rk.size * 0.7 + sr + 1, dh = rk.h - sh; if (Math.abs(dh) > R) { found.set(rk.key, null); return; }
          const Px = rk.x - ship.x, Py = rk.y - ship.y, Vx = -w * rk.y - ship.vx, Vy = w * rk.x - ship.vy;
          const A = Vx * Vx + Vy * Vy, Bh = Px * Vx + Py * Vy, C = Px * Px + Py * Py + dh * dh - R * R, D = Bh * Bh - A * C;
          const t = C <= 0 ? 0 : (A > 1e-12 && D >= 0) ? (-Bh - Math.sqrt(D)) / A : -1;
          found.set(rk.key, t >= 0 && t <= T ? { rk: Object.assign({ p }, rk), t } : null);
        });
      }
    }
    // камень, в который уже летит снаряд и долетит раньше столкновения, — не угроза; остальные — по времени
    const doom = new Map(); for (const k of rockKill) doom.set(k.rk.key, Math.min(doom.get(k.rk.key) ?? Infinity, k.t - simT));
    const list = [...found.values()].filter(x => x && !(doom.get(x.rk.key) < x.t)).sort((a, b) => a.t - b.t);
    if (!list.length) return;
    const best = list[0];
    threat = best; threatT = best.t;
    if (dodgeKey && !ship.edgeAP) dodgeBrake(best, sh, sr, v, ux, uy, dt);
    // ДЕРЖАТ «СБИТЬ» (Keys rockFire, по умолчанию G) — кинетические орудия бьют по камням на курсе в любом режиме (fireAt: сектор, дальность, перезарядка,
    // боезапас): ОДНО орудие на камень (очередь его рассыпает), следующее готовое — по следующей угрозе списка
    if (fireKey) for (const x of list) fireAt(rockTarget(x.rk), { only: g => g.key === 'gun_kinetic', quiet: true, max: 1 });
    if (!pick || pick.rk) { if (!pick || pick.rk.key !== best.rk.key) pick = rockTarget(best.rk); }   // камень на пути выделяется сам (свою цель игрока не сбиваем)
  }
  // РАЗВОРОТ У КРАЯ СИСТЕМЫ (слова пользователя 2026-12-26: «когда корабль упирается в край системы, а покинуть её нельзя из-за запрета по таймеру
  // после получения урона, нужно сделать разворотный манёвр с изменением высоты»; «для игрока тоже на время автопилотом нужно его делать, даже если
  // управление ручное, и писать вверху под скоростью „автопилот — край системы“»): корабль у края (EDGE.IN радиуса), уходит наружу, выход закрыт
  // (Combat.locked) — автопилот берёт управление: нос внутрь системы, полная тяга до скорости внутрь, по высоте — тот же манёвр, что F (туда-обратно
  // по толще); внутри EDGE.OUT радиуса и уже летит внутрь — отпускает (ручное — снова у игрока). Числа — допущения.
  const EDGE = { IN: 0.97, OUT: 0.9 };
  const EDGE_FREE = new Set(['flying', 'adrift', 'manual', 'mstop', 'coast']);
  function edgeStep(dt) {
    const s = ship, r = Math.hypot(s.x, s.y) || 1, out = (s.x * s.vx + s.y * s.vy) / r;
    if (!EDGE_FREE.has(s.state) || !(dt > 0)) { s.edgeAP = null; return; }
    if (!s.edgeAP) {
      if (!(r > sys.radius * EDGE.IN && out > 0 && Combat.locked(s, simT))) return;
      if (s.state === 'flying' || s.state === 'coast') { s.state = 'adrift'; s.eco = null; s.target = null; s.planet = null; }
      s.edgeAP = { t: simT }; say('Автопилот — край системы: выход закрыт после попадания, разворот');
    }
    if (r < sys.radius * EDGE.OUT || (out < -Math.max(5, s.accel) && !Combat.locked(s, simT))) { s.edgeAP = null; say(s.state === 'manual' ? 'Разворот закончен — управление снова ваше' : 'Разворот закончен'); return; }
    const ix = -s.x / r, iy = -s.y / r, want = Math.max(s.accel * 2, Math.hypot(s.vx, s.vy) * 0.5);
    const dvx = ix * want - s.vx, dvy = iy * want - s.vy;
    turnTo(Math.atan2(dvy, dvx), dt);
    const hx = Math.cos(s.heading), hy = Math.sin(s.heading), need = Math.hypot(dvx, dvy), c = need > 1e-9 ? (dvx * hx + dvy * hy) / need : 0;
    if (c > 0.5 && s.fuel > 0) { const a = Math.min(need / dt, accelAt(s.accel, Math.hypot(s.vx, s.vy)) * c * c); s.vx += hx * a * dt; s.vy += hy * a * dt; useFuel(a * dt); s.thrust = true; }
  }
  let wreckSeen = false;
  // ЩИТЫ В ПОЛЁТЕ (слова пользователя 2026-12-26: «щит должен защищать от потоков частиц, принимая урон на себя, и тогда перед корабля
  // светится (должен садить щиты); соответственно щит должен быть с борта, с которого идёт поток частиц»; «светятся только края полукруга
  // щита», ярче — в стороне удара, к краям — слабее). Правило щитов — ships.js (shieldMounts/shieldTake/shieldRegen), общее с боем. Заряд
  // живёт у корабля флота (a.shieldQ — по номеру щита), питание — shieldPower (нехватка выработки — щиты только без тяги), энергия — из бака.
  let shSup = { k: '', v: null }, shOn = true;
  function shieldList(a) {
    const d = shipDesign(a), L = shieldMounts(d); a.shieldQ = a.shieldQ || {};
    for (const h of L) h.charge = a.shieldQ[h.id] != null ? a.shieldQ[h.id] : h.cap;
    return L;
  }
  const shieldOnList = a => shOn ? shieldList(a) : [];                       // выключенный щит удар не держит
  const shieldSave = (a, L) => { const q = {}; for (const h of L) q[h.id] = h.charge; Ship.battleSync(a, { shields: q }); };   // заряд щитов — командой ядра
  function shieldTick(a, dt) {
    const L = shieldList(a); if (!L.length) { shOn = true; return; }
    const d = shipDesign(a), key = d.name + '|' + JSON.stringify(d.decks), tbl = typeof partsTable === 'function' ? partsTable() : null;
    if (shSup.k !== key) shSup = { k: key, v: tbl ? shipTotals(tbl, d, 1, null, 1, 1) : null };
    const Tk = shipTank(a), store = Tk ? Math.max(0, shipEnergy(a, Tk)) : (a.charge || 0);
    const P = shieldPower(shSup.v, !!ship.thrust, L, dt, store); shOn = P.on;
    if (P.fromStore) { if (Tk) useFuel(P.fromStore / Tk.full * ship.fuelMax); else Ship.setCharge(a, (a.charge || 0) - P.fromStore); }   // щиты из накопленного
    if (!P.on || L.every(h => h.charge >= h.cap) || P.fromStore) { if (P.fromStore) { shieldRegen(L, dt, P.pool); shieldSave(a, L); } return; }
    let pool = P.pool;
    if (Tk) pool = Math.min(pool, Math.max(0, shipEnergy(a, Tk)));
    const e = shieldRegen(L, dt, pool); if (e > 0 && Tk) useFuel(e / Tk.full * ship.fuelMax);
    shieldSave(a, L);
  }
  // свечение кромки щитов, принявших удар с направления inc (мировой угол, откуда пришёл удар)
  function shieldGlow(hit, inc, sr, k) { for (const h of hit) hzFx.push({ t: simT, kind: 'shield', a: inc, mid: (ship.heading || 0) + h.mid, span: Math.PI / 2, R: sr * 1.5, k, life: 0.45 }); }
  let flowDir = null, flowT = -1;
  // ПРОХОД ПОТОКА НА АВТОПОЛЁТЕ (слова пользователя 2026-12-26: «когда корабль проходит поток частиц на автополёте к цели, лучше отключать
  // двигатели и поворачиваться щитом к потоку, а пройдя его — восстанавливать направление корабля носом по курсу»; «т. е. перед входом в
  // поток поворачиваемся щитом к потоку, выключаем двигатели, проходим поток по инерции, врубаем двигатели обратно»). Раз в GUARD.DT с — один
  // проход по частицам: где курс (по скорости) войдёт в поток за время разворота (π ÷ поворот + 2 раскрутки + GUARD.PAD). Поток впереди или
  // корабль в нём, щит есть — тяги нет, нос — так, чтобы к потоку смотрел щит с наибольшим зарядом (течение — Streams.flow у точки входа,
  // против скорости частиц относительно корабля); пройден — автопилот снова ведёт (сам разворачивает нос по курсу). Числа — допущения.
  const GUARD = { DT: 0.25, PAD: 0.5 };
  let guard = { t: -1, on: false, inc: 0, said: false };
  function streamAhead(s, T) {
    const v = Math.hypot(s.vx, s.vy); if (v < 1) return null;
    const ux = s.vx / v, uy = s.vy / v, L = v * T, R = STREAM_PROBE; let best = null;
    for (const o of sys.streams || []) eachStream(o, 1, (x, y) => {
      const k = (x - s.x) * ux + (y - s.y) * uy; if (k < -R || k > L) return;
      if (Math.abs(-(x - s.x) * uy + (y - s.y) * ux) > R) return;
      if (!best || k < best.k) best = { k, x, y }; });
    return best;
  }
  function streamGuard(s, dt) {
    const a = World.active(); if (!a || a.dead) return false;
    if (simT - guard.t >= GUARD.DT) {
      guard.t = simT;
      const L = shieldList(a).filter(h => !h.dead);
      const T = Math.PI / Math.max(0.05, s.turnW || TURN_RATE) + 2 * (s.turnSpin || 0) + GUARD.PAD, hit = L.length ? streamAhead(s, T) : null;
      if (hit) {
        const px = Math.max(0, hit.k), F = Streams.flow(sys.streams, simT, s.x + s.vx / Math.hypot(s.vx, s.vy) * px, s.y + s.vy / Math.hypot(s.vx, s.vy) * px, STREAM_PROBE);
        const rx = F.n ? F.vx - s.vx : -s.vx, ry = F.n ? F.vy - s.vy : -s.vy, best = L.reduce((m, h) => (!m || h.charge > m.charge ? h : m), null);
        guard.inc = Math.atan2(-ry, -rx); guard.mid = best.mid;
        if (!guard.on && !guard.said) { say('Впереди поток частиц — щит к потоку, двигатели выключены, проходим по инерции'); guard.said = true; }
        guard.on = true;
      } else { if (guard.on) say('Поток пройден — двигатели снова ведут по курсу'); guard.on = false; guard.said = false; }
    }
    if (!guard.on) return false;
    turnStep(s, guard.inc - guard.mid, dt, s.turnW ?? TURN_RATE, s.turnSpin ?? 0);
    return true;
  }
  function hazardStep(dt) {
    edgeStep(dt);
    const a = World.active();
    threatStep(dt, a);
    if (!wreckSeen && a) {                        // прежнее сохранение: цитадель разрушена, а корабль числился живым — погиб
      wreckSeen = true;
      if (Colony.wreckCheck(a)) { hzFeed('Разрушена цитадель — экипаж погиб', true); if (typeof Notify !== 'undefined') Notify.shipAlert(a, 'wreck', 'Корабль ' + (a.name || a.design) + ' погиб: ' + a.deadWhy, 'bad'); World.save(); }
    }
    // рассыпанный камень возвращается на своё место, когда ушёл из зоны видимости корабля
    if (broken.size) { const far = Scene3D.NEAR.step * Scene3D.NEAR.cells;
      for (const [k, b] of broken) { const an = b.a0 + b.p.omega * 0.9 * simT; if (Math.hypot(Math.cos(an) * b.r - ship.x, Math.sin(an) * b.r - ship.y) > far) { broken.delete(k); brokenKeys.delete(k); } } }
    if (!a || a.dead || HZ_FREE.has(ship.state) || ship.hidden > 0 || !(dt > 0)) return;
    const d = shipDesign(a), sh = Scene3D.shipHeight(d) + (view3.lift || 0) + (ship.dodge || 0), sr = S3.shipLen(d) / 2;
    // астероиды: путь за кадр — пробами, чтобы быстрый корабль не проскакивал камни
    const px = ship.x - ship.vx * dt, py = ship.y - ship.vy * dt, len = Math.hypot(ship.x - px, ship.y - py), step = Math.max(0.5, Math.min(Scene3D.NEAR.step / 2, sr + 0.5));
    const n = Math.min(60, Math.max(1, Math.ceil(len / step)));
    for (const p of sys.planets) {
      if (p.type !== 'asteroid' || !p.sectors) continue;
      if (Math.abs(Math.hypot(ship.x, ship.y) - p.a) > (p.beltHalfWidth || 1) + len + Scene3D.NEAR.step * 2) continue;
      for (let i = 1; i <= n; i++) {
        const tx = px + (ship.x - px) * i / n, ty = py + (ship.y - py) * i / n;
        Scene3D.rocksAround(p, tx, ty, simT, 1, rk => {
          if (brokenKeys.has(rk.key)) return;
          if (Math.hypot(rk.x - tx, rk.y - ty, rk.h - sh) > rk.size * 0.7 + sr) return;
          broken.set(rk.key, { p, r: rk.r, a0: rk.a0 }); brokenKeys.add(rk.key);
          for (let j = 0; j < 7; j++) hzFx.push({ t: simT, x: rk.x, y: rk.y, h: rk.h, kind: 'bit', a: j / 7 * Math.PI * 2 + rk.q(9), v: 0.6 + rk.q(10 + j) });
          hzHit(Colony.collideDmg() * rockK(rk.size), Math.floor(rk.q(8) * 1e6), 'столкновение с астероидом', rk.x, rk.y, rk.h);
        });
        if (a.dead) return;
      }
    }
    // МЕТЕОРНЫЕ ПОТОКИ (слово пользователя 2026-12-25: «небольшой урон порядка 5 в секунду; частицы рассыпать не надо, лучше
    // прорисовывать эффект по курсу их столкновения с кораблём, что-то типа вспышек периодических»): корабль в ленте потока — рядом
    // частица в пределах полуширины ленты (частицы летят в слое кораблей, высота — как на 3D-карте) — урон STREAM_DPS в секунду,
    // по носу вспышки. Урон копится и снимается раз в секунду, лента слева о нём молчит (цифра над кораблём — есть).
    const dens = streamDensity(ship.x, ship.y, sr), inStream = dens > 0;
    // откуда бьёт поток: частицы летят на корабль против их скорости относительно корабля (Streams.flow, раз в 0,5 с); щит этого борта
    // берёт урон на себя и светится кромкой, вспышки — с этого же борта; щита нет или сел — урон в корпус
    const streamHitNow = () => {
      const L = shieldOnList(a), sec = sectorOfAngle(flowDir - (ship.heading || 0)), r = shieldTake(L, sec, msAcc);
      if (r.hit.length) { shieldSave(a, L); hzFx.push({ t: simT, x: ship.x, y: ship.y, h: sh, txt: 'щит −' + Math.max(1, Math.round(r.took)), kind: 'num', blue: true }); if (r.left > 1e-9) hzHit(r.left, ++hzN, 'метеорный поток', ship.x, ship.y, sh, true); }   // щит снял не всё — остаток в корпус
      else hzHit(msAcc, ++hzN, 'метеорный поток', ship.x, ship.y, sh, true);
      msAcc = 0; msAccT = 0;
    };
    if (inStream) {
      const k = dens / STREAM_DENSITY;
      if (flowDir == null || simT - flowT > 0.5) { const F = Streams.flow(sys.streams, simT, ship.x, ship.y, STREAM_PROBE + sr), rx = F.n ? F.vx - ship.vx : -ship.vx, ry = F.n ? F.vy - ship.vy : -ship.vy;
        flowDir = Math.hypot(rx, ry) > 1e-6 ? Math.atan2(-ry, -rx) : (ship.heading || 0); flowT = simT; }
      msAcc += STREAM_DPS * k * dt; msAccT += dt;
      if ((msFlash -= dt) <= 0) {
        msFlash = (0.12 + Math.random() * 0.3) / Math.max(0.3, Math.min(4, k));   // гуще поток — чаще вспышки
        const L = shieldOnList(a), sec = sectorOfAngle(flowDir - (ship.heading || 0)), cov = L.filter(h => !h.dead && h.charge > 1e-9 && h.cover.includes(sec));
        if (cov.length) shieldGlow(cov, flowDir, sr, Math.min(1, 0.35 + k * 0.25));
        else { const ux = Math.cos(flowDir), uy = Math.sin(flowDir), sd = (Math.random() - 0.5) * sr;
          hzFx.push({ t: simT, x: ship.x + ux * sr * 1.1 - uy * sd, y: ship.y + uy * sr * 1.1 + ux * sd, h: sh + (Math.random() - 0.5) * sr * 0.6, kind: 'flash', life: 0.35 }); }
      }
      if (msAccT >= 1) streamHitNow();
    } else { if (msAcc > 0) { if (flowDir == null) flowDir = ship.heading || 0; streamHitNow(); } flowDir = null; }
    if (a.dead) return;
    // кометы: ядро — гибель, пылевой хвост — урон астероида в секунду, газовый (сдуваемый звездой) поток — вдвое меньше
    let rate = 0, why = '';
    for (const o of sys.comets || []) {
      const T = cometTails(o, 1e9);
      if (Math.hypot(T.p.x - ship.x, T.p.y - ship.y) < o.nucleus + sr) { hzHit(1e12, 0, 'столкновение с ядром (' + o.name + ')', ship.x, ship.y, sh); return; }
      T.flows.forEach((f, fi) => {
        let best = Infinity, bw = 0;
        for (let i = 0; i <= 24; i++) { const t = i / 24, u = 1 - t, x = u * u * f.p.x + 2 * u * t * f.m.x + t * t * f.q.x, y = u * u * f.p.y + 2 * u * t * f.m.y + t * t * f.q.y, dd = Math.hypot(x - ship.x, y - ship.y);
          if (dd < best) { best = dd; bw = f.W0 + (f.W1 - f.W0) * Math.sqrt(t); } }
        if (best < bw * 0.5 + sr) { const k = fi === 0 ? 0.5 : 1; if (k > rate) { rate = k; why = (fi === 0 ? 'газовый поток' : 'хвост') + ' (' + o.name + ')'; } }
      });
    }
    if (rate > 0) {
      hzAcc += Colony.collideDmg() * rate * dt; hzAccT += dt;
      if (hzAccT >= 1) { hzHit(hzAcc, ++hzN, why, ship.x, ship.y, sh, true); hzAcc = 0; hzAccT = 0; }
    } else if (hzAcc > 0) { hzHit(hzAcc, ++hzN, 'хвост кометы', ship.x, ship.y, sh, true); hzAcc = 0; hzAccT = 0; }
  }
  // Плотность метеорных потоков у точки: частиц в круге STREAM_PROBE (+ корпус) на единицу площади; 0 — вне потоков.
  function streamDensity(x0, y0, sr) {
    return Streams.density(sys.streams, simT, x0, y0, STREAM_PROBE + (sr || 0));
  }
  // цифра урона всплывает над кораблём и гаснет за 1,5 с; обломки камня разлетаются и гаснут
  // АНИМАЦИЯ ДОБЫЧИ В ПОЛЕ (слово пользователя 2026-12-28: «когда корабль игрока ведёт добычу в астероидном поле, нет никакой анимации процесса»): корабль на
  // стоянке в секторе с включённой добычей (me.mine) или сразу после быстрой добычи — пульсирующие лучи бура к 2–3 ближайшим камням поля и искры с них;
  // быстрая добыча — вспышка искр и цифра улова над кораблём. Только рисунок: улов считает Ship.harvest.
  let mineFlashT = -1e9, mineSparkT = 0;
  function mineRocks() {
    const p = ship.planet, belt = p && p.sector && sys.planets.find(x => x.index === p.moonOf); if (!belt) return [];
    const L = []; Scene3D.rocksAround(belt, ship.x, ship.y, simT, 2, rk => { if (!brokenKeys.has(rk.key)) L.push(rk); });
    return L.sort((a, b) => Math.hypot(a.x - ship.x, a.y - ship.y) - Math.hypot(b.x - ship.x, b.y - ship.y)).slice(0, 3);
  }
  function mineBurst(txt) {
    mineFlashT = simT;
    for (const rk of mineRocks()) for (let j = 0; j < 9; j++) hzFx.push({ t: simT, x: rk.x, y: rk.y, h: rk.h, kind: 'bit', a: Math.random() * Math.PI * 2, v: 0.5 + Math.random() * 0.8, gold: true });
    hzFx.push({ t: simT, kind: 'num', txt, gold: true, life: 2 });
  }
  function drawMining() {
    const me = World.active(), p = ship.planet;
    if (!(ship.state === 'landed' && p && p.sector && me && !me.dead && (me.mine || qmine || simT - mineFlashT < 1.5))) return;
    const rocks = mineRocks(); if (!rocks.length) return;
    const H = shipH(), S = toScreen(ship.x, ship.y, v3 ? H : 0), burst = Math.max(0, 1 - (simT - mineFlashT) / 1.5);
    ctx.save(); ctx.lineCap = 'round';
    rocks.forEach((rk, i) => {
      const T = toScreen(rk.x, rk.y, v3 ? rk.h : 0), pulse = 0.35 + 0.35 * Math.sin(simT * 7 + i * 2.1) + 0.3 * burst;
      ctx.strokeStyle = 'rgba(255,190,90,' + Math.min(1, pulse) + ')'; ctx.lineWidth = 1.5 + 2 * burst;
      ctx.beginPath(); ctx.moveTo(S.x, S.y); ctx.lineTo(T.x, T.y); ctx.stroke();
      const g = ctx.createRadialGradient(T.x, T.y, 0, T.x, T.y, 9 + 8 * burst);
      g.addColorStop(0, 'rgba(255,240,200,' + Math.min(1, pulse + 0.2) + ')'); g.addColorStop(1, 'rgba(255,150,60,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(T.x, T.y, 9 + 8 * burst, 0, Math.PI * 2); ctx.fill();
    });
    ctx.restore();
    if (simT - mineSparkT > 0.25) { mineSparkT = simT; const rk = rocks[Math.floor(Math.random() * rocks.length)];
      for (let j = 0; j < 3; j++) hzFx.push({ t: simT, x: rk.x, y: rk.y, h: rk.h, kind: 'bit', a: Math.random() * Math.PI * 2, v: 0.3 + Math.random() * 0.5, gold: true, life: 0.8 }); }
  }
  function drawHazFx() {
    drawMining();
    if (Math.abs(ship.dodgeV || 0) > 0.5 && !(ship.hidden > 0)) {           // куда уходит манёвр F
      const s = toScreen(ship.x, ship.y, v3 ? shipH() : 0), up = ship.dodgeV > 0;
      ctx.save(); ctx.textAlign = 'center'; ctx.font = 'bold 16px sans-serif'; ctx.fillStyle = up ? '#8fe08f' : '#ffb35c';
      ctx.fillText(up ? '▲' : '▼', s.x + 22, s.y - 6); ctx.font = '11px sans-serif'; ctx.fillText(up ? 'вверх' : 'вниз', s.x + 22, s.y + 8); ctx.restore();
    }
    for (let i = hzFx.length - 1; i >= 0; i--) if (simT - hzFx[i].t > (hzFx[i].life || 1.5)) hzFx.splice(i, 1);
    if (!hzFx.length) return;
    ctx.save(); ctx.textAlign = 'center'; ctx.font = 'bold 15px sans-serif';
    for (const f of hzFx) {
      const age = (simT - f.t) / (f.life || 1.5), al = 1 - age;
      if (f.kind === 'flash') {             // вспышка удара частицы по носу: белое ядро и жёлтый ореол, растёт и гаснет
        const s = toScreen(f.x, f.y, f.h), R = 4 + age * 14, g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, R * 2);
        g.addColorStop(0, 'rgba(255,255,240,' + al + ')'); g.addColorStop(0.35, 'rgba(255,210,120,' + al * 0.7 + ')'); g.addColorStop(1, 'rgba(255,150,60,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(s.x, s.y, R * 2, 0, Math.PI * 2); ctx.fill();
      } else if (f.kind === 'shield') {        // кромка полукруга щита: ярче в стороне удара, к концам дуги — слабее
        const H = shipH(), N = 24; ctx.lineWidth = 3; ctx.lineCap = 'round';
        for (let i = 0; i < N; i++) {
          const t0 = f.mid - f.span + 2 * f.span * i / N, t1 = t0 + 2 * f.span / N, tm = (t0 + t1) / 2;
          const off = Math.abs(Math.atan2(Math.sin(tm - f.a), Math.cos(tm - f.a))) / (2 * f.span), q = Math.max(0, 1 - off * 1.6);
          const A = toScreen(ship.x + Math.cos(t0) * f.R, ship.y + Math.sin(t0) * f.R, H), B2 = toScreen(ship.x + Math.cos(t1) * f.R, ship.y + Math.sin(t1) * f.R, H);
          ctx.strokeStyle = 'rgba(130,210,255,' + (al * f.k * (0.15 + 0.85 * q * q)) + ')';
          ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B2.x, B2.y); ctx.stroke();
        }
      } else if (f.kind === 'num') {
        const s = toScreen(ship.x, ship.y, Scene3D.shipHeight(shipDesign(World.active())));
        ctx.fillStyle = f.gold ? 'rgba(255,210,110,' + al + ')' : f.blue ? 'rgba(120,200,255,' + al + ')' : 'rgba(255,90,70,' + al + ')'; ctx.strokeStyle = 'rgba(0,0,0,' + al * 0.8 + ')'; ctx.lineWidth = 3;
        ctx.strokeText(f.txt, s.x, s.y - 22 - age * 30); ctx.fillText(f.txt, s.x, s.y - 22 - age * 30);
      } else {
        const s = toScreen(f.x, f.y, f.h), R = 4 + age * 26 * f.v;
        ctx.fillStyle = f.gold ? 'rgba(255,200,110,' + al + ')' : 'rgba(190,170,150,' + al + ')'; ctx.fillRect(s.x + Math.cos(f.a) * R - 1.5, s.y + Math.sin(f.a) * R - 1.5, 3, 3);
      }
    }
    ctx.restore();
  }
  // МЕСТО В ОТКРЫТОМ КОСМОСЕ — У КОРАБЛЯ ВСЕГДА (жалоба пользователя 2026-12-31: «обновление страницы может телепортировать корабль»): с орбиты корабль
  // уходит с World.setShip(null), и перезагрузка ставила его на орбиту случайной планеты (loadSystem). Раз в полсекунды точка, скорость и курс — в a.space
  // (loadSystem вернёт их, дальше — по инерции), на орбите и посадке — стираются (место хранит World.ship); сохранение — пульсом и при уходе со страницы.
  let spaceT = 0;
  function spaceKeep(now) {
    if (now - spaceT < 500 || !ship || !sys) return; spaceT = now;
    const a = World.active(); if (!a || a.dead) return;
    if (['orbit', 'landed', 'landing', 'takeoff'].includes(ship.state) || ship.planet && ship.state === 'orbit') { if (a.space) delete a.space; return; }
    if (['jumping', 'warpout'].includes(ship.state) || !isFinite(ship.x) || !isFinite(ship.y)) return;
    // и куда летел (приказ автопилота): планета или точка; погоня за кораблём и бой не продолжаются
    const E = ship.eco && ship.eco.target, T = E || (ship.state === 'flying' ? (ship.planet ? { planet: ship.planet } : ship.target && !ship.target.follow ? ship.target : null) : null);
    const to = T ? (T.planet ? { planet: T.planet.index } : isFinite(T.x) ? { x: T.x, y: T.y } : null) : null;
    a.space = { star: sys.gstar.id, x: ship.x, y: ship.y, vx: ship.vx || 0, vy: ship.vy || 0, heading: ship.heading || 0, to, mode: E ? 'eco' : 'fast' };
  }
  addEventListener('pagehide', () => { try { spaceT = 0; spaceKeep(1e15); spaceT = 0; World.save(); } catch (_) {} });
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    simT += dt;
    if (window.Online && Online.now) { const e = sysClock() - simT; if (Math.abs(e) > 2) simT += e; else simT += e * Math.min(1, dt * 0.5); }   // сетевая игра — к общим часам
    updateShip(dt);
    spaceKeep(now);
    attackStep();
    liveStep(dt);
    hazardStep(dt);
    qmineStep();
    rescueStep(dt);
    amPickStep(dt); lootPickStep();
    combatZoomStep(dt);
    if (v3) stepView3(dt);
    else if (cam.follow) {
      const k = Math.min(1, dt * 4);
      cam.x += (ship.x - cam.x) * k; cam.y += (ship.y - cam.y) * k;
    }
    cam.step(dt);
    cam.flyStep(dt);
    draw();
    if ((hudTimer += dt) > 0.2) {
      hudTimer = 0;
      $('h-ship').textContent = shipStatus();
      renderGauges();
      renderGuns();
      ptDockSync();
      if (ROOM) roomHud();
      const v = Math.hypot(ship.vx, ship.vy);
      $('h-speed').textContent = '';
      renderCard();
    }
    requestAnimationFrame(frame);
  }

  // Отладка из консоли: __dbg().ship, __dbg().screenOf(2) — экранные координаты планеты.
  window.__dbg = () => ({ sys, ship, cam, simT, selected, belt, shots,   // shots — летящие выстрелы боевого режима
    cam3: dt => { stepView3(dt); return { base: view3.base, course: course3() }; },   // шаг камеры и её курс (проверка)
    fire: () => pick && fireAt(pick),
    tapAt: (x, y) => { const T = tapTarget(x, y); return T && { key: T.key, name: T.name }; },
    live: () => liveDrawn.map(n => ({ x: Math.round(n.x), y: Math.round(n.y), me: n.r.m.me, id: n.r.m.id, name: n.r.m.name })),   // чужие корабли на экране
    fireTap: (x, y) => { const T = tapTarget(x, y); return T ? fireAt(T) : null; },   // огонь по тому, что под точкой экрана   // что под курсором (отладка выбора цели)
    rockOnScreen: () => { for (const p of sys.planets) { if (p.type !== 'asteroid' || !p.sectors) continue; let out = null; const c = toWorld(cam.W / 2, cam.H / 2, lineH());
      Scene3D.rocksAround(p, c.x, c.y, simT, 6, rk => { const q = toScreen(rk.x, rk.y, rk.h); if (!out && !q.behind && q.x > 50 && q.x < cam.W - 50 && q.y > 50 && q.y < cam.H - 50 && !brokenKeys.has(rk.key)) out = { x: q.x, y: q.y, key: rk.key }; }); if (out) return out; } return null; },
    // стычка: огонь по кораблю NPC по номеру, состояние боя (проверка боя в игре)
    fireShip: id => fireAt({ key: 'sh' + id, name: 'корабль #' + id, at: () => npcTrack(id, simT) }),
    npcHere: () => npcView.filter(v => npcPosAt(v, simT) && !npcGrounded(v)).map(v => { const P = npcPosAt(v, simT); return { id: v.ship.id, design: v.ship.design, owner: v.owner, key: hostKey(v), dead: !!v.ship.dead, x: Math.round(P.w.x), y: Math.round(P.w.y) }; }),
    host: () => hostLast,
    roomKill: () => { if (!fight || !fight.room) return null; const m = fight.me; for (const d of m.decks) { d.dmg = d.dur; d.dead = true; } m.dead = true; return m.design; },   // проверка пересадки в комнате
    room: () => ROOM && fight && fight.room && { t: fight.B.t, over: ROOM.over, meDead: ROOM.meDead, me: fight.me.design, alive: [0, 1].map(k => fight.B.ships.filter(s => s.side === k && !s.craft && BattleSim.alive(s)).length), ship: { x: Math.round(ship.x), y: Math.round(ship.y), state: ship.state }, shots: Object.fromEntries(Object.entries(fight.me.stats.w || {}).map(([k, w]) => [k, w.shots || 0])), modes: fight.me.gunMode, prio: fight.me.prio, near: Math.round(Math.min(...fight.B.ships.filter(x => x.side !== fight.me.side && BattleSim.alive(x) && !x.craft).map(x => Math.hypot(x.x - fight.me.x, x.y - fight.me.y)))), w: fight.me.stats.w },
    fight: () => fight && { t: fight.B.t, net: !!fight.net, bid: fight.bid, me: fight.me && { hp: fight.me.decks.reduce((a, d) => a + Math.max(0, d.dur - d.dmg), 0), sh: fight.me.shields.map(h => Math.round(h.charge)) }, foes: [...fight.byNpc.values()].map(x => ({ id: x.key, alive: BattleSim.alive(x), hp: Math.round(x.decks.reduce((a, d) => a + Math.max(0, d.dur - d.dmg), 0)), x: Math.round(x.x), y: Math.round(x.y) })) },   // огонь по выделенной цели (проверка выстрелов)
    est: (x, y, cap) => estimateFast({ x, y }, cap),   // прикидка полёта в точку (проверка облёта звезды)
    screenOf: i => { const p = planetPos(sysBody(sys, i), simT); return toScreen(p.x, p.y); },
    v3: () => ({ on: v3, view: view3, S3, h: shipH(), me: meOnScreen() }),   // 3D-вид: камера, сцена, место корабля
    // __dbg().plan(i) — прикидка к планете i обоими режимами без вылета (время прокладки — eco.ms).
    plan: i => estimates(sysBody(sys, i)),
    fly: (i, mode) => orderFlyTo({ planet: sysBody(sys, i) }, mode),
    npcPos: (v, t) => npcPosAt(v, t == null ? simT : t),
    openPt: (t, n, s) => openPoint(t, n, s), attack: () => ship.attack,   // окно цели и приказ атаки (проверка)
    radar: () => { radarWorld(); radarZones(); return { me: myRadar(), base: combatRadar(), jamK: myJamK, zones: zones.length, npcJam: [...npcJam], seen: npcView.filter(v => { const Q = npcPosAt(v, simT); return Q && !npcGrounded(v) && inRadar(Q.w.x, Q.w.y); }).length, all: npcView.length }; },   // где рисуется корабль NPC (проверка пути взлёта и посадки)
    flyPt: (x, y) => orderFlyTo({ x, y }, 'fast'),   // полёт в точку (проверка облёта звезды живым шагом)
    // __dbg().run(с) — прокрутить время игры вперёд шагами по 0,05 с (проверка долгих полётов).
    nb: () => nbScreens().map(q => ({ name: q.o.s.name, sky: q.sky && [Math.round(q.sky.x), Math.round(q.sky.y)], edge: q.edge && [Math.round(q.edge.x), Math.round(q.edge.y)] })),   // места ближних звёзд на экране
    sdens: (x, y) => streamDensity(x, y, 0) / STREAM_DENSITY,   // плотность потока у точки к заложенной (урон × это)
    shields: () => { const a = World.active(); return { on: shOn, flowDir, guard, list: shieldList(a).map(h => ({ id: h.id, cover: h.cover, charge: +h.charge.toFixed(2), cap: h.cap })), fx: hzFx.map(f => f.kind) }; },   // щиты в полёте (проверка)
    streamPt: k => { let p = null; eachStream(sys.streams[k || 0], 1, (x, y) => { if (!p) p = { x, y }; }); return p; },   // точка в ленте потока (проверка урона)
    loot: () => lootHere().map(x => ({ id: x.id, goods: x.goods, pos: lootPos(x) })), takeLoot: id => { ship.ltPick = id; },
    lead: (gun, tier) => { if (!pick) return null; const T = trackOf(pick)(), S = srcOf(); if (!T) return null;   // упреждение по выделенной цели (проверка)
      const L = leadPoint(S, { x: S.vx, y: S.vy, h: 0 }, T, { x: T.vx, y: T.vy, h: T.vh }, gun === 'gun_missile' ? leadMissile(Math.hypot(S.vx, S.vy), tier) : leadKinetic(gun, tier, { x: S.vx, y: S.vy }));
      return { target: T, lead: L, miss: Math.hypot(L.x - T.x, L.y - T.y) }; },
    mfire: (kinds, wx, wy) => { fireAt({ key: 'pt', name: 'точка', at: () => ({ x: wx, y: wy }) }, { only: g => kinds.includes(g.key) }); return notice; },   // огонь видами орудий по точке (проверка)
    hz: () => ({ threat: threat && { t: +threatT.toFixed(2), key: threat.rk.key }, pick: pick && pick.key, dodge: ship.dodge || 0, kill: rockKill.length, broken: broken.size, dmg: World.active().deckDmg, dead: World.active().deckDead, fx: hzFx.length, per: Colony.collideDmg() }),
    keys: (f, dg) => { fireKey = f ? 'test' : null; dodgeKey = dg ? 'test' : null; },   // держать огонь / манёвр (проверка)
    run: sec => { for (let t = 0; t < sec; t += 0.05) { simT += 0.05; updateShip(0.05); hazardStep(0.05); qmineStep(); lootPickStep(); } return { simT, state: ship.state, fuel: ship.fuel, planet: ship.planet && ship.planet.name }; },
    // __dbg().hit() — имитировать попадание по кораблю: боя в игре ещё нет, а запрет посадки и ухода
    // из системы (5 с, ТЗ §5.5) проверить надо.
    hit: () => { takeHit(); return { hitT: ship.hitT, left: Combat.lockLeft(ship, simT) }; },
    // __dbg().fx('jump' | 'tp') — показать анимацию на месте корабля: уход и через паузу выход. Механики телепорта ещё
    // нет (формула ждёт слова пользователя), поэтому смотреть его можно только так.
    fx: kind => {
      const a = kind === 'tp' ? 'tpout' : 'out', b = kind === 'tp' ? 'tpin' : 'in';
      addFx(a, ship.x, ship.y, ship.heading, { veil: true });
      veilUntil = performance.now() + FX_T[a] * 1000 + 650;
      setTimeout(() => addFx(b, ship.x, ship.y, ship.heading, { follow: true, veil: true }), FX_T[a] * 1000 + 600);
      return { out: FX_T[a], in: FX_T[b] };
    },
    // __dbg().am() — сгустки антиматерии этого такта; am(id) — щёлкнуть по сгустку дважды (подобрать).
    am: id => { if (id == null) return amList(); const a = amList().find(x => x.id === id); if (!a) return null; amSel = { tick: amTick(), id }; ship.amPick = { tick: amTick(), id }; orderFlyTo({ x: a.x, y: a.y }, 'fast'); return a; },
    lock: () => Combat.lockLeft(ship, simT) });

  if (new URLSearchParams(location.search).has('room')) { ROOM = roomInit(); if (!ROOM) return; }   // боевая комната: без звезды — перезагрузка с ней
  loadSystem(ROOM ? ROOM.star : World.currentStar());

  // Прилёт с карты галактики кнопкой «Корабль»: из темноты, система — точка вдали,
  // камера приближается к кораблю и дальше следует за ним.
  const qs = new URLSearchParams(location.search);
  if (qs.has('arrive')) {
    qs.delete('arrive');
    history.replaceState(null, '', location.pathname + '?' + qs); // перезагрузка не повторяет пролёт
    screenFade(1, 0); screenFade(0, 700);
    if (!v3) setFollow(false);
    if (!v3) cam.flyTo(() => ship, (Math.min(cam.W, cam.H) * 0.14) / ship.planet.orbitR, 2.2, () => setFollow(true));
  }
  // Межзвёздный перелёт: ?warp=ID[&dest=N] — разгон отсюда; ?jumpin=1 — выход из скачка здесь.
  {
    const q = new URLSearchParams(location.search), warp = q.get('warp'), dest = q.get('dest'), wmode = q.get('wmode') || 'fast';
    if (warp !== null || q.has('jumpin')) {
      q.delete('warp'); q.delete('dest'); q.delete('jumpin'); q.delete('wmode');
      history.replaceState(null, '', location.pathname + '?' + q); // перезагрузка не повторяет
      if (warp !== null) (wmode === 'tp' ? startTeleport : startWarp)(+warp, dest !== null ? +dest : null, wmode);
      else { const a = World.takeArrival(); if (a) { screenFade(1, 0); screenFade(0, 600); jumpIn(a); } }
    }
  }
  // Вернулись с поверхности кнопкой «Взлёт» — корабль взлетает с планеты.
  if (new URLSearchParams(location.search).get('takeoff') && ship.state === 'landed') startTakeoff();
  if (v3) { setView3(true); setFollow(true); placeCam3(); }
  else if (ship.state !== 'warpout' && !ship.jumpIn) setFollow(false); // при перелёте камера следит за кораблём
  if (ROOM) roomSetup();
  requestAnimationFrame(frame);
})();
