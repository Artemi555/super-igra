// dribbleController.js — ведение мяча игроком (TASK 07; модель v3 «смешанная»).
//
// Мяч остаётся настоящим телом Rapier из ballPhysics.js. Ведение — пружина
// в пространстве скоростей к точке перед игроком:
//
//   a = K·(точка − мяч) − C·(скорость мяча − скорость игрока),  |a| ≤ maxAccel
//
// Точка стоит перед игроком на расстоянии lead, растущем со скоростью
// (spotBase + spotPerSpeed·speed): на джоге мяч плотно у ног (~0.8 м) и не
// отстаёт на разгоне (пружина догоняет его с ускорением до maxAccel), на
// спринте точка уходит вперёд (~1.1 м) — мяч выбивается, и на резком
// повороте инерция уводит его шире, вплоть до потери. Никаких телепортов
// и жёстких прилипаний: только ограниченные по ускорению импульсы, мяч
// между импульсами — честная физика v2 (качение/воздух).
//
// Приём: первые cushionTime секунд после захвата демпфирование скорости
// мяча усилено (мяч не отскакивает от ноги). Неподвижный игрок — та же
// пружина с коротким плечом: мяч спокойно стоит у точки перед ним.
//
// Состояния:
//   нет владения -> мяч рядом (acquireRadius) и не слишком быстрый -> владение
//   владение     -> мяч далеко (loseRadius дольше льготных 0.3 с) /
//                    слишком быстрый / высоко -> потеря

export class DribbleController {
  /**
   * @param {object} ballPhysics BallPhysics (Rapier): getPosition/getSpeed/getVelocity/applyVelocityChange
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
      loseRadius: 2.0,
      loseGraceTime: 0.4, // мяч за радиусом потери меньше этого — владение ещё живо
      acquireMaxSpeed: 6.5,
      loseSpeed: 10.5,
      spotBase: 0.45, // плечо точки ведения на месте, м
      spotPerSpeed: 0.12, // рост плеча со скоростью игрока, м на (м/с)
      spotMax: 1.3,
      springK: 18, // жёсткость пружины к точке, 1/с²
      springC: 6.2, // демпфирование относительно скорости игрока, 1/с (~критическое)
      maxAccel: 20, // потолок ускорения касания, м/с² — мяч не телепортируется
      cushionTime: 0.3, // окно амортизации приёма после захвата, с
      cushionDampMul: 1.8, // усиление демпфирования в окне приёма
      boardSpotX: 18.8, // точка ведения у бортов целит в поле (не прижимает к стенке)
      boardSpotZ: 11.8,
      ...config,
    };
    this._onPossessionChange = callbacks.onPossessionChange ?? null;

    this._possessed = false;
    this._acquireBlockTimer = 0;
    this._cushionTimer = 0;
    this._loseTimer = 0;
  }

  get hasPossession() {
    return this._possessed;
  }

  /** Отпустить владение по своей воле (пас/удар): мяч свободен с этого кадра. */
  release() {
    this._setPossession(false);
    this._cushionTimer = 0;
    this._loseTimer = 0;
    // Иначе пасующий подбирает свой же пас в следующем кадре (мяч ещё в
    // радиусе подбора), и передача превращается в ведение дальше.
    this._acquireBlockTimer = this._cfg.acquireBlockTime;
  }

  reset() {
    this._setPossession(false);
    this._acquireBlockTimer = 0;
    this._cushionTimer = 0;
    this._loseTimer = 0;
  }

  /**
   * Принудительно взять мяч (ловля вратаря, TASK 15): без проверок скорости
   * и высоты — вызывающий уже погасил скорость мяча под ловлю.
   */
  forceAcquire() {
    this._setPossession(true);
    this._cushionTimer = 0;
    this._loseTimer = 0;
  }

  /**
   * Один шаг ведения. Вызывать КАЖДЫЙ кадр ДО BallPhysics.update(dt):
   * импульс пружины применяется к телу, затем мир шагает с новой скоростью.
   * @param {number} dt
   * @param {{position:{x:number,z:number}, velocity:{x:number,z:number}, facing:number, speed:number}} player
   */
  update(dt, player) {
    if (!(dt > 0) || !player) return;
    if (this._acquireBlockTimer > 0) this._acquireBlockTimer -= dt;
    if (this._cushionTimer > 0) this._cushionTimer -= dt;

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
        this._cushionTimer = cfg.cushionTime; // амортизация первого контакта
        this._loseTimer = 0;
      } else {
        return;
      }
    }

    // Потеря владения: слишком быстр (удар/отскок от борда) или высоко — сразу.
    // Далеко — с льготой: на резком манёвре мяч на миг уходит за радиус,
    // пружина обычно возвращает его раньше, чем истечёт льгота.
    if (ballSpeed > cfg.loseSpeed || ballPos.y > 1.6) {
      this._setPossession(false);
      this._cushionTimer = 0;
      this._loseTimer = 0;
      return;
    }
    if (distance > cfg.loseRadius) {
      this._loseTimer += dt;
      if (this._loseTimer > cfg.loseGraceTime) {
        this._setPossession(false);
        this._cushionTimer = 0;
        this._loseTimer = 0;
        return;
      }
    } else {
      this._loseTimer = 0;
    }

    // Мяч в воздухе (флик радуги, отскок) — пружина не действует, ждём земли
    if (ballPos.y >= cfg.radius + 0.45) return;

    // Точка ведения: перед игроком, плечо растёт со скоростью; у бортов
    // точка не выходит в стенку — мяч тянет в поле, а не прижимает к борту
    const speed = player.speed ?? Math.hypot(player.velocity?.x ?? 0, player.velocity?.z ?? 0);
    const lead = Math.min(cfg.spotMax, cfg.spotBase + cfg.spotPerSpeed * speed);
    let spotX = player.position.x + Math.sin(player.facing) * lead;
    let spotZ = player.position.z + Math.cos(player.facing) * lead;
    spotX = Math.max(-cfg.boardSpotX, Math.min(cfg.boardSpotX, spotX));
    spotZ = Math.max(-cfg.boardSpotZ, Math.min(cfg.boardSpotZ, spotZ));

    // Пружина в скоростях: тянет мяч к точке, демпфирует относительно
    // скорости игрока (на разгоне мяч догоняет точку, на торможении —
    // не уносится далеко вперёд). В окне приёма демпфирование усилено.
    const ballVel = this._ball.getVelocity();
    const pvX = player.velocity?.x ?? 0;
    const pvZ = player.velocity?.z ?? 0;
    const damp = cfg.springC * (this._cushionTimer > 0 ? cfg.cushionDampMul : 1);
    let accX = cfg.springK * (spotX - ballPos.x) - damp * (ballVel.x - pvX);
    let accZ = cfg.springK * (spotZ - ballPos.z) - damp * (ballVel.z - pvZ);
    const accLen = Math.hypot(accX, accZ);
    const maxAcc = cfg.maxAccel;
    if (accLen > maxAcc) {
      accX *= maxAcc / accLen;
      accZ *= maxAcc / accLen;
    }
    this._ball.applyVelocityChange({ x: accX * dt, y: 0, z: accZ * dt });
  }

  _setPossession(owned) {
    if (this._possessed === owned) return;
    this._possessed = owned;
    this._onPossessionChange?.(owned);
  }
}
