// tests/task20.test.mjs — финальная проверка TASK 20 (полировка и тестирование).
// Сквозной прогон по чек-листу плана: анимации всех состояний на настоящей
// модели (границы кадра/земли), сквозной матч 16->17->19 на чистых модулях,
// проводка клавиш в main, наличие всех ассетов страницы, дымовая
// производительность физики и ИИ. Браузерный запуск и Playwright в песочнице
// недоступны (сеть только github/npm/pypi) — живой запуск подтверждён
// пользователем в реальном браузере; DOM-каркас дополнительно проверен
// jsdom-smoke (TASK 20, вне репозитория).
//   npm test
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

register('./three-loader.mjs', import.meta.url);

const ctxStub = new Proxy({}, {
  get: (t, p) => (p in t ? t[p] : () => {}),
  set: (t, p, v) => { t[p] = v; return true; },
});
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub }),
};

const { CONFIG } = await import('../js/config.js');
const THREE = await import('../js/vendor/three.module.min.js');
const { createFootballerModel } = await import('../js/playerModel.js');
const { AnimationController } = await import('../js/animationController.js');
const { MatchState, MATCH_STATES } = await import('../js/matchState.js');
const { MatchClock } = await import('../js/matchClock.js');
const { BallPhysics } = await import('../js/ballPhysics.js');
const { PlayerAI } = await import('../js/playerAI.js');
const { buildRoster } = await import('../js/roster.js');
const { buildMatchResult, MatchResultStore, createMemoryAdapter } = await import('../js/matchResult.js');

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const S = MATCH_STATES;

describe('TASK 20 — анимации: все состояния в границах кадра и земли', () => {
  function sampleScenario(name, setup, frames) {
    const model = createFootballerModel(CONFIG.player);
    const animator = new AnimationController(model.joints, {});
    let minY = Infinity;
    let maxY = -Infinity;
    setup(animator);
    for (let i = 0; i < frames; i++) {
      animator.update(1 / 60);
      model.group.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model.group);
      assert.ok(
        Number.isFinite(box.min.y) && Number.isFinite(box.max.y),
        `${name}: не конечный bbox на кадре ${i}`,
      );
      minY = Math.min(minY, box.min.y);
      maxY = Math.max(maxY, box.max.y);
      assert.ok(box.max.y < 3.2, `${name}: модель улетела выше кадра: ${box.max.y.toFixed(2)}`);
    }
    return { animator, minY, maxY };
  }

  it('idle/run/sprint/stop/turn не уходят под землю и не ломают кадр', () => {
    const scenarios = [
      ['idle', (a) => a.setState('idle'), 60],
      ['run', (a) => a.setSpeed(3), 120],
      ['sprint', (a) => a.setSpeed(6.5), 120],
      ['stop', (a) => { a.setSpeed(3); for (let i = 0; i < 30; i++) a.update(1 / 60); a.setSpeed(0); }, 120],
      ['turn', (a) => a.turn(1), 240],
    ];
    for (const [name, setup, frames] of scenarios) {
      const { minY } = sampleScenario(name, setup, frames);
      assert.ok(minY > -0.08, `${name}: глубина под землёй ${minY.toFixed(3)}`);
    }
  });

  it('shoot и dive в обе стороны: в границах, после — возврат в покой', () => {
    const shoot = sampleScenario('shoot', (a) => a.shoot(), 180);
    assert.ok(shoot.minY > -0.08, `shoot под землю: ${shoot.minY.toFixed(3)}`);
    assert.equal(shoot.animator.state, 'idle', 'после удара аниматор вернулся в idle');

    for (const dir of [1, -1]) {
      const dive = sampleScenario(`dive(${dir})`, (a) => a.dive(dir), 180);
      assert.ok(dive.minY > -0.08, `dive(${dir}) под землю: ${dive.minY.toFixed(3)}`);
      assert.equal(dive.animator.state, 'idle', `dive(${dir}): после броска — idle`);
    }
  });
});

describe('TASK 20 — сквозной матч: состояния -> часы/счёт -> контракт результата', () => {
  it('матч целиком: 2 гола с атрибуцией, финал по времени, сохранение, карьера героя', () => {
    const DIMS = { goalLineX: 20, goalWidth: 6, goalHeight: 2.2 };
    const clock = new MatchClock({ durationSeconds: 6 });
    const events = [];
    const ms = new MatchState(DIMS, { onGoal: (team) => clock.registerGoal(team) }); // как в main
    const running = (st) => st === S.KICKOFF || st === S.IN_PLAY || st === S.GOAL || st === S.RESTART;
    function frame(dt, ctx = {}) {
      const before = ms.state;
      clock.update(dt, running(ms.state), ctx.ownerTeam ?? null);
      ms.update(dt, ctx);
      if (ms.state === S.GOAL && before !== S.GOAL) {
        // атрибуция как в main: здесь события заданы сценарием явно
        events.push(ctx.goalEvent);
      }
      if (clock.isExpired && ms.state !== S.GOAL) {
        ms.finish();
        clock.finish();
      }
    }
    const center = { x: 0, y: 0.35, z: 0 };
    ms.start();
    frame(1, { ballPosition: center });
    frame(1 / 60, { ballPosition: center, ballTouched: true, ownerTeam: 'home' });
    assert.equal(ms.state, S.IN_PLAY);

    // Гол домашних (hero, ассист home-gk):
    frame(1 / 60, { ballPosition: { x: 19, y: 0.9, z: 0 } });
    frame(1 / 60, {
      ballPosition: { x: 20.4, y: 0.9, z: 0.2 },
      goalEvent: { team: 'home', scorerId: 'hero', assistId: 'home-gk', second: clock.elapsed },
    });
    assert.equal(ms.state, S.GOAL);

    // Празднование + перезапуск -> снова разводка:
    for (let i = 0; i < 400 && ms.state !== S.KICKOFF; i++) frame(1 / 60, { ballPosition: { x: 20.4, y: 0.9, z: 0.2 } });
    assert.equal(ms.state, S.KICKOFF);
    frame(1 / 60, { ballPosition: center, ballTouched: true, ownerTeam: 'away' });
    assert.equal(ms.state, S.IN_PLAY);

    // Гол гостей (away-fw без ассиста):
    frame(1 / 60, { ballPosition: { x: -19, y: 0.9, z: -0.5 } });
    frame(1 / 60, {
      ballPosition: { x: -20.4, y: 0.9, z: -0.6 },
      goalEvent: { team: 'away', scorerId: 'away-fw-9', assistId: null, second: clock.elapsed },
    });
    assert.equal(ms.state, S.GOAL);

    // До legitimate конца по времени:
    for (let i = 0; i < 900 && ms.state !== S.MATCH_FINISHED; i++) {
      frame(1 / 60, { ballPosition: { x: -20.4, y: 0.9, z: -0.6 } });
    }
    assert.equal(ms.state, S.MATCH_FINISHED);
    assert.deepEqual(clock.score, { home: 1, away: 1 });

    const result = buildMatchResult({
      id: 'e2e-20',
      date: '2026-12-24T12:00:00Z',
      players: buildRoster().map((p) => ({ id: p.id, name: p.name, team: p.team, role: p.role })),
      score: clock.score,
      goals: events,
      statistics: { shots: clock.shots, possessionSeconds: clock.possessionSeconds },
      settings: { durationSeconds: 6, mode: 'exhibition' },
    });
    assert.equal(result.outcome, 'draw');
    assert.equal(result.ratings.length, 10);

    const store = new MatchResultStore(createMemoryAdapter());
    store.save(result);
    const career = store.playerCareer('hero');
    assert.equal(career.matches, 1);
    assert.equal(career.goals, 1);
    assert.equal(career.assists, 0); // ассист в первом голе — у home-gk
    assert.equal(store.playerCareer('away-fw-9').goals, 1);
    assert.equal(store.playerCareer('home-gk').assists, 1);
  });
});

describe('TASK 20 — управление: все клавиши из ТЗ заведены в main', () => {
  it('WASD/Shift/E/Space/Q/P/Esc читаются из снимка контроллера', () => {
    const main = fs.readFileSync(path.join(root, 'js/main.js'), 'utf8');
    for (const needle of ['snapshot.move', 'snapshot.sprint', 'snapshot.pass',
      'snapshot.shoot', 'snapshot.switchPlayer', 'snapshot.pause', 'snapshot.escape']) {
      assert.ok(main.includes(needle), `main.js не читает ${needle}`);
    }
  });
});

describe('TASK 20 — ассеты страницы существуют', () => {
  it('все локальные src/href из index.html и GLB на месте', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="\.\/([^"#?]+)"/g)].map((m) => m[1]);
    assert.ok(refs.length >= 4, `нашлось ссылок: ${refs.length}`); // 3 CSS + main.js
    for (const ref of refs) {
      assert.ok(fs.existsSync(path.join(root, ref)), `нет файла ${ref}`);
    }
    assert.ok(fs.existsSync(path.join(root, 'assets/models/BaseCharacter.glb')));
  });
});

describe('TASK 20 — производительность (дымовые пороги)', () => {
  const dims = {
    length: CONFIG.pitch.length,
    width: CONFIG.pitch.width,
    halfLength: CONFIG.pitch.length / 2,
    halfWidth: CONFIG.pitch.width / 2,
    goal: {
      width: CONFIG.pitch.goalWidth, height: CONFIG.pitch.goalHeight,
      depth: CONFIG.pitch.goalDepth, x: CONFIG.pitch.length / 2,
      postRadius: CONFIG.pitch.postRadius,
    },
  };
  let physics;
  before(async () => {
    physics = new BallPhysics(new THREE.Group(), CONFIG.ball, dims, {
      spawn: { x: 0, z: 0 },
      postRadius: CONFIG.pitch.postRadius,
      boardOffset: CONFIG.stadium.boardOffset,
      boardWallHeight: CONFIG.stadium.boardHeight,
    });
    await physics.init();
  });
  after(() => physics.dispose());

  it('600 шагов физики мяча выполняются быстро', () => {
    physics.reset({ x: 0, y: 0.35, z: 0 }, { x: 8, y: 3, z: 2 });
    const t0 = performance.now();
    for (let i = 0; i < 600; i++) physics.update(1 / 60);
    const ms = performance.now() - t0;
    assert.ok(ms < 5000, `600 шагов заняли ${ms.toFixed(0)} мс`);
    assert.ok(Number.isFinite(physics.getPosition().x), 'мяч жив после прогона');
  });

  it('2000 обновлений ИИ не тормозят кадр', () => {
    const ai = new PlayerAI({ home: { x: -11, z: 0 }, role: 'def', team: 'home', id: 'home-def-4' }, CONFIG.ai);
    const state = { position: { x: -11, z: 0 }, velocity: { x: 0, z: 0 }, facing: Math.PI / 2 };
    const ctx = {
      ballPosition: { x: 5, y: 0.35, z: 1 },
      ballVelocity: { x: 0, y: 0, z: 0 },
      ballOwnerTeam: 'away',
      ballOwnerId: 'away-mid-10',
      teammates: [{ id: 'hero', role: 'mid', position: { x: -1.5, z: 0 } }],
      opponents: [{ id: 'away-mid-10', role: 'mid', position: { x: 5, z: 1 } }],
      supportIndex: -1,
      dt: 1 / 60,
    };
    const t0 = performance.now();
    for (let i = 0; i < 2000; i++) ai.update(state, ctx);
    const ms = performance.now() - t0;
    assert.ok(ms < 2000, `2000 апдейтов ИИ заняли ${ms.toFixed(0)} мс`);
  });
});
