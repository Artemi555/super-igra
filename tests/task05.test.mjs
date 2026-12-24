// tests/task05.test.mjs — проверка TASK 05: разгон, торможение, повороты, границы поля.
// PlayerMovement — чистая кинематика без DOM/Three.js:
//   npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import { PlayerMovement } from '../js/playerMovement.js';

function makeMovement() {
  return new PlayerMovement({
    halfLength: CONFIG.pitch.length / 2,
    halfWidth: CONFIG.pitch.width / 2,
    tuning: { ...CONFIG.movement },
  });
}

function simulate(movement, seconds, input, sprint = false, dt = 1 / 60) {
  const steps = Math.round(seconds / dt);
  let state;
  for (let i = 0; i < steps; i++) state = movement.update(dt, input, sprint);
  return state;
}

describe('TASK 05 — разгон и торможение', () => {
  it('скорость плавно растёт к беговой и не превышает её', () => {
    const movement = makeMovement();
    let maxSpeed = 0;
    for (let i = 0; i < 120; i++) {
      const s = movement.update(1 / 60, { x: 1, z: 0 });
      maxSpeed = Math.max(maxSpeed, s.speed);
    }
    assert.ok(maxSpeed <= CONFIG.movement.runSpeed + 1e-6);
    assert.ok(maxSpeed > CONFIG.movement.runSpeed - 0.15, `вышел на ${maxSpeed} м/с`);
    assert.ok(movement.state.position.x > 3, 'проехал заметное расстояние');
  });

  it('без ввода тормозится до полной остановки', () => {
    const movement = makeMovement();
    simulate(movement, 1, { x: 1, z: 0 });
    const stopped = simulate(movement, 1.2, { x: 0, z: 0 });
    assert.ok(stopped.speed < 0.05, `скорость ${stopped.speed}`);
  });

  it('Shift даёт спринт заметно быстрее бега', () => {
    const run = simulate(makeMovement(), 1.5, { x: 0, z: -1 }, false);
    const sprint = simulate(makeMovement(), 1.5, { x: 0, z: -1 }, true);
    assert.ok(sprint.speed > run.speed + 1.5);
    assert.ok(Math.abs(sprint.speed - CONFIG.movement.sprintSpeed) < 0.2);
  });

  it('диагональ не быстрее прямой (ввод нормируется)', () => {
    const diagonal = simulate(makeMovement(), 1.5, { x: 1, z: -1 }, false);
    assert.ok(diagonal.speed <= CONFIG.movement.runSpeed + 1e-6);
  });
});

describe('TASK 05 — повороты корпуса', () => {
  it('корпус поворачивается к направлению скорости', () => {
    const movement = makeMovement();
    const s = simulate(movement, 1, { x: 1, z: 0 });
    // Движение в +X = yaw π/2 (модель смотрит в +Z при yaw=0)
    assert.ok(Math.abs(s.facing - Math.PI / 2) < 0.05, `facing ${s.facing}`);
  });

  it('скорость поворота ограничена turnRate (нет мгновенного разворота)', () => {
    const movement = makeMovement();
    simulate(movement, 1, { x: 0, z: -1 }); // бежит на −Z, facing ≈ π
    const startFacing = movement.state.facing;

    // Разворот на +Z: сначала скорость перестраивается (инерция), корпус
    // поворачивается следом. На каждом шаге поворот ≤ turnRate×dt, а за
    // 0.6 с суммарно разворачивается заметно (но далеко не мгновенно).
    let previous = startFacing;
    let maxStepTurn = 0;
    let facing = startFacing;
    for (let i = 0; i < 36; i++) {
      facing = movement.update(1 / 60, { x: 0, z: 1 }).facing;
      let delta = Math.abs(facing - previous);
      if (delta > Math.PI) delta = Math.abs(delta - Math.PI * 2);
      maxStepTurn = Math.max(maxStepTurn, delta);
      previous = facing;
    }
    assert.ok(maxStepTurn <= CONFIG.movement.turnRate / 60 + 1e-6,
      `шаг поворота ${maxStepTurn} больше лимита`);
    const totalTurned = Math.abs(facing - startFacing) > Math.PI
      ? Math.abs(Math.abs(facing - startFacing) - Math.PI * 2)
      : Math.abs(facing - startFacing);
    assert.ok(totalTurned > 2.5 && totalTurned <= Math.PI + 1e-6,
      `развернулся на ${totalTurned} рад за 0.6 с`);
  });
});

describe('TASK 05 — границы поля', () => {
  it('не выходит за линии по длине и ширине, в стену скорость гасится', () => {
    const halfL = CONFIG.pitch.length / 2 - CONFIG.movement.boundsMargin;
    const halfW = CONFIG.pitch.width / 2 - CONFIG.movement.boundsMargin;

    const east = simulate(makeMovement(), 20, { x: 1, z: 0 }, true, 0.05);
    assert.ok(east.position.x <= halfL + 1e-9);
    assert.ok(Math.abs(east.position.x - halfL) < 1e-6, 'прижался к границе у ворот');
    assert.equal(east.velocity.x, 0);

    const north = simulate(makeMovement(), 12, { x: 0, z: -1 }, true, 0.05);
    assert.ok(Math.abs(north.position.z + halfW) < 1e-6);
    assert.equal(north.velocity.z, 0);
  });
});

describe('TASK 05 — независимость от FPS', () => {
  it('один и тот же ввод с разным dt даёт почти одинаковую позицию', () => {
    const run = (dt) => simulate(makeMovement(), 2, { x: 1, z: -0.5 }, false, dt);
    const coarse = run(1 / 30);
    const fine = run(1 / 120);
    assert.ok(Math.abs(coarse.position.x - fine.position.x) < 0.12,
      `x ${coarse.position.x} vs ${fine.position.x}`);
    assert.ok(Math.abs(coarse.position.z - fine.position.z) < 0.12);
    assert.ok(Math.abs(coarse.speed - fine.speed) < 0.05);
  });

  it('нулевой dt не двигает игрока', () => {
    const movement = makeMovement();
    const s = movement.update(0, { x: 1, z: 0 });
    assert.deepEqual(s.position, { x: 0, z: 0 });
    assert.equal(s.speed, 0);
  });
});
