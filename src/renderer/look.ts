// Aparência da ilha: o que a pessoa escolhe em Aparência e na engrenagem de cada aba.
import { accent } from './bot-core';
import { get, set } from './store';

export type Scene = 'none' | 'dunes' | 'windows' | 'mine' | 'black';
export interface Backdrop {
  scene: Scene;
  /** Escurecer, em %. */
  dark: number;
  /** Desfoque, em px. */
  blur: number;
}

export interface Look {
  /** Barra de abas. */
  bar: 'glass' | 'light' | 'accent' | 'dark';
  names: boolean;
  /** Fundo da ilha aberta. */
  back: 'aurora' | 'night' | 'graphite' | 'accent';
  cards: 'mixed' | 'dark' | 'glass';
  corners: 'round' | 'soft';
  /** Ilha fechada. */
  closed: 'black' | 'glass' | 'accent' | 'neon';
  motion: boolean;
  /** O que aparece ao abrir a ilha: sempre o Início ou a última aba usada. */
  start: 'home' | 'last';
}

export const DEFAULT_LOOK: Look = { bar: 'glass', names: false, back: 'aurora', cards: 'mixed', corners: 'round', closed: 'black', motion: true, start: 'home' };
const DEFAULT_BACKDROP: Backdrop = { scene: 'none', dark: 35, blur: 0 };

interface Stored extends Partial<Look> {
  tabs?: Record<string, Partial<Backdrop> & Record<string, unknown>>;
}

const stored = () => get<Stored>('look', {});
export const look = (): Look => ({ ...DEFAULT_LOOK, ...stored() });
export const setLook = (patch: Partial<Look>) => set('look', { ...stored(), ...patch });
export const lookKey = () => JSON.stringify(stored());

export const backdrop = (tab: string): Backdrop => ({ ...DEFAULT_BACKDROP, ...stored().tabs?.[tab] });

/** Opção própria de uma aba (ex.: tamanho das notas). */
export function option<T>(tab: string, name: string, fallback: T): T {
  const value = stored().tabs?.[tab]?.[name];
  return value === undefined ? fallback : (value as T);
}

export function setTab(tab: string, patch: Partial<Backdrop> & Record<string, unknown>): void {
  const all = stored();
  set('look', { ...all, tabs: { ...all.tabs, [tab]: { ...all.tabs?.[tab], ...patch } } });
}

export function resetTab(tab: string): void {
  const all = stored();
  const tabs = { ...all.tabs };
  delete tabs[tab];
  set('look', { ...all, tabs });
}

/** Texto sobre a cor de destaque: escuro ou branco, o que der para ler. */
export function onAccent(color = accent()): string {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? '#0c0d0a' : '#ffffff';
}
