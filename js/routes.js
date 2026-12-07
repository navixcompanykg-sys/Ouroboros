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
  const fly = ship => shipStats(findDesign(ship.design), Ship.fuelKeyOf(ship));   // на том топливе, что в баке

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
  const sysDist = (fromP, toP) => Math.sqrt(fromP.a * fromP.a + toP.a * toP.a);
  function legSec(fs, fromStar, fromP, toStar, toP) {
    if (!(fs.accel > 0)) return Infinity;
    if (fromStar === toStar) {
      if (fromP.index === toP.index) return 0;
      return sysHop(fs, sysDist(fromP, toP)).sec;
    }
    const w = warpEstimate(fs, 'fast');
    return w.accel + w.brake + sysHop(fs, toP.a).sec;
  }
  function warpFuel(fs) { return isFinite(fs.dv) && fs.dv > 0 ? warpEstimate(fs, 'fast').fuel : 0; }
  // ТОПЛИВО НА ПЕРЕЛЁТ — доля бака. Рейс летит «Быстро»: тяга всё время, каждая секунда тяги стоит
  // burnPerCycle единиц (вместе с пассивными системами); груз удлиняет полёт — значит и расход.
  // Между звёздами — скачок (warpEstimate) плюс подход к планете.
  function legFuel(fs, fromStar, fromP, toStar, toP) {
    if (!(fs.burnPerCycle > 0) || !(fs.fuelUnits > 0)) return 0;          // реактор кормит двигатели
    const per = fs.burnPerCycle / fs.fuelUnits;
    if (fromStar === toStar) return fromP.index === toP.index ? 0 : per * sysHop(fs, sysDist(fromP, toP)).thrust;
    return warpFuel(fs) + per * sysHop(fs, toP.a).thrust;
  }

  // ---------- что даёт гекс за один съём ----------
  // Без генератора колония жжёт только водород (Colony.step: burnH2) — тритий и антиматерия для
  // цели «энергия» тогда ничего не стоят, сканер их не засчитывает.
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
  const geoOf = (hs, hp, ds, dp) => ({ hs: hs.id, hp: { index: hp.index, a: hp.a }, ds: ds.id, dp: { index: dp.index, a: dp.a } });
  function nearStars(gal, home) {
    return gal.stars.filter(s => s.id !== home.id)
      .map(s => ({ s, d: Math.hypot(s.x - home.x, s.y - home.y) }))
      .filter(x => x.d <= ROUTE.KPC)
      .sort((a, b) => a.d - b.d).slice(0, ROUTE.STARS);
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
    const hp = generateSystem(hs).planets[homeRef.planet];
    const st = Ship.stats(tbl, ship), fs = fly(ship);
    const home = { star: hs, planet: hp };
    const hc = env.colony(homeRef.star, homeRef.planet), gen = !!(hc && Colony.has(hc, 'gen'));
    if (target === 'need' && hc) { ROUTE_NEED_W = Object.assign({}, Colony.needs(hc).w); for (const k in ROUTE_EXCL) ROUTE_NEED_W[k] = Math.min(ROUTE_NEED_W[k] || 0, 0.02); }
    const out = [];
    // Путевой лист (цель 'need') — по планетам СВОЕЙ системы: между ними секунды, а скачок с грузом — часы.
    const stars = [{ s: hs, d: 0 }].concat(target === 'need' ? [] : nearStars(gal, hs));
    for (const { s, d } of stars) {
      const sys = generateSystem(s);
      for (const p of sys.planets) {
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
      for (const p of sys.planets) {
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
    const raw = Colony.needs(col).keep || {}, have = systemRaw(col.star, env), out = {};   // только содержание
    if (!Object.keys(have).length) return out;
    for (const k in raw) if (!have[k]) out[k] = raw[k];
    return out;
  }
  // Дальний рейс за критическим сырьём: лучшая планета ближних звёзд (сканер обычных целей их
  // видит), где гекс даёт хоть что-то из нужного. Нет критического или нигде его нет — null.
  // Сколько батарей вида k корабль может взять в рейс: трюм, бак (если залит этим) и излишек колонии.
  function fuelAvail(ship, col, k) {
    const T = Ship.tankOf(ship), inTank = T && T.key === k ? (typeof ship.fuel === 'number' ? ship.fuel : 1) * T.units : 0;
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
    const units = k => { const p = tryKey(k), T = shipStats(findDesign(ship.design), k); return p ? p.fuelNeed * T.fuelUnits : Infinity; };
    const k = pickFuel(ship, col, 'deep', units);
    // Не хватает ни одного топлива — заказ генератору колонии: углеводородов столько, сколько нужно
    // этому рейсу, плюс то, что колония держит себе (col.wantEnergy читает genStep).
    col.wantEnergy = k ? {} : { 2: Math.ceil(units('energy2') * 1.1) + ROUTE.FUEL_KEEP };   // +10 %: нужда растёт с грузом
    let p = k ? picks[k] : (picks.energy3 || picks.energy2 || picks.energy1 || tryKey(Ship.fuelKeyOf(ship)));
    if (!p) return null;
    // ЧИСЛО СЪЁМОВ — ПО НАИБОЛЬШЕЙ ПРИБЫЛИ, не только под нужду: перелёт к соседу стоит десятки
    // тысяч токенов топлива, и рейс «за полусотней осмирида» уходил в минус. Пробуем нужду × 1…16.
    if (k) {
      const base = Object.assign({}, ROUTE_CRIT_NEED), T = shipStats(findDesign(ship.design), k);
      for (const m of [2, 4, 8, 16]) {
        ROUTE_CRIT_NEED = {}; for (const q in base) ROUTE_CRIT_NEED[q] = base[q] * m;
        const p2 = tryKey(k);
        if (p2 && p2.profit > p.profit && fuelAvail(ship, col, k) >= p2.fuelNeed * T.fuelUnits) p = p2;
      }
      ROUTE_CRIT_NEED = base;
    }
    // В минус — только ради выживания: критическое кончится раньше, чем за CRIT_LOSS_DAYS суток.
    // Пока производства нет — его сырьё вложение, а не убыток: без производства нет буров и колонии конец.
    const N = Colony.needs(col), soon = !Colony.has(col, 'prod') || keys.some(q => ((N.days || {})[q] ?? Infinity) < ROUTE.CRIT_LOSS_DAYS);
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
    const fuelNow = typeof ship.fuel === 'number' ? ship.fuel : 1;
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
        const p = fallback(), units = shipStats(findDesign(ship.design), k).fuelUnits;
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
    let cur = typeof ship.fuel === 'number' ? ship.fuel : 1;
    // Бака не хватает — долив в полёте из батарей в трюме (их грузит prepare на дальний рейс).
    if (frac > cur) {
      const have = (ship.cargo || {})[T.key] || 0;
      const take = Math.min(have, Math.ceil((frac - cur) * T.units - 1e-9));
      if (take > 0) { ship.cargo[T.key] -= take; if (ship.cargo[T.key] <= 1e-9) delete ship.cargo[T.key]; cur += take / T.units; }
    }
    ship.fuel = Math.max(0, Math.min(1, cur - frac));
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
    const sys = generateSystem(gs), hp = sys.planets[r.home.planet], cur = sys.planets[ship.planet];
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
    for (const p of sys.planets) {
      if (p.index === cur.index || !PLANET_TYPES[p.type].landable) continue;
      if (!Ship.harvestReady(ship, gs.id, p.index, null, T)) continue;
      const surf = env.surface(gs.id, p.index); if (!surf) continue;
      const b = bestHexAt(gs.id, p.index, surf, R.w, T, Ship.mineShare(ship), R.left); if (!b || b.v <= 0) continue;
      const sec = legSec(fsL, gs.id, cur, gs.id, p), f = legFuel(fsL, gs.id, cur, gs.id, p) + legFuel(fsL, gs.id, p, gs.id, hp);
      if (!isFinite(sec) || f > (typeof ship.fuel === 'number' ? ship.fuel : 1) + 1e-9) continue;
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
  const planetOf = (env, star, idx) => generateSystem(env.galaxy().stars[star]).planets[idx];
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
      const L = legs(), units = shipStats(findDesign(ship.design), k).fuelUnits, need = (L.out + L.back) * units;
      ship.fuelKey = was;
      if (!(fuelAvail(ship, col, k) >= need)) continue;
      Ship.setFuelKey(ship, k);
      Ship.refuel(ship, col);
      const T = Ship.tankOf(ship), now = (typeof ship.fuel === 'number' ? ship.fuel : 1) * T.units;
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
  // ---------- одно событие рейса ----------
  const nextAt = s => !s.route ? Infinity : (s.route.phase === 'mine' || s.route.phase === 'wait' || s.route.phase === 'idle') ? s.route.next : s.route.until;
  function step(tbl, ship, T, env) {
    const r = ship.route;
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
      const hp = generateSystem(hs).planets[home.planet], dp = generateSystem(ds).planets[r.dest.planet];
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
    const p = gs && generateSystem(gs).planets[planet];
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
    startSupply, supRound };
})();
