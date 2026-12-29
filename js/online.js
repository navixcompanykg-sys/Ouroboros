// СЕТЕВАЯ ИГРА — КЛИЕНТ (game-server.js). Подключается ВТОРЫМ скриптом страницы игры (сразу после serve-guard.js), до world.js.
// Включена, когда в хранилище есть вход на сервер (localStorage 'ouro.v3.net' = { on, id, token, name, me }, ставит меню «Играть по сети»);
// иначе ничего не делает — одиночная игра как прежде.
// Что делает: (1) до загрузки мира берёт у сервера состояние (общий мир + свой срез) и кладёт его под свой ключ 'ouro.v3.online' —
// одиночная игра в 'ouro.v3' не трогается; (2) раз в 5 с отдаёт серверу свой срез (флот, колонии, кошелёк, курс) и забирает общий мир,
// подменяя предметы НА МЕСТЕ (экраны держат ссылки на колонию и корабль); (3) действие над общим миром (сделка с колонией NPC, биржа,
// задания банка, склад внаём, груз в космосе) пересылает серверу — он зовёт ту же функцию игры на своём мире; ответ и изменившиеся
// предметы кладутся на место. Пульс NPC (Npc.beat) страница в сетевой игре не считает — его считает сервер.
(() => {
  let net = null; try { net = JSON.parse(localStorage.getItem('ouro.v3.net') || 'null'); } catch (_) { /* нет */ }
  if (!net || !net.on || !net.id) return;
  window.OURO_KEY = 'ouro.v3.online'; window.OURO_NET = net;
  const H = { 'X-Ouro': net.id + ':' + net.token };
  const xhr = (method, url, body) => { const x = new XMLHttpRequest(); x.open(method, url, false); for (const k in H) x.setRequestHeader(k, H[k]);
    if (body) x.setRequestHeader('Content-Type', 'application/json'); x.send(body ? JSON.stringify(body) : null);
    let r = null; try { r = JSON.parse(x.responseText); } catch (_) { /* не JSON */ } return { status: x.status, r }; };
  const fail = msg => { document.addEventListener('DOMContentLoaded', () => { const d = document.createElement('div');
    d.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:#050a14;color:#dce7ff;font:16px system-ui;text-align:center;padding:16px';
    d.innerHTML = '<div>Сервер игры не отвечает: ' + msg + '<br><br><a style="color:#7fb6ff" href="menu.html">В меню</a></div>'; document.body.appendChild(d); }); };
  // (1) мир с сервера — синхронно: world.js читает хранилище при загрузке
  const S = xhr('GET', '/api/state');
  if (S.status !== 200 || !S.r) { fail(S.r && S.r.err || 'код ' + S.status); return; }
  localStorage.setItem(OURO_KEY, JSON.stringify(S.r.state));
  if (S.r.designs) localStorage.setItem('ouro.v3.ships', S.r.designs);

  const PLAYER_KEYS = ['me', 'star', 'trader', 'crypto', 'fleet', 'active', 'ship', 'col', 'travel', 'arrival', 'design', 'fuel', 'hostile', 'wrecks'];
  const slice = () => { const st = World.raw(), o = {}; for (const k of PLAYER_KEYS) if (k in st) o[k] = st[k]; return o; };
  const designs = () => localStorage.getItem('ouro.v3.ships');
  // подмена предмета на месте: экраны держат ссылку на объект — меняем его поля, а не сам объект
  const patch = (dst, src) => { if (!dst || !src || dst === src) return; for (const k of Object.keys(dst)) if (!(k in src)) delete dst[k]; Object.assign(dst, src); };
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
    const R = xhr('POST', '/api/rpc', { fn, args: A, slice: slice(), designs: designs() });
    if (R.status !== 200 || !R.r) throw new Error('сервер не ответил');
    const r = R.r; if (r.err && r.ret == null) console.warn('сервер: ' + fn + ': ' + r.err);
    // свой срез — на место, предметы общего мира — на место
    const st = World.raw();
    for (const k of PLAYER_KEYS) if (k !== 'fleet' && k !== 'col') { if (k in r.slice) st[k] = r.slice[k]; else delete st[k]; }
    { const L = st.fleet || (st.fleet = []); for (const s of r.slice.fleet || []) { const o = L.find(x => x.id === s.id); if (o) patch(o, s); else L.push(s); }
      st.fleet = L.filter(x => (r.slice.fleet || []).some(s => s.id === x.id)); }
    { const C = st.col || (st.col = {}); for (const k in r.slice.col || {}) { if (C[k]) patch(C[k], r.slice.col[k]); else C[k] = r.slice.col[k]; } for (const k in C) if (!(k in (r.slice.col || {}))) delete C[k]; }
    for (const p in r.ents || {}) patch(find(p), r.ents[p]);
    patch(World.exchange(), r.x);
    World.save(); setTimeout(pull, 300);   // прочие последствия (станции, банк) — со следующим обменом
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
  // ---------- обмен раз в 5 с ----------
  let busy = false;
  async function pull() {
    if (busy) return; busy = true;
    try {
      const st = World.raw();
      const P = await fetch('/api/push', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, H), body: JSON.stringify({ slice: slice(), designs: designs() }) }).then(r => r.json());
      if (P && P.credit) World.crypto = (World.crypto || 0) + P.credit;   // продан лот другому игроку — деньги пришли
      const R = await fetch('/api/shared', { headers: H }).then(r => r.json()), sh = R && R.shared; if (!sh) return;
      // колонии NPC и торговцы — на месте по ключу и номеру; прочее общее — целиком
      const N = st.npc || (st.npc = {}); for (const k in sh.npc || {}) { if (N[k]) patch(N[k], sh.npc[k]); else N[k] = sh.npc[k]; } for (const k in N) if (!(k in (sh.npc || {}))) delete N[k];
      const T = st.traders || (st.traders = []), T2 = [];
      for (const t of sh.traders || []) { const o = T.find(x => x.id === t.id); if (o) { patch(o, t); T2.push(o); } else T2.push(t); } st.traders = T2;
      if (st.exchange) patch(st.exchange, sh.exchange); else st.exchange = sh.exchange;
      for (const k in sh) if (!['npc', 'traders', 'exchange'].includes(k)) st[k] = sh[k];
      index(); World.save();
      window.dispatchEvent(new Event('ouro:net'));
    } catch (e) { console.warn('обмен с сервером', e && e.message || e); }
    finally { busy = false; }
  }
  window.Online = { net, pull, call, others: () => (World.raw().others || []) };
  window.addEventListener('DOMContentLoaded', () => { if (typeof World === 'undefined') return; wrap(); index(); setInterval(pull, 5000); });
  window.addEventListener('pagehide', () => { try { navigator.sendBeacon && fetch('/api/push', { method: 'POST', keepalive: true, headers: Object.assign({ 'Content-Type': 'application/json' }, H), body: JSON.stringify({ slice: slice(), designs: designs() }) }); } catch (_) { /* уходим */ } });
})();
