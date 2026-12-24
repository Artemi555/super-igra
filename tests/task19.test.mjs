// tests/task19.test.mjs — проверка TASK 19: контракт результата матча.
// buildMatchResult — чистый модуль: счёт/исход/голы/ассисты/рейтинги/событие
// календаря; MatchResultStore — сохранение (память + localStorage-адаптер),
// карьерный агрегат по сохранённым матчам.
//   npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildMatchResult, computeRating, aggregatePlayerStats,
  MatchResultStore, createMemoryAdapter, createLocalStorageAdapter,
} from '../js/matchResult.js';

const PLAYERS = [
  { id: 'hero', name: 'Hero', team: 'home', role: 'mid' },
  { id: 'home-gk', name: 'Home GK', team: 'home', role: 'gk' },
  { id: 'away-fw', name: 'Away FW9', team: 'away', role: 'fwd' },
  { id: 'away-gk', name: 'Away GK', team: 'away', role: 'gk' },
];

function makeResult(overrides = {}) {
  return buildMatchResult({
    id: 'test-1',
    date: '2026-12-24T12:00:00Z',
    players: PLAYERS,
    score: { home: 2, away: 1 },
    goals: [
      { team: 'home', scorerId: 'hero', assistId: 'home-gk', second: 65 },
      { team: 'away', scorerId: 'away-fw', assistId: null, second: 100 },
      { team: 'home', scorerId: 'hero', assistId: null, second: 119 },
    ],
    playerShots: { hero: 4, 'away-fw': 2 },
    statistics: { shots: { home: 6, away: 5 }, possessionSeconds: { home: 80, away: 40 } },
    settings: { durationSeconds: 120, mode: 'exhibition' },
    ...overrides,
  });
}

describe('TASK 19 — сборка результата', () => {
  it('счёт, исход, победитель, минуты голов и событие календаря', () => {
    const r = makeResult();
    assert.equal(r.id, 'test-1');
    assert.deepEqual(r.score, { home: 2, away: 1 });
    assert.equal(r.outcome, 'home-win');
    assert.equal(r.winnerTeam, 'home');
    assert.equal(r.goals[0].minute, '01:05');
    assert.equal(r.goals[2].minute, '01:59');
    assert.equal(r.calendarEvent.id, 'cal-test-1');
    assert.equal(r.calendarEvent.type, 'match');
    assert.equal(r.calendarEvent.scoreText, '2 : 1');
    assert.equal(r.calendarEvent.dateISO, '2026-12-24T12:00:00.000Z');
    assert.deepEqual(r.settings, { durationSeconds: 120, mode: 'exhibition' });
  });

  it('бомбардиры и ассистенты агрегируются по голам', () => {
    const r = makeResult();
    assert.deepEqual(r.scorers, [{ playerId: 'hero', name: 'Hero', team: 'home', goals: 2 },
      { playerId: 'away-fw', name: 'Away FW9', team: 'away', goals: 1 }]);
    assert.deepEqual(r.assists, [{ playerId: 'home-gk', name: 'Home GK', team: 'home', assists: 1 }]);
  });

  it('командная статистика: удары и доля владения', () => {
    const r = makeResult();
    assert.deepEqual(r.statistics.shots, { home: 6, away: 5 });
    assert.ok(Math.abs(r.statistics.possessionShare.home - 80 / 120) < 1e-9);
    assert.ok(Math.abs(r.statistics.possessionShare.away - 40 / 120) < 1e-9);
  });

  it('результат заморожен глубоко', () => {
    const r = makeResult();
    assert.ok(Object.isFrozen(r));
    assert.ok(Object.isFrozen(r.score));
    assert.ok(Object.isFrozen(r.goals[0]));
    assert.ok(Object.isFrozen(r.ratings[0]));
    assert.ok(Object.isFrozen(r.calendarEvent));
    assert.throws(() => { r.score.home = 99; }, TypeError);
  });

  it('ничья: winnerTeam=null, outcome=draw', () => {
    const r = makeResult({ score: { home: 1, away: 1 }, goals: [] });
    assert.equal(r.outcome, 'draw');
    assert.equal(r.winnerTeam, null);
  });

  it('автогол помечается и не кредитует чужого игрока; гол без автора — просто гол команде', () => {
    const r = makeResult({
      score: { home: 1, away: 0 },
      goals: [{ team: 'home', scorerId: 'away-fw', assistId: 'hero', second: 10 }],
    });
    assert.equal(r.goals[0].ownGoal, true);
    assert.equal(r.goals[0].scorerId, null);
    assert.equal(r.goals[0].assistId, null);
    assert.deepEqual(r.scorers, []);
    const fw = r.ratings.find((x) => x.playerId === 'away-fw');
    assert.equal(fw.goals, 0);

    const r2 = makeResult({
      score: { home: 0, away: 1 },
      goals: [{ team: 'away', scorerId: null, assistId: null, second: 30 }],
    });
    assert.equal(r2.goals[0].ownGoal, false);
    assert.deepEqual(r2.scorers, []);
  });

  it('валидация входа', () => {
    assert.throws(() => buildMatchResult({ players: [], score: { home: 0, away: 0 } }), TypeError);
    assert.throws(() => buildMatchResult({ players: PLAYERS }), TypeError);
    assert.throws(() => makeResult({ goals: [{ team: 'mars', second: 1 }] }), TypeError);
  });
});

describe('TASK 19 — рейтинги игроков', () => {
  it('боевая формула: герой 9.1, вратари с учётом пропущенных', () => {
    const r = makeResult();
    const byId = Object.fromEntries(r.ratings.map((x) => [x.playerId, x]));
    // hero: 6 + 2*1.2 (голы) + 0 (ассисты) + min(4*0.05, 0.5) (удары) + 0.5 (победа)
    assert.equal(byId.hero.rating, 9.1);
    // home-gk: 6 + 0.8 (ассист) + 0.5 (победа) - 0.4 (1 пропущенный)
    assert.equal(byId['home-gk'].rating, 6.9);
    // away-fw: 6 + 1.2 (гол) + 0.1 (2 удара) - 0.3 (поражение)
    assert.equal(byId['away-fw'].rating, 7.0);
    // away-gk: 6 - 0.3 (поражение) - 0.8 (2 пропущенных)
    assert.equal(byId['away-gk'].rating, 4.9);
  });

  it('потолок 10, сухая игра вратаря, штраф за разгром', () => {
    assert.equal(computeRating({ goals: 9, assists: 9, shots: 99, outcomeForTeam: 'win' }), 10);
    assert.equal(computeRating({ role: 'gk', conceded: 0, outcomeForTeam: 'draw' }), 7.2); // 6+0.2+1.0
    assert.equal(computeRating({ role: 'gk', conceded: 5, outcomeForTeam: 'loss' }), 3.7); // 6-0.3-2.0
  });
});

describe('TASK 19 — хранение и карьера', () => {
  it('память: save/list/get/upsert/clear, сортировка по дате', () => {
    const store = new MatchResultStore(createMemoryAdapter());
    store.save(makeResult({ id: 'm2', date: '2026-12-25T12:00:00Z' }));
    store.save(makeResult({ id: 'm1', date: '2026-12-24T12:00:00Z' }));
    assert.deepEqual(store.list().map((r) => r.id), ['m1', 'm2']);
    assert.equal(store.get('m2').score.home, 2);
    assert.equal(store.get('nope'), null);

    store.save(makeResult({ id: 'm1', score: { home: 5, away: 0 }, goals: [] }));
    assert.equal(store.list().length, 2, 'upsert по id, дублей нет');
    assert.equal(store.get('m1').score.home, 5);

    store.clear();
    assert.deepEqual(store.list(), []);
  });

  it('localStorage-адаптер: результат переживает новый экземпляр хранилища', () => {
    const backing = new Map();
    const fakeStorage = {
      getItem: (k) => (backing.has(k) ? backing.get(k) : null),
      setItem: (k, v) => backing.set(k, String(v)),
      removeItem: (k) => backing.delete(k),
    };
    const store1 = new MatchResultStore(createLocalStorageAdapter(fakeStorage));
    const saved = makeResult({ id: 'persist-1' });
    store1.save(saved);

    const store2 = new MatchResultStore(createLocalStorageAdapter(fakeStorage));
    assert.equal(store2.list().length, 1);
    assert.equal(store2.get('persist-1').id, 'persist-1');
    assert.equal(store2.get('persist-1').ratings.length, 4);
    assert.ok(backing.size > 0, 'данные реально легли в хранилище');
  });

  it('битый JSON в хранилище не роняет чтение', () => {
    const fakeStorage = {
      getItem: () => '{broken json',
      setItem: () => {},
      removeItem: () => {},
    };
    const store = new MatchResultStore(createLocalStorageAdapter(fakeStorage));
    assert.deepEqual(store.list(), []);
  });

  it('карьерный агрегат по двум матчам', () => {
    const first = makeResult({ id: 'c1' }); // hero: 2 гола, рейтинг 9.1
    const second = makeResult({
      id: 'c2',
      date: '2026-12-26T12:00:00Z',
      score: { home: 0, away: 1 }, // герой проиграл без голов: 6 - 0.3 = 5.7
      goals: [{ team: 'away', scorerId: 'away-fw', assistId: null, second: 90 }],
      playerShots: {},
    });
    const agg = aggregatePlayerStats([first, second]);
    assert.equal(agg.hero.matches, 2);
    assert.equal(agg.hero.goals, 2);
    assert.equal(agg.hero.assists, 0);
    assert.equal(agg.hero.avgRating, 7.4); // (9.1 + 5.7) / 2
    assert.equal(agg.hero.bestRating, 9.1);
    assert.equal(agg['away-fw'].goals, 2);

    const store = new MatchResultStore(createMemoryAdapter());
    store.save(first);
    store.save(second);
    assert.equal(store.playerCareer('hero').matches, 2);
    assert.equal(store.playerCareer('ghost'), null);
  });
});
