// tests/showcase.test.mjs — режим «Просмотр анимаций»: один герой, чистое поле.
// Проверяем: setState-диспетчер анимаций (кнопки панели/демо не зависают в одноразовых
// состояниях), проводку режима в main (вход/выход/тик только героя), разметку и CSS.
//   npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { AnimationController, POSE_JOINTS } from '../js/animationController.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(here, rel), 'utf8');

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

describe('режим просмотра: setState запускает все одноразовые анимации и завершает их', () => {
  for (const state of ['feint', 'rainbow', 'roulette', 'tackle', 'slide', 'stumble']) {
    it(`setState('${state}') не зависает и возвращается в бег`, () => {
      const animator = new AnimationController(fakeJoints());
      animator.setSpeed(3);
      animator.setState(state);
      assert.equal(animator.state, state, `состояние ${state} активно`);
      step(animator, 1.6);
      assert.equal(animator.state, 'run', `${state} завершено локомоцией по запомненной скорости`);
    });
  }

  it('setState(turn) и setState(slide, {duration}) работают как раньше', () => {
    const joints = fakeJoints();
    const animator = new AnimationController(joints);
    animator.setState('slide', { direction: -1, duration: 0.5 });
    assert.equal(animator.state, 'slide');
    step(animator, 0.2); // пик скольжения при коротком duration
    assert.ok(joints.hipL.rotation.x < -0.9, 'левая нога выбрашена (direction -1)');
    step(animator, 0.4);
    assert.notEqual(animator.state, 'slide', 'подкат с коротким duration завершён');
  });
});

describe('режим просмотра: проводка в main и UI', () => {
  it('main: вход/выход/тик только героя подключены', () => {
    const src = read('../js/main.js');
    assert.ok(src.includes('function enterShowcase') && src.includes('function exitShowcase'),
      'enter/exitShowcase есть');
    assert.ok(src.includes('function updateShowcase'), 'тик просмотра есть');
    assert.ok(src.includes('bindShowcaseControls'), 'кнопки титульного/панели привязаны');
    assert.ok(src.includes('hidePlayerPawn'), 'скрытые игроки убраны с поля физически');
    assert.ok(src.includes('if (escPressed && showcase)'), 'Esc в просмотре выходит в меню');
    assert.ok(src.includes('SHOWCASE_ANIMS'), 'демо-цикл по всем анимациям есть');
    assert.ok(src.includes('ballPhysics.update(dt)'), 'мяч в просмотре живёт физикой');
  });

  it('разметка: кнопка на титульном, демо и выход в панели, кнопки всех анимаций', () => {
    const html = read('../index.html');
    assert.ok(html.includes('id="btn-showcase"'), 'кнопка входа на титульном экране');
    assert.ok(html.includes('id="btn-showcase-exit"'), 'кнопка выхода в панели');
    assert.ok(html.includes('id="btn-demo-toggle"'), 'кнопка демо-цикла (MatchUI её ждал)');
    for (const state of ['feint', 'rainbow', 'roulette', 'tackle', 'slide', 'stumble']) {
      assert.ok(html.includes(`data-anim="${state}"`), `кнопка анимации ${state}`);
    }
  });

  it('MatchUI: bindShowcaseControls и подписи новых состояний', () => {
    const ui = read('../js/matchUI.js');
    assert.ok(ui.includes('bindShowcaseControls'), 'привязка кнопок просмотра есть');
    for (const state of ['feint', 'rainbow', 'roulette', 'tackle', 'slide', 'stumble']) {
      assert.ok(ui.includes(`${state}:`), `подпись состояния ${state}`);
    }
  });

  it('CSS: в body.showcase поле чистое — HUD, панели движка и подсказки скрыты', () => {
    const css = read('../css/ui.css');
    assert.ok(css.includes('body.showcase .match-pill'), 'плашка матча скрыта');
    assert.ok(css.includes('body.showcase .panel--animation'), 'панель анимаций остаётся пультом');
    assert.ok(css.includes('.showcase-only'), 'кнопки демо/выхода только в просмотре');
  });

  it('BallPhysics: hidePlayerPawn уводит капсулу под поле', () => {
    const src = read('../js/ballPhysics.js');
    assert.ok(src.includes('hidePlayerPawn'), 'метод есть');
    assert.ok(src.includes('y: -10'), 'капсула уходит под поле, а не висит в (0,0)');
  });
});
