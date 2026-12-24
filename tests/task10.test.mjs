// tests/task10.test.mjs — проверка TASK 10: переключение игроков (Q).
// Игроки, мяч и физика — настоящие (по два PlayerMovement + общий Rapier-мяч,
// у каждого своя капсула и свой DribbleController); камера — настоящая follow.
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
const { PlayerAI, computeHomeInput } = await import('../js/playerAI.js');
const { PlayerSwitcher } = await import('../js/playerSwitcher.js');
const { CameraController } = await import('../js/cameraController.js');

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
    spawn: { x: CONFIG.ball.spawnX, z: 0 },
    postRadius: CONFIG.pitch.postRadius,
    boardOffset: CONFIG.stadium.boardOffset,
    boardWallHeight: CONFIG.stadium.boardHeight,
  });
  await physics.init();
});

after(() => physics.dispose());

/** Мир из двух футболистов как в main: свой movement/dribble/AI у каждого. */
function makeWorld() {
  const mk = (id, start, home, physicsIndex) => {
    const movement = new PlayerMovement({
      halfLength: dims.halfLength,
      halfWidth: dims.halfWidth,
      tuning: { ...CONFIG.movement, startPosition: start, startFacing: Math.PI / 2 },
    });
    const entity = {
      id,
      movement,
      home,
      physicsIndex,
      lastMoved: null,
      dribble: new DribbleController(physics, { ...CONFIG.dribbling, radius: CONFIG.ball.radius }),
      ai: new PlayerAI({ home }, CONFIG.ai),
    };
    Object.defineProperty(entity, 'position', {
      enumerable: true,
      get: () => movement.state.position,
    });
    return entity;
  };

  const a = mk('a', { x: 0, z: 0 }, { x: 6, z: 0 }, 0);
  const b = mk('b', { x: 5, z: 3 }, { x: 5, z: 3 }, 1);
  const entities = [a, b];
  const switcher = new PlayerSwitcher(entities, {
    getBallPosition: () => physics.getPosition(),
  });

  physics.setPlayerPose(a.position.x, a.position.z, 0);
  physics.setPlayerPose(b.position.x, b.position.z, 1);
  physics.update(1 / 60);
  a.dribble.reset();
  b.dribble.reset();
  physics.reset({ x: 1.1, y: CONFIG.ball.radius, z: 0 });
  return { entities, switcher, a, b };
}

/** Кадр цикла как в main.js: движение/ИИ -> позы в физику -> ведение (один владелец) -> шаг мира. */
function frame(world, controlledInput = { x: 0, z: 0 }) {
  for (const entity of world.entities) {
    let move;
    let sprint = false;
    if (world.switcher.isControlled(entity)) {
      move = controlledInput;
    } else {
      const aiInput = entity.ai.update(entity.movement.state);
      move = aiInput.move;
      sprint = aiInput.sprint;
    }
    const moved = entity.movement.update(1 / 60, move, sprint);
    entity.lastMoved = moved;
    physics.setPlayerPose(moved.position.x, moved.position.z, entity.physicsIndex);
  }
  let owner = world.entities.find((e) => e.dribble.hasPossession) ?? null;
  for (const entity of world.entities) {
    if (owner && entity !== owner) continue;
    entity.dribble.update(1 / 60, entity.lastMoved);
    if (!owner && entity.dribble.hasPossession) owner = entity;
  }
  physics.update(1 / 60);
}

describe('TASK 10 — PlayerSwitcher (чистая логика)', () => {
  it('Q выбирает ближайшего к мячу, кроме текущего', () => {
    const current = { id: 'current', position: { x: 2.4, z: 0.4 } }; // практически на мяче
    const far = { id: 'far', position: { x: 10, z: 0 } };
    const near = { id: 'near', position: { x: 3, z: 1 } };
    const switcher = new PlayerSwitcher([current, far, near], {
      getBallPosition: () => ({ x: 2.5, z: 0.5 }),
    });
    assert.equal(switcher.controlled, current);
    const switched = switcher.switchToNearestToBall();
    assert.equal(switched, near, 'текущего не выбираем, хотя он ближе всех');
    assert.equal(switcher.isControlled(near), true);
  });

  it('switchNext идёт по кругу; с одним игроком переключение — no-op', () => {
    const a = { id: 'a', position: { x: 0, z: 0 } };
    const b = { id: 'b', position: { x: 1, z: 0 } };
    const c = { id: 'c', position: { x: 2, z: 0 } };
    const switcher = new PlayerSwitcher([a, b, c]);
    assert.equal(switcher.switchNext(), b);
    assert.equal(switcher.switchNext(), c);
    assert.equal(switcher.switchNext(), a);

    const solo = new PlayerSwitcher([a]);
    assert.equal(solo.switchToNearestToBall(), null);
    assert.equal(solo.controlled, a);
  });
});

describe('TASK 10 — базовый ИИ неуправляемого (PlayerAI)', () => {
  it('идёт к домашней позиции, спринтит на длинной дистанции, останавливается дома', () => {
    const far = computeHomeInput({ position: { x: 0, z: 0 } }, { x: 8, z: 0 }, CONFIG.ai);
    assert.deepEqual(far.move, { x: 1, z: 0 });
    assert.equal(far.sprint, true);
    assert.equal(far.arrived, false);

    const mid = computeHomeInput({ position: { x: 0, z: 0 } }, { x: 3, z: 0 }, CONFIG.ai);
    assert.equal(mid.sprint, false);

    const home = computeHomeInput({ position: { x: 0.2, z: 0 } }, { x: 0, z: 0 }, CONFIG.ai);
    assert.deepEqual(home.move, { x: 0, z: 0 });
    assert.equal(home.arrived, true);
  });
});

describe('TASK 10 — переключение в игре: ИИ бывшего активного и владение', () => {
  it('после Q мяч остаётся у бывшего активного, а сам он по ИИ идёт домой с мячом', () => {
    const world = makeWorld();
    assert.equal(world.switcher.controlled, world.a);

    for (let i = 0; i < 30; i++) frame(world);
    assert.equal(world.a.dribble.hasPossession, true, 'A вёл мяч до переключения');

    const switched = world.switcher.switchToNearestToBall();
    assert.equal(switched, world.b);
    assert.equal(world.a.dribble.hasPossession, true, 'переключение не сбросило владение');

    // 2 секунды: B стоит под управлением без ввода, A — на ИИ идёт домой (6,0) с мячом
    for (let i = 0; i < 120; i++) frame(world);
    assert.ok(world.a.position.x > 2.5, `A идёт по ИИ домой: x=${world.a.position.x}`);
    assert.equal(world.a.dribble.hasPossession, true, 'A по-прежнему ведёт мяч');
    assert.ok(Math.abs(world.b.position.x - 5) < 0.2 && Math.abs(world.b.position.z - 3) < 0.2,
      `B на месте под управлением: (${world.b.position.x}, ${world.b.position.z})`);
  });

  it('второй капсулой физика пользуется: B на пути мяча отбивает его корпусом', () => {
    const world = makeWorld();
    // Мяч катится от B (5,3) на юг — стоячий B второй капсулой должен его задеть
    physics.reset({ x: 5, y: CONFIG.ball.radius, z: 5 });
    physics.setVelocity({ x: 0, y: 0, z: -6 });
    world.b.dribble.reset();
    world.a.dribble.reset();

    let deflected = false;
    for (let i = 0; i < 60 && !deflected; i++) {
      frame(world);
      const vel = physics.getVelocity();
      if (vel.z > -1) deflected = true; // мяч затормозился/отскочил от капсулы B
    }
    assert.ok(deflected, 'капсула второго игрока контактирует с мячом');
  });
});

describe('TASK 10 — камера плавно следует за новым активным', () => {
  it('после setTarget на дальнего игрока камера не телепортируется, а приезжает', () => {
    const camera = new CameraController(CONFIG);
    camera.setTarget(0, 0, 0);
    for (let i = 0; i < 90; i++) camera.update(1 / 60, i / 60);
    const settled = camera.camera.position.clone();

    camera.setTarget(15, 0, 10);
    camera.update(1 / 60, 2);
    const afterOneFrame = camera.camera.position.distanceTo(settled);

    for (let i = 0; i < 180; i++) camera.update(1 / 60, 3 + i / 60);
    const arrived = camera.camera.position.distanceTo(settled);

    assert.ok(afterOneFrame > 0.01, 'камера двинулась');
    assert.ok(afterOneFrame < arrived * 0.25,
      `без телепорта: сдвиг за кадр ${afterOneFrame} против полного ${arrived}`);
    assert.ok(arrived > 8, 'камера доехала до нового игрока');
  });
});
