// tests/task13.test.mjs — проверка TASK 13: атакующий ИИ.
// Решения и поддержка — чистая логика playerAI; интеграция — все 10 футболистов
// из roster.js на настоящих движениях, ведении, пасах/ударах и физике Rapier.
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
const { PassController } = await import('../js/passController.js');
const { ShotController } = await import('../js/shotController.js');
const { PlayerMovement } = await import('../js/playerMovement.js');
const { PlayerAI, computeMovementTarget, decideCarrierAction } = await import('../js/playerAI.js');
const { PlayerSwitcher } = await import('../js/playerSwitcher.js');
const { buildRoster, getAttackGoalSide } = await import('../js/roster.js');

const AI_CFG = {
  ...CONFIG.ai,
  goalLineX: CONFIG.pitch.length / 2,
  halfLength: CONFIG.pitch.length / 2,
  halfWidth: CONFIG.pitch.width / 2,
};

const carrier = { id: 'a', role: 'mid', team: 'home', position: { x: 0, z: 0 } };
const mateFwd = { id: 'b', role: 'fwd', team: 'home', position: { x: 7, z: 2 } };
const ballAt = (x, z) => ({ position: { x, z } });

describe('TASK 13 — решения носителя: удар', () => {
  it('в радиусе от ворот и не слишком широко — удар', () => {
    const decision = decideCarrierAction(carrier, ballAt(AI_CFG.goalLineX - 7.5, 0), [carrier, mateFwd], [], AI_CFG);
    assert.equal(decision.action, 'shoot');
  });

  it('далеко или у бровки — не удар', () => {
    const far = decideCarrierAction(carrier, ballAt(5, 0), [carrier, mateFwd], [], AI_CFG);
    assert.notEqual(far.action, 'shoot');
    const wide = decideCarrierAction(carrier, ballAt(AI_CFG.goalLineX - 7.5, 10), [carrier, mateFwd], [], AI_CFG);
    assert.notEqual(wide.action, 'shoot');
  });
});

describe('TASK 13 — решения носителя: пас', () => {
  it('под прессингом отдаёт открытому партнёру с чистой линией', () => {
    const opponents = [{ position: { x: -1, z: 0 } }]; // висит на носителе сзади
    const decision = decideCarrierAction(carrier, ballAt(0.8, 0), [carrier, mateFwd], opponents, AI_CFG);
    assert.equal(decision.action, 'pass');
    assert.equal(decision.targetId, 'b');
    assert.equal(decision.reason, 'pressure');
  });

  it('линия передачи закрыта соперником посередине — пас не состоится, ведём сами', () => {
    const opponents = [
      { position: { x: -1, z: 0 } },
      { position: { x: 3.9, z: 1 } }, // ровно на отрезке мяч -> партнёр
    ];
    const decision = decideCarrierAction(carrier, ballAt(0.8, 0), [carrier, mateFwd], opponents, AI_CFG);
    assert.equal(decision.action, 'dribble');
  });

  it('без прессинга прогрессивный пас открытому игроку впереди — тоже пас', () => {
    const openMate = { id: 'c', role: 'fwd', team: 'home', position: { x: 9, z: 3 } };
    const opponents = [{ position: { x: -6, z: -6 } }];
    const decision = decideCarrierAction(carrier, ballAt(0.8, 0), [carrier, openMate], opponents, AI_CFG);
    assert.equal(decision.action, 'pass');
    assert.equal(decision.targetId, 'c');
    assert.equal(decision.reason, 'progress');
  });

  it('партнёров в поле нет (только вратарь) — ведём сами', () => {
    const gk = { id: 'gk', role: 'gk', team: 'home', position: { x: -18, z: 0 } };
    const decision = decideCarrierAction(carrier, ballAt(0.8, 0), [carrier, gk], [], AI_CFG);
    assert.equal(decision.action, 'dribble');
  });
});

describe('TASK 13 — поддержка и открывания', () => {
  it('форвард открывается вперёд и в ширину от носителя по своему индексу', () => {
    const fwd = { id: 'f', role: 'fwd', team: 'home', home: { x: 1, z: -6 }, position: { x: 1, z: -6 } };
    const ball = { position: { x: 0, z: 0 }, velocity: { x: 0, z: 0 }, ownerTeam: 'home', ownerId: 'm' };
    const { target, mode } = computeMovementTarget(fwd, ball, [fwd], AI_CFG, [], 0);
    assert.equal(mode, 'support');
    assert.ok(Math.abs(target.x - 7) < 0.01, `x=${target.x} (носитель 0 + advance 7)`);
    assert.ok(Math.abs(target.z - (-4.5)) < 0.01, `z=${target.z} (ширина по supportIndex 0)`);
  });

  it('точка под опекой соперника сдвигается в свободную зону', () => {
    const fwd = { id: 'f', role: 'fwd', team: 'home', home: { x: 1, z: -6 }, position: { x: 1, z: -6 } };
    const ball = { position: { x: 0, z: 0 }, velocity: { x: 0, z: 0 }, ownerTeam: 'home', ownerId: 'm' };
    const opponents = [{ position: { x: 7, z: -4.5 } }]; // стоит ровно на точке открывания
    const { target } = computeMovementTarget(fwd, ball, [fwd], AI_CFG, opponents, 0);
    const distToOpp = Math.hypot(target.x - 7, target.z - (-4.5));
    assert.ok(distToOpp > 1.5, `ушёл от соперника на ${distToOpp.toFixed(2)} м`);
  });

  it('решения носителя принимаются по таймеру, а не каждый кадр', () => {
    const ai = new PlayerAI({ home: { x: 0, z: 0 }, role: 'mid', team: 'home', id: 'a' }, AI_CFG);
    const context = {
      ballPosition: { x: AI_CFG.goalLineX - 7.5, z: 0 },
      ballVelocity: { x: 0, z: 0 },
      ballOwnerTeam: 'home',
      ballOwnerId: 'a',
      teammates: [{ id: 'a', role: 'mid', position: { x: AI_CFG.goalLineX - 8, z: 0 } }],
      opponents: [],
      dt: 1 / 60,
    };
    let shots = 0;
    for (let i = 0; i < 80; i++) {
      const input = ai.update({ position: { x: AI_CFG.goalLineX - 8, z: 0 } }, context);
      if (input.action?.action === 'shoot') shots++;
    }
    assert.equal(shots, 1, 'за 1.3 с ровно одно решение об ударе');
  });
});

describe('TASK 13 — интеграция: гости атакуют по-настоящему', () => {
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
  const GOALS = [
    { side: 1, x: dims.halfLength, z: 0, width: dims.goal.width, height: dims.goal.height },
    { side: -1, x: -dims.halfLength, z: 0, width: dims.goal.width, height: dims.goal.height },
  ];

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

  function makeWorld() {
    const entities = [];
    for (const def of buildRoster()) {
      const movement = new PlayerMovement({
        halfLength: dims.halfLength,
        halfWidth: dims.halfWidth,
        tuning: { ...CONFIG.movement, startPosition: def.start, startFacing: def.facing },
      });
      const entity = {
        ...def,
        movement,
        physicsIndex: entities.length,
        lastMoved: null,
        aiAction: null,
        dribble: new DribbleController(physics, { ...CONFIG.dribbling, radius: CONFIG.ball.radius }),
        ai: new PlayerAI(
          { home: def.home, role: def.role, team: def.team, id: def.id },
          { ...AI_CFG },
        ),
      };
      Object.defineProperty(entity, 'position', {
        enumerable: true,
        get: () => movement.state.position,
      });
      entity.pass = new PassController(physics, entity.dribble, CONFIG.pass, {
        getTeammates: () => entities
          .filter((other) => other.team === entity.team && other !== entity)
          .map((other) => ({ id: other.id, position: other.position, velocity: other.movement.state.velocity })),
      });
      entity.shot = new ShotController(
        physics,
        entity.dribble,
        { ...CONFIG.shot, gravity: Math.abs(CONFIG.ball.gravity) },
        {
          getGoals: () => GOALS,
          getAttackGoal: () => GOALS.find((g) => g.side === getAttackGoalSide(entity.team)) ?? null,
        },
      );
      entities.push(entity);
      physics.setPlayerPose(def.start.x, def.start.z, entity.physicsIndex);
    }
    const switcher = new PlayerSwitcher(entities.filter((e) => e.team === 'home'), {
      getBallPosition: () => physics.getPosition(),
    });
    physics.update(1 / 60);
    for (const entity of entities) entity.dribble.reset();
    return { entities, switcher, shotFiredByAI: false };
  }

  function place(world, entityId, x, z, facing) {
    const entity = world.entities.find((e) => e.id === entityId);
    entity.movement.state.position = { x, z };
    entity.movement.state.velocity = { x: 0, z: 0 };
    entity.movement.state.facing = facing;
    physics.setPlayerPose(x, z, entity.physicsIndex);
    return entity;
  }

  /** Кадр как в main.js: ИИ+движение -> ведение -> исполнение действий ИИ -> шаг мира. */
  function frame(world, controlledInput = { x: 0, z: 0 }) {
    const active = world.switcher.controlled;
    const ballPosition = physics.getPosition();
    const ballVelocity = physics.getVelocity();
    const ownerEntity = world.entities.find((e) => e.dribble.hasPossession) ?? null;
    const supporterIds = world.entities
      .filter((e) => e.team === ownerEntity?.team && e.id !== ownerEntity?.id)
      .map((e) => e.id);

    for (const entity of world.entities) {
      entity.aiAction = null;
      let move;
      let sprint;
      if (entity === active) {
        move = controlledInput;
        sprint = false;
      } else {
        const input = entity.ai.update(entity.movement.state, {
          ballPosition,
          ballVelocity,
          ballOwnerTeam: ownerEntity?.team ?? null,
          ballOwnerId: ownerEntity?.id ?? null,
          teammates: world.entities
            .filter((o) => o.team === entity.team)
            .map((o) => ({ id: o.id, role: o.role, position: o.position })),
          opponents: world.entities
            .filter((o) => o.team !== entity.team)
            .map((o) => ({ id: o.id, role: o.role, position: o.position })),
          supportIndex: supporterIds.indexOf(entity.id),
          dt: 1 / 60,
        });
        entity.aiAction = input.action ?? null;
        move = input.move;
        sprint = input.sprint;
      }
      entity.lastMoved = entity.movement.update(1 / 60, move, sprint);
      physics.setPlayerPose(entity.lastMoved.position.x, entity.lastMoved.position.z, entity.physicsIndex);
    }

    let owner = world.entities.find((e) => e.dribble.hasPossession) ?? null;
    for (const entity of world.entities) {
      if (owner && entity !== owner) continue;
      if (entity.shot.isPending) continue;
      entity.dribble.update(1 / 60, entity.lastMoved);
      if (!owner && entity.dribble.hasPossession) owner = entity;
    }

    for (const entity of world.entities) { entity.shot.update(1 / 60); entity.pass.update(1 / 60); }

    for (const entity of world.entities) {
      if (entity === active || !entity.aiAction) continue;
      const ballNow = physics.getPosition();
      if (entity.aiAction.action === 'shoot') {
        const goalX = getAttackGoalSide(entity.team) * dims.halfLength;
        const res = entity.shot.tryShoot(entity.lastMoved, { x: goalX - ballNow.x, z: -ballNow.z });
        if (res.success) world.shotFiredByAI = true;
      } else if (entity.aiAction.action === 'pass') {
        const mate = world.entities.find((o) => o.id === entity.aiAction.targetId);
        if (mate) {
          entity.pass.tryPass(entity.lastMoved, {
            x: mate.position.x - ballNow.x,
            z: mate.position.z - ballNow.z,
          });
        }
      }
      entity.aiAction = null;
    }

    physics.update(1 / 60);
  }

  const WEST = -Math.PI / 2;

  it('носитель гостей ведёт мяч к западным воротам (движение к воротам работает)', () => {
    const world = makeWorld();
    place(world, 'away-mid-10', -2, 2, WEST);
    // Хозяев уводим на восточную половину: тест измеряет продвижение мяча
    // носителем, а не борьбу с прессингом (второй тест — удар по воротам с вратарём)
    world.entities.filter((e) => e.team === 'home').forEach((e, idx) => {
      place(world, e.id, 14, -8 + idx * 4, Math.PI / 2);
    });
    physics.update(1 / 60);
    physics.reset({ x: -3, y: CONFIG.ball.radius, z: 2 });

    let sawAwayPossession = false;
    let minBallX = Infinity;
    for (let i = 0; i < 240; i++) {
      frame(world);
      if (!sawAwayPossession) {
        sawAwayPossession = world.entities.some((e) => e.team === 'away' && e.dribble.hasPossession);
      }
      minBallX = Math.min(minBallX, physics.getPosition().x);
    }

    // С физикой мяча v2 носитель может отдать мяч вперёд по ходу атаки —
    // проверяем само продвижение мяча к западным воротам под контролем гостей
    assert.ok(minBallX < -5, `мяч продвинулся к воротам гостей: minX=${minBallX.toFixed(2)}`);
    assert.ok(sawAwayPossession, 'гости вели мяч под контролем по ходу атаки');
    for (const entity of world.entities) {
      assert.ok(Number.isFinite(entity.position.x) && Number.isFinite(entity.position.z),
        `${entity.id} позиция конечна`);
    }
  });

  it('носитель гостей в радиусе удара принимает решение и бьёт по воротам', () => {
    const world = makeWorld();
    place(world, 'away-mid-10', -(CONFIG.pitch.length / 2 - 8), 0, WEST);
    physics.update(1 / 60);
    physics.reset({ x: -(CONFIG.pitch.length / 2 - 7.1), y: CONFIG.ball.radius, z: 0 });

    let minVelX = Infinity;
    for (let i = 0; i < 120; i++) {
      frame(world);
      minVelX = Math.min(minVelX, physics.getVelocity().x);
    }
    assert.ok(world.shotFiredByAI, 'ИИ принял решение об ударе и main его исполнил');
    assert.ok(minVelX < -9, `мяч полетел к западным воротам: vx=${minVelX.toFixed(1)}`);
  });
});
