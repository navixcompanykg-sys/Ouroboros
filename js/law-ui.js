// ОКНА ЗАКОНА И РАЗБОЯ (js/law.js): требование пирата или патруля с ответами и часами, разговор с кораблём (выкуп, найм, сообщение), задания «уничтожить» и
// «охрана системы», нанятые корабли. Только показ и ввод — решает ядро (Law.*). Стоит на картах, экране планеты и корабля. LawUI.onAttack ставит экран системы:
// начать бой с предъявителем; на другом экране активный корабль переносит на экран системы — бой идёт там.
const LawUI = (() => {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const n0 = v => Math.round(v || 0).toLocaleString('ru'), star = i => (World.galaxy().stars[i] || {}).name || '—';
  const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const css = `#law-ask,#law-talk,#law-list{position:fixed;z-index:60;background:#10182b;border:1px solid #38507e;border-radius:10px;color:#e6eefc;font:14px/1.4 system-ui,sans-serif;padding:14px;box-shadow:0 8px 30px #000a;box-sizing:border-box}
#law-ask{left:50%;top:70px;transform:translateX(-50%);width:min(420px,calc(100vw - 20px));border-color:#c8503c}#law-talk,#law-list{left:50%;top:50%;transform:translate(-50%,-50%);width:min(460px,calc(100vw - 20px));max-height:80vh;overflow:auto}
.law-h{display:flex;justify-content:space-between;gap:10px;font-weight:600;font-size:15px;margin-bottom:6px}.law-t{font-variant-numeric:tabular-nums;color:#ffb39c}.law-b{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}
.law-b button,.law-row button,.law-x{min-height:40px;padding:6px 10px;border-radius:7px;border:1px solid #38507e;background:#1b2947;color:#e6eefc;font:inherit;cursor:pointer}.law-b button:disabled{opacity:.45;cursor:default}.law-b .bad{border-color:#c8503c;background:#43201c}.law-b .good{border-color:#3f8f5e;background:#183a28}
.law-n{color:#a9b8d6;font-size:13px}.law-x{min-height:0;width:34px;height:34px;padding:0}.law-row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-top:1px solid #24355a}.law-row>div span{display:block;color:#a9b8d6;font-size:13px}
#law-talk input{width:100%;box-sizing:border-box;min-height:40px;background:#0b1222;border:1px solid #38507e;border-radius:7px;color:inherit;font:inherit;padding:6px 10px;margin-top:10px}#law-talk textarea{width:100%}.law-out{min-height:20px;margin-top:8px;color:#ffd58a}
#law-btn{position:fixed;left:12px;bottom:108px;z-index:40;min-height:40px;padding:6px 12px;border-radius:8px;border:1px solid #38507e;background:#1b2947ee;color:#e6eefc;font:14px system-ui,sans-serif;cursor:pointer}#law-btn.on{border-color:#ffb35c}`;
  let box = null, cur = null, out = '', open = null, tried = 0, seenMsg = Date.now();
  const add = (id, h) => { const d = document.createElement('div'); d.id = id; d.innerHTML = h; document.body.appendChild(d); return d; };
  const note = (t, sec) => { if (typeof Notify !== 'undefined' && Notify.toast) Notify.toast(t, sec); else if (Core.emit) Core.emit('note', { text: t }); };
  // ---------- требование ----------
  function askHtml(a) {
    const left = a.until - Date.now(), x = World.fleet().find(s => s.id === a.toSid) || {}, cash = World.crypto || 0, law = a.kind === 'law', B = (act, text, cls, off) => `<button data-act="${act}" class="${cls || ''}"${off ? ' disabled' : ''}>${text}</button>`;
    const val = Npc.Free.goodsVal(x.cargo || {}) * 0.5;
    if (a.state === 'attack') return `<div class="law-h"><span>${esc(a.name)} атакует</span></div><div class="law-n">Бой за «${esc(x.name || x.design)}» — у звезды ${esc(star(a.star))}.</div>`;
    return `<div class="law-h"><span>${law ? 'Патруль требует ответа' : 'Требование пирата'}: ${esc(a.name)}</span><span class="law-t">${mmss(left)}</span></div>` +
      (law ? `<div>Корабль «${esc(x.name || x.design)}» разыскивается за разбой. Вернуть вдвойне и уплатить за награбленное: <b>${n0(a.D)}</b>, награбленное — за борт.</div>`
        : `<div>Кораблю «${esc(x.name || x.design)}»: ${a.D > 0 ? '<b>' + n0(a.D) + '</b> или ' : ''}половина трюма (≈ ${n0(val)}). Заплатите — сутки не тронет.</div>`) +
      `<div class="law-n">${a.state === 'flee' ? 'Вы уходите: сядьте на планету или станцию, пока часы идут.' : 'Не ответите до конца отсчёта — нападёт.'} У вас ${n0(cash)}.</div>` +
      '<div class="law-b">' + B('pay', 'Уплатить ' + n0(a.D), 'good', !(a.D > 0) || cash < a.D) + (law ? B('arrest', 'Сдаться: сутки на колонию') : B('drop', 'Выбросить половину трюма', '', !(val > 0))) +
      B('fight', 'Принять бой', 'bad') + B('flee', a.state === 'flee' ? 'Уходим…' : 'Бежать', '', a.state === 'flee') + '</div>' + (out ? `<div class="law-out">${esc(out)}</div>` : '') +
      (law && World.fleet().filter(s => !s.dead).length <= 1 ? '<div class="law-n">Корабль последний: сдача — поражение.</div>' : '');
  }
  function onAsk(e) {
    const b = e.target.closest('[data-act]'); if (!b || !cur) return; const r = Law.reply(cur.id, b.dataset.act) || {}; out = r.err || ''; if (r.ok) note(r.ok);
    if (r.over) { location.href = 'start.html'; return; } if (r.arrest) { location.href = 'planet.html?star=' + r.arrest.star + '&p=' + r.arrest.planet; return; } poll();
  }
  function attack(a) {   // бой начинает экран системы; на прочих экранах — туда, если корабль активный
    if (Date.now() - tried < 2000) return; tried = Date.now(); const act = World.active();
    if (LawUI.onAttack) { if (LawUI.onAttack(a)) Law.began(a.id); return; }
    if (act && act.id === a.toSid) location.href = World.systemUrl ? World.systemUrl(a.star) : 'system.html?star=' + a.star;
  }
  function poll() {
    if (typeof Law === 'undefined' || !World.law) return; const L = World.law(), me = World.me();
    const a = L.asks.filter(q => q.to === me && ['wait', 'flee', 'attack'].includes(q.state)).sort((x, y) => x.until - y.until)[0] || null;
    if (!a) { cur = null; out = ''; if (box) { box.remove(); box = null; } }
    else { if (!cur || cur.id !== a.id) out = ''; cur = a; if (!box) { box = add('law-ask', ''); box.addEventListener('click', onAsk); } const h = askHtml(a); if (box.innerHTML !== h) box.innerHTML = h; if (a.state === 'attack') attack(a); }
    for (const m of L.msgs) if (m.to === me && m.t > seenMsg) note('Сообщение — ' + m.name + ': ' + m.text, 60); if (L.msgs.length) seenMsg = Math.max(seenMsg, ...L.msgs.map(m => m.t));
    for (const m of L.missions) if (m.by === me && m.res && !done.has(m.id)) { done.add(m.id); note(m.res); }
    for (const q of L.asks) if (q.from === me && q.state === 'done' && q.res && !done.has('a' + q.id)) { done.add('a' + q.id); note('Ответ на требование: ' + q.res); }
    btn();
  }
  const done = new Set();
  // ---------- разговор ----------
  function talk(T) {
    close(); const s = World.active(), free = T.kind === 'free' ? World.freeList().find(b => 'free:' + b.id === T.owner) : null, pl = Colony.isHuman(T.owner), q = free && !free.hire ? Law.hireQuote(free) : 0; let res = '';
    const col = !pl && !free && /^npc:/.test(T.owner) && World.npcList().some(e => e.star === T.star);
    const d = open = add('law-talk', ''), draw = () => { const txt = d.querySelector('input') ? d.querySelector('input').value : '';
      d.innerHTML = `<div class="law-h"><span>Связь: ${esc(T.name)}</span><button class="law-x" data-t="x" aria-label="Закрыть">✕</button></div><div class="law-n">${esc(Law.who(T.owner))}${free && free.hire ? ' · нанят' + (free.hire.by === World.me() ? ' вами' : '') : ''}</div>` +
        '<div class="law-b">' + `<button data-t="demand" class="bad" title="10 % баланса, не больше 10 000, или половина груза; это разбой">Требовать выкуп</button>` +
        (free ? `<button data-t="hire" class="good"${free.hire || (World.crypto || 0) < q ? ' disabled' : ''}>Нанять на сутки${q ? ': ' + n0(q) : ''}</button>` : '') + (col ? '<button data-t="tribute" class="bad">Требовать дань с колонии</button>' : '') + '</div>' +
        (pl ? '<input maxlength="200" placeholder="Сообщение игроку"><div class="law-b"><button data-t="msg">Отправить</button></div>' : '') + `<div class="law-out">${esc(res)}</div><div class="law-n">Разбой видят патрули в радиусе радара: погоня, возврат вдвойне, арест.</div>`; if (d.querySelector('input')) d.querySelector('input').value = txt; };
    draw();
    d.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b) return; const a = b.dataset.t; if (a === 'x') return close(); let r = null;
      if (a === 'demand') r = Law.demand(s.id, T.owner, T.id); else if (a === 'hire') r = Law.hire(free.id, s.id); else if (a === 'tribute') r = Law.tribute(s.id); else if (a === 'msg') { r = Law.msg(T.owner, T.id, d.querySelector('input').value); if (r && r.ok) d.querySelector('input').value = ''; }
      res = r ? r.err || r.ok || '' : 'Нет ответа'; draw(); });
  }
  function close() { if (open) { open.remove(); open = null; } }
  // ---------- задания и нанятые ----------
  const missions = () => World.law().missions.filter(m => !m.res);
  function btn() {
    // ЗАДАНИЯ ВЫДАЮТ КОЛОНИИ (слово пользователя 2027-01-01: «почему задания здесь? они должны выдаваться на колониях»): взять — в разделе «Задания» колонии
    // (TasksUI), кнопка на экране — только свои взятые задания и нанятые корабли
    // ЖУРНАЛ ЗАДАНИЙ (слова пользователя 2027-01-01: «игроку нужен журнал заданий текущих»; «которые он взял»): розыск и охрана, рейды на мёртвые станции,
    // груз банка на борту кораблей флота, нанятые корабли — только взятое игроком
    const M = missions(), me = World.me(), mine = M.filter(m => m.by === me).length, H = Law.hired(me).length, RA = (World.raids ? World.raids() : []).length,
      BX = (World.fleet ? World.fleet() : []).filter(s => !s.dead && s.bankBox).length, PN = World.priceNotes ? World.priceNotes().length : 0, n = mine + RA + BX + PN; let b = document.getElementById('law-btn');
    if (!n && !H || !LawUI.button) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('button'); b.id = 'law-btn'; b.onclick = () => open && open.id === 'law-list' ? close() : list(); document.body.appendChild(b); }
    const t = 'Журнал заданий: ' + n + (H ? ' · нанято ' + H : ''); if (b.textContent !== t) b.textContent = t; b.classList.toggle('on', mine > 0);
  }
  // ЗАПИСАННЫЕ ЦЕНЫ (World.priceNotes, кнопка «Запомнить цены» на бирже): место, сколько прошло, что берут и дают, «Убрать»; хранятся сутки
  function priceNotesHtml(rn, body, now) {
    const L = World.priceNotes ? World.priceNotes() : []; if (!L.length) return '';
    const ago = t => { const m = Math.max(0, Math.round((now - t) / 60000)); return m < 60 ? m + ' мин назад' : Math.floor(m / 60) + ' ч ' + (m % 60) + ' мин назад'; };
    return '<div class="law-h" style="margin-top:8px"><span>Записанные снимки</span></div><div class="law-n">Цены бирж и задания мест — хранятся сутки.</div>' + L.map(N => {
      if (N.kind === 'tasks') return '<div class="law-row"><div><b>' + esc(N.name || '') + '</b><span>' + esc('система ' + star(N.star) + ' · ' + (N.planet >= 1000 ? 'станция ' : 'планета ') + body(N.star, N.planet)) + ' · ' + ago(N.t) + '</span>' +
        (N.lines || []).map(x => '<span>• ' + esc(x.head) + (x.sub ? ' — ' + esc(x.sub) : '') + '</span>').join('') + '</div><button data-t="ndrop" data-id="' + N.id + '">Убрать</button></div>';
      const buy = N.rows.filter(r => r.buyQty >= 1 && r.bid > 0).map(r => esc(rn(r.key)) + ' ' + n0(r.buyQty) + ' по ' + n0(Math.round(r.bid))).join(', ');
      const sell = N.rows.filter(r => r.sellQty >= 1 && r.ask > 0).map(r => esc(rn(r.key)) + ' ' + n0(r.sellQty) + ' по ' + n0(Math.round(r.ask))).join(', ');
      const place = 'система ' + star(N.star) + ' · ' + (N.planet >= 1000 ? 'станция ' : 'планета ') + body(N.star, N.planet);   // где снят: система, планета или станция
      return '<div class="law-row"><div><b>' + esc(N.name || '') + '</b><span>' + esc(place) + ' · ' + ago(N.t) + '</span>' +
        '<span>берёт: ' + (buy || '—') + '</span><span>даёт: ' + (sell || '—') + '</span></div><button data-t="ndrop" data-id="' + N.id + '">Убрать</button></div>'; }).join('');
  }
  function list() {
    close(); let res = ''; const d = open = add('law-list', ''), draw = () => { const me = World.me(), s = World.active(), G = World.galaxy().stars, far = m => s ? Math.hypot(G[m.star].x - G[s.star].x, G[m.star].y - G[s.star].y) : 0;
      const M = missions().filter(m => m.by === me).sort((a, b) => far(a) - far(b)), H = Law.hired(me), now = Date.now();   // только взятые: выдают колонии
      const RA = World.raids ? World.raids() : [], FL = (World.fleet ? World.fleet() : []).filter(x => !x.dead), BX = FL.filter(x => x.bankBox);
      const relic = r => FL.some(x => (x.relics || []).some(q => q.star === r.id && (q.gen || 0) === (r.gen || 0)));
      const rn = k => k === 'food' ? 'Пища (паёк)' : (typeof RAW_ALL !== 'undefined' && (RAW_ALL.find(x => x.key === k) || {}).name) || (/\d$/.test(k) && Colony.compName ? Colony.compName(k.slice(0, -1), +k.slice(-1)) : k);
      const body = (st, pl) => { try { const b = sysBody(systemOf(G[st]), pl); return b ? b.name : star(st); } catch (_) { return star(st); } };
      d.innerHTML = '<div class="law-h"><span>Журнал заданий</span><button class="law-x" data-t="x" aria-label="Закрыть">✕</button></div>' +
        (!M.length && !RA.length && !BX.length ? '<div class="law-n">Взятых заданий нет. Задания выдают колонии, торговые и пиратские станции — раздел «Задания» на экране планеты или станции.</div>' : '') +
        (RA.length ? '<div class="law-h" style="margin-top:8px"><span>Рейды на мёртвые станции</span></div>' + RA.map(r => `<div class="law-row"><div><b>${esc(r.name)} · уровень ${r.level}</b><span>Трофей со склада станции сдать: ${esc(r.from.name || '')} (${esc(star(r.from.star))}) · награда банка ${n0(r.reward)} · ${relic(r) ? 'трофей на борту' : 'трофея ещё нет'}</span></div><button data-t="rdrop" data-id="${r.id}" data-k="${esc(r.from.key)}">Отказаться</button></div>`).join('') : '') +
        (BX.length ? '<div class="law-h" style="margin-top:8px"><span>Груз банка на борту</span></div>' + BX.map(x => `<div class="law-row"><div><b>${esc(rn(x.bankBox.k))}: ${n0(x.bankBox.n)}</b><span>${esc(x.design)} #${x.id} · везти в ${esc(body(x.bankBox.star, x.bankBox.planet))} · оплата ${n0(x.bankBox.n * x.bankBox.pay)}${x.bankBox.dep ? ', залог ' + n0(x.bankBox.n * x.bankBox.dep) : ''}</span></div></div>`).join('') : '') +
        priceNotesHtml(rn, body, now) +
        (M.length ? '<div class="law-h" style="margin-top:8px"><span>Розыск и охрана</span></div><div class="law-n">Платит банк. На задание — 30 минут.</div>' : '') + M.map(m => {
        const kill = m.kind === 'kill', w = kill && Law.marked().has(m.target.sid) ? Law.find(m.target.owner, m.target.sid) : null, at = w ? star(w.ship.star) : star(m.star), pay = kill ? m.price : s ? Law.shipPrice(s.design) * 0.005 : 0;
        return `<div class="law-row"><div><b>${kill ? 'Уничтожить: ' + esc(m.target.name) : 'Охрана системы ' + esc(star(m.star))}</b><span>${kill ? esc(m.target.design) + ' · ' + (w ? 'сейчас ' : 'разбой у ') + esc(at) : 'Без сбитых кораблей, повторный грабёж — не больше одного'} · ${far(m).toFixed(2).replace('.', ',')} кпк</span><span>Награда ${n0(pay)}${m.by === me ? ' · осталось ' + mmss(m.until - now) : m.by ? ' · взято другим' : ''}</span></div>` +
          (m.by === me ? `<button data-t="drop" data-id="${m.id}">Отказаться</button>` : m.by ? '' : `<button data-t="take" data-id="${m.id}">Взять</button>`) + '</div>'; }).join('') +
        (H.length ? '<div class="law-h" style="margin-top:12px"><span>Нанятые корабли</span></div>' + H.map(h => { const b = World.freeList().find(x => x.ship === h || x.ship && x.ship.id === h.id);
          return `<div class="law-row"><div><b>${esc(Npc.Free.name(b))}</b><span>${esc(star(h.star))} · ${esc((h.task || {}).status || 'ждёт')} · найм ещё ${Math.ceil((b.hire.until - now) / 3600000)} ч</span></div>` + (h.task && h.task.kind === 'convoy' && s && h.task.escort === s.id ? '' : `<button data-t="conv" data-id="${b.id}">Сопровождать меня</button>`) + `<button data-t="post" data-id="${b.id}">Охранять здесь</button></div>`; }).join('') : '') +
        `<div class="law-out">${esc(res)}</div>`; };
    draw(); d.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b) return; const a = b.dataset.t, id = +b.dataset.id, s = World.active(); if (a === 'x') return close();
      const r = a === 'ndrop' ? World.dropNote(id) : a === 'rdrop' ? Npc.raidDrop(id, b.dataset.k) : a === 'take' ? Law.take(id, s.id) : a === 'drop' ? Law.drop(id) : a === 'conv' ? Law.setTask(id, { kind: 'convoy', escort: s.id }) : Law.setTask(id, { kind: 'guard' }); res = r ? r.err || r.ok || '' : ''; draw(); btn(); });
  }
  if (typeof document !== 'undefined' && !/[?&]embed=1/.test(location.search)) { const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st); setInterval(() => { try { poll(); } catch (e) { console.error('закон', e); } }, 1000);
    addEventListener('keydown', e => { if (e.key === 'Escape') close(); }); }
  return { talk, list, poll, onAttack: null, button: true };
})();
