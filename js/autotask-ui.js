// РАЗДЕЛ «РЕЙСЫ» — АВТОЗАДАЧИ КОРАБЛЕЙ ИГРОКА (слова пользователя 2026-12-30: «Автозадачам кораблям нужно определить раздел интерфейса, это там, где
// авторейсы. Игрок видит все авторейсы там, приписанные к колонии, где корабли, их статус, груз, и может сменить, поставить или снять задачу»; «там же
// игрок может привязать корабль к флоту, и тогда корабли будут летать вместе»). Только показ и ввод: задачу ставит команда Ship.setTask, флот —
// Ship.setFleet, исполняет js/autotask.js. Черновик задачи живёт здесь, пока игрок не нажал «Поставить» (раздел перерисовывается каждую секунду).
const AutoTaskUI = (() => {
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const n0 = v => Math.round(v).toLocaleString('ru');
  const resName = k => k === 'food' ? 'Пища' : (RAW_ALL.find(r => r.key === k) || {}).name || (FUEL[k] || {}).name || Colony.compName(k.slice(0, -1), +k.slice(-1));
  const GOODS = () => RAW_ALL.map(r => r.key).concat(['food'], COMPONENTS.flatMap(c => [1, 2, 3].map(t => c.key + t)));
  const bodyName = (s, p) => { const st = World.galaxy().stars[s], b = st && p != null && sysBody(generateSystem(st), p); return b ? b.name : st ? st.name : '—'; };
  const cols = () => World.colonyList().map(e => ({ key: e.star + ':' + e.planet, star: e.star, planet: e.planet, name: bodyName(e.star, e.planet) }));
  const name = s => s.name || (s.design || 'корабль') + ' #' + s.id;
  const drafts = {};
  const draftOf = s => drafts[s.id] || (drafts[s.id] = s.task ? JSON.parse(JSON.stringify(s.task)) : { kind: '' });
  const opt = (v, text, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(text)}</option>`;
  const sel = (at, id, list, cur, extra) => `<select data-at="${at}" data-id="${id}"${extra || ''}>${list.map(([v, t]) => opt(v, t, cur)).join('')}</select>`;
  const cargoText = s => { const C = s.cargo || {}, L = Object.keys(C).filter(k => C[k] >= 1).sort((a, b) => C[b] - C[a]); return L.length ? L.slice(0, 5).map(k => resName(k) + ' ' + n0(C[k])).join(', ') + (L.length > 5 ? ' …' : '') : 'пусто'; };
  const where = s => s.leg ? 'в пути → ' + bodyName(s.leg.to.star, s.leg.to.planet) : bodyName(s.star, s.planet) + (s.landed ? '' : ' (орбита)');
  function params(s, D, here) {
    const id = s.id, C = cols(), goods = GOODS().map(k => [k, resName(k)]);
    if (D.kind === 'route') {
      const S = D.stops = D.stops || [];
      const rows = S.map((st, j) => { const tk = Object.keys(st.take || {})[0] || '';
        return `<div class="at-stop"><span>${j + 1}.</span>` + sel('stop-col', id, C.map(c => [c.key, c.name]), st.star + ':' + st.planet, ` data-j="${j}"`) +
          ' взять ' + sel('stop-tk', id, [['', '—']].concat(goods), tk, ` data-j="${j}"`) +
          `<input type="number" min="0" step="1" data-at="stop-tn" data-id="${id}" data-j="${j}" value="${tk ? st.take[tk] : ''}" placeholder="сколько">` +
          ' выгрузить ' + sel('stop-give', id, [['all', 'всё'], ['', 'ничего']].concat(goods), st.give === 'all' ? 'all' : (st.give || [])[0] || '', ` data-j="${j}"`) +
          `<button data-at="stop-del" data-id="${id}" data-j="${j}">✕</button></div>`; }).join('');
      return rows + (C.length ? `<button data-at="stop-add" data-id="${id}">+ остановка</button>` : '<div class="note">Остановки — ваши колонии; колоний нет.</div>') +
        '<div class="note">На остановке выгружает, берёт; стек не полный — ждёт. Ходит, пока хватает топлива и пищи.</div>';
    }
    if (D.kind === 'mine') return 'ресурс ' + sel('mine-k', id, RAW_ALL.map(r => [r.key, r.name]), D.k || RAW_ALL[0].key) +
      '<div class="note">Ищет лучший свободный гекс в своей системе, иначе у ближних звёзд; полный трюм — домой (колония задачи), выгружает.</div>';
    if (D.kind === 'guard') return 'пост ' + sel('post', id, [['here', 'где стоит: ' + bodyName(s.star, s.planet)]].concat(C.map(c => [c.key, c.name])), D.post ? D.post.star + ':' + D.post.planet : 'here') +
      '<div class="note">Бьёт врагов (враждебных вам) в радиусе радара.</div>';
    if (D.kind === 'convoy') { const L = World.fleet().filter(x => x !== s && !x.dead);
      return 'сопровождать ' + sel('escort', id, [['', '—']].concat(L.map(x => [x.id, name(x)])), D.escort || '') + '<div class="note">Держится рядом и бьёт врагов в радиусе радара.</div>'; }
    if (D.kind === 'patrol') { const P = new Set((D.points || []).map(p => p.star + ':' + p.planet));
      return '<div class="at-pts">' + C.map(c => `<label><input type="checkbox" data-at="pt" data-id="${id}" data-key="${c.key}"${P.has(c.key) ? ' checked' : ''}> ${esc(c.name)}</label>`).join('') +
        `<label><input type="checkbox" data-at="pt" data-id="${id}" data-key="${s.star}:${s.planet}"${P.has(s.star + ':' + s.planet) ? ' checked' : ''}> где стоит</label></div>` +
        '<div class="note">Облетает точки по кругу, на каждой 10 минут, бьёт врагов.</div>'; }
    return '';
  }
  function card(s, here) {
    const D = draftOf(s), id = s.id;
    const legacy = s.route ? `<div class="note">Старый авторейс колонии: ${esc(Routes.status(s, Date.now()) || '')} <button data-at="unroute" data-id="${id}">Снять</button></div>` : '';
    return `<div class="at-ship"><div class="at-h"><b>${esc(name(s))}</b><span>${esc(where(s))} · ${esc(AutoTask.status(s))}</span></div>` +
      `<div class="at-c">Груз: ${esc(cargoText(s))}</div>` +
      `<div class="at-row">Флот <input data-at="fleet" data-id="${id}" value="${esc(s.fleet || '')}" placeholder="без флота — корабли одного флота летают вместе"></div>` + legacy +
      `<div class="at-row">Задача ` + sel('kind', id, [['', 'нет']].concat(Object.entries(AutoTask.KINDS)), D.kind) + `</div>` + params(s, D, here) +
      `<div class="actions"><button data-at="set" data-id="${id}" class="primary"${D.kind ? '' : ' disabled'}>${s.task ? 'Сменить' : 'Поставить'}</button>` +
      `<button data-at="clear" data-id="${id}"${s.task ? '' : ' disabled'}>Снять задачу</button></div></div>`;
  }
  // ctx: { star, planet } — колония экрана (к ней приписываются задачи)
  function html(ctx) {
    const key = ctx && ctx.star + ':' + ctx.planet, L = World.fleet().filter(s => !s.dead);
    const mine = L.filter(s => s.task && s.task.home === key), other = L.filter(s => !mine.includes(s));
    return '<h4>Автозадачи</h4><div class="sub">Маршрут, добыча, охрана, конвой, патруль — корабль выполняет задачу, пока есть топливо и пища.</div>' +
      (mine.length ? '<div class="rg-h">Приписаны к этой колонии</div>' + mine.map(s => card(s, ctx)).join('') : '') +
      (other.length ? '<div class="rg-h">' + (mine.length ? 'Другие корабли' : 'Корабли') + '</div>' + other.map(s => card(s, ctx)).join('') : '');
  }
  const ship = id => World.fleet().find(s => s.id === +id);
  const at = k => { const [s, p] = String(k).split(':').map(Number); return { star: s, planet: p }; };
  // ctx() — колония экрана; done() — перерисовать
  function bind(ctxFn, done) {
    const upd = (e, isClick) => {
      const el = e.target.closest && e.target.closest('[data-at]'); if (!el) return;
      if (isClick && el.tagName !== 'BUTTON') return; if (!isClick && el.tagName === 'BUTTON') return;
      const s = ship(el.dataset.id); if (!s) return; const D = draftOf(s), a = el.dataset.at, j = +el.dataset.j, ctx = ctxFn();
      const stop = () => (D.stops = D.stops || [])[j];
      switch (a) {
        case 'fleet': Ship.setFleet(s, el.value.trim()); World.save(); break;
        case 'kind': drafts[s.id] = { kind: el.value }; break;
        case 'stop-add': (D.stops = D.stops || []).push(Object.assign(at(ctx && World.colony(ctx.star, ctx.planet) ? ctx.star + ':' + ctx.planet : cols()[0].key), { take: {}, give: 'all' })); break;
        case 'stop-del': D.stops.splice(j, 1); break;
        case 'stop-col': Object.assign(stop(), at(el.value)); break;
        case 'stop-tk': { const n = Object.values(stop().take || {})[0] || 0; stop().take = el.value ? { [el.value]: n } : {}; break; }
        case 'stop-tn': { const k = Object.keys(stop().take || {})[0]; if (k) stop().take[k] = Math.max(0, +el.value || 0); break; }
        case 'stop-give': stop().give = el.value === 'all' ? 'all' : el.value ? [el.value] : []; break;
        case 'mine-k': D.k = el.value; break;
        case 'post': D.post = el.value === 'here' ? { star: s.star, planet: s.planet } : at(el.value); break;
        case 'escort': D.escort = +el.value || null; break;
        case 'pt': { const P = D.points = (D.points || []).filter(p => p.star + ':' + p.planet !== el.dataset.key); if (el.checked) P.push(at(el.dataset.key)); break; }
        case 'set': {
          // дом задачи — только ВАША колония (жалоба пользователя 2026-12-30: на планете чужой колонии задача приписывалась к ней)
          const ownCtx = ctx && World.colony(ctx.star, ctx.planet);
          const T = Object.assign({}, D, { home: ownCtx ? ctx.star + ':' + ctx.planet : (s.task && s.task.home) || (cols()[0] || {}).key || null });
          if (T.kind === 'mine' && !T.k) T.k = RAW_ALL[0].key;
          if (T.kind === 'guard' && !T.post) T.post = { star: s.star, planet: s.planet };
          Ship.setTask(s, T); drafts[s.id] = JSON.parse(JSON.stringify(s.task || { kind: '' })); World.save(); break; }
        case 'clear': Ship.setTask(s, null); drafts[s.id] = { kind: '' }; World.save(); break;
        case 'unroute': Routes.stop(s, Date.now()); World.save(); break;
      }
      if (done) done();
    };
    document.addEventListener('click', e => upd(e, true));
    document.addEventListener('change', e => upd(e, false));
  }
  return { html, bind };
})();
