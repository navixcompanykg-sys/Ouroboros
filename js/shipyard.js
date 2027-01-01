// Экран «Конструктор кораблей» (перенос v2 client/ship-deck-sectors.html без цен).
// Библиотека дизайнов — ships.js (loadDesigns/saveDesigns, своя копия в браузере);
// «Сделать моим кораблём» — World.setDesign: этот корабль летает в системах.
(() => {
  const $ = id => document.getElementById(id);
  // ПОПАПОМ ПОВЕРХ ЭКРАНА (?embed=1 — то же окно #inside, что у меню корабля на карте системы; слово пользователя 2027-01-02: «кнопку конструктора
  // прям отдельно выведи, использовать лучше уже используемое где-то окно, чтоб не множить сущности»): «← Назад» и Esc закрывают окно хозяина
  if (/[?&]embed=1/.test(location.search) && window.parent !== window) {
    const back = $('b-back'); back.textContent = '← Назад'; back.setAttribute('data-esc', ''); back.onclick = e => { e.preventDefault(); try { parent.OURO_INSIDE_CLOSE(); } catch (_) { /* хозяина нет */ } };
    for (const a of document.querySelectorAll('header [data-full]')) a.style.display = 'none';   // hidden перебивается display у .btn
  }
  let list = loadDesigns();
  let cur = Math.max(0, list.findIndex(d => d.name === (World.design() || START_DESIGN)));
  let selDeck = null; // "r:c" выбранной палубы

  const design = () => list[cur];
  const deckAt = (d, r, c) => d.decks.find(x => x[0] === r && x[1] === c);
  const save = () => saveDesigns(list);
  const fmtT = t => !isFinite(t) ? '—' : t < 120 ? `${Math.round(t)} с` : t < 7200 ? `${(t / 60).toFixed(1).replace('.', ',')} мин` : `${(t / 3600).toFixed(1).replace('.', ',')} ч`;
  const fmtN = (x, k = 0) => x.toFixed(k).replace('.', ',');
  const kms = v => isFinite(v) ? `${Math.round(v * KMS_PER_UNIT).toLocaleString('ru-RU')} км/с` : '∞';

  // Цитадель: первые места — обязательные модули (уровень, который игрок им задал, сохраняется).
  function fixCitadel(d) {
    for (const dk of d.decks) if (deckSector(dk[0], dk[1]) === CITADEL_SECTOR)
      CITADEL_MANDATORY.forEach((m, i) => {
        const t = dk[2][i] && modKey(dk[2][i]) === m ? modTier(dk[2][i]) : 1;
        dk[2][i] = modId(m, t);
      });
  }
  // Сколько слотов занято на палубе и сколько осталось (модуль 1/2/3 уровня — 1/2/4 слота).
  function deckUse(dk) {
    const cap = deckSlots(dk[0], dk[1]);
    let used = 0;
    for (const x of dk[2] || []) { const k = modKey(x); if (!SHIP_PART[k]) continue;
      const s = partSlotSize(modTier(x), modKey(x)); if (used + s > cap) continue; used += s; }
    return { cap, used, free: cap - used };
  }
  // Палуба целиком занята двигателями — условие установки двигателя кормовее (v2 canPlaceEngine).
  function deckAllEngines(dk) {
    const { cap, used } = deckUse(dk);
    return used >= cap && (dk[2] || []).every(x => !SHIP_PART[modKey(x)] || isEngine(x));
  }
  // Двигатель на палубе (r, c) — только если все построенные палубы левее в том же ряду (ближе к корме)
  // целиком заняты двигателями (v2 canPlaceEngine: «чтоб не устанавливался задним числом»).
  function canPlaceEngine(d, r, c) {
    for (const dk of d.decks) if (dk[0] === r && dk[1] < c && !deckAllEngines(dk)) return false;
    return true;
  }

  // ---------- Библиотека ----------
  // Библиотека по ТИПАМ (решение пользователя 2026-12-13): транспортные, добывающие, военные, колониальные — готовые
  // сборки с задачей; ниже — формы без оснастки и свои корабли игрока. Внутри группы — по числу палуб.
  function renderList() {
    const mine = World.design() || START_DESIGN;
    const item = (d, i) => {
      const st = shipStats(d);
      return `<button class="li${i === cur ? ' sel' : ''}" data-i="${i}"><b>${d.name === mine ? '★ ' : ''}${esc(d.name)}</b>` +
        (d.task ? `<i>${esc(d.task)}</i>` : '') +
        `<span>${st.clsName || st.cls.name} · ${st.decks} пал. · ${fmtN(st.mass)} т · система ${fmtT(travelTime(st.accel, 2 * SYSTEM_RADIUS))}</span></button>`;
    };
    const idx = list.map((d, i) => i);
    const byDecks = (a, b) => list[a].decks.length - list[b].decks.length;
    const groups = SHIP_KINDS.map(([k, name]) => [name, idx.filter(i => list[i].kind === k).sort(byDecks)]);
    groups.push(['Формы и свои корабли', idx.filter(i => !SHIP_KINDS.some(([k]) => k === list[i].kind))]);
    $('lib-list').innerHTML = groups.filter(g => g[1].length).map(([name, ix]) =>
      `<div class="lg">${name} · ${ix.length}</div>` + ix.map(i => item(list[i], i)).join('')).join('');
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  $('lib-list').onclick = e => {
    const b = e.target.closest('.li'); if (!b) return;
    cur = +b.dataset.i; selDeck = null; render();
  };
  const uniqueName = base => { let n = base, i = 2; while (list.some(d => d.name === n)) n = `${base} ${i++}`; return n; };
  // Форма корабля — СТАНДАРТ (решение пользователя): новый корабль берёт форму текущего,
  // оборудования на нём нет, кроме обязательной цитадели.
  $('b-new').onclick = () => {
    const form = design().decks.map(([r, c]) => [r, c, deckSector(r, c) === CITADEL_SECTOR ? [...CITADEL_MANDATORY] : []]);
    list.push({ name: uniqueName(design().name + ' (пустой)'), decks: form });
    cur = list.length - 1; selDeck = null; save(); render();
  };
  $('b-copy').onclick = () => {
    const c = JSON.parse(JSON.stringify(design())); c.name = uniqueName(c.name + ' (копия)');
    list.splice(cur + 1, 0, c); cur++; save(); render();
  };
  $('b-del').onclick = () => {
    if (list.length <= 1) return;
    if (!confirm(`Удалить «${design().name}»?`)) return;
    dropDesigns([design()]);   // корабли, построенные по ней, остаются как есть
    list.splice(cur, 1); cur = Math.min(cur, list.length - 1); selDeck = null; save(); render();
  };
  $('b-reset').onclick = () => {
    if (!confirm('Вернуть исходную библиотеку (26 кораблей v2)? Ваши правки и новые корабли пропадут.')) return;
    dropDesigns(list.filter(d => !SHIP_LIBRARY.some(x => x.name === d.name)));
    list = JSON.parse(JSON.stringify(SHIP_LIBRARY)); saveDesigns(list);
    cur = Math.max(0, list.findIndex(d => d.name === (World.design() || START_DESIGN))); selDeck = null; render();
  };
  $('d-name').oninput = e => {
    const old = design().name, name = e.target.value.trim();
    if (!name || list.some((d, i) => i !== cur && d.name === name)) return; // пустое или занятое — не сохраняем
    design().name = name;
    if (World.design() === old) World.setDesign(name);
    save(); renderList(); renderStats();
  };

  // ---------- Палубы ----------
  function renderGrid() {
    const d = design(), g = $('deck-grid');
    let html = '';
    for (let r = 0; r < DECK_ROWS; r++) for (let c = 0; c < DECK_COLS; c++) {
      const sec = deckSector(r, c), dk = deckAt(d, r, c), key = r + ':' + c;
      const u = dk ? deckUse(dk) : null;
      html += `<button class="deck${dk ? ' built' : ''}${sec === CITADEL_SECTOR ? ' citadel' : ''}${key === selDeck ? ' sel' : ''}"` +
        ` data-r="${r}" data-c="${c}" title="${SECTOR_NAMES[sec]}">${sec === CITADEL_SECTOR ? 'Ц' : sec}` +
        (u ? `<i>${u.used}/${u.cap}</i>` : '') + '</button>';
    }
    g.innerHTML = html;
  }
  // Палубы не строятся и не сносятся — форма закреплена. Клик только выбирает палубу.
  $('deck-grid').onclick = e => {
    const b = e.target.closest('.deck'); if (!b) return;
    const r = +b.dataset.r, c = +b.dataset.c;
    if (!deckAt(design(), r, c)) return;      // пустая клетка вне формы — не трогаем
    selDeck = r + ':' + c; render();
  };
  // «Снять оборудование» — только модули, цитадель остаётся: форма и обязательные модули стандартны.
  $('b-clear').onclick = () => {
    if (!confirm('Снять всё оборудование с корабля? Форма палуб и цитадель останутся.')) return;
    const d = design();
    for (const dk of d.decks) dk[2] = deckSector(dk[0], dk[1]) === CITADEL_SECTOR ? [...CITADEL_MANDATORY] : [];
    save(); render();
  };

  // Модули выбранной палубы.
  function renderDeckEdit() {
    const el = $('deck-edit'), d = design();
    if (!selDeck) { el.innerHTML = ''; return; }
    const [r, c] = selDeck.split(':').map(Number), dk = deckAt(d, r, c);
    if (!dk) { el.innerHTML = ''; return; }
    const sec = deckSector(r, c), cit = sec === CITADEL_SECTOR, u = deckUse(dk);
    const engOk = canPlaceEngine(d, r, c);
    // МЕСТО НА ПАЛУБЕ — В СЛОТАХ (ТЗ §7.0): модуль 1 уровня занимает 1 слот, 2 уровня — 2,
    // 3 уровня — 4, то есть обычную палубу целиком. Поэтому палуба — это СПИСОК модулей со
    // своими уровнями, а не набор пронумерованных ячеек: уровень меняет размер модуля.
    const mods = (dk[2] || []).filter(x => SHIP_PART[modKey(x)]);
    let html = `<h3>Палуба ${r + 1}·${c + 1} — ${SECTOR_NAMES[sec]} · слотов занято ${u.used} из ${u.cap}</h3>`;
    const tierOpts = (key, t) => [1, 2, 3].map(x => {
      const size = partSlotSize(x, key), fits = size <= u.free + partSlotSize(t, key);
      return `<option value="${x}"${x === t ? ' selected' : ''}${fits ? '' : ' disabled'}>${x} ур. · ${size} слот${size > 1 ? 'а' : ''} · ${partMass(key, x)} т</option>`;
    }).join('');
    mods.forEach((x, i) => {
      const key = modKey(x), t = modTier(x), lock = cit && i < CITADEL_MANDATORY.length;
      html += `<div class="slot"><span>${i + 1}</span>` +
        (lock ? `<div class="lock">🔒 ${SHIP_PART[key].name} — обязательно</div>`
              : `<select data-i="${i}" data-f="key">` + SHIP_MODULES.map(m => {
                  const no = isEngine(m.key) && !engOk;
                  return `<option value="${m.key}"${m.key === key ? ' selected' : ''}${no ? ' disabled' : ''}>${m.name}${no ? ' (левее не двигатели)' : ''}</option>`;
                }).join('') + '</select>') +
        `<select data-i="${i}" data-f="tier">${tierOpts(key, t)}</select>` +
        (lock ? '' : `<button class="x" data-i="${i}" title="снять">✕</button>`) + '</div>';
    });
    if (u.free > 0) html += '<div class="slot"><span>+</span><select data-f="add"><option value="">— добавить модуль —</option>' +
      SHIP_MODULES.map(m => {
        const no = isEngine(m.key) && !engOk;
        return `<option value="${m.key}"${no ? ' disabled' : ''}>${m.name} · ${m.mass} т${no ? ' (левее не двигатели)' : ''}</option>`;
      }).join('') + '</select></div>';
    const skipped = mods.length - designPlaced({ decks: [dk] }).length;
    if (skipped > 0) html += `<div class="warn">Не помещается ${skipped} модул. — слотов на палубе ${u.cap}.</div>`;
    html += '<div class="muted small-text">Форма корабля закреплена — палубы не добавляются и не снимаются. ' +
      'Уровень модуля = уровень его компонентов; улучшения нет, но модуль выше уровнем занимает больше слотов.</div>';
    el.innerHTML = html;
    const put = (i, key, t) => { dk[2][i] = modId(key, t); save(); render(); };
    el.querySelectorAll('select[data-f="key"]').forEach(sel => sel.onchange = () =>
      put(+sel.dataset.i, sel.value, modTier(mods[+sel.dataset.i])));
    el.querySelectorAll('select[data-f="tier"]').forEach(sel => sel.onchange = () =>
      put(+sel.dataset.i, modKey(mods[+sel.dataset.i]), +sel.value));
    el.querySelectorAll('button.x').forEach(b => b.onclick = () => {
      dk[2].splice(+b.dataset.i, 1); save(); render();
    });
    const add = el.querySelector('select[data-f="add"]');
    if (add) add.onchange = () => { if (add.value) { dk[2].push(modId(add.value, 1)); save(); render(); } };
  }

  // ---------- Характеристики ----------
  function renderStats() {
    if (typeof renderCmpStats === 'function' && parts) renderCmpStats();
    const d = design(), st = shipStats(d);
    // Ускорение в настоящих м/с²: 1 мировая ед./с² = 11,4 км/с за секунду игры (≈ 1,52 сут) ≈ 0,0865 м/с².
    const ms2 = st.accel * KMS_PER_UNIT * 1000 / (365.25 * 86400 / 240), g = ms2 / 9.81;
    const rows = [
      ['Класс', st.clsName || st.cls.name],
      ['Палуб / слотов / модулей', `${st.decks} / ${st.used} из ${st.slots} / ${st.modules}`],
      ['Масса', `${fmtN(st.mass)} т`],
      ['Корпус', `${st.decks} × ${fmtN(deckMass())} т = ${fmtN(st.decks * deckMass())} т · ${(st.decks * deckPrice()).toLocaleString('ru-RU')} токенов`],
      ['Прочность', st.durability],
      ['Двигателей', st.engines],
      ['Выработка энергии', `${st.energyGen} / с`],
      ['Спрос двигателей', `${st.energyDemand} / с`],
      ['Подача на двигатели', st.energyDemand ? `${Math.round(st.ratio * 100)}%` : '—'],
      ['Постоянный расход', `${st.energyPassive} / с`],
      ['Расход в бою', `${st.energyCombat} / с`],
      ['Ускорение на старте', `<span class="hl">${fmtN(ms2, 2)} м/с² (${fmtN(g, 2)} g)</span>`],
      [`Систему (${Math.round(2 * SYSTEM_RADIUS / AU)} а. е.)`, `<span class="hl">${fmtT(travelTime(st.accel, 2 * SYSTEM_RADIUS))}</span>`],
      ['Между планетами (9 а. е.)', fmtT(travelTime(st.accel, 9 * AU))],
      ['До 0,98 c (меж звёзд)', fmtT(deepTimeTo(st.accel, 0.98 * SHIP_LIGHT))],
      ['Топливо', `${st.fuelName} (${FUEL[st.fuelKey].tier})` + (st.burnPerCycle > 0 ? `, ${st.fuelUnits} ед.` : st.engines ? ' — двигатели кормит реактор' : '')],
      ['Запас Δv', st.burnPerCycle > 0 ? kms(st.dv) : st.engines ? '∞' : '—'],
      ['Орудий', st.weapons],
      ['Трюмов', st.cargo],
      ['Аккумуляторы', st.battery ? `${st.battery.toLocaleString('ru-RU')} энергии` : '—'],
    ];
    let html = '<div class="kv">' + rows.map(([k, v]) => `<span>${k}</span><b>${v}</b>`).join('') + '</div>';
    if (st.engines && st.ratio < 1) html += `<div class="warn">Энергии хватает на ${Math.round(st.ratio * 100)}% тяги: спрос ${st.energyDemand}, подача ${st.supply} (атомный реактор + сжигание топлива в генераторах).</div>`;
    if (!st.engines) html += '<div class="warn">Нет двигателей — корабль не полетит.</div>';
    html += '<div class="muted small-text">Массы и прочность модулей — из ТЗ §5.7 и §7.4.1 (состав в компонентах, 20 % массы в отходы при сборке); цена — в <a href="reference.html">справочнике</a>. Расчёт тяги: ускорение растёт со скоростью, эталон на тритии пересекает систему за 1,5 мин и разгоняется до c за 2 мин.</div>';
    $('st-main').innerHTML = html;

    // Секторы: прочность палуб (3 + модули) и орудия — без цитадели (v2 sectorStats).
    const sec = Array.from({ length: 6 }, () => ({ pp: 0, om: 0, n: 0 }));
    for (const dk of d.decks) {
      const s = deckSector(dk[0], dk[1]); if (s === CITADEL_SECTOR) continue;
      let pp = 3;
      for (const m of designPlaced({ decks: [dk] })) {
        pp += partDurability(m.key, m.tier);
        if (isGun(m.key)) sec[s].om++;
      }
      sec[s].pp += pp; sec[s].n++;
    }
    $('st-sectors').innerHTML = '<table><tr><th>Сектор</th><th>Палуб</th><th>🧱 прочн.</th><th>🎯 орудий</th></tr>' +
      sec.map((x, i) => `<tr><td>${SECTOR_NAMES[i]}</td><td>${x.n}</td><td>${x.pp}</td><td>${x.om}</td></tr>`).join('') + '</table>';

    const mine = (World.design() || START_DESIGN) === d.name;
    $('b-mine').disabled = mine || !st.engines;
    $('b-mine').textContent = mine ? '★ Это ваш корабль' : 'Сделать моим кораблём';
    $('st-mine').textContent = `Сейчас ваш корабль: ${World.design() || START_DESIGN}. Смена корабля — с полным баком.`;
  }
  // ---------- Сборка по таблице компонентов ----------
  // Конструктор и экран «Компоненты и производство» считают ОДНИМ кодом (js/components.js) по
  // ОДНОЙ таблице (data/parts.json): состав оборудования и влияние компонентов — оттуда, тут
  // только выбор уровней и показ. Правило «одна величина — одно место» (docs/Уроки.md §3).
  // По умолчанию — всё 1 уровня: именно так собраны стартовые корабли (решение пользователя).
  let parts = null, cmpOpt = { tier: 1, power: 1, fuel: 1, gun: 'gun_kinetic' };
  const cmpNum = (x, k = 0) => !isFinite(x) ? '—'
    : x.toLocaleString('ru-RU', { minimumFractionDigits: k, maximumFractionDigits: k });
  const cmpTime = t => !isFinite(t) ? '—' : t < 120 ? cmpNum(t, 1) + ' с'
    : t < 7200 ? cmpNum(t / 60, 1) + ' мин' : cmpNum(t / 3600, 1) + ' ч';

  function renderCmpControls() {
    const sel = (f, html) => `<select data-cmp="${f}">${html}</select>`;
    const lvl = v => TIERS.map(t => `<option value="${t}"${t === v ? ' selected' : ''}>${t} ур.</option>`).join('');
    const guns = PARTS.filter(p => p.group === 'guns');
    $('cmp-controls').innerHTML =
      '<label class="small-text">Компоненты ' + sel('tier', lvl(cmpOpt.tier)) + '</label>' +
      '<label class="small-text">Источники энергии ' + sel('power', lvl(cmpOpt.power)) + '</label>' +
      '<label class="small-text">Топливо ' + sel('fuel', FUEL_KEYS.map((k, i) =>
        `<option value="${i + 1}"${i + 1 === cmpOpt.fuel ? ' selected' : ''}>${FUEL[k].name}</option>`).join('')) + '</label>' +
      '<label class="small-text">Орудие ' + sel('gun', guns.map(g =>
        `<option value="${g.key}"${g.key === cmpOpt.gun ? ' selected' : ''}>${g.name}</option>`).join('')) + '</label>';
  }

  function renderCmpStats() {
    if (!parts) { $('cmp-stats').innerHTML = '<div class="muted small-text">Таблица компонентов не загружена.</div>'; return; }
    const st = shipTotals(parts, design(), cmpOpt.tier, cmpOpt.gun, cmpOpt.fuel, cmpOpt.power);
    const row = (n, v, warn) => `<div class="st-row${warn ? ' warn' : ''}"><span>${n}</span><b>${v}</b></div>`;
    const def = st.deficitThrust > 0;
    $('cmp-stats').innerHTML =
      row('Масса, т', cmpNum(st.mass)) +
      row('Тяга · ускорение', `${cmpNum(st.thrust)} · ${cmpNum(st.ms2, 2)} м/с²`) +
      row('Разгон до скорости света', cmpTime(st.toLight)) +
      row('Пересечь систему', cmpTime(st.crossSystem)) +
      row('Пересечь сектор', cmpTime(st.crossSector)) +
      row('Прочность · восстановление', `${cmpNum(st.durability)} · ${cmpNum(st.repair)}`) +
      row('Защита: термо · радиация', `${cmpNum(st.heat)} · ${cmpNum(st.rad)}`) +
      row('Урон залпа', cmpNum(st.damage)) +
      row('Дальность: стрельба · радар', `${cmpNum(st.fireRange)} · ${cmpNum(st.range)}`) +
      cmpGunRows(st) +
      row('РЭБ: воздействие · защита', `${cmpNum(st.ecmPower)} · ${cmpNum(st.ecmDef)}`) +
      row('Глушит такой же корабль до', st.ecmPower > 0
        ? `${cmpNum(st.ecmReachSelf)} (${cmpNum(st.range > 0 ? st.ecmReachSelf / st.range * 100 : 0)} % радара)` : '—') +
      row('Энергия: выработка', `${cmpNum(st.energySupply)} (оборуд. ${cmpNum(st.energyGen)} + топливо ${cmpNum(st.energyBurn)})`) +
      row('Энергия: разгон · бой', `${cmpNum(st.energyThrust)} · ${cmpNum(st.energyCombat)}`, def) +
      row('Доля энергии на тягу', cmpNum(st.energyRatio * 100) + ' %', def) +
      row('Запас энергии', cmpNum(st.energyStore)) +
      row('Ёмкость груза · жизнеобеспечение', `${cmpNum(st.capacity)} · ${cmpNum(st.lifeSupport)}`) +
      (st.extra.length ? st.extra.map(p => row(p.name, cmpNum(p.value))).join('') : '');
  }

  // Поведение выбранного орудия с дистанцией: у кого урон падает, у кого точность, кого сбивает ПВО.
  function cmpGunRows(st) {
    const g = cmpOpt.gun, r = GUN_RULES[g];
    if (!r || !parts) return '';
    const rng = partParam(parts, g, 'fireRange', cmpOpt.tier);
    if (rng <= 0) return '';
    const at = k => gunAt(parts, g, cmpOpt.tier, rng * k);
    const half = at(0.5), edge = at(1);
    const icept = interceptChance(parts, g, cmpOpt.tier);
    const row = (n, v, warn) => `<div class="st-row${warn ? ' warn' : ''}"><span>${n}</span><b>${v}</b></div>`;
    return row('Урон орудия: вплотную · половина · предел',
        `${cmpNum(at(0).damage, 1)} · ${cmpNum(half.damage, 1)} · ${cmpNum(edge.damage, 1)}`) +
      row('Точность там же', `100 % · ${cmpNum(half.acc * 100)} % · ${cmpNum(edge.acc * 100)} %`) +
      row('Сбивает ПВО', icept > 0 ? cmpNum(icept * 100) + ' % залпа' : 'не перехватывается', icept > 0.7) +
      `<div class="muted small-text">${r.note}</div>`;
  }

  $('cmp-controls').addEventListener('change', e => {
    const f = e.target.dataset.cmp; if (!f) return;
    cmpOpt[f] = f === 'gun' ? e.target.value : +e.target.value;
    renderCmpStats();
  });

  // Таблица — из файла проекта (data/parts.json); нет сервера или файла — начальный пресет.
  (async () => {
    try {
      const got = await Store.load('parts');
      parts = loadParts(got.data);
      $('cmp-src').textContent = got.from === 'file' ? 'таблица: data/parts.json'
        : got.from === 'local' ? 'таблица: из браузера (запустите serve.js)'
        : 'таблица: начальный пресет';
    } catch (e) { $('cmp-src').textContent = 'таблицу компонентов загрузить не вышло'; }
    renderCmpControls();
    // ПЕРЕРИСОВЫВАЕМ ВСЁ, а не только сводку по компонентам: до загрузки таблицы полёт считался
    // запасным расчётом (ships.js), и в «Характеристиках» стояли другие ускорение и время.
    render();
  })();

  $('b-mine').onclick = () => { World.setDesign(design().name); renderList(); renderStats(); };

  // Топливо — класс скорости (ships.js FUEL): водород — медленные, тритий — средние, антиматерия — быстрые.
  $('d-fuel').innerHTML = FUEL_KEYS.map(k => `<option value="${k}">Топливо: ${FUEL[k].name} — ${FUEL[k].tier}</option>`).join('');
  $('d-fuel').onchange = e => { design().fuel = e.target.value; save(); renderList(); renderStats(); };

  function render() {
    $('d-name').value = design().name;
    $('d-fuel').value = designFuel(design());
    $('d-class').textContent = `${shipClass(design().decks.length).name} — палуб ${design().decks.length}, слотов ${designSlots(design())} (цитадель ${CITADEL_SLOTS}, прочие по ${DECK_SLOTS})`;
    renderList(); renderGrid(); renderDeckEdit(); renderStats();
  }
  render();
  window.__dbg = () => ({ list, cur, design: design(), stats: shipStats(design()) });
})();
