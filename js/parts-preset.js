// Таблица компонентов — СОБРАНА АВТОМАТОМ из tools/parts-balance.js, правки сюда бессмысленны.
// Числа влияния и сжигания топлива — из таблицы пользователя; список мест — настройка по
// умолчанию из ТЗ. Состав, массы, цены, прочность и орудия сюда НЕ входят: они в ТЗ (data.js).
// Это только НАЧАЛЬНОЕ заполнение: всё правится на странице компонентов.
const PARTS_PRESET = {
 "v": 4,
 "params": [
  {
   "key": "mass",
   "name": "Масса",
   "unit": "т",
   "role": "mass"
  },
  {
   "key": "dur",
   "name": "Прочность",
   "unit": "",
   "role": "dur"
  },
  {
   "key": "heat",
   "name": "Термостойкость",
   "unit": "",
   "role": "heat"
  },
  {
   "key": "rad",
   "name": "Радиозащита",
   "unit": "",
   "role": "rad"
  },
  {
   "key": "thrust",
   "name": "Тяга",
   "unit": "",
   "role": "thrust"
  },
  {
   "key": "turn",
   "name": "Угол поворота",
   "unit": "°/с",
   "role": "turn"
  },
  {
   "key": "enPassive",
   "name": "Пассивное потребление",
   "unit": "в секунду",
   "role": "enPassive"
  },
  {
   "key": "enActive",
   "name": "Активное потребление",
   "unit": "в секунду",
   "role": "enActive"
  },
  {
   "key": "enGen",
   "name": "Выработка энергии",
   "unit": "в секунду",
   "role": "enGen"
  },
  {
   "key": "durRegen",
   "name": "Восстановление прочности",
   "unit": "за цикл",
   "role": "repair"
  },
  {
   "key": "capSolid",
   "name": "Грузовая ёмкость твёрдое",
   "unit": "ед.",
   "role": "cap"
  },
  {
   "key": "capGas",
   "name": "Грузовая ёмкость газовая",
   "unit": "ед.",
   "role": "cap"
  },
  {
   "key": "capEnergy",
   "name": "Ёмкость аккумулятора",
   "unit": "ед.",
   "role": "enCap"
  },
  {
   "key": "lifeSup",
   "name": "Запас жизнеобеспечения",
   "unit": "циклов",
   "role": "life"
  },
  {
   "key": "dmgPhys",
   "name": "Урон физический",
   "unit": "",
   "role": "dmg"
  },
  {
   "key": "dmgRad",
   "name": "Урон радиоактивный",
   "unit": "",
   "role": "dmg"
  },
  {
   "key": "dmgHeat",
   "name": "Урон тепловой",
   "unit": "",
   "role": "dmg"
  },
  {
   "key": "fireRange",
   "name": "Дальность стрельбы",
   "unit": "ед.",
   "role": "fire"
  },
  {
   "key": "radar",
   "name": "Дальность радара",
   "unit": "ед.",
   "role": "range"
  },
  {
   "key": "ecmPower",
   "name": "Мощность РЭБ воздействия",
   "unit": "",
   "role": "ecm"
  },
  {
   "key": "ecmFreq",
   "name": "РЭБ частот",
   "unit": ""
  },
  {
   "key": "ecmDef",
   "name": "РЭБ защита",
   "unit": "",
   "role": "ecmDef"
  },
  {
   "key": "overheat",
   "name": "Перегрев",
   "unit": ""
  },
  {
   "key": "cooldown",
   "name": "Остывание",
   "unit": ""
  }
 ],
 "seeded": [
  "mass",
  "dur",
  "heat",
  "rad",
  "thrust",
  "turn",
  "enPassive",
  "enActive",
  "enGen",
  "durRegen",
  "capSolid",
  "capGas",
  "capEnergy",
  "lifeSup",
  "dmgPhys",
  "dmgRad",
  "dmgHeat",
  "fireRange",
  "radar",
  "ecmPower",
  "ecmFreq",
  "ecmDef",
  "overheat",
  "cooldown"
 ],
 "slots": {
  "engine": [
   "mass",
   "dur",
   "heat",
   "rad",
   "thrust",
   "turn",
   "enActive",
   "capEnergy",
   null,
   null
  ],
  "generator": [
   "mass",
   "dur",
   "heat",
   "rad",
   "capEnergy",
   null,
   null,
   null,
   null,
   null
  ],
  "reactor_atomic": [
   "mass",
   "dur",
   "heat",
   "rad",
   "enGen",
   "capEnergy",
   "overheat",
   null,
   null,
   null
  ],
  "battery": [
   "mass",
   "dur",
   "heat",
   "rad",
   "capEnergy",
   null,
   null,
   null,
   null,
   null
  ],
  "gun_kinetic": [
   "mass",
   "dur",
   "heat",
   "rad",
   "dmgPhys",
   "fireRange",
   "enActive",
   "overheat",
   null,
   null
  ],
  "gun_energy": [
   "mass",
   "dur",
   "heat",
   "rad",
   "dmgHeat",
   "fireRange",
   "enActive",
   "overheat",
   null,
   null
  ],
  "gun_missile": [
   "mass",
   "dur",
   "heat",
   "rad",
   "dmgPhys",
   "fireRange",
   "enActive",
   "overheat",
   null,
   null
  ],
  "ecm": [
   "mass",
   "dur",
   "heat",
   "rad",
   "ecmPower",
   "ecmDef",
   "ecmFreq",
   "enPassive",
   null,
   null
  ],
  "radar": [
   "mass",
   "dur",
   "heat",
   "rad",
   "radar",
   "ecmDef",
   "enPassive",
   null,
   null,
   null
  ],
  "shield": [
   "mass",
   "dur",
   "heat",
   "rad",
   "capEnergy",
   "enActive",
   null,
   null,
   null,
   null
  ],
  "armor": [
   "mass",
   "dur",
   "heat",
   "rad",
   null,
   null,
   null,
   null,
   null,
   null
  ],
  "life_support": [
   "mass",
   "dur",
   "heat",
   "rad",
   "lifeSup",
   "enPassive",
   null,
   null,
   null,
   null
  ],
  "colonist": [
   "mass",
   "dur",
   "heat",
   "rad",
   "capSolid",
   "enPassive",
   null,
   null,
   null,
   null
  ],
  "miner": [
   "mass",
   "dur",
   "heat",
   "rad",
   "enActive",
   "capSolid",
   null,
   null,
   null,
   null
  ],
  "repair": [
   "mass",
   "dur",
   "heat",
   "rad",
   "durRegen",
   "enActive",
   null,
   null,
   null,
   null
  ],
  "cargo": [
   "mass",
   "dur",
   "heat",
   "rad",
   "capSolid",
   "capGas",
   null,
   null,
   null,
   null
  ],
  "hangar": [
   "mass",
   "dur",
   "heat",
   "rad",
   "capSolid",
   "enPassive",
   null,
   null,
   null,
   null
  ],
  "teleport": [
   "mass",
   "dur",
   "heat",
   "rad",
   "enActive",
   null,
   null,
   null,
   null,
   null
  ]
 },
 "inf": {
  "energy": {
   "mass": [
    3,
    4,
    10
   ],
   "dur": [
    0,
    0,
    0
   ],
   "heat": [
    0,
    0,
    0
   ],
   "rad": [
    0,
    0,
    0
   ],
   "thrust": [
    0,
    0,
    300
   ],
   "turn": [
    0,
    0,
    4
   ],
   "enPassive": [
    0,
    0,
    0
   ],
   "enActive": [
    0,
    0,
    0
   ],
   "enGen": [
    0,
    0,
    500
   ],
   "durRegen": [
    0,
    0,
    0
   ],
   "capSolid": [
    0,
    0,
    0
   ],
   "capGas": [
    0,
    0,
    0
   ],
   "capEnergy": [
    100,
    200,
    300
   ],
   "lifeSup": [
    0,
    0,
    0
   ],
   "dmgPhys": [
    null,
    null,
    null
   ],
   "dmgRad": [
    null,
    null,
    null
   ],
   "dmgHeat": [
    null,
    null,
    null
   ],
   "fireRange": [
    null,
    null,
    null
   ],
   "radar": [
    0,
    0,
    400
   ],
   "ecmPower": [
    0,
    0,
    200
   ],
   "ecmFreq": [
    0,
    0,
    1
   ],
   "ecmDef": [
    0,
    0,
    100
   ],
   "overheat": [
    0,
    0,
    10
   ],
   "cooldown": [
    0,
    0,
    0
   ]
  },
  "food": {
   "mass": [
    5,
    7,
    9
   ],
   "dur": [
    0,
    0,
    2
   ],
   "heat": [
    0,
    0,
    3
   ],
   "rad": [
    0,
    0,
    5
   ],
   "thrust": [
    0,
    0,
    0
   ],
   "turn": [
    0,
    0,
    0
   ],
   "enPassive": [
    0,
    0,
    0
   ],
   "enActive": [
    0,
    0,
    0
   ],
   "enGen": [
    0,
    0,
    0
   ],
   "durRegen": [
    0,
    0,
    0
   ],
   "capSolid": [
    0,
    0,
    0
   ],
   "capGas": [
    0,
    0,
    0
   ],
   "capEnergy": [
    0,
    0,
    0
   ],
   "lifeSup": [
    2,
    3,
    5
   ],
   "dmgPhys": [
    null,
    null,
    null
   ],
   "dmgRad": [
    null,
    null,
    null
   ],
   "dmgHeat": [
    null,
    null,
    null
   ],
   "fireRange": [
    null,
    null,
    null
   ],
   "radar": [
    0,
    0,
    0
   ],
   "ecmPower": [
    0,
    0,
    0
   ],
   "ecmFreq": [
    0,
    0,
    0
   ],
   "ecmDef": [
    0,
    0,
    0
   ],
   "overheat": [
    0,
    0,
    0
   ],
   "cooldown": [
    2,
    3,
    5
   ]
  },
  "struct": {
   "mass": [
    10,
    12,
    16
   ],
   "dur": [
    3,
    2,
    5
   ],
   "heat": [
    2,
    1,
    3
   ],
   "rad": [
    1,
    3,
    2
   ],
   "thrust": [
    100,
    200,
    300
   ],
   "turn": [
    2,
    2,
    2
   ],
   "enPassive": [
    0,
    0,
    0
   ],
   "enActive": [
    0,
    0,
    0
   ],
   "enGen": [
    10,
    20,
    30
   ],
   "durRegen": [
    1,
    2,
    3
   ],
   "capSolid": [
    1000,
    1500,
    2000
   ],
   "capGas": [
    100,
    150,
    200
   ],
   "capEnergy": [
    200,
    300,
    500
   ],
   "lifeSup": [
    1,
    1,
    1
   ],
   "dmgPhys": [
    null,
    null,
    null
   ],
   "dmgRad": [
    null,
    null,
    null
   ],
   "dmgHeat": [
    null,
    null,
    null
   ],
   "fireRange": [
    null,
    null,
    null
   ],
   "radar": [
    20,
    30,
    50
   ],
   "ecmPower": [
    0,
    0,
    0
   ],
   "ecmFreq": [
    0,
    0,
    0
   ],
   "ecmDef": [
    20,
    30,
    50
   ],
   "overheat": [
    1,
    2,
    3
   ],
   "cooldown": [
    1,
    1,
    2
   ]
  },
  "compute": {
   "mass": [
    5,
    15,
    12
   ],
   "dur": [
    0,
    1,
    3
   ],
   "heat": [
    1,
    0,
    0
   ],
   "rad": [
    0,
    0,
    2
   ],
   "thrust": [
    100,
    300,
    800
   ],
   "turn": [
    2,
    3,
    5
   ],
   "enPassive": [
    6,
    4,
    2
   ],
   "enActive": [
    12,
    8,
    4
   ],
   "enGen": [
    4,
    20,
    100
   ],
   "durRegen": [
    2,
    3,
    5
   ],
   "capSolid": [
    0,
    0,
    0
   ],
   "capGas": [
    0,
    0,
    0
   ],
   "capEnergy": [
    100,
    200,
    300
   ],
   "lifeSup": [
    1,
    2,
    3
   ],
   "dmgPhys": [
    null,
    null,
    null
   ],
   "dmgRad": [
    null,
    null,
    null
   ],
   "dmgHeat": [
    null,
    null,
    null
   ],
   "fireRange": [
    null,
    null,
    null
   ],
   "radar": [
    300,
    600,
    1200
   ],
   "ecmPower": [
    150,
    300,
    600
   ],
   "ecmFreq": [
    1,
    2,
    3
   ],
   "ecmDef": [
    60,
    120,
    240
   ],
   "overheat": [
    2,
    3,
    5
   ],
   "cooldown": [
    0,
    0,
    0
   ]
  },
  "equip": {
   "mass": [
    5,
    7,
    9
   ],
   "dur": [
    0,
    0,
    2
   ],
   "heat": [
    0,
    0,
    3
   ],
   "rad": [
    0,
    0,
    5
   ],
   "thrust": [
    50,
    100,
    200
   ],
   "turn": [
    1,
    1,
    2
   ],
   "enPassive": [
    8,
    3,
    1
   ],
   "enActive": [
    24,
    9,
    3
   ],
   "enGen": [
    20,
    30,
    50
   ],
   "durRegen": [
    20,
    30,
    50
   ],
   "capSolid": [
    0,
    0,
    0
   ],
   "capGas": [
    0,
    0,
    0
   ],
   "capEnergy": [
    100,
    200,
    300
   ],
   "lifeSup": [
    2,
    3,
    5
   ],
   "dmgPhys": [
    null,
    null,
    null
   ],
   "dmgRad": [
    null,
    null,
    null
   ],
   "dmgHeat": [
    null,
    null,
    null
   ],
   "fireRange": [
    null,
    null,
    null
   ],
   "radar": [
    0,
    0,
    0
   ],
   "ecmPower": [
    20,
    30,
    50
   ],
   "ecmFreq": [
    0,
    0,
    0
   ],
   "ecmDef": [
    0,
    0,
    0
   ],
   "overheat": [
    0,
    0,
    0
   ],
   "cooldown": [
    2,
    3,
    5
   ]
  },
  "weapon": {
   "mass": [
    10,
    12,
    16
   ],
   "dur": [
    3,
    2,
    5
   ],
   "heat": [
    2,
    1,
    3
   ],
   "rad": [
    1,
    3,
    2
   ],
   "thrust": [
    0,
    0,
    0
   ],
   "turn": [
    0,
    0,
    0
   ],
   "enPassive": [
    0,
    0,
    0
   ],
   "enActive": [
    0,
    0,
    0
   ],
   "enGen": [
    0,
    0,
    0
   ],
   "durRegen": [
    0,
    0,
    0
   ],
   "capSolid": [
    0,
    0,
    0
   ],
   "capGas": [
    0,
    0,
    0
   ],
   "capEnergy": [
    0,
    0,
    0
   ],
   "lifeSup": [
    0,
    0,
    0
   ],
   "dmgPhys": [
    null,
    null,
    null
   ],
   "dmgRad": [
    null,
    null,
    null
   ],
   "dmgHeat": [
    null,
    null,
    null
   ],
   "fireRange": [
    null,
    null,
    null
   ],
   "radar": [
    0,
    0,
    0
   ],
   "ecmPower": [
    0,
    0,
    0
   ],
   "ecmFreq": [
    0,
    0,
    0
   ],
   "ecmDef": [
    0,
    0,
    0
   ],
   "overheat": [
    1,
    2,
    3
   ],
   "cooldown": [
    0,
    0,
    0
   ]
  }
 },
 "comp": {
  "engine": {
   "struct": 9,
   "equip": 5,
   "compute": 2
  },
  "generator": {
   "struct": 5,
   "equip": 7,
   "compute": 1,
   "energy": 2
  },
  "reactor_atomic": {
   "struct": 120,
   "equip": 102,
   "compute": 50,
   "energy": 50
  },
  "battery": {
   "energy": 12,
   "struct": 3,
   "equip": 2
  },
  "gun_kinetic": {
   "weapon": 10,
   "struct": 6,
   "equip": 3,
   "compute": 1
  },
  "gun_energy": {
   "weapon": 4,
   "compute": 3,
   "equip": 4,
   "energy": 4,
   "struct": 3
  },
  "gun_missile": {
   "weapon": 12,
   "compute": 3,
   "struct": 4,
   "equip": 1
  },
  "ecm": {
   "compute": 8,
   "equip": 4,
   "struct": 2
  },
  "radar": {
   "compute": 6,
   "equip": 5,
   "struct": 3
  },
  "shield": {
   "energy": 7,
   "compute": 3,
   "equip": 4,
   "struct": 2
  },
  "armor": {
   "struct": 20,
   "weapon": 12,
   "equip": 7,
   "compute": 3
  },
  "life_support": {
   "food": 7,
   "equip": 5,
   "struct": 5,
   "compute": 1
  },
  "colonist": {
   "food": 10,
   "equip": 4,
   "struct": 6,
   "compute": 1
  },
  "miner": {
   "struct": 7,
   "equip": 7,
   "compute": 1
  },
  "repair": {
   "equip": 8,
   "struct": 3,
   "compute": 2
  },
  "cargo": {
   "struct": 20,
   "equip": 1
  },
  "hangar": {
   "struct": 14,
   "equip": 4,
   "compute": 1
  },
  "teleport": {
   "struct": 95,
   "equip": 42,
   "compute": 25,
   "energy": 5
  }
 },
 "fuel": [
  200,
  500,
  1300
 ],
 "build": "2026-12-06 14:23"
};
