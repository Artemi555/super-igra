// tests/skills.test.mjs — проверка апгрейда-4:
//   - ложный удар: отмена замаха ShotController.cancelShot и feint-решение ИИ;
//   - просьба паса: decideCarrierAction отдаёт мяч позвавшему партнёру;
//   - радуга/рулетка: намерения ИИ-носителя (action rainbow/roulette);
//   - проводка кнопки C (пас/просьба) и мяча в руках вратаря в main/контроллере.
//   npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { CONFIG } from '../js/config.js';
import { ShotController } from '../js/shotController.js';
import { PlayerAI, decideCarrierAction } from '../js/playerAI.js';

const AI_CFG = {
  ...CONFIG.ai,
  goalLineX: CONFIG.pitch.length / 2,
  halfLength: CONFIG.pitch.length / 2,
  halfWidth: CONFIG.pitch.width / 2,
};

describe('апгрейд-4 — ложный удар: отмена замаха', () => {
  it('cancelShot снимает pending только один раз и не даёт удару случиться', () => {
    const ballStub = {
      getPosition: () => ({ x: 11, y: CONFIG.ball.radius, z: 0 }),
      getVelocity: () => ({ x: 0, y: 0, z: 0 }),
      kick() {},
      setVelocity() {},
    };
    const dribbleStub = { hasPossession: true, release() {} };
    const sc = new ShotController(ballStub, dribbleStub, { ...CONFIG.shot, gravity: 9.81 }, {});
    // Белая коробка: ставим замах напрямую, чтобы не собирать всю баллистику
    sc._pending = {
      timer: 0.2,
      desiredVelocity: { x: 15, y: 2, z: 0 },
      result: { success: true },
    };
    assert.equal(sc.isPending, true);
    assert.equal(sc.cancelShot(), true);
    assert.equal(sc.isPending, false);
    sc.update(1);
    assert.equal(sc.isPending, false, 'отменённый удар не исполняется по таймеру');
    assert.equal(sc.cancelShot(), false, 'повторная отмена без замаха — false');
  });

  it('ИИ с соперником вплотную вместо удара уходит в ложный замах (feint)', () => {
    const fwd = { id: 'c', role: 'fwd', team: 'home', position: { x: 12, z: 0 } };
    const opponents = [{ position: { x: 11.2, z: 1.2 } }]; // впритык, линия удара не перекрыта
    const orig = Math.random;
    try {
      Math.random = () => 0;
      const feint = decideCarrierAction(fwd, { position: { x: 12, z: 0 } }, [fwd], opponents, AI_CFG);
      assert.equal(feint.action, 'feint');
      assert.equal(feint.reason, 'fake-shot');

      Math.random = () => 0.99;
      const shoot = decideCarrierAction(fwd, { position: { x: 12, z: 0 } }, [fwd], opponents, AI_CFG);
      assert.equal(shoot.action, 'shoot', 'без выпадения на ложный замах — настоящий удар');
    } finally {
      Math.random = orig;
    }
  });
});

describe('апгрейд-4 — просьба паса (call for pass)', () => {
  const carrierP = { id: 'c', role: 'mid', team: 'home', position: { x: 0, z: 0 } };
  const caller = { id: 'caller', role: 'mid', team: 'home', position: { x: 2.5, z: 3 } };

  it('позвавший партнёр получает мяч, даже без «excellent/progressive» причин', () => {
    const opponents = [{ position: { x: 2.5, z: 9 } }];
    const noCall = decideCarrierAction(
      carrierP, { position: { x: 0, z: 0 } }, [carrierP, caller], opponents, AI_CFG,
    );
    assert.notEqual(noCall.action, 'pass', 'без просьбы — обычных причин для паса нет');

    const withCall = decideCarrierAction(
      carrierP,
      { position: { x: 0, z: 0 }, call: { targetId: 'caller', team: 'home' } },
      [carrierP, caller], opponents, AI_CFG,
    );
    assert.equal(withCall.action, 'pass');
    assert.equal(withCall.targetId, 'caller');
    assert.equal(withCall.reason, 'call');
  });

  it('позвавший под плотной опекой — пас не форсируем', () => {
    const opponents = [{ position: { x: 3.1, z: 3.4 } }]; // впритык к позвавшему
    const res = decideCarrierAction(
      carrierP,
      { position: { x: 0, z: 0 }, call: { targetId: 'caller', team: 'home' } },
      [carrierP, caller], opponents, AI_CFG,
    );
    assert.ok(!(res.action === 'pass' && res.targetId === 'caller'),
      'опекаемый адресат — просьбу игнорируем');
  });
});

describe('апгрейд-4 — радуга и рулетка в намерениях ИИ-носителя', () => {
  function runCarrierUntil(context, state, wanted, maxFrames = 300) {
    const ai = new PlayerAI({ home: { x: 0, z: 0 }, role: 'fwd', team: 'home', id: 'me' }, AI_CFG);
    // Шансы скиллов покадровые и малые (0.004–0.01): без стаба тест флаки.
    // При random=0 другие ветки носителя (удар/пас с 20 м) не срабатывают.
    const orig = Math.random;
    try {
      Math.random = () => 0;
      for (let i = 0; i < maxFrames; i++) {
        const input = ai.update(state, { ...context, dt: 1 / 60 });
        if (input.action?.action === wanted) return input.action;
      }
      return null;
    } finally {
      Math.random = orig;
    }
  }

  const baseContext = (oppPos, oppVel) => ({
    ballPosition: { x: 0.8, z: 0 },
    ballVelocity: { x: 1, z: 0 },
    ballOwnerTeam: 'home',
    ballOwnerId: 'me',
    teammates: [{ id: 'me', role: 'fwd', position: { x: 0, z: 0 } }],
    opponents: [{ id: 'opp', role: 'def', position: oppPos, velocity: oppVel }],
  });

  it('плотный соперник впереди на малой скорости — намерение радуги', () => {
    const action = runCarrierUntil(
      baseContext({ x: 1.4, z: 0 }, { x: 1, z: 0 }),
      { position: { x: 0, z: 0 }, velocity: { x: 1, z: 0 } },
      'rainbow',
    );
    assert.ok(action, 'радуга выдана носителю');
  });

  it('носитель на скорости с соперником рядом — намерение рулетки', () => {
    const action = runCarrierUntil(
      baseContext({ x: 1.6, z: 0.8 }, { x: 3, z: 0 }),
      { position: { x: 0, z: 0 }, velocity: { x: 5, z: 0 } },
      'roulette',
    );
    assert.ok(action, 'рулетка выдана носителю');
  });
});

describe('апгрейд-4 — проводка кнопки C и рук вратаря (исходники)', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

  it('playerController: KeyC в перехваченных клавишах и снимке passCall', () => {
    const src = read('../js/playerController.js');
    assert.ok(src.includes("'KeyC'"), 'KeyC перехвачена у браузера');
    assert.ok(src.includes('passCall'), 'снимок отдаёт passCall');
  });

  it('playerController: финты на своих кнопках G/R/T в снимке', () => {
    const src = read('../js/playerController.js');
    for (const [code, field] of [['KeyG', 'fakeShot'], ['KeyR', 'rainbow'], ['KeyT', 'roulette']]) {
      assert.ok(src.includes(`'${code}'`), `${code} перехвачена у браузера`);
      assert.ok(src.includes(field), `снимок отдаёт ${field}`);
    }
  });

  it('main: C — пас/просьба паса, вратарь держит мяч в руках (holdingBall)', () => {
    const src = read('../js/main.js');
    assert.ok(src.includes('passCallPressed'), 'фронт кнопки C обрабатывается');
    assert.ok(src.includes('callForPass'), 'просьба паса уходит в контекст ИИ');
    assert.ok(src.includes('holdingBall'), 'мяч в руках вратаря поддержан');
    assert.ok(src.includes('cancelShot'), 'ложный удар человека отменяет замах');
    assert.ok(src.includes('executeRainbow') && src.includes('executeRoulette'),
      'радуга и рулетка исполняются в main');
  });

  it('main: G/R/T — отдельные кнопки финтов без комбинаций', () => {
    const src = read('../js/main.js');
    assert.ok(src.includes('fakeShotPressed') && src.includes('rainbowPressed') && src.includes('roulettePressed'),
      'фронты кнопок G/R/T обрабатываются в main');
    assert.ok(!src.includes('aheadDot < -0.3'), 'комбинации «назад+F» больше нет — финты просто на кнопках');
  });

  it('анимации финтов: состояния в AnimationController и триггеры в main', () => {
    const anim = read('../js/animationController.js');
    for (const state of ['feint', 'rainbow', 'roulette']) {
      assert.ok(anim.includes(state), `состояние анимации ${state} есть`);
    }
    assert.ok(anim.includes('sampleFeint') && anim.includes('sampleRainbow') && anim.includes('sampleRoulette'),
      'позные сэмплеры финтов есть');
    const src = read('../js/main.js');
    assert.ok(src.includes('animator.feint') && src.includes('animator.rainbow') && src.includes('animator.roulette'),
      'main запускает анимации финтов');
  });
});
