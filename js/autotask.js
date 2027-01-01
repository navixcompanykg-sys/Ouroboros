// АВТОЗАДАЧИ КОРАБЛЕЙ ИГРОКА (слова пользователя 2026-12-30): «Авторейсы игрока … нужно упрощать, чтоб множество онлайн игроков не создавало нагрузку.
// Игрок задаёт, какие корабль связывает колонии и что берёт и что выгружает, корабль ходит по маршруту, пока есть ресурсы ходить по нему, если стек
// не полный ресурсов, которых нужно набрать, — ожидает, всё, никаких других расчётов. Если даётся задача на добычу — ищет в радиусе полёта ресурс
// заданный и добывает. Если охрана задача — уничтожает врагов в радиусе радара, если нужно, взлетает с планеты. Так же можно дать приказ конвоировать
// автомаршруты военным кораблям и дать приказ патрулирования от колонии к колонии или от системы к системе военным кораблям. Это всё автозадачи, и
// они выполняются, пока есть ресурсы на выполнение»; «там же игрок может привязать корабль к флоту, и тогда корабли будут летать вместе».
// Ядро игры (без экрана): шаг такта 'tasks' (Core.stage) у страницы, сервера и прогона; задачу ставит команда Ship.setTask.
//   ship.task = { kind, home: колония 'звезда:планета', status, …параметры }; ship.leg = { from, to, t0, t1 } — нога в пути (любой корабль флота).
//   route   { stops: [{ star, planet, take: {товар: сколько}, give: 'all' | [товары] }], i } — у своей колонии: выгрузить, взять; стек не полный — ждёт;
//   mine    { k } — лучший свободный гекс с ресурсом k в своей системе, иначе у ближних звёзд, куда хватает пищи; полный трюм — домой, выгрузить k;
//   guard   { post: { star, planet } } — на посту бьёт врагов в радиусе радара; convoy { escort: номер корабля } — рядом с ним и бьёт врагов;
//   patrol  { points: [{ star, planet }], i, stayMs } — облёт точек, на каждой стоит stayMs и бьёт врагов.
// Перелёт — Routes.hop/hopGo (те же время, топливо и пища за скачок, что у авторейсов); нет топлива или пищи на путь — корабль ждёт («пока есть
// ресурсы»). Враг — корабль хозяина, враждебного игроку (World.hostile). БОЙ — боевое ядро battle-sim.js без экрана (слово пользователя 2026-12-30
// «делай бой для автоохраны»): BattleSim.skirmish из настоящих кораблей (урон палуб, щиты, боезапас из трюма), ИИ боя ведёт обе стороны до конца боя
// или FIGHT_SEC секунд боя; итог — в корабли (Ship.battleSync: урон и погибшие палубы, щиты, боезапас; гибель). Нет боевого ядра — расчёт размена Combat.
const AutoTask = (() => {
  const KINDS = { route: 'Маршрут', mine: 'Добыча', guard: 'Охрана', convoy: 'Конвой', patrol: 'Патруль' };
  const STAY_MS = 10 * 60 * 1000, MINE_LIMIT = 5, NEAR_STARS = 12;
  const TBL = env => (env && env.tbl) || (typeof partsTable === 'function' ? partsTable() : null);
  const same = (a, b) => a && b && a.star === b.star && a.planet === b.planet;
  const place = s => ({ star: s.star, planet: s.planet });
  const name = s => s.name || (s.design || 'корабль') + ' #' + s.id;
  const SURF = {};
  function surfOf(env, star, planet) {
    if (env && env.surfaceOf) return env.surfaceOf(star, planet);
    const k = star + ':' + planet; if (SURF[k] !== undefined) return SURF[k];
    const g = World.galaxy().stars[star], b = g && sysBody(systemOf(g), planet);
    return (SURF[k] = b ? generateSurface(b, g) : null);
  }
  const say = (ship, text) => { if (ship.task) ship.task.status = text; };
  const bodyName = (star, planet) => { const g = World.galaxy().stars[star], b = g && sysBody(systemOf(g), planet); return b ? b.name : g ? g.name : '—'; };

  // ---------- перелёт (и флот вместе с ведущим) ----------
  function fuelHave(ship) { const T = Ship.tankOf(ship); if (!T) return Infinity; return shipFuel(ship) + ((ship.cargo || {})[T.key] || 0) / Math.max(1, T.units || 1); }
  function canGo(env, ship, to) {
    const h = Routes.hop(ship, to); if (!h || !isFinite(h.sec)) return { why: 'туда не долететь' };
    if (h.fuel > fuelHave(ship) + 1e-9) return { why: 'нет топлива на перелёт' };
    if (to.star !== ship.star) { const g = World.galaxy().stars, a = g[ship.star], b = g[to.star], kpc = Math.hypot(a.x - b.x, a.y - b.y);
      const jc = Ship.jumpCheck(TBL(env), ship, kpc, h.sec); if (jc && !jc.ok) return { why: 'не хватит пищи на скачок' }; }
    return { h };
  }
  const mates = ship => ship.fleet ? World.fleet().filter(s => s !== ship && !s.dead && s.fleet === ship.fleet && !s.task && !s.route && same(s, ship) && !s.leg) : [];
  function go(env, ship, to, t) {
    if (same(ship, to) && !ship.leg) return true;
    const c = canGo(env, ship, to); if (c.why) { say(ship, 'ждёт: ' + c.why); return false; }
    const L = [ship].concat(mates(ship).filter(m => !canGo(env, m, to).why));   // флот — вместе (кому хватает топлива и пищи)
    let t1 = t; const from = place(ship);   // откуда — до вылета (hopGo снимает корабль с тела)
    for (const s of L) { const sec = Routes.hopGo(s, to, t); t1 = Math.max(t1, t + (isFinite(sec) ? sec : 0) * 1000); }
    for (const s of L) s.leg = { from, to: place(to), t0: t, t1 };   // флот прилетает вместе — к самому медленному
    say(ship, 'летит: ' + bodyName(to.star, to.planet)); return false;
  }
  // нога в пути: долетел — встал на тело (сел)
  function legStep(ship, t) {
    const L = ship.leg; if (!L) return false;
    if (t < L.t1) return true;
    ship.star = L.to.star; ship.planet = L.to.planet; ship.landed = true; ship.at = Math.max(ship.at || 0, L.t1); delete ship.leg;
    return false;
  }

  // ---------- бой (охрана, конвой, патруль) ----------
  const hostile = o => typeof World.hostile === 'function' && World.hostile(o);
  // нанятые автоботы (js/law.js Law.hire) исполняют задачи как свои корабли; в сетевой игре их ведёт только сервер — они в общем мире
  const NET = () => typeof OURO_NET !== 'undefined' && OURO_NET;
  const own = () => World.fleet().concat(typeof Law !== 'undefined' && Law.hired && !NET() ? Law.hired(World.me()).filter(s => !Law.engaged(s.id)) : []);
  // чужие корабли для боя: и вольные, и пиратские станции; летящий между телами — не цель. Враг — враждебный хозяин или разыскиваемый по взятому заданию
  const others = () => (Npc.battleShips ? Npc.battleShips() : Npc.allShips()).filter(x => !x.ship.leg && !(x.bot && (x.bot.job && x.bot.job.kind === 'fly' || x.bot.hire && x.bot.hire.by === World.me() || x.bot.arrest)));
  function radarAt(env, ship) { const d = shipDesign(ship); const tiers = designPlaced(d).filter(p => p.key === 'radar').map(p => p.tier); return tiers.length ? radarRange(Math.max(...tiers)) : 0; }
  const orbitA = (star, planet) => { const g = World.galaxy().stars[star], b = g && planet != null && sysBody(systemOf(g), planet); return b ? b.a || 0 : 0; };
  function enemies(env, ship) {
    if (typeof Npc === 'undefined' || !Npc.allShips) return [];
    const R = radarAt(env, ship), a0 = orbitA(ship.star, ship.planet);
    const W = typeof Law !== 'undefined' && Law.marked ? Law.marked() : new Set();
    return others().filter(x => x.ship.star === ship.star && !x.ship.dead && (hostile(x.owner) || W.has(x.ship.id)) && Math.abs(orbitA(x.ship.star, x.ship.planet) - a0) <= R);
  }
  function hurt(ship, f) {
    if (!(f > 0)) return; const M = ship.deckDmg = ship.deckDmg || {}, dead = ship.deckDead = ship.deckDead || [];
    for (const x of Colony.deckDurs(ship)) { if (dead.includes(x.key) || !(x.dur > 0)) continue; M[x.key] = Math.min(x.dur, (M[x.key] || 0) + x.dur * f); if (M[x.key] >= x.dur) dead.push(x.key); }
    if (!dead.length) delete ship.deckDead;
  }
  // БОЙ АВТООХРАНЫ: сторона А — корабли игрока с военной задачей здесь (охрана, конвой, патруль), сторона Б — враги в радиусе радара и корабли их
  // хозяина рядом с ними. Расстановка — у своих тел системы (враг на том же теле — на дальности огня в сторону); ИИ боя — обе стороны.
  const FIGHT_SEC = 600, FIGHT_DT = 0.05, AMMO_KEYS = ['weapon1', 'weapon2', 'weapon3', 'energy1', 'energy2', 'energy3'];
  const MILITARY = new Set(['guard', 'convoy', 'patrol']);
  // БОЙ ПО ЧАСТЯМ: бой живёт в памяти (FIGHTS — номер корабля игрока → бой) и за такт идёт не дольше FIGHT_BUDGET мс расчёта (метеорные потоки системы —
  // до 96 % времени боя, замер 2026-12-30: 1,36 с против 0,055 с без них); шаги те же — исход от числа частей не зависит. Корабли в бою стоят.
  const FIGHTS = new Map(), FIGHT_BUDGET = 150, wall = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : 0);
  function fight(env, ship, t) {
    if (typeof BattleSim === 'undefined' || !BattleSim.skirmish) return quickFight(env, ship, t);
    const F0 = FIGHTS.get(ship.id); if (F0) return fightRun(env, ship, t, F0);
    const foes = enemies(env, ship); if (!foes.length) return false;
    // сетевая игра: автобой считает сервер (один исход на всех, страница не тормозит) — итог придёт поправкой
    if (typeof OURO_NET !== 'undefined' && OURO_NET) { say(ship, 'враг в радиусе радара — бой ведёт сервер'); return true; }
    const g = World.galaxy().stars[ship.star], sys = systemOf(g), tb = TBL(env);
    const mine = own().filter(s => !s.dead && !s.leg && s.star === ship.star && s.planet === ship.planet && (s === ship || s.task && MILITARY.has(s.task.kind)));
    const near = others().filter(x => !x.ship.dead && x.ship.star === ship.star && foes.some(f => f.owner === x.owner) && Math.abs(orbitA(x.ship.star, x.ship.planet) - orbitA(ship.star, ship.planet)) <= radarAt(env, ship) * 1.5);
    const posOf = s => { const b = s.planet != null ? sysBody(sys, s.planet) : null; return b ? bodyPos(sys, b, 0) : { x: 0, y: 0 }; };
    const P0 = posOf(ship), reach = Math.max(1, ...designPlaced(shipDesign(ship)).filter(p => /^gun_/.test(p.key)).map(p => (GUN_RANGE[p.key] || [4])[p.tier - 1] || 4)) * gunRangeUnit();
    const L = [], who = new Map();
    mine.forEach((s, i) => { const d = shipDesign(s); if (!d) return; const C = s.cargo || {}, ammo = {}; for (const k of AMMO_KEYS) ammo[k] = C[k] || 0;
      L.push(Object.assign({ key: 'p' + s.id, design: d.name, side: 0, wing: 'me', x: P0.x + i * 0.3, y: P0.y, heading: 0, deckDmg: s.deckDmg || {} }, s.robot ? {} : { ammo })); who.set('p' + s.id, { ship: s, mine: true }); });
    near.forEach((x, i) => { const d = shipDesign(x.ship); if (!d) return; let p = posOf(x.ship);
      if (Math.hypot(p.x - P0.x, p.y - P0.y) < reach * 0.5) p = { x: P0.x + reach * 0.9, y: P0.y + i * 0.3 };
      // боезапас корабля мира — штатный (как в бою на экране системы): в трюмах у них снарядов нет, и с пустым трюмом они не стреляли бы
      L.push({ key: 'n' + i, design: d.name, side: 1, wing: String(x.owner), x: p.x, y: p.y, heading: Math.PI, deckDmg: x.ship.deckDmg || {} }); who.set('n' + i, { ship: x.ship, owner: x.owner }); });
    if (!L.some(e => e.side === 0) || !L.some(e => e.side === 1)) return false;
    let B; try { B = BattleSim.skirmish({ sys, star: g, tbl: tb, seed: (Math.floor(t / 1000) % 1000000) + 1, ships: L }); } catch (e) { say(ship, 'бой не начался: ' + (e && e.message || e)); return quickFight(env, ship, t); }
    for (const x of B.ships) { const w = who.get(x.key); if (!w || !w.mine) continue; for (const h of x.shields || []) { const q = (w.ship.shieldQ || {})[h.id]; if (q != null) h.charge = Math.min(h.cap, q); } }
    const F = { B, who, near, lead: ship.id, tick: null }; for (const w of who.values()) if (w.mine) FIGHTS.set(w.ship.id, F);
    return fightRun(env, ship, t, F);
  }
  function fightRun(env, ship, t, F) {
    const B = F.B, who = F.who, near = F.near;
    if (F.tick !== t) { F.tick = t; const lim = wall() + FIGHT_BUDGET; do BattleSim.step(B, FIGHT_DT); while (!B.over && B.t < FIGHT_SEC && wall() < lim); }
    if (!B.over && B.t < FIGHT_SEC) { say(ship, 'бой идёт: ' + Math.round(B.t) + ' с, врагов ' + near.length); return true; }
    for (const w of who.values()) if (w.mine) FIGHTS.delete(w.ship.id);
    // итог — в корабли игры
    let kills = 0, lost = 0;
    for (const x of B.ships) { const w = who.get(x.key); if (!w) continue; const s = w.ship;
      const dmg = {}, shields = {}; for (const d of x.decks) if (d.dmg > 0) dmg[d.key] = d.dmg; for (const h of x.shields || []) shields[h.id] = h.charge;
      Ship.battleSync(s, { dmg, dead: x.decks.filter(d => d.dead).map(d => d.key), shields, ammo: x.ammo });
      if (!BattleSim.alive(x)) { Object.assign(s, { dead: true, deadAt: t, deadWhy: w.mine ? 'погиб в бою автоохраны' : 'уничтожен охраной игрока', sos: null }); World.countDown(s, w.mine ? World.me() : w.owner);
        Ship.wreckOut(s, ship.star, x.x, x.y, x.heading, t);   // остов из уцелевших палуб и контейнер с долей груза
        if (w.mine) lost++; else kills++; } }
    ship = own().find(s => s.id === F.lead) || ship;
    const T = ship.task; if (T) { T.kills = (T.kills || 0) + kills; T.lastFight = { t, sec: Math.round(B.t), kills, lost, foes: near.length, won: B.winner === 0 }; }
    say(ship, 'бой ' + Math.round(B.t) + ' с: уничтожено ' + kills + ' из ' + near.length + (lost ? ', потеряно ' + lost : '') + (B.winner === 0 ? ' — победа' : B.winner === 1 ? ' — поражение' : ''));
    return true;
  }
  // запасной бой — расчёт размена (без боевого ядра на странице)
  function quickFight(env, ship, t) {
    if (typeof Combat === 'undefined') return false;
    const L = enemies(env, ship); if (!L.length) return false;
    const x = L[0], tb = TBL(env);
    const me = Combat.profile(tb, shipDesign(ship), 1), foe = Combat.side([Combat.profile(tb, shipDesign(x.ship), 1)]);
    const best = Combat.matrix(me, foe).reduce((a, b) => b.edge > a.edge ? b : a);
    if (best.edge >= 1) {
      Object.assign(x.ship, { dead: true, deadAt: t, deadWhy: 'уничтожен охраной: ' + name(ship), sos: null, route: null, mine: null }); World.countDown(x.ship, x.owner);
      hurt(ship, isFinite(best.ttkMe) ? Math.min(1, best.ttkFoe / best.ttkMe) : 0);
      say(ship, 'уничтожил врага: ' + (x.ship.design || 'корабль') + ' (' + x.owner + ')');
      ship.task.kills = (ship.task.kills || 0) + 1;
    } else {
      hurt(x.ship, isFinite(best.ttkFoe) ? Math.min(1, best.ttkMe / best.ttkFoe) : 0);
      Object.assign(ship, { dead: true, deadAt: t, deadWhy: 'погиб в бою: ' + (x.ship.design || 'враг') + ' (' + x.owner + ')' }); World.countDown(ship, World.me());
      say(ship, 'погиб в бою');
    }
    return true;
  }

  // ---------- задачи ----------
  function route(env, ship, t) {
    const T = ship.task, S = T.stops || []; if (!S.length) return say(ship, 'нет остановок');
    T.i = (T.i || 0) % S.length; const st = S[T.i];
    if (!go(env, ship, st, t)) return;
    const col = World.colony(st.star, st.planet); if (!col) { say(ship, 'на остановке нет вашей колонии — дальше'); T.i++; return; }
    // «всё» — кроме своего: пайка экипажа, буров шахтёров и топлива корабля (выгрузив их, корабль встал бы)
    const own = k => k === 'food' || /^equip[123]$/.test(k) || (Ship.tankOf(ship) || {}).key === k;
    for (const k of st.give === 'all' ? Object.keys(ship.cargo || {}).filter(k => !own(k)) : st.give || []) if ((ship.cargo || {})[k] > 0) Ship.putOne(ship, col, k);
    const tb = TBL(env); let short = null;
    for (const k in st.take || {}) { const need = (st.take[k] || 0) - ((ship.cargo || {})[k] || 0); if (need >= 1) Ship.load(tb, ship, col, k, need);
      const have = (ship.cargo || {})[k] || 0; if (have < (st.take[k] || 0) - 1e-9) short = k + ' ' + Math.floor(have) + '/' + st.take[k]; }
    if (short) return say(ship, 'ждёт полного стека: ' + short);
    T.i = (T.i + 1) % S.length; T.loops = (T.loops || 0) + (T.i === 0 ? 1 : 0); say(ship, 'дальше: ' + bodyName(S[T.i].star, S[T.i].planet));
  }
  // лучший свободный гекс с ресурсом k: своя система, иначе ближние звёзды, куда хватает пищи на скачок
  function findHex(env, ship, k, t) {
    const G = World.galaxy().stars, me = G[ship.star];
    const stars = [ship.star].concat((World.galaxy().real || G).filter(s => s.id !== ship.star).sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y)).slice(0, NEAR_STARS).map(s => s.id));
    for (const star of stars) {
      const sys = systemOf(G[star]); let best = null;
      for (const b of (sys.bodies || sys.planets)) {
        if (Colony.mineForeign && Colony.mineForeign(Colony.me(), star, b.index)) continue;
        const sf = surfOf(env, star, b.index); if (!sf) continue;
        for (const h of sf.hexes) { const v = (h.res || {})[k] || 0; if (v > 0 && !Colony.hexBuilt(star, b.index, h) && (!best || v > best.v)) best = { star, planet: b.index, q: h.q, r: h.r, v }; }
      }
      if (best && !canGo(env, ship, best).why) return best;
    }
    return null;
  }
  function mine(env, ship, t) {
    const T = ship.task, tb = TBL(env), st = Ship.stats(tb, ship), free = Ship.cargoFree(tb, ship, st), home = T.home && { star: +T.home.split(':')[0], planet: +T.home.split(':')[1] };
    if (T.phase === 'home' || free < MINE_LIMIT) {
      T.phase = 'home'; if (Ship.park) Ship.park(ship, null);
      if (!home) return say(ship, 'трюм полон, дома нет');
      if (!go(env, ship, home, t)) return;
      const col = World.colony(home.star, home.planet); if (col) Ship.putOne(ship, col, T.k);
      T.phase = 'seek'; T.at = null; T.trips = (T.trips || 0) + 1; return say(ship, 'выгрузил дома — снова на добычу');
    }
    if (!T.at) { T.at = findHex(env, ship, T.k, t); if (!T.at) return say(ship, 'ждёт: ресурса в радиусе полёта нет'); }
    if (!go(env, ship, T.at, t)) return;
    if (!Ship.hasDrill(ship)) return say(ship, 'ждёт: нет буров в трюме');
    if (!ship.mine) Ship.park(ship, T.at.q, T.at.r);
    T.phase = 'dig'; say(ship, 'добывает: ' + bodyName(ship.star, ship.planet) + ' · трюм свободен ' + Math.floor(free));
  }
  function guard(env, ship, t, post) {
    if (post && !go(env, ship, post, t)) return;
    if (!fight(env, ship, t)) say(ship, 'охраняет: ' + bodyName(ship.star, ship.planet) + (ship.task.kills ? ' · уничтожено ' + ship.task.kills : ''));
  }
  function convoy(env, ship, t) {
    const T = ship.task, E = own().find(s => s.id === T.escort && !s.dead && s !== ship);
    if (!E) return say(ship, 'сопровождать некого');
    if (E.leg) { if (!ship.leg) { const to = E.leg.to; if (!go(env, ship, to, t)) return; } return; }
    if (!same(ship, E)) { go(env, ship, place(E), t); return; }
    if (!fight(env, ship, t)) say(ship, 'сопровождает ' + name(E));
  }
  function patrol(env, ship, t) {
    const T = ship.task, P = T.points || []; if (!P.length) return say(ship, 'нет точек патруля');
    T.i = (T.i || 0) % P.length; const p = P[T.i];
    if (!go(env, ship, p, t)) { T.since = null; return; }
    T.since = T.since || t; if (fight(env, ship, t)) return;
    if (t - T.since >= (T.stayMs || STAY_MS)) { T.i = (T.i + 1) % P.length; T.since = null; }
    say(ship, 'патруль: ' + bodyName(ship.star, ship.planet) + ' (' + (T.i + 1) + '/' + P.length + ')');
  }
  const RUN = { route, mine, guard: (e, s, t) => guard(e, s, t, s.task.post), convoy, patrol };

  // ---------- шаг такта ----------
  function step(t, env) {
    const L = own().filter(s => !s.dead && !s.route && !(s.arrest && t < s.arrest.until));   // арестованный работает на колонию (js/law.js)
    for (const s of L) legStep(s, t);
    for (const s of L) {
      if (s.leg || !s.task) continue;
      const tb = TBL(env), sf = s.landed && s.mine ? surfOf(env, s.star, s.planet) : null;
      Ship.advance(tb, s, sf, t);   // пища, энергия, добыча на стоянке (с поверхностью — и у активного: шаг 'ship' её не даёт; второй вызов за миг — пустой)
      if (s.dead || Ship.sosOf(s)) { say(s, Ship.sosOf(s) ? 'SOS: нет пищи' : 'погиб'); continue; }
      const f = FIGHTS.has(s.id) ? (e, x, tt) => fight(e, x, tt) : RUN[s.task.kind]; if (f) try { f(env, s, t); } catch (e) { say(s, 'ошибка: ' + (e && e.message || e)); }
    }
    // ФЛОТ ВМЕСТЕ С ВЕДУЩИМ БЕЗ ЗАДАЧИ (активный корабль летает вручную): отставшие корабли флота без своей задачи догоняют его своим перелётом
    const lead = World.active();
    if (lead && lead.fleet && !lead.leg && lead.planet != null) for (const m of World.fleet())
      if (m !== lead && !m.dead && !m.task && !m.route && !m.leg && m.fleet === lead.fleet && !same(m, lead)) {
        const c = canGo(env, m, lead); if (c.why) continue; const from = place(m), sec = Routes.hopGo(m, place(lead), t); m.leg = { from, to: place(lead), t0: t, t1: t + (isFinite(sec) ? sec : 0) * 1000 }; }
  }
  // Статус для экранов
  function status(ship) {
    if (ship.leg) return 'в пути → ' + bodyName(ship.leg.to.star, ship.leg.to.planet) + ', ' + Math.max(0, Math.ceil((ship.leg.t1 - Date.now()) / 60000)) + ' мин';
    if (!ship.task) return ship.fleet ? 'во флоте «' + ship.fleet + '»' : 'без задачи';
    return KINDS[ship.task.kind] + ': ' + (ship.task.status || '—');
  }
  if (typeof Core !== 'undefined') Core.stage('tasks', step, 25);
  return { KINDS, step, status, findHex, enemies };
})();
