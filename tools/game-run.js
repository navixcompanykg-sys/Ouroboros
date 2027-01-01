// ПРОГОН РЕАЛЬНОГО МИРА ИГРЫ С УСКОРЕНИЕМ (слово пользователя 2026-12-29: «прогоны делай на реальном мире с ускорением по 3 дня для теста»).
// --every=N — сохранение мира каждые N суток прогона рядом с --out (файл-dN.json): сбой не теряет прогон, с любого можно продолжить.
// node tools/game-run.js [сохранение игры] [--days=3] [--out=файл.json] [--rand=зерно] [--only=npc,…]
// Берёт сохранение игры (по умолчанию data/save-auto.json), грузит те же скрипты, что страница, и крутит тот же Npc.beat, что пульс игры
// (js/heartbeat.js warmUp), такт за тактом; часы Date.now — игровые. Своих расчётов нет — только счёт: жители и здания колоний NPC, доля
// времени кораблей в полёте / на съёме / в ожидании, рейсы с грузом и пустые. Сохранение игры НЕ трогает; --out — снимок мира после прогона.
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2), pos = args.filter(a => !a.startsWith('--')), opt = k => (args.find(a => a.startsWith('--' + k + '=')) || '').split('=')[1];
const FRESH = opt('fresh'), file = FRESH ? null : path.resolve(pos[0] || path.join(ROOT, 'data/save-auto.json')), DAYS = +(opt('days') || 3), OUT = opt('out'), NOTES = args.includes('--notes');
// --fresh=<сид галактики>: НОВАЯ ИГРА с нуля (хранилище — только сид, колонии NPC и торговцы рождаются первым пульсом), старт — 2026-12-01
const S = FRESH ? { at: Date.parse('2026-12-01T00:00:00Z'), title: 'новая игра, мир #' + FRESH, keys: { 'ouro.v3': JSON.stringify({ g: +FRESH }) } } : JSON.parse(fs.readFileSync(file, 'utf8'));
const store = Object.assign({}, S.keys);
let NOW = S.at;
class GDate extends Date { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } }
const notes = [];
// --rand=N — СЛУЧАЙНОСТЬ ОТ ЗЕРНА (План «Ядро игры», шаг 0): Math.random прогона — генератор mulberry32 с зерном N, остальное Math — настоящее.
// Тогда прогон повторяем до байта: два прогона одного кода на одном сохранении дают один снимок (--out), а перенос кода в ядро проверяется
// совпадением снимков «до» и «после». Сама игра (страница) случайность не меняет.
const RAND = opt('rand'), GMath = RAND == null ? Math : Object.create(Math);
if (RAND != null) { let a = (+RAND >>> 0) || 1; GMath.random = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const ctx = { Math: GMath, console, Date: GDate, JSON, Object, Array, Number, String, Set, Map, isFinite, isNaN, parseInt, parseFloat, Infinity, NaN, URLSearchParams, structuredClone,
  location: { search: '' }, performance: { now: () => 0 },
  localStorage: { getItem: k => store[k] ?? null, setItem(k, v) { store[k] = v; }, removeItem(k) { delete store[k]; } },
  COL_LOG_HOOK: (col, text) => notes.push({ col, text }) };
ctx.globalThis = ctx; ctx.window = ctx;
vm.createContext(ctx);
for (const f of ['js/core.js', 'js/data.js', 'js/gen.js', 'js/galaxy-gen.js', 'js/hexsphere.js', 'js/surface.js', 'js/ships.js', 'js/components.js', 'js/parts-preset.js',
  'js/world.js', 'js/colony.js', 'js/routes.js', 'js/npc.js', 'js/law.js', 'js/combat.js', 'js/streams.js', 'js/scene3d.js', 'js/battle-sim.js', 'js/autotask.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var ').replace(/^let /gm, 'var '), ctx, { filename: f });
const tbl = ctx.loadParts(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/parts.json'), 'utf8')));
ctx.Colony.setHoldUnit(ctx.partParam(tbl, 'cargo', 'capSolid', 1) + ctx.partParam(tbl, 'cargo', 'capGas', 1));
ctx.Colony.setMasses(tbl);
ctx.Colony.setPrices(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/prices.json'), 'utf8')));
const { World, Npc, COL } = ctx;
// --only=шаг,шаг — шаги такта ядра (npc, start, hull, fleet, ship, colonies; по умолчанию все — мир NPC и хозяйство игрока, как у страницы).
// --only=npc — прежний прогон (только мир NPC): им сверяется перенос кода с эталоном прошлых снимков.
const ONLY = opt('only') ? opt('only').split(',') : null;
const surfaces = {};
const surfaceOf = (star, planet) => { const k = star + ':' + planet; if (surfaces[k] !== undefined) return surfaces[k];
  const g = World.galaxy().stars[star], p = g && ctx.sysBody(ctx.systemOf(g), planet); return (surfaces[k] = p ? ctx.generateSurface(p, g) : null); };

const FLY = new Set(['out', 'back', 'hop', 'sup-out', 'sup-back', 'l-fly', 'l-out', 'l-back', 'l-hop']), MINE = new Set(['mine', 'mine-stop', 'wait', 'l-stay']);
const sum = () => { const L = World.npcList(); let pop = 0, bld = 0, prod = 0; for (const { col } of L) { pop += col.pop || 0; const live = (col.buildings || []).filter(b => !b.dead); bld += live.length; prod += live.some(b => b.kind === 'prod') ? 1 : 0; }
  return { cols: L.length, pop: Math.round(pop), bld, prod }; };
// причины простоя: ответы Routes.start (пилот зовёт его раз в час для корабля без рейса) и «ждёт у колонии: …»
const why = {}, note = w => { w = String(w).replace(/[0-9][0-9 ,.]*/g, ' ').trim().slice(0, 90); why[w] = (why[w] || 0) + 1; };
{ const st = ctx.Routes.start; ctx.Routes.start = function (...a) { const e = st.apply(this, a); if (e) note('start: ' + e); return e; }; }
// --give=raw:N,comp:N,crypto:N,trader:N — ВЫДАТЬ РЕСУРСЫ для проверки механик (просьба пользователя 2026-12-29: «даём ресурсы для каждой механики и тестируем,
// что они работают»): каждой колонии NPC — N каждого сырья, N каждого компонента всех уровней, N крипты; торговцу — N крипты. Это проверка, не игра.
{ const G = opt('give'); if (G) { const g = Object.fromEntries(G.split(',').map(x => x.split(':')).map(([k, v]) => [k, +v]));
  for (const { col } of World.npcList()) { col.stock = col.stock || {}; col.comp = col.comp || {};
    if (g.raw) for (const r of ctx.RESOURCES) if (r.key !== 'antimatter') col.stock[r.key] = (col.stock[r.key] || 0) + g.raw;
    if (g.comp) for (const c of ctx.COMPONENTS) for (const t of [1, 2, 3]) col.comp[c.key + t] = (col.comp[c.key + t] || 0) + g.comp;
    if (g.crypto) col.crypto = (col.crypto || 0) + g.crypto; }
  if (g.trader) for (const t of World.traderList()) t.crypto = (t.crypto || 0) + g.trader;
  World.save(); console.log('выдано: ' + G); } }
// --build=вид[,вид…] — ПОСТАВИТЬ МОДУЛЬ станциям торговцев для проверки механики (просьба пользователя 2026-12-29: «строим порталы, станции и другие здания, что
// входили в тест, и смотрим, что это всё реально работает в коде игры»): на первую палубу, где модуль можно поставить по месту (сырьё и компоненты не берутся).
{ const B = opt('build'); if (B) { for (const kk of B.split(',')) { const [kind, where] = kk.split('@'); const list = where === 'col' ? World.npcList().flatMap(e => Object.values(e.col.npcSubs || {}).filter(c => c.station)) : World.traderList().map(t => t.station); for (const S of list) { if (!S || (S.buildings || []).some(b => !b.dead && b.kind === kind)) continue;
    const sf = surfaceOf(S.star, S.planet); const h = sf && sf.hexes.find(h => { const e = ctx.Colony.canBuild(S, kind, h, false, null, sf); return !e || /^мало |^нет /.test(e); });
    if (h) S.buildings.push({ kind, q: h.q, r: h.r, lvl: 1, missed: 0 }); else console.log('нет места: ' + kind + ' на станции у ' + S.star); } }
  World.save(); console.log('поставлено (по умолчанию станциям торговцев, @col — станциям колоний): ' + B); } }
// --charge — ПОЛНЫЙ НАКОПИТЕЛЬ ПОРТАЛА станциям торговцев (проверка прыжка без ожидания зарядки)
if (args.includes('--charge')) { for (const t of World.traderList()) { const P = t.station && (t.station.buildings || []).find(b => !b.dead && b.kind === 'portal'); if (P) t.station.tpE = ctx.portalTpCap(P.lvl || 1); } World.save(); console.log('накопители порталов заряжены'); }
const kindsAll = () => { const o = {}, add = c => { for (const b of (c && c.buildings) || []) if (!b.dead) o[b.kind] = (o[b.kind] || 0) + 1; };
  for (const { col } of World.npcList()) { add(col); for (const k in col.npcSubs || {}) add(col.npcSubs[k]); }
  for (const t of World.traderList()) if (t.station) { add(t.station); for (const k in t.station.npcSubs || {}) add(t.station.npcSubs[k]); } return o; };
const kinds0 = kindsAll(), stat0 = Object.assign({}, World.freeStat());
const before = sum(), rows0 = World.npcList().map(({ star, planet, col }) => ({ id: star + ':' + planet, pop: col.pop, bld: (col.buildings || []).filter(b => !b.dead).length }));
const time = { fly: 0, mine: 0, idle: 0 }, seenStar = {}, viaPortal = {}; let flights = 0;
const ACC = { est: 0, paid: 0, sum: 0, at: {}, fly: 0, by: {} }; let a0acc = () => null;
{ const a0 = ctx.Colony.accelAt, p0 = ctx.Colony.energyPay; a0acc = a0; ctx.Colony.accelAt = (star, d) => { const r = a0(star, d); if (r) { ACC.est++; ACC.at[star] = (ACC.at[star] || 0) + 1; } return r; };
  ctx.Colony.energyPay = (c, q) => { ACC.paid++; ACC.sum += q; return p0(c, q); }; }
const t0 = Date.now ? process.hrtime.bigint() : 0, end = S.at + DAYS * 86400000;
let errs = 0;
// ГИБЕЛЬ КОЛОНИИ — ключ колонии исчез из мира (погибшую npc.js снимает и сеет новую): по тексту оповещений её не видно.
const died = []; let keys0 = new Set(World.npcList().map(e => World.npcKey(e)));
const snap = file => { World.save(); fs.writeFileSync(file, JSON.stringify(Object.assign({}, S, { at: NOW, keys: { 'ouro.v3': store['ouro.v3'], 'ouro.v3.alerts': store['ouro.v3.alerts'] || '[]' } }))); };
const EVERY = +(opt('every') || 0); let nextSnap = S.at + EVERY * 86400000;
for (NOW = S.at; NOW < end; NOW = Math.min(end, NOW + COL.TICK_MS)) {
  if (EVERY && OUT && NOW >= nextSnap) { const d = Math.round((nextSnap - S.at) / 86400000); snap(OUT.replace(/\.json$/, '') + '-d' + d + '.json'); nextSnap += EVERY * 86400000; console.log('сутки ' + d + ' · ' + JSON.stringify(sum()) + ' · ' + (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(0) + ' с'); }
  try { ctx.Core.tick(NOW, { tbl, surfaceOf, budget: 0, only: ONLY }); } catch (e) { if (errs++ < 5) console.log('сбой такта: ' + (e && e.stack || e).toString().split('\n').slice(0, 3).join(' | ')); }
  { const k = new Set(World.npcList().map(e => World.npcKey(e))); for (const x of keys0) if (!k.has(x)) died.push(x + ' (сутки ' + ((NOW - S.at) / 86400000).toFixed(1) + ')'); keys0 = k; }
  // ПЕРЕЛЁТЫ ЧЕРЕЗ ПОРТАЛ: корабль сменил звезду, а между старой и новой — связь порталов (Colony.portalLink)
  { const all = []; for (const { col } of World.npcList()) all.push(...(col.fleet || [])); for (const t of World.traderList()) { all.push(t.ship, t.ship2); if (t.station) all.push(...(t.station.fleet || [])); }
    for (const x of all) { if (!x || x.dead || x.star == null) continue; const was = seenStar[x.id]; seenStar[x.id] = x.star; if (was != null && was !== x.star) { flights++; if (ctx.Colony.portalLink(was, x.star, 0)) viaPortal[was + '→' + x.star] = (viaPortal[was + '→' + x.star] || 0) + 1; else if (a0acc(was, 0)) { ACC.fly++; const who = x.trader != null || String(x.owner || '').startsWith('trader') ? 'торговцы' : 'колонии'; ACC.by[who] = (ACC.by[who] || 0) + 1; } } } }
  for (const { col } of World.npcList()) for (const s of col.fleet || []) { if (s.dead || !ctx.Ship.hasMiner(s) && ctx.shipRole(s) !== 'hauler') continue; const ph = s.route && s.route.phase; time[FLY.has(ph) ? 'fly' : MINE.has(ph) ? 'mine' : ph && !['idle', 'l-idle'].includes(ph) ? 'fly' : 'idle']++; }
}
const after = sum(), rows1 = World.npcList().map(({ star, planet, col }) => ({ id: star + ':' + planet, pop: col.pop, bld: (col.buildings || []).filter(b => !b.dead).length }));
for (const n of notes) { const m = /ждёт у колонии: (.*)/.exec(n.text); if (m) note('ждёт: ' + m[1]); }
const trips = notes.filter(n => /^Авторейс #/.test(n.text)), empty = trips.filter(n => /: 0 ед\./.test(n.text)).length, builds = notes.filter(n => /^Начата стройка/.test(n.text)).length;
const T = time.fly + time.mine + time.idle || 1, pc = x => (100 * x / T).toFixed(0) + ' %';
console.log('Реальный мир ' + (S.title || '') + ' · ' + DAYS + ' сут · ' + (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(0) + ' с' + (errs ? ' · сбоев ' + errs : ''));
console.log('колоний NPC ' + before.cols + ' → ' + after.cols + ' · жителей ' + before.pop + ' → ' + after.pop + ' · зданий ' + before.bld + ' → ' + after.bld + ' · с производством ' + before.prod + ' → ' + after.prod);
console.log('начато строек ' + builds + ' · смертей колоний ' + died.length + (died.length ? ': ' + died.join(', ') : ''));
// СБИТО И ВЫПУЩЕНО за прогон (World.countDown/countYard, счёт лежит в мире — freeStat)
{ const F = World.freeStat(), d = k => (F[k] || 0) - (stat0[k] || 0), war = World.npcList().reduce((a, { col }) => a + (col.fleet || []).filter(s => !s.dead && ctx.militaryDesign(s.design)).length, 0);
  console.log('СБИТО В БОЮ: ' + d('fightDown') + ' (колоний ' + d('fightDown_col') + ', торговцев ' + d('fightDown_trader') + ', автоботов ' + d('fightDown_free') + ', пиратских станций ' + d('fightDown_pirate') + ', игроков ' + d('fightDown_player') + ')');
  console.log('ЗАКОН: разбоев ' + d('crime') + ', видели ' + d('seen') + ', погонь ' + d('chase') + ' (под огнём ' + d('fleeFire') + ', ушли ' + d('escape') + ', арестов ' + d('arrest') + ', откупились ' + d('repaid') + '); патруль победил ' + d('lawWon') + ', проиграл ' + d('lawLost'));
  console.log('АВТОБОТЫ: отремонтировано ' + d('botFixed') + ' за счёт банка на ' + d('botFixSum') + ', вылетов на ремонт ' + d('botFixFly'));
  { const z = ((World.exchange().stats || {}).glut) || { days: 0, n: 0, sum: 0, by: {} }; console.log('БАНК ВЫКУПИЛ ИЗЛИШЕК СЫРЬЯ (с начала мира): ' + Math.round(z.n) + ' ед. на ' + Math.round(z.sum) + ' за ' + z.days + ' выкупов; ' + Object.entries(z.by).map(([k, v]) => k + ' ' + Math.round(v.n)).join(', ')); }
  console.log('ВЫПУЩЕНО КОСМОДРОМАМИ: ' + d('yardShips') + ', из них военных ' + d('yardWar') + ' · военных у колоний сейчас ' + war); }
console.log('корабли колоний: в полёте ' + pc(time.fly) + ', на съёме ' + pc(time.mine) + ', ждут ' + pc(time.idle));
console.log('авторейсов «нужды» ' + trips.length + ', из них пустых ' + empty + (trips.length ? ' (' + (100 * empty / trips.length).toFixed(0) + ' %)' : ''));
{ const TL = World.traderList().filter(t => t.station); const dry = TL.filter(t => !(((t.station.comp || {}).equip1 || 0) >= 1)).length; console.log('станций торговцев ' + TL.length + ', без буров на складе ' + dry); }
{ const L = (ctx.Colony.bankStat() || {}).loan || { n: 0, sum: 0, back: 0, lost: 0 }, T = World.traderList(), owe = T.reduce((x, t) => x + [t.ship, t.ship2].reduce((y, sh) => y + ((sh && !sh.dead && sh.loan) || 0), 0), 0);
  console.log('КРЕДИТ БАНКА ТОРГОВЦАМ: займов ' + L.n + ' на ' + Math.round(L.sum) + ' · погашено ' + Math.round(L.back) + ' · списано за гибель ' + Math.round(L.lost) + ' · долг сейчас ' + Math.round(owe) + ' · рейсов под задания ' + T.reduce((x, t) => x + ((t.stats || {}).taskRuns || 0), 0) + ' · крипта торговцев ' + Math.round(T.reduce((x, t) => x + (t.crypto || 0), 0) / 1000) + ' тыс.'); }
console.log('рейсов на биржу ' + notes.filter(n => /^Рейс на биржу/.test(n.text)).length);
{ const k1 = kindsAll(), all = new Set(Object.keys(kinds0).concat(Object.keys(k1))); console.log('ПОСТРОЙКИ ПО ВИДАМ (колонии, вахты, станции): ' + [...all].sort().map(k => k + ' ' + (kinds0[k] || 0) + '→' + (k1[k] || 0)).join(' · ')); }
{ // ХАБЫ: заказы станций колоний, станции колоний, порталы и ускорители, связи порталов между звёздами
  const plans = World.npcList().reduce((a, e) => a + (e.col.stationPlans || []).length, 0);
  const st = []; for (const { col } of World.npcList()) for (const k in col.npcSubs || {}) if (col.npcSubs[k].station) st.push(col.npcSubs[k]);
  const mods = {}; for (const c of st) for (const b of c.buildings || []) if (!b.dead) mods[b.kind] = (mods[b.kind] || 0) + 1;
  const links = []; for (const { star, col } of World.npcList()) { const L = ctx.Colony.portalStars ? ctx.Colony.portalStars(star, 0) : []; if (L.length) links.push(star + '→' + L.join(',')); }
  console.log('ХАБЫ: заказов станций ' + plans + ' · станций колоний ' + st.length + ' (' + Object.entries(mods).map(([k, v]) => k + ' ' + v).join(', ') + ') · связи порталов: ' + (links.join('; ') || 'нет')); }
{ const T = World.traderList(); console.log('ПРЫЖКИ СТАНЦИЙ: ' + T.map(t => '#' + (t.id % 100) + ' ' + ((t.stats || {}).jumps || 0) + (t.station && t.station.space ? ' (в космосе)' : '') + (t.station && t.station.jump ? ' → ' + t.station.jump.name : '') + ' заряд ' + Math.round(((t.station || {}).tpE || 0) / 1000) + 'к').join(' · ')); }
console.log('МЕЖЗВЁЗДНЫХ ПЕРЕЛЁТОВ ' + flights + ', из них между звёздами со связью порталов: ' + (Object.entries(viaPortal).map(([k, v]) => k + ' ' + v).join(', ') || 'нет'));
console.log('УСКОРИТЕЛИ: ' + ctx.Colony.hubs('accel').map(h => h.col.star + ' ур' + h.b.lvl).join(', ') + ' · расчётов ноги с ускорителем ' + ACC.est + ' (' + Object.entries(ACC.at).map(([k, v]) => k + ' ' + v).join(', ') + ') · перелётов от звезды с ускорителем ' + ACC.fly + ' (' + Object.entries(ACC.by).map(([k, v]) => k + ' ' + v).join(', ') + ') · оплачено тарифов ' + ACC.paid + ' на ' + Math.round(ACC.sum) + ' энергии');
{ let n = 0, far = 0, farPop = 0; for (const { star, col } of World.npcList()) for (const x of col.subs || []) { n++; if (x.star !== star) { far++; const c = (col.npcSubs || {})[x.star + ':' + x.planet]; farPop += (c && c.pop) || 0; } }
  console.log('ВАХТЫ У ДРУГИХ ЗВЁЗД: вахт колоний ' + n + ', у других звёзд ' + far + ' (жителей ' + Math.round(farPop) + ')'); }
console.log('причины простоя:'); for (const [w, n] of Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log('  ' + String(n).padStart(5) + ' · ' + w);
// --notes: записи журналов по видам (числа, номера и имена в «» убраны; до первого «:», «—» или «(»), отдельно колонии NPC и станции торговцев — какая механика сколько раз сработала
if (NOTES) { const kind = c => c && c.station ? 'станция' : c && c.role === 'supply' ? 'вахта' : 'колония', agg = {};
  for (const n of notes) { const key = String(n.text).replace(/«[^»]*»/g, ' ').replace(/[#0-9][0-9 .,]*/g, ' ').split(/[:—(]/)[0].trim().split(/\s+/).slice(0, 2).join(' '); const k = kind(n.col) + ' · ' + key; agg[k] = (agg[k] || 0) + 1; }
  console.log('ЗАПИСИ ЖУРНАЛОВ ПО ВИДАМ:'); for (const [k, v] of Object.entries(agg).sort((a, b) => a[0].localeCompare(b[0]))) console.log('  ' + String(v).padStart(6) + ' · ' + k); }
for (const r of rows1) { const a = rows0.find(x => x.id === r.id); console.log('  ' + r.id.padEnd(8) + ' жителей ' + (a ? a.pop : '—') + ' → ' + r.pop + ' · зданий ' + (a ? a.bld : '—') + ' → ' + r.bld); }
if (OUT) { snap(OUT); console.log('снимок: ' + OUT); }
