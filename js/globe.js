// ГЛОБУС ПЛАНЕТЫ: поверхность показана настоящим шаром из шестиугольников (решение пользователя
// 2026-12-09, присланная картинка — шар, выложенный шестиугольными плитами).
//
// ГЕОМЕТРИЯ НЕ САМОДЕЛЬНАЯ: это полиэдр Голдберга (js/hexsphere.js) — стандартное решение задачи
// «шар из шестиугольников», то же, что в hexasphere.js и Goldberg в Babylon.js. 12 пятиугольников
// есть всегда, без них сферу шестиугольниками не замостить; число ячеек 10·T² + 2 — 12, 42, 92, 162.
//
// Поверхность генерируется на тех же ячейках (js/surface.js, 2026-12-09): ячейка шара и есть гекс —
// 12 у астероидов, 42 / 92 / 162 у планет. Плоской карты больше нет (решение пользователя).
//
// Проекция ортографическая, как глобус в руках: точка шара поворачивается на yaw (вокруг оси планеты)
// и pitch (наклон к зрителю), видно то, что смотрит на зрителя.
const Globe = (() => {
  const TILT_MAX = Math.PI / 2 * 0.98;
  const PLATE = 0.93;            // доля плиты от ячейки: остаток — светящийся шов между плитами

  // ---------- поворот и проекция ----------
  function spin(v, yaw, pitch) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const x1 = v[0] * cy - v[2] * sy, z1 = v[0] * sy + v[2] * cy;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    return { x: x1, y: v[1] * cp - z1 * sp, z: v[1] * sp + z1 * cp };
  }
  const toScreen = (p, view) => ({ x: view.cx + p.x * view.rad, y: view.cy - p.y * view.rad });

  // ---------- ячейка шара = гекс ----------
  // С 2026-12-09 поверхность генерируется прямо на ячейках шара (js/surface.js): hexes[i] — это
  // ячейка i того же дробления (R = T), сопоставлять ничего не нужно.
  const linked = new WeakMap();
  function sphereOf(hexes, R) {
    let L = linked.get(hexes);
    if (L) return L;
    const S = HexSphere.build(R);
    const owner = S.cells.map((c, i) => hexes[i] || null);
    const first = new Map();
    owner.forEach((h, i) => { if (h) first.set(h, S.cells[i]); });
    L = { S, owner, first };
    linked.set(hexes, L);
    return L;
  }

  // ТО, ЧТО ЗА ГОРИЗОНТОМ, НЕ РИСУЕТСЯ (2026-12-09). Раньше плита бралась целиком, если ХОТЬ ОДНА её
  // вершина смотрит на зрителя, — и дальняя сторона шара проецировалась внутрь того же круга поверх
  // ближней. У луны (12 ячеек) плита шириной в 63°, поэтому там это видно сразу: обратные грани лезли
  // на лицевые. Теперь плита РЕЖЕТСЯ по кромке диска (z = 0), а разрыв закрывается дугой самой кромки.
  // После среза плиты лицевой стороны не перекрываются, и порядок рисования больше не важен.
  // Точка пересечения ребра с плоскостью z = 0: доля t даёт z = 0 точно, остаток кладём на кромку.
  function cut(a, b) {
    const t = a.z / (a.z - b.z);
    const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
    const L = Math.hypot(x, y) || 1;
    return { x: x / L, y: y / L, z: 0, limb: true };
  }
  // Между двумя точками среза идёт не хорда, а дуга кромки — иначе у плиты на краю срезан бок.
  function arc(pts) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      out.push(a);
      if (!a.limb || !b.limb) continue;
      const a0 = Math.atan2(a.y, a.x);
      let d = Math.atan2(b.y, b.x) - a0;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      const n = Math.max(1, Math.ceil(Math.abs(d) / 0.18));
      for (let k = 1; k < n; k++) {
        const u = a0 + d * k / n;
        out.push({ x: Math.cos(u), y: Math.sin(u), z: 0 });
      }
    }
    return out;
  }

  // Плита ячейки: её вершины, стянутые к центру на долю PLATE, — между плитами остаётся шов.
  function plate(cell, view) {
    const vs = [];
    let front = 0, back = 0;
    for (const v of cell.poly) {
      const m = [cell.p[0] + (v[0] - cell.p[0]) * PLATE,
                 cell.p[1] + (v[1] - cell.p[1]) * PLATE,
                 cell.p[2] + (v[2] - cell.p[2]) * PLATE];
      const L = Math.hypot(m[0], m[1], m[2]) || 1;
      const p = spin([m[0] / L, m[1] / L, m[2] / L], view.yaw, view.pitch);
      vs.push(p);
      p.z >= 0 ? front++ : back++;
    }
    if (!front) return null;                       // вся плита за горизонтом
    if (!back) return vs;                          // вся на виду
    const kept = [];                               // через горизонт: оставляем ближнюю часть
    for (let i = 0; i < vs.length; i++) {
      const a = vs[i], b = vs[(i + 1) % vs.length];
      if (a.z >= 0) kept.push(a);
      if ((a.z >= 0) !== (b.z >= 0)) kept.push(cut(a, b));
    }
    return kept.length > 2 ? arc(kept) : null;
  }

  // Щелчок: от экрана к ближайшей ячейке шара, от неё — к гексу карты.
  function hexAt(sx, sy, hexes, R, view) {
    const X = (sx - view.cx) / view.rad, Y = (view.cy - sy) / view.rad;
    const d2 = X * X + Y * Y;
    if (d2 > 1) return null;
    const Z = Math.sqrt(1 - d2);
    const cp = Math.cos(-view.pitch), sp = Math.sin(-view.pitch);   // обратный наклон
    const y0 = Y * cp - Z * sp, z1 = Y * sp + Z * cp;
    const cy = Math.cos(-view.yaw), sy2 = Math.sin(-view.yaw);      // обратный поворот вокруг оси
    const dir = [X * cy - z1 * sy2, y0, X * sy2 + z1 * cy];
    const L = sphereOf(hexes, R);
    let bi = -1, bd = -2;
    L.S.cells.forEach((c, i) => {
      const d = c.p[0] * dir[0] + c.p[1] * dir[1] + c.p[2] * dir[2];
      if (d > bd) { bd = d; bi = i; }
    });
    return bi < 0 ? null : L.owner[bi];
  }

  // ---------- СЦЕНА СЪЁМА: корабль садится, перелетает с гекса на гекс и добывает (planet.js digPose) ----------
  // F = { from, to — гексы; k — доля перелёта; lift — высота над плитой (доля радиуса); work — идёт добыча; color; t — мс }.
  // Модель та же, что у корабля на гексе (BModels 'ship'), нос — по ходу перелёта; добыча — бур-луч к плите и искры.
  const nz3 = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const cr3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  function slerp(a, b, k) {
    const d = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])), w = Math.acos(d);
    if (w < 1e-4) return a.slice();
    const s = Math.sin(w), x = Math.sin((1 - k) * w) / s, y = Math.sin(k * w) / s;
    return nz3([a[0] * x + b[0] * y, a[1] * x + b[1] * y, a[2] * x + b[2] * y]);
  }
  function flyShip(c, L, view, F) {
    const cT = L.first.get(F.to); if (!cT || typeof BModels === 'undefined') return;
    const cF = F.from ? L.first.get(F.from) : null;
    const P = cF ? slerp(cF.p, cT.p, F.k) : cT.p.slice();
    const sp = spin(P, view.yaw, view.pitch); if (sp.z <= 0.03) return;
    const cs = Math.sqrt(4 * Math.PI / L.S.cells.length), K = cs * 0.27, up = 1 + F.lift + K * 0.15;
    // нос — к цели перелёта; стоит — по прежнему курсу (к востоку)
    let fwd = cF && F.k < 1 ? (() => { const n = slerp(cF.p, cT.p, Math.min(1, F.k + 0.02)); return [n[0] - P[0], n[1] - P[1], n[2] - P[2]]; })() : null;
    const ref = Math.abs(P[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
    let e1 = fwd && Math.hypot(...fwd) > 1e-6 ? fwd : cr3(ref, P);
    const dt = e1[0] * P[0] + e1[1] * P[1] + e1[2] * P[2]; e1 = nz3([e1[0] - dt * P[0], e1[1] - dt * P[1], e1[2] - dt * P[2]]);
    const e2 = cr3(P, e1);
    const W = lp => [0, 1, 2].map(j => P[j] * up + (lp[0] * e1[j] + lp[1] * e2[j] + lp[2] * P[j]) * K);
    const S = v => toScreen(spin(v, view.yaw, view.pitch), view);
    // тень на плите — пока корабль в воздухе
    if (F.lift > 0.01) { const g = S(P.map(v => v * 1.002)); c.beginPath(); c.ellipse(g.x, g.y, view.rad * K * 0.9, view.rad * K * 0.45, 0, 0, Math.PI * 2);
      c.fillStyle = 'rgba(0,0,0,' + (0.35 / (1 + F.lift * 8)).toFixed(3) + ')'; c.fill(); }
    // добыча: луч бура к плите и искры по кругу
    if (F.work) {
      const a = S(W([0, 0, 0.3])), b = S(P.map(v => v * 1.003)), fl = 0.6 + 0.4 * Math.sin(F.t / 70);
      c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y);
      c.strokeStyle = 'rgba(255,190,90,' + fl.toFixed(2) + ')'; c.lineWidth = Math.max(1.5, view.rad * K * 0.12); c.stroke();
      for (let i = 0; i < 10; i++) {
        const ph = ((F.t / 650 + i / 10) % 1), ang = i * 2.39996 + F.t / 900, r = K * (0.35 + 1.1 * ph);
        const p = S([0, 1, 2].map(j => P[j] * (1.004 + 0.05 * ph * (1 - ph)) + (Math.cos(ang) * e1[j] + Math.sin(ang) * e2[j]) * r));
        c.beginPath(); c.arc(p.x, p.y, Math.max(1, view.rad * 0.006 * (1 - ph)), 0, Math.PI * 2);
        c.fillStyle = 'rgba(255,' + Math.round(200 - 80 * ph) + ',90,' + (1 - ph).toFixed(2) + ')'; c.fill();
      }
    }
    // кольцо хозяина и модель
    c.beginPath();
    for (let s2 = 0; s2 <= 20; s2++) { const t = s2 / 20 * Math.PI * 2, p = S(W([Math.cos(t) * 1.2, Math.sin(t) * 1.2, 0.02])); s2 ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y); }
    c.closePath(); c.strokeStyle = F.color || '#3fb950'; c.lineWidth = Math.max(1.2, view.rad * K * 0.12); c.stroke();
    const faces = [];
    for (const f of BModels.mesh('ship')) {
      const ns = spin([0, 1, 2].map(j => f.n[0] * e1[j] + f.n[1] * e2[j] + f.n[2] * P[j]), view.yaw, view.pitch);
      if (ns.z <= 0.001) continue;
      const pts = f.pts.map(lp => spin(W(lp), view.yaw, view.pitch));
      faces.push({ f, ns, pts, z: pts.reduce((s, p) => s + p.z, 0) / pts.length });
    }
    faces.sort((A, B) => A.z - B.z);
    for (const Fc of faces) {
      c.beginPath(); Fc.pts.forEach((p, j) => { const s = toScreen(p, view); j ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y); });
      c.closePath(); c.fillStyle = BModels.shade(Fc.f, Fc.ns); c.fill();
      c.strokeStyle = 'rgba(0,0,0,0.28)'; c.lineWidth = 0.6; c.stroke();
    }
  }

  // ---------- рисование ----------
  // opts.paint(h) → цвет плиты; opts.marks — постройки; opts.sel — выделенный гекс; opts.dim — снятые в этом такте (Set гексов);
  // opts.fly — сцена съёма активного корабля (flyShip).
  function draw(c, hexes, R, view, opts) {
    const L = sphereOf(hexes, R), o = opts || {};
    c.save();
    // Подложка: ореол, светящаяся кромка и тёмное нутро — её и видно в швах между плитами.
    const halo = c.createRadialGradient(view.cx, view.cy, view.rad * 0.7, view.cx, view.cy, view.rad * 1.14);
    halo.addColorStop(0, 'rgba(60,170,230,0)');
    halo.addColorStop(0.85, 'rgba(70,190,245,0.26)');
    halo.addColorStop(1, 'rgba(70,190,245,0)');
    c.beginPath(); c.arc(view.cx, view.cy, view.rad * 1.14, 0, Math.PI * 2);
    c.fillStyle = halo; c.fill();
    c.beginPath(); c.arc(view.cx, view.cy, view.rad, 0, Math.PI * 2);
    c.fillStyle = 'rgba(70,190,245,0.45)'; c.fill();
    c.beginPath(); c.arc(view.cx, view.cy, view.rad * 0.985, 0, Math.PI * 2);
    c.fillStyle = '#06101a'; c.fill();

    L.S.cells.forEach((cell, i) => {
      const pts = plate(cell, view);
      if (!pts) return;
      const h = L.owner[i];
      c.beginPath();
      pts.forEach((p, k) => { const s = toScreen(p, view); k ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y); });
      c.closePath();
      c.fillStyle = h && o.paint ? o.paint(h) : '#223246';
      c.fill();
      // Притенение к краю диска: объём без расчёта освещения по нормали.
      const cen = spin(cell.p, view.yaw, view.pitch);
      const shade = Math.min(1, Math.max(0, 1 - cen.z));   // центр ячейки может уйти за горизонт — предел 1
      if (shade > 0.01) { c.fillStyle = 'rgba(0,0,0,' + (shade * 0.6).toFixed(3) + ')'; c.fill(); }
      if (h && o.dim && o.dim.has(h)) { c.fillStyle = 'rgba(4,8,16,0.58)'; c.fill(); }   // снят в этом такте — темнее до конца такта
      c.strokeStyle = 'rgba(130,230,255,' + (0.12 + 0.28 * Math.max(0, cen.z)).toFixed(3) + ')';
      c.lineWidth = Math.max(1, view.rad * 0.005);
      c.stroke();
    });

    // Постройки: МОДЕЛЬКИ (BModels, слово пользователя 2026-12-18) стоят на плите; несколько построек гекса — по кругу вокруг
    // центра плиты, дальние (к горизонту) рисуются первыми. Стройка — кружок прогресса на стойке, прочие метки — коробка.
    // Подпись — только у гекса под курсором и выделенного (o.hover, o.sel): полное имя каждой постройки.
    const byHex = new Map();
    for (const m of (o.marks || [])) if (m.model) { const k = m.q + ',' + m.r; byHex.set(k, (byHex.get(k) || 0) + 1); }
    const seenHex = new Map(), models = [], labels = new Map();
    for (const m of (o.marks || [])) {
      if (!m.model) continue;
      const h = hexes.find(x => x.q === m.q && x.r === m.r); if (!h) continue;
      const cell = L.first.get(h); if (!cell) continue;
      const k = m.q + ',' + m.r, n = byHex.get(k), i = seenHex.get(k) || 0; seenHex.set(k, i + 1);
      // место на плите: касательные оси ячейки — «восток» t1 (от оси планеты) и «север» t2; несколько построек — по кругу
      const cell2 = cell.p, ref = Math.abs(cell2[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
      const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const nz = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
      const cs = Math.sqrt(4 * Math.PI / L.S.cells.length);           // размер плиты на единичном шаре
      const off = n > 1 ? 0.22 * cs : 0, a = i * 2 * Math.PI / Math.max(1, n);
      let e1 = nz(cr(ref, cell2)), e2 = cr(cell2, e1);
      const P0 = nz([0, 1, 2].map(j => cell2[j] + (e1[j] * Math.cos(a) + e2[j] * Math.sin(a)) * off));
      e1 = nz(cr(ref, P0)); e2 = cr(P0, e1);
      const cen = spin(P0, view.yaw, view.pitch);
      if (cen.z <= 0.03) continue;
      models.push({ m, P0, e1, e2, k: cs * (n > 1 ? 0.17 : 0.27), z: cen.z });
      if (m.label && (h === o.hover || h === o.sel)) { const L2 = labels.get(h) || { x: 0, y: 1e9, list: [] }; labels.set(h, L2);
        const kk = cs * (n > 1 ? 0.17 : 0.27), top = toScreen(spin(P0.map((v, j) => v * (1 + kk * 2.4)), view.yaw, view.pitch), view);
        L2.list.push(m); L2.x += top.x; L2.y = Math.min(L2.y, top.y - 6); L2.n = (L2.n || 0) + 1; }
    }
    // 3D: каждая модель — грани в своей системе (BModels.mesh) → точка шара → поворот шара → экран. Основания цвета хозяина —
    // первыми (лежат на плите), грани всех моделей — от дальних к ближним, спиной к зрителю — не рисуются.
    if (typeof BModels !== 'undefined' && models.length) {
      const W = (M0, lp) => M0.P0.map((v, j) => v + (lp[0] * M0.e1[j] + lp[1] * M0.e2[j] + lp[2] * M0.P0[j]) * M0.k);
      const faces = [];
      for (const M0 of models) {
        const own = M0.m.color || M0.m.stroke;
        if (own) {
          c.beginPath();
          for (let s2 = 0; s2 <= 20; s2++) { const t = s2 / 20 * Math.PI * 2;
            const p = toScreen(spin(W(M0, [Math.cos(t) * 1.2, Math.sin(t) * 1.2, 0.02]), view.yaw, view.pitch), view);
            s2 ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y); }
          c.closePath(); c.fillStyle = 'rgba(8,14,26,0.5)'; c.fill();
          c.strokeStyle = own; c.lineWidth = Math.max(1.2, view.rad * M0.k * 0.12); c.stroke();
        }
        for (const f of BModels.mesh(M0.m.model)) {
          const nw = [0, 1, 2].map(j => f.n[0] * M0.e1[j] + f.n[1] * M0.e2[j] + f.n[2] * M0.P0[j]);
          const ns = spin(nw, view.yaw, view.pitch);
          if (ns.z <= 0.001) continue;
          const pts = f.pts.map(lp => spin(W(M0, lp), view.yaw, view.pitch));
          faces.push({ f, ns, pts, z: pts.reduce((s, p) => s + p.z, 0) / pts.length });
        }
      }
      faces.sort((A, B) => A.z - B.z);
      c.lineJoin = 'round';
      for (const F of faces) {
        c.beginPath();
        F.pts.forEach((p, j) => { const s = toScreen(p, view); j ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y); });
        c.closePath();
        c.fillStyle = BModels.shade(F.f, F.ns); c.fill();
        if (!F.f.a) { c.strokeStyle = 'rgba(0,0,0,0.28)'; c.lineWidth = 0.6; c.stroke(); }   // стекло (купол) — без сетки рёбер
      }
    }
    // ЗНАЧОК «ЧЕГО-ТО НЕ ХВАТАЕТ» над зданием (m.badge: { icon, warn } — Colony.bldStatus): стоит — красный круг, скоро встанет — жёлтый
    for (const M0 of models) {
      const B = M0.m.badge; if (!B) continue;
      const top = toScreen(spin(M0.P0.map(v => v * (1 + M0.k * 2.6)), view.yaw, view.pitch), view), r = Math.max(10, Math.min(14, view.rad * M0.k * 0.55));
      c.beginPath(); c.arc(top.x, top.y - r, r, 0, Math.PI * 2);
      c.fillStyle = B.warn ? 'rgba(70,52,8,0.92)' : 'rgba(80,14,14,0.92)'; c.fill();
      c.strokeStyle = B.warn ? '#ffcd5a' : '#ff6a5a'; c.lineWidth = 1.6; c.stroke();
      c.font = Math.round(r * 1.15) + 'px system-ui, "Segoe UI Emoji", sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = '#ffffff'; c.fillText(B.icon, top.x, top.y - r + 0.5);
    }
    if (o.fly) flyShip(c, L, view, o.fly);
    for (const m of (o.marks || [])) {
      if (m.model) continue;
      const h = hexes.find(x => x.q === m.q && x.r === m.r); if (!h) continue;
      const cell = L.first.get(h); if (!cell) continue;
      const cen = spin(cell.p, view.yaw, view.pitch);
      if (cen.z <= 0.02) continue;
      const s = toScreen(cen, view);
      const up = toScreen({ x: cen.x * 1.1, y: cen.y * 1.1, z: cen.z }, view);
      const w = Math.max(2.5, view.rad * 0.03 * (0.5 + cen.z * 0.5));
      c.beginPath(); c.moveTo(s.x, s.y); c.lineTo(up.x, up.y);
      c.strokeStyle = 'rgba(8,16,30,0.85)'; c.lineWidth = Math.max(1.5, w * 0.5); c.stroke();
      // СТРОЙКА — КРУЖОК ПРОГРЕССА, а не коробка (решение пользователя 2026-12-10: «когда на гексе
      // идёт стройка, этого не видно — сделай там кружок прогресса»). Дуга от 12 часов по часовой
      // показывает долю готовности; подписи нет нарочно — на шаре она нечитаема и мешает.
      if (m.ring != null) {
        const p = Math.max(0, Math.min(1, m.ring));
        c.beginPath(); c.arc(up.x, up.y, w * 1.15, 0, Math.PI * 2);
        c.fillStyle = 'rgba(14,22,40,0.88)'; c.fill();
        c.strokeStyle = 'rgba(255,255,255,0.22)'; c.lineWidth = Math.max(1.5, w * 0.45); c.stroke();
        if (p > 0) {
          c.beginPath();
          c.arc(up.x, up.y, w * 1.15, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2);
          c.strokeStyle = m.stroke || '#ffb454'; c.lineWidth = Math.max(1.5, w * 0.45); c.stroke();
        }
        continue;
      }
      c.beginPath(); c.rect(up.x - w, up.y - w, w * 2, w * 2);
      c.fillStyle = m.fill || 'rgba(14,22,40,0.92)'; c.fill();
      c.strokeStyle = m.stroke || '#8fb4ff'; c.lineWidth = Math.max(1, w * 0.3); c.stroke();
      if (m.text && w > 4) {
        c.fillStyle = m.ink || '#dce7ff';
        c.font = Math.round(w * 1.4) + 'px system-ui, sans-serif';
        c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(m.text, up.x, up.y + w * 0.05);
      }
    }

    if (o.sel) {                                   // выделение — белый контур плиты гекса
      L.S.cells.forEach((cell, i) => {
        if (L.owner[i] !== o.sel) return;
        const pts = plate(cell, view); if (!pts) return;
        c.beginPath();
        pts.forEach((p, k) => { const s = toScreen(p, view); k ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y); });
        c.closePath();
        c.strokeStyle = '#ffffff'; c.lineWidth = 2.5; c.stroke();
      });
    }
    // ПОДПИСИ ПОСТРОЕК гекса под курсором и выделенного — плашка над моделями, строка на постройку
    for (const L2 of labels.values()) {
      const fs = 12, lh = 16, x = L2.x / L2.n;
      c.font = fs + 'px system-ui, sans-serif';
      const w = Math.max(...L2.list.map(m => c.measureText(m.label).width)) + 22, hgt = L2.list.length * lh + 8;
      const bx = x - w / 2, by = Math.max(4, L2.y - hgt);
      c.fillStyle = 'rgba(10,16,30,0.9)'; c.strokeStyle = 'rgba(143,180,255,0.6)'; c.lineWidth = 1;
      c.beginPath(); if (c.roundRect) c.roundRect(bx, by, w, hgt, 6); else c.rect(bx, by, w, hgt); c.fill(); c.stroke();
      c.textAlign = 'left'; c.textBaseline = 'middle';
      L2.list.forEach((m, i) => {
        const yy = by + 4 + lh * i + lh / 2;
        c.fillStyle = m.color || m.stroke || '#8fb4ff'; c.beginPath(); c.arc(bx + 9, yy, 3.5, 0, Math.PI * 2); c.fill();
        c.fillStyle = '#e6eeff'; c.fillText(m.label, bx + 17, yy + 0.5);
      });
    }
    c.restore();
    return L;
  }

  // Ограничение наклона: за полюс не заваливаемся, иначе теряется «верх-низ».
  const clampPitch = p => Math.max(-TILT_MAX, Math.min(TILT_MAX, p));

  return { draw, hexAt, sphereOf, toScreen, clampPitch };
})();
