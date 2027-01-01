// 3D-ВИД ЗВЁЗДНОЙ СИСТЕМЫ (решения пользователя 2026-12-22): камера сзади корабля, мир — слоями по высоте.
//
// ТОЛЬКО РИСУНОК. Полёт, орбиты, дальности и попадания считаются по-прежнему на плоскости (x, y) в js/system.js; высота
// здесь — украшение, ни один расчёт на неё не опирается. Своих положений сцена не знает: ей их каждый кадр передаёт экран.
//
// Оси: мировая точка (x, y) на высоте h — это (x, h, y) в сцене. Курс a → поворот вокруг вертикали на −a.
// Слои снизу вверх: звёздный фон (без глубины, за всем) → планеты, луны, астероиды, кометы, звезда (h = 0) → корабли
// (LAYER.big…LAYER.small: чем меньше корабль, тем выше) и метеорные потоки по всей толще высот кораблей.
//
// Подписи, рамки, прицелы и эффекты остаются на 2D-холсте поверх сцены; место на экране им даёт project().
const Scene3D = (() => {
  const FOV = 50 * Math.PI / 180, FOV_W = 64 * Math.PI / 180;   // угол обзора по высоте и предел по ширине: шире — шары у краёв вытягиваются
  // Высоты (мировые ед., ДОПУЩЕНИЕ): самая крупная планета рисуется радиусом 12, поэтому нижний корабль — на 14, над ней.
  const LAYER = { body: 0, big: 14, small: 22, maxDecks: 22 };
  const CELL = 1.0;            // сторона палубы корабля, мировые ед. (ДОПУЩЕНИЕ)
  const SHIP_MIN_PX = 24;      // короче этого корабль на экране не бывает, если minPx не задан; minPx: 0 — настоящий размер (карта системы: мелкий — символ или точка, system.js shipLod)
  const TAU = Math.PI * 2;
  const NEAR = { cap: 1400, step: 20, cells: 18 };   // камни у корабля: шаг решётки, мировые ед.; клеток в каждую сторону (ДОПУЩЕНИЯ)

  // Высота корабля по числу палуб: 1 палуба — выше всех, 22 — ниже всех.
  // КАМЕНЬ НА ЛИНИИ ЛУЧА (слова пользователя 2026-12-26: «астероиды могут мешать попаданию лучами… от лучей они не рушатся»; «камни останутся
  // только для лучей» — кинетике и ракетам камни не мешают: снаряд задевает камень на 200 ед. в ≈ 1 % случаев, а считать это пришлось бы каждый
  // кадр для сотен снарядов; луч же проверяется раз в импульс). Первый камень полей на отрезке a→b (с высотой), к которому линия ближе размера
  // камня. Возврат {rk, k} — камень и доля пути до него; null — чисто.
  function rockOnSeg(planets, t, ax, ay, ah, bx, by, bh) {
    const L = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.min(200, Math.ceil(L / (NEAR.step * 0.5)))); let best = null;
    for (const p of planets || []) {
      if (p.type !== 'asteroid' || !p.sectors) continue;
      const hw = (p.beltHalfWidth || 1) + NEAR.step * 2, ra = Math.hypot(ax, ay), rb = Math.hypot(bx, by);
      if (Math.min(ra, rb) > p.a + hw + L || Math.max(ra, rb) < p.a - hw - L) continue;
      for (let i = 0; i <= n; i++) {
        const tx = ax + (bx - ax) * i / n, ty = ay + (by - ay) * i / n;
        if (Math.abs(Math.hypot(tx, ty) - p.a) > hw) continue;
        rocksAround(p, tx, ty, t, 1, rk => {
          const vx = bx - ax, vy = by - ay, vh = bh - ah, LL = vx * vx + vy * vy + vh * vh;
          const k = LL > 0 ? Math.max(0, Math.min(1, ((rk.x - ax) * vx + (rk.y - ay) * vy + (rk.h - ah) * vh) / LL)) : 0;
          if (Math.hypot(ax + vx * k - rk.x, ay + vy * k - rk.y, ah + vh * k - rk.h) <= rk.size * 0.7 && (!best || k < best.k)) best = { rk: Object.assign({ p }, rk), k };
        });
      }
    }
    return best;
  }
  // Длина корпуса, мировые ед. — одна мерка на рисунок (hull) и расчёты без экрана (ядро боя): клетки вдоль + нос и срез кормы.
  const hullLen = design => (shipSpan(design).w + SHIP_ART.nose + SHIP_ART.tail) * CELL;
  function shipHeight(design) {
    const n = design && design.decks && design.decks.length ? design.decks.length : 1;
    return LAYER.small - (LAYER.small - LAYER.big) * Math.min(1, (n - 1) / (LAYER.maxDecks - 1));
  }

  // ---------- ПИКСЕЛЬНЫЕ ТЕКСТУРЫ ----------
  // Шум без rng мира: хэш целой решётки, между узлами — плавно.
  const h3 = (x, y, z, s) => {
    let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177) ^ s;
    n = Math.imul(n ^ (n >>> 13), 1103515245); return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  function noise(x, y, z, s) {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), f = v => v * v * (3 - 2 * v);
    const u = f(x - X), v = f(y - Y), w = f(z - Z), L = (a, b, t) => a + (b - a) * t;
    const e = (i, j, k) => h3(X + i, Y + j, Z + k, s);
    return L(L(L(e(0, 0, 0), e(1, 0, 0), u), L(e(0, 1, 0), e(1, 1, 0), u), v), L(L(e(0, 0, 1), e(1, 0, 1), u), L(e(0, 1, 1), e(1, 1, 1), u), v), w);
  }
  const rgb = hex => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };

  // КАМНИ ПОЛЯ ВОКРУГ ТОЧКИ — ОДИН ГЕНЕРАТОР НА РИСУНОК И СТОЛКНОВЕНИЯ (слово пользователя 2026-12-25: «астероидные поля в одной нижней
  // плоскости — сделай их на всех высотах, распредели астероиды, и сделай столкновения»; «число астероидов можешь оставить»): решётка в
  // осях поля (радиус × угол), вращается вместе с полем; место, высота, размер и форма камня — из хэша клетки, rng мира не трогается.
  // Высота — по всем слоям, от слоя тел до верхнего слоя кораблей (ROCK_H). cb(rock) → false — хватит.
  const ROCK_H = [-2, LAYER.small + 4];
  function rocksAround(p, tx, ty, t, cells, cb) {
    const hw = p.beltHalfWidth || 1, reach = NEAR.step * cells, r0 = Math.hypot(tx, ty);
    if (Math.abs(r0 - p.a) > hw + reach) return;
    const spin = p.omega * 0.9 * t, nA = Math.round(TAU * p.a / NEAR.step), I = Math.floor(r0 / NEAR.step), J = Math.floor((Math.atan2(ty, tx) - spin) / TAU * nA), id = p.index * 7919;
    for (let i = I - cells; i <= I + cells; i++) for (let j = J - cells; j <= J + cells; j++) {
      const jj = ((j % nA) + nA) % nA, q = k => h3(i, jj, k, id), r = (i + q(1)) * NEAR.step;
      if (Math.abs(r - p.a) > hw) continue;
      const a0 = (jj + q(2)) / nA * TAU, a = a0 + spin, x = Math.cos(a) * r, y = Math.sin(a) * r, d = Math.hypot(x - tx, y - ty) / reach;
      if (d >= 1) continue;
      if (cb({ key: p.index + ':' + i + ':' + jj, x, y, h: ROCK_H[0] + q(4) * (ROCK_H[1] - ROCK_H[0]), size: 0.3 + 2.4 * q(3) ** 4, q, d, r, a0 }) === false) return;
    }
  }

  // Развёртка шара w × h: paint(направление, номер пикселя) → [r, g, b]. Направления — как у THREE.SphereGeometry.
  function pixelTexture(w, h, paint) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'), im = g.createImageData(w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const u = (i + 0.5) / w * TAU, v = (j + 0.5) / h * Math.PI, sv = Math.sin(v);
      const col = paint([-Math.cos(u) * sv, Math.cos(v), Math.sin(u) * sv], j * w + i), o = (j * w + i) * 4;
      im.data[o] = col[0]; im.data[o + 1] = col[1]; im.data[o + 2] = col[2]; im.data[o + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  // Поверхность тела: цвет пикселя — местность ближайшего НАСТОЯЩЕГО гекса (generateSurface, те же ячейки, что у глобуса на
  // экране планеты), край гекса размыт шумом; оттенок — ступенями, чтобы читались пиксели.
  function bodyTexture(b, gstar) {
    const small = b.moonOf != null || b.type === 'asteroid', w = small ? 64 : 128, h = w / 2;
    const surf = generateSurface(b, gstar), cells = HexSphere.build(surf.radius).cells;
    const seed = hashSeed((gstar.seed ^ Math.imul(b.index + 1, 0x2545f491)) >>> 0) | 0;
    const near = d => { let bi = 0, bd = -2; for (let i = 0; i < cells.length; i++) { const p = cells[i].p, q = p[0] * d[0] + p[1] * d[1] + p[2] * d[2]; if (q > bd) { bd = q; bi = i; } } return surf.hexes[bi]; };
    const step = v => Math.round(v * 5) / 5;
    const shade = (c, k) => c.map(v => Math.max(0, Math.min(255, v * k)));
    const cols = {}; for (const k in SURFACE_TYPES) cols[k] = rgb(SURFACE_TYPES[k].color);
    if (b.type === 'gas') {
      const bands = [cols.clouds, cols.belt, PLANET_TYPES.gas.colors[0], PLANET_TYPES.gas.colors[1]].map(c => typeof c === 'string' ? rgb(c) : c);
      return pixelTexture(w, h, (d, i) => {
        const H = near(d);
        if (H && H.type === 'storm') return shade(cols.storm, 0.85 + 0.3 * step(noise(d[0] * 7, d[1] * 16, d[2] * 7, seed)));
        const y = d[1] * 5.5 + (noise(d[0] * 3, d[1] * 9, d[2] * 3, seed) - 0.5) * 0.9;
        return shade(bands[Math.floor(h3(Math.floor(y * 1.6), 3, 5, seed) * bands.length) % bands.length], 0.86 + 0.24 * step(h3(i, 1, 2, seed)));
      });
    }
    const wob = 0.55 / surf.radius, sea = { water: 1, hsea: 1, msea: 1 }, live = b.life && b.life !== 'none';
    return pixelTexture(w, h, (d, i) => {
      const q = d.map((v, k) => v + (noise(d[0] * 5 + k * 11, d[1] * 5, d[2] * 5, seed) - 0.5) * wob);
      const H = near(q), t = H ? H.type : 'wasteland';
      if (live && noise(d[0] * 3, d[1] * 7, d[2] * 3, seed ^ 77) > 0.72) return shade([235, 242, 250], 0.9 + 0.1 * h3(i, 4, 4, seed));
      const k = sea[t] ? 0.88 + 0.14 * step(noise(d[0] * 9, d[1] * 9, d[2] * 9, seed)) + 0.05 * h3(i, 7, 7, seed)
        : 0.68 + 0.4 * step(noise(d[0] * 8, d[1] * 8, d[2] * 8, seed)) + 0.16 * h3(i, 7, 7, seed);
      return shade(cols[t] || cols.wasteland, k);
    });
  }
  function starTexture(star) {
    const c = rgb(star.color);
    return pixelTexture(128, 64, d => {
      const n = 0.6 * noise(d[0] * 5, d[1] * 5, d[2] * 5, 11) + 0.4 * noise(d[0] * 13, d[1] * 13, d[2] * 13, 12), k = Math.round(n * 7) / 7;
      return c.map(v => Math.min(255, v * (0.72 + 0.4 * k) + 110 * Math.max(0, k - 0.45)));
    });
  }
  function glowTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,0.4)'); r.addColorStop(0.55, 'rgba(255,255,255,0.1)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  // ---------- КОРПУС КОРАБЛЯ ----------
  // Те же палубы и очертания, что у плоского силуэта (viewport.js shipCells/SHIP_ART), выдавленные вверх; над ними — надстройка.
  const hulls = new Map();
  function hull(design) {
    const key = design && design.decks ? JSON.stringify(design.decks.map(d => [d[0], d[1]])) : '-';
    if (hulls.has(key)) return hulls.get(key);
    const cells = shipCells(design), span = shipSpan(design), half = 0.5 - SHIP_ART.gap;
    const outline = (p, k) => {
      const a = half * k, f = p.x + a + (p.nose ? SHIP_ART.nose * k : 0), b = p.x - a - (p.tail ? SHIP_ART.tail * k : 0);
      const pts = p.nose ? [[b, p.y - a], [p.x + a, p.y - a], [f, p.y], [p.x + a, p.y + a], [b, p.y + a]]
        : p.tail ? [[b, p.y - a * 0.6], [p.x + a, p.y - a], [p.x + a, p.y + a], [b, p.y + a * 0.6]]
        : [[p.x - a, p.y - a], [p.x + a, p.y - a], [p.x + a, p.y + a], [p.x - a, p.y + a]];
      const s = new THREE.Shape(); pts.forEach((q, i) => i ? s.lineTo(q[0], q[1]) : s.moveTo(q[0], q[1])); s.closePath(); return s;
    };
    const slab = (k, y0, y1) => { const g = new THREE.ExtrudeGeometry(cells.map(p => outline(p, k)), { depth: y1 - y0, bevelEnabled: false }); g.rotateX(Math.PI / 2); g.translate(0, y1, 0); g.scale(CELL, CELL, CELL); return g; };
    const parts = [slab(1, -0.22, 0.22), slab(0.55, 0.22, 0.42)];
    const H = { parts, edges: parts.map(g => new THREE.EdgesGeometry(g, 25)), len: hullLen(design), tail: -(span.w / 2 + SHIP_ART.tail) * CELL, nose: (span.w / 2 + SHIP_ART.nose) * CELL };
    hulls.set(key, H);
    return H;
  }
  const shipMats = new Map();
  function shipMat(style) {
    const k = style.fill + style.stroke;
    if (!shipMats.has(k)) shipMats.set(k, {
      body: new THREE.MeshLambertMaterial({ color: style.fill, emissive: style.fill, emissiveIntensity: 0.28, flatShading: true }),
      edge: new THREE.LineBasicMaterial({ color: style.stroke }) });
    return shipMats.get(k);
  }
  // outer — вдоль скорости (вытягивание), inner — по носу.
  function makeShip(design, style) {
    const H = hull(design), M = shipMat(style), outer = new THREE.Group(), inner = new THREE.Group();
    H.parts.forEach((g, i) => { inner.add(new THREE.Mesh(g, M.body)); inner.add(new THREE.LineSegments(H.edges[i], M.edge)); });
    const fg = new THREE.ConeGeometry(0.22, 1, 8); fg.rotateZ(Math.PI / 2); fg.translate(-0.5, 0, 0);   // остриём назад
    const flame = new THREE.Mesh(fg, new THREE.MeshBasicMaterial({ color: '#ffae50', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
    flame.position.x = H.tail; flame.visible = false; inner.add(flame);
    // струя торможения без разворота — у носа, остриём вперёд (2026-12-29)
    const fr = new THREE.ConeGeometry(0.22, 1, 8); fr.rotateZ(-Math.PI / 2); fr.translate(0.5, 0, 0);
    const flameRev = new THREE.Mesh(fr, flame.material); flameRev.position.x = H.nose; flameRev.visible = false; inner.add(flameRev);
    outer.add(inner);
    return { outer, inner, flame, flameRev, len: H.len };
  }

  // ---------- СТАНЦИЯ ----------
  // Те же части, что на плоской карте (system.js drawStations): кольцо палуб, четыре спицы, ядро, два крыла панелей, огни, маячок. Радиус модели — 1.
  let ST = null;
  function stationParts() {
    if (ST) return ST;
    const slab = (shape, h) => { const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false }); g.translate(0, 0, -h / 2); g.rotateX(Math.PI / 2); return g; };
    const poly = pts => { const s = new THREE.Shape(); pts.forEach((p, i) => i ? s.lineTo(p[0], p[1]) : s.moveTo(p[0], p[1])); s.closePath(); return s; };
    const circ = (r, n) => Array.from({ length: n }, (_, i) => [Math.cos(i / n * TAU) * r, Math.sin(i / n * TAU) * r]);
    const rect = (x0, y0, x1, y1) => poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
    const ring = poly(circ(0.97, 24)); ring.holes.push(poly(circ(0.74, 24)));
    const spokes = [0, 1].map(i => { const g = slab(rect(-0.76, -0.05, 0.76, 0.05), 0.09); g.rotateY(Math.PI / 4 + i * Math.PI / 2); return g; });
    const wings = [-1, 1].map(s => slab(s > 0 ? rect(1.08, -0.2, 2.05, 0.2) : rect(-2.05, -0.2, -1.08, 0.2), 0.04));
    const arms = [-1, 1].map(s => slab(s > 0 ? rect(0.95, -0.04, 1.1, 0.04) : rect(-1.1, -0.04, -0.95, 0.04), 0.06));
    const lam = (c, e) => new THREE.MeshLambertMaterial({ color: c, emissive: e, flatShading: true });
    const M = { hull: lam('#b8c7d8', '#1c2430'), dark: lam('#8796a8', '#141a24'), panel: lam('#2f5d99', '#0e2140'), edge: new THREE.LineBasicMaterial({ color: '#8fb4e6', transparent: true, opacity: 0.6 }), lamp: new THREE.MeshBasicMaterial({ color: '#ffe196' }) };
    const lamp = new THREE.IcosahedronGeometry(0.05, 0), hub = [slab(poly(circ(0.36, 12)), 0.62), slab(poly(circ(0.2, 12)), 0.96)];
    const solid = [[slab(ring, 0.26), M.hull], ...hub.map(g => [g, M.hull]), ...spokes.concat(arms).map(g => [g, M.dark]), ...wings.map(g => [g, M.panel])];
    const lines = [solid[0][0], hub[0], ...wings].map(g => new THREE.EdgesGeometry(g, 25));
    return ST = { solid, lines, M, lamp };
  }
  function makeStation(glow) {
    const P = stationParts(), outer = new THREE.Group(), spin = new THREE.Group();
    for (const [g, m] of P.solid) spin.add(new THREE.Mesh(g, m));
    for (const g of P.lines) spin.add(new THREE.LineSegments(g, P.M.edge));
    for (let k = 0; k < 8; k++) { const l = new THREE.Mesh(P.lamp, P.M.lamp), a = k * Math.PI / 4; l.position.set(Math.cos(a) * 0.86, 0.15, Math.sin(a) * 0.86); spin.add(l); }
    const beacon = new THREE.Mesh(P.lamp, new THREE.MeshBasicMaterial()); beacon.position.y = 0.58; beacon.scale.setScalar(1.8);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })); halo.scale.set(5, 5, 1);
    outer.add(spin, beacon, halo);
    return { outer, spin, beacon, halo };
  }

  // ---------- СЦЕНА ----------
  function create(cvs) {
    let R;
    try { R = new THREE.WebGLRenderer({ canvas: cvs, antialias: true, powerPreference: 'high-performance' }); } catch (_) { return null; }   // нет WebGL — остаётся плоская карта
    R.setClearColor('#04060c');
    const scene = new THREE.Scene(), cam3 = new THREE.PerspectiveCamera(FOV * 180 / Math.PI, 1, 1, 1e5);
    const glow = glowTexture();
    let W = 1, H = 1, F = 1, dpr = 1, world = null, sys = null;
    // Камера: точка обзора t, от неё назад по курсу yaw и вверх на pitch, на расстояние dist.
    const V = { p: [0, 0, 0], f: [1, 0, 0], r: [0, 0, 1], u: [0, 1, 0], dist: 1 };

    function resize(w, h, d) {
      W = w; H = h; dpr = d; F = Math.max(H / 2 / Math.tan(FOV / 2), W / 2 / Math.tan(FOV_W / 2));
      R.setPixelRatio(d); R.setSize(w, h, false); cam3.aspect = w / h; cam3.fov = 2 * Math.atan(H / 2 / F) * 180 / Math.PI;
    }
    // zoom — пикселей на мировую единицу в точке обзора: та же величина, что масштаб плоской карты.
    function setView(tx, ty, th, yaw, pitch, zoom) {
      const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw), d = F / zoom;
      V.f = [cy * cp, -sp, sy * cp]; V.r = [-sy, 0, cy]; V.u = [cy * sp, cp, sy * sp]; V.dist = d;
      V.p = [tx - V.f[0] * d, th - V.f[1] * d, ty - V.f[2] * d];
      cam3.position.set(...V.p); cam3.up.set(0, 1, 0); cam3.lookAt(tx, th, ty);
      cam3.near = Math.max(0.2, d * 0.03); cam3.far = d + Math.hypot(tx, ty) + (sys ? sys.radius : 5000) * 2.5;
      cam3.updateProjectionMatrix(); cam3.updateMatrixWorld();
      V.t = [tx, ty];
    }
    const dot = (a, x, y, z) => a[0] * x + a[1] * y + a[2] * z;
    // Точка мира → экран. За спиной камеры — behind и место далеко за краем (в ту же сторону): рисовать там нечего.
    function project(x, y, h) {
      const X = x - V.p[0], Y = (h || 0) - V.p[1], Z = y - V.p[2], z = dot(V.f, X, Y, Z), a = dot(V.r, X, Y, Z), b = dot(V.u, X, Y, Z);
      if (z > cam3.near) return { x: W / 2 + F * a / z, y: H / 2 - F * b / z };
      const l = Math.hypot(a, b) || 1;
      return { x: W / 2 + a / l * 1e5, y: H / 2 - (b / l || 1) * 1e5, behind: true };
    }
    const scaleAt = (x, y, h) => F / Math.max(cam3.near, dot(V.f, x - V.p[0], (h || 0) - V.p[1], y - V.p[2]));
    // Экран → точка на высоте h. Выше горизонта — далёкая точка в ту же сторону (экран прижмёт её к границе системы).
    function ground(sx, sy, h) {
      const a = (sx - W / 2) / F, b = (H / 2 - sy) / F, D = [0, 1, 2].map(i => V.f[i] + V.r[i] * a + V.u[i] * b);
      const k = D[1] < -1e-4 ? ((h || 0) - V.p[1]) / D[1] : -1, far = 1e6;
      if (k > 0 && k * Math.hypot(D[0], D[2]) < far) return { x: V.p[0] + D[0] * k, y: V.p[2] + D[2] * k };
      const l = Math.hypot(D[0], D[2]) || 1; return { x: V.p[0] + D[0] / l * far, y: V.p[2] + D[2] / l * far };
    }

    // Постоянное: фон, сетка, частицы.
    const sky = (() => {
      const n = 2200, rng = mulberry32(20261222), pos = new Float32Array(n * 3), col = new Float32Array(n * 4), size = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const a = rng() * TAU, band = i % 3 === 0, y = band ? (rng() + rng() - 1) * 0.16 : rng() * 2 - 1, s = Math.sqrt(1 - y * y);
        // полоса Млечного Пути — наклонённый пояс
        const v = [Math.cos(a) * s, y, Math.sin(a) * s], ct = Math.cos(0.5), st = Math.sin(0.5);
        if (band) { const y1 = v[1] * ct - v[2] * st, z1 = v[1] * st + v[2] * ct; v[1] = y1; v[2] = z1; }
        pos.set(v, i * 3); const w = 0.75 + rng() * 0.25;
        col.set([w, w, 1, (band ? 0.15 : 0.25) + rng() * 0.6], i * 4); size[i] = 0.8 + rng() * rng() * 2;
      }
      const P = points(n, false); P.set(pos, col, size, n); P.mesh.renderOrder = -10; return P;
    })();
    // Точки с размером в пикселях и своей прозрачностью.
    function points(cap, depth) {
      const g = new THREE.BufferGeometry(), mk = n => { const a = new THREE.BufferAttribute(new Float32Array(cap * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
      const pos = mk(3), col = mk(4), size = mk(1);
      g.setAttribute('position', pos); g.setAttribute('tint', col); g.setAttribute('size', size); g.setDrawRange(0, 0);
      const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: depth, blending: THREE.AdditiveBlending, uniforms: { dpr: { value: 1 } },
        vertexShader: 'attribute vec4 tint; attribute float size; uniform float dpr; varying vec4 c; void main(){ c = tint; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = size * dpr; }',
        fragmentShader: 'varying vec4 c; void main(){ if (length(gl_PointCoord - 0.5) > 0.5) discard; gl_FragColor = c; }' });
      const mesh = new THREE.Points(g, m); mesh.frustumCulled = false;
      let n = 0;
      return { mesh, mat: m, begin() { n = 0; },
        add(x, h, y, r, gr, b, a, s) { if (n >= cap) return; pos.array[n * 3] = x; pos.array[n * 3 + 1] = h; pos.array[n * 3 + 2] = y;
          col.array[n * 4] = r; col.array[n * 4 + 1] = gr; col.array[n * 4 + 2] = b; col.array[n * 4 + 3] = a; size.array[n++] = s; },
        end() { g.setDrawRange(0, n); if (!n) return; for (const [A, k] of [[pos, 3], [col, 4], [size, 1]]) { A.clearUpdateRanges(); A.addUpdateRange(0, n * k); A.needsUpdate = true; } },
        set(p, c, s, k) { pos.array.set(p); col.array.set(c); size.array.set(s); pos.needsUpdate = col.needsUpdate = size.needsUpdate = true; g.setDrawRange(0, k); } };
    }
    const dust = points(70000, true);
    // купол туманности: изнутри сферы, под звёздами фона (renderOrder −11), картинку кладёт load по звезде
    const nebDome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), new THREE.MeshBasicMaterial({ side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false }));
    nebDome.renderOrder = -11; nebDome.frustumCulled = false; nebDome.visible = false;
    // Сетка — на слое планет: клетка 1–2–5 × 10ⁿ а. е., к краям гаснет.
    const gridMat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { cell: { value: 100 }, rad: { value: 1000 } },
      vertexShader: 'varying vec2 p; uniform float rad; void main(){ p = position.xz * rad; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `precision highp float; varying vec2 p; uniform float cell, rad;
        float net(vec2 q){ vec2 w = max(fwidth(q), vec2(1e-6)); vec2 d = abs(fract(q - 0.5) - 0.5) / w; vec2 l = (1.0 - min(d, 1.0)) * (1.0 - smoothstep(0.25, 0.6, w)); return max(l.x, l.y); }
        void main(){ float f = 1.0 - smoothstep(0.35, 1.0, length(p) / rad); float a = net(p / cell) * 0.16;
          gl_FragColor = vec4(0.47, 0.63, 0.9, a * f); }` });
    const gridGeo = new THREE.PlaneGeometry(2, 2); gridGeo.rotateX(Math.PI / 2);
    const grid = new THREE.Mesh(gridGeo, gridMat); grid.frustumCulled = false; grid.renderOrder = -5;
    function placeGrid(on) {
      grid.visible = on; if (!on) return 0;
      const want = V.dist / 9, e = Math.pow(10, Math.floor(Math.log10(want / 100))), m = want / 100 / e, cell = (m < 2 ? 1 : m < 5 ? 2 : 5) * e * 100;
      const [tx, ty] = V.t, cx = Math.round(tx / cell) * cell, cy = Math.round(ty / cell) * cell, rad = Math.max(cell * 40, V.dist * 5);
      grid.position.set(cx, LAYER.body, cy); grid.scale.set(rad, 1, rad); gridMat.uniforms.cell.value = cell; gridMat.uniforms.rad.value = rad;
      return cell;
    }
    const circleGeo = (() => { const n = 720, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = Math.cos(i / n * TAU); a[i * 3 + 2] = Math.sin(i / n * TAU); } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(a, 3)); return g; })();
    const circle = (r, color, opacity) => { const l = new THREE.LineLoop(circleGeo, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false })); l.scale.set(r, 1, r); l.frustumCulled = false; return l; };
    const sphere = new THREE.SphereGeometry(1, 40, 24), sphereS = new THREE.SphereGeometry(1, 20, 12);
    const rock = (() => { const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.72 + 0.4 * h3(Math.round(p.getX(i) * 50), Math.round(p.getY(i) * 50), Math.round(p.getZ(i) * 50), 9); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); } g.computeVertexNormals(); return g; })();

    // Мир одной звезды. belt — камни полей из system.js (их броски уже сделаны там).
    function load(s, belt, nebula) {
      if (world) scene.remove(world.root);
      sys = s;
      const root = new THREE.Group(), bodies = new Map(), queue = [];
      const light = new THREE.PointLight('#ffffff', 2.6, 0, 0); light.position.set(0, 6, 0);
      root.add(light, new THREE.AmbientLight('#8fa4d0', 0.55));
      const st = s.star, kind = st.type.key, r0 = st.radius;
      const spr = (color, k, op) => { const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false })); m.scale.set(k, k, 1); return m; };
      const starG = new THREE.Group();
      if (kind === 'blackhole') {
        starG.add(new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({ color: '#000000' })));
        for (const [a, b, op] of [[1.15, 1.7, 0.85], [1.7, 2.5, 0.45], [2.5, 3.4, 0.18]]) { const g = new THREE.RingGeometry(a, b, 96); g.rotateX(Math.PI / 2 - 0.25); starG.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: st.color, transparent: true, opacity: op, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }))); }
      } else if (st.poi) {
        // ЦЕНТР ТОЧКИ ИНТЕРЕСА (как drawPoiCenter в system.js; размеры — в радиусах центра): мёртвая планета и поле — пусто (первый ребёнок — пустышка:
        // его крутит кадр); станция — кольцо со ступицей и огнём маяка; врата — стоячее кольцо с тёмной гладью; распад — два ядра в зареве; карлик — белая точка в облаке
        const flat = (a, b, color, op, up) => { const out = new THREE.Group(); for (const f of [0, Math.PI]) { const g = new THREE.RingGeometry(a, b, 96); if (!up) g.rotateX(-Math.PI / 2 + f); else g.rotateY(f);
          out.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: op < 1, opacity: op, depthWrite: op >= 1 }))); } return out; };
        const ball = (k, color, x) => { const m = new THREE.Mesh(sphereS, new THREE.MeshBasicMaterial({ color })); m.scale.setScalar(k); m.position.x = x || 0; return m; };
        const k = st.poi;
        if (k === 'ruin') { const b = spr('#9fffd0', 0.9, 0.9); b.position.set(0.9, 0.2, -0.9); starG.add(b); }   // станция — тело (stMesh), здесь огонь маяка
        else if (k === 'gate') { starG.add(flat(0.8, 1, '#5fe0ff', 1, true)); starG.add(flat(0, 0.8, '#081428', 0.85, true)); starG.add(spr('#5fe0ff', 4, 0.5)); }
        else if (k === 'wreck') { starG.add(ball(0.75, '#fff6e6', -0.55)); starG.add(ball(0.6, '#eaf2ff', 0.6)); starG.add(spr('#ffa050', 14, 0.8)); }
        else if (k === 'dwarf') { starG.add(ball(0.6, '#ffffff')); starG.add(spr('#a8c4ff', 18, 0.7)); }
        else starG.add(new THREE.Group());
      } else {
        starG.add(new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({ map: starTexture(st) })));
        starG.add(spr(st.color, kind === 'neutron' ? 14 : kind === 'protostar' ? 12 : 8, 0.85));
      }
      const beams = new THREE.Group();
      if (kind === 'neutron') for (const sg of [1, -1]) { const g = new THREE.ConeGeometry(1.2, 16, 20, 1, true); g.translate(0, -8, 0); g.rotateZ(sg * Math.PI / 2); beams.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: st.color, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }))); }
      if (kind === 'protostar') { const g = new THREE.RingGeometry(2, 4, 96); g.rotateX(Math.PI / 2 - 0.15); starG.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#be7846', transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }))); }
      starG.add(beams); root.add(starG);
      for (const b of nebula) { const m = spr(b.color, b.r * 2, b.a * 1.6); m.position.set(b.x, -s.radius * 0.35, b.y); m.renderOrder = -8; root.add(m); }
      // КУПОЛ ТУМАННОСТИ ГАЛАКТИКИ (viewport.js paintNebulaSky 'sphere'): звезда в облаке — его клубы на небе, гуще у горизонта; едет с камерой, как звёзды фона
      if (nebDome.material.map) { nebDome.material.map.dispose(); nebDome.material.map = null; }
      const neb = typeof paintNebulaSky === 'function' ? paintNebulaSky(s.gstar, 'sphere') : null;
      if (neb) { const t = new THREE.CanvasTexture(neb); t.colorSpace = THREE.SRGBColorSpace; nebDome.material.map = t; }
      nebDome.visible = !!neb; nebDome.material.needsUpdate = true;
      root.add(circle(s.radius, '#8caadc', 0.3));

      const orbits = new Map();
      const add = b => {
        const ast = b.type === 'asteroid', cols = (b.moonOf != null && MOON_COLORS[b.kind]) || PLANET_TYPES[b.type].colors;
        const mat = new THREE.MeshLambertMaterial({ color: /^#[0-9a-f]{6}$/i.test(cols[1]) ? cols[1] : '#888888', flatShading: ast });
        const tilt = new THREE.Group(), m = new THREE.Mesh(ast ? rock : b.moonOf != null ? sphereS : sphere, mat); tilt.add(m);
        const k = h3(b.index, 17, 3, s.seed | 0), k2 = h3(b.index, 5, 29, s.seed | 0);
        tilt.rotation.set((k - 0.5) * 0.8, 0, (k2 - 0.5) * 0.8);                      // наклон оси
        if (b.type === 'gas') { const g = new THREE.RingGeometry(1.35, 1.95, 72); g.rotateX(Math.PI / 2); tilt.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#ffe6be', transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }))); }
        root.add(tilt); bodies.set(b, { b, tilt, m, spin: (0.1 + 0.12 * k2) * (k > 0.88 ? -1 : 1) });   // рад/с, часть миров — в обратную сторону
        queue.push(b);
        if (!ast) { const o = circle(b.moonOf != null ? b.ma : b.a, '#7896c8', b.moonOf != null ? 0.2 : 0.28); root.add(o); orbits.set(b, o); }
      };
      s.planets.forEach(add); s.moons.forEach(add);

      // Камни полей — одной партией.
      let rocks = null;
      if (belt.length) {
        rocks = new THREE.InstancedMesh(rock, new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true }), belt.length); rocks.frustumCulled = false;
        const c = new THREE.Color(); belt.forEach((b, i) => rocks.setColorAt(i, c.setStyle(`rgb(${b.col.join(',')})`))); root.add(rocks);
      }
      // Мелкие камни вокруг точки обзора внутри поля — только вид: 420 камней карты на всю полосу вблизи почти не встречаются.
      const near = new THREE.InstancedMesh(rock, new THREE.MeshLambertMaterial({ color: '#a89a86', flatShading: true }), NEAR.cap); near.frustumCulled = false; near.count = 0; root.add(near);
      // Границы секторов поля и подсветка сектора.
      const fields = s.planets.filter(p => p.type === 'asteroid' && p.sectors).map(p => {
        const n = p.sectors.length, hw = p.beltHalfWidth || 1, a = [];
        for (let k = 0; k < n; k++) { const t = (k - 0.5) * TAU / n; a.push(Math.cos(t) * (p.a - hw), 0, Math.sin(t) * (p.a - hw), Math.cos(t) * (p.a + hw), 0, Math.sin(t) * (p.a + hw)); }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(a), 3));
        const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#a0967e', transparent: true, opacity: 0.35 })); l.frustumCulled = false;
        const rg = new THREE.RingGeometry(p.a - hw, p.a + hw, 24, 1, -Math.PI / n, TAU / n); rg.rotateX(Math.PI / 2);
        const hl = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: '#7fb6ff', transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthWrite: false })); hl.visible = false;
        root.add(l, hl); return { p, l, hl };
      });
      scene.add(root);
      world = { root, starG, beams, bodies, orbits, queue, rocks, near, belt, fields, ships: new Map(), stations: new Map(), spec: { r0 } };
      paintNext(s.planets.length);
    }
    // Текстуры: планеты — сразу, луны и астероиды — по одной за кадр, чтобы вход в систему не запинался.
    function paintNext(n) {
      while (n-- > 0 && world.queue.length) {
        const b = world.queue.shift(), e = world.bodies.get(b);
        try { e.m.material.map = bodyTexture(b, sys.gstar); e.m.material.color.set('#ffffff'); e.m.material.needsUpdate = true; } catch (err) { console.warn('текстура', b.name, err); }
      }
    }

    const M4 = new THREE.Matrix4(), P3 = new THREE.Vector3(), S3 = new THREE.Vector3(), Q4 = new THREE.Quaternion(), E3 = new THREE.Euler();
    // Один кадр. o: { t, pos(b), radPx(b) — радиус тела на экране, selected, hover, mine — выделенный и свой сектор,
    //   moons(p) — видны ли луны, ships: [{ id, design, style, x, y, h, heading, pitch, roll, scale, stretch, va, thrust }], dust(add) }
    function render(o) {
      const w = world; if (!w) return;
      paintNext(1);
      const sk = Math.max(1, 4 / (w.spec.r0 * scaleAt(0, 0, 0)));                    // звезда — не мельче 4 px
      w.starG.scale.setScalar(w.spec.r0 * sk); w.starG.children[0].rotation.y = o.t * 0.05; w.beams.rotation.y = -o.t * 2.5;
      for (const e of w.bodies.values()) {
        const b = e.b, moon = b.moonOf != null && !b.inBelt, show = !moon || o.moons(sys.planets[b.moonOf]);
        e.tilt.visible = show;
        const orb = w.orbits.get(b), p = o.pos(b);
        if (orb) { orb.visible = show; if (moon) { const h = o.pos(sys.planets[b.moonOf]); orb.position.set(h.x, 0, h.y); } orb.material.opacity = b === o.selected ? 0.75 : moon ? 0.2 : 0.28; }
        if (!show) continue;
        e.tilt.position.set(p.x, LAYER.body, p.y); e.tilt.scale.setScalar(o.radPx(b) / scaleAt(p.x, p.y, 0));
        e.m.rotation.y = o.t * e.spin;
      }
      if (w.rocks) {
        w.belt.forEach((b, i) => {
          const a = b.ang + b.f.omega * 0.9 * o.t, x = Math.cos(a) * b.r, y = Math.sin(a) * b.r, s = Math.max(b.size, 0.7 / scaleAt(x, y, 0));
          const hh = ROCK_H[0] + h3(i, 11, 3, 7) * (ROCK_H[1] - ROCK_H[0]);   // крупные камни карты — тоже по всем высотам
          M4.compose(P3.set(x, hh, y), Q4.setFromEuler(E3.set(b.rot, b.rot * 2 + b.spin * o.t, 0)), S3.set(s, s * 0.8, s)); w.rocks.setMatrixAt(i, M4);
        });
        w.rocks.instanceMatrix.needsUpdate = true;
      }
      let nn = 0;
      for (const f of w.fields) {
        // Камни вокруг точки обзора — общий генератор (rocksAround), высота — по всем слоям; рассыпанные столкновением (o.broken) не рисуются.
        if (F / V.dist < 1.5) continue;
        rocksAround(f.p, V.t[0], V.t[1], o.t, NEAR.cells, k => {
          if (nn >= NEAR.cap) return false;
          if (o.broken && o.broken.has(k.key)) return;
          const z = k.size * Math.min(1, (1 - k.d) * 4), q = k.q;
          M4.compose(P3.set(k.x, k.h, k.y), Q4.setFromEuler(E3.set(q(5) * 6, q(6) * 6 + o.t * (q(7) - 0.5) * 0.6, 0)), S3.set(z * 1.3, z * 0.85, z)); w.near.setMatrixAt(nn++, M4);
        });
      }
      w.near.count = nn; w.near.visible = nn > 0; if (nn) w.near.instanceMatrix.needsUpdate = true;
      for (const f of w.fields) {
        const ang = k => f.p.sectors[k].phase + f.p.sectors[k].omega * o.t; f.l.rotation.y = -ang(0);
        const k = f.p.sectors.findIndex(q => q === o.selected || q === o.hover), j = k >= 0 ? k : f.p.sectors.indexOf(o.mine);
        f.hl.visible = j >= 0; if (j >= 0) { f.hl.rotation.y = -ang(j); f.hl.material.color.set(k >= 0 ? '#7fb6ff' : '#ffcd78'); }
      }
      // Корабли
      const seen = new Set();
      for (const s of o.ships) {
        const key = s.id + '|' + (s.design && s.design.name) + '|' + ((s.design && s.design.decks) || []).length + s.style.fill; seen.add(key);
        let m = w.ships.get(key); if (!m) { m = makeShip(s.design, s.style); w.ships.set(key, m); w.root.add(m.outer); }
        const k = Math.max(1, (s.minPx ?? SHIP_MIN_PX) / (m.len * scaleAt(s.x, s.y, s.h))) * (s.scale || 1), va = s.stretch ? s.va : 0, e = s.stretch || 0;
        m.outer.position.set(s.x, s.h, s.y); m.outer.rotation.y = -va; m.outer.scale.set(k * (1 + 2 * e), k * (1 - 0.45 * e), k * (1 - 0.45 * e)); m.inner.rotation.order = 'YZX'; m.inner.rotation.set(s.roll || 0, -(s.heading - va), s.pitch || 0);   // курс, наклон носа, крен
        m.flame.visible = !!s.thrust && !s.rev; m.flameRev.visible = !!s.thrust && !!s.rev;
        if (s.thrust) (s.rev ? m.flameRev : m.flame).scale.set(0.9 + Math.random() * 0.7, 1, 1);
      }
      for (const [k, m] of w.ships) if (!seen.has(k)) { w.root.remove(m.outer); w.ships.delete(k); }
      // Станции — в слое планет: место, радиус и поворот даёт карта (system.js drawStations).
      const st = new Set();
      for (const s of o.stations || []) {
        st.add(s.id); let m = w.stations.get(s.id); if (!m) { m = makeStation(glow); w.stations.set(s.id, m); w.root.add(m.outer); }
        m.outer.position.set(s.x, LAYER.body, s.y); m.outer.scale.setScalar(s.r); m.spin.rotation.y = -s.rot;
        m.beacon.visible = s.blink; m.beacon.material.color.set(s.owner); m.halo.visible = !!s.glow; if (s.glow) m.halo.material.color.set('rgb(' + s.glow + ')');
      }
      for (const [k, m] of w.stations) if (!st.has(k)) { w.root.remove(m.outer); w.stations.delete(k); }
      dust.mat.uniforms.dpr.value = sky.mat.uniforms.dpr.value = dpr;
      dust.begin(); if (o.dust) o.dust(dust.add); dust.end();
      sky.mesh.position.set(...V.p); sky.mesh.scale.setScalar(cam3.far * 0.5);
      nebDome.position.set(...V.p); nebDome.scale.setScalar(cam3.far * 0.49);
      R.render(scene, cam3);
    }
    scene.add(sky.mesh, nebDome, grid, dust.mesh);
    return { resize, setView, project, scaleAt, ground, load, render, placeGrid, view: V, shipLen: d => hull(d).len, info: () => R.info.render };
  }

  // КАМНИ ПОЛЕЙ АСТЕРОИДОВ — рисунок (вынесено из system.js 2026-12-27, чтобы боевая комната рисовала те же поля): первое поле — броски общего rng
  // экрана (порядок бросков — часть мира рисунка), остальные — свой поток; форма — своим rng от seed системы; у донора ЧД камней меньше.
  function makeBelt(sys, gstar, rng) {
    let belt;
    belt = [];
    sys.planets.filter(p => p.type === 'asteroid').forEach((bp, fi) => {
      const r2 = fi ? mulberry32(hashSeed(gstar.seed ^ Math.imul(fi + 1, 0x51ed27)) >>> 0) : rng;
      for (let n = 0; n < 420; n++) belt.push({ f: bp, r: bp.a + (r2() - 0.5) * 2 * bp.beltHalfWidth, ang: r2() * Math.PI * 2, s: r2() * 1.4 + 1 });
    });
    // Форма каждого астероида — своим rng от seed системы (броски выше не сдвигаются): неровный
    // многоугольник на 5–9 вершин, часть вытянуты; размер — мировые ед. (много мелких, мало крупных),
    // медленное вращение, оттенок серо-бурый (пользователь: «крупнее, чтоб узнавались разные формы»).
    const srng = mulberry32(hashSeed(gstar.seed) ^ 0xa57e);
    for (const b of belt) {
      const n = 5 + Math.floor(srng() * 5), stretch = 1 + srng() * srng() * 1.2;
      let prev = 0.75 + srng() * 0.25;
      b.pts = Array.from({ length: n }, (_, i) => {
        prev = Math.max(0.55, Math.min(1, prev + (srng() - 0.5) * 0.45)); // соседние вершины — похожей длины
        const a = (i + srng() * 0.6) / n * Math.PI * 2;
        return [Math.cos(a) * prev * stretch, Math.sin(a) * prev];
      });
      b.size = 0.15 + 0.85 * srng() ** 2.5;      // радиус, мировые ед.
      b.rot = srng() * Math.PI * 2; b.spin = (srng() - 0.5) * 0.8;
      const t = 150 + Math.floor(srng() * 60);
      b.col = [t, t - 10 - Math.floor(srng() * 20), t - 25 - Math.floor(srng() * 25)];
      b.craters = Array.from({ length: 2 + Math.floor(srng() * 2) }, () => [(srng() - 0.5) * 0.9, (srng() - 0.5) * 0.9, 0.08 + srng() * 0.12]);
    }
    // Донор чёрной дыры: камней пояса меньше (bhStrip в gen.js). Прореживание ПОСЛЕ бросков формы — у оставшихся она та же.
    if (gstar.bh) { const keep = 1 - BH_STRIP.belt * gstar.bh.index; belt = belt.filter((b, i) => (i * 0.6180339887) % 1 < keep); }
    return belt;
  }
  return { create, shipHeight, hullLen, rockOnSeg, ROCK_H, LAYER, SHIP_MIN_PX, rocksAround, NEAR, makeBelt };
})();
