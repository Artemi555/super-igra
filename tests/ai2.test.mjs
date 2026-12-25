// tests/ai2.test.mjs — проверка апгрейда-2 ИИ:
//   - перехват мяча predictBallPos с учётом трения качения (погоня/прессинг/приём);
//   - ролевые радиусы удара и блокировка линии удара защитником;
//   - забегание дальнего форварда в глубину в финальной трети;
//   - первое решение после подбора мяча без задержки;
//   - выход вратаря на свободный мяч в штрафной (claim).
//   npm test
import { describe, it } from 'node:test';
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

const { PlayerAI, predictBallPos, computeSupportTarget, decideCarrierAction } = await import('../js/playerAI.js');
const { GoalkeeperAI } = await import('../js/goalkeeperAI.js');

const AI_CFG = {
  ...CONFIG.ai,
  goalLineX: CONFIG.pitch.length / 2,
  halfLength: CONFIG.pitch.length / 2,
  halfWidth: CONFIG.pitch.width / 2,
};
const GK_CFG = {
  ...CONFIG.goalkeeper,
  goalLineX: CONFIG.pitch.length / 2,
  halfLength: CONFIG.pitch.length / 2,
  halfWidth: CONFIG.pitch.width / 2,
};

describe('апгрейд-2 ИИ — перехват мяча predictBallPos', () => {
  it('неподвижный мяч: точка = позиция мяча', () => {
    const p = predictBallPos({ x: 3, z: -2 }, { x: 0, z: 0 }, { x: 0, z: 0 }, AI_CFG);
    assert.deepEqual(p, { x: 3, z: -2 });
  });

  it('дальний игрок перехватывает позже ближнего (точка дальше по траектории)', () => {
    const ball = { x: 0, z: 0 };
    const vel = { x: 4, z: 0 };
    const near = predictBallPos(ball, vel, { x: -2, z: 0 }, AI_CFG);
    const far = predictBallPos(ball, vel, { x: -8, z: 0 }, AI_CFG);
    assert.ok(near.x > 1.4, `ближний: x=${near.x} (старое фикс. упреждение дало бы 1.4)`);
    assert.ok(far.x > near.x, `дальний позже: far.x=${far.x} > near.x=${near.x}`);
  });

  it('точка ограничена окрестностью поля (у бортов мяч остаётся достижимым)', () => {
    const p = predictBallPos({ x: 19, z: 0 }, { x: 10, z: 4 }, { x: 0, z: 0 }, AI_CFG);
    assert.ok(p.x <= AI_CFG.halfLength + 0.4 && Math.abs(p.z) <= AI_CFG.halfWidth + 0.4,
      `(${p.x}, ${p.z}) в пределах клампа`);
  });
});

describe('апгрейд-2 ИИ — решения носителя по ролям', () => {
  const carrier = (role, x = 10, z = 0) => ({
    id: 'c', role, team: 'home', position: { x, z },
  });
  const ballAt = (x, z) => ({ position: { x, z } });

  it('защитник с 10 м не бьёт, форвард с той же точки бьёт', () => {
    // 10 м от линии ворот: было x=10 при поле 40, теперь линия на 28
    const def = carrier('def', AI_CFG.goalLineX - 10);
    const fwd = carrier('fwd', AI_CFG.goalLineX - 10);
    assert.notEqual(decideCarrierAction(def, ballAt(AI_CFG.goalLineX - 10, 0), [def], [], AI_CFG).action, 'shoot',
      'защитник: радиус удара укорочен ролью');
    assert.equal(decideCarrierAction(fwd, ballAt(AI_CFG.goalLineX - 10, 0), [fwd], [], AI_CFG).action, 'shoot',
      'форвард: радиус удара длиннее');
  });

  it('линия удара перекрыта защитником — не бьём, но под крайним прессингом бьём', () => {
    // С апгрейда-4 под плотным прессингом возможен ложный замах (feint,
    // random < fakeShotChance) — для проверки именно линии удара ставим 0.99
    const orig = Math.random;
    try {
      Math.random = () => 0.99;
      const fwd = carrier('fwd', AI_CFG.goalLineX - 8, 0);
      const blocker = [{ position: { x: AI_CFG.goalLineX - 3.5, z: 0 } }]; // ровно на линии к воротам
      assert.notEqual(decideCarrierAction(fwd, ballAt(AI_CFG.goalLineX - 8, 0), [fwd], blocker, AI_CFG).action, 'shoot',
        'защитник в линии удара с дистанции — отложили удар');

      const tight = [{ position: { x: AI_CFG.goalLineX - 7.2, z: 0.6 } }]; // соперник впритык к носителю
      assert.equal(decideCarrierAction(fwd, ballAt(AI_CFG.goalLineX - 8, 0), [fwd], tight, AI_CFG).action, 'shoot',
        'прессинг вплотную — бьём, пока мяч не отобрали');
    } finally {
      Math.random = orig;
    }
  });
});

describe('апгрейд-2 ИИ — забегание форварда в глубину', () => {
  it('носитель в финальной трети: дальний форвард уходит к дальней штанге', () => {
    const fwd = { id: 'f', role: 'fwd', team: 'home', position: { x: 10, z: -1 } };
    const carrierPos = { x: AI_CFG.goalLineX - 8, z: 3 }; // близко к воротам, носитель на левом фланге
    const target = computeSupportTarget(fwd, carrierPos, [], 0, AI_CFG);
    assert.ok(Math.abs(target.x - (AI_CFG.goalLineX - AI_CFG.depthRunX)) < 0.01,
      `x=${target.x} — у линии ворот`);
    assert.ok(Math.abs(target.z - -AI_CFG.depthRunZ) < 0.01,
      `z=${target.z} — дальняя штанга`);
  });

  it('носитель далеко от ворот: обычное открывание по слоту роли', () => {
    const fwd = { id: 'f', role: 'fwd', team: 'home', home: { x: 1, z: -6 }, position: { x: 1, z: -6 } };
    const target = computeSupportTarget(fwd, { x: 0, z: 0 }, [], 0, AI_CFG);
    assert.ok(Math.abs(target.x - 7) < 0.01, `x=${target.x} (носитель 0 + advance 7)`);
  });
});

describe('апгрейд-2 ИИ — первое решение после подбора', () => {
  it('подобрав мяч в радиусе удара, бьём почти сразу, а не через интервал решений', () => {
    const ai = new PlayerAI({ home: { x: 0, z: 0 }, role: 'fwd', team: 'home', id: 'a' }, AI_CFG);
    const state = { position: { x: 12, z: 0 } };
    // без мяча: таймер решений удерживается у короткой задержки
    for (let i = 0; i < 30; i++) {
      ai.update(state, {
        ballPosition: { x: 0, z: 8 }, ballVelocity: { x: 0, z: 0 },
        ballOwnerTeam: null, ballOwnerId: null,
        teammates: [{ id: 'a', role: 'fwd', position: { x: 12, z: 0 } }],
        opponents: [], dt: 1 / 60,
      });
    }
    let framesToShot = -1;
    for (let i = 1; i <= 30; i++) {
      const input = ai.update(state, {
        ballPosition: { x: 12.5, z: 0 }, ballVelocity: { x: 0, z: 0 },
        ballOwnerTeam: 'home', ballOwnerId: 'a',
        teammates: [{ id: 'a', role: 'fwd', position: { x: 12, z: 0 } }],
        opponents: [], dt: 1 / 60,
      });
      if (input.action?.action === 'shoot') { framesToShot = i; break; }
    }
    assert.ok(framesToShot > 0 && framesToShot <= 12,
      `удар за ${framesToShot} кадров после подбора (<= 0.2 с)`);
  });
});

describe('апгрейд-2 ИИ — вратарь выходит на свободный мяч', () => {
  const state = { position: { x: -(GK_CFG.goalLineX - 2.5), z: 0 } };

  it('свободный медленный мяч в штрафной, вратарь ближайший — claim к мячу', () => {
    const ai = new GoalkeeperAI({ team: 'home' }, GK_CFG);
    const input = ai.update(state, {
      ballPosition: { x: -(GK_CFG.goalLineX - 1.5), z: 2 },
      ballVelocity: { x: 1, z: 0.5 },
      ballOwnerTeam: null,
      opponents: [],
      dt: 1 / 60,
    });
    assert.equal(input.mode, 'claim');
    assert.ok(Math.abs(input.target.x - (-(GK_CFG.goalLineX - 1.5) + 0.35)) < 0.01 && Math.abs(input.target.z - 2.175) < 0.01,
      `цель у мяча с упреждением: (${input.target.x}, ${input.target.z})`);
  });

  it('соперник ближе к мячу — не выходим (позиционная игра)', () => {
    const ai = new GoalkeeperAI({ team: 'home' }, GK_CFG);
    const input = ai.update(state, {
      ballPosition: { x: -(GK_CFG.goalLineX - 1.5), z: 2 },
      ballVelocity: { x: 1, z: 0.5 },
      ballOwnerTeam: null,
      opponents: [{ position: { x: -(GK_CFG.goalLineX - 1.6), z: 1.9 } }],
      dt: 1 / 60,
    });
    assert.notEqual(input.mode, 'claim');
  });

  it('мяч у своего игрока — не выходим', () => {
    const ai = new GoalkeeperAI({ team: 'home' }, GK_CFG);
    const input = ai.update(state, {
      ballPosition: { x: -(GK_CFG.goalLineX - 1.5), z: 2 },
      ballVelocity: { x: 1, z: 0.5 },
      ballOwnerTeam: 'home',
      opponents: [],
      dt: 1 / 60,
    });
    assert.notEqual(input.mode, 'claim');
  });
});
