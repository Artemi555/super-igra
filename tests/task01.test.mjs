// tests/task01.test.mjs — проверка TASK 01: архитектура, цикл, ввод, шаг мяча.
// Проверяем реальные механики чистых модулей (без DOM и Three.js):
//   npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import { clamp, damp, dampFactor } from '../js/utils.js';
import { GameLoop } from '../js/gameLoop.js';
import { PlayerController } from '../js/playerController.js';

function fakeLoopHarness() {
  let scheduled = null;
  let nextId = 1;
  return {
    requestFrame(cb) {
      scheduled = cb;
      return nextId++;
    },
    cancelFrame() {
      scheduled = null;
    },
    step(timestamp) {
      const cb = scheduled;
      scheduled = null;
      assert.ok(cb, 'игровой цикл должен запланировать следующий кадр');
      cb(timestamp);
    },
  };
}

function keyEvent(type, code) {
  const event = new Event(type);
  event.code = code;
  return event;
}

describe('TASK 01 — config', () => {
  it('конфигурация заморожена и содержит цикл/камеру/рендер', () => {
    assert.ok(Object.isFrozen(CONFIG));
    assert.equal(CONFIG.loop.maxDeltaSeconds, 0.05);
    assert.ok(CONFIG.camera.fov > 0);
    assert.equal(CONFIG.renderer.antialias, true);
  });
});

describe('TASK 01 — utils (независимость от FPS)', () => {
  it('clamp ограничивает значение', () => {
    assert.equal(clamp(-1, 0, 5), 0);
    assert.equal(clamp(9, 0, 5), 5);
    assert.equal(clamp(3, 0, 5), 3);
  });

  it('dampFactor одинаков для одного шага dt и двух шагов dt/2', () => {
    const lambda = 3;
    const dt = 1 / 30;
    const oneStep = dampFactor(dt, lambda);
    const twoSteps = 1 - (1 - dampFactor(dt / 2, lambda)) ** 2;
    assert.ok(Math.abs(oneStep - twoSteps) < 1e-9);
    assert.ok(oneStep > 0 && oneStep < 1);
  });

  it('damp плавно приближает значение к цели', () => {
    const mid = damp(0, 10, 3, 1 / 60);
    assert.ok(mid > 0 && mid < 10);
  });
});

describe('TASK 01 — GameLoop', () => {
  it('даёт вызывающему deltaTime в секундах и считает статистику', () => {
    const harness = fakeLoopHarness();
    const ticks = [];
    const loop = new GameLoop({
      onTick: (dt, elapsed) => ticks.push({ dt, elapsed }),
      requestFrame: harness.requestFrame,
      cancelFrame: harness.cancelFrame,
    });

    loop.start();
    harness.step(1000); // первый кадр: dt = 0
    harness.step(1016); // +16 мс
    harness.step(1032); // +16 мс

    assert.equal(ticks.length, 3);
    assert.equal(ticks[0].dt, 0);
    assert.ok(Math.abs(ticks[1].dt - 0.016) < 1e-9);
    assert.ok(Math.abs(ticks[2].elapsed - 0.032) < 1e-9);

    const stats = loop.getStats();
    assert.equal(stats.frames, 3);
    assert.equal(stats.deltaMs, 16);
    assert.ok(stats.fps > 50);

    loop.stop();
  });

  it('обрезает большой deltaTime после паузы вкладки', () => {
    const harness = fakeLoopHarness();
    let lastDt = null;
    const loop = new GameLoop({
      onTick: (dt) => {
        lastDt = dt;
      },
      requestFrame: harness.requestFrame,
      cancelFrame: harness.cancelFrame,
    });

    loop.start();
    harness.step(0);
    harness.step(5000); // 5 секунд спустя
    assert.equal(lastDt, 0.05);
    loop.stop();
  });
});

describe('TASK 01 — PlayerController (ввод)', () => {
  it('WASD даёт нормированный вектор, диагональ не быстрее прямой', () => {
    const target = new EventTarget();
    const player = new PlayerController(target);

    target.dispatchEvent(keyEvent('keydown', 'KeyW'));
    assert.deepEqual(player.getMoveVector(), { x: 0, z: -1 });

    target.dispatchEvent(keyEvent('keydown', 'KeyD'));
    const diagonal = player.getMoveVector();
    assert.ok(Math.abs(Math.hypot(diagonal.x, diagonal.z) - 1) < 1e-9);
    assert.ok(Math.abs(diagonal.x - Math.SQRT1_2) < 1e-9);
    assert.ok(Math.abs(diagonal.z + Math.SQRT1_2) < 1e-9);

    target.dispatchEvent(keyEvent('keyup', 'KeyW'));
    target.dispatchEvent(keyEvent('keyup', 'KeyD'));
    assert.deepEqual(player.getMoveVector(), { x: 0, z: 0 });
    player.dispose();
  });

  it('Shift — спринт, blur сбрасывает зажатые клавиши, есть снимок состояния', () => {
    const target = new EventTarget();
    const player = new PlayerController(target);

    target.dispatchEvent(keyEvent('keydown', 'KeyA'));
    target.dispatchEvent(keyEvent('keydown', 'ShiftLeft'));
    let snapshot = player.getStateSnapshot();
    assert.equal(snapshot.left, true);
    assert.equal(snapshot.sprint, true);

    target.dispatchEvent(new Event('blur'));
    snapshot = player.getStateSnapshot();
    assert.equal(snapshot.left, false);
    assert.equal(snapshot.sprint, false);
    player.dispose();
  });
});

// Физика мяча: ручной интегратор TASK 01 заменён Rapier в TASK 06 — см. tests/task06.test.mjs
