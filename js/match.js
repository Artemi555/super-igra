// match.js — сцена матча и реестр игровых систем (TASK 01–02).
//
// Match владеет корневой группой в сцене Three.js и списком систем,
// которые обновляются каждый кадр (физика мяча, ИИ, анимации...).
// Системы подключаются через registerSystem({ update(dt, elapsed) }) —
// это и есть архитектурная точка подключения будущих модулей без
// переписывания основного цикла.
//
// Содержимое сцены собирает pitch.js (поле, ворота, освещение, стадион).

import * as THREE from 'three';
import { buildPitch } from './pitch.js';

export class Match {
  constructor(scene, config, options = {}) {
    this._config = config;
    this._options = options;
    this.state = 'boot';

    this.group = new THREE.Group();
    this.group.name = 'MatchRoot';
    scene.add(this.group);

    this._systems = [];

    /** Результат buildPitch(): { group, dimensions, goals } после вызова buildPitchScene(). */
    this.pitch = null;
  }

  /**
   * Подключить систему в игровой цикл.
   * @param {{update:(dt:number, elapsed:number)=>void}} system
   */
  registerSystem(system) {
    if (!system || typeof system.update !== 'function') {
      throw new Error('Match.registerSystem: система должна иметь метод update(dt, elapsed)');
    }
    this._systems.push(system);
    return system;
  }

  setState(state) {
    this.state = state;
  }

  /** Собрать футбольное поле и окружение в сцене (TASK 02). */
  buildPitchScene() {
    this.pitch = buildPitch(this._config, {
      maxAnisotropy: this._options.maxAnisotropy,
    });
    this.pitch.group.name = 'PitchRoot';
    this.group.add(this.pitch.group);
    this.setState('pitch-ready');
    return this.pitch;
  }

  /** Размеры и геометрия поля из CONFIG — единый источник для будущих коллайдеров. */
  getPitchDimensions() {
    return this.pitch?.dimensions ?? null;
  }

  update(dt, elapsed) {
    for (const system of this._systems) {
      system.update(dt, elapsed);
    }
  }

  dispose(scene) {
    scene.remove(this.group);
    this.group.traverse((object) => {
      object.geometry?.dispose?.();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      materials.forEach((material) => {
        // У клонов текстур сетки свои карты — их тоже освобождаем.
        material?.map?.dispose?.();
        material?.dispose?.();
      });
    });
    this._systems.length = 0;
  }
}
