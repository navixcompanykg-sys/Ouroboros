// АВТОРЕЙСЫ: колония сама гоняет корабль за ресурсом (ТЗ §8.18).
//
// Слова пользователя (2026-11-27): «для майнинга крипты нужен водород, его может подвозить корабль;
// нужно научить колонию использовать корабль для добычи ресурсов на ближних планетах автоматом
// с подвозом к колонии, со сканером ближайших планет в системах рядом, с учётом времени полёта
// и рентабельности, чтоб искать оптимальные планеты для забора ресурса».
// ТЗ §8.10 это предусматривал: игра — автосимулятор, приказы кораблям можно автоматизировать,
// и это легально — автоматизация даёт только скорость.
//
// НИЧЕГО СВОЕГО ЗДЕСЬ НЕ СЧИТАЕТСЯ. Съём с гекса — Ship.harvest/Ship.advance (100 водорода за съём,
// один гекс на планету за такт, все ресурсы гекса), выгрузка — Ship.unload, пища — Ship.recharge,
// время полёта — travelTime и warpEstimate из ships.js (те же, что у полёта на экранах). Модуль
// только решает, КУДА лететь, и ведёт корабль по фазам: туда → копать → обратно → выгрузить.
//
// Корабль в рейсе живёт по часам, как колония: фазы считаются по меткам времени, поэтому рейс идёт
// и когда игрок на другом экране или вовсе не заходил (догоняется при следующем визите).
const ROUTE = {
  HOP_SEC: 300,      // облёт постоянного маршрута (lineHop) — перелёт не дольше 5 минут (слово пользователя 2026-12-30: «если полёт долгий, проще подождать… не 10 минут, потом же назад летать, а 5 минут»)
  STOP_SEC: 30,      // ДОПУЩЕНИЕ (2026-12-09): к секундам пути до остановки маршрута — стоянка и разгрузка; выбор места вахты по добыче ÷ дорогу
  STARS: 6,          // ДОПУЩЕНИЕ: сканер смотрит свою систему и 6 ближайших звёзд...
  KPC: 1,            // ...не дальше 1 кпк (≈ 3 260 св. лет). Скачок мгновенный (§6.1), поэтому
                     // соседняя звезда стоит те же ~6 минут, что и дальняя: предел — дальность сканера
  LIFE_SPARE: 6,     // пищи в жизнеобеспечении сверх обратной дороги: час про запас
  MAX_TICKS: 144,    // ДОПУЩЕНИЕ: на месте не дольше суток за рейс, даже если трюм не забит
  MAX_EVENTS: 50000, // предохранитель догона за один вызов
  SYS_CRUISE: 0.2,   // ДОПУЩЕНИЕ: крейсерская авторейса по системе — доля пиковой скорости «Быстро»
  DRILL_KEEP_CRIT: 40, // ДОПУЩЕНИЕ: буров, которые не отдают рейсам по системе, пока нет производства
  CRIT_LOSS_DAYS: 6, // ДОПУЩЕНИЕ: дальний рейс в минус токенов — если критическое кончится раньше (с запасом на
                     // батареи для скачка и перелёт: при 3 сутках склад успевал опустеть, и здания разбирали)
  TP_LOAD: 0.25,     // ДОПУЩЕНИЕ: доля трюма сырья остановки, которую телепорт должен донести, чтобы звезда считалась досягаемой
  DRILL_MIN: 10,     // ДОПУЩЕНИЕ: меньше стольких единиц нужного за съём — бур не тратим
  FAR_STARS: 40,     // ДОПУЩЕНИЕ: дальний корабль (роль 'explorer', реактор) ищет маршрут среди 40 звёзд...
  FAR_KPC: 4,        // ...не дальше 4 кпк — за сырьём, которого нет у ближних (родий научного центра)
  FUEL_KEEP: 100,    // ДОПУЩЕНИЕ: батарей, которые колония не отдаёт кораблю на дальний рейс (на них её генератор)
};

// Что колония заказывает кораблю. Вес ресурса — сколько единицы цели он стоит:
//   crypto — сколько крипты намайнит из него майнинг-ферма: энергия единицы × COL.TOKEN_PER_EN (крипты за
//            энергию — из майнинг-фермы, одна валюта на игру);
//   e — энергия зданий в «водородах» (тритий ×3, антиматерия ×8, как жжёт генератор, COL.H2_PER_UNIT);
//   s, c, b — штуки сырья своей группы;
//   value — всё по эталону стоимости (RESOURCE_VALUE, крипта).
// Веса нужд колонии для цели 'need' (Colony.needs) — ставятся перед сканом и на каждой стоянке.
let ROUTE_NEED_W = {};
// Задания колонии, которые уже взяли ДРУГИЕ корабли (ключи сырья): этот корабль их не везёт.
let ROUTE_EXCL = {};
// КРИТИЧЕСКОЕ СЫРЬЁ (решение пользователя 2026-12-06: «научить за критическими ресурсами летать в
// соседние системы») — то, что колонии нужно на содержание и стройку, а в своей системе его нет
// ни на одной планете (на стартовой окраине так бывает с осмиридом). Веса ставит путевой лист перед
// сканом: нужное — 1, прочее — 0,02 (возьмёт, раз уж копает этот гекс).
let ROUTE_CRIT_W = {};
// Сколько критического сырья нужно (ставит путевой лист перед сканом): рейс копает только до этого
// количества, а не до полного трюма — иначе обратный перелёт с полным трюмом стоил 20 баков.
let ROUTE_CRIT_NEED = {};
const ROUTE_TARGETS = {
  need: { name: 'Нужды колонии', unit: 'ед. нужного', w: k => ROUTE_NEED_W[k] || 0 },
  crit: { name: 'Критическое сырьё', unit: 'ед. критического', w: k => ROUTE_CRIT_W[k] || 0.02 },
  crypto: { name: 'Крипта', unit: 'крипты', w: k => Colony.energyPerUnit(k) * COL.TOKEN_PER_EN },
  e: { name: 'Энергия', unit: 'водорода', w: k => COL_KEY_GROUP[k] === 'e' ? (COL.H2_PER_UNIT[k] || 1) : 0 },
  s: { name: 'Твёрдые', unit: 'ед.', w: k => COL_KEY_GROUP[k] === 's' ? 1 : 0 },
  c: { name: 'Твёрдые со дна', unit: 'ед.', w: k => COL_KEY_GROUP[k] === 'c' ? 1 : 0 },
  b: { name: 'Вода и биомасса', unit: 'ед.', w: k => COL_KEY_GROUP[k] === 'b' ? 1 : 0 },
  value: { name: 'Всё по ценности', unit: 'крипты', w: k => RESOURCE_VALUE[k] || 0 },
};

const Routes = (() => {
  const TICK = COL.TICK_MS;
  const H2 = () => Ship.HARVEST_H2;
  const fly = ship => shipStats(shipDesign(ship), Ship.fuelKeyOf(ship));   // на том топливе, что в баке

  // ---------- время в пути ----------
  // Внутри системы — travelTime (разгон до середины, торможение) на СРЕДНЕЕ расстояние между
  // орбитами √(a₁² + a₂²): планеты обегают звезду за минуты (год на 1 а. е. = 240 с), поэтому
  // расстояние в момент вылета ничего не говорит о следующем рейсе. ДОПУЩЕНИЕ.
  // Между звёздами — разгон до c и торможение (warpEstimate, режим «Быстро»: скачок мгновенный,
  // §6.1) плюс подход от края к планете назначения. Взлёт и посадка не считаются.
  // АВТОРЕЙС ПО СИСТЕМЕ — НЕ НА ПРЕДЕЛЕ (2026-12-07, пользователь: «зачем гнать по максимуму?»).
  // Расход идёт за секунду тяги, поэтому разгон до крейсерской, полёт по инерции и торможение
  // (на AP_BRAKE тяги) — топливо ∝ крейсерской скорости. Крейсерская — ROUTE.SYS_CRUISE от пиковой
  // скорости «Быстро» на этом пути: при 0,2 топлива впятеро меньше, а времени — в 2–3 раза больше;
  // перелёт по системе — секунды, такт добычи — 10 минут.
  function sysHop(fs, d) {
    const a = fs.accel;
    if (!(a > 0)) return { sec: Infinity, thrust: Infinity };
    if (!(d > 0)) return { sec: 0, thrust: 0 };
    const vPeak = Math.sqrt(2 * a * AP_BRAKE * d / (1 + AP_BRAKE));       // разгон полной, торможение AP_BRAKE
    const v = vPeak * ROUTE.SYS_CRUISE;
    const ta = v / a, tb = v / (AP_BRAKE * a), sa = v * ta / 2, sb = v * tb / 2;
    const coast = Math.max(0, d - sa - sb) / v;
    return { sec: ta + tb + coast, thrust: ta + AP_BRAKE * tb };          // thrust — секунды полной тяги
  }
  // ЛУНЫ (ТЗ §5.9): между планетой и её луной (или двумя лунами одной планеты) — среднее расстояние
  // между орбитами вокруг планеты √(ma₁² + ma₂²), у планеты ma = 0; с чужой планетой луна стоит там же,
  // где её планета (у луны a = a планеты).
  const famOf = p => p.moonOf != null ? p.moonOf : p.index;
  const sysDist = (fromP, toP) => famOf(fromP) === famOf(toP)
    ? Math.hypot(fromP.ma || 0, toP.ma || 0)
    : Math.sqrt(fromP.a * fromP.a + toP.a * toP.a);
  // ВЗЛЁТ (ТЗ §6.0): рейс стартует с поверхности — время и секунды полной тяги по takeoffSpec (ships.js),
  // тем же расчётом, что у игрока. Космический лифт рейсы пока не учитывают: его нельзя построить (План §0ж).
  const lift = (fs, fromP) => takeoffSpec(fromP, fs.accel, false);
  // ПОРТАЛЫ И УСКОРИТЕЛИ (ТЗ §8.36) — маршрут учитывает ближайшие: деж — один расчёт ноги на все рейсы.
  //   Портал: дом и цель связаны порталами (Colony.portalLink) — вместо разгона и торможения полёт к дальней
  //     станции у края своей системы (STATION_FAR_A радиуса) и от такой же у цели; проход бесплатный.
  //   Ускоритель у звезды отлёта: разгон начинается с 0,2 / 0,35 / 0,5 c (warpEstimate u0), тариф платит
  //     станция. Обратный путь считается своей ногой — без ускорителя, если у той звезды его нет («всегда
  //     думать о возвращении»: топливо на круг — сумма ног).
  // Кораблям больше Линкора ни то ни другое не доступно.
  const farHop = (fs, p) => sysHop(fs, Math.hypot(p.a || 0, STATION_FAR_A * SYSTEM_RADIUS));
  function warpLeg(fs, fromStar, toStar) {
    const decks = fs.decks || 0;
    const link = Colony.portalLink(fromStar, toStar, decks);
    if (link) return { portal: true };
    const acc = Colony.accelAt(fromStar, decks);
    const w0 = warpEstimate(fs, 'fast');
    if (!acc || !(acc.u > 0)) return { w: w0 };
    const w = warpEstimate(fs, 'fast', null, acc.u);
    // Тариф: энергия своего разгона на сбережённые секунды ÷ 5 (не меньше 0,17 на тонну).
    const F = FUEL[fs.fuelKey] || FUEL.energy1;
    const saved = Math.max(0, w0.accel - w.accel) * (fs.burnPerCycle || 0) * (F.yield || 0);
    const tariff = Colony.accelTariff(saved, fs.mass);
    if (Colony.energyHave(acc.col) < tariff) return { w: w0 };
    return { w, acc, tariff };
  }
  // pay — нога начинается сейчас: заплатить тариф ускорителя (только в момент вылета, не в прикидках).
  function legSec(fs, fromStar, fromP, toStar, toP, pay) {
    if (!(fs.accel > 0)) return Infinity;
    if (fromStar === toStar) {
      if (fromP.index === toP.index) return 0;
      return lift(fs, fromP).t + sysHop(fs, sysDist(fromP, toP)).sec;
    }
    const W = warpLeg(fs, fromStar, toStar);
    if (W.portal) return lift(fs, fromP).t + farHop(fs, fromP).sec + farHop(fs, toP).sec;
    if (pay && W.acc) Colony.energyPay(W.acc.col, W.tariff);
    return lift(fs, fromP).t + W.w.accel + W.w.brake + sysHop(fs, toP.a).sec;
  }
  // Время перелёта телепортом: подъём, к краю своей системы, от края чужой к телу (та же дорога, что у портала).
  const tpSec = (fs, fromP, toP) => lift(fs, fromP).t + farHop(fs, fromP).sec + farHop(fs, toP).sec;
  function warpFuel(fs, fromStar, toStar) {
    if (!(isFinite(fs.dv) && fs.dv > 0)) return 0;
    if (fromStar == null) return warpEstimate(fs, 'fast').fuel;
    const W = warpLeg(fs, fromStar, toStar);
    return W.portal ? 0 : W.w.fuel;
  }
  // ТОПЛИВО НА ПЕРЕЛЁТ — доля бака. Рейс летит «Быстро»: тяга всё время, каждая секунда тяги стоит
  // burnPerCycle единиц (вместе с пассивными системами); груз удлиняет полёт — значит и расход.
  // Между звёздами — скачок (warpEstimate) плюс подход к планете.
  function legFuel(fs, fromStar, fromP, toStar, toP) {
    if (!(fs.burnPerCycle > 0) || !(fs.fuelUnits > 0)) return 0;          // реактор кормит двигатели
    const per = fs.burnPerCycle / fs.fuelUnits;
    if (fromStar === toStar) return fromP.index === toP.index ? 0 : per * (lift(fs, fromP).thrust + sysHop(fs, sysDist(fromP, toP)).thrust);
    if (Colony.portalLink(fromStar, toStar, fs.decks || 0)) return per * (lift(fs, fromP).thrust + farHop(fs, fromP).thrust + farHop(fs, toP).thrust);
    return warpFuel(fs, fromStar, toStar) + per * (lift(fs, fromP).thrust + sysHop(fs, toP.a).thrust);
  }

  // ---------- ПИЩА ЗА СКАЧОК (ТЗ §7.0, 2026-12-13) ----------
  // Скачок мгновенный, но экипаж тратит пищу, как за путь со скоростью света игры (Ship.jumpTicks: 1 кпк = 1 305 тактов).
  // Портал пищи не тратит. jumpKpc — путь скачка между звёздами, jumpT — его такты (для проверок «хватит ли пищи»),
  // eatJump — списать в момент межзвёздного вылета.
  // ГДЕ КОРАБЛЬ В ПОЛЁТЕ (для рисования на картах, 2026-12-13): при вылете запоминаем, откуда и когда (route.leg), куда —
  // цель фазы (домой или r.dest), прилёт — r.until. Расчётов не меняет.
  const legFrom = (ship, t) => { if (ship.route) ship.route.leg = { star: ship.star, planet: ship.planet, t0: t }; };
  const FLY_PH = { out: 'dest', hop: 'dest', 'sup-out': 'dest', 'l-go': 'dest', 'l-hop': 'dest', back: 'home', 'sup-back': 'home', 'l-home': 'home' };
  // where(ship, now): { star, planet, landed } — стоит; { fly, from, to, k } — летит (k — доля пути по времени).
  function where(ship, now) {
    // нога автозадачи (js/autotask.js ship.leg): от, куда, доля пути
    if (ship.leg && !ship.route) { const L = ship.leg; return now < L.t1 ? { fly: true, from: L.from, to: L.to, k: Math.max(0, Math.min(1, (now - L.t0) / Math.max(1, L.t1 - L.t0))), t0: L.t0, t1: L.t1 }
      : { star: L.to.star, planet: L.to.planet, landed: true }; }
    const r = ship.route, ph = r && FLY_PH[r.phase];
    if (ph && r.leg && r.until > now) {
      const to = ph === 'home' ? r.home : r.dest;
      if (to) return { fly: true, from: { star: r.leg.star, planet: r.leg.planet }, to: { star: to.star, planet: to.planet },
        k: Math.max(0, Math.min(1, (now - r.leg.t0) / Math.max(1, r.until - r.leg.t0))), t0: r.leg.t0, t1: r.until };   // t0/t1 — для плавного рисунка (Npc.flyK)
    }
    // ДОЛЕТЕЛ, НО ПРИЛЁТ ЕЩЁ НЕ ЗАСЧИТАН (такт колонии — раз в 10 минут): в полёте у корабля нет тела (ship.planet = null), и карта
    // рисовала его в центре системы, у звезды (найдено 2026-12-19: «корабли NPC летают куда-то вообще»). До такта — у цели рейса.
    if (ph && ship.planet == null) {
      const to = ph === 'home' ? r.home : r.dest;
      if (to) return { star: to.star, planet: to.planet, landed: false };
    }
    return { star: ship.star, planet: ship.planet, landed: !!ship.landed };
  }
  const galNow = () => (typeof World !== 'undefined' && typeof World.galaxy === 'function' && World.galaxy()) || Colony.galaxyOf();
  function jumpKpc(fromStar, toStar, decks) {
    if (fromStar == null || toStar == null || fromStar === toStar) return 0;
    if (Colony.portalLink(fromStar, toStar, decks || 0)) return 0;
    const g = galNow(); if (!g) return 0;
    const a = g.stars[fromStar], b = g.stars[toStar];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }
  const jumpT = (fromStar, toStar, decks) => Math.ceil(Ship.jumpTicks(jumpKpc(fromStar, toStar, decks)));
  // ТЕЛЕПОРТ В РАСЧЁТЕ ПИЩИ (2026-12-14, «учим все корабли пользоваться телепортами»): накопитель УЖЕ заряжен на этот прыжок —
  // нога пищи не стоит (eatJump прыгнет телепортом). Не заряжен — считаем скачок, как раньше: иначе корабль ушёл бы без пищи.
  function tpOk(ship, fromStar, toStar) {
    const kpc = jumpKpc(fromStar, toStar, fly(ship).decks || 0); if (!(kpc > 0)) return false;
    const c = Ship.teleportCheck(partsTable(), ship, kpc);
    return !!(c && c.ok);
  }
  // НОГА КРУГА ТЕЛЕПОРТОМ (2026-12-15, слово пользователя «телепорт в клипер, заряжаемый на станции»): накопитель заряжается
  // дома (Ship.refuel) и на стоянке (свой реактор, Ship.tpCharge — час до полного), поэтому телепортом идёт ЛЮБАЯ нога, которую
  // полный накопитель достаёт с полным трюмом самого тяжёлого сырья круга. Прежде планировалась только первая нога, обратная
  // считалась скачком из жизнеобеспечения 1 ур. (сутки) — и клипер не доставал ни одной соседней звезды (0,10–0,27 кпк).
  const hasTp = ship => { const c = Ship.teleportCheck(partsTable(), ship, 1e-6); return !!(c && c.has); };
  function tpLeg(ship, fromStar, toStar, keys, frac) {
    const kpc = jumpKpc(fromStar, toStar, fly(ship).decks || 0); if (!(kpc > 0)) return false;
    const c = Ship.teleportCheck(partsTable(), ship, kpc); if (!c || !c.has) return false;
    if (keys == null) return c.E <= c.cap;   // с нынешним грузом: на остановке груз ограничен дальностью (tpRoom)
    const m = Math.max(1, ...keys.map(k => Colony.massOf(k) || 1));
    return TELEPORT.K * (c.mass + cargoCapacity(shipDesign(ship)) * (frac == null ? 1 : frac) * m) * kpc <= c.cap;
  }
  // ГРУЗ ПОД ДАЛЬНОСТЬ ТЕЛЕПОРТА: сколько тонн ещё можно взять, чтобы полный накопитель донёс корабль до toStar (Infinity — нога
  // не межзвёздная или телепорта нет).
  function tpRoomT(ship, fromStar, toStar) {
    const kpc = jumpKpc(fromStar, toStar, fly(ship).decks || 0); if (!(kpc > 0)) return Infinity;
    const c = Ship.teleportCheck(partsTable(), ship, kpc); if (!c || !c.has) return Infinity;
    return c.cap / (TELEPORT.K * kpc) - c.mass;
  }
  function eatJump(ship, fromStar, toStar) {
    const kpc = jumpKpc(fromStar, toStar, fly(ship).decks || 0); if (!(kpc > 0)) return null;
    // ТЕЛЕПОРТ В АВТОРЕЙСЕ (2026-12-13): накопитель заряжен на этот перелёт — прыжок им, пища в пути не тратится.
    // Время рейса остаётся временем скачка (допущение: подход к краю и от края ≈ разгон и торможение).
    const tp = Ship.teleportSpend(partsTable(), ship, kpc);
    if (tp && tp.ok) { ship.tpUsed = (ship.tpUsed || 0) + 1; return { need: 0, short: 0, tp: true }; }
    return Ship.jumpEat(partsTable(), ship, kpc);
  }

  // ---------- что даёт гекс за один съём ----------
  // Без генератора у колонии нечем жечь тяжёлое топливо — для цели «энергия» тогда ценен только
  // водород, сканер прочее не засчитывает.
  const weight = (target, gen) => target === 'e' && !gen ? (k => k === 'hydrogen' ? 1 : 0) : ROUTE_TARGETS[target].w;
  // share — доля гекса за съём шахтёрами корабля (Ship.mineShare): 50 / 70 / 100 % по уровню.
  function hexYield(hex, target, gen = true, share) {
    const out = Colony.shipOutput(hex, share), w = weight(target, gen);
    let vol = 0, mass = 0, tgt = 0;
    for (const k in out) { vol += out[k] * Colony.volOf(k); mass += out[k] * Colony.massOf(k); tgt += out[k] * w(k); }
    return { out, vol, mass, tgt, h2: out.hydrogen || 0 };
  }

  // ---------- оценка одного рейса ----------
  // Трюм пустой (корабль выгрузился у колонии), жизнеобеспечение полное (заряжено пищей колонии),
  // бак полный (заправлен со склада колонии, Ship.refuel). Сколько съёмов n влезет:
  //   по трюму — пока масса добычи не забьёт трюм (последний съём режется долей, как в harvest);
  //   по пище  — экипаж ест такт за тактом, на обратную дорогу и час запаса должно остаться;
  //   по сроку — не больше суток на месте (ROUTE.MAX_TICKS).
  // Цена рейса: 100 водорода за съём (Ship.HARVEST_H2) — переводится в единицы цели и вычитается
  // из привезённого; водород, которого гекс не даёт сам, корабль везёт от колонии.
  // Полёт ГРУЖЁНЫЙ: туда корабль везёт водород на съёмы, обратно — всю добычу. Масса груза
  // снижает разгон (Ship.loaded: ускорение и запас Δv × корпус / (корпус + груз)), поэтому
  // тяжёлая добыча — сверхплотные, битумы — возвращается заметно дольше, чем лёгкий водород.
  const kOf = (hull, t) => hull > 0 ? hull / (hull + Math.max(0, t)) : 1;
  function legs(fs, home, dest, hull) {
    const warp = dest.star.id !== home.star.id;
    const out = t => legSec(Ship.loaded(fs, kOf(hull, t)), home.star.id, home.planet, dest.star.id, dest.planet);
    const back = t => legSec(Ship.loaded(fs, kOf(hull, t)), dest.star.id, dest.planet, home.star.id, home.planet);
    const fOut = t => legFuel(Ship.loaded(fs, kOf(hull, t)), home.star.id, home.planet, dest.star.id, dest.planet);
    const fBack = t => legFuel(Ship.loaded(fs, kOf(hull, t)), dest.star.id, dest.planet, home.star.id, home.planet);
    const jOut = jumpT(home.star.id, dest.star.id, fs.decks), jBack = jumpT(dest.star.id, home.star.id, fs.decks);
    return { out, back, fOut, fBack, warp, hull, fs, tOut: out(0), tBack: back(0), jOut, jBack };
  }
  function estimate(tbl, ship, st, fs, L, hex, target, gen = true) {
    const y = hexYield(hex, target, gen, Ship.mineShare(ship));
    if (y.vol <= 0 || y.tgt <= 0) return null;
    if (!isFinite(L.tOut) || !isFinite(L.tBack)) return null;
    const life = Math.floor(Ship.lifeCap(tbl, st, ship) / (Ship.crew(ship) * COL.FOOD_PER_POP));
    // Скачок туда и обратно (такты пищи, ТЗ §7.0) — только из жизнеобеспечения: не влезает — рейса нет.
    const jT = (L.jOut || 0) + (L.jBack || 0), perPop = Ship.crew(ship) * COL.FOOD_PER_POP;
    const selfFuel = y.h2 >= H2();
    // Водород на съёмы, которого гекс не даёт, лежит в трюме и занимает место (объём 1).
    const carryPer = selfFuel ? 0 : H2() - y.h2;
    const byCargo = Math.max(1, Math.ceil((st.capacity - H2()) / (y.vol + carryPer * Colony.volOf('hydrogen'))));
    // Рейс за критическим сырьём — съёмов столько, чтобы набрать нужное, не больше.
    let critN = Infinity;
    if (target === 'crit') {
      let most = 0;   // по самому медленно набираемому из нужного, что этот гекс даёт
      for (const k in ROUTE_CRIT_NEED) if ((y.out[k] || 0) > 0) most = Math.max(most, Math.ceil(ROUTE_CRIT_NEED[k] / y.out[k]));
      if (most > 0) critN = most;
    }
    // Два прохода: сперва полёт порожним, потом — с массой того, что реально повезём.
    // СЪЁМОВ ЗА ТАКТ — ПО ЧИСЛУ ШАХТЁРОВ (2026-12-25, «учитывать это в оценке рентабельности добычи и маршрутов»): на месте все шахтёры
    // снимают разом (Ship.advance, harvestHere), такт стоянки даёт M съёмов. Допущение оценки: соседние гексы дают как лучший.
    const M = Math.max(1, Ship.miners(ship).length);
    let n = 0, tOut = L.tOut, tBack = L.tBack, byLife = 0, fill = 1;
    for (let pass = 0; pass < 2; pass++) {
      const flightTicks = Math.ceil((tOut + tBack) / (TICK / 1000)) + jT;
      byLife = life - flightTicks - ROUTE.LIFE_SPARE;
      if (byLife < 1) return { err: jT ? 'не хватит жизнеобеспечения на скачок' : 'не хватит жизнеобеспечения' };
      n = Math.min(byCargo, byLife * M, ROUTE.MAX_TICKS * M, critN);
      fill = Math.min(1, st.capacity / (n * y.vol));       // последний съём режется долей (по объёму)
      const h2Carry = selfFuel ? H2() : n * carryPer + H2();
      tOut = L.out(h2Carry * Colony.massOf('hydrogen'));
      tBack = L.back(n * y.mass * fill);
      if (!isFinite(tOut) || !isFinite(tBack)) return { err: 'гружёный не взлетит' };
    }
    // ТОПЛИВО РЕЙСА (решение пользователя: заправка не бесплатна — из трюма или со склада колонии).
    // Туда летит с водородом на съёмы, обратно — с добычей. На месте бак доливается из трюма тем
    // топливом, что дал гекс (у шаттла — тритий); остальное колония отдаёт со склада. Сжечь больше
    // бака за один перелёт нельзя.
    // БАК — НЕ ПРЕДЕЛ ПЕРЕЛЁТА (2026-12-06, рейсы в соседние системы): скачок к звезде стоит
    // 2,4…7 баков, а бак — 100 единиц на корабль. Сверх бака корабль везёт батареи в трюме и доливает
    // бак в полёте (burnFuel). Их масса тормозит разгон туда — поэтому второй проход с этой массой.
    const tank = Ship.tankOf(ship);
    const h2Out = (selfFuel ? H2() : n * carryPer + H2()) * Colony.massOf('hydrogen');
    let fOut = L.fOut(h2Out);
    const fBack = L.fBack(n * y.mass * fill);
    let fuelCarry = 0;
    if (tank && fOut + fBack > 1) {
      for (let pass = 0; pass < 2; pass++) {
        fuelCarry = Math.ceil((fOut + fBack - 1) * tank.units);
        fOut = L.fOut(h2Out + fuelCarry * Colony.massOf(tank.key));
      }
      fuelCarry = Math.ceil((fOut + fBack - 1) * tank.units);
    }
    if (!isFinite(fOut) || !isFinite(fBack)) return { err: 'гружёный не взлетит' };
    const fuelBurn = tank ? (fOut + fBack) * tank.units : 0;                  // единиц топлива за рейс
    const fuelHere = tank ? n * (y.out[tank.key] || 0) * fill : 0;           // гекс сам даёт топливо
    const fromHold = tank ? Math.min(fuelHere, fOut * tank.units) : 0;       // долив на месте
    // Сколько бака должно быть при вылете: туда + обратно минус то, что дольёт гекс.
    const fuelNeed = tank ? Math.max(fOut, fOut + fBack - fuelHere / tank.units) : 0;
    const gross = n * y.tgt * fill;
    const h2Cost = n * H2();
    // В единицах цели: водород на съёмы и сожжённое топливо (из трюма — минус к привезённому,
    // со склада — расход колонии; со склада своим кораблям бесплатно, но склад-то пустеет).
    const cost = h2Cost * weight(target, gen)('hydrogen') + (tank ? fuelBurn * weight(target, gen)(tank.key) : 0);
    const net = gross - cost;
    const sec = tOut + tBack + Math.ceil(n / M) * TICK / 1000;   // стоянка — такты, M съёмов за такт
    const goods = {};
    for (const k in y.out) goods[k] = y.out[k] * n * fill;
    goods.hydrogen = Math.max(0, (goods.hydrogen || 0) - h2Cost);
    if (!goods.hydrogen) delete goods.hydrogen;
    if (tank) { goods[tank.key] = Math.max(0, (goods[tank.key] || 0) - fromHold); if (!goods[tank.key]) delete goods[tank.key]; }
    // ПРИБЫЛЬ РЕЙСА В ТОКЕНАХ (2026-12-07, «корабль не должен уходить в минус»): привезённое по
    // RESOURCE_VALUE минус сожжённые батареи и буры (compValue). По ней рейс выбирают и отсекают.
    let goodsTok = 0; for (const k in goods) goodsTok += goods[k] * (RESOURCE_VALUE[k] || 0);
    const fuelTok = tank ? fuelBurn * compValue('energy', FUEL_KEYS.indexOf(tank.key) + 1) : 0;
    const drillTok = n * compValue('equip', 1);
    const profit = goodsTok - fuelTok - drillTok;
    // Пища на скачок — тоже цена рейса (по цене пищи 1 ур.).
    const foodTok = jT * perPop * compValue('food', 1);
    return { n, tOut, tBack, jOut: L.jOut || 0, jBack: L.jBack || 0, fOut, fBack, fuelBurn, fuelNeed, fuelCarry, fuelKey: tank && tank.key, sec, gross, net, perHour: net / (sec / 3600), goods, profit: profit - foodTok, goodsTok, fuelTok, drillTok, foodTok,
      h2Need: selfFuel ? H2() : Math.ceil(n * carryPer) + H2(), selfFuel, byCargo, byLife };
  }

  // ---------- СКАНЕР ----------
  // Своя система и ближайшие звёзды; на каждой планете — лучший гекс под цель. Итог по убыванию
  // чистой выгоды в час: то, что колония получит за час рейса за вычетом водорода на съёмы.
  const geoOf = (hs, hp, ds, dp) => ({ hs: hs.id, hp: { index: hp.index, a: hp.a, moonOf: hp.moonOf, ma: hp.ma },
    ds: ds.id, dp: { index: dp.index, a: dp.a, moonOf: dp.moonOf, ma: dp.ma } });
  function nearStars(gal, home, far) {
    return (gal.real || gal.stars).filter(s => s.id !== home.id)
      .map(s => ({ s, d: Math.hypot(s.x - home.x, s.y - home.y) }))
      .filter(x => x.d <= (far ? ROUTE.FAR_KPC : ROUTE.KPC))
      .sort((a, b) => a.d - b.d).slice(0, far ? ROUTE.FAR_STARS : ROUTE.STARS);
  }
  // Кэш скана: мир неподвижен (seed), оценка считается для пустого трюма и полного
  // жизнеобеспечения — значит для той же колонии, цели, корабля и таблицы она одна и та же.
  // Без кэша колония с авторейсом пересканировала 40 планет после каждого рейса.
  const scanCache = new WeakMap();
  function scan(tbl, ship, homeRef, target, env) {
    const hcol = env.colony(homeRef.star, homeRef.planet);
    const key = [homeRef.star, homeRef.planet, target, target === 'need' && hcol ? (N0 => JSON.stringify(N0.def) + JSON.stringify(N0.raw || {}))(Colony.needs(hcol)) + Object.keys(ROUTE_EXCL).join() : target === 'crit' ? JSON.stringify(ROUTE_CRIT_NEED) : '', !!(hcol && Colony.has(hcol, 'gen')), hcol ? (hcol.buildings || []).filter(b => !b.dead).length + (hcol.sites || []).length : 0, ship.design, Ship.fuelKeyOf(ship), Ship.crew(ship),
      FUEL.energy1.yield, FUEL.energy2.yield, FUEL.energy3.yield].join('|');
    let byTbl = scanCache.get(tbl);
    if (!byTbl) scanCache.set(tbl, byTbl = new Map());
    if (byTbl.has(key)) return byTbl.get(key).map(x => Object.assign({}, x));
    const rows = scanRaw(tbl, ship, homeRef, target, env);
    if (byTbl.size > 64) byTbl.clear();
    byTbl.set(key, rows);
    return rows.map(x => Object.assign({}, x));
  }
  function scanRaw(tbl, ship, homeRef, target, env) {
    const gal = env.galaxy();
    const hs = gal.stars[homeRef.star];
    const hp = sysBody(systemOf(hs), homeRef.planet);
    const st = Ship.stats(tbl, ship), fs = fly(ship);
    const home = { star: hs, planet: hp };
    const hc = env.colony(homeRef.star, homeRef.planet), gen = !!(hc && Colony.has(hc, 'gen'));
    // ОЦЕНКА РЕЙСА «НУЖДЫ» — ТОЙ ЖЕ МЕРКОЙ, ЧТО СЪЁМ НА МЕСТЕ (2026-12-29): гекс, на котором hexValue не тратит бур (нужного мало или нет вовсе — только
    // попутное с весом 0,02), рейса не даёт; нужное в оценке — не больше нужды (left). Без этого план вёз 3 288 осмирида при нужде 6, на месте бур
    // не тратился и рейс возвращался пустым — 80 % рейсов NPC за трое суток игры.
    let NEED_LEFT = null;
    if (target === 'need' && hc) { const N = Colony.needs(hc); ROUTE_NEED_W = Object.assign({}, N.w); NEED_LEFT = Object.assign({}, N.raw || {});
      for (const k in ROUTE_EXCL) { ROUTE_NEED_W[k] = Math.min(ROUTE_NEED_W[k] || 0, 0.02); delete NEED_LEFT[k]; } }
    const share = Ship.mineShare(ship);
    const out = [];
    // Путевой лист (цель 'need') — по планетам СВОЕЙ системы: между ними секунды, а скачок с грузом — часы.
    const stars = [{ s: hs, d: 0 }].concat(target === 'need' ? [] : nearStars(gal, hs));
    for (const { s, d } of stars) {
      const sys = systemOf(s);
      for (const p of sys.bodies) {                 // планеты и луны (ТЗ §5.9)
        if (!PLANET_TYPES[p.type].landable) continue;
        if (Colony.mineForeign(Colony.shipOwner(ship), s.id, p.index)) continue;   // чужая планета — не цель рейса; планета игрока для NPC — цель (mineForeign)
        const surf = env.surface(s.id, p.index);
        if (!surf) continue;
        const L = legs(fs, home, { star: s, planet: p }, st.mass);
        let best = null;
        for (const h of surf.hexes) {
          if (Colony.hexBuilt(s.id, p.index, h)) continue;   // под постройкой — закрыт для съёма (hexFree): план вёл на застроенный гекс, рейс возвращался пустым (2026-12-29)
          if (NEED_LEFT && !(hexValue(h, ROUTE_NEED_W, share, NEED_LEFT) > 0)) continue;
          const e = estimate(tbl, ship, st, fs, L, h, target, gen);
          if (!e || e.err) { if (e && e.err && !best) best = { err: e.err, hex: h }; continue; }
          if (NEED_LEFT) { let g = 0; for (const k in e.goods) { const wk = ROUTE_NEED_W[k] || 0; g += (wk >= 0.5 && NEED_LEFT[k] != null ? Math.min(e.goods[k], NEED_LEFT[k]) : e.goods[k]) * wk; }
            e.net -= e.gross - g; e.gross = g; e.perHour = e.net / (e.sec / 3600); if (!(e.net > 0)) continue; }
          if (!best || best.err || e.perHour > best.perHour) best = Object.assign(e, { hex: h });
        }
        if (!best) continue;
        out.push(Object.assign(best, { geo: geoOf(hs, hp, s, p), hull: st.mass, star: s.id, planet: p.index, q: best.hex.q, r: best.hex.r,
          name: p.name, sysName: s.name, kpc: d, home: s.id === hs.id && p.index === hp.index,
          gas: !!PLANET_TYPES[p.type].lowOrbit }));
        delete best.hex;
      }
    }
    return out.sort((a, b) => (a.err ? 1 : 0) - (b.err ? 1 : 0) || (b.perHour || 0) - (a.perHour || 0));
  }
  const best = (tbl, ship, home, target, env) => scan(tbl, ship, home, target, env).find(x => !x.err && x.net > 0) || null;

  // ---------- подготовка к вылету у колонии ----------
  // Выгрузить трюм, зарядить жизнеобеспечение, заправиться, взять водород на съёмы — только из
  // ИЗЛИШКА колонии: бронь энергоносителей (Colony.h2Reserve) не трогаем, на ней стоят здания.
  // Сырьё, которое есть хоть на одной планете СВОЕЙ системы (путевой лист летает только по ней).
  // Кэш по звезде: поверхности пересоздаются из seed, это дорого.
  const SYS_RAW = {};
  function systemRaw(star, env) {
    if (SYS_RAW[star]) return SYS_RAW[star];
    const have = {};
    if (env && env.galaxy && env.surface) {
      const sys = systemOf(env.galaxy().stars[star]);
      for (const p of sys.bodies) {
        if (!PLANET_TYPES[p.type].landable) continue;
        const s = env.surface(star, p.index); if (!s) continue;
        for (const h of s.hexes) for (const k in h.res) if (h.res[k] > 0) have[k] = true;
      }
    }
    return (SYS_RAW[star] = have);
  }
  // КРИТИЧЕСКОЕ СЫРЬЁ колонии: нужда по сырью (Colony.needs().raw), которого в СВОЕЙ системе нет
  // ни на одной планете. Путевой лист его не привезёт — только рейс к соседней звезде.
  function critOf(col, env) {
    // Содержание (keep) — и стройка (byQ.build): сырьё цели стройки, которого в своей системе нет вовсе
    // (родий на компоненты 2 ур. космодрома), иначе не привезти никак — прогон 2026-12-08: девять колоний
    // 20 суток ждали родий. В минус за стройкой не летим: «soon» в critPick смотрит только содержание.
    const N = Colony.needs(col), have = systemRaw(col.star, env), out = {};
    const raw = Object.assign({}, (N.byQ || {}).build || {}, N.keep || {});
    if (!Object.keys(have).length) return out;
    for (const k in raw) if (!have[k]) out[k] = raw[k];
    return out;
  }
  // Дальний рейс за критическим сырьём: лучшая планета ближних звёзд (сканер обычных целей их
  // видит), где гекс даёт хоть что-то из нужного. Нет критического или нигде его нет — null.
  // Сколько батарей вида k корабль может взять в рейс: трюм, бак (если залит этим) и излишек колонии.
  // Батареи колонии для рейса — сверх брони колонии без доли кораблей (Colony.compFree, fleet: false; ОДНА БРОНЬ 2026-12-14)
  // и не меньше прежнего ROUTE.FUEL_KEEP.
  // РЕЙС, КОТОРЫЙ САМ СЕБЕ ВЕЗЁТ ТОПЛИВО (слово пользователя 2026-12-25: «любой корабль должен проходить по содержанию маршрута с учётом его подвоза»): привезёт батарей
  // или сырья на них не меньше, чем сожжёт, — берёт и из брони, но оставляет колонии её расход батарей на сутки (на всё время рейса, если он дольше). FUEL_LOAN — такой рейс собирается сейчас.
  let FUEL_LOAN = null;
  const colFuel = (col, k) => { const have = (col.comp || {})[k] || 0, free = Math.min(have - ROUTE.FUEL_KEEP, Colony.compFree(col, k, { fleet: false }));
    return Math.max(0, FUEL_LOAN && FUEL_LOAN.col === col ? Math.max(free, Math.floor(have - (k === 'energy1' ? FUEL_LOAN.keep : 0))) : free); };
  // en — энергия рейса туда и обратно, give — что привезёт, sec — сколько длится. null — рейс себя батареями не обеспечит.
  function fuelLoan(col, env, en, give, sec, gone) {
    if (!(en > 0) || !isFinite(sec)) return null;
    let G = null; try { G = Colony.ledger(col, env.surface(col.star, col.planet)); } catch (e) { return null; }
    if (!(Colony.fuelBack(col, give) + Colony.fuelHome(col, G, gone) >= en)) return null;
    return { col, keep: G.energy.battOut * Math.max(COL.DAY_TICKS, Math.ceil(sec / (TICK / 1000)) + 1) / COL.DAY_TICKS };   // сутки — наименьшая норма запаса (RISK): с запасом лишь на время рейса 166 осталась без батарей, 107 → 29 жителей
  }
  const withLoan = (loan, fn) => { const was = FUEL_LOAN; FUEL_LOAN = loan; try { return fn(); } finally { FUEL_LOAN = was; } };
  function fuelAvail(ship, col, k) {
    const T = Ship.tankOf(ship), inTank = T && T.key === k ? shipEnergy(ship, T) / T.Y : 0;   // бак и заряд — в штуках
    return ((ship.cargo || {})[k] || 0) + inTank + colFuel(col, k);
  }
  // Топливо под режим рейса (FUEL_PRIORITY): первое по приоритету, которого хватает на need(k)
  // единиц; need не задан — первое, какое вообще есть. Нет ничего — топливо сборки.
  function pickFuel(ship, col, regime, need) {
    for (const k of FUEL_PRIORITY[regime]) {
      const have = fuelAvail(ship, col, k);
      if (have > 0 && (!need || have >= need(k) - 1e-9)) return k;
    }
    return null;
  }
  function critPick(tbl, ship, col, env) {
    const crit = critOf(col, env);
    for (const k in ROUTE_EXCL) delete crit[k];          // это задание уже взял другой корабль
    const keys = Object.keys(crit);
    if (!keys.length) return null;
    ROUTE_CRIT_W = {}; ROUTE_CRIT_NEED = {}; for (const k of keys) { ROUTE_CRIT_W[k] = 1; ROUTE_CRIT_NEED[k] = crit[k]; }
    // Межзвёздный рейс — сначала дорогое топливо: смотрим рейс на каждом виде, пока не найдётся тот,
    // которого хватает. Бак при этом не трогаем — меняем топливо только у выбранного рейса.
    const was = ship.fuelKey, picks = {};
    const tryKey = k => {
      ship.fuelKey = k;
      const p = scan(tbl, ship, { star: col.star, planet: col.planet }, 'crit', env)
        .find(x => !x.err && x.goods && keys.some(q => (x.goods[q] || 0) > 0));
      ship.fuelKey = was;
      return (picks[k] = p || null);
    };
    const units = k => { const p = tryKey(k), T = shipStats(shipDesign(ship), k); return p ? p.fuelNeed * T.fuelUnits : Infinity; };
    const k = pickFuel(ship, col, 'deep', units);
    let p = k ? picks[k] : (picks.energy3 || picks.energy2 || picks.energy1 || tryKey(Ship.fuelKeyOf(ship)));
    // Не хватает ни одного топлива — заказ генератору колонии: углеводородов столько, сколько нужно
    // этому рейсу, плюс то, что колония держит себе (col.wantEnergy читает genStep). ТОЛЬКО под рейс,
    // который полетит: выгодный или ради выживания. Прежде заказ шёл до проверки выгоды — колонии
    // наделали по 9–19 тыс. углеводородов на рейсы, отвергнутые как убыточные (прогон 2026-12-08).
    const N0 = Colony.needs(col), soon0 = !Colony.has(col, 'prod') || keys.some(q => (N0.keep || {})[q] > 0 && ((N0.days || {})[q] ?? Infinity) < ROUTE.CRIT_LOSS_DAYS);
    col.wantEnergy = k || !p || (p.profit < 0 && !soon0) ? {} : { 2: Math.ceil(units('energy2') * 1.1) + ROUTE.FUEL_KEEP }; col.wantEnergyT = col.t;   // +10 %: нужда растёт с грузом
    if (!p) return null;
    // ЧИСЛО СЪЁМОВ — ПО НАИБОЛЬШЕЙ ПРИБЫЛИ, не только под нужду: перелёт к соседу стоит десятки
    // тысяч токенов топлива, и рейс «за полусотней осмирида» уходил в минус. Пробуем нужду × 1…16.
    if (k) {
      const base = Object.assign({}, ROUTE_CRIT_NEED), T = shipStats(shipDesign(ship), k);
      for (const m of [2, 4, 8, 16]) {
        ROUTE_CRIT_NEED = {}; for (const q in base) ROUTE_CRIT_NEED[q] = base[q] * m;
        const p2 = tryKey(k);
        if (p2 && p2.profit > p.profit && fuelAvail(ship, col, k) >= p2.fuelNeed * T.fuelUnits) p = p2;
      }
      ROUTE_CRIT_NEED = base;
    }
    // В минус — только ради выживания: критическое кончится раньше, чем за CRIT_LOSS_DAYS суток.
    // Пока производства нет — его сырьё вложение, а не убыток: без производства нет буров и колонии конец.
    const N = Colony.needs(col), soon = !Colony.has(col, 'prod') || keys.some(q => (N.keep || {})[q] > 0 && ((N.days || {})[q] ?? Infinity) < ROUTE.CRIT_LOSS_DAYS);
    if (p.profit < 0 && !soon) { col.critNoted = 'убыточно'; return null; }
    if (k) Ship.setFuelKey(ship, k);
    p.crit = crit;
    return p;
  }
  // Сколько буров уходит за один съём: один бур уровня первого шахтёра (Ship.harvest — один шахтёр на гекс).
  function drillsPer(ship) {
    const m = Ship.miners(ship); return m.length ? { [m[0]]: 1 } : {};
  }
  // ЗА БУРАМИ — ЛЮБОЙ КОРАБЛЬ (2026-12-29): «нет буров» — рейс на биржу за ними (exchJob drill), как у корабля маршрута (drillTrip). Прежде путевой
  // лист ждал час и просил снова — у колоний без производства оба корабля стояли сутками при нужде в воде и богатых гексах рядом.
  const drillLack = err => /^нет буров/.test(err || '');
  const hasDrill = ship => Ship.hasDrill(ship);   // любой бур не выше уровня шахтёра (Ship.drillFor)
  function prepare(tbl, ship, col, pick, env) {
    if (pick.multi) {                                   // путевой лист: снимок нужд на этот вылет
      pick.need = Colony.needs(col);
      // Взятое другими кораблями из листа вычёркиваем (очередь заданий, needPick).
      if (Object.keys(ROUTE_EXCL).length) {
        pick.need = Object.assign({}, pick.need, { raw: Object.assign({}, pick.need.raw), w: Object.assign({}, pick.need.w) });
        for (const k in ROUTE_EXCL) { delete pick.need.raw[k]; pick.need.w[k] = Math.min(pick.need.w[k] || 0, 0.02); }
      }
      // Сырьё, которого в системе нет вовсе, из листа вычёркиваем: иначе лист не закрывается
      // никогда и корабль кружит по планетам до конца (прогон 2026-12-06: осмирида в стартовой
      // системе нет, корабль двое суток собирал реголит в ожидании). Нехватку такого сырья колония
      // видит в своём журнале — привезти его можно только из другой системы.
      const have = systemRaw(col.star, env);
      if (Object.keys(have).length) for (const k in pick.need.raw || {}) if (!have[k]) delete pick.need.raw[k];
    }
    // Что не влезло на склад даже после выброса ненужного — выбрасывается со счётом в отходах
    // колонии (col.waste), а не возвращается в трюме: иначе корабль кружил бы туда-обратно с тем
    // же грузом (прогон: сотни «рейсов» за сутки).
    Ship.unload(ship, col, true);
    Ship.recharge(tbl, ship, col);
    // Пищи в жизнеобеспечении — хотя бы на 6 съёмов, обратную дорогу и запас. Иначе корабль снимает
    // один гекс и разворачивается — и так сотни пустых рейсов (прогон: рейс каждые 10 минут, тритий
    // со склада уходил впустую).
    const stL = Ship.stats(tbl, ship);
    const backT = Math.ceil((pick.tBack || 0) / (TICK / 1000)) + (pick.jBack || 0), outT = Math.ceil((pick.tOut || 0) / (TICK / 1000)) + (pick.jOut || 0);
    // Скачок туда и обратно (ТЗ §7.0) — тоже из жизнеобеспечения.
    if (Ship.lifeTicks(tbl, ship, stL) < outT + backT + ROUTE.LIFE_SPARE + 6)
      return (pick.jOut || pick.jBack) && Ship.lifeCap(tbl, stL, ship) / (Ship.crew(ship) * COL.FOOD_PER_POP) < outT + backT + ROUTE.LIFE_SPARE + 6
        ? 'жизнеобеспечения корабля не хватит на скачок туда и обратно' : 'мало пищи на жизнеобеспечение — фермы колонии наработают';
    // Бак — со склада колонии (своему кораблю бесплатно, но склад расходуется) и из трюма.
    Ship.refuel(ship, col);
    // Сверх бака — батареи в трюм (их колония хранит в col.comp). Колонии оставляем FUEL_KEEP штук:
    // на них её генератор держит здания.
    const fuelNow = shipFuel(ship);
    if ((pick.fuelNeed || 0) > fuelNow + 1e-9) {
      const T = Ship.tankOf(ship);
      const want = T ? Math.ceil((pick.fuelNeed - fuelNow) * T.units) : 0;
      const inHold = T ? (ship.cargo || {})[T.key] || 0 : 0;
      const pool = col.comp || {}, spareB = T ? Math.max(0, (pool[T.key] || 0) - ROUTE.FUEL_KEEP) : 0;
      if (!T || inHold + spareB < want)
        return 'мало топлива: нужно ' + Math.round(pick.fuelNeed * 100) + ' % бака, есть ' + Math.round((fuelNow + inHold / ((T && T.units) || 1)) * 100)
          + ' % — на складе мало: ' + (T && FUEL[T.key] ? FUEL[T.key].name.toLowerCase() : 'топлива');
      const take = Math.max(0, want - inHold);
      if (take > 0) { pool[T.key] -= take; ship.cargo = ship.cargo || {}; ship.cargo[T.key] = inHold + take; }
    }
    // БУРЫ ШАХТЁРА (2026-12-07): съём стоит 1 «Оборудование» уровня шахтёра на каждого задействованного
    // шахтёра. Выгрузка у колонии отдала их на склад — берём обратно столько, сколько съёмов в рейсе
    // (путевой лист — до 20 стоянок), со склада колонии. Без буров копать нечем — рейс не начинается.
    const ms = Ship.miners(ship), per = drillsPer(ship);
    // путевой лист — до 20 стоянок, на каждой съёмы всеми шахтёрами (harvestHere, 2026-12-25): буров — 20 × шахтёров
    const trips = pick.multi ? 20 * Math.max(1, ms.length) : Math.max(1, pick.n || 1);
    // Пока нет производства, буры берегут под рейс за его сырьём (дальний, pick.crit): рейсам по
    // своей системе — только сверх ROUTE.DRILL_KEEP_CRIT (прогон 2026-12-07: два корабля тратили сто
    // стартовых буров на свою систему за три часа, и за осмиридом на производство было уже не с чем).
    // Бронь «Оборудования» на содержание здесь НЕ держим (проба 2026-12-08, Ярюмшар c): без буров шаттл
    // не возил осмирид и криолёд на то же содержание — колония вымерла, а не только потеряла космодром.
    // Дом заморожен ради очистных (col.ecoGoal, 2026-12-11): производства здесь не будет, бронь под его сырьё бессмысленна —
    // Варскну b держала 40 буров под невозможный дальний рейс за родием и голодала без реголита.
    // СОДЕРЖАНИЕ ВАЖНЕЕ БРОНИ ПОД ДАЛЬНИЙ РЕЙС (2026-12-13, гибель колоний NPC в игре — 11 из 12 за 10 суток): колонии без
    // производства держали последние 40 буров под дальний рейс, которого не было, корабли стояли «нет буров», реголит на
    // содержание не возил никто — ни шахты реголита, ни производства построить было не из чего, и колония гибла от голода.
    // Пул содержания пуст по какому-то сырью — бронь снимается: рейс за ним и есть самое срочное.
    let upShort = false; try { upShort = Object.keys(((Colony.needs(col) || {}).byQ || {}).upkeep || {}).length > 0; } catch (e) { upShort = false; }
    const keepCrit = !pick.crit && !Colony.has(col, 'prod') && !col.ecoGoal && !upShort ? ROUTE.DRILL_KEEP_CRIT : 0;
    ship.cargo = ship.cargo || {};
    // буры на съёмы рейса — только 1 уровня (слово пользователя 2026-12-25: «зачем держать буры 2–3 уровня, если на шахтёре 3 уровня
    // можно добывать и первыми бурами»): старшие берутся в работу на месте, только если уже лежат в трюме и окупаются (Ship.harvest, drillPick)
    { const top = ms[0] || 0, dk = Ship.drillKey(1), want = Math.ceil(trips * (per[top] || 0)) - (ship.cargo[dk] || 0);
      const can = Math.min(Math.max(0, want), Math.floor(((col.comp || {})[dk] || 0) - keepCrit));
      if (can > 0) { col.comp[dk] -= can; ship.cargo[dk] = (ship.cargo[dk] || 0) + can; } }
    // РЕЙС С ПРОВИЗИЕЙ — БЕЗ БУРОВ (2026-12-22): вахта голодна, а бур и водород нужны только на съём — круг идёт без съёма (lineLoop).
    if (pick.supply && ms.length && !hasDrill(ship)) return null;
    if (ms.length && !hasDrill(ship)) return 'нет буров для шахтёра (компонент «Оборудование» ' + ms[ms.length - 1] + ' ур.) — их делает производство';
    const have = (ship.cargo || {}).hydrogen || 0;
    // Путевой лист — много стоянок: водорода на съёмы берём с запасом (до 20 съёмов), если он есть.
    const want = Math.max(0, (ship.route && ship.route.target === 'need' || pick.multi ? Math.max(pick.h2Need, 20 * H2()) : pick.h2Need) - have);
    const spare = Math.max(0, (col.stock.hydrogen || 0) - Colony.h2Reserve(col));
    if (want > 0 && spare > 0) Ship.load(tbl, ship, col, 'hydrogen', Math.min(want, spare));
    // На ПЕРВЫЙ съём можно взять и из брони: корабль привезёт в десятки раз больше, а без этого
    // колония, у которой водород на исходе, не смогла бы за ним послать.
    const h = (ship.cargo || {}).hydrogen || 0;
    if (h < H2()) Ship.load(tbl, ship, col, 'hydrogen', H2() - h);
    if (((ship.cargo || {}).hydrogen || 0) < H2()) return 'нет водорода на первый съём (нужно ' + H2() + ' сверх брони колонии)';
    return null;
  }
  function depart(ship, pick, now, r) {
    Object.assign(r, { dest: { star: pick.star, planet: pick.planet, q: pick.q, r: pick.r, name: pick.name, sysName: pick.sysName },
      plan: { n: pick.n, net: pick.net, perHour: pick.perHour, tOut: pick.tOut, tBack: pick.tBack, fOut: pick.fOut || 0, fBack: pick.fBack || 0 },
      geo: pick.geo || null, hull: pick.hull || 0,
      phase: 'out', t0: now, until: now + pick.tOut * 1000, mined: 0, sheet: [], ticks0: Colony.tickAt(now),
      need: r.target === 'need' && pick.need ? pick.need : null,
      crit: pick.crit || null });
    r.plan.jBack = pick.jBack || 0;
    eatJump(ship, ship.star, pick.star);
    legFrom(ship, now); ship.mine = null; ship.landed = false; ship.planet = null;
  }
  // Путевой лист, а если у колонии есть КРИТИЧЕСКОЕ сырьё (в своей системе его нет) — сперва
  // дальний рейс за ним. Не собрался дальний рейс (мало топлива, пищи) — обычный путевой лист.
  function needPick(tbl, ship, col, env, fallback, T) {
    // БАЛАНС ОДНОГО КОРАБЛЯ (2026-12-07, «нужно научиться 1 кораблём и водород добывать, и критические
    // ресурсы, ведь водород тоже может стать критическим»): что кончится раньше — за тем и летим.
    // Нужное, которое есть в своей системе (водород — на газовых гигантах), кончается раньше
    // критического — сперва путевой лист по системе, дальний рейс подождёт.
    //
    // ОЧЕРЕДЬ ЗАДАНИЙ (2026-12-07, «отработаем систему заказов в очереди в виде заданий, которые берут
    // корабли, оценивая свои возможности»). Задание — сырьё колонии в нужде (Colony.needs: raw/keep,
    // срочность days); корабль, освобождаясь, берёт самое срочное СВОБОДНОЕ задание, которое ему по
    // силам, и бронирует его (col.jobsTaken[сырьё] = id корабля) — другие его не везут. Возможности:
    // корабль снабжения (роль 'sys') — только своя система; дальнее задание — если хватает топлива
    // (critPick). Встал без токенов (ship.unpaid) — заданий не берёт.
    const taken = col.jobsTaken = col.jobsTaken || {};
    for (const k in taken) if (taken[k] === ship.id) delete taken[k];      // своё прежнее — отпустили
    ROUTE_EXCL = {}; for (const k in taken) ROUTE_EXCL[k] = taken[k];
    if (shipCut(ship, col, env)) return { started: true };   // флот не по доходу — корабль разобран
    if (ship.unpaid) return { pick: null, ready: false, why: 'нет токенов на содержание корабля' };
    const N = Colony.needs(col), have = systemRaw(col.star, env);
    let sysDays = Infinity, critDays = Infinity;
    for (const k in N.keep || {}) {
      if (ROUTE_EXCL[k]) continue;
      const d = (N.days || {})[k] ?? Infinity; if (have[k]) sysDays = Math.min(sysDays, d); else critDays = Math.min(critDays, d);
    }
    const claim = keys => { for (const k of keys) taken[k] = ship.id; };
    for (const k in taken) if (String(k).startsWith('sub:') && taken[k] === ship.id) delete taken[k];
    // РОЛИ (слово пользователя 2026-12-25, Colony.fleetPlan): свободный корабль сначала закрывает вахту без корабля; торговый — биржа и задания станции, нечего —
    // копает; остальные — снабженцы главной колонии: маршруты добычи, излишек поселений, которого не хватает дома, путевой лист. Рейс на биржу чужой, пока есть торговый.
    if (subPost(tbl, ship, col, env, T != null ? T : (ship.at || 0))) return { started: true };
    const trader = Colony.dutyShip(col, 'trader'), trades = Colony.traders(col, [ship]).length > 0, mayTrade = !trader || trades;
    rawOffers(tbl, col, env); if (trader !== ship && rawJob(tbl, ship, col, env, T != null ? T : (ship.at || 0))) return { started: true };   // дело, выбранное общей развилкой
    if (trader !== ship && lineJob(tbl, ship, col, env, T != null ? T : (ship.at || 0))) return { started: true };   // постоянный маршрут
    if (shipRenew(tbl, ship, col, env)) return { started: true };                                 // лишний корабль разобран
    // ПОДВОЗ И ВЫВОЗ ПО ОЧЕРЕДИ (слово пользователя 2026-12-22: «пусть рейс чередует подвоз и вывоз на продажу»): привёз с субколонии — следующий рейс с излишком
    // на биржу. Склад переполняется, а батарей на вывоз ещё нет (exHold) — корабль ждёт их, а не жжёт на новый подвоз; к поселению летит, только если
    // у него есть то, чего не хватает дома.
    const T0 = T != null ? T : (ship.at || 0), turn = ship.supLast === 'pickup';
    col.exHold = false;
    if ((turn && mayTrade || trades) && exchJob(tbl, ship, col, env, T0)) return { started: true };
    if (trader !== ship && supplyJob(tbl, ship, col, env, T0, N.raw || {})) return { started: true };
    // биржа — только свободному кораблю: у колонии нет нужды в сырье (иначе корабли улетали торговать вместо подвоза — Працеце c погибла)
    if (mayTrade && trader !== ship && (!isFinite(sysDays) && !isFinite(critDays) || !Ship.hasMiner(ship)) && exchJob(tbl, ship, col, env, T != null ? T : (ship.at || 0))) return { started: true };
    const c = sysDays < critDays || sysOnlyShip(ship) ? null : critPick(tbl, ship, col, env);
    // Рейс по своей системе — сначала дешёвое топливо (FUEL_PRIORITY.sys).
    // Топливо — первое по приоритету «дешёвое первым», которого ХВАТАЕТ на этот рейс (иначе корабль
    // стоял «мало дейтерия» при сотнях углеводородов на складе).
    const sysFuel = () => {
      const was = ship.fuelKey;
      for (const k of FUEL_PRIORITY.sys) {
        if (!(fuelAvail(ship, col, k) > 0)) continue;
        ship.fuelKey = k;
        const p = fallback(), units = statsFullUnits(shipStats(shipDesign(ship), k));
        ship.fuelKey = was;
        if (p && !p.err && fuelAvail(ship, col, k) + ROUTE.FUEL_KEEP >= (p.fuelNeed || 0) * units) { Ship.setFuelKey(ship, k); return p; }
      }
      return fallback();
    };
    if (c) {
      const err = prepare(tbl, ship, col, c, env);
      if (!err) {
        claim(Object.keys(c.crit));
        // Счёт дальних рейсов за сырьём и куда летали — по нему ставят снабженца (supplyJob).
        col.critTrips = col.critTrips || {}; col.critTarget = col.critTarget || {};
        for (const k of Object.keys(c.crit)) {
          col.critTrips[k] = (col.critTrips[k] || 0) + 1;
          const sf = env.surface(c.star, c.planet), hx = sf && sf.hexes.find(h => h.q === c.q && h.r === c.r);
          const mine = hx ? Object.keys(COL_MINES).find(m => mineKeys(m, hx).includes(k)) : null;
          col.critTarget[k] = { star: c.star, planet: c.planet, name: c.name, q: c.q, r: c.r, mine };   // mine — вид вахтовой шахты
        }
        return { pick: c, ready: true };
      }
      if (!col.critNoted || col.critNoted !== err) { col.critNoted = err; Colony.note(col, 'Рейс за критическим сырьём (' + Object.keys(c.crit).join(', ') + ') к ' + c.name + ' не собран: ' + err); }
    }
    const p = sysFuel();
    // Задания по системе — бронируем то, что этот рейс везёт (снимок нужд при вылете — в prepare).
    // Бронируются ДВА самых срочных (ДОПУЩЕНИЕ): остальное этот корабль везёт попутно, но другой
    // корабль может взять их своим заданием — иначе первый освободившийся забирал бы всю очередь.
    if (p) {
      const N2 = Colony.needs(col), d = N2.days || {};
      claim(Object.keys(N2.raw || {}).filter(k => !ROUTE_EXCL[k] && have[k])
        .sort((a, b) => (d[a] ?? Infinity) - (d[b] ?? Infinity) || (N2.raw[b] || 0) - (N2.raw[a] || 0)).slice(0, 2));
    }
    return { pick: p, ready: false };
  }

  // ---------- запуск и снятие ----------
  // pick — строка сканера (полёт туда, куда выбрал игрок) или null — «лучшая, сама выбирает»:
  // тогда после каждого рейса колония сканирует заново и может сменить цель.
  function start(tbl, ship, col, target, pick, now, env) {
    if (ship.refit && !Colony.refitStep(ship, now)) return 'идёт перестройка корабля';   // корабль стоит на верфи
    const hauls = target === 'need' && shipRole(ship) === 'hauler';   // грузовой: шахтёра нет, его дело — биржа
    if (!hauls && !Ship.hasMiner(ship)) return 'нет модуля «Шахтёр»';
    if (!(fly(ship).accel > 0)) return 'у корабля нет двигателей';
    if (!(ship.landed && ship.star === col.star && ship.planet === col.planet)) return 'корабль должен стоять у колонии';
    if (hauls) return exchJob(tbl, ship, col, env, now) ? null : 'везти на биржу нечего' + (col.exWhy ? ': ' + col.exWhy : '');
    const home = { star: col.star, planet: col.planet };
    let p = pick, ready = false;
    let started = false;
    if (!p && target === 'need') ({ pick: p, ready, started } = needPick(tbl, ship, col, env, () => best(tbl, ship, home, target, env), now));
    if (started) return null;                         // начат рейс снабжения (ship.route уже стоит)
    else if (!p) p = best(tbl, ship, home, target, env);
    if (!p) return 'сканер не нашёл рентабельной планеты';
    if (p.err) return p.err;
    if (target === 'need' && !p.crit) p.multi = true;
    if (!ready) { const err = prepare(tbl, ship, col, p, env); if (err) return drillLack(err) && exchJob(tbl, ship, col, env, now, true) ? null : err; }
    ship.route = { home, target, auto: !pick, stop: false, trips: 0, last: null, sheet: [] };
    depart(ship, p, now, ship.route);
    Colony.note(col, 'Авторейс: ' + shipLabel(ship) + ' → ' + p.name + ' за «' + ROUTE_TARGETS[target].name.toLowerCase() + '»');
    env.placed(ship);
    return null;
  }
  // Снять с рейса: корабль доделывает текущий заход, возвращается к колонии, выгружается и
  // встаёт. Бросить его посреди пустоты нельзя — он не на чём не стоит.
  function stop(ship, now) {
    const r = ship.route; if (!r) return;
    r.stop = true;
    if (r.target === 'line') { if (r.phase === 'l-stay') r.next = now; return; }   // доделает остановку и вернётся
    if (r.phase === 'mine') leave(ship, now);
    if (r.phase === 'idle') ship.route = null;
  }

  const shipLabel = s => (s.design || 'корабль') + ' #' + s.id;
  // ПЕРЕЛЁТ АВТОЗАДАЧИ ИГРОКА (js/autotask.js): время (с) и доля бака той же дорогой, что авторейс (legSec / legFuel, груз — по массе трюма);
  // hopGo — вылет: бак (burnFuel), пища за скачок или телепорт (eatJump), корабль снят с тела; ответ — секунды пути.
  function hop(ship, to) {
    const G = galNow(); if (!G) return null; const a = G.stars[ship.star], b = G.stars[to.star]; if (!a || !b) return null;
    const sa = systemOf(a), sb = to.star === ship.star ? sa : systemOf(b);
    const fromP = sysBody(sa, ship.planet != null ? ship.planet : 0) || sa.planets[0], toP = sysBody(sb, to.planet); if (!fromP || !toP) return null;
    const fs = Ship.loaded(fly(ship), kOf(ship.hullT || 0, Ship.cargoMass(ship)));
    return { sec: legSec(fs, ship.star, fromP, to.star, toP), fuel: legFuel(fs, ship.star, fromP, to.star, toP) };
  }
  function hopGo(ship, to, now) {
    const h = hop(ship, to); if (!h) return Infinity;
    burnFuel(ship, h.fuel);
    if (to.star !== ship.star) eatJump(ship, ship.star, to.star);
    legFrom(ship, now); ship.mine = null; ship.landed = false; ship.planet = null;
    return h.sec;
  }
  // Обратная дорога считается по НАСТОЯЩЕЙ массе трюма в момент отлёта, а не по плану
  // (r.geo — орбиты и звёзды рейса, r.hull — масса корпуса; хранятся в рейсе, он сохраняется).
  function leave(ship, T) {
    const r = ship.route;
    let back = r.plan.tBack || 0;
    if (r.geo && r.hull > 0) {
      const g = r.geo, t = legSec(Ship.loaded(fly(ship), kOf(r.hull, Ship.cargoMass(ship))), g.ds, g.dp, g.hs, g.hp);
      if (isFinite(t)) back = t;
    }
    // Перед отлётом бак доливается из трюма — тем топливом, что дал гекс.
    Ship.refuel(ship, null);
    r.fBackNow = r.plan.fBack || 0;
    if (r.geo && r.hull > 0) {
      const g = r.geo, f = legFuel(Ship.loaded(fly(ship), kOf(r.hull, Ship.cargoMass(ship))), g.ds, g.dp, g.hs, g.hp);
      if (isFinite(f)) r.fBackNow = f;
    }
    if (r.geo) eatJump(ship, r.geo.ds, r.geo.hs);   // обратный скачок — пища за путь (ТЗ §7.0)
    legFrom(ship, T); ship.mine = null; ship.landed = false; ship.planet = null;
    r.phase = 'back'; r.until = T + back * 1000;
  }

  // Сжечь долю бака; ниже нуля не уходит (дотянул на остатке — ДОПУЩЕНИЕ: в рейс не выпускаем,
  // если бака не хватает, см. prepare/fuelNeed).
  function burnFuel(ship, frac) {
    const T = Ship.tankOf(ship);
    if (!(frac > 0) || !T) return;
    // Энергия на перелёт — доля полного запаса; жжётся штуками из бака (shipSpend).
    const E = frac * T.full;
    // Бака не хватает — долив в полёте из штук в трюме (их грузит prepare на дальний рейс).
    const short = E - shipEnergy(ship, T);
    if (short > 0) {
      const have = (ship.cargo || {})[T.key] || 0;
      const take = Math.min(have, Math.ceil(short / T.Y - 1e-9));
      if (take > 0) { ship.cargo[T.key] -= take; if (ship.cargo[T.key] <= 1e-9) delete ship.cargo[T.key]; ship.tank += take; }
    }
    shipSpend(ship, E, T);
  }

  // ---------- ПУТЕВОЙ ЛИСТ: облёт планет системы по нуждам колонии ----------
  // Решение пользователя: «научить шаттл летать по планетам системы и собирать нужные ресурсы для
  // колонии с разных планет, а не только энергоносители: выгоднее летать по разным планетам, собирая
  // гексы, чем сидеть на одной; колония формирует путевой лист при каждом вылете по своим нуждам».
  // На каждой стоянке: съём лучшего по нуждам свободного гекса (журнал гексов) → долив бака из трюма →
  // следующая планета системы, где корабль в этом такте ещё не брал (журнал корабля), — по ценности
  // нужного на секунду полёта. Свободных нет — ждёт такта на месте. Домой — когда трюм почти полон,
  // нужды закрыты, кончается пища, не хватает бака или прошли сутки (ROUTE.MAX_TICKS).
  // НУЖДЫ — СНИМОК ПРИ ВЫЛЕТЕ (r.need), в пути корабль с колонией не сверяется (решение пользователя:
  // «пока корабль на маршруте, он не сверяется с текущими реальными нуждами, как бы выполняя первое
  // задание — это снизит нагрузку на серверы при большом числе кораблей»). Остаток нужд = снимок
  // минус то, что уже в трюме.
  function remainingW(r, ship) {
    const N = r.need; if (!N) return { w: {}, done: true };
    const left = Object.assign({}, N.def), w = {};
    for (const k in ship.cargo || {}) { const g = COL_KEY_GROUP[k]; if (g && left[g] != null) left[g] -= ship.cargo[k]; }
    for (const g in COL_GROUPS) COL_GROUPS[g].forEach(k => { w[k] = left[g] > 0 ? N.w[k] : Math.min(N.w[k], 0.02 + (N.w[k] >= 2 ? 2 : 0)); });
    // Нужда ПО СЫРЬЮ (Colony.needs().raw, новая экономика): осмирид в трюме не закрывает нужду в
    // криольде, хотя группа у них одна. Пока такое сырьё не набрано — его вес держится, и лист
    // не закрыт.
    const rawLeft = {};
    for (const k in N.raw || {}) { const v = N.raw[k] - ((ship.cargo || {})[k] || 0); if (v > 0) { rawLeft[k] = v; w[k] = N.w[k]; } else w[k] = Math.min(w[k] || 0, 0.02); }
    return { w, left: rawLeft, done: !Object.keys(rawLeft).length && Object.values(left).every(v => v <= 0) };
  }
  // Бур тратится только на гекс, где есть НУЖНОЕ (вес ≥ 0,5): попутное (вес 0,02) само по себе
  // съёма не стоит — иначе буры уходили на реголит, которого у колонии сотни тысяч.
  // БУР ДОЛЖЕН ОКУПАТЬСЯ НУЖНЫМ (2026-12-29): нужного с гекса — не больше, чем его ещё нужно (left), и по RESOURCE_VALUE
  // не дешевле бура. Прежний порог «10 единиц нужного за съём» не пропускал родий никогда (4–8 за съём при цене 455).
  function hexValue(hex, w, share, left) {
    // СЕКТОР ПОЛЯ (2026-12-11): съём берёт ВЕСЬ улов сектора, поэтому бур окупает всё, что там выпадает, а нужное
    // считается по ожиданию (шанс × среднее), без округления вверх: 0,1 осмирида не становится единицей.
    if (hex.field) {
      const s0 = share == null ? COL.SHIP_MINE_K : share, o = {};
      for (const k in hex.res) o[k] = s0 * COL.MINE_K * (hex.res[k] || 0);
      let v = 0, all = 0, tok = 0;
      for (const k in o) { all += o[k]; tok += o[k] * (RESOURCE_VALUE[k] || 0); if ((w[k] || 0) >= 0.5) v += (left && left[k] != null ? Math.min(o[k], left[k]) : o[k]) * w[k]; }
      return all >= ROUTE.DRILL_MIN && tok >= compValue('equip', 1) ? v : 0;
    }
    const o = Colony.shipOutput(hex, share);
    let v = 0, got = 0;
    for (const k in o) {
      if ((w[k] || 0) < 0.5) continue;
      const q = left && left[k] != null ? Math.min(o[k], left[k]) : o[k];
      v += q * w[k]; got += q * (RESOURCE_VALUE[k] || 0);
    }
    // и окупать бур в токенах: всё, что снимется, по RESOURCE_VALUE — не дешевле бура
    let tok = 0; for (const k in o) tok += o[k] * (RESOURCE_VALUE[k] || 0);
    return got >= compValue('equip', 1) && tok >= compValue('equip', 1) ? v : 0;
  }
  // Улов ресурса k с гекса за съём — если съём под k окупает бур (hexValue); иначе 0. Одна мерка на выбор
  // остановки (lineStops), прикидку подвоза (est) и выбор гекса на месте (bestHexAt).
  const stopYield = (h, k, share) => hexValue(h, { [k]: 1 }, share) > 0 ? (h.field ? hexValue(h, { [k]: 1 }, share) : (Colony.shipOutput(h, share)[k] || 0)) : 0;
  function bestHexAt(star, planet, surf, w, T, share, left) {
    let best = null, bv = 0;
    for (const h of surf.hexes) {
      const v = hexValue(h, w, share, left); if (!(v > bv)) continue;       // сперва ценность, она дешевле проверки
      if (Ship.harvestReady({ hv: {} }, star, planet, h, T)) { bv = v; best = h; }   // гекс свободен в журнале гексов
    }
    return best ? { hex: best, v: bv } : null;
  }
  // Съём на текущей стоянке (по нуждам) и запись в путевой лист.
  function harvestHere(tbl, ship, T, env) {
    const r = ship.route, col = env.colony(r.home.star, r.home.planet);
    const surf = env.surface(ship.star, ship.planet); if (!surf) return null;
    if (!Ship.harvestReady(ship, ship.star, ship.planet, null, T)) return { wait: true };
    // ВСЕ СВОБОДНЫЕ ШАХТЁРЫ НА ЭТОЙ ПЛАНЕТЕ (слово пользователя 2026-12-25): прежде — один съём и сразу перелёт (decideNext текущую
    // планету не рассматривает), три шахтёра из четырёх летали без дела. Каждый съём — лучший гекс по ОСТАВШИМСЯ нуждам листа.
    let got = null;
    while (Ship.harvestReady(ship, ship.star, ship.planet, null, T)) {
      const R = remainingW(r, ship);
      const b = bestHexAt(ship.star, ship.planet, surf, R.w, T, Ship.mineShare(ship), R.left); if (!b) break;
      const g = Ship.harvest(tbl, ship, b.hex, ship.star, ship.planet, T);
      if (g.err) { got = got || g; break; }
      got = g;
      Ship.refuel(ship, null);                                   // бак — из трюма, тем, что дал гекс
      r.sheet.push({ name: r.dest.name, q: b.hex.q, r: b.hex.r, t: T, vol: Math.round(g.total || 0) });
      if (r.sheet.length > 40) r.sheet.shift();
      if (g.full) break;
    }
    return got || { none: true };
  }
  // Цена перелёта доля бака fr — в крипте батарей 1 ур. (одна мерка «улов дороже топлива» для рейса «нужды» и облёта маршрута)
  function hopCostOf(ship, fr) { const TK = Ship.tankOf(ship); return TK ? fr * TK.full / TK.Y * Ship.valueComp('energy', 1) : 0; }
  function decideNext(tbl, ship, T, env) {
    const r = ship.route, col = env.colony(r.home.star, r.home.planet);
    const st = Ship.stats(tbl, ship), fs = fly(ship), gs = env.galaxy().stars[r.home.star];
    const sys = systemOf(gs), hp = sysBody(sys, r.home.planet), cur = sysBody(sys, ship.planet);
    const k = kOf(st.mass, Ship.cargoMass(ship)), fsL = Ship.loaded(fs, k);
    const backSec = legSec(fsL, gs.id, cur, gs.id, hp), backF = legFuel(fsL, gs.id, cur, gs.id, hp);
    const backT = Math.ceil(backSec / (TICK / 1000));
    const R = remainingW(r, ship);
    const tired = Ship.lifeTicks(tbl, ship, st) <= backT + ROUTE.LIFE_SPARE;
    const full = Ship.cargoFree(tbl, ship, st) < 0.1 * st.capacity;
    const long = Colony.tickAt(T) - (r.ticks0 || Colony.tickAt(T)) >= ROUTE.MAX_TICKS;
    const noH2 = !hasDrill(ship);   // буры кончились — домой (прежде — водород на съём)
    r.geo = geoOf(gs, hp, gs, cur); r.hull = st.mass;
    r.plan.tBack = backSec; r.plan.fBack = backF;
    if (r.stop || full || R.done || tired || long || noH2) { r.why = r.stop ? 'снят' : full ? 'трюм' : R.done ? 'нужды закрыты' : tired ? 'пища' : long ? 'сутки' : 'буры'; leave(ship, T); return; }
    // Следующая стоянка: где в этом такте ещё не брали; ценность нужного / (секунды полёта + 10).
    // ПЕРЕЛЁТ ДОЛЖЕН ОКУПАТЬ ТОПЛИВО (2026-12-12): без этой проверки шахтёр Анзеол d прыгал между планетой и её
    // луной по нескольку раз за такт — взлёт с планеты 15 батарей, за сутки 2 000 батарей со склада, майнинг встал.
    // Улов на стоянке (нужное сырьё по RESOURCE_VALUE) должен быть дороже батарей на этот перелёт.
    const hopCost = fr => hopCostOf(ship, fr);
    const haulOf = h => { const o = Colony.shipOutput(h, Ship.mineShare(ship)); let v = 0;
      for (const k in o) if ((R.w[k] || 0) > 0.05) v += o[k] * (RESOURCE_VALUE[k] || 0); return v; };
    let best = null;
    for (const p of sys.bodies) {
      if (p.index === cur.index || !PLANET_TYPES[p.type].landable) continue;
      if (!Ship.harvestReady(ship, gs.id, p.index, null, T)) continue;
      const surf = env.surface(gs.id, p.index); if (!surf) continue;
      const b = bestHexAt(gs.id, p.index, surf, R.w, T, Ship.mineShare(ship), R.left); if (!b || b.v <= 0) continue;
      const sec = legSec(fsL, gs.id, cur, gs.id, p), f = legFuel(fsL, gs.id, cur, gs.id, p) + legFuel(fsL, gs.id, p, gs.id, hp);
      if (!isFinite(sec) || f > shipFuel(ship) + 1e-9) continue;
      if (haulOf(b.hex) <= hopCost(legFuel(fsL, gs.id, cur, gs.id, p))) continue;
      const score = b.v / (sec + 10);
      if (!best || score > best.score) best = { p, sec, f: legFuel(fsL, gs.id, cur, gs.id, p), score };
    }
    if (best) {
      r.dest = { star: gs.id, planet: best.p.index, q: null, r: null, name: best.p.name, sysName: gs.name };
      r.phase = 'hop'; r.until = T + best.sec * 1000; r.hopFuel = best.f;
      legFrom(ship, T); ship.mine = null; ship.landed = false; ship.planet = null;
      return;
    }
    // Свободных планет в этом такте нет — ждать такта здесь (журналы сбросятся), если тут есть что брать.
    const here = env.surface(gs.id, cur.index), hb = here && bestHexAt(gs.id, cur.index, here, R.w, (Colony.tickAt(T) + 1) * TICK, Ship.mineShare(ship), R.left);
    if (hb && hb.v > 0) { r.phase = 'wait'; r.next = (Colony.tickAt(T) + 1) * TICK; return; }
    r.why = 'нечего брать'; leave(ship, T);
  }

  // ---------- РЕЙС СНАБЖЕНИЯ (ТЗ §8.31, на новом сырье — 2026-12-07) ----------
  // Две работы одним рейсом: ОСНОВАТЬ снабженца (везём жителей и набор) или ОБМЕН с уже стоящим
  // (туда — то, что он просит, обратно — накопленное). Снабженец может стоять и в СОСЕДНЕЙ системе.
  // Съёма гексов нет — время и топливо считаются теми же legSec/legFuel, что у обычного рейса.
  // Груз — не тяжелее корпуса × SUP_LOAD: тяжёлый груз в межзвёздном перелёте съедает топливо
  // (пользователь: «нужно либо шире трюм, либо больше рейсов» — основание идёт в несколько рейсов).
  const SUP_LOAD = 1;   // ДОПУЩЕНИЕ
  const planetOf = (env, star, idx) => sysBody(systemOf(env.galaxy().stars[star]), idx);
  function supLeg(tbl, ship, env, fromStar, fromIdx, toStar, toIdx, cargoT) {
    const st = Ship.stats(tbl, ship), fsL = Ship.loaded(fly(ship), kOf(st.mass, Ship.cargoMass(ship) + (cargoT || 0)));
    const a = planetOf(env, fromStar, fromIdx), b = planetOf(env, toStar, toIdx);
    return { sec: legSec(fsL, fromStar, a, toStar, b), fuel: legFuel(fsL, fromStar, a, toStar, b) };
  }
  // Оборот «туда-обратно» в ТАКТАХ.
  function supRound(tbl, ship, env, fromStar, fromIdx, toStar, toIdx) {
    const leg = supLeg(tbl, ship, env, fromStar, fromIdx, toStar, toIdx);
    return isFinite(leg.sec) ? Math.ceil(2 * leg.sec / (TICK / 1000)) + 2 * jumpT(fromStar, toStar, fly(ship).decks) : Infinity;   // со скачком туда и обратно
  }
  // Топливо на оборот: по приоритету режима (своя система — дешёвое первым, межзвёздно — дорогое),
  // первое, которого хватает; сверх бака — батареи в трюм. legs(k) — { out, back } в баках на топливе k.
  function supFuel(ship, col, deep, legs) {
    const was = ship.fuelKey;
    for (const k of FUEL_PRIORITY[deep ? 'deep' : 'sys']) {
      ship.fuelKey = k;
      const L = legs(), units = shipStats(shipDesign(ship), k).fuelUnits, need = (L.out + L.back) * units;
      ship.fuelKey = was;
      if (!(fuelAvail(ship, col, k) >= need)) continue;
      Ship.setFuelKey(ship, k);
      Ship.refuel(ship, col);
      // Бака нет (двигатели целиком кормит реактор, Ship.tankOf → null) — топливо на оборот не нужно.
      // Без этой проверки прогон мира падал, как только такой корабль брал рейс снабжения (2026-12-09).
      const T = Ship.tankOf(ship);
      if (!T) return { k, L };
      const now = shipEnergy(ship, T) / T.Y;   // бак и заряд — в штуках
      const more = Math.ceil(need - now) - ((ship.cargo || {})[k] || 0);
      const add = Math.min(more, Math.floor(colFuel(col, k)));   // добор — без повторного выхода в бронь
      if (add > 0) { col.comp[k] -= add; ship.cargo = ship.cargo || {}; ship.cargo[k] = (ship.cargo[k] || 0) + add; }
      return { k, L };
    }
    return null;
  }
  // Запустить рейс снабжения. plan — Colony.subPlan (основать) или { pickup: true, star, planet, name }.
  function startSupply(tbl, ship, col, plan, now, env) {
    if (!(fly(ship).accel > 0)) return 'у корабля нет двигателей';
    if (!(ship.landed && ship.star === col.star && ship.planet === col.planet)) return 'корабль должен стоять у колонии';
    const to = planetOf(env, plan.star, plan.planet);
    if (!to) return 'планета не найдена';
    const deep = plan.star !== col.star;
    if (deep && sysOnlyShip(ship)) return 'корабль снабжения не ходит в другие системы';
    // СПЕРВА РАЗГРУЗИТЬСЯ И ЗАРЯДИТЬ ЖИЗНЕОБЕСПЕЧЕНИЕ.
    Ship.unload(ship, col, true);
    Ship.recharge(tbl, ship, col);
    // ГРУЗ: основание — набор (сырьё построек) первым, потом подвоз; обмен — что выделит база.
    const st = Ship.stats(tbl, ship);
    const sub = plan.pickup ? env.colony(plan.star, plan.planet) : null;
    const want = plan.pickup ? (sub ? Colony.subGrant(col, sub, Ship.cargoFree(tbl, ship, st)) : {}) : plan.exch ? Object.fromEntries(plan.sell.map(x => [x[0], x[1]])) : plan.take;
    const cap = st.mass * SUP_LOAD, gave = {};
    let mass = 0;
    for (const k of Object.keys(want)) {
      const room = Math.max(0, cap - mass) / Math.max(1e-9, Colony.massOf(k));
      const q = Ship.load(tbl, ship, col, k, Math.min(want[k], Colony.spareOf(col, k), room));
      if (q > 0) { gave[k] = q; mass += q * Colony.massOf(k); }
    }
    const pax0 = plan.pickup || plan.exch ? 0 : plan.pax;
    ship.pax = (ship.pax || 0) + pax0;                // вахта летит пассажирами (основание)
    // ТОПЛИВО: туда — с грузом, обратно — с тем же весом (вывоз; ДОПУЩЕНИЕ).
    const f = supFuel(ship, col, deep, () => {
      const out = supLeg(tbl, ship, env, col.star, col.planet, plan.star, plan.planet);
      return { out: out.fuel, back: out.fuel, sec: out.sec };
    });
    if (!f) { Ship.unload(ship, col, true); ship.pax -= pax0; return 'мало топлива на оборот'; }
    const out = supLeg(tbl, ship, env, col.star, col.planet, plan.star, plan.planet);
    if (!isFinite(out.sec)) { Ship.unload(ship, col, true); ship.pax -= pax0; return 'маршрут не проложен'; }
    if (Ship.lifeTicks(tbl, ship, Ship.stats(tbl, ship)) < Math.ceil(2 * out.sec / (TICK / 1000)) + 2 * jumpT(col.star, plan.star, fly(ship).decks) + ROUTE.LIFE_SPARE) {
      Ship.unload(ship, col, true); ship.pax -= pax0; return 'мало пищи на дорогу туда и обратно';
    }
    ship.route = { home: { star: col.star, planet: col.planet }, target: 'supply', sup: plan.exch ? 'exch' : plan.pickup ? 'pickup' : 'found', exPlan: plan.exch ? plan : undefined,
      stop: false, trips: 0, last: null, plan: { tOut: out.sec, tBack: out.sec, fOut: out.fuel, fBack: out.fuel },
      dest: { star: plan.star, planet: plan.planet, name: plan.name || to.name },
      sub: plan.pickup || plan.exch ? null : plan, gave, phase: 'sup-out', t0: now, until: now + out.sec * 1000 };
    if (deep) { const stP = Ship.stats(tbl, ship); legSec(Ship.loaded(fly(ship), kOf(stP.mass, Ship.cargoMass(ship))), col.star, planetOf(env, col.star, col.planet), plan.star, to, true); }   // вылет: тариф ускорителя (2026-12-29: рейс снабжения летал им даром)
    ship.supLast = plan.exch ? 'exch' : 'pickup';   // чередование подвоза и вывоза (needPick)
    eatJump(ship, col.star, plan.star);
    legFrom(ship, now); ship.mine = null; ship.landed = false; ship.planet = null;
    Colony.note(col, plan.exch ? 'Рейс на биржу: ' + shipLabel(ship) + ' → ' + plan.name : plan.pickup ? 'Рейс снабжения: ' + shipLabel(ship) + ' → ' + ship.route.dest.name + ' (подвоз и вывоз)'
      : 'Экспедиция: ' + shipLabel(ship) + ' → ' + ship.route.dest.name + ' — шахта за ' + plan.want.join(', '));
    env.placed(ship);
    return null;
  }
  // Прилёт к снабженцу: основать (если его ещё нет) или обмен.
  function supArrive(tbl, ship, T, env) {
    const r = ship.route;
    ship.star = r.dest.star; ship.planet = r.dest.planet; ship.landed = true;
    burnFuel(ship, r.plan.fOut);
    const surf = env.surface(r.dest.star, r.dest.planet);
    const home = env.colony(r.home.star, r.home.planet);
    const take = () => {                                    // выгрузить привезённое снабженцу
      const out = {};
      for (const k in r.gave || {}) {
        const q = Math.min(r.gave[k], (ship.cargo || {})[k] || 0);
        if (q <= 0) continue;
        ship.cargo[k] -= q; if (ship.cargo[k] <= 1e-9) delete ship.cargo[k];
        out[k] = q;
      }
      return out;
    };
    if (r.sup === 'exch' && home && typeof Npc !== 'undefined' && Npc.exArrive) {   // биржа: выставить взятое, выкупить нужное
      const st = Ship.stats(tbl, ship); Npc.exArrive(home, ship, r.exPlan, r.gave, () => Ship.cargoFree(tbl, ship, st), T);
    } else if (surf && home) {
      let sub = env.colony(r.dest.star, r.dest.planet);
      if (r.sup === 'found' && !sub && !Colony.foreign(Colony.colOwner(home), r.dest.star, r.dest.planet)) {   // чужая планета — не основываем (2026-12-13)
        ship.pax = Math.max(0, (ship.pax || 0) - r.sub.pax);
        sub = Colony.foundSub(home, r.sub, surf, T, take());
        env.putColony(r.dest.star, r.dest.planet, sub);
        r.founded = true;
      } else if (sub) {
        env.advanceColony(sub, r.dest.star, r.dest.planet, T);
        const got = take();
        for (const k in got) {
          if (RAW_ALL.some(x => x.key === k)) Colony.store(sub, k, got[k]);
          else { sub.comp = sub.comp || {}; sub.comp[k] = (sub.comp[k] || 0) + got[k]; }
        }
        Colony.subBuild(sub);
        // ЗАБИРАЕМ ИЗЛИШЕК — то, ради чего снабженец стоит (не тяжелее корпуса × SUP_LOAD).
        const give = Colony.subGive(sub), st = Ship.stats(tbl, ship);
        let mass = Ship.cargoMass(ship);
        for (const k of Object.keys(give).sort((a, b) => (RESOURCE_VALUE[b] || 0) - (RESOURCE_VALUE[a] || 0))) {
          const q = Math.min(give[k], Ship.cargoFree(tbl, ship, st) / Colony.volOf(k), Math.max(0, st.mass * SUP_LOAD - mass) / Colony.massOf(k));
          if (q <= 0) continue;
          sub.stock[k] -= q; Colony.add(ship.cargo = ship.cargo || {}, k, q); mass += q * Colony.massOf(k);
        }
      }
    }
    r.phase = 'sup-back'; r.until = T + r.plan.tBack * 1000;
    eatJump(ship, r.dest.star, r.home.star);
    legFrom(ship, T); ship.landed = false; ship.planet = null; ship.mine = null;
    return true;
  }
  // СНАБЖЕНЦЫ В ОЧЕРЕДИ ЗАДАНИЙ (needPick): за излишком поселения, которого не хватает дома (попутно везут ему просимое),
  // и основание за критическим сырьём, за которым дальние рейсы ходят уже не первый раз.
  // Возвращает true, если рейс снабжения начат (ship.route уже стоит).
  function supplyJob(tbl, ship, col, env, T, only) {   // only — нужды дома (Colony.needs().raw): летим лишь за ними
    const taken = col.jobsTaken = col.jobsTaken || {};
    const st = Ship.stats(tbl, ship);
    for (const sref of col.subs || []) {
      const key = 'sub:' + sref.star + ':' + sref.planet;
      if (taken[key] && taken[key] !== ship.id) continue;
      if (sref.star !== col.star && sysOnlyShip(ship)) continue;
      if (Colony.subShip(col, sref, FLEET)) continue;   // её возит приписанный корабль
      const sub = env.colony(sref.star, sref.planet); if (!sub) continue;
      env.advanceColony(sub, sref.star, sref.planet, T);
      const give = Colony.subGive(sub);
      if (Colony.massSum(give) < st.mass * SUP_LOAD * 0.5 || !Object.keys(give).some(k => only[k] > 0 && give[k] >= 1)) continue;
      const err = startSupply(tbl, ship, col, { pickup: true, star: sref.star, planet: sref.planet, name: sref.name }, T, env);
      if (!err) { taken[key] = ship.id; return true; }
    }
    if (sysOnlyShip(ship)) return false;
    // Вахту основывает только корабль маршрута, который там уже копает (lineLoop), — он и остаётся к ней приписан.
    return false;
  }
  // КУПЛЕННЫЙ У БАНКА КОРАБЛЬ ЛЕТИТ ДОМОЙ САМ (2026-12-22, Npc.shipBuy): выдан на станции с полным баком — обратная нога рейса снабжения ('sup-back'),
  // дома его ждут задания колонии. Топливо — первое по приоритету, полного бака которого хватает на дорогу. false — не долетит (покупка не состоится).
  function bringHome(tbl, ship, col, env, now) {
    const from = { star: ship.star, planet: ship.planet }, deep = from.star !== col.star; if (deep && sysOnlyShip(ship)) return false;
    let leg = null;
    for (const k of FUEL_PRIORITY[deep ? 'deep' : 'sys']) { ship.fuelKey = k; fillShipFuel(ship);
      const L = supLeg(tbl, ship, env, from.star, from.planet, col.star, col.planet); if (isFinite(L.sec) && (!shipTank(ship) || L.fuel <= 1)) { leg = L; break; } }
    if (!leg || !(Ship.lifeTicks(tbl, ship, Ship.stats(tbl, ship)) >= Math.ceil(leg.sec / (TICK / 1000)) + jumpT(from.star, col.star, fly(ship).decks) + ROUTE.LIFE_SPARE)) return false;
    ship.route = { home: { star: col.star, planet: col.planet }, target: 'supply', sup: 'bought', stop: false, trips: 0, last: null, plan: { tOut: 0, tBack: leg.sec, fOut: 0, fBack: leg.fuel },
      dest: { star: from.star, planet: from.planet, name: 'биржи' }, sub: null, gave: {}, phase: 'sup-back', t0: now, until: now + leg.sec * 1000 };
    eatJump(ship, from.star, col.star); legFrom(ship, now); ship.mine = null; ship.landed = false; ship.planet = null;
    return true;
  }
  // РЕЙС НА ОБЩУЮ БИРЖУ (План «Общая биржа…», слово пользователя 2026-12-16): план — Npc.exPlan (ближайшая торговая станция,
  // излишек на продажу лотами, выкуп нужного не дороже своей цены); исполнение — тот же рейс снабжения (startSupply, sup 'exch').
  // ЗА БУРАМИ — С МАРШРУТА (2026-12-22): все корабли колонии на маршрутах и ждут буров, свободного для биржи нет, и флот стоял навсегда. Летит один
  // (бронь jobsTaken.exch), маршрут ждёт его в route.back и продолжается с возвращением.
  function drillTrip(tbl, ship, col, env, T) {
    const line = ship.route, x = (col.jobsTaken || {}).exch;
    if (x && x !== ship.id && !FLEET.some(s => s.id === x && !s.dead && s.route && s.route.sup === 'exch')) delete col.jobsTaken.exch;   // бронь погибшего или снятого корабля
    if (line.stop || !exchJob(tbl, ship, col, env, T, true)) return false;
    ship.route.back = line; return true;
  }
  // ПРОСТАИВАЮЩИЙ КОРАБЛЬ МАРШРУТА ВЕЗЁТ ИЗЛИШКИ НА БИРЖУ (2026-12-22): склад по его сырью полон, круг не нужен; маршрут ждёт в route.back. Нет выгодного рейса —
  // следующая проба колонии через час.
  function idleTrip(tbl, ship, col, env, T) {
    const line = ship.route; if (Colony.dutyShip(col, 'trader') || line.stop || line.idleTick == null || line.nextLine || col.t - (col.exNone ?? -Infinity) < 6) return false;
    if (!exchJob(tbl, ship, col, env, T)) { col.exNone = col.t; return false; }
    ship.route.back = line; return true;
  }
  // РЕЙС НА БИРЖУ ОБЯЗАН ОКУПАТЬ СВОЁ ТОПЛИВО И ЖЕЧЬ ТОЛЬКО ЛИШНИЕ БАТАРЕИ (проба 2026-12-22: станция торговца в своей системе, простаивающие корабли летали
  // к ней каждые 10 минут ради мелочи — батареи 2396 за полсуток с 4 500 упали до 1 400, энергия в ноль, встали очистные, жителей стало 64 из 104). Выручка — по тому,
  // что влезет в этот рейс (масса и место), топливо — оба конца по энергии; батареи — сверх
  // единой брони (compFree), а везём то, что иначе пропадёт (plan.lost), или хотя бы полтрюма по заданиям (не мелочь каждые 10 минут), — сверх её ядра (plans: false, мера майнинг-фермы). Ядро для любого рейса пробовали: 2396 — 75 жителей. За бурами (drill) — без проверки: флот стоит.
  // Рейс любого корабля на биржу одним расчётом: выручка, топливо и то, что он сам привезёт на батареи. Им же решается второй торговый (shipBuyStep).
  function exchNet(tbl, ship, col, env, plan) {
    const st = Ship.stats(tbl, ship); let mass = st.mass * SUP_LOAD, room = Ship.cargoFree(tbl, ship, st), back = room, gain = 0, task = 0; const hold = room, give = {}, gone = {};
    for (const x of plan.sell) { const [k, n] = x, q = Math.floor(Math.min(n, mass / Math.max(1e-9, Colony.massOf(k)), room / Math.max(1e-9, Colony.volOf(k)))); if (!(q >= 1)) continue;
      gain += Npc.sellRev(x, q); gone[k] = q; task += Math.min(q, x[3] || 0) * Colony.volOf(k); mass -= q * Colony.massOf(k); room -= q * Colony.volOf(k); }
    for (const [k, n, bid, a] of (plan.back || []).concat(plan.buy)) { const q = Math.min(n, back / Math.max(1e-9, Colony.volOf(k))); gain += q * (bid - a); give[k] = (give[k] || 0) + q; back -= q * Colony.volOf(k); }
    const Tk = Ship.tankOf(ship); if (!Tk) return { net: gain, no: gain > 0 ? null : 'везти нечего' };
    const L = supLeg(tbl, ship, env, col.star, col.planet, plan.star, plan.planet), en = 2 * L.fuel * (Tk.full || 0);
    let free = 0; for (const l of [1, 2, 3]) free += Math.max(0, Colony.compFree(col, 'energy' + l, plan.lost >= CARGO_PER_MODULE || task >= hold / 2 ? { plans: false } : undefined)) * (COL.ENERGY_PER_COMP[l] || 0);
    const net = gain - en * COL.TOKEN_PER_EN; if (!isFinite(en) || !(net > 0)) return { net, no: 'рейс не окупает топлива: выручка ' + Math.round(gain) + ', топливо ' + Math.round(en * COL.TOKEN_PER_EN) };
    if (free >= en) return { net, no: null };
    // своего подвоза на топливо не хватает — докупает батареи или сырьё на них на станции, из выручки
    const own = fuelLoan(col, env, en, give, 2 * L.sec, gone), FB = !own && Npc.fuelBuy(col, en), dear = FB ? Math.max(0, FB.cost - en * COL.TOKEN_PER_EN) : 0, fb = FB && net - dear > 0 ? FB.buy : [];
    for (const x of fb) give[x[0]] = (give[x[0]] || 0) + x[1];
    const loan = own || (fb.length ? fuelLoan(col, env, en, give, 2 * L.sec, gone) : null); if (loan) { let f = 0; withLoan(loan, () => { for (const l of [1, 2, 3]) f += colFuel(col, 'energy' + l) * (COL.ENERGY_PER_COMP[l] || 0); }); if (f + shipEnergy(ship, Tk) >= en) return { net: net - (fb.length ? dear : 0), no: null, loan, buy: fb }; }
    return { net, no: 'нет лишних батарей: нужно энергии ' + Math.round(en) + ', свободно ' + Math.round(free) + ', привезёт на ' + Math.round(Colony.fuelBack(col, give)) + (loan ? ', батарей дома мало' : '') };
  }
  function exchJob(tbl, ship, col, env, T, drill) {
    if (typeof Npc === 'undefined' || !Npc.exPlan || ship.unpaid || !(cargoCapacity(shipDesign(ship)) > 0)) return false;   // без трюма (охрана) возить нечем: причина «выручка 0» затирала настоящую
    const taken = col.jobsTaken = col.jobsTaken || {}; if (taken.exch && taken.exch !== ship.id && !Colony.traders(col, [ship]).length) return false;   // торговым — каждому свой рейс
    const plan = Npc.exPlan(col, env.surface(col.star, col.planet), ship, sysOnlyShip(ship), drill); if (!plan) return false;
    const E = drill ? {} : exchNet(tbl, ship, col, env, plan), no = E.no; if (no) { col.exWhy = no; col.exHold = plan.lost >= CARGO_PER_MODULE && no.startsWith('нет лишних батарей'); return false; }
    if (E.buy && E.buy.length) plan.buy = E.buy.concat(plan.buy);   // топливо — первым, место под него есть всегда
    const err = withLoan(E.loan || null, () => startSupply(tbl, ship, col, Object.assign({ exch: true }, plan), T, env));
    if (!err) { if (!taken.exch) taken.exch = ship.id; col.exWhy = null; return true; }
    col.exWhy = err; return false;
  }
  // ---------- ПОСТОЯННЫЙ МАРШРУТ (ТЗ §8.32, решение пользователя 2026-12-08) ----------
  // Слова пользователя: «нужно учить и вахты строить и подвоз учитывать. Для этого нужно создать
  // функционал создания повторяющихся маршрутов, когда корабль постоянно курсирует между планетами
  // или постоянно добывает какой-то ресурс, включая посещение нескольких планет и добычу на них
  // разных ресурсов в рамках одного рейса».
  // Маршрут — кольцо: колония → остановка 1 → … → остановка N → колония, и так без конца, пока не
  // снимут. На каждой остановке свои ресурсы (stop.keys) и своё число съёмов (stop.n). На остановке:
  //   • стоит наша ВАХТА (снабженец, ТЗ §8.31) — отдаём ей привезённое и забираем её добычу;
  //   • вахты нет, а излишка колонии хватает на неё (Colony.subPlan) — везём набор и ставим её;
  //   • потом съём нужного шахтёром корабля, пока не выйдет stop.n съёмов, трюм, буры или пища.
  // Дома — выгрузка, счёт привезённого и снова в путь. ПОДВОЗ ЗАСЧИТЫВАЕТСЯ колонией: col.lines[id
  // корабля].rate — единиц в сутки по каждому ресурсу, по ФАКТУ с начала маршрута (до первого круга —
  // по прикидке). По нему проверка космодрома (Colony.autoStep) видит, что содержание закрыто подвозом.
  // Состояние — в ship.route (target 'line'), сохраняется вместе с флотом; функций туда не кладём.
  const LINE = {
    STAY: 36,    // ДОПУЩЕНИЕ: съёмов на остановке за круг по умолчанию (6 ч при одном шахтёре)
    WAIT: 1,     // тактов ожидания у колонии, если круг не собран (мало топлива, пищи, буров); решение — заново в следующий такт (слово пользователя 2026-12-29: «длинные ожидания — огромные потери»)
    BAD_LOOPS: 3, // ДОПУЩЕНИЕ: кругов без улова ресурса — и остановка за ним снимается (col.lineBad)
    STOCK_DAYS: 10, // ДОПУЩЕНИЕ: склад держит столько суток содержания по ресурсам маршрута — дальше круг не нужен
  };
  let FLEET = [];   // флот текущего Routes.tick — кому из кораблей отдать маршрут (снабженцу первым)
  const lineOf = col => (col.lines = col.lines || {});
  function setChargeProbe(fn) { Core.provide('charge', fn); }   // услуга ядра (npc.js chargeOffer)
  const planetAt = (env, star, idx) => { const gs = env.galaxy().stars[star]; return { gs, p: sysBody(systemOf(gs), idx) }; };
  // Ноги кольца: колония → остановки → колония. Туда — с грузом load0 (т), дальше — с полным трюмом
  // тяжелейшего из ресурсов маршрута (ДОПУЩЕНИЕ: худший случай, топлива с запасом).
  function lineLegs(tbl, ship, env, r, load0) {
    const st = Ship.stats(tbl, ship), fs = fly(ship), stops = r.line.stops;
    const keys = [].concat(...stops.map(s => s.keys));
    const fullT = st.capacity * Math.max(1, ...keys.map(k => Colony.massOf(k) / Math.max(1e-9, Colony.volOf(k))));
    const pts = [r.home].concat(stops, [r.home]), out = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = planetAt(env, pts[i].star, pts[i].planet), b = planetAt(env, pts[i + 1].star, pts[i + 1].planet);
      const fsL = Ship.loaded(fs, kOf(st.mass, i === 0 ? load0 : fullT));
      out.push({ sec: legSec(fsL, a.gs.id, a.p, b.gs.id, b.p), fuel: legFuel(fsL, a.gs.id, a.p, b.gs.id, b.p) });
    }
    return out;
  }
  // Прикидка подвоза за сутки: съёмы на остановках по лучшему гексу (на круг) ÷ длительность круга.
  function lineEstimate(tbl, ship, env, r, legsL) {
    const share = Ship.mineShare(ship), per = {};
    for (const s of r.line.stops) {
      const surf = env.surface(s.star, s.planet); if (!surf) continue;
      for (const k of s.keys) {
        let bestK = 0; for (const h of surf.hexes) bestK = Math.max(bestK, stopYield(h, k, share));
        per[k] = (per[k] || 0) + bestK * s.n;
      }
    }
    const sec = legsL.reduce((a, l) => a + l.sec, 0) + r.line.stops.reduce((a, s) => a + s.n, 0) * TICK / 1000;
    const vol = Object.values(per).reduce((a, v) => a + v, 0), cap = cargoCapacity(shipDesign(ship)), f = vol > cap ? cap / vol : 1;   // не больше трюма за круг
    const rate = {}; for (const k in per) rate[k] = sec > 0 ? per[k] * f * 86400 / sec : 0;
    return rate;
  }
  // Сводка маршрута у колонии — её читает проверка космодрома и интерфейс.
  // Топливо маршрута по факту: штуки, сожжённые кораблём (ship.burnU) с начала отсчёта, в сутки. Маршрут из старого
  // сохранения начинает отсчёт, когда его впервые увидели; меньше суток отсчёта — числа ещё нет (null).
  function burnRate(col, ship, L) {
    if (!L.burn0) { L.burn0 = Object.assign({}, ship.burnU || {}); L.burnT0 = col.t; }
    // ЗА ПОСЛЕДНИЕ СУТКИ-ДВОЕ (2027-01-01), а не с начала маршрута: расход прошлой недели держался в брони батарей ещё неделю после того, как круги стали реже
    if (!L.burnM) L.burnM = { t: col.t, u: Object.assign({}, ship.burnU || {}) };
    else if (col.t - L.burnM.t >= COL.DAY_TICKS) { L.burn0 = L.burnM.u; L.burnT0 = L.burnM.t; L.burnM = { t: col.t, u: Object.assign({}, ship.burnU || {}) }; }
    const d = (col.t - (L.burnT0 != null ? L.burnT0 : L.tick0)) / COL.DAY_TICKS;
    if (!(d >= 1)) return null;
    return Object.fromEntries(Object.keys(ship.burnU || {}).map(k => [k, ((ship.burnU[k] || 0) - (L.burn0[k] || 0)) / d]));
  }
  // «СКЛАД ПОЛОН» МАРШРУТА — СРОК ПО РИСКУ (Colony.riskDays, слово пользователя 2026-12-13), а не LINE.STOCK_DAYS (10 суток):
  // ресурс, который возит маршрут, держим на круг маршрута × запас.
  const stockDays = (col, k) => typeof Colony.riskDays === 'function' ? Colony.riskDays(col, k) : LINE.STOCK_DAYS;
  function lineBook(col, ship, r) {
    const L = r.line, days = Math.max(1e-9, (col.t - L.tick0) / COL.DAY_TICKS);
    const rate = {};
    // Засчитывается ТОЛЬКО привезённое: прикидка (est) — для интерфейса; маршрут, который ещё не сделал
    // круга (ждёт топлива), подвозом не считается — иначе космодром строился бы под обещание.
    for (const k of [].concat(...L.stops.map(s => s.keys))) rate[k] = L.loops > 0 ? (L.got[k] || 0) / days : 0;
    lineOf(col)[ship.id] = { keys: [].concat(...L.stops.map(s => s.keys)), stops: L.stops.map(s => s.name), stars: L.stops.map(s => s.star), loops: L.loops, rate, est: L.est || {}, measured: L.loops > 0,
      day: L.day || {}, loopFuel: L.crit ? {} : L.loopFuel || {},   // убыточный круг за критичным — свободным топливом, не бронью
     
      // время круга, сутки (ноги + стоянки) — по нему срок запаса того, что возит маршрут (Colony.riskDays)
      loopDays: ((L.legs || []).reduce((a, l) => a + (isFinite(l.sec) ? l.sec : 0), 0) + L.stops.reduce((a, s) => a + (s.n || 0), 0) * TICK / 1000) / 86400,
      // Топливо по факту, штук в сутки с начала круга (счётчик корабля ship.burnU); есть только после первого круга.
      burn: L.crit ? null : burnRate(col, ship, L) };   // расход маршрута — в брони содержания колонии (Colony.lineUpkeep)
  }
  // ПОСТОЯННЫЙ КРУГ (решение пользователя 2026-12-11: «делаем постоянные маршруты без пересчёта… маршруты
  // пересчитываются раз в 2 часа со смещением в 10 минут для каждой колонии, чтоб одновременно это не делать;
  // корабли завершают начатый маршрут и только вернувшись домой летят по новому заданию»). Всё, что зависит
  // только от остановок, считается ОДИН раз — при назначении круга: ноги (время и топливо, трюм полный —
  // худший случай), топливо круга для каждого вида батарей, путь с каждой остановки домой, прикидка подвоза
  // и РАСХОД МАРШРУТА В СУТКИ (топливо и пища экипажу) — его колония держит в брони содержания
  // (Colony.lineUpkeep: «содержание маршрута нужно закладывать в расходы содержания для его стабильности»).
  function linePlan(tbl, ship, env, r) {
    const L = r.line, was = ship.fuelKey, home = planetAt(env, r.home.star, r.home.planet);
    L.legs = lineLegs(tbl, ship, env, r, 0);
    L.fuelU = {};
    for (const k of ['energy1', 'energy2', 'energy3']) {
      ship.fuelKey = k;
      const f = lineLegs(tbl, ship, env, r, 0).reduce((a, l) => a + l.fuel, 0);
      L.fuelU[k] = isFinite(f) ? f * statsFullUnits(shipStats(shipDesign(ship), k)) : Infinity;
    }
    ship.fuelKey = was;
    L.back = L.stops.map(x => { const a = planetAt(env, x.star, x.planet); return legSec(fly(ship), a.gs.id, a.p, home.gs.id, home.p); });
    L.est = lineEstimate(tbl, ship, env, r, L.legs);
    // стоянка — такты: съёмы остановки идут всеми шахтёрами разом (lineStep, 2026-12-25), M съёмов за такт
    const loopSec = L.legs.reduce((a, l) => a + l.sec, 0) + stopTicks(ship, L.stops) * TICK / 1000;
    const deep = L.stops.some(x => x.star !== r.home.star);
    // Бронь — топливом, которое колония умеет делать для этого круга: своя система — дешёвые батареи, межзвёздный
    // круг — углеводороды (на них же идёт заказ генератору, col.wantEnergy). Первая проба 2026-12-11 брала самое
    // дорогое из годных: батареи 3 уровня колония сделать не могла, очередь содержания не закрывалась, и
    // автостройка за 30 суток не довела до космодрома ни одну колонию из 18.
    const fk = [deep ? 'energy2' : 'energy1'].concat(FUEL_PRIORITY[deep ? 'deep' : 'sys']).find(k => isFinite(L.fuelU[k])) || null;
    // круг без добычи — только снабжение вахты: летит по нужде, не чаще раза в сутки (как подвоз рабочих). Без этого прикидка давала
    // 930 кругов в сутки, и бронь 5224:0 держала 24,8 тыс. батарей (прогон 20→25 2026-12-18)
    const perDay = loopSec > 0 ? (L.stops.some(x => x.n > 0) ? 86400 / loopSec : Math.min(1, 86400 / loopSec)) : 0;
    L.day = { food1: Ship.crew(ship) * COL.FOOD_PER_POP * COL.DAY_TICKS };
    if (fk) { if (!L.crit) L.day[fk] = L.fuelU[fk] * perDay; L.loopFuel = { [fk]: L.fuelU[fk] }; }
    L.loopSec = loopSec;
    L.planned = true;
  }
  // Сдвиг пересчёта колонии внутри двухчасового окна: 10 минут (такт) × номер колонии по месту.
  // ===== ОКУПАЕМОСТЬ МАРШРУТА (слова пользователя 2026-12-18: «маршрут должен окупаться… для всех маршрутов; либо сокращать
  // маршрут, либо брать другой, либо дольше вести добычу, чтоб окупить, забивая трюм») =====
  // Даннузе-546 d: межзвёздный круг ни разу не летал, но его 10 266 углеводородов в сутки стояли в брони содержания, весь водород
  // колонии был заперт, генератор и майнинг стояли. linePay — за один круг: ценность улова (RESOURCE_VALUE, не больше трюма, без того,
  // что дом выбрасывает) против топлива, пищи экипажа и буров. Считается тем же linePlan, что и бронь колонии.
  // Тактов стоянки на круге: съёмы каждой остановки (x.n) идут всеми шахтёрами корабля разом — ⌈n ÷ шахтёров⌉ (2026-12-25).
  const stopTicks = (ship, stops) => { const M = Math.max(1, Ship.miners(ship).length); return stops.reduce((a, x) => a + Math.ceil((x.n || 0) / M), 0); };
  function stopCatch(env, col, s, share) {
    const surf = env.surface(s.star, s.planet), W = {}; if (!surf) return { vol: 0, val: 0 };
    for (const k of s.keys) W[k] = 1;
    let best = null, bv = 0;
    for (const h of surf.hexes) { const v = s.keys.reduce((a, k) => a + stopYield(h, k, share), 0); if (v > bv) { bv = v; best = h; } }
    if (!best) return { vol: 0, val: 0 };
    const out = surf.field ? Object.fromEntries(s.keys.map(k => [k, stopYield(best, k, share)])) : Colony.shipOutput(best, share);
    let vol = 0, val = 0;
    for (const k in out) { if (!(out[k] > 0) || Colony.dumping(col, k)) continue; vol += out[k]; val += out[k] * (RESOURCE_VALUE[k] || 0); }
    return { vol, val };
  }
  function linePay(tbl, ship, col, env, home, stops) {
    const R = { home, line: { stops } }, L = R.line; linePlan(tbl, ship, env, R);
    const share = Ship.mineShare(ship), cap = cargoCapacity(shipDesign(ship)), C = stops.map(x => stopCatch(env, col, x, share));
    const fly1 = L.legs.reduce((a, l) => a + l.sec, 0); if (!isFinite(fly1)) return { val: 0, cost: Infinity, net: -Infinity, C, cap, perDay: 0 };
    const path = [home].concat(stops, [home]); let jT = 0;
    for (let i = 1; i < path.length; i++) jT += path[i - 1].star === path[i].star || tpLeg(ship, path[i - 1].star, path[i].star, null) ? 0 : jumpT(path[i - 1].star, path[i].star, fly(ship).decks);
    const st = Ship.stats(tbl, ship), room = Ship.lifeCap(tbl, st, ship) / (Ship.crew(ship) * COL.FOOD_PER_POP) - Math.ceil(fly1 / (TICK / 1000)) - jT - ROUTE.LIFE_SPARE - 6;
    const n0 = stops.reduce((a, x) => a + x.n, 0), t0 = stopTicks(ship, stops), cut = t0 > 0 ? Math.max(0, Math.min(1, room / t0)) : 1;   // тактов стоянки — сколько даёт жизнеобеспечение
    const vol = stops.reduce((a, x, i) => a + C[i].vol * x.n * cut, 0), k = vol > cap ? cap / vol : 1;        // и трюм
    const val = stops.reduce((a, x, i) => a + C[i].val * x.n * cut * k, 0), n = n0 * cut * k;
    const fk = Object.keys(L.loopFuel || {})[0], fuel = fk ? L.loopFuel[fk] * compValue('energy', +fk.slice(-1)) : Infinity;
    const ticks = fly1 / (TICK / 1000) + jT + t0 * cut * k, food = Ship.crew(ship) * COL.FOOD_PER_POP * ticks * compValue('food', 1);
    const drill = n * compValue('equip', 1), cost = fuel + food + drill;
    return { val, cost, net: val - cost, fuel, food, drill, C, cap, n, room, perDay: (val - cost) * COL.DAY_TICKS / Math.max(1, ticks) };
  }
  // Круг, который окупается, из этих остановок: { stops, how } или null. k — поправка ценности по факту прошлых кругов (≤ 1).
  // Порядок: (1) как есть; (2) дольше копать — до полного трюма; (3) без самых убыточных остановок; (4) другие остановки на то же
  // сырьё (lineStops; убыточные помечены col.lineLoss для этой сборки — другая сборка может их взять). Остановки со своей вахтой и
  // с закладкой не снимаются: круг — их единственное снабжение.
  // КРИТИЧНОЕ ДЛЯ СОДЕРЖАНИЯ (слова пользователя 2026-12-18: «для критически важных ресурсов на содержание корабль отправляется, даже
  // если полёт убыточен, но есть свободные ресурсы на сам полёт»): сырьё, которого не хватает очереди «содержание» и чего своя добыча
  // не закроет (Colony.needs). Окупающегося круга за ним нет — летим в убыток (L.crit), но топливом СВЕРХ брони (fuelAvail): в бронь
  // содержания топливо такого круга не идёт и генератору не заказывается — иначе он сам запрёт водород колонии (Даннузе-546 d).
  // И СТАНЦИЯМ (2026-12-24): воду и реголит вахты снимали с маршрута «не окупает топливо», и клипер #2 двое суток стоял дома «подвоза хватает» при воде 4.
  const critKeys = col => new Set(Object.keys((Colony.needs(col).byQ || {}).upkeep || {}));
  // СКОЛЬКО КОПАТЬ НА КАЖДОЙ ОСТАНОВКЕ — ПО НЕХВАТКЕ (2026-12-24, вода станций): съёмов на круг столько же (Σ n), но делятся они так, чтобы запас сырья
  // маршрута вышел у станции на одинаковое число суток расхода (col.lineDay). Поровну клипер возил реголит и водород, которых на складе 6–9 тыс., а воды — 20.
  function lineQuota(col, L) {
    L.quota = null; if (!col.station || L.stops.length < 2) return;
    const day = col.lineDay || {}, cnt = {}, tot = {};
    for (const x of L.stops) for (const k of x.keys) { cnt[k] = (cnt[k] || 0) + 1; tot[k] = (tot[k] || 0) + x.n; }
    const y = k => tot[k] > 0 ? ((L.est || {})[k] || 0) * (L.loopSec || 0) / 86400 / tot[k] : 0, ok = k => day[k] > 0 && y(k) > 0 && !Colony.dumping(col, k);
    const fair = L.stops.map(x => x.n > 0 && x.keys.some(ok)), N = L.stops.reduce((a, x, i) => a + (fair[i] ? x.n : 0), 0); if (!(N > 0)) return;
    const at = D => L.stops.map((x, i) => fair[i] ? Math.max(0, ...x.keys.filter(ok).map(k => (D * day[k] - (col.stock[k] || 0)) / (y(k) * cnt[k]))) : x.n);
    const sum = a => a.reduce((t, v, i) => t + (fair[i] ? v : 0), 0);
    let lo = 0, hi = 1; while (sum(at(hi)) < N && hi < 1e6) hi *= 2;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (sum(at(m)) < N) lo = m; else hi = m; }
    L.quota = at(hi).map(v => Math.round(v));
  }
  const stopN = (L, i) => L.quota && L.quota[i] != null ? L.quota[i] : L.stops[i].n;
  function lineMakePay(tbl, ship, col, env, home, stops0, k) {
    const M = lineSeekPay(tbl, ship, col, env, home, stops0, k), cr = critKeys(col), has = new Set(M ? [].concat(...M.stops.map(x => x.keys)) : []);
    const miss = x => x.keys.filter(q => cr.has(q) && !has.has(q));
    const add = stops0.filter(x => x.n > 0 && miss(x).length).map(x => Object.assign({}, x, { keys: miss(x) }));
    if (!add.length) return M;
    const keep = stops0.filter(x => (x.plan || env.colony(x.star, x.planet)) && !add.some(y => y.star === x.star && y.planet === x.planet)).map(x => Object.assign({}, x, { keys: x.keys.slice() }));
    const stops = lineSort(env, col, keep.concat(add), ship), P1 = linePay(tbl, ship, col, env, home, stops);
    if (!(P1.val > 0)) return M;                       // не довезёт ничего (жизнеобеспечения не хватает на съём) — лететь незачем
    Colony.note(col, 'Маршрут ' + shipLabel(ship) + ': ' + add.map(x => x.keys.map(rawLabel).join(', ')).join('; ') + ' — нужно на содержание, летит и в убыток, свободным топливом');
    return { stops, crit: true, P: P1 };
  }
  function lineSeekPay(tbl, ship, col, env, home, stops0, k) {
    const cp = a => a.map(x => Object.assign({}, x, { keys: x.keys.slice() })), fixed = x => !!x.plan || !!env.colony(x.star, x.planet);
    const pay = a => { const P = linePay(tbl, ship, col, env, home, a); P.ok = P.val * k >= P.cost; P.net = P.val * k - P.cost; return P; };
    // ДОЛЬШЕ КОПАТЬ: съёмов вдвое, вчетверо… пока круг не окупится; предел — трюм (доля остановки) и жизнеобеспечение
    const longer = (a, P, m) => a.map((x, i) => { if (!(x.n > 0) || !(P.C[i].vol > 0)) return x;
      const top = Math.floor(Math.min(P.cap / a.length / P.C[i].vol + 1, P.room / a.length)); return top > x.n ? Object.assign({}, x, { n: Math.min(top, x.n * m) }) : x; });
    const tryIt = a => { const P = pay(a); if (P.ok) return { stops: a, how: null, P }; let net = P.net;
      if (P.C) for (let m = 2, was = ''; m <= 256; m *= 2) { const b = longer(a, P, m), sg = b.map(x => x.n).join(); if (sg === was) break; was = sg;
        const Q = pay(b); if (Q.ok) return { stops: b, how: 'копает дольше — съёмов ' + b.map(x => x.n).join(' + '), P: Q }; net = Math.max(net, Q.net); }
      return { stops: null, net }; };
    const label = a => a.map(x => x.keys.map(rawLabel).join(', ')).join('; '), tell = m => Colony.note(col, 'Маршрут ' + shipLabel(ship) + ' не окупает топливо: ' + m);
    let cur = cp(stops0), held = [];
    for (let pass = 0; pass < 4 && cur.length; pass++) {
      let r = tryIt(cur); if (r.stops) { if (r.how) tell(r.how); return r; }
      const out = []; let left = cur;
      while (left.some(x => !fixed(x)) && left.length > 1) {          // сокращаем: снимаем ту, без которой круг выгоднее всего
        const opt = left.map((x, i) => fixed(x) ? null : { i, r: tryIt(left.filter((y, j) => j !== i)) }).filter(Boolean)
          .sort((a, b) => (b.r.stops ? 1 : 0) - (a.r.stops ? 1 : 0) || (b.r.net ?? (b.r.P || {}).net ?? -Infinity) - (a.r.net ?? (a.r.P || {}).net ?? -Infinity))[0];
        out.push(left[opt.i]); left = left.filter((y, j) => j !== opt.i);
        if (opt.r.stops) { markLoss(ship, col, out); tell('сокращён — сняты остановки (' + label(out) + ')'); return opt.r; }
      }
      const keep = left.filter(fixed), drop = cur.filter(x => !fixed(x));
      if (!drop.length) return { stops: cur };                          // одни вахты — снабжение, не торговля
      markLoss(ship, col, drop);
      const need = [...new Set([].concat(...drop.map(x => x.keys)))], found = lineStops(ship, col, env, need, false);
      if (!found.length) { if (keep.length) { tell('сняты остановки (' + label(drop) + '), остались вахты'); return { stops: keep }; } tell('другой остановки нет (' + label(drop) + ')'); return null; }
      const add = []; for (const x of found) { const y = keep.find(z => z.star === x.star && z.planet === x.planet); if (y) y.keys = [...new Set(y.keys.concat(x.keys))]; else add.push(x); }
      held = keep; cur = lineSort(env, col, keep.concat(add), ship);
    }
    if (held.length) { tell('остались только вахты'); return { stops: held }; }
    return null;
  }
  const lossKey = (star, planet, k, ship) => star + ':' + planet + ':' + k + ':' + (ship.design || '');
  function markLoss(ship, col, stops) { for (const x of stops) for (const k of x.keys) (col.lineLoss = col.lineLoss || {})[lossKey(x.star, x.planet, k, ship)] = col.t; }
  // Окупающегося круга нет: маршрут снимается, бронь и заказ его топлива — тоже; корабль свободен для другой работы.
  // НАЗНАЧЕНИЕ РОЛЕЙ (слово пользователя 2026-12-25). Вахта — col.subs[i].line, один корабль на одну вахту. Нет своего — берётся: ходящий к ней и никому не
  // приписанный → простаивающий на чужом сырье («склад полон») → свободный (subPost, когда выбирает дело) → новый (fleetPlan). Работающий добытчик с нужного сырья не
  // снимается. Приписанный к своей вахте чужие вахты не возит, как только у тех появился свой.
  const subStop = (x, sub) => ({ star: x.star, planet: x.planet, name: x.name, keys: [...new Set((x.want && x.want.length ? x.want : sub && sub.want) || [])], n: 0 });
  // К другой звезде — только корабль, чьего полного жизнеобеспечения хватает на скачок туда и обратно (как при проверке рейса), или с телепортом
  function jumpFit(ship, col, x) {
    const tbl = partsTable(); if (!tbl) return true;
    if (tpLeg(ship, col.star, x.star, null) && tpLeg(ship, x.star, col.star, null)) return true;
    const J = jumpT(col.star, x.star, fly(ship).decks) + jumpT(x.star, col.star, fly(ship).decks);
    return lifeMax(ship, col) >= J + ROUTE.LIFE_SPARE;   // по лучшей пище дома (2026-12-29)
  }
  const dutyFit = (ship, col, x) => !ship.dead && !ship.rescuer && !ship.unpaid && Ship.hasMiner(ship) && !militaryRole(shipRole(ship)) && !(x && x.star !== col.star && (sysOnlyShip(ship) || !jumpFit(ship, col, x)));
  function shipDuties(col, env) {
    // ТОРГОВЫЙ КОРАБЛЬ — col.tradeShip (2026-12-29): прежде лежал в col.trader, а это поле — хозяин станции торговца (colOwner), и колония с торговым
    // кораблём считала свою планету чужой — стройка вставала у всех колоний NPC. Старые сохранения переносятся здесь.
    if (!col.station && col.trader != null) { if (col.tradeShip == null) col.tradeShip = col.trader; delete col.trader; }
    if (!col.auto || col.station || !(col.subs || []).length && col.tradeShip == null && col.dutyT != null && col.t - col.dutyT < 6) return;
    col.dutyT = col.t;
    const mine = Colony.fleetOf(col).filter(s => !s.dead), used = new Set(), at = p => (col.subs || []).find(x => x.star === p.star && x.planet === p.planet);
    for (const x of col.subs || []) { const v = env.colony(x.star, x.planet); x.self = !!v && Colony.selfFed(v, x.self);   // голодный или пустой купол — снова вахта: у неё свой корабль
      const S = x.self || used.has(x.line) ? null : Colony.subShip(col, x, mine);
      if (!S || x.star !== col.star && !dutyFit(S, col, x)) x.line = null; else used.add(x.line); }
    const carrier = s => (col.stationPlans || []).some(P => P.ship === s.id);
    // Дальней вахте корабль ищем первой и можем взять его у ближней: туда долетит не всякий, а ближняя тут же получит другой
    const far = (col.subs || []).filter(x => x.star !== col.star), near = (col.subs || []).filter(x => x.star === col.star);
    for (const x of far) { if (x.self || x.line != null || mine.some(s => !used.has(s.id) && dutyFit(s, col, x))) continue;
      const y = near.find(n => { const s = mine.find(z => z.id === n.line); return s && dutyFit(s, col, x) && s.route && s.route.target === 'line' && !s.route.stop && !carrier(s); }); if (!y) continue;
      const s = mine.find(z => z.id === y.line); s.route.nextLine = { stops: [subStop(x, env.colony(x.star, x.planet))] }; x.line = s.id; y.line = null;
      Colony.note(col, 'Корабль ' + shipLabel(s) + ' приписан к вахте ' + x.name + ' вместо ' + y.name); }
    for (const x of far.concat(near)) { if (x.self || x.line != null) continue;
      const own = mine.find(s => !used.has(s.id) && dutyFit(s, col, x) && Colony.servesSub(s, x));
      if (own) { x.line = own.id; used.add(own.id); continue; }
      const idle = mine.find(s => !used.has(s.id) && dutyFit(s, col, x) && s.route && s.route.target === 'line' && !s.route.stop && !s.route.nextLine && s.route.phase === 'l-idle' && s.route.idleTick != null
        && !carrier(s) && !(s.route.line.stops || []).some(p => { const y = at(p); return y && !y.self && y.line == null; }));
      if (idle) { idle.route.nextLine = { stops: [subStop(x, env.colony(x.star, x.planet))] }; x.line = idle.id; used.add(idle.id);
        Colony.note(col, 'Корабль ' + shipLabel(idle) + ' приписан к вахте ' + x.name); } }
    for (const s of mine) { const x = Colony.boundSub(col, s), r = s.route; if (!x || r.target !== 'line' || carrier(s)) continue;   // чужую вахту со своим кораблём — с круга
      const cur = (r.nextLine || r.line).stops, out = cur.filter(p => { const y = at(p); return p.plan || p.extra || !y || y === x || !y.self && y.line == null; });
      if (out.length < cur.length) r.nextLine = { stops: out }; }
    // ТОРГОВЫЙ — из свободных, когда вахты закрыты и у колонии остаётся снабженец; грузовой — всегда торговый
    delete col.supplier; if (col.tradeShip != null && !Colony.dutyShip(col, 'trader')) col.tradeShip = null;
    // НЕТ НИ ОДНОГО СНАБЖЕНЦА — СНАБЖАЕТ ТОРГОВЫЙ (166, 2026-12-25: второй корабль ушёл на вахту, торговый возил на биржу, а воды и криолёда не хватало)
    const T1 = Colony.dutyShip(col, 'trader'); if (T1 && shipRole(T1) !== 'hauler' && Ship.hasMiner(T1) && !Colony.suppliers(col, mine).length) { col.tradeShip = null; Colony.note(col, 'Корабль ' + shipLabel(T1) + ' — снабженец: другого нет'); }
    const free = mine.filter(s => !used.has(s.id) && !militaryRole(shipRole(s)) && !s.rescuer && shipRole(s) !== 'colonial' && s.id !== col.tradeShip && !(s.route && (s.route.target === 'line' || s.route.back)));   // back — отлучился с круга и вернётся на него
    const say = (s, what) => Colony.note(col, 'Корабль ' + shipLabel(s) + ' — ' + what), bare = (col.subs || []).some(x => !x.self && x.line == null);
    if (col.tradeShip == null) { const s = free.find(z => shipRole(z) === 'hauler'); if (s) { col.tradeShip = s.id; say(s, 'торговый'); } }
    // последнего снабженца не отдаём: сырьё главной колонии возит он
    if (!bare && col.tradeShip == null && Colony.suppliers(col, mine).length > 1) { const s = free.find(z => Ship.hasMiner(z) && !sysOnlyShip(z)); if (s) { col.tradeShip = s.id; say(s, 'торговый'); } }
  }
  // Свободный корабль — на вахту, у которой своего нет: голодная (по заявке) первой. true — встал на круг.
  function subPost(tbl, ship, col, env, T) {
    shipDuties(col, env);
    if (['colonial', 'hauler'].includes(shipRole(ship))) return false;
    const left = x => { const q = (col.subReq || {})[x.star + ':' + x.planet]; return q && q.eat && q.eat.food1 > 0 ? (q.haveC.food1 || 0) / q.eat.food1 * COL.DAY_TICKS - (col.t - q.vt) : 0; };
    for (const x of (col.subs || []).filter(x => !x.self && x.line == null && dutyFit(ship, col, x)).sort((a, b) => left(a) - left(b))) {
      x.line = ship.id;                                  // до старта: круг вахтового не проверяется на окупаемость (lineLoop)
      if (!lineStart(tbl, ship, col, [subStop(x, env.colony(x.star, x.planet))], T, env)) {
        if (col.tradeShip === ship.id) col.tradeShip = null;   // вахта важнее: роль возьмёт следующий свободный или новый корабль
        Colony.note(col, 'Корабль ' + shipLabel(ship) + ' приписан к вахте ' + x.name); return true; }
      x.line = null;
    }
    return false;
  }
  function lineDrop(ship, col, T, env) {
    delete lineOf(col)[ship.id]; col.wantEnergy = {};
    ship.route = { home: { star: col.star, planet: col.planet }, target: 'need', auto: true, stop: false, trips: 0, last: null, sheet: [], phase: 'idle', next: T + TICK };
    Colony.note(col, 'Маршрут ' + shipLabel(ship) + ' снят: окупающегося круга нет');
  }
  // Круг со съёмом закончен: привезённое и сожжённое (по ценности) — в счёт проверки lineFact
  function lineSeen(ship, L, goods) {
    const b0 = L.burnL; L.burnL = null; if (!b0 || L.mineOn === false) return;
    const F = L.fact = L.fact || { n: 0, got: 0, burn: 0 }; F.n++;
    for (const k in goods) if (RAW_ALL.some(x => x.key === k)) F.got += goods[k] * (RESOURCE_VALUE[k] || 0);
    for (const k in ship.burnU || {}) F.burn += ((ship.burnU[k] || 0) - (b0[k] || 0)) * compValue('energy', +k.slice(-1));
  }
  // ПО ФАКТУ: раз в LINE.BAD_LOOPS кругов — привезённое против сожжённого (ship.burnU) и прочих расходов круга.
  function lineFact(tbl, ship, col, env, r) {
    // Судим ПОСЛЕДНИЕ круги со съёмом (L.fact, копит lineSeen), а не всё время маршрута; круги снабжения вахты в счёт не идут. Прежняя пометка «круг снабжения»
    // (L.sup) ставилась раз и навсегда, и после одного полного склада маршрут не проверялся больше никогда (2027-01-01).
    const L = r.line, F = L.fact; if (Colony.boundSub(col, ship) || r.nextLine || L.crit || !F || F.n < LINE.BAD_LOOPS) return;
    L.fact = null;
    const P = linePay(tbl, ship, col, env, r.home, L.stops), got = F.got / F.n, burn = F.burn / F.n;
    if (!isFinite(P.cost) || got >= burn + P.food + P.drill) return;
    const M = lineMakePay(tbl, ship, col, env, r.home, L.stops, P.val > 0 ? Math.min(1, got / P.val) : 1);
    if (!M) return 'drop';
    r.nextLine = { stops: M.stops };
  }
  // РАЗБОРКА И ЗАМЕНА КОРАБЛЯ — раз в сутки на колонию, корабль дома и разгружен. Правила — как у зданий (Colony.scrapShip, razeStep):
  // возврат 50 % компонентов, лишнее — по балансу, снесённое 5 суток не строится снова.
  //  · ЛИШНИЙ: добытчиков больше, чем маршрутов, вахт и просьб (fleetPlan), а этот без маршрута;
  //  · ЗАМЕНА: под колонию есть сборка совершеннее (Colony.shipDesignFor), её круг на тех же остановках приносит больше, и разница
  //    цены (новая − возврат) окупается за Colony.SHIP_PAYBACK_DAYS суток; компонентов с возвратом хватает — верфь начинает сразу.
  // Зовётся и для НЕОПЛАЧЕННОГО корабля (ship.unpaid): заданий он не берёт, но именно его и пора разобрать.
  function shipCut(ship, col, env) {
    if (!col.auto || col.station || col.yard || !Colony.has(col, 'port') || ship.dead || !Ship.hasMiner(ship) || militaryRole(shipRole(ship))) return false;
    // НЕ ПО ДОХОДУ (слово пользователя 2026-12-20: «корабли, которые не по доходу, разбирать»): денег меньше чем на три дня расхода и доход его не
    // покрывает — уходит добытчик, чей подвоз дешевле его содержания и меньше всех; кто кормит живую вахту или водит закладку — остаётся.
    // Раз в сутки, как снос лишнего здания; платить флоту уже нечем (debt) — раз в час, как снос за долги.
    if (col.scrapT != null && col.t - col.scrapT < COL.DAY_TICKS / 24) return false;
    const fp = Colony.fleetPlan(col);
    if (!fp.debt && col.scrapT != null && col.t - col.scrapT < COL.DAY_TICKS) return false;
    if (fp.broke && fp.miners > 2) {
      const worth = x => { if (x.route && x.route.idleTick != null && col.t - x.route.idleTick >= COL.DAY_TICKS) return 0;   // простоял сутки — не возит ничего
        const q = (col.lines || {})[x.id]; return Object.keys((q || {}).rate || {}).reduce((a, k) => a + (q.rate[k] || 0) * (RESOURCE_VALUE[k] || 0), 0); };
      const busy = x => (x.route && x.route.line && x.route.line.stops || []).some(p => { const c = env.colony && env.colony(p.star, p.planet); return c && c.pop > 0; }) || (col.stationPlans || []).some(p => p.ship === x.id);
      const w = worth(ship), mine = FLEET.filter(x => !x.dead && x.home && x.home.star === col.star && x.home.planet === col.planet && Ship.hasMiner(x) && !militaryRole(shipRole(x)) && !busy(x));
      if (!busy(ship) && w < fp.topCost && mine.every(x => worth(x) >= w)) {
        col.scrapT = col.t; (col.razed = col.razed || {}).miner = col.t;
        return !Colony.scrapShip(col, ship, 'Авторазборка — флот не по доходу (подвоз ' + Math.round(w) + ' крипты в сутки при содержании ' + Math.round(fp.topCost) + ')');
      }
    }
    return false;
  }
  function shipRenew(tbl, ship, col, env) {
    if (!col.auto || col.station || col.yard || !Colony.has(col, 'port') || ship.dead || !Ship.hasMiner(ship) || militaryRole(shipRole(ship))) return false;
    // поселенческая баржа нужна, пока есть место под дочернюю или она водит закладку и снабжение дочерней: без этого её строили и тут же разбирали
    if (shipRole(ship) === 'colonial' && (col.t - (col.settleT ?? -Infinity) <= COL.DAY_TICKS * 2 || (col.stationPlans || []).some(x => x.daughter) || (col.subs || []).some(x => x.daughter && x.star !== col.star))) return false;
    if (col.scrapT != null && col.t - col.scrapT < COL.DAY_TICKS) return false;
    const L = ship.route && ship.route.target === 'line' ? ship.route.line : null;
    const name = Colony.shipDesignFor(col, { role: 'miner' });
    if (L && name && name !== ship.design && findDesign(name)) {
      col.scrapT = col.t;
      const home = ship.route.home, now1 = linePay(tbl, ship, col, env, home, L.stops);
      const neu = { id: -1, design: name, star: ship.star, planet: ship.planet, landed: true, cargo: {}, pax: 0, fuel: 1 };
      if (sysOnlyShip(neu) && L.stops.some(x => x.star !== home.star)) return false;
      const P0 = linePay(tbl, neu, col, env, home, L.stops);
      const P1 = linePay(tbl, neu, col, env, home, L.stops.map((x, i) => P0.C[i].vol > 0 && x.n > 0 ? Object.assign({}, x, { n: Math.max(x.n, Math.ceil(P0.cap / L.stops.length / P0.C[i].vol)) }) : x));
      return Colony.replaceShip(col, ship, name, Math.max(P0.perDay, P1.perDay) - now1.perDay);
    }
    if (!L) { const fp = Colony.fleetPlan(col);
      if (fp.miners > fp.lines + 1 && fp.miners > 2 && !fp.now.some(x => x.role === 'miner') && !lineShort(col).length) {
        col.scrapT = col.t; (col.razed = col.razed || {}).miner = col.t;
        return !Colony.scrapShip(col, ship, 'Авторазборка — лишний добытчик (' + fp.miners + ' при маршрутах ' + fp.lines + ')');
      } }
    return false;
  }
  const REPLAN_TICKS = 12;
  const replanOff = col => Colony.growthOff(col);   // то же окно, что у вида роста колонии
  // ПЕРЕСЧЁТ МАРШРУТОВ КОЛОНИИ — раз в 2 часа в свою минуту. Решает, что изменится в кругах её кораблей, и
  // кладёт это в r.nextLine: корабль в пути доходит круг до конца и берёт новое задание дома (lineLoop).
  // Новые запросы ресурсов НЕ добавляются в чужой круг — их закрывает новый корабль (lineJob, fleetPlan:
  // «под новые запросы маршрутов или ресурсов строить новые корабли»). Пересчёт раздаёт только заказы
  // закладок (станции, дочерние колонии): один заказ — один корабль, его круг с этой остановкой.
  function lineReplan(tbl, col, env, T, force) {
    // ПО СОБЫТИЮ (2026-12-11): пересмотр, только когда сменились здания, маршруты или заказы станций (Colony.eventSig).
    // Корабль, простоявший сутки «склад полон», — тоже событие: ему ищут новую работу (решение пользователя
    // 2026-12-11: «если склад полон, кораблю нужно дать новый маршрут или команду этот ресурс куда-то увезти»).
    const idle0 = FLEET.filter(x => x.route && x.route.target === 'line' && x.route.home.star === col.star && x.route.home.planet === col.planet
      && x.route.idleTick != null && col.t - x.route.idleTick >= COL.DAY_TICKS && !x.route.nextLine).map(x => x.id);
    const sg = Colony.eventSig(col) + '|idle:' + idle0.join(',');
    if (col.lineSig === sg && !force) return;
    col.lineSig = sg;
    // ЗАПИСЬ БЕЗ МАРШРУТА — СНЯТЬ (2027-01-01): корабль ушёл в охрану или погиб, а расход его топлива держался в брони колонии
    { const onLine = x => !!x && !x.dead && !!x.route && (x.route.target === 'line' || !!x.route.back && x.route.back.target === 'line');
      for (const id in lineOf(col)) if (!onLine(FLEET.find(x => String(x.id) === id && (!x.home || x.home.star === col.star && x.home.planet === col.planet)))) delete lineOf(col)[id]; }
    const mine = FLEET.filter(x => x.route && x.route.target === 'line' && x.route.home.star === col.star && x.route.home.planet === col.planet && !x.route.stop);
    for (const P of (col.stationPlans || [])) {
      if (P.ship != null && mine.some(x => x.id === P.ship)) continue;     // уже везёт свой корабль
      P.ship = null;
      for (const ship of mine) {
        const r = ship.route, L = r.line;
        if (!planFits(ship, col, P)) { P.why = 'трюма или жизнеобеспечения своих кораблей не хватит на закладку'; continue; }
        if ((col.stationPlans || []).some(Q => Q !== P && Q.ship === ship.id)) continue;   // у корабля уже есть заказ
        const base = (r.nextLine ? r.nextLine.stops : L.stops).filter(x => !x.plan);
        if (base.some(x => x.star === P.star && x.planet === P.index)) { r.nextLine = { stops: base.map(x => x.star === P.star && x.planet === P.index ? Object.assign({}, x, { plan: true }) : x) }; P.ship = ship.id; P.why = null; P.t = col.t; break; }
        const stops = lineSort(env, col, base.concat([{ star: P.star, planet: P.index, name: P.name, keys: (P.keys || []).slice(), n: 0, plan: true }]), ship);
        if (P.star !== col.star) {                      // дальняя закладка: топливо на круг с ней
          const tmp = { home: r.home, line: { stops } }, was = ship.fuelKey;
          let ok = false, f2 = Infinity, u2 = 0;
          for (const k of FUEL_PRIORITY.deep) {
            ship.fuelKey = k;
            const f = lineLegs(tbl, ship, env, tmp, 0).reduce((a, l) => a + l.fuel, 0), units = statsFullUnits(shipStats(shipDesign(ship), k));
            if (k === 'energy2') { f2 = f; u2 = units; }
            if (isFinite(f) && fuelAvail(ship, col, k) >= f * units) { ok = true; break; }
          }
          ship.fuelKey = was;
          if (!ok) { if (isFinite(f2)) { col.wantEnergy = { 2: Math.ceil(f2 * u2 * 1.1) + ROUTE.FUEL_KEEP }; col.wantEnergyT = col.t; } P.why = 'мало топлива на круг с закладкой (заказаны углеводороды)'; continue; }
        }
        r.nextLine = { stops }; P.ship = ship.id; P.why = null; P.t = col.t;   // корабль взял — срок ожидания считаем заново
        Colony.note(col, 'Маршрут ' + shipLabel(ship) + ': после круга везёт закладку ' + P.name);
        break;
      }
      if (P.ship == null && !P.why) P.why = 'нет корабля маршрута, который может её взять';
    }
    // ПЕРЕВОД КОРАБЛЯ ПОД УЗКОЕ МЕСТО — ПОКА НЕТ КОСМОДРОМА (План §0б, 2026-12-11): новый запрос закрывает новый
    // корабль, но строить его негде. Колония просит сырьё маршрутом (col.lineNeed), подвоза мало (lineShort), а
    // свободного корабля нет — один из своих переходит на это сырьё. Берём тот, чей груз колонии сейчас в избытке:
    // по каждому его ресурсу добыча без него покрывает содержание вместе с вехой (col.growth.after). Такого нет —
    // никого не трогаем (иначе корабли метались бы между нехватками). Перевод — со следующего круга, дома.
    // БЕЗ КОСМОДРОМА — И НА СЫРЬЁ, КОТОРОЕ УЖЕ ВОЗЯТ, НО МАЛО (2026-12-11, Нуильфе-131 b, 40→60 сут): осмирид шёл одним
    // кораблём из сектора поля 64 в сутки при расходе ~100, второй корабль возил лишний водород, а строить третий
    // негде — склад осмирида кончился, за долги снесли купола, колония погибла. С космодромом нехватку закрывает
    // новый добытчик (fleetPlan), без него — второй свой корабль на то же сырьё (в соседний сектор, lineStops).
    const port = Colony.has(col, 'port');
    // Простаивающему кораблю (idle0) годится и сырьё, которое уже возят, но мало, и сырьё лимита вехи (родий
    // «Космодрома 2 ур.»), и всё, чего на складе меньше LINE.STOCK_DAYS суток нужды.
    const lowStock = k => ((col.lineDay || {})[k] || 0) > 0 && (col.stock[k] || 0) < col.lineDay[k] * stockDays(col, k);
    const idleKeys = idle0.length ? [...new Set(lineShort(col).concat(col.growth && col.growth.kind === 'limit' ? col.growth.limit || [] : [])
      .concat((col.lineNeed || []).filter(lowStock)))] : [];
    const G = col.growth, short = idle0.length && idleKeys.length ? idleKeys
      : lineShort(col).filter(k => !port || !Object.values(lineOf(col)).some(x => (x.keys || []).includes(k)));
    const freeShip = FLEET.some(x => !x.route && !x.dead && x.star === col.star && Ship.hasMiner(x));
    // Груз переводимого корабля должен быть лишним ВСЕГДА (spare): прогон 0→60 с переводом без этой проверки —
    // простаивающий корабль уводили с криолёда, через 10 суток склад кончался, генератор и производство сносили за
    // долги (Гомизе b, Нуильфе-131 b). Нехватку закрывает НОВЫЙ корабль (пользователь: «не проще ещё корабль построить?»).
    // ПОСЛЕ КОСМОДРОМА — ТОЛЬКО ПРОСТАИВАЮЩИЙ (прогон 2026-12-11: у всех колоний к 30-м суткам корабли стояли дома
    // «склад полон», а космодром 2 ур. ждал родий; новый корабль не по средствам). Корабль, ждущий у колонии сутки
    // (r.idleTick), — прямой признак, что его груз в избытке.
    const idleDay = x => x.route.idleTick != null && col.t - x.route.idleTick >= COL.DAY_TICKS;
    if (G && short.length && !freeShip) {
      const spare = ship => { const x = lineOf(col)[ship.id]; if (!x) return false;
        if ((x.keys || []).some(k => short.includes(k))) return false;   // уже возит это сырьё
        return (x.keys || []).every(k => (G.supply[k] || 0) - ((x.measured ? x.rate : x.est) || {})[k] >= (G.after[k] || 0)); };
      // И С КОСМОДРОМОМ — КОРАБЛЬ С ЛИШНИМ ГРУЗОМ (2026-12-23, слово пользователя «перенаправить силы на криолёд»): прежде с космодромом переводили только простоявший
      // сутки дома, и 2140 возил водород девятью кораблями при излишке 37 тыс. в сутки. Лишний — как и без космодрома: каждое его сырьё покрыто без него (spare).
      const pick = mine.filter(x => !Colony.boundSub(col, x) && !x.route.nextLine && Ship.hasMiner(x) && (spare(x) || idleDay(x)) && !(col.stationPlans || []).some(P => P.ship === x.id))
        .sort((a, b) => (idleDay(b) ? 1 : 0) - (idleDay(a) ? 1 : 0))[0];
      let why = null;
      if (pick) {
        const stops = lineSort(env, col, lineStops(pick, col, env, short, false), pick);
        if (stops.length && !(sysOnlyShip(pick) && stops.some(x => x.star !== col.star))) {
          pick.route.nextLine = { stops };
          Colony.note(col, 'Маршрут ' + shipLabel(pick) + ': после круга переходит на ' + short.map(rawLabel).join(', ') + ' — узкое место «' + G.m.name + '»');
        } else why = stops.length ? shipLabel(pick) + ' не летает к другим звёздам' : 'не найдено, где взять (' + short.map(rawLabel).join(', ') + ')';
      } else why = 'груз каждого корабля нужен колонии';
      if (why && col.reNote !== why) { col.reNote = why; Colony.note(col, 'Перевод корабля на ' + short.map(rawLabel).join(', ') + ' — нет: ' + why); }
    } else if (G && short.length) {
      const why = freeShip ? 'есть свободный корабль' : 'ни один корабль не простаивает сутки';
      if (col.reNote !== why) { col.reNote = why; Colony.note(col, 'Перевод корабля на ' + short.map(rawLabel).join(', ') + ' — нет: ' + why); }
    }
    // Закладка сделана — остановка остаётся обычной (круг возит ей провизию, как вахте); заказ снят, а закладки
    // нет — остановку убираем. Тоже со следующего круга.
    for (const ship of mine) {
      const r = ship.route, cur = r.nextLine ? r.nextLine.stops : r.line.stops;
      let changed = false;
      const out = cur.map(x => {
        if (!x.plan || (col.stationPlans || []).some(P => P.ship === ship.id && P.star === x.star && P.index === x.planet)) return x;
        changed = true;
        return env.colony(x.star, x.planet) ? Object.assign({}, x, { plan: false }) : null;
      }).filter(Boolean);
      if (changed && out.length) r.nextLine = { stops: out };
    }
  }
  // Создать маршрут. stops: [{ star, planet, name, keys: [...], n }]. Ручной и автоматический — один.
  function lineStart(tbl, ship, col, stops, now, env) {
    if (ship.refit && !Colony.refitStep(ship, now)) return 'идёт перестройка корабля';   // корабль стоит на верфи
    if (!(fly(ship).accel > 0)) return 'у корабля нет двигателей';
    if (!(ship.landed && ship.star === col.star && ship.planet === col.planet)) return 'корабль должен стоять у колонии';
    if (!stops || !stops.length) return 'нет остановок';
    if (sysOnlyShip(ship) && stops.some(s => s.star !== col.star)) return 'корабль снабжения не ходит в другие системы';
    for (const k in col.jobsTaken || {}) if (col.jobsTaken[k] === ship.id) delete col.jobsTaken[k];
    ship.route = { home: { star: col.star, planet: col.planet }, target: 'line', auto: true, stop: false, trips: 0, last: null,
      line: { stops: stops.map(s => Object.assign({ star: s.star, planet: s.planet, name: s.name, keys: s.keys.slice(), n: s.plan ? 0 : s.n || LINE.STAY }, s.plan ? { plan: true } : {})),
        tick0: col.t, got: {}, loops: 0, est: null },
      phase: 'l-idle', next: now };
    linePlan(tbl, ship, env, ship.route);
    Colony.note(col, 'Маршрут: ' + shipLabel(ship) + ' — ' + stops.map(s => s.name + ' (' + s.keys.map(rawLabel).join(', ') + ')').join(' → ') + ' → домой, по кругу');
    lineLoop(tbl, ship, now, env, col);
    return null;
  }
  const rawLabel = k => ((RAW_ALL.find(x => x.key === k) || { name: k }).name).toLowerCase();
  // Новый круг у колонии: выгрузка уже сделана. Пища, топливо, буры, груз вахтам и наборы под новые вахты.
  function lineLoop(tbl, ship, T, env, col) {
    const r = ship.route, L = r.line;
    if (ship.refit && !Colony.refitStep(ship, T)) return lineWait(ship, T, col, 'идёт перестройка корабля');   // на верфи — круг ждёт
    // НОВОЕ ЗАДАНИЕ — ТОЛЬКО ДОМА (постоянный круг, 2026-12-11): пересчёт колонии (lineReplan) кладёт его в r.nextLine,
    // корабль берёт его, закончив прежний круг. Расширение круга под новые ресурсы (было с 2026-12-08, Нунуас c)
    // снято — новый запрос закрывает новый корабль.
    // ПРИПИСАННЫЙ К ВАХТЕ С НЕЁ НЕ УХОДИТ (2026-12-25): новое задание без неё — вахта остаётся на круге
    const post = (col.subs || []).find(x => x.line === ship.id && !x.self);
    const had = L.stops.some(s => s.extra); if (had) { L.stops = L.stops.filter(s => !s.extra); if (!r.nextLine && L.planned) linePlan(tbl, ship, env, r); }   // заходы прошлого круга
    if (r.nextLine) { L.stops = r.nextLine.stops.map(x => Object.assign({}, x, { keys: (x.keys || []).slice() })); r.nextLine = null; L.planned = false; L.payOk = false; }
    if (post && !L.stops.some(s => s.star === post.star && s.planet === post.planet)) { L.stops = [subStop(post, env.colony(post.star, post.planet))].concat(L.stops); L.planned = false; L.payOk = false; }
    // ЗАЯВКИ СУБКОЛОНИЙ — ОБЩИЕ ДЛЯ КОРАБЛЕЙ ДОМА (2026-12-19): вернувшийся корабль отдаёт свою базе, вылетающий берёт свежайшую. Прежде у
    // каждого была своя: стоящий на якоре держал недельной давности просьбу на 4 320 пищи, база готовила её заново и заново (Пратэшар d:
    // вся вода уходила в пищу), а второй корабль вёз то, что первый уже увёз.
    { const S = col.subReq = col.subReq || {}; r.subReq = r.subReq || {};
      for (const key in S) if (!(col.subs || []).some(x => x.star + ':' + x.planet === key)) delete S[key];
      for (const key in r.subReq) if ((col.subs || []).some(x => x.star + ':' + x.planet === key)) S[key] = Colony.subMerge(S[key], r.subReq[key]);
      for (const s of L.stops) { const key = s.star + ':' + s.planet; if (S[key]) r.subReq[key] = S[key]; } }
    delete col.subFood; for (const x of col.subs || []) { const q = col.subReq[x.star + ':' + x.planet]; Colony.subNews(col, x, q && q.flow, x.line === ship.id ? L.loopSec / 86400 : 0); }   // расчёт содержания вахт — по вести корабля
    if (!L.planned) { linePlan(tbl, ship, env, r); L.tick0 = col.t; L.got = {}; L.miss = {}; L.loops = 0; L.fact = null; L.burn0 = Object.assign({}, ship.burnU || {}); L.burnT0 = col.t; L.burnM = null; lineBook(col, ship, r); }
    // КРУГ ОБЯЗАН ОКУПАТЬСЯ (см. lineMakePay) — проверяется при каждом новом составе круга
    if (L.crit) { const cr = critKeys(col); if (!L.stops.some(x => x.keys.some(q => cr.has(q)))) L.payOk = false; }   // содержание закрыто — снова по окупаемости
    if (!L.payOk) {
      const S0 = JSON.stringify(L.stops.map(x => [x.star, x.planet, x.keys, x.n]));
      let M = lineMakePay(tbl, ship, col, env, r.home, L.stops, 1);
      if (!M && post) { M = { stops: L.stops.filter(s => s.star === post.star && s.planet === post.planet).map(s => Object.assign({}, s, { n: 0 })) }; }   // круг ради вахты, а не ради улова
      if (!M) return lineDrop(ship, col, T, env);
      if (JSON.stringify(M.stops.map(x => [x.star, x.planet, x.keys, x.n])) !== S0 || !!M.crit !== !!L.crit) { L.crit = !!M.crit; L.stops = M.stops; linePlan(tbl, ship, env, r); lineBook(col, ship, r); }
      L.payOk = true;
    }
    // ПО ПУТИ — ЗАДАНИЯ ДРУГИХ ВАХТ (слово пользователя 2026-12-25: «разрешить 1 кораблю посещать несколько вахт… сверяться, не требуется ли вахте подвоз или забор
    // груза и не выполняют ли это задание другие»): невзятое задание (Colony.haulLists — увезённое другими уже вычтено) вахты у той же звезды, что своя.
    // Ради мелочи не заходим: пища и содержание на выживание — всегда, прочее — от половины трюма (мера devGrant выше по коду).
    if (post) { const busyBy = typeof Npc !== 'undefined' && Npc.haulBusy ? Npc.haulBusy : () => false, cap = cargoCapacity(shipDesign(ship)), more = [];
      let room = cap - Colony.volSum(Colony.haulLists(col, post.star + ':' + post.planet).in);
      for (const x of col.subs || []) { if (x === post || x.star !== post.star || L.stops.some(s => s.star === x.star && s.planet === x.planet)) continue;
        const key = x.star + ':' + x.planet, H = Colony.haulLists(col, key), vi = Colony.volSum(H.in), vo = Colony.volSum(H.out), urgent = Object.keys(H.in).some(k => H.live[k === 'food2' ? 'food1' : k] > 0);
        if (busyBy(key, col) || !(urgent || vi >= cap / 2 || vo >= cap / 2) || !(room > 0 || vo >= cap / 2)) continue;
        more.push(Object.assign(subStop(x), { keys: Object.keys(H.out), extra: true })); room -= vi; if (col.subReq[key]) r.subReq[key] = col.subReq[key]; }
      if (more.length) { L.stops = L.stops.concat(more); linePlan(tbl, ship, env, r);
        if (!L.legs.every(l => isFinite(l.sec))) { L.stops = L.stops.filter(s => !s.extra); linePlan(tbl, ship, env, r); } } }
    // ПО НУЖДЕ, А НЕ БЕЗ ОСТАНОВКИ (прогон 2026-12-08): межзвёздный маршрут Бешара возил криольда вдесятеро
    // больше содержания, генератор переработал на его топливо всю биомассу — колония вымерла. Круг идёт,
    // пока на складе меньше LINE.STOCK_DAYS суток содержания по ресурсам маршрута (col.lineDay) или вахте
    // на остановке не хватает провизии на сутки. Иначе корабль стоит дома и топлива не жжёт.
    // ЧТО ДОМ ВЫБРАСЫВАЕТ, НЕ ВОЗИМ (2026-12-14, разбор Нуильфе-131 b: баржа везла 4 550 воды в полный склад и выбрасывала её):
    // ресурс, который колония за эти или прошлые сутки отправляла в отходы (Colony.dumping), не повод для круга.
    const day = col.lineDay || {}, keys = [].concat(...L.stops.map(s => s.keys)).filter(k => !Colony.dumping(col, k));
    // ВЕХА ПРОСИТ ПОДВОЗ — ЛЕТИМ, ДАЖЕ ЕСЛИ СКЛАД «ПОЛОН» (2026-12-10). Проверка космодрома засчитывает
    // склад как месяц подпитки (склад ÷ 30), а здесь склад полон уже на 10 сутках: между порогами маршрут
    // стоял, подвоз по факту (rate) оставался нулём, и веха ждала, пока склад проедят. С трюмом доверху
    // так Вемор-762 c получила космодром на 21-е сутки вместо 2,5-х. Колония сама просит ресурс маршрутом
    // (col.lineNeed) — значит, ему и лететь.
    // СТАНЦИЯ — ОДНА МЕРКА НА ВЫЛЕТ И НА ОСТАНОВКУ (прогон соседей 2026-12-15: клиперы станций летали по просьбе lineNeed, а на
    // остановке lowK — запас склада по сроку — запрещал съём; круги «пусто» по 6 подряд). Сырьё под вехи станция просит биржей.
    const asked = !col.station && keys.some(k => (col.lineNeed || []).includes(k));
    // КРУГ БЕЗ СЪЁМА (все n = 0) — РАДИ ВАХТЫ (2027-01-01): нужда дома в сырье — не повод для него, копать он не будет: маршрут с просьбой дома вылетал каждый
    // такт (2596: 686 кругов, по 22 батареи). Летит за накопленным у вахт — от половины трюма (та же мера, что у заходов по пути), либо по нужде вахты (hungry).
    const digs = L.stops.some(s => s.n > 0), half = cargoCapacity(shipDesign(ship)) / 2;
    const fetch = !digs && L.stops.reduce((a, s) => a + Colony.volSum(Colony.haulLists(col, s.star + ':' + s.planet, true).out), 0) >= half;
    const stocked = !digs ? !fetch : !asked && keys.every(k => day[k] > 0 && (col.stock[k] || 0) >= day[k] * stockDays(col, k));
    const legs0 = L.legs;
    if (legs0.some(l => !isFinite(l.sec))) return lineWait(ship, T, col, 'маршрут не проложен');
    // Вахта «голодна», только если колония ей ЕСТЬ что дать: иначе баржа летала порожняком (Бешар).
    // Запас меряем НА ВЕСЬ КРУГ ВПЕРЁД (2026-12-08): прежде вылет был, когда у вахты оставалось меньше
    // суток провизии, а круг с остановками идёт дольше — житель умирал до прилёта. Опустевшей вахте
    // (житель умер) нужен новый рабочий — это тоже повод лететь, если у колонии есть свободные жители.
    const loopDays = (legs0.reduce((a, l) => a + l.sec, 0) + L.stops.reduce((a, s) => a + s.n, 0) * TICK / 1000) / 86400;
    const homeSurf0 = env.surface(col.star, col.planet);
    const hungry = L.stops.some(s => {
      // По заявке, которую привёз корабль (r.subReq), — не по складу вахты на расстоянии.
      const q0 = (r.subReq || {})[s.star + ':' + s.planet];
      if (!q0) return !!post && s.star === post.star && s.planet === post.planet;   // своя вахта, о которой ещё ничего не известно, — лететь и спросить
      const q = Colony.subAged(q0, col.t);
      if ((q.crew > 0 && homeSurf0 && Colony.freePop(col, homeSurf0) > 0 || q.hands > 0 && homeSurf0 && Colony.idleOver(col, homeSurf0) >= 1) && (!(q.ask.food1 > 0) || Colony.compFree(col, 'food1', { core: true }) >= COL.DAY_TICKS) && !(q.crewT != null && q.vt - q.crewT < COL.DAY_TICKS)) return true;
      if (Colony.volSum(Colony.devGrant(col, q.dev, cargoCapacity(shipDesign(ship)))) >= cargoCapacity(shipDesign(ship)) / 2) return true;   // излишком на развитие — когда набирается полтрюма
      // РАДИ МЕЛОЧИ НЕ ЛЕТИМ (2027-01-01): заявка растёт каждую минуту, и корабль вылетал с 6 пайками. Срочно — когда нужного на выживание вахте не хватит на
      // сутки сверх круга (Colony.subShort); прочее — от половины трюма.
      const G = Colony.grantAsk(col, q.ask, null, q.live);
      return Object.keys(G).length > 0 && (Colony.subShort(q0, col.t, 1 + loopDays).some(k => G[k] > 0 || k === 'food1' && G.food2 > 0) || Colony.volSum(G) >= half);
    });
    // ЗАКАЗ ЗАКЛАДКИ НА ЭТОМ КОРАБЛЕ — ПОВОД ЛЕТЕТЬ (2026-12-11): заказ раздаёт пересчёт (lineReplan), и без этого
    // маршрут на полном складе стоял, а заказ висел, пока его не снимали.
    const plans = (col.stationPlans || []).some(P => P.ship === ship.id);
    // ИЗЛИШКИ — НА РАЗВИТИЕ ПЛАНЕТ МАРШРУТА (решение пользователя 2026-12-11: «научим корабли по маршрутам увозить
    // излишки на планеты маршрута, чтоб развивать там сначала вахту, потом колонию»). Склад полон, а на остановке
    // нет колонии и вахту поставить можно (Colony.subPlan: свободный житель, гекс, излишек на набор) — летим ставить.
    // Растущую вахту снабжает «голод» выше: она просит набор колонии целиком (growStep), база даёт из излишка.
    // ВАХТА — ГДЕ ЭТОТ КОРАБЛЬ УЖЕ КОПАЛ (слово пользователя 2026-12-25: «сначала корабль уже летает на планету за добычей и уже потом вахту там строит»); у него самого
    // вахты ещё нет — он к ней и приписывается. Станции торговца хватает того, что корабль туда летает: её корабль обслуживает несколько вахт.
    const canSub = s => !!(L.seen || {})[s.star + ':' + s.planet] && (col.station || !(col.subs || []).some(x => x.line === ship.id && !x.self));
    const develop = stocked && !hungry && homeSurf0 && L.stops.some(s => {
      if (!canSub(s)) return false;
      if (env.colony(s.star, s.planet)) return false;
      const sf = env.surface(s.star, s.planet); if (!sf || sf.field) return false;
      const body = planetAt(env, s.star, s.planet).p;
      if (body && (PLANET_TYPES[body.type] || {}).lowOrbit) return false;
      return s.keys.some(key => { const hex = sf.hexes.filter(h => (h.res[key] || 0) > 0).sort((a, b) => (b.res[key] || 0) - (a.res[key] || 0))[0];
        return hex && Colony.subPlan(col, homeSurf0, env, { key, trips: 1, loopDays, target: { star: s.star, planet: s.planet, name: s.name, hex, surf: sf } }); });
    });
    // СТАНЦИЯ: МАРШРУТ СЫТ, А НУЖНОГО НА СОДЕРЖАНИЕ НИКТО НЕ ВОЗИТ — остановки на него добавляются (раз в сутки, если не нашлось)
    if (stocked && !hungry && !plans && col.station && !(col.t - (r.critT ?? -Infinity) < COL.DAY_TICKS)) {
      const have = new Set([].concat(...Object.values(lineOf(col)).map(x => x.keys || []))), miss = [...critKeys(col)].filter(k => !have.has(k));
      const found = miss.length ? lineStops(ship, col, env, miss, false) : []; r.critT = col.t;
      if (found.length) { r.nextLine = { stops: lineSort(env, col, L.stops.concat(found.filter(x => !L.stops.some(z => z.star === x.star && z.planet === x.planet))), ship) };
        for (const x of found) { const z = r.nextLine.stops.find(q => q.star === x.star && q.planet === x.planet); if (z) z.keys = [...new Set(z.keys.concat(x.keys))]; }
        Colony.note(col, 'Маршрут ' + shipLabel(ship) + ': добавлено нужное на содержание — ' + miss.map(rawLabel).join(', ')); return lineLoop(tbl, ship, T, env, col); }
    }
    if (stocked && !hungry && !plans && !develop) return lineWait(ship, T, col, 'склад полон — подвоза хватает');
    if (develop) L.mineOn = false;
    L.mineOn = digs && !stocked;    // склад полон или круг без съёма — только к вахте: буры не тратим
    L.burnL = Object.assign({}, ship.burnU || {});
    lineBook(col, ship, r);
    // Топливо — дешёвое первым (своя система) или дорогое (есть остановка у другой звезды), первое,
    // которого хватает на весь круг.
    const deep = L.stops.some(s => s.star !== r.home.star);
    let fuelNeed = null;
    for (const k of FUEL_PRIORITY[deep ? 'deep' : 'sys']) {
      const need = L.fuelU[k];                         // топливо круга — из расчёта круга (linePlan)
      if (isFinite(need) && fuelAvail(ship, col, k) >= need) { Ship.setFuelKey(ship, k); fuelNeed = need / statsFullUnits(shipStats(shipDesign(ship), k)); break; }
    }
    // круг везёт сырьё батарей не меньше, чем сожжёт (вода, водород) — топливо и из брони, с оставленным расходом колонии на время круга
    let loan0 = null;
    if (fuelNeed == null) for (const k of FUEL_PRIORITY[deep ? 'deep' : 'sys']) { const need = L.fuelU[k]; if (!isFinite(need)) continue;
      const days = (L.loopSec || 0) / 86400, got = {}; for (const q in L.est || {}) got[q] = L.est[q] * days;
      const loan = fuelLoan(col, env, need * (COL.ENERGY_PER_COMP[+k.slice(-1)] || 0), got, L.loopSec); if (!loan) continue;
      if (withLoan(loan, () => fuelAvail(ship, col, k)) >= need) { loan0 = loan; Ship.setFuelKey(ship, k); fuelNeed = need / statsFullUnits(shipStats(shipDesign(ship), k)); break; } }
    if (fuelNeed == null) {
      // Межзвёздному кругу — заказ генератору колонии на углеводороды (как у дальнего рейса, critPick).
      if (deep && !L.crit && isFinite(L.fuelU.energy2)) { col.wantEnergy = { 2: Math.ceil(L.fuelU.energy2 * 1.1) + ROUTE.FUEL_KEEP }; col.wantEnergyT = col.t; }
      // ЖДЁТ ТОПЛИВА — ОКУПАЕМОСТЬ ПРОВЕРЯЕТСЯ СНОВА (2026-12-21, 2975): круг впятеро в убыток прошёл проверку, пока считался критичным, и
      // потом стоял дома сутками, держа заказ углеводородов; проверка (lineMakePay) шла только при новом составе круга.
      L.payOk = false;
      return lineWait(ship, T, col, L.crit ? 'нет свободного топлива на рейс за критичным сырьём' : 'мало топлива на круг');
    }
    const sec = legs0.reduce((a, l) => a + l.sec, 0);
    // КРУГ — В ЗАПАС ПИЩИ КОРАБЛЯ (2026-12-12): съёмов на остановках столько, сколько влезает в жизнеобеспечение после
    // дороги и запаса. Прежде круг длиннее жизнеобеспечения ждал «пока фермы наработают» вечно: баржа Нуильфе-131 b
    // (пищи на 72 такта, круг 85) простояла у колонии с 4-х по 72-е сутки, осмирид кончился, колонию снесли за долги.
    Ship.recharge(tbl, ship, col);
    const lifeT = Ship.lifeTicks(tbl, ship, Ship.stats(tbl, ship));
    // Скачки круга (дом → остановки → дом) — пища из жизнеобеспечения (ТЗ §7.0).
    const path = [r.home].concat(L.stops, [r.home]);
    // груз ноги — сырьё остановок, пройденных до неё (трюм копится по кругу)
    let jTot = 0; const jumpStops = new Set();
    for (let i = 1; i < path.length; i++) {
      const j = i === 1 && tpOk(ship, path[0].star, path[1].star) || tpLeg(ship, path[i - 1].star, path[i].star, null) ? 0 : jumpT(path[i - 1].star, path[i].star, fly(ship).decks);
      jTot += j;
      if (j > 0) for (const q of [i - 2, i - 1]) if (q >= 0 && q < L.stops.length && L.stops[q].star !== r.home.star) jumpStops.add(q);   // дальняя остановка этой ноги
    }   // ноги, которые достаёт телепорт, — без пищи
    // первая нога — телепортом по плану, а накопитель ещё не заряжен и пищи на скачок нет: ждать зарядки дома (проба 0→7:
    // три клипера станций ушли скачком без пищи и погибли)
    if (path[1] && path[1].star !== path[0].star && !tpOk(ship, path[0].star, path[1].star) && tpLeg(ship, path[0].star, path[1].star, null)
      && !Ship.jumpCheck(tbl, ship, jumpKpc(path[0].star, path[1].star, fly(ship).decks || 0)).ok) { Ship.refuel(ship, col); if (!tpOk(ship, path[0].star, path[1].star)) return lineWait(ship, T, col, 'заряжается телепорт'); }
    const room = lifeT - Math.ceil(sec / (TICK / 1000)) - jTot - ROUTE.LIFE_SPARE - 6;
    const full = L.mineOn ? L.stops.reduce((a, s) => a + s.n, 0) : 0;
    L.cut = full > 0 && room < full ? Math.max(0, room) / full : 1;
    if (L.mineOn && full > 0 && L.cut * full < L.stops.length) {
      // НЕ ВЛЕЗАЕТ ИЗ-ЗА СКАЧКА К ДАЛЬНЕЙ ЗВЕЗДЕ (2026-12-15): ни телепорт (груз к вылету), ни ЖО её не достают — остановка снимается
      // тем же путём, что остановка без улова (col.lineBad → lineStops), иначе корабль ждал «мало пищи» до конца прогона (станция #9).
      if (jumpStops.size && !r.nextLine) {
        const bad = [];
        for (const q of jumpStops) for (const k of L.stops[q].keys) { (col.lineBad = col.lineBad || {})[L.stops[q].star + ':' + L.stops[q].planet + ':' + k] = col.t; bad.push(k); }
        const keep = L.stops.filter((x, q) => !jumpStops.has(q)).map(x => Object.assign({}, x, { keys: x.keys.slice() }));
        const found = lineStops(ship, col, env, bad, false), add = [];
        for (const x of found) { const y = keep.find(z => z.star === x.star && z.planet === x.planet); if (y) y.keys = Array.from(new Set(y.keys.concat(x.keys))); else add.push(x); }
        const stops = lineSort(env, col, keep.concat(add), ship);
        if (stops.length) { r.nextLine = { stops }; Colony.note(col, 'Маршрут ' + shipLabel(ship) + ': ' + bad.map(rawLabel).join(', ') + ' — дальняя остановка недосягаема, новая'); }
      }
      return lineWait(ship, T, col, 'мало пищи на жизнеобеспечение — круг не влезает');
    }
    const stay = L.mineOn ? L.stops.reduce((a, s) => a + Math.floor(s.n * L.cut), 0) : 0;
    // prepare — тот же, что у рейсов: выгрузка, пища, бак и батареи сверх бака, буры на все съёмы круга.
    const err = withLoan(loan0, () => prepare(tbl, ship, col, { tOut: sec + stay * TICK / 1000, tBack: 0, jOut: jTot, fuelNeed, n: stay, h2Need: 0, line: true, supply: hungry }, env));
    if (err) { if (/^нет буров/.test(err) && drillTrip(tbl, ship, col, env, T)) return; return lineWait(ship, T, col, err); }
    if (hungry && L.mineOn && !hasDrill(ship)) { L.mineOn = false; }   // буров нет — круг только к вахте
    // Груз вахтам на остановках и наборы под новые вахты.
    const homeSurf = env.surface(col.star, col.planet), st = Ship.stats(tbl, ship);
    L.gave = []; L.found = []; L.crew = [];
    // ЗАПРОС КОЛОНИИ — С КОРАБЛЁМ: сколько ей нужно в сутки и сколько уже лежит — снимок при вылете; на остановке
    // корабль берёт у вахты по нему, а не по складу колонии на расстоянии.
    L.req = { day: Object.assign({}, col.lineDay || {}), stock: Object.fromEntries(keys.map(k => [k, col.stock[k] || 0])), comp: {} };
    // ПРОИЗВОДСТВО СУБКОЛОНИИ — И ДЛЯ БАЗЫ (2026-12-19, слово пользователя «часть шахт и производств выносить за пределы родной планеты»):
    // компоненты цели стройки, которых базе не хватает, корабль забирает из излишка субколонии (батареи и пищу — нет)
    { const G = Colony.goalSpec(col); for (const k in (G && G.comp) || {}) if (!/^(energy|food)/.test(k)) { const n = Math.ceil(G.comp[k] - Colony.compFree(col, k)); if (n > 0) L.req.comp[k] = n; } }
    // ВОЗВРАТ ВЛОЖЕНИЙ (слово пользователя 2026-12-19: «…если вложения в колонии обернутся со временем большим поступлением в метрополию
    // ресурсов»): у субколонии корабль берёт не только сырьё маршрута, но и всё, чего дому не хватает до брони и цели стройки
    // (снимок при вылете), — из её излишка (subGive).
    L.req.lack = {}; for (const x of RAW_ALL) { const n = Colony.reserveRaw(col, x.key, { goal: true, orders: false }) + (((col.devRaw && col.t - col.devRaw.t <= COL.DAY_TICKS) ? col.devRaw[x.key] : 0) || 0) - (col.stock[x.key] || 0); if (n >= 1) L.req.lack[x.key] = Math.ceil(n); }
    L.stops.forEach((s, i) => {
      const there = env.colony(s.star, s.planet);
      if (there && there.role === 'supply') {
        env.advanceColony(there, s.star, s.planet, T);
        // ВАХТА НА ОСТАНОВКЕ ДОБЫВАЕТ И ДЛЯ БАЗЫ (решение пользователя 2026-12-09: «и вахты основывать»):
        // ресурс маршрута, которого базе мало, а вахта его не копает, — в её заказ (want); выросшая вахта
        // ставит под него шахту (Colony.autoStep, ступень «заказ базы»). Новую вахту на ту же планету не
        // поставить — колония на планете одна.
        // ЗАКАЗ БАЗЫ ВАХТЕ — С КОРАБЛЁМ: передаётся по прилёте на остановку (L.orders).
        (L.orders = L.orders || [])[i] = s.keys.filter(k => lineShort(col).includes(k));
        const q0 = (r.subReq || {})[s.star + ':' + s.planet], q = q0 && Colony.subAged(q0, col.t);
        const want = q ? Colony.grantAsk(col, q.ask, Ship.cargoFree(tbl, ship, st), q.live) : {}, gave = {};   // по привезённой заявке
        for (const k of Object.keys(want)) { const q = Ship.load(tbl, ship, col, k, want[k]); if (q > 0) gave[k] = q; }
        // ПАЁК РАБОЧЕМУ, КОТОРОГО ВЕЗЁМ, — ЭТИМ ЖЕ ГРУЗОМ (2027-01-01): вахта просила 51 паёк, рабочему нужны сутки (144) — его не сажали, а корабль вылетал ради
        // него каждый такт (1246: 29 вылетов за 36 тактов). Мера та же, что у вылета (hungry): сутки пищи на каждого, базе остаётся её нужда на сутки (core).
        if (q && q.ask.food1 > 0 && homeSurf && !(q.crewT != null && q.vt - q.crewT < COL.DAY_TICKS)) {
          const ppl = Math.min(q.crew, Colony.freePop(col, homeSurf)) + Math.min(q.hands || 0, Colony.idleOver(col, homeSurf)), has = (gave.food1 || 0) + (gave.food2 || 0) + (gave.food3 || 0);
          const n = Math.min(ppl * COL.DAY_TICKS - has, Colony.compFree(col, 'food1', { core: true }), Ship.cargoFree(tbl, ship, st) / Colony.volOf('food1'));
          if (n >= 1) { const g = Ship.load(tbl, ship, col, 'food1', Math.ceil(n)); if (g > 0) gave.food1 = (gave.food1 || 0) + g; } }
        const more = q ? Colony.devGrant(col, q.dev, Ship.cargoFree(tbl, ship, st)) : {};   // остаток трюма — излишком на её развитие
        for (const k of Object.keys(more)) { const n = Ship.load(tbl, ship, col, k, more[k]); if (n > 0) gave[k] = (gave[k] || 0) + n; }
        for (const k in gave) Colony.add(col.toSubs = col.toSubs || {}, k, gave[k]);   // счёт вложений в субколонии
        L.gave[i] = gave;
        if (q) { const key = s.star + ':' + s.planet;
          const eta = col.t + ((L.legs || []).slice(0, i + 1).reduce((a, l) => a + l.sec, 0) * 1000) / TICK + (L.mineOn ? stopTicks(ship, L.stops.slice(0, i)) : 0);   // такты стоянок — всеми шахтёрами
          r.subReq[key] = Colony.subSent(q0, gave, col.t, eta); if (col.subReq) col.subReq[key] = r.subReq[key]; }   // увезённое — не просить второй раз
        // НОВЫЙ РАБОЧИЙ опустевшей вахте — из свободных жителей колонии, летит пассажиром.
        // Не чаще раза в сутки на вахту (проба 2026-12-08: рабочий за рабочим уходил на вахту, где они
        // гибли, — база осталась без жителей) и только при провизии на него в этом же грузе или на вахте.
        const fed = ['food1', 'food2', 'food3'].reduce((a, k) => a + (gave[k] || 0), 0) >= COL.DAY_TICKS || !!(q && !q.ask.food1);   // заявка без пищи — провизия у вахты есть
        const recent = q && q.crewT != null && q.vt - q.crewT < COL.DAY_TICKS;
        // …и рука на следующее здание посёлка (Colony.subHands) — из безработных сверх нормы базы
        // людей — не больше, чем привезённой пищи на сутки каждому (пищи не просят — она у вахты есть)
        const byFood = q && q.ask.food1 ? Math.floor(['food1', 'food2', 'food3'].reduce((a, k) => a + (gave[k] || 0), 0) / COL.DAY_TICKS) : Infinity;
        const free = homeSurf ? Colony.freePop(col, homeSurf) : 0, c1 = q && fed && !recent ? Math.min(q.crew, free, byFood) : 0;
        const n = c1 + (q && fed && !recent && homeSurf ? Math.min(q.hands || 0, Math.max(0, Colony.idleOver(col, homeSurf) - c1), byFood - c1) : 0);
        if (n > 0) { col.pop -= n; ship.pax = (ship.pax || 0) + n; (L.crew = L.crew || [])[i] = n; there.crewT = there.t;
          Object.assign(r.subReq[s.star + ':' + s.planet], { crew: Math.max(0, q.crew - c1), hands: Math.max(0, (q.hands || 0) - (n - c1)), crewT: col.t }); }   // рабочий в пути — второго не слать
        return;
      }
      if (there || !homeSurf) return;
      const surf2 = env.surface(s.star, s.planet); if (!surf2 || surf2.field) return;   // в поле вахту не ставим — и не проверяем
      // ГАЗОВЫЙ ГИГАНТ (ТЗ §8.36): поверхности нет — вместо вахты на планете заказ станции на его орбите
      // с шахтой станции; закладывает её этот же круг (заказы станций — ниже, общим порядком).
      const body = planetAt(env, s.star, s.planet).p;
      if (body && (PLANET_TYPES[body.type] || {}).lowOrbit) {
        for (const key of s.keys) if (Colony.gasPlan(col, homeSurf, { key, star: s.star, planet: s.planet, name: s.name, gasSurf: surf2, short: lineShort(col).includes(key) })) break;
        return;
      }
      if (!canSub(s) || L.found.some(f => f && !f.stationPlan)) return;
      for (const key of s.keys) {
        const hex = surf2.hexes.filter(h => (h.res[key] || 0) > 0).sort((a, b) => (b.res[key] || 0) - (a.res[key] || 0))[0];
        if (!hex) continue;
        const plan = Colony.subPlan(col, homeSurf, env, { key, trips: 1, loopDays, target: { star: s.star, planet: s.planet, name: s.name, hex, surf: surf2 } });
        if (!plan) continue;
        const gave = {};
        for (const k of Object.keys(plan.take)) {
          const q = Ship.load(tbl, ship, col, k, Math.min(plan.take[k], col.station ? Colony.digSpare(col, k) : Colony.spareOf(col, k), Ship.cargoFree(tbl, ship, st) / Math.max(1e-9, Colony.volOf(k))));
          if (q > 0) gave[k] = q;
        }
        ship.pax = (ship.pax || 0) + plan.pax;
        L.gave[i] = gave;
        L.found[i] = { star: plan.star, planet: plan.planet, name: plan.name, hex: { q: plan.hex.q, r: plan.hex.r }, kit: plan.kit.map(it => ({ kind: it.kind, hex: { q: it.hex.q, r: it.hex.r } })), pax: plan.pax, want: plan.want, loopDays: plan.loopDays };
        Colony.note(col, 'Маршрут ' + shipLabel(ship) + ': везёт вахту на ' + s.name + ' за ' + rawLabel(key));
        break;
      }
    });
    // ЗАКАЗЫ СТАНЦИЙ (ТЗ §8.36): заказ у звезды, куда этот корабль ходит (своя система — любой корабль,
    // чужая — дальний, если звезда уже на маршруте или корабль не только системный), берёт ОДИН корабль.
    // Он везёт основу, запас содержания и пищу строителям, материалы модулей — сколько влезет — и строителей.
    // Заказ закреплён за кораблём пересчётом (lineReplan), остановка уже в круге; здесь — только погрузка.
    for (const P of (col.stationPlans || [])) {
      if (P.ship !== ship.id || P.loaded) continue;
      if (env.colony(P.star, P.index)) continue;
      const i = L.stops.findIndex(x => x.star === P.star && x.planet === P.index);
      if (i < 0) continue;                              // круг с этой остановкой — со следующего раза
      const homeSurf2 = env.surface(col.star, col.planet);
      // …и столько, сколько прокормит жизнеобеспечение по пути туда (обратно летит один пилот)
      if (P.daughter && homeSurf2) { const j = P.star === col.star ? 0 : jumpT(col.star, P.star, fly(ship).decks);
        P.pax = Math.max(P.hands, Math.min(P.pax, Colony.freePop(col, homeSurf2), j > 0 ? (L => { let n = paxCap(shipDesign(ship)); while (n > 0 && Ship.eatersFor(ship, n) * j + ROUTE.LIFE_SPARE + 6 > L) n--; return n; })(lifeMax(ship, col)) : Infinity)); }   // анабиоз: едят занятые модули (2026-12-29); людей — сколько свободно, не меньше рабочих мест набора
      if (!homeSurf2 || Colony.freePop(col, homeSurf2) < P.pax) { P.why = 'нет свободных жителей'; continue; }
      const parts = Colony.stationTake(P), base = parts[0], sp = k => P.daughter ? Colony.spareKit(col, k) : Colony.spareOf(col, k);
      if (!Object.keys(base).every(k => sp(k) >= base[k])) { P.why = 'излишка на основу не хватает'; continue; }
      // паёк пилоту на обратный скачок — сверх набора, остаётся в трюме
      if (P.daughter && P.star !== col.star) { const back = jumpT(P.star, col.star, fly(ship).decks) * COL.FOOD_PER_POP + ROUTE.LIFE_SPARE, has = (ship.cargo || {}).food1 || 0;
        if (sp('food1') < (base.food1 || 0) + P.pax * COL.DAY_TICKS + back - has) { P.why = 'мало пищи строителям и на обратный скачок'; continue; }
        if (has < back) Ship.load(tbl, ship, col, 'food1', back - has); }
      if (Colony.volSum(base) > Ship.cargoFree(tbl, ship, st)) { P.why = 'основа не влезает в трюм: ' + Math.round(Colony.volSum(base)) + ' из ' + Math.round(Ship.cargoFree(tbl, ship, st)); continue; }
      // Без пищи строителям хотя бы на сутки не летим: прогон 2026-12-11 — оба строителя погибли в первый такт.
      if (sp('food1') + sp('food2') < P.pax * COL.DAY_TICKS) { P.why = 'мало пищи строителям'; continue; }
      const gave = {};
      for (const part of parts) for (const k of Object.keys(part)) {
        const q = Ship.load(tbl, ship, col, k, Math.min(part[k], sp(k), Ship.cargoFree(tbl, ship, st) / Math.max(1e-9, Colony.volOf(k))));
        if (q > 0) gave[k] = (gave[k] || 0) + q;
      }
      col.pop -= P.pax; ship.pax = (ship.pax || 0) + P.pax;
      P.loaded = true;
      L.gave[i] = gave; L.found[i] = { stationPlan: true, star: P.star, index: P.index };
      Colony.note(col, 'Маршрут ' + shipLabel(ship) + ': везёт закладку станции ' + P.name);
    }
    // ЛЕТИМ РАЗВИВАТЬ, А ВЕЗТИ НЕЧЕГО (2026-12-11): проверка «вахту поставить можно» прошла, но перед вылетом
    // корабль взял провизию и топливо, и излишка на набор не осталось. Без этого круг шёл пустым и без съёма
    // (L.mineOn = false) за нулевое время — Працеце c крутила тысячи кругов за такт, прогон вставал.
    // То же — любой круг без съёма: ни груза, ни людей вахте — стоим (2026-12-22: шаттл без буров летал к вымершей вахте порожняком).
    if (!fetch && (develop || L.mineOn === false) && !L.found.some(Boolean) && !(L.crew || []).some(Boolean) && !L.gave.some(g => g && Object.keys(g).length))
    {
      if (!stocked && !develop && drillTrip(tbl, ship, col, env, T)) return;
      return lineWait(ship, T, col, stocked ? 'склад полон — подвоза хватает' : 'нет буров, а вахте дать нечего');
    }
    r.idleNoted = false; r.idleTick = null; lineQuota(col, L);
    r.leg = 0; L.i = 0;
    const out = L.legs[0];                            // нога из расчёта круга (полный трюм — худший случай)
    r.legFuel = out.fuel;
    { // тариф ускорителя за первую ногу (ТЗ §8.36) — в момент вылета
      const a0 = planetAt(env, r.home.star, r.home.planet), b0 = planetAt(env, L.stops[0].star, L.stops[0].planet);
      // перед скачком: телепорт с нынешним грузом не донесёт или не заряжен, а пищи на скачок нет — не лететь (проба 0→7: клипер
      // станции #9 ушёл с невыгруженным грузом, телепорт не потянул, экипаж погиб в скачке)
      if (a0.gs.id !== b0.gs.id && !tpOk(ship, a0.gs.id, b0.gs.id) && !Ship.jumpCheck(tbl, ship, jumpKpc(a0.gs.id, b0.gs.id, fly(ship).decks || 0)).ok)
        return lineWait(ship, T, col, 'телепорт не донесёт, а пищи на скачок нет');
      if (a0.gs.id !== b0.gs.id) { legSec(Ship.loaded(fly(ship), kOf(Ship.stats(tbl, ship).mass, Ship.cargoMass(ship))), a0.gs.id, a0.p, b0.gs.id, b0.p, true); eatJump(ship, a0.gs.id, b0.gs.id); }
    }
    { const B = lineOf(col)[ship.id]; if (B) B.anchor = false; }   // ушёл с якоря — бронь маршрута снова держится
    r.phase = 'l-go'; r.t0 = T; r.until = T + out.sec * 1000;
    // ЗАХОД НА СТАНЦИЮ ТОРГОВЦА ЗА ЭНЕРГИЕЙ (слово пользователя 2026-12-14: «заряжать свои корабли на станциях торговли —
    // выгодный способ сэкономить на полётах»): станция в своей системе продаёт энергию дешевле батарей (с учётом потери
    // при зарядке). Заход — крюк дом → станция → первая остановка вместо прямой ноги: время и топливо крюка списываются,
    // заряд берётся при вылете. Заходим, только если сбережённое (полезная энергия × (цена батареи − цена станции))
    // больше энергии крюка по цене батареи.
    if (Core.service('charge')) try {
      const off = Core.service('charge')(ship, col), Tk = off && Ship.tankOf(ship);
      if (off && Tk && Tk.store > 0) {
        const room = Math.max(0, Tk.store - (ship.charge || 0)), want = room / off.keep;
        const fs = fly(ship), h = planetAt(env, r.home.star, r.home.planet), sb = planetAt(env, off.star, off.planet), s0 = planetAt(env, L.stops[0].star, L.stops[0].planet);
        if (want >= 1 && sb.p && h.gs.id === sb.gs.id) {
          const dSec = Math.max(0, legSec(fs, h.gs.id, h.p, sb.gs.id, sb.p) + legSec(fs, sb.gs.id, sb.p, s0.gs.id, s0.p) - out.sec);
          const dFuel = Math.max(0, legFuel(fs, h.gs.id, h.p, sb.gs.id, sb.p) + legFuel(fs, sb.gs.id, sb.p, s0.gs.id, s0.p) - out.fuel);
          const perEn = COL.TOKEN_PER_EN, gain = room * perEn - want * off.price, cost = dFuel * (Tk.full || 0) * perEn;
          if (gain > cost && isFinite(dSec)) {
            const got = off.sell(ship, want);
            if (got >= 1) { r.until += dSec * 1000; r.legFuel += dFuel; r.charged = (r.charged || 0) + got;
              Colony.note(col, 'Маршрут ' + shipLabel(ship) + ': зарядка на станции торговца, ' + Math.round(got * off.keep) + ' энергии за ' + Math.round(got * off.price)); }
          }
        }
      }
    } catch (e) { /* зарядка — не ломать вылет */ }
    r.dest = { star: L.stops[0].star, planet: L.stops[0].planet, name: L.stops[0].name };
    legFrom(ship, T); ship.mine = null; ship.landed = false; ship.planet = null;
  }
  function lineWait(ship, T, col, why) {
    const r = ship.route;
    // ПРОСТОЙ: склад полон, кругу делать нечего — отметка с такта начала (Routes.expeditionCheck читает её как
    // повод расширить географию полётов).
    if (/склад полон/.test(why)) { if (r.idleTick == null) r.idleTick = col.t; } else r.idleTick = null;
    if (r.idleNoted !== why) Colony.note(col, 'Маршрут ' + shipLabel(ship) + ' ждёт у колонии: ' + why);
    r.idleNoted = why;
    r.phase = 'l-idle'; r.next = T + LINE.WAIT * TICK;
    ship.landed = true; ship.star = r.home.star; ship.planet = r.home.planet; ship.mine = null;
    // НА ЯКОРЕ — БРОНИ НЕТ (догадка пользователя 2026-12-17: «бронь не снимается во время простоя корабля и не используется, а
    // зазря копится; то же касается и батарей»): маршрут ждёт дома, потому что склад полон, и корабль стоит на якоре (Ship.anchorOf —
    // ничего не ест и не жжёт) — его суточная пища и топливо не входят в бронь и в нужду фермы (Colony.lineUpkeep/lineFuelKeep).
    // Ждёт пищи или топлива — бронь остаётся: она и есть то, чего он ждёт.
    const B = lineOf(col)[ship.id];
    if (B) B.anchor = /склад полон/.test(why) && typeof Ship.anchorOf === 'function' && Ship.anchorOf(ship);
  }
  // Улететь со стоянки: к следующей остановке или домой — с настоящей массой трюма.
  // ПРОВИЗИЯ ВАХТЕ — ПО РИСКУ, А НЕ НА 10 СУТОК (2026-12-19): круг × 1,5, не меньше SUB.DAYS — то же правило, что у брони («маршрут — круг × 1,5»).
  // С десятью сутками на 3–8 человек в посёлке лежало 5–10 тыс. пищи, а вода метрополии под неё падала с 39 до 2 тыс., и стройка стояла.
  const provDays = L => Colony.provDays((L && L.loopSec || 0) / 86400);
  function lineLeave(tbl, ship, T, env) {
    const r = ship.route, L = r.line, from = L.stops[L.i], next = L.i + 1 < L.stops.length ? L.stops[L.i + 1] : r.home;
    // ЗАЯВКА ВАХТЫ — С КОРАБЛЁМ (решение пользователя 2026-12-11: «корабль — носитель запроса», обоих): улетая с
    // остановки, корабль забирает, что вахте нужно и нужен ли ей рабочий. База грузит по этой заявке при своём
    // вылете (lineStep), склад вахты на расстоянии она не видит.
    { const v = env.colony(from.star, from.planet);
      r.subReq = r.subReq || {};
      if (v && v.role === 'supply') r.subReq[from.star + ':' + from.planet] = Colony.subRequest(v, env.surface(from.star, from.planet), provDays(r.line));
      else delete r.subReq[from.star + ':' + from.planet]; }
    // Нога — из расчёта круга (linePlan): между планетами одной звезды не прокладываем заново. Межзвёздная нога
    // проходит через станции (тариф ускорителя платится в момент вылета) — её время по-прежнему спрашиваем.
    // стоит на теле облёта (lineHop, r.on) — нога от него, расчёт круга не годится
    const on = r.on && r.on.i === L.i ? r.on : null;
    const leg = on ? null : (L.legs || [])[L.i + 1];
    const a = planetAt(env, on ? on.star : from.star, on ? on.planet : from.planet), b = planetAt(env, next.star, next.planet);
    let sec = leg ? leg.sec : NaN;
    r.legFuel = leg ? leg.fuel : 0;
    // ЖДАТЬ ЗАРЯДКИ ТЕЛЕПОРТА (2026-12-15): накопитель достаёт ногу, но ещё не заряжен, а жизнеобеспечения на скачок не хватит —
    // стоим, пока свой реактор не дозарядит (проба 0→7: клипер станции #2 прыгнул обратно скачком без пищи — экипаж погиб).
    if (a.gs.id !== b.gs.id) {
      const kpc = jumpKpc(a.gs.id, b.gs.id, fly(ship).decks || 0), c = kpc > 0 ? Ship.teleportCheck(partsTable(), ship, kpc, T) : null;
      // перегруз под телепорт, а ЖО на скачок не хватит — за борт тяжёлое, пока телепорт не донесёт (экипаж важнее груза)
      if (c && c.has && c.E > c.cap && !Ship.jumpCheck(partsTable(), ship, kpc).ok) {
        const C = ship.cargo || {}; let thrown = 0;
        for (const k of Object.keys(C).filter(k => RAW_ALL.some(x => x.key === k)).sort((x, y) => (Colony.massOf(y) || 1) - (Colony.massOf(x) || 1))) {
          const over = tpRoomT(ship, a.gs.id, b.gs.id); if (over >= 0) break;
          const q = Math.min(C[k], Math.ceil(-over / (Colony.massOf(k) || 1))); C[k] -= q; thrown += q; if (C[k] <= 1e-9) delete C[k];
        }
        if (thrown) { const hc = env.colony(r.home.star, r.home.planet); if (hc) Colony.note(hc, 'Маршрут ' + shipLabel(ship) + ': за борт ' + Math.round(thrown) + ' ед. — телепорт не донёс бы груз');
          return lineLeave(tbl, ship, T, env); }
      }
      if (c && c.has && !c.ok && c.E <= c.cap && !Ship.jumpCheck(partsTable(), ship, kpc).ok && c.waitMs > 0 && isFinite(c.waitMs)) {
        r.next = T + Math.max(TICK, c.waitMs); r.tpWait = (r.tpWait || 0) + 1; return false;
      }
    }
    if (!leg || a.gs.id !== b.gs.id) {
      const st = Ship.stats(tbl, ship), fsL = Ship.loaded(fly(ship), kOf(st.mass, Ship.cargoMass(ship)));
      if (!leg) r.legFuel = legFuel(fsL, a.gs.id, a.p, b.gs.id, b.p);
      sec = legSec(fsL, a.gs.id, a.p, b.gs.id, b.p, true);
      if (a.gs.id !== b.gs.id && !tpOk(ship, a.gs.id, b.gs.id) && !Ship.jumpCheck(tbl, ship, jumpKpc(a.gs.id, b.gs.id, fly(ship).decks || 0)).ok) {
        // последняя страховка: ни телепорт, ни ЖО не донесут — ждать на остановке (зарядка, ЖО из трюма); экипаж важнее круга
        Ship.rechargeFromHold && Ship.rechargeFromHold(tbl, ship);
        // …и со склада поселения, у которого стоим (2026-12-25): баржа #1056 двое суток ждала пищи на 5593:0 при 1 300 пищи на его складе, припасов не везла — и
        // поселение вымерло вместе с её стоянкой. Пища на скачок возвращается ему грузом следующего круга.
        { const v = env.colony(from.star, from.planet); if (v && !Ship.jumpCheck(tbl, ship, jumpKpc(a.gs.id, b.gs.id, fly(ship).decks || 0)).ok) Ship.recharge(tbl, ship, v); }
        if (!Ship.jumpCheck(tbl, ship, jumpKpc(a.gs.id, b.gs.id, fly(ship).decks || 0)).ok) { r.next = T + TICK; r.tpWait = (r.tpWait || 0) + 1; return false; }
      }
      if (a.gs.id !== b.gs.id) eatJump(ship, a.gs.id, b.gs.id);   // пища за скачок (ТЗ §7.0)
    }
    Ship.refuel(ship, null);
    legFrom(ship, T); ship.mine = null; ship.landed = false; ship.planet = null; r.on = null;
    if (next === r.home) { r.phase = 'l-home'; r.dest = { star: r.home.star, planet: r.home.planet, name: 'колония' }; }
    else { L.i++; r.phase = 'l-go'; r.dest = { star: next.star, planet: next.planet, name: next.name }; }
    r.until = T + (isFinite(sec) ? sec : 0) * 1000;
    return true;
  }
  // ОБЛЁТ ОСТАНОВКИ (слова пользователя 2026-12-30: «это можно зашить в постоянный маршрут, формировать его раз и делать постоянный облёт, но важно помнить,
  // что гекс могут добыть другие и нужно брать лучшие гексы внутри маршрута»; «важно не только улов, но и время»; «если полёт долгий, проще подождать… 5 минут»):
  // шахтёры на этом теле в такте отработали, а съёмов остановки ещё мало — вместо ожидания такта корабль летит на другое тело той же звезды с сырьём
  // остановки, где его шахтёры свободны. Тела облёта — один раз на остановку (L.ring[i]: окупающий бур гекс с её сырьём, stopYield), гекс — на месте
  // лучший свободный (bestHexAt: снятые другими в этом такте пропускаются). Лететь — не дольше ROUTE.HOP_SEC, улов дороже батарей на перелёт (та же мерка,
  // что у рейса «нужды», decideNext), и топлива хватает потом домой; из годных — наибольший улов ÷ (секунды пути + 10).
  function lineHop(tbl, ship, T, env, s0, s, wantK, col) {
    const r = ship.route, L = r.line;
    if (!wantK.length || !Ship.hasMiner(ship)) return false;
    const gs = env.galaxy().stars[s.star], sys = systemOf(gs), cur = sysBody(sys, s.planet); if (!cur) return false;
    L.ring = L.ring || {};
    if (!L.ring[L.i] || L.ring[L.i].key !== s0.star + ':' + s0.planet + ':' + s0.keys.join(',')) {
      const share = Ship.mineShare(ship), list = [];
      for (const p of sys.bodies) {
        if (!PLANET_TYPES[p.type].landable || s0.star === r.home.star && p.index === r.home.planet) continue;
        const sf = env.surface(s0.star, p.index); if (!sf) continue;
        if (sf.hexes.some(h => s0.keys.some(k => stopYield(h, k, share) > 0))) list.push(p.index);
      }
      L.ring[L.i] = { key: s0.star + ':' + s0.planet + ':' + s0.keys.join(','), bodies: list };
    }
    const st = Ship.stats(tbl, ship), fsL = Ship.loaded(fly(ship), kOf(st.mass, Ship.cargoMass(ship)));
    const hs = env.galaxy().stars[r.home.star], hp = sysBody(systemOf(hs), r.home.planet);
    const hopCost = fr => hopCostOf(ship, fr);
    const W = {}; for (const k of wantK) W[k] = 1;
    let best = null;
    for (const idx of L.ring[L.i].bodies) {
      if (idx === s.planet || !Ship.harvestReady(ship, s.star, idx, null, T)) continue;
      if (Colony.mineForeign(Colony.colOwner(col), s.star, idx)) continue;
      const p = sysBody(sys, idx), sf = env.surface(s.star, idx); if (!p || !sf) continue;
      const sec = legSec(fsL, gs.id, cur, gs.id, p); if (!isFinite(sec) || sec > ROUTE.HOP_SEC) continue;
      const f = legFuel(fsL, gs.id, cur, gs.id, p); if (f + legFuel(fsL, gs.id, p, hs.id, hp) > shipFuel(ship) + 1e-9) continue;
      const b = bestHexAt(s.star, idx, sf, W, T + sec * 1000, Ship.mineShare(ship), null); if (!b || !(b.v > 0)) continue;
      const o = Colony.shipOutput(b.hex, Ship.mineShare(ship)); let haul = 0; for (const k of wantK) haul += (o[k] || 0) * (RESOURCE_VALUE[k] || 0);
      if (haul <= hopCost(f)) continue;
      const score = b.v / (sec + 10);
      if (!best || score > best.score) best = { p, sec, f, score };
    }
    if (!best) return false;
    legFrom(ship, T); ship.mine = null; ship.landed = false; ship.planet = null;
    r.phase = 'l-hop'; r.dest = { star: s.star, planet: best.p.index, name: best.p.name }; r.legFuel = best.f; r.until = T + best.sec * 1000;
    return true;
  }
  function lineStep(tbl, ship, T, env) {
    const r = ship.route, L = r.line, col = env.colony(r.home.star, r.home.planet);
    if (!col) { ship.route = null; env.placed(ship); return; }
    // ПЕРЕСМОТР — ПО СОБЫТИЮ КОЛОНИИ ИЛИ КОГДА КОРАБЛЬ ДОМА (решение пользователя 2026-12-11: «обмен должен
    // происходить во время взлётов корабля — корабль как бы носитель запроса»). Корабль вернулся с круга или ждёт
    // вылета — он забирает запрос колонии: пересмотр маршрутов. Только по событиям колонии (пробовали): перевод
    // на нехватку не делался — простой и подвоз по факту событиями колонии не бывают, космодром Працеце c не встал.
    const home1 = r.phase === 'l-idle' || r.phase === 'l-home';
    // КОРАБЛЬ В SOS СТОИТ (2027-01-01, гибель 1246): топлива не жжёт и ничего не везёт, а запись маршрута держала прежние числа — бронь батарей и воды росла под
    // расход, которого нет. Запись стоит, как у корабля на якоре, пока он не вернётся с круга (lineBook).
    if (Ship.sosOf(ship) && lineOf(col)[ship.id]) Object.assign(lineOf(col)[ship.id], { anchor: true, rate: {} });
    if (home1) { shipDuties(col, env); rawOffers(tbl, col, env); }
    if (home1 || col.lineSig !== Colony.eventSig(col)) { expeditionCheck(tbl, ship, col, env); lineReplan(tbl, col, env, T, home1); }
    if (r.phase === 'l-idle') {
      env.advanceColony(col, r.home.star, r.home.planet, T);
      Ship.advance(tbl, ship, null, T);
      if (r.stop) { delete lineOf(col)[ship.id]; ship.route = null; Colony.note(col, 'Маршрут снят: ' + shipLabel(ship)); env.placed(ship); return; }
      if (shipCut(ship, col, env)) { env.placed(ship); return; }   // стоит у колонии без дела, а флот не по доходу — разобран
      if (idleTrip(tbl, ship, col, env, T)) return;
      lineLoop(tbl, ship, T, env, col); env.placed(ship); return;
    }
    Ship.advance(tbl, ship, null, T);                       // экипаж ест
    if (r.phase === 'l-hop') {                              // прилёт облётом на соседнее тело остановки (lineHop) — сразу съём
      ship.star = r.dest.star; ship.planet = r.dest.planet; ship.landed = true;
      burnFuel(ship, r.legFuel);
      r.on = { i: L.i, star: r.dest.star, planet: r.dest.planet }; r.hops = (r.hops || 0) + 1;
      r.phase = 'l-stay'; r.next = T;
      env.placed(ship); return;
    }
    if (r.phase === 'l-go') {                               // прилёт на остановку
      const s = L.stops[L.i]; r.on = null;
      (L.seen = L.seen || {})[s.star + ':' + s.planet] = 1;   // сюда корабль уже летает
      ship.star = s.star; ship.planet = s.planet; ship.landed = true;
      burnFuel(ship, r.legFuel);
      let there = env.colony(s.star, s.planet);
      const gave = (L.gave || [])[L.i] || {}, goods = {};
      for (const k in gave) { const q = Math.min(gave[k], (ship.cargo || {})[k] || 0); if (q > 0) { ship.cargo[k] -= q; if (ship.cargo[k] <= 1e-9) delete ship.cargo[k]; goods[k] = q; } }
      const plan = (L.found || [])[L.i];
      if (plan && plan.stationPlan && !there) {
        const P = (col.stationPlans || []).find(x => x.star === plan.star && x.index === plan.index);
        const surf2 = env.surface(s.star, s.planet);
        if (P && surf2) {
          ship.pax = Math.max(0, (ship.pax || 0) - P.pax);
          there = Colony.stationFound(col, P, surf2, T, goods);
          env.putColony(s.star, s.planet, there);
        } else if (!P) for (const k in goods) Colony.add(ship.cargo = ship.cargo || {}, k, goods[k]);   // заказ снят — груз домой
      } else if (plan && !there && !Colony.foreign(Colony.colOwner(col), s.star, plan.planet)) {
        const surf2 = env.surface(s.star, plan.planet), hex = surf2 && surf2.hexes.find(h => h.q === plan.hex.q && h.r === plan.hex.r);
        if (hex) {
          const full = Object.assign({}, plan, { hex, kit: plan.kit.map(it => ({ kind: it.kind, hex: surf2.hexes.find(h => h.q === it.hex.q && h.r === it.hex.r) || hex })) });
          ship.pax = Math.max(0, (ship.pax || 0) - plan.pax);
          there = Colony.foundSub(col, full, surf2, T, goods);
          env.putColony(s.star, plan.planet, there);
          const ref = (col.subs || []).find(x => x.star === s.star && x.planet === plan.planet); if (ref) ref.line = ship.id;
        }
      } else if (there && there.role === 'supply') {
        env.advanceColony(there, s.star, s.planet, T);
        const crew = (L.crew || [])[L.i] || 0;
        if (crew > 0) {
          there.pop = (there.pop || 0) + crew; ship.pax = Math.max(0, (ship.pax || 0) - crew); L.crew[L.i] = 0;
          Colony.note(col, 'Маршрут ' + shipLabel(ship) + ': новый рабочий на вахту ' + s.name);
          Colony.note(there, 'Прибыл рабочий с базы: жителей ' + there.pop);
        }
        for (const k in goods) {
          if (RAW_ALL.some(x => x.key === k)) Colony.store(there, k, goods[k]);
          else { there.comp = there.comp || {}; there.comp[k] = (there.comp[k] || 0) + goods[k]; }
        }
        for (const k of (L.orders || [])[L.i] || []) if (!(there.want || []).includes(k)) {
          there.want = (there.want || []).concat(k);
          const rec = (col.subs || []).find(x => x.star === s.star && x.planet === s.planet);
          if (rec) rec.want = (rec.want || []).concat(rec.want && rec.want.includes(k) ? [] : [k]);
          Colony.note(col, 'Вахта ' + s.name + ' получила заказ базы: ' + rawLabel(k));
        }
        Colony.subBuild(there);
        // Забираем её добычу: ресурсы маршрута первыми, потом по ценности.
        // ЗАБИРАЕМ ТОЛЬКО НУЖНОЕ (решение пользователя 2026-12-08: «вахты должны вырастать в настоящие
        // колонии за счёт накопления ресурсов, так как корабли основной колонии забирают то, что нужно, а
        // не всё подряд»): только ресурсы маршрута и не больше, чем колонии не хватает до LINE.STOCK_DAYS
        // суток содержания (col.lineDay). Остальное остаётся вахте — на её стройку (Colony.autoStep).
        const give = Colony.subGive(there), st = Ship.stats(tbl, ship), Rq = L.req || { day: col.lineDay || {}, stock: col.stock }, dayN = Rq.day;
        for (const k of Object.keys(give)) {
          const lack = Math.max(0, ((Rq.lack || {})[k] || 0) - ((ship.cargo || {})[k] || 0));
          if (!s.keys.includes(k)) { if (lack >= 1) give[k] = Math.min(give[k], lack); else delete give[k]; continue; }
          if (dayN[k] > 0) give[k] = Math.min(give[k], Math.max(lack, dayN[k] * stockDays(col, k) - (Rq.stock[k] || 0) - ((ship.cargo || {})[k] || 0)));
        }
        for (const k of Object.keys(give).sort((a, b) => (RESOURCE_VALUE[b] || 0) - (RESOURCE_VALUE[a] || 0))) {
          const q = Math.min(give[k], Ship.cargoFree(tbl, ship, st) / Math.max(1e-9, Colony.volOf(k)));
          if (q <= 0) continue;
          there.stock[k] -= q; Colony.add(ship.cargo = ship.cargo || {}, k, q); Colony.add(col.fromSubs = col.fromSubs || {}, k, q);   // счёт поступлений от субколоний (отчёт прогона)
        }
        for (const k in Rq.comp || {}) {
          const q = Math.floor(Math.min(Rq.comp[k], Colony.compFree(there, k, { goal: true }), Ship.cargoFree(tbl, ship, st) / Math.max(1e-9, Colony.volOf(k))));
          if (q >= 1) { there.comp[k] -= q; Rq.comp[k] -= q; Colony.add(ship.cargo = ship.cargo || {}, k, q); Colony.add(col.fromSubs = col.fromSubs || {}, k, q); }
        }
      }
      r.phase = 'l-stay'; r.stayed = 0; r.busyHex = 0; r.next = T;
      env.placed(ship); return;
    }
    if (r.phase === 'l-stay') {                             // съём на остановке, раз в такт
      // где корабль стоит: тело остановки или соседнее тело её облёта (r.on, lineHop) — съём и проверки идут там
      const s0 = L.stops[L.i], s = r.on && r.on.i === L.i ? Object.assign({}, s0, { star: r.on.star, planet: r.on.planet }) : s0, st = Ship.stats(tbl, ship);
      const surf = env.surface(s.star, s.planet);
      let backS = (L.back || [])[L.i];                     // путь домой — из расчёта круга
      if (backS == null) { const a = planetAt(env, s.star, s.planet), h = planetAt(env, r.home.star, r.home.planet); backS = legSec(fly(ship), a.gs.id, a.p, h.gs.id, h.p); }
      const nx = L.i + 1 < L.stops.length ? L.stops[L.i + 1] : r.home;
      const backT = Math.ceil(backS / (TICK / 1000)) + (tpLeg(ship, s.star, r.home.star, null) ? 0 : jumpT(s.star, r.home.star, fly(ship).decks));   // со скачком домой — если телепорт не донесёт
      const tired = Ship.lifeTicks(tbl, ship, st) <= backT + ROUTE.LIFE_SPARE;
      // МЕСТО ПОД СЛЕДУЮЩИЕ ОСТАНОВКИ (разбор станций 2026-12-15): съём берёт ВСЁ сырьё гекса, и трюм забивался на первых
      // остановках — до воды и водорода место не доходило («вода 0; водород 0» каждый круг), буры делать было не из чего, и
      // корабль вставал «нет буров». Каждой следующей остановке со своим сырьём, которое просит дом (col.lineNeed), — равная
      // доля трюма.
      const laterQ = L.quota ? L.stops.reduce((a, x, i) => a + (i > L.i && x.keys.some(k => (col.lineNeed || []).includes(k)) ? stopN(L, i) : 0), 0) / Math.max(1, L.stops.reduce((a, x, i) => a + stopN(L, i), 0)) : null;   // доля трюма — по съёмам
      const later = L.stops.slice(L.i + 1).filter(x => x.keys.some(k => (col.lineNeed || []).includes(k))).length;
      const hold = laterQ != null ? cargoCapacity(shipDesign(ship)) * laterQ : later ? cargoCapacity(shipDesign(ship)) * later / L.stops.length : 0;
      // межзвёздная нога дальше — груз не больше, чем донесёт телепорт (запас — последний съём ×1,5)
      const tpRoom = tpRoomT(ship, s.star, nx.star), lastT = ((r.lastHvT || 0) * 1.5);
      let done = tpRoom < lastT || r.stop || tired || L.mineOn === false || r.stayed >= Math.floor(stopN(L, L.i) * (L.cut ?? 1)) || !hasDrill(ship) || Ship.cargoFree(tbl, ship, st) < 1 + hold || !surf;
      // КОПАЕМ ТОЛЬКО ТО, ЧЕГО ДОМУ МАЛО (2026-12-15, станции торговца): бур тратится на каждый съём, а съём на остановке
      // «реголит + осмирид» шёл по гексу обоих — у станции #0 осмирида 7 000 при нужде 22 в сутки, реголита 230, и буры
      // (7 реголита каждый) съедали больше реголита, чем привозил круг. Сырьё, которого дома на срок запаса (то же «склад
      // полон», что у вылета круга), — не цель гекса и не берётся; остановка, где брать нечего, — пропускается.
      // Мерка «мало»: у станции — запас ниже нужды маршрута × срок риска (то же «склад полон», что у вылета круга, lowStock); у
      // колонии — всё, что она сейчас не выбрасывает (Colony.dumping). Колонии мерку строже пробовали (просьба маршрута или
      // недостача очередей): выброс осмирида упал 49 → 4 тыс., но кораблей стало 40 вместо 50, жителей 365 вместо 392, зданий
      // 325 вместо 378 — «лишний» осмирид уходил потом в стройку (Журнал 2026-12-15).
      const lowK = k => {
        if (Colony.dumping(col, k)) return false;
        if (!col.station) return true;
        return !(((col.lineDay || {})[k] || 0) > 0) || (col.stock[k] || 0) < col.lineDay[k] * stockDays(col, k);
      };
      const wantK = s.keys.filter(lowK); let noHex = !surf;
      // ЧУЖАЯ ПЛАНЕТА — ВИНА ОСТАНОВКИ (2026-12-29): съём там запрещён (Colony.mineForeign), а ошибка съёма считалась виной корабля (как «нет буров»), и остановку
      // не судили никогда: клипер станции #0 кружил к планете колонии NPC и стоял сутками «круг пустой». Её ресурсы — сразу «без улова», дома круг её снимает.
      if (Colony.mineForeign(Colony.colOwner(col), s.star, s.planet)) { L.miss = L.miss || {}; for (const k of s.keys) L.miss[k] = LINE.BAD_LOOPS; noHex = true; done = true; }
      // сырьё, которого дому хватает, на этом круге не копали — это не промах остановки (иначе через LINE.BAD_LOOPS кругов
      // хорошую остановку снимали навсегда: прогон 0→20 2026-12-15 — станции потеряли остановки реголита и воды)
      for (const k of s.keys) if (!wantK.includes(k)) { (L.sated = L.sated || {})[k] = 1; (L.wasSated = L.wasSated || {})[k] = 1; }
      if (!done && !wantK.length) done = true;
      // ВСЕ ШАХТЁРЫ ЗА ТАКТ (слово пользователя 2026-12-25): прежде один съём за такт, остальные шахтёры ждали; теперь съёмы остановки
      // идут всеми свободными шахтёрами, пока не набрано число съёмов остановки (stopN), трюм или телепорт не упёрлись.
      while (!done && Ship.harvestReady(ship, s.star, s.planet, null, T)) {
        const W = {}; for (const k of wantK) W[k] = 1;
        const b = bestHexAt(s.star, s.planet, surf, W, T, Ship.mineShare(ship), null);
        if (!b) {
          // ГЕКСЫ СНЯТЫ В ЭТОМ ТАКТЕ — ЖДЁМ СЛЕДУЮЩЕГО (2027-01-01): второй шахтёр не находил свободного гекса, и корабль улетал после одного съёма
          // из 36–72: круг ради 12 водорода стоил 52 батареи. Гекса с нужным нет вовсе (или он под постройкой) — остановка пуста, как и прежде.
          const later1 = surf.hexes.some(h => hexValue(h, W, Ship.mineShare(ship)) > 0 && !Colony.hexBuilt(s.star, s.planet, h));
          if (later1) { r.busyHex = 1; break; }
          if (!(r.stayed > 0)) noHex = true; done = true; break;
        }
        // Выбрасываемое домом остаётся на гексе — трюм под остальное (Colony.dumping, 2026-12-14).
        const skip = {}; for (const k of RAW_ALL) if (Colony.dumping(col, k.key) || (col.lineDay || {})[k.key] > 0 && !lowK(k.key)) skip[k.key] = 1;
        const got = Ship.harvest(tbl, ship, b.hex, s.star, s.planet, T, false, Object.keys(skip).length ? skip : null);
        if (got.err) done = !/гекс уже снят|шахтёры/.test(got.err);
        // нет буров или энергии на бур — вина корабля, не остановки: круг без улова не снимает её (станции #2 и #8, прогон 0→20
        // 2026-12-15: клипер без буров отработал три круга вхолостую, и все остановки своей системы ушли в col.lineBad навсегда)
        if (got.err && /нет буров|нет энергии на бур/.test(got.err)) for (const k of wantK) { (L.sated = L.sated || {})[k] = 1; (L.wasSated = L.wasSated || {})[k] = 1; }
        else if (!got.err) { r.stayed++; Ship.refuel(ship, null); r.lastHvT = Object.entries(got.got || {}).reduce((a, [k, v]) => a + v * (Colony.massOf(k) || 1), 0); }
        if (got.err) break;
        if (tpRoomT(ship, s.star, nx.star) < (r.lastHvT || 0) * 1.5 || r.stayed >= Math.floor(stopN(L, L.i) * (L.cut ?? 1)) || !hasDrill(ship) || Ship.cargoFree(tbl, ship, st) < 1 + hold) done = true;
      }
      // НЕ КОПАЛИ ВОВСЕ — вина корабля, не остановки (2026-12-22, Працеце c: трюм полон или буры кончились на первой остановке, и три газовых гиганта с
      // водородом сняты за «нет улова» навсегда). Судим остановку только по съёму или если гекса с ресурсом нет (noHex).
      if (done && !(r.stayed > 0) && r.busyHex) noHex = true;   // ждали, а гекс каждый такт снимали другие — судим остановку
      if (done && !(r.stayed > 0) && !noHex) for (const k of s.keys) { (L.sated = L.sated || {})[k] = 1; (L.wasSated = L.wasSated || {})[k] = 1; }
      if (done) { if (lineLeave(tbl, ship, T, env) !== false) env.placed(ship); return; }
      if (lineHop(tbl, ship, T, env, s0, s, wantK, col)) { env.placed(ship); return; }
      r.next = (Colony.tickAt(T) + 1) * TICK;
      return;
    }
    // l-home — дома: выгрузка, счёт подвоза, новый круг
    ship.star = r.home.star; ship.planet = r.home.planet; ship.landed = true;
    burnFuel(ship, r.legFuel);
    env.advanceColony(col, r.home.star, r.home.planet, T);
    const goods = Object.assign({}, ship.cargo || {});
    Ship.unload(ship, col, true);
    for (const k in goods) if (RAW_ALL.some(x => x.key === k)) L.got[k] = (L.got[k] || 0) + goods[k];
    L.loops++; r.trips++; lineSeen(ship, L, goods);
    r.last = { t: T, from: L.stops.map(s => s.name).join(' → '), goods };
    lineBook(col, ship, r);
    // ОСТАНОВКА, КОТОРАЯ НЕ ДАЁТ СВОЕГО РЕСУРСА, СНИМАЕТСЯ (2026-12-11, Нуильфе-131 b: осмирид 0 за 78 кругов, колония
    // проела склад и потеряла производство и купола за долги). LINE.BAD_LOOPS кругов без ресурса — ресурс уходит
    // с этой остановки (col.lineBad), ему ищется другая (lineStops: своя система, соседние звёзды, порталы).
    // Пустые круги — ПОДРЯД (L.miss[ресурс]), а не за всё время маршрута (2026-12-12): у Улсуряр-794 b родий когда-то
    // пришёл (6 155), гексы потом закрылись, и проверка по сумме не срабатывала 5 000 кругов.
    L.miss = L.miss || {};
    if (L.mineOn !== false) for (const s of L.stops) for (const k of s.keys) L.miss[k] = (goods[k] || 0) > 0 ? 0 : (L.sated || {})[k] ? (L.miss[k] || 0) : (L.miss[k] || 0) + 1;
    // круги без съёма остановку не судят: у маршрута, что возит одну провизию, её снимали за «нет улова», и вахту бросали
    else for (const s of L.stops) for (const k of s.keys) (L.wasSated = L.wasSated || {})[k] = 1;
    L.sated = {};   // круг без съёма (склад полон) — не промах
    if ((L.loops >= LINE.BAD_LOOPS || Object.values(L.miss).some(v => v > LINE.BAD_LOOPS)) && !r.nextLine) {
      const bad = [];
      for (const s of L.stops) for (const k of s.keys) if (!((L.got || {})[k] > 0) && !(L.wasSated || {})[k] || (L.miss[k] || 0) >= LINE.BAD_LOOPS) { (col.lineBad = col.lineBad || {})[s.star + ':' + s.planet + ':' + k] = col.t; bad.push(k); }
      if (bad.length) {
        const keep = L.stops.map(s => Object.assign({}, s, { keys: s.keys.filter(k => !bad.includes(k)) })).filter(s => s.keys.length);
        const found = lineStops(ship, col, env, bad, false), add = [];
        for (const x of found) { const s = keep.find(y => y.star === x.star && y.planet === x.planet); if (s) s.keys = Array.from(new Set(s.keys.concat(x.keys))); else add.push(x); }
        const stops = lineSort(env, col, keep.concat(add), ship);
        Colony.note(col, 'Маршрут ' + shipLabel(ship) + ': ' + bad.map(rawLabel).join(', ') + ' — ' + LINE.BAD_LOOPS + ' кругов без улова, '
          + (stops.some(s => bad.some(k => s.keys.includes(k))) ? 'новая остановка' : 'другой остановки нет — нужен корабль дальше'));
        if (stops.length) r.nextLine = { stops };
        // ДРУГОЙ ОСТАНОВКИ НЕТ — МАРШРУТ СНИМАЕТСЯ (2026-12-12): Улсуряр-794 b крутила круг к луне за родием 5 186 раз за
        // 20 суток, каждый — 0 родия и 16 батарей; батареи не доходили до брони, майнинг-ферма не майнила, крипта 0.
        // Корабль свободен: пересчёт (lineReplan) даст ему другую работу.
        else { delete lineOf(col)[ship.id]; ship.route = null; env.placed(ship); return; }
      }
    }
    // ПУСТОЙ КРУГ — НЕ ПОВТОРЯТЬ СРАЗУ (2026-12-12): круг без улова начинался в той же минуте снова и жёг взлёт за взлётом.
    // Привёз ноль — ждём у колонии, как при полном складе, и при вахте на остановке тоже: шаттл Улсуряр-794 b крутил
    // круги «к вахте» по десятку за такт, 1 000 батарей в сутки. Вахту снабжает следующий круг после ожидания.
    // Пустые круги подряд — ожидание растёт вдвое (6, 12, 24 … тактов, не больше суток): баржа Улсуряр-794 b летала «развивать
    // вахту», которую на месте не закладывала, и жгла 44 батареи каждые 6 тактов.
    if (!r.nextLine && !(Object.keys(goods).some(k => RAW_ALL.some(x => x.key === k) && goods[k] > 0))) {   // остановки сменились — новый круг без ожидания
      L.empty = (L.empty || 0) + 1;
      Colony.note(col, 'Маршрут ' + shipLabel(ship) + ', круг ' + L.loops + ': пусто');
      lineWait(ship, T, col, 'круг пустой');
      r.next = T + LINE.WAIT * TICK;   // было 1–24 ч с удвоением; лететь ли снова, решает вылет круга в следующий такт (2026-12-29)
      return;
    }
    L.empty = 0;
    Colony.note(col, 'Маршрут ' + shipLabel(ship) + ', круг ' + L.loops + ': ' + L.stops.map(s => s.keys.map(k => rawLabel(k) + ' ' + Math.round(goods[k] || 0)).join(', ')).join('; '));
    if (r.stop) { delete lineOf(col)[ship.id]; ship.route = null; Colony.note(col, 'Маршрут снят: ' + shipLabel(ship) + ' у колонии'); env.placed(ship); return; }
    if (lineFact(tbl, ship, col, env, r) === 'drop') { lineDrop(ship, col, T, env); env.placed(ship); return; }
    if (shipCut(ship, col, env)) return;
    if (shipRenew(tbl, ship, col, env)) return;
    lineLoop(tbl, ship, T, env, col);
    env.placed(ship);
  }
  // АВТОМАТ: колония просит подвоз (col.lineNeed — сырьё, которого не хватает на содержание космодрома
  // и под которое нет гекса для своей шахты, ставит Colony.autoStep). Корабль из очереди заданий
  // берёт маршрут — снабженец (роль 'sys') первым. Остановки — планеты СВОЕЙ системы с лучшим гексом
  // каждого ресурса (ресурсы с одной планеты — одна остановка); от ближней к дальней.
  // Остановки под ресурсы need: лучшая планета своей системы (или ближайшей звезды, где есть) на каждый
  // ресурс; заодно место вахты в col.lineTarget. Общая для нового маршрута и для расширения старого.
  // СКАЧОК ТУДА И ОБРАТНО — ИЗ ЖИЗНЕОБЕСПЕЧЕНИЯ (ТЗ §7.0): одна мерка на остановки маршрута, на место дочерней колонии (planReach) и на
  // корабль закладки (lineReplan). Без неё место выбиралось у звезды, до которой корабль не долетит, и он стоял дома (Улсуряр, 5224).
  // ДАЛЬНИЙ РЕЙС — ПО ЛУЧШЕЙ ПИЩЕ ДОМА (2026-12-29, слово пользователя: «научить NPC это учитывать и использовать, если нужен дальний перелёт»): col задан — ЖО
  // меряется сытостью пищи, которой колония заправит корабль целиком (Ship.bestFoodK, заправка recharge берёт старшую первой); без col — что в ЖО сейчас.
  const lifeMax = (ship, col) => (tb => { if (!tb) return Infinity; const st = Ship.stats(tb, ship); return Ship.lifeUnits(tb, st) * Ship.bestFoodK(tb, ship, col) / (Ship.crew(ship) * COL.FOOD_PER_POP); })(partsTable());
  // pax — поселенцы в анабиозе: туда едят экипаж и занятые колониальные модули (Ship.eatersFor), обратно — экипаж (паёк пилоту на обратный скачок едет в трюме).
  const jumpReach = (ship, a, b, ks, lifeT, pax, col) => a === b || (tpLeg(ship, a, b, ks, ROUTE.TP_LOAD) ? 0 : (tpOk(ship, a, b) ? 1 : Math.max(2, Ship.eatersFor(ship, pax || 0)))) * jumpT(a, b, fly(ship).decks) + ROUTE.LIFE_SPARE + 6 <= (lifeT == null ? lifeMax(ship, col) : lifeT);
  // Долетит ли хоть один корабль маршрутов колонии до звезды с закладкой
  // Корабль, который довезёт закладку P: набор целиком в трюм и люди на рабочие места набора (P.hands) живыми
  const planFits = (ship, col, P) => !ship.dead && !ship.rescuer && Ship.hasMiner(ship) && !militaryRole(shipRole(ship)) && (P.star === col.star || !sysOnlyShip(ship) && jumpReach(ship, col.star, P.star, [], null, P.hands || 0, col))
    && (!P.daughter || cargoCapacity(shipDesign(ship)) >= Colony.volSum(Colony.stationTake(P)[0]));
  const planReach = (col, P, ships) => (ships || []).some(x => planFits(x, col, P));
  function lineStops(ship, col, env, need, useShuttle) {
    const gal = env.galaxy(), gs = gal.stars[col.star], share = Ship.mineShare(ship), crit = critKeys(col);
    // Лучшее тело звезды под ресурс k: добыча лучшего гекса ÷ (секунды пути от колонии + ROUTE.STOP_SEC).
    // С 2026-12-09 — С УЧЁТОМ ДОРОГИ (пользователь: «научить корабли добывать и строить шахты на лунах»):
    // прежде выигрывал богатейший гекс системы, и луна своей планеты (лёт — секунды) проигрывала дальней
    // планете из-за пустой породы — вахт на лунах за 10 суток мира из 12 колоний не было ни одной.
    const fs = fly(ship), homeP = sysBody(systemOf(gs), col.planet);
    const bestAt = (star, k) => {
      let best = null;
      for (const p of systemOf(star).bodies) {
        if (!PLANET_TYPES[p.type].landable) continue;
        // СВОЯ ПЛАНЕТА — НЕ ОСТАНОВКА (2026-12-11): её копают шахты колонии; круг «домой → домой» шёл за нулевое время,
        // съём закрыт лимитом такта, и корабль крутил тысячи кругов за такт (Працеце c, прогон вставал).
        if (star.id === col.star && p.index === col.planet) continue;
        if (Colony.mineForeign(Colony.colOwner(col), star.id, p.index)) continue;   // на чужой планете добывать нельзя; NPC у игрока — можно (mineForeign)
        const surf = env.surface(star.id, p.index); if (!surf) continue;
        // ОДНО ПРАВИЛО С СЪЁМОМ (2026-12-11, Нуильфе-131 b): остановку выбирает та же мерка, что гекс на месте
        // (stopYield = hexValue: улов окупает бур). Прежде сектор поля с осмиридом 3 % за такт округлялся до 1 штуки
        // за съём, маршрут ставился, а на месте гекс отбрасывался — 78 кругов привезли ноль. Остановка, что по факту
        // не дала ресурса (col.lineBad), больше не выбирается.
        if ((col.lineBad || {})[star.id + ':' + p.index + ':' + k] || (col.lineLoss || {})[lossKey(star.id, p.index, k, ship)] != null && !crit.has(k)) continue;
        let v = 0; for (const h of surf.hexes) v = Math.max(v, stopYield(h, k, share));
        // ПОЛЕ — 12 СЕКТОРОВ, ФЛОТ В НЁМ РАСТЁТ (слово пользователя 2026-12-11: «полей 12, и можно растить число кораблей,
        // работающих в поле»): теснота считается по сектору, поэтому корабль ценит сектор с поправкой на тех, кто уже
        // ходит туда маршрутом, — и следующий добытчик садится в соседний сектор, а не в общую давку.
        if (surf.field) { const busy = FLEET.filter(x => x !== ship && x.route && x.route.line && (x.route.line.stops || []).some(z => z.star === star.id && z.planet === p.index)).length;
          v *= Ship.fieldCrowd(busy + 1); }
        if (!(v > 0)) continue;
        const sec = homeP ? legSec(fs, gs.id, homeP, star.id, p) : 0;
        const score = v / ((isFinite(sec) ? sec : 1e6) + ROUTE.STOP_SEC);
        if (!best || score > best.score) best = { star, p, v, score };
      }
      return best;
    };
    // Своя система — снабженцу; нет в своей — ближайшая звезда, где есть (межзвёздный маршрут), кораблю
    // без ограничения 'sys'. Свободный снабженец есть — баржа берёт только межзвёздное.
    const home = r0 => r0 && r0.home && r0.home.star === col.star && r0.home.planet === col.planet;
    const shuttle = useShuttle && !sysOnlyShip(ship) && FLEET.some(s => s !== ship && sysOnlyShip(s) && Ship.hasMiner(s) && !(s.route && s.route.target === 'line')
      && (home(s.route) || (s.star === col.star && s.planet === col.planet)));
    // Дальний корабль (роль 'explorer') ищет дальше — там, куда остальным не долететь (ТЗ §8.34).
    const far = typeof shipRole === 'function' && (shipRole(ship) === 'explorer' || ship.design === 'Клипер Атомный');
    // Скачок туда и обратно — из жизнеобеспечения (ТЗ §7.0): звезда, до которой ЖО корабля не хватает, — не остановка.
    const lifeT = lifeMax(ship, col);
    // звезда годится телепорту, если он доносит ROUTE.TP_LOAD трюма её сырья: на краю дальности пустого корабля пища, буры и топливо
    // к вылету уже не давали долететь, и круг «не влезал» навсегда (станции #8 и #9, прогон 0→20 2026-12-15)
    const reach = (s, ks) => jumpReach(ship, gs.id, s.id, ks, lifeT);   // туда телепортом — пищи только на обратный скачок
    // поселенческая баржа без заказа работает только дома: дальний круг ради добычи заказывал генератору 906 углеводородов, под них
    // колония бронировала 17 тыс. биомассы, и стройка стояла (Пратэшар d, проверка 2026-12-19)
    const near0 = sysOnlyShip(ship) || shipRole(ship) === 'colonial' ? [] : nearStars(gal, gs, far).map(x => x.s);
    const nearOf = k => near0.filter(s => reach(s, [k]));   // досягаемость — по массе своего сырья
    const at = {};
    // ЗВЁЗДЫ ЗА ПОРТАЛОМ (ТЗ §8.36): связанная порталом звезда спорит со своей системой на равных — путь через
    // портал короток (legSec), и барже, у которой свою систему забрал снабженец, она тоже по силам.
    const linked = sysOnlyShip(ship) ? [] : Colony.portalStars(gs.id, fs.decks || 0).map(id => gal.stars[id]).filter(Boolean);
    for (const k of need) {
      const own = bestAt(gs, k);
      let b = null;
      if (own) { if (!shuttle) b = own; }
      for (const s2 of linked) { const c = bestAt(s2, k); if (c && (!b || c.score > b.score) && (!own || shuttle || c.score > own.score)) b = c; }
      // ДАЛЬНИЙ КОРАБЛЬ СРАВНИВАЕТ СОСЕДНИЕ ЗВЁЗДЫ СО СВОЕЙ СИСТЕМОЙ ПО ТОЙ ЖЕ МЕРКЕ (добыча ÷ дорога), как звёзды за порталом
      // (слово пользователя 2026-12-14: «есть же корабли дальнего следования — в чём проблема?»). Прежде к соседям шли, только
      // если своего сырья нет ВОВСЕ, а поле астероидов даёт порог любого сырья (FIELD.floor) — «своё» было всегда: клиперы
      // станций кругами возили «осмирид 0, криолёд 0», содержание не платилось, вахту распускали.
      if (far) { for (const s2 of nearOf(k)) { const c = bestAt(s2, k); if (c && (!b || c.score > b.score)) b = c; } }
      else if (!own && !b) for (const s2 of nearOf(k)) if ((b = bestAt(s2, k))) break;
      if (!b) continue;
      const id = b.star.id + ':' + b.p.index;
      (at[id] = at[id] || { b, keys: [] }).keys.push(k);
      // Где ставить вахту за этим сырьём — под неё пул запасов колонии копит набор (Colony.queueNeeds).
      const surf = env.surface(b.star.id, b.p.index), hex = surf.hexes.filter(h => (h.res[k] || 0) > 0).sort((x, y) => (y.res[k] || 0) - (x.res[k] || 0))[0];
      const mine = hex && !surf.field && Object.keys(COL_MINES).find(m => mineKeys(m, hex).includes(k));   // в секторе поля вахту не ставят
      if (mine) (col.lineTarget = col.lineTarget || {})[k] = { star: b.star.id, planet: b.p.index, name: b.p.name, q: hex.q, r: hex.r, mine };
    }
    return Object.values(at).map(x => ({ star: x.b.star.id, planet: x.b.p.index, name: x.b.p.name, keys: x.keys, n: LINE.STAY, _a: x.b.p.a }));
  }
  // Порядок остановок: ближние звёзды первыми, в системе — от звезды наружу.
  function lineSort(env, col, stops, ship) {
    const gal = env.galaxy(), gs = gal.stars[col.star];
    const dist = id => { const st = gal.stars[id]; return Math.hypot(st.x - gs.x, st.y - gs.y); };
    const a = s => s._a != null ? s._a : (planetAt(env, s.star, s.planet).p.a || 0);
    // КОРАБЛЬ С ТЕЛЕПОРТОМ — ДАЛЬНИЕ ЗВЁЗДЫ ПЕРВЫМИ (2026-12-15): дальность телепорта падает с грузом, а последняя нога круга везёт
    // всё, что набрано. Дальняя остановка последней — обратно с полным трюмом осмирида телепорт не доставал, нога считалась
    // скачком без пищи, и круг «не влезал» навсегда (станции #7 и #11, прогон 0→20). Дальние первыми — через межзвёздные ноги
    // идёт только их лёгкий груз, своя система — в конце.
    const tp = ship && hasTp(ship) ? -1 : 1;
    return stops.sort((x, y) => tp * (dist(x.star) - dist(y.star)) || a(x) - a(y)).map(s => { const o = Object.assign({}, s); delete o._a; return o; });
  }
  // ПОДВОЗ МАЛ — РЕСУРС НЕ «ЗАКРЫТ» (решение пользователя 2026-12-09: «космодром есть — можно корабли строить,
  // чтоб подвозить, если не хватает»). Прежде ресурс считался закрытым, как только его возил хоть один маршрут:
  // Кииль получал 520 криольда в сутки при нужде 1 417, и второй корабль за криольдом не шёл никогда.
  // Теперь закрыт только ресурс, чей подвоз всех маршрутов (rate) покрывает сутки нужды (col.lineDay).
  function lineShort(col) {
    const rate = k => Object.values(lineOf(col)).reduce((a, x) => a + ((x.rate || {})[k] || 0), 0);
    const day = col.lineDay || {};
    return (col.lineNeed || []).filter(k => rate(k) < (day[k] || 0));
  }
  // ЭКСПЕДИЦИЯ ЗА РЕДКИМ СЫРЬЁМ (решение пользователя 2026-12-11: «лететь в далёкую систему с нужными ресурсами
  // и строить там второй портал, если первый есть в системе»). Раз в сутки колония с космодромом смотрит, чего
  // ей не хватает из редкого (EXP.KEYS) по подвозу (lineShort), и ищет звезду в дальности портала 1 уровня, где
  // это сырьё с порталом выйдет выгоднее своей системы в EXP.GAIN раз: добыча лучшего гекса ÷ (секунды пути
  // через порталы + стоянка) — та же мерка, что у выбора остановки (lineStops). Нашла — col.expedition: автомат
  // станций (Colony.hubStep) заказывает порталы дома и там, корабль маршрута везёт закладку, а когда порталы
  // связаны, остановку за этим сырьём выбирает обычный lineStops.
  const EXP = { KEYS: ['cryo', 'osmirid', 'rhodium'], GAIN: 2, RICH: 300000 };   // ДОПУЩЕНИЕ: что редкое, во сколько выгоднее, с какой крипты «излишки»
  function expeditionCheck(tbl, ship, col, env) {
    if (!col || col.role === 'supply' || col.station || sysOnlyShip(ship) || !Colony.has(col, 'port')) return;
    const day = Math.floor((col.t || 0) / COL.DAY_TICKS);
    if (col.expDay === day) return;
    col.expDay = day;
    const gal = env.galaxy(), gs = gal.stars[col.star], fs = fly(ship), share = Ship.mineShare(ship);
    const homeP = sysBody(systemOf(gs), col.planet); if (!homeP) return;
    if (col.expedition && Colony.portalLink(col.star, col.expedition.star, fs.decks || 0)) return;   // уже связаны
    // КОРАБЛИ ПРОСТАИВАЮТ — ПОРА РАСШИРЯТЬ ГЕОГРАФИЮ (слово пользователя 2026-12-11: «если корабли простаивают,
    // это прямое указание на то, что пора копить ресурсы на станцию с ускорителем или двух станций порталов,
    // чтоб расширить географию полётов и нести больше ресурсов»). Корабль маршрута стоит дома с полным складом
    // дольше суток — экспедиция за любым редким сырьём, где оно с порталом выгоднее своей системы (без GAIN).
    const idle = FLEET.some(x => x.route && x.route.target === 'line' && x.route.home.star === col.star && x.route.home.planet === col.planet
      && x.route.idleTick != null && col.t - x.route.idleTick >= COL.DAY_TICKS);
    // ИЗЛИШКИ — ТОЖЕ ПОВОД (решение пользователя 2026-12-13: «повод из излишков»): колония, у которой крипты больше
    // EXP.RICH и нечего ждать (ни заказанной станции, ни экспедиции), расширяет сеть — экспедиция за редким сырьём, где оно
    // за порталом не хуже своей системы (без GAIN). В базе d60 у 7 колоний из 10 сети за пределами своей звезды не было
    // вовсе, и автомат станций не видел повода (у двух — по 1,8 млн крипты).
    const rich = (col.crypto || 0) >= EXP.RICH && !(col.stationPlans || []).length && !col.expedition;
    // СВОЮ СИСТЕМУ МЕРЯЕМ ПО НЕОСВОЕННОМУ (слова пользователя 2026-12-13: «родная система даёт лучше добычу, она же
    // конечна, рано или поздно всё будет застроено и нужно двигаться дальше»; «с другой системой должны сравниваться не
    // освоенные гексы, а не освоенные»). Освоено: гекс под зданием (своим, вахты, станции — Colony.hexBuilt) и ресурс
    // тела, за которым уже ходит свой маршрут. Лучшее из оставшегося и сравнивается с звёздами за порталом: система
    // застроена — сравнивать нечего, и экспедиция выигрывает.
    const taken = new Set();   // 'тело:ресурс', за которым уже ходит свой маршрут
    for (const x of FLEET) if (x.route && x.route.line && x.route.home && x.route.home.star === col.star && x.route.home.planet === col.planet)
      for (const st of x.route.line.stops) if (st.star === col.star) for (const k of st.keys || []) taken.add(st.planet + ':' + k);
    let keys = lineShort(col).filter(k => EXP.KEYS.includes(k)), gain = EXP.GAIN;
    if (!keys.length && (idle || rich)) { keys = EXP.KEYS.slice(); gain = 1; }
    if (!keys.length) return;
    // СИСТЕМА МЕРЯЕТСЯ ВСЕМ ЗАПАСОМ, А НЕ ЛУЧШИМ ГЕКСОМ (слово пользователя 2026-12-13: «портал-то откроет путь не одному,
    // а многим кораблям, поэтому нельзя сравнивать 1 гекс и 1 корабль»). Оценка системы по ресурсу — сумма по всем
    // (свободным) гексам всех тел: добыча гекса ÷ (секунды пути до тела + стоянка) — сколько сырья в секунду может
    // поднять флот, если пустить его туда целиком. Ресурс экспедиции — с наибольшей суммой; тело — где его больше всего.
    const best = (star, secOf, free) => {
      const tot = {}, top = {};
      for (const p of systemOf(star).bodies) {
        if (!PLANET_TYPES[p.type].landable) continue;
        const surf = env.surface(star.id, p.index); if (!surf) continue;
        const sec = secOf(p), den = (isFinite(sec) ? sec : 1e6) + ROUTE.STOP_SEC;
        for (const k of keys) {
          if (free && taken.has(p.index + ':' + k)) continue;
          let v = 0; for (const h of surf.hexes) if (!free || !Colony.hexBuilt(star.id, p.index, h)) v += Colony.shipOutput(h, share)[k] || 0;
          if (!(v > 0)) continue;
          tot[k] = (tot[k] || 0) + v / den;
          if (!top[k] || v / den > top[k].s) top[k] = { p, v, s: v / den };
        }
      }
      let b = null;
      for (const k in tot) if (!b || tot[k] > b.score) b = { star, p: top[k].p, k, v: top[k].v, score: tot[k] };
      return b;
    };
    const own = best(gs, p => legSec(fs, gs.id, homeP, gs.id, p), true);   // только неосвоенное
    const portalSec = p => lift(fs, homeP).t + farHop(fs, homeP).sec + farHop(fs, p).sec;
    let pick = null;
    for (const st of gal.real || gal.stars) {
      if (st.id === gs.id || Colony.starLy(gs.id, st.id) > Colony.PORTAL_LY[1]) continue;
      const c = best(st, portalSec);
      if (c && (!own || c.score > own.score * gain) && (!pick || c.score > pick.score)) pick = c;
    }
    if (!pick) return;
    if (col.expedition && col.expedition.star === pick.star.id) return;
    col.expedition = { star: pick.star.id, name: pick.star.name || ('звезда ' + pick.star.id), key: pick.k, planet: pick.p.index, t: col.t };
    Colony.note(col, (gain === 1 ? (idle ? 'Корабли простаивают — ' : 'Излишки — ') : '') + 'Экспедиция: ' + rawLabel(pick.k) + ' у ' + col.expedition.name + ' (' + Math.round(Colony.starLy(gs.id, pick.star.id)) + ' св. лет) — ставим порталы');
  }
  // ===== ВО ЧТО ОБОЙДЁТСЯ СЫРЬЁ k КОРАБЛЯМИ И ВАХТАМИ (общая развилка колонии, Colony.autoStep 3б-К) =====
  // Колония спросила (col.rawAsk[k]) — считаем по расчёту круга (linePlan, linePay), а не по прошлому подвозу: иначе сырьё, которое ещё никто не возил, сравнить не с чем.
  // Способы: free — свободный снабженец; stop — остановка в круге снабженца; ship — новый корабль (обычный или дальний); sub — новая вахта (с кораблём, если туда никто
  // не ходит); grow — ещё шахта на своей вахте. qty — сырья k в сутки, capex — цена, opex — расход рейсов в сутки, fix — содержание корабля, first — суток до первой поставки.
  // РЕАКТОР ИЛИ ТОПЛИВО (слово пользователя 2026-12-25: «нужно прикидывать, когда выгодней корабль с реактором, а когда на топливе»): сборки обоих видов считаются на
  // том же круге — реактор дороже, но батарей не жжёт; на топливе дешевле, но платит батареями каждый круг. Короткий круг — топливо, длинный и частый — реактор.
  const MINER_BUILDS = ['Шаттл Снабжения', 'Баржа Шахтёрская', 'Челнок Атомный', 'Клипер Атомный', 'Баржа Атомная', 'Клипер Дальний'];
  const hasMod = (nm, key) => ((findDesign(nm) || {}).decks || []).some(x => (x[2] || []).some(m => modKey(m) === key));
  const powerName = nm => hasMod(nm, 'reactor_atomic') ? 'реактор' : hasMod(nm, 'generator') ? 'на топливе' : 'на аккумуляторах';
  // батарей не хватает самой колонии — корабль на топливе встанет у дома; за сырьём самих батарей летит и он
  // — и любой, чей подвоз даёт батарей не меньше, чем он сожжёт (est — подвоз в сутки, burn — энергия рейсов в сутки).
  const fuelLack = (col, nm, est, burn) => (col.battNeed || []).length && powerName(nm) === 'на топливе' && Colony.fuelBack(col, est || {}) < burn ? 'колонии не хватает батарей на рейсы, а корабль привезёт меньше, чем сожжёт' : null;
  const loopBurn = L => Object.keys(L.loopFuel || {}).reduce((a, q) => a + L.loopFuel[q] * (COL.ENERGY_PER_COMP[+q.slice(-1)] || 0), 0) * 86400 / Math.max(1, L.loopSec || 1);
  // Корабль вахте без своего: цена за срок службы плюс расход рейсов за сутки, меньше — лучше. Раз в сутки; fleetPlan берёт col.subBest.
  function subShipBest(tbl, col, env) {
    const x = (col.subs || []).find(y => !y.self && !y.station && y.line == null); if (!x) { delete col.subBest; return; }
    if (col.subBest && col.t - col.subBest.t < COL.DAY_TICKS && col.subBest.at === x.star + ':' + x.planet) return;
    const home = { star: col.star, planet: col.planet }; let best = null; const say = [];
    for (const nm of new Set([Colony.shipDesignFor(col, { role: 'miner' })].concat(MINER_BUILDS))) { const d = findDesign(nm); if (!d || d.name !== nm) continue;
      const s = { id: -7, design: nm, planet: col.planet, star: col.star, landed: true, cargo: {}, pax: 0, home }; if (!dutyFit(s, col, x)) continue;
      const stops = [subStop(x, env.colony(x.star, x.planet))], P = linePay(tbl, s, col, env, home, stops); if (!isFinite(P.cost)) continue;
      const R = { home, line: { stops } }; linePlan(tbl, s, env, R); if (!(R.line.loopSec > 0) || fuelLack(col, nm, R.line.est, loopBurn(R.line))) continue;
      const n = 86400 / R.line.loopSec, turns = stops.some(y => y.n > 0) ? n : Math.min(1, n), v = valueOfComps(shipCost(null, d)) / COL.LIFE_DAYS + (P.cost - P.val) * turns;
      say.push(nm + ' (' + powerName(nm) + ') ' + Math.round(v)); if (!best || v < best.v) best = { v, nm }; }
    col.subBest = { t: col.t, at: x.star + ':' + x.planet, design: best && best.nm };
    if (best) Colony.note(col, 'Корабль на вахту ' + x.name + ': ' + best.nm + ' — ' + powerName(best.nm) + '; крипты в сутки с ценой за срок службы: ' + say.join(', '));
  }
  function rawOffers(tbl, col, env) {
    const A = col.rawAsk; if (!tbl) return;
    if (!col.station && (col.lines || col.subs)) subShipBest(tbl, col, env);
    const I = col.idleAsk; if (!A && !I) return;
    if (A) rawApply(col, env);
    const k = Object.keys(A || {}).find(x => !A[x].opts) || I && I.keys.find(x => !I.opts[x]); if (!k) return;   // по одному сырью за раз
    const home = { star: col.star, planet: col.planet }, mine = FLEET.filter(s => !s.dead && Colony.suppliers(col, [s]).length && atHome(s, col)), opts = [], keepT = Object.assign({}, col.lineTarget || {});
    const calc = (ship, stops) => { const Rt = { home, line: { stops } }; linePlan(tbl, ship, env, Rt); const P = linePay(tbl, ship, col, env, home, stops), d = 86400 / Rt.line.loopSec, est = Rt.line.est || {};
      return { ok: P.val > 0 && isFinite(Rt.line.loopSec), est, burn: loopBurn(Rt.line), sec: Rt.line.loopSec, cost: P.cost * d, cap: P.cap * d, val: Object.keys(est).reduce((a, q) => a + est[q] * (RESOURCE_VALUE[q] || 0), 0) }; };
    const stopOf = ship => { delete (col.lineTarget || {})[k]; const x = lineStops(ship, col, env, [k], false)[0]; return x ? { stop: { star: x.star, planet: x.planet, name: x.name, keys: [k], n: x.n }, tg: (col.lineTarget || {})[k] } : null; };
    const idle = s => s.route && s.route.target === 'line' && s.route.idleTick != null && col.t - s.route.idleTick >= COL.DAY_TICKS && !s.route.nextLine;
    const isFree = s => !s.route || s.route.target === 'need' && s.route.phase === 'idle' || idle(s), way = {};   // way — куда долетит такая сборка и что привезёт
    const wayOf = ship => { if (way[ship.design] !== undefined) return way[ship.design]; const x = stopOf(ship), c = x && calc(ship, [x.stop]); return way[ship.design] = c && c.ok && c.est[k] > 0 ? Object.assign(x, c) : null; };
    const base = { planet: col.planet, star: col.star, landed: true, cargo: {}, pax: 0, home };
    // свободный снабженец
    let carrier = null;
    for (const s of mine.filter(isFree)) { const w = wayOf(s); if (w && (!carrier || w.est[k] > carrier.w.est[k])) carrier = { s, w }; }
    if (carrier) opts.push({ how: 'free', name: 'свободный снабженец', ship: carrier.s.id, stop: carrier.w.stop, qty: carrier.w.est[k], capex: 0, opex: carrier.w.cost, first: carrier.w.sec / 86400 });
    // остановка в круге снабженца: расход — чего он из-за неё не довезёт
    const seen = new Set(); let bestS = null;
    for (const s of mine) { const r = s.route; if (!r || r.target !== 'line' || r.stop || r.nextLine || idle(s) || (r.line.stops || []).some(x => x.plan || x.keys.includes(k))) continue;
      const sg = s.design + r.line.stops.map(x => x.star + ':' + x.planet + x.keys).join(); if (seen.has(sg) || seen.size >= 6) continue; seen.add(sg);
      const w = wayOf(s); if (!w) continue;
      const cur = r.line.stops.map(x => Object.assign({}, x, { keys: x.keys.slice() })), at = cur.find(x => x.star === w.stop.star && x.planet === w.stop.planet);
      const c0 = calc(s, cur), next = lineSort(env, col, at ? cur.map(x => x === at ? Object.assign({}, x, { keys: x.keys.concat(k), n: x.n || w.stop.n }) : x) : cur.concat([Object.assign({}, w.stop)]), s), c1 = calc(s, next); if (!c1.ok || !(c1.est[k] > 0)) continue;
      const opex = Math.max(0, c0.val - (c1.val - c1.est[k] * (RESOURCE_VALUE[k] || 0))) + Math.max(0, c1.cost - c0.cost), v = c1.est[k] * (RESOURCE_VALUE[k] || 0) - opex;
      if (!bestS || v > bestS.v) bestS = { v, o: { how: 'stop', name: 'остановка в круге снабженца', ship: s.id, stops: next, qty: c1.est[k], capex: 0, opex, first: c1.sec / 86400 } }; }
    if (bestS) opts.push(bestS.o);
    // новый корабль: обычный добытчик колонии и дальний
    const upkeep = Colony.shipUpkeep(mine.length + 1) * COL.DAY_TICKS; let ship1 = null;
    for (const nm of new Set([Colony.shipDesignFor(col, { role: 'miner' })].concat(MINER_BUILDS))) { const d = findDesign(nm); if (!d || d.name !== nm) continue;
      const w = wayOf(Object.assign({ id: -7, design: nm }, base)); if (!w) continue;
      const o = { how: 'ship', name: 'новый корабль «' + nm + '» (' + powerName(nm) + ')', no: col.station && !Colony.live(col).some(b => b.kind === 'port') ? 'нет космодрома' : fuelLack(col, nm, w.est, w.burn), design: nm, stop: w.stop, tg: w.tg, qty: w.est[k], capex: valueOfComps(shipCost(null, d)), opex: w.cost, fix: upkeep, first: (shipBuildTicks(d) * TICK / 1000 + w.sec) / 86400, cap: w.cap };
      opts.push(o); if (!ship1 || o.capex < ship1.capex) ship1 = o; }
    // вахта на маршруте: снабженец без своей вахты там уже копает — шахта и рабочий на лучшем гексе, корабль остаётся к ней приписан
    const homeSurf = env.surface(col.star, col.planet), noPax = col.station || homeSurf && Colony.freePop(col, homeSurf) >= 1 ? null : 'нет свободного жителя';
    const cost1 = kind => valueOfRaw(Colony.kitCost([{ kind }])), day1 = kind => { const N = Colony.subNeed([kind], 1); let v = 0; for (const q in N) v += N[q] * (RESOURCE_VALUE[q] != null ? RESOURCE_VALUE[q] : compValue(q.slice(0, -1), +q.slice(-1))); return v; };
    const spots = new Set();
    const buyOnly = col.station && k === 'regolith';   // реголит станции — только покупкой (слово пользователя 2026-12-24)
    if (!buyOnly) for (const ship of mine) { const r = ship.route; if (!r || r.target !== 'line' || r.stop || r.nextLine) continue; const seenAt = r.line.seen || {};
      for (const x of r.line.stops) { const at = x.star + ':' + x.planet; if (x.plan || x.extra || !seenAt[at] || spots.has(at)) continue; spots.add(at);
        const sf = env.surface(x.star, x.planet); if (!sf || sf.field || env.colony(x.star, x.planet) || Colony.foreign(Colony.colOwner(col), x.star, x.planet)) continue;
        const h = sf.hexes.filter(y => (y.res[k] || 0) > 0).sort((a, b) => b.res[k] - a.res[k])[0], kind = h && Object.keys(COL_MINES).find(m => mineKeys(m, h).includes(k)); if (!kind) continue;
        const loop = (r.line.loopSec || 0) / 86400, F = Colony.flowCalc([{ kind, lvl: 1, hex: h }], 1, 0, true), got = Math.min((F.give[k] || 0), cargoCapacity(shipDesign(ship)) * (loop > 0 ? 1 / loop : 1)); if (!(got > 0)) continue;
        const next = x.keys.includes(k) ? null : r.line.stops.map(y => y === x ? Object.assign({}, y, { keys: y.keys.concat(k) }) : Object.assign({}, y, { keys: y.keys.slice() }));
        opts.push({ how: 'sub', name: 'вахта на маршруте ' + shipLabel(ship) + ': ' + (x.name || at), tg: { star: x.star, planet: x.planet, name: x.name, q: h.q, r: h.r, mine: kind }, ship: ship.id, stops: next, no: noPax || Colony.subCover(col, F),
          qty: got, capex: cost1(kind), opex: day1(kind), first: loop + 0.5 }); } }
    // ещё шахта на своей вахте, где это сырьё есть
    let bestG = null;
    if (!buyOnly) for (const x of col.subs || []) { if (x.station) continue; const c = env.colony(x.star, x.planet), sf = c && env.surface(x.star, x.planet); if (!c || !sf || sf.field || (c.pendingKit || []).length || !(c.pop > 0) || c.star !== x.star) continue;
      if (c.grown && ((c.minedNow || {})[k] > 0 || (c.want || []).includes(k))) continue;   // выросшая строит сама — по заказу
      for (const h of sf.hexes) { if (!((h.res[k] || 0) > 0) || c.buildings.some(b => !b.dead && b.q === h.q && b.r === h.r)) continue;
        const kind = Object.keys(COL_MINES).find(m => mineKeys(m, h).includes(k)), got = kind ? (Colony.mineOutput(h, kind, 1)[k] || 0) * COL.DAY_TICKS * COL.SHIFT_K : 0; if (!(got > 0) || bestG && bestG.qty >= got) continue;
        bestG = { how: 'grow', name: 'ещё шахта на вахте ' + x.name, star: x.star, planet: x.planet, site: { kind, q: h.q, r: h.r }, qty: got, capex: cost1(kind), opex: day1(kind), first: 1, no: noPax }; } }
    if (bestG) opts.push(bestG);
    col.lineTarget = keepT; if (A && A[k] && !A[k].opts) A[k].opts = opts; else I.opts[k] = opts;
  }
  const atHome = (s, col) => { const h = s.home || s.route && s.route.home || s; return h.star === col.star && h.planet === col.planet; };
  // ИСПОЛНЕНИЕ выбранного: круг меняется дома (nextLine), вахта получает заказ на шахту. Новый корабль строит fleetPlan (col.rawWant), дело он берёт в rawJob.
  function rawApply(col, env) {
    for (const k in col.rawAsk || {}) { const P = col.rawAsk[k].pick; if (!P || P.done) continue;
      if (P.how === 'grow' && col.station) continue;   // набор вахте станция копит сама (npc.js stationDig)
      if (P.how === 'grow') { const c = env.colony(P.star, P.planet), x = (col.subs || []).find(y => y.star === P.star && y.planet === P.planet); P.done = true; if (!c || !x || (c.pendingKit || []).length) continue;
        if (!c.grown) c.pendingKit = [Object.assign({}, P.site)];   // набор и рабочего привезёт корабль вахты (subAsk, subCrew)
        for (const y of [c, x]) if (!(y.want || []).includes(k)) y.want = (y.want || []).concat(k); }
      const s = P.ship != null && FLEET.find(y => y.id === P.ship && !y.dead), r = s && s.route; if (!r || r.target !== 'line' || r.nextLine) continue;
      if (P.how === 'stop' || P.how === 'sub' && P.stops) { r.nextLine = { stops: P.stops }; P.done = true; } else if (P.stop) { r.nextLine = { stops: [P.stop] }; P.done = true; }
      if (P.done) Colony.note(col, 'Маршрут ' + shipLabel(s) + ': со следующего круга — ' + rawLabel(k)); }
  }
  // Свободный корабль берёт дело, выбранное под него (или собранный под него)
  function rawJob(tbl, ship, col, env, T) {
    for (const k in col.rawAsk || {}) { const P = Colony.rawPickOf(col, k); if (!P || P.done || !P.stop || !(P.ship != null ? P.ship === ship.id : P.design === ship.design)) continue;
      if (!lineStart(tbl, ship, col, [Object.assign({}, P.stop, { keys: P.stop.keys.slice() })], T, env)) { P.done = true; return true; } }
    return false;
  }
  function lineJob(tbl, ship, col, env, T) {
    expeditionCheck(tbl, ship, col, env);
    // СВОБОДНЫЙ КОРАБЛЬ — ЗА ЗАКЛАДКОЙ, КОТОРУЮ НИКТО НЕ ВЕЗЁТ (2026-12-19): поселенческую баржу колония строит именно под неё
    const P = (col.stationPlans || []).find(x => x.daughter && !x.loaded && !FLEET.some(y => y.id === x.ship && !y.dead && y.route && y.route.target === 'line') && planFits(ship, col, x));
    if (P) { P.ship = ship.id; P.why = null; P.t = col.t;
      if (!lineStart(tbl, ship, col, [{ star: P.star, planet: P.index, name: P.name, keys: [], n: 0, plan: true }], T, env)) return true;
      P.ship = null; }
    const short = new Set(lineShort(col));
    const busy = new Set([].concat(...Object.values(lineOf(col)).map(x => x.keys)).filter(k => !short.has(k)));
    const need = (col.lineNeed || []).filter(k => !busy.has(k));
    if (!need.length || !Ship.hasMiner(ship)) return false;
    const stops = lineSort(env, col, lineStops(ship, col, env, need, true), ship);
    if (!stops.length) return false;
    const M = lineMakePay(tbl, ship, col, env, { star: col.star, planet: col.planet }, stops, 1); if (!M) return false;
    return !lineStart(tbl, ship, col, M.stops, T, env);
  }
  // ---------- одно событие рейса ----------
  const nextAt = s => !s.route ? Infinity : ['mine', 'wait', 'idle', 'l-stay', 'l-idle'].includes(s.route.phase) ? s.route.next : s.route.until;
  function step(tbl, ship, T, env) {
    const r = ship.route;
    if (r.target === 'line') { lineStep(tbl, ship, T, env); return; }
    if (r.phase === 'idle') {                                 // ждал у колонии — новый путевой лист
      const col = env.colony(r.home.star, r.home.planet);
      if (!col || r.stop) { ship.route = null; env.placed(ship); return; }
      env.advanceColony(col, r.home.star, r.home.planet, T);
      Ship.advance(tbl, ship, null, T);
      replan(tbl, ship, T, env, col);
      return;
    }
    if (r.sup) {                                            // рейс снабжения (ТЗ §8.31)
      Ship.advance(tbl, ship, null, T);                     // в полёте экипаж только ест
      if (r.phase === 'sup-out') { supArrive(tbl, ship, T, env); env.placed(ship); return; }
      // sup-back — домой: выгрузка на склад базы
      ship.star = r.home.star; ship.planet = r.home.planet; ship.landed = true;
      burnFuel(ship, r.plan.fBack);
      const col = env.colony(r.home.star, r.home.planet);
      if (!col) { ship.route = null; env.placed(ship); return; }
      env.advanceColony(col, r.home.star, r.home.planet, T);
      const goods = Object.assign({}, ship.cargo || {});
      const mass = Colony.massSum(goods);
      Ship.unload(ship, col, true);
      if ((col.subs || []).some(x => x.star === r.dest.star && x.planet === r.dest.planet)) { const I = col.subIn = col.subIn || {}; for (const k in goods) if (RESOURCE_VALUE[k] != null) I[k] = (I[k] || 0) + goods[k]; }   // приход с поселений (balanceStep)
      r.trips++;
      r.last = { t: T, from: r.dest.name, goods, brought: Colony.volSum(goods) };
      if (r.founded) Colony.note(col, 'Экспедиция вернулась с ' + r.dest.name);
      else Colony.note(col, 'Снабжение: привезено с ' + r.dest.name + ' ' + Math.round(mass).toLocaleString('ru') + ' т');
      // Рейс снабжения разовый — дальше корабль снова берёт задания из очереди (ждёт такт и выбирает).
      for (const k in col.jobsTaken || {}) if (col.jobsTaken[k] === ship.id) delete col.jobsTaken[k];
      if (r.back) { ship.route = Object.assign(r.back, { phase: 'l-idle', next: T, idleNoted: false }); env.placed(ship); return; }   // рейс за бурами с маршрута — маршрут дальше
      ship.route = { home: r.home, target: 'need', auto: true, stop: false, trips: 0, last: null, sheet: [], phase: 'idle', next: T + TICK };
      env.placed(ship);
      return;
    }
    if (r.target === 'need' && !r.crit && (r.phase === 'out' || r.phase === 'hop' || r.phase === 'wait')) {
      Ship.advance(tbl, ship, null, T);                       // экипаж ест
      if (r.phase !== 'wait') {
        ship.star = r.dest.star; ship.planet = r.dest.planet; ship.landed = true;
        burnFuel(ship, r.phase === 'out' ? r.plan.fOut : r.hopFuel);
      }
      r.phase = 'mine-stop';
      const got = harvestHere(tbl, ship, T, env);
      if (got && got.err && got.err !== 'трюм полон') { /* гекс занят и т. п. — решаем дальше */ }
      decideNext(tbl, ship, T, env);
      env.placed(ship);
      return;
    }
    if (r.phase === 'out') {
      Ship.advance(tbl, ship, null, T);                       // в полёте экипаж только ест
      ship.star = r.dest.star; ship.planet = r.dest.planet; ship.landed = true;
      burnFuel(ship, r.plan.fOut);                              // перелёт туда
      const surf = env.surface(r.dest.star, r.dest.planet);
      const hex = surf && surf.hexes.find(h => h.q === r.dest.q && h.r === r.dest.r);
      if (!hex) { leave(ship, T); return; }
      // Первый съём — сразу по прилёту. Если в этом такте корабль на этой планете уже брал
      // (лимит один гекс на планету за такт — короткий рейс по своей же планете), ждёт следующего
      // такта, а не разворачивается: иначе рейс крутился бы на месте в одной и той же минуте.
      const ready = Ship.harvestReady(ship, r.dest.star, r.dest.planet, hex, T);
      const got = ready ? Ship.harvest(tbl, ship, hex, r.dest.star, r.dest.planet, T) : { wait: true };
      r.mined = got.err || got.wait ? 0 : 1;
      ship.mine = { q: hex.q, r: hex.r };
      r.phase = 'mine'; r.arr = T;
      r.next = (Colony.tickAt(T) + 1) * TICK;
      if (got.err || got.full) leave(ship, T);
      env.placed(ship);
      return;
    }
    if (r.phase === 'mine') {
      const surf = env.surface(r.dest.star, r.dest.planet);
      const res = Ship.advance(tbl, ship, surf, T);           // настоящий съём раз в такт
      r.mined += res.auto || 0;
      const st = Ship.stats(tbl, ship);
      const backTicks = Math.ceil((r.plan.tBack || 0) / (TICK / 1000)) + (r.plan.jBack || 0);
      const tired = Ship.lifeTicks(tbl, ship, st) <= backTicks + ROUTE.LIFE_SPARE;
      // Трюм «забит», когда следующий съём целиком уже не влезает. Иначе в щель в 100 единиц корабль
      // копал бы вечно: съём кладёт 100, а 100 водорода на него же сгорают и освобождают место.
      const hex = surf && surf.hexes.find(h => h.q === r.dest.q && h.r === r.dest.r);
      const perVol = hex ? hexYield(hex, r.target, true, Ship.mineShare(ship)).vol : 0;
      const full = Ship.cargoFree(tbl, ship, st) < Math.max(1, perVol - H2());
      // Дальний рейс — домой, как только критического набрано сколько просили.
      const gotCrit = r.crit && Object.keys(r.crit).every(k => ((ship.cargo || {})[k] || 0) >= r.crit[k]);
      // предел рейса — ROUTE.MAX_TICKS тактов стоянки, съёмов за такт столько, сколько шахтёров (Ship.advance снимает всеми)
      if (!ship.mine || tired || r.stop || r.mined >= ROUTE.MAX_TICKS * Math.max(1, Ship.miners(ship).length) || full || gotCrit) leave(ship, T);
      else r.next += TICK;
      return;
    }
    // r.phase === 'back' — прилёт к колонии
    Ship.advance(tbl, ship, null, T);
    ship.star = r.home.star; ship.planet = r.home.planet; ship.landed = true;
    burnFuel(ship, r.fBackNow != null ? r.fBackNow : r.plan.fBack);  // перелёт обратно (с настоящим грузом)
    const col = env.colony(r.home.star, r.home.planet);
    if (!col) { ship.route = null; env.placed(ship); return; }
    env.advanceColony(col, r.home.star, r.home.planet, T);   // колония дожила до прилёта — потом выгрузка
    const goods = Object.assign({}, ship.cargo || {});
    const w = weight(r.target, Colony.has(col, 'gen'));
    const brought = Object.keys(goods).reduce((a, k) => a + goods[k] * w(k), 0);
    Ship.unload(ship, col, true);
    r.trips++;
    r.last = { t: T, from: r.dest.name, goods, brought };
    Colony.note(col, 'Авторейс #' + r.trips + ' с ' + r.dest.name + ': ' + Math.round(brought).toLocaleString('ru') + ' '
      + ROUTE_TARGETS[r.target].unit + ' (' + Math.round(Colony.massSum(goods)).toLocaleString('ru') + ' т груза)');
    if (r.stop) { ship.route = null; Colony.note(col, 'Авторейс снят: ' + shipLabel(ship) + ' у колонии'); env.placed(ship); return; }
    // Пустой путевой лист (ни одного съёма) — корабль остаётся у колонии: новый лист в ту же минуту дал
    // бы тот же пустой облёт (прогон: бесконечный цикл «вылет — возврат» в одну минуту).
    const wasCrit = !!r.crit; r.crit = null;
    if (r.target === 'need' && !wasCrit && !(r.sheet && r.sheet.length)) { idle(ship, T, col, 'путевой лист пуст'); env.placed(ship); return; }
    replan(tbl, ship, T, env, col);
  }
  // Путевой лист не выдать (нечего везти, мало пищи или топлива) — корабль ЖДЁТ у колонии час и
  // просит новый лист, а не снимается с рейса: нужды появятся, фермы наработают пищу.
  function idle(ship, T, col, why) {
    const r = ship.route;
    if (!r.idleNoted) Colony.note(col, shipLabel(ship) + ' ждёт у колонии: ' + why);
    r.idleNoted = true;
    // ЧАС (6 тактов), а не COL.UPKEEP_EVERY: тот с 2026-12-06 — сутки (содержание стало суточным), и
    // корабль, которому нечего везти, простаивал целые сутки, пока колония таяла.
    r.phase = 'idle'; r.next = T + TICK;   // следующий такт (2026-12-29, прежде час)
    ship.landed = true; ship.star = r.home.star; ship.planet = r.home.planet; ship.mine = null;
    // ВЗЯТОЕ ПОД НЕСОСТОЯВШИЙСЯ РЕЙС — НА СКЛАД (2026-12-29): prepare грузит буры и водород до последних проверок; отказ — и они лежали в трюме стоящего
    // корабля, склад их не видел, производство делало буры снова (при попытке каждый такт: буров 3 327 вместо 1 856, жителей 961 вместо 1 423 за 3 суток)
    if (col) Ship.unload(ship, col, true);
  }
  function replan(tbl, ship, T, env, col) {
    const r = ship.route;
    // Следующий заход: «сама выбирает» — сканируем заново, иначе туда же (оценку пересчитываем).
    const home = r.home;
    let ready = false;
    let started = false;
    let pick = r.auto && r.target === 'need' ? (x => { ready = x.ready; started = !!x.started; return x.pick; })(needPick(tbl, ship, col, env, () => best(tbl, ship, home, r.target, env), T))
      : r.auto ? best(tbl, ship, home, r.target, env)
      : scan(tbl, ship, home, r.target, env).find(x => x.star === r.dest.star && x.planet === r.dest.planet) || null;
    if (started) { env.placed(ship); return; }       // начат рейс снабжения
    if (pick && !r.auto) {
      // фиксированный рейс — на тот же гекс, а не на лучший гекс планеты
      const surf = env.surface(r.dest.star, r.dest.planet);
      const hex = surf && surf.hexes.find(h => h.q === r.dest.q && h.r === r.dest.r);
      const gs = env.galaxy().stars, hs = gs[home.star], ds = gs[r.dest.star], fs = fly(ship);
      const hp = sysBody(systemOf(hs), home.planet), dp = sysBody(systemOf(ds), r.dest.planet);
      const hull = Ship.stats(tbl, ship).mass;
      const L = legs(fs, { star: hs, planet: hp }, { star: ds, planet: dp }, hull);
      const e = hex && estimate(tbl, ship, Ship.stats(tbl, ship), fs, L, hex, r.target, Colony.has(col, 'gen'));
      pick = e && !e.err ? Object.assign(e, { geo: geoOf(hs, hp, ds, dp), hull, star: ds.id, planet: r.dest.planet, q: hex.q, r: hex.r, name: r.dest.name, sysName: r.dest.sysName }) : null;
    }
    if (pick && r.target === 'need' && !pick.crit) pick.multi = true;     // новый путевой лист — новый снимок нужд
    if (!pick || pick.err || !(pick.crit || pick.net > 0)) {
      if (r.target === 'need') { idle(ship, T, col, 'нечего везти'); env.placed(ship); return; }
      ship.route = null; Colony.note(col, 'Авторейс остановлен: нет рентабельной цели'); env.placed(ship); return;
    }
    const err = ready ? null : prepare(tbl, ship, col, pick, env);
    if (err && r.target === 'need' && drillLack(err) && exchJob(tbl, ship, col, env, T, true)) { env.placed(ship); return; }
    if (err) {
      if (r.target === 'need') { idle(ship, T, col, err); env.placed(ship); return; }
      ship.route = null; Colony.note(col, 'Авторейс остановлен: ' + err); env.placed(ship); return;
    }
    r.idleNoted = false;
    depart(ship, pick, T, r);
    env.placed(ship);
  }

  // ---------- догнать время для всего флота ----------
  // События всех кораблей идут ПО ПОРЯДКУ времени: прилёт к колонии сперва доводит колонию до этой
  // минуты и только потом выгружает, поэтому порядок кораблей ничего не меняет.
  function tick(tbl, ships, now, env) {
    if (!tbl) return 0;
    FLEET = ships;
    let n = 0;
    for (;;) {
      let s = null, t = Infinity;
      for (const x of ships) { const a = nextAt(x); if (a < t) { t = a; s = x; } }
      if (!s || t > now || n++ > ROUTE.MAX_EVENTS) break;
      if (typeof __trace === 'function') { const R = s.route || {}, LL = R.line || {}; __trace('событие ' + s.id + ' ' + R.target + ' ' + R.phase + ' until-t ' + ((R.until || 0) - t) + ' stops ' + JSON.stringify((LL.stops || []).map(x => [x.name, x.keys, x.n])) + ' legs ' + JSON.stringify((LL.legs || []).map(l => l.sec)) + ' mineOn ' + LL.mineOn); }
      step(tbl, s, t, env);
    }
    return n;
  }

  // Строка для интерфейса: где корабль и когда следующее событие.
  function status(ship, now) {
    const r = ship.route; if (!r) return null;
    const left = s => { s = Math.max(0, Math.round(s)); return s < 90 ? s + ' с' : s < 5400 ? Math.round(s / 60) + ' мин' : (s / 3600).toFixed(1).replace('.', ',') + ' ч'; };
    if (r.target === 'line') {
      const L = r.line, tail = ' · круг ' + (L.loops + 1);
      if (r.phase === 'l-idle') return 'маршрут: ждёт у колонии' + (r.idleNoted ? ' (' + r.idleNoted + ')' : '') + ' · через ' + left((r.next - now) / 1000);
      if (r.phase === 'l-stay') return 'маршрут: копает на ' + (r.on && r.on.i === L.i && r.dest ? r.dest.name + ' (облёт ' + L.stops[L.i].name + ')' : L.stops[L.i].name) + ' (' + r.stayed + ' из ' + L.stops[L.i].n + ')' + tail;
      if (r.phase === 'l-hop') return 'маршрут: облёт — летит к ' + (r.dest && r.dest.name) + ' · через ' + left((r.until - now) / 1000) + tail;
      if (r.phase === 'l-home') return 'маршрут: возвращается к колонии · через ' + left((r.until - now) / 1000) + tail;
      return 'маршрут: летит к ' + (r.dest && r.dest.name) + ' · через ' + left((r.until - now) / 1000) + tail;
    }
    if (r.target === 'need') {
      const n = (r.sheet || []).length;
      if (r.phase === 'back') return 'путевой лист: ' + n + ' съёмов, возвращается' + (r.why ? ' (' + r.why + ')' : '') + ' · через ' + left((r.until - now) / 1000);
      if (r.phase === 'wait') return 'путевой лист: ' + n + ' съёмов, ждёт такта на ' + (r.dest && r.dest.name);
      if (r.phase === 'idle') return 'ждёт у колонии новый путевой лист · через ' + left((r.next - now) / 1000);
      return 'путевой лист: ' + n + ' съёмов, летит к ' + (r.dest && r.dest.name) + ' · через ' + left((r.until - now) / 1000);
    }
    if (r.phase === 'out') return 'летит к ' + r.dest.name + ' · прилёт через ' + left((r.until - now) / 1000);
    if (r.phase === 'mine') return 'копает на ' + r.dest.name + ' (гекс ' + r.dest.q + ', ' + r.dest.r + ') · съёмов ' + r.mined
      + ' из ~' + r.plan.n + (r.stop ? ' · снят, возвращается' : '');
    return 'возвращается с ' + r.dest.name + ' · через ' + left((r.until - now) / 1000) + (r.stop ? ' · рейс будет снят' : '');
  }

  // ЧТО ДАЛЬШЕ И КОГДА (слово пользователя 2026-12-25: «при наведении на корабль… показывай, чем он сейчас занят, что планирует делать
  // дальше и через какое время»): следующий шаг рейса по его фазе — только текст из состояния рейса, решений здесь нет.
  // Время — до конца нынешней фазы (r.until / r.next); стоянка маршрута — оставшиеся съёмы ÷ шахтёров, в тактах.
  function nextStep(ship, now) {
    const r = ship.route; if (!r) return null;
    const left = s => { s = Math.max(0, Math.round(s)); return s < 90 ? s + ' с' : s < 5400 ? Math.round(s / 60) + ' мин' : (s / 3600).toFixed(1).replace('.', ',') + ' ч'; };
    const tUntil = x => x > now ? ' через ' + left((x - now) / 1000) : ' вот-вот';
    if (r.target === 'line') {
      const L = r.line, S = L.stops || [], cur = S[L.i], after = S[L.i + 1];
      if (r.phase === 'l-idle') return 'новый круг к ' + (S[0] ? S[0].name : 'остановкам') + tUntil(r.next);
      if (r.phase === 'l-stay') {
        const M = Math.max(1, Ship.miners(ship).length), ticks = Math.max(0, Math.ceil(((cur ? cur.n : 0) - (r.stayed || 0)) / M));
        return (after ? 'лететь к ' + after.name : 'возвращаться к колонии') + ' через ~' + left(ticks * TICK / 1000);
      }
      if (r.phase === 'l-home') return 'выгрузка у колонии, затем новый круг' + tUntil(r.until);
      return 'копать на ' + (r.dest && r.dest.name) + (cur && cur.n ? ' (' + cur.n + ' съёмов)' : '') + tUntil(r.until);
    }
    if (r.target === 'need') {
      if (r.phase === 'back') return 'выгрузка у колонии' + tUntil(r.until);
      if (r.phase === 'wait') return 'копать на ' + (r.dest && r.dest.name) + ' в новом такте' + tUntil(r.next);
      if (r.phase === 'idle') return 'новый путевой лист' + tUntil(r.next);
      return 'копать на ' + (r.dest && r.dest.name) + tUntil(r.until);
    }
    if (r.phase === 'out') return 'копать на ' + r.dest.name + tUntil(r.until);
    if (r.phase === 'mine') return 'домой, когда наполнится трюм или кончится пища (съёмов ' + r.mined + ' из ~' + r.plan.n + ')';
    return 'выгрузка у колонии' + tUntil(r.until);
  }

  // ---------- окружение браузера ----------
  // Поверхности не хранятся — пересоздаются из seed и кэшируются (как в heartbeat.js).
  const surfCache = {};
  function surfaceOf(star, planet) {
    const k = star + ':' + planet;
    if (surfCache[k] !== undefined) return Colony.terraSurf(surfCache[k], World.colony(star, planet));
    const gs = World.galaxy().stars[star];
    const p = gs && sysBody(systemOf(gs), planet);
    surfCache[k] = p ? generateSurface(p, gs) : null;
    return Colony.terraSurf(surfCache[k], World.colony(star, planet));   // посев терраформирования
  }
  const browserEnv = () => ({
    galaxy: () => World.galaxy(),
    surface: surfaceOf,
    colony: (star, planet) => World.colony(star, planet),
    advanceColony: (col, star, planet, t) => { const s = surfaceOf(star, planet); if (s) Colony.advance(col, s, t); },
    // Активный корабль — он же «корабль игрока» на экранах системы и галактики: держим их
    // положение в согласии с флотом, иначе после рейса экран посадит его туда, где он был до вылета.
    placed: ship => { if (World.activeId() === ship.id) World.setActive(ship.id); },
  });
  const tickWorld = (tbl, now) => tick(tbl, World.fleet(), now, browserEnv());

  return { hop, hopGo, exchNet, bringHome, planReach, ROUTE, scan, best, estimate, start, stop, tick, tickWorld, status, nextStep, legSec, tpSec, legFuel, setChargeProbe, hexYield, nextAt, where,
    startSupply, supRound, lineStart, linePay, lineMakePay, shipRenew, LINE };
})();
// АВТОРЕЙСЫ ФЛОТА ИГРОКА — ШАГ ТАКТА ЯДРА (План «Ядро игры», шаг 3): события по порядку времени, колонии доводятся до минуты прилёта
Core.stage('fleet', (t, env) => Routes.tickWorld(env.tbl, t), 20);
