// config.js — базовая конфигурация проекта (TASK 01–02).
// Единая точка настроек движка. Игровые системы читают значения отсюда,
// а не хранят собственные магические числа.

export const CONFIG = Object.freeze({
  app: Object.freeze({
    title: 'FOOTBALL SZN',
    stageLabel: 'Этапы 1–5 выполнены · TASK 01–20 — готово',
  }),

  renderer: Object.freeze({
    antialias: true,
    maxPixelRatio: 2,
    shadowMapSize: 2048,
  }),

  scene: Object.freeze({
    background: 0x07060c,
    fogColor: 0x07060c,
    fogNear: 38,
    fogFar: 110,
  }),

  // Камера. Режимы:
  // - 'broadcast' (TASK 02): статичная телесойная точка сбоку, показывает поле;
  // - 'follow' (TASK 05+): следование за управляемым футболистом — добавится позже;
  // - 'orbit': технический облёт из TASK 01 (пригодится меню/повторам).
  camera: Object.freeze({
    fov: 52,
    near: 0.1,
    far: 260,
    // TASK 05: 'follow' — следящая камера за управляемым футболистом
    // (broadcast-плечо с южной стороны). 'orbit' и 'broadcast' сохранены.
    mode: 'follow',
    // Скорость плавного следования (экспоненциальное сглаживание, зависит от dt).
    followLambda: 3.2,
    broadcast: Object.freeze({
      offset: Object.freeze({ x: 0, y: 15.5, z: 23.5 }),
      lookAtOffset: Object.freeze({ x: 0, y: 0, z: 0 }),
      // Лёгкий «живой» дрейф точки обзора, чтобы сцена не выглядела мёртвой.
      driftAmplitude: 2.2,
      driftSpeed: 0.12,
    }),
    follow: Object.freeze({
      // Цель в камере — чуть выше земли, чтобы футболист был в центре вертикали кадра
      lookAtOffset: Object.freeze({ x: 0, y: 0.7, z: 0 }),
    }),
    orbit: Object.freeze({
      // Крупный план футболиста (рост ~1,82 м) — витрина TASK 03/04.
      offset: Object.freeze({ x: 0, y: 1.9, z: 4.4 }),
      lookAtOffset: Object.freeze({ x: 0, y: 0.95, z: 0 }),
      orbitSpeed: 0.35,
    }),
  }),

  loop: Object.freeze({
    // Предельный deltaTime: защищает физику от больших скачков после сворачивания вкладки.
    maxDeltaSeconds: 0.05,
  }),

  colors: Object.freeze({
    neonPink: 0xff2e88,
    neonPurple: 0x8b5cff,
    neonCyan: 0x22d3ee,
    grassA: '#237a3a',
    grassB: '#2b8a46',
    apron: 0x171126,
    outerGround: 0x0b0916,
  }),

  // Поле для матча 5×5 (TASK 02; размер увеличен 40×26 → 56×36 — больше
  // пространства для ведения, длинных передач и контратак). Единицы — метры.
  // Координаты: X — длина (ворота на ±length/2), Z — ширина, Y — вверх, земля — y=0.
  // Эти же размеры в TASK 06 лягут в основу коллайдеров Rapier (единый источник правды).
  pitch: Object.freeze({
    length: 56,
    width: 36,
    lineWidth: 0.15,
    lineColor: 0xf5f2ff,
    apronMargin: 4,
    centerCircleRadius: 5.5,
    penaltyBoxDepth: 10,
    penaltyBoxWidth: 18,
    goalAreaDepth: 3.6,
    goalAreaWidth: 10,
    penaltySpotDistance: 7,
    cornerRadius: 1,
    grassStripeCount: 10,
    goalWidth: 6,
    goalHeight: 2.2,
    goalDepth: 1.4,
    postRadius: 0.09,
  }),

  stadium: Object.freeze({
    boardHeight: 0.85,
    boardOffset: 0.15, // борды стоят прямо по линиям поля: внутренняя грань — на линии
    boardPhysicsHeight: 8, // апгрейд: невидимые физические стены выше бордов (мяч не улетает)
    boardSegmentLength: 8,
    standOffset: 5.4, // трибуны за бордами
    floodlightHeight: 9,
  }),

  // Внешность главного героя (TASK 03). Эти же параметры переиспользуют
  // остальные футболисты команд в TASK 11 с разными цветами и номерами.
  player: Object.freeze({
    height: 1.82,
    number: 10,
    name: 'Hero',
    kit: Object.freeze({
      shirt: '#ff2e88',
      shirtAccent: '#22d3ee',
      shorts: '#f5f2ff',
      socks: '#ff2e88',
    }),
    skin: '#e8b08a',
    hair: '#2b1c12',
    boots: '#191324',
    bootAccent: '#22d3ee',
  }),

  // Движение футболиста (TASK 05): скорости в м/с, реакции — коэффициенты damp().
  movement: Object.freeze({
    runSpeed: 4.3,
    sprintSpeed: 6.9,
    accelerationLambda: 5.5,
    brakeLambda: 8.5,
    turnRate: 9,
    boundsMargin: 0.45,
  }),

  // Пас (TASK 08): скорость передачи от дистанции, пас в пространство, кулдаун.
  pass: Object.freeze({
    baseSpeed: 9,
    speedPerMeter: 0.35,
    minSpeed: 8,
    maxSpeed: 16,
    spaceDistance: 7,
    cooldown: 0.5,
    maxAimAngle: 1.3,
    curlMax: 5, // закрутка паса от бокового прицела, рад/с вокруг Y (кривизна Магнуса)
  }),

  // Удар по воротам (TASK 09): сила от дистанции, баллистика в заданную высоту,
  // разброс угла/высоты (растёт с дистанцией и на спринте), задержка замаха
  // под анимацию shoot (контакт ноги с мячом ~strikeDelay).
  shot: Object.freeze({
    basePower: 12,
    powerPerMeter: 0.35,
    minPower: 13,
    maxPower: 26,
    aimHeight: 0.95,
    aimOffsetMax: 2.35,
    heightSpread: 0.55,
    spreadBase: 0.012,
    spreadPerMeter: 0.0012,
    sprintSpreadPenalty: 0.035,
    cooldown: 0.8,
    strikeDelay: 0.16,
    looseRadius: 1.8,
    curlMax: 6, // закрутка удара от бокового прицела (W/S в угол загибает мяч), рад/с
  }),

  // Базовый ИИ неуправляемых футболистов (TASK 12; расширится в TASK 13–15):
  // якорь командным сдвигом за мячом, перехват ближайшим полевым игроком,
  // базовая позиция вратаря. Атакующие/оборонительные решения — позже.
  ai: Object.freeze({
    arriveDistance: 0.35,
    sprintDistance: 6,
    ballShiftX: 0.18,
    ballShiftMaxX: 4.5, // апгрейд: блок выше следует за мячом — команда меньше прижата
    ballShiftZ: 0.25,
    ballShiftMaxZ: 2.5,
    chaseRadius: 9,
    chaseSprintDistance: 3.5,
    ballFriction: 0.55, // трение качения мяча — для прогноза перехвата (апгрейд-2)
    interceptSpeed: 5.5, // расчётная скорость бега к точке перехвата, м/с
    interceptMaxTime: 1.4, // дальше мяч не прогнозируем, мкс времени полёта

    carryAdvance: 2,
    // Атакующий ИИ (TASK 13): решения носителя и поддержка
    shootRange: 13,
    decisionInterval: 1.2,
    pressureRadius: 3.5,
    passMinAdvance: 1.5,
    passLaneClearance: 1.6,
    passOpenness: 2.8,
    attackFrontDepth: 4,
    supportAdvance: Object.freeze({ def: 1, mid: 4, fwd: 7 }),
    supportLateral: Object.freeze([-4.5, 4.5, -2.5, 2.5]),
    // Защитный ИИ (TASK 14)
    pressRadius: 10,
    coverDepth: 3,
    defensiveDrop: 1.8,
    markRadius: 8,
    markGoalSideOffset: 1.5,
    gkStepOut: 1.5,
    gkMaxStepOut: 3,
    gkCloseRange: 12,
    gkBallZFactor: 0.55,
    gkMaxZ: 2.2,
    // Апгрейд: реакция носителя на прессинг, финты, джокеинг защитника
    reactionPressureRadius: 2.4, // ближе соперник — скорее решение пас/удар
    reactionInterval: 0.35, // эффективный интервал решений под давлением (с)
    feintTriggerDistance: 2.4, // соперник ближе — возможен финт носителя
    feintLateral: 1.5, // боковое смещение цели на финте (м)
    feintDuration: 0.35, // с
    feintCooldown: 2.5, // с между финтами
    feintChance: 0.5, // шанс финта при срабатывании проверки
    jockeyStandOff: 1.15, // дистанция джокеинга от носителя к своим воротам (м)
    jockeyEngageDistance: 3.5, // ближе — джокеинг вместо бега в мяч
    lungeDistance: 2.1, // ближе — резкий выпад в мяч (подход к отбору)
    // Апгрейд-3: ИИ-отборы/подкаты — когда и с какой вероятностью пробовать
    tackleRangeStanding: 1.5,
    tackleRangeSlide: 2.6,
    tackleStandingChance: 0.35,
    tackleSlideChance: 0.5,
    tackleStandingCd: 2.2,
    tackleSlideCd: 4.5,
    tackleStandingRetry: 0.7,
    tackleSlideRetry: 1.2,
    // Апгрейд-4: ложный удар, радуга, рулетка
    fakeShotChance: 0.45, // соперник вплотную к носителю в радиусе удара — шанс ложного замаха
    fakeShotRange: 1.6,
    rainbowChance: 0.01, // покадровая проверка — шанс малый, иначе скилл каждый кадр
    rainbowRange: 1.35,
    rainbowMaxSpeed: 3.5,
    rouletteChance: 0.004,
    rouletteRange: 1.6,
    skillCd: 3.5, // общий кулдаун радуги/рулетки ИИ, с
    tackleSlideCarrierSpeed: 3.2, // подкат уместен против быстрого носителя
    // Апгрейд-2: роли в решениях носителя, забегания, первое решение, подход к защитнику
    roleShootRangeMul: Object.freeze({ fwd: 1.3, mid: 1, def: 0.65, gk: 0.8 }),
    rolePassOpennessMul: Object.freeze({ fwd: 0.85, mid: 1, def: 1.2, gk: 1.1 }),
    shotBlockLane: 0.75, // защитник ближе этой дистанции к линии удара — удар перекрыт
    shotBlockMinDist: 7, // вплотную к воротам бьём в любом случае
    finalThirdRange: 10, // носитель ближе к воротам — дальний форвард уходит в глубину
    depthRunX: 2.2, // забегание: отступ от линии ворот, м
    depthRunZ: 2.8, // забегание: позиция у дальней штанги, м от центра
    gainDecisionDelay: 0.12, // первое решение после подбора мяча, с
  }),

  // Отборы и подкаты (апгрейд-3): стоя — близко и надёжнее; подкат — дальше
  // и рискованнее (промах = игрок на земле). У человека: без мяча E — отбор
  // стоя, Space — подкат; у ИИ намерения ставит PlayerAI.
  tackle: Object.freeze({
    standingRange: 1.5, // отбор стоя: дистанция от отбирающего до мяча, м
    standingCooldown: 0.7,
    standingBase: 0.52, // базовая вероятность успеха (модификаторы — в tackleController)
    slideRange: 2.6, // подкат: дистанция старта подката, м
    slideCooldown: 2.2,
    slideBase: 0.45,
    slideDownTime: 0.9, // промах подкатом — игрок на земле, с
    carrierStumbleTime: 0.45, // носитель после подката спотыкается, с
    pokeSpeed: 6.5, // мяч после успешного подката уходит по инерции, м/с
  }),

  // Вратарь (TASK 15): позиционирование, реакция на удар, бросок и ловля.
  goalkeeper: Object.freeze({
    arriveDistance: 0.18,
    stepOutBase: 1.2,
    stepOutMax: 3.4,
    closeRange: 16,
    ballZFactorFar: 0.55,
    ballZFactorClose: 0.9,
    maxZ: 2.4,
    saveZoneMargin: 1.1,
    goalWidth: 6,
    goalHeight: 2.2,
    minShotSpeedX: 5,
    diveTriggerTime: 0.5,
    diveLateralThreshold: 1.5,
    diveCooldown: 1.4,
    catchRadius: 1.35,
    catchMaxSpeed: 12.5,
    catchCooldown: 1.2,
    claimBoxDepth: 3.5, // выход на свободный мяч: глубина штрафной от линии ворот, м
    claimBoxHalfWidth: 5,
    claimMaxBallSpeed: 2.5, // только относительно медленный свободный мяч
    claimMaxDistance: 3.2, // и только если вратарь рядом
    claimMargin: 1.2, // и ближайший — с запасом от соперника, м
    distributeHoldTime: 0.6, // после ловли вратарь держит мяч так долго, затем вынос
    distributePower: 17, // вынос вперёд: Δv, м/с
    distributeLift: 3, // вертикальная составляющая выноса
    reactSprintDistance: 1.2,
    positionSprintDistance: 3.5,
  }),

  // Ведение мяча (TASK 07; модель v5 «приклеенный»): мяч приклеен спереди
  // игрока — каждый кадр владения его скорость равна скорости самой точки
  // перед ним (упреждение по переносу и дуге разворота) плюс коррекция к ней
  // (плечо spotBase + spotPerSpeed·скорость,
  // кап spotMax): на точке ошибка ноль, мяч едет ровно спереди. Отпустить
  // мяч можно только пасом/ударом/отбором. Точка не выходит за борды
  // и отодвигается от соперников.
  dribbling: Object.freeze({
    acquireRadius: 1.55,
    loseRadius: 2.0,
    loseGraceTime: 0.4, // мяч за радиусом потери меньше этого — владение живо
    acquireMaxSpeed: 6.5,
    loseSpeed: 10.5,
    spotBase: 0.66, // плечо точки ведения на месте, м (вне контакта с капсулой игрока 0.60 м)
    spotPerSpeed: 0.1, // рост плеча со скоростью игрока, м на (м/с)
    spotMax: 1.25,
    avoidRadius: 0.9, // точка приклеивания не ближе этого к центру соперника, м
    glueGain: 10, // коррекция скорости мяча к точке, 1/с
    glueMaxCorr: 6, // потолок корректирующей скорости, м/с
    closeGripRadius: 0.95, // вплотную у тела мяч цепляется даже вскользь (быстрый пас у ноги)
    closeGripSpeed: 14, // потолок скорости липкого контакта вплотную, м/с
    glueFeedforward: 1, // базовая скорость мяча = скорость самой точки (перенос + дуга разворота): мяч не отстаёт на поворотах
    glueFeedforwardMax: 12, // потолок скорости упреждения точки, м/с
    spotSmooth: 0, // 0 = плечо точки мгновенно за скоростью игрока
    spotTurnRate: 0, // 0 = направление точки мгновенно за facing (иначе мяч отставал на развороте)
    spotTurnStillFactor: 0, // не используется при spotTurnRate=0
    boardSpotX: 26.8, // полполя (28) минус 1.2: точка ведения не выходит за зону — мяч тянет в поле
    boardSpotZ: 16.8, // полширины (18) минус 1.2
  }),

  // Радуга (R): сбор 0.20 с (подошва катит мяч назад), флик в баллистику
  // через голову соперника (апекс выше капсулы 1.72 м + радиус мяча) в точку
  // за соперником; носитель уходит рывком вокруг соперника к приземлению.
  rainbow: Object.freeze({
    gatherTime: 0.2, // фаза сбора до контакта флика (синхронна с анимацией), с
    gatherRollSpeed: 1.6, // скорость отката мяча назад под подошву при сборе, м/с
    apexHeight: 2.15, // высота апекса мяча над полем, м (голова соперника ~1.72 м)
    landBeyondOpponent: 1.7, // точка приземления за соперником по ходу, м
    landSideOffset: 0.5, // боковой сдвиг точки приземления в сторону ухода, м
    exitDashTime: 0.5, // рывок вокруг соперника после флика, с
    exitDashDelay: 0.18, // пауза приземления с флика до рывка, с: мяч уходит вверх, носитель не сносит его капсулой
  }),

  // Мяч (TASK 06, Rapier; физика v2): масса ~0,33 кг (плотность 4.5),
  // сопротивление воздуха квадратичное, качение — постоянное замедление,
  // закрутка (curl паса/удара) даёт кривизну полёта через эффект Магнуса.
  ball: Object.freeze({
    radius: 0.26,
    restitution: 0.62,
    gravity: -9.81,
    density: 4.5,
    friction: 0.9,
    linearDamping: 0.04,
    angularDamping: 0.3,
    airDrag: 0.006, // квадратичное сопротивление воздуха: a = -k*|v|*v
    rollingDecel: 2.4, // замедление качения у земли, м/с²
    magnus: 0.03, // ускорение Магнуса: a = magnus * (ω × v)
    spawnX: 1.6,
  }),

  // Матч (TASK 17): длительность — игровые секунды на табло.
  // Часы идут в Kickoff/InPlay/Goal/Restart и останавливаются на паузе
  // и после финального свистка (логика — matchClock.js + main.js).
  match: Object.freeze({
    durationSeconds: 120,
  }),
});
