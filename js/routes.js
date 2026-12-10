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
  DRILL_MIN: 10,     // ДОПУЩЕНИЕ: меньше стольких единиц нужного за съём — бур не тратим
  FAR_STARS: 40,     // ДОПУЩЕНИЕ: дальний корабль (роль 'explorer', реактор) ищет маршрут среди 40 звёзд...
  FAR_KPC: 4,        // ...не дальше 4 кпк — за сырьём, которого нет у ближних (родий научного центра)
  FUEL_KEEP: 100,    // ДОПУЩЕНИЕ: батарей, которые колония не отдаёт кораблю на дальний рейс (на них её генератор)
};

// Что колония заказывает кораблю. Вес ресурса — сколько единицы цели он стоит:
//   crypto — сколько крипты намайнит из него майнинг-ферма: энергоёмкость топлива (FUEL.yield:
//            водород 10, тритий 100, антиматерия 1000) × COL.TOKEN_PER_EN. Ради этого рейсы и
//            затевались: тритий здесь в десять раз ценнее водорода, а не в три, как у зданий;
//   e — энергия зданий в «водородах» (тритий ×3, антиматерия ×8, как жжёт генератор, COL.H2_PER_UNIT);
//   s, c, b — штуки сырья своей группы;
//   value — всё по эталону стоимости (RESOURCE_VALUE, у.е.).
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
  value: { name: 'Всё по ценности', unit: 'у.е.', w: k => RESOURCE_VALUE[k] || 0 },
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
  function legSec(fs, fromStar, fromP, toStar, toP) {
    if (!(fs.accel > 0)) return Infinity;
    if (fromStar === toStar) {
      if (fromP.index === toP.index) return 0;
      return lift(fs, fromP).t + sysHop(fs, sysDist(fromP, toP)).sec;
    }
    const w = warpEstimate(fs, 'fast');
    return lift(fs, fromP).t + w.accel + w.brake + sysHop(fs, toP.a).sec;
  }
  function warpFuel(fs) { return isFinite(fs.dv) && fs.dv > 0 ? warpEstimate(fs, 'fast').fuel : 0; }
  // ТОПЛИВО НА ПЕРЕЛЁТ — доля бака. Рейс летит «Быстро»: тяга всё время, каждая секунда тяги стоит
  // burnPerCycle единиц (вместе с пассивными системами); груз удлиняет полёт — значит и расход.
  // Между звёздами — скачок (warpEstimate) плюс подход к планете.
  function legFuel(fs, fromStar, fromP, toStar, toP) {
    if (!(fs.burnPerCycle > 0) || !(fs.fuelUnits > 0)) return 0;          // реактор кормит двигатели
    const per = fs.burnPerCycle / fs.fuelUnits;
    if (fromStar === toStar) return fromP.index === toP.index ? 0 : per * (lift(fs, fromP).thrust + sysHop(fs, sysDist(fromP, toP)).thrust);
    return warpFuel(fs) + per * (lift(fs, fromP).thrust + sysHop(fs, toP.a).thrust);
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
    return { out, back, fOut, fBack, warp, hull, fs, tOut: out(0), tBack: back(0) };
  }
  function estimate(tbl, ship, st, fs, L, hex, target, gen = true) {
    const y = hexYield(hex, target, gen, Ship.mineShare(ship));
    if (y.vol <= 0 || y.tgt <= 0) return null;
    if (!isFinite(L.tOut) || !isFinite(L.tBack)) return null;
    const life = Math.floor(Ship.lifeCap(tbl, st) / (Ship.crew(ship) * COL.FOOD_PER_POP));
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
    let n = 0, tOut = L.tOut, tBack = L.tBack, byLife = 0, fill = 1;
    for (let pass = 0; pass < 2; pass++) {
      const flightTicks = Math.ceil((tOut + tBack) / (TICK / 1000));
      byLife = life - flightTicks - ROUTE.LIFE_SPARE;
      if (byLife < 1) return { err: 'не хватит жизнеобеспечения' };
      n = Math.min(byCargo, byLife, ROUTE.MAX_TICKS, critN);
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
    const sec = tOut + tBack + n * TICK / 1000;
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
    return { n, tOut, tBack, fOut, fBack, fuelBurn, fuelNeed, fuelCarry, fuelKey: tank && tank.key, sec, gross, net, perHour: net / (sec / 3600), goods, profit, goodsTok, fuelTok, drillTok,
      h2Need: selfFuel ? H2() : Math.ceil(n * carryPer) + H2(), selfFuel, byCargo, byLife };
  }

  // ---------- СКАНЕР ----------
  // Своя система и ближайшие звёзды; на каждой планете — лучший гекс под цель. Итог по убыванию
  // чистой выгоды в час: то, что колония получит за час рейса за вычетом водорода на съёмы.
  const geoOf = (hs, hp, ds, dp) => ({ hs: hs.id, hp: { index: hp.index, a: hp.a, moonOf: hp.moonOf, ma: hp.ma },
    ds: ds.id, dp: { index: dp.index, a: dp.a, moonOf: dp.moonOf, ma: dp.ma } });
  function nearStars(gal, home, far) {
    return gal.stars.filter(s => s.id !== home.id)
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
    const key = [homeRef.star, homeRef.planet, target, target === 'need' && hcol ? JSON.stringify(Colony.needs(hcol).def) + Object.keys(ROUTE_EXCL).join() : target === 'crit' ? JSON.stringify(ROUTE_CRIT_NEED) : '', !!(hcol && Colony.has(hcol, 'gen')), ship.design, Ship.fuelKeyOf(ship), Ship.crew(ship),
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
    const hp = sysBody(generateSystem(hs), homeRef.planet);
    const st = Ship.stats(tbl, ship), fs = fly(ship);
    const home = { star: hs, planet: hp };
    const hc = env.colony(homeRef.star, homeRef.planet), gen = !!(hc && Colony.has(hc, 'gen'));
    if (target === 'need' && hc) { ROUTE_NEED_W = Object.assign({}, Colony.needs(hc).w); for (const k in ROUTE_EXCL) ROUTE_NEED_W[k] = Math.min(ROUTE_NEED_W[k] || 0, 0.02); }
    const out = [];
    // Путевой лист (цель 'need') — по планетам СВОЕЙ системы: между ними секунды, а скачок с грузом — часы.
    const stars = [{ s: hs, d: 0 }].concat(target === 'need' ? [] : nearStars(gal, hs));
    for (const { s, d } of stars) {
      const sys = generateSystem(s);
      for (const p of sys.bodies) {                 // планеты и луны (ТЗ §5.9)
        if (!PLANET_TYPES[p.type].landable) continue;
        const surf = env.surface(s.id, p.index);
        if (!surf) continue;
        const L = legs(fs, home, { star: s, planet: p }, st.mass);
        let best = null;
        for (const h of surf.hexes) {
          const e = estimate(tbl, ship, st, fs, L, h, target, gen);
          if (!e || e.err) { if (e && e.err && !best) best = { err: e.err, hex: h }; continue; }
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
      const sys = generateSystem(env.galaxy().stars[star]);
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
  function fuelAvail(ship, col, k) {
    const T = Ship.tankOf(ship), inTank = T && T.key === k ? shipEnergy(ship, T) / T.Y : 0;   // бак и заряд — в штуках
    return ((ship.cargo || {})[k] || 0) + inTank + Math.max(0, ((col.comp || {})[k] || 0) - ROUTE.FUEL_KEEP);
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
    col.wantEnergy = k || !p || (p.profit < 0 && !soon0) ? {} : { 2: Math.ceil(units('energy2') * 1.1) + ROUTE.FUEL_KEEP };   // +10 %: нужда растёт с грузом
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
  // Сколько буров каждого уровня уходит за один съём (шахтёры, сильные первыми, до 100 % гекса).
  function drillsPer(ship) {
    const out = {}; let s = 0;
    for (const t of Ship.miners(ship)) { if (s >= 1 - 1e-9) break; out[t] = (out[t] || 0) + 1; s += COL.SHIP_MINER_SHARE[t - 1]; }
    return out;
  }
  const hasDrill = ship => Ship.miners(ship).some(t => ((ship.cargo || {})[Ship.drillKey(t)] || 0) >= 1);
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
    const backT = Math.ceil((pick.tBack || 0) / (TICK / 1000)), outT = Math.ceil((pick.tOut || 0) / (TICK / 1000));
    if (Ship.lifeTicks(tbl, ship, stL) < outT + backT + ROUTE.LIFE_SPARE + 6) return 'мало пищи на жизнеобеспечение — фермы колонии наработают';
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
    const trips = pick.multi ? 20 : Math.max(1, pick.n || 1);
    // Пока нет производства, буры берегут под рейс за его сырьём (дальний, pick.crit): рейсам по
    // своей системе — только сверх ROUTE.DRILL_KEEP_CRIT (прогон 2026-12-07: два корабля тратили сто
    // стартовых буров на свою систему за три часа, и за осмиридом на производство было уже не с чем).
    // Бронь «Оборудования» на содержание здесь НЕ держим (проба 2026-12-08, Ярюмшар c): без буров шаттл
    // не возил осмирид и криолёд на то же содержание — колония вымерла, а не только потеряла космодром.
    const keepCrit = !pick.crit && !Colony.has(col, 'prod') ? ROUTE.DRILL_KEEP_CRIT : 0;
    ship.cargo = ship.cargo || {};
    for (const t of new Set(ms)) {
      const dk = Ship.drillKey(t), want = Math.ceil(trips * (per[t] || 0)) - (ship.cargo[dk] || 0);
      const can = Math.min(Math.max(0, want), Math.floor(((col.comp || {})[dk] || 0) - keepCrit));
      if (can > 0) { col.comp[dk] -= can; ship.cargo[dk] = (ship.cargo[dk] || 0) + can; }
    }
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
    ship.mine = null; ship.landed = false; ship.planet = null;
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
    if (ship.unpaid) return { pick: null, ready: false, why: 'нет токенов на содержание корабля' };
    const N = Colony.needs(col), have = systemRaw(col.star, env);
    let sysDays = Infinity, critDays = Infinity;
    for (const k in N.keep || {}) {
      if (ROUTE_EXCL[k]) continue;
      const d = (N.days || {})[k] ?? Infinity; if (have[k]) sysDays = Math.min(sysDays, d); else critDays = Math.min(critDays, d);
    }
    const claim = keys => { for (const k of keys) taken[k] = ship.id; };
    for (const k in taken) if (String(k).startsWith('sub:') && taken[k] === ship.id) delete taken[k];
    if (lineJob(tbl, ship, col, env, T != null ? T : (ship.at || 0))) return { started: true };   // постоянный маршрут
    if (supplyJob(tbl, ship, col, env, T != null ? T : (ship.at || 0))) return { started: true };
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
    if (!Ship.hasMiner(ship)) return 'нет модуля «Шахтёр»';
    if (!(fly(ship).accel > 0)) return 'у корабля нет двигателей';
    if (!(ship.landed && ship.star === col.star && ship.planet === col.planet)) return 'корабль должен стоять у колонии';
    const home = { star: col.star, planet: col.planet };
    let p = pick, ready = false;
    let started = false;
    if (!p && target === 'need') ({ pick: p, ready, started } = needPick(tbl, ship, col, env, () => best(tbl, ship, home, target, env), now));
    if (started) return null;                         // начат рейс снабжения (ship.route уже стоит)
    else if (!p) p = best(tbl, ship, home, target, env);
    if (!p) return 'сканер не нашёл рентабельной планеты';
    if (p.err) return p.err;
    if (target === 'need' && !p.crit) p.multi = true;
    if (!ready) { const err = prepare(tbl, ship, col, p, env); if (err) return err; }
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
    ship.mine = null; ship.landed = false; ship.planet = null;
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
  // БУР ДОЛЖЕН ОКУПАТЬСЯ (2026-12-07): нужного с гекса — не больше, чем его ещё нужно (left), и
  // не меньше ROUTE.DRILL_MIN единиц за съём; иначе гекс не снимаем. Прогон: сто стартовых буров
  // ушли за полдня на рейсы «16 единиц нужного за 3 200 т груза».
  function hexValue(hex, w, share, left) {
    const o = Colony.shipOutput(hex, share);
    let v = 0, got = 0;
    for (const k in o) {
      if ((w[k] || 0) < 0.5) continue;
      const q = left && left[k] != null ? Math.min(o[k], left[k]) : o[k];
      v += q * w[k]; got += q;
    }
    // и окупать бур в токенах: всё, что снимется, по RESOURCE_VALUE — не дешевле бура
    let tok = 0; for (const k in o) tok += o[k] * (RESOURCE_VALUE[k] || 0);
    return got >= ROUTE.DRILL_MIN && tok >= compValue('equip', 1) ? v : 0;
  }
  function bestHexAt(star, planet, surf, w, T, share, left) {
    let best = null, bv = 0;
    for (const h of surf.hexes) {
      if (!Ship.harvestReady({ hv: {} }, star, planet, h, T)) continue;    // гекс свободен в журнале гексов
      const v = hexValue(h, w, share, left); if (v > bv) { bv = v; best = h; }
    }
    return best ? { hex: best, v: bv } : null;
  }
  // Съём на текущей стоянке (по нуждам) и запись в путевой лист.
  function harvestHere(tbl, ship, T, env) {
    const r = ship.route, col = env.colony(r.home.star, r.home.planet);
    const surf = env.surface(ship.star, ship.planet); if (!surf) return null;
    if (!Ship.harvestReady(ship, ship.star, ship.planet, null, T)) return { wait: true };
    const W = remainingW(r, ship).w;
    const b = bestHexAt(ship.star, ship.planet, surf, W, T, Ship.mineShare(ship), remainingW(ship.route, ship).left); if (!b) return { none: true };
    const got = Ship.harvest(tbl, ship, b.hex, ship.star, ship.planet, T);
    if (!got.err) {
      Ship.refuel(ship, null);                                   // бак — из трюма, тем, что дал гекс
      r.sheet.push({ name: r.dest.name, q: b.hex.q, r: b.hex.r, t: T, vol: Math.round(got.total || 0) });
      if (r.sheet.length > 40) r.sheet.shift();
    }
    return got;
  }
  function decideNext(tbl, ship, T, env) {
    const r = ship.route, col = env.colony(r.home.star, r.home.planet);
    const st = Ship.stats(tbl, ship), fs = fly(ship), gs = env.galaxy().stars[r.home.star];
    const sys = generateSystem(gs), hp = sysBody(sys, r.home.planet), cur = sysBody(sys, ship.planet);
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
    let best = null;
    for (const p of sys.bodies) {
      if (p.index === cur.index || !PLANET_TYPES[p.type].landable) continue;
      if (!Ship.harvestReady(ship, gs.id, p.index, null, T)) continue;
      const surf = env.surface(gs.id, p.index); if (!surf) continue;
      const b = bestHexAt(gs.id, p.index, surf, R.w, T, Ship.mineShare(ship), R.left); if (!b || b.v <= 0) continue;
      const sec = legSec(fsL, gs.id, cur, gs.id, p), f = legFuel(fsL, gs.id, cur, gs.id, p) + legFuel(fsL, gs.id, p, gs.id, hp);
      if (!isFinite(sec) || f > shipFuel(ship) + 1e-9) continue;
      const score = b.v / (sec + 10);
      if (!best || score > best.score) best = { p, sec, f: legFuel(fsL, gs.id, cur, gs.id, p), score };
    }
    if (best) {
      r.dest = { star: gs.id, planet: best.p.index, q: null, r: null, name: best.p.name, sysName: gs.name };
      r.phase = 'hop'; r.until = T + best.sec * 1000; r.hopFuel = best.f;
      ship.mine = null; ship.landed = false; ship.planet = null;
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
  const planetOf = (env, star, idx) => sysBody(generateSystem(env.galaxy().stars[star]), idx);
  function supLeg(tbl, ship, env, fromStar, fromIdx, toStar, toIdx, cargoT) {
    const st = Ship.stats(tbl, ship), fsL = Ship.loaded(fly(ship), kOf(st.mass, Ship.cargoMass(ship) + (cargoT || 0)));
    const a = planetOf(env, fromStar, fromIdx), b = planetOf(env, toStar, toIdx);
    return { sec: legSec(fsL, fromStar, a, toStar, b), fuel: legFuel(fsL, fromStar, a, toStar, b) };
  }
  // Оборот «туда-обратно» в ТАКТАХ.
  function supRound(tbl, ship, env, fromStar, fromIdx, toStar, toIdx) {
    const leg = supLeg(tbl, ship, env, fromStar, fromIdx, toStar, toIdx);
    return isFinite(leg.sec) ? Math.ceil(2 * leg.sec / (TICK / 1000)) : Infinity;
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
      if (more > 0) { col.comp[k] -= more; ship.cargo = ship.cargo || {}; ship.cargo[k] = (ship.cargo[k] || 0) + more; }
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
    const want = plan.pickup ? (sub ? Colony.subGrant(col, sub, Ship.cargoFree(tbl, ship, st)) : {}) : plan.take;
    const cap = st.mass * SUP_LOAD, gave = {};
    let mass = 0;
    for (const k of Object.keys(want)) {
      const room = Math.max(0, cap - mass) / Math.max(1e-9, Colony.massOf(k));
      const q = Ship.load(tbl, ship, col, k, Math.min(want[k], Colony.spareOf(col, k), room));
      if (q > 0) { gave[k] = q; mass += q * Colony.massOf(k); }
    }
    if (!plan.pickup) ship.pax = (ship.pax || 0) + plan.pax;                // вахта летит пассажирами
    // ТОПЛИВО: туда — с грузом, обратно — с тем же весом (вывоз; ДОПУЩЕНИЕ).
    const f = supFuel(ship, col, deep, () => {
      const out = supLeg(tbl, ship, env, col.star, col.planet, plan.star, plan.planet);
      return { out: out.fuel, back: out.fuel, sec: out.sec };
    });
    if (!f) { Ship.unload(ship, col, true); if (!plan.pickup) ship.pax -= plan.pax; return 'мало топлива на оборот'; }
    const out = supLeg(tbl, ship, env, col.star, col.planet, plan.star, plan.planet);
    if (!isFinite(out.sec)) { Ship.unload(ship, col, true); if (!plan.pickup) ship.pax -= plan.pax; return 'маршрут не проложен'; }
    if (Ship.lifeTicks(tbl, ship, Ship.stats(tbl, ship)) < Math.ceil(2 * out.sec / (TICK / 1000)) + ROUTE.LIFE_SPARE) {
      Ship.unload(ship, col, true); if (!plan.pickup) ship.pax -= plan.pax; return 'мало пищи на дорогу туда и обратно';
    }
    ship.route = { home: { star: col.star, planet: col.planet }, target: 'supply', sup: plan.pickup ? 'pickup' : 'found',
      stop: false, trips: 0, last: null, plan: { tOut: out.sec, tBack: out.sec, fOut: out.fuel, fBack: out.fuel },
      dest: { star: plan.star, planet: plan.planet, name: plan.name || to.name },
      sub: plan.pickup ? null : plan, gave, phase: 'sup-out', t0: now, until: now + out.sec * 1000 };
    ship.mine = null; ship.landed = false; ship.planet = null;
    Colony.note(col, plan.pickup ? 'Рейс снабжения: ' + shipLabel(ship) + ' → ' + ship.route.dest.name + ' (подвоз и вывоз)'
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
    if (surf && home) {
      let sub = env.colony(r.dest.star, r.dest.planet);
      if (r.sup === 'found' && !sub) {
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
    ship.landed = false; ship.planet = null; ship.mine = null;
    return true;
  }
  // СНАБЖЕНЦЫ В ОЧЕРЕДИ ЗАДАНИЙ (needPick): обмен с тем, кому нужен подвоз или у кого накопилось,
  // и основание за критическим сырьём, за которым дальние рейсы ходят уже не первый раз.
  // Возвращает true, если рейс снабжения начат (ship.route уже стоит).
  function supplyJob(tbl, ship, col, env, T) {
    const taken = col.jobsTaken = col.jobsTaken || {};
    const st = Ship.stats(tbl, ship);
    for (const sref of col.subs || []) {
      const key = 'sub:' + sref.star + ':' + sref.planet;
      if (taken[key] && taken[key] !== ship.id) continue;
      if (sref.star !== col.star && sysOnlyShip(ship)) continue;
      if (sref.line != null && FLEET.some(s => s.id === sref.line && s.route && s.route.target === 'line')) continue;   // её возит маршрут
      const sub = env.colony(sref.star, sref.planet); if (!sub) continue;
      env.advanceColony(sub, sref.star, sref.planet, T);
      const ask = Colony.subAsk(sub), giveM = Colony.massSum(Colony.subGive(sub));
      const urgent = (sub.pendingKit || []).length > 0 || Object.keys(ask).length > 0;
      if (!urgent && giveM < st.mass * SUP_LOAD * 0.5) continue;
      const err = startSupply(tbl, ship, col, { pickup: true, star: sref.star, planet: sref.planet, name: sref.name }, T, env);
      if (!err) { taken[key] = ship.id; return true; }
    }
    if (sysOnlyShip(ship)) return false;
    // ОСНОВАНИЕ: сырьё, за которым летали к соседям SUB.FOUND_AFTER раз и больше.
    for (const k in col.critTrips || {}) {
      const tg = (col.critTarget || {})[k]; if (!tg) continue;
      const surf2 = env.surface(tg.star, tg.planet); if (!surf2) continue;
      const hex = surf2.hexes.find(h => h.q === tg.q && h.r === tg.r); if (!hex) continue;
      const plan = Colony.subPlan(col, env.surface(col.star, col.planet), env,
        { key: k, trips: col.critTrips[k], target: { star: tg.star, planet: tg.planet, name: tg.name, hex, surf: surf2 } });
      if (!plan) continue;
      const err = startSupply(tbl, ship, col, plan, T, env);
      if (!err) return true;
      col.subWhy = err;
    }
    return false;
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
    WAIT: 6,     // тактов ожидания у колонии, если круг не собран (мало топлива, пищи, буров)
    STOCK_DAYS: 10, // ДОПУЩЕНИЕ: склад держит столько суток содержания по ресурсам маршрута — дальше круг не нужен
  };
  let FLEET = [];   // флот текущего Routes.tick — кому из кораблей отдать маршрут (снабженцу первым)
  const lineOf = col => (col.lines = col.lines || {});
  const planetAt = (env, star, idx) => { const gs = env.galaxy().stars[star]; return { gs, p: sysBody(generateSystem(gs), idx) }; };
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
        let bestK = 0; for (const h of surf.hexes) bestK = Math.max(bestK, Colony.shipOutput(h, share)[k] || 0);
        per[k] = (per[k] || 0) + bestK * s.n;
      }
    }
    const sec = legsL.reduce((a, l) => a + l.sec, 0) + r.line.stops.reduce((a, s) => a + s.n, 0) * TICK / 1000;
    const rate = {}; for (const k in per) rate[k] = sec > 0 ? per[k] * 86400 / sec : 0;
    return rate;
  }
  // Сводка маршрута у колонии — её читает проверка космодрома и интерфейс.
  function lineBook(col, ship, r) {
    const L = r.line, days = Math.max(1e-9, (col.t - L.tick0) / COL.DAY_TICKS);
    const rate = {};
    // Засчитывается ТОЛЬКО привезённое: прикидка (est) — для интерфейса; маршрут, который ещё не сделал
    // круга (ждёт топлива), подвозом не считается — иначе космодром строился бы под обещание.
    for (const k of [].concat(...L.stops.map(s => s.keys))) rate[k] = L.loops > 0 ? (L.got[k] || 0) / days : 0;
    lineOf(col)[ship.id] = { keys: [].concat(...L.stops.map(s => s.keys)), stops: L.stops.map(s => s.name), loops: L.loops, rate, est: L.est || {}, measured: L.loops > 0 };
  }
  // Создать маршрут. stops: [{ star, planet, name, keys: [...], n }]. Ручной и автоматический — один.
  function lineStart(tbl, ship, col, stops, now, env) {
    if (!(fly(ship).accel > 0)) return 'у корабля нет двигателей';
    if (!(ship.landed && ship.star === col.star && ship.planet === col.planet)) return 'корабль должен стоять у колонии';
    if (!stops || !stops.length) return 'нет остановок';
    if (sysOnlyShip(ship) && stops.some(s => s.star !== col.star)) return 'корабль снабжения не ходит в другие системы';
    for (const k in col.jobsTaken || {}) if (col.jobsTaken[k] === ship.id) delete col.jobsTaken[k];
    ship.route = { home: { star: col.star, planet: col.planet }, target: 'line', auto: true, stop: false, trips: 0, last: null,
      line: { stops: stops.map(s => ({ star: s.star, planet: s.planet, name: s.name, keys: s.keys.slice(), n: s.n || LINE.STAY })),
        tick0: col.t, got: {}, loops: 0, est: null },
      phase: 'l-idle', next: now };
    Colony.note(col, 'Маршрут: ' + shipLabel(ship) + ' — ' + stops.map(s => s.name + ' (' + s.keys.map(rawLabel).join(', ') + ')').join(' → ') + ' → домой, по кругу');
    lineLoop(tbl, ship, now, env, col);
    return null;
  }
  const rawLabel = k => ((RAW_ALL.find(x => x.key === k) || { name: k }).name).toLowerCase();
  // Новый круг у колонии: выгрузка уже сделана. Пища, топливо, буры, груз вахтам и наборы под новые вахты.
  function lineLoop(tbl, ship, T, env, col) {
    const r = ship.route, L = r.line;
    // НУЖДА ВЫРОСЛА — МАРШРУТ РАСШИРЯЕТСЯ (прогон 34→54 сут, Нунуас c): единственная баржа ходила за криольдом,
    // а космодром ждал осмирида — свободного корабля под второй маршрут не было. Дома, перед кругом, ресурсы
    // из col.lineNeed, которые не возит ни один маршрут, добавляются остановками в этот же круг (одна
    // попытка на набор — L.tried, иначе дальний поиск шёл бы каждый круг).
    const covered = new Set([].concat(...Object.values(lineOf(col)).map(x => x.keys)));
    const extra = (col.lineNeed || []).filter(k => !covered.has(k));
    if (extra.length && L.tried !== extra.join() && Ship.hasMiner(ship)) {
      L.tried = extra.join();
      const add = lineStops(ship, col, env, extra, false);
      if (add.length && !(sysOnlyShip(ship) && add.some(s => s.star !== col.star))) {
        for (const s of add) {
          const same = L.stops.find(x => x.star === s.star && x.planet === s.planet);
          if (same) same.keys = same.keys.concat(s.keys.filter(k => !same.keys.includes(k)));
          else L.stops.push(s);
        }
        L.stops = lineSort(env, col, L.stops);
        Colony.note(col, 'Маршрут ' + shipLabel(ship) + ' расширен: ' + add.map(s => s.name + ' (' + s.keys.map(rawLabel).join(', ') + ')').join(', '));
      }
    }
    // ПО НУЖДЕ, А НЕ БЕЗ ОСТАНОВКИ (прогон 2026-12-08): межзвёздный маршрут Бешара возил криольда вдесятеро
    // больше содержания, генератор переработал на его топливо всю биомассу — колония вымерла. Круг идёт,
    // пока на складе меньше LINE.STOCK_DAYS суток содержания по ресурсам маршрута (col.lineDay) или вахте
    // на остановке не хватает провизии на сутки. Иначе корабль стоит дома и топлива не жжёт.
    const day = col.lineDay || {}, keys = [].concat(...L.stops.map(s => s.keys));
    // ВЕХА ПРОСИТ ПОДВОЗ — ЛЕТИМ, ДАЖЕ ЕСЛИ СКЛАД «ПОЛОН» (2026-12-10). Проверка космодрома засчитывает
    // склад как месяц подпитки (склад ÷ 30), а здесь склад полон уже на 10 сутках: между порогами маршрут
    // стоял, подвоз по факту (rate) оставался нулём, и веха ждала, пока склад проедят. С трюмом доверху
    // так Вемор-762 c получила космодром на 21-е сутки вместо 2,5-х. Колония сама просит ресурс маршрутом
    // (col.lineNeed) — значит, ему и лететь.
    const asked = keys.some(k => (col.lineNeed || []).includes(k));
    const stocked = !asked && keys.every(k => day[k] > 0 && (col.stock[k] || 0) >= day[k] * LINE.STOCK_DAYS);
    const legs0 = lineLegs(tbl, ship, env, r, 0);
    if (legs0.some(l => !isFinite(l.sec))) return lineWait(ship, T, col, 'маршрут не проложен');
    // Вахта «голодна», только если колония ей ЕСТЬ что дать: иначе баржа летала порожняком (Бешар).
    // Запас меряем НА ВЕСЬ КРУГ ВПЕРЁД (2026-12-08): прежде вылет был, когда у вахты оставалось меньше
    // суток провизии, а круг с остановками идёт дольше — житель умирал до прилёта. Опустевшей вахте
    // (житель умер) нужен новый рабочий — это тоже повод лететь, если у колонии есть свободные жители.
    const loopDays = (legs0.reduce((a, l) => a + l.sec, 0) + L.stops.reduce((a, s) => a + s.n, 0) * TICK / 1000) / 86400;
    const homeSurf0 = env.surface(col.star, col.planet);
    const hungry = L.stops.some(s => {
      const v = env.colony(s.star, s.planet); if (!v || v.role !== 'supply') return false;
      if (Colony.subCrew(v) > 0 && homeSurf0 && Colony.freePop(col, homeSurf0) > 0 && !(v.crewT != null && v.t - v.crewT < COL.DAY_TICKS)) return true;
      return Object.keys(Colony.subAsk(v, 1 + loopDays)).length > 0 && Object.keys(Colony.subGrant(col, v, null, 1 + loopDays)).length > 0;
    });
    if (stocked && !hungry) return lineWait(ship, T, col, 'склад полон — подвоза хватает');
    L.mineOn = !stocked;            // склад полон — круг только к вахте: без съёма, буры не тратим
    L.est = lineEstimate(tbl, ship, env, r, legs0);
    lineBook(col, ship, r);
    // Топливо — дешёвое первым (своя система) или дорогое (есть остановка у другой звезды), первое,
    // которого хватает на весь круг.
    const deep = L.stops.some(s => s.star !== r.home.star), was = ship.fuelKey;
    let fuelNeed = null;
    for (const k of FUEL_PRIORITY[deep ? 'deep' : 'sys']) {
      ship.fuelKey = k;
      const f = lineLegs(tbl, ship, env, r, 0).reduce((a, l) => a + l.fuel, 0), units = statsFullUnits(shipStats(shipDesign(ship), k));
      ship.fuelKey = was;
      if (fuelAvail(ship, col, k) >= f * units) { Ship.setFuelKey(ship, k); fuelNeed = f; break; }
    }
    if (fuelNeed == null) {
      // Межзвёздному кругу — заказ генератору колонии на углеводороды (как у дальнего рейса, critPick).
      if (deep) {
        ship.fuelKey = 'energy2';
        const f = lineLegs(tbl, ship, env, r, 0).reduce((a, l) => a + l.fuel, 0), units = statsFullUnits(shipStats(shipDesign(ship), 'energy2'));
        ship.fuelKey = was;
        if (isFinite(f)) col.wantEnergy = { 2: Math.ceil(f * units * 1.1) + ROUTE.FUEL_KEEP };
      }
      return lineWait(ship, T, col, 'мало топлива на круг');
    }
    const stay = L.mineOn ? L.stops.reduce((a, s) => a + s.n, 0) : 0;
    const sec = legs0.reduce((a, l) => a + l.sec, 0);
    // prepare — тот же, что у рейсов: выгрузка, пища, бак и батареи сверх бака, буры на все съёмы круга.
    const err = prepare(tbl, ship, col, { tOut: sec + stay * TICK / 1000, tBack: 0, fuelNeed, n: stay, h2Need: 0, line: true }, env);
    if (err) return lineWait(ship, T, col, err);
    // Груз вахтам на остановках и наборы под новые вахты.
    const homeSurf = env.surface(col.star, col.planet), st = Ship.stats(tbl, ship);
    L.gave = []; L.found = []; L.crew = [];
    L.stops.forEach((s, i) => {
      const there = env.colony(s.star, s.planet);
      if (there && there.role === 'supply') {
        env.advanceColony(there, s.star, s.planet, T);
        // ВАХТА НА ОСТАНОВКЕ ДОБЫВАЕТ И ДЛЯ БАЗЫ (решение пользователя 2026-12-09: «и вахты основывать»):
        // ресурс маршрута, которого базе мало, а вахта его не копает, — в её заказ (want); выросшая вахта
        // ставит под него шахту (Colony.autoStep, ступень «заказ базы»). Новую вахту на ту же планету не
        // поставить — колония на планете одна.
        for (const k of s.keys) if (lineShort(col).includes(k) && !(there.want || []).includes(k)) {
          there.want = (there.want || []).concat(k);
          const rec = (col.subs || []).find(x => x.star === s.star && x.planet === s.planet);
          if (rec) rec.want = (rec.want || []).concat(rec.want && rec.want.includes(k) ? [] : [k]);
          Colony.note(col, 'Вахта ' + s.name + ' получила заказ базы: ' + rawLabel(k));
        }
        const want = Colony.subGrant(col, there, Ship.cargoFree(tbl, ship, st), LINE.STOCK_DAYS), gave = {};   // провизия на столько же суток, сколько круг может не ходить
        for (const k of Object.keys(want)) { const q = Ship.load(tbl, ship, col, k, want[k]); if (q > 0) gave[k] = q; }
        L.gave[i] = gave;
        // НОВЫЙ РАБОЧИЙ опустевшей вахте — из свободных жителей колонии, летит пассажиром.
        // Не чаще раза в сутки на вахту (проба 2026-12-08: рабочий за рабочим уходил на вахту, где они
        // гибли, — база осталась без жителей) и только при провизии на него в этом же грузе или на вахте.
        const fed = ['food1', 'food2', 'food3'].reduce((a, k) => a + (gave[k] || 0) + ((there.comp || {})[k] || 0), 0) >= COL.DAY_TICKS;
        const recent = there.crewT != null && there.t - there.crewT < COL.DAY_TICKS;
        const n = fed && !recent ? Math.min(Colony.subCrew(there), homeSurf ? Colony.freePop(col, homeSurf) : 0) : 0;
        if (n > 0) { col.pop -= n; ship.pax = (ship.pax || 0) + n; (L.crew = L.crew || [])[i] = n; there.crewT = there.t; }
        return;
      }
      if (there || !homeSurf) return;
      const surf2 = env.surface(s.star, s.planet); if (!surf2) return;
      for (const key of s.keys) {
        const hex = surf2.hexes.filter(h => (h.res[key] || 0) > 0).sort((a, b) => (b.res[key] || 0) - (a.res[key] || 0))[0];
        if (!hex) continue;
        const plan = Colony.subPlan(col, homeSurf, env, { key, trips: 1, target: { star: s.star, planet: s.planet, name: s.name, hex, surf: surf2 } });
        if (!plan) continue;
        const gave = {};
        for (const k of Object.keys(plan.take)) {
          const q = Ship.load(tbl, ship, col, k, Math.min(plan.take[k], Colony.spareOf(col, k), Ship.cargoFree(tbl, ship, st) / Math.max(1e-9, Colony.volOf(k))));
          if (q > 0) gave[k] = q;
        }
        ship.pax = (ship.pax || 0) + plan.pax;
        L.gave[i] = gave;
        L.found[i] = { star: plan.star, planet: plan.planet, name: plan.name, hex: { q: plan.hex.q, r: plan.hex.r }, kit: plan.kit.map(it => ({ kind: it.kind, hex: { q: it.hex.q, r: it.hex.r } })), pax: plan.pax, want: plan.want };
        Colony.note(col, 'Маршрут ' + shipLabel(ship) + ': везёт вахту на ' + s.name + ' за ' + rawLabel(key));
        break;
      }
    });
    r.idleNoted = false;
    r.leg = 0; L.i = 0;
    const out = lineLegs(tbl, ship, env, r, Ship.cargoMass(ship))[0];
    r.legFuel = out.fuel;
    r.phase = 'l-go'; r.t0 = T; r.until = T + out.sec * 1000;
    r.dest = { star: L.stops[0].star, planet: L.stops[0].planet, name: L.stops[0].name };
    ship.mine = null; ship.landed = false; ship.planet = null;
  }
  function lineWait(ship, T, col, why) {
    const r = ship.route;
    if (r.idleNoted !== why) Colony.note(col, 'Маршрут ' + shipLabel(ship) + ' ждёт у колонии: ' + why);
    r.idleNoted = why;
    r.phase = 'l-idle'; r.next = T + LINE.WAIT * TICK;
    ship.landed = true; ship.star = r.home.star; ship.planet = r.home.planet; ship.mine = null;
  }
  // Улететь со стоянки: к следующей остановке или домой — с настоящей массой трюма.
  function lineLeave(tbl, ship, T, env) {
    const r = ship.route, L = r.line, from = L.stops[L.i], next = L.i + 1 < L.stops.length ? L.stops[L.i + 1] : r.home;
    const st = Ship.stats(tbl, ship), fsL = Ship.loaded(fly(ship), kOf(st.mass, Ship.cargoMass(ship)));
    const a = planetAt(env, from.star, from.planet), b = planetAt(env, next.star, next.planet);
    const sec = legSec(fsL, a.gs.id, a.p, b.gs.id, b.p);
    Ship.refuel(ship, null);
    r.legFuel = legFuel(fsL, a.gs.id, a.p, b.gs.id, b.p);
    ship.mine = null; ship.landed = false; ship.planet = null;
    if (next === r.home) { r.phase = 'l-home'; r.dest = { star: r.home.star, planet: r.home.planet, name: 'колония' }; }
    else { L.i++; r.phase = 'l-go'; r.dest = { star: next.star, planet: next.planet, name: next.name }; }
    r.until = T + (isFinite(sec) ? sec : 0) * 1000;
  }
  function lineStep(tbl, ship, T, env) {
    const r = ship.route, L = r.line, col = env.colony(r.home.star, r.home.planet);
    if (!col) { ship.route = null; env.placed(ship); return; }
    if (r.phase === 'l-idle') {
      env.advanceColony(col, r.home.star, r.home.planet, T);
      Ship.advance(tbl, ship, null, T);
      if (r.stop) { delete lineOf(col)[ship.id]; ship.route = null; Colony.note(col, 'Маршрут снят: ' + shipLabel(ship)); env.placed(ship); return; }
      lineLoop(tbl, ship, T, env, col); env.placed(ship); return;
    }
    Ship.advance(tbl, ship, null, T);                       // экипаж ест
    if (r.phase === 'l-go') {                               // прилёт на остановку
      const s = L.stops[L.i];
      ship.star = s.star; ship.planet = s.planet; ship.landed = true;
      burnFuel(ship, r.legFuel);
      let there = env.colony(s.star, s.planet);
      const gave = (L.gave || [])[L.i] || {}, goods = {};
      for (const k in gave) { const q = Math.min(gave[k], (ship.cargo || {})[k] || 0); if (q > 0) { ship.cargo[k] -= q; if (ship.cargo[k] <= 1e-9) delete ship.cargo[k]; goods[k] = q; } }
      const plan = (L.found || [])[L.i];
      if (plan && !there) {
        const surf2 = env.surface(s.star, s.planet), hex = surf2 && surf2.hexes.find(h => h.q === plan.hex.q && h.r === plan.hex.r);
        if (hex) {
          const full = Object.assign({}, plan, { hex, kit: plan.kit.map(it => ({ kind: it.kind, hex: surf2.hexes.find(h => h.q === it.hex.q && h.r === it.hex.r) || hex })) });
          ship.pax = Math.max(0, (ship.pax || 0) - plan.pax);
          there = Colony.foundSub(col, full, surf2, T, goods);
          env.putColony(s.star, s.planet, there);
          const ref = (col.subs || []).find(x => x.star === s.star && x.planet === s.planet); if (ref) ref.line = ship.id;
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
        Colony.subBuild(there);
        // Забираем её добычу: ресурсы маршрута первыми, потом по ценности.
        // ЗАБИРАЕМ ТОЛЬКО НУЖНОЕ (решение пользователя 2026-12-08: «вахты должны вырастать в настоящие
        // колонии за счёт накопления ресурсов, так как корабли основной колонии забирают то, что нужно, а
        // не всё подряд»): только ресурсы маршрута и не больше, чем колонии не хватает до LINE.STOCK_DAYS
        // суток содержания (col.lineDay). Остальное остаётся вахте — на её стройку (Colony.autoStep).
        const give = Colony.subGive(there), st = Ship.stats(tbl, ship), dayN = col.lineDay || {};
        for (const k of Object.keys(give)) {
          if (!s.keys.includes(k)) { delete give[k]; continue; }
          if (dayN[k] > 0) give[k] = Math.min(give[k], Math.max(0, dayN[k] * LINE.STOCK_DAYS - (col.stock[k] || 0) - ((ship.cargo || {})[k] || 0)));
        }
        for (const k of Object.keys(give).sort((a, b) => (RESOURCE_VALUE[b] || 0) - (RESOURCE_VALUE[a] || 0))) {
          const q = Math.min(give[k], Ship.cargoFree(tbl, ship, st) / Math.max(1e-9, Colony.volOf(k)));
          if (q <= 0) continue;
          there.stock[k] -= q; Colony.add(ship.cargo = ship.cargo || {}, k, q);
        }
      }
      r.phase = 'l-stay'; r.stayed = 0; r.next = T;
      env.placed(ship); return;
    }
    if (r.phase === 'l-stay') {                             // съём на остановке, раз в такт
      const s = L.stops[L.i], st = Ship.stats(tbl, ship);
      const surf = env.surface(s.star, s.planet);
      const a = planetAt(env, s.star, s.planet), h = planetAt(env, r.home.star, r.home.planet);
      const backT = Math.ceil(legSec(fly(ship), a.gs.id, a.p, h.gs.id, h.p) / (TICK / 1000));
      const tired = Ship.lifeTicks(tbl, ship, st) <= backT + ROUTE.LIFE_SPARE;
      let done = r.stop || tired || L.mineOn === false || r.stayed >= s.n || !hasDrill(ship) || Ship.cargoFree(tbl, ship, st) < 1 || !surf;
      if (!done && Ship.harvestReady(ship, s.star, s.planet, null, T)) {
        const W = {}; for (const k of s.keys) W[k] = 1;
        const b = bestHexAt(s.star, s.planet, surf, W, T, Ship.mineShare(ship), null);
        if (!b) done = true;
        else {
          const got = Ship.harvest(tbl, ship, b.hex, s.star, s.planet, T);
          if (got.err) done = !/гекс уже снят|шахтёры/.test(got.err);
          else { r.stayed++; Ship.refuel(ship, null); }
        }
      }
      if (done) { lineLeave(tbl, ship, T, env); env.placed(ship); return; }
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
    L.loops++; r.trips++;
    r.last = { t: T, from: L.stops.map(s => s.name).join(' → '), goods };
    lineBook(col, ship, r);
    Colony.note(col, 'Маршрут ' + shipLabel(ship) + ', круг ' + L.loops + ': ' + L.stops.map(s => s.keys.map(k => rawLabel(k) + ' ' + Math.round(goods[k] || 0)).join(', ')).join('; '));
    if (r.stop) { delete lineOf(col)[ship.id]; ship.route = null; Colony.note(col, 'Маршрут снят: ' + shipLabel(ship) + ' у колонии'); env.placed(ship); return; }
    lineLoop(tbl, ship, T, env, col);
    env.placed(ship);
  }
  // АВТОМАТ: колония просит подвоз (col.lineNeed — сырьё, которого не хватает на содержание космодрома
  // и под которое нет гекса для своей шахты, ставит Colony.autoStep). Корабль из очереди заданий
  // берёт маршрут — снабженец (роль 'sys') первым. Остановки — планеты СВОЕЙ системы с лучшим гексом
  // каждого ресурса (ресурсы с одной планеты — одна остановка); от ближней к дальней.
  // Остановки под ресурсы need: лучшая планета своей системы (или ближайшей звезды, где есть) на каждый
  // ресурс; заодно место вахты в col.lineTarget. Общая для нового маршрута и для расширения старого.
  function lineStops(ship, col, env, need, useShuttle) {
    const gal = env.galaxy(), gs = gal.stars[col.star], share = Ship.mineShare(ship);
    // Лучшее тело звезды под ресурс k: добыча лучшего гекса ÷ (секунды пути от колонии + ROUTE.STOP_SEC).
    // С 2026-12-09 — С УЧЁТОМ ДОРОГИ (пользователь: «научить корабли добывать и строить шахты на лунах»):
    // прежде выигрывал богатейший гекс системы, и луна своей планеты (лёт — секунды) проигрывала дальней
    // планете из-за пустой породы — вахт на лунах за 10 суток мира из 12 колоний не было ни одной.
    const fs = fly(ship), homeP = sysBody(generateSystem(gs), col.planet);
    const bestAt = (star, k) => {
      let best = null;
      for (const p of generateSystem(star).bodies) {
        if (!PLANET_TYPES[p.type].landable) continue;
        const surf = env.surface(star.id, p.index); if (!surf) continue;
        let v = 0; for (const h of surf.hexes) v = Math.max(v, Colony.shipOutput(h, share)[k] || 0);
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
    const far = typeof shipRole === 'function' && shipRole(ship) === 'explorer';
    const near = sysOnlyShip(ship) ? [] : nearStars(gal, gs, far).map(x => x.s);
    const at = {};
    for (const k of need) {
      const own = bestAt(gs, k);
      let b = null;
      if (own) { if (!shuttle) b = own; }
      else for (const s2 of near) if ((b = bestAt(s2, k))) break;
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
  function lineSort(env, col, stops) {
    const gal = env.galaxy(), gs = gal.stars[col.star];
    const dist = id => { const st = gal.stars[id]; return Math.hypot(st.x - gs.x, st.y - gs.y); };
    const a = s => s._a != null ? s._a : (planetAt(env, s.star, s.planet).p.a || 0);
    return stops.sort((x, y) => dist(x.star) - dist(y.star) || a(x) - a(y)).map(s => { const o = Object.assign({}, s); delete o._a; return o; });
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
  function lineJob(tbl, ship, col, env, T) {
    const short = new Set(lineShort(col));
    const busy = new Set([].concat(...Object.values(lineOf(col)).map(x => x.keys)).filter(k => !short.has(k)));
    const need = (col.lineNeed || []).filter(k => !busy.has(k));
    if (!need.length || !Ship.hasMiner(ship)) return false;
    const stops = lineSort(env, col, lineStops(ship, col, env, need, true));
    if (!stops.length) return false;
    return !lineStart(tbl, ship, col, stops, T, env);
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
      r.trips++;
      r.last = { t: T, from: r.dest.name, goods, brought: Colony.volSum(goods) };
      if (r.founded) Colony.note(col, 'Экспедиция вернулась с ' + r.dest.name);
      else Colony.note(col, 'Снабжение: привезено с ' + r.dest.name + ' ' + Math.round(mass).toLocaleString('ru') + ' т');
      // Рейс снабжения разовый — дальше корабль снова берёт задания из очереди (ждёт такт и выбирает).
      for (const k in col.jobsTaken || {}) if (col.jobsTaken[k] === ship.id) delete col.jobsTaken[k];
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
      const backTicks = Math.ceil((r.plan.tBack || 0) / (TICK / 1000));
      const tired = Ship.lifeTicks(tbl, ship, st) <= backTicks + ROUTE.LIFE_SPARE;
      // Трюм «забит», когда следующий съём целиком уже не влезает. Иначе в щель в 100 единиц корабль
      // копал бы вечно: съём кладёт 100, а 100 водорода на него же сгорают и освобождают место.
      const hex = surf && surf.hexes.find(h => h.q === r.dest.q && h.r === r.dest.r);
      const perVol = hex ? hexYield(hex, r.target, true, Ship.mineShare(ship)).vol : 0;
      const full = Ship.cargoFree(tbl, ship, st) < Math.max(1, perVol - H2());
      // Дальний рейс — домой, как только критического набрано сколько просили.
      const gotCrit = r.crit && Object.keys(r.crit).every(k => ((ship.cargo || {})[k] || 0) >= r.crit[k]);
      if (!ship.mine || tired || r.stop || r.mined >= ROUTE.MAX_TICKS || full || gotCrit) leave(ship, T);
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
    r.phase = 'idle'; r.next = T + 6 * TICK;
    ship.landed = true; ship.star = r.home.star; ship.planet = r.home.planet; ship.mine = null;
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
      const hp = sysBody(generateSystem(hs), home.planet), dp = sysBody(generateSystem(ds), r.dest.planet);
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
      if (r.phase === 'l-stay') return 'маршрут: копает на ' + L.stops[L.i].name + ' (' + r.stayed + ' из ' + L.stops[L.i].n + ')' + tail;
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

  // ---------- окружение браузера ----------
  // Поверхности не хранятся — пересоздаются из seed и кэшируются (как в heartbeat.js).
  const surfCache = {};
  function surfaceOf(star, planet) {
    const k = star + ':' + planet;
    if (surfCache[k] !== undefined) return Colony.terraSurf(surfCache[k], World.colony(star, planet));
    const gs = World.galaxy().stars[star];
    const p = gs && sysBody(generateSystem(gs), planet);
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

  // ---------- заслон на экранах системы и галактики ----------
  // Корабль в рейсе ведёт колония — вручную его не водят (ни щелчком по карте, ни скачком).
  // Пока активен такой корабль, экран показывает, где он, и предлагает колонию, снятие с рейса
  // или другой корабль флота. Рейс кончился — страница перезагружается и корабль снова в руках.
  function guard() {
    const ship = World.active();
    let el = document.getElementById('route-guard');
    if (!ship.route) { if (el) location.reload(); return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'route-guard';
      el.style.cssText = 'position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;'
        + 'background:rgba(4,6,12,.62);font:14px system-ui,sans-serif;color:#dfe6f2';
      document.body.appendChild(el);
      el.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        const s = World.active();
        if (b.dataset.g === 'colony') location.href = World.planetUrl(s.route ? s.route.home.star : s.star, s.route ? s.route.home.planet : s.planet);
        if (b.dataset.g === 'stop') { stop(s, Date.now()); World.save(); guard(); }
        if (b.dataset.g === 'pick') { const o = World.fleet().find(x => x.id === +b.dataset.id); if (o) { World.setActive(o.id); location.href = Notify.shipUrl(o); } }
      });
    }
    const others = World.fleet().filter(x => x.id !== ship.id && !x.route);
    const btn = 'style="margin:4px;padding:8px 14px;border-radius:8px;border:1px solid #3a4a66;background:#16203a;color:#dfe6f2;cursor:pointer"';
    el.innerHTML = '<div style="max-width:440px;padding:18px 20px;border-radius:12px;background:#0d1424;border:1px solid #2a3858">'
      + '<div style="font-weight:600;margin-bottom:6px">' + shipLabel(ship) + ' в авторейсе</div>'
      + '<div style="opacity:.85;margin-bottom:12px">' + status(ship, Date.now()) + '. Корабль ведёт колония — вручную им сейчас не управлять.</div>'
      + '<button data-g="colony" ' + btn + '>К колонии</button>'
      + (ship.route.stop ? '' : '<button data-g="stop" ' + btn + '>Снять с рейса</button>')
      + others.map(o => '<button data-g="pick" data-id="' + o.id + '" ' + btn + '>Взять ' + shipLabel(o) + '</button>').join('')
      + '</div>';
  }

  return { ROUTE, scan, best, estimate, start, stop, tick, tickWorld, status, guard, legSec, legFuel, hexYield, nextAt,
    startSupply, supRound, lineStart, LINE };
})();
