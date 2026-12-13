// ЦЕНЫ ЗДАНИЙ ИЗ РЕДКОСТИ СЫРЬЯ (ТЗ §8.7, решения пользователя 2026-12-06).
//
// Цепочка, которую задал пользователь:
//   1. относительная стоимость СЫРЬЯ — по его редкости в галактике, в ТОКЕНАХ криптофермы;
//   2. стоимость КОМПОНЕНТА — из его рецепта (data.js COMPONENTS), с учётом выхода партии;
//   3. средняя цена ЗДАНИЙ 1 УРОВНЯ (их цену в сырье пользователь задал) — это «единица»;
//   4. цена остальных зданий = множитель пользователя × эта единица, и раскладывается
//      ПО КОМПОНЕНТАМ: 2 вида у зданий из компонентов 1 ур., 3 вида — 2 ур., 4 вида — 3 ур.
//      Сырьё в цене не участвует: оно уже внутри компонентов.
//
// ШКАЛА ЦЕН СЫРЬЯ — СТЕПЕННАЯ, ЦЕЛЫМИ ЧИСЛАМИ, РАЗЛЁТ 1:100 (решения пользователя 2026-12-06:
// «Округляй до целых», «Что снизить разлет», «возьми шкалу помягче чтоб разница была примерно
// 1 к 100 от дешевого к дорогому»).
//   цена = K × (запас водорода ÷ запас этого сырья) ^ p, округлённо до целого.
//
// Почему не прямая пропорция и не чистый логарифм — обе крайности пробовали:
//   p = 1 (прямая 1/запас): разлёт ×9 736. Любая вещь с родием дороже всего остального разом.
//   логарифм: разлёт ×13. Сжал и разницу между УРОВНЯМИ компонентов — третий уровень выходил
//             всего втрое дороже первого, и лестница цен зданий ×2…×500 рассыпалась.
// Степенная шкала — середина: порядок «кого меньше, тот дороже» сохраняется, а разлёт задаётся
// одним числом SPREAD. p НЕ назначается руками, а выводится из него: p = ln(SPREAD) / ln(макс
// отношение запасов). Поменяется генерация сырья — p пересчитается сам, разлёт останется 1:100.
//
// ЯКОРЬ: БАТАРЕЯ 1 УРОВНЯ СТОИТ 200 КРИПТЫ. Криптоферма 1 уровня жжёт 100 энергии за 100 крипты, батарея держит
// 200 энергии (сжигание — число пользователя 2026-12-09), значит батарея стоит ровно столько, сколько приносит.
// Единица — крипта, других денег нет (2026-12-13). Её состав —
// 8 воды + 2 водорода, из этого и находится K. Иначе шкала висела бы в воздухе.
//
// ЦЕНЫ ЗДАНИЙ ЗАДАЛ ПОЛЬЗОВАТЕЛЬ ВРУЧНУЮ (2026-12-06) и лежат они в data/prices.json —
// инструмент их ЧИТАЕТ и проверяет, во сколько раз здание вышло дороже средней цены зданий
// 1 уровня, а НЕ назначает. Перебивать ввод пользователя расчётом нельзя (CLAUDE.md).
// Ключ --propose печатает, что предложил бы расчёт при долях из PLAN, ничего не записывая.
//
// Запуск: node tools/buildprice.js             (~10 с, считает запас сырья по галактике #1)
//         node tools/buildprice.js --propose    — показать расчётный вариант рядом с вашим
const fs = require('fs');
const path = require('path');
const { ROOT, load } = require('./lib.js');

const ctx = load();
const PROPOSE = process.argv.includes('--propose');
const WRITE_VALUES = process.argv.includes('--write-values');
const SCALE = process.argv.includes('--scale');
const UPG = process.argv.includes('--upgrades');

// ---------- 1. РЕДКОСТЬ → ЦЕНА СЫРЬЯ В ТОКЕНАХ ----------
// Запас = сколько всего этого сырья добывается за такт со ВСЕХ гексов галактики. Чем меньше — дороже.
const stock = Object.fromEntries(ctx.RESOURCES.map(r => [r.key, 0]));
for (const star of ctx.generateGalaxy(1).stars)
  for (const p of ctx.generateSystem(star).planets)
    for (const h of ctx.generateSurface(p, star).hexes)
      for (const k in h.res) if (k in stock) stock[k] += h.res[k];

// АНТИМАТЕРИИ НА ПЛАНЕТАХ НЕТ (§5.2 — только аномальные зоны космоса), поэтому из замера её цена
// не выводится. ДОПУЩЕНИЕ: вдесятеро реже родия — самого редкого, что на планетах встречается.
const AM_RARER = 10;
const rel = {};
for (const k in stock) rel[k] = stock[k] / stock.hydrogen;
rel.antimatter = rel.rhodium / AM_RARER;

const SPREAD = 100;                            // во сколько раз самое дорогое дороже самого дешёвого
const ratio = k => 1 / rel[k];                 // во сколько раз реже водорода
const maxRatio = Math.max(...ctx.RESOURCES.map(r => ratio(r.key)));
const p = Math.log(SPREAD) / Math.log(maxRatio);
const bat1 = ctx.compMix('energy', 1);
let denom = 0;
for (const k in bat1) denom += bat1[k] * Math.pow(ratio(k), p);
const ANCHOR = 200;                            // батарея 1 ур.: 200 энергии × 1 крипта за энергию (майнинг-ферма)
const K = ANCHOR / denom;                      // якорь: батарея 1 ур. = 200 крипты
const price = {};
for (const k in rel) price[k] = Math.max(1, Math.round(K * Math.pow(ratio(k), p)));

// ---------- 2. СТОИМОСТЬ КОМПОНЕНТА ----------
// Партия стоит сумму состава, а даёт compOut штук — значит штука стоит сумму, делённую на выход.
const isRaw = k => ctx.RESOURCES.some(r => r.key === k);
const compVal = {};
function valueOf(key, tier) {
  const id = key + tier;
  if (compVal[id] != null) return compVal[id];
  const mix = ctx.compMix(key, tier), out = ctx.compOut(key, tier);
  let v = 0;
  for (const k in mix) v += mix[k] * (isRaw(k) ? price[k] : valueOf(k.slice(0, -1), +k.slice(-1)));
  return (compVal[id] = v / out);
}
for (const c of ctx.COMPONENTS) for (const t of [1, 2, 3]) valueOf(c.key, t);

// ---------- 3. ЕДИНИЦА: СРЕДНЯЯ ЦЕНА ЗДАНИЙ 1 УРОВНЯ ----------
// Их цену в сырье задал пользователь — она лежит в data/prices.json.
const PRICES = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/prices.json'), 'utf8'));
const BASE = ['mine_s', 'mine_b', 'mine_c', 'mine_e', 'gen', 'dome', 'farm', 'prod'];
const baseCost = {};
for (const k of BASE) {
  const raw = (PRICES.buildings[k] || {}).raw || {};
  baseCost[k] = Object.keys(raw).reduce((a, r) => a + raw[r] * price[r], 0);
}
const UNIT = BASE.reduce((a, k) => a + baseCost[k], 0) / BASE.length;

// ---------- 4. ЗДАНИЯ: МНОЖИТЕЛЬ И СОСТАВ ПО КОМПОНЕНТАМ ----------
// mult — во сколько раз дороже средней цены зданий 1 уровня (числа пользователя 2026-12-06).
// tier — из компонентов какого уровня собирается. mix — какие виды компонентов и в какой доле:
// 2 вида у зданий 1 уровня, 3 — у второго, 4 — у третьего (требование пользователя).
// Сами виды и доли — ДОПУЩЕНИЕ по назначению здания, обоснование в комментарии у каждого.
// ЭНЕРГИЯ И ПИЩА В ЦЕНЕ ЗДАНИЙ НЕ УЧАСТВУЮТ (решения пользователя 2026-12-06: «энергия это
// расходный материал он не может быть компонентом строительства», «Как и пища»). Остаются ЧЕТЫРЕ
// строительных вида — конструктивные, вычислители, оборудование, оружие, — и правило пользователя
// ложится на них точно: 2 вида у зданий из компонентов 1 уровня, 3 — у второго, 4 — у третьего,
// то есть все четыре. Оружие у зданий 3 уровня — защитные системы объекта.
//
// ОБОРУДОВАНИЕ — ЭТО И ИНСТРУМЕНТ (пользователь: «можешь его чаще использовать»), поэтому оно
// стоит почти в каждом здании: станки, оснастка, приборы, снаряжение.
//
// mult — во сколько раз дороже средней цены зданий 1 уровня (числа пользователя 2026-12-06).
// tier — из компонентов какого уровня собирается. mix — виды и их доли: ДОПУЩЕНИЕ по назначению
// здания, обоснование в комментарии у каждого.
const PLAN = [
  // ===== из компонентов 1 уровня, по 2 вида =====
  { key: 'mfarm', mult: 2, tier: 1, mix: { compute: 6, equip: 4 },
    why: 'счётная машина и её обвязка' },
  { key: 'eco', mult: 3, tier: 1, mix: { equip: 7, struct: 3 },
    why: 'фильтры и насосы — сплошной инструмент на каркасе' },
  { key: 'barracks', mult: 5, tier: 1, mix: { weapon: 5, equip: 5 },
    why: 'арсенал и снаряжение солдат' },
  { key: 'station', mult: 8, tier: 1, mix: { struct: 5, equip: 5 },
    why: 'корпус на орбите и его системы' },
  // ===== из компонентов 2 уровня, по 3 вида =====
  { key: 'battery', mult: 10, tier: 2, mix: { weapon: 5, equip: 3, struct: 2 },
    why: 'стволы, приводы наведения, станина' },
  { key: 'port', mult: 20, tier: 2, mix: { equip: 4, struct: 4, compute: 2 },
    why: 'стапель — прежде всего оснастка и инструмент' },
  { key: 'observatory', mult: 30, tier: 2, mix: { compute: 5, equip: 4, struct: 1 },
    why: 'обработка сигнала и точные приборы' },
  { key: 'science', mult: 50, tier: 2, mix: { equip: 4, compute: 4, struct: 2 },
    why: 'лаборатории: приборы и расчёт' },
  // ===== из компонентов 3 уровня, по 4 вида =====
  { key: 'robots', mult: 100, tier: 3, mix: { equip: 4, compute: 3, struct: 2, weapon: 1 },
    why: 'станочный парк, мозг, корпус; оружие — фабрика делает и боевых' },
  { key: 'elevator', mult: 200, tier: 3, mix: { struct: 5, equip: 3, compute: 1, weapon: 1 },
    why: 'трос и противовес держат почти всю массу' },
  // ИСКЛЮЧЕНИЕ: у терраформирования ПИЩА в цене есть (решение пользователя 2026-12-06 —
  // «Для терраформирования пища может быть использована»): оно засевает жизнь, и биоматериал
  // тут не расходник на содержание, а сырьё самой постройки. Оружие ему не нужно.
  { key: 'terraform', mult: 300, tier: 3, mix: { equip: 5, food: 2, struct: 2, compute: 1 },
    why: 'атмосферные машины, посевной материал и управление' },
  { key: 'destroyer', mult: 500, tier: 3, mix: { weapon: 5, equip: 2, struct: 2, compute: 1 },
    why: 'орудие и накопители — всё остальное обслуга' },
];

const f = (x, d = 0) => x.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
const pad = (s, n) => String(s).padEnd(n), padl = (s, n) => String(s).padStart(n);
const NAME = {};
for (const c of ctx.COMPONENTS) NAME[c.key] = c.name.split(' ')[0];

console.log('1. ЦЕНА СЫРЬЯ — СТЕПЕННАЯ ШКАЛА ОТ РЕДКОСТИ, целые токены');
console.log('   цена = ' + K.toFixed(3) + ' × (запас водорода / запас этого) ^ ' + p.toFixed(4) +
  '   (p выведен из разлёта 1:' + SPREAD + ')');
console.log(pad('сырьё', 14) + padl('запас, водород = 1', 20) + padl('во сколько реже', 17) + padl('цена', 8));
for (const r of ctx.RESOURCES)
  console.log(pad(r.name, 14) + padl(rel[r.key].toExponential(3), 20) + padl(f(ratio(r.key), 0), 17) +
    padl(price[r.key], 8) + (r.key === 'antimatter' ? '   ДОПУЩЕНИЕ: вдесятеро реже родия' : ''));
const spread = Math.max(...ctx.RESOURCES.map(r => price[r.key])) / Math.min(...ctx.RESOURCES.map(r => price[r.key]));
console.log('   разлёт самого дорогого к самому дешёвому: ×' + f(spread, 0) +
  '   (цель 1:100; прямая пропорция давала ×9 736, чистый логарифм ×13 — мало)');
console.log('   батарея 1 ур. по этим ценам: ' +
  f(Object.keys(bat1).reduce((a, k) => a + bat1[k] * price[k], 0)) + ' токенов (цель 100)');

console.log('\n2. СТОИМОСТЬ КОМПОНЕНТА (токенов за штуку, с учётом выхода партии)');
console.log(pad('компонент', 18) + padl('1 уровень', 14) + padl('2 уровень', 14) + padl('3 уровень', 14));
for (const c of ctx.COMPONENTS)
  console.log(pad(NAME[c.key], 18) + [1, 2, 3].map(t => padl(f(compVal[c.key + t]), 14)).join(''));

console.log('\n3. ЕДИНИЦА — средняя цена зданий 1 уровня (их цену в сырье задали вы)');
for (const k of BASE) console.log('   ' + pad(k, 9) + padl(f(baseCost[k]), 12) + ' токенов');
console.log('   ' + pad('СРЕДНЯЯ', 9) + padl(f(UNIT), 12) + ' токенов  ← это «×1»');

console.log('\n4. ЦЕНЫ ЗДАНИЙ — ФАКТИЧЕСКИЕ (data/prices.json, задал пользователь)');
console.log(pad('здание', 22) + padl('ур.', 5) + padl('токенов', 14) + padl('×', 8) + padl('цель ×', 8) + '  состав');
for (const P of PLAN) {
  const b = PRICES.buildings[P.key] || {};
  const comp = b.comp || {}, tier = b.compTier || P.tier;
  const tok = Object.keys(comp).reduce((a, m) => a + comp[m] * (compVal[m + tier] || 0), 0);
  console.log(pad(P.key, 22) + padl(tier, 5) + padl(f(tok), 14) + padl(f(tok / UNIT, 1), 8) +
    padl(P.mult, 8) + '  ' + Object.keys(comp).map(m => NAME[m] + ' ' + f(comp[m])).join(', '));
}

console.log('\n   насколько фактическая цена совпала с задуманным множителем:');
for (const P of PLAN) {
  const b = PRICES.buildings[P.key] || {}, comp = b.comp || {}, tier = b.compTier || P.tier;
  const tok = Object.keys(comp).reduce((a, m) => a + comp[m] * (compVal[m + tier] || 0), 0);
  const d = 100 * (tok / UNIT) / P.mult;
  console.log('   ' + pad(P.key, 22) + padl(f(d, 0) + ' %', 8) +
    (d > 130 || d < 70 ? '   ← заметно мимо цели' : '') + '   ' + P.why);
}

if (PROPOSE) {
  console.log('\n5. ЧТО ПРЕДЛОЖИЛ БЫ РАСЧЁТ при долях из PLAN (справочно, НЕ записывается)');
  console.log(pad('здание', 22) + padl('токенов', 14) + '  состав');
  for (const P of PLAN) {
    const budget = P.mult * UNIT;
    const wSum = Object.values(P.mix).reduce((a, b) => a + b, 0);
    const comp = {};
    for (const m in P.mix) comp[m] = Math.max(1, Math.round(budget * P.mix[m] / wSum / compVal[m + P.tier]));
    console.log(pad(P.key, 22) + padl(f(budget), 14) + '  ' +
      Object.keys(comp).map(m => NAME[m] + ' ' + f(comp[m])).join(', '));
  }
}
console.log('\n(ничего не записано: цены зданий ведёт пользователь в data/prices.json)');

if (WRITE_VALUES) {
  // RESOURCE_VALUE в data.js — ЕДИНЫЙ эталон стоимости. Старые двенадцать ресурсов остаются:
  // их читают склады сохранённых колоний. Новые восемь пишутся по логарифмической шкале.
  const dp = path.join(ROOT, 'js/data.js');
  let d0 = fs.readFileSync(dp, 'utf8'), d = d0.replace(/\r\n/g, '\n');
  const from = d.indexOf('const RESOURCE_VALUE = {');
  const to = d.indexOf('};', from) + 2;
  if (from < 0) throw new Error('RESOURCE_VALUE не найден');
  const nw = ctx.RESOURCES.map(r => '  ' + r.key + ': ' + price[r.key] + ',').join('\n');
  const block = 'const RESOURCE_VALUE = {\n' +
    '  // НОВЫЕ 8 — степенная шкала от редкости, разлёт 1:100 (tools/buildprice.js --write-values). Руками не править.\n' +
    nw + '\n' +
    '  // СТАРЫЕ 12 — остаются ради складов сохранённых колоний (формула v2, прежний замер).\n' +
    '  silicates: 20, rareEarth: 75, superdense: 295,\n' +
    '  silicon: 40, niobium: 115, isotopes: 165,\n' +
    '  tritium: 220, microbiota: 145, flora: 280, bitumen: 295,\n};';
  d = d.slice(0, from) + block + d.slice(to);
  fs.writeFileSync(dp, d0.includes('\r\n') ? d.replace(/\n/g, '\r\n') : d);
  console.log('\nRESOURCE_VALUE в js/data.js обновлён по степенной шкале.');
}

// ---------- ДОМНОЖИТЬ СОСТАВЫ ПОД ЗАДУМАННЫЕ МНОЖИТЕЛИ ----------
// Решение пользователя 2026-12-06: «Домножь составы но числа делай округленными до 10 и 100».
// ПРОПОРЦИИ ВИДОВ ВНУТРИ ЗДАНИЯ — ЕГО, их не трогаем: меняется только общее количество, чтобы
// здание вышло во столько раз дороже средней цены зданий 1 уровня, во сколько задумано.
// Нужда в домножении появилась, когда шкалу цен сырья смягчили до разлёта 1:100: компонент
// 3 уровня подешевел с 110 000 до ~2 900 токенов, и прежние штуки перестали добирать до цели.
if (SCALE) {
  const nice = v => v < 10 ? 10 : v < 100 ? Math.round(v / 10) * 10 : Math.round(v / 100) * 100;
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  fs.writeFileSync(path.join(ROOT, 'data/prices.' + stamp + '.bak.json'), JSON.stringify(PRICES, null, 1));
  console.log('\n5. ДОМНОЖЕНИЕ СОСТАВОВ ПОД ЦЕЛЕВЫЕ МНОЖИТЕЛИ (округление до 10 и 100)');
  console.log(pad('здание', 22) + padl('было ×', 9) + padl('коэф.', 8) + padl('стало ×', 9) + '  новый состав');
  for (const P2 of PLAN) {
    const b = PRICES.buildings[P2.key] || (PRICES.buildings[P2.key] = {});
    const comp = b.comp || {}, tier = b.compTier || P2.tier;
    const val = m => compVal[m + tier] || 0;
    const tok0 = Object.keys(comp).reduce((a, m) => a + comp[m] * val(m), 0);
    if (!tok0) continue;
    const k = (P2.mult * UNIT) / tok0;
    const next = {};
    for (const m in comp) next[m] = nice(comp[m] * k);
    const tok1 = Object.keys(next).reduce((a, m) => a + next[m] * val(m), 0);
    b.comp = next;
    console.log(pad(P2.key, 22) + padl(f(tok0 / UNIT, 1), 9) + padl(f(k, 1), 8) + padl(f(tok1 / UNIT, 1), 9) +
      '  ' + Object.keys(next).map(m => NAME[m] + ' ' + f(next[m])).join(', '));
  }
  PRICES.v = 7;
  fs.writeFileSync(path.join(ROOT, 'data/prices.json'), JSON.stringify(PRICES, null, 1));
  console.log('\nЗАПИСАНО в data/prices.json (версия 7), копия прежнего рядом.');
}

// ---------- СТУПЕНИ ЗДАНИЙ ИЗ КОМПОНЕНТОВ 2 УРОВНЯ ----------
// Решение пользователя 2026-12-06: «Улучшение космодрома до 2 уровня — нужны компоненты 2 уровня,
// цена улучшения примерно 50 % стоимости космодрома, и до 3 уровня — 50 % совокупной стоимости
// космодрома 1 уровня + улучшение до 2 уровня, но уже на компонентах третьего. Ту же логику
// применить для всех зданий 2 уровня, с перекосом в вычислители или оборудование за счёт
// сокращения конструктивных».
//
//   ступень 2 = 0,50 × цена здания, компонентами 2 уровня;
//   ступень 3 = 0,50 × (цена здания + ступень 2) = 0,75 × цена здания, компонентами 3 уровня.
// Состав ступени — состав самого здания, но доля КОНСТРУКТИВНЫХ урезана втрое, а освободившееся
// отдано вычислителям и оборудованию: улучшают не каркас, а начинку (слова пользователя).
if (UPG) {
  const nice = v => v < 10 ? 10 : v < 100 ? Math.round(v / 10) * 10 : Math.round(v / 100) * 100;
  const STRUCT_CUT = 3;              // во сколько раз урезать долю конструктивных в ступени
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  fs.writeFileSync(path.join(ROOT, 'data/prices.' + stamp + '.bak.json'), JSON.stringify(PRICES, null, 1));
  console.log('\n6. СТУПЕНИ ЗДАНИЙ ИЗ КОМПОНЕНТОВ 2 УРОВНЯ');
  console.log(pad('здание', 16) + padl('цена здания', 13) + padl('ступень', 9) + padl('токенов', 11) +
    padl('доля', 7) + '  состав');
  for (const P2 of PLAN) {
    const b = PRICES.buildings[P2.key];
    if (!b || (b.compTier || 1) !== 2) continue;          // только здания из компонентов 2 уровня
    const comp = b.comp || {};
    const base = Object.keys(comp).reduce((a, m) => a + comp[m] * (compVal[m + 2] || 0), 0);
    // Доли здания, с урезанным каркасом: освободившееся — вычислителям и оборудованию.
    const w = {};
    for (const m in comp) w[m] = comp[m] * (compVal[m + 2] || 0) / base;
    let freed = 0;
    if (w.struct) { freed = w.struct * (1 - 1 / STRUCT_CUT); w.struct /= STRUCT_CUT; }
    const to = ['compute', 'equip'].filter(m => w[m] != null);
    if (to.length) for (const m of to) w[m] += freed / to.length;
    else w.equip = (w.equip || 0) + freed;                 // в составе не было ни того, ни другого
    b.upgrades = {};
    let prev = base;
    for (const lvl of [2, 3]) {
      const tier = lvl;                                    // ступень 2 — компоненты 2 ур., ступень 3 — 3 ур.
      const tok = 0.5 * prev;
      const c = {};
      for (const m in w) if (w[m] > 0) c[m] = nice(tok * w[m] / (compVal[m + tier] || 1));
      const real = Object.keys(c).reduce((a, m) => a + c[m] * (compVal[m + tier] || 0), 0);
      b.upgrades[lvl] = { tier, comp: c };
      console.log(pad(P2.key, 16) + padl(f(base), 13) + padl(lvl + ' ур.', 9) + padl(f(real), 11) +
        padl(f(100 * real / prev, 0) + ' %', 7) + '  ' +
        Object.keys(c).map(m => NAME[m] + ' ' + f(c[m])).join(', '));
      prev = base + real;                                  // для ступени 3 база — здание плюс ступень 2
    }
    b.maxLvl = 3;
  }
  PRICES.v = 9;
  fs.writeFileSync(path.join(ROOT, 'data/prices.json'), JSON.stringify(PRICES, null, 1));
  console.log('\nЗАПИСАНО в data/prices.json (версия 9), копия прежнего рядом.');
}
