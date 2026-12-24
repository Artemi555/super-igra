// matchState.js — игровые состояния матча (TASK 16).
//
// Поток: MatchStart -> Kickoff -> InPlay -> Goal -> Restart -> Kickoff -> ...
// Пауза (MatchPaused) прерывает любое состояние и возвращается в него;
// MatchFinished — терминальное (финал по таймеру подключит TASK 17).
//
// Модуль чистый (без Three/DOM): на вход — dt и снимок мяча, на выход —
// переходы через колбэки. Восстановление расстановки (телепорт игроков на
// точки и мяч в центр) делает main по onStateChange('restart') — здесь
// только машина состояний и фиксация гола по пересечению линии ворот.
//
// Поведение игроков по состояниям (политики ниже использует main):
//   canPlayersMove — можно двигаться: Kickoff (подойти к мячу) и InPlay;
//   canActWithBall — пас/удар/ведение: только InPlay (в Kickoff касание
//   мяча само переводит состояние в InPlay).

export const MATCH_STATES = Object.freeze({
  MATCH_START: 'match-start',
  KICKOFF: 'kickoff',
  IN_PLAY: 'in-play',
  GOAL: 'goal',
  RESTART: 'restart',
  MATCH_PAUSED: 'match-paused',
  MATCH_FINISHED: 'match-finished',
});

/** Можно ли футболистам двигаться в этом состоянии (Kickoff — да, к мячу). */
export function canPlayersMove(state) {
  return state === MATCH_STATES.IN_PLAY || state === MATCH_STATES.KICKOFF;
}

/** Можно ли вести/пасовывать/бить: только в чистой игре. */
export function canActWithBall(state) {
  return state === MATCH_STATES.IN_PLAY;
}

const DEFAULT_CONFIG = Object.freeze({
  matchStartDuration: 0.8,
  goalDuration: 2.2,
  restartDuration: 0.8,
  kickoffTouchSpeed: 0.8,
  goalLineX: 20,
  goalWidth: 6,
  goalHeight: 2.2,
});

/**
 * Определить гол по пересечению плоскости ворот между двумя снимками мяча.
 * @param {{x:number,y:number,z:number}} prev предыдущая позиция
 * @param {{x:number,y:number,z:number}} pos текущая позиция
 * @param {object} [dims] {goalLineX, goalWidth, goalHeight}
 * @returns {{team:'home'|'away', side:1|-1}|null}
 *   crossing east (+X) — гол ДОМАШНИХ (они атакуют восток и бьют в ворота гостей),
 *   crossing west (−X) — гол ГОСТЕЙ.
 */
export function detectGoal(prev, pos, dims = {}) {
  const lineX = dims.goalLineX ?? DEFAULT_CONFIG.goalLineX;
  const halfWidth = (dims.goalWidth ?? DEFAULT_CONFIG.goalWidth) / 2;
  const height = dims.goalHeight ?? DEFAULT_CONFIG.goalHeight;

  let side = 0;
  if (prev.x < lineX && pos.x >= lineX) side = 1;
  else if (prev.x > -lineX && pos.x <= -lineX) side = -1;
  else return null;

  // Интерполируем точку пересечения плоскости ворот — честнее по углам
  const t = (side * lineX - prev.x) / (pos.x - prev.x);
  const zCross = prev.z + (pos.z - prev.z) * t;
  const yCross = prev.y + (pos.y - prev.y) * t;
  if (Math.abs(zCross) >= halfWidth || yCross >= height || yCross < 0) return null;

  return { team: side === 1 ? 'home' : 'away', side };
}

export class MatchState {
  /**
   * @param {object} [config] длительности состояний и размеры ворот
   * @param {object} [callbacks]
   * @param {(next:string, previous:string)=>void} [callbacks.onStateChange]
   * @param {(team:string, info:object)=>void} [callbacks.onGoal]
   */
  constructor(config = {}, callbacks = {}) {
    this._cfg = { ...DEFAULT_CONFIG, ...config };
    this._onStateChange = callbacks.onStateChange ?? null;
    this._onGoal = callbacks.onGoal ?? null;
    this._state = MATCH_STATES.MATCH_START;
    this._stateBeforePause = null;
    this._stateTime = 0;
    this._prevBallPos = null;
  }

  get state() {
    return this._state;
  }

  get stateTime() {
    return this._stateTime;
  }

  get isPaused() {
    return this._state === MATCH_STATES.MATCH_PAUSED;
  }

  /** Старт матча: состояние MatchStart, таймеры с нуля. */
  start() {
    this._prevBallPos = null;
    this._stateBeforePause = null;
    this._setState(MATCH_STATES.MATCH_START);
    return this._state;
  }

  /** Полный сброс для рематча (TASK 17/18): снова MatchStart. */
  reset() {
    return this.start();
  }

  pause() {
    if (this.isPaused || this._state === MATCH_STATES.MATCH_FINISHED) return false;
    this._stateBeforePause = this._state;
    this._setState(MATCH_STATES.MATCH_PAUSED);
    return true;
  }

  resume() {
    if (!this.isPaused) return false;
    const back = this._stateBeforePause ?? MATCH_STATES.IN_PLAY;
    this._stateBeforePause = null;
    this._setState(back);
    return true;
  }

  finish() {
    if (this._state === MATCH_STATES.MATCH_FINISHED) return false;
    this._stateBeforePause = null;
    this._setState(MATCH_STATES.MATCH_FINISHED);
    return true;
  }

  /**
   * Шаг машины состояний.
   * @param {number} dt секунды
   * @param {object} [context]
   * @param {{x:number,y:number,z:number}} [context.ballPosition] снимок мяча (для гола/касания)
   * @param {number} [context.ballSpeed] скорость мяча (касание в разводке)
   * @param {boolean} [context.ballTouched] кто-то уже владеет мячом (касание в разводке)
   * @returns {string} текущее состояние после шага
   */
  update(dt, context = {}) {
    if (!(dt > 0) || this.isPaused || this._state === MATCH_STATES.MATCH_FINISHED) {
      if (context.ballPosition) this._prevBallPos = { ...context.ballPosition };
      return this._state;
    }
    this._stateTime += dt;

    const ballPos = context.ballPosition ?? null;

    // Гол фиксируем только в чистой игре, по пересечению плоскости ворот
    if (this._state === MATCH_STATES.IN_PLAY && ballPos && this._prevBallPos) {
      const goal = detectGoal(this._prevBallPos, ballPos, this._cfg);
      if (goal) {
        this._prevBallPos = { ...ballPos };
        this._setState(MATCH_STATES.GOAL);
        this._onGoal?.(goal.team, goal);
        return this._state;
      }
    }
    if (ballPos) this._prevBallPos = { ...ballPos };

    switch (this._state) {
      case MATCH_STATES.MATCH_START:
        if (this._stateTime >= this._cfg.matchStartDuration) {
          this._setState(MATCH_STATES.KICKOFF);
        }
        break;
      case MATCH_STATES.KICKOFF: {
        const touched = context.ballTouched
          || (context.ballSpeed ?? 0) > this._cfg.kickoffTouchSpeed;
        if (touched) this._setState(MATCH_STATES.IN_PLAY);
        break;
      }
      case MATCH_STATES.GOAL:
        if (this._stateTime >= this._cfg.goalDuration) {
          this._setState(MATCH_STATES.RESTART);
        }
        break;
      case MATCH_STATES.RESTART:
        if (this._stateTime >= this._cfg.restartDuration) {
          this._setState(MATCH_STATES.KICKOFF);
        }
        break;
      default:
        break; // IN_PLAY ждёт гола или finish()/pause() извне
    }
    return this._state;
  }

  _setState(next) {
    const previous = this._state;
    if (previous === next) return;
    this._state = next;
    this._stateTime = 0;
    this._onStateChange?.(next, previous);
  }
}
