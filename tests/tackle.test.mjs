// tests/tackle.test.mjs — проверка апгрейда-3: отборы и подкаты.
// Чистая логика TackleController (геометрия/вероятности/кулдауны на заглушке
// физики) и намерения Tackle в PlayerAI.update. Исполнение исходов — в main.
//   npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import { TackleController } from '../js/tackleController.js';
import { PlayerAI } from '../js/playerAI.js';

const AI_CFG = {
  ...CONFIG.ai,
  goalLineX: CONFIG.pitch.length / 2,
  halfLength: CONFIG.pitch.length / 2,
  halfWidth: CONFIG.pitch.width / 2,
};

// Заглушка BallPhysics: мяч неподвижно у точки (0,0) — геометрия предсказуема.
const ballStub = {
  getPosition: () => ({ x: 0, y: CONFIG.ball.radius, z: 0 }),
  getVelocity: () => ({ x: 0, y: 0, z: 0 }),
};
const facingEast = Math.PI / 2; // ahead = (sin f, cos f) = (1, 0)

function tacklerAt(x, speed = 3) {
  return {
    position: { x, z: 0 },
    velocity: { x: speed, z: 0 },
    facing: facingEast,
    speed,
  };
}
function carrierAt(x, speed = 4) {
  return {
    position: { x, z: 0 },
    velocity: { x: speed, z: 0 },
    facing: facingEast,
    speed,
  };
}

describe('апгрейд-3 — TackleController: отбор стоя', () => {
  it('фронтальный отбор в радиусе: шанс = база + бонус за лицо к мячу', () => {
    const ok = new TackleController(ballStub, { ...CONFIG.tackle, rng: () => 0.5 });
    const res = ok.tryTackle('standing', { tacklerState: tacklerAt(-1), carrierState: carrierAt(0.3) });
    assert.equal(res.attempted, true);
    assert.equal(res.success, true, `rng 0.5 < p=${res.probability}`);

    const miss = new TackleController(ballStub, { ...CONFIG.tackle, rng: () => 0.8 });
    const res2 = miss.tryTackle('standing', { tacklerState: tacklerAt(-1), carrierState: carrierAt(0.3) });
    assert.equal(res2.attempted, true);
    assert.equal(res2.success, false, 'rng 0.8 > p — мимо');
    assert.ok(res2.probability > 0.6 && res2.probability < 0.75,
      `p=${res2.probability} около 0.52+0.15`);
  });

  it('быстрый носитель реже даёт себя отобрать', () => {
    const mk = (rng) => new TackleController(ballStub, { ...CONFIG.tackle, rng });
    const calm = mk(() => 0.6).tryTackle('standing', {
      tacklerState: tacklerAt(-1), carrierState: carrierAt(0.3, 2),
    });
    const sprint = mk(() => 0.6).tryTackle('standing', {
      tacklerState: tacklerAt(-1), carrierState: carrierAt(0.3, 6),
    });
    assert.ok(sprint.probability < calm.probability,
      `p sprint ${sprint.probability} < p calm ${calm.probability}`);
  });

  it('вне радиуса — попытки нет; после попытки — кулдаун', () => {
    const c = new TackleController(ballStub, { ...CONFIG.tackle, rng: () => 0 });
    const far = c.tryTackle('standing', { tacklerState: tacklerAt(-3), carrierState: carrierAt(0.3) });
    assert.equal(far.attempted, false);
    assert.equal(far.reason, 'range');

    const first = c.tryTackle('standing', { tacklerState: tacklerAt(-1), carrierState: carrierAt(0.3) });
    assert.equal(first.attempted, true);
    const again = c.tryTackle('standing', { tacklerState: tacklerAt(-1), carrierState: carrierAt(0.3) });
    assert.equal(again.attempted, false);
    assert.equal(again.reason, 'cooldown');

    c.update(0.75);
    const afterCd = c.tryTackle('standing', { tacklerState: tacklerAt(-1), carrierState: carrierAt(0.3) });
    assert.equal(afterCd.attempted, true, 'после кулдауна попытка снова возможна');
  });
});

describe('апгрейд-3 — TackleController: подкат', () => {
  it('подкат с дистанции: рывок к мячу и выбивание мяча по инерции при успехе', () => {
    const c = new TackleController(ballStub, { ...CONFIG.tackle, rng: () => 0.3 });
    const res = c.tryTackle('slide', {
      tacklerState: tacklerAt(-2.2),
      carrierState: carrierAt(0, 5),
    });
    assert.equal(res.attempted, true, 'старт подката дальше, чем радиус отбора стоя');
    assert.equal(res.success, true, `rng 0.3 < p=${res.probability}`);
    assert.ok(Math.abs(res.dashDir.x - 1) < 0.01 && Math.abs(res.dashDir.z) < 0.01,
      `рывок к мячу: (${res.dashDir.x}, ${res.dashDir.z})`);
    assert.ok(res.pokeVelocity.x > 3, `мяч выбит вперёд: vx=${res.pokeVelocity.x.toFixed(1)}`);
    assert.ok(Math.abs(Math.hypot(res.pokeVelocity.x, res.pokeVelocity.z) - CONFIG.tackle.pokeSpeed) < 0.01,
      'скорость выбивания равна pokeSpeed');
  });

  it('промах подката не даёт выбивания, но попытка состоялась (игрок платит кулдауном)', () => {
    const c = new TackleController(ballStub, { ...CONFIG.tackle, rng: () => 0.99 });
    const res = c.tryTackle('slide', {
      tacklerState: tacklerAt(-2.2),
      carrierState: carrierAt(0, 5),
    });
    assert.equal(res.attempted, true);
    assert.equal(res.success, false);
    assert.equal(res.pokeVelocity, undefined);
  });

  it('consumeSlideCooldown: свободный подкат без носителя тратит кулдаун один раз', () => {
    const c = new TackleController(ballStub, { ...CONFIG.tackle, rng: () => 0 });
    assert.equal(c.canTackle('slide'), true);
    assert.equal(c.consumeSlideCooldown(), true, 'первый свободный подкат состоялся');
    assert.equal(c.canTackle('slide'), false, 'кулдаун потрачен');
    assert.equal(c.consumeSlideCooldown(), false, 'повторный подкат на кулдауне запрещён');
    c.update(CONFIG.tackle.slideCooldown + 0.1);
    assert.equal(c.consumeSlideCooldown(), true, 'после кулдауна подкат снова доступен');
  });
});

describe('апгрейд-3 — намерения отборов в PlayerAI', () => {
  const self = { id: 'me', role: 'def', position: { x: 0, z: 0 } };

  function runUntilAction(context, maxFrames = 240) {
    const ai = new PlayerAI({ home: { x: 0, z: 0 }, role: 'def', team: 'home', id: 'me' }, AI_CFG);
    // Бросок на попытку отбора редкий (раз на окно retry ~1.2 с, шанс 0.5):
    // без стаба тест флаки (~6% провала) — намерение проверяем детерминированно
    const orig = Math.random;
    try {
      Math.random = () => 0;
      for (let i = 0; i < maxFrames; i++) {
        const input = ai.update({ position: { x: 0, z: 0 } }, { ...context, dt: 1 / 60 });
        if (input.action?.action === 'tackle') return input.action;
      }
      return null;
    } finally {
      Math.random = orig;
    }
  }

  it('носитель вплотную — ИИDEF выдаёт намерение отбора стоя', () => {
    const action = runUntilAction({
      ballPosition: { x: 1.2, z: 0 },
      ballVelocity: { x: 2, z: 0 },
      ballOwnerTeam: 'away',
      ballOwnerId: 'opp',
      teammates: [self],
      opponents: [{ id: 'opp', role: 'mid', position: { x: 1.2, z: 0 }, velocity: { x: 2, z: 0 } }],
    });
    assert.ok(action, 'намерение отбора появилось');
    assert.equal(action.tackleType, 'standing');
  });

  it('быстрый носитель на дистанции подката — намерение подката', () => {
    const action = runUntilAction({
      ballPosition: { x: 2.2, z: 0 },
      ballVelocity: { x: 5, z: 0 },
      ballOwnerTeam: 'away',
      ballOwnerId: 'opp',
      teammates: [self],
      opponents: [{ id: 'opp', role: 'mid', position: { x: 2.2, z: 0 }, velocity: { x: 5, z: 0 } }],
    });
    assert.ok(action, 'намерение подката появилось');
    assert.equal(action.tackleType, 'slide');
  });
});
