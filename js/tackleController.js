// tackleController.js — отборы и подкаты (апгрейд-3).
//
// Два приёма отобрать мяч у носителя:
//   standing — отбор стоя: короткая дистанция, выше шанс, быстрое восстановление;
//   slide    — подкат: старт дальше, рывок к мячу; промах — игрок на земле
//              (downTimer ставит main), успех — мяч выбивается по инерции
//              подката, носитель спотыкается.
//
// Контроллер решает только «попытку»: геометрию пары (отбирающий/носитель),
// вероятность по ситуации (фронтальность, скорость носителя, движение
// отбирающего) и кулдауны. Исполнение исходов (владение, анимации, таймеры
// падения) — в main/harness, как у пасов и ударов (PassController/ShotController).
//
// Модуль не зависит от Three.js: состояния игроков — {position, velocity, facing, speed}.

export const DEFAULT_TACKLE_CONFIG = Object.freeze({
  standingRange: 1.5,
  standingCooldown: 0.7,
  standingBase: 0.52,
  slideRange: 2.6,
  slideCooldown: 2.2,
  slideBase: 0.45,
  pokeSpeed: 6.5,
});

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

export class TackleController {
  /**
   * @param {object} ballPhysics BallPhysics (Rapier): getPosition/getVelocity (нужны для дистанции до мяча)
   * @param {object} [config] CONFIG.tackle (+ rng — генератор случайных чисел для тестов)
   */
  constructor(ballPhysics, config = {}) {
    if (!ballPhysics) throw new Error('TackleController: ballPhysics не передан');
    this._ball = ballPhysics;
    this._cfg = { ...DEFAULT_TACKLE_CONFIG, ...config };
    this._rng = typeof config.rng === 'function' ? config.rng : Math.random;
    this._cdStanding = 0;
    this._cdSlide = 0;
  }

  /** Тиканье кулдаунов; вызывать каждый кадр для каждого игрока. */
  update(dt) {
    if (!(dt > 0)) return;
    this._cdStanding = Math.max(0, this._cdStanding - dt);
    this._cdSlide = Math.max(0, this._cdSlide - dt);
  }

  /** Доступен ли приём сейчас (для подсказок/ИИ-прикидок). */
  canTackle(type) {
    return type === 'slide' ? this._cdSlide <= 0 : this._cdStanding <= 0;
  }

  /**
   * Потратить кулдаун подката на «свободный» подкат без носителя рядом
   * (Space без мяча в main): рывок/анимация состоялись, но цели для
   * разрешения отбора нет. False — подкат ещё на кулдауне.
   */
  consumeSlideCooldown() {
    if (this._cdSlide > 0) return false;
    this._cdSlide = this._cfg.slideCooldown;
    return true;
  }

  /**
   * Попытаться отобрать мяч.
   * @param {'standing'|'slide'} type
   * @param {{tacklerState:object, carrierState:object}} args состояния из movement (position/velocity/facing/speed)
   * @returns {{attempted:boolean, success:boolean, reason?:string, probability?:number,
   *   dashDir?:{x,z}, pokeVelocity?:{x,z}}}
   *   dashDir — куда рывком идти при подкате (main ставит dashTimer);
   *   pokeVelocity — скорость мяча после успешного подката (main ставит setVelocity).
   */
  tryTackle(type, { tacklerState, carrierState } = {}) {
    const cfg = this._cfg;
    const slide = type === 'slide';
    if (slide ? this._cdSlide > 0 : this._cdStanding > 0) {
      return { attempted: false, success: false, reason: 'cooldown' };
    }
    if (!tacklerState || !carrierState) {
      return { attempted: false, success: false, reason: 'no-states' };
    }

    const ballPos = this._ball.getPosition();
    const dx = ballPos.x - tacklerState.position.x;
    const dz = ballPos.z - tacklerState.position.z;
    const distToBall = Math.hypot(dx, dz);
    const range = slide ? cfg.slideRange : cfg.standingRange;
    if (distToBall > range) {
      return { attempted: false, success: false, reason: 'range' };
    }

    // Фронтальность: куда смотрит отбирающий относительно мяча (ahead = (sin f, cos f))
    const aheadX = Math.sin(tacklerState.facing ?? 0);
    const aheadZ = Math.cos(tacklerState.facing ?? 0);
    const dirToBall = distToBall > 1e-6 ? { x: dx / distToBall, z: dz / distToBall } : { x: aheadX, z: aheadZ };
    const frontness = aheadX * dirToBall.x + aheadZ * dirToBall.z; // 1 — мяч строго впереди

    let p = slide ? cfg.slideBase : cfg.standingBase;
    if (frontness > 0.5) p += 0.15;       // идём в мяч лицом — надёжнее
    else if (frontness < 0) p -= 0.2;     // мяч за спиной — почти мимо во всём
    const carrierSpeed = carrierState.speed ?? Math.hypot(carrierState.velocity?.x ?? 0, carrierState.velocity?.z ?? 0);
    if (carrierSpeed > 4.2) p -= 0.1;     // быстрого носителя тяжелее зацепить
    const tacklerSpeed = tacklerState.speed ?? Math.hypot(tacklerState.velocity?.x ?? 0, tacklerState.velocity?.z ?? 0);
    if (tacklerSpeed < 0.8) p -= 0.05;    // с места выпад слабее
    p = clamp(p, 0.05, 0.9);

    if (slide) this._cdSlide = cfg.slideCooldown;
    else this._cdStanding = cfg.standingCooldown;

    const success = this._rng() < p;
    const result = { attempted: true, success, probability: p };
    if (slide) {
      result.dashDir = { x: dirToBall.x, z: dirToBall.z };
      if (success) {
        // Мяч уходит в сторону бега носителя, подмешанную с направлением подката
        const cvx = carrierState.velocity?.x ?? 0;
        const cvz = carrierState.velocity?.z ?? 0;
        const px = cvx * 0.55 + dirToBall.x * 7;
        const pz = cvz * 0.55 + dirToBall.z * 7;
        const len = Math.hypot(px, pz) || 1;
        result.pokeVelocity = {
          x: (px / len) * cfg.pokeSpeed,
          z: (pz / len) * cfg.pokeSpeed,
        };
      }
    }
    return result;
  }
}
