// dribbleController.js — ведение мяча игроком (TASK 07; модель v5 «приклеенный»).
//
// По прямой жалобе пользователя пружинные модели v3/v4 отменены: мяч при
// ведении ПРИКЛЕЕН спереди игрока. Пока владение живо и мяч у земли, каждый
// кадр скорость мяча ставится равной скорости точки перед ним (упреждение
// по её переносу и вращению на развороте) плюс коррекции к ней
// (BallPhysics.setGlueVelocity): в установившемся режиме ошибка
// ноль — мяч ровно спереди и едет вместе с игроком, позиция при этом идёт
// через обычную физику (телепорт солверу не нравится — проверено замерами).
// Никакого отставания, перелётов, отскоков от ног и метаний на поворотах.
//
// Точка: перед игроком по facing, плечо растёт со скоростью
// (spotBase + spotPerSpeed·speed, кап spotMax): на джоге мяч у ног,
// на спринте — отбит дальше вперёд (но по-прежнему приклеен). Направление
// и плечо точки идут мгновенно за facing/скоростью: сглаживание точки
// давало отставание мяча на развороте, поэтому базовая скорость мяча —
// скорость самой точки (упреждение, glueFeedforward): мяч едет по дуге
// разворота вместе с точкой и не отстаёт от игрока. У бортов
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
      closeGripRadius: 0.95, // у самого тела (контакт 0.86) мяч цепляется даже вскользь
      closeGripSpeed: 14, // потолок скорости «липкого» контакта вплотную, м/с
      glueFeedforward: 1, // доля скорости точки в базовой скорости мяча (1 = точка едет как жёсткое тело)
      glueFeedforwardMax: 12, // потолок упреждающей скорости точки, м/с
      spotSmooth: 0, // 0 = плечо точки мгновенно за скоростью игрока (без отставания)
      spotTurnRate: 0, // 0 = направление точки мгновенно за facing (без отставания на развороте)
      spotTurnStillFactor: 0, // не используется при spotTurnRate=0
      boardSpotX: 26.8, // полполя 28 минус 1.2 (CONFIG.dribbling): точка у бортов целит в поле
      boardSpotZ: 16.8, // полширины 18 минус 1.2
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
    this._prevSpotX = 0;
    this._prevSpotZ = 0;
    this._prevSpotReady = false;
    this._expectedGlueSpeed = 0;
  }

  get hasPossession() {
    return this._possessed;
  }

  /** Отпустить владение по своей воле (пас/удар): мяч свободен с этого кадра. */
  release() {
    this._setPossession(false);
    this._loseTimer = 0;
    this._spotReady = false;
    this._prevSpotReady = false;
    this._expectedGlueSpeed = 0;
    // Иначе пасующий подбирает свой же пас в следующем кадре (мяч ещё в
    // радиусе подбора), и передача превращается в ведение дальше.
    this._acquireBlockTimer = this._cfg.acquireBlockTime;
  }

  reset() {
    this._setPossession(false);
    this._acquireBlockTimer = 0;
    this._loseTimer = 0;
    this._spotReady = false;
    this._prevSpotReady = false;
    this._expectedGlueSpeed = 0;
  }

  /**
   * Принудительно взять мяч (ловля вратаря, TASK 15): без проверок скорости
   * и высоты — вызывающий уже погасил скорость мяча под ловлю.
   */
  forceAcquire() {
    this._setPossession(true);
    this._loseTimer = 0;
    this._spotReady = false;
    this._prevSpotReady = false;
    this._expectedGlueSpeed = 0;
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

    let justAcquired = false;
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
      // «Цепкость» приёма (жалоба: мяч перестал цепляться):
      // 1) по относительной скорости — мяч у ног, уходящий от бегущего игрока
      //    с той же скоростью, цепляется сразу, а не когда трение замедлит его;
      // 2) вплотную у тела — мяч как будто коснулся ноги/корпуса: липнет даже
      //    вскользь и на скорости до closeGripSpeed (быстрый пас у тела).
      const relSpeed = Math.hypot(
        ballVel.x - (player.velocity?.x ?? 0),
        ballVel.z - (player.velocity?.z ?? 0),
      );
      const relativeGrip = relSpeed <= cfg.acquireMaxSpeed;
      const closeGrip = distance <= (cfg.closeGripRadius ?? 0) &&
        ballSpeed <= Math.max(cfg.closeGripSpeed ?? 0, cfg.loseSpeed, (player.speed ?? 0) + 7);
      const canAcquire =
        this._acquireBlockTimer <= 0 &&
        distance <= cfg.acquireRadius &&
        (ballSpeed <= speedLimit || comingToPlayer || relativeGrip || closeGrip) &&
        ballPos.y < cfg.radius + 0.6;
      if (canAcquire) {
        this._setPossession(true);
        this._loseTimer = 0;
        this._spotReady = false; // точка стартует от идеальной, без рывка из прошлой жизни
        this._prevSpotReady = false;
        this._expectedGlueSpeed = 0;
        justAcquired = true;
      } else {
        return;
      }
    }

    // Потеря владения: слишком быстр (удар/отскок от борда) или высоко — сразу.
    // Порог честный к скорости самого игрока: приклеенный мяч на спринте едет
    // с его скоростью, а солвер на контактах добавляет всплески — это не потеря.
    // Далеко — с льготой: владение живо, пока не истечёт loseGraceTime.
    // В кадре захвата скорость ещё входящая (приклейка применится ниже в этом
    // же кадре и погасит её): быстрый приём не должен мгновенно теряться.
    const loseSpeedLimit = Math.max(cfg.loseSpeed, (player.speed ?? 0) + 7, this._expectedGlueSpeed || 0);
    if (!justAcquired && (ballSpeed > loseSpeedLimit || ballPos.y > 1.6)) {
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
      this._prevSpotReady = false;
      this._expectedGlueSpeed = 0;
      return;
    }

    // Точка приклеивания: спереди игрока, плечо растёт со скоростью. При
    // spotTurnRate/spotSmooth = 0 направление и плечо мгновенно за
    // facing/скоростью (без отставания на развороте); сглаживание оставлено
    // только как отключаемая опция конфига.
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
    //
    // Упреждение точки (glueFeedforward): базовая скорость — не скорость
    // центра игрока, а скорость самой точки спереди (перенос + вращение
    // по дуге разворота, взятая конечной разностью мировой точки).
    // Без неё на резком развороте мяч отставал от facing: точка уходила
    // по дуге быстрее, чем коррекция (потолок 6 м/с) успевала догонять.
    const pvX = player.velocity?.x ?? 0;
    const pvZ = player.velocity?.z ?? 0;
    let baseX = pvX;
    let baseZ = pvZ;
    const ff = Math.max(0, Math.min(1, cfg.glueFeedforward ?? 0));
    // Скорость именно ИДЕАЛЬНОЙ точки (игрок + ahead·lead, до бордовых
    // клампов и отодвигания от соперников): конечная точка у стенки прыгает
    // (кламп против enforcement), и её разность давала всплески скорости.
    const idealSpotX = player.position.x + this._aheadX * this._leadCur;
    const idealSpotZ = player.position.z + this._aheadZ * this._leadCur;
    if (ff > 0 && this._prevSpotReady) {
      let ffX = (idealSpotX - this._prevSpotX) / dt;
      let ffZ = (idealSpotZ - this._prevSpotZ) / dt;
      const ffLen = Math.hypot(ffX, ffZ);
      const ffMax = cfg.glueFeedforwardMax ?? 0;
      if (ffMax > 0 && ffLen > ffMax) {
        ffX *= ffMax / ffLen;
        ffZ *= ffMax / ffLen;
      }
      baseX = pvX * (1 - ff) + ffX * ff;
      baseZ = pvZ * (1 - ff) + ffZ * ff;
      // Честный потолок потери: приклеенный мяч законно едет со скоростью
      // точки (на развороте это перенос + дуга, до ~16 м/с) — это не потеря.
      this._expectedGlueSpeed = Math.hypot(ffX, ffZ) + (cfg.glueMaxCorr ?? 0) + 3;
    }
    this._prevSpotX = idealSpotX;
    this._prevSpotZ = idealSpotZ;
    this._prevSpotReady = true;
    let corrX = (spotX - ballPos.x) * cfg.glueGain;
    let corrZ = (spotZ - ballPos.z) * cfg.glueGain;
    const corrLen = Math.hypot(corrX, corrZ);
    if (corrLen > cfg.glueMaxCorr) {
      corrX *= cfg.glueMaxCorr / corrLen;
      corrZ *= cfg.glueMaxCorr / corrLen;
    }
    this._ball.setGlueVelocity?.(baseX + corrX, baseZ + corrZ);
  }

  _setPossession(owned) {
    if (this._possessed === owned) return;
    this._possessed = owned;
    this._onPossessionChange?.(owned);
  }
}
