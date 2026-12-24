// matchResult.js — контракт результата матча (TASK 19, задел под Этап 5 «Карьера»).
//
// Модуль передачи итога сыгранного матча в будущую карьеру: на входе составы,
// зафиксированные события (голы с авторами/ассистами — их считает main по
// последнему удару/пасу) и настройки; на выходе — неизменный (замороженный)
// результат: счёт, исход, голы, ассисты, командная статистика, индивидуальные
// рейтинги игроков и событие календаря.
//
// Хранение: MatchResultStore поверх адаптера { read(), write() } —
// в браузере localStorage, в тестах/при недоступности хранилища — память.
// Статистика карьеры игрока собирается чистым aggregatePlayerStats(results).
//
// Модуль чистый (без Three/DOM), зависит только от формата времени matchClock.

import { formatClock } from './matchClock.js';

export const MATCH_RESULT_STORAGE_KEY = 'football-szn:match-results:v1';

/** Веса рейтинга (детерминированная формула, см. computeRating ниже). */
export const RATING_WEIGHTS = Object.freeze({
  base: 6.0,
  goal: 1.2,
  assist: 0.8,
  perShot: 0.05,
  shotBonusCap: 0.5,
  win: 0.5,
  draw: 0.2,
  loss: -0.3,
  gkCleanSheet: 1.0,
  gkConceded: -0.4,
  min: 3,
  max: 10,
});

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

function toISODate(date) {
  const d = date instanceof Date ? date : new Date(date ?? Date.now());
  if (Number.isNaN(d.getTime())) throw new TypeError('buildMatchResult: некорректная дата матча');
  return d.toISOString();
}

/**
 * Рейтинг одного игрока за матч: база + вклад голов/ассистов/ударов + исход,
 * у вратаря отдельно — пропущенные/сухая игра. Итог в [3, 10], 1 знак.
 */
export function computeRating({ goals = 0, assists = 0, shots = 0, outcomeForTeam, role, conceded = 0 } = {}) {
  const W = RATING_WEIGHTS;
  let rating = W.base + goals * W.goal + assists * W.assist;
  rating += Math.min(shots * W.perShot, W.shotBonusCap);
  rating += outcomeForTeam === 'win' ? W.win : outcomeForTeam === 'draw' ? W.draw : W.loss;
  if (role === 'gk') {
    rating += conceded === 0 ? W.gkCleanSheet : conceded * W.gkConceded;
  }
  rating = Math.max(W.min, Math.min(W.max, rating));
  return Math.round(rating * 10) / 10;
}

/**
 * Собрать результат матча по контракту.
 * @param {object} input
 * @param {string} [input.id] идентификатор матча (по умолчанию — по дате)
 * @param {Date|string|number} [input.date] момент окончания (по умолчанию — сейчас)
 * @param {Array<{id:string,name:string,team:'home'|'away',role:string}>} input.players все игроки обеих команд
 * @param {{home:number,away:number}} input.score финальный счёт
 * @param {Array<{team:'home'|'away',scorerId:?string,assistId:?string,second:number}>} [input.goals]
 *        голы по порядку; scorerId=null — гол без автора (рикошет/добор после окна атрибуции)
 * @param {Object<string,number>} [input.playerShots] удары по игрокам (id -> count)
 * @param {{shots?:{home:number,away:number},possessionSeconds?:{home:number,away:number}}} [input.statistics]
 * @param {object} [input.settings] настройки матча (длительность, режим...) — как есть в результат
 * @returns {Readonly<object>} замороженный результат матча
 */
export function buildMatchResult(input = {}) {
  const { players, score } = input;
  if (!Array.isArray(players) || players.length === 0) {
    throw new TypeError('buildMatchResult: нужен непустой список players');
  }
  if (!score || !Number.isFinite(score.home) || !Number.isFinite(score.away)) {
    throw new TypeError('buildMatchResult: нужен score {home, away}');
  }
  const dateISO = toISODate(input.date);
  const id = input.id ?? `match-${dateISO.replace(/[:.]/g, '-')}`;

  const byId = new Map(players.map((p) => [p.id, p]));
  const outcome = score.home > score.away ? 'home-win' : score.away > score.home ? 'away-win' : 'draw';

  // Голы: нормализуем и помечаем автоголы (автор — игрок чужой команды).
  const goals = (input.goals ?? []).map((g, i) => {
    if (g.team !== 'home' && g.team !== 'away') {
      throw new TypeError(`buildMatchResult: гол #${i} с некорректной командой "${g.team}"`);
    }
    const scorer = g.scorerId ? byId.get(g.scorerId) : null;
    const ownGoal = Boolean(scorer && scorer.team !== g.team);
    return {
      team: g.team,
      scorerId: ownGoal ? null : (g.scorerId ?? null),
      assistId: !ownGoal && g.assistId ? g.assistId : null,
      ownGoal,
      second: Math.max(0, g.second ?? 0),
      minute: formatClock(g.second ?? 0),
    };
  });

  const goalCount = new Map();
  const assistCount = new Map();
  for (const g of goals) {
    if (g.scorerId) goalCount.set(g.scorerId, (goalCount.get(g.scorerId) ?? 0) + 1);
    if (g.assistId) assistCount.set(g.assistId, (assistCount.get(g.assistId) ?? 0) + 1);
  }

  const playerShots = input.playerShots ?? {};
  const ratings = players.map((p) => {
    const conceded = p.team === 'home' ? score.away : score.home;
    const outcomeForTeam = outcome === 'draw' ? 'draw'
      : (outcome === 'home-win') === (p.team === 'home') ? 'win' : 'loss';
    const goalsForPlayer = goalCount.get(p.id) ?? 0;
    const assistsForPlayer = assistCount.get(p.id) ?? 0;
    return {
      playerId: p.id,
      name: p.name,
      team: p.team,
      role: p.role,
      goals: goalsForPlayer,
      assists: assistsForPlayer,
      shots: playerShots[p.id] ?? 0,
      rating: computeRating({
        goals: goalsForPlayer,
        assists: assistsForPlayer,
        shots: playerShots[p.id] ?? 0,
        outcomeForTeam,
        role: p.role,
        conceded,
      }),
    };
  });

  const tally = (counts, key) => [...counts.entries()]
    .map(([playerId, value]) => {
      const p = byId.get(playerId);
      return { playerId, name: p?.name ?? playerId, team: p?.team ?? null, [key]: value };
    })
    .sort((a, b) => b[key] - a[key]);

  const shots = {
    home: input.statistics?.shots?.home ?? 0,
    away: input.statistics?.shots?.away ?? 0,
  };
  const possessionSeconds = {
    home: input.statistics?.possessionSeconds?.home ?? 0,
    away: input.statistics?.possessionSeconds?.away ?? 0,
  };
  const possessionTotal = possessionSeconds.home + possessionSeconds.away;
  const possessionShare = {
    home: possessionTotal > 0 ? possessionSeconds.home / possessionTotal : 0,
    away: possessionTotal > 0 ? possessionSeconds.away / possessionTotal : 0,
  };

  return deepFreeze({
    id,
    dateISO,
    score: { home: score.home, away: score.away },
    outcome,
    winnerTeam: outcome === 'home-win' ? 'home' : outcome === 'away-win' ? 'away' : null,
    goals,
    scorers: tally(goalCount, 'goals'),
    assists: tally(assistCount, 'assists'),
    ratings,
    statistics: { shots, possessionSeconds, possessionShare },
    settings: { ...(input.settings ?? {}) },
    calendarEvent: {
      id: `cal-${id}`,
      type: 'match',
      dateISO,
      title: 'Розовые — Фиолетовые',
      scoreText: `${score.home} : ${score.away}`,
      outcome,
    },
  });
}

/**
 * Агрегат карьерной статистики игрока по всем сохранённым результатам.
 * @param {Array<object>} results результаты из buildMatchResult
 * @returns {Object<string,{playerId:string,name:string,team:string,matches:number,
 *   goals:number,assists:number,avgRating:number,bestRating:number}>}
 */
export function aggregatePlayerStats(results = []) {
  const totals = new Map();
  for (const result of results) {
    for (const r of result.ratings ?? []) {
      let t = totals.get(r.playerId);
      if (!t) {
        t = {
          playerId: r.playerId, name: r.name, team: r.team,
          matches: 0, goals: 0, assists: 0, ratingSum: 0, bestRating: -Infinity,
        };
        totals.set(r.playerId, t);
      }
      t.name = r.name ?? t.name;
      t.team = r.team ?? t.team;
      t.matches += 1;
      t.goals += r.goals ?? 0;
      t.assists += r.assists ?? 0;
      t.ratingSum += r.rating ?? 0;
      t.bestRating = Math.max(t.bestRating, r.rating ?? 0);
    }
  }
  const out = {};
  for (const t of totals.values()) {
    out[t.playerId] = {
      playerId: t.playerId,
      name: t.name,
      team: t.team,
      matches: t.matches,
      goals: t.goals,
      assists: t.assists,
      avgRating: t.matches > 0 ? Math.round((t.ratingSum / t.matches) * 10) / 10 : 0,
      bestRating: t.bestRating === -Infinity ? 0 : t.bestRating,
    };
  }
  return out;
}

// --- Хранилище результатов ---------------------------------------------------

/** Адаптер в памяти: дефолт для тестов и окружений без localStorage. */
export function createMemoryAdapter(initial = []) {
  let data = [...initial];
  return {
    read: () => [...data],
    write: (results) => { data = [...results]; },
  };
}

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // хранилище может кидать при доступе (приватный режим и т.п.)
  }
}

/** Адаптер на localStorage-подобном объекте {getItem,setItem,removeItem}. */
export function createLocalStorageAdapter(storage = defaultStorage(), key = MATCH_RESULT_STORAGE_KEY) {
  if (!storage) return createMemoryAdapter();
  return {
    read: () => {
      try {
        const raw = storage.getItem(key);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    },
    write: (results) => {
      try {
        storage.setItem(key, JSON.stringify(results));
      } catch {
        // квота/доступность — статистика не критична для игры, молча пропускаем
      }
    },
  };
}

/**
 * Сохраняемый реестр результатов матчей: upsert по id, выборки и карьерный
 * агрегат игрока. Адаптер по умолчанию — localStorage, с фолбэком на память.
 */
export class MatchResultStore {
  constructor(adapter = createLocalStorageAdapter()) {
    this._adapter = adapter;
  }

  _readAll() {
    const all = this._adapter.read() ?? [];
    return [...all].sort((a, b) => String(a.dateISO ?? '').localeCompare(String(b.dateISO ?? '')));
  }

  /** Сохранить результат (тот же id — перезапись). Возвращает сохранённый объект. */
  save(result) {
    if (!result || typeof result.id !== 'string' || !result.score) {
      throw new TypeError('MatchResultStore.save: нужен результат с id и score');
    }
    const all = this._readAll().filter((r) => r.id !== result.id);
    all.push(result);
    this._adapter.write(all);
    return result;
  }

  get(id) {
    return this._readAll().find((r) => r.id === id) ?? null;
  }

  /** Все результаты по возрастанию даты. */
  list() {
    return this._readAll();
  }

  clear() {
    this._adapter.write([]);
  }

  /** Карьерная строка одного игрока по всем сохранённым матчам (или null). */
  playerCareer(playerId) {
    return aggregatePlayerStats(this.list())[playerId] ?? null;
  }
}
