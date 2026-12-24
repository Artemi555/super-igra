// modelLoader.js — загрузчик GLB/GLTF моделей (TASK 03).
//
// Подготовленная система подключения настоящих ассетов:
//   const { scene, animations } = await loadGLTFModel('assets/models/footballer.glb');
//   const { group } = prepareModelForScene(scene, { targetHeight: 1.82 });
//   match.group.add(group);
//
// GLTFLoader — вендорная копия из three/examples/jsm (js/vendor/addons),
// без npm-зависимостей и внешних CDN. Формат одной модели не важен вызывающему
// коду: всегда возвращаем { group (отмасштабирован, стоит на земле, центр в 0,0),
// animations, scale }.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader();

/**
 * Загрузить GLB/GLTF по URL.
 * @param {string} url
 * @param {(event: ProgressEvent)=>void} [options.onProgress]
 * @returns {Promise<{scene: THREE.Group, animations: object[], cameras: object[]}>}
 */
export async function loadGLTFModel(url, options = {}) {
  if (typeof url !== 'string' || url.length === 0) {
    throw new Error('loadGLTFModel: нужен непустой URL строка');
  }
  const gltf = await loader.loadAsync(url, options.onProgress);
  return {
    scene: gltf.scene,
    animations: gltf.animations ?? [],
    cameras: gltf.cameras ?? [],
  };
}

/** Имена анимационных клипов модели (Idle, Walk, Run, ...). */
export function getAnimationNames(animations = []) {
  return animations.map((clip) => clip?.name ?? '(без имени)');
}

/**
 * Подготовить загруженную модель к сцене: равномерный масштаб под targetHeight,
 * центр XZ в (0,0), подошва на земле (minY = minY модели → 0).
 * Масштаб задаётся абсолютно (inner.scale = k), поэтому повторный вызов безопасен.
 *
 * @param {THREE.Object3D} source сцена из loadGLTFModel (или любой Object3D)
 * @param {object} [options]
 * @param {number} [options.targetHeight]
 * @returns {{group: THREE.Group, scale: number, originalHeight: number, height: number}}
 */
export function prepareModelForScene(source, { targetHeight = 1.82 } = {}) {
  if (!source) throw new Error('prepareModelForScene: модель не передана');

  const before = new THREE.Box3().setFromObject(source);
  const size = before.getSize(new THREE.Vector3());
  if (!(size.y > 0)) {
    throw new Error('prepareModelForScene: у модели нулевая высота, масштаб не подобрать');
  }

  const scale = targetHeight / size.y;
  source.scale.setScalar(scale);

  const after = new THREE.Box3().setFromObject(source);
  const center = after.getCenter(new THREE.Vector3());
  source.position.x -= center.x;
  source.position.z -= center.z;
  source.position.y -= after.min.y;

  const wrapper = new THREE.Group();
  wrapper.name = `${source.name || 'Model'}_Prepared`;
  wrapper.add(source);

  return { group: wrapper, scale, originalHeight: size.y, height: targetHeight };
}
