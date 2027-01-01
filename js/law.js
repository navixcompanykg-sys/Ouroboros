// ЗАКОН И РАЗБОЙ (слова пользователя 2026-12-31, План «Вольные корабли»; ТЗ §8.45): патрули колоний, погоня и арест, требования пирата игроку и игрока —
// кораблям и колониям, найм автобота, задания «уничтожить пирата» и «охрана системы», бои кораблей мира. Ядро игры, без экрана: один код у страницы,
// сервера и прогона; шаг — Law.beat из такта NPC (Npc.beatAt, перед автоботами). Состояние — World.law() (общий мир):
//   crimes   { id, t, owner, sid, name, star, kind: pay | drop | kill, sum, goods, val, victim, by: [хозяева патрулей, видевших разбой], state, plan, meet };
//   asks     { id, kind: demand | law, from, sid, name, to, toSid, star, t, until, D, val, crime, state: wait | flee | attack | fight | done, res };
//   missions { id, kind: kill | guard, star, col, target: { owner, sid, name, design }, price, by, sid, t0, until };
//   fights   { id, star, t, a, b: [{ o: хозяин, id: корабль }], kind, live, crime } — бой, который идёт на экране (расчётный кончается сразу).
// Сила, шанс боя, решение жертвы — функции автобота (Npc.Free): второй мерки нет. Числа, помеченные ДОПУЩЕНИЕМ, пользователь не задавал.
const Law = (() => {
  const DAY = 86400000, HOUR = 3600000, MIN = 60000;
  const STAY_MS = HOUR, HIDE_MS = HOUR, ARREST_MS = DAY, TASK_MS = 30 * MIN;       // укрытие, арест, задания — слова пользователя; стоянка патруля — ДОПУЩЕНИЕ: перелёт ест десятую бака, при 10 минутах бака хватало на полтора часа
  const ASK_MIN = 60, ASK_MAX = 600, ATTACK_WAIT = 20000, FIGHT_MAX = 15 * MIN;        // ДОПУЩЕНИЯ: время на ответ — подлёт пирата в этих пределах, секунд
  const KILL_K = 0.01, KILL_STEP = 0.5, GUARD_K = 0.005, HIRE_K = 1.1;                                 // 1 % и 0,5 % цены корабля — слова пользователя; найм «больше суточного заработка» — на 10 % (ДОПУЩЕНИЕ)
  const F = () => Npc.Free, S = () => World.law(), nid = () => (S().n = (S().n || 0) + 1);
  const human = o => Colony.isHuman(o);
  const ships = m => Npc.battleShips(m);
  const find = (o, id) => ships('any').find(x => x.ship.id === id && x.owner === o) || null;
  const purse = o => o === World.me() ? World.purse() : human(o) ? (World.purseOf ? World.purseOf(o) : null) : Npc.ownerPurse(o);
  const online = o => (Law.onlineHook ? Law.onlineHook(o) : true);
  const starName = i => (World.galaxy().stars[i] || {}).name || '—';
  const colBy = o => World.npcList().find(e => e.col && Colony.colOwner(e.col) === o) || null;
  const colAt = star => World.npcList().filter(e => e.star === star && e.col);
  const who = o => human(o) ? 'игрок ' + ((World.playerName && World.playerName(o)) || '') : /^free:/.test(o) ? 'вольный #' + o.slice(5) : /^pirate:/.test(o) ? 'пиратская станция' : /^trader:/.test(o) ? 'торговец' : 'колония ' + World.npcTitle(o);
  const priceMemo = new Map();
  function shipPrice(design) { let v = priceMemo.get(design); if (v == null) { const d = findDesign(design); v = d ? Math.round(valueOfComps(shipCost(null, d))) : 0; priceMemo.set(design, v); } return v; }
  // сборка корабля: игрок в сетевой игре — из ЕГО библиотеки (playerFleets отдаёт designs)
  function designOf(x) {
    if (human(x.owner) && x.owner !== World.me()) { const P = World.playerFleets().find(p => p.owner === x.owner), L = P && P.designs; if (L) { try { const d = (typeof L === 'string' ? JSON.parse(L) : L).find(q => q.name === x.ship.design); if (d) return d; } catch (_) { /* своей библиотеки нет */ } } }
    return shipDesign(x.ship);
  }
  const TBL = () => (typeof partsTable === 'function' ? partsTable() : null);
  function accOf(tbl, ship) { if (ship.base) return 0; try { const st = Ship.stats(tbl || TBL(), ship); return (Ship.loaded(st, Ship.cargoK(tbl || TBL(), ship, st)) || {}).accel || 0; } catch (_) { return 0; } }
  const pow = x => F().powOf(designOf(x), x.ship.deckDead);

  // ---------- где корабль ----------
  const sysT = now => (now - SYS_EPOCH) / 1000;
  const bodyAt = (star, i, now) => { const sys = Npc.sysOf(star), b = i != null ? sysBody(sys, i) : null; return b ? bodyPos(sys, b, sysT(now)) : null; };
  function whereOf(x, now) {
    const J = x.bot ? x.bot.job : null;
    if (J && J.kind === 'fly' && !x.ship.leg) return { fly: true, from: J.from, to: J.to, k: Math.max(0, Math.min(1, (now - J.t0) / Math.max(1, J.until - J.t0))) };
    return Routes.where(x.ship, now);
  }
  // место в системе star: { x, y } или null — корабля там нет (другая звезда, межзвёздный перелёт)
  function posOf(x, star, now) {
    const w = whereOf(x, now);
    if (!w.fly) return w.star === star ? bodyAt(star, w.planet, now) || (x.ship.space && x.ship.space.star === star ? { x: x.ship.space.x, y: x.ship.space.y } : { x: 0, y: 0 }) : null;
    if (w.from.star !== star || w.to.star !== star) return null;
    const a = bodyAt(star, w.from.planet, now) || { x: 0, y: 0 }, b = bodyAt(star, w.to.planet, now) || { x: 0, y: 0 };
    return { x: a.x + (b.x - a.x) * w.k, y: a.y + (b.y - a.y) * w.k };
  }
  const radarOf = x => { const L = designPlaced(designOf(x)).filter(m => m.key === 'radar').map(m => m.tier); return L.length ? radarRange(Math.max(...L)) : 0; };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  // подлёт: разгон до середины и торможение, с; в пределах ASK_MIN…ASK_MAX
  const nearSec = (a, b, acc) => Math.max(ASK_MIN, Math.min(ASK_MAX, a && b && acc > 0 ? 2 * Math.sqrt(dist(a, b) / acc) : ASK_MIN * 2));

  // ---------- патрули ----------
  // Патруль — военный корабль флота колонии NPC (охрана, оборона) или нанятый ею автобот; несёт службу в своей системе.
  function patrols(star, owner, now) {
    return ships().filter(x => x.ship.star === star && (owner == null || (x.bot && x.bot.hire ? x.bot.hire.by : x.owner) === owner) && !x.ship.towedBy
      && (x.bot ? x.bot.hire && !human(x.bot.hire.by) && !x.bot.arrest : /^npc:/.test(x.owner) && militaryRole(shipRole(x.ship))) && posOf(x, star, now));
  }
  const patrolOwner = x => (x.bot && x.bot.hire ? x.bot.hire.by : x.owner);
  // РЭБ беглеца: модуль 1 ур. глушит один двигатель вдвое, цели — по кругу; скорость погони — лучший из преследователей после глушения
  function chaseAcc(tbl, P, ecm) { const A = P.map(x => accOf(tbl, x.ship)).sort((a, b) => b - a); for (let i = 0; i < ecm && A.length; i++) A[i % A.length] *= 0.5; return A.length ? Math.max(...A) : 0; }
  // РЭБ ПАТРУЛЯ — та же мера, что в бою (battle-sim.js ecmStep): модуль 1 ур. в половине своего радара от беглеца режет тягу одного его двигателя вдвое
  function jamOf(P, x, p, star, now) {
    const E = designPlaced(designOf(x)).filter(m => m.key === 'engine').length; if (!E || !p) return 1;
    const n = P.reduce((a, g) => { const k = F().ecm1(designOf(g)), q = k ? posOf(g, star, now) : null; return a + (q && dist(q, p) <= radarOf(g) / 2 ? k : 0); }, 0);
    let s = 0; for (let i = 0; i < E; i++) s += Math.pow(0.5, Math.floor(n / E) + (i < n % E ? 1 : 0)); return s / E;
  }
  // чем рискует автобот в этой системе: патрули в ЕГО радаре
  function risk(tbl, b, now) {
    const me = { ship: b.ship, owner: 'free:' + b.id, bot: b }, p = posOf(me, b.ship.star, now), R = radarOf(me); if (!p) return { V: 0, acc: 0, jam: 1 };
    const P = patrols(b.ship.star, null, now).filter(x => dist(posOf(x, b.ship.star, now), p) <= R);
    return { V: P.reduce((a, x) => a + pow(x), 0), acc: chaseAcc(tbl, P, F().ecm1(findDesign(b.ship.design))), jam: jamOf(P, me, p, b.ship.star, now) };
  }
  // ОБЛЁТ (слово пользователя: «военные корабли патрулируют систему между планетами и станциями»): тела системы с постройками и станциями по кругу, стоянка
  // STAY_MS; дома — пища, топливо, ремонт со склада колонии. Топлива или пищи нет — стоит дома.
  function posts(star) {
    const out = new Set(); for (const o of Npc.ownedAt(star)) out.add(o.planet);
    for (const t of World.traderList()) if (t.station && t.station.star === star) out.add(t.station.planet);
    return [...out];
  }
  function patrolStep(tbl, e, now) {
    const col = e.col, me = Colony.colOwner(col), home = s => s.star === e.star && s.planet === e.planet;
    for (const s of col.fleet || []) {
      if (s.dead || s.route || s.towedBy || !militaryRole(shipRole(s))) continue;
      if (s.leg) { if (now < s.leg.t1) continue; Object.assign(s, { star: s.leg.to.star, planet: s.leg.to.planet, landed: true, at: Math.max(s.at || 0, s.leg.t1) }); delete s.leg; s.postAt = now; }
      if (engaged(s.id, me)) continue;
      if (home(s)) { Ship.advance(tbl, s, null, now); if (Ship.lifeShare(tbl, s, Ship.stats(tbl, s)) < 0.5) Ship.recharge(tbl, s, col); if (shipFuel(s) < 0.6) Ship.refuel(s, col); }
      else if (s.landed) Ship.advance(tbl, s, null, now);
      if (s.dead || Ship.sosOf(s) || s.star !== e.star || s.planet == null) continue;
      if (!s.landed) s.landed = true;
      if (now < (s.postAt || (s.postAt = now)) + STAY_MS) continue;
      const P = posts(e.star), i = P.indexOf(s.planet); let to = P[(i + 1) % P.length];
      if (shipFuel(s) < 0.35 || Ship.lifeShare(tbl, s, Ship.stats(tbl, s)) < 0.35) to = e.planet;
      if (to == null || to === s.planet) { s.postAt = now; continue; }
      const h = Routes.hop(s, { star: e.star, planet: to }); if (!h || !isFinite(h.sec) || h.fuel > shipFuel(s)) { s.postAt = now; continue; }
      const from = { star: s.star, planet: s.planet }, sec = Routes.hopGo(s, { star: e.star, planet: to }, now);
      F().stat('patrolLeg'); s.leg = { from, to: { star: e.star, planet: to }, t0: now, t1: now + (isFinite(sec) ? Math.max(1, sec) : 1) * 1000 };
    }
  }

  // ---------- преступления ----------
  function crime(tbl, c, now) {
    const x = Object.assign({ id: nid(), t: now, state: 'open', by: [] }, c), L = S().crimes; L.push(x); if (L.length > 300) L.splice(0, L.length - 300);
    // НАГРАДА ЗА ГОЛОВУ РАСТЁТ С КАЖДЫМ ГРАБЕЖОМ (слово пользователя 2027-01-02): открытое задание «уничтожить» на этого грабителя — + KILL_STEP начальной
    // награды за каждый новый разбой (ДОПУЩЕНИЕ)
    if (c.kind !== 'threat') for (const m of S().missions || []) if (m.kind === 'kill' && !m.res && m.target.owner === c.owner && m.target.sid === c.sid) { m.base = m.base || m.price; m.price = Math.round(m.price + m.base * KILL_STEP); m.n = (m.n || 1) + 1; }
    witness(x, now); F().stat('crime'); if (x.by.length) F().stat('seen');
    return x;
  }
  // «Событие в радаре патруля»: видел хоть один патруль — хозяин патруля разыскивает грабителя сутки
  function witness(c, now) {
    const x = find(c.owner, c.sid), p = x && !human(c.owner) ? posOf(x, c.star, now) : x && c.at ? c.at : x ? posOf(x, c.star, now) : null; if (!p) return;
    for (const g of patrols(c.star, null, now)) { const o = patrolOwner(g); if (c.by.includes(o) || patrolOwner(g) === c.owner) continue;
      if (dist(posOf(g, c.star, now), p) <= radarOf(g)) { c.by.push(o); const e = colBy(o); if (e) Colony.note(e.col, 'Патруль видел разбой: ' + c.name + ' ограбил — ' + who(c.victim)); } }
  }
  const openCrime = c => c.state === 'open' || c.state === 'chase';
  // что должен отдать: деньги вдвойне, награбленное — выбросить и уплатить 50 % его цены (слова пользователя)
  const dueOf = c => Math.round(2 * (c.sum || 0) + 0.5 * (c.val || 0));
  function repay(c, now) {
    const x = find(c.owner, c.sid), P = purse(c.owner), V = purse(c.victim), due = dueOf(c); if (!x || !P || P.get() < due) return false;
    P.set(P.get() - due); if (V) V.set(V.get() + due);
    const C = x.ship.cargo || {}, g = {}; for (const k in c.goods || {}) { const q = Math.min(Math.floor(C[k] || 0), c.goods[k]); if (q >= 1) { g[k] = q; C[k] -= q; if (!(C[k] > 1e-9)) delete C[k]; } }
    if (Object.keys(g).length) World.lootAdd({ goods: g, star: c.star, planet: x.ship.planet != null ? x.ship.planet : 0, t: now });
    c.state = 'paid'; c.done = now; F().stat('repaid'); F().stat('repaidSum', due); return true;
  }

  // ---------- погоня ----------
  function hidden(x, now) { return !!(x.bot && x.bot.hide && now < (x.bot.hide.until || Infinity)) || !!x.ship.arrest || !!(x.bot && x.bot.arrest) || (human(x.owner) && (x.ship.landed || x.ship.sleep)); }
  // взлетели: погоня, требование и бой идут в космосе — корабли видны и доступны для боя
  const lift = (...L) => { for (const x of L) if (x && !human(x.owner) && !x.ship.leg) x.ship.landed = false; };
  // ПОГОНЯ В МОМЕНТ РАЗБОЯ (слово пользователя 2027-01-01 «вноси»): автобот грабит и улетает за один свой шаг, к следующему такту его в системе нет. Зовёт
  // Free.step сразу после разбоя; ответ — true: кораблю не до своих дел (сбит, бой, погоня, бегство, арест).
  function pursue(tbl, b, now) {
    const o = 'free:' + b.id, L = S().crimes.filter(c => c.owner === o && c.sid === b.ship.id && c.t === now && c.by.length); if (L.length) chaseStep(tbl, now, L);
    return !!(b.ship.dead || b.hide || b.arrest || (b.hold || 0) > now || engaged(b.ship.id, o));
  }
  // дальность огня корабля: самое дальнее из уцелевших орудий
  const reachOf = x => { const G = new Set(x.ship.deckDead || []); return designPlaced(designOf(x)).reduce((a, m) => /^gun_/.test(m.key) && !G.has(m.deck[0] + ':' + m.deck[1]) ? Math.max(a, gunRange(m.key, m.tier)) : a, 0); };
  function chaseStep(tbl, now, only) {
    for (const c of only || S().crimes) {
      if (!openCrime(c)) continue;
      const x = find(c.owner, c.sid);
      if (!x || x.ship.dead) { c.state = 'dead'; c.done = now; continue; }
      if (now - c.t > DAY) { c.state = 'old'; c.done = now; continue; }
      if (c.state === 'chase') { if (now >= c.meet) meet(tbl, c, x, now); continue; }
      if (!c.by.length || (c.rest || 0) > now || hidden(x, now) || engaged(c.sid, c.owner)) continue;
      const p = posOf(x, c.star, now); if (!p) continue;
      if (human(c.owner) && S().asks.some(a => a.to === c.owner && a.toSid === c.sid && a.state !== 'done')) continue;
      for (const o of c.by) {
        const G = patrols(c.star, o, now).filter(g => !engaged(g.ship.id, g.owner)); if (!G.some(g => dist(posOf(g, c.star, now), p) <= radarOf(g))) continue;
        const sec = Math.min(...G.map(g => nearSec(posOf(g, c.star, now), p, accOf(tbl, g.ship))));
        c.hunt = o; c.guards = G.map(g => ({ o: g.owner, id: g.ship.id })); F().stat('chase');
        const e = colBy(o); if (e) Colony.note(e.col, 'Погоня: ' + G.length + ' корабл. за «' + c.name + '»');
        if (human(c.owner) && online(c.owner)) { lift(...G); c.rest = now + sec * 1000 + 10 * MIN; ask({ kind: 'law', from: G[0].owner, sid: G[0].ship.id, name: 'Патруль — ' + who(o), to: c.owner, toSid: c.sid, star: c.star, D: dueOf(c), val: c.val || 0, crime: c.id }, now, sec); break; }
        plan(tbl, c, x, G, now, sec); break;
      }
    }
  }
  // РЕШЕНИЕ ПИРАТА (слово пользователя: «пират оценивает риски — бой или бегство»): шанс не ниже BOLD — бой; быстрее погони с учётом своей РЭБ — бежит; есть чем
  // откупиться — платит; иначе — арест
  function plan(tbl, c, x, G, now, sec) {
    const d = designOf(x), A = shelterPow(x) + pow(x), V = G.reduce((a, g) => a + pow(g), 0), P = purse(c.owner);
    const act = F().chance(A, V) >= F().BOLD ? 'fight' : accOf(tbl, x.ship) * jamOf(G, x, posOf(x, c.star, now), c.star, now) > chaseAcc(tbl, G, F().ecm1(d)) ? 'flee' : P && P.get() >= dueOf(c) ? 'repay' : 'arrest';
    c.plan = act; F().stat('plan_' + act); lift(x, ...G);
    // БЕЖИТ ПОД ОГНЁМ (слово пользователя 2027-01-01 «вноси»): патрули, у которых он в дальности орудий, стреляют — бой вместо бегства; вне дальности — уходит
    if (act === 'flee' && x.bot) { const p = posOf(x, c.star, now), fire = G.filter(g => { const q = posOf(g, c.star, now); return p && q && dist(p, q) <= reachOf(g); });
      if (fire.length) { F().stat('fleeFire'); battle(tbl, { star: c.star, a: fire.map(g => ({ o: g.owner, id: g.ship.id })), b: [{ o: x.owner, id: x.ship.id }], kind: 'law', crime: c.id }, now); return; } }
    if (act === 'flee') { if (x.bot) flee(tbl, x, c, now); else c.rest = now + HOUR; return; }
    c.state = 'chase'; c.meet = now + sec * 1000; if (x.bot) x.bot.hold = c.meet + 1000;
  }
  const shelterPow = x => { const B = x.bot ? F().atBase(x.ship) : null; return B ? F().powOf(shipDesign(F().baseShip(B)), F().baseShip(B).deckDead) : 0; };   // у своей станции её орудия — за него
  function meet(tbl, c, x, now) {
    c.state = 'open';
    if (!posOf(x, c.star, now)) { F().stat('lostTrack'); return; }                           // успел уйти из системы — розыск остаётся
    const G = (c.guards || []).map(g => find(g.o, g.id)).filter(g => g && !g.ship.dead); if (!G.length) return;
    if (c.plan === 'repay' && repay(c, now)) { if (x.bot) x.bot.log = 'откупился от патруля'; return; }
    if (c.plan === 'fight') { battle(tbl, { star: c.star, a: G.map(g => ({ o: g.owner, id: g.ship.id })), b: [{ o: x.owner, id: x.ship.id }], kind: 'law', crime: c.id }, now); return; }
    arrest(tbl, c, x, now);
  }
  // БЕГСТВО (слово пользователя: «бегущий автобот прячется на планете или в другой системе на час» и «отсидеться на пиратской станции»): ближайшая база в
  // радиусе перелёта, иначе соседняя система, иначе другая планета здесь же
  function flee(tbl, x, c, now) {
    const b = x.bot; F().stat('escape'); if (!b) return;
    const B = F().nearBase(b.ship), near = F().nearStars(b.ship.star).filter(s => s !== b.ship.star), G = World.galaxy().stars, a = G[b.ship.star], go = [];
    if (B && Math.hypot(G[B.star].x - a.x, G[B.star].y - a.y) <= 6) go.push({ star: B.star, planet: B.planet, why: 'бежит на пиратскую станцию' });   // 6 кпк — ДОПУЩЕНИЕ
    for (const s of near.concat([b.ship.star])) { const p = (Npc.sysOf(s).planets || []).find(p => (PLANET_TYPES[p.type] || {}).landable && !(s === b.ship.star && p.index === b.ship.planet)); if (p) go.push({ star: s, planet: p.index, why: 'бежит от патруля' }); }
    for (const t of go) { if (b.job && b.job.kind === 'fly') b.ship.planet = b.job.to.star === b.ship.star ? b.job.to.planet : b.ship.planet;
      Npc.flyTo(tbl, b, { star: t.star, planet: t.planet }, now, t.why); if (b.job && b.job.kind === 'fly') { b.hide = { until: b.job.until + HIDE_MS }; b.log = t.why; delete b.quest; return; } }
    b.hide = { until: now + HIDE_MS };                                                        // лететь некуда — залёг, где стоит
  }

  // ---------- арест ----------
  // «Арестант сутки работает на колонию с минимальной оплатой»: корабль сажают на планету колонии, шахтёры копают её незастроенные гексы, добытое — на склад
  // колонии; плата за такт — содержание автобота (UPKEEP), но не больше ценности сданного. У игрока так же; последний корабль — поражение (reply).
  function arrest(tbl, c, x, now) {
    const e = colBy(c.hunt); if (!e) return false; c.state = 'arrest'; c.done = now; F().stat('arrest');
    const A = { star: e.star, planet: e.planet, col: Colony.colOwner(e.col), until: now + ARREST_MS, tick: Colony.tickAt(now), crime: c.id };
    if (x.bot) { x.bot.arrest = A; x.bot.job = { kind: 'wait', until: now, why: 'под арестом' }; x.bot.log = 'арестован: ' + who(A.col); delete x.bot.quest; delete x.bot.hide; }
    else x.ship.arrest = A;
    for (const k of ['route', 'task', 'leg', 'mine']) if (x.ship[k]) delete x.ship[k];
    Object.assign(x.ship, { star: e.star, planet: e.planet, landed: true });
    Colony.note(e.col, 'Арестован «' + c.name + '»: сутки работает на колонию'); return true;
  }
  function prison(tbl, ship, A, P, surfaceOf, now) {
    const T = Colony.tickAt(now); if (T <= A.tick) return; const n = Math.min(6, T - A.tick); A.tick = T;
    const e = colBy(A.col), surf = e && surfaceOf(A.star, A.planet); if (!e || !surf || !Ship.hasMiner(ship)) return;
    const col = e.col, own = ship.owner, had = Object.assign({}, ship.cargo), dk = Ship.drillKey(1), need = Ship.miners(ship).length * n; let val = 0;
    ship.owner = A.col; ship.cargo = { [dk]: Math.min(need, Math.floor((col.comp || {})[dk] || 0) + (had[dk] || 0)) };
    try {
      const H = (surf.hexes || []).filter(h => !h.deck && !h.field && !Colony.hexBuilt(A.star, A.planet, h)).map(h => ({ h, v: F().goodsVal(h.res || {}) })).sort((a, b) => b.v - a.v);
      for (const x of H) { const r = Ship.harvest(tbl, ship, x.h, A.star, A.planet, now, true); if (r && r.err && /шахтёры корабля уже|нет буров|трюм полон/.test(r.err)) break; }
      const used = Math.max(0, Math.min(need, Math.floor((col.comp || {})[dk] || 0) + (had[dk] || 0)) - (ship.cargo[dk] || 0));
      const fromCol = Math.min(used, Math.floor((col.comp || {})[dk] || 0)); if (fromCol) col.comp[dk] -= fromCol; if (used > fromCol) { had[dk] -= used - fromCol; if (!(had[dk] > 0)) delete had[dk]; }
      for (const k in ship.cargo) if (k !== dk && ship.cargo[k] > 0) { Colony.store(col, k, ship.cargo[k]); val += F().goodsVal({ [k]: ship.cargo[k] }); }
    } finally { ship.cargo = had; if (own === undefined) delete ship.owner; else ship.owner = own; }
    const pay = Math.min(F().UPKEEP * n, Math.floor(val), Math.floor(col.crypto || 0)); if (pay > 0 && P) { col.crypto -= pay; P.set(P.get() + pay); }
    A.val = (A.val || 0) + Math.round(val); A.paid = (A.paid || 0) + pay;
  }
  const arrested = (ship, now = Date.now()) => ship && ship.arrest && now < ship.arrest.until ? ship.arrest : null;

  // ---------- бой ----------
  // o = { star, a, b: [{ o, id }], kind: rob | law | demand, crime }. Игрок смотрит на систему — бой ведёт боевое ядро (Law.liveHook ставит экран системы или
  // сервер; итог — Law.fought); никого нет — расчёт: шанс по сумме сил, проигравшие сбиты, в выигравшей группе (не одиночке) каждый гибнет с половиной шанса врага.
  function battle(tbl, o, now) {
    const f = Object.assign({ id: nid(), t: now }, o), who_ = L => L.map(r => find(r.o, r.id)).filter(x => x && !x.ship.dead);
    // у пиратской станции — её орудия: на стороне автобота
    for (const L of [f.a, f.b]) for (const r of L.slice()) { const x = find(r.o, r.id), B = x && x.bot && !(x.bot.job && x.bot.job.kind === 'fly') ? F().atBase(x.ship) : null; if (B && !L.some(q => q.o === B.id)) L.push({ o: B.id, id: F().baseShip(B).id }); }
    if (!who_(f.a).length || !who_(f.b).length) return null;
    f.live = false; let took = false; lift(...who_(f.a), ...who_(f.b)); if (Law.liveHook) try { took = !!Law.liveHook(f, who_(f.a), who_(f.b)); } catch (e) { console.error('бой закона', e); }
    if (took) { f.live = true; S().fights.push(f); return f; }
    return calc(tbl, f, now);
  }
  // записи боевого ядра для боя кораблей мира: стороны 0 и 1, места — по общему времени; стоят вплотную — расходятся на 6 а. е. (ДОПУЩЕНИЕ), станция — на месте
  function entries(f, A, B, now) {
    const P = L => L.map(x => ({ x, p: posOf(x, f.star, now) })).filter(q => q.p), a = P(A), b = P(B); if (!a.length || !b.length) return null;
    const c = (b.find(q => q.x.base) || b[0]).p, gap = 6 * gunRangeUnit(), d0 = dist(a[0].p, c), u = d0 > 1e-6 ? { x: (a[0].p.x - c.x) / d0, y: (a[0].p.y - c.y) / d0 } : { x: 1, y: 0 };
    const near = d0 < gap, fixed = a.some(q => q.x.base), put = (q, i, side) => { const m = side === (fixed ? 1 : 0) && near && !q.x.base ? gap * (fixed ? -1 : 1) : 0;
      const X = q.p.x + u.x * m - u.y * i * 0.5, Y = q.p.y + u.y * m + u.x * i * 0.5;
      return { key: 'n' + q.x.ship.id, design: designOf(q.x).name, side, wing: String(q.x.owner), x: X, y: Y, vx: 0, vy: 0, heading: side ? Math.atan2(u.y, u.x) : Math.atan2(-u.y, -u.x), deckDmg: q.x.ship.deckDmg || {}, ...(q.x.ship.base ? { body: q.x.ship.planet, sysT: sysClock() } : {}) }; };   // боезапас — штатный, как у всех кораблей мира в бою
    return a.map((q, i) => put(q, i, 0)).concat(b.map((q, i) => put(q, i, 1)));
  }
  function calc(tbl, f, now) {
    const G = [f.a, f.b].map(L => L.map(r => find(r.o, r.id)).filter(x => x && !x.ship.dead)), P = G.map(L => L.reduce((a, x) => a + pow(x), 0));
    if (!G[0].length || !G[1].length) return settle(tbl, f, G[0].length ? 0 : G[1].length ? 1 : null, now);
    const p = F().chance(P[0], P[1]), w = Math.random() < p ? 0 : 1, q = (w ? p : 1 - p) / 2; F().stat('calcFight');
    for (const x of G[1 - w]) die(x, f, 'сбит в бою: ' + who(G[w][0].owner), now);
    if (G[w].length > 1) { let left = G[w].length; for (const x of G[w]) if (left > 1 && Math.random() < q) { die(x, f, 'погиб в бою с ' + who(G[1 - w][0].owner), now); left--; } }
    // ПОБЕДИТЕЛЬ НЕ ЦЕЛ (слово пользователя 2027-01-01: «после повреждений в бою они летят на станцию для ремонта»): уцелевшие корабли мира теряют долю остатка прочности
    // каждой палубы, равную шансу врага (ДОПУЩЕНИЕ), — чем ближе силы, тем больше урон; палубы от этого не гибнут
    for (const x of G[w]) if (!x.ship.dead && !human(x.owner)) { const M = x.ship.deckDmg = x.ship.deckDmg || {}; for (const d of Colony.deckDurs(x.ship)) if (d.dur > 0) { const was = Math.min(d.dur, M[d.key] || 0); M[d.key] = was + (d.dur - was) * 2 * q; } }
    return settle(tbl, f, w, now);
  }
  function die(x, f, why, now) {
    const p = posOf(x, f.star, now) || { x: 0, y: 0 }; if (x.ship.arrest) delete x.ship.arrest;
    const v = F().goodsVal(x.ship.cargo || {}), r = Ship.wreckOut(x.ship, f.star, p.x, p.y, 0, now);
    Object.assign(x.ship, { dead: true, deadAt: now, deadWhy: why, sos: null }); World.countDown(x.ship, x.owner); f.dead = (f.dead || []).concat([{ o: x.owner, id: x.ship.id, val: Math.round(v), goods: r.goods }]);
    if (human(x.owner) && Core.emit) Core.emit('shipAlert', { ship: x.ship, id: 'wreck', text: 'Корабль ' + (x.ship.name || x.ship.design) + ' погиб: ' + why, kind: 'bad' });
  }
  // итог живого боя: win — 0 / 1 / null (разошлись); гибель уже записана в корабли
  function fought(tbl, id, win, dead, now = Date.now()) {
    const L = S().fights, i = L.findIndex(f => f.id === id); if (i < 0) return; const f = L[i]; L.splice(i, 1); f.dead = dead || []; settle(tbl || TBL(), f, win, now); }
  function settle(tbl, f, win, now) {
    f.win = win; const all = f.a.concat(f.b), lost = r => (f.dead || []).some(d => d.o === r.o && d.id === r.id);
    if (f.kind === 'rob') { const b = World.freeList().find(z => 'free:' + z.id === f.a[0].o), v = f.b[0], d = (f.dead || []).find(q => q.o === v.o && q.id === v.id);
      if (win === 0) F().stat('botWon'); else if (win === 1) F().stat('botLost');
      if (d && b) { F().stat('kills'); b.kills = (b.kills || 0) + 1; b.log = 'сбил ' + who(v.o); crime(tbl, { owner: f.a[0].o, sid: f.a[0].id, name: F().name(b), star: f.star, kind: 'kill', sum: 0, goods: d.goods, val: d.val || 0, victim: v.o }, now); } }
    if (f.kind === 'law') { const c = S().crimes.find(q => q.id === f.crime);
      if (c && win === 0) { c.state = 'dead'; c.done = now; F().stat('lawWon'); }
      if (win === 1) F().stat('lawLost');
      for (const r of f.a) if (lost(r)) { const k = f.b[0], x = find(k.o, k.id); crime(tbl, { owner: k.o, sid: k.id, name: x && x.bot ? F().name(x.bot) : who(k.o), star: f.star, kind: 'kill', sum: 0, goods: {}, val: 0, victim: r.o }, now); } }
    for (const r of all) { const x = find(r.o, r.id); if (x && x.bot) x.bot.hold = now; }
    return f;
  }
  // живой бой пишет итог здесь: прочность палуб, гибель, остов. L — [{ x: запись корабля, s: корабль боя }]; ответ — погибшие для fought
  function writeBack(L, star, now, why) {
    const out = [];
    for (const { x, s } of L) { const sh = x.ship, M = sh.deckDmg = sh.deckDmg || {}; for (const d of s.decks) if (d.dmg > 0) M[d.key] = d.dmg;
      const dd = s.decks.filter(d => d.dead).map(d => d.key); if (dd.length) sh.deckDead = dd;
      if (s.dead && !sh.dead) { const val = Math.round(F().goodsVal(sh.cargo || {})); Object.assign(sh, { dead: true, deadAt: now, deadWhy: why, sos: null }); World.countDown(sh, x.owner); const r = Ship.wreckOut(sh, star, s.x, s.y, s.heading, now); out.push({ o: x.owner, id: sh.id, val, goods: r.goods }); } }
    return out;
  }
  // ИГРОК СБИЛ КОРАБЛЬ КОЛОНИИ ИЛИ ТОРГОВЦА, не защищаясь, — преступление: видел патруль — погоня. Сбить пирата преступлением не считается.
  function killedBy(owner, sid, star, dead, now = Date.now()) {
    for (const d of dead || []) if (/^(npc|trader):/.test(d.o) && !S().asks.some(a => a.to === owner && a.from === d.o && a.kind === 'law'))
      crime(TBL(), { owner, sid, name: who(owner), star, kind: 'kill', sum: 0, goods: d.goods || {}, val: d.val || 0, victim: d.o }, now);
    return true;
  }
  // корабль занят боем, погоней или требованием
  function engaged(id, owner) {
    const L = S(); if (L.fights.some(f => f.a.concat(f.b).some(r => r.id === id && (owner == null || r.o === owner)))) return true;
    if (L.crimes.some(c => c.state === 'chase' && (c.sid === id || (c.guards || []).some(g => g.id === id && (owner == null || g.o === owner))))) return true;
    return L.asks.some(a => a.state !== 'done' && a.sid === id && (owner == null || a.from === owner));
  }

  // ---------- требования игроку ----------
  const canAsk = x => online(x.owner) ? !S().asks.some(a => a.to === x.owner && a.toSid === x.ship.id && a.state !== 'done') : true;
  function ask(a, now, sec) { const q = Object.assign({ id: nid(), t: now, state: 'wait', until: now + Math.max(ASK_MIN, Math.min(ASK_MAX, sec)) * 1000 }, a); S().asks.push(q); return q; }
  function askShip(tbl, b, x, D, val, now) {
    const me = { ship: b.ship, owner: 'free:' + b.id, bot: b }, sec = nearSec(posOf(me, b.ship.star, now), posOf(x, b.ship.star, now), accOf(tbl, b.ship));
    const q = ask({ kind: 'demand', from: me.owner, sid: b.ship.id, name: F().name(b), to: x.owner, toSid: x.ship.id, star: b.ship.star, D, val: Math.round(val) }, now, sec); b.hold = q.until + 2000; lift(me); F().stat('askPlayer'); return q;
  }
  function close(a, res, now) { a.state = 'done'; a.res = res; a.done = now; const x = find(a.from, a.sid); if (x && x.bot) x.bot.hold = now; }
  function asksStep(tbl, now) {
    const L = S(); L.asks = L.asks.filter(a => a.state !== 'done' || now - (a.done || 0) < 5 * MIN);
    for (const a of L.asks) {
      if (a.state === 'done') continue;
      const f = find(a.from, a.sid), t = find(a.to, a.toSid);
      if (!f || f.ship.dead) { close(a, 'нападавший уничтожен', now); continue; }
      if (!t || t.ship.dead) { close(a, 'корабль погиб', now); if (a.kind === 'demand' && f.bot) crimeKill(tbl, a, f, now); continue; }
      const away = t.ship.star !== a.star || t.ship.landed || t.ship.sleep;
      if ((a.state === 'wait' || a.state === 'flee') && now >= a.until) { if (away) { close(a, 'ушёл', now); F().stat('playerFled'); continue; }
        if (human(a.from)) { close(a, 'без ответа', now); continue; }
        a.state = 'attack'; a.at = now; continue; }
      if (a.state === 'attack') { if (away) { close(a, 'ушёл', now); continue; }
        // бой начинает страница игрока (Law.began); не взяла за ATTACK_WAIT (корабль не на экране) — расчёт
        // требовал игрок — исход расчётом не решаем: одного из двоих нет на экране системы, боя нет
        if (now - a.at > ATTACK_WAIT && human(a.from)) { close(a, 'бой не состоялся', now); continue; }
        if (now - a.at > ATTACK_WAIT) { close(a, 'бой', now); battle(tbl, { star: a.star, a: lawSide(a), b: [{ o: a.to, id: a.toSid }], kind: a.kind === 'law' ? 'law' : 'rob', crime: a.crime }, now); } continue; }
      if (a.state === 'fight' && (away || now - a.at > FIGHT_MAX)) close(a, 'разошлись', now);
    }
  }
  const lawSide = a => { const c = a.crime && S().crimes.find(q => q.id === a.crime); return c && c.guards ? c.guards.map(g => ({ o: g.o, id: g.id })) : [{ o: a.from, id: a.sid }]; };
  const crimeKill = (tbl, a, f, now) => crime(tbl, { owner: a.from, sid: a.sid, name: a.name, star: a.star, kind: 'kill', sum: 0, goods: {}, val: 0, victim: a.to }, now);
  // ОТВЕТ ИГРОКА: pay — уплатить (закону: вдвойне и награбленное за борт со штрафом), drop — выбросить половину трюма, fight — бой, flee — бежать, arrest — сдаться
  function reply(id, act) {
    const now = Date.now(), tbl = TBL(), a = S().asks.find(q => q.id === +id); if (!a || a.to !== World.me() || !['wait', 'flee'].includes(a.state)) return { err: 'требование уже закрыто' };
    const x = World.fleet().find(s => s.id === a.toSid), f = find(a.from, a.sid), P = World.purse(); if (!x || x.dead || !f) return { err: 'корабля нет' };
    const c = a.crime ? S().crimes.find(q => q.id === a.crime) : null, mark = (kind, sum, g) => { if (f.bot) (f.bot.paidBy = f.bot.paidBy || {})[a.to] = now; else S().paid[a.from + '|' + a.to] = now;
      crime(tbl, { owner: a.from, sid: a.sid, name: a.name, star: a.star, kind, sum, goods: g, val: Math.round(F().goodsVal(g || {})), victim: a.to }, now); };
    if (act === 'pay') {
      if (a.kind === 'law') { if (!c || !repay(c, now)) return { err: 'не хватает денег: нужно ' + a.D }; close(a, 'уплачено', now); return { ok: 'Уплачено, розыск снят' }; }
      if (!(a.D > 0) || P.get() < a.D) return { err: 'не хватает денег' };
      P.set(P.get() - a.D); const Q = purse(a.from); if (Q) Q.set(Q.get() + a.D); mark('pay', a.D, null); close(a, 'уплачено', now); World.save(); return { ok: 'Уплачено ' + a.D + ' — сутки вас не тронут' };
    }
    if (act === 'drop' && a.kind === 'demand') { const g = F().jettisonOf(x, 0.5, a.star, x.planet); if (!Object.keys(g).length) return { err: 'в трюме нечего выбросить' }; mark('drop', 0, g); close(a, 'груз выброшен', now); World.save(); return { ok: 'Половина трюма за бортом' }; }
    if (act === 'arrest' && a.kind === 'law' && c) {
      const last = World.fleet().filter(s => !s.dead).length <= 1; close(a, 'сдался', now); if (!c.hunt) c.hunt = a.from;
      if (!arrest(tbl, c, { ship: x, owner: a.to, bot: null }, now)) return { err: 'колонии больше нет' };
      if (World.active() === x) { World.setCurrent(x.star); World.setShip(x.planet, true); }
      if (last && World.askStart) { World.askStart(); return { ok: 'Арест последнего корабля — поражение', over: true }; }
      World.save(); return { ok: 'Корабль арестован: сутки работает на колонию', arrest: { star: x.star, planet: x.planet } };
    }
    if (act === 'fight') { a.state = 'attack'; a.at = now; World.save(); return { ok: 'Бой', fight: a.sid }; }
    if (act === 'flee') { a.state = 'flee'; World.save(); return { ok: 'Уходите: сядьте на планету или станцию, пока вас не догнали' }; }
    return { err: 'так ответить нельзя' };
  }
  function began(id) { const a = S().asks.find(q => q.id === +id); if (a && a.to === World.me() && a.state !== 'done') { a.state = 'fight'; a.at = Date.now(); } return true; }
  function ended(star) { for (const a of S().asks) if (a.to === World.me() && a.star === star && a.state === 'fight') close(a, 'бой окончен', Date.now()); return true; }

  // ---------- пиратство игрока ----------
  // Требование корабля игрока sid кораблю tid хозяина to (NPC и торговцу — ответ сразу их же решением answer; игроку — требование с ожиданием). Разбой — агрессия
  // против фракции (Dip.aggress) и преступление: видел патруль — погоня.
  function demand(sid, to, tid) {
    const now = Date.now(), tbl = TBL(), me = World.me(), s = World.fleet().find(q => q.id === sid && !q.dead), x = find(to, tid);
    if (!s || !x || x.ship.dead || x.owner === me) return { err: 'цель не отвечает' };
    if (s.star !== x.ship.star || s.landed || arrested(s, now)) return { err: 'корабль должен быть в космосе в той же системе' };
    const k = me + '|' + to; for (const z in S().paid) if (now - S().paid[z] > F().PAID_MS) delete S().paid[z];
    if (S().paid[k]) return { err: 'уже платили вам сегодня — сутки не трогаем' };
    if (x.ship.base) return { err: 'станция не отвечает' };
    const d = shipDesign(s), P = purse(to), cash = P ? P.get() : 0, D = F().demandOf(cash), cargoV = F().goodsVal(x.ship.cargo || {});
    if (human(to)) { if (!canAsk(x)) return { err: 'этому кораблю уже предъявлено требование' }; ask({ kind: 'demand', from: me, sid, name: who(me), to, toSid: tid, star: s.star, D, val: Math.round(cargoV) }, now, 180); return { wait: true, ok: 'Требование отправлено: ' + D }; }
    const near = patrols(s.star, null, now).filter(g => g.ship !== x.ship && patrolOwner(g) === x.owner).reduce((a, g) => a + pow(g), 0);
    const act = F().answer({ A: F().powOf(d, s.deckDead), V: pow(x) + near, aAcc: accOf(tbl, s), vAcc: accOf(tbl, x.ship) * Math.pow(0.5, Math.max(0, F().ecm1(d) - F().ecm1(designOf(x)))), D, cash, cargoV });
    if (typeof Dip !== 'undefined') Dip.aggress(to, tid);
    const did = (kind, sum, g) => { S().paid[k] = now; crime(tbl, { owner: me, sid, name: who(me), star: s.star, kind, sum, goods: g, val: Math.round(F().goodsVal(g || {})), victim: to }, now); World.save(); };
    if (act === 'pay') { P.set(cash - D); const M = World.purse(); M.set(M.get() + D); did('pay', D, null); return { act, ok: 'Заплатили ' + D }; }
    if (act === 'drop') { const g = F().jettisonOf(x.ship, 0.5, s.star, x.ship.planet); did('drop', 0, g); return { act, ok: 'Выбросили половину груза — подберите' }; }
    if (act === 'flee') return { act, ok: 'Не отвечают и уходят' };
    return { act, ok: 'Отказ: готовы к бою', fight: tid };
  }
  // Дань с колонии NPC в этой системе: платит, если её патрули слабее корабля (та же мера answer)
  function tribute(sid) {
    const now = Date.now(), tbl = TBL(), me = World.me(), s = World.fleet().find(q => q.id === sid && !q.dead), e = s && colAt(s.star)[0]; if (!e || s.landed || arrested(s, now)) return { err: 'колонии в этой системе нет или корабль сел' };
    const to = Colony.colOwner(e.col), k = me + '|' + to; if (S().paid[k] && now - S().paid[k] < F().PAID_MS) return { err: 'колония уже платила сегодня' };
    const D = F().demandOf(e.col.crypto || 0), V = patrols(s.star, to, now).reduce((a, g) => a + pow(g), 0), A = F().powOf(shipDesign(s), s.deckDead);
    if (typeof Dip !== 'undefined') Dip.aggress(to, 'col' + e.star);
    const c = kind => crime(tbl, { owner: me, sid, name: who(me), star: s.star, kind, sum: kind === 'pay' ? D : 0, goods: null, val: 0, victim: to, by: [to] }, now);
    if (D >= 100 && !(V >= A * 1.2)) { e.col.crypto -= D; const M = World.purse(); M.set(M.get() + D); S().paid[k] = now; c('pay'); World.save(); return { act: 'pay', ok: 'Колония заплатила ' + D }; }
    c('threat'); World.save(); return { act: 'fight', ok: 'Колония отказала' + (V ? ': её патрули сильнее' : '') };
  }
  // Сообщение словами: другому игроку — прочтёт на своём экране
  function msg(to, sid, text) { text = String(text || '').trim().slice(0, 200); if (!text || !human(to)) return { err: 'некому' }; const L = S().msgs; L.push({ id: nid(), t: Date.now(), from: World.me(), name: who(World.me()), to, sid, text }); if (L.length > 100) L.splice(0, L.length - 100); return { ok: 'Отправлено' }; }

  // ---------- найм ----------
  // «Оплата за сутки больше его суточного заработка»: заработок с рождения ÷ сутки, но не меньше его содержания за сутки
  function hireQuote(b, now = Date.now()) { const days = Math.max(1, (now - (b.born || now)) / DAY); return Math.ceil(Math.max((b.earned || 0) / days, F().UPKEEP * COL.DAY_TICKS) * HIRE_K); }
  const botOf = id => World.freeList().find(b => b.id === +id && !b.deadAt && b.ship && !b.ship.dead) || null;
  function hireBot(b, by, P, now) {
    if (b.hire || b.arrest) return { err: b.arrest ? 'под арестом' : 'уже нанят' }; if (engaged(b.ship.id)) return { err: 'занят' };
    const price = hireQuote(b, now); if (!P || P.get() < price) return { err: 'не хватает денег: нужно ' + price };
    P.set(P.get() - price); b.crypto += price; b.hire = { by, t: now, until: now + DAY, price }; delete b.quest; delete b.hide; F().stat('hired'); return { ok: 'Нанят на сутки за ' + price };
  }
  function hire(id, sid) {
    const b = botOf(id), now = Date.now(), s = World.fleet().find(q => q.id === sid); if (!b || !s || b.ship.star !== s.star) return { err: 'автобот не в этой системе' };
    const r = hireBot(b, World.me(), World.purse(), now); if (r.ok) { b.ship.task = { kind: 'convoy', escort: sid, status: 'нанят' }; World.save(); } return r;
  }
  // задача нанятому — та же автозадача, что своему кораблю
  function setTask(id, task) { const b = botOf(id); if (!b || !b.hire || b.hire.by !== World.me()) return { err: 'не ваш' }; if (!task) { delete b.ship.task; return { ok: 'снята' }; }
    Ship.setTask(b.ship, task); World.save(); return b.ship.task ? { ok: 'задана' } : { err: 'такой задачи нет' }; }
  const hired = o => World.freeList().filter(b => b.hire && b.hire.by === o && !b.deadAt && b.ship && !b.ship.dead && Date.now() < b.hire.until).map(b => b.ship);
  // КОЛОНИЯ НАНИМАЕТ (слово пользователя: «колонии тоже могут нанимать»): в её системе за сутки грабили, своего патруля нет, деньги сверх денежного запаса есть
  function colHire(tbl, e, now) {
    const col = e.col; if (now - (col.hireAt || 0) < HOUR) return; col.hireAt = now; const me = Colony.colOwner(col);
    if (!S().crimes.some(c => c.star === e.star && now - c.t < DAY && c.owner !== me) || patrols(e.star, me, now).length || World.freeList().some(b => b.hire && b.hire.by === me && !b.deadAt)) return;
    const wanted = new Set(S().crimes.filter(openCrime).map(c => c.owner)), near = new Set(F().nearStars(e.star));
    const b = World.freeList().filter(b => b.ship && !b.deadAt && !b.ship.dead && !b.hire && !b.arrest && near.has(b.ship.star) && !(b.job && b.job.kind === 'fly') && !wanted.has('free:' + b.id)).sort((x, y) => hireQuote(x, now) - hireQuote(y, now))[0];
    if (!b || Colony.haulFund(col) < hireQuote(b, now)) return;
    const r = hireBot(b, me, { get: () => col.crypto || 0, set: v => { col.crypto = v; } }, now); if (r.ok) { Colony.note(col, 'Нанята охрана: ' + F().name(b) + ' за ' + b.hire.price); F().stat('hiredCol'); }
  }
  // АВТОБОТ ЗАНЯТ НЕ СВОИМИ ДЕЛАМИ (Free.step): бой, погоня, арест, укрытие, найм; true — свой ход пропускает
  function botBusy(tbl, b, surfaceOf, now) {
    const s = b.ship; if (engaged(s.id, 'free:' + b.id) || (b.hold || 0) > now) return true;
    if (b.arrest) { if (now < b.arrest.until) { prison(tbl, s, b.arrest, F().purse(b), surfaceOf, now); return true; } delete b.arrest; b.log = 'освобождён'; b.job = { kind: 'idle', until: now }; }
    if (b.hire && now >= b.hire.until) { delete b.hire; delete s.task; b.log = 'найм окончен'; b.job = b.job && b.job.kind === 'fly' ? b.job : { kind: 'idle', until: now }; }
    const flying = b.job && b.job.kind === 'fly';
    if (b.hide) { if (now >= b.hide.until) delete b.hide; else return !flying; }   // в укрытии — ни дел, ни разбоя; долёт ведёт Free.step
    if (b.hire && !flying) { if (human(b.hire.by)) return true; const e = colBy(b.hire.by); if (!e) { delete b.hire; return false; }
      if (s.star !== e.star) { Npc.flyTo(tbl, b, { star: e.star, planet: e.planet }, now, 'на охрану колонии'); return true; }
      const P = posts(e.star), i = P.indexOf(s.planet); if (now >= (b.postAt || 0) && P.length > 1) { b.postAt = now + STAY_MS; Npc.flyTo(tbl, b, { star: e.star, planet: P[(i + 1) % P.length] }, now, 'патруль'); } return true; }
    return false;
  }

  // ---------- задания «уничтожить» и «охрана» ----------
  // Публикует колония NPC системы, где был разбой; платит банк игры. Взять — с корабля в этой системе (охрана) или откуда угодно (уничтожить).
  function missionsStep(tbl, now) {
    const L = S(), M = L.missions;
    for (const e of World.npcList()) { if (!e.col) continue; const C = L.crimes.filter(c => c.star === e.star && now - c.t < DAY && c.kind !== 'threat' && c.owner !== Colony.colOwner(e.col));
      for (const c of C) if (openCrime(c) && !M.some(m => m.kind === 'kill' && m.target.owner === c.owner && m.target.sid === c.sid)) { const x = find(c.owner, c.sid); if (!x || x.ship.dead) continue;
        M.push({ id: nid(), kind: 'kill', star: e.star, col: Colony.colOwner(e.col), target: { owner: c.owner, sid: c.sid, name: c.name, design: x.ship.design }, price: Math.max(1, Math.round(shipPrice(x.ship.design) * KILL_K)), t: now }); F().stat('missionKill'); }
      if (C.length && !M.some(m => m.kind === 'guard' && m.star === e.star)) { M.push({ id: nid(), kind: 'guard', star: e.star, col: Colony.colOwner(e.col), price: null, t: now }); F().stat('missionGuard'); } }
    const pay = (m, sum) => { const P = purse(m.by); if (P) P.set(P.get() + sum); const Q = Npc.exStats().law = Npc.exStats().law || { n: 0, sum: 0 }; Q.n++; Q.sum += sum; F().stat('missionPaid'); F().stat('missionSum', sum); m.paid = sum; };
    L.missions = M.filter(m => {
      if (m.res) return now - m.done < 5 * MIN;
      const end = (res) => { m.res = res; m.done = now; return !!m.by; };
      if (m.kind === 'kill') { const x = find(m.target.owner, m.target.sid);
        if (!x || x.ship.dead) { if (m.by && now <= m.until + MIN) { pay(m, m.price); return end('Пират уничтожен: +' + m.price); } return false; }   // «автобот сам умер — всё равно засчитано»
        if (m.by && now > m.until) { delete m.by; delete m.until; }
        if (!m.by && !L.crimes.some(c => openCrime(c) && c.owner === m.target.owner && c.sid === m.target.sid)) return false;
        return true; }
      if (!m.by) return L.crimes.some(c => c.star === m.star && now - c.t < DAY);
      const g = find(m.by, m.sid); if (!g || g.ship.dead) return end('Охрана сорвана: корабль погиб');
      if (g.ship.star !== m.star) return end('Охрана сорвана: корабль ушёл из системы');
      const bad = L.crimes.filter(c => c.star === m.star && c.t >= m.t0 && c.owner !== m.by), kills = bad.filter(c => c.kind === 'kill').length;
      if (kills || bad.length > 1) return end('Охрана сорвана: ' + (kills ? 'пираты сбили корабль' : 'повторный грабёж'));
      if (now >= m.until) { const sum = Math.round(shipPrice(g.ship.design) * GUARD_K); pay(m, sum); return end('Система под охраной 30 минут: +' + sum); }
      return true; });
  }
  function take(id, sid) {
    const now = Date.now(), me = World.me(), m = S().missions.find(q => q.id === +id), s = World.fleet().find(q => q.id === sid && !q.dead); if (!m || m.res || m.by) return { err: 'задание уже взято или закрыто' }; if (!s) return { err: 'нет корабля' };
    if (m.kind === 'kill' && m.target.owner === me) return { err: 'это вас ищут' };
    if (m.kind === 'guard') { if (s.star !== m.star) return { err: 'корабль должен быть в этой системе' }; if (!(F().powOf(shipDesign(s), s.deckDead) > 0)) return { err: 'на корабле нет орудий' }; }
    Object.assign(m, { by: me, sid, t0: now, until: now + TASK_MS }); World.save(); return { ok: 'Задание взято: 30 минут' };
  }
  function drop(id) { const m = S().missions.find(q => q.id === +id && q.by === World.me() && !q.res); if (!m) return { err: 'не ваше' }; delete m.by; delete m.until; delete m.t0; World.save(); return { ok: 'Отказ' }; }
  // кого видит игрок сверх радара: цель взятого задания; в охраняемой системе — её грабители
  function marked(o = World.me(), now = Date.now()) {
    const out = new Set(), L = S(); for (const m of L.missions) if (m.by === o && !m.res) { if (m.kind === 'kill') out.add(m.target.sid); else for (const c of L.crimes) if (c.star === m.star && openCrime(c)) out.add(c.sid); }
    return out;
  }

  // ---------- шаг ----------
  function beat(tbl, surfaceOf, now) {
    if (typeof Npc === 'undefined' || !World.law || !World.freeList) return;
    const L = S(); L.crimes = L.crimes.filter(c => now - c.t < DAY || c.state === 'chase'); L.msgs = L.msgs.filter(m => now - m.t < HOUR);
    for (const f of L.fights.slice()) if (now - f.t > FIGHT_MAX) { L.fights = L.fights.filter(q => q !== f); calc(tbl, f, now); }      // экран закрыли посреди боя — расчёт
    for (const e of World.npcList()) if (e.col) { try { patrolStep(tbl, e, now); colHire(tbl, e, now); } catch (err) { e.col.lawWhy = String(err && err.message || err).slice(0, 200); } }
    chaseStep(tbl, now); asksStep(tbl, now); missionsStep(tbl, now);
    // арест кораблей игроков: сутки работы, потом свободен
    for (const P of World.playerFleets()) for (const s of P.fleet) if (s.arrest) { if (s.dead || now >= s.arrest.until) { delete s.arrest; continue; } prison(tbl, s, s.arrest, purse(P.owner), surfaceOf, now); }
  }
  return { beat, crime, pursue, battle, fought, writeBack, killedBy, entries, engaged, risk, accOf, designOf, purse, online, onlineHook: null, liveHook: null, shipPrice, canAsk, askShip, botBusy, posOf, patrols, find, who, arrested, marked, hired, hireQuote, dueOf,
    reply, began, ended, demand, tribute, msg, hire, setTask, take, drop, STAY_MS, TASK_MS };
})();
// команды игрока — журналу команд ядра; в сетевой игре их исполняет сервер (js/online.js ALWAYS: общий мир)
if (typeof Core !== 'undefined' && Core.wrap) Core.wrap(Law, 'Law', ['reply', 'began', 'ended', 'demand', 'tribute', 'msg', 'hire', 'setTask', 'take', 'drop', 'killedBy']);
