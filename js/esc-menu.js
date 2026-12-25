// ESCAPE — КАК КНОПКА «НАЗАД» (слово пользователя 2026-12-25: «Escape должен закрывать окно последнее, а не сразу в меню
// выбрасывать, это как кнопка назад»): открыто окно — закрывается последнее открытое; окон нет — выход в меню (решение 2026-12-09).
// Подключается ВТОРЫМ скриптом на каждой странице, сразу за стражем сервера; новую страницу заводишь — подключай и его.
//
// Окно — любой видимый элемент с кнопкой закрытия: aria-label="Закрыть", data-gm="close", data-act="closemodal" или data-esc.
// Закрываем ЩЕЛЧКОМ по этой кнопке — та же дорога, что у мыши, своей логики закрытия здесь нет. Порядок открытия помнит
// наблюдатель за DOM: кнопка стала видимой — получает номер, скрылась — номер снят. Новое окно — дай ему такую кнопку.
// Экраны со своими окнами без кнопки регистрируют закрывальщик: EscBack.add(() => true, если закрыл что-то).
//
// Не перехватываем, когда пользователь что-то вводит: на страницах компонентов и цен Escape у поля —
// это отмена правки, и уходить со страницы оттуда нельзя (ввод пользователя — источник истины).
const EscBack = (() => {
  const here = (location.pathname.split('/').pop() || 'menu.html').toLowerCase();
  const TYPING = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
  const CLOSE = '[aria-label="Закрыть"]:not(.al-x), [data-gm="close"], [data-act="closemodal"], [data-esc]';
  const stamp = new Map(), extra = [];
  let seq = 0, queued = false;
  const shown = el => el.isConnected && !el.closest('[hidden]') && el.getClientRects().length > 0;
  function scan() {
    queued = false;
    for (const el of document.querySelectorAll(CLOSE)) if (shown(el)) { if (!stamp.has(el)) stamp.set(el, ++seq); } else stamp.delete(el);
    for (const el of stamp.keys()) if (!el.isConnected) stamp.delete(el);
  }
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(scan); } };
  const start = () => { scan(); new MutationObserver(later).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class', 'style'] }); };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.repeat || e.defaultPrevented) return;
    const t = e.target;
    if (t && t.matches && t.matches(TYPING)) { if (t.blur) t.blur(); return; }
    if (document.querySelector('dialog[open]')) return;   // открытое окно закрывается само
    for (let i = extra.length - 1; i >= 0; i--) if (extra[i]()) { e.preventDefault(); return; }
    scan();
    let top = null, n = -1;
    for (const [el, k] of stamp) if (k > n && shown(el)) { top = el; n = k; }
    if (top) { e.preventDefault(); top.click(); return; }
    if (here !== 'menu.html') location.href = 'menu.html';   // из меню уходить некуда
  });
  return { add: fn => extra.push(fn) };
})();
