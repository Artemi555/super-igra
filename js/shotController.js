// shotController.js — удар по воротам (TASK 09, Space).
//
// Механика: игрок с мячом (или свободный мяч рядом — удар с ходу) нажимает
// Space. Контроллер:
//   1) выбирает ворота (по умолчанию — те, что ближе к направлению взгляда/
//      ввода; с TASK 11 сюда подключится воротa соперника через getAttackGoal);
//   2) считает точку приёма мяча в створе ворот: центр ± смещение по вводу
//      (W/S относительно направления удара — в дальний/ближний угол);
//   3) считает баллистику: силу от дистанции и вертикальную скорость так,
//      чтобы мяч прилетел в заданную точку на высоте aimHeight;
//   4) после короткой задержки strikeDelay (замах ноги, синхронизирован
//      с анимацией shoot) задаёт мячу точную целевую скорость импульсом
//      через массу (applyVelocityChange) — дальше мяч летит по физике
//      Rapier: гравитация, стойки, перекладина, сетка.
//
// Точность: разброс угла и высоты растёт с дистанцией и на спринте,
// поэтому мяч может уйти мимо ворот или над перекладиной — честно,
// через физику, а не через «шанс гола».
//
// Модуль не зависит от Three.js: ворота — обычные объекты
// { side, x, z?, width, height } из pitch.dimensions.

/**
 * Выбрать ворота по направлению прицеливания: максимум dot(цель, aimDir),
 * при равных углах — ближайшую. Направление не нормировано — допустимо.
 * @param {{x:number,z:number}} fromPos позиция мяча
 * @param {{x:number,z:number}} aimDir направление ввода или взгляда
 * @param {Array<{side:number,x:number,z?:number,width:number,height:number}>} goals
 * @returns {object|null} выбранные ворота
 */
export function chooseShotGoal(fromPos, aimDir, goals = []) {
  const aimLen = Math.hypot(aimDir?.x ?? 0, aimDir?.z ?? 0);
  if (aimLen < 1e-6 || !goals?.length) return null;
  const ax = aimDir.x / aimLen;
  const az = aimDir.z / aimLen;

  let best = null;
  let bestScore = -Infinity;
  for (const goal of goals) {
    const dx = (goal.x ?? 0) - fromPos.x;
    const dz = (goal.z ?? 0) - fromPos.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 1e-6) continue;
    const dot = (dx * ax + dz * az) / distance;
    // Крошечный штраф за дистанцию — тай-брейк при равных углах
    const score = dot - distance * 0.0005;
    if (score > bestScore) {
      bestScore = score;
      best = goal;
    }
  }
  return best;
}

/**
 * Точка удара в створе ворот: центр ворот, смещённый перпендикулярно
 * направлению на ворота на lateralComponent ∈ [-1, 1] × aimOffsetMax,
 * на высоте aimHeight. lateralComponent считается из ввода за кадром —
 * здесь чистая геометрия.
 */
export function computeShotAim(ballPos, goal, lateralComponent = 0, cfg = {}) {
  const aimHeight = cfg.aimHeight ?? 0.95;
  const aimOffsetMax = cfg.aimOffsetMax ?? 2.35;
  const centerX = goal.x ?? 0;
  const centerZ = goal.z ?? 0;

  const dx = centerX - ballPos.x;
  const dz = centerZ - ballPos.z;
  const distance = Math.hypot(dx, dz);
  const dirX = distance > 1e-6 ? dx / distance : 1;
  const dirZ = distance > 1e-6 ? dz / distance : 0;
  // Перпендикуляр к направлению на ворота: для восточных ворот (1,0) -> (0,1) юг
  const perpX = -dirZ;
  const perpZ = dirX;

  const clamped = Math.min(1, Math.max(-1, lateralComponent));
  const offset = clamped * aimOffsetMax;
  return {
    x: centerX + perpX * offset,
    y: aimHeight,
    z: centerZ + perpZ * offset,
  };
}

/**
 * Баллистика прямого удара: горизонтальная скорость power (м/с) к цели,
 * вертикальная — чтобы через время полёта dist/power мяч был ровно
 * на высоте targetPoint.y (без учёта сопротивления воздуха — запас
 * по высоте ворот это покрывает).
 */
export function computeShotVelocity(ballPos, targetPoint, power, gravityAbs = 9.81) {
  const speed = Math.max(power, 0.1);
  const dx = targetPoint.x - ballPos.x;
  const dz = targetPoint.z - ballPos.z;
  const distance = Math.hypot(dx, dz);
  const flightTime = distance / speed;
  const dirX = distance > 1e-6 ? dx / distance : 1;
  const dirZ = distance > 1e-6 ? dz / distance : 0;
  const lift = flightTime > 1e-6
    ? (targetPoint.y - ballPos.y + 0.5 * gravityAbs * flightTime * flightTime) / flightTime
    : 0;
  return {
    velocity: { x: dirX * speed, y: lift, z: dirZ * speed },
    lift,
    flightTime,
    distance,
  };
}

/**
 * Баллистика радуги: мяч должен взлететь на apexHeight (выше головы
 * соперника ~1.72 м + радиус мяча) и приземлиться в landingPoint.
 * Горизонтальная скорость — из времени полёта до апекса и обратно,
 * вертикальная — из нужного апекса. Воздух даёт малое сопротивление,
 * поправка не нужна.
 */
export function computeRainbowVelocity(ballPos, landingPoint, apexHeight = 2.15, gravityAbs = 9.81) {
  const g = Math.max(gravityAbs, 0.1);
  const apexY = Math.max(apexHeight, ballPos.y + 0.2);
  const vy = Math.sqrt(2 * g * (apexY - ballPos.y));
  const targetY = landingPoint?.y ?? ballPos.y;
  const flightTime = vy / g + Math.sqrt(2 * Math.max(0, apexY - targetY) / g);
  return {
    velocity: {
      x: ((landingPoint?.x ?? ballPos.x) - ballPos.x) / flightTime,
      y: vy,
      z: ((landingPoint?.z ?? ballPos.z) - ballPos.z) / flightTime,
    },
    flightTime,
    apexY,
  };
}

export class ShotController {
  /**
   * @param {object} ballPhysics BallPhysics (Rapier)
   * @param {object} dribble DribbleController (владение)
   * @param {object} [config] CONFIG.shot (+ gravity, м/с² по модулю)
   * @param {object} [callbacks]
   * @param {() => Array} [callbacks.getGoals] ворота для выбора по умолчанию
   * @param {(player, aimDir, goals) => object|null} [callbacks.getAttackGoal]
   *        ворота соперника из командной системы (TASK 11+); приоритетнее выбора по взгляду
   * @param {(result) => void} [callbacks.onShotStart] старт замаха (анимация shoot)
   * @param {(result) => void} [callbacks.onShot] момент контакта с мячом
   * @param {() => number} [callbacks.random] источник случайности (тесты)
   */
  constructor(ballPhysics, dribble, config = {}, callbacks = {}) {
    if (!ballPhysics || !dribble) {
      throw new Error('ShotController: нужны ballPhysics и dribble');
    }
    this._ball = ballPhysics;
    this._dribble = dribble;
    this._cfg = {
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
      strikeDelay: 0.12,
      looseRadius: 1.8,
      gravity: 9.81,
      ...config,
    };
    this._getGoals = callbacks.getGoals ?? (() => []);
    this._getAttackGoal = callbacks.getAttackGoal ?? null;
    this._onShotStart = callbacks.onShotStart ?? null;
    this._onShot = callbacks.onShot ?? null;
    this._random = callbacks.random ?? Math.random;
    this._cooldown = 0;
    this._pending = null; // { timer, desiredVelocity, result }
  }

  /** Замах идёт (мяч отпущен, удар через strikeDelay) — ведение на паузе. */
  get isPending() {
    return this._pending !== null;
  }

  reset() {
    this._pending = null;
    this._cooldown = 0;
  }

  /** Ложный удар: отменить замах до контакта (уход в финт вместо удара). */
  cancelShot() {
    if (!this._pending) return false;
    this._pending = null;
    return true;
  }

  update(dt) {
    if (dt > 0) this._cooldown = Math.max(0, this._cooldown - dt);
    if (!this._pending) return;
    this._pending.timer -= dt;
    if (this._pending.timer <= 0) this._executePending();
  }

  _executePending() {
    const pending = this._pending;
    this._pending = null;
    // Целевая скорость — точно: импульс добирает разницу от текущей,
    // даже если мяч за время замаха слегка сдвинулся.
    const current = this._ball.getVelocity();
    this._ball.applyVelocityChange({
      x: pending.desiredVelocity.x - current.x,
      y: pending.desiredVelocity.y - current.y,
      z: pending.desiredVelocity.z - current.z,
    });
    if (pending.curl) this._ball.applySpin?.({ y: pending.curl });
    this._cooldown = this._cfg.cooldown;
    this._onShot?.(pending.result);
  }

  /** Треугольное распределение [-1, 1] из обычного random. */
  _triangular() {
    return this._random() + this._random() - 1;
  }

  _powerForDistance(distance) {
    const cfg = this._cfg;
    return Math.min(cfg.maxPower, Math.max(cfg.minPower, cfg.basePower + distance * cfg.powerPerMeter));
  }

  /**
   * Попытаться ударить по воротам.
   * @param {{position:{x:number,z:number}, facing:number, speed?:number}} player
   * @param {{x:number,z:number}} aimDirection направление ввода (или {} — по взгляду)
   * @returns {{success:boolean, reason?:string, pending?:boolean, goalSide?:number,
   *   targetPoint?:object, power?:number, lift?:number, distance?:number,
   *   flightTime?:number, isLooseBall?:boolean}}
   */
  tryShoot(player, aimDirection) {
    if (this._pending) {
      return { success: false, reason: 'windup' };
    }
    if (this._cooldown > 0) {
      return { success: false, reason: 'cooldown' };
    }

    const cfg = this._cfg;
    const ballPos = this._ball.getPosition();
    const playerSpeed = player.speed ?? Math.hypot(player.velocity?.x ?? 0, player.velocity?.z ?? 0);

    const hasPossession = this._dribble.hasPossession;
    const distanceToBall = Math.hypot(
      ballPos.x - player.position.x,
      ballPos.z - player.position.z,
    );
    const looseBall = !hasPossession && distanceToBall <= cfg.looseRadius;
    if (!hasPossession && !looseBall) {
      return { success: false, reason: 'no-ball' };
    }
    if (ballPos.y > 1.6) {
      return { success: false, reason: 'ball-too-high' };
    }

    const inputLen = Math.hypot(aimDirection?.x ?? 0, aimDirection?.z ?? 0);
    const aimDir = inputLen > 1e-6
      ? { x: aimDirection.x / inputLen, z: aimDirection.z / inputLen }
      : { x: Math.sin(player.facing), z: Math.cos(player.facing) };

    const goals = this._getGoals();
    const goal = this._getAttackGoal?.(player, aimDir, goals)
      ?? chooseShotGoal(ballPos, aimDir, goals);
    if (!goal) {
      return { success: false, reason: 'no-goal' };
    }

    // Боковая составляющая ввода относительно направления на ворота:
    // бежит игрок на север (W при восточных воротах) — цель в северный угол (минус Z).
    const toGoalDx = (goal.x ?? 0) - ballPos.x;
    const toGoalDz = (goal.z ?? 0) - ballPos.z;
    const toGoalLen = Math.hypot(toGoalDx, toGoalDz);
    const perp = toGoalLen > 1e-6
      ? { x: -toGoalDz / toGoalLen, z: toGoalDx / toGoalLen }
      : { x: 0, z: 1 };
    const lateralComponent = inputLen > 1e-6
      ? Math.min(1, Math.max(-1, aimDir.x * perp.x + aimDir.z * perp.z))
      : 0;

    const targetPoint = computeShotAim(ballPos, goal, lateralComponent, cfg);
    const distance = Math.hypot(targetPoint.x - ballPos.x, targetPoint.z - ballPos.z);

    // Разброс: угол растёт с дистанцией, на спринте бьёт хуже.
    // Отклонение применяется в плоскости ворот — так честнее работает мимо стоек.
    const spreadScale = cfg.spreadBase + cfg.spreadPerMeter * distance
      + (playerSpeed > 5.2 ? cfg.sprintSpreadPenalty : 0);
    const spreadAngle = this._triangular() * spreadScale;
    const lateralDeviation = distance * Math.tan(spreadAngle);
    targetPoint.x += perp.x * lateralDeviation;
    targetPoint.z += perp.z * lateralDeviation;
    targetPoint.y += this._triangular() * cfg.heightSpread * (0.5 + distance * 0.02);
    targetPoint.y = Math.max(cfg.ballRadiusMin ?? 0.4, targetPoint.y);

    const power = this._powerForDistance(distance);
    const { velocity, lift, flightTime } = computeShotVelocity(ballPos, targetPoint, power, cfg.gravity);

    const result = {
      success: true,
      pending: cfg.strikeDelay > 0,
      goalSide: goal.side ?? null,
      targetPoint,
      power,
      lift,
      distance,
      flightTime,
      isLooseBall: looseBall,
    };

    // Владение отпускаем в момент замаха: мяч свободен, ведение на паузе,
    // а в момент контакта скорость выставляется точно по баллистике.
    // Закрутка от бокового прицела (W/S в угол): мяч загибается по Магнусу.
    this._dribble.release();
    this._pending = {
      timer: cfg.strikeDelay,
      desiredVelocity: velocity,
      result,
      curl: -lateralComponent * (cfg.curlMax ?? 0),
    };
    this._onShotStart?.(result);
    if (cfg.strikeDelay <= 0) this._executePending();

    return result;
  }
}
