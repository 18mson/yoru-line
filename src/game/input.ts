import type { Input } from '../physics/car';

export class InputController {
  private keys: Record<string, boolean> = {};
  onShift: (d: number) => void = () => {};
  onCamera: () => void = () => {};
  onReset: () => void = () => {};
  onDebug: () => void = () => {};
  onHideUi: () => void = () => {};
  onConfirm: () => void = () => {};
  onBack: () => void = () => {};
  /** Navigasi menu ( -1 = atas, +1 = bawah). */
  onNav: (d: number) => void = () => {};

  constructor() {
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === 'Space' || e.code.startsWith('Arrow') || e.code === 'F3') e.preventDefault();
      if (!e.repeat) {
        if (e.code === 'KeyE') this.onShift(1);
        if (e.code === 'KeyQ') this.onShift(-1);
        if (e.code === 'KeyC') this.onCamera();
        if (e.code === 'KeyR') this.onReset();
        if (e.code === 'F3') this.onDebug();
        if (e.code === 'KeyH') this.onHideUi();
        if (e.code === 'Enter' || e.code === 'NumpadEnter') this.onConfirm();
        if (e.code === 'Escape') this.onBack();
        if (e.code === 'ArrowUp' || e.code === 'KeyW') this.onNav(-1);
        if (e.code === 'ArrowDown' || e.code === 'KeyS') this.onNav(1);
      }
      this.keys[e.code] = true;
    });
    addEventListener('keyup', (e) => { this.keys[e.code] = false; });
    addEventListener('blur', () => { this.keys = {}; });
  }

  /** Klakson: F atau tombol Y (indeks 3) gamepad. */
  hornDown(): boolean {
    if (this.keys.KeyF) return true;
    const pads = navigator.getGamepads ? [...navigator.getGamepads()] : [];
    const p = pads.find((g): g is Gamepad => !!g);
    return !!p?.buttons[3]?.pressed;
  }

  /** -1 = J (kamera ke sisi kiri mobil), +1 = L (sisi kanan), 0 = tidak ditekan. */
  sideView(): number {
    return (this.keys.KeyL ? 1 : 0) - (this.keys.KeyJ ? 1 : 0);
  }

  read(): Input {
    const k = (a: string, b: string) => (this.keys[a] || this.keys[b] ? 1 : 0);
    let thr = k('KeyW', 'ArrowUp'), brk = k('KeyS', 'ArrowDown');
    let steer = k('KeyA', 'ArrowLeft') - k('KeyD', 'ArrowRight');
    let hand = k('Space', 'Space');
    const pads = navigator.getGamepads ? [...navigator.getGamepads()] : [];
    const p = pads.find((g): g is Gamepad => !!g);
    if (p) {
      if (Math.abs(p.axes[0]) > 0.08) steer = -p.axes[0];
      thr = Math.max(thr, p.buttons[7]?.value || 0);
      brk = Math.max(brk, p.buttons[6]?.value || 0);
      if (p.buttons[0]?.pressed) hand = 1;
    }
    return { thr, brk, steer, hand };
  }
}
