// tests/task16.test.mjs — проверка TASK 16: игровые состояния матча.
// Машина состояний — чистая логика matchState.js; интеграция — настоящий мяч
// Rapier и движение игрока с гейтингом по состояниям, как в main.js.
//   npm test
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

import { CONFIG } from '../js/config.js';
import * as THREE from '../js/vendor/three.module.min.js';

register('./three-loader.mjs', import.meta.url);

const ctxStub = new Proxy({}, {
  get: (t, p) => (p in t ? t[p] : () => {}),
  set: (t, p, v) => { t[p] = v; return true; },
});
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub }),
};

const { BallPhysics } = await import('../js/ballPhysics.js');
const { PlayerMovement } = await import('../js/playerMovement.js');
const {
  MatchState, MATCH_STATES, detectGoal, canPlayersMove, canActWithBall,
} = await import('../js/matchState.js');

const S = MATCH_STATES;
const CFG = { goalLineX: CONFIG.pitch.length / 2, goalWidth: CONFIG.pitch.goalWidth, goalHeight: CONFIG.pitch.goalHeight };

function makeMachine(callbacks = {}) {
  return new MatchState(CFG, callbacks);
}

/** Довести машину до InPlay кратчайшим путём. */
function toInPlay(ms) {
  ms.start();
  ms.update(1); // match-start -> kickoff
  assert.equal(ms.state, S.KICKOFF);
  ms.update(1 / 60, { ballTouched: true });
  assert.equal(ms.state, S.IN_PLAY);
}

describe('TASK 16 — фиксация гола (detectGoal)', () => {
  it('пересечение восточной линии в створе — гол домашних; западной — гостей', () => {
    const east = detectGoal({ x: 27.5, y: 0.9, z: 0.5 }, { x: 28.4, y: 0.9, z: 0.6 }, CFG);
    assert.equal(east.team, 'home');
    const west = detectGoal({ x: -27.5, y: 0.9, z: -1 }, { x: -28.4, y: 0.9, z: -1.2 }, CFG);
    assert.equal(west.team, 'away');
  });

  it('мимо стоек и над перекладиной — не гол', () => {
    assert.equal(detectGoal({ x: 27.5, y: 0.9, z: 3.4 }, { x: 28.4, y: 0.9, z: 3.4 }, CFG), null);
    assert.equal(detectGoal({ x: 27.5, y: 2.6, z: 0 }, { x: 28.4, y: 2.6, z: 0 }, CFG), null);
    // мяч ещё не пересёк линию
    assert.equal(detectGoal({ x: 26, y: 0.9, z: 0 }, { x: 27.5, y: 0.9, z: 0 }, CFG), null);
  });

  it('точка пересечения интерполируется: край створа у стойки считается честно', () => {
    // уходит с z=2.8 на z=3.0 ровно на линии — центр на грани створа: не гол
    assert.equal(detectGoal({ x: 27.5, y: 0.9, z: 2.8 }, { x: 28.5, y: 0.9, z: 3.2 }, CFG), null);
    const inside = detectGoal({ x: 27.5, y: 0.9, z: 2.6 }, { x: 28.5, y: 0.9, z: 3.0 }, CFG);
    assert.equal(inside.team, 'home');
  });
});

describe('TASK 16 — поток состояний', () => {
  it('MatchStart -> Kickoff по таймеру; Kickoff ждёт касания мяча', () => {
    const ms = makeMachine();
    ms.start();
    assert.equal(ms.state, S.MATCH_START);
    ms.update(0.5);
    assert.equal(ms.state, S.MATCH_START);
    ms.update(0.5);
    assert.equal(ms.state, S.KICKOFF);
    ms.update(10, { ballSpeed: 0 }); // никто не коснулся — стоим в разводке
    assert.equal(ms.state, S.KICKOFF);
    ms.update(1 / 60, { ballSpeed: 2 }); // мяч пнули
    assert.equal(ms.state, S.IN_PLAY);
  });

  it('Goal -> Restart -> Kickoff по таймерам; onGoal сообщает команду', () => {
    const goals = [];
    const seen = [];
    const ms = makeMachine({
      onGoal: (team) => goals.push(team),
      onStateChange: (next) => seen.push(next),
    });
    toInPlay(ms);
    ms.update(1 / 60, { ballPosition: { x: 27, y: 0.9, z: 0 } });
    ms.update(1 / 60, { ballPosition: { x: 28.3, y: 0.9, z: 0.2 } });
    assert.equal(ms.state, S.GOAL);
    assert.deepEqual(goals, ['home']);

    ms.update(3); // > goalDuration
    assert.equal(ms.state, S.RESTART);
    ms.update(1); // > restartDuration
    assert.equal(ms.state, S.KICKOFF);
    assert.ok(seen.includes(S.GOAL) && seen.includes(S.RESTART));
  });

  it('гол вне InPlay не фиксируется (мяч в сетке при перезапуске)', () => {
    const goals = [];
    const ms = makeMachine({ onGoal: (team) => goals.push(team) });
    toInPlay(ms);
    ms.update(1 / 60, { ballPosition: { x: 27, y: 0.9, z: 0 } });
    ms.update(1 / 60, { ballPosition: { x: 28.3, y: 0.9, z: 0 } });
    assert.equal(ms.state, S.GOAL);
    ms.update(1 / 60, { ballPosition: { x: 27, y: 0.9, z: 0 } }); // откатился назад (уже Goal)
    ms.update(1 / 60, { ballPosition: { x: 28.3, y: 0.9, z: 0 } }); // снова пересёк — не второй гол
    assert.deepEqual(goals, ['home']);
  });

  it('пауза замораживает таймеры и возвращает в предыдущее состояние', () => {
    const ms = makeMachine();
    toInPlay(ms);
    assert.equal(ms.pause(), true);
    assert.equal(ms.state, S.MATCH_PAUSED);
    ms.update(10, { ballPosition: { x: 25, y: 1, z: 0 } }); // гол на паузе не фиксируем
    assert.equal(ms.state, S.MATCH_PAUSED);
    assert.equal(ms.resume(), true);
    assert.equal(ms.state, S.IN_PLAY);

    // пауза во время Goal возвращается именно в Goal
    ms.update(1 / 60, { ballPosition: { x: 27, y: 0.9, z: 0 } });
    ms.update(1 / 60, { ballPosition: { x: 28.3, y: 0.9, z: 0 } });
    assert.equal(ms.state, S.GOAL);
    ms.pause();
    ms.resume();
    assert.equal(ms.state, S.GOAL);
  });

  it('MatchFinished терминален: пауза и обновления его не трогают', () => {
    const ms = makeMachine();
    toInPlay(ms);
    assert.equal(ms.finish(), true);
    assert.equal(ms.state, S.MATCH_FINISHED);
    assert.equal(ms.pause(), false);
    ms.update(5, { ballTouched: true });
    assert.equal(ms.state, S.MATCH_FINISHED);
  });

  it('политики движения/действий по состояниям', () => {
    assert.equal(canPlayersMove(S.MATCH_START), false);
    assert.equal(canPlayersMove(S.KICKOFF), true);
    assert.equal(canPlayersMove(S.IN_PLAY), true);
    assert.equal(canPlayersMove(S.GOAL), false);
    assert.equal(canPlayersMove(S.RESTART), false);
    assert.equal(canPlayersMove(S.MATCH_FINISHED), false);
    assert.equal(canActWithBall(S.IN_PLAY), true);
    assert.equal(canActWithBall(S.KICKOFF), false);
    assert.equal(canActWithBall(S.GOAL), false);
  });
});

describe('TASK 16 — интеграция с мячом и игроком', () => {
  const dims = {
    length: CONFIG.pitch.length,
    width: CONFIG.pitch.width,
    halfLength: CONFIG.pitch.length / 2,
    halfWidth: CONFIG.pitch.width / 2,
    goal: {
      width: CONFIG.pitch.goalWidth,
      height: CONFIG.pitch.goalHeight,
      depth: CONFIG.pitch.goalDepth,
      x: CONFIG.pitch.length / 2,
      postRadius: CONFIG.pitch.postRadius,
    },
  };

  let physics;
  before(async () => {
    const parent = new THREE.Group();
    physics = new BallPhysics(parent, CONFIG.ball, dims, {
      spawn: { x: 0, z: 0 },
      postRadius: CONFIG.pitch.postRadius,
      boardOffset: CONFIG.stadium.boardOffset,
      boardWallHeight: CONFIG.stadium.boardHeight,
    });
    await physics.init();
  });
  after(() => physics.dispose());

  it('полный цикл: старт заморожен -> разводка -> игра -> гол -> перезапуск -> снова разводка', () => {
    const home = { x: -1.5, z: 0 };
    const movement = new PlayerMovement({
      halfLength: dims.halfLength,
      halfWidth: dims.halfWidth,
      tuning: { ...CONFIG.movement, startPosition: home, startFacing: Math.PI / 2 },
    });
    let restartResets = 0;
    const goals = [];
    const ms = new MatchState(CFG, {
      onGoal: (team) => goals.push(team),
      onStateChange: (next) => {
        if (next === S.RESTART) {
          // контракт с main: перезапуск расстановки в момент перехода
          restartResets++;
          movement.state.position = { ...home };
          movement.state.velocity = { x: 0, z: 0 };
          physics.reset({ x: 0, y: CONFIG.ball.radius, z: 0 });
        }
      },
    });
    ms.start();
    physics.setPlayerPose(home.x, home.z, 0);
    physics.update(1 / 60);
    physics.reset({ x: 0, y: CONFIG.ball.radius, z: 0 });

    const eastHeld = { x: 1, z: 0 };
    function frame(input) {
      ms.update(1 / 60, {
        ballPosition: physics.getPosition(),
        ballSpeed: physics.getSpeed(),
        ballTouched: false,
      });
      const move = canPlayersMove(ms.state) ? input : { x: 0, z: 0 };
      const moved = movement.update(1 / 60, move, false);
      physics.setPlayerPose(moved.position.x, moved.position.z, 0);
      physics.update(1 / 60);
      return moved;
    }

    // MatchStart (0.8 с): ввод зажат на восток, но игрок стоит
    for (let i = 0; i < 30; i++) frame(eastHeld);
    assert.equal(movement.state.position.x, home.x, 'в MatchStart игрок заморожен');
    assert.equal(ms.state, S.MATCH_START);
    for (let i = 0; i < 30; i++) frame(eastHeld);
    assert.equal(ms.state, S.KICKOFF);

    // Kickoff: игрок бежит к мячу — касание капсулой переводит в InPlay
    let guard = 0;
    while (ms.state !== S.IN_PLAY && guard++ < 300) frame(eastHeld);
    assert.equal(ms.state, S.IN_PLAY);
    assert.ok(movement.state.position.x > home.x, 'в Kickoff игрок мог двигаться к мячу');

    // Гол: мяч в восточные ворота настоящим ударом физики
    physics.reset({ x: 17, y: 0.35, z: 0 }, { x: 12, y: 2, z: 0 });
    guard = 0;
    while (ms.state !== S.GOAL && guard++ < 300) frame({ x: 0, z: 0 });
    assert.equal(ms.state, S.GOAL);
    assert.deepEqual(goals, ['home']);

    // Во время Goal игрок затормаживается и стоит (игра остановлена), ввод игнорируется
    for (let i = 0; i < 30; i++) frame(eastHeld);
    assert.ok(movement.speed < 0.3, `игрок остановился после гола: ${movement.speed.toFixed(2)}`);
    const stoppedX = movement.state.position.x;
    for (let i = 0; i < 30; i++) frame(eastHeld);
    assert.ok(Math.abs(movement.state.position.x - stoppedX) < 0.3, 'игрок не двигается в Goal');

    // Restart по таймеру: расстановка сброшена колбэком, мяч в центре
    guard = 0;
    while (restartResets === 0 && guard++ < 400) frame({ x: 0, z: 0 });
    assert.equal(restartResets, 1);
    assert.deepEqual(movement.state.position, home);

    // Restart -> Kickoff -> (касание) -> InPlay: возобновление работает
    guard = 0;
    while (ms.state !== S.KICKOFF && guard++ < 200) frame({ x: 0, z: 0 });
    assert.equal(ms.state, S.KICKOFF);
    ms.update(1 / 60, { ballTouched: true });
    assert.equal(ms.state, S.IN_PLAY);
  });
});
