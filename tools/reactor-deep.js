#!/usr/bin/env node
// РЕАКТОР — В ГЛУБИНУ ПАЛУБ (слова пользователя 2026-12-30: «крайние палубы сектора поражаются в первую очередь, а внутренние уже потом, чтоб игрок мог
// прикрывать реактор на больших кораблях иными палубами, бронируя их»; «проведи реконструкцию кораблей с реакторами, прикрыв реакторы в глубину палуб»).
// Удар в бою принимает самая внешняя со стороны удара целая палуба сектора (battle-sim.js damage). Прикрытие палубы — сколько палуб её сектора стоит перед
// ней со стороны удара: по трём направлениям внутри сектора (середина и ±25°), худшее из них. Для каждой сборки библиотеки с реактором модули палуб меняются
// местами так, чтобы реакторы стояли на самых прикрытых палубах (цитадель не трогается, форма корабля — та же). Прикрытие не растёт — сборка как была.
//   node tools/reactor-deep.js          — только отчёт (что и куда)
//   node tools/reactor-deep.js --diff   — и что поменялось по палубам
//   node tools/reactor-deep.js --write  — переписать сборки в js/ships.js и дописать прежние раскладки в PRESET_UPDATES (копии игрока без правок обновятся)
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), F = path.join(ROOT, 'js', 'ships.js');
const src = fs.readFileSync(path.join(__dirname, 'colony.js'), 'utf8');
eval(src.slice(src.indexOf('function loadGame()'), src.indexOf('const G = loadGame();')));
const G = loadGame();
const CIT = G.CITADEL_SECTOR, secOf = (r, c) => G.deckSector(r, c), MID = [0, 60, 120, 180, -120, -60].map(a => a * Math.PI / 180);
const isReactor = m => /^reactor/.test(String(m).split('@')[0]);
const outw = (r, c, a) => (c - 3) * Math.cos(a) + (r - 2) * Math.sin(a);
// прикрытие палубы (r, c) среди палуб D: худшее по трём направлениям сектора число палуб того же сектора, вынесенных дальше на полклетки
function cover(D, r, c) { const s = secOf(r, c); if (s === CIT) return -1;
  const same = D.filter(d => secOf(d[0], d[1]) === s);
  return Math.min(...[-25, 0, 25].map(k => { const a = MID[s] + k * Math.PI / 180, o = outw(r, c, a); return same.filter(d => outw(d[0], d[1], a) > o + 0.5).length; })); }
// ОБМЕН ПО МЕСТАМ (модуль 1 ур. — 1 место, 2 ур. — 2, 3 ур. — 4, палуба — DECK_SLOTS): реактор — на самую прикрытую палубу без реактора; оттуда на его палубу
// уходит столько модулей, сколько нужно места, — первыми броня, трюм и прочее, орудия и щиты в последнюю очередь (секторы огня и прикрытия меняются меньше).
// Реакторы — по одному, начиная с самого открытого. Проверка: ни один модуль сборки не потерян и все встают на свои палубы (designPlaced).
const giveRank = m => { const k = G.modKey(m); return isReactor(k) ? 99 : /^gun_/.test(k) ? 9 : k === 'shield' ? 8 : k === 'armor' ? 0 : k === 'cargo' ? 1 : 3; };
const size = m => G.partSlotSize(G.modTier(m), G.modKey(m)), used = d => d[2].reduce((a, m) => a + size(m), 0), slots = d => G.deckSlots(d[0], d[1]);
function rebuild(decks) {
  const D = decks.map(d => [d[0], d[1], (d[2] || []).slice()]), deckOf = d => secOf(d[0], d[1]) !== CIT;
  const has = d => d[2].some(isReactor);
  if (!D.some(d => deckOf(d) && has(d))) return null;
  const at = () => D.filter(d => deckOf(d) && has(d)).map(d => ({ at: d[0] + ':' + d[1], cover: cover(D, d[0], d[1]) }));
  const before = at();
  const mods = []; for (const d of D) if (deckOf(d)) for (const m of d[2]) if (isReactor(m)) mods.push({ d, m });
  mods.sort((a, b) => cover(D, a.d[0], a.d[1]) - cover(D, b.d[0], b.d[1]));
  for (const x of mods) { const A = x.d, c0 = cover(D, A[0], A[1]), S = size(x.m);
    const T = D.filter(d => deckOf(d) && d !== A && !has(d) && cover(D, d[0], d[1]) > c0).sort((a, b) => cover(D, b[0], b[1]) - cover(D, a[0], a[1]));
    for (const B of T) { const need = S - (slots(B) - used(B)), freeA = slots(A) - used(A) + S;
      const pool = B[2].map((m, k) => ({ m, k })).sort((a, b) => giveRank(a.m) - giveRank(b.m) || size(a.m) - size(b.m)), X = []; let got = 0;
      for (const p of pool) { if (got >= need) break; X.push(p); got += size(p.m); }
      if (got < need || got > freeA) continue;
      const out = new Set(X.map(p => p.k)); A[2].splice(A[2].indexOf(x.m), 1); A[2].push(...X.map(p => p.m)); B[2] = B[2].filter((m, k) => !out.has(k)).concat([x.m]);
      break; } }
  const multiset = L => L.flatMap(d => d[2]).map(String).sort().join('|'), placed = L => G.designPlaced({ decks: L }).length;
  if (multiset(D) !== multiset(decks) || placed(D) !== placed(decks)) throw new Error('потерян модуль');
  return { D, before, after: at(), changed: JSON.stringify(D) !== JSON.stringify(decks) };
}
const rows = [], changes = [], seen = new Set();
for (const d of G.SHIP_LIBRARY) { if (seen.has(d.name)) continue; seen.add(d.name);
  const r = rebuild(d.decks); if (!r) continue;
  rows.push({ name: d.name, decks: d.decks.length, before: r.before.map(x => x.at + '(' + x.cover + ')').join(' '), after: r.after.map(x => x.at + '(' + x.cover + ')').join(' '), changed: r.changed });
  if (r.changed) changes.push({ name: d.name, old: d.decks, now: r.D }); }
console.log('Сборка | палуб | реакторы было (прикрытие) | стало (прикрытие) | изменена');
for (const x of rows) console.log(x.name + ' | ' + x.decks + ' | ' + x.before + ' | ' + x.after + ' | ' + (x.changed ? 'да' : 'нет'));
console.log('изменено сборок: ' + changes.length + ' из ' + rows.length);
if (process.argv.includes('--diff')) for (const c of changes) { console.log('== ' + c.name);
  c.old.forEach((d, i) => { const n = c.now[i]; if (JSON.stringify(d) !== JSON.stringify(n)) console.log('  ' + d[0] + ':' + d[1] + ' ' + (d[2] || []).join(',') + '  →  ' + n[2].join(',')); }); }
if (process.argv.includes('--write')) {
  let s = fs.readFileSync(F, 'utf8'); const crlf = s.includes('\r\n'); s = s.replace(/\r\n/g, '\n');
  const esc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const ch of changes) {
    const lib = s.indexOf('const SHIP_LIBRARY = ['), upd = s.indexOf('const PRESET_UPDATES = [');
    // запись сборки: name: "…" / '…' или "name":"…" (типовые — JSON), дальше decks: […] / "decks":[…] — до парной скобки; раскладка (с константами раскладок
    // EN, KG… — их значения берутся из кода игры) должна совпасть с загруженной
    const re = new RegExp('["\']?name["\']?\\s*:\\s*["\']' + esc(ch.name) + '["\']', 'g'); let m, done = false;
    while (!done && (m = re.exec(s))) { if (m.index < lib || m.index > upd) continue;
      const rest = s.slice(m.index, m.index + 1200), i0 = rest.search(/["']?decks["']?\s*:/); if (i0 < 0) continue;
      const j0 = s.indexOf('[', m.index + i0); let k = j0, dep = 0;
      for (; k < s.length; k++) { if (s[k] === '[') dep++; else if (s[k] === ']' && --dep === 0) break; }
      let old = null; try { old = vm.runInContext('(' + s.slice(j0, k + 1) + ')', G); } catch (_) { old = null; }
      // щиты, поставленные кодом после библиотеки (SHIELD_SWAP), — в итоговую раскладку записи, сборка из SHIELD_SWAP убирается: замена по координатам
      // палуб после переноса реактора попала бы не туда; прежняя раскладка без щитов — тоже в PRESET_UPDATES
      const pre = old && G.SHIELD_SWAP && G.SHIELD_SWAP[ch.name] && JSON.stringify(old) === G.SHIELD_SWAP_FROM[ch.name] ? JSON.stringify(old) : null;
      if (!old || (JSON.stringify(old) !== JSON.stringify(ch.old) && !pre)) continue;
      s = s.slice(0, j0) + JSON.stringify(ch.now) + s.slice(k + 1); done = true; ch.pre = pre;
      if (pre) { const sw = s.indexOf('const SHIELD_SWAP = {'), ln = s.indexOf('\n  ' + JSON.stringify(ch.name) + ':', sw); if (ln > 0) s = s.slice(0, ln) + s.slice(s.indexOf('\n', ln + 1)); } }
    if (!done) { console.log('в js/ships.js не нашлась раскладка: ' + ch.name); continue; }
    const u = s.indexOf('const PRESET_UPDATES = ['), e = s.indexOf('\n];', u);
    s = s.slice(0, e) + '\n  { name: ' + JSON.stringify(ch.name) + ', from: [' + (ch.pre ? JSON.stringify(ch.pre) + ', ' : '') + JSON.stringify(JSON.stringify(ch.old)) + '] },   // до 2026-12-30: реактор не в глубине палуб (tools/reactor-deep.js)' + s.slice(e);
    console.log('переписана: ' + ch.name); }
  if (crlf) s = s.replace(/\n/g, '\r\n'); fs.writeFileSync(F, s);
}
