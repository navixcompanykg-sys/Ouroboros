// Выгрузка сборок для tools/blender-ships.py: палубы и модули (без уровня) в <папка>/ships.json.
// node tools/blender-ships.js <папка> [имя сборки …] — без имён: по одной оснащённой сборке на класс 2/4/6/12/22 палуб + торговые.
const vm = require('vm'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'); const c = { console }; vm.createContext(c);
for (const f of ['js/core.js', 'js/data.js', 'js/ships.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), c, { filename: f });
const L = vm.runInContext('SHIP_LIBRARY', c);
const [dir, ...names] = process.argv.slice(2);
if (!dir) { console.log('node tools/blender-ships.js <папка> [имя сборки …]'); process.exit(1); }
let pick;
if (names.length) pick = names.map(n => L.find(d => d.name === n) || (console.error('нет сборки: ' + n), null)).filter(Boolean);
else {
  const eq = L.filter(d => d.decks.some(x => x[2].length > 2)); pick = [];
  for (const n of [2, 4, 6, 12, 22]) { const d = eq.find(x => x.decks.length === n); if (d) pick.push(d); }
  for (const n of ['Баржа Вольная', 'Клипер Дальний', 'Баржа Торговая']) { const d = L.find(x => x.name === n); if (d && !pick.includes(d)) pick.push(d); }
}
const out = pick.map(d => ({ name: d.name, decks: d.decks.map(x => [x[0], x[1], x[2].map(m => m.split('@')[0])]) }));
fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'ships.json'), JSON.stringify(out));
out.forEach((d, i) => console.log(String(i).padStart(2, '0'), d.name, d.decks.length));
