// ДИПЛОМАТИЯ — ЭКРАН (слова пользователя 2026-12-31: «кнопка „Дипломатия“ в меню кнопок внизу: там можно заключать соглашения с теми или иными фракциями,
// там же посмотреть отношение фракций, оно колеблется от 100 до −100»). Раздел экрана планеты (planet-ui, вид 'dip') и попап на других экранах
// (DipUI.show). Своих расчётов нет: отношение, пороги, цены и права — Dip (npc.js), действия — его команды.
const DipUI = (() => {
  const n0 = v => Math.round(v || 0).toLocaleString('ru');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const surfs = {};
  const surfOf = e => { const k = e.star + ':' + e.planet; if (surfs[k] !== undefined) return surfs[k]; const g = World.galaxy().stars[e.star], p = g && sysBody(generateSystem(g), e.planet);
    return (surfs[k] = p ? generateSurface(p, g) : null); };
  const tone = r => r <= -80 ? '#ff5a5a' : r < -40 ? '#ff9f3a' : r < 0 ? '#ffd83a' : r < 40 ? '#9fb3d8' : r < 80 ? '#2fd47a' : '#3ab4ff';
  const hm = t => new Date(t).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  let msg = '';
  // only — номер знака: на экране колонии фракции — только её дипломатия (слово пользователя 2026-12-31: «в окне дипломатии колонии должно быть то, что касается
  // только дипломатии с фракцией этой колонии»); «Все фракции» раскрывает полный список (showAll)
  let showAll = false;
  function html(only) {
    const one = only != null && !showAll;
    if (typeof Dip === 'undefined') return '<div class="note">Дипломатия недоступна.</div>';
    const C = Dip.cit(), W = World.purse().get(), D = World.dip();
    let h = '<h4>Дипломатия' + (one && ZODIAC[only] ? ' — ' + ZODIAC[only].sym + ' ' + esc(ZODIAC[only].name) : '') + '</h4>' + (msg ? '<div class="note">' + esc(msg) + '</div>' : '') +
      '<div class="sub">Гражданство: ' + (C.length ? C.map(i => ZODIAC[i].sym + ' ' + ZODIAC[i].name).join(', ') : 'нет') + ' (не больше ' + Dip.CIT_MAX + ') · ваши деньги ' + n0(W) + '</div>' +
      '<div class="note">Отношение фракции к вам −100…100: гражданство +10; сбитый корабль фракции −4; стычка без уничтожения −1; своя колония в системе фракции −10; ' +
      'торговля и задания +1 за каждые 10 000 оборота; запрет её добычи на вашей территории −10, пока действует.</div>';
    h += '<div class="dip">';
    ZODIAC.forEach((Z, i) => { if (one && i !== only) return;
      const r = Dip.rel(i), B = Dip.bandOf(i), e = Dip.homeOf(i), g = e && World.galaxy().stars[e.star], mine = Dip.minePrice(i), mu = (D.mine[i] || 0) > Date.now() ? D.mine[i] : 0;
      const cp = !C.includes(i) && B.citBuy && e && C.length < Dip.CIT_MAX ? Dip.citPrice(i, surfOf(e)) : null, turn = D.turn[i] || 0;
      h += '<div class="dip-row" style="--zc:' + (e ? Npc.colorOf(e.col) : '#556') + '">' +
        '<div class="dip-h"><b class="dip-z">' + Z.sym + '</b><span><b>' + esc(Z.name) + '</b> <span style="opacity:.6;font-size:12px">' + esc(Z.el) + '</span>' + (C.includes(i) ? ' · <i class="dip-cit">гражданин</i>' : '') +
        '<i>' + (e ? 'колония у ' + esc(g ? g.name : '') + ' · казна ' + n0(e.col.crypto) : 'колонии сейчас нет') + '</i></span>' +
        '<b class="dip-r" style="color:' + tone(r) + '">' + (r > 0 ? '+' : '') + r + '</b></div>' +
        '<div class="dip-bar"><i style="left:50%;width:' + Math.abs(r) / 2 + '%;' + (r < 0 ? 'transform:translateX(-100%);' : '') + 'background:' + tone(r) + '"></i></div>' +
        '<div class="dip-b">' + esc(B.name) + (turn >= 1 ? ' · оборот до +1: ' + n0(turn) + ' из ' + n0(Dip.TURN_STEP) : '') + '</div>' +
        '<div class="dip-acts">' +
        (cp != null ? '<button data-dip="cit" data-i="' + i + '" ' + (W >= cp ? '' : 'disabled') + '>Гражданство · ' + (cp ? n0(cp) : 'даром') + '</button>' : '') +
        '<button data-dip="ban" data-i="' + i + '" class="' + (Dip.banned(i) ? 'on' : '') + '">' + (Dip.banned(i) ? 'Разрешить добычу у вас' : 'Запретить добычу у вас') + '</button>' +
        (B.mineFree ? '<span class="dip-ok">добыча на её планетах — без платы</span>' : mu ? '<span class="dip-ok">право добычи до ' + hm(mu) + '</span>'
          : mine != null ? '<button data-dip="mine" data-i="' + i + '" ' + (W >= mine ? '' : 'disabled') + '>Право добычи на сутки · ' + n0(mine) + '</button>' : '<span class="dip-no">добычу не разрешают</span>') +
        '</div></div>';
    });
    h += '</div>';
    // ПРАВА НА ЗЕМЛЮ (Dip.lands): купленные в окне гекса планеты фракции, сутки на закладку стройки
    if (only != null) h += '<div class="dip-acts"><button data-dipall="1">' + (showAll ? 'Только фракция этой колонии' : 'Все фракции') + '</button></div>';
    const LD = Dip.lands().filter(x => !x.used && (!one || x.i === only));
    h += '<div class="sect"><div class="rg-h">Права на землю</div>' + (LD.length ? LD.map(x => '<div class="dip-log">' + ZODIAC[x.i].sym + ' ' + esc((World.galaxy().stars[x.star] || {}).name || '') + ' · тело ' + x.planet + ' · гекс ' + x.q + ',' + x.r + ' — до ' + hm(x.until) + '</div>').join('') : '<div class="note">Нет. Купить право стройки на гекс планеты фракции — в окне гекса на экране планеты (отношение 0 и выше).</div>') + '</div>';
    const L = Dip.log().filter(x => !one || x.i === only).slice(-12).reverse();
    if (L.length) h += '<div class="sect"><div class="rg-h">Изменения отношений</div>' + L.map(x => '<div class="dip-log">' + hm(x.t) + ' · ' + ZODIAC[x.i].sym + ' ' + ZODIAC[x.i].name + ' ' + (x.d > 0 ? '+' : '') + x.d + ' — ' + esc(x.why) + '</div>').join('') + '</div>';
    return h;
  }
  // кнопка раздела; true — нажатие разобрано
  function click(b) {
    const i = +b.dataset.i, W = World.purse(), act = b.dataset.dip;
    if (act === 'cit') { const e = Dip.homeOf(i), r = Dip.citBuy(i, e ? surfOf(e) : null, W); msg = r.err ? 'Гражданство: ' + r.err : 'Вы — гражданин: ' + ZODIAC[i].name + (r.price ? ', заплачено ' + n0(r.price) : ''); }
    else if (act === 'ban') { const on = !Dip.banned(i); Dip.setBan(i, on); msg = ZODIAC[i].name + ': добыча на вашей территории ' + (on ? 'запрещена (−10, пока действует)' : 'разрешена'); }
    else if (act === 'mine') { const r = Dip.mineBuy(i, W); msg = r.err ? 'Право добычи: ' + r.err : 'Право добычи у фракции ' + ZODIAC[i].name + ' — до ' + hm(r.until) + (r.price ? ', заплачено ' + n0(r.price) : ''); }
    World.save();
    return true;
  }
  document.addEventListener('click', e => { const t = e.target.closest && e.target.closest('[data-dipall]'); if (t) { e.stopPropagation(); showAll = !showAll; redraw(); } }, true);
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-dip]'); if (!b) return; e.stopPropagation(); click(b); redraw(); }, true);
  let redraw = () => { const box = document.getElementById('dipbox'); if (box) box.querySelector('.db-body').innerHTML = html(); };
  // попап на экранах без раздела (система, галактика)
  function show() {
    const old = document.getElementById('dipbox'); if (old) { old.remove(); return; }
    const box = document.createElement('div'); box.id = 'dipbox';
    box.innerHTML = '<div class="db-win"><button class="db-x" title="Закрыть (Esc)">✕</button><div class="db-body"></div></div>';
    document.body.appendChild(box); redraw();
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }, close = () => { box.remove(); removeEventListener('keydown', key, true); };
    box.addEventListener('click', e => { if (e.target === box || e.target.closest('.db-x')) close(); });
    addEventListener('keydown', key, true);
  }
  return { html, show, onRedraw: f => { const r0 = redraw; redraw = () => { r0(); f(); }; } };
})();
