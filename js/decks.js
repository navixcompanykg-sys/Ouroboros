// ПАЛУБЫ СТАНЦИИ (ТЗ §8.36: «вместо глобуса — станция с палубами, в которые, как на гексы, ставятся постройки»).
// Та же станция, что на карте системы: основа (палуба 0) — ядро в центре, остальные палубы — секции кольца по кругу.
// Постройка занимает столько секций подряд, сколько палуб (deckSpan). Проекция и поворот — как у глобуса, модельки — BModels.
// Только рисунок и попадание щелчком: кто что занял, говорит PlanetUI.marks().
const Decks = (() => {
  const PITCH = 0.95;                               // наклон по умолчанию: кольцо видно сверху и чуть сбоку
  const IN = 0.6, OUT = 1, HUB = 0.27, THICK = 0.07, GAP = 0.09;   // доли радиуса; GAP — доля секции под шов
  const clampPitch = p => Math.max(0.45, Math.min(1.5, p));   // снизу и строго с ребра кольцо не показываем
  const TAU = Math.PI * 2;

  // Точка станции (x, z — плоскость кольца, y — вверх) → экран; z результата — ближе к зрителю больше.
  function spin(v, view) {
    const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw), cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
    const x = v[0] * cy - v[2] * sy, z = v[0] * sy + v[2] * cy;
    return { x, y: v[1] * cp - z * sp, z: v[1] * sp + z * cp };
  }
  const at = (v, view) => { const p = spin(v, view); return { x: view.cx + p.x * view.rad, y: view.cy - p.y * view.rad, z: p.z }; };
  // Секции: палубы 1…N−1 делят круг поровну.
  const step = n => TAU / (n - 1);
  const angOf = (q, n) => (q - 1) * step(n) - Math.PI / 2;
  const pol = (a, r, y) => [Math.cos(a) * r, y, Math.sin(a) * r];

  function sector(a0, a1, r0, r1, y) {
    const k = Math.max(2, Math.ceil((a1 - a0) / 0.06)), out = [];
    for (let i = 0; i <= k; i++) out.push(pol(a0 + (a1 - a0) * i / k, r1, y));
    for (let i = k; i >= 0; i--) out.push(pol(a0 + (a1 - a0) * i / k, r0, y));
    return out;
  }
  const disc = (r, y) => Array.from({ length: 40 }, (_, i) => pol(i / 40 * TAU, r, y));
  function path(c, pts, view) {
    c.beginPath(); pts.forEach((v, i) => { const s = at(v, view); i ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y); }); c.closePath();
  }
  // Боковая стенка кольца или ядра: видна только обращённая к зрителю часть.
  function wall(c, r, h, view, col, inner) {
    const n = 90;
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU, b = (i + 1) / n * TAU, m = spin(pol((a + b) / 2, inner ? -1 : 1, 0), view);
      if (m.z <= 0) continue;
      path(c, [pol(a, r, 0), pol(b, r, 0), pol(b, r, -h), pol(a, r, -h)], view);
      const k = 0.45 + 0.55 * Math.max(0, m.z * 0.7 - m.x * 0.5);
      c.fillStyle = 'rgb(' + col.map(v => Math.round(v * k)).join(',') + ')'; c.fill();
      c.strokeStyle = c.fillStyle; c.lineWidth = 1; c.stroke();
    }
  }

  // Палуба под курсором. Под постройкой — её первая палуба: по ней постройка записана.
  function deckAt(sx, sy, hexes, view, marks) {
    const x = (sx - view.cx) / view.rad, y = -(sy - view.cy) / view.rad, z = -y / Math.sin(view.pitch);   // плоскость y = 0
    const X = x * Math.cos(view.yaw) + z * Math.sin(view.yaw), Z = -x * Math.sin(view.yaw) + z * Math.cos(view.yaw), d = Math.hypot(X, Z);
    if (d <= HUB) return hexes[0];
    if (d < IN || d > OUT) return null;
    const n = hexes.length, a = ((Math.atan2(Z, X) + Math.PI / 2) % TAU + TAU) % TAU, q = 1 + Math.min(n - 2, Math.floor(a / step(n)));
    const m = (marks || []).find(m => m.span && m.q > 0 && m.q <= q && q < m.q + m.span);
    return hexes[m ? m.q : q];
  }

  function draw(c, hexes, R, view, o) {
    const n = hexes.length, w = step(n), marks = o.marks || [], g = w * GAP / 2;
    const spans = marks.filter(m => m.span && m.q > 0), taken = q => spans.some(m => m.q <= q && q < m.q + m.span);
    // Бронь под портал (дальняя станция, портала нет) — та же, что держит стройка: Colony.hexSpot.
    const far = o.far && typeof COL_BUILDINGS !== 'undefined' ? COL_BUILDINGS.find(b => b.farOnly) : null;
    const res0 = far && !marks.some(m => m.model === far.key) ? n - deckSpan(far) : n;
    c.save(); c.lineJoin = 'round';
    // Крылья солнечных панелей — дальше всего, под кольцом.
    for (const s of [-1, 1]) {
      path(c, [[s * 0.98, -0.04, -0.03], [s * 1.12, -0.04, -0.03], [s * 1.12, -0.04, 0.03], [s * 0.98, -0.04, 0.03]], view); c.fillStyle = '#5b697b'; c.fill();
      for (let i = 0; i < 4; i++) {
        const x0 = s * (1.1 + i * 0.13), x1 = s * (1.22 + i * 0.13);
        path(c, [[x0, -0.04, -0.17], [x1, -0.04, -0.17], [x1, -0.04, 0.17], [x0, -0.04, 0.17]], view);
        c.fillStyle = '#1d3f73'; c.fill(); c.strokeStyle = 'rgba(143,180,230,0.6)'; c.lineWidth = 1; c.stroke();
      }
    }
    // Низ кольца, внутренняя стенка (видна дальняя половина), спицы, ядро.
    wall(c, IN, THICK, view, [70, 84, 104], true);
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2 + Math.PI / 4, d = 0.035, X = Math.cos(a), Z = Math.sin(a), P = (r, s) => [X * r - Z * d * s, -0.02, Z * r + X * d * s];
      path(c, [P(HUB * 0.9, 1), P(IN + 0.01, 1), P(IN + 0.01, -1), P(HUB * 0.9, -1)], view); c.fillStyle = '#4b5a6e'; c.fill();
      c.strokeStyle = 'rgba(143,180,230,0.35)'; c.lineWidth = 1; c.stroke();
    }
    wall(c, HUB, THICK * 1.4, view, [120, 136, 158]);
    path(c, disc(HUB, 0), view); c.fillStyle = '#4a5a72'; c.fill(); c.strokeStyle = 'rgba(160,195,240,0.7)'; c.lineWidth = 1.5; c.stroke();
    path(c, disc(HUB * 0.72, 0), view); c.strokeStyle = 'rgba(160,195,240,0.25)'; c.stroke();
    // Кольцо: подложка со стенкой и секции-палубы.
    wall(c, OUT, THICK, view, [120, 136, 158]);
    c.beginPath();
    for (const r of [OUT, IN]) { disc(r, 0).forEach((v, i) => { const s = at(v, view); i ? c.lineTo(s.x, s.y) : c.moveTo(s.x, s.y); }); c.closePath(); }
    c.fillStyle = '#0c1420'; c.fill('evenodd');
    for (let q = 1; q < n; q++) {
      const a = angOf(q, n), busy = taken(q), rs = q >= res0 && !busy;
      path(c, sector(a + g, a + w - g, IN + 0.012, OUT - 0.012, 0), view);
      c.fillStyle = busy ? '#4a5d7a' : rs ? '#2e2a4a' : '#26344a'; c.fill();
      c.strokeStyle = rs ? 'rgba(170,140,255,0.45)' : 'rgba(143,180,230,0.28)'; c.lineWidth = 1; c.stroke();
    }
    const outline = (q, span, col, lw) => {
      if (!q) path(c, disc(HUB, 0), view); else { const a = angOf(q, n); path(c, sector(a + g, a + w * span - g, IN + 0.012, OUT - 0.012, 0), view); }
      c.strokeStyle = col; c.lineWidth = lw; c.stroke();
    };
    const spanOf = q => { const m = spans.find(m => m.q === q); return m ? m.span : 1; };
    for (const m of spans) outline(m.q, m.span, m.color || m.stroke || '#8fb4ff', 1.6);
    if (o.hover) outline(o.hover.q, spanOf(o.hover.q), 'rgba(255,255,255,0.55)', 1.5);
    if (o.sel) outline(o.sel.q, spanOf(o.sel.q), '#ffffff', 2.5);

    // Номера палуб — каждая пятая, снаружи кольца.
    const fs = Math.max(9, Math.min(13, view.rad * 0.045));
    c.font = fs + 'px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = 'rgba(190,208,238,0.7)';
    for (let q = 1; q < n; q++) if (q === 1 || q % 5 === 0) { const s = at(pol(angOf(q, n) + w / 2, OUT + 0.07, 0), view); c.fillText(q, s.x, s.y); }
    if (res0 < n) { const s = at(pol(angOf(res0, n) + w * (n - res0) / 2, (IN + OUT) / 2, 0), view); c.fillStyle = 'rgba(205,188,255,0.9)'; c.fillText('под портал', s.x, s.y); }

    // Постройки: место модельки — середина её секций; масштаб — сколько влезает по дуге и по ширине кольца.
    const spot = m => {
      if (!m.q) return { P: [0, 0, 0], a: Math.PI / 2, k: HUB * 0.62 };
      const a = angOf(m.q, n) + w * (m.span || 1) / 2, r = (IN + OUT) / 2;
      return { P: pol(a, r, 0), a, k: Math.min(0.17, Math.max(0.062, w * (m.span || 1) * r * 0.46)) };
    };
    const faces = [];
    for (const m of marks) {
      if (!m.model) continue;
      const S = spot(m), t = [-Math.sin(S.a), 0, Math.cos(S.a)], u = [-Math.cos(S.a), 0, -Math.sin(S.a)];   // вдоль кольца и к ядру
      const dir = v => [t[0] * v[0] + u[0] * v[1], v[2], t[2] * v[0] + u[2] * v[1]];
      for (const f of BModels.mesh(m.model)) {
        const ns = spin(dir(f.n), view); if (ns.z <= 0.001) continue;
        const pts = f.pts.map(p => at(dir(p).map((v, j) => S.P[j] + v * S.k), view));
        faces.push({ f, ns, pts, z: pts.reduce((s, p) => s + p.z, 0) / pts.length });
      }
    }
    faces.sort((A, B) => A.z - B.z);
    for (const F of faces) {
      c.beginPath(); F.pts.forEach((p, j) => j ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)); c.closePath();
      c.fillStyle = BModels.shade(F.f, F.ns); c.fill();
      if (!F.f.a) { c.strokeStyle = 'rgba(0,0,0,0.28)'; c.lineWidth = 0.6; c.stroke(); }
    }
    // Стройка — кружок прогресса, как на глобусе.
    for (const m of marks) {
      if (m.ring == null) continue;
      const S = spot(m), s = at([S.P[0], 0.05, S.P[2]], view), r = Math.max(7, view.rad * 0.045), p = Math.max(0, Math.min(1, m.ring));
      c.lineWidth = Math.max(2, r * 0.35);
      c.beginPath(); c.arc(s.x, s.y, r, 0, TAU); c.fillStyle = 'rgba(14,22,40,0.88)'; c.fill(); c.strokeStyle = 'rgba(255,255,255,0.22)'; c.stroke();
      if (p > 0) { c.beginPath(); c.arc(s.x, s.y, r, -Math.PI / 2, -Math.PI / 2 + p * TAU); c.strokeStyle = m.stroke || '#ffb454'; c.stroke(); }
    }
    // Подпись постройки под курсором и выделенной.
    for (const m of marks) {
      if (!m.model || !m.label || !((o.hover && o.hover.q === m.q) || (o.sel && o.sel.q === m.q))) continue;
      const S = spot(m), s = at([S.P[0], S.k * 2.4, S.P[2]], view);
      c.font = '12px system-ui, sans-serif';
      const tw = c.measureText(m.label).width + 22, x = s.x - tw / 2, y = Math.max(4, s.y - 26);
      c.fillStyle = 'rgba(10,16,30,0.9)'; c.strokeStyle = 'rgba(143,180,255,0.6)'; c.lineWidth = 1;
      c.beginPath(); if (c.roundRect) c.roundRect(x, y, tw, 20, 6); else c.rect(x, y, tw, 20); c.fill(); c.stroke();
      c.fillStyle = m.color || m.stroke || '#8fb4ff'; c.beginPath(); c.arc(x + 9, y + 10, 3.5, 0, TAU); c.fill();
      c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillStyle = '#e6eeff'; c.fillText(m.label, x + 17, y + 10.5);
    }
    c.restore();
  }
  return { draw, deckAt, clampPitch, PITCH };
})();
