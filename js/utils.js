// utils.js — чистые математические помощники (без зависимости от Three.js).
// Вынесены отдельно, чтобы их можно было тестировать в Node (tests/task01.test.mjs).

/** Ограничить значение диапазоном [min, max]. */
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Линейная интерполяция между a и b с коэффициентом t. */
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Коэффициент экспоненциального сглаживания за кадр.
 * Не зависит от FPS: два шага по dt/2 дают тот же результат, что один шаг dt.
 * Используется для плавного следования камеры и будущих систем.
 */
export function dampFactor(dt, lambda) {
  return 1 - Math.exp(-lambda * Math.max(0, dt));
}

/** Плавно (независимо от FPS) приблизить current к target. */
export function damp(current, target, lambda, dt) {
  return lerp(current, target, dampFactor(dt, lambda));
}

/**
 * Повернуть угол current к target не более чем на maxStep (рад), по кратчайшей дуге.
 * Результат нормализован в (−π, π]. Используется вратарём (разворот к мячу, TASK 15).
 */
export function turnTowardAngle(current, target, maxStep) {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  const next = current + clamp(diff, -maxStep, maxStep);
  return Math.atan2(Math.sin(next), Math.cos(next));
}

/**
 * Масштаб дистанции broadcast-камеры под ширину экрана (TASK 02).
 * На широких экранах — 1; на узких (портреты телефонов) камера отъезжает
 * назад (до ×1.9), чтобы в кадр попадало больше поля по длине.
 */
export function broadcastDistanceScale(aspect) {
  if (!aspect || aspect <= 0) return 1;
  return clamp(1.4 / aspect, 1, 1.9);
}
