// ОБЩАЯ БИРЖА ТОРГОВЫХ СТАНЦИЙ ДЛЯ ИГРОКА (слово пользователя 2026-12-23: «не видел общей биржи с лотами, чтоб можно было купить»): один
// блок на экран планеты (раздел «Биржа») и экран корабля, виден на торговой станции. Склад лотов один на все станции. Расчётов нет:
// лоты и их порядок — Npc.openLots, сделка — Npc.exBuy (та же, что у торговцев и колоний): дешёвые лоты первыми, цена лота + комиссия.
// Свои лоты (слово пользователя 2026-12-23: «дать возможность самому выставлять лоты») — Npc.exList по цене Npc.lotPrice (своя средняя,
// усреднённая с биржей), возврат непроданного — Npc.exTake за комиссию; деньги приходят, когда лот выкупят.
const ExchangeUI = (() => {
  const n0 = v => Math.round(v).toLocaleString('ru'), esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pr = v => v < 10 ? (Math.round(v * 100) / 100).toLocaleString('ru') : n0(v);
  const resName = k => (RAW_ALL.find(r => r.key === k) || {}).name || (FUEL[k] || {}).name || Colony.compName(k.slice(0, -1), +k.slice(-1));
  const hold = k => k === 'food1' ? 'food' : k;                      // паёк корабля — та же пища 1 ур.
  const purse = World.purse();
  const trader = (s, p) => World.traderList().find(t => t.station && t.station.star === s && t.station.planet === p)
    || (World.pirateList ? World.pirateList() : []).find(x => x.star === s && x.planet === p && !(x.ship && x.ship.dead)) || null;   // пиратская станция — та же общая биржа
  const resVal = k => RESOURCE_VALUE[k] != null ? RESOURCE_VALUE[k] : compValue(k.slice(0, -1), +k.slice(-1)) || 0;
  const isGood = k => RAW_ALL.some(r => r.key === k) || /^(energy|food|struct|compute|equip|weapon)[123]$/.test(k);
  const lotKey = c => c === 'food' ? 'food1' : c;
  // своя цена за штуку: по чём куплено; не куплено — базовая ценность
  const myPrice = (ship, c) => { const P = (ship.paid || {})[c]; return Npc.lotPrice(lotKey(c), P && P.v > 0 ? P.v : resVal(lotKey(c))); };
  // сколько можно выставить: пищу экипажу на сутки оставляем — выставив весь паёк, корабль встал бы в SOS
  const haveOf = (ship, c) => Math.max(0, Math.floor(((ship.cargo || {})[c] || 0) - (c === 'food' ? (Ship.crew(ship) + (ship.pax || 0)) * COL.FOOD_PER_POP * COL.DAY_TICKS : 0)));
  // всплывающие цифры сделки (js/gain-pop.js): что ушло и пришло; не прошла — карточка с причиной
  const pop = (title, rows) => { if (typeof GainPop !== 'undefined') GainPop.show(title, rows); };
  const fail = m => { if (typeof GainPop !== 'undefined') GainPop.show(m, [], true); return m; };
  const typed = {}, open = new Set();                                 // введённое и раскрытое: раздел перерисовывается каждую секунду
  let atNow = null;                                                  // станция, с которой смотрят: её половина комиссии (Npc.feeAt)
  const unit = L => Npc.lotUnit(L, atNow), feeText = () => 'комиссия станции лота и этой станции: по ' + Math.round(Npc.EX.FEE * 50) + ' %, у пиратской — ' + Math.round(Npc.EX.FEE * 100) + ' %';
  // n штук дешёвыми лотами: сколько выйдет и во что обойдётся
  const quote = (lots, n, cash) => { let left = Math.floor(n), got = 0, sum = 0;
    for (const { L, q } of lots) { const m = Math.floor(Math.min(left, q, (cash - sum) / unit(L))); if (!(m >= 1)) break; got += m; sum += m * unit(L); left -= m; if (!(left >= 1)) break; }
    return { got, sum }; };
  const seller = L => { const o = String(L.owner); if (o === Colony.me()) return 'ваш лот'; if (Colony.isHuman(o)) return 'игрок ' + ((World.playerName && World.playerName(o)) || o.slice(7)); if (o === 'bank') return 'банк биржи';
    if (o.startsWith('npc:')) return 'колония ' + World.npcTitle(o); return 'торговец'; };
  const room = (tbl, ship) => Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship));
  const can = (tbl, ship, k, lots) => Math.floor(Math.min(lots.reduce((a, x) => a + x.q, 0), room(tbl, ship) / Math.max(1e-9, Colony.volOf(k))));
  function html(tbl, ship, star, planet) {
    if (typeof Npc === 'undefined' || !trader(star, planet)) return '';
    const here = ship.landed && ship.star === star && ship.planet === planet, cash = purse.get(), at = trader(star, planet).id, see = Npc.lotSight(at); atNow = at;
    const keys = [...new Set(Npc.exLots().filter(L => L.qty >= 1 && see(L)).map(L => L.key))];
    const rows = keys.map(k => ({ k, lots: Npc.openLots(k, Colony.me(), 0, at) })).filter(x => x.lots.length)
      .sort((a, b) => RAW_ALL.some(r => r.key === b.k) - RAW_ALL.some(r => r.key === a.k) || resName(a.k).localeCompare(resName(b.k), 'ru'));
    return '<div class="ex-box"><div class="ex-h">Общая биржа станций <button class="ex-all" data-ex="all" data-id="' + esc(at) + '">Все лоты</button></div>' +
      `<div class="note">Лоты торговых станций и ближайших к этой станции звёзд. В цене уже есть ${feeText()}. Первыми берутся дешёвые лоты.` +
      (here ? '' : ' Чтобы купить, посадите сюда активный корабль.') + '</div>' +
      (rows.map(({ k, lots }) => {
        const all = lots.reduce((a, x) => a + x.q, 0), lo = unit(lots[0].L), hi = unit(lots[lots.length - 1].L), max = can(tbl, ship, k, lots), top = quote(lots, max, cash).got;
        const v = typed[k] != null ? typed[k] : '', Q = quote(lots, Math.min(+v || 0, max), cash), on = open.has(k);
        return `<div class="ex-row"><button class="ex-more" data-ex="open" data-id="${esc(k)}" aria-expanded="${on}"><b>${esc(resName(k))}</b><span>${n0(all)} шт. · ${pr(lo)}${hi > lo * 1.005 ? '–' + pr(hi) : ''} за штуку · лотов ${lots.length}</span></button>` +
          `<input type="number" min="0" step="1" inputmode="numeric" aria-label="Сколько купить: ${esc(resName(k))}" value="${esc(v)}" placeholder="0" data-exq="${esc(k)}">` +
          `<button data-ex="buy" data-id="${esc(k)}" ${here && top >= 1 ? '' : 'disabled'}>Купить</button>` +
          `<small data-exs="${esc(k)}">${sumText(Q, Math.floor(+v || 0), top, cash, lo, max)}</small></div>` +
          (on ? '<div class="ex-lots">' + lots.map(({ L, q }) => `<div><span>${esc(seller(L))} · ${esc(stName(L))}</span><span>${n0(q)} шт.</span><span>по ${pr(unit(L))}</span></div>`).join('') + '</div>' : '');
      }).join('') || '<div class="note">Сейчас лотов нет.</div>') + mineHtml(tbl, ship, here, at) + '</div>';
  }
  function mineHtml(tbl, ship, here, at) {
    const goods = Object.keys(ship.cargo || {}).filter(c => isGood(lotKey(c)) && haveOf(ship, c) >= 1), mine = {};
    for (const L of Npc.exLots()) if (L.owner === Colony.me() && L.qty >= 1) { const m = mine[L.key] = mine[L.key] || { n: 0, v: 0, f: 0 }; m.f = (m.f * m.n + L.price * Npc.feeOf(L, at) * L.qty) / (m.n + L.qty); m.v = (m.v * m.n + L.price * L.qty) / (m.n + L.qty); m.n += L.qty; }
    let h = '<div class="ex-h">Выставить из трюма</div><div class="note">Сколько и по какой цене за штуку (покупатель доплатит комиссию сверху). Цена по умолчанию — ваша цена покупки, усреднённая с ценой на бирже; лучшая на бирже — для сравнения. Деньги придут, когда лот выкупят. Место на станции лот не занимает.</div>';
    h += goods.map(c => { const n = haveOf(ship, c), v = typed['s:' + c] != null ? typed['s:' + c] : n, def = myPrice(ship, c), pv = typed['p:' + c] != null ? typed['p:' + c] : '';
      const best = Npc.openLots(lotKey(c), Colony.me(), 0, at)[0];
      return `<div class="ex-row ex-row4"><div class="ex-more"><b>${esc(resName(lotKey(c)))}</b><span>в трюме ${n0(n)} · по умолчанию ${pr(def)}${best ? ' · дешевле всех на бирже ' + pr(best.L.price) : ' · на бирже лотов нет'}</span></div>` +
        `<input type="number" min="0" step="1" inputmode="numeric" aria-label="Сколько выставить: ${esc(resName(lotKey(c)))}" title="сколько" value="${esc(v)}" data-exq="s:${esc(c)}">` +
        `<input type="number" min="0" step="any" inputmode="decimal" aria-label="Цена за штуку: ${esc(resName(lotKey(c)))}" title="цена за штуку (пусто — по умолчанию)" placeholder="${esc(pr(def))}" value="${esc(pv)}" data-exq="p:${esc(c)}">` +
        `<button data-ex="sell" data-id="${esc(c)}" ${here ? '' : 'disabled'}>Выставить</button></div>`; }).join('') || '<div class="note">В трюме нечего выставить.</div>';
    const keys = Object.keys(mine);
    if (keys.length) h += '<div class="ex-h">Ваши лоты</div>' + keys.map(k => { const m = mine[k], fee = m.f, n = Math.floor(Math.min(m.n, room(tbl, ship) / Math.max(1e-9, Colony.volOf(k)), purse.get() / fee));
      return `<div class="ex-row"><div class="ex-more"><b>${esc(resName(k))}</b><span>${n0(m.n)} шт. по ${pr(m.v)} · вернуть — ${pr(fee)} за штуку</span></div>` +
        `<input type="number" min="0" step="1" inputmode="numeric" aria-label="Сколько вернуть: ${esc(resName(k))}" value="${esc(typed['m:' + k] != null ? typed['m:' + k] : Math.max(0, n))}" data-exq="m:${esc(k)}">` +
        `<button data-ex="back" data-id="${esc(k)}" ${here && n >= 1 ? '' : 'disabled'}>Вернуть</button></div>`; }).join('');
    return h;
  }
  // ВСЕ ЛОТЫ БИРЖИ (слово пользователя 2026-12-31: «нужна кнопка увидеть все лоты»): попап — каждый товар, продавец, станция, штук, цена с комиссией;
  // дешёвые первыми. Только показывает — купить из строки товара на бирже.
  const stName = L => { const T = World.traderList().find(t => t.id === L.st), PB = !T && World.pirateList ? World.pirateList().find(p => p.id === L.st) : null, g = T && T.station ? World.galaxy().stars[T.station.star] : PB ? World.galaxy().stars[PB.star] : null; return g ? (PB ? 'пираты у ' : 'у ') + g.name : 'станция'; };
  function showAll(at) {
    const old = document.getElementById('exall'); if (old) old.remove();
    atNow = at; const see = Npc.lotSight(at), by = {}; let nAll = 0; for (const L of Npc.exLots()) if (L.qty >= 1 && see(L) && ++nAll) (by[L.key] = by[L.key] || []).push(L);
    const keys = Object.keys(by).sort((a, b) => RAW_ALL.some(r => r.key === b) - RAW_ALL.some(r => r.key === a) || resName(a).localeCompare(resName(b), 'ru'));
    const box = document.createElement('div'); box.id = 'exall';
    box.innerHTML = '<div class="xa-win"><button class="xa-x" title="Закрыть (Esc)">✕</button><h4>Лоты биржи · ' + n0(nAll) + '</h4>' +
      '<div class="note">Торговые станции и ближайшие звёзды. В цене уже есть ' + feeText() + '. Купить — строкой товара на бирже торговой станции.</div>' +
      (keys.map(k => '<div class="xa-h">' + esc(resName(k)) + ' · ' + n0(by[k].reduce((a, L) => a + L.qty, 0)) + ' шт.</div>' +
        by[k].sort((a, b) => unit(a) - unit(b)).map(L => '<div class="xa-r"><span>' + esc(seller(L)) + ' · ' + esc(stName(L)) + '</span><span>' + n0(L.qty) + ' шт.</span><span>по ' + pr(unit(L)) + '</span></div>').join('')).join('')
        || '<div class="note">Лотов нет.</div>') + '</div>';
    const close = () => { box.remove(); removeEventListener('keydown', key, true); }, key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    box.addEventListener('click', e => { if (e.target === box || e.target.closest('.xa-x')) close(); });
    addEventListener('keydown', key, true); document.body.appendChild(box);
  }
  // want — сколько игрок ввёл: берётся меньше, если не хватило лотов, места или крипты
  const sumText = (Q, want, top, cash, lo, max) => Q.got >= 1 ? `${n0(Q.got)} шт. за ${n0(Q.sum)} крипты, в среднем по ${pr(Q.sum / Q.got)}` + (want > Q.got ? `. Больше ${n0(top)} взять нельзя` : '') : top >= 1 ? 'Можно взять до ' + n0(top) + ' шт.' : max < 1 ? 'Нет места в трюме' : cash < lo ? 'Не хватает крипты' : '';
  // Ввод количества: сумма пересчитывается сразу. ctx — { tbl, ship } экрана.
  function bind(ctx) {
    document.addEventListener('input', e => { const k = e.target.dataset && e.target.dataset.exq; if (!k) return; typed[k] = e.target.value; if (/^[smp]:/.test(k)) return;
      const c = ctx(), el = e.target.parentNode.querySelector('[data-exs]'); if (!c.tbl || !c.ship || !el) return;
      const T = trader(c.ship.star, c.ship.planet), lots = Npc.openLots(k, Colony.me(), 0, T ? T.id : null); if (!lots.length) return; const max = can(c.tbl, c.ship, k, lots), cash = purse.get();
      el.textContent = sumText(quote(lots, Math.min(+typed[k] || 0, max), cash), Math.floor(+typed[k] || 0), quote(lots, max, cash).got, cash, unit(lots[0].L), max); });
  }
  // Щелчок по кнопке блока: текст сообщения ('' — только раскрыть список лотов)
  function click(b, tbl, ship) {
    const k = b.dataset.id;
    if (b.dataset.ex === 'open') { open.has(k) ? open.delete(k) : open.add(k); return ''; }
    if (b.dataset.ex === 'all') { showAll(/^\d+$/.test(k) ? +k : k); return ''; }
    const T = ship.landed && trader(ship.star, ship.planet); if (!T) return 'Купить можно только на торговой станции';
    const inp = b.parentNode.querySelector('[data-exq]'), ask = Math.max(0, Math.floor(+(inp && inp.value) || 0));
    if (b.dataset.ex === 'sell') {
      const n = Math.min(ask, haveOf(ship, k)); if (!(n >= 1)) return fail('Не вышло: укажите количество');
      const P = (ship.paid || {})[k], had = (ship.cargo || {})[k] || 0, pi = b.parentNode.querySelector('[data-exq^="p:"]'), own = pi && +pi.value > 0 ? +pi.value : 0;
      const L = Npc.exShipSell(ship, Colony.me(), T.id, k, lotKey(k), n, P && P.v > 0 ? P.v : resVal(lotKey(k)), Npc.exch().now || Date.now(), own || undefined);
      if (!L) return fail('Не вышло: у товара нет цены');
      delete typed['s:' + k]; delete typed['p:' + k];
      pop('Выставлено на биржу', [{ name: resName(lotKey(k)), was: had, d: -n }]);
      return 'Выставлено: ' + resName(lotKey(k)) + ', ' + n0(n) + ' шт. по ' + pr(L.price);
    }
    if (b.dataset.ex === 'back') {
      const n = Math.min(ask, Math.floor(room(tbl, ship) / Math.max(1e-9, Colony.volOf(k)))), w = purse.get(), had = (ship.cargo || {})[hold(k)] || 0;
      const got = n >= 1 ? Npc.exShipBack(ship, Colony.me(), purse, T.id, k, hold(k), n) : 0;
      if (!got) return fail('Не вышло: нет места в трюме или крипты на комиссию');
      delete typed['m:' + k];
      pop('Возвращено с биржи', [{ name: resName(k), was: had, d: got }, { name: 'Крипта', was: w, d: purse.get() - w }]);
      return 'Возвращено: ' + resName(k) + ', ' + n0(got) + ' шт., комиссия ' + n0(w - purse.get());
    }
    const lots = Npc.openLots(k, Colony.me(), 0, T.id), el = inp, n = Math.min(Math.floor(+(el && el.value) || 0), can(tbl, ship, k, lots));
    if (!(n >= 1)) return fail('Не вышло: ' + (lots.length ? 'нет места в трюме или не указано количество' : 'лоты уже раскупили'));
    const w0 = purse.get(), had = (ship.cargo || {})[hold(k)] || 0, r = Npc.exShipBuy(ship, Colony.me(), purse, T.id, k, hold(k), n);
    if (!(r && r.qty >= 1)) return fail('Не вышло: не хватает крипты');
    delete typed[k];
    pop('Куплено на бирже', [{ name: resName(k), was: had, d: r.qty }, { name: 'Крипта', was: w0, d: -r.sum }]);
    return 'Куплено на бирже: ' + resName(k) + ', ' + n0(r.qty) + ' шт. за ' + n0(r.sum) + ' крипты, в среднем по ' + pr(r.sum / r.qty);
  }
  return { html, click, bind };
})();
