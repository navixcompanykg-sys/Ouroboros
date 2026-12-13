// БАЛАНС КОЛОНИЙ ПО СОХРАНЕНИЮ МИРА (теневой режим, 2026-12-12): node tools/ledger.js <сохранение> [ячейки через запятую]
// Каждая ячейка продолжается на 1 такт настоящим кодом (tools/colony.js --slot), берётся Colony.ledger — приход и расход
// по каждому ресурсу в сутки, запас в сутках и флаги. Своих расчётов здесь нет.
const { execFileSync } = require('child_process');
// --check: ещё прогон на сутки (145 тактов) и сверка прогноза с фактом — что баланс не видит (стройка, разовое производство).
const args = process.argv.slice(2), check = args.includes('--check'), pos = args.filter(a => !a.startsWith('--'));
const save = pos[0], only = pos[1] ? pos[1].split(',').map(Number) : null;
if (!save) { console.error('node tools/ledger.js <сохранение> [ячейки]'); process.exit(1); }
const S = require(require('path').resolve(save));
const n = Math.round;
const market = {};   // ресурс → { sell: [...], buy: [...] } по всем ячейкам — сводка «теневой биржи» в конце
for (let i = 0; i < S.slots.length; i++) {
  if (only && !only.includes(i)) continue;
  const run = t => JSON.parse(execFileSync('node', [__dirname + '/colony.js', '--world', '--slot=' + i, '--gseed=' + (S.gseed || 2), '--wload=' + save, '--ticks=' + t, '--route=need'], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 28 }).toString());
  let res, day = null;
  try { res = run(1); if (check) day = run(145); }
  catch (e) { console.log('ячейка ' + i + ': ошибка прогона'); continue; }
  const L = res[res.length - 1], x = L.detail || {}, G = x.ledger || {};
  console.log('\n== ячейка ' + i + ' · ' + L.planet + ' · жителей ' + x.pop + ' · кораблей ' + (x.fleet || []).length);
  if (G.err) { console.log('  ошибка баланса: ' + G.err); continue; }
  const E = G.energy, C = G.crypto;
  console.log('  энергия за такт: спрос зданий ' + n(E.demand) + ' + майнинг ' + n(E.mfarm) + ' · сжечь могут ' + n(E.burnCap) + ' · получено ' + n(E.got) + ' из ' + n(E.need)
    + ' · генераторов ' + E.gens + ' · батарей: делать до ' + n(E.makeDay) + '/сут, расход ' + n(E.battOut) + '/сут, запас ' + n(E.stock) + ' при брони ' + n(E.keep));
  console.log('  крипта в сутки: намыв ' + n(C.income) + ' − жалованье ' + n(C.wage) + ' − флот ' + n(C.fleet) + ' = ' + n(C.net) + ' · запас ' + n(C.stock));
  const rows = Object.entries(G.raw).sort((a, b) => (a[1].days ?? 1e9) - (b[1].days ?? 1e9));
  for (const [k, r] of rows) console.log('  ' + k.padEnd(10) + ' приход ' + String(n(r.in)).padStart(8) + ' · расход ' + String(n(r.out)).padStart(8)
    + ' · запас ' + String(n(r.stock)).padStart(9) + (r.days != null && isFinite(r.days) ? ' · на ' + r.days.toFixed(1) + ' сут' : '')
    + ' · ' + Object.entries(r.why).map(([w, v]) => w + ' ' + n(v)).join(', '));
  if (E.reactor) console.log('  реактор: тратится ' + E.reactor.used + ' энергии за такт · через генераторы ' + n(E.reactor.gens) + ' крипты/сут · содержание реактора ' + n(E.reactor.reactor) + ' → ' + (E.reactor.pays ? 'ВЫГОДЕН' : 'невыгоден'));
  if (G.stages) {
    console.log('  цепочка базы (зданий · цена в сутки, крипты · даёт в сутки):');
    for (const st of G.order) { const S = G.stages[st]; if (!S.n && !Object.keys(S.gives).length) continue;
      console.log('    ' + st.padEnd(13) + String(S.n).padStart(3) + ' · ' + String(n(S.cost)).padStart(8) + ' · '
        + Object.entries(S.gives).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => k + ' ' + n(v)).join(', ')); }
    for (const c of G.chain) console.log('  ✂ ' + c);
  }
  for (const f of G.flags) console.log('  ⚠ ' + f);
  const P = x.prices || {};
  if (P.err) console.log('  ошибка теневой цены: ' + P.err);
  else if (Object.keys(P).length) {
    console.log('  теневая цена (база × запас × нужда = V · сутки склада · действие):');
    if (P._budget != null) console.log('    свободные деньги на покупки: ' + n(P._budget) + ' крипты · чистый доход ' + n(P._dayIncome || 0) + ' крипты/сут');
    const H = P._pop; if (H && !H.err) console.log('    население: безработных ' + H.free + ', держим ' + H.keep + ' · рост купола ' + H.grow.toFixed(2) + ' за такт · житель = набор ' + n(H.meal) + ' ÷ рост = '
      + n(H.V) + ' крипты' + (H.act === 'sell' ? ' · продаю ' + H.qty + ' по ' + n(H.ask) : ''));
    else if (H && H.err) console.log('    население: ошибка ' + H.err);
    for (const k in P) { if (k[0] === '_') continue; const p = P[k], dd = p.days != null && isFinite(p.days) ? p.days.toFixed(1) : '∞';   // Infinity в JSON — null
      console.log('    ' + k.padEnd(10) + String(p.base).padStart(4) + ' × ' + p.fStock.toFixed(2) + ' × ' + p.fNeed.toFixed(1) + ' = ' + p.V.toFixed(1).padStart(7)
        + ' · ' + dd.padStart(7) + ' сут · ' + (p.act === 'sell' ? 'продаю ' + n(p.qty) + ' по ' + p.ask.toFixed(1) : p.act === 'speed' ? 'куплю на ускорение ' + n(p.qty) + ' до ' + p.bid.toFixed(1) + ' (ждать ' + p.waitDays.toFixed(1) + ' сут, ожидание стоит ' + n(p.waitCost) + ')' : p.want > 0 && p.waitCost != null ? 'ждём ' + n(p.want) + ' (' + p.waitDays.toFixed(1) + ' сут; покупка ' + n(p.want * p.bid) + ' дороже ожидания ' + n(p.waitCost) + ' или денег нет)' : p.act === 'buy' ? 'куплю ' + n(p.qty) + (p.want > p.qty + 0.5 ? ' из ' + n(p.want) : '') + ' до ' + p.bid.toFixed(1) + ' (' + p.queue + ')' : '—'));
      if (p.act !== 'hold') (market[k] = market[k] || { sell: [], buy: [] })[p.act === 'speed' ? 'buy' : p.act].push({ i, price: p.act === 'sell' ? p.ask : p.bid, qty: p.qty }); }
  }
  if (day) {
    const x2 = day[day.length - 1].detail || {}, G2 = x2.ledger || {};
    console.log('  сверка за сутки (прогноз → факт, неучтено):');
    for (const k in G.raw) { const r = G.raw[k], f = ((G2.raw || {})[k] || {}).stock - r.stock;
      if (isFinite(f)) console.log('    ' + k.padEnd(10) + String(n(r.net)).padStart(9) + ' → ' + String(n(f)).padStart(9) + ' · ' + n(f - r.net)); }
    console.log('    крипта     ' + String(n(C.net)).padStart(9) + ' → ' + String(n((x2.crypto || 0) - (x.crypto || 0))).padStart(9));
  }
}

// СВОДКА ТЕНЕВОЙ БИРЖИ: кто что продал бы и купил; сделка возможна, если лучшая покупка ≥ лучшей продажи — по средней.
if (Object.keys(market).length) {
  console.log('\n== теневая биржа (сделок нет, только оценки) ==');
  for (const k in market) { const M = market[k];
    M.sell.sort((a, b) => a.price - b.price); M.buy.sort((a, b) => b.price - a.price);
    const sq = M.sell.reduce((a, x) => a + x.qty, 0), bq = M.buy.reduce((a, x) => a + x.qty, 0);
    const s0 = M.sell[0], b0 = M.buy[0];
    console.log('  ' + k.padEnd(10) + ' продают ' + M.sell.length + ' (' + n(sq) + (s0 ? ', от ' + s0.price.toFixed(1) : '') + ')'
      + ' · покупают ' + M.buy.length + ' (' + n(bq) + (b0 ? ', до ' + b0.price.toFixed(1) : '') + ')'
      + (s0 && b0 && b0.price >= s0.price ? ' · сделка #' + s0.i + '→#' + b0.i + ' по ' + ((s0.price + b0.price) / 2).toFixed(1) : '')); }
}
