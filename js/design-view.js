// ПОСМОТРЕТЬ КОРАБЛЬ ДО ПОКУПКИ (слово пользователя 2026-12-30: «нужна кнопочка посмотреть корабль, чтоб посмотреть его схему модулей и палуб, а так же
// характеристики»; «попапом»): схема палуб носом вверх (та же сетка, что в конструкторе и на экране корабля), модули выбранной палубы и итог сборки.
// Своих расчётов нет: shipStats / cargoCapacity / paxCap / designPlaced / partDurability — те же функции, что у конструктора и экрана корабля.
//   DesignView.show(design, title) — дизайн { name, decks } (findDesign или shipDesign(ship)); закрывается ✕, Esc и щелчком мимо окна.
//   DesignView.show(design, title, { edit: { check(d) → html, onSave(d) } }) — ПЕРЕСБОРКА (слово пользователя 2026-12-31: «не вижу тут функционала пересобрать
//   корабль»): на копии сборки модули палуб меняются по правилам конструктора — форма закреплена, слоты палубы, размер модуля по уровню (partSlotSize),
//   в цитадели жизнеобеспечение и радар обязательны, двигатель — только если кормовее в том же ряду палубы целиком из двигателей; итог пересчитывается сразу,
//   ok(d) → bool — без него сохранить можно любую; false — кнопка «Сохранить и выбрать» закрыта.
//   check — проверка вызывающего (старт: Ship.startCheck), onSave — сохранить копию под своим именем.
const DesignView = (() => {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const n0 = v => Math.round(v || 0).toLocaleString('ru');
  const n2 = v => (+v || 0).toLocaleString('ru', { maximumFractionDigits: 2 });
  const fmtT = t => !isFinite(t) ? '—' : t < 120 ? Math.round(t) + ' с' : t < 7200 ? (t / 60).toFixed(1).replace('.', ',') + ' мин' : (t / 3600).toFixed(1).replace('.', ',') + ' ч';
  let box = null, cur = null, sel = null, edit = null;
  function close() { if (box) box.remove(); box = null; cur = null; sel = null; edit = null; removeEventListener('keydown', onKey, true); }
  // ---------- правила палубы (те же, что в конструкторе и на экране корабля) ----------
  const deckOf = (d, r, c) => d.decks.find(x => x[0] === r && x[1] === c);
  const used = mods => mods.reduce((a, x) => a + (SHIP_PART[modKey(x)] ? partSlotSize(modTier(x), modKey(x)) : 0), 0);
  function engineOk(d, r, c) {
    for (const dk of d.decks) { if (dk[0] !== r || dk[1] >= c) continue;
      const M = dk[2] || []; if (!(used(M) >= deckSlots(dk[0], dk[1]) && M.every(x => !SHIP_PART[modKey(x)] || isEngine(x)))) return false; }
    return true;
  }
  const locked = (r, c, i) => deckSector(r, c) === CITADEL_SECTOR && i < CITADEL_MANDATORY.length;
  function editDeck(d, r, c) {
    const dk = deckOf(d, r, c), M = dk[2] = dk[2] || [], cap = deckSlots(r, c), free = cap - used(M), engOk = engineOk(d, r, c);
    const keyOpts = k0 => SHIP_MODULES.map(m => { const no = isEngine(m.key) && !engOk && m.key !== k0; return '<option value="' + m.key + '"' + (m.key === k0 ? ' selected' : '') + (no ? ' disabled' : '') + '>' + esc(m.name) + (no ? ' (кормовее не двигатели)' : '') + '</option>'; }).join('');
    const tierOpts = (k, t) => [1, 2, 3].map(x => { const fits = partSlotSize(x, k) <= free + partSlotSize(t, k); return '<option value="' + x + '"' + (x === t ? ' selected' : '') + (fits ? '' : ' disabled') + '>' + x + ' ур. · ' + partSlotSize(x, k) + ' сл.</option>'; }).join('');
    let h = '<div class="ph">Палуба ' + (r + 1) + '·' + (c + 1) + ' — ' + esc(SECTOR_NAMES[deckSector(r, c)]) + ' · слотов ' + used(M) + ' из ' + cap + '</div>';
    M.forEach((x, i) => { const k = modKey(x), t = modTier(x);
      h += '<div class="dv-ed">' + (locked(r, c, i) ? '<span class="dv-lock">🔒 ' + esc((SHIP_PART[k] || {}).name || k) + '</span>' : '<select data-ek="' + i + '">' + keyOpts(k) + '</select>') +
        '<select data-et="' + i + '">' + tierOpts(k, t) + '</select>' + (locked(r, c, i) ? '<span></span>' : '<button data-erm="' + i + '" title="снять">✕</button>') + '</div>'; });
    if (free > 0) h += '<div class="dv-ed"><select data-ea="1"><option value="">— поставить модуль —</option>' + SHIP_MODULES.map(m => { const no = isEngine(m.key) && !engOk;
      return '<option value="' + m.key + '"' + (no ? ' disabled' : '') + '>' + esc(m.name) + (no ? ' (кормовее не двигатели)' : '') + '</option>'; }).join('') + '</select></div>';
    return h;
  }
  function editAct(el) {
    const [r, c] = sel.split(':').map(Number), dk = deckOf(cur.d, r, c), M = dk[2] = dk[2] || [];
    if (el.dataset.ek != null) { const i = +el.dataset.ek; M[i] = modId(el.value, 1); }
    else if (el.dataset.et != null) { const i = +el.dataset.et; M[i] = modId(modKey(M[i]), +el.value); }
    else if (el.dataset.ea != null) { if (!el.value) return; M.push(modId(el.value, 1)); }
    else if (el.dataset.erm != null) { const i = +el.dataset.erm; if (!locked(r, c, i)) M.splice(i, 1); }
    // что больше не влезло после смены уровня (размер растёт с уровнем) — снимаем с конца, не трогая обязательные
    while (used(M) > deckSlots(r, c) && M.length > (deckSector(r, c) === CITADEL_SECTOR ? CITADEL_MANDATORY.length : 0)) M.pop();
    draw();
  }
  function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } }
  // ДАЛЬНОСТЬ ЖИЗНЕОБЕСПЕЧЕНИЯ (слово пользователя 2026-12-31: «жизнеобеспечение лучше считать в световых годах на корабль без пассажиров и сколько в среднем звёзд
  // досягаемо со старта при пище 1 уровня»): один скачок на полном ЖО — штуки ЖО (Ship.lifeUnits) ÷ пищи на 1 кпк одному экипажу (Ship.jumpTicks × паёк), пища
  // 1 ур.; звёзд в досягаемости — среднее по звёздам колоний NPC (места старта), без самой стартовой. Своих правил нет — те же функции, что у скачка.
  const LY = 3261.56, reachMemo = new Map();
  function lifeRange(d) {
    const tbl = typeof partsTable === 'function' ? partsTable() : null; if (!tbl || typeof Ship === 'undefined' || !Ship.lifeUnits) return [];
    const st = shipTotals(tbl, d, 1, null, 1, 1), per = COL.FOOD_PER_POP * Ship.jumpTicks(1), kpc = per > 0 ? Ship.lifeUnits(tbl, st) / per : 0;
    const rows = [['Скачок на ЖО', kpc > 0 ? n0(kpc * LY) + ' св. лет (' + n2(kpc) + ' кпк) · экипаж без пассажиров, пища 1 ур.' : 'нет']];
    if (kpc > 0 && typeof World !== 'undefined' && World.npcList && World.galaxy) {
      const key = kpc.toFixed(3); let avg = reachMemo.get(key);
      if (avg == null) { const S = World.galaxy().stars, starts = World.npcList().map(e => S[e.star]).filter(Boolean); let sum = 0;
        for (const a of starts) { let n = 0; for (const b of S) if (b !== a && Math.hypot(b.x - a.x, b.y - a.y) <= kpc) n++; sum += n; }
        avg = starts.length ? sum / starts.length : null; reachMemo.set(key, avg); }
      if (avg != null) rows.push(['Звёзд в одном скачке', '≈ ' + n0(avg) + ' — в среднем со стартовых колоний']);
    }
    return rows;
  }
  function stats(d) {
    const st = shipStats(d), P = designPlaced(d), cnt = {}, tiers = {};
    for (const m of P) { cnt[m.key] = (cnt[m.key] || 0) + 1; (tiers[m.key] = tiers[m.key] || []).push(m.tier); }
    const life = (tiers.life_support || []).reduce((a, t) => a + (PART_LIFE_DAYS.life_support[t - 1] || 0), 0);
    const radar = Math.max(0, ...(tiers.radar || []).map(t => RADAR_RANGE[t - 1] || 0));
    const mods = Object.keys(cnt).map(k => esc((SHIP_PART[k] || {}).name || k) + ' ' + cnt[k] +
      (new Set(tiers[k]).size === 1 ? ' · ' + tiers[k][0] + ' ур.' : ' · ур. ' + tiers[k].join('/'))).join('<br>');
    const rows = [
      ['grp', 'Корпус'], ['Класс', esc(st.clsName || '')], ['Палуб', d.decks.length], ['Слотов', n0(st.used) + ' из ' + n0(st.slots)],
      ['Масса', n0(st.mass) + ' т'], ['Прочность модулей', n0(st.durability)],
      ['grp', 'Полёт'], ['Ускорение', n2(st.accel) + ' ед./с²'],
      ['Систему насквозь', fmtT(st.accel > 0 ? travelTime(st.accel, 2 * SYSTEM_RADIUS * AU) : Infinity)],
      ['Запас Δv', isFinite(st.dv) ? n0(st.dv) : 'от реактора'], ['Топливо', st.fuelUnits ? esc(st.fuelName) + ' · бак ' + n0(st.fuelUnits) : 'бака нет'],
      ['Энергия', n0(st.energyGen) + ' / с от реактора · запас ' + n0(st.store || st.battery)],
      ['grp', 'Груз и люди'], ['Трюм', n0(cargoCapacity(d))], ['Пассажиров', n0(paxCap(d))],
      ['Жизнеобеспечение', life ? (life < 2 ? Math.round(life * 24) + ' ч' : +life.toFixed(2) + ' сут') + ' на человека' : 'нет'],
      ...lifeRange(d),
      ['grp', 'Бой и обзор'], ['Орудий', n0(st.weapons)], ['Радар', radar ? radar + ' а. е.' : 'нет'],
      ['grp', 'Модули'], ['list', mods || '—'],
    ];
    return '<div class="kv">' + rows.map(([k, v]) => k === 'grp' ? '<div class="grp">' + v + '</div>' : k === 'list' ? '<div class="dv-list">' + v + '</div>' : '<div><span>' + k + '</span><b>' + v + '</b></div>').join('') + '</div>';
  }
  function grid(d) {
    const P = designPlaced(d), on = (r, c) => P.filter(m => m.deck[0] === r && m.deck[1] === c);
    const rs = d.decks.map(x => x[0]), cs = d.decks.map(x => x[1]);
    const r0 = Math.min(...rs), r1 = Math.max(...rs), c0 = Math.min(...cs), c1 = Math.max(...cs);
    let h = '<div class="nose">▲ нос</div><div class="dv-cells" style="grid-template-columns:repeat(' + (r1 - r0 + 1) + ',1fr);max-width:' + Math.min(300, (r1 - r0 + 1) * 60) + 'px">';
    for (let c = c1; c >= c0; c--) for (let r = r0; r <= r1; r++) {
      const dk = d.decks.find(x => x[0] === r && x[1] === c);
      if (!dk) { h += '<span class="cell void"></span>'; continue; }
      const sec = deckSector(r, c), M = on(r, c), used = M.reduce((a, m) => a + m.size, 0), key = r + ':' + c;
      const tip = SECTOR_NAMES[sec] + ': ' + (M.map(m => (SHIP_PART[m.key] || {}).name + ' ' + m.tier + ' ур.').join(', ') || 'пусто');
      h += '<button class="cell built' + (sec === CITADEL_SECTOR ? ' citadel' : '') + (key === sel ? ' sel' : '') + '" data-dv="' + key + '" title="' + esc(tip) + '">' +
        (sec === CITADEL_SECTOR ? 'Ц' : sec) + '<i>' + used + '/' + deckSlots(r, c) + '</i></button>';
    }
    h += '</div>';
    if (sel && edit) { const [r, c] = sel.split(':').map(Number); h += editDeck(d, r, c); }
    else if (sel) { const [r, c] = sel.split(':').map(Number), M = on(r, c);
      h += '<div class="ph">Палуба ' + (r + 1) + '·' + (c + 1) + ' — ' + esc(SECTOR_NAMES[deckSector(r, c)]) + '</div>' +
        (M.length ? M.map((m, i) => '<div class="dv-mod"><span>' + (i + 1) + '</span>' + esc((SHIP_PART[m.key] || {}).name || m.key) + ' · ' + m.tier + ' ур. · ' +
          m.size + ' слот' + (m.size > 1 ? 'а' : '') + ' · ' + n0(partMass(m.key, m.tier)) + ' т · прочность ' + n0(partDurability(m.key, m.tier)) + '</div>').join('')
          : '<div class="note">Палуба пуста.</div>'); }
    else h += '<div class="note">Нажмите палубу — ' + (edit ? 'сможете поменять её модули.' : 'увидите её модули.') + '</div>';
    return h;
  }
  function draw() {
    if (!box || !cur) return;
    box.querySelector('.dv-body').innerHTML = '<div class="dv-grid">' + grid(cur.d) + '</div><div class="dv-stats">' + stats(cur.d) + '</div>';
    const F = box.querySelector('.dv-foot'); if (F) F.innerHTML = edit ? '<div class="dv-check">' + (edit.check ? edit.check(cur.d) : '') + '</div>' +
      '<div class="dv-save"><input type="text" value="' + esc(cur.d.name) + '" data-en="1" aria-label="Имя сборки"><button class="primary" data-es="1"' + (edit.ok && !edit.ok(cur.d) ? ' disabled title="Сборка не подходит — причина строкой выше"' : '') + '>Сохранить и выбрать</button></div>' : '';
  }
  function show(d, title, opts) {
    if (!d || !d.decks) return;
    close(); edit = opts && opts.edit || null; sel = null;
    cur = { d: edit ? JSON.parse(JSON.stringify(Object.assign({}, d, { name: d.name.startsWith('Моя ') ? d.name : 'Моя ' + d.name }))) : d };
    if (edit) for (const dk of cur.d.decks) { dk[2] = dk[2] || []; delete cur.d.preset; delete cur.d.kind; }
    box = document.createElement('div'); box.id = 'dview';
    box.innerHTML = '<div class="dv-win"><button class="dv-x" title="Закрыть (Esc)">✕</button><h4>' + esc(edit ? 'Пересборка · ' + d.name : title || d.name) + '</h4><div class="dv-body"></div><div class="dv-foot"></div></div>';
    document.body.appendChild(box);
    box.addEventListener('click', e => {
      if (e.target === box || e.target.closest('.dv-x')) { close(); return; }
      const x = e.target.closest('[data-erm]'); if (x && edit) { editAct(x); return; }
      const sv = e.target.closest('[data-es]'); if (sv && edit && !sv.disabled) { const nm = (box.querySelector('[data-en]').value || '').trim() || cur.d.name; const D = Object.assign({}, cur.d, { name: nm }); const f = edit.onSave; close(); if (f) f(D); return; }
      const b = e.target.closest('[data-dv]'); if (b) { sel = sel === b.dataset.dv ? null : b.dataset.dv; draw(); }
    });
    box.addEventListener('change', e => { const el = e.target; if (edit && el.matches('select[data-ek],select[data-et],select[data-ea]')) editAct(el); });
    addEventListener('keydown', onKey, true);
    draw();
  }
  return { show, close, engineOk };
})();
