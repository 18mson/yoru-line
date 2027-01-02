/**
 * Fase sein NPC (murni, dipakai TrafficManager & TrafficRenderer).
 * Satu siklus kedip = 2/3 dtk (1,5 Hz): 1/3 dtk menyala, 1/3 dtk mati.
 */
export const BLINKER_PERIOD_S = 2 / 3;

/**
 * Lama sein wajib menyala sebelum NPC mulai bergeser lateral.
 * Minimal 1,4 dtk agar jendela sein selalu memuat >= 2 kedip penuh
 * (2 kedip penuh butuh 4/3 dtk pada fase global mana pun).
 */
export const BLINKER_TIME_S = 1.4;

/** Fase kedip global (dipakai sein NPC); true saat lampu sein sedang menyala. */
export function blinkerOnAt(timeSec: number): boolean {
  return Math.sin((timeSec * 2 * Math.PI) / BLINKER_PERIOD_S) > 0;
}
