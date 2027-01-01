// ФОН ВЫБОРА СТАРТА (слово пользователя 2027-01-01: «на фоне сделай галактику, в которой выбор делается, фоном затемнённую с подсветкой, где именно та или
// иная выделенная колония»). Только рисунок: звёзды — настоящие (World.galaxy), пыль — из того же распределения (sampleGalaxyPoint) своим rng.
// Два холста: галактика — под кругом знаков, метки колоний и луч от знака — над ним (щелчки проходят насквозь). Центр обоих — центр круга.
const StartBg = (() => {
  const TAU = Math.PI * 2, EDGE = 1.3;   // холст шире галактики: за краем пыль сходит на нет
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const back = document.createElement('canvas'), front = document.createElement('canvas');
  back.className = 'st-gal'; front.className = 'st-gal st-gal-top';
  let host = null, marks = () => [], active = () => null, places = [], R = 0, half = 0, dpr = 1;
  const at = s => ({ x: half + s.x / GALAXY_RADIUS_KPC * R, y: half + s.y / GALAXY_RADIUS_KPC * R });
  function paint() {
    const g = back.getContext('2d'), gal = World.galaxy(), rng = mulberry32(hashSeed(gal.seed) ^ 0x57a7);
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, half * 2, half * 2);
    const core = g.createRadialGradient(half, half, 0, half, half, R * 0.3);
    core.addColorStop(0, 'rgba(255,205,150,.55)'); core.addColorStop(1, 'rgba(120,60,40,0)');
    g.fillStyle = core; g.fillRect(0, 0, half * 2, half * 2);
    g.globalCompositeOperation = 'lighter';
    const dot = Math.max(1.2, R / 210), N = Math.min(130000, R * R * 1.9);   // пыли — по площади: на широком экране галактика не бледнее, чем на телефоне
    for (let i = 0; i < N; i++) { const p = sampleGalaxyPoint(rng, false), q = at(p); g.fillStyle = p.r < 4 ? 'rgba(255,190,130,.10)' : 'rgba(120,165,255,.13)'; g.fillRect(q.x, q.y, dot, dot); }
    // дымка рукавов — та же пыль, размытая: без неё галактика — россыпь точек
    { const c = document.createElement('canvas'), n = Math.round(half / 2); c.width = c.height = n; c.getContext('2d').drawImage(back, 0, 0, n, n);
      const b = document.createElement('canvas'); b.width = b.height = n; const x = b.getContext('2d'); x.filter = 'blur(' + Math.max(2, n / 55) + 'px)'; x.drawImage(c, 0, 0);
      g.imageSmoothingQuality = 'high'; for (let i = 0; i < 3; i++) g.drawImage(b, 0, 0, half * 2, half * 2); }
    for (const s of gal.stars) { if (s.type.key === 'blackhole') continue; const q = at(s); g.globalAlpha = 0.75; g.fillStyle = s.type.color; g.fillRect(q.x - 0.6, q.y - 0.6, 1.2, 1.2); }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    // край — в прозрачность, чтобы не было кромки холста
    g.globalCompositeOperation = 'destination-in';
    const f = g.createRadialGradient(half, half, R * 0.9, half, half, half); f.addColorStop(0, '#000'); f.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = f; g.fillRect(0, 0, half * 2, half * 2); g.globalCompositeOperation = 'source-over';
  }
  function size() {
    const w = host.clientWidth, d = Math.min(2, devicePixelRatio || 1), r = Math.min(w * 0.65, document.documentElement.clientWidth / 2 - 10);
    if (Math.abs(r - R) < 0.5 && d === dpr) return;
    R = r; dpr = d; half = Math.round(R * EDGE);
    for (const c of [back, front]) { c.width = c.height = half * 2 * dpr; c.style.width = c.style.height = half * 2 + 'px'; }
    paint();
  }
  function draw(ms) {
    const g = front.getContext('2d'), on = active(), t = still ? 0.4 : (ms / 1800) % 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, half * 2, half * 2);
    const L = marks();
    for (const m of L) { const q = at(m.star), dim = on != null && on !== m.sign; if (on === m.sign) continue;
      g.globalAlpha = dim ? 0.35 : 0.9; g.fillStyle = m.color; g.beginPath(); g.arc(q.x, q.y, 2.6, 0, TAU); g.fill();
      g.globalAlpha *= 0.4; g.strokeStyle = m.color; g.lineWidth = 1; g.beginPath(); g.arc(q.x, q.y, 6, 0, TAU); g.stroke(); }
    const m = L.find(x => x.sign === on);
    if (m) {
      const q = at(m.star), w = host.clientWidth, sx = half + (m.x - 0.5) * w, sy = half + (m.y - 0.5) * w, rim = w * 0.085 + 2, k = Math.max(0.55, Math.min(1, w / 520)), d = Math.hypot(q.x - sx, q.y - sy);
      g.globalAlpha = 1; const h = g.createRadialGradient(q.x, q.y, 0, q.x, q.y, 46 * k); h.addColorStop(0, hexA(m.color, 0.6)); h.addColorStop(1, hexA(m.color, 0));
      g.fillStyle = h; g.beginPath(); g.arc(q.x, q.y, 46 * k, 0, TAU); g.fill();
      // луч идёт ПОЗАДИ знаков и середины круга: их места вырезаны, иначе он перечёркивает надписи
      if (d > rim + 10) { g.save(); g.beginPath(); g.rect(0, 0, half * 2, half * 2);
        for (let i = 0; i < places.length; i++) { const X = half + (places[i].x - 0.5) * w, Y = half + (places[i].y - 0.5) * w; g.moveTo(X + rim, Y); g.arc(X, Y, rim, 0, TAU); }
        g.moveTo(half + w * 0.17, half); g.ellipse(half, half, w * 0.17, w * 0.14, 0, 0, TAU); g.clip('evenodd');
        g.strokeStyle = hexA(m.color, 0.75); g.lineWidth = 1.4; g.setLineDash([5, 5]); g.beginPath();   // луч от края знака до колонии
        g.moveTo(sx + (q.x - sx) * rim / d, sy + (q.y - sy) * rim / d); g.lineTo(q.x - (q.x - sx) * 10 / d, q.y - (q.y - sy) * 10 / d); g.stroke(); g.setLineDash([]); g.restore(); }
      g.strokeStyle = hexA(m.color, 1 - t); g.lineWidth = 2; g.beginPath(); g.arc(q.x, q.y, (9 + 22 * t) * k, 0, TAU); g.stroke();
      g.strokeStyle = m.color; g.beginPath(); g.arc(q.x, q.y, 9 * k, 0, TAU); g.stroke();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(q.x, q.y, 3.2 * k, 0, TAU); g.fill();
      g.font = '600 13px system-ui, sans-serif'; const tw = g.measureText(m.star.name).width, tx = Math.max(half - R, Math.min(half + R - tw, q.x - tw / 2)), up = q.y > sy ? 1 : -1, ty = q.y + (up > 0 ? 14 + 14 * k : -6 - 14 * k);
      g.fillStyle = 'rgba(7,11,22,.85)'; g.beginPath(); g.roundRect(tx - 6, ty - 13, tw + 12, 18, 6); g.fill();
      g.fillStyle = m.color; g.fillText(m.star.name, tx, ty);
    }
    g.globalAlpha = 1;
  }
  // o: { host — круг знаков, places — места знаков [{ x, y }] в долях круга, marks() → [{ sign, star, color, x, y — место знака в доле круга }], active() → знак под подсветкой или null }
  function mount(o) {
    host = o.host; marks = o.marks; active = o.active; places = o.places;
    host.before(back); host.after(front);
    const place = () => { size(); const y = host.offsetTop + host.offsetHeight / 2, x = host.offsetLeft + host.offsetWidth / 2; for (const c of [back, front]) { c.style.left = x - half + 'px'; c.style.top = y - half + 'px'; } };
    place(); addEventListener('resize', place); if (typeof ResizeObserver !== 'undefined') new ResizeObserver(place).observe(host.parentElement);
    const loop = ms => { draw(ms); requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  }
  return { mount };
})();
