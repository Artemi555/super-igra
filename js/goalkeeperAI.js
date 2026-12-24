// goalkeeperAI.js — ИИ вратаря (TASK 15; выделен из playerAI по архитектуре AGENTS).
//
// Режимы:
//   position — позиционирование: точка на линии «мяч ↔ ворота», выход из ворот
//              растёт по мере приближения мяча, смещение по Z за мячом;
//   react    — идёт удар в створ: точка перехвата траектории у линии ворот
//              (прогноз пересечения плоскости ворот по скорости мяча);
//   dive     — удар в дальнюю часть створа и близко по времени: бросок
//              (анимацию dive запускает main по action {type:'dive'}).
//
// Ловля: когда мяч медленно и рядом — action {type:'catch'}: main гасит
// скорость мяча и отдаёт владение вратарю (forceAcquire ведению). Быстрые и
// высокие удары вратарь отбивает корпусом (капсула в физике) — это отбивание.
// Телепортов нет: все передвижения — через PlayerMovement, как у полевых.
//
// Интерфейс update() совпадает с PlayerAI ({move, sprint, ..., mode, action}),
// поэтому игровой цикл в main не различает типы ИИ.

import { getAttackGoalSide } from './roster.js';
import { computeHomeInput } from './playerAI.js';

export const DEFAULT_GK_CONFIG = Object.freeze({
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
  // Выход на свободный мяч в штрафной (апгрейд-2)
  claimBoxDepth: 3.5,
  claimBoxHalfWidth: 5,
  claimMaxBallSpeed: 2.5,
  claimMaxDistance: 3.2,
  claimMargin: 1.2,
  distributeHoldTime: 0.6, // держит мяч после ловли, затем выносит вперёд
  reactSprintDistance: 1.2,
  positionSprintDistance: 3.5,
  gravity: 9.81,
  goalLineX: 20,
  halfLength: 20,
  halfWidth: 13,
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function mergeCfg(cfg = {}) {
  return { ...DEFAULT_GK_CONFIG, ...cfg };
}

/**
 * Прогноз пересечения мяча с плоскостью своих ворот.
 * @param {{position:{x:number,y:number,z:number}, velocity:{x:number,y:number,z:number}}} ball
 * @param {number} attackSide сторона атаки команды (+1 дом, −1 гости)
 * @param {object} [cfg]
 * @returns {{tGoal:number, zCross:number, yCross:number, ownGoalX:number}|null}
 *   null, если мяч не летит к своим воротам с достаточной скоростью
 */
export function predictBallCrossing(ball, attackSide, cfg = {}) {
  const c = mergeCfg(cfg);
  const vx = ball.velocity?.x ?? 0;
  if (vx * attackSide >= -c.minShotSpeedX) return null; // не к своим воротам / слишком медленно
  const ownGoalX = -attackSide * c.goalLineX;
  const tGoal = (ownGoalX - ball.position.x) / vx;
  if (!(tGoal > 0)) return null;
  return {
    tGoal,
    zCross: ball.position.z + (ball.velocity?.z ?? 0) * tGoal,
    yCross: ball.position.y + (ball.velocity?.y ?? 0) * tGoal - 0.5 * c.gravity * tGoal * tGoal,
    ownGoalX,
  };
}

/**
 * Целевая позиция вратаря: позиционирование, реакция на удар или бросок.
 * @param {{position:{x:number,z:number}}} state состояние movement вратаря
 * @param {{position:{x:number,y:number,z:number}, velocity:{x:number,y:number,z:number}}|null} ball
 * @param {object} [cfg] CONFIG.goalkeeper (+ размеры поля)
 * @param {string} [team]
 * @returns {{target:{x:number,z:number}, mode:'position'|'react'|'dive', crossing:object|null}}
 */
export function computeGoalkeeperTarget(state, ball, cfg = {}, team = 'home') {
  const c = mergeCfg(cfg);
  const side = getAttackGoalSide(team);
  const ownGoalX = -side * c.goalLineX;
  const goalHalf = c.goalWidth / 2;

  if (!ball) {
    return {
      target: { x: ownGoalX + side * c.stepOutBase, z: 0 },
      mode: 'position',
      crossing: null,
    };
  }

  // Позиционирование: выход из ворот и смещение за мячом растут с близостью мяча
  const distBallGoal = Math.hypot(ball.position.x - ownGoalX, ball.position.z);
  const close = clamp(1 - distBallGoal / c.closeRange, 0, 1);
  const stepOut = c.stepOutBase + close * (c.stepOutMax - c.stepOutBase);
  const zFactor = lerp(c.ballZFactorFar, c.ballZFactorClose, close);
  const baseTarget = {
    x: ownGoalX + side * stepOut,
    z: clamp(ball.position.z * zFactor, -c.maxZ, c.maxZ),
  };

  // Реакция на удар в створ (прогноз пересечения линии ворот)
  const crossing = predictBallCrossing(ball, side, c);
  const shotOnTarget = crossing
    && crossing.tGoal <= 1.6
    && Math.abs(crossing.zCross) <= goalHalf + c.saveZoneMargin
    && crossing.yCross <= c.goalHeight + 0.45
    && crossing.yCross > -0.2;

  if (!shotOnTarget) {
    return { target: baseTarget, mode: 'position', crossing };
  }

  const lateralDist = Math.abs(crossing.zCross - state.position.z);
  if (crossing.tGoal <= c.diveTriggerTime && lateralDist >= c.diveLateralThreshold) {
    return {
      target: {
        x: baseTarget.x + side * 0.4,
        z: clamp(crossing.zCross, -(goalHalf + 0.7), goalHalf + 0.7),
      },
      mode: 'dive',
      crossing,
    };
  }

  return {
    target: {
      x: baseTarget.x,
      z: clamp(crossing.zCross, -(goalHalf + 0.4), goalHalf + 0.4),
    },
    mode: 'react',
    crossing,
  };
}

export class GoalkeeperAI {
  /**
   * @param {{team?:string, home?:{x:number,z:number}}} [options]
   * @param {object} [config] CONFIG.goalkeeper (+ goalLineX/halfLength/halfWidth)
   */
  constructor({ team = 'home', home = null } = {}, config = {}) {
    this._team = team;
    this._home = home ? { x: home.x, z: home.z } : null;
    this._cfg = mergeCfg(config);
    this._prevMode = 'position';
    this._diveCooldown = 0;
    this._catchCooldown = 0;
    this._holdTime = 0;
  }

  get team() {
    return this._team;
  }

  /**
   * Команда ввода вратаря на кадр (формат PlayerAI.update) + намерения:
   * action {type:'dive', direction} — в момент перехода в бросок;
   * action {type:'catch'} — мяч медленно и рядом: ловить.
   * @param {{position:{x:number,z:number}}} state состояние movement
   * @param {object} [context] {ballPosition, ballVelocity, dt}
   */
  update(state, context = {}) {
    const c = this._cfg;
    const dt = context.dt ?? 1 / 60;
    this._diveCooldown = Math.max(0, this._diveCooldown - dt);
    this._catchCooldown = Math.max(0, this._catchCooldown - dt);

    const ball = context.ballPosition
      ? {
          position: context.ballPosition,
          velocity: context.ballVelocity ?? { x: 0, y: 0, z: 0 },
        }
      : null;

    let { target, mode, crossing } = computeGoalkeeperTarget(state, ball, c, this._team);
    const side = getAttackGoalSide(this._team);

    // Выход на свободный мяч (апгрейд-2): мяч свободен, не быстр, в штрафной
    // и вратарь ближайший к нему с запасом — выходим и забираем («claim»),
    // вместо ожидания на линии, где мяч подберёт соперник.
    if (ball && !context.ballOwnerTeam) {
      const ownGoalX0 = -side * c.goalLineX;
      const ballSpeed = Math.hypot(ball.velocity?.x ?? 0, ball.velocity?.z ?? 0);
      const inBox = Math.abs(ball.position.x - ownGoalX0) <= c.claimBoxDepth
        && Math.abs(ball.position.z) <= c.claimBoxHalfWidth;
      const gkDist = Math.hypot(ball.position.x - state.position.x, ball.position.z - state.position.z);
      let nearestOppDist = Infinity;
      for (const opp of context.opponents ?? []) {
        nearestOppDist = Math.min(
          nearestOppDist,
          Math.hypot(opp.position.x - ball.position.x, opp.position.z - ball.position.z),
        );
      }
      if (inBox && ballSpeed <= c.claimMaxBallSpeed && gkDist <= c.claimMaxDistance
        && gkDist <= nearestOppDist - c.claimMargin) {
        target = {
          x: ball.position.x + (ball.velocity?.x ?? 0) * 0.35,
          z: ball.position.z + (ball.velocity?.z ?? 0) * 0.35,
        };
        mode = 'claim';
      }
    }

    let action = null;

    // Распределение после ловли: вратарь держит мяч недолго и выносит его
    // вперёд (action distribute исполняет main). Без этого вратарь стоял
    // с мячом у ворот до потери/вечной перепасовки у штрафной.
    const holdingBall = ball
      && context.ballOwnerTeam === this._team
      && Math.hypot(ball.position.x - state.position.x, ball.position.z - state.position.z) < 1.6;
    this._holdTime = holdingBall ? this._holdTime + dt : 0;
    if (holdingBall && this._holdTime >= c.distributeHoldTime) {
      action = { type: 'distribute' };
      this._holdTime = 0;
    }

    // Бросок: событие перехода в dive, не чаще раза в diveCooldown
    if (mode === 'dive' && this._prevMode !== 'dive' && this._diveCooldown <= 0) {
      action = {
        type: 'dive',
        direction: (crossing?.zCross ?? 0) >= state.position.z ? 1 : -1,
      };
      this._diveCooldown = c.diveCooldown;
    }
    this._prevMode = mode;

    // Ловля: мяч рядом, не проходит сквозь вратаря, скорость умеренная, впереди линии ворот
    if (ball && !holdingBall && this._catchCooldown <= 0) {
      const dx = ball.position.x - state.position.x;
      const dz = ball.position.z - state.position.z;
      const horizDist = Math.hypot(dx, dz);
      const speed = Math.hypot(ball.velocity?.x ?? 0, ball.velocity?.y ?? 0, ball.velocity?.z ?? 0);
      const ownGoalX = -side * c.goalLineX;
      const inFrontOfLine = (ball.position.x - ownGoalX) * side >= -0.3;
      const toKeeperLen = horizDist;
      const towardKeeper = toKeeperLen > 1e-6
        ? ((ball.velocity?.x ?? 0) * -dx + (ball.velocity?.z ?? 0) * -dz) / toKeeperLen
        : 0;
      if (
        horizDist <= c.catchRadius
        && speed <= c.catchMaxSpeed
        && ball.position.y < c.goalHeight
        && inFrontOfLine
        && (towardKeeper > 0 || speed < 4)
      ) {
        action = { type: 'catch' };
        this._catchCooldown = c.catchCooldown;
      }
    }

    const input = computeHomeInput(state, target, {
      ...c,
      sprintDistance: mode === 'position' ? c.positionSprintDistance : c.reactSprintDistance,
    });
    return { ...input, target, mode, action, crossing };
  }
}
