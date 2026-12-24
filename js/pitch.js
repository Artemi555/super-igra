// pitch.js — футбольное поле 5×5, ворота, окружение стадиона (TASK 02).
//
// Отдельный модуль (а не код внутри match.js), потому что поле —
// самостоятельная система: его размеры из CONFIG в TASK 06 станут
// коллайдерами Rapier для мяча/игроков, а сама сцена поля пригодится
// будущему меню. Match только добавляет результат buildPitch() в сцену.
//
// Координаты мира: X — длина поля (ворота на ±length/2), Z — ширина, Y — вверх.
// «Физическая поверхность» TASK 02 — плоскость y=0 (PitchSurface):
// мяч в TASK 06 ляжет на неё через Rapier, не проваливаясь.

import * as THREE from 'three';

/** Детерминированный генератор псевдослучайных чисел (текстуры не «перекрашиваются» при перезагрузке). */
function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvasTexture(canvas, { repeatX = 1, repeatY = 1, anisotropy = 1 } = {}) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

/** Полосатая газонная текстура в ретро-пиксельном стиле (рисуется кодом, без внешних ассетов). */
function createGrassTexture(config, anisotropy) {
  const { grassA, grassB } = config.colors;
  const stripes = config.pitch.grassStripeCount;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 668;
  const ctx = canvas.getContext('2d');

  const stripeWidth = canvas.width / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? grassA : grassB;
    ctx.fillRect(Math.floor(i * stripeWidth), 0, Math.ceil(stripeWidth), canvas.height);
  }

  // Пиксельный шум: мелкие крапинки светлее/темнее травы.
  const rng = mulberry32(20261223);
  const shades = ['rgba(0,0,0,', 'rgba(200,255,210,', 'rgba(8,48,20,'];
  for (let i = 0; i < 11000; i++) {
    const alpha = (0.04 + rng() * 0.09).toFixed(3);
    ctx.fillStyle = `${shades[Math.floor(rng() * shades.length)]}${alpha})`;
    ctx.fillRect(rng() * canvas.width, rng() * canvas.height, 2, 2);
  }

  return makeCanvasTexture(canvas, { anisotropy });
}

/** Сетка ворот: прозрачный фон + белые нити. */
function createNetTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = 'rgba(250,250,255,0.95)';
  ctx.lineWidth = 3;
  const step = 16;
  for (let i = 0; i <= canvas.width; i += step) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, canvas.height); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(canvas.width, i); ctx.stroke();
  }
  return makeCanvasTexture(canvas);
}

/** Рекламный борд с собственным текстом игры. */
function createBoardTexture({ bg, fg, text }, anisotropy) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 80;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = fg;
  ctx.fillRect(0, 0, canvas.width, 6);
  ctx.fillRect(0, canvas.height - 6, canvas.width, 6);
  ctx.font = '900 42px "Arial Black", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  return makeCanvasTexture(canvas, { anisotropy });
}

/** Пиксельная толпа на трибунах. */
function createCrowdTexture(anisotropy) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#171126';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const rng = mulberry32(777);
  const palette = ['#e8b08a', '#c68642', '#8d5524', '#ffd9b3', '#ff2e88', '#22d3ee', '#f5f2ff', '#ffd166', '#8b5cff'];
  for (let y = 6; y < canvas.height - 6; y += 9) {
    for (let x = 4; x < canvas.width - 4; x += 7) {
      if (rng() < 0.12) continue; // редкие пустые места
      ctx.fillStyle = palette[Math.floor(rng() * palette.length)];
      ctx.globalAlpha = 0.75 + rng() * 0.25;
      ctx.fillRect(x + rng() * 2, y + rng() * 2, 3, 4);
    }
  }
  ctx.globalAlpha = 1;
  return makeCanvasTexture(canvas, { repeatX: 8, repeatY: 1, anisotropy });
}

/** Цилиндрическая балка между двумя точками (каркас ворот, стойки). */
function beamBetween(a, b, radius, material, name) {
  const start = new THREE.Vector3(a.x, a.y, a.z);
  const end = new THREE.Vector3(b.x, b.y, b.z);
  const direction = end.clone().sub(start);
  const length = direction.length();
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, length, 12),
    material,
  );
  mesh.position.copy(start).add(end).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  mesh.name = name;
  mesh.castShadow = true;
  return mesh;
}

/** Одна плоская линия разметки на земле. sizeX — по X, sizeZ — по Z. */
function addGroundLine(group, material, cx, cz, sizeX, sizeZ, name, y = 0.02) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(sizeX, sizeZ), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(cx, y, cz);
  mesh.receiveShadow = true;
  mesh.name = name;
  group.add(mesh);
  return mesh;
}

/** Ворота: стойки, перекладина, каркас и сетка. Локально: линия ворот в x=0, сетка — в +X. */
function createGoal(pitchCfg, netBaseTexture, postMaterial, sideSign) {
  const { goalWidth, goalHeight, goalDepth, postRadius } = pitchCfg;
  const goal = new THREE.Group();
  goal.name = sideSign > 0 ? 'GoalRight' : 'GoalLeft';
  goal.position.x = sideSign * (pitchCfg.length / 2);
  if (sideSign < 0) goal.rotation.y = Math.PI; // развернуть глубину в −X мира

  const halfW = goalWidth / 2;
  [-halfW, halfW].forEach((z, index) => {
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(postRadius, postRadius, goalHeight, 16),
      postMaterial,
    );
    post.position.set(0, goalHeight / 2, z);
    post.castShadow = true;
    post.name = `GoalPost_${index === 0 ? 'A' : 'B'}`;
    goal.add(post);
  });

  const crossbar = new THREE.Mesh(
    new THREE.CylinderGeometry(postRadius, postRadius, goalWidth + postRadius * 2, 16),
    postMaterial,
  );
  crossbar.rotation.x = Math.PI / 2;
  crossbar.position.set(0, goalHeight, 0);
  crossbar.castShadow = true;
  crossbar.name = 'GoalCrossbar';
  goal.add(crossbar);

  // Глубина: верхние и нижние направляющие, задние стойки, нижняя задняя планка.
  [-halfW, halfW].forEach((z, index) => {
    goal.add(beamBetween(
      { x: 0, y: goalHeight, z }, { x: goalDepth, y: goalHeight, z },
      postRadius * 0.8, postMaterial, `GoalTopRail_${index}`,
    ));
    goal.add(beamBetween(
      { x: 0, y: postRadius, z }, { x: goalDepth, y: postRadius, z },
      postRadius * 0.8, postMaterial, `GoalBottomRail_${index}`,
    ));
    goal.add(beamBetween(
      { x: goalDepth, y: postRadius, z }, { x: goalDepth, y: goalHeight, z },
      postRadius * 0.8, postMaterial, `GoalBackPost_${index}`,
    ));
  });
  goal.add(beamBetween(
    { x: goalDepth, y: postRadius, z: -halfW }, { x: goalDepth, y: postRadius, z: halfW },
    postRadius * 0.8, postMaterial, 'GoalBackBottomBar',
  ));

  // Сетка: задняя стенка, две боковые и крыша. Ячейка ≈ 0.22 м.
  const addNetPanel = (width, height, position, rotation, name) => {
    const texture = netBaseTexture.clone();
    texture.repeat.set(Math.max(1, Math.round(width / 0.22)), Math.max(1, Math.round(height / 0.22)));
    texture.needsUpdate = true;
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    panel.position.set(position.x, position.y, position.z);
    panel.rotation.set(rotation.x ?? 0, rotation.y ?? 0, rotation.z ?? 0);
    panel.name = name;
    goal.add(panel);
  };
  addNetPanel(goalWidth, goalHeight,
    { x: goalDepth, y: goalHeight / 2, z: 0 }, { y: Math.PI / 2 }, 'GoalNetBack');
  [-halfW, halfW].forEach((z, index) => {
    addNetPanel(goalDepth, goalHeight,
      { x: goalDepth / 2, y: goalHeight / 2, z }, {}, `GoalNetSide_${index}`);
  });
  addNetPanel(goalWidth, goalDepth,
    { x: goalDepth / 2, y: goalHeight, z: 0 }, { x: -Math.PI / 2 }, 'GoalNetRoof');

  return goal;
}

/**
 * Сегмент рекламного борда: текстура — на внутренней грани.
 * Толщина 0.3 м — как физический кубонд борда (half 0.15): при центре
 * ±(линия + boardOffset 0.15) внутренняя грань визуала и физики совпадает
 * с линией поля, мяч отскакивает точно от видимого борда.
 */
function createBoardSegment(lengthCfg, textures, schemeIndex, darkMaterial, length) {
  const { boardHeight } = lengthCfg;
  const scheme = textures[schemeIndex % textures.length];
  const faceMaterial = new THREE.MeshStandardMaterial({ map: scheme, roughness: 0.85 });
  // Порядок материалов BoxGeometry: [+x, −x, +y, −y, +z, −z]
  const materials = [darkMaterial, darkMaterial, darkMaterial, darkMaterial, faceMaterial, faceMaterial];
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(length, boardHeight, 0.3), materials);
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Собрать поле, ворота, освещение и окружение.
 * @param {object} config CONFIG
 * @param {object} [options]
 * @param {number} [options.maxAnisotropy]
 * @returns {{group: THREE.Group, dimensions: object, goals: THREE.Group[]}}
 */
export function buildPitch(config, options = {}) {
  const pitch = config.pitch;
  const stadium = config.stadium;
  const colors = config.colors;
  const anisotropy = Math.min(8, options.maxAnisotropy ?? 1);

  const halfL = pitch.length / 2;
  const halfW = pitch.width / 2;
  const lineW = pitch.lineWidth;

  const dimensions = {
    length: pitch.length,
    width: pitch.width,
    halfLength: halfL,
    halfWidth: halfW,
    groundY: 0,
    goal: {
      width: pitch.goalWidth,
      height: pitch.goalHeight,
      depth: pitch.goalDepth,
      postRadius: pitch.postRadius,
      x: halfL,
    },
  };

  const group = new THREE.Group();
  group.name = 'Pitch';

  // ── Освещение ──────────────────────────────────────────────────────────
  const hemisphere = new THREE.HemisphereLight(0xcdd6ff, 0x20142e, 0.85);
  group.add(hemisphere);

  const keyLight = new THREE.DirectionalLight(0xfff3df, 1.7);
  keyLight.name = 'StadiumKeyLight';
  keyLight.position.set(16, 24, 10);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(config.renderer.shadowMapSize, config.renderer.shadowMapSize);
  keyLight.shadow.camera.left = -(halfL + 8);
  keyLight.shadow.camera.right = halfL + 8;
  keyLight.shadow.camera.top = halfW + 8;
  keyLight.shadow.camera.bottom = -(halfW + 8);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 70;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.03;
  group.add(keyLight, keyLight.target);

  const accentPink = new THREE.DirectionalLight(colors.neonPink, 0.32);
  accentPink.position.set(-18, 9, -14);
  group.add(accentPink);
  const accentCyan = new THREE.DirectionalLight(colors.neonCyan, 0.26);
  accentCyan.position.set(18, 9, -12);
  group.add(accentCyan);

  // ── Земля, фартук и неоновая окантовка ─────────────────────────────────
  const outerGround = new THREE.Mesh(
    new THREE.PlaneGeometry(120, 90),
    new THREE.MeshStandardMaterial({ color: colors.outerGround, roughness: 1 }),
  );
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = -0.03;
  outerGround.receiveShadow = true;
  outerGround.name = 'OuterGround';
  group.add(outerGround);

  const margin = pitch.apronMargin;
  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(pitch.length + margin * 2, pitch.width + margin * 2),
    new THREE.MeshStandardMaterial({ color: colors.apron, roughness: 1 }),
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.015;
  apron.receiveShadow = true;
  apron.name = 'PitchApron';
  group.add(apron);

  const trimMaterialPink = new THREE.MeshBasicMaterial({ color: colors.neonPink });
  const trimMaterialCyan = new THREE.MeshBasicMaterial({ color: colors.neonCyan });
  const addTrim = (x, z, sizeX, sizeZ, material, name) => {
    const trim = new THREE.Mesh(new THREE.BoxGeometry(sizeX, 0.06, sizeZ), material);
    trim.position.set(x, 0.03, z);
    trim.name = name;
    group.add(trim);
  };
  addTrim(0, halfW + margin, pitch.length + margin * 2, 0.14, trimMaterialCyan, 'NeonTrimSouth');
  addTrim(0, -(halfW + margin), pitch.length + margin * 2, 0.14, trimMaterialPink, 'NeonTrimNorth');
  addTrim(halfL + margin, 0, 0.14, pitch.width + margin * 2, trimMaterialPink, 'NeonTrimEast');
  addTrim(-(halfL + margin), 0, 0.14, pitch.width + margin * 2, trimMaterialCyan, 'NeonTrimWest');

  // ── Газон (физическая поверхность, y = 0) ──────────────────────────────
  const grassTexture = createGrassTexture(config, anisotropy);
  const pitchSurface = new THREE.Mesh(
    new THREE.PlaneGeometry(pitch.length, pitch.width),
    new THREE.MeshStandardMaterial({ map: grassTexture, roughness: 0.95 }),
  );
  pitchSurface.rotation.x = -Math.PI / 2;
  pitchSurface.receiveShadow = true;
  pitchSurface.name = 'PitchSurface';
  group.add(pitchSurface);

  // ── Разметка ───────────────────────────────────────────────────────────
  const markings = new THREE.Group();
  markings.name = 'PitchMarkings';
  group.add(markings);

  const lineMaterial = new THREE.MeshStandardMaterial({
    color: pitch.lineColor,
    roughness: 0.9,
  });

  // Границы
  addGroundLine(markings, lineMaterial, 0, halfW - lineW / 2, pitch.length, lineW, 'LineTouchlineSouth');
  addGroundLine(markings, lineMaterial, 0, -(halfW - lineW / 2), pitch.length, lineW, 'LineTouchlineNorth');
  addGroundLine(markings, lineMaterial, halfL - lineW / 2, 0, lineW, pitch.width, 'LineGoalLineRight');
  addGroundLine(markings, lineMaterial, -(halfL - lineW / 2), 0, lineW, pitch.width, 'LineGoalLineLeft');

  // Средняя линия, центр
  addGroundLine(markings, lineMaterial, 0, 0, lineW, pitch.width, 'LineHalfway');
  const centerCircle = new THREE.Mesh(
    new THREE.RingGeometry(
      pitch.centerCircleRadius - lineW / 2,
      pitch.centerCircleRadius + lineW / 2,
      72,
    ),
    lineMaterial,
  );
  centerCircle.rotation.x = -Math.PI / 2;
  centerCircle.position.y = 0.02;
  centerCircle.receiveShadow = true;
  centerCircle.name = 'LineCenterCircle';
  markings.add(centerCircle);

  const centerSpot = new THREE.Mesh(new THREE.CircleGeometry(0.22, 24), lineMaterial);
  centerSpot.rotation.x = -Math.PI / 2;
  centerSpot.position.y = 0.02;
  centerSpot.receiveShadow = true;
  centerSpot.name = 'SpotCenter';
  markings.add(centerSpot);

  // Штрафные площади, вратарские площади и точки пенальти с обеих сторон
  [1, -1].forEach((side) => {
    const suffix = side > 0 ? 'Right' : 'Left';
    const box = (depth, width, name) => {
      addGroundLine(markings, lineMaterial,
        side * (halfL - depth / 2), width / 2, depth, lineW, `${name}LineA${suffix}`);
      addGroundLine(markings, lineMaterial,
        side * (halfL - depth / 2), -width / 2, depth, lineW, `${name}LineB${suffix}`);
      addGroundLine(markings, lineMaterial,
        side * (halfL - depth), 0, lineW, width, `${name}LineFront${suffix}`);
    };
    box(pitch.penaltyBoxDepth, pitch.penaltyBoxWidth, 'PenaltyBox');
    box(pitch.goalAreaDepth, pitch.goalAreaWidth, 'GoalArea');

    const penaltySpot = new THREE.Mesh(new THREE.CircleGeometry(0.18, 20), lineMaterial);
    penaltySpot.rotation.x = -Math.PI / 2;
    penaltySpot.position.set(side * (halfL - pitch.penaltySpotDistance), 0.02, 0);
    penaltySpot.receiveShadow = true;
    penaltySpot.name = `SpotPenalty${suffix}`;
    markings.add(penaltySpot);
  });

  // Угловые дуги: локальная четверть кольца (от +X к −Z) поворачивается к нужному углу
  const cornerAngles = [
    { x: -halfL, z: halfW, rotationY: 0 },
    { x: halfL, z: halfW, rotationY: Math.PI / 2 },
    { x: halfL, z: -halfW, rotationY: Math.PI },
    { x: -halfL, z: -halfW, rotationY: (3 * Math.PI) / 2 },
  ];
  cornerAngles.forEach(({ x, z, rotationY }, index) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.02, z);
    pivot.rotation.y = rotationY;
    pivot.name = `CornerArcPivot_${index}`;
    const arc = new THREE.Mesh(
      new THREE.RingGeometry(
        pitch.cornerRadius - lineW / 2,
        pitch.cornerRadius + lineW / 2,
        24,
        1,
        0,
        Math.PI / 2,
      ),
      lineMaterial,
    );
    arc.rotation.x = -Math.PI / 2;
    arc.receiveShadow = true;
    arc.name = `LineCornerArc_${index}`;
    pivot.add(arc);
    markings.add(pivot);
  });

  // ── Ворота ─────────────────────────────────────────────────────────────
  const postMaterial = new THREE.MeshStandardMaterial({
    color: 0xf8f6ff,
    roughness: 0.35,
    metalness: 0.1,
  });
  const netTexture = createNetTexture();
  const goals = [createGoal(pitch, netTexture, postMaterial, 1),
    createGoal(pitch, netTexture, postMaterial, -1)];
  goals.forEach((goal) => group.add(goal));

  // ── Рекламные борды ────────────────────────────────────────────────────
  const boardSchemes = [
    { bg: '#120826', fg: '#ff2e88', text: 'FOOTBALL SZN' },
    { bg: '#06182b', fg: '#22d3ee', text: '5 × 5' },
    { bg: '#1c0b33', fg: '#b79bff', text: 'EST. 2026' },
  ];
  const boardTextures = boardSchemes.map((scheme) => createBoardTexture(scheme, anisotropy));
  const boardDarkMaterial = new THREE.MeshStandardMaterial({ color: 0x14102b, roughness: 0.9 });
  const boardCfg = { boardHeight: stadium.boardHeight };

  // Ряд бордов вдоль оси от `from` до `to` СПЛОШНОЙ: сегменты идут вплотную
  // без разрывов (раньше ужимались на 0.4 м — мяч визуально пролетал в дыры
  // и отскакивал от воздуха). Центр ряда — линия + boardOffset, толщина 0.3,
  // поэтому внутренняя грань ровно на линии поля.
  const addBoardRun = (axis, sign, from, to) => {
    const run = new THREE.Group();
    run.name = `Boards_${axis}${sign > 0 ? 'Positive' : 'Negative'}`;
    const offset = (axis === 'z' ? halfW : halfL) + stadium.boardOffset;
    let scheme = 0;
    for (let start = from; start < to - 1e-4; start += stadium.boardSegmentLength) {
      const actual = Math.min(stadium.boardSegmentLength, to - start);
      const center = start + actual / 2;
      const segment = createBoardSegment(boardCfg, boardTextures, scheme++, boardDarkMaterial, actual);
      segment.position.y = stadium.boardHeight / 2;
      if (axis === 'z') {
        segment.position.set(center, segment.position.y, sign * offset);
      } else {
        // Повернуть сегмент вдоль Z; текстура смотрит внутрь поля.
        segment.rotation.y = sign > 0 ? Math.PI / 2 : -Math.PI / 2;
        segment.position.set(sign * offset, segment.position.y, center);
      }
      run.add(segment);
    }
    group.add(run);
  };
  addBoardRun('z', 1, -pitch.length / 2, pitch.length / 2);
  addBoardRun('z', -1, -pitch.length / 2, pitch.length / 2);
  // Торцевые борды — отрезками от углов до штанг: проём ворот остаётся пустым
  // (борды стоят прямо по линиям, и сплошная стена перекрыла бы ворота)
  const goalHalfW = pitch.goalWidth / 2;
  for (const sign of [1, -1]) {
    addBoardRun('x', sign, -pitch.width / 2, -goalHalfW);
    addBoardRun('x', sign, goalHalfW, pitch.width / 2);
  }
  // Угловые блоки 0.3×0.3: закрывают квадрат за стыком длинного и торцевого
  // бордов — углы поля полностью закрыты, как в физике
  for (const sx of [1, -1]) {
    for (const sz of [1, -1]) {
      const corner = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, stadium.boardHeight, 0.3),
        boardDarkMaterial,
      );
      corner.name = 'BoardCorner';
      corner.position.set(
        sx * (halfL + stadium.boardOffset),
        stadium.boardHeight / 2,
        sz * (halfW + stadium.boardOffset),
      );
      corner.receiveShadow = true;
      group.add(corner);
    }
  }

  // ── Трибуны с пиксельной толпой (вдоль длинных сторон) ────────────────
  const crowdTexture = createCrowdTexture(anisotropy);
  const standMaterial = new THREE.MeshStandardMaterial({ color: 0x161126, roughness: 1 });
  [1, -1].forEach((side) => {
    const stand = new THREE.Group();
    stand.name = side > 0 ? 'StandSouth' : 'StandNorth';
    const baseZ = side * (halfW + stadium.standOffset);

    for (let tier = 0; tier < 3; tier++) {
      const step = new THREE.Mesh(
        new THREE.BoxGeometry(pitch.length + 12, 0.8 + tier * 0.8, 1.1),
        standMaterial,
      );
      step.position.set(0, (0.8 + tier * 0.8) / 2 - 0.05, baseZ + side * (1.2 + tier * 1.1));
      stand.add(step);
    }

    const crowd = new THREE.Mesh(
      new THREE.PlaneGeometry(pitch.length + 10, 2.6),
      new THREE.MeshStandardMaterial({ map: crowdTexture, roughness: 1 }),
    );
    crowd.position.set(0, 1.75, baseZ + side * 0.55);
    if (side > 0) crowd.rotation.y = Math.PI; // южная трибуна: плоскость должна смотреть на поле (−Z)
    crowd.name = 'CrowdPanel';
    stand.add(crowd);
    group.add(stand);
  });

  // ── Мачты освещения ────────────────────────────────────────────────────
  const poleMaterial = new THREE.MeshStandardMaterial({
    color: 0x2a2438,
    roughness: 0.5,
    metalness: 0.6,
  });
  const lampMaterial = new THREE.MeshBasicMaterial({ color: 0xfff6d9 });
  [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([sx, sz], index) => {
    const mast = new THREE.Group();
    mast.name = `Floodlight_${index}`;
    const mx = sx * (halfL + 3.5);
    const mz = sz * (halfW + 3.5);
    mast.position.set(mx, 0, mz);

    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.16, stadium.floodlightHeight, 12),
      poleMaterial,
    );
    pole.position.y = stadium.floodlightHeight / 2;
    pole.castShadow = true;
    mast.add(pole);

    const head = new THREE.Group();
    head.position.y = stadium.floodlightHeight + 0.3;
    const housing = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.0, 0.25), poleMaterial);
    housing.castShadow = true;
    head.add(housing);
    const lamps = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.8), lampMaterial);
    lamps.position.z = 0.14;
    head.add(lamps);
    mast.add(head);
    group.add(mast);
    head.lookAt(0, 0.8, 0); // головка светит в центр поля
  });

  return { group, dimensions, goals };
}
