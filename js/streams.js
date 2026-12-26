// МЕТЕОРНЫЕ ПОТОКИ — ЧАСТИЦЫ ЛЕНТ (перенесено из system.js: частицы нужны и ядру боя js/battle-sim.js — урон кораблям и ракетам, слово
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
    function streamParts(o) {
      orbitTable(o);
      const rng = mulberry32(hashSeed(o.seed));
      const g = () => (rng() + rng() + rng() - 1.5) / 1.5; // ≈ нормальное, −1…1
      const span = 2 * Math.PI * o.arc, ring = o.arc > 0.95;
      o.lo = ring ? -span / 2 : -span * 0.8; o.hi = ring ? span / 2 : span * 0.2;
      const len = o.perimeter * o.arc;
      const n = Math.max(STREAM_MIN, Math.min(STREAM_MAX, Math.round(STREAM_DENSITY * len * 2 * o.width)));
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
      const Mh = o.m0 + o.dir * o.n * simT, span = o.hi - o.lo;
      for (let i = 0; i < parts.length; i += skip) {
        const q = parts[i];
        // Сдвиг от головы течёт вдоль ленты и переносится в начало дуги.
        let dM = q.dM + q.rate * simT;
        dM = o.lo + (((dM - o.lo) % span) + span) % span;
        const P = orbitAt(tab, Mh - o.dir * dM);                  // позади головы — против движения
        const widen = 0.6 + 0.8 * Math.min(1, Math.abs(dM) / (span * 0.5)); // к хвосту ленты шире
        const edge = Math.min(1, (dM - o.lo) / (span * 0.08), (o.hi - dM) / (span * 0.05)); // концы дуги гаснут
        const tw = 0.55 + 0.45 * Math.sin(simT * 2 + q.ph);                                   // мерцание
        const a = (q.core ? 0.8 : 0.45) * (0.5 + 0.5 * tw) * Math.max(0, edge);
        if (a > 0.02) fn(P.x - P.ty * q.lat * widen, P.y + P.tx * q.lat * widen, a, q);
      }
    }


    // Плотность частиц всех потоков системы в круге R у точки (x0, y0), на единицу площади; 0 — вне потоков.
    function density(streams, simT, x0, y0, R) {
      let n = 0;
      for (const o of streams || []) each(o, simT, 1, (x, y) => { if (Math.abs(x - x0) < R && Math.abs(y - y0) < R && Math.hypot(x - x0, y - y0) < R) n++; });
      return n / (Math.PI * R * R);
    }
    // Урон потока (ТЗ §7.3а, слово пользователя: «небольшой урон порядка 5 в секунду», «потоки разной плотности — учесть»): DPS при заложенной
    // плотности DENSITY в круге PROBE ед. (+ размер тела); кораблям и ракетам одинаково.
    const DPS = 5, PROBE = 30;
    const dps = (streams, simT, x, y, r) => { const d = density(streams, simT, x, y, PROBE + (r || 0)); return d > 0 ? DPS * d / STREAM_DENSITY : 0; };
    // Течение потока у точки: средняя скорость частиц в круге R (по двум положениям через FLOW_H с) — откуда бьёт поток (щит этого борта).
    // { n, vx, vy } — n частиц; скачки частиц через начало дуги (перенос) отброшены.
    const FLOW_H = 0.05;
    function flow(streams, simT, x0, y0, R) {
      const at = new Map(); let n = 0, vx = 0, vy = 0;
      for (const o of streams || []) each(o, simT, 1, (x, y, a, q) => { if (Math.abs(x - x0) < R && Math.abs(y - y0) < R && Math.hypot(x - x0, y - y0) < R) at.set(q, x * 1e9 + y); });
      if (!at.size) return { n: 0, vx: 0, vy: 0 };
      const P = new Map();
      for (const o of streams || []) each(o, simT, 1, (x, y, a, q) => { if (at.has(q)) P.set(q, [x, y]); });
      for (const o of streams || []) each(o, simT + FLOW_H, 1, (x, y, a, q) => { const p = P.get(q); if (!p) return;
        const ux = (x - p[0]) / FLOW_H, uy = (y - p[1]) / FLOW_H; if (Math.hypot(ux, uy) > 5000) return; n++; vx += ux; vy += uy; });
      return n ? { n, vx: vx / n, vy: vy / n } : { n: 0, vx: 0, vy: 0 };
    }
    return { each, density, dps, flow, orbitTable, orbitAt, DENSITY: STREAM_DENSITY, DPS, PROBE };
})();
