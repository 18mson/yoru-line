import { uniform } from 'three/tsl';
import { LAMP_FRONT_LEFT, LAMP_FRONT_RIGHT, LAMP_REAR_LEFT, LAMP_REAR_RIGHT, lampWorks } from '../traffic/lampDamage';

/** 1 = lampu depan NPC menyala, 0 = mati (dipakai material optics NPC, glow, dan kolam cahaya). */
export const trafficHeadlightIntensity = uniform(1.0);
/** 1 = lampu depan mobil pemain menyala (mengikuti toggle 3.4), 0 = mati. */
export const playerHeadlightIntensity = uniform(1.0);

/** Fase 6.6: status hidup/mati tiap lampu mobil pemain (0 = pecah/mati). */
export const playerLampFL = uniform(1.0);
export const playerLampFR = uniform(1.0);
export const playerLampRL = uniform(1.0);
export const playerLampRR = uniform(1.0);

/** Terapkan bitmask kerusakan lampu pemain ke uniform material & cermin. */
export function setPlayerLampMask(mask: number): void {
  playerLampFL.value = lampWorks(mask, LAMP_FRONT_LEFT) ? 1 : 0;
  playerLampFR.value = lampWorks(mask, LAMP_FRONT_RIGHT) ? 1 : 0;
  playerLampRL.value = lampWorks(mask, LAMP_REAR_LEFT) ? 1 : 0;
  playerLampRR.value = lampWorks(mask, LAMP_REAR_RIGHT) ? 1 : 0;
}
