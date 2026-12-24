// tests/task02.test.mjs — проверка TASK 02: размеры поля и масштаб камеры.
// Геометрия pitch.js строится исключительно из CONFIG.pitch, поэтому
// проверка соотношений конфига проверяет и саму сцену:
//   npm test
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import { broadcastDistanceScale } from '../js/utils.js';

describe('TASK 02 — размеры компактного поля 5×5', () => {
  const pitch = CONFIG.pitch;

  it('поле вытянуто по длине и компактнее взрослого 105×68', () => {
    assert.ok(pitch.length > pitch.width);
    assert.ok(pitch.length < 60);
    assert.ok(pitch.width < 40);
  });

  it('все элементы разметки помещаются внутри поля', () => {
    assert.ok(pitch.penaltyBoxWidth < pitch.width);
    assert.ok(pitch.goalAreaWidth < pitch.penaltyBoxWidth);
    assert.ok(pitch.penaltyBoxDepth < pitch.length / 2);
    assert.ok(pitch.goalAreaDepth < pitch.penaltyBoxDepth);
    assert.ok(pitch.centerCircleRadius < pitch.width / 2);
    assert.ok(pitch.penaltySpotDistance < pitch.penaltyBoxDepth);
    assert.ok(pitch.penaltySpotDistance > pitch.goalAreaDepth);
  });

  it('ворота уже вратарской площади и ниже своей ширины', () => {
    assert.ok(pitch.goalWidth < pitch.goalAreaWidth);
    assert.ok(pitch.goalHeight < pitch.goalWidth);
    assert.ok(pitch.goalDepth > 0);
    assert.ok(pitch.postRadius > 0);
  });

  it('центральный круг не пересекается со штрафными площадями', () => {
    // от центра поля до линии штрафной: length/2 − penaltyBoxDepth
    const distanceToBox = pitch.length / 2 - pitch.penaltyBoxDepth;
    assert.ok(pitch.centerCircleRadius < distanceToBox);
  });
});

describe('TASK 02 — масштаб broadcast-камеры под экран', () => {
  it('на широком экране масштаб равен 1', () => {
    assert.equal(broadcastDistanceScale(1.6), 1);
    assert.equal(broadcastDistanceScale(1.4), 1);
  });

  it('на узком экране камера отъезжает назад, но не дальше ×1.9', () => {
    const portrait = broadcastDistanceScale(0.5);
    assert.ok(portrait > 1.4 && portrait <= 1.9);
    assert.equal(broadcastDistanceScale(0.2), 1.9);
  });
});
