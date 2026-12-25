// tests/task15.test.mjs — проверка TASK 15: вратари.
// Позиционирование/реакция/бросок/ловля — goalkeeperAI; интеграция — настоящий
// вратарь из roster (PlayerMovement + Rapier-капсула + ведение) против ударов.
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
const { AnimationController, POSE_JOINTS } = await import('../js/animationController.js');
const { GoalkeeperAI, computeGoalkeeperTarget, predictBallCrossing } = await import('../js/goalkeeperAI.js');
const { turnTowardAngle } = await import('../js/utils.js');

const GK_CFG = {
  ...CONFIG.goalkeeper,
  goalLineX: CONFIG.pitch.length / 2,
  halfLength: CONFIG.pitch.length / 2,
  halfWidth: CONFIG.pitch.width / 2,
};

const keeperState = (x = -(GK_CFG.goalLineX - 1.5), z = 0) => ({ position: { x, z } });
const ball = (x, y, z, vx = 0, vy = 0, vz = 0) => ({
  position: { x, y, z }, velocity: { x: vx, y: vy, z: vz },
});

describe('TASK 15 — прогноз пересечения линии ворот', () => {
  it('считает время, точку по Z и высоту прилёта', () => {
    const cross = predictBallCrossing(ball(-(GK_CFG.goalLineX - 5), 2, 2, -10, 1, -2), 1, GK_CFG);
    assert.ok(Math.abs(cross.tGoal - 0.5) < 1e-9);
    assert.ok(Math.abs(cross.zCross - 1) < 1e-9);
    assert.ok(Math.abs(cross.yCross - (2 + 0.5 - 0.5 * 9.81 * 0.25)) < 1e-9);
  });

  it('мяч не к своим воротам или слишком медленный — прогноза нет', () => {
    assert.equal(predictBallCrossing(ball(-15, 1, 0, 10, 0, 0), 1, GK_CFG), null);
    assert.equal(predictBallCrossing(ball(-15, 1, 0, -3, 0, 0), 1, GK_CFG), null);
    // Гости: свои ворота на востоке — мяч на запад для них не угроза
    assert.equal(predictBallCrossing(ball(15, 1, 0, -10, 0, 0), -1, GK_CFG), null);
    assert.ok(predictBallCrossing(ball(15, 1, 0, 10, 0, 0), -1, GK_CFG));
  });
});

describe('TASK 15 — позиционирование и реакция', () => {
  it('мяч далеко: у линии ворот со смещением за мячом; близко — выходит навстречу', () => {
    const far = computeGoalkeeperTarget(keeperState(), ball(0, 1, 4), GK_CFG, 'home');
    assert.equal(far.mode, 'position');
    assert.ok(Math.abs(far.target.x - (-GK_CFG.goalLineX + GK_CFG.stepOutBase)) < 0.01);
    assert.ok(Math.abs(far.target.z - 4 * GK_CFG.ballZFactorFar) < 0.01);

    const close = computeGoalkeeperTarget(keeperState(), ball(-(GK_CFG.goalLineX - 6), 1, -3), GK_CFG, 'home');
    assert.equal(close.mode, 'position');
    assert.ok(close.target.x > far.target.x, 'вышел из ворот навстречу близкому мячу');
    assert.ok(close.target.z < -1.5, 'сместился за мячом по Z сильнее');
  });

  it('удар в створ рядом с вратарём — react в точку пересечения', () => {
    const { target, mode } = computeGoalkeeperTarget(
      keeperState(), ball(-(GK_CFG.goalLineX - 7), 1.2, 0.4, -16, 1, 0.3), GK_CFG, 'home',
    );
    assert.equal(mode, 'react');
    assert.ok(Math.abs(target.z - (0.4 + 0.3 * (7 / 16))) < 0.05, `z=${target.z}`);
  });

  it('удар в дальнюю часть створа близко по времени — dive', () => {
    const { target, mode } = computeGoalkeeperTarget(
      keeperState(), ball(-(GK_CFG.goalLineX - 5), 1, 2.5, -20, 0.5, 0), GK_CFG, 'home',
    );
    assert.equal(mode, 'dive');
    assert.ok(Math.abs(target.z - 2.5) < 0.01);
  });

  it('широкий удар мимо створа — вратарь не реагирует рывком (position)', () => {
    const { mode } = computeGoalkeeperTarget(
      keeperState(), ball(-13, 1, 6, -16, 0, -1), GK_CFG, 'home',
    );
    assert.equal(mode, 'position');
  });

  it('бросок эмитится один раз на эпизод, ловля — только для умеренных скоростей', () => {
    const ai = new GoalkeeperAI({ team: 'home' }, GK_CFG);
    let dives = 0;
    for (let i = 0; i < 30; i++) {
      const input = ai.update(keeperState(), {
        ballPosition: ball(-(GK_CFG.goalLineX - 5), 1, 2.5).position,
        ballVelocity: ball(-(GK_CFG.goalLineX - 5), 1, 2.5, -20, 0.5, 0).velocity,
        dt: 1 / 60,
      });
      if (input.action?.type === 'dive') dives++;
    }
    assert.equal(dives, 1);

    const catchAi = new GoalkeeperAI({ team: 'home' }, GK_CFG);
    const slow = catchAi.update(keeperState(), {
      ballPosition: ball(-(GK_CFG.goalLineX - 2.4), 0.8, 0.2).position,
      ballVelocity: ball(-(GK_CFG.goalLineX - 2.4), 0.8, 0.2, -8, 0, 0).velocity,
      dt: 1 / 60,
    });
    assert.equal(slow.action?.type, 'catch');

    const fastAi = new GoalkeeperAI({ team: 'home' }, GK_CFG);
    const fast = fastAi.update(keeperState(), {
      ballPosition: ball(-(GK_CFG.goalLineX - 2.6), 0.8, 0).position,
      ballVelocity: ball(-(GK_CFG.goalLineX - 2.6), 0.8, 0, -19, 0, 0).velocity,
      dt: 1 / 60,
    });
    assert.notEqual(fast.action?.type, 'catch');
  });

  it('turnTowardAngle идёт кратчайшим путём через ±π с лимитом шага', () => {
    assert.ok(Math.abs(turnTowardAngle(3.0, -3.0, 0.5) - (-3.0)) < 1e-6);
    assert.ok(Math.abs(turnTowardAngle(0, 1, 0.3) - 0.3) < 1e-9);
  });
});

describe('TASK 15 — анимация броска', () => {
  function fakeJoints() {
    const joints = {};
    for (const name of [...POSE_JOINTS, 'root']) {
      joints[name] = { rotation: { x: 0, y: 0, z: 0 }, position: { x: 0, y: 0, z: 0 } };
    }
    joints.hips.position.y = 0.99;
    return joints;
  }

  it('корпус наклоняется в сторону броска и возвращается; setSpeed не прерывает', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.dive(1);
    assert.equal(animator.state, 'dive');

    let maxTilt = 0;
    for (let i = 0; i < 36; i++) {
      animator.update(1 / 120);
      maxTilt = Math.max(maxTilt, joints.root.rotation.z);
    }
    assert.ok(maxTilt > 0.6, `наклон корпуса ${maxTilt}`);

    animator.setSpeed(4.3);
    assert.equal(animator.state, 'dive', 'во время броска локомоция не прерывает');
    for (let i = 0; i < 60; i++) animator.update(1 / 120);
    assert.equal(animator.state, 'run');
    assert.equal(joints.root.rotation.z, 0, 'корпус вернулся вертикально');
  });
});

describe('TASK 15 — интеграция: вратарь против ударов', () => {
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

  function makeKeeper() {
    const movement = new PlayerMovement({
      halfLength: dims.halfLength,
      halfWidth: dims.halfWidth,
      tuning: { ...CONFIG.movement, startPosition: { x: -(GK_CFG.goalLineX - 1.5), z: 0 }, startFacing: Math.PI / 2 },
    });
    const joints = {};
    for (const name of [...POSE_JOINTS, 'root']) {
      joints[name] = { rotation: { x: 0, y: 0, z: 0 }, position: { x: 0, y: 0, z: 0 } };
    }
    joints.hips.position.y = 0.99;
    return {
      movement,
      joints,
      animator: new AnimationController(joints),
      dribble: new DribbleController(physics, { ...CONFIG.dribbling, radius: CONFIG.ball.radius }),
      ai: new GoalkeeperAI({ team: 'home', home: { x: -(GK_CFG.goalLineX - 1.5), z: 0 } }, GK_CFG),
      lastMoved: null,
    };
  }

  function resetKeeper(k) {
    k.movement.state.position = { x: -(GK_CFG.goalLineX - 1.5), z: 0 };
    k.movement.state.velocity = { x: 0, z: 0 };
    k.movement.state.facing = Math.PI / 2;
    k.dribble.reset();
    physics.setPlayerPose(-(GK_CFG.goalLineX - 1.5), 0, 0);
    physics.update(1 / 60);
  }

  /** Кадр как в main: ИИ -> движение+разворот к мячу -> ведение -> действия (dive/catch) -> мир. */
  function frame(k) {
    const input = k.ai.update(k.movement.state, {
      ballPosition: physics.getPosition(),
      ballVelocity: physics.getVelocity(),
      dt: 1 / 60,
    });
    const moved = k.movement.update(1 / 60, input.move, input.sprint);
    const desiredYaw = Math.atan2(physics.getPosition().x - moved.position.x, physics.getPosition().z - moved.position.z);
    const newFacing = turnTowardAngle(moved.facing, desiredYaw, CONFIG.movement.turnRate / 60);
    k.movement.state.facing = newFacing;
    moved.facing = newFacing;
    k.lastMoved = moved;
    physics.setPlayerPose(moved.position.x, moved.position.z, 0);
    k.animator.setSpeed(moved.speed);
    k.animator.update(1 / 60);
    if (!k.dribble.hasPossession) k.dribble.update(1 / 60, moved);
    else k.dribble.update(1 / 60, moved);

    if (input.action?.type === 'dive') {
      const tiltSign = Math.sign(Math.sin(moved.facing)) || 1;
      k.animator.dive(input.action.direction * tiltSign);
    } else if (input.action?.type === 'catch') {
      const vel = physics.getVelocity();
      physics.applyVelocityChange({ x: -vel.x * 0.85, y: -vel.y * 0.85, z: -vel.z * 0.85 });
      k.dribble.forceAcquire();
    }
    physics.update(1 / 60);
    return input;
  }

  const enteredHomeGoal = () => {
    const p = physics.getPosition();
    return p.x < -dims.halfLength && Math.abs(p.z) < dims.goal.width / 2 - CONFIG.ball.radius
      && p.y < dims.goal.height - CONFIG.ball.radius;
  };

  it('быстрый удар по центру отбит корпусом (парирование), гола нет', () => {
    const k = makeKeeper();
    resetKeeper(k);
    physics.reset({ x: -6, y: 1.0, z: 0.5 }, { x: -15, y: 0.8, z: -0.1 });

    let prevPos = { ...k.movement.state.position };
    let maxStep = 0;
    let sawSlowDown = false;
    let goal = false;
    for (let i = 0; i < 120; i++) {
      frame(k);
      const pos = k.movement.state.position;
      maxStep = Math.max(maxStep, Math.hypot(pos.x - prevPos.x, pos.z - prevPos.z));
      prevPos = { ...pos };
      if (physics.getSpeed() < 6) sawSlowDown = true;
      if (enteredHomeGoal()) goal = true;
    }
    assert.equal(goal, false, 'вратарь не пропустил удар по центру');
    assert.ok(sawSlowDown, 'скорость мяча погашена контактом с вратарём');
    assert.ok(maxStep < 0.4, `вратарь не телепортируется: шаг ${maxStep.toFixed(3)} м`);
  });

  it('умеренный удар вратарь ловит: мяч у него, скорость погашена', () => {
    const k = makeKeeper();
    resetKeeper(k);
    physics.reset({ x: -(GK_CFG.goalLineX - 9), y: 0.7, z: 0.3 }, { x: -9, y: 0.3, z: 0 });

    let sawPossession = false;
    for (let i = 0; i < 150; i++) {
      frame(k);
      if (k.dribble.hasPossession) sawPossession = true;
    }
    assert.ok(sawPossession, 'вратарь поймал мяч (владение у вратаря)');
    assert.ok(physics.getSpeed() < 4, `мяч под контролем: ${physics.getSpeed().toFixed(2)} м/с`);
  });

  it('сильный удар в дальний угол не достаёт даже броском — гол возможен', () => {
    const k = makeKeeper();
    resetKeeper(k);
    physics.reset({ x: -(GK_CFG.goalLineX - 6), y: 1.2, z: 2.4 }, { x: -22, y: 0.6, z: 0 });

    let sawDive = false;
    let goal = false;
    for (let i = 0; i < 120; i++) {
      const input = frame(k);
      if (input.mode === 'dive') sawDive = true;
      if (enteredHomeGoal()) goal = true;
    }
    assert.ok(sawDive, 'вратарь бросился за мячом (режим dive был)');
    assert.ok(goal, 'мяч в дальнем углу оказался в воротах — гол засчитывается физикой');
  });
});
