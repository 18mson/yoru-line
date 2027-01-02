import type { GraphicsPreset } from '../render/presets';
import type { UiFx } from './uiFx';
import { uiStore, type UiState } from './store';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

type TabId = 'grafik' | 'suara' | 'kontrol' | 'tentang';
type SettingKey = 'preset' | 'motionBlur' | 'bloom' | 'rain' | 'cameraShake' | 'traffic' | 'sound' | 'volume' | 'transmission' | 'replayTutorial';

const TABS: readonly TabId[] = ['grafik', 'suara', 'kontrol', 'tentang'];
const PRESETS: readonly GraphicsPreset[] = ['low', 'medium', 'high'];
const PRESET_LABEL: Record<GraphicsPreset, string> = { low: 'Low', medium: 'Medium', high: 'High' };

interface TrafficLevel {
  label: string;
  same: number;
  opp: number;
}

const TRAFFIC_LEVELS: readonly TrafficLevel[] = [
  { label: 'Sepi', same: 12, opp: 2 },
  { label: 'Sedang', same: 24, opp: 4 },
  { label: 'Padat', same: 36, opp: 4 },
];

function trafficLevelIndex(state: Pick<UiState, 'trafficSame'>): number {
  if (state.trafficSame <= 16) return 0;
  if (state.trafficSame <= 28) return 1;
  return 2;
}

function onOff(v: boolean): string { return v ? 'Nyala' : 'Mati'; }

interface FocusItem {
  kind: 'tab' | 'value' | 'close';
  index: number;
  el: HTMLElement;
}

/**
 * Panel Pengaturan empat tab (Grafik, Suara, Kontrol, Tentang).
 * Semua nilai mengubah uiStore; navigasi keyboard + gamepad lewat MenuScreen/main.
 */
export class SettingsPanel {
  private readonly root = $('settings');
  private readonly tabs: HTMLButtonElement[];
  private readonly panes: HTMLElement[];
  private readonly closeBtn = $<HTMLButtonElement>('settingsClose');
  private readonly tabButtons = new Map<string, HTMLButtonElement>();
  private readonly valueButtons = new Map<string, HTMLButtonElement>();

  private tabIndex = 0;
  private focusList: FocusItem[] = [];
  private focusIdx = 0;
  private openState = false;

  onClose: () => void = () => {};
  onReplayTutorial: () => void = () => {};

  constructor(private readonly fx: UiFx) {
    this.tabs = Array.from(this.root.querySelectorAll<HTMLButtonElement>('[data-settings-tab]'));
    this.panes = Array.from(this.root.querySelectorAll<HTMLElement>('[data-pane]'));
    for (const tab of this.tabs) {
      const id = tab.dataset.settingsTab as TabId;
      this.tabButtons.set(id, tab);
      tab.addEventListener('click', () => {
        const i = TABS.indexOf(id);
        if (i >= 0) {
          this.setTab(i);
          this.focusTab(i);
        }
      });
      tab.addEventListener('pointerenter', () => {
        if (!this.openState) return;
        const i = TABS.indexOf(id);
        if (i >= 0) {
          this.setTab(i);
          this.focusTab(i, false);
        }
      });
    }
    for (const btn of this.root.querySelectorAll<HTMLButtonElement>('[data-setting]')) {
      const key = btn.dataset.setting as SettingKey;
      this.valueButtons.set(key, btn);
      btn.addEventListener('click', () => {
        if (!this.openState) return;
        this.focusValue(key, false);
        this.adjust(key, 1);
      });
      btn.addEventListener('pointerenter', () => {
        if (!this.openState) return;
        this.focusValue(key, false);
      });
    }
    this.closeBtn.addEventListener('click', () => this.requestClose());
    this.closeBtn.addEventListener('pointerenter', () => {
      if (this.openState) this.focusClose(false);
    });
    uiStore.subscribe((s) => {
      if (this.openState) this.renderValues(s);
    });
    this.renderValues(uiStore.getState());
    this.applyTab();
  }

  get isOpen(): boolean { return this.openState; }

  open(): void {
    this.openState = true;
    this.root.hidden = false;
    this.renderValues(uiStore.getState());
    this.applyTab();
    this.rebuildFocus();
    this.focusTab(this.tabIndex, false);
  }

  close(): void {
    this.openState = false;
    this.root.hidden = true;
    this.clearFocusClasses();
  }

  requestClose(): void {
    if (!this.openState) return;
    this.onClose();
  }

  /** Atas/bawah: pindah fokus di antara tab, baris aktif, dan tombol Lanjut. */
  moveY(direction: number): void {
    if (!this.openState || this.focusList.length === 0) return;
    this.applyFocus((this.focusIdx + direction + this.focusList.length) % this.focusList.length);
    this.fx.menuMoveSound();
  }

  /** Kiri/kanan: ganti tab saat fokus di tab, atau ubah nilai saat fokus di baris. */
  moveX(direction: number): void {
    if (!this.openState) return;
    const item = this.focusList[this.focusIdx];
    if (!item) return;
    if (item.kind === 'tab') {
      const next = (this.tabIndex + direction + TABS.length) % TABS.length;
      this.setTab(next);
      this.focusTab(next);
      this.fx.menuMoveSound();
    } else if (item.kind === 'value') {
      const key = item.el.dataset.setting as SettingKey;
      this.adjust(key, direction >= 0 ? 1 : -1);
      this.fx.menuMoveSound();
    }
  }

  /** Enter / klik A: aktifkan tab, ubah nilai, atau tutup panel. */
  confirm(): void {
    if (!this.openState) return;
    const item = this.focusList[this.focusIdx];
    if (!item) return;
    if (item.kind === 'tab') {
      this.setTab(item.index);
      const first = this.focusList[1];
      if (first && first.kind === 'value') this.applyFocus(1);
      this.fx.menuMoveSound();
    } else if (item.kind === 'value') {
      const key = item.el.dataset.setting as SettingKey;
      this.adjust(key, 1);
      this.fx.menuMoveSound();
    } else {
      this.requestClose();
    }
  }

  private setTab(index: number): void {
    const next = Math.max(0, Math.min(TABS.length - 1, index));
    if (next === this.tabIndex) return;
    this.tabIndex = next;
    this.applyTab();
    this.rebuildFocus();
    this.focusTab(this.tabIndex, false);
  }

  private applyTab(): void {
    this.tabs.forEach((tab, i) => {
      const active = i === this.tabIndex;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const current = TABS[this.tabIndex];
    for (const pane of this.panes) pane.hidden = pane.dataset.pane !== current;
  }

  private rebuildFocus(): void {
    const list: FocusItem[] = [];
    const activeTab = this.tabs[this.tabIndex];
    if (activeTab) list.push({ kind: 'tab', index: this.tabIndex, el: activeTab });
    const pane = this.panes.find((p) => !p.hidden);
    if (pane) {
      const buttons = Array.from(pane.querySelectorAll<HTMLButtonElement>('[data-setting]'));
      buttons.forEach((el, index) => list.push({ kind: 'value', index, el }));
    }
    list.push({ kind: 'close', index: 0, el: this.closeBtn });
    this.focusList = list;
  }

  private clearFocusClasses(): void {
    for (const el of this.root.querySelectorAll('.focus')) el.classList.remove('focus');
  }

  private focusTab(index: number, sound = false): void {
    this.rebuildFocus();
    const pos = this.focusList.findIndex((f) => f.kind === 'tab' && f.index === index);
    if (pos >= 0) this.applyFocus(pos);
    if (sound) this.fx.menuMoveSound();
  }

  private focusValue(key: string, sound = true): void {
    this.rebuildFocus();
    const pos = this.focusList.findIndex((f) => f.kind === 'value' && f.el.dataset.setting === key);
    if (pos >= 0) this.applyFocus(pos);
    if (sound) this.fx.menuMoveSound();
  }

  private focusClose(sound = true): void {
    this.rebuildFocus();
    const pos = this.focusList.findIndex((f) => f.kind === 'close');
    if (pos >= 0) this.applyFocus(pos);
    if (sound) this.fx.menuMoveSound();
  }

  private applyFocus(index: number): void {
    this.clearFocusClasses();
    this.focusIdx = Math.max(0, Math.min(this.focusList.length - 1, index));
    const item = this.focusList[this.focusIdx];
    if (item) item.el.classList.add('focus');
  }

  private renderValues(s: UiState): void {
    const setText = (key: SettingKey, value: string): void => {
      const el = this.valueButtons.get(key);
      if (!el) return;
      const text = `◂  ${value}  ▸`;
      if (el.textContent !== text) el.textContent = text;
    };
    setText('preset', PRESET_LABEL[s.preset]);
    setText('motionBlur', onOff(s.motionBlur));
    setText('bloom', onOff(s.bloom));
    setText('rain', onOff(s.rain));
    setText('cameraShake', onOff(s.cameraShake));
    setText('traffic', TRAFFIC_LEVELS[trafficLevelIndex(s)].label);
    setText('sound', onOff(s.soundEnabled));
    setText('volume', `${Math.round(s.soundVolume * 100)}%`);
    setText('transmission', s.tuning.auto ? 'Otomatis' : 'Manual');
    const replayBtn = this.valueButtons.get('replayTutorial');
    if (replayBtn && replayBtn.textContent !== 'Mulai ulang') replayBtn.textContent = 'Mulai ulang';
  }

  private adjust(key: SettingKey, direction: number): void {
    const store = uiStore.getState();
    switch (key) {
      case 'preset': {
        const idx = PRESETS.indexOf(store.preset);
        const next = PRESETS[(idx + direction + PRESETS.length) % PRESETS.length];
        store.setPreset(next);
        break;
      }
      case 'motionBlur': store.toggleMotionBlur(); break;
      case 'bloom': store.toggleBloom(); break;
      case 'rain': store.toggleRain(); break;
      case 'cameraShake': store.toggleCameraShake(); break;
      case 'sound': store.toggleSound(); break;
      case 'transmission': store.setTuning({ auto: !store.tuning.auto }); break;
      case 'replayTutorial': this.onReplayTutorial(); break;
      case 'volume': {
        const next = Math.max(0, Math.min(1, store.soundVolume + direction * 0.05));
        store.setSoundVolume(Math.round(next * 100) / 100);
        break;
      }
      case 'traffic': {
        const idx = trafficLevelIndex(store);
        const next = TRAFFIC_LEVELS[Math.max(0, Math.min(TRAFFIC_LEVELS.length - 1, idx + direction))];
        store.setTrafficDensity({ trafficSame: next.same, trafficOpp: next.opp });
        break;
      }
    }
    this.renderValues(uiStore.getState());
  }
}
