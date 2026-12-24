// tests/task11.test.mjs — проверка TASK 11: команды 5×5.
// Ростер — настоящие данные из js/roster.js; интеграция прогоняет всех десятерых
// на настоящих PlayerMovement + Rapier-капсулах, как это делает main.js.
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
const { PlayerAI } = await import('../js/playerAI.js');
const { PlayerSwitcher } = await import('../js/playerSwitcher.js');
const { buildRoster, getAttackGoalSide, HOME_KIT, AWAY_KIT } = await import('../js/roster.js');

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

describe('TASK 11 — составы и расстановка (roster.js)', () => {
  const roster = buildRoster();
  const home = roster.filter((p) => p.team === 'home');
  const away = roster.filter((p) => p.team === 'away');

  it('по 5 футболистов в команде, роли: вратарь, 2 защитника, полузащитник, форвард', () => {
    assert.equal(home.length, 5);
    assert.equal(away.length, 5);
    for (const team of [home, away]) {
      const roles = team.map((p) => p.role).sort();
      assert.deepEqual(roles, ['def', 'def', 'fwd', 'gk', 'mid']);
    }
  });

  it('формы команд различимы; номера внутри команды уникальны, вратарь — №1', () => {
    assert.notEqual(HOME_KIT.shirt, AWAY_KIT.shirt);
    for (const team of [home, away]) {
      const numbers = team.map((p) => p.number);
      assert.equal(new Set(numbers).size, numbers.length, 'номера не повторяются');
      assert.equal(team.find((p) => p.role === 'gk').number, 1);
      assert.ok(team.every((p) => p.kit === (p.team === 'home' ? HOME_KIT : AWAY_KIT)));
    }
  });

  it('все на поле, никто не стоит в мяче и не пересекается с партнёром', () => {
    for (const p of roster) {
      assert.ok(Math.abs(p.start.x) < dims.halfLength, `${p.id} внутри длины`);
      assert.ok(Math.abs(p.start.z) < dims.halfWidth, `${p.id} внутри ширины`);
      // Мяч разводки — в центре поля (как в main после resetKickoffPositions)
      const distToBall = Math.hypot(p.start.x, p.start.z);
      assert.ok(distToBall > 1.2, `${p.id} не в точке мяча: ${distToBall.toFixed(2)} м`);
    }
    for (let i = 0; i < roster.length; i++) {
      for (let j = i + 1; j < roster.length; j++) {
        const d = Math.hypot(roster[i].start.x - roster[j].start.x, roster[i].start.z - roster[j].start.z);
        assert.ok(d > 1.2, `${roster[i].id} и ${roster[j].id} пересекаются: ${d.toFixed(2)} м`);
      }
    }
  });

  it('вратари у своих ворот, команды смотрят на ворота соперника', () => {
    const gkHome = home.find((p) => p.role === 'gk');
    const gkAway = away.find((p) => p.role === 'gk');
    assert.ok(gkHome.start.x < -dims.halfLength + 3 && Math.abs(gkHome.start.z) < 1);
    assert.ok(gkAway.start.x > dims.halfLength - 3 && Math.abs(gkAway.start.z) < 1);
    assert.ok(home.every((p) => Math.sin(p.facing) > 0.7), 'домашние смотрят на восток');
    assert.ok(away.every((p) => Math.sin(p.facing) < -0.7), 'гости смотрят на запад');
    assert.equal(getAttackGoalSide('home'), 1);
    assert.equal(getAttackGoalSide('away'), -1);
  });

  it('герой — первый в ростере (стартовое управление и капсула №0)', () => {
    assert.equal(roster[0].id, 'hero');
    assert.equal(roster[0].team, 'home');
  });
});

describe('TASK 11 — интеграция: 10 футболистов на поле', () => {
  let physics;

  before(async () => {
    const parent = new THREE.Group();
    physics = new BallPhysics(parent, CONFIG.ball, dims, {
      spawn: { x: 0, z: 0 },
      postRadius: CONFIG.pitch.postRadius,
      boardOffset: CONFIG.stadium.boardOffset,
      boardWallHeight: CONFIG.stadium.boardHeight,
    });
    await physics.init();
  });

  after(() => physics.dispose());

  it('все десять стоят на местах, мяч на месте, Q выбирает из своих ближайшего к мячу', () => {
    const entities = buildRoster().map((def, index) => {
      const movement = new PlayerMovement({
        halfLength: dims.halfLength,
        halfWidth: dims.halfWidth,
        tuning: { ...CONFIG.movement, startPosition: def.start, startFacing: def.facing },
      });
      const entity = {
        ...def,
        movement,
        physicsIndex: index,
        ai: new PlayerAI({ home: def.home }, CONFIG.ai),
      };
      Object.defineProperty(entity, 'position', {
        enumerable: true,
        get: () => movement.state.position,
      });
      physics.setPlayerPose(def.start.x, def.start.z, index);
      return entity;
    });

    const switcher = new PlayerSwitcher(
      entities.filter((e) => e.team === 'home'),
      { getBallPosition: () => physics.getPosition() },
    );
    assert.equal(switcher.controlled.id, 'hero');

    // 2 секунды «игры»: герой без ввода, остальные на базовом ИИ (уже дома)
    for (let i = 0; i < 120; i++) {
      for (const entity of entities) {
        const controlled = switcher.isControlled(entity);
        const aiInput = entity.ai.update(entity.movement.state);
        const moved = entity.movement.update(
          1 / 60,
          controlled ? { x: 0, z: 0 } : aiInput.move,
          controlled ? false : aiInput.sprint,
        );
        physics.setPlayerPose(moved.position.x, moved.position.z, entity.physicsIndex);
      }
      physics.update(1 / 60);
    }

    for (const entity of entities) {
      assert.ok(Number.isFinite(entity.position.x) && Number.isFinite(entity.position.z),
        `${entity.id}: позиция конечна`);
      const drift = Math.hypot(entity.position.x - entity.home.x, entity.position.z - entity.home.z);
      assert.ok(drift < 0.5, `${entity.id} остался дома (дрейф ${drift.toFixed(2)} м)`);
    }

    const ball = physics.getPosition();
    assert.ok(Math.hypot(ball.x, ball.z) < 0.3,
      `мяч не сдвинулся с точки: (${ball.x.toFixed(2)}, ${ball.z.toFixed(2)})`);
    assert.ok(physics.getSpeed() < 0.5, `мяч покоится: ${physics.getSpeed().toFixed(2)} м/с`);

    // Q: ближайший из домашних (кроме управляемого героя) к мячу в центре — форвард №9 на (1,-6)
    const switched = switcher.switchToNearestToBall();
    assert.equal(switched.id, 'home-fw-9');
  });
});
