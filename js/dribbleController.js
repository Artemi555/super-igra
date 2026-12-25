// dribbleController.js — ведение мяча игроком (TASK 07; модель v5 «приклеенный»).
//
// По прямой жалобе пользователя пружинные модели v3/v4 отменены: мяч при
// ведении ПРИКЛЕЕН спереди игрока. Пока владение живо и мяч у земли, каждый
// кадр скорость мяча ставится равной скорости игрока плюс коррекции к точке
// перед ним (BallPhysics.setGlueVelocity): в установившемся режиме ошибка
// ноль — мяч ровно спереди и едет вместе с игроком, позиция при этом идёт
// через обычную физику (телепорт солверу не нравится — проверено замерами).
// Никакого отставания, перелётов, отскоков от ног и метаний на поворотах.
//
// Точка: перед игроком по facing, плечо растёт со скоростью
// (spotBase + spotPerSpeed·speed, кап spotMax): на джоге мяч у ног,
// на спринте — отбит дальше вперёд (но по-прежнему приклеен). У бортов
// точка не выходит в стенку. От соперников точка дополнительно
// отодвигается на avoidRadius, чтобы приклеенный мяч не лез внутрь
// чужой капсулы (main передаёт позиции остальных игроков третьим аргументом).
//
// Захват/потеря — как раньше: мяч рядом и не слишком быстрый -> владение;
// слишком быстр/высок -> сразу потеря; далеко дольше льготного времени ->
// потеря. Пас/удар/подкат/радуга отпускают владение (release) — мяч снова
// свободное тело физики v2. Ловля вратаря — forceAcquire (в main мяч при
// этом держится у груди отдельной веткой, glue не работает).
//
// Состояния:
//   нет владения -> мяч рядом (acquireRadius) и не слишком быстрый -> владение
//   владение     -> мяч слишком быстрый/высокий или далеко дольше льготы -> потеря

export class DribbleController {
  /**
   * @param {object} ballPhysics BallPhysics (Rapier): getPosition/getSpeed/getVelocity/setGlueVelocity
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
      spotBase: 0.66, // плечо точки ведения на месте, м (вне контакта с капсулой 0.60 м)
      spotPerSpeed: 0.1, // рост плеча со скоростью игрока, м на (м/с)
      spotMax: 1.25,
      avoidRadius: 0.9, // точка не ближе этого к центру соперника (капсула 0.34 + мяч 0.26 + запас)
      glueGain: 10, // коррекция скорости к точке: м/с на метр ошибки, 1/с
      glueMaxCorr: 6, // потолок корректирующей скорости, м/с (приём/возврат к точке)
      spotSmooth: 9, // плечо точки плавно следует за идеальным, 1/с
      spotTurnRate: 7, // направление точки поворачивается не быстрее, рад/с
      spotTurnStillFactor: 0.25, // на месте точка поворачивается вчетверо медленнее полной скорости
      boardSpotX: 18.8, // точка ведения у бортов целит в поле (не прижимает к стенке)
      boardSpotZ: 11.8,
      ...config,
    };
    this._onPossessionChange = callbacks.onPossessionChange ?? null;

    this._possessed = false;
    this._acquireBlockTimer = 0;
    this._loseTimer = 0;
    // Плавная точка в координатах игрока: направление (ahead) и плечо (lead) —
    // точка не прыгает за facing на разворотах, мяч не срезает через игрока.
    this._aheadX = 1;
    this._aheadZ = 0;
    this._leadCur = 0;
    this._spotReady = false;
  }

  get hasPossession() {
    return this._possessed;
  }

  /** Отпустить владение по своей воле (пас/удар): мяч свободен с этого кадра. */
  release() {
    this._setPossession(false);
    this._loseTimer = 0;
    this._spotReady = false;
    // Иначе пасующий подбирает свой же пас в следующем кадре (мяч ещё в
    // радиусе подбора), и передача превращается в ведение дальше.
    this._acquireBlockTimer = this._cfg.acquireBlockTime;
  }

  reset() {
    this._setPossession(false);
    this._acquireBlockTimer = 0;
    this._loseTimer = 0;
    this._spotReady = false;
  }

  /**
   * Принудительно взять мяч (ловля вратаря, TASK 15): без проверок скорости
   * и высоты — вызывающий уже погасил скорость мяча под ловлю.
   */
  forceAcquire() {
    this._setPossession(true);
    this._loseTimer = 0;
    this._spotReady = false;
  }

  /**
   * Один шаг ведения. Вызывать КАЖДЫЙ кадр ДО BallPhysics.update(dt):
   * приклеенная позиция/скорость ставятся телу, затем мир шагает с ними.
   * @param {number} dt
   * @param {{position:{x:number,z:number}, velocity:{x:number,z:number}, facing:number, speed:number}} player
   * @param {Array<{x:number,z:number}>} [opponents] позиции остальных игроков (точка отодвигается от них)
   */
  update(dt, player, opponents = null) {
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
        this._loseTimer = 0;
        this._spotReady = false; // точка стартует от идеальной, без рывка из прошлой жизни
      } else {
        return;
      }
    }

    // Потеря владения: слишком быстр (удар/отскок от борда) или высоко — сразу.
    // Порог честный к скорости самого игрока: приклеенный мяч на спринте едет
    // с его скоростью, а солвер на контактах добавляет всплески — это не потеря.
    // Далеко — с льготой: владение живо, пока не истечёт loseGraceTime.
    const loseSpeedLimit = Math.max(cfg.loseSpeed, (player.speed ?? 0) + 7);
    if (ballSpeed > loseSpeedLimit || ballPos.y > 1.6) {
      this._setPossession(false);
      this._loseTimer = 0;
      return;
    }
    if (distance > cfg.loseRadius) {
      this._loseTimer += dt;
      if (this._loseTimer > cfg.loseGraceTime) {
        this._setPossession(false);
        this._loseTimer = 0;
        return;
      }
    } else {
      this._loseTimer = 0;
    }

    // Мяч в воздухе (флик радуги, отскок) — не приклеиваем, ждём земли;
    // плавная точка при этом устаревает — при приземлении инициализируем заново
    if (ballPos.y >= cfg.radius + 0.45) {
      this._spotReady = false;
      return;
    }

    // Точка приклеивания: спереди игрока, плечо растёт со скоростью; направление
    // и плечо сглажены (spotTurnRate/spotSmooth, на месте поворот медленнее) —
    // на развороте точка обтекает игрока по дуге, мяч не срезает через него.
    const speed = player.speed ?? Math.hypot(player.velocity?.x ?? 0, player.velocity?.z ?? 0);
    const lead = Math.min(cfg.spotMax, cfg.spotBase + cfg.spotPerSpeed * speed);
    const idealAheadX = Math.sin(player.facing);
    const idealAheadZ = Math.cos(player.facing);
    if (!this._spotReady) {
      this._aheadX = idealAheadX;
      this._aheadZ = idealAheadZ;
      this._leadCur = lead;
      this._spotReady = true;
    } else {
      if (cfg.spotTurnRate > 0) {
        const curAng = Math.atan2(this._aheadX, this._aheadZ);
        const idealAng = Math.atan2(idealAheadX, idealAheadZ);
        let diff = idealAng - curAng;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const still = cfg.spotTurnStillFactor ?? 0;
        const speedFactor = still + (1 - still) * Math.min(1, speed / 3);
        const maxStep = cfg.spotTurnRate * speedFactor * dt;
        const turn = Math.max(-maxStep, Math.min(maxStep, diff));
        const nextAng = curAng + turn;
        this._aheadX = Math.sin(nextAng);
        this._aheadZ = Math.cos(nextAng);
      } else {
        this._aheadX = idealAheadX;
        this._aheadZ = idealAheadZ;
      }
      if (cfg.spotSmooth > 0) {
        this._leadCur += (lead - this._leadCur) * (1 - Math.exp(-cfg.spotSmooth * dt));
      } else {
        this._leadCur = lead;
      }
    }
    let spotX = player.position.x + this._aheadX * this._leadCur;
    let spotZ = player.position.z + this._aheadZ * this._leadCur;

    // Отодвинуть точку от соперников: приклеенный мяч не должен оказываться
    // внутри чужой капсулы (иначе физика будет вышвыривать его каждый кадр)
    if (opponents) {
      for (const other of opponents) {
        const ox = spotX - other.x;
        const oz = spotZ - other.z;
        const od = Math.hypot(ox, oz);
        if (od < cfg.avoidRadius) {
          if (od > 1e-4) {
            spotX = other.x + (ox / od) * cfg.avoidRadius;
            spotZ = other.z + (oz / od) * cfg.avoidRadius;
          } else {
            spotX = other.x + cfg.avoidRadius;
            spotZ = other.z;
          }
        }
      }
    }

    spotX = Math.max(-cfg.boardSpotX, Math.min(cfg.boardSpotX, spotX));
    spotZ = Math.max(-cfg.boardSpotZ, Math.min(cfg.boardSpotZ, spotZ));

    // У стены зажатая точка может оказаться за игроком/внутри его капсулы —
    // игрок наезжает на приклеенный мяч, и солвер выстреливает его. Держим
    // точку не ближе контакта от центра игрока: впереди — вдоль взгляда,
    // у стены — сбоку в сторону поля.
    {
      const minDist = cfg.radius + 0.4; // 0.66: капсула 0.34 + мяч 0.26 + запас
      const dx = spotX - player.position.x;
      const dz = spotZ - player.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < minDist) {
        const aheadX = Math.sin(player.facing);
        const aheadZ = Math.cos(player.facing);
        if (dist > 1e-4 && dx * aheadX + dz * aheadZ > 0) {
          spotX = player.position.x + (dx / dist) * minDist;
          spotZ = player.position.z + (dz / dist) * minDist;
        } else {
          const rightX = -Math.cos(player.facing);
          const rightZ = Math.sin(player.facing);
          const candA = { x: player.position.x + rightX * minDist, z: player.position.z + rightZ * minDist };
          const candB = { x: player.position.x - rightX * minDist, z: player.position.z - rightZ * minDist };
          const toCenter = (c) => Math.hypot(c.x, c.z);
          const chosen = toCenter(candA) <= toCenter(candB) ? candA : candB;
          spotX = chosen.x;
          spotZ = chosen.z;
        }
        spotX = Math.max(-cfg.boardSpotX, Math.min(cfg.boardSpotX, spotX));
        spotZ = Math.max(-cfg.boardSpotZ, Math.min(cfg.boardSpotZ, spotZ));
      }
    }

    // Приклеить: скорость мяча = скорость игрока + коррекция к точке
    // (усиление glueGain, потолок glueMaxCorr). На точке мяч едет ровно
    // со скоростью игрока; после приёма/толчка коррекция возвращает его
    // спереди за доли секунды. Позицию не телепортируем (см. шапку), а
    // скорость ставим сразу: плавная доводка на развороте срезала путь
    // мяча через игрока — солвер выстреливал его (проверено замерами).
    const pvX = player.velocity?.x ?? 0;
    const pvZ = player.velocity?.z ?? 0;
    let corrX = (spotX - ballPos.x) * cfg.glueGain;
    let corrZ = (spotZ - ballPos.z) * cfg.glueGain;
    const corrLen = Math.hypot(corrX, corrZ);
    if (corrLen > cfg.glueMaxCorr) {
      corrX *= cfg.glueMaxCorr / corrLen;
      corrZ *= cfg.glueMaxCorr / corrLen;
    }
    this._ball.setGlueVelocity?.(pvX + corrX, pvZ + corrZ);
  }

  _setPossession(owned) {
    if (this._possessed === owned) return;
    this._possessed = owned;
    this._onPossessionChange?.(owned);
  }
}
