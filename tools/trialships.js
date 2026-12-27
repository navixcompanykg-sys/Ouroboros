#!/usr/bin/env node
// ОПЫТНЫЕ БОЕВЫЕ КОРАБЛИ В БИБЛИОТЕКЕ (слова пользователя 2026-12-27: «расширь библиотеку разными кораблями, потом выявим рабочие, а нерабочие удалим»;
// «много комбинаций под разные задачи»; «можно ставить все орудия на один борт и щит, а на другой — остальные системы, можно всё выносить вперёд или
// назад»; «атомные реакторы нужно выносить в места, где нет орудий, или бронировать»; «реактор 2 ур. — да, лучше бронировать»; «не всегда реактор —
// это хорошо, иногда военным лучше использовать генераторы или аккумуляторы»). Формы — стандартные формы библиотеки (ФОРМА КОРАБЛЯ НЕ МЕНЯЕТСЯ).
// Раскладка: цитадель — ЖО и радар; питание — на самой кормовой палубе (без орудий); двигатели — следующие кормовые места; щиты — по расстановке;
// ангары — целые палубы; орудия 2 ур. — блоками по 2 слота по порядку расстановки; у лучей на каждые 2 блока орудий — блок аккумуляторов; остаток — броня.
// Пишет блок «ОПЫТНЫЕ БОЕВЫЕ» в js/ships.js (между метками), сборки с trial: true, в библиотеку игрока не дописываются (не preset).
//   node tools/trialships.js [--write]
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
const POWER = { Р3: ['reactor_atomic@3'], Р2Бр: ['reactor_atomic@2', 'armor', 'armor'], Ген: ['generator@2', 'battery', 'battery'], Акк: ['battery', 'battery', 'battery', 'battery'] };
const POWER_NM = { Р3: 'реактор 3 ур.', Р2Бр: 'реактор 2 ур. под бронёй', Ген: 'генератор', Акк: 'аккумуляторы' };
const LAY_NM = { сим: 'симметрично', борт: 'на один борт', нос: 'вперёд' };
const left = s => s === 4 || s === 5, right = s => s === 1 || s === 2, nose = s => s === 0;
function build(formName, short, role, lay, pow) {
  const F = form(formName), R = ROLES[role], cap = {}, mods = {}, key = d => d.r + ':' + d.c;
  for (const d of F) { cap[key(d)] = d.sec === G.CITADEL_SECTOR ? G.CITADEL_SLOTS : G.DECK_SLOTS; mods[key(d)] = []; }
  const add = (d, m) => { mods[key(d)].push(m); cap[key(d)] -= G.partSlotSize(G.modTier(m), G.modKey(m)); };
  const cit = F.find(d => d.sec === G.CITADEL_SECTOR); add(cit, 'life_support'); add(cit, 'radar');
  const rear = F.filter(d => d !== cit).sort((a, b) => a.c - b.c || (b.sec === 3) - (a.sec === 3));
  const nPow = F.length >= 12 ? 2 : 1;
  for (const d of rear.slice(0, nPow)) for (const m of POWER[pow]) add(d, m);
  let eng = Math.max(2, Math.round(F.length * 0.67));
  for (const d of rear.slice(nPow)) while (eng > 0 && cap[key(d)] >= 1) { add(d, 'engine'); eng--; }
  // порядок мест под расстановку
  const pref = lay === 'борт' ? d => (left(d.sec) ? 0 : nose(d.sec) ? 1 : d === cit ? 2 : 3) : lay === 'нос' ? d => (nose(d.sec) ? 0 : d.sec === 1 || d.sec === 5 ? 1 : d === cit ? 3 : 2) : d => (left(d.sec) || right(d.sec) ? 0 : nose(d.sec) ? 1 : 2);
  const order = F.slice().sort((a, b) => pref(a) - pref(b) || b.c - a.c);
  const symSeq = () => { const L = order.filter(d => left(d.sec)), Rr = order.filter(d => right(d.sec)), rest = order.filter(d => !left(d.sec) && !right(d.sec)), q = [];
    for (let i = 0; i < Math.max(L.length, Rr.length); i++) { if (L[i]) q.push(L[i]); if (Rr[i]) q.push(Rr[i]); } return q.concat(rest); };
  const seq = lay === 'сим' ? symSeq() : order;
  // щиты
  let nSh = (F.length >= 12 ? 3 : F.length >= 6 ? 2 : 1) + (R.sh || 0);
  const shOrder = lay === 'борт' ? seq : F.slice().sort((a, b) => (nose(a.sec) ? 0 : a === cit ? 2 : 1) - (nose(b.sec) ? 0 : b === cit ? 2 : 1) || b.c - a.c);
  for (const d of shOrder) while (nSh > 0 && cap[key(d)] >= 2) { add(d, 'shield@2'); nSh--; }
  // ангары — целые свободные палубы
  if (R.hangar) { let nH = Math.max(1, Math.floor(F.length / 3)), t = 1; for (const d of seq) if (nH > 0 && d !== cit && cap[key(d)] === G.DECK_SLOTS) { add(d, 'hangar' + (t > 1 ? '@' + t : '')); t = t % 3 + 1; nH--; } }
  // орудия блоками по 2, у лучей — аккумуляторы на каждые 2 блока
  let i = 0, lasers = 0;
  for (let pass = 0; pass < 40; pass++) { const d = seq.find(x => cap[key(x)] >= 2); if (!d) break;
    const w = R.w[i++ % R.w.length];
    if (w === 'gun_energy' && lasers > 0 && lasers % 2 === 0 && !mods.__b) { mods.__b = 1; add(d, 'battery'); add(d, 'battery'); continue; }
    mods.__b = 0; add(d, w + '@2'); if (w === 'gun_energy') lasers++; }
  for (const d of F) while (cap[key(d)] >= 1) add(d, 'armor');
  delete mods.__b;
  const name = 'Опыт ' + short + ' ' + role + ' ' + lay + ' ' + pow;
  return { name, kind: 'military', battle: true, trial: true, task: R.nm + '; орудия ' + LAY_NM[lay] + ', ' + POWER_NM[pow], decks: F.map(d => [d.r, d.c, mods[key(d)]]) };
}
const out = [];
for (const role of Object.keys(ROLES)) {
  for (const lay of ['сим', 'борт', 'нос']) out.push(build('Крейсер 1', 'Крейсер', role, lay, 'Р3'));
  for (const pow of ['Р2Бр', 'Ген', 'Акк']) out.push(build('Крейсер 1', 'Крейсер', role, 'сим', pow));
  if (!ROLES[role].hangar) for (const pow of ['Р3', 'Ген']) out.push(build('Эсминец 1', 'Эсминец', role, 'сим', pow));   // у Эсминца нет целой свободной палубы под ангар
  for (const lay of ['сим', 'борт']) out.push(build('Линкор 1', 'Линкор', role, lay, 'Р3'));
}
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
