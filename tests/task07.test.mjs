// tests/task07.test.mjs — проверка TASK 07: ведение мяча на Rapier-мире.
// Игрок двигается через настоящий PlayerMovement, мяч — настоящий Rapier:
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
let movement;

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
  movement = new PlayerMovement({
    halfLength: dims.halfLength,
    halfWidth: dims.halfWidth,
    tuning: { ...CONFIG.movement },
  });
});

after(() => physics.dispose());

/** Один общий игровой шаг как в main.js: движение -> поза в физике -> касание -> мир. */
function stepGame(input, sprint = false, dt = 1 / 60) {
  const moved = movement.update(dt, input, sprint);
  physics.setPlayerPose(moved.position.x, moved.position.z);
  dribble.update(dt, moved);
  physics.update(dt);
  return moved;
}

function resetScenario(ballPosition) {
  movement.state.position = { x: 0, z: 0 };
  movement.state.velocity = { x: 0, z: 0 };
  movement.state.facing = Math.PI / 2; // смотрит на +X (к правым воротам)
  dribble.reset();
  // Кинематическое тело сначала приезжает в (0,0) отдельным шагом мира:
  // иначе переезд капсулы сквозь старую позицию мяча даст ложный импульс.
  physics.setPlayerPose(0, 0);
  physics.update(1 / 60);
  physics.reset(ballPosition);
}

function ballPlayerDistance() {
  const b = physics.getPosition();
  const p = movement.state.position;
  return Math.hypot(b.x - p.x, b.z - p.z);
}

describe('TASK 07 — ведение по прямой', () => {
  it('захватывает мяч, ведёт его перед собой и проходит заметное расстояние', () => {
    resetScenario({ x: 1.2, y: CONFIG.ball.radius, z: 0 });

    for (let i = 0; i < 180; i++) stepGame({ x: 1, z: 0 }); // 3 секунды бега на восток

    assert.equal(dribble.hasPossession, true);
    assert.ok(movement.state.position.x > 7, `игрок дошёл до x=${movement.state.position.x}`);
    const ball = physics.getPosition();
    assert.ok(ball.x > movement.state.position.x, 'мяч впереди игрока по ходу движения');
    assert.ok(Math.abs(ball.z - movement.state.position.z) < 1.3, 'мяч не улетел вбок');
    assert.ok(ballPlayerDistance() < 2.3, `мяч под контролем: ${ballPlayerDistance()} м`);
  });

  it('мяч не приклеен: дистанция игрок–мяч заметно меняется между касаниями', () => {
    resetScenario({ x: 1.2, y: CONFIG.ball.radius, z: 0 });
    // Подержать владение, затем замерить разброс дистанции за 2 секунды
    for (let i = 0; i < 60; i++) stepGame({ x: 1, z: 0 });
    assert.equal(dribble.hasPossession, true);

    const distances = [];
    for (let i = 0; i < 120; i++) {
      stepGame({ x: 1, z: 0 });
      distances.push(ballPlayerDistance());
    }
    const spread = Math.max(...distances) - Math.min(...distances);
    assert.ok(spread > 0.08, `дистанция плавает между касаниями: ${spread} м`);
    assert.ok(Math.max(...distances) < 2.5, 'при этом остаётся под контролем');

    // Сильный признак независимости: игрок резко тормозит — мяч по инерции
    // катится вперёд, дистанция заметно растёт (при приклеивании она бы замерла).
    const distanceAtBrake = ballPlayerDistance();
    let ballOutranPlayer = false;
    for (let i = 0; i < 30; i++) {
      const moved = stepGame({ x: 0, z: 0 });
      if (physics.getSpeed() > moved.speed + 1) ballOutranPlayer = true;
    }
    assert.ok(ballOutranPlayer, 'после торможения игрока мяч катится быстрее игрока');
    assert.ok(ballPlayerDistance() > distanceAtBrake + 0.2,
      `мяч убежал вперёд при торможении: ${distanceAtBrake} -> ${ballPlayerDistance()}`);
  });
});

describe('TASK 07 — смена направления', () => {
  it('после поворота на север мяч оказывается впереди в новом направлении', () => {
    resetScenario({ x: 1.2, y: CONFIG.ball.radius, z: 0 });
    for (let i = 0; i < 120; i++) stepGame({ x: 1, z: 0 }); // восток 2 с
    for (let i = 0; i < 120; i++) stepGame({ x: 0, z: -1 }); // север 2 с

    const ball = physics.getPosition();
    const p = movement.state.position;
    assert.equal(dribble.hasPossession, true);
    assert.ok(ball.z < p.z - 0.2, `мяч впереди на север: ball.z=${ball.z}, player.z=${p.z}`);
    assert.ok(p.z < -3, `игрок ушёл на север: z=${p.z}`);
  });
});

describe('TASK 07 — остановка и потеря владения', () => {
  it('когда игрок останавливается, мяч не убегает далеко', () => {
    resetScenario({ x: 1.2, y: CONFIG.ball.radius, z: 0 });
    for (let i = 0; i < 120; i++) stepGame({ x: 1, z: 0 });
    for (let i = 0; i < 120; i++) stepGame({ x: 0, z: 0 });

    assert.ok(physics.getSpeed() < 0.8, `мяч почти стоит: ${physics.getSpeed()} м/с`);
    assert.ok(ballPlayerDistance() < 2.5, 'мяч рядом с остановившимся игроком');
  });

  it('сильный удар вырывает мяч из-под контроля', () => {
    resetScenario({ x: 1.2, y: CONFIG.ball.radius, z: 0 });
    for (let i = 0; i < 60; i++) stepGame({ x: 1, z: 0 });
    assert.equal(dribble.hasPossession, true);

    physics.kick({ direction: { x: 1, z: 0 }, power: 14, lift: 3 });
    stepGame({ x: 1, z: 0 });
    assert.equal(dribble.hasPossession, false);
  });

  it('быстрый мяч мимо игрока не захватывается', () => {
    resetScenario({ x: 3, y: CONFIG.ball.radius, z: 0 });
    physics.setVelocity({ x: 11, y: 0, z: 0 });
    for (let i = 0; i < 30; i++) {
      physics.setPlayerPose(0, 0);
      dribble.update(1 / 60, {
        position: { x: 0, z: 0 }, velocity: { x: 0, z: 0 }, facing: Math.PI / 2, speed: 0,
      });
      physics.update(1 / 60);
    }
    assert.equal(dribble.hasPossession, false);
  });
});
