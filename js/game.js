// game.js — движок: рендерер Three.js, сцена, цикл (TASK 01).
// Game ничего не знает про футбол: он только создаёт сцену/рендерер,
// следит за размером контейнера и каждый кадр вызывает onUpdate(dt, elapsed),
// а затем рисует сцену. Конкретным содержанием сцены владеет Match.

import * as THREE from 'three';
import { GameLoop } from './gameLoop.js';

export class Game {
  /**
   * @param {HTMLElement} container элемент, в который монтируется canvas
   * @param {object} config CONFIG из config.js
   * @param {import('./cameraController.js').CameraController} cameraController
   */
  constructor(container, config, cameraController) {
    this._container = container;
    this._config = config;
    this._cameraController = cameraController;

    /** Колбэк игрового кадра: (deltaSeconds, elapsedSeconds) => void. Ставит main.js. */
    this.onUpdate = null;

    this.renderer = new THREE.WebGLRenderer({
      antialias: config.renderer.antialias,
    });
    this.renderer.setPixelRatio(
      Math.min(globalThis.devicePixelRatio ?? 1, config.renderer.maxPixelRatio),
    );
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    // Тени от одного ключевого света — для объёма на поле (TASK 02).
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.id = 'game-canvas';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(config.scene.background);
    this.scene.fog = new THREE.Fog(
      config.scene.fogColor,
      config.scene.fogNear,
      config.scene.fogFar,
    );

    this._loop = new GameLoop({
      maxDeltaSeconds: config.loop.maxDeltaSeconds,
      onTick: (dt, elapsed) => {
        this.onUpdate?.(dt, elapsed);
        this.renderer.render(this.scene, this._cameraController.camera);
      },
    });

    this._resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => this._resize())
        : null;
    this._resizeObserver?.observe(container);
    globalThis.addEventListener?.('resize', this._onWindowResize);
    this._resize();
  }

  _onWindowResize = () => this._resize();

  _resize() {
    const width = this._container.clientWidth || globalThis.innerWidth || 1;
    const height = this._container.clientHeight || globalThis.innerHeight || 1;
    this.renderer.setSize(width, height, false);
    this._cameraController.resize(width, height);
  }

  start() {
    this._loop.start();
  }

  stop() {
    this._loop.stop();
  }

  getStats() {
    return this._loop.getStats();
  }

  dispose() {
    this.stop();
    this._resizeObserver?.disconnect();
    globalThis.removeEventListener?.('resize', this._onWindowResize);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
