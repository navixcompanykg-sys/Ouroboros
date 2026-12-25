// ВСПЛЫВАЮЩИЕ ЦИФРЫ — ОДНА КАРТОЧКА НА ВСЕ ЭКРАНЫ (слово пользователя 2026-12-25: «когда совершается покупка или продажа, должно
// быть отображение изменения баланса, как при добыче, только с продаваемыми ресурсами или покупаемыми, включая колонистов, иначе
// иногда не понятно, прошёл ли клик»). Строка — { name, was, d }: название, сколько было, изменение (+ зелёным, − красным).
// Добыча (planet-ui gainPop) и сделки (биржа экрана планеты и корабля) рисуются ею; своих чисел здесь нет — только показ.
const GainPop = (() => {
  let timer = 0;
  const n0 = v => Math.round(v).toLocaleString('ru-RU');
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function host() {
    let el = document.getElementById('gain');
    if (!el) { el = document.createElement('div'); el.id = 'gain'; el.setAttribute('aria-live', 'polite'); document.body.appendChild(el); }
    return el;
  }
  // rows — строки изменения; title — подпись сверху; bad — сделка не прошла (карточка с одной подписью)
  function show(title, rows, bad) {
    const el = host();
    el.innerHTML = '<div class="gc' + (bad ? ' bad' : '') + '"><small>' + esc(title) + '</small>' + (rows || []).map((x, i) =>
      '<div class="gr" style="animation-delay:' + i * 90 + 'ms"><span>' + esc(x.name) + '</span><em>' + (x.was != null ? n0(Math.max(0, x.was)) : '') + '</em>' +
      '<b class="' + (x.d < 0 ? 'neg' : '') + '">' + (x.d < 0 ? '−' : '+') + n0(Math.abs(x.d)) + '</b></div>').join('') + '</div>';
    clearTimeout(timer); timer = setTimeout(() => { el.innerHTML = ''; }, 3600);
  }
  // Итог сделки: r — ответ Colony.trade / sellPax / buyPax; side 'sell' — товар ушёл, деньги пришли; was — товара и денег до сделки
  function trade(r, side, name, was) {
    if (!r || r.err) return show('Сделка не прошла: ' + ((r && r.err) || 'ошибка'), [], true);
    const k = side === 'sell' ? -1 : 1;
    show(side === 'sell' ? 'Продано' : 'Куплено', [
      { name, was: was.goods, d: k * r.qty },
      { name: 'Крипта', was: was.cash, d: -k * r.sum },
    ]);
  }
  return { show, trade };
})();
