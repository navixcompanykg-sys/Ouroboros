// Экран «Планета»: гекс-карта поверхности (pointy-top, осевые координаты, как v2 planet.html),
// слой местности или концентрации выбранного ресурса, карточка гекса/планеты.
(() => {
  const cvs = document.getElementById('view');
  const ctx = cvs.getContext('2d');
  const $ = id => document.getElementById(id);

  const qs = new URLSearchParams(location.search);
  const gstar = World.currentStar();
  const sys = generateSystem(gstar);
  // Номер планеты берём из адреса (World.planetUrl всегда его ставит), а если адрес пустой —
  // ОТТУДА, ГДЕ КОРАБЛЬ (World.ship), и только потом ноль. Иначе открытая без ?p= страница
  // переставляла корабль на планету 0: ниже стоит World.setShip(planet.index, true).
  const fromUrl = parseInt(qs.get('p'), 10);
  const saved = World.ship();
  const pi = Number.isFinite(fromUrl) ? fromUrl : (saved && saved.planet != null ? saved.planet : 0);
  // Номер может быть и ЛУНОЙ (10 × (планета + 1) + луна, gen.js sysBody).
  const planet = sysBody(sys, pi) || sys.planets[Math.min(sys.planets.length - 1, Math.max(0, pi || 0))];
  // РЕЖИМ ПРОСМОТРА (?view=1): соседнее тело — луна или её планета — открыто кнопкой рядом с шаром.
  // Корабль при этом НЕ переставляется: он там, где сел (World.setShip ниже не зовётся).
  const viewOnly = qs.get('view') === '1';
  const surf = generateSurface(planet, gstar);
  if (!surf) { location.href = World.systemUrl(gstar.id); return; } // поверхности нет вовсе
  // У газового гиганта твёрдой поверхности нет: корабль висит на НИЗКОЙ ОРБИТЕ и черпает газ
  // с гексов верхних слоёв атмосферы (ТЗ §8.13).
  const lowOrbit = !!(PLANET_TYPES[planet.type] || {}).lowOrbit;   // у станции типа планеты нет
  // Оповещение «к кораблю» приводит сюда с ?pick= — сначала делаем этот корабль активным.
  const pick = parseInt(qs.get('pick'), 10);
  if (pick > 0 && World.fleet().some(s => s.id === pick)) World.setActive(pick);
  if (!viewOnly) World.setShip(planet.index, true);

  const S = 40; // размер гекса (мировые единицы)
  const center = h => ({ x: S * Math.sqrt(3) * (h.q + h.r / 2), y: S * 1.5 * h.r });
  let layer = 'terrain', selected = null;
  // ГЛОБУС (ТЗ §8.21, решение пользователя 2026-12-09): та же карта на шаре. Секторов ровно столько
  // же — это ТЕ ЖЕ гексы: строка r — широтный пояс, место в строке — долгота. Генерация и раскладка
  // сырья не меняются вовсе, меняется только проекция (js/globe.js).
  const VIEW_KEY = 'ouro.v3.planetView';
  // ПЛОСКОЙ КАРТЫ БОЛЬШЕ НЕТ (решение пользователя 2026-12-09): поверхность — ячейки шара.
  const mode = 'globe';
  const spin = { yaw: 0, pitch: 0.35 };          // поворот вокруг оси и наклон к зрителю
  // ПЛАВНЫЙ ДОВОРОТ К ГЕКСУ (кнопка «свободный гекс» в перечне ресурсов). Объявлено здесь, рядом с
  // самим поворотом, а не у кнопок: инициализация, дёргающая вёрстку и состояние, не должна стоять
  // выше объявлений (docs/Уроки.md §8.24 — из-за этого однажды падал весь рендер).
  let spinTween = null;
  // Куда повернуть шар, чтобы ячейка смотрела на зрителя: после поворота её вектор должен стать
  // (0, 0, 1). Из формул Globe.spin это даёт ровно yaw = atan2(x, z) и pitch = atan2(y, √(x²+z²)).
  function faceHex(h) {
    const L = Globe.sphereOf(surf.hexes, surf.radius);
    const cell = L && L.first.get(h); if (!cell) return;
    const p = cell.p, hxz = Math.hypot(p[0], p[2]);
    const yaw = Math.atan2(p[0], p[2]);
    const pitch = Globe.clampPitch(Math.atan2(p[1], hxz));   // за полюс не заваливаемся
    let d = yaw - spin.yaw;                                   // поворачиваем короткой стороной
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    spinTween = { y0: spin.yaw, p0: spin.pitch, dy: d, dp: pitch - spin.pitch, t0: performance.now(), ms: 450 };
  }
  function stepSpin(now) {
    if (!spinTween) return;
    const k = Math.min(1, (now - spinTween.t0) / spinTween.ms);
    const e = k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);   // плавный разгон и торможение
    spin.yaw = spinTween.y0 + spinTween.dy * e;
    spin.pitch = spinTween.p0 + spinTween.dp * e;
    if (k >= 1) spinTween = null;
  }

  // СТАНЦИЯ (ТЗ §8.36): вместо шара — кольцо палуб (js/decks.js). Всё, что зависит от вида поверхности, идёт через VIEW:
  // рисунок и попадание; палуба под большой постройкой отвечает первой её палубой — там постройка и записана.
  const VIEW = surf.station ? Decks : Globe;
  if (surf.station) spin.pitch = Decks.PITCH;
  const marksNow = () => typeof PlanetUI !== 'undefined' ? PlanetUI.marks() : [];
  const cellAt = (sx, sy) => surf.station ? Decks.deckAt(sx, sy, surf.hexes, globeView(), marksNow()) : Globe.hexAt(sx, sy, surf.hexes, surf.radius, globeView());

  const cam = createViewport(cvs, {
    onTap: handleTap,
    onHover: (x, y) => hoverTip(x, y),
    // В режиме глобуса перетаскивание ВРАЩАЕТ планету: по горизонтали вокруг оси, по вертикали
    // наклоняет — «как вверх, так и вниз» (слова пользователя). Камера при этом стоит.
    onDrag: (dx, dy) => {
      if (mode !== 'globe') return false;
      spinTween = null;                       // рука игрока отменяет начатый доворот
      spin.yaw -= dx / Math.max(60, globeView().rad);
      spin.pitch = VIEW.clampPitch(spin.pitch + dy / Math.max(60, globeView().rad));
      return true;
    },
    minZoom: () => fitZoom(), // дальше «всё в экран» не отдаляем
    maxZoom: () => fitZoom() * 6,
    panLimit: () => S * 1.5 * (surf.radius + 1), // центр обзора — над картой
  });
  const fitZoom = () => Math.min(cam.W, cam.H) * 0.36 / (S * 1.5 * (surf.radius + 0.8));
  cam.zoom = fitZoom();
  cam.y = -S * 0.8; // чуть ниже центра — сверху панели

  // Шар на экране: центр и радиус. Масштаб берётся у той же камеры, что и у плоской карты,
  // поэтому колесо и щипок работают привычно.
  function globeView() {
    let base = Math.min(cam.W, cam.H) * 0.40;
    if (surf.station) {                      // кольцо палуб целиком между боковыми панелями; панели во всю ширину (телефон) не считаем
      const L = $('p-lt').getBoundingClientRect(), R = $('p-rt').getBoundingClientRect(), free = R.left - L.right;
      if (L.width && free > cam.W * 0.3) base = Math.min(cam.H * 0.40, free / 2 * 0.9);
    }
    const k = Math.max(0.6, Math.min(3, cam.zoom / fitZoom()));
    return { cx: cam.W / 2, cy: cam.H / 2, rad: base * k, yaw: spin.yaw, pitch: spin.pitch };
  }

  // ---------- Слой ресурса: максимум по гексам — для шкалы цвета ----------
  const maxOf = key => Math.max(1, ...surf.hexes.map(h => h.res[key] || 0));
  function heat(v) { // 0..1 → тёмно-синий → бирюзовый → жёлтый → красный
    const st = [[0, [20, 30, 60]], [0.35, [40, 150, 170]], [0.7, [240, 210, 80]], [1, [240, 80, 50]]];
    for (let i = 1; i < st.length; i++) if (v <= st[i][0]) {
      const [a, ca] = st[i - 1], [b, cb] = st[i], k = (v - a) / (b - a);
      return `rgb(${ca.map((c, j) => Math.round(c + (cb[j] - c) * k)).join(',')})`;
    }
    return 'rgb(240,80,50)';
  }

  // ---------- Отрисовка ----------
  const bgStars = (() => { const r = mulberry32(gstar.seed); return Array.from({ length: 300 }, () => ({ x: r(), y: r(), s: r() * 1.2 + 0.2, a: r() * 0.5 + 0.15 })); })();
  function hexPath(cx, cy, size) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 180 * (60 * i - 30);
      const x = cx + size * Math.cos(a), y = cy + size * Math.sin(a);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath();
  }
  // Цвет сектора — тот же, что у плоской карты: местность или шкала ресурса.
  function hexColor(h, mx) {
    return layer === 'terrain' ? SURFACE_TYPES[h.type].color : heat((h.res[layer] || 0) / mx);
  }
  // ---------- СЪЁМ НА ГЛОБУСЕ: посадка, перелёт с гекса на гекс, добыча (слово пользователя 2026-12-25) ----------
  // «Когда корабль ведёт быструю добычу с гекса, нужно отображать его посадку на гекс, пару секунд добычи, и потом, если он
  // меняет гекс, сделать перелёт с гекса на гекс и добычу там; а гексы, с которых уже были добыты ресурсы и их таймер 10 минут
  // ещё не обновился, затемнять». Источник — журнал съёма активного корабля на этой планете (ship.hv: гекс и такт, Ship.harvest);
  // новая запись = новый съём. Первый съём — посадка сверху, следующий на другом гексе — перелёт, на том же (следующий такт) —
  // только добыча. Только рисунок: съём уже прошёл, сцена его показывает.
  const DIG = { LAND: 900, FLY: 1300, WORK: 2000 };   // мс: посадка, перелёт, добыча
  let digSeen, digLast = null, digAnim = null;
  const hexByQR = (q, r) => surf.hexes.find(x => x.q === q && x.r === r) || null;
  function digWatch(now) {
    const ship = World.active();
    const here = ship && ship.star === gstar.id && ship.planet === planet.index && !surf.station;
    const H = here ? (ship.hv || {})[gstar.id + ':' + planet.index] : null;
    const key = H ? H.t + ':' + H.q + ':' + H.r : null;
    if (digSeen === undefined) { digSeen = key; digLast = H ? hexByQR(H.q, H.r) : null; return; }   // открытие экрана — без сцены
    if (key && key !== digSeen) {
      const to = hexByQR(H.q, H.r), from = digAnim && digAnim.to || digLast;
      if (to) digAnim = { to, from: from && from !== to ? from : null, land: !from, t0: now, id: ship.id };
      digLast = to;
    }
    digSeen = key;
    if (digAnim && now - digAnim.t0 > (digAnim.land ? DIG.LAND : digAnim.from ? DIG.FLY : 0) + DIG.WORK) digAnim = null;
  }
  // Положение сцены сейчас: k — доля перелёта, lift — высота над плитой, work — идёт добыча
  function digPose(now) {
    if (!digAnim) return null;
    const t = now - digAnim.t0, move = digAnim.land ? DIG.LAND : digAnim.from ? DIG.FLY : 0;
    const e = x => x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x);
    const m = move ? Math.min(1, t / move) : 1;
    return { from: digAnim.from, to: digAnim.to, k: digAnim.from ? e(m) : 1,
      lift: digAnim.land ? 0.45 * (1 - e(m)) : digAnim.from ? 0.16 * Math.sin(Math.PI * m) : 0,
      work: t >= move, color: '#3fb950', t: now };
  }
  function drawGlobe() {
    ctx.setTransform(cam.DPR, 0, 0, cam.DPR, 0, 0);
    drawBackdrop(ctx, cam, bgStars);
    const mx = layer === 'terrain' ? 0 : maxOf(layer);
    const nowMs = Date.now();
    digWatch(nowMs);
    const pose = digPose(nowMs);
    // Снятые в этом такте гексы — темнее, пока не прошёл такт (журнал гексов, любой корабль)
    const dim = new Set();
    if (!surf.station) for (const t of Ship.hexesTaken(gstar.id, planet.index, nowMs)) { const h = hexByQR(t.q, t.r); if (h) dim.add(h); }
    // пока идёт сцена, статичный корабль активного на гексе не рисуем — его рисует сцена
    const marks = marksNow().filter(m => !(pose && m.sid === digAnim.id)).map(m => ({
      q: m.q, r: m.r, span: m.span, text: m.text, ring: m.ring,   // ring — доля готовности стройки, globe.js рисует кружок
      model: m.model, label: m.label, color: m.color, badge: m.badge,   // постройка — моделька (js/bmodels.js), подпись при наведении и выделении; badge — значок «не хватает»
      fill: m.kind === 'ship' ? 'rgba(255,205,120,0.92)' : m.kind === 'site' ? 'rgba(130,160,210,0.75)' : 'rgba(14,22,40,0.88)',
      stroke: m.color || (m.ring != null ? '#ffb454' : m.kind === 'ship' ? '#ffd48a' : '#8fb4ff'),   // color — хозяин (колония NPC)
      ink: m.kind === 'ship' ? '#2a1c04' : '#dce7ff',
    }));
    VIEW.draw(ctx, surf.hexes, surf.radius, globeView(),
      { paint: h => hexColor(h, mx), marks, sel: selected, hover: hoverHex, far: surf.starOrbit, dim, fly: pose });
    drawFamily();
  }

  // ---------- ЛУНЫ СЛЕВА И СПРАВА ОТ ШАРА (решение пользователя 2026-12-09) ----------
  // «В интерфейсе планеты луны видны слева и справа от планеты и можно переключиться на них».
  // Семья тела — планета и её луны; на экране — все, кроме открытого, поочерёдно справа и слева.
  // Щелчок открывает тело в режиме просмотра; тело, где стоит корабль, — обычным адресом.
  const parent = planet.station && planet.moonOf == null ? null : parentBody(sys, planet);   // у дальней станции соседей нет
  const family = parent ? [parent].concat(parent.moons || []).filter(b => b !== planet) : [];
  function familySpots() {
    const g = globeView(), base = Math.min(cam.W, cam.H) * 0.40;
    const side = [[], []];
    family.forEach((b, i) => side[i % 2].push(b));
    const out = [];
    side.forEach((list, si) => list.forEach((b, j) => {
      const r = Math.max(10, base * (b.moonOf == null ? 0.2 : 0.11));
      const step = r * 2 + 26;
      // Отступ — от НАСТОЯЩЕГО края шара вместе с ореолом (он идёт до 1,14 радиуса), а не от базового
      // размера: раньше стояло min(g.rad, base × 1,1), и при приближении шар вырастал втрое, а соседние
      // тела оставались на месте — планета с луной слипались (замечание пользователя 2026-12-09).
      const gap = Math.max(26, base * 0.14);
      const x0 = g.cx + (si ? -1 : 1) * (g.rad * 1.14 + r + gap);
      const x = Math.max(r + 10, Math.min(cam.W - r - 10, x0));
      const y = g.cy + (j - (list.length - 1) / 2) * step;
      out.push({ b, x, y, r });
    }));
    return out;
  }
  function drawFamily() {
    if (!family.length) return;
    ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center';
    for (const { b, x, y, r } of familySpots()) {
      const c = (b.moonOf != null && MOON_COLORS[b.kind]) || PLANET_TYPES[b.type].colors;
      const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.35, r * 0.1, x, y, r);
      g.addColorStop(0, c[0]); g.addColorStop(0.6, c[1]); g.addColorStop(1, c[2]);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(143,180,255,0.35)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = 'rgba(220,231,255,0.85)';
      ctx.fillText(b.inBelt || b.field ? b.name.split(' (')[0] : b.moonOf != null ? 'луна ' + b.name.split(' ').pop() : b.name, x, y + r + 13);
    }
  }
  function familyAt(sx, sy) {
    for (const s of familySpots()) if (Math.hypot(sx - s.x, sy - s.y) <= s.r + 6) return s.b;
    return null;
  }
  function openBody(b) {
    const sh = World.active();
    const shipHere = sh && sh.star === gstar.id && sh.planet === b.index;
    location.href = World.planetUrl(gstar.id, b.index) + (shipHere ? '' : '&view=1');
  }
  function draw() { drawGlobe(); }

  // ---------- Ввод ----------
  // НАВЕДЕНИЕ НА ГЕКС ПОКАЗЫВАЕТ СЫРЬЁ (решение пользователя 2026-12-09: «наведение на гекс должно
  // показывать ресурсы на нём даже без щелчка по нему»). Своих расчётов нет: гекс под курсором ищется
  // той же обратной проекцией, что и у щелчка (Globe.hexAt), строки сырья — те же resRows, постройки —
  // у Colony.hexInfo, как в окне гекса. Подсказка перерисовывается, только когда сменился гекс или
  // слой, — иначе innerHTML собирался бы на каждое движение мыши.
  let hoverHex = null, hoverLayer = null;
  function hoverTip(sx, sy) {
    const tip = $('tip'); if (!tip) return;
    const h = cellAt(sx, sy);
    if (!h || familyAt(sx, sy)) { tip.hidden = true; hoverHex = null; return; }
    if (h !== hoverHex || layer !== hoverLayer) {
      hoverHex = h; hoverLayer = layer;
      const col = typeof PlanetUI !== 'undefined' ? (PlanetUI.shown ? PlanetUI.shown() : PlanetUI.colony()) : null;
      const bld = col && typeof Colony !== 'undefined' && Colony.hexInfo
        ? Colony.hexInfo(col, surf, h.q, h.r).map(b => b.name + (b.lvl > 1 ? ' · ур. ' + b.lvl : '')) : [];
      if (h.deck) tip.innerHTML = `<b>${h.q ? 'Палуба ' + h.q : 'Основа станции'}</b><div class="note">${bld.length ? bld.join(', ') : h.q ? 'Свободна' : 'Палуба 0'}</div>`;
      else tip.innerHTML = `<b>${SURFACE_TYPES[h.type].name}</b>` +
        `<div class="note">Гекс ${h.q}, ${h.r}` + (h.fresh ? ' · пресная вода' : '') +
        (h.deposits ? ' · месторождение' : '') + ` · пустой породы ${f2(h.waste || 0)} из 100</div>` +
        resRows(h.res, h.deposits) +
        (bld.length ? `<div class="note">Постройки: ${bld.join(', ')}</div>` : '');
    }
    tip.hidden = false;
    tip.style.left = Math.min(sx + 16, cam.W - tip.offsetWidth - 8) + 'px';
    tip.style.top = Math.min(sy + 16, cam.H - tip.offsetHeight - 8) + 'px';
  }
  cvs.addEventListener('pointerleave', () => { const t = $('tip'); if (t) { t.hidden = true; hoverHex = null; } });

  function handleTap(sx, sy) {
    const fb = familyAt(sx, sy);
    if (fb) { openBody(fb); return; }
    if (mode === 'globe') {                   // с шара — обратной проекцией (js/globe.js)
      selected = cellAt(sx, sy);
      renderCard();
      if (typeof PlanetUI !== 'undefined') PlanetUI.render();
      return;
    }
  }

  // ---------- Интерфейс ----------
  // На гексе — число сырья (1…90 из 100); добыча за такт равна ему (ТЗ §5.2).
  const f2 = v => Math.round(v).toLocaleString('ru');
  function renderHud() {
    // Верхней полосы больше нет: всё, что в ней было, переехало в панель планеты (planet-ui).
    // Функция осталась пустой — её зовут из нескольких мест, и выбрасывать её сейчас лишний риск.
    if (!$('h-name')) return;
    const T = PLANET_TYPES[planet.type], e = surf.env;
    $('h-name').textContent = planet.name;
    $('h-dot').style.background = T.colors[1];
    $('h-type').textContent = `${T.name} · ${SIZE_NAMES[planet.hexRadius]} · ${surf.hexes.length} гексов`
      + (lowOrbit ? ' · корабль на низкой орбите' : '');
    $('h-env').textContent = lowOrbit
      ? `Верхние слои атмосферы · твёрдой поверхности нет · ${planet.tempK} K`
      : `${surf.hexes.some(h => h.type === 'water') ? 'Моря водные' : surf.hexes.some(h => h.type === 'hsea') ? 'Моря водородные' : 'Морей нет'} · атмосфера ${e.atmo ? 'есть' : 'нет'} · жизнь: ${LIFE_STATES[planet.life].name.toLowerCase()} · ${planet.tempK} K`;
    $('h-bh').hidden = !gstar.bh;
    if (gstar.bh) $('h-bh').textContent = `Донор чёрной дыры · индекс ${String(gstar.bh.index).replace('.', ',')} — мир нестабилен`;
  }
  // ---------- ПЕРЕЧЕНЬ РЕСУРСОВ ПЛАНЕТЫ (решение пользователя 2026-12-09) ----------
  // Вместо кнопок-фильтров — СПИСОК всех восьми ресурсов (даже нулевых: видно и чего на планете нет),
  // у каждого — сколько его на планете и кнопка «лучший свободный гекс». Щелчок по названию
  // по-прежнему красит шар по этому ресурсу, то есть прежний фильтр никуда не делся.
  //
  // СВОБОДНЫЙ ГЕКС — ТОТ, ГДЕ ВСТАНЕТ ШАХТА (слова пользователя). Проверку места даёт
  // Colony.hexSpot — ТА ЖЕ функция, которой проверяет себя обычная стройка (canBuild зовёт её):
  // секции гекса, уже стоящая такая же шахта, местность и есть ли что ей тут брать. Денег и сырья
  // в проверке нет нарочно: вопрос «куда встанет», а не «на что хватает».
  //
  // Повторный щелчок по той же кнопке показывает следующий по добыче гекс, и так по кругу; щелчок
  // по другой кнопке счёт сбрасывает.
  // СНЯТЫЕ В ЭТОМ ТАКТЕ ГЕКСЫ ПРОПУСКАЕМ (слово пользователя 2027-01-01: «пропускай те, с которых уже добыли ресурсы») — кто бы ни снял; журнал тот же, что
  // запирает съём и гасит гекс на шаре (Ship.hexesTaken), со следующим тактом они возвращаются. Помним САМ ГЕКС, а не номер: снятый
  // выпадает из списка, и по номеру следующий щелчок перескакивал бы через гекс.
  const jump = { key: null, hex: null };
  const resSum = key => surf.hexes.reduce((a, h) => a + (h.res[key] || 0), 0);
  // Какие шахты берут этот ресурс на этом гексе (пусто — не та местность). Таблица шахт одна,
  // COL_MINES/mineKeys из colony.js.
  const minesFor = (key, h) => typeof COL_MINES === 'undefined' ? []
    : Object.keys(COL_MINES).filter(m => mineKeys(m, h).includes(key));
  const byRes = key => (a, b) => (b.res[key] || 0) - (a.res[key] || 0) || surf.hexes.indexOf(a) - surf.hexes.indexOf(b);
  const takenNow = () => new Set(Ship.hexesTaken(gstar.id, planet.index, Date.now()).map(t => t.q + ',' + t.r));
  function freeHexes(key, all) {
    const taken = all ? null : takenNow();
    const col = typeof PlanetUI !== 'undefined' ? PlanetUI.colony() : null;
    return surf.hexes
      .filter(h => (h.res[key] || 0) > 0 && !(taken && taken.has(h.q + ',' + h.r)))
      .filter(h => minesFor(key, h).some(m => !col || !Colony.hexSpot(col, m, h)))
      .sort(byRes(key));
  }
  function renderLayers() {
    // Список живёт ВНУТРИ панели планеты, а её рисует planet-ui — при первом вызове контейнера
    // может ещё не быть.
    const box = $('layers'); if (!box) return;
    if (surf.station) { box.innerHTML = ''; return; }   // на палубах сырья нет — фильтровать нечего
    // ОДНА КНОПКА НА РЕСУРС (решение пользователя 2026-12-09: «сама надпись „водород 168“ является
    // кнопкой», отдельной кнопки со числом свободных гексов не надо). Кнопка делает сразу две вещи:
    // красит шар по этому ресурсу и доворачивает планету к лучшему свободному гексу; ещё раз — к
    // следующему. Сколько их всего, видно в подсказке и на самой кнопке, когда ресурс выбран.
    // пересборка только при смене (как панели planet-ui put): иначе щелчок, попавший на перерисовку раз в секунду, терялся
    const html =
      `<button class="chip wide${layer === 'terrain' ? ' on' : ''}" data-l="terrain">Местность</button>` +
      '<div class="rlist">' + RESOURCES.map(r => {
        const sum = resSum(r.key), free = sum > 0 ? freeHexes(r.key) : [];
        const at = jump.key === r.key ? free.indexOf(jump.hex) : -1;
        const tip = sum <= 0 ? 'На этой планете его нет'
          : free.length ? `Свободных гексов ${free.length}: показать лучший, ещё раз — следующий`
          : sum > 0 && freeHexes(r.key, true).length ? 'Все подходящие гексы уже сняты в этом такте — вернутся со следующим'
          : 'Есть на планете, но поставить шахту негде';
        return `<button class="chip rl${layer === r.key ? ' on' : ''}${sum > 0 ? '' : ' zero'}" ` +
          `data-j="${r.key}" title="${tip}"><span>${r.name}</span>` +
          `<i>${at >= 0 ? (at + 1) + '/' + free.length : sum > 0 ? f2(sum) : 'нет'}</i></button>`;
      }).join('') + '</div>';
    if (box._h !== html) { box._h = html; box.innerHTML = html; }
  }
  // Слушаем на документе: контейнер списка пересоздаётся вместе с панелью планеты.
  document.addEventListener('click', e => {
    if (!e.target.closest || !e.target.closest('#layers')) return;
    const j = e.target.closest('[data-j]');
    if (j) { jumpTo(j.dataset.j); return; }        // кнопка ресурса: слой + доворот к гексу
    const b = e.target.closest('.chip'); if (!b || !b.dataset.l) return;
    // СМЕНА СЛОЯ ОКНО ГЕКСА НЕ ОТКРЫВАЕТ (замечание пользователя 2026-12-09: «щелчок по фильтрам
    // почему-то открывает меню строительства на гексе»). Раньше здесь стоял renderCard(), а он зовёт
    // PlanetUI.openHex(selected) — и выбранный когда-то гекс всплывал окном на каждый щелчок по слою.
    // PlanetUI.render() только перерисовывает уже открытое окно, подсвечивая строку нового слоя.
    layer = b.dataset.l; renderLayers();
    if (typeof PlanetUI !== 'undefined') PlanetUI.render();
  });
  // К ГЕКСУ ЗДАНИЯ (слово пользователя 2026-12-25: «щелчок по шахтам должен показывать, где они на планете, как это делается с
  // гексами с ресурсами; сначала показываются наименее эффективные»; «не только по шахтам — по всем зданиям»): панель зданий
  // (planet-ui) выбирает гекс, здесь — доворот шара и выделение, как у кнопки ресурса.
  window.PlanetGlobe = { focus(q, r) { const h = surf.hexes.find(x => x.q === q && x.r === r); if (!h) return; selected = h; faceHex(h); if (typeof PlanetUI !== 'undefined') PlanetUI.render(); } };
  // Повернуть шар так, чтобы нужный гекс смотрел на зрителя, и выделить его.
  function jumpTo(key) {
    const free = freeHexes(key);
    // Ресурса нет или шахту ставить негде — слой всё равно переключаем: карту посмотреть можно всегда.
    if (!free.length) { layer = key; jump.key = null; renderLayers();
      if (typeof PlanetUI !== 'undefined') PlanetUI.render(); return; }
    const last = jump.key === key ? jump.hex : null, cmp = byRes(key);
    const h = last && free.find(x => cmp(last, x) < 0) || free[0];
    jump.key = key; jump.hex = h;
    layer = key; selected = h;
    faceHex(h);
    renderLayers();
    if (typeof PlanetUI !== 'undefined') PlanetUI.render();
  }

  function resRows(res, deposits) {
    const rows = RESOURCES.filter(r => res[r.key]).sort((a, b) => res[b.key] - res[a.key]);
    if (!rows.length) return '<div class="note">Ресурсов нет.</div>';
    const mx = Math.max(...rows.map(r => res[r.key]));
    return rows.map(r => `<div class="rr${layer === r.key ? ' hl' : ''}"><span class="rn">${r.name}${deposits && deposits.includes(r.key) ? ' ◆' : ''}</span>` +
      `<span class="rb"><i style="width:${res[r.key] / mx * 100}%"></i></span><span class="rv">${f2(res[r.key])}</span></div>`).join('');
  }
  // ЗДАНИЯ НА ГЕКСЕ (решение пользователя 2026-12-09: «щелчок по гексу не отражает, какие здания на
  // нём стоят… что это и сколько добывает в такт и в сутки, сколько просит содержания и потребляет
  // энергии, работает или нет; с куполами показывать, сколько из скольких заселено»).
  // Числа берутся у Colony.hexInfo — тем же кодом, что считает такт колонии; здесь только показ.
  function bldRows(h) {
    const col = typeof PlanetUI !== 'undefined' ? (PlanetUI.shown ? PlanetUI.shown() : PlanetUI.colony()) : null;
    if (!col || typeof Colony === 'undefined' || !Colony.hexInfo) return '';
    const list = Colony.hexInfo(col, surf, h.q, h.r);
    if (!list.length) return '';
    const n = x => x >= 100 ? Math.round(x).toLocaleString('ru-RU')
      : x >= 10 ? (Math.round(x * 10) / 10).toLocaleString('ru-RU')
      : (Math.round(x * 100) / 100).toLocaleString('ru-RU');
    return '<div class="bld">' + list.map(b => {
      const mine = RESOURCES.filter(r => b.mine[r.key] > 0)
        .map(r => `<div class="rr"><span class="rn">${r.name}</span>` +
          `<span class="rv">${n(b.mine[r.key])}</span><span class="rv">${n(b.mine[r.key] * b.dayK)}</span></div>`).join('');
      // «на складе N» — содержание платится раз в сутки со склада; не хватает — красным (жалоба пользователя 2026-12-30)
      const up = b.upkeep.filter(u => u.day > 0)
        .map(u => `<span${u.have != null && u.have < u.day ? ' style="color:#ff7a6a"' : ''}>${u.name} ${n(u.day)}${u.have != null ? ' (на складе ' + n(u.have) + ')' : ''}</span>`).join(', ');
      const short = b.upkeep.some(u => u.day > 0 && u.have != null && u.have < u.day);
      return `<div class="bli">` +
        `<div class="blh"><b>${b.name}${b.lvl > 1 ? ' · ур. ' + b.lvl : ''}</b>` +
        `<i class="${b.working ? 'ok' : 'no'}">${b.working ? 'работает' : b.why}</i></div>` +
        (b.dome ? `<div class="blf">Заселено ${b.dome.n} из ${b.dome.cap}</div>` : '') +
        (mine ? `<div class="blf">Добыча — за такт и за сутки:</div>${mine}` : '') +
        // Добывающее здание без добычи — не молчим: игрок должен видеть, что оно стоит впустую.
        (b.miner && !mine ? `<div class="blf">Добыча: ${b.working ? 'на этом гексе брать нечего' : 'нет — здание стоит'}</div>` : '') +
        `<div class="blf">Энергия ${n(b.en)} за такт` + (b.h2 > 0 ? `, водород ${n(b.h2)} за такт` : '') + '</div>' +
        (up ? `<div class="blf">Содержание за сутки: ${up}</div>` : '') +
        (short ? '<div class="note bad">Содержания на сутки на складе нет: выгрузите его из трюма. Трое суток без оплаты — здание разберут (вернётся половина).</div>' : '') +
        (b.desc ? `<div class="note">${b.desc}</div>` : '') +
        '</div>';
    }).join('') + '</div>';
  }

  // Карточки в рельсе больше нет: по эскизу пользователя (2026-12-09) щелчок по гексу открывает
  // ОКНО ГЕКСА поверх карты — его рисует planet-ui (hexWindow), здесь только передаём выбранный гекс.
  function renderCard() {
    if (typeof PlanetUI !== 'undefined' && PlanetUI.openHex) PlanetUI.openHex(selected);
  }
  // Переходы «Система / Галактика / Взлёт» теперь в панели планеты (planet-ui, data-go).

  // Рельс и шевронов больше нет: по эскизу 2026-12-09 панели стоят по углам поверх карты.


  if (typeof PlanetUI !== 'undefined') PlanetUI.init({
    gstar, planet, surf, selected: () => selected, redraw: () => {},
  });

  // planet-ui перерисовывает панель планеты и просит заново поставить кнопки слоёв.
  if (typeof PlanetUI !== 'undefined') PlanetUI.renderLayersHook = renderLayers;

  window.__dbg = () => ({ planet, surf, cam, colony: () => PlanetUI.colony(), ship: () => World.active(),
    face: (q, r) => faceHex(surf.hexes.find(h => h.q === q && h.r === r)),   // повернуть шар к гексу (проверка построек)
    // Прокрутить время вперёд: такт колонии 10 реальных минут, живьём не посмотреть.
    skip(mins = 60) {
      const back = mins * 60 * 1000;
      const sh = World.active(); if (sh.at) sh.at -= back;
      const dt = Math.floor(back / COL.TICK_MS);
      { const L = World.hexLog(); if (L.t >= 0) L.t -= dt; }   // журнал снятых гексов — тоже назад
      for (const k in sh.hv || {}) sh.hv[k].t -= dt; // иначе лимит корабля остаётся в будущем
      for (const s of World.fleet()) if (s.route) {   // авторейс: его метки времени тоже назад
        if (s !== sh && s.at) s.at -= back;
        for (const k of ['until', 'next', 'arr', 't0']) if (s.route[k]) s.route[k] -= back;
        if (s !== sh) for (const k in s.hv || {}) s.hv[k].t -= dt;
      }
      const col = PlanetUI.colony(); if (col) col.t -= Math.floor(back / COL.TICK_MS);
      World.save(); PlanetUI.tick();
      return { ship: sh, colony: PlanetUI.colony() };
    } });

  renderHud(); renderLayers(); renderCard();
  // Доворот к гексу идёт в общем кадре — отдельного таймера не заводим.
  (function frame(now) { stepSpin(now || performance.now()); draw(); requestAnimationFrame(frame); })();
})();
