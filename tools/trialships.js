#!/usr/bin/env node
// ОПЫТНЫЕ БОЕВЫЕ КОРАБЛИ В БИБЛИОТЕКЕ (слова пользователя 2026-12-27: «расширь библиотеку разными кораблями, потом выявим рабочие, а нерабочие удалим»;
// «много комбинаций под разные задачи»; «можно ставить все орудия на один борт и щит, а на другой — остальные системы, можно всё выносить вперёд или
// назад»; «атомные реакторы нужно выносить в места, где нет орудий, или бронировать»; «реактор 2 ур. — да, лучше бронировать»; «не всегда реактор —
// это хорошо, иногда военным лучше использовать генераторы или аккумуляторы»). Формы — стандартные формы библиотеки (ФОРМА КОРАБЛЯ НЕ МЕНЯЕТСЯ).
// Раскладка: цитадель — ЖО и радар; питание — на самой кормовой палубе (без орудий); двигатели — следующие кормовые места; щиты — по расстановке;
// ангары — целые палубы; орудия 2 ур. — блоками по 2 слота по порядку расстановки; у лучей на каждые 2 блока орудий — блок аккумуляторов; остаток — броня.
// Пишет блок «ОПЫТНЫЕ БОЕВЫЕ» в js/ships.js (между метками), сборки с trial: true, в библиотеку игрока не дописываются (не preset).
// КЛАССЫ И ДАЛЬНОСТЬ (слова пользователя 2026-12-27: «корвет и эсминец-экспедиционный — по одной сборке, почему? нагенерировать никак?»; «для каждого класса
// дальности так же отдельно, потому что дальность тоже требует занятых модулей: мощные, но не дальние корабли — это охрана, а дальние — экспедиционные,
// средней дальности — без префикса»): формы всех классов до Линкора (Корвет Патрульный, Фрегат, Эсминец 1, Крейсер 1, Линкор 1) × дальность по ЖО в цитадели —
// охрана: ЖО 1 ур. (1 сутки), средняя: ЖО 1 ур. ×2 (2 суток), экспедиционные: ЖО 2 ур. (3 суток) × роли × питание; расстановка — симметричная.
// Малые формы (до 2 палуб): орудия и щиты 1 ур., питание — реактор 1 ур. или генератор 1 ур. с аккумулятором; щитов у корвета нет.
//   node tools/trialships.js [--write] [--all — все 222, без отбора]
const fs = require('fs'), path = require('path'), vm = require('vm'); const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame(), tbl = G.__tbl;
const form = n => G.SHIP_LIBRARY.find(x => x.name === n).decks.map(d => ({ r: d[0], c: d[1], sec: G.deckSector(d[0], d[1]) }));
const ROLES = {
  К: { nm: 'кинетический штурм: сблизиться и задавить плотностью огня в обход щитов', w: ['gun_kinetic'] },
  Л: { nm: 'лучевой дальний: бить с дистанции, сбивать ракеты и аппараты', w: ['gun_energy'] },
  Р: { nm: 'ракетоносец: залпы с предельной дистанции', w: ['gun_missile'] },
  ПВО: { nm: 'ПВО-эскорт: лучи и лишний щит', w: ['gun_energy'], sh: 1 },
  КЛ: { nm: 'кинетика + лучи: ближний и дальний бой', w: ['gun_kinetic', 'gun_energy'] },
  ЛР: { nm: 'лучи + ракеты: дальний бой с ПВО', w: ['gun_energy', 'gun_missile'] },
  КР: { nm: 'кинетика + ракеты: ракеты издалека, кинетика вблизи и ПВО', w: ['gun_missile', 'gun_kinetic'] },
  А: { nm: 'носитель: ангары 1–3 ур. и лучи для защиты', w: ['gun_energy'], hangar: true },
};
const POWER = { Р3: ['reactor_atomic@3'], Р2Бр: ['reactor_atomic@2', 'armor', 'armor'], Ген: ['generator@2', 'battery', 'battery'], Акк: ['battery', 'battery', 'battery', 'battery'], Р1: ['reactor_atomic'], Ген1: ['generator', 'battery'] };
const POWER_NM = { Р3: 'реактор 3 ур.', Р2Бр: 'реактор 2 ур. под бронёй', Ген: 'генератор', Акк: 'аккумуляторы', Р1: 'реактор 1 ур.', Ген1: 'генератор 1 ур.' };
const RANGE = { охрана: { pre: 'Охрана ', ls: ['life_support'], nm: 'охрана (ЖО 1 сутки)' }, средняя: { pre: '', ls: ['life_support', 'life_support'], nm: 'средняя дальность (ЖО 2 суток)' }, эксп: { pre: 'Экспедиционный ', ls: ['life_support@2'], nm: 'экспедиционный (ЖО 3 суток)' } };
const LAY_NM = { сим: 'симметрично', борт: 'на один борт', нос: 'вперёд' };
const left = s => s === 4 || s === 5, right = s => s === 1 || s === 2, nose = s => s === 0;
function build(formName, short, role, lay, pow, range = 'охрана') {
  const F = form(formName), R = ROLES[role], cap = {}, mods = {}, key = d => d.r + ':' + d.c;
  for (const d of F) { cap[key(d)] = d.sec === G.CITADEL_SECTOR ? G.CITADEL_SLOTS : G.DECK_SLOTS; mods[key(d)] = []; }
  const add = (d, m) => { mods[key(d)].push(m); cap[key(d)] -= G.partSlotSize(G.modTier(m), G.modKey(m)); };
  const cit = F.find(d => d.sec === G.CITADEL_SECTOR); for (const m of RANGE[range].ls) add(cit, m); add(cit, 'radar');
  const T = F.length >= 4 ? 2 : 1, sfx = T > 1 ? '@' + T : '', gsz = G.partSlotSize(T, 'gun_kinetic');   // малые формы — орудия и щиты 1 ур.
  const rear = F.filter(d => d !== cit).sort((a, b) => a.c - b.c || (b.sec === 3) - (a.sec === 3)), base = rear.length ? rear : [cit];   // корвет — всё в цитадели
  const nPow = F.length >= 12 ? 2 : 1;
  for (const d of base.slice(0, nPow)) for (const m of POWER[pow]) add(d, m);
  let eng = F.length <= 2 ? 1 : Math.max(2, Math.round(F.length * 0.67));
  for (const d of (rear.length ? rear.slice(nPow) : [cit]).concat(rear.length ? [] : [])) while (eng > 0 && cap[key(d)] >= 1) { add(d, 'engine'); eng--; }
  if (eng > 0) for (const d of F) while (eng > 0 && cap[key(d)] >= 1) { add(d, 'engine'); eng--; }
  // порядок мест под расстановку
  const pref = lay === 'борт' ? d => (left(d.sec) ? 0 : nose(d.sec) ? 1 : d === cit ? 2 : 3) : lay === 'нос' ? d => (nose(d.sec) ? 0 : d.sec === 1 || d.sec === 5 ? 1 : d === cit ? 3 : 2) : d => (left(d.sec) || right(d.sec) ? 0 : nose(d.sec) ? 1 : 2);
  const order = F.slice().sort((a, b) => pref(a) - pref(b) || b.c - a.c);
  const symSeq = () => { const L = order.filter(d => left(d.sec)), Rr = order.filter(d => right(d.sec)), rest = order.filter(d => !left(d.sec) && !right(d.sec)), q = [];
    for (let i = 0; i < Math.max(L.length, Rr.length); i++) { if (L[i]) q.push(L[i]); if (Rr[i]) q.push(Rr[i]); } return q.concat(rest); };
  const seq = lay === 'сим' ? symSeq() : order;
  // щиты
  let nSh = F.length < 2 ? 0 : (F.length >= 12 ? 3 : F.length >= 6 ? 2 : 1) + (R.sh || 0);
  const shOrder = lay === 'борт' ? seq : F.slice().sort((a, b) => (nose(a.sec) ? 0 : a === cit ? 2 : 1) - (nose(b.sec) ? 0 : b === cit ? 2 : 1) || b.c - a.c);
  for (const d of shOrder) while (nSh > 0 && cap[key(d)] >= gsz) { add(d, 'shield' + sfx); nSh--; }
  // ангары — целые свободные палубы
  if (R.hangar) { let nH = Math.max(1, Math.floor(F.length / 3)), t = 1; for (const d of seq) if (nH > 0 && d !== cit && cap[key(d)] === G.DECK_SLOTS) { add(d, 'hangar' + (t > 1 ? '@' + t : '')); t = t % 3 + 1; nH--; } }
  // орудия блоками по 2, у лучей — аккумуляторы на каждые 2 блока
  let i = 0, lasers = 0;
  for (let pass = 0; pass < 40; pass++) { const d = seq.find(x => cap[key(x)] >= gsz); if (!d) break;
    const w = R.w[i++ % R.w.length];
    if (w === 'gun_energy' && lasers > 0 && lasers % 2 === 0 && !mods.__b) { mods.__b = 1; add(d, 'battery'); if (gsz > 1) add(d, 'battery'); continue; }
    mods.__b = 0; add(d, w + sfx); if (w === 'gun_energy') lasers++; }
  for (const d of F) while (cap[key(d)] >= 1) add(d, 'armor');
  delete mods.__b;
  const name = 'Опыт ' + RANGE[range].pre + short + ' ' + role + ' ' + lay + ' ' + pow;
  return { name, kind: 'military', battle: true, trial: true, range: range === 'охрана' ? 'sys' : range === 'эксп' ? 'far' : 'mid', task: R.nm + '; ' + RANGE[range].nm + '; орудия ' + LAY_NM[lay] + ', ' + POWER_NM[pow], decks: F.map(d => [d.r, d.c, mods[key(d)]]) };
}
const out = [];
const FORMS = [['Корвет Патрульный', 'Корвет', ['Р1', 'Ген1']], ['Фрегат', 'Фрегат', ['Р1', 'Ген1']], ['Эсминец 1', 'Эсминец', ['Р3', 'Ген']], ['Крейсер 1', 'Крейсер', ['Р3', 'Ген']], ['Линкор 1', 'Линкор', ['Р3', 'Ген']]];
for (const [fm, short, pows] of FORMS) for (const range of Object.keys(RANGE)) for (const role of Object.keys(ROLES)) {
  if (ROLES[role].hangar && form(fm).length < 6) continue;   // ангару нужна целая свободная палуба
  for (const pow of pows) out.push(build(fm, short, role, 'сим', pow, range));
}
// ОСТАВЛЕНЫ ТОЛЬКО НЕ ПРОИГРАВШИЕ (слово пользователя 2026-12-28: «удали плохие сборки»): каждая опытная — против лучшей типовой своего класса
// (tools/battle-types.js --duel, зерно 1, 2 боя со сменой сторон); в библиотеку пишутся только набравшие счёт ≥ 0,5 — 13 из 222 (Журнал 2026-12-28).
const KEEP = ["Опыт Охрана Корвет К сим Р1","Опыт Охрана Корвет К сим Ген1","Опыт Охрана Корвет КЛ сим Р1","Опыт Охрана Корвет КЛ сим Ген1","Опыт Охрана Корвет ЛР сим Р1","Опыт Охрана Корвет КР сим Р1","Опыт Корвет К сим Р1","Опыт Корвет КЛ сим Р1","Опыт Экспедиционный Корвет К сим Р1","Опыт Экспедиционный Корвет КЛ сим Р1","Опыт Экспедиционный Фрегат КР сим Р1","Опыт Экспедиционный Крейсер К сим Ген","Опыт Экспедиционный Крейсер КР сим Р3"];
if (!process.argv.includes('--all')) out.splice(0, out.length, ...out.filter(d => KEEP.includes(d.name)));
// проверка: всё встало, разгон, цена
let bad = 0;
for (const d of out) { const want = d.decks.reduce((a, k) => a + k[2].length, 0), got = G.designPlaced(d).length, t = G.shipTotals(tbl, d, 1, null, 1, 1);
  const price = G.designPlaced(d).reduce((a, p) => a + (G.partPrice(p.key, p.tier) || 0), 0);
  if (want !== got) bad++;
  console.log(d.name.padEnd(30), (want === got ? 'ок' : 'НЕ ВЛЕЗЛО ' + got + '/' + want).padEnd(14), 'разгон', t.accel.toFixed(1).padStart(5), ' цена', String(Math.round(price)).padStart(8), ' ', d.decks.map(k => k[2].map(m => m.replace(/gun_|_atomic|@/g, '')).join(',')).join(' | ')); }
console.log('сборок', out.length, 'не влезло', bad);
if (process.argv.includes('--write') && !bad) {
  const f = path.join(ROOT, 'js', 'ships.js'); let s = fs.readFileSync(f, 'utf8'); const crlf = s.includes('\r\n'); s = s.replace(/\r\n/g, '\n');
  const A = '// >>> ОПЫТНЫЕ БОЕВЫЕ (tools/trialships.js --write; не править руками)', Z = '// <<< ОПЫТНЫЕ БОЕВЫЕ';
  const block = A + '\n// Слово пользователя 2026-12-27: «расширь библиотеку разными кораблями, потом выявим рабочие, а нерабочие удалим». trial: true — опытные; в библиотеку\n// игрока не дописываются (не preset). Итог боёв — tools/battle-trials.js.\nSHIP_LIBRARY.push(\n' + out.map(d => '  ' + JSON.stringify(d)).join(',\n') + ');\n' + Z;
  if (s.includes(A)) s = s.slice(0, s.indexOf(A)) + block + s.slice(s.indexOf(Z) + Z.length);
  else { const at = s.indexOf('\n];\n', s.indexOf('const SHIP_LIBRARY = [')) + 4; s = s.slice(0, at) + block + '\n' + s.slice(at); }
  fs.writeFileSync(f, crlf ? s.replace(/\n/g, '\r\n') : s); console.log('записано в js/ships.js');
}
