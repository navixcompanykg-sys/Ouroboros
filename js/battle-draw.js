// РИСУНОК БОЯ ЯДРА — ОДИН НА БОЕВУЮ КОМНАТУ И КАРТУ СИСТЕМЫ (слово пользователя 2026-12-27: «вшивай бой в игру»). Снаряды, ракеты со следом, лучи,
// вспышки по виду, обломки, аппараты, полоса прочности и дуги щитов — по состоянию BattleSim (B). Своих расчётов нет. Проекция — снаружи:
// toS(x, y, h) → { x, y, behind? } (экранные px), kAt(x, y, h) — px на мировую ед.
const BattleDraw = (() => {
  const SIDE = [{ fill: '#9cc6ff', stroke: '#3d7bd6', line: 1, ui: '#8fc1ff' }, { fill: '#ffb3a6', stroke: '#d65a44', line: 1, ui: '#ff9f8f' }];
  const hOf = s => (s.h || 0) + (s.dodge || 0);
  function shots(ctx, B, toS) {
    for (const p of B.shots) {
      const a = toS(p.x, p.y, p.h); if (a.behind) continue;
      if (p.kind === 'shell') { const b = toS(p.x - p.vx * 0.012, p.y - p.vy * 0.012, (p.h || 0) - (p.vh || 0) * 0.012); ctx.strokeStyle = gunColor(p.tier).glow; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(a.x, a.y); ctx.stroke(); }
      else if (p.kind === 'missile') { const b = toS(p.x - p.vx * 0.06, p.y - p.vy * 0.06, p.h);
        const g = ctx.createLinearGradient(b.x, b.y, a.x, a.y); g.addColorStop(0, 'rgba(255,170,80,0)'); g.addColorStop(1, 'rgba(255,210,140,0.9)');
        ctx.strokeStyle = g; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(a.x, a.y); ctx.stroke();
        ctx.fillStyle = gunColor(p.tier).body; ctx.beginPath(); ctx.arc(a.x, a.y, 2.2, 0, Math.PI * 2); ctx.fill(); }
    }
    // лучи — от орудия к цели, пока горят
    for (const s of B.ships) { if (!BattleSim.alive(s)) continue;
      for (const g of s.guns) { if (!g.beam) continue; const T = g.beam.Tm || BattleSim.ship(B, g.beam.T); if (!T || T.dead) continue;
        const a = toS(s.x, s.y, hOf(s)), b = toS(T.x, T.y, T.kind === 'missile' ? T.h : hOf(T)); if (a.behind || b.behind) continue;
        ctx.strokeStyle = gunColor(g.tier).body; ctx.globalAlpha = 0.75; ctx.lineWidth = g.tier + 0.5;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.globalAlpha = 1; } }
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
  return { SIDE, hOf, shots, fx, craft, bars };
})();
