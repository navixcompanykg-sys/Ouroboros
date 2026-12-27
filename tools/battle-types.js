#!/usr/bin/env node
// ТИПОВЫЕ СБОРКИ И РАСПОЛОЖЕНИЕ МОДУЛЕЙ (План «Типовые сборки и расположение модулей», слова пользователя 2026-12-27: «внутри каждого класса множество
// сборок типовых, в которых будут разные соотношения модулей и орудий… вывести выгодные паттерны для каждой сборки в зависимости от цели… протестировать
// разные расположения элементов в корпусе, рассредоточение, концентрация орудий, симметрии и асимметрии, куда лучше ставить щиты и реактор… тестовые бои
// внутри одного класса и размера с разным расположением сборок… не комбинаций флотов, а именно расположения модулей в палубах»).
// Правила и числа боя НЕ меняются (js/data.js, js/battle-sim.js): здесь только СБОРКИ — соотношение модулей (состав) и раскладка по палубам.
//   1. СОСТАВ (compose): цель = оружие × скорость × питание × дальность. Дальность — ЖО в цитадели (охрана 1 сутки, средняя 2, экспедиционные 3).
//      Скорость — доля свободных слотов под двигатели 1 ур. Питание — генерация закрывает двигатели и щиты целиком, а лучи — на долю k
//      (k = 1 «Ген», 0,5 «ГенАкк», 0 «Акк»: слоты, которые не ушли на генерацию, — аккумуляторам, при равных слотах), «Реактор» — реактор вместо
//      первой части генерации (реактор 2 ур. — под бронёй, правило пользователя). Число орудий — сколько влезает вместе с их питанием.
//   2. РАСКЛАДКА (layout): правило «какая категория модулей (орудия, щиты, двигатели, питание, запас) какие палубы предпочитает»: нос, корма, борта
//      (симметрия), один борт (асимметрия), рассредоточено, щиты напротив орудий. Реактор — в сектор, где больше двух палуб (правило пользователя),
//      и на ту его палубу, которую меньше всего хотят орудия.
//   3. БОИ — настоящим ядром BattleSim, 12 на 12 (4 звена по 3 одной сборки), стороны меняются местами; поле — системы с полем астероидов и
//      наименьшим числом метеорных потоков (ДОПУЩЕНИЕ СТЕНДА: расчёт потоков — 80 % времени боя, правил это не меняет).
//      Фаза 1 — составы класса в раскладке «нос» против эталонов класса; фаза 2 — лучшие составы (лучевой, кинетический, лучший прочий) во всех
//      раскладках: каждая с каждой той же сборки и против лучшего состава другого оружия.
//   node tools/battle-types.js --list            расчёт энергии и составы (без боёв)
//   node tools/battle-types.js [--jobs=6] [--sec=300] [--classes=Эсминец,Крейсер]   бои, отчёт — docs/Замеры/<дата>-бой-расположение.txt
//   node tools/battle-types.js --write           записать типовые сборки (все дальности, раскладка «нос») в js/ships.js (блок «ТИПОВЫЕ БОЕВЫЕ»)
const fs = require('fs'), path = require('path'), vm = require('vm'), cp = require('child_process');
const ROOT = path.join(__dirname, '..');
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; };
function loadAll() {
  const src = fs.readFileSync(path.join(ROOT, 'tools/colony.js'), 'utf8');
  eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')).replace('function loadGame()', 'var loadGame = function()'));
  const G = loadGame();
  for (const f of ['js/streams.js', 'js/scene3d.js', 'js/battle-sim.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var '), G, { filename: f });
  return G;
}
const G = loadAll(), tbl = G.__tbl;
const PE = (k, t) => G.partEnergy(k, t), SZ = m => G.partSlotSize(G.modTier(m), G.modKey(m));
const GENB = t => G.shipTotals(tbl, { name: 'x', decks: [[2, 3, ['generator' + (t > 1 ? '@' + t : '')]]] }, 1, null, 1, 1).energySupply;   // выработка генератора в бою
const REAC = t => G.SHIP_REACTOR_GEN[t - 1];

// ---------- 1. СОСТАВ ----------
const FORMS = [['Корвет Патрульный', 'Корвет'], ['Фрегат', 'Фрегат'], ['Эсминец 1', 'Эсминец'], ['Крейсер 1', 'Крейсер'], ['Линкор 1', 'Линкор'], ['Дредноут 1', 'Дредноут']];
const RANGE = { охрана: { pre: 'Охрана ', ls: ['life_support'], code: 'sys' }, средняя: { pre: '', ls: ['life_support', 'life_support'], code: 'mid' }, эксп: { pre: 'Экспедиционный ', ls: ['life_support@2'], code: 'far' } };
const SPEED = { Тяж: 0.12, Сред: 0.22, Быстр: 0.35, Щит: 0.22 };   // «Щит» — ставка на щиты: двигатели как у средней, щитам 30 % свободных слотов вместо 12 %
const SHIELD_K = sp => sp === 'Щит' ? 0.30 : 0.12, HANGAR_K = 0.25;   // ангарам — четверть свободных слотов (целые палубы ангара 2 ур.)
const WEAP_KEY = { К: 'gun_kinetic', Л: 'gun_energy', Р: 'gun_missile' };
// вид оружия — буквы: К кинетика, Л лучи (Л3 — лучи 3 ур.), Р ракеты, А ангары; смесь — орудия по очереди, ангары — целыми палубами
const WEAP = new Proxy({}, { get: (_, wk) => wk === 'Л3' ? ['gun_energy'] : [...String(wk)].filter(c => WEAP_KEY[c]).map(c => WEAP_KEY[c]) });
const POW = { Ген: { k: 1 }, ГенАкк: { k: 0.5 }, Акк: { k: 0 }, Реактор: { k: 0.5, reactor: true } };
const t$ = (key, t) => key + (t > 1 ? '@' + t : '');
const formOf = n => G.SHIP_LIBRARY.find(x => x.name === n).decks.map(d => ({ r: d[0], c: d[1], sec: G.deckSector(d[0], d[1]) }));
// генерация под потребность: генератор 3 ур. (палуба целиком, 400 на слот) у кораблей от 3 палуб помимо цитадели, остаток — 2 / 1 ур.
function gensFor(need, big) {
  const out = []; let rem = Math.max(0, need);
  const g3 = GENB(3), g2 = GENB(2), g1 = GENB(1);
  if (big) { while (rem > g3 * 0.75) { out.push('generator@3'); rem -= g3; } }
  while (rem > g2 * 0.67) { out.push('generator@2'); rem -= g2; }
  while (rem > g1 * 0.25) { out.push('generator'); rem -= g1; }   // остаток меньше четверти генератора 1 ур. не закрываем: тяга теряет ≤ 5 %, его берут из запаса
  return out;
}
const slotsOf = L => L.reduce((a, m) => a + SZ(m), 0);
function batteriesFor(slots) { const out = []; while (slots >= 2) { out.push('battery@2'); slots -= 2; } if (slots) out.push('battery'); return out; }
function compose(formName, wk, sp, pw, range) {
  const F = formOf(formName), n = F.length - 1, T = wk === 'Л3' ? 3 : n >= 3 ? 2 : 1, ST = n >= 3 ? 2 : 1, big = n >= 3;
  const cit = RANGE[range].ls.concat(['radar']), free = G.CITADEL_SLOTS + n * G.DECK_SLOTS - slotsOf(cit);
  const passive = cit.reduce((a, m) => a + PE(G.modKey(m), G.modTier(m)), 0);
  const e = Math.max(1, Math.round(SPEED[sp] * free)), engines = Array(e).fill('engine');
  const nSh = n < 1 ? 0 : Math.max(1, Math.round(SHIELD_K(sp) * free / G.partSlotSize(ST, 'shield'))), shields = Array(nSh).fill(t$('shield', ST));
  const nH = wk.includes('А') && n >= 3 ? Math.max(1, Math.round(HANGAR_K * free / G.DECK_SLOTS)) : 0, hangars = Array(nH).fill('hangar@2');
  const base = passive + e * PE('engine', 1) + nSh * PE('shield', ST) + nH * PE('hangar', 2), P = POW[pw];
  const reactor = !P.reactor ? [] : n >= 5 ? ['reactor_atomic@3'] : n >= 3 ? ['reactor_atomic@2', 'armor@2'] : ['reactor_atomic'];
  const rGen = !P.reactor ? 0 : REAC(n >= 5 ? 3 : n >= 3 ? 2 : 1);
  const wsz = G.partSlotSize(T, 'gun_kinetic');
  const gk = WEAP[wk];
  for (let w = gk.length ? Math.floor(free / wsz) : 0; w >= 0; w--) {
    const guns = Array.from({ length: w }, (_, i) => t$(gk[i % gk.length], T)), nL = guns.filter(g => G.modKey(g) === 'gun_energy').length;
    const lNeed = nL * PE('gun_energy', T), full = gensFor(base + lNeed - rGen, big), part = gensFor(base + P.k * lNeed - rGen, big);
    const bats = batteriesFor(Math.max(0, slotsOf(full) - slotsOf(part)));
    const used = slotsOf(engines) + slotsOf(shields) + slotsOf(hangars) + slotsOf(guns) + slotsOf(reactor) + slotsOf(part) + slotsOf(bats);
    if (used > free) continue;
    const rest = batteriesFor(free - used);   // остаток слотов — аккумуляторы 1–2 ур. (лёгкие: броня 882 т на слот гасит разгон)
    return { formName, n, T, ST, wk, sp, pw, range, cit, guns, shields, engines, hangars, power: reactor.concat(part), bats: bats.concat(rest), nL, lNeed, base, gen: rGen + part.reduce((a, g) => a + GENB(G.modTier(g)), 0) };
  }
  return null;
}

// ---------- 2. РАСКЛАДКА ----------
// Палуба: направление орудия — как gunMounts (от центра рамки палуб к палубе), группа по направлению: нос (|угол| ≤ 60°), левый / правый борт, корма
// (≥ 150°), цитадель отдельно; сектор попаданий — deckSector, «большой сектор» — где больше двух палуб.
function deckInfo(F) {
  const cs = F.map(d => d.c), rs = F.map(d => d.r), cx = (Math.min(...cs) + Math.max(...cs)) / 2, cy = (Math.min(...rs) + Math.max(...rs)) / 2;
  const secN = {}; for (const d of F) secN[d.sec] = (secN[d.sec] || 0) + 1;
  return F.map(d => { const lx = d.c - cx, ly = d.r - cy, mid = Math.hypot(lx, ly) < 0.5, dir = mid ? 0 : Math.atan2(ly, lx) * 180 / Math.PI, a = Math.abs(dir);
    const cit = d.sec === G.CITADEL_SECTOR, grp = cit ? 'cit' : a <= 60 ? 'front' : a >= 150 ? 'rear' : dir < 0 ? 'left' : 'right';
    return Object.assign({}, d, { dir, a, cit, grp, secN: secN[d.sec] }); });
}
const LAYOUTS = {
  нос: 'орудия и щиты на палубах, смотрящих вперёд; двигатели, питание и запас — в корме',
  корма: 'орудия и щиты на палубах, смотрящих назад (бить, отходя); двигатели и питание — в носу',
  борта: 'орудия и щиты по бортам, поровну слева и справа (симметрия); двигатели и питание — по оси',
  'один борт': 'орудия и щиты — на левый борт и вперёд (асимметрия); двигатели, питание, запас — на правый борт',
  рассредоточено: 'орудия и щиты по одному на палубу по кругу (нос, левый, правый, корма); прочее — где осталось',
  'щиты напротив': 'орудия — вперёд, щиты — назад и по бортам (напротив орудий)',
};
// Орудия: W(i) — список палуб для i-го орудия; щиты: S(i) — палубы по тому, насколько прикрываемая щитом дуга (сектор палубы, у цитадели — нос)
// смотрит туда же, куда орудия (facing, градусы от носа); прочее (двигатели, питание, запас): O.
function prefs(D, lay) {
  const by = f => D.slice().sort(f), asc = (a, b) => a.a - b.a, desc = (a, b) => b.a - a.a;
  const g = k => D.filter(d => d.grp === k), ord = (...ks) => [].concat(...ks.map(k => g(k).sort(asc)));
  const rearFirst = g('rear').concat(g('cit'), by(desc).filter(d => d.grp !== 'rear' && !d.cit));
  const MID = [0, 60, 120, 180, -120, -60], shMid = d => d.cit ? 0 : MID[d.sec], dA = (x, y) => Math.abs(((x - y + 540) % 360) - 180);
  const byFace = (face, W) => D.slice().sort((a, b) => dA(shMid(a), face) - dA(shMid(b), face) || W.indexOf(a) - W.indexOf(b));
  const nose = ord('front').concat(ord('left', 'right').sort(asc), g('rear'), g('cit'));
  const side = k => ord(k).concat(ord(k === 'left' ? 'right' : 'left'), ord('front'), g('rear'), g('cit'));
  const rot = i => { const G4 = ['front', 'left', 'right', 'rear'], q = []; for (let k = 0; k < 4; k++) q.push(...g(G4[(i + k) % 4]).sort(asc)); return q.concat(g('cit')); };
  if (lay === 'нос') return { W: () => nose, S: () => byFace(0, nose), O: rearFirst };
  if (lay === 'корма') { const W = g('rear').concat(g('cit'), by(desc).filter(d => d.grp === 'left' || d.grp === 'right'), g('front')); return { W: () => W, S: () => byFace(180, W), O: ord('front').concat(ord('left', 'right').sort(asc), g('rear'), g('cit')) }; }
  if (lay === 'борта') return { W: i => side(i % 2 ? 'right' : 'left'), S: i => byFace(i % 2 ? 90 : -90, side(i % 2 ? 'right' : 'left')), O: g('rear').concat(g('cit'), ord('front'), ord('left', 'right').sort(desc)) };
  if (lay === 'один борт') { const W = ord('left', 'front').concat(g('cit'), g('rear'), ord('right')); return { W: () => W, S: () => byFace(-60, W), O: ord('right').concat(g('rear'), g('cit'), ord('front', 'left')) }; }
  if (lay === 'рассредоточено') return { W: rot, S: i => byFace([0, -90, 90, 180][i % 4], rot(i)), O: rearFirst };
  if (lay === 'щиты напротив') return { W: () => nose, S: () => byFace(180, rearFirst), O: rearFirst };
}
function layout(C, lay) {
  const F = formOf(C.formName), D = deckInfo(F), key = d => d.r + ':' + d.c, cap = {}, mods = {};
  for (const d of D) { cap[key(d)] = d.cit ? G.CITADEL_SLOTS : G.DECK_SLOTS; mods[key(d)] = []; }
  const P = prefs(D, lay), cit = D.find(d => d.cit);
  const put = (d, m) => { mods[key(d)].push(m); cap[key(d)] -= SZ(m); };
  const place = (m, list) => { for (const d of list.concat(D)) if (cap[key(d)] >= SZ(m)) { put(d, m); return true; } return false; };
  for (const m of C.cit) put(cit, m);
  // реактор — в сектор, где больше двух палуб (палуба, которую меньше всего хотят орудия), иначе — по месту прочих систем; броня реактора 2 ур. — с ним
  const reac = C.power.filter(m => G.modKey(m) === 'reactor_atomic');
  // все реакторы (прежде ставился только первый, остальные выпадали — при одном реакторе на сборку это не проявлялось)
  if (reac.length) { const Wl = P.W(0), big = D.filter(d => !d.cit && d.secN > 2).sort((a, b) => Wl.indexOf(b) - Wl.indexOf(a));
    for (const r of reac) { const at = (big.length ? big : P.O.filter(d => !d.cit)).find(d => cap[key(d)] >= SZ(r)) || P.O.find(d => cap[key(d)] >= SZ(r)) || D.find(d => cap[key(d)] >= SZ(r)); if (!at) return null; put(at, r);
      const arm = r === reac[0] && C.power.find(m => G.modKey(m) === 'armor'); if (arm && cap[key(at)] >= SZ(arm)) put(at, arm); } }
  const rest = C.power.filter(m => G.modKey(m) !== 'reactor_atomic' && !(reac.length && G.modKey(m) === 'armor'));
  // крупные модули первыми (модулю 3 ур. нужна пустая палуба), внутри размера — орудия, щиты, питание, двигатели, запас
  const items = [].concat(C.guns.map((m, i) => ({ m, c: 'W', i })), C.shields.map((m, i) => ({ m, c: 'S', i })), rest.map(m => ({ m, c: 'O' })), C.engines.map(m => ({ m, c: 'O' })), (C.hangars || []).map(m => ({ m, c: 'O' })), C.bats.map(m => ({ m, c: 'O' })));
  const rank = { W: 0, S: 1, O: 2 };
  items.sort((a, b) => SZ(b.m) - SZ(a.m) || rank[a.c] - rank[b.c]);
  let ok = true;
  for (const it of items) { const L = it.c === 'O' ? P.O : it.c === 'W' ? P.W(it.i) : P.S(it.i);
    if (!place(it.m, L)) ok = false; }
  return ok ? F.map(d => [d.r, d.c, mods[key(d)]]) : null;
}
const short = n => FORMS.find(f => f[0] === n)[1];
function design(C, lay) {
  const decks = layout(C, lay); if (!decks) return null;
  const name = 'Тип ' + RANGE[C.range].pre + short(C.formName) + ' ' + C.wk + ' ' + C.sp + ' ' + C.pw + ' ' + lay;
  const task = 'типовая: ' + { К: 'кинетика', Л: 'лучи 2 ур.', Л3: 'лучи 3 ур.', Р: 'ракеты', КЛ: 'кинетика + лучи' }[C.wk] + (C.T < 2 && C.wk !== 'Л3' ? ' (1 ур.)' : '') + ', скорость ' + C.sp.toLowerCase() + ', питание ' + C.pw + ' (лучи покрыты генерацией на ' + Math.round(POW[C.pw].k * 100) + ' %), раскладка «' + lay + '» — ' + LAYOUTS[lay];
  return { name, kind: 'military', battle: true, trial: true, typ: true, range: RANGE[C.range].code, task, decks };
}
function comps(formName, range) {
  const n = formOf(formName).length - 1, out = [];
  const add = (wk, sp, pw) => { const C = compose(formName, wk, sp, pw, range); if (C && C.guns.length && (wk !== 'КЛ' || (C.nL > 0 && C.nL < C.guns.length))) out.push(C); };
  for (const sp of Object.keys(SPEED)) { add('К', sp, 'Ген'); add('Р', sp, 'Ген'); add('КЛ', sp, 'ГенАкк'); for (const pw of ['Ген', 'ГенАкк', 'Акк']) add('Л', sp, pw); }
  add('К', 'Сред', 'Реактор'); add('Л', 'Сред', 'Реактор');
  if (n >= 5) { add('Л3', 'Сред', 'Ген'); add('Л3', 'Сред', 'ГенАкк'); }
  const seen = new Set(); return out.filter(C => { const k = JSON.stringify([C.guns, C.shields, C.engines, C.power, C.bats]); if (seen.has(k)) return false; seen.add(k); return true; });
}
const totals = d => { const t = G.shipTotals(tbl, d, 1, null, 1, 1), st = G.shipStats(d); return { t, accel: st.accel, price: G.designPlaced(d).reduce((a, p) => a + (G.partPrice(p.key, p.tier) || 0), 0) }; };
module.exports = { compose, layout, design, comps, LAYOUTS, FORMS };

// ---------- РАСЧЁТ ЭНЕРГИИ (--list и шапка отчёта) ----------
function energyReport() {
  const L = [], f = (v, n = 0) => (+v).toLocaleString('ru-RU', { maximumFractionDigits: n }), lp = (s, n) => String(s).padStart(n), pd = (s, n) => String(s).padEnd(n);
  const one = m => G.shipTotals(tbl, { name: 'x', decks: [[2, 3, [m]]] }, 1, null, 1, 1), hull = G.shipTotals(tbl, { name: 'x', decks: [[2, 3, []]] }, 1, null, 1, 1);
  L.push('РАСЧЁТ ЭНЕРГИИ (shipTotals, как в ядре боя: выработка — топливо 1 ур., топливо в бою не расходуется; числа — PART_ENERGY_VALUE, PART_CAP_VALUE, SHIP_REACTOR_GEN)');
  L.push('   источник            слотов  масса, т  выработка/с  на слот  запас   кормит двигателей 1 / 2 / 3 ур. (200 / 1 000 / 2 000)   свободно лучам 2 ур. при половине двигателей 1 ур.');
  for (const m of ['generator', 'generator@2', 'generator@3', 'reactor_atomic', 'reactor_atomic@2', 'reactor_atomic@3']) { const t = one(m), S = G.modKey(m) === 'generator' ? GENB(G.modTier(m)) : REAC(G.modTier(m)), sz = SZ(m);
    L.push('   ' + pd(m, 20) + lp(sz, 6) + lp(f(t.mass - hull.mass), 10) + lp(f(S), 13) + lp(f(S / sz), 9) + lp(f(t.energyStore), 7) + '   ' + lp(f(S / 200, 1), 6) + ' / ' + f(S / 1000, 2) + ' / ' + f(S / 2000, 2) + lp(f(S / 2 / 1000, 2) + ' луча', 40)); }
  L.push('   двигатель           слотов  масса, т  тяга   ест/с   тяги на 1 энергии   тяги на слот');
  for (const m of ['engine', 'engine@2', 'engine@3']) { const t = one(m); L.push('   ' + pd(m, 20) + lp(SZ(m), 6) + lp(f(t.mass - hull.mass), 10) + lp(f(t.thrust), 7) + lp(f(PE('engine', G.modTier(m))), 8) + lp(f(t.thrust / PE('engine', G.modTier(m)), 2), 20) + lp(f(t.thrust / SZ(m)), 15)); }
  L.push('   потребители в бою: луч 250 / 1 000 / 2 500 в с на зарядке (выстрел — 3 с зарядки: 750 / 3 000 / 7 500), щит 25 / 100 / 200, кинетика 1, ракеты 0; аккумулятор 10 / 20 / 30 тыс. (на слот 10 / 10 / 7,5 тыс.)');
  return L;
}

// ---------- БОИ ----------
if (process.argv.includes('--worker')) {
  const sysList = (() => { const gal = G.generateGalaxy(1), C = []; for (const s of gal.stars) { const sys = G.generateSystem(s); if (sys.planets.some(p => p.type === 'asteroid' && p.sectors)) C.push({ star: s, sys, n: (sys.streams || []).length }); }
    return C.sort((a, b) => a.n - b.n || a.star.id - b.star.id).slice(0, 4); })();
  const known = new Set(G.SHIP_LIBRARY.map(d => d.name));
  process.on('message', job => {
    let out;
    try {
      let added = false; for (const d of job.designs) { const i = G.SHIP_LIBRARY.findIndex(x => x.name === d.name);   // сборка стенда главнее одноимённой библиотечной (составы пересобраны)
        if (i < 0) { G.SHIP_LIBRARY.push(d); added = true; } else if (JSON.stringify(G.SHIP_LIBRARY[i].decks) !== JSON.stringify(d.decks)) { G.SHIP_LIBRARY[i] = d; added = true; } }
      if (added) G.designCache = { raw: undefined, list: null };
      const S = sysList[(job.seed - 1) % sysList.length];
      const B = G.BattleSim.create({ seed: job.seed, tbl, ai: true, wings: job.a, wingsB: job.b, sys: S.sys, star: S.star });
      let dsum = [0, 0], dn = [0, 0];
      for (let i = 0; i < job.sec * 20 && !B.over; i++) { G.BattleSim.step(B, 0.05);
        if (i % 20 === 0 && B.activeT0 != null) for (const k of [0, 1]) { const M = B.ships.filter(s => s.side === k && !s.craft && G.BattleSim.alive(s)), E = B.ships.filter(s => s.side !== k && !s.craft && G.BattleSim.alive(s));
          for (const s of M) { let m = Infinity; for (const o of E) m = Math.min(m, Math.hypot(o.x - s.x, o.y - s.y)); if (m < Infinity) { dsum[k] += m; dn[k]++; } } } }
      const hp = k => { const L = B.ships.filter(s => s.side === k && !s.craft); return L.reduce((a, s) => a + (G.BattleSim.alive(s) ? s.decks.reduce((x, d) => x + Math.max(0, d.dur - d.dmg), 0) : 0), 0) / Math.max(1, L.reduce((a, s) => a + s.decks.reduce((x, d) => x + d.dur, 0), 0)); };
      const sideStats = k => { const L = B.ships.filter(s => s.side === k && !s.craft), o = { alive: 0, dealt: 0, sh: 0, taken: 0, kills: 0, ff: 0, chargeSlow: 0, thrustCut: 0, arcWait: 0, shots: 0, citDead: 0 };
        for (const s of L) { if (G.BattleSim.alive(s)) o.alive++; o.dealt += s.stats.dmgDecks || 0; o.sh += s.stats.dmgShield || 0; o.taken += s.stats.dmgTaken || 0; o.kills += s.stats.killsShip || 0; o.ff += s.stats.dmgFriendly || 0;
          o.chargeSlow += s.stats.chargeSlowSec || 0; o.thrustCut += s.stats.thrustCutSec || 0; for (const w of Object.values(s.stats.w || {})) { o.arcWait += w.arcWait || 0; o.shots += w.shots || 0; }
          if (s.dead && s.decks.some(d => d.sector === G.CITADEL_SECTOR && d.dead) && s.decks.some(d => !d.dead && d.sector !== G.CITADEL_SECTOR && d.dur > 0)) o.citDead++; }
        const n = Math.max(1, L.length); for (const k2 in o) if (k2 !== 'alive' && k2 !== 'citDead') o[k2] /= n; o.dist = dn[k] ? dsum[k] / dn[k] / G.AU : null; return o; };
      // ОРУДИЯ СТОРОНЫ (вид × уровень): поля statW ядра + число орудий, нажатия, энергия лучей и боеприпас (ядро копит их на корабль — делим по орудиям вида)
      const gunsSide = k => { const W = {};
        for (const s of B.ships.filter(x => x.side === k && !x.craft)) { const M = G.gunMounts(s.D);
          for (const g of M) { const id = g.key + '@' + g.tier, w = W[id] = W[id] || { n: 0 }; w.n++; }
          for (const key in s.stats.w || {}) { const g0 = M.find(g => g.key === key); if (!g0) continue; const id = key + '@' + g0.tier, w = W[id] = W[id] || { n: 0 };
            for (const f in s.stats.w[key]) w[f] = (w[f] || 0) + s.stats.w[key][f]; }
          const L = M.filter(g => g.key === 'gun_energy'); if (L.length) { const id = 'gun_energy@' + L[0].tier; W[id].energy = (W[id].energy || 0) + (s.stats.gunEnergy || 0); }
          for (const h of G.designPlaced(s.D).filter(q => q.key === 'hangar')) { const id = 'hangar@' + h.tier, w = W[id] = W[id] || { n: 0 }; w.n++; } }
        // АНГАРЫ (вопрос пользователя «почему ангаров нет?»): аппарат — отдельный корабль боя (s.craft), его урон и сбитое — ангару его уровня
        for (const c of B.ships.filter(x => x.side === k && x.craft)) { const id = 'hangar@' + c.craft.type, w = W[id] = W[id] || { n: 0 }, st = c.stats;
          w.craftN = (w.craftN || 0) + 1; if (!G.BattleSim.alive(c)) w.craftLost = (w.craftLost || 0) + 1;
          w.dmg = (w.dmg || 0) + (st.dmgDecks || 0); w.dmgSh = (w.dmgSh || 0) + (st.dmgShield || 0); w.dmgCraft = (w.dmgCraft || 0) + (st.dmgToCraft || 0);
          w.aaKill = (w.aaKill || 0) + (st.missilesShot || 0) + (st.killsCraft || 0); w.ff = (w.ff || 0) + (st.dmgFriendly || 0);
          for (const key in st.w || {}) { const x = st.w[key]; w.shots = (w.shots || 0) + (x.shots || 0); w.hits = (w.hits || 0) + (x.hits || 0); w.shells = (w.shells || 0) + (x.shells || x.pulses || 0); } }
        return W; };
      out = { id: job.id, winner: B.over ? B.winner : null, t: B.t, hpA: hp(0), hpB: hp(1), A: sideStats(0), B: sideStats(1), gA: gunsSide(0), gB: gunsSide(1) };
    } catch (e) { out = { id: job.id, err: String(e && e.stack || e).slice(0, 600) }; }
    process.send(out);
  });
  return;
}
if (require.main !== module) return;

const ALL_CLASSES = FORMS.map(f => f[1]);
if (process.argv.includes('--list')) {
  console.log(energyReport().join('\n'));
  for (const [fm] of FORMS) { console.log('\n' + fm + ':'); for (const C of comps(fm, 'средняя')) { const d = design(C, 'нос'); if (!d) { console.log('   НЕ ВСТАЛО', C.wk, C.sp, C.pw); continue; } const { t, accel, price } = totals(d);
    console.log('   ' + d.name.padEnd(44) + 'разгон ' + accel.toFixed(1).padStart(5) + '  выраб ' + String(Math.round(t.energySupply)).padStart(5) + '  привод ' + String(t.energyDrive).padStart(5) + '  лучи ' + String(C.lNeed).padStart(5) + '  запас ' + String(t.energyStore).padStart(6) + '  масса ' + String(Math.round(t.mass)).padStart(6) + '  цена ' + String(Math.round(price)).padStart(8) + '   ' + d.decks.map(k => k[2].map(m => m.replace(/gun_|_atomic|life_support/g, x => x === 'life_support' ? 'ЖО' : '')).join(',')).join(' | '));
    for (const lay of Object.keys(LAYOUTS)) { const x = design(C, lay); if (!x) console.log('      раскладка «' + lay + '» не встала'); } } }
  return;
}
// ОТБОР (слово пользователя 2026-12-28: «удали плохие сборки, для лучевых оставь лучшие отдельно, на них лучи улучшим»; замер —
// docs/Замеры/2026-12-27-бой-расположение.txt): нелучевые — составы со счётом фазы 1 ≥ 1,0, в раскладке «нос» и лучшей между собой (фаза 2);
// лучевые — отдельным блоком с beam: true (KEEP_BEAM).
// Все дальности. [класс, оружие, скорость, питание, раскладки]
const KEEP = [
  ['Корвет', 'К', 'Тяж', 'Ген', ['нос']], ['Фрегат', 'К', 'Тяж', 'Ген', ['нос']], ['Фрегат', 'КЛ', 'Тяж', 'ГенАкк', ['нос', 'щиты напротив']],
  ['Эсминец', 'К', 'Тяж', 'Ген', ['нос', 'один борт']], ['Эсминец', 'К', 'Сред', 'Ген', ['нос']],
  ['Крейсер', 'К', 'Сред', 'Ген', ['нос']], ['Крейсер', 'К', 'Тяж', 'Ген', ['нос', 'борта']], ['Крейсер', 'К', 'Сред', 'Реактор', ['нос']],
  ['Крейсер', 'КЛ', 'Тяж', 'ГенАкк', ['нос']], ['Крейсер', 'К', 'Быстр', 'Ген', ['нос']],
  ['Линкор', 'К', 'Сред', 'Ген', ['нос', 'один борт']], ['Линкор', 'К', 'Тяж', 'Ген', ['нос', 'рассредоточено']],
  // смешанные (--mix 2026-12-28 и проверка на зёрнах 3–6): линкор «кинетика + ракеты» сильнее чистой кинетики (13 побед из 14), остальные бьют лучи Л3
  ['Линкор', 'КР', 'Сред', 'Ген', ['нос']], ['Линкор', 'КР', 'Щит', 'Ген', ['нос']], ['Линкор', 'КЛА', 'Сред', 'Ген', ['нос']],
  ['Крейсер', 'КР', 'Щит', 'Ген', ['нос']], ['Крейсер', 'КА', 'Щит', 'Ген', ['нос']], ['Крейсер', 'КЛА', 'Сред', 'Ген', ['нос']],
  // дредноут (--mix 2026-12-28, проверка на зёрнах 3–6 против К Сред: КРА 8 из 8, ЛА 7, КА 7, КР 6, КЛА 4 из 8) — смеси с ангарами сильнее чистой кинетики
  ['Дредноут', 'КРА', 'Сред', 'Ген', ['нос']], ['Дредноут', 'ЛА', 'Сред', 'Ген', ['нос']], ['Дредноут', 'КА', 'Сред', 'Ген', ['нос']],
  ['Дредноут', 'КР', 'Сред', 'Ген', ['нос']], ['Дредноут', 'КЛА', 'Сред', 'Ген', ['нос']], ['Дредноут', 'К', 'Сред', 'Ген', ['нос']],
];
// лучевые — по замеру 2026-12-28 на новых числах луча (20 / 40 / 60 в с): составы пересобраны, лучшие против кинетики своего класса (зёрна 1–4, 8 боёв)
const KEEP_BEAM = [
  ['Фрегат', 'Л', 'Тяж', 'Ген', ['корма', 'нос']], ['Эсминец', 'Л', 'Тяж', 'Ген', ['корма', 'один борт', 'нос']],
  ['Крейсер', 'Л', 'Сред', 'Ген', ['корма', 'нос']], ['Крейсер', 'Л3', 'Сред', 'Ген', ['нос', 'корма']],
  ['Линкор', 'Л', 'Сред', 'Ген', ['нос', 'корма']], ['Линкор', 'Л3', 'Сред', 'Ген', ['нос', 'корма']],
];
if (process.argv.includes('--write')) {
  const pickOut = (list, beam) => { const out = [], seen = new Set();
    for (const [cls, wk, sp, pw, lays] of list) for (const range of Object.keys(RANGE)) { const fm = FORMS.find(x => x[1] === cls)[0], C = compose(fm, wk, sp, pw, range);
      for (const lay of lays) { const d = C && design(C, lay); if (!d) { console.error('не встало, пропущено: ' + [cls, wk, sp, pw, lay, range].join(' ')); continue; }
        if (beam) d.beam = true; if (!seen.has(d.name)) { seen.add(d.name); out.push(d); } } }
    return out; };
  const out = pickOut(KEEP, false), beams = pickOut(KEEP_BEAM, true);
  let bad = 0; for (const d of out.concat(beams)) if (G.designPlaced(d).length !== d.decks.reduce((a, k) => a + k[2].length, 0)) bad++;
  if (bad) { console.error('не влезло ' + bad); process.exit(1); }
  const f = path.join(ROOT, 'js', 'ships.js'); let s = fs.readFileSync(f, 'utf8'); const crlf = s.includes('\r\n'); s = s.replace(/\r\n/g, '\n');
  const put = (A, Z, head, list, after) => { const block = A + '\n' + head + '\nSHIP_LIBRARY.push(\n' + list.map(d => '  ' + JSON.stringify(d)).join(',\n') + ');\n' + Z;
    if (s.includes(A)) s = s.slice(0, s.indexOf(A)) + block + s.slice(s.indexOf(Z) + Z.length);
    else { const at = s.indexOf(after) + after.length; s = s.slice(0, at) + '\n' + block + s.slice(at); } };
  put('// >>> ТИПОВЫЕ БОЕВЫЕ (tools/battle-types.js --write; не править руками)', '// <<< ТИПОВЫЕ БОЕВЫЕ',
    '// План «Типовые сборки и расположение модулей»: составы по цели (оружие × скорость × питание × дальность), отобраны боями (2026-12-28: счёт ≥ 1,0).\n// в библиотеку игрока (конструктор) дописываются один раз (PRESET_DESIGNS). Замер — docs/Замеры/2026-12-27-бой-расположение.txt.', out, '// <<< ОПЫТНЫЕ БОЕВЫЕ');
  put('// >>> ЛУЧЕВЫЕ ЛУЧШИЕ (tools/battle-types.js --write; не править руками)', '// <<< ЛУЧЕВЫЕ ЛУЧШИЕ',
    '// Лучшие лучевые сборки каждого класса (слово пользователя 2026-12-28: «для лучевых оставь лучшие отдельно, на них лучи улучшим»), beam: true.', beams, '// <<< ТИПОВЫЕ БОЕВЫЕ');
  fs.writeFileSync(f, crlf ? s.replace(/\n/g, '\r\n') : s); console.log('записано в js/ships.js: типовых ' + out.length + ', лучевых ' + beams.length);
  return;
}

const JOBS = +arg('jobs', 6), SEC = +arg('sec', 300), CLASSES = arg('classes', ALL_CLASSES.join(',')).split(',');
const workers = [], queue = [], waiting = new Map(); let nextId = 1;
for (let i = 0; i < JOBS; i++) { const w = cp.fork(__filename, ['--worker'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }); w.busy = false;
  w.on('message', r => { w.busy = false; const cb = waiting.get(r.id); waiting.delete(r.id); cb(r); pump(); }); workers.push(w); }
function pump() { for (const w of workers) { if (w.busy || !queue.length) continue; const j = queue.shift(); w.busy = true; w.send(j); } }
const libD = n => G.SHIP_LIBRARY.find(d => d.name === n);
const run = (da, db, seed) => new Promise(res => { const id = nextId++, wa = [0, 1, 2, 3].map(() => [da.name, da.name, da.name]), wb = [0, 1, 2, 3].map(() => [db.name, db.name, db.name]);
  waiting.set(id, res); queue.push({ id, a: wa, b: wb, seed, sec: SEC, designs: [da, db].filter(d => !libD(d.name) || d.typ) }); pump(); });
let battles = 0, errors = 0;
// матч пары: зерна 1 и 2, в каждом стороны меняются (n = 2 — по одному бою на зерно, стороны чередуются); счёт A — победа 1 / предел 0,5 / поражение 0 + (прочность своих − чужих) ÷ 2
async function match(da, db, full) {
  const plan = full ? [[1, 0], [1, 1], [2, 0], [2, 1]] : [[1, 0], [2, 1]];
  const R = await Promise.all(plan.map(([seed, sw]) => (sw ? run(db, da, seed) : run(da, db, seed)).then(r => ({ r, sw }))));
  const M = { score: 0, win: 0, lose: 0, draw: 0, t: 0, n: 0, my: [], op: [] };
  for (const { r, sw } of R) { battles++; if (r.err) { errors++; console.error(r.err); continue; }
    const mine = sw ? 1 : 0, wv = r.winner == null ? 0.5 : r.winner === mine ? 1 : 0, hpM = sw ? r.hpB : r.hpA, hpO = sw ? r.hpA : r.hpB;
    M.score += wv + (hpM - hpO) / 2; M.n++; M.t += r.t; if (wv === 1) M.win++; else if (wv === 0) M.lose++; else M.draw++;
    M.my.push(sw ? r.B : r.A); M.op.push(sw ? r.A : r.B); }
  M.score /= Math.max(1, M.n); M.t /= Math.max(1, M.n); return M;
}
const avg = (L, k) => { const v = L.map(x => x[k]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const f = (v, n = 0) => v == null ? '—' : (+v).toLocaleString('ru-RU', { maximumFractionDigits: n }), lp = (s, n) => String(s).padStart(n), pd = (s, n) => String(s).padEnd(n);
const sh = d => d.name.replace(/^Тип /, '');
const brief = d => d.decks.map(k => k[2].map(m => m.replace(/gun_kinetic/, 'К').replace(/gun_energy/, 'Л').replace(/gun_missile/, 'Р').replace(/shield/, 'Щ').replace(/engine/, 'Д').replace(/generator/, 'Г').replace(/reactor_atomic/, 'РЕАК').replace(/battery/, 'А').replace(/armor/, 'Бр').replace(/life_support/, 'ЖО').replace(/radar/, 'рад')).join(',')).join(' | ');
function statRow(M) { const my = M.my; return lp(f(avg(my, 'alive'), 1), 6) + lp(f(avg(my, 'dealt')), 7) + lp(f(avg(my, 'sh')), 7) + lp(f(avg(my, 'taken')), 7) + lp(f(avg(my, 'shots'), 1), 7) + lp(f(avg(my, 'arcWait')), 7) + lp(f(avg(my, 'chargeSlow')), 7) + lp(f(avg(my, 'dist'), 1), 7) + lp(f(avg(my, 'citDead'), 1), 6); }
const statHead = 'живых  урон  в щиты получ. нажат. ждали  медл.  дист.  цит.';
const fam = C => C.wk === 'К' ? 'К' : C.wk === 'Р' ? 'Р' : C.wk === 'КЛ' ? 'КЛ' : 'Л';

// СМЕШАННЫЕ СБОРКИ (слова пользователя 2026-12-28: «ангары и лучи, например, или лучи и ракеты, кинетика со ставкой на скорость или кинетика со ставкой на
// щиты»; «лучи плюс кинетика, конечно, в общем все возможные варианты»): все сочетания К / Л / Р / А (15) × ставка (средняя, скорость, щиты) на эсминце, крейсере,
// линкоре, раскладка «нос», питание — генераторы; каждый против лучших класса (кинетика, лучи, ракеты), 2 боя на пару (зерно 1 и 2, стороны поменяны).
//   node tools/battle-types.js --mix [--classes=Эсминец,Крейсер,Линкор]
if (process.argv.includes('--mix')) (async () => {
  const t0 = Date.now(), L = [], OUT = path.join(ROOT, 'docs/Замеры', new Date().toISOString().slice(0, 10) + '-бой-смешанные' + (arg('classes') ? '-' + arg('classes').replace(/,/g, '-') : '') + '.txt'), flush = () => fs.writeFileSync(OUT, L.join('\n') + '\n');   // свой файл на набор классов: не затирать прежний отчёт
  const KINDS = []; for (let m = 1; m < 16; m++) KINDS.push([...'КЛРА'].filter((_, i) => m & (1 << i)).join(''));
  KINDS.sort((a, b) => a.length - b.length || a.localeCompare(b));
  const BEST_L = { Эсминец: ['Л', 'Тяж', 'корма'], Крейсер: ['Л3', 'Сред', 'нос'], Линкор: ['Л3', 'Сред', 'нос'], Дредноут: ['Л3', 'Сред', 'нос'] };
  L.push('СМЕШАННЫЕ СБОРКИ. ' + new Date().toISOString().slice(0, 10) + '. node tools/battle-types.js --mix. Бой 12 на 12, ИИ — с тактикой лучевых звеньев (2026-12-28).');
  L.push('Состав: К кинетика, Л лучи 2 ур., Р ракеты, А ангары 2 ур. (четверть свободных слотов, целыми палубами); ставка — Сред (двигатели 22 %, щиты 12 % свободных слотов),');
  L.push('Быстр (двигатели 35 %), Щит (щиты 30 %); питание — генераторы; раскладка «нос». Счёт — как в фазе 1 (−0,5…1,5), 2 боя на пару со сменой сторон.');
  L.push('Столбцы на корабль: ' + statHead, '');
  for (const cls of arg('classes', 'Эсминец,Крейсер,Линкор').split(',')) {
    const fm = FORMS.find(x => x[1] === cls)[0], mk = (wk, sp, lay = 'нос') => { const C = compose(fm, wk, sp, 'Ген', 'средняя'); return C && (C.guns.length || (C.hangars || []).length) ? design(C, lay) : null; };
    const refs = [mk('К', 'Сред'), mk(...BEST_L[cls]), mk('Р', 'Сред')].filter(Boolean);
    const cand = []; for (const wk of KINDS.concat(formOf(fm).length >= 6 ? ['Л3'] : [])) for (const sp of ['Сред', 'Быстр', 'Щит']) { const d = mk(wk, sp); if (d && !cand.some(x => JSON.stringify(x.decks) === JSON.stringify(d.decks))) cand.push(d); }
    const R = await Promise.all(cand.map(async d => { const ms = await Promise.all(refs.map(r => r.name === d.name ? null : match(d, r, false))); const real = ms.filter(Boolean);
      return { d, ms, score: real.reduce((a, m) => a + m.score, 0) / Math.max(1, real.length), win: real.reduce((a, m) => a + m.win, 0), n: real.reduce((a, m) => a + m.n, 0), all: { my: [].concat(...real.map(m => m.my)) } }; }));
    R.sort((a, b) => b.score - a.score);
    L.push('═════ ' + cls.toUpperCase() + ' — ' + cand.length + ' составов против: ' + refs.map(sh).join('; ') + ' ═════');
    L.push('   ' + pd('сборка', 30) + pd('счёт', 7) + pd('побед', 8) + refs.map(r => lp(sh(r).replace(/^[^ ]+ /, '').slice(0, 14), 15)).join('') + '   разгон   ' + statHead);
    for (const x of R) L.push('   ' + pd(sh(x.d).replace(/ Ген нос$/, ''), 30) + pd(x.score.toFixed(2), 7) + pd(x.win + '/' + x.n, 8) + x.ms.map(m => lp(m ? m.score.toFixed(2) : '—', 15)).join('') + lp(totals(x.d).accel.toFixed(1), 8) + '   ' + statRow(x.all));
    L.push(''); flush(); console.error(cls + ': ' + battles + ' боёв, ' + Math.round((Date.now() - t0) / 1000) + ' с');
  }
  L.push('Боёв ' + battles + (errors ? ', ошибок ' + errors : '') + ', ' + Math.round((Date.now() - t0) / 60000) + ' мин.'); flush();
  for (const w of workers) w.kill(); console.error('записано: ' + path.relative(ROOT, OUT));
})();
else // ИТОГОВАЯ РЕЗУЛЬТАТИВНОСТЬ ОРУДИЙ (слово пользователя 2026-12-28: «считаем итоговую результативность орудий, полную статистику»): по каждому классу
// (эсминец, крейсер, линкор, дредноут) все боевые сборки библиотеки этого класса (типовые, лучевые лучшие, смешанные, дальние) против трёх эталонов класса
// (кинетика К Сред, лучшие лучи, ракеты Р Сред), 2 боя на пару (зерно 1 и 2, стороны поменяны); копится по орудию «вид × уровень»: нажатия, снаряды и импульсы,
// попадания, урон в палубы, в щиты, по аппаратам, сбито ракет и аппаратов, промахи, оборванные очереди, ожидание сектора, огонь по своим, энергия лучей.
//   node tools/battle-types.js --guns [--classes=Эсминец,Крейсер,Линкор,Дредноут]
if (process.argv.includes('--guns')) (async () => {
  const t0 = Date.now(), L = [], OUT = path.join(ROOT, 'docs/Замеры', new Date().toISOString().slice(0, 10) + '-орудия-итог.txt'), flush = () => fs.writeFileSync(OUT, L.join('\n') + '\n');
  const BEST_L = { Эсминец: ['Л', 'Тяж', 'корма'], Крейсер: ['Л3', 'Сред', 'нос'], Линкор: ['Л3', 'Сред', 'нос'], Дредноут: ['Л3', 'Сред', 'нос'] };
  const ALL = {}, add = (T, W) => { for (const id in W) { const a = T[id] = T[id] || {}; for (const f in W[id]) a[f] = (a[f] || 0) + W[id][f]; } };
  const fmtRow = (id, w, battles) => { const [key, t] = id.split('@'), tier = +t, sz = G.partSlotSize(tier, key), price = G.partPrice(key, tier) || 0;
    const dmg = (w.dmg || 0) + (w.dmgSh || 0), per = w.n || 1, presses = w.shots || 0;
    const shotsOut = w.shells || w.pulses || presses * (GUN_HITS_PER_PRESS[key] || 1);
    const tail = key === 'hangar' ? '   аппаратов ' + f((w.craftN || 0) / per, 1) + ' на ангар, потеряно ' + f((w.craftLost || 0) / Math.max(1, w.craftN || 0) * 100, 0) + ' %' : '';
    return '   ' + pd(G.SHIP_PART[key].name.replace(' орудие', '') + ' ' + tier + ' ур.', 22) + lp(f(per / Math.max(1, battles), 1), 7) + lp(f(presses / per, 1), 8) + lp(f(shotsOut / per, 1), 8) +
      lp(f((w.hits || 0) / Math.max(1, shotsOut) * 100, 0) + ' %', 8) + lp(f((w.flakHits || 0) / per, 1), 7) +
      lp(f((w.dmg || 0) / per, 0), 8) + lp(f((w.dmgSh || 0) / per, 0), 8) + lp(f(dmg ? (w.dmgSh || 0) / dmg * 100 : 0, 0) + ' %', 7) + lp(f((w.dmgCraft || 0) / per, 1), 7) +
      lp(f(((w.aaKill || 0) + (w.aaKillFlak || 0)) / per, 2), 7) + lp(f((w.ff || 0) / per, 1), 7) + lp(f((w.burstCut || 0) / per, 1), 7) + lp(f((w.arcWait || 0) / per, 0), 7) +
      lp(f(presses ? dmg / presses : 0, 1), 8) + lp(f(dmg / per / sz, 0), 8) + lp(f(price ? dmg / per / price * 1000 : 0, 2), 8) + lp(w.energy ? f(dmg / w.energy * 1000, 1) : '—', 8) + tail; };
  const GUN_HITS_PER_PRESS = { gun_kinetic: 12, gun_energy: 2, gun_missile: 1 };
  const head = '   ' + pd('орудие', 22) + lp('орудий/бой', 7) + lp('нажатий', 8) + lp('выстр.', 8) + lp('точн.', 8) + lp('подрыв', 7) + lp('в палубы', 8) + lp('в щиты', 8) + lp('щитом', 7) +
    lp('аппар.', 7) + lp('сбито', 7) + lp('своим', 7) + lp('оборв.', 7) + lp('ждал,с', 7) + lp('за нажат', 8) + lp('на слот', 8) + lp('на 1000кр', 8) + lp('на 1000эн', 8);
  L.push('ИТОГОВАЯ РЕЗУЛЬТАТИВНОСТЬ ОРУДИЙ. ' + new Date().toISOString().slice(0, 10) + '. node tools/battle-types.js --guns. Бой 12 на 12, ядро BattleSim (спад луча — линейный, тактика лучевых звеньев).');
  L.push('Сборки класса из библиотеки (типовые, лучевые лучшие, смешанные, дальние) против эталонов класса (К Сред, лучшие лучи, Р Сред), 2 боя на пару. Все числа — НА ОДНО ОРУДИЕ за бой,');
  L.push('кроме «орудий/бой» (сколько таких орудий в среднем на бою). Точность — попаданий на выстрел (кинетика — снаряд, луч — импульс, ракета — ракета); «подрыв» — неконтактные');
  L.push('Ангар — как орудие: его урон — урон его аппаратов, «нажатия» — выстрелы аппаратов; в конце строки — аппаратов на ангар и доля потерянных.');
  L.push('попадания кинетики; «щитом» — доля урона, принятая щитами; «за нажатие», «на слот», «на 1 000 крипты цены орудия», «на 1 000 энергии» (лучи) — урон в палубы + в щиты.', '');
  for (const cls of arg('classes', 'Эсминец,Крейсер,Линкор,Дредноут').split(',')) {
    const fm = FORMS.find(x => x[1] === cls)[0], mk = (wk, sp, lay = 'нос') => { const C = compose(fm, wk, sp, 'Ген', 'средняя'); return C && design(C, lay); };
    const refs = [mk('К', 'Сред'), mk(...BEST_L[cls]), mk('Р', 'Сред')].filter(Boolean);
    const decksN = formOf(fm).length, pool = G.SHIP_LIBRARY.filter(d => (d.typ || d.beam || d.far) && d.decks.length === decksN && !/^Тип (Охрана|Экспедиционный) /.test(d.name) && (G.gunMounts(d).length || G.designPlaced(d).some(q => q.key === 'hangar')));
    const T = {}; let nb = 0;
    await Promise.all(pool.map(d => Promise.all(refs.map(r => r.name === d.name ? null : Promise.all([run(d, r, 1), run(r, d, 2)]).then(rs => { for (const x of rs) { if (x.err) { errors++; console.error(x.err); continue; } nb++; battles++; add(T, x.gA); add(T, x.gB); add(ALL, x.gA); add(ALL, x.gB); } })))));
    L.push('═════ ' + cls.toUpperCase() + ' — сборок ' + pool.length + ', боёв ' + nb + ' ═════', head);
    for (const id of Object.keys(T).sort()) L.push(fmtRow(id, T[id], nb));
    L.push(''); flush(); console.error(cls + ': ' + battles + ' боёв, ' + Math.round((Date.now() - t0) / 1000) + ' с');
  }
  L.push('═════ ВСЕ КЛАССЫ ВМЕСТЕ — боёв ' + battles + ' ═════', head);
  for (const id of Object.keys(ALL).sort()) L.push(fmtRow(id, ALL[id], battles));
  L.push('', 'Боёв ' + battles + (errors ? ', ошибок ' + errors : '') + ', ' + Math.round((Date.now() - t0) / 60000) + ' мин.'); flush();
  for (const w of workers) w.kill(); console.error('записано: ' + path.relative(ROOT, OUT));
})();
else // ПРОВЕРКА ОДНОЙ ПАРЫ на других зёрнах: --duel="Тип Линкор Л3 Сред ГенАкк один борт|Тип Линкор К Сред Ген нос" --seeds=3,4 (поле — 4 системы без потоков по кругу)
if (arg('duel')) (async () => {
  const all = {}; if (arg('extra')) for (const d of JSON.parse(fs.readFileSync(arg('extra'), 'utf8'))) all[d.name] = d;   // --extra=файл.json — замороженные сборки (до правки чисел)
  for (const [fm] of FORMS) for (const C of comps(fm, 'средняя')) for (const lay of Object.keys(LAYOUTS)) { const d = design(C, lay); if (d && !all[d.name]) all[d.name] = d; }
  // смешанные (--mix): все сочетания К / Л / Р / А × ставка Сред / Быстр / Щит, питание — генераторы
  for (const [fm] of FORMS) for (let m = 1; m < 16; m++) { const wk = [...'КЛРА'].filter((_, i) => m & (1 << i)).join('');
    for (const sp of ['Сред', 'Быстр', 'Щит']) { const C = compose(fm, wk, sp, 'Ген', 'средняя'); if (!C || !(C.guns.length || (C.hangars || []).length)) continue;
      for (const lay of Object.keys(LAYOUTS)) { const d = design(C, lay); if (d && !all[d.name]) all[d.name] = d; } } }
  const seeds = arg('seeds', '3,4').split(',').map(Number);
  for (const pair of arg('duel').split(';')) { const [a, b] = pair.split('|').map(n => all[n] || libD(n)); if (!a || !b) { console.log('нет сборки: ' + pair); continue; }
    const R = await Promise.all([].concat(...seeds.map(s => [run(a, b, s).then(r => ({ r, sw: 0 })), run(b, a, s).then(r => ({ r, sw: 1 }))])));
    let sc = 0, w = 0, l = 0, ds = []; for (const { r, sw } of R) { const mine = sw ? 1 : 0, wv = r.winner == null ? 0.5 : r.winner === mine ? 1 : 0; sc += wv + ((sw ? r.hpB : r.hpA) - (sw ? r.hpA : r.hpB)) / 2; if (wv === 1) w++; if (wv === 0) l++; ds.push((sw ? r.B : r.A).dist); }
    console.log(sh(a) + ' против ' + sh(b) + ': счёт ' + (sc / R.length).toFixed(2) + ', побед ' + w + ', поражений ' + l + ' из ' + R.length + ', дистанция ' + ds.map(x => f(x, 1)).join(' / ')); }
  for (const w of workers) w.kill();
})();
else (async () => {
  const t0 = Date.now(), L = [], OUT = path.join(ROOT, 'docs/Замеры', new Date().toISOString().slice(0, 10) + '-бой-расположение.txt');
  const flush = () => fs.writeFileSync(OUT, L.join('\n') + '\n');
  L.push('ТИПОВЫЕ СБОРКИ И РАСПОЛОЖЕНИЕ МОДУЛЕЙ. ' + new Date().toISOString().slice(0, 10) + '. node tools/battle-types.js --sec=' + SEC + ' --classes=' + CLASSES.join(','));
  L.push('Бой — 12 на 12 (4 звена по 3 одной сборки), ядро BattleSim, ИИ AI.FACE = ' + G.BattleSim.AI.FACE + ', предел ' + SEC + ' с. Поле — 2 системы с полем астероидов и 0 метеорных потоков (зерно 1 и 2).');
  L.push('Счёт боя сборки — победа 1 / предел 0,5 / поражение 0 + (остаток прочности своих − чужих) ÷ 2, то есть от −0,5 до 1,5. Фаза 1 — 2 боя на пару (зерно 1 и 2, стороны поменяны), фаза 2 — 4 боя (оба зерна × обе стороны).');
  L.push('Столбцы на корабль: живых (из 12) · урон в палубы · в щиты · получено · нажатий орудий · ждали сектор, с · медленная зарядка лучей, с · средняя дистанция до ближайшего врага в активной фазе, а. е. · погибли от цитадели при целых палубах (кораблей)', '');
  L.push(...energyReport(), '');
  for (const cls of CLASSES) {
    const fm = FORMS.find(x => x[1] === cls)[0], CS = comps(fm, 'средняя'), base = CS.map(C => ({ C, d: design(C, 'нос') })).filter(x => x.d);
    L.push('═════ ' + cls.toUpperCase() + ' (' + fm + ', ' + (formOf(fm).length) + ' палуб) ═════');
    L.push('   СОСТАВЫ (раскладка «нос»): разгон · выработка · привод · лучи на зарядке · запас · цена · палубы');
    for (const { C, d } of base) { const { t, accel, price } = totals(d); L.push('      ' + pd(sh(d), 38) + lp(accel.toFixed(1), 6) + lp(f(t.energySupply), 7) + lp(f(t.energyDrive), 7) + lp(f(C.lNeed), 7) + lp(f(t.energyStore), 8) + lp(f(price), 11) + '   ' + brief(d)); }
    // эталоны класса: средняя скорость каждого вида оружия; у крейсера — ещё «Щитоносец Скоростной» и «Лучевой Рейдер Реактор» библиотеки (6 палуб)
    // нет средней скорости этого вида (у корвета все скорости сходятся в одну) — первый состав вида; составов не больше шести — каждый с каждым
    const pickRef = (wk, pw) => base.find(x => x.C.wk === wk && x.C.sp === 'Сред' && x.C.pw === pw) || base.find(x => x.C.wk === wk);
    const refs = base.length <= 6 ? base.map(x => x.d) : [pickRef('К', 'Ген'), pickRef('Л', 'ГенАкк'), pickRef('Р', 'Ген'), pickRef('КЛ', 'ГенАкк')].filter(Boolean).map(x => x.d);
    if (cls === 'Крейсер') for (const n of ['Щитоносец Скоростной', 'Лучевой Рейдер Реактор']) { const d = libD(n); if (d && d.decks.length === 6) refs.push(d); }
    L.push('', '   ФАЗА 1 — СОСТАВЫ против эталонов (' + refs.map(sh).join('; ') + '), счёт против каждого:');
    const P1 = await Promise.all(base.map(async x => { const ms = await Promise.all(refs.map(r => r.name === x.d.name ? null : match(x.d, r, false)));
      const real = ms.filter(Boolean); return { ...x, ms, score: real.reduce((a, m) => a + m.score, 0) / Math.max(1, real.length), all: { my: [].concat(...real.map(m => m.my)) } }; }));
    P1.sort((a, b) => b.score - a.score);
    L.push('      ' + pd('сборка', 38) + pd('счёт', 7) + refs.map(r => lp(sh(r).replace(/ Сред | нос$/g, ' ').slice(0, 14), 15)).join('') + '   ' + statHead);
    for (const x of P1) L.push('      ' + pd(sh(x.d), 38) + pd(x.score.toFixed(2), 7) + x.ms.map(m => lp(m ? m.score.toFixed(2) : '—', 15)).join('') + '   ' + statRow(x.all));
    console.error(cls + ': фаза 1 — ' + battles + ' боёв, ' + Math.round((Date.now() - t0) / 1000) + ' с'); flush();
    // фаза 2: лучевой, кинетический и лучший прочий состав — во всех раскладках
    const pick = [P1.find(x => fam(x.C) === 'Л'), P1.find(x => fam(x.C) === 'К')]; const other = P1.find(x => !pick.includes(x)); if (other) pick.push(other);
    if (formOf(fm).length < 2) { L.push('', '   ФАЗА 2 — у корвета одна палуба: раскладывать нечего.', ''); flush(); continue; }
    for (const x of pick.filter(Boolean)) {
      const lays = [], seen = new Set();
      for (const lay of Object.keys(LAYOUTS)) { const d = design(x.C, lay); if (!d) continue; const k = JSON.stringify(d.decks); if (seen.has(k)) continue; seen.add(k); lays.push({ lay, d }); }
      const rival = pick.find(y => y && fam(y.C) !== fam(x.C) && (fam(x.C) === 'Л' ? fam(y.C) === 'К' : fam(y.C) === 'Л')) || pick.find(y => y && y !== x);
      L.push('', '   ФАЗА 2 — РАСКЛАДКИ состава «' + sh(x.d).replace(/ нос$/, '') + '» (' + lays.length + ' разных), каждая с каждой и против «' + sh(rival.d) + '»:');
      if (lays.length < 2) { L.push('      раскладки совпадают — сравнивать нечего'); continue; }
      const S = lays.map(() => ({ s: 0, n: 0, my: [] })), RR = {};
      const pairs = []; for (let i = 0; i < lays.length; i++) for (let j = i + 1; j < lays.length; j++) pairs.push([i, j]);
      await Promise.all(pairs.map(async ([i, j]) => { const m = await match(lays[i].d, lays[j].d, true); RR[i + ':' + j] = m.score; RR[j + ':' + i] = 1 - m.score;
        S[i].s += m.score; S[i].n++; S[j].s += 1 - m.score; S[j].n++; }));   // счёт B ≈ 1 − счёт A (ничья 0,5 ↔ 0,5; прочность — с обратным знаком)
      const VR = await Promise.all(lays.map(l => match(l.d, rival.d, true)));
      const order = lays.map((l, i) => i).sort((a, b) => S[b].s / S[b].n - S[a].s / S[a].n);
      L.push('      ' + pd('раскладка', 16) + pd('между собой', 13) + pd('против', 8) + order.map(i => lp(lays[i].lay.slice(0, 9), 10)).join('') + '   ' + statHead + ' (против «' + sh(rival.d).slice(0, 20) + '»)');
      for (const i of order) L.push('      ' + pd(lays[i].lay, 16) + pd((S[i].s / S[i].n).toFixed(2), 13) + pd(VR[i].score.toFixed(2), 8) + order.map(j => lp(i === j ? '·' : RR[i + ':' + j].toFixed(2), 10)).join('') + '   ' + statRow(VR[i]));
      for (const i of order) L.push('         ' + pd(lays[i].lay, 16) + brief(lays[i].d));
      console.error(cls + ' · ' + sh(x.d) + ': фаза 2 — ' + battles + ' боёв, ' + Math.round((Date.now() - t0) / 1000) + ' с'); flush();
    }
    L.push('');
  }
  L.push('Боёв ' + battles + (errors ? ', ошибок ' + errors : '') + ', ' + Math.round((Date.now() - t0) / 60000) + ' мин.');
  flush(); for (const w of workers) w.kill(); console.error('записано: ' + path.relative(ROOT, OUT));
})();
