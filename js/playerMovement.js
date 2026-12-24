// playerMovement.js — кинематика движения футболиста (TASK 05).
//
// Чистая логика без Three.js и DOM: на вход получает вектор ввода из
// PlayerController (WASD в мировых координатах) и dt, на выходе отдаёт
// позицию/скорость/направление. Один шаг:
//
//   целевая скорость = направление × maxSpeed (Shift — спринт)
//   скорость         = damp(скорость, целевая, lambda, dt)  // разгон/торможение
//   позиция         += скорость × dt                        // не зависит от FPS
//   направление      = поворот к вектору скорости с лимитом угловой скорости
//   границы поля     = кламп позиции, гашение скорости в стену
//
// main.js прикладывает результат к 3D-модели, скорость отдаёт в
// AnimationController.setSpeed(). Ведение мяча (TASK 07) будет опираться
// на ту же скорость и направление.

import { clamp, damp } from './utils.js';

export const DEFAULT_MOVEMENT_OPTIONS = Object.freeze({
  runSpeed: 4.3,          // м/с обычный бег
  sprintSpeed: 6.9,       // м/с с Shift
  accelerationLambda: 5.5, // скорость реакции на ввод (выше — резче разгон)
  brakeLambda: 8.5,        // скорость торможения без ввода
  turnRate: 9,             // рад/с — предел скорости поворота корпуса
  boundsMargin: 0.45,      // отступ от линий поля (радиус игрока + запас)
  startPosition: Object.freeze({ x: 0, z: 0 }),
  startFacing: 0,          // 0 = смотрит в +Z (к камере на старте)
});

function shortestAngleDiff(target, current) {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export class PlayerMovement {
  /**
   * @param {object} options
   * @param {number} options.halfLength половина длины поля по X
   * @param {number} options.halfWidth половина ширины поля по Z
   * @param {object} [options.tuning] DEFAULT_MOVEMENT_OPTIONS-совместимые значения
   */
  constructor({ halfLength, halfWidth, tuning = {} } = {}) {
    if (!(halfLength > 0) || !(halfWidth > 0)) {
      throw new Error('PlayerMovement: нужны halfLength и halfWidth поля');
    }
    this._halfLength = halfLength;
    this._halfWidth = halfWidth;
    this._options = { ...DEFAULT_MOVEMENT_OPTIONS, ...tuning };

    this.state = {
      position: { ...this._options.startPosition },
      velocity: { x: 0, z: 0 },
      facing: this._options.startFacing,
    };
  }

  get speed() {
    return Math.hypot(this.state.velocity.x, this.state.velocity.z);
  }

  /**
   * Один шаг движения.
   * @param {number} dt секунды
   * @param {{x:number, z:number}} moveVector мировое направление ввода (W=-Z, D=+X)
   * @param {boolean} sprint зажат Shift
   * @returns {{position:{x:number,z:number}, velocity:{x:number,z:number}, facing:number, speed:number}}
   */
  update(dt, moveVector, sprint = false) {
    if (!(dt > 0)) return this._snapshot();

    const o = this._options;
    let mx = moveVector?.x ?? 0;
    let mz = moveVector?.z ?? 0;
    const inputLength = Math.hypot(mx, mz);
    const hasInput = inputLength > 0.001;
    if (inputLength > 1) {
      mx /= inputLength;
      mz /= inputLength;
    }

    const maxSpeed = sprint ? o.sprintSpeed : o.runSpeed;
    const desiredX = hasInput ? mx * maxSpeed : 0;
    const desiredZ = hasInput ? mz * maxSpeed : 0;
    const lambda = hasInput ? o.accelerationLambda : o.brakeLambda;

    const v = this.state.velocity;
    v.x = damp(v.x, desiredX, lambda, dt);
    v.z = damp(v.z, desiredZ, lambda, dt);

    const p = this.state.position;
    p.x += v.x * dt;
    p.z += v.z * dt;

    // Поворот корпуса за направлением скорости (только когда реально движемся)
    const speed = Math.hypot(v.x, v.z);
    if (speed > 0.25) {
      const targetYaw = Math.atan2(v.x, v.z);
      const diff = shortestAngleDiff(targetYaw, this.state.facing);
      const maxTurn = o.turnRate * dt;
      this.state.facing += clamp(diff, -maxTurn, maxTurn);
      this.state.facing = Math.atan2(
        Math.sin(this.state.facing),
        Math.cos(this.state.facing),
      );
    }

    // Границы поля: не выходим за линии (и не входим в сетку ворот за линией)
    const boundX = this._halfLength - o.boundsMargin;
    const boundZ = this._halfWidth - o.boundsMargin;
    if (p.x > boundX) { p.x = boundX; v.x = Math.min(v.x, 0); }
    if (p.x < -boundX) { p.x = -boundX; v.x = Math.max(v.x, 0); }
    if (p.z > boundZ) { p.z = boundZ; v.z = Math.min(v.z, 0); }
    if (p.z < -boundZ) { p.z = -boundZ; v.z = Math.max(v.z, 0); }

    return this._snapshot();
  }

  _snapshot() {
    const { position, velocity, facing } = this.state;
    return {
      position: { ...position },
      velocity: { ...velocity },
      facing,
      speed: Math.hypot(velocity.x, velocity.z),
    };
  }
}
