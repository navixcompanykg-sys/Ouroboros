// СОХРАНЕНИЕ И ЗАГРУЗКА ИГРЫ (слово пользователя 2026-12-25: «сделай в игре сохранение в меню и возможность загрузить игру и
// автосохранение раз в 10 минут, записываемое поверх старого»). Игра живёт в localStorage (World, js/world.js); сохранение —
// снимок её ключей ФАЙЛОМ на диске через serve.js (POST /data/<имя>.json), как таблицы: браузерное хранилище ненадёжно.
//   data/save-auto.json — автосохранение (поверх старого раз в AUTO_MS); data/save-1…3.json — слоты игрока.
// В снимок входят только ключи ИГРЫ (GAME_KEYS): мир, сборки кораблей, оповещения. Настройки (клавиши, вид камеры, режим полёта)
// и таблицы (parts, prices — они и так в data/) не входят: загрузка игры их не трогает.
const Saves = (() => {
  const GAME_KEYS = ['ouro.v3', 'ouro.v3.ships', 'ouro.v3.alerts'];
  const SLOTS = ['auto', '1', '2', '3'];
  const AUTO_MS = 10 * 60 * 1000, LAST = 'ouro.v3.autosaveAt';   // время последнего автосохранения — общее для всех экранов
  const file = slot => 'data/save-' + slot + '.json';
  // Короткая сводка для списка: мир, кошелёк, корабли, колонии — из снимка мира, без генерации галактики
  function summary(raw) {
    let s = {}; try { s = JSON.parse(raw || '{}') || {}; } catch (_) { s = {}; }
    const ships = (s.fleet || []).filter(x => x && !x.dead).length, cols = Object.keys(s.col || {}).length;
    return 'мир #' + (s.g != null ? s.g : '?') + ' · крипта ' + Math.round(s.crypto || 0).toLocaleString('ru') + ' · кораблей ' + ships + (cols ? ' · колоний ' + cols : '');
  }
  function snapshot() {
    if (typeof World !== 'undefined' && World.save) World.save();   // память страницы — в хранилище, потом снимок
    const keys = {}; for (const k of GAME_KEYS) { const v = localStorage.getItem(k); if (v != null) keys[k] = v; }
    return { v: 1, at: Date.now(), title: summary(keys['ouro.v3']), keys };
  }
  async function write(slot) {
    const S = snapshot(), r = await fetch(file(slot), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(S) });
    if (!r.ok) throw new Error('сервер не записал: ' + r.status);
    if (slot === 'auto') try { localStorage.setItem(LAST, String(S.at)); } catch (_) { /* нет хранилища */ }
    return S;
  }
  async function read(slot) {
    try { const r = await fetch(file(slot) + '?t=' + Date.now(), { cache: 'no-store' }); return r.ok ? await r.json() : null; } catch (_) { return null; }
  }
  const list = () => Promise.all(SLOTS.map(async slot => ({ slot, save: await read(slot) })));
  // Загрузка: ключи игры заменяются снимком целиком (чего в снимке нет — удаляется), дальше страницу надо открыть заново
  function apply(S) {
    if (!S || !S.keys || !S.keys['ouro.v3']) throw new Error('в сохранении нет мира');
    for (const k of GAME_KEYS) localStorage.removeItem(k);
    for (const k in S.keys) if (GAME_KEYS.includes(k)) localStorage.setItem(k, S.keys[k]);
    try { localStorage.setItem(LAST, String(Date.now())); } catch (_) { /* нет хранилища */ }   // отсчёт автосохранения — с загрузки
  }
  // АВТОСОХРАНЕНИЕ: раз в AUTO_MS поверх data/save-auto.json; проверка каждые 30 с. Первый экран после запуска отсчёт только начинает.
  function autosave() {
    const last = () => { try { return +localStorage.getItem(LAST) || 0; } catch (_) { return 0; } };
    if (!last()) try { localStorage.setItem(LAST, String(Date.now())); } catch (_) { return; }
    const tick = () => { if (Date.now() - last() >= AUTO_MS && localStorage.getItem('ouro.v3')) write('auto').catch(() => { /* сервер не ответил — следующая попытка через 30 с */ }); };
    setInterval(tick, 30000);
  }
  return { SLOTS, AUTO_MS, write, read, list, apply, autosave, summary };
})();
