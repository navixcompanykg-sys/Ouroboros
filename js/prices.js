// Страница «Расценки» (prices.html): три таблицы.
//   1. Сколько ресурсов в гексе — СЧИТАЕТСЯ из генератора, не вводится: столько возьмёт шахта 1 уровня
//      за такт (ТЗ §8.7), корабль — COL.SHIP_MINE_K гекса.
//   2. Здания 1 уровня — сырьё (raw), компоненты, содержание, энергия за такт (en) — ВВОДИТ ПОЛЬЗОВАТЕЛЬ.
//   3. Оборудование корабля — только показ: состав задан ТЗ §5.7, цена в крипте выводится из него.
//
// ПРАВИЛО ХРАНЕНИЯ (CLAUDE.md): всё введённое лежит в файле проекта — data/prices.json через
// js/store.js. localStorage — только зеркало. Введённое НИКОГДА не перезаписывается кодом:
// пустое место заполняется расчётом, дальше правит только пользователь.
(() => {
  const $ = id => document.getElementById(id);
  const n0 = v => Math.round(v).toLocaleString('ru');
  let tbl = null, prices = null, dirty = false;

  // ---------- хранилище ----------
  // ВЕРСИЯ ФАЙЛА (2026-12-28): файл ведут ещё и инструменты (tools/buildprice.js, tools/minepay2.js поднимали v до 10). Страница принимала
  // только v = 3, молча брала числа кода — и «Сохранить» затёрла бы файл урезанной версией без raw / en / upgrades. Принимаем любую v ≥ 3,
  // поля, которых страница не показывает, остаются в объекте как есть.
  const BLANK = { v: 10, buildings: {}, parts: {} };
  const okFile = d => !!(d && typeof d === 'object' && +d.v >= 3 && d.buildings);
  // Откуда взялись числа на экране — говорим прямо и всегда. Беда, которую это лечит: страницу
  // открывали двойным щелчком по файлу, fetch к data/ браузер запрещал, и показывалось зеркало
  // из localStorage, то есть СТАРЫЕ цены — молча, без единого намёка.
  function showSource(from) {
    const el = $('where');
    const viaFile = location.protocol === 'file:';
    el.classList.toggle('warn', from !== 'file');
    el.textContent = from === 'file' ? 'данные из файла data/prices.json — то, что лежит в проекте'
      : viaFile ? 'СТРАНИЦА ОТКРЫТА КАК ФАЙЛ: data/prices.json не читается, показано зеркало из браузера. Откройте http://localhost:8080/prices.html'
      : from === 'local' ? 'serve.js не отвечает: файл не прочитан, показано зеркало из браузера'
      : 'файла ещё нет — вбиты текущие значения кода, нажмите «Сохранить»';
  }

  async function load() {
    const got = await Store.load('prices');
    prices = okFile(got.data) ? got.data : JSON.parse(JSON.stringify(BLANK));
    prices.buildings = prices.buildings || {};
    prices.parts = prices.parts || {};
    showSource(got.from);
    // Файла ещё нет — значит в нём только что вбиты текущие значения кода, и их надо сохранить:
    // показываем «Сохранить» активной, а не делаем вид, что всё уже записано.
    if (!got.from || !okFile(got.data)) dirty = true;
    seed();
  }
  // Пустое место заполняем ТЕКУЩИМИ значениями кода — просьба пользователя «вбей сейчас текущие
  // значения». Уже введённое не трогаем.
  function seed() {
    for (const B of COL_BUILDINGS) {
      const cur = prices.buildings[B.key];
      if (cur) continue;
      const cp = x => x == null ? undefined : JSON.parse(JSON.stringify(x));
      prices.buildings[B.key] = { s: B.cost.s || 0, c: B.cost.c || 0, b: B.cost.b || 0, uniq: B.cost.uniq || 0,
        up: B.up || 0, h2: B.h2 || 0, compTier: B.compTier || 1, raw: cp(B.cost.raw) || {}, en: B.en || 0,
        enMode: B.enMode, maxLvl: B.maxLvl, upgrades: cp(B.upgrades), upgrade: cp(B.upgrade),
        comp: Object.fromEntries(MAT_TYPES.map(m => [m.key, (B.comp || {})[m.key] || 0])) };
    }
    for (const P of PARTS) {
      if (prices.parts[P.key]) continue;
      prices.parts[P.key] = computedPart(P.key);
    }
  }
  async function save() {
    const r = await Store.save('prices', prices);
    dirty = false;
    showSource(r.where === 'file' ? 'file' : r.where === 'local' ? 'local' : null);
    if (r.where === 'file') $('where').textContent = 'сохранено в data/prices.json';
    render();
  }

  // Перечитать файл: правил ли его кто-то снаружи, запускался ли инструмент. Если на экране
  // есть несохранённые правки — спрашиваем, а не затираем молча.
  async function reload(ask) {
    if (dirty && ask && !confirm('На экране есть несохранённые правки. Перечитать файл и потерять их?')) return;
    dirty = false;
    await load();
    render();
    renderHex();
  }
  $('reload').onclick = () => reload(true);
  // Вернулись на вкладку — подтягиваем файл сам, чтобы не смотреть в устаревшее.
  window.addEventListener('focus', () => { if (!dirty) reload(false); });

  // ---------- расчёт по таблице компонентов ----------
  // Состав модуля задан в ТЗ §5.7 (partComp в data.js), масштаба корабля больше нет — см.
  // SHIP_SCALE в colony.js. Это справка: цена может быть назначена и другая.
  function computedPart(key) {
    const comp = partComp(key), out = {};
    for (const m of MAT_TYPES) out[m.key] = comp[m.key] || 0;
    return out;
  }
  // Один компонент 1 уровня в крипте (RESOURCE_VALUE, data.js).
  const compValue = (mat, tier = 1) => Ship.valueComp(mat, tier);
  const rawValue = v => Object.keys(v.raw || {}).reduce((a, k) => a + v.raw[k] * (RESOURCE_VALUE[k] || 0), 0);
  // ЦЕНА В ГРУППАХ СЫРЬЯ (v.s / v.c / v.b) — наследство старой экономики: в таблице пользователя
  // таких цен уже нет ни у одного здания, всё лежит в v.raw и в компонентах. Поля оставлены ради
  // старых сохранённых таблиц, но считать их ЦЕНАМИ СТАРЫХ РЕСУРСОВ (силикаты, кремний,
  // микробиота) нельзя — их в экономике на восьми нет. Группа меряется самым дешёвым своим
  // ресурсом: именно его колония тратит первым (Colony.spendIn идёт от самого обильного).
  const groupMin = g => {
    const ks = (COL_GROUPS[g] || []).filter(k => RESOURCE_VALUE[k] != null);
    return ks.length ? Math.min(...ks.map(k => RESOURCE_VALUE[k])) : 0;
  };
  const groupValue = v => (v.s || 0) * groupMin('s') + (v.c || 0) * groupMin('c') + (v.b || 0) * groupMin('b');
  // Цена здания в ШТУКАХ сырья (мера пользователя): сырьё + сырьё внутри компонентов (CRAFT: 50 / 30 / 20).
  const unitsOf = v => (v.s || 0) + (v.c || 0) + (v.b || 0) + Object.values(v.raw || {}).reduce((a, x) => a + x, 0)
    + MAT_TYPES.reduce((a, m) => a + ((v.comp || {})[m.key] || 0) * CRAFT[(v.compTier || 1) - 1].need.reduce((x, y) => x + y, 0), 0);
  // Клетка «Всего»: в ШТУКАХ сырья и в шахтах по штукам (мера пользователя), рядом — крипта
  function totalCell(v, val) {
    const mine = prices.buildings.mine_s || {}, mu = unitsOf(mine);
    const u = unitsOf(v);
    return '<b>' + n0(u) + ' ед.</b><i>' + (mu ? (u / mu).toFixed(1).replace('.', ',') + ' шахты' : '') +
      ' · ' + n0(val) + ' крипты</i>';
  }
  const partValue = v => MAT_TYPES.reduce((a, m) => a + (v[m.key] || 0) * compValue(m.key), 0);

  // ---------- 1. сколько ресурсов в гексе ----------
  function hexStats(limit) {
    const gal = generateGalaxy(World.seed);
    const sum = {}, max = {}, perPlanetBest = {}, groupSum = { s: 0, c: 0, e: 0, b: 0 };
    const groupBest = { s: [], c: [], e: [], b: [] };
    let hexes = 0, planets = 0;
    for (let i = 0; i < (gal.real || gal.stars).length && planets < limit; i++) {
      const sys = generateSystem(gal.stars[i]);
      for (const pl of sys.planets) {
        if (planets >= limit) break;
        const surf = generateSurface(pl, gal.stars[i]);
        if (!surf) continue;
        planets++;
        const localBest = {}, localGroup = { s: 0, c: 0, e: 0, b: 0 };
        for (const h of surf.hexes) {
          hexes++;
          const gsum = { s: 0, c: 0, e: 0, b: 0 };
          for (const k in h.res) {
            sum[k] = (sum[k] || 0) + h.res[k];
            if (!max[k] || h.res[k] > max[k]) max[k] = h.res[k];
            groupSum[COL_KEY_GROUP[k]] += h.res[k];
            gsum[COL_KEY_GROUP[k]] += h.res[k];
            if (!localBest[k] || h.res[k] > localBest[k]) localBest[k] = h.res[k];
          }
          for (const g in gsum) if (gsum[g] > localGroup[g]) localGroup[g] = gsum[g];
        }
        // Лучший гекс ЭТОЙ планеты — по каждому ресурсу и по каждой группе.
        for (const k in localBest) (perPlanetBest[k] = perPlanetBest[k] || []).push(localBest[k]);
        for (const g in localGroup) if (localGroup[g] > 0) groupBest[g].push(localGroup[g]);
      }
    }
    const median = a => { if (!a || !a.length) return 0; const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };
    return { sum, max, groupSum, hexes, planets,
      best: k => median(perPlanetBest[k]), bestGroup: g => median(groupBest[g]) };
  }

  function renderHex() {
    const st = hexStats(+$('hex-n').value || 150);
    const K = COL.MINE_K * COL.MINE_LVL[1]; // добыча шахты 1 уровня за 10 минут
    const rows = RESOURCES.map(r => {
      const avg = (st.sum[r.key] || 0) / st.hexes, best = st.best(r.key);
      return `<tr><td>${r.name}</td><td class="g">${COL_GROUP_NAME[COL_KEY_GROUP[r.key]]}</td>` +
        `<td class="n">${n0(avg * K)}</td><td class="n">${n0(best * K)}</td>` +
        `<td class="n">${n0(st.max[r.key] * K || 0)}</td><td class="n">${n0(best * COL.MINE_K * COL.SHIP_MINE_K)}</td></tr>`;
    }).join('');
    const groups = ['s', 'c', 'e', 'b'].map(g => {
      const avg = st.groupSum[g] / st.hexes, best = st.bestGroup(g);
      return `<tr><td colspan="2"><b>${COL_GROUP_NAME[g]} — вся группа</b></td>` +
        `<td class="n"><b>${n0(avg * K)}</b></td><td class="n"><b>${n0(best * K)}</b></td>` +
        `<td></td><td class="n"><b>${n0(best * COL.MINE_K * COL.SHIP_MINE_K)}</b></td></tr>`;
    }).join('');
    $('hex-body').innerHTML = rows + groups;
    $('hex-note').innerHTML = `Выборка: ${st.planets} планет, ${n0(st.hexes)} гексов галактики #${World.seed}.
      <b>Средний гекс</b> — по всем гексам подряд, включая пустые. <b>Лучший на планете</b> — медиана:
      столько даёт лучший гекс на обычной планете, именно сюда игрок и ставит шахту. <b>Рекорд выборки</b>
      — максимум по всем ${n0(st.hexes)} гексам; он растёт вместе с выборкой, и сравнивать со средним
      его нельзя. Разрыв между средним и лучшим — это месторождения: по правилам v2 ресурс лежит
      фоном на 2–65 % гексов плюс 2–4 месторождения, где и собрано почти всё (ТЗ §5).`;
  }

  // ---------- 2. здания ----------
  // Цена шахты — мера, с которой всё сравнивается на глаз (просьба пользователя «корабль
  // небольшой примерно как шахта»). Пересчитывается на каждый ввод, как и всё остальное.
  function mineValue() {
    const v = prices.buildings.mine_s; if (!v) return 0;
    return groupValue(v) + rawValue(v) +
      MAT_TYPES.reduce((a, m) => a + ((v.comp || {})[m.key] || 0) * compValue(m.key, v.compTier || 1), 0);
  }
  let mineRef = 0;

  function renderBuildings() {
    mineRef = mineValue();
    $('bld-body').innerHTML = COL_BUILDINGS.map(B => {
      const v = prices.buildings[B.key];
      // Виды компонентов — шесть (ТЗ §5.4); у цен, сохранённых до перевода, лежат старые ключи,
      // поэтому недостающие просто добавляем нулями, а чужие не трогаем.
      v.comp = v.comp || {};
      for (const m of MAT_TYPES) if (v.comp[m.key] === undefined) v.comp[m.key] = 0;
      const num = (f, title) => `<td class="n"><input type="number" min="0" step="10" data-b="${B.key}" data-f="${f}" value="${v[f] || 0}" title="${title}"></td>`;
      const cnum = m => `<td class="n"><input type="number" min="0" step="10" data-b="${B.key}" data-cf="${m}" value="${v.comp[m] || 0}" title="компонентов типа «${(MAT_TYPE[m] || { name: m }).name}»"></td>`;
      const val = groupValue(v) + rawValue(v) +
        MAT_TYPES.reduce((a, m) => a + (v.comp[m.key] || 0) * compValue(m.key, v.compTier || 1), 0);
      // Уровень компонентов в цене здания (решение пользователя: здания на компонентах 2–3 уровня).
      const tierSel = `<td class="n"><select data-b="${B.key}" data-tier="1" title="уровень компонентов в цене">` +
        [1, 2, 3].map(t => `<option value="${t}"${(v.compTier || 1) === t ? ' selected' : ''}>${t}</option>`).join('') + '</select></td>';
      return `<tr><td>${B.name}<i>${B.desc}</i></td>` +
        `<td class="g">${COL_GROUP_NAME[B.upkeep]}</td>` +
        rawCell(B.key, v) +
        MAT_TYPES.map(m => cnum(m.key)).join('') + tierSel +
        `<td class="n"><input type="number" min="0" step="1" data-b="${B.key}" data-f="uniq" value="${v.uniq}" title="планетарных единиц"></td>` +
        num('up', 'содержание за час, сырьём своего типа; у шахт его нет') +
        num('en', 'энергии за такт на 1 уровне (2 ур. × 10, 3 ур. × 30 — COL.EN_LVL)') +
        `<td class="n" data-bval="${B.key}">${totalCell(v, val)}</td></tr>`;
    }).join('');
  }

  // Сырьё на постройку — по ключам v.raw (конкретное сырьё, RESOURCES); групповые s / c / b — наследство, не показываются.
  function rawCell(key, v) {
    const ks = Object.keys(v.raw || {});
    return '<td class="raw">' + (ks.length ? ks.map(k => `<label>${(RAW_ALL.find(r => r.key === k) || { name: k }).name} <input type="number" min="0" step="10" data-b="${key}" data-raw="${k}" value="${v.raw[k]}"></label>`).join('') : '<span class="s">—</span>') + '</td>';
  }

  // ---------- 3. оборудование корабля ----------
  function renderParts() {
    let group = null, out = '';
    for (const P of PARTS) {
      if (P.group !== group) {
        group = P.group;
        const G = PART_GROUPS.find(x => x.key === group);
        out += `<tr class="hd"><td colspan="${MAT_TYPES.length + 3}">${G ? G.name : group}</td></tr>`;
      }
      // СОСТАВ ЗАДАН В ТЗ §5.7 — здесь он показан, а не вводится: цена модуля выводится из него
      // и из цен компонентов, править её отдельно значило бы завести второе число на ту же вещь.
      const comp = partComp(P.key);
      const total = MAT_TYPES.reduce((a, m) => a + (comp[m.key] || 0), 0);
      out += `<tr><td>${P.name}<i>уровень модуля = уровень компонентов</i></td>` +
        MAT_TYPES.map(m => `<td class="n">${comp[m.key] || 0}</td>`).join('') +
        `<td class="n"><b>${n0(total)}</b></td>` +
        `<td class="n">${TIERS.map(t => n0(partPrice(P.key, t))).join(' / ')}</td></tr>`;
    }
    // Корпус — отдельной строкой: он не модуль, но стоит денег по числу палуб (ТЗ §5.7).
    out += `<tr class="hd"><td colspan="${MAT_TYPES.length + 3}">Корпус</td></tr>` +
      `<tr><td>Палуба (каркас и обшивка)<i>цена корпуса = число палуб × эта цена</i></td>` +
      MAT_TYPES.map(m => `<td class="n">${DECK_FRAME[m.key] || 0}</td>`).join('') +
      `<td class="n"><b>${n0(Object.values(DECK_FRAME).reduce((a, x) => a + x, 0))}</b></td>` +
      `<td class="n">${n0(deckPrice())}</td></tr>`;
    $('part-body').innerHTML = out;
  }

  // ---------- эталон стоимости ----------
  function renderValue() {
    const rows = RESOURCES.map(r => `<tr><td>${r.name}</td><td class="g">${COL_GROUP_NAME[COL_KEY_GROUP[r.key]] || '—'}</td>` +
      `<td class="n">${n0(RESOURCE_VALUE[r.key])}</td><td class="n">${(RESOURCE_STATS[r.key] || {}).avg ?? '—'}</td></tr>`).join('');
    // Рецепт компонента — из ТЗ §5.4.1 (compMix в data.js): два ингредиента, а не «3 × своё сырьё».
    const ingName = k => { const r = RAW_ALL.find(x => x.key === k); if (r) return r.name.toLowerCase();
      const c = COMPONENTS.find(x => x.key === k.slice(0, -1));
      return c ? c.name.split(' ')[0].toLowerCase() + ' ' + k.slice(-1) + ' ур.' : k; };
    const comps = MAT_TYPES.map(m => { const mix = compMix(m.key, 1) || {};
      return `<tr><td>Компонент: ${m.name}</td><td class="g">1 уровень</td>` +
        `<td class="n">${n0(compValue(m.key))}</td><td class="n g">${
          Object.keys(mix).map(k => mix[k] + ' × ' + ingName(k)).join(' + ')}</td></tr>`; }).join('');
    $('val-body').innerHTML = rows + comps;
  }

  // Готовые корабли из библиотеки: цена в компонентах и в шахтах — чтобы правку цены предмета
  // было видно сразу на итоге, а не считать в уме.
  function renderShips() {
    const rows = loadDesigns().map(d => {
      // Состав модуля — из ТЗ §5.7, уровень компонентов = уровень модуля (ТЗ §7.0);
      // плюс КОРПУС: число палуб × состав палубы (DECK_FRAME).
      const cost = {};
      let tot = 0, val = 0;
      for (const m of designPlaced(d)) {
        const comp = partComp(m.key);
        for (const k in comp) {
          cost[k] = (cost[k] || 0) + comp[k];
          tot += comp[k];
          val += comp[k] * compValue(k, m.tier);
        }
      }
      for (const k in DECK_FRAME) {
        const n = DECK_FRAME[k] * d.decks.length;
        cost[k] = (cost[k] || 0) + n; tot += n; val += n * compValue(k, DECK_TIER);
      }
      return { name: d.name, decks: d.decks.length, mods: designModules(d).length, tot, val };
    }).sort((a, b) => a.val - b.val);
    $('ship-body').innerHTML = rows.map(r =>
      `<tr><td>${r.name}</td><td class="g">${r.decks} палуб · ${r.mods} модулей</td><td class="n">${n0(r.tot)}</td>` +
      `<td class="n">${n0(r.val)}</td><td class="n">${mineRef ? (r.val / mineRef).toFixed(1) : '—'}</td></tr>`).join('');
  }

  // Пересчитать ТОЛЬКО производные числа: итоги строк, «в шахтах» и таблицу кораблей.
  // Поля ввода не трогаем — иначе при наборе слетает фокус и каретка.
  function refreshDerived() {
    mineRef = mineValue();
    for (const B of COL_BUILDINGS) {
      const v = prices.buildings[B.key]; if (!v) continue;
      v.comp = v.comp || {};
      const val = groupValue(v) + rawValue(v) +
        MAT_TYPES.reduce((a, m) => a + (v.comp[m.key] || 0) * compValue(m.key, v.compTier || 1), 0);
      const cell = document.querySelector('[data-bval="' + B.key + '"]');
      if (cell) cell.innerHTML = totalCell(v, val);
    }
    for (const P of PARTS) {
      const v = prices.parts[P.key]; if (!v) continue;
      const calc = computedPart(P.key);
      const total = MAT_TYPES.reduce((a, m) => a + (v[m.key] || 0), 0);
      const calcTotal = MAT_TYPES.reduce((a, m) => a + (calc[m.key] || 0), 0);
      const t = document.querySelector('[data-ptot="' + P.key + '"]');
      const w = document.querySelector('[data-pval="' + P.key + '"]');
      if (t) t.innerHTML = '<b>' + n0(total) + '</b>' + (total !== calcTotal ? '<i>расчёт ' + n0(calcTotal) + '</i>' : '');
      if (w) w.textContent = n0(partValue(v));
    }
    renderShips();
  }

  // ---------- улучшения зданий (только показ) ----------
  // Меры сравнения — шахта: в штуках сырья (unitsOf: сырьё + сырьё внутри компонентов) и в крипте
  function renderUpgrades() {
    const mine = prices.buildings.mine_s || {};
    const mineUnits = unitsOf(mine);
    const rows = [];
    for (const B of COL_BUILDINGS) {
      const v = prices.buildings[B.key] || {};
      const list = v.upgrades ? Object.keys(v.upgrades).map(to => [+to, v.upgrades[to]])
        : v.upgrade ? Array.from({ length: Math.max(0, (v.upgrade.maxLvl || 1) - 1) }, (_, i) => [i + 2, v.upgrade]) : [];
      for (const [to, U] of list) {
        const comp = Object.keys(U.comp || {}).filter(m => U.comp[m] > 0)
          .map(m => n0(U.comp[m]) + ' ' + (MAT_TYPE[m] ? MAT_TYPE[m].name.toLowerCase() : m + ' (старый ключ)') + ' ' + U.tier + ' ур.').join(', ');   // в файле бывают ключи прежних видов (bio)
        const raw = Object.keys(U.raw || {}).map(k => n0(U.raw[k]) + ' ' + (RAW_ALL.find(r => r.key === k) || { name: k }).name.toLowerCase()).join(', ');
        // в штуках сырья: сырьё + сырьё внутри компонентов (CRAFT: 50 / 30 / 20)
        const units = Object.values(U.raw || {}).reduce((a, x) => a + x, 0)
          + Object.values(U.comp || {}).reduce((a, x) => a + x, 0) * CRAFT[(U.tier || 1) - 1].need.reduce((x, y) => x + y, 0);
        const val = Object.keys(U.raw || {}).reduce((a, k) => a + U.raw[k] * (RESOURCE_VALUE[k] || 0), 0)
          + Object.keys(U.comp || {}).reduce((a, m) => a + U.comp[m] * compValue(m, U.tier), 0);
        const effect = U.radiation ? ' · −' + U.radiation + ' радиации' : B.key === 'prod' ? ' · компоненты ' + to + ' ур.'
          : B.group ? ' · добыча ' + Math.round(((COL.MINE_LVL || {})[to] || 1) * 100) + ' % гекса' : '';
        rows.push('<tr><td>' + B.name + '</td><td>' + (to - 1) + ' → ' + to + '<i>' + effect + '</i></td><td>' + (comp || '—') +
          '</td><td>' + (raw || '—') + '</td><td class="n">' + (units ? n0(units) : '—') + '</td><td class="n">' + n0(val) +
          '</td><td class="n">' + (units && mineUnits ? (units / mineUnits).toFixed(1).replace('.', ',') : '—') + ' / ' +
          (mineRef ? (val / mineRef).toFixed(1).replace('.', ',') : '—') + '</td></tr>');
      }
    }
    $('upg-body').innerHTML = rows.join('') || '<tr><td colspan="7">Улучшений нет</td></tr>';
  }

  function render() {
    renderValue();
    renderBuildings();
    renderUpgrades();
    renderParts();
    renderShips();
    $('save').disabled = !dirty;
    $('save').textContent = dirty ? 'Сохранить' : 'Сохранено';
  }

  // ---------- ввод ----------
  document.addEventListener('change', e => {
    const el = e.target;
    if (!el.matches('select[data-tier]')) return;
    prices.buildings[el.dataset.b].compTier = +el.value;
    dirty = true; $('save').disabled = false; $('save').textContent = 'Сохранить';
    refreshDerived();
  });
  document.addEventListener('input', e => {
    const el = e.target;
    if (!el.matches('input[type=number]')) return;
    const val = Math.max(0, Math.round(+el.value || 0));
    if (el.dataset.b && el.dataset.raw) { const v = prices.buildings[el.dataset.b]; v.raw = v.raw || {}; v.raw[el.dataset.raw] = val; }
    else if (el.dataset.b && el.dataset.cf) prices.buildings[el.dataset.b].comp[el.dataset.cf] = val;
    else if (el.dataset.b) prices.buildings[el.dataset.b][el.dataset.f] = val;
    else if (el.dataset.p) prices.parts[el.dataset.p][el.dataset.f] = val;
    dirty = true;
    $('save').disabled = false;
    $('save').textContent = 'Сохранить';
    refreshDerived(); // изменения видны сразу, без пересборки полей
  });
  $('save').onclick = save;
  $('hex-go').onclick = renderHex;
  // Пересчёт по текущему коду — по ЯВНОЙ кнопке и с предупреждением (правило хранения).
  $('reset').onclick = async () => {
    if (!confirm('Заменить все цены текущими значениями кода? Введённые вами числа будут потеряны.')) return;
    const copy = await Store.backup('prices', prices);
    prices = JSON.parse(JSON.stringify(BLANK));
    seed(); dirty = true; render();
    alert(copy ? 'Прежние цены сохранены копией: ' + copy : 'Копию файлом сделать не удалось (нет serve.js)');
  };

  (async () => {
    const got = await Store.load('parts');
    tbl = loadParts(got.data);
    await load();
    render();
    renderHex();
  })();
})();
