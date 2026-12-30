// ВЫБОР СТАРТА (слова пользователя 2026-12-31: «при возрождении игрока перед стартом делаем круг, в котором он может выбрать знак зодиака (фракцию
// стартовую, которой будет принадлежать как гражданин колонии), и в середине круга корабль, который можно выбрать из списка или собрать свой, по
// умолчанию тот, что сейчас; собрать нужно на ту же сумму, стартовые ресурсы выбрать нельзя; остаток средств отдаётся деньгами»).
// Круг — двенадцать знаков (ZODIAC), у каждого — его колония NPC (Npc.signOf по месту col.npcSlot); в середине — выбранный корабль. Сборки — заводские и
// свои из конструктора (loadDesigns); пригодность, цена, бюджет и сдача — Ship.startCheck, старт — World.restart({ sign, design }). Своих расчётов нет.
(() => {
  const $ = id => document.getElementById(id);
  const n0 = v => Math.round(v || 0).toLocaleString('ru');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let tbl = null, sign = World.faction(), design = PLAYER_START_DESIGN;
  try { const s = JSON.parse(sessionStorage.getItem('ouro.v3.startPick') || 'null'); if (s) { if (s.sign != null) sign = s.sign; if (s.design) design = s.design; } } catch (_) {}
  const keep = () => { try { sessionStorage.setItem('ouro.v3.startPick', JSON.stringify({ sign, design })); } catch (_) {} };
  const colOf = i => World.npcList().find(e => e.col && e.col.npcSlot === i) || null;
  // СЕТЕВАЯ ИГРА: колонии NPC видны странице не все (только в обзоре) — знак без видимой колонии выбрать можно, колонию найдёт сервер (World.restart)
  const NET = typeof OURO_NET !== 'undefined' && !!OURO_NET;
  const lib = new Set(SHIP_LIBRARY.map(d => d.name));
  // кандидаты: что вообще может пройти (двигатель и реактор), и ВСЕ свои сборки — чтобы было видно, чего им не хватает
  function designs() {
    const out = [];
    for (const d of loadDesigns()) {
      const P = designPlaced(d), own = !lib.has(d.name);
      if (!own && !(P.some(m => m.key === 'engine') && P.some(m => m.key === 'reactor_atomic'))) continue;
      const c = Ship.startCheck(tbl, d); if (!own && !c.ok) continue;
      out.push({ d, c, own });
    }
    return out.sort((a, b) => b.c.ok - a.c.ok || a.own - b.own || a.c.price - b.c.price);
  }
  function circle() {
    const R = 42;
    let h = '';
    ZODIAC.forEach((z, i) => {
      const a = (i * 30 - 90) * Math.PI / 180, x = 50 + R * Math.cos(a), y = 50 + R * Math.sin(a), e = colOf(i), color = e ? Npc.colorOf(e.col) : '#556';
      const g = e && World.galaxy().stars[e.star];
      h += '<button class="zc-s' + (sign === i ? ' on' : '') + '" data-sign="' + i + '" style="left:' + x + '%;top:' + y + '%;--zc:' + color + '" ' + (e || NET ? '' : 'disabled') +
        ' title="' + esc(z.name + ', стихия ' + z.el + (e ? ' — колония у ' + (g ? g.name : '') + ', жителей ' + (e.col.pop || 0) : ' — колонии сейчас нет')) + '">' +
        '<b>' + z.sym + '</b><span>' + esc(z.name) + '</span><i class="zc-el">' + esc(z.el) + '</i><i>' + (e ? (g ? esc(g.name) : '') + ' · 👤 ' + (e.col.pop || 0) : NET ? 'вне обзора' : 'нет колонии') + '</i></button>';
    });
    const D = findDesign(design), c = tbl && D ? Ship.startCheck(tbl, D) : null, z = sign != null ? ZODIAC[sign] : null;
    h += '<div class="zc-mid"><div class="zc-z">' + (z ? z.sym + ' ' + esc(z.name) : 'Знак — любой') + '</div>' +
      '<div class="zc-ship">' + esc(design) + '</div>' +
      (c ? '<div class="zc-num">' + n0(c.price) + ' из ' + n0(c.budget) + '<br>' + (c.ok ? 'сдача деньгами: <b>' + n0(c.budget - c.price) + '</b>' : '<span class="bad">' + esc(c.err.join('; ')) + '</span>') + '</div>' : '') +
      '<button class="dv-open" data-view="1">схема</button> <button class="dv-open" data-rebuild="' + esc(design) + '">пересобрать</button></div>';
    $('zc').innerHTML = h;
  }
  function list() {
    if (!tbl) { $('st-ship').innerHTML = '<div class="note">Загружаю таблицу компонентов…</div>'; return; }
    const L = designs();
    $('st-ship').innerHTML = '<h3>Корабль</h3><div class="note">Бюджет — цена корабля по умолчанию («' + esc(PLAYER_START_DESIGN) + '»). Обязательны: ' +
      Ship.START_PICK.BASE.map(k => (SHIP_PART[k] || {}).name.toLowerCase() + (Ship.START_PICK.MIN[k] ? ' (не меньше ' + Ship.START_PICK.MIN[k] + ')' : '')).join(', ') + '; систему насквозь — не дольше ' + Math.round(Ship.START_PICK.CROSS_MAX / 60) + ' мин. ' +
      '<a class="lnk" href="shipyard.html">Собрать свой в конструкторе</a> — сборка появится здесь.</div>' +
      '<div class="st-list">' + L.map(({ d, c, own }) => { const on = d.name === design;
        return '<div class="st-row' + (c.ok ? '' : ' bad') + (on ? ' on' : '') + '">' +
          '<div class="st-name"><b>' + esc(d.name) + '</b>' + (own ? '<span class="st-tag">ваша</span>' : '') +
          '<small>' + (c.ok ? 'систему насквозь ' + Math.round(c.cross / 60) + ' мин · сдача ' + n0(c.budget - c.price) : esc(c.err.join('; '))) + '</small></div>' +
          '<div class="st-price">' + n0(c.price) + '</div>' +
          '<div class="st-acts"><button data-dview="' + esc(d.name) + '" title="схема палуб и характеристики">схема</button>' +
          '<button data-rebuild="' + esc(d.name) + '" title="пересобрать копию под себя">пересобрать</button>' +
          '<button class="st-pick' + (on ? ' on' : '') + '" data-pick="' + esc(d.name) + '" ' + (c.ok && !on ? '' : 'disabled') + '>' + (on ? '✓ выбран' : 'Выбрать') + '</button></div></div>'; }).join('') + '</div>';
  }
  function render() { circle(); list(); }
  document.addEventListener('click', e => {
    const s = e.target.closest('[data-sign]'); if (s) { const i = +s.dataset.sign; sign = sign === i ? null : i; keep(); render(); return; }
    const p = e.target.closest('[data-pick]'); if (p) { design = p.dataset.pick; keep(); render(); return; }
    // ПЕРЕСОБРАТЬ (слово пользователя 2026-12-31: «не вижу тут функционала пересобрать корабль»): копия сборки в окне корабля (DesignView, правка палуб),
    // проверка старта на лету (Ship.startCheck), сохранение — своей сборкой в библиотеку игрока (saveDesigns) и выбор её
    const rb = e.target.closest('[data-rebuild]'); if (rb) { const d = findDesign(rb.dataset.rebuild); if (d && typeof DesignView !== 'undefined') DesignView.show(d, d.name, { edit: {
      check: D => { const c = tbl ? Ship.startCheck(tbl, D) : null; return c ? 'Цена ' + n0(c.price) + ' из ' + n0(c.budget) + ' · систему насквозь ' + (isFinite(c.cross) ? Math.round(c.cross / 60) + ' мин' : '—') + ' · ' +
        (c.ok ? '<span class="ok">подходит, сдача ' + n0(c.budget - c.price) + '</span>' : '<span class="bad">' + esc(c.err.join('; ')) + '</span>') : ''; },
      onSave: D => { const L = loadDesigns(), i = L.findIndex(x => x.name === D.name);
        if (i >= 0 && lib.has(D.name)) D.name = D.name + ' ' + (L.length + 1);   // имя заводской сборки не занимаем
        const j = L.findIndex(x => x.name === D.name); if (j >= 0) L[j] = D; else L.push(D);
        saveDesigns(L); if (typeof designCache !== 'undefined' && designCache && designCache.clear) designCache.clear();
        design = D.name; keep(); render(); } } }); return; }
    const v = e.target.closest('[data-dview],[data-view]'); if (v) { const d = findDesign(v.dataset.dview || design); if (d && typeof DesignView !== 'undefined') DesignView.show(d, d.name); return; }
    if (e.target.id === 'st-start') {
      const D = findDesign(design), c = tbl && D && D.name === design ? Ship.startCheck(tbl, D) : null;
      if (!c || !c.ok) { const n = document.getElementById('st-msg') || document.querySelector('.st-go').insertAdjacentElement('afterbegin', Object.assign(document.createElement('div'), { id: 'st-msg', className: 'note bad' }));
        n.textContent = '«' + design + '» не подходит для старта: ' + (c ? c.err.join('; ') : 'сборка не найдена') + '. Пересоберите или выберите другую.'; return; }   // неподходящая сборка — не стартуем молча на другой
      const r = World.restart({ sign, design });
      try { sessionStorage.removeItem('ouro.v3.startPick'); } catch (_) {}
      location.href = World.systemUrl(r.star);
    }
  });
  Store.load('parts').then(got => { tbl = loadParts(got.data); render(); });
  render();
  setInterval(() => { if (!document.querySelector('#dview')) circle(); }, 3000);   // колонии и жители меняются (прокрутка мира на старте)
})();
