// cameraController.js — камера матча (TASK 02: broadcast-режим).
//
// Режимы:
// - 'broadcast' (TASK 02): точка сбоку-элевации, как в футбольной трансляции.
//   Цель — точка действия (target), сейчас это центр поля; с TASK 05
//   целью станет управляемый футболист, а с TASK 06+ — ещё и мяч в кадре.
// - 'orbit': технический облёт из TASK 01 (плавно вращается вокруг цели).
// - 'follow' появится в TASK 05 вместе с движением игрока.
//
// Сглаживание — экспоненциальное через dampFactor(dt): плавность не зависит от FPS.
// На узких экранах broadcast-камера автоматически отъезжает назад
// (broadcastDistanceScale), чтобы по длине поля влезало больше кадра.

import * as THREE from 'three';
import { broadcastDistanceScale, dampFactor } from './utils.js';

export class CameraController {
  constructor(config) {
    this._config = config.camera;
    this._mode = this._config.mode ?? 'broadcast';
    this.camera = new THREE.PerspectiveCamera(
      this._config.fov,
      1,
      this._config.near,
      this._config.far,
    );

    this._target = new THREE.Vector3(0, 0, 0);
    this._smoothedTarget = new THREE.Vector3(0, 0, 0);
    this._aspect = 1;

    this._broadcastOffset = new THREE.Vector3(
      this._config.broadcast.offset.x,
      this._config.broadcast.offset.y,
      this._config.broadcast.offset.z,
    );
    this._broadcastLookAtOffset = new THREE.Vector3(
      this._config.broadcast.lookAtOffset.x,
      this._config.broadcast.lookAtOffset.y,
      this._config.broadcast.lookAtOffset.z,
    );
    this._followLookAtOffset = new THREE.Vector3(
      this._config.follow.lookAtOffset.x,
      this._config.follow.lookAtOffset.y,
      this._config.follow.lookAtOffset.z,
    );
    this._orbitLookAtOffset = new THREE.Vector3(
      this._config.orbit.lookAtOffset.x,
      this._config.orbit.lookAtOffset.y,
      this._config.orbit.lookAtOffset.z,
    );

    const orbitOffset = this._config.orbit.offset;
    this._orbitOffset = new THREE.Vector3(orbitOffset.x, orbitOffset.y, orbitOffset.z);
    this._initialOrbitAngle = Math.atan2(orbitOffset.x, orbitOffset.z);
    this._orbitAngle = this._initialOrbitAngle;

    // Сразу ставим камеру в правильную позицию, без пролёта при старте.
    this.camera.position.copy(this._desiredPosition(0));
    this.camera.lookAt(this._smoothedTarget.clone().add(this._lookAtOffsetForMode()));
  }

  _lookAtOffsetForMode() {
    if (this._mode === 'orbit') return this._orbitLookAtOffset;
    if (this._mode === 'follow') return this._followLookAtOffset;
    return this._broadcastLookAtOffset;
  }

  get mode() {
    return this._mode;
  }

  setMode(mode) {
    this._mode = mode;
  }

  /** Точка, за которой следует камера (TASK 05: управляемый футболист). */
  setTarget(x, y, z) {
    this._target.set(x, y, z);
  }

  setTargetVector(vector) {
    this._target.copy(vector);
  }

  /** Мгновенно вернуть камеру в исходное положение (кнопка «Сбросить вид»). */
  resetView() {
    this._orbitAngle = this._initialOrbitAngle;
    this._smoothedTarget.copy(this._target);
    this.camera.position.copy(this._desiredPosition(0));
    this.camera.lookAt(this._smoothedTarget.clone().add(this._lookAtOffsetForMode()));
  }

  _desiredPosition(elapsed) {
    if (this._mode === 'orbit') {
      const offset = this._orbitOffset.clone()
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), this._orbitAngle);
      return this._smoothedTarget.clone().add(offset);
    }

    // broadcast/follow: фиксированное плечо сбоку (южная elevated-точка).
    // Дрейф — только у broadcast; follow без дрейфа, чтобы не качать кадр на бегу.
    const scale = broadcastDistanceScale(this._aspect);
    const offset = this._broadcastOffset.clone().multiplyScalar(scale);
    if (this._mode === 'broadcast') {
      const drift = this._config.broadcast.driftAmplitude *
        Math.sin(elapsed * this._config.broadcast.driftSpeed);
      offset.x += drift;
    }
    return this._smoothedTarget.clone().add(offset);
  }

  update(dt, elapsed = 0) {
    if (this._mode === 'orbit' && dt > 0) {
      this._orbitAngle += this._config.orbit.orbitSpeed * dt;
    }

    const factor = dampFactor(dt, this._config.followLambda);
    this._smoothedTarget.lerp(this._target, factor);

    const desired = this._desiredPosition(elapsed);
    this.camera.position.lerp(desired, factor);
    this.camera.lookAt(this._smoothedTarget.clone().add(this._lookAtOffsetForMode()));
  }

  resize(width, height) {
    if (!width || !height) return;
    this._aspect = width / height;
    this.camera.aspect = this._aspect;
    this.camera.updateProjectionMatrix();
  }
}
