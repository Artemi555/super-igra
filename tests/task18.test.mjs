// tests/task18.test.mjs — проверка TASK 18: пауза и UI-слои.
// Проверяем: Esc в снимке ввода; чистую функцию слоёв resolveEscapeAction
// (экспортируется из main.js — импорт с заглушками rAF/DOM, boot не запускаем);
// заморозку машины состояний на паузе (мяч/ИИ в main не обновляются, пока
// isPaused — системы match пропускаются).
//   npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./three-loader.mjs', import.meta.url);

// Заглушки окружения ДО импорта main.js: на верхнем уровне он только ставит
// requestAnimationFrame(boot...) — boot мы не запускаем.
globalThis.requestAnimationFrame = () => {};
globalThis.window = globalThis;
const ctxStub = new Proxy({}, {
  get: (t, p) => (p in t ? t[p] : () => {}),
  set: (t, p, v) => { t[p] = v; return true; },
});
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub }),
};

const { PlayerController } = await import('../js/playerController.js');
const { MatchState, MATCH_STATES } = await import('../js/matchState.js');
const { resolveEscapeAction } = await import('../js/main.js');

const S = MATCH_STATES;
const DIMS = { goalLineX: 20, goalWidth: 6, goalHeight: 2.2 };

describe('TASK 18 — Esc в PlayerController', () => {
  it('snapshot.escape следует за клавишей Escape', () => {
    const target = new EventTarget();
    const controller = new PlayerController(target);
    assert.equal(controller.getStateSnapshot().escape, false);

    const down = new Event('keydown');
    down.code = 'Escape';
    target.dispatchEvent(down);
    assert.equal(controller.getStateSnapshot().escape, true);
    assert.equal(controller.isDown('Escape'), true);

    const up = new Event('keyup');
    up.code = 'Escape';
    target.dispatchEvent(up);
    assert.equal(controller.getStateSnapshot().escape, false);
    controller.dispose();
  });
});

describe('TASK 18 — Esc закрывает верхний слой первым', () => {
  it('игра без слоёв: Esc открывает паузу', () => {
    assert.equal(resolveEscapeAction({}), 'pause');
    assert.equal(resolveEscapeAction({ finalVisible: false, paused: false, finished: false }), 'pause');
  });

  it('пауза открыта: Esc продолжает (закрывает слой паузы)', () => {
    assert.equal(resolveEscapeAction({ paused: true }), 'resume');
  });

  it('финальный экран — верхний слой: Esc его не закрывает', () => {
    assert.equal(resolveEscapeAction({ finalVisible: true }), 'none');
    assert.equal(resolveEscapeAction({ finalVisible: true, paused: true }), 'none');
    assert.equal(resolveEscapeAction({ finished: true }), 'none');
  });
});

describe('TASK 18 — пауза замораживает матч', () => {
  it('на паузе гол не фиксируется и время состояния не идёт; после resume игра продолжается', () => {
    const goals = [];
    const ms = new MatchState(DIMS, { onGoal: (team) => goals.push(team) });
    ms.start();
    ms.update(1, { ballPosition: { x: 0, y: 0.35, z: 0 } }); // -> kickoff
    ms.update(1 / 60, { ballPosition: { x: 0, y: 0.35, z: 0 }, ballTouched: true });
    assert.equal(ms.state, S.IN_PLAY);

    assert.equal(ms.pause(), true);
    // «Мяч» пересекает линию ворот, пока на паузе — в реальности main в это
    // время не обновляет ни физику мяча, ни системы; машина тоже молчит:
    ms.update(1 / 60, { ballPosition: { x: 19, y: 0.9, z: 0 } });
    ms.update(1 / 60, { ballPosition: { x: 20.4, y: 0.9, z: 0 } });
    assert.equal(ms.state, S.MATCH_PAUSED);
    assert.deepEqual(goals, []);

    assert.equal(ms.resume(), true);
    assert.equal(ms.state, S.IN_PLAY);
    ms.update(1 / 60, { ballPosition: { x: 19, y: 0.9, z: 0 } });
    ms.update(1 / 60, { ballPosition: { x: 20.4, y: 0.9, z: 0 } });
    assert.equal(ms.state, S.GOAL);
    assert.deepEqual(goals, ['home']);
  });

  it('пауза после финального свистка не открывается', () => {
    const ms = new MatchState(DIMS);
    ms.start();
    ms.finish();
    assert.equal(ms.state, S.MATCH_FINISHED);
    assert.equal(ms.pause(), false);
    assert.equal(ms.state, S.MATCH_FINISHED);
  });

  it('reset из паузы (выход в меню/рестарт) возвращает MatchStart без хвоста паузы', () => {
    const ms = new MatchState(DIMS);
    ms.start();
    ms.update(1, { ballPosition: { x: 0, y: 0.35, z: 0 } });
    ms.update(1 / 60, { ballPosition: { x: 0, y: 0.35, z: 0 }, ballTouchched: true });
    ms.update(1 / 60, { ballPosition: { x: 0, y: 0.35, z: 0 }, ballTouched: true });
    assert.equal(ms.state, S.IN_PLAY);
    ms.pause();
    assert.equal(ms.isPaused, true);
    ms.reset();
    assert.equal(ms.state, S.MATCH_START);
    assert.equal(ms.isPaused, false);
    assert.equal(ms.resume(), false, 'возвращаться некуда — пауза сброшена');
  });
});
