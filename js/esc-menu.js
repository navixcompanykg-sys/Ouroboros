// ESCAPE — В МЕНЮ (решение пользователя 2026-12-09): одна клавиша выхода с любого экрана игры.
// Подключается ВТОРЫМ скриптом на каждой странице, сразу за стражем сервера; новую страницу заводишь —
// подключай и его.
//
// Не перехватываем, когда пользователь что-то вводит: на страницах компонентов и цен Escape у поля —
// это отмена правки, и уходить со страницы оттуда нельзя (ввод пользователя — источник истины).
(() => {
  const here = (location.pathname.split('/').pop() || 'menu.html').toLowerCase();
  if (here === 'menu.html') return;                       // из меню уходить некуда
  const TYPING = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.repeat || e.defaultPrevented) return;
    const t = e.target;
    if (t && t.matches && t.matches(TYPING)) { if (t.blur) t.blur(); return; }
    if (document.querySelector('dialog[open]')) return;   // открытое окно закрывается само
    location.href = 'menu.html';
  });
})();
