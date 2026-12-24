// tests/task17.test.mjs — проверка TASK 17: счёт и таймер матча.
// MatchClock — чистые часы/счёт/статистика; интеграция — MatchState +
// MatchClock с той же склейкой, что в main.js (часы по состояниям,
// гол -> счёт, истечение -> финал с отсрочкой на фазу Goal, рематч).
//   npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { MatchClock, formatClock } from '../js/matchClock.js';
import { MatchState, MATCH_STATES } from '../js/matchState.js';

const S = MATCH_STATES;
const DIMS = { goalLineX: 20, goalWidth: 6, goalHeight: 2.2 };

function clockRunning(state) {
  return state === S.KICKOFF || state === S.IN_PLAY || state === S.GOAL || state === S.RESTART;
}

/** Мини-клейка как в main.js: часы -> состояния -> проверка истечения. */
function makeMatch({ durationSeconds = 120 } = {}) {
  const clock = new MatchClock({ durationSeconds });
  const ms = new MatchState(DIMS, {
    onGoal: (team) => clock.registerGoal(team),
  });
  function finishMatch() {
    if (ms.state === S.MATCH_FINISHED) return;
    ms.finish();
    clock.finish();
  }
  function frame(dt, ctx = {}) {
    clock.update(dt, clockRunning(ms.state), ctx.ownerTeam ?? null);
    ms.update(dt, ctx);
    if (clock.isExpired && ms.state !== S.GOAL) finishMatch();
  }
  return { clock, ms, frame, finishMatch };
}

function toInPlay(m, ball = { x: 0, y: 0.35, z: 0 }) {
  m.ms.start();
  m.frame(1, { ballPosition: ball }); // match-start -> kickoff (1 с > 0.8)
  assert.equal(m.ms.state, S.KICKOFF);
  m.frame(1 / 60, { ballPosition: ball, ballTouched: true });
  assert.equal(m.ms.state, S.IN_PLAY);
}

describe('TASK 17 — MatchClock: часы и формат', () => {
  it('formatClock: ММ:СС, отрицательные — в ноль', () => {
    assert.equal(formatClock(0), '00:00');
    assert.equal(formatClock(9.9), '00:09');
    assert.equal(formatClock(65), '01:05');
    assert.equal(formatClock(120), '02:00');
    assert.equal(formatClock(-5), '00:00');
  });

  it('часы идут только при running и не выходят за длительность', () => {
    const c = new MatchClock({ durationSeconds: 10 });
    c.update(3, false);
    assert.equal(c.elapsed, 0);
    c.update(4, true);
    assert.equal(c.elapsed, 4);
    c.update(100, true);
    assert.equal(c.elapsed, 10, 'потолок длительности');
    assert.equal(c.isExpired, true);
    assert.equal(c.remaining, 0);
  });

  it('onExpire срабатывает ровно один раз', () => {
    let fires = 0;
    const c = new MatchClock({ durationSeconds: 2 }, { onExpire: () => fires++ });
    c.update(1, true);
    c.update(1, true);
    c.update(5, true);
    assert.equal(fires, 1);
  });
});

describe('TASK 17 — MatchClock: счёт и статистика', () => {
  it('голы командам, мусорные значения игнорируются', () => {
    const c = new MatchClock({ durationSeconds: 60 });
    c.registerGoal('home');
    c.registerGoal('home');
    c.registerGoal('away');
    c.registerGoal('nobody');
    assert.deepEqual(c.score, { home: 2, away: 1 });
  });

  it('после финала счёт и удары не меняются; reset всё чистит', () => {
    const c = new MatchClock({ durationSeconds: 60 });
    c.registerGoal('home');
    c.registerShot('away');
    c.finish();
    c.registerGoal('away');
    c.registerShot('home');
    assert.deepEqual(c.score, { home: 1, away: 0 });
    assert.deepEqual(c.shots, { home: 0, away: 1 });

    c.reset();
    assert.deepEqual(c.score, { home: 0, away: 0 });
    assert.deepEqual(c.shots, { home: 0, away: 0 });
    assert.equal(c.elapsed, 0);
    assert.equal(c.finished, false);
  });

  it('владение накапливается по владельцу; доля считается честно', () => {
    const c = new MatchClock({ durationSeconds: 600 });
    c.update(30, true, 'home');
    c.update(10, true, 'away');
    c.update(5, true, null); // свободный мяч — никому
    c.update(5, false, 'home'); // не running — не считаем
    assert.deepEqual(c.possessionSeconds, { home: 30, away: 10 });
    assert.equal(c.possessionShare('home'), 0.75);
    assert.equal(c.possessionShare('away'), 0.25);
    const empty = new MatchClock({ durationSeconds: 60 });
    assert.equal(empty.possessionShare('home'), 0);
  });
});

describe('TASK 17 — интеграция с состояниями матча', () => {
  it('гол в InPlay обновляет счёт; часы шли в Kickoff/InPlay', () => {
    const m = makeMatch();
    toInPlay(m);
    const before = m.clock.elapsed;
    m.frame(1 / 60, { ballPosition: { x: 19, y: 0.9, z: 0 }, ownerTeam: 'home' });
    m.frame(1 / 60, { ballPosition: { x: 20.4, y: 0.9, z: 0.3 } });
    assert.equal(m.ms.state, S.GOAL);
    assert.deepEqual(m.clock.score, { home: 1, away: 0 });
    assert.ok(m.clock.elapsed > before, 'часы шли во время игры');
    assert.equal(m.clock.possessionSeconds.home > 0, true);
  });

  it('матч завершается по времени в InPlay (финальный свисток)', () => {
    const m = makeMatch({ durationSeconds: 3 });
    toInPlay(m);
    for (let i = 0; i < 600 && m.ms.state !== S.MATCH_FINISHED; i++) {
      m.frame(1 / 60, { ballPosition: { x: 0, y: 0.35, z: 0 } });
    }
    assert.equal(m.ms.state, S.MATCH_FINISHED);
    assert.equal(m.clock.finished, true);
    assert.equal(formatClock(m.clock.elapsed), '00:03');
  });

  it('истечение во время празднования гола не обрывает фазу Goal, а завершает после неё', () => {
    const m = makeMatch({ durationSeconds: 2.4 });
    toInPlay(m);
    // Подкрутим часы почти к лимиту, затем гол:
    m.clock.update(2.3, true);
    m.frame(1 / 60, { ballPosition: { x: 19, y: 0.9, z: 0 } });
    m.frame(1 / 60, { ballPosition: { x: 20.4, y: 0.9, z: 0 } }); // гол -> Goal, часы перескочили лимит
    assert.equal(m.ms.state, S.GOAL);
    assert.deepEqual(m.clock.score, { home: 1, away: 0 });
    // Пока идёт празднование — матч ещё не завершён:
    m.frame(1 / 60, { ballPosition: { x: 20.4, y: 0.9, z: 0 } });
    assert.equal(m.ms.state, S.GOAL);
    // После Goal (2.2 с) вместо Restart -> MatchFinished, мяч не разыгрывают заново:
    for (let i = 0; i < 300 && m.ms.state !== S.MATCH_FINISHED; i++) {
      m.frame(1 / 60, { ballPosition: { x: 20.4, y: 0.9, z: 0 } });
    }
    assert.equal(m.ms.state, S.MATCH_FINISHED);
    assert.deepEqual(m.clock.score, { home: 1, away: 0 });
  });

  it('рематч: reset часов и машины возвращает счёт, время и MatchStart', () => {
    const m = makeMatch({ durationSeconds: 5 });
    toInPlay(m);
    m.frame(1 / 60, { ballPosition: { x: 19, y: 0.9, z: 0 } });
    m.frame(1 / 60, { ballPosition: { x: 20.4, y: 0.9, z: 0 } });
    assert.deepEqual(m.clock.score, { home: 1, away: 0 });

    m.clock.reset();
    m.ms.reset();
    assert.equal(m.ms.state, S.MATCH_START);
    assert.deepEqual(m.clock.score, { home: 0, away: 0 });
    assert.equal(m.clock.elapsed, 0);
    // И снова пошло: MatchStart (0.8 с) -> Kickoff -> касание -> InPlay
    m.frame(1, { ballPosition: { x: 0, y: 0.35, z: 0 } });
    assert.equal(m.ms.state, S.KICKOFF);
    m.frame(1 / 60, { ballPosition: { x: 0, y: 0.35, z: 0 }, ballTouched: true });
    assert.equal(m.ms.state, S.IN_PLAY);
  });
});
