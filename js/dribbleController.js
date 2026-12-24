// dribbleController.js — ведение мяча игроком (TASK 07).
//
// Владение мячом — не «приклеивание»: мяч остаётся настоящим телом Rapier
// из ballPhysics.js, а контроллер только периодическими КАСАНИЯМИ импульсами
// направляет его в точку перед игроком. Между касаниями мяч катится сам,
// поэтому ведение выглядит естественно: на разгоне мяч убегает вперёд,
// при поворотах следующее касание уводит его за игроком, при резких
// манёврах или сильном ударе мяч вырывается — владение теряется.
//
// Состояния:
//   нет владения -> мяч рядом (acquireRadius) и не слишком быстрый -> владение
//   владение     -> мяч далеко (loseRadius) / слишком быстрый / высоко -> потеря
//
// Пас (E), удар (Space) и переключение игрока придут в TASK 08–10 поверх
// этого контроллера: kick мяча автоматически уводит его из-под контроля
// по критерию скорости выше.

export class DribbleController {
  /**
   * @param {object} ballPhysics BallPhysics (Rapier): getPosition/getSpeed/applyVelocityChange
   * @param {object} [config] CONFIG.dribbling
   * @param {object} [callbacks] { onPossessionChange?: (owned:boolean)=>void }
   */
  constructor(ballPhysics, config = {}, callbacks = {}) {
    if (!ballPhysics) throw new Error('DribbleController: ballPhysics не передан');
    this._ball = ballPhysics;
    this._cfg = {
      radius: 0.35, // радиус мяча (main передаёт CONFIG.ball.radius)
      acquireRadius: 1.55,
      acquireBlockTime: 0.4, // после своего паса/удара свой же подбор блокируется на это время
      loseRadius: 1.9,
      acquireMaxSpeed: 6.5,
      loseSpeed: 9.5,
      touchAheadBase: 0.55,
      touchAheadPerSpeed: 0.06,
      touchIntervalMin: 0.16,
      touchIntervalMax: 0.3,
      correctionGain: 3.2,
      touchStrength: 0.92,
      maxTouchDeltaV: 4.5,
      deviationTolerance: 0.5,
      pushBase: 0.2,
      pushPerSpeed: 0.12,
      boardLimitX: 19.4,
      boardLimitZ: 12.4,
      boardCorrectionGain: 1.5,
      ...config,
    };
    this._onPossessionChange = callbacks.onPossessionChange ?? null;

    this._possessed = false;
    this._touchTimer = 0;
    this._acquireBlockTimer = 0;
  }

  get hasPossession() {
    return this._possessed;
  }

  /** Отпустить владение по своей воле (пас/удар): мяч свободен с этого кадра. */
  release() {
    this._setPossession(false);
    this._touchTimer = 0;
    // Иначе пасующий подбирает свой же пас в следующем кадре (мяч ещё в
    // радиусе подбора), и передача превращается в ведение дальше.
    this._acquireBlockTimer = this._cfg.acquireBlockTime;
  }

  reset() {
    this._setPossession(false);
    this._touchTimer = 0;
    this._acquireBlockTimer = 0;
  }

  /**
   * Принудительно взять мяч (ловля вратаря, TASK 15): без проверок скорости
   * и высоты — вызывающий уже погасил скорость мяча под ловлю.
   */
  forceAcquire() {
    this._setPossession(true);
    this._touchTimer = 0;
  }

  /**
   * Один шаг ведения. Вызывать КАЖДЫЙ кадр ДО BallPhysics.update(dt):
   * импульс касания применяется к телу, затем мир шагает с новой скоростью.
   * @param {number} dt
   * @param {{position:{x:number,z:number}, velocity:{x:number,z:number}, facing:number, speed:number}} player
   */
  update(dt, player) {
    if (!(dt > 0) || !player) return;
    if (this._acquireBlockTimer > 0) this._acquireBlockTimer -= dt;

    const ballPos = this._ball.getPosition();
    const dx = ballPos.x - player.position.x;
    const dz = ballPos.z - player.position.z;
    const distance = Math.hypot(dx, dz);
    const ballSpeed = this._ball.getSpeed();
    const cfg = this._cfg;

    if (!this._possessed) {
      // Быстрый мяч навстречу игроку тоже можно принять (приём паса/перехват):
      // он идёт прямо в игрока и будет погашен первым касанием.
      const ballVel = this._ball.getVelocity();
      const velTowardPlayer = distance > 1e-6
        ? (ballVel.x * -dx + ballVel.z * -dz) / distance
        : 0;
      const comingToPlayer = ballSpeed > 0 && velTowardPlayer > ballSpeed * 0.55;
      // Приём на встречном движении: мяч, летящий в игрока, который сам бежит
      // к мячу, можно гасить на заметно большей скорости — порог растёт с
      // суммарной скоростью сближения. Мяч мимо/от игрока это не смягчает.
      const playerClosing = distance > 1e-6
        ? ((player.velocity?.x ?? 0) * dx + (player.velocity?.z ?? 0) * dz) / distance
        : 0;
      const closingSpeed = velTowardPlayer + Math.max(0, playerClosing);
      const speedLimit = cfg.acquireMaxSpeed + Math.max(0, closingSpeed) * 0.75;
      const canAcquire =
        this._acquireBlockTimer <= 0 &&
        distance <= cfg.acquireRadius &&
        (ballSpeed <= speedLimit || comingToPlayer) &&
        ballPos.y < cfg.radius + 0.6;
      if (canAcquire) {
        this._setPossession(true);
        this._touchTimer = 0; // первое касание — сразу
      } else {
        return;
      }
    }

    // Потеря владения: мяч далеко, слишком быстр (удар/отскок от борда) или улетел вверх
    if (distance > cfg.loseRadius || ballSpeed > cfg.loseSpeed || ballPos.y > 1.6) {
      this._setPossession(false);
      return;
    }

    this._touchTimer -= dt;

    const aheadX = Math.sin(player.facing);
    const aheadZ = Math.cos(player.facing);
    const touchAhead = cfg.touchAheadBase + cfg.touchAheadPerSpeed * player.speed;
    const targetX = player.position.x + aheadX * touchAhead;
    const targetZ = player.position.z + aheadZ * touchAhead;
    const deviation = Math.hypot(targetX - ballPos.x, targetZ - ballPos.z);

    const ballLow = ballPos.y < cfg.radius + 0.45;
    // Мяч слишком близко к корпусу: касание немедленно, иначе игрок на разгоне
    // догонит мяч капсулой раньше таймера и ударит его всем телом.
    const tooClose = distance < touchAhead - 0.45;
    if (ballLow && (this._touchTimer <= 0 || deviation > cfg.deviationTolerance || tooClose)) {
      this._applyTouch(player, ballPos, targetX, targetZ);
      const speed = Math.max(player.speed, 1.2);
      this._touchTimer = Math.min(
        cfg.touchIntervalMax,
        Math.max(cfg.touchIntervalMin, deviation / speed),
      );
    }
  }

  _applyTouch(player, ballPos, targetX, targetZ) {
    const cfg = this._cfg;
    // Касание — это именно толчок: мяч получает скорость чуть выше скорости игрока
    // и уходит вперёд на дистанцию касания, игрок догоняет его к следующему касанию.
    // Поэтому дистанция игрок–мяч заметно «дышит» между касаниями (без клея).
    const aheadX = Math.sin(player.facing);
    const aheadZ = Math.cos(player.facing);
    const pushSpeed = player.speed > 0.3 ? cfg.pushBase + cfg.pushPerSpeed * player.speed : 0.02;

    // Коррекция — только боковая (к линии бега): продольную скорость задаёт
    // именно подталкивание, поэтому мяч между касаниями то убегает, то догоняется.
    const relX = targetX - ballPos.x;
    const relZ = targetZ - ballPos.z;
    const longitudinal = relX * aheadX + relZ * aheadZ;
    const lateralX = relX - aheadX * longitudinal;
    const lateralZ = relZ - aheadZ * longitudinal;
    let desiredX = player.velocity.x + aheadX * pushSpeed + lateralX * cfg.correctionGain;
    let desiredZ = player.velocity.z + aheadZ * pushSpeed + lateralZ * cfg.correctionGain;

    // Почти неподвижный игрок: мяч «прилипает» к точке касания целиком —
    // без продольной коррекции мяч после торможения остаётся в полутора
    // метрах впереди. В беге продольную коррекцию не применяем (колебания).
    if (player.speed < 0.5) {
      desiredX += relX * cfg.correctionGain * 0.6;
      desiredZ += relZ * cfg.correctionGain * 0.6;
    }

    // У бортов касания разворачивают мяч в поле (апгрейд): без этого носитель,
    // идущий вдоль стенки, бесконечно прижимает мяч к борту.
    const overX = Math.max(0, Math.abs(ballPos.x) - (cfg.boardLimitX - 1.2));
    const overZ = Math.max(0, Math.abs(ballPos.z) - (cfg.boardLimitZ - 1.2));
    if (overX > 0) desiredX -= Math.sign(ballPos.x) * overX * cfg.boardCorrectionGain;
    if (overZ > 0) desiredZ -= Math.sign(ballPos.z) * overZ * cfg.boardCorrectionGain;

    const ballVel = this._ball.getVelocity();
    let dvx = (desiredX - ballVel.x) * cfg.touchStrength;
    let dvz = (desiredZ - ballVel.z) * cfg.touchStrength;

    const dvLength = Math.hypot(dvx, dvz);
    if (dvLength > cfg.maxTouchDeltaV) {
      dvx *= cfg.maxTouchDeltaV / dvLength;
      dvz *= cfg.maxTouchDeltaV / dvLength;
    }

    this._ball.applyVelocityChange({ x: dvx, y: 0, z: dvz });
  }

  _setPossession(owned) {
    if (this._possessed === owned) return;
    this._possessed = owned;
    this._onPossessionChange?.(owned);
  }
}
