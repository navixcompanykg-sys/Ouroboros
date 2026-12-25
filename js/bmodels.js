// МОДЕЛЬКИ ЗДАНИЙ НА ГЛОБУСЕ — НАСТОЯЩИЕ 3D-ОБЪЕКТЫ (слова пользователя 2026-12-18: «простенькие модельки зданий, каждому
// зданию своя; буквы не очень»; «полноценными 3D-объектами на поверхности планеты, а то картинка не ложится»).
// Модель — набор граней в СВОЕЙ системе: x, y — по поверхности, z — вверх по нормали, единица — полширины постройки.
// Глобус (js/globe.js) ставит её на плиту: точка = центр плиты + (x·t1 + y·t2 + z·n)·масштаб, поворачивает вместе с шаром,
// отбрасывает грани спиной к зрителю и рисует от дальних к ближним, свет — с одной стороны экрана. Только рисунок.
const BModels = (() => {
  const meshes = {};
  let F = null;                                   // грани собираемой модели
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  // грань: нормаль наружу — от центра фигуры (все фигуры выпуклые)
  function face(pts, col, mid, extra) {
    let n = [0, 0, 0];
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length];
      n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); }
    n = norm(n);
    const c = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length, s[2] + p[2] / pts.length], [0, 0, 0]);
    const d = sub(c, mid); if (n[0] * d[0] + n[1] * d[1] + n[2] * d[2] < 0) n = n.map(v => -v);
    F.push(Object.assign({ pts, n, col }, extra || {}));
  }
  function box(x, y, z, w, d, h, col) {
    const v = (i, j, k) => [x + i * w, y + j * d, z + k * h], mid = [x + w / 2, y + d / 2, z + h / 2];
    face([v(0, 0, 1), v(1, 0, 1), v(1, 1, 1), v(0, 1, 1)], col, mid);
    face([v(0, 0, 0), v(1, 0, 0), v(1, 0, 1), v(0, 0, 1)], col, mid);
    face([v(1, 0, 0), v(1, 1, 0), v(1, 1, 1), v(1, 0, 1)], col, mid);
    face([v(1, 1, 0), v(0, 1, 0), v(0, 1, 1), v(1, 1, 1)], col, mid);
    face([v(0, 1, 0), v(0, 0, 0), v(0, 0, 1), v(0, 1, 1)], col, mid);
  }
  // труба от a до b радиуса r (с торцами); top — цвет торца b
  function tube(a, b, r, col, top, seg) {
    seg = seg || 12;
    const ax = norm(sub(b, a)), ref = Math.abs(ax[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const u = norm(cross(ax, ref)), w = cross(ax, u), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const rim = (p, k) => { const t = k / seg * Math.PI * 2, c = Math.cos(t) * r, s = Math.sin(t) * r;
      return [p[0] + u[0] * c + w[0] * s, p[1] + u[1] * c + w[1] * s, p[2] + u[2] * c + w[2] * s]; };
    for (let k = 0; k < seg; k++) face([rim(a, k), rim(a, k + 1), rim(b, k + 1), rim(b, k)], col, mid);
    face(Array.from({ length: seg }, (_, k) => rim(b, k)), top || col, mid);
    face(Array.from({ length: seg }, (_, k) => rim(a, k)), col, mid);
  }
  const cyl = (x, y, z, r, h, col, top) => tube([x, y, z], [x, y, z + h], r, col, top);
  const beam = (a, b, t, col) => tube(a, b, t, col, col, 4);
  // конус: основание радиуса r на высоте z, вершина на z + h (h < 0 — воронка остриём вниз, верх — цвет in)
  function cone(x, y, z, r, h, col, inner) {
    const seg = 12, tip = [x, y, z + h], mid = [x, y, z + h / 3];
    const rim = k => { const t = k / seg * Math.PI * 2; return [x + Math.cos(t) * r, y + Math.sin(t) * r, z]; };
    for (let k = 0; k < seg; k++) face([rim(k), rim(k + 1), tip], col, mid);
    face(Array.from({ length: seg }, (_, k) => rim(k)), inner || col, mid);
  }
  function dome(x, y, z, r, col, alpha) {
    const seg = 12, rows = 4, mid = [x, y, z];
    const pt = (i, k) => { const ph = i / rows * Math.PI / 2, t = k / seg * Math.PI * 2;
      return [x + Math.cos(t) * Math.cos(ph) * r, y + Math.sin(t) * Math.cos(ph) * r, z + Math.sin(ph) * r]; };
    for (let i = 0; i < rows; i++) for (let k = 0; k < seg; k++)
      face(i === rows - 1 ? [pt(i, k), pt(i, k + 1), pt(rows, 0)] : [pt(i, k), pt(i, k + 1), pt(i + 1, k + 1), pt(i + 1, k)], col, mid, alpha ? { a: alpha } : null);
  }
  // кольцо из брусьев: в плоскости XY (горизонтальное) или XZ (стоячее), центр (x, y, z)
  function ring(x, y, z, r, col, t, upright) {
    const seg = 14, p = k => { const a = k / seg * Math.PI * 2; return upright ? [x + Math.cos(a) * r * 0.6, y, z + Math.sin(a) * r] : [x + Math.cos(a) * r, y + Math.sin(a) * r, z]; };
    for (let k = 0; k < seg; k++) beam(p(k), p(k + 1), t || 0.07, col);
  }

  const M = {
    mine_s() { box(-0.9, -0.6, 0, 1.1, 1.2, 0.5, '#8a7a66'); cone(0.5, 0.5, 0, 0.45, 0.45, '#a08a6a');
      box(-0.6, -0.35, 0.5, 0.4, 0.4, 1.3, '#c9a24a'); beam([-0.4, -0.15, 1.8], [-0.4, -0.15, 2.3], 0.05, '#ffd27a'); },
    mine_c() { cyl(0, 0, 0, 0.95, 0.25, '#3d7fa8'); box(-0.45, -0.45, 0.25, 0.9, 0.9, 0.45, '#9fb3c4'); cyl(0.2, -0.1, 0.7, 0.15, 0.9, '#d9a441'); },
    mine_e() { cyl(0, 0, 0, 0.95, 0.2, '#3d7fa8'); cyl(-0.35, 0.1, 0.2, 0.38, 0.9, '#3fbfa8', '#9ff0d8'); cyl(0.4, -0.3, 0.2, 0.3, 0.7, '#3fbfa8', '#9ff0d8'); },
    mine_b() { box(-0.9, -0.5, 0, 1.3, 1.0, 0.55, '#c8d4c0'); box(-0.85, -0.45, 0.55, 1.2, 0.9, 0.12, '#5fc45a'); cyl(0.65, 0.5, 0, 0.3, 0.75, '#8fa0b0'); },
    gen() { box(-0.9, -0.3, 0, 0.6, 0.9, 0.5, '#7d8a99'); cyl(0.25, 0, 0, 0.6, 0.9, '#6d7b8c', '#ffb454'); },
    reactor() { tube([-0.3, 0.1, 0], [-0.3, 0.1, 1.4], 0.6, '#c9ced6', '#4d5664'); dome(0.55, -0.5, 0, 0.45, '#d8e04a'); },
    prod() { box(-0.9, -0.6, 0, 1.5, 1.2, 0.6, '#8e98a8'); box(-0.9, -0.6, 0.6, 0.45, 1.2, 0.25, '#a8b2c0'); box(-0.35, -0.6, 0.6, 0.45, 1.2, 0.25, '#a8b2c0');
      cyl(0.55, 0.45, 0, 0.2, 1.5, '#b86a4a'); },
    farm() { for (let i = 0; i < 3; i++) box(-0.9, -0.9 + i * 0.62, 0, 1.8, 0.5, 0.18, i % 2 ? '#7ccf4a' : '#5aa83a'); cyl(0.7, 0.7, 0, 0.18, 0.6, '#d9c070'); },
    mfarm() { for (let i = 0; i < 3; i++) { box(-0.8 + i * 0.55, -0.5, 0, 0.42, 1.0, 1.0, '#3a4456'); box(-0.78 + i * 0.55, 0.5, 0.6, 0.38, 0.03, 0.12, '#5fd4ff'); } },
    dome() { cyl(0, 0, 0, 0.95, 0.15, '#8a98a8'); dome(0, 0, 0.15, 0.9, '#8fd4ff', 0.85); },
    port() { cyl(0, 0, 0, 1.0, 0.12, '#6d7684', '#8a94a2'); ring(0, 0, 0.14, 0.6, '#ffd24a', 0.04); cyl(0, 0, 0.12, 0.22, 1.2, '#e6ebf2'); cone(0, 0, 1.32, 0.22, 0.55, '#e05a4a'); },
    eco() { cyl(-0.3, 0.2, 0, 0.7, 0.35, '#5a8a7a', '#4fc8b0'); cyl(0.55, -0.5, 0, 0.3, 1.1, '#9fb3a8'); },
    barracks() { box(-1.0, -0.45, 0, 2.0, 0.9, 0.55, '#7a8456'); box(-1.0, -0.45, 0.55, 2.0, 0.9, 0.1, '#5d6642'); },
    battery() { box(-0.6, -0.6, 0, 1.2, 1.2, 0.45, '#6e747c'); cyl(0, 0, 0.45, 0.45, 0.35, '#8a9099'); tube([0, 0, 0.65], [0.9, -0.5, 1.1], 0.09, '#3a3f46'); },
    science() { box(-0.8, -0.5, 0, 1.1, 1.0, 0.7, '#c4ccd8'); beam([0.5, 0.3, 0], [0.5, 0.3, 1.0], 0.05, '#8a96a6'); cone(0.5, 0.3, 1.25, 0.55, -0.25, '#e8eef6', '#b8c4d4'); },
    elevator() { cyl(0, 0, 0, 0.6, 0.3, '#7a8494'); cyl(0, 0, 0.3, 0.1, 2.4, '#c9d2de'); box(-0.2, -0.2, 1.6, 0.4, 0.4, 0.3, '#ffd24a'); },
    destroyer() { cyl(0, 0, 0, 0.8, 0.5, '#3a3036'); cone(0, 0, 0.5, 0.5, 1.6, '#c83a3a'); },
    observatory() { cyl(0, 0, 0, 0.6, 0.6, '#a8b2c0'); dome(0, 0, 0.6, 0.6, '#f2f4f8'); tube([0, 0, 0.8], [0.35, -0.35, 1.3], 0.08, '#3a4456'); },
    terraform() { cone(0, 0, 0, 0.75, 2.0, '#6ab0a0'); ring(0, 0, 0.6, 0.62, '#bff0e0', 0.05); ring(0, 0, 1.2, 0.4, '#bff0e0', 0.05); },
    robots() { box(-0.9, -0.5, 0, 1.4, 1.0, 0.6, '#8a8fa0'); tube([0.6, 0.35, 0.55], [0.6, 0.65, 0.55], 0.42, '#d9a441', '#5a4a2a'); },
    station() { cyl(0, 0, 0, 0.45, 0.8, '#b8c4d2'); ring(0, 0, 0.4, 0.95, '#8fb4e6', 0.08); },
    mine_g() { cyl(0, 0, 0, 0.6, 0.4, '#7a8494'); cyl(0, 0, 0.4, 0.15, 1.2, '#d9a441'); cone(0, 0, 1.9, 0.4, -0.35, '#d9a441', '#5a4a2a'); },
    portal() { cyl(0, 0, 0, 0.7, 0.2, '#5a5070'); ring(0, 0, 1.1, 0.95, '#c8a8ff', 0.1, true); },
    accel() { box(-1.0, -0.2, 0.1, 2.0, 0.4, 0.4, '#7a8aa0'); for (let i = 0; i < 4; i++) tube([-0.8 + i * 0.5, 0, 0.3], [-0.68 + i * 0.5, 0, 0.3], 0.34, '#6ed2ff'); },
    collector() { cyl(0, 0, 0, 0.3, 0.6, '#7a8494'); cone(0, 0, 1.6, 0.9, -1.0, '#ff9a4a', '#6a3a1a'); },
    store() { box(-0.9, -0.6, 0, 0.85, 1.2, 0.5, '#c8823a'); box(0.0, -0.6, 0, 0.85, 1.2, 0.5, '#3a7ac8'); box(-0.45, -0.6, 0.5, 0.85, 1.2, 0.5, '#5aa04a'); },
    hold() { box(-0.9, -0.7, 0, 1.8, 1.4, 0.8, '#8a94a4'); box(-0.3, -0.7, 0.8, 0.6, 1.4, 0.12, '#ffd24a'); },
    st_reactor() { cyl(0, 0, 0, 0.55, 1.0, '#9aa4b2', '#fff27a'); ring(0, 0, 0.5, 0.75, '#fff27a', 0.05); },
    // корабль на гексе добычи (planet-ui marks: свои и чужие) — корпус, нос, две гондолы двигателей, бур вниз
    ship() { box(-0.8, -0.3, 0.35, 1.2, 0.6, 0.4, '#c4ccd8'); tube([0.4, 0, 0.55], [1.0, 0, 0.55], 0.28, '#e6ebf2', '#8fb4ff', 8);
      cyl(-0.85, -0.45, 0.3, 0.16, 0.5, '#6d7684', '#ffb454'); cyl(-0.85, 0.45, 0.3, 0.16, 0.5, '#6d7684', '#ffb454');
      cone(0, 0, 0.35, 0.18, -0.35, '#d9a441'); },
    st_accum() { for (let i = 0; i < 3; i++) cyl(-0.6 + i * 0.6, 0.3 - i * 0.3, 0, 0.25, 0.9, '#5a6a7a', '#7affa0'); },
  };
  const DEF = () => box(-0.7, -0.7, 0, 1.4, 1.4, 0.8, '#8a94a4');
  function mesh(kind) {
    if (meshes[kind]) return meshes[kind];
    F = []; (M[kind] || DEF)();
    for (const f of F) { const n = parseInt(f.col.slice(1), 16); f.rgb = [n >> 16, (n >> 8) & 255, n & 255]; }
    return (meshes[kind] = F);
  }
  // Свет — в системе ЭКРАНА (сверху-слева, к зрителю): освещение одно на весь шар, как у плит.
  const LIGHT = norm([-0.45, 0.6, 0.65]);
  const shade = (f, n) => { const k = 0.38 + 0.72 * Math.max(0, n.x * LIGHT[0] + n.y * LIGHT[1] + n.z * LIGHT[2]);
    return 'rgba(' + f.rgb.map(v => Math.min(255, Math.round(v * k))).join(',') + ',' + (f.a || 1) + ')'; };
  return { mesh, shade, kinds: Object.keys(M) };
})();
