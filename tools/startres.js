// СРЕДНЕЕ СЫРЬЁ НА ГЕКС, ГДЕ ОНО ЕСТЬ — пояс жизни и стартовая система (ТЗ §5.3.1).
// Основание для цен строительства.
//
// СРЕДНЕЕ БЕРЁТСЯ ТОЛЬКО ПО ГЕКСАМ С ЭТИМ СЫРЬЁМ (решение пользователя 2026-12-06), а не по всем
// гексам выборки: это добыча за такт с гекса, на который колония ПОСТАВИТ шахту, а шахту ставят на
// гекс с ресурсом. Среднее по всем гексам размывало бы числа долей пустых гексов и отвечало на другой
// вопрос — «сколько даст случайный гекс». Доля гексов с сырьём печатается отдельной таблицей: она
// говорит, сколько таких гексов вообще есть, то есть сколько шахт колония сможет поставить.
//
// Выборки (все — галактика #1):
//   1) планета ПОЯСА ЖИЗНИ (p.habitable: скалистая, 0,8 < d < 1,4) — по всей галактике, для сравнения;
//   2) СТАРТОВАЯ ПЛАНЕТА — планета пояса жизни в системах ЗОНЫ СПАВНА (условие world.js startStarId:
//      жёлтая звезда, зона 1, край галактики, есть обитаемая планета с жизнью, годная для посадки);
//   3) СИСТЕМА ЦЕЛИКОМ — все планеты систем зоны спавна.
// Своих чисел у инструмента нет — только счёт по тому, что выдал генератор.
// Запуск: node tools/startres.js            (~3 с)
const { load } = require('./lib.js');

const ctx = load();
const t0 = Date.now();
const KEYS = ctx.RESOURCES.map(r => r.key);
const blank = () => ({ n: 0, hexes: 0, with: Object.fromEntries(KEYS.map(k => [k, 0])),
  sum: Object.fromEntries(KEYS.map(k => [k, 0])), max: Object.fromEntries(KEYS.map(k => [k, 0])),
  has: Object.fromEntries(KEYS.map(k => [k, 0])) });

function addPlanet(acc, surf) {
  acc.n++; acc.hexes += surf.hexes.length;
  const per = {};
  for (const h of surf.hexes) for (const k in h.res) {
    if (!(k in acc.sum)) continue;
    acc.with[k]++; acc.sum[k] += h.res[k]; per[k] = 1;
    if (h.res[k] > acc.max[k]) acc.max[k] = h.res[k];
  }
  for (const k in per) acc.has[k]++;
}

const beltGal = blank();      // 1. пояс жизни, вся галактика
const startPl = blank();      // 2. стартовая планета
const sysAll = blank();       // 3. система целиком
const sysEach = [];           // по каждой системе — для разброса
const startEach = [];         // стартовая планета каждой системы — для рецептов

const stars = ctx.generateGalaxy(1).stars;
// Пул как в world.js startStarId: жёлтые зоны 1, самые дальние от центра, первые 400.
const pool = stars.filter(st => st.type.key === 'yellow' && st.zone === 1)
  .sort((x, y) => (y.x * y.x + y.y * y.y) - (x.x * x.x + x.y * x.y)).slice(0, 400);
const poolIds = new Set(pool.map(st => st.id));
let startStar = null, startSys = null;

for (const star of stars) {
  const sys = ctx.generateSystem(star);
  const spawn = poolIds.has(star.id) &&
    sys.planets.some(p => p.habitable && ctx.PLANET_TYPES[p.type].landable && p.life !== 'none');
  for (const p of sys.planets) {
    if (!p.habitable && !spawn) continue;              // лишние поверхности не считаем
    const surf = ctx.generateSurface(p, star);
    if (p.habitable) addPlanet(beltGal, surf);
    if (!spawn) continue;
    addPlanet(sysAll, surf);
    if (p.habitable && ctx.PLANET_TYPES[p.type].landable && p.life !== 'none') {
      addPlanet(startPl, surf);
      const a = blank(); addPlanet(a, surf); startEach.push({ star, pl: a });
    }
  }
  if (!spawn) continue;
  if (!startStar) { startStar = star; startSys = sys; }
  const one = blank();
  for (const p of sys.planets) addPlanet(one, ctx.generateSurface(p, star));
  sysEach.push({ star, one });
}

const f = (x, d = 1) => x.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
const pad = (s, n) => String(s).padEnd(n), padl = (s, n) => String(s).padStart(n);
// Среднее ТОЛЬКО по гексам, где сырьё есть; null — таких гексов нет вовсе.
const avg = (acc, k) => acc.with[k] ? acc.sum[k] / acc.with[k] : null;
const show = (v, d = 1) => v === null ? '—' : f(v, d);

console.log('ГАЛАКТИКА #1, ' + stars.length + ' звёзд. СРЕДНЕЕ НА ГЕКС, ГДЕ СЫРЬЁ ЕСТЬ (= добыча за такт');
console.log('с гекса под шахтой, COL.MINE_K = 1). Гексы без этого сырья в среднее НЕ входят.');
console.log('');
console.log('Выборки: пояс жизни по галактике — ' + beltGal.n + ' планет / ' + beltGal.hexes + ' гексов;');
console.log('  стартовая планета ' + startPl.n + ' / ' + startPl.hexes + ' гексов; система целиком ' +
  sysAll.n + ' планет / ' + sysAll.hexes + ' гексов (' + sysEach.length + ' систем).');
console.log('');

console.log('СРЕДНЕЕ НА ГЕКСЕ С ЭТИМ СЫРЬЁМ:');
console.log(pad('сырьё', 13) + padl('пояс жизни', 14) + padl('СТАРТОВАЯ', 13) + padl('СИСТЕМА', 13) +
  padl('макс на гексе', 15));
console.log(pad('', 13) + padl('вся галактика', 14) + padl('ПЛАНЕТА', 13) + padl('ЦЕЛИКОМ', 13) +
  padl('в системе', 15));
for (const r of ctx.RESOURCES) {
  const k = r.key;
  console.log(pad(r.name, 13) + padl(show(avg(beltGal, k)), 14) + padl(show(avg(startPl, k)), 13) +
    padl(show(avg(sysAll, k)), 13) + padl(sysAll.max[k] || '—', 15));
}

console.log('');
console.log('НА КАКОЙ ДОЛЕ ПЛАНЕТ ЭТО СЫРЬЁ ЕСТЬ ХОТЬ НА ОДНОМ ГЕКСЕ — насколько оно редкое:');
console.log(pad('сырьё', 13) + padl('пояс жизни', 14) + padl('СТАРТОВАЯ', 13) + padl('СИСТЕМА', 13) +
  padl('систем', 13));
console.log(pad('', 13) + padl('вся галактика', 14) + padl('ПЛАНЕТА', 13) + padl('любая план.', 13) +
  padl('зоны спавна', 13));
for (const r of ctx.RESOURCES) {
  const k = r.key;
  const part = acc => f(100 * acc.has[k] / Math.max(1, acc.n), 1) + ' %';
  const inSys = sysEach.filter(x => x.one.with[k] > 0).length;
  console.log(pad(r.name, 13) + padl(part(beltGal), 14) + padl(part(startPl), 13) + padl(part(sysAll), 13) +
    padl(f(100 * inSys / Math.max(1, sysEach.length), 1) + ' %', 13));
}

console.log('');
console.log('СКОЛЬКО ТАКИХ ГЕКСОВ (доля гексов выборки) — сколько шахт можно поставить:');
console.log(pad('сырьё', 13) + padl('пояс жизни', 14) + padl('СТАРТОВАЯ', 13) + padl('СИСТЕМА', 13) +
  padl('гексов с ним', 14));
console.log(pad('', 13) + padl('вся галактика', 14) + padl('ПЛАНЕТА', 13) + padl('ЦЕЛИКОМ', 13) +
  padl('на планету', 14));
for (const r of ctx.RESOURCES) {
  const k = r.key;
  const part = acc => f(100 * acc.with[k] / Math.max(1, acc.hexes), 1) + ' %';
  const onPl = startPl.has[k] ? startPl.with[k] / startPl.has[k] : 0;   // на планете, ГДЕ оно есть
  console.log(pad(r.name, 13) + padl(part(beltGal), 14) + padl(part(startPl), 13) + padl(part(sysAll), 13) +
    padl(onPl ? f(onPl, 1) : '—', 14));
}
console.log('«гексов с ним на планету» — на СТАРТОВОЙ планете, ГДЕ сырьё есть, из ' +
  f(startPl.hexes / Math.max(1, startPl.n)) + ' её гексов.');

// Разброс по стартовым системам. Системы, где сырья нет, из медианы ИСКЛЮЧЕНЫ: среднего по пустому
// множеству не существует, а ноль занизил бы медиану и смешал «нет вовсе» с «мало».
const med = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
console.log('');
console.log('РАЗБРОС ПО ' + sysEach.length + ' СТАРТОВЫМ СИСТЕМАМ (среднее на гексе с сырьём, система целиком).');
console.log('Системы без этого сырья в медиану и разброс не входят — их число в последнем столбце:');
console.log(pad('сырьё', 13) + padl('медиана', 10) + padl('мин', 9) + padl('макс', 9) + padl('систем с ним', 14));
for (const r of ctx.RESOURCES) {
  const v = sysEach.map(s => avg(s.one, r.key)).filter(x => x !== null);
  console.log(pad(r.name, 13) + padl(show(med(v)), 10) +
    padl(v.length ? f(Math.min.apply(null, v)) : '—', 9) +
    padl(v.length ? f(Math.max.apply(null, v)) : '—', 9) +
    padl(v.length + ' / ' + sysEach.length, 14));
}

// КОМПОНЕНТЫ 1 УРОВНЯ: что колония может сделать из того, что есть рядом. Рецепты — data.js COMPONENTS,
// первый уровень (c.from[0]). Отдельно по СТАРТОВОЙ ПЛАНЕТЕ (колония стоит на одной планете) и по
// СИСТЕМЕ (сырьё можно привезти авторейсом, ТЗ §8.20).
const L1 = ctx.COMPONENTS.map(c => ({ name: c.name, need: c.from[0] }));
const nameOf = k => (ctx.RESOURCES.find(r => r.key === k) || { name: k }).name;
console.log("");
console.log("КОМПОНЕНТЫ 1 УРОВНЯ: в какой доле стартовых систем сырьё рецепта есть на месте:");
console.log(pad("компонент", 30) + pad("рецепт", 24) + padl("на планете", 13) + padl("в системе", 13));
const plOk = [], sysOk = [];
for (const c of L1) {
  const onPl = startEach.filter(e => c.need.every(k => e.pl.with[k] > 0)).length;
  const onSys = sysEach.filter(e => c.need.every(k => e.one.with[k] > 0)).length;
  plOk.push(onPl); sysOk.push(onSys);
  console.log(pad(c.name, 30) + pad(c.need.map(nameOf).join(" + "), 24) +
    padl(f(100 * onPl / sysEach.length, 0) + " %", 13) + padl(f(100 * onSys / sysEach.length, 0) + " %", 13));
}
const allPl = startEach.filter(e => L1.every(c => c.need.every(k => e.pl.with[k] > 0))).length;
const allSys = sysEach.filter(e => L1.every(c => c.need.every(k => e.one.with[k] > 0))).length;
console.log("ВСЕ ШЕСТЬ: на стартовой планете " + allPl + " из " + sysEach.length +
  " (" + f(100 * allPl / sysEach.length, 0) + " %), в системе " + allSys + " из " + sysEach.length +
  " (" + f(100 * allSys / sysEach.length, 0) + " %).");
// Фактическая стартовая система этой галактики (seed по умолчанию = 1).
if (startStar) {
  const one = sysEach.find(s => s.star.id === startStar.id).one;
  console.log('');
  console.log('ФАКТИЧЕСКАЯ СТАРТОВАЯ СИСТЕМА галактики #1: ' + startStar.name + ' (id ' + startStar.id +
    ', зона ' + startStar.zone + ').');
  console.log('Среднее на гексе с сырьём, в скобках — на скольких гексах планеты оно есть:');
  console.log(pad('планета', 14) + pad('тип', 12) + pad('жизнь', 8) + padl('гексов', 7) + '  ' +
    ctx.RESOURCES.slice(0, 5).map(r => padl(r.name.slice(0, 8), 14)).join(''));
  const row = (name, type, life, a) => console.log(pad(name, 14) + pad(type, 12) + pad(life, 8) +
    padl(a.hexes, 7) + '  ' + ctx.RESOURCES.slice(0, 5).map(r =>
      padl(a.with[r.key] ? show(avg(a, r.key)) + ' (' + a.with[r.key] + ')' : '—', 14)).join(''));
  for (const p of startSys.planets) {
    const a = blank(); addPlanet(a, ctx.generateSurface(p, startStar));
    row(p.name, ctx.PLANET_TYPES[p.type].name + (p.habitable ? '*' : ''), p.life, a);
  }
  row('ВСЯ СИСТЕМА', '', '', one);
  console.log('* — в поясе жизни. У этой галактики криолёда, осмирида и родия в системе нет ни на одном гексе.');
}
console.log('');
console.log('(' + ((Date.now() - t0) / 1000).toFixed(1) + ' с)');
