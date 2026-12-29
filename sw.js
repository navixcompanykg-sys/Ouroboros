// КЛИЕНТ-ПРИЛОЖЕНИЕ (План «Ядро игры», шаг 9): сервис-воркер нужен, чтобы игру можно было поставить приложением (ПК, телефон) — значок, своё окно.
// КОД И ДАННЫЕ ВСЕГДА С СЕРВЕРА: кеша нет нарочно — иначе вернулась бы ловушка CLAUDE.md «старые числа, неотличимые от свежих» (таблицы из
// зеркала). Нет связи с сервером — вместо страницы игры экран «Сервер игры не отвечает» (как страж serve-guard.js у страницы-файла).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
const OFFLINE = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Уроборос</title>' +
  '<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#050a14;color:#dce7ff;font:16px system-ui;text-align:center;padding:16px">' +
  '<div>Сервер игры не отвечает.<br><br>Одиночная игра — запустите <b>start-game.bat</b>, сетевая — <b>start-online.bat</b> (или адрес сервера в сети).<br><br>' +
  '<a style="color:#7fb6ff" href="menu.html">Повторить</a></div></body>';
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;   // скрипты, данные, /api — браузер берёт сам, мимо воркера
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
