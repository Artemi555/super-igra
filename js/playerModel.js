// playerModel.js — собственная low-poly модель футболиста (TASK 03).
//
// Создана кодом по принципу «Создать или подключить» из GAMEPLAN:
//   - выразительные пропорции в духе ретро-3D (чуть крупная голова),
//   - футбольная форма: футболка с рукавами и номером на спине,
//     шорты, гетры, бутсы с подошвой;
//   - НИ ОДНОГО куба: только капсулы, сферы и цилиндры со сглаженным
//     low-poly сечением и плоским шейдингом — как финальные ассеты BallSZN-стиля.
//
// Вся «скелетная» структура — группы-пивоты с именами joints:
// в TASK 04 animationController будет вращать их для Idle/Run/Sprint,
// а тот же билдер в TASK 11 создаст остальных 9 полевых игроков
// с другими цветами формы, тоном кожи, причёской и номером.
//
// Направление взгляда модели: +Z (лицо и носки бутс смотрят в +Z).

import * as THREE from 'three';

// Высота базовой модели по bounding box (Box3 консервативно расширяет
// повёрнутую сферу причёски, поэтому визуальная высота чуть меньше — ~1,88 м).
// Масштаб в createFootballerModel считается от неё, чтобы bbox = appearance.height.
const BASE_HEIGHT = 1.94;

function std(color, { roughness = 0.85, flatShading = true } = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness, flatShading });
}

function mesh(geometry, material, name, position = { x: 0, y: 0, z: 0 }) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(position.x, position.y, position.z);
  m.castShadow = true;
  m.name = name;
  return m;
}

/** Текстура с номером игрока для спины футболки (прозрачный цилиндр-сегмент). */
function createNumberTexture(number, accent) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  ctx.font = '900 150px "Arial Black", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 14;
  ctx.strokeStyle = 'rgba(10,6,20,0.9)';
  ctx.strokeText(String(number), 128, 134);
  ctx.fillStyle = accent;
  ctx.fillText(String(number), 128, 134);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Надпись-спонсор на груди. */
function createSponsorTexture(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 96);
  ctx.font = '900 54px "Arial Black", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(10,6,20,0.85)';
  ctx.strokeText(text, 128, 50);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, 128, 50);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Бутс: округлый нос (сфера), подошва-эллипс и акцентное кольцо. Без кубов. */
function createBoot(materials, sideName) {
  const boot = new THREE.Group();
  boot.name = `Boot_${sideName}`;

  const body = mesh(new THREE.SphereGeometry(0.095, 18, 14), materials.boots, `BootBody_${sideName}`,
    { x: 0, y: -0.02, z: 0.055 });
  body.scale.set(0.78, 0.62, 1.85);
  boot.add(body);

  const sole = mesh(new THREE.CylinderGeometry(0.092, 0.092, 0.035, 20), materials.sole, `BootSole_${sideName}`,
    { x: 0, y: -0.058, z: 0.05 });
  sole.scale.set(0.85, 1, 2.0);
  boot.add(sole);

  const collar = mesh(new THREE.TorusGeometry(0.068, 0.016, 10, 20), materials.accent, `BootCollar_${sideName}`,
    { x: 0, y: 0.045, z: 0 });
  collar.rotation.x = Math.PI / 2;
  boot.add(collar);

  return boot;
}

/** Рука: рукав футболки, плечо, предплечье и кисть. Возвращает пивоты для TASK 04. */
function createArm(materials, side /* 'L' | 'R' */) {
  const sideSign = side === 'L' ? 1 : -1;

  const shoulder = new THREE.Group();
  shoulder.name = `Shoulder_${side}`;
  shoulder.position.set(sideSign * 0.215, 0.44, 0);

  const sleeveBall = mesh(new THREE.SphereGeometry(0.078, 14, 10), materials.shirt, `Sleeve_${side}`);
  sleeveBall.scale.set(1, 0.9, 1);
  shoulder.add(sleeveBall);

  const sleeve = mesh(new THREE.CylinderGeometry(0.072, 0.066, 0.14, 14), materials.shirt, `SleeveTube_${side}`,
    { x: 0, y: -0.07, z: 0 });
  shoulder.add(sleeve);

  const upperArm = mesh(new THREE.CapsuleGeometry(0.056, 0.18, 4, 12), materials.skin, `UpperArm_${side}`,
    { x: 0, y: -0.18, z: 0 });
  shoulder.add(upperArm);

  const elbow = new THREE.Group();
  elbow.name = `Elbow_${side}`;
  elbow.position.y = -0.3;
  shoulder.add(elbow);

  const forearm = mesh(new THREE.CapsuleGeometry(0.048, 0.17, 4, 12), materials.skin, `Forearm_${side}`,
    { x: 0, y: -0.14, z: 0 });
  elbow.add(forearm);

  const hand = mesh(new THREE.SphereGeometry(0.058, 14, 10), materials.skin, `Hand_${side}`,
    { x: 0, y: -0.3, z: 0 });
  hand.scale.set(0.82, 1.05, 0.92);
  elbow.add(hand);

  return { shoulder, elbow };
}

/** Нога: шорты, бедро, гетры, бутс. Возвращает пивоты для TASK 04. */
function createLeg(materials, side /* 'L' | 'R' */) {
  const sideSign = side === 'L' ? 1 : -1;

  const hip = new THREE.Group();
  hip.name = `Hip_${side}`;
  hip.position.set(sideSign * 0.105, -0.03, 0);

  const shortsLeg = mesh(new THREE.CylinderGeometry(0.094, 0.088, 0.2, 14), materials.shorts, `ShortsLeg_${side}`,
    { x: 0, y: -0.09, z: 0 });
  hip.add(shortsLeg);

  const thigh = mesh(new THREE.CapsuleGeometry(0.067, 0.24, 4, 12), materials.skin, `Thigh_${side}`,
    { x: 0, y: -0.24, z: 0 });
  hip.add(thigh);

  const knee = new THREE.Group();
  knee.name = `Knee_${side}`;
  knee.position.y = -0.46;
  hip.add(knee);

  const sockTop = mesh(new THREE.CylinderGeometry(0.062, 0.06, 0.06, 14), materials.skin, `ShinSkin_${side}`,
    { x: 0, y: -0.02, z: 0 });
  knee.add(sockTop);

  const sock = mesh(new THREE.CylinderGeometry(0.06, 0.052, 0.34, 14), materials.socks, `Sock_${side}`,
    { x: 0, y: -0.21, z: 0 });
  knee.add(sock);

  const sockStripe = mesh(new THREE.TorusGeometry(0.06, 0.013, 8, 18), materials.accent, `SockStripe_${side}`,
    { x: 0, y: -0.08, z: 0 });
  sockStripe.rotation.x = Math.PI / 2;
  knee.add(sockStripe);

  const ankle = new THREE.Group();
  ankle.name = `Ankle_${side}`;
  ankle.position.y = -0.42;
  knee.add(ankle);

  ankle.add(createBoot(materials, side));

  return { hip, knee, ankle };
}

/**
 * Создать футболиста.
 * @param {object} appearance Внешность из CONFIG.player (или свои значения для других игроков)
 * @param {string} [appearance.name] имя корня модели (для сцены/отладки)
 * @returns {{group: THREE.Group, joints: object, height: number}}
 */
export function createFootballerModel(appearance = {}) {
  const kit = appearance.kit ?? {};
  const materials = {
    shirt: std(kit.shirt ?? '#ff2e88'),
    shorts: std(kit.shorts ?? '#f5f2ff'),
    socks: std(kit.socks ?? '#ff2e88'),
    accent: std(kit.shirtAccent ?? '#22d3ee', { roughness: 0.6 }),
    skin: std(appearance.skin ?? '#e8b08a', { roughness: 0.7 }),
    hair: std(appearance.hair ?? '#2b1c12', { roughness: 0.95 }),
    boots: std(appearance.boots ?? '#191324', { roughness: 0.55 }),
    sole: std('#f5f2ff', { roughness: 0.7 }),
    dark: std('#191320', { roughness: 0.6 }),
  };

  const root = new THREE.Group();
  root.name = `Footballer_${appearance.name ?? 'Player'}`;

  // ── Таз и торс ─────────────────────────────────────────────────────────
  const hips = new THREE.Group();
  hips.name = 'Hips';
  hips.position.y = 0.99;
  root.add(hips);

  const pelvis = mesh(new THREE.CylinderGeometry(0.163, 0.185, 0.27, 18), materials.shorts, 'ShortsPelvis',
    { x: 0, y: 0.03, z: 0 });
  pelvis.scale.set(1, 1, 0.82);
  hips.add(pelvis);

  const torso = new THREE.Group();
  torso.name = 'Torso';
  torso.position.y = 0.1;
  hips.add(torso);

  const chest = mesh(new THREE.CylinderGeometry(0.176, 0.152, 0.52, 18), materials.shirt, 'JerseyTorso',
    { x: 0, y: 0.27, z: 0 });
  chest.scale.set(1.12, 1, 0.82);
  torso.add(chest);

  const shoulderBar = mesh(new THREE.SphereGeometry(0.17, 18, 12), materials.shirt, 'JerseyShoulders',
    { x: 0, y: 0.495, z: 0 });
  shoulderBar.scale.set(1.28, 0.55, 0.85);
  torso.add(shoulderBar);

  // Номер на спине: сегмент цилиндра вокруг спины (θ=π — это −Z)
  const numberTexture = createNumberTexture(appearance.number ?? 10, kit.shirtAccent ?? '#22d3ee');
  const numberMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.185, 0.178, 0.3, 16, 1, true, Math.PI - 0.5, 1.0),
    new THREE.MeshStandardMaterial({
      map: numberTexture, transparent: true, roughness: 0.85,
      polygonOffset: true, polygonOffsetFactor: -1,
    }),
  );
  numberMesh.position.y = 0.3;
  numberMesh.scale.set(1.12, 1, 0.82);
  numberMesh.name = 'JerseyNumber';
  torso.add(numberMesh);

  // Спонсор на груди
  const sponsor = new THREE.Mesh(
    new THREE.PlaneGeometry(0.21, 0.08),
    new THREE.MeshStandardMaterial({
      map: createSponsorTexture('SZN'), transparent: true, roughness: 0.85,
      polygonOffset: true, polygonOffsetFactor: -1,
    }),
  );
  sponsor.position.set(0, 0.37, 0.152);
  sponsor.name = 'JerseySponsor';
  torso.add(sponsor);

  // ── Шея и голова ───────────────────────────────────────────────────────
  const neck = new THREE.Group();
  neck.name = 'Neck';
  neck.position.y = 0.54;
  torso.add(neck);

  const neckMesh = mesh(new THREE.CylinderGeometry(0.055, 0.062, 0.12, 12), materials.skin, 'NeckMesh',
    { x: 0, y: 0.03, z: 0 });
  neck.add(neckMesh);

  const head = new THREE.Group();
  head.name = 'Head';
  head.position.y = 0.06;
  neck.add(head);

  const headMesh = mesh(new THREE.SphereGeometry(0.155, 22, 16), materials.skin, 'HeadMesh',
    { x: 0, y: 0.02, z: 0 });
  headMesh.scale.set(0.92, 1.08, 0.98);
  head.add(headMesh);

  // Причёска: верхняя полусфера, завалена назад
  const hair = mesh(
    new THREE.SphereGeometry(0.163, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.55),
    materials.hair, 'Hair', { x: 0, y: 0.032, z: -0.012 },
  );
  hair.scale.set(0.95, 1.05, 1.0);
  hair.rotation.x = -0.38;
  head.add(hair);

  // Лицо: глаза, нос, улыбка, уши (видно на крупном плане TASK 03)
  [-1, 1].forEach((sign, index) => {
    const eye = mesh(new THREE.SphereGeometry(0.016, 10, 8), materials.dark, `Eye_${index}`,
      { x: sign * 0.055, y: 0.035, z: 0.138 });
    eye.scale.set(1, 1.25, 0.55);
    head.add(eye);

    const ear = mesh(new THREE.SphereGeometry(0.032, 10, 8), materials.skin, `Ear_${index}`,
      { x: sign * 0.142, y: 0.02, z: 0 });
    ear.scale.set(0.5, 1, 0.7);
    head.add(ear);
  });

  const nose = mesh(new THREE.SphereGeometry(0.021, 10, 8), materials.skin, 'Nose',
    { x: 0, y: 0.005, z: 0.152 });
  nose.scale.set(0.8, 0.9, 0.7);
  head.add(nose);

  const mouth = new THREE.Mesh(
    new THREE.TorusGeometry(0.034, 0.0075, 8, 18, Math.PI),
    materials.dark,
  );
  mouth.position.set(0, -0.038, 0.14);
  mouth.rotation.set(-0.25, 0, Math.PI); // дуга вниз = улыбка
  mouth.castShadow = true;
  mouth.name = 'Mouth';
  head.add(mouth);

  // ── Руки и ноги ────────────────────────────────────────────────────────
  const armL = createArm(materials, 'L');
  torso.add(armL.shoulder);
  const armR = createArm(materials, 'R');
  torso.add(armR.shoulder);

  const legL = createLeg(materials, 'L');
  hips.add(legL.hip);
  const legR = createLeg(materials, 'R');
  hips.add(legR.hip);

  // Рост: базовая модель 1,82 м, масштабируем целиком под appearance.height
  const targetHeight = appearance.height ?? BASE_HEIGHT;
  const scale = targetHeight / BASE_HEIGHT;
  root.scale.setScalar(scale);

  return {
    group: root,
    height: targetHeight,
    joints: {
      root,
      hips,
      torso,
      neck,
      head,
      shoulderL: armL.shoulder,
      elbowL: armL.elbow,
      shoulderR: armR.shoulder,
      elbowR: armR.elbow,
      hipL: legL.hip,
      kneeL: legL.knee,
      ankleL: legL.ankle,
      hipR: legR.hip,
      kneeR: legR.knee,
      ankleR: legR.ankle,
    },
  };
}
