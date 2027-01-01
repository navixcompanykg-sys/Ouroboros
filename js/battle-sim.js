// ЯДРО БОЯ (План «Боевая комната», этап 2; правила — ТЗ §10 docs/ТЗ/Бой.md). Обычный скрипт: тот же код идёт на экране комнаты (battle.html,
// этап 7) и в прогоне без экрана (node tools/battle.js) — подгонять урон под ≈ 5 минут активной фазы удобно только так.
// Своих чисел у ядра нет: разгон — shipStats, масса — shipTotals, поворот и инерция — turnRateOf/turnSpinOf/turnStep (ships.js), высота слоя и
// длина корпуса — Scene3D.shipHeight/hullLen, палубы и их прочность — Colony.deckDurs, орудия и сектора — gunMounts. Числа, которых в игре нет
// (расстановка, строй звена, торможение приказа), помечены ДОПУЩЕНИЕМ.
//
// Мир боя: настоящая система (generateSystem) у звезды с полем астероидов, звезда — от зерна боя. Гравитации звезды в бою нет (ДОПУЩЕНИЕ
// комнаты: бой идёт секунды-минуты, а притяжение лишь уводило бы флоты к звезде). Время — игровые секунды (B.t).
// Два флота по 4 звена, зеркально (одинаковый набор), стартовая расстановка у сторон своя — от зерна (слово пользователя: «зеркальные, но
// разное расположение кораблей стартовое»). Таймер: B.t — с начала, B.activeT0 — первое попадание (активная фаза, ставит этап 3).
const BattleSim = (() => {
  // Звенья по умолчанию (ТЗ §10.7, предложение; состав — комбинируется): юркое, охрана, тяжёлое дальнее, скоростное дальнее.
  const WINGS = [
    ['Истребитель Юркий', 'Истребитель Юркий', 'Перехватчик Юркий'],
    ['Штурмовик Охраны', 'Ракетный Сторож', 'Ракетный Сторож'],
    ['Щитоносец Дальний', 'Лучевой Рейдер', 'Лучевой Рейдер'],
    ['Щитоносец Скоростной', 'Лучевой Рейдер Скоростной', 'Ракетный Сторож'],
  ];
  // Звенья по типу оружия (слово пользователя 2026-12-26: «делай тесты так, что у тебя есть ракетные звенья, лазерные и кинетические»; ангарное
  // звено — этап 10: сборок с ангаром и вылета аппаратов ещё нет).
  const WINGS_TYPED = [
    ['Ракетный Сторож', 'Ракетный Сторож', 'Ракетный Сторож'],
    ['Лучевой Рейдер Скоростной', 'Лучевой Рейдер Скоростной', 'Лучевой Рейдер Скоростной'],
    ['Щитоносец Скоростной', 'Штурмовик Охраны', 'Штурмовик Охраны'],
  ];
  // ДОПУЩЕНИЯ расстановки: флоты — на 1,5 дальности самого дальнобойного орудия (не дальше 0,8 радиуса системы), звенья — в линию поперёк
  // оси боя с шагом WING_GAP ± разброс, корабли звена — клином: ведущий впереди, ведомые сзади-сбоку на SLOT корпусов.
  const PLACE = { IN: 0.8, SEP_K: 2, WAVE_K: 1.1, SEP_MAX: 0.8, WING_GAP: 200, WING_JIT: 0.35, SLOT: 8, HEAD_JIT: 0.15 };
  const TAU = Math.PI * 2;
  // rng боя: hashSeed берёт только числа — зерно и соли смешиваются FNV-1a по 32-битным словам
  const rnd = (...parts) => mulberry32(hashSeed(parts.reduce((h, x) => Math.imul(h ^ (x >>> 0), 16777619) >>> 0, 2166136261)));
  const ang = a => Math.atan2(Math.sin(a), Math.cos(a));
  // Случай боя: тот же ряд, что mulberry32 (gen.js), но состояние — числом в самом бою (B.rs), иначе снимок (save) его не вернёт
  function rngOf(B, ...parts) { B.rs = hashSeed(parts.reduce((h, x) => Math.imul(h ^ (x >>> 0), 16777619) >>> 0, 2166136261)) | 0;
    B.rng = () => { const v = mulberry32(B.rs)(); B.rs = (B.rs + 0x6D2B79F5) | 0; return v; }; }

  // Звезда боя — с полем астероидов («настоящая система с планетами и полями астероидов как препятствиями»); перебор от зерна.
  function pickStar(gal, r) {
    const S = gal.real || gal.stars, n = S.length;   // только звёзды — точки интереса не сдвигают выбор (отпечаток боя)
    for (let i = 0; i < 400; i++) { const s = S[Math.floor(r() * n)], sys = generateSystem(s); if (sys.planets.some(p => p.type === 'asteroid' && p.sectors)) return { star: s, sys }; }
    const s = S[0]; return { star: s, sys: generateSystem(s) };
  }
  function makeShip(B, name, side, wing, slot, tbl) {
    const D = findDesign(name);
    if (!D || D.name !== name) throw new Error('нет сборки «' + name + '»');
    const st = shipStats(D, designFuel(D)), tot = tbl ? shipTotals(tbl, D, 1, null, 1, 1) : null;
    const mass = (tot && tot.mass) || st.mass || 0, len = Scene3D.hullLen(D);
    const decks = Colony.deckDurs({ design: name }).map(x => { const [r, c] = x.key.split(':').map(Number); return Object.assign(x, { r, c, sector: deckSector(r, c), dmg: 0 }); });
    const shields = shieldMounts(D).map(h => Object.assign(h, { charge: h.cap }));   // общее правило щитов (ships.js)
    return { ECM, ecmParts,
      id: B.ships.length + 1, side, wing, slot, design: name, D,
      x: 0, y: 0, vx: 0, vy: 0, heading: 0, wTurn: 0, h: Scene3D.shipHeight(D), dodge: 0, len, r: len / 2,
      accel: st.accel || 0, mass, turnW: turnRateOf(st.accel || 0), turnSpin: turnSpinOf(mass), maxSpeed: SHIP_LIGHT,
      decks, shields, guns: gunMounts(D).map(g => Object.assign(g, { ready: 0, aim: 0 })), radarR: radarRange(Math.max(1, ...designPlaced(D).filter(p => p.key === 'radar').map(p => p.tier))),
      ...ecmParts(D, tbl),
      order: { kind: 'hold' }, dead: false, fled: false, stats: { thrustSec: 0 },
      // боеприпасы: «Оружие» уровня орудия — AMMO_PRESSES нажатий на орудие, энергоблоки — ракетам (подгонка запаса — этап 6)
      ammo: gunMounts(D).reduce((a, g) => { const k = 'weapon' + g.tier; a[k] = (a[k] || 0) + AMMO_PRESSES * (GUN_AMMO[g.key] || 0); if (GUN_CELL[g.key]) a['energy' + g.tier] = (a['energy' + g.tier] || 0) + AMMO_PRESSES * GUN_CELL[g.key]; return a; }, {}),
      enSupply: tot ? tot.energySupply : 0, tot, tbl,
    };
  }

  // Создать бой. opt: { seed, gseed, tbl, wings? } — wings: состав звеньев (одинаковый у сторон).
  // СТЫЧКА В ИГРЕ (слова пользователя 2026-12-27: «вшивай бой в игру»; противник — «корабли NPC по выбору»): бой из заданных кораблей в настоящей системе
  // игры. opt: { sys, star, tbl, seed, ships: [{ key, design, side, x, y, vx, vy, heading, h, ext, deckDmg, ammo, wing }] }. ext — корабль игрока: ядро его не
  // двигает (положение, скорость и курс ставит игра каждый шаг), ИИ им не правит, орудия стреляют только по запросу игры (s.fireReq) и с его боезапасом
  // (s.ammo — трюм игрока). Прочность — из сохранения (deckDmg), разрушенные палубы — сразу без модулей. Корабли NPC — звеньями по wing (до 3), под ИИ боя.
  function skirmish(opt) {
    const seed = opt.seed || 1;
    // t0 — время боя от общего времени системы (бой в живой системе на сервере: потоки и камни — там же, где на карте; ТЗ §11.6)
    const B = { seed, star: opt.star, sys: opt.sys, t: opt.t0 || 0, activeT0: null, ships: [], wings: [], shots: [], fx: [], pend: [], debris: [], broken: opt.broken || new Map(),
      over: false, ai: true, log: [], skirmish: true, center: { x: 0, y: 0 }, axis: { x: 1, y: 0 }, sep: 0, wingOf: {} };
    rngOf(B, 0xD4A6, seed);
    for (const e of opt.ships) addEntry(B, e, opt.tbl);
    spawnCraft(B);
    // граница «ушёл из системы» — не ближе самого дальнего участника с запасом: станции торговцев стоят у края, их корабли иначе «уходили» сразу
    B.edgeR = Math.max(opt.sys.radius, ...B.ships.map(x => Math.hypot(x.x, x.y))) * 1.15;
    return B;
  }
  // ВСТУПИТЬ В ИДУЩИЙ БОЙ (бой в живой системе: другой игрок открыл огонь, к бою добавились корабли NPC): те же записи, что у skirmish; аппараты — только
  // у новых носителей; ответ — новые корабли.
  function join(B, list, tbl) {
    const n0 = B.ships.length; for (const e of list) addEntry(B, e, tbl); spawnCraft(B, n0);
    B.edgeR = Math.max(B.edgeR || 0, ...B.ships.slice(n0).map(x => Math.hypot(x.x, x.y) * 1.15)); B.over = false;
    return B.ships.slice(n0);
  }
  function anchor(B, s, dt) {
    const t = B.t + dt + s.off, b = sysBody(B.sys, s.body), p = b && bodyPos(B.sys, b, t);
    if (p) { s.x = p.x; s.y = p.y; } s.vx = s.vy = 0; s.wTurn = STATION_SPIN; s.heading = ang(stationRot(s.body, t)); s.thrust = false;
  }
  function addEntry(B, e, tbl) {
    const wingOf = B.wingOf || (B.wingOf = {}); {
      let W = null;
      if (!e.ext) { const k = e.side + ':' + (e.wing || e.key); W = wingOf[k]; if (!W || W.ships.length >= 3) { W = wingOf[k] = { id: B.wings.length + 1, side: e.side, ships: [] }; B.wings.push(W); } }
      const s = makeShip(B, e.design, e.side, W ? W.id : 0, W ? W.ships.length : 0, tbl);
      Object.assign(s, { key: e.key, ext: !!e.ext, x: e.x, y: e.y, vx: e.vx || 0, vy: e.vy || 0, heading: e.heading || 0 });
      if (e.h != null) s.h = e.h;
      if (e.ammo) s.ammo = Object.assign({}, e.ammo);
      if (e.deckDmg) { for (const d of s.decks) { d.dmg = Math.min(d.dur, e.deckDmg[d.key] || 0); if (d.dur > 0 && d.dmg >= d.dur - 1e-6) d.dead = true; } refit(s); }
      // СТАНЦИЯ: место и поворот — по общему времени системы (stationRot, bodyPos), как на карте; секторы орудий и щитов крутятся вместе с ней.
      // off — разница часов боя и системы (бой страницы идёт со своего нуля, бой сервера — по общим часам)
      if (s.D.station && e.body != null) { s.body = e.body; s.off = (e.sysT != null ? e.sysT : B.t) - B.t; anchor(B, s, 0); }
      s.waveR = waveROf(s.D);
      B.ships.push(s); if (W) W.ships.push(s.id);
      return s;
    }
  }
  function create(opt = {}) {
    const seed = opt.seed != null ? opt.seed : Math.floor(Math.random() * 1e9), r = rnd(0xB471, seed);
    // opt.sys/opt.star — бой в заданной системе (боевая комната на карте системы: настоящая звезда галактики игры)
    const { star, sys } = opt.sys ? { star: opt.star, sys: opt.sys } : pickStar(generateGalaxy(opt.gseed != null ? opt.gseed : 1), r);
    const B = { seed, star, sys, t: 0, activeT0: null, ships: [], wings: [], shots: [], fx: [], pend: [], debris: [], broken: new Map(), over: false, ai: !!opt.ai, log: [] }; rngOf(B, 0xD4A6, seed);
    const wings = opt.wings || WINGS, wingsB = opt.wingsB || wings;            // wingsB — свой состав у стороны Б (иначе зеркально)
    // ось боя и центр: у поля астероидов, если оно есть
    const field = sys.planets.find(p => p.type === 'asteroid' && p.sectors), a0 = r() * TAU;
    const cR = field ? field.a : sys.radius * 0.3; let cx = Math.cos(a0) * cR, cy = Math.sin(a0) * cR;
    const ax = r() * TAU, ux = Math.cos(ax), uy = Math.sin(ax), px = -uy, py = ux;
    // дальность сборки для расстановки — наибольшая из орудий, у носителя — ещё и радар (радиус работы аппаратов)
    const reachOf = D => Math.max(0, ...gunMounts(D).map(g => g.range), designPlaced(D).some(p => p.key === 'hangar') ? radarRange(Math.max(1, ...designPlaced(D).filter(p => p.key === 'radar').map(p => p.tier))) : 0);
    const reach = Math.max(...wings.flat().concat(wingsB.flat()).map(n => reachOf(findDesign(n))));
    let sep = opt.sep || Math.min(reach * PLACE.SEP_K, sys.radius * PLACE.SEP_MAX * 2);   // opt.sep — начальная дистанция флотов (проверки)
    // оба флота — внутри PLACE.IN радиуса системы: не помещаются — центр боя сдвигается к звезде (иначе флот у дальнего поля стоял за краем)
    for (let k = 0; k < 40; k++) { const far = Math.max(Math.hypot(cx + ux * sep / 2, cy + uy * sep / 2), Math.hypot(cx - ux * sep / 2, cy - uy * sep / 2));
      if (far <= PLACE.IN * sys.radius) break; cx *= 0.9; cy *= 0.9; }
    B.center = { x: cx, y: cy }; B.axis = { x: ux, y: uy }; B.sep = sep;
    for (const side of [0, 1]) {
      const rs = rnd(0x51DE, seed, side), sgn = side ? 1 : -1;
      const WS = side ? wingsB : wings, order = WS.map((w, i) => i).sort(() => rs() - 0.5);            // свой порядок звеньев у каждой стороны
      // КОРАБЛИ С РЕАКТОРОМ — ПОДАЛЬШЕ ОТ СВОИХ С САМОГО НАЧАЛА (слово пользователя 2026-12-26: «корабли с реакторами пусть отходят от своих сразу»;
      // замер того дня: волна реактора 3 ур. в строю звена — 797 урона по своим против 529 всем оружием врагу): места в звене и шаг звеньев — не
      // ближе PLACE.WAVE_K радиуса волны (waveR) самого опасного реактора стороны; в бою то же держит расталкивание (avoid).
      const Dw = Math.max(0, ...WS.flat().map(n => waveROf(findDesign(n)))) * PLACE.WAVE_K;
      const gap = Math.max(PLACE.WING_GAP, 3 * Dw) * (1 + (rs() - 0.5) * PLACE.WING_JIT);
      order.forEach((wi, k) => {
        const lat = (k - (order.length - 1) / 2) * gap * (1 + (rs() - 0.5) * PLACE.WING_JIT), fwd = (rs() - 0.5) * gap * 0.6;
        const wx = cx + ux * (sgn * sep / 2 + -sgn * fwd) + px * lat, wy = cy + uy * (sgn * sep / 2 + -sgn * fwd) + py * lat;
        const face = Math.atan2(-sgn * uy, -sgn * ux) + (rs() - 0.5) * PLACE.HEAD_JIT;
        const W = { id: B.wings.length + 1, side, ships: [] }; B.wings.push(W);
        WS[wi].forEach((name, j) => {
          const s = makeShip(B, name, side, W.id, j, opt.tbl); s.waveR = waveROf(findDesign(name));
          const back = j ? -Math.max(PLACE.SLOT * s.len * 1.5, Dw) : 0, side2 = j ? (j === 1 ? -1 : 1) * Math.max(PLACE.SLOT * s.len, Dw) : 0;
          const hx = Math.cos(face), hy = Math.sin(face);
          s.x = wx + hx * back - hy * side2; s.y = wy + hy * back + hx * side2; s.heading = face;
          s.slotOff = { back, side: side2 };
          B.ships.push(s); W.ships.push(s.id);
        });
      });
    }
    spawnCraft(B);                                                              // аппараты ангаров (этап 10)
    return B;
  }
  const ship = (B, id) => B.ships[id - 1] || null;
  const alive = s => s && !s.dead && !s.fled && !s.docked;                    // аппарат в ангаре — вне боя
  // Приказы (этап 2 — простые; ИИ — этап 5): hold — стоять как есть; stop — погасить скорость; move — к точке {x, y} с торможением;
  // follow — держать место в строю ведущего {id} (смещение — слот звена) и его скорость.
  // wing: true у move — ведущий идёт с разгоном самого медленного в звене × WING_A (ТЗ §10.5: «скорость звена — по самому медленному»;
  // запас — ведомым на поправки строя, ДОПУЩЕНИЕ).
  const WING_A = 0.8;
  function order(B, id, o) {
    const s = ship(B, id); if (!s) return;
    s.order = Object.assign({}, o);
    if (o.kind === 'move' && o.wing) { const W = B.wings.find(w => w.id === s.wing); s.order.amax = WING_A * Math.min(...W.ships.map(i => ship(B, i)).filter(alive).map(x => x.accel)); }
  }

  // Рулёжка: нужная скорость → нос туда, куда нужна тяга, тяга вдоль носа при угле < 60° (cos²) — как у автопилота игры (system.js flightStep).
  function steer(s, wantVx, wantVy, dt, amax) {
    const A = Math.min(s.accel, amax || Infinity);
    if (s.av) { wantVx += s.av.x * AVOID_V * s.accel; wantVy += s.av.y * AVOID_V * s.accel; }   // ИИ: увод от соседей
    const dvx = wantVx - s.vx, dvy = wantVy - s.vy, need = Math.hypot(dvx, dvy);
    // по инерции нос — бортом к цели (ИИ, s.face), иначе — по скорости
    const want = need > A * dt * 0.5 ? Math.atan2(dvy, dvx) : null;
    // щит к лучам (shipThink): держим, если тянуть надо не дальше AI.SHIELD_ARC от него — тяга тогда вдоль носа × cos², иначе — по делу
    // РАЗВОРОТ ОРУДИЯМИ К ЦЕЛИ ГЛАВНЕЕ МАНЁВРА (режим 'cycle', shipThink): есть готовое орудие и цель в его дальности — нос по s.fireFace, тяга — только когда
    // нос близко к нужной (cos², как всегда); иначе — щит (s.shieldFace, в пределах AI.SHIELD_ARC от тяги) или тяга
    // у границы поля (s.edgeNow, stepShip) — нос по нужной тяге: разворот внутрь главнее разворота орудиями и щитом (иначе корабль тянул под углом и выходил за край)
    const head = s.edgeNow && want != null ? want : s.fireFace != null ? s.fireFace : s.shieldFace != null && (want == null || Math.abs(ang(want - s.shieldFace)) < AI.SHIELD_ARC) ? s.shieldFace
      : want != null ? want : s.face != null ? s.face : Math.hypot(s.vx, s.vy) > 1e-3 ? Math.atan2(s.vy, s.vx) : s.heading;
    turnStep(s, head, dt, s.turnW, s.turnSpin);
    const hx = Math.cos(s.heading), hy = Math.sin(s.heading), c = need > 1e-9 ? (dvx * hx + dvy * hy) / need : 0;
    if (c > 0.5 && need > 1e-6 && !s.noThrust) { const a = Math.min(need / dt, A * c * c); s.vx += hx * a * dt; s.vy += hy * a * dt; s.stats.thrustSec += dt; s.thrust = true; }
    else s.thrust = false;
  }
  const AVOID_V = 3;                                                           // ДОПУЩЕНИЕ: увод от соседа — до 3 с разгона
  function stepShip(B, s, dt) {
    if (s.body != null) { anchor(B, s, dt); return; }                           // станция крутится сама, приказов движения нет
    if (s.ext) return;                                                          // корабль игрока в стычке — движет игра
    s.av = B.ai ? avoid(B, s) : null;
    s.noThrust = (s.holdThrust || 0) > B.t;                                     // тяга снята: копим энергию на выстрел (fire)
    if (s.noThrust) stat(s, 'thrustCutSec', dt);
    let o = s.order || { kind: 'hold' };
    // ГРАНИЦА ПОЛЯ (слово пользователя 2026-12-28: «в боевой комнате корабли вылетают за её пределы»; замер: отходящие лучевые по инерции доходили до 0,95
    // радиуса системы, кинетика в погоне — до края, и ядро снимало её с боя «вынесло»): корабль под ИИ (не отходящий) дальше AI.KEEP_IN радиуса системы,
    // удаляющийся от центра, — разворачивается внутрь (точка на 0,75 его расстояния от звезды)
    // с тормозным путём: срабатывает, когда расстояние плюс путь гашения радиальной скорости (разгон × 0,7) и путь за разворот на 180° выходит за этот радиус
    s.edgeNow = false;
    if (B.ai && s.mode !== 'flee' && !s.craft) { const r = Math.hypot(s.x, s.y) || 1, vr = (s.x * s.vx + s.y * s.vy) / r;
      if (vr > 0 && r + vr * vr / (2 * Math.max(1e-6, s.accel * 0.7)) + vr * Math.PI / Math.max(0.1, s.turnW || 1) > AI.KEEP_IN * B.sys.radius) { o = { kind: 'move', x: s.x * 0.75, y: s.y * 0.75 }; s.edgeNow = true; stat(s, 'edgeSec', dt); } }
    const vx0 = s.vx, vy0 = s.vy;
    if (o.kind === 'stop') steer(s, 0, 0, dt);
    else if (o.kind === 'move') {
      const dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy);
      const A = Math.min(s.accel, o.amax || Infinity), v = Math.min(o.vmax || s.maxSpeed, Math.sqrt(2 * A * AP_BRAKE * Math.max(0, d - s.r)));
      steer(s, d > 1e-6 ? dx / d * v : 0, d > 1e-6 ? dy / d * v : 0, dt, A);
    } else if (o.kind === 'follow') {
      const L = ship(B, o.id);
      if (!alive(L)) steer(s, 0, 0, dt);
      else {
        // строй — по курсу звена (скорость ведущего), а не по его носу: на торможении ведущий разворачивается кормой вперёд, и места
        // ведомых, привязанные к носу, перескакивали бы вперёд; почти стоит — по носу.
        const lv = Math.hypot(L.vx, L.vy), cA = lv > L.accel * 0.5 ? Math.atan2(L.vy, L.vx) : L.heading;
        const hx = Math.cos(cA), hy = Math.sin(cA), off = s.slotOff || { back: 0, side: 0 };
        const tx = L.x + hx * off.back - hy * off.side, ty = L.y + hy * off.back + hx * off.side;
        const dx = tx - s.x, dy = ty - s.y, d = Math.hypot(dx, dy);
        const v = Math.sqrt(2 * s.accel * AP_BRAKE * d);                       // догнать место и идти с ведущим
        steer(s, L.vx + (d > 1e-6 ? dx / d * v : 0), L.vy + (d > 1e-6 ? dy / d * v : 0), dt);
      }
    } else s.thrust = false;                                                     // hold — дрейф по инерции
    const v = Math.hypot(s.vx, s.vy); if (v > s.maxSpeed) { s.vx *= s.maxSpeed / v; s.vy *= s.maxSpeed / v; }
    if (!s.craft) turnLoss(s, vx0, vy0);                                        // смена курса стоит скорости (ships.js)
    s.px = s.x; s.py = s.y;                                                     // место до шага — для столкновений по пути
    s.x += s.vx * dt; s.y += s.vy * dt;
  }
  // ==================== ЭТАП 3: ОРУЖИЕ И УРОН (ТЗ §10.2–10.3) ====================
  // Все числа — правила игры из data.js/components.js (GUN_ANIM, gunDamage, gunRange, gunSpeed, GUN_TURN, GUN_SPREAD, GUN_ELEV, MISSILE_TURN,
  // MISSILE_FUSE, missileLaunch/missileSteer, missileHp, missileAccel, GUN_RULES/falloff, leadPoint, GUN_AMMO/GUN_CELL). Своё у ядра — только геометрия
  // попадания (шар корпуса, сплюснутый по высоте — HULL_FLAT) и запас боеприпасов на старте (AMMO_PRESSES — подгоняется на этапе 6).
  const HULL_FLAT = 0.5, MIS_R = 0.8, AMMO_PRESSES = 60, SHELL_LIFE = 4;
  // ПОЛЯ И ПОТОКИ НА ПУТИ ВЫСТРЕЛА (слова пользователя 2026-12-26: «ракеты могут врезаться в астероиды, так же астероиды могут мешать попаданию
  // лучами и кинетикой, от лучей они не рушатся, кинетика их может уничтожать»; «частиц потоки так же наносят урон ракете, как и кораблю»; «на
  // кинетику поток частиц влияет случайно детонацией части снарядов кинетических от плотности потока, на лучи поток частиц никак не действует»):
  //   камни полей мешают только лучам (слова пользователя 2026-12-26: «камни на пути огня почти не попадают… тогда вообще исключи их, чтоб не
  //   тратить зря вычисления», «камни останутся только для лучей»): луч обрывается на первом камне линии, камень цел (Scene3D.rockOnSeg);
  //   поток — ракета теряет здоровье с уроном потока в секунду (Streams.DPS по плотности), снаряд кинетики детонирует с вероятностью
  //   1 − e^(−путь × плотность ÷ заложенная ÷ SHELL_MFP) за шаг (SHELL_MFP — средний пробег при заложенной плотности, ДОПУЩЕНИЕ).
  //   Плотность и течение — поток как один объект (Streams.density / Streams.flow по месту в ленте, без частиц; слово пользователя 2026-12-30), в круге
  //   той же площади, что прежняя клетка сетки STREAM_CELL ед.
  const SHELL_MFP = 400, STREAM_CELL = 30, STREAM_R = STREAM_CELL / Math.sqrt(Math.PI);
  // рамки лент на мгновение B.t (Streams.boxes): вне рамки поток точно не бьёт — без поиска места в ленте; результат тот же до бита
  const sbox = B => B.sbT === B.t ? B.sb : (B.sbT = B.t, B.sb = Streams.boxes(B.sys.streams, B.t, STREAM_R));
  const streamFlow = (B, x, y) => { const F = Streams.flow(B.sys.streams, B.t, x, y, STREAM_R, sbox(B)); return F.n > 0 ? { x: F.vx, y: F.vy } : null; };
  const streamRatio = (B, x, y) => Streams.density(B.sys.streams, B.t, x, y, STREAM_R, sbox(B)) / Streams.DENSITY;
  // ВСПЫШКИ ДЛЯ ЭКРАНА (слово пользователя: «анимацию детонации кинетических зарядов не забудь»; «анимация взрыва и прямого попадания должна
  // отличаться… цветом или видом»): hitShell — прямое попадание снаряда (белая искра), flak — неконтактный подрыв (оранжево-серое облачко с
  // кольцом осколков), hitMissile — прямое попадание ракеты (белая вспышка в корпусе и разлёт обломков, без огненного шара), boom — ракета
  // рвётся рядом или сбита (огненный шар), pop — снаряд рвётся в потоке, beamRock — луч упёрся в камень. Экран комнаты (этап 7) рисует их; живут 2 с.
  function fx2(B, o) { o.t = B.t; B.fx.push(o); if (B.fx.length > 400) B.fx = B.fx.filter(f => B.t - f.t < 2); }
  function fx(B, kind, x, y, h) { B.fx.push({ kind, x, y, h, t: B.t }); if (B.fx.length > 400) B.fx = B.fx.filter(f => B.t - f.t < 2); }
  // Палуба → сектор по стороне, откуда пришёл удар: угол прихода от носа (+X), шесть секторов по 60° (ships.js SECTOR_NAMES):
  // 0 нос, 1–2 правый борт (носовой, кормовой), 3 корма, 4–5 левый борт (кормовой, носовой). Правый борт — +y в осях корабля (строки 3–4 сетки).
  // Сторона без палуб по форме корабля — удар принимают соседние секторы, ближе к стороне удара.
  function effSector(s, sec) {
    for (const s2 of [sec, (sec + 1) % 6, (sec + 5) % 6, (sec + 2) % 6, (sec + 4) % 6, (sec + 3) % 6]) if (s.decks.some(d => d.sector === s2 && d.dur > 0)) return s2;
    return sec;
  }
  function sectorFrom(s, fx, fy) {
    const a = ang(Math.atan2(fy - s.y, fx - s.x) - s.heading), d = a * 180 / Math.PI;
    if (Math.abs(d) <= 30) return 0;
    if (d > 30 && d <= 90) return 1; if (d > 90 && d <= 150) return 2;
    if (d < -30 && d >= -90) return 5; if (d < -90 && d >= -150) return 4;
    return 3;
  }
  // Пересобрать возможности корабля после разрушения палуб: модули разрушенной палубы выключены (как shipDesign в игре).
  // ===== РЭБ (слова пользователя 2026-12-31, ТЗ §7.5) =====
  // «В режиме огня РЭБ глушит системы других кораблей в радиусе 50 % своего радара (РЭБ в режиме ПВО срабатывает как анти-РЭБ); 1 РЭБ — 1 модуль»;
  // «1 уровня глушит двигатель, снижая тягу на 50 %; 2 уровня — орудия, перезарядка +50 % за каждую РЭБ; 3 уровня — радар: дальность −20 % на каждый
  // модуль РЭБ, но не более 80 %, что снижает радиус наведения ракет и дальность аппаратов»; «глушится выделенная цель при ручном режиме и цель, от которой
  // пришло больше урона, в авторежиме»; «воздействие оказывается лишь на 1 модуль 1 РЭБ, а не на все модули заданного типа». Ответы пользователя: двигатель
  // ×0,5 за каждый РЭБ на нём; уровень — только своё; ПВО — глушит один чужой модуль РЭБ. Режим — s.gunMode['ecm:i'] (как у орудий: auto / manual / aa /
  // off; у NPC — auto). Несколько РЭБ на одну цель расходятся по разным её модулям, лишние ложатся на уже заглушённые. Полной невидимости нет: радар не
  // ниже 20 % (ECM.RADAR_MIN), тяга никогда не ноль. Пересчёт каждый шаг; в бою без РЭБ шаг ничего не меняет.
  const ECM = { R_K: 0.5, ENG_K: 0.5, GUN_K: 0.5, RADAR_K: 0.2, RADAR_MIN: 0.2, STAND: 0.9 };   // STAND — доля радиуса подавления, на которой держится корабль радиоподавления (ДОПУЩЕНИЕ)
  function ecmParts(D, tbl) {
    const P = designPlaced(D), th = t => { try { return (tbl && partParam(tbl, 'engine', 'thrust', t)) || t; } catch (_) { return t; } };
    return { engines: P.filter(m => m.key === 'engine').map(m => ({ tier: m.tier, deck: m.deck, w: th(m.tier) })),
      radars: P.filter(m => m.key === 'radar').map(m => ({ tier: m.tier, deck: m.deck })),
      ecms: P.filter(m => m.key === 'ecm').map((m, i) => ({ id: 'ecm:' + i, tier: m.tier, deck: m.deck })) };
  }
  // радиус РЭБ — 50 % ЦЕЛОГО радара (живые модули без глушения): иначе заглушённый радар запирал бы и ответный анти-РЭБ
  const ecmRadar = o => { const L = (o.radars || []).filter(q => !q.dead); return L.length ? Math.max(...L.map(q => radarRange(q.tier))) : (o.radarBase != null ? o.radarBase : o.radarR || 0); };
  const ecmShip = o => { const e = (o.ecms || []).filter(x => !x.dead).length; return e > 0 && e > o.guns.filter(g => !g.dead).length; };
  const jamK = (s, g) => 1 + ECM.GUN_K * ((s.jam && s.jam.gun[g.id]) || 0);
  const ecmMode = (s, e) => (s.ext && s.gunMode && s.gunMode[e.id]) || 'auto';
  // наименее заглушённый живой модуль списка (ключ — номер или id)
  function leastJam(L, J, key) { let best = null, bn = Infinity; L.forEach((m, i) => { if (m.dead) return; const k = key(m, i), n = J[k] || 0; if (n < bn) { bn = n; best = k; } }); return best; }
  function ecmTarget(B, s, R, mode, need) {
    const foes = B.ships.filter(o => alive(o) && !o.craft && o.side !== s.side && Math.hypot(o.x - s.x, o.y - s.y) <= R && need(o));
    if (!foes.length) return null;
    if (mode === 'manual') { const id = s.manualAim && B.t <= s.manualAim.until ? s.manualAim.id : (s.prio && s.prio[0]) || s.target; return foes.find(o => o.id === id) || null; }
    // авторежим: кто больше всех бил по этому кораблю; по нему не били — кто больше всех бил по его стороне (корабль поддержки помогает союзникам)
    const D = s.dmgBy || {}; let best = null, bd = 0; for (const o of foes) if ((D[o.id] || 0) > bd) { bd = D[o.id]; best = o; }
    if (!best) for (const o of foes) { let v = 0; for (const x of B.ships) if (x.side === s.side && x.dmgBy) v += x.dmgBy[o.id] || 0; if (v > bd) { bd = v; best = o; } }
    return best || foes.reduce((a, o) => !a || Math.hypot(o.x - s.x, o.y - s.y) < Math.hypot(a.x - s.x, a.y - s.y) ? o : a, null);   // урона ещё не было — ближайший
  }
  function ecmStep(B) {
    if (B.noEcm) return; if (B.noEcm == null) { B.noEcm = !B.ships.some(x => x.ecms && x.ecms.length); if (B.noEcm) return; }
    const L = B.ships.filter(o => alive(o) && !o.craft); B.ecmLinks = [];   // связи РЭБ этого шага — для рисунка (радиолуч, всполохи у цели); tier 0 — анти-РЭБ
    for (const o of L) { o.jam = { eng: {}, gun: {}, radar: {}, ecm: {} }; if (o.radarBase == null) { o.radarBase = o.radarR; for (const g of o.guns) g.range0 = g.range; } }
    const live = (o, e) => !e.dead && !o.jam.ecm[e.id];
    // 1) ПВО — анти-РЭБ: гасит один модуль РЭБ врага в радиусе (не в ПВО и ещё не погашенный)
    for (const o of L) for (const e of o.ecms || []) { if (e.dead || ecmMode(o, e) !== 'aa') continue;
      const R = ECM.R_K * ecmRadar(o), T = ecmTarget(B, o, R, 'auto', x => (x.ecms || []).some(f => live(x, f) && ecmMode(x, f) !== 'aa' && ecmMode(x, f) !== 'off')); if (!T) continue;
      const f = T.ecms.find(f => live(T, f) && ecmMode(T, f) !== 'aa' && ecmMode(T, f) !== 'off'); if (f) { T.jam.ecm[f.id] = 1; B.ecmLinks.push({ from: o.id, to: T.id, tier: 0 }); } }
    // 2) огонь: один модуль цели своего уровня — двигатель, орудие или радар
    for (const o of L) for (const e of o.ecms || []) { const m = ecmMode(o, e); if (!live(o, e) || m === 'aa' || m === 'off') continue;
      const R = ECM.R_K * ecmRadar(o);
      const has = x => e.tier === 1 ? x.engines.some(q => !q.dead) : e.tier === 2 ? x.guns.some(g => !g.dead) : x.radars.some(q => !q.dead);
      const T = ecmTarget(B, o, R, m, has); if (!T) continue;
      if (e.tier === 1) { const k = leastJam(T.engines, T.jam.eng, (q, i) => i); if (k != null) T.jam.eng[k] = (T.jam.eng[k] || 0) + 1; }
      else if (e.tier === 2) { const k = leastJam(T.guns, T.jam.gun, g => g.id); if (k != null) T.jam.gun[k] = (T.jam.gun[k] || 0) + 1; }
      else { const k = leastJam(T.radars, T.jam.radar, (q, i) => i); if (k != null) T.jam.radar[k] = (T.jam.radar[k] || 0) + 1; }
      stat(o, 'ecmJam'); B.ecmLinks.push({ from: o.id, to: T.id, tier: e.tier }); }
    // 3) итог: тяга — доля тяги двигателей с ×0,5 за каждый РЭБ на двигателе; радар — лучший модуль с −20 % за РЭБ, не ниже 20 %; ракеты — не дальше радара
    for (const o of L) {
      const W = o.engines.filter(q => !q.dead), wS = W.reduce((a, q) => a + q.w, 0);
      const k = wS > 0 ? o.engines.reduce((a, q, i) => a + (q.dead ? 0 : q.w * Math.pow(ECM.ENG_K, o.jam.eng[i] || 0)), 0) / wS : 1;
      if (o.accel0 == null) o.accel0 = o.accel;
      o.accel = o.accel0 * k; o.turnW = turnRateOf(o.accel);
      const RL = o.radars.filter(q => !q.dead);
      o.radarR = RL.length ? Math.max(...o.radars.map((q, i) => q.dead ? 0 : radarRange(q.tier) * Math.max(ECM.RADAR_MIN, 1 - ECM.RADAR_K * (o.jam.radar[i] || 0)))) : o.radarBase;
      for (const g of o.guns) if (g.key === 'gun_missile') g.range = Math.min(g.range0, o.radarR || g.range0);
    }
  }
  function refit(s) {
    if (s.craft) return;                                                        // у аппарата одна палуба — разрушена, и он погиб
    const gone = new Set(s.decks.filter(d => d.dead).map(d => d.r + ':' + d.c));
    const D = Object.assign({}, s.D, { decks: s.D.decks.map(dk => gone.has(dk[0] + ':' + dk[1]) ? [dk[0], dk[1], []] : dk) });
    const st = shipStats(D, designFuel(D));
    s.accel = st.accel || 0; s.turnW = turnRateOf(s.accel); s.accel0 = s.accel;
    for (const L of [s.engines, s.radars, s.ecms]) for (const m of L || []) if (gone.has(m.deck[0] + ':' + m.deck[1])) m.dead = true;
    if (s.tbl) s.tot = shipTotals(s.tbl, D, 1, null, 1, 1);                     // выработка и потребление — без разрушенных палуб
    for (const g of s.guns) if (gone.has(g.deck[0] + ':' + g.deck[1])) g.dead = true;
    for (const h of s.shields) if (gone.has(h.deck)) { h.dead = true; h.charge = 0; }
  }
  // РАКЕТА ВБЛИЗИ НЕ ЭФФЕКТИВНА (слово пользователя 2026-12-26: «ракеты вблизи могут быть не эффективны, так как могут не успеть навестись на
  // цель и довернуть нужный угол, это надо учитывать при выстреле, хотя никто не мешает им развернуться»): не пускаем ближе пути, который ракета
  // пролетит, пока доворачивает нос со стартовой дуги (дуга ÷ MISSILE_TURN). Пущенная — может развернуться.
  // Ближе — не пускаем: ракета доворачивает со стартовой дуги на скорости пуска (разгон — только когда курс лёг на цель), дуга — по дальности
  // (MISSILE_ARC_FULL/MISSILE_ARC_MIN); запрет — где путь на развороте ещё больше расстояния до цели. Наименьшая дуга даёт предел снизу.
  const MMIN = {};   // missileMin — чистая функция уровня: запоминаем (замер нагрузки 2026-12-30: 4 % боя на 72 корабля)
  const missileMin = tier => MMIN[tier] != null ? MMIN[tier] : (MMIN[tier] = missileMin0(tier));
  const missileMin0 = tier => { const A = GUN_ANIM.gun_missile, lv = missileLaunchV(tier), w = MISSILE_TURN[tier - 1];
    let d = lv * A.arc / w; for (let i = 0; i < 20; i++) d = 2 * lv * A.arc * Math.max(MISSILE_ARC_MIN, Math.min(1, d / MISSILE_ARC_FULL)) / w; return d; };   // ×2 — запас на доворот (замер: на 300 ед. попадала четверть)
  const distBand = d => d < 100 ? 0 : d < 250 ? 1 : d < 500 ? 2 : d < 1000 ? 3 : 4;   // полосы дальности для учёта: <100, <250, <500, <1000, дальше
  const stat = (s, k, v = 1) => { s.stats[k] = (s.stats[k] || 0) + v; };
  const statW = (s, gun, k, v = 1) => { const W = s.stats.w = s.stats.w || {}; const x = W[gun] = W[gun] || {}; x[k] = (x[k] || 0) + v; };
  // Урон кораблю. kind: 'shell' | 'missile' (прямое попадание) | 'beam' | 'blast' (взрыв ракеты рядом) | 'wave' (волна взрыва реактора — поровну
  // на все палубы сектора) | 'impact' (столкновение) | 'rock' | 'stream'. Щит гасит beam, blast, wave и stream (SHIELD_KINDS, shieldTake —
  // ships.js): щиты, прикрывающие сектор удара, делят урон поровну (севший — не в счёт), сверх их заряда урон пропадает (ТЗ §10.3).
  // Принятый щитом удар — вспышка 'shield' для экрана: светится кромка полукруга щита, ярче всего в стороне удара, к концам дуги — слабее.
  // Палуба — случайная целая в секторе, излишек — на другие целые палубы сектора, целых нет — в цитадель. Возврат — что вышло.
  function damage(B, s, dmg, fx, fy, kind, by, gun) {
    B.dmgN = (B.dmgN || 0) + 1;                                                 // урон мог убить — выбор цели орудий (gunTarget) заново
    if (!alive(s) || !(dmg > 0)) return { taken: 0 };
    // аппарат уклоняется от луча (CRAFT_KIND[уровень].evade): малая быстрая цель — луч может её не поймать
    if (s.craft && kind === 'beam' && B.rng() < CRAFT_KIND[s.craft.type].evade) { stat(s, 'evaded'); if (by) statW(by, gun || 'gun_energy', 'craftEvade'); return { taken: 0, evaded: true }; }
    if (B.activeT0 == null && by && by.side !== s.side) B.activeT0 = B.t;   // активная фаза — с первого урона от противника
    s.hitT = B.t;
    const sec = sectorFrom(s, fx, fy), own = by && by.side === s.side;
    if (SHIELD_KINDS.has(kind)) {
      const r = shieldTake(s.shieldOn === false ? [] : s.shields, sec, dmg);
      if (r.hit.length) {
        stat(s, 'shieldAbsorb', r.took); if (by) { stat(by, 'dmgShield', r.took); if (gun) statW(by, gun, 'dmgSh', r.took); if (kind === 'beam') stat(s, 'beamBlocked'); }
        const P = shooterPos(s), a = Math.atan2(fy - s.y, fx - s.x);
        for (const h of r.hit) { fx2(B, { kind: 'shield', ship: s.id, x: P.x, y: P.y, h: P.h, a, mid: s.heading + h.mid, span: Math.PI / 2, R: s.len * 0.8, k: Math.min(1, r.took / r.hit.length / h.cap * 4 + 0.2) }); }
        if (!(r.left > 1e-9)) return { taken: 0, blocked: true, sec };
        dmg = r.left; var pierced = true; stat(s, 'shieldPierced'); if (by && gun) statW(by, gun, 'shieldPierce');   // щит пробит: остаток — в палубы
      }
    }
    let left = dmg;
    const pick = L => L[Math.floor(B.rng() * L.length)];
    // сторона без палуб по форме корабля (не разрушенных — их нет вовсе): удар принимают соседние секторы, ближе к стороне удара; цитадель —
    // только когда целых палуб в секторе нет, потому что их разрушили (слово пользователя: «целых палуб в секторе нет — в цитадель»)
    const eff = effSector(s, sec);
    let pool = s.decks.filter(d => !d.dead && d.sector === eff && d.dur > 0);
    const hit = (d, cap = Infinity) => { const t = Math.min(d.dur - d.dmg, left, cap); d.dmg += t; left -= t; if (d.dmg >= d.dur - 1e-9 && !d.dead) { d.dead = true; B.pend.push({ s, d }); B.log.push({ t: B.t, ev: 'deck', ship: s.id, deck: d.key, by: by && by.id }); } };
    if (kind === 'wave' && pool.length) { const per = dmg / pool.length; for (const d of pool.slice()) hit(d, per); left = Math.max(0, left); pool = [] }   // волна — поровну на все палубы сектора
    // ВНЕШНИЕ ПАЛУБЫ — ПЕРВЫМИ (слово пользователя 2026-12-30: «крайние палубы сектора поражаются в первую очередь, а внутренние уже потом, чтоб игрок мог
    // прикрывать реактор на больших кораблях иными палубами, бронируя их»): удар принимает целая палуба сектора, самая вынесенная в сторону удара от центра
    // сетки (x = столбец − 3 — к носу, y = ряд − 2 — к правому борту); равные в пределах полклетки — наугад; внутренние — только когда внешние разрушены.
    const ua = Math.atan2(fy - s.y, fx - s.x) - s.heading, ux = Math.cos(ua), uy = Math.sin(ua), outw = d => (d.c - 3) * ux + (d.r - 2) * uy;
    const outer = L => { const m = Math.max(...L.map(outw)); return L.filter(d => outw(d) >= m - 0.5); };
    while (left > 1e-9 && pool.length) { const d = pick(outer(pool)); hit(d); pool = pool.filter(x => !x.dead); }
    if (left > 1e-9) { const c = s.decks.find(d => d.sector === CITADEL_SECTOR && !d.dead); if (c) hit(c); }
    const taken = dmg - Math.max(0, left);
    // УЧЁТ: урон по кораблям и урон по аппаратам — РАЗДЕЛЬНО (слово пользователя 2026-12-26: «урон по аппаратам не считай, нужен лишь урон по
    // кораблям, по аппаратам нужно отдельно считать, не смешивая»): по аппарату — dmgToCraft / statW dmgCraft, в dmgDecks и statW dmg не идёт
    const vsCraft = s.craft && by && !own;
    if (vsCraft) { stat(by, 'dmgToCraft', taken); if (gun) statW(by, gun, 'dmgCraft', taken); }
    else if (by && by.craft && !own) stat(by, 'dmgToShip', taken);
    if (taken > 0) B.lastDmgT = B.t;
    if (taken > 0 && by && !own && !s.craft) { const src = by.craft ? by.craft.parent : by.id, M = s.dmgBy = s.dmgBy || {}; M[src] = (M[src] || 0) + taken; }   // цель РЭБ в авторежиме (ecmStep)
    stat(s, 'dmgTaken', taken); if (by && !vsCraft) { stat(by, own ? 'dmgFriendly' : 'dmgDecks', taken); if (gun) statW(by, gun, own ? 'ff' : 'dmg', taken); else if (own) stat(by, 'ff_' + kind, taken); }
    if (s.decks.some(d => d.dead && !d.counted)) { for (const d of s.decks) if (d.dead) d.counted = true; refit(s); }
    const cit = s.decks.find(d => d.sector === CITADEL_SECTOR);
    if ((cit && cit.dead) || s.decks.every(d => d.dead || !(d.dur > 0))) {
      s.dead = true; s.deadT = B.t; s.killedBy = by ? by.id : null; s.deadWhy = kind;
      if (by && !own) { stat(by, 'kills'); stat(by, s.craft ? 'killsCraft' : 'killsShip'); if (s.craft && gun) statW(by, gun, 'downV', craftValue(s.craft.type)); } B.log.push({ t: B.t, ev: 'dead', ship: s.id, by: by && by.id, kind });
    }
    return { taken, sec, blocked: !!pierced };   // щит пробит — луч дальше не идёт
  }
  // ЦЕНА СБИТОГО — для окупаемости ПВО (слово пользователя 2026-12-26: «окупаемость по сбитому тоже считай по цене сбитого»): ракета — её боезапас
  // («Оружие» и энергоблок её уровня, compValue), аппарат — его доля ангара (половина цены ангара ÷ аппаратов в нём, как в отчёте об ангарах).
  const missileValue = m => (GUN_AMMO.gun_missile || 0) * compValue('weapon', m.tier) + (GUN_CELL.gun_missile || 0) * compValue('energy', m.tier);
  const craftValue = t => 0.5 * partPrice('hangar', t) / CRAFT_KIND[t].n;
  // ---------- выстрелы ----------
  const addShot = (B, p) => { p.n = B.shotN = (B.shotN || 0) + 1; B.shots.push(p); };   // n — номер выстрела: по нему его ведут события обмена (battle-net.js)
  const shooterPos = s => ({ x: s.x, y: s.y, h: s.h + (s.dodge || 0) });
  const shipVel = s => ({ x: s.vx, y: s.vy, h: s.vh || 0 });
  // ОБЩИЙ РАДАР (слово пользователя 2026-12-27: «если союзник видит кого-то на радаре, это видят все его союзники»): враг виден стороне, если он в радаре
  // хоть одного её живого корабля (radarR по радару сборки) или аппарата (CRAFT_SEE — ДОПУЩЕНИЕ, своего радара у аппарата нет). Орудия бьют только видимых;
  // дальность орудия радаром не ограничена (луч бьёт и за пределы своего радара). Считается раз за шаг (B.vis).
  function visStep(B) {
    B.vis = [new Set(), new Set()];
    for (const o of B.ships) { if (!alive(o)) continue;
      for (const s of B.ships) { if (!alive(s) || s.side === o.side) continue; const R = s.craft ? CRAFT_SEE : (s.radarR || 0);
        if (Math.hypot(o.x - s.x, o.y - s.y) <= R) { B.vis[s.side].add(o.id); break; } } }
  }
  const seen = (B, side, o) => !B.vis || B.vis[side].has(o.id);
  // Цель орудия: приказ корабля (s.target), иначе ближайший живой враг в дальности (выбор цели звеном — этап 5).
  function extTarget(B, s, g) {
    const m = s.gunMode[g.id] || 'auto', inR = o => Math.hypot(o.x - s.x, o.y - s.y) <= g.range;
    if (m === 'off') return null;
    if (m === 'manual') { const A = s.manualAim; if (!A || B.t > A.until) return null;
      if (A.id != null) { const T = ship(B, A.id); return alive(T) && T.side !== s.side ? T : null; }
      return g.key === 'gun_missile' ? null : { id: -1, ghost: true, x: A.x, y: A.y, h: A.h || 0, vx: 0, vy: 0, dodge: 0, r: 0, side: -1 }; }   // точка: ракете нужна цель
    if (m === 'aa') { let best = null, bd = Infinity;
      if (g.key !== 'gun_missile') for (const p of B.shots) { if (p.kind !== 'missile' || p.dead || p.side === s.side) continue; const d = Math.hypot(p.x - s.x, p.y - s.y); if (d <= g.range && d < bd) { bd = d; best = p; } }
      if (!best) for (const o of B.ships) { if (!o.craft || !alive(o) || o.side === s.side || !seen(B, s.side, o)) continue; const d = Math.hypot(o.x - s.x, o.y - s.y); if (d <= g.range && d < bd) { bd = d; best = o; } }
      return best; }
    for (const id of s.prio || []) { const T = ship(B, id); if (alive(T) && T.side !== s.side && inR(T) && seen(B, s.side, T)) return T; }
    return gunTarget(B, s, g);
  }
  function gunTarget(B, s, g) {
    if (g.aa && !g.aa.dead && (g.aa.kind === 'missile' || alive(g.aa))) return g.aa;                                        // ПВО (ИИ, aaPlan): ракета врага
    // цель звена — если она в дальности этого орудия (и не ближе запрета ракеты); иначе — ближайший враг в его дальности: орудие не молчит,
    // пока цель звена далеко, а враг рядом (замер 2026-12-26: после 120 с боя корабли стояли с врагом в дальности и не стреляли)
    const T = s.target && ship(B, s.target);
    const mm = g.key === 'gun_missile' && !s.craft ? missileMin(g.tier) : -1;
    const okD = o => { const d = Math.hypot(o.x - s.x, o.y - s.y); return d <= g.range && seen(B, s.side, o) && !(mm >= 0 && d < mm); };
    if (alive(T) && T.side !== s.side && okD(T)) return T;
    // ближайший враг в дальности — один на корабль, дальность и запрет ракеты в мгновение B.t, пока никто не получил урона (B.dmgN): орудий одного
    // корабля с той же дальностью много, а перебор — всех кораблей боя
    const C = s.gtC && s.gtC.t === B.t && s.gtC.n === B.dmgN ? s.gtC : (s.gtC = { t: B.t, n: B.dmgN, m: new Map() }), kN = g.range + ':' + mm;
    let near = C.m.get(kN);
    if (near === undefined) { near = null; let nd = Infinity;
      for (const o of B.ships) if (alive(o) && o.side !== s.side && okD(o)) { const d = Math.hypot(o.x - s.x, o.y - s.y); if (d < nd) { nd = d; near = o; } }
      C.m.set(kN, near); }
    if (near) return near;
    if (alive(T) && T.side !== s.side) return T;
    const kB = 'b' + g.range; let best = C.m.get(kB);
    if (best === undefined) { best = null; let bd = g.range;
      for (const o of B.ships) if (alive(o) && o.side !== s.side) { const d = Math.hypot(o.x - s.x, o.y - s.y); if (d < bd) { bd = d; best = o; } }
      C.m.set(kB, best); }
    return best;
  }
  // Свои на линии огня: ожидаемый урон им против урона врагу (ТЗ §10.3: стреляем, если своих нет или врагу больше чем вдвое). Простая мерка:
  // корабль, чей корпус ближе ширины разлёта к отрезку «стрелок → точка», считается задетым целиком.
  function lineCost(B, s, P, L, width) {
    let foe = 0, own = 0;
    const dx = L.x - P.x, dy = L.y - P.y, len2 = dx * dx + dy * dy || 1;
    for (const o of B.ships) { if (o === s || !alive(o)) continue;
      const k = Math.max(0, Math.min(1, ((o.x - P.x) * dx + (o.y - P.y) * dy) / len2)), cx = P.x + dx * k, cy = P.y + dy * k;
      if (Math.hypot(o.x - cx, o.y - cy) <= o.r + width) { if (o.side === s.side) own++; else foe++; } }
    return { foe, own };
  }
  function fire(B, s, g, T) {
    const A = GUN_ANIM[g.key], P = shooterPos(s), Tp = { x: T.x, y: T.y, h: T.h + (T.dodge || 0) };
    // ЛУЧ ЗАРЯЖАЕТСЯ, А НЕ ПЛАТИТ В МОМЕНТ ВЫСТРЕЛА (слова пользователя 2026-12-26: «лазер потребляет энергию, пока заряжается, а не в момент
    // выстрела — это важно»; «его скорость зарядки падает, если подача энергии не полная, как и с щитом; заданная скорость зарядки — это при
    // полной подаче»): заряд g.q копится в gunCharge, выстрел — только полным зарядом. Кинетика и ракеты энергию почти не берут.
    // луч по ракете — только когда собьёт одним ударом (урон со спадом по дальности ≥ здоровья ракеты): на краю дальности удар впустую, а второй
    // приходит, когда ракета уже долетела (замер 2026-12-26: 76 попаданий — 22 сбитых); до того луч держит ракету на прицеле
    if (g.key === 'gun_energy' && T.kind === 'missile' && gunDamage(g.key, g.tier) * falloff(GUN_RULES.gun_energy.dmg, Math.hypot(Tp.x - P.x, Tp.y - P.y, Tp.h - P.h) / g.range) < T.hp) { statW(s, g.key, 'aaWait', 0.05); return false; }
    if (g.key === 'gun_energy') { if ((g.q ?? 1) < 1) return false; g.q = 0; }
    if (g.key === 'gun_kinetic') {
      // ОБОЙМА (слово пользователя 2026-12-30: «надо иметь возможность выпускать кинетический снаряд по одному одиночным нажатием и очередь зажатием кнопки
      // огня (авторежим — всегда очередь); перезарядка после последнего заряда в обойме из 12 зарядов»): в обойме GUN_ANIM.shots снарядов; боезапас трюма
      // (GUN_AMMO) — при заряжании обоймы; ручной огонь корабля игрока (hold) — снаряд за снарядом, пока прицел обновляется после каждого (кнопку держат),
      // отпустили — очередь встала, остаток обоймы ждёт следующего нажатия; авто и ИИ — очередь на всю обойму; перезарядка gunReload — после последнего снаряда.
      const full = g.shots || A.shots;
      if (!(g.mag > 0)) { if ((s.ammo['weapon' + g.tier] || 0) < GUN_AMMO[g.key]) return false;
        s.ammo['weapon' + g.tier] -= GUN_AMMO[g.key]; stat(s, 'ammoUsed', GUN_AMMO[g.key]); g.mag = full; }
      g.burst = { n: g.mag, i: 0, next: B.t, gap: full > 1 ? A.time / (full - 1) : 0, T: T.id, Tm: T.kind === 'missile' ? T : null, Tg: T.ghost ? T : null,
        hold: !!(s.ext && s.gunMode && s.gunMode[g.id] === 'manual'), lastT: -1e9 };
    } else if (g.key === 'gun_missile') {
      // НЕ ЗАЛПОМ (слова пользователя 2026-12-26: «1 ракета в секунду, потом 5 секунд перезарядка»; «это на одно орудие ракетное, т. е. не залпом
      // запуски»): пусковые корабля пускают по очереди — не чаще одной ракеты за GUN_ANIM.time (1 с) на корабль; каждая пусковая после своего пуска
      // перезаряжается gunReload (5 с).
      if (B.t < (s.misNext || 0)) return false;
      if ((s.ammo['weapon' + g.tier] || 0) < GUN_AMMO[g.key] || (s.ammo['energy' + g.tier] || 0) < GUN_CELL[g.key]) return false;
      s.misNext = B.t + (A.time || 0);
      s.ammo['weapon' + g.tier] -= GUN_AMMO[g.key]; s.ammo['energy' + g.tier] -= GUN_CELL[g.key]; stat(s, 'ammoUsed', 1); stat(s, 'cellsUsed', 1);
      // пуск — общим правилом боя и полёта (missileLaunch, data.js): стартовая дуга по дальности цели, в сторону её кормы
      const ml = missileLaunch(P, { x: s.vx, y: s.vy }, Tp, { x: T.vx || 0, y: T.vy || 0 }, g.tier, B.rng);
      if (s.craft) { const a0 = Math.atan2(Tp.y - P.y, Tp.x - P.x), lv = missileLaunchV(g.tier); ml.a = a0; ml.vx = s.vx + Math.cos(a0) * lv; ml.vy = s.vy + Math.sin(a0) * lv; ml.side = 0; }   // торпеда бомбардировщика — в упор, прямо на цель (CRAFT_KIND[3].launchD)
      addShot(B, { kind: 'missile', side: s.side, by: s.id, gun: g.key, tier: g.tier, x: P.x, y: P.y, h: P.h, x0: P.x, y0: P.y,
        vx: ml.vx, vy: ml.vy, a: ml.a, T: T.id, hp: missileHp(g.tier), range: s.craft ? gunRange(g.key, g.tier) : g.range,   // торпеда: пуск в упор, полёт — на дальность ракеты своего уровня
       
        dmg: gunDamage(g.key, g.tier) * (g.dmgK || 1), arcSide: ml.side, d0: ml.d0, best: Infinity, t0: B.t });
    } else {                                                                     // луч: попадания раз в секунду после включения
      // по ракете первый удар — сразу (свет мгновенен, а ракета проходит дальность луча за 1–2 с), дальше — раз в секунду, как по кораблю
      if (T.kind === 'missile') statW(s, g.key, 'aaFire');
      g.beam = { T: T.id, Tm: T.kind === 'missile' ? T : null, Tg: T.ghost ? T : null, until: B.t + A.time, next: B.t + (T.kind === 'missile' || T.ghost ? 0 : 1), n: A.hits };
    }
    statW(s, g.key, 'shots'); g.ready = g.key === 'gun_energy' || g.key === 'gun_kinetic' ? B.t : B.t + gunCycle(g.key) * jamK(s, g); s.shotT = B.t;   // кинетика — по обойме (конец очереди)   // перезарядка — после выстрела (gunCycle); луч — по заряду (gunCharge)
    return true;
  }
  function launchShell(B, s, g) {
    const T = g.burst.Tm || g.burst.Tg || ship(B, g.burst.T), P = shooterPos(s); if (g.burst.Tm ? T.dead : !g.burst.Tg && !alive(T)) { g.burst = null; return; }   // Tg — точка ручного огня
    const Tp = { x: T.x, y: T.y, h: T.h + (T.dodge || 0) };
    const L = leadPoint(P, shipVel(s), Tp, shipVel(T), leadKinetic(g.key, g.tier, shipVel(s)));
    // НЕ СТРЕЛЯТЬ ЗА ДАЛЬНОСТЬ (слово пользователя 2026-12-27: «убери огонь кораблей за пределы дальности — я видел, ведётся огонь туда, где всё равно не достать
    // противника»): очередь идёт 3 с — цель, ушедшая за дальность (точка встречи дальше g.range), обрывает её; снаряды не тратятся
    if (Math.hypot(L.x - P.x, L.y - P.y, L.h - P.h) > g.range) { g.burst = null; statW(s, g.key, 'burstCut'); return; }
    let dx = L.x - P.x, dy = L.y - P.y, dh = L.h - P.h; const d = Math.hypot(dx, dy, dh) || 1, sp = GUN_SPREAD[g.tier - 1] * d;
    const kx = (B.rng() * 2 - 1) * sp, kh = (B.rng() * 2 - 1) * sp;               // разлёт поперёк линии огня и по высоте
    const hd = Math.hypot(dx, dy) || 1; dx += -dy / hd * kx; dy += dx / hd * kx; dh += kh;
    const n = Math.hypot(dx, dy, dh) || 1, ux = dx / n, uy = dy / n, uh = dh / n, v = Math.max(gunSpeed(g.key, g.tier) * 0.05, gunSpeed(g.key, g.tier) + s.vx * ux + s.vy * uy);
    addShot(B, { kind: 'shell', side: s.side, by: s.id, gun: g.key, tier: g.tier, x: P.x, y: P.y, h: P.h, x0: P.x, y0: P.y,
      vx: ux * v, vy: uy * v, vh: uh * v, range: g.range, dmg: gunDamage(g.key, g.tier) * (g.dmgK || 1), t0: B.t, T: T.id, aa: !!g.burst.Tm, band: distBand(d) });
    statW(s, g.key, 'shells'); statW(s, g.key, g.burst.Tm ? 'aaShells' : 'sB' + distBand(d));   // учёт: по ракетам (ПВО) и по дальности до цели
  }
  // Луч: прямая от стрелка к цели сейчас (свет мгновенен), бьёт первый корабль на линии; 3 уровня — насквозь до конца дальности. Урон — со
  // спадом по дальности каждого (GUN_RULES energy — квадратичный); щит с зарядом гасит луч полностью — дальше он не идёт.
  // ЛУЧ ПЕРЕВОДИТСЯ НА СЛЕДУЮЩУЮ РАКЕТУ (калибровка «камень — ножницы — бумага» 2026-12-27): ракета сбита (или уже мертва) — оставшиеся удары этого
  // нажатия идут по ближайшей ракете врага в дальности и секторе луча, которую удар собьёт; нет такой — луч гаснет. Иначе второй удар нажатия пропадал.
  function nextMissile(B, s, g) {
    const P0 = shooterPos(s), dmg = gunDamage(g.key, g.tier); let best = null, bd = Infinity;
    for (const p of B.shots) { if (p.kind !== 'missile' || p.dead || p.side === s.side) continue;
      const dd = Math.hypot(p.x - P0.x, p.y - P0.y, p.h - P0.h); if (dd > g.range || dd >= bd) continue;
      if (!g.full && Math.abs(ang(Math.atan2(p.y - s.y, p.x - s.x) - s.heading - g.dir)) > g.half) continue;
      if (dmg * falloff(GUN_RULES.gun_energy.dmg, dd / g.range) < p.hp) continue;
      bd = dd; best = p; }
    return best;
  }
  // ДВА ИМПУЛЬСА — ДВЕ ЦЕЛИ (слово пользователя 2026-12-27: «позволь делать два выстрела по секунде раздельных, вот и всё, т. е. два импульса — всегда
  // выстрел, и их можно разнести по разным целям»): каждый импульс нажатия выбирает цель сам — ракету врага, которую собьёт (nextMissile), иначе корабль
  // или аппарат цели нажатия, а если тот погиб или вне сектора — ближайший враг в дальности и секторе луча.
  function pulseShip(B, s, g) {
    const P = shooterPos(s), T0 = ship(B, g.beam.T), inArc = o => g.full || Math.abs(ang(Math.atan2(o.y - s.y, o.x - s.x) - s.heading - g.dir)) <= g.half;
    const clear = o => !lineCost(B, s, P, { x: o.x, y: o.y, h: o.h + (o.dodge || 0) }, 0).own;   // свой на линии — луч 1–2 ур. не стреляет (как при нажатии)
    if (alive(T0) && T0.side !== s.side && Math.hypot(T0.x - s.x, T0.y - s.y) <= g.range && inArc(T0) && seen(B, s.side, T0) && clear(T0)) return T0;
    let best = null, bd = g.range; for (const o of B.ships) { if (!alive(o) || o.side === s.side || !seen(B, s.side, o)) continue; const dd = Math.hypot(o.x - s.x, o.y - s.y); if (dd < bd && inArc(o) && clear(o)) { bd = dd; best = o; } }
    return best;
  }
  function beamHit(B, s, g) {
    if (g.beam.Tg) { shootPulse(B, s, g, g.beam.Tg, false); return; }   // ручной огонь в точку
    { const nm = nextMissile(B, s, g); if (!g.beam) return;   // nextMissile мог снять луч (ошибка «Cannot set properties of null», прогон 2026-12-28)
      if (nm) { if (g.beam.Tm !== nm) statW(s, g.key, 'aaRetarget'); g.beam.Tm = nm; }
      else if (g.beam.Tm && (g.beam.Tm.dead || !(g.beam.n > 0))) g.beam.Tm = null;
      else if (g.beam.Tm && !g.beam.Tm.dead) { /* та же ракета — добить */ }
      if (!g.beam.Tm) { const T = pulseShip(B, s, g); if (!T) { g.beam = null; return; } g.beam.T = T.id; } }
    // ИМПУЛЬС ЛЕТИТ (слово пользователя 2026-12-27: «скорость луча 8 а. е. в секунду»): удар — заряд, летящий со скоростью луча (gunSpeed) с упреждением
    // по цели, как снаряд; бьёт первое на пути (pulseStep) — ракету врага, корабль или аппарат (свой тоже), урон — со спадом по пройденному пути
    if (g.beam.Tm) { const m = g.beam.Tm; if (m.dead) { g.beam = null; return; } shootPulse(B, s, g, m, true); if (g.beam) g.beam.Tm = null; return; }   // выстрел мог снять луч (ошибка «Cannot set properties of null», перебор дредноутов 2026-12-28)   // следующий импульс выбирает цель заново
    const T = ship(B, g.beam.T); if (!alive(T)) { g.beam = null; return; }
    shootPulse(B, s, g, T, false);
  }
  function shootPulse(B, s, g, T, mis) {
    const P = shooterPos(s), Tp = { x: T.x, y: T.y, h: mis ? T.h : T.h + (T.dodge || 0) }, Tv = mis ? { x: T.vx || 0, y: T.vy || 0, h: 0 } : shipVel(T);
    const L = leadPoint(P, shipVel(s), Tp, Tv, leadKinetic(g.key, g.tier, shipVel(s)));   // упреждение — как у снаряда: скорость луча плюс скорость стрелка
    if (Math.hypot(L.x - P.x, L.y - P.y, L.h - P.h) > g.range) { g.beam = null; statW(s, g.key, 'burstCut'); return; }   // точка встречи за дальностью — импульс не тратится, луч гаснет
    const dx = L.x - P.x, dy = L.y - P.y, dh = L.h - P.h, n = Math.hypot(dx, dy, dh) || 1, ux = dx / n, uy = dy / n, uh = dh / n;
    const v = Math.max(gunSpeed(g.key, g.tier) * 0.05, gunSpeed(g.key, g.tier) + s.vx * ux + s.vy * uy);
    addShot(B, { kind: 'pulse', side: s.side, by: s.id, gun: g.key, tier: g.tier, x: P.x, y: P.y, h: P.h, x0: P.x, y0: P.y, vx: ux * v, vy: uy * v, vh: uh * v,
      range: g.range, dmg: gunDamage(g.key, g.tier), dmgK: g.dmgK || 1, t0: B.t, T: T.id, aa: mis, done: [] });
    statW(s, g.key, 'pulses'); if (mis) statW(s, g.key, 'aaBeam');
  }
  // Полёт импульса за шаг: камень на пути гасит его; дальше — по порядку на отрезке: ракета врага (удар, импульс гаснет), корабль или аппарат (урон со спадом
  // по пройденному пути; щит с зарядом гасит импульс; 1–2 ур. гаснут на первом, 3 ур. идёт насквозь до конца дальности). Дальше дальности — промах.
  function pulseStep(B, p, dt) {
    const ax = p.x, ay = p.y, ah = p.h, sh = ship(B, p.by); p.x += p.vx * dt; p.y += p.vy * dt; p.h += p.vh * dt;
    const rk = Scene3D.rockOnSeg(B.sys.planets, B.t, ax, ay, ah, p.x, p.y, p.h);
    if (rk) { p.dead = true; statW(sh, p.gun, 'rockBlock'); fx(B, 'beamRock', ax + (p.x - ax) * rk.k, ay + (p.y - ay) * rk.k, ah); return; }
    const C = [];
    for (const o of B.ships) { if (!alive(o) || p.done.includes(o.id) || (o.id === p.by && B.t - p.t0 < 0.3)) continue;
      const r = segHit(ax, ay, ah, p.x, p.y, p.h, o, o.x, o.y, o.h + (o.dodge || 0), o.r, HULL_FLAT); if (r.d <= o.r) C.push({ o, r }); }
    for (const m of B.shots) { if (m.kind !== 'missile' || m.dead || m.side === p.side) continue;
      const r = segHit(ax, ay, ah, p.x, p.y, p.h, m, m.x, m.y, m.h, MIS_R, 1); if (r.d <= MIS_R) C.push({ m, r }); }
    C.sort((a, b) => a.r.k - b.r.k);
    for (const c of C) {
      const fo = falloff(GUN_RULES.gun_energy.dmg, Math.hypot(c.r.x - p.x0, c.r.y - p.y0) / p.range);
      if (c.m) { const m = c.m; m.hp -= p.dmg * fo; p.dead = true;   // по ракете — полным ударом (dmgK аппарата — только по кораблям)
        if (m.hp <= 0) { m.dead = true; m.why = 'сбита'; fx(B, 'boom', m.x, m.y, m.h); if (sh) { stat(sh, 'missilesShot'); statW(sh, p.gun, 'aaKill'); statW(sh, p.gun, 'downV', missileValue(m)); } const mb = ship(B, m.by); if (mb) statW(mb, m.gun, 'shotDown'); }
        return; }
      const o = c.o, r = damage(B, o, p.dmg * (o.craft ? 1 : p.dmgK) * fo, ax, ay, 'beam', sh, p.gun); p.done.push(o.id); p.any = true;
      if (o.side !== p.side && sh) { statW(sh, p.gun, 'hits'); statW(sh, p.gun, 'hitDist', Math.hypot(c.r.x - p.x0, c.r.y - p.y0)); }
      if (r.blocked || p.tier < 3) { p.dead = true; return; }
    }
    if (Math.hypot(p.x - p.x0, p.y - p.y0) > p.range || B.t - p.t0 > SHELL_LIFE) { p.dead = true; if (!p.any && sh) statW(sh, p.gun, 'miss'); }
  }
  // Зарядка луча: пока заряд g.q < 1, берёт из накопленного (energyStep) до своего потребления PART_ENERGY_VALUE в секунду; полный заряд — за
  // перезарядку gunReload при полной подаче, при неполной — дольше. Не хватает — корабль снимает тягу (слово пользователя 2026-12-26: «пусть
  // даже малым кораблям лазеры окажутся недоступны при включённой на полную тяге, для чего тягу придётся снижать при стрельбе»).
  function gunCharge(B, s, g, dt) {
    if (g.q == null) g.q = 1;
    if (g.q >= 1 || g.dead || g.beam) return;                                    // заряжается, когда луч погас
    const rate = (PART_ENERGY_VALUE[g.key] || [])[g.tier - 1] || 0, want = rate * dt, take = Math.min(want, Math.max(0, (s.store || 0) - (s.keepE || 0)));   // сверх остатка на ЖО
    s.store -= take; stat(s, 'gunEnergy', take); g.q = Math.min(1, g.q + take / Math.max(1e-9, rate * gunReload(g.key) * jamK(s, g)));
    if (take < want * 0.999) { stat(s, 'chargeSlowSec', dt); s.holdThrust = B.t + 0.3; }
  }
  function gunsStep(B, s, dt) {
    for (const g of s.guns) if (g.key === 'gun_energy') gunCharge(B, s, g, dt);
    const quiet = B.ai && s.mode === 'flee';                                    // отходящий молчит: свой выстрел — тоже запрет выхода (5 с)
    for (const g of s.guns) {
      if (g.dead) continue;
      if (g.burst) { while (g.burst && g.burst.i < g.burst.n && B.t >= g.burst.next) {
          const Bu = g.burst; if (Bu.hold && Bu.i > 0 && !(s.manualAim && s.manualAim.at > Bu.lastT)) { g.burst = null; g.ready = Bu.lastT + Bu.gap; break; }   // отпустили кнопку
          launchShell(B, s, g); if (!g.burst) break; g.burst.i++; g.mag--; g.burst.lastT = B.t; g.burst.next += g.burst.gap; }
        if (g.burst && (g.burst.i >= g.burst.n || !(g.mag > 0))) { const Bu = g.burst; g.burst = null; g.ready = g.mag > 0 ? Bu.lastT + Bu.gap : Bu.lastT + gunReload(g.key) * jamK(s, g); } }   // обойма пуста — перезарядка
      if (g.beam) { if (B.t >= g.beam.next && g.beam.n > 0) { beamHit(B, s, g); if (g.beam) { g.beam.n--; g.beam.next += 1; } } if (g.beam && (B.t >= g.beam.until && !(g.beam.n > 0))) g.beam = null; }
      // РЕЖИМЫ ОРУДИЙ КОРАБЛЯ ИГРОКА (слова пользователя 2026-12-27: «каждое из орудий по умолчанию стоит в режиме автоматического огня, игрок лишь
      // управляет траекторией; нажатие по орудию переводит его в ручной режим, ещё нажатие вовсе отключает»; «орудия на ручном режиме стреляют, когда игрок
      // левой кнопкой нажимает, — со всех доступных орудий в область мыши; правой кнопкой мыши игрок выделяет цели, все автоматические орудия рассматривают их
      // как приоритетные»; «а режим ПВО ещё нужен»). s.gunMode[id]: auto — отмеченные цели (s.prio), иначе цель по общему правилу (gunTarget); aa — ракеты и
      // аппараты врага (ракетная установка — только аппараты); manual — по s.manualAim (цель или точка, пока держат кнопку); off — молчит.
      const T = s.ext && s.gunMode ? extTarget(B, s, g) : gunTarget(B, s, g); if (!T) continue;
      // наводка турели: на точку встречи (кинетика, ракета — пусковая тоже наводится) или на цель (луч) в пределах сектора
      const P = shooterPos(s), Tp = { x: T.x, y: T.y, h: T.h + (T.dodge || 0) };
      const L = leadPoint(P, shipVel(s), Tp, shipVel(T), g.key === 'gun_missile' ? leadMissile(Math.hypot(s.vx, s.vy), g.tier) : leadKinetic(g.key, g.tier, shipVel(s)));   // луч летит (8 а. е./с) — тоже с упреждением
      const dist = Math.hypot(L.x - P.x, L.y - P.y), want = ang(Math.atan2(L.y - P.y, L.x - P.x) - s.heading - g.dir);
      if (!g.full && Math.abs(want) > g.half) { statW(s, g.key, 'arcWait', dt); continue; }   // вне сектора — турель ждёт (учёт: секунды простоя)
      const step = GUN_TURN[g.tier - 1] * dt, err = ang(want - g.aim);
      g.aim += Math.max(-step, Math.min(step, err));
      if (quiet || B.t < g.ready || g.burst || g.beam) continue;
      if (s.ext && !s.gunMode && !(s.fireReq && B.t <= s.fireReq.until && (!s.fireReq.ids || s.fireReq.ids.has(g.id)))) continue;   // корабль игрока без режимов — по запросу игры
      if (Math.abs(ang(want - g.aim)) > GUN_AIM_TOL || dist > g.range) continue;
      if (g.key !== 'gun_missile' && s.body == null && Math.abs(Math.atan2(L.h - P.h, dist)) > GUN_ELEV) continue;   // станция нос не доворачивает — её турели берут любую высоту: иначе корабль у стыковки стоит в мёртвой зоне
      if (g.key === 'gun_missile' && !s.craft && dist < missileMin(g.tier)) { stat(s, 'tooClose'); continue; }   // вблизи ракета не успеет довернуть   // по высоте — ±20°, дальше доворачивает нос (этап 5)
      // свои на линии: кинетика и ракета — правило «вдвое»; луч 1–2 ур. — свой первым на линии → не включается
      const C = lineCost(B, s, P, L, g.key === 'gun_kinetic' ? GUN_SPREAD[g.tier - 1] * dist : 0);
      if (C.own && (g.key === 'gun_energy' && g.tier < 3 ? true : C.foe <= 2 * C.own)) { stat(s, 'holdFire'); continue; }
      fire(B, s, g, T);
    }
  }
  // Полёт снарядов и ракет: отрезок пути за шаг против корпусов (шар, сплюснутый по высоте) и ракет (ПВО: снаряд сбивает ракету).
  function segHit(ax, ay, ah, bx, by, bh, o, ox, oy, oh, R, flat) {
    const vx = bx - ax, vy = by - ay, vh = bh - ah, L = vx * vx + vy * vy + vh * vh;
    const k = L > 0 ? Math.max(0, Math.min(1, ((ox - ax) * vx + (oy - ay) * vy + ((oh - ah) / flat / flat) * vh) / (vx * vx + vy * vy + vh * vh / flat / flat || 1))) : 0;
    const cx = ax + vx * k, cy = ay + vy * k, ch = ah + vh * k;
    return { d: Math.hypot(cx - ox, cy - oy, (ch - oh) / flat), k, x: cx, y: cy, h: ch };
  }
  function shotsStep(B, dt) {
    for (const p of B.shots) {
      if (p.dead) continue;
      if (p.kind === 'shell') {
        const ax = p.x, ay = p.y, ah = p.h; p.x += p.vx * dt; p.y += p.vy * dt; p.h += p.vh * dt;
        // прямое попадание (корпус, ракета) или неконтактный подрыв рядом с врагом (SHELL_FUSE): что раньше по пути за шаг
        let hit = null, hk = 2;
        // ОТСЕВ ДО ТОЧНОЙ ПРОВЕРКИ (замер нагрузки 2026-12-30: segHit — 9 % боя на 72 корабля): за пределами прямоугольника пути за шаг, расширенного на
        // радиус корпуса и неконтактный подрыв, задеть нельзя — высота лишь удлиняет расстояние segHit. Исход боя тот же (отпечаток боя до и после совпал).
        const x0 = Math.min(ax, p.x), x1 = Math.max(ax, p.x), y0 = Math.min(ay, p.y), y1 = Math.max(ay, p.y), FZ = Math.max(SHELL_FUSE, SHELL_FUSE_CRAFT);
        for (const o of B.ships) { const Ro = o.r + FZ; if (o.x < x0 - Ro || o.x > x1 + Ro || o.y < y0 - Ro || o.y > y1 + Ro) continue;
          if (!alive(o) || (o.id === p.by && B.t - p.t0 < 0.3)) continue;
          const r = segHit(ax, ay, ah, p.x, p.y, p.h, o, o.x, o.y, o.h + (o.dodge || 0), o.r, HULL_FLAT);
          if (r.d <= o.r && r.k < hk) { hk = r.k; hit = { o, r }; }
          else if (o.side !== p.side && r.d <= o.r + (o.craft ? SHELL_FUSE_CRAFT : SHELL_FUSE) && r.k < hk) { hk = r.k; hit = { o, r, flak: true }; } }
        for (const m of B.shots) { if (m.kind !== 'missile' || m.dead || m.side === p.side) continue;
          { const Rm = MIS_R + SHELL_FUSE; if (m.x < x0 - Rm || m.x > x1 + Rm || m.y < y0 - Rm || m.y > y1 + Rm) continue; }
          const r = segHit(ax, ay, ah, p.x, p.y, p.h, m, m.x, m.y, m.h, MIS_R, 1);
          if (r.d <= MIS_R + SHELL_FUSE && r.k < hk) { hk = r.k; hit = { m, r, flak: r.d > MIS_R }; } }
        const sh = ship(B, p.by);
        { const q = streamRatio(B, (ax + p.x) / 2, (ay + p.y) / 2);
          if (q > 0 && B.rng() < 1 - Math.exp(-Math.hypot(p.x - ax, p.y - ay) * q / SHELL_MFP)) { p.dead = true; fx(B, 'pop', p.x, p.y, p.h); statW(sh, p.gun, 'streamPop'); continue; } }
        if (hit && hit.o && hit.flak) {                                         // подрыв рядом: половина урона, щит гасит
          const r = damage(B, hit.o, p.dmg * SHELL_FUSE_K, ax, ay, 'flak', sh, p.gun); fx(B, 'flak', hit.r.x, hit.r.y, hit.r.h);
          statW(sh, p.gun, 'flakHits'); if (!p.aa) statW(sh, p.gun, 'fB' + p.band); if (r.blocked) statW(sh, p.gun, 'flakShield'); p.dead = true;
        } else if (hit && hit.o) { damage(B, hit.o, p.dmg, ax, ay, 'shell', sh, p.gun); fx(B, 'hitShell', hit.r.x, hit.r.y, hit.r.h); if (hit.o.side !== p.side) { statW(sh, p.gun, 'hits'); statW(sh, p.gun, 'hitDist', Math.hypot(ax - p.x0, ay - p.y0)); statW(sh, p.gun, (p.aa ? 'aaShipHit' : 'hB' + p.band)); if (!p.aa && hit.o.id !== p.T) statW(sh, p.gun, 'hitOther'); } else statW(sh, p.gun, 'hitOwn'); p.dead = true; }
        else if (hit && hit.m) { hit.m.hp -= p.dmg * (hit.flak ? SHELL_FUSE_K : 1); p.dead = true; fx(B, hit.flak ? 'flak' : 'hitShell', hit.r.x, hit.r.y, hit.r.h); statW(sh, p.gun, hit.flak ? 'aaFlak' : 'aaHits'); if (hit.m.hp <= 0) { hit.m.dead = true; hit.m.why = 'сбита'; fx(B, 'boom', hit.m.x, hit.m.y, hit.m.h); stat(sh, 'missilesShot'); statW(sh, p.gun, hit.flak ? 'aaKillFlak' : 'aaKill'); statW(sh, p.gun, 'downV', missileValue(hit.m)); const mb = ship(B, hit.m.by); if (mb) statW(mb, hit.m.gun, 'shotDown'); } }
        else if (Math.hypot(p.x - p.x0, p.y - p.y0) > p.range || B.t - p.t0 > SHELL_LIFE) p.dead = true;
      } else if (p.kind === 'missile') missileStep(B, p, dt);
      else if (p.kind === 'pulse') pulseStep(B, p, dt);
    }
    shellClash(B, dt);
    B.shots = B.shots.filter(p => !p.dead);
  }
  // СНАРЯДЫ ГАСЯТ ДРУГ ДРУГА (слова пользователя 2026-12-30: «делай по взрывателю 5, уровень ничего не решает, гаснут оба; принадлежность игроку тоже не
  // решает; вспышка столкновения с разорвавшимся снарядом должна существовать какое-то время, и если за это время там будет ещё проходить снаряд, он
  // погасится»; «вспышку делать как при автоподрыве между двумя зарядами»): два снаряда кинетики, чьи пути за шаг сошлись ближе SHELL_FUSE, рвутся оба —
  // вспышка подрыва (flak) посередине; облако подрыва живёт SHELL_CLOUD_T с (столько же горит вспышка flak в BattleDraw), снаряд, прошедший ближе SHELL_FUSE
  // к облаку, рвётся тоже и оставляет своё. Сходятся под углом больше SHELL_CLASH_ARC — встречно или на пересечении (ДОПУЩЕНИЕ: снаряды одной очереди и
  // соседних орудий летят почти параллельно и рядом — иначе рвали бы друг друга у ствола).
  const SHELL_CLOUD_T = 0.8, SHELL_CLASH_COS = Math.cos(Math.PI / 6);
  function segSegPts(ax, ay, ah, bx, by, bh, cx, cy, ch, dx, dy, dh) {   // ближайшие точки отрезков AB и CD (3D)
    const ux = bx - ax, uy = by - ay, uz = bh - ah, vx = dx - cx, vy = dy - cy, vz = dh - ch, wx = ax - cx, wy = ay - cy, wz = ah - ch;
    const a = ux * ux + uy * uy + uz * uz, b = ux * vx + uy * vy + uz * vz, c = vx * vx + vy * vy + vz * vz, d = ux * wx + uy * wy + uz * wz, e = vx * wx + vy * wy + vz * wz, D = a * c - b * b;
    let s = D > 1e-12 ? (b * e - c * d) / D : 0; s = Math.max(0, Math.min(1, s));
    let t = c > 1e-12 ? (b * s + e) / c : 0; if (t < 0) { t = 0; s = a > 1e-12 ? Math.max(0, Math.min(1, -d / a)) : 0; } else if (t > 1) { t = 1; s = a > 1e-12 ? Math.max(0, Math.min(1, (b - d) / a)) : 0; }
    const px = ax + ux * s, py = ay + uy * s, ph = ah + uz * s, qx = cx + vx * t, qy = cy + vy * t, qh = ch + vz * t;
    return { d: Math.hypot(px - qx, py - qy, ph - qh), x: (px + qx) / 2, y: (py + qy) / 2, h: (ph + qh) / 2 };
  }
  function shellClash(B, dt) {
    const L = B.shots.filter(p => p.kind === 'shell' && !p.dead); if (!L.length && !(B.clouds && B.clouds.length)) return;
    const seg = L.map(p => ({ p, ax: p.x - p.vx * dt, ay: p.y - p.vy * dt, ah: p.h - p.vh * dt, v: Math.hypot(p.vx, p.vy, p.vh) || 1 }));
    const C = B.clouds = (B.clouds || []).filter(c => B.t - c.t <= SHELL_CLOUD_T), F = SHELL_FUSE;
    const pop = (q, x, y, h) => { q.p.dead = true; const sh = ship(B, q.p.by); if (sh) statW(sh, q.p.gun, 'clash'); C.push({ x, y, h, t: B.t }); };
    for (let i = 0; i < seg.length; i++) { const A = seg[i]; if (A.p.dead) continue;
      const x0 = Math.min(A.ax, A.p.x) - F, x1 = Math.max(A.ax, A.p.x) + F, y0 = Math.min(A.ay, A.p.y) - F, y1 = Math.max(A.ay, A.p.y) + F;
      for (let j = i + 1; j < seg.length; j++) { const Q = seg[j]; if (Q.p.dead) continue;
        if (Math.max(Q.ax, Q.p.x) < x0 || Math.min(Q.ax, Q.p.x) > x1 || Math.max(Q.ay, Q.p.y) < y0 || Math.min(Q.ay, Q.p.y) > y1) continue;
        if ((A.p.vx * Q.p.vx + A.p.vy * Q.p.vy + A.p.vh * Q.p.vh) / (A.v * Q.v) > SHELL_CLASH_COS) continue;   // летят одним курсом
        const r = segSegPts(A.ax, A.ay, A.ah, A.p.x, A.p.y, A.p.h, Q.ax, Q.ay, Q.ah, Q.p.x, Q.p.y, Q.p.h); if (r.d > F) continue;
        fx(B, 'flak', r.x, r.y, r.h); pop(A, r.x, r.y, r.h); pop(Q, r.x, r.y, r.h); break; } }
    // облако подрыва гасит снаряд, прошедший сквозь него за шаг
    for (const A of seg) { if (A.p.dead) continue;
      for (const c of C) { if (c.t === B.t && c.from === A.p) continue;
        const r = segHit(A.ax, A.ay, A.ah, A.p.x, A.p.y, A.p.h, null, c.x, c.y, c.h, 0, 1); if (r.d > F) continue;
        fx(B, 'flak', r.x, r.y, r.h); pop(A, r.x, r.y, r.h); break; } }
  }
  // Движение ракеты за шаг — без попаданий: им же страница ведёт ракету между сверками сервера (battle-net.js)
  function missileFly(p, T, dt) {
    const v0 = Math.hypot(p.vx, p.vy), Th = T.h + (T.dodge || 0);
    const gh = leadPoint({ x: p.x, y: p.y, h: p.h }, { x: p.vx, y: p.vy, h: 0 }, { x: T.x, y: T.y, h: Th }, shipVel(T), leadMissile(v0, p.tier)).h;
    const v = missileSteer(p, T, p.tier, dt, p.arcSide, p.d0);
    const vh = Math.max(-v * 0.5, Math.min(v * 0.5, (gh - p.h) * 4));       // по высоте — к точке прицела, не круче 30° (ДОПУЩЕНИЕ)
    p.x += p.vx * dt; p.y += p.vy * dt; p.h += vh * dt;
    return v;
  }
  // Ракета: курс и разгон — missileSteer (data.js, одно правило с выстрелом в полёте), по высоте — к точке встречи. Взрыватель: прошла через корпус — прямое попадание (полный урон, щит не гасит); ближе MISSILE_FUSE и начала удаляться —
  // взрыв рядом, урон × (1 − расстояние ÷ радиус), его гасит щит. Дальность — по прямой от места пуска.
  function missileStep(B, p, dt) {
    const T = ship(B, p.T), sh = ship(B, p.by);
    if (!alive(T)) { p.dead = true; if (sh) statW(sh, p.gun, 'lostTarget'); return; }
    const Th = T.h + (T.dodge || 0);
    // НАВЕДЕНИЕ (2026-12-26, вопрос пользователя «надо выяснить, что не так с наведением»; замер: 78–89 % ракет уходили за дальность —
    // ракета меняла скорость только тягой вдоль носа, а нос поворачивал не быстрее MISSILE_TURN, и боковой снос со стартовой дуги и спирали
    // некому было гасить: неподвижную мишень на 2 000 ед. ракета проходила в 100–250 ед.). Теперь MISSILE_TURN (слово пользователя: «ракета
    // доворачивает не быстрее предельной скорости поворота 1,1 / 0,9 / 0,7 рад/с») — поворот САМОГО КУРСА ракеты: пропорциональное наведение,
    // курс поворачивает со скоростью MISSILE_PN × скорость поворота линии на цель (линия уходит больше чем на MISSILE_PURSUIT — прямо на цель),
    // не быстрее MISSILE_TURN; тяга разгоняет вдоль курса. Пуск — дугой: курс отклонён на стартовую дугу GUN_ANIM.arc, ракета доворачивает
    // (отсюда «близко не пускаем», missileMin). ПОДЛЁТ ДУГОЙ СБОКУ, БЕЗ РАСКАЧИВАНИЯ (слово пользователя 2026-12-26: «можно упростить и
    // сделать просто подлёт по дуге сбоку к цели без раскачивания», рисунок: ракеты уходят от носителя широкими дугами в разные стороны и
    // выходят на цель сбоку и сзади): точка наведения смещена вбок — в сторону стартовой дуги (p.arcSide) — на MISSILE_ARC_K оставшегося
    // пути × его долю (гаснет квадратично, у цели — ноль); по высоте ракета идёт прямо к точке встречи. Разгон — только когда курс лёг на
    // цель (ближе MISSILE_BURN_ARC): разгонись она на развороте со стартовой дуги — радиус разворота больше расстояния до цели, и она проскакивает.
    // ЗАХОД СЗАДИ (слово пользователя 2026-12-26: «важно, чтоб под конец ракета заходила как бы сзади цели»): стартовая дуга — в сторону кормы
    // цели, дуга подлёта вбок в ту же сторону выводит ракету ей в хвост. Отдельный сдвиг точки за корму пробовали — попаданий меньше (замер
    // 2026-12-26: 23 из 42 против 25 из 40). Правило одно с выстрелом в полёте — missileSteer (data.js).
    const ax = p.x, ay = p.y, ah = p.h, v = missileFly(p, T, dt);
    { const q = streamRatio(B, p.x, p.y); if (q > 0) { p.hp -= Streams.DPS * q * dt; if (p.hp <= 0) { p.dead = true; p.why = 'поток'; fx(B, 'boom', p.x, p.y, p.h); statW(sh, p.gun, 'streamLost'); return; } } }
    // взрыватель — по всем кораблям на пути (свой тоже): прямое попадание или ближе радиуса, затем удаление
    const x0 = Math.min(ax, p.x), x1 = Math.max(ax, p.x), y0 = Math.min(ay, p.y), y1 = Math.max(ay, p.y);   // отсев, как у снаряда
    for (const o of B.ships) { if (o.x < x0 - o.r || o.x > x1 + o.r || o.y < y0 - o.r || o.y > y1 + o.r) continue;
      if (!alive(o) || (o.id === p.by && B.t - p.t0 < 0.5)) continue;
      const r = segHit(ax, ay, ah, p.x, p.y, p.h, o, o.x, o.y, o.h + (o.dodge || 0), o.r, HULL_FLAT);
      if (r.d <= o.r) { damage(B, o, p.dmg, ax, ay, 'missile', sh, p.gun); fx(B, 'hitMissile', r.x, r.y, r.h); if (o.side === p.side) statW(sh, p.gun, 'hitOwn'); if (o.side !== p.side) { statW(sh, p.gun, 'hits'); statW(sh, p.gun, 'hitDist', Math.hypot(ax - p.x0, ay - p.y0)); } p.dead = true; return; } }
    // Взрыватель — по ближайшей точке ПУТИ за шаг, а не по концам шага: на ~1 000 ед./с ракета проходит за шаг 50 ед. и перескакивала
    // сферу взрывателя (8 ед.) — замер 2026-12-26: 332 промаха из 1 140 прошли ближе 20 ед. от цели без взрыва. Подрыв — в этой точке.
    const sg = segHit(ax, ay, ah, p.x, p.y, p.h, T, T.x, T.y, Th, MISSILE_FUSE, 1);
    if (sg.d < MISSILE_FUSE) { p.x = sg.x; p.y = sg.y; p.h = sg.h; blastAt(B, p, sh); p.dead = true; return; }
    const dT = Math.hypot(T.x - p.x, T.y - p.y, (Th - p.h));
    if (dT < p.best) { p.best = dT; p.vBest = v; p.relBest = Math.hypot(p.vx - T.vx, p.vy - T.vy); p.tBest = B.t - p.t0; }
    if (Math.hypot(p.x - p.x0, p.y - p.y0) > p.range) { p.dead = true; statW(sh, p.gun, 'miss');
      const b = p.best < 20 ? 0 : p.best < 50 ? 1 : p.best < 200 ? 2 : p.best < 1000 ? 3 : 4;   // учёт: насколько разминулась
      statW(sh, p.gun, 'mb' + b); statW(sh, p.gun, 'mbV', p.vBest || 0); statW(sh, p.gun, 'mbT', p.tBest || 0); }
  }
  // Взрыв ракеты рядом: всем в радиусе взрывателя — урон × (1 − расстояние ÷ радиус), его гасит щит (blast).
  function blastAt(B, p, sh) {
    fx(B, 'boom', p.x, p.y, p.h);
    for (const o of B.ships) { if (!alive(o)) continue; const dd = Math.hypot(o.x - p.x, o.y - p.y, (o.h + (o.dodge || 0)) - p.h); if (dd >= MISSILE_FUSE) continue;
      const r = damage(B, o, p.dmg * (1 - dd / MISSILE_FUSE), p.x, p.y, 'blast', sh, p.gun); if (o.side !== p.side && (r.taken > 0 || r.blocked)) statW(sh, p.gun, 'nearHits'); }
  }
  // Щит подзаряжается свободной энергией генераторов (ДОПУЩЕНИЕ: четверть выработки корабля в секунду), не быстрее своего потребления
  // (PART_ENERGY_VALUE.shield); единица заряда стоит PART_CAP_VALUE.shield ÷ ёмкость щита энергии (1 000 / 2 000 / 3 000 на полный — пробно).
  // ЭНЕРГИЯ КОРАБЛЯ В БОЮ (слово пользователя 2026-12-26: «чтоб всё-таки нужны были аккумуляторы, если орудий много лазерных, а реактор
  // один»): за шаг выработка (shipTotals.energySupply) минус пассивные системы и двигатели на тяге копится в накопленном s.store до ёмкости
  // накопителей (energyStore: аккумуляторы, реактор, генератор, щиты); щиты и орудия берут оттуда. Нехватку на двигатели не считаем (тяга —
  // по shipStats). Пусто — луч не включится, щит не заряжается.
  function energyStep(B, s, dt) {
    if (s.craft) return;                                                        // у аппарата своя энергия
    const t = s.tot || {}, cap = t.energyStore || 0;
    if (s.store == null) s.store = cap;
    // ОСТАТОК НА ЖО (lifeKeep, ships.js; слово пользователя 2026-12-28): двигатели берут из запаса только сверх пассива × LIFE_KEEP_S — не хватает, тяга снимается;
    // пассив (ЖО, радар) тратит и остаток
    s.keepE = Math.min(cap, (t.energyPassive || 0) * LIFE_KEEP_S);
    let d = (t.energySupply || 0) - (t.energyPassive || 0);
    if (s.thrust) { const drv = t.energyDrive || 0; if (d - drv >= 0 || s.store + (d - drv) * dt >= s.keepE) d -= drv; else s.holdThrust = B.t + 0.3; }
    s.store = Math.max(0, Math.min(cap, s.store + d * dt));
    // НЕТ ЭНЕРГИИ — СМЕРТЬ (слово пользователя 2026-12-28: «у корабля нет энергии — это тоже смерть, как и потеря всех ЖО»): живых источников (генератор, реактор)
    // не осталось и накопленное кончилось — жизнеобеспечение встало, экипаж погиб. Корабль на одних аккумуляторах гибнет, когда разрушены и они (запас 0).
    if (s.store <= 1e-6 && !s.decks.some(d => !d.dead && (d.mods || []).some(m => { const k = modKey(m); return k === 'generator' || k === 'reactor_atomic'; }))) {
      B.dmgN = (B.dmgN || 0) + 1; s.dead = true; s.deadT = B.t; s.deadWhy = 'energy'; s.killedBy = null; stat(s, 'noPowerDeath'); B.log.push({ t: B.t, ev: 'dead', ship: s.id, kind: 'energy' });
    }
  }
  function shieldsStep(B, s, dt) {
    if (!s.shields.length) return;
    const P = shieldPower(s.tot, !!s.thrust, s.shields, dt, Math.max(0, s.store - (s.keepE || 0)), true);   // сверх остатка на ЖО s.shieldOn = P.on;   // общее правило (ships.js): из накопленного (energyStep)
    if (P.fromStore) { s.store -= P.fromStore; stat(s, 'storeUsed', P.fromStore); }
    if (P.on) shieldRegen(s.shields, dt, P.pool);
  }

  // ==================== ЭТАП 4: СТОЛКНОВЕНИЯ И ВЗРЫВЫ (ТЗ §10.4) ====================
  // СТОЛКНОВЕНИЕ КОРАБЛЕЙ (слова пользователя 2026-12-26: «при столкновении урон соразмерно массе, остатку прочности секторов столкнувшихся и
  // скорости»; «откалибровать, чтоб полное уничтожение не было возможно, если оба корабля полностью целы, на планетарных скоростях, но возможно на
  // больших разгонах, примерно от трети скорости света»; «удар — только если корпуса пересекаются и по высоте»): энергия удара E = ½ μ v², μ —
  // приведённая масса, v — скорость сближения по линии центров; урон кораблю A = K × E × S_B ÷ (S_A + S_B), S — остаток прочности сектора касания
  // (крепче сектор соседа — больнее). K — по эталону: два стартовых корабля (PLAYER_START_DESIGN) лоб в лоб на c/3 разбивают друг друга целиком
  // (урон каждому = вся его прочность). На планетарных скоростях (десятки км/с, 1–10 ед./с) урон — миллионные доли. После удара корабли
  // расходятся (упругость COLLIDE_E — ДОПУЩЕНИЕ).
  const COLLIDE_E = 0.3;
  let K_COLLIDE = null;
  function kCollide() {
    if (K_COLLIDE != null) return K_COLLIDE;
    const D = findDesign(PLAYER_START_DESIGN), dur = Colony.deckDurs({ design: PLAYER_START_DESIGN }).reduce((a, x) => a + x.dur, 0);
    const m = (typeof partsTable === 'function' && partsTable() ? shipTotals(partsTable(), D, 1, null, 1, 1).mass : shipStats(D, designFuel(D)).mass) || 1, v = SHIP_LIGHT / 3;
    return (K_COLLIDE = dur / (0.5 * (m / 2) * v * v * 0.5));                   // урон = K·E·½ (сектора равны) = dur
  }
  const sectorLeft = (s, sec) => { const eff = effSector(s, sec); return s.decks.filter(d => !d.dead && d.sector === eff).reduce((a, d) => a + d.dur - d.dmg, 0); };
  // СКВОЗЬ КОРАБЛИ В РЕЖИМЕ ПОЛЁТА (слово пользователя 2026-12-31: «в режиме полёта столкновения кораблей нужно отключить — проходят сквозь, а в режиме боя
  // сталкиваются»): корабль игрока с ghost (не в ручном режиме боя) в столкновениях не участвует
  function collisions(B) {
    const L = B.ships.filter(o => alive(o) && !o.craft && !o.ghost);             // аппараты малы и вёртки — столкновения не считаем
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
      const a = L[i], b = L[j], R = a.r + b.r, dh = ((b.h + (b.dodge || 0)) - (a.h + (a.dodge || 0))) / HULL_FLAT;
      if (Math.abs(dh) >= R) continue;
      // по пути за шаг, а не по концам: на сотнях ед./с корабли проскакивали друг сквозь друга (замер 2026-12-26)
      const sx = (b.px ?? b.x) - (a.px ?? a.x), sy = (b.py ?? b.y) - (a.py ?? a.y), ex = b.x - a.x, ey = b.y - a.y, mx = ex - sx, my = ey - sy, mm = mx * mx + my * my;
      const R2 = R * R - dh * dh;                                                // касание по горизонтали с учётом разницы высот
      let k = 1;
      if (sx * sx + sy * sy > R2) {                                              // в начале шага не касались — момент первого касания
        const bq = sx * mx + sy * my, cq = sx * sx + sy * sy - R2, disc = bq * bq - mm * cq;
        if (!(mm > 1e-12) || disc < 0) continue;
        k = (-bq - Math.sqrt(disc)) / mm; if (k < 0 || k > 1) continue;
      }
      const cx = sx + mx * k, cy = sy + my * k, dl = Math.hypot(cx, cy) || 1e-9, nx = cx / dl, ny = cy / dl, vn = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;   // скорость сближения
      if (vn > 0) {
        const mu = a.mass * b.mass / (a.mass + b.mass), E = 0.5 * mu * vn * vn;
        const sa = sectorFrom(a, b.x, b.y), sb = sectorFrom(b, a.x, a.y), Sa = sectorLeft(a, sa), Sb = sectorLeft(b, sb), sum = (Sa + Sb) || 1;
        const da = kCollide() * E * Sb / sum, db = kCollide() * E * Sa / sum;
        damage(B, a, da, b.x, b.y, 'impact', b); damage(B, b, db, a.x, a.y, 'impact', a);
        stat(a, 'collisions'); stat(b, 'collisions'); fx(B, 'impact', (a.x + b.x) / 2, (a.y + b.y) / 2, (a.h + b.h) / 2);
        const J = (1 + COLLIDE_E) * vn * mu;                                     // импульс по линии центров — расходятся
        a.vx -= J / a.mass * nx; a.vy -= J / a.mass * ny; b.vx += J / b.mass * nx; b.vy += J / b.mass * ny;
      }
      const gap = Math.hypot(b.x - a.x, b.y - a.y), push = Math.max(0, (R - gap) / 2);   // не стоять друг в друге
      a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
    }
  }
  // КАМНИ ПОЛЕЙ И ПОТОКИ — кораблям в бою так же, как кораблю игрока в полёте (ТЗ §7.3а): удар камня — Colony.collideDmg × размер (0,8…1,4),
  // камень рассыпается до ухода кораблей дальше зоны видимых камней; метеорный поток — урон в секунду по плотности (Streams.DPS).
  const rockK = sz => 0.8 + 0.6 * Math.max(0, Math.min(1, (sz - 0.3) / 2.4));
  function hazards(B, s, dt) {
    const P = shooterPos(s), v = Math.hypot(s.vx, s.vy), px = s.x - s.vx * dt, py = s.y - s.vy * dt, n = Math.min(40, Math.max(1, Math.ceil(v * dt / Math.max(0.5, s.r))));
    for (const p of B.sys.planets) {
      if (p.type !== 'asteroid' || !p.sectors || Math.abs(Math.hypot(s.x, s.y) - p.a) > (p.beltHalfWidth || 1) + v * dt + Scene3D.NEAR.step * 2) continue;
      for (let i = 1; i <= n && alive(s); i++) {
        const tx = px + (s.x - px) * i / n, ty = py + (s.y - py) * i / n;
        Scene3D.rocksAround(p, tx, ty, B.t, 1, rk => {
          if (B.broken.has(rk.key) || Math.hypot(rk.x - tx, rk.y - ty, (rk.h - P.h) / HULL_FLAT) > rk.size * 0.7 + s.r) return;
          B.broken.set(rk.key, { p, r: rk.r, a0: rk.a0 }); fx(B, 'rock', rk.x, rk.y, rk.h);
          damage(B, s, Colony.collideDmg() * rockK(rk.size), rk.x, rk.y, 'rock', null); stat(s, 'rocks');
        });
      }
    }
    const q = streamRatio(B, s.x, s.y); if (q > 0) {                       // поток бьёт с той стороны, откуда частицы летят на корабль
      const F = streamFlow(B, s.x, s.y), rx = F ? F.x - s.vx : -s.vx, ry = F ? F.y - s.vy : -s.vy, rl = Math.hypot(rx, ry) || 1;
      damage(B, s, Streams.DPS * q * dt, s.x - rx / rl * 10, s.y - ry / rl * 10, 'stream', null); stat(s, 'streamSec', dt); }
  }
  function rocksBack(B) {                                                        // рассыпанный камень — снова на месте, когда все далеко
    if (!B.broken.size) return; const far = Scene3D.NEAR.step * Scene3D.NEAR.cells;
    for (const [k, b] of B.broken) { const an = b.a0 + b.p.omega * 0.9 * B.t, x = Math.cos(an) * b.r, y = Math.sin(an) * b.r;
      if (B.ships.every(s => !alive(s) || Math.hypot(s.x - x, s.y - y) > far)) B.broken.delete(k); }
  }
  // ВЗРЫВ АТОМНОГО РЕАКТОРА (слово пользователя 2026-12-26: «разрушение палубы с реактором ведёт к ядерному взрыву… корабль в щепки разносит на
  // осколки и от него ничего не остаётся, если реактор 3 уровня был, весь сектор — 2 уровня реактор, и все соседние палубы — реактора 1 уровня.
  // Волна должна наносить урон кораблям рядом — щит защищает от такого»; решения: волна 30 / 15 / 8 корпусов, у центра — как полный залп ракет
  // своего уровня, к краю — до нуля, без щита урон распределяется на все палубы сектора, обращённого к взрыву, цепная реакция — да, обломки опасны
  // только во время разлёта, потом кружат у остова и гаснут за минуту, генератор и аккумуляторы не взрываются).
  // «Полный залп ракет своего уровня» — ДОПУЩЕНИЕ: WAVE_SALVO ракет (столько пусковых у Ракетного Сторожа) × урон ракеты уровня реактора.
  const WAVE_HULLS = [8, 15, 30], WAVE_SALVO = 4, DEBRIS = { N: [6, 12, 24], SCATTER: 3, LIFE: 60, SPEED: 25 };
  const reactorTier = d => Math.max(0, ...(d.mods || []).filter(m => modKey(m) === 'reactor_atomic').map(modTier));
  // радиус волны реактора сборки (WAVE_HULLS × длина корабля) — для расстановки и расталкивания своих; 0 — реактора нет
  function waveROf(D) { if (!D) return 0; const t = Math.max(0, ...designPlaced(D).filter(p => p.key === 'reactor_atomic').map(p => p.tier)); return t > 0 ? WAVE_HULLS[t - 1] * Scene3D.hullLen(D) : 0; }
  function explode(B, s, deck) {
    const t = reactorTier(deck); if (!(t > 0) || deck.blown) return;
    deck.blown = true;
    const lost = t >= 3 ? s.decks : t === 2 ? s.decks.filter(d => d.sector === deck.sector) : s.decks.filter(d => Math.abs(d.r - deck.r) + Math.abs(d.c - deck.c) === 1);
    for (const d of lost) if (!d.dead) { d.dmg = d.dur; d.dead = true; B.pend.push({ s, d }); }   // соседние реакторы — цепной реакцией
    stat(s, 'reactorBlast'); B.log.push({ t: B.t, ev: 'reactor', ship: s.id, tier: t, deck: deck.key });
    const R = WAVE_HULLS[t - 1] * s.len, D0 = WAVE_SALVO * gunDamage('gun_missile', t), P = shooterPos(s);
    fx(B, 'nuke' + t, P.x, P.y, P.h); B.fx[B.fx.length - 1].R = R;
    for (const o of B.ships) { if (o === s || !alive(o)) continue;
      const dd = Math.hypot(o.x - P.x, o.y - P.y, (o.h + (o.dodge || 0)) - P.h); if (dd >= R) continue;
      damage(B, o, D0 * (1 - dd / R), P.x, P.y, 'wave', s); }
    for (let i = 0; i < DEBRIS.N[t - 1]; i++) { const a = B.rng() * TAU, w = DEBRIS.SPEED * (0.4 + B.rng());   // обломки: опасны, пока разлетаются
      B.debris.push({ x: P.x, y: P.y, h: P.h + (B.rng() - 0.5) * 4, vx: s.vx + Math.cos(a) * w, vy: s.vy + Math.sin(a) * w, t0: B.t, from: s.id, wreck: t < 3 ? s.id : null }); }
    if (t >= 3 || s.decks.every(d => d.dead || !(d.dur > 0)) || s.decks.some(d => d.sector === CITADEL_SECTOR && d.dead)) {
      if (!s.dead) { s.dead = true; s.deadT = B.t; s.deadWhy = 'reactor'; B.log.push({ t: B.t, ev: 'dead', ship: s.id, kind: 'reactor' }); }
      if (t >= 3) s.vapor = true;                                                // ничего не остаётся
    }
    refit(s);
  }
  function debrisStep(B, dt) {
    for (const p of B.debris) {
      const age = B.t - p.t0;
      if (age < DEBRIS.SCATTER) {                                                 // разлёт: опасны (урон — как у мелкого камня)
        p.x += p.vx * dt; p.y += p.vy * dt;
        for (const o of B.ships) { if (!alive(o) || o.id === p.from || p.hitIds && p.hitIds.includes(o.id)) continue;
          if (Math.hypot(o.x - p.x, o.y - p.y, ((o.h + (o.dodge || 0)) - p.h) / HULL_FLAT) < o.r + 0.4) { (p.hitIds = p.hitIds || []).push(o.id); damage(B, o, Colony.collideDmg() * 0.8, p.x, p.y, 'rock', null); stat(o, 'debrisHits'); } }
      } else {                                                                     // потом кружат у остова (или расходятся, если остова нет)
        const W = p.wreck && ship(B, p.wreck); if (W) { const a = Math.atan2(p.y - W.y, p.x - W.x) + 0.4 * dt, r = Math.hypot(p.x - W.x, p.y - W.y); p.x = W.x + Math.cos(a) * r; p.y = W.y + Math.sin(a) * r; }
        else { p.x += p.vx * dt * 0.2; p.y += p.vy * dt * 0.2; }
      }
    }
    B.debris = B.debris.filter(p => B.t - p.t0 < DEBRIS.LIFE);
  }

  // ==================== ЭТАП 5: ИИ БОЯ (ТЗ §10.5) ====================
  // Звено думает раз в AI.THINK с: цель — сначала меньший корабль (палуб меньше), среди равных — самый побитый, и только та, которую звено успеет
  // добить за AI.KILL_T с своим уроном в секунду (иначе — ближайшая); дистанция — по оружию звена; звено кружит вокруг цели (не стоять мишенью).
  // Корабль каждый шаг: отталкивается от соседей ближе AI.SEP корпусов (уклонение от столкновений), уходит по высоте (как F игрока) от летящей в него
  // ракеты или очереди, доворачивает бортом, когда идёт по инерции (больше орудий в секторе; щитоносец — прикрытой стороной), кинетика бьёт
  // ракету, если та долетит раньше, чем звено добьёт цель. Отход при AI.FLEE прочности — за край системы (запрет 5 с после попадания или
  // выстрела; у края под запретом — разворот с качанием по высоте); палуба реактора ниже AI.REACTOR — от своих, не уйти — к скоплению врагов.
  // Уходящих добивают, только когда других живых целей нет. Все числа — ДОПУЩЕНИЯ, подгоняются прогонами.
  const CRAFT_SEE = 1500;
  const AI = { CRAFT_BACK: 2, CRAFT_WEAVE: 0.35, LULL: 60, FACE: 'cycle', FACE_A: null, FACE_SH: 1, SCREEN_K: 0.8, SCREEN_BACK: 2, SCREEN_W: 45, ESCORT_R: 240, ESCORT_HOLD: 60, BOMBER_K: 4, CRAFT_H: 10, CARRIER_R: 540, SHIELD_ARC: Math.PI / 2, OUTRANGE: 1.2, ANG_N: 9, LANE: 60, SPREAD: 90, KITE_SHARE: 0.6, BEAM_SHARE: 0.6, BEAM_KEEP: 0, BEAM_ACC: 0.9, FLANK: 0.35, BEAM_STEP: 0.5, BEAM_V: 2, BEAM_LEAD: 3, BEAM_ARC: 0.6, KITE: 1.3, KITE_BACK: 1.8, MISSILE_P: 0.35, HORIZON: 30, REACH: 1.5, KEEP_IN: 0.85, THINK: 0.5, KILL_T: 30, ORBIT: 0.35, SEP: 4, FLEE: 0.3, REACTOR: 0.3, DODGE_T: 1.5, EDGE_IN: 0.97, EDGE_OUT: 0.9, LOCK: 5 };
  const hpLeft = s => s.decks.reduce((a, d) => a + Math.max(0, d.dur - d.dmg), 0);
  const hpAll = s => s.hp0 || (s.hp0 = s.decks.reduce((a, d) => a + d.dur, 0));
  const hpFrac = s => hpLeft(s) / Math.max(1, hpAll(s));
  // Вероятность попадания одного снаряда кинетики на расстоянии d по цели радиуса r: разлёт GUN_SPREAD × d поперёк и по высоте (квадрат), сечение
  // корпуса — эллипс, сплюснутый по высоте (HULL_FLAT). Луч — 1 (свет мгновенен), ракета — AI.MISSILE_P (замер этапа 3: 3–4 попадания из 8–12).
  const pShell = (g, d, r) => Math.min(1, Math.PI * r * r * HULL_FLAT / (4 * Math.pow(GUN_SPREAD[g.tier - 1] * Math.max(1, d), 2)));
  // ожидаемая доля урона снаряда с неконтактным подрывом: прямое попадание — целиком, подрыв рядом (до r + SHELL_FUSE) — × SHELL_FUSE_K
  const pShellDmg = (g, d, r) => { const p0 = pShell(g, d, r), p1 = Math.min(1, Math.PI * (r + SHELL_FUSE) ** 2 / (4 * Math.pow(GUN_SPREAD[g.tier - 1] * Math.max(1, d), 2))); return p0 + SHELL_FUSE_K * Math.max(0, p1 - p0); };
  const pGun = (g, d, r) => g.key === 'gun_kinetic' ? pShellDmg(g, d, r) : g.key === 'gun_missile' ? AI.MISSILE_P : 1;
  // Ожидаемый урон в секунду орудия по цели на расстоянии d (луч — со спадом урона по дальности).
  const gunDps = (g, d, r) => g.dead || d > g.range ? 0 : gunBurstDamage(g.key, g.tier) * pGun(g, d, r) * (g.key === 'gun_energy' ? falloff(GUN_RULES.gun_energy.dmg, d / g.range) : 1) / gunCycle(g.key);
  const dpsAt = (s, d, r = 3) => s.guns.reduce((a, g) => a + gunDps(g, d, r), 0);
  // Предпочтительная дистанция корабля: кинетика — 0,3 её дальности, луч — 1/3 (спад квадратичный), ракеты — между missileMin × 1,3 и 0,8 дальности.
  function prefRange(s) {
    const g = s.guns.filter(x => !x.dead); if (!g.length) return Infinity;
    const r = []; for (const x of g) r.push(x.key === 'gun_kinetic' ? 0.3 * x.range : x.key === 'gun_energy' ? x.range / 3 : Math.max(missileMin(x.tier) * 1.3, 0.6 * x.range));
    r.sort((a, b) => a - b); return r[Math.floor(r.length / 2)];
  }
  const fleeing = s => s.mode === 'flee';
  const enemiesOf = (B, side, withFlee) => B.ships.filter(o => alive(o) && !o.craft && o.side !== side && (withFlee || !fleeing(o)));
  function wingThink(B, W) {
    const L = W.ships.map(i => ship(B, i)).filter(s => alive(s) && s.mode !== 'flee' && s.mode !== 'reactor');
    if (!L.length) return;
    const lead = L[0];
    if (lead.kite) return;                                                       // ведущий ракетного звена уходит от сближения — звено за ним (shipThink)
    let foes = enemiesOf(B, W.side, false); if (!foes.length) foes = enemiesOf(B, W.side, true);   // уходящих — только если больше некого
    if (!foes.length) { for (const s of L) order(B, s.id, { kind: 'stop' }); return; }
    const wingDps = (d, r) => L.reduce((a, s) => a + dpsAt(s, d, r), 0);
    const cand = foes.map(o => { const d = Math.hypot(o.x - lead.x, o.y - lead.y); return { o, d, n: o.decks.length, f: hpFrac(o), killT: (hpLeft(o) + o.shields.reduce((a, h) => a + h.charge, 0)) / Math.max(1e-6, wingDps(Math.min(d, prefRange(lead)), o.r)) }; });
    // досягаемые — ближе AI.REACH дальности ведущего; среди них «меньший → побитый», если звено успеет добить; иначе — ближайший.
    // Цель держится, пока жива, досягаема и её по-прежнему можно добить (или добивать больше некого) — без перескоков каждые полсекунды.
    const reach = AI.REACH * Math.max(1, ...lead.guns.filter(g => !g.dead).map(g => g.range));
    const near = cand.filter(c => c.d <= reach), ok = near.filter(c => c.killT <= AI.KILL_T);
    const cur = cand.find(c => c.o.id === W.target);
    const pick = cur && cur.d <= reach && (cur.killT <= AI.KILL_T || !ok.length) ? cur
      : ok.length ? ok.sort((a, b) => a.n - b.n || a.f - b.f || a.d - b.d)[0] : cand.sort((a, b) => a.d - b.d)[0];
    // ТАКТИКА ЛУЧЕВЫХ ЗВЕНЬЕВ (слова пользователя 2026-12-28: «логичнее сначала сближаться, а потом отдаляться, меняя курс, и разбиваться на фланги, чтоб
    // заставить разделиться врага, или вести огонь с разных сторон, чтоб пробить щиты»; «да, делай все три пункта, исходить нужно из того, какие орудия
    // преобладают, и от скорости врага»): звено, где урон лучей — не меньше AI.BEAM_SHARE урона звена, ведёт бой по beamWing (ниже); прочие — как прежде.
    if (beamShare(L) >= AI.BEAM_SHARE) { beamWing(B, W, L, lead, pick.o, reach); return; }
    W.target = pick.o.id;
    for (const s of L) s.target = pick.o.id;
    // место звена: на предпочтительной дистанции ведущего от цели, сдвинутое по кругу (облёт)
    // ДАЛЬНОБОЙНЫЙ ДЕРЖИТ ДИСТАНЦИЮ (слово пользователя 2026-12-26: «нужно ещё учесть дальность, чтоб лазерные корабли делали ставку на скорость
    // и умели держать дистанцию»): бьём дальше цели — встаём за её дальностью (AI.OUTRANGE × её наибольшая дальность), но в своей (0,9);
    // цель подходит — точка отходит вместе с ней (звено отступает, пока хватает скорости).
    const T = pick.o, ownR = Math.max(...lead.guns.filter(g => !g.dead).map(g => g.range), 1), foeR = Math.max(0, ...T.guns.filter(g => !g.dead).map(g => g.range));
    let R = ownR * 0.9 > foeR * AI.OUTRANGE ? Math.min(ownR * 0.9, Math.max(prefRange(lead), foeR * AI.OUTRANGE)) : Math.min(prefRange(lead), ownR * 0.9);
    if (lead.hangar && lead.hangar.length) R = Math.max(R, AI.CARRIER_R, foeR * AI.OUTRANGE);   // носитель держится поодаль — бьют его аппараты
    // КОРАБЛЬ РАДИОПОДАВЛЕНИЯ (модулей РЭБ больше, чем орудий — ecmShip; орудие одно-два — на бой один на один и ПВО, слово пользователя 2026-12-31; слово пользователя 2026-12-31: «уклоняется от боя, воздействуя на корабли на расстоянии, помогая
    // союзникам»): держится на ECM.STAND радиуса подавления от цели — внутри действия РЭБ (50 % радара), как можно дальше от её орудий
    if (ecmShip(lead)) R = ECM.STAND * ECM.R_K * ecmRadar(lead);
    W.orbit = (W.orbit || (B.rng() < 0.5 ? -1 : 1));
    // УГОЛ АТАКИ — С ОГЛЯДКОЙ НА СВОИХ (слово пользователя 2026-12-26: «чтоб ракеты не били по своим, важно держать дистанцию между членами
    // звена и так же важно правильно выбирать угол атаки относительно других союзников, куда вообще летит звено, чтоб не мешать другим звеньям»):
    // точка у цели — из AI.ANG_N вариантов вокруг нынешнего пеленга; штраф — свои корабли других звеньев у линии огня «точка → цель» (ближе
    // AI.LANE) и близость к другим своим звеньям (ближе AI.SPREAD), предпочтение — нынешний пеленг и своя сторона облёта.
    const a0 = Math.atan2(lead.y - T.y, lead.x - T.x), mates = B.ships.filter(o => alive(o) && o.side === W.side && o.wing !== W.id && !o.craft);
    let a = a0 + W.orbit * AI.ORBIT, bestS = -Infinity;
    for (let k = -(AI.ANG_N >> 1); k <= (AI.ANG_N >> 1); k++) {
      const ak = a0 + (k + W.orbit) * AI.ORBIT, px = T.x + Math.cos(ak) * R, py = T.y + Math.sin(ak) * R;
      let sc = -Math.abs(k) * 0.3;
      const dx = T.x - px, dy = T.y - py, l2 = dx * dx + dy * dy || 1;
      for (const o of mates) {
        const u = Math.max(0, Math.min(1, ((o.x - px) * dx + (o.y - py) * dy) / l2)), dl = Math.hypot(o.x - (px + dx * u), o.y - (py + dy * u));
        if (dl < AI.LANE) sc -= 3 * (1 - dl / AI.LANE);
        const dp = Math.hypot(o.x - px, o.y - py); if (dp < AI.SPREAD) sc -= 1.5 * (1 - dp / AI.SPREAD);
      }
      if (sc > bestS) { bestS = sc; a = ak; }
    }
    let mx = T.x + Math.cos(a) * R, my = T.y + Math.sin(a) * R; const mr = Math.hypot(mx, my), lim = AI.KEEP_IN * B.sys.radius;
    if (mr > lim) { mx *= lim / mr; my *= lim / mr; }                            // бой — внутри системы: за край уходит только отходящий
    order(B, lead.id, { kind: 'move', wing: true, x: mx, y: my, vmax: Math.max(lead.accel * 6, 40) });
    for (const s of L.slice(1)) if (s.mode !== 'flee' && !s.kite) order(B, s.id, { kind: 'follow', id: lead.id });
  }
  // Доля урона лучей в уроне звена (ожидаемый урон нажатия ÷ цикл, по живым орудиям).
  function beamShare(L) { let b = 0, t = 0; for (const s of L) for (const g of s.guns) { if (g.dead) continue; const v = gunBurstDamage(g.key, g.tier) / gunCycle(g.key); t += v; if (g.key === 'gun_energy') b += v; } return t > 0 ? b / t : 0; }
  // ЛУЧЕВОЕ ЗВЕНО: (1) ОБЩАЯ ЦЕЛЬ — у всех лучевых звеньев стороны одна (B.beamTgt), пока она жива и досягаема (× 1,5): бьют её с разных сторон — урон
  // приходит в разные секторы, и щиты одной стороны садятся быстрее; (2) ФЛАНГИ — звенья расходятся веером ± AI.FLANK от оси «цель → центр своих»
  // (одно звено — по своей стороне облёта); (3) ДИСТАНЦИЯ — ПО ДАЛЬНОСТИ И СКОРОСТИ ВРАГА: бьём дальше цели (своя × 0,9 > её × AI.OUTRANGE) и звено не
  // медленнее неё (разгон ≥ AI.BEAM_ACC её) — держимся сразу за её дальностью (× AI.OUTRANGE; AI.BEAM_KEEP — доля своей дальности, если держаться дальше:
  // 0,75 давала лучам 2 ур. слабый урон из-за спада, замер 2026-12-28); цель подошла ближе
  // держимся (с запасом на её сближение, ниже) — отход дугой (пеленг сдвигается на AI.BEAM_ARC в сторону облёта: курс меняется, а не прямо назад); цель быстрее —
  // отрываться бесполезно: прежняя точка (за её дальностью или на предпочтительной), но с флангов; не бьём дальше — предпочтительная дистанция с флангов.
  // Числа — ДОПУЩЕНИЯ, проверка — node tools/battle-types.js --duel.
  function beamWing(B, W, L, lead, T0, reach) {
    const side = W.side, bt = (B.beamTgt = B.beamTgt || {}), cur = bt[side] != null ? ship(B, bt[side]) : null;
    const T = alive(cur) && !fleeing(cur) && Math.hypot(cur.x - lead.x, cur.y - lead.y) <= reach * 1.5 ? cur : T0; bt[side] = T.id;
    W.target = T.id; for (const s of L) s.target = T.id;
    const ownR = Math.max(...lead.guns.filter(g => !g.dead).map(g => g.range), 1), foeR = Math.max(0, ...T.guns.filter(g => !g.dead).map(g => g.range));
    // ОТХОД С БОЕМ — ТОЛЬКО КОРМОВЫМИ ЛУЧАМИ (замер 2026-12-28: звенья с лучами в носу, отходя, отворачивались от цели и молчали): лучи, смотрящие назад
    // (|направление| > 90°), — не меньше половины лучей ведущего; иначе звено не отходит, а держится на дистанции носом к цели (точка — прежняя, без запаса и дуги)
    const bl = lead.guns.filter(g => !g.dead && g.key === 'gun_energy'), rear = bl.length && bl.filter(g => Math.abs(ang(g.dir)) > Math.PI / 2).length >= bl.length / 2;
    const acc = Math.min(...L.map(s => s.accel)), faster = acc >= AI.BEAM_ACC * (T.accel || 0) && rear, outR = ownR * 0.9 > foeR * AI.OUTRANGE;
    const d = Math.hypot(T.x - lead.x, T.y - lead.y);
    let R = outR ? (faster ? Math.max(foeR * AI.OUTRANGE, ownR * AI.BEAM_KEEP) : Math.min(ownR * 0.9, Math.max(prefRange(lead), foeR * AI.OUTRANGE))) : Math.min(prefRange(lead), ownR * 0.9);
    // ЗАПАС НА СКОРОСТЬ ВРАГА (замер 2026-12-28: кинетика сближалась до 2 а. е./с, отход начинался поздно): бьём дальше и не медленнее — держимся дальше на путь,
    // который цель пройдёт за AI.BEAM_LEAD с своего сближения (не дальше 0,9 своей дальности); ближе этой дистанции — отход
    const vc = Math.max(0, ((T.vx - lead.vx) * (lead.x - T.x) + (T.vy - lead.vy) * (lead.y - T.y)) / Math.max(1e-6, d));
    if (outR && faster) R = Math.min(ownR * 0.9, Math.max(R, foeR * AI.OUTRANGE + vc * AI.BEAM_LEAD));
    // КУДА БИТЬ (слово пользователя 2026-12-28: «бить одну цель с разных сторон по разным щитам; смысл бить туда, где щита нет, либо бить
    // концентрированно в один щит»): заряд щитов цели по шести секторам (щит прикрывает свой и два соседних); есть секторы без заряда — звенья делят их
    // между собой (с разных сторон, ближайшие к своему строю — первыми); все прикрыты — все звенья бьют в самый слабый сектор кучно (± AI.FLANK).
    // Пеленг — от курса цели (сектор крутится вместе с ней), пересчёт — каждое раздумье звена.
    const own = B.ships.filter(o => alive(o) && o.side === side && !o.craft), cx = own.reduce((q, o) => q + o.x, 0) / own.length, cy = own.reduce((q, o) => q + o.y, 0) / own.length;
    const bw = B.wings.filter(w => w.side === side && w.ships.some(j => { const x = ship(B, j); return alive(x) && x.mode !== 'flee'; }) && beamShare(w.ships.map(j => ship(B, j)).filter(alive)) >= AI.BEAM_SHARE).map(w => w.id);
    const n = bw.length, i = Math.max(0, bw.indexOf(W.id));
    W.orbit = (W.orbit || (B.rng() < 0.5 ? -1 : 1));
    const C = [0, 0, 0, 0, 0, 0]; for (const h of T.shields) if (!h.dead && h.charge > 1e-6) for (const c of h.cover) C[c] += h.charge;
    const secA = k => T.heading + SECTOR_MID[k], home = Math.atan2(cy - T.y, cx - T.x), angD = (x, y) => Math.abs(ang(x - y));
    const open = [0, 1, 2, 3, 4, 5].filter(k => C[k] <= 1e-6).sort((x, y) => angD(secA(x), home) - angD(secA(y), home));
    let a;
    if (open.length) a = secA(open[i % open.length]) + (n > open.length ? (Math.floor(i / open.length) % 2 ? -1 : 1) * AI.FLANK : 0);
    else { const w = C.indexOf(Math.min(...C)); a = secA(w) + (n > 1 ? -AI.FLANK + 2 * AI.FLANK * i / (n - 1) : 0); }
    // ОБХОД, А НЕ СКВОЗЬ (слово пользователя 2026-12-28: «лучевые идут в лоб на врага, при этом их орудия сзади»; замер: точка стояла по ту сторону цели —
    // пеленг на 100–133° от нынешнего, звено летело к ней сквозь строй врага и проскакивало до 3,5 а. е.): пеленг точки сдвигается от нынешнего пеленга звена
    // не больше AI.BEAM_STEP за раздумье — звено обходит цель по кругу на своей дистанции.
    const now = Math.atan2(lead.y - T.y, lead.x - T.x), turn = ang(a - now); a = now + Math.max(-AI.BEAM_STEP, Math.min(AI.BEAM_STEP, turn));
    const off = ang(a - home);
    if (outR && faster && foeR > 0 && d < R) { a += (off >= 0 ? 1 : -1) * AI.BEAM_ARC; stat(lead, 'beamKiteSec', AI.THINK); }   // отход дугой
    // У КРАЯ — ВДОЛЬ КРАЯ (слово пользователя 2026-12-28: «в боевой комнате корабли вылетают за её пределы»; замер: отход лучевых уводил бой к краю, кинетика
    // в погоне проскакивала его и снималась с боя «вынесло»): точка за AI.KEEP_IN радиуса системы — пеленг поворачивается шагами 0,3 рад в обе стороны до
    // первой точки внутри (бой кружит внутри системы); не нашлась — прежнее подтягивание к центру
    const lim = AI.KEEP_IN * B.sys.radius; let mx = null, my = null;
    for (const k of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) { const ak = a + k * 0.3, x = T.x + Math.cos(ak) * R, y = T.y + Math.sin(ak) * R; if (Math.hypot(x, y) <= lim) { mx = x; my = y; break; } }
    if (mx == null) { mx = T.x + Math.cos(a) * R; my = T.y + Math.sin(a) * R; const mr = Math.hypot(mx, my); if (mr > lim) { mx *= lim / mr; my *= lim / mr; } }
    // подход — не быстрее AI.BEAM_V секунд своего разгона: на 6 с (как у прочих звеньев) лучевое звено подлетало со скоростью 1,6 а. е./с и, пока
    // разворачивалось кормой (лучами) к цели, проскакивало внутрь дальности кинетики
    order(B, lead.id, { kind: 'move', wing: true, x: mx, y: my, vmax: Math.max(lead.accel * AI.BEAM_V, 20) });
    for (const s of L.slice(1)) if (s.mode !== 'flee' && !s.kite) order(B, s.id, { kind: 'follow', id: lead.id });
  }
  // Угрозы кораблю: ракета врага, что летит в него и долетит за AI.DODGE_T с; снаряды врага в пути, что пройдут ближе 3 корпусов.
  function threats(B, s) {
    let missile = null, mt = Infinity, shells = 0;
    for (const p of B.shots) { if (p.side === s.side) continue;
      const dx = s.x - p.x, dy = s.y - p.y, d = Math.hypot(dx, dy), vr = (p.vx * dx + p.vy * dy) / Math.max(1e-6, d);
      if (vr <= 0) continue; const t = d / vr;
      if (p.kind === 'missile' && p.T === s.id) { if (t < mt) { mt = t; missile = p; } }
      else if (p.kind === 'shell' && t < AI.DODGE_T) { const cx = p.x + p.vx * t, cy = p.y + p.vy * t; if (Math.hypot(cx - s.x, cy - s.y) < 3 * s.r) shells++; } }
    return { missile, mt, shells };
  }
  // Курс «бортом»: куда повернуть нос, чтобы больше орудий смотрело на цель (щитоносец — прикрытым сектором к ней).
  // РЕЖИМ РАЗВОРОТА — AI.FACE (опыт, слова пользователя 2026-12-26: «может симметрия, может фокус, а может круговое вращение, чтоб перезарядки почти
  // не было: пока один борт ведёт огонь, второй перезаряжается»): 'shield' — заряженным щитом к цели (без щита — больше орудий); 'guns' — больше орудий
  // на цель; 'ready' — больше ГОТОВЫХ орудий (вес орудия — доля пройденной перезарядки, луч — его заряд) плюс AI.FACE_SH за заряженный щит к цели:
  // разряженный борт уходит из-под цели, заряженный выходит к ней. AI.FACE_A — свой режим только стороне А (опыты: сравнить при том же противнике).
  const faceMode = s => (s.side === 0 && AI.FACE_A) || AI.FACE;
  // РЕЖИМ 'cycle' (слово пользователя 2026-12-27: «режим щит, пока орудия перезаряжаются, а потом по оружиям ориентир»; до того корабли маневрировали носом
  // по тяге и держали цель вне сектора — лучи 90° ждали сектор ≈ 37 с из 76 с боя): есть орудие, готовое к выстрелу (или уже ведущее очередь / луч), и цель
  // в его дальности — курс, при котором на цель смотрит больше таких орудий (fireHead), и он главнее манёвра; все на перезарядке — заряженным щитом к цели.
  const gunHot = (B, g) => !g.dead && (g.burst || g.beam || (g.key === 'gun_energy' ? (g.q ?? 1) >= 1 : B.t >= (g.ready || 0)));
  function fireHead(B, s, T) {
    const to = Math.atan2(T.y - s.y, T.x - s.x), d = Math.hypot(T.x - s.x, T.y - s.y), G = s.guns.filter(g => gunHot(B, g) && d <= g.range);
    if (!G.length) return null;
    let bestA = null, bestV = 0;
    for (let k = 0; k < 24; k++) { const h = to - k * Math.PI / 12; let v = 0;
      for (const g of G) if (g.full || Math.abs(ang(to - h - g.dir)) <= g.half) v += 1;
      v -= 0.01 * Math.abs(ang(h - s.heading));
      if (v > bestV) { bestV = v; bestA = h; } }
    return bestA;
  }
  function shieldHead(s, T) {
    if (!s.shields.some(h => !h.dead && h.charge > h.cap * 0.2)) return null;
    const to = Math.atan2(T.y - s.y, T.x - s.x), cnt = [0, 0, 0, 0, 0, 0]; for (const h of s.shields) if (!h.dead && h.charge > 0) for (const c of h.cover) cnt[c]++;
    return to - [0, 60, 120, 180, -120, -60][cnt.indexOf(Math.max(...cnt))] * Math.PI / 180;
  }
  function facingFor(B, s, T) {
    const to = Math.atan2(T.y - s.y, T.x - s.x), mode = faceMode(s);
    if (mode === 'ready' || mode === 'guns') {
      let bestA = s.heading, bestV = -1;
      for (let k = 0; k < 24; k++) { const h = to - k * Math.PI / 12; let v = 0;
        for (const g of s.guns) { if (g.dead || !(g.full || Math.abs(ang(to - h - g.dir)) <= g.half)) continue;
          v += mode === 'guns' ? 1 : g.key === 'gun_energy' ? (g.q ?? 1) : Math.max(0, Math.min(1, 1 - ((g.ready || 0) - B.t) / gunCycle(g.key))); }
        if (mode === 'ready') { const sec = sectorOfAngle(to - h); if (s.shields.some(x => !x.dead && x.charge > x.cap * 0.2 && x.cover.includes(sec))) v += AI.FACE_SH; }
        v -= 0.01 * Math.abs(ang(h - s.heading));                                   // при равенстве — ближе к нынешнему курсу
        if (v > bestV) { bestV = v; bestA = h; } }
      return bestA;
    }
    if (s.shields.some(h => !h.dead && h.charge > 0)) {
      const cnt = [0, 0, 0, 0, 0, 0]; for (const h of s.shields) if (!h.dead && h.charge > 0) for (const c of h.cover) cnt[c]++;
      const best = cnt.indexOf(Math.max(...cnt)), center = [0, 60, 120, 180, -120, -60][best] * Math.PI / 180;
      return to - center;
    }
    let bestA = s.heading, bestN = -1;
    for (let k = 0; k < 12; k++) { const h = to - k * Math.PI / 6; let n = 0;
      for (const g of s.guns) if (!g.dead && (g.full || Math.abs(ang(to - h - g.dir)) <= g.half)) n++;
      if (n > bestN) { bestN = n; bestA = h; } }
    return bestA;
  }
  // дальность живых лучей корабля — одна на мгновение B.t (орудия гибнут только от урона — вне aiStep): не перебирать орудия каждого врага каждым кораблём
  const beamR = (B, o) => { if (B.bRt !== B.t) { B.bRt = B.t; B.bR = []; } const r = B.bR[o.id];
    return r != null ? r : (B.bR[o.id] = Math.max(0, ...o.guns.filter(g => !g.dead && g.key === 'gun_energy').map(g => g.range))); };
  function shipThink(B, s, dt) {
    if (s.ext) return;                                                          // корабль игрока — без ИИ
    // реактор: палуба реактора ниже AI.REACTOR — от своих; не уйти (медленнее ближнего врага или запрет) — к скоплению врагов
    const rd = s.decks.find(d => !d.dead && (d.mods || []).some(m => modKey(m) === 'reactor_atomic'));
    if (rd && (rd.dur - rd.dmg) / rd.dur < AI.REACTOR && s.mode !== 'flee') s.mode = 'reactor';
    if (s.mode !== 'reactor' && s.mode !== 'flee' && hpFrac(s) < AI.FLEE) { s.mode = 'flee'; stat(s, 'fleeAt', B.t); B.log.push({ t: B.t, ev: 'flee', ship: s.id }); }
    const locked = B.t - (s.hitT ?? -1e9) < AI.LOCK || B.t - (s.shotT ?? -1e9) < AI.LOCK;
    if (s.mode === 'flee') {
      const R = B.sys.radius, r = Math.hypot(s.x, s.y) || 1;
      if (r > R * AI.EDGE_IN && locked) { s.edgeTurn = true; order(B, s.id, { kind: 'move', x: s.x * 0.85, y: s.y * 0.85 }); }   // у края под запретом — разворот
      else if (!s.edgeTurn || r < R * AI.EDGE_OUT) { s.edgeTurn = false;
        const foes = enemiesOf(B, s.side, true), ex = foes.length ? foes.reduce((a, o) => a + o.x, 0) / foes.length : 0, ey = foes.length ? foes.reduce((a, o) => a + o.y, 0) / foes.length : 0;
        let ux = s.x - ex, uy = s.y - ey; const ul = Math.hypot(ux, uy) || 1; ux /= ul; uy /= ul;
        const ox = s.x / r, oy = s.y / r; let dx = ux + ox, dy = uy + oy; const dl = Math.hypot(dx, dy) || 1;   // от врагов и наружу
        order(B, s.id, { kind: 'move', x: s.x + dx / dl * R * 2.5, y: s.y + dy / dl * R * 2.5 }); }
    } else if (s.mode === 'reactor') {
      const foes = enemiesOf(B, s.side, true), near = foes.reduce((a, o) => Math.min(a, Math.hypot(o.x - s.x, o.y - s.y)), Infinity), fast = foes.some(o => o.accel > s.accel && Math.hypot(o.x - s.x, o.y - s.y) < 3 * prefRange(o));
      if (fast || locked) { const ex = foes.reduce((a, o) => a + o.x, 0) / Math.max(1, foes.length), ey = foes.reduce((a, o) => a + o.y, 0) / Math.max(1, foes.length); order(B, s.id, { kind: 'move', x: ex, y: ey }); s.ramming = true; }
      else { const fr = B.ships.filter(o => alive(o) && o.side === s.side && o !== s); const fx2 = fr.reduce((a, o) => a + o.x, 0) / Math.max(1, fr.length), fy2 = fr.reduce((a, o) => a + o.y, 0) / Math.max(1, fr.length);
        let dx = s.x - fx2, dy = s.y - fy2; const dl = Math.hypot(dx, dy) || 1; order(B, s.id, { kind: 'move', x: s.x + dx / dl * 600, y: s.y + dy / dl * 600 }); }
      if (!(near < Infinity)) order(B, s.id, { kind: 'stop' });
    }
    // РАКЕТНЫЙ ДЕРЖИТ ДИСТАНЦИЮ (слово пользователя 2026-12-26: «не надо все орудия делать только ракетными… или сразу держать дистанцию как
    // можно дальше, уходя от сближения»): ракеты дают больше AI.KITE_SHARE огня корабля, а враг ближе AI.KITE × запрета ракет — корабль выходит
    // из строя и уходит от врага (ведущий — со звеном); дистанция снова больше AI.KITE_BACK × запрета — в строй.
    if (s.mode !== 'flee' && s.mode !== 'reactor') {
      const mg = s.guns.filter(g => !g.dead && g.key === 'gun_missile'), all = s.guns.filter(g => !g.dead).reduce((a, g) => a + gunBurstDamage(g.key, g.tier), 0);
      const share = all > 0 ? mg.reduce((a, g) => a + gunBurstDamage(g.key, g.tier), 0) / all : 0;
      if (share > AI.KITE_SHARE) {
        const mMin = Math.max(...mg.map(g => missileMin(g.tier))), foes = enemiesOf(B, s.side, true);
        let nf = null, nd = Infinity; for (const o of foes) { const d = Math.hypot(o.x - s.x, o.y - s.y); if (d < nd) { nd = d; nf = o; } }
        if (nf && nd < AI.KITE * mMin) s.kite = true; else if (!nf || nd > AI.KITE_BACK * mMin) s.kite = false;
        if (s.kite && nf) { const ux = (s.x - nf.x) / (nd || 1), uy = (s.y - nf.y) / (nd || 1), R2 = B.sys.radius * AI.KEEP_IN;
          let tx = s.x + ux * mMin, ty = s.y + uy * mMin; const tr = Math.hypot(tx, ty); if (tr > R2) { tx *= R2 / tr; ty *= R2 / tr; }
          order(B, s.id, { kind: 'move', x: tx, y: ty }); stat(s, 'kiteSec', dt); }
      } else s.kite = false;
    }
    // уклонение по высоте: ракета в меня скоро долетит или очередь пройдёт рядом
    const th = threats(B, s);
    if ((th.missile && th.mt < AI.DODGE_T) || th.shells > 2) s.dodgeUntil = B.t + AI.DODGE_T;
    const [lo, hi] = Scene3D.ROCK_H, held = B.t < (s.dodgeUntil || 0) || s.edgeTurn;
    dodgeStep(s, held, Math.hypot(s.vx, s.vy), s.accel, dt, lo - s.h, hi - s.h, B.rng);   // то же правило, что F игрока (ships.js)
    s.vh = s.dodgeV;
    aaPlan(B, s);
    // борт к цели, когда идём по инерции
    const T = ship(B, s.target); s.face = alive(T) && s.mode !== 'flee' ? facingFor(B, s, T) : null;
    // ЩИТОМ К ЛУЧАМ (слово пользователя 2026-12-26: «нужно научить ИИ поворачиваться щитом к лучам»; «кинетике важно иметь щиты спереди,
    // чтоб заходить на корабли лучевые»): есть заряженный щит, а враг с лучами достаёт до нас — нос так, чтобы к нему смотрела сторона с
    // наибольшим зарядом щитов (facingFor), и на тяге тоже, если тянуть надо не дальше AI.SHIELD_ARC от этого курса (stepShip/steer).
    s.shieldFace = null;
    if (s.mode !== 'flee' && s.shields.some(h => !h.dead && h.charge > h.cap * 0.2)) {
      let L = null, ld = Infinity;
      for (const o of B.ships) { if (!alive(o) || o.side === s.side) continue;
        const r = beamR(B, o); if (!r) continue;
        const d = Math.hypot(o.x - s.x, o.y - s.y); if (d < r * 1.1 && d < ld) { ld = d; L = o; } }
      if (L && faceMode(s) === 'shield') s.shieldFace = facingFor(B, s, L);
    }
    s.fireFace = null;
    if (faceMode(s) === 'cycle' && s.mode !== 'flee') {   // цель — своя, а вне дальности готовых орудий — ближайший видимый враг в ней
      let F = alive(T) ? fireHead(B, s, T) : null;
      if (F == null) { const R = Math.max(0, ...s.guns.filter(g => gunHot(B, g)).map(g => g.range)); let N = null, nd = R;
        for (const o of B.ships) { if (!alive(o) || o.side === s.side || o.craft || !seen(B, s.side, o)) continue; const d = Math.hypot(o.x - s.x, o.y - s.y); if (d <= nd) { nd = d; N = o; } }
        if (N) F = fireHead(B, s, N); }
      s.fireFace = F; if (F == null && alive(T)) s.shieldFace = shieldHead(s, T); }
  }
  // ПВО — ОЦЕНКА РИСКА НА КАЖДОЕ КИНЕТИЧЕСКОЕ ОРУДИЕ (слово пользователя 2026-12-26: «кинетике нужно прикидывать, что эффективнее — сбивать
  // ракеты или бить врага: враг далеко — лучше сбивать ракеты, близко — быстрее уничтожить врага раньше, чем его ракеты уничтожат его; оценивать
  // риски либо распределять кинетику — часть на ПВО, часть на урон»). Обе ценности — в единицах урона за одну очередь:
  //  • бить врага = ожидаемый урон очереди × (1 + его урон в секунду по нам × AI.HORIZON ÷ его остаток прочности) — урон врагу укорачивает
  //    его жизнь и снимает долю его будущего огня; близко попадания чаще — выгоднее бить;
  //  • сбить ракету = её урон × вероятность сбить её очередью (ожидаемые попадания × урон снаряда ÷ здоровье ракеты, не больше 1) ÷ число
  //    орудий, уже взявших её; ракета — враждебная, летит в любой корабль нашей стороны, в дальности орудия и долетит не раньше подлёта очереди.
  // Орудия распределяются жадно: каждое берёт то, что ценнее сейчас, — часть уходит на ПВО, часть на урон сама собой.
  // ПВО И КИНЕТИКОЙ, И ЛУЧАМИ (слово пользователя 2026-12-26: «ПВО может работать и кинетика, и лучи, лучи вроде как более эффективны из-за
  // точности»): угрозы — ракеты врага, летящие в нашу сторону, и аппараты врага в дальности орудия; ценность угрозы — урон ракеты или урон
  // аппарата за AI.CRAFT_H с, × вероятность убить за нажатие (кинетика — по разлёту и подрыву, луч — без промаха, аппарат уклоняется CRAFT_KIND[уровень].evade)
  // ÷ (1 + число орудий, уже взявших её); бить врага — как прежде. Орудие берёт то, что ценнее.
  // Угрозы стороне — одни на мгновение B.t для всех её кораблей (ракеты и урон в aiStep не меняются; аппараты — только в craftThink, он сбрасывает B.aaT);
  // корабль добавляет лишь своё расстояние до угрозы.
  function aaBase(B, side) {
    if (B.aaT !== B.t) { B.aaT = B.t; B.aaB = {}; } if (B.aaB[side]) return B.aaB[side];
    const L = B.aaB[side] = [];
    for (const p of B.shots) if (p.kind === 'missile' && !p.dead && p.side !== side) { const tgt = ship(B, p.T); if (!alive(tgt) || tgt.side !== side) continue;
      const dT = Math.hypot(p.x - tgt.x, p.y - tgt.y), vr = Math.max(1, Math.hypot(p.vx - tgt.vx, p.vy - tgt.vy)); L.push({ o: p, eta: dT / vr, hp: p.hp, val: p.dmg, r: MIS_R, ev: 0 }); }
    // бомбардировщики — выше прочих аппаратов (слово пользователя 2026-12-26: «то же и для средств ПВО», вслед за приоритетом истребителей): × AI.BOMBER_K
    for (const o of B.ships) if (o.craft && alive(o) && o.side !== side) { const C = CRAFT_KIND[o.craft.type], g0 = o.guns[0];
      L.push({ o, eta: Infinity, hp: hpLeft(o), val: gunBurstDamage(g0.key, g0.tier) * (g0.dmgK || 1) / gunCycle(g0.key) * AI.CRAFT_H * (o.craft.type === 3 ? AI.BOMBER_K : 1), r: o.r, ev: C.evade }); }
    return L;
  }
  function aaPlan(B, s) {
    for (const g of s.guns) g.aa = null;
    const T = ship(B, s.target), th = aaBase(B, s.side).map(e => ({ o: e.o, d: Math.hypot(e.o.x - s.x, e.o.y - s.y), eta: e.eta, n: 0, hp: e.hp, val: e.val, r: e.r, ev: e.ev }));
    if (!th.length) return;
    const dT = alive(T) ? Math.hypot(T.x - s.x, T.y - s.y) : Infinity, foeRate = alive(T) ? dpsAt(T, dT, s.r) * AI.HORIZON / Math.max(1, hpLeft(T)) : 0;
    // КИНЕТИКА — НЕ ПВО (слово пользователя 2026-12-26: «кинетику снимаем как средство ПВО, раз ей трудно попадать, но оставляем, что, случайно
    // попав под огонь кинетики, ракеты и прочие средства могут погибнуть; так же оставляем кинетику как ПВО, когда других средств защиты нет,
    // а противник вне зоны досягаемости»): кинетика берёт ракеты и аппараты, только если у корабля нет живых лучей и ни один корабль врага не в её
    // дальности; случайные попадания очередью и подрыв рядом — как всегда (shotsStep).
    const beams = s.guns.some(g => !g.dead && g.key === 'gun_energy');
    for (const g of s.guns) { if (g.dead || g.key === 'gun_missile') continue;
      const A = GUN_ANIM[g.key], burst = gunBurstDamage(g.key, g.tier), kin = g.key === 'gun_kinetic';
      if (kin && (beams || B.ships.some(o => alive(o) && !o.craft && o.side !== s.side && Math.hypot(o.x - s.x, o.y - s.y) <= g.range))) continue;
      const fo = d => kin ? 1 : falloff(GUN_RULES.gun_energy.dmg, d / g.range);
      // ЛУЧИ СБИВАЮТ РАКЕТЫ (слово пользователя 2026-12-26: «лучи сбивают ракеты»; раньше — «лазеры могут быть более эффективным ПВО против ракет,
      // ведь они бьют точно»): луч первым делом берёт ракету врага, летящую в своих, — в своей дальности и секторе; из таких — ту, что долетит
      // раньше, и не больше лучей на ракету, чем нужно сбить её здоровье первым ударом (с ростом урона по дальности). Нет такой — оценка как у всех.
      if (!kin) { let mm = null;
        for (const m of th) { if (m.o.kind !== 'missile' || m.d > g.range) continue;
          if (!g.full && Math.abs(ang(Math.atan2(m.o.y - s.y, m.o.x - s.x) - s.heading - g.dir)) > g.half) continue;
          const per = gunDamage(g.key, g.tier) * fo(m.d); if (m.n * per >= m.hp) continue;
          if (!mm || m.eta < mm.eta) mm = m; }
        if (mm) { g.aa = mm.o; mm.n++; stat(s, 'aaPick'); statW(s, g.key, 'aaPick'); continue; } }
      const atk = alive(T) && dT <= g.range ? (kin ? burst * pShellDmg(g, dT, T.r) : burst * fo(dT)) * (1 + foeRate) : 0;
      let best = null, bv = atk;
      for (const m of th) { if (m.d > g.range || (kin && m.eta < m.d / gunSpeed(g.key, g.tier))) continue;
        const per = kin ? A.shots * pShellDmg(g, m.d, m.r) * gunDamage(g.key, g.tier) : (1 - m.ev) * A.hits * gunDamage(g.key, g.tier) * fo(m.d);
        const v = m.val * Math.min(1, per / Math.max(1e-6, m.hp)) / (1 + m.n);
        if (v > bv) { bv = v; best = m; } }
      if (best) { g.aa = best.o; best.n++; stat(s, 'aaPick'); if (best.o.kind === 'missile') statW(s, g.key, 'aaPick'); }
    }
  }
  // ==================== ЭТАП 10: АНГАР (ТЗ §10.6) ====================
  // Аппараты — корабли боя (B.ships) с полем craft: { type, parent, state, ... }; сидят в ангаре носителя (docked — вне боя: alive() ложно,
  // идут вместе с носителем), вылетают по одному раз в CRAFT_LAUNCH с, когда враг ближе CRAFT_LAUNCH_R к носителю. Корпус — одна палуба
  // (CRAFT_KIND.hp), щитов нет, энергия своя (лучи заряжаются в полную подачу). Урон > 50 % (CRAFT_RETURN) или нечем бить — домой: ремонт
  // CRAFT_REPAIR в секунду, не меньше CRAFT_REPAIR_T с, пополнение из запаса носителя — и снова в бой. Погибший в бою не возвращается.
  // Цели: истребитель — ракеты врага, летящие в нашу сторону, затем бомбардировщики, затем прочие аппараты, затем корабли; штурмовик — кружит у корабля-цели вплотную
  // (дальность турели вдвое меньше кинетики 2 ур.); бомбардировщик — выходит на дистанцию пуска (CRAFT_KIND[уровень].launchD) и пускает обе торпеды, потом
  // домой. Цель-корабль — цель звена носителя, иначе ближайший. По высоте — за целью (аппараты работают на всех высотах).
  const craftGunRange = (C, key, t) => C.launchD ? C.launchD * 1.2 : gunRange(C.rangeGun || key, t) * (C.rangeK || 1);   // бомбардировщик пускает только с дистанции пуска   // rangeGun — от дальности какого вида (истребитель — от кинетики)
  function makeCraft(B, P, type, k) {
    const C = CRAFT_KIND[type], key = C.gun, t = C.gt;
    const g = { key, tier: t, id: 'c' + type + ':' + k, deck: [0, 0], dir: 0, half: Math.PI, full: true, range: craftGunRange(C, key, t), ready: 0, aim: 0, shots: C.shots, dmgK: C.dmgK || 1 };   // dmgK — урон орудия аппарата к орудию корабля
    const ammo = key === 'gun_missile' ? { ['weapon' + t]: C.ammo * GUN_AMMO[key], ['energy' + t]: C.ammo * GUN_CELL[key] } : key === 'gun_kinetic' ? { ['weapon' + t]: C.sortie * GUN_AMMO[key] } : {};
    return {
      id: B.ships.length + 1, side: P.side, wing: P.wing, slot: 9, design: C.name, D: null,
      craft: { type, parent: P.id, state: 'dock', dockT: CRAFT_REPAIR_T, ph: B.rng() * TAU, escort: type === 1 && k % 2 === 0, k },   // каждый второй истребитель — прикрытие (craftThink)
      x: P.x, y: P.y, vx: P.vx, vy: P.vy, heading: P.heading, wTurn: 0, h: P.h, dodge: 0, len: C.r * 2, r: C.r,
      accel: C.accel, mass: 10, turnW: 4, turnSpin: 0.05, maxSpeed: C.vmax,
      decks: [{ key: '0:0', dur: C.hp, dmg: 0, sector: CITADEL_SECTOR, r: 0, c: 0, mods: [] }], shields: [], guns: [g],
      order: { kind: 'hold' }, dead: false, fled: false, docked: true, stats: { thrustSec: 0 }, ammo, store: Infinity, tot: null,
    };
  }
  // Носители: аппараты по ангарам (CRAFT_KIND[уровень].n на модуль) и запас боепитания в трюме носителя — пять вылетов каждого (ДОПУЩЕНИЕ).
  function spawnCraft(B, from = 0) {
    for (const P of B.ships.slice(from)) { if (P.craft || !P.D) continue;
      const hg = designPlaced(P.D).filter(p => p.key === 'hangar'); if (!hg.length) continue;
      P.hangar = [];
      hg.forEach((p, hi) => { const C = CRAFT_KIND[p.tier];
        for (let k = 0; k < C.n; k++) { const c = makeCraft(B, P, p.tier, hi * 10 + k); B.ships.push(c); P.hangar.push(c.id); }
        if (C.gun === 'gun_kinetic') P.ammo['weapon' + C.gt] = (P.ammo['weapon' + C.gt] || 0) + C.n * C.sortie * 5;
        if (C.gun === 'gun_missile') { P.ammo['weapon' + C.gt] = (P.ammo['weapon' + C.gt] || 0) + C.n * C.ammo * 5 * GUN_AMMO.gun_missile; P.ammo['energy' + C.gt] = (P.ammo['energy' + C.gt] || 0) + C.n * C.ammo * 5 * GUN_CELL.gun_missile; } });
    }
  }
  const craftAmmoFull = (c) => { const C = CRAFT_KIND[c.craft.type], t = C.gt; return C.gun === 'gun_missile' ? C.ammo * GUN_AMMO[C.gun] : C.gun === 'gun_kinetic' ? C.sortie * GUN_AMMO[C.gun] : 0; };
  const craftHasAmmo = c => { const C = CRAFT_KIND[c.craft.type], g = c.guns[0]; return C.gun === 'gun_energy' || (c.ammo['weapon' + C.gt] || 0) >= (GUN_AMMO[C.gun] || 0); };
  function craftThink(B, c, dt) {
    B.aaT = null;                                                               // аппарат может сесть или взлететь — угрозы ПВО (aaBase) пересчитать
    const C = CRAFT_KIND[c.craft.type], st = c.craft, P = ship(B, st.parent), d = c.decks[0], g = c.guns[0];
    if (c.docked) {
      if (!P || P.dead || P.fled) { c.dead = true; c.deadWhy = 'носитель'; return; }   // носитель погиб или ушёл — аппараты в ангаре с ним
      c.x = P.x; c.y = P.y; c.vx = P.vx; c.vy = P.vy; c.h = P.h; c.heading = P.heading;
      st.dockT += dt;
      if (d.dmg > 0) d.dmg = Math.max(0, d.dmg - d.dur * CRAFT_REPAIR * dt);
      const t = C.gt, need = craftAmmoFull(c) - (c.ammo['weapon' + t] || 0);           // боепитание — из трюма носителя
      if (need > 0 && C.gun !== 'gun_energy') { const take = Math.min(need, P.ammo['weapon' + t] || 0); P.ammo['weapon' + t] -= take; c.ammo['weapon' + t] = (c.ammo['weapon' + t] || 0) + take;
        if (C.gun === 'gun_missile') { const ce = Math.min(take / GUN_AMMO.gun_missile * GUN_CELL.gun_missile, P.ammo['energy' + t] || 0); P.ammo['energy' + t] -= ce; c.ammo['energy' + t] = (c.ammo['energy' + t] || 0) + ce; } }
      if (d.dmg > 0 || st.dockT < CRAFT_REPAIR_T || !craftHasAmmo(c) || B.t < (P.launchT || 0)) return;
      // ВЫЛЕТ — В ПРЕДЕЛАХ РАДАРА НОСИТЕЛЯ (слово пользователя 2026-12-26: «ангары должны… иметь расстояние большое отлёта от донора, что позволяет
      // доставать корабли за пределами дальности выстрела, но в пределах дальности радара донора — это их главное преимущество»)
      const foe = B.ships.find(o => alive(o) && o.side !== c.side && !o.craft && Math.hypot(o.x - P.x, o.y - P.y) < (P.radarR || CRAFT_LAUNCH_R));
      if (!foe) return;
      c.docked = false; st.state = 'fight'; P.launchT = B.t + CRAFT_LAUNCH; stat(P, 'craftLaunch');
      const a = P.heading + (B.rng() - 0.5) * 2; c.x = P.x + Math.cos(a) * (P.r + 2); c.y = P.y + Math.sin(a) * (P.r + 2);
      return;
    }
    // домой: урон больше половины или нечем бить; носителя нет — бьётся до конца
    if (P && alive(P) && (d.dmg > d.dur * CRAFT_RETURN || !craftHasAmmo(c))) st.state = 'return';
    if (st.state === 'return') {
      if (!P || !alive(P)) st.state = 'fight';
      else { order(B, c.id, { kind: 'move', x: P.x + P.vx * 0.5, y: P.y + P.vy * 0.5, vmax: C.vmax });
        c.h += Math.max(-20 * dt, Math.min(20 * dt, P.h - c.h));
        if (Math.hypot(P.x - c.x, P.y - c.y) < P.r + c.r + 3) { c.docked = true; st.dockT = 0; st.state = 'dock'; c.target = null; g.aa = null; stat(c, 'sorties'); }
        return; }
    }
    // цель
    g.aa = null; let T = null, tx, ty;
    // ПРИКРЫТИЕ (слово пользователя 2026-12-26: «прикрытие попробуем», на предложение: свои истребители держатся у бомбардировщиков и
    // перехватывают тех, кто к ним идёт): истребитель-прикрытие (craft.escort) при своём бомбардировщике в полёте держится у ближайшего из них
    // (AI.ESCORT_HOLD ед.), бьёт аппараты врага ближе AI.ESCORT_R к нему и ракеты рядом; бомбардировщиков в воздухе нет — воюет как все.
    if (C.gun === 'gun_energy' && st.escort) {
      let mb = null, md = Infinity;
      for (const o of B.ships) if (o.craft && o.craft.type === 3 && alive(o) && o.side === c.side) { const dd = Math.hypot(o.x - c.x, o.y - c.y); if (dd < md) { md = dd; mb = o; } }
      if (mb) {
        let th = null, td = AI.ESCORT_R;
        for (const o of B.ships) if (o.craft && alive(o) && o.side !== c.side) { const dd = Math.hypot(o.x - mb.x, o.y - mb.y); if (dd < td) { td = dd; th = o; } }
        let bm = null, bd2 = g.range;
        for (const p of B.shots) if (p.kind === 'missile' && !p.dead && p.side !== c.side) { const dd = Math.hypot(p.x - c.x, p.y - c.y); if (dd < bd2) { bd2 = dd; bm = p; } }
        if (bm) g.aa = bm;
        if (th) { c.target = th.id; order(B, c.id, { kind: 'move', x: th.x, y: th.y, vmax: C.vmax }); c.h += Math.max(-20 * dt, Math.min(20 * dt, th.h - c.h)); stat(c, 'escortSec', dt); return; }
        st.ph += 1.5 * dt; c.target = null;
        order(B, c.id, { kind: 'move', x: mb.x + Math.cos(st.ph) * AI.ESCORT_HOLD + mb.vx * 0.3, y: mb.y + Math.sin(st.ph) * AI.ESCORT_HOLD + mb.vy * 0.3, vmax: C.vmax });
        c.h += Math.max(-20 * dt, Math.min(20 * dt, mb.h - c.h)); stat(c, 'escortSec', dt); return;
      }
    }
    // ИСТРЕБИТЕЛЬ — ЗАСЛОН (слова пользователя 2026-12-26: «истребителям нужно держаться в стороне от своего корабля-донора по направлению к
    // противнику, чтоб время перехвата было больше»; «истребитель стоит в заслоне и бьёт только то, что подошло к нему самому, а не гоняется за
    // аппаратами по всему полю — да, занимая позицию, с которой может вести огонь по кораблям противника»): место — на линии носитель → его цель
    // (нет цели — ближайший враг), на AI.SCREEN_K дальности своего луча от врага (не дальше носителя), поперёк линии — своё (шаг AI.SCREEN_W по
    // номеру в ангаре). МОНГОЛЬСКАЯ ТАКТИКА (слово пользователя 2026-12-26: «пока перезарядка — отлетают, пока есть заряд — подлетают»): луч
    // заряжен — место на AI.SCREEN_K дальности, на зарядке — на AI.SCREEN_BACK дальности от врага (не дальше носителя), так истребитель не стоит под
    // огнём пустым. С места бьёт: ракету врага в своей дальности, затем аппарат в своей дальности, затем корабли (gunTarget). Гонится только
    // за бомбардировщиком врага ближе 2 500 ед. (слово пользователя: «истребителям дать приоритет — бить бомбардировщики»). Числа — ДОПУЩЕНИЯ.
    if (C.gun === 'gun_energy') {                                                  // прикрытие без своих бомбардировщиков — тоже в заслон
      let bm = null, bd = g.range;
      for (const p of B.shots) if (p.kind === 'missile' && !p.dead && p.side !== c.side) { const dd = Math.hypot(p.x - c.x, p.y - c.y); if (dd < bd) { bd = dd; bm = p; } }
      if (bm) { g.aa = bm; stat(c, 'aaPick'); statW(c, g.key, 'aaPick'); }
      let bb = null, bdb = 2500, bc = null, bdc = g.range;
      for (const o of B.ships) if (alive(o) && o.side !== c.side && o.craft) { const dd = Math.hypot(o.x - c.x, o.y - c.y);
        if (o.craft.type === 3 && dd < bdb) { bdb = dd; bb = o; } if (dd < bdc) { bdc = dd; bc = o; } }
      if (bb && !bm) T = bb;                                                       // бомбардировщик — догнать (кружит у него, ниже)
      else {
        c.target = !bm && bc ? bc.id : null;                                       // аппарат рядом — цель орудия, с места
        let F = P && alive(P) ? ship(B, P.target) : null;
        if (!alive(F) || F.side === c.side) { F = null; const O = P && alive(P) ? P : c; let fd = Infinity; for (const o of B.ships) if (alive(o) && o.side !== c.side && !o.craft) { const dd = Math.hypot(o.x - O.x, o.y - O.y); if (dd < fd) { fd = dd; F = o; } } }
        const O = P && alive(P) ? P : c;
        if (!F && !bm && !bc) { if (P && alive(P)) st.state = 'return'; return; }
        if (F) { const dx = O.x - F.x, dy = O.y - F.y, dl = Math.hypot(dx, dy) || 1, ux = dx / dl, uy = dy / dl, D = Math.min(dl, g.range * ((g.q ?? 1) >= 1 ? AI.SCREEN_K : AI.SCREEN_BACK)), w = ((st.k || 0) % 4 - 1.5) * AI.SCREEN_W;
          order(B, c.id, { kind: 'move', x: F.x + ux * D - uy * w + F.vx * 0.5, y: F.y + uy * D + ux * w + F.vy * 0.5, vmax: C.vmax });
          c.h += Math.max(-20 * dt, Math.min(20 * dt, F.h + (F.dodge || 0) - c.h)); }
        stat(c, 'screenSec', dt); return;
      }
    }
    if (!g.aa && !T) { const pt = P && ship(B, P.target); T = alive(pt) ? pt : null;
      if (!T) { let bd = Infinity; for (const o of B.ships) if (alive(o) && o.side !== c.side && !o.craft) { const dd = Math.hypot(o.x - c.x, o.y - c.y); if (dd < bd) { bd = dd; T = o; } } } }
    if (T && !T.craft && P && alive(P) && Math.hypot(T.x - P.x, T.y - P.y) > (P.radarR || CRAFT_LAUNCH_R)) T = null;   // корабль вне радара носителя — не достать
    c.target = T ? T.id : null;
    if (!g.aa && !T) { if (P && alive(P)) st.state = 'return'; return; }
    // АТАКА КОРАБЛЯ С ПУСТОГО БОРТА (слово пользователя 2026-12-27: «научи аппараты заходить на атаку со стороны, где меньше орудий у цели, и маневрировать,
    // находясь постоянно в движении, приближаясь для стрельбы и отдаляясь на перезарядке»): раз в секунду аппарат выбирает направление от цели, куда смотрит
    // меньше всего её живых орудий (12 направлений, при равенстве — ближе к нынешнему); заряжен — подходит на дистанцию огня, на перезарядке — отходит на
    // AI.CRAFT_BACK своей дальности; поперёк — качается на ±AI.CRAFT_WEAVE рад, чтобы не стоять на месте.
    if (T && !T.craft) {
      const now = Math.atan2(c.y - T.y, c.x - T.x);
      if (!(B.t < (st.bearT || 0))) { st.bearT = B.t + 1; let best = now, bv = Infinity;
        for (let k = 0; k < 12; k++) { const a = T.heading + k * Math.PI / 6; let n = 0;
          for (const tg of T.guns) if (!tg.dead && (tg.full || Math.abs(ang(a - T.heading - tg.dir)) <= tg.half)) n++;
          const v = n + 0.3 * Math.abs(ang(a - now)); if (v < bv) { bv = v; best = a; } }
        st.bear = best; }
      const ready = g.key === 'gun_energy' ? (g.q ?? 1) >= 1 : B.t >= (g.ready || 0);
      const R = ready ? (C.gun === 'gun_missile' ? C.launchD : g.range * (C.gun === 'gun_kinetic' ? 0.6 : 0.7)) : Math.max(C.launchD || 0, g.range) * AI.CRAFT_BACK;
      st.ph += 1.2 * dt; const a = (st.bear ?? now) + AI.CRAFT_WEAVE * Math.sin(st.ph);
      tx = T.x + Math.cos(a) * R; ty = T.y + Math.sin(a) * R; stat(c, ready ? 'craftIn' : 'craftOut', dt);
      c.h += Math.max(-20 * dt, Math.min(20 * dt, T.h + (T.dodge || 0) - c.h));
    } else if (T) {                                                                  // по аппарату — кружит у него в своей дальности
      const R = C.gun === 'gun_missile' ? C.launchD : g.range * (C.gun === 'gun_kinetic' ? 0.6 : 0.7);
      st.ph += (C.vmax * 0.5 / Math.max(50, R)) * dt;
      tx = T.x + Math.cos(st.ph) * R; ty = T.y + Math.sin(st.ph) * R;
      c.h += Math.max(-20 * dt, Math.min(20 * dt, T.h + (T.dodge || 0) - c.h));     // по высоте — к цели
    }
    order(B, c.id, { kind: 'move', x: tx, y: ty, vmax: C.vmax });
  }
  // Расталкивание от соседей (уклонение от столкновений): к нужной скорости приказа прибавляется увод от кораблей ближе AI.SEP корпусов.
  // СЕТКА ДЛЯ РАСТАЛКИВАНИЯ (замер нагрузки 2026-12-30: перебор «каждый с каждым» — время боя росло быстрее числа кораблей): клетка не меньше
  // наибольшего радиуса расталкивания (корпуса × AI.SEP, волна реактора × PLACE.WAVE_K) плюс путь за шаг (корабли двигаются по очереди внутри шага);
  // соседи — из 3 × 3 клеток В ПОРЯДКЕ B.ships (сумма сил складывается в том же порядке — исход боя тот же, отпечаток tools/battle-fp.js совпал).
  function avoidGrid(B, dt) {
    let rmax = 0, wmax = 0, vmax = 0; const L = [];
    B.ships.forEach((o, i) => { if (o.craft) return; L.push(i); rmax = Math.max(rmax, o.r || 0); wmax = Math.max(wmax, o.waveR || 0); vmax = Math.max(vmax, Math.hypot(o.vx || 0, o.vy || 0) + (o.accel || 0) * dt); });
    const C = Math.max(AI.SEP * 2 * rmax, wmax * PLACE.WAVE_K) + 2 * vmax * dt + 1, m = new Map();
    for (const i of L) { const o = B.ships[i], k = Math.floor(o.x / C) * 65536 + Math.floor(o.y / C); let a = m.get(k); if (!a) m.set(k, a = []); a.push(i); }
    return { C, m };
  }
  function near(B, s) {
    const G = B.ag; if (!G) return B.ships;
    const cx = Math.floor(s.x / G.C), cy = Math.floor(s.y / G.C), I = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const a = G.m.get((cx + dx) * 65536 + cy + dy); if (a) for (const i of a) I.push(i); }
    I.sort((a, b) => a - b); return I.map(i => B.ships[i]);
  }
  function avoid(B, s) {
    let ax = 0, ay = 0;
    for (const o of near(B, s)) { if (o === s || !alive(o) || o.craft || s.craft) continue; const dx = s.x - o.x, dy = s.y - o.y, d = Math.hypot(dx, dy), R = AI.SEP * (s.r + o.r);
      if (d < R && d > 1e-6 && Math.abs((o.h + (o.dodge || 0)) - (s.h + (s.dodge || 0))) < (s.r + o.r) * HULL_FLAT * 2) { const k = (R - d) / R; ax += dx / d * k; ay += dy / d * k; }
      // свой корабль с реактором — не ближе волны реактора (своей или его) × PLACE.WAVE_K (слово пользователя 2026-12-26: «отходят от своих сразу»)
      else if (o.side === s.side && d > 1e-6) { const Rw = Math.max(s.waveR || 0, o.waveR || 0) * PLACE.WAVE_K; if (d < Rw) { const k = (Rw - d) / Rw; ax += dx / d * k; ay += dy / d * k; stat(s, 'waveKeep', 0); } } }
    return { x: ax, y: ay };
  }
  function aiStep(B, dt) {
    if (!B.ai) return;
    if (!(B.t < (B.aiT || 0))) { B.aiT = B.t + AI.THINK; for (const W of B.wings) wingThink(B, W); }
    // за краем системы без запрета — вне боя (отходящий ушёл; без двигателей — вынесло); под запретом — ждёт у края
    for (const s of B.ships) { if (!alive(s) || s.craft || s.ext || Math.hypot(s.x, s.y) <= (B.edgeR || B.sys.radius)) continue;
      if (!(B.t - (s.hitT ?? -1e9) < AI.LOCK || B.t - (s.shotT ?? -1e9) < AI.LOCK)) { s.fled = true; s.fledT = B.t; s.fledWhy = s.mode === 'flee' ? 'отход' : 'вынесло'; B.log.push({ t: B.t, ev: 'fled', ship: s.id, why: s.fledWhy }); } }
    for (const s of B.ships) if (s.craft) { if (!s.dead) craftThink(B, s, dt); } else if (alive(s)) shipThink(B, s, dt);
    // конец боя: у стороны нет живых (не ушедших) кораблей
    const live = [0, 1].map(k => B.ships.some(s => s.side === k && alive(s) && !s.craft));
    if (!live[0] || !live[1]) { B.over = true; B.endT = B.t; B.winner = live[0] ? 0 : live[1] ? 1 : null; B.log.push({ t: B.t, ev: 'end', winner: B.winner }); }
    // ЗАТИШЬЕ (слово пользователя 2026-12-27: «лучи бьют ангары при недосягаемом носителе — считать победой лучей, если они выбили все аппараты и сохранили
    // больше прочности — да, считать»): бой начался, а AI.LULL с никто никому не нанёс урона — конец; победа — у кого больше доля оставшейся прочности кораблей.
    else if (B.activeT0 != null && B.t - (B.lastDmgT ?? B.t) > AI.LULL) {
      const hp = k => { const L = B.ships.filter(x => x.side === k && !x.craft); const h0 = L.reduce((a, x) => a + x.decks.reduce((b, d) => b + d.dur, 0), 0);
        return L.filter(alive).reduce((a, x) => a + x.decks.reduce((b, d) => b + Math.max(0, d.dur - d.dmg), 0), 0) / Math.max(1, h0); };
      const h = [hp(0), hp(1)]; B.over = true; B.endT = B.t; B.lull = true; B.winner = h[0] > h[1] ? 0 : h[1] > h[0] ? 1 : null; B.log.push({ t: B.t, ev: 'end', winner: B.winner, lull: true });
    }
  }

  function step(B, dt) {
    if (B.over) return;
    ecmStep(B);
    aiStep(B, dt); if (B.over) return;
    B.ag = B.ai ? avoidGrid(B, dt) : null;
    for (const s of B.ships) if (alive(s)) stepShip(B, s, dt);
    B.ag = null;
    collisions(B);
    visStep(B);
    for (const s of B.ships) if (alive(s)) { if (!B.noHazards && !s.craft && !s.ext) hazards(B, s, dt); energyStep(B, s, dt); gunsStep(B, s, dt); shieldsStep(B, s, dt); }
    shotsStep(B, dt);
    debrisStep(B, dt);
    for (let guard = 0; B.pend.length && guard < 200; guard++) { const { s, d } = B.pend.shift(); explode(B, s, d); }   // разрушенные палубы: реакторы и цепь
    if (Math.floor(B.t) !== Math.floor(B.t + dt)) rocksBack(B);
    B.t += dt;
  }
  // СНИМОК БОЯ И ВОЗВРАТ К НЕМУ (приказы с меткой времени, ТЗ §11.7): копия всего изменяемого с сохранением взаимных ссылок (орудие → ракета, очередь → цель);
  // неизменное (система, звезда, сборка, таблицы, функции) — ссылкой. Записи журнала и вспышек не меняются — копируется только список. Возврат кладёт копию
  // в ТОТ ЖЕ B; корабли в нём — новые предметы: держать их снаружи — по номеру (B.ships[id − 1]).
  const KEEP_REF = new Set(['sys', 'star', 'tbl', 'tot', 'D', 'ECM', 'sb']), LIST_REF = new Set(['log', 'fx']);
  function copyState(B) {
    const seen = new Map();
    const cp = o => { if (o === null || typeof o !== 'object') return o; const was = seen.get(o); if (was) return was;
      if (Array.isArray(o)) { const n = o.length, a = new Array(n); seen.set(o, a); for (let i = 0; i < n; i++) a[i] = cp(o[i]); return a; }
      if (o instanceof Map) { const m = new Map(); seen.set(o, m); for (const [k, v] of o) m.set(cp(k), cp(v)); return m; }
      if (o instanceof Set) { const m = new Set(); seen.set(o, m); for (const v of o) m.add(cp(v)); return m; }
      const c = {}; seen.set(o, c); for (const k in o) { const v = o[k]; c[k] = v === null || typeof v !== 'object' || KEEP_REF.has(k) ? v : cp(v); } return c; };
    const out = {}; seen.set(B, out);
    for (const k in B) out[k] = KEEP_REF.has(k) ? B[k] : LIST_REF.has(k) ? B[k].slice() : k === 'broken' ? new Map(B.broken) : cp(B[k]);
    return out;
  }
  const save = B => copyState(B);
  function load(B, S) { const c = copyState(S); for (const k in B) if (!(k in c)) delete B[k]; const rng = B.rng; Object.assign(B, c); B.rng = rng; return B; }
  // Сводка для прогона: стороны, живые, центр масс и разброс звеньев.
  function summary(B) {
    const side = k => B.ships.filter(s => s.side === k && alive(s));
    const c = L => L.length ? { x: L.reduce((a, s) => a + s.x, 0) / L.length, y: L.reduce((a, s) => a + s.y, 0) / L.length } : null;
    const A = c(side(0)), Z = c(side(1));
    const spread = B.wings.map(W => { const L = W.ships.map(id => ship(B, id)).filter(alive), m = c(L); return m ? Math.max(...L.map(s => Math.hypot(s.x - m.x, s.y - m.y))) : 0; });
    return { t: B.t, alive: [side(0).length, side(1).length], gap: A && Z ? Math.hypot(A.x - Z.x, A.y - Z.y) : 0, spread };
  }
  return { WINGS_TYPED, create, skirmish, join, step, save, load, missileFly, order, ship, alive, summary, AI, hpFrac, dpsAt, pShell, damage, sectorFrom, missileMin, kCollide, explode, WAVE_HULLS, WINGS, PLACE, SHIELD_CAP, AMMO_PRESSES };
})();
