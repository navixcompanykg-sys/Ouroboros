// РИСУНОК БОЯ ЯДРА — ОДИН НА БОЕВУЮ КОМНАТУ И КАРТУ СИСТЕМЫ (слово пользователя 2026-12-27: «вшивай бой в игру»). Снаряды, ракеты со следом, лучи,
// вспышки по виду, обломки, аппараты, полоса прочности и дуги щитов — по состоянию BattleSim (B). Своих расчётов нет. Проекция — снаружи:
// toS(x, y, h) → { x, y, behind? } (экранные px), kAt(x, y, h) — px на мировую ед.
const BattleDraw = (() => {
  const SIDE = [{ fill: '#9cc6ff', stroke: '#3d7bd6', line: 1, ui: '#8fc1ff' }, { fill: '#ffb3a6', stroke: '#d65a44', line: 1, ui: '#ff9f8f' }];
  const hOf = s => (s.h || 0) + (s.dodge || 0);
  // lag — на сколько секунд показ отстаёт от последнего шага ядра (плавный показ между шагами, см. battle-view.js): снаряд рисуется там, где был lag с назад,
  // но не позади точки выстрела. СНАРЯД КИНЕТИКИ (жалоба пользователя 2026-12-27: «не вижу снарядов кинетических, очередью идущих»): скорость настоящая —
  // 1 ур. проходит дальность 833 ед. за 0,13 с, поэтому след не короче SHELL_MIN_PX пикселей, яркая головка и светящийся хвост; скорость и урон не меняются.
  const SHELL_MIN_PX = 9, PULSE_T = 0.25, PULSE_MIN_PX = 14;
  function shots(ctx, B, toS, lag = 0) {
    for (const p0 of B.shots) {
      let p = p0;
      if (lag > 0 && p0.vx != null) { const back = Math.min(lag, p0.x0 != null ? Math.hypot(p0.x - p0.x0, p0.y - p0.y0) / Math.max(1e-6, Math.hypot(p0.vx, p0.vy)) : lag);
        p = Object.assign({}, p0, { x: p0.x - p0.vx * back, y: p0.y - p0.vy * back, h: (p0.h || 0) - (p0.vh || 0) * back }); }
      const a = toS(p.x, p.y, p.h); if (a.behind) continue;
      if (p.kind === 'pulse') { const C = gunColor(p.tier), back = Math.min(PULSE_T, Math.hypot(p.x - p.x0, p.y - p.y0) / Math.max(1e-6, Math.hypot(p.vx, p.vy)));
        let b = toS(p.x - p.vx * back, p.y - p.vy * back, (p.h || 0) - (p.vh || 0) * back); const Lp = Math.hypot(b.x - a.x, b.y - a.y);
        if (Lp < PULSE_MIN_PX && Lp > 1e-6) { const k = PULSE_MIN_PX / Lp; b = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }; }
        ctx.strokeStyle = C.glow; ctx.globalAlpha = 0.4; ctx.lineWidth = 1.5 + p.tier * 0.5;   // тонко (слово пользователя 2026-12-27: «лучи очень толстые, толще аппаратов») ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(a.x, a.y); ctx.stroke();
        ctx.globalAlpha = 1; ctx.strokeStyle = C.body; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(a.x, a.y); ctx.stroke(); continue; }
      if (p.kind === 'shell') { const C = gunColor(p.tier); let b = toS(p.x - p.vx * 0.012, p.y - p.vy * 0.012, (p.h || 0) - (p.vh || 0) * 0.012);
        const L = Math.hypot(b.x - a.x, b.y - a.y); if (L < SHELL_MIN_PX) { const k = L > 1e-6 ? SHELL_MIN_PX / L : 0; b = k ? { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k } : b; }
        const g = ctx.createLinearGradient(b.x, b.y, a.x, a.y); g.addColorStop(0, 'rgba(255,220,140,0)'); g.addColorStop(1, C.glow);
        ctx.strokeStyle = g; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(a.x, a.y); ctx.stroke();
        ctx.fillStyle = C.body; ctx.beginPath(); ctx.arc(a.x, a.y, 1.6, 0, Math.PI * 2); ctx.fill(); continue; }
      if (p.kind === 'missile') { const b = toS(p.x - p.vx * 0.06, p.y - p.vy * 0.06, p.h);
        const g = ctx.createLinearGradient(b.x, b.y, a.x, a.y); g.addColorStop(0, 'rgba(255,170,80,0)'); g.addColorStop(1, 'rgba(255,210,140,0.9)');
        ctx.strokeStyle = g; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(a.x, a.y); ctx.stroke();
        ctx.fillStyle = gunColor(p.tier).body; ctx.beginPath(); ctx.arc(a.x, a.y, 2.2, 0, Math.PI * 2); ctx.fill(); }
    }
    // ЛУЧ — ЛЕТЯЩИЙ ИМПУЛЬС (скорость луча 8 а. е./с, слово пользователя 2026-12-27): яркий отрезок цвета уровня длиной PULSE_T секунды полёта, не короче PULSE_MIN_PX
  }
  // вспышки: прямое попадание снаряда — белая искра; подрыв рядом — оранжево-серое облачко с кольцом осколков; прямое попадание ракеты — белая вспышка с
  // обломками; ракета рядом или сбита — огненный шар; щит — кромка голубой дуги; реактор — волна
  function fx(ctx, B, toS, kAt) {
    for (const f of B.fx) { const age = B.t - f.t, life = f.kind.startsWith('nuke') ? 2 : 0.8; if (age < 0 || age > life) continue;
      const p = toS(f.x, f.y, f.h), u = age / life, al = 1 - u; if (p.behind) continue; const zk = kAt(f.x, f.y, f.h);
      if (f.kind === 'hitShell') { ctx.fillStyle = `rgba(255,255,255,${al})`; ctx.beginPath(); ctx.arc(p.x, p.y, 2 + 3 * u, 0, Math.PI * 2); ctx.fill(); }
      else if (f.kind === 'flak' || f.kind === 'pop') { ctx.fillStyle = `rgba(200,150,100,${al * 0.6})`; ctx.beginPath(); ctx.arc(p.x, p.y, 3 + 7 * u, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = `rgba(230,200,160,${al})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(p.x, p.y, 4 + 12 * u, 0, Math.PI * 2); ctx.stroke(); }
      else if (f.kind === 'hitMissile') { ctx.fillStyle = `rgba(255,255,240,${al})`; ctx.beginPath(); ctx.arc(p.x, p.y, 4 + 6 * u, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = `rgba(200,190,170,${al})`; for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; ctx.fillRect(p.x + Math.cos(a) * 16 * u - 1, p.y + Math.sin(a) * 16 * u - 1, 2, 2); } }
      else if (f.kind === 'boom') { const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 6 + 14 * u); g.addColorStop(0, `rgba(255,240,180,${al})`); g.addColorStop(0.5, `rgba(255,140,40,${al * 0.8})`); g.addColorStop(1, 'rgba(120,30,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, 6 + 14 * u, 0, Math.PI * 2); ctx.fill(); }
      else if (f.kind === 'shield') { const R = Math.max(10, (f.R || 3) * zk) + 4; ctx.strokeStyle = `rgba(130,210,255,${al * (f.k || 0.6)})`; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(p.x, p.y, R, f.mid - f.span, f.mid + f.span); ctx.stroke(); }
      else if (f.kind.startsWith('nuke')) { const R = (f.R || 50) * zk * u; ctx.strokeStyle = `rgba(255,230,160,${al})`; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(4, R), 0, Math.PI * 2); ctx.stroke(); }
      else { ctx.fillStyle = `rgba(255,220,140,${al * 0.8})`; ctx.beginPath(); ctx.arc(p.x, p.y, 2 + 4 * u, 0, Math.PI * 2); ctx.fill(); }
    }
    for (const d of B.debris) { const p = toS(d.x, d.y, d.h); if (p.behind) continue; ctx.fillStyle = 'rgba(180,170,160,0.7)'; ctx.fillRect(p.x - 1, p.y - 1, 2, 2); }
  }
  // РЭБ (слово пользователя 2026-12-31: «воздействие РЭБ нужно анимировать каким-то радиолучом от корабля к кораблю и всколыханиями электричества вокруг
  // корабля, на который воздействуют»): по связям шага ядра (B.ecmLinks: from, to, tier; 0 — анти-РЭБ) — волнистая линия, бегущая от корабля к цели, и
  // ломаные разряды вокруг цели. Цвет по уровню: 1 — двигатели (бирюзовый), 2 — орудия (сиреневый), 3 — радар (жёлтый), анти-РЭБ — белый.
  const ECM_COL = ['rgba(235,240,255,', 'rgba(90,240,220,', 'rgba(200,140,255,', 'rgba(255,225,90,'];
  function ecm(ctx, B, toS, kAt) {
    const L = B.ecmLinks; if (!L || !L.length) return;
    const ship = id => B.ships.find(x => x.id === id), t = B.t, hit = new Map();
    for (const l of L) { const A = ship(l.from), T = ship(l.to); if (!A || !T) continue;
      const a = toS(A.x, A.y, hOf(A)), b = toS(T.x, T.y, hOf(T)); if (a.behind || b.behind) continue;
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy); if (len < 4) continue;
      const nx = -dy / len, ny = dx / len, C = ECM_COL[l.tier] || ECM_COL[1], n = Math.max(8, Math.floor(len / 6)), amp = 3 + l.tier, ph = t * 18 + l.from * 1.7;
      ctx.lineWidth = 1.2; ctx.strokeStyle = C + '0.55)'; ctx.beginPath();
      for (let i = 0; i <= n; i++) { const u = i / n, w = Math.sin(u * len / 9 - ph) * amp * Math.sin(Math.PI * u); const x = a.x + dx * u + nx * w, y = a.y + dy * u + ny * w; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
      // бегущие «пакеты» волны к цели
      for (let k = 0; k < 3; k++) { const u = ((t * 1.6 + k / 3 + l.from * 0.13) % 1); ctx.fillStyle = C + '0.9)'; ctx.beginPath(); ctx.arc(a.x + dx * u, a.y + dy * u, 1.6, 0, Math.PI * 2); ctx.fill(); }
      hit.set(l.to, (hit.get(l.to) || []).concat(l.tier)); }
    // всполохи электричества вокруг цели: ломаные дуги по кругу, меняются каждые 0,08 с
    for (const [id, tiers] of hit) { const T = ship(id); if (!T) continue; const p = toS(T.x, T.y, hOf(T)); if (p.behind) continue;
      const R = Math.max(8, (T.r || 2) * kAt(T.x, T.y, hOf(T)) * 1.3), fr = Math.floor(t / 0.08);
      for (let j = 0; j < 3 + tiers.length * 2; j++) { const r = q => { const v = Math.sin((fr * 13.7 + j * 7.1 + id * 3.3 + q) * 12.9898) * 43758.5453; return v - Math.floor(v); };
        const C = ECM_COL[tiers[j % tiers.length]] || ECM_COL[1], a0 = r(1) * Math.PI * 2, span = 0.5 + r(2) * 0.6;
        ctx.strokeStyle = C + (0.5 + r(3) * 0.5) + ')'; ctx.lineWidth = 1; ctx.beginPath();
        for (let i = 0; i <= 6; i++) { const aa = a0 + span * i / 6, rr = R * (0.92 + r(10 + i) * 0.28); const x = p.x + Math.cos(aa) * rr, y = p.y + Math.sin(aa) * rr; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
        ctx.stroke(); } }
  }
  // аппарат — треугольник по виду: истребитель мелкий, бомбардировщик крупнее
  function craft(ctx, s, p, L) {
    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(s.heading || Math.atan2(s.vy, s.vx));
    const k = [0, 0.8, 1, 1.3][s.craft.type] * L;
    ctx.fillStyle = SIDE[s.side].fill; ctx.beginPath(); ctx.moveTo(k, 0); ctx.lineTo(-k * 0.7, -k * 0.55); ctx.lineTo(-k * 0.4, 0); ctx.lineTo(-k * 0.7, k * 0.55); ctx.fill(); ctx.restore();
  }
  // дуги щитов по прикрытым сторонам (ярче — больше заряд) и полоса прочности над кораблём
  function bars(ctx, s, p, L) {
    for (const h of s.shields) { if (h.dead || !(h.charge > 0)) continue;
      const a = s.heading + h.mid; ctx.strokeStyle = `rgba(120,200,255,${0.15 + 0.6 * h.charge / h.cap})`; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, L * 1.25 + 3, a - Math.PI / 2, a + Math.PI / 2); ctx.stroke(); }
    const hp = s.decks.reduce((a, d) => a + Math.max(0, d.dur - d.dmg), 0), hp0 = s.decks.reduce((a, d) => a + d.dur, 0), k = hp / Math.max(1, hp0);
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(p.x - 12, p.y - L * 1.3 - 8, 24, 3);
    ctx.fillStyle = k > 0.6 ? '#6fdc7a' : k > 0.3 ? '#f2c94c' : '#ff6b5a'; ctx.fillRect(p.x - 12, p.y - L * 1.3 - 8, 24 * k, 3);
  }
  // ИТОГ БОЯ — таблица (прежде только в battle-view.js; теперь её же показывает боевая комната на карте системы): по кораблям — итог, прочность, урон по кораблям
  // (палубы + щиты) и по аппаратам, получено, убито, аппараты корабля; аппараты сводкой по видам. me — номер корабля игрока (строка помечена «вы»).
  function report(B, me) {
    const rows = B.ships.filter(s => !s.craft).map(s => {
      const hp = s.decks.reduce((a, d) => a + Math.max(0, d.dur - d.dmg), 0), hp0 = s.decks.reduce((a, d) => a + d.dur, 0);
      const end = s.dead ? 'погиб' : s.fled ? 'ушёл' : 'жив';
      const cr = B.ships.filter(c => c.craft && c.craft.parent === s.id), crD = cr.reduce((a, c) => a + (c.stats.dmgDecks || 0) + (c.stats.dmgShield || 0), 0);
      return `<tr${s.id === me ? ' class="me"' : ''}><td class="${s.side ? 'B' : 'A'}">${s.side ? 'Б' : 'А'}</td><td>${s.design}${s.id === me ? ' — вы' : ''}</td><td>${end}</td><td>${Math.round(100 * hp / hp0)} %</td>` +
        `<td>${Math.round((s.stats.dmgDecks || 0) + (s.stats.dmgShield || 0))}</td><td>${Math.round(s.stats.dmgToCraft || 0)}</td><td>${Math.round(s.stats.dmgTaken || 0)}</td>` +
        `<td>${s.stats.killsShip || 0} / ${s.stats.killsCraft || 0}</td><td>${cr.length ? cr.length + ' / погибло ' + cr.filter(c => c.dead).length + ' / урон ' + Math.round(crD) : '—'}</td></tr>`; }).join('');
    const crRows = [0, 1].flatMap(sd => [1, 2, 3].map(t => { const L = B.ships.filter(c => c.craft && c.craft.type === t && c.side === sd); if (!L.length) return '';
      const S = k => Math.round(L.reduce((a, c) => a + (c.stats[k] || 0), 0));
      return `<tr><td class="${sd ? 'B' : 'A'}">${sd ? 'Б' : 'А'}</td><td>${CRAFT_KIND[t].name}</td><td>${L.length} / ${L.filter(c => c.dead).length}</td><td>${S('dmgDecks')}</td><td>${S('dmgShield')}</td><td>${S('dmgToCraft')}</td><td>${S('missilesShot')}</td><td>${S('killsShip')} / ${S('killsCraft')}</td></tr>`; })).join('');
    const act = B.activeT0 != null ? B.t - B.activeT0 : 0, win = B.over ? (B.winner === 0 ? 'победа стороны А' : B.winner === 1 ? 'победа стороны Б' : 'ничья') : 'время вышло';
    return `<b>Итог боя: ${win}</b> · бой ${Math.round(B.t)} с, активная фаза ${Math.round(act)} с · зерно ${B.seed}` +
      `<table><tr><th>Сторона</th><th>Корабль</th><th>Итог</th><th>Прочность</th><th>Урон по кораблям</th><th>Урон по аппаратам</th><th>Получено</th><th>Убито кораблей / аппаратов</th><th>Аппараты: всего / погибло / урон по кораблям</th></tr>${rows}</table>` +
      (crRows ? `<div style="margin-top:10px"><b>Аппараты по видам</b></div><table><tr><th>Сторона</th><th>Аппарат</th><th>В бою / погибло</th><th>В палубы кораблей</th><th>В щиты</th><th>По аппаратам</th><th>Сбито ракет</th><th>Уничтожено кораблей / аппаратов</th></tr>${crRows}</table>` : '');
  }
  return { SIDE, hOf, shots, fx, ecm, craft, bars, report };
})();
