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
const { buildPitch } = await import('../js/pitch.js');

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
  it('мяч упруго отпружинивает от борда на линии и не проходит сквозь него', () => {
    // Борды стоят прямо по линиям поля: внутренняя грань — на линии (halfWidth).
    // Отскок живой: входящие 9 м/с → обратная скорость > 5.5 м/с (restitution
    // борда 0.8 в среднем с мячом 0.62 ≈ 0.7 минус потери на качении).
    const line = CONFIG.pitch.width / 2;
    physics.reset({ x: 0, y: CONFIG.ball.radius, z: line - 1.5 });
    physics.setVelocity({ x: 0, y: 0, z: 9 });
    let maxZ = -Infinity;
    let minVz = Infinity;
    for (let i = 0; i < 70; i++) {
      physics.setPlayerPose(-18, -11);
      physics.update(1 / 60);
      maxZ = Math.max(maxZ, physics.getPosition().z);
      minVz = Math.min(minVz, physics.getVelocity().z);
    }
    assert.ok(maxZ < line + CONFIG.ball.radius + 0.08,
      `макс. z=${maxZ.toFixed(2)} (грань борда на линии ${line})`);
    assert.ok(minVz < -5.5, `обратная скорость vz=${minVz.toFixed(2)} — мяч не пружинит от борда`);
    assert.ok(physics.getPosition().z < line - 0.5, 'мяч вернулся от борда');
  });

  it('мяч отпружинивает и от торцевого борда (вне створа ворот)', () => {
    const lineX = CONFIG.pitch.length / 2;
    physics.reset({ x: lineX - 1.5, y: CONFIG.ball.radius, z: 6 });
    physics.setVelocity({ x: 9, y: 0, z: 0 });
    let maxX = -Infinity;
    let minVx = Infinity;
    for (let i = 0; i < 70; i++) {
      physics.setPlayerPose(-18, -11);
      physics.update(1 / 60);
      maxX = Math.max(maxX, physics.getPosition().x);
      minVx = Math.min(minVx, physics.getVelocity().x);
    }
    assert.ok(maxX < lineX + CONFIG.ball.radius + 0.08,
      `макс. x=${maxX.toFixed(2)} (грань торцевого борда на линии ${lineX})`);
    assert.ok(minVx < -5.5, `обратная скорость vx=${minVx.toFixed(2)}`);
  });

  it('мяч в углу поля не вылетает сквозь стык бордов', () => {
    const lineX = CONFIG.pitch.length / 2;
    const lineZ = CONFIG.pitch.width / 2;
    physics.reset({ x: lineX - 1.2, y: CONFIG.ball.radius, z: lineZ - 1.2 });
    physics.setVelocity({ x: 6.4, y: 0, z: 6.4 });
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < 90; i++) {
      physics.setPlayerPose(-18, -11);
      physics.update(1 / 60);
      const p = physics.getPosition();
      maxX = Math.max(maxX, p.x);
      maxZ = Math.max(maxZ, p.z);
    }
    assert.ok(maxX < lineX + CONFIG.ball.radius + 0.1, `вылетел в углу по x: ${maxX.toFixed(2)}`);
    assert.ok(maxZ < lineZ + CONFIG.ball.radius + 0.1, `вылетел в углу по z: ${maxZ.toFixed(2)}`);
  });

  it('мяч не проходит сквозь стойку ворот', () => {
    physics.reset({ x: CONFIG.pitch.length / 2 - 4, y: CONFIG.ball.radius, z: 2.2 });
    const dir = { x: 4, z: 0.8 };
    const len = Math.hypot(dir.x, dir.z);
    physics.setVelocity({ x: (dir.x / len) * 8, y: 0, z: (dir.z / len) * 8 });
    let maxX = -Infinity;
    for (let i = 0; i < 60; i++) {
      physics.setPlayerPose(-18, -11);
      physics.update(1 / 60);
      maxX = Math.max(maxX, physics.getPosition().x);
    }
    assert.ok(maxX < CONFIG.pitch.length / 2 + 0.4, `махнул сквозь стойку: maxX=${maxX}`);
  });

  it('мяч залетает в ворота и гаснет в сетке, не проходя её насквозь', () => {
    physics.reset({ x: CONFIG.pitch.length / 2 - 4, y: CONFIG.ball.radius, z: 0 });
    physics.setVelocity({ x: 8, y: 0, z: 0 });
    simulate(1.8);
    const pos = physics.getPosition();
    assert.ok(pos.x > CONFIG.pitch.length / 2, `пересёк линию ворот: x=${pos.x}`);
    assert.ok(pos.x < CONFIG.pitch.length / 2 + CONFIG.pitch.goalDepth + 0.1, `остановился в сетке: x=${pos.x}`);
    assert.ok(pos.y < CONFIG.pitch.goalHeight, 'мяч ниже перекладины');
    assert.ok(physics.getSpeed() < 2.5, `скорость после сетки ${physics.getSpeed()}`);
  });
});

describe('Борды визуально: грани на линях, ряды сплошные, углы закрыты', () => {
  const halfL = CONFIG.pitch.length / 2;
  const halfW = CONFIG.pitch.width / 2;
  const goalHalfW = CONFIG.pitch.goalWidth / 2;

  function boardBoxes() {
    const { group } = buildPitch(CONFIG);
    group.updateMatrixWorld(true);
    const boxes = [];
    group.traverse((obj) => {
      if (obj.isMesh && (obj.name === 'BoardCorner'
        || obj.parent?.name?.startsWith('Boards_'))) {
        boxes.push({ name: obj.name, parent: obj.parent.name, box: new THREE.Box3().setFromObject(obj) });
      }
    });
    return boxes;
  }

  /** Покрытие отрезка [lo, hi] интервалами без разрывов > 0.05. */
  function covered(intervals, lo, hi) {
    const sorted = intervals.sort((a, b) => a[0] - b[0]);
    let reach = lo;
    for (const [a, b] of sorted) {
      if (a > reach + 0.05) return false;
      reach = Math.max(reach, b);
    }
    return reach >= hi - 0.05;
  }

  it('длинные борды: внутренняя грань на линии, сегменты без разрывов от угла до угла', () => {
    const boxes = boardBoxes().filter((b) => b.parent.startsWith('Boards_z'));
    assert.ok(boxes.length > 0, 'длинные борды найдены');
    for (const b of boxes) {
      const face = b.box.min.z > 0 ? b.box.min.z : -b.box.max.z;
      assert.ok(Math.abs(face - halfW) < 0.03, `грань борда ${face.toFixed(3)} != линии ${halfW}`);
    }
    for (const s of [1, -1]) {
      const intervals = boxes
        .filter((b) => Math.sign(b.box.min.z + b.box.max.z) === s)
        .map((b) => [b.box.min.x, b.box.max.x]);
      assert.ok(covered(intervals, -halfL, halfL), `разрыв в длинном борду стороны ${s}`);
    }
  });

  it('торцевые борды: грани на линях, покрывают отрезки от штанг до углов', () => {
    const boxes = boardBoxes().filter((b) => b.parent.startsWith('Boards_x'));
    assert.ok(boxes.length > 0, 'торцевые борды найдены');
    for (const b of boxes) {
      const face = b.box.min.x > 0 ? b.box.min.x : -b.box.max.x;
      assert.ok(Math.abs(face - halfL) < 0.03, `грань борда ${face.toFixed(3)} != линии ${halfL}`);
    }
    for (const s of [1, -1]) {
      for (const zs of [1, -1]) {
        const intervals = boxes
          .filter((b) => Math.sign(b.box.min.x + b.box.max.x) === s
            && Math.sign(b.box.min.z + b.box.max.z) === zs)
          .map((b) => [Math.min(Math.abs(b.box.min.z), Math.abs(b.box.max.z)),
            Math.max(Math.abs(b.box.min.z), Math.abs(b.box.max.z))]);
        assert.ok(covered(intervals, goalHalfW, halfW),
          `разрыв в торцевом борду x=${s} z=${zs}`);
      }
    }
  });

  it('угловые блоки закрывают все четыре угла', () => {
    const corners = boardBoxes().filter((b) => b.name === 'BoardCorner');
    assert.equal(corners.length, 4, 'угловых блоков — 4');
    for (const sx of [1, -1]) {
      for (const sz of [1, -1]) {
        const p = new THREE.Vector3(sx * (halfL + 0.15), CONFIG.stadium.boardHeight / 2, sz * (halfW + 0.15));
        assert.ok(corners.some((c) => c.box.containsPoint(p)), `угол (${sx},${sz}) не закрыт`);
      }
    }
  });
});

describe('Физика мяча v2: сопротивление, качение, закрутка', () => {
  it('мяч с 12 м/с останавливается сам по сопротивлению воздуха и качению, не укатываясь через полполя', () => {
    physics.reset({ x: -16, y: CONFIG.ball.radius, z: 8 });
    physics.setVelocity({ x: 12, y: 0, z: 0 });
    simulate(6);
    const pos = physics.getPosition();
    assert.ok(physics.getSpeed() < 0.12, `мяч остановился: ${physics.getSpeed().toFixed(2)} м/с`);
    assert.ok(pos.x > -16 && pos.x < 16,
      `мяч остановился в поле, а не у борда: x=${pos.x.toFixed(2)}`);
  });

  it('закрученный мяч загибается по Магнусу относительно прямого', () => {
    const fly = (curl) => {
      physics.reset({ x: 0, y: 2.5, z: 0 });
      physics.setVelocity({ x: 14, y: 3, z: 0 });
      if (curl) physics.applySpin({ y: curl });
      simulate(0.8);
      return physics.getPosition();
    };
    const straight = fly(0);
    const curled = fly(8);
    const deviation = Math.abs(curled.z - straight.z);
    assert.ok(deviation > 0.35,
      `Магнус отклонил мяч на ${deviation.toFixed(2)} м (straight z=${straight.z.toFixed(2)}, curled z=${curled.z.toFixed(2)})`);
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
