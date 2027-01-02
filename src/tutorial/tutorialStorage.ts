export const TUTORIAL_STORAGE_KEY = 'yoru-line.tutorial.v1';

export interface TutorialProgressRecord {
  completed: boolean;
}

/** Baca status selesai tutorial dari localStorage secara aman (try/catch). */
export function isTutorialCompleted(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(TUTORIAL_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<TutorialProgressRecord>;
    return parsed.completed === true;
  } catch {
    return false;
  }
}

/** Simpan status selesai tutorial ke localStorage secara aman (try/catch). */
export function setTutorialCompleted(completed: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(TUTORIAL_STORAGE_KEY, JSON.stringify({ completed }));
  } catch {
    // Abaikan jika localStorage tidak tersedia / penuh.
  }
}
