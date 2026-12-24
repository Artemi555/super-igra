// playerAI.js — ИИ футболиста без управления (TASK 10 база, TASK 12 движение, TASK 13 атака, TASK 14 защита).
//
// Режимы (computeMovementTarget):
//   anchor     — «домашний» якорь с командным сдвигом за мячом (блоком);
//   chase      — ближайший полевой игрок идёт к свободному мячу / мячу соперника;
//   carry      — сам ведёт мяч: движение к front-точке ворот соперника с обходом
//                ближайшего соперника; решения пас/удар — decideCarrierAction;
//   support    — партнёры носителя открываются: вперёд и в ширину от носителя
//                (по роли), уходя из-под опеки в свободную зону;
//   goalkeeper — базовая позиция вратаря (полноценный вратарь — TASK 15).
//
// Решения носителя (TASK 13): удар в радиусе shootRange от ворот; пас под
// прессингом или в прогресс партнёру с открытой линией передачи; иначе ведение.
// PlayerAI.update не дёргает решения каждый кадр: у экземпляра есть таймер
// решений (decisionInterval). Само исполнение (tryPass/tryShoot) делает main —
// здесь только намерение {action} в возвращаемом объекте.
//
// Модуль чистый: вход — состояние и контекст, выход — команда ввода как у
// PlayerController плюс mode/action. Без Three/DOM.

import { getAttackGoalSide } from './roster.js';

export const DEFAULT_AI_CONFIG = Object.freeze({
  arriveDistance: 0.35,
  sprintDistance: 6,
  ballShiftX: 0.18,
  ballShiftMaxX: 4.5,
  ballShiftZ: 0.25,
  ballShiftMaxZ: 2.5,
  chaseRadius: 9,
  chaseSprintDistance: 3.5,
  // Перехват мяча (апгрейд-2): итеративная точка встречи с учётом трения качения
  ballFriction: 0.55,
  interceptSpeed: 5.5,
  interceptMaxTime: 1.4,
  carryAdvance: 2,
  // Атакующий ИИ (TASK 13)
  shootRange: 13,
  decisionInterval: 1.2,
  pressureRadius: 3.5,
  passMinAdvance: 1.5,
  passLaneClearance: 1.6,
  passOpenness: 2.8,
  attackFrontDepth: 4,
  supportAdvance: Object.freeze({ def: 1, mid: 4, fwd: 7 }),
  supportLateral: Object.freeze([-4.5, 4.5, -2.5, 2.5]),
  // Защитный ИИ (TASK 14)
  pressRadius: 10,
  coverDepth: 3,
  defensiveDrop: 1.8,
  markRadius: 8,
  markGoalSideOffset: 1.5,
  gkStepOut: 1.5,
  gkMaxStepOut: 3,
  gkCloseRange: 12,
  gkBallZFactor: 0.55,
  gkMaxZ: 2.2,
  // Апгрейд: реакция на прессинг, финты, джокеинг
  reactionPressureRadius: 2.4,
  reactionInterval: 0.35,
  feintTriggerDistance: 2.4,
  feintLateral: 1.5,
  feintDuration: 0.35,
  feintCooldown: 2.5,
  feintChance: 0.5,
  jockeyStandOff: 1.15,
  jockeyEngageDistance: 3.5,
  lungeDistance: 2.1,
  // Апгрейд-3: намерения отборов/подкатов ИИ (исполняет TackleController в main)
  tackleRangeStanding: 1.5,
  tackleRangeSlide: 2.6,
  tackleStandingChance: 0.35,
  tackleSlideChance: 0.5,
  tackleStandingCd: 2.2,
  tackleSlideCd: 4.5,
  tackleStandingRetry: 0.7,
  tackleSlideRetry: 1.2,
  // Апгрейд-4: ложный удар, радуга, рулетка и просьба паса
  fakeShotChance: 0.45,
  fakeShotRange: 1.6,
  // Скиллы — редкая изюминка, а не дефолт: проверки покадровые, поэтому
  // номинальные шансы малы, а радиусы плотные (плейтест апгрейда-4).
  rainbowChance: 0.01,
  rainbowRange: 1.35,
  rainbowMaxSpeed: 3.5,
  rouletteChance: 0.004,
  rouletteRange: 1.6,
  skillCd: 3.5,
  tackleSlideCarrierSpeed: 3.2,
  // Апгрейд-2: роли в решениях, забегания форварда, скорость первого решения
  roleShootRangeMul: Object.freeze({ fwd: 1.3, mid: 1, def: 0.65, gk: 0.8 }),
  rolePassOpennessMul: Object.freeze({ fwd: 0.85, mid: 1, def: 1.2, gk: 1.1 }),
  shotBlockLane: 0.75,
  shotBlockMinDist: 7,
  finalThirdRange: 10,
  depthRunX: 2.2,
  depthRunZ: 2.8,
  gainDecisionDelay: 0.12,
  goalLineX: 20,
  halfLength: 20,
  halfWidth: 13,
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function mergeCfg(cfg = {}) {
  return { ...DEFAULT_AI_CONFIG, ...cfg };
}

/** Дистанция ближайшего соперника до точки (Infinity, если соперников нет). */
export function nearestOpponentDistance(point, opponents = []) {
  let best = Infinity;
  for (const opp of opponents) {
    const d = Math.hypot(point.x - opp.position.x, point.z - opp.position.z);
    if (d < best) best = d;
  }
  return best;
}

/** Ближайший соперник к точке: {opponent, distance}. */
export function nearestOpponent(point, opponents = []) {
  let best = null;
  let bestDist = Infinity;
  for (const opp of opponents) {
    const d = Math.hypot(point.x - opp.position.x, point.z - opp.position.z);
    if (d < bestDist) {
      bestDist = d;
      best = opp;
    }
  }
  return { opponent: best, distance: bestDist };
}

/** Дистанция от точки до отрезка a–b (для оценки «закрыта ли линия паса»). */
export function distanceToSegment(point, a, b) {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const lenSq = abx * abx + abz * abz;
  const t = lenSq > 1e-9
    ? clamp(((point.x - a.x) * abx + (point.z - a.z) * abz) / lenSq, 0, 1)
    : 0;
  const projX = a.x + abx * t;
  const projZ = a.z + abz * t;
  return Math.hypot(point.x - projX, point.z - projZ);
}

/**
 * Команда ввода «идти к точке»: направление к цели, спринт на длинной дистанции,
 * остановка в радиусе arriveDistance от цели (иначе игрок дёргался бы у цели).
 * @param {{position:{x:number,z:number}}} state состояние игрока (movement.state)
 * @param {{x:number,z:number}} home целевая точка
 * @param {object} [cfg] { arriveDistance, sprintDistance }
 */
export function computeHomeInput(state, home, cfg = {}) {
  const arriveDistance = cfg.arriveDistance ?? 0.35;
  const sprintDistance = cfg.sprintDistance ?? 6;
  const dx = home.x - state.position.x;
  const dz = home.z - state.position.z;
  const distance = Math.hypot(dx, dz);

  if (distance < arriveDistance || distance < 1e-6) {
    return { move: { x: 0, z: 0 }, sprint: false, distance, arrived: true };
  }
  return {
    move: { x: dx / distance, z: dz / distance },
    sprint: distance > sprintDistance,
    distance,
    arrived: false,
  };
}

/**
 * Точка перехвата мяча: итерации «куда придёт мяч с учётом трения качения
 * к моменту, когда туда добежит игрок со скоростью interceptSpeed».
 * Используется погоней за свободным мячом, прессингом и приёмом паса —
 * вместо прежнего фиксированного упреждения chaseLeadTime*vel.
 * @param {{x:number,z:number}} ballPos
 * @param {{x:number,z:number}} [ballVel]
 * @param {{x:number,z:number}} fromPos позиция перехватывающего
 * @param {object} [cfg]
 * @returns {{x:number,z:number}}
 */
export function predictBallPos(ballPos, ballVel = { x: 0, z: 0 }, fromPos, cfg = {}) {
  const c = mergeCfg(cfg);
  const vx = ballVel?.x ?? 0;
  const vz = ballVel?.z ?? 0;
  if (!fromPos || Math.hypot(vx, vz) < 0.5) return { x: ballPos.x, z: ballPos.z };
  const k = Math.max(0.05, c.ballFriction);
  const mySpeed = Math.max(1, c.interceptSpeed);
  let t = Math.hypot(ballPos.x - fromPos.x, ballPos.z - fromPos.z) / mySpeed;
  let px = ballPos.x;
  let pz = ballPos.z;
  for (let i = 0; i < 3; i++) {
    t = clamp(t, 0, c.interceptMaxTime);
    const travel = (1 - Math.exp(-k * t)) / k;
    px = ballPos.x + vx * travel;
    pz = ballPos.z + vz * travel;
    t = Math.hypot(px - fromPos.x, pz - fromPos.z) / mySpeed;
  }
  t = clamp(t, 0, c.interceptMaxTime);
  const travel = (1 - Math.exp(-k * t)) / k;
  // Кламп чуть шире поля: мяч у борта должен оставаться достижимым для
  // бегущего (его позиция клампится уже движением в прямоугольник поля).
  return {
    x: clamp(ballPos.x + vx * travel, -(c.halfLength + 0.4), c.halfLength + 0.4),
    z: clamp(ballPos.z + vz * travel, -(c.halfWidth + 0.4), c.halfWidth + 0.4),
  };
}

/**
 * Поддержка носителя (TASK 13): точка открывания — вперёд от носителя по роли
 * и в сторону по supportIndex, с уходом от ближайшего соперника в свободную зону.
 */
export function computeSupportTarget(player, carrierPos, opponents = [], supportIndex = 0, cfg = {}) {
  const c = mergeCfg(cfg);
  const attackSide = getAttackGoalSide(player.team ?? 'home');
  const roleAdvance = c.supportAdvance[player.role ?? 'mid'] ?? 4;
  const lateralPattern = c.supportLateral;
  const lateral = lateralPattern[((supportIndex % lateralPattern.length) + lateralPattern.length) % lateralPattern.length];

  const target = {
    x: carrierPos.x + attackSide * roleAdvance,
    z: carrierPos.z + lateral,
  };

  // Забегание в глубину (апгрейд-2): носитель в финальной трети — дальний
  // форвард уходит к дальней штанге вместо статичной точки открывания:
  // даёт линию передачи на гол и уводит опекуна из центра.
  const playerZ = player.position?.z ?? carrierPos.z;
  const carrierDistToGoal = Math.hypot(carrierPos.x - attackSide * c.goalLineX, carrierPos.z);
  const farSide = (player.role ?? 'mid') === 'fwd'
    && carrierDistToGoal <= c.finalThirdRange
    && ((carrierPos.z >= 0 && playerZ < carrierPos.z)
      || (carrierPos.z < 0 && playerZ > carrierPos.z));
  if (farSide) {
    target.x = attackSide * (c.goalLineX - c.depthRunX);
    target.z = carrierPos.z >= 0 ? -c.depthRunZ : c.depthRunZ;
  }

  // Свободная зона: если точка под опекой — уходим от ближайшего соперника
  const { opponent, distance } = nearestOpponent(target, opponents);
  if (opponent && distance < 2.5) {
    let awayX = target.x - opponent.position.x;
    let awayZ = target.z - opponent.position.z;
    const len = Math.hypot(awayX, awayZ);
    if (len < 1e-6) {
      awayX = attackSide;
      awayZ = 0;
    } else {
      awayX /= len;
      awayZ /= len;
    }
    target.x += awayX * 1.8;
    target.z += awayZ * 1.8;
  }

  target.x = clamp(target.x, -(c.halfLength - 1), c.halfLength - 1);
  target.z = clamp(target.z, -(c.halfWidth - 1), c.halfWidth - 1);
  return target;
}

/**
 * Решение носителя мяча (TASK 13): удар в радиусе, пас под прессингом или
 * прогрессивный пас открытому партнёру, иначе — ведение к воротам.
 * @param {{id?:string, role?:string, team?:string, position:{x:number,z:number}}} player носитель
 * @param {{position:{x:number,z:number}}} ball мяч (у носителя)
 * @param {Array} teammates своя команда, включая носителя
 * @param {Array} opponents соперники [{position}]
 * @param {object} [cfg]
 * @returns {{action:'shoot'|'pass'|'dribble', targetId?:string, reason:string,
 *   distanceToGoal:number, pressure:number}}
 */
export function decideCarrierAction(player, ball, teammates = [], opponents = [], cfg = {}) {
  const c = mergeCfg(cfg);
  const attackSide = getAttackGoalSide(player.team ?? 'home');
  const goalX = attackSide * c.goalLineX;
  const distanceToGoal = Math.hypot(ball.position.x - goalX, ball.position.z);
  const pressure = nearestOpponentDistance(ball.position, opponents);

  const role = player.role ?? 'mid';
  const shootRangeEff = c.shootRange * (c.roleShootRangeMul?.[role] ?? 1);
  // Линия удара перекрыта телом защитника — не бьём с ходу: сначала
  // сместиться/обыграть (кроме дистанции вплотную и крайнего прессинга,
  // когда медлить нельзя). Форварды бьют дальше, защитники — только близко.
  let laneBlocked = false;
  if (distanceToGoal > c.shotBlockMinDist && pressure > 1.2) {
    const goalMouth = { x: goalX, z: 0 };
    for (const opp of opponents) {
      if (distanceToSegment(opp.position, ball.position, goalMouth) < c.shotBlockLane) {
        laneBlocked = true;
        break;
      }
    }
  }
  if (!laneBlocked && distanceToGoal <= shootRangeEff && Math.abs(ball.position.z) <= 8) {
    // Ложный удар (апгрейд-4): соперник вплотную — замах и уход в рывок мимо
    // него вместо удара, защитник клюёт на замах и остаётся сзади.
    if (pressure <= c.fakeShotRange && Math.random() < c.fakeShotChance) {
      return { action: 'feint', reason: 'fake-shot', distanceToGoal, pressure };
    }
    return { action: 'shoot', reason: 'in-range', distanceToGoal, pressure };
  }

  let best = null;
  const mateStats = new Map();
  for (const mate of teammates) {
    if (mate === player || (player.id && mate.id === player.id)) continue;
    if ((mate.role ?? 'mid') === 'gk') continue; // пас вратарю своим ИИ не отдаём

    const advance = (mate.position.x - ball.position.x) * attackSide;
    const distance = Math.hypot(mate.position.x - ball.position.x, mate.position.z - ball.position.z);
    if (distance < 2.5 || distance > 17) continue;

    const openness = Math.min(nearestOpponentDistance(mate.position, opponents), 8);
    let lane = Infinity;
    for (const opp of opponents) {
      lane = Math.min(lane, distanceToSegment(opp.position, ball.position, mate.position));
    }
    lane = Math.min(lane, 8);

    if (mate.id) mateStats.set(mate.id, { advance, openness, lane, distance });
    const score = advance * 0.6 + openness * 1.1 + lane * 0.9 - distance * 0.12;
    if (!best || score > best.score) {
      best = { targetId: mate.id ?? null, advance, openness, lane, score, distance };
    }
  }

  // Просьба паса (апгрейд-4): партнёр позвал мяч (кнопка C у человека) —
  // отдаём именно ему при живой линии, без формальных причин выше.
  if (ball.call?.targetId && ball.call.team === (player.team ?? 'home')) {
    const cs = mateStats.get(ball.call.targetId);
    if (cs && cs.lane >= 0.9 && cs.openness >= 1.4 && cs.distance <= 20) {
      return {
        action: 'pass',
        targetId: ball.call.targetId,
        reason: 'call',
        distanceToGoal,
        pressure,
        advance: cs.advance,
        openness: cs.openness,
        lane: cs.lane,
      };
    }
  }

  const pressed = pressure <= c.pressureRadius;
  const opennessReq = c.passOpenness * (c.rolePassOpennessMul?.[role] ?? 1);
  if (best && best.lane >= c.passLaneClearance && best.openness >= opennessReq) {
    const excellent = best.openness >= 4.2 && best.advance >= 3.5 && best.lane >= 2;
    const progressive = best.advance >= 6 && best.lane >= 2.2;
    if (pressed || excellent || progressive) {
      return {
        action: 'pass',
        targetId: best.targetId,
        reason: pressed ? 'pressure' : 'progress',
        distanceToGoal,
        pressure,
        advance: best.advance,
        openness: best.openness,
        lane: best.lane,
      };
    }
  }

  return {
    action: 'dribble',
    reason: pressed ? 'pressed-no-option' : 'carry',
    distanceToGoal,
    pressure,
  };
}

/**
 * Целевая позиция футболиста на этот кадр: якорь, перехват, поддержка или вратарь.
 * @param {{id?:string, role?:string, team?:string, home:{x:number,z:number}, position:{x:number,z:number}}} player
 * @param {{position:{x:number,z:number}, velocity?:{x:number,z:number}, ownerTeam?:string|null, ownerId?:string|null}|null} ball
 * @param {Array} teammates футболисты своей команды (включая себя)
 * @param {Array} [opponents] соперники [{id?, role?, position}]
 * @param {object} [cfg] настройки ИИ (CONFIG.ai)
 * @param {number} [supportIndex] порядковый номер поддерживающего (для ширины открывания)
 * @returns {{target:{x:number,z:number}, mode:'anchor'|'chase'|'carry'|'support'|'goalkeeper'}}
 */
export function computeMovementTarget(player, ball = null, teammates = [], cfg = {}, opponents = [], supportIndex = 0) {
  const c = mergeCfg(cfg);
  const attackSide = getAttackGoalSide(player.team ?? 'home');
  const role = player.role ?? 'mid';

  // Вратарь: базовая позиционная игра (полноценный вратарь — TASK 15)
  if (role === 'gk') {
    const ownGoalX = -attackSide * c.goalLineX;
    let stepOut = c.gkStepOut;
    let z = 0;
    if (ball) {
      const distToGoal = Math.hypot(ball.position.x - ownGoalX, ball.position.z);
      const close = clamp(1 - distToGoal / c.gkCloseRange, 0, 1);
      stepOut += close * (c.gkMaxStepOut - c.gkStepOut);
      z = clamp(ball.position.z * c.gkBallZFactor, -c.gkMaxZ, c.gkMaxZ);
    }
    return { target: { x: ownGoalX + attackSide * stepOut, z }, mode: 'goalkeeper' };
  }

  // Якорь: домашняя позиция + командный сдвиг за мячом (блоком, ограниченно)
  const anchor = {
    x: player.home.x + (ball ? clamp(ball.position.x * c.ballShiftX, -c.ballShiftMaxX, c.ballShiftMaxX) : 0),
    z: player.home.z + (ball ? clamp(ball.position.z * c.ballShiftZ, -c.ballShiftMaxZ, c.ballShiftMaxZ) : 0),
  };

  if (!ball) {
    return { target: anchor, mode: 'anchor' };
  }

  // Сам ведёт мяч: идём к front-точке ворот соперника, обходя ближайшего соперника
  if (ball.ownerId && player.id && ball.ownerId === player.id) {
    let z = clamp(ball.position.z * 0.6, -7, 7);
    const { opponent, distance } = nearestOpponent(ball.position, opponents);
    // Уклонение — только от соперника ВПЕРЕДИ по курсу атаки: соперник за
    // спиной/ сбоку не должен уводить носителя резко вбок (иначе он врезается
    // в мяч корпусом и теряет его по диагонали).
    const oppAhead = opponent
      ? (opponent.position.x - ball.position.x) * attackSide > -1.0
      : false;
    if (opponent && oppAhead && distance < 5) {
      z += (ball.position.z >= opponent.position.z ? 1.1 : -1.1);
    }
    // Финт (апгрейд): резкий уход в сторону от соперника на время финта —
    // защитник по инерции идёт в старую сторону, носитель получает разрыв.
    if (player.feint) {
      z += player.feint.dir * (c.feintLateral ?? 1.5);
    }
    return {
      target: {
        x: attackSide * (c.goalLineX - c.attackFrontDepth),
        z: clamp(z, -(c.halfWidth - 1), c.halfWidth - 1),
      },
      mode: 'carry',
    };
  }

  // Мяч у партнёра: открываемся в поддержку (TASK 13), а не на якорь
  if (ball.ownerTeam && ball.ownerTeam === (player.team ?? 'home')) {
    return {
      target: computeSupportTarget(player, ball.position, opponents, supportIndex, c),
      mode: 'support',
    };
  }

  // Летящий пас мне (апгрейд): адресат идёт на перехват — точка встречи
  // с учётом скорости мяча, а не ждёт мяч стоя.
  if (!ball.ownerTeam && ball.incoming?.targetId && player.id
    && ball.incoming.targetId === player.id
    && ball.incoming.team === (player.team ?? 'home')) {
    return {
      target: predictBallPos(ball.position, ball.velocity, player.position, c),
      mode: 'receive',
    };
  }

  // Ранжируем полевых игроков своей команды по дистанции до мяча:
  // прессинг/перехват делает ближайший, остальные не бегут за мячом бездумно.
  const pool = (teammates?.length ? teammates : [player])
    .filter((mate) => (mate.role ?? 'mid') !== 'gk');
  if (!pool.length) return { target: anchor, mode: 'anchor' };

  const ranked = pool
    .map((mate) => ({
      mate,
      dist: Math.hypot(mate.position.x - ball.position.x, mate.position.z - ball.position.z),
      isSelf: mate === player || (player.id && mate.id === player.id),
    }))
    .sort((a, b) => a.dist - b.dist);
  const selfRank = ranked.findIndex((entry) => entry.isSelf);
  const nearestDist = ranked[0].dist;

  const predictedBall = predictBallPos(ball.position, ball.velocity, player.position, c);

  // ── Защитный ИИ (TASK 14): мяч у соперника ──
  const opponentOwns = Boolean(ball.ownerTeam) && ball.ownerTeam !== (player.team ?? 'home');
  if (opponentOwns) {
    // 1) Ближайший прессингует носителя (апгрейд — приёмы защиты):
    //    далеко — бег на перехват; вплотную — джокеинг: держит дистанцию
    //    с голевой стороны приставным шагом и не даёт обыграть себя на замахе;
    //    совсем близко — резкий выпад в мяч, когда тот открыт после касания.
    if (selfRank === 0 && nearestDist <= c.pressRadius) {
      const dCarrier = Math.hypot(player.position.x - ball.position.x, player.position.z - ball.position.z);
      if (dCarrier <= c.jockeyEngageDistance) {
        if (dCarrier <= c.lungeDistance) {
          return { target: predictedBall, mode: 'press', forceSprint: true };
        }
        return {
          target: {
            x: clamp(ball.position.x - attackSide * c.jockeyStandOff + (ball.velocity?.x ?? 0) * 0.12, -(c.halfLength - 0.5), c.halfLength - 0.5),
            z: clamp(ball.position.z + (ball.velocity?.z ?? 0) * 0.12, -(c.halfWidth - 0.5), c.halfWidth - 0.5),
          },
          mode: 'press',
          speedScale: 0.45,
        };
      }
      return { target: predictedBall, mode: 'press' };
    }
    // 2) Второй — перекрывает направление к своим воротам (cover shadow)
    if (selfRank === 1 && nearestDist <= c.pressRadius + 3) {
      return {
        target: {
          x: clamp(ball.position.x - attackSide * c.coverDepth, -(c.halfLength - 0.5), c.halfLength - 0.5),
          z: clamp(ball.position.z * 0.65, -(c.halfWidth - 0.5), c.halfWidth - 0.5),
        },
        mode: 'cover',
      };
    }
    // 3) Защитник держит ближайшего соперника с голевой стороны
    if (role === 'def') {
      const { opponent, distance } = nearestOpponent(player.position, opponents);
      if (opponent && distance <= c.markRadius) {
        return {
          target: {
            x: clamp(opponent.position.x - attackSide * c.markGoalSideOffset, -(c.halfLength - 0.5), c.halfLength - 0.5),
            z: clamp(opponent.position.z, -(c.halfWidth - 0.5), c.halfWidth - 0.5),
          },
          mode: 'mark',
        };
      }
    }
    // 4) Остальные проседают к своим воротам блоком (defensive anchor)
    return {
      target: {
        x: clamp(anchor.x - attackSide * c.defensiveDrop, -(c.halfLength - 1), c.halfLength - 1),
        z: clamp(
          player.home.z * 0.7 + clamp(ball.position.z * (c.ballShiftZ + 0.15), -c.ballShiftMaxZ, c.ballShiftMaxZ),
          -(c.halfWidth - 1), c.halfWidth - 1,
        ),
      },
      mode: 'defend',
    };
  }

  // Свободный мяч: к нему идёт только ближайший полевой игрок в радиусе
  if (selfRank === 0 && nearestDist <= c.chaseRadius) {
    return { target: predictedBall, mode: 'chase' };
  }

  return { target: anchor, mode: 'anchor' };
}

export class PlayerAI {
  /**
   * @param {{home:{x:number,z:number}, role?:string, team?:string, id?:string}} options
   * @param {object} [config] CONFIG.ai (+ goalLineX/halfLength/halfWidth из поля)
   */
  constructor({ home, role = 'mid', team = 'home', id = null } = {}, config = {}) {
    if (!home) throw new Error('PlayerAI: нужна домашняя позиция {home}');
    this._home = { x: home.x, z: home.z };
    this._role = role;
    this._team = team;
    this._id = id;
    this._cfg = mergeCfg(config);
    this._decisionTimer = 0.3; // первое решение — вскоре после получения мяча
    this._tackleStandingCd = 0;
    this._tackleSlideCd = 0;
    this._skillCd = 0;
    this._time = 0; // накопленное игровое время экземпляра (для финтов)
    this._feintUntil = 0;
    this._feintCooldownUntil = 0;
    this._feintDir = 1;
  }

  /** Домашняя позиция (копия — менять через setHome). */
  get home() {
    return { ...this._home };
  }

  get role() {
    return this._role;
  }

  get team() {
    return this._team;
  }

  setHome(home) {
    this._home = { x: home.x, z: home.z };
  }

  /**
   * Следующая команда ввода и, для носителя, возможное намерение действия.
   * @param {{position:{x:number,z:number}}} state состояние movement
   * @param {object} [context]
   * @param {{x:number,z:number}|null} [context.ballPosition] null — без мяча (только якорь)
   * @param {{x:number,z:number}} [context.ballVelocity]
   * @param {string|null} [context.ballOwnerTeam]
   * @param {string|null} [context.ballOwnerId]
   * @param {Array} [context.teammates] своя команда [{id, role, position}]
   * @param {Array} [context.opponents] соперники [{id, role, position}]
   * @param {number} [context.supportIndex] индекс поддерживающего при владении команды
   * @param {number} [context.dt] шаг времени для таймера решений
   * @returns {{move:{x:number,z:number}, sprint:boolean, distance:number, arrived:boolean,
   *   target:{x:number,z:number}, mode:string, action:object|null}}
   */
  update(state, context = {}) {
    const dt = context.dt ?? 1 / 60;
    this._time += dt;
    const ball = context.ballPosition
      ? {
          position: context.ballPosition,
          velocity: context.ballVelocity ?? { x: 0, z: 0 },
          ownerTeam: context.ballOwnerTeam ?? null,
          ownerId: context.ballOwnerId ?? null,
          incoming: context.incomingPass ?? null, // летящий пас: {targetId, team}
          call: context.callForPass ?? null, // просьба паса мне: {targetId, team}
        }
      : null;

    const feintActive = this._time < this._feintUntil;
    const descriptor = {
      id: this._id, role: this._role, team: this._team,
      home: this._home, position: state.position,
      feint: feintActive ? { dir: this._feintDir } : null,
    };

    const { target, mode, speedScale, forceSprint } = computeMovementTarget(
      descriptor,
      ball,
      context.teammates ?? [],
      this._cfg,
      context.opponents ?? [],
      context.supportIndex ?? 0,
    );

    // Решения носителя — по таймеру, не каждый кадр (TASK 13);
    // под плотным прессингом таймер ускоряется (апгрейд): реакция ~0.35 с.
    let action = null;
    if (mode === 'carry' && ball?.ownerId && this._id && ball.ownerId === this._id) {
      const oppDist = nearestOpponentDistance(ball.position, context.opponents ?? []);
      const underPressure = oppDist <= this._cfg.reactionPressureRadius;
      const timerScale = underPressure
        ? this._cfg.decisionInterval / Math.max(0.05, this._cfg.reactionInterval)
        : 1;
      this._decisionTimer -= dt * timerScale;
      if (this._decisionTimer <= 0) {
        const decision = decideCarrierAction(
          descriptor, ball, context.teammates ?? [], context.opponents ?? [], this._cfg,
        );
        this._decisionTimer = decision.action === 'dribble'
          ? this._cfg.decisionInterval * 0.5
          : this._cfg.decisionInterval;
        if (decision.action !== 'dribble') action = decision;
      }

      // Финт (апгрейд): соперник близко впереди и сбоку — резкий уход в
      // противоположную сторону; защитник по инерции идёт мимо.
      if (!feintActive && this._time >= this._feintCooldownUntil) {
        const { opponent, distance } = nearestOpponent(ball.position, context.opponents ?? []);
        const attackSide = getAttackGoalSide(this._team);
        const ahead = opponent
          ? (opponent.position.x - ball.position.x) * attackSide > -0.5
          : false;
        if (opponent && ahead && distance <= this._cfg.feintTriggerDistance
          && Math.random() < this._cfg.feintChance) {
          this._feintDir = ball.position.z >= opponent.position.z ? 1 : -1;
          this._feintUntil = this._time + this._cfg.feintDuration;
          this._feintCooldownUntil = this._time + this._cfg.feintCooldown;
        }
      }
    } else {
      this._decisionTimer = Math.min(this._decisionTimer, this._cfg.gainDecisionDelay);
    }

    // Радуга и рулетка ИИ (апгрейд-4): плотный соперник впереди на малой
    // скорости — радуга через него; на скорости с соперником рядом — рулетка
    // (разворот с мячом под защитой). Исполняет main по действию носителя.
    if (!action && mode === 'carry' && this._skillCd <= 0 && ball?.ownerId === this._id) {
      const { opponent, distance } = nearestOpponent(ball.position, context.opponents ?? []);
      const attackSide = getAttackGoalSide(this._team);
      const ahead = opponent
        ? (opponent.position.x - ball.position.x) * attackSide > -0.5
        : false;
      const mySpeed = Math.hypot(state.velocity?.x ?? 0, state.velocity?.z ?? 0);
      if (opponent && ahead && distance <= this._cfg.rainbowRange
        && mySpeed < this._cfg.rainbowMaxSpeed
        && Math.random() < this._cfg.rainbowChance) {
        action = { action: 'rainbow' };
        this._skillCd = this._cfg.skillCd;
      } else if (opponent && distance <= this._cfg.rouletteRange
        && mySpeed >= this._cfg.rainbowMaxSpeed
        && Math.random() < this._cfg.rouletteChance) {
        action = { action: 'roulette' };
        this._skillCd = this._cfg.skillCd;
      }
    }

    // Отборы и подкаты ИИ (апгрейд-3): в защитных режимах, когда мяч у
    // соперника рядом, пробуем отобрать/подкатить по ситуации и кулдауну.
    // Исполнение и проверка дистанции/шансов — TackleController в main.
    this._tackleStandingCd -= dt;
    this._tackleSlideCd -= dt;
    this._skillCd -= dt;
    if (!action && ball?.ownerTeam && ball.ownerTeam !== this._team
      && ball.ownerId && ball.ownerId !== this._id && (mode === 'press' || mode === 'defend')) {
      const distToBall = Math.hypot(
        ball.position.x - state.position.x,
        ball.position.z - state.position.z,
      );
      const carrier = (context.opponents ?? []).find((o) => o.id === ball.ownerId);
      const carrierSpeed = Math.hypot(carrier?.velocity?.x ?? 0, carrier?.velocity?.z ?? 0);
      // Бросок на попытку — раз на окно кулдауна, а не каждый кадр: при
      // неудаче короткая задержка повторного броска, иначе шанс не работает
      // и ИИ спамит отборами каждый такт в радиусе.
      if (this._tackleStandingCd <= 0 && distToBall <= this._cfg.tackleRangeStanding) {
        if (Math.random() < this._cfg.tackleStandingChance) {
          action = { action: 'tackle', tackleType: 'standing' };
          this._tackleStandingCd = this._cfg.tackleStandingCd;
        } else {
          this._tackleStandingCd = this._cfg.tackleStandingRetry;
        }
      } else if (this._tackleSlideCd <= 0 && distToBall <= this._cfg.tackleRangeSlide
        && distToBall > this._cfg.tackleRangeStanding
        && carrierSpeed > this._cfg.tackleSlideCarrierSpeed) {
        if (Math.random() < this._cfg.tackleSlideChance) {
          action = { action: 'tackle', tackleType: 'slide' };
          this._tackleSlideCd = this._cfg.tackleSlideCd;
        } else {
          this._tackleSlideCd = this._cfg.tackleSlideRetry;
        }
      }
    }

    const input = computeHomeInput(state, target, {
      ...this._cfg,
      sprintDistance: (mode === 'chase' || mode === 'press' || mode === 'receive') ? this._cfg.chaseSprintDistance : this._cfg.sprintDistance,
    });
    // Приёмы защиты (апгрейд): выпад — спринт в мяч; джокеинг — шаг вполсилы
    if (forceSprint) input.sprint = true;
    // Позвал мяч — открываюсь на скорости, чтобы линия передачи была видна
    if (ball?.call?.targetId === this._id && ball.call.team === this._team) input.sprint = true;
    if (speedScale) {
      input.move.x *= speedScale;
      input.move.z *= speedScale;
    }
    return { ...input, target, mode, action };
  }
}
