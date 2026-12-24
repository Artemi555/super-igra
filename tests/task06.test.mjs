// tests/task06.test.mjs — проверка TASK 06: физика мяча Rapier на реальном мире.
//   npm test
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

import { CONFIG } from '../js/config.js';
import * as THREE from '../js/vendor/three.module.min.js';

register('./three-loader.mjs', import.meta.url);

// Стаб canvas для текстуры мяча.
const ctxStub = new Proxy({}, {
  get: (t, p) => (p in t ? t[p] : () => {}),
  set: (t, p, v) => { t[p] = v; return true; },
});
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub }),
};

const { BallPhysics } = await import('../js/ballPhysics.js');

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
let parent;

before(async () => {
  parent = new THREE.Group();
  physics = new BallPhysics(parent, CONFIG.ball, dims, {
    spawn: { x: 1.6, z: 0 },
    postRadius: CONFIG.pitch.postRadius,
    boardOffset: CONFIG.stadium.boardOffset,
    boardWallHeight: CONFIG.stadium.boardHeight,
  });
  await physics.init();
});

after(() => {
  physics.dispose();
});

/** Промотать физику; игрока по умолчанию держим в углу, чтобы не мешал тесту. */
function simulate(seconds, playerPose = { x: -18, z: -11 }) {
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) {
    physics.setPlayerPose(playerPose.x, playerPose.z);
    physics.update(1 / 60);
  }
}

describe('TASK 06 — мяч на земле', () => {
  it('после падения мяч остаётся на поверхности (не проваливается) и успокаивается', () => {
    physics.reset({ x: 0, y: 2.5, z: 5 });
    simulate(3);
    const pos = physics.getPosition();
    assert.ok(Math.abs(pos.y - CONFIG.ball.radius) < 0.03, `y=${pos.y}`);
    assert.ok(physics.getSpeed() < 0.15, `скорость ${physics.getSpeed()}`);
  });

  it('мяч отскакивает от земли (высота после удара заметно больше нуля)', () => {
    physics.reset({ x: 0, y: 2.2, z: -5 });
    let bounced = false;
    let minY = Infinity;
    for (let i = 0; i < 90; i++) {
      physics.setPlayerPose(-18, -11);
      physics.update(1 / 60);
      const y = physics.getPosition().y;
      minY = Math.min(minY, y);
      if (minY < CONFIG.ball.radius + 0.05 && y > 0.8) bounced = true;
    }
    assert.ok(minY > CONFIG.ball.radius - 0.08, `мин. центр ${minY}`);
    assert.ok(bounced, 'мяч должен отскочить от земли');
  });
});

describe('TASK 06 — удар и независимость от игрока', () => {
  it('kick даёт мячу скорость в заданную сторону, игрок далеко — мяч летит сам', () => {
    physics.reset({ x: 0, y: CONFIG.ball.radius, z: 0 });
    physics.kick({ direction: { x: 1, z: 0 }, power: 9, lift: 2 });
    const speed = physics.getSpeed();
    assert.ok(speed > 8, `скорость после удара ${speed}`);
    simulate(0.6);
    const pos = physics.getPosition();
    assert.ok(pos.x > 3, `мяч улетел сам: x=${pos.x}`);
  });
});

describe('TASK 06 — борды и ворота', () => {
  it('мяч отскакивает от борда и не проходит сквозь него', () => {
    // Борды стоят прямо по линиям поля: внутренняя грань — на линии (halfWidth)
    const line = CONFIG.pitch.width / 2;
    physics.reset({ x: 0, y: CONFIG.ball.radius, z: line - 1.5 });
    physics.setVelocity({ x: 0, y: 0, z: 6 });
    let maxZ = -Infinity;
    for (let i = 0; i < 70; i++) {
      physics.setPlayerPose(-18, -11);
      physics.update(1 / 60);
      maxZ = Math.max(maxZ, physics.getPosition().z);
    }
    assert.ok(maxZ < line + CONFIG.ball.radius + 0.2,
      `макс. z=${maxZ.toFixed(2)} (грань борда на линии ${line})`);
    assert.ok(physics.getPosition().z < line - 0.5, 'мяч вернулся от борда');
  });

  it('мяч не проходит сквозь стойку ворот', () => {
    physics.reset({ x: 16, y: CONFIG.ball.radius, z: 2.2 });
    const dir = { x: 4, z: 0.8 };
    const len = Math.hypot(dir.x, dir.z);
    physics.setVelocity({ x: (dir.x / len) * 8, y: 0, z: (dir.z / len) * 8 });
    let maxX = -Infinity;
    for (let i = 0; i < 60; i++) {
      physics.setPlayerPose(-18, -11);
      physics.update(1 / 60);
      maxX = Math.max(maxX, physics.getPosition().x);
    }
    assert.ok(maxX < 20.4, `махнул сквозь стойку: maxX=${maxX}`);
  });

  it('мяч залетает в ворота и гаснет в сетке, не проходя её насквозь', () => {
    physics.reset({ x: 15, y: CONFIG.ball.radius, z: 0 });
    physics.setVelocity({ x: 8, y: 0, z: 0 });
    simulate(1.8);
    const pos = physics.getPosition();
    assert.ok(pos.x > CONFIG.pitch.length / 2, `пересёк линию ворот: x=${pos.x}`);
    assert.ok(pos.x < 21.4, `остановился в сетке: x=${pos.x}`);
    assert.ok(pos.y < CONFIG.pitch.goalHeight, 'мяч ниже перекладины');
    assert.ok(physics.getSpeed() < 2.5, `скорость после сетки ${physics.getSpeed()}`);
  });
});

describe('TASK 06 — взаимодействие с игроком', () => {
  it('бегущий игрок корпусом толкает мяч вперёд без глубокого проникновения', () => {
    physics.reset({ x: 2, y: CONFIG.ball.radius, z: 0 });
    let px = 0;
    for (let i = 0; i < 54; i++) {
      physics.setPlayerPose(px, 0);
      px += 3.5 / 60;
      physics.update(1 / 60);
    }
    const pos = physics.getPosition();
    assert.ok(pos.x > 3.0, `мяч толкнули: x=${pos.x}`);
    const distance = Math.hypot(pos.x - px, pos.z);
    assert.ok(distance > 0.5, `мяч внутри корпуса игрока: dist=${distance}`);
  });
});
