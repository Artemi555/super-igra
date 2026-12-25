// roster.js — составы и начальная расстановка команд 5×5 (TASK 11).
//
// Чистые данные без Three.js/DOM: main.js по построенным здесь определениям
// создаёт модели, движение, ИИ и капсулы футболистов. Расстановка задана
// ДОЛЯМИ поля (CONFIG.pitch): вратарь + 2 защитника + полузащитник +
// форвард — при изменении размера поля формация масштабируется сама.
// Домашние атакуют восточные ворота (+X), гости — западные (−X): ворота
// соперника для удара определяет getAttackGoalSide().
//
// Роли (gk/def/mid/fwd) раздаёт будущий ИИ Этапа 3 (TASK 12–15) — здесь они
// часть интерфейса футболиста, а не поведение.

import { CONFIG } from './config.js';

export const HOME_KIT = Object.freeze({
  shirt: '#ff2e88',
  shirtAccent: '#22d3ee',
  shorts: '#f5f2ff',
  socks: '#ff2e88',
});

export const AWAY_KIT = Object.freeze({
  shirt: '#6d5cff',
  shirtAccent: '#22d3ee',
  shorts: '#171126',
  socks: '#6d5cff',
});

export const FACING_EAST = Math.PI / 2;   // смотрит на +X (ворота соперника домашних)
export const FACING_WEST = -Math.PI / 2;  // смотрит на −X (ворота соперника гостей)

/** Сторона ворот, которую атакует команда: дом → восток (+1), гости → запад (−1). */
export function getAttackGoalSide(team) {
  return team === 'away' ? -1 : 1;
}

const SKIN_TONES = ['#e8b08a', '#c6885a', '#8a5a3c', '#f2c9a4', '#6e452a', '#d9a06b'];
const HAIR_COLORS = ['#2b1c12', '#101010', '#3a2410', '#6e5636', '#1c1c26', '#4a2f1a'];

/**
 * Определения футболистов обеих команд. Порядок важен: первым идёт герой —
 * он управляется на старте, а в физике у него капсула №0.
 * @returns {Array<{id:string,name:string,team:string,role:string,number:number,
 *   kit:object,skin:string,hair:string,start:{x:number,z:number},
 *   home:{x:number,z:number},facing:number}>}
 */
export function buildRoster() {
  // Позиции — доли полуполя/полуширины (при поле 56×36: GK ±25.9, DEF ±15.4/±6.9,
  // FW ±1.4/±8.3, полузащитники ∓4.9 — зеркальные пары).
  const HL = CONFIG.pitch.length / 2;
  const HW = CONFIG.pitch.width / 2;
  let seq = 0;
  const defs = [];
  const add = (def) => {
    const i = seq++;
    defs.push({
      skin: SKIN_TONES[i % SKIN_TONES.length],
      hair: HAIR_COLORS[i % HAIR_COLORS.length],
      ...def,
      home: { ...def.start },
    });
  };

  // ── Домашние (форма розовая, атака на восток) ──
  add({
    id: 'hero', name: 'Hero', team: 'home', role: 'mid', number: 10,
    kit: HOME_KIT, start: { x: -0.175 * HL, z: 0 }, facing: FACING_EAST,
  });
  add({
    id: 'home-gk', name: 'Home GK', team: 'home', role: 'gk', number: 1,
    kit: HOME_KIT, start: { x: -0.925 * HL, z: 0 }, facing: FACING_EAST,
  });
  add({
    id: 'home-def-4', name: 'Home DF4', team: 'home', role: 'def', number: 4,
    kit: HOME_KIT, start: { x: -0.55 * HL, z: -0.385 * HW }, facing: FACING_EAST,
  });
  add({
    id: 'home-def-5', name: 'Home DF5', team: 'home', role: 'def', number: 5,
    kit: HOME_KIT, start: { x: -0.55 * HL, z: 0.385 * HW }, facing: FACING_EAST,
  });
  add({
    id: 'home-fw-9', name: 'Home FW9', team: 'home', role: 'fwd', number: 9,
    kit: HOME_KIT, start: { x: 0.05 * HL, z: -0.462 * HW }, facing: FACING_EAST,
  });

  // ── Гости (форма фиолетовая — визуально отличима, атака на запад) ──
  add({
    id: 'away-gk', name: 'Away GK', team: 'away', role: 'gk', number: 1,
    kit: AWAY_KIT, start: { x: 0.925 * HL, z: 0 }, facing: FACING_WEST,
  });
  add({
    id: 'away-def-4', name: 'Away DF4', team: 'away', role: 'def', number: 4,
    kit: AWAY_KIT, start: { x: 0.55 * HL, z: 0.385 * HW }, facing: FACING_WEST,
  });
  add({
    id: 'away-def-5', name: 'Away DF5', team: 'away', role: 'def', number: 5,
    kit: AWAY_KIT, start: { x: 0.55 * HL, z: -0.385 * HW }, facing: FACING_WEST,
  });
  add({
    id: 'away-mid-10', name: 'Away MF10', team: 'away', role: 'mid', number: 10,
    // Зеркало героя: раньше гостевой полузащитник стоял глубже и гости
    // системно проигрывали центр (апгрейд баланса).
    kit: AWAY_KIT, start: { x: 0.175 * HL, z: 0 }, facing: FACING_WEST,
  });
  add({
    id: 'away-fw-9', name: 'Away FW9', team: 'away', role: 'fwd', number: 9,
    kit: AWAY_KIT, start: { x: -0.05 * HL, z: 0.462 * HW }, facing: FACING_WEST,
  });

  return defs;
}
