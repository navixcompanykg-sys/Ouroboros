// ВЫСТРЕЛЫ: как они выглядят, с какой скоростью летят и чем кончают (ТЗ §5.4, пользователь 2026-12-08).
// Боя в игре ещё нет — здесь ДВИЖЕНИЕ СНАРЯДОВ И РИСОВАНИЕ, без урона, без целей и без попаданий.
// Все числа — из data.js (GUN_ANIM, GUN_SPEED_C, gunSpeed, missileAccel, gunRange, GUN_TIER_COLOR).
//
// Три вида, как задал пользователь:
//   кинетическое — очередь из 12 снарядов за 3 с с небольшим разлётом; снаряд летит со своей долей
//     скорости света и НАСЛЕДУЕТ скорость корабля по направлению стрельбы; в конце полёта взрывается,
//     разбрасывая 3–5 осколков на небольшой радиус;
//   энергетическое — луч со скоростью света, жжёт 2 с и бьёт раз в секунду; в конце ПРОСТО ОБРЫВАЕТСЯ;
//   ракеты — вытянутые светящиеся объекты со следом, заходят по дуге и доворачивают на ходу; стартуют
//     со скоростью корабля и разгоняются до скорости света; когда дальность иссякает — огненная вспышка.
// Цвет — от УРОВНЯ орудия: 1 жёлтый, 2 синий, 3 красный (gunColor). Огонь взрыва ракеты — свой,
// оранжевый: это пламя, а не свечение заряда.
//
// Секунды здесь ИГРОВЫЕ, те же, что в полёте: свет проходит радиус системы за 0,95 с.
// Координаты — мировые единицы. Рисование получает пересчёт в экран: map.px(x, y) и map.k (пикселей
// в одной мировой единице).
//
// Использование:
//   const sh = GunFx.fire('gun_missile', 2, ship, target, { vel: ship.v });  // vel — скорость стрелка
//   GunFx.step(sh, dt);                       // false — выстрел отыграл целиком, можно убрать
//   GunFx.draw(c, sh, { px: (x, y) => [X, Y], k: 1 });
const GunFx = (() => {
  const TAU = Math.PI * 2;
  const hyp = (x, y) => Math.sqrt(x * x + y * y);
  const FLASH = 0.35;            // сколько видна вспышка попадания, с
  // СЛЕД ТРАССЕРА (2026-12-19): снаряд кинетики летит настоящей долей скорости света и живёт на экране считанные кадры —
  // за ним тянется полоса от орудия, она гаснет TRACE с после разрыва; иначе очередь глазом не увидеть.
  const TRACE = 0.5;
  const BOOM = 0.55;             // сколько виден взрыв ракеты, с
  const FRAG_MIN = 3, FRAG_MAX = 5;   // осколков кинетического снаряда (слова пользователя)
  const FRAG_R = 0.012;          // радиус разлёта осколков — доля расстояния до цели (допущение)
  const FIRE = { body: '#ffb347', glow: '#ff7a1a' };   // пламя взрыва ракеты

  // Один выстрел (одно нажатие). У очереди внутри 12 снарядов, у каждого своё время пуска.
  // opts.vel — скорость стрелка (мировых единиц в секунду), её наследует снаряд.
  function fire(gun, tier, from, to, opts) {
    const A = GUN_ANIM[gun];
    if (!A) return null;
    const o = opts || {}, vel = o.vel || { x: 0, y: 0 };
    const dx = to.x - from.x, dy = to.y - from.y, d = hyp(dx, dy) || 1;
    const range = o.range != null ? o.range : (gunRange(gun, tier) || d);
    // o.track() — цель {x, y, h, vx, vy, vh} сейчас, o.src() — стрелок {x, y, h, vx, vy}: с ними кинетика целится на упреждение при пуске
    // каждого снаряда очереди, а ракета доворачивает на точку встречи (leadPoint, data.js).
    const sh = { gun, tier, A, range, from: { x: from.x, y: from.y }, to, t: 0, track: o.track || null, src: o.src || null,
      color: gunColor(tier), parts: [], flashes: [], booms: [], frags: [] };
    const muzzle = gunSpeed(gun, tier);
    if (A.kind === 'burst') {
      const gap = A.shots > 1 ? A.time / (A.shots - 1) : 0;
      for (let i = 0; i < A.shots; i++) {
        // Разлёт: каждый снаряд целится не в саму цель, а рядом — поперёк линии огня.
        const k = (Math.random() * 2 - 1), off = k * GUN_SPREAD[tier - 1] * d;   // разброс — по уровню (GUN_SPREAD)
        const ax = dx - dy / d * off, ay = dy + dx / d * off, ad = hyp(ax, ay) || 1;
        const ux = ax / ad, uy = ay / ad;
        // Наследование: к дульной скорости прибавляется скорость корабля ПО НАПРАВЛЕНИЮ СТРЕЛЬБЫ.
        const own = vel.x * ux + vel.y * uy;
        const v = Math.max(muzzle * 0.05, muzzle + own);
        sh.parts.push({ at: i * gap, x: from.x, y: from.y, live: false, done: false, k,
          vx: ux * v, vy: uy * v, aim: { x: from.x + ax, y: from.y + ay } });
      }
    } else if (A.kind === 'missile') {
      // Стартовый курс отклонён от прямой на ±arc — отсюда дуга; дальше доворот turn рад/с.
      const side = Math.random() < 0.5 ? -1 : 1;
      const a0 = Math.atan2(dy, dx) + side * A.arc, lv = (A.launch || 0) * SHIP_LIGHT;
      // пусковой толчок — к цели, а дуга — только разворот носа: толчок вдоль дуги давал боковой снос, который ракета потом не гасила
      // (замер 2026-12-26: мимо даже неподвижной цели на 1 000–1 500 ед.)
      const ad = Math.atan2(dy, dx);
      sh.parts.push({ at: 0, x: from.x, y: from.y, a: a0, live: false, done: false, trail: [],
        vx: vel.x + Math.cos(ad) * lv, vy: vel.y + Math.sin(ad) * lv });
    } else {
      // Луч: ничего не летит, движется только фронт света.
      sh.parts.push({ at: 0, live: true, done: false, head: 0, arrive: d / muzzle });
    }
    return sh;
  }

  // Снаряд очереди уходит из нынешнего места стрелка в точку встречи с целью (с тем же разлётом k поперёк линии огня).
  function relead(sh, p) {
    const S = sh.src(), T = sh.track(); if (!S || !T) return;
    const L = leadPoint(S, { x: S.vx || 0, y: S.vy || 0, h: 0 }, T, { x: T.vx || 0, y: T.vy || 0, h: T.vh || 0 }, leadKinetic(sh.gun, sh.tier, { x: S.vx || 0, y: S.vy || 0 }));
    const dx = L.x - S.x, dy = L.y - S.y, d = hyp(dx, dy) || 1, off = (p.k || 0) * GUN_SPREAD[sh.tier - 1] * d;
    const ax = dx - dy / d * off, ay = dy + dx / d * off, ad = hyp(ax, ay) || 1, ux = ax / ad, uy = ay / ad;
    const muzzle = gunSpeed(sh.gun, sh.tier), v = Math.max(muzzle * 0.05, muzzle + (S.vx || 0) * ux + (S.vy || 0) * uy);
    p.x = S.x; p.y = S.y; p.vx = ux * v; p.vy = uy * v; p.aim = { x: S.x + ax, y: S.y + ay };
    sh.from = { x: S.x, y: S.y };
  }
  // dt — игровые секунды. Возвращает false, когда выстрел отыграл целиком.
  function step(sh, dt) {
    if (!sh) return false;
    const A = sh.A, t0 = sh.t, tgt = sh.to;
    sh.t += dt;
    if (A.kind === 'beam') {
      const p = sh.parts[0];
      p.head = Math.min(1, sh.t / Math.max(1e-6, p.arrive));   // доля пути, пройденная светом
      // Урон раз в секунду после того, как луч дошёл; в конце луч ПРОСТО ОБРЫВАЕТСЯ, взрыва нет.
      for (let n = 1; n <= A.hits; n++) {
        const at = p.arrive + n;
        if (t0 < at && sh.t >= at) sh.flashes.push({ t: 0, x: tgt.x, y: tgt.y });
      }
      p.live = sh.t < p.arrive + A.time;
      p.done = !p.live;
    }
    for (const p of sh.parts) {
      if (p.done || sh.t < p.at) continue;
      if (!p.live && A.kind === 'burst' && sh.track && sh.src) relead(sh, p);   // турель ведёт цель: каждый снаряд — по свежему упреждению
      p.live = true;
      if (A.kind === 'burst') {
        p.x += p.vx * dt; p.y += p.vy * dt;
        // Долетел до своей точки прицеливания или выбрал дальность — взрыв с осколками.
        const toAim = (p.aim.x - p.x) * p.vx + (p.aim.y - p.y) * p.vy;
        if (toAim <= 0 || hyp(p.x - sh.from.x, p.y - sh.from.y) >= sh.range) {
          p.done = true; p.endT = sh.t;   // след трассера гаснет ещё TRACE с
          burst(sh, p.x, p.y, hyp(p.vx, p.vy));
        }
      } else if (A.kind === 'missile') {
        // Доворот на цель с ограничением turn рад/с — «корректирует курс по мере движения».
        let gx = tgt.x, gy = tgt.y;
        const T = sh.track && sh.track();
        if (T) { const L = leadPoint({ x: p.x, y: p.y }, { x: p.vx, y: p.vy }, T, { x: T.vx || 0, y: T.vy || 0, h: T.vh || 0 }, leadMissile(hyp(p.vx, p.vy))); gx = L.x; gy = L.y; }
        // рулит на нужную скорость (к точке встречи с нынешней скоростью), а не носом на цель: иначе боковой снос от стартовой дуги
        // не гасится и ракета проскакивает мимо (замер 2026-12-26: мимо даже неподвижной цели на 1 500 ед.)
        const gd = hyp(gx - p.x, gy - p.y) || 1, vs = Math.max(hyp(p.vx, p.vy), missileAccel() * 0.5);
        const dvx = (gx - p.x) / gd * vs - p.vx, dvy = (gy - p.y) / gd * vs - p.vy;
        const want = hyp(dvx, dvy) > 1e-6 ? Math.atan2(dvy, dvx) : Math.atan2(gy - p.y, gx - p.x);
        const diff = ((want - p.a + Math.PI) % TAU + TAU) % TAU - Math.PI;
        const lim = MISSILE_TURN[sh.tier - 1] * dt;   // предел поворота — по уровню (MISSILE_TURN)
        p.a += Math.max(-lim, Math.min(lim, diff));
        // Разгон от скорости корабля до скорости света со средним ускорением игры.
        const acc = missileAccel() * dt * Math.max(0, Math.cos(diff)) ** 2;   // тянет, когда нос смотрит, куда нужно (как корабли)
        p.vx += Math.cos(p.a) * acc; p.vy += Math.sin(p.a) * acc;
        const v = hyp(p.vx, p.vy);
        if (v > SHIP_LIGHT) { p.vx *= SHIP_LIGHT / v; p.vy *= SHIP_LIGHT / v; }
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.trail.push({ x: p.x, y: p.y, t: sh.t });
        while (p.trail.length && sh.t - p.trail[0].t > A.trail) p.trail.shift();
        // Дошла до цели или дальность иссякла — огненная вспышка.
        const gone = hyp(p.x - sh.from.x, p.y - sh.from.y) >= sh.range;
        if (gone || hyp(tgt.x - p.x, tgt.y - p.y) < v * dt * 1.5) {
          p.done = true;
          sh.booms.push({ t: 0, x: p.x, y: p.y });
        }
      }
    }
    for (const f of sh.flashes) f.t += dt;
    for (const b of sh.booms) b.t += dt;
    for (const g of sh.frags) { g.t += dt; g.x += g.vx * dt; g.y += g.vy * dt; }
    sh.flashes = sh.flashes.filter(f => f.t < FLASH);
    sh.booms = sh.booms.filter(b => b.t < BOOM);
    sh.frags = sh.frags.filter(g => g.t < g.life);
    return sh.parts.some(p => !p.done || (p.endT != null && sh.t - p.endT < TRACE)) || sh.flashes.length || sh.booms.length || sh.frags.length;
  }

  // Взрыв кинетического снаряда: вспышка и 3–5 осколков на небольшой радиус (слова пользователя).
  function burst(sh, x, y, speed) {
    sh.flashes.push({ t: 0, x, y });
    const n = FRAG_MIN + Math.floor(Math.random() * (FRAG_MAX - FRAG_MIN + 1));
    const reach = FRAG_R * hyp(sh.to.x - sh.from.x, sh.to.y - sh.from.y);
    const life = 0.3;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, k = 0.5 + Math.random() * 0.5;
      sh.frags.push({ t: 0, life, x, y, vx: Math.cos(a) * reach * k / life, vy: Math.sin(a) * reach * k / life });
    }
  }

  function draw(c, sh, map) {
    if (!sh) return;
    const A = sh.A, col = sh.color, k = map.k || 1, px = map.px;
    c.save();
    c.lineCap = 'round';
    if (A.kind === 'beam' && sh.parts[0].live) {
      // Луч тянется от корабля до фронта света, пока тот не дошёл; потом виден целиком.
      const p = sh.parts[0];
      const ex = sh.from.x + (sh.to.x - sh.from.x) * p.head;
      const ey = sh.from.y + (sh.to.y - sh.from.y) * p.head;
      const [x0, y0] = px(sh.from.x, sh.from.y), [x1, y1] = px(ex, ey);
      const w = Math.min(6, Math.max(2.2, A.width * sh.range * k)) * (0.85 + 0.15 * Math.sin(sh.t * 22));   // в пикселях: виден на любом масштабе
      c.globalAlpha = 0.28; c.strokeStyle = col.glow; c.lineWidth = w * 3.2;
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
      c.globalAlpha = 1; c.strokeStyle = col.body; c.lineWidth = w;
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    }
    if (A.kind === 'burst') for (const p of sh.parts) {          // следы трассеров: от орудия до снаряда (или места разрыва)
      if (!p.live) continue;
      const fade = p.done ? 1 - (sh.t - (p.endT || sh.t)) / TRACE : 1; if (fade <= 0) continue;
      const [x0, y0] = px(sh.from.x, sh.from.y), [x1, y1] = px(p.x, p.y);
      const g = c.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, col.body);
      c.globalAlpha = 0.55 * fade; c.strokeStyle = g; c.lineWidth = 1.4;
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    }
    c.globalAlpha = 1;
    for (const p of sh.parts) {
      if (!p.live || p.done) continue;
      if (A.kind === 'burst') {
        // Снаряд — короткая яркая черта по направлению полёта (трассер).
        // ВИДЕН НА ЛЮБОМ МАСШТАБЕ (слово пользователя 2026-12-19: «по аналогии с кораблём»): длина в пикселях 10…36, растёт с
        // приближением мягко, толщина постоянная; на конце — светящаяся головка.
        const sp = hyp(p.vx, p.vy) || 1, L = Math.min(36, Math.max(10, A.len * sh.range * k)) / k;
        const [x1, y1] = px(p.x, p.y);
        const [x0, y0] = px(p.x - p.vx / sp * L, p.y - p.vy / sp * L);
        c.globalAlpha = 0.4; c.strokeStyle = col.glow; c.lineWidth = 5;
        c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
        c.globalAlpha = 1; c.strokeStyle = col.body; c.lineWidth = 2;
        c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
        c.fillStyle = col.body; c.beginPath(); c.arc(x1, y1, 2.2, 0, TAU); c.fill();
      } else if (A.kind === 'missile') {
        // След траектории — гаснущий хвост по пройденным точкам.
        for (let i = 1; i < p.trail.length; i++) {
          const a = i / p.trail.length;
          const [ax, ay] = px(p.trail[i - 1].x, p.trail[i - 1].y);
          const [bx, by] = px(p.trail[i].x, p.trail[i].y);
          c.globalAlpha = 0.45 * a; c.strokeStyle = col.glow;
          c.lineWidth = Math.max(1, 3 * a);
          c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
        }
        // Сама ракета — вытянутое светящееся тело по курсу.
        const L = Math.min(44, Math.max(14, A.len * sh.range * k)) / k;   // в пикселях 14…44 — виден на любом масштабе
        const [x1, y1] = px(p.x, p.y);
        const [x0, y0] = px(p.x - Math.cos(p.a) * L, p.y - Math.sin(p.a) * L);
        c.globalAlpha = 0.5; c.strokeStyle = col.glow; c.lineWidth = 7;
        c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
        c.globalAlpha = 1; c.strokeStyle = col.body; c.lineWidth = 3;
        c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
      }
    }
    // Осколки кинетического снаряда — короткие искры, разлетающиеся от точки взрыва.
    for (const g of sh.frags) {
      const a = 1 - g.t / g.life;
      const [x1, y1] = px(g.x, g.y);
      const [x0, y0] = px(g.x - g.vx * g.life * 0.25, g.y - g.vy * g.life * 0.25);
      c.globalAlpha = a; c.strokeStyle = col.body; c.lineWidth = 1.4;
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    }
    // Вспышка: у кинетики — разрыв снаряда, у луча — укол в точке, куда он жжёт.
    for (const f of sh.flashes) {
      const a = 1 - f.t / FLASH, [x, y] = px(f.x, f.y);
      c.globalAlpha = a * 0.9; c.fillStyle = col.glow;
      c.beginPath(); c.arc(x, y, 5 * (1.6 - a), 0, TAU); c.fill();
      c.globalAlpha = a; c.fillStyle = col.body;
      c.beginPath(); c.arc(x, y, 2.2, 0, TAU); c.fill();
    }
    // Взрыв ракеты — огненная вспышка: растущий оранжевый шар с ядром цвета уровня.
    for (const b of sh.booms) {
      const a = 1 - b.t / BOOM, [x, y] = px(b.x, b.y), R = 16 * (1.4 - a);
      c.globalAlpha = a * 0.35; c.fillStyle = FIRE.glow;
      c.beginPath(); c.arc(x, y, R, 0, TAU); c.fill();
      c.globalAlpha = a * 0.8; c.fillStyle = FIRE.body;
      c.beginPath(); c.arc(x, y, R * 0.55, 0, TAU); c.fill();
      c.globalAlpha = a; c.fillStyle = col.body;
      c.beginPath(); c.arc(x, y, R * 0.22, 0, TAU); c.fill();
    }
    c.restore();
  }

  // Оборвать снаряд или ракету на месте (камень, детонация в потоке, сбита): кинетика — вспышка с осколками, ракета — огненный шар.
  function pop(sh, p) {
    if (!p || p.done) return;
    p.done = true; p.endT = sh.t;
    if (sh.A.kind === 'burst') burst(sh, p.x, p.y, hyp(p.vx || 0, p.vy || 0)); else sh.booms.push({ t: 0, x: p.x, y: p.y });
  }
  return { fire, step, draw, pop };
})();
