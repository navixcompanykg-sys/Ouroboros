// БОЕВОЕ РЕШЕНИЕ: что кораблю выгоднее — драться, держать дистанцию или бежать (ТЗ §5.5).
// Слова пользователя 2026-12-08: три стратегии (уход от боя, преследование, сокращение дистанции для
// абордажа), три тактики преследования (держать дистанцию под максимальный свой урон / под наименьший
// получаемый / под лучшее соотношение), три режима вращения (под урон, под защиту, пропорционально).
// «Корабль должен определять что ему выгоднее бежать с поля боя или воевать. Воевать до какого то
// момента после чего бежать нанеся противнику урон. Это нужно делать просчитывая огневую мощь скорость
// и защиту свою и опонента. Если врагов несколько суммировать их огневую мощь и защиту скорость брать
// по максимальной».
//
// ЭТО ТОЛЬКО РАСЧЁТ. Боя в игре нет: ни противников, ни урона, ни манёвра. Модуль отвечает на вопрос
// «что выгоднее», а исполнять решение пока некому. Своих чисел у него НЕТ — огневая мощь, прочность,
// ускорение, дальности и спад урона берутся у shipTotals/gunAt/GUN_ANIM, то есть у того же кода, что
// считает корабль в конструкторе (docs/Уроки.md §3).
//
// Использование:
//   const me  = Combat.profile(tbl, myDesign, 2);
//   const foe = Combat.side([Combat.profile(tbl, enemyDesign, 2)]);   // несколько врагов — списком
//   const plan = Combat.decide(me, foe);   // {strategy, tactic, spin, dist, ...}
const Combat = (() => {
  const EPS = 1e-9;
  const STEPS = 160;                 // на сколько шагов делим дистанцию при переборе

  // ---------- Режимы вращения ----------
  // ДОПУЩЕНИЕ, и вот почему: орудия в конструкторе не приписаны к бортам, поэтому «сколько стволов в
  // деле» и «какой площадью подставлен» вывести не из чего. Числа ниже — заглушка той же формы, что
  // нужна настоящему расчёту: доля своих орудий в деле и доля получаемого урона. Когда появятся борта
  // (План §0г), обе доли должны считаться из раскладки орудий, а не стоять здесь.
  const SPIN = {
    attack:  { name: 'под урон',       guns: 1.00, take: 1.00 },
    defense: { name: 'под защиту',     guns: 0.50, take: 0.60 },
    balance: { name: 'пропорционально', guns: 0.75, take: 0.80 },
  };
  const SPINS = ['attack', 'defense', 'balance'];
  const TACTICS = ['damage', 'safety', 'ratio'];
  const TACTIC_NAME = { damage: 'максимум своего урона', safety: 'минимум чужого урона',
    ratio: 'лучшее соотношение' };

  // ---------- Профиль корабля: всё, что нужно бою ----------
  // Огневая мощь считается НЕ «суммой урона», а уроном в секунду: у орудий разная длительность
  // выстрела (очередь 3 с, луч 2 с, пуск ракеты мгновенный) и перезарядка вида орудия после выстрела (gunCycle).
  function profile(tbl, design, tier) {
    const st = shipTotals(tbl, design, tier);
    const guns = [];
    for (const m of designPlaced(design)) {
      if (!isGun(m.key)) continue;
      const t = m.tier > 1 ? m.tier : tier;
      const A = GUN_ANIM[m.key] || { time: 0, hits: 1 };
      guns.push({ key: m.key, tier: t, range: gunRange(m.key, t),
        // Урон за нажатие ÷ полный цикл «выстрел + перезарядка» = урон в секунду на нулевой дистанции.
        cycle: gunCycle(m.key), burst: gunBurstDamage(m.key, t) });
    }
    return {
      name: design.name, tier, st, guns,
      hp: st.durability,                       // «защита» = прочность всех модулей (§7.4.1)
      accel: st.accel,                         // «скорость» в бою — это ускорение: кто быстрее разгоняется
      radar: st.range,
      ecm: designPlaced(design).filter(m => m.key === 'ecm').reduce((s, m) => s + m.tier, 0),   // Σ уровней модулей РЭБ — для боевой силы (power)
      maxRange: guns.reduce((s, g) => Math.max(s, g.range), 0),
      minRange: guns.reduce((s, g) => Math.min(s, g.range), Infinity),
    };
  }

  // Урон в секунду на расстоянии d. Спад урона и точности — по правилам типа орудия (GUN_RULES).
  function dpsAt(p, d) {
    let dps = 0;
    for (const g of p.guns) {
      if (d > g.range) continue;
      const r = g.range > 0 ? d / g.range : 1;
      const rules = GUN_RULES[g.key] || { dmg: 'none', acc: 'none' };
      const k = falloff(rules.dmg, r) * falloff(rules.acc, r);
      dps += g.burst * k / g.cycle;
    }
    return dps;
  }

  // ---------- Сторона: один противник или несколько ----------
  // Правило пользователя: огневую мощь и защиту СУММИРУЕМ, скорость берём ПО МАКСИМАЛЬНОЙ —
  // убежать надо от самого быстрого, а бить будут все сразу.
  function side(profiles) {
    const list = [].concat(profiles);
    return {
      name: list.length === 1 ? list[0].name : list.length + ' цели',
      count: list.length,
      list,
      hp: list.reduce((s, p) => s + p.hp, 0),
      accel: list.reduce((s, p) => Math.max(s, p.accel), 0),
      maxRange: list.reduce((s, p) => Math.max(s, p.maxRange), 0),
      dpsAt: d => list.reduce((s, p) => s + dpsAt(p, d), 0),
    };
  }
  // Один корабль тоже «сторона» — чтобы дальше не разбирать два случая.
  const asSide = x => (x && x.dpsAt) ? x : side([x]);

  // ---------- ЕДИНАЯ БОЕВАЯ СИЛА (слова пользователя 2027-01-01: «нужна формула расчёта боевых сил, зависящих от огневой мощи, РЭБ, прочности и скорости»;
  // «она будет единая для всех оценок ИИ») ----------
  //   сила = √(Σ урон в секунду × Σ прочность) × (разгон ÷ A0)^SPEED_K × (1 + ECM_K × Σ уровней РЭБ)
  // Корень из «урон × прочность» (Ланчестер: кто кого успевает убить — тот же размен, что trade) — сила растёт с числом кораблей линейно: вдвое больше
  // одинаковых кораблей — вдвое сильнее. Урон — на нулевой дистанции без спада (все орудия, перезарядка), прочность — нынешняя (p.hp, у повреждённого
  // меньше), разгон — средний по стороне (строй идёт со средним), РЭБ — всех кораблей. Сторона сильнее другой в k раз — её сила больше в k раз.
  // A0, SPEED_K, ECM_K — ДОПУЩЕНИЯ. Этой формулой меряют: нападение враждебных NPC (system.js hostileStep), пиратство вольных (Npc.Free), штурм мёртвых
  // станций колониями NPC (Npc.raidStep).
  const POWER = { A0: 20, SPEED_K: 0.3, ECM_K: 0.1 };
  function power(x) {
    const L = !x ? [] : Array.isArray(x) ? x : x.list || [x];
    if (!L.length) return 0;
    let dps = 0, hp = 0, acc = 0, ecm = 0;
    for (const p of L) { for (const g of p.guns || []) dps += g.burst / Math.max(1e-6, g.cycle); hp += p.hp || 0; acc += p.accel || 0; ecm += p.ecm || 0; }
    return Math.sqrt(dps * hp) * Math.pow(Math.max(0.05, acc / L.length / POWER.A0), POWER.SPEED_K) * (1 + POWER.ECM_K * ecm);
  }
  // сила сборок по именам (гарнизон данжа, флот колонии): профиль — компоненты 1 уровня, как у остальных оценок
  const powerOf = (tbl, designs) => power(designs.map(d => typeof d === 'string' ? findDesign(d) : d).filter(Boolean).map(d => profile(tbl, d, 1)));

  // ---------- Тактика: на какой дистанции держаться ----------
  // Перебираем дистанции от нуля до самой дальней стрельбы любой из сторон и выбираем по тактике.
  function pickRange(me, foe, tactic, spin) {
    const M = asSide(me), F = asSide(foe), S = SPIN[spin] || SPIN.attack;
    const top = Math.max(M.maxRange, F.maxRange);
    let best = null;
    for (let i = 0; i <= STEPS; i++) {
      const d = top * i / STEPS;
      const my = M.dpsAt(d) * S.guns, their = F.dpsAt(d) * S.take;
      if (my <= EPS) continue;                       // дистанция, с которой я не достаю, не годится
      const score = tactic === 'damage' ? my
        : tactic === 'safety' ? -their               // минимум получаемого, но стрелять я должен
        : my / (their + EPS);                        // лучшее соотношение
      if (!best || score > best.score + EPS) best = { d, my, their, score };
    }
    // Достать не можем вовсе (безоружный корабль) — ближе всё равно не лучше: держимся вне их огня.
    if (!best) {
      const d = F.maxRange * 1.05;
      best = { d, my: 0, their: F.dpsAt(d) * S.take, score: 0 };
    }
    return best;
  }

  // ---------- Размен: кто кого успевает убить ----------
  // ttkFoe — за сколько секунд я добиваю их, ttkMe — за сколько они добивают меня.
  // edge = ttkMe / ttkFoe: больше 1 — размен в мою пользу.
  function trade(me, foe, tactic, spin) {
    const M = asSide(me), F = asSide(foe);
    const at = pickRange(M, F, tactic, spin);
    const ttkFoe = at.my > EPS ? F.hp / at.my : Infinity;
    const ttkMe = at.their > EPS ? M.hp / at.their : Infinity;
    const edge = ttkMe === Infinity ? Infinity : ttkMe / (ttkFoe || EPS);
    return { tactic, spin, dist: at.d, myDps: at.my, foeDps: at.their, ttkFoe, ttkMe, edge };
  }

  // Полная решётка «тактика × вращение» — её же печатает tools/combat.js.
  function matrix(me, foe) {
    const out = [];
    for (const t of TACTICS) for (const s of SPINS) out.push(trade(me, foe, t, s));
    return out;
  }

  // ---------- Решение: драться, драться до поры или бежать ----------
  // 1. Берём лучший размен из решётки.
  // 2. Размен мой (edge ≥ 1) — преследование: держим дистанцию выбранной тактики.
  // 3. Размен чужой, но я разгоняюсь быстрее — уход от боя: оторвусь.
  // 4. Размен чужой и уйти не могу — дерусь до конца: бежать некуда.
  // 5. Размен чужой, уйти могу, но не сразу — «воевать до какого-то момента, после чего бежать»:
  //    считаем, сколько секунд нужно, чтобы выйти из их дальности, и уходим, оставив себе этот запас
  //    прочности (ДОПУЩЕНИЕ по форме расчёта: настоящего манёвра в игре ещё нет).
  function decide(me, foe, opts) {
    const o = opts || {};
    const M = asSide(me), F = asSide(foe);
    const grid = matrix(M, F);
    const best = grid.reduce((a, b) => (b.edge > a.edge ? b : a));
    const faster = M.accel > F.accel;
    // Сколько секунд идти из дистанции боя до края их дальности с превосходством в ускорении.
    const da = M.accel - F.accel;
    const gap = Math.max(0, F.maxRange - best.dist);
    const breakT = da > 0 ? Math.sqrt(2 * gap / da) : Infinity;
    // Какую долю прочности нужно сохранить, чтобы пережить этот отрыв под их огнём.
    const keep = best.foeDps > EPS && isFinite(breakT)
      ? Math.min(1, best.foeDps * breakT / Math.max(EPS, M.hp)) : 0;

    let strategy, why;
    // Стрелять нечем — выбора нет: уходим, чем бы ни кончилось. Без этой ветки безоружный корабль
    // попадал в «дерусь до конца» просто потому, что он ещё и медленнее.
    if (M.maxRange <= 0 || M.dpsAt(0) <= EPS) {
      return { strategy: 'flee', why: 'стрелять нечем — ухожу', faster,
        tactic: best.tactic, spin: best.spin, dist: F.maxRange * 1.05,
        myDps: 0, foeDps: F.dpsAt(F.maxRange * 1.05), ttkMe: best.ttkMe, ttkFoe: Infinity, edge: 0,
        breakT, keepHp: keep, board: boardRun(M, F), grid };
    }
    if (o.board) {
      strategy = 'board';
      why = 'приказ на абордаж: идём на сближение';
    } else if (best.edge >= 1) {
      strategy = 'chase';
      why = `размен мой: добиваю за ${fmt(best.ttkFoe)} с, меня бьют ${fmt(best.ttkMe)} с`;
    } else if (!faster) {
      strategy = 'fight';
      why = 'размен чужой, но оторваться нечем — дерусь до конца';
    } else if (keep >= 1) {
      strategy = 'flee';
      why = 'размен чужой, под их огнём отрыв не пережить — ухожу сразу';
    } else {
      strategy = 'fight-flee';
      why = `размен чужой, но я быстрее: дерусь и ухожу, оставив ${Math.round(keep * 100)} % прочности ` +
        `на отрыв (${fmt(breakT)} с)`;
    }
    return {
      strategy, why, faster,
      tactic: best.tactic, spin: best.spin, dist: best.dist,
      myDps: best.myDps, foeDps: best.foeDps, ttkMe: best.ttkMe, ttkFoe: best.ttkFoe, edge: best.edge,
      breakT, keepHp: keep,
      // Абордаж — это сокращение дистанции до нуля: сколько секунд идти и сколько словишь по дороге.
      board: boardRun(M, F),
      grid,
    };
  }

  // Сближение для абордажа: время хода до нуля и урон, полученный по дороге (на половине пути —
  // средняя плотность огня; ДОПУЩЕНИЕ, точный интеграл без манёвра всё равно не считается).
  function boardRun(me, foe) {
    const M = asSide(me), F = asSide(foe);
    const d0 = F.maxRange;
    const a = Math.max(EPS, M.accel);
    const t = Math.sqrt(2 * d0 / a);
    const taken = F.dpsAt(d0 / 2) * t;
    return { from: d0, time: t, taken, survive: taken < M.hp };
  }

  const fmt = x => !isFinite(x) ? '∞' : x >= 100 ? Math.round(x) : Math.round(x * 10) / 10;

  // ---------- Запрет посадки и ухода из системы после попадания (ТЗ §5.5) ----------
  // Правило пользователя: 5 секунд после урона ОТ ОРУДИЙ корабль не садится на планету и не покидает
  // систему. Хранится одно число — время последнего попадания (`ship.hitT`, игровые секунды того
  // экрана, где идёт бой). Второго места с этим числом не заводить: спрашивать только через lockLeft.
  const hit = (ship, t) => { if (ship) ship.hitT = t; return ship; };
  const lockLeft = (ship, t) => {
    if (!ship || ship.hitT == null) return 0;
    return Math.max(0, COMBAT_LOCK_T - (t - ship.hitT));
  };
  const locked = (ship, t) => lockLeft(ship, t) > 0;

  return { power, powerOf, POWER, SPIN, SPINS, TACTICS, TACTIC_NAME, profile, dpsAt, side, pickRange, trade, matrix,
    hit, lockLeft, locked,
    decide, boardRun };
})();
