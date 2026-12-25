// tests/task04.test.mjs — проверка TASK 04: состояния анимаций и плавность переходов.
// Контроллер работает с фейковыми пивотами (rotation/position), Three.js не нужен:
//   npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { AnimationController, POSE_JOINTS } from '../js/animationController.js';

function fakeJoints() {
  const joints = {};
  for (const name of [...POSE_JOINTS, 'root']) {
    joints[name] = { rotation: { x: 0, y: 0, z: 0 }, position: { x: 0, y: 0, z: 0 } };
  }
  joints.hips.position.y = 0.99;
  return joints;
}

function step(controller, seconds, dt = 1 / 60) {
  const steps = Math.max(1, Math.round(seconds / dt));
  for (let i = 0; i < steps; i++) controller.update(dt);
}

/** Собрать ряд позы сустава за время при текущем состоянии. */
function collect(controller, joints, joint, seconds) {
  const values = [];
  const dt = 1 / 120;
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    controller.update(dt);
    values.push(joints[joint].rotation.x);
  }
  return values;
}

describe('TASK 04 — Idle', () => {
  it('стоит в базовой стойке: локти присогнуты, руки слегка отведены', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    step(animator, 0.5);
    assert.equal(animator.state, 'idle');
    assert.ok(joints.elbowL.rotation.x < -0.15);
    assert.ok(joints.shoulderL.rotation.z > 0.05);
    assert.ok(joints.shoulderR.rotation.z < -0.05);
  });
});

describe('TASK 04 — Run и Sprint', () => {
  it('ноги в противофазе с большой амплитудой, колено сгибается', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.setState('run');
    step(animator, 0.4); // завершить блендинг

    const hipL = collect(animator, joints, 'hipL', 0.8);
    const maxHip = Math.max(...hipL);
    const minHip = Math.min(...hipL);
    assert.ok(maxHip > 0.55, `мах вперёд ${maxHip}`);
    assert.ok(minHip < -0.55, `мах назад ${minHip}`);
    assert.ok(Math.abs(joints.hipR.rotation.x) > 0.1); // нога B тоже движется
    assert.ok((joints.hipL.rotation.x > 0) !== (joints.hipR.rotation.x > 0), 'ноги в противофазе в случайный момент цикла');
    assert.ok(joints.kneeL.rotation.x > 0.4 || joints.kneeR.rotation.x > 0.4, 'колено сгибается в переносе');
  });

  it('спринт шире бега и сильнее наклоняет корпус', () => {
    const runJoints = fakeJoints();
    const run = new AnimationController(runJoints);
    run.setState('run');
    step(run, 0.4);
    const runSwing = Math.max(...collect(run, runJoints, 'hipL', 0.8));

    const sprintJoints = fakeJoints();
    const sprint = new AnimationController(sprintJoints);
    sprint.setState('sprint');
    step(sprint, 0.4);
    const sprintSwing = Math.max(...collect(sprint, sprintJoints, 'hipL', 0.7));

    assert.ok(sprintSwing > runSwing + 0.1, `спринт ${sprintSwing} > бег ${runSwing}`);
    assert.ok(sprintJoints.torso.rotation.x > runJoints.torso.rotation.x - 0.05);
  });
});

describe('TASK 04 — плавность переходов', () => {
  it('переключение Idle -> Run не даёт скачка позы в первый кадр', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    step(animator, 0.6); // устаканиться в idle

    const before = joints.hipL.rotation.x;
    animator.setState('run');
    animator.update(1 / 60);
    const afterFirstFrame = joints.hipL.rotation.x;
    assert.ok(Math.abs(afterFirstFrame - before) < 0.15, `скачок ${before} -> ${afterFirstFrame}`);

    step(animator, 0.6);
    const swing = collect(animator, joints, 'hipL', 0.8);
    assert.ok(Math.max(...swing) > 0.55, 'после перехода бег полноценный');
  });

  it('фаза цикла не зависит от FPS (dt=1/60 и dt=1/30 дают ту же позу)', () => {
    const make = () => {
      const joints = fakeJoints();
      const animator = new AnimationController(joints);
      animator.setState('run');
      return { animator, joints };
    };
    const a = make();
    step(a.animator, 1.3, 1 / 60);
    const b = make();
    step(b.animator, 1.3, 1 / 30);

    assert.ok(Math.abs(a.joints.hipL.rotation.x - b.joints.hipL.rotation.x) < 0.2,
      `${a.joints.hipL.rotation.x} vs ${b.joints.hipL.rotation.x}`);
  });
});

describe('TASK 04 — Stop и Turn', () => {
  it('Stop после бега завершается и возвращает в Idle', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.setState('sprint');
    step(animator, 0.5);

    animator.setState('stop');
    assert.equal(animator.state, 'stop');
    step(animator, 1.0);
    assert.equal(animator.state, 'idle');
  });

  it('Turn разворачивает модель на 180° и возвращается в Idle', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    step(animator, 0.3);

    const startYaw = joints.root.rotation.y;
    animator.turn(1);
    assert.equal(animator.state, 'turn');
    step(animator, 1.0);

    assert.equal(animator.state, 'idle');
    const delta = Math.abs(joints.root.rotation.y - startYaw);
    assert.ok(Math.abs(delta - Math.PI) < 0.02, `разворот ${delta}`);
  });

  it('setSpeed: движение -> run/sprint, остановка -> stop -> idle', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);

    animator.setSpeed(2);
    assert.equal(animator.state, 'run');
    animator.setSpeed(6);
    assert.equal(animator.state, 'sprint');
    animator.setSpeed(0);
    assert.equal(animator.state, 'stop');
    step(animator, 1.0);
    assert.equal(animator.state, 'idle');
  });
});

describe('Анимации финтов (апгрейд-4): feint / rainbow / roulette', () => {
  it('финт: корпус кренится в сторону ухода и возвращается, состояние завершается локомоцией', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.setSpeed(3);
    animator.feint(1);
    assert.equal(animator.state, 'feint');
    step(animator, 0.18);
    assert.ok(joints.root.rotation.z > 0.12,
      `корень наклонился в сторону финта: z=${joints.root.rotation.z.toFixed(2)}`);
    step(animator, 0.5);
    assert.equal(animator.state, 'run', 'после финта — снова бег');
    assert.ok(Math.abs(joints.root.rotation.z) < 0.02, 'наклон корня снят');
  });

  it('ложный удар: сначала нога уходит в замах', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.setSpeed(2);
    animator.feint(-1, true);
    step(animator, 0.06);
    assert.ok(joints.hipR.rotation.x > 0.3,
      `нога в замахе ложного удара: hipR.x=${joints.hipR.rotation.x.toFixed(2)}`);
  });

  it('радуга: подскок корпуса и флик ноги вверх', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    const baseY = joints.hips.position.y;
    animator.setSpeed(2);
    animator.rainbow();
    assert.equal(animator.state, 'rainbow');
    step(animator, 0.2);
    assert.ok(joints.hips.position.y > baseY + 0.03,
      `подскок на радуге: hipsY=${joints.hips.position.y.toFixed(3)} vs базы ${baseY}`);
    assert.ok(joints.hipR.rotation.x < -0.25,
      `нога фликует мяч вверх: hipR.x=${joints.hipR.rotation.x.toFixed(2)}`);
    step(animator, 0.5);
    assert.equal(animator.state, 'run', 'после радуги — снова бег');
    assert.ok(Math.abs(joints.root.rotation.x) < 0.02, 'отклонение корпуса снято');
  });

  it('рулетка: корень разворачивается на пол-оборота к середине и возвращается в исходную ориентацию', () => {
    const joints = fakeJoints();
    joints.root.rotation.y = 0.7;
    const animator = new AnimationController(joints);
    animator.setSpeed(4);
    animator.roulette(1);
    assert.equal(animator.state, 'roulette');
    step(animator, 0.3); // половина манёвра (duration 0.6)
    const midYaw = joints.root.rotation.y;
    assert.ok(Math.abs(midYaw - (0.7 + Math.PI)) < 0.7,
      `в середине рулетки разворот ~180°: yaw=${midYaw.toFixed(2)}`);
    step(animator, 0.45);
    assert.equal(animator.state, 'run', 'после рулетки — снова бег');
    assert.ok(Math.abs(joints.root.rotation.y - 0.7) < 0.02,
      `ориентация корня возвращена: yaw=${joints.root.rotation.y.toFixed(2)}`);
  });
});

describe('Анимации отборов и подкатов (апгрейд-5): tackle / slide / stumble', () => {
  it('отбор стоя: нога выпадает вперёд и выпрямляется, таз проваливается, затем возврат в бег', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    const baseY = joints.hips.position.y;
    animator.setSpeed(3);
    animator.tackle(1);
    assert.equal(animator.state, 'tackle');
    step(animator, 0.16);
    assert.ok(joints.hipR.rotation.x < -0.45,
      `выпад правой ногой в мяч: hipR.x=${joints.hipR.rotation.x.toFixed(2)}`);
    assert.ok(joints.kneeR.rotation.x < 0.3,
      `нога выпрямлена: kneeR.x=${joints.kneeR.rotation.x.toFixed(2)}`);
    assert.ok(joints.hips.position.y < baseY - 0.2,
      `таз провалился в выпаде: hipsY=${joints.hips.position.y.toFixed(2)}`);
    assert.ok(joints.root.rotation.x > 0.12,
      `корень клюнул вперёд: rootX=${joints.root.rotation.x.toFixed(2)}`);
    step(animator, 0.6);
    assert.equal(animator.state, 'run', 'после отбора — снова бег');
    assert.ok(Math.abs(joints.root.rotation.x) < 0.02, 'наклон корня снят');
  });

  it('подкат: таз на земле, нога выпрямлена вперёд, корпус откинут назад, затем подъём в бег', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    const baseY = joints.hips.position.y;
    animator.setSpeed(4);
    animator.slideTackle(1);
    assert.equal(animator.state, 'slide');
    step(animator, 0.3);
    assert.ok(joints.hips.position.y < baseY - 0.4,
      `таз на земле: hipsY=${joints.hips.position.y.toFixed(2)} vs базы ${baseY}`);
    assert.ok(joints.hipR.rotation.x < -0.9,
      `нога выбрашена вперёд: hipR.x=${joints.hipR.rotation.x.toFixed(2)}`);
    assert.ok(joints.kneeR.rotation.x < 0.25,
      `нога выпрямлена: kneeR.x=${joints.kneeR.rotation.x.toFixed(2)}`);
    assert.ok(joints.torso.rotation.x < -0.15,
      `корпус откинут назад: torso.x=${joints.torso.rotation.x.toFixed(2)}`);
    step(animator, 0.7);
    assert.equal(animator.state, 'run', 'после подката игрок поднялся и бежит');
    assert.ok(Math.abs(joints.root.rotation.z) < 0.02, 'крен корня снят');
  });

  it('подкат с промахом (длинный duration): держится на земле дольше и зеркально левой ногой', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    const baseY = joints.hips.position.y;
    animator.slideTackle(-1, 1.22);
    step(animator, 0.7);
    assert.equal(animator.state, 'slide', 'промах: игрок ещё на земле');
    assert.ok(joints.hips.position.y < baseY - 0.4,
      `таз всё ещё внизу: hipsY=${joints.hips.position.y.toFixed(2)}`);
    assert.ok(joints.hipL.rotation.x < -0.9,
      `зеркально выбивает левая: hipL.x=${joints.hipL.rotation.x.toFixed(2)}`);
    step(animator, 0.7);
    assert.equal(animator.state, 'idle', 'после долгого подката — подъём в покой (скорость не задана)');
  });

  it('спотыкание носителя: руки-мельница в обе стороны, колено подламывается, затем возврат', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.setSpeed(3);
    animator.stumble(1);
    assert.equal(animator.state, 'stumble');
    const leftArm = collect(animator, joints, 'shoulderL', 0.3);
    assert.ok(Math.min(...leftArm) < -0.8,
      `рука взлетает вперёд-вверх: min=${Math.min(...leftArm).toFixed(2)}`);
    assert.ok(Math.max(...leftArm) > 0.4,
      `рука отмахивает назад: max=${Math.max(...leftArm).toFixed(2)}`);
    step(animator, 0.4);
    assert.equal(animator.state, 'run', 'после спотыкания — снова бег');
    assert.ok(Math.abs(joints.root.rotation.z) < 0.02, 'виляние корня снято');
  });

  it('setSpeed не прерывает отборы и подкат, но запоминает скорость', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.setSpeed(3);
    animator.slideTackle(1);
    animator.setSpeed(0); // игрок на земле — скорость 0
    assert.equal(animator.state, 'slide', 'подкат не прерывается локомоцией');
    step(animator, 1.0);
    assert.equal(animator.state, 'idle', 'вернулся по запомненной скорости 0');
  });
});

describe('TASK 04/05 — скорость: Stop при плавном замедлении', () => {
  it('постепенное снижение скорости через setSpeed проходит через Stop, затем Idle', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.setSpeed(3);
    assert.equal(animator.state, 'run');
    for (const speed of [2, 1, 0.5, 0.2, 0.1, 0.01]) animator.setSpeed(speed);
    assert.equal(animator.state, 'stop');
    step(animator, 1.0);
    assert.equal(animator.state, 'idle');
  });
});
