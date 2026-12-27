#!/usr/bin/env node
// ПРОГОН БОЯ БЕЗ ЭКРАНА (План «Боевая комната», этап 2; ТЗ §10): настоящий код игры + js/battle-sim.js в одном контексте node.
// Этап 2 — проверка мира боя: расстановка двух зеркальных флотов, корабли из сборок, полёт по простым приказам (звенья идут навстречу,
// ведомые держат строй, у цели — стоп). Ничего не пишет.
//   node tools/battle.js [--seed=N] [--sec=60]
//   node tools/battle.js --ai [--seed=N] [--sec=900] [--log] — этап 5: бой 12 на 12 под ИИ, итог по сторонам и по оружию
//   node tools/battle.js --cal --seeds=1-12 [--jobs=6] [--report] — этап 6: бои по зёрнам параллельно, сводка; --report — полный отчёт в docs/Замеры
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame(), tbl = G.__tbl;
for (const f of ['js/streams.js', 'js/scene3d.js', 'js/battle-sim.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var '), G, { filename: f });
const arg = k => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : null; };
const seed = +(arg('seed') || 1), SEC = +(arg('sec') || 60), DT = 0.05;
const S = G.BattleSim;
// ТЕСТОВЫЕ СБОРКИ (этап 6, слово пользователя 2026-12-26: «чтоб тест был чистым, сначала протестируем бой только на кинетическом и лазерном
// оружии; их эффективность должна быть почти равной — лазеры только за счёт расстояния должны выигрывать и проигрывать, если сталкиваются со
// щитами; кинетическое выигрывает на близких дистанциях и проигрывает на дальности, если не хватает скорости сократить дистанцию»): один
// корпус (Лучевой Рейдер Скоростной: реактор 3, четыре двигателя), четыре орудия 2 ур. одного вида; «щ» — два щита 2 ур. (нос и левый борт)
// вместо брони. Живут только в прогоне — библиотеку игры не трогают.
// ПИТАНИЕ — ГЕНЕРАТОР (слово пользователя 2026-12-27: «пока исключи корабли с реакторами из теста, пусть бьются на генераторах корабли»): на палубе реактора —
// генератор 2 ур. и два аккумулятора; ТА1 / ТА2 / ТА3 — носители библиотеки с той же заменой.
const TEST_DESIGNS = (() => { const GEN_DECK = ['generator@2', 'battery', 'battery'], LIB = typeof G !== 'undefined' ? G.SHIP_LIBRARY : SHIP_LIBRARY; const mk = (name, gun, sh) => ({ name, kind: 'military', battle: true, test: true, decks: [
  [2, 2, GEN_DECK], [3, 3, ['engine', 'engine', 'engine', 'engine']],
  [3, 4, [gun + '@2', gun + '@2']], [1, 4, [gun + '@2', gun + '@2']],
  [1, 3, ['life_support', 'cargo'].concat(sh ? ['shield@2'] : ['armor', 'armor'])],
  // кинетике аккумуляторы не нужны — на их место пятое орудие (слово пользователя 2026-12-26: «лучи занимают место, так что кинетики можно поставить
  // больше на то же число модулей и подавить плотностью огня, если подойти»)
  [2, 3, ['life_support', 'radar'].concat(gun === 'gun_kinetic' ? [gun + '@2'] : ['battery', 'battery']).concat(sh ? ['shield@2'] : ['armor', 'armor'])]] });
  // «0» — без аккумуляторов: вместо двух — броня (запас — только накопители реактора и щитов)
  const nb = d => Object.assign({}, d, { name: d.name + '0', decks: d.decks.map(k => k[0] === 2 && k[1] === 3 ? [2, 3, k[2].map(m => m === 'battery' ? 'armor' : m)] : k) });
  const L = [mk('ТК', 'gun_kinetic', false), mk('ТЛ', 'gun_energy', false), mk('ТКщ', 'gun_kinetic', true), mk('ТЛщ', 'gun_energy', true)];
  // ТР / ТРщ — тот же корпус, четыре ракетных 2 ур. (шаг ракет, слово пользователя 2026-12-26: «далее смотрим на ракеты, добавив их по тем же принципам»)
  const carrier = (name, from) => { const C = LIB.find(x => x.name === from); return { name, kind: 'military', battle: true, test: true, decks: C.decks.map(k => k[2].some(m => /^reactor_atomic/.test(m)) ? [k[0], k[1], GEN_DECK.slice()] : [k[0], k[1], k[2].slice()]) }; };
  return L.concat([nb(L[1]), nb(L[3]), mk('ТР', 'gun_missile', false), mk('ТРщ', 'gun_missile', true),
    carrier('ТА1', 'Носитель Истребителей'), carrier('ТА2', 'Носитель Штурмовой'), carrier('ТА3', 'Носитель Торпедный')]); })();
// --laserK / --kinK / --misK — множитель урона вида орудия только в прогоне (подбор отношений, этап 6); в игру не пишется
if (arg('shieldK')) for (let i = 0; i < 3; i++) G.SHIELD_CAP[i] *= +arg('shieldK');   // ёмкость щитов × K (только в прогоне)
for (const [k, g] of [['laserK', 'gun_energy'], ['kinK', 'gun_kinetic'], ['misK', 'gun_missile']]) if (arg(k)) G.GUN_BASE[g] = G.GUN_BASE[g].map(v => v * +arg(k));
// --evadeK — уклонение аппаратов от луча × K, --asK — урон штурмовика × K (только в прогоне, калибровка «камень — ножницы — бумага»)
if (arg('evadeK')) for (const t of [1, 2, 3]) G.CRAFT_KIND[t].evade *= +arg('evadeK');
if (arg('asK')) G.CRAFT_KIND[2].dmgK = (G.CRAFT_KIND[2].dmgK || 1) * +arg('asK');
// --laserE — энергия луча на зарядку × K (только в прогоне)
if (arg('laserE')) G.PART_ENERGY_VALUE.gun_energy = G.PART_ENERGY_VALUE.gun_energy.map(v => v * +arg('laserE'));
for (const d of TEST_DESIGNS) if (!G.SHIP_LIBRARY.some(x => x.name === d.name)) G.SHIP_LIBRARY.push(d);
// --aiset=FACE=ready,FACE_SH=2 — числа и режимы ИИ боя (BattleSim.AI) только в прогоне (опыты тактик)
if (arg('aiset')) for (const kv of arg('aiset').split(',')) { const [k, v] = kv.split(':').length > 1 ? kv.split(':') : kv.split('~'); S.AI[k] = isNaN(+v) ? v : +v; }
// --designs=<файл.json> — свои сборки только в прогоне (перебор компоновок, tools/battle-fit.js)
if (arg('designs')) for (const d of JSON.parse(fs.readFileSync(arg('designs'), 'utf8'))) if (!G.SHIP_LIBRARY.some(x => x.name === d.name)) G.SHIP_LIBRARY.push(d);
// --fleet="ТК*3,ТК*3|ТЛ*3,ТЛ*3": звенья стороны А | стороны Б (имя*число кораблей в звене; несколько имён в звене — через +: «ТК+ТЛ+ТЛ»)
const parseFleet = spec => spec.split('|').map(side => side.split(',').map(w => w.includes('*') ? Array(+w.split('*')[1]).fill(w.split('*')[0]) : w.split('+')));
const FLEET = arg('fleet') ? parseFleet(arg('fleet')) : null;
const battleOpt = () => ({ seed, gseed: 1, tbl, ai: true, wings: FLEET ? FLEET[0] : arg('wings') === 'typed' ? S.WINGS_TYPED : undefined, wingsB: FLEET ? FLEET[1] || FLEET[0] : undefined, sep: arg('sep') ? +arg('sep') : undefined });
const B = S.create({ seed, gseed: 1, tbl });
const AU = G.AU, f1 = x => x.toFixed(1).replace('.', ','), au = x => f1(x / AU) + ' а.е.';
if (process.argv.includes('--cal')) { calibrate(); }
else if (process.argv.includes('--ai') && process.argv.includes('--json')) { aiJson(); process.exit(0); }
else if (process.argv.includes('--ai')) { aiBattle(); process.exit(0); }
if (!process.argv.includes('--cal')) {
if (process.argv.includes('--range')) { rangeTest(); process.exit(0); }
if (process.argv.includes('--crash')) { crashTest(); process.exit(0); }
if (process.argv.includes('--nuke')) { nukeTest(); process.exit(0); }

console.log(`БОЙ #${seed}: звезда ${B.star.name} (id ${B.star.id}), радиус системы ${au(B.sys.radius)}, флоты на ${au(B.sep)} друг от друга`);
console.log(`центр боя ${au(Math.hypot(B.center.x, B.center.y))} от звезды; звеньев ${B.wings.length}, кораблей ${B.ships.length}\n`);
for (const W of B.wings) {
  console.log(`сторона ${W.side} · звено ${W.id}:`);
  for (const id of W.ships) { const s = S.ship(B, id);
    console.log(`  #${s.id} ${s.design.padEnd(26)} (${au(s.x)}, ${au(s.y)}) курс ${f1(s.heading * 180 / Math.PI)}° · высота ${f1(s.h)} · длина ${f1(s.len)} · разгон ${f1(s.accel)} · поворот ${s.turnW.toFixed(2)} рад/с · раскр. ${s.turnSpin.toFixed(2)} с · палуб ${s.decks.length} · щитов ${s.shields.length} · орудий ${s.guns.length}`); }
}
// приказы: ведущие звеньев — к точке на 0,3 дистанции от своего края (встречный выход), ведомые — в строй
for (const W of B.wings) {
  const [lead, ...rest] = W.ships, s = S.ship(B, lead), sgn = W.side ? -1 : 1;
  S.order(B, lead, { kind: 'move', wing: true, x: s.x + B.axis.x * sgn * B.sep * 0.3, y: s.y + B.axis.y * sgn * B.sep * 0.3 });
  for (const id of rest) S.order(B, id, { kind: 'follow', id: lead });
}
console.log('\nвремя  живых   между флотами   разброс звеньев (макс. от центра звена, ед.)        скорость ведущих, ед./с');
for (let n = 0, t = 0; t <= SEC + 1e-9; t += DT, n++) {
  if (n % Math.round(10 / DT) === 0) { const m = S.summary(B);
    console.log(`${String(Math.round(m.t)).padStart(4)} с  ${m.alive.join(':')}  ${au(m.gap).padStart(12)}   ${m.spread.map(x => f1(x).padStart(6)).join('')}   ${B.wings.map(W => f1(Math.hypot(S.ship(B, W.ships[0]).vx, S.ship(B, W.ships[0]).vy))).join(' ')}`); }
  S.step(B, DT);
}
const st = B.ships.map(s => s.stats.thrustSec);
console.log(`\nтяга: в среднем ${f1(st.reduce((a, x) => a + x, 0) / st.length)} с из ${SEC} с; у цели ведущие стоят: ${B.wings.map(W => f1(Math.hypot(S.ship(B, W.ships[0]).vx, S.ship(B, W.ships[0]).vy))).join(' ')} ед./с`);
}

// ПРОВЕРКА СТРЕЛЬБЫ ПО МИШЕНИ (этап 3): стрелок в начале координат, мишень — неподвижная или идёт поперёк линии огня; мишень не стреляет.
// Для каждой сборки — на нескольких дальностях: выстрелы, снаряды, попадания, урон по палубам и щитам, разрушенные палубы и секторы удара.
function rangeTest() {
  const shooters = (arg('who') || 'Штурмовик Охраны,Ракетный Сторож,Лучевой Рейдер Скоростной').split(','), target = arg('target') || 'Щитоносец Дальний';
  const SEC_T = +(arg('sec') || 30), vt = +(arg('vt') || 0);
  for (const who of shooters) for (const k of [0.3, 0.6, 0.9]) {
    const B = S.create({ seed, gseed: 1, tbl, wings: [[who], [target]] });
    const me = B.ships.find(s => s.side === 0 && s.design === who), tg = B.ships.find(s => s.side === 1 && s.design === target);
    for (const s of B.ships) if (s !== me && s !== tg) s.dead = true;           // в бою по одному с каждой стороны
    const R = Math.max(...me.guns.map(g => g.range)), D = R * k;
    // --at=belt — стрелок и мишень в поле астероидов (вдоль пояса), --at=stream — у частицы метеорного потока; иначе у звезды
    let ox = 0, oy = 0, ux = 1, uy = 0; const at = arg('at');
    if (at === 'belt') { const f = B.sys.planets.find(p => p.type === 'asteroid' && p.sectors); if (f) { ox = f.a; oy = 0; ux = 0; uy = 1; } }
    if (at === 'stream') { const o = (B.sys.streams || [])[0]; if (o) { let q = null; G.Streams.each(o, 0, 50, (x, y) => { if (!q) q = { x, y }; }); if (q) { ox = q.x - D / 2; oy = q.y; } } }
    Object.assign(me, { x: ox, y: oy, vx: 0, vy: 0, heading: Math.atan2(uy, ux) }); Object.assign(tg, { x: ox + ux * D, y: oy + uy * D, vx: -uy * vt, vy: ux * vt, heading: Math.atan2(uy, ux) + Math.PI / 2 });
    tg.guns = []; me.target = tg.id; S.order(B, me.id, { kind: 'hold' }); S.order(B, tg.id, { kind: 'hold' });
    for (let t = 0; t < SEC_T; t += DT) { S.step(B, DT); if (!S.alive(tg)) break; }
    const W = me.stats.w || {}, row = Object.entries(W).map(([g, x]) => g.replace('gun_', '') + ': залпов ' + (x.shots || 0) + (x.shells ? ', снарядов ' + x.shells : '') + (x.pulses ? ', импульсов ' + x.pulses : '') +
      ', попаданий ' + (x.hits || 0) + (x.rocks ? ', в камни ' + x.rocks : '') + (x.streamPop ? ', детонаций в потоке ' + x.streamPop : '') + (x.rockHit ? ', ракет в камни ' + x.rockHit : '') + (x.streamLost ? ', ракет погасил поток ' + x.streamLost : '') + (x.rockBlock ? ', лучей в камни ' + x.rockBlock : '') + (x.nearHits ? ' + рядом ' + x.nearHits : '') + (x.shells ? ' (' + Math.round(100 * (x.hits || 0) / x.shells) + ' %)' : '') + ', урон ' + f1(x.dmg || 0)).join(' · ');
    const secs = {}; for (const d of tg.decks) if (d.dmg > 0) secs[d.sector] = (secs[d.sector] || 0) + d.dmg;
    console.log(who + ' → ' + target + ' на ' + Math.round(k * 100) + ' % дальности (' + au(D) + ')' + (vt ? ', цель поперёк ' + vt + ' ед./с' : '') + ': ' + (row || 'не стрелял') +
      ' | щиты погасили ' + f1(tg.stats.shieldAbsorb || 0) + ', палубам ' + f1(tg.stats.dmgTaken || 0) + ', разрушено палуб ' + tg.decks.filter(d => d.dead).length + '/' + tg.decks.length +
      ', секторы ' + JSON.stringify(Object.fromEntries(Object.entries(secs).map(([a, b]) => [a, Math.round(b)]))) + (tg.dead ? ', МИШЕНЬ ПОГИБЛА на ' + f1(tg.deadT) + ' с' : '') +
      (me.stats.tooClose ? ', ракеты: слишком близко' : '') + (me.stats.holdFire ? ', не стрелял — свои на линии ' + me.stats.holdFire : ''));
  }
}

// СТОЛКНОВЕНИЯ (этап 4): два корабля лоб в лоб на разных скоростях сближения; и разные высоты (слои) — не сталкиваются.
function duel(a, b) {
  const B = S.create({ seed, gseed: 1, tbl, wings: [[a], [b]] });
  const A = B.ships.find(s => s.side === 0 && s.design === a), Z = B.ships.find(s => s.side === 1 && s.design === b);
  for (const s of B.ships) if (s !== A && s !== Z) s.dead = true;
  A.guns = []; Z.guns = []; B.noHazards = true; return { B, A, Z };
}
function crashTest() {
  const pairs = [[G.PLAYER_START_DESIGN, G.PLAYER_START_DESIGN], ['Штурмовик Охраны', 'Щитоносец Дальний'], ['Перехватчик Юркий', 'Щитоносец Дальний']];
  console.log('K удара = ' + S.kCollide().toExponential(2) + ' (эталон: две «' + G.PLAYER_START_DESIGN + '» на c/3 разбивают друг друга)');
  for (const [a, b] of pairs) for (const v of [3, 30, 300, 3000, G.SHIP_LIGHT / 3]) {
    const { B, A, Z } = duel(a, b), dur = s => s.decks.reduce((x, d) => x + d.dur, 0), left = s => s.decks.reduce((x, d) => x + d.dur - d.dmg, 0);
    const same = A.h === Z.h;
    Object.assign(A, { x: -A.r - Z.r - 1, y: 0, vx: v / 2, vy: 0, heading: 0 }); Object.assign(Z, { x: 0, y: 0, vx: -v / 2, vy: 0, heading: Math.PI });
    Z.h = A.h;                                                                    // в одном слое — чтобы столкнулись (разные слои — ниже)
    for (let t = 0; t < 2; t += DT) S.step(B, DT);
    console.log((a + ' × ' + b).padEnd(44) + ' на ' + (v >= 1000 ? f1(v / G.SHIP_LIGHT * 100) + ' % c' : v + ' ед./с (' + Math.round(v * G.KMS_PER_UNIT) + ' км/с)') +
      ': прочность ' + Math.round(left(A)) + '/' + dur(A) + (A.dead ? ' ПОГИБ' : '') + ' и ' + Math.round(left(Z)) + '/' + dur(Z) + (Z.dead ? ' ПОГИБ' : '') + ', ударов ' + (A.stats.collisions || 0));
  }
  { const { B, A, Z } = duel('Перехватчик Юркий', 'Щитоносец Дальний');
    Object.assign(A, { x: -10, y: 0, vx: 20, vy: 0 }); Object.assign(Z, { x: 0, y: 0, vx: 0, vy: 0 });
    for (let t = 0; t < 2; t += DT) S.step(B, DT);
    console.log('разные слои: Перехватчик (высота ' + f1(A.h) + ') сквозь Щитоносца (' + f1(Z.h) + ') — ударов ' + (A.stats.collisions || 0)); }
}
// ВЗРЫВ РЕАКТОРА (этап 4): у корабля разрушают палубу с реактором; рядом — корабли на долях радиуса волны (один со щитом), второй — с реактором
// (цепь). Печать: что разрушено у взорвавшегося, урон соседям, щит, цепь, обломки.
function nukeTest() {
  for (const who of ['Лучевой Рейдер', 'Лучевой Рейдер Скоростной', 'Рейдер Дальний']) {
    const B = S.create({ seed, gseed: 1, tbl, wings: [[who, 'Штурмовик Охраны', 'Щитоносец Дальний'], ['Штурмовик Охраны', 'Лучевой Рейдер', 'Штурмовик Охраны']] });
    const X = B.ships.find(s => s.side === 0 && s.design === who); if (!X) { console.log(who + ': нет в бою'); continue; }
    for (const s of B.ships) { s.guns = []; s.vx = s.vy = 0; s.order = { kind: 'hold' }; } B.noHazards = true;
    const deck = X.decks.find(d => (d.mods || []).some(m => G.modKey(m) === 'reactor_atomic')), tier = Math.max(...deck.mods.filter(m => G.modKey(m) === 'reactor_atomic').map(G.modTier));
    const R = S.WAVE_HULLS[tier - 1] * X.len, others = B.ships.filter(s => s !== X);
    others.forEach((s, i) => { const k = [0.2, 0.5, 0.8, 1.2, 0.35][i % 5], a = i * 1.3; s.x = X.x + Math.cos(a) * R * k; s.y = X.y + Math.sin(a) * R * k; s.h = X.h; s._k = k; });
    deck.dmg = deck.dur; deck.dead = true; B.pend.push({ s: X, d: deck });
    for (let t = 0; t < 4; t += DT) S.step(B, DT);
    const left = s => s.decks.reduce((x, d) => x + d.dur - d.dmg, 0), dur = s => s.decks.reduce((x, d) => x + d.dur, 0);
    console.log(who + ' (реактор ' + tier + ' ур., волна ' + f1(R) + ' ед.): ' + (X.vapor ? 'РАЗНЕСЁН целиком' : 'разрушено палуб ' + X.decks.filter(d => d.dead).length + '/' + X.decks.length + (X.dead ? ', погиб' : '')) + ', обломков ' + B.debris.length);
    for (const s of others) console.log('   ' + s.design.padEnd(26) + ' на ' + Math.round(s._k * 100) + ' % радиуса: прочность ' + Math.round(left(s)) + '/' + dur(s) + (s.stats.shieldAbsorb ? ', щит погасил ' + f1(s.stats.shieldAbsorb) : '') + (s.stats.reactorBlast ? ', ЦЕПЬ: взорвался сам' : '') + (s.dead ? ', погиб' : '') + (s.stats.debrisHits ? ', обломков ' + s.stats.debrisHits : ''));
  }
}

// БОЙ ПОД ИИ (этап 5): оба флота — ИИ звеньев, до конца боя или SEC; печать раз в 30 с, итог по сторонам, по оружию, отход.
function aiBattle() {
  const SECA = +(arg('sec') || 900), B2 = S.create(battleOpt()), t0 = Date.now();
  console.log(`БОЙ ИИ #${seed}: ${B2.star.name}, флоты на ${au(B2.sep)}`);
  const hp = s => s.decks.reduce((a, d) => a + Math.max(0, d.dur - d.dmg), 0), hp0 = s => s.decks.reduce((a, d) => a + d.dur, 0);
  const line = () => { const r = [0, 1].map(k => { const L = B2.ships.filter(s => s.side === k), A = L.filter(S.alive);
    return `${A.length}/${L.length} (ушли ${L.filter(s => s.fled).length}, отход ${A.filter(s => s.mode === 'flee').length}) прочн. ${Math.round(100 * A.reduce((a, s) => a + hp(s), 0) / Math.max(1, L.reduce((a, s) => a + hp0(s), 0)))} %`; });
    console.log(`${String(Math.round(B2.t)).padStart(4)} с  А: ${r[0]}   Б: ${r[1]}   снарядов в полёте ${B2.shots.length}  счёт ${f1((Date.now() - t0) / 1000)} с`); };
  for (let n = 0; B2.t < SECA && !B2.over; n++) { if (n % Math.round(30 / DT) === 0) line(); S.step(B2, DT); }
  line();
  const act = B2.activeT0 != null ? B2.t - B2.activeT0 : 0;
  console.log(`\nконец: ${B2.over ? 'бой окончен, победа ' + (B2.winner == null ? 'ничья' : B2.winner ? 'Б' : 'А') : 'время вышло'} · всего ${f1(B2.t)} с · активная фаза ${f1(act)} с (с первого попадания) · счёт ${f1((Date.now() - t0) / 1000)} с`);
  for (const k of [0, 1]) { const L = B2.ships.filter(s => s.side === k), W = {}; let kills = 0, fr = 0, ms = 0, pick = 0, coll = 0, tc = 0, hold = 0;
    for (const s of L) { kills += s.stats.kills || 0; fr += s.stats.dmgFriendly || 0; ms += s.stats.missilesShot || 0; pick += s.stats.aaPick || 0; coll += s.stats.collisions || 0; tc += s.stats.tooClose || 0; hold += s.stats.holdFire || 0;
      for (const [g, x] of Object.entries(s.stats.w || {})) { const w = W[g] = W[g] || {}; for (const [kk, v] of Object.entries(x)) w[kk] = (w[kk] || 0) + v; } }
    console.log(`\nсторона ${k ? 'Б' : 'А'}: убито врагов ${kills}, урон своим ${f1(fr)}, ракет сбито ${ms}, выборов ПВО ${pick}, столкновений ${coll}, «близко для ракеты» ${tc}, «свой на линии» ${hold}`);
    for (const [g, w] of Object.entries(W)) console.log(`  ${g.padEnd(12)} нажатий ${w.shots || 0}, снарядов/импульсов ${w.shells || w.pulses || 0}, попаданий ${w.hits || 0}${w.nearHits ? ' + рядом ' + w.nearHits : ''}, урон ${f1(w.dmg || 0)}${w.aaHits ? ', по ракетам ' + w.aaHits : ''}${w.streamPop ? ', поток ' + w.streamPop : ''}${w.rockBlock ? ', камень ' + w.rockBlock : ''}`);
    for (const s of L) console.log(`    #${String(s.id).padEnd(3)}${s.design.padEnd(27)} ${s.dead ? 'погиб ' + f1(s.deadT) + ' с (' + s.deadWhy + ')' : s.fled ? 'ушёл ' + f1(s.fledT) + ' с (' + s.fledWhy + ')' : 'жив ' + (s.mode || '')} прочн. ${Math.round(100 * hp(s) / hp0(s))} %, патронов ${Object.entries(s.ammo).map(([a, v]) => a + ' ' + Math.round(v)).join(' ')}`); }
  if (process.argv.includes('--log')) for (const e of B2.log.filter(e => e.ev !== 'deck')) console.log(JSON.stringify(e));
}

// ПОДГОНКА (этап 6): итог одного боя одной строкой JSON (--ai --json) и сводка по многим зёрнам параллельно (--cal --seeds=1-12 [--jobs=6]).
// Ничего не пишет: подгонка — правкой чисел в data.js / battle-sim.js и повтором.
function aiResult(B2) {
  const hp = s => s.decks.reduce((a, d) => a + Math.max(0, d.dur - d.dmg), 0), hp0 = s => s.decks.reduce((a, d) => a + d.dur, 0);
  const W = {}, why = {}; let aaKills = 0, mis = 0, pick = 0, fr = 0, ammo0 = 0, ammo1 = 0, dmgAll = 0, collide = 0;
  for (const s of B2.ships) {
    aaKills += s.stats.missilesShot || 0; pick += s.stats.aaPick || 0; fr += s.stats.dmgFriendly || 0; collide += s.stats.collisions || 0;
    for (const [g, x] of Object.entries(s.stats.w || {})) { const w = W[g] = W[g] || {}; for (const [k, v] of Object.entries(x)) w[k] = (w[k] || 0) + v; }
    for (const [k, v] of Object.entries(s.ammo)) if (/^weapon/.test(k)) { ammo1 += v; ammo0 += v + 0; }
    ammo0 += s.stats.ammoUsed || 0;
    const end = s.dead ? 'dead:' + s.deadWhy : s.fled ? 'fled:' + s.fledWhy : 'alive';
    why[end] = (why[end] || 0) + 1;
  }
  for (const w of Object.values(W)) dmgAll += w.dmg || 0;
  mis = (W.gun_missile || {}).shots || 0;
  return {
    seed: B2.seed, t: B2.t, act: B2.activeT0 != null ? B2.t - B2.activeT0 : 0, t0: B2.activeT0, over: !!B2.over, winner: B2.winner,
    alive: [0, 1].map(k => B2.ships.filter(s => s.side === k && S.alive(s)).length),
    hpLeft: [0, 1].map(k => Math.round(100 * B2.ships.filter(s => s.side === k && S.alive(s)).reduce((a, s) => a + hp(s), 0) / B2.ships.filter(s => s.side === k).reduce((a, s) => a + hp0(s), 0))),
    W, why, aaKills, mis, pick, fr, collide, ammoUsedPct: ammo0 ? Math.round(100 * (ammo0 - ammo1) / ammo0) : 0, dmgAll,
    ships: shipRecs(B2), tl: B2.tl || [], quiet: B2.quiet || {}, quietD: B2.quietD || {}, press: B2.press || [],
  };
}
function aiJson() {
  const SECA = +(arg('sec') || 900), B2 = S.create(battleOpt());
  const hp = s => s.decks.reduce((a, d) => a + Math.max(0, d.dur - d.dmg), 0), hp0 = s => s.decks.reduce((a, d) => a + d.dur, 0);
  B2.tl = []; const H0 = B2.ships.reduce((a, s) => a + hp0(s), 0);
  // почему молчат (после 120 с активной фазы, раз в 5 с по каждому кораблю в бою) и нажатия по отрезкам 30 с
  B2.quiet = {}; B2.quietD = {}; B2.press = []; let lastP = 0;
  const presses = () => B2.ships.reduce((a, s) => a + Object.values(s.stats.w || {}).reduce((b, w) => b + (w.shots || 0), 0), 0);
  const why = s => {
    if (s.mode === 'flee') return 'отход (молчит)';
    const G2 = s.guns.filter(g => !g.dead); if (!G2.length) return 'все орудия разрушены';
    const ok = G2.filter(g => (s.ammo['weapon' + g.tier] || 0) >= (G.GUN_AMMO[g.key] || 0) && (!G.GUN_CELL[g.key] || (s.ammo['energy' + g.tier] || 0) >= G.GUN_CELL[g.key]));
    if (!ok.length) return 'нет боеприпасов';
    const foes = B2.ships.filter(o => S.alive(o) && o.side !== s.side); if (!foes.length) return 'врагов нет';
    const d = Math.min(...foes.map(o => Math.hypot(o.x - s.x, o.y - s.y))), inR = ok.filter(g => d <= g.range);
    const k = !inR.length ? 'враг дальше дальности' : inR.every(g => g.key === 'gun_missile' && d < S.missileMin(g.tier)) ? 'близко для ракет' : 'может стрелять';
    const q = B2.quietD[k] = B2.quietD[k] || { n: 0, d: 0, r: 0 }; q.n++; q.d += d; q.r += Math.max(...ok.map(g => g.range));
    return k;
  };
  for (let n = 0; B2.t < SECA && !B2.over; n++) {
    if (n % Math.round(5 / DT) === 0) {
      B2.tl.push({ t: B2.t, hp: B2.ships.filter(S.alive).reduce((a, s) => a + hp(s), 0), hp0: H0 });
      if (B2.activeT0 != null && B2.t - B2.activeT0 >= 120) for (const s of B2.ships.filter(S.alive)) { const k = why(s); B2.quiet[k] = (B2.quiet[k] || 0) + 1; }
    }
    if (n % Math.round(30 / DT) === 0) { const p = presses(); B2.press.push({ t: B2.t - (B2.activeT0 ?? B2.t), n: p - lastP }); lastP = p; }
    S.step(B2, DT);
  }
  B2.tl.push({ t: B2.t, hp: B2.ships.filter(S.alive).reduce((a, s) => a + hp(s), 0), hp0: H0 });
  console.log(JSON.stringify(aiResult(B2)));
}
function calibrate() {
  const cp = require('child_process'), [a, b] = (arg('seeds') || '1-12').split('-').map(Number), jobs = +(arg('jobs') || 6), sec = arg('sec') || 900;
  const seeds = []; for (let k = a; k <= (b || a); k++) seeds.push(k);
  const res = [], t0 = Date.now(); let next = 0, running = 0;
  const pct = (x, y) => y ? (100 * x / y).toFixed(1).replace('.', ',') + ' %' : '—';
  const done = () => {
    res.sort((x, y) => x.seed - y.seed);
    if (process.argv.includes('--report')) { writeReport(res, process.argv.slice(2).join(' ')); return; }
    console.log('зерно  актив. фаза  исход         живы  прочн.%  патронов израсх.  ПВО сбито/ракет  урон: кинет / ракеты / лучи');
    for (const r of res) { const d = k => Math.round((r.W[k] || {}).dmg || 0);
      console.log(`${String(r.seed).padStart(4)}   ${f1(r.act).padStart(7)} с  ${(r.over ? 'победа ' + (r.winner ? 'Б' : 'А') : 'предел').padEnd(12)}  ${r.alive.join(':').padStart(5)}  ${r.hpLeft.join('/').padStart(7)}  ${String(r.ammoUsedPct).padStart(6)} %          ${String(r.aaKills).padStart(4)}/${r.mis}        ${d('gun_kinetic')} / ${d('gun_missile')} / ${d('gun_energy')}`); }
    const acts = res.filter(r => r.over).map(r => r.act).sort((x, y) => x - y), med = acts.length ? acts[acts.length >> 1] : 0;
    const sum = {}; for (const r of res) for (const [g, w] of Object.entries(r.W)) { const s = sum[g] = sum[g] || {}; for (const [k, v] of Object.entries(w)) s[k] = (s[k] || 0) + v; }
    const why = {}; for (const r of res) for (const [k, v] of Object.entries(r.why)) why[k] = (why[k] || 0) + v;
    if (res[0] && res[0].ships) for (const k of [0, 1]) { const SS = res.flatMap(r => r.ships.filter(x => x.side === k));
      const dd = SS.reduce((a, x) => a + (x.st.dmgDecks || 0), 0), ds = SS.reduce((a, x) => a + (x.st.dmgShield || 0), 0);
      console.log(`сторона ${k ? 'Б' : 'А'} (${[...new Set(SS.map(x => x.d))].join(', ')}): нанесла в палубы ${Math.round(dd / res.length)}, в щиты ${Math.round(ds / res.length)} за бой; выжило ${SS.filter(x => x.end === 'жив').length} из ${SS.length}, погибло ${SS.filter(x => x.end === 'погиб').length}, ушло ${SS.filter(x => x.end === 'ушёл').length}`); }
    const wins = [0, 1].map(k => res.filter(r => r.over && r.winner === k).length);
    console.log(`\nактивная фаза: медиана ${f1(med)} с, среднее ${f1(acts.reduce((x, y) => x + y, 0) / Math.max(1, acts.length))} с, от ${f1(acts[0] || 0)} до ${f1(acts[acts.length - 1] || 0)} с; до предела ${res.length - acts.length} из ${res.length}; победы А / Б ${wins.join(' / ')}`);
    for (const [g, w] of Object.entries(sum)) { const n = g === 'gun_kinetic' ? w.shells : g === 'gun_energy' ? w.pulses : w.shots;
      console.log(`  ${g.padEnd(12)} нажатий ${w.shots || 0}, ${g === 'gun_kinetic' ? 'снарядов' : g === 'gun_energy' ? 'импульсов' : 'ракет'} ${n || 0}, попаданий ${w.hits || 0}${w.nearHits ? ' + рядом ' + w.nearHits : ''} (${pct(w.hits || 0, n)}), урон ${Math.round(w.dmg || 0)}${w.aaHits ? ', по ракетам ' + w.aaHits : ''}${w.streamPop ? ', поток ' + w.streamPop : ''}`); }
    console.log('  чем кончили корабли: ' + Object.entries(why).sort((x, y) => y[1] - x[1]).map(([k, v]) => k + ' ' + v).join(', '));
    console.log(`  ракет сбито ПВО ${res.reduce((x, r) => x + r.aaKills, 0)} из ${res.reduce((x, r) => x + r.mis, 0)}; урон своим ${Math.round(res.reduce((x, r) => x + r.fr, 0))}; счёт ${f1((Date.now() - t0) / 1000)} с`);
  };
  const run = () => {
    while (running < jobs && next < seeds.length) { const k = seeds[next++]; running++;
      cp.execFile(process.execPath, [__filename, '--ai', '--json', '--seed=' + k, '--sec=' + sec].concat(['wings', 'fleet', 'sep', 'laserK', 'kinK', 'misK', 'shieldK', 'name', 'designs', 'aiset', 'evadeK', 'asK', 'laserE'].filter(k => arg(k)).map(k => '--' + k + '=' + arg(k))), { maxBuffer: 1 << 24 }, (err, out) => {
        running--; try { res.push(JSON.parse(out.trim().split('\n').pop())); } catch (e) { console.log('зерно ' + k + ': ошибка ' + (err ? err.message : out.slice(0, 300))); }
        if (next < seeds.length) run(); else if (!running) done(); }); }
  };
  run();
}

// ОТЧЁТ ДЛЯ ПОДГОНКИ (этап 6, слово пользователя 2026-12-26: «мне нужно видеть все данные, и я подготовлю вопросы»): --cal --report — по всем
// зёрнам: параметры оружия и сборок, ход боя, итоги по сборкам и по оружию, причины гибели. Пишет docs/Замеры/<дата>-бой-данные.txt.
function shipRecs(B2) {
  const hp = s => s.decks.reduce((a, d) => a + Math.max(0, d.dur - d.dmg), 0), hp0 = s => s.decks.reduce((a, d) => a + d.dur, 0);
  return B2.ships.map(s => ({ craft: s.craft ? s.craft.type : 0, parent: s.craft ? s.craft.parent : 0, id: s.id, d: s.design, side: s.side, wing: s.wing, end: s.dead ? 'погиб' : s.fled ? 'ушёл' : 'жив', why: s.dead ? s.deadWhy : s.fled ? s.fledWhy : '',
    killer: s.killedBy ? (B2.ships[s.killedBy - 1] || {}).design : null, t: s.dead ? s.deadT : s.fled ? s.fledT : B2.t, hp: hp(s), hp0: hp0(s), st: s.stats, sh: s.shields.reduce((a, h) => a + h.charge, 0), sh0: s.shields.reduce((a, h) => a + h.cap, 0) }));
}
function writeReport(res, argsLine) {
  const L = [], P = (...x) => L.push(x.join('')), pad = (x, n) => String(x).padEnd(n), lp = (x, n) => String(x).padStart(n);
  const n1 = x => (Math.round(x * 10) / 10).toString().replace('.', ','), pc = (x, y) => y ? n1(100 * x / y) + ' %' : '—';
  P('БОЕВАЯ КОМНАТА — ДАННЫЕ ДЛЯ ПОДГОНКИ (этап 6). ', new Date().toLocaleDateString('sv'), '. Прогон: node tools/battle.js ', argsLine);
  P('Настоящий код игры (js/battle-sim.js + ships.js/data.js/components.js), зёрен ', res.length, ', шаг ', DT, ' с, предел ', arg('sec') || 900, ' с.');
  P('Единицы: дальность и расстояния — мировые ед. (1 а. е. = 100 ед., система — 5 000 ед.), скорость — ед./с (1 ед./с ≈ 11,4 км/с), время — игровые с.');
  P('');
  P('1. ОРУДИЯ (правила игры: data.js/components.js)');
  P('   вид          ур.  урон за попад.  попаданий/нажатие  урон за нажатие  перезарядка  дальность  скорость снаряда   разброс   прочее');
  for (const key of ['gun_kinetic', 'gun_energy', 'gun_missile']) for (const t of [1, 2, 3]) {
    const A = G.GUN_ANIM[key], hits = G.gunBurstHits ? G.gunBurstHits(key) : 1;
    const extra = key === 'gun_kinetic' ? `очередь ${A.shots} снарядов за ${A.time} с; поворот турели ${G.GUN_TURN[t - 1]} рад/с` :
      key === 'gun_energy' ? `луч ${A.time} с, удар раз в 1 с; спад урона квадратичный; ${t >= 3 ? 'насквозь' : 'до первого корпуса'}` :
      `здоровье ${G.missileHp(t)}; поворот ${G.MISSILE_TURN[t - 1]} рад/с; взрыватель ${G.MISSILE_FUSE} ед.; ближе ${Math.round(S.missileMin(t))} ед. не пускают`;
    P('   ', pad({ gun_kinetic: 'кинетика', gun_energy: 'луч', gun_missile: 'ракета' }[key], 12), lp(t, 3), lp(n1(G.gunDamage(key, t)), 14), lp(hits, 18), lp(n1(G.gunBurstDamage(key, t)), 17),
      lp(G.gunReload(key) + ' с после', 13), lp(Math.round(G.gunRange(key, t)), 11), lp(key === 'gun_energy' ? 'c' : key === 'gun_missile' ? 'разгон ' + Math.round(G.missileAccel()) + '/с²' : Math.round(G.gunSpeed(key, t)), 18),
      lp(key === 'gun_kinetic' ? '±' + n1(100 * G.GUN_SPREAD[t - 1]) + ' % расст.' : '—', 14), '   ', extra);
  }
  P('   Сектор стрельбы: кинетика ±90°, луч ±45°, ракеты — круг; по высоте ±20°. Щит: 20 / 50 / 100 по уровню, гасит лучи, взрыв ракеты рядом, волну реактора, поток.');
  P('   Боеприпас на старте: ', S.AMMO_PRESSES, ' нажатий на орудие («Оружие» его уровня, ракете — ещё энергоблок).');
  P('');
  // сборки
  const names = [...new Set(res.flatMap(r => r.ships.map(s => s.d)))];
  P('2. СБОРКИ В БОЮ (по библиотеке; урон в секунду — без промахов, щитов и ПВО: урон за нажатие ÷ перезарядку)');
  P('   сборка                       палуб  прочность  цитадель  щиты     разгон  поворот   орудия                               урон/с  выработка/двиг./пасс.');
  for (const nm of names) {
    const D = G.findDesign(nm), tot = G.shipTotals(tbl, D, 1, null, 1, 1), st = G.shipStats(D, G.designFuel(D));
    const durs = G.Colony.deckDurs({ design: nm }), cit = durs.find(x => { const [r, c] = x.key.split(':').map(Number); return G.deckSector(r, c) === G.CITADEL_SECTOR; });
    const guns = G.gunMounts(D), gl = {}; for (const g of guns) { const k = { gun_kinetic: 'К', gun_energy: 'Л', gun_missile: 'Р' }[g.key] + g.tier; gl[k] = (gl[k] || 0) + 1; }
    const dps = guns.reduce((a, g) => a + G.gunBurstDamage(g.key, g.tier) / G.gunCycle(g.key), 0), shs = G.shieldMounts(D);
    P('   ', pad(nm, 29), lp(D.decks.length, 5), lp(durs.reduce((a, x) => a + x.dur, 0), 11), lp(cit ? cit.dur : '—', 10), lp(shs.length ? shs.length + '×' + shs.map(h => h.cap).join('/') : '—', 9),
      lp(n1(st.accel || 0), 8), lp(n1(G.turnRateOf(st.accel || 0)), 8), '   ', pad(Object.entries(gl).map(([k, v]) => v + '×' + k).join(' '), 36), lp(n1(dps), 7), '   ',
      Math.round(tot.energySupply), '/', Math.round(tot.energyDrive), '/', Math.round(tot.energyPassive));
  }
  P('   Звенья (обе стороны одинаково): ', (arg('wings') === 'typed' ? S.WINGS_TYPED : S.WINGS).map(w => '[' + w.join(', ') + ']').join(' '));
  P('');
  // по зёрнам
  P('3. БОИ ПО ЗЁРНАМ');
  P('   зерно  первый урон  активная фаза  исход        осталось (корабли / прочность %)   погибло / ушло А : Б        урон: кинетика / ракеты / лучи   ракет сбито');
  for (const r of res) { const d = k => Math.round((r.W[k] || {}).dmg || 0), ss = k => r.ships.filter(s => s.side === k);
    P('   ', lp(r.seed, 4), lp(n1(r.t0 || 0) + ' с', 13), lp(n1(r.act) + ' с', 15), '  ', pad(r.over ? 'победа ' + (r.winner ? 'Б' : 'А') : 'предел', 12), lp(r.alive.join(' : ') + '  /  ' + r.hpLeft.join(' : '), 22),
      lp(ss(0).filter(s => s.end === 'погиб').length + '/' + ss(0).filter(s => s.end === 'ушёл').length + ' : ' + ss(1).filter(s => s.end === 'погиб').length + '/' + ss(1).filter(s => s.end === 'ушёл').length, 28),
      lp(d('gun_kinetic') + ' / ' + d('gun_missile') + ' / ' + d('gun_energy'), 30), lp(r.aaKills + ' из ' + r.mis, 16)); }
  const acts = res.map(r => r.act).sort((a, b) => a - b);
  P('   активная фаза: медиана ', n1(acts[acts.length >> 1]), ' с, среднее ', n1(acts.reduce((a, b) => a + b, 0) / acts.length), ' с, от ', n1(acts[0]), ' до ', n1(acts[acts.length - 1]), ' с; цель — ≈ 300 с');
  P('');
  // ход боя
  P('4. ХОД БОЯ (среднее по зёрнам; время — от первого урона от противника)');
  P('   момент     в бою (из ' + res[0].ships.length + ')   прочность в бою, % от исходной   погибших   ушедших');
  for (const at of [0, 30, 60, 90, 120, 180, 240, 300, 420, 600]) {
    let n = 0, hpk = 0, dead = 0, fled = 0;
    for (const r of res) { const T = (r.t0 || 0) + at; let h = 0, h0 = 0;
      for (const s of r.ships) { h0 += s.hp0; const gone = s.end !== 'жив' && s.t <= T; if (!gone) { n++; } if (s.end === 'погиб' && s.t <= T) dead++; if (s.end === 'ушёл' && s.t <= T) fled++; }
      const tl = r.tl.filter(x => x.t <= T).pop(); hpk += tl ? tl.hp / tl.hp0 : 1; }
    P('   ', lp(at + ' с', 6), lp(n1(n / res.length), 15), lp(n1(100 * hpk / res.length), 30), lp(n1(dead / res.length), 15), lp(n1(fled / res.length), 10));
  }
  P('');
  // по сборкам
  P('5. ИТОГИ ПО СБОРКАМ (сумма по всем зёрнам и обеим сторонам)');
  P('   сборка                       в бою  погибло  ушло  выжило  ср. жизнь после 1-го урона   нанесено (в палубы / в щиты)   получено (в палубы / щитом погашено)   убийств   своим');
  for (const nm of names) {
    const S2 = res.flatMap(r => r.ships.filter(s => s.d === nm).map(s => ({ ...s, t0: r.t0 || 0 })));
    const sum = k => S2.reduce((a, s) => a + (s.st[k] || 0), 0);
    const life = S2.filter(s => s.end !== 'жив').map(s => s.t - s.t0);
    P('   ', pad(nm, 29), lp(S2.length, 5), lp(S2.filter(s => s.end === 'погиб').length, 9), lp(S2.filter(s => s.end === 'ушёл').length, 6), lp(S2.filter(s => s.end === 'жив').length, 8),
      lp(life.length ? n1(life.reduce((a, b) => a + b, 0) / life.length) + ' с' : '—', 29), lp(Math.round(sum('dmgDecks')) + ' / ' + Math.round(sum('dmgShield')), 31),
      lp(Math.round(sum('dmgTaken')) + ' / ' + Math.round(sum('shieldAbsorb')), 40), lp(sum('kills'), 10), lp(Math.round(sum('dmgFriendly')), 8));
  }
  P('');
  // по оружию
  P('6. ОРУЖИЕ (сумма по всем зёрнам)');
  const W = {}; for (const r of res) for (const s of r.ships) for (const [g, x] of Object.entries(s.st.w || {})) { const w = W[g] = W[g] || {}; for (const [k, v] of Object.entries(x)) w[k] = (w[k] || 0) + v; }
  for (const [g, w] of Object.entries(W)) {
    const n = g === 'gun_kinetic' ? w.shells : g === 'gun_energy' ? w.pulses : w.shots;
    P('   ', { gun_kinetic: 'КИНЕТИКА', gun_energy: 'ЛУЧИ', gun_missile: 'РАКЕТЫ' }[g] || g, ': нажатий ', w.shots || 0, ', ', g === 'gun_kinetic' ? 'снарядов ' : g === 'gun_energy' ? 'импульсов ' : 'ракет ', n || 0,
      ', попаданий в корабли врага ', w.hits || 0, (w.nearHits ? ' + взрывов рядом ' + w.nearHits : ''), ' (', pc(w.hits || 0, n), '), урон ', Math.round(w.dmg || 0), ' (', n1((w.dmg || 0) / Math.max(1, w.shots || 0)), ' за нажатие)',
      w.hits ? ', ср. дистанция попадания ' + Math.round((w.hitDist || 0) / w.hits) + ' ед.' : '');
    const extra = []; if (w.aaHits) extra.push('попаданий по ракетам ' + w.aaHits); if (w.streamPop) extra.push('снарядов сдетонировало в потоке ' + w.streamPop);
    if (w.streamLost) extra.push('ракет потеряно в потоке ' + w.streamLost); if (w.rockBlock) extra.push('лучей упёрлось в камень ' + w.rockBlock); if (w.miss) extra.push('промахов/вышли за дальность ' + w.miss);
    if (extra.length) P('      ', extra.join('; '));
  }
  const tot = k => res.reduce((a, r) => a + r.ships.reduce((b, s) => b + (s.st[k] || 0), 0), 0);
  P('   ПВО: ракет сбито ', tot('missilesShot'), ' из ', res.reduce((a, r) => a + r.mis, 0), '; решений ПВО (орудие взяло ракету) ', tot('aaPick'));
  P('   Не стреляли: «близко для ракеты» (шагов) ', tot('tooClose'), ', «свой на линии огня» (шагов) ', tot('holdFire'), '; урон своим ', Math.round(tot('dmgFriendly')), '; столкновений ', tot('collisions'), '; ударов камней ', tot('rocks'), '; секунд в потоке ', Math.round(tot('streamSec')));
  P('');
  // ПОЛНАЯ СВОДКА ПО ВИДАМ ОРУЖИЯ И ПЕРЕХВАТ (вопросы пользователя 2026-12-26: «нужна будет полная статистика — процент урона по каждому типу
  // оружия»; «сколько ракет и чем перехвачено»). Орудия кораблей и аппаратов ангара — раздельно; урон по аппаратам — отдельным столбцом.
  // аппараты — по виду (слова пользователя 2026-12-26: «в статистике не хватает урона аппаратов по кораблям» — «и другим объектам»)
  { const WK = {}, KL = {}; for (const r of res) for (const s of r.ships) { const kk0 = s.craft ? 'c' + s.craft : null;
      for (const [g, x] of Object.entries(s.st.w || {})) { const key = kk0 || g, w = WK[key] = WK[key] || {}; for (const [kk, v] of Object.entries(x)) w[kk] = (w[kk] || 0) + v; }
      for (const g of Object.keys(s.st.w || {}).slice(0, 1)) { const key = kk0 || g, L = KL[key] = KL[key] || { s: 0, c: 0 }; if (kk0 || Object.keys(s.st.w).length === 1) { L.s += s.st.killsShip || 0; L.c += s.st.killsCraft || 0; } } }
    const NM = { gun_kinetic: 'кинетика', gun_energy: 'лучи', gun_missile: 'ракеты', c1: 'истребители (луч)', c2: 'штурмовики (кинетика)', c3: 'бомбардировщики (торпеды)' }, nm = k => NM[k] || k;
    const keys = ['gun_kinetic', 'gun_energy', 'gun_missile', 'c1', 'c2', 'c3'].filter(k => WK[k]);
    const sum = f => keys.reduce((a, k) => a + (f(WK[k]) || 0), 0), dAll = sum(w => w.dmg), sAll = sum(w => w.dmgSh), cAll = sum(w => w.dmgCraft);
    const ffNo = tot('ff_wave') + tot('ff_blast') + tot('ff_impact'), ffAll = sum(w => w.ff) + ffNo;
    P('6а. УРОН ПО ВИДАМ ОРУЖИЯ — ПОЛНАЯ СВОДКА (сумма по зёрнам; доля — от всего урона этого столбца)');
    P('   вид                          нажатий   попаданий (доля)   в палубы кораблей врага   в щиты врага        по аппаратам врага   по своим        сбито ракет   уничтожено кораблей / аппаратов*');
    for (const k of keys) { const w = WK[k], gk = k === 'c1' ? 'gun_energy' : k === 'c2' ? 'gun_kinetic' : k === 'c3' ? 'gun_missile' : k, n = gk === 'gun_kinetic' ? w.shells : gk === 'gun_energy' ? w.pulses : w.shots, L = KL[k];
      P('   ', pad(nm(k), 27), lp(w.shots || 0, 8), lp((w.hits || 0) + (w.nearHits ? '+' + w.nearHits : '') + ' (' + pc((w.hits || 0) + (w.nearHits || 0), n) + ')', 19),
        lp(Math.round(w.dmg || 0) + ' (' + pc(w.dmg || 0, dAll) + ')', 26), lp(Math.round(w.dmgSh || 0) + ' (' + pc(w.dmgSh || 0, sAll) + ')', 18),
        lp(Math.round(w.dmgCraft || 0) + ' (' + pc(w.dmgCraft || 0, cAll) + ')', 21), lp(Math.round(w.ff || 0), 11), lp((w.aaKill || 0) + (w.aaKillFlak || 0), 14), lp(L ? L.s + ' / ' + L.c : '—', 18)); }
    P('   * уничтожено — по кораблям одного вида оружия и по аппаратам (у кораблей с разным оружием добивание не делится по видам)');
    P('   ', pad('без оружия (волна реактора, взрыв рядом, столкновения)', 56), lp('по своим ' + Math.round(ffNo), 46));
    P('   всего: в палубы врага ', Math.round(dAll), ', в щиты ', Math.round(sAll), ', по аппаратам ', Math.round(cAll), ', по своим ', Math.round(ffAll), ' (', pc(ffAll, dAll + ffAll), ' всего урона по палубам)');
    const mis = res.reduce((a, r) => a + r.mis, 0), down = tot('missilesShot'), M = WK.gun_missile || {}, MC = WK.c3 || {};
    P('');
    P('6б. ПЕРЕХВАТ РАКЕТ (ракеты кораблей и торпеды бомбардировщиков вместе)');
    P('   пущено ', mis, ', сбито всего ', down, ' (', pc(down, mis), '); долетело и попало ', (M.hits || 0) + (MC.hits || 0), ' + рядом ', (M.nearHits || 0) + (MC.nearHits || 0));
    if (MC.shots) P('   из них торпеды бомбардировщиков: пущено ', MC.shots, ', сбито ', MC.shotDown || 0, ' (', pc(MC.shotDown || 0, MC.shots), '), попали ', MC.hits || 0, ' + рядом ', MC.nearHits || 0, '; ракеты кораблей: пущено ', M.shots || 0, ', сбито ', M.shotDown || 0, ' (', pc(M.shotDown || 0, M.shots || 0), ')');
    P('   кем сбито               сбито   доля сбитых   взято на прицел ПВО (решений)   выстрелов по ракетам   попаданий по ракетам');
    for (const [k, lab] of [['gun_energy', 'лучи кораблей'], ['gun_kinetic', 'кинетика кораблей'], ['c1', 'истребители (луч)'], ['c2', 'штурмовики (кинетика)']]) { const w = WK[k]; if (!w) continue;
      const beam = k === 'gun_energy' || k === 'c1', kill = (w.aaKill || 0) + (w.aaKillFlak || 0), shots = beam ? (w.aaFire || 0) : (w.aaShells || 0), hit = beam ? (w.aaBeam || 0) : (w.aaHits || 0) + (w.aaFlak || 0);
      P('   ', pad(lab, 24), lp(kill, 6), lp(pc(kill, down), 13), lp(w.aaPick || 0, 32), lp(shots, 23), lp(hit, 23), !beam && (w.aaKillFlak || 0) ? '   (подрывом рядом ' + w.aaKillFlak + ')' : ''); }
    P('');
    // ПРОСТОЙ ВНЕ СЕКТОРА (слово пользователя 2026-12-27: «у лучей уже угол атаки; возможно, ещё проблема в том, что корабли слишком быстро вращаются и
    // угол атаки не играет роли»): сколько секунд орудие корабля ждало, пока цель войдёт в его сектор (arcWait), на орудие за бой и в доле активной фазы.
    { const N = {}, act = res.reduce((x, r) => x + (r.act || 0), 0);
      for (const r of res) for (const x of r.ships) if (!x.craft) for (const p of G.designPlaced(G.findDesign(x.d))) if (/^gun_/.test(p.key)) N[p.key] = (N[p.key] || 0) + 1;
      P('6г. ПРОСТОЙ ОРУДИЙ ВНЕ СЕКТОРА (цель есть, но вне сектора стрельбы; сектор: кинетика ±90°, луч ±45°, ракеты — круг)');
      for (const g of ['gun_kinetic', 'gun_energy', 'gun_missile']) { const w = WK[g]; if (!w || !N[g]) continue; const per = (w.arcWait || 0) / N[g];
        P('   ', pad(nm(g), 12), ' орудий ', lp(N[g], 5), ', простой ', lp(n1(per), 6), ' с на орудие за бой — ', pc(per * res.length, act), ' активной фазы'); }
      P('');
    }
    // ОКУПАЕМОСТЬ (слова пользователя 2026-12-26: «нужен показатель урона относительно стоимости, чтоб понять окупаемость орудий в урон» — «с учётом
    // расхода боезапаса на попадание»): цена модулей — partPrice установленных орудий (у аппаратов — их ангары), сумма по зёрнам и обеим сторонам;
    // боезапас — «Оружие» и энергоблоки по compValue уровня орудия, энергия лучей — по цене энергии в батарее 1 ур. (compValue ÷ FUEL.yield, ДОПУЩЕНИЕ:
    // энергия реактора бесплатной не считается).
    { const COST = {}, AMMO = {}, add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
      const eUnit = G.compValue('energy', 1) / G.FUEL.energy1.yield;
      for (const r of res) for (const x of r.ships) {
        if (x.craft) { const C = G.CRAFT_KIND[x.craft], k = 'c' + x.craft, w = (x.st.w || {})[C.gun] || {}, t = C.gt;
          add(AMMO, k, (w.shots || 0) * ((G.GUN_AMMO[C.gun] || 0) * G.compValue('weapon', t) + (G.GUN_CELL[C.gun] || 0) * G.compValue('energy', t)) + (C.gun === 'gun_energy' ? (x.st.gunEnergy || 0) * eUnit : 0)); continue; }
        const D = G.findDesign(x.d), tierOf = {};
        for (const p of G.designPlaced(D)) { if (/^gun_/.test(p.key)) { add(COST, p.key, G.partPrice(p.key, p.tier)); tierOf[p.key] = Math.max(tierOf[p.key] || 0, p.tier); }
          else if (p.key === 'hangar') add(COST, 'c' + p.tier, G.partPrice('hangar', p.tier)); }
        for (const [g, w] of Object.entries(x.st.w || {})) { const t = tierOf[g] || 1;
          add(AMMO, g, (w.shots || 0) * ((G.GUN_AMMO[g] || 0) * G.compValue('weapon', t) + (G.GUN_CELL[g] || 0) * G.compValue('energy', t))); }
        if (tierOf.gun_energy) add(AMMO, 'gun_energy', (x.st.gunEnergy || 0) * eUnit);
      }
      const cAllC = keys.reduce((a, k) => a + (COST[k] || 0), 0), k1 = v => (v * 1000);
      P('6в. ОКУПАЕМОСТЬ — УРОН НА 1 000 КРИПТЫ (модули — цена установленных орудий, у аппаратов — ангаров; боезапас — израсходованное за бой)');
      P('   вид                          цена модулей (доля)   боезапас   на попадание   урон в палубы / 1 000 крипты   весь урон / 1 000 крипты     то же, с боезапасом   сбито на сумму   сбитое ÷ (модули + боезапас)');
      for (const k of keys) { const w = WK[k], hits = (w.hits || 0) + (w.nearHits || 0) + (w.aaKill || 0), all = (w.dmg || 0) + (w.dmgSh || 0) + (w.dmgCraft || 0), c = COST[k] || 0, a = AMMO[k] || 0;
        P('   ', pad(nm(k), 27), lp(Math.round(c) + ' (' + pc(c, cAllC) + ')', 22), lp(Math.round(a), 11), lp(hits ? Math.round(a / hits) : '—', 15),
          lp(c ? n1(k1((w.dmg || 0) / c)) : '—', 31), lp(c ? n1(k1(all / c)) : '—', 27), lp(c + a ? n1(k1((w.dmg || 0) / (c + a))) + ' / ' + n1(k1(all / (c + a))) : '—', 24), lp(Math.round(w.downV || 0), 17), lp(c + a ? pc(w.downV || 0, c + a) : '—', 30)); }
      P('   весь урон — в палубы кораблей + в щиты + по аппаратам; «на попадание» — боезапас ÷ (попаданий + взрывов рядом + сбитых ракет); энергия луча — ', n1(eUnit), ' крипты за единицу');
      P('   сбито на сумму — сбитые ракеты по их боезапасу («Оружие» и энергоблок уровня ракеты) и уничтоженные аппараты по доле ангара (½ цены ангара ÷ аппаратов в нём)');
      P('');
    }
  }
  P('7. ЧЕМ КОНЧИЛИ КОРАБЛИ (все зёрна)');
  const why = {}; for (const r of res) for (const s of r.ships) { const k = s.end + (s.why ? ' — ' + ({ shell: 'кинетика', missile: 'ракета', beam: 'луч', blast: 'взрыв ракеты рядом', wave: 'волна реактора', reactor: 'свой реактор', rock: 'камень', stream: 'поток', impact: 'столкновение' }[s.why] || s.why) : ''); why[k] = (why[k] || 0) + 1; }
  for (const [k, v] of Object.entries(why).sort((a, b) => b[1] - a[1])) P('   ', pad(k, 34), lp(v, 4), lp(pc(v, res.length * res[0].ships.length), 9));
  P('');
  // ---------- подробности (вопросы пользователя 2026-12-26) ----------
  const WS = {}; for (const r of res) for (const s of r.ships) for (const [g, x] of Object.entries(s.st.w || {})) { const w = WS[g] = WS[g] || {}; for (const [k, v] of Object.entries(x)) w[k] = (w[k] || 0) + v; }
  const GN = { gun_kinetic: 'кинетика', gun_missile: 'ракеты', gun_energy: 'лучи' };
  P('9. ДОЛИ УРОНА ПО ОРУЖИЮ (весь урон, нанесённый врагу, + погашенный щитами + ушедший по своим)');
  const allD = Object.values(WS).reduce((a, w) => a + (w.dmg || 0), 0), allSh = Object.values(WS).reduce((a, w) => a + (w.dmgSh || 0), 0), allFF = Object.values(WS).reduce((a, w) => a + (w.ff || 0), 0);
  P('   оружие      в палубы врага (доля)     погасили щиты врага   по своим (доля всего «по своим»)   урон за попадание');
  for (const g of ['gun_kinetic', 'gun_missile', 'gun_energy']) { const w = WS[g] || {};
    P('   ', pad(GN[g], 10), lp(Math.round(w.dmg || 0) + ' (' + pc(w.dmg || 0, allD) + ')', 22), lp(Math.round(w.dmgSh || 0) + ' (' + pc(w.dmgSh || 0, allSh) + ')', 22),
      lp(Math.round(w.ff || 0) + ' (' + pc(w.ff || 0, allFF + tot('ff_wave') + tot('ff_blast') + tot('ff_impact')) + ')', 30), lp(n1((w.dmg || 0) / Math.max(1, w.hits || 0)), 18)); }
  const ffo = { волна: tot('ff_wave'), 'взрыв ракеты рядом': tot('ff_blast'), столкновения: tot('ff_impact') };
  P('   по своим без орудия: ', Object.entries(ffo).map(([k, v]) => k + ' ' + Math.round(v)).join(', '), '; всего по своим ', Math.round(allFF + ffo.волна + ffo['взрыв ракеты рядом'] + ffo.столкновения),
    ' — это ', pc(allFF + ffo.волна + ffo['взрыв ракеты рядом'] + ffo.столкновения, allD + allFF), ' всего урона по палубам');
  P('');
  const k = WS.gun_kinetic || {};
  P('10. КИНЕТИКА ПОДРОБНО');
  const toShips = [0, 1, 2, 3, 4].reduce((a, b) => a + (k['sB' + b] || 0), 0);
  P('   снарядов всего ', k.shells || 0, ': по кораблям ', toShips, ' (', pc(toShips, k.shells), '), по ракетам (ПВО) ', k.aaShells || 0, ' (', pc(k.aaShells || 0, k.shells), ')');
  P('   по кораблям — попадание по дальности до цели при выстреле:');
  ['до 100', '100–250', '250–500', '500–1000', 'дальше 1000'].forEach((nm, b) => P('     ', pad(nm, 12), ' снарядов ', lp(k['sB' + b] || 0, 7), ' (', lp(pc(k['sB' + b] || 0, toShips), 7), ' всех по кораблям)   прямых ', lp(k['hB' + b] || 0, 5), ' (', lp(pc(k['hB' + b] || 0, k['sB' + b] || 0), 7), '), подрывов рядом ', lp(k['fB' + b] || 0, 5), ' (', lp(pc(k['fB' + b] || 0, k['sB' + b] || 0), 7), ')'));
  P('   подрывов рядом с кораблями всего ', k.flakHits || 0, ', из них погасил щит ', k.flakShield || 0, '; по ракетам: подрывов рядом ', k.aaFlak || 0);
  P('   попаданий не в свою цель (в другой корабль врага) ', k.hitOther || 0, '; в своих ', k.hitOwn || 0, '; снаряды ПВО попали в корабли ', k.aaShipHit || 0);
  P('   по ракетам: попаданий ', k.aaHits || 0, ' из ', k.aaShells || 0, ' (', pc(k.aaHits || 0, k.aaShells || 0), '), сбито ракет ', tot('missilesShot'));
  P('   сдетонировало в потоке ', k.streamPop || 0, ' (', pc(k.streamPop || 0, k.shells), ')');
  P('   Попадание одного снаряда по корпусу радиуса r на расстоянии d при разбросе ±s·d (s = 2 / 1,5 / 1 %): ≈ π·r²·0,5 ÷ (2·s·d)² —');
  for (const d of [100, 250, 500, 833]) P('     d = ', lp(d, 4), ': r 1,6 (Штурмовик) — ', pc(Math.min(1, Math.PI * 1.6 * 1.6 * 0.5 / Math.pow(2 * 0.02 * d, 2)), 1), ', r 3 (Щитоносец) — ', pc(Math.min(1, Math.PI * 9 * 0.5 / Math.pow(2 * 0.02 * d, 2)), 1));
  P('');
  const m = WS.gun_missile || {};
  P('11. РАКЕТЫ — ЧЕМ КОНЧИЛАСЬ КАЖДАЯ');
  const mout = { 'прямое попадание во врага': m.hits || 0, 'попадание в своего': m.hitOwn || 0, 'сбита ПВО': m.shotDown || 0, 'сгорела в потоке': m.streamLost || 0,
    'цель погибла или ушла раньше': m.lostTarget || 0, 'ушла за дальность (промах)': m.miss || 0 };
  const sumO = Object.values(mout).reduce((a, b) => a + b, 0);
  for (const [nm, v] of Object.entries(mout)) P('     ', pad(nm, 30), lp(v, 6), lp(pc(v, m.shots || 0), 9));
  P('     ', pad('в полёте к концу боя', 30), lp((m.shots || 0) - sumO, 6), lp(pc((m.shots || 0) - sumO, m.shots || 0), 9));
  P('   взрывов рядом с уроном (неконтактный взрыватель, по кораблям) ', m.nearHits || 0, '; урон ракет в палубы ', Math.round(m.dmg || 0), ', погашено щитами ', Math.round(m.dmgSh || 0));
  P('   «близко для ракеты» — шагов (0,05 с) отказа ', tot('tooClose'), ' ≈ ', n1(tot('tooClose') * 0.05 / Math.max(1, res.length)), ' корабле-секунд за бой');
  P('');
  // РАКЕТЫ ПО КЛАССАМ (слово пользователя 2026-12-26: «ракеты нужно разбивать на классы в подробной статистике»): ракеты кораблей по уровню пусковой
  // (наибольший уровень ракетных модулей сборки) и торпеды бомбардировщиков отдельно.
  P('11а. РАКЕТЫ ПО КЛАССАМ');
  { const MK = {}; for (const r of res) for (const x of r.ships) { const w = (x.st.w || {}).gun_missile; if (!w) continue;
      const k = x.craft ? 'торпеды (бомбардировщики, 3 ур.)' : 'ракеты ' + Math.max(1, ...G.designPlaced(G.findDesign(x.d)).filter(p => p.key === 'gun_missile').map(p => p.tier)) + ' ур.';
      const o = MK[k] = MK[k] || {}; for (const [kk, v] of Object.entries(w)) o[kk] = (o[kk] || 0) + v; }
    P('   класс                              пущено   попали (+ рядом)   сбиты ПВО   за дальность   цель пропала   урон в палубы   в щиты   по аппаратам   урон на ракету');
    for (const [k, o] of Object.entries(MK).sort()) { const n = o.shots || 0;
      P('   ', pad(k, 34), lp(n, 7), lp((o.hits || 0) + ' + ' + (o.nearHits || 0) + ' (' + pc((o.hits || 0) + (o.nearHits || 0), n) + ')', 19), lp((o.shotDown || 0) + ' (' + pc(o.shotDown || 0, n) + ')', 13),
        lp((o.miss || 0) + ' (' + pc(o.miss || 0, n) + ')', 15), lp(o.lostTarget || 0, 15), lp(Math.round(o.dmg || 0), 16), lp(Math.round(o.dmgSh || 0), 9), lp(Math.round(o.dmgCraft || 0), 15), lp(n1(((o.dmg || 0) + (o.dmgSh || 0) + (o.dmgCraft || 0)) / Math.max(1, n)), 17)); }
    if (!Object.keys(MK).length) P('   ракет в бою не было');
  }
  P('');
  const e = WS.gun_energy || {};
  P('12. ЛУЧИ — ВЕС ИМПУЛЬСА');
  const avgShip = res.flatMap(r => r.ships).reduce((a, s) => a + s.hp0, 0) / Math.max(1, res.flatMap(r => r.ships).length);
  const durs = []; for (const nm of names) for (const x of G.Colony.deckDurs({ design: nm })) durs.push(x.dur); const avgDeck = durs.reduce((a, b) => a + b, 0) / Math.max(1, durs.length);
  const perHit = (e.dmg || 0) / Math.max(1, e.hits || 0), perHitAll = ((e.dmg || 0) + (e.dmgSh || 0)) / Math.max(1, e.hits || 0);
  P('   импульсов ', e.pulses || 0, ', попаданий ', e.hits || 0, '; урон в палубы на попадание ', n1(perHit), ', вместе с погашенным щитом ', n1(perHitAll));
  P('   средняя палуба в бою — ', n1(avgDeck), ' прочности: импульс снимает ', pc(perHit, avgDeck), ' палубы; средний корабль — ', n1(avgShip), ': импульс — ', pc(perHit, avgShip), ' корабля');
  P('   погашено щитами ', Math.round(e.dmgSh || 0), ' — ', pc(e.dmgSh || 0, (e.dmg || 0) + (e.dmgSh || 0)), ' всего урона лучей; спад по дальности: урон × (1 − (d ÷ дальность)²), ср. дистанция ', Math.round((e.hitDist || 0) / Math.max(1, e.hits || 0)), ' ед.');
  P('');
  P('13. КТО ЧЕМ БЬЁТ (урон в палубы врага по сборке и оружию, сумма по зёрнам)');
  for (const nm of names) { const S2 = res.flatMap(r => r.ships.filter(s => s.d === nm)), w = {}; for (const s of S2) for (const [g, x] of Object.entries(s.st.w || {})) w[g] = (w[g] || 0) + (x.dmg || 0);
    const t2 = Object.values(w).reduce((a, b) => a + b, 0); P('   ', pad(nm, 29), lp(Math.round(t2), 6), '   ', Object.entries(w).map(([g, v]) => GN[g] + ' ' + Math.round(v) + ' (' + pc(v, t2) + ')').join(', ')); }
  P('');
  P('14. ПОЧЕМУ МОЛЧАТ (после 120 с активной фазы, проверка раз в 5 с по каждому кораблю в бою; сумма по зёрнам)');
  const Q = {}, QD = {}; for (const r of res) { for (const [kk, v] of Object.entries(r.quiet)) Q[kk] = (Q[kk] || 0) + v; for (const [kk, v] of Object.entries(r.quietD)) { const q = QD[kk] = QD[kk] || { n: 0, d: 0, r: 0 }; q.n += v.n; q.d += v.d; q.r += v.r; } }
  const QN = Object.values(Q).reduce((a, b) => a + b, 0);
  for (const [kk, v] of Object.entries(Q).sort((a, b) => b[1] - a[1])) P('     ', pad(kk, 24), lp(v, 6), lp(pc(v, QN), 9), QD[kk] ? '   ближайший враг в среднем ' + Math.round(QD[kk].d / QD[kk].n) + ' ед., наибольшая дальность своих орудий ' + Math.round(QD[kk].r / QD[kk].n) + ' ед.' : '');
  P('   нажатий всех кораблей за 30 с, окончившиеся к моменту N с от первого урона (среднее по зёрнам):');
  const PB = {}; for (const r of res) for (const p of r.press) { const b = Math.round(p.t / 30) * 30; if (b <= 0) continue; PB[b] = (PB[b] || 0) + p.n; }
  P('     ', Object.keys(PB).map(Number).sort((a, b) => a - b).slice(0, 20).map(b => 'к ' + b + ' с: ' + n1(PB[b] / res.length)).join(' · '));
  P('');
  // ---------- ангары (этап 10) ----------
  if (res.some(r => r.ships.some(x => x.craft))) {
    P('15. АНГАРЫ (сумма по зёрнам; стоимость — partPrice, аппараты — половина цены ангара, слово пользователя: «50 % стоимости ангара — это его корабли»)');
    const price = (key, t) => G.partPrice(key, t) || 0, HP = t => price('hangar', t), CK = G.CRAFT_KIND;
    for (const k of [0, 1]) {
      const SS = res.flatMap(r => r.ships.filter(x => x.side === k)); if (!SS.some(x => x.craft)) { P('   сторона ', k ? 'Б' : 'А', ': ангаров нет'); continue; }
      const dmgOf = x => (x.st.dmgDecks || 0) + (x.st.dmgShield || 0), all = SS.reduce((a, x) => a + dmgOf(x), 0), cr = SS.filter(x => x.craft), crD = cr.reduce((a, x) => a + dmgOf(x), 0);
      let gunCost = 0, hangCost = 0;
      for (const x of SS.filter(x => !x.craft)) for (const p of G.designPlaced(G.findDesign(x.d))) { if (/^gun_/.test(p.key)) gunCost += price(p.key, p.tier); else if (p.key === 'hangar') hangCost += price('hangar', p.tier); }
      const lost = cr.filter(x => x.end === 'погиб'), lostCost = lost.reduce((a, x) => a + 0.5 * HP(x.craft) / CK[x.craft].n, 0);
      const ammo = cr.reduce((a, x) => a + (x.st.ammoUsed || 0), 0), ammoAll = SS.reduce((a, x) => a + (x.st.ammoUsed || 0), 0);
      P('   сторона ', k ? 'Б' : 'А', ': урон аппаратов ', Math.round(crD / res.length), ' за бой — ', pc(crD, all), ' урона стороны; ангары — ', pc(hangCost, hangCost + gunCost), ' цены оружия стороны (',
        Math.round(hangCost / res.length), ' из ', Math.round((hangCost + gunCost) / res.length), ' крипты за бой); потеряно аппаратов ', lost.length, ' из ', cr.length, ' на ', Math.round(lostCost / res.length), ' крипты за бой; боеприпасов аппаратами ', pc(ammo, ammoAll), ' расхода стороны');
      for (const t of [1, 2, 3]) { const c = cr.filter(x => x.craft === t); if (!c.length) continue; const w = {}; for (const x of c) for (const [, v] of Object.entries(x.st.w || {})) for (const [kk, vv] of Object.entries(v)) w[kk] = (w[kk] || 0) + vv;
        P('     ', pad(CK[t].name, 15), ' в бою ', lp(c.length, 4), ', погибло ', lp(c.filter(x => x.end === 'погиб').length, 4), ', вылетов-возвратов ', lp(c.reduce((a, x) => a + (x.st.sorties || 0), 0), 4), ', в палубы кораблей ', lp(Math.round(c.reduce((a, x) => a + (x.st.dmgDecks || 0), 0)), 5), ', в щиты ', lp(Math.round(c.reduce((a, x) => a + (x.st.dmgShield || 0), 0)), 4), ', по аппаратам ', lp(Math.round(c.reduce((a, x) => a + (x.st.dmgToCraft || 0), 0)), 4), ', урон всего ', lp(Math.round(c.reduce((a, x) => a + dmgOf(x), 0)), 6),
          ', убито кораблей ', c.reduce((a, x) => a + (x.st.killsShip || 0), 0), ', аппаратов ', c.reduce((a, x) => a + (x.st.killsCraft || 0), 0), ', нажатий ', w.shots || 0, ', попаданий ', (w.hits || 0) + (w.nearHits || 0), ', сбито ракет ', c.reduce((a, x) => a + (x.st.missilesShot || 0), 0), ', увернулись от лучей ', c.reduce((a, x) => a + (x.st.evaded || 0), 0)); }
    }
    const aaC = res.reduce((a, r) => a + r.ships.filter(x => !x.craft).reduce((b, x) => b + Object.values(x.st.w || {}).reduce((c2, w) => c2 + (w.craftEvade || 0), 0), 0), 0);
    P('   ПВО по аппаратам: лучи промахнулись (аппарат увернулся) ', aaC, ' раз');
    P('');
  }
  P('8. ДОПУЩЕНИЯ, НА КОТОРЫХ СТОИТ БОЙ (числа — battle-sim.js BattleSim.AI / PLACE, ships.js, data.js)');
  P('   ИИ: ', JSON.stringify(S.AI));
  P('   расстановка: ', JSON.stringify(S.PLACE), '; ракета попадает (оценка ИИ) — 0,35; щит подзаряжается избытком выработки, на тяге — только если хватает сверх двигателей');
  const out = arg('out') ? path.resolve(arg('out')) : path.join(ROOT, 'docs', 'Замеры', new Date().toLocaleDateString('sv') + '-бой-данные' + (arg('wings') ? '-' + arg('wings') : '') + (arg('name') ? '-' + arg('name') : '') + '.txt');
  fs.writeFileSync(out, L.join('\n') + '\n');
  console.log(L.join('\n')); console.log('\nзаписано: ' + path.relative(ROOT, out));
}
