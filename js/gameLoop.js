// gameLoop.js — игровой цикл на requestAnimationFrame (TASK 01).
// Скорость игры не привязана к FPS: системы получают deltaTime в секундах,
// а большие скачки (сворачивание вкладки) обрезаются через maxDeltaSeconds.
//
// Класс не зависит от Three.js и DOM, поэтому тестируется в Node:
// время и планировщик кадров можно подменять.

import { clamp, lerp } from './utils.js';

export class GameLoop {
  /**
   * @param {object} [options]
   * @param {(dt:number, elapsed:number)=>void} [options.onTick]
   * @param {number} [options.maxDeltaSeconds]
   * @param {()=>number} [options.now] источник времени в мс (по умолчанию performance.now)
   * @param {(cb:(t:number)=>void)=>number} [options.requestFrame]
   * @param {(id:number)=>void} [options.cancelFrame]
   */
  constructor(options = {}) {
    this._onTick = options.onTick ?? (() => {});
    this._maxDelta = options.maxDeltaSeconds ?? 0.05;
    this._now = options.now ?? (() => performance.now());
    this._requestFrame =
      options.requestFrame ?? ((cb) => globalThis.requestAnimationFrame(cb));
    this._cancelFrame =
      options.cancelFrame ?? ((id) => globalThis.cancelAnimationFrame(id));

    this._running = false;
    this._handle = 0;
    this._lastTimestamp = null;

    // Статистика для HUD и диагностики.
    this._frames = 0;
    this._elapsed = 0;
    this._lastDelta = 0;
    this._fps = 0;

    this._frame = (timestamp) => {
      if (!this._running) return;

      const current =
        typeof timestamp === 'number' ? timestamp : this._now();

      let dt = 0;
      if (this._lastTimestamp !== null) {
        dt = clamp((current - this._lastTimestamp) / 1000, 0, this._maxDelta);
      }
      this._lastTimestamp = current;

      if (dt > 0) {
        const instantFps = 1 / dt;
        this._fps = this._fps === 0 ? instantFps : lerp(this._fps, instantFps, 0.08);
      }

      this._elapsed += dt;
      this._lastDelta = dt;
      this._frames += 1;

      this._onTick(dt, this._elapsed);
      this._handle = this._requestFrame(this._frame);
    };
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._lastTimestamp = null;
    this._handle = this._requestFrame(this._frame);
  }

  stop() {
    this._running = false;
    this._cancelFrame?.(this._handle);
  }

  get isRunning() {
    return this._running;
  }

  /** Снимок статистики для HUD (FPS, последний deltaTime, игровое время, кадры). */
  getStats() {
    return {
      fps: Math.round(this._fps),
      deltaMs: Math.round(this._lastDelta * 1000),
      elapsed: this._elapsed,
      frames: this._frames,
    };
  }
}
