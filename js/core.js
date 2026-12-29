// ЯДРО ИГРЫ (План «Ядро игры», шаг 0; решение пользователя 2026-12-30: «собрать свой движок для игры, чтоб оперировать всеми сущностями
// игры проще»; «ядро отвечать должно и за экономику колоний»). Слой игровой логики без экрана: один и тот же файл в браузере, на сервере
// (game-server.js) и в прогонах (tools/game-run.js). Грузится ПЕРВЫМ логическим скриптом (до data.js) и при загрузке ни от чего не зависит.
//   • Сущности с адресами: Core.addr(предмет) → строка, Core.get(адрес) → предмет. Адрес — вид:место (ship:<хозяин>#<номер>, col:<звезда>:<планета>,
//     trader:<номер>, exchange, surface:<звезда>:<планета>).
//   • Изменения — командами: Core.def(имя, fn) объявляет, Core.do(имя, …) исполняет и пишет в журнал, что изменилось: сущности-аргументы
//     команды и отмеченные Core.touch (адреса считаются лениво — при чтении журнала, чтобы частые команды NPC не платили за поиск адреса).
//     Core.wrap(объект, имя, [методы]) делает методы модуля командами: вызов снаружи (экран, NPC, сеть) идёт через Core.do, сама функция и её
//     правила прежние; вызовы внутри модуля — как были. Имя команды — 'Модуль.метод' (Ship.harvest, World.setShip, Colony.build).
//   • Часы: Core.now(); Core.tick(now, env) — шаги такта мира по порядку (Core.stage): npc — колонии NPC, вахты, станции, торговцы (Npc.beat),
//     start, hull, fleet — авторейсы флота игрока, ship — активный корабль, colonies — колонии игрока. env: { tbl, surfaceOf, budget, only:[шаги] },
//     ответ шага — env.res[шаг]. Один такт у страницы (heartbeat.js), сервера (game-server.js) и прогона (tools/game-run.js).
//   • Услуги: Core.provide(имя, fn) — модуль, который знает ответ (npc.js: рынок, SOS, нужды, якоря), Core.service(имя) — кто спрашивает (colony.js,
//     routes.js). Порядок загрузки модулей больше не важен для связи между ними.
//   • Услуги хозяина: Core.store — хранилище (localStorage страницы или память в node), Core.on/emit — события для экрана (оповещения).
// Команды объявляют сами модули (Core.wrap в конце colony.js, world.js, routes.js, npc.js), шаги такта — Core.stage.
const Core = (() => {
  // ---------- услуги хозяина ----------
  // ХРАНИЛИЩЕ: у страницы — localStorage (в приватном режиме может бросать — молча), без него — память процесса
  const mem = {};
  const ls = () => { try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch (_) { return null; } };
  const store = {
    get(k) { const L = ls(); if (L) { try { return L.getItem(k); } catch (_) { return null; } } return k in mem ? mem[k] : null; },
    set(k, v) { const L = ls(); if (L) { try { L.setItem(k, v); } catch (_) { /* приватный режим */ } return; } mem[k] = String(v); },
    remove(k) { const L = ls(); if (L) { try { L.removeItem(k); } catch (_) { /* приватный режим */ } return; } delete mem[k]; },
    json(k, dflt = null) { try { const v = JSON.parse(store.get(k)); return v == null ? dflt : v; } catch (_) { return dflt; } },
    setJson(k, v) { store.set(k, JSON.stringify(v)); },
  };
  // СОБЫТИЯ: логика сообщает, экран решает, как показать (Notify, плашка); без подписчика событие просто уходит
  const subs = {};
  const on = (type, fn) => { (subs[type] = subs[type] || []).push(fn); return () => { subs[type] = subs[type].filter(f => f !== fn); }; };
  const emit = (type, data) => { for (const fn of subs[type] || []) try { fn(data); } catch (e) { console.error('Core.' + type, e); } };

  // ---------- сущности и адреса ----------
  // Корабль — хозяин и номер (номера флотов повторяются: у каждой колонии свои #1, #2); ищется среди всех кораблей мира (Npc.allShips)
  // модули игры — по имени в момент вызова (const на странице не лежит в globalThis; ядро грузится раньше них)
  const mods = () => ({ W: typeof World !== 'undefined' ? World : null, N: typeof Npc !== 'undefined' ? Npc : null });
  let surfaceOf = null;   // поверхность по звезде и планете — даёт хозяин (страница, сервер, прогон): Core.setSurfaces(fn)
  function colonyAt(star, planet) {
    const { W } = mods(); if (!W) return null;
    const s0 = +star, p0 = +planet, k = s0 + ':' + p0;
    for (const e of W.colonyList ? W.colonyList() : []) if (e.star === s0 && e.planet === p0) return e.col;
    for (const e of W.npcList ? W.npcList() : []) { if (e.star === s0 && e.planet === p0) return e.col; const s = (e.col.npcSubs || {})[k]; if (s) return s; }
    for (const t of W.traderList ? W.traderList() : []) { const S = t.station; if (!S) continue; if (S.star === s0 && S.planet === p0) return S; const s = (S.npcSubs || {})[k]; if (s) return s; }
    const O = W.raw && W.raw().ocol; if (O && O[k]) return O[k];   // колония другого игрока (сетевая игра: видимая, с автоуправлением или заданиями)
    return null;
  }
  function get(a) {
    const s = String(a), i = s.indexOf(':'), kind = i < 0 ? s : s.slice(0, i), rest = i < 0 ? '' : s.slice(i + 1);
    const { W, N } = mods();
    switch (kind) {
      case 'ship': { const L = N && N.allShips ? N.allShips('any') : []; const x = L.find(x => x.owner + '#' + x.ship.id === rest); return x ? x.ship : null; }
      case 'col': { const [st, pl] = rest.split(':'); return colonyAt(st, pl); }
      case 'trader': return W && W.traderList ? W.traderList().find(t => String(t.id) === rest) || null : null;
      case 'exchange': return W && W.exchange ? W.exchange() : null;
      case 'surface': { const [st, pl] = rest.split(':'); return surfaceOf ? surfaceOf(+st, +pl) : null; }
    }
    return null;
  }
  function addr(o) {
    if (!o || typeof o !== 'object') return null;
    const { W, N } = mods();
    if (W && W.exchange && o === W.exchange()) return 'exchange';
    if (W && W.traderList) { const t = W.traderList().find(t => t === o); if (t) return 'trader:' + t.id; }
    if (o.buildings && o.star != null && o.planet != null && colonyAt(o.star, o.planet) === o) return 'col:' + o.star + ':' + o.planet;
    if (N && N.allShips) { const x = N.allShips('any').find(x => x.ship === o); if (x) return 'ship:' + x.owner + '#' + o.id; }
    return null;
  }

  // ---------- команды и журнал изменений ----------
  const cmds = {}, log = [], LOG_MAX = 500;
  let cur = null, seq = 0;
  function def(name, fn) { cmds[name] = fn; }
  // Отметить изменённую сущность (предмет или адрес) — зовут команды и шаги такта
  function touch(x) { if (cur && x && (typeof x === 'string' || typeof x === 'object')) cur.touched.add(x); }
  const isEnt = x => x && typeof x === 'object' && !Array.isArray(x) && (x.buildings || x.design !== undefined || x.station !== undefined || x.lots);
  function run(name, fn, args) {
    const outer = cur, e = { n: ++seq, name, at: now(), touched: new Set(), ok: true };
    for (const a of args) if (isEnt(a)) e.touched.add(a);   // команда меняет свои сущности-аргументы (корабль, колонию, торговца, биржу)
    cur = e;
    try { return fn(...args); } catch (err) { e.ok = false; e.err = String(err && err.message || err); throw err; }
    finally {
      cur = outer;
      if (outer) for (const a of e.touched) outer.touched.add(a);   // вложенная команда — изменения внешней
      else { log.push(e); if (log.length > LOG_MAX) log.splice(0, log.length - LOG_MAX); emit('change', e); }
      // команда снаружи такта (экран, игрок) — событие с аргументами: сеть (js/online.js) отдаёт её серверу, он исполняет ту же команду
      if (!outer && !name.startsWith('tick:') && subs.command) emit('command', { n: e.n, name, args, ok: e.ok });
    }
  }
  function doCmd(name, ...args) { const fn = cmds[name]; if (!fn) throw new Error('нет команды ' + name); return run(name, fn, args); }
  // Журнал с номера n (не включая) — для сети и отладки
  const addrs = S => [...new Set([...S].map(x => typeof x === 'string' ? x : addr(x)).filter(Boolean))];
  const since = n => log.filter(e => e.n > n).map(e => ({ n: e.n, name: e.name, at: e.at, ok: e.ok, err: e.err, touched: addrs(e.touched) }));
  // Методы модуля — командами (см. шапку). Метода нет — пропуск (модуль в этом месте не загружен целиком, например в инструменте).
  function wrap(obj, prefix, names) {
    for (const k of names) { const f = obj[k]; if (typeof f !== 'function' || f.__cmd) continue;
      const name = prefix + '.' + k; def(name, f.bind(obj));
      const w = function (...a) { return doCmd(name, ...a); }; w.__cmd = name; obj[k] = w; }
  }

  // ---------- услуги между модулями ----------
  const svc = {};
  const provide = (name, fn) => { svc[name] = fn || null; };
  const service = name => svc[name] || null;

  // ---------- часы и такт мира ----------
  function now() { return Date.now(); }   // в игре — часы мира (world.js сдвигает Date.now по state.clock), в прогоне — игровые часы прогона
  const stages = [];
  function stage(name, fn, order = 0) { stages.push({ name, fn, order }); stages.sort((a, b) => a.order - b.order); }
  function tick(t = now(), env = {}) {
    env.res = env.res || {};
    for (const s of stages) if (!env.only || env.only.includes(s.name)) env.res[s.name] = run('tick:' + s.name, s.fn, [t, env]);
    return env.res;
  }

  return { store, on, emit, get, addr, colonyAt, setSurfaces: fn => { surfaceOf = fn; }, surface: (st, pl) => surfaceOf ? surfaceOf(st, pl) : null,
    def, do: doCmd, wrap, touch, since, addrs, last: () => seq, commands: () => Object.keys(cmds), stages: () => stages.map(s => s.name), provide, service, now, stage, tick };
})();
