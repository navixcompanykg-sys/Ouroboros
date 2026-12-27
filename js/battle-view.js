// БОЕВАЯ КОМНАТА — ЭКРАН (План «Боевая комната», этап 7; ТЗ §10.7). Рисует бой ядра js/battle-sim.js сверху: корабли силуэтами палуб
// (drawShipBody) в цветах сторон, прочность, щиты дугами, аппараты, снаряды, лучи, ракеты со следом, вспышки (B.fx). Своих расчётов боя нет —
// только показ. Свой мир: сохранение игры и автосохранение не трогаются (Saves здесь не подключён).
// 3D-ВИД — КАК В ИГРЕ (слово пользователя 2026-12-27: «делай пока полноценную боевую комнату»): мир рисует Scene3D (js/scene3d.js) — та же звезда, планеты,
// поля камней (Scene3D.makeBelt) и корабли по палубам, что на карте системы; 2D-холст поверх прозрачен — снаряды, лучи, ракеты, щиты, вспышки, прочность.
// Камера — вокруг выбранного корабля (щелчок) или середины боя; перетаскивание — поворот, колесо — расстояние. V — 3D / схема сверху.
(() => {
  const cvs = document.getElementById('cv'), ctx = cvs.getContext('2d'), $ = id => document.getElementById(id);
  const S3 = typeof Scene3D !== 'undefined' ? Scene3D.create($('v3')) : null;
  let v3 = !!S3, follow = null;
  const cam3 = { yaw: 0, pitch: 0.75 };
  try { const v = localStorage.getItem('ouro.v3.battle.v3'); if (v === '0') v3 = false; } catch (_) { /* нет хранилища */ }
  // Составы (обе стороны одинаково): из ядра и из сборок библиотеки
  const FLEETS = {
    mixed: { name: 'Смешанные звенья', w: () => BattleSim.WINGS },
    typed: { name: 'Звенья по типу оружия', w: () => BattleSim.WINGS_TYPED },
    hangar: { name: 'Носители, кинетика, лучи', w: () => [
      ['Щитоносец Скоростной', 'Штурмовик Охраны', 'Щитоносец Дальний'],
      ['Лучевой Рейдер Скоростной', 'Лучевой Рейдер', 'Лучевой Рейдер'],
      ['Носитель Истребителей', 'Носитель Штурмовой', 'Носитель Торпедный'],
      ['Носитель Истребителей', 'Штурмовик Охраны', 'Лучевой Рейдер']] },
  };
  const sel = $('b-fleet');
  for (const [k, f] of Object.entries(FLEETS)) { const o = document.createElement('option'); o.value = k; o.textContent = f.name; sel.appendChild(o); }
  try { const v = localStorage.getItem('ouro.v3.battle.fleet'); if (v && FLEETS[v]) sel.value = v; } catch (_) { /* нет хранилища */ }
  const DT = 0.05, LIMIT = 900, SIDE = [{ fill: '#9cc6ff', stroke: '#3d7bd6', line: 1, ui: '#8fc1ff' }, { fill: '#ffb3a6', stroke: '#d65a44', line: 1, ui: '#ff9f8f' }];
  let tbl = null, B = null, speed = 1, paused = false, acc = 0, last = 0, shown = false;
  const cam = { x: 0, y: 0, zoom: 0.05, auto: true };
  let W = 0, H = 0, DPR = 1;
  function resize() { DPR = Math.min(window.devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; cvs.width = W * DPR; cvs.height = H * DPR; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); if (S3) S3.resize(W, H, DPR); }
  addEventListener('resize', resize); resize();
  const toS = (x, y, h) => v3 ? S3.project(x, y, h || 0) : ({ x: (x - cam.x) * cam.zoom + W / 2, y: (y - cam.y) * cam.zoom + H / 2 });
  const kAt = (x, y, h) => v3 ? S3.scaleAt(x, y, h || 0) : cam.zoom;              // пикселей на мировую ед. у точки
  const hOf = s => (s.h || 0) + (s.dodge || 0);
  function setV3(on) { v3 = !!(on && S3); $('v3').style.display = v3 ? 'block' : 'none'; $('b-3d').classList.toggle('on', v3); $('b-3d').textContent = v3 ? '3D' : 'Схема';
    try { localStorage.setItem('ouro.v3.battle.v3', v3 ? '1' : '0'); } catch (_) { /* нет хранилища */ } }
  const toW = (sx, sy) => ({ x: (sx - W / 2) / cam.zoom + cam.x, y: (sy - H / 2) / cam.zoom + cam.y });

  function start() {
    const seed = +$('b-seed').value || 1, f = FLEETS[sel.value] || FLEETS.mixed;
    try { localStorage.setItem('ouro.v3.battle.fleet', sel.value); } catch (_) { /* нет хранилища */ }
    B = BattleSim.create({ seed, gseed: 1, tbl, ai: true, wings: f.w() });
    acc = 0; shown = false; cam.auto = true; follow = null; $('b-res').hidden = true; fit(true);
    if (S3) { S3.load(B.sys, Scene3D.makeBelt(B.sys, B.star, mulberry32(hashSeed(B.star.seed) >>> 0)), []);
      cam3.yaw = Math.atan2(B.axis ? B.axis.y : 0, B.axis ? B.axis.x : 1) + Math.PI / 2; }
  }
  // Камера: все живые корабли в кадре (плавно), пока игрок не сдвинул/не приблизил сам
  function fit(now) {
    const L = B.ships.filter(s => BattleSim.alive(s)); if (!L.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of L) { x0 = Math.min(x0, s.x); y0 = Math.min(y0, s.y); x1 = Math.max(x1, s.x); y1 = Math.max(y1, s.y); }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, z = Math.min(W / Math.max(200, (x1 - x0) * 1.25), H / Math.max(200, (y1 - y0) * 1.35));
    const k = now ? 1 : 0.06; cam.x += (cx - cam.x) * k; cam.y += (cy - cam.y) * k; cam.zoom *= Math.pow(z / cam.zoom, k);
  }
  // ввод: колесо — масштаб у курсора, перетаскивание — сдвиг, двойной щелчок — снова весь бой
  let drag = null;
  cvs.addEventListener('wheel', e => { e.preventDefault(); cam.zoomGoal = null; if (v3) { cam.auto = false; cam.zoom *= Math.pow(1.0015, -e.deltaY); cam.zoom = Math.max(0.002, Math.min(40, cam.zoom)); return; } cam.auto = false; const p = toW(e.clientX, e.clientY); cam.zoom *= Math.pow(1.0015, -e.deltaY); cam.zoom = Math.max(0.002, Math.min(40, cam.zoom)); const q = toW(e.clientX, e.clientY); cam.x += p.x - q.x; cam.y += p.y - q.y; }, { passive: false });
  cvs.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY }; cvs.setPointerCapture(e.pointerId); });
  cvs.addEventListener('pointermove', e => { if (!drag) return;
    if (v3) { cam3.yaw -= (e.clientX - drag.x) * 0.005; cam3.pitch = Math.max(0.08, Math.min(1.45, cam3.pitch + (e.clientY - drag.y) * 0.004)); }
    else { cam.auto = false; cam.x -= (e.clientX - drag.x) / cam.zoom; cam.y -= (e.clientY - drag.y) / cam.zoom; }
    drag = { x: e.clientX, y: e.clientY, x0: drag.x0, y0: drag.y0 }; });
  // щелчок (без сдвига) по кораблю — камера следит за ним; по пустому — снова весь бой
  cvs.addEventListener('pointerup', e => { if (!drag || !B || Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 4) return;
    let best = null, bd = 18; for (const s of B.ships) { if (!BattleSim.alive(s)) continue; const p = toS(s.x, s.y, hOf(s)); if (p.behind) continue; const d = Math.hypot(p.x - e.clientX, p.y - e.clientY); if (d < bd) { bd = d; best = s; } }
    follow = best; cam.zoomGoal = best ? Math.max(cam.zoom, 1.2) : null; if (!best) cam.auto = true; });
  addEventListener('pointerup', () => { drag = null; });
  cvs.addEventListener('dblclick', () => { cam.auto = true; follow = null; });
  $('b-3d').onclick = () => setV3(!v3);
  $('b-fit').onclick = () => { cam.auto = true; };
  $('b-new').onclick = () => start();
  $('b-pause').onclick = () => { paused = !paused; $('b-pause').classList.toggle('on', paused); $('b-pause').textContent = paused ? 'Дальше' : 'Пауза'; };
  addEventListener('keydown', e => { if (e.target.tagName === 'INPUT') return; if (e.code === 'Space') { e.preventDefault(); $('b-pause').onclick(); } if (e.code === 'KeyV') setV3(!v3); });
  for (const b of document.querySelectorAll('[data-sp]')) b.onclick = () => { speed = +b.dataset.sp; for (const x of document.querySelectorAll('[data-sp]')) x.classList.toggle('on', x === b); };

  // ---------- рисунок ----------
  const pxLen = s => Math.max(s.craft ? 5 : 11, s.len * kAt(s.x, s.y, hOf(s)));
  function drawBelt() {
    for (const p of B.sys.planets) { if (p.type !== 'asteroid' || !p.sectors) continue;
      const c = toS(0, 0), r = p.a * cam.zoom, w = Math.max(2, (p.beltHalfWidth || 50) * 2 * cam.zoom);
      ctx.strokeStyle = 'rgba(150,130,110,0.10)'; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.stroke(); }
    const c = toS(0, 0); ctx.fillStyle = '#ffe9a8'; ctx.beginPath(); ctx.arc(c.x, c.y, Math.max(3, B.star.radius ? B.star.radius * cam.zoom : 4), 0, Math.PI * 2); ctx.fill();
  }
  function drawShip(s) {
    const p = toS(s.x, s.y, hOf(s)), L = pxLen(s), st = SIDE[s.side]; if (p.behind) return;
    if (s.craft) { BattleDraw.craft(ctx, s, p, L); return; }
    if (!v3) { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(s.heading);   // в 3D корпус рисует Scene3D
      if (s.D && typeof drawShipBody === 'function') drawShipBody(ctx, s.D, L, st);
      else { ctx.fillStyle = st.fill; ctx.beginPath(); ctx.moveTo(L, 0); ctx.lineTo(-L * 0.7, -L * 0.6); ctx.lineTo(-L * 0.7, L * 0.6); ctx.fill(); }
      ctx.restore(); }
    if (s === follow) { ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(p.x, p.y, L * 1.6 + 6, 0, Math.PI * 2); ctx.stroke(); }
    BattleDraw.bars(ctx, s, p, L);   // щиты дугами и прочность
    if (s.mode === 'flee') { ctx.fillStyle = '#ffcf6b'; ctx.font = '10px system-ui'; ctx.textAlign = 'center'; ctx.fillText('отход', p.x, p.y - L * 1.3 - 11); }
    if (kAt(s.x, s.y, hOf(s)) > 0.25) { ctx.fillStyle = 'rgba(220,231,255,0.65)'; ctx.font = '10px system-ui'; ctx.textAlign = 'center'; ctx.fillText(s.design, p.x, p.y + L * 1.3 + 12); }
  }
  function drawShots() { BattleDraw.shots(ctx, B, toS); }   // общий рисунок боя (js/battle-draw.js)
  function drawFx() { BattleDraw.fx(ctx, B, toS, kAt); }
  // 3D: мир — Scene3D; корабли (не аппараты) — сетками по палубам в цветах сторон
  function draw3() {
    const th = follow ? hOf(follow) : 0;
    S3.setView(cam.x, cam.y, th, cam3.yaw, cam3.pitch, cam.zoom);
    const ships = B.ships.filter(s => BattleSim.alive(s) && !s.craft && s.D).map(s => ({ id: 'b' + s.id, design: s.D, style: SIDE[s.side], x: s.x, y: s.y, h: hOf(s), heading: s.heading,
      pitch: 0, roll: 0, scale: 1, stretch: 0, va: Math.atan2(s.vy, s.vx), thrust: !!s.thrust, minPx: 10 }));
    S3.render({ t: B.t, pos: p => bodyPos(B.sys, p, B.t), radPx: b => { const p = bodyPos(B.sys, b, B.t); return Math.max(2.5, (b.r || 1) * S3.scaleAt(p.x, p.y, 0)); },
      moons: () => true, selected: null, hover: null, mine: null, ships, stations: [], dust: null, broken: B.broken });
  }
  function hud() {
    // аппараты по видам и сторонам (слово пользователя 2026-12-26: «нет, сколько аппараты нанесли палубам кораблей по типам аппаратов»)
    const crRows = [0, 1].flatMap(sd => [1, 2, 3].map(t => { const L = B.ships.filter(c => c.craft && c.craft.type === t && c.side === sd); if (!L.length) return '';
      const S = k => Math.round(L.reduce((a, c) => a + (c.stats[k] || 0), 0));
      return `<tr><td class="${sd ? 'B' : 'A'}">${sd ? 'Б' : 'А'}</td><td>${CRAFT_KIND[t].name}</td><td>${L.length} / ${L.filter(c => c.dead).length}</td><td>${S('dmgDecks')}</td><td>${S('dmgShield')}</td><td>${S('dmgToCraft')}</td><td>${S('missilesShot')}</td><td>${S('killsShip')} / ${S('killsCraft')}</td></tr>`; })).join('');
    const act = B.activeT0 != null ? B.t - B.activeT0 : 0, alive = k => B.ships.filter(s => s.side === k && !s.craft && BattleSim.alive(s)).length;
    const air = k => B.ships.filter(s => s.side === k && s.craft && BattleSim.alive(s)).length;
    $('b-time').textContent = `бой ${Math.floor(B.t)} с · активная фаза ${Math.floor(act)} с · зерно ${B.seed}`;
    $('b-count').innerHTML = `<b style="color:${SIDE[0].ui}">А ${alive(0)}</b>${air(0) ? ' +' + air(0) : ''} · <b style="color:${SIDE[1].ui}">Б ${alive(1)}</b>${air(1) ? ' +' + air(1) : ''}`;
  }
  // итог: по кораблям — урон по кораблям (палубы + щиты) и по аппаратам раздельно, получено, убито; аппараты — сводкой по стороне
  function results() {
    const rows = B.ships.filter(s => !s.craft).map(s => {
      const hp = s.decks.reduce((a, d) => a + Math.max(0, d.dur - d.dmg), 0), hp0 = s.decks.reduce((a, d) => a + d.dur, 0);
      const end = s.dead ? 'погиб' : s.fled ? 'ушёл' : 'жив';
      const cr = B.ships.filter(c => c.craft && c.craft.parent === s.id), crD = cr.reduce((a, c) => a + (c.stats.dmgDecks || 0) + (c.stats.dmgShield || 0), 0);
      return `<tr><td class="${s.side ? 'B' : 'A'}">${s.side ? 'Б' : 'А'}</td><td>${s.design}</td><td>${end}</td><td>${Math.round(100 * hp / hp0)} %</td>` +
        `<td>${Math.round((s.stats.dmgDecks || 0) + (s.stats.dmgShield || 0))}</td><td>${Math.round(s.stats.dmgToCraft || 0)}</td><td>${Math.round(s.stats.dmgTaken || 0)}</td>` +
        `<td>${s.stats.killsShip || 0} / ${s.stats.killsCraft || 0}</td><td>${cr.length ? cr.length + ' / погибло ' + cr.filter(c => c.dead).length + ' / урон ' + Math.round(crD) : '—'}</td></tr>`; }).join('');
    const act = B.activeT0 != null ? B.t - B.activeT0 : 0, win = B.over ? (B.winner === 0 ? 'победа стороны А' : B.winner === 1 ? 'победа стороны Б' : 'ничья') : 'время вышло';
    $('b-res').innerHTML = `<b>Итог боя: ${win}</b> · бой ${Math.round(B.t)} с, активная фаза ${Math.round(act)} с · зерно ${B.seed}` +
      `<table><tr><th>Сторона</th><th>Корабль</th><th>Итог</th><th>Прочность</th><th>Урон по кораблям</th><th>Урон по аппаратам</th><th>Получено</th><th>Убито кораблей / аппаратов</th><th>Аппараты: всего / погибло / урон по кораблям</th></tr>${rows}</table>` +
      (crRows ? `<div style="margin-top:10px"><b>Аппараты по видам</b></div><table><tr><th>Сторона</th><th>Аппарат</th><th>В бою / погибло</th><th>В палубы кораблей</th><th>В щиты</th><th>По аппаратам</th><th>Сбито ракет</th><th>Уничтожено кораблей / аппаратов</th></tr>${crRows}</table>` : '') +
      `<div style="margin-top:10px"><button id="b-again">Новый бой</button> <button id="b-close">Смотреть дальше</button></div>`;
    $('b-res').hidden = false; $('b-again').onclick = () => start(); $('b-close').onclick = () => { $('b-res').hidden = true; };
  }
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000 || 0); last = now;
    if (B) {
      if (!paused && !(B.over || B.t >= LIMIT)) { acc += dt * speed; let n = 0; while (acc >= DT && n < 12) { BattleSim.step(B, DT); acc -= DT; n++; } if (n >= 12) acc = 0; }
      if ((B.over || B.t >= LIMIT) && !shown) { shown = true; results(); }
      if (follow && !BattleSim.alive(follow)) follow = null;
      if (follow) { cam.x += (follow.x - cam.x) * 0.15; cam.y += (follow.y - cam.y) * 0.15; if (cam.zoomGoal) cam.zoom *= Math.pow(cam.zoomGoal / cam.zoom, 0.06); } else if (cam.auto) fit(false);
      if (v3) { ctx.clearRect(0, 0, W, H); draw3(); } else { ctx.fillStyle = '#04060c'; ctx.fillRect(0, 0, W, H); drawBelt(); }
      drawShots();
      for (const s of B.ships) if (BattleSim.alive(s)) drawShip(s);
      drawFx(); hud();
    }
    requestAnimationFrame(frame);
  }
  setV3(v3);
  Store.load('parts').then(got => { tbl = loadParts(got.data); start(); requestAnimationFrame(frame); });
})();
