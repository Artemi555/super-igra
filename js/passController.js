// passController.js — короткий пас игрока (TASK 08).
//
// E при владении мячом: выбирается цель паса и мяч уходит импульсом Rapier
// по вычисленной траектории. Владение при этом сразу отпускается —
// мяч свободен, его может подхватить партнёр (приём через DribbleController),
// перехватить соперник (TASK 13/14) или сам игрок, добежав следом.
//
// Выбор цели:
//   - если getTeammates() отдаёт партнёров (TASK 11 подключит команду 5×5),
//     выбирается лучший по углу к направлению паса и дистанции, цель
//     берётся с упреждением по скорости партнёра;
//   - пока партнёров нет, пас идёт «в пространство» перед игроком
//     (по вводу движения или по взгляду), и игрок может добежать и принять сам.
//
// Модуль не зависит от Three.js: цели — обычные {position, velocity} объекты.

/** Точка приёма с упреждением: куда придёт мяч через время полёта t=dist/passSpeed. */
export function computePassAim(ballPos, targetPos, targetVel = { x: 0, z: 0 }, passSpeed = 9) {
  const speed = Math.max(passSpeed, 0.1);
  let t = Math.hypot(targetPos.x - ballPos.x, targetPos.z - ballPos.z) / speed;
  let aim = {
    x: targetPos.x + (targetVel.x ?? 0) * t,
    z: targetPos.z + (targetVel.z ?? 0) * t,
  };
  // Вторая итерация: уточнить время по уже сдвинутой точке
  t = Math.hypot(aim.x - ballPos.x, aim.z - ballPos.z) / speed;
  aim = {
    x: targetPos.x + (targetVel.x ?? 0) * t,
    z: targetPos.z + (targetVel.z ?? 0) * t,
  };
  return aim;
}

/**
 * Выбрать партнёра для паса: кандидат в конусе направления, оценка — угол + дистанция.
 * @param {{x:number,z:number}} fromPos позиция мяча
 * @param {{x:number,z:number}} aimDir направление паса (не обязательно нормировано)
 * @param {Array<{id?:string, position:{x:number,z:number}, velocity?:{x:number,z:number}}>} candidates
 * @param {number} [maxAngleRadians]
 * @returns {{candidate:object, distance:number, angleDiff:number, score:number}|null}
 */
export function choosePassTarget(fromPos, aimDir, candidates = [], maxAngleRadians = 1.3) {
  const aimLen = Math.hypot(aimDir.x, aimDir.z);
  if (aimLen < 1e-6 || !candidates?.length) return null;
  const ax = aimDir.x / aimLen;
  const az = aimDir.z / aimLen;

  let best = null;
  for (const candidate of candidates) {
    const dx = candidate.position.x - fromPos.x;
    const dz = candidate.position.z - fromPos.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 1e-6) continue;

    const dot = (dx * ax + dz * az) / distance;
    const angleDiff = Math.acos(Math.min(1, Math.max(-1, dot)));
    if (angleDiff > maxAngleRadians) continue;

    // Дешевле всего: прямо по курсу и на удобной дистанции паса (~8 м)
    const score = angleDiff * 2.2 + Math.abs(distance - 8) * 0.07;
    if (!best || score < best.score) {
      best = { candidate, distance, angleDiff, score };
    }
  }
  return best;
}

export class PassController {
  /**
   * @param {object} ballPhysics BallPhysics (Rapier)
   * @param {object} dribble DribbleController (владение)
   * @param {object} [config] CONFIG.pass
   * @param {object} [callbacks] { getTeammates?: ()=>Array, onPass?: (result)=>void }
   */
  constructor(ballPhysics, dribble, config = {}, callbacks = {}) {
    if (!ballPhysics || !dribble) {
      throw new Error('PassController: нужны ballPhysics и dribble');
    }
    this._ball = ballPhysics;
    this._dribble = dribble;
    this._cfg = {
      baseSpeed: 7.5,
      speedPerMeter: 0.32,
      minSpeed: 7,
      maxSpeed: 15,
      spaceDistance: 7,
      cooldown: 0.5,
      maxAimAngle: 1.3,
      ...config,
    };
    this._getTeammates = callbacks.getTeammates ?? (() => []);
    this._onPass = callbacks.onPass ?? null;
    this._cooldown = 0;
  }

  update(dt) {
    if (dt > 0) this._cooldown = Math.max(0, this._cooldown - dt);
  }

  _passSpeedForDistance(distance) {
    const cfg = this._cfg;
    return Math.min(cfg.maxSpeed, Math.max(cfg.minSpeed, cfg.baseSpeed + distance * cfg.speedPerMeter));
  }

  /**
   * Попытаться выполнить пас.
   * @param {{position:{x:number,z:number}, facing:number}} player
   * @param {{x:number,z:number}} aimDirection направление ввода (или {} — по взгляду)
   * @returns {{success:boolean, reason?:string, targetId?:string|null, targetPoint?:object, passSpeed?:number, distance?:number}}
   */
  tryPass(player, aimDirection) {
    if (!this._dribble.hasPossession) {
      return { success: false, reason: 'no-possession' };
    }
    if (this._cooldown > 0) {
      return { success: false, reason: 'cooldown' };
    }

    const cfg = this._cfg;
    const ballPos = this._ball.getPosition();

    let aimLen = Math.hypot(aimDirection?.x ?? 0, aimDirection?.z ?? 0);
    let aimDir;
    if (aimLen > 1e-6) {
      aimDir = { x: aimDirection.x / aimLen, z: aimDirection.z / aimLen };
    } else {
      aimDir = { x: Math.sin(player.facing), z: Math.cos(player.facing) };
      aimLen = 1;
    }

    const chosen = choosePassTarget(ballPos, aimDir, this._getTeammates(), cfg.maxAimAngle);

    let targetPoint;
    let targetId = null;
    let passSpeed;

    if (chosen) {
      targetId = chosen.candidate.id ?? null;
      const preliminarySpeed = this._passSpeedForDistance(chosen.distance);
      targetPoint = computePassAim(
        ballPos,
        chosen.candidate.position,
        chosen.candidate.velocity ?? { x: 0, z: 0 },
        preliminarySpeed,
      );
      passSpeed = this._passSpeedForDistance(
        Math.hypot(targetPoint.x - ballPos.x, targetPoint.z - ballPos.z),
      );
    } else {
      targetPoint = {
        x: ballPos.x + aimDir.x * cfg.spaceDistance,
        z: ballPos.z + aimDir.z * cfg.spaceDistance,
      };
      passSpeed = this._passSpeedForDistance(cfg.spaceDistance);
    }

    const dx = targetPoint.x - ballPos.x;
    const dz = targetPoint.z - ballPos.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 1e-6) return { success: false, reason: 'zero-distance' };

    // Сначала отпустить владение, потом удар: мяч свободен с первого кадра полёта.
    // Подъём — только для дальних пасов, короткий пас идёт в ноги по траве.
    this._dribble.release();
    // kick() — это Δv поверх текущей скорости мяча (ведение несёт инерцию
    // 3–5 м/с в сторону носителя), из-за чего пас с ходу искажался и терял
    // скорость. Пас должен уходить точно с заданной скоростью по направлению.
    const curVel = this._ball.getVelocity?.() ?? { x: 0, y: 0, z: 0 };
    this._ball.setVelocity?.({ x: 0, y: curVel.y ?? 0, z: 0 });
    // Закрутка от бокового прицела относительно взгляда: мяч загибается
    // в сторону паса по эффекту Магнуса (физика v2)
    const facing = player.facing ?? 0;
    const lateral = aimDir.x * -Math.cos(facing) + aimDir.z * Math.sin(facing);
    const curl = -lateral * (cfg.curlMax ?? 0);
    this._ball.kick({
      direction: { x: dx / distance, z: dz / distance },
      power: passSpeed,
      lift: distance > 13 ? 1.1 : 0,
      curl,
    });
    this._cooldown = cfg.cooldown;

    const result = {
      success: true,
      targetId,
      targetPoint,
      passSpeed,
      distance,
    };
    this._onPass?.(result);
    return result;
  }
}
