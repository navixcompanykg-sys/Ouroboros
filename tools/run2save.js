// МИР ПРОГОНА → СОХРАНЕНИЕ ИГРЫ: node tools/run2save.js <сохранение прогона --world --shared> <файл.json>
// Колонии NPC, их субколонии и флоты, торговцы и биржа — как есть; игрок стартует торговцем (World.initFleet) на орбите планеты
// первой колонии NPC. Времена мира не пересчитываются: часы сдвигает world.js (state.clockAt). Загрузка — меню → «Загрузить игру» → «Из файла».
const fs = require('fs'), path = require('path');
const [src, out] = process.argv.slice(2);
if (!src || !out) { console.log('node tools/run2save.js <сохранение прогона> <куда.json>'); process.exit(1); }
const W = JSON.parse(fs.readFileSync(src, 'utf8'));
if (!W.shared) throw new Error('нужно сохранение общего мира (--shared)');
const TICK_MS = ((fs.readFileSync(path.join(__dirname, '../js/colony.js'), 'utf8').match(/TICK_MS:\s*([\d *]+)/) || [])[1] || '').split('*').reduce((a, x) => a * +x, 1);
const DESIGN = (fs.readFileSync(path.join(__dirname, '../js/ships.js'), 'utf8').match(/PLAYER_START_DESIGN = '([^']+)'/) || [])[1];
const CRYPTO = +(fs.readFileSync(path.join(__dirname, '../js/world.js'), 'utf8').match(/PLAYER_START_CRYPTO = (\d+)/) || [])[1];
if (!(TICK_MS > 1) || !DESIGN || !CRYPTO) throw new Error('не нашёл TICK_MS / PLAYER_START_DESIGN / PLAYER_START_CRYPTO в коде игры');
const npc = {}; let first = null, t = 0;
W.slots.forEach((s, i) => {
  if (!s.alive) return;                                   // ячейка пуста — игра сама посеет колонию
  const S = s.alive.state, L = s.alive.life, c = S.col;
  const main = [S.ship, S.ship2].concat(S.more || []).filter(Boolean);
  c.crypto = S.purse != null ? S.purse : c.crypto;
  c.npc = true; c.auto = true; c.npcSlot = i; c.owner = 'npc:' + c.star;
  c.fleet = main; c.npcSubs = S.subs || {};
  c.nextShip = Math.max(0, ...main.map(x => x.id)) + 1;
  if (c.ship) c.shipId = c.ship.id;
  npc[L.starId + ':' + L.planetIdx] = c;
  first = first || { star: L.starId, planet: L.planetIdx }; t = Math.max(t, s.t);
});
if (!first) throw new Error('живых колоний нет');
const state = { g: W.gseed, clockAt: t * TICK_MS, star: first.star, trader: true, crypto: CRYPTO, active: 1, ship: { planet: first.planet, landed: false },
  fleet: [{ id: 1, design: DESIGN, star: first.star, planet: first.planet, landed: false, fuel: 1, cargo: {}, food: null, pax: 0, mine: null, seen: {}, at: t * TICK_MS }],
  npc, traders: W.traders || [], exchange: W.exchange || { lots: [], n: 0 } };
const raw = JSON.stringify(state), days = +(t * TICK_MS / 86400000).toFixed(1);
const title = 'мир #' + W.gseed + ' из прогона, ' + days + ' сут · колоний NPC ' + Object.keys(npc).length + ' · торговцев ' + state.traders.length;
fs.writeFileSync(out, JSON.stringify({ v: 1, at: Date.now(), title, keys: { 'ouro.v3': raw } }));
console.log(title + '\nразмер мира ' + (raw.length / 1e6).toFixed(2) + ' млн знаков (хранилище браузера вмещает около 5,2 млн)\n→ ' + out);
