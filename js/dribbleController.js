// dribbleController.js — ведение мяча игроком (TASK 07; модель v2).
//
// Мяч остаётся настоящим телом Rapier из ballPhysics.js во всех режимах.
// Ведение — касательная модель: игрок периодически касается мяча, и касание
// ЛИШЬ ПОДТАЛКИВАЕТ его к точке перед собой, сохраняя собственную скорость
// мяча (cfg.touchBlend). Между касаниями мяч катится сам под физикой v2
// (качение с замедлением, сопротивление воздуха) — поэтому ведение «живое»:
//   - на разгоне мяч убегает вперёд, игрок догоняет его к следующему касанию;
//   - на резком повороте точкa касания уносится вбок, мяч отстаёт/вырывается;
//   - на спринте касания выбивают мяч дальше (touchAhead растёт со скоростью);
//   - неподвижный игрок «ловит» мяч ногой-ловушкой (trap) у себя под ногами;
//   - первое касание приёма гасит встречную скорость мяча (cushion).
//
// Состояния:
//   нет владения -> мяч рядом (acquireRadius) и не слишком быстрый -> владение
//   владение     -> мяч далеко (loseRadius) / слишком быстрый / высоко -> потеря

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
      radius: 0.26, // радиус мяча (main передаёт CONFIG.ball.radius)
      acquireRadius: 1.55,
      acquireBlockTime: 0.4, // после своего паса/удара свой же подбор блокируется на это время
      loseRadius: 2.2,
      acquireMaxSpeed: 6.5,
      loseSpeed: 10.5,
      touchAheadBase: 0.6,
      touchAheadPerSpeed: 0.1,
      touchIntervalMin: 0.14,
      touchIntervalMax: 0.34,
      touchBlend: 0.55,
      latGain: 1.6, // поперечная коррекция касания к точке перед игроком, 1/с
      longBlend: 0.5, // доля продольного Δv касания: остальное — инерция мяча
      pushBase: 0.4,
      pushPerSpeed: 0.26,
      maxTouchDeltaV: 4.0,
      cushionFactor: 0.7,
      trapRadius: 0.95,
      trapDamping: 6.0,
      deviationTolerance: 1.1,
      boardLimitX: 19.2,
      boardLimitZ: 12.2,
      boardBias: 0.6,
      ...config,
    };
    this._onPossessionChange = callbacks.onPossessionChange ?? null;

    this._possessed = false;
    this._touchTimer = 0;
    this._acquireBlockTimer = 0;
    this._justAcquired = false;
    this._loseTimer = 0;
  }

  get hasPossession() {
    return this._possessed;
  }

  /** Отпустить владение по своей воле (пас/удар): мяч свободен с этого кадра. */
  release() {
    this._setPossession(false);
    this._touchTimer = 0;
    this._justAcquired = false;
    // Иначе пасующий подбирает свой же пас в следующем кадре (мяч ещё в
    // радиусе подбора), и передача превращается в ведение дальше.
    this._acquireBlockTimer = this._cfg.acquireBlockTime;
  }

  reset() {
    this._setPossession(false);
    this._touchTimer = 0;
    this._acquireBlockTimer = 0;
    this._justAcquired = false;
  }

  /**
   * Принудительно взять мяч (ловля вратаря, TASK 15): без проверок скорости
   * и высоты — вызывающий уже погасил скорость мяча под ловлю.
   */
  forceAcquire() {
    this._setPossession(true);
    this._touchTimer = 0;
    this._justAcquired = false;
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
      // Быстрый мяч навстречу игроку тоже можно принять (приём паса/перехват): скорость растёт
      // со встречной скоростью сближения (игрок бежит к мячу — принять легче).
      const ballVel = this._ball.getVelocity();
      const velTowardPlayer = distance > 1e-6
        ? (ballVel.x * -dx + ballVel.z * -dz) / distance
        : 0;
      const comingToPlayer = ballSpeed > 0 && velTowardPlayer > ballSpeed * 0.55;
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
        this._justAcquired = true;
      } else {
        return;
      }
    }

    // Потеря владения: слишком быстр (удар/отскок от борда) или высоко — сразу.
    // Далеко — с льготой 0.3 с: на резком торможении/развороте мяч на миг
    // уходит за радиус, но следующее касание возвращает его под контроль.
    if (ballSpeed > cfg.loseSpeed || ballPos.y > 1.6) {
      this._setPossession(false);
      this._justAcquired = false;
      this._loseTimer = 0;
      return;
    }
    if (distance > cfg.loseRadius) {
      this._loseTimer += dt;
      if (this._loseTimer > 0.3) {
        this._setPossession(false);
        this._justAcquired = false;
        this._loseTimer = 0;
        return;
      }
    } else {
      this._loseTimer = 0;
    }

    const ballLow = ballPos.y < cfg.radius + 0.45;

    // Неподвижный игрок: нога-ловушка. Мяч рядом гасится по скорости и
    // остаётся у ног; укатился дальше — мягкое касание возвращает его к точке
    // перед игроком. Никаких телепортов — только импульсы.
    if (player.speed < 0.5) {
      this._touchTimer -= dt;
      const aheadX0 = Math.sin(player.facing);
      const aheadZ0 = Math.cos(player.facing);
      const spotDist0 = Math.hypot(
        player.position.x + aheadX0 * 0.45 - ballPos.x,
        player.position.z + aheadZ0 * 0.45 - ballPos.z,
      );
      // Гашение у ног и у точки касания: мяч не должен осциллировать вокруг точки
      if (ballLow && (distance < cfg.trapRadius || spotDist0 < 0.55)) {
        const vel = this._ball.getVelocity();
        const factor = Math.exp(-cfg.trapDamping * dt);
        this._ball.applyVelocityChange({
          x: vel.x * (factor - 1),
          y: 0,
          z: vel.z * (factor - 1),
        });
      }
      if (ballLow && spotDist0 > 0.35 && this._touchTimer <= 0) {
        // Мяч укатился от точки у ног: возвращаем его желаемой скоростью,
        // растущей с расстоянием до точки. Усиление умеренное (1.2/с) —
        // иначе мяч пролетает точку по инерции и осциллирует (замерено).
        const spotX = player.position.x + aheadX0 * 0.45;
        const spotZ = player.position.z + aheadZ0 * 0.45;
        const toSpotX = spotX - ballPos.x;
        const toSpotZ = spotZ - ballPos.z;
        const toLen = Math.hypot(toSpotX, toSpotZ) || 1;
        const want = Math.min(3.0, Math.max(0.18, spotDist0 * 2.0));
        const vel = this._ball.getVelocity();
        let dvx = ((toSpotX / toLen) * want - vel.x) * 0.65;
        let dvz = ((toSpotZ / toLen) * want - vel.z) * 0.65;
        const dvLen = Math.hypot(dvx, dvz);
        if (dvLen > cfg.maxTouchDeltaV) {
          dvx *= cfg.maxTouchDeltaV / dvLen;
          dvz *= cfg.maxTouchDeltaV / dvLen;
        }
        this._ball.applyVelocityChange({ x: dvx, y: 0, z: dvz });
        this._touchTimer = cfg.touchIntervalMax * 0.7;
      }
      this._justAcquired = false;
      return;
    }

    this._touchTimer -= dt;

    const aheadX = Math.sin(player.facing);
    const aheadZ = Math.cos(player.facing);
    const touchAhead = cfg.touchAheadBase + cfg.touchAheadPerSpeed * player.speed;
    const targetX = player.position.x + aheadX * touchAhead;
    const targetZ = player.position.z + aheadZ * touchAhead;
    const deviation = Math.hypot(targetX - ballPos.x, targetZ - ballPos.z);

    // Мяч слишком близко к корпусу (у ног/сзади): касание немедленно, иначе
    // игрок на разгоне догонит мяч капсулой раньше таймера и ударит телом.
    // По таймеру касаемся, только если мяч не впереди точки (иначе касание
    // лишь разгоняет уже убежавший мяч — он теряется впереди).
    const tooClose = distance < 0.55;
    const longRelToSpot = (targetX - ballPos.x) * aheadX + (targetZ - ballPos.z) * aheadZ;
    const needTouch = tooClose
      || deviation > cfg.deviationTolerance * 0.45
      || (this._touchTimer <= 0 && longRelToSpot > -0.25);
    if (ballLow && needTouch) {
      this._applyTouch(player, ballPos, { x: targetX, z: targetZ }, this._justAcquired);
      this._justAcquired = false;
      const speed = Math.max(player.speed, 1.2);
      this._touchTimer = Math.min(
        cfg.touchIntervalMax,
        Math.max(cfg.touchIntervalMin, deviation / speed),
      );
    }
  }

  _applyTouch(player, ballPos, target, firstTouch) {
    const cfg = this._cfg;
    const aheadX = Math.sin(player.facing);
    const aheadZ = Math.cos(player.facing);
    const ballVel = this._ball.getVelocity();

    // Продольно касание лишь подталкивает мяч вперёд поверх скорости игрока
    // (никогда не тормозит его ниже неё — иначе отстающий мяч безнадёжен,
    // замерено тестом TASK 13). Поперечно — коррекция к точке касания.
    // Инерция мяча сохраняется: продольный Δv берётся долей longBlend,
    // поэтому выбитый вперёд мяч не «ловится» касанием сразу.
    let baseVX = player.velocity.x;
    let baseVZ = player.velocity.z;
    let push = cfg.pushBase + cfg.pushPerSpeed * player.speed;
    let blend = cfg.touchBlend;
    let longBlend = cfg.longBlend;
    if (firstTouch) {
      // Приём мяча (cushion): встречную скорость гасим сильнее, мяч остаётся у ноги
      baseVX *= 0.4;
      baseVZ *= 0.4;
      push *= 0.5;
      blend = 1 - (1 - cfg.cushionFactor) * 0.5; // ~0.85 при cushion 0.7
      longBlend = 1;
    }
    // Относительное положение мяча к точке касания (продольное/поперечное)
    const relX = target.x - ballPos.x;
    const relZ = target.z - ballPos.z;
    const longRel = relX * aheadX + relZ * aheadZ;
    const latX = relX - aheadX * longRel;
    const latZ = relZ - aheadZ * longRel;

    // Мяч уже впереди точки касания (longRel < 0): подталкиваем слабее,
    // иначе каждое касание разгоняет его дальше и он урывается из-под контроля
    if (!firstTouch && longRel < 0) {
      push *= Math.max(0.25, 1 + longRel * 0.45);
    }
    const desiredX = baseVX + aheadX * push;
    const desiredZ = baseVZ + aheadZ * push;

    const dvDX = desiredX - ballVel.x;
    const dvDZ = desiredZ - ballVel.z;
    const dvLong = dvDX * aheadX + dvDZ * aheadZ;
    // Мяч отстаёт от точки касания (разгон/спринт): касание обязано догнать
    // его сильнее, иначе носитель убегает от мяча и теряет владение сзади
    if (!firstTouch && longRel > 0.3) {
      longBlend = Math.min(1, longBlend + longRel * 0.5);
    }
    let dvLatX = dvDX - aheadX * dvLong + latX * cfg.latGain * blend;
    let dvLatZ = dvDZ - aheadZ * dvLong + latZ * cfg.latGain * blend;

    // У бортов касание ещё и целит в поле, чтобы мяч не прижимало к стенке
    const overX = Math.max(0, Math.abs(ballPos.x) - cfg.boardLimitX);
    const overZ = Math.max(0, Math.abs(ballPos.z) - cfg.boardLimitZ);
    if (overX > 0) dvLatX -= Math.sign(ballPos.x) * overX * cfg.boardBias;
    if (overZ > 0) dvLatZ -= Math.sign(ballPos.z) * overZ * cfg.boardBias;

    let dvx = aheadX * dvLong * longBlend + dvLatX;
    let dvz = aheadZ * dvLong * longBlend + dvLatZ;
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
