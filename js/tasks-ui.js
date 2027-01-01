// ЗАДАНИЯ БАНКА НА МЕСТЕ (слово пользователя 2026-12-18: «где его можно увидеть и выполнить или взять»): один блок на экран планеты
// (раздел «Задания») и экран корабля. Показывает то, что можно сделать ЗДЕСЬ: колония — её задание и сдача груза банка; торговая
// станция — первый этап, задания биржи и груз второго этапа под залог. Расчётов нет: Npc.taskList, Colony.trade, Npc.stagePick/stageDrop.
const TasksUI = (() => {
  const n0 = v => Math.round(v).toLocaleString('ru'), esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const resName = k => k === 'food' ? 'Пища' : (RAW_ALL.find(r => r.key === k) || {}).name || (FUEL[k] || {}).name || Colony.compName(k.slice(0, -1), +k.slice(-1));
  const hold = k => k === 'food1' ? 'food' : k;                      // паёк корабля — та же пища 1 ур.
  // своя пища экипажу: сутки оставляем на борту — сдав весь паёк, корабль встал бы в SOS
  const haveOf = (ship, k) => Math.max(0, Math.floor(((ship.cargo || {})[hold(k)] || 0) - (hold(k) === 'food' ? (Ship.crew(ship) + (ship.pax || 0)) * COL.FOOD_PER_POP * COL.DAY_TICKS : 0)));
  const purse = { get: () => World.crypto || 0, set: v => { World.crypto = v; } };
  const bodyName = (s, p) => { const st = World.galaxy().stars[s], b = st && sysBody(generateSystem(st), p); return b ? b.name : st ? st.name : '—'; };
  const kpcN = (a, b) => { const g = World.galaxy().stars; return Math.hypot(g[a].x - g[b].x, g[a].y - g[b].y); };
  const kpc = (a, b) => kpcN(a, b).toFixed(2).replace('.', ',') + ' кпк';
  const pirateCol = (s, p) => { const P = (World.pirateList ? World.pirateList() : []).find(x => x.star === s && x.planet === p && !(x.ship && x.ship.dead)); return P ? Npc.Free.baseCol(P) : null; };
  const npcCol = (s, p) => (World.npcList().find(e => e.star === s && e.planet === p) || {}).col || pirateCol(s, p) || (typeof Core !== 'undefined' ? Core.colonyAt(s, p) : null);
  const station = (s, p) => { const T = World.traderList().find(t => t.station && t.station.star === s && t.station.planet === p); return T ? (Npc.stationPurse ? Npc.stationPurse(T) : T.station) : null; };   // кошелёк станции — торговца
  const row = (head, sub, btn) => `<div class="task-row"><div><b>${head}</b><span>${sub}</span></div>${btn || ''}</div>`;
  function html(ship, star, planet) {
    if (typeof Npc === 'undefined') return '';
    const here = ship.landed && ship.star === star && ship.planet === planet, b = ship.bankBox, S = station(star, planet), out = [], C = ship.cargo || {};
    const btn = (act, id, text, ok) => `<button data-task="${act}" data-id="${esc(id)}" ${ok && here ? '' : 'disabled'}>${text}</button>`;
    const wait = (obj, id) => { const ms = Npc.slotLeft(Colony.me(), obj, id); return ms > 0 ? Math.ceil(ms / 60000) : 0; }, W = m => 'Через ' + m + ' мин';   // одно задание одной колонии за 30 минут
    // РОЗЫСК И ОХРАНА — У ВЫДАВШЕЙ КОЛОНИИ (js/law.js: задание помнит колонию m.col и её звезду m.star; слово пользователя 2027-01-01: «они должны выдаваться
    // на колониях»): задания этой колонии NPC, взять — Law.take активным кораблём, отказаться — Law.drop
    if (typeof Law !== 'undefined' && World.law) { const e = World.npcList().find(x => x.col && x.star === star && x.planet === planet);
      if (e) { const who = Colony.colOwner(e.col), me = World.me(), L = World.law().missions.filter(m => !m.res && m.col === who), G = World.galaxy().stars;
        for (const m of L) { const kill = m.kind === 'kill', pay = kill ? m.price : Law.shipPrice ? Math.round(Law.shipPrice(ship.design) * (Law.GUARD_K || 0.005)) : 0;
          out.push(row(kill ? 'Розыск: уничтожить ' + esc(m.target.name) : 'Охрана системы ' + esc((G[m.star] || {}).name || ''),
            (kill ? esc(m.target.design || '') + ' · ' : 'В системе есть пираты · 30 минут без сбитых и повторных грабежей · ') + 'награда банка ' + n0(pay || 0) + (m.by && m.by !== me ? ' · взято другим' : ''),
            m.by === me ? `<button data-task="lawdrop" data-id="${m.id}">Отказаться</button>` : m.by ? '' : `<button data-task="lawtake" data-id="${m.id}">Взять</button>`)); } } }
    // ЗАДАНИЯ НА РЕЙД МЁРТВЫХ СТАНЦИЙ (Npc.raidOffers): взять — код маяка и метка цели; сдать трофей этой станции — награда от банка
    if (Npc.raidOffers) { const O = Npc.raidOffers(star, planet);
      if (O.place) { const mine = World.raids().filter(r => r.from.key === O.place.key), rel = ship.relics || [];
        if (O.why) out.push(row('Рейды на мёртвые станции', esc(O.why)));
        for (const o of O.list) out.push(row(`Рейд: ${esc(o.name)} · уровень ${o.level}`, `${o.kpc.toFixed(2).replace('.', ',')} кпк. Привезти трофей со склада станции — награда банка ${n0(o.reward)}.`,
          o.taken ? '<button disabled>Взято</button>' : `<button data-task="raidtake" data-id="${o.id}">Взять</button>`));
        for (const r of mine) { const has = rel.some(x => x.star === r.id && (x.gen || 0) === (r.gen || 0));
          out.push(row(`Взято: рейд на ${esc(r.name)}`, has ? 'Трофей на борту — сдайте его здесь.' : 'Трофея на борту нет: он на складе станции (палуба 0).', btn('raidgive', r.id, 'Сдать трофей', has))); } } }
    if ((ship.relics || []).length) out.push(row('Трофеи на борту', (ship.relics || []).map(x => esc(x.name) + ' — ' + esc((World.galaxy().stars[x.star] || {}).name || '')).join(', ')));
    if (b) out.push(row(`На борту груз банка: ${esc(resName(b.k))}, ${n0(b.n)} шт.`, `Везти: ${esc(bodyName(b.star, b.planet))} · ${kpc(star, b.star)}. Оплата ${n0(b.n * b.pay)}, залог вернётся: ${n0(b.n * (b.dep || 0))}`,
      b.star === star && b.planet === planet ? btn('drop', 'box', 'Сдать груз', true) : (b.haul ? b.haul.from.star === star && b.haul.from.planet === planet : S) ? btn('back', 'box', 'Вернуть груз', true) : ''));
    for (const T of Npc.taskList()) {
      const have = haveOf(ship, T.key);
      const give = (left, price, why, w) => { if (left >= 1) out.push(row(`${esc(resName(T.key))}: привезти ${n0(left)}`, `По ${n0(price)} за штуку, всего ${n0(left * price)}. В трюме ${n0(have)}. ${esc(why)}`,
        btn('give', T.key, w ? W(w) : have >= 1 ? 'Сдать ' + n0(Math.min(have, left)) : 'Сдать', have >= 1 && !w))); };
      // груз лежит здесь — здесь и задание (станция груза банка или вахта забора)
      if (T.leg2) { if (T.at[0] && T.at[0].star === star && T.at[0].planet === planet) { const w = T.haul ? 0 : wait(T.star + ':' + T.planet), can = Math.min(T.left, T.dep > 0 ? purse.get() / T.dep : T.left);
        out.push(row(`${esc(resName(T.key))}: довезти ${n0(T.left)} в ${esc(bodyName(T.star, T.planet))}`, `${kpc(star, T.star)}. Оплата ${n0(T.left * T.price)}${T.trip ? ' + за дорогу ' + n0(T.trip) : ''}, залог ${n0(T.left * T.dep)} — вернётся при сдаче${T.haul ? '. ' + esc(T.why) : ''}`,
          btn('pick', T.leg2, w ? W(w) : 'Взять под залог', can >= 1 && !b && !w))); } }
      else if (T.ex) { if (S) give(T.left, T.price, 'Задание биржи: ' + T.why, wait('ex', 'e' + T.t0)); }
      else if (T.ptask) { if (T.star === star && T.planet === planet && T.owner !== Colony.me()) give(T.left, T.price, T.pirate ? 'Зачем: ' + T.why + '. Платит банк, берут всех' : 'Задание игрока: награда из его кошелька', 0); }
      else if (T.star === star && T.planet === planet) give(T.left - T.way, T.price, 'Зачем: ' + T.why + (T.way >= 1 ? '. Ещё ' + n0(T.way) + ' уже в пути' : ''), wait(star + ':' + planet, 'd' + T.id));
    }
    // первый этап: по товару, как принимает станция (одна строка на товар)
    if (S) for (const G of Npc.stageKeys(null, Colony.me())) { const have = haveOf(ship, G.k), mine = S.bankTask && S.bankTask.k === G.k ? S.bankTask.left : 0, left = G.left - mine; if (!(left >= 1)) continue;   // свой заказ станции — строкой выше
      out.push(row(`${esc(resName(G.k))}: привезти сюда ${n0(left)}`, `Для колоний и других станций, по ${n0(G.price)} за штуку. В трюме ${n0(have)}`, btn('give', G.k, have >= 1 ? 'Сдать ' + n0(Math.min(have, left)) : 'Сдать', have >= 1))); }
    // СВОЯ КОЛОНИЯ — СВОИ ЗАДАНИЯ (Colony.taskPost / taskCancel): что привезти, сколько, награда за штуку из вашего кошелька при сдаче
    const own = World.colony && World.colony(star, planet);
    if (own && Colony.isPlayerCol(own)) {
      for (const T of own.ptasks || []) out.push(row(`Ваше задание: ${esc(resName(T.k))} — привезти ${n0(T.left)} из ${n0(T.qty)}`, `Награда ${n0(T.price)} за штуку, всего ${n0(T.left * T.price)}`,
        `<button data-task="tcancel" data-id="${T.id}" data-star="${star}" data-planet="${planet}">Снять</button>`));
      const opts = RAW_ALL.map(r => r.key).concat(COMPONENTS.flatMap(c => [1, 2, 3].map(t => c.key + t))).map(k => `<option value="${k}">${esc(resName(k))}</option>`).join('');
      out.push(`<div class="task-row task-post"><div><b>Новое задание вашей колонии</b><span>Привезут торговцы NPC и другие игроки; награда — из вашего кошелька при сдаче</span>` +
        `<div class="task-form"><select id="pt-k">${opts}</select><input id="pt-n" type="number" min="1" step="1" placeholder="сколько"><input id="pt-p" type="number" min="1" step="1" placeholder="награда за шт."></div></div>` +
        `<button data-task="tpost" data-id="new" data-star="${star}" data-planet="${planet}">Разместить</button></div>`);
    }
    const place = S || npcCol(star, planet);
    return `<div class="task-box">${out.join('') || '<div class="note">' + (place ? 'Здесь сейчас заданий нет.' : 'Задания выдают колонии NPC, торговые и пиратские станции.') + '</div>'}` +
      (!here && out.length ? '<div class="note">Чтобы сдать или взять груз, посадите сюда активный корабль.</div>' : '') +
      `<div class="note">Платит банк игры (пиратская станция — сама), можно частями. У одной колонии — одно задание за 30 минут, у других можно сразу. Все задания — кнопка «Задания» на <a href="${World.galaxyUrl()}">карте галактики</a>.</div></div>`;
  }
  // ВСПЛЫВАЮЩИЕ ЦИФРЫ ЗАДАНИЯ (слово пользователя 2026-12-25: «когда сдаются ресурсы на задания, так же как и при покупке на бирже,
  // нужно отображение списания ресурса и получения награды»): до и после действия сравниваем трюм, груз задания (bankBox) и кошелёк —
  // что ушло и что пришло, карточкой GainPop (js/gain-pop.js), как у сделки.
  const nm = k => { const r = (typeof RAW_ALL !== 'undefined' ? RAW_ALL : []).find(x => x.key === k); if (r) return r.name; if (k === 'food') return 'Пища';
    return (/^[a-z]+[123]$/.test(k) && Colony.compName ? Colony.compName(k.slice(0, -1), +k.slice(-1)) : '') || k; };
  const snap = ship => ({ cargo: Object.assign({}, ship.cargo || {}), box: ship.bankBox ? { k: ship.bankBox.k || ship.bankBox.key, n: ship.bankBox.n || 0 } : null, cash: World.crypto || 0 });
  function popDiff(title, a, ship) {
    if (typeof GainPop === 'undefined') return;
    const b = snap(ship), rows = [], keys = new Set(Object.keys(a.cargo).concat(Object.keys(b.cargo)));
    for (const k of keys) { const d = (b.cargo[k] || 0) - (a.cargo[k] || 0); if (Math.abs(d) >= 1) rows.push({ name: nm(k), was: a.cargo[k] || 0, d }); }
    const bn = (b.box && b.box.n) || 0, an = (a.box && a.box.n) || 0, bk = (b.box || a.box || {}).k;
    if (Math.abs(bn - an) >= 1) rows.push({ name: 'Груз задания' + (bk ? ': ' + nm(bk) : ''), was: an, d: bn - an });
    if (Math.abs(b.cash - a.cash) >= 1) rows.push({ name: 'Крипта', was: a.cash, d: b.cash - a.cash });
    if (rows.length) GainPop.show(title, rows); else GainPop.show(title, [], true);
  }
  // Щелчок по кнопке блока: возвращает текст для сообщения (и показывает карточку изменений)
  function click(b, tbl, ship, surf) {
    const a = snap(ship), msg = click0(b, tbl, ship, surf);
    popDiff(msg, a, ship);
    return msg;
  }
  function click0(b, tbl, ship, surf) {
    const act = b.dataset.task, id = b.dataset.id;
    if (act === 'lawtake' || act === 'lawdrop') { const r = act === 'lawtake' ? Law.take(+id, ship.id) : Law.drop(+id); return r ? r.err || r.ok || '' : ''; }
    if (act === 'raidtake') { const r = Npc.raidTake(ship.star, ship.planet, +id); return r.err ? 'Не вышло: ' + r.err : 'Задание взято: ' + r.o.name + ' — код маяка получен, цель отмечена на карте галактики'; }
    if (act === 'raidgive') { const r = Npc.raidGive(ship, ship.star, ship.planet); return r.err ? r.err : r.n ? 'Трофеев сдано: ' + r.n + ', награда банка ' + n0(r.sum) : 'Сдавать нечего'; }
    if (act === 'tpost' || act === 'tcancel') {   // свои задания — с экрана своей колонии, корабль не нужен
      const col = World.colony(+b.dataset.star, +b.dataset.planet); if (!col) return 'Колонии нет';
      if (act === 'tcancel') return Colony.taskCancel(col, +id) ? 'Задание снято' : 'Задание уже закрыто';
      const v = s => (document.getElementById(s) || {}).value, r = Colony.taskPost(col, v('pt-k'), v('pt-n'), v('pt-p'));
      return r.err ? 'Не вышло: ' + r.err : 'Задание размещено: ' + resName(r.k) + ', ' + n0(r.qty) + ' по ' + n0(r.price);
    }
    if (!ship.landed) return 'Корабль не на планете';
    const free = Ship.cargoFree(tbl, ship, Ship.stats(tbl, ship));
    if (act === 'pick') { const w = purse.get(), n = station(ship.star, ship.planet) || id.startsWith('h|') ? Npc.stagePick(ship, id, free, purse, 0, Colony.me()) : 0; return n ? 'Взято ' + n0(n) + ' шт., залог ' + n0(w - purse.get()) : 'Не вышло: нет места, денег на залог или колония сейчас не примет'; }
    if (act === 'back') { const d = (ship.bankBox || {}).n * ((ship.bankBox || {}).dep || 0); const H = (ship.bankBox || {}).haul; if (H ? !(H.from.star === ship.star && H.from.planet === ship.planet) : !station(ship.star, ship.planet)) return H ? 'Вернуть можно там, где взяли' : 'Вернуть можно на торговой станции'; Npc.stageBack(ship, purse); return 'Груз возвращён, залог ' + n0(d || 0) + ' на счёте'; }
    if (act === 'drop') { const r = Npc.stageDrop(ship, purse); return r.qty ? 'Сдано ' + n0(r.qty) + ' · оплата ' + n0(r.sum) + ', залог ' + n0(r.dep) : ship.bankBox ? 'На складе нет места — груз остался на борту' : 'Колония сейчас не принимает — груз вернулся банку, залог на счёте'; }
    const col = npcCol(ship.star, ship.planet) || station(ship.star, ship.planet), k = hold(id); if (!col) return 'Здесь это не принимают';
    const r = Colony.trade(col, surf, ship, k, haveOf(ship, k), 'sell', free);
    return r.err ? 'Не вышло: ' + r.err : 'Сдано ' + n0(r.qty) + ' · ' + n0(r.sum) + ' крипты';
  }
  return { html, click };
})();
