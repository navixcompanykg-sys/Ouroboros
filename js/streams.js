// МЕТЕОРНЫЕ ПОТОКИ — ЛЕНТЫ: поток — один объект (плотность и течение по месту в ленте, field/density/flow), частицы — только рисунок (each). ЧАСТИЦЫ ЛЕНТ (перенесено из system.js: частицы нужны и ядру боя js/battle-sim.js — урон кораблям и ракетам, слово
// пользователя 2026-12-26: «частиц потоки так же наносят урон ракете, как и кораблю»). Частицы детерминированы seed потока; положение — от
// времени simT (игровые секунды). density — плотность частиц у точки (в круге R) — та же мерка, что урон метеорного потока на карте системы.
const Streams = (() => {
    // ---------- Метеорные потоки: ленты вдоль орбиты ----------
    // Таблица положений по средней аномалии M (ORB_K точек за оборот) — считается один раз на орбиту:
    // тысячам частиц не нужно каждый кадр решать уравнение Кеплера, берём из таблицы с интерполяцией.
    const ORB_K = 1024;
    function orbitTable(o) {
      if (o.tab) return o.tab;
      const tab = new Float64Array(ORB_K * 2);
      let per = 0;
      for (let k = 0; k < ORB_K; k++) {
        const p = keplerPos({ ...o, m0: 2 * Math.PI * k / ORB_K, n: 0, dir: 1 }, 0);
        tab[2 * k] = p.x; tab[2 * k + 1] = p.y;
        if (k) per += Math.hypot(p.x - tab[2 * k - 2], p.y - tab[2 * k - 1]);
      }
      o.perimeter = per + Math.hypot(tab[0] - tab[2 * ORB_K - 2], tab[1] - tab[2 * ORB_K - 1]);
      return (o.tab = tab);
    }
    // ДЛИНА ПОТОКА — ПО ПУТИ, А НЕ ПО ВРЕМЕНИ (слово пользователя 2026-12-30: выбрал «длина по пути и не за край» — у дальней точки вытянутой орбиты поток
    // сжимался в комок: по Кеплеру та же доля оборота там в (1 + e) ÷ (1 − e) раз короче, при e = 0,8 — в 9 раз). Путевая аномалия u — место на орбите долей
    // длины пути (0…2π на периметр); голова потока движется по Кеплеру (средняя аномалия Mh), лента от неё — по u: дуга lo…hi, частицы, плотность, течение.
    function pathTable(o) {
      if (o.cum) return o.cum; const tab = orbitTable(o), c = new Float64Array(ORB_K + 1);
      for (let k = 1; k <= ORB_K; k++) { const a = k - 1, b = k % ORB_K; c[k] = c[k - 1] + Math.hypot(tab[2 * b] - tab[2 * a], tab[2 * b + 1] - tab[2 * a + 1]); }
      return (o.cum = c);
    }
    const TAU = 2 * Math.PI;
    function uOfM(o, M) {   // средняя аномалия → путевая
      const c = pathTable(o); let f = (M / TAU) % 1; if (f < 0) f += 1; const x = f * ORB_K, k = Math.floor(x) % ORB_K, t = x - Math.floor(x);
      return (c[k] + (c[k + 1] - c[k]) * t) / c[ORB_K] * TAU;
    }
    // путевая аномалия головы — одна на мгновение для всех запросов (ядро боя спрашивает плотность сотни раз за шаг)
    const headU = (o, simT) => o._ut === simT ? o._uh : (o._ut = simT, o._uh = uOfM(o, o.m0 + o.dir * o.n * simT));
    function mOfU(o, u) {   // путевая → средняя аномалия (двоичный поиск по длине пути)
      const c = pathTable(o); let f = (u / TAU) % 1; if (f < 0) f += 1; const s = f * c[ORB_K];
      let lo = 0, hi = ORB_K; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
      const d = c[lo + 1] - c[lo]; return (lo + (d > 0 ? (s - c[lo]) / d : 0)) / ORB_K * TAU;
    }
    // Точка и касательная орбиты при средней аномалии M.
    function orbitAt(tab, M) {
      let f = (M / (2 * Math.PI)) % 1; if (f < 0) f += 1;
      const x = f * ORB_K, i = Math.floor(x) % ORB_K, j = (i + 1) % ORB_K, u = x - Math.floor(x);
      const px = tab[2 * i] + (tab[2 * j] - tab[2 * i]) * u, py = tab[2 * i + 1] + (tab[2 * j + 1] - tab[2 * i + 1]) * u;
      let tx = tab[2 * j] - tab[2 * i], ty = tab[2 * j + 1] - tab[2 * i + 1]; const tl = Math.hypot(tx, ty) || 1;
      return { x: px, y: py, tx: tx / tl, ty: ty / tl };
    }
    // Частицы ленты — из seed потока (детерминированы). dM — сдвиг по средней аномалии от «головы»
    // (комета-родитель / m0), больше — позади по движению. Ядро (35%) — кучно у головы, остальные —
    // по всей дуге. lat — сдвиг поперёк ленты: у молодых — 2–4 узкие нитки, у старых — одна широкая.
    // rate — течение вдоль ленты: частицы отстают от головы на 50–100% её орбитальной скорости (o.n), как
    // пыль от кометы; раньше было «доля ленты в секунду» — в десятки раз быстрее самой ленты и у звезды
    // (где по Кеплеру всё растянуто) частицы мчались. С переносом в начало дуги.
    // Число — по площади ленты при плотности STREAM_DENSITY (как у прежних облаков), не больше STREAM_MAX.
    const STREAM_DENSITY = 65 / (Math.PI * 2.2 * 27.5 * 27.5), STREAM_MAX = 1500, STREAM_MIN = 150;
    // Дуга ленты (lo…hi по сдвигу от головы) и число частиц — одни и для частиц рисунка, и для плотности объекта
    function arcOf(o) {
      orbitTable(o);
      if (o.lo == null) { const span = 2 * Math.PI * o.arc, ring = o.arc > 0.95; o.lo = ring ? -span / 2 : -span * 0.8; o.hi = ring ? span / 2 : span * 0.2; }
      if (o.count == null) o.count = Math.max(STREAM_MIN, Math.min(STREAM_MAX, Math.round(STREAM_DENSITY * o.perimeter * o.arc * 2 * o.width)));
      return o;
    }
    function streamParts(o) {
      arcOf(o);
      const rng = mulberry32(hashSeed(o.seed));
      const g = () => (rng() + rng() + rng() - 1.5) / 1.5; // ≈ нормальное, −1…1
      const span = o.hi - o.lo, n = o.count;
      return Array.from({ length: n }, () => {
        const core = rng() < 0.35;
        const dM = core ? -Math.abs(g()) * span * 0.12 : o.lo + rng() * (o.hi - o.lo);
        const k = Math.floor(rng() * o.strands);
        const lat = o.strands > 1 ? (k - (o.strands - 1) / 2) * o.width * 0.7 + g() * o.width * 0.18 : g() * o.width * 0.6;
        return { dM, lat, rate: -(0.5 + rng() * 0.5) * o.n, core, s: 0.6 + rng(), ph: rng() * 6.28 };
      });
    }

    // Частицы метеорного потока: fn(x, y, прозрачность, частица) — один расчёт на оба вида.
    function each(o, simT, skip, fn) {
      const parts = o.parts || (o.parts = streamParts(o)), tab = o.tab;
      const Uh = uOfM(o, o.m0 + o.dir * o.n * simT), span = o.hi - o.lo;   // голова — по Кеплеру, лента — по длине пути
      for (let i = 0; i < parts.length; i += skip) {
        const q = parts[i];
        // Сдвиг от головы течёт вдоль ленты и переносится в начало дуги.
        let dM = q.dM + q.rate * simT;
        dM = o.lo + (((dM - o.lo) % span) + span) % span;
        const P = orbitAt(tab, mOfU(o, Uh - o.dir * dM));        // позади головы — против движения (по пути)
        const widen = 0.6 + 0.8 * Math.min(1, Math.abs(dM) / (span * 0.5)); // к хвосту ленты шире
        const edge = Math.min(1, (dM - o.lo) / (span * 0.08), (o.hi - dM) / (span * 0.05)); // концы дуги гаснут
        const tw = 0.55 + 0.45 * Math.sin(simT * 2 + q.ph);                                   // мерцание
        const a = (q.core ? 0.8 : 0.45) * (0.5 + 0.5 * tw) * Math.max(0, edge);
        if (a > 0.02) fn(P.x - P.ty * q.lat * widen, P.y + P.tx * q.lat * widen, a, q);
      }
    }


    // ===== ПОТОК — ОДИН ОБЪЕКТ (слова пользователя 2026-12-30: «метеорные потоки нужно считать как единый объект, а плотность определять по положению
    // внутри потока, тогда не нужно считать каждую частицу отдельно»; «анимация — одно, частицы — другое»). Частицы (each) — только рисунок. Плотность
    // и течение в точке — по её месту в ленте: ближайшая точка орбиты (таблица ORB_K: через NEAR_STEP узлов, потом каждый узел рядом и доводка по
    // отрезку) → сдвиг от головы dM и поперечный сдвиг lat. Вдоль ленты частицы лежат ровно (count на дугу), поперёк — те же нити и ширина, что у
    // частиц (streamParts: g ≈ нормальное с σ ≈ 1/3, к хвосту шире), сглаженные кругом пробы R (σ² + (R/2)²). Течение — скорость частиц той же
    // формулы, что в each: средняя аномалия частицы растёт со скоростью dir × (n − rate), rate в среднем −0,75 n.
    const NEAR_STEP = 16, SQ2PI = Math.sqrt(2 * Math.PI);
    function rangeOf(o) {
      if (o.rr) return o.rr; const tab = orbitTable(o); let lo = Infinity, hi = 0;
      for (let k = 0; k < ORB_K; k++) { const r = Math.hypot(tab[2 * k], tab[2 * k + 1]); if (r < lo) lo = r; if (r > hi) hi = r; }
      const W = o.width * ((o.strands > 1 ? (o.strands - 1) / 2 * 0.7 + 0.18 : 0.6) * 1.4 + 0.5);
      return (o.rr = { lo: lo - W, hi: hi + W, W });
    }
    function locate(o, x, y) {
      const tab = orbitTable(o); let bi = 0, bd = Infinity;
      for (let k = 0; k < ORB_K; k += NEAR_STEP) { const dx = tab[2 * k] - x, dy = tab[2 * k + 1] - y, d = dx * dx + dy * dy; if (d < bd) { bd = d; bi = k; } }
      for (let k = bi - NEAR_STEP; k <= bi + NEAR_STEP; k++) { const kk = (k + ORB_K) % ORB_K, dx = tab[2 * kk] - x, dy = tab[2 * kk + 1] - y, d = dx * dx + dy * dy; if (d < bd) { bd = d; bi = kk; } }
      let best = null;   // доводка: проекция на отрезки по обе стороны ближайшего узла
      for (const a of [(bi - 1 + ORB_K) % ORB_K, bi]) { const b = (a + 1) % ORB_K, ax = tab[2 * a], ay = tab[2 * a + 1], sx = tab[2 * b] - ax, sy = tab[2 * b + 1] - ay, l2 = sx * sx + sy * sy || 1;
        const u = Math.max(0, Math.min(1, ((x - ax) * sx + (y - ay) * sy) / l2)), px = ax + sx * u, py = ay + sy * u, d = (x - px) ** 2 + (y - py) ** 2;
        if (!best || d < best.d) { const sl = Math.sqrt(l2); best = { d, M: 2 * Math.PI * (a + u) / ORB_K, tx: sx / sl, ty: sy / sl, lat: (x - px) * (-sy / sl) + (y - py) * (sx / sl), dlM: sl * ORB_K / (2 * Math.PI) }; } }
      return best;
    }
    // плотность одного потока в точке (на единицу площади), сглаженная кругом R; и место в ленте
    function field(o, simT, x, y, R) {
      arcOf(o); const rr = rangeOf(o), r = Math.hypot(x, y);
      if (r < rr.lo - R || r > rr.hi + R) return null;
      const L = locate(o, x, y); if (!L || Math.abs(L.lat) > rr.W * 1.4 + R * 2) return null;
      const span = o.hi - o.lo, Uh = headU(o, simT);
      let dM = o.dir * (Uh - uOfM(o, L.M)); dM = o.lo + (((dM - o.lo) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      if (dM > o.hi) return null;                                                     // вне дуги ленты
      const widen = 0.6 + 0.8 * Math.min(1, Math.abs(dM) / (span * 0.5)), S = o.strands > 1 ? o.strands : 1;
      const sd = (S > 1 ? 0.18 : 0.6) * o.width * widen / 3, se = Math.sqrt(sd * sd + (R / 2) * (R / 2));
      let pdf = 0; for (let k = 0; k < S; k++) { const c = S > 1 ? (k - (S - 1) / 2) * o.width * 0.7 * widen : 0, z = (L.lat - c) / se; pdf += Math.exp(-0.5 * z * z) / (se * SQ2PI); }
      pdf /= S;
      const rho = o.count / span / (o.perimeter / TAU) * pdf;   // вдоль ленты частицы лежат ровно по длине пути
      return rho > 0 ? { rho, L } : null;
    }
    // РАМКИ ЛЕНТ НА МГНОВЕНИЕ (для частых запросов одного мгновения — ядро боя): field не ноль, только если ближайшая найденная точка орбиты P лежит
    // на дуге ленты и |lat| ≤ T = W·1,4 + 2R; |точка − P| ≤ |lat| ÷ cos δ (δ — наибольший поворот орбиты между соседними отрезками таблицы: P на изломе —
    // точка в клине нормалей), а P — на отрезках узлов дуги. Рамка узлов дуги, расширенная на T ÷ cos δ: вне неё field точно null — locate не нужен,
    // сумма та же до бита. Излом больше 60° — без рамки.
    function turnMax(o) {
      if (o.dmax != null) return o.dmax; const tab = orbitTable(o); let m = 0;
      for (let k = 0; k < ORB_K; k++) { const a = (k - 1 + ORB_K) % ORB_K, b = (k + 1) % ORB_K;
        const ux = tab[2 * k] - tab[2 * a], uy = tab[2 * k + 1] - tab[2 * a + 1], vx = tab[2 * b] - tab[2 * k], vy = tab[2 * b + 1] - tab[2 * k + 1];
        m = Math.max(m, Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy))); }
      return (o.dmax = m);
    }
    function boxes(streams, simT, R) {
      return (streams || []).map(o => { arcOf(o); const rr = rangeOf(o), d = turnMax(o); if (d > Math.PI / 3) return null;
        const tab = o.tab, Uh = uOfM(o, o.m0 + o.dir * o.n * simT), K = ORB_K / (2 * Math.PI), u0 = Math.min(Uh - o.dir * o.lo, Uh - o.dir * o.hi), u1 = Math.max(Uh - o.dir * o.lo, Uh - o.dir * o.hi);
        let ka = mOfU(o, u0) * K, kb = mOfU(o, u1) * K; if (u1 - u0 >= TAU - 1e-9) { ka = 0; kb = ORB_K; } else if (kb < ka) kb += ORB_K;   // путь вперёд по u — вперёд и по M
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let k = Math.floor(Math.min(ka, kb)) - 1, e = Math.ceil(Math.max(ka, kb)) + 1; k <= e; k++) { const kk = ((k % ORB_K) + ORB_K) % ORB_K, x = tab[2 * kk], y = tab[2 * kk + 1];
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        const m = (rr.W * 1.4 + R * 2) / Math.cos(d) * 1.001 + 1e-6;
        return { x0: x0 - m, y0: y0 - m, x1: x1 + m, y1: y1 + m }; });
    }
    const outBox = (b, x, y) => b && (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1);
    // Плотность всех потоков системы у точки (x0, y0) в круге R, на единицу площади; 0 — вне потоков. bx — рамки boxes того же мгновения и R (можно без них).
    function density(streams, simT, x0, y0, R, bx) {
      let n = 0, i = -1; for (const o of streams || []) { i++; if (bx && outBox(bx[i], x0, y0)) continue; const f = field(o, simT, x0, y0, R); if (f) n += f.rho; } return n;
    }
    // Урон потока (ТЗ §7.3а, слово пользователя: «небольшой урон порядка 5 в секунду», «потоки разной плотности — учесть»): DPS при плотности
    // DENSITY в круге PROBE ед. (+ размер тела); кораблям и ракетам одинаково.
    const DPS = 5, PROBE = 30;
    const dps = (streams, simT, x, y, r) => { const d = density(streams, simT, x, y, PROBE + (r || 0)); return d > 0 ? DPS * d / STREAM_DENSITY : 0; };
    // Течение потока у точки (откуда бьёт поток — щит этого борта): средняя скорость частиц по плотности потоков; n — ожидаемое число частиц в круге R
    function flow(streams, simT, x0, y0, R, bx) {
      let n = 0, vx = 0, vy = 0, i = -1;
      for (const o of streams || []) { i++; if (bx && outBox(bx[i], x0, y0)) continue; const f = field(o, simT, x0, y0, R); if (!f) continue;
        if (o._vt !== simT) { const Mh = o.m0 + o.dir * o.n * simT, hd = orbitAt(o.tab, Mh), hd2 = orbitAt(o.tab, Mh + 1e-3); o._vt = simT; o._dlh = Math.hypot(hd2.x - hd.x, hd2.y - hd.y) / 1e-3; }
        const dlh = o._dlh;
        const v = o.dir * o.n * (dlh + 0.75 * o.perimeter / TAU), w = f.rho * Math.PI * R * R; n += w; vx += f.L.tx * v * w; vy += f.L.ty * v * w; }
      return n > 0 ? { n, vx: vx / n, vy: vy / n } : { n: 0, vx: 0, vy: 0 };
    }
    // Прежний счёт по частицам (для проверки модели объекта: tools, отладка) — плотность в круге R
    function densityParts(streams, simT, x0, y0, R) {
      let n = 0;
      for (const o of streams || []) each(o, simT, 1, (x, y) => { if (Math.abs(x - x0) < R && Math.abs(y - y0) < R && Math.hypot(x - x0, y - y0) < R) n++; });
      return n / (Math.PI * R * R);
    }
    return { each, density, densityParts, field, dps, flow, boxes, orbitTable, orbitAt, DENSITY: STREAM_DENSITY, DPS, PROBE };
})();
