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

  it('v4: мяч плотно у ног на джоге (пружина), на остановке спокойно стоит у точки', () => {
    resetScenario({ x: 1.2, y: CONFIG.ball.radius, z: 0 });
    for (let i = 0; i < 60; i++) stepGame({ x: 1, z: 0 });
    assert.equal(dribble.hasPossession, true);

    const distances = [];
    let possessionFrames = 0;
    for (let i = 0; i < 120; i++) {
      stepGame({ x: 1, z: 0 });
      distances.push(ballPlayerDistance());
      if (dribble.hasPossession) possessionFrames++;
    }
    const spread = Math.max(...distances) - Math.min(...distances);
    // Пружина v4: дистанция заметно дышит (разгон/касания), но не выходит
    // за радиус потери и не липнет к корпусу
    assert.ok(spread > 0.12, `мяч живой: дистанция гуляет, разброс ${spread.toFixed(2)} м`);
    assert.ok(Math.min(...distances) < 1.3, `мяч возвращается к точке касания: min ${Math.min(...distances).toFixed(2)} м`);
    assert.ok(Math.max(...distances) < 2.05, `мяч под контролем: max ${Math.max(...distances).toFixed(2)} м`);
    assert.ok(possessionFrames > 110, `владение удержано: ${possessionFrames}/120 кадров`);
    const ball = physics.getPosition();
    assert.ok(ball.x > movement.state.position.x, 'мяч впереди по ходу движения');

    // Игрок резко тормозит — мяч по инерции укатывается вперёд, затем
    // нога-ловушка возвращает его к точке у ног (v2: ~1.5 с на возврат)
    for (let i = 0; i < 100; i++) stepGame({ x: 0, z: 0 });
    assert.ok(ballPlayerDistance() < 1.2,
      `после торможения мяч у ног: ${ballPlayerDistance().toFixed(2)} м`);
    assert.equal(dribble.hasPossession, true, 'владение не потеряно при остановке');
    assert.ok(physics.getSpeed() < 0.8, `мяч почти стоит: ${physics.getSpeed().toFixed(2)} м/с`);
  });

  it('v4: на спринте мяч выбивается дальше вперёд, чем на джоге', () => {
    const meanAhead = (sprint) => {
      resetScenario({ x: 1.2, y: CONFIG.ball.radius, z: 0 });
      const ds = [];
      for (let i = 0; i < 180; i++) {
        stepGame({ x: 1, z: 0 }, sprint);
        if (i >= 120) ds.push(ballPlayerDistance());
      }
      return ds.reduce((a, b) => a + b, 0) / ds.length;
    };
    const jog = meanAhead(false);
    const sprint = meanAhead(true);
    assert.ok(sprint > jog + 0.12,
      `спринт выбивает мяч дальше: спринт ${sprint.toFixed(2)} м vs джог ${jog.toFixed(2)} м`);
  });

  it('v4: резкий разворот на спринте отрывает мяч (смешанная модель: потеря только на манёвре)', () => {
    resetScenario({ x: 1.2, y: CONFIG.ball.radius, z: 0 });
    for (let i = 0; i < 120; i++) stepGame({ x: 1, z: 0 }, true); // спринт на восток
    assert.equal(dribble.hasPossession, true, 'на спринте по прямой мяч под контролем');

    let maxDist = 0;
    for (let i = 0; i < 60; i++) {
      stepGame({ x: -1, z: 0 }, true); // резкий разворот на запад
      maxDist = Math.max(maxDist, ballPlayerDistance());
    }
    assert.ok(maxDist > 1.7,
      `на резком развороте мяч отрывается от игрока: max ${maxDist.toFixed(2)} м`);
  });

  it('v4: у неподвижного игрока мяч стоит перед ногами и не бьётся о капсулу корпуса', () => {
    resetScenario({ x: 1.0, y: CONFIG.ball.radius, z: 0 });
    for (let i = 0; i < 90; i++) stepGame({ x: 0, z: 0 }); // устояться без движения
    const distances = [];
    for (let i = 0; i < 60; i++) {
      stepGame({ x: 0, z: 0 });
      distances.push(ballPlayerDistance());
    }
    assert.equal(dribble.hasPossession, true);
    // Контакт мяч–капсула игрока = 0.60 м; точка v3 стояла на 0.45 м — мяч
    // прижимался к корпусу и дёргался. v4 держит мяч вне корпуса, спокойно.
    assert.ok(Math.min(...distances) > 0.65,
      `мяч вне корпуса: min ${Math.min(...distances).toFixed(2)} м`);
    assert.ok(physics.getSpeed() < 0.35,
      `мяч почти неподвижен: ${physics.getSpeed().toFixed(2)} м/с`);
  });

  it('v4: быстрый мяч гасится первым касанием (приём с амортизацией)', () => {
    resetScenario({ x: 4, y: CONFIG.ball.radius, z: 0 });
    physics.setVelocity({ x: -9, y: 0, z: 0 }); // мяч летит прямо в неподвижного игрока
    for (let i = 0; i < 45; i++) stepGame({ x: 0, z: 0 });
    assert.equal(dribble.hasPossession, true, 'мяч принят под контроль');
    assert.ok(physics.getSpeed() < 3.5,
      `скорость мяча после приёма низкая: ${physics.getSpeed().toFixed(2)} м/с`);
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
