// Сколько антиматерии рождается в каналах чёрных дыр (ТЗ §5.2): выводит ANTIMATTER.perTick из редкости.
// Водород на всех гексах галактики #1 за такт (добыча = число на гексе) × RESOURCE_STATS.antimatter.rel = запас
// антиматерии на галактику за такт; делится на Σ индексов доноров — штук на донора с индексом 1.
// Запуск: node tools/antimatter-stats.js (~10 с). Своих чисел нет.
const { load } = require('./lib.js');
const ctx = load();
const g = ctx.generateGalaxy(1);
let H = 0, donors = 0, idx = 0;
for (const star of g.stars) {
  if (star.bh) { donors++; idx += star.bh.index; }
  for (const p of ctx.generateSystem(star).planets) for (const h of ctx.generateSurface(p, star).hexes) H += h.res.hydrogen || 0;
}
const am = H * ctx.RESOURCE_STATS.antimatter.rel;
console.log('водород за такт на галактику', Math.round(H).toLocaleString('ru'), '· доноров', donors, '· Σ индексов', idx.toFixed(1));
console.log('антиматерия за такт на галактику', am.toFixed(0), '→ на донора с индексом 1', (am / idx).toFixed(1),
  '(в коде ANTIMATTER.perTick =', ctx.ANTIMATTER.perTick + ')');
// Проверка генератора: сумма сгустков за такт по всем донорам.
let sum = 0, hz = 0, out = 0;
for (const star of g.stars) if (star.bh) {
  const sys = ctx.generateSystem(star), h = 1.1 * ctx.AU * Math.sqrt(sys.star.lum);
  for (const a of ctx.antimatterAt(star, sys, 0)) { const r = Math.hypot(a.x, a.y); sum += a.q; if (r > 0.8 / 1.1 * h && r < 1.4 / 1.1 * h) hz += a.q; if (r > sys.outer + 1) out += a.q; }
}
console.log('сгустки генератора за такт 0, всего', sum, '· в поясе жизни', Math.round(100 * hz / sum) + ' %', '· за последней орбитой', out);
