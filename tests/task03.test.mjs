// tests/task03.test.mjs — проверка TASK 03 на настоящей геометрии модели:
// высота/положение на земле, суставы-пивоты, отсутствие кубов, подготовка GLB в сцену.
//   npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

import { CONFIG } from '../js/config.js';
import * as THREE from '../js/vendor/three.module.min.js';

// Браузерные импорты 'three'/'three/addons/*' в игровых модулях мапим на вендор.
register('./three-loader.mjs', import.meta.url);

// Стаб canvas для CanvasTexture (номер на спине, спонсор) без настоящего DOM.
const ctxStub = new Proxy({}, {
  get: (t, p) => (p in t ? t[p] : () => {}),
  set: (t, p, v) => { t[p] = v; return true; },
});
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctxStub }),
};

const { createFootballerModel } = await import('../js/playerModel.js');
const { getAnimationNames, prepareModelForScene } = await import('../js/modelLoader.js');

function worldPosition(object) {
  const v = new THREE.Vector3();
  object.getWorldPosition(v);
  return v;
}

describe('TASK 03 — модель футболиста', () => {
  const hero = createFootballerModel(CONFIG.player);
  hero.group.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(hero.group);
  const size = bbox.getSize(new THREE.Vector3());

  it('рост по bounding box совпадает с CONFIG.player.height, стоит на земле', () => {
    assert.ok(Math.abs(size.y - CONFIG.player.height) < 0.03, `высота ${size.y}`);
    assert.ok(Math.abs(bbox.min.y) < 0.02, `minY ${bbox.min.y}`);
    assert.ok(size.x < 0.8 && size.z < 0.8, 'ширина/глубина в человеческих пределах');
  });

  it('есть все суставы-пивоты для анимаций TASK 04', () => {
    const expected = ['hips', 'torso', 'neck', 'head',
      'shoulderL', 'elbowL', 'shoulderR', 'elbowR',
      'hipL', 'kneeL', 'ankleL', 'hipR', 'kneeR', 'ankleR'];
    for (const name of expected) {
      assert.ok(hero.joints[name], `нет сустава ${name}`);
    }
    // Иерархия: колено ниже бедра, голова выше плеч, левая сторона — справа от центра (+X)
    assert.ok(worldPosition(hero.joints.kneeL).y < worldPosition(hero.joints.hipL).y);
    assert.ok(worldPosition(hero.joints.head).y > worldPosition(hero.joints.shoulderL).y);
    assert.ok(worldPosition(hero.joints.shoulderL).x > 0.15);
    assert.ok(worldPosition(hero.joints.shoulderR).x < -0.15);
  });

  it('модель не кубическая: только сферы/капсулы/цилиндры/торы, и все меши отбрасывают тени', () => {
    let meshCount = 0;
    hero.group.traverse((object) => {
      if (!object.isMesh) return;
      meshCount += 1;
      assert.notEqual(object.geometry.type, 'BoxGeometry', `куб в модели: ${object.name}`);
      // Прозрачные декали (номер/спонсор) тень намеренно не отбрасывают:
      // иначе тень падала бы прямоугольным пятном без учёта альфы текстуры.
      const isDecal = object.name === 'JerseyNumber' || object.name === 'JerseySponsor';
      assert.equal(object.castShadow, !isDecal, `нет тени у ${object.name}`);
    });
    assert.ok(meshCount >= 30, `деталей слишком мало: ${meshCount}`);
  });

  it('форма и бутсы на месте (именованные детали)', () => {
    const names = new Set();
    hero.group.traverse((o) => { if (o.name) names.add(o.name); });
    for (const required of ['JerseyTorso', 'JerseyNumber', 'ShortsPelvis', 'Sock_L', 'BootBody_L', 'BootSole_R', 'HeadMesh', 'Hair']) {
      assert.ok(names.has(required), `нет детали ${required}`);
    }
  });

  it('масштаб под другой рост работает (для игроков команд TASK 11)', () => {
    const tall = createFootballerModel({ ...CONFIG.player, height: 1.95 });
    tall.group.updateMatrixWorld(true);
    const tallSize = new THREE.Box3().setFromObject(tall.group).getSize(new THREE.Vector3());
    assert.ok(Math.abs(tallSize.y - 1.95) < 0.04, `высота ${tallSize.y}`);
  });
});

describe('TASK 03 — подготовка GLB-модели к сцене (modelLoader)', () => {
  it('prepareModelForScene масштабирует под целевую высоту и ставит на землю по центру', () => {
    const fake = new THREE.Group();
    fake.name = 'FakeModel';
    const body = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1));
    body.position.y = 1; // модель высотой 2, от земли
    fake.add(body);
    fake.updateMatrixWorld(true);

    const prepared = prepareModelForScene(fake, { targetHeight: 1.8 });
    prepared.group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(prepared.group);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    assert.ok(Math.abs(size.y - 1.8) < 1e-6);
    assert.ok(Math.abs(box.min.y) < 1e-6);
    assert.ok(Math.abs(center.x) < 1e-6 && Math.abs(center.z) < 1e-6);
    assert.equal(prepared.originalHeight, 2);
  });

  it('getAnimationNames возвращает имена клипов', () => {
    assert.deepEqual(getAnimationNames([{ name: 'Idle' }, { name: 'Run' }]), ['Idle', 'Run']);
    assert.deepEqual(getAnimationNames([]), []);
  });
});
