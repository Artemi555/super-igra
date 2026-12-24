// playerSwitcher.js — переключение управляемого игрока (TASK 10, клавиша Q).
//
// Логика выбора: ближайший к мячу среди остальных футболистов команды —
// так в футбольных играх Q всегда приводит к тому, кто может отобрать
// или подобрать мяч. Переключение не трогает владение мячом: dribble-
// контроллеры футболистов живут независимо от того, кем управляет игрок,
// поэтому потеря контроля из-за смены невозможна по построению.
//
// Модуль чистый: футболисты — объекты с position {x,z} (или вложенным
// movement.state.position), мяч — через колбэк getBallPosition.

function positionOf(player) {
  return player.position ?? player.movement?.state?.position ?? { x: 0, z: 0 };
}

export class PlayerSwitcher {
  /**
   * @param {Array<object>} players футболисты команды (порядок = цикл switchNext)
   * @param {object} [callbacks]
   * @param {() => {x:number,z:number}} [callbacks.getBallPosition]
   * @param {(next:object, previous:object|null) => void} [callbacks.onSwitch]
   */
  constructor(players = [], callbacks = {}) {
    this._players = [...players];
    this._controlledIndex = this._players.length > 0 ? 0 : -1;
    this._getBallPosition = callbacks.getBallPosition ?? (() => ({ x: 0, z: 0 }));
    this._onSwitch = callbacks.onSwitch ?? null;
  }

  /** Все зарегистрированные футболисты (копия массива). */
  get players() {
    return [...this._players];
  }

  /** Сейчас управляемый футболист (или null, если никого нет). */
  get controlled() {
    return this._controlledIndex >= 0 ? this._players[this._controlledIndex] : null;
  }

  get controlledIndex() {
    return this._controlledIndex;
  }

  isControlled(player) {
    return this.controlled === player;
  }

  /**
   * Явно выбрать управляемого (индекс или объект футболиста).
   * @returns {object|null} новый управляемый или null при невалидном индексе
   */
  setControlled(indexOrPlayer) {
    const index = typeof indexOrPlayer === 'number'
      ? indexOrPlayer
      : this._players.indexOf(indexOrPlayer);
    if (index < 0 || index >= this._players.length) return null;
    return this._setIndex(index);
  }

  /** Q: ближайший к мячу, кроме текущего. @returns {object|null} новый управляемый */
  switchToNearestToBall() {
    if (this._players.length <= 1) return null;
    const ball = this._getBallPosition();
    let bestIndex = -1;
    let bestDistanceSq = Infinity;
    for (let i = 0; i < this._players.length; i++) {
      if (i === this._controlledIndex) continue;
      const p = positionOf(this._players[i]);
      const dSq = (p.x - ball.x) ** 2 + (p.z - ball.z) ** 2;
      if (dSq < bestDistanceSq) {
        bestDistanceSq = dSq;
        bestIndex = i;
      }
    }
    return bestIndex >= 0 ? this._setIndex(bestIndex) : null;
  }

  /** Следующий по списку (цикл). @returns {object|null} новый управляемый */
  switchNext() {
    if (this._players.length <= 1) return null;
    return this._setIndex((this._controlledIndex + 1) % this._players.length);
  }

  _setIndex(index) {
    if (index === this._controlledIndex) return this.controlled;
    const previous = this.controlled;
    this._controlledIndex = index;
    const next = this.controlled;
    this._onSwitch?.(next, previous);
    return next;
  }
}
