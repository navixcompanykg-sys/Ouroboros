// СЕТЕВАЯ ИГРА — КЛИЕНТ (game-server.js). Подключается ВТОРЫМ скриптом страницы игры (сразу после serve-guard.js), до world.js.
// Включена, когда в хранилище есть вход на сервер (localStorage 'ouro.v3.net' = { on, id, token, name, me }, ставит меню «Играть по сети»);
// иначе ничего не делает — одиночная игра как прежде.
// ТОЛЬКО ВИДИМОЕ (слово пользователя 2026-12-29): галактику, планеты и гексы страница строит из сида; от живого мира приходят целиком лишь колонии
// NPC и торговцы у звёзд, где корабли и колонии игрока, и только изменившиеся (версии предметов), остальное — сводка для карт (Online.views:
// звёзды колоний, станции, связи порталов, корабли точками, задания банка). Своё — флот, колонии, кошелёк — считает страница; сделки — сервер.
// Что делает: (1) до загрузки мира берёт у сервера состояние (видимое + свой срез) и кладёт его под свой ключ 'ouro.v3.online' —
// одиночная игра в 'ouro.v3' не трогается; (2) держит ПОСТОЯННОЕ СОЕДИНЕНИЕ с сервером (WebSocket /api/ws): сервер сам присылает изменения
// видимого после каждого своего такта и после действий игроков, страница кладёт их НА МЕСТО (экраны держат ссылки на колонию и корабль) и
// раз в 5 с шлёт по нему свой срез (флот, колонии, кошелёк, курс); соединение оборвалось — переподключение (1, 2, 4 … 30 с), а пока его нет —
// прежний опрос раз в 5 с (/api/push + /api/shared); (3) действие над общим миром (сделка с колонией NPC, биржа,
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
      if (v && v.$p) { const dst = kind === 'n' ? st.npc[id] : kind === 't' ? st.traders.find(t => String(t.id) === id) : k === 'x' ? st.exchange : null; if (!dst) { lost.push(k); continue; } put(dst, v); continue; }
      if (kind === 'n') { if (st.npc[id]) patch(st.npc[id], v); else st.npc[id] = v; }
      else if (kind === 't') { const o = st.traders.find(t => String(t.id) === id); if (o) patch(o, v); else st.traders.push(v); }
      else if (k === 'x') { if (st.exchange) patch(st.exchange, v); else st.exchange = v; } }
    const keep = new Set(sh.keep);
    for (const k in st.npc) if (!keep.has('n|' + k)) delete st.npc[k];
    st.traders = st.traders.filter(t => keep.has('t|' + t.id));
    if (sh.misc) for (const k in sh.misc) st[k] = sh.misc[k];
    vers = sh.vers || {}; for (const k of lost) delete vers[k];   // части не к чему приложить — в следующий раз предмет придёт целиком
    if (sh.views) views = sh.views;
    return lost;
  }
  const patch = (dst, src) => { if (!dst || !src || dst === src) return; for (const k of Object.keys(dst)) if (!(k in src)) delete dst[k]; Object.assign(dst, src); };
  { const st = Object.assign({}, S.r.slice); build(S.r.shared, st); localStorage.setItem(OURO_KEY, JSON.stringify(st)); }
  if (S.r.designs) localStorage.setItem('ouro.v3.ships', S.r.designs);

  // ---------- МЕСТО КОРАБЛЯ — ПРИКАЗОМ СЕРВЕРУ (game-server.js orders) ----------
  // Звезду, планету, посадку и межзвёздный перелёт меняет сервер: экран меняет место у себя сразу (предсказание), а смену уходит приказом —
  // land / orbit / depart / travel / arrive. Отказ приходит поправкой (rejected) — страница переходит к серверному месту.
  // Обёртки ставит world.js сразу после создания World (OURO_WORLD_HOOK): экраны зовут World ещё при загрузке.
  let ordC = 0, ack = S.r.ack || 0; const ordQ = [], ordSent = [], pendingPlace = new Map();   // pendingPlace: корабль → номер его последнего приказа
  function order(o) {
    const a = World.active(); if (!a) return;
    o.n = Date.now() * 1000 + (ordC++ % 1000); o.id = a.id; pendingPlace.set(a.id, o.n);
    if (wsUp) { ws.send(JSON.stringify({ t: 'order', o })); ordSent.push(o); } else ordQ.push(o);
  }
  const unacked = () => { while (ordSent.length && ordSent[0].n <= ack) ordSent.shift(); return ordQ.splice(0).concat(ordSent.filter(o => o.n > ack)); };
  const noteAck = a => { if (a > ack) ack = a; for (const [id, n] of pendingPlace) if (n <= ack) pendingPlace.delete(id); };
  window.OURO_WORLD_HOOK = W => {
    const setShip = W.setShip, setCurrent = W.setCurrent, setTravel = W.setTravel;
    W.setShip = function (planet, landed) {
      const a = W.active(), was = a ? a.planet + '|' + !!a.landed : '';
      setShip.apply(this, arguments);
      if (!a || a.route || was === a.planet + '|' + !!a.landed) return;
      order(a.planet == null ? { k: 'depart' } : a.landed ? { k: 'land', planet: a.planet } : { k: 'orbit', planet: a.planet });
    };
    W.setCurrent = function (id) {
      const a = W.active(), from = a && a.star, arr = W.raw().arrival;
      setCurrent.apply(this, arguments);
      if (a && !a.route && from !== id) order({ k: 'arrive', to: id, tp: !!(arr && arr.tp) });
    };
    W.setTravel = function (t) {
      const was = W.travel(); setTravel.apply(this, arguments);
      if (t && !was) order({ k: 'travel', from: W.active().star, to: t.to });
    };
  };

  const PLAYER_KEYS = ['me', 'star', 'trader', 'crypto', 'fleet', 'active', 'ship', 'col', 'travel', 'arrival', 'design', 'fuel', 'hostile', 'wrecks'];
  const slice = () => { const st = World.raw(), o = {}; for (const k of PLAYER_KEYS) if (k in st) o[k] = st[k]; return o; };
  const designs = () => localStorage.getItem('ouro.v3.ships');
  // ---------- предметы общего мира и их адреса (game-server.js entity) ----------
  let where = new Map();
  function index() {
    const m = new Map();
    for (const e of World.npcList()) { const key = e.star + ':' + e.planet; m.set(e.col, 'n|' + key); for (const k in e.col.npcSubs || {}) m.set(e.col.npcSubs[k], 'ns|' + key + '|' + k); }
    for (const t of World.traderList()) { m.set(t, 't|' + t.id); if (t.ship) m.set(t.ship, 'ts|' + t.id + '|1'); if (t.ship2) m.set(t.ship2, 'ts|' + t.id + '|2'); if (t.rescue) m.set(t.rescue, 'ts|' + t.id + '|r');
      const S = t.station; if (S) { m.set(S, 'st|' + t.id); for (const k in S.npcSubs || {}) m.set(S.npcSubs[k], 'sts|' + t.id + '|' + k); for (const s of S.fleet || []) m.set(s, 'sf|' + t.id + '|' + s.id); } }
    m.set(World.exchange(), 'x');
    where = m;
  }
  function find(path) {   // адрес → свой предмет (обратная сторона index)
    for (const [o, p] of where) if (p === path) return o; return null;
  }
  // аргумент действия → то, что поймёт сервер
  function enc(v, tbl) {
    if (v == null || typeof v !== 'object') return typeof v === 'function' ? { $fn: 1 } : v;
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
    const R = xhr('POST', '/api/rpc', { fn, args: A, slice: slice(), rev, orders: unacked(), designs: designs() });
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
  const ALWAYS = { Npc: ['stagePick', 'stageDrop', 'stageBack', 'exList', 'exTake', 'exBuy'], World: ['lootTake', 'lootAdd', 'amTake'] };
  const WHEN_SHARED = { Colony: ['trade', 'sellPax', 'buyPax', 'jobPlace', 'rentPut', 'rentTake', 'repairDo', 'refitDo', 'shipOrder'],
    Ship: ['refuel', 'recharge', 'load', 'unload', 'unloadOne', 'tpFill'] };
  function wrap() {
    // Colony, Ship, Npc, World — объявлены const в своих файлах: на window их нет, берём по имени
    const OBJ = { Colony: typeof Colony !== 'undefined' ? Colony : null, Ship: typeof Ship !== 'undefined' ? Ship : null, Npc: typeof Npc !== 'undefined' ? Npc : null, World };
    for (const [o, list] of Object.entries(ALWAYS)) for (const n of list) { const O = OBJ[o]; if (!O || typeof O[n] !== 'function') continue; const f = O[n];
      O[n] = function (...a) { const r = call(o + '.' + n, a); return r === undefined && a.some(x => typeof x === 'function') ? f.apply(this, a) : r; }; }
    for (const [o, list] of Object.entries(WHEN_SHARED)) for (const n of list) { const O = OBJ[o]; if (!O || typeof O[n] !== 'function') continue; const f = O[n];
      O[n] = function (...a) { if (!a.some(shared)) return f.apply(this, a); const r = call(o + '.' + n, a); return r === undefined ? f.apply(this, a) : r; }; }
    // поверхность знает своё место — так сервер возьмёт ту же (generateSurface детерминирована)
    if (typeof generateSurface === 'function' && !generateSurface.__net) { const g = generateSurface;
      window.generateSurface = function (p, gstar) { const s = g(p, gstar); if (s && gstar && p && p.index != null) try { Object.defineProperty(s, '__at', { value: gstar.id + ':' + p.index }); } catch (_) { /* заморожен */ } return s; };
      window.generateSurface.__net = true; }
  }
  // ---------- постоянное соединение (game-server.js wsSession) ----------
  let ws = null, wsUp = false, retry = 1000;
  function onShared(sh) {
    const lost = build(sh, World.raw()); index(); World.save();
    if (lost.length && wsUp) ws.send(JSON.stringify({ t: 'lost', keys: lost }));
    window.dispatchEvent(new Event('ouro:net'));
  }
  const push = () => { if (wsUp) ws.send(JSON.stringify({ t: 'push', slice: slice(), rev, designs: designs() })); };
  // ПОПРАВКИ СЕРВЕРА В СВОЁМ СРЕЗЕ (NPC спас, взял на трос, угнал, разобрал корабль игрока): изменённые корабли и колонии — на место
  function applyOwn(m) {
    if (!m || m.rev == null) return;
    const st = World.raw(), a0 = World.active(), was = a0 ? [a0.star, a0.planet, !!a0.landed].join('|') : '';
    if (m.ack != null) noteAck(m.ack);
    for (const s of m.ships || []) { const o = (st.fleet || []).concat(st.wrecks || []).find(x => x.id === s.id); if (!o) continue;
      // своё место с приказом, который сервер ещё не исполнил, не трогаем (поправка от такта могла уйти раньше приказа); отказ — берём серверное
      const keep = !m.rejected && pendingPlace.has(o.id) ? { star: o.star, planet: o.planet, landed: o.landed } : null;
      patch(o, s); if (keep) Object.assign(o, keep); }
    if (m.rejected && m.place) { pendingPlace.clear(); ordQ.length = 0; ordSent.length = 0;
      st.star = m.place.star; st.ship = m.place.ship; if (m.place.travel) st.travel = m.place.travel; else delete st.travel; delete st.arrival;
      console.warn('сервер отклонил приказ «' + m.rejected.k + '»: ' + m.rejected.why); }
    if (m.col) { const C = st.col || (st.col = {}); for (const k in m.col) if (C[k]) patch(C[k], m.col[k]); else C[k] = m.col[k]; }
    rev = Math.max(rev, m.rev); World.save(); window.dispatchEvent(new Event('ouro:net'));
    // место активного корабля сменил сервер (отказ, трос NPC) — экран держит своё: переход к серверному месту
    const a1 = World.active(), now_ = a1 ? [a1.star, a1.planet, !!a1.landed].join('|') : '';
    if (now_ !== was && (m.rejected || !pendingPlace.has(a1 && a1.id))) {
      try { sessionStorage.setItem('ouro.v3.netWhy', m.rejected ? m.rejected.why : 'корабль перемещён'); } catch (_) { /* нет */ }
      location.href = World.systemUrl(a1.star);
    }
  }
  function connect() {
    if (typeof WebSocket === 'undefined') return;
    try { ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/ws'); } catch (_) { return; }
    ws.onopen = () => { wsUp = true; retry = 1000; ws.send(JSON.stringify({ t: 'hello', id: net.id, token: net.token, sid: SID, have: vers, rev }));
      for (const o of unacked()) { ws.send(JSON.stringify({ t: 'order', o })); ordSent.push(o); }   // приказы, накопленные без соединения, — до среза
      push(); };
    ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (_) { return; }
      if (m.t === 'shared' && m.shared) onShared(m.shared);
      else if (m.t === 'own') applyOwn(m);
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
      const P = await fetch('/api/push', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, H), body: JSON.stringify({ slice: slice(), rev, orders: unacked(), designs: designs() }) }).then(r => r.json());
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
  window.Online = { net, pull, call, others: () => (World.raw().others || []), get views() { return views; }, get live() { return wsUp; } };
  // сервер отклонил приказ или переставил корабль — страница перешла к серверному месту; причина — плашкой на 6 с
  function netNote() { let why = null; try { why = sessionStorage.getItem('ouro.v3.netWhy'); sessionStorage.removeItem('ouro.v3.netWhy'); } catch (_) { return; }
    if (!why) return; const d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:99999;max-width:calc(100% - 32px);padding:10px 14px;border-radius:8px;background:#3a1620;color:#ffd9de;font:14px system-ui;box-shadow:0 4px 16px #0008';
    d.textContent = 'Сервер: ' + why; document.body.appendChild(d); setTimeout(() => d.remove(), 6000); }
  window.addEventListener('DOMContentLoaded', () => { if (typeof World === 'undefined') return; wrap(); views_(); index(); connect(); netNote();
    setInterval(() => { if (wsUp) push(); else pull(); }, 5000); });
  window.addEventListener('pagehide', () => { try { navigator.sendBeacon && fetch('/api/push', { method: 'POST', keepalive: true, headers: Object.assign({ 'Content-Type': 'application/json' }, H), body: JSON.stringify({ slice: slice(), rev, orders: unacked(), designs: designs() }) }); } catch (_) { /* уходим */ } });
})();
