// ПОСМОТРЕТЬ КОРАБЛЬ ДО ПОКУПКИ (слово пользователя 2026-12-30: «нужна кнопочка посмотреть корабль, чтоб посмотреть его схему модулей и палуб, а так же
// характеристики»; «попапом»): схема палуб носом вверх (та же сетка, что в конструкторе и на экране корабля), модули выбранной палубы и итог сборки.
// Своих расчётов нет: shipStats / cargoCapacity / paxCap / designPlaced / partDurability — те же функции, что у конструктора и экрана корабля.
//   DesignView.show(design, title) — дизайн { name, decks } (findDesign или shipDesign(ship)); закрывается ✕, Esc и щелчком мимо окна.
const DesignView = (() => {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const n0 = v => Math.round(v || 0).toLocaleString('ru');
  const n2 = v => (+v || 0).toLocaleString('ru', { maximumFractionDigits: 2 });
  const fmtT = t => !isFinite(t) ? '—' : t < 120 ? Math.round(t) + ' с' : t < 7200 ? (t / 60).toFixed(1).replace('.', ',') + ' мин' : (t / 3600).toFixed(1).replace('.', ',') + ' ч';
  let box = null, cur = null, sel = null;
  function close() { if (box) box.remove(); box = null; cur = null; sel = null; removeEventListener('keydown', onKey, true); }
  function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } }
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
      ['Жизнеобеспечение', life ? life + ' сут на человека' : 'нет'],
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
    if (sel) { const [r, c] = sel.split(':').map(Number), M = on(r, c);
      h += '<div class="ph">Палуба ' + (r + 1) + '·' + (c + 1) + ' — ' + esc(SECTOR_NAMES[deckSector(r, c)]) + '</div>' +
        (M.length ? M.map((m, i) => '<div class="dv-mod"><span>' + (i + 1) + '</span>' + esc((SHIP_PART[m.key] || {}).name || m.key) + ' · ' + m.tier + ' ур. · ' +
          m.size + ' слот' + (m.size > 1 ? 'а' : '') + ' · ' + n0(partMass(m.key, m.tier)) + ' т · прочность ' + n0(partDurability(m.key, m.tier)) + '</div>').join('')
          : '<div class="note">Палуба пуста.</div>'); }
    else h += '<div class="note">Нажмите палубу — увидите её модули.</div>';
    return h;
  }
  function draw() {
    if (!box || !cur) return;
    box.querySelector('.dv-body').innerHTML = '<div class="dv-grid">' + grid(cur.d) + '</div><div class="dv-stats">' + stats(cur.d) + '</div>';
  }
  function show(d, title) {
    if (!d || !d.decks) return;
    close(); cur = { d }; sel = null;
    box = document.createElement('div'); box.id = 'dview';
    box.innerHTML = '<div class="dv-win"><button class="dv-x" title="Закрыть (Esc)">✕</button><h4>' + esc(title || d.name) + '</h4><div class="dv-body"></div></div>';
    document.body.appendChild(box);
    box.addEventListener('click', e => {
      if (e.target === box || e.target.closest('.dv-x')) { close(); return; }
      const b = e.target.closest('[data-dv]'); if (b) { sel = sel === b.dataset.dv ? null : b.dataset.dv; draw(); }
    });
    addEventListener('keydown', onKey, true);
    draw();
  }
  return { show, close };
})();
