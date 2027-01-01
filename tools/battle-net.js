#!/usr/bin/env node
// БОЙ ПО СЕТИ — ЗАМЕР (План «Бой в живой системе», шаги 2, 3 и 6; ТЗ §11.7). Настоящий код: ядро js/battle-sim.js, обмен js/battle-net.js (тот же, что у
// game-server.js и страницы), сжатие — как у сервера (deflateRaw, уровень 4, сообщения больше 256 байт). Игроки — по сценарию: корабль петляет с полной
// тягой, движение 10 раз в секунду, ручной огонь очередями; всё доходит до сервера с задержкой связи. Ничего не пишет.
//   1) задержка — один и тот же бой при разной задержке туда-обратно (--rtt=0,100,300): насколько его ход отличается от боя без задержки, с пересчётом
//      приказов задним числом и без него; --seeds=6 боёв, до --sec=12 с;
//   2) трафик — байт в секунду на страницу в бою из --traffic=2,8,24 кораблей (сжатых; прежний формат — всё состояние 10 раз в секунду — рядом), точность зеркала;
//   3) нагрузка — тяжёлый бой: сколько мс такта (50 мс) берёт бой с пересчётом, рассылкой и сжатием для --watch=8 страниц.
const fs = require('fs'), path = require('path'), vm = require('vm'), zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame(), tbl = G.__tbl; G.performance = performance;
for (const f of ['js/streams.js', 'js/scene3d.js', 'js/battle-sim.js', 'js/battle-net.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var '), G, { filename: f });
const { BattleSim, BatNet } = G, arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; }, nums = s => s.split(',').map(Number);
const star = G.generateGalaxy(1).stars.find(s => { const y = G.generateSystem(s); return y.planets.some(p => p.type === 'asteroid' && p.sectors) && (y.streams || []).length > 3; }), sys = G.generateSystem(star);
const NAMES = BattleSim.WINGS.flat(), DT = 0.05, T0 = 1000, C0 = { x: sys.radius * 0.5, y: 0 };
const zip = o => { const d = Buffer.from(JSON.stringify(o)); return d.length > 256 ? zlib.deflateRawSync(d, { level: 4 }).length + 4 : d.length + 4; };
const rd = v => Math.round(v * 10) / 10, r3 = v => Math.round(v * 1000) / 1000;
// прежний формат рассылки (до battle-net.js): всё состояние каждый раз
function oldMsg(B, from) { return { t: 'bat', star: 1, bid: 1, bt: r3(B.t), rows: B.ships.map(s => [s.id, rd(s.x), rd(s.y), rd(s.vx), rd(s.vy), r3(s.heading), rd(s.h || 0), r3(s.dodge || 0), 0, s.decks.map(d => d.dead ? -1 : rd(d.dmg)), s.shields.map(h => h.dead ? -1 : rd(h.charge)), s.side]),
  ext: B.ships.filter(s => s.ext).map(s => ({ id: s.id, ammo: s.ammo, why: null, hitT: s.hitT ?? null, shotT: s.shotT ?? null, target: s.target ?? null, guns: s.guns.map(g => [g.id, r3(g.ready || 0), g.q == null ? 1 : r3(g.q), g.beam ? 1 : 0, r3(g.aim || 0), g.dead ? 1 : 0, g.mag == null ? null : g.mag, g.burst ? 1 : 0]) })),
  shots: B.shots.map(q => [q.kind, q.tier, rd(q.x), rd(q.y), rd(q.h || 0), rd(q.vx || 0), rd(q.vy || 0), rd(q.vh || 0), rd(q.x0 ?? q.x), rd(q.y0 ?? q.y)]), fx: B.fx.filter(f => f.t >= from), debris: B.debris.map(d => [rd(d.x), rd(d.y), rd(d.h || 0)]), ecm: (B.ecmLinks || []).map(l => [l.from, l.to, l.tier]) }; }
// Путь корабля игрока: полная тяга, курс качается — шаги 0,01 с от начала боя, один на все задержки
function track(e, k, sec) { const a = 20, L = [{ x: e.x, y: e.y, vx: 0, vy: 0, hd: e.heading }], n = Math.ceil((sec + 2) / 0.01);
  for (let i = 1; i <= n; i++) { const p = L[i - 1], t = i * 0.01, hd = e.heading + 1.4 * Math.sin(t * 1.1 + k), vx = p.vx + Math.cos(hd) * a * 0.01, vy = p.vy + Math.sin(hd) * a * 0.01; L.push({ x: p.x + vx * 0.01, y: p.y + vy * 0.01, vx, vy, hd }); }
  return t => L[Math.max(0, Math.min(n, Math.round((t - T0) / 0.01)))]; }
// n кораблей на сторону, players из первых — внешние; rtt — задержка туда-обратно, мс (до сервера — половина, ± пятая часть её); back — пересчёт включён
function run({ n, players, rtt, seed, sec, back = true, watch = 0, meter }) {
  const ships = []; for (let side = 0; side < 2; side++) for (let i = 0; i < n; i++) { const ext = side === 0 && i < players, s = side ? 1 : -1;
    ships.push({ key: side + '_' + i, design: NAMES[(i + seed) % NAMES.length], side, wing: 'w' + side + '_' + Math.floor(i / 3), ext, x: C0.x + s * 220 + (i % 3) * 25 * s, y: C0.y + (i - n / 2) * 30, vx: 0, vy: 0, heading: side ? Math.PI : 0 }); }
  const B = BattleSim.skirmish({ sys, star, tbl, seed: seed * 101 + 7, ships, t0: T0 }), H = BatNet.host(B), P = B.ships.filter(s => s.ext).map((s, k) => ({ id: s.id, k, at: track(ships[k], k, sec), kinT: T0 - 1, ctlT: T0 - 1 }));
  const modes = new Map(P.map(p => [p.id, Object.fromEntries(B.ships[p.id - 1].guns.map(g => [g.id, 'manual']))])), mail = []; let rs = seed * 7919 + 13; const rnd = () => (rs = (rs * 48271) % 2147483647) / 2147483647;
  for (const p of P) BatNet.kin(H, p.id, Object.assign({ h: 0, th: true, ts: T0 }, p.at(T0)));
  const one = rtt / 2000, post = (ts, f) => { const L = mail.length ? mail : null; let due = ts + one * (0.8 + 0.4 * rnd()); f.due = due; mail.push(f); }, V = BatNet.view(T0), M = { z: 0, z0: 0, msgs: 0, err: 0, errN: 0, shotE: 0, shotN: 0, tick: [], fired: [], z0fx: T0 };
  const trace = []; let own = null;
  for (let i = 1; i <= sec / DT; i++) { const T = T0 + i * DT;
    for (const p of P) { if (T - p.kinT >= 0.1 - 1e-6) { p.kinT = T; const k = Object.assign({ h: 0, th: true, ts: T }, p.at(T)); post(T, () => BatNet.kin(H, p.id, k)); }
      const hold = (T - T0 + p.k * 0.7) % 3 < 1.6, aim = hold ? { id: ships.length / 2 + 1 + (p.k + Math.floor((T - T0) / 3)) % n } : null;   // ручной огонь: 1,6 с держит, 1,4 с отпущено
      if (T - p.ctlT >= (hold ? 0.15 : 0.5) - 1e-6 || hold !== p.hold) { p.ctlT = T; p.hold = hold; const m = { mode: modes.get(p.id), prio: [], ghost: false, aim }; post(T, () => BatNet.cmd(H, p.id, 'ctl', m, T)); } }
    // по порядку отправки: соединение порядок сохраняет
    while (mail.length && mail[0].due <= T) { mail.shift()(); if (!back) { H.back = Infinity; } }
    const t0 = performance.now(); BatNet.advance(H, T);
    if (i % 2 === 0) { const msg = BatNet.pack(H, { t: 'bat', star: 1, bid: 1 }), me = P.length ? msg.own(P[0].id) : null, sig = JSON.stringify(me), full = i === 2 ? msg.full() : msg.base, out = me && sig !== own ? Object.assign({ me }, full) : full; own = sig;
      if (watch) for (let w = 0; w < watch; w++) zip(out);
      if (meter) { M.z += zip(out); M.z0 += zip(oldMsg(H.B, M.z0fx)); M.z0fx = H.B.t; M.msgs++; BatNet.read(V, JSON.parse(JSON.stringify(out)));
        for (const s of H.B.ships) { const v = V.B.ships[s.id - 1]; if (!v || v.dead !== !!s.dead && !(H.B.t - (s.deadT || 0) < 0.6)) { M.miss = (M.miss || 0) + 1; continue; } M.err = Math.max(M.err, Math.hypot(v.x - s.x, v.y - s.y)); }
        const on = new Map(BatNet.shotsAt(V, H.B.t).map(q => [q.n, q])); for (const q of H.B.shots) { const v = on.get(q.n); M.shotN++; if (!v) M.lost = (M.lost || 0) + 1; else M[q.kind] = Math.max(M[q.kind] || 0, Math.hypot(v.x - q.x, v.y - q.y)); } M.extra = (M.extra || 0) + on.size - H.B.shots.filter(q => on.has(q.n)).length; } }
    M.tick.push(performance.now() - t0); trace.push(H.B.ships.map(s => [s.x, s.y, s.decks.reduce((a, d) => a + d.dmg, 0)])); if (H.B.over && !mail.length) break; }
  return { H, M, trace, B: H.B, shots: H.B.shotN || 0, shells: H.B.ships.filter(s => s.ext).reduce((a, s) => a + ((s.stats.w || {}).gun_kinetic || { shells: 0 }).shells, 0),
    dealt: H.B.ships.filter(s => s.ext).reduce((a, s) => a + (s.stats.dmgDecks || 0) + (s.stats.dmgShield || 0), 0), taken: H.B.ships.filter(s => s.ext).reduce((a, s) => a + (s.stats.dmgTaken || 0) + (s.stats.shieldAbsorb || 0), 0) }; }
const f = (v, d = 1) => (+v).toFixed(d), pad = (v, n) => String(v).padStart(n), SEC = +arg('sec', 12);
const parts = arg('part', '1,2,3').split(',');
if (parts.includes('1')) { const N = +arg('seeds', 6), sd = Array.from({ length: N }, (_, i) => i + 1);
  console.log('1. ЗАДЕРЖКА: 2 игрока и 2 корабля ИИ против 4, ' + N + ' боёв по ' + SEC + ' с; отличие от того же боя без задержки, средний модуль на бой');
  console.log('туда-обратно, мс | пересчёт | урон игроков | урон по игрокам | снарядов игроков | приказов с опозданием | шагов пересчёта на шаг боя');
  const base = sd.map(seed => run({ n: 4, players: 2, rtt: 0, seed, sec: SEC })), avg = q => base.reduce((a, b) => a + b[q], 0) / N; console.log('без задержки, в среднем: урон игроков ' + f(avg('dealt'), 0) + ', по игрокам ' + f(avg('taken'), 0) + ', снарядов ' + f(avg('shells'), 0));
  for (const rtt of nums(arg('rtt', '100,300,600'))) for (const back of [false, true]) { const R = sd.map(seed => run({ n: 4, players: 2, rtt, seed, sec: SEC, back })), d = q => R.reduce((a, r, i) => a + Math.abs(r[q] - base[i][q]), 0) / N, S = q => R.reduce((a, r) => a + r.H.stat[q], 0);
    console.log(pad(rtt, 16) + ' | ' + pad(back ? 'есть' : 'нет', 8) + ' | ' + pad(f(d('dealt')), 12) + ' | ' + pad(f(d('taken')), 15) + ' | ' + pad(f(d('shells')), 16) + ' | ' + pad(S('late'), 21) + ' | ' + f(S('redo') / Math.max(1, S('steps')), 2)); } }
if (parts.includes('2')) { console.log('2. ТРАФИК на страницу игрока (задержка 300 мс, сжатый), и расхождение зеркала страницы с боем сервера');
  console.log('кораблей | прежний, КБ/с | события, КБ/с | кбит/с | место кораблей, ед. | снаряд / импульс / ракета, ед. | нет у страницы / лишних выстрелов из всех');
  for (const n of nums(arg('traffic', '2,8,24'))) { const { M } = run({ n: n / 2, players: Math.min(2, n / 2), rtt: 300, seed: 3, sec: 30, meter: true }), s = M.msgs / 10;
    console.log(pad(n, 8) + ' | ' + pad(f(M.z0 / s / 1024), 13) + ' | ' + pad(f(M.z / s / 1024), 13) + ' | ' + pad(f(M.z / s * 8 / 1000, 0), 6) + ' | ' + pad(f(M.err, 2), 19) + ' | ' + f(M.shell || 0, 2) + ' / ' + f(M.pulse || 0, 2) + ' / ' + f(M.missile || 0, 2) + ' | ' + (M.lost || 0) + ' / ' + (M.extra || 0) + ' из ' + M.shotN + (M.miss ? '; кораблей с другим состоянием ' + M.miss : '')); } }
if (parts.includes('3')) { const w = +arg('watch', 8); console.log('3. НАГРУЗКА: такт боя 50 мс — шаги, пересчёт (задержка 300 мс, 4 игрока), рассылка со сжатием на ' + w + ' страниц');
  console.log('кораблей | такт, мс: средний / 95 % / макс | доля ядра ЦП | боёв на ядро | шагов пересчёта на шаг боя | глубже всего, шагов');
  for (const n of nums(arg('load', '4,12,24,48,72'))) { const { M, H } = run({ n: n / 2, players: Math.min(4, n / 2), rtt: 300, seed: 3, sec: 30, watch: w }), L = M.tick.slice().sort((a, b) => a - b), avg = L.reduce((a, v) => a + v, 0) / L.length;
    console.log(pad(n, 8) + ' | ' + pad(f(avg), 6) + ' / ' + pad(f(L[Math.floor(L.length * 0.95)]), 5) + ' / ' + pad(f(L[L.length - 1]), 5) + '          | ' + pad(f(avg / 50 * 100, 0), 9) + ' % | ' + pad(Math.floor(50 / avg), 12) + ' | ' + pad(f(H.stat.redo / Math.max(1, H.stat.steps), 2), 26) + ' | ' + H.stat.maxBack); } }
