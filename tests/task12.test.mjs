// tests/task12.test.mjs — проверка TASK 12: базовый ИИ движения.
// Чистая логика — computeMovementTarget; интеграция — домашняя пятёрка из
// roster.js на настоящих PlayerMovement + Rapier-капсулах, как в main.js.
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
const { PlayerAI, computeMovementTarget, predictBallPos } = await import('../js/playerAI.js');
const { PlayerSwitcher } = await import('../js/playerSwitcher.js');
const { buildRoster } = await import('../js/roster.js');

const DIMS = {
  halfLength: CONFIG.pitch.length / 2,
  halfWidth: CONFIG.pitch.width / 2,
  goalLineX: CONFIG.pitch.length / 2,
};
const AI_CFG = { ...CONFIG.ai, ...DIMS };

function player(overrides = {}) {
  return {
    id: 'a', role: 'def', team: 'home',
    home: { x: 0, z: 0 }, position: { x: 0, z: 0 },
    ...overrides,
  };
}

describe('TASK 12 — якорь и командный сдвиг (чистая логика)', () => {
  it('без мяча цель — домашняя позиция', () => {
    const p = player({ home: { x: -11, z: -5 }, position: { x: -11, z: -5 } });
    const { target, mode } = computeMovementTarget(p, null, [p], AI_CFG);
    assert.equal(mode, 'anchor');
    assert.deepEqual(target, { x: -11, z: -5 });
  });

  it('якорь сдвигается за мячом ограниченно (блоком, структура цела)', () => {
    const p = player({ home: { x: -11, z: -5 }, position: { x: -11, z: -5 } });
    const other = player({ id: 'b', role: 'mid', home: { x: 14, z: 0 }, position: { x: 14, z: 0 } });
    const ball = { position: { x: 15, z: 0 }, velocity: { x: 0, z: 0 }, ownerTeam: null, ownerId: null };
    const { target, mode } = computeMovementTarget(p, ball, [p, other], AI_CFG);
    assert.equal(mode, 'anchor', 'не ближайший — не бежит к мячу');
    assert.ok(Math.abs(target.x - (-11 + 15 * 0.18)) < 0.01, `x=${target.x}`);
    assert.equal(target.z, -5);
  });
});

describe('TASK 12 — реакция на мяч: только ближайший', () => {
  const self = player();
  const mate = player({ id: 'b', role: 'mid', home: { x: 5, z: 5 }, position: { x: 5, z: 5 } });
  const freeBall = {
    position: { x: 2, z: 0 }, velocity: { x: 3, z: 0 }, ownerTeam: null, ownerId: null,
  };

  it('ближайший идёт на перехват с упреждением по скорости мяча', () => {
    const { target, mode } = computeMovementTarget(self, freeBall, [self, mate], AI_CFG);
    assert.equal(mode, 'chase');
    const expected = predictBallPos(freeBall.position, freeBall.velocity, self.position, AI_CFG);
    assert.ok(Math.abs(target.x - expected.x) < 0.01, `x=${target.x}, ожид ${expected.x}`);
    assert.equal(target.z, expected.z);
  });

  it('не ближайший остаётся на якоре, даже если мяч рядом', () => {
    const far = player({ id: 'c', role: 'fwd', home: { x: -4, z: 3 }, position: { x: -4, z: 3 } });
    const { mode } = computeMovementTarget(far, freeBall, [self, mate, far], AI_CFG);
    assert.equal(mode, 'anchor');
  });

  it('мяч у соперника — ближайший прессингует носителя (TASK 14)', () => {
    const ball = { ...freeBall, ownerTeam: 'away', ownerId: 'opp-9' };
    const { mode } = computeMovementTarget(self, ball, [self, mate], AI_CFG);
    assert.equal(mode, 'press');
  });

  it('мяч у партнёра — поддержка с открыванием; сам ведёт — carry к воротам (TASK 13)', () => {
    const mateBall = { ...freeBall, ownerTeam: 'home', ownerId: 'b' };
    assert.equal(computeMovementTarget(self, mateBall, [self, mate], AI_CFG).mode, 'support');

    const ownBall = { ...freeBall, ownerTeam: 'home', ownerId: 'a' };
    const carry = computeMovementTarget(self, ownBall, [self, mate], AI_CFG);
    assert.equal(carry.mode, 'carry');
    // front-точка ворот соперника: goalLineX − attackFrontDepth (восток для домашних)
    assert.ok(Math.abs(carry.target.x - (AI_CFG.goalLineX - AI_CFG.attackFrontDepth)) < 0.01,
      `carry target x=${carry.target.x}`);
  });

  it('PlayerAI.update возвращает chase-команду в формате ввода', () => {
    const ai = new PlayerAI({ home: { x: 0, z: 0 }, role: 'def', team: 'home', id: 'a' }, AI_CFG);
    const input = ai.update({ position: { x: 0, z: 0 } }, {
      ballPosition: { x: 1.2, z: 0 },
      ballVelocity: { x: 2, z: 0 },
      teammates: [{ id: 'a', role: 'def', position: { x: 0, z: 0 } }],
    });
    assert.equal(input.mode, 'chase');
    assert.ok(input.move.x > 0.9 && Math.abs(input.move.z) < 0.05);
    assert.equal(input.sprint, false, 'дистанция до точки перехвата мала');
  });
});

describe('TASK 12 — базовая позиция вратаря', () => {
  it('далеко от мяча стоит на линии ворот по центру; близко — выходит и смещается за мячом', () => {
    const gk = player({ id: 'gk', role: 'gk', home: { x: -18.5, z: 0 }, position: { x: -18.5, z: 0 } });

    const far = computeMovementTarget(gk, {
      position: { x: 0, z: 0 }, velocity: { x: 0, z: 0 }, ownerTeam: null, ownerId: null,
    }, [gk], AI_CFG);
    assert.equal(far.mode, 'goalkeeper');
    assert.ok(Math.abs(far.target.x - (-AI_CFG.goalLineX + AI_CFG.gkStepOut)) < 0.01);
    assert.equal(far.target.z, 0);

    const close = computeMovementTarget(gk, {
      position: { x: -(AI_CFG.goalLineX - 10), z: 4 }, velocity: { x: 0, z: 0 }, ownerTeam: null, ownerId: null,
    }, [gk], AI_CFG);
    assert.ok(close.target.x > far.target.x, 'вышел из ворот навстречу близкому мячу');
    assert.ok(Math.abs(close.target.z - 4 * AI_CFG.gkBallZFactor) < 0.01);
  });

  it('вратарь гостей зеркален: свои ворота на востоке, выход на запад', () => {
    const gk = player({ id: 'gk2', role: 'gk', team: 'away', home: { x: 18.5, z: 0 }, position: { x: 18.5, z: 0 } });
    const { target } = computeMovementTarget(gk, {
      position: { x: AI_CFG.goalLineX - 10, z: -4 }, velocity: { x: 0, z: 0 }, ownerTeam: null, ownerId: null,
    }, [gk], AI_CFG);
    assert.ok(Math.abs(target.x - (AI_CFG.goalLineX - AI_CFG.gkStepOut)) < 0.4, `x=${target.x}`);
    assert.ok(Math.abs(target.z - (-4 * AI_CFG.gkBallZFactor)) < 0.01);
  });
});

describe('TASK 12 — интеграция: пятёрка домашних двигается как команда', () => {
  const dims = {
    length: CONFIG.pitch.length,
    width: CONFIG.pitch.width,
    halfLength: DIMS.halfLength,
    halfWidth: DIMS.halfWidth,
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

  function makeHomeWorld(ballPos) {
    const entities = buildRoster()
      .filter((def) => def.team === 'home')
      .map((def, index) => {
        const movement = new PlayerMovement({
          halfLength: dims.halfLength,
          halfWidth: dims.halfWidth,
          tuning: { ...CONFIG.movement, startPosition: def.start, startFacing: def.facing },
        });
        const entity = {
          ...def,
          movement,
          physicsIndex: index,
          ai: new PlayerAI(
            { home: def.home, role: def.role, team: def.team, id: def.id },
            AI_CFG,
          ),
        };
        Object.defineProperty(entity, 'position', {
          enumerable: true,
          get: () => movement.state.position,
        });
        physics.setPlayerPose(def.start.x, def.start.z, index);
        return entity;
      });
    const switcher = new PlayerSwitcher(entities, {
      getBallPosition: () => physics.getPosition(),
    });
    physics.update(1 / 60); // капсулы приезжают на стартовые точки
    physics.reset({ x: ballPos.x, y: CONFIG.ball.radius, z: ballPos.z });
    return { entities, switcher };
  }

  function run(world, seconds, controlledInput = { x: 0, z: 0 }) {
    const steps = Math.round(seconds * 60);
    for (let i = 0; i < steps; i++) {
      const ballPosition = physics.getPosition();
      const ballVelocity = physics.getVelocity();
      for (const entity of world.entities) {
        let move;
        let sprint;
        if (world.switcher.isControlled(entity)) {
          move = controlledInput;
          sprint = false;
        } else {
          const input = entity.ai.update(entity.movement.state, {
            ballPosition,
            ballVelocity,
            ballOwnerTeam: null,
            ballOwnerId: null,
            teammates: world.entities.map((other) => ({
              id: other.id, role: other.role, position: other.position,
            })),
          });
          move = input.move;
          sprint = input.sprint;
        }
        const moved = entity.movement.update(1 / 60, move, sprint);
        physics.setPlayerPose(moved.position.x, moved.position.z, entity.physicsIndex);
      }
      physics.update(1 / 60);
    }
  }

  const distTo = (entity, x, z) => Math.hypot(entity.position.x - x, entity.position.z - z);
  const byId = (world, id) => world.entities.find((e) => e.id === id);

  it('мяч в центре: структура не расползается, лишние к мячу не бегут', () => {
    const world = makeHomeWorld({ x: 0, z: 0 });
    run(world, 3);
    for (const entity of world.entities) {
      assert.ok(Number.isFinite(entity.position.x) && Number.isFinite(entity.position.z));
      assert.ok(distTo(entity, entity.home.x, entity.home.z) < 0.6,
        `${entity.id} у дома: дрейф ${distTo(entity, entity.home.x, entity.home.z).toFixed(2)}`);
    }
  });

  it('мяч на востоке вдали: команда сдвигается блоком, вратарь — за мячом по Z', () => {
    const world = makeHomeWorld({ x: 9, z: 4 });
    const df4 = byId(world, 'home-def-4');
    const df5 = byId(world, 'home-def-5');
    const gk = byId(world, 'home-gk');
    const spacingBefore = Math.hypot(df4.position.x - df5.position.x, df4.position.z - df5.position.z);

    run(world, 2.5);

    assert.ok(df5.position.x > df5.home.x + 1.0, `DF5 сдвинулся к мячу: x=${df5.position.x}`);
    assert.ok(df5.position.z > df5.home.z + 0.4, `DF5 сместился и по ширине: z=${df5.position.z}`);
    const spacingAfter = Math.hypot(df4.position.x - df5.position.x, df4.position.z - df5.position.z);
    assert.ok(Math.abs(spacingAfter - spacingBefore) < 0.8,
      `структура сохранена: ${spacingBefore.toFixed(2)} -> ${spacingAfter.toFixed(2)}`);
    assert.ok(gk.position.z > 1.2, `вратарь сместился за мячом: z=${gk.position.z}`);
    assert.ok(distTo(gk, gk.home.x, gk.home.z) < 3, 'вратарь остался у ворот');
  });

  it('свободный мяч рядом с защитником: именно он идёт на перехват', () => {
    // Мяч у DF4 (доля поля от дома), а не у героя — иначе перехват возьмёт герой
    const dfHomeProbe = buildRoster().find((d) => d.id === 'home-def-4').home;
    const world = makeHomeWorld({ x: dfHomeProbe.x + 2.4, z: dfHomeProbe.z + 1.9 });
    const df4 = byId(world, 'home-def-4');
    const df5 = byId(world, 'home-def-5');
    const ball = physics.getPosition();
    const startDist = distTo(df4, ball.x, ball.z);

    run(world, 1.5);

    const nowBall = physics.getPosition();
    assert.ok(distTo(df4, nowBall.x, nowBall.z) < startDist - 1.5,
      `DF4 приблизился к мячу: было ${startDist.toFixed(2)}`);
    assert.ok(distTo(df5, nowBall.x, nowBall.z) > 6, 'DF5 к мячу не побежал');
  });
});
