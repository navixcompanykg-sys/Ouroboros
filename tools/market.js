// ПРОБА РЫНОЧНОЙ ЭКОНОМИКИ (ТЗ §8.41, ветка market) — `node tools/market.js [--days=5] [--gseed=2] [--trace]`.
//
// Две колонии по 8 ботов-отраслей рядом с двумя торговыми станциями. У каждого бота СВОЙ кошелёк и СВОЙ склад
// (сырьё, компоненты, пища), свои здания и рабочие. Биржа планеты — у Администратора, биржа станции — у Торговца;
// комиссия 10 % цены лота. Цена сырья — биржевая (спрос и предложение от RESOURCE_VALUE), цена продукции — продавца
// (себестоимость по рецептуре + наценка). На планете перенос бесплатный; на станцию и обратно возит корабль бота.
//
// ЭТО ПРОБНАЯ МОДЕЛЬ. Числа зданий, рецептов, добычи, содержания, пищи и условий — из кода игры (Colony, COL, compCost,
// mineOutput, birthEnv), но такт зданий здесь упрощён и написан заново: вахта, генератор, ферма, производство,
// майнинг-ферма, купол. Если подход оправдается — переносить в js/colony.js, а эту копию убрать (docs/Уроки.md §3).
// Всё, чего нет в ТЗ §8.41, помечено ДОПУЩЕНИЕ.
'use strict';
const fs = require('fs');
const zlib = require('zlib');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; };
const GSEED = +arg('gseed', 2), DAYS = +arg('days', 5), TRACE = process.argv.includes('--trace');
// МИР ИЗ N КОЛОНИЙ И СОХРАНЕНИЯ ПО СУТКАМ (слово пользователя: «полноценный прогон на 12 колоний и 20 дней… делай сохранения
// каждого шага, чтобы в случае ошибок не мотать каждый раз прогон заново, а можно было поднять любой шаг и посмотреть, что в нём
// произошло; сохраняй логи событий»): --cols=N — колоний; --run=<имя> — папка tools/.market-run-<имя>: после каждых суток
// d<NN>.json (весь мир) и события-d<NN>.txt (заметки ботов за сутки); --load=<файл> — продолжить с сохранения ещё --days суток
// (--days=0 — только отчёт на этот шаг).
const NCOLS = +arg('cols', 2), RUN = arg('run', null), LOAD = arg('load', null);
const RUN_DIR = RUN ? path.join(ROOT, 'tools', '.market-run-' + RUN) : (LOAD ? path.dirname(path.resolve(LOAD)) : null);
const EVT = [];   // события суток: в файл при сохранении

// ───────── игра в одном контексте (как tools/colony.js) ─────────
function loadGame() {
  const ctx = { Math, console, Date, JSON, Object, Array, Number, String, Set, Map, isFinite, isNaN, parseInt, parseFloat,
    Infinity, NaN, URLSearchParams, location: { search: '' },
    localStorage: { getItem: k => (k === 'ouro.v3' ? JSON.stringify({ g: GSEED }) : null), setItem() {}, removeItem() {} },
    World: { addShip() { return {}; }, fleet: () => [], save() {}, galaxy: () => null, design: () => null } };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ['js/data.js', 'js/gen.js', 'js/galaxy-gen.js', 'js/hexsphere.js', 'js/surface.js',
    'js/ships.js', 'js/components.js', 'js/parts-preset.js', 'js/colony.js'])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var ').replace(/^let /gm, 'var '), ctx, { filename: f });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/world.js'), 'utf8').replace(/^const World = /m, 'var RealWorld = ')
    .replace(/^const /gm, 'var '), ctx, { filename: 'js/world.js' });
  const tbl = ctx.loadParts(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/parts.json'), 'utf8')));
  ctx.Colony.setMasses(tbl);
  ctx.Colony.setPrices(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/prices.json'), 'utf8')));
  ctx.__tbl = tbl; ctx.__shipCost = vm.runInContext('shipCost', ctx);
  return ctx;
}
const G = loadGame();
const { COL, COL_BUILDING, Colony, RESOURCE_VALUE } = G;
const RAW = ['hydrogen', 'regolith', 'water', 'cryo', 'biomass', 'osmirid', 'rhodium'];
const isRaw = k => RAW.includes(k) || k === 'antimatter';
const DAY = COL.DAY_TICKS, HOUR = 6;
const recipe = (m, t) => Colony.compCost(m, t) || {};
// ДОБЫВАЮЩИЙ КОРАБЛЬ НА ЗАКАЗ (слово пользователя: «почему сам не добывает воду? ему нужно заказывать корабли, и в себестоимости
// стоимость корабля тоже учитывать»): сборка игры «Баржа Шахтёрская» (ROLE_DESIGN.miner), состав — shipCost игры, компоненты
// покупаются на бирже. Космодрома в модели нет — собирается сразу (ДОПУЩЕНИЕ). Корабль копает по правилам съёма игры
// (один гекс за такт), экипаж ест 1 пищу за такт, съём — 1 бур. В себестоимости — износ: цена ÷ SHIP_LIFE_DAYS в сутки.
const MINER_DESIGN = G.SHIP_LIBRARY.find(d => d.name === G.ROLE_DESIGN.miner);
const MINER_COST = G.__shipCost(G.__tbl, MINER_DESIGN);
// ВОЕННЫЙ — ВЕРФЬ (слово пользователя: «Военный копает сырьё для кораблей, которые продаёт готовыми (пока так)»): копает сырьё
// компонентов корабля, отдаёт его Промышленнику заказом (C.jobs; плата за работу — JOB_FEE цены компонента, как заказ
// производства у колонии), пищу и батареи корабля покупает на бирже, собирает корабль и выставляет лот 'ship' по себестоимости
// с наценкой. Космодрома в модели нет — сборка сразу (ДОПУЩЕНИЕ). Покупатель корабля берёт готовый лот; нет — сам покупает
// компоненты.
const SHIP_MADE = ['struct1', 'compute1', 'equip1', 'weapon1'];
const isComp = k => /^(struct|compute|equip|weapon)[123]$/.test(k);   // что может делать производство (уровень — по своему уровню)   // что делает Промышленник; прочее (пища, батареи) — с биржи
function shipRawLack(bot) {   // сырья не хватает на компоненты одного корабля сверх того, что уже есть и в заказе
  const need = {};
  for (const k of Object.keys(MINER_COST)) { if (!SHIP_MADE.includes(k)) continue;
    const left = MINER_COST[k] - has(bot, k) - (bot.jobLeft && bot.jobLeft[k] || 0); if (left <= 0) continue;
    const r = G.rawPerComp(k.slice(0, -1), 1); for (const x in r) need[x] = (need[x] || 0) + r[x] * left; }
  const out = {}; for (const k in need) { const l = Math.ceil(need[k] - has(bot, k)); if (l > 0) out[k] = l; }
  return out;
}
const compBase = k => { if (k === 'ship') return Object.keys(MINER_COST).reduce((a, x) => a + MINER_COST[x] * base(x), 0); return G.compValue(k.replace(/\d$/, ''), +k.slice(-1)) || 1; };
const base = k => isRaw(k) ? (RESOURCE_VALUE[k] || 1) : compBase(k);

// ───────── ДОПУЩЕНИЯ ПРОБЫ ─────────
const A = {
  LOAD_PRICE: 0.5,   // ДОПУЩЕНИЕ: цена работы Промышленника растёт с загрузкой — при 100 % на +50 %
  OFF_KEEP_DAYS: 3,   // ДОПУЩЕНИЕ: сырьё содержания, которого нет на телах системы, — запас на 3 суток (возится со станции)
  PREPAY: 0.5,   // ДОПУЩЕНИЕ: предоплата заказа компонентов у Промышленника
  BODY_TRIP: 2,   // ДОПУЩЕНИЕ: рейс к другому телу системы и обратно — 2 такта
  JOB_FEE: 0.2,   // плата за работу по заказу — 20 % цены компонента (как заказ производства у колонии NPC)
  SHIP_LIFE_DAYS: 30,   // ДОПУЩЕНИЕ: срок износа корабля в себестоимости (как upkeepDays зданий)
  FEE: 0.10,                 // комиссия биржи (ТЗ §8.41.4, слово пользователя)
  NORM_DAYS: 1, LO: 0.3, HI: 4, EMPTY_HOUR: 0.05,   // цена сырья (ТЗ §8.41.4)
  TAX: 0.10,                 // налог с прибыли (ТЗ §8.41.6)
  MOTHBALL_DAYS: 1, RAZE_DAYS: 3,   // ДОПУЩЕНИЕ: сутки убытка подряд — консервация, трое суток консервации — снос
  RAZE_BACK: 0.5,   // снос возвращает половину вложенного (правило игры)
  MARKUP_MIN: 0.1,   // ДОПУЩЕНИЕ: ниже себестоимости + 10 % предприниматель не продаёт
  ASK_STEP: 0.02, BID_STEP: 0.02,   // стакан: шаг цены продавца за час на каждые сутки накопленного сверх суток продаж; шаг заявки покупателя за час (ДОПУЩЕНИЯ)
  MARKUP0: 0.2, MARKUP_STEP: 0.05, MARKUP_MAX: 1,   // наценка продавца продукции (§8.41.5)
  PAYBACK: 20,               // окупаемость нового здания, суток (§8.41.8)
  BLD_LIFE_DAYS: 30,         // ДОПУЩЕНИЕ: срок износа здания в себестоимости — как у корабля (SHIP_LIFE_DAYS) и upkeepDays зданий
  RUSH: 0.10,                // ДОПУЩЕНИЕ: надбавка за срочность заказа вехи, в сутки (П6)
  TOX_NORM: 25,              // ДОПУЩЕНИЕ: норма токсичности дома — средняя природная у твёрдых планет с жизнью (ТЗ «Колония», замер 24,5)
  TAX_STEP: 0.02, TAX_MAX: 0.30,   // налог с прибыли по отраслям: шаг в сутки (ДОПУЩЕНИЕ) и предел из ТЗ §8.41.6 (0…30 %)
  KEEP_DAYS: 1,              // запас входов здания, который бот держит, суток
  STORE0: 6000, STORE_PER_B: 4000, STORE_BLD: 10000,   // склад бота: основа + за здание; здание «Склад» Администратора
  RENT_STORE: 0.01,          // аренда места у Администратора: 1 % ценности в сутки (как RENT, §8.38)
  SHIP_CAP: 6000,            // трюм стартового корабля с реактором, ед.
  TRIP_OWN: 12, TRIP_FAR: 36,   // рейс к станции своей системы и (телепортом) к дальней, туда-обратно, тактов
  VAHTA: 2,                  // стартовая вахта производящих ботов, жителей
  START_FOOD_DAYS: 5, START_BATT_DAYS: 5,
  STATION_STOCK: 10000,      // запас станции: каждого сырья, по базовой цене (слово пользователя)
};
const CRYPTO = { admin: 20000, colonist: 5000, farmer: 10000, miner: 10000, energy: 10000, industry: 10000, military: 20000 };
const ROLE_NAME = { admin: 'Администратор', colonist: 'Колонист', farmer: 'Фермер', miner: 'Шахтёр', energy: 'Майнер',
  industry: 'Промышленник', military: 'Военный', trader: 'Торговец' };
// КОНКУРЕНЦИЯ (слово пользователя: «раз это рынок — не хватает конкуренции; сделаем всех по 2 на колонии… пусть конкурируют
// за цены и ресурсы»; «всех удваивай, кроме Администратора и Военного»): в каждой отрасли два бота, у каждого свой кошелёк,
// склад и здания; второй — ключ роль + '2', тот же стартовый набор
const DOUBLE = ['colonist', 'farmer', 'miner', 'energy', 'industry'];
for (const r of DOUBLE) ROLE_NAME[r + '2'] = ROLE_NAME[r] + ' 2';
const botsOf = (C, role) => Object.values(C.bots).filter(b => b.role === role);
// стартовые здания ролей — «сырьё на пару зданий» (слово пользователя)
const START_BUILD = { admin: ['store'], colonist: ['dome'], farmer: ['farm', 'farm'], miner: ['mine_best', 'mine_best'],
  energy: ['gen', 'mfarm'], industry: ['prod'], military: [] };

let NOW = 0;   // такт прогона (для заявок, выставленных вне хода бота)
// ───────── учёт предприятия: доходы и расходы по видам и по товарам (слова пользователя: «расчёт себестоимости по факту
// расходов и приходов раз в час на всё предприятие, а не на отдельную операцию»; «с разбиением на типы доходов и расходов,
// относящихся к ним») ─────────
// Каждая трата бота записывается видом (сырьё, энергия, труд, содержание, корабли, налоги и сборы) на товар, к которому она
// относится («линия»: пища 1 ур., батареи, реголит, крипта майнинга, рабочие Колониста…); трата здания — на его выпуск (b.mix —
// доли продуктов в его последнем выпуске), корабля — на добытое им; не относящееся ни к чему (налог, аренда склада) — «общие»,
// они делятся между линиями по доле их затрат. Каждый час итог часа уходит в историю (24 часа). Себестоимость единицы по
// факту = затраты линии за сутки ÷ выпуск за сутки: полная — все виды; переменная — сырьё, энергия, труд.
const VAR_TYPES = new Set(['сырьё', 'энергия', 'труд', 'расходники']);   // расходники — буры кораблей на съём
function ledOf(bot) { return bot.led = bot.led || { cur: { cost: {}, out: {}, inc: {} }, hist: [] }; }
function bookCost(bot, line, type, v) { if (!(v > 0)) return; const c = ledOf(bot).cur.cost; c[line] = c[line] || {}; c[line][type] = (c[line][type] || 0) + v; }
function bookOut(bot, line, q) { if (!(q > 0)) return; const o = ledOf(bot).cur.out; o[line] = (o[line] || 0) + q; }
function bookInc(bot, line, type, v) { if (!(v > 0) || !bot) return; const c = ledOf(bot).cur.inc; c[line] = c[line] || {}; c[line][type] = (c[line][type] || 0) + v; }
function bookB(bot, b, type, v) { const m = b && b.mix; if (!m || !Object.keys(m).length) return bookCost(bot, 'общие', type, v); for (const k in m) bookCost(bot, k, type, v * m[k]); }
function setMix(b, out) { const tot = Object.keys(out).reduce((a, k) => a + out[k] * (isRaw(k) ? base(k) : 1), 0); if (!(tot > 0)) return; b.mix = {}; for (const k in out) b.mix[k] = out[k] * (isRaw(k) ? base(k) : 1) / tot; }
function closeHour(bot) { const L = ledOf(bot); L.hist.push(L.cur); if (L.hist.length > 23) L.hist.shift(); L.cur = { cost: {}, out: {}, inc: {} }; bot.factCache = null; }
// себестоимость по факту за последние сутки: { full, vari, out } на единицу линии; выпуска не было — null
function factCost(bot, line) {
  if (!bot.factCache) { const L = ledOf(bot), recs = L.hist.concat([L.cur]), cost = {}, out = {};
    for (const r of recs) { for (const k in r.out) out[k] = (out[k] || 0) + r.out[k]; for (const k in r.cost) { cost[k] = cost[k] || {}; for (const ty in r.cost[k]) cost[k][ty] = (cost[k][ty] || 0) + r.cost[k][ty]; } }
    const sum = o => Object.values(o || {}).reduce((a, x) => a + x, 0), lines = Object.keys(cost).filter(k => k !== 'общие'), tot = lines.reduce((a, k) => a + sum(cost[k]), 0), common = sum(cost['общие']);
    const res = {}; for (const k of Object.keys(out)) { const c = cost[k] || {}, own = sum(c), vari = Object.keys(c).filter(ty => VAR_TYPES.has(ty)).reduce((a, ty) => a + c[ty], 0);
      const share = tot > 0 ? own / tot : 1 / Math.max(1, Object.keys(out).length);
      res[k] = { full: (own + common * share) / out[k], vari: vari / out[k], out: out[k], by: c }; }
    bot.factCache = res; }
  return bot.factCache[line] || null;
}
// все затраты предприятия за последние сутки (для проверки «денег нет»: кошелёк меньше суток расходов)
function dayCostAll(bot) { const d = ledDay(bot); let v = 0; for (const k in d.cost) for (const ty in d.cost[k]) if (ty !== 'износ') v += d.cost[k][ty]; return v; }   // деньги: износ — не платёж
// ОКУПАЕМОСТЬ ВЛОЖЕНИЙ В СЕБЕСТОИМОСТИ (слово пользователя «с правками согласен»: цены сырья падали к нулю — в цену не входила
// постройка): раз в час каждое работающее здание и купленный корабль относят на свои линии износ — вложенное ÷ срок службы.
// Износ входит в ПОЛНУЮ себестоимость (не в переменную): он — пол цены, пока у бота есть деньги на сутки платежей; решение
// «работать или стоять» по-прежнему по переменным затратам и содержанию (вложенное уже потрачено)
function wearHour(bot) {
  for (const b of bot.buildings) if (!b.mothball && b.capex > 0) bookB(bot, b, 'износ', b.capex / (A.BLD_LIFE_DAYS * DAY) * HOUR);
  for (const f of (bot.fleet || []).concat(bot.fleetMil || [])) if (!f.moth && f.capex > 0) bookCost(bot, 'общие', 'износ', f.capex / (A.SHIP_LIFE_DAYS * DAY) * HOUR);
}
// итог учёта за сутки по товарам (для отчёта): приход и расход по видам
function ledDay(bot) { const L = ledOf(bot), recs = L.hist.concat([L.cur]), cost = {}, inc = {}, out = {};
  for (const r of recs) { for (const k in r.out) out[k] = (out[k] || 0) + r.out[k];
    for (const [src, dst] of [[r.cost, cost], [r.inc, inc]]) for (const k in src) { dst[k] = dst[k] || {}; for (const ty in src[k]) dst[k][ty] = (dst[k][ty] || 0) + src[k][ty]; } }
  return { cost, inc, out }; }
// ───────── биржа: стакан заявок (ТЗ §8.41.4; слова пользователя: «нужны реальные торговые механизмы»; «накопление объёма
// должно снижать стоимость, чтоб получить средства и не сидеть без денег») ─────────
// Заявка на продажу (лот): { seller, key, qty, price, t, floor, sold: [{t, n}] } — цену ставит продавец, и сырью, и продукции;
// запас станции Торговца — по базе (слово пользователя). Заявка на покупку: ex.bids { buyer, key, qty, price, max, t }.
// Сделка — когда цена покупки встречает цену продажи, по цене заявки, стоявшей раньше. Справочная цена — средняя цена сделок
// за сутки; сделок не было — самая дешёвая заявка на продажу; нет и её — прошлая сделка или база. Формулы цены сырья нет.
function makeExchange(id, name, owner) { return { id, name, owner, lots: [], bids: [], log: [], trades: [], last: {} }; }
function exDemand(ex, key, now) {
  let d = 0; for (const e of ex.log) if (e.key === key && now - e.t < DAY) d += e.bought + e.unmet; return d;
}
function refPrice(ex, key, now) {
  let v = 0, n = 0; for (const x of ex.trades) if (x.key === key && now - x.t < DAY) { v += x.p * x.n; n += x.n; }
  if (n > 0) return v / n;
  const ls = ex.lots.filter(l => l.key === key && l.qty >= 1);
  if (ls.length) return Math.min(...ls.map(l => l.price));
  return ex.last[key] || base(key);
}
const rawPrice = refPrice;
const lotPrice = (ex, l, now) => l.price;
// сделка: n единиц лота l покупателю по цене p (без комиссии), товар — в dest
function exDeal(ex, l, buyer, n, p, dest, now) {
  const pay = p * (1 + A.FEE);
  buyer.crypto -= n * pay; l.seller.crypto += n * p; ex.owner.crypto += n * p * A.FEE; const key = l.key;
  if (buyer.colony !== undefined || buyer.role) { buyer.boughtQ = buyer.boughtQ || {}; buyer.boughtPay = buyer.boughtPay || {}; buyer.boughtQ[key] = (buyer.boughtQ[key] || 0) + n; buyer.boughtPay[key] = (buyer.boughtPay[key] || 0) + n * pay; }
  l.seller.sales += n * p; buyer.spent += n * pay; buyer.byKey = buyer.byKey || {}; buyer.byKey[key] = (buyer.byKey[key] || 0) + n * pay;
  if (isRaw(key) && buyer.role && buyer.role !== 'trader') (buyer.buyLog = buyer.buyLog || []).push({ t: now, key, n, pay: n * pay });
  bookInc(l.seller, key, 'продажи', n * p);
  buyer.dealN = (buyer.dealN || 0) + 1; buyer.dealV = (buyer.dealV || 0) + n * pay; l.seller.dealN = (l.seller.dealN || 0) + 1; l.seller.dealV = (l.seller.dealV || 0) + n * p;
  l.qty -= n; (l.sold = l.sold || []).push({ t: now, n }); dest[key] = (dest[key] || 0) + n;
  ex.last[key] = p; ex.turn = (ex.turn || 0) + n * pay; ex.trades.push({ t: now, key, n, p });
}
// купить сразу из заявок на продажу не дороже maxUnit (цена с комиссией)
function exBuy(ex, buyer, key, qty, maxUnit, dest, now) {
  let got = 0;
  const ls = ex.lots.filter(l => l.key === key && l.qty > 0 && l.seller !== buyer).sort((a, b) => a.price - b.price), none = !ls.length;
  for (const l of ls) {
    if (got >= qty - 1e-9) break;
    const pay = l.price * (1 + A.FEE);
    if (pay > maxUnit) break;
    const n = Math.min(l.qty, qty - got, Math.floor(buyer.crypto / pay));
    if (n <= 0) break;
    exDeal(ex, l, buyer, n, l.price, dest, now); got += n;
  }
  ex.lots = ex.lots.filter(l => l.qty > 1e-9);
  ex.log.push({ t: now, key, bought: got, unmet: Math.max(0, qty - got), none });   // none — товара на бирже не было вовсе (нехватка, а не спор о цене)
  return got;
}
// выставить на продажу: новая заявка — по цене продавца (сырьё без своей цены — по справочной), к старой — добавить
function exSell(ex, seller, key, qty, price, floor) {
  if (qty <= 0) return;
  let l = ex.lots.find(x => x.seller === seller && x.key === key);
  if (!l) ex.lots.push(l = { seller, key, qty: 0, price: price != null ? price : refPrice(ex, key, NOW), t: NOW, sold: [] });
  if (floor != null) l.floor = floor;
  l.qty += qty; exMatch(ex, key, NOW);
}
// заявки на покупку, встретившие цену продажи, исполняются (по цене той, что стояла раньше)
function exMatch(ex, key, now) {
  const bids = ex.bids.filter(b => b.key === key && b.qty >= 1).sort((a, b) => b.price - a.price);
  for (const b of bids) {
    const ls = ex.lots.filter(l => l.key === key && l.qty >= 1 && l.seller !== b.buyer && l.price <= b.price).sort((x, y) => x.price - y.price);
    for (const l of ls) { if (b.qty < 1) break;
      const p = (l.t || 0) <= b.t ? l.price : b.price, n = Math.min(l.qty, b.qty, Math.floor(b.buyer.crypto / (p * (1 + A.FEE))));
      if (n <= 0) break;
      exDeal(ex, l, b.buyer, n, p, b.buyer.stock, now); b.qty -= n; b.buyer.bidGot = (b.buyer.bidGot || 0) + n; }
  }
  ex.lots = ex.lots.filter(l => l.qty > 1e-9); ex.bids = ex.bids.filter(b => b.qty >= 1);
}
// ЗАЯВКА НА ПОКУПКУ: не купил сразу — встаёт в стакан по своей цене; цена растёт на BID_STEP в час, пока не встретит продавца,
// но не выше предела (во что товар обходится покупателю в деле); живёт сутки, обновляется при каждой покупке
function exBid(ex, buyer, key, qty, price, max, now) {
  let b = ex.bids.find(x => x.buyer === buyer && x.key === key);
  if (!b) ex.bids.push(b = { buyer, key, qty: 0, price: Math.min(price, max), max, t: now });
  b.qty = qty; b.max = max; b.seen = now; b.price = Math.min(b.price, max);
  exMatch(ex, key, now);
}
// ЦЕНА ПРОДАВЦА СЛЕДУЕТ ЗА НАКОПЛЕНИЕМ (раз в час): непроданного больше, чем продаётся за сутки, — цена снижается тем сильнее,
// чем больше суток продаж накопилось (×1/(1 + ASK_STEP × ln(сутки))); раскупают быстрее, чем за четверть суток, — +ASK_STEP.
// Ниже переменной себестоимости (l.floor: сырьё, энергия, труд, расходники на единицу по факту) не опускается, пока у продавца есть деньги на сутки
// платежей по учёту; денег нет — пол снимается: накопленное продаётся, чтобы получить средства. Пол батареи у Майнера с
// майнинг-фермой не снимается (l.hard): непроданное он сжигает в майнинге, а не сбрасывает
function askStep(ex, bot, t, cashShort) {
  for (const l of ex.lots) { if (l.seller !== bot || l.fixed) continue;
    l.sold = (l.sold || []).filter(x => t - x.t < DAY);
    const soldDay = l.sold.reduce((a, x) => a + x.n, 0), days = l.qty / Math.max(1, soldDay);
    let p = l.price;
    if (days > 1) p = p / (1 + A.ASK_STEP * Math.log(days));
    else if (days < 0.25 && soldDay > 0) p = p * (1 + A.ASK_STEP);
    const floor = cashShort && !l.hard ? 0 : (l.floor || 0);
    l.price = Math.max(p, floor, 1e-6);
  }
}
function bidStep(ex, t) {
  ex.bids = ex.bids.filter(b => t - (b.seen || b.t) < DAY && b.qty >= 1);
  // заявка поднимается, только чтобы дотянуться до продавца, который есть (заявки на продажу дороже неё), и не дороже,
  // чем позволяет кошелёк на всё количество
  for (const b of ex.bids) { if (!ex.lots.some(l => l.key === b.key && l.seller !== b.buyer && l.qty >= 1 && l.price > b.price)) continue;
    b.price = Math.min(b.max, b.buyer.crypto / Math.max(1, b.qty) / (1 + A.FEE), b.price * (1 + A.BID_STEP)); }
  for (const k of new Set(ex.bids.map(b => b.key))) exMatch(ex, k, t);
}
const myLot = (ex, bot, key) => ex.lots.filter(l => l.seller === bot && l.key === key).reduce((a, l) => a + l.qty, 0);
function exWithdraw(ex, bot, key) { let q = 0; for (const l of ex.lots) if (l.seller === bot && l.key === key) { q += l.qty; l.qty = 0; }
  ex.lots = ex.lots.filter(l => l.qty > 1e-9); return q; }

// ───────── мир ─────────
const gal = G.RealWorld.galaxy();
function pickColonies() {
  const far = gal.stars.filter(s => s.zone <= 2).sort((a, b) => (b.x * b.x + b.y * b.y) - (a.x * a.x + a.y * a.y));
  const ok = [];
  for (const s of far.slice(0, NCOLS > 2 ? 3000 : 600)) { const i = G.RealWorld.startPlanetIndex(s.id, true); if (i != null) ok.push({ s, i }); if (ok.length > (NCOLS > 2 ? 200 : 40)) break; }
  if (NCOLS > 2) {   // скопление: колония и её N − 1 ближайших соседей с наименьшей суммой расстояний
    const d = (a, b) => Math.hypot(a.s.x - b.s.x, a.s.y - b.s.y); let bestN = null;
    for (const a of ok) { const nb = ok.filter(b => b !== a).sort((x, y) => d(a, x) - d(a, y)).slice(0, NCOLS - 1), sum = nb.reduce((q, b) => q + d(a, b), 0);
      if (!bestN || sum < bestN.sum) bestN = { sum, list: [a].concat(nb) }; }
    return bestN.list; }
  let best = null;
  for (let a = 0; a < ok.length; a++) for (let b = a + 1; b < ok.length; b++) {
    const d = Math.hypot(ok[a].s.x - ok[b].s.x, ok[a].s.y - ok[b].s.y);
    if (!best || d < best.d) best = { a: ok[a], b: ok[b], d };
  }
  return [best.a, best.b];
}

// бот: свой кошелёк, свой склад, свои здания
function makeBot(role, colony) {
  return { role, colony, crypto: CRYPTO[role] || 0, stock: {}, pop: 0, rentIn: 0, buildings: [], energy: 0, markup: {},
    ship: { cap: A.SHIP_CAP, busyTill: 0, cargo: null, teleport: role === 'admin' }, minerShips: 0, remote: {}, sales: 0, spent: 0, sold: {},
    profitDay: 0, cryptoDayStart: 0, mined: 0, minted: 0, idle: {}, hungry: 0, waste: 0, rentStore: 0, notes: [] };
}
const note = (bot, t, text) => { bot.notes.push('с' + (t / DAY).toFixed(2) + ' ' + text); EVT.push('с' + (t / DAY).toFixed(2) + ' | ' + (bot.colony ? bot.colony.name : '—') + ' | ' + (ROLE_NAME[bot.id] || ROLE_NAME[bot.role] || bot.role) + ' | ' + text); if (TRACE) console.log(bot.colony.name, ROLE_NAME[bot.role], text); };
const ctr = (a, b, v) => { for (const x of [a, b]) if (x && v > 0) { x.ctrN = (x.ctrN || 0) + 1; x.ctrV = (x.ctrV || 0) + v; } };   // договор: аренда, заказ, подряд
const has = (bot, k) => bot.stock[k] || 0;
const take = (bot, k, q) => { bot.stock[k] = (bot.stock[k] || 0) - q; };
const put = (bot, k, q) => { bot.stock[k] = (bot.stock[k] || 0) + q; };
const volOf = s => Object.keys(s).reduce((a, k) => a + Math.max(0, s[k] || 0), 0);
const capOf = bot => A.STORE0 + A.STORE_PER_B * bot.buildings.length + (bot.rentStore || 0);

function makeColony(name, star, planetIdx, station) {
  const sys = G.generateSystem(star), planet = G.sysBody(sys, planetIdx), surf = G.generateSurface(planet, star);
  const C = { name: star.name + ' ' + 'abcdefghij'[planetIdx], star, planetIdx, planet, surf, bots: {}, used: {}, station };
  for (const r of ['admin', 'colonist', 'farmer', 'miner', 'energy', 'industry', 'military']) for (const id of DOUBLE.includes(r) ? [r, r + '2'] : [r]) { C.bots[id] = makeBot(r, C); C.bots[id].id = id; }
  C.ex = makeExchange('planet:' + name, 'биржа ' + C.name, C.bots.admin);
  C.grow = 0;
  // ДРУГИЕ ПЛАНЕТЫ И ЛУНЫ СИСТЕМЫ ОСВАИВАТЬ МОЖНО ВСЕМ (слово пользователя: «и другие планеты всем можно осваивать, не
  // забудь»): корабли копают там, шахты ставятся там. Добытое на чужом теле лежит на месте (bot.remote) и едет домой рейсом
  // своего корабля (BODY_TRIP тактов туда-обратно, ДОПУЩЕНИЕ: полёт внутри системы — минуты). Газовые гиганты — без поверхности.
  for (const h of surf.hexes) { h._body = planetIdx; h._key = planetIdx + ':' + h.q + ',' + h.r; }
  C.allHexes = surf.hexes.slice(); C.bodies = [planetIdx];
  for (const b of sys.bodies || sys.planets) { const bi = sys.bodies ? (b.index != null ? b.index : sys.bodies.indexOf(b)) : sys.planets.indexOf(b);
    if (b === planet || b.type === 'gas' || b.inBelt) continue;
    let sf; try { sf = G.generateSurface(b, star); } catch (e) { continue; }
    if (!sf || !sf.hexes || !sf.hexes.length) continue;
    const id = 'b' + C.bodies.length; C.bodies.push(id);
    for (const h of sf.hexes) { h._body = id; h._key = id + ':' + h.q + ',' + h.r; C.allHexes.push(h); }
  }
  return C;
}
// экология и условия — функциями игры по всем зданиям планеты
function envCol(C) {
  const buildings = []; for (const r in C.bots) for (const b of C.bots[r].buildings) if (!b.hex || b.hex._body === C.planetIdx) buildings.push(b);   // экология — только своей планеты
  return { star: C.star.id, planet: C.planetIdx, buildings, stock: {}, comp: {} };
}
const cellsOf = k => (COL_BUILDING[k] && COL_BUILDING[k].cells) || 1;
// ДОМ НЕ ЗАСТРАИВАЕТСЯ ШАХТАМИ (правило игры, CLAUDE.md «очистные»/`toxKills`: шахта, уводящая рост купола из плюса в ноль
// или хуже нынешнего, дома не ставится — ресурс берут на других телах и кораблями): новая шахта на домашней планете — только
// если рост сытого купола (2Q − 1) с ней остаётся выше нуля, а если он уже не выше — не хуже нынешнего
function homeOk(C, kind, hex) {
  if (!hex || hex._body !== C.planetIdx) return true;
  const g = env => 2 * Colony.birthEnv(Object.assign(env, { race: undefined }), C.surf).all - 1;
  const e0 = envCol(C), now = g(e0), e1 = envCol(C); e1.buildings = e1.buildings.concat([{ kind, q: hex.q, r: hex.r, lvl: 1, hex }]);
  const after = g(e1);
  return now > 0 ? after > 0 : after >= now;
}
const hexKey = h => h._key || (h.q + ',' + h.r);
function freeHex(C, kind) {
  const need = cellsOf(kind), B = COL_BUILDING[kind];
  const cand = (B.group ? C.allHexes : C.surf.hexes).filter(h => (C.used[hexKey(h)] || 0) + need <= 6);   // шахты — на любом теле системы, прочее — дома
  if (B.group) {
    let best = null, bv = 0;
    let home = null;
    for (const h of cand) {
      const o = Colony.mineOutput(h, kind, 1), v = Object.keys(o).reduce((a, k) => a + o[k] * rawPrice(C.ex, k, 0), 0);
      if (v > bv) { if (h._body === C.planetIdx) { if (home == null) home = homeOk(C, kind, h); if (!home) continue; } bv = v; best = h; }
    }
    return best;
  }
  // ДОМ — НА ДРУГОЙ ГЕКС, А НЕ СТОПКОЙ (ТЗ «Автоуправление», токсичность: здание, уводящее рост купола в минус, — на другой
  // гекс): ядовиты секции СВЕРХ ПЕРВОЙ на одном гексе, поэтому сначала пустая суша, потом занятая; первый гекс, где рост
  // куполов не уходит в минус
  const land = h => h.terrain !== 'water' && h.terrain !== 'hsea';
  const order = cand.slice().sort((a, b) => (land(b) - land(a)) || ((C.used[hexKey(a)] || 0) - (C.used[hexKey(b)] || 0)));
  return order.find(h => homeOk(C, kind, h)) || order[0];
}
function bestMine(C, t = 0) {   // лучшая шахта по выручке на свободном гексе по ценам биржи
  let best = null;
  for (const k of ['mine_s', 'mine_e', 'mine_b', 'mine_c']) {
    const h = freeHex(C, k); if (!h) continue;
    const o = Colony.mineOutput(h, k, 1), v = Object.keys(o).reduce((a, x) => a + o[x] * rawPrice(C.ex, x, t), 0);
    if (!best || v > best.v) best = { kind: k, hex: h, v };
  }
  return best;
}
function costOf(kind) { const c = Colony.buildCost(COL_BUILDING[kind], 1), o = {}; for (const k in c.raw) o[k] = c.raw[k]; for (const k in c.comp) o[k] = c.comp[k]; return o; }
function upkeepDay(kind) { const u = Colony.upkeepOf(COL_BUILDING[kind], { lvl: 1 }), o = {}; for (const k in u.raw) o[k] = u.raw[k]; for (const k in u.comp) o[k] = u.comp[k]; return o; }
const enTick = kind => Colony.enOf({ kind, lvl: 1 }, { buildings: [] }) || 0;
function place(C, bot, kind, hex, t) {
  hex = hex || freeHex(C, kind); if (!hex) return null;
  // ДОМ НЕ ОТРАВЛЯЕТСЯ НИКАКОЙ ПОСТРОЙКОЙ (не только шахтой): дома не ставится то, что уводит рост куполов в минус (кроме старта)
  if (t > 0 && !homeOk(C, kind, hex)) { C.homeRefused = C.homeRefused || {}; C.homeRefused[kind] = (C.homeRefused[kind] || 0) + 1; return null; }
  const b = { kind, q: hex.q, r: hex.r, lvl: 1, owner: bot.role, hex, born: t, capex: valueOf(C, costOf(kind), t) };   // вложено — для износа в себестоимости
  C.used[hexKey(hex)] = (C.used[hexKey(hex)] || 0) + cellsOf(kind);
  bot.buildings.push(b);
  note(bot, t, 'построил: ' + COL_BUILDING[kind].name);
  return b;
}

// ───────── старт (ТЗ §8.41.11) ─────────
function start(C, stations) {
  const B = C.bots;
  B.trader = stations.own.owner;
  // Администратор: первым — «Склад», он же биржа планеты (слово пользователя: «биржа — только на автономных колониях,
  // отдельное здание — склад; первое, что администратор построит»); купол Колонисту; корабль — баржа с телепортом
  for (const c of botsOf(C, 'colonist')) { place(C, c, 'dome', null, 0); c.pop = 10; }
  const ids = Object.keys(B).filter(id => id !== 'trader');
  for (const id of ids) {
    const bot = B[id], r = bot.role;
    for (const k of START_BUILD[r]) {
      if (k === 'mine_best') { const m = bestMine(C); if (m) place(C, bot, m.kind, m.hex, 0); }
      else if (!(r === 'colonist' && k === 'dome')) place(C, bot, k, null, 0);
    }
    if (bot.buildings.some(b => b.kind !== 'store') && r !== 'colonist') bot.pop = A.VAHTA;
    if (r === 'admin') bot.storeCap = A.STORE_BLD;
  }
  // запас пищи и батарей на 5 суток вахте и зданиям, вода и пища куполу
  for (const id of ids) {
    const bot = B[id], workers = bot.role === 'colonist' ? 0 : bot.pop;
    put(bot, 'food1', workers * DAY * A.START_FOOD_DAYS);
    const en = bot.buildings.reduce((a, b) => a + enTick(b.kind), 0);
    put(bot, 'energy1', Math.ceil(en * DAY * A.START_BATT_DAYS / COL.ENERGY_PER_COMP[1]));
    for (const b of bot.buildings) { const u = upkeepDay(b.kind); for (const k in u) put(bot, k, u[k] * A.START_FOOD_DAYS); }
  }
  for (const r of ids) { put(B[r], 'equip1', DAY * A.START_FOOD_DAYS); put(B[r], 'food1', DAY * A.START_FOOD_DAYS); }   // буры и пища экипажу на 5 суток
  const M = COL.DOME_MEAL[1];
  for (const c of botsOf(C, 'colonist')) { put(c, 'food1', M.food * DAY * A.START_FOOD_DAYS); put(c, 'water', M.water * DAY * A.START_FOOD_DAYS); }
  // Майнер: сырьё батарей на 3 суток генератору; Промышленник — на первые сутки выпуска; Фермер — сырьё пищи на 3 суток
  const eR = recipe('energy', 1); for (const e of botsOf(C, 'energy')) for (const k in eR) put(e, k, eR[k] * COL.GEN_MAKE * DAY * 3 / 10);
  const fR = recipe('food', 1); for (const f of botsOf(C, 'farmer')) for (const k in fR) put(f, k, fR[k] * COL.FARM_OPS * 2 * DAY / 4);
}

// ───────── ДЕЛОВОЕ ЯДРО (слово пользователя: «приводи всех к единой логике с учётом специфики: каждый стремится к прибыли и
// умеет управлять рисками и инвестициями») ─────────
// Каждое здание и корабль — своя единица прибыли. За такт: выручка = выпуск × цена биржи (товар в избытке — свой лот больше
// суточного оборота рынка — не продастся: 0); затраты = входы по цене + рабочий (аренда) + содержание + энергия.
// РИСК: убыточная единица не работает (рабочий возвращается, сырьё не жжётся), кроме НУЖНОЙ — её выпуск закрывает свою
// нехватку бота или нужду колонии. ВЫПУСК ПОД СПРОС следует сам: товар в избытке — выручка 0 — единица встаёт.
// ВЛОЖЕНИЯ: новое здание — только если по свободному спросу (evalBuild) окупается за PAYBACK суток.
// ИЗБЫТОК — У ВСЕГО ТОВАРА, И У СЫРЬЯ ТОЖЕ: свой лот больше суточного выкупа рынка — товар не продастся, выручка 0
const glut = (C, bot, key, t) => myLot(C.ex, bot, key) > Math.max(50, exStats(C.ex, key, t).bought);
const sellP = (C, bot, key, t) => glut(C, bot, key, t) ? 0 : (isRaw(key) ? rawPrice(C.ex, key, t) : refPrice(C.ex, key, t));
// выработка, на которую бот рассчитывает: есть аренда (или Колонист) — полная, иначе вахта (П3)
const kOf = bot => bot.role === 'colonist' || (bot.rentIn || 0) >= 1 ? 1 : COL.SHIFT_K;
function unitFlow(C, bot, kind, hex, tier) {   // выпуск и входы ЗА ТАКТ при работе, крипта майнинга
  const out = {}, inp = {}, add = (o, r, x) => { for (const k in r) o[k] = (o[k] || 0) + r[k] * x; };
  if (COL_BUILDING[kind] && COL_BUILDING[kind].group && hex) { const o = Colony.mineOutput(hex, kind, 1); add(out, o, kOf(bot)); }
  else if (kind === 'gen') { add(inp, recipe('energy', 1), COL.GEN_MAKE); out.energy1 = COL.GEN_MAKE; }
  else if (kind === 'farm') { tier = tier || (bot.farmPlan || [1])[0]; add(inp, recipe('food', tier), COL.FARM_OPS * kOf(bot)); out['food' + tier] = COL.FARM_OPS * kOf(bot) * COL.FARM_FOOD_YIELD[tier][0]; }
  else if (kind === 'prod') { const cap = COL.PROD_RATE[1] * kOf(bot); for (const m of ['struct', 'compute', 'equip']) { const o = G.compOut(m, 1) || 1; add(inp, recipe(m, 1), cap / 3 / o); out[m + 1] = (out[m + 1] || 0) + cap / 3; } }
  else if (kind === 'mfarm') { const M = COL.MFARM[1]; inp.energy1 = M.en / COL.ENERGY_PER_COMP[1]; return { out, inp, crypto: M.crypto * kOf(bot) }; }
  return { out, inp, crypto: 0 };
}
// Продукцию бот продаёт по СВОЕЙ цене: себестоимость × (1 + наценка, не ниже MARKUP_MIN), пока её берут (нет избытка);
// сырьё — по цене биржи. Ферма считает оба рецепта и берёт выгодный (bot.farmPlan).
function unitMargin(C, bot, b, t, tier) {   // прибыль единицы за такт при нынешних ценах; null — не считается (купол, склад…)
  if (!['gen', 'farm', 'prod', 'mfarm'].includes(b.kind) && !(COL_BUILDING[b.kind] && COL_BUILDING[b.kind].group)) return null;
  if (b.kind === 'farm' && !tier) { const m1 = unitMargin(C, bot, b, t, 1), m2 = unitMargin(C, bot, b, t, 2);
    bot.farmPlan = m2 > m1 ? [2, 1] : [1, 2]; return Math.max(m1, m2); }
  const f = unitFlow(C, bot, b.kind, b.hex, tier), busy = b.kind === 'prod' && (C.orders.some(o => o.seller === bot) || C.jobs.some(j => j.seller === bot));
  let cost = ((rentP(C)) + fixedDay(C, b.kind, t, bot)) / DAY, rawRev = 0, prodRev = 0, prodGlut = false;
  // батарея в майнинге — по упущенной выгоде: продаётся — по цене биржи, не продаётся (лот больше выкупа) — по переменной
  // себестоимости выпуска (её делают сверх продаж)
  const inP = k => b.kind === 'mfarm' && k === 'energy1' ? (glut(C, bot, k, t) ? ((factCost(bot, k) || {}).vari || 0) : refPrice(C.ex, k, t)) : costIn(C, bot, k, t);
  for (const k in f.inp) cost += f.inp[k] * inP(k);
  // сырьё: нужное самому — по цене, по которой его иначе пришлось бы купить; лишнее — по бирже, если продастся
  const need = needsOf(C, bot);
  for (const k in f.out) { if (isRaw(k)) { const own = Math.max(0, Math.min(f.out[k], ((need[k] || 0) - has(bot, k)) / DAY));
      rawRev += own * refPrice(C.ex, k, t) * (1 + A.FEE) + (f.out[k] - own) * sellP(C, bot, k, t); }
    else if (!busy && glut(C, bot, k, t)) prodGlut = true; else prodRev += f.out[k] * refPrice(C.ex, k, t); }
  if (Object.keys(f.out).some(k => !isRaw(k)) && !prodGlut) prodRev = Math.max(prodRev, (cost - rawRev) * (1 + A.MARKUP_MIN));
  return f.crypto + rawRev + prodRev - cost;
}
function vitalKeys(C, bot, t) {   // нужное: своя нехватка входов, содержание, нужда колонии
  const s = new Set(ownShort(C, bot));
  for (const k in bot.upkeepLack || {}) if (t - bot.upkeepLack[k] < DAY) s.add(k);
  if (C.short === 'energy') s.add('energy1');
  if (C.short === 'food') { s.add('food1'); s.add('water'); s.add('biomass'); }
  if (C.short === 'upkeep') for (const k in C.upkeepLack) if (t - C.upkeepLack[k] < DAY && !lotsOf(C.ex, k)) s.add(k);
  return s;
}
function planUnits(C, bot, t) {   // какие единицы работают: нужные, потом по прибыли; убыточные стоят
  const V = vitalKeys(C, bot, t), rows = [];
  for (const b of bot.buildings) { if (b.kind === 'dome') continue;
    const m = unitMargin(C, bot, b, t);
    if (b.kind === 'farm' && V.has('food1')) bot.farmPlan = [1, 2];   // колонии не хватает пищи — ферма делает пищу 1 ур. (ею кормятся купола)
    const f = m == null ? null : unitFlow(C, bot, b.kind, b.hex), vital = m == null || Object.keys(f.out).some(k => V.has(k));
    b.margin = m; rows.push({ b, m: m == null ? Infinity : m, vital }); }
  rows.sort((x, y) => (y.vital - x.vital) || (y.m - x.m));
  bot.active = new Set(rows.filter(r => r.vital || r.m > 0).map(r => r.b));
  // КОНСЕРВАЦИЯ И СНОС (ТЗ §8.41.12 «консервация вместо продажи в убыток»; снос — как в игре, возврат 50 % вложенного):
  // единица, простоявшая убыточной MOTHBALL_DAYS суток подряд, консервируется — не платит содержание, не ест энергию; стала
  // прибыльной — расконсервируется (сначала платит содержание, repay); законсервирована RAZE_DAYS суток — снос, половина
  // материалов постройки возвращается на склад, гекс освобождается
  for (const r of rows) { const b = r.b; if (r.m === Infinity) continue;
    if (bot.active.has(b)) { if (b.mothball) { b.mothball = false; b.unpaid = true; note(bot, t, 'расконсервировал: ' + COL_BUILDING[b.kind].name); } b.idleSince = null; continue; }
    if (b.idleSince == null) b.idleSince = t;
    if (!b.mothball && t - b.idleSince >= A.MOTHBALL_DAYS * DAY) { b.mothball = true; b.mothT = t; C.mothN = (C.mothN || 0) + 1; note(bot, t, 'законсервировал убыточное: ' + COL_BUILDING[b.kind].name); }
    if (b.mothball && t - b.mothT >= A.RAZE_DAYS * DAY) { const c = costOf(b.kind); for (const k in c) put(bot, k, c[k] * A.RAZE_BACK);
      if (b.hex) C.used[hexKey(b.hex)] = Math.max(0, (C.used[hexKey(b.hex)] || 0) - cellsOf(b.kind));
      bot.buildings = bot.buildings.filter(x => x !== b); C.razeN = (C.razeN || 0) + 1; note(bot, t, 'снёс законсервированное: ' + COL_BUILDING[b.kind].name + ', вернул половину материалов'); } }
  bot.stopped = rows.length - bot.active.size;
  C.unitsStopped = C.unitsStopped || {}; C.unitsStopped[bot.role] = (C.unitsStopped[bot.role] || 0) + bot.stopped;
  bot.order = rows.map(r => r.b);
}

// ───────── такт зданий одного бота ─────────
const FOOD_Q = { 1: 1, 2: 1.25, 3: 1.5 };
function stepBot(C, bot, t) {
  const L = bot.buildings;
  // рабочие: вахта (свои) + арендованные у Колониста; одно здание — один рабочий
  let hands = bot.pop + bot.rentIn;
  if (bot.role === 'colonist') hands = 0;
  const staffed = new Set();
  if (bot.role !== 'colonist' && (t % HOUR === 0 || !bot.active)) planUnits(C, bot, t);
  // ТРУД ПО ТЗ §8.41.3 (правило П3 черновика «шесть правил»): арендованный рабочий живёт в куполе — здание с ним даёт ПОЛНУЮ
  // выработку; своя вахта — × SHIFT_K × качество пищи. Арендованные встают первыми (за них уплачено в любом случае)
  let rented = bot.role === 'colonist' ? 0 : Math.floor(bot.rentIn || 0); const net = new Set();
  for (const b of (bot.order || L)) { if (b.kind === 'dome' || (bot.active && !bot.active.has(b))) continue; if (hands >= 1) { staffed.add(b); hands -= 1; if (rented >= 1) { net.add(b); rented -= 1; } } }
  // вахта ест: 1 пища за такт на жителя (shiftStep), лучшую первой; арендованные едят у Колониста
  let q = 0, ate = 0;
  if (bot.role !== 'colonist') for (let i = 0; i < bot.pop; i++) {
    const l = [3, 2, 1].find(x => has(bot, 'food' + x) >= 1);
    if (l) { const v = costIn(C, bot, 'food' + l, t); take(bot, 'food' + l, 1); q += FOOD_Q[l]; ate++;
      const st = [...staffed]; if (st.length) for (const b of st) bookB(bot, b, 'труд', v / st.length); else bookCost(bot, 'общие', 'труд', v); }
    else { bot.hungry++; C.evt.food = t; }
  }
  const foodK = ate ? q / ate : 1;
  if (bot.role !== 'colonist' && bot.pop > 0 && ate < bot.pop && t % HOUR === 0) {
    bot.pop = Math.max(0, bot.pop - 1); note(bot, t, 'вахта без пищи: житель погиб, осталось ' + bot.pop);
  }
  // энергия: генератор Майнера делает батареи и жжёт свои; остальные жгут купленные батареи
  for (const b of L) {
    if (b.kind !== 'gen' || !staffed.has(b) || b.unpaid) continue;
    const r = recipe('energy', 1);
    let n = COL.GEN_MAKE; for (const k in r) n = Math.min(n, Math.floor(has(bot, k) / r[k]));
    if (n > 0) { bookCost(bot, 'energy1', 'сырьё', Object.keys(r).reduce((a, k) => a + r[k] * n * costIn(C, bot, k, t), 0)); bookOut(bot, 'energy1', n); b.mix = { energy1: 1 }; }
    for (const k in r) take(bot, k, r[k] * n);
    put(bot, 'energy1', n); ownMade(C, bot, 'energy1', n, t); bot.made = (bot.made || 0) + n;
  }
  for (const b of L) {
    b.off = false;
    const need = enTick(b.kind); if (!need) continue;
    if (bot.energy < need) { const nb = Math.ceil((need - bot.energy) / COL.ENERGY_PER_COMP[1]); const g = Math.min(nb, Math.floor(has(bot, 'energy1'))); take(bot, 'energy1', g); bot.energy += g * COL.ENERGY_PER_COMP[1]; }
    if (bot.energy >= need) { bot.energy -= need; bookB(bot, b, 'энергия', need / COL.ENERGY_PER_COMP[1] * costIn(C, bot, 'energy1', t)); } else { b.off = true; C.evt.energy = t; bot.idle['нет энергии'] = (bot.idle['нет энергии'] || 0) + 1; }
  }
  const vahtaK = bot.role === 'colonist' ? 1 : COL.SHIFT_K * foodK, kB = b => net.has(b) ? 1 : vahtaK;   // вахта — половина выработки × качество пищи; от сети — полная
  const works = b => staffed.has(b) && !b.off && !b.unpaid;
  for (const b of L) if (b.kind !== 'dome' && bot.active && !bot.active.has(b)) bot.idle['убыточно — стоит'] = (bot.idle['убыточно — стоит'] || 0) + 1;
  for (const b of L) if (b.kind !== 'dome' && !staffed.has(b) && (!bot.active || bot.active.has(b))) bot.idle['нет рабочих'] = (bot.idle['нет рабочих'] || 0) + 1;
  for (const b of L) if (works(b)) b.worked = (b.worked || 0) + 1;   // проверка «прошлое такое же здание дало эффект» (§13 п. 11)
  // добыча
  const env = C.envCol || envCol(C), eco = Colony.ecology(env, C.surf);
  for (const b of L) {
    if (!COL_BUILDING[b.kind].group || !works(b)) continue;
    const o = Colony.mineOutput(b.hex, b.kind, 1); setMix(b, o);
    const away = b.hex._body !== C.planetIdx;   // шахта на другом теле: добыча лежит там, пока не увезёт свой корабль
    for (const k in o) { const v = o[k] * kB(b) * (away ? 1 : eco.bio); bot.ownQ = bot.ownQ || {}; bot.ownQ[k] = (bot.ownQ[k] || 0) + v; bookOut(bot, k, v); if (away) bot.remote[k] = (bot.remote[k] || 0) + v; else put(bot, k, v); bot.mined += v; }
  }
  // ферма: FARM_OPS сборок за такт; рецепт выбирает по выгоде (пища 2 ур. — выход 2 за сборку)
  for (const b of L) {
    if (b.kind !== 'farm' || !works(b)) continue;
    let ops = COL.FARM_OPS * kB(b); const made = {};
    const plan = bot.farmPlan || [1, 2];
    for (const tier of plan) {
      const r = recipe('food', tier), y = COL.FARM_FOOD_YIELD[tier][0];
      let n = Math.floor(ops); for (const k in r) n = Math.min(n, Math.floor(has(bot, k) / r[k]));
      if (n <= 0) continue;
      bookCost(bot, 'food' + tier, 'сырьё', Object.keys(r).reduce((a, k) => a + r[k] * n * costIn(C, bot, k, t), 0)); bookOut(bot, 'food' + tier, n * y); made['food' + tier] = (made['food' + tier] || 0) + n * y;
      for (const k in r) take(bot, k, r[k] * n);
      put(bot, 'food' + tier, n * y); ownMade(C, bot, 'food' + tier, n * y, t); ops -= n; bot.made = (bot.made || 0) + n * y; C.foodMade[t % HOUR] = (C.foodMade[t % HOUR] || 0) + n * y * COL.DOME_MEAL[1].food / COL.DOME_MEAL[tier].food;
    }
    if (Object.keys(made).length) setMix(b, made);
  }
  // производство: сначала заказы со своим сырьём заказчика (C.jobs), потом свой план (bot.prodPlan = [{m, t}])
  for (const b of L) {
    if (b.kind !== 'prod' || !works(b)) continue;
    let cap = (COL.PROD_RATE[b.lvl] || COL.PROD_RATE[1]) * kB(b); const cap0 = cap; const made = {};
    // ЗАКАЗ С ПРЕДОПЛАТОЙ (§8.41, слово пользователя «да» на предложение): сырьё Промышленника, оплачен вперёд PREPAY, остаток —
    // при выдаче; затем своё — компоненты для своего корабля (bot.selfNeed)
    const runOwn = (key, want, give) => { const m = key.slice(0, -1), tier = +key.slice(-1) || 1; if (tier > (b.lvl || 1)) return 0;   // производство делает компоненты не выше своего уровня
      const r = recipe(m, tier), out = G.compOut(m, tier) || 1;
      let n = Math.min(Math.ceil(want / out), Math.floor(cap / out));   // остаток заказа — целой сборкой (выход сборки 2 ур. — 2 штуки)
      for (const k in r) n = Math.min(n, Math.floor(has(bot, k) / r[k]));
      if (n <= 0) return 0; bookCost(bot, key, 'сырьё', Object.keys(r).reduce((a, k) => a + r[k] * n * costIn(C, bot, k, t), 0));
      for (const k in r) take(bot, k, r[k] * n); const q = n * out; bookOut(bot, key, q); made[key] = (made[key] || 0) + q; cap -= q; bot.made = (bot.made || 0) + q; give(q); return q; };
    // ОЧЕРЕДЬ ПО ЦЕНЕ (П6): заказы — по убыванию платы за единицу, при равной — кто раньше; работа по сырью заказчика — после них
    // сравнивается НАДБАВКА к рынку (плата ÷ справочная цена), а не плата: компоненты разного вида и уровня стоят по-разному
    const prem = o => o.price / Math.max(1e-9, refPrice(C.ex, o.key, t));
    for (const o of C.orders.slice().sort((x, y) => prem(y) - prem(x))) { if (cap <= 0 || o.left <= 0 || o.seller !== bot) continue;
      runOwn(o.key, o.left, q => { put(o.buyer, o.key, q); o.left -= q; const rest = Math.min(q * o.price * (1 - A.PREPAY), Math.max(0, o.buyer.crypto));
        o.buyer.crypto -= rest; o.buyer.spent += rest; bot.crypto += rest; bot.sales += rest; bot.orderIncome = (bot.orderIncome || 0) + rest; bookInc(bot, o.key, 'заказы', rest); ctr(o.buyer, bot, rest); C.ordersDone = (C.ordersDone || 0) + q; }); }
    C.orders = C.orders.filter(o => o.left > 0);
    for (const j of C.jobs) { if (cap <= 0 || j.left <= 0 || j.seller !== bot) continue;
      const r = recipe(j.m, 1), out = G.compOut(j.m, 1) || 1;
      const unitFee = compBase(j.m + 1) * A.JOB_FEE * loadK(bot);   // ПЛАТА ЗА УСЛУГУ ПРОИЗВОДСТВА — вперёд; нечем платить — заказ ждёт
      let n = Math.floor(Math.min(cap, j.left, Math.max(0, j.owner.crypto) / unitFee) / out); for (const k in r) n = Math.min(n, Math.floor(has(j.owner, k) / r[k]));
      if (n <= 0) continue;
      for (const k in r) take(j.owner, k, r[k] * n);
      const q = n * out, fee = q * unitFee;
      bookOut(bot, 'услуги', q); made['услуги'] = (made['услуги'] || 0) + q;
      put(j.owner, j.m + 1, q); j.left -= q; j.owner.jobLeft[j.m + 1] -= q; cap -= q; bot.made = (bot.made || 0) + q;
      const pay = Math.min(fee, Math.max(0, j.owner.crypto)); j.owner.crypto -= pay; j.owner.spent += pay; bot.crypto += pay; bot.sales += pay; bot.jobIncome = (bot.jobIncome || 0) + pay; bookInc(bot, 'услуги', 'заказы', pay); ctr(j.owner, bot, pay);
    }
    C.jobs = C.jobs.filter(j => j.left > 0);
    for (const k in bot.selfNeed || {}) { const left = bot.selfNeed[k] - has(bot, k); if (left > 0 && cap > 0) runOwn(k, left, q => put(bot, k, q)); }
    b.capTot = cap0;
    for (const p of bot.prodPlan || []) {
      const r = recipe(p.m, p.t), out = G.compOut(p.m, p.t) || 1;
      let n = Math.floor(Math.min(cap, p.left == null ? cap : p.left) / out); for (const k in r) n = Math.min(n, Math.floor(has(bot, k) / r[k]));
      if (n <= 0) continue;
      bookCost(bot, p.m + p.t, 'сырьё', Object.keys(r).reduce((a, k) => a + r[k] * n * costIn(C, bot, k, t), 0)); bookOut(bot, p.m + p.t, n * out); made[p.m + p.t] = (made[p.m + p.t] || 0) + n * out;
      for (const k in r) take(bot, k, r[k] * n);
      put(bot, p.m + p.t, n * out); ownMade(C, bot, p.m + p.t, n * out, t); cap -= n * out; if (p.left != null) p.left -= n * out; bot.made = (bot.made || 0) + n * out;
    }
    b.capUsed = b.capTot - cap; if (Object.keys(made).length) setMix(b, made);
  }
  if (bot.role === 'industry') { const P = L.filter(b => b.kind === 'prod'), tot = P.reduce((a, b) => a + (works(b) ? b.capTot || 0 : 0), 0), used = P.reduce((a, b) => a + (works(b) ? b.capUsed || 0 : 0), 0);
    (bot.loadHist = bot.loadHist || []).push(tot > 0 ? used / tot : 0); (bot.loadAll = bot.loadAll || []).push(tot > 0 ? used / tot : 0); if (bot.loadHist.length > A.GROW_WIN) bot.loadHist.shift(); }
  // майнинг-ферма: только батареи (§8.33); жжёт то, что Майнер не продал (§8.41.10)
  for (const b of L) {
    if (b.kind !== 'mfarm' || !works(b)) continue;
    const M = COL.MFARM[1], keep = bot.battKeep || 0;
    b.mix = { 'крипта': 1 };
    while ((b.mfE || 0) < M.en && has(bot, 'energy1') >= 1 + keep) { bookCost(bot, 'крипта', 'энергия', costIn(C, bot, 'energy1', t)); take(bot, 'energy1', 1); b.mfE = (b.mfE || 0) + COL.ENERGY_PER_COMP[1]; }
    if ((b.mfE || 0) >= M.en) { b.mfE -= M.en; const c = M.crypto * kB(b); bot.crypto += c; bot.minted += c; bookOut(bot, 'крипта', c); bookInc(bot, 'крипта', 'майнинг', c); }
  }
  // ДОБЫЧА КОРАБЛЁМ — С ПЕРВОГО ТАКТА (слово пользователя: «добывать корабли сразу должны, иначе экономика не реальна»).
  // Правила игры: шахтёр корабля берёт 100 % гекса (Colony.shipOutput, SHIP_MINER_SHARE), один гекс за такт на планете
  // (журнал корабля), снятый гекс закрыт для других до конца такта, гекс под зданием закрыт, съём стоит 1 бур (equip1).
  // Корабль в рейсе к станции не копает. Гекс бот выбирает по цене биржи (что дороже — то и нужнее рынку).
  // КОРАБЛЬ КОПАЕТ ДЛЯ СВОЕГО ДЕЛА: Шахтёр — самое дорогое на бирже; прочие — своё по нехватке (ownWants), нехватки нет —
  // входы своего рецепта впрок (излишек уйдёт на биржу); дела нет вовсе (Военный, Администратор) — корабль стоит, буры целы
  const upLack = bot.buildings.some(b => Object.keys(upkeepDay(b.kind)).some(k => isRaw(k) && has(bot, k) < upkeepDay(b.kind)[k]));
  const wants = ((bot.role === 'miner' || bot.role === 'admin') && !upLack) ? null : ownWants(C, bot);   // Шахтёр и Администратор — самое дорогое, но содержание своё — первым   // Шахтёр и Администратор — самое дорогое на бирже
  const lack = {}; if (wants) for (const k in wants) { const l = wants[k] - has(bot, k); if (l > 0) lack[k] = l; }
  const useKeys = wants ? (Object.keys(lack).length ? Object.keys(lack) : Object.keys(ownInputs(bot)).filter(k => isRaw(k))) : null;
  // корабли бота: основной (если не в рейсе к станции) и заказанные; у каждого — где он и до какого такта занят
  bot.fleet = bot.fleet || []; while (bot.fleet.length < 1 + bot.minerShips) bot.fleet.push({ at: C.planetIdx, busy: 0, capex: bot.fleet.length ? shipPrice(C, t) : 0 });   // основной корабль — стартовый, не покупался
  const remoteVol = volOf(bot.remote);
  let hauling = bot.fleet.some(f => f.haul && t < f.busy);
  for (let si = 0; si < bot.fleet.length; si++) {
    const f = bot.fleet[si]; if (f.moth || t < f.busy) continue; f.haul = false;
    if (si === 0 && bot.ship.cargo) continue;
    // рейс домой с добытым на других телах: накопилось на полтрюма — свободный корабль везёт (один рейс за раз)
    if (!hauling && remoteVol >= A.SHIP_CAP / 2) {
      let room = A.SHIP_CAP; for (const k of Object.keys(bot.remote)) { const q = Math.min(room, bot.remote[k]); if (q <= 0) continue; bot.remote[k] -= q; put(bot, k, q); room -= q; }
      f.busy = t + A.BODY_TRIP; f.haul = true; f.at = C.planetIdx; hauling = true; bot.hauls = (bot.hauls || 0) + 1; continue;
    }
    if ((useKeys && !useKeys.length) || has(bot, 'equip1') < 1) continue;
    let best = null, bv = 0;
    for (const h of C.allHexes) {
      const key = hexKey(h); if (C.used[key] || C.taken[key] === t) continue;
      const o = Colony.shipOutput(h, COL.SHIP_MINER_SHARE[0]);
      let v = useKeys ? useKeys.reduce((a, k) => a + Math.min(o[k] || 0, lack[k] || Infinity) * refPrice(C.ex, k, t) * (1 + A.FEE), 0)
                      : Object.keys(o).reduce((a, k) => a + o[k] * rawPrice(C.ex, k, t), 0);
      if (h._body !== f.at) v *= 0.5;   // перелёт — такт без съёма: другое тело должно быть заметно лучше (ДОПУЩЕНИЕ)
      if (v > bv) { bv = v; best = h; }
    }
    if (!best) continue;
    // КОРАБЛЬ — ТОЖЕ ЕДИНИЦА ПРИБЫЛИ (П4): КАЖДЫЙ съём — только если добытое дороже бура и пайка экипажа за такт; своё нужное —
    // по цене, которую бот иначе заплатил бы на бирже, остальное — по цене продажи (избыток не продастся — 0)
    { const o2 = Colony.shipOutput(best, COL.SHIP_MINER_SHARE[0]);
      const val = Object.keys(o2).reduce((a, k) => { const own = Math.min(o2[k], Math.max(0, lack[k] || 0)); return a + own * refPrice(C.ex, k, t) * (1 + A.FEE) + (o2[k] - own) * sellP(C, bot, k, t); }, 0);
      const cost = costIn(C, bot, 'equip1', t) + costIn(C, bot, 'food1', t);
      if (val <= cost) { C.shipIdle = (C.shipIdle || 0) + 1; continue; } }
    if (best._body !== f.at) { f.at = best._body; f.busy = t + 1; continue; }   // перелёт на другое тело — такт
    const o = Colony.shipOutput(best, COL.SHIP_MINER_SHARE[0]); C.taken[hexKey(best)] = t; setMix(f, o); bookB(bot, f, 'расходники', costIn(C, bot, 'equip1', t)); take(bot, 'equip1', 1);
    // выгода съёма для учёта корабля: своё нужное — по цене покупки на бирже, остальное — по цене продажи
    f.gainDay = (f.gainDay || 0) + Object.keys(o).reduce((a, k) => a + o[k] * (lack[k] > 0 ? refPrice(C.ex, k, t) * (1 + A.FEE) : sellP(C, bot, k, t)), 0); f.takesDay = (f.takesDay || 0) + 1;
    const away = best._body !== C.planetIdx;
    for (const k in o) { if (away) bot.remote[k] = (bot.remote[k] || 0) + o[k]; else put(bot, k, o[k]); if (lack[k]) lack[k] -= o[k];
      bot.ownQ = bot.ownQ || {}; bot.ownQ[k] = (bot.ownQ[k] || 0) + o[k]; bookOut(bot, k, o[k]);
      bot.shipVDay = (bot.shipVDay || 0) + o[k] * base(k); bot.shipMined = (bot.shipMined || 0) + o[k]; C.shipMined[k] = (C.shipMined[k] || 0) + o[k]; if (away) C.awayMined[k] = (C.awayMined[k] || 0) + o[k]; }
  }
  const crewOn = (bot.fleet || []).filter(f => !f.moth); for (let c = 0; c < shipsOn(bot); c++) { const l = [3, 2, 1].find(x => has(bot, 'food' + x) >= 1); if (l) { bookB(bot, crewOn[c], 'корабли', costIn(C, bot, 'food' + l, t)); take(bot, 'food' + l, 1); } else bot.crewHungry = (bot.crewHungry || 0) + 1; }
  // склад бота: не влезло — выброс (сначала самое дешёвое)
  const over = volOf(bot.stock) - capOf(bot);
  if (over > 0) {
    let left = over;
    for (const k of Object.keys(bot.stock).filter(isRaw).sort((a, b) => base(a) - base(b))) {
      const d = Math.min(left, Math.max(0, bot.stock[k] - (bot.reserve && bot.reserve[k] || 0))); if (d <= 0) continue; bot.stock[k] -= d; C.evt.waste = t; left -= d; bot.waste += d;
      C.waste[k] = (C.waste[k] || 0) + d; if (left <= 0) break;
    }
  }
}
// купола Колониста: набор за такт на заселённый купол, рост сытого купола 2Q − 1 (§5.6)
function stepDomes(C, bot, t) {
  const domes = bot.buildings.filter(b => b.kind === 'dome' && !b.unpaid);
  const cap = domes.length * COL.DOME_CAP;
  if (bot.pop > cap) bot.pop = cap;
  const lived = Math.min(domes.length, Math.ceil(bot.pop / COL.DOME_CAP));
  const env = C.envCol || envCol(C), Q = Colony.birthEnv(Object.assign(env, { race: undefined }), C.surf).all;
  const grow1 = Math.max(-1, Math.min(1, 2 * Q - 1));
  let fedAll = true;
  for (let i = 0; i < lived; i++) {
    const l = [3, 2, 1].find(x => has(bot, 'food' + x) >= COL.DOME_MEAL[x].food && has(bot, 'water') >= COL.DOME_MEAL[x].water);
    if (l) { bookCost(bot, 'рабочие', 'сырьё', COL.DOME_MEAL[l].food * costIn(C, bot, 'food' + l, t) + COL.DOME_MEAL[l].water * costIn(C, bot, 'water', t)); take(bot, 'food' + l, COL.DOME_MEAL[l].food); take(bot, 'water', COL.DOME_MEAL[l].water); C.grow += grow1; fedAll = fedAll && true; }
    else { fedAll = false; bot.pop = Math.max(0, bot.pop - 1); bot.hungry++; C.evt.food = t; if (t % HOUR === 0) note(bot, t, 'купол без пищи и воды: −1 житель, осталось ' + bot.pop); }
  }
  if (fedAll) bot.fedN = (bot.fedN || 0) + 1;
  bookOut(bot, 'рабочие', rentedFrom(C, bot));   // выпуск Колониста — сданные рабочие-такты
  while (C.grow >= 1 && bot.pop < cap) { bot.pop++; C.grow -= 1; }
  if (C.grow < -1) { bot.pop = Math.max(0, bot.pop - 1); C.grow += 1; }
  C.Q = Q;
}
// содержание — раз в сутки, из склада владельца; нечем — здание стоит сутки (§8.41.8: консервация, не снос)
function upkeep(C, bot, t) {
  for (const b of bot.buildings) { if (b.mothball) continue;   // законсервированное содержания не платит
    const u = upkeepDay(b.kind);
    // СЧЁТ ПРИШЁЛ — ДОКУПИТЬ: не хватает на содержание, а на бирже есть — бот покупает недостающее в момент оплаты
    for (const k in u) { const lack = u[k] - has(bot, k); if (lack > 1e-9) buy(C, bot, k, Math.ceil(lack), Infinity, C.now || t); }
    const ok = Object.keys(u).every(k => has(bot, k) >= u[k] - 1e-9);
    if (ok) { bookB(bot, b, 'содержание', Object.keys(u).reduce((a, k) => a + u[k] * costIn(C, bot, k, C.now || 0), 0)); for (const k in u) take(bot, k, u[k]); b.unpaid = false; }
    else { b.unpaid = true; C.evt.upkeep = t; bot.unpaidT = t; bot.upkeepLack = bot.upkeepLack || {}; for (const k in u) if (has(bot, k) < u[k]) { C.upkeepLack[k] = t; bot.upkeepLack[k] = t; } note(bot, t, 'нечем платить содержание: ' + COL_BUILDING[b.kind].name + ' стоит сутки ('
      + Object.keys(u).filter(k => has(bot, k) < u[k]).map(k => k + ' ' + Math.floor(has(bot, k)) + '/' + Math.ceil(u[k])).join(', ') + ')'); }
  }
}

// ДОПЛАТА СОДЕРЖАНИЯ В ЛЮБОЙ ТАКТ (слово пользователя: «разреши заплатить и вернуть к работе в любое время»): здание,
// не заплатившее суточное содержание, платит его, как только сырьё появилось (купил, привёз корабль или Администратор), и
// работает с этого такта; следующее списание — в обычный срок
function repay(C, bot, t) {
  for (const b of bot.buildings) { if (!b.unpaid) continue;
    const u = upkeepDay(b.kind); if (!Object.keys(u).every(k => has(bot, k) >= u[k] - 1e-9)) continue;
    for (const k in u) take(bot, k, u[k]); b.unpaid = false; C.repaid = (C.repaid || 0) + 1;
    note(bot, t, 'доплатил содержание, снова работает: ' + COL_BUILDING[b.kind].name); }
}

// ───────── решения бота (раз в час) ─────────
// Себестоимость единицы продукции: сырьё по рецептуре × рыночная цена на бирже выставления + энергия + труд
// + содержание здания на единицу выпуска (§8.41.5).
function dayCostOf(C, bot, kind, t) {
  const ex = C.ex, u = upkeepDay(kind);
  // СЕБЕСТОИМОСТЬ — ПО СВОЕЙ ЦЕНЕ ПОЛУЧЕНИЯ (costIn): своё — по базе, купленное — по уплаченной, а не по бирже этого часа
  let c = Object.keys(u).reduce((a, k) => a + u[k] * costIn(C, bot, k, t), 0);
  c += enTick(kind) * DAY / COL.ENERGY_PER_COMP[1] * costIn(C, bot, 'energy1', t);
  if (kind !== 'dome') c += DAY * costIn(C, bot, 'food1', t);   // рабочий вахты ест 1 пищу за такт
  return c;
}
function shipPrice(C, t) { return Object.keys(MINER_COST).reduce((a, k) => a + MINER_COST[k] * refPrice(C.ex, k, t), 0); }
// корабли бота в сутки: износ (цена ÷ срок) + экипаж (1 пища за такт) + буры (1 за такт)
// корабли в строю (законсервированные — без экипажа, не едят и не изнашиваются)
const shipsOn = bot => bot.fleet ? bot.fleet.filter(f => !f.moth).length + Math.max(0, 1 + bot.minerShips - bot.fleet.length) : 1 + bot.minerShips;
// паёк экипажа и буры — по цене получения бота (costIn), не по бирже
const shipDay = (C, bot, t) => shipsOn(bot) * (shipPrice(C, t) / A.SHIP_LIFE_DAYS + DAY * (costIn(C, bot, 'food1', t) + costIn(C, bot, 'equip1', t)));
// СЕБЕСТОИМОСТЬ ВХОДА (слово пользователя: «проблема в расчёте себестоимости: часть добыта самостоятельно, часть куплена;
// себестоимость добытых надо считать по базе, купленных — по рынку; это прекратит рост цен»): средняя по всему, что бот
// получил: добытое сам — по базовой цене, купленное — по цене, которую он заплатил. Ни того, ни другого ещё не было — по бирже.
function costIn(C, bot, k, t) {
  const own = (bot.ownQ || {})[k] || 0, bq = (bot.boughtQ || {})[k] || 0;
  if (own + bq <= 0) return refPrice(C.ex, k, t);
  const fc = isRaw(k) && own > 0 ? factCost(bot, k) : null;   // своё добытое — по фактической себестоимости добычи за сутки
  const ownV = (bot.ownPay || {})[k] != null ? bot.ownPay[k] : own * (fc && fc.full > 0 ? fc.full : base(k));
  return (ownV + ((bot.boughtPay || {})[k] || 0)) / (own + bq);
}
// СВОЯ ПРОДУКЦИЯ — ПО СВОЕЙ СЕБЕСТОИМОСТИ (слово пользователя «да, чинить» к разбору цены пищи): пища со своей фермы,
// батареи своего генератора, компоненты своего производства записываются своими по себестоимости выпуска (bot.cost прошлого
// расчёта, до него — по рецепту из своих входов), а не по бирже; иначе Фермер считал паёк своей вахты и экипажей по цене той
// самой пищи, которую продаёт, и цена разгоняла сама себя
function ownMade(C, bot, k, n, t) {
  if (n <= 0) return;
  const fc = factCost(bot, k); let c = fc && fc.full > 0 ? fc.full : (bot.cost && bot.cost[k]);
  if (!(c > 0)) { const m = k.replace(/\d$/, ''), tier = +k.slice(-1) || 1, r = recipe(m, tier), out = m === 'food' ? COL.FARM_FOOD_YIELD[tier][0] : (G.compOut(m, tier) || 1);
    c = Object.keys(r).reduce((a, x) => a + r[x] * costIn(C, bot, x, t), 0) / out; }
  bot.ownQ = bot.ownQ || {}; bot.ownPay = bot.ownPay || {};
  if (bot.ownPay[k] == null) bot.ownPay[k] = (bot.ownQ[k] || 0) * base(k);
  bot.ownQ[k] = (bot.ownQ[k] || 0) + n; bot.ownPay[k] += n * c;
}
// СЕБЕСТОИМОСТЬ СЫРЬЯ С ОБЕСПЕЧЕНИЕМ КОРАБЛЕЙ (слово пользователя: «Шахтёр в цену ресурсов должен закладывать цену
// обеспечения кораблей питанием»): затраты добычи за сутки — шахты (содержание, энергия, рабочий) и корабли (паёк экипажа,
// буры, износ) по своей цене получения — делятся на добытое за сутки в базовых ценах; доля r × база сырья — себестоимость
// единицы. Добыча кораблей — фактическая за прошлые сутки (корабль, простоявший без выгодного съёма, всё равно ест).
// Сырьё бот выставляет не дешевле себестоимости × (1 + MARKUP_MIN) — как продукцию; выше — по цене биржи.
function rawCostK(C, bot, t) {
  let cost = 0, out = 0;
  const worker = rentP(C) || DAY * costIn(C, bot, 'food1', t);
  for (const b of bot.buildings) { const B = COL_BUILDING[b.kind]; if (!B || !B.group || b.mothball || !b.hex) continue;
    if (bot.active && !bot.active.has(b)) continue;
    const o = Colony.mineOutput(b.hex, b.kind, 1); out += Object.keys(o).reduce((a, k) => a + o[k] * base(k), 0) * kOf(bot) * DAY;
    cost += fixedDay(C, b.kind, t, bot) + worker; }
  if (bot.shipVLast != null) { out += bot.shipVLast;
    cost += shipsOn(bot) * (DAY * (costIn(C, bot, 'food1', t) + costIn(C, bot, 'equip1', t)) + shipPrice(C, t) / A.SHIP_LIFE_DAYS); }
  return out > 0 ? cost / out : 0;
}
function unitCost(C, bot, m, tier, kind, outDay, t) {
  const r = recipe(m, tier), out = G.compOut(m, tier) || 1;
  const mat = Object.keys(r).reduce((a, k) => a + r[k] * costIn(C, bot, k, t), 0) / out;
  return mat + (outDay > 0 ? (dayCostOf(C, bot, kind, t) * bot.buildings.filter(b => b.kind === kind).length + shipDay(C, bot, t)) / outDay : 0);
}
// продать продукцию: цена = себестоимость × (1 + наценка); наценка подстраивается раз в сутки по продажам
function sellProduct(C, bot, key, keep, cost, t) {
  const ex = C.ex, mk = bot.markup[key] = Math.max(A.MARKUP_MIN, bot.markup[key] == null ? A.MARKUP0 : bot.markup[key]);
  const have = has(bot, key) - keep;
  const fc = factCost(bot, key); if (fc && fc.full > 0) cost = fc.full;   // себестоимость по факту предприятия за сутки
  const floor = fc ? fc.vari : cost;   // своё — переменная себестоимость (П4: работа окупает переменные затраты); перепродажа — цена покупки
  if (have >= 1) { const q = Math.floor(have); take(bot, key, q); exSell(ex, bot, key, q, Math.max(cost, 1) * (1 + mk), floor); }
  for (const l of ex.lots) if (l.seller === bot && l.key === key) l.floor = floor;   // цену дальше ведёт стакан (askStep)
}
// ОТСТАЮЩИЙ СНИЖАЕТ СЕБЕСТОИМОСТЬ (слово пользователя: «побеждает один, потому что второй съедает его ценой; значит,
// проигрывающий должен делать упор на снижение себестоимости, чтоб догнать конкурента»): за сутки продал товара меньше
// конкурента своей отрасли, а цена выше — наценка сразу к минимуму; себестоимость снижает общее правило makeOrBuy (своё
// вместо покупного, без ожидания роста прибыли)
function behindCheck(C, bot, t) {
  bot.behind = null;
  for (const rv of botsOf(C, bot.role)) { if (rv === bot) continue;
    for (const key in bot.markup) { if (key === 'worker') continue;
      const mine = bot.sold[key] || 0, his = rv.sold[key] || 0, pm = (bot.cost && bot.cost[key] || 0) * (1 + bot.markup[key]), ph = (rv.cost && rv.cost[key] || 0) * (1 + (rv.markup[key] || 0));
      if (his > mine && pm > ph) { bot.markup[key] = A.MARKUP_MIN; bot.behind = t; C.behindN = (C.behindN || 0) + 1; note(bot, t, 'отстаю по ' + key + ' (' + Math.round(mine) + ' против ' + Math.round(his) + ', цена ' + Math.round(pm) + ' против ' + Math.round(ph) + ') — наценка к минимуму, снижаю себестоимость'); } } }
}
function tuneMarkup(C, bot) {
  for (const key in bot.markup) {
    const left = myLot(C.ex, bot, key), sold = bot.sold[key] || 0;
    if (sold > 0 && left < sold * 0.1) bot.markup[key] = Math.min(A.MARKUP_MAX, bot.markup[key] + A.MARKUP_STEP);
    else if (left > sold) bot.markup[key] = Math.max(key === 'worker' ? 0 : A.MARKUP_MIN, bot.markup[key] - A.MARKUP_STEP);
  }
}
// купить на бирже планеты (перенос бесплатный); нет — корабль бота летит на станцию (§8.41.4)
function buy(C, bot, key, qty, maxUnit, t) {
  if (qty <= 0) return 0;
  // СВОЁ — ПЕРВЫМ: свой лот снимается с биржи, а не покупается чужое, пока своё лежит
  const own = C.ex.lots.find(l => l.seller === bot && l.key === key && l.qty > 0);
  if (own) { const q = Math.min(own.qty, qty); own.qty -= q; put(bot, key, q); qty -= q; C.ex.lots = C.ex.lots.filter(l => l.qty > 1e-9); if (qty <= 1e-9) return q; }
  const got = exBuy(C.ex, bot, key, qty, maxUnit, bot.stock, t);
  if (got < qty - 1e-9 && maxUnit > 0) { const max = maxUnit / (1 + A.FEE), ex0 = C.ex.bids.find(x => x.buyer === bot && x.key === key);
    exBid(C.ex, bot, key, Math.ceil(qty - got), ex0 ? ex0.price : Math.min(max, refPrice(C.ex, key, t)), max, t); }
  if (got < qty - 1e-9 && isRaw(key)) want(bot, key, qty - got, maxUnit);
  if (got < qty - 1e-9 && (!isRaw(key) || myLot(C.station.ex, C.station.owner, key) < qty - got)) postTask(C, bot, key, qty - got, maxUnit, t);
  return got;
}
function want(bot, key, q, maxUnit) { bot.wants = bot.wants || {}; const w = bot.wants[key] || { q: 0, max: 0 }; w.q = Math.max(w.q, q); w.max = Math.max(w.max, maxUnit); bot.wants[key] = w; }
// ───────── ТОРГОВЕЦ И ЗАДАНИЯ ДОСТАВКИ (ТЗ §8.41.10 «Торговец»: связь колонии с миром; слово пользователя: «Торговец куда
// делся? его не удваиваем, но он же там за станцию отвечает… и задания») ─────────
// ЗАДАНИЕ: боту на бирже своей колонии не хватило того, чего нет на станции (продукция, пища, батареи, компоненты, сырьё,
// кончившееся на станции), — он выставляет задание: что, сколько, до какой цены. Одно открытое задание на бота и товар,
// живёт сутки. Торговец берёт его, если привезёт дешевле предела; покупатель при этом ЗАМОРАЖИВАЕТ полную цену (залог), при
// сдаче она уходит Торговцу; не довёз — возвращается.
function postTask(C, bot, key, q, maxUnit, t) {
  if (bot.role === 'trader' || q < 1) return;
  const lim = Math.min(maxUnit, Math.max(refPrice(C.ex, key, t), base(key)) * A.HI * (1 + A.FEE));
  C.tasks = C.tasks || [];
  let x = C.tasks.find(k => k.buyer === bot && k.key === key && !k.taker);
  if (!x) { C.tasks.push(x = { buyer: bot, key, q: 0, max: lim, t }); C.tasksPosted = (C.tasksPosted || 0) + 1; }
  x.q = Math.max(x.q, Math.ceil(q)); x.max = Math.max(x.max, lim); x.t = t;
}
// ТОРГОВЕЦ — предприниматель: раз в час, если корабль свободен, выбирает рейс с наибольшей прибылью в час пути. Откуда:
// своя станция (свой товар, себестоимость — по базе), биржа своей колонии, биржа соседней колонии (телепортом). Куда:
// задания колонии (по их пределу), биржа колонии (неудовлетворённый спрос за сутки по её цене), своя станция (дешёвое сырьё
// колоний — вывоз излишков и пополнение запаса станции по базовой цене). Берёт товар, только если продаёт с прибылью не меньше
// своей наценки (не ниже MARKUP_MIN); наценка растёт, когда он занят и задания ждут, падает, когда стоит без дела.
const tradeTrip = (a, b) => (a.kind === 'col' && b.kind === 'col') || a.far || b.far ? A.TRIP_FAR : A.TRIP_OWN;
function traderStep(S, t) {
  const tr = S.owner, sh = tr.ship; tr.inTo = tr.inTo || {}; tr.outFrom = tr.outFrom || {};
  if (sh.cargo && t >= sh.busyTill) traderArrive(S, t);
  if (t % HOUR !== 0) return;
  const mk = tr.markup.trade = Math.max(A.MARKUP_MIN, tr.markup.trade == null ? A.MARKUP0 : tr.markup.trade);
  if (t % DAY === 0 && t > 0) { tr.spentPrev = tr.spent - (tr.spentMark || 0); tr.spentMark = tr.spent; const waiting = cols.some(C => (C.tasks || []).some(x => !x.taker));
    tr.markup.trade = tr.busyDay > DAY / 2 && waiting ? Math.min(A.MARKUP_MAX, mk + A.MARKUP_STEP) : tr.busyDay < DAY / 4 ? Math.max(A.MARKUP_MIN, mk - A.MARKUP_STEP) : mk; tr.busyDay = 0; }
  for (const C of cols) if (C.tasks) C.tasks = C.tasks.filter(x => x.taker || t - x.t < DAY);
  if (sh.cargo) { tr.busyDay = (tr.busyDay || 0) + HOUR; return; }
  const own = S.owner.colony, dist = C => Math.hypot(C.star.x - own.star.x, C.star.y - own.star.y), other = cols.filter(C => C !== own).sort((a, b) => dist(a) - dist(b))[0];   // дальний рынок — ближайшая другая колония
  const places = [{ kind: 'st', S, name: S.name }, { kind: 'col', C: own, name: own.name }, { kind: 'col', C: other, name: other.name, far: true }];
  let best = null;
  for (const src of places) for (const dst of places) {
    if (src === dst || (src.kind === 'st' && dst.kind === 'st')) continue;
    const trip = tradeTrip(src, dst), plan = { src, dst, trip, items: [], profit: 0 };
    let room = sh.cap;
    // что продаётся в месте назначения и почём
    const wantAt = [];
    if (dst.kind === 'col') {
      for (const x of (dst.C.tasks || [])) if (!x.taker) wantAt.push({ key: x.key, q: x.q, p: null, task: x });
      for (const key of new Set(dst.C.ex.log.filter(e => t - e.t < DAY && e.unmet > 0).map(e => e.key))) {
        const st = exStats(dst.C.ex, key, t), q = Math.max(0, st.unmet - lotsOf(dst.C.ex, key)); if (q >= 1) wantAt.push({ key, q, p: refPrice(dst.C.ex, key, t) });
      }
    } else for (const key of RAW) {   // на станции сырьё стоит по базе
      // ИЗБЫТОК НА СТАНЦИИ (слово пользователя «логично»; то же правило glut, что у всех ботов): запас сырья на станции больше
      // её суточного выкупа — завезённое не продастся, такой рейс не планируется; везти можно только недостающее до выкупа
      const sold = Math.max(50, exStats(S.ex, key, t).bought), q = sold - myLot(S.ex, tr, key);
      if (q >= 1) wantAt.push({ key, q, p: base(key) }); }
    for (const w of wantAt) {
      if (room <= 0) break;
      // почём взять в месте отправления
      let cost, avail;
      if (src.kind === 'st') { avail = myLot(S.ex, tr, w.key); cost = base(w.key); }
      else { const ls = src.C.ex.lots.filter(l => l.key === w.key && l.seller !== tr && l.qty > 0); avail = ls.reduce((a, l) => a + l.qty, 0);
        cost = avail ? Math.min(...ls.map(l => lotPrice(src.C.ex, l, t))) * (1 + A.FEE) : Infinity; }
      if (dst.kind === 'st' && src.kind === 'col') { const st = exStats(src.C.ex, w.key, t); avail = Math.max(0, avail - st.bought); }   // вывозит только сверх суточного выкупа колонии
      const q = Math.floor(Math.min(room, avail, w.q)), p = w.task ? cost * (1 + mk) : w.p;   // заданию — своя цена: себестоимость × (1 + наценка), не выше предела
      if (q < 1 || (w.task ? p > w.task.max : p < cost * (1 + mk))) continue;
      plan.items.push({ key: w.key, q, cost, p, task: w.task }); plan.profit += q * (p - cost); room -= q;
    }
    const rate = plan.profit / trip;
    if (plan.items.length && (!best || rate > best.rate)) best = Object.assign(plan, { rate });
  }
  if (!best) return;
  // погрузка: со своей станции — свой товар, с биржи колонии — покупка (цена может уйти вверх — берёт, пока выгодно)
  const cargo = {}, basis = {};
  for (const it of best.items) {
    let got = 0;
    if (best.src.kind === 'st') { const l = S.ex.lots.find(x => x.seller === tr && x.key === it.key); got = Math.min(it.q, l ? l.qty : 0); if (l) l.qty -= got; S.ex.lots = S.ex.lots.filter(x => x.qty > 1e-9); cargo[it.key] = (cargo[it.key] || 0) + got; basis[it.key] = (basis[it.key] || 0) + got * it.cost; }
    else { const c0 = tr.crypto; got = exBuy(best.src.C.ex, tr, it.key, it.q, it.task ? it.cost * 1.0001 : it.p / (1 + mk), cargo, t); basis[it.key] = (basis[it.key] || 0) + (c0 - tr.crypto); }
    if (got >= 1 && it.task) { const x = it.task, q = Math.min(got, x.q), pay = q * it.p;   // залог покупателя — цена Торговца за груз задания
      if (x.buyer.crypto >= pay) { x.buyer.crypto -= pay; x.escrow = pay; x.taker = tr; x.qGo = q; } }
  }
  if (!Object.keys(cargo).length) return;
  if (best.src.kind === 'col' && best.dst.kind === 'st') { const n = best.src.C.name; tr.outFrom[n] = tr.outFrom[n] || {}; for (const k in cargo) tr.outFrom[n][k] = (tr.outFrom[n][k] || 0) + cargo[k]; }
  sh.cargo = cargo; sh.loaded = Object.assign({}, cargo); sh.basis = basis; sh.dst = best.dst; sh.busyTill = t + best.trip; tr.trips = (tr.trips || 0) + 1;
  (tr.tripLog = tr.tripLog || []).push('с' + (t / DAY).toFixed(1) + ' ' + best.src.name + ' → ' + best.dst.name + ': ' + fmtGoods(cargo));
}
function traderArrive(S, t) {
  const tr = S.owner, sh = tr.ship, dst = sh.dst, cargo = sh.cargo;
  if (dst.kind === 'col') {
    const C = dst.C;
    // задания — первыми: товар покупателю, залог Торговцу
    for (const x of (C.tasks || []).filter(x => x.taker === tr)) { const q = Math.min(x.qGo, cargo[x.key] || 0);
      if (q > 0) { put(x.buyer, x.key, q); cargo[x.key] -= q; tr.inTo[C.name] = tr.inTo[C.name] || {}; tr.inTo[C.name][x.key] = (tr.inTo[C.name][x.key] || 0) + q; const pay = x.escrow * q / x.qGo; tr.crypto += pay; tr.sales += pay; x.buyer.spent += pay; x.buyer.crypto += x.escrow - pay;
        C.tasksDone = (C.tasksDone || 0) + 1; C.tasksPaid = (C.tasksPaid || 0) + pay; note(x.buyer, t, 'Торговец привёз по заданию: ' + x.key + ' ' + Math.round(q)); }
      else x.buyer.crypto += x.escrow;
      x.done = true; }
    C.tasks = (C.tasks || []).filter(x => !x.done);
    // остальное — на биржу колонии: сырьё по цене биржи, продукция — себестоимость × (1 + наценка)
    for (const k in cargo) if (cargo[k] >= 1) { const unit = (sh.basis[k] || 0) / Math.max(1, sh.loaded[k] || cargo[k]);
      exSell(C.ex, tr, k, cargo[k], Math.max(unit, base(k) * A.LO) * (1 + tr.markup.trade), unit > 0 ? unit : base(k));   // перепродажа: пол — цена покупки
      tr.inTo[C.name] = tr.inTo[C.name] || {}; tr.inTo[C.name][k] = (tr.inTo[C.name][k] || 0) + cargo[k]; }
  } else {   // своя станция: на склад станции, по базе
    for (const k in cargo) if (cargo[k] >= 1) { exSell(S.ex, tr, k, cargo[k], base(k)); const l = S.ex.lots.find(x => x.seller === tr && x.key === k); if (l) { l.price = base(k); l.fixed = true; }
    }
  }
  sh.cargo = null; sh.basis = null; sh.dst = null;
}

// рейс на станцию: недостача входов по станционной цене (запас станции — по базовой), туда-обратно TRIP_OWN тактов
function shipStep(C, bot, t) {
  const sh = bot.ship;
  if (sh.cargo && t >= sh.busyTill) { for (const k in sh.cargo) put(bot, k, sh.cargo[k]); note(bot, t, 'корабль привёз со станции: ' + fmtGoods(sh.cargo)); sh.cargo = null; }
  if (sh.cargo || !bot.wants) return;
  const S = C.station, keys = Object.keys(bot.wants);
  if (!keys.length) return;
  const cargo = {};
  let room = sh.cap;
  for (const k of keys) {
    const w = bot.wants[k], p = refPrice(S.ex, k, t) * (1 + A.FEE);
    if (p > w.max || room <= 0) continue;
    const got = exBuy(S.ex, bot, k, Math.min(w.q, room), w.max, cargo, t); room -= got;
  }
  bot.wants = {};
  if (Object.keys(cargo).length) { sh.cargo = cargo; sh.busyTill = t + A.TRIP_OWN; }
}
const fmtGoods = g => Object.keys(g).map(k => k + ' ' + Math.round(g[k])).join(', ');

// сколько всего нужно на KEEP_DAYS входов и содержания своих зданий
function needsOf(C, bot) {
  const n = {}, addN = (k, q) => { n[k] = (n[k] || 0) + q; };
  const D = DAY * A.KEEP_DAYS;
  for (const b of bot.buildings) { if (b.mothball) continue; const u = upkeepDay(b.kind); for (const k in u) addN(k, u[k] * (isRaw(k) && !minableIn(C, k) ? A.OFF_KEEP_DAYS : 1)); addN('energy1', enTick(b.kind) * D / COL.ENERGY_PER_COMP[1]); }
  if (bot.role !== 'colonist') addN('food1', bot.pop * D);
  addN('food1', D * shipsOn(bot));   // экипажи кораблей
  addN('equip1', DAY * shipsOn(bot));   // буры на сутки съёмов кораблей
  // КОЛОНИСТ КОРМИТ КУПОЛ САМОЙ ДЕШЁВОЙ ПИЩЕЙ ЗА НАБОР: купол ест набор любого уровня (8 пищи 1 ур. + 3 воды / 3 + 2 / 1 + 1),
  // Колонист берёт уровень, где набор дешевле по бирже (из тех, что на ней есть); прежде брал только пищу 1 ур., и купола
  // вымирали при 12–18 тыс. непроданной пищи 2 ур. на бирже
  if (bot.role === 'colonist') { const lived = Math.ceil(bot.pop / COL.DOME_CAP), now = C.now || 0;
    const mealP = x => COL.DOME_MEAL[x].food * refPrice(C.ex, 'food' + x, now) + COL.DOME_MEAL[x].water * refPrice(C.ex, 'water', now);
    const tiers = [1, 2, 3].filter(x => x === 1 || lotsOf(C.ex, 'food' + x) >= COL.DOME_MEAL[x].food * HOUR);
    const l = tiers.reduce((a, x) => mealP(x) < mealP(a) ? x : a, tiers[0]); bot.mealTier = l;
    addN('food' + l, lived * COL.DOME_MEAL[l].food * D); addN('water', lived * COL.DOME_MEAL[l].water * D); }
  if (bot.role === 'energy') { const gens = bot.buildings.filter(b => b.kind === 'gen').length, r = recipe('energy', 1); for (const k in r) addN(k, r[k] * COL.GEN_MAKE * gens * DAY / 4); delete n.energy1; }
  if (bot.role === 'farmer') { const farms = bot.buildings.filter(b => b.kind === 'farm').length, r = recipe('food', bot.farmPlan ? bot.farmPlan[0] : 1); for (const k in r) addN(k, r[k] * COL.FARM_OPS * kOf(bot) * farms * DAY / 4); delete n.food1; n.food1 = bot.pop * D; }
  if (bot.role === 'industry') for (const p of bot.prodPlan || []) { const r = recipe(p.m, p.t), out = G.compOut(p.m, p.t) || 1; for (const k in r) addN(k, r[k] * Math.min(p.left || 0, COL.PROD_RATE[1] * kOf(bot) * DAY / 4) / out); }
  bot.rawWant = {}; for (const k in n) if (isRaw(k)) bot.rawWant[k] = true;
  return n;
}
// во сколько раз продукт дороже своего рецепта по ценам биржи (с комиссией); ≤ 1 — работа в убыток, сырьё не покупать
function inputMargin(C, bot, k, t) {
  const prods = bot.role === 'farmer' ? [['food', 1], ['food', 2]] : bot.role === 'energy' ? [['energy', 1]]
    : bot.role === 'industry' ? [['struct', 1], ['compute', 1], ['equip', 1]] : [];
  let best = 0;
  for (const [m, tier] of prods) { const r = recipe(m, tier); if (!r[k]) continue;
    const out = (m === 'food' ? COL.FARM_FOOD_YIELD[tier][0] : (G.compOut(m, tier) || 1));
    const cost = Object.keys(r).reduce((a, x) => a + r[x] * refPrice(C.ex, x, t) * (1 + A.FEE), 0);
    best = Math.max(best, out * refPrice(C.ex, m + tier, t) / Math.max(1, cost)); }
  return best;
}
function decide(C, bot, t) {
  const ex = C.ex;
  if (bot.role === 'trader') return;
  // 1–2. входы своих зданий: держим запас на KEEP_DAYS, покупаем недостающее; для выживания — до остатка кошелька
  const n = needsOf(C, bot);
  // ПИЩА И ВОДА КУПОЛА — ОДНИМ НАБОРОМ: Колонист сначала берёт воду (дешёвая, без неё купол вымирает так же, как без пищи),
  // потом пищу; прежде пища шла первой, и на воду денег не оставалось при 20 тыс. воды по 20 на бирже (проба 23)
  const keys = Object.keys(n); if (bot.role === 'colonist') keys.sort((a, b) => (b === 'water') - (a === 'water'));
  for (const k of keys) {
    const lack = n[k] - has(bot, k); if (lack <= 0.5) continue;
    // ЦЕНА ПОКУПКИ — ПО РЕНТАБЕЛЬНОСТИ (§8.41.5): выживание (пища вахты и купола, вода купола, батареи зданий, содержание) —
    // без предела; сырьё на продукцию — только пока рецепт по ценам биржи (с комиссией) дешевле цены продукта
    const upk = bot.buildings.some(b => upkeepDay(b.kind)[k]) && has(bot, k) < (useDay(C, bot)[k] || 0) * riskDays(bot, k);   // выживание — только до брони
    const vital = upk || (bot.role === 'colonist' && (/^food/.test(k) || k === 'water')) || (k === 'food1' && bot.role !== 'farmer') || (k === 'energy1' && bot.role !== 'energy') || k === 'equip1';
    let lim = vital ? Infinity : 0;
    if (!vital) { const m = inputMargin(C, bot, k, t); lim = m > 0 ? refPrice(ex, k, t) * (1 + A.FEE) * Math.min(A.HI, m) : 0; }
    if (lim <= 0) continue;
    // ТРАТА ПО ДОХОДУ, А НЕ ПО ОСТАТКУ (§13 п. 4–5): сырьё на продукцию — только на деньги сверх денежной брони
    let qty = Math.ceil(lack);
    if (upk && !(bot.role === 'colonist' && (/^food/.test(k) || k === 'water'))) qty = Math.min(qty, Math.ceil((useDay(C, bot)[k] || 0) * riskDays(bot, k) - has(bot, k)));   // выживание — ровно до брони
    // и не больше ДОХОДА последних 6 тактов (продажи + майнинг), за вычетом уже потраченного на сырьё в этом окне: работа
    // окупает сама себя, свои деньги на старте — только на выживание и стройку; сырьё — свой корабль
    if (!vital) { const inc = (bot.incHist || []).reduce((a, x) => a + x, 0), room = Math.max(0, Math.min(bot.crypto - moneyKeep(C, bot, t), inc - (bot.inSpent || 0)));
      qty = Math.min(qty, Math.floor(room / (refPrice(ex, k, t) * (1 + A.FEE)))); }
    const s0 = bot.crypto;
    if (qty > 0) buy(C, bot, k, qty, lim, t);
    if (!vital) bot.inSpent = (bot.inSpent || 0) + (s0 - bot.crypto);
  }
  // 3. продать выпуск
  // ПИЩА НЕНУЖНОГО УРОВНЯ — НА БИРЖУ: Колонист кормит купол дешёвым набором (bot.mealTier); пища других уровней сверх суток
  // набора — мёртвый груз (проба 19: по 1,6–1,9 тыс. пищи 1 ур. у разорившихся Колонистов), он продаёт её не дешевле своей
  // цены получения
  if (bot.role === 'colonist' && bot.mealTier) { const lived = Math.max(1, Math.ceil(bot.pop / COL.DOME_CAP));
    for (const x of [1, 2, 3]) { if (x === bot.mealTier) continue; const key = 'food' + x, keep = lived * COL.DOME_MEAL[x].food * DAY;
      if (has(bot, key) - keep >= 1) sellProduct(C, bot, key, keep, costIn(C, bot, key, t), t); } }
  {   // добытое (шахтами и кораблём) — на биржу, кроме своих нужд: у Шахтёра — содержание, у прочих — входы на 2 запаса
    const ow = bot.role === 'miner' ? {} : ownWants(C, bot);
    for (const k of RAW) { const keep = Math.max((n[k] || 0) * (bot.role === 'miner' ? 1 : 2), ow[k] || 0) + 1; const q = Math.floor(has(bot, k) - keep); if (q > 0) { take(bot, k, q); exSell(ex, bot, k, q); } }
    const r = rawCostK(C, bot, t); bot.rawK = r;
    for (const l of ex.lots) if (l.seller === bot && isRaw(l.key)) { const fc = factCost(bot, l.key); l.floor = fc ? fc.vari : 0; }
  }
  if (bot.role === 'farmer') {
    const farms = bot.buildings.filter(b => b.kind === 'farm');
    const outDay = farms.length * COL.FARM_OPS * kOf(bot) * DAY;
    for (const tier of [1, 2]) { const c = unitCost(C, bot, 'food', tier, 'farm', outDay * COL.FARM_FOOD_YIELD[tier][0] / Math.max(1, farms.length) * Math.max(1, farms.length), t); bot.cost = bot.cost || {}; bot.cost['food' + tier] = c;
      sellProduct(C, bot, 'food' + tier, tier === 1 ? bot.pop * DAY * A.START_FOOD_DAYS : 0, c, t); }   // пища своей вахте на 5 суток не продаётся
    // что выгоднее делать: доход от сборки по цене продажи минус сырьё
    const gain = tier => COL.FARM_FOOD_YIELD[tier][0] * refPrice(ex, 'food' + tier, t) - Object.entries(recipe('food', tier)).reduce((a, [k, q]) => a + q * refPrice(ex, k, t), 0);
    bot.farmPlan = gain(2) > gain(1) ? [2, 1] : [1, 2];
  }
  if (bot.role === 'energy') {
    const gens = bot.buildings.filter(b => b.kind === 'gen').length, outDay = gens * COL.GEN_MAKE * DAY;
    const c = unitCost(C, bot, 'energy', 1, 'gen', outDay, t); bot.cost = { energy1: c };
    // дешевле, чем батарея даёт майнингом (1 крипта за единицу энергии), не продаёт (§8.41.10)
    const floor = COL.ENERGY_PER_COMP[1] * COL.MFARM[1].crypto / COL.MFARM[1].en;
    bot.battKeep = Math.ceil((n.energy1 || 0)) + 10;
    sellProduct(C, bot, 'energy1', Math.max(bot.battKeep, has(bot, 'energy1') * 0.5), Math.max(c, floor), t);
    // ДНО ЦЕНЫ БАТАРЕИ — МАЙНИНГ (ТЗ §8.4: батарея стоит столько, сколько из неё намайнит ферма): дешевле, чем батарея даёт
    // в своём майнинге (вахта — × SHIFT_K), Майнер не продаёт; есть майнинг-ферма — пол не снимается и при нехватке денег,
    // а непроданное (лот больше суточного выкупа) снимается с биржи в майнинг
    const mf = bot.buildings.some(b => b.kind === 'mfarm' && !b.mothball);
    for (const l of ex.lots) if (l.seller === bot && l.key === 'energy1') { l.floor = Math.max(l.floor || 0, mineVal(bot)); l.hard = mf; }
    if (mf && glut(C, bot, 'energy1', t)) { const q = exWithdraw(ex, bot, 'energy1'); if (q > 0) { put(bot, 'energy1', q); bot.toMine = (bot.toMine || 0) + q; } }
  }
  if (bot.role === 'industry') {
    // заказы: недостача компонентов на бирже за сутки + небольшой запас под лоты (ДОПУЩЕНИЕ: 50 шт.)
    const plan = [];
    for (const m of ['struct', 'compute', 'equip']) {
      const key = m + 1, dem = exDemand(ex, key, t), onLot = myLot(ex, bot, key) + has(bot, key);
      const left = Math.max(0, Math.max(50, dem) - onLot);
      if (left > 0) plan.push({ m, t: 1, left });
    }
    bot.prodPlan = plan;
    // сырьё под оплаченные заказы и под свой корабль: заказ — уже доход (предоплата), покупка — из фонда заказов, не из
    // дохода 6 тактов; свой корабль — из денег сверх брони (материал стройки)
    { const need = {}, addR = (key, q) => { const m = key.slice(0, -1), tier = +key.slice(-1) || 1, r = recipe(m, tier), out = G.compOut(m, tier) || 1; for (const k in r) need[k] = (need[k] || 0) + r[k] * q / out; };
      for (const o of C.orders) if (o.seller === bot) addR(o.key, o.left);
      for (const k in bot.selfNeed || {}) addR(k, Math.max(0, bot.selfNeed[k] - has(bot, k)));
      // компоненты 1 ур. в рецепте заказа 2 ур. — делает сам, а не покупает
      for (const k of SHIP_MADE) if (need[k] > has(bot, k)) { bot.selfNeed = bot.selfNeed || {}; bot.selfNeed[k] = Math.max(bot.selfNeed[k] || 0, Math.ceil(need[k])); delete need[k]; }
      industryUpgrade(C, bot, t);
      let fund = (bot.orderFund || 0) + (bot.selfNeed ? Math.max(0, bot.crypto - moneyKeep(C, bot, t)) : 0);
      for (const k in need) { const lack = Math.ceil(need[k] - has(bot, k)); if (lack <= 0 || fund <= 0) continue;
        const p = refPrice(ex, k, t) * (1 + A.FEE), q = Math.min(lack, Math.floor(fund / p)); if (q <= 0) continue;
        const b0 = bot.crypto; buy(C, bot, k, q, refPrice(ex, k, t) * A.HI * (1 + A.FEE), t); const sp = b0 - bot.crypto; fund -= sp;
        bot.orderFund = Math.max(0, (bot.orderFund || 0) - sp); } }
    const outDay = COL.PROD_RATE[1] * kOf(bot) * DAY;
    for (const m of ['struct', 'compute', 'equip']) { const c = unitCost(C, bot, m, 1, 'prod', outDay, t) * loadK(bot); sellProduct(C, bot, m + 1, (bot.selfNeed && bot.selfNeed[m + 1]) || 0, c, t); }
  }
  if (bot.role === 'colonist') rentWorkers(C, bot, t);
  if (bot.role === 'military') militaryStep(C, bot, t);
}
// не хватило компонентов на бирже — заказ у Промышленника с предоплатой (свои — Промышленник ставит себе в план)
// ЦЕНА ОТ ЗАГРУЗКИ (слово пользователя: «сделай повышение цены производства с его нагрузкой, чтоб быстрее открыть новое»):
// средняя загрузка за 6 тактов × LOAD_PRICE — к цене компонентов, заказов и платы за работу
const loadAvg = ind => { const h = ind.loadHist || []; return h.length ? h.reduce((a, x) => a + x, 0) / h.length : 0; };
const loadK = ind => 1 + A.LOAD_PRICE * loadAvg(ind);
// УЛУЧШЕНИЕ ПРОИЗВОДСТВА ПОД ЗАКАЗ (слово пользователя: «Администратор заранее даёт заказ на производство компонентов
// 2 уровня, и тогда производство должно улучшиться, чтоб исполнить заказ»): есть оплаченный заказ уровня выше, чем у всех
// своих производств, — одно производство улучшается (upgradeSpec игры: компоненты и сырьё). Свои компоненты 1 ур. делает сам,
// прочее покупает; платит из денег сверх брони. Пока не собрано — заказ ждёт.
function industryUpgrade(C, bot, t) {
  const P = bot.buildings.filter(b => b.kind === 'prod' && !b.mothball); if (!P.length) return;
  const want = Math.max(0, ...C.orders.filter(o => o.seller === bot && o.left > 0).map(o => +o.key.slice(-1) || 1));
  const top = Math.max(...P.map(b => b.lvl || 1)); if (want <= top) { bot.upWant = null; return; }
  const b = P.sort((x, y) => (y.lvl || 1) - (x.lvl || 1))[0], U = Colony.upgradeSpec(COL_BUILDING.prod, (b.lvl || 1) + 1); if (!U) return;
  const c = {}; for (const m in U.comp || {}) c[m + (U.tier || 1)] = U.comp[m]; for (const k in U.raw || {}) c[k] = U.raw[k];
  bot.upWant = c;
  for (const k in c) { const lack = Math.ceil(c[k] - has(bot, k)); if (lack <= 0) continue;
    if (SHIP_MADE.includes(k)) { bot.selfNeed = bot.selfNeed || {}; bot.selfNeed[k] = Math.max(bot.selfNeed[k] || 0, c[k]); continue; }
    const room = bot.crypto - moneyKeep(C, bot, t); if (room <= 0) continue;
    const q = Math.min(lack, Math.floor(room / (refPrice(C.ex, k, t) * (1 + A.FEE)))); if (q > 0) buy(C, bot, k, q, Infinity, t); }
  if (!Object.keys(c).every(k => has(bot, k) >= c[k] - 1e-9)) return;
  for (const k in c) take(bot, k, c[k]);
  if (bot.selfNeed) for (const k in c) if (bot.selfNeed[k]) bot.selfNeed[k] = Math.max(0, bot.selfNeed[k] - c[k]);
  b.lvl = (b.lvl || 1) + 1; bot.upWant = null; C.prodUp = (C.prodUp || 0) + 1; C.envCol = null;
  note(bot, t, 'улучшил производство до ' + b.lvl + ' ур. под заказ ' + want + ' ур.');
}
// ВЕХИ АДМИНИСТРАТОРА (слово пользователя: «Администратор должен идти по вехам развития, как в основной версии, только у него
// теперь большая часть функций — подряд и заказы из бюджета»; «об экологии должен заботиться администратор»). Лестница вех —
// как в основной версии (космодром, реактор, научный центр, очистные); веха берётся, когда её нужда наступила. Исполнение:
// компоненты — ЗАКАЗ Промышленнику с предоплатой из бюджета Администратора (своих производств у него нет), стройка — ПОДРЯД:
// плата за работу Промышленнику (JOB_FEE от цены компонентов), здание — Администратора. Содержание вехи — тоже заказом,
// запас на срок риска. В рыночной модели действие есть только у очистных (−10 токсичности дома); космодром, реактор и
// научный центр здесь пока ничего не дают — их нужда не наступает.
const MILESTONES = [
  // ОЧИСТНЫЕ — ПО НОРМЕ ТОКСИЧНОСТИ (слово пользователя: «Администратор должен строить очистные, только когда токсичность выше
  // некой нормы, а не просто от каждого здания; он оценивает картину в целом»): токсичность дома с учётом всех построек выше
  // TOX_NORM — веха; отказ одной постройке дома (homeOk) поводом больше не служит — её ставят на другой гекс или тело
  { kind: 'eco', why: 'токсичность дома выше нормы', need: (C, adm) => Colony.ecology(C.envCol || envCol(C), C.surf).tox > A.TOX_NORM },
];
function adminMilestones(C, t) {
  const adm = C.bots.admin;
  feedDefense(C, adm, t);
  // содержание построенных вех — заказом, на срок риска
  const keep = {}; for (const b of adm.buildings) if (MILESTONES.some(m => m.kind === b.kind)) { const u = upkeepDay(b.kind); for (const k in u) keep[k] = (keep[k] || 0) + u[k] * Math.max(1, riskDays(adm, k)) * 2; }
  if (Object.keys(keep).length) placeOrders(C, adm, keep, t);
  if (!adm.goal) { const m = MILESTONES.find(x => x.need(C, adm)); if (m) { adm.goal = { kind: m.kind, why: m.why, at: t }; note(adm, t, 'веха: ' + COL_BUILDING[m.kind].name + ' (' + m.why + ')'); } }
  if (!adm.goal) return;
  // СРОЧНОСТЬ — ЦЕНОЙ (П6): веха ждёт дольше суток — плата за её открытые заказы +RUSH в сутки; доплата — из казны при выдаче
  if (t - (adm.goal.bumpAt || adm.goal.at) >= DAY) { adm.goal.bumpAt = t; let n = 0; for (const o of C.orders) if (o.buyer === adm && o.left > 0) { o.price *= 1 + A.RUSH; n++; }
    if (n) { adm.rushN = (adm.rushN || 0) + 1; note(adm, t, 'веха ' + COL_BUILDING[adm.goal.kind].name + ' ждёт больше суток: плата за её заказы +' + Math.round(A.RUSH * 100) + ' %'); } }
  const kind = adm.goal.kind, c = costOf(kind), all = {}; for (const k in c) all[k] = c[k] + (keep[k] || 0);
  placeOrders(C, adm, all, t);
  if (!Object.keys(c).every(k => has(adm, k) >= c[k] - 1e-9)) return;
  const b = contractBuild(C, adm, kind, c, t); if (!b) return;
  C.milestones = C.milestones || {}; C.milestones[kind] = (C.milestones[kind] || 0) + 1;
  adm.goal = null; C.envCol = null;
}
// ПОДРЯД: компоненты у заказчика собраны — Промышленник (самый свободный) строит за плату JOB_FEE от цены компонентов;
// здание — заказчика. Одна реализация для Администратора и Военного
function contractBuild(C, owner, kind, c, t) {
  const ind = botsOf(C, 'industry').filter(x => x.buildings.some(b => b.kind === 'prod')).sort((x, y) => loadK(x) - loadK(y))[0];
  const fee = Object.keys(c).reduce((a, k) => a + c[k] * compBase(k), 0) * A.JOB_FEE;
  if (!ind || owner.crypto < fee) return null;
  const hex = freeHex(C, kind); if (!hex || !homeOk(C, kind, hex)) return null;
  const capex = valueOf(C, c, t) + fee;
  for (const k in c) take(owner, k, c[k]);
  owner.crypto -= fee; owner.spent += fee; ind.crypto += fee; ind.sales += fee; bookInc(ind, 'услуги', 'подряд', fee); ctr(owner, ind, fee);
  const b = place(C, owner, kind, hex, t);
  if (b) { b.capex = capex; note(owner, t, 'построил подрядом ' + COL_BUILDING[kind].name + ', подряд ' + Math.round(fee)); }
  return b;
}
function placeOrders(C, bot, need, t) {
  if (bot.role === 'industry') { bot.selfNeed = {}; for (const k in need) if (SHIP_MADE.includes(k) && has(bot, k) < need[k]) bot.selfNeed[k] = need[k]; return; }
  for (const k in need) { if (!isComp(k)) continue;
    const open = C.orders.filter(o => o.buyer === bot && o.key === k).reduce((a, o) => a + o.left, 0), lack = Math.ceil(need[k] - has(bot, k) - open);
    if (lack <= 0) continue;
    // ЗАКАЗ — ТОМУ ПРОМЫШЛЕННИКУ, ЧЬЯ ЦЕНА НИЖЕ (наценка × загрузка)
    // ЦЕНА ЗАКАЗА — РЫНОЧНАЯ (дыра: заказ шёл по базовой цене, а рынок ушёл в 2–4 раза ниже или выше): справочная цена биржи
    // (нет торгов — база) × (1 + наценка) × загрузку Промышленника
    const priceOf = ind => refPrice(C.ex, k, t) * (1 + (ind.markup[k] == null ? A.MARKUP0 : ind.markup[k])) * loadK(ind);
    const ind = botsOf(C, 'industry').filter(x => x.buildings.some(b => b.kind === 'prod')).sort((x, y) => priceOf(x) - priceOf(y))[0];
    if (!ind) continue;
    const price = priceOf(ind), pre = lack * price * A.PREPAY;
    if (bot.crypto - pre < moneyKeep(C, bot, t)) continue;
    bot.crypto -= pre; bot.spent += pre; bot.capexTick = (bot.capexTick || 0) + pre; bot.capexDay = (bot.capexDay || 0) + pre;
    ctr(bot, ind, pre); ind.crypto += pre; ind.sales += pre; ind.orderFund = (ind.orderFund || 0) + pre; ind.orderIncome = (ind.orderIncome || 0) + pre;
    C.orders.push({ buyer: bot, seller: ind, key: k, left: lack, price }); C.ordersPlaced = (C.ordersPlaced || 0) + lack;
    note(bot, t, 'заказал у Промышленника ' + k + ' ' + lack + ', предоплата ' + Math.round(pre));
  }
}
// ОБОРОНА — ЗАКАЗ ИЗ БЮДЖЕТА (П5 черновика «шесть правил», §8.41.6 «Расходы казны», п. 4): Военный — подрядчик, своих денег
// на оборону не тратит. Администратор раз в сутки, после выживания, содержания и экологии (вехи очистных нет), заказывает
// один объект: корабль охраны или обороны, потом планетарную батарею (одна на колонию — ДОПУЩЕНИЕ). Норма ТЗ «Флот» — цель,
// а не обязанность: охрана 1 на 3 добывающих корабля колонии (основной корабль бота не считается), оборона 1 на колонию
// (космодрома в модели нет — ДОПУЩЕНИЕ). Цена заказа — компоненты по цене биржи × (1 + наценка Военного); платит, только если
// казна сверх брони её покрывает. Военный собирает (компоненты — заказом Промышленнику, батареи и пища — с биржи) и сдаёт:
// корабль — Администратору (паёк экипажа и износ — его), батарею строит подрядом и передаёт. Остаток платы — доход Военного.
const MIL_SHIPS = ['guard', 'defense'].map(role => { const d = G.SHIP_LIBRARY.find(x => x.name === G.ROLE_DESIGN[role]); return { role, name: d.name, cost: G.__shipCost(G.__tbl, d) }; });
const defOf = adm => adm.def = adm.def || { guard: 0, defense: 0, battery: 0 };
const milShips = adm => { const d = defOf(adm); return d.guard + d.defense; };
function defenseOrder(C, adm, pot, t) {
  const mil = C.bots.military, d = defOf(adm);
  if (mil.defOrder || adm.goal) return pot;   // один заказ за раз; веха экологии — раньше обороны
  let civil = 0; for (const r in C.bots) { const b = C.bots[r]; if (b.role !== 'military' && r !== 'trader') civil += Math.max(0, shipsOn(b) - 1); }
  const want = { guard: Math.ceil(civil / 3), defense: 1 };
  const ship = MIL_SHIPS.find(m => d[m.role] < want[m.role]);
  const goal = ship ? { role: ship.role, name: ship.name, c: ship.cost } : d.battery < 1 ? { role: 'battery', name: COL_BUILDING.battery.name, c: costOf('battery') } : null;
  if (!goal) return pot;
  const mk = mil.markup.defense == null ? A.MARKUP0 : mil.markup.defense;
  const price = valueOf(C, goal.c, t) * (1 + mk) + (goal.role === 'battery' ? Object.keys(goal.c).reduce((a, k) => a + goal.c[k] * compBase(k), 0) * A.JOB_FEE : 0);
  if (adm.crypto - price < moneyKeep(C, adm, t)) return pot;
  adm.crypto -= price; adm.spent += price; mil.crypto += price; mil.sales += price; bookInc(mil, 'оборона', 'заказы', price); ctr(adm, mil, price);
  mil.defOrder = { role: goal.role, name: goal.name, c: goal.c, paid: price, at: t };
  note(adm, t, 'бюджет: оборона — заказал Военному ' + goal.name + ' за ' + Math.round(price) + ' (норма: охрана ' + want.guard + ', оборона ' + want.defense + ')');
  return Math.max(0, pot - price);
}
function militaryDefense(C, bot, t) {
  const o = bot.defOrder; if (!o) return;
  const adm = C.bots.admin, c = o.c;
  placeOrders(C, bot, c, t);
  for (const k in c) if (!isComp(k)) { const l = c[k] - has(bot, k); if (l > 0) buy(C, bot, k, Math.ceil(l), Infinity, t); }
  if (!Object.keys(c).every(k => has(bot, k) >= c[k] - 1e-9)) return;
  if (o.role === 'battery') { const b = contractBuild(C, bot, 'battery', c, t); if (!b) return;
    bot.buildings = bot.buildings.filter(x => x !== b); b.owner = 'admin'; adm.buildings.push(b); defOf(adm).battery++; }
  else { for (const k in c) take(bot, k, c[k]); defOf(adm)[o.role]++; (adm.fleetMil = adm.fleetMil || []).push({ role: o.role, capex: o.paid }); }
  C.milShips = (C.milShips || 0) + (o.role === 'battery' ? 0 : 1); bot.defOrder = null;
  note(bot, t, 'оборона: сдал Администратору ' + o.name);
}
// паёк экипажей кораблей охраны и обороны — у Администратора (выживание людей: без предела цены)
function feedDefense(C, adm, t) {
  const n = milShips(adm); if (!n) return; const need = n * HOUR;
  if (has(adm, 'food1') < need) buy(C, adm, 'food1', Math.ceil(need - has(adm, 'food1')), Infinity, t);
  const eat = Math.min(need, has(adm, 'food1')); if (eat > 0) { bookCost(adm, 'общие', 'корабли', eat * costIn(C, adm, 'food1', t)); take(adm, 'food1', eat); }
  if (eat < need && t - (adm.defHungry || -1e9) >= DAY) { adm.defHungry = t; note(adm, t, 'экипажам охраны не хватило пищи'); }
}
function militaryStep(C, bot, t) {
  militaryDefense(C, bot, t);
  bot.jobLeft = bot.jobLeft || {};
  // заказ Промышленнику: компоненты корабля, на которые уже есть своё сырьё
  for (const k of SHIP_MADE) { if (!MINER_COST[k]) continue; const m = k.slice(0, -1), left = MINER_COST[k] - has(bot, k) - (bot.jobLeft[k] || 0);
    if (left <= 0) continue; const r = recipe(m, 1), out = G.compOut(m, 1) || 1;
    let n = Math.floor(left / out); for (const x in r) n = Math.min(n, Math.floor(has(bot, x) / r[x]));
    const seller = botsOf(C, 'industry').filter(x => x.buildings.some(b => b.kind === 'prod')).sort((x, y) => loadK(x) - loadK(y))[0];   // работа — тому, кто свободнее (плата × загрузку)
    if (n > 0 && seller) { C.jobs.push({ owner: bot, seller, m, left: n * out }); bot.jobLeft[k] = (bot.jobLeft[k] || 0) + n * out; } }
  // сырьё, которого нет на свободных гексах планеты, — покупка (материал стройки: деньги сверх брони, не по доходу)
  { const lack = shipRawLack(bot), free = Math.max(0, bot.crypto - moneyKeep(C, bot, t));
    let room = free;
    for (const k in lack) { const minable = C.allHexes.some(h => !C.used[hexKey(h)] && (Colony.shipOutput(h, 1)[k] || 0) > 0);
      // ВОЕННЫЙ ДОКУПАЕТ СЫРЬЁ ПОД СВОИ ЗАКАЗЫ: есть на телах — покупает то, что его корабли не накопают за сутки (лучший гекс
      // этого сырья × такты суток × корабли, делённые на число нехватающих видов); нет нигде — всё
      let got = lack[k];
      if (minable) { const best = C.allHexes.reduce((m, h) => Math.max(m, Colony.shipOutput(h, 1)[k] || 0), 0);
        got = Math.max(0, lack[k] - best * DAY * shipsOn(bot) / Object.keys(lack).length); }
      const p = refPrice(C.ex, k, t) * (1 + A.FEE), q = Math.min(Math.ceil(got), Math.floor(room / p));
      if (q > 0) { const b0 = bot.crypto; buy(C, bot, k, q, refPrice(C.ex, k, t) * A.HI * (1 + A.FEE), t); room -= b0 - bot.crypto; } } }
  // пища и батареи корабля — с биржи (выживание экипажа Военного сюда не входит)
  for (const k in MINER_COST) if (!SHIP_MADE.includes(k)) { const l = MINER_COST[k] - has(bot, k); if (l > 0) buy(C, bot, k, Math.ceil(l), Infinity, t); }
  // собрать и выставить: один корабль в лоте, пока его не купили
  if (myLot(C.ex, bot, 'ship') < 1 && Object.keys(MINER_COST).every(k => has(bot, k) >= MINER_COST[k])) {
    for (const k in MINER_COST) take(bot, k, MINER_COST[k]);
    const cost = Object.keys(MINER_COST).reduce((a, k) => a + MINER_COST[k] * base(k), 0);
    const mk = bot.markup.ship = bot.markup.ship == null ? A.MARKUP0 : bot.markup.ship;
    exSell(C.ex, bot, 'ship', 1, cost * (1 + mk)); bot.made = (bot.made || 0) + 1; C.shipsMade = (C.shipsMade || 0) + 1;
    note(bot, t, 'собрал и выставил корабль за ' + Math.round(cost * (1 + mk)));
  }
}
// аренда рабочих (§8.41.7): плата в сутки = набор купола на жителя × (1 + наценка); рабочий живёт и ест в куполе.
// КОЛОНИСТОВ ДВА — каждый ставит свою цену; бот нанимает у того, кто дешевле, пока у него есть свободные жители
const rentedFrom = (C, col) => Object.values(C.bots).reduce((a, b) => a + ((b.rentBy || {})[col.id] || 0), 0);
// аренда — за все такты: голод и так стоит Колонисту жителей; плата «за сытые такты» замыкала спираль «недоел — нет аренды —
// нечем платить — голод» (проба 19)
const freeOf = (C, col) => col.pop - rentedFrom(C, col);
function rentP(C) {   // цена рабочего на рынке: самый дешёвый Колонист со свободными жителями, иначе самый дешёвый вообще
  const cs = botsOf(C, 'colonist').filter(c => c.rentPrice), w = cs.filter(c => freeOf(C, c) >= 1), from = w.length ? w : cs;
  return from.length ? Math.min(...from.map(c => c.rentPrice)) : 0;
}
function rentWorkers(C, col, t) {
  const ex = C.ex, M = COL.DOME_MEAL[1];
  // АРЕНДА ПОКРЫВАЕТ ПИТАНИЕ КУПОЛОВ (слово пользователя «да, чинить» к гибели Колонистов в пробе 23): купол ест набор за такт
  // при любом числе жителей, поэтому сутки всех заселённых куполов делятся на сданных в аренду рабочих, а не на места купола;
  // прежде цена рабочего была ценой 1/10 набора, и при 3–6 сданных из 10 аренда не покрывала даже питание
  const L = COL.DOME_MEAL[col.mealTier || 1], lived = Math.ceil(col.pop / COL.DOME_CAP);
  const domeDay = lived * DAY * (L.food * costIn(C, col, 'food' + (col.mealTier || 1), t) + L.water * costIn(C, col, 'water', t));
  // ЦЕНА РАБОЧЕГО — ПИТАНИЕ ЖИТЕЛЯ, А НЕ ВСЕХ КУПОЛОВ НА СДАННЫХ (дыра в логике, найдена до прогона 28): делёж питания куполов на
  // число СДАННЫХ рабочих делал рабочего тем дороже, чем меньше их берут (в пробе 27 — до 264 тыс. в сутки), и спрос сам себя
  // душил. Теперь сутки питания куполов делятся на всех жителей; спрос двигает наценку (Колонист раз в такт: заняты все —
  // выше, заняты меньше половины — ниже). Незанятые жители — расход Колониста; купол он ставит, только когда рабочих не хватает
  const perHead = domeDay / Math.max(1, col.pop);
  const mk = col.markup.worker = col.markup.worker == null ? A.MARKUP0 : col.markup.worker;
  col.rentPrice = perHead * (1 + mk);
  const cs = botsOf(C, 'colonist'); if (col !== cs[cs.length - 1]) return;   // наём — один раз за такт, когда цены всех Колонистов известны
  // РАБОЧИЕ — ПО ЦЕПОЧКЕ НУЖД: сначала пища, энергия, сырьё содержания, потом прочие
  for (const role of ['farmer', 'energy', 'miner', 'industry', 'admin', 'military']) for (const b of botsOf(C, role)) {
    b.rentBy = b.rentBy || {};
    let needHands = b.buildings.filter(x => x.kind !== 'dome' && (!b.active || b.active.has(x))).length - b.pop - b.rentIn;   // рабочие — только на работающие единицы
    if (needHands > 0) {
      const sell = cs.filter(c => freeOf(C, c) >= 1).sort((x, y) => x.rentPrice - y.rentPrice);
      if (!sell.length) { C.rentUnmet = (C.rentUnmet || 0) + needHands; C.evt.people = t; continue; }
      let got = 0;
      for (const c of sell) { if (needHands <= 0) break;
        const can = Math.min(needHands, freeOf(C, c), Math.floor(b.crypto / c.rentPrice));
        if (can > 0) { b.rentBy[c.id] = (b.rentBy[c.id] || 0) + can; b.rentIn += can; needHands -= can; got += can; } }
      if (got > 0) note(b, t, 'арендовал рабочих: ' + got);
      else { C.rentUnmet = (C.rentUnmet || 0) + needHands; C.noMoneyRent = (C.noMoneyRent || 0) + 1; }   // люди есть, денег нет — это не нехватка рабочих
    } else if (needHands < 0 && b.rentIn > 0) {   // лишних — возвращает самому дорогому первыми
      let back = Math.min(b.rentIn, -needHands);
      for (const c of cs.slice().sort((x, y) => y.rentPrice - x.rentPrice)) { const n = Math.min(back, b.rentBy[c.id] || 0); if (n > 0) { b.rentBy[c.id] -= n; b.rentIn -= n; back -= n; } }
    }
  }
}
function payRent(C, t) {
  for (const r in C.bots) {
    const b = C.bots[r]; if (!b.rentIn) continue;
    const parts = Object.keys(b.rentBy || {}).filter(id => b.rentBy[id] > 0).map(id => [C.bots[id], b.rentBy[id]]);
    const fee = parts.reduce((a, [c, n]) => a + n * (c.rentPrice || 0), 0);
    if (b.crypto >= fee) { for (const [c, n] of parts) { const f = n * (c.rentPrice || 0); b.crypto -= f; c.crypto += f; c.sales += f; b.spent += f; bookInc(c, 'рабочие', 'аренда', f); ctr(b, c, f); }
      const W = b.buildings.filter(x => x.kind !== 'dome' && !x.mothball); if (W.length) for (const x of W) bookB(b, x, 'труд', fee / W.length); else bookCost(b, 'общие', 'труд', fee); }
    else { note(b, t, 'нечем платить аренду рабочих — вернул ' + b.rentIn); b.rentIn = 0; b.rentBy = {}; }
  }
  for (const col of botsOf(C, 'colonist')) { const used = rentedFrom(C, col); col.fedNDay = col.fedN || 0; col.fedN = 0;
    if (used >= col.pop) col.markup.worker = Math.min(A.MARKUP_MAX, col.markup.worker + A.MARKUP_STEP);
    else if (used < col.pop / 2) col.markup.worker = Math.max(0, col.markup.worker - A.MARKUP_STEP); }
}

// ───────── рост: новое здание по окупаемости (§8.41.8), раз в 6 часов ─────────
// ВСЕ СМОТРЯТ НА СПРОС И РЕНТАБЕЛЬНОСТЬ (слово пользователя: «все должны смотреть на спрос и оценивать, рентабельно ли
// расширяться»). Одно правило на всех: новое здание даёт продукты out[k] в сутки; продать можно только СВОБОДНЫЙ СПРОС —
// неудовлетворённое за сутки + выкупленное сверх того, что уже лежит в лотах (sellable). Выручка — свободный спрос × цена;
// затраты — входы по рецептуре по цене биржи, содержание, энергия и РАБОЧИЙ: свой свободный вахтовик (его пища) или аренда у
// Колониста, нет ни того, ни другого — строить некому. Строит, если прибыль > 0 и окупается быстрее PAYBACK.
function exStats(ex, key, now) { let b = 0, u = 0; for (const e of ex.log) if (e.key === key && now - e.t < DAY) { b += e.bought; u += e.unmet; } return { bought: b, unmet: u }; }
const lotsOf = (ex, key) => ex.lots.filter(l => l.key === key).reduce((a, l) => a + l.qty, 0);
// построенное за сутки уже закрывает часть спроса — вычитается (C.added), иначе один спрос засчитывался каждой новой шахте
function sellable(C, key, qtyDay, t) { const st = exStats(C.ex, key, t), added = (C.added || []).filter(a => a.key === key && t - a.t < DAY).reduce((x, a) => x + a.q, 0);
  return Math.max(0, Math.min(qtyDay, st.unmet + Math.max(0, st.bought - lotsOf(C.ex, key)) - added)); }
function laborDay(C, bot, t) {   // цена рабочего в сутки для нового здания; null — рабочего нет
  const own = bot.pop + bot.rentIn - bot.buildings.filter(x => x.kind !== 'dome' && x.kind !== 'store').length;
  if (own >= 1 && bot.role !== 'colonist') return DAY * costIn(C, bot, 'food1', t);
  if (botsOf(C, 'colonist').some(c => freeOf(C, c) >= 1)) return rentP(C) || DAY * refPrice(C.ex, 'food1', t);
  return null;
}
function fixedDay(C, kind, t, bot) {   // содержание + энергия здания в сутки по себестоимости бота (без бота — по бирже)
  const u = upkeepDay(kind), pr = k => bot ? costIn(C, bot, k, t) : refPrice(C.ex, k, t);
  return Object.keys(u).reduce((a, k) => a + u[k] * pr(k), 0) + enTick(kind) * DAY / COL.ENERGY_PER_COMP[1] * pr('energy1');
}
function evalBuild(C, bot, kind, out, inputs, t, needWorker = true) {
  let rev = 0, used = 0, tot = 0;
  for (const k in out) { const q = sellable(C, k, out[k], t); rev += q * refPrice(C.ex, k, t); used += q; tot += out[k]; }
  const share = tot > 0 ? used / tot : 0;   // доля выпуска, которую берёт рынок
  const inp = Object.keys(inputs).reduce((a, k) => a + inputs[k] * share * costIn(C, bot, k, t), 0);
  const lab = needWorker ? laborDay(C, bot, t) : 0;
  if (lab == null) return null;
  return rev - inp - fixedDay(C, kind, t, bot) - lab;
}
// РАСШИРЕНИЕ ПО РОСТУ ПРИБЫЛИ (слово пользователя: «нет, это слишком просто по окупаемости; сколько денег пришло, сколько
// ушло; рост прибыли есть — расширяется, нет — замирает, работает на обеспечение того, что есть»). Раз в сутки бот смотрит
// свой денежный поток: прибыль за сутки = пришло − ушло (вложения в стройку не в счёт — это не работа, а рост). Прибыль
// больше нуля и выше вчерашней — строит одно здание своей отрасли; иначе не строит ничего, только обеспечивает своё.
// ───────── СТАРЫЕ ПРАВИЛА КОЛОНИИ, ПЕРЕЛОЖЕННЫЕ НА РЫНОК (слово пользователя: «не надо строить в ущерб запаса содержания;
// старые правила нужно адаптировать под новый рынок, все, чтоб не было глупостей прошлых») ─────────
// входы своего производства в такт и чего из них на складе меньше, чем на 6 часов работы
function ownInputs(bot) {
  const n = {}, add = (r, x) => { for (const k in r) if (isRaw(k)) n[k] = (n[k] || 0) + r[k] * x; };
  const cnt = kind => bot.buildings.filter(b => b.kind === kind).length;
  if (bot.role === 'farmer') add(recipe('food', (bot.farmPlan || [1])[0]), COL.FARM_OPS * kOf(bot) * cnt('farm'));
  if (bot.role === 'energy') add(recipe('energy', 1), COL.GEN_MAKE * cnt('gen'));
  if (bot.role === 'industry') for (const p of bot.prodPlan || []) add(recipe(p.m, p.t), COL.PROD_RATE[1] * kOf(bot) * cnt('prod') / Math.max(1, (bot.prodPlan || []).length) / (G.compOut(p.m, p.t) || 1));
  if (bot.role === 'colonist') n.water = Math.ceil(bot.pop / COL.DOME_CAP) * COL.DOME_MEAL[1].water;
  return n;
}
// ЧТО КОПАЕТ КОРАБЛЬ БОТА (слово пользователя: «никто не копает самое дорогое по бирже, кроме Шахтёра; все копают то, что им
// нужно для расширения своего бизнеса, а излишки продают — а не на торговлю работают»): входы своего рецепта на 6 часов,
// сырьё своего содержания на сутки и сырьё следующей своей постройки. Шахтёр — по цене биржи (его дело — продавать сырьё).
const t0 = bot => bot.colony ? (bot.colony.now || 0) : 0;
const NEXT_BUILD = { farmer: 'farm', energy: 'gen', industry: 'prod', colonist: 'dome' };
function ownWants(C, bot) {
  const w = {}, add = (k, q) => { if (isRaw(k) && q > 0) w[k] = (w[k] || 0) + q; };
  const n = ownInputs(bot); for (const k in n) add(k, n[k] * HOUR * 6);
  const upd = bot.unpaidT != null && t0(bot) - bot.unpaidT < DAY ? 2 : 1;   // недавно стояли без содержания — запас на двое суток
  for (const b of bot.buildings) { if (b.mothball) continue; const u = upkeepDay(b.kind); for (const k in u) add(k, u[k] * upd); }
  const nb = NEXT_BUILD[bot.role]; if (nb) { const c = costOf(nb); for (const k in c) add(k, c[k]); }
  if (bot.role === 'military') { const r = shipRawLack(bot); for (const k in r) add(k, r[k] + has(bot, k)); }
  return w;
}
const ownShort = (C, bot) => { const n = ownInputs(bot); return Object.keys(n).filter(k => n[k] > 0 && has(bot, k) < n[k] * HOUR * 6); };
// РАСХОД ВЫЖИВАНИЯ БОТА В СУТКИ — ядро: содержание, энергия зданий, пища вахты и экипажа, буры корабля, набор куполов.
function useDay(C, bot) {
  const n = {}, add = (k, q) => { if (q > 0) n[k] = (n[k] || 0) + q; };
  for (const b of bot.buildings) { if (b.mothball) continue; const u = upkeepDay(b.kind); for (const k in u) add(k, u[k]); add('energy1', enTick(b.kind) * DAY / COL.ENERGY_PER_COMP[1]); }
  if (bot.role !== 'colonist') add('food1', bot.pop * DAY);
  add('food1', DAY * shipsOn(bot)); add('equip1', DAY * shipsOn(bot));
  if (bot.role === 'colonist') { const lived = Math.ceil(bot.pop / COL.DOME_CAP); add('food1', lived * COL.DOME_MEAL[1].food * DAY); add('water', lived * COL.DOME_MEAL[1].water * DAY); }
  return n;
}
// ЗАПАС ПО РИСКУ (Colony.riskDays): своя выработка покрывает — 6 ч, иначе сутки; вода, пища, энергия ×2; потолок
// UPKEEP_RESERVE_DAYS. Своё — то, что делает отрасль бота.
const OWN = { farmer: ['food1', 'food2'], energy: ['energy1'], industry: ['struct1', 'compute1', 'equip1'] };
// СЫРЬЁ, КОТОРОГО НЕТ НА ТЕЛАХ СИСТЕМЫ, — ДЕРЖАТЬ ЗАПАС ВПЕРЁД (его возит рейс со станции): иначе здание стоит сутки без
// содержания (так стояло производство Промышленника: криолёд и осмирид по 2–19 штук за рейс)
function minableIn(C, k) { C.minable = C.minable || {}; if (C.minable[k] == null) C.minable[k] = C.allHexes.some(h => (Colony.shipOutput(h, 1)[k] || 0) > 0); return C.minable[k]; }
function riskDays(bot, k) {
  if (isRaw(k) && bot.colony && !minableIn(bot.colony, k) && bot.buildings.some(b => upkeepDay(b.kind)[k])) return A.OFF_KEEP_DAYS;
  const own = (OWN[bot.role] || []).includes(k) || (bot.role === 'miner' && isRaw(k));
  const vital = k === 'water' || k === 'food1' || k === 'energy1';
  return Math.min(COL.UPKEEP_RESERVE_DAYS, (own ? 0.25 : 1) * (vital ? 2 : 1));
}
// ОДНА БРОНЬ БОТА: товар — reserve[k] (его не продаёт, не выбрасывает, не тратит на продукцию), деньги — moneyKeep: недостающее
// до брони по цене биржи + расход выживания на срок риска + аренда рабочих на сутки. Тратить на рост и на сырьё продукции —
// только сверх неё.
function moneyKeep(C, bot, t, extraKind) {
  const u = useDay(C, bot);
  if (extraKind) { const e = upkeepDay(extraKind); for (const k in e) u[k] = (u[k] || 0) + e[k];
    u.energy1 = (u.energy1 || 0) + enTick(extraKind) * DAY / COL.ENERGY_PER_COMP[1]; }
  bot.reserve = {};
  let m = 0;
  for (const k in u) { const q = u[k] * riskDays(bot, k); bot.reserve[k] = q; m += q * refPrice(C.ex, k, t); }   // запас по цене — один раз (нехватку не прибавлять вторично)
  return m + (bot.rentIn + (extraKind && extraKind !== 'dome' && extraKind !== 'store' ? 1 : 0)) * (rentP(C));
}
// ЦЕПОЧКА НУЖД КОЛОНИИ: энергия → вода и пища → содержание → люди → деньги и рост по прибыли. Пока есть нужда выше — растёт
// только то, что её закрывает (её лекарство); остальные не строят.
function colonyShort(C, t) {
  const recent = (k, w) => C.evt[k] != null && t - C.evt[k] < w;
  // НУЖДА — ФИЗИЧЕСКАЯ НЕХВАТКА (слово пользователя «по остальному с правками согласен»): здание встало без энергии, купол или
  // вахта без пищи, или товара на бирже нет вовсе; заявка ниже цены продавца — спор о цене, его решает стакан, а не нужда
  const unmet = key => C.ex.log.some(e => e.key === key && e.unmet > 0 && e.none && t - e.t < HOUR);
  if (recent('energy', HOUR) || unmet('energy1')) return 'energy';
  if (recent('food', HOUR) || unmet('food1') || unmet('food2') || unmet('water')) return 'food';
  if (recent('upkeep', DAY)) return 'upkeep';
  if (recent('people', HOUR)) return 'people';
  return null;
}
// пищи сделано за последний час на такт (в наборах 1 ур.) против того, что едят купола и вахты
// меньшее из часа и суток: часовой всплеск (ферма доела запас сырья) не повод ставить купол (старое правило 3в — «кормит устойчиво»)
const foodRate = C => Math.min(C.foodMade.reduce((a, x) => a + (x || 0), 0) / HOUR, C.foodDayArr.reduce((a, x) => a + (x || 0), 0) / DAY);   // сутки наблюдения целиком: в первые сутки новых куполов нет
function foodUse(C) { let n = 0; for (const r in C.bots) { const b = C.bots[r]; if (r === 'trader') continue;
  n += 1 + (b.role === 'colonist' ? Math.ceil(b.pop / COL.DOME_CAP) * COL.DOME_MEAL[1].food : b.pop); } return n; }
// КУПОЛ ПО РОСТУ (ступень 3в): новый купол — только если выработка пищи кормит ещё один полный купол
const domeFed = C => foodRate(C) >= foodUse(C) + COL.DOME_MEAL[1].food;
function mineFor(C, keys, t) {   // шахта, лучше всех дающая нужное сырьё (по цене биржи)
  let best = null;
  for (const k of ['mine_s', 'mine_e', 'mine_b', 'mine_c']) for (const h of C.allHexes) {
    if ((C.used[hexKey(h)] || 0) + cellsOf(k) > 6) continue;
    const o = Colony.mineOutput(h, k, 1), v = keys.reduce((a, x) => a + (o[x] || 0) * rawPrice(C.ex, x, t), 0);
    if (v > 0 && (!best || v > best.v) && homeOk(C, k, h)) best = { kind: k, hex: h, v };
  }
  return best;
}
// ФЕРМЕР СТАВИТ ВОДНЫЕ ШАХТЫ К ФЕРМЕ (слово пользователя: «разреши фермеру шахты водные ставить к ферме»): не хватает воды —
// шахта на лучший свободный гекс с водой (жидкостная или наземная, mineFor); гекса нет или не хватает другого входа — корабль
function farmerSource(C, bot, t) {
  const sh = ownShort(C, bot);
  if (sh.includes('water')) { const m = mineFor(C, ['water'], t); if (m) return { kind: m.kind, hex: m.hex }; }
  return { kind: 'ship' };
}
// АВТОНОМНОСТЬ СОДЕРЖАНИЯ (слово пользователя: «и кораблей больше брать и строить для обеспечения автономности своих
// производств (содержания)»): здание бота простояло без содержания за последние сутки, а сырьё содержания есть на телах
// системы — бот берёт ещё корабль (готовый у Военного или собирает сам); корабли копают это сырьё первым (ownWants)
function upkeepShip(C, bot, t) {
  if (bot.role === 'industry' && loadAvg(bot) >= 0.9) return false;   // загрузка ≥ 90 % — первым производство, содержание везёт Администратор
  if (bot.unpaidT == null || t - bot.unpaidT >= DAY) return false;
  const ks = Object.keys(bot.upkeepLack || {}).filter(k => isRaw(k) && t - bot.upkeepLack[k] < DAY);
  return ks.some(k => C.allHexes.some(h => !C.used[hexKey(h)] && (Colony.shipOutput(h, 1)[k] || 0) > 0));
}
function cureFor(C, bot, short, t) {   // лекарство нужды: какую постройку ставит этот бот
  const unmet = key => C.ex.log.some(e => e.key === key && e.unmet > 0 && e.none && t - e.t < HOUR);
  if (short === 'energy' && bot.role === 'energy') return { kind: ownShort(C, bot).length ? 'ship' : 'gen' };
  if (short === 'food') {
    if (bot.role === 'miner' && (unmet('water') || botsOf(C, 'farmer').some(f => has(f, 'water') < recipe('food', 1).water * COL.FARM_OPS))) { const m = mineFor(C, ['water'], t); if (m) return m; }
    if (bot.role === 'farmer' && ownShort(C, bot).length) return farmerSource(C, bot, t);   // входа нет — своя водная шахта или корабль, а не покупка
    if (bot.role === 'farmer' && foodRate(C) < foodUse(C)) return { kind: 'farm' };
  }
  if (short === 'upkeep' && upkeepShip(C, bot, t)) return { kind: 'ship' };
  if (short === 'upkeep' && bot.role === 'miner') { const ks = Object.keys(C.upkeepLack).filter(k => isRaw(k) && t - C.upkeepLack[k] < DAY); if (ks.length) { const m = mineFor(C, ks, t); if (m) return m; } }
  // КУПОЛ — КАК ТОЛЬКО НЕ ХВАТАЕТ РАБОЧИХ (слово пользователя: «купола надо строить, как только рабочих не хватает, их всё
  // равно разберут, а не ждать, когда там что накопится; это основной драйвер производства»)
  if (short === 'people' && bot.role === 'colonist' && bot.buildings.filter(b => b.kind === 'dome').length * COL.DOME_CAP - bot.pop < COL.DOME_CAP / 2) return { kind: 'dome' };
  return null;
}
// РАСШИРЕНИЕ ПО РОСТУ ПРИБЫЛИ (слова пользователя: «сколько денег пришло, сколько ушло; рост прибыли есть — расширяется, нет —
// замирает, работает на обеспечение того, что есть»; «один такт не показателен — среднее последних 6 тактов»). Проверка каждый
// такт; среднее 6 тактов против прежних 6. Поверх — старые правила: цепочка нужд, бронь, купол по пище, рабочий, одна стройка
// за раз и пока прошлое такое же здание не отработало окно (§13 п. 11).
// ЕДИНАЯ ЛОГИКА ВСЕХ БОТОВ (слово пользователя: «все должны работать в одной логике: не хватает — купи; много покупаешь —
// строй свои корабли и шахты, чтоб меньше платить на сторону; разреши всем строить шахты под нужды»). Раз в окно роста бот
// смотрит, какое сырьё он купил за сутки и почём, и сравнивает со своим источником: шахта (лучший свободный гекс этого сырья)
// или корабль (лучший гекс съёма). Своё выгодно, если сбережённое (покрытая своей добычей часть покупок по уплаченной цене)
// плюс продажа остального выпуска (если продастся) больше затрат источника (рабочий, содержание и энергия шахты; бур и паёк
// экипажа корабля) и окупает цену постройки за PAYBACK суток. Выбирается самый выгодный источник.
// КОНСЕРВАЦИЯ КОРАБЛЕЙ — то же правило, что у зданий (ТЗ §8.41 п. 5): добывающий корабль (кроме основного — он возит со
// станции), чья выгода за сутки (съёмы: своё нужное по цене покупки, прочее по цене продажи) меньше его суток (паёк, буры,
// износ — по цене получения), ставится на прикол: экипаж не ест, корабль не копает. Нужен свой корабль снова («своё вместо
// покупного») — первым расконсервируется стоящий. На приколе RAZE_DAYS суток — разборка, половина материалов возвращается.
function shipBooks(C, bot, t) {
  if (!bot.fleet) return;
  const wear = shipPrice(C, t) / A.SHIP_LIFE_DAYS, food = costIn(C, bot, 'food1', t), eq = costIn(C, bot, 'equip1', t);
  for (let si = bot.fleet.length - 1; si >= 1; si--) { const f = bot.fleet[si];
    if (f.moth) { if (t - f.mothT >= A.RAZE_DAYS * DAY) { bot.fleet.splice(si, 1); bot.minerShips--; for (const k in MINER_COST) put(bot, k, MINER_COST[k] * A.RAZE_BACK);
        C.shipRazeN = (C.shipRazeN || 0) + 1; note(bot, t, 'разобрал корабль на приколе, вернул половину материалов'); } continue; }
    const cost = DAY * food + (f.takesDay || 0) * eq + wear;
    if (f.born != null && t - f.born >= DAY && (f.gainDay || 0) < cost) { f.moth = true; f.mothT = t; C.shipMothN = (C.shipMothN || 0) + 1;
      note(bot, t, 'корабль на прикол: выгода ' + Math.round(f.gainDay || 0) + ' < суток ' + Math.round(cost)); }
    f.gainDay = 0; f.takesDay = 0; }
  for (const f of bot.fleet) if (f.born == null) f.born = t;
}
function makeOrBuy(C, bot, t) {
  bot.buyLog = (bot.buyLog || []).filter(e => t - e.t < DAY);
  const q = {}, pay = {}; for (const e of bot.buyLog) { q[e.key] = (q[e.key] || 0) + e.n; pay[e.key] = (pay[e.key] || 0) + e.pay; }
  let best = null;
  const judge = (kind, hex, outDay, dayCost, price, k) => {
    let net = -dayCost;
    for (const x in outDay) { const cov = Math.min(outDay[x], q[x] || 0); net += cov * ((pay[x] || 0) / Math.max(1, q[x] || 0)) + (outDay[x] - cov) * sellP(C, bot, x, t); }
    if (net > 0 && price <= net * A.PAYBACK && (!best || net > best.net)) best = { kind, hex, net, k, price };
  };
  for (const k in q) {
    if (!pay[k]) continue;
    const m = mineFor(C, [k], t);
    if (m) { const f = unitFlow(C, bot, m.kind, m.hex), od = {}; for (const x in f.out) od[x] = f.out[x] * DAY;
      judge(m.kind, m.hex, od, rentP(C) + fixedDay(C, m.kind, t, bot), valueOf(C, costOf(m.kind), t), k); }
    let bh = null, bv = 0; for (const h of C.allHexes) { if (C.used[hexKey(h)]) continue; const v = Colony.shipOutput(h, COL.SHIP_MINER_SHARE[0])[k] || 0; if (v > bv) { bv = v; bh = h; } }
    if (bh) { const o = Colony.shipOutput(bh, COL.SHIP_MINER_SHARE[0]), od = {}; for (const x in o) od[x] = o[x] * DAY;
      const lot = C.ex.lots.find(l => l.key === 'ship' && l.qty >= 1);
      judge('ship', null, od, DAY * (costIn(C, bot, 'equip1', t) + costIn(C, bot, 'food1', t)) + shipPrice(C, t) / A.SHIP_LIFE_DAYS, lot ? lot.price * (1 + A.FEE) : valueOf(C, MINER_COST, t), k); }
  }
  if (!best) return null;
  return { kind: best.kind, hex: best.hex, why: 'покупаю ' + best.k + ' на ' + Math.round(pay[best.k]) + ' в сутки — своё сбережёт ' + Math.round(best.net) + ' в сутки' };
}
function growStep(C, bot, t) {
  const W = A.GROW_WIN;
  if (t - (bot.grewAt == null ? -Infinity : bot.grewAt) < W) return;
  const short = C.short;
  let kind = null, hex = null, why, own = false;
  // НОВЫЙ КУПОЛ — ТОЛЬКО КОГДА СТАРЫЕ ЗАСЕЛЕНЫ: пустое место в куполах уже есть — новый купол людей не добавит
  const domeRoom = bot.buildings.filter(b => b.kind === 'dome').length * COL.DOME_CAP - bot.pop;
  if (bot.role === 'colonist' && C.evt.people != null && t - C.evt.people < HOUR && domeRoom < COL.DOME_CAP / 2) { kind = 'dome'; why = 'не хватает рабочих'; }   // драйвер производства — вне цепочки
  else if (short) { const c = cureFor(C, bot, short, t); if (!c) { bot.frozen = (bot.frozen || 0) + 1; return; } kind = c.kind; hex = c.hex; why = 'нужда колонии: ' + short; }
  else {
    const mb = bot.role === 'admin' || bot.role === 'military' ? null : makeOrBuy(C, bot, t);
    if (mb) { kind = mb.kind; hex = mb.hex; why = mb.why; own = true; bot.mobWant = mb.kind; }
    // ПРОМЫШЛЕННИК РАСТИТ ПРОИЗВОДСТВО ПО СПРОСУ (слово пользователя: «должен растить производство с ростом спроса на него и
    // полной загрузке»; старое правило 9а «забито ≥ 90 % — ещё производство»): средняя загрузка за 6 тактов ≥ 90 % и заказов
    // и своего плана больше, чем все производства сделают за 6 часов, — ещё производство, без условия роста прибыли
    if (!kind && bot.role === 'industry') { const lh = bot.loadHist || [], avg = lh.length ? lh.reduce((a, x) => a + x, 0) / lh.length : 0;
      const backlog = C.jobs.filter(j => j.seller === bot).reduce((a, j) => a + j.left, 0) + C.orders.filter(o => o.seller === bot).reduce((a, o) => a + o.left, 0) + (bot.prodPlan || []).reduce((a, p) => a + (p.left || 0), 0);
      const capDay = COL.PROD_RATE[1] * kOf(bot) * HOUR * 6 * bot.buildings.filter(b => b.kind === 'prod').length;
      // заказов больше выпуска, а своего сырья мало — сначала свой добывающий корабль (сырьё под заказы копает он)
      // УЗКОЕ МЕСТО: загрузка ≥ 90 % — мощность, ставится производство; ниже и сырья мало — корабль
      if (lh.length >= W && avg >= 0.9 && backlog > capDay) { kind = 'prod'; why = 'загрузка ' + Math.round(avg * 100) + ' % — узкое место мощность'; }
      else if (lh.length >= W && avg >= 0.9 && backlog > capDay) { kind = 'prod'; why = 'загрузка ' + Math.round(avg * 100) + ' %, заказов ' + Math.round(backlog) + ' > ' + Math.round(capDay) + ' за 6 ч'; } }
    // НЕПРОДАННЫЕ БАТАРЕИ — В МАЙНИНГ: лот батарей больше суточного выкупа, а майнинг-фермы не сжигают всё — ещё ферма, без
    // условия роста прибыли (её доход — майнинг, а не рынок); окупаемость проверяется ниже, как у всех
    if (!kind && bot.role === 'energy' && glut(C, bot, 'energy1', t)) {
      const burnDay = bot.buildings.filter(b => b.kind === 'mfarm' && !b.mothball).length * COL.MFARM[1].en / COL.ENERGY_PER_COMP[1] * DAY;
      if (myLot(C.ex, bot, 'energy1') + has(bot, 'energy1') - (bot.battKeep || 0) > burnDay) { kind = 'mfarm'; why = 'батареи не продаются — майнинг'; } }
    const h = bot.tickHist || [], n = h.length;
    if (!kind && n < 2 * W) return;
    const sum = (a, b) => h.slice(a, b).reduce((x, y) => x + y, 0), now = sum(n - W, n), prev = sum(n - 2 * W, n - W);
    if (!kind && !(now > 0 && now > prev)) { bot.frozen = (bot.frozen || 0) + 1; return; }
    if (!kind) {
    if (bot.role === 'miner') { const m = bestMine(C, t); if (m) { kind = m.kind; hex = m.hex; } }
    if (bot.role === 'farmer') kind = 'farm';
    if (bot.role === 'energy') { const unsold = myLot(C.ex, bot, 'energy1'), genDay = COL.GEN_MAKE * DAY * bot.buildings.filter(b => b.kind === 'gen').length;
      kind = unsold > genDay ? 'mfarm' : 'gen'; }
    if (bot.role === 'industry') kind = 'prod';
    // своё сырьё вместо покупного — общее правило makeOrBuy выше, отдельных правил по отраслям нет
    if (bot.role === 'colonist' && C.evt.people != null && t - C.evt.people < HOUR) kind = 'dome';   // рабочих не хватило за час — купол
    // склад — только если выброс был ПОСЛЕ прошлого склада (прошлый не помог — нужен ещё; §13 п. 11–12)
    if (bot.role === 'admin') { const last = bot.buildings.filter(b => b.kind === 'store').pop(); if (C.evt.waste != null && (!last || C.evt.waste > last.born + A.GROW_WIN)) kind = 'store'; }
      why = 'прибыль за 6 тактов ' + Math.round(now) + ' > прежних ' + Math.round(prev);
  }
  }
  if (!kind) return;
  // ВЛОЖЕНИЕ ПО ОКУПАЕМОСТИ: новое здание своей отрасли — только если по свободному спросу рынка (неудовлетворённое + выкупленное
  // сверх лежащего) его прибыль окупает цену за PAYBACK суток; иначе деньги не вкладываются
  if (!own && !['dome', 'store', 'ship'].includes(kind) && (!(COL_BUILDING[kind] && COL_BUILDING[kind].group) || hex)) {
    const f = unitFlow(C, bot, kind, hex), outD = {}, inD = {};
    for (const k in f.out) outD[k] = f.out[k] * DAY; for (const k in f.inp) inD[k] = f.inp[k] * DAY;
    const vital = Object.keys(f.out).some(k => vitalKeys(C, bot, t).has(k));
    const m = evalBuild(C, bot, kind, outD, inD, t, false), mm = m == null ? null : m + f.crypto * DAY - (rentP(C)), price = valueOf(C, costOf(kind), t);
    if (!vital && (mm == null || mm <= 0 || price > mm * A.PAYBACK)) { bot.noPay = (bot.noPay || 0) + 1;
      if (t - (bot.noPayNote || -1e9) >= DAY) { bot.noPayNote = t; note(bot, t, why + ' — ' + COL_BUILDING[kind].name + ' не окупится за ' + A.PAYBACK + ' сут (прибыль ' + Math.round(mm || 0) + ' в сутки при цене ' + Math.round(price) + ')'); }
      return; }
  }
  // прошлое такое же здание должно сначала отработать окно (§13 п. 11)
  const same = kind === 'ship' ? [] : bot.buildings.filter(b => b.kind === kind); if (same.length && (same[same.length - 1].worked || 0) < W && kind !== 'dome' && kind !== 'store') return;
  // РАБОЧИЙ ПРЕЖДЕ СТРОЙКИ: свободного нет — заявка Колонисту (нехватка рабочих → он ставит купол), стройка ждёт
  if (kind !== 'dome' && kind !== 'store' && kind !== 'ship' && laborDay(C, bot, t) == null) { C.evt.people = t; C.rentUnmet = (C.rentUnmet || 0) + 1; bot.waitWorker = (bot.waitWorker || 0) + 1; return; }
  if (kind === 'ship' && bot.fleet && bot.fleet.some(f => f.moth)) { const f = bot.fleet.find(x => x.moth); f.moth = false; f.born = t; f.gainDay = 0; f.takesDay = 0;
    note(bot, t, why + ' — расконсервировал свой корабль'); bot.grew = (bot.grew || 0) + 1; bot.grewAt = t; return; }
  if (kind === 'ship') {   // готовый корабль Военного — первым
    const lot = C.ex.lots.find(l => l.key === 'ship' && l.qty >= 1);
    if (lot && bot.crypto - lot.price * (1 + A.FEE) >= moneyKeep(C, bot, t) + DAY * (refPrice(C.ex, 'food1', t) + refPrice(C.ex, 'equip1', t))) {
      const before = bot.crypto; exBuy(C.ex, bot, 'ship', 1, Infinity, {}, t);
      if (before > bot.crypto) { bot.capexTick = (bot.capexTick || 0) + (before - bot.crypto); bot.capexDay = (bot.capexDay || 0) + (before - bot.crypto);
        bot.minerShips++; C.shipsBought = (C.shipsBought || 0) + 1; if (own) { C.mobN = (C.mobN || 0) + 1; C.mob = C.mob || {}; C.mob[ROLE_NAME[bot.id]] = (C.mob[ROLE_NAME[bot.id]] || 0) + 1; } note(bot, t, why + ' — купил готовый корабль у Военного'); bot.grew = (bot.grew || 0) + 1; bot.grewAt = t; return; } }
  }
  // СВОБОДНОЕ СЫРЬЁ: из склада вычитается то, что своё производство съест за ближайший час, — цена и докупка по остатку
  const busy = {}; if (bot.role === 'industry') for (const b of bot.buildings) if (b.kind === 'prod') { const per = COL.PROD_RATE[1] * kOf(bot) * HOUR;
    for (const m of ['struct', 'compute', 'equip']) { const r = recipe(m, 1), out = G.compOut(m, 1) || 1; for (const k in r) busy[k] = (busy[k] || 0) + r[k] * per / out / 3; } }
  const free = k => Math.max(0, has(bot, k) - (busy[k] || 0));
  if (kind !== 'ship') { hex = hex || freeHex(C, kind); if (!hex || !homeOk(C, kind, hex)) { if (hex) { C.homeRefused = C.homeRefused || {}; C.homeRefused[kind] = (C.homeRefused[kind] || 0) + 1; } bot.wantBuild = null; return; } }   // дом не отравляется — до покупки материалов
  const ex = C.ex, c = kind === 'ship' ? Object.assign({}, MINER_COST) : costOf(kind), price = Object.keys(c).reduce((a, k) => a + Math.max(0, c[k] - free(k)) * refPrice(ex, k, t) * (1 + A.FEE), 0);
  // НЕ В УЩЕРБ ЗАПАСУ СОДЕРЖАНИЯ: после цены остаётся бронь с учётом содержания НОВОЙ постройки (§13 п. 3, 5); лекарство
  // нужды — тоже сверх брони выживания, но без удвоения на рост (§13 п. 16: не запирать своё лекарство)
  const keep = moneyKeep(C, bot, t, kind === 'ship' ? null : kind) + (kind === 'ship' ? DAY * (refPrice(ex, 'food1', t) + refPrice(ex, 'equip1', t)) : 0);
  if (bot.crypto - price < keep) { bot.wantBuild = kind; return; }
  const before = bot.crypto;
  for (const k in c) { const lack = c[k] - free(k); if (lack > 0) buy(C, bot, k, Math.ceil(lack), Infinity, t); }
  bot.capexDay = (bot.capexDay || 0) + (before - bot.crypto); bot.capexTick = (bot.capexTick || 0) + (before - bot.crypto);
  if (!Object.keys(c).every(k => has(bot, k) >= c[k] - 1e-9)) { placeOrders(C, bot, c, t); bot.wantBuild = kind; return; }
  for (const k in c) take(bot, k, c[k]);
  if (bot.selfNeed) bot.selfNeed = null;
  if (kind === 'ship') { bot.minerShips++; C.shipsBuilt = (C.shipsBuilt || 0) + 1; if (own) { C.mobN = (C.mobN || 0) + 1; C.mob = C.mob || {}; C.mob[ROLE_NAME[bot.id]] = (C.mob[ROLE_NAME[bot.id]] || 0) + 1; } note(bot, t, why + ' — заказал корабль ' + MINER_DESIGN.name); bot.grew = (bot.grew || 0) + 1; bot.grewAt = t; bot.wantBuild = null; return; }
  const b = place(C, bot, kind, hex, t);
  if (b && kind === 'store') bot.storeCap = (bot.storeCap || 0) + A.STORE_BLD;
  if (b) { if (own) { C.mobN = (C.mobN || 0) + 1; C.mob = C.mob || {}; C.mob[ROLE_NAME[bot.id]] = (C.mob[ROLE_NAME[bot.id]] || 0) + 1; } note(bot, t, why + ' — построил ' + COL_BUILDING[kind].name); bot.grew = (bot.grew || 0) + 1; bot.grewAt = t; }
  bot.wantBuild = null; C.envCol = null;
}
// аренда места на складе Администратора (§8.41.7): бот с выбросом за сутки арендует 10 000
function storeRent(C, t) {
  const adm = C.bots.admin; let free = (adm.storeCap || 0) - (adm.storeLet || 0);
  for (const r in C.bots) {
    const b = C.bots[r]; if (b === adm || r === 'trader') continue;
    if (b.wasteDay > 0 && free >= A.STORE_BLD) { b.rentStore = (b.rentStore || 0) + A.STORE_BLD; adm.storeLet = (adm.storeLet || 0) + A.STORE_BLD; free -= A.STORE_BLD; note(b, t, 'арендовал склад 10 000'); }
    if (b.rentStore) { const v = Object.keys(b.stock).reduce((a, k) => a + Math.max(0, b.stock[k]) * refPrice(C.ex, k, t), 0) * A.RENT_STORE * Math.min(1, b.rentStore / Math.max(1, capOf(b)));
      const pay = Math.min(v, Math.max(0, b.crypto)); b.crypto -= pay; bookCost(b, 'общие', 'налоги и сборы', pay); adm.crypto += pay; adm.sales += pay; b.spent += pay; }
  }
}
// налог с прибыли (§8.41.6) — раз в сутки
function taxDay(C, t) {
  const adm = C.bots.admin;
  for (const r in C.bots) { const b = C.bots[r]; if (b === adm || r === 'trader') continue;
    const prof = b.crypto - b.cryptoDayStart + (b.capexDay || 0); b.profitDay = prof; b.capexDay = 0;   // пришло − ушло, без вложений в стройку
    (b.profitHist = b.profitHist || []).push(prof);
    const rate = (adm.taxRate || {})[b.role] != null ? adm.taxRate[b.role] : A.TAX;
    // налог сверх обычного ИЗЫМАЕТСЯ — гасится, а не копится в казне (дыра: в казне его тратили на оборону и он возвращался)
    if (prof > 0) { const tx = prof * rate, burn = prof * Math.max(0, rate - A.TAX); b.crypto -= tx; bookCost(b, 'общие', 'налоги и сборы', tx);
      adm.crypto += tx - burn; adm.taxes = (adm.taxes || 0) + tx; adm.burned = (adm.burned || 0) + burn; }
    b.cryptoDayStart = b.crypto; b.wasteDay = b.waste - (b.wasteMark || 0); b.wasteMark = b.waste; }
  // НАЛОГ ПО ОТРАСЛЯМ ПРОТИВ РОСТА ДЕНЕЖНОЙ МАССЫ (слово пользователя: «если Администратор видит рост денежной массы, он может
  // повышать налог для отдельных отраслей, чтоб регулировать рынок и балансировать экономику»): деньги всех ботов колонии
  // выросли за сутки — налог отрасли с наибольшей прибылью за сутки +TAX_STEP (до предела ТЗ §8.41.6), сверх обычного
  // изымается (не раздаётся); масса упала — самый высокий повышенный налог −TAX_STEP, к обычному
  // ИНФЛЯЦИЯ = РОСТ ДЕНЕГ ВМЕСТЕ С РОСТОМ ЦЕН (дыра: налог рос при любом росте денег, и рост выпуска тоже его поднимал — к
  // 20-м суткам 14–20 % у всех): индекс цен — корзина товаров по справочным ценам с весами базы. Деньги и цены выросли — налог
  // вверх; деньги или цены упали — повышенный налог вниз
  const M = Object.keys(C.bots).filter(r => r !== 'trader').reduce((a, r) => a + C.bots[r].crypto, 0);
  const BASKET = ['regolith', 'water', 'hydrogen', 'biomass', 'osmirid', 'cryo', 'food1', 'food2', 'energy1', 'struct1', 'compute1', 'equip1'];
  const P = BASKET.reduce((a, k) => a + refPrice(C.ex, k, t) * base(k), 0) / BASKET.reduce((a, k) => a + base(k) * base(k), 0);
  if (adm.mPrev != null) { adm.taxRate = adm.taxRate || {}; const rateOf = r => adm.taxRate[r] != null ? adm.taxRate[r] : A.TAX;
    if (M > adm.mPrev && P > adm.pPrev) { const byRole = {}; for (const r in C.bots) { const b = C.bots[r]; if (b === adm || r === 'trader') continue; byRole[b.role] = (byRole[b.role] || 0) + (b.profitDay || 0); }
      const top = Object.keys(byRole).filter(r => byRole[r] > 0 && rateOf(r) < A.TAX_MAX).sort((x, y) => byRole[y] - byRole[x])[0];
      if (top) { adm.taxRate[top] = Math.min(A.TAX_MAX, rateOf(top) + A.TAX_STEP); note(adm, t, 'деньги ' + Math.round(adm.mPrev) + ' → ' + Math.round(M) + ' и цены ×' + (P / adm.pPrev).toFixed(3) + ': налог отрасли ' + top + ' ' + Math.round(adm.taxRate[top] * 100) + ' %'); } }
    else if (M < adm.mPrev || P < adm.pPrev) { const hi = Object.keys(adm.taxRate).filter(r => adm.taxRate[r] > A.TAX).sort((x, y) => adm.taxRate[y] - adm.taxRate[x])[0];
      if (hi) { adm.taxRate[hi] = Math.max(A.TAX, adm.taxRate[hi] - A.TAX_STEP); note(adm, t, 'деньги или цены упали: налог отрасли ' + hi + ' ' + Math.round(adm.taxRate[hi] * 100) + ' %'); } } }
  adm.mPrev = M; adm.pPrev = P;
}

// ВОЗВРАТ ДЕНЕГ (слово пользователя: «чтоб деньги возвращались потраченные: если есть дисбаланс, администратор распределяет
// бюджет обратно, собрав налоги, а часть оставляет себе»): раз в сутки собранное за сутки (налог, комиссия, аренда склада) —
// ADMIN_KEEP себе, остальное поровну остальным ботам колонии.
A.ADMIN_KEEP = 0.2;   // ДОПУЩЕНИЕ
// БЮДЖЕТ — НА УЗКИЕ МЕСТА (слово пользователя «по узким местам»): Администратор-политик сначала закрывает то, что держит
// колонию, остаток — поровну. Порядок: (1) содержание — сырьё, которого нет на телах системы, а здание стояло без него за
// сутки: баржа Администратора (телепорт) везёт со станции запас на OFF_KEEP_DAYS суток этому боту; (2) рабочие — нехватка за
// сутки: Колонисту на купол; (3) мощность — производство загружено ≥ 90 %, а Промышленнику не хватает на новое: на производство.
// Грант — только недостающее сверх брони получателя (moneyKeep), не больше остатка бюджета.
const mineVal = bot => COL.ENERGY_PER_COMP[1] * COL.MFARM[1].crypto / COL.MFARM[1].en * kOf(bot);   // крипта из батареи в майнинге бота (П1, §8.4): от сети — 200
const valueOf = (C, c, t) => Object.keys(c).reduce((a, k) => a + Math.max(0, c[k]) * refPrice(C.ex, k, t) * (1 + A.FEE), 0);
function grant(C, adm, bot, need, pot, why, t) {
  const lack = Math.max(0, need + moneyKeep(C, bot, t) - bot.crypto), x = Math.min(lack, pot);
  if (x <= 0) return 0;
  bot.crypto += x; adm.crypto -= x; bot.grants = (bot.grants || 0) + x; adm.given = (adm.given || 0) + x;
  adm.aimed = adm.aimed || {}; adm.aimed[why] = (adm.aimed[why] || 0) + x; note(adm, t, 'бюджет: ' + why + ' — ' + bot.role + ' ' + Math.round(x));
  return x;
}
function budgetNeeds(C, adm, pot, t) {
  const S = C.station, col = botsOf(C, 'colonist').sort((x, y) => x.crypto - y.crypto)[0], ind = botsOf(C, 'industry').sort((x, y) => loadAvg(y) - loadAvg(x))[0];   // рабочие — беднейшему Колонисту, мощность — самому загруженному
  // (1) содержание: сырьё не с тел системы — рейс баржи Администратора со станции
  for (const r in C.bots) { const b = C.bots[r]; if (b === adm || r === 'trader' || pot <= 0) continue;
    if (b.unpaidT == null || t - b.unpaidT >= DAY) continue;
    const need = {}, lk = Object.keys(b.upkeepLack || {}).filter(k => isRaw(k) && t - b.upkeepLack[k] < DAY);
    for (const bd of b.buildings) { const u = upkeepDay(bd.kind); for (const k of lk) if (u[k]) need[k] = (need[k] || 0) + u[k] * A.OFF_KEEP_DAYS; }
    pot = haul(C, adm, b, need, pot, 'содержание (рейс со станции)', t); }
  // (2) рабочие: Колонисту — недостающее сырьё купола рейсом со станции, деньги — если не хватает
  if (pot > 0 && C.evt.people != null && t - C.evt.people < DAY) { pot = haul(C, adm, col, costOf('dome'), pot, 'рабочие (сырьё купола)', t); pot -= grant(C, adm, col, valueOf(C, costOf('dome'), t), pot, 'рабочие (купол)', t); }
  // (3) мощность производства
  if (pot > 0 && loadAvg(ind) >= 0.9) { pot = haul(C, adm, ind, costOf('prod'), pot, 'мощность (сырьё производства)', t); pot -= grant(C, adm, ind, valueOf(C, costOf('prod'), t), pot, 'мощность (производство)', t); }
  return pot;
}
// рейс баржи Администратора: недостающее СЫРЬЁ — со станции получателю, за счёт бюджета
function haul(C, adm, b, need, pot, why, t) {
  const S = C.station, cargo = {};
  { for (const k in need) { if (!isRaw(k)) continue; const q = Math.ceil(need[k] - has(b, k) - ((C.adminDeliv || []).filter(d => d.to === b).reduce((a, d) => a + (d.goods[k] || 0), 0))); if (q <= 0) continue;
      const q2 = q;   // на станции — по базе, на бирже колонии при нехватке цена задрана: везём со станции
      const p = refPrice(S.ex, k, t) * (1 + A.FEE), n = Math.min(q2, Math.floor(pot / p)); if (n <= 0) continue;
      const c0 = adm.crypto; exBuy(S.ex, adm, k, n, Infinity, cargo, t); const sp = c0 - adm.crypto; pot -= sp;
      adm.aimed = adm.aimed || {}; adm.aimed[why] = (adm.aimed[why] || 0) + sp; }
    if (Object.keys(cargo).length) { (C.adminDeliv = C.adminDeliv || []).push({ to: b, goods: cargo, at: t + Math.ceil(A.TRIP_OWN / 2) });
      note(adm, t, 'бюджет: ' + why + ', везу ' + b.role + ': ' + fmtGoods(cargo)); } }
  return pot;
}
function redistribute(C, t) {   // остальное — поровну между остальными ботами колонии (слово пользователя; управление бюджетом — позже)
  const adm = C.bots.admin, got = adm.crypto - (adm.dayMark == null ? adm.crypto : adm.dayMark);
  let pot = Math.max(0, got) * (1 - A.ADMIN_KEEP); const rs = Object.keys(C.bots).filter(r => r !== 'admin' && r !== 'trader');
  pot = budgetNeeds(C, adm, pot, t);
  pot = defenseOrder(C, adm, pot, t);
  if (pot > 0) for (const r of rs) { const x = pot / rs.length; C.bots[r].crypto += x; C.bots[r].grants = (C.bots[r].grants || 0) + x; adm.crypto -= x; adm.given = (adm.given || 0) + x; }
  adm.dayMark = adm.crypto;
}

// ───────── прогон ─────────
A.MONEY_DAYS = +arg('money-days', 5);
A.GROW_WIN = +arg('grow-win', 6);   // ДОПУЩЕНИЕ: окно сравнения прибыли — час
function freshWorld() {
const pair = pickColonies();
  const W = { t0: 0, hist: [] };
W.stations = pair.map((p, i) => { const tr = makeBot('trader', null); tr.crypto = 100000;
  const S = { name: 'станция у ' + p.s.name, owner: tr, ex: null }; S.ex = makeExchange('station' + i, 'биржа ' + S.name, tr);
  for (const k of RAW) { S.ex.lots.push({ seller: tr, key: k, qty: A.STATION_STOCK, price: base(k) }); } return S; });
W.cols = pair.map((p, i) => { const C = makeColony('c' + i, p.s, p.i, W.stations[i]); C.waste = {}; C.taken = {}; C.shipMined = {}; C.evt = {}; C.upkeepLack = {}; C.foodMade = []; C.shortT = {}; C.jobs = []; C.orders = []; C.foodDayArr = []; C.awayMined = {}; C.rented = () => Object.values(C.bots).reduce((a, b) => a + (b.role === 'colonist' || b.role === 'trader' ? 0 : b.rentIn), 0); W.stations[i].owner.colony = C; return C; });
for (const C of W.cols) start(C, { own: C.station });
// стартовый запас сырья — своё, по базе
for (const C of W.cols) for (const r in C.bots) { const b = C.bots[r]; b.ownQ = b.ownQ || {}; for (const k in b.stock) if (isRaw(k)) b.ownQ[k] = (b.ownQ[k] || 0) + b.stock[k]; }
// СТАРТОВЫЕ ДЕНЬГИ В МАСШТАБЕ НУЖД (слово пользователя «поднять стартовые деньги»): к прежней сумме — стоимость суточных
// нужд бота (входы зданий, пища вахты и куполов, содержание) по базовым ценам × MONEY_DAYS. ДОПУЩЕНИЕ: 5 суток — тот же
// срок, что стартовая пища. Военному и Администратору — как у самого дорогого производящего бота (им покупать стройку).
for (const C of W.cols) {
  let top = 0;
  for (const r of Object.keys(C.bots).filter(id => DOUBLE.includes(C.bots[id].role))) { const b = C.bots[r], n = needsOf(C, b);
    const v = Object.keys(n).reduce((a, k) => a + n[k] * base(k), 0) * A.MONEY_DAYS; b.crypto += v; b.startCrypto = b.crypto; top = Math.max(top, v); }
  for (const r of ['admin', 'military']) { C.bots[r].crypto += top; C.bots[r].startCrypto = C.bots[r].crypto; }
}
for (const C of W.cols) for (const r in C.bots) C.bots[r].cryptoDayStart = C.bots[r].crypto;
console.log('Колонии: ' + W.cols.map(C => C.name + ' (звезда #' + C.star.id + ', условия Q=' + Colony.birthEnv(envCol(C), C.surf).all.toFixed(3) + ')').join(', ')
  + '; поперечник скопления ' + Math.max(...pair.map(a => Math.max(...pair.map(b => Math.hypot(a.s.x - b.s.x, a.s.y - b.s.y))))).toFixed(2) + ' кпк');
  return W;

}

// ───────── сохранение мира: граф объектов; звёзды, поверхности и гексы пересоздаются из seed ─────────
function externals(cols) { const m = new Map(); m.set(gal, ['gal']); for (const k in COL_BUILDING) m.set(COL_BUILDING[k], ['bld', k]);
  cols.forEach((C, ci) => { m.set(C.star, ['star', ci]); m.set(C.planet, ['planet', ci]); m.set(C.surf, ['surf', ci]); m.set(C.surf.hexes, ['hexes', ci]); C.allHexes.forEach((h, i) => m.set(h, ['hex', ci, i])); });
  return m; }
function dumpGraph(root, ext) { const ids = new Map(), out = [];
  const enc = v => { if (typeof v === 'function') return undefined; if (v === null || typeof v !== 'object') return typeof v === 'number' && !isFinite(v) ? { $n: String(v) } : v;
    if (ext.has(v)) return { $x: ext.get(v) }; if (ids.has(v)) return { $r: ids.get(v) };
    const id = out.length; ids.set(v, id); out.push(null); let e;
    if (v instanceof Set) e = { $set: [...v].map(enc) }; else if (v instanceof Map) e = { $map: [...v].map(([a, b]) => [enc(a), enc(b)]) };
    else if (Array.isArray(v)) e = { $a: v.map(x => { const y = enc(x); return y === undefined ? null : y; }) };
    else { const o = {}; for (const k of Object.keys(v)) { const y = enc(v[k]); if (y !== undefined) o[k] = y; } e = { $o: o }; }
    out[id] = e; return { $r: id }; };
  return { root: enc(root), out }; }
function loadGraph(g, extOf) { const objs = g.out.map(e => e.$set ? new Set() : e.$map ? new Map() : e.$a ? [] : {});
  const dec = v => v === null || typeof v !== 'object' ? v : '$n' in v ? Number(v.$n) : '$x' in v ? extOf(v.$x) : '$r' in v ? objs[v.$r] : v;
  g.out.forEach((e, i) => { const o = objs[i]; if (e.$set) e.$set.forEach(x => o.add(dec(x))); else if (e.$map) e.$map.forEach(([a, b]) => o.set(dec(a), dec(b)));
    else if (e.$a) e.$a.forEach(x => o.push(dec(x))); else for (const k in e.$o) o[k] = dec(e.$o[k]); });
  return dec(g.root); }
function saveDay(t) {
  for (const ex of [...cols.map(C => C.ex), ...stations.map(S => S.ex)]) { ex.log = ex.log.filter(e => t - e.t < DAY); ex.trades = ex.trades.filter(e => t - e.t < DAY); }
  for (const C of cols) for (const r in C.bots) { const b = C.bots[r]; if (b.buyLog) b.buyLog = b.buyLog.filter(e => t - e.t < DAY); }
  if (!RUN_DIR) return;
  fs.mkdirSync(RUN_DIR, { recursive: true });
  const day = String(Math.round(t / DAY)).padStart(2, '0');
  fs.writeFileSync(path.join(RUN_DIR, 'события-d' + day + '.txt'), EVT.join('\n') + '\n'); EVT.length = 0;
  for (const C of cols) C.envCol = null;
  const meta = { gseed: GSEED, t, cols: cols.map(C => ({ star: C.star.id, planet: C.planetIdx })), A };
  const g = dumpGraph({ cols, stations, hist, NOW }, externals(cols));
  fs.writeFileSync(path.join(RUN_DIR, 'd' + day + '.json.gz'), zlib.gzipSync(JSON.stringify({ meta, g })));
}
function loadWorld(file) {
  const raw = fs.readFileSync(file), { meta, g } = JSON.parse((/\.gz$/.test(file) ? zlib.gunzipSync(raw) : raw).toString('utf8'));
  if (meta.gseed !== GSEED) throw new Error('сохранение сделано на галактике ' + meta.gseed + ', а прогон — на ' + GSEED + ' (--gseed)');
  Object.assign(A, meta.A);
  const fresh = meta.cols.map((c, i) => makeColony('c' + i, gal.stars.find(s => s.id === c.star), c.planet, null));
  const ext = []; fresh.forEach((C, ci) => ext[ci] = C);
  const extOf = x => x[0] === 'gal' ? gal : x[0] === 'bld' ? COL_BUILDING[x[1]] : x[0] === 'star' ? ext[x[1]].star : x[0] === 'planet' ? ext[x[1]].planet
    : x[0] === 'surf' ? ext[x[1]].surf : x[0] === 'hexes' ? ext[x[1]].surf.hexes : ext[x[1]].allHexes[x[2]];
  const st = loadGraph(g, extOf);
  NOW = st.NOW;
  console.log('Загружено: ' + file + ' — сутки ' + (meta.t / DAY) + ', колоний ' + st.cols.length);
  return { t0: meta.t, cols: st.cols, stations: st.stations, hist: st.hist };
}
const W = LOAD ? loadWorld(LOAD) : freshWorld();
const cols = W.cols, stations = W.stations, hist = W.hist;
const ROLES = Object.keys(cols[0].bots).filter(id => id !== 'trader');
function shuffle(a, seed) { let x = (seed >>> 0) || 1; for (let i = a.length - 1; i > 0; i--) { x = (x * 1103515245 + 12345) >>> 0; const j = x % (i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function snapshot(C, t) {
  const ex = C.ex, row = { day: t / DAY, col: C.name, pop: botsOf(C, 'colonist').reduce((a, c) => a + c.pop, 0), Q: C.Q, bots: {} , prices: {} };
  for (const r of ROLES) { const b = C.bots[r]; row.bots[r] = { crypto: Math.round(b.crypto), bld: b.buildings.length, pop: b.pop + (b.rentIn || 0), mined: Math.round(b.mined), made: Math.round(b.made || 0), sales: Math.round(b.sales), spent: Math.round(b.spent), hungry: b.hungry, minted: Math.round(b.minted), waste: Math.round(b.waste), idle: Object.assign({}, b.idle) }; }
  for (const k of ['regolith', 'water', 'hydrogen', 'biomass', 'osmirid', 'cryo', 'food1', 'food2', 'energy1', 'struct1', 'compute1', 'equip1']) row.prices[k] = refPrice(ex, k, t);
  row.turn = Math.round(ex.turn || 0); row.stTurn = Math.round(C.station.ex.turn || 0);
  row.stLeft = RAW.reduce((a, k) => a + C.station.ex.lots.filter(l => l.key === k).reduce((x, l) => x + l.qty, 0), 0);
  row.trader = Math.round(C.station.owner.crypto); row.taxes = Math.round(C.bots.admin.taxes || 0); row.given = Math.round(C.bots.admin.given || 0); row.money = Math.round(ROLES.reduce((x, r) => x + C.bots[r].crypto, 0));
  return row;
}
const T0 = W.t0, T = T0 + DAYS * DAY;
for (let t = T0; t < T; t++) {
  NOW = t; for (const S of stations) traderStep(S, t);
  for (const C of cols) {
    C.now = t; C.envCol = envCol(C); C.foodDayArr[t % DAY] = C.foodMade[(t + HOUR - 1) % HOUR] || 0; C.foodDayN = (C.foodDayN || 0) + 1; C.foodMade[t % HOUR] = 0; C.short = colonyShort(C, t); if (C.short) C.shortT[C.short] = (C.shortT[C.short] || 0) + 1;
    if (C.adminDeliv) C.adminDeliv = C.adminDeliv.filter(d => { if (t < d.at) return true; for (const k in d.goods) put(d.to, k, d.goods[k]); note(d.to, t, 'Администратор привёз со станции: ' + fmtGoods(d.goods)); return false; });
    // ОЧЕРЕДЬ БОТОВ — НОВАЯ КАЖДЫЙ ТАКТ: кто первым в очереди, тот первым выкупает лоты; постоянный порядок давал перекос
    const order = shuffle(ROLES.slice(), t * 7919 + C.star.id);
    for (const r of order) repay(C, C.bots[r], t);
    for (const r of order) { const b = C.bots[r]; if (b.role === 'colonist') stepDomes(C, b, t); stepBot(C, b, t); }
    if (t % HOUR === 0) { NOW = t;
      for (const r of ROLES) { wearHour(C.bots[r]); closeHour(C.bots[r]); }
      for (const r of ROLES) { const b = C.bots[r]; askStep(C.ex, b, t, b.crypto < dayCostAll(b)); }
      // ТОРГОВЕЦ — ТО ЖЕ ПРАВИЛО (его лоты на биржах колоний раньше не дешевели вовсе — деньги застревали в товаре): денег
      // меньше, чем он потратил на закупки за прошлые сутки, — пол «цена покупки» снимается
      for (const S of stations) { const tr = S.owner; if (C.ex.lots.some(l => l.seller === tr)) askStep(C.ex, tr, t, tr.crypto < Math.max(1, tr.spentPrev || 0)); }
      for (const k of new Set(C.ex.lots.map(l => l.key))) exMatch(C.ex, k, t);
      bidStep(C.ex, t);
      for (const r of order) { decide(C, C.bots[r], t); shipStep(C, C.bots[r], t); }
      adminMilestones(C, t); }
    else for (const r of ROLES) if (C.bots[r].ship.cargo && t >= C.bots[r].ship.busyTill) shipStep(C, C.bots[r], t);
    // ПРИБЫЛЬ КАЖДОГО ТАКТА (слово пользователя: «за сутки долго, думаю каждый такт»): пришло − ушло за такт без вложений
    // в стройку; рост к прошлому такту — расширение (growStep), иначе замирает
    for (const r of ROLES) { const b = C.bots[r]; if (r === 'trader') continue;
      const pr = b.crypto - (b.tickStart == null ? b.crypto : b.tickStart) + (b.capexTick || 0);
      const inc = b.sales + b.minted - (b.incMark || 0); b.incMark = b.sales + b.minted; (b.incHist = b.incHist || []).push(inc); if (b.incHist.length > A.GROW_WIN) b.incHist.shift();
      if (t % A.GROW_WIN === 0) b.inSpent = 0;
      b.capexTick = 0; (b.tickHist = b.tickHist || []).push(pr); if (b.tickHist.length > 2 * A.GROW_WIN) b.tickHist.shift();
      growStep(C, b, t); b.tickStart = b.crypto; }
    if (t % DAY === DAY - 1) {
      for (const r of ROLES) upkeep(C, C.bots[r], t);
      payRent(C, t); for (const r of ROLES) tuneMarkup(C, C.bots[r]); taxDay(C, t); storeRent(C, t); redistribute(C, t); 
      for (const r of ROLES) behindCheck(C, C.bots[r], t);
      for (const r of ROLES) { const b = C.bots[r]; b.sold = {}; b.shipVLast = b.shipVDay || 0; b.shipVDay = 0; shipBooks(C, b, t); }
      hist.push(snapshot(C, t + 1));
    }
  }
  if (t % DAY === DAY - 1) saveDay(t + 1);
}

// ───────── отчёт ─────────

const f0 = v => Math.round(v).toLocaleString('ru-RU');
const f2 = v => (Math.round(v * 100) / 100).toLocaleString('ru-RU');
const LOG0 = console.log, CAP = []; if (NCOLS > 2 || RUN_DIR) console.log = (...x) => CAP.push(x.join(' '));
for (const C of cols) {
  console.log('\n══════ ' + C.name + ' — станция ' + C.station.name + ' ══════');
  const rows = hist.filter(h => h.col === C.name);
  console.log('Сутки | жит. Колониста | деньги всех ботов колонии | оборот биржи | оборот станции | осталось на станции | касса торговца | налоги | роздано Администратором');
  for (const h of rows) console.log(f2(h.day) + ' | ' + h.pop + ' | ' + f0(h.money) + ' | ' + f0(h.turn) + ' | ' + f0(h.stTurn) + ' | ' + f0(h.stLeft) + ' | ' + f0(h.trader) + ' | ' + f0(h.taxes) + ' | ' + f0(h.given));
  console.log('\nЦены на бирже планеты по суткам (база в скобках):');
  const keys = Object.keys(rows[0].prices);
  console.log('товар | база | ' + rows.map(h => 'с' + f2(h.day)).join(' | '));
  for (const k of keys) console.log(k + ' | ' + f0(base(k)) + ' | ' + rows.map(h => f0(h.prices[k])).join(' | '));
  const last = rows[rows.length - 1];
  console.log('\nБоты на конец: кошелёк (старт) | зданий | рабочих | добыто | сделано | продажи | покупки | майнинг | голод (тактов) | выброшено | простой');
  for (const r of ROLES) { const b = last.bots[r];
    console.log(ROLE_NAME[r] + ' | ' + f0(b.crypto) + ' (' + f0(C.bots[r].startCrypto || CRYPTO[r] || 0) + ') | ' + b.bld + ' | ' + b.pop + ' | ' + f0(b.mined) + ' | ' + f0(b.made) + ' | ' + f0(b.sales) + ' | ' + f0(b.spent) + ' | ' + f0(b.minted) + ' | ' + b.hungry + ' | ' + f0(b.waste) + ' | ' + Object.entries(b.idle).map(([k, v]) => k + ' ' + v).join(', ')); }
  console.log('\nПрибыль за сутки (пришло − ушло, без вложений в стройку):');
  for (const r of ROLES) console.log('  ' + ROLE_NAME[r] + ': ' + (C.bots[r].profitHist || []).map(f0).join(' → ') + ' | тактов роста прибыли и расширений: ' + (C.bots[r].grew || 0) + ', замирал тактов: ' + (C.bots[r].frozen || 0));
  console.log('\nЗаметки ботов (последние 6 у каждого):');
  for (const r of ROLES) { const b = C.bots[r]; if (b.notes.length) console.log('  ' + ROLE_NAME[r] + ': ' + (b.notes.length > 6 ? '(ещё ' + (b.notes.length - 6) + ') … ' : '') + b.notes.slice(-6).join('; ')); }
  console.log('\nУчёт предприятий за последние сутки (по факту): товар — выпуск; расходы по видам; доходы по видам; себестоимость единицы полная / переменная; цена заявки на продажу и непродано:');
  for (const r of ROLES) { const b = C.bots[r], d = ledDay(b), lines = new Set([...Object.keys(d.cost), ...Object.keys(d.inc), ...Object.keys(d.out)]); if (!lines.size) continue;
    let tc = 0, ti = 0; const rows2 = [];
    for (const k of lines) { const c = d.cost[k] || {}, i = d.inc[k] || {}, sc = Object.values(c).reduce((a, x) => a + x, 0), si = Object.values(i).reduce((a, x) => a + x, 0); tc += sc; ti += si;
      const fc = factCost(b, k), l = C.ex.lots.find(x => x.seller === b && x.key === k);
      rows2.push('    ' + k + ': выпуск ' + f0(d.out[k] || 0) + '; расход ' + f0(sc) + (sc ? ' (' + Object.entries(c).map(([ty, v]) => ty + ' ' + f0(v)).join(', ') + ')' : '') + '; доход ' + f0(si) + (si ? ' (' + Object.entries(i).map(([ty, v]) => ty + ' ' + f0(v)).join(', ') + ')' : '')
        + (fc ? '; ед. ' + f0(fc.full) + ' / ' + f0(fc.vari) : '') + (l ? '; заявка ' + f0(l.price) + ' × ' + f0(l.qty) : '')); }
    console.log('  ' + ROLE_NAME[r] + ': итого расход ' + f0(tc) + ', доход ' + f0(ti) + ', итог ' + f0(ti - tc)); for (const x of rows2) console.log(x); }
  { const bids = C.ex.bids.filter(x => x.qty >= 1); console.log('Заявки на покупку на конец: ' + (bids.map(x => ROLE_NAME[x.buyer.id] + ' ' + x.key + ' ' + f0(x.qty) + ' по ' + f0(x.price) + ' (предел ' + (isFinite(x.max) ? f0(x.max) : '∞') + ')').join('; ') || 'нет')); }
  console.log('Выброшено сырья: ' + fmtGoods(C.waste));
  { const away = {}; for (const r of ROLES) for (const b of C.bots[r].buildings) if (b.hex && b.hex._body !== C.planetIdx) away[ROLE_NAME[r]] = (away[ROLE_NAME[r]] || 0) + 1;
    console.log('Тел в системе с поверхностью: ' + C.bodies.length + '; зданий на других телах: ' + (fmtGoods(away) || 'нет') + '; добыто кораблями на других телах: ' + (fmtGoods(C.awayMined) || 'нет') + '; рейсов домой: ' + ROLES.reduce((a, r) => a + (C.bots[r].hauls || 0), 0)); }
  console.log('Тактов в нужде (цепочка): ' + (fmtGoods(C.shortT) || 'нет'));
  console.log("Зданий вернулось к работе, доплатив содержание: " + (C.repaid || 0) + "; часов, когда боту нечем было платить аренду при свободных жителях: " + (C.noMoneyRent || 0) + "; аренда рабочего на конец: " + f0(rentP(C)) + " в сутки");
  console.log("Деловое ядро: стоят как убыточные (бото-часы): " + (Object.entries(C.unitsStopped || {}).map(([r, v]) => ROLE_NAME[r] + " " + v).join(", ") || "нет") + "; съёмов кораблём пропущено как убыточные: " + (C.shipIdle || 0) + "; не вложились (не окупится): " + ["farmer", "miner", "energy", "industry", "admin"].map(r => ROLE_NAME[r] + " " + (C.bots[r].noPay || 0)).join(", "));
  console.log("Бюджет Администратора на узкие места: " + (Object.entries(C.bots.admin.aimed || {}).map(([k, v]) => k + " " + f0(v)).join("; ") || "нет") + "; роздано поровну всего: " + f0((C.bots.admin.given || 0) - Object.entries(C.bots.admin.aimed || {}).filter(([k]) => !/рейс|сырьё/.test(k)).reduce((a, [, v]) => a + v, 0)));
  for (const ib of botsOf(C, 'industry')) console.log(ROLE_NAME[ib.id] + ": производств " + ib.buildings.filter(b => b.kind === "prod").length + "; кораблей " + ib.minerShips + "; загрузка по суткам: " + Array.from({ length: Math.round(T / DAY) }, (_, d) => { const x = (ib.loadAll || []).slice(d * DAY, (d + 1) * DAY); return Math.round(x.reduce((a, y) => a + y, 0) / Math.max(1, x.length) * 100) + " %"; }).join(" ") + "; доход за услуги производства: " + f0(ib.jobIncome || 0) + "; доход по заказам с предоплатой: " + f0(ib.orderIncome || 0));
  console.log("Себестоимость сырья к базе (на конец): " + ROLES.filter(r => C.bots[r].rawK).map(r => ROLE_NAME[r] + " " + C.bots[r].rawK.toFixed(2)).join(", "));
  console.log("Вехи Администратора построены: " + (fmtGoods(C.milestones || {}) || "нет") + "; веха сейчас: " + (C.bots.admin.goal ? COL_BUILDING[C.bots.admin.goal.kind].name : "нет") + "; улучшений производства под заказ: " + (C.prodUp || 0) + "; токсичность дома " + Colony.ecology(envCol(C), C.surf).tox.toFixed(0) + ", Q " + Colony.birthEnv(Object.assign(envCol(C), { race: undefined }), C.surf).all.toFixed(3));
  console.log("Отказано в постройке дома (рост куполов ушёл бы в минус): " + (fmtGoods(C.homeRefused || {}) || "нет"));
  console.log("Законсервировано зданий: " + (C.mothN || 0) + "; снесено: " + (C.razeN || 0) + "; кораблей на прикол: " + (C.shipMothN || 0) + ", разобрано: " + (C.shipRazeN || 0));
  console.log("Отстающих (бото-сутки): " + (C.behindN || 0) + "; построено «своё вместо покупного»: " + (C.mobN || 0) + " (" + (fmtGoods(C.mob || {}) || "нет") + ")");
  console.log("Заказов Военного в очереди: " + C.jobs.length + "; заказов с предоплатой: размещено " + f0(C.ordersPlaced || 0) + " шт., выдано " + f0(C.ordersDone || 0));
  { const tr = C.station.owner; console.log("Торговец: кошелёк " + f0(tr.crypto) + " (старт 100 000); рейсов " + (tr.trips || 0) + "; товара в лотах на биржах колоний " + f0(cols.reduce((a, X) => a + X.ex.lots.filter(l => l.seller === tr).reduce((b, l) => b + l.qty * lotPrice(X.ex, l, T - 1), 0), 0)) + "; заданий выставлено " + (C.tasksPosted || 0) + ", выполнено " + (C.tasksDone || 0) + " на " + f0(C.tasksPaid || 0) + "; ввёз в колонию: " + (fmtGoods(tr.inTo[C.name] || {}) || "ничего") + "; вывез на станцию: " + (fmtGoods(tr.outFrom[C.name] || {}) || "ничего") + "; наценка " + Math.round((tr.markup.trade || 0) * 100) + " %; рейсы: " + (tr.tripLog || []).slice(-4).join("; ")); }
  console.log('Кораблей у ботов сверх стартовых: ' + (ROLES.filter(r => C.bots[r].minerShips).map(r => ROLE_NAME[r] + ' ' + C.bots[r].minerShips).join(', ') || 'нет') + '; Военный собрал ' + (C.shipsMade || 0) + ', продал ' + (C.shipsBought || 0) + '; цена компонентами по бирже ' + f0(shipPrice(C, T)));
  console.log('Добыто кораблями: ' + fmtGoods(C.shipMined) + '; голод экипажей (тактов): ' + ROLES.map(r => C.bots[r].crewHungry || 0).reduce((x, y) => x + y, 0));
}
if (process.argv.includes('--dbg')) for (const C of cols) {
  console.log('\n' + C.name + ' — станция, остаток:', RAW.map(k => k + ' ' + C.station.ex.lots.filter(l => l.key === k).reduce((a, l) => a + l.qty, 0)).join(', '));
  for (const r of ['farmer', 'miner', 'colonist']) { const b = C.bots[r]; console.log(ROLE_NAME[r], 'склад:', fmtGoods(Object.fromEntries(Object.entries(b.stock).filter(([k, v]) => v > 1))), '| хочет строить:', b.wantBuild || '-', '| заметки:', b.notes.slice(-4).join('; ')); }
}
if (process.argv.includes('--buys')) for (const C of cols) for (const r of ROLES) { const b = C.bots[r]; console.log(C.name, ROLE_NAME[r], 'покупки 1-х суток:', fmtGoods(b.byKey1 || {}), '| всего:', fmtGoods(b.byKey || {})); }
if (process.argv.includes('--mil')) for (const C of cols) { const b = C.bots.military; console.log(C.name, 'Военный склад:', fmtGoods(Object.fromEntries(Object.entries(b.stock).filter(([k, v]) => v > 0.5))), '| в заказе:', fmtGoods(b.jobLeft || {}), '| заказы в очереди:', C.jobs.length, '| не хватает сырья:', fmtGoods(shipRawLack(b)), '| сельё продано по ключам:', fmtGoods(b.sold)); console.log('сырьё на 1 struct1:', JSON.stringify(G.rawPerComp('struct', 1)), 'compute1:', JSON.stringify(G.rawPerComp('compute', 1)), 'equip1:', JSON.stringify(G.rawPerComp('equip', 1))); }
console.log = LOG0;
// ───────── ПОЛНЫЙ ОТЧЁТ (слово пользователя: «полный отчёт; процент распределения денег по видам NPC; сколько кораблей и построек
// у каждого вида NPC; его оборот в крипте и сделках (количество)»; общие показатели — «было → стало», без разбивки по колониям)
const dayN = Math.round((T0 + DAYS * DAY) / DAY), dd = String(dayN).padStart(2, '0'), OUT = [], say = x => OUT.push(x);
const KIND = { admin: 'Администратор', colonist: 'Колонист', farmer: 'Фермер', miner: 'Шахтёр', energy: 'Майнер', industry: 'Промышленник', military: 'Военный', trader: 'Торговец' };
const allBots = () => { const L = []; for (const C of cols) for (const r of ROLES) L.push(C.bots[r]); for (const S of stations) L.push(S.owner); return L; };
const h0 = hist.filter(h => h.day === 1), hN = hist.filter(h => h.day === dayN);
const sum = (rows, f) => rows.reduce((a, h) => a + f(h), 0);
say('ПОЛНЫЙ ОТЧЁТ — рыночная модель (ветка market): колоний ' + cols.length + ', сутки ' + dayN + ', галактика ' + GSEED + (RUN_DIR ? ', сохранения: ' + path.relative(ROOT, RUN_DIR) : ''));
say('Колонии: ' + cols.map(C => C.name).join(', '));
say('');
say('Общие показатели | сутки 1 | сутки ' + dayN);
const alive = rows => rows.filter(h => h.pop > 0).length;
say('живых колоний | ' + alive(h0) + ' из ' + cols.length + ' | ' + alive(hN) + ' из ' + cols.length);
say('жителей у Колонистов | ' + f0(sum(h0, h => h.pop)) + ' | ' + f0(sum(hN, h => h.pop)));
say('деньги всех ботов колоний | ' + f0(sum(h0, h => h.money)) + ' | ' + f0(sum(hN, h => h.money)));
say('касса торговцев | ' + f0(sum(h0, h => h.trader)) + ' | ' + f0(sum(hN, h => h.trader)));
say('оборот бирж планет (с начала) | ' + f0(sum(h0, h => h.turn)) + ' | ' + f0(sum(hN, h => h.turn)));
say('оборот бирж станций (с начала) | ' + f0(sum(h0, h => h.stTurn)) + ' | ' + f0(sum(hN, h => h.stTurn)));
say('налоги собрано (с начала) | ' + f0(sum(h0, h => h.taxes)) + ' | ' + f0(sum(hN, h => h.taxes)));
say('роздано Администраторами (с начала) | ' + f0(sum(h0, h => h.given)) + ' | ' + f0(sum(hN, h => h.given)));
say('зданий у ботов | ' + f0(sum(h0, h => ROLES.reduce((a, r) => a + h.bots[r].bld, 0))) + ' | ' + f0(sum(hN, h => ROLES.reduce((a, r) => a + h.bots[r].bld, 0))));
{ const dead = cols.filter(C => botsOf(C, 'colonist').reduce((a, c) => a + c.pop, 0) === 0);
  say('погибшие колонии на конец: ' + (dead.map(C => C.name + ' (последние жители — сутки ' + (hist.filter(h => h.col === C.name && h.pop > 0).map(h => h.day).pop() || 0) + ')').join(', ') || 'нет')); }
say('очистных построено: ' + cols.reduce((a, C) => a + ((C.milestones || {}).eco || 0), 0) + '; улучшений производства под заказ: ' + cols.reduce((a, C) => a + (C.prodUp || 0), 0)
  + '; законсервировано зданий: ' + cols.reduce((a, C) => a + (C.mothN || 0), 0) + ', снесено: ' + cols.reduce((a, C) => a + (C.razeN || 0), 0));
{ const w = {}; for (const C of cols) for (const k in C.waste || {}) w[k] = (w[k] || 0) + C.waste[k]; say('выброшено сырья: ' + (fmtGoods(Object.fromEntries(Object.entries(w).map(([k, v]) => [k, Math.round(v)]))) || 'нет')); }
say('');
say('По видам NPC (все колонии и станции; у удвоенных ролей — оба бота вместе):');
say('вид | ботов | доля денег на старте | доля денег на конец | денег на конец | кораблей (на приколе) | построек | оборот на биржах, крипта | сделок на биржах | договоры (аренда, заказы, подряды), крипта | договоров');
{ const g = {}; let m0 = 0, m1 = 0;
  for (const b of allBots()) { const k = b.role, x = g[k] = g[k] || { n: 0, c0: 0, c1: 0, ships: 0, moth: 0, bld: 0, dV: 0, dN: 0, cV: 0, cN: 0 };
    x.n++; x.c0 += b.startCrypto || (b.role === 'trader' ? 100000 : CRYPTO[b.role] || 0); x.c1 += b.crypto;
    x.ships += 1 + (b.minerShips || 0) + (b.role === 'admin' ? milShips(b) : 0); x.moth += (b.fleet || []).filter(f => f.moth).length; x.bld += b.buildings.length;
    x.dV += b.dealV || 0; x.dN += b.dealN || 0; x.cV += b.ctrV || 0; x.cN += b.ctrN || 0; }
  for (const k in g) { m0 += g[k].c0; m1 += g[k].c1; }
  const pc = (v, t) => (t > 0 ? (100 * v / t).toFixed(1) : '0') + ' %';
  for (const k of Object.keys(KIND).filter(k => g[k])) { const x = g[k];
    say(KIND[k] + ' | ' + x.n + ' | ' + pc(x.c0, m0) + ' | ' + pc(x.c1, m1) + ' | ' + f0(x.c1) + ' | ' + x.ships + ' (' + x.moth + ') | ' + x.bld + ' | ' + f0(x.dV) + ' | ' + f0(x.dN) + ' | ' + f0(x.cV) + ' | ' + f0(x.cN)); }
  say('всего | ' + Object.values(g).reduce((a, x) => a + x.n, 0) + ' | 100 % | 100 % | ' + f0(m1) + ' | ' + Object.values(g).reduce((a, x) => a + x.ships, 0) + ' | ' + Object.values(g).reduce((a, x) => a + x.bld, 0)
    + ' | — | ' + f0(Object.values(g).reduce((a, x) => a + x.dN, 0) / 2) + ' сделок (каждая у двух сторон) | — | —'); }
{ const rates = {}; for (const C of cols) for (const r in (C.bots.admin.taxRate || {})) rates[r] = Math.max(rates[r] || 0, C.bots.admin.taxRate[r]);
  say('налог с прибыли выше обычного ' + Math.round(A.TAX * 100) + ' % (наибольший по колониям): ' + (Object.keys(rates).filter(r => rates[r] > A.TAX).map(r => KIND[r] + ' ' + Math.round(rates[r] * 100) + ' %').join(', ') || 'нет'));
  const ster = cols.reduce((a, C) => a + (C.bots.admin.taxes || 0), 0), kept = cols.reduce((a, C) => a + (C.bots.admin.rushN || 0), 0);
  say('изъято налогом сверх обычного: ' + f0(cols.reduce((a, C) => a + (C.bots.admin.burned || 0), 0)) + '; намайнено крипты: ' + f0(cols.reduce((a, C) => a + Object.values(C.bots).reduce((q, b) => q + (b.minted || 0), 0), 0)));
  say('надбавок за срочность вех: ' + f0(kept) + '; кораблей охраны и обороны (у Администраторов): ' + cols.reduce((a, C) => a + milShips(C.bots.admin), 0) + ', планетарных батарей: ' + cols.reduce((a, C) => a + defOf(C.bots.admin).battery, 0));
  say('токсичность дома (по живым колониям): ' + cols.map(C => Math.round(Colony.ecology(envCol(C), C.surf).tox)).join(', ') + ' при норме ' + A.TOX_NORM); }
say('');
say('Средние цены бирж планет (по живым колониям) | база | сутки 1 | сутки ' + dayN);
for (const k of Object.keys((h0[0] || {}).prices || {})) { const av = rows => { const r = rows.filter(h => h.pop > 0 && h.prices[k] > 0); return r.length ? r.reduce((a, h) => a + h.prices[k], 0) / r.length : 0; };
  say(k + ' | ' + f0(base(k)) + ' | ' + f0(av(h0)) + ' | ' + f0(av(hN))); }
say('');
say('Жители по суткам (сумма по колониям) | ' + Array.from({ length: dayN }, (_, i) => i + 1).map(d => 'с' + d + ' ' + f0(sum(hist.filter(h => h.day === d), h => h.pop))).join(' | '));
say('Живых колоний по суткам | ' + Array.from({ length: dayN }, (_, i) => i + 1).map(d => 'с' + d + ' ' + alive(hist.filter(h => h.day === d))).join(' | '));
console.log(OUT.join('\n'));
if (RUN_DIR) { fs.mkdirSync(RUN_DIR, { recursive: true }); fs.writeFileSync(path.join(RUN_DIR, 'отчёт-d' + dd + '.txt'), OUT.join('\n') + '\n'); fs.writeFileSync(path.join(RUN_DIR, 'колонии-d' + dd + '.txt'), CAP.join('\n') + '\n'); }
else if (CAP.length) console.log('\n' + CAP.join('\n'));

