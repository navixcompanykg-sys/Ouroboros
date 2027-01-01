// МЕНЮ КОРАБЛЯ (План §0д, слова пользователя 2026-12-09). Отдельная страница: открывается с любого
// экрана по ?ship=ID, работает и когда корабль не у планеты.
//
// СВОИХ ЧИСЕЛ И СВОИХ ПРАВИЛ ЗДЕСЬ НЕТ. Сборка — shipDesign/shipTotals (ships.js, components.js),
// трюм и склад — Ship.load/unloadOne/refuel/recharge (colony.js), колонисты — Colony.landPax,
// слоты и уровни модулей — deckSlots/partSlotSize/modKey/modTier. Это та же дорога, которой идут
// конструктор и экран планеты (docs/Уроки.md §3: второй реализации расчёта не заводить).
//
// ПРАВИТСЯ СБОРКА КОНКРЕТНОГО КОРАБЛЯ (решение пользователя: «своя сборка у корабля»), а не дизайн:
// ship.mods — собственное оборудование по палубам (ships.js shipDesign/shipOwnMods). Дизайн остаётся
// чертежом: по нему строят новые корабли, и правка одного корабля соседей не трогает.
// ФОРМА НЕ МЕНЯЕТСЯ — палубы берутся у дизайна (CLAUDE.md: форма корабля — стандарт).
(() => {
  const $ = id => document.getElementById(id);
  const qs = new URLSearchParams(location.search);
  // ПОПАП ПОВЕРХ КАРТЫ СИСТЕМЫ (?embed=1, мир — хозяина: world.js WORLD_SHARED): переходы — во всём окне (своя страница со своим миром внутри окошка
  // затирала бы общий), «Назад», Tab и Esc — закрыть попап; автосохранение и пульс мира ведёт хозяин
  const EMBED = typeof WORLD_SHARED !== 'undefined' && !!WORLD_SHARED;
  const close = () => { try { parent.OURO_INSIDE_CLOSE(); } catch (_) { /* хозяина нет */ } };
  const go = url => { if (EMBED) parent.location.href = url; else location.href = url; };
  if (EMBED) {
    const base = document.createElement('base'); base.target = '_top'; document.head.appendChild(base);   // ссылки страницы — во всём окне
    addEventListener('keydown', e => {
      if (e.target && e.target.matches && e.target.matches('input:not([type=range]), textarea, select')) return;
      const k = typeof Keys !== 'undefined' && Keys.actionOf ? Keys.actionOf(e.code, 'fly') : null;
      if (e.code === 'Escape' || k === 'inside') { e.preventDefault(); close(); }
    });
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const n0 = v => Math.round(v).toLocaleString('ru');
  // до выдачи заказа: мм:сс, дольше часа — ч и мин; нет мощности — ждёт
  const etaText = at => { if (!isFinite(at)) return 'ждёт свободной мощности'; const s = Math.max(0, Math.round((at - Date.now()) / 1000));
    return s <= 0 ? 'вот-вот' : 'через ' + (s < 3600 ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : Math.floor(s / 3600) + ' ч ' + Math.round(s % 3600 / 60) + ' мин'); };
  const n2 = v => (Math.round(v * 100) / 100).toLocaleString('ru');
  const fmtT = t => !isFinite(t) ? '—' : t < 120 ? Math.round(t) + ' с'
    : t < 7200 ? (t / 60).toFixed(1).replace('.', ',') + ' мин' : (t / 3600).toFixed(1).replace('.', ',') + ' ч';

  let tbl = null, ship = null, col = null, selDeck = null;

  // ---------- кто и где ----------
  const fromUrl = parseInt(qs.get('ship'), 10);
  // ЧУЖОЙ КОРАБЛЬ — ТОТ ЖЕ ЭКРАН, ТОЛЬКО СМОТРЕТЬ (слова пользователя 2026-12-25: «открыть чужой корабль можно, чтоб увидеть
  // характеристики, как выглядит и модули, но нельзя увидеть трюм»; «всё то же показывает, просто трюм скрывает»): ?view=1 —
  // корабль ищется среди чужих (Npc.shipsView), схема, модули и характеристики те же, трюм, склад, правки и действия скрыты.
  let RO = null;   // { owner, color } — чужой корабль
  function pickShip() {
    if (qs.get('view') === '1' && Number.isFinite(fromUrl) && typeof Npc !== 'undefined' && Npc.shipsView) {
      // номера кораблей у разных колоний мира из прогона повторяются (tools/run2save.js) — сперва тот, что стоит на той же планете (?at=)
      const all = Npc.shipsView(Date.now()).filter(x => x.kind !== 'own' && x.ship.id === fromUrl);
      const v = all.find(x => x.ship.star + ':' + x.ship.planet === qs.get('at')) || all[0];
      if (v) { RO = { owner: v.owner, color: (Npc.shipColor && Npc.shipColor(v)) || '#f0883e' }; return v.ship; }
    }
    const f = World.fleet();
    return (Number.isFinite(fromUrl) && f.find(s => s.id === fromUrl)) || World.active() || f[0];
  }
  // Колония под рукой — только там, где корабль СЕЛ: перегружать груз через полсистемы нельзя
  // (то же условие, что у Ship.found в colony.js).
  const colonyHere = () => (ship && ship.landed && ship.planet != null)
    ? World.colony(ship.star, ship.planet) : null;

  // ---------- палубы корабля ----------
  const deckAt = (d, r, c) => d.decks.find(x => x[0] === r && x[1] === c);
  // Своя сборка корабля: все правки идут в ship.mods, дизайн не трогается.
  // ПЕРЕСТРОЙКА — ЧЕРЕЗ ЧЕРНОВИК (слово пользователя 2026-12-25: «перестройка корабля стоит ресурсов… сначала игроку нужно показать,
  // сколько это ему будет стоить»): правка палуб пишется в ship.refitDraft, настоящая сборка (ship.mods) меняется только кнопкой
  // «Перестроить» (Colony.refitStart) и по готовности (refitStep). Схема и палуба показывают черновик, характеристики — нынешний корабль.
  const ownDeck = (r, c) => {
    if (RO) return ((deckAt(shipDesign(ship), r, c) || [])[2] || []).slice();   // чужой — только читаем, ship.mods не заводим
    const m = ship.refitDraft || shipOwnMods(ship), k = r + ',' + c;
    if (!Array.isArray(m[k])) m[k] = [];
    return m[k];
  };
  // палуба для правки: черновик заводится при первой правке — копия нынешней сборки
  const editDeck = (r, c) => {
    if (!ship.refitDraft) { const M = shipOwnMods(ship), D = {}; for (const k in M) D[k] = (M[k] || []).slice(); ship.refitDraft = D; }
    return ownDeck(r, c);
  };
  const saveShip = () => { World.save(); dispatchEvent(new Event('ouro:hull')); };
  // Сколько слотов палубы занято — правило ТЗ §7.0 то же, что в конструкторе.
  function deckUse(r, c, mods) {
    const cap = deckSlots(r, c);
    let used = 0;
    for (const x of mods) {
      const k = modKey(x); if (!SHIP_PART[k]) continue;
      const s = partSlotSize(modTier(x), modKey(x)); if (used + s > cap) continue; used += s;
    }
    return { cap, used, free: cap - used };
  }
  // Двигатель — только если все палубы кормовее в том же ряду целиком заняты двигателями
  // (правило конструктора canPlaceEngine, ships.js/shipyard.js).
  function engineOk(d, r, c) {
    for (const dk of d.decks) {
      if (dk[0] !== r || dk[1] >= c) continue;
      const mods = ownDeck(dk[0], dk[1]), u = deckUse(dk[0], dk[1], mods);
      if (!(u.used >= u.cap && mods.every(x => !SHIP_PART[modKey(x)] || isEngine(x)))) return false;
    }
    return true;
  }
  // Цитадель: первые места — обязательные модули, снять их нельзя (как в конструкторе).
  function fixCitadel(d) {
    for (const dk of d.decks) {
      if (deckSector(dk[0], dk[1]) !== CITADEL_SECTOR) continue;
      const mods = ownDeck(dk[0], dk[1]);
      CITADEL_MANDATORY.forEach((m, i) => {
        const t = mods[i] && modKey(mods[i]) === m ? modTier(mods[i]) : 1;
        mods[i] = modId(m, t);
      });
    }
  }

  // ---------- ПРОЧНОСТЬ ПАЛУБЫ (решение пользователя 2026-12-09) ----------
  // Прочность палубы — сумма прочности стоящих на ней модулей. Число берётся у `partDurability`
  // (ТЗ §7.4.1, десять степеней) — ТОЙ ЖЕ функции, через которую `shipTotals` считает прочность
  // всего корабля (роль 'dur'): второго расчёта прочности не заводим.
  // В ВЫСТРЕЛАХ она и задана, поэтому рядом показываем, сколько попаданий палуба держит, — делим
  // на урон кинетического орудия того же уровня (`damageTotal`, правило боя из components.js).
  // ПОЛОСКА — ОСТАТОК ПРОЧНОСТИ (замечание пользователя 2026-12-13: «почему прочность отображается не полная, если все
  // палубы целые»). Прежде полоска показывала крепость палубы относительно самой крепкой на корабле, и целые палубы
  // выглядели побитыми. Теперь: целая — полная. Урона в игре пока нет (боя нет, План §0г): повреждение палубы будет
  // лежать в ship.deckDmg['ряд:столбец'] (его пишут столкновения, Colony.shipDamage; ТЗ §7.3а). Сравнение с самой крепкой палубой — в подсказке.
  const deckDur = mods => mods.reduce((s, x) =>
    s + (SHIP_PART[modKey(x)] ? partDurability(modKey(x), modTier(x)) : 0), 0);
  // Самый частый уровень модулей палубы — по нему и считаем попадания: палуба из модулей 2 уровня
  // меряется орудием 2 уровня, иначе «держит 40 выстрелов» у любой тяжёлой сборки.
  function deckTier(mods) {
    const live = mods.filter(x => SHIP_PART[modKey(x)]);
    if (!live.length) return 1;
    const cnt = {};
    for (const x of live) cnt[modTier(x)] = (cnt[modTier(x)] || 0) + 1;
    return +Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a] || b - a)[0];
  }
  const deckHits = mods => {
    const t = deckTier(mods), d = typeof damageTotal === 'function' ? damageTotal(tbl, 'gun_kinetic', t) : 0;
    return d > 0 ? Math.ceil(deckDur(mods) / d) : 0;
  };
  // Цвет — ДОПУЩЕНИЕ (в таблицах пользователя шкалы цвета нет): треть и две трети остатка прочности. Пороги те же, что у прочих полосок игры: слабое красным, среднее жёлтым.
  const durTone = share => share < 1 / 3 ? 'bad' : share < 2 / 3 ? 'warn' : 'ok';

  // ---------- схема носом вверх ----------
  // Сетка конструктора — 5 рядов (поперёк корпуса) × 7 столбцов (вдоль, больший столбец ближе к носу).
  // Здесь она ПОВЁРНУТА: строка экрана — столбец корпуса от носа к корме, колонка экрана — ряд.
  // Клетки те же, пересчитывать нечего.
  function renderGrid() {
    const d = shipDesign(ship);
    // Пустые ряды и столбцы сетки обрезаем: форма корабля закреплена, выбрать клетку вне её нельзя,
    // и пустая рамка 5 × 7 только отодвигала бы список модулей вниз. Силуэт при этом тот же.
    const rs = d.decks.map(dk => dk[0]), cs = d.decks.map(dk => dk[1]);
    const r0 = Math.min(...rs), r1 = Math.max(...rs), c0 = Math.min(...cs), c1 = Math.max(...cs);
    let html = '<div class="nose">▲ нос</div>' +
      `<div id="sh-cells" style="grid-template-columns:repeat(${r1 - r0 + 1},1fr);` +
      `max-width:${Math.min(330, (r1 - r0 + 1) * 66)}px">`;
    // Самая крепкая палуба задаёт шкалу полосок — сравнение идёт внутри одного корабля.
    const best = Math.max(1, ...d.decks.map(dk => deckDur(ownDeck(dk[0], dk[1]))));
    for (let c = c1; c >= c0; c--) for (let r = r0; r <= r1; r++) {
      const dk = deckAt(d, r, c), sec = deckSector(r, c), key = r + ':' + c;
      if (!dk) { html += '<button class="cell void" disabled></button>'; continue; }
      const mods = ownDeck(r, c), u = deckUse(r, c, mods);
      const dur = deckDur(mods), rel = dur / best, hits = deckHits(mods);
      const dmg = Math.min(dur, ((ship.deckDmg || {})[key]) || 0), share = dur > 0 ? (dur - dmg) / dur : 1;
      html += `<button class="cell built${sec === CITADEL_SECTOR ? ' citadel' : ''}${key === selDeck ? ' sel' : ''}"` +
        ` data-r="${r}" data-c="${c}" title="${esc(SECTOR_NAMES[sec])} · прочность ${n0(dur - dmg)} из ${n0(dur)}` +
        ` (${Math.round(rel * 100)} % от самой крепкой палубы)` +
        (hits ? ` · держит ${hits} попад. кинетики ${deckTier(mods)} ур.` : '') +
        ` · слотов ${u.used} из ${u.cap}">` +
        `${sec === CITADEL_SECTOR ? 'Ц' : sec}<i>${u.used}/${u.cap}</i>` +
        `<b class="dur ${durTone(share)}"><i style="width:${Math.round(share * 100)}%"></i></b></button>`;
    }
    $('sh-grid').innerHTML = html + '</div>';
    $('sh-grid').querySelectorAll('.cell.built').forEach(b => b.onclick = () => {
      selDeck = b.dataset.r + ':' + b.dataset.c; render();
    });
  }

  // СОСТОЯНИЕ ЖИЗНЕОБЕСПЕЧЕНИЯ (слово пользователя 2027-01-01: «не хватает статуса жизнеобеспечения — сколько из скольки загружено, сколько потребление и на
  // сколько хватит»): на палубе с модулем ЖО — запас корабля (Ship.lifeLeft, пайки 1 ур. с учётом сытости) из вместимости (Ship.lifeCap), едоки (Ship.crew:
  // экипаж и занятые колониальные модули), расход за такт и сутки, сколько хватит (сутки и длина скачка по пище), пища в трюме — пополнит ЖО при посадке.
  // Те же функции, что тратят пищу в полёте; своих расчётов нет.
  function lifeHtml(mods) {
    if (!tbl || !mods.some(x => modKey(x) === 'life_support')) return '';
    const st = Ship.stats(tbl, ship), cap = Ship.lifeCap(tbl, st, ship), left = Ship.lifeLeft(tbl, ship, st), eaters = Ship.crew(ship);
    const perTick = eaters * COL.FOOD_PER_POP, perDay = perTick * COL.DAY_TICKS, days = perTick > 0 ? left / perDay : Infinity;
    const kpcNow = perTick > 0 ? left / (perTick * Ship.jumpTicks(1)) : Infinity, kpcFull = Ship.lifeKpc(tbl, ship), hold = (ship.cargo || {}).food || 0;
    const k = ship.foodK > 0 ? ship.foodK : 1, pct = cap > 0 ? Math.round(left / cap * 100) : 0;
    const f1 = v => !isFinite(v) ? '∞' : v < 10 ? v.toFixed(1).replace('.', ',') : n0(v), kp = v => !isFinite(v) ? '∞' : v.toFixed(2).replace('.', ',');
    return '<div class="durline" style="margin-top:6px"><span>Жизнеобеспечение корабля</span><b>' + n0(left) + ' из ' + n0(cap) + ' пайков · ' + pct + ' %</b></div>' +
      '<div class="note">Едоков ' + eaters + (eaters > 1 ? ' (экипаж и колонисты в анабиозе)' : ' (экипаж)') + ' · расход ' + f1(perTick) + ' пайка за такт, ' + n0(perDay) + ' в сутки · ' +
      'хватит на ' + (isFinite(days) && days < 2 ? Math.round(days * 24) + ' ч' : f1(days) + ' сут') + ' · скачок до ' + kp(kpcNow) + ' кпк (полное ЖО — ' + kp(kpcFull) + ' кпк)' + (k !== 1 ? ' · сытость пищи ×' + k.toFixed(2).replace('.', ',') : '') +
      ' · пища в трюме: ' + n0(hold) + (hold > 0 ? ' — пополнит ЖО при посадке' : '') + '.</div>';
  }
  // Что стоит на выбранной палубе — и правка на месте: снять одно, поставить другое.
  function renderDeck() {
    const el = $('sh-deck'), d = shipDesign(ship);
    if (!selDeck) { el.innerHTML = '<div class="note">Выберите палубу на схеме — увидите, что на ней стоит, и сможете поменять.</div>'; return; }
    const [r, c] = selDeck.split(':').map(Number);
    if (!deckAt(d, r, c)) { el.innerHTML = ''; return; }
    const mods = ownDeck(r, c), sec = deckSector(r, c), cit = sec === CITADEL_SECTOR;
    const u = deckUse(r, c, mods), engOk = engineOk(d, r, c);
    const live = mods.filter(x => SHIP_PART[modKey(x)]);
    const dur = deckDur(mods), hits = deckHits(mods);
    const dmg = Math.min(dur, ((ship.deckDmg || {})[selDeck]) || 0), gone = (ship.deckDead || []).includes(selDeck);
    let html = `<div class="ph">Палуба ${r + 1}·${c + 1} — ${esc(SECTOR_NAMES[sec])} · слотов ${u.used} из ${u.cap}</div>` +
      `<div class="durline"><span>Прочность палубы</span><b>${dmg > 0 ? n0(dur - dmg) + ' из ' : ''}${n0(dur)}</b>` +
      (hits ? `<i>держит ${hits} попад. кинетического орудия ${deckTier(mods)} ур.</i>` : '') + '</div>' +
      (gone ? '<div class="note bad">Палуба разрушена — её модули не работают.</div>' : '') +
      (RO || !(dmg > 0) ? '' : deckRepairBtn(selDeck)) + lifeHtml(mods);
    if (RO || ship.refit) {                       // чужой корабль или идёт перестройка: модули списком, без правки
      el.innerHTML = html + (RO ? '' : refitHtml()) + (live.length ? live.map((x, i) => `<div class="slot"><span>${i + 1}</span><div class="lock">${esc(SHIP_PART[modKey(x)].name)}` +
        ` · ${modTier(x)} ур. · ${partSlotSize(modTier(x), modKey(x))} слот${partSlotSize(modTier(x), modKey(x)) > 1 ? 'а' : ''} · ${partMass(modKey(x), modTier(x))} т</div></div>`).join('')
        : '<div class="note">Палуба пуста.</div>');
      return;
    }
    const tierOpts = (key, t) => [1, 2, 3].map(x => {
      const size = partSlotSize(x, key), fits = size <= u.free + partSlotSize(t, key);
      return `<option value="${x}"${x === t ? ' selected' : ''}${fits ? '' : ' disabled'}>` +
        `${x} ур. · ${size} слот${size > 1 ? 'а' : ''} · ${partMass(key, x)} т</option>`;
    }).join('');
    live.forEach((x, i) => {
      const key = modKey(x), t = modTier(x), lock = cit && i < CITADEL_MANDATORY.length;
      html += `<div class="slot"><span>${i + 1}</span>` +
        (lock ? `<div class="lock">🔒 ${esc(SHIP_PART[key].name)} — обязательно</div>`
              : `<select data-i="${i}" data-f="key">` + SHIP_MODULES.map(m => {
                  const no = isEngine(m.key) && !engOk;
                  return `<option value="${m.key}"${m.key === key ? ' selected' : ''}${no ? ' disabled' : ''}>` +
                    `${esc(m.name)}${no ? ' (кормовее не двигатели)' : ''}</option>`;
                }).join('') + '</select>') +
        `<select class="tier" data-i="${i}" data-f="tier">${tierOpts(key, t)}</select>` +
        // У обязательного модуля крестика нет, но место под него остаётся: иначе его строка длиннее
        // остальных и выпадает из общей линии.
        (lock ? '<span class="x-gap"></span>' : `<button class="x" data-i="${i}" title="снять">✕</button>`) + '</div>';
    });
    if (u.free > 0) html += '<div class="slot"><span>+</span><select data-f="add">' +
      '<option value="">— поставить модуль —</option>' + SHIP_MODULES.map(m => {
        const no = isEngine(m.key) && !engOk;
        return `<option value="${m.key}"${no ? ' disabled' : ''}>${esc(m.name)} · ${m.mass} т${no ? ' (кормовее не двигатели)' : ''}</option>`;
      }).join('') + '</select></div>';
    html += '<div class="note">Форма корабля закреплена: палубы не добавляются и не снимаются. ' +
      'Модуль 1 / 2 / 3 уровня занимает 1 / 2 / 4 слота, поэтому на обычную палубу входит один модуль 3 уровня. ' +
      'Правка меняет ЭТОТ корабль, а не чертёж в конструкторе.</div>';
    el.innerHTML = html + refitHtml();
    // правка — в черновик (editDeck): индексы те же, черновик — копия палубы
    const put = (i, key, t) => { if (RO) return; editDeck(r, c)[i] = modId(key, t); World.save(); render(); };   // чужой корабль — только смотреть
    el.querySelectorAll('select[data-f="key"]').forEach(s => s.onchange = () =>
      put(+s.dataset.i, s.value, modTier(live[+s.dataset.i])));
    el.querySelectorAll('select[data-f="tier"]').forEach(s => s.onchange = () =>
      put(+s.dataset.i, modKey(live[+s.dataset.i]), +s.value));
    el.querySelectorAll('button.x').forEach(b => b.onclick = () => {
      if (RO) return;
      editDeck(r, c).splice(+b.dataset.i, 1); World.save(); render();
    });
    const add = el.querySelector('select[data-f="add"]');
    if (add) add.onchange = () => { if (add.value && !RO) { editDeck(r, c).push(modId(add.value, 1)); World.save(); render(); } };
  }
  // СМЕТА ПЕРЕСТРОЙКИ (Colony.refitQuote): что снять и поставить, что вернётся в трюм, что и почём нужно, сколько времени, где можно
  const compList = bag => Object.keys(bag).map(k => esc(Colony.compName(k.slice(0, -1), +k.slice(-1)) || k) + ' ' + n0(bag[k])).join(', ') || '—';
  const modList = L => { const n = {}; for (const x of L) n[x] = (n[x] || 0) + 1; return Object.keys(n).map(x => esc((SHIP_PART[modKey(x)] || {}).name || x) + ' ' + modTier(x) + ' ур.' + (n[x] > 1 ? ' × ' + n[x] : '')).join(', ') || '—'; };
  const refitCol = () => col || npcHere();
  function refitHtml() {
    if (ship.refit) {
      if (Colony.refitStep(ship, Date.now())) { World.save(); return '<div class="note">Перестройка закончена — новая сборка на месте.</div>'; }
      return '<div class="ph">Перестройка идёт</div><div class="note">Готово через ' + fmtT((ship.refit.until - Date.now()) / 1000) + '. До конца корабль стоит на верфи.</div>';
    }
    if (!ship.refitDraft) return '';
    const st = Ship.stats(tbl, ship), q = Colony.refitQuote(ship, refitCol(), ship.refitDraft, Ship.cargoFree(tbl, ship, st));
    if (!q.add.length && !q.del.length) return '<div class="note">Черновик совпадает с кораблём — перестраивать нечего.</div><div class="row"><button data-act="refitcancel">Отменить черновик</button></div>';
    return '<div class="ph">Смета перестройки</div><div class="kv">' +
      '<div><span>Снять</span><b>' + modList(q.del) + '</b></div>' +
      '<div><span>Поставить</span><b>' + modList(q.add) + '</b></div>' +
      '<div><span>Вернётся в трюм</span><b>' + compList(q.back) + '</b></div>' +
      '<div><span>Нужно компонентов</span><b>' + compList(q.cost) + '</b></div>' +
      '<div><span>Цена</span><b>' + (q.own ? 'своя колония — компоненты с её склада, работа даром' : q.price > 0 ? n0(q.price) + ' крипты (компоненты колонии + 20 % за работу)' : '—') + '</b></div>' +
      '<div><span>Время</span><b>' + (q.ticks ? fmtT(q.ticks * COL.TICK_MS / 1000) : 'сразу') + '</b></div></div>' +
      (q.err ? '<div class="note bad">Нельзя: ' + esc(q.err) + '.</div>' : '') +
      '<div class="row"><button data-act="refit" class="primary" ' + (q.ok ? '' : 'disabled') + '>Перестроить</button><button data-act="refitcancel">Отменить черновик</button></div>';
  }

  // ---------- имя, класс, флот ----------
  function renderIdent() {
    const d = shipDesign(ship), st = Ship.stats(tbl, ship);
    const name = $('f-name');
    if (RO) {                                     // чужой: имя не правится, флота и приписки нет — хозяин
      name.disabled = true; name.value = shipName(ship);
      $('sh-title').innerHTML = esc(shipName(ship)) + ` <span style="color:${RO.color};font-size:.7em">· ${esc(RO.owner)} · только просмотр</span>`;
      document.title = 'Уроборос · ' + shipName(ship);
      $('sh-cls').textContent = (st.clsName || shipClassName(d)) + ' · чертёж «' + d.name + '»';
      const fl = $('f-fleet').closest('.fld'); if (fl) fl.style.display = 'none';   // hidden перебивает display у .fld
      $('sh-home').textContent = RO.owner;
      return;
    }
    if (document.activeElement !== name) name.value = ship.name || '';
    name.placeholder = ship.design + ' #' + ship.id;
    $('sh-title').textContent = shipName(ship);
    document.title = 'Уроборос · ' + shipName(ship);
    $('sh-cls').textContent = (st.clsName || shipClassName(d)) + ' · чертёж «' + d.name + '»'
      + (shipRole(ship) ? ' · ' + ROLE_NAME[shipRole(ship)] : '');
    // Флоты — просто имена: корабль числится в том, что записан у него (ship.fleet).
    const all = [...new Set(World.fleet().map(s => s.fleet).filter(Boolean))].sort();
    $('f-fleet').innerHTML = '<option value="">— без флота —</option>' +
      all.map(f => `<option value="${esc(f)}"${f === ship.fleet ? ' selected' : ''}>${esc(f)}</option>`).join('');
    const home = ship.home ? World.colony(ship.home.star, ship.home.planet) : null;
    $('sh-home').textContent = ship.home
      ? (World.galaxy().stars[ship.home.star].name + ', планета ' + ship.home.planet
         + (home ? '' : ' (колонии больше нет)'))
      : 'нет';
  }

  // ---------- характеристики ----------
  // Разбиты на группы (полёт, корпус, трюм, экипаж): одиннадцать строк подряд читаются как список
  // чисел, а группами — как паспорт корабля.
  function renderStats() {
    const d = shipDesign(ship), st = Ship.stats(tbl, ship);
    const tank = Ship.tankOf(ship), fuel = shipFuel(ship);
    const lt = Ship.lifeTicks(tbl, ship, st);
    const rows = [
      ['grp', 'Полёт'],
      ['Ускорение', n2(st.accel) + ' ед./с²'],
      ['Систему насквозь', fmtT(st.accel > 0 ? travelTime(st.accel, 2 * SYSTEM_RADIUS * AU) : Infinity)],
      ['Запас Δv', isFinite(st.dv) ? n0(st.dv * fuel) + ' / ' + n0(st.dv) : 'от реактора'],
      ['Бак', tank ? Math.round(fuel * 100) + ' % · ' + shipTankText(ship) : 'нет'],
      ['grp', 'Корпус'],
      ['Масса', n0(st.mass) + ' т'],
      ['Прочность модулей', n0(st.durability || 0)],
      ['Энергия', n0(st.energyGen || 0) + ' / с · запас ' + n0(st.energyStore || 0)],
      ['grp', 'Трюм'],
      // ЧУЖОЙ — ТРЮМ СКРЫТ: только вместимость (свойство сборки), ни занятого места, ни массы груза
      ...(RO ? [['Вместимость', n0(st.capacity)], ['Содержимое', 'скрыто']] : [
      // Кошелёк игрока общий (ТЗ §8.31) и живёт без колонии (старт торговцем, 2026-12-13) — видно здесь.
      ['Баланс игрока', n0(Math.round(World.crypto || 0)) + ' крипты'],
      ['Занято', n0(Ship.cargoUsed(ship)) + ' / ' + n0(st.capacity)],
      ['Груз', n0(Ship.cargoMass(ship)) + ' т · разгон × ' + n2(Ship.cargoK(tbl, ship, st))]]),
      ['grp', 'Экипаж'],
      ['Людей на борту', Ship.crew(ship) + ' + ' + (ship.pax || 0) + ' пасс. из ' + paxCap(d)],
      ['Жизнеобеспечение', n0(Ship.lifeLeft(tbl, ship, st)) + ' пищи · ' + fmtT(lt * COL.TICK_MS / 1000)],
    ];
    $('sh-stats').innerHTML = '<div class="kv">' + rows.map(([k, v]) =>
      k === 'grp' ? `<div class="grp">${v}</div>` : `<div><span>${k}</span><b>${v}</b></div>`).join('') + '</div>';
  }

  // ---------- трюм и склад ----------
  const resName = k => {
    const r = RAW_ALL.find(x => x.key === k);
    if (r) return r.name;
    if (k === 'food') return 'Пища';
    if (FUEL[k]) return FUEL[k].name;
    return Colony.compName(k.slice(0, -1), +k.slice(-1)) || k;
  };
  // Строка перегрузки: сколько есть, сколько взять и куда. Поле количества запоминать не нужно —
  // по умолчанию в нём всё, что есть.
  // ПОЛЕ КОЛИЧЕСТВА ИЩЕТСЯ В СВОЁМ СТОЛБЦЕ: один и тот же ресурс лежит и в трюме, и на складе, и
  // поиск по всему документу брал бы чужое поле (вода на складе читалась из трюма).
  const moveRow = (side, key, qty, act, label, dis) =>
    `<div class="tr${qty > 0.5 ? '' : ' zero'}"><span>${esc(resName(key))}</span><b>${n0(qty)}</b>` +
    `<input type="number" min="0" step="1" value="${Math.floor(qty)}" data-q="${side}:${esc(key)}">` +
    `<button data-${act}="${esc(key)}" ${dis ? 'disabled' : ''}>${label}</button></div>`;
  const amount = (side, key, have) => {
    const el = document.querySelector(`input[data-q="${CSS.escape(side + ':' + key)}"]`);
    const v = el ? parseFloat(el.value.replace(',', '.')) : have;
    return !isFinite(v) || v <= 0 ? 0 : Math.min(v, have);
  };
  const bar = (f, bad) => `<div class="bar-l${bad ? ' bad' : ''}"><i style="width:${Math.max(0, Math.min(1, f)) * 100}%"></i></div>`;

  // СКЛАД ПОКАЗЫВАЕТ ВЕСЬ ПЕРЕЧЕНЬ СЫРЬЯ, ДАЖЕ НУЛЕВОЙ (решение пользователя 2026-12-09): видно не
  // только что есть, но и чего нет, и список не прыгает при каждой перегрузке. Компоненты и пища —
  // только когда они есть: их видов втрое больше сырья, нулями они залили бы колонку.
  const rawRows = have => RESOURCES.map(r => [r.key, have(r.key) || 0])
    .sort((a, b) => b[1] - a[1]);
  function renderHold() {
    const st = Ship.stats(tbl, ship), used = Ship.cargoUsed(ship);
    const cargo = ship.cargo || {};
    const extra = Object.entries(cargo)
      .filter(e => e[1] > 0.5 && !RESOURCES.some(r => r.key === e[0]))
      .sort((a, b) => b[1] - a[1]);
    const rows = rawRows(k => cargo[k]).concat(extra);
    // ДЕНЬГИ — ПЕРВОЙ СТРОКОЙ ОБОИХ СКЛАДОВ (слово пользователя 2026-12-30: «в своём — своих, в колонии — колонии»): кошелёк игрока; чужой корабль — скрыто
    let html = (RO ? '' : moneyRow('Ваши деньги', World.crypto)) + `<div class="sub">${n0(used)} / ${n0(st.capacity)} объёма · ${n0(Ship.cargoMass(ship))} т</div>` +
      bar(used / Math.max(1, st.capacity), Ship.cargoFree(tbl, ship, st) <= 0);
    const ncH = !col ? npcHere() : null;   // у колонии NPC «→ склад» кладёт на её склад внаём (renderRent)
    html += '<div class="list">' +
      // рядом ни своей колонии, ни колонии NPC (открытый космос, чужая планета) — «Выбросить»: контейнер с грузом на месте корабля (Ship.jettison)
      rows.map(e => (col || ncH) ? moveRow('hold', e[0], e[1], 'put', '→ склад', e[1] <= 0) : moveRow('hold', e[0], e[1], 'jet', 'Выбросить', e[1] < 1)).join('') + '</div>';
    if (!col && !ncH) html += '<div class="note">«Выбросить» — груз уходит за борт контейнером на месте корабля: его можно подобрать захватом, через час он пропадает.</div>';
    if (!col && ncH) html += '<div class="note">«→ склад» — на склад колонии внаём: ' + Math.round(Colony.RENT.DAY * 100) + ' % ценности в сутки, платится при выдаче.</div>';
    else if (!col) html += '<div class="note">Колонии под рукой нет: выгружать можно, только когда корабль сел на планету с колонией.</div>';
    else html += '<div class="row" style="margin-top:8px"><button data-act="unloadall" ' +
      (used > 0 ? '' : 'disabled') + '>Выгрузить всё</button></div>';
    // Колонисты — тем же местом, что и груз: они едут в трюме и расселяются по куполам сами.
    const capPax = paxCap(shipDesign(ship));
    // Свободные места в куполах — те же, по которым расселяет Colony.landPax: пустой колонии
    // высаживать некуда, и кнопка об этом говорит прямо, а не молчит.
    const domes = col && Colony.domeLoad ? Colony.domeLoad(col) : [];
    const roomPax = domes.reduce((a, d) => a + Math.max(0, d.cap - d.n), 0);
    // без купола, но со зданиями — колонисты сходят ВАХТОЙ (Colony.landPax): купол не нужен, каждый ест 1 пищу за такт со склада
    const shiftOk = !!col && !domes.length && (col.buildings || []).some(b => !b.dead);
    html += '<div class="ph">Колонисты</div>' +
      `<div class="sub">На борту ${ship.pax || 0} из ${capPax}` +
      (col ? (shiftOk ? ' · куполов нет — сойдут вахтой' : ' · мест в куполах ' + roomPax) : '') + '</div>' +
      (capPax > 0
        ? '<div class="row"><button data-act="paxdown" ' + ((ship.pax > 0 && col && (roomPax > 0 || shiftOk)) ? '' : 'disabled') + '>' + (shiftOk ? 'Высадить вахту' : 'Высадить') + '</button>' +
          '<button data-act="paxup" ' + ((col && col.pop > 0 && (ship.pax || 0) < capPax) ? '' : 'disabled') + '>Взять на борт</button></div>' +
          (!col && npcHere() ? '<div class="list">' + paxRow(npcHere()) + '</div>' : '') +   // купить и продать у колонии NPC
          (col && ship.pax > 0 && roomPax <= 0 && !shiftOk
            ? '<div class="note bad">Высаживать некуда: в куполах нет свободных мест. Постройте купол — колонисты сойдут сами.</div>' : '') +
          (shiftOk ? '<div class="note">Вахта живёт без купола: каждый вахтовик ест 1 пищу за такт со склада колонии — выгрузите пищу из трюма. Без пищи вахтовик гибнет.</div>' : '') +
          '<div class="note">Высаженные расселяются по свободным местам в куполах сами; взять на борт можно только тех, кто не занят на стройке.</div>'
        : '<div class="note">Нет колониального модуля — везти колонистов не в чем.</div>');
    // РОБОТЫ — на местах колонистов, в пути выключены (не едят, тарифа не платят); взять и высадить — у своей колонии (Ship.boardBots/landBots)
    if (capPax > 0 && ((ship.bots || 0) > 0 || (col && (col.robots || 0) > 0))) {
      const room = capPax - (ship.pax || 0) - (ship.bots || 0);
      html += '<div class="ph">Роботы</div>' + `<div class="sub">На борту ${ship.bots || 0} (выключены)` + (col ? ' · в колонии ' + (col.robots || 0) : '') + '</div>' +
        '<div class="row"><button data-act="botdown" ' + (col && ship.bots > 0 ? '' : 'disabled') + '>Высадить роботов</button>' +
        '<button data-act="botup" ' + (col && col.robots > 0 && room > 0 ? '' : 'disabled') + '>Взять роботов</button></div>' +
        '<div class="note">Робот занимает место колониста. В пути выключен: пищи не ест, тарифа не платит. В колонии — 10 реголита и 20 водорода за такт.</div>';
    }
    $('sh-hold').innerHTML = html;
  }

  // Колония NPC там, где корабль СЕЛ, — с ней можно торговать (План «Старт торговцем», этап 5; Colony.trade).
  // Станция торговца — тоже биржа (ТЗ §8.38 «Биржа станции»): та же сделка Colony.trade, кошелёк станции — кошелёк торговца.
  const npcHere = () => (ship && ship.landed && ship.planet != null)
    ? (World.npcList().find(e => e.star === ship.star && e.planet === ship.planet) || {}).col || (World.raw().ocol || {})[ship.star + ':' + ship.planet]
      || (T => T && Npc.stationPurse ? Npc.stationPurse(T) : null)((World.traderList ? World.traderList() : []).find(x => x.station && x.station.star === ship.star && x.station.planet === ship.planet))   // кошелёк станции — торговца
      || (P => P ? Npc.Free.baseCol(P) : null)((World.pirateList ? World.pirateList() : []).find(x => x.star === ship.star && x.planet === ship.planet && !(x.ship && x.ship.dead)))   // пиратская станция
      || null : null;
  // КОЛОНИСТЫ НА БИРЖЕ КОЛОНИИ NPC — в обе стороны (Colony.paxQuote — она продаёт безработных, Colony.paxBid — покупает на
  // свободные рабочие места); одна строка и на бирже, и в разделе «Колонисты» трюма. Количество — из поля своей строки.
  function paxRow(nc) {
    const P = Colony.paxQuote(nc, surfOf()), B = Colony.paxBid(nc, surfOf());
    if (!P && !B) return '';
    const wallet = World.crypto || 0, room = Math.max(0, paxCap(shipDesign(ship)) - (ship.pax || 0));
    const nP = P ? Math.min(P.qty, room, Math.floor(wallet / Math.max(1e-9, P.ask))) : 0, nS = B ? Math.min(B.qty, ship.pax || 0) : 0;
    const what = (B && B.qty > 0 ? 'берёт ' + n0(B.qty) + ' по ' + n0(Math.round(B.bid)) : 'не берёт') + ' · ' +
      (P && P.qty > 0 ? 'даёт ' + n0(P.qty) + ' по ' + n0(Math.round(P.ask)) : 'безработных нет') + ' · мест на борту ' + n0(room);
    return `<div class="tr${(P && P.qty > 0) || (B && B.qty > 0) ? '' : ' zero'}"><span>Колонисты<i> ${what}</i></span>` +
      `<b>${n0(ship.pax || 0)}</b><input type="number" min="0" step="1" value="${Math.max(0, nS || nP)}">` +
      `<button data-tsell="pax" ${nS > 0 ? '' : 'disabled'}>Продать</button><button data-tbuy="pax" ${nP > 0 ? '' : 'disabled'}>Купить</button></div>`;
  }
  // СКЛАД КОЛОНИИ NPC — ВАШЕ ДОБРО НА ЕЁ СКЛАДЕ, А НЕ БИРЖА (слово пользователя 2026-12-25: «склад колонии должен показывать ресурсы
  // игрока на этой колонии, а не биржу; это меню перегрузки с корабля на планету и с планеты на корабль, а не альтернативный доступ
  // к бирже»): аренда склада (Colony.rentPut/rentTake: 1 % ценности в сутки, платится при выдаче) — «→ трюм» здесь, «→ склад» в
  // колонке трюма; ниже — заказ производству (готовое ложится сюда же). Биржа и задания — на экране планеты, раздел «Биржа».
  const moneyRow = (t, v) => `<div class="money"><span>${t}</span><b>${n0(Math.floor(v || 0))} крипты</b></div>`;
  // деньги колонии: у NPC и станции — её кошелёк, у своей колонии — ваш (общий кошелёк игрока), у колонии другого игрока — не показываем
  const colMoney = c => Colony.isPlayerCol(c) && Colony.colOwner(c) !== Colony.me() ? '' :
    moneyRow(Colony.isPlayerCol(c) ? 'Деньги колонии (ваш кошелёк)' : 'Деньги колонии', Colony.colPurse(c).get());
  function renderRent(nc) {
    const gs = World.galaxy().stars[nc.star], H = (nc.held || {})[Colony.me()], st = Ship.stats(tbl, ship), free = Ship.cargoFree(tbl, ship, st);
    const goods = H ? Object.keys(H.goods).filter(k => H.goods[k] >= 1).sort((a, b) => H.goods[b] - H.goods[a]) : [];
    let html = colMoney(nc) + `<div class="sub">Ваш склад у ${nc.station ? esc(nc.name || 'станции') : 'колонии ' + esc(gs ? gs.name : 'NPC')} · хранение ${Math.round(Colony.RENT.DAY * 100)} % ценности в сутки, платится при выдаче</div>`;
    html += '<div class="list">' + (goods.length ? goods.map(k => moveRow('rent', k, H.goods[k], 'rtake', '→ трюм', free <= 0)).join('')
      : '<div class="note">Вашего добра здесь нет. Положить — кнопкой «→ склад» в колонке трюма.</div>') + '</div>';
    if (goods.length) html += `<div class="note">Долг за хранение: ${n0(Math.ceil(H.debt || 0))} крипты — спишется при выдаче.</div>`;
    // заказы у этой колонии: сделано из скольких и отсчёт до выдачи целиком (Colony.jobEta)
    const jobs = Colony.jobEta(nc, Colony.me(), Date.now());
    if (jobs.length) html += '<div class="sub">Заказы — выдаются целиком</div><div class="kv">' + jobs.map(j =>
      `<div><span>${esc(j.name)} · готово ${n0(j.done)} из ${n0(j.n)}</span><b data-eta="${isFinite(j.at) ? j.at : ''}">${etaText(j.at)}</b></div>`).join('') + '</div>';
    if (free <= 0) html += '<div class="note bad">Трюм полон — забирать некуда.</div>';
    html += '<div class="note">Торговать с колонией — на экране планеты, раздел «Биржа».</div>';
    // заказ производству — не здесь (слово пользователя 2026-12-25: «заказы производству тоже не тут должны быть»): место — План
    $('sh-store').innerHTML = html;
  }
  function renderStore() {
    if (!col) {
      const nc = npcHere();
      if (nc) return renderRent(nc);
      $('sh-store').innerHTML = '<div class="note">Корабль не на планете с колонией — склада рядом нет.</div>';
      return;
    }
    const st = Ship.stats(tbl, ship), free = Ship.cargoFree(tbl, ship, st);
    const sum = Colony.summary(col, surfOf());
    // Что есть на складе — у Colony.colonyGoods (свой перечень не заводим), а нулевое сырьё
    // дописываем, чтобы перечень был полным.
    const goods = Ship.colonyGoods(col);
    const got = Object.fromEntries(goods.map(g => [g.key, g.qty]));
    const extra = goods.filter(g => !RESOURCES.some(r => r.key === g.key))
      .sort((a, b) => b.qty - a.qty).map(g => [g.key, g.qty]);
    const rows = rawRows(k => got[k]).concat(extra);
    let html = colMoney(col) + `<div class="sub">${n0(sum.used)} / ${n0(sum.cap)} объёма</div>` + bar(sum.used / Math.max(1, sum.cap), sum.room <= 0);
    html += '<div class="list">' +
      rows.map(e => moveRow('store', e[0], e[1], 'take', '→ трюм', free <= 0 || e[1] <= 0)).join('') + '</div>';
    if (free <= 0) html += '<div class="note bad">Трюм полон — брать некуда.</div>';
    $('sh-store').innerHTML = html;
  }
  // Поверхность нужна Colony.summary (вместимость склада считается по зданиям на карте).
  let surfCache = null;
  function surfOf() {
    if (surfCache) return surfCache;
    const gal = World.galaxy(), star = gal.stars.find(s => s.id === ship.star);
    const sys = generateSystem(star), body = sysBody(sys, ship.planet);
    surfCache = body ? generateSurface(body, star) : null;
    return surfCache;
  }

  // РЕМОНТ (слово пользователя 2026-12-25: «механика починки корабля кнопкой в меню космодрома и в меню самого корабля, там же, где
  // взлёт»): смета — Colony.repairQuote (компоненты модулей повреждённых палуб в доле урона), в подсказке кнопки — цена или почему нельзя.
  // Ремонт выбранной палубы (слово пользователя 2026-12-26: «нет кнопки ремонта палубы при её выделении»): та же смета, только эта палуба.
  // откуда компоненты ремонта: из трюма, со склада колонии (Colony.repairQuote fromHold/fromCol)
  const repWhere = q => [Object.keys(q.fromHold || {}).length ? 'из трюма: ' + compList(q.fromHold) : '', Object.keys(q.fromHeld || {}).length ? 'со своего склада у колонии: ' + compList(q.fromHeld) : '', Object.keys(q.fromCol || {}).length ? 'со склада колонии: ' + compList(q.fromCol) : ''].filter(Boolean).join(' · ') || compList(q.cost);
  // окно списания ремонта, как при добыче (GainPop): из трюма, со склада колонии, крипта
  function repairPop(r, W) {
    if (typeof GainPop === 'undefined') return;
    if (!r.ok) { GainPop.show('Ремонт не вышел: ' + r.err, [], true); return; }
    const C = ship.cargo || {}, rows = [], nm = k => Colony.compName(k.slice(0, -1), +k.slice(-1));
    for (const k in r.fromHold || {}) rows.push({ name: nm(k) + ' (трюм)', was: (C[k] || 0) + r.fromHold[k], d: -r.fromHold[k] });
    for (const k in r.fromCol || (r.fromHold ? {} : r.cost)) rows.push({ name: nm(k) + ' (склад колонии)', was: null, d: -(r.fromCol || r.cost)[k] });
    if (r.price) rows.push({ name: 'Крипта', was: W.get() + r.price, d: -r.price });
    GainPop.show('Отремонтировано · прочность +' + n0(r.dmg), rows);
  }
  function deckRepairBtn(key) {
    const q = Colony.repairQuote(ship, ship.landed ? refitCol() : null, key);
    const tip = q.ok ? repWhere(q) + (q.price ? ' · плата ' + n0(q.price) + ' крипты' : ' · своя верфь — работа даром') : 'Нельзя: ' + q.err;
    return '<div class="row"><button data-act="repairdeck" data-deck="' + key + '" ' + (q.ok ? 'class="primary"' : 'disabled') + ' title="' + esc(tip) + '">Отремонтировать палубу</button>' +
      (q.canOrder ? '<button data-act="repairorder" data-deck="' + key + '" title="Недостающее — заказом производству этой колонии из вашего сырья (трюм и ваш склад у колонии); готовое ляжет на ваш склад, ремонт возьмёт его оттуда">Заказать недостающее</button>' : '') +
      '<span class="note">' + esc(q.ok ? repWhere(q) + (q.price ? ' · плата ' + n0(q.price) + ' крипты' : '') : q.err + (q.canOrder ? ' — можно заказать производству колонии из сырья трюма' : '')) + '</span></div>';
  }
  // ПОГИБШИЙ КОРАБЛЬ (слова пользователя 2026-12-26: «с сообщением, конечно, о смерти»; «если у игрока несколько кораблей, с погибшего можно
  // было бы выбрать новый корабль из списка доступных»): вместо действий — причина гибели и живые корабли флота, переход к любому из них.
  function deadHtml() {
    const alive = World.fleet().filter(s => s !== ship && !s.dead);
    return '<div class="dead-box"><b>Корабль погиб</b><div>' + esc(ship.deadWhy || 'корабль разрушен') + '. Останки висят на месте с маячком.</div>' +
      (alive.length ? '<div class="note">Выберите корабль, на котором продолжить:</div>' + alive.map(s =>
        '<button data-act="takeship" data-id="' + s.id + '">' + esc(shipName(s)) + ' · ' + esc((World.galaxy().stars[s.star] || {}).name || '') + '</button>').join('')
        : '<div class="note">Живых кораблей во флоте нет. Новый старт — с нуля, у случайной колонии NPC этого мира: колонии, кошелёк и склады не сохраняются.</div>' +
          '<button data-act="restart" class="primary">Начать заново</button>') + '</div>';
  }
  function repairBtn() {
    const q = Colony.repairQuote(ship, ship.landed ? refitCol() : null);
    const tip = !(q.dmg > 0) ? 'Повреждений нет' : (q.ok ? repWhere(q) + (q.price ? ' · плата ' + n0(q.price) + ' крипты' : ' · своя верфь — работа даром') : 'Нельзя: ' + q.err);
    return '<button data-act="repair" ' + (q.ok ? 'class="primary"' : 'disabled') + ' title="' + esc(tip) + '">Ремонт' + (q.dmg > 0 ? ' · ' + Math.round(100 * (1 - q.dmg / q.total)) + ' %' : '') + '</button>' +
      (q.canOrder ? '<button data-act="repairorder" title="Недостающие компоненты — заказом производству этой колонии из вашего сырья (трюм и ваш склад у колонии); сделанное ляжет на ваш склад, ремонт возьмёт его оттуда">Заказать недостающее к ремонту</button>' : '');
  }
  // ---------- ВЕРХНЯЯ ЛЕНТА ДЕЙСТВИЙ (решение пользователя 2026-12-09: кнопки наверх) ----------
  function renderActs() {
    if (ship.dead) { $('sh-acts').innerHTML = deadHtml(); return; }
    const st = Ship.stats(tbl, ship), tank = Ship.tankOf(ship);
    const fuel = shipFuel(ship);
    const lifeF = Ship.lifeShare(tbl, ship, st);
    const here = ship.landed && ship.planet != null;
    const keep = Ship.genKeep(ship);
    $('sh-acts').innerHTML =
      '<button data-act="planet">← В меню планеты</button>' +
      '<button data-act="takeoff" class="primary" ' + (here ? '' : 'disabled') + '>Взлёт</button>' +
      '<button data-act="routes">Авторейс и задания</button>' +
      repairBtn() +
      '<button data-act="refuel" ' + ((tank && fuel < 1 - 1e-6 && (col || (ship.cargo || {})[tank.key] > 0)) ? '' : 'disabled') + '>' +
        'Заправить' + (tank ? ' · бак ' + Math.round(fuel * 100) + ' %' : '') + '</button>' +
      '<button data-act="recharge" ' + ((col && lifeF < 1) ? '' : 'disabled') + '>Пополнить ЖО</button>' +
      '<div class="keep"><label for="f-keep">Запас энергоносителей в трюме</label>' +
      `<input id="f-keep" type="range" min="0" max="${SHIP_GEN_KEEP}" step="5" value="${keep}">` +
      `<b id="f-keep-v">${keep}</b></div>`;
    const kr = $('f-keep');
    const fill = () => kr.style.setProperty('--f', (kr.value / SHIP_GEN_KEEP * 100) + '%');
    fill();
    kr.oninput = () => { $('f-keep-v').textContent = kr.value; fill(); };
    kr.onchange = () => { if (RO) return; Ship.setKeepFuel(ship, +kr.value); saveShip(); render(); };
  }

  // ---------- действия ----------
  ExchangeUI.bind(() => ({ tbl, ship }));
  document.addEventListener('click', e => {
    const b = e.target.closest('button[data-act],button[data-put],button[data-jet],button[data-take],button[data-tsell],button[data-tbuy],button[data-rtake],button[data-rput],button[data-job],button[data-task],button[data-ex]');
    if (!b || RO) return;   // чужой корабль (просмотр) — действий нет
    if (b.dataset.ex) { const m = ExchangeUI.click(b, tbl, ship); if (m) note(m); return save(); }
    if (b.dataset.task) { note(TasksUI.click(b, tbl, ship, surfOf())); return save(); }
    if (b.dataset.rtake || b.dataset.rput || b.dataset.job) {     // аренда склада и заказ производству у колонии NPC
      const nc = npcHere(); if (!nc) return;
      const st = Ship.stats(tbl, ship);
      let r;
      if (b.dataset.rtake) r = Colony.rentTake(nc, ship, b.dataset.rtake, amount('rent', b.dataset.rtake, Infinity), Colony.me(), Ship.cargoFree(tbl, ship, st));
      else if (b.dataset.rput) r = Colony.rentPut(nc, ship, $('rent-key').value, Math.floor(+$('rent-n').value || 0), Colony.me());
      else { const [m, t] = $('job-key').value.split(':'); r = Colony.jobPlace(nc, surfOf(), ship, m, +t, Math.floor(+$('job-n').value || 0), Colony.me()); }
      note(r.err ? 'Не вышло: ' + r.err : b.dataset.job ? 'Заказано ' + n0(r.qty) + ' шт., за работу ' + n0(Math.round(r.fee)) + ' крипты'
        : b.dataset.rput ? 'Сдано на склад ' + n0(r.qty) : 'Забрано ' + n0(r.qty) + (r.paid ? ', за хранение ' + n0(Math.round(r.paid)) : ''));
      return save();
    }
    const act = b.dataset.act;
    if (b.dataset.tsell || b.dataset.tbuy) {          // сделка с колонией NPC (Colony.trade)
      const nc = npcHere(); if (!nc) return;
      const key = b.dataset.tsell || b.dataset.tbuy, side = b.dataset.tsell ? 'sell' : 'buy';
      const was = { goods: key === 'pax' ? ship.pax || 0 : (ship.cargo || {})[key] || 0, cash: World.crypto || 0 };   // для всплывающих цифр
      if (key === 'pax') {   // поле — своей строки: строка колонистов стоит и на бирже, и в трюме
        const el = b.closest('.tr').querySelector('input'), v = el ? Math.floor(+el.value || 0) : 0;
        const r = side === 'buy' ? Colony.sellPax(nc, surfOf(), ship, v) : Colony.buyPax(nc, surfOf(), ship, v);
        note(r.err ? 'Сделка не прошла: ' + r.err : (side === 'buy' ? 'Взято колонистов ' : 'Продано колонистов ') + n0(r.qty) + ' · ' + n0(Math.round(r.sum)) + ' крипты');
        GainPop.trade(r, side, 'Колонисты', was);
        return save();
      }
      const q = amount('trade', key, Infinity), st = Ship.stats(tbl, ship);
      const r = Colony.trade(nc, surfOf(), ship, key, q, side, Ship.cargoFree(tbl, ship, st));
      note(r.err ? 'Сделка не прошла: ' + r.err : (side === 'sell' ? 'Продано ' : 'Куплено ') + n0(r.qty) + ' · ' + n0(Math.round(r.sum)) + ' крипты');
      GainPop.trade(r, side, resName(key), was);
      return save();
    }
    if (b.dataset.jet) { const key = b.dataset.jet, n = Ship.jettison(ship, key, amount('hold', key, (ship.cargo || {})[key] || 0)); note(n ? 'За борт: ' + resName(key) + ' ' + n + ' — контейнер рядом с кораблём' : 'Нечего выбросить'); return save(); }
    if (b.dataset.put) {
      const key = b.dataset.put, q = amount('hold', key, (ship.cargo || {})[key] || 0);
      if (q > 0 && col) { const r = Ship.unloadOne(ship, col, key, q); if (r.left > 0) note('Склад принял не всё: ' + n0(r.left) + ' осталось в трюме.'); }
      else if (q > 0) {                          // колония NPC — на её склад внаём (Colony.rentPut)
        const nc = npcHere(); if (!nc) return;
        const r = Colony.rentPut(nc, ship, key, Math.floor(q), Colony.me());
        note(r.err ? 'Не вышло: ' + r.err : 'На склад колонии: ' + n0(r.qty) + ' · хранение ' + Math.round(Colony.RENT.DAY * 100) + ' % ценности в сутки');
      }
      return save();
    }
    if (b.dataset.take) {
      const key = b.dataset.take;
      const have = (col.stock[key] != null ? col.stock[key] : key === 'food' ? col.food : (col.comp || {})[key] || 0);
      const q = amount('store', key, have);
      if (q > 0) { const got = Ship.load(tbl, ship, col, key, q); if (got < q) note('В трюм вошло ' + n0(got) + ' из ' + n0(q) + '.'); }
      return save();
    }
    if (act === 'planet') { go(World.planetUrl(ship.star, ship.planet)); return; }
    if (act === 'takeoff') { go(World.systemUrl(ship.star) + '&takeoff=1'); return; }
    if (act === 'routes') { go(World.planetUrl(ship.star, ship.planet) + '&sect=route'); return; }
    if (act === 'unloadall') { Ship.unload(ship, col); return save(); }
    if (act === 'refitcancel') { Ship.setDraft(ship, null); note('Черновик перестройки отменён.'); saveShip(); return render(); }
    if (act === 'refit') {                       // перестройка по смете (Colony.refitStart); деньги — общий кошелёк игрока
      const C = refitCol(), st = Ship.stats(tbl, ship), W = World.purse();
      const r = Colony.refitStart(ship, C, ship.refitDraft, Ship.cargoFree(tbl, ship, st), W, Date.now());
      if (!r.ok) { note('Перестройка не начата: ' + r.err); return render(); }
      Ship.setDraft(ship, null);
      note('Перестройка начата' + (r.price ? ' · заплачено ' + n0(r.price) + ' крипты' : '') + (r.ticks ? ' · готово через ' + fmtT(r.ticks * COL.TICK_MS / 1000) : ''));
      saveShip(); return render();
    }
    if (act === 'restart') {                     // живых кораблей нет — старт с нуля у случайной колонии NPC (World.restart)
      if (World.fleet().some(s => !s.dead)) return;
      World.askStart(); go('start.html'); return;   // сперва выбор знака и корабля (start.html → World.restart)
    }
    if (act === 'takeship') {                    // с погибшего — на другой корабль флота
      const s = World.fleet().find(x => String(x.id) === b.dataset.id); if (!s) return;
      World.setActive(s.id); World.save(); go(Notify.shipUrl(s)); return;
    }
    if (act === 'repairdeck') {
      const W = World.purse(), r = Colony.repairDo(ship, refitCol(), W, b.dataset.deck); repairPop(r, W);
      note(r.ok ? 'Палуба отремонтирована' + (r.price ? ' · заплачено ' + n0(r.price) + ' крипты' : '') + ' · ушло: ' + compList(r.cost) : 'Ремонт не вышел: ' + r.err);
      saveShip(); return render();
    }
    if (act === 'repairorder') {
      const r = Colony.repairOrder(ship, refitCol(), World.purse(), surfOf(), b.dataset.deck || undefined);
      if (typeof GainPop !== 'undefined') GainPop.show(r.ok ? 'Заказ к ремонту: ' + r.placed.map(x => Colony.compName(x.key.slice(0, -1), +x.key.slice(-1)) + ' ' + x.qty).join(', ') + (r.err ? ' · не всё: ' + r.err : '') : 'Заказ не вышел: ' + r.err, [], !r.ok);
      render(); return;
    }
    if (act === 'repair') {
      const W = World.purse(), r = Colony.repairDo(ship, refitCol(), W); repairPop(r, W);
      note(r.ok ? 'Корабль отремонтирован' + (r.price ? ' · заплачено ' + n0(r.price) + ' крипты' : '') + ' · ушло: ' + compList(r.cost) : 'Ремонт не вышел: ' + r.err);
      saveShip(); return render();
    }
    if (act === 'refuel') { Ship.refuel(ship, col); return save(); }
    if (act === 'recharge') { Ship.recharge(tbl, ship, col); return save(); }
    if (act === 'paxdown') { const r = Colony.landPax(col, ship); if (r.err) note(r.err); return save(); }
    if (act === 'botdown') { const n = Ship.landBots(ship, col); note(n ? 'Высажено роботов: ' + n : 'Высаживать некого'); return save(); }
    if (act === 'botup') { const n = Ship.boardBots(ship, col, Infinity); note(n ? 'На борт взято роботов: ' + n : 'Брать некого или нет места'); return save(); }
    if (act === 'paxup') {
      // ОБРАТНАЯ ПОСАДКА (План §0д, пункт 7). Берём только свободных жителей: занятые на стройке
      // остаются — иначе площадка встанет. Расселение плотное, раскладку не храним (ТЗ §5.6),
      // поэтому убыль населения — просто col.pop.
      const freePop = Colony.freePop ? Colony.freePop(col, surfOf()) : col.pop;
      const room = paxCap(shipDesign(ship)) - (ship.pax || 0);
      const n = Math.max(0, Math.min(freePop, room, col.pop));
      if (n <= 0) { note('Брать некого: все жители заняты или на борту нет места.'); return; }
      Ship.boardPax(ship, col, n);
      return save();
    }
  });
  $('f-name').addEventListener('change', () => {
    if (RO) return;
    const v = $('f-name').value.trim();
    Ship.setName(ship, v);
    saveShip(); render();
  });
  $('f-fleet').addEventListener('change', () => {
    if (RO) return;
    const v = $('f-fleet').value;
    Ship.setFleet(ship, v);
    saveShip(); render();
  });
  // Новый флот — ПОЛЕ НА СТРАНИЦЕ, а не окно браузера: модальный prompt тормозит экран и на
  // телефоне выглядит чужим.
  $('b-fleet-new').addEventListener('click', () => {
    const el = $('f-fleet-name');
    el.hidden = false; el.value = ''; el.focus();
  });
  $('f-fleet-name').addEventListener('change', () => {
    const el = $('f-fleet-name'), name = el.value.trim();
    if (name && !RO) Ship.setFleet(ship, name);
    el.hidden = true; el.value = '';
    saveShip(); render();
  });

  // ---------- ТОЧКИ ЛИСТАНИЯ (телефон) ----------
  // На телефоне колонки становятся четырьмя экранами, листаемыми вбок. Жест — не единственный способ
  // (docs/Интерфейс.md §6): по точке можно перейти щелчком, и по ним же видно, где ты и сколько
  // экранов всего. На ПК и планшете точки скрыты стилями, а эти обработчики просто ни на что не
  // влияют — колонки стоят рядом, и прокручивать нечего.
  const COLS = ['col-who', 'col-ship', 'col-hold', 'col-store'];
  function buildDots() {
    const el = $('sh-dots');
    el.innerHTML = COLS.map((c, i) =>
      `<button data-col="${i}" aria-label="Экран ${i + 1} из ${COLS.length}"></button>`).join('');
    el.querySelectorAll('button').forEach(b => b.onclick = () => {
      const p = document.querySelector('.' + COLS[+b.dataset.col]);
      if (p) $('wrap').scrollTo({ left: p.offsetLeft - $('wrap').offsetLeft, behavior: 'smooth' });
    });
    markDot();
  }
  // Активная точка — по тому, какая колонка ближе к середине видимой области.
  function markDot() {
    const w = $('wrap'), dots = $('sh-dots').children;
    if (!dots.length) return;
    const mid = w.scrollLeft + w.clientWidth / 2;
    let best = 0, bd = Infinity;
    COLS.forEach((c, i) => {
      const p = document.querySelector('.' + c); if (!p) return;
      const d = Math.abs(p.offsetLeft - w.offsetLeft + p.offsetWidth / 2 - mid);
      if (d < bd) { bd = d; best = i; }
    });
    for (let i = 0; i < dots.length; i++) dots[i].classList.toggle('on', i === best);
  }

  // Ответ на действие держим на экране: иначе «ничего не произошло» и непонятно почему.
  let noteT = 0;
  function note(msg) {
    const el = $('sh-note'); if (!el) return;
    el.textContent = msg;
    clearTimeout(noteT); noteT = setTimeout(() => { el.textContent = ''; }, 6000);
  }
  function save() { World.save(); render(); }

  // ---------- сборка экрана ----------
  function render() {
    col = RO ? null : colonyHere();
    if (!RO && Colony.wreckCheck(ship)) {          // прежнее сохранение: цитадель разрушена, а корабль числился живым
      if (typeof Notify !== 'undefined') Notify.shipAlert(ship, 'wreck', 'Корабль ' + shipName(ship) + ' погиб: ' + ship.deadWhy, 'bad');
      World.save();
    }
    if (!RO) fixCitadel(shipDesign(ship));
    // Палуба по умолчанию — ЦЕНТРАЛЬНАЯ (решение пользователя 2026-12-09): открыл меню и сразу
    // видишь цитадель, а не пустое место под схемой.
    if (!selDeck) {
      const cit = shipDesign(ship).decks.find(dk => deckSector(dk[0], dk[1]) === CITADEL_SECTOR)
        || shipDesign(ship).decks[0];
      if (cit) selDeck = cit[0] + ':' + cit[1];
    }
    renderIdent(); renderStats(); renderGrid(); renderDeck();
    if (RO) {                                     // чужой: трюма, склада и действий нет
      for (const c of ['col-hold', 'col-store']) { const p = document.querySelector('.' + c); if (p) p.hidden = true; }
      $('sh-acts').innerHTML = '<div class="note">Чужой корабль — ' + esc(RO.owner) + '. Можно смотреть сборку и характеристики; трюм скрыт.</div>';
    } else { renderHold(); renderStore(); renderActs(); }
    // назад: сел — на поверхность, на орбите или в открытом космосе — в систему (туда, откуда «Внутрь (Tab)»); чужой — к планете, где смотрели
    if (EMBED) { $('b-back').textContent = '← Назад (' + (typeof Keys !== 'undefined' ? Keys.of('inside') : 'Tab') + ')'; $('b-back').onclick = e => { e.preventDefault(); close(); }; }
    $('b-back').href = ship.planet != null && (ship.landed || RO) ? World.planetUrl(ship.star, ship.planet) + (RO ? '&view=1' : '') : World.systemUrl(ship.star);
  }

  (async () => {
    ship = pickShip();
    if (!ship) { location.href = 'menu.html'; return; }
    if (!RO) World.setActive(ship.id);             // открытое меню корабля делает его активным (чужой — нет)
    const got = await Store.load('parts');
    tbl = loadParts(got.data);
    Colony.setHoldUnit(partParam(tbl, 'cargo', 'capSolid', 1) + partParam(tbl, 'cargo', 'capGas', 1));
    Colony.setMasses(tbl);
    Store.load('prices').then(r => { Colony.setPrices(r.data); render(); });
    if (!RO) Ship.ensureStart(ship);
    render();
    // Точки строим ПОСЛЕ первой отрисовки: до неё колонок на месте ещё нет и мерить нечего
    // (docs/Уроки.md §8.24 — вызов вёрстки раньше объявлений рушит весь скрипт).
    buildDots();
    $('wrap').addEventListener('scroll', markDot, { passive: true });
    addEventListener('resize', markDot);
    if (RO) return;
    // ОТСЧЁТ ЗАКАЗОВ — раз в секунду только текст (поля ввода колонки не сбиваются)
    setInterval(() => { for (const el of document.querySelectorAll('#sh-store [data-eta]')) el.textContent = etaText(el.dataset.eta === '' ? Infinity : +el.dataset.eta); }, 1000);
    // ПУЛЬС МИРА NPC И НА ЭКРАНЕ КОРАБЛЯ (2026-12-30): прежде колонии NPC крутились только на картах системы и галактики (heartbeat.js), и заказ у колонии
    // стоял, пока игрок в меню корабля. Сетевая игра — мир считает сервер. Колонка склада перерисовывается, только когда сменились заказы или ваш склад у колонии.
    const NET = typeof OURO_NET !== 'undefined' && !!OURO_NET, surfs = {};
    const surfaceOf = (star, planet) => { const k = star + ':' + planet; if (surfs[k] !== undefined) return surfs[k];
      const g = World.galaxy().stars[star], p = g && sysBody(generateSystem(g), planet); return (surfs[k] = p ? generateSurface(p, g) : null); };
    const sig = () => { const nc = !col && npcHere(); return nc ? JSON.stringify([(nc.jobs || []).map(j => [j.owner, j.done, j.n]), ((nc.held || {})[Colony.me()] || {}).goods]) : ''; };
    let was = sig();
    setInterval(() => {
      // попап — мир крутит хозяин (system.html)
      if (!NET && !EMBED && typeof Npc !== 'undefined' && !(World.warm && World.warm())) { Core.tick(Date.now(), { tbl, surfaceOf, budget: 60, only: ['npc'] }); World.save(); }
      const s = sig(); if (s !== was) { was = s; renderStore(); }
    }, 5000);
  })();
})();
