// ПРОВЕРКА КОЛОНИЙ NPC (ТЗ §8.32): двенадцать чужих колоний живут в мире вместе с игроком, и когда
// какая-то гибнет, на её место заводится новая на случайной звезде — так их всегда двенадцать.
//
// Инструмент НИЧЕГО НЕ ПОДБИРАЕТ и не записывает: он гоняет настоящий код игры (js/data.js,
// js/gen.js, js/galaxy-gen.js, js/surface.js, js/ships.js, js/components.js, js/colony.js, js/npc.js)
// и печатает, что из него выходит. Своего у него только ЗАГЛУШКА World — в node нет браузерного
// хранилища, а Npc обращается к миру через него.
//
// Запуск:  node tools/npc.js
//          node tools/npc.js --days=14 --seed=1
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

const arg = (k, d) => {
  const a = process.argv.find(s => s.startsWith('--' + k + '='));
  return a ? a.slice(k.length + 3) : d;
};
const DAYS = +arg('days', 14);
const SEED = +arg('seed', 1);

// Браузерных глобалей в node нет, а js/world.js на них стоит: даём пустые — хранилище в памяти,
// адресная строка без параметров. Так в проверке работает НАСТОЯЩИЙ World, а не его пересказ.
let store = {};
const ctx = { Math, console, JSON, Date, URLSearchParams,
  location: { search: '' },
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; },
  } };
vm.createContext(ctx);
for (const f of ['js/data.js', 'js/gen.js', 'js/galaxy-gen.js', 'js/hexsphere.js', 'js/surface.js', 'js/ships.js',
                 'js/store.js', 'js/components.js', 'js/parts-preset.js', 'js/world.js', 'js/colony.js', 'js/routes.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var '), ctx, { filename: f });

// ---------- МИР ----------
// World настоящий (js/world.js): хранилище в памяти, галактика из seed. Задаём только seed и
// стартовую звезду игрока — её Npc исключает из посева.
// Таблица компонентов и цены — те же файлы, что читает экран (js/planet-ui.js): без них вместимость
// склада остаётся запасной (2 000 на здание), привезённое не влезает и колония голодает на ровном
// месте. Проверка должна стоять в тех же условиях, что игра.
const tbl = ctx.loadParts(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/parts.json'), 'utf8')));
ctx.Colony.setHoldUnit(ctx.partParam(tbl, 'cargo', 'capSolid', 1) + ctx.partParam(tbl, 'cargo', 'capGas', 1));
ctx.Colony.setMasses(tbl);
const pricesFile = path.join(ROOT, 'data/prices.json');
if (fs.existsSync(pricesFile)) ctx.Colony.setPrices(JSON.parse(fs.readFileSync(pricesFile, 'utf8')));

ctx.localStorage.setItem('ouro.v3', JSON.stringify({ seed: SEED }));
const World = ctx.World;
const gal = World.galaxy();
const npcList = () => World.npcList();

vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/npc.js'), 'utf8').replace(/^const /gm, 'var '),
  ctx, { filename: 'js/npc.js' });

// Поверхности пересоздаются из seed и кэшируются — как в js/heartbeat.js.
const cache = {};
function surfaceOf(star, planet) {
  const k = star + ':' + planet;
  if (cache[k] !== undefined) return cache[k];
  const st = gal.stars[star]; if (!st) return (cache[k] = null);
  const p = ctx.generateSystem(st).planets[planet];
  return (cache[k] = p ? ctx.generateSurface(p, st) : null);
}

const TICK = ctx.COL.TICK_MS;
const DAY = ctx.COL.DAY_TICKS;
const pad = (s, n) => String(s).padEnd(n), padl = (s, n) => String(s).padStart(n);
const f = x => Math.round(x).toLocaleString('ru-RU');

console.log('КОЛОНИИ NPC (ТЗ §8.32): ' + ctx.NPC_COLONIES + ' колоний, ' + DAYS +
  ' суток, галактика #' + SEED + '.');
console.log('Экономика у них общая с игроком (js/colony.js): тот же стартовый набор, та же автостройка.');

let now = Date.now();
ctx.Npc.refill(now, surfaceOf);
console.log('\nПОСЕВ: ' + npcList().length + ' колоний на звёздах ' +
  npcList().map(e => gal.stars[e.star].name).join(', '));

console.log('\nПО СУТКАМ');
console.log(pad('сутки', 8) + padl('живых', 8) + padl('погибло', 10) + padl('посеяно', 10) +
  padl('жителей', 10) + padl('зданий', 9) + padl('крипты', 12));
let diedAll = 0, bornAll = 0;
for (let d = 1; d <= DAYS; d++) {
  now += DAY * TICK;
  const r = ctx.Npc.beat(tbl, surfaceOf, now);
  diedAll += r.died; bornAll += r.born;
  const list = npcList();
  const pop = list.reduce((a, e) => a + e.col.pop, 0);
  const bld = list.reduce((a, e) => a + ctx.Colony.live(e.col).length, 0);
  const cry = list.reduce((a, e) => a + (e.col.crypto || 0), 0);
  console.log(pad(d, 8) + padl(r.alive, 8) + padl(r.died, 10) + padl(r.born, 10) +
    padl(f(pop), 10) + padl(f(bld), 9) + padl(f(cry), 12));
}

console.log('\nИТОГ за ' + DAYS + ' суток: погибло ' + diedAll + ', посеяно заново ' + bornAll +
  ', в мире сейчас ' + npcList().length + ' из ' + ctx.NPC_COLONIES + '.');
const old = npcList().filter(e => e.col.pop > 0);
console.log('Колоний с живым населением: ' + old.length + ' из ' + npcList().length + '.');
console.log('\nСамые развитые:');
for (const e of npcList().slice().sort((a, b) =>
    ctx.Colony.live(b.col).length - ctx.Colony.live(a.col).length).slice(0, 5))
  console.log('  ' + pad(gal.stars[e.star].name, 18) + padl(e.col.pop + ' жит.', 10) +
    padl(ctx.Colony.live(e.col).length + ' зданий', 12) + padl(f(e.col.crypto) + ' крипты', 16));
