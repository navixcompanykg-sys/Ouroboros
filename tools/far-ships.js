#!/usr/bin/env node
// ДАЛЬНИЕ КОРАБЛИ С ТРЮМОМ И САМОЗАЩИТОЙ (слова пользователя 2026-12-28: «важно, чтоб были сборки, способные к максимально длинным полётам и далёким,
// с трюмами и вооружением для защиты своей… нужны оптимальные сборки, та, что есть сейчас, имеет много реакторов, не уверен, что это разумно»).
// Расчёт — функциями игры, без боёв и прогона мира:
//   скачок, кпк = запас ЖО ÷ пища за 1 кпк (Ship.lifeCap, Ship.jumpTicks — 1 кпк ≈ 9 суток на человека); ЖО доливается из трюма при любой посадке,
//   поэтому вся дальность = (ЖО + пища в полном трюме) ÷ пища за 1 кпк; разгон — shipStats (пустой) и × loadFactor (трюм полон пищей);
//   горение — сколько секунд тяги даёт бак из 100 единиц энергоносителя 3 ур. и накопители (shipStats.burnTime; ∞ — реактор кормит двигатели целиком).
// Состав: цитадель — ЖО и радар; защита — кинетика и лучи 2 ур. (15 % свободных слотов) и щиты 2 ур. (10 %); ЖО 3 ур. (8 суток на модуль, палуба целиком);
// двигатели 1 ур. (доля свободных слотов); питание — реактор 3 ур. на весь привод (R), генератор 3 ур. на весь привод (G), реактор на половину + генератор (RG);
// остаток — трюм. Раскладка — tools/battle-types.js («нос»: орудия и щиты вперёд, прочее — в корму).
//   node tools/far-ships.js [--classes=Крейсер,Линкор,Дредноут]
const path = require('path');
process.argv.push('--x');
const M = require('./battle-types.js');
const fs = require('fs'), vm = require('vm'), ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'tools/colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')).replace('function loadGame()', 'var loadGame = function()'));
const G = loadGame(), tbl = G.__tbl, S = G.Ship;
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; };
const SZ = m => G.partSlotSize(G.modTier(m), G.modKey(m)), slotsOf = L => L.reduce((a, m) => a + SZ(m), 0);
const PER_KPC = S.jumpTicks(1) * G.COL.FOOD_PER_POP;
const FORM = { Крейсер: 'Крейсер 1', Линкор: 'Линкор 1', Дредноут: 'Дредноут 1' };

function compose(cls, o) {
  const fm = FORM[cls], F = G.SHIP_LIBRARY.find(x => x.name === fm).decks, n = F.length - 1;
  const cit = ['life_support', 'radar'], free = G.CITADEL_SLOTS + n * G.DECK_SLOTS - slotsOf(cit);
  const nG = Math.max(2, Math.round(0.15 * free / 2) & ~1), guns = Array.from({ length: nG }, (_, i) => i % 2 ? 'gun_energy@2' : 'gun_kinetic@2');
  const shields = Array(Math.max(1, Math.round(0.10 * free / 2))).fill('shield@2');
  const ls = Array(o.ls).fill('life_support@3');
  const e = Math.max(2, Math.round(o.eng * free)), engines = Array(e).fill('engine');
  const drive = e * G.partEnergy('engine', 1) + G.partEnergy('gun_energy', 2) * (nG / 2) + G.partEnergy('shield', 2) * shields.length;
  const power = o.pw === 'R' ? Array(Math.ceil(drive / 800)).fill('reactor_atomic@3')
    : o.pw === 'G' ? Array(Math.ceil(drive / 1600)).fill('generator@3')
    : Array(Math.ceil(drive / 2 / 800)).fill('reactor_atomic@3').concat(Array(Math.ceil(drive / 2 / 1600)).fill('generator@3'));
  const used = slotsOf(guns) + slotsOf(shields) + slotsOf(ls) + slotsOf(engines) + slotsOf(power);
  if (used > free) return null;
  const cargo = Array(free - used).fill('cargo');
  const C = { formName: fm, n, wk: 'КЛ', sp: 'Сред', pw: 'Ген', range: 'средняя', cit, guns, shields, engines, hangars: [], power, bats: ls.concat(cargo) };
  const decks = M.layout(C, 'нос'); if (!decks) return null;
  const name = 'Дальний ' + cls + ' ЖО' + o.ls + ' ' + o.pw + ' Д' + Math.round(o.eng * 100);
  return { name, kind: 'transport', battle: true, trial: true, far: true, range: 'far', decks, o, cls };
}
function measure(d) {
  const st = G.shipStats(d, 'energy3'), ship = { id: 1, design: d.name, cargo: {}, pax: 0 };
  G.SHIP_LIBRARY.push(d); G.designCache = { raw: undefined, list: null };
  const s2 = S.stats(tbl, ship), lc = S.lifeCap(tbl, s2), cap = G.cargoCapacity(d), mass = s2.mass;
  const loaded = st.accel * G.loadFactor(mass, cap * G.Colony.massOf('food'));
  const price = G.designPlaced(d).reduce((a, p) => a + (G.partPrice(p.key, p.tier) || 0), 0) + d.decks.length * G.deckPrice();
  const P = G.designPlaced(d), cnt = k => P.filter(p => p.key === k).length;
  G.SHIP_LIBRARY.pop(); G.designCache = { raw: undefined, list: null };
  // ПЕРЕЛЁТ МЕЖДУ ЗВЁЗДАМИ (оценка функциями игры): выход из системы и вход (по радиусу, travelTime) и межзвёздный разгон до 0,98 c и
  // торможение (deepTimeTo); энергия = (потребление двигателей и пассивных систем − выработка реактора) × время тяги; топливо — энергоноситель 3 ур.
  const tSec = 2 * G.travelTime(st.accel, G.SYSTEM_RADIUS) + 2 * G.deepTimeTo(st.accel, 0.98 * G.SHIP_LIGHT);
  const fuelU = Math.max(0, s2.energyDrive + s2.energyPassive - s2.energyGen) * tSec / G.FUEL.energy3.yield;
  return { tSec, fuelU, fuelCr: fuelU * G.compValue('energy', 3), jump: lc / PER_KPC, total: (lc + cap) / PER_KPC, cap, accel: st.accel, loaded, burn: st.burnTime, mass, price,
    guns: cnt('gun_kinetic') + cnt('gun_energy'), sh: cnt('shield'), react: cnt('reactor_atomic'), gen: cnt('generator'), eng: cnt('engine') };
}
const f = (v, n = 0) => !isFinite(v) ? '∞' : (+v).toLocaleString('ru-RU', { maximumFractionDigits: n });
const lp = (s, k) => String(s).padStart(k), pd = (s, k) => String(s).padEnd(k);
const out = [];
console.log('скачок 1 кпк = ' + f(PER_KPC) + ' пищи на человека; пища: объём и масса единицы — ' + G.Colony.volOf('food') + ' / ' + G.Colony.massOf('food'));
for (const cls of arg('classes', 'Крейсер,Линкор,Дредноут').split(',')) {
  console.log('\n' + cls.toUpperCase() + ': сборка · скачок, кпк · вся дальность с трюмом пищи, кпк · трюм · разгон пустой / гружёный · горение на баке, с · масса, т · цена · тяги за перелёт, с · топлива 3 ур. за перелёт, ед. / крипты · орудий / щитов / реакторов / генераторов / двигателей');
  for (const ls of cls === 'Крейсер' ? [0, 1, 2] : cls === 'Линкор' ? [0, 1, 2, 4] : [0, 2, 4, 6]) for (const eng of [0.08, 0.15]) for (const pw of ['R', 'RG', 'G']) {
    const d = compose(cls, { ls, eng, pw }); if (!d) continue; const m = measure(d); out.push({ d, m });
    console.log('  ' + pd(d.name, 34) + lp(f(m.jump, 2), 6) + lp(f(m.total, 1), 8) + lp(f(m.cap), 9) + lp(f(m.accel, 1), 7) + ' /' + lp(f(m.loaded, 1), 5) + lp(f(m.burn), 8) + lp(f(m.mass), 9) + lp(f(m.price), 12) + lp(f(m.tSec), 6) + lp(f(m.fuelU), 6) + ' /' + lp(f(m.fuelCr), 10) + '   ' + [m.guns, m.sh, m.react, m.gen, m.eng].join(' / '));
  }
}
module.exports = { compose, measure };

// ЗАПИСЬ В БИБЛИОТЕКУ (слово пользователя 2026-12-28: «добавляй сборки эффективные: боевые дредноуты и дальние — всё, как и с другими классами»): блок «ДАЛЬНИЕ»
// в js/ships.js, far: true. Отбор по таблице выше: генераторы и топливо в трюме (реактор окупается лишь за ≈ 7 перелётов без заправки — оставлена одна
// автономная сборка с реактором на половину привода), двигатели — 15 % свободных слотов, ЖО 3 ур. — длина скачка.
//   node tools/far-ships.js --write
const KEEP_FAR = [['Крейсер', 1, 'G'], ['Крейсер', 2, 'G'], ['Линкор', 2, 'G'], ['Линкор', 4, 'G'], ['Линкор', 2, 'RG'],
  ['Дредноут', 2, 'G'], ['Дредноут', 4, 'G'], ['Дредноут', 6, 'G'], ['Дредноут', 4, 'RG']];
if (process.argv.includes('--write')) {
  const PW = { G: 'Ген', RG: 'Реак+Ген', R: 'Реактор' };
  const L = KEEP_FAR.map(([cls, ls, pw]) => { const d = compose(cls, { ls, eng: 0.15, pw }); const m = measure(d);
    d.name = 'Дальний ' + cls + ' ЖО' + ls + ' ' + PW[pw];
    d.task = 'дальний: скачок ' + f(m.jump, 2) + ' кпк на ЖО, с полным трюмом пищи — ' + f(m.total, 0) + ' кпк; трюм ' + f(m.cap) + '; защита — кинетика и лучи 2 ур., щиты 2 ур.; ' +
      (pw === 'G' ? 'генераторы, топливо — в трюме (≈ ' + f(m.fuelU) + ' ед. энергоносителя 3 ур. за перелёт)' : 'реактор на половину привода + генератор (≈ ' + f(m.fuelU) + ' ед. топлива за перелёт)');
    return d; });
  const fp = path.join(ROOT, 'js', 'ships.js'); let s = fs.readFileSync(fp, 'utf8'); const crlf = s.includes('\r\n'); s = s.replace(/\r\n/g, '\n');
  const A = '// >>> ДАЛЬНИЕ (tools/far-ships.js --write; не править руками)', Z = '// <<< ДАЛЬНИЕ';
  const block = A + '\n// Дальние корабли с трюмом и самозащитой (2026-12-28): ЖО 3 ур. — длина скачка, трюм — пища на число скачков и топливо; far: true.\nSHIP_LIBRARY.push(\n' + L.map(d => '  ' + JSON.stringify(d)).join(',\n') + ');\n' + Z;
  if (s.includes(A)) s = s.slice(0, s.indexOf(A)) + block + s.slice(s.indexOf(Z) + Z.length);
  else { const after = '// <<< ЛУЧЕВЫЕ ЛУЧШИЕ', at = s.indexOf(after) + after.length; s = s.slice(0, at) + '\n' + block + s.slice(at); }
  fs.writeFileSync(fp, crlf ? s.replace(/\n/g, '\r\n') : s); console.log('записано в js/ships.js: дальних ' + L.length);
}
