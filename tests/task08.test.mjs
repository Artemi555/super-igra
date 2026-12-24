// tests/task08.test.mjs — проверка TASK 08: пас (E), приём, перехват.
// Игрок, мяч и физика — настоящие (PlayerMovement + Rapier), партнёр/перехватчик —
// отдельные DribbleController со своими фейковыми состояниями, как будет в TASK 11:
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
const { DribbleController } = await import('../js/dribbleController.js');
const { PassController, choosePassTarget, computePassAim } = await import('../js/passController.js');
const { PlayerMovement } = await import('../js/playerMovement.js');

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
let dribble;
let passCtl;
let movement;
let teammates = [];

before(async () => {
  const parent = new THREE.Group();
  physics = new BallPhysics(parent, CONFIG.ball, dims, {
    spawn: { x: CONFIG.ball.spawnX, z: 0 },
    postRadius: CONFIG.pitch.postRadius,
    boardOffset: CONFIG.stadium.boardOffset,
    boardWallHeight: CONFIG.stadium.boardHeight,
  });
  await physics.init();
  dribble = new DribbleController(physics, { ...CONFIG.dribbling, radius: CONFIG.ball.radius });
  passCtl = new PassController(physics, dribble, CONFIG.pass, {
    getTeammates: () => teammates,
  });
  movement = new PlayerMovement({
    halfLength: dims.halfLength,
    halfWidth: dims.halfWidth,
    tuning: { ...CONFIG.movement },
  });
});

after(() => physics.dispose());

/**
 * Один кадр как в main.js + дополнительные контроллеры (партнёры/соперники).
 * extras: [{ controller, state }] — state можно мутировать между кадрами.
 */
function frame({ input = { x: 0, z: 0 }, sprint = false, pass = false, extras = [] } = {}) {
  const moved = movement.update(1 / 60, input, sprint);
  physics.setPlayerPose(moved.position.x, moved.position.z);
  dribble.update(1 / 60, moved);
  let result = null;
  if (pass) result = passCtl.tryPass(moved, input);
  passCtl.update(1 / 60);
  for (const extra of extras) extra.controller.update(1 / 60, extra.state);
  physics.update(1 / 60);
  return result;
}

function resetScenario(ballPosition) {
  teammates = [];
  movement.state.position = { x: 0, z: 0 };
  movement.state.velocity = { x: 0, z: 0 };
  movement.state.facing = Math.PI / 2;
  dribble.reset();
  physics.setPlayerPose(0, 0);
  physics.update(1 / 60); // кинематика приезжает в (0,0) до постановки мяча
  physics.reset(ballPosition);
}

/** Взять мяч под контроль на месте (пара шагов с нулевым вводом). */
function acquireBall() {
  for (let i = 0; i < 30; i++) frame();
  assert.equal(dribble.hasPossession, true);
}

function stationaryState(x, z, facing = Math.PI / 2) {
  return { position: { x, z }, velocity: { x: 0, z: 0 }, facing, speed: 0 };
}

describe('TASK 08 — выбор цели паса (чистая логика)', () => {
  it('выбирает партнёра в конусе по курсу, а не сбоку/сзади', () => {
    const chosen = choosePassTarget({ x: 0, z: 0 }, { x: 1, z: 0 }, [
      { id: 'behind', position: { x: -6, z: 0 } },
      { id: 'side', position: { x: 0, z: -8 } },
      { id: 'ahead', position: { x: 8, z: 1.5 } },
    ]);
    assert.equal(chosen.candidate.id, 'ahead');
  });

  it('упреждение: точка приёма сдвинута по скорости партнёра', () => {
    const aim = computePassAim({ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 0, z: -2 }, 10);
    assert.ok(aim.z < -1, `aim.z=${aim.z} должен быть смещён навстречу движению`);
    assert.ok(Math.abs(aim.x - 10) < 0.01);
  });
});

describe('TASK 08 — пас в пространство и приём самим игроком', () => {
  it('пас отправляет мяч по траектории вперёд и отпускает владение', () => {
    resetScenario({ x: 1.1, y: CONFIG.ball.radius, z: 0 });
    acquireBall();

    const result = frame({ input: { x: 1, z: 0 }, pass: true });
    assert.equal(result.success, true);
    assert.equal(result.targetId, null);
    assert.equal(dribble.hasPossession, false, 'владение отпущено в момент паса');

    const vel = physics.getVelocity();
    assert.ok(vel.x > 6, `мяч летит вперёд: vx=${vel.x}`);
    assert.ok(Math.abs(vel.z) < 1.5, 'траектория по прямой');
  });

  it('игрок добегает и принимает собственную передачу', () => {
    resetScenario({ x: 1.1, y: CONFIG.ball.radius, z: 0 });
    acquireBall();
    const passStartX = physics.getPosition().x;
    frame({ input: { x: 1, z: 0 }, pass: true });

    let reacquired = false;
    for (let i = 0; i < 60 * 6 && !reacquired; i++) {
      frame({ input: { x: 1, z: 0 }, sprint: true });
      reacquired = dribble.hasPossession;
    }
    assert.ok(reacquired, 'игрок принял свой пас');
    assert.ok(physics.getPosition().x > passStartX + 3.5,
      `пас ушёл вперёд: ${passStartX} -> ${physics.getPosition().x}`);
  });

  it('без владения пас невозможен', () => {
    resetScenario({ x: 8, y: CONFIG.ball.radius, z: 0 });
    const result = frame({ input: { x: 1, z: 0 }, pass: true });
    assert.equal(result.success, false);
  });
});

describe('TASK 08 — пас партнёру и перехват', () => {
  it('пас с упреждением доходит до партнёра, и он принимает мяч', () => {
    resetScenario({ x: 1.1, y: CONFIG.ball.radius, z: 0 });
    acquireBall();

    const mateState = stationaryState(8, 1.5);
    const mateDribble = new DribbleController(physics, { ...CONFIG.dribbling, radius: CONFIG.ball.radius });
    teammates = [{ id: 'mate', position: { x: 8, z: 1.5 }, velocity: { x: 0, z: 0 } }];

    const result = frame({ input: { x: 1, z: 0 }, pass: true, extras: [{ controller: mateDribble, state: mateState }] });
    assert.equal(result.success, true);
    assert.equal(result.targetId, 'mate');

    let received = false;
    for (let i = 0; i < 60 * 3 && !received; i++) {
      frame({ input: { x: 1, z: 0 }, extras: [{ controller: mateDribble, state: mateState }] });
      received = mateDribble.hasPossession;
    }
    assert.equal(dribble.hasPossession, false);
    assert.ok(received, 'партнёр принял пас');
  });

  it('соперник на линии паса перехватывает мяч', () => {
    resetScenario({ x: 1.1, y: CONFIG.ball.radius, z: 0 });
    acquireBall();

    const opponentState = stationaryState(6.5, 0);
    const opponentDribble = new DribbleController(physics, { ...CONFIG.dribbling, radius: CONFIG.ball.radius });

    const result = frame({ input: { x: 1, z: 0 }, pass: true, extras: [{ controller: opponentDribble, state: opponentState }] });
    assert.equal(result.success, true);

    let intercepted = false;
    for (let i = 0; i < 60 * 3 && !intercepted; i++) {
      frame({ input: { x: 1, z: 0 }, extras: [{ controller: opponentDribble, state: opponentState }] });
      intercepted = opponentDribble.hasPossession;
    }
    assert.ok(intercepted, 'соперник перехватил пас');
    assert.equal(dribble.hasPossession, false);
  });
});
