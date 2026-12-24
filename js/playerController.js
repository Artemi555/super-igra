// playerController.js — ввод управляемого игрока (TASK 01: сбор состояния клавиш).
//
// ВАЖНО (по GAMEPLAN): движение персонажа по полю — TASK 05, когда появится
// 3D-модель (TASK 03) и анимации (TASK 04). Здесь реализован только честный
// слой ввода: какие клавиши зажаты и какой нормированный вектор движения
// из них получается. Этот же вектор позже будет использовать контроллер
// движения, ничего переделывать не придётся.
//
// Модуль намеренно не зависит от Three.js: вектор возвращается обычным объектом.

/** Клавиши, которые игра перехватывает у браузера (чтобы страница не скроллилась). */
export const GAME_CODES = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ShiftLeft', 'ShiftRight',
  'KeyE', 'KeyQ', 'KeyF', 'KeyP', 'KeyC', 'KeyG', 'KeyR', 'KeyT',
  'Space', 'Escape',
]);

export class PlayerController {
  /**
   * @param {EventTarget} [target] окно браузера или фейковый источник в тестах
   */
  constructor(target = globalThis) {
    this._target = target;
    this._keys = new Set();

    /** Необязательный колбэк: вызывается со снимком состояния при каждом изменении клавиш. */
    this.onStateChange = null;

    this._onKeyDown = (event) => {
      if (GAME_CODES.has(event.code)) event.preventDefault?.();
      if (!this._keys.has(event.code)) {
        this._keys.add(event.code);
        this._notify();
      }
    };

    this._onKeyUp = (event) => {
      if (this._keys.delete(event.code)) this._notify();
    };

    // Если вкладка потеряла фокус, клавиши не должны «залипать».
    this._onBlur = () => {
      if (this._keys.size > 0) {
        this._keys.clear();
        this._notify();
      }
    };

    this._target.addEventListener?.('keydown', this._onKeyDown);
    this._target.addEventListener?.('keyup', this._onKeyUp);
    this._target.addEventListener?.('blur', this._onBlur);
  }

  dispose() {
    this._target.removeEventListener?.('keydown', this._onKeyDown);
    this._target.removeEventListener?.('keyup', this._onKeyUp);
    this._target.removeEventListener?.('blur', this._onBlur);
  }

  isDown(code) {
    return this._keys.has(code);
  }

  get sprint() {
    return this._keys.has('ShiftLeft') || this._keys.has('ShiftRight');
  }

  /**
   * Нормированный вектор движения по WASD.
   * Соглашение: W = вперёд = -Z, S = назад = +Z, A = влево = -X, D = вправо = +X.
   * Диагонали нормируются, чтобы скорость по диагонали не была выше прямой.
   */
  getMoveVector() {
    const x =
      (this._keys.has('KeyD') ? 1 : 0) - (this._keys.has('KeyA') ? 1 : 0);
    const z =
      (this._keys.has('KeyS') ? 1 : 0) - (this._keys.has('KeyW') ? 1 : 0);

    const length = Math.hypot(x, z);
    if (length === 0) return { x: 0, z: 0 };
    return { x: x / length, z: z / length };
  }

  /** Снимок для HUD и ИИ: состояние действий одной строкой. */
  getStateSnapshot() {
    return {
      forward: this._keys.has('KeyW'),
      back: this._keys.has('KeyS'),
      left: this._keys.has('KeyA'),
      right: this._keys.has('KeyD'),
      sprint: this.sprint,
      pass: this._keys.has('KeyE'),
      passCall: this._keys.has('KeyC'), // отдельная кнопка: пас / попросить мяч у партнёра
      switchPlayer: this._keys.has('KeyQ'),
      skill: this._keys.has('KeyF'),
      fakeShot: this._keys.has('KeyG'), // ложный удар с мячом (отмена замаха + финт)
      rainbow: this._keys.has('KeyR'), // радуга через соперника
      roulette: this._keys.has('KeyT'), // марсельская рулетка с разворотом
      pause: this._keys.has('KeyP'),
      escape: this._keys.has('Escape'),
      shoot: this._keys.has('Space'),
      move: this.getMoveVector(),
    };
  }

  _notify() {
    this.onStateChange?.(this.getStateSnapshot());
  }
}
