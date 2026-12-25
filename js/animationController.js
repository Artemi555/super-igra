// animationController.js — процедурные анимации футболиста (TASK 04).
//
// Модель из playerModel.js — собственная low-poly, скелетных клипов у неё нет,
// поэтому анимации строятся кодом: поза каждого сустава вычисляется из фазы
// цикла (Run/Sprint — бег с противофазой рук и ног, Idle — дыхание и стойка,
// Stop — гашение движения, Turn — поворот на 180° с шагом).
//
// Ключевое свойство: все переходы между состояниями идут через блендинг
// (snapshot текущей позы -> целевая поза за blendDuration), поэтому
// резких переключений нет, а скорость не зависит от FPS (фаза += dt / period).
//
// Модуль не зависит от Three.js: он пишет только rotation.x/y/z и position.y
// пивотов, поэтому тестируется в Node на фейковых суставах (tests/task04.test.mjs).
// В TASK 05 сюда же подключится setSpeed() от реального движения по полю.

/** Суставы, входящие в позу (без root: yaw корня ведёт только Turn). */
export const POSE_JOINTS = [
  'hips', 'torso', 'head',
  'shoulderL', 'elbowL', 'shoulderR', 'elbowR',
  'hipL', 'kneeL', 'ankleL', 'hipR', 'kneeR', 'ankleR',
];

/** Параметры состояний. period — секунды за полный цикл шага. */
export const ANIMATION_STATES = Object.freeze({
  idle: Object.freeze({ period: 2.6, blend: 0.3 }),
  run: Object.freeze({ period: 0.74, blend: 0.28, strideLength: 2.6 }),
  sprint: Object.freeze({ period: 0.56, blend: 0.28, strideLength: 3.6 }),
  stop: Object.freeze({ duration: 0.6, blend: 0.5 }),
  turn: Object.freeze({ duration: 0.8, blend: 0.18 }),
  shoot: Object.freeze({ duration: 0.62, blend: 0.05 }), // TASK 09
  dive: Object.freeze({ duration: 0.7, blend: 0.06 }), // TASK 15: бросок вратаря
  feint: Object.freeze({ duration: 0.55, blend: 0.07 }), // финт/ложный удар (апгрейд-4, переработан в апгрейде-5)
  rainbow: Object.freeze({ duration: 0.6, blend: 0.06 }), // радуга через соперника
  roulette: Object.freeze({ duration: 0.62, blend: 0.06 }), // марсельская рулетка: разворот 360°
  tackle: Object.freeze({ duration: 0.55, blend: 0.06 }), // отбор стоя: выпад ногой в мяч (апгрейд-5)
  slide: Object.freeze({ duration: 0.85, blend: 0.05 }), // подкат: скольжение по земле; duration задаёт main по исходу
  stumble: Object.freeze({ duration: 0.5, blend: 0.07 }), // спотыкание носителя после подката
});

const RUN_PARAMS = Object.freeze({
  swing: 0.78,       // амплитуда маха бедра, рад
  kneeAmp: 1.15,     // сгибание колена в фазе переноса
  armSwing: 0.62,    // амплитуда маха рук
  armSpread: 0.14,   // отведение рук в стороны
  elbowBase: 0.95,   // базовое сгибание локтя (предплечье вперёд)
  torsoLean: 0.14,   // наклон корпуса вперёд
  twist: 0.13,       // скручивание торс/таз
  bob: 0.032,        // вертикальное колебание таза
});

const SPRINT_PARAMS = Object.freeze({
  swing: 1.02,
  kneeAmp: 1.5,
  armSwing: 0.85,
  armSpread: 0.18,
  elbowBase: 1.25,
  torsoLean: 0.26,
  twist: 0.16,
  bob: 0.05,
});

function smoothstep(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

function easeInOutCubic(t) {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/** Огибающая канала корня по ключевым точкам [прогресс, значение] (плавные переходы). */
function envKeys(progress, keys) {
  const x = Math.min(1, Math.max(0, progress));
  if (x <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, v0] = keys[i];
    const [t1, v1] = keys[i + 1];
    if (x >= t0 && x <= t1) {
      return v0 + (v1 - v0) * smoothstep((x - t0) / Math.max(1e-6, t1 - t0));
    }
  }
  return keys[keys.length - 1][1];
}

/** Базовая стойка: ноги чуть расставлены, руки слегка отведены, локти присогнуты. */
function basePose(baseHipsY) {
  return {
    hips: { x: 0, y: 0, z: 0.02 },
    torso: { x: 0.02, y: 0, z: 0 },
    head: { x: 0, y: 0, z: 0 },
    shoulderL: { x: 0, y: 0, z: 0.1 },
    elbowL: { x: -0.28, y: 0, z: 0 },
    shoulderR: { x: 0, y: 0, z: -0.1 },
    elbowR: { x: -0.28, y: 0, z: 0 },
    hipL: { x: 0, y: 0, z: 0.045 },
    kneeL: { x: 0.1, y: 0, z: 0 },
    ankleL: { x: -0.06, y: 0, z: 0 },
    hipR: { x: 0, y: 0, z: -0.045 },
    kneeR: { x: 0.1, y: 0, z: 0 },
    ankleR: { x: -0.06, y: 0, z: 0 },
    hipsY: baseHipsY,
  };
}

function clonePose(pose) {
  const copy = {};
  for (const name of POSE_JOINTS) copy[name] = { ...pose[name] };
  copy.hipsY = pose.hipsY;
  return copy;
}

function lerpPose(a, b, t) {
  const result = {};
  for (const name of POSE_JOINTS) {
    result[name] = {
      x: a[name].x + (b[name].x - a[name].x) * t,
      y: a[name].y + (b[name].y - a[name].y) * t,
      z: a[name].z + (b[name].z - a[name].z) * t,
    };
  }
  result.hipsY = a.hipsY + (b.hipsY - a.hipsY) * t;
  return result;
}

/** Покой: дыхание, лёгкий перенос веса, медленный взгляд по сторонам. */
function sampleIdle(baseY, time) {
  const pose = basePose(baseY);
  const breath = Math.sin((2 * Math.PI * time) / ANIMATION_STATES.idle.period);
  pose.torso.x += 0.012 * breath;
  pose.shoulderL.z += 0.018 * breath;
  pose.shoulderR.z -= 0.018 * breath;
  pose.elbowL.x -= 0.05 * breath;
  pose.elbowR.x -= 0.05 * breath;
  pose.head.y = 0.1 * Math.sin((2 * Math.PI * time) / 9 + 1);
  pose.head.x = 0.03 * Math.sin((2 * Math.PI * time) / 5.3);
  pose.hips.z = 0.015 * Math.sin((2 * Math.PI * time) / 3.4);
  pose.hipsY = baseY + 0.005 * breath;
  return pose;
}

/** Беговой цикл: ноги в противофазе, колено сгибается в переносе, руки против ног. */
function sampleRunCycle(baseY, phase, p) {
  const pose = basePose(baseY);
  const w = 2 * Math.PI * phase;
  const s = Math.sin(w);

  pose.hipL.x = p.swing * s;
  pose.hipR.x = -p.swing * s;

  // Колено максимально согнуто в середине фазы переноса (p≈0.55),
  // выпрямлено в опорной фазе и при отталкивании.
  const kneeBend = (ph) => Math.pow(Math.max(0, Math.cos(ph - Math.PI * 1.1)), 1.6);
  pose.kneeL.x = 0.08 + p.kneeAmp * kneeBend(w);
  pose.kneeR.x = 0.08 + p.kneeAmp * kneeBend(w + Math.PI);

  // Голеностоп компенсирует суммарный наклон голени, чтобы бутс в переносе
  // не цеплял землю носком, в опоре оставался плоским, а при отталкивании
  // (своя нога сзади, sin(w)>0) — доворачивался носком вниз.
  const ankleCompensation = (hipX, kneeX, sinPhase) =>
    -(hipX + kneeX) * 0.85 + 0.35 * Math.pow(Math.max(0, sinPhase), 2) - 0.03;
  pose.ankleL.x = ankleCompensation(pose.hipL.x, pose.kneeL.x, s);
  pose.ankleR.x = ankleCompensation(pose.hipR.x, pose.kneeR.x, -s);

  pose.shoulderL.x = -p.armSwing * s; // левая рука против левой ноги
  pose.shoulderR.x = p.armSwing * s;
  pose.shoulderL.z = p.armSpread;
  pose.shoulderR.z = -p.armSpread;
  pose.elbowL.x = -(p.elbowBase + 0.22 * Math.sin(w + Math.PI));
  pose.elbowR.x = -(p.elbowBase + 0.22 * s);

  pose.torso.x = p.torsoLean;
  pose.torso.y = p.twist * s;
  pose.hips.y = -p.twist * 0.8 * s;
  pose.hips.z = 0.04 * Math.cos(w);
  pose.head.x = -p.torsoLean * 0.55; // голова компенсирует наклон корпуса
  pose.head.y = -p.twist * 0.5 * s;

  // Таз ниже всего в момент касания/отталкивания (ноги в максимально широком шаге,
  // вертикальная проекция ноги короче), выше — в фазе вертикальной опорной ноги.
  // Так бутс опорной ноги не уходит под землю.
  pose.hipsY = baseY - p.bob * (0.5 - 0.5 * Math.cos(2 * w));
  return pose;
}

/** Стоп: поза покоя + затухающий наклон вперёд от инерции. */
function sampleStop(baseY, time) {
  const pose = sampleIdle(baseY, time);
  const decay = Math.exp(-3 * time);
  pose.torso.x += 0.12 * decay;
  pose.shoulderL.x += 0.3 * decay;
  pose.shoulderR.x += 0.3 * decay;
  return pose;
}

/** Поворот на месте: подшагивание и разворот корпуса (yaw корня ведёт update). */
function sampleTurn(baseY, progress) {
  const pose = basePose(baseY);
  const step = Math.sin(progress * Math.PI * 4);
  pose.hipL.x = 0.3 * step;
  pose.hipR.x = -0.3 * step;
  pose.kneeL.x = 0.15 + 0.35 * Math.max(0, Math.sin(progress * Math.PI * 4));
  pose.kneeR.x = 0.15 + 0.35 * Math.max(0, Math.sin(progress * Math.PI * 4 + Math.PI));
  pose.shoulderL.z = 0.38; // руки шире — баланс
  pose.shoulderR.z = -0.38;
  pose.elbowL.x = -0.5;
  pose.elbowR.x = -0.5;
  pose.torso.y = 0.25 * Math.sin(progress * Math.PI * 2);
  pose.hipsY = baseY + 0.012 * Math.abs(Math.sin(progress * Math.PI * 4));
  return pose;
}

/**
 * Удар (TASK 09): замах (правая нога назад, 0–0.16 с) -> контакт (~0.16 с,
 * ShotController в этот момент задаёт мячу скорость) -> сопровождение
 * (нога выпрямлена вперёд вверх, корпус развёрнут) -> восстановление к 0.6 с.
 * Знаки: модель смотрит в +Z, мах ноги вперёд = отрицательный rotation.x
 * (как в беговом цикле: положительный x — нога сзади). Левая нога опорная:
 * колено присогнуто, голеностоп компенсирует, чтобы бутс стоял плоско.
 */
function sampleShoot(baseY, time) {
  const planted = (pose) => {
    pose.hipL.x = 0.05;
    pose.kneeL.x = 0.2;
    pose.ankleL.x = -(pose.hipL.x + pose.kneeL.x) * 0.85 - 0.03;
    return pose;
  };
  const key = (mutator) => planted(mutator(basePose(baseY)));

  const windup = key((p) => {
    p.hipsY = baseY - 0.02;
    p.hipR.x = 0.55; p.kneeR.x = 0.95; p.ankleR.x = -0.6; // пятка вверх за спину
    p.torso.x = 0.12; p.torso.y = 0.28;
    p.hips.y = 0.12;
    p.shoulderL.x = -0.2; p.shoulderR.x = 0.25;
    p.shoulderL.z = 0.5; p.shoulderR.z = -0.5;
    p.elbowL.x = -0.6; p.elbowR.x = -0.6;
    p.head.x = 0.3; p.head.y = -0.25; // взгляд в мяч
    return p;
  });
  const contact = key((p) => {
    p.hipsY = baseY - 0.005;
    p.hipR.x = -0.35; p.kneeR.x = 0.5; p.ankleR.x = -0.15; // нога проходит мяч, колено ещё согнуто
    p.torso.x = 0.2; p.torso.y = -0.1;
    p.shoulderL.x = 0.4; p.shoulderR.x = -0.3;
    p.shoulderL.z = 0.4; p.shoulderR.z = -0.4;
    p.elbowL.x = -0.9; p.elbowR.x = -0.5;
    p.head.x = 0.15; p.head.y = -0.1;
    return p;
  });
  const follow = key((p) => {
    p.hipsY = baseY + 0.01;
    p.hipR.x = -1.05; p.kneeR.x = 0.12; p.ankleR.x = 0.55; // выпрямленная нога вперёд вверх
    p.torso.x = -0.1; p.torso.y = -0.38;
    p.hips.y = -0.18;
    p.shoulderL.x = -0.55; p.shoulderR.x = 0.45;
    p.shoulderL.z = 0.35; p.shoulderR.z = -0.35;
    p.elbowL.x = -0.5; p.elbowR.x = -0.8;
    p.head.x = -0.05; p.head.y = -0.2; // взгляд на ворота
    return p;
  });
  const recovery = key((p) => {
    p.hipsY = baseY - 0.008;
    p.hipR.x = -0.2; p.kneeR.x = 0.3; p.ankleR.x = -0.1;
    p.torso.x = 0.06; p.torso.y = 0.05;
    p.shoulderL.z = 0.22; p.shoulderR.z = -0.22;
    p.elbowL.x = -0.5; p.elbowR.x = -0.5;
    p.head.x = 0.05; p.head.y = 0;
    return p;
  });

  const keys = [[0, windup], [0.07, windup], [0.16, contact], [0.32, follow], [0.62, recovery]];
  const t = Math.min(Math.max(time, 0), 0.62);
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, p0] = keys[i];
    const [t1, p1] = keys[i + 1];
    if (t >= t0 && t <= t1) {
      return lerpPose(p0, p1, smoothstep((t - t0) / (t1 - t0)));
    }
  }
  return recovery;
}

/**
 * Бросок вратаря (TASK 15): присед -> натянутые руки вверх в сторону броска
 * (наклон всего корпуса вокруг точки опоры ведёт update через rotation.z корня)
 * -> приземление -> восстановление. direction: ±1 — знак наклона корпуса.
 */
function sampleDive(baseY, time, direction = 1) {
  const key = (mutator) => mutator(basePose(baseY));

  const launch = key((p) => {
    p.hipsY = baseY - 0.02;
    p.hipL.x = 0.18; p.kneeL.x = 0.5; p.ankleL.x = -0.35;
    p.hipR.x = 0.18; p.kneeR.x = 0.5; p.ankleR.x = -0.35;
    p.torso.x = 0.18; p.torso.z = direction * 0.06;
    p.shoulderL.z = 0.3; p.shoulderR.z = -0.3;
    p.elbowL.x = -0.4; p.elbowR.x = -0.4;
    p.head.x = 0.12;
    return p;
  });
  const stretch = key((p) => {
    p.hipsY = baseY + 0.18; // подъём таза компенсирует наклон корпуса вокруг опоры
    // Нога со стороны броска (нижняя) поджата, чтобы бутса не уходила под землю при наклоне
    if (direction > 0) {
      p.hipL.x = 0.28; p.kneeL.x = 0.55; p.ankleL.x = -0.2;
      p.hipR.x = 0.42; p.kneeR.x = 1.15; p.ankleR.x = -0.55;
    } else {
      p.hipR.x = 0.28; p.kneeR.x = 0.55; p.ankleR.x = -0.2;
      p.hipL.x = 0.42; p.kneeL.x = 1.15; p.ankleL.x = -0.55;
    }
    p.torso.x = 0.04; p.torso.z = direction * 0.3;
    p.hips.z = direction * 0.08;
    p.shoulderL.z = 2.5; p.shoulderR.z = -2.5; // руки натянуты вверх к мячу
    p.elbowL.x = -0.15; p.elbowR.x = -0.15;
    p.head.x = -0.04; p.head.z = direction * 0.18;
    return p;
  });
  const land = key((p) => {
    p.hipsY = baseY + 0.08;
    if (direction > 0) {
      p.hipL.x = 0.2; p.kneeL.x = 0.5; p.ankleL.x = -0.28;
      p.hipR.x = 0.34; p.kneeR.x = 1.1; p.ankleR.x = -0.5;
    } else {
      p.hipR.x = 0.2; p.kneeR.x = 0.5; p.ankleR.x = -0.28;
      p.hipL.x = 0.34; p.kneeL.x = 1.1; p.ankleL.x = -0.5;
    }
    p.torso.x = 0.16; p.torso.z = direction * 0.22;
    p.shoulderL.z = 2.0; p.shoulderR.z = -2.0;
    p.elbowL.x = -0.5; p.elbowR.x = -0.5;
    p.head.x = 0.08;
    return p;
  });
  const recovery = key((p) => {
    p.hipsY = baseY - 0.02;
    p.hipL.x = 0.06; p.kneeL.x = 0.22; p.ankleL.x = -0.2;
    p.hipR.x = 0.06; p.kneeR.x = 0.22; p.ankleR.x = -0.2;
    p.torso.x = 0.06; p.torso.z = direction * 0.05;
    p.shoulderL.z = 0.25; p.shoulderR.z = -0.25;
    p.elbowL.x = -0.5; p.elbowR.x = -0.5;
    p.head.x = 0.05;
    return p;
  });

  const keys = [[0, launch], [0.18, stretch], [0.45, land], [0.7, recovery]];
  const t = Math.min(Math.max(time, 0), 0.7);
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, p0] = keys[i];
    const [t1, p1] = keys[i + 1];
    if (t >= t0 && t <= t1) {
      return lerpPose(p0, p1, smoothstep((t - t0) / (t1 - t0)));
    }
  }
  return recovery;
}

/**
 * Финт (переработан): продаём ложное направление — присед, крен корпусом
 * и взглядом в сторону увода, опорная нога выставлена туда же; затем резкий
 * уход: корпус открывается в сторону выхода, вышагивающая нога уходит вперёд,
 * вторая сильно отталкивает сзади, руки пампят как на старте спринта.
 * fake=true (ложный удар): вместо шага нога уходит в настоящий замах как для
 * удара (пик на «dip»), затем резко ставится у мяча, а тело уходит вбок.
 * direction: +1 — выход вправо от взгляда игрока (крен корня ведёт update).
 */
function sampleFeint(baseY, time, direction = 1, fake = false) {
  const d = direction < 0 ? -1 : 1;
  const key = (mutator) => mutator(basePose(baseY));
  const exitLeg = d > 0 ? 'R' : 'L';
  const fakeLeg = d > 0 ? 'L' : 'R';
  const out = (side) => (side === 'L' ? 1 : -1);
  const leg = (p, name, x, knee, ankle, z = 0) => {
    p[`hip${name}`].x = x; p[`hip${name}`].z = z;
    p[`knee${name}`].x = knee; p[`ankle${name}`].x = ankle;
  };
  const arm = (p, name, x, z, elbow) => {
    p[`shoulder${name}`].x = x; p[`shoulder${name}`].z = z; p[`elbow${name}`].x = elbow;
  };

  const plant = key((p) => {
    p.hipsY = baseY - 0.07;
    leg(p, fakeLeg, -0.25, 0.5, -0.32, out(fakeLeg) * 0.22); // нога выставлена в ложную сторону
    leg(p, exitLeg, 0.18, 0.52, -0.3, out(exitLeg) * 0.05);  // толчковая загружена
    p.torso.x = 0.3; p.torso.y = d * 0.3; p.hips.y = -d * 0.1;
    arm(p, fakeLeg, -0.4, out(fakeLeg) * 0.4, -0.7);
    arm(p, exitLeg, 0.5, out(exitLeg) * 0.4, -0.7);
    p.head.x = 0.3; p.head.y = d * 0.45; // голова смотрит в ложную сторону — продаём финт
    if (fake) { // нога в замахе — как настоящий удар
      leg(p, 'R', 0.55, 0.95, -0.6);
      p.torso.y = 0.28; p.hips.y = 0.12;
    }
    return p;
  });
  const dip = key((p) => {
    p.hipsY = baseY - 0.1;
    leg(p, fakeLeg, -0.42, 0.55, -0.35, out(fakeLeg) * 0.3);
    leg(p, exitLeg, 0.26, 0.6, -0.28, out(exitLeg) * 0.08);
    p.torso.x = 0.34; p.torso.y = d * 0.38; p.hips.y = -d * 0.14;
    arm(p, fakeLeg, -0.55, out(fakeLeg) * 0.5, -0.75);
    arm(p, exitLeg, 0.65, out(exitLeg) * 0.5, -0.75);
    p.head.x = 0.34; p.head.y = d * 0.55; // взгляд максимально в обманку
    if (fake) { // пик замаха
      leg(p, 'R', 0.72, 1.08, -0.7);
      p.torso.y = 0.34;
    }
    return p;
  });
  const explode = key((p) => {
    p.hipsY = baseY - 0.03;
    leg(p, exitLeg, -0.62, 0.18, 0.25, out(exitLeg) * 0.28); // вышагивает в сторону выхода
    leg(p, fakeLeg, 0.48, 0.42, -0.32, out(fakeLeg) * 0.06); // толчковая отталкивает сзади
    p.torso.x = 0.34; p.torso.y = -d * 0.42; p.hips.y = d * 0.18; p.hips.z = d * 0.05;
    arm(p, exitLeg, -0.8, out(exitLeg) * 0.35, -1.0); // руки пампят как на старте
    arm(p, fakeLeg, 0.65, out(fakeLeg) * 0.45, -0.6);
    p.head.x = 0.12; p.head.y = -d * 0.4; // голова резко — уже в выход
    if (fake) leg(p, 'R', -0.05, 0.25, -0.1, -0.05); // замаховая нога резко ставится у мяча
    return p;
  });
  const stride = key((p) => {
    p.hipsY = baseY - 0.01;
    leg(p, exitLeg, -0.15, 0.45, -0.2, out(exitLeg) * 0.12);
    leg(p, fakeLeg, -0.3, 0.7, -0.3, out(fakeLeg) * 0.1);
    p.torso.x = 0.24; p.torso.y = -d * 0.18; p.hips.y = d * 0.08;
    arm(p, exitLeg, 0.3, out(exitLeg) * 0.3, -0.7);
    arm(p, fakeLeg, -0.5, out(fakeLeg) * 0.35, -0.9);
    p.head.x = 0.1; p.head.y = -d * 0.2;
    if (fake) leg(p, 'R', 0.3, 0.4, -0.2);
    return p;
  });
  const recovery = key((p) => {
    p.hipsY = baseY - 0.01;
    leg(p, exitLeg, -0.08, 0.25, -0.12, out(exitLeg) * 0.08);
    leg(p, fakeLeg, 0.04, 0.2, -0.1, out(fakeLeg) * 0.06);
    p.torso.x = 0.1; p.torso.y = -d * 0.05;
    arm(p, 'L', 0.05, 0.25, -0.55);
    arm(p, 'R', -0.05, -0.25, -0.55);
    p.head.x = 0.08; p.head.y = 0;
    return p;
  });

  const keys = [[0, plant], [0.1, dip], [0.22, explode], [0.38, stride], [0.55, recovery]];
  const t = Math.min(Math.max(time, 0), 0.55);
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, p0] = keys[i];
    const [t1, p1] = keys[i + 1];
    if (t >= t0 && t <= t1) {
      return lerpPose(p0, p1, smoothstep((t - t0) / (t1 - t0)));
    }
  }
  return recovery;
}

/**
 * Радуга (переработана): опорная нога стоит, флик-нога подошвой волочит
 * мяч назад себе за спину (сбор), затем резкий флик пяткой вверх через мяч:
 * подскок, корпус прогибается назад, руки взлетают для равновесия и
 * разворачивают тело к выходу, нога идёт за мячом follow-through,
 * приземление с амортизацией и первые шаги из манёвра. Контакт флика —
 * ключ 0.20 с: физика мяча в main стартует ровно в этот момент.
 * direction -1 зеркалит роли ног (флик левой) и разворот корпуса.
 */
function sampleRainbow(baseY, time, direction = 1) {
  const d = direction < 0 ? -1 : 1;
  const key = (mutator) => mutator(basePose(baseY));

  const gather = key((p) => {
    p.hipsY = baseY - 0.07;
    p.hipL.x = 0.08; p.kneeL.x = 0.38; p.ankleL.x = -0.26; // опорная присогнута
    p.hipR.x = 0.72; p.kneeR.x = 0.55; p.ankleR.x = -0.55;  // подошва за спину, мяч катится назад
    p.torso.x = 0.38; p.torso.y = 0.2;
    p.shoulderL.z = 0.5; p.shoulderR.z = -0.5;
    p.elbowL.x = -0.7; p.elbowR.x = -0.7;
    p.head.x = 0.46; // взгляд в мяч у ног
    return p;
  });
  const flick = key((p) => {
    p.hipsY = baseY + 0.16; // подскок при перебросе
    p.hipL.x = 0.34; p.kneeL.x = 0.55; p.ankleL.x = -0.32;   // опорная отталкивается
    p.hipR.x = -1.02; p.kneeR.x = 0.18; p.ankleR.x = -0.68;  // резкий флик вверх вперёд, пятка выносит мяч
    p.torso.x = -0.3; p.torso.y = -0.26;                     // прогиб назад
    p.shoulderL.x = -0.8; p.shoulderL.z = 0.95;
    p.shoulderR.x = 0.65; p.shoulderR.z = -0.95;
    p.elbowL.x = -0.3; p.elbowR.x = -0.3;
    p.head.x = -0.22; // голова вверх — за летящим мячом
    return p;
  });
  const follow = key((p) => {
    p.hipsY = baseY + 0.04;
    p.hipL.x = -0.12; p.kneeL.x = 0.55; p.ankleL.x = -0.25;
    p.hipR.x = -0.55; p.kneeR.x = 0.5; p.ankleR.x = -0.4;   // follow-through за мячом
    p.torso.x = -0.08; p.torso.y = -0.18;
    p.shoulderL.x = -0.45; p.shoulderL.z = 0.75;
    p.shoulderR.x = 0.35; p.shoulderR.z = -0.75;
    p.elbowL.x = -0.45; p.elbowR.x = -0.45;
    p.head.x = -0.1;
    return p;
  });
  const land = key((p) => {
    p.hipsY = baseY - 0.08;
    p.hipL.x = -0.2; p.kneeL.x = 0.55; p.ankleL.x = -0.28;
    p.hipR.x = -0.3; p.kneeR.x = 0.7; p.ankleR.x = -0.28; // приземление с амортизацией
    p.torso.x = 0.22; p.torso.y = -0.08;
    p.shoulderL.x = 0.35; p.shoulderL.z = 0.45;
    p.shoulderR.x = -0.45; p.shoulderR.z = -0.45;
    p.elbowL.x = -0.85; p.elbowR.x = -0.85;
    p.head.x = 0.16;
    return p;
  });
  const recovery = key((p) => {
    p.hipsY = baseY - 0.01;
    p.hipL.x = 0.04; p.kneeL.x = 0.22; p.ankleL.x = -0.14;
    p.hipR.x = 0.18; p.kneeR.x = 0.32; p.ankleR.x = -0.16; // правая уходит назад в шаге
    p.torso.x = 0.1;
    p.shoulderL.z = 0.28; p.shoulderR.z = -0.28;
    p.elbowL.x = -0.6; p.elbowR.x = -0.6;
    p.head.x = 0.06;
    return p;
  });

  const keys = [[0, gather], [0.2, flick], [0.34, follow], [0.48, land], [0.6, recovery]];
  const t = Math.min(Math.max(time, 0), 0.6);
  let pose = recovery;
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, p0] = keys[i];
    const [t1, p1] = keys[i + 1];
    if (t >= t0 && t <= t1) {
      pose = lerpPose(p0, p1, smoothstep((t - t0) / (t1 - t0)));
      break;
    }
  }
  if (d < 0) {
    // Зеркало: роли ног/рук меняются, развороты корпуса — с обратным знаком.
    for (const part of ['hip', 'knee', 'ankle', 'shoulder', 'elbow']) {
      const tmp = pose[`${part}L`];
      pose[`${part}L`] = pose[`${part}R`];
      pose[`${part}R`] = tmp;
    }
    pose.torso.y = -pose.torso.y;
    pose.head.y = -pose.head.y;
    pose.hips.y = -pose.hips.y;
  }
  return pose;
}

/**
 * Марсельская рулетка (переработана): присед с закручиванием корпуса против
 * вращения, мяч прикрыт корпусом от соперника; опорная нога — пяточка,
 * вторая крюком поджата за ней и ведёт мяч вокруг; голова заранее смотрит
 * на выход; в конце — вышагивание из разворота в спринт. Разворот на 360°
 * ведёт update через rotation.y корня.
 */
function sampleRoulette(baseY, time, direction = 1) {
  const d = direction < 0 ? -1 : 1;
  const key = (mutator) => mutator(basePose(baseY));

  const crouch = key((p) => {
    p.hipsY = baseY - 0.11;
    p.hipL.x = -0.05; p.kneeL.x = 0.62; p.ankleL.x = -0.38; p.hipL.z = 0.08; // опорная-пяточка
    p.hipR.x = 0.42; p.kneeR.x = 0.95; p.ankleR.x = -0.3; p.hipR.z = -0.22;   // крюк поджат, мяч под пяткой
    p.torso.x = 0.34; p.torso.y = d * 0.42; p.hips.y = -d * 0.14;
    p.shoulderL.x = -0.5; p.shoulderL.z = 0.55; p.elbowL.x = -1.1;
    p.shoulderR.x = 0.3; p.shoulderR.z = -0.5; p.elbowR.x = -1.0;
    p.head.x = 0.22; p.head.y = -d * 0.55; // взгляд через плечо — уже на выходе
    return p;
  });
  const midSpin = key((p) => {
    p.hipsY = baseY - 0.05;
    p.hipL.x = -0.38; p.kneeL.x = 0.3; p.ankleL.x = -0.1; p.hipL.z = 0.05;
    p.hipR.x = 0.3; p.kneeR.x = 1.05; p.ankleR.x = -0.35; p.hipR.z = -0.12;
    p.torso.x = 0.2; p.torso.y = -d * 0.32;
    p.shoulderL.x = -0.2; p.shoulderL.z = 0.7; p.elbowL.x = -0.7;
    p.shoulderR.x = 0.15; p.shoulderR.z = -0.7; p.elbowR.x = -0.7;
    p.head.x = 0.12; p.head.y = -d * 0.3;
    return p;
  });
  const exit = key((p) => {
    p.hipsY = baseY - 0.03;
    p.hipL.x = -0.72; p.kneeL.x = 0.38; p.ankleL.x = 0.1; p.hipL.z = 0.04;
    p.hipR.x = 0.34; p.kneeR.x = 0.55; p.ankleR.x = -0.25;
    p.torso.x = 0.26; p.torso.y = d * 0.12;
    p.shoulderL.x = -0.7; p.shoulderL.z = 0.4; p.elbowL.x = -0.95;
    p.shoulderR.x = 0.6; p.shoulderR.z = -0.4; p.elbowR.x = -0.6;
    p.head.x = 0.1; p.head.y = -d * 0.12;
    return p;
  });
  const recovery = key((p) => {
    p.hipsY = baseY - 0.01;
    p.hipL.x = -0.1; p.kneeL.x = 0.3; p.ankleL.x = -0.15;
    p.hipR.x = 0.08; p.kneeR.x = 0.22; p.ankleR.x = -0.12;
    p.torso.x = 0.1;
    p.shoulderL.z = 0.3; p.shoulderR.z = -0.3;
    p.elbowL.x = -0.55; p.elbowR.x = -0.55;
    p.head.x = 0.06; p.head.y = 0;
    return p;
  });

  const keys = [[0, crouch], [0.3, midSpin], [0.48, exit], [0.62, recovery]];
  const t = Math.min(Math.max(time, 0), 0.62);
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, p0] = keys[i];
    const [t1, p1] = keys[i + 1];
    if (t >= t0 && t <= t1) {
      return lerpPose(p0, p1, smoothstep((t - t0) / (t1 - t0)));
    }
  }
  return recovery;
}

/**
 * Отбор стоя (апгрейд-5): короткий полуприсед -> выпад: отбирающая нога
 * (со стороны мяча, direction) резко выпрямляется вперёд низом, таз
 * проваливается, корпус клюёт в мяч, вторая нога остаётся опорной сзади,
 * руки работают противовесом -> откат в стойку. Наклон корня вперёд
 * (rotation.x) ведёт update огибающей.
 */
function sampleTackle(baseY, time, direction = 1) {
  const d = direction < 0 ? -1 : 1;
  const key = (mutator) => mutator(basePose(baseY));
  const ext = d > 0 ? 'R' : 'L';
  const trail = d > 0 ? 'L' : 'R';
  const out = (side) => (side === 'L' ? 1 : -1);
  const leg = (p, name, x, knee, ankle, z = 0) => {
    p[`hip${name}`].x = x; p[`hip${name}`].z = z;
    p[`knee${name}`].x = knee; p[`ankle${name}`].x = ankle;
  };
  const arm = (p, name, x, z, elbow) => {
    p[`shoulder${name}`].x = x; p[`shoulder${name}`].z = z; p[`elbow${name}`].x = elbow;
  };

  const plant = key((p) => {
    p.hipsY = baseY - 0.12;
    leg(p, ext, 0.05, 0.55, -0.35);
    leg(p, trail, 0.1, 0.5, -0.32);
    p.torso.x = 0.3; p.torso.y = -d * 0.1;
    arm(p, trail, 0.35, out(trail) * 0.45, -0.7);
    arm(p, ext, -0.3, out(ext) * 0.4, -0.7);
    p.head.x = 0.3; p.head.y = -d * 0.1; // взгляд в мяч
    return p;
  });
  const poke = key((p) => {
    p.hipsY = baseY - 0.34;
    leg(p, ext, -0.72, 0.1, -0.25, out(ext) * 0.06); // нога выпрямлена вперёд низом в мяч
    leg(p, trail, 0.32, 0.55, -0.3, out(trail) * 0.1); // опорная сзади с присогнутым коленом
    p.torso.x = 0.5; p.torso.y = -d * 0.2; p.hips.y = d * 0.12;
    arm(p, trail, 0.65, out(trail) * 0.5, -0.45); // рука сзади — противовес
    arm(p, ext, -0.75, out(ext) * 0.35, -0.95);   // рука вперёд к мячу
    p.head.x = 0.34; p.head.y = -d * 0.1;
    return p;
  });
  const hold = key((p) => {
    p.hipsY = baseY - 0.3;
    leg(p, ext, -0.62, 0.28, -0.2, out(ext) * 0.05);
    leg(p, trail, 0.26, 0.5, -0.28, out(trail) * 0.08);
    p.torso.x = 0.44; p.torso.y = -d * 0.14;
    arm(p, trail, 0.55, out(trail) * 0.45, -0.6);
    arm(p, ext, -0.6, out(ext) * 0.35, -0.85);
    p.head.x = 0.28;
    return p;
  });
  const recovery = key((p) => {
    p.hipsY = baseY - 0.04;
    leg(p, ext, -0.15, 0.3, -0.15);
    leg(p, trail, 0.05, 0.22, -0.12);
    p.torso.x = 0.12; p.torso.y = -d * 0.04;
    arm(p, 'L', 0.05, 0.28, -0.55);
    arm(p, 'R', -0.05, -0.28, -0.55);
    p.head.x = 0.08;
    return p;
  });

  const keys = [[0, plant], [0.14, poke], [0.3, hold], [0.55, recovery]];
  const t = Math.min(Math.max(time, 0), 0.55);
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, p0] = keys[i];
    const [t1, p1] = keys[i + 1];
    if (t >= t0 && t <= t1) {
      return lerpPose(p0, p1, smoothstep((t - t0) / (t1 - t0)));
    }
  }
  return recovery;
}

/**
 * Подкат (апгрейд-5): сброс корпуса в полуприсед -> выпрямленная нога
 * (direction: +1 правая) резко выбрасывается вперёд, таз уходит в землю,
 * корпус откидывается назад, опорная рука уходит назад подпоркой,
 * вторая поджатая нога складывается под таз — скольжение на земле ->
 * удержание (при промахе main продлевает duration на время «на земле»)
 * -> подъём через колено с отталкиванием рукой -> стойка.
 * Ключи зависят от duration: выброс всегда к 0.16 с, подъём — последние ~0.3 с.
 */
function sampleSlide(baseY, time, duration = 0.85, direction = 1) {
  const d = direction < 0 ? -1 : 1;
  const key = (mutator) => mutator(basePose(baseY));
  const ext = d > 0 ? 'R' : 'L';
  const trail = d > 0 ? 'L' : 'R';
  const out = (side) => (side === 'L' ? 1 : -1);
  const leg = (p, name, x, knee, ankle, z = 0) => {
    p[`hip${name}`].x = x; p[`hip${name}`].z = z;
    p[`knee${name}`].x = knee; p[`ankle${name}`].x = ankle;
  };
  const arm = (p, name, x, z, elbow) => {
    p[`shoulder${name}`].x = x; p[`shoulder${name}`].z = z; p[`elbow${name}`].x = elbow;
  };

  const launch = key((p) => {
    p.hipsY = baseY - 0.16;
    leg(p, ext, -0.55, 0.5, -0.35);   // нога уже выбрасывается вперёд
    leg(p, trail, 0.25, 0.6, -0.35);  // опорная уходит под корпус
    p.torso.x = 0.38; p.torso.y = -d * 0.12;
    arm(p, trail, 0.4, out(trail) * 0.4, -0.6);
    arm(p, ext, -0.45, out(ext) * 0.4, -0.7);
    p.head.x = 0.3; p.head.y = -d * 0.1;
    return p;
  });
  const slidePose = key((p) => {
    p.hipsY = baseY - 0.64; // таз на земле
    leg(p, ext, -1.22, 0.06, -0.35, out(ext) * 0.05);   // выпрямлена вперёд почти горизонталью, носок вверх
    leg(p, trail, 0.38, 1.65, -0.4, out(trail) * 0.18); // поджата и сложена под таз
    p.torso.x = -0.34; p.torso.y = d * 0.22; p.hips.y = -d * 0.1; p.hips.z = -d * 0.08;
    arm(p, trail, 0.95, out(trail) * 0.3, -0.25); // опорная рука назад — подпорка о землю
    arm(p, ext, -0.55, out(ext) * 0.8, -0.5);     // вторая отведена в сторону для равновесия
    p.head.x = 0.28; p.head.y = -d * 0.15;        // голова поднята, взгляд на мяч/носителя
    return p;
  });
  const hold = key((p) => {
    p.hipsY = baseY - 0.58;
    leg(p, ext, -1.18, 0.1, -0.15, out(ext) * 0.05);
    leg(p, trail, 0.42, 1.7, -0.35, out(trail) * 0.18);
    p.torso.x = -0.3; p.torso.y = d * 0.16;
    arm(p, trail, 0.85, out(trail) * 0.3, -0.45);
    arm(p, ext, -0.4, out(ext) * 0.7, -0.65);
    p.head.x = 0.22; p.head.y = -d * 0.3; // голова поворачивается к игре
    return p;
  });
  const getup = key((p) => {
    p.hipsY = baseY - 0.28;
    leg(p, ext, -0.3, 1.05, -0.3);   // выпрямленная нога сгибается и встаёт опорной
    leg(p, trail, 0.15, 0.85, -0.25);
    p.torso.x = 0.42; p.torso.y = -d * 0.08;
    arm(p, trail, 0.5, out(trail) * 0.35, -0.9); // отталкивание рукой от земли
    arm(p, ext, -0.5, out(ext) * 0.4, -0.6);
    p.head.x = 0.18;
    return p;
  });
  const recovery = key((p) => {
    p.hipsY = baseY - 0.05;
    leg(p, ext, -0.1, 0.3, -0.15);
    leg(p, trail, 0.06, 0.22, -0.12);
    p.torso.x = 0.14;
    arm(p, 'L', 0.05, 0.3, -0.55);
    arm(p, 'R', -0.05, -0.3, -0.55);
    p.head.x = 0.08;
    return p;
  });

  const dur = Math.max(0.3, duration);
  const tLaunchEnd = Math.min(0.16, dur * 0.3);
  const tHold = Math.max(tLaunchEnd + 0.01, dur - 0.34);
  const tGetup = Math.max(tHold + 0.01, dur - 0.14);
  const keys = [[0, launch], [tLaunchEnd, slidePose], [tHold, hold], [tGetup, getup], [dur, recovery]];
  const t = Math.min(Math.max(time, 0), dur);
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, p0] = keys[i];
    const [t1, p1] = keys[i + 1];
    if (t >= t0 && t <= t1) {
      return lerpPose(p0, p1, smoothstep((t - t0) / Math.max(1e-6, t1 - t0)));
    }
  }
  return recovery;
}

/**
 * Спотыкание носителя после подката (апгрейд-5): колено подламывается,
 * корпус клюёт и скручивается, руки ветряной мельницей ловят равновесие,
 * голова дёргается -> ковыляющее восстановление в бег.
 * direction — сторона толчка (+1 толчок вправо от взгляда носителя).
 */
function sampleStumble(baseY, time, direction = 1) {
  const d = direction < 0 ? -1 : 1;
  const key = (mutator) => mutator(basePose(baseY));
  const buckle = d > 0 ? 'L' : 'R';
  const other = d > 0 ? 'R' : 'L';
  const out = (side) => (side === 'L' ? 1 : -1);
  const leg = (p, name, x, knee, ankle, z = 0) => {
    p[`hip${name}`].x = x; p[`hip${name}`].z = z;
    p[`knee${name}`].x = knee; p[`ankle${name}`].x = ankle;
  };
  const arm = (p, name, x, z, elbow) => {
    p[`shoulder${name}`].x = x; p[`shoulder${name}`].z = z; p[`elbow${name}`].x = elbow;
  };

  const staggerA = key((p) => {
    p.hipsY = baseY - 0.14;
    leg(p, buckle, 0.15, 0.9, -0.35); // колено подламывается
    leg(p, other, -0.2, 0.35, -0.15);
    p.torso.x = 0.38; p.torso.y = d * 0.35; p.hips.z = d * 0.12; p.hips.y = -d * 0.15;
    arm(p, buckle, -1.35, out(buckle) * 0.55, -0.35); // рука взлетает вперёд-вверх
    arm(p, other, 0.95, out(other) * 0.5, -1.05);     // вторая отмахивает назад
    p.head.x = -0.22; p.head.y = d * 0.3; // голова дёргается от толчка
    return p;
  });
  const staggerB = key((p) => {
    p.hipsY = baseY - 0.1;
    leg(p, buckle, -0.1, 0.4, -0.2);
    leg(p, other, 0.1, 0.75, -0.3); // теперь подламывается вторая
    p.torso.x = 0.24; p.torso.y = -d * 0.3; p.hips.z = -d * 0.08;
    arm(p, buckle, 0.8, out(buckle) * 0.5, -0.9);
    arm(p, other, -1.15, out(other) * 0.6, -0.4); // мельница в обратную сторону
    p.head.x = 0.05; p.head.y = -d * 0.2;
    return p;
  });
  const staggerC = key((p) => {
    p.hipsY = baseY - 0.05;
    leg(p, buckle, 0.05, 0.3, -0.15);
    leg(p, other, 0.02, 0.25, -0.12);
    p.torso.x = 0.16; p.torso.y = -d * 0.1;
    arm(p, buckle, 0.35, out(buckle) * 0.45, -0.7);
    arm(p, other, -0.4, out(other) * 0.45, -0.7);
    p.head.x = 0.12;
    return p;
  });
  const recovery = key((p) => {
    p.hipsY = baseY - 0.01;
    leg(p, buckle, 0.02, 0.18, -0.1);
    leg(p, other, 0.02, 0.18, -0.1);
    p.torso.x = 0.08;
    arm(p, 'L', 0.05, 0.25, -0.55);
    arm(p, 'R', -0.05, -0.25, -0.55);
    p.head.x = 0.06;
    return p;
  });

  // Первый взмах держим до 0.1 с — иначе блендинг входа съедает амплитуду мельницы
  const keys = [[0, staggerA], [0.1, staggerA], [0.24, staggerB], [0.38, staggerC], [0.5, recovery]];
  const t = Math.min(Math.max(time, 0), 0.5);
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, p0] = keys[i];
    const [t1, p1] = keys[i + 1];
    if (t >= t0 && t <= t1) {
      return lerpPose(p0, p1, smoothstep((t - t0) / (t1 - t0)));
    }
  }
  return recovery;
}

export class AnimationController {
  /**
   * @param {object} joints пивоты из playerModel.js (или фейковые в тестах)
   * @param {object} [options]
   * @param {(state:string)=>void} [options.onStateChange]
   */
  constructor(joints, options = {}) {
    if (!joints) throw new Error('AnimationController: joints не переданы');
    this._joints = joints;
    this._onStateChange = options.onStateChange ?? null;
    this._baseHipsY = joints.hips?.position?.y ?? 0;

    this._state = 'idle';
    this._phase = 0;       // фаза бегового цикла 0..1
    this._stateTime = 0;   // время в текущем состоянии
    this._blend = 1;       // 1 = переход завершён
    this._blendDuration = ANIMATION_STATES.idle.blend;
    this._fromPose = null;
    this._turn = null;     // { fromYaw, direction, duration }
    this._dive = null;     // { direction, duration } (TASK 15)
    this._skill = null;    // { direction, fake, fromYaw, duration } — финты (апгрейд-4)
    this._tackleAnim = null; // { kind, direction, fromYaw, duration } — отбор/подкат/спотыкание (апгрейд-5)

    this._speed = 0;       // для setSpeed() (TASK 05)
    this._movingLatch = false; // «двигался недавно» — для триггера Stop при плавной остановке

    this._applyPose(sampleIdle(this._baseHipsY, 0));
  }

  get state() {
    return this._state;
  }

  /** Снимок текущей позы из живых суставов (точка старта блендинга). */
  _snapshot() {
    const pose = {};
    for (const name of POSE_JOINTS) {
      const r = this._joints[name]?.rotation;
      pose[name] = { x: r?.x ?? 0, y: r?.y ?? 0, z: r?.z ?? 0 };
    }
    pose.hipsY = this._joints.hips?.position?.y ?? this._baseHipsY;
    return pose;
  }

  _applyPose(pose) {
    for (const name of POSE_JOINTS) {
      const rotation = this._joints[name]?.rotation;
      if (!rotation) continue;
      rotation.x = pose[name].x;
      rotation.y = pose[name].y;
      rotation.z = pose[name].z;
    }
    if (this._joints.hips?.position) {
      this._joints.hips.position.y = pose.hipsY;
    }
  }

  /**
   * Переключить состояние с плавным переходом от текущей позы.
   * @param {'idle'|'run'|'sprint'|'stop'|'turn'} next
   * @param {object} [opts] { direction?: 1|-1 для turn, blendDuration?: number }
   */
  setState(next, opts = {}) {
    if (!(next in ANIMATION_STATES)) {
      throw new Error(`AnimationController: неизвестное состояние ${next}`);
    }
    if (next === 'turn') {
      this.turn(opts.direction ?? 1);
      return;
    }
    if (next === 'shoot') {
      this.shoot();
      return;
    }
    if (next === 'dive') {
      this.dive(opts.direction ?? 1);
      return;
    }
    if (next === 'feint') {
      this.feint(opts.direction ?? 1, opts.fake ?? false);
      return;
    }
    if (next === 'rainbow') {
      this.rainbow(opts.direction ?? 1);
      return;
    }
    if (next === 'roulette') {
      this.roulette(opts.direction ?? 1);
      return;
    }
    if (next === 'tackle') {
      this.tackle(opts.direction ?? 1);
      return;
    }
    if (next === 'slide') {
      this.slideTackle(opts.direction ?? 1, opts.duration);
      return;
    }
    if (next === 'stumble') {
      this.stumble(opts.direction ?? 1);
      return;
    }
    if (next === this._state && this._blend >= 1) return;

    // Прерванные финты/подкаты не должны оставлять корень повёрнутым
    if (this._skill && this._joints.root?.rotation) {
      this._joints.root.rotation.y = this._skill.fromYaw;
    }
    this._skill = null;
    this._tackleAnim = null;
    if (this._joints.root?.rotation) {
      this._joints.root.rotation.x = 0;
      this._joints.root.rotation.z = 0;
    }
    this._fromPose = this._snapshot();
    this._state = next;
    this._stateTime = 0;
    this._phase = 0;
    this._turn = null;
    this._blend = 0;
    this._blendDuration = opts.blendDuration ?? ANIMATION_STATES[next].blend;
    this._onStateChange?.(next);
  }

  /** Удар по мячу (TASK 09): замах -> контакт -> сопровождение за duration. */
  shoot() {
    this._fromPose = this._snapshot();
    this._state = 'shoot';
    this._stateTime = 0;
    this._phase = 0;
    this._blend = 0;
    this._blendDuration = ANIMATION_STATES.shoot.blend;
    this._turn = null;
    this._onStateChange?.('shoot');
  }

  /** Бросок вратаря (TASK 15): direction ±1 — знак наклона корпуса (rotation.z). */
  dive(direction = 1) {
    this._fromPose = this._snapshot();
    this._state = 'dive';
    this._stateTime = 0;
    this._phase = 0;
    this._blend = 0;
    this._blendDuration = ANIMATION_STATES.dive.blend;
    this._turn = null;
    this._dive = { direction: direction < 0 ? -1 : 1, duration: ANIMATION_STATES.dive.duration };
    this._onStateChange?.('dive');
  }

  /** Общий старт одноразового финта: снимок позы, блендинг, метаданные для корня. */
  _startSkillState(state, skill) {
    this._fromPose = this._snapshot();
    this._state = state;
    this._stateTime = 0;
    this._phase = 0;
    this._blend = 0;
    this._blendDuration = ANIMATION_STATES[state].blend;
    this._turn = null;
    this._dive = null;
    this._tackleAnim = null;
    this._skill = {
      direction: skill.direction < 0 ? -1 : 1,
      fake: !!skill.fake,
      fromYaw: this._joints.root?.rotation?.y ?? 0,
      duration: ANIMATION_STATES[state].duration,
    };
    this._onStateChange?.(state);
  }

  /**
   * Финт в сторону (апгрейд-4): direction ±1 — знак смещения от взгляда игрока.
   * fake=true — ложный удар: первая фаза повторяет замах ногой, затем уход.
   */
  feint(direction = 1, fake = false) {
    this._startSkillState('feint', { direction, fake });
  }

  /** Радуга через соперника (апгрейд-4): флик пяткой, подскок, отклонение назад. direction — сторона выхода. */
  rainbow(direction = 1) {
    this._startSkillState('rainbow', { direction });
  }

  /** Марсельская рулетка (апгрейд-4): разворот корня на 360° в сторону direction. */
  roulette(direction = 1) {
    this._startSkillState('roulette', { direction });
  }

  /** Общий старт анимации отбора/подката/спотыкания (апгрейд-5). */
  _startTackleAnim(state, { direction = 1, duration } = {}) {
    this._fromPose = this._snapshot();
    this._state = state;
    this._stateTime = 0;
    this._phase = 0;
    this._blend = 0;
    this._blendDuration = ANIMATION_STATES[state].blend;
    this._turn = null;
    this._dive = null;
    this._skill = null;
    this._tackleAnim = {
      kind: state,
      direction: direction < 0 ? -1 : 1,
      fromYaw: this._joints.root?.rotation?.y ?? 0,
      duration: duration ?? ANIMATION_STATES[state].duration,
    };
    this._onStateChange?.(state);
  }

  /**
   * Отбор стоя (апгрейд-5): выпад ногой в мяч. direction: +1 — нога выпад
   * правой (мяч справа от взгляда игрока), -1 — левой.
   */
  tackle(direction = 1) {
    this._startTackleAnim('tackle', { direction });
  }

  /**
   * Подкат (апгрейд-5): выброс ноги, скольжение по земле, подъём.
   * duration задаёт main по исходу: успех — быстрый подъём, промах —
   * дольше на земле (рывок + slideDownTime из CONFIG.tackle).
   */
  slideTackle(direction = 1, duration = ANIMATION_STATES.slide.duration) {
    this._startTackleAnim('slide', { direction, duration });
  }

  /** Спотыкание носителя после подката (апгрейд-5): руки-мельница, подлом колен. */
  stumble(direction = 1) {
    this._startTackleAnim('stumble', { direction });
  }

  /** Поворот на месте на 180° (direction: 1 — влево по часовой? знак yaw). */
  turn(direction = 1) {
    this._fromPose = this._snapshot();
    this._state = 'turn';
    this._stateTime = 0;
    this._phase = 0;
    this._blend = 0;
    this._blendDuration = ANIMATION_STATES.turn.blend;
    const root = this._joints.root;
    this._turn = {
      fromYaw: root?.rotation?.y ?? 0,
      direction: direction < 0 ? -1 : 1,
      duration: ANIMATION_STATES.turn.duration,
    };
    this._onStateChange?.('turn');
  }

  /**
   * Локомоционная обвязка для TASK 05: скорость м/с -> состояние.
   * Остановка из движения идёт через 'stop', спринт — от 5.2 м/с.
   */
  setSpeed(metersPerSecond) {
    if (metersPerSecond > 0.4) this._movingLatch = true;
    this._speed = metersPerSecond;

    let desired;
    if (metersPerSecond < 0.05) {
      desired = this._movingLatch && (this._state === 'run' || this._state === 'sprint')
        ? 'stop'
        : 'idle';
      if (desired === 'stop') this._movingLatch = false;
    } else {
      // Порог спринта — между скоростью бега (4.3 м/с) и спринта (6.9 м/с) из TASK 05
      desired = metersPerSecond < 5.2 ? 'run' : 'sprint';
    }

    // Замах удара, финты и отборы не прерываем локомоцией: скорость запоминаем,
    // состояние само вернётся к бегу/покою по истечении duration.
    if (this._state === 'shoot' || this._state === 'dive'
      || this._state === 'feint' || this._state === 'rainbow' || this._state === 'roulette'
      || this._state === 'tackle' || this._state === 'slide' || this._state === 'stumble') return;

    // main.js зовёт setSpeed каждый кадр: повторное то же состояние не трогаем,
    // иначе блендинг перехода перезапускался бы каждый кадр и не завершался.
    if (desired === this._state) return;
    this.setState(desired);
  }

  _sampleTarget() {
    switch (this._state) {
      case 'run':
        return sampleRunCycle(this._baseHipsY, this._phase, RUN_PARAMS);
      case 'sprint':
        return sampleRunCycle(this._baseHipsY, this._phase, SPRINT_PARAMS);
      case 'stop':
        return sampleStop(this._baseHipsY, this._stateTime);
      case 'shoot':
        return sampleShoot(this._baseHipsY, this._stateTime);
      case 'dive':
        return sampleDive(this._baseHipsY, this._stateTime, this._dive?.direction ?? 1);
      case 'turn': {
        const progress = Math.min(1, this._stateTime / ANIMATION_STATES.turn.duration);
        return sampleTurn(this._baseHipsY, progress);
      }
      case 'tackle':
        return sampleTackle(this._baseHipsY, this._stateTime, this._tackleAnim?.direction ?? 1);
      case 'slide':
        return sampleSlide(
          this._baseHipsY,
          this._stateTime,
          this._tackleAnim?.duration ?? ANIMATION_STATES.slide.duration,
          this._tackleAnim?.direction ?? 1,
        );
      case 'stumble':
        return sampleStumble(this._baseHipsY, this._stateTime, this._tackleAnim?.direction ?? 1);
      case 'feint':
        return sampleFeint(this._baseHipsY, this._stateTime, this._skill?.direction ?? 1, this._skill?.fake ?? false);
      case 'rainbow':
        return sampleRainbow(this._baseHipsY, this._stateTime, this._skill?.direction ?? 1);
      case 'roulette':
        return sampleRoulette(this._baseHipsY, this._stateTime, this._skill?.direction ?? 1);
      case 'idle':
      default:
        return sampleIdle(this._baseHipsY, this._stateTime);
    }
  }

  update(dt) {
    if (!(dt > 0)) return;
    this._stateTime += dt;

    if (this._state === 'run' || this._state === 'sprint') {
      const stateDef = ANIMATION_STATES[this._state];
      // Частота шага от реальной скорости (шаг = strideLength метров),
      // а в ручной позе кнопками (скорость не задана) — базовая частота периода.
      const rate = this._speed > 0.05
        ? this._speed / stateDef.strideLength
        : 1 / stateDef.period;
      this._phase = (this._phase + dt * rate) % 1;
    }

    let target = this._sampleTarget();

    if (this._blend < 1) {
      this._blend = Math.min(1, this._blend + dt / this._blendDuration);
      target = lerpPose(this._fromPose, target, smoothstep(this._blend));
      if (this._blend >= 1) this._fromPose = null;
    }

    this._applyPose(target);

    // Turn: yaw корня — отдельно от позы, с easing по прогрессу.
    if (this._state === 'turn' && this._turn && this._joints.root?.rotation) {
      const progress = Math.min(1, this._stateTime / this._turn.duration);
      const yaw = this._turn.fromYaw + this._turn.direction * Math.PI * easeInOutCubic(progress);
      this._joints.root.rotation.y = yaw;
      if (progress >= 1) {
        this._turn = null;
        this.setState('idle');
      }
      return;
    }

    // Dive: наклон корпуса вокруг точки опоры — огибающая по прогрессу броска.
    if (this._state === 'dive' && this._dive && this._joints.root?.rotation) {
      const progress = Math.min(1, this._stateTime / this._dive.duration);
      const envelope = smoothstep(progress / 0.3) * (1 - smoothstep((progress - 0.55) / 0.45));
      this._joints.root.rotation.z = this._dive.direction * 0.82 * envelope;
      if (progress >= 1) {
        this._joints.root.rotation.z = 0;
        this._dive = null;
        const sp = this._speed;
        this.setState(sp < 0.05 ? 'idle' : sp < 5.2 ? 'run' : 'sprint');
      }
    }

    // Финты: корень ведём по ключевым огибающим (крен в обманку -> уход,
    // прогиб радуги, разворот рулетки), по истечении duration — нейтраль и локомоция.
    if ((this._state === 'feint' || this._state === 'rainbow' || this._state === 'roulette') && this._skill && this._joints.root?.rotation) {
      const progress = Math.min(1, this._stateTime / this._skill.duration);
      const root = this._joints.root.rotation;
      const d = this._skill.direction;
      if (this._state === 'feint') {
        root.z = d * 0.36 * envKeys(progress, [[0, 0], [0.14, -0.45], [0.36, 1], [0.7, 0.25], [1, 0]]);
        root.y = this._skill.fromYaw - d * 0.22 * envKeys(progress, [[0, 0], [0.14, -0.5], [0.4, 1], [1, 0]]);
      } else if (this._state === 'rainbow') {
        root.x = -0.36 * envKeys(progress, [[0, 0], [0.33, 1], [0.65, 0.3], [1, 0]]);
        root.y = this._skill.fromYaw - d * 0.62 * envKeys(progress, [[0, 0], [0.33, 1], [0.7, 0.4], [1, 0]]);
      } else {
        const spin = easeInOutCubic(Math.min(1, progress / 0.95));
        root.y = this._skill.fromYaw + d * Math.PI * 2 * spin;
      }
      if (progress >= 1) {
        root.x = 0;
        root.z = 0;
        root.y = this._skill.fromYaw;
        this._skill = null;
        const sp = this._speed;
        this.setState(sp < 0.05 ? 'idle' : sp < 5.2 ? 'run' : 'sprint');
      }
    }

    // Отбор/подкат/спотыкание (апгрейд-5): наклон корня по огибающей,
    // по истечении duration — нейтраль и возврат к локомоции.
    if ((this._state === 'tackle' || this._state === 'slide' || this._state === 'stumble') && this._tackleAnim && this._joints.root?.rotation) {
      const progress = Math.min(1, this._stateTime / this._tackleAnim.duration);
      const root = this._joints.root.rotation;
      const d = this._tackleAnim.direction;
      if (this._state === 'tackle') {
        const env = envKeys(progress, [[0, 0], [0.25, 1], [0.55, 0.55], [1, 0]]);
        root.x = 0.24 * env;
        root.z = d * 0.07 * env;
      } else if (this._state === 'slide') {
        const env = envKeys(progress, [[0, 0], [0.18, 1], [0.72, 0.85], [1, 0]]);
        root.z = -d * 0.13 * env;
        root.x = -0.07 * env;
      } else {
        root.z = d * 0.17 * Math.sin(progress * Math.PI * 2.2) * (1 - progress * 0.55);
        root.x = 0.1 * Math.sin(progress * Math.PI * 2) * (1 - progress);
      }
      if (progress >= 1) {
        root.x = 0;
        root.z = 0;
        root.y = this._tackleAnim.fromYaw;
        this._tackleAnim = null;
        const sp = this._speed;
        this.setState(sp < 0.05 ? 'idle' : sp < 5.2 ? 'run' : 'sprint');
      }
    }

    // Shoot — одноразовое действие: по истечении duration возвращаемся
    // к локомоции по запомненной скорости.
    if (this._state === 'shoot' && this._stateTime >= ANIMATION_STATES.shoot.duration) {
      const sp = this._speed;
      this.setState(sp < 0.05 ? 'idle' : sp < 5.2 ? 'run' : 'sprint');
    }

    // Stop — переходное состояние: после гашения возвращаемся в idle.
    if (this._state === 'stop' && this._stateTime >= ANIMATION_STATES.stop.duration) {
      this.setSpeed(0);
      if (this._state === 'stop') this.setState('idle');
    }
  }
}
