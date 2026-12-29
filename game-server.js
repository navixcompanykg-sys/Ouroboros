// СЕРВЕР СЕТЕВОЙ ИГРЫ (просьба пользователя 2026-12-29: «собирай полноценный сервер», «сервер живёт независимо, чтоб другой игрок мог
// подключиться к той же вселенной»). Запуск: node game-server.js (порт 8080, PORT= — другой). Раздаёт всё то же, что serve.js, и держит МИР:
//   • общий мир — колонии NPC, торговцы и станции, биржа и банк, груз в космосе — живёт здесь круглые сутки: тот же Npc.beat, что пульс
//     страницы (js/heartbeat.js), по настоящим часам, браузеры его не считают;
//   • СРЕЗ ИГРОКА — У СЕРВЕРА (План «Ядро игры», шаг 7): страница шлёт КОМАНДЫ ядра (Ship.harvest, Colony.build, World.setShip…), сервер исполняет
//     их тем же кодом и ведёт хозяйство всех игроков — в сети и нет (шаги такта ядра hull, fleet, ship, colonies); страница считает то же наперёд,
//     изменённые сервером корабли, колонии и кошелёк приходят поправкой (own). Прежде срез вёл браузер (присылал раз в 5 с), без него — сервер (тот же
//     Routes.tickWorld / Ship.advance / Colony.advance, что пульс страницы);
//   • действие игрока над общим миром (сделка с колонией NPC, биржа, задания банка, склад внаём, груз в космосе) выполняет сервер:
//     js/online.js пересылает вызов функции, сервер зовёт ту же функцию игры на своём мире и возвращает ответ.
//   • обмен — ПОСТОЯННЫМ СОЕДИНЕНИЕМ (WebSocket /api/ws, рукопожатие и кадры RFC 6455 здесь же, без пакетов; сжатие permessage-deflate):
//     сервер сам присылает изменения видимого после каждого такта и после действий игроков; клиент шлёт по нему свой срез.
//     Нет соединения — прежний опрос /api/push + /api/shared.
//   • NPC видят флоты всех игроков (World.fleetsHook): спасают корабли в SOS, берут на трос, угоняют, разбирают останки. Такая правка в срезе
//     игрока, который в сети, — поправка с номером (p.rev): странице уходят изменённые корабли и колонии, присылка со старым номером их не затирает.
//   • МЕСТО КОРАБЛЕЙ ИГРОКА — У СЕРВЕРА: звезду, планету, посадку и межзвёздный перелёт меняют только приказы страницы (order), сервер их проверяет
//     и исполняет тем же World.setShip / setCurrent / setTravel; в присланном срезе эти поля берутся серверные.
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
for (const f of ['js/core.js', 'js/data.js', 'js/gen.js', 'js/galaxy-gen.js', 'js/hexsphere.js', 'js/surface.js', 'js/ships.js', 'js/flight.js', 'js/components.js', 'js/parts-preset.js',
  'js/world.js', 'js/colony.js', 'js/routes.js', 'js/npc.js', 'js/combat.js', 'js/streams.js', 'js/scene3d.js', 'js/battle-sim.js', 'js/autotask.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var ').replace(/^let /gm, 'var '), ctx, { filename: f });
const { World, Npc, Colony, Ship, Routes, Core } = ctx;
const tbl = ctx.loadParts(JSON.parse(fs.readFileSync(path.join(DATA, 'parts.json'), 'utf8')));
Colony.setHoldUnit(ctx.partParam(tbl, 'cargo', 'capSolid', 1) + ctx.partParam(tbl, 'cargo', 'capGas', 1));
Colony.setMasses(tbl);
Colony.setPrices(JSON.parse(fs.readFileSync(path.join(DATA, 'prices.json'), 'utf8')));
const surfaces = {};
const surfaceOf = (star, planet) => { const k = star + ':' + planet; if (surfaces[k] !== undefined) return surfaces[k];
  const g = World.galaxy().stars[star], p = g && ctx.sysBody(ctx.generateSystem(g), planet); return (surfaces[k] = p ? ctx.generateSurface(p, g) : null); };
const now = () => GDate.now();
Core.setSurfaces(surfaceOf);   // адреса поверхностей ядра (surface:<звезда>:<планета>)

// ---------- мир: общий + срезы игроков ----------
function deadDummy() { return { id: -1, dead: true, scrapped: true, design: null, star: 0, planet: null, cargo: {} }; }   // World.fleet() не пустой — иначе он заводит стартовый корабль
function loadDoc() {
  if (fs.existsSync(FILE)) { const d = JSON.parse(fs.readFileSync(FILE, 'utf8')); for (const p of Object.values(d.players || {})) delete p.sent; return d; }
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
// в сети — открыто соединение или были сообщения последние 30 с
const online = p => [...conns].some(w => w.p === p && w.open) || Date.now() - (p.seen || 0) < ONLINE_MS;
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
// Флоты игроков для NPC (World.playerFleets → Npc.allShips/boxShips): все игроки, у каждого свой хозяин; останки — живущие (как World.wrecks)
World.fleetsHook = () => Object.values(doc.players).filter(p => p.slice.fleet).map(p => ({ owner: p.slice.me, fleet: p.slice.fleet,
  wrecks: (p.slice.wrecks || []).filter(s => !s.scrapped && now() - (s.deadAt || 0) < World.WRECK_MS) }));
// Колонии всех игроков (World.playerColonies → задания игроков в Npc.taskList, колонии игроков как рынок торговцев NPC)
World.colsHook = () => Object.values(doc.players).flatMap(p => Object.entries(p.slice.col || {}).map(([k, col]) => { const [s, pl] = k.split(':').map(Number); return { star: s, planet: pl, col }; }));
function withView(st, p, fn) { World.adopt(st); try { return fn(); } finally { takeBack(World.raw(), p); } }

// ---------- правки сервера в срезе игрока, который в сети ----------
// Срез игрока в сети ведёт браузер и присылает целиком, но такт мира тоже меняет корабли и колонии игрока (NPC: спасатель кормит корабль в SOS,
// берёт на трос, угоняет, разбирает останки). Такая правка — поправка: номер p.rev растёт, странице уходят изменённые корабли и колонии (own),
// она кладёт их на место; присылка с номером меньше p.rev берёт поправленное у сервера, а не своё.
const fixLog = new Map();   // номер игрока → [{ rev, ids }], ids: 's<номер корабля>', 'c<звезда:планета>' (в памяти; нет записи — поправка целиком)
const sliceShips = sl => (sl.fleet || []).concat(sl.wrecks || []);
function sliceSig(p) { const m = {};
  for (const s of sliceShips(p.slice)) m['s' + s.id] = hash(JSON.stringify(s));
  for (const k in p.slice.col || {}) m['c' + k] = hash(JSON.stringify(p.slice.col[k]));
  return m; }
function fixIds(p, rev) { const L = fixLog.get(p.id) || []; if (!L.length || L[0].rev > rev + 1) return null;
  const ids = new Set(); for (const f of L) if (f.rev > rev) for (const i of f.ids) ids.add(i); return ids; }
function ownMsg(p, rev) { const ids = fixIds(p, rev), has = k => !ids || ids.has(k);
  const sl = p.slice;
  return { t: 'own', rev: p.rev || 0, ack: p.ordAck || 0, ships: sliceShips(sl).filter(s => has('s' + s.id)),
    col: Object.fromEntries(Object.entries(sl.col || {}).filter(([k]) => has('c' + k))),
    place: { star: sl.star, ship: sl.ship || null, travel: sl.travel || null, active: sl.active }, crypto: sl.crypto }; }
function noteFix(p, ids, extra) { p.rev = (p.rev || 0) + 1; const L = fixLog.get(p.id) || []; L.push({ rev: p.rev, ids }); fixLog.set(p.id, L.slice(-100));
  fixStat.n++; const m = Object.assign(ownMsg(p, p.rev - 1), extra || {}); for (const ws of conns) if (ws.p === p) ws.send(m); lastFix.set(p.id, m); }
const lastFix = new Map();   // последняя поправка игрока — для ответа опросу (в памяти)
const fixStat = { n: 0 };

// ---------- МЕСТО КОРАБЛЯ — У СЕРВЕРА (План «Сетевая игра» п. 1, первый кусок) ----------
// Приказ страницы { n, k, id, … }: n — номер (растёт, повтор пропускается), k — land (сесть на o.planet), orbit (на орбиту o.planet: взлёт или прилёт),
// depart (в полёт по системе), travel (межзвёздный перелёт к o.to начат), arrive (прибыл к звезде o.to; o.tp — телепортом). Сервер проверяет
// переход по своему срезу и исполняет его тем же кодом World. Путь по системе сервер не ведёт (План п. 3а) — проверяются переходы, не путь.
// Корабль в авторейсе (ship.route) ведёт страница — авторейсы приказами пока не идут.
const WARP_MIN = 0.7;   // межзвёздный переход не короче 0,7 × PLAYER_WARP_S от приказа «перелёт начат» (запас на задержку и кадры) — допущение
function bodyAt(star, i) { const g = World.galaxy().stars[star]; if (!g) return null; try { return ctx.sysBody(ctx.generateSystem(g), i); } catch (_) { return null; } }
function placeCheck(p, o, sh) {
  if (sh.towedBy) return 'корабль на тросе — летит с ремонтником';
  const sos = Ship.sosOf(sh), hit = () => World.hitLeft() > 0;
  switch (o.k) {
    case 'land': {
      if (sh.planet === o.planet && sh.landed) return null;
      if (sh.planet !== o.planet || o.planet == null) return 'посадка не с орбиты этой планеты';
      const b = bodyAt(sh.star, o.planet), T = b && ctx.PLANET_TYPES[b.type];
      if (b && !b.station && T && !T.landable) return 'на это тело не сесть';
      return hit() ? 'под обстрелом — посадка запрещена' : null; }
    case 'orbit':
      if (sh.planet === o.planet && !sh.landed) return null;
      if (sh.landed && sh.planet !== o.planet) return 'взлёт не с той планеты';
      return sh.landed && sos ? 'SOS — взлёт невозможен' : null;
    case 'depart':
      if (sh.planet == null) return null;
      if (sh.landed) return 'сначала взлёт';
      return sos ? 'SOS — корабль стоит' : null;
    case 'travel':
      if (sh.landed) return 'сначала взлёт';
      if (o.from !== sh.star) return 'перелёт не из той системы';
      if (sos) return 'SOS — корабль стоит';
      return hit() ? 'под обстрелом — уход из системы запрещён' : null;
    case 'arrive': {
      if (o.to === sh.star) return null;
      const G = World.galaxy().stars, a = G[sh.star], b = G[o.to]; if (!a || !b) return 'нет такой звезды';
      if (o.tp) { if (p.tpOk && Date.now() - p.tpOk < 60000) { p.tpOk = 0; return null; }   // команда Ship.teleportSpend прошла — заряд списан
        const c = Ship.teleportCheck(tbl, sh, Math.hypot(b.x - a.x, b.y - a.y), now()); return c.ok ? null : 'телепорт: ' + c.why; }
      if (!p.trip || p.trip.to !== o.to || p.trip.from !== sh.star) return 'перелёта к этой звезде не было';
      return Date.now() - p.trip.t0 < ctx.PLAYER_WARP_S * 1000 * WARP_MIN ? 'перелёт быстрее возможного' : null; }
  }
  return 'неизвестный приказ';
}
function placeApply(p, o) {
  return withView(playerView(p), p, () => {
    const sl = World.raw(), sh = (sl.fleet || []).find(s => s.id === o.id);
    if (!sh || sh.dead) return 'нет такого корабля';
    sl.active = o.id;   // приказ — активному кораблю страницы (World.setShip/setCurrent действуют на активный)
    if (!sh.route) { const why = placeCheck(p, o, sh); if (why) return why; }
    switch (o.k) {
      case 'land': World.setShip(o.planet, true); break;
      case 'orbit': World.setShip(o.planet, false); break;
      case 'depart': World.setShip(null); break;
      case 'travel': p.trip = { from: sh.star, to: o.to, t0: Date.now() }; break;
      case 'arrive': if (o.to !== sh.star) { World.setCurrent(o.to); World.setTravel(null); p.trip = null; } break;
    }
    return null;
  });
}
// ---------- КОМАНДЫ СТРАНИЦЫ (План «Ядро игры», шаг 7) ----------
// Команда { n, name: 'Модуль.метод', args } — то, что страница исполнила у себя (js/online.js по событию ядра 'command'); сервер исполняет ту же
// команду на своём мире (аргументы — адресами, как у /api/rpc). Номера растут, исполненные пропускаются (страница повторяет неподтверждённые
// в /api/rpc и опросе). Место корабля (World.setShip / setCurrent / setTravel) — через проверку перехода (placeCheck), отказ — поправкой rejected.
// Изменённое командами — поправкой own (страница сверяет предсказание).
const PLACE_CMD = new Set(['World.setShip', 'World.setCurrent', 'World.setTravel']), cmdStat = { ok: 0, no: 0, last: null };
function placeCmd(p, c) {
  const sl = p.slice, a = (sl.fleet || []).find(s => s.id === sl.active) || (sl.fleet || [])[0]; if (!a) return 'нет корабля';
  const A = c.args || [];
  if (c.name === 'World.setShip') { const planet = A[0] == null ? null : A[0], landed = !!A[1];
    if (a.planet === planet && !!a.landed === landed) return null;
    return placeApply(p, { id: a.id, k: planet == null ? 'depart' : landed ? 'land' : 'orbit', planet }); }
  if (c.name === 'World.setCurrent') { const to = A[0]; if (to === a.star) return null;
    return placeApply(p, { id: a.id, k: 'arrive', to, tp: !!(sl.arrival && sl.arrival.tp) }); }
  const t = A[0];   // World.setTravel: начало перелёта — проверка; ход перелёта — только к принятой цели
  if (t && !sl.travel) { const why = placeApply(p, { id: a.id, k: 'travel', from: t.from, to: t.to }); if (why) return why; }
  else if (t && p.trip && t.to !== p.trip.to) return 'перелёт не к той звезде';
  return withView(playerView(p), p, () => { World.setTravel(t || null); return null; });
}
function runCmd(p, c) {
  return withView(playerView(p), p, () => {
    const [o, m] = c.name.split('.'), O = ctx[o]; if (!O || typeof O[m] !== 'function') return 'нет команды ' + c.name;
    const r = O[m].apply(O, decode(c.args || [], p));
    if (c.name === 'Ship.teleportSpend' && r && r.ok) p.tpOk = Date.now();   // заряд телепорта списан — прибытие телепортом засчитывается
    return null;
  });
}
function cmds(p, list) {
  const L = (list || []).filter(c => c && typeof c.n === 'number' && typeof c.name === 'string' && c.n > (p.ordAck || 0)).sort((a, b) => a.n - b.n);
  if (!L.length) return;
  const was = sliceSig(p);
  for (const c of L) {
    if (c.n <= (p.ordAck || 0)) continue; p.ordAck = c.n; p.seen = Date.now();
    let why = null;
    if (!ALLOWED.test(c.name)) why = 'нельзя: ' + c.name;
    else try { why = PLACE_CMD.has(c.name) ? placeCmd(p, c) : runCmd(p, c); } catch (e) { why = 'ошибка: ' + (e && e.message || e); console.error('команда ' + c.name, e); }
    if (why) { cmdStat.no++; cmdStat.last = c.name + ': ' + why; noteFix(p, ['s' + (p.slice.active || 0)], { rejected: { n: c.n, k: c.name, why } }); }
    else cmdStat.ok++;
  }
  const now_ = sliceSig(p), ids = Object.keys(now_).filter(k => was[k] !== now_[k]);
  if (ids.length) noteFix(p, ids);
}

// ---------- такт мира ----------
let beatMs = 0, beats = 0;
function tick() {
  const t0 = performance.now(), T = now();
  const sig = new Map(); for (const p of Object.values(doc.players)) if (online(p) && p.slice.fleet) sig.set(p, sliceSig(p));
  try { withView(beatView(), null, () => Core.tick(T, { tbl, surfaceOf, budget: BEAT_BUDGET, only: ['npc'] })); } catch (e) { console.error('такт мира', e); }
  // хозяйство КАЖДОГО игрока — у сервера (шаги такта ядра, тот же код, что пульс страницы); страница игрока в сети считает то же наперёд
  for (const p of Object.values(doc.players)) { if (!p.slice.fleet) continue;
    try { withView(playerView(p), p, () => Core.tick(T, { tbl, surfaceOf, only: ['hull', 'fleet', 'tasks', 'ship', 'colonies'] })); } catch (e) { console.error('игрок ' + p.id, e); } }
  for (const [p, was] of sig) { const now_ = sliceSig(p), ids = Object.keys(now_).filter(k => was[k] !== now_[k]); if (ids.length) noteFix(p, ids); }
  beatMs = performance.now() - t0; beats++;
  broadcast();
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
  // колонии ДРУГИХ игроков у видимых звёзд — если с ними можно торговать или сдать задание (автоуправление, задания)
  for (const q of Object.values(doc.players)) if (q !== p) for (const [k, col] of Object.entries(q.slice.col || {})) if ((col.mgmt || col.ptasks) && at(k)) out['oc|' + k] = col;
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
// Сеанс — одна открытая страница игрока (номер sid придумывает страница): что ей уже отдано. В памяти, на диск не пишется; две вкладки
// одного игрока не путают друг другу версии. Брошенный сеанс забывается через 10 минут.
const sessions = new Map();
function sessOf(p, sid) { const k = p.id + ':' + String(sid || 'http').slice(0, 40); let S = sessions.get(k);
  if (!S) sessions.set(k, S = { sent: {}, have: null, keep: '', p }); S.at = Date.now(); return S; }
// ТОЛЬКО ИЗМЕНИВШИЕСЯ ПОЛЯ: сервер помнит, что уже отдал этой странице (sess.sent — версия каждого поля каждого предмета), и шлёт
// новый предмет целиком, а знакомый — только изменившиеся поля верхнего уровня ({ $p: 1, set, del }). have — версии предметов у клиента
// (страница перезагрузилась — у неё пусто, и всё видимое уходит целиком). Сводка карт и прочее общее — только когда изменились.
function sharedFor(p, sess, have) { const ents = {}, keep = [], vers = {}, V = visible(p), S = sess.sent = (have ? sess.sent : null) || {};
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
// ---------- постоянное соединение: WebSocket (RFC 6455) без сторонних пакетов ----------
// Рукопожатие: ответ = base64(sha1(ключ + GUID)). Кадр: FIN|RSV1|код, длина (7 бит / 16 / 64), у клиента — маска 4 байта. Сжатие (RFC 7692,
// permessage-deflate без общего словаря): кадр сервера длиннее 256 байт — deflate с SYNC_FLUSH без хвоста 00 00 FF FF и отметкой RSV1;
// браузер разжимает сам. Ключ игрока идёт первым сообщением (hello), а не в адресе. Пинг раз в 20 с, молчит 60 с — соединение закрыто.
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11', WS_MAX = 16e6, WS_TAIL = Buffer.from([0, 0, 0xff, 0xff]), Z_SYNC = zlib.constants.Z_SYNC_FLUSH;
const conns = new Set(), wsStat = { out: 0, in: 0, msgs: 0 };
function wsFrame(op, data, rsv) { const n = data.length; let h;
  if (n < 126) { h = Buffer.alloc(2); h[1] = n; } else if (n < 65536) { h = Buffer.alloc(4); h[1] = 126; h.writeUInt16BE(n, 2); }
  else { h = Buffer.alloc(10); h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
  h[0] = 0x80 | (rsv || 0) | op; return Buffer.concat([h, data]); }
function wsAccept(req, sock) {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') { sock.destroy(); return null; }
  const deflate = /permessage-deflate/.test(req.headers['sec-websocket-extensions'] || '');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
    crypto.createHash('sha1').update(key + WS_GUID).digest('base64') + '\r\n' +
    (deflate ? 'Sec-WebSocket-Extensions: permessage-deflate; server_no_context_takeover; client_no_context_takeover\r\n' : '') + '\r\n');
  sock.setNoDelay(true);
  const ws = { open: true, deflate, last: Date.now(), out: 0, in: 0, onmsg: null, onclose: null };
  const raw = b => { if (!ws.open) return; ws.out += b.length; wsStat.out += b.length; sock.write(b); };
  ws.send = obj => { let d = Buffer.from(JSON.stringify(obj)), rsv = 0;
    if (deflate && d.length > 256) { const z = zlib.deflateRawSync(d, { level: 4, finishFlush: Z_SYNC }); d = z.subarray(0, z.length - 4); rsv = 0x40; }
    wsStat.msgs++; raw(wsFrame(1, d, rsv)); };
  ws.ping = () => raw(wsFrame(9, Buffer.alloc(0)));
  const end = () => { if (!ws.open) return; ws.open = false; conns.delete(ws); try { ws.onclose && ws.onclose(); } catch (e) { console.error(e); } };
  ws.close = code => { if (!ws.open) return; const b = Buffer.alloc(2); b.writeUInt16BE(code || 1000); raw(wsFrame(8, b)); end(); sock.end(); };
  let buf = Buffer.alloc(0), parts = [], comp = false, size = 0;
  sock.on('data', d => { ws.in += d.length; wsStat.in += d.length; buf = buf.length ? Buffer.concat([buf, d]) : d;
    while (buf.length >= 2) {
      const b0 = buf[0], b1 = buf[1], op = b0 & 15; let n = b1 & 127, o = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); o = 4; }
      else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); o = 10; }
      if (!(b1 & 0x80) || n > WS_MAX) return ws.close(n > WS_MAX ? 1009 : 1002);   // кадр клиента обязан быть с маской
      if (buf.length < o + 4 + n) return;
      const m = buf.subarray(o, o + 4), p = Buffer.from(buf.subarray(o + 4, o + 4 + n)); for (let i = 0; i < n; i++) p[i] ^= m[i & 3];
      buf = buf.subarray(o + 4 + n); ws.last = Date.now();
      if (op === 8) { ws.close(1000); return; }
      if (op === 9) { raw(wsFrame(10, p)); continue; }
      if (op === 10) continue;
      if (op !== 0) { parts = []; size = 0; comp = !!(b0 & 0x40); }
      parts.push(p); size += n; if (size > WS_MAX) return ws.close(1009);
      if (!(b0 & 0x80)) continue;
      let msg = Buffer.concat(parts); parts = [];
      try { if (comp) msg = zlib.inflateRawSync(Buffer.concat([msg, WS_TAIL]), { finishFlush: Z_SYNC });
        ws.onmsg && ws.onmsg(JSON.parse(msg.toString('utf8'))); } catch (e) { console.error('ws', e && e.message || e); }
    } });
  sock.on('close', end); sock.on('error', end);
  conns.add(ws); return ws;
}
setInterval(() => { const T = Date.now(); for (const ws of conns) if (T - ws.last > 60000) ws.close(1001); else ws.ping();
  for (const [k, S] of sessions) if (T - S.at > 600000 && ![...conns].some(w => w.sess === S)) sessions.delete(k); }, 20000);
// Обмен по соединению: hello {id, token, sid, have, rev} — вход и версии того, что у страницы уже есть; push {slice, designs} — свой срез (как /api/push);
// cmd {list} — команды ядра страницы (cmds); designs — сборки кораблей; ping — «в сети»; lost {keys} — части предмета не к чему приложить (следующий раз — целиком). Сервер шлёт shared — изменения видимого (как /api/shared), credit — деньги,
// own {rev, ack, ships, col, place, rejected?} — поправки сервера в своём срезе (push, rev — номер последней приложенной поправки);
// order {o} — приказ места корабля (orders), отказ приходит поправкой с rejected.
function wsSession(ws) {
  ws.onmsg = m => {
    if (m.t === 'hello') { const p = auth(m); if (!p) { ws.send({ t: 'err', err: 'не вошли' }); return ws.close(4003); }
      ws.p = p; ws.sess = sessOf(p, m.sid); ws.sess.have = m.have && Object.keys(m.have).length ? m.have : null; p.seen = Date.now();
      if ((m.rev || 0) < (p.rev || 0)) ws.send(ownMsg(p, m.rev || 0));   // поправки, пропущенные за обрыв
      return update(ws, true); }
    if (m.t === 'tq') { ws.send({ t: 'tr', c: m.c, s: Date.now() }); return; }   // общие часы (js/online.js)
    const p = ws.p; if (!p) return;
    if (m.t === 'kin') { liveKin(ws, p, m); return; }
    if (m.t === 'cmd') { cmds(p, m.list); return; }
    if (m.t === 'designs') { p.designs = m.designs; return; }
    if (m.t === 'ping') { p.seen = Date.now(); foldCredit(p); const d = p.pending || 0; p.pending = 0; if (d) ws.send({ t: 'credit', credit: d }); }
    else if (m.t === 'lost') { const h = ws.sess.have || {}; for (const k of m.keys || []) delete h[k]; }
  };
}
// ЖИВАЯ СИСТЕМА (План «Бой в живой системе», шаг 1): движение корабля в системе (kin — положение, скорость, курс, высота, тяга, состояние, ts — общее время
// системы) — сразу всем страницам других игроков в той же системе (ws.kinStar — система, откуда страница шлёт своё). Корабль — корабль игрока у этой звезды
// по срезу сервера. Сборка корпуса (D, номер dv) — каждой странице один раз, сервер помнит последнюю (liveDesigns, в памяти).
const liveDesigns = new Map(), liveStat = { in: 0, out: 0 };
const r1 = v => Math.round(v * 10) / 10, r3 = v => Math.round(v * 1000) / 1000;
function liveKin(ws, p, m) {
  const sh = (p.slice.fleet || []).find(s => s.id === m.id);
  if (!sh || sh.dead || sh.star !== m.star || ![m.x, m.y, m.vx, m.vy, m.ts].every(v => typeof v === 'number' && isFinite(v))) return;
  ws.kinStar = m.star; p.seen = Date.now(); liveStat.in++;
  const dk = p.id + '|' + m.dv; if (m.D && m.D.decks) liveDesigns.set(dk, m.D);
  const out = { t: 'kin', me: p.slice.me, name: p.name, id: m.id, design: String(m.design || ''), dv: m.dv, star: m.star, x: r1(m.x), y: r1(m.y), vx: r1(m.vx), vy: r1(m.vy),
    hd: r3(m.hd || 0), h: r1(m.h || 0), th: m.th ? 1 : 0, st: m.st, at: m.at == null ? null : m.at, ts: r3(m.ts) }, D = liveDesigns.get(dk);
  for (const w of conns) { if (!w.open || !w.p || w.p === p || w.kinStar !== m.star) continue;
    w.liveD = w.liveD || new Set(); liveStat.out++;
    if (D && !w.liveD.has(dk)) { w.liveD.add(dk); w.send(Object.assign({ D }, out)); } else w.send(out); }
}
// Изменения видимого — странице по соединению; ничего не изменилось — ничего не шлётся
function update(ws, force) { if (!ws.open || !ws.p) return;
  const S = ws.sess, sh = sharedFor(ws.p, S, S.have), keep = sh.keep.join(',');
  S.have = sh.vers;
  if (!force && !Object.keys(sh.ents).length && !sh.misc && !sh.views && keep === S.keep) return;
  S.keep = keep; ws.send({ t: 'shared', shared: sh, at: now() }); }
function broadcast() { for (const ws of conns) try { update(ws); } catch (e) { console.error('рассылка', e); } }
let soon = null; const broadcastSoon = () => { if (!soon) soon = setTimeout(() => { soon = null; broadcast(); }, 100); };   // несколько действий подряд — одна рассылка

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
    case 'oc': { for (const q of Object.values(doc.players)) { const c = (q.slice.col || {})[a]; if (c) return c; } return null; }
    case 'ps': return World.fleet().find(s => String(s.id) === a);
    case 'pc': return (World.raw().col || {})[a];
    case 'su': { const [s, pl] = a.split(':'); return surfaceOf(+s, +pl); }
    case 'hx': { const [s, pl] = a.split(':'), S = surfaceOf(+s, +pl); return S ? S.hexes[+b] : null; }
    case 'tbl': return tbl;
    case 'purse': return { owner: World.me(), get: () => World.crypto || 0, set: v => { World.crypto = v; } };
  }
  return undefined;
}
const decode = (v, p) => v && typeof v === 'object' ? (v.$e != null ? entity(v.$e, p) : Array.isArray(v) ? v.map(x => decode(x, p)) : v) : v;
const ALLOWED = /^(Colony|Ship|Npc|World)\.[A-Za-z]+$/;
function rpc(p, q) {
  if (!ALLOWED.test(q.fn)) return { err: 'нельзя: ' + q.fn };
  cmds(p, q.cmds); p.seen = Date.now();
  if (q.designs !== undefined) p.designs = q.designs;
  const [obj, name] = q.fn.split('.'), O = ctx[obj], f = O && O[name]; if (typeof f !== 'function') return { err: 'нет функции ' + q.fn };
  let ret, err = null; const touched = (q.args || []).filter(a => a && a.$e && !/^(su|tbl|purse|ps|pc)\|/.test(a.$e + '|')).map(a => a.$e);
  const out = withView(playerView(p), p, () => {
    try { ret = f.apply(O, decode(q.args || [], p)); } catch (e) { err = String(e && e.message || e); console.error('rpc ' + q.fn, e); }
    const ents = {}; for (const e of touched) { const v = entity(e, p); if (v) ents[e] = v; }
    return { ents: JSON.parse(JSON.stringify(ents)), x: JSON.parse(JSON.stringify(exLite())) };
  });
  const pend = p.pending || 0; p.pending = 0;
  return { ret: safe(ret), err, slice: p.slice, rev: p.rev || 0, ack: p.ordAck || 0, ents: out.ents, x: out.x, credit: pend };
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
      free: Object.values(doc.players).some(p => !p.name), beatMs: Math.round(beatMs), beats, ws: { conns: conns.size, ...wsStat }, fix: fixStat, cmds: cmdStat, live: liveStat });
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
    const sid = req.headers['x-ouro-sid'];
    if (P === '/api/state') { p.seen = Date.now(); foldCredit(p); p.pending = 0; const S = sessOf(p, sid), sh = sharedFor(p, S, null); S.have = sh.vers; S.keep = sh.keep.join(',');
      return send(req, res, 200, { shared: sh, slice: p.slice, designs: p.designs, rev: p.rev || 0, ack: p.ordAck || 0, at: now() }); }
    if (P === '/api/shared') { p.seen = Date.now(); const S = sessOf(p, sid), sh = sharedFor(p, S, body.have || null); S.have = sh.vers; return send(req, res, 200, { shared: sh, at: now() }); }
    if (P === '/api/push') { cmds(p, body.cmds); if (body.designs !== undefined) p.designs = body.designs; p.seen = Date.now();
      foldCredit(p); const d = p.pending || 0; p.pending = 0;
      const own = (body.rev || 0) < (p.rev || 0) ? Object.assign(ownMsg(p, body.rev || 0), (L => L && L.rejected && L.rev > (body.rev || 0) ? { rejected: L.rejected } : {})(lastFix.get(p.id))) : null;
      return send(req, res, 200, { credit: d, own, ack: p.ordAck || 0 }); }
    if (P === '/api/rpc') { const r = rpc(p, body); broadcastSoon(); return send(req, res, 200, r); }   // последствия действия — всем, кто их видит
    return send(req, res, 404, { err: 'нет такого' });
  } catch (e) { console.error(e); return send(req, res, 500, { err: String(e && e.message || e) }); }
}

// ---------- запуск ----------
console.log('догоняю мир до настоящего времени…');
{ const end = now(); let t = Math.max(doc.at || end, end - 7 * 86400000), n = 0; const T0 = Date.now();   // не больше недели
  while (t < end) { t = Math.min(end, t + ctx.COL.TICK_MS); withView(beatView(), null, () => Core.tick(t, { tbl, surfaceOf, budget: 0, only: ['npc'] })); n++; }
  console.log('догнано тактов: ' + n + ' за ' + ((Date.now() - T0) / 1000).toFixed(1) + ' с'); }
setInterval(tick, TICK_MS);
setInterval(() => { try { saveDoc(); } catch (e) { console.error('запись мира', e); } }, SAVE_MS);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { try { saveDoc(); console.log('мир записан'); } catch (_) {} process.exit(0); });
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) return api(req, res, url);
  return handle(req, res);
}).on('upgrade', (req, sock) => {
  if (new URL(req.url, 'http://x').pathname !== '/api/ws') return sock.destroy();
  const ws = wsAccept(req, sock); if (ws) wsSession(ws);
}).listen(PORT, () => {
  console.log('сервер игры: http://localhost:' + PORT);
  for (const list of Object.values(os.networkInterfaces())) for (const a of list) if (a.family === 'IPv4' && !a.internal) console.log('по сети: http://' + a.address + ':' + PORT);
});
