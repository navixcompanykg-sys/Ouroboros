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
const PLAYER_KEYS = ['me', 'star', 'trader', 'crypto', 'fleet', 'active', 'ship', 'col', 'travel', 'arrival', 'design', 'fuel', 'hostile', 'wrecks', 'faction', 'dip', 'pickStart', 'poiKnown', 'poiMarks', 'raids', 'priceNotes'];   // фракция и дипломатия — свои у игрока (Dip); коды маяков и врат — свои (poiKnown)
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
  'js/world.js', 'js/colony.js', 'js/routes.js', 'js/npc.js', 'js/law.js', 'js/combat.js', 'js/streams.js', 'js/scene3d.js', 'js/battle-sim.js', 'js/battle-net.js', 'js/autotask.js'])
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
  const tmp = FILE + '.tmp'; doc.at = now();   // по часам мира (сдвиг — doc.shared.clock, см. «простой не больше суток»)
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
const waiting = s => !!(s && (s.sleep || s.parkTo));   // ожидание (уход игрока, ТЗ §11.8): корабля не видят NPC и другие игроки
World.fleetsHook = () => Object.values(doc.players).filter(p => p.slice.fleet).map(p => ({ owner: p.slice.me, designs: p.designs, fleet: p.slice.fleet.filter(s => !waiting(s)),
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
  ships: (p.slice.fleet || []).filter(s => !s.dead && !waiting(s)).map(s => ({ id: s.id, design: s.design, star: s.star, planet: s.planet, landed: !!s.landed, route: !!s.route })),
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
    ships: Npc.shipsView(T).filter(v => v.kind !== 'own').map(v => Object.assign({}, v, { ship: trimShip(v.ship), job: null })),
    // ПЕРЕЛЁТЫ ДРУГИХ ИГРОКОВ (слово пользователя 2027-01-01: «когда корабль игрока перелетает от звезды к звезде, тоже рисуй его перемещение на карте
    // галактики… перелёт будет занимать 10 секунд; так игроки друг друга хотя бы видеть будут и суету вокруг каких-то звёзд»): откуда, куда, когда начат
    trips: Object.values(doc.players).filter(q => q !== p && q.trip && Date.now() - q.trip.t0 < ctx.PLAYER_WARP_S * 3000)
      .map(q => ({ me: q.slice.me, name: q.name || 'игрок', from: q.trip.from, to: q.trip.to, t0: q.trip.t0 })) };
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
  ws.queued = () => sock.writableLength;   // не ушло в сеть, байт — медленному соединению состояние боя не копим (batSend)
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
      wake(p);
      ws.p = p; ws.sess = sessOf(p, m.sid); ws.sess.have = m.have && Object.keys(m.have).length ? m.have : null; p.seen = Date.now();
      if ((m.rev || 0) < (p.rev || 0)) ws.send(ownMsg(p, m.rev || 0));   // поправки, пропущенные за обрыв
      return update(ws, true); }
    if (m.t === 'tq') { ws.send({ t: 'tr', c: m.c, s: Date.now() }); return; }   // общие часы (js/online.js)
    const p = ws.p; if (!p) return;
    if (m.t === 'kin') { liveKin(ws, p, m); return; }
    if (m.t === 'bstart') { let why; try { why = batStart(p, m); } catch (e) { why = 'ошибка: ' + (e && e.message || e); console.error('бой', e); } if (why) ws.send({ t: 'bno', star: m.star, why }); return; }
    if (m.t === 'bfire') { batFire(p, m); return; }
    if (m.t === 'bctl') { batCtl(p, m); return; }
    if (m.t === 'cmd') { cmds(p, m.list); return; }
    if (m.t === 'designs') { p.designs = m.designs; return; }
    if (m.t === 'ping') { p.seen = Date.now(); foldCredit(p); const d = p.pending || 0; p.pending = 0; if (d) ws.send({ t: 'credit', credit: d }); }
    else if (m.t === 'lost') { const h = ws.sess.have || {}; for (const k of m.keys || []) delete h[k]; }
  };
}
// ЖИВАЯ СИСТЕМА (План «Бой в живой системе», шаг 1): движение корабля в системе (kin — положение, скорость, курс, высота, тяга, состояние, ts — общее время
// системы) — сразу всем страницам других игроков в той же системе (ws.kinStar — система, откуда страница шлёт своё). Корабль — корабль игрока у этой звезды
// по срезу сервера. Сборка корпуса (D, номер dv) — каждой странице один раз, сервер помнит последнюю (liveDesigns, в памяти).
const liveDesigns = new Map(), liveStat = { in: 0, out: 0 }, kinOf = new Map();   // kinOf — последнее движение игрока (бой в системе)
const r1 = v => Math.round(v * 10) / 10, r3 = v => Math.round(v * 1000) / 1000;
// ДВИЖЕНИЕ ЧУЖИХ КОРАБЛЕЙ — ТОЛЬКО В РАДАРЕ ПОЛУЧАТЕЛЯ (слово пользователя 2026-12-31: «через радар оптимизировать нагрузку на клиент, чтоб меньше пакетов шло о
// кораблях в системе»): страница и так рисует только корабли в радаре (system.js inRadar). Радар получателя — лучший радар его сборки из его же kin (liveDesigns),
// с запасом KIN_RADAR_K на движение между присылками; сборка ещё не пришла — шлём, как раньше. Глушение радара считает страница (сервер шлёт по целому радару).
const KIN_RADAR_K = 1.15, kinRad = new Map();
function kinSees(q, m) { const k = kinOf.get(q.id); if (!k || k.star !== m.star) return true;
  const key = q.id + '|' + k.dv; let R = kinRad.get(key);
  if (R == null) { const D = liveDesigns.get(key); if (!D) return true; R = ctx.radarRange(Math.max(1, ...ctx.designPlaced(D).filter(x => x.key === 'radar').map(x => x.tier))); kinRad.set(key, R); }
  return Math.hypot(m.x - k.x, m.y - k.y) <= R * KIN_RADAR_K; }
function liveKin(ws, p, m) {
  const sh = (p.slice.fleet || []).find(s => s.id === m.id);
  if (!sh || sh.dead || sh.star !== m.star || ![m.x, m.y, m.vx, m.vy, m.ts].every(v => typeof v === 'number' && isFinite(v))) return;
  ws.kinStar = m.star; p.seen = Date.now(); liveStat.in++;
  // ВОЗВРАТ В БОЙ: корабль вёл ИИ или страница новая — её место (орбита после загрузки) не принимается, пока она не встанет туда, где корабль в бою (netBattle)
  { const L = battles.get(m.star), s = L && L.pl.get(p.id); if (s && s.sid === m.id && ctx.BattleSim.alive(s) && (!s.ext || ws.batOk !== L.bid)) {
    if (Math.hypot(m.x - s.x, m.y - s.y) > BAT_BACK_R[s.ext ? 1 : 0] + 0.5 * Math.hypot(s.vx, s.vy)) return; ws.batOk = L.bid; } }
  kinOf.set(p.id, { x: m.x, y: m.y, vx: m.vx, vy: m.vy, hd: m.hd || 0, h: m.h || 0, th: !!m.th, ts: m.ts, star: m.star, id: m.id, at: Date.now(), dv: m.dv });
  { const L = battles.get(m.star), s = L && L.pl.get(p.id); if (s && s.sid === m.id) ctx.BatNet.kin(L.H, s.id, batKin(kinOf.get(p.id))); }   // в бою — с меткой времени (battle-net.js)
  const dk = p.id + '|' + m.dv; if (m.D && m.D.decks) liveDesigns.set(dk, m.D);
  const out = { t: 'kin', me: p.slice.me, name: p.name, id: m.id, design: String(m.design || ''), dv: m.dv, star: m.star, x: r1(m.x), y: r1(m.y), vx: r1(m.vx), vy: r1(m.vy),
    hd: r3(m.hd || 0), h: r1(m.h || 0), th: m.th ? 1 : 0, st: m.st, at: m.at == null ? null : m.at, ts: r3(m.ts) }, D = liveDesigns.get(dk);
  for (const w of conns) { if (!w.open || !w.p || w.p === p || w.kinStar !== m.star) continue;
    if (!kinSees(w.p, m)) { liveStat.cut = (liveStat.cut || 0) + 1; continue; }   // вне радара получателя — не шлём (видимость по радару, ТЗ §7.5)
    w.liveD = w.liveD || new Set(); liveStat.out++;
    if (D && !w.liveD.has(dk)) { w.liveD.add(dk); w.send(Object.assign({ D }, out)); } else w.send(out); }
}
// ---------- БОЙ В ЖИВОЙ СИСТЕМЕ (План «Бой в живой системе», шаги 1 и 3; ТЗ §11.7) ----------
// Бой считает СЕРВЕР: один бой на систему (battles: звезда → бой), то же ядро BattleSim, шаг BAT_DT по общему времени системы (B.t — секунды от SYS_EPOCH,
// как simT страниц). Начинает страница игрока (bstart: атакованный корабль NPC и корабли того же хозяина в радаре — места по общему времени, у всех одни),
// сервер проверяет корабли по своему миру и поднимает бой или добавляет их и игрока в идущий (BattleSim.join). Корабль игрока — внешний: место, скорость
// и курс — из его движения (kin) с досчётом на мгновение шага; огонь — по запросу (bfire), режимы орудий, отмеченные цели и ручной прицел — bctl.
// Всем страницам в системе (ws.kinStar) BAT_SEND раз в секунду — состояние боя (bat): новые корабли описанием один раз, дальше — место, прочность палуб,
// заряд щитов; снаряды, вспышки, обломки; у кораблей игроков — орудия и боезапас. Конец: у одной из двух сторон нет живых кораблей или в бою нет игроков. Игрок ушёл из
// системы или BAT_STALE мс не шлёт движения — выходит из боя; оторвался дальше BAT_FAR на BAT_LOST с — тоже. Итог — в мир сервера: игроку — Ship.battleSync
// (погиб — остов и груз Ship.wreckOut), кораблям NPC — урон палуб, погибшим — остов и груз.
const BAT_DT = 0.05, BAT_SEND = 10, BAT_STALE = 5000, BAT_LOST = 15, batStat = { started: 0, ended: 0, sent: 0, bytes: 0 };
const battles = new Map(); let batN = 0;
// запись движения для боя: метка времени — не из будущего (часы страницы могут спешить)
const batKin = k => Object.assign({}, k, { ts: Math.min(k.ts, sysNow() + 0.1) });
const batTs = m => typeof m.ts === 'number' && isFinite(m.ts) ? Math.min(m.ts, sysNow() + 0.1) : sysNow();
const sysNow = () => (Date.now() - ctx.SYS_EPOCH) / 1000;
const BAT_BACK_R = [10, 30];   // мировых ед. сверх полусекунды хода (ДОПУЩЕНИЕ): ближе — страница на месте корабля в бою; [вёл ИИ, вёл игрок]
const BAT_FAR = () => 2 * ctx.radarRange(1);
const activeOf = p => (p.slice.fleet || []).find(s => s.id === p.slice.active) || null;
function npcShipAt(star, id) {   // корабль NPC (колония или торговец) у этой звезды по номеру — в мире сервера
  return withView(beatView(), null, () => Npc.battleShips().find(x => x.ship.id === id && x.ship.star === star && !String(x.owner).startsWith('player:'))
    || ((x => x && x.star === star && !x.ship.dead ? { ship: x.ship, owner: 'kileo:' + star } : null)(Npc.kileoById(id)))   // гарнизон мёртвой станции — создаётся по номеру
    || null); }
// Корабль игрока — запись боя (внешний, сторона side): место — из его движения на мгновение T, боезапас — трюм, прочность и щиты — из корабля.
function playerEntry(p, sh, k, side, T) { const C = sh.cargo || {}, ammo = {}; for (const a of ['weapon1', 'weapon2', 'weapon3', 'energy1', 'energy2', 'energy3']) ammo[a] = C[a] || 0;
  const d = Math.max(0, Math.min(1.5, T - k.ts));
  return { key: 'p' + p.id, design: withView(playerView(p), p, () => ctx.shipDesign(sh).name), side, ext: true, x: k.x + k.vx * d, y: k.y + k.vy * d, vx: k.vx, vy: k.vy,
    heading: k.hd, h: k.h, deckDmg: sh.deckDmg || {}, ammo, pid: p.id, sid: sh.id, shieldQ: sh.shieldQ || {} }; }
// корабль игрока в бою и на связи у этой звезды: активный, не на поверхности, движение моложе BAT_STALE
function playerHere(q, star) { const sh = activeOf(q), k = kinOf.get(q.id);
  if (!sh || sh.dead || sh.star !== star || sh.landed) return { why: 'корабль не в этой системе' };
  if (!k || k.star !== star || Date.now() - k.at > BAT_STALE) return { why: 'нет движения корабля' };
  return { sh, k }; }
// ИГРОК ПРОТИВ ИГРОКА (план «Бой в живой системе», шаг 4; слова пользователя 2026-12-30: «нападать можно везде»): в бою две стороны; нападающий — на
// стороне, противоположной цели. Цель — корабль NPC (сторона 1) или корабль другого игрока (m.pvp {me, id}): он в бою — на своей стороне, нет — встаёт
// напротив нападающего. Нападающий в бою на стороне цели — переходит на другую сторону. Цель-игрок — на связи в этой системе (корабль вне сети в бой
// пока не берётся: без движения его вести некому — шаг 5 «нет связи»).
function batStart(p, m) {
  const star = +m.star, me = playerHere(p, star); if (me.why) return me.why;
  const g = World.galaxy().stars[star]; if (!g) return 'нет звезды';
  let L = battles.get(star); const sys = L ? L.B.sys : ctx.generateSystem(g), Rmax = sys.radius * 2, T = L ? L.B.t : sysNow();
  const mine = L && L.pl.get(p.id);
  let foe = null, foeSide = 1;
  if (m.pvp) { const q = Object.values(doc.players).find(x => x.slice.me === m.pvp.me); if (!q || q === p) return 'нет такого игрока';
    const t = playerHere(q, star); if (t.why) return 'цель: ' + t.why; if (t.sh.id !== +m.pvp.id) return 'цель: не активный корабль игрока';
    const ts = L && L.pl.get(q.id); foeSide = ts ? ts.side : mine ? 1 - mine.side : 1; foe = { q, t, ts }; }
  else if (L) { const t = L.npc.get(+(m.fire && m.fire.npc)) || L.npc.get(+((m.list || [])[0] || {}).id); if (t) foeSide = t.side; }   // вступает в идущий бой кораблей мира (batNpc) — против цели
  const side = 1 - foeSide;
  if (mine && mine.side !== side) { mine.side = side; mine.target = null; ctx.BatNet.barrier(L.H); L.B.log.push({ t: L.B.t, ev: 'side', ship: mine.id, side }); }   // перешёл на другую сторону
  const own = [];   // записи в библиотеке сборок нападающего: он сам и корабли NPC
  if (!mine) own.push(playerEntry(p, me.sh, me.k, side, T));
  for (const e of m.pvp ? [] : (m.list || []).slice(0, 40)) { const id = +e.id; if (L && L.npc.has(id) || own.some(a => a.npc === id)) continue;
    if (![e.x, e.y].every(v => typeof v === 'number' && isFinite(v)) || Math.hypot(e.x, e.y) > Rmax) continue;
    const x = npcShipAt(star, id); if (!x || x.ship.dead || x.ship.landed) continue;
    const D = withView(beatView(), null, () => ctx.shipDesign(x.ship)); if (!D) continue;
    own.push({ key: 'n' + id, design: D.name, side: foeSide, wing: String(x.owner || id), x: e.x, y: e.y, vx: +e.vx || 0, vy: +e.vy || 0, heading: +e.hd || 0, deckDmg: x.ship.deckDmg || {}, npc: id, ...(x.ship.base ? { body: x.ship.planet, sysT: T } : {}) }); }
  // НАНЯТЫЕ АВТОБОТЫ (js/law.js) у этой звезды, не дальше радара 1 ур. ×2 от хозяина, — на его стороне
  withView(beatView(), null, () => { for (const s of ctx.Law.hired(p.slice.me)) { const x = s.star === star && !s.leg && !(L && L.npc.has(s.id)) && ctx.Law.find(s.owner, s.id), q = x && ctx.Law.posOf(x, star, now());
    if (q && Math.hypot(q.x - me.k.x, q.y - me.k.y) <= BAT_FAR()) { s.landed = false; own.push({ key: 'n' + s.id, design: ctx.shipDesign(s).name, side, wing: 'hire' + p.id, x: q.x, y: q.y, vx: 0, vy: 0, heading: 0, deckDmg: s.deckDmg || {}, npc: s.id, helper: true }); } } });
  const theirs = foe && !foe.ts ? [playerEntry(foe.q, foe.t.sh, foe.t.k, foeSide, T)] : [];   // цель-игрок — по его библиотеке сборок
  if (!L && !own.some(e => e.npc && !e.helper) && !theirs.length) return 'нет целей';
  const adopt = (q, list, made) => { for (const e of list) { const s = made.find(x => x.key === e.key); if (!s) continue;
    if (e.pid) { Object.assign(s, { pid: e.pid, sid: e.sid, owner: q.slice.me, name: q.name }); for (const h of s.shields) { const v = e.shieldQ[h.id]; if (v != null) h.charge = Math.min(h.cap, v); } L.pl.set(q.id, s); L.far.set(q.id, 0); ctx.BatNet.kin(L.H, s.id, batKin(kinOf.get(q.id))); }
    else L.npc.set(e.npc, s); } };
  if (!L) { const B = withView(playerView(p), p, () => ctx.BattleSim.skirmish({ sys, star: g, tbl, seed: (Date.now() % 100000) + 1, ships: own, t0: sysNow() }));
    L = { star, bid: ++batN, B, H: ctx.BatNet.host(B), t0: B.t, pl: new Map(), npc: new Map(), far: new Map(), sendT: 0, steps: 0, ms: 0 }; battles.set(star, L); batStat.started++;
    adopt(p, own, B.ships.filter(s => !s.craft)); }
  else if (own.length) adopt(p, own, withView(playerView(p), p, () => ctx.BattleSim.join(L.B, own, tbl)).filter(s => !s.craft));
  if (theirs.length) adopt(foe.q, theirs, withView(playerView(foe.q), foe.q, () => ctx.BattleSim.join(L.B, theirs, tbl)).filter(s => !s.craft));
  ctx.BatNet.barrier(L.H);
  { const s = L.pl.get(p.id); L.who = L.who || new Map(); if (s) L.who.set(p.slice.me, { sid: s.sid, side: s.side, def: !!m.def || (L.who.get(p.slice.me) || {}).def }); }
  if (foe) { const ts = L.pl.get(foe.q.id); if (ts && m.fire) m.fire.target = ts.id; }
  batFire(p, m);
  return null;
}
// ПРИКАЗЫ — С МЕТКОЙ ВРЕМЕНИ (ТЗ §11.7): ts — общее время системы, когда игрок нажал; бой вставляет приказ в это мгновение (BatNet.cmd). Жив ли корабль —
// решает бой в то самое мгновение: по настоящему состоянию отсекать нельзя, гибель могла ещё не подтвердиться.
const batMine = (p, star) => { const L = battles.get(+star), s = L && L.pl.get(p.id); return s ? { L, s } : null; };
function batFire(p, m) { const q = batMine(p, m.star); if (!q || !m.fire) return; const { L, s } = q, T = m.fire.npc != null ? L.npc.get(+m.fire.npc) : null;
  ctx.BatNet.cmd(L.H, s.id, 'fire', { target: T ? T.id : +m.fire.target, ids: (m.fire.ids || []).slice(0, 200) }, batTs(m)); }
function batCtl(p, m) { const q = batMine(p, m.star); if (q) ctx.BatNet.cmd(q.L.H, q.s.id, 'ctl', { mode: m.mode, prio: m.prio, ghost: m.ghost, aim: m.aim || null }, batTs(m)); }
function batSync(p, s, star, dead) {
  withView(playerView(p), p, () => { const sh = (World.raw().fleet || []).find(x => x.id === s.sid); if (!sh) return;
    const dmg = {}, shields = {}; for (const d of s.decks) if (d.dmg > 0) dmg[d.key] = d.dmg; for (const h of s.shields) shields[h.id] = h.charge;
    Ship.battleSync(sh, { dmg, dead: s.decks.filter(d => d.dead).map(d => d.key), shields, ammo: s.ammo });
    if (dead && !sh.dead) { Object.assign(sh, { dead: true, deadAt: now(), deadWhy: 'уничтожен в бою', sos: null }); World.countDown(sh, 'player:' + p.id); const r = Ship.wreckOut(sh, star, s.x, s.y, s.heading, now()); const L = battles.get(star); if (L) L.loot = (L.loot || []).concat([['p' + p.id, r.goods]]); } });
  noteFix(p, ['s' + s.sid]);
}
function batAI(L, s, on) { ctx.BatNet.barrier(L.H);
  if (on) { s.ext = false; s.fireReq = null; const W = { id: L.B.wings.length + 1, side: s.side, ships: [s.id] }; L.B.wings.push(W); s.wing = W.id; s.slot = 0; s.order = { kind: 'hold' }; L.B.log.push({ t: L.B.t, ev: 'ai', ship: s.id }); }
  else { s.ext = true; for (const W of L.B.wings) W.ships = W.ships.filter(id => id !== s.id); s.wing = 0; L.B.log.push({ t: L.B.t, ev: 'player', ship: s.id }); }
}
function batLeave(L, pid, why) { const s = L.pl.get(pid), p = doc.players[pid]; L.pl.delete(pid); if (!s) return; ctx.BatNet.barrier(L.H);
  const k = kinOf.get(pid); kinOf.set(pid, Object.assign({}, k || {}, { star: L.star, x: s.x, y: s.y, vx: s.vx, vy: s.vy, hd: s.heading, ts: L.B.t, at: k ? k.at : 0, id: s.sid }));   // где корабль кончил бой — оттуда он сядет, если игрока нет (goneStep)
  const dead = !!s.dead; if (!dead) { s.fled = true; s.fledWhy = why; } if (p) batSync(p, s, L.star, dead); }
function batEnd(L, why) {
  for (const pid of [...L.pl.keys()]) batLeave(L, pid, why);
  withView(beatView(), null, () => { const all = Npc.battleShips('any'), W = []; for (const [id, s] of L.npc) { const x = all.find(y => y.ship.id === id && y.ship.star === L.star && !String(y.owner).startsWith('player:')); if (x) W.push({ x, s }); }
    const side = new Map(W.map(w => [w.x.ship.id, w.s.side])), dead = ctx.Law.writeBack(W, L.star, now(), L.who && L.who.size ? 'уничтожен в бою с игроком' : 'уничтожен в бою'); L.loot = (L.loot || []).concat(dead.map(d => [d.id, d.goods]));
    for (const [me, w] of L.who || []) if (!w.def) ctx.Law.killedBy(me, w.sid, L.star, dead.filter(d => side.get(d.id) !== w.side), now());
    if (L.law) { const n = k => W.filter(w => w.s.side === k && !w.s.dead).length; ctx.Law.fought(tbl, L.law, n(0) && !n(1) ? 0 : n(1) && !n(0) ? 1 : null, dead, now()); } });
  batSend(L, { over: true, why, dead: [...L.npc].filter(([, s]) => s.dead).map(([id]) => id) });
  console.log('бой у звезды ' + L.star + ' окончен за ' + (L.B.t - L.t0).toFixed(1) + ' с: ' + why + '; гибель: ' + JSON.stringify(L.B.log.filter(e => e.ev === 'dead' || e.ev === 'fled').map(e => [e.ship, e.kind || e.why, Math.round(e.t - L.t0)])) + '; урон: ' + JSON.stringify(L.B.ships.filter(x => !x.craft).map(x => [x.key, Math.round(x.stats.dmgTaken || 0), Math.round((x.stats.dmgDecks || 0) + (x.stats.dmgShield || 0)), x.deadWhy || ''])) + '; груз в контейнер: ' + JSON.stringify(L.loot || []));
  battles.delete(L.star); batStat.ended++; broadcastSoon();
}
// БОЙ КОРАБЛЕЙ МИРА (js/law.js Law.battle: разбой, погоня) — настоящим ядром, когда на систему смотрит хоть одна страница; иначе — расчётом. Сторона 0 — нападающие.
// Одна система — один бой: идёт другой — расчёт. Не дольше NPC_BAT_MAX с (ДОПУЩЕНИЕ) — потом расходятся.
const NPC_BAT_MAX = 600;
ctx.Law.onlineHook = o => { const p = doc.players[String(o).slice(7)]; return !!p && online(p); };
ctx.Law.liveHook = (f, A, B) => {
  if (battles.has(f.star) || A.concat(B).some(x => String(x.owner).startsWith('player:')) || ![...conns].some(w => w.open && w.p && w.kinStar === f.star)) return false;
  const g = World.galaxy().stars[f.star], T = now(), list = ctx.Law.entries(f, A, B, T); if (!g || !list) return false;
  const B0 = ctx.BattleSim.skirmish({ sys: ctx.generateSystem(g), star: g, tbl, seed: (Date.now() % 100000) + 1, ships: list, t0: sysNow() });
  const L = { star: f.star, bid: ++batN, B: B0, H: ctx.BatNet.host(B0), t0: B0.t, pl: new Map(), npc: new Map(), far: new Map(), sendT: 0, steps: 0, ms: 0, law: f.id };
  for (const s of B0.ships) if (!s.craft && s.key) L.npc.set(+s.key.slice(1), s); battles.set(f.star, L); batStat.started++; batStat.npc = (batStat.npc || 0) + 1; return true; };
function batTick() {
  const T = sysNow();
  for (const L of [...battles.values()]) { try {
    const B = L.B, alive = ctx.BattleSim.alive;
    // ОБРЫВ СВЯЗИ — КОРАБЛЬ ПОД ИИ БОЯ (слово пользователя 2026-12-30: «передавай бой корабля игрока ИИ при обрыве связи»): движения нет BAT_STALE мс —
    // корабль своим звеном под ИИ, как корабли NPC; движение снова пришло — опять в руках игрока. Ушёл в другую систему — выходит из боя.
    for (const [pid, s] of L.pl) { const k = kinOf.get(pid);
      if (!alive(s)) continue;
      if (k && k.star !== L.star) { batLeave(L, pid, 'ушёл из системы'); continue; }
      const stale = !k || Date.now() - k.at > BAT_STALE;
      if (stale && s.ext) batAI(L, s, true); else if (!stale && !s.ext) batAI(L, s, false); }
    if (T - B.t > 2) { B.t = T - BAT_DT; ctx.BatNet.barrier(L.H); }   // сервер отстал (пауза) — не догонять пропущенное
    const t0 = performance.now(), n = ctx.BatNet.advance(L.H, T);
    for (const M of [L.pl, L.npc]) for (const [k, s] of M) M.set(k, B.ships[s.id - 1]);   // после возврата к снимку корабли — новые предметы
    const ms = performance.now() - t0; L.steps += n; L.ms += ms; L.tickMax = Math.max(L.tickMax || 0, ms);
    // гибель, отрыв и конец — по ПОДТВЕРЖДЁННОМУ состоянию (BatNet.conf): запоздавший приказ его уже не изменит
    const C = ctx.BatNet.conf(L.H), cs = s => C.ships[s.id - 1] || s, sideOf = k => C.ships.filter(s => s.side === k && !s.craft && alive(s)), S = [sideOf(0), sideOf(1)], dt = Math.max(0, B.t - (L.farT || B.t)); L.farT = B.t;
    for (const [pid, s0] of [...L.pl]) { const s = cs(s0); if (!alive(s)) { batLeave(L, pid, 'погиб'); continue; }
      const near = S[1 - s.side].reduce((a, o) => Math.min(a, Math.hypot(o.x - s.x, o.y - s.y)), Infinity), f = near > BAT_FAR() ? (L.far.get(pid) || 0) + dt : 0; L.far.set(pid, f);
      if (f > BAT_LOST) batLeave(L, pid, 'оторвался от противника'); }
    if (!S[0].length || !S[1].length) { batEnd(L, 'противник уничтожен или ушёл'); continue; }
    if (B.over && B.lull && T - B.endT > 0.5) { batEnd(L, 'минута без попаданий — разошлись'); continue; }   // затишье: ядро остановилось (AI.LULL)
    if (!L.pl.size && !L.law) { batEnd(L, 'в бою не осталось игроков'); continue; }
    if (L.law && !L.pl.size && B.t - L.t0 > NPC_BAT_MAX) { batEnd(L, 'разошлись'); continue; }
    if (Date.now() - L.sendT >= 1000 / BAT_SEND) batSend(L);
  } catch (e) { console.error('бой ' + L.star, e); battles.delete(L.star); } }
}
setInterval(batTick, BAT_DT * 1000);

// ---------- УХОД ИГРОКА: КОРАБЛИ БЕЗ АВТОЗАДАЧ САДЯТСЯ И ЖДУТ (ТЗ §11.8) ----------
// Слова пользователя 2026-12-30: «вне боя или после боя корабль, чтоб был под управлением игрока, летит к ближайшей планете и садится там, уходя в режим
// ожидания без содержания и отображения другим игрокам и NPC»; «так же, когда игрок уходит, со всеми его кораблями, не переданными автоботам». Игрок не в
// сети (online: нет соединения и сообщений 30 с) и не в бою — каждый его живой корабль без автозадачи (task), авторейса (route) и троса: на поверхности —
// сразу в ожидание; в космосе — к ближайшему телу, где можно сесть (место — последнее движение или орбита своего тела), время пути — разгон до середины и
// торможение с ускорением корабля (2·√(d/a), 2…600 с); в межзвёздном перелёте — сперва долетает (начало перелёта — p.trip, длительность PLAYER_WARP_S),
// входит в систему с её края со стороны прежней звезды. Ожидание (sleep; в пути — parkTo): ничего не расходуется (Ship.advance — как на якоре), NPC и другие
// игроки корабля не видят. Игрок вернулся (вход) — ожидание снято, корабль на поверхности, где сел (в пути — садится сразу).
function landables(sys) { return sys.bodies.filter(b => !b.sector && (ctx.PLANET_TYPES[b.type] || {}).landable); }
function nearestLand(sys, x, y, t) { let best = null, bd = Infinity;
  for (const b of landables(sys)) { const c = ctx.bodyPos(sys, b, t), d = Math.hypot(c.x - x, c.y - y); if (d < bd) { bd = d; best = b; } }
  return best ? { b: best, d: bd } : null; }
function parkPlan(p, s) {
  const now_ = Date.now(), T = sysNow(), act = s.id === p.slice.active, tr = act && p.slice.travel;
  let star = s.star, at = now_, from = null;
  if (tr && tr.to != null) { star = tr.to; at = Math.max(now_, ((p.trip && p.trip.t0) || now_) + ctx.PLAYER_WARP_S * 1000);   // долетает перелёт
    const G = World.galaxy().stars, a = G[tr.from], b = G[tr.to], sys = ctx.generateSystem(b), u = a ? Math.atan2(a.y - b.y, a.x - b.x) : 0; from = { x: Math.cos(u) * sys.radius, y: Math.sin(u) * sys.radius }; }
  const g = World.galaxy().stars[star]; if (!g) return;
  const sys = ctx.generateSystem(g);
  if (!from) { const k = act && kinOf.get(p.id), body = s.planet != null ? ctx.sysBody(sys, s.planet) : null;
    if (k && k.star === star) from = { x: k.x, y: k.y };
    else if (body && !body.sector) { if ((ctx.PLANET_TYPES[body.type] || {}).landable) { s.parkTo = { star, planet: s.planet, at: now_, travel: false }; return; } from = ctx.bodyPos(sys, body, T); }
    else from = { x: 0, y: sys.radius * 0.5 }; }
  const L = nearestLand(sys, from.x, from.y, T + (at - now_) / 1000); if (!L) return;
  const a = Math.max(1e-6, (withView(playerView(p), p, () => Ship.stats(tbl, s)) || {}).accel || 1), t = Math.max(2, Math.min(600, 2 * Math.sqrt(L.d / a)));
  s.parkTo = { star, planet: L.b.index, at: at + t * 1000, travel: !!tr };
  s.mine = null;
}
function parkDone(p, s) {
  const P = s.parkTo; if (!P) return;
  withView(playerView(p), p, () => { const sl = World.raw(), sh = (sl.fleet || []).find(x => x.id === s.id) || s;
    if (P.travel && sl.active === sh.id) { World.setCurrent(P.star); World.setTravel(null); p.trip = null; }
    if (sl.active === sh.id) World.setShip(P.planet, true);
    Object.assign(sh, { star: P.star, planet: P.planet, landed: true, mine: null, sleep: true }); delete sh.parkTo; delete sh.sx; delete sh.sy;
    console.log('ожидание: ' + p.name + ' #' + sh.id + ' сел на тело ' + P.planet + ' у звезды ' + P.star + ' (активный: ' + (sl.active === sh.id) + ', место: ' + JSON.stringify(sl.ship) + ')'); });
  noteFix(p, ['s' + s.id]);
}
const parkStat = { planned: 0, landed: 0, woke: 0 };
function goneStep() {
  for (const p of Object.values(doc.players)) { if (!p.slice.fleet) continue;
    if (online(p)) continue;
    const inBat = [...battles.values()].some(L => L.pl.has(p.id));
    for (const s of p.slice.fleet) { if (s.dead || s.task || s.route || s.towedBy || s.sleep) continue;
      if (s.parkTo) { if (Date.now() >= s.parkTo.at) { parkDone(p, s); parkStat.landed++; } continue; }
      if (inBat && s.id === p.slice.active) continue;   // в бою — ИИ боя; после боя — сюда
      if (s.landed && !(s.id === p.slice.active && p.slice.travel)) { s.sleep = true; s.mine = null; parkStat.planned++; noteFix(p, ['s' + s.id]); continue; }
      parkPlan(p, s); if (s.parkTo) parkStat.planned++; } }
}
setInterval(() => { try { goneStep(); } catch (e) { console.error('уход игрока', e); } }, 1000);
// игрок вернулся — ожидание снято (в пути на посадку — садится сразу)
function wake(p) { let n = 0;
  for (const s of p.slice.fleet || []) { if (s.parkTo) { parkDone(p, s); n++; } if (s.sleep) { delete s.sleep; n++; } }
  if (n) { parkStat.woke += n; noteFix(p, (p.slice.fleet || []).map(s => 's' + s.id)); } }
// Состояние боя — страницам в системе (формат — js/battle-net.js): перемены с прошлой рассылки; новой странице и после пропуска — всё состояние (full); хозяину
// корабля — его орудия и боезапас (me), когда они изменились. Соединение не успевает (в очереди больше BAT_QUEUE) — рассылка пропускается, дальше — full.
const BAT_QUEUE = 24000;   // ДОПУЩЕНИЕ: байт в очереди соединения — около секунды мобильной связи
function batSend(L, end) {
  L.sendT = Date.now(); const P = ctx.BatNet.pack(L.H, Object.assign({ t: 'bat', star: L.star, bid: L.bid }, end || {}));
  for (const w of conns) { if (!w.open || !w.p || w.kinStar !== L.star) continue;
    if (!end && w.queued() > BAT_QUEUE) { w.bat = null; batStat.skip = (batStat.skip || 0) + 1; continue; }
    const fresh = !w.bat || w.bat.bid !== L.bid; if (fresh) w.bat = { bid: L.bid, me: null };
    const s = L.pl.get(w.p.id), me = s ? P.own(s.id) : null, sig = me && JSON.stringify(me); let msg = fresh ? P.full() : P.base;
    if (me && sig !== w.bat.me) { w.bat.me = sig; msg = Object.assign({ me }, msg); }
    const o0 = w.out; w.send(msg); batStat.sent++; batStat.bytes += w.out - o0; }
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
    case 'pi': { const q = (World.pirateList ? World.pirateList() : []).find(x => x.id === a && !(x.ship && x.ship.dead)); return q && ctx.Npc.Free.baseCol(q); }   // пиратская станция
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
const ALLOWED = /^(Colony|Ship|Npc|World|Dip|Law)\.[A-Za-z]+$/;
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
  withView(playerView(p), p, () => { World.restart(); World.askStart(); });   // старт торговцем у случайной колонии NPC; страница сперва покажет выбор знака и корабля (start.html → World.restart)
  return p;
}

async function api(req, res, url) {
  const q = Object.fromEntries(url.searchParams), P = url.pathname;
  try {
    if (P === '/api/info') return send(req, res, 200, { players: Object.values(doc.players).filter(p => p.name).map(p => ({ name: p.name, online: online(p) })),
      free: Object.values(doc.players).some(p => !p.name), beatMs: Math.round(beatMs), beats, ws: { conns: conns.size, ...wsStat }, fix: fixStat, cmds: cmdStat, live: liveStat, park: parkStat, npcLagMin: (L => L.length ? Math.round((now() - Math.min(...L) * ctx.COL.TICK_MS) / 60000) : 0)(Object.values(doc.shared.npc || {}).map(c => c.t).filter(Number.isFinite)),
      battles: [...battles.values()].map(L => ({ star: L.star, bid: L.bid, t: Math.round(L.B.t - L.t0), ships: L.B.ships.filter(s => !s.craft).length, players: L.pl.size, stepMs: +(L.ms / Math.max(1, L.steps)).toFixed(2), tickMax: +(L.tickMax || 0).toFixed(1), net: L.H.stat })), bat: batStat });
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
    if (P === '/api/state') { wake(p); p.seen = Date.now(); foldCredit(p); p.pending = 0; const S = sessOf(p, sid), sh = sharedFor(p, S, null); S.have = sh.vers; S.keep = sh.keep.join(',');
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
// ПРОСТОЙ НЕ БОЛЬШЕ СУТОК (слова пользователя 2026-12-30: «поставь границу сутки, неделя много»; «замучаюсь ждать прогона, если на неделю остановлюсь»):
// колонии NPC и игроков догоняют пропущенное по своим часам (col.t — номер такта), сколько бы ни стоял сервер, — поэтому граница числа тактов не спасала.
// Отстали больше чем на сутки — часы мира сдвигаются на лишнее (doc.shared.clock — тот же сдвиг, что у мира из прогона, world.js state.clock: «сейчас» мира
// = настоящее − сдвиг; страницы получают его с общим миром): мир продолжается с отставанием ровно в сутки, лишнее время просто не прошло.
const LAG_MAX = (+process.env.LAG_H > 0 ? +process.env.LAG_H : 24) * 3600000;   // LAG_H= — граница в часах (по умолчанию сутки)
{ const ts = [...Object.values(doc.shared.npc || {}), ...Object.values(doc.players).flatMap(p => Object.values(p.slice.col || {}))].map(c => c && c.t).filter(t => typeof t === 'number' && isFinite(t));
  const oldest = Math.min(doc.at || Infinity, ...ts.map(t => t * ctx.COL.TICK_MS)), lag = now() - oldest;
  if (isFinite(lag) && lag > LAG_MAX) { doc.shared.clock = (doc.shared.clock || 0) + lag - LAG_MAX; const d = doc.shared.clock; GDate.now = () => Date.now() - d;
    console.log('мир стоял ' + (lag / 3600000).toFixed(1) + ' ч — догоняю только последние сутки (часы мира сдвинуты на ' + ((lag - LAG_MAX) / 3600000).toFixed(1) + ' ч)'); } }
// ЗАПУСК НЕ ЖДЁТ ДОГОНКИ: при запуске мир догоняется не дольше CATCHUP_S секунд расчёта (по умолчанию 30), остаток — обычными тактами (BEAT_BUDGET мс раз в
// TICK_MS), пока игроки уже играют: сутки догонки — около 12 минут расчёта (замер 2026-12-30: 14 ч отставания — 422 с), их не нужно ждать у закрытой двери.
console.log('догоняю мир до настоящего времени…');
{ const T0 = Date.now(), lim = (+process.env.CATCHUP_S > 0 ? +process.env.CATCHUP_S : 30) * 1000;
  withView(beatView(), null, () => Core.tick(now(), { tbl, surfaceOf, budget: lim, only: ['npc'] }));
  console.log('догонка при запуске: ' + ((Date.now() - T0) / 1000).toFixed(1) + ' с (остаток — в обычных тактах)'); }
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
