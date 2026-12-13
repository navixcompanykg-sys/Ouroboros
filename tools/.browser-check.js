// Проверка мира в браузере (вставлять в консоль экрана галактики): __fresh(зерно) — пересеять колонии и торговцев
// детерминированно, __run(сутки), __rep2() — итог. Служебный файл для сравнения «до/после» на одном мире.
window.__fresh = (seed) => { let a = seed >>> 0; Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  for (const e of World.npcList()) (World.__d0 || World.dropNpc)(e.star, e.planet); for (const t of World.traderList()) World.dropTrader(t.id);
  window.__start = 1800000000000; window.__cur = __start; window.__colDead = 0; window.__dd = [];
  const cache = {}; window.__sf = (star, planet) => { const k = star + ':' + planet; if (k in cache) return cache[k]; const g = World.galaxy().stars[star]; const p = g ? sysBody(generateSystem(g), planet) : null; return (cache[k] = p ? generateSurface(p, g) : null); };
  if (!World.__d0) { World.__d0 = World.dropNpc; World.dropNpc = function (s, p) { __colDead++; const e = World.npcList().find(x => x.star === s && x.planet === p); if (e) __dd.push(((__cur - __start) / 864e5).toFixed(1) + 'д рег ' + Math.round(e.col.stock.regolith || 0) + ' бур ' + Math.round((e.col.comp || {}).equip1 || 0) + ' зд ' + Colony.live(e.col).map(b => b.kind).join('/')); return World.__d0.apply(this, arguments); }; }
  return 'ok'; };
window.__run = (days) => { const t0 = performance.now(); while (performance.now() - t0 < 25000 && __cur < __start + days * 86400000) { __cur += 600000; Npc.beat(partsTable(), __sf, __cur); } return ((__cur - __start) / 86400000).toFixed(2); };
window.__rep2 = () => { const r = v => Math.round(v || 0); let food = 0, drill = 0, pax = 0, arb = 0; const T = World.traderList();
  for (const t of T) { const B = (t.stats || {}).byKey || {}; for (const k in B) { if (k === 'food') food += B[k]; else if (k === 'equip1') drill += B[k]; else if (k === 'колонисты') pax += B[k]; else if (!/станция/.test(k)) arb += B[k]; } }
  return [ 'сутки ' + ((__cur - __start) / 864e5).toFixed(1), 'колоний погибло ' + __colDead, 'колонии: ' + World.npcList().map(e => e.col.pop + 'ж' + (Colony.has(e.col, 'port') ? 'К' : Colony.has(e.col, 'prod') ? 'P' : '')).join(' '),
    'крипта торговцев: ' + T.map(t => Math.round(t.crypto / 1000) + 'k').join(' '),
    'выручка ' + r(T.reduce((a, t) => a + ((t.stats || {}).sold || 0), 0) / 1000) + 'k, покупки ' + r(T.reduce((a, t) => a + ((t.stats || {}).bought || 0), 0) / 1000) + 'k: паёк ' + r(food / 1000) + 'k, буры ' + r(drill / 1000) + 'k, колонисты ' + r(pax / 1000) + 'k, перепродажа ' + r(arb / 1000) + 'k',
    'станции: ' + T.map(t => { const S = t.station; if (!S) return '—'; const b = Colony.live(S).map(x => x.kind).filter(k => k !== 'station'); return 'в' + (S.pop || 0) + (b.length ? '[' + b.join(',') + ']' : '') + (S.log.some(n => /погиб/.test(n.text)) ? '†' : ''); }).join(' | '),
    'станции с гибелью вахты: ' + T.filter(t => t.station && t.station.log.some(n => /погиб/.test(n.text))).length + ', SOS: ' + T.reduce((a, t) => a + [t.ship].concat((t.station && t.station.fleet) || []).filter(s => s && Ship.sosOf(s)).length, 0) ].concat(__dd); };
'загружено';
