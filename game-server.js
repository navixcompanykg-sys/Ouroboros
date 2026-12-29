// СЕРВЕР СЕТЕВОЙ ИГРЫ (просьба пользователя 2026-12-29: «собирай полноценный сервер», «сервер живёт независимо, чтоб другой игрок мог
// подключиться к той же вселенной»). Запуск: node game-server.js (порт 8080, PORT= — другой). Раздаёт всё то же, что serve.js, и держит МИР:
//   • общий мир — колонии NPC, торговцы и станции, биржа и банк, груз в космосе — живёт здесь круглые сутки: тот же Npc.beat, что пульс
//     страницы (js/heartbeat.js), по настоящим часам, браузеры его не считают;
//   • срез игрока — флот, колонии, кошелёк, курс — ведёт его браузер, пока он в сети (присылает раз в 5 с), без него — сервер (тот же
//     Routes.tickWorld / Ship.advance / Colony.advance, что пульс страницы);
//   • действие игрока над общим миром (сделка с колонией NPC, биржа, задания банка, склад внаём, груз в космосе) выполняет сервер:
//     js/online.js пересылает вызов функции, сервер зовёт ту же функцию игры на своём мире и возвращает ответ.
// Хозяин-игрок — 'player:<номер>' (World.me), чтобы лоты, заказы и склады разных игроков не смешивались. Мир — data/world-online.json
// (раз в минуту и при выходе); первый раз собирается из data/save-auto.json, его игрок — номер 1, его забирает первый вошедший.
// Расчётов игры здесь нет — только загрузка того же кода, что у страницы, хранение и обмен (docs/ТЗ/Сеть.md).
const http = require('http'), fs = require('fs'), path = require('path'), vm = require('vm'), zlib = require('zlib'), crypto = require('crypto'), os = require('os');
const { handle } = require('./serve.js');
const ROOT = __dirname, DATA = path.join(ROOT, 'data'), FILE = path.join(DATA, 'world-online.json');
const PORT = +process.env.PORT || 8080;
const TICK_MS = 5000, SAVE_MS = 60000, ONLINE_MS = 30000, BEAT_BUDGET = 400;
// ключи состояния мира (World), которые принадлежат игроку; прочие — общие. warm — прокрутка мира страницей, у сервера своя.
const PLAYER_KEYS = ['me', 'star', 'trader', 'crypto', 'fleet', 'active', 'ship', 'col', 'travel', 'arrival', 'design', 'fuel', 'hostile', 'wrecks'];
const NOT_SHARED = new Set(PLAYER_KEYS.concat(['warm', 'clockAt', 'others', 'ext']));

// ---------- код игры в отдельном контексте (как tools/game-run.js) ----------
const store = {};
class GDate extends Date {}   // своя копия: World сдвигает Date.now часами мира (state.clock) — не трогать часы самого сервера
const ctx = { Math, console, Date: GDate, JSON, Object, Array, Number, String, Set, Map, WeakMap, WeakSet, isFinite, isNaN, parseInt, parseFloat, Infinity, NaN,
  URLSearchParams, structuredClone, location: { search: '' }, performance: { now: () => performance.now() },
  localStorage: { getItem: k => store[k] ?? null, setItem(k, v) { if (k !== 'ouro.v3') store[k] = v; }, removeItem(k) { delete store[k]; } } };
ctx.globalThis = ctx; ctx.window = ctx;
vm.createContext(ctx);

let doc = loadDoc();
store['ouro.v3'] = JSON.stringify(Object.assign({}, doc.shared, { fleet: [deadDummy()], trader: true }));
for (const f of ['js/data.js', 'js/gen.js', 'js/galaxy-gen.js', 'js/hexsphere.js', 'js/surface.js', 'js/ships.js', 'js/components.js', 'js/parts-preset.js',
  'js/world.js', 'js/colony.js', 'js/routes.js', 'js/npc.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var ').replace(/^let /gm, 'var '), ctx, { filename: f });
const { World, Npc, Colony, Ship, Routes } = ctx;
const tbl = ctx.loadParts(JSON.parse(fs.readFileSync(path.join(DATA, 'parts.json'), 'utf8')));
Colony.setHoldUnit(ctx.partParam(tbl, 'cargo', 'capSolid', 1) + ctx.partParam(tbl, 'cargo', 'capGas', 1));
Colony.setMasses(tbl);
Colony.setPrices(JSON.parse(fs.readFileSync(path.join(DATA, 'prices.json'), 'utf8')));
const surfaces = {};
const surfaceOf = (star, planet) => { const k = star + ':' + planet; if (surfaces[k] !== undefined) return surfaces[k];
  const g = World.galaxy().stars[star], p = g && ctx.sysBody(ctx.generateSystem(g), planet); return (surfaces[k] = p ? ctx.generateSurface(p, g) : null); };
const now = () => GDate.now();

// ---------- мир: общий + срезы игроков ----------
function deadDummy() { return { id: -1, dead: true, scrapped: true, design: null, star: 0, planet: null, cargo: {} }; }   // World.fleet() не пустой — иначе он заводит стартовый корабль
function loadDoc() {
  if (fs.existsSync(FILE)) return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const src = path.join(DATA, 'save-auto.json');
  const st = fs.existsSync(src) ? JSON.parse(JSON.parse(fs.readFileSync(src, 'utf8')).keys['ouro.v3']) : { g: 1 };
  const shared = {}, slice = { me: 'player:1' };
  for (const k in st) if (PLAYER_KEYS.includes(k)) slice[k] = st[k]; else if (!NOT_SHARED.has(k)) shared[k] = st[k];
  // прежний одиночный игрок — 'player' → 'player:1' во всём общем мире (лоты, склады внаём, заказы, места заданий)
  const sh = JSON.parse(JSON.stringify(shared).split('"player"').join('"player:1"'));
  for (const k in slice.col || {}) slice.col[k].owner = 'player:1';
  const designs = (() => { try { return JSON.parse(fs.readFileSync(src, 'utf8')).keys['ouro.v3.ships'] || null; } catch (_) { return null; } })();
  console.log('мир собран из ' + (fs.existsSync(src) ? 'data/save-auto.json' : 'нового сида') + '; прежний игрок — номер 1, его заберёт первый вошедший');
  return { v: 1, at: Date.now(), shared: Object.assign(sh, { names: {} }), players: { 1: { id: 1, name: null, token: null, slice, designs, seen: 0, credit: 0 } }, next: 2 };
}
function saveDoc() {
  const tmp = FILE + '.tmp'; doc.at = Date.now();
  fs.writeFileSync(tmp, JSON.stringify(doc)); fs.renameSync(tmp, FILE);
}
const online = p => Date.now() - (p.seen || 0) < ONLINE_MS;
// планеты игроков с живыми постройками — для World.planetOwner у всех (state.ext)
function extMap() { const m = {};
  for (const p of Object.values(doc.players)) for (const k in p.slice.col || {}) { const c = p.slice.col[k]; if (c && (c.buildings || []).some(b => !b.dead)) m[k] = p.slice.me; }
  return m; }
// Вид мира для Npc.beat: общий мир + колонии всех игроков (хозяин у каждой — col.owner), флота игроков нет
function beatView() { const cols = {}; for (const p of Object.values(doc.players)) Object.assign(cols, p.slice.col || {});
  return Object.assign({}, doc.shared, { col: cols, fleet: [deadDummy()], trader: true, me: 'player:0', star: 0, ext: extMap() }); }
function playerView(p) { foldCredit(p); store['ouro.v3.ships'] = p.designs || null; return Object.assign({}, doc.shared, p.slice, { ext: extMap() }); }
function takeBack(st, p) {   // после действия: ключи игрока — в его срез, прочие — в общий мир (новые ключи вроде loot — тоже)
  for (const k in st) { if (k === 'ext') continue; if (PLAYER_KEYS.includes(k)) { if (p) p.slice[k] = st[k]; } else if (!NOT_SHARED.has(k)) doc.shared[k] = st[k]; }
  if (p) for (const k of PLAYER_KEYS) if (!(k in st)) delete p.slice[k];
}
// деньги игроку от других (продан его лот) — копятся в credit, в срез идут при следующем действии или присылке
function foldCredit(p) { if (p.credit) { p.slice.crypto = (p.slice.crypto || 0) + p.credit; p.pending = (p.pending || 0) + p.credit; p.credit = 0; } }
World.purseHook = o => { const p = doc.players[String(o).slice(7)]; if (!p) return null;
  return { owner: o, get: () => (p.slice.crypto || 0) + (p.credit || 0), set: v => { p.credit = v - (p.slice.crypto || 0); } }; };
function withView(st, p, fn) { World.adopt(st); try { return fn(); } finally { takeBack(World.raw(), p); } }

// ---------- такт мира ----------
let beatMs = 0, beats = 0;
function tick() {
  const t0 = performance.now(), T = now();
  try { withView(beatView(), null, () => Npc.beat(tbl, surfaceOf, T, BEAT_BUDGET)); } catch (e) { console.error('Npc.beat', e); }
  // игроки не в сети — их флот и колонии ведёт сервер (как пульс страницы)
  for (const p of Object.values(doc.players)) { if (online(p) || !p.slice.fleet) continue;
    try { withView(playerView(p), p, () => {
      Routes.tickWorld(tbl, T);
      const ship = World.active();
      if (ship && !ship.route && !ship.dead) { const fs_ = ship.landed && ship.mine && ctx.isSectorIndex(ship.planet) ? surfaceOf(ship.star, ship.planet) : null; Ship.advance(tbl, ship, fs_, T); }
      for (const { star, planet, col } of World.colonyList()) { const s = surfaceOf(star, planet); if (s) Colony.advance(col, s, T); }
    }); } catch (e) { console.error('игрок ' + p.id, e); } }
  beatMs = performance.now() - t0; beats++;
}

// ---------- обмен с браузером ----------
const send = (req, res, code, obj) => { const body = Buffer.from(JSON.stringify(obj));
  const gz = /gzip/.test(req.headers['accept-encoding'] || '') && body.length > 2048;
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...(gz ? { 'Content-Encoding': 'gzip' } : {}) });
  res.end(gz ? zlib.gzipSync(body, { level: 4 }) : body); };
const readBody = req => new Promise((ok, bad) => { let b = ''; req.on('data', c => { b += c; if (b.length > 16e6) { bad(new Error('too big')); req.destroy(); } });
  req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { bad(e); } }); });
function auth(q) { const p = doc.players[q.id]; return p && p.token && p.token === q.token ? p : null; }
// других игроков — коротко: имя, в сети ли, корабли (где), колонии (где) — для карт
function others(me) { return Object.values(doc.players).filter(p => p !== me && p.name).map(p => ({ me: p.slice.me, name: p.name, online: online(p),
  ships: (p.slice.fleet || []).filter(s => !s.dead).map(s => ({ id: s.id, design: s.design, star: s.star, planet: s.planet, landed: !!s.landed, route: !!s.route })),
  cols: Object.keys(p.slice.col || {}) })); }
// ТОЛЬКО ВИДИМОЕ (слово пользователя 2026-12-29: «нет смысла передавать всю галактику, передавать только видимое»; «достаточно получать данные, где
// игрок»): галактику, планеты и гексы клиент строит сам из сида; из живого мира он получает целиком только колонии NPC и торговцев у звёзд, где его
// корабли (и куда летят) и колонии, — и только изменившиеся (версия предмета — хэш его JSON). Остальная галактика — сводка для карты (views).
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + '.' + s.length.toString(36); };
function visStars(p) { const V = new Set(), add = x => { if (x != null && isFinite(x)) V.add(+x); };
  for (const s of p.slice.fleet || []) { if (s.dead) continue; add(s.star); const L = s.route && s.route.leg; if (L && L.to) add(L.to.star); }
  const tr = p.slice.travel; if (tr) { add(tr.from); add(tr.to); }
  for (const k in p.slice.col || {}) add(k.split(':')[0]);
  add(p.slice.star); return V; }
const exLite = () => { const X = Object.assign({}, doc.shared.exchange || {}); delete X.audit; return X; };   // разбор рентабельности заданий клиенту не нужен
function visible(p) { const V = visStars(p), out = {}, at = k => V.has(+String(k).split(':')[0]);
  for (const [k, col] of Object.entries(doc.shared.npc || {})) if (at(k) || Object.keys(col.npcSubs || {}).some(at)) out['n|' + k] = col;
  for (const t of doc.shared.traders || []) { const S = t.station, st = [S && S.star, t.ship && t.ship.star, t.ship2 && t.ship2.star, t.rescue && t.rescue.star]
      .concat(((S && S.fleet) || []).map(s => s.star), Object.keys((S && S.npcSubs) || {}).map(k => +k.split(':')[0]));
    if (st.some(x => x != null && V.has(+x))) out['t|' + t.id] = t; }
  out.x = exLite(); return out; }
// Сводка всей галактики для карт — тем же кодом игры, на мире сервера: звёзды колоний NPC, станции торговцев, связи порталов, корабли точками,
// задания банка (Npc.taskList / stageKeys — с местами заданий этого игрока)
const trimShip = s => s && { id: s.id, design: s.design, star: s.star, planet: s.planet, landed: !!s.landed, dead: !!s.dead, towedBy: s.towedBy || null, sos: s.sos || null, trader: s.trader, npc: s.npc, home: s.home };
function views(p) { return withView(playerView(p), p, () => {
  const T = now(), H = Colony.hubs('portal'), hs = [...new Set(H.map(h => h.col.star))], links = [];
  for (let i = 0; i < hs.length; i++) for (let j = i + 1; j < hs.length; j++) if (Colony.portalLink(hs[i], hs[j], 0)) links.push([hs[i], hs[j]]);
  return { tasks: safe(Npc.taskList()), stageKeys: safe(Npc.stageKeys(null, World.me())), colonyStars: safe(Npc.colonyStars()), links,
    stations: World.traderList().filter(t => t.station).map(t => ({ id: t.id, colStar: t.colStar, star: t.station.star, planet: t.station.planet, color: Npc.traderColor(t) })),
    ships: Npc.shipsView(T).filter(v => v.kind !== 'own').map(v => Object.assign({}, v, { ship: trimShip(v.ship), job: null })) };
}); }
// ТОЛЬКО ИЗМЕНИВШИЕСЯ ПОЛЯ: сервер помнит, что уже отдал этому игроку (p.sent — версия каждого поля каждого предмета, в памяти), и шлёт
// новый предмет целиком, а знакомый — только изменившиеся поля верхнего уровня ({ $p: 1, set, del }). have — версии предметов у клиента
// (страница перезагрузилась — у неё пусто, и всё видимое уходит целиком). Сводка карт и прочее общее — только когда изменились.
function sharedFor(p, have) { const ents = {}, keep = [], vers = {}, V = visible(p), S = p.sent = (have ? p.sent : null) || {};
  for (const k in V) { const o = V[k], fv = {}; let all = ''; for (const f in o) { const h = hash(JSON.stringify(o[f]) || ''); fv[f] = h; all += f + h; }
    const v = hash(all); keep.push(k); vers[k] = v;
    if (have && have[k] === v) continue;
    const old = have && have[k] && S[k];
    if (!old) ents[k] = JSON.parse(JSON.stringify(o));
    else { const set = {}, del = []; for (const f in fv) if (old[f] !== fv[f]) set[f] = JSON.parse(JSON.stringify(o[f]) || 'null'); for (const f in old) if (!(f in fv)) del.push(f); ents[k] = { $p: 1, set, del }; }
    S[k] = fv; }
  for (const k in S) if (!(k in V)) delete S[k];
  const misc = {}; for (const k in doc.shared) if (!['npc', 'traders', 'exchange'].includes(k)) misc[k] = doc.shared[k];
  Object.assign(misc, { ext: extMap(), others: others(p) });
  const mv = hash(JSON.stringify(misc)), vw = views(p), wv = hash(JSON.stringify(vw)); vers.$misc = mv; vers.$views = wv;
  return { ents, keep, vers, misc: have && have.$misc === mv ? null : misc, views: have && have.$views === wv ? null : vw }; }
// Ссылки на предметы мира в аргументах действия (js/online.js кодирует так же): общий мир — по месту, свои — по номеру
function entity(path_, p) {
  const [kind, a, b] = String(path_).split('|');
  const npc = World.npcList().find(e => e.star + ':' + e.planet === a), tr = () => World.traderList().find(t => String(t.id) === a);
  switch (kind) {
    case 'n': return npc && npc.col;
    case 'ns': return npc && npc.col.npcSubs && npc.col.npcSubs[b];
    case 't': return tr();
    case 'st': return tr() && tr().station;
    case 'sts': return tr() && tr().station && (tr().station.npcSubs || {})[b];
    case 'ts': { const t = tr(); return t && (b === 'r' ? t.rescue : b === '2' ? t.ship2 : t.ship); }
    case 'sf': { const t = tr(); return t && t.station && (t.station.fleet || []).find(s => String(s.id) === b); }
    case 'x': return World.exchange();
    case 'ps': return World.fleet().find(s => String(s.id) === a);
    case 'pc': return (World.raw().col || {})[a];
    case 'su': { const [s, pl] = a.split(':'); return surfaceOf(+s, +pl); }
    case 'tbl': return tbl;
    case 'purse': return { owner: World.me(), get: () => World.crypto || 0, set: v => { World.crypto = v; } };
  }
  return undefined;
}
const decode = (v, p) => v && typeof v === 'object' ? (v.$e != null ? entity(v.$e, p) : Array.isArray(v) ? v.map(x => decode(x, p)) : v) : v;
const ALLOWED = /^(Colony|Ship|Npc|World)\.[A-Za-z]+$/;
function rpc(p, q) {
  if (!ALLOWED.test(q.fn)) return { err: 'нельзя: ' + q.fn };
  if (q.slice) { p.slice = Object.assign(q.slice, { me: p.slice.me }); p.seen = Date.now(); }
  if (q.designs !== undefined) p.designs = q.designs;
  const [obj, name] = q.fn.split('.'), O = ctx[obj], f = O && O[name]; if (typeof f !== 'function') return { err: 'нет функции ' + q.fn };
  let ret, err = null; const touched = (q.args || []).filter(a => a && a.$e && !/^(su|tbl|purse|ps|pc)\|/.test(a.$e + '|')).map(a => a.$e);
  const out = withView(playerView(p), p, () => {
    try { ret = f.apply(O, decode(q.args || [], p)); } catch (e) { err = String(e && e.message || e); console.error('rpc ' + q.fn, e); }
    const ents = {}; for (const e of touched) { const v = entity(e, p); if (v) ents[e] = v; }
    return { ents: JSON.parse(JSON.stringify(ents)), x: JSON.parse(JSON.stringify(exLite())) };
  });
  const pend = p.pending || 0; p.pending = 0;
  return { ret: safe(ret), err, slice: p.slice, ents: out.ents, x: out.x, credit: pend };
}
function safe(v) { try { return JSON.parse(JSON.stringify(v === undefined ? null : v)); } catch (_) { return null; } }
function newPlayer(name) {
  const id = doc.next++, p = { id, name, token: crypto.randomBytes(16).toString('hex'), slice: { me: 'player:' + id }, designs: null, seen: Date.now(), credit: 0 };
  doc.players[id] = p;
  withView(playerView(p), p, () => World.restart());   // старт торговцем у случайной колонии NPC — то же, что «новый старт» одиночной игры
  return p;
}

async function api(req, res, url) {
  const q = Object.fromEntries(url.searchParams), P = url.pathname;
  try {
    if (P === '/api/info') return send(req, res, 200, { players: Object.values(doc.players).filter(p => p.name).map(p => ({ name: p.name, online: online(p) })),
      free: Object.values(doc.players).some(p => !p.name), beatMs: Math.round(beatMs), beats });
    if (P === '/api/join' && req.method === 'POST') {
      const b = await readBody(req), name = String(b.name || '').trim().slice(0, 24);
      if (!name) return send(req, res, 400, { err: 'нужно имя' });
      let p = Object.values(doc.players).find(x => x.name === name);
      if (p && p.token !== b.token) return send(req, res, 403, { err: 'имя занято' });
      if (!p && b.claim) { p = Object.values(doc.players).find(x => !x.name); if (p) { p.name = name; p.token = crypto.randomBytes(16).toString('hex'); } }
      if (!p) p = newPlayer(name);
      doc.shared.names = doc.shared.names || {}; doc.shared.names[p.slice.me] = name;
      saveDoc();
      return send(req, res, 200, { id: p.id, token: p.token, name: p.name, me: p.slice.me });
    }
    const [hid, htok] = String(req.headers['x-ouro'] || '').split(':'), p = auth({ id: hid, token: htok });   // номер и ключ — в заголовке, не в адресе
    if (!p) return send(req, res, 403, { err: 'не вошли' });
    const body = req.method === 'POST' ? await readBody(req) : {};
    if (P === '/api/state') { p.seen = Date.now(); foldCredit(p); p.pending = 0; return send(req, res, 200, { shared: sharedFor(p, null), slice: p.slice, designs: p.designs, at: now() }); }
    if (P === '/api/shared') { p.seen = Date.now(); return send(req, res, 200, { shared: sharedFor(p, body.have || null), at: now() }); }
    if (P === '/api/push') { p.slice = Object.assign(body.slice || p.slice, { me: p.slice.me }); if (body.designs !== undefined) p.designs = body.designs; p.seen = Date.now();
      foldCredit(p); const d = p.pending || 0; p.pending = 0; return send(req, res, 200, { credit: d }); }
    if (P === '/api/rpc') return send(req, res, 200, rpc(p, body));
    return send(req, res, 404, { err: 'нет такого' });
  } catch (e) { console.error(e); return send(req, res, 500, { err: String(e && e.message || e) }); }
}

// ---------- запуск ----------
console.log('догоняю мир до настоящего времени…');
{ const end = now(); let t = Math.max(doc.at || end, end - 7 * 86400000), n = 0; const T0 = Date.now();   // не больше недели
  while (t < end) { t = Math.min(end, t + ctx.COL.TICK_MS); withView(beatView(), null, () => Npc.beat(tbl, surfaceOf, t, 0)); n++; }
  console.log('догнано тактов: ' + n + ' за ' + ((Date.now() - T0) / 1000).toFixed(1) + ' с'); }
setInterval(tick, TICK_MS);
setInterval(() => { try { saveDoc(); } catch (e) { console.error('запись мира', e); } }, SAVE_MS);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { try { saveDoc(); console.log('мир записан'); } catch (_) {} process.exit(0); });
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) return api(req, res, url);
  return handle(req, res);
}).listen(PORT, () => {
  console.log('сервер игры: http://localhost:' + PORT);
  for (const list of Object.values(os.networkInterfaces())) for (const a of list) if (a.family === 'IPv4' && !a.internal) console.log('по сети: http://' + a.address + ':' + PORT);
});
