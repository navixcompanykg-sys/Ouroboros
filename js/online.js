// СЕТЕВАЯ ИГРА — КЛИЕНТ (game-server.js). Подключается ВТОРЫМ скриптом страницы игры (сразу после serve-guard.js), до world.js.
// Включена, когда в хранилище есть вход на сервер (localStorage 'ouro.v3.net' = { on, id, token, name, me }, ставит меню «Играть по сети»);
// иначе ничего не делает — одиночная игра как прежде.
// ТОЛЬКО ВИДИМОЕ (слово пользователя 2026-12-29): галактику, планеты и гексы страница строит из сида; от живого мира приходят целиком лишь колонии
// NPC и торговцы у звёзд, где корабли и колонии игрока, и только изменившиеся (версии предметов), остальное — сводка для карт (Online.views:
// звёзды колоний, станции, связи порталов, корабли точками, задания банка). Своё — флот, колонии, кошелёк — считает страница; сделки — сервер.
// Что делает: (1) до загрузки мира берёт у сервера состояние (видимое + свой срез) и кладёт его под свой ключ 'ouro.v3.online' —
// одиночная игра в 'ouro.v3' не трогается; (2) держит ПОСТОЯННОЕ СОЕДИНЕНИЕ с сервером (WebSocket /api/ws): сервер сам присылает изменения
// видимого после каждого своего такта и после действий игроков, страница кладёт их НА МЕСТО (экраны держат ссылки на колонию и корабль);
// СВОЙ СРЕЗ — У СЕРВЕРА (План «Ядро игры», шаг 7): каждую команду ядра, исполненную страницей (Core 'command': Ship.harvest, Colony.build,
// World.setShip…), страница отдаёт серверу, он исполняет её же и ведёт хозяйство игрока; страница считает то же наперёд, изменённое сервером
// приходит поправкой (own) — сущности с неподтверждённой командой поправка не трогает. Соединение оборвалось — переподключение (1, 2, 4 … 30 с),
// а пока его нет — опрос раз в 5 с (/api/push с командами + /api/shared); (3) действие над общим миром (сделка с колонией NPC, биржа,
// задания банка, склад внаём, груз в космосе) пересылает серверу — он зовёт ту же функцию игры на своём мире; ответ и изменившиеся
// предметы кладутся на место. Пульс NPC (Npc.beat) страница в сетевой игре не считает — его считает сервер.
(() => {
  let net = null; try { net = JSON.parse(localStorage.getItem('ouro.v3.net') || 'null'); } catch (_) { /* нет */ }
  if (!net || !net.on || !net.id) return;
  window.OURO_KEY = 'ouro.v3.online'; window.OURO_NET = net;
  const SID = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);   // сеанс страницы: сервер помнит, что ей уже отдал
  const H = { 'X-Ouro': net.id + ':' + net.token, 'X-Ouro-Sid': SID };
  const xhr = (method, url, body) => { const x = new XMLHttpRequest(); x.open(method, url, false); for (const k in H) x.setRequestHeader(k, H[k]);
    if (body) x.setRequestHeader('Content-Type', 'application/json'); x.send(body ? JSON.stringify(body) : null);
    let r = null; try { r = JSON.parse(x.responseText); } catch (_) { /* не JSON */ } return { status: x.status, r }; };
  const fail = msg => { document.addEventListener('DOMContentLoaded', () => { const d = document.createElement('div');
    d.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:#050a14;color:#dce7ff;font:16px system-ui;text-align:center;padding:16px';
    d.innerHTML = '<div>Сервер игры не отвечает: ' + msg + '<br><br><a style="color:#7fb6ff" href="menu.html">В меню</a></div>'; document.body.appendChild(d); }); };
  // (1) мир с сервера — синхронно: world.js читает хранилище при загрузке
  const S = xhr('GET', '/api/state');
  if (S.status !== 200 || !S.r) { fail(S.r && S.r.err || 'код ' + S.status); return; }
  let vers = {}, views = null, rev = S.r.rev || 0;   // rev — номер последней приложенной поправки сервера в своём срезе (game-server.js noteFix)
  // видимое → состояние мира страницы: колонии NPC по месту, торговцы по номеру, биржа, прочее общее
  function build(sh, st) {
    st.npc = st.npc || {}; st.traders = st.traders || [];
    const lost = [];
    // знакомый предмет пришёл частью — только изменившиеся поля (game-server.js sharedFor)
    const put = (dst, v) => { if (v && v.$p) { if (dst) { for (const f of v.del) delete dst[f]; Object.assign(dst, v.set); } return dst; } if (dst) { patch(dst, v); return dst; } return v; };
    for (const k in sh.ents) { const v = sh.ents[k], [kind, id] = k.split('|');
      if (v && v.$p) { const dst = kind === 'n' ? st.npc[id] : kind === 't' ? st.traders.find(t => String(t.id) === id) : k === 'x' ? st.exchange : kind === 'oc' ? (st.ocol || {})[id] : null; if (!dst) { lost.push(k); continue; } put(dst, v); continue; }
      if (kind === 'n') { if (st.npc[id]) patch(st.npc[id], v); else st.npc[id] = v; }
      else if (kind === 't') { const o = st.traders.find(t => String(t.id) === id); if (o) patch(o, v); else st.traders.push(v); }
      else if (k === 'x') { if (st.exchange) patch(st.exchange, v); else st.exchange = v; }
      else if (kind === 'oc') { const O = st.ocol = st.ocol || {}; if (O[id]) patch(O[id], v); else O[id] = v; } }   // колония другого игрока
    const keep = new Set(sh.keep);
    for (const k in st.npc) if (!keep.has('n|' + k)) delete st.npc[k];
    st.traders = st.traders.filter(t => keep.has('t|' + t.id));
    for (const k in st.ocol || {}) if (!keep.has('oc|' + k)) delete st.ocol[k];
    if (sh.misc) for (const k in sh.misc) st[k] = sh.misc[k];
    vers = sh.vers || {}; for (const k of lost) delete vers[k];   // части не к чему приложить — в следующий раз предмет придёт целиком
    if (sh.views) views = sh.views;
    return lost;
  }
  const patch = (dst, src) => { if (!dst || !src || dst === src) return; for (const k of Object.keys(dst)) if (!(k in src)) delete dst[k]; Object.assign(dst, src); };
  { const st = Object.assign({}, S.r.slice); build(S.r.shared, st); localStorage.setItem(OURO_KEY, JSON.stringify(st)); }
  if (S.r.designs) localStorage.setItem('ouro.v3.ships', S.r.designs);

  // ---------- КОМАНДЫ ЯДРА — СЕРВЕРУ (game-server.js cmds) ----------
  // Номер команды растёт и после перезагрузки (время × 1000); ack — последний исполненный сервером. pending: адрес сущности → номер её последней
  // команды: такую сущность поправка не трогает, пока сервер не исполнит команду (иначе предсказание мигало бы назад). Частые команды с простыми
  // аргументами (World.setFuel, World.setTravel по ходу перелёта) — сливаются: уходит последняя за 0,25 с.
  let cmdC = 0, ack = S.r.ack || 0; const cmdQ = [], cmdSent = [], pending = new Map();
  const COALESCE = new Set(['World.setFuel', 'World.setTravel', 'World.towSync', 'Ship.setCharge']);
  const noteAck = a => { if (a > ack) ack = a; for (const [k, n] of pending) if (n <= ack) pending.delete(k); while (cmdSent.length && cmdSent[0].n <= ack) cmdSent.shift(); };
  const unacked = () => { flushQ(); return cmdSent.filter(c => c.n > ack); };
  function onCommand(e) {
    if (!net || NO_SEND.has(e.name)) return;
    const args = e.args.map(a => enc(a)); if (args.some(a => a && a.$fn)) return;   // функцию не переслать — команда только своя (экранная)
    const c = { n: Date.now() * 1000 + (cmdC++ % 1000), name: e.name, args: JSON.parse(JSON.stringify(args)) };
    for (const a of args) if (a && a.$e) pending.set(a.$e, c.n);
    if (e.name.startsWith('World.')) pending.set('place', c.n);
    const last = cmdQ[cmdQ.length - 1]; if (last && COALESCE.has(c.name) && last.name === c.name) cmdQ.pop();
    // итог боя (Ship.battleSync) идёт каждый кадр — подряд по одному кораблю сливаются по полям: урон и щиты — объединением, погибшие палубы и боезапас — последние
    if (last && c.name === 'Ship.battleSync' && last.name === c.name && JSON.stringify(last.args[0]) === JSON.stringify(c.args[0])) { const a = last.args[1] || {}, b = c.args[1] || {};
      c.args[1] = { dmg: Object.assign({}, a.dmg, b.dmg), dead: b.dead || a.dead, shields: Object.assign({}, a.shields, b.shields), ammo: b.ammo || a.ammo }; cmdQ.pop(); }
    cmdQ.push(c);
  }
  function flushQ() { if (!cmdQ.length) return; const L = cmdQ.splice(0); cmdSent.push(...L); if (wsUp) ws.send(JSON.stringify({ t: 'cmd', list: L })); }
  // не уходят на сервер: обёртки сети сами (сделки — /api/rpc) и чтение/служебное
  const NO_SEND = new Set(['World.towSync', 'Ship.advance', 'Colony.advance', 'Colony.refitStep', 'Ship.rememberHull', 'Ship.ensureStart', 'Ship.ensureStartColony']);   // такты — сервер ведёт сам

  const PLAYER_KEYS = ['me', 'star', 'trader', 'crypto', 'fleet', 'active', 'ship', 'col', 'travel', 'arrival', 'design', 'fuel', 'hostile', 'wrecks', 'faction', 'dip', 'pickStart', 'poiKnown', 'poiMarks', 'raids', 'priceNotes'];   // фракция и дипломатия — свои у игрока (Dip); коды маяков и врат — свои (poiKnown)
  const designs = () => localStorage.getItem('ouro.v3.ships');
  // ---------- предметы общего мира и их адреса (game-server.js entity) ----------
  let where = new Map();
  function index() {
    const m = new Map();
    for (const e of World.npcList()) { const key = e.star + ':' + e.planet; m.set(e.col, 'n|' + key); for (const k in e.col.npcSubs || {}) m.set(e.col.npcSubs[k], 'ns|' + key + '|' + k); }
    for (const t of World.traderList()) { m.set(t, 't|' + t.id); if (t.ship) m.set(t.ship, 'ts|' + t.id + '|1'); if (t.ship2) m.set(t.ship2, 'ts|' + t.id + '|2'); if (t.rescue) m.set(t.rescue, 'ts|' + t.id + '|r');
      const S = t.station; if (S) { m.set(S, 'st|' + t.id); for (const k in S.npcSubs || {}) m.set(S.npcSubs[k], 'sts|' + t.id + '|' + k); for (const s of S.fleet || []) m.set(s, 'sf|' + t.id + '|' + s.id); } }
    if (typeof Npc !== 'undefined' && World.pirateList) for (const p of World.pirateList()) m.set(Npc.Free.baseCol(p), 'pi|' + p.id);   // пиратская станция: заказы, склад внаём, космодром
    m.set(World.exchange(), 'x');
    for (const k in World.raw().ocol || {}) m.set(World.raw().ocol[k], 'oc|' + k);
    where = m;
  }
  function find(path) {   // адрес → свой предмет (обратная сторона index)
    for (const [o, p] of where) if (p === path) return o; return null;
  }
  // аргумент действия → то, что поймёт сервер
  function enc(v, tbl) {
    if (v == null || typeof v !== 'object') return typeof v === 'function' ? { $fn: 1 } : v;
    if (v.__hx) return { $e: 'hx|' + v.__hx };   // гекс поверхности — по месту и номеру (сервер берёт свой)
    if (where.has(v)) return { $e: where.get(v) };
    if (World.fleet().includes(v)) return { $e: 'ps|' + v.id };
    for (const k in World.raw().col || {}) if (World.raw().col[k] === v) return { $e: 'pc|' + k };
    if (v.__at) return { $e: 'su|' + v.__at };
    if (v.params && v.inf) return { $e: 'tbl' };
    if (typeof v.get === 'function' && typeof v.set === 'function') return { $e: 'purse' };
    return v;
  }
  const shared = v => v && typeof v === 'object' && where.has(v);
  // ---------- действие над общим миром — на сервер ----------
  function call(fn, args) {
    const A = args.map(a => enc(a)); if (A.some(a => a && a.$fn)) return undefined;   // функцию переслать нельзя — считать на месте
    const R = xhr('POST', '/api/rpc', { fn, args: A, rev, cmds: unacked(), designs: designs() });
    if (R.status !== 200 || !R.r) throw new Error('сервер не ответил');
    const r = R.r; if (r.err && r.ret == null) console.warn('сервер: ' + fn + ': ' + r.err);
    // свой срез — на место, предметы общего мира — на место
    const st = World.raw();
    for (const k of PLAYER_KEYS) if (k !== 'fleet' && k !== 'col') { if (k in r.slice) st[k] = r.slice[k]; else delete st[k]; }
    { const L = st.fleet || (st.fleet = []); for (const s of r.slice.fleet || []) { const o = L.find(x => x.id === s.id); if (o) patch(o, s); else L.push(s); }
      st.fleet = L.filter(x => (r.slice.fleet || []).some(s => s.id === x.id)); }
    { const C = st.col || (st.col = {}); for (const k in r.slice.col || {}) { if (C[k]) patch(C[k], r.slice.col[k]); else C[k] = r.slice.col[k]; } for (const k in C) if (!(k in (r.slice.col || {}))) delete C[k]; }
    if (r.rev != null) rev = Math.max(rev, r.rev);   // срез пришёл серверный — поправки в нём уже есть
    if (r.ack != null) noteAck(r.ack);
    for (const p in r.ents || {}) patch(find(p), r.ents[p]);
    patch(World.exchange(), r.x);
    World.save(); if (!wsUp) setTimeout(pull, 300);   // прочие последствия (станции, банк) сервер пришлёт по соединению сам, без него — опросом
    return r.ret;
  }
  // Действия, которые всегда меняют общий мир (биржа, задания банка, груз в космосе), и действия над чужим предметом (колония NPC, станция)
  const ALWAYS = { Npc: ['stagePick', 'stageDrop', 'stageBack', 'exList', 'exTake', 'exBuy', 'exShipSell', 'exShipBack', 'exShipBuy', 'bankShipBuy', 'baseYardOrder', 'shipLotList', 'shipLotBuy', 'shipLotBack'], World: ['lootTake', 'lootAdd', 'amTake', 'restart'],   // новый старт (выбор знака и корабля) — у сервера: место корабля его
    Dip: ['citBuy', 'mineBuy', 'ransom', 'landBuy'], Law: ['reply', 'began', 'ended', 'demand', 'tribute', 'msg', 'hire', 'setTask', 'take', 'drop'] };   // дипломатия: деньги — в казну колонии фракции (общий мир)
  const WHEN_SHARED = { Colony: ['trade', 'taskPost', 'taskCancel', 'sellPax', 'buyPax', 'jobPlace', 'rentPut', 'rentTake', 'repairDo', 'repairOrder', 'refitDo', 'shipOrder', 'yardTake'],
    Ship: ['refuel', 'recharge', 'load', 'unload', 'unloadOne', 'tpFill'] };
  function wrap() {
    // Colony, Ship, Npc, World — объявлены const в своих файлах: на window их нет, берём по имени
    const OBJ = { Colony: typeof Colony !== 'undefined' ? Colony : null, Ship: typeof Ship !== 'undefined' ? Ship : null, Npc: typeof Npc !== 'undefined' ? Npc : null, World, Dip: typeof Dip !== 'undefined' ? Dip : null, Law: typeof Law !== 'undefined' ? Law : null };
    for (const [o, list] of Object.entries(ALWAYS)) for (const n of list) { const O = OBJ[o]; if (!O || typeof O[n] !== 'function') continue; const f = O[n];
      O[n] = function (...a) { const r = call(o + '.' + n, a); return r === undefined && a.some(x => typeof x === 'function') ? f.apply(this, a) : r; }; }
    for (const [o, list] of Object.entries(WHEN_SHARED)) for (const n of list) { const O = OBJ[o]; if (!O || typeof O[n] !== 'function') continue; const f = O[n];
      O[n] = function (...a) { if (!a.some(shared)) return f.apply(this, a); const r = call(o + '.' + n, a); return r === undefined ? f.apply(this, a) : r; }; }
    // поверхность знает своё место — так сервер возьмёт ту же (generateSurface детерминирована)
    if (typeof generateSurface === 'function' && !generateSurface.__net) { const g = generateSurface;
      window.generateSurface = function (p, gstar) { const s = g(p, gstar); if (s && gstar && p && p.index != null) try { const at = gstar.id + ':' + p.index;
        Object.defineProperty(s, '__at', { value: at }); (s.hexes || []).forEach((h, i) => Object.defineProperty(h, '__hx', { value: at + '|' + i })); } catch (_) { /* заморожен */ } return s; };
      window.generateSurface.__net = true; }
  }
  // ---------- постоянное соединение (game-server.js wsSession) ----------
  let ws = null, wsUp = false, retry = 1000;
  function onShared(sh) {
    const lost = build(sh, World.raw()); index(); World.save();
    if (lost.length && wsUp) ws.send(JSON.stringify({ t: 'lost', keys: lost }));
    window.dispatchEvent(new Event('ouro:net'));
  }
  let designsSent = null;
  const push = () => { if (!wsUp) return; flushQ(); ws.send(JSON.stringify({ t: 'ping' })); const d = designs(); if (d !== designsSent) { designsSent = d; ws.send(JSON.stringify({ t: 'designs', designs: d })); } };
  // ПОПРАВКИ СЕРВЕРА В СВОЁМ СРЕЗЕ (NPC спас, взял на трос, угнал, разобрал корабль игрока): изменённые корабли и колонии — на место
  function applyOwn(m) {
    if (!m || m.rev == null) return;
    const st = World.raw(), a0 = World.active(), was = a0 ? [a0.star, a0.planet, !!a0.landed].join('|') : '';
    if (m.ack != null) noteAck(m.ack);
    if (m.rejected) { pending.clear(); cmdQ.length = 0; cmdSent.length = 0; console.warn('сервер отклонил команду «' + m.rejected.k + '»: ' + m.rejected.why); }
    // сущность с командой, которую сервер ещё не исполнил, не трогаем (поправка такта могла уйти раньше команды); отказ — берём серверное
    for (const s of m.ships || []) { const o = (st.fleet || []).concat(st.wrecks || []).find(x => x.id === s.id);
      if (!o) { if ((st.fleet || []).length && !s.dead) st.fleet.push(s); continue; } if (pending.has('ps|' + o.id)) continue;
      const keep = pending.has('place') ? { star: o.star, planet: o.planet, landed: o.landed } : null;   // место с неподтверждённой командой места — своё
      patch(o, s); if (keep) Object.assign(o, keep); }
    if (m.col) { const C = st.col || (st.col = {}); for (const k in m.col) if (C[k]) { if (!pending.has('pc|' + k)) patch(C[k], m.col[k]); } else C[k] = m.col[k]; }
    if (m.place && !pending.has('place')) { st.star = m.place.star; st.ship = m.place.ship; st.active = m.place.active; if (m.place.travel) st.travel = m.place.travel; else delete st.travel; }
    if (m.crypto != null && !pending.has('purse')) st.crypto = m.crypto;
    rev = Math.max(rev, m.rev); World.save(); window.dispatchEvent(new Event('ouro:net'));
    // место активного корабля сменил сервер (отказ, трос NPC) — экран держит своё: переход к серверному месту
    const a1 = World.active(), now_ = a1 ? [a1.star, a1.planet, !!a1.landed].join('|') : '';
    if (now_ !== was && (m.rejected || !pending.has('place'))) {
      try { sessionStorage.setItem('ouro.v3.netWhy', m.rejected ? m.rejected.why : 'корабль перемещён'); } catch (_) { /* нет */ }
      location.href = World.systemUrl(a1.star);
    }
  }
  function connect() {
    if (typeof WebSocket === 'undefined') return;
    try { ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/ws'); } catch (_) { return; }
    ws.onopen = () => { wsUp = true; retry = 1000; ws.send(JSON.stringify({ t: 'hello', id: net.id, token: net.token, sid: SID, have: vers, rev }));
      const L = cmdQ.splice(0).concat(cmdSent.filter(c => c.n > ack)); cmdSent.length = 0; cmdSent.push(...L);   // команды без соединения — сразу после входа
      if (L.length) ws.send(JSON.stringify({ t: 'cmd', list: L }));
      designsSent = null; push(); timeQ(); };
    ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (_) { return; }
      if (m.t === 'shared' && m.shared) onShared(m.shared);
      else if (m.t === 'own') applyOwn(m);
      else if (m.t === 'kin') onKin(m);
      else if (m.t === 'bat' || m.t === 'bno') { if (batHook) try { batHook(m); } catch (e) { console.error('бой', e); } }
      else if (m.t === 'tr') onTime(m);
      else if (m.t === 'credit' && m.credit) { World.crypto = (World.crypto || 0) + m.credit; World.save(); }   // продан лот другому игроку
      else if (m.t === 'err') console.warn('сервер: ' + m.err); };
    ws.onclose = () => { const was = wsUp; wsUp = false; ws = null; if (was) window.dispatchEvent(new Event('ouro:net'));
      setTimeout(connect, retry); retry = Math.min(30000, retry * 2); };
  }
  // ---------- запасной обмен опросом (нет соединения) ----------
  let busy = false;
  async function pull() {
    if (busy || wsUp) return; busy = true;
    try {
      const st = World.raw();
      const P = await fetch('/api/push', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, H), body: JSON.stringify({ rev, cmds: unacked(), designs: designs() }) }).then(r => r.json());
      if (P && P.ack != null) noteAck(P.ack);
      if (P && P.own) applyOwn(P.own);
      if (P && P.credit) World.crypto = (World.crypto || 0) + P.credit;   // продан лот другому игроку — деньги пришли
      const R = await fetch('/api/shared', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, H), body: JSON.stringify({ have: vers }) }).then(r => r.json()), sh = R && R.shared; if (!sh) return;
      build(sh, st);   // пришли только изменившиеся предметы; ушедшие из вида — убраны
      index(); World.save();
      window.dispatchEvent(new Event('ouro:net'));
    } catch (e) { console.warn('обмен с сервером', e && e.message || e); }
    finally { busy = false; }
  }
  // Функции, которые читают ВЕСЬ мир (карта галактики, задания), берут сводку сервера; корабли — свои и видимые на месте, прочие — точками сервера
  function views_() {
    if (typeof Npc === 'undefined') return;
    const shipsView = Npc.shipsView, stageKeys = Npc.stageKeys;
    Npc.colonyStars = () => (views && views.colonyStars) || [];
    Npc.taskList = () => (views && views.tasks) || [];
    Npc.stageKeys = (R, who) => R == null && views ? views.stageKeys || [] : stageKeys(R, who);
    Npc.shipsView = now => { const L = shipsView(now), ids = new Set(L.map(v => v.ship && v.ship.id));
      for (const v of (views && views.ships) || []) if (!ids.has(v.ship && v.ship.id)) L.push(v); return L; };
  }
  // ---------- ОБЩИЕ ЧАСЫ И ЖИВАЯ СИСТЕМА (План «Бой в живой системе», шаг 1) ----------
  // Часы: запрос tq {c} — ответ сервера tr {c, s}; сдвиг = s + половина пути туда-обратно − свои часы (сглаживается). Движение в системе: страница шлёт kin
  // (положение, скорость, курс, высота, тяга, состояние; ts — общее время системы, sysClock), сервер пересылает его тем, кто в той же системе. Чужие корабли
  // страница досчитывает по скорости от ts; новое сообщение — расхождение с досчётом сводится за LIVE_EASE мс. Сборка корпуса (D) — по номеру dv.
  let off = 0, offN = 0, batHook = null; const liveM = new Map(), liveD = new Map(), LIVE_EASE = 300, LIVE_TTL = 3000;
  const timeQ = () => { if (wsUp) ws.send(JSON.stringify({ t: 'tq', c: Date.now() })); };
  function onTime(m) { const T = Date.now(), o = m.s + (T - m.c) / 2 - T; off = offN++ ? off + (o - off) * 0.3 : o; }
  function onKin(m) { const k = m.me + '|' + m.id, r = liveM.get(k), T = (Date.now() + off - SYS_EPOCH) / 1000;
    if (m.D) liveD.set(m.me + '|' + m.dv, m.D);
    const e = r ? { x: r.m.x + r.m.vx * (T - r.m.ts) - (m.x + m.vx * (T - m.ts)), y: r.m.y + r.m.vy * (T - r.m.ts) - (m.y + m.vy * (T - m.ts)) } : { x: 0, y: 0 }, ok = Math.abs(e.x) + Math.abs(e.y) < 2000;
    liveM.set(k, { m, at: Date.now(), ex: ok ? e.x : 0, ey: ok ? e.y : 0, eAt: performance.now() }); }
  // чужие корабли системы: место на мгновение t (общее время системы) с досчётом по скорости (не дальше 1,5 с) и сведением расхождения
  function liveShips(star, t) { const out = [], T = Date.now();
    for (const [k, r] of liveM) { if (T - r.at > LIVE_TTL) { liveM.delete(k); continue; } const m = r.m; if (m.star !== star) continue;
      const d = Math.max(0, Math.min(1.5, t - m.ts)), q = Math.max(0, 1 - (performance.now() - r.eAt) / LIVE_EASE);
      out.push({ m, x: m.x + m.vx * d + r.ex * q, y: m.y + m.vy * d + r.ey * q, D: liveD.get(m.me + '|' + m.dv) || null }); }
    return out; }
  window.Online = { net, pull, call, others: () => (World.raw().others || []), get views() { return views; }, get live() { return wsUp; },
    now: () => Date.now() + off, kin: m => { if (wsUp) ws.send(JSON.stringify(Object.assign({ t: 'kin' }, m))); }, liveShips,
    send: o => { if (wsUp) ws.send(JSON.stringify(o)); return wsUp; }, onBattle: f => { batHook = f; } };   // бой в системе — у сервера (system.js netBattle)
  // сервер отклонил приказ или переставил корабль — страница перешла к серверному месту; причина — плашкой на 6 с
  function netNote() { let why = null; try { why = sessionStorage.getItem('ouro.v3.netWhy'); sessionStorage.removeItem('ouro.v3.netWhy'); } catch (_) { return; }
    if (!why) return; const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:99999;max-width:calc(100% - 32px);padding:10px 14px;border-radius:8px;background:#3a1620;color:#ffd9de;font:14px system-ui;box-shadow:0 4px 16px #0008';
    d.textContent = 'Сервер: ' + why; document.body.appendChild(d); setTimeout(() => d.remove(), 6000); }
  window.OURO_WORLD_HOOK = () => Core.on('command', onCommand);   // команды страницы — серверу; подписка — из world.js (ядро грузится после online.js)
  window.addEventListener('DOMContentLoaded', () => { if (typeof World === 'undefined') return; wrap(); views_(); index(); connect(); netNote();
    setInterval(() => { if (wsUp) flushQ(); }, 250);
    setInterval(() => { if (wsUp) push(); else pull(); }, 5000);
    setInterval(timeQ, 15000); });
  window.addEventListener('pagehide', () => { try { navigator.sendBeacon && fetch('/api/push', { method: 'POST', keepalive: true, headers: Object.assign({ 'Content-Type': 'application/json' }, H), body: JSON.stringify({ rev, cmds: unacked(), designs: designs() }) }); } catch (_) { /* уходим */ } });
})();
