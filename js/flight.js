// ПОЛЁТ — ЯДРО ИГРЫ (План «Ядро игры», шаг 6, 2026-12-30): обход звезды, гравитация, шаг автопилота быстрого полёта, прикидка полёта и межзвёздный
// перелёт — без экрана, один код для страницы и (дальше) сервера. Прежде жил в js/system.js и js/galaxy.js вперемешку с рисунком; перенесён дословно.
// Мир полёта W даёт хозяин (экран системы — system.js flightW, сервер — свой): { sys, pos(тело, t), vel(тело, t), track(номер NPC, t), parkW — угловая
// скорость кружения у планеты, capAccel — предел гравитации (2 × разгон корабля) }. Константы и законы тяги — ships.js (accelAt, brakeSpeed, turnStep…).
const Flight = (() => {
  // Путевая точка обхода звезды: если отрезок «корабль → цель» проходит
  // через запретный радиус, ведём корабль через точку сбоку от звезды.
  // Пересчитывается каждый кадр, поэтому огибание получается плавным.
  function avoidStar(W, fx, fy, tx, ty) {
    const ex = W.sys.star.excl;
    const dx = tx - fx, dy = ty - fy, len2 = dx * dx + dy * dy;
    if (len2 < 1e-6) return null;
    const t = Math.max(0, Math.min(1, (-fx * dx - fy * dy) / len2));
    const cx = fx + dx * t, cy = fy + dy * t;
    const cd = Math.hypot(cx, cy);
    if (cd >= ex * 1.15 || t <= 0 || t >= 1) return null;
    let nx = cx, ny = cy, n = cd;
    if (n < 1e-3) { nx = -dy; ny = dx; n = Math.sqrt(len2); }
    const k = (ex * 1.6) / n;
    return { x: nx * k, y: ny * k };
  }

  // Гравитация в точке — настоящие μ звезды и планет (data.js MU_SUN, gen.js planetPhysics), 1/r².
  // Ближе настоящего радиуса тела не считаем (там была бы поверхность); сумма ограничена
  // 2 × тяги — страховка от рывка, если быстрый полёт пройдёт сквозь центр планеты.
  function gravityAt(W, x, y, t) {
    let gx = 0, gy = 0;
    const add = (bx, by, mu, rMin) => {
      const dx = bx - x, dy = by - y, r = Math.max(rMin, Math.hypot(dx, dy)), g = mu / (r * r);
      gx += dx / r * g; gy += dy / r * g;
    };
    add(0, 0, MU_SUN * W.sys.star.mass, W.sys.star.excl);
    for (const p of W.sys.planets) { const pp = W.pos(p, t); add(pp.x, pp.y, p.mu, p.rReal); }
    const g = Math.hypot(gx, gy), cap = 2 * W.capAccel;
    if (g > cap) { gx *= cap / g; gy *= cap / g; }
    return { x: gx, y: gy };
  }

  // Один шаг быстрого полёта — общий для живого корабля и прикидки (estimateFast).
  // f = {x, y, vx, vy, accel, maxSpeed, planet | target}. Пишет в f тягу (th, thx, thy) и
  // расход топлива fuelUsed (Δv = ∫тяга dt). Возвращает 'arrived', {jump: {x, y, h, R}} или undefined.
  const AP_TAU = 1.0, AP_ALIGN = 0.866;   // с: за сколько автопилот хочет выйти на нужную скорость (ДОПУЩЕНИЕ; меньше — резче и рыскает, больше — вялее)
  const AP_REV_HYST = 0.2;   // тормоз без разворота: смена ориентации тяги — когда другая ближе к носу с запасом 0,2 по косинусу (ДОПУЩЕНИЕ)
  function step(W, f, t, dt) {
    let tx, ty, tvx = 0, tvy = 0, stop = 0;
    if (f.planet) {
      const pp = W.pos(f.planet, t), pv = W.vel(f.planet, t);
      tx = pp.x; ty = pp.y; tvx = pv.x; tvy = pv.y; stop = f.planet.orbitR;
    } else {
      // цель — корабль NPC (target.follow — его номер): курс под его движение, точка цели едет вместе с ним
      const tk = f.target.follow != null ? W.track(f.target.follow, t) : null;
      if (tk) { f.target.x = tk.x; f.target.y = tk.y; tvx = tk.vx; tvy = tk.vy; }
      tx = f.target.x; ty = f.target.y;
    }

    const dist = Math.hypot(tx - f.x, ty - f.y);
    let ax = tx, ay = ty, remain = Math.max(0, dist - stop);
    const way = avoidStar(W, f.x, f.y, tx, ty);
    if (way) {
      ax = way.x; ay = way.y;
      remain = Math.hypot(way.x - f.x, way.y - f.y) + Math.hypot(tx - way.x, ty - way.y) - stop;
      tvx = tvy = 0;
    }

    // Сверхсветовой скачок: корабль разогнался до скорости света (f.maxSpeed), а до цели
    // дальше, чем путь торможения со световой, — он исчезает и сразу появляется на расстоянии
    // торможения от цели (со стороны, откуда летел; при обходе звезды — со стороны путевой
    // точки) с той же скоростью и дальше тормозит обычным профилем. Ближе — обычный полёт.
    const brake = stopDistance(f.maxSpeed, f.accel, AP_BRAKE); // путь торможения со скорости света (как планирует автопилот)
    if (Math.hypot(f.vx - tvx, f.vy - tvy) >= f.maxSpeed * 0.98 && remain > brake * 1.2) {
      const fx = way ? way.x : f.x, fy = way ? way.y : f.y;
      const fd = Math.hypot(fx - tx, fy - ty) || 1, R = stop + brake;
      const nx = (fx - tx) / fd, ny = (fy - ty) / fd;
      const jump = { x: f.x, y: f.y, h: Math.atan2(f.vy - tvy, f.vx - tvx), R };
      f.x = tx + nx * R; f.y = ty + ny * R;
      f.vx = tvx - nx * f.maxSpeed; f.vy = tvy - ny * f.maxSpeed;
      f.heading = Math.atan2(-ny, -nx);
      f.th = 0;
      return { jump };
    }

    const ad = Math.hypot(ax - f.x, ay - f.y) || 1, ux = (ax - f.x) / ad, uy = (ay - f.y) / ad;
    const g = gravityAt(W, f.x, f.y, t);
    // Профиль «разгон — крейсер — торможение»: скорость не больше той, с которой ещё
    // успеваем остановиться на оставшемся пути. Гравитация, тянущая вперёд (к цели),
    // съедает часть тормозной тяги — учитываем её в запасе торможения.
    const gPull = Math.max(0, g.x * ux + g.y * uy);
    // Ускорение растёт со скоростью (ships.js accelAt). Скорость, с которой ещё успеть остановиться, —
    // brakeSpeed на AP_BRAKE доли тяги (мягкое торможение); у самой цели — плавный подход ∝ остатку пути.
    const a0 = Math.max(f.accel * 0.12, f.accel - gPull / AP_BRAKE);
    const rvx = f.vx - tvx, rvy = f.vy - tvy, rv0 = Math.hypot(rvx, rvy);
    // Упреждение разворота: пока корабль разворачивается кормой вперёд (~π/TURN_RATE), он не тормозит —
    // планируем торможение по пути, который останется ПОСЛЕ разворота, иначе догоняем график на полной тяге.
    // тормоз без разворота (ниже, f.rev): довернуть нужно лишь до ближайшей из двух ориентаций — кормой или носом против скорости
    const dRev = f.heading == null ? 0 : Math.min(Math.abs(Math.atan2(Math.sin(f.heading - Math.atan2(-rvy, -rvx)), Math.cos(f.heading - Math.atan2(-rvy, -rvx)))), Math.abs(Math.atan2(Math.sin(f.heading - Math.atan2(rvy, rvx)), Math.cos(f.heading - Math.atan2(rvy, rvx)))));
    const lead = f.heading == null ? 0 : (1 - Math.cos(dRev)) / 2 * (Math.PI / (f.turnW || TURN_RATE) + 2 * (f.turnSpin || 0));
    const remainAhead = Math.max(0, remain - rv0 * lead);
    // не быстрее, чем остаток пути пролетается за поворот носа на четверть оборота (торможение — без разворота, f.rev): иначе на коротком скачке (луна у своей
    // планеты) корабль проскакивал цель, пока доворачивал нос (жалоба пользователя 2026-12-30: «научи лететь к луне … плавно садясь, а не летая вокруг да около»)
    const tQuarter = Math.PI / 2 / (f.turnW || TURN_RATE) + 2 * (f.turnSpin || 0);
    const vWant = Math.min(f.maxSpeed, f.cruise ?? Infinity, f.vSlow ?? Infinity, brakeSpeed(remainAhead, a0, AP_BRAKE), remain * 1.2 + 0.5, remain / tQuarter + 0.5);
    const aMax = accelAt(f.accel, rv0);
    // Нужная тяга: к желаемой скорости за AP_TAU секунды (а не за кадр), за вычетом гравитации. За кадр (0,05 с) любая мелкая боковая ошибка скорости
    // давала поправку полной тягой вбок — корабль на торможении бил то влево, то вправо, нос с инерцией перелетал, траектория шла зигзагом и камера
    // болталась (слово пользователя 2026-12-28; замер: при торможении нос ±40°, угловая скорость меняла знак 11 раз). С AP_TAU тяга сходит на нет по мере
    // приближения к нужной скорости — пропорциональное управление без перелётов.
    const tau = Math.max(dt, AP_TAU);
    const wx = (tvx + ux * vWant - f.vx) / tau - g.x, wy = (tvy + uy * vWant - f.vy) / tau - g.y;
    const need = Math.hypot(wx, wy);
    // Инерция и развороты: тяга — только вдоль носа, нос поворачивается не быстрее TURN_RATE.
    // Нос — туда, куда нужна заметная тяга (торможение — кормой вперёд), иначе по курсу (по скорости).
    const velDir = rv0 > 1e-3 ? Math.atan2(rvy, rvx) : Math.atan2(uy, ux);
    // Гистерезис: разворачиваться на тягу — когда поправка заметная (> 15% тяги), держать её — пока
    // не станет мелкой (< 5%); иначе нос рыскал от мелких коррекций.
    if (f.apBurn) { if (need < f.accel * 0.05) f.apBurn = false; } else if (need > f.accel * 0.15) f.apBurn = true;
    // в паузе между прожигами нос держит своё положение (прежде — по скорости, то есть вперёд, а прожиг торможения — назад: нос метался туда-обратно
    // на развороте, слово пользователя 2026-12-28 «болтается влево-вправо»); нос по скорости — только пока ещё не было ни одного прожига
    // ТОРМОЗ БЕЗ РАЗВОРОТА И У АВТОПИЛОТА (слово пользователя 2026-12-30: «корабль при торможении разворачивается задом, вроде же как разрешил передом тормозить,
    // перенося пламя вперёд»; правило ручного тормоза 2026-12-29): тяга вдоль носа вперёд или назад (f.rev — пламя у носа) — та ориентация, к которой нос ближе
    // (довернуть не больше ~90°); назад — только когда нужная тяга против скорости (торможение), разгон — носом вперёд. Запас AP_REV_HYST против дребезга.
    // Прежний вариант (режим по углу тяги к скорости) на боковых поправках переключал режим и крутил нос на 180° — у луны корабль не гасил скорость
    // (жалоба пользователя 2026-12-30 «корабль не может нормально сесть на луну»).
    // Короткий скачок (луна у своей планеты, ближняя станция): до цели ближе, чем корабль пролетит полной тягой за разворот на 180°, — разворачиваться незачем,
    // тяга той стороной, к которой нос ближе, и на разгоне (жалоба пользователя 2026-12-30: «научи лететь к луне с орбиты планеты с любой точки, плавно садясь,
    // а не летая вокруг да около»).
    const tFlip = Math.PI / (f.turnW || TURN_RATE) + 2 * (f.turnSpin || 0), shortHop = remain < aMax * tFlip * tFlip / 2;
    if (f.heading != null && need > 1e-9) { const hn = (Math.cos(f.heading) * wx + Math.sin(f.heading) * wy) / need, brk = shortHop || rv0 > 1 && wx * rvx + wy * rvy < 0;
      if (f.rev) { if (hn > AP_REV_HYST || !brk && hn > -AP_REV_HYST) f.rev = false; } else if (brk && hn < -AP_REV_HYST) f.rev = true; }
    const sgn = f.rev ? -1 : 1;
    const wantHead = f.apBurn ? Math.atan2(sgn * wy, sgn * wx) : f.heading != null ? f.heading : velDir;
    if (f.heading == null) f.heading = wantHead;
    turnStep(f, wantHead, dt, f.turnW ?? TURN_RATE, f.turnSpin ?? 0);   // поворот от разгона, инерция от массы (ships.js)
    const hx = Math.cos(f.heading), hy = Math.sin(f.heading);
    // Тяга — когда нос близок к нужному направлению (до 60°, плавно по cos²): «развернулся — потом жги»,
    // иначе тяга вбок раскручивает корабль вокруг цели.
    const cosA = need > 1e-9 ? sgn * (wx * hx + wy * hy) / need : 0;
    // тяга — только когда нос отклонён от нужного не больше ≈ 30° (AP_ALIGN): при 60° каждый прожиг толкал корабль вбок и раскачивал нос после разворота
    const th = cosA > AP_ALIGN ? Math.min(aMax, need) * cosA * cosA : 0;
    const thx = sgn * hx * th, thy = sgn * hy * th;
    f.vx += (thx + g.x) * dt; f.vy += (thy + g.y) * dt;
    // Скорость света — предел (относительно цели).
    const rv = Math.hypot(f.vx - tvx, f.vy - tvy);
    if (rv > f.maxSpeed) { f.vx = tvx + (f.vx - tvx) * f.maxSpeed / rv; f.vy = tvy + (f.vy - tvy) * f.maxSpeed / rv; }
    f.th = Math.min(th, aMax); f.thx = thx; f.thy = thy;
    f.fuelUsed = (f.fuelUsed || 0) + f.th * dt * f.accel / aMax; // по времени тяги: секунда стоит a₀
    f.x += f.vx * dt; f.y += f.vy * dt;
    // Не пускаем корабль внутрь запретного радиуса звезды.
    const sd = Math.hypot(f.x, f.y), ex = W.sys.star.excl;
    if (sd < ex) { f.x *= ex / sd; f.y *= ex / sd; }

    const rel = Math.hypot(f.vx - tvx, f.vy - tvy);
    if (f.planet) { if (dist < stop * 1.6 && rel < Math.max(3, stop * W.parkW * 2)) return 'arrived'; }
    else if (remain < 1.5 && rel < 6) return 'arrived';
  }

  // Прикидка быстрого полёта тем же шагом: время и топливо. s — корабль (положение, скорость, разгон, нос, разворот), t0 — время системы.
  // cruise — потолок скорости (окно полёта в точку), peak — наибольшая скорость в пути, tr — скорость и расстояние до звезды раз в секунду.
  function estimate(W, s, target, cruise, t0) {
    const f = { x: s.x, y: s.y, vx: s.vx, vy: s.vy, accel: s.accel, maxSpeed: s.maxSpeed, heading: s.heading, wTurn: s.wTurn || 0, turnW: s.turnW, turnSpin: s.turnSpin,
      planet: target.planet || null, target: target.planet ? null : Object.assign({}, target), fuelUsed: 0, cruise: cruise ?? null };   // копия: погоня сдвигает точку цели
    const DT = 0.1, tr = []; let peak = 0;
    for (let t = 0, n = 0; t < 600; t += DT, n++) {
      const r = step(W, f, t0 + t, DT); peak = Math.max(peak, Math.hypot(f.vx, f.vy));
      if (n % 10 === 0) tr.push([Math.round(Math.hypot(f.vx, f.vy) * KMS_PER_UNIT), Math.round(Math.hypot(f.x, f.y))]);
      if (r === 'arrived') return { t, fuel: f.fuelUsed, peak, tr };
    }
    return { t: Infinity, fuel: f.fuelUsed, peak, tr };
  }

  // МЕЖЗВЁЗДНЫЙ ПЕРЕЛЁТ — шаг кинематики (прежде — тело galaxy.js stepTravel). Режим тяги межзвёздный (ships.js deep*): a — ускорение корабля
  // В СИСТЕМЕ × мощность; торможение кончается у ГРАНИЦЫ системы назначения на скорости входа edgeSpeed (дальше — system.js jumpIn).
  // Меняет перелёт T на месте. Ответ: { burn — шла тяга, jumped — длина скачка (мировые ед.) или 0, arrived — у границы системы }.
  function travelStep(T, a, dt) {
    const c = SHIP_LIGHT, ve = edgeSpeed(a), edge = T.D - SYSTEM_RADIUS;
    const stopAt = v => edge - Math.max(0, deepStop(v, a, AP_BRAKE) - deepStop(Math.min(v, ve), a, AP_BRAKE));
    let dv, burn = false, jumped = 0;
    if (T.phase === 'accel') {
      dv = Math.min(deepAccelAt(a, T.v) * dt, c - T.v); T.v += dv; T.along += T.v * dt; burn = true;
      if (T.jumpU && T.jumpU < WARP_JUMP_U) {
        // «ЭКОНОМНО» — БЕЗ СКАЧКА: набрал крейсерскую скорость — дальше по инерции; пора тормозить — торможение.
        if (T.along >= stopAt(T.v)) T.phase = 'brake';
        else if (T.v >= T.jumpU * c) { T.v = T.jumpU * c; T.phase = 'cruise'; }
      } else if (T.v >= WARP_JUMP_U * c) {
        // Скачок: сразу на расстояние торможения от системы назначения.
        T.jumpFrom = T.along;
        T.along = Math.max(T.along, stopAt(T.v));
        T.phase = 'brake'; T.jumpAnim = 0;
        jumped = T.along - T.jumpFrom;
      }
    } else if (T.phase === 'cruise') {
      // По инерции: тяги нет, топливо на разгон не идёт. Пора тормозить — тормозим.
      dv = 0; T.along += T.v * dt;
      if (T.along >= stopAt(T.v)) T.phase = 'brake';
    } else {
      // Торможение до скорости входа; дальше — по инерции до границы системы.
      if (T.v > ve) { dv = Math.min(T.v - ve, AP_BRAKE * deepAccelAt(a, T.v) * dt); T.v -= dv; burn = true; }
      T.along += T.v * dt;
      if (T.along >= edge || T.v <= 0) return { burn, jumped, arrived: true };
    }
    return { burn, jumped, arrived: false };
  }

  return { avoidStar, gravityAt, step, estimate, travelStep, AP_TAU, AP_ALIGN };
})();
