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

  it('v5: мяч приклеен спереди на джоге (дистанция стабильна у плеча точки), на остановке стоит у ног', () => {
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
    const mean = distances.reduce((a, b) => a + b, 0) / distances.length;
    const spread = Math.max(...distances) - Math.min(...distances);
    // Приклеенный мяч: дистанция держится у плеча точки на джоге
    // (spotBase + spotPerSpeed·4.3 ≈ 1.09 м) и не гуляет туда-сюда
    assert.ok(mean > 0.95 && mean < 1.25, `мяч у точки перед игроком: средняя ${mean.toFixed(2)} м`);
    assert.ok(spread < 0.25, `мяч приклеен — дистанция стабильна, разброс ${spread.toFixed(2)} м`);
    assert.ok(possessionFrames === 120, `владение удержано: ${possessionFrames}/120 кадров`);
    const ball = physics.getPosition();
    assert.ok(ball.x > movement.state.position.x, 'мяч впереди по ходу движения');

    // Игрок резко тормозит — приклеенный мяч остаётся спереди у ног, не укатывается
    for (let i = 0; i < 100; i++) stepGame({ x: 0, z: 0 });
    assert.ok(ballPlayerDistance() < 1.2,
      `после торможения мяч у ног: ${ballPlayerDistance().toFixed(2)} м`);
    assert.equal(dribble.hasPossession, true, 'владение не потеряно при остановке');
    assert.ok(physics.getSpeed() < 0.8, `мяч почти стоит: ${physics.getSpeed().toFixed(2)} м/с`);
  });

  it('v5: на спринте приклеенный мяч дальше вперёд, чем на джоге (плечо растёт со скоростью)', () => {
    const meanAhead = (sprint) => {
      resetScenario({ x: 1.2, y: CONFIG.ball.radius, z: 0 });
      // Старт подальше от восточного борта: на спринте за 3 с игрок проходит
      // ~19 м и упирается в стену, где точка приклеивания зажимается в поле
      movement.state.position = { x: -9, z: 0 };
      physics.setPlayerPose(-9, 0);
      physics.update(1 / 60);
      physics.reset({ x: -7.8, y: CONFIG.ball.radius, z: 0 });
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

  it('v5: мяч приклеен — резкий разворот на спринте не отрывает его, он остаётся спереди', () => {
    resetScenario({ x: 1.2, y: CONFIG.ball.radius, z: 0 });
    for (let i = 0; i < 120; i++) stepGame({ x: 1, z: 0 }, true); // спринт на восток
    assert.equal(dribble.hasPossession, true, 'на спринте по прямой мяч под контролем');

    let possessionFrames = 0;
    let maxLag = 0;
    for (let i = 0; i < 60; i++) {
      stepGame({ x: -1, z: 0 }, true); // резкий разворот на запад
      if (dribble.hasPossession) possessionFrames++;
      // Регрессия «мяч отстаёт на развороте»: угол между направлением на мяч
      // и facing не должен уходить в сторону/назад, пока игрок разворачивается
      const b = physics.getPosition();
      const lagAng = Math.atan2(b.x - movement.state.position.x, b.z - movement.state.position.z);
      let lag = lagAng - movement.state.facing;
      while (lag > Math.PI) lag -= Math.PI * 2;
      while (lag < -Math.PI) lag += Math.PI * 2;
      maxLag = Math.max(maxLag, Math.abs(lag));
    }
    assert.equal(dribble.hasPossession, true, 'приклеенный мяч не потерян на развороте');
    assert.ok(possessionFrames > 50, `владение удержано на развороте: ${possessionFrames}/60 кадров`);
    assert.ok(maxLag < 0.45,
      `мяч не отстаёт на развороте: max угол ${(maxLag * 180 / Math.PI).toFixed(0)}°`);
    const ball = physics.getPosition();
    assert.ok(ball.x < movement.state.position.x - 0.3,
      `после разворота мяч спереди на запад: ball.x=${ball.x.toFixed(2)}, player.x=${movement.state.position.x.toFixed(2)}`);
  });

  it('v5: у неподвижного игрока приклеенный мяч стоит перед ногами и не бьётся о капсулу корпуса', () => {
    resetScenario({ x: 1.0, y: CONFIG.ball.radius, z: 0 });
    for (let i = 0; i < 90; i++) stepGame({ x: 0, z: 0 }); // устояться без движения
    const distances = [];
    for (let i = 0; i < 60; i++) {
      stepGame({ x: 0, z: 0 });
      distances.push(ballPlayerDistance());
    }
    assert.equal(dribble.hasPossession, true);
    // Контакт мяч–капсула игрока = 0.60 м; приклеенная точка стоит на 0.66 м —
    // мяч вне корпуса и почти неподвижен (пружинные модели v3/v4 тут дёргались)
    assert.ok(Math.min(...distances) > 0.63,
      `мяч вне корпуса: min ${Math.min(...distances).toFixed(2)} м`);
    assert.ok(physics.getSpeed() < 0.35,
      `мяч почти неподвижен: ${physics.getSpeed().toFixed(2)} м/с`);
  });

  it('v5: быстрый мяч прилипает к ноге при приёме (скорость гаснет касанием)', () => {
    resetScenario({ x: 4, y: CONFIG.ball.radius, z: 0 });
    physics.setVelocity({ x: -9, y: 0, z: 0 }); // мяч летит прямо в неподвижного игрока
    for (let i = 0; i < 45; i++) stepGame({ x: 0, z: 0 });
    assert.equal(dribble.hasPossession, true, 'мяч принят под контроль');
    assert.ok(physics.getSpeed() < 3.5,
      `скорость мяча после приёма низкая: ${physics.getSpeed().toFixed(2)} м/с`);
  });

  it('цепкость: быстрый мяч вскользь у тела (13 м/с, сдвиг 0.9 м) прилипает, а не пролетает мимо', () => {
    resetScenario({ x: 1.4, y: CONFIG.ball.radius, z: 0.9 });
    physics.setVelocity({ x: -13, y: 0, z: 0 }); // быстрый пас вскользь мимо игрока
    for (let i = 0; i < 60; i++) stepGame({ x: 0, z: 0 });
    assert.equal(dribble.hasPossession, true, 'мяч у тела приклеился и не пролетел мимо');
    assert.ok(physics.getSpeed() < 3.5,
      `скорость мяча после приёма низкая: ${physics.getSpeed().toFixed(2)} м/с`);
    assert.ok(ballPlayerDistance() < 1.5,
      `мяч остался у игрока: ${ballPlayerDistance().toFixed(2)} м`);
  });

  it('цепкость: мяч у ног, уходящий от бегущего игрока, цепляется по относительной скорости', () => {
    resetScenario({ x: 1.2, y: CONFIG.ball.radius, z: 0 });
    movement.state.velocity = { x: 4.3, z: 0 }; // игрок уже бежит на джоге на восток
    physics.setVelocity({ x: 9, y: 0, z: 0 }); // мяч впереди у ног, уходит быстрее игрока
    for (let i = 0; i < 30; i++) stepGame({ x: 1, z: 0 });
    assert.equal(dribble.hasPossession, true,
      'мяч прилип сразу по относительной скорости, не дожидаясь замедления трением');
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
