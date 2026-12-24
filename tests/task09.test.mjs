// tests/task09.test.mjs — проверка TASK 09: удар (Space) по воротам.
// Игрок, мяч, ворота и физика — настоящие (PlayerMovement + Rapier):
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
const { ShotController, chooseShotGoal, computeShotVelocity } = await import('../js/shotController.js');
const { PlayerMovement } = await import('../js/playerMovement.js');
const { AnimationController, POSE_JOINTS } = await import('../js/animationController.js');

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

/** Конфиг без случайности: удар точно в расчётную точку створа. */
const PRECISE = {
  ...CONFIG.shot,
  gravity: Math.abs(CONFIG.ball.gravity),
  spreadBase: 0,
  spreadPerMeter: 0,
  heightSpread: 0,
  sprintSpreadPenalty: 0,
};

let physics;
let dribble;
let movement;
let busiestShot = null; // контроллер текущего сценария (frame его обновляет)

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

function makeShot(config = PRECISE, callbacks = {}) {
  busiestShot = new ShotController(physics, dribble, config, {
    getGoals: () => GOALS,
    ...callbacks,
  });
  return busiestShot;
}

/** Кадр как в main.js: движение -> поза в физику -> ведение (не во время замаха) -> удар -> шаг мира. */
function frame({ input = { x: 0, z: 0 }, sprint = false, shoot = false } = {}) {
  const moved = movement.update(1 / 60, input, sprint);
  physics.setPlayerPose(moved.position.x, moved.position.z);
  if (!busiestShot?.isPending) dribble.update(1 / 60, moved);
  let result = null;
  if (shoot) result = busiestShot.tryShoot(moved, input);
  busiestShot?.update(1 / 60);
  physics.update(1 / 60);
  return result;
}

function resetScenario(ballPosition, playerPosition = { x: 8, z: 0 }) {
  movement.state.position = { ...playerPosition };
  movement.state.velocity = { x: 0, z: 0 };
  movement.state.facing = Math.PI / 2;
  dribble.reset();
  busiestShot?.reset();
  physics.setPlayerPose(playerPosition.x, playerPosition.z);
  physics.update(1 / 60); // кинематика приезжает к игроку до постановки мяча
  physics.reset(ballPosition);
}

/** Взять мяч под контроль (стоит перед игроком на 1.1 м). */
function acquireBall() {
  for (let i = 0; i < 30; i++) frame();
  assert.equal(dribble.hasPossession, true);
}

/**
 * Гнать симуляцию после удара и следить за пересечением плоскости ворот.
 * @returns {{enteredMouth:boolean, crossedOutside:boolean, maxX:number, strikeSeen:boolean}}
 */
function simulateShot(seconds) {
  const lineX = dims.halfLength;
  const insideZ = dims.goal.width / 2 - CONFIG.ball.radius;
  const underBar = dims.goal.height - CONFIG.ball.radius;
  let prev = physics.getPosition();
  let enteredMouth = false;
  let crossedOutside = false;
  let strikeSeen = false;
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) {
    frame();
    const pos = physics.getPosition();
    if (physics.getSpeed() > 8) strikeSeen = true;
    if (prev.x < lineX && pos.x >= lineX) {
      if (Math.abs(pos.z) < insideZ && pos.y < underBar) enteredMouth = true;
      else crossedOutside = true;
    }
    prev = pos;
  }
  return { enteredMouth, crossedOutside, strikeSeen, end: physics.getPosition() };
}

function fakeJoints() {
  const joints = {};
  for (const name of [...POSE_JOINTS, 'root']) {
    joints[name] = { rotation: { x: 0, y: 0, z: 0 }, position: { x: 0, y: 0, z: 0 } };
  }
  joints.hips.position.y = 0.99;
  return joints;
}

function stepAnim(controller, seconds, dt = 1 / 120) {
  const steps = Math.max(1, Math.round(seconds / dt));
  for (let i = 0; i < steps; i++) controller.update(dt);
}

describe('TASK 09 — чистая баллистика и выбор ворот', () => {
  it('скорость удара приводит мяч в целевую точку за время flightTime', () => {
    const ball = { x: 0, y: 0.35, z: 0 };
    const target = { x: 10, y: 1.0, z: 3 };
    const { velocity, flightTime, distance } = computeShotVelocity(ball, target, 10, 9.81);
    assert.ok(Math.abs(flightTime - distance / 10) < 1e-9);
    // Парабола: y(t) = y0 + vy·t − g·t²/2 обязана дать ровно высоту цели
    const yAtTarget = ball.y + velocity.y * flightTime - 0.5 * 9.81 * flightTime ** 2;
    assert.ok(Math.abs(yAtTarget - target.y) < 1e-9, `y=${yAtTarget}`);
    assert.ok(Math.abs(Math.hypot(velocity.x, velocity.z) - 10) < 1e-9);
  });

  it('ворота выбираются по направлению взгляда/ввода', () => {
    const east = chooseShotGoal({ x: 0, z: 0 }, { x: 1, z: 0 }, GOALS);
    assert.equal(east.side, 1);
    const west = chooseShotGoal({ x: 0, z: 0 }, { x: -1, z: 0 }, GOALS);
    assert.equal(west.side, -1);
    const diag = chooseShotGoal({ x: 12, z: 0 }, { x: -0.2, z: -1 }, GOALS);
    assert.equal(diag.side, -1, 'куда смотрит — туда и ворота');
  });
});

describe('TASK 09 — удар в ворота (интеграция с Rapier)', () => {
  it('точный удар с ~11 м попадает в створ восточных ворот и гаснет в сетке', () => {
    makeShot();
    resetScenario({ x: 9.1, y: CONFIG.ball.radius, z: 0 });
    acquireBall();

    const result = frame({ input: { x: 1, z: 0 }, shoot: true });
    assert.equal(result.success, true);
    assert.equal(result.goalSide, 1);
    assert.equal(busiestShot.isPending, true, 'замах: контакт через strikeDelay');
    assert.equal(dribble.hasPossession, false, 'владение отпущено в замахе');

    const outcome = simulateShot(4);
    assert.ok(outcome.strikeSeen, 'мяч получил скорость удара');
    assert.ok(outcome.enteredMouth, 'мяч пересёк линию ворот в створе');
    assert.ok(outcome.end.x > dims.halfLength && outcome.end.x < dims.halfLength + dims.goal.depth + 0.5,
      `мяч в сетке: x=${outcome.end.x}`);
  });

  it('прицел в угол одним вводом (W) и форс-разбросом уходит мимо ворот', () => {
    // random()=0.01 стабильно даёт максимальный отрицательный разброс (к северу)
    makeShot(
      { ...PRECISE, spreadBase: 0.16, spreadPerMeter: 0 },
      { random: () => 0.01 },
    );
    resetScenario({ x: 9.1, y: CONFIG.ball.radius, z: 0 });
    acquireBall();

    // Диагональ D+W: цель в северный угол; отрицательный разброс тянет ещё севернее — мимо стойки
    const result = frame({ input: { x: 1, z: -1 }, shoot: true });
    assert.equal(result.success, true);
    assert.ok(result.targetPoint.z < -dims.goal.width / 2,
      `цель за стойкой: z=${result.targetPoint.z}`);

    const outcome = simulateShot(4);
    assert.equal(outcome.enteredMouth, false, 'мяч не попал в створ');
    assert.ok(outcome.crossedOutside || Math.abs(outcome.end.z) > 2.5,
      `промах засчитан физикой: end=${JSON.stringify(outcome.end)}`);
  });

  it('форс-разброс по высоте может увести траекторию над перекладиной', () => {
    makeShot(
      { ...PRECISE, heightSpread: 1.8 },
      { random: () => 0.99 },
    );
    resetScenario({ x: 9.1, y: CONFIG.ball.radius, z: 0 });
    acquireBall();

    const result = frame({ input: { x: 1, z: 0 }, shoot: true });
    assert.equal(result.success, true);
    assert.ok(result.targetPoint.y > dims.goal.height,
      `цель выше перекладины: y=${result.targetPoint.y}`);
  });

  it('без мяча рядом удар невозможен; по свободному мячу рядом — возможен', () => {
    makeShot();
    resetScenario({ x: 8, y: CONFIG.ball.radius, z: 6 }); // мяч далеко сбоку
    const far = frame({ input: { x: 1, z: 0 }, shoot: true });
    assert.equal(far.success, false);
    assert.equal(far.reason, 'no-ball');

    // Свободный мяч в 1.2 м перед игроком: удар с ходу без формального владения
    resetScenario({ x: 9.7, y: CONFIG.ball.radius, z: 0 }); // 1.7 м: дальше захвата ведения, ближе looseRadius
    const loose = frame({ input: { x: 1, z: 0 }, shoot: true });
    assert.equal(loose.success, true);
    assert.equal(loose.isLooseBall, true);
  });

  it('второй удар во время замаха отклоняется, после контакта — кулдаун', () => {
    makeShot();
    resetScenario({ x: 9.1, y: CONFIG.ball.radius, z: 0 });
    acquireBall();

    const first = frame({ input: { x: 1, z: 0 }, shoot: true });
    assert.equal(first.success, true);
    const second = frame({ input: { x: 1, z: 0 }, shoot: true });
    assert.equal(second.success, false);
    assert.equal(second.reason, 'windup');

    // Дожидаемся контакта (несколько кадров ~strikeDelay), затем ещё удар — кулдаун
    for (let i = 0; i < 12; i++) frame();
    const afterStrike = frame({ input: { x: 1, z: 0 }, shoot: true });
    assert.equal(afterStrike.success, false);
    assert.equal(afterStrike.reason, 'cooldown');
  });
});

describe('TASK 09 — анимация удара', () => {
  it('нога уходит в замах назад, затем вылетает вперёд, после — возврат в покой', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.shoot();
    assert.equal(animator.state, 'shoot');

    let maxBack = -Infinity;
    let minForward = Infinity;
    const dt = 1 / 120;
    for (let i = 0; i < Math.round(0.45 / dt); i++) {
      animator.update(dt);
      maxBack = Math.max(maxBack, joints.hipR.rotation.x);
      minForward = Math.min(minForward, joints.hipR.rotation.x);
    }
    assert.ok(maxBack > 0.35, `замах назад: hipR max=${maxBack}`);
    assert.ok(minForward < -0.8, `вынос вперёд: hipR min=${minForward}`);

    stepAnim(animator, 0.3);
    assert.equal(animator.state, 'idle', 'после duration аниматор вернулся в покой');
  });

  it('setSpeed во время замаха не прерывает удар, а после возвращает бег', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.shoot();
    stepAnim(animator, 0.15);
    animator.setSpeed(4.3);
    assert.equal(animator.state, 'shoot', 'замах не прерывается локомоцией');
    stepAnim(animator, 0.5);
    assert.equal(animator.state, 'run', 'после удара — бег по фактической скорости');
  });
});
