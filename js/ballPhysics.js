// ballPhysics.js — физика мяча на Rapier (TASK 06).
//
// Заменяет прежний ручной интегратор (TASK 01) — точка интеграции,
// заложенная тогда, сохранена по интерфейсу: update(dt) каждый кадр,
// мяч движется независимо от игрока, без телепортаций и «приклеивания».
//
// Что внутри:
//   - мир Rapier с фиксированным шагом 1/120 c (аккумулятор из dt кадра);
//   - динамический мяч (сфера r=0.35, масса из плотности, CCD от туннелей);
//   - земля, борды по периметру, стойки/перекладина и сетки ворот —
//     коллайдеры из тех же CONFIG-размеров, что и визуал в pitch.js;
//   - кинематический игрок (капсула): бежит в мяч — мяч получает импульс
//     контактом, это основа ведения в TASK 07.
//
// API для следующих задач:
//   kick({ direction, power, lift }) — пас/удар (TASK 08/09): power/lift — это
//     желаемое изменение скорости (Δv, м/с), внутри пересчёт в импульс по массе.
//   setVelocity/getVelocity/getSpeed/getPosition, reset() для розыгрыша (TASK 16).

import * as THREE from 'three';
import RAPIER from './vendor/rapier/rapier3d-compat.module.js';

const FIXED_STEP = 1 / 120;

/** Текстура футбольного мяча: белые панели, чёрные пятиугольники, неоновый поясок. */
function createBallTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#f7f5ef';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const pentagon = (cx, cy, r, rotation) => {
    ctx.beginPath();
    for (let i = 0; i < 5; i++) {
      const a = rotation + (i * Math.PI * 2) / 5 - Math.PI / 2;
      const x = cx + r * Math.cos(a);
      const y = cy + r * Math.sin(a);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  };

  ctx.fillStyle = '#171226';
  const rows = [36, 92, 148, 204];
  rows.forEach((y, row) => {
    const offset = row % 2 === 0 ? 0 : 42;
    for (let x = offset; x < canvas.width + 40; x += 86) {
      pentagon(x, y, 21, row * 0.6);
    }
  });

  // Швы и неоновый поясок
  ctx.strokeStyle = 'rgba(23,18,38,0.35)';
  ctx.lineWidth = 2;
  for (let x = 0; x <= canvas.width; x += 86) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
  }
  ctx.fillStyle = '#ff2e88';
  ctx.fillRect(0, 122, canvas.width, 10);
  ctx.fillStyle = '#22d3ee';
  ctx.fillRect(0, 136, canvas.width, 5);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export class BallPhysics {
  /**
   * @param {THREE.Object3D} parent куда добавить меш мяча (Match.group)
   * @param {object} ballConfig CONFIG.ball
   * @param {object} pitchDimensions результат buildPitch().dimensions
   * @param {object} [options] { spawn:{x,z}, postRadius, boardOffset, boardWallHeight }
   */
  constructor(parent, ballConfig, pitchDimensions, options = {}) {
    this._parent = parent;
    this._cfg = ballConfig;
    this._dims = pitchDimensions;
    this._options = {
      spawn: { x: ballConfig.spawnX ?? 1.6, z: 0 },
      postRadius: pitchDimensions?.goal?.postRadius ?? 0.09,
      boardOffset: 0.15,
      boardWallHeight: 0.9,
      boardPhysicsHeight: 8, // апгрейд: физические стены выше визуальных бордов
      ...options,
    };

    this._rapier = null;
    this._world = null;
    this._ballBody = null;
    this._playerBodies = []; // кинематические капсулы по числу футболистов (TASK 10)
    this._accumulator = 0;
    this.mesh = null;
    this.ready = false;
  }

  /** Асинхронная инициализация Rapier (WASM compat) и всех тел. Вызывать до первого update. */
  async init() {
    if (this.ready) return this;
    await RAPIER.init();
    this._rapier = RAPIER;

    const world = new RAPIER.World({ x: 0, y: this._cfg.gravity, z: 0 });
    this._world = world;

    this._createStaticColliders();
    this._createPlayerBody(); // игрок №0 — как раньше
    this._createBall();
    this.ready = true;
    this._syncMesh();
    return this;
  }

  _fixedBody() {
    if (!this._fixedBodyRef) {
      this._fixedBodyRef = this._world.createRigidBody(
        this._rapier.RigidBodyDesc.fixed().setTranslation(0, 0, 0),
      );
    }
    return this._fixedBodyRef;
  }

  _cuboid(half, position, { friction = 1, restitution = 0.3, multiplyRestitution = false, maxRestitution = false } = {}) {
    const collider = this._rapier.ColliderDesc.cuboid(half.x, half.y, half.z)
      .setTranslation(position.x, position.y, position.z)
      .setFriction(friction)
      .setRestitution(restitution);
    // Сетка: упругость перемножается с мячом и у сетки ноль — иначе
    // среднее правило давало отскок ~30% и мяч вылетал из ворот обратно.
    const multiply = this._rapier.CoefficientCombineRule?.Multiply;
    if (multiplyRestitution && multiply !== undefined) {
      collider.setRestitutionCombineRule(multiply);
    }
    // Борды: берём максимум с упругостью мяча — среднее правило с 0.62 мяча
    // душило отскок от стенок (замер в тесте: 0.53 вместо обещанных 0.71).
    const maxRule = this._rapier.CoefficientCombineRule?.Max;
    if (maxRestitution && maxRule !== undefined) {
      collider.setRestitutionCombineRule(maxRule);
    }
    this._world.createCollider(collider, this._fixedBody());
  }

  _cylinder(halfHeight, radius, position, quaternion, { friction = 0.3, restitution = 0.7 } = {}) {
    const desc = this._rapier.ColliderDesc.cylinder(halfHeight, radius)
      .setTranslation(position.x, position.y, position.z)
      .setFriction(friction)
      .setRestitution(restitution);
    if (quaternion) desc.setRotation(quaternion);
    this._world.createCollider(desc, this._fixedBody());
  }

  _createStaticColliders() {
    const dims = this._dims;
    const halfL = dims.halfLength;
    const halfW = dims.halfWidth;
    const boardX = halfL + this._options.boardOffset;
    const boardZ = halfW + this._options.boardOffset;
    // Физические стены выше визуальных бордов (апгрейд): мяч после лобов и
    // ударов над перекладиной остаётся внутри и отскакивает обратно в игру,
    // а не улетает за стадион с телепортом на спаун.
    const physH = this._options.boardPhysicsHeight ?? 8;
    // Борды — упругие стенки по линиям поля: мяч пружинно отскакивает от них
    // (Max-правило: эффективная упругость борда 0.85), трение умеренное,
    // чтобы касательный импульс не гасил отскок и мяч не «лип» к борту.
    const boardOptions = { friction: 0.35, restitution: 0.85, maxRestitution: true };

    // Земля: верх на y=0, с запасом под вылеты мяча за борды
    this._cuboid({ x: 45, y: 0.5, z: 35 }, { x: 0, y: -0.5, z: 0 },
      { friction: 1.05, restitution: 0.5 });

    // Борды длинных сторон (физически — на всю высоту physH)
    for (const side of [1, -1]) {
      this._cuboid(
        { x: boardX + 0.15, y: physH / 2, z: 0.15 },
        { x: 0, y: physH / 2, z: side * boardZ },
        boardOptions,
      );
    }

    // Торцы: сегменты от ворот (проём ±goalWidth/2) до углов + пробка за воротами
    const goalHalfW = dims.goal.width / 2;
    const segmentLength = boardZ - goalHalfW;
    for (const sx of [1, -1]) {
      for (const sz of [1, -1]) {
        this._cuboid(
          { x: 0.15, y: physH / 2, z: segmentLength / 2 },
          { x: sx * boardX, y: physH / 2, z: sz * (goalHalfW + segmentLength / 2) },
          boardOptions,
        );
      }
      // Пробка за створами: мяч над перекладиной упирается в стенку ЗА сеткой
      // и падает обратно (в сетку или в игру), а не улетает за стадион.
      // Стоит за линией ворот на глубине сетки, а не на самой линии.
      this._cuboid(
        { x: 0.15, y: physH / 2, z: goalHalfW + 1 },
        { x: sx * (dims.halfLength + dims.goal.depth + 0.35), y: physH / 2, z: 0 },
        boardOptions,
      );
    }

    this._createGoalColliders(1);
    this._createGoalColliders(-1);
  }

  _createGoalColliders(side) {
    const dims = this._dims;
    const goal = dims.goal;
    const lineX = side * dims.halfLength;
    const r = this._options.postRadius;
    const halfW = goal.width / 2;
    const postOptions = { friction: 0.3, restitution: 0.75 };
    const netOptions = { friction: 1.6, restitution: 0, multiplyRestitution: true };
    const crossbarQuat = {
      x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2, // ось цилиндра Y -> Z
    };

    // Стойки и перекладина
    for (const sz of [1, -1]) {
      this._cylinder(goal.height / 2, r,
        { x: lineX, y: goal.height / 2, z: sz * halfW }, null, postOptions);
      this._cylinder(goal.height / 2, r * 0.8,
        { x: lineX + side * goal.depth, y: goal.height / 2, z: sz * halfW }, null, postOptions);
    }
    this._cylinder(goal.width / 2, r,
      { x: lineX, y: goal.height, z: 0 }, crossbarQuat, postOptions);

    // Сетка: задняя стенка и бока во всю физическую высоту забора (апгрейд) —
    // мяч, перелетевший перекладину, падает внутрь сетки и остаётся в игре.
    // Крыши нет намеренно: на плоской крыше мяч мог бы зависнуть.
    const netH = this._options.boardPhysicsHeight ?? 8;
    this._cuboid({ x: 0.06, y: netH / 2, z: halfW },
      { x: lineX + side * goal.depth, y: netH / 2, z: 0 }, netOptions);
    for (const sz of [1, -1]) {
      this._cuboid({ x: goal.depth / 2, y: netH / 2, z: 0.06 },
        { x: lineX + side * goal.depth / 2, y: netH / 2, z: sz * halfW }, netOptions);
    }
  }

  _createPlayerBody() {
    // Тело создаётся ПОД землёй: ещё не расставленные капсулы (позиция по
    // умолчанию (0,0)) не должны касаться мяча на спауне в центре — иначе
    // Rapier взрывает мяч из глубокого перекрытия на первом шаге.
    const body = this._world.createRigidBody(
      this._rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -5, 0),
    );
    const collider = this._rapier.ColliderDesc.capsule(0.52, 0.34)
      .setTranslation(0, 0.88, 0)
      .setFriction(0.9)
      .setRestitution(0.2);
    this._world.createCollider(collider, body);
    this._playerBodies.push(body);
    return body;
  }

  /** Довести число капсул игроков до count (лениво, при первом setPlayerPose). */
  ensurePlayerBodies(count) {
    while (this._playerBodies.length < count) this._createPlayerBody();
  }

  _createBall() {
    const cfg = this._cfg;
    const spawn = this._options.spawn;
    const body = this._world.createRigidBody(
      this._rapier.RigidBodyDesc.dynamic()
        .setTranslation(spawn.x, cfg.radius, spawn.z)
        .setLinearDamping(cfg.linearDamping)
        .setAngularDamping(cfg.angularDamping)
        .setCcdEnabled(true)
        .setCanSleep(true),
    );
    const collider = this._rapier.ColliderDesc.ball(cfg.radius)
      .setDensity(cfg.density)
      .setFriction(cfg.friction)
      .setRestitution(cfg.restitution);
    this._world.createCollider(collider, body);
    this._ballBody = body;

    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(cfg.radius, 36, 26),
      new THREE.MeshStandardMaterial({ map: createBallTexture(), roughness: 0.55 }),
    );
    mesh.castShadow = true;
    mesh.name = 'Ball';
    this._parent.add(mesh);
    this.mesh = mesh;
  }

  /**
   * Поза кинематического игрока для контакта с мячом. Звать до update() каждый кадр.
   * @param {number} [index=0] номер футболиста (TASK 10: капсула у каждого своя)
   */
  setPlayerPose(x, z, index = 0) {
    if (!this.ready) return;
    this.ensurePlayerBodies(index + 1);
    this._playerBodies[index].setNextKinematicTranslation({ x, y: 0, z });
  }

  /**
   * Убрать капсулу игрока под поле (режим просмотра анимаций: невидимые
   * футболисты не должны толкать мяч). Возврат — обычным setPlayerPose.
   */
  hidePlayerPawn(index = 0) {
    if (!this.ready) return;
    this.ensurePlayerBodies(index + 1);
    this._playerBodies[index].setNextKinematicTranslation({ x: 0, y: -10, z: 0 });
  }

  update(dt) {
    if (!this.ready || !(dt > 0)) return;

    this._accumulator += dt;
    let steps = 0;
    while (this._accumulator >= FIXED_STEP && steps < 8) {
      this._world.timestep = FIXED_STEP;
      this._world.step();
      this._accumulator -= FIXED_STEP;
      steps += 1;
    }
    if (steps >= 8) this._accumulator = 0; // защита от спиральной перегрузки при лагах

    this._applyRollingResistance(dt);
    this._applyAirDragMagnus(dt);
    this._applyNetCatch(dt);
    this._syncMesh();
    this._checkDeadBall(dt);
    this._checkEscaped();
  }

  // Качение по траве (физика v2): постоянное замедление μ (м/с²), а не
  // экспоненциальное скольжение — мяч честно останавливается на дистанции
  // v²/(2μ) и не катится через полполя. Только у земли, только горизонталь.
  _applyRollingResistance(dt) {
    const cfg = this._cfg;
    const decel = cfg.rollingDecel ?? 0;
    if (!(decel > 0)) return;
    const pos = this._ballBody.translation();
    if (pos.y > cfg.radius + 0.04) return;
    const vel = this._ballBody.linvel();
    const speedH = Math.hypot(vel.x, vel.z);
    const ang = this._ballBody.angvel();
    if (speedH > 1e-6) {
      const newSpeed = Math.max(0, speedH - decel * dt);
      const scale = newSpeed / speedH;
      this._ballBody.setLinvel({ x: vel.x * scale, y: vel.y, z: vel.z * scale }, true);
      // Угловую скорость качения гасим тем же масштабом, что и линейную:
      // иначе мяч остаётся в проскальзывании и трение земли съедает скорость
      // в разы сильнее замедления качения (замер: 12 м/с² вместо 2.4)
      const spinScale = Math.max(scale, Math.exp(-2 * dt));
      this._ballBody.setAngvel({
        x: ang.x * spinScale,
        y: ang.y * Math.exp(-2 * dt),
        z: ang.z * spinScale,
      }, true);
    } else {
      const f = Math.exp(-4 * dt);
      this._ballBody.setAngvel({ x: ang.x * f, y: ang.y * f, z: ang.z * f }, true);
    }
  }

  // Воздух и закрутка (физика v2): квадратичное сопротивление a = -k·|v|·v
  // (дальние удары/пасы «умирают» естественно) и эффект Магнуса от угловой
  // скорости вокруг вертикали: a = magnus · (ω × v) — мяч с curl загибается.
  _applyAirDragMagnus(dt) {
    const cfg = this._cfg;
    const k = cfg.airDrag ?? 0;
    const magnus = cfg.magnus ?? 0;
    if (!(k > 0) && !(magnus > 0)) return;
    const vel = this._ballBody.linvel();
    const speed = Math.hypot(vel.x, vel.y, vel.z);
    if (speed < 1e-6) return;
    let { x, y, z } = vel;
    if (k > 0) {
      const f = Math.max(0, 1 - k * speed * dt);
      x *= f; y *= f; z *= f;
    }
    if (magnus > 0) {
      const ang = this._ballBody.angvel();
      // (ω × v) для ω=(wx,wy,wz): боковое ускорение в горизонтальной плоскости
      const ax = magnus * (ang.y * vel.z - ang.z * vel.y);
      const az = magnus * (ang.x * vel.y - ang.y * vel.x);
      x += ax * dt;
      z += az * dt;
    }
    this._ballBody.setLinvel({ x, y, z }, true);
  }

  // Сетка ловит мяч: внутри объёма ворот сильно гасим скорость, чтобы
  // мяч оставался в сетке, а не выкатывался обратно от случайных отскоков.
  _applyNetCatch(dt) {
    const goal = this._dims.goal;
    if (!goal) return;
    const pos = this._ballBody.translation();
    const along = Math.abs(pos.x);
    const inGoal = along > this._dims.halfLength
      && along < this._dims.halfLength + goal.depth
      && Math.abs(pos.z) < goal.width / 2
      && pos.y < goal.height + 2; // мяч над перекладиной падает в сетку — тоже гасим
    if (!inGoal) return;
    const factor = Math.exp(-7 * dt);
    const vel = this._ballBody.linvel();
    this._ballBody.setLinvel({ x: vel.x * factor, y: vel.y * factor, z: vel.z * factor }, true);
    const ang = this._ballBody.angvel();
    this._ballBody.setAngvel({ x: ang.x * factor, y: ang.y * factor, z: ang.z * factor }, true);
  }

  _syncMesh() {
    if (!this.mesh || !this._ballBody) return;
    const t = this._ballBody.translation();
    const q = this._ballBody.rotation();
    this.mesh.position.set(t.x, t.y, t.z);
    this.mesh.quaternion.set(q.x, q.y, q.z, q.w);
  }

  // Мёртвый мяч за линией ворот вне сетки (апгрейд): если мяч замер там, куда
  // игроки не достают (полоса за воротами), через 2,5 с кладём его в ближайший
  // угол поля — как розыгрыш углового, без телепорта в центр.
  _checkDeadBall(dt) {
    const pos = this._ballBody.translation();
    const goal = this._dims.goal;
    const inNetBox = Math.abs(pos.x) > this._dims.halfLength
      && Math.abs(pos.x) < this._dims.halfLength + goal.depth + 0.3
      && Math.abs(pos.z) < goal.width / 2 + 0.3;
    const behindLine = Math.abs(pos.x) > this._dims.halfLength + 0.35 && !inNetBox;
    // Угловой карман за боковым бортом: мяч там недостижим (позиции игроков
    // клампятся в прямоугольник поля), поэтому это тоже мёртвый мяч.
    const outsideSide = Math.abs(pos.z) > this._dims.halfWidth + 0.35;
    if ((behindLine || outsideSide) && this.getSpeed() < 0.6 && pos.y < 1) {
      this._deadBallTimer = (this._deadBallTimer ?? 0) + dt;
      if (this._deadBallTimer > 2.5) {
        this._deadBallTimer = 0;
        const sx = Math.sign(pos.x) || 1;
        const sz = Math.sign(pos.z) || 1;
        this.reset({
          x: sx * (this._dims.halfLength - 1.6),
          y: this._cfg.radius,
          z: sz * (this._dims.halfWidth - 1.6),
        });
      }
    } else {
      this._deadBallTimer = 0;
    }
  }

  // Предохранитель до TASK 16 (состояния матча/возобновление): если мяч как-то
  // улетел совсем за стадион, возвращаем его в ближайший угол (как мёртвый
  // мяч), а не на спаун в центр сквозь эпизод.
  _checkEscaped() {
    const p = this._ballBody.translation();
    // Порог — сразу за бортами: всё, что остановилось у бортов/за линией,
    // раньше перехватывает _checkDeadBall (тот же возврат в угол).
    if (Math.abs(p.x) > 30 || Math.abs(p.z) > 22 || p.y < -2 || p.y > 40) {
      console.warn('[BallPhysics] мяч вне стадиона, возврат в угол', p);
      const sx = Math.sign(p.x) || 1;
      const sz = Math.sign(p.z) || 1;
      this.reset({
        x: sx * (this._dims.halfLength - 1.6),
        y: this._cfg.radius,
        z: sz * (this._dims.halfWidth - 1.6),
      });
    }
  }

  getPosition() {
    if (!this._ballBody) {
      const { x, z } = this._options.spawn;
      return { x, y: this._cfg.radius, z };
    }
    return { ...this._ballBody.translation() };
  }

  getVelocity() {
    if (!this._ballBody) return { x: 0, y: 0, z: 0 };
    return { ...this._ballBody.linvel() };
  }

  getSpeed() {
    const v = this.getVelocity();
    return Math.hypot(v.x, v.y, v.z);
  }

  getMass() {
    return this._ballBody?.mass() ?? 0;
  }

  /** Изменить скорость мяча на Δv (м/с) импульсом через массу. База касаний ведения. */
  applyVelocityChange(deltaV) {
    if (!this._ballBody) return;
    const mass = this._ballBody.mass();
    this.applyImpulse({
      x: (deltaV.x ?? 0) * mass,
      y: (deltaV.y ?? 0) * mass,
      z: (deltaV.z ?? 0) * mass,
    });
  }

  /** Сырой импульс (кг·м/с). Для геймплея удобнее kick() с Δv. */
  applyImpulse(impulse) {
    this._ballBody?.applyImpulse(
      { x: impulse.x ?? 0, y: impulse.y ?? 0, z: impulse.z ?? 0 },
      true,
    );
  }

  /**
   * Добавить мячу угловую скорость (закрутку): curl — вращение вокруг Y, рад/с.
   * Вместе с эффектом Магнуса мяч загибается в полёте.
   */
  applySpin(spin) {
    if (!this._ballBody) return;
    const ang = this._ballBody.angvel();
    this._ballBody.setAngvel({
      x: ang.x + (spin.x ?? 0),
      y: ang.y + (spin.y ?? 0),
      z: ang.z + (spin.z ?? 0),
    }, true);
  }

  /**
   * Удар/пас: направление по XZ + желаемое Δv (power, м/с), подъём (lift, м/с)
   * и закрутка curl (рад/с вокруг Y — кривизна полёта по Магнусу).
   * Импульс считается через массу тела Rapier.
   */
  kick({ direction = { x: 1, z: 0 }, power = 10, lift = 0, curl = 0 } = {}) {
    if (!this._ballBody) return;
    const len = Math.hypot(direction.x, direction.z);
    const dx = len > 1e-6 ? direction.x / len : 1;
    const dz = len > 1e-6 ? direction.z / len : 0;
    const mass = this._ballBody.mass();
    this.applyImpulse({ x: dx * power * mass, y: lift * mass, z: dz * power * mass });
    if (curl) this.applySpin({ y: curl });
  }

  setVelocity(velocity) {
    this._ballBody?.setLinvel(
      { x: velocity.x ?? 0, y: velocity.y ?? 0, z: velocity.z ?? 0 },
      true,
    );
  }

  /**
   * Скорость приклеенного мяча (ведение v5): линейная — заданная контроллером
   * (скорость носителя + коррекция к точке), угловая — качение по ней
   * (ω = (up × v) / r). Позицию не трогаем: телепорт тела солвер отвечает
   * всплесками скорости на контактах. Звать каждый кадр владения до update(dt).
   */
  setGlueVelocity(vx, vz) {
    const body = this._ballBody;
    if (!body) return;
    body.setLinvel({ x: vx, y: 0, z: vz }, true);
    const r = this._cfg.radius || 0.26;
    body.setAngvel({ x: vz / r, y: 0, z: -vx / r }, true);
  }

  /** Поставить мяч на точку с нулевой скоростью (розыгрыш, тесты, предохранитель). */
  reset(position, velocity = { x: 0, y: 0, z: 0 }) {
    if (!this._ballBody) return;
    const spawn = this._options.spawn;
    this._ballBody.setTranslation({
      x: position?.x ?? spawn.x,
      y: position?.y ?? this._cfg.radius,
      z: position?.z ?? spawn.z,
    });
    this._ballBody.setRotation({ x: 0, y: 0, z: 0, w: 1 });
    this._ballBody.setLinvel(velocity, true);
    this._ballBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this._ballBody.wakeUp();
    this._accumulator = 0;
    this._deadBallTimer = 0;
    this._syncMesh();
  }

  dispose() {
    if (this.mesh) {
      this._parent.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh.material.map?.dispose();
      this.mesh.material.dispose();
      this.mesh = null;
    }
    this._world?.free();
    this._world = null;
    this.ready = false;
  }
}
