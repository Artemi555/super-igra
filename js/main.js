// main.js — точка входа (TASK 01–19).
// Собирает все модули в работающую игру:
//   Game (Three.js + цикл) -> CameraController(follow) -> Match (поле + системы) -> MatchUI (HUD)
//
// С TASK 11 на поле команды 5×5 (entities, состав — в roster.js): у каждого
// футболиста своя модель, движение, аниматор, ведение/пас/удар и капсула в физике.
// Управляет игроком один из домашних (PlayerSwitcher, Q — ближайший к мячу),
// остальные действуют через PlayerAI (пока — возврат на позицию;
// полноценный ИИ команд — Этап 3, TASK 12–15).

import { CONFIG } from './config.js';
import { Game } from './game.js';
import { CameraController } from './cameraController.js';
import { Match } from './match.js';
import { PlayerController } from './playerController.js';
import { BallPhysics } from './ballPhysics.js';
import { MatchUI } from './matchUI.js';
import { createFootballerModel } from './playerModel.js';
import { getAnimationNames, loadGLTFModel, prepareModelForScene } from './modelLoader.js';
import { AnimationController } from './animationController.js';
import { PlayerMovement } from './playerMovement.js';
import { DribbleController } from './dribbleController.js';
import { PassController } from './passController.js';
import { ShotController, computeRainbowVelocity } from './shotController.js';
import { TackleController } from './tackleController.js';
import { PlayerAI } from './playerAI.js';
import { PlayerSwitcher } from './playerSwitcher.js';
import { GoalkeeperAI } from './goalkeeperAI.js';
import { turnTowardAngle } from './utils.js';
import { MatchState, MATCH_STATES, canPlayersMove, canActWithBall } from './matchState.js';
import { MatchClock, formatClock } from './matchClock.js';
import { buildMatchResult, MatchResultStore } from './matchResult.js';
import { buildRoster, getAttackGoalSide } from './roster.js';

/**
 * Решение по Esc (TASK 18): верхний слой первым.
 *   финал виден или матч завершён -> 'none' (Esc не закрывает итог)
 *   пауза активна                  -> 'resume' (Esc продолжает)
 *   иначе                          -> 'pause' (Esc открывает паузу)
 * Чистая функция — покрыта тестом task18 без запуска игры.
 */
export function resolveEscapeAction({ finalVisible = false, paused = false, finished = false } = {}) {
  if (finalVisible || finished) return 'none';
  return paused ? 'resume' : 'pause';
}

/**
 * Действие Space по владению мячом: с мячом (ведение) — удар, без мяча — подкат.
 * Чистая функция — покрыта тестом spaceAction без запуска игры.
 */
export function resolveSpaceAction(hasPossession) {
  return hasPossession ? 'shoot' : 'slide';
}

/**
 * Тикает двухфазную радугу сущности: фазу сбора (подошва катит мяч назад
 * к флик-нозе) и сам флик — ровно в контактный момент анимации (0.20 с).
 * До флика мяч остаётся у ног носителя (владение удерживается, приклейка
 * ведения на паузе — мячом рулит сбор); в момент флика мяч уходит по
 * баллистике через голову соперника в точку за ним, а носитель уходит
 * рывком вокруг соперника к точке приземления (dash).
 * Возвращает 'gather' во время сбора, 'launched' в кадре запуска (ведение
 * в этот кадр нужно пропустить, иначе приклейка перехватит мяч), иначе null.
 * Экспортируется для тестов (tests/rainbow.test.mjs).
 */
export function tickRainbowFlick(entity, dt, ballPhysics) {
  // Пауза приземления после флика: мяч уже в воздухе, носитель ещё стоит
  // на опорной ноге — рывок стартует, когда мяч ушёл из-под капсулы.
  if (entity.rainbowExit) {
    if (entity.dribble.hasPossession) {
      entity.rainbowExit = null; // мяч уже подобран — рывок не нужен
    } else {
      entity.rainbowExit.t -= dt;
      if (entity.rainbowExit.t <= 0) {
        entity.dashDir = entity.rainbowExit.dir;
        entity.dashTimer = CONFIG.rainbow.exitDashTime;
        entity.rainbowExit = null;
      }
    }
    return null;
  }
  const rf = entity.rainbowFlick;
  if (!rf) return null;
  const cfg = CONFIG.rainbow;
  if (rf.requirePossession && !entity.dribble.hasPossession) {
    entity.rainbowFlick = null; // мяч отобрали посреди сбора — флик отменён
    return null;
  }
  const st = entity.movement.state;
  const f = st.facing;
  const ahead = { x: Math.sin(f), z: Math.cos(f) };
  const right = { x: -Math.cos(f), z: Math.sin(f) };
  rf.t -= dt;
  if (rf.t > 0) {
    // Сбор: мяч катится назад под подошву флик-ноги — сбоку от корпуса,
    // чтобы не упереться в капсулу носителя, — и следует за игроком.
    const ball = ballPhysics.getPosition();
    const lat = 0.7 * rf.spec.side; // сбоку от корпуса: подошва вне капсулы носителя (0.34+0.26)
    const soleX = st.position.x - ahead.x * 0.45 + right.x * lat;
    const soleZ = st.position.z - ahead.z * 0.45 + right.z * lat;
    let sx = (soleX - ball.x) * 6;
    let sz = (soleZ - ball.z) * 6;
    const sl = Math.hypot(sx, sz);
    const cap = 3.5;
    if (sl > cap) { sx = (sx / sl) * cap; sz = (sz / sl) * cap; }
    ballPhysics.setVelocity({
      x: (st.velocity?.x ?? 0) - ahead.x * cfg.gatherRollSpeed + sx,
      y: 0,
      z: (st.velocity?.z ?? 0) - ahead.z * cfg.gatherRollSpeed + sz,
    });
    return 'gather';
  }
  // Контакт флика: баллистика через голову соперника в точку за ним,
  // носитель уходит рывком вокруг соперника к точке приземления.
  entity.rainbowFlick = null;
  const ballPos = ballPhysics.getPosition();
  let landing;
  if (rf.spec.opp) {
    const op = rf.spec.opp.movement.state.position;
    let dx = op.x - ballPos.x;
    let dz = op.z - ballPos.z;
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl; dz /= dl;
    landing = {
      x: op.x + dx * cfg.landBeyondOpponent + right.x * rf.spec.side * cfg.landSideOffset,
      y: CONFIG.ball.radius,
      z: op.z + dz * cfg.landBeyondOpponent + right.z * rf.spec.side * cfg.landSideOffset,
    };
  } else {
    landing = {
      x: st.position.x + ahead.x * 3.4 + right.x * rf.spec.side * 0.7,
      y: CONFIG.ball.radius,
      z: st.position.z + ahead.z * 3.4 + right.z * rf.spec.side * 0.7,
    };
  }
  const { velocity } = computeRainbowVelocity(
    ballPos, landing, cfg.apexHeight, Math.abs(CONFIG.ball.gravity),
  );
  entity.dribble.release();
  ballPhysics.setVelocity(velocity);
  const dashX = ahead.x + right.x * rf.spec.side * 1.1;
  const dashZ = ahead.z + right.z * rf.spec.side * 1.1;
  const dashLen = Math.hypot(dashX, dashZ) || 1;
  entity.rainbowExit = {
    t: cfg.exitDashDelay,
    dir: { x: dashX / dashLen, z: dashZ / dashLen },
  };
  return 'launched';
}

async function boot() {
  const ui = new MatchUI();
  ui.setLoading('Создание сцены и игрового цикла…');

  window.addEventListener('error', (event) => {
    ui.showError(event.message || 'Неизвестная ошибка');
  });
  window.addEventListener('unhandledrejection', (event) => {
    ui.showError(event.reason?.message || String(event.reason));
  });

  const container = document.getElementById('game-container');
  if (!container) throw new Error('Не найден контейнер #game-container');

  const cameraController = new CameraController(CONFIG);
  const game = new Game(container, CONFIG, cameraController);

  const match = new Match(game.scene, CONFIG, {
    maxAnisotropy: game.renderer.capabilities.getMaxAnisotropy(),
  });
  const pitch = match.buildPitchScene();

  // Физика мяча на Rapier (TASK 06): мир, коллайдеры поля/ворот, меш мяча.
  ui.setLoading('Инициализация физики Rapier…');
  const ballPhysics = new BallPhysics(match.group, CONFIG.ball, pitch.dimensions, {
    spawn: { x: CONFIG.ball.spawnX, z: 0 },
    postRadius: CONFIG.pitch.postRadius,
    boardOffset: CONFIG.stadium.boardOffset,
    boardWallHeight: CONFIG.stadium.boardHeight,
    boardPhysicsHeight: CONFIG.stadium.boardPhysicsHeight,
  });
  await ballPhysics.init();

  // Ворота для ударов (TASK 09): из тех же размеров поля, что и физика.
  const shotGoals = [
    { side: 1, x: pitch.dimensions.halfLength, z: 0, width: pitch.dimensions.goal.width, height: pitch.dimensions.goal.height },
    { side: -1, x: -pitch.dimensions.halfLength, z: 0, width: pitch.dimensions.goal.width, height: pitch.dimensions.goal.height },
  ];

  // ── Футболисты (TASK 10–11): сущность = модель + движение + аниматор
  //    + ведение/пас/удар + базовый ИИ. Состав и расстановка — roster.js. ──
  const entities = [];
  let switcher = null; // создастся после ростера; колбэки сущностей ссылаются на него

  function createPlayerEntity({ id, name, team = 'home', role = 'mid', appearance, start, facing, home }) {
    const model = createFootballerModel(appearance);
    match.group.add(model.group);

    const movement = new PlayerMovement({
      halfLength: pitch.dimensions.halfLength,
      halfWidth: pitch.dimensions.halfWidth,
      tuning: { ...CONFIG.movement, startPosition: start, startFacing: facing },
    });

    const entity = {
      id,
      name,
      team,
      role,
      group: model.group,
      joints: model.joints,
      movement,
      home,
      physicsIndex: entities.length,
      lastMoved: null,
      turning: false,
    };
    // Удобный доступ к живой позиции для свитчера/пасов
    Object.defineProperty(entity, 'position', {
      enumerable: true,
      get: () => movement.state.position,
    });

    entity.animator = new AnimationController(model.joints, {
      onStateChange: (state) => {
        if (switcher?.controlled === entity) ui.setAnimationState(state);
      },
    });

    entity.dribble = new DribbleController(
      ballPhysics,
      { ...CONFIG.dribbling, radius: CONFIG.ball.radius },
      {
        onPossessionChange: (owned) => {
          if (switcher?.controlled === entity) ui.setPossession(owned);
        },
      },
    );

    entity.pass = new PassController(ballPhysics, entity.dribble, CONFIG.pass, {
      getTeammates: () => entities
        .filter((other) => other !== entity && other.team === entity.team)
        .map((other) => ({
          id: other.id,
          position: other.movement.state.position,
          velocity: other.movement.state.velocity,
        })),
      onPass: (result) => console.info(`[FOOTBALL SZN] пас (${entity.name})`, result),
    });

    entity.shot = new ShotController(
      ballPhysics,
      entity.dribble,
      { ...CONFIG.shot, gravity: Math.abs(CONFIG.ball.gravity) },
      {
        getGoals: () => shotGoals,
        // Бьём всегда по воротам соперника своей команды (TASK 11)
        getAttackGoal: () => shotGoals.find((goal) => goal.side === getAttackGoalSide(entity.team)) ?? null,
        onShotStart: () => entity.animator.shoot(),
        onShot: (result) => console.info(`[FOOTBALL SZN] удар (${entity.name})`, result),
      },
    );

    // Отборы/подкаты (апгрейд-3): контроллер попыток + таймеры земли/рывка
    entity.tackle = new TackleController(ballPhysics, CONFIG.tackle);
    entity.downTimer = 0;
    entity.dashTimer = 0;
    entity.dashDir = null;
    entity.rainbowFlick = null; // двухфазная радуга: сбор -> флик (tickRainbowFlick)
    entity.rainbowExit = null; // пауза приземления перед рывком после флика
    entity.holdingBall = false; // мяч в руках вратаря (апгрейд-4)
    entity.spinTimer = 0;
    entity.spinDir = 1;
    entity.rouletteTimer = 0;

    // Вратари — отдельный ИИ (TASK 15), остальные — PlayerAI (TASK 12–14)
    entity.ai = role === 'gk'
      ? new GoalkeeperAI(
          { team, home },
          {
            ...CONFIG.goalkeeper,
            goalLineX: pitch.dimensions.halfLength,
            halfLength: pitch.dimensions.halfLength,
            halfWidth: pitch.dimensions.halfWidth,
          },
        )
      : new PlayerAI(
          { home, role, team, id },
          {
            ...CONFIG.ai,
            goalLineX: pitch.dimensions.halfLength,
            halfLength: pitch.dimensions.halfLength,
            halfWidth: pitch.dimensions.halfWidth,
          },
        );

    entities.push(entity);

    entity.group.position.set(start.x, 0, start.z);
    entity.group.rotation.y = facing;
    ballPhysics.setPlayerPose(start.x, start.z, entity.physicsIndex);
    return entity;
  }

  // Расстановка 5×5 из roster.js; герой сохраняет исходную внешность (CONFIG.player)
  for (const def of buildRoster()) {
    createPlayerEntity({
      ...def,
      appearance: def.id === 'hero'
        ? CONFIG.player
        : {
            ...CONFIG.player,
            name: def.name,
            number: def.number,
            kit: { ...def.kit },
            skin: def.skin,
            hair: def.hair,
          },
    });
  }

  // Ручная проверка поз кнопками HUD: пока она активна, движение от клавиатуры
  // не управляет аниматором активного игрока. Нажатие WASD возвращает управление.
  let manualPose = false;
  let turnDirection = 1;

  // Переключение управляемого игрока (TASK 10): Q — ближайший к мячу.
  // onSwitch обновляет HUD и сбрасывает ручную позу: новый игрок сразу под клавиатурой.
  // Q переключает только внутри своей команды (TASK 11: соперники не в свитчере)
  switcher = new PlayerSwitcher(entities.filter((entity) => entity.team === 'home'), {
    getBallPosition: () => ballPhysics.getPosition(),
    onSwitch: (next, previous) => {
      manualPose = false;
      ui.setPossession(next.dribble.hasPossession);
      ui.setAnimationState(next.animator.state);
      console.info(`[FOOTBALL SZN] управление: ${previous?.name ?? '?'} -> ${next.name}`);
    },
  });
  ui.setPossession(false);

  // ── Состояния матча (TASK 16): машина состояний + разводка с центра ──
  function resetKickoffPositions() {
    for (const entity of entities) {
      entity.movement.state.position = { ...entity.home };
      entity.movement.state.velocity = { x: 0, z: 0 };
      entity.movement.state.facing = entity.team === 'away' ? -Math.PI / 2 : Math.PI / 2;
      entity.dribble.reset();
      entity.aiAction = null;
      entity.holdingBall = false;
      entity.downTimer = 0;
      entity.dashTimer = 0;
      entity.rainbowFlick = null;
      entity.rainbowExit = null;
      entity.spinTimer = 0;
      entity.rouletteTimer = 0;
      if (['shoot', 'dive', 'feint', 'rainbow', 'roulette', 'tackle', 'slide', 'stumble'].includes(entity.animator.state)) {
        entity.animator.setState('idle');
      }
    }
    switcher.setControlled(entities[0]);
    incomingPass = null;
    callForPass = null;
    manualPose = false;
    ballPhysics.reset({ x: 0, y: CONFIG.ball.radius, z: 0 });
  }

  const PHASE_LABELS = {
    [MATCH_STATES.MATCH_START]: 'МАТЧ СТАРТУЕТ…',
    [MATCH_STATES.KICKOFF]: 'РАЗВОДКА С ЦЕНТРА',
    [MATCH_STATES.IN_PLAY]: 'ИГРА ИДЁТ',
    [MATCH_STATES.GOAL]: 'ГОЛ!',
    [MATCH_STATES.RESTART]: 'ВОЗОБНОВЛЕНИЕ…',
    [MATCH_STATES.MATCH_PAUSED]: 'ПАУЗА',
    [MATCH_STATES.MATCH_FINISHED]: 'МАТЧ ЗАВЕРШЁН',
  };

  // Часы, счёт и статистика матча (TASK 17)
  const clock = new MatchClock(CONFIG.match);

  // Контракт результата матча (TASK 19): события голов с атрибуцией автора/ассиста,
  // удары по игрокам и сохраняемый реестр результатов для будущей карьеры.
  const resultStore = new MatchResultStore();
  globalThis.__footballResults = resultStore;
  const matchEvents = []; // {team, scorerId, assistId, second}
  const playerShots = {}; // id игрока -> число зафиксированных ударов
  let lastKick = null; // {type:'pass'|'shot', byId, byTeam, toId, at}
  let kickBeforeLast = null;
  let incomingPass = null; // {targetId, team, expiresAt} — летящий пас для ИИ-приёма (апгрейд)
  let callForPass = null; // {targetId, team, expiresAt} — просьба паса от человека (апгрейд-4)
  const GOAL_ATTRIBUTION_WINDOW = 10; // сек: удар давнее 10 с голом не связывается

  function noteKick(kick) {
    kickBeforeLast = lastKick;
    lastKick = kick;
  }

  function noteShot(entity) {
    clock.registerShot(entity.team);
    playerShots[entity.id] = (playerShots[entity.id] ?? 0) + 1;
    noteKick({ type: 'shot', byId: entity.id, byTeam: entity.team, toId: null, at: clock.elapsed });
  }

  function attributeGoal(team) {
    let scorerId = null;
    let assistId = null;
    if (lastKick?.type === 'shot' && lastKick.byTeam === team
      && clock.elapsed - lastKick.at <= GOAL_ATTRIBUTION_WINDOW) {
      scorerId = lastKick.byId;
      const prev = kickBeforeLast;
      if (prev?.type === 'pass' && prev.byTeam === team && prev.toId === scorerId && prev.byId !== scorerId) {
        assistId = prev.byId;
      }
    }
    matchEvents.push({ team, scorerId, assistId, second: clock.elapsed });
  }

  function finishMatch() {
    if (matchState.state === MATCH_STATES.MATCH_FINISHED) return;
    matchState.finish();
    clock.finish();
    // Контракт результата (TASK 19): собираем и сохраняем итог матча
    const result = buildMatchResult({
      players: entities.map((entity) => ({
        id: entity.id, name: entity.name, team: entity.team, role: entity.role,
      })),
      score: clock.score,
      goals: matchEvents,
      playerShots: { ...playerShots },
      statistics: {
        shots: clock.shots,
        possessionSeconds: clock.possessionSeconds,
      },
      settings: { durationSeconds: CONFIG.match.durationSeconds, mode: 'exhibition' },
    });
    resultStore.save(result);
    globalThis.__footballLastResult = result;
    console.info('[FOOTBALL SZN] результат матча сохранён', result);

    const { home, away } = clock.score;
    const winnerText = home > away
      ? 'Победа розовых!'
      : away > home
        ? 'Победа фиолетовых!'
        : 'Ничья!';
    const possessionPct = (team) => `${Math.round(clock.possessionShare(team) * 100)}%`;
    ui.showFinal({
      scoreText: `${home} : ${away}`,
      winnerText,
      statsRows: [
        ['Удары', clock.shots.home, clock.shots.away],
        ['Владение', possessionPct('home'), possessionPct('away')],
        ['Время', formatClock(clock.elapsed)],
      ],
    });
    ui.setStatus('Матч завершён! Кнопка «Играть снова» — реванш.');
  }

  // Титульный экран (TASK 18): стартовая точка и цель «выхода из матча».
  // Пока atTitle=true, onUpdate не двигает ни часы/состояния, ни системы:
  // мяч, игроки и ИИ заморожены на расстановке, сцена просто рендерится.
  let atTitle = true;

  // Режим «Просмотр анимаций»: один герой на чистом поле без матча и HUD.
  // showcase=true — match-системы заморожены (как на титульном), тик onUpdate
  // ведёт только героя (updateShowcase ниже); Esc/button — выход в меню.
  let showcase = false;
  let showcaseDemo = false;
  let showcaseDemoTimer = 0;
  let showcaseDemoIndex = 0;
  let showcaseTurnDirection = 1;
  let showcaseSide = 1;

  function startMatch() {
    showcase = false;
    showcaseDemo = false;
    ui.setDemoEnabled(false);
    document.body?.classList.remove('showcase');
    atTitle = false;
    clock.reset();
    matchEvents.length = 0;
    for (const key of Object.keys(playerShots)) delete playerShots[key];
    lastKick = null;
    kickBeforeLast = null;
    ui.setScore(0, 0);
    ui.setClock(formatClock(0));
    ui.hideFinal();
    ui.hidePause();
    ui.hideTitle();
    matchState.reset();
    resetKickoffPositions();
  }

  function exitToTitle() {
    atTitle = true;
    clock.reset();
    ui.setScore(0, 0);
    ui.setClock(formatClock(0));
    ui.hideFinal();
    ui.hidePause();
    matchState.reset();
    resetKickoffPositions();
    ui.showTitle();
    ui.setStatus('Главное меню. Нажми «Начать матч».');
  }

  const matchState = new MatchState(
    {
      goalLineX: pitch.dimensions.halfLength,
      goalWidth: pitch.dimensions.goal.width,
      goalHeight: pitch.dimensions.goal.height,
    },
    {
      onStateChange: (next) => {
        ui.setMatchPhase(PHASE_LABELS[next] ?? next.toUpperCase());
        // Экран паузы следует за состоянием (TASK 18): пауза -> показать со счётом, выход -> скрыть
        if (next === MATCH_STATES.MATCH_PAUSED) {
          ui.showPause(`${clock.score.home} : ${clock.score.away} · ${formatClock(clock.elapsed)}`);
        } else {
          ui.hidePause();
        }
        if (next === MATCH_STATES.RESTART) resetKickoffPositions();
        if (next === MATCH_STATES.KICKOFF) {
          ui.setStatus('Разводка: подбеги к мячу и коснись его (WASD), чтобы начать игру.');
        }
        if (next === MATCH_STATES.IN_PLAY) {
          ui.setStatus('Матч идёт! Q — сменить игрока · E — пас · Space — удар с мячом / подкат без мяча.');
        }
        if (next === MATCH_STATES.MATCH_PAUSED) {
          ui.setStatus('Пауза. P — продолжить.');
        }
      },
      onGoal: (team) => {
        clock.registerGoal(team);
        attributeGoal(team);
        ui.setScore(clock.score.home, clock.score.away);
        ui.setStatus(team === 'home' ? 'ГОЛ! Розовые забили!' : 'ГОЛ! Фиолетовые забили!');
        console.info(`[FOOTBALL SZN] гол: ${team}`, clock.score);
      },
    },
  );
  matchState.start();
  resetKickoffPositions();

  // Табло и экраны (TASK 17–18): рематч, кнопки паузы, титульный старт
  ui.setScore(0, 0);
  ui.setClock(formatClock(0));
  ui.bindRematch(() => startMatch());
  ui.bindPauseButtons({
    onResume: () => { if (matchState.isPaused) matchState.resume(); },
    onRestart: () => startMatch(),
    onExit: () => exitToTitle(),
  });
  ui.bindPlay(() => startMatch());
  ui.showTitle(); // boot встречает титульным экраном — матч начнётся по кнопке

  ui.bindAnimationControls({
    onSelect: (state) => {
      const entity = switcher.controlled;
      if (!entity) return;
      if (state === 'idle') {
        manualPose = false;
        entity.animator.setState('idle');
      } else {
        manualPose = true;
        if (state === 'turn') {
          entity.animator.turn(turnDirection);
          turnDirection *= -1;
        } else {
          entity.animator.setState(state);
        }
      }
    },
    // Демо-цикл по всем анимациям — только в режиме просмотра
    onToggleDemo: () => {
      if (!showcase) return;
      showcaseDemo = !showcaseDemo;
      showcaseDemoTimer = 0; // первый кадр демо — сразу
      ui.setDemoEnabled(showcaseDemo);
    },
  });
  ui.setAnimationState('idle');

  const playerController = new PlayerController(globalThis);
  ui.bindPlayerController(playerController);
  ui.bindResetCamera(() => cameraController.resetView());

  // Тестовые кнопки мяча (TASK 06): сырой удар физикой к ближайшим воротам — диагностика;
  // игровой удар — Space через ShotController сущности.
  const resetBallNearPlayer = () => {
    const state = switcher.controlled.movement.state;
    const clampX = Math.max(-pitch.dimensions.halfLength + 0.6,
      Math.min(pitch.dimensions.halfLength - 0.6,
        state.position.x + Math.sin(state.facing) * 1.1));
    const clampZ = Math.max(-pitch.dimensions.halfWidth + 0.6,
      Math.min(pitch.dimensions.halfWidth - 0.6,
        state.position.z + Math.cos(state.facing) * 1.1));
    ballPhysics.reset({ x: clampX, y: CONFIG.ball.radius, z: clampZ });
  };
  const kickBallToGoal = () => {
    const pos = ballPhysics.getPosition();
    const goalX = pos.x >= 0 ? pitch.dimensions.halfLength : -pitch.dimensions.halfLength;
    ballPhysics.kick({
      direction: { x: goalX - pos.x, z: -pos.z },
      power: 15,
      lift: 2.2,
    });
  };
  ui.bindBallControls({ onKick: kickBallToGoal, onReset: resetBallNearPlayer });

  // ── Режим «Просмотр анимаций»: один герой, чистое поле, без матча ──
  // Титульная кнопка прячет всех кроме героя (модели и капсулы), ставит героя
  // в центр с мячом перед ногами; Esc или кнопка панели возвращают в меню.
  const SHOWCASE_ANIMS = ['idle', 'run', 'sprint', 'turn', 'feint', 'rainbow', 'roulette', 'tackle', 'slide', 'stumble', 'shoot', 'dive', 'stop'];

  function heroEntity() {
    return entities.find((entity) => entity.id === 'hero') ?? entities[0];
  }

  function playShowcaseAnim(state) {
    const hero = heroEntity();
    if (!hero) return;
    if (state === 'idle') {
      manualPose = false;
      hero.animator.setState('idle');
    } else {
      manualPose = true;
      if (state === 'turn') {
        hero.animator.turn(showcaseTurnDirection);
        showcaseTurnDirection *= -1;
      } else {
        hero.animator.setState(state);
      }
    }
    ui.setAnimationState(state);
  }

  function enterShowcase() {
    const hero = heroEntity();
    if (!hero) return;
    showcase = true;
    showcaseDemo = false;
    showcaseDemoTimer = 0;
    showcaseDemoIndex = 0;
    showcaseTurnDirection = 1;
    manualPose = false;
    ui.setDemoEnabled(false);
    ui.hideTitle();
    ui.hideFinal();
    ui.hidePause();
    document.body?.classList.add('showcase');
    switcher.setControlled(hero);
    for (const entity of entities) {
      if (entity === hero) {
        entity.group.visible = true;
      } else {
        entity.group.visible = false;
        ballPhysics.hidePlayerPawn(entity.physicsIndex);
      }
    }
    hero.movement.state.position = { x: 0, z: 0 };
    hero.movement.state.velocity = { x: 0, z: 0 };
    hero.movement.state.facing = 0;
    hero.lastMoved = hero.movement.state;
    hero.group.position.set(0, 0, 0);
    hero.group.rotation.set(0, 0, 0);
    hero.dribble.reset();
    hero.downTimer = 0;
    hero.dashTimer = 0;
    hero.rainbowFlick = null;
    hero.rainbowExit = null;
    hero.holdingBall = false;
    hero.turning = false;
    hero.animator.setState('idle');
    ballPhysics.setPlayerPose(0, 0, hero.physicsIndex);
    ballPhysics.reset({ x: 0, y: CONFIG.ball.radius, z: 1.1 });
    cameraController.resetView();
    cameraController.setTarget(0, 0, 0);
    ui.setAnimationState('idle');
    ui.setStatus('Просмотр анимаций: WASD — движение, F/G/R/T — финты, E — пас с мячом / отбор без мяча, Space — удар с мячом / подкат без мяча, C — мяч к ноге, Esc — в меню.');
  }

  function exitShowcase() {
    if (!showcase) return;
    showcase = false;
    showcaseDemo = false;
    ui.setDemoEnabled(false);
    document.body?.classList.remove('showcase');
    manualPose = false;
    for (const entity of entities) {
      entity.group.visible = true;
      ballPhysics.setPlayerPose(entity.home.x, entity.home.z, entity.physicsIndex);
    }
    exitToTitle();
  }

  ui.bindShowcaseControls({ onEnter: enterShowcase, onExit: exitShowcase });

  // Тик просмотра: движение героя, его аниматор/ведение/физика мяча — и больше никого.
  function updateShowcase(dt) {
    const hero = heroEntity();
    if (!hero) return;
    const snapshot = playerController.getStateSnapshot();
    const inputMove = snapshot.move;

    if (manualPose && (inputMove.x !== 0 || inputMove.z !== 0)) {
      manualPose = false; // WASD вернул управление: поза больше не зафиксирована
      if (showcaseDemo) {
        showcaseDemo = false;
        ui.setDemoEnabled(false);
      }
    }

    let move = manualPose ? { x: 0, z: 0 } : inputMove;
    let sprint = !manualPose && snapshot.sprint;
    if (hero.downTimer > 0) hero.downTimer -= dt;
    if (hero.dashTimer > 0) {
      hero.dashTimer -= dt;
      if (hero.dashDir) move = hero.dashDir;
      sprint = true;
    }
    // Радуга-сбор: герой тормозит под опорную ногу (рывок — после флика)
    if (hero.rainbowFlick || hero.rainbowExit) {
      move = { x: move.x * 0.35, z: move.z * 0.35 };
      sprint = false;
    }

    // Умения по фронту кнопок: как в матче, но без соперников (мяч — для красоты)
    const facing = hero.movement.state.facing;
    const ahead = { x: Math.sin(facing), z: Math.cos(facing) };
    const right = { x: -Math.cos(facing), z: Math.sin(facing) };
    const latInput = inputMove.x * right.x + inputMove.z * right.z;
    const skillSide = Math.abs(latInput) > 0.1 ? Math.sign(latInput) : showcaseSide;
    const skillPressed = snapshot.skill && !prevSkillPressed; prevSkillPressed = snapshot.skill;
    const fakeShotPressed = snapshot.fakeShot && !prevFakeShotPressed; prevFakeShotPressed = snapshot.fakeShot;
    const rainbowPressed = snapshot.rainbow && !prevRainbowPressed; prevRainbowPressed = snapshot.rainbow;
    const roulettePressed = snapshot.roulette && !prevRoulettePressed; prevRoulettePressed = snapshot.roulette;
    const tacklePressed = snapshot.pass && !prevPassPressed; prevPassPressed = snapshot.pass;
    const spacePressed = snapshot.shoot && !prevShootPressed; prevShootPressed = snapshot.shoot;
    const spaceAction = spacePressed ? resolveSpaceAction(hero.dribble.hasPossession) : null;
    const ballResetPressed = snapshot.passCall && !prevPassCallPressed; prevPassCallPressed = snapshot.passCall;

    const setDash = (dx, dz, time) => {
      const len = Math.hypot(dx, dz) || 1;
      hero.dashDir = { x: dx / len, z: dz / len };
      hero.dashTimer = time;
    };
    const ballPos = ballPhysics.getPosition();
    const toBallX = ballPos.x - hero.movement.state.position.x;
    const toBallZ = ballPos.z - hero.movement.state.position.z;
    const toBallDist = Math.hypot(toBallX, toBallZ);
    const legSide = (toBallX * right.x + toBallZ * right.z) >= 0 ? 1 : -1;

    if (ballResetPressed) {
      hero.dribble.release();
      ballPhysics.reset({
        x: hero.movement.state.position.x + ahead.x * 1.1,
        y: CONFIG.ball.radius,
        z: hero.movement.state.position.z + ahead.z * 1.1,
      });
    } else if (skillPressed || fakeShotPressed) {
      if (hero.shot.isPending) hero.shot.cancelShot();
      showcaseSide = skillSide;
      hero.animator.feint(skillSide, fakeShotPressed);
      setDash(ahead.x * 0.45 + right.x * skillSide * 1.2, ahead.z * 0.45 + right.z * skillSide * 1.2, 0.34);
    } else if (rainbowPressed && !hero.rainbowFlick) {
      showcaseSide = skillSide;
      hero.animator.rainbow(skillSide);
      // Как в матче: 0.20 с мяч катится назад под подошву, флик — в контакт
      // анимации; соперника нет — точка приземления впереди по курсу.
      hero.rainbowFlick = { t: CONFIG.rainbow.gatherTime, spec: { opp: null, side: skillSide } };
    } else if (roulettePressed) {
      showcaseSide = skillSide;
      hero.animator.roulette(skillSide);
      setDash(ahead.x + right.x * skillSide * 0.35, ahead.z + right.z * skillSide * 0.35, 0.4);
    } else if (tacklePressed && hero.dribble.hasPossession) {
      // Как в матче: с мячом E — пас (не отбор). Раньше в просмотре E всегда
      // играл отбор, поэтому паса не было, а мяч только тыкался вперёд.
      const aim = (inputMove.x !== 0 || inputMove.z !== 0) ? inputMove : ahead;
      hero.pass.tryPass(hero.movement.state, aim);
    } else if (tacklePressed) {
      hero.animator.tackle(legSide);
      if (toBallDist > 0.05) setDash(toBallX, toBallZ, 0.18);
      if (toBallDist < 1.6 && hero.dribble.hasPossession) {
        hero.dribble.release();
        ballPhysics.setVelocity({ x: ahead.x * 5.5, y: 0.4, z: ahead.z * 5.5 });
      }
    } else if (spacePressed && spaceAction === 'shoot') {
      // Как в матче: с мячом Space — удар, без мяча — подкат (ниже).
      const aim = (inputMove.x !== 0 || inputMove.z !== 0) ? inputMove : ahead;
      hero.shot.tryShoot(hero.movement.state, aim);
    } else if (spacePressed && spaceAction === 'slide') {
      hero.animator.slideTackle(legSide, 0.85);
      if (toBallDist > 0.05) setDash(toBallX, toBallZ, 0.32);
      else setDash(ahead.x, ahead.z, 0.32);
      if (toBallDist > 0.05 && toBallDist < 2.6) {
        hero.dribble.release();
        ballPhysics.setVelocity({ x: (toBallX / toBallDist) * 6.5, y: 0.3, z: (toBallZ / toBallDist) * 6.5 });
      }
    }

    // Демо-цикл: все анимации по кругу, пока не тронут WASD
    if (showcaseDemo) {
      showcaseDemoTimer -= dt;
      if (showcaseDemoTimer <= 0) {
        showcaseDemoTimer = 1.6;
        const state = SHOWCASE_ANIMS[showcaseDemoIndex % SHOWCASE_ANIMS.length];
        showcaseDemoIndex += 1;
        playShowcaseAnim(state);
      }
    }

    const moved = hero.movement.update(dt, move, sprint);
    hero.lastMoved = moved;
    hero.group.position.set(moved.position.x, 0, moved.position.z);
    ballPhysics.setPlayerPose(moved.position.x, moved.position.z, hero.physicsIndex);

    if (hero.animator.state === 'turn') {
      hero.movement.state.facing = hero.group.rotation.y;
      hero.turning = true;
    } else {
      hero.group.rotation.y = moved.facing;
    }
    if (!manualPose) hero.animator.setSpeed(moved.speed);
    hero.animator.update(dt);
    if (hero.turning && hero.animator.state !== 'turn') {
      hero.movement.state.facing = hero.group.rotation.y;
      hero.turning = false;
    }

    // Замах удара обязан доходить до контакта через shot.update: без него pending висит
    // вечно — анимация shoot играется, мяч отпущен, ведение на паузе, удара нет.
    // pass.update — чтобы кулдаун паса не залипал в просмотре.
    hero.shot.update(dt);
    hero.pass.update(dt);
    // Радуга: сбор/флик вместо ведения (как в матче, без соперника)
    const rainbowState = tickRainbowFlick(hero, dt, ballPhysics);
    if (!hero.shot.isPending && !rainbowState) hero.dribble.update(dt, moved);
    ballPhysics.update(dt);
    cameraController.setTarget(moved.position.x, 0, moved.position.z);
  }

  // Игровой шаг: ввод/Q -> движение и ИИ -> модели/капсулы -> камера -> ведение -> пас/удар.
  // Регистрируется ДО BallPhysics: позы игроков уходят в Rapier в этом же кадре.
  let prevSwitchPressed = false;
  let prevShootPressed = false;
  let prevPassPressed = false;
  let prevPassCallPressed = false;
  let prevPausePressed = false;
  let prevEscapePressed = false;
  let prevSkillPressed = false;
  let prevFakeShotPressed = false;
  let prevRainbowPressed = false;
  let prevRoulettePressed = false;
  let feintFrames = 0;
  let feintMove = null;

  match.registerSystem({
    update(dt) {
      const snapshot = playerController.getStateSnapshot();
      const inputMove = snapshot.move;

      if (manualPose && (inputMove.x !== 0 || inputMove.z !== 0)) {
        manualPose = false; // WASD вернул управление игроку
      }

      // Q — переключение на ближайшего к мячу (onSwitch обновляет HUD/ручную позу)
      const switchPressed = snapshot.switchPlayer && !prevSwitchPressed;
      prevSwitchPressed = snapshot.switchPlayer;
      if (switchPressed) switcher.switchToNearestToBall();

      const active = switcher.controlled;

      // Контекст для ИИ неуправляемых: мяч и владелец — один снимок на кадр
      const ballPosition = ballPhysics.getPosition();
      const ballVelocity = ballPhysics.getVelocity();
      const ownerEntity = entities.find((entity) => entity.dribble.hasPossession) ?? null;
      if (ownerEntity) incomingPass = null; // мяч у кого-то — летящего паса больше нет
      if (ownerEntity && callForPass && ownerEntity.id === callForPass.targetId) callForPass = null; // мяч дошёл до позвавшего
      const supporterIds = entities
        .filter((entity) => entity.team === ownerEntity?.team && entity.id !== ownerEntity?.id)
        .map((entity) => entity.id);

      for (const entity of entities) {
        entity.aiAction = null;
        const isControlled = entity === active;
        let move;
        let sprint;
        if (isControlled) {
          const canMove = canPlayersMove(matchState.state) && !manualPose;
          move = canMove ? inputMove : { x: 0, z: 0 };
          sprint = snapshot.sprint && canMove;
          // Финты — каждый на своей кнопке: F финт, G ложный удар,
          // R радуга, T рулетка (комбинаций клавиш не нужно)
          const skillPressed = snapshot.skill && !prevSkillPressed;
          prevSkillPressed = snapshot.skill;
          const fakeShotPressed = snapshot.fakeShot && !prevFakeShotPressed;
          prevFakeShotPressed = snapshot.fakeShot;
          const rainbowPressed = snapshot.rainbow && !prevRainbowPressed;
          prevRainbowPressed = snapshot.rainbow;
          const roulettePressed = snapshot.roulette && !prevRoulettePressed;
          prevRoulettePressed = snapshot.roulette;
          if ((skillPressed || fakeShotPressed || rainbowPressed || roulettePressed)
            && canMove && active.dribble.hasPossession && canActWithBall(matchState.state)) {
            if (rainbowPressed) {
              executeRainbow(active);
            } else if (roulettePressed) {
              executeRoulette(active);
            } else {
              // F (финт) / G (ложный удар): замах, если был, отменяем, чтобы
              // игрок не пробил случайно, и уходим в сторону от соперника
              if (active.shot.isPending) active.shot.cancelShot();
              const f = active.movement.state.facing;
              const ahead = { x: Math.sin(f), z: Math.cos(f) };
              const right = { x: -Math.cos(f), z: Math.sin(f) };
              const latInput = inputMove.x * right.x + inputMove.z * right.z;
              let side;
              if (Math.abs(latInput) > 0.1) {
                side = Math.sign(latInput);
              } else {
                let nearest = null;
                let nd = Infinity;
                for (const other of entities) {
                  if (other.team === active.team) continue;
                  const d = Math.hypot(
                    other.movement.state.position.x - active.movement.state.position.x,
                    other.movement.state.position.z - active.movement.state.position.z,
                  );
                  if (d < nd) { nd = d; nearest = other; }
                }
                const latOpp = nearest
                  ? (nearest.movement.state.position.x - active.movement.state.position.x) * right.x
                    + (nearest.movement.state.position.z - active.movement.state.position.z) * right.z
                  : 0;
                side = latOpp >= 0 ? -1 : 1; // уходим от соперника
              }
              const mx = ahead.x + right.x * side * 1.35;
              const mz = ahead.z + right.z * side * 1.35;
              const len = Math.hypot(mx, mz) || 1;
              feintMove = { x: mx / len, z: mz / len };
              feintFrames = 18;
              // Анимация финта: F — обычный уход в сторону, G — с замахом ноги
              active.animator.feint(side, fakeShotPressed);
            }
          }
          if (feintFrames > 0) {
            move = feintMove;
            sprint = true;
            feintFrames--;
          }
        } else if (matchState.state === MATCH_STATES.IN_PLAY) {
          const aiInput = entity.ai.update(entity.movement.state, {
            ballPosition,
            ballVelocity,
            ballOwnerTeam: ownerEntity?.team ?? null,
            ballOwnerId: ownerEntity?.id ?? null,
            teammates: entities
              .filter((other) => other.team === entity.team)
              .map((other) => ({ id: other.id, role: other.role, position: other.movement.state.position })),
            opponents: entities
              .filter((other) => other.team !== entity.team)
              .map((other) => ({
                id: other.id,
                role: other.role,
                position: other.movement.state.position,
                velocity: other.movement.state.velocity,
              })),
            supportIndex: supporterIds.indexOf(entity.id),
            incomingPass: incomingPass && clock.elapsed <= incomingPass.expiresAt
              ? { targetId: incomingPass.targetId, team: incomingPass.team }
              : null,
            callForPass: callForPass && clock.elapsed <= callForPass.expiresAt
              ? { targetId: callForPass.targetId, team: callForPass.team }
              : null,
            dt,
          });
          entity.aiAction = aiInput.action ?? null;
          move = aiInput.move;
          sprint = aiInput.sprint;
        } else {
          // Вне чистой игры ИИ не действует: держит точку / тормозит (TASK 16)
          move = { x: 0, z: 0 };
          sprint = false;
        }

        // На земле (промах подкатом/спотыкание) — без движения; в рывке
        // подката — по инерции заданного направления (апгрейд-3)
        if (entity.downTimer > 0) entity.downTimer -= dt;
        if (entity.dashTimer > 0) {
          // Рывок (подкат/финты) идёт, даже если игрок на земле после промаха:
          // раньше downTimer морозил рывок, а после подъёма игрок дёргался вдогонку
          entity.dashTimer -= dt;
          if (entity.dashDir) move = entity.dashDir;
          sprint = true;
        } else if (entity.downTimer > 0) {
          move = { x: 0, z: 0 };
          sprint = false;
        }
        // Радуга-сбор и пауза приземления: игрок тормозит; рывок — после флика
        if (entity.rainbowFlick || entity.rainbowExit) {
          move = { x: move.x * 0.35, z: move.z * 0.35 };
          sprint = false;
        }
        const moved = entity.movement.update(dt, move, sprint);

        // Рулетка (апгрейд-4): разворот на 360° рисует аниматор (entity.animator.roulette),
        // facing не крутим — мяч остаётся перед игроком, тело разворачивается вокруг него
        if (entity.rouletteTimer > 0) entity.rouletteTimer -= dt;

        // ИИ-вратарь всегда смотрит на мяч (а не по движению стрейфа) — TASK 15
        if (entity.role === 'gk' && !isControlled) {
          const desiredYaw = Math.atan2(ballPosition.x - moved.position.x, ballPosition.z - moved.position.z);
          const newFacing = turnTowardAngle(moved.facing, desiredYaw, CONFIG.movement.turnRate * dt);
          entity.movement.state.facing = newFacing;
          moved.facing = newFacing;
        }

        entity.lastMoved = moved;
        entity.group.position.set(moved.position.x, 0, moved.position.z);
        ballPhysics.setPlayerPose(moved.position.x, moved.position.z, entity.physicsIndex);

        // Yaw: в Turn моделью владеет аниматор — синхронизируем facing,
        // чтобы после разворота движение продолжилось без скачка.
        if (entity.animator.state === 'turn') {
          entity.movement.state.facing = entity.group.rotation.y;
          entity.turning = true;
        } else {
          entity.group.rotation.y = moved.facing;
        }

        if (!isControlled || !manualPose) {
          entity.animator.setSpeed(moved.speed);
        }
        entity.animator.update(dt);

        if (entity.turning && entity.animator.state !== 'turn') {
          entity.movement.state.facing = entity.group.rotation.y;
          entity.turning = false;
        }
      }

      // Камера плавно следует за активным игроком (follow с инерцией):
      // после переключения она сама «приезжает» к новому футболисту.
      cameraController.setTarget(active.movement.state.position.x, 0, active.movement.state.position.z);

      // Ведение: мячом владеет максимум один футболист (иначе два контроллера
      // тянули бы мяч каждый к себе). Владелец обновляется по ходу цикла.
      const ballPlayable = canActWithBall(matchState.state)
        || matchState.state === MATCH_STATES.KICKOFF;
      if (ballPlayable) {
        // Радуга: сбор и флик тикают здесь — velocity мяча ставится до шага
        // мира. Тик ДО выбора владельца: в кадр флика владение уже отпущено,
        // и мяч нельзя отдать приклейке ведения в тот же кадр.
        const rainbowLaunched = new Set();
        for (const entity of entities) {
          if ((entity.rainbowFlick || entity.rainbowExit)
            && tickRainbowFlick(entity, dt, ballPhysics) === 'launched') {
            rainbowLaunched.add(entity);
          }
        }
        let owner = entities.find((entity) => entity.dribble.hasPossession) ?? null;
        for (const entity of entities) {
          entity.tackle.update(dt);
          if (owner && entity !== owner) continue;
          if (entity.shot.isPending) continue; // замах удара — пауза ведения
          if (entity.rainbowFlick || rainbowLaunched.has(entity)) continue; // сбор/флик радуги — мячом рулит tickRainbowFlick
          if (entity.holdingBall && entity.dribble.hasPossession) {
            // Мяч в руках вратаря: держим у груди, ведение не трогает мяч
            const f = entity.lastMoved.facing;
            ballPhysics.reset({
              x: entity.lastMoved.position.x + Math.sin(f) * 0.35,
              y: 1.05,
              z: entity.lastMoved.position.z + Math.cos(f) * 0.35,
            });
            continue;
          }
          // Ведение v5: мяч приклеен спереди; позиции остальных — чтобы точка
          // приклеивания не лезла внутрь чужих капсул
          entity.dribble.update(dt, entity.lastMoved, entities
            .filter((other) => other !== entity)
            .map((other) => ({ x: other.movement.state.position.x, z: other.movement.state.position.z })));
          if (!owner && entity.dribble.hasPossession) owner = entity;
        }
      }

      // Удар/пас обновляем у ВСЕХ: раньше только у активного — из-за этого
      // замахи ИИ никогда не доходили до контакта (мяч просто отпускался)
      for (const entity of entities) {
        entity.shot.update(dt);
        entity.pass.update(dt);
      }

      // Отбор/подкат (апгрейд-3): исполнение исхода TackleController для пары
      // «отбирающий — носитель». Владение/мяч/таймеры — здесь, вероятности — в контроллере.
      // Радуга: двухфазная. Фаза сбора (0.20 с): носитель тормозит, мяч
      // катится назад под подошву (tickRainbowFlick в секции ведения).
      // В контактный момент анимации мяч уходит по настоящей баллистике
      // через голову соперника в точку за ним, носитель уходит рывком
      // вокруг соперника к приземлению и подбирает мяч обычным захватом.
      function executeRainbow(entity) {
        if (entity.rainbowFlick || !entity.dribble.hasPossession) return false;
        const ballPos = ballPhysics.getPosition();
        let opp = null;
        let nd = Infinity;
        for (const other of entities) {
          if (other.team === entity.team) continue;
          const d = Math.hypot(other.position.x - ballPos.x, other.position.z - ballPos.z);
          if (d < nd) { nd = d; opp = other; }
        }
        if (!opp || nd > 2.2) return false;
        const f = entity.lastMoved.facing;
        const ahead = { x: Math.sin(f), z: Math.cos(f) };
        const right = { x: -Math.cos(f), z: Math.sin(f) };
        const toOppX = opp.position.x - ballPos.x;
        const toOppZ = opp.position.z - ballPos.z;
        if (toOppX * ahead.x + toOppZ * ahead.z <= 0) return false; // соперник не впереди
        // Уход — в сторону от соперника: перпендикуляр от него
        let perpX = -ahead.z;
        let perpZ = ahead.x;
        if (perpX * toOppX + perpZ * toOppZ > 0) { perpX = -perpX; perpZ = -perpZ; }
        const side = (perpX * right.x + perpZ * right.z) >= 0 ? 1 : -1;
        entity.rainbowFlick = {
          t: CONFIG.rainbow.gatherTime,
          requirePossession: true,
          spec: { opp, side },
        };
        entity.animator.rainbow(side); // анимация сбора и флика (контакт — 0.20 с)
        return true;
      }

      // Марсельская рулетка (апгрейд-4): разворот на 360° с мячом под защитой —
      // носитель неуязвим для отборов на время манёвра и уходит рывком вбок.
      function executeRoulette(entity) {
        const ballPos = ballPhysics.getPosition();
        let opp = null;
        let nd = Infinity;
        for (const other of entities) {
          if (other.team === entity.team) continue;
          const d = Math.hypot(other.position.x - ballPos.x, other.position.z - ballPos.z);
          if (d < nd) { nd = d; opp = other; }
        }
        entity.spinDir = opp && (opp.position.z - ballPos.z) * Math.cos(entity.lastMoved.facing) >= 0 ? 1 : -1;
        entity.animator.roulette(entity.spinDir); // разворот корпуса на 360° — аниматор
        entity.rouletteTimer = 0.7;
        const f = entity.lastMoved.facing;
        const ahead = { x: Math.sin(f), z: Math.cos(f) };
        let perpX = -ahead.z;
        let perpZ = ahead.x;
        if (opp && perpX * (ballPos.x - opp.position.x) + perpZ * (ballPos.z - opp.position.z) < 0) {
          perpX = -perpX; perpZ = -perpZ;
        }
        // Дэш преимущественно вперёд: боковой увод отрывал мяч от носителя
        // (плейтест апгрейда-4: loose всплески), спин продаёт манёвр визуально.
        const dx = ahead.x * 1.0 + perpX * 0.35;
        const dz = ahead.z * 1.0 + perpZ * 0.35;
        const dl = Math.hypot(dx, dz) || 1;
        entity.dashDir = { x: dx / dl, z: dz / dl };
        entity.dashTimer = 0.4;
        return true;
      }

      // Ложный удар ИИ (апгрейд-4): замах без удара — рывок мимо ближайшего соперника.
      function executeFakeShot(entity) {
        const ballPos = ballPhysics.getPosition();
        let opp = null;
        let nd = Infinity;
        for (const other of entities) {
          if (other.team === entity.team) continue;
          const d = Math.hypot(other.position.x - ballPos.x, other.position.z - ballPos.z);
          if (d < nd) { nd = d; opp = other; }
        }
        const f = entity.lastMoved.facing;
        const ahead = { x: Math.sin(f), z: Math.cos(f) };
        let perpX = -ahead.z;
        let perpZ = ahead.x;
        if (opp && perpX * (ballPos.x - opp.position.x) + perpZ * (ballPos.z - opp.position.z) < 0) {
          perpX = -perpX; perpZ = -perpZ;
        }
        const dx = ahead.x * 0.35 + perpX;
        const dz = ahead.z * 0.35 + perpZ;
        const dl = Math.hypot(dx, dz) || 1;
        entity.dashDir = { x: dx / dl, z: dz / dl };
        entity.dashTimer = 0.34;
        // Ложный удар: сначала нога в замахе, затем корпус уходит в сторону рывка
        const rightX = -Math.cos(f);
        const rightZ = Math.sin(f);
        const feintSide = (dx / dl) * rightX + (dz / dl) * rightZ >= 0 ? 1 : -1;
        entity.animator.feint(feintSide, true);
        return true;
      }

      function executeTackleAttempt(tackler, carrier, type) {
        if (carrier.rouletteTimer > 0) return { attempted: false, success: false, reason: 'protected' };
        const res = tackler.tackle.tryTackle(type, {
          tacklerState: tackler.lastMoved,
          carrierState: carrier.lastMoved,
        });
        if (!res.attempted) return res;
        // Нога отбора — со стороны мяча относительно взгляда отбирающего:
        // direction +1 — правая нога, -1 — левая (аниматор из апгрейда-5)
        const ballPosNow = ballPhysics.getPosition();
        const tacklerRight = { x: -Math.cos(tackler.lastMoved.facing), z: Math.sin(tackler.lastMoved.facing) };
        const legSide = ((ballPosNow.x - tackler.lastMoved.position.x) * tacklerRight.x
          + (ballPosNow.z - tackler.lastMoved.position.z) * tacklerRight.z) >= 0 ? 1 : -1;
        if (type === 'slide') {
          tackler.dashTimer = 0.32;
          tackler.dashDir = res.dashDir;
          // Подкат: успех — быстрое скольжение и подъём, промах — рывок
          // плюс slideDownTime на земле внутри той же анимации
          const slideDuration = res.success ? 0.85 : 0.32 + CONFIG.tackle.slideDownTime;
          tackler.animator.slideTackle(legSide, slideDuration);
          if (!res.success) {
            tackler.downTimer = Math.max(tackler.downTimer, CONFIG.tackle.slideDownTime);
          }
        } else {
          tackler.animator.tackle(legSide); // отбор стоя: выпад ногой в мяч
        }
        if (res.success) {
          carrier.dribble.release();
          if (type === 'standing') {
            const vel = ballPhysics.getVelocity();
            ballPhysics.applyVelocityChange({ x: -vel.x * 0.5, y: 0, z: -vel.z * 0.5 });
            tackler.dribble.forceAcquire();
          } else {
            const vel = ballPhysics.getVelocity();
            ballPhysics.setVelocity({ x: res.pokeVelocity.x, y: vel.y, z: res.pokeVelocity.z });
            carrier.downTimer = Math.max(carrier.downTimer, CONFIG.tackle.carrierStumbleTime);
            const carrierRight = { x: -Math.cos(carrier.lastMoved.facing), z: Math.sin(carrier.lastMoved.facing) };
            const stumbleSide = (res.pokeVelocity.x * carrierRight.x + res.pokeVelocity.z * carrierRight.z) >= 0 ? 1 : -1;
            carrier.animator.stumble(stumbleSide); // носитель спотыкается от подката
          }
          incomingPass = null;
        }
        return res;
      }

      // Свободный подкат без носителя: Space без мяча всегда даёт подкат —
      // анимацию и рывок к мячу, даже если чужой носитель вне радиуса
      // разрешения отбора или его нет (мяч свободный). Кулдаун при этом
      // тратится честно (consumeSlideCooldown), промах — игрок на земле.
      function executeFreeSlide(tackler) {
        if (!tackler.tackle.consumeSlideCooldown()) {
          return { attempted: false, success: false, reason: 'cooldown' };
        }
        const ballPosNow = ballPhysics.getPosition();
        const state = tackler.lastMoved;
        const dx = ballPosNow.x - state.position.x;
        const dz = ballPosNow.z - state.position.z;
        const dist = Math.hypot(dx, dz);
        const aheadX = Math.sin(state.facing);
        const aheadZ = Math.cos(state.facing);
        const dirX = dist > 0.05 ? dx / dist : aheadX;
        const dirZ = dist > 0.05 ? dz / dist : aheadZ;
        const rightX = -Math.cos(state.facing);
        const rightZ = Math.sin(state.facing);
        const legSide = (dx * rightX + dz * rightZ) >= 0 ? 1 : -1;
        tackler.dashTimer = 0.32;
        tackler.dashDir = { x: dirX, z: dirZ };
        tackler.animator.slideTackle(legSide, 0.32 + CONFIG.tackle.slideDownTime);
        tackler.downTimer = Math.max(tackler.downTimer, CONFIG.tackle.slideDownTime);
        return { attempted: true, success: false, reason: 'free' };
      }

      // Space — удар с мячом / подкат без мяча, E — пас: оба по фронту нажатия, в ручной позе не срабатывают.
      const shootPressed = snapshot.shoot && !prevShootPressed;
      prevShootPressed = snapshot.shoot;
      const passPressed = snapshot.pass && !prevPassPressed;
      prevPassPressed = snapshot.pass;
      const passCallPressed = snapshot.passCall && !prevPassCallPressed;
      prevPassCallPressed = snapshot.passCall;

      const aimDirection = (inputMove.x !== 0 || inputMove.z !== 0)
        ? inputMove
        : { x: Math.sin(active.lastMoved.facing), z: Math.cos(active.lastMoved.facing) };

      // Space решает владение ДО удара: с мячом — только удар, без мяча —
      // только подкат (свободный мяч рядом ударом не перехватывается).
      const spaceAction = shootPressed ? resolveSpaceAction(active.dribble.hasPossession) : null;
      let shotStarted = false;
      if (spaceAction === 'shoot' && !manualPose && canActWithBall(matchState.state)) {
        shotStarted = active.shot.tryShoot(active.lastMoved, aimDirection).success;
        if (shotStarted) noteShot(active);
      }
      if (spaceAction === 'slide' && !manualPose && canActWithBall(matchState.state)) {
        const carrier = entities.find((e) => e.team !== active.team && e.dribble.hasPossession) ?? null;
        const res = carrier ? executeTackleAttempt(active, carrier, 'slide') : null;
        if (!res?.attempted) executeFreeSlide(active);
      }
      if (!shotStarted && (passPressed || passCallPressed) && !manualPose && canActWithBall(matchState.state)) {
        const passResult = active.pass.tryPass(active.lastMoved, aimDirection);
        if (passResult?.success) {
          active.holdingBall = false; // пас/бросок рукой из рук — мяч отпущен
          noteKick({ type: 'pass', byId: active.id, byTeam: active.team, toId: passResult.targetId ?? null, at: clock.elapsed });
          if (passResult.targetId) {
            incomingPass = { targetId: passResult.targetId, team: active.team, expiresAt: clock.elapsed + 2.5 };
          }
        }
      }

      // Кнопка C без мяча: попросить мяч у партнёра-владельца (апгрейд-4)
      if (passCallPressed && !active.dribble.hasPossession && canActWithBall(matchState.state)) {
        const ownerNow = entities.find((e) => e.team === active.team && e.dribble.hasPossession) ?? null;
        if (ownerNow && ownerNow !== active) {
          callForPass = { targetId: active.id, team: active.team, expiresAt: clock.elapsed + 2.5 };
        }
      }

      // Без мяча: E — отбор стоя (Space-подкат выполнен выше по spaceAction)
      if (!active.dribble.hasPossession && !manualPose && canActWithBall(matchState.state)) {
        const carrier = entities.find((e) => e.team !== active.team && e.dribble.hasPossession) ?? null;
        if (carrier && passPressed && spaceAction !== 'slide') {
          executeTackleAttempt(active, carrier, 'standing');
        }
      }

      // Атакующий ИИ неуправляемых (TASK 13): намерение из ai.update исполняет main
      for (const entity of entities) {
        if (entity === active || !entity.aiAction || !canActWithBall(matchState.state)) continue;
        const ballNow = ballPhysics.getPosition();
        if (entity.aiAction.action === 'shoot') {
          const goalX = getAttackGoalSide(entity.team) * pitch.dimensions.halfLength;
          const shotResult = entity.shot.tryShoot(entity.lastMoved, { x: goalX - ballNow.x, z: -ballNow.z });
          if (shotResult?.success) noteShot(entity);
        } else if (entity.aiAction.action === 'tackle') {
          const carrier = entities.find((e) => e.team !== entity.team && e.dribble.hasPossession) ?? null;
          if (carrier) executeTackleAttempt(entity, carrier, entity.aiAction.tackleType ?? 'standing');
        } else if (entity.aiAction.action === 'feint') {
          executeFakeShot(entity); // ложный удар ИИ (апгрейд-4)
        } else if (entity.aiAction.action === 'rainbow') {
          executeRainbow(entity);
        } else if (entity.aiAction.action === 'roulette') {
          executeRoulette(entity);
        } else if (entity.aiAction.type === 'dive') {
          // direction из goalkeeperAI — мировая сторона (знак по Z); корню нужен знак наклона
          const tiltSign = Math.sign(Math.sin(entity.group.rotation.y)) || 1;
          entity.animator.dive(entity.aiAction.direction * tiltSign);
        } else if (entity.aiAction.type === 'catch') {
          // Ловля: гасим скорость мяча и отдаём владение вратарю
          const vel = ballPhysics.getVelocity();
          ballPhysics.applyVelocityChange({ x: -vel.x * 0.85, y: -vel.y * 0.85, z: -vel.z * 0.85 });
          entity.dribble.forceAcquire();
          entity.holdingBall = true; // мяч — в руках вратаря (апгрейд-4)
        } else if (entity.aiAction.type === 'distribute') {
          const side = getAttackGoalSide(entity.team);
          if (entity.holdingBall) {
            // Бросок рукой (апгрейд-4): мяч уходит из рук в открывание партнёру
            entity.holdingBall = false;
            entity.dribble.release();
            let bestMate = null;
            let bestScore = -Infinity;
            for (const other of entities) {
              if (other.team !== entity.team || other === entity || other.role === 'gk') continue;
              let nearOppD = Infinity;
              for (const opp of entities) {
                if (opp.team === entity.team) continue;
                nearOppD = Math.min(nearOppD, Math.hypot(opp.position.x - other.position.x, opp.position.z - other.position.z));
              }
              const distMate = Math.hypot(other.position.x - ballNow.x, other.position.z - ballNow.z);
              const score = other.position.x * side * 0.6 + Math.min(nearOppD, 8) * 1.6 - distMate * 0.05;
              if (score > bestScore) { bestScore = score; bestMate = other; }
            }
            const tx = bestMate ? bestMate.position.x + bestMate.movement.state.velocity.x * 0.35 : ballNow.x + side * 18;
            const tz = bestMate ? bestMate.position.z + bestMate.movement.state.velocity.z * 0.35 : ballNow.z;
            const tdx = tx - ballNow.x;
            const tdz = tz - ballNow.z;
            const tdist = Math.hypot(tdx, tdz) || 1;
            const speed = Math.min(20, Math.max(10, 6 + tdist * 0.45));
            ballPhysics.setVelocity({ x: (tdx / tdist) * speed, y: 4.2, z: (tdz / tdist) * speed });
          } else {
            // Вынос с ноги — длинный, вперёд на свободный фланг (как прежде)
            const vel = ballPhysics.getVelocity();
            ballPhysics.setVelocity({ x: 0, y: vel.y, z: 0 });
            entity.dribble.release();
            let nearOpp = null;
            let nearDist = Infinity;
            for (const other of entities) {
              if (other.team === entity.team) continue;
              const d = Math.hypot(other.position.x - ballNow.x, other.position.z - ballNow.z);
              if (d < nearDist) { nearDist = d; nearOpp = other; }
            }
            const flank = nearOpp && ballNow.z >= nearOpp.position.z ? 1 : -1;
            ballPhysics.kick({
              direction: { x: side * 0.85, z: flank * 0.5 },
              power: 20,
              lift: 2.5,
            });
          }
        } else if (entity.aiAction.action === 'pass') {
          const mate = entities.find((other) => other.id === entity.aiAction.targetId);
          if (mate) {
            const passResult = entity.pass.tryPass(entity.lastMoved, {
              x: mate.position.x - ballNow.x,
              z: mate.position.z - ballNow.z,
            });
            if (passResult?.success) {
              noteKick({ type: 'pass', byId: entity.id, byTeam: entity.team, toId: passResult.targetId ?? null, at: clock.elapsed });
              if (passResult.targetId) {
                incomingPass = { targetId: passResult.targetId, team: entity.team, expiresAt: clock.elapsed + 2.5 };
              }
            }
          }
        }
        entity.aiAction = null;
      }
    },
  });

  match.registerSystem(ballPhysics);

  game.onUpdate = (dt, elapsed) => {
    // Пауза читается даже на паузе (иначе нельзя было бы сняться с неё) — TASK 16/18
    const snapshot = playerController.getStateSnapshot();
    const pausePressed = snapshot.pause && !prevPausePressed;
    prevPausePressed = snapshot.pause;
    if (pausePressed && !atTitle) {
      if (matchState.isPaused) matchState.resume();
      else matchState.pause();
    }

    // Esc — верхний слой первым (TASK 18): итог матча не закрывается,
    // пауза снимается, в игре Esc открывает паузу. На титульном — ничего.
    // В просмотре анимаций Esc — выход в меню.
    const escPressed = snapshot.escape && !prevEscapePressed;
    prevEscapePressed = snapshot.escape;
    if (escPressed && showcase) {
      exitShowcase();
    } else if (escPressed && !atTitle) {
      const action = resolveEscapeAction({
        finalVisible: ui.finalVisible,
        paused: matchState.isPaused,
        finished: matchState.state === MATCH_STATES.MATCH_FINISHED,
      });
      if (action === 'resume') matchState.resume();
      else if (action === 'pause') matchState.pause();
    }

    // Просмотр анимаций: свой тик только героя (матч-системы заморожены)
    if (showcase) {
      updateShowcase(dt);
    // На паузе и на титульном экране мир заморожен: ни часы, ни мяч (BallPhysics
    // — система match), ни ИИ не двигаются; рендер и камера продолжают работать.
    } else if (!matchState.isPaused && !atTitle) {
      // Часы идут, пока матч «жив» (TASK 17): Kickoff/InPlay/Goal/Restart.
      // Владение мячом копим по текущему владельцу — для финальной статистики.
      const clockRunning =
        matchState.state === MATCH_STATES.KICKOFF ||
        matchState.state === MATCH_STATES.IN_PLAY ||
        matchState.state === MATCH_STATES.GOAL ||
        matchState.state === MATCH_STATES.RESTART;
      const ownerNow = entities.find((entity) => entity.dribble.hasPossession) ?? null;
      clock.update(dt, clockRunning, ownerNow?.team ?? null);
      ui.setClock(formatClock(clock.elapsed));

      matchState.update(dt, {
        ballPosition: ballPhysics.getPosition(),
        ballSpeed: ballPhysics.getSpeed(),
        ballTouched: entities.some((entity) => entity.dribble.hasPossession),
      });

      // Время вышло — финальный свисток сразу, кроме фазы празднования гола:
      // там гол уже засчитан, дождёмся конца Goal и вместо Restart завершим матч.
      if (clock.isExpired && matchState.state !== MATCH_STATES.GOAL) {
        finishMatch();
      }

      match.update(dt, elapsed);
    }

    cameraController.update(dt, elapsed);
    ui.updateStats(game.getStats());
  };

  game.start();
  ui.hideLoader();
  ui.setStatus('TASK 19: результат матча сохраняется в localStorage (контракт для карьеры).');
  console.info(
    `[${CONFIG.app.title}] TASK 19 ready: матч ${formatClock(CONFIG.match.durationSeconds)}, игроков: ${entities.length}, мяч ${CONFIG.ball.radius} м, поле ${pitch.dimensions.length}×${pitch.dimensions.width}`,
    { dimensions: pitch.dimensions, ...game.getStats() },
  );

  // Проверка системы загрузки GLB на CC0-примерной модели (не ставится в сцену:
  // это тест загрузчика; сами футболисты сейчас — собственные модели playerModel.js).
  loadGLTFModel('./assets/models/BaseCharacter.glb')
    .then(({ scene, animations }) => {
      const prepared = prepareModelForScene(scene, { targetHeight: CONFIG.player.height });
      const names = getAnimationNames(animations);
      ui.setGLTFStatus(`GLB загружен: ${names.length} анимаций (Idle, Walk, Run …)`, true);
      console.info('[FOOTBALL SZN] GLTFLoader OK', { animations: names, scale: prepared.scale });
    })
    .catch((error) => {
      console.warn('[FOOTBALL SZN] проверка GLTFLoader не удалась', error);
      ui.setGLTFStatus('GLB: ошибка загрузки (см. консоль F12)', false);
    });

  return { game, match, cameraController, playerController, ballPhysics, ui, pitch, entities, switcher, matchState };
}

// Небольшая асинхронность, чтобы экран загрузки успел отрисоваться до старта.
requestAnimationFrame(() => {
  boot().catch((error) => {
    const ui = new MatchUI();
    ui.showError(error?.message || String(error));
    console.error('[FOOTBALL SZN] boot failed', error);
  });
});
