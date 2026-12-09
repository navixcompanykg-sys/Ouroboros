// Экран «Планета»: гекс-карта поверхности (pointy-top, осевые координаты, как v2 planet.html),
// слой местности или концентрации выбранного ресурса, карточка гекса/планеты.
(() => {
  const cvs = document.getElementById('view');
  const ctx = cvs.getContext('2d');
  const $ = id => document.getElementById(id);

  const qs = new URLSearchParams(location.search);
  const gstar = World.currentStar();
  const sys = generateSystem(gstar);
  // Номер планеты берём из адреса (World.planetUrl всегда его ставит), а если адрес пустой —
  // ОТТУДА, ГДЕ КОРАБЛЬ (World.ship), и только потом ноль. Иначе открытая без ?p= страница
  // переставляла корабль на планету 0: ниже стоит World.setShip(planet.index, true).
  const fromUrl = parseInt(qs.get('p'), 10);
  const saved = World.ship();
  const pi = Number.isFinite(fromUrl) ? fromUrl : (saved && saved.planet != null ? saved.planet : 0);
  const planet = sys.planets[Math.min(sys.planets.length - 1, Math.max(0, pi || 0))];
  const surf = generateSurface(planet, gstar);
  if (!surf) { location.href = World.systemUrl(gstar.id); return; } // поверхности нет вовсе
  // У газового гиганта твёрдой поверхности нет: корабль висит на НИЗКОЙ ОРБИТЕ и черпает газ
  // с гексов верхних слоёв атмосферы (ТЗ §8.13).
  const lowOrbit = !!PLANET_TYPES[planet.type].lowOrbit;
  // Оповещение «к кораблю» приводит сюда с ?pick= — сначала делаем этот корабль активным.
  const pick = parseInt(qs.get('pick'), 10);
  if (pick > 0 && World.fleet().some(s => s.id === pick)) World.setActive(pick);
  World.setShip(planet.index, true);

  const S = 40; // размер гекса (мировые единицы)
  const center = h => ({ x: S * Math.sqrt(3) * (h.q + h.r / 2), y: S * 1.5 * h.r });
  let layer = 'terrain', selected = null;
  // ГЛОБУС (ТЗ §8.21, решение пользователя 2026-12-09): та же карта на шаре. Секторов ровно столько
  // же — это ТЕ ЖЕ гексы: строка r — широтный пояс, место в строке — долгота. Генерация и раскладка
  // сырья не меняются вовсе, меняется только проекция (js/globe.js).
  const VIEW_KEY = 'ouro.v3.planetView';
  let mode = (() => { try { return localStorage.getItem(VIEW_KEY) === 'globe' ? 'globe' : 'map'; } catch (_) { return 'map'; } })();
  const spin = { yaw: 0, pitch: 0.35 };          // поворот вокруг оси и наклон к зрителю

  const cam = createViewport(cvs, {
    onTap: handleTap,
    // В режиме глобуса перетаскивание ВРАЩАЕТ планету: по горизонтали вокруг оси, по вертикали
    // наклоняет — «как вверх, так и вниз» (слова пользователя). Камера при этом стоит.
    onDrag: (dx, dy) => {
      if (mode !== 'globe') return false;
      spin.yaw -= dx / Math.max(60, globeView().rad);
      spin.pitch = Globe.clampPitch(spin.pitch + dy / Math.max(60, globeView().rad));
      return true;
    },
    minZoom: () => fitZoom(), // дальше «всё в экран» не отдаляем
    maxZoom: () => fitZoom() * 6,
    panLimit: () => S * 1.5 * (surf.radius + 1), // центр обзора — над картой
  });
  const fitZoom = () => Math.min(cam.W, cam.H) * 0.36 / (S * 1.5 * (surf.radius + 0.8));
  cam.zoom = fitZoom();
  cam.y = -S * 0.8; // чуть ниже центра — сверху панели

  // Шар на экране: центр и радиус. Масштаб берётся у той же камеры, что и у плоской карты,
  // поэтому колесо и щипок работают привычно.
  function globeView() {
    const base = Math.min(cam.W, cam.H) * 0.40;
    const k = Math.max(0.6, Math.min(3, cam.zoom / fitZoom()));
    return { cx: cam.W / 2, cy: cam.H / 2, rad: base * k, yaw: spin.yaw, pitch: spin.pitch };
  }

  // ---------- Слой ресурса: максимум по гексам — для шкалы цвета ----------
  const maxOf = key => Math.max(1, ...surf.hexes.map(h => h.res[key] || 0));
  function heat(v) { // 0..1 → тёмно-синий → бирюзовый → жёлтый → красный
    const st = [[0, [20, 30, 60]], [0.35, [40, 150, 170]], [0.7, [240, 210, 80]], [1, [240, 80, 50]]];
    for (let i = 1; i < st.length; i++) if (v <= st[i][0]) {
      const [a, ca] = st[i - 1], [b, cb] = st[i], k = (v - a) / (b - a);
      return `rgb(${ca.map((c, j) => Math.round(c + (cb[j] - c) * k)).join(',')})`;
    }
    return 'rgb(240,80,50)';
  }

  // ---------- Отрисовка ----------
  const bgStars = (() => { const r = mulberry32(gstar.seed); return Array.from({ length: 300 }, () => ({ x: r(), y: r(), s: r() * 1.2 + 0.2, a: r() * 0.5 + 0.15 })); })();
  function hexPath(cx, cy, size) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 180 * (60 * i - 30);
      const x = cx + size * Math.cos(a), y = cy + size * Math.sin(a);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath();
  }
  // Цвет сектора — тот же, что у плоской карты: местность или шкала ресурса.
  function hexColor(h, mx) {
    return layer === 'terrain' ? SURFACE_TYPES[h.type].color : heat((h.res[layer] || 0) / mx);
  }
  function drawGlobe() {
    ctx.setTransform(cam.DPR, 0, 0, cam.DPR, 0, 0);
    drawBackdrop(ctx, cam, bgStars);
    const mx = layer === 'terrain' ? 0 : maxOf(layer);
    const marks = (typeof PlanetUI !== 'undefined' ? PlanetUI.marks() : []).map(m => ({
      q: m.q, r: m.r, text: m.text,
      fill: m.kind === 'ship' ? 'rgba(255,205,120,0.92)' : m.kind === 'site' ? 'rgba(130,160,210,0.75)' : 'rgba(14,22,40,0.88)',
      stroke: m.kind === 'ship' ? '#ffd48a' : '#8fb4ff',
      ink: m.kind === 'ship' ? '#2a1c04' : '#dce7ff',
    }));
    Globe.draw(ctx, surf.hexes, surf.radius, globeView(),
      { paint: h => hexColor(h, mx), marks, sel: selected });
  }
  function draw() {
    if (mode === 'globe') return drawGlobe();
    ctx.setTransform(cam.DPR, 0, 0, cam.DPR, 0, 0);
    drawBackdrop(ctx, cam, bgStars);
    const sz = S * cam.zoom, mx = layer === 'terrain' ? 0 : maxOf(layer);
    for (const h of surf.hexes) {
      const c = center(h), p = cam.toScreen(c.x, c.y);
      hexPath(p.x, p.y, sz * 0.97);
      ctx.fillStyle = layer === 'terrain' ? SURFACE_TYPES[h.type].color : heat((h.res[layer] || 0) / mx);
      ctx.fill();
      if (layer === 'terrain' && h.crater) { // кратеры — тёмные кольца
        ctx.strokeStyle = 'rgba(0,0,0,0.28)'; ctx.lineWidth = Math.max(1, sz * 0.05);
        ctx.beginPath(); ctx.arc(p.x - sz * 0.2, p.y + sz * 0.1, sz * 0.22, 0, Math.PI * 2); ctx.stroke();
      }
      if (layer !== 'terrain' && h.deposits && h.deposits.includes(layer)) { // месторождение — ромб
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.beginPath(); ctx.moveTo(p.x, p.y - sz * 0.25); ctx.lineTo(p.x + sz * 0.18, p.y); ctx.lineTo(p.x, p.y + sz * 0.25); ctx.lineTo(p.x - sz * 0.18, p.y); ctx.fill();
      }
      if (layer === 'terrain' && h.fresh && h.type !== 'icecap') { // пресная вода — голубая точка
        ctx.fillStyle = 'rgba(160,220,255,0.85)';
        ctx.beginPath(); ctx.arc(p.x + sz * 0.3, p.y - sz * 0.3, Math.max(1.5, sz * 0.07), 0, Math.PI * 2); ctx.fill();
      }
    }
    // Тонкие границы и выделение.
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 1;
    for (const h of surf.hexes) { const c = center(h), p = cam.toScreen(c.x, c.y); hexPath(p.x, p.y, sz * 0.97); ctx.stroke(); }
    // Постройки колонии, текущая стройка и гекс, который копает корабль (js/planet-ui.js).
    const marks = typeof PlanetUI !== 'undefined' ? PlanetUI.marks() : [];
    for (const m of marks) {
      const h = surf.hexes.find(x => x.q === m.q && x.r === m.r); if (!h) continue;
      const c = center(h), p = cam.toScreen(c.x, c.y);
      ctx.beginPath(); ctx.arc(p.x, p.y, sz * 0.42, 0, Math.PI * 2);
      ctx.fillStyle = m.kind === 'ship' ? 'rgba(255,205,120,0.92)'
        : m.kind === 'site' ? 'rgba(130,160,210,0.75)' : 'rgba(14,22,40,0.88)';
      ctx.fill();
      ctx.strokeStyle = m.kind === 'ship' ? '#ffd48a' : '#8fb4ff'; ctx.lineWidth = Math.max(1, sz * 0.05); ctx.stroke();
      ctx.fillStyle = m.kind === 'ship' ? '#2a1c04' : '#dce7ff';
      ctx.font = Math.round(sz * 0.5) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(m.text, p.x, p.y + sz * 0.02);
    }
    if (selected) {
      const c = center(selected), p = cam.toScreen(c.x, c.y);
      hexPath(p.x, p.y, sz * 0.97); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.5; ctx.stroke();
    }
  }

  // ---------- Ввод ----------
  function handleTap(sx, sy) {
    if (mode === 'globe') {                   // с шара — обратной проекцией (js/globe.js)
      selected = Globe.hexAt(sx, sy, surf.hexes, surf.radius, globeView());
      renderCard();
      if (typeof PlanetUI !== 'undefined') PlanetUI.render();
      return;
    }
    const w = cam.toWorld(sx, sy);
    // Перевод пикселей в осевые координаты с округлением кубических (pointy-top).
    const q = (Math.sqrt(3) / 3 * w.x - w.y / 3) / S, r = (2 / 3 * w.y) / S;
    let x = q, z = r, y = -x - z;
    let rx = Math.round(x), ry = Math.round(y), rz = Math.round(z);
    const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
    if (dx > dy && dx > dz) rx = -ry - rz; else if (dy <= dz) rz = -rx - ry;
    selected = surf.hexes.find(h => h.q === rx && h.r === rz) || null;
    renderCard();
    if (typeof PlanetUI !== 'undefined') PlanetUI.render();
  }

  // ---------- Интерфейс ----------
  // На гексе — число сырья (1…90 из 100); добыча за такт равна ему (ТЗ §5.2).
  const f2 = v => Math.round(v).toLocaleString('ru');
  function renderHud() {
    // Верхней полосы больше нет: всё, что в ней было, переехало в панель планеты (planet-ui).
    // Функция осталась пустой — её зовут из нескольких мест, и выбрасывать её сейчас лишний риск.
    if (!$('h-name')) return;
    const T = PLANET_TYPES[planet.type], e = surf.env;
    $('h-name').textContent = planet.name;
    $('h-dot').style.background = T.colors[1];
    $('h-type').textContent = `${T.name} · ${SIZE_NAMES[planet.hexRadius]} · ${surf.hexes.length} гексов`
      + (lowOrbit ? ' · корабль на низкой орбите' : '');
    $('h-env').textContent = lowOrbit
      ? `Верхние слои атмосферы · твёрдой поверхности нет · ${planet.tempK} K`
      : `${surf.hexes.some(h => h.type === 'water') ? 'Моря водные' : surf.hexes.some(h => h.type === 'hsea') ? 'Моря водородные' : 'Морей нет'} · атмосфера ${e.atmo ? 'есть' : 'нет'} · жизнь: ${LIFE_STATES[planet.life].name.toLowerCase()} · ${planet.tempK} K`;
    $('h-bh').hidden = !gstar.bh;
    if (gstar.bh) $('h-bh').textContent = `Донор чёрной дыры · индекс ${String(gstar.bh.index).replace('.', ',')} — мир нестабилен`;
  }
  function renderLayers() {
    const present = RESOURCES.filter(r => surf.hexes.some(h => h.res[r.key]));
    // Кнопки слоёв живут ВНУТРИ панели планеты, а её рисует planet-ui — при первом вызове
    // контейнера может ещё не быть.
    const box = $('layers'); if (!box) return;
    box.innerHTML =
      `<button class="chip${mode === 'globe' ? ' on' : ''}" data-v="globe">${mode === 'globe' ? 'Глобус' : 'Плоская карта'}</button>` +
      `<button class="chip${layer === 'terrain' ? ' on' : ''}" data-l="terrain">Местность</button>` +
      present.map(r => `<button class="chip${layer === r.key ? ' on' : ''}" data-l="${r.key}">${r.name}</button>`).join('');
  }
  // Слушаем на документе: контейнер слоёв пересоздаётся вместе с панелью планеты.
  document.addEventListener('click', e => {
    if (!e.target.closest || !e.target.closest('#layers')) return;
    const b = e.target.closest('.chip'); if (!b) return;
    if (b.dataset.v) {                        // переключение «шар ↔ плоская карта»
      mode = mode === 'globe' ? 'map' : 'globe';
      try { localStorage.setItem(VIEW_KEY, mode); } catch (_) {}
      renderLayers(); return;
    }
    layer = b.dataset.l; renderLayers(); renderCard();
  });

  function resRows(res, deposits) {
    const rows = RESOURCES.filter(r => res[r.key]).sort((a, b) => res[b.key] - res[a.key]);
    if (!rows.length) return '<div class="note">Ресурсов нет.</div>';
    const mx = Math.max(...rows.map(r => res[r.key]));
    return rows.map(r => `<div class="rr${layer === r.key ? ' hl' : ''}"><span class="rn">${r.name}${deposits && deposits.includes(r.key) ? ' ◆' : ''}</span>` +
      `<span class="rb"><i style="width:${res[r.key] / mx * 100}%"></i></span><span class="rv">${f2(res[r.key])}</span></div>`).join('');
  }
  // ЗДАНИЯ НА ГЕКСЕ (решение пользователя 2026-12-09: «щелчок по гексу не отражает, какие здания на
  // нём стоят… что это и сколько добывает в такт и в сутки, сколько просит содержания и потребляет
  // энергии, работает или нет; с куполами показывать, сколько из скольких заселено»).
  // Числа берутся у Colony.hexInfo — тем же кодом, что считает такт колонии; здесь только показ.
  function bldRows(h) {
    const col = typeof PlanetUI !== 'undefined' ? PlanetUI.colony() : null;
    if (!col || typeof Colony === 'undefined' || !Colony.hexInfo) return '';
    const list = Colony.hexInfo(col, surf, h.q, h.r);
    if (!list.length) return '';
    const n = x => x >= 100 ? Math.round(x).toLocaleString('ru-RU')
      : x >= 10 ? (Math.round(x * 10) / 10).toLocaleString('ru-RU')
      : (Math.round(x * 100) / 100).toLocaleString('ru-RU');
    return '<div class="bld">' + list.map(b => {
      const mine = RESOURCES.filter(r => b.mine[r.key] > 0)
        .map(r => `<div class="rr"><span class="rn">${r.name}</span>` +
          `<span class="rv">${n(b.mine[r.key])}</span><span class="rv">${n(b.mine[r.key] * b.dayK)}</span></div>`).join('');
      const up = b.upkeep.filter(u => u.day > 0)
        .map(u => `<span>${u.name} ${n(u.day)}</span>`).join(', ');
      return `<div class="bli">` +
        `<div class="blh"><b>${b.name}${b.lvl > 1 ? ' · ур. ' + b.lvl : ''}</b>` +
        `<i class="${b.working ? 'ok' : 'no'}">${b.working ? 'работает' : b.why}</i></div>` +
        (b.dome ? `<div class="blf">Заселено ${b.dome.n} из ${b.dome.cap}</div>` : '') +
        (mine ? `<div class="blf">Добыча — за такт и за сутки:</div>${mine}` : '') +
        // Добывающее здание без добычи — не молчим: игрок должен видеть, что оно стоит впустую.
        (b.miner && !mine ? `<div class="blf">Добыча: ${b.working ? 'на этом гексе брать нечего' : 'нет — здание стоит'}</div>` : '') +
        `<div class="blf">Энергия ${n(b.en)} за такт` + (b.h2 > 0 ? `, водород ${n(b.h2)} за такт` : '') + '</div>' +
        (up ? `<div class="blf">Содержание за сутки: ${up}</div>` : '') +
        (b.desc ? `<div class="note">${b.desc}</div>` : '') +
        '</div>';
    }).join('') + '</div>';
  }

  // Карточки в рельсе больше нет: по эскизу пользователя (2026-12-09) щелчок по гексу открывает
  // ОКНО ГЕКСА поверх карты — его рисует planet-ui (hexWindow), здесь только передаём выбранный гекс.
  function renderCard() {
    if (typeof PlanetUI !== 'undefined' && PlanetUI.openHex) PlanetUI.openHex(selected);
  }
  // Переходы «Система / Галактика / Взлёт» теперь в панели планеты (planet-ui, data-go).

  // Рельс и шевронов больше нет: по эскизу 2026-12-09 панели стоят по углам поверх карты.


  if (typeof PlanetUI !== 'undefined') PlanetUI.init({
    gstar, planet, surf, selected: () => selected, redraw: () => {},
  });

  // planet-ui перерисовывает панель планеты и просит заново поставить кнопки слоёв.
  if (typeof PlanetUI !== 'undefined') PlanetUI.renderLayersHook = renderLayers;

  window.__dbg = () => ({ planet, surf, cam, colony: () => PlanetUI.colony(), ship: () => World.active(),
    // Прокрутить время вперёд: такт колонии 10 реальных минут, живьём не посмотреть.
    skip(mins = 60) {
      const back = mins * 60 * 1000;
      const sh = World.active(); if (sh.at) sh.at -= back;
      const dt = Math.floor(back / COL.TICK_MS);
      { const L = World.hexLog(); if (L.t >= 0) L.t -= dt; }   // журнал снятых гексов — тоже назад
      for (const k in sh.hv || {}) sh.hv[k].t -= dt; // иначе лимит корабля остаётся в будущем
      for (const s of World.fleet()) if (s.route) {   // авторейс: его метки времени тоже назад
        if (s !== sh && s.at) s.at -= back;
        for (const k of ['until', 'next', 'arr', 't0']) if (s.route[k]) s.route[k] -= back;
        if (s !== sh) for (const k in s.hv || {}) s.hv[k].t -= dt;
      }
      const col = PlanetUI.colony(); if (col) col.t -= Math.floor(back / COL.TICK_MS);
      World.save(); PlanetUI.tick();
      return { ship: sh, colony: PlanetUI.colony() };
    } });

  renderHud(); renderLayers(); renderCard();
  (function frame() { draw(); requestAnimationFrame(frame); })();
})();
