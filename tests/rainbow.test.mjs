// tests/rainbow.test.mjs — радуга по-нормальному: двухфазный манёвр.
//   1) чистая баллистика computeRainbowVelocity: апекс и точка приземления
//      (кинематическая интеграция без мира);
//   2) секвенсор tickRainbowFlick на стабе мяча: сбор катит мяч назад,
//      флик ровно по истечении gatherTime, потеря владения отменяет сбор;
//   3) настоящий Rapier-мир: мяч перелетает через капсулу соперника,
//      носитель уходит рывком и подбирает мяч после приземления;
//   4) анимация: сбор (подошва назад, взгляд в мяч) -> флик (нога вверх,
//      прогиб назад) в те же ключи, что ведёт физика.
//   npm test
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./three-loader.mjs', import.meta.url);

// Заглушки окружения ДО импорта main.js (как в spaceAction/task07).
globalThis.requestAnimationFrame = () => {};
globalThis.window = globalThis;
const ctxStub = new Proxy({}, {
  get: (t, p) => (p in t ? t[p] : () => {}),
  set: (t, p, v) => { t[p] = v; return true; },
});
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub }),
  addEventListener: () => {},
  getElementById: () => null,
};
globalThis.addEventListener = () => {};

import * as THREE from '../js/vendor/three.module.min.js';
const { computeRainbowVelocity } = await import('../js/shotController.js');
const { tickRainbowFlick } = await import('../js/main.js');
const { CONFIG } = await import('../js/config.js');
const { AnimationController, POSE_JOINTS } = await import('../js/animationController.js');
const { BallPhysics } = await import('../js/ballPhysics.js');
const { DribbleController } = await import('../js/dribbleController.js');
const { PlayerMovement } = await import('../js/playerMovement.js');

const G = Math.abs(CONFIG.ball.gravity);
const BALL_R = CONFIG.ball.radius;

// ---------------------------------------------------------------- баллистика
describe('радуга — баллистика флика (computeRainbowVelocity)', () => {
  /** Кинематический полёт под гравитацией: возвращает апекс и точку падения. */
  function fly(ballPos, velocity) {
    const dt = 1 / 480;
    let { x, y, z } = ballPos;
    let { x: vx, y: vy, z: vz } = velocity;
    let apex = y;
    for (let i = 0; i < 480 * 4; i++) {
      vy -= G * dt;
      x += vx * dt; y += vy * dt; z += vz * dt;
      apex = Math.max(apex, y);
      if (y <= BALL_R && vy < 0) break;
    }
    return { apex, land: { x, z } };
  }

  it('мяч взлетает на заданный апекс и падает точно в точку приземления', () => {
    const ballPos = { x: -0.4, y: BALL_R, z: 0.5 };
    const landing = { x: 3.1, y: BALL_R, z: -0.2 };
    const { velocity, flightTime, apexY } =
      computeRainbowVelocity(ballPos, landing, CONFIG.rainbow.apexHeight, G);
    assert.ok(velocity.y > 5, `сильный подброс флика: vy=${velocity.y.toFixed(2)}`);
    assert.ok(flightTime > 0.9 && flightTime < 1.6, `время полёта ${flightTime.toFixed(2)} с`);
    const { apex, land } = fly(ballPos, velocity);
    assert.ok(Math.abs(apex - apexY) < 0.03, `апекс ${apex.toFixed(2)} ≈ расчётному ${apexY.toFixed(2)}`);
    assert.ok(Math.hypot(land.x - landing.x, land.z - landing.z) < 0.05,
      `приземление (${land.x.toFixed(2)},${land.z.toFixed(2)}) vs цели (${landing.x},${landing.z})`);
  });

  it('апекс выше головы соперника (капсула ~1.72 м) с запасом на радиус мяча', () => {
    const apex = CONFIG.rainbow.apexHeight;
    assert.ok(apex - BALL_R > 1.72, `низ мяча в апексе ${(apex - BALL_R).toFixed(2)} > 1.72`);
    assert.ok(apex > 1.72 + BALL_R, 'центр мяча в апексе выше верха капсулы + радиус');
  });

  it('близ муниципальных: короткий флик тоже даёт дугу с нужным апексом', () => {
    const ballPos = { x: 0, y: BALL_R, z: 0 };
    const landing = { x: 1.2, y: BALL_R, z: 0.3 };
    const { velocity, apexY } = computeRainbowVelocity(ballPos, landing, CONFIG.rainbow.apexHeight, G);
    const { apex, land } = fly(ballPos, velocity);
    assert.ok(Math.abs(apex - apexY) < 0.03);
    assert.ok(Math.hypot(land.x - landing.x, land.z - landing.z) < 0.05);
  });
});

// ---------------------------------------------------------------- секвенсор
describe('радуга — фазы сбора и флика (tickRainbowFlick, стаб мяча)', () => {
  function stubBall(startPos) {
    return {
      pos: { ...startPos },
      vel: { x: 0, y: 0, z: 0 },
      calls: 0,
      getPosition() { return { ...this.pos }; },
      setVelocity(v) { this.vel = { ...v }; this.calls++; },
    };
  }
  function stubEntity() {
    return {
      movement: { state: {
        position: { x: 0, z: 0 }, velocity: { x: 2, z: 0 }, facing: Math.PI / 2, // смотрит на +X
      } },
      dribble: {
        hasPossession: true,
        released: false,
        release() { this.hasPossession = false; this.released = true; },
      },
      dashDir: null,
      dashTimer: 0,
      rainbowFlick: null,
    };
  }

  it('сбор: мяч катится назад (vy=0, скорость назад по курсу), до контакта флика нет', () => {
    const ball = stubBall({ x: 0.7, y: BALL_R, z: 0 });
    const e = stubEntity();
    e.rainbowFlick = { t: CONFIG.rainbow.gatherTime, requirePossession: true, spec: { opp: null, side: 1 } };
    const dt = 1 / 60;
    for (let i = 0; i < 6; i++) {
      assert.equal(tickRainbowFlick(e, dt, ball), 'gather');
      assert.equal(ball.vel.y, 0, 'мяч прижат к земле на сборе');
      assert.ok(ball.vel.x < 2, `мяч идёт назад относительно носителя: vx=${ball.vel.x.toFixed(2)}`);
      assert.equal(e.dribble.hasPossession, true, 'владение удерживается до флика');
    }
  });

  it('флик: ровно через gatherTime мяч уходит вверх по баллистике, владение отпущено, рывок задан', () => {
    const ball = stubBall({ x: -0.4, y: BALL_R, z: 0.6 });
    const e = stubEntity();
    const opp = { movement: { state: { position: { x: 1.5, z: 0 } } } };
    e.rainbowFlick = { t: CONFIG.rainbow.gatherTime, requirePossession: true, spec: { opp, side: 1 } };
    const dt = 1 / 60;
    let state = null;
    for (let i = 0; i < 30 && state !== 'launched'; i++) {
      state = tickRainbowFlick(e, dt, ball);
    }
    assert.equal(state, 'launched');
    assert.equal(e.rainbowFlick, null, 'флик одноразовый');
    assert.ok(ball.vel.y > 5.5, `подброс вверх: vy=${ball.vel.y.toFixed(2)}`);
    assert.ok(ball.vel.x > 0, 'мяч уходит вперёд через соперника');
    assert.equal(e.dribble.hasPossession, false);
    assert.equal(e.dribble.released, true);
    assert.ok(e.rainbowExit, 'после флика — пауза приземления перед рывком');
    assert.ok(e.rainbowExit.dir.x > 0.3, `рывок по курсу вперёд: dx=${e.rainbowExit.dir.x.toFixed(2)}`);
    // Пауза заканчивается — рывок стартует
    for (let i = 0; i < 30 && !e.dashTimer; i++) tickRainbowFlick(e, 1 / 60, ball);
    assert.ok(e.dashTimer > 0.3, 'рывок вокруг соперника стартовал после паузы');
    // Скорость из баллистики: через голову соперника в точку за ним
    const { velocity } = computeRainbowVelocity(
      ball.pos,
      { x: 1.5 + (1.9 / Math.hypot(1.9, -0.6)) * CONFIG.rainbow.landBeyondOpponent, y: BALL_R, z: 0 + (-0.6 / Math.hypot(1.9, -0.6)) * CONFIG.rainbow.landBeyondOpponent + CONFIG.rainbow.landSideOffset },
      CONFIG.rainbow.apexHeight, G,
    );
    assert.ok(Math.abs(ball.vel.y - velocity.y) < 0.01, 'vy совпадает с расчётной баллистикой');
  });

  it('потеря владения на сборе отменяет флик: мяч не запускается', () => {
    const ball = stubBall({ x: 0.7, y: BALL_R, z: 0 });
    const e = stubEntity();
    e.rainbowFlick = { t: CONFIG.rainbow.gatherTime, requirePossession: true, spec: { opp: null, side: 1 } };
    tickRainbowFlick(e, 1 / 60, ball);
    e.dribble.hasPossession = false; // отбор
    const callsBefore = ball.calls;
    assert.equal(tickRainbowFlick(e, 1 / 60, ball), null);
    assert.equal(e.rainbowFlick, null);
    assert.equal(ball.calls, callsBefore, 'после отмены мяч больше не трогаем');
    assert.equal(ball.vel.y, 0);
  });
});

// ---------------------------------------------------------------- Rapier-мир
describe('радуга — настоящий полёт через соперника (Rapier)', () => {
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
  let carrier;
  const OPP_POS = { x: 1.5, z: 0 };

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
    carrier = {
      movement, dribble, dashDir: null, dashTimer: 0, rainbowFlick: null,
    };
  });

  after(() => physics.dispose());

  function resetScenario() {
    movement.state.position = { x: 0, z: 0 };
    movement.state.velocity = { x: 0, z: 0 };
    movement.state.facing = Math.PI / 2; // на +X, соперник впереди
    dribble.reset();
    carrier.dashDir = null;
    carrier.dashTimer = 0;
    carrier.rainbowFlick = null;
    physics.setPlayerPose(0, 0, 0);
    physics.setPlayerPose(OPP_POS.x, OPP_POS.z, 1);
    physics.update(1 / 60);
    physics.reset({ x: 0.7, y: BALL_R, z: 0 });
    physics.setPlayerPose(0, 0, 0);
    physics.setPlayerPose(OPP_POS.x, OPP_POS.z, 1);
  }

  /** Кадр как в main: движение -> позы в физике -> радуга/ведение -> мир. */
  function stepFrame(dt, t) {
    const ballPos = physics.getPosition();
    let move = { x: 0, z: 0 };
    let sprint = false;
    if (carrier.dashTimer > 0) {
      carrier.dashTimer -= dt;
      if (carrier.dashDir) move = carrier.dashDir;
      sprint = true;
    } else if (carrier.rainbowFlick || carrier.rainbowExit) {
      move = { x: 0, z: 0 }; // носитель тормозит на сборе (ввод нулевой)
      sprint = false;
    } else if (t > 0) {
      // после флика игрок бежит к мячу и подбирает его обычным захватом
      const dx = ballPos.x - movement.state.position.x;
      const dz = ballPos.z - movement.state.position.z;
      const len = Math.hypot(dx, dz) || 1;
      move = { x: dx / len, z: dz / len };
      sprint = true;
    }
    const moved = movement.update(dt, move, sprint);
    physics.setPlayerPose(moved.position.x, moved.position.z, 0);
    physics.setPlayerPose(OPP_POS.x, OPP_POS.z, 1);
    const rb = tickRainbowFlick(carrier, dt, physics);
    if (!rb) dribble.update(dt, moved);
    physics.update(dt);
    return rb;
  }

  it('мяч перелетает через капсулу соперника и возвращается носителю', () => {
    resetScenario();
    const dt = 1 / 60;
    // Даём носителю захватить мяч обычным путём
    for (let i = 0; i < 30 && !dribble.hasPossession; i++) stepFrame(dt, 0);
    assert.equal(dribble.hasPossession, true, 'предусловие: мяч под контролем');

    // Старт радуги: сбор 0.20 с, затем флик (side = уход вправо от соперника)
    carrier.rainbowFlick = {
      t: CONFIG.rainbow.gatherTime,
      requirePossession: true,
      spec: { opp: { movement: { state: { position: { ...OPP_POS } } } }, side: 1 },
    };

    let launchedAt = -1;
    let minYOverOpp = Infinity;
    let maxY = 0;
    let possessedDuringFlight = false;
    let regainedAt = -1;
    const total = 4.5;
    for (let t = 0; t < total; t += dt) {
      const wasPossessed = dribble.hasPossession;
      const rb = stepFrame(dt, t);
      if (rb === 'launched') launchedAt = t;
      const bp = physics.getPosition();
      maxY = Math.max(maxY, bp.y);
      if (launchedAt >= 0) {
        const dx = bp.x - OPP_POS.x;
        const dz = bp.z - OPP_POS.z;
        if (Math.hypot(dx, dz) < 0.55) minYOverOpp = Math.min(minYOverOpp, bp.y);
        const sinceLaunch = t - launchedAt;
        if (sinceLaunch > 0.15 && sinceLaunch < 0.95 && dribble.hasPossession) {
          possessedDuringFlight = true;
        }
        if (regainedAt < 0 && dribble.hasPossession && !wasPossessed) regainedAt = t;
      }
      if (regainedAt > 0 && t - regainedAt > 0.3) break;
    }

    assert.ok(launchedAt > 0.1 && launchedAt < 0.4, `флик в момент контакта: ${launchedAt.toFixed(2)} с`);
    assert.ok(maxY > 1.85 && maxY < 2.45, `апекс мяча в мире: ${maxY.toFixed(2)} м`);
    assert.ok(minYOverOpp > 1.72 + BALL_R - 0.12,
      `над соперником центр мяча не ниже ${(1.72 + BALL_R - 0.12).toFixed(2)}: факт ${minYOverOpp.toFixed(2)}`);
    assert.equal(possessedDuringFlight, false, 'в полёте мяч не перезахватывается приклейкой');
    assert.ok(regainedAt > launchedAt && regainedAt - launchedAt < 3.2,
      `носитель подобрал мяч после приземления через ${(regainedAt - launchedAt).toFixed(2)} с`);
  });
});

// ---------------------------------------------------------------- анимация
describe('радуга — анимационные ключи сбора и флика', () => {
  function fakeJoints() {
    const joints = {};
    for (const name of [...POSE_JOINTS, 'root']) {
      joints[name] = { rotation: { x: 0, y: 0, z: 0 }, position: { x: 0, y: 0, z: 0 } };
    }
    joints.hips.position.y = 0.99;
    return joints;
  }
  function collect(joints, joint, axis, seconds) {
    const dt = 1 / 240;
    const values = [];
    for (let i = 0, n = Math.round(seconds / dt); i < n; i++) {
      values.push(joints[joint].rotation[axis]);
    }
    return values;
  }

  it('сбор: флик-нога уходит назад под мяч, голова смотрит вниз; флик: нога резко вверх, корпус назад', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.setSpeed(2);
    animator.rainbow(1);
    const dt = 1 / 240;
    const hipRx = [];
    const headX = [];
    const torsoX = [];
    const hipsY = [];
    for (let i = 0; i < Math.round(0.3 / dt); i++) {
      animator.update(dt);
      hipRx.push(joints.hipR.rotation.x);
      headX.push(joints.head.rotation.x);
      torsoX.push(joints.torso.rotation.x);
      hipsY.push(joints.hips.position.y);
    }
    const at = (arr, sec) => arr[Math.min(arr.length - 1, Math.round(sec / dt))];
    assert.ok(Math.max(...hipRx.slice(0, Math.round(0.09 / dt))) > 0.3,
      `на сборе подошва волочит мяч назад: hipR.x max=${Math.max(...hipRx).toFixed(2)}`);
    assert.ok(Math.max(...headX.slice(0, Math.round(0.12 / dt))) > 0.25,
      'на сборе взгляд в мяч у ног');
    assert.ok(at(hipRx, 0.2) < -0.7, `в контакт флика нога вылетает вверх: hipR.x=${at(hipRx, 0.2).toFixed(2)}`);
    assert.ok(at(torsoX, 0.2) < -0.1, `корпус прогибается назад: torso.x=${at(torsoX, 0.2).toFixed(2)}`);
    assert.ok(at(hipsY, 0.2) > 0.99 + 0.05, 'подскок корпуса при флике');
  });

  it('зеркало: при side=-1 фликует левая нога', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.setSpeed(2);
    animator.rainbow(-1);
    const dt = 1 / 240;
    for (let i = 0; i < Math.round(0.2 / dt); i++) animator.update(dt);
    assert.ok(joints.hipL.rotation.x < -0.7,
      `левая нога фликает: hipL.x=${joints.hipL.rotation.x.toFixed(2)}`);
    assert.ok(joints.hipR.rotation.x > -0.4, 'правая — опорная');
  });
});
