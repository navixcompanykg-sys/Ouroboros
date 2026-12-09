// ПОВЕРХНОСТЬ ПЛАНЕТЫ КАК ШАР ИЗ ШЕСТИУГОЛЬНИКОВ (полиэдр Голдберга, решение пользователя 2026-12-09).
//
// Это НЕ самодельная геометрия: алгоритм стандартный и давно известен — берём икосаэдр, дробим каждую
// грань на T² треугольников, проецируем вершины на сферу и строим ДВОЙСТВЕННЫЙ многогранник: вокруг
// каждой вершины собираем центры прилегающих треугольников — получается её ячейка. У вершин исходного
// икосаэдра соседей пять, поэтому ровно ДВЕНАДЦАТЬ ячеек всегда пятиугольные, остальные шестиугольные.
// Так устроены hexasphere.js, Goldberg в Babylon.js и все прочие «шары из шестиугольников».
//
// ЧИСЛО ЯЧЕЕК ЗАДАЁТ ГЕОМЕТРИЯ: 10·T² + 2. Отсюда размеры (решение пользователя):
//   T = 1 → 12 ячеек  — луны и астероиды;
//   T = 2 → 42        — малая планета;
//   T = 3 → 92        — средняя;
//   T = 4 → 162       — крупная.
// Ячеек стало больше, чем было на плоской карте (7…61), и сырья в сумме тоже станет больше — но
// ПРОПОРЦИИ не сдвинутся: раскладка вероятностная, бросок делается по каждой ячейке отдельно.
//
// Возвращает ячейки в порядке «с севера на юг»: у каждой есть единичный вектор центра, широта и
// долгота, список вершин (5 или 6) и соседи. Широта — та же роль, что строка r на плоской карте:
// шапки на полюсах, пояс жизни у экватора.
const HexSphere = (() => {
  const key = v => v.map(x => Math.round(x * 1e6)).join(',');
  const norm = v => { const L = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / L, v[1] / L, v[2] / L]; };
  const mid = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const centroid = vs => norm([0, 1, 2].map(i => vs.reduce((s, v) => s + v[i], 0) / vs.length));

  // Икосаэдр: 12 вершин, 20 граней.
  function icosahedron() {
    const t = (1 + Math.sqrt(5)) / 2;
    const v = [
      [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
      [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
      [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
    ].map(norm);
    const f = [
      [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
      [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
      [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
      [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ];
    return { v, f };
  }

  // Дробление грани на T² треугольников с проекцией на сферу.
  // Решётка барицентрическая: P(i, j) = A + (B−A)·i/T + (C−A)·j/T при i + j ≤ T, затем на сферу.
  // Точки на общих рёбрах у соседних граней считаются одинаково, поэтому склеиваются по ключу.
  function subdivide(ico, T) {
    const tris = [];
    for (const [ia, ib, ic] of ico.f) {
      const A = ico.v[ia], B = ico.v[ib], C = ico.v[ic];
      const P = [];
      for (let i = 0; i <= T; i++) {
        P[i] = [];
        for (let j = 0; j <= T - i; j++) {
          P[i][j] = norm([0, 1, 2].map(k => A[k] + (B[k] - A[k]) * (i / T) + (C[k] - A[k]) * (j / T)));
        }
      }
      for (let i = 0; i < T; i++) {
        for (let j = 0; j < T - i; j++) {
          tris.push([P[i][j], P[i + 1][j], P[i][j + 1]]);                 // «вверх»
          if (i + j + 2 <= T) tris.push([P[i + 1][j], P[i + 1][j + 1], P[i][j + 1]]);   // «вниз»
        }
      }
    }
    return tris;
  }
  // Двойственный многогранник: вокруг каждой вершины — центры прилегающих треугольников.
  function dual(tris) {
    const at = new Map();                     // вершина → центры её треугольников
    for (const t of tris) {
      const c = centroid(t);
      for (const v of t) {
        const k = key(v);
        if (!at.has(k)) at.set(k, { p: v, ring: [] });
        at.get(k).ring.push(c);
      }
    }
    const cells = [];
    for (const { p, ring } of at.values()) {
      if (ring.length < 5) continue;          // мусор от округления
      // Упорядочиваем вершины ячейки по углу в касательной плоскости — иначе получается «звезда».
      const up = Math.abs(p[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const e1 = norm(cross(up, p)), e2 = cross(p, e1);
      const sorted = ring.slice().sort((a, b) =>
        Math.atan2(dot(a, e2), dot(a, e1)) - Math.atan2(dot(b, e2), dot(b, e1)));
      cells.push({ p, poly: sorted });
    }
    return cells;
  }
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  // ---------- сборка ----------
  // Возвращает { T, cells }: ячейка — { i, p, poly, lat, lon, sides, band, pos }.
  //   lat — широта (+π/2 северный полюс), band — номер широтного пояса, pos — место в поясе.
  // Пояса нужны, чтобы на место прежних q и r встало что-то с тем же смыслом: r — широта.
  const cache = {};
  function build(T) {
    if (cache[T]) return cache[T];
    const cells = dual(subdivide(icosahedron(), T));
    for (const c of cells) {
      c.lat = Math.asin(Math.max(-1, Math.min(1, c.p[1])));
      c.lon = (Math.atan2(c.p[2], c.p[0]) + 2 * Math.PI) % (2 * Math.PI);
      c.sides = c.poly.length;
    }
    // Пояса: режем по широте так, чтобы соседние по широте ячейки попали в один пояс.
    cells.sort((a, b) => b.lat - a.lat);
    let band = 0, prev = null;
    for (const c of cells) {
      if (prev !== null && prev - c.lat > 0.06) band++;   // заметный скачок широты — новый пояс
      c.band = band; prev = c.lat;
    }
    const byBand = new Map();
    for (const c of cells) {
      if (!byBand.has(c.band)) byBand.set(c.band, []);
      byBand.get(c.band).push(c);
    }
    for (const list of byBand.values()) {
      list.sort((a, b) => a.lon - b.lon);
      list.forEach((c, i) => { c.pos = i; });
    }
    const bands = byBand.size;
    cells.forEach((c, i) => { c.i = i; });
    // СОСЕДИ: у смежных ячеек общее ребро — две общие вершины (вершина ячейки — центр треугольника
    // дробления, её делят ровно три ячейки). nb — номера соседей в cells: 5 у пятиугольника, 6 у прочих.
    const byVert = new Map();
    for (const c of cells) for (const v of c.poly) {
      const k = key(v);
      if (!byVert.has(k)) byVert.set(k, []);
      byVert.get(k).push(c.i);
    }
    for (const c of cells) {
      const shared = new Map();
      for (const v of c.poly) for (const j of byVert.get(key(v))) if (j !== c.i) shared.set(j, (shared.get(j) || 0) + 1);
      c.nb = [...shared].filter(([, n]) => n >= 2).map(([j]) => j).sort((a, b) => a - b);
    }
    return (cache[T] = { T, cells, bands, byBand });
  }

  // Подходящее дробление под нужное число ячеек (10T² + 2).
  const SIZES = { 12: 1, 42: 2, 92: 3, 162: 4 };
  const forCount = n => SIZES[n] || 2;
  const count = T => 10 * T * T + 2;

  return { build, forCount, count, SIZES };
})();
