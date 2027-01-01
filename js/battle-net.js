// БОЙ ПО СЕТИ (ТЗ §11.7; План «Бой в живой системе», шаги 2 и 3). Две половины одного обмена в одном файле, чтобы формат не разошёлся:
//   • host — сервер (game-server.js, tools/battle-net.js): ведёт бой ядра BattleSim, принимает движение и приказы С МЕТКОЙ ВРЕМЕНИ и вставляет их в их
//     мгновение: возвращает бой к снимку того шага и считает заново до настоящего (окно WIN) — задержка связи не решает исход;
//   • view — страница (system.js): зеркало боя из сообщений; снаряды и импульсы летят сами по событию «кто, откуда, куда, когда», ракеты — тем же
//     missileFly ядра со сверкой раз в MIS_SYNC с.
// ПОДТВЕРЖДЁННОЕ: раньше самого старого возможного приказа бой уже не изменится — гибель кораблей и палуб сообщается и исполняется (остов, груз) только по
// подтверждённому состоянию (H.conf): иначе запоздавший манёвр «воскрешал» бы погибшего. Своих правил боя здесь нет.
const BatNet = (() => {
  const DT = 0.05, WIN = 0.5, KEEP = 1.5;                  // шаг боя; окно приказов задним числом (План: 0,3–0,5 с); досчёт места без сообщений, с
  const BACK_MS = 20;                                      // ДОПУЩЕНИЕ: пересчёт за один такт — не дольше стольких мс: в большом бою окно сжимается само
  const TOL = { pos: 0.5, ang: 0.03, h: 0.5 };             // ДОПУЩЕНИЕ: движение сошлось с досчётом точнее этого (ед., рад) — пересчёт не нужен
  const MIS_SYNC = 0.3, DEB_SYNC = 0.4, SHIELD_STEP = 0.01;   // сверка ракет, обломки, с; заряд щита — при смене на долю ёмкости
  const KIND = ['shell', 'pulse', 'missile'];
  const r1 = v => Math.round((v || 0) * 10) / 10, r2 = v => Math.round((v || 0) * 100) / 100, r3 = v => Math.round((v || 0) * 1000) / 1000, r0 = v => Math.round(v || 0);
  const angD = a => Math.atan2(Math.sin(a), Math.cos(a));

  // ==================== СЕРВЕР ====================
  // H.back — самое раннее мгновение, с которого бой надо пересчитать; hist — снимки { t, S } перед каждым шагом окна; kin — движение кораблей игроков
  // (номер корабля → записи по времени); cmds — приказы { ts, id, kind, m, done } (done — время шага, на котором исполнен); shots — события выстрелов.
  function host(B) { return { B, hist: [], kin: new Map(), last: new Map(), cmds: [], shots: new Map(), back: Infinity, confT: B.t, stepMs: 1, ctl: new Map(), fxSent: new Map(),
    row: new Map(), dm: new Map(), ecm: '[]', debT: -1e9, stat: { steps: 0, redo: 0, backs: 0, late: 0, maxBack: 0 } }; }
  // Состав боя изменён снаружи (вступил, вышел, перешёл под ИИ): раньше этого мгновения не возвращаемся
  function barrier(H) { H.hist.length = 0; H.back = Infinity; H.confT = Math.max(H.confT, H.B.t); }
  // место корабля игрока на мгновение t: между двумя сообщениями — по ним, после последнего — досчёт по скорости не дальше KEEP
  function placeAt(L, t) {
    let i = L.length - 1; while (i > 0 && L[i].ts > t) i--; const a = L[i], b = L[i + 1];
    if (b && t > a.ts) { const u = (t - a.ts) / Math.max(1e-6, b.ts - a.ts), m = (p, q) => p + (q - p) * u;
      return { x: m(a.x, b.x), y: m(a.y, b.y), vx: m(a.vx, b.vx), vy: m(a.vy, b.vy), heading: a.hd + angD(b.hd - a.hd) * u, h: m(a.h, b.h), thrust: a.th }; }
    const d = Math.max(-KEEP, Math.min(KEEP, t - a.ts)); return { x: a.x + a.vx * d, y: a.y + a.vy * d, vx: a.vx, vy: a.vy, heading: a.hd, h: a.h, thrust: a.th }; }
  function kin(H, id, k) {
    let L = H.kin.get(id); if (!L) H.kin.set(id, L = []);
    const a = L[L.length - 1]; if (a && !(k.ts > a.ts)) return;
    L.push(k); H.last.set(id, k.ts); while (L.length > 2 && L[1].ts < H.B.t - WIN - 1) L.shift();
    if (!a || k.ts >= H.B.t && a.ts >= H.B.t) return;
    const lag = Math.max(0, H.B.t - k.ts), P = placeAt([a], k.ts);
    if (Math.hypot(P.x - k.x, P.y - k.y) + Math.hypot(a.vx - k.vx, a.vy - k.vy) * lag > TOL.pos || Math.abs(angD(a.hd - k.hd)) > TOL.ang || Math.abs((a.h || 0) - (k.h || 0)) > TOL.h) H.back = Math.min(H.back, a.ts); }
  // приказ: fire { target, ids } | ctl { mode, prio, ghost, aim }; повтор без перемен (режимы шлются раз в 0,5 с) не принимается
  function cmd(H, id, kind, m, ts) {
    if (!(typeof ts === 'number' && isFinite(ts))) ts = H.B.t;
    if (kind === 'ctl') { const sig = JSON.stringify([m.mode, m.prio, m.ghost, m.aim]); if (!m.aim && H.ctl.get(id) === sig) return; H.ctl.set(id, sig); }
    H.last.set(id, Math.max(ts, H.last.get(id) || -Infinity));
    H.cmds.push({ ts, id, kind, m, done: null }); if (ts < H.B.t) { H.back = Math.min(H.back, ts); H.stat.late++; } }
  function apply(B, c) { const s = B.ships[c.id - 1], m = c.m; if (!s || !s.ext || !BattleSim.alive(s)) return;
    if (c.kind === 'fire') { const T = B.ships[m.target - 1]; if (T && T.side !== s.side) s.target = T.id; s.fireReq = { until: B.t + 0.3, ids: new Set(m.ids || []) }; return; }
    if (m.mode && typeof m.mode === 'object') s.gunMode = m.mode;
    if (m.ghost != null) s.ghost = !!m.ghost;   // режим полёта — сквозь корабли (BattleSim collisions)
    if (Array.isArray(m.prio)) { s.prio = m.prio.map(Number).filter(isFinite); if (s.prio.length) s.target = s.prio[0]; }
    s.manualAim = m.aim ? Object.assign({}, m.aim, { until: B.t + 0.3, at: B.t }) : null; }   // at — прицел обновлён (кнопку держат: обойма кинетики)
  // Довести бой до мгновения T (не больше cap новых шагов): сперва — возврат, если пришёл запоздавший приказ или движение
  function advance(H, T, cap = 8) {
    const B = H.B, was = B.t; let redo = 0;
    if (H.back < B.t && H.hist.length) {
      let i = H.hist.findIndex(q => q.t >= H.back - 1e-9);
      if (i >= 0) { i = Math.max(i, H.hist.length - Math.max(1, Math.floor(BACK_MS / Math.max(0.01, H.stepMs))));
        const q = H.hist[i]; BattleSim.load(B, q.S); H.hist.length = i + 1;
        for (const c of H.cmds) if (c.done != null && c.done >= q.t) c.done = null;
        for (const e of H.shots.values()) { if (e.t0 >= q.t) e.ghost = true; if (e.end != null && e.end > q.t) e.end = null; }
        redo = Math.round((was - q.t) / DT); H.stat.backs++; H.stat.redo += redo; H.stat.maxBack = Math.max(H.stat.maxBack, redo); } }
    H.back = Infinity;
    let n = 0; const t0 = performance.now();
    while (!B.over && B.t + DT <= T + 1e-9 && n < cap + redo) {
      const h = H.hist[H.hist.length - 1]; if (!h || h.t < B.t) H.hist.push({ t: B.t, S: BattleSim.save(B) });
      for (const c of H.cmds) if (c.done == null && c.ts <= B.t + 1e-9) { c.done = B.t; apply(B, c); }
      for (const s of B.ships) if (s.ext && BattleSim.alive(s)) { const L = H.kin.get(s.id); if (L && L.length) Object.assign(s, placeAt(L, B.t)); }
      BattleSim.step(B, DT); scan(H); n++; }
    if (n) H.stepMs += ((performance.now() - t0) / n - H.stepMs) * Math.min(1, n / 20);
    for (const [k, e] of H.shots) if (e.ghost && !e.sent) H.shots.delete(k);
    // подтверждено: от каждого игрока пришло всё до этого мгновения, или окно закрылось
    let c = T; for (const s of B.ships) if (s.ext && !s.fled) c = Math.min(c, H.last.get(s.id) ?? -Infinity);
    H.confT = Math.max(H.confT, T - WIN, c);
    let k = 0; while (k + 1 < H.hist.length && H.hist[k + 1].t <= H.confT) k++; if (k) H.hist.splice(0, k);
    H.cmds = H.cmds.filter(x => x.done == null || x.done >= H.confT - DT);
    H.stat.steps += Math.max(0, n - redo); return n; }
  // Состояние, которое уже не изменится (снимок не позже confT; окно пусто — нынешнее)
  const conf = H => !H.hist.length || H.B.t <= H.confT + 1e-9 ? H.B : H.hist[0].S;
  // События выстрелов после шага: новый — откуда, куда и когда; погас — когда. При пересчёте (ghost) тот же номер подтверждает или заменяет прежний
  function scan(H) { const B = H.B, on = new Set();
    for (const p of B.shots) { on.add(p.n); const e = H.shots.get(p.n); if (e && !e.ghost) { e.p = p; continue; }
      const age = B.t - p.t0, rec = p.kind === 'missile' ? [p.n, 2, p.tier, r3(B.t), r1(p.x), r1(p.y), r1(p.h), r1(p.vx), r1(p.vy), p.arcSide, r0(p.d0), p.T]
        : [p.n, KIND.indexOf(p.kind), p.tier, r3(p.t0), r1(p.x0), r1(p.y0), r1(p.h - p.vh * age), r1(p.vx), r1(p.vy), r1(p.vh)], sig = rec.join();
      if (e) { e.ghost = false; e.p = p; e.t0 = p.t0; if (e.sig !== sig) { e.sig = sig; e.rec = rec; e.sent = false; e.sync = B.t; } }
      else H.shots.set(p.n, { rec, sig, p, t0: p.t0, end: null, sentEnd: null, sent: false, ghost: false, sync: B.t }); }
    for (const e of H.shots.values()) if (!e.ghost && e.end == null && !on.has(e.rec[0])) e.end = B.t; }
  // owner — корабль игрока: и под ИИ боя (нет связи, own.ai) он описан как свой — вернувшаяся страница найдёт его и встанет на его место
  function desc(s) { return { id: s.id, key: s.key, side: s.side, ext: s.ext || s.owner ? 1 : 0, owner: s.owner || null, sid: s.sid || null, name: s.name || null, design: s.design, r: s.r, len: s.len,
    craft: s.craft ? { type: s.craft.type, parent: s.craft.parent } : null, decks: s.decks.map(d => [d.key, d.dur, d.sector]), shields: s.shields.map(h => [h.id, h.cap, r3(h.mid), h.deck]),
    guns: s.ext || s.owner ? s.guns.map(g => [g.id, g.key, g.tier, g.range, r3(g.dir), g.deck]) : null }; }
  // Строки корабля. row — [id, x, y, vx, vy, курс, высота, уклон, флаги: 1 погиб, 2 ушёл, 4 в ангаре, 8 сторона 1]; dm — [id, урон палуб (−1 — разрушена), заряд щитов
  // (−1 — разрушен)], только при перемене. Погиб и разрушена — по подтверждённому состоянию
  function rowOf(s, c) { return [s.id, r1(s.x), r1(s.y), r0(s.vx), r0(s.vy), r2(s.heading), r1(s.h), r1(s.dodge), (c.dead ? 1 : 0) | (s.fled ? 2 : 0) | (s.docked ? 4 : 0) | (s.side ? 8 : 0)]; }
  function dmOf(s, c, was) { return [s.id, s.decks.map((d, i) => d.dead && c.decks[i].dead ? -1 : Math.min(r1(d.dmg), Math.max(0, r1(d.dur - 0.1)))),
    s.shields.map((h, i) => { if (h.dead && c.shields[i].dead) return -1; const v = r1(h.charge), o = was && was[2][i]; return o != null && o >= 0 && v > 0 && v < r1(h.cap) && Math.abs(v - o) < h.cap * SHIELD_STEP ? o : v; })]; }
  // Рассылка: { base — перемены с прошлой, full() — всё состояние (новой странице или после пропуска), own(id) — орудия и боезапас хозяину корабля }
  function pack(H, head) { const B = H.B, C = conf(H), cs = s => C.ships[s.id - 1] || s, m = Object.assign({}, head, { bt: r3(B.t) });
    const add = [], rows = [], dm = [], sh = [], off = [], mis = [], fx = [];
    for (const s of B.ships) { const c = cs(s), r = rowOf(s, c), q = r.join(); if (!H.row.has(s.id)) add.push(desc(s)); if (H.row.get(s.id) !== q) { H.row.set(s.id, q); rows.push(r); }
      const o = H.dm.get(s.id), d = dmOf(s, c, o); if (!o || JSON.stringify(o) !== JSON.stringify(d)) { H.dm.set(s.id, d); dm.push(d); } }
    for (const [n, e] of H.shots) { if (e.ghost) { off.push([n, -1]); H.shots.delete(n); continue; }   // выстрела не было: приказ пришёл задним числом
      if (!e.sent) { e.sent = true; e.sentEnd = null; sh.push(e.rec); }
      else if (e.end == null && e.sentEnd != null) { e.sentEnd = null; sh.push(e.rec); }
      if (e.end !== e.sentEnd) { e.sentEnd = e.end; off.push([n, r3(e.end)]); }
      if (e.end != null) { if (e.end <= H.confT) H.shots.delete(n); continue; }
      if (e.rec[1] === 2 && B.t - e.sync >= MIS_SYNC) { e.sync = B.t; mis.push(misOf(B, e.p)); } }
    for (const f of B.fx) { if (f.t < B.t - WIN - 0.3) continue; const k = f.kind + '|' + r2(f.t) + '|' + r1(f.x) + '|' + r1(f.y); if (H.fxSent.has(k)) continue; H.fxSent.set(k, f.t);
      const o = {}; for (const i in f) o[i] = typeof f[i] === 'number' ? r2(f[i]) : f[i]; fx.push(o); }
    for (const [k, t] of H.fxSent) if (t < B.t - 2) H.fxSent.delete(k);
    const ecm = (B.ecmLinks || []).map(l => [l.from, l.to, l.tier]), es = JSON.stringify(ecm);
    if (add.length) m.add = add; if (rows.length) m.rows = rows; if (dm.length) m.dm = dm; if (sh.length) m.sh = sh; if (off.length) m.off = off; if (mis.length) m.mis = mis; if (fx.length) m.fx = fx;
    if (es !== H.ecm) { H.ecm = es; m.ecm = ecm; }
    if (B.t - H.debT >= DEB_SYNC && (B.debris.length || H.deb)) { H.debT = B.t; H.deb = B.debris.length; m.deb = debOf(B); }
    let F = null; const full = () => F || (F = Object.assign({}, m, { full: 1, add: B.ships.map(desc), rows: B.ships.map(s => rowOf(s, cs(s))), dm: [...H.dm.values()], off: undefined, mis: undefined,
      sh: [...H.shots.values()].filter(e => e.end == null).map(e => e.rec[1] === 2 ? misRec(B, e) : e.rec), ecm, deb: debOf(B) }));
    const own = id => { const s = B.ships[id - 1]; return s ? { id, ai: s.ext ? undefined : 1, ammo: s.ammo, why: s.fledWhy || null, hitT: s.hitT ?? null, shotT: s.shotT ?? null, target: s.target ?? null,
      guns: s.guns.map(g => [g.id, r2(g.ready), g.q == null ? 1 : r2(g.q), g.beam ? 1 : 0, r2(g.aim), g.dead ? 1 : 0, g.mag == null ? null : g.mag, g.burst ? 1 : 0]) } : null; };   // обойма и идёт ли очередь — счётчик на панели орудий
    return { base: m, full, own }; }
  const debOf = B => B.debris.map(d => [r1(d.x), r1(d.y), r1(d.h)]);
  const misOf = (B, p) => [p.n, r3(B.t), r1(p.x), r1(p.y), r1(p.h), r1(p.vx), r1(p.vy)];
  const misRec = (B, e) => { const q = misOf(B, e.p), r = e.rec; return [r[0], 2, r[2], q[1], q[2], q[3], q[4], q[5], q[6], r[9], r[10], r[11]]; };

  // ==================== СТРАНИЦА ====================
  // V — зеркало: B в форме ядра (его рисуют BattleDraw и экран), shots — летящее. Сообщение — read; выстрелы на мгновение показа t — shotsAt.
  const view = t => ({ B: { t, seed: 0, over: false, ships: [], shots: [], fx: [], debris: [], ecmLinks: [] }, shots: new Map() });
  function read(V, m) { const B = V.B;
    if (m.full) { V.shots.clear(); B.fx = []; B.debris = []; }
    for (const d of m.add || []) B.ships[d.id - 1] = { id: d.id, key: d.key, side: d.side, ext: !!d.ext, owner: d.owner, sid: d.sid, name: d.name, design: d.design, r: d.r, len: d.len, craft: d.craft,
      decks: d.decks.map(([key, dur, sector]) => ({ key, dur, sector, r: +key.split(':')[0], c: +key.split(':')[1], dmg: 0, dead: false })), shields: d.shields.map(([id, cap, mid, deck]) => ({ id, cap, mid, deck, charge: 0, dead: false })),
      guns: (d.guns || []).map(([id, key, tier, range, dir, deck]) => ({ id, key, tier, range, dir, deck: deck || [0, 0], ready: 0, q: 1, aim: 0 })), stats: {}, ammo: {}, x: 0, y: 0, vx: 0, vy: 0, heading: 0, h: 0, dodge: 0 };
    for (const r of m.rows || []) { const x = B.ships[r[0] - 1]; if (x) Object.assign(x, { x: r[1], y: r[2], vx: r[3], vy: r[4], heading: r[5], h: r[6], dodge: r[7], dead: !!(r[8] & 1), fled: !!(r[8] & 2), docked: !!(r[8] & 4), side: r[8] & 8 ? 1 : 0 }); }
    for (const r of m.dm || []) { const x = B.ships[r[0] - 1]; if (!x) continue;
      r[1].forEach((v, i) => { const d = x.decks[i]; if (d) { d.dead = v < 0; d.dmg = v < 0 ? d.dur : v; } }); r[2].forEach((v, i) => { const h = x.shields[i]; if (h) { h.dead = v < 0; h.charge = Math.max(0, v); } }); }
    const e = m.me, x = e && B.ships[e.id - 1]; if (x) { Object.assign(x, { ai: !!e.ai, ammo: e.ammo || {}, hitT: e.hitT, shotT: e.shotT, target: e.target, fledWhy: e.why });
      for (const g of e.guns) { const G = x.guns.find(y => y.id === g[0]); if (G) Object.assign(G, { ready: g[1], q: g[2], beam: g[3] ? {} : null, aim: g[4], dead: !!g[5], mag: g[6], burst: g[7] ? {} : null }); } }
    for (const r of m.sh || []) { const o = { n: r[0], kind: KIND[r[1]], tier: r[2], t: r[3], x: r[4], y: r[5], h: r[6], x0: r[4], y0: r[5], vx: r[7], vy: r[8], end: Infinity };
      if (r[1] === 2) Object.assign(o, { vh: 0, a: Math.atan2(r[8], r[7]), arcSide: r[9], d0: r[10], T: r[11] }); else o.vh = r[9]; V.shots.set(r[0], o); }
    for (const [n, t] of m.off || []) { const o = V.shots.get(n); if (o) { if (t < 0) V.shots.delete(n); else o.end = t; } }
    for (const r of m.mis || []) { const o = V.shots.get(r[0]); if (o) Object.assign(o, { t: r[1], x: r[2], y: r[3], h: r[4], vx: r[5], vy: r[6], a: Math.atan2(r[6], r[5]) }); }
    B.fx = B.fx.filter(f => m.bt - f.t < 2).concat(m.fx || []); if (m.deb) B.debris = m.deb.map(d => ({ x: d[0], y: d[1], h: d[2] })); if (m.ecm) B.ecmLinks = m.ecm.map(l => ({ from: l[0], to: l[1], tier: l[2] }));
    B.t = m.bt; for (const [n, o] of V.shots) if (o.end < m.bt - 1) V.shots.delete(n); }   // скрытая вкладка не рисует — погасшее не копим
  // выстрелы, летящие в мгновение t: снаряд и импульс — по прямой от пуска; ракета — шагами ядра от последней сверки (раньше сверки — по прямой назад)
  function shotsAt(V, t) { const B = V.B, out = [];
    for (const [n, o] of V.shots) { if (t >= o.end - 1e-3) { V.shots.delete(n); continue; }
      if (o.kind !== 'missile') { const d = t - o.t; if (d >= 0) out.push(Object.assign({}, o, { x: o.x0 + o.vx * d, y: o.y0 + o.vy * d, h: o.h + o.vh * d })); continue; }
      const T = B.ships[o.T - 1]; for (let k = 0; T && t - o.t > 1e-6 && k < 40; k++) { const dt = Math.min(DT, t - o.t); BattleSim.missileFly(o, T, dt); o.t += dt; }
      const d = Math.min(0, t - o.t); out.push(Object.assign({}, o, { x: o.x + o.vx * d, y: o.y + o.vy * d })); }
    return B.shots = out; }
  return { DT, WIN, host, barrier, kin, cmd, advance, conf, pack, view, read, shotsAt, placeAt };
})();
