// Камера и ввод для canvas-экранов (галактика, система): мышь + тач через Pointer Events.
// Щелчок/тап → opts.onTap(sx, sy); перетаскивание двигает камеру; колесо и щипок — масштаб.
function createViewport(cvs, opts) {
  const vp = { x: 0, y: 0, zoom: 1, zoomGoal: 0, follow: false, W: 0, H: 0, DPR: 1 };

  vp.toScreen = (x, y) => ({ x: (x - vp.x) * vp.zoom + vp.W / 2, y: (y - vp.y) * vp.zoom + vp.H / 2 });
  vp.toWorld = (sx, sy) => ({ x: (sx - vp.W / 2) / vp.zoom + vp.x, y: (sy - vp.H / 2) / vp.zoom + vp.y });

  vp.zoomAt = (sx, sy, factor) => {
    vp.zoomGoal = 0; // ручной масштаб отменяет автозум
    const before = vp.toWorld(sx, sy);
    vp.zoom = Math.min(opts.maxZoom(), Math.max(opts.minZoom(), vp.zoom * factor));
    const after = vp.toWorld(sx, sy);
    if (!vp.follow && !(opts.zoomCenter && opts.zoomCenter())) { vp.x += before.x - after.x; vp.y += before.y - after.y; vp.clampPan(); }
  };

  // Плавный автозум к vp.zoomGoal — вызывать каждый кадр.
  // Пределы масштаба (opts.minZoom — «всё в экран», задаётся экраном) держатся и для автозума;
  // во время пролёта (vp.fly) не мешаем — это переход между экранами.
  // Камера не уходит туда, где нечего смотреть (пользователь): центр обзора — не дальше
  // opts.panLimit() от начала координат (край системы / галактики / карты планеты).
  vp.clampPan = () => {
    if (!opts.panLimit || vp.fly) return;
    const R = opts.panLimit(), d = Math.hypot(vp.x, vp.y);
    if (d > R) { vp.x *= R / d; vp.y *= R / d; }
  };

  vp.step = dt => {
    if (vp.zoomGoal) {
      vp.zoom *= Math.pow(vp.zoomGoal / vp.zoom, Math.min(1, dt * 2));
      if (Math.abs(Math.log(vp.zoomGoal / vp.zoom)) < 0.01) vp.zoomGoal = 0;
    }
    if (!vp.fly) vp.zoom = Math.min(opts.maxZoom(), Math.max(opts.minZoom(), vp.zoom));
    vp.clampPan();
  };

  // Пролёт камеры к точке target() = {x, y} (может двигаться) с масштабом z0 → z1 за dur секунд.
  // Экранное смещение точки сводится к нулю плавно, а масштаб меняется по экспоненте — точка
  // не «убегает» с экрана при сильном приближении. vp.flyStep(dt) — каждый кадр; по окончании onEnd.
  vp.flyTo = (target, z1, dur, onEnd) => {
    const p = target();
    vp.fly = { t: 0, dur, target, z0: vp.zoom, z1, ox: (p.x - vp.x) * vp.zoom, oy: (p.y - vp.y) * vp.zoom, onEnd };
    vp.zoomGoal = 0;
  };
  vp.flyStep = dt => {
    const f = vp.fly; if (!f) return;
    f.t += dt;
    const u = Math.min(1, f.t / f.dur), e = u * u * (3 - 2 * u), p = f.target();
    vp.zoom = f.z0 * Math.pow(f.z1 / f.z0, e);
    vp.x = p.x - f.ox * (1 - e) / vp.zoom; vp.y = p.y - f.oy * (1 - e) / vp.zoom;
    if (u >= 1) { vp.fly = null; if (f.onEnd) f.onEnd(); }
  };

  function resize() {
    vp.DPR = Math.min(window.devicePixelRatio || 1, 2);
    // Своя коробка, а не окно: на экране планеты канвас — ячейка сетки между панелями, и карта
    // должна пересчитываться, когда панель свернули или развернули (docs/Интерфейс.md §1).
    // Если CSS почему-то не задал канвасу размер, его clientWidth — это собственные 300×150,
    // и мерить их бессмысленно: берём окно.
    // Свой прежний размер в стиле сначала снять: с ним клиентская ширина — это вчерашнее число, а не коробка,
    // холст навсегда оставался бы первого размера, и картинка сплющивалась при сужении окна.
    cvs.style.width = cvs.style.height = '';
    const w = cvs.clientWidth, h = cvs.clientHeight;
    vp.W = w > 310 ? w : window.innerWidth;
    vp.H = h > 160 ? h : window.innerHeight;
    cvs.width = Math.round(vp.W * vp.DPR); cvs.height = Math.round(vp.H * vp.DPR);
    if (vp.W !== w) cvs.style.width = vp.W + 'px';
    if (vp.H !== h) cvs.style.height = vp.H + 'px';
    if (opts.onResize) opts.onResize();
  }
  window.addEventListener('resize', resize);
  // Панель свернули/развернули — окно не менялось, а коробка канваса да; без наблюдателя карта
  // осталась бы в старом масштабе и съехала бы с центра.
  if (window.ResizeObserver) new ResizeObserver(resize).observe(cvs);
  resize();

  const pointers = new Map();
  let drag = null, pinch = null;

  // Канвас больше не обязан занимать весь экран (экран планеты — сетка с панелями по краям),
  // поэтому экранные координаты события переводим в координаты КАНВАСА.
  const px = e => e.clientX - cvs.getBoundingClientRect().left;
  const py = e => e.clientY - cvs.getBoundingClientRect().top;

  cvs.addEventListener('pointerdown', e => {
    try { cvs.setPointerCapture(e.pointerId); } catch (_) { /* синтетические события */ }
    // Мышь — всегда один указатель: не даём «залипшему» указателю превратить клик в щипок.
    if (e.pointerType !== 'touch') { pointers.clear(); pinch = null; }
    pointers.set(e.pointerId, { x: px(e), y: py(e) });
    if (pointers.size === 1) drag = { x: px(e), y: py(e), moved: false };
    else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), ang: Math.atan2(b.y - a.y, b.x - a.x) };
      drag = null;
    }
  });
  cvs.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) { if (opts.onHover) opts.onHover(px(e), py(e)); return; }
    const prev = pointers.get(e.pointerId);
    pointers.set(e.pointerId, { x: px(e), y: py(e) });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      vp.zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch.d);
      pinch.d = d;
      // Поворот двумя пальцами — экрану, которому он нужен (камера 3D-вида системы).
      const ang = Math.atan2(b.y - a.y, b.x - a.x), da = Math.atan2(Math.sin(ang - pinch.ang), Math.cos(ang - pinch.ang));
      pinch.ang = ang; if (opts.onTwist) opts.onTwist(da);
    } else if (drag) {
      if (!drag.moved && Math.hypot(px(e) - drag.x, py(e) - drag.y) > 7) {
        drag.moved = true;
        if (opts.onPanStart) opts.onPanStart(e);
      }
      if (drag.moved) {
        const dx = px(e) - prev.x, dy = py(e) - prev.y;
        // Экран может взять перетаскивание на себя (глобус планеты ВРАЩАЕТСЯ, а не ездит):
        // opts.onDrag вернул true — камеру не двигаем.
        if (!(opts.onDrag && opts.onDrag(dx, dy, e))) {
          vp.x -= dx / vp.zoom;
          vp.y -= dy / vp.zoom;
          vp.clampPan();
        }
      }
    }
  });
  const endPointer = e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (drag && !drag.moved && e.type === 'pointerup') opts.onTap(px(e), py(e), e);
    if (pointers.size < 2) pinch = null;
    drag = null;
  };
  cvs.addEventListener('pointerup', endPointer);
  cvs.addEventListener('pointercancel', endPointer);
  cvs.addEventListener('wheel', e => {
    e.preventDefault();
    vp.zoomAt(px(e), py(e), Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  return vp;
}

// Звёздный фон экрана (не мировые координаты): лёгкий параллакс от камеры.
// Затемнение всего экрана (переход между экранами): screenFade(1, мс) — в чёрное, screenFade(0, мс) — из чёрного.
function screenFade(to, ms) {
  let el = document.getElementById('fade');
  if (!el) {
    el = document.createElement('div'); el.id = 'fade';
    el.style.cssText = 'position:fixed;inset:0;background:#000;pointer-events:none;z-index:1000;opacity:' + (1 - to);
    document.body.appendChild(el);
    el.getBoundingClientRect(); // зафиксировать начальную прозрачность до перехода
  }
  el.style.transition = `opacity ${ms}ms ease-in-out`;
  el.style.opacity = to;
}

function drawBackdrop(ctx, vp, stars) {
  ctx.fillStyle = '#04060c';
  ctx.fillRect(0, 0, vp.W, vp.H);
  const px = vp.x * vp.zoom * 0.03, py = vp.y * vp.zoom * 0.03;
  ctx.fillStyle = '#cfd8ff';
  for (const st of stars) {
    ctx.globalAlpha = st.a;
    ctx.fillRect(((st.x * vp.W - px) % vp.W + vp.W) % vp.W, ((st.y * vp.H - py) % vp.H + vp.H) % vp.H, st.s, st.s);
  }
  ctx.globalAlpha = 1;
}

// ЦВЕТ ИГРОКА (слово пользователя 2026-12-30: «колония основана, но у игрока нет своего цвета — нужно как-то обозначать свои колонии на карте галактики
// и планеты»): белый — его нет среди 12 цветов колоний NPC (npc.js NPC_COLORS). Метка своей колонии — кольцо и плашка «★ жители».
const PLAYER_COLOR = '#f4f7ff';
// ФОН ТУМАННОСТИ ЗВЕЗДЫ (слово пользователя 2026-12-30: «если звезда выходит в туманность, это меняет её фон и горизонт», образец — облака по краям
// экрана): туманность и глубина звезды в ней — gstar.neb = { i, k } (galaxy-gen.js nebulaAt), облако — World.galaxy().nebulae[i]. Рисуется ОДИН раз
// во внеэкранный canvas своим rng от звезды. mode 'flat' — плоская карта: клубы по краям, середина чистая; 'sphere' — развёртка купола неба для 3D:
// гуще у горизонта (плоскости системы), по горизонтали замыкается. Гуща — от глубины k; числа — ДОПУЩЕНИЯ.
function starNebula(gstar) {
  if (!gstar || !gstar.neb || typeof World === 'undefined' || !World.galaxy) return null;
  const N = (World.galaxy().nebulae || [])[gstar.neb.i];
  return N ? { N, k: gstar.neb.k } : null;
}
function paintNebulaSky(gstar, mode) {
  const S = starNebula(gstar); if (!S) return null;
  const { N } = S, dust = N.kind === 'dust', W = mode === 'sphere' ? 2048 : 1024, H = mode === 'sphere' ? 1024 : 1024;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), rng = mulberry32(hashSeed((gstar.seed ^ 0x6e6562) >>> 0));
  const dens = 0.55 + 0.45 * Math.max(0, Math.min(1, (S.k - 0.35) / 0.65));   // глубже в облаке — гуще
  const g2 = () => Math.sqrt(-2 * Math.log(rng() || 1e-9)) * Math.cos(2 * Math.PI * rng());
  const puff = (x, y, r, col, a) => {
    for (const dx of mode === 'sphere' ? [-W, 0, W] : [0]) {   // купол замыкается по горизонтали
      if (x + dx + r < 0 || x + dx - r > W) continue;
      const gr = g.createRadialGradient(x + dx, y, 0, x + dx, y, r); gr.addColorStop(0, hexA(col, a)); gr.addColorStop(0.5, hexA(col, a * 0.4)); gr.addColorStop(1, hexA(col, 0));
      g.fillStyle = gr; g.fillRect(x + dx - r, y - r, r * 2, r * 2);
    }
  };
  // место клуба: плоско — у края (расстояние от середины 0,55…1,1 полудиагонали), купол — у горизонта (широта ~ гаусс)
  const spot = () => {
    if (mode === 'sphere') return [rng() * W, H / 2 + g2() * H * (rng() < 0.6 ? 0.1 : 0.26)];
    const a = rng() * Math.PI * 2, d = 0.55 + Math.pow(rng(), 0.7) * 0.55;
    return [W / 2 + Math.cos(a) * d * W * 0.62, H / 2 + Math.sin(a) * d * H * 0.62];
  };
  const R = Math.min(W, H) * (mode === 'sphere' ? 0.16 : 0.22);
  g.globalCompositeOperation = dust ? 'source-over' : 'screen';
  // клубы сгущаются гроздьями: центр грозди — место у края/горизонта, клубы — вокруг него (так облако клубится, а не ровная дымка)
  const n = Math.round(46 * dens);
  for (let i = 0; i < n; i++) {
    const [cx, cy] = spot(), cr = R * (0.5 + rng() * 0.9);
    for (let j = 0; j < 14; j++) { const a = rng() * Math.PI * 2, d = Math.abs(g2()) * cr * 0.5;
      puff(cx + Math.cos(a) * d, cy + Math.sin(a) * d, cr * (0.25 + rng() * 0.55), N.color, (dust ? 0.1 : 0.085) * dens); }
    for (let j = 0; j < 5; j++) { const a = rng() * Math.PI * 2, d = Math.abs(g2()) * cr * 0.35;
      puff(cx + Math.cos(a) * d, cy + Math.sin(a) * d, cr * (0.08 + rng() * 0.18), N.glow, (dust ? 0.1 : 0.12) * dens); }
  }
  if (dust) { g.globalCompositeOperation = 'source-over'; for (let i = 0; i < n * 3; i++) { const [x, y] = spot(); puff(x, y, R * (0.08 + rng() * 0.22), '#120a03', 0.14 * dens); } }
  if (N.kind === 'remnant') {                                     // волокна оболочки
    g.globalCompositeOperation = 'screen'; g.lineCap = 'round';
    for (let i = 0; i < 24; i++) { const [x, y] = spot(), rr = R * (0.6 + rng()), a0 = rng() * Math.PI * 2;
      g.strokeStyle = hexA(N.glow, 0.12 * dens); g.lineWidth = 1 + rng() * 3; g.beginPath(); g.arc(x, y, rr, a0, a0 + 0.5 + rng() * 1.2); g.stroke(); }
  }
  g.globalCompositeOperation = 'source-over';
  return c;
}
// Плоский фон туманности поверх звёздного фона: на весь экран «по большей стороне», без параллакса (как образец — неподвижная даль).
function drawNebulaBackdrop(ctx, vp, sky) {
  if (!sky) return;
  const s = Math.max(vp.W, vp.H);
  ctx.drawImage(sky, (vp.W - s) / 2, (vp.H - s) / 2, s, s);
}

// Масштабная сетка: n × n клеток по короткой стороне экрана, привязана к миру (едет при
// перетаскивании), каждая 10-я линия ярче. Возвращает размер клетки в мировых единицах —
// экран сам переводит его в свои единицы (св. годы, а. е.) для подписи.
function drawGridLines(ctx, vp, n) {
  const cell = Math.min(vp.W, vp.H) / n / vp.zoom;
  const tl = vp.toWorld(0, 0), br = vp.toWorld(vp.W, vp.H);
  ctx.lineWidth = 1;
  for (const axis of ['x', 'y']) {
    const lo = axis === 'x' ? tl.x : tl.y, hi = axis === 'x' ? br.x : br.y;
    for (let i = Math.floor(lo / cell); i <= Math.ceil(hi / cell); i++) {
      ctx.strokeStyle = i % 10 === 0 ? 'rgba(120,160,230,0.16)' : 'rgba(120,160,230,0.055)';
      const p = vp.toScreen(i * cell, i * cell);
      const v = Math.round(axis === 'x' ? p.x : p.y) + 0.5;
      ctx.beginPath();
      if (axis === 'x') { ctx.moveTo(v, 0); ctx.lineTo(v, vp.H); } else { ctx.moveTo(0, v); ctx.lineTo(vp.W, v); }
      ctx.stroke();
    }
  }
  return cell;
}

// Число с разумной точностью для подписей масштаба: 3 значащие цифры, пробелы в тысячах.
function niceNum(v) {
  return v >= 100 ? Math.round(Number(v.toPrecision(3))).toLocaleString('ru') : Number(v.toPrecision(2)).toLocaleString('ru');
}

// Поток частиц вдоль квадратичной кривой Безье p → m → q (вещество, которое чёрная дыра
// вытягивает из звезды). Частицы срываются по всей ширине W0 у начала, к концу поток
// сужается, частицы ускоряются и раскаляются; появляются и гаснут плавно — без резких краёв.
// time — секунды; parts — makeFlowParticles(seed). fromCol — цвет звезды (#rrggbb).
function makeFlowParticles(seed, n) {
  const rng = mulberry32(seed ^ 0xbeef);
  return Array.from({ length: n }, () => ({
    phase: rng(), speed: 0.06 + rng() * 0.08, off: gauss(rng) * 0.45, size: 0.7 + rng() * 1.2, a: 0.5 + rng() * 0.5,
  }));
}
function drawBezierFlow(ctx, p, m, q, W0, parts, time, fromCol, sizeK = 1) {
  const n = parseInt(fromCol.slice(1), 16), fr = n >> 16, fg = (n >> 8) & 255, fb = n & 255;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const pa of parts) {
    const tl = (pa.phase + pa.speed * time) % 1;
    const t = Math.pow(tl, 1.6); // у звезды медленно и густо, к дыре разгоняются и редеют
    const u = 1 - t;
    const x = u * u * p.x + 2 * u * t * m.x + t * t * q.x, y = u * u * p.y + 2 * u * t * m.y + t * t * q.y;
    let dx = 2 * u * (m.x - p.x) + 2 * t * (q.x - m.x), dy = 2 * u * (m.y - p.y) + 2 * t * (q.y - m.y);
    const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    const w = W0 * Math.pow(u, 1.25) * pa.off;
    const cx = x - dy * w, cy = y + dx * w;
    const fade = Math.min(1, tl * 6) * Math.min(1, (1 - tl) * 5); // плавно появляются и гаснут
    const hot = Math.min(1, t * 1.4);
    const r = Math.round(fr + (255 - fr) * hot), g = Math.round(fg + (170 - fg) * hot), b = Math.round(fb + (80 - fb) * hot);
    const len = (1 + t * 4) * sizeK;
    ctx.strokeStyle = `rgba(${r},${g},${b},${pa.a * fade})`;
    ctx.lineWidth = pa.size * sizeK;
    ctx.beginPath(); ctx.moveTo(cx - dx * len, cy - dy * len); ctx.lineTo(cx + dx * len * 0.3, cy + dy * len * 0.3); ctx.stroke();
  }
  ctx.restore();
}

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

// ---------- СИЛУЭТ КОРАБЛЯ ПО ЕГО ПАЛУБАМ (решение пользователя 2026-12-09) ----------
// «Сначала сам сгенерируй формы кораблей по очертаниям блок-схем в конструкторе, чтоб уже не
// треугольник просто летал, а корабль, пускай пока примитивный».
//
// Форма НЕ ВЫДУМЫВАЕТСЯ: это ровно те клетки сетки 5 × 7, которые игрок занял палубами в
// конструкторе (design.decks = [[строка, столбец, модули], …]). Столбец — вдоль корпуса: больше
// столбец — ближе к носу; строка — поперёк. Нос корабля смотрит в +X, как и раньше у треугольника,
// поэтому все экраны поворачивают его тем же heading.
//
// Рисуем примитивно и честно: каждая палуба — скруглённый прямоугольник, передние палубы получают
// нос-клин, задние — срез под двигатели. Перекрывающиеся палубы сливаются в один корпус.
//   c — контекст; design — дизайн корабля; L — та же «длина», что была у треугольника.
// SHIP_ART, shipCells, shipSpan — в ships.js: та же геометрия нужна и без экрана (ядро боя, js/battle-sim.js).

// Нарисовать корпус. Контекст уже повёрнут по курсу и смещён в точку корабля.
function drawShipBody(c, design, L, style) {
  const st = style || {};
  const cells = shipCells(design);
  const span = shipSpan(design);
  // Длина силуэта — та же, что была у треугольника (от −0,7L до L), чтобы масштабы экранов не поехали.
  const unit = (L * 1.7) / Math.max(1, span.w);
  const half = unit * (0.5 - SHIP_ART.gap);
  c.beginPath();
  for (const p of cells) {
    const x = p.x * unit, y = p.y * unit;
    const front = x + half + (p.nose ? unit * SHIP_ART.nose : 0);
    const back = x - half - (p.tail ? unit * SHIP_ART.tail : 0);
    if (p.nose) {                              // нос-клин: от бортов к острию
      c.moveTo(back, y - half);
      c.lineTo(x + half, y - half);
      c.lineTo(front, y);
      c.lineTo(x + half, y + half);
      c.lineTo(back, y + half);
      c.closePath();
    } else if (p.tail) {                       // корма: срез наружу под двигатели
      c.moveTo(back, y - half * 0.6);
      c.lineTo(x + half, y - half);
      c.lineTo(x + half, y + half);
      c.lineTo(back, y + half * 0.6);
      c.closePath();
    } else {
      c.rect(x - half, y - half, half * 2, half * 2);
    }
  }
  c.fillStyle = st.fill || '#e8f0ff';
  c.fill();
  c.strokeStyle = st.stroke || '#4c8dff';
  c.lineWidth = st.line || 1.2;
  c.stroke();
}

// Высота панелей карты → переменные CSS (--tools, --under, --sheet): карточка и нижние строки встают по НАСТОЯЩЕМУ
// размеру соседей, а не по подобранным отступам — текст в панелях переносится, и высота у них разная.
function trackPanels() {
  const $ = id => document.getElementById(id), st = document.documentElement.style, H = () => window.innerHeight;
  const set = (k, v) => st.setProperty(k, Math.round(v) + 'px');
  const upd = () => {
    set('--tools', H() - $('tools').getBoundingClientRect().top);
    set('--under', $('gauges').getBoundingClientRect().bottom);
    const low = $('status') || $('h-scale'), r = low.getBoundingClientRect();
    set('--sheet', H() - (r.height ? r.top : $('tools').getBoundingClientRect().top));
  };
  window.addEventListener('resize', upd);
  const ro = new ResizeObserver(upd);
  for (const id of ['hud', 'tools', 'gauges', 'status', 'h-scale']) if ($(id)) ro.observe($(id));
  upd();
}
if (document.body.classList.contains('map')) trackPanels();

// Ползунок в карточку полёта (экраны системы и галактики): onChange — перерисовать оценки.
// ВСЁ В ПРОЦЕНТАХ ОСТАТКА БАКА (решение пользователя: «ползунок показывает, сколько процентов бака
// из остатка расходует выбранный режим полёта; под кнопками „Экономно“ и „Быстро“ тоже»). Строка
// под кнопками — по одной ячейке под каждой (порядок как у кнопок: экономно, быстро); у ползунка —
// сколько остатка уйдёт на «Экономно» при выбранной цене. Числа ставит экран (updateEcoPay).
function mountEcoPay(el, onChange) {
  if (!el || el.dataset.ready) return;
  el.dataset.ready = '1';
  el.className = 'paybar';
  el.innerHTML = '<div class="paycost"><span data-k="eco"></span><span data-k="fast"></span></div>' +
    '<label><span>Цена скорости</span><input type="range" min="1" max="10" step="1"><b></b></label><i></i>';
  const inp = el.querySelector('input');
  inp.value = ecoPay();
  inp.addEventListener('input', () => { setEcoPay(+inp.value); if (onChange) onChange(); });
}
// cost = {eco, fast, have} — доли ПОЛНОГО бака (eco/fast — на перелёт, have — сколько в баке);
// Infinity/не число — двигатели кормит реактор. Пишет проценты от ОСТАТКА.
function updateEcoPay(el, cost) {
  if (!el || !el.dataset.ready) return;
  const pct = x => {
    if (!isFinite(x) || !(cost.have > 0) || !isFinite(cost.have)) return x === 0 || !isFinite(cost.have) ? 'топливо не тратится' : '—';
    const p = x / cost.have * 100;
    return (p < 1 ? p.toFixed(2) : p < 10 ? p.toFixed(1) : Math.round(p)).toString().replace('.', ',') + '% остатка' + (p > 100 ? ' — не хватит' : '');
  };
  el.querySelector('[data-k="eco"]').textContent = pct(cost.eco);
  el.querySelector('[data-k="fast"]').textContent = pct(cost.fast);
  const v = ecoPay();
  el.querySelector('input').value = v;
  el.querySelector('b').textContent = v + ' / 10';
  el.querySelector('i').textContent = '«Экономно»: ' + pct(cost.eco) + ' · ' +
    (v === 1 ? 'десятая часть топлива «Быстро», ' + (cost.warp ? 'пищи — больше всего' : 'дольше всего') : v === 10 ? 'как «Быстро»' : v + '/10 топлива «Быстро»');
}
