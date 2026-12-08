// ПРОВЕРКА БОЕВОГО РЕШЕНИЯ (ТЗ §5.5): кто кого бьёт, на какой дистанции и что выгоднее —
// драться, драться до поры или бежать.
//
// Инструмент НИЧЕГО НЕ ПОДБИРАЕТ и не записывает: он гоняет настоящий код игры (js/data.js,
// js/ships.js, js/components.js, js/combat.js) на таблице из data/parts.json — ровно так, как её
// читает экран, — и печатает, что из него выходит.
//
// Запуск:  node tools/combat.js
//          node tools/combat.js --me="Фрегат Стартовый" --foe="Дредноут 2" --tier=2
//          node tools/combat.js --pack=3     (стая из трёх таких же противников)
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');

const ctx = { Math, console, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
vm.createContext(ctx);
for (const f of ['js/data.js', 'js/ships.js', 'js/components.js', 'js/parts-preset.js', 'js/combat.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/^const /gm, 'var '), ctx, { filename: f });
const G = ctx;
const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/parts.json'), 'utf8'));
const TBL = raw.table || raw;

const arg = (k, d) => {
  const a = process.argv.find(s => s.startsWith('--' + k + '='));
  return a ? a.slice(k.length + 3) : d;
};
const TIER = +arg('tier', 1);
const PACK = +arg('pack', 1);
const f = x => !isFinite(x) ? '∞' : (Math.round(x * 10) / 10).toLocaleString('ru-RU');
const pad = (s, n) => String(s).padEnd(n), padl = (s, n) => String(s).padStart(n);
const AU = G.AU;

// Корабли берём из библиотеки форм — она же стоит в конструкторе.
const LIB = G.SHIP_LIBRARY.map(d => d);
const byName = n => LIB.find(d => d.name === n) || G.SHIP_LIBRARY[0];

// Вооружённые сборки: библиотека даёт только формы, оборудование снято (ТЗ §7.0). Чтобы было чем
// стрелять, набиваем корпус орудиями САМИ — это поведение «игрока», как в tools/colony.js, а не
// числа игры: состав модулей, урон и дальности по-прежнему из ТЗ.
// Палуба в дизайне — [строка, столбец, список модулей] (ships.js designPlaced); цитадель видна по
// числу слотов. В цитадель — жизнеобеспечение и радар (как в SHIP_LIBRARY), остальное под орудия.
// role: 'gun' — всё свободное под орудия; 'runner' — половина свободного под лишние двигатели
// (корабль, рассчитанный уходить, а не драться). Это тоже поведение ИГРОКА, не число игры.
function armed(shape, gunKey, role) {
  const d = JSON.parse(JSON.stringify(shape));
  for (const deck of d.decks) {
    const [r, c] = deck;
    const slots = G.deckSlots(r, c);
    const mods = [];
    // Цитадель: жизнеобеспечение, радар, двигатель, генератор — без них корабль не летит и не видит.
    // Прочие палубы: двигатель и генератор на палубу, остальное под орудия, — чтобы тяга росла
    // вместе с корпусом, а не отставала у больших кораблей.
    if (slots === G.CITADEL_SLOTS) mods.push('life_support', 'radar', 'engine', 'generator');
    else mods.push('engine', 'generator');
    if (role === 'runner') {
      // Пара «двигатель + генератор»: один двигатель без своей энергии только съедает долю тяги.
      const pairs = Math.floor((slots - mods.length) / 2);
      for (let i = 0; i < pairs; i++) mods.push('engine', 'generator');
    }
    while (mods.length < slots) mods.push(gunKey);   // всё на 1 уровне = 1 слот на модуль
    deck[2] = mods;
  }
  d.name = shape.name + ' / ' + G.SHIP_PART[gunKey].name.toLowerCase() +
    (role === 'runner' ? ' (ходовой)' : '');
  return d;
}

console.log('БОЕВОЕ РЕШЕНИЕ (ТЗ §5.5). Компоненты ' + TIER + ' уровня, таблица data/parts.json.');
console.log('Огневая мощь — урон в секунду с учётом спада по дистанции и перезарядки ' +
  G.GUN_RELOAD + ' с; защита — прочность всех модулей; скорость — ускорение.');

console.log('\n1. ЧЕМ СТРЕЛЯЕМ: урон в секунду одного орудия на разных долях своей дальности');
console.log(pad('орудие', 24) + padl('дальность', 12) + padl('цикл', 8) +
  [0, 0.25, 0.5, 0.75, 1].map(r => padl(Math.round(r * 100) + ' %', 9)).join(''));
for (const k of ['gun_kinetic', 'gun_energy', 'gun_missile']) {
  const A = G.GUN_ANIM[k], R = G.gunRange(k, TIER), cycle = (A.time || 0) + G.GUN_RELOAD;
  const p = { guns: [{ key: k, tier: TIER, range: R, cycle, burst: G.gunBurstDamage(k, TIER) }] };
  console.log(pad(G.SHIP_PART[k].name, 24) + padl(f(R / AU) + ' а. е.', 12) + padl(cycle + ' с', 8) +
    [0, 0.25, 0.5, 0.75, 1].map(r => padl(f(G.Combat.dpsAt(p, R * r)), 9)).join(''));
}

// ---------- Пара кораблей ----------
const meShape = byName(arg('me', 'Фрегат Стартовый'));
const foeShape = byName(arg('foe', 'Эсминец Обороны'));
const me = G.Combat.profile(TBL, armed(meShape, arg('gun', 'gun_kinetic'), arg('role', 'gun')), TIER);
const foeOne = G.Combat.profile(TBL, armed(foeShape, arg('foegun', 'gun_energy'), arg('foerole', 'gun')), TIER);
const foe = G.Combat.side(Array.from({ length: PACK }, () => foeOne));

console.log('\n2. СТОРОНЫ');
console.log(pad('сторона', 44) + padl('прочность', 11) + padl('ускорение', 12) +
  padl('дальность', 12) + padl('урон/с в упор', 15));
for (const [who, s] of [['я', G.Combat.side([me])], ['противник' + (PACK > 1 ? ' ×' + PACK : ''), foe]])
  console.log(pad(who + ': ' + s.name, 44) + padl(f(s.hp), 11) + padl(f(s.accel) + ' ед./с²', 12) +
    padl(f(s.maxRange / AU) + ' а. е.', 12) + padl(f(s.dpsAt(0)), 15));

console.log('\n3. РЕШЁТКА «ТАКТИКА × ВРАЩЕНИЕ»: где держаться и чем кончится размен');
console.log(pad('тактика', 26) + pad('вращение', 18) + padl('дистанция', 12) +
  padl('мой урон/с', 12) + padl('их урон/с', 12) + padl('добью за', 11) + padl('убьют за', 11) + padl('размен', 9));
for (const r of G.Combat.matrix(me, foe))
  console.log(pad(G.Combat.TACTIC_NAME[r.tactic], 26) + pad(G.Combat.SPIN[r.spin].name, 18) +
    padl(f(r.dist / AU) + ' а. е.', 12) + padl(f(r.myDps), 12) + padl(f(r.foeDps), 12) +
    padl(f(r.ttkFoe) + ' с', 11) + padl(f(r.ttkMe) + ' с', 11) + padl(f(r.edge), 9));

const plan = G.Combat.decide(me, foe);
const STRAT = { chase: 'ПРЕСЛЕДОВАНИЕ', flee: 'УХОД ОТ БОЯ', fight: 'БОЙ ДО КОНЦА',
  'fight-flee': 'ВОЕВАТЬ, ПОТОМ УХОДИТЬ', board: 'СБЛИЖЕНИЕ ДЛЯ АБОРДАЖА' };
console.log('\n4. РЕШЕНИЕ: ' + STRAT[plan.strategy]);
console.log('   ' + plan.why);
console.log('   тактика: ' + G.Combat.TACTIC_NAME[plan.tactic] + ', вращение: ' +
  G.Combat.SPIN[plan.spin].name + ', дистанция ' + f(plan.dist / AU) + ' а. е.');
console.log('   я быстрее противника: ' + (plan.faster ? 'да' : 'нет') +
  '; на отрыв нужно ' + f(plan.breakT) + ' с и ' + Math.round(plan.keepHp * 100) + ' % прочности');
console.log('   абордаж: идти ' + f(plan.board.time) + ' с с ' + f(plan.board.from / AU) +
  ' а. е., по дороге получишь ' + f(plan.board.taken) + ' из ' + f(me.hp) +
  ' прочности — ' + (plan.board.survive ? 'дойдёшь' : 'НЕ ДОЙДЁШЬ'));

console.log('\n5. ОТ ЧИСЛА ПРОТИВНИКОВ (огневая мощь и защита складываются, скорость — по максимальной)');
console.log(pad('противников', 14) + padl('их прочность', 14) + padl('их урон/с', 12) +
  padl('дистанция', 12) + padl('размен', 9) + '  решение');
for (const n of [1, 2, 3, 5, 8]) {
  const s = G.Combat.side(Array.from({ length: n }, () => foeOne));
  const p = G.Combat.decide(me, s);
  console.log(pad(n, 14) + padl(f(s.hp), 14) + padl(f(p.foeDps), 12) +
    padl(f(p.dist / AU) + ' а. е.', 12) + padl(f(p.edge), 9) + '  ' + STRAT[p.strategy]);
}

console.log('\nБоя в игре нет: противников, урона и манёвра не существует — это только расчёт,');
console.log('что кораблю выгоднее. Вращение по бортам — заглушка (План §0г): орудия к бортам не приписаны.');
