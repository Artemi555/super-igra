// tests/task14.test.mjs — проверка TASK 14: защитный ИИ.
// Чистая логика — computeMovementTarget при владении соперника;
// интеграция — домашняя пятёрка из roster.js на настоящих PlayerMovement.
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

const AI_CFG = {
  ...CONFIG.ai,
  goalLineX: CONFIG.pitch.length / 2,
  halfLength: CONFIG.pitch.length / 2,
  halfWidth: CONFIG.pitch.width / 2,
};

function pl(overrides = {}) {
  return {
    id: 'a', role: 'mid', team: 'home',
    home: { x: 0, z: 0 }, position: { x: 0, z: 0 },
    ...overrides,
  };
}

// Мяч у носителя гостей в точке (6,4), летит на восток (скорость носителя ~ мяч)
const oppBall = {
  position: { x: 6, z: 4 },
  velocity: { x: 2, z: 0 },
  ownerTeam: 'away',
  ownerId: 'opp-10',
};

describe('TASK 14 — прессинг ближайшего', () => {
  it('ближайший к носителю идёт на перехват с упреждением (press)', () => {
    const presser = pl({ id: 'p1', home: { x: 6, z: 5 }, position: { x: 6, z: 5 } });
    const mate = pl({ id: 'p2', role: 'fwd', home: { x: 0, z: -5 }, position: { x: 0, z: -5 } });
    const { target, mode } = computeMovementTarget(presser, oppBall, [presser, mate], AI_CFG, []);
    assert.equal(mode, 'press');
    const expected = predictBallPos(oppBall.position, oppBall.velocity, presser.position, AI_CFG);
    assert.ok(Math.abs(target.x - expected.x) < 0.01, `x=${target.x}, ожид ${expected.x}`);
    assert.ok(Math.abs(target.z - expected.z) < 0.01, `z=${target.z}`);
  });
});

describe('TASK 14 — перекрытие направления к своим воротам (cover)', () => {
  it('второй по близости встаёт между носителем и своими воротами, а не бежит к мячу', () => {
    const presser = pl({ id: 'p1', home: { x: 6, z: 5 }, position: { x: 6, z: 5 } }); // d=1
    const cover = pl({ id: 'p2', home: { x: 8, z: 4 }, position: { x: 8, z: 4 } });     // d=2
    const { target, mode } = computeMovementTarget(cover, oppBall, [presser, cover], AI_CFG, []);
    assert.equal(mode, 'cover');
    assert.ok(Math.abs(target.x - (6 - AI_CFG.coverDepth)) < 0.01, `x=${target.x} (головая сторона)`);
    assert.ok(Math.abs(target.z - 4 * 0.65) < 0.01, `z=${target.z}`);
    assert.ok(target.x < oppBall.position.x, 'точка ближе к своим (западным) воротам, чем мяч');
  });
});

describe('TASK 14 — персональная опека защитника (mark)', () => {
  it('третий в ранжировании защитник держит ближайшего соперника с голевой стороны', () => {
    const presser = pl({ id: 'p1', home: { x: 6, z: 5 }, position: { x: 6, z: 5 } });
    const cover = pl({ id: 'p2', home: { x: 8, z: 4 }, position: { x: 8, z: 4 } });
    const defender = pl({ id: 'd1', role: 'def', home: { x: 0, z: 0 }, position: { x: 0, z: 0 } });
    const opponents = [
      { id: 'opp-10', role: 'mid', position: { x: 6, z: 4 } },
      { id: 'opp-9', role: 'fwd', position: { x: 2, z: 0 } },
    ];
    const { target, mode } = computeMovementTarget(defender, oppBall, [presser, cover, defender], AI_CFG, opponents);
    assert.equal(mode, 'mark');
    assert.ok(Math.abs(target.x - (2 - AI_CFG.markGoalSideOffset)) < 0.01, `x=${target.x}`);
    assert.ok(Math.abs(target.z) < 0.01, `z=${target.z}`);
  });
});

describe('TASK 14 — остальные проседают блоком (defend), мяч не преследуют', () => {
  it('третий игрок не бежит к мячу: defend-якорь у своих ворот и уже́ по центру', () => {
    const presser = pl({ id: 'p1', home: { x: 6, z: 5 }, position: { x: 6, z: 5 } });
    const cover = pl({ id: 'p2', home: { x: 8, z: 4 }, position: { x: 8, z: 4 } });
    const third = pl({ id: 'p3', role: 'fwd', home: { x: 0, z: 0 }, position: { x: 0, z: 0 } });
    const { target, mode } = computeMovementTarget(third, oppBall, [presser, cover, third], AI_CFG, []);
    assert.equal(mode, 'defend');
    const anchorX = 0 + 6 * AI_CFG.ballShiftX; // 1.08
    assert.ok(Math.abs(target.x - (anchorX - AI_CFG.defensiveDrop)) < 0.01, `x=${target.x}`);
    assert.ok(Math.hypot(target.x - 6, target.z - 4) > 5, 'точка далеко от мяча — не преследование');
  });

  it('свободный мяч по-прежнему перехватывает только ближайший (chase, не press)', () => {
    const p = pl({ home: { x: 0, z: 0 }, position: { x: 0, z: 0 } });
    const mate = pl({ id: 'b', home: { x: 5, z: 5 }, position: { x: 5, z: 5 } });
    const free = { position: { x: 2, z: 0 }, velocity: { x: 0, z: 0 }, ownerTeam: null, ownerId: null };
    assert.equal(computeMovementTarget(p, free, [p, mate], AI_CFG, []).mode, 'chase');
  });
});

describe('TASK 14 — интеграция: команда перестраивается в оборону', () => {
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

  it('при мяче у гостя у наших ворот: второй перекрывает, вратарь на линии, форвард не бежит за мячом', () => {
    const carrierPos = { x: -6, z: 2 };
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
          ai: new PlayerAI({ home: def.home, role: def.role, team: def.team, id: def.id }, AI_CFG),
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
    physics.update(1 / 60);
    physics.reset({ x: carrierPos.x, y: CONFIG.ball.radius, z: carrierPos.z });

    const opponents = [
      { id: 'away-mid-10', role: 'mid', position: { ...carrierPos } },
      { id: 'away-fw-9', role: 'fwd', position: { x: -1, z: 6 } },
    ];

    // 2 секунды: герой стоит под управлением (он ближайший — «прессингует» сам игрок),
    // остальные перестраиваются в оборону вокруг статичного носителя
    for (let i = 0; i < 120; i++) {
      for (const entity of entities) {
        let move;
        let sprint;
        if (switcher.isControlled(entity)) {
          move = { x: 0, z: 0 };
          sprint = false;
        } else {
          const input = entity.ai.update(entity.movement.state, {
            ballPosition: carrierPos,
            ballVelocity: { x: 0, z: 0 },
            ballOwnerTeam: 'away',
            ballOwnerId: 'away-mid-10',
            teammates: entities.map((o) => ({ id: o.id, role: o.role, position: o.position })),
            opponents,
            dt: 1 / 60,
          });
          move = input.move;
          sprint = input.sprint;
        }
        const moved = entity.movement.update(1 / 60, move, sprint);
        physics.setPlayerPose(moved.position.x, moved.position.z, entity.physicsIndex);
      }
      physics.update(1 / 60);
    }

    const byId = (id) => entities.find((e) => e.id === id);
    const df5 = byId('home-def-5');
    const fw9 = byId('home-fw-9');
    const gk = byId('home-gk');

    // DF5 стартует вторым по близости (cover), но сближаясь с мячом сам становится
    // ближайшим и переходит в прессинг — роли перераспределяются динамически
    const distDf5FromHome = Math.hypot(df5.position.x - df5.home.x, df5.position.z - df5.home.z);
    assert.ok(distDf5FromHome > 3, `DF5 выдвинулся к мячу: смещение ${distDf5FromHome.toFixed(2)} м`);
    assert.ok(df5.position.x <= carrierPos.x + 1, 'DF5 у мяча с голевой стороны, а не за спиной носителя');
    assert.ok(Math.hypot(df5.position.x - carrierPos.x, df5.position.z - carrierPos.z) < 3.5,
      'DF5 в радиусе прессинга/перекрытия у мяча');

    // Форвард не побежал за мячом: остался далеко от носителя, сместился в defend
    const distFwToBall = Math.hypot(fw9.position.x - carrierPos.x, fw9.position.z - carrierPos.z);
    assert.ok(distFwToBall > 5.5, `FW9 не преследует мяч: ${distFwToBall.toFixed(2)} м`);
    assert.ok(Math.hypot(fw9.position.x - fw9.home.x, fw9.position.z - fw9.home.z) > 1,
      'FW9 при этом перестроился (defend), а не стоит');

    // Вратарь на линии за мячом
    assert.ok(Math.abs(gk.position.x - (-(dims.halfLength - AI_CFG.gkStepOut))) < 1.4,
      `вратарь у линии ворот: x=${gk.position.x.toFixed(2)}`);
    assert.ok(gk.position.z > 0.4, `вратарь сместился за мячом по Z: z=${gk.position.z.toFixed(2)}`);

    for (const entity of entities) {
      assert.ok(Number.isFinite(entity.position.x) && Number.isFinite(entity.position.z));
    }
  });
});
