// matchClock.js — игровые часы, счёт и матчевая статистика (TASK 17).
//
// Чистый модуль без Three/DOM, как matchState.js: main.js каждый кадр зовёт
// update(dt, running, ownerTeam), по onGoal из MatchState — registerGoal,
// по успешным ударам — registerShot, а по истечении времени (с учётом
// отсрочки на фазу Goal) останавливает матч через MatchState.finish().
//
// Часы идут, только когда running=true (main передаёт «матч жив»:
// Kickoff/InPlay/Goal/Restart; на паузе и после финала — false) и не
// выходят за durationSeconds. Владение накапливается в те же кадры.

const DEFAULT_CONFIG = Object.freeze({
  durationSeconds: 120,
});

/** Формат табло: секунды -> "ММ:СС" (минуты могут превышать 59). */
export function formatClock(seconds) {
  const total = Math.max(0, Math.floor(seconds ?? 0));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function emptyTeamStat() {
  return { home: 0, away: 0 };
}

export class MatchClock {
  /**
   * @param {object} [config] { durationSeconds }
   * @param {object} [callbacks]
   * @param {() => void} [callbacks.onExpire] один раз при достижении лимита
   */
  constructor(config = {}, callbacks = {}) {
    this._duration = Math.max(0, config.durationSeconds ?? DEFAULT_CONFIG.durationSeconds);
    this._onExpire = callbacks.onExpire ?? null;
    this.reset();
  }

  /** Прошло игровых секунд (не выходит за длительность матча). */
  get elapsed() {
    return this._elapsed;
  }

  /** Осталось секунд до лимита. */
  get remaining() {
    return Math.max(0, this._duration - this._elapsed);
  }

  get durationSeconds() {
    return this._duration;
  }

  /** Время вышло (elapsed достигло длительности). */
  get isExpired() {
    return this._elapsed >= this._duration;
  }

  /** Матч официально завершён (main ставит после MatchState.finish()). */
  get finished() {
    return this._finished;
  }

  get score() {
    return { ...this._score };
  }

  get shots() {
    return { ...this._shots };
  }

  get possessionSeconds() {
    return { ...this._possession };
  }

  /**
   * Шаг часов.
   * @param {number} dt секунды кадра
   * @param {boolean} [running] матч сейчас «жив» (не пауза/не финал/не старт)
   * @param {'home'|'away'|null} [ownerTeam] кто владеет мячом — для статистики
   */
  update(dt, running = true, ownerTeam = null) {
    if (this._finished || !(dt > 0) || !running) return;
    if (ownerTeam === 'home' || ownerTeam === 'away') {
      this._possession[ownerTeam] += dt;
    }
    this._elapsed = Math.min(this._elapsed + dt, this._duration);
    if (this.isExpired && !this._expireFired) {
      this._expireFired = true;
      this._onExpire?.();
    }
  }

  /** Гол команды: счёт++. После финала игнорируется. */
  registerGoal(team) {
    if (this._finished) return this.score;
    if (team === 'home' || team === 'away') this._score[team] += 1;
    return this.score;
  }

  /** Зафиксированный удар (успешный tryShoot) — для итоговой статистики. */
  registerShot(team) {
    if (this._finished) return;
    if (team === 'home' || team === 'away') this._shots[team] += 1;
  }

  /** Доля владения команды среди владения обеими (0..1). */
  possessionShare(team) {
    const total = this._possession.home + this._possession.away;
    if (!(total > 0)) return 0;
    return (this._possession[team] ?? 0) / total;
  }

  /** Финал: часы и счёт заморожены до reset(). */
  finish() {
    this._finished = true;
  }

  /** Полный сброс для рематча: время, счёт, удары, владение. */
  reset() {
    this._elapsed = 0;
    this._finished = false;
    this._expireFired = false;
    this._score = emptyTeamStat();
    this._shots = emptyTeamStat();
    this._possession = emptyTeamStat();
  }
}
