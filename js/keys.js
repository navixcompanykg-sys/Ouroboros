// КЛАВИШИ УПРАВЛЕНИЯ КОРАБЛЁМ (ТЗ §4.1, §6): один список действий на карту системы и на «Настройки» в меню. Привязка — по коду клавиши
// (e.code), поэтому работает в любой раскладке. mode: 'fly' — режим полёта, 'war' — бой, 'all' — оба. Одна клавиша может служить разным
// действиям в полёте и в бою (Q/E, A/D), но не двум действиям одного режима.
const Keys = (() => {
  const LS = 'ouro.v3.keys';
  const ACTIONS = [
    { id: 'camL', mode: 'fly', name: 'Камера против часовой', def: 'KeyA' },
    { id: 'camR', mode: 'fly', name: 'Камера по часовой', def: 'KeyD' },
    { id: 'camUp', mode: 'fly', name: 'Камера выше', def: 'KeyQ' },
    { id: 'camDown', mode: 'fly', name: 'Камера ниже', def: 'KeyE' },
    { id: 'turnL', mode: 'war', name: 'Разворот носа против часовой (курс прежний)', def: 'KeyQ' },
    { id: 'turnR', mode: 'war', name: 'Разворот носа по часовой (курс прежний)', def: 'KeyE' },
    { id: 'left', mode: 'war', name: 'Поворот курса влево', def: 'KeyA' },
    { id: 'right', mode: 'war', name: 'Поворот курса вправо', def: 'KeyD' },
    { id: 'gas', mode: 'all', name: 'Газ', def: 'KeyW' },
    { id: 'brake', mode: 'all', name: 'Тормоз', def: 'KeyS' },
    { id: 'mode', mode: 'all', name: 'Полёт / бой', def: 'KeyR' },
    // слово пользователя 2026-12-31: «сделай пробел — лететь и сесть на выделенный объект, а центрирование камеры, где сейчас пробел, лучше на Shift»
    { id: 'fire', mode: 'all', name: 'Камера за нос корабля', def: 'ShiftLeft' },
    { id: 'flyLand', mode: 'all', name: 'Лететь и сесть на выделенный объект', def: 'Space' },
    { id: 'dodge', mode: 'all', name: 'Манёвр уклонения по высоте (держать)', def: 'KeyF' },
    // слово пользователя 2026-12-31: «пробел отвечает за камеру, а огонь только левой кнопкой в боевом режиме — нужно сменить кнопку, чтоб игрок мог сбить» астероид на курсе
    { id: 'rockFire', mode: 'all', name: 'Сбить астероид на курсе (держать)', def: 'KeyG' },
    // слово пользователя 2026-12-30: «в открытом космосе нужна кнопка перехода внутрь корабля, чтоб посмотреть трюм и палубы, и сделать её по кнопке Tab»
    { id: 'inside', mode: 'all', name: 'Внутрь корабля: трюм и палубы', def: 'Tab' },
  ];
  const byId = id => ACTIONS.find(a => a.id === id);
  const FREE = ['Escape', 'F5', 'F11', 'F12'];   // заняты меню и браузером (Tab — игре: «внутрь корабля», переход фокуса гасит экран системы)
  const allowed = c => !!c && !FREE.includes(c) && !/^(Control|Alt|Meta|OS)/.test(c);   // Shift можно (камера за нос), прочие модификаторы — нет
  const meet = (a, b) => a.mode === b.mode || a.mode === 'all' || b.mode === 'all';
  const clash = M => { for (const a of ACTIONS) for (const b of ACTIONS) if (a !== b && meet(a, b) && M[a.id] === M[b.id]) return [a, b]; return null; };
  const defaults = () => Object.fromEntries(ACTIONS.map(a => [a.id, a.def]));
  let map = defaults();
  function load() {
    map = defaults();
    try { const s = JSON.parse(localStorage.getItem(LS) || 'null') || {}; for (const a of ACTIONS) if (allowed(s[a.id])) map[a.id] = s[a.id]; } catch (_) { /* приватный режим */ }
    if (clash(map)) map = defaults();
  }
  const save = () => { try { localStorage.setItem(LS, JSON.stringify(map)); } catch (_) { /* приватный режим */ } };
  load();
  addEventListener('storage', e => { if (e.key === LS || e.key === null) load(); });   // привязку сменили в другой вкладке
  // Назначить клавишу; занята действием того же режима — действия меняются клавишами. null — готово, строка — почему нельзя.
  function set(id, code) {
    if (!allowed(code)) return 'Эту клавишу назначить нельзя';
    const me = byId(id), M = Object.assign({}, map, { [id]: code });
    for (const a of ACTIONS) if (a !== me && meet(a, me) && map[a.id] === code) M[a.id] = map[id];
    const c = clash(M); if (c) return 'Клавиша ' + label(code) + ' занята: ' + (c.find(a => map[a.id] === code && a !== me) || c[0]).name.toLowerCase();
    map = M; save(); return null;
  }
  const reset = () => { map = defaults(); save(); };
  const NAMES = { ShiftLeft: 'Shift', ShiftRight: 'правый Shift', Space: 'Пробел', Enter: 'Enter', Backspace: 'Backspace', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Semicolon: ';', Quote: '\'', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`' };
  function label(code) { return NAMES[code] || String(code).replace(/^(Key|Digit)/, '').replace(/^Numpad/, 'Num '); }
  // Действие по событию клавиши в этом режиме ('fly' | 'war') или null.
  const actionOf = (code, mode) => { const a = ACTIONS.find(x => (x.mode === 'all' || x.mode === mode) && map[x.id] === code); return a ? a.id : null; };
  return { ACTIONS, set, reset, label, actionOf, of: id => label(map[id]) };
})();
