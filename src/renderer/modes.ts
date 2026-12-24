// Modos (Pessoal, Trabalho…): cada um guarda abas, cores, fundos, Início e anel do mouse.
// O modo ligado é sempre o que está valendo agora; na troca, o estado atual é guardado nele.
import type { Settings } from '../shared/types';
import type { IconName } from './icons';
import { radialConfig } from './radial-items';
import { get, native, set } from './store';

type Patch = Pick<Settings, 'focus' | 'compactMode' | 'mediaTheme' | 'modules'> & { ui: { tabOrder: string[]; hiddenTabs: string[] } };
interface Saved {
  settings: Patch;
  accent: string | null;
  look: unknown;
  home: unknown;
  favorites: string[];
}
export interface Mode {
  id: string;
  name: string;
  icon: IconName;
  /** null = o modo ligado, que ainda não foi guardado. */
  saved: Saved | null;
}
interface Stored {
  active: string;
  list: Mode[];
}

export const MODE_ICONS: IconName[] = ['person', 'briefcase', 'home', 'game', 'headphones', 'moon', 'flame', 'bolt'];
export const MAX_MODES = 8;
export const MAX_NAME = 20;

/** Coisas pessoais primeiro, o computador no meio, trabalho depois, ajustes no fim. */
export const PERSONAL = ['home', 'whatsapp', 'media', 'notifications', 'calendar', 'bills', 'routine', 'bot', 'mind', 'clock', 'pc', 'devices', 'downloads', 'jira', 'github', 'claude', 'notes', 'timer', 'clipboard', 'shelf', 'radial', 'look', 'settings'];
/** Trabalho primeiro; o que é só pessoal fica escondido. */
export const WORK = ['home', 'jira', 'github', 'claude', 'calendar', 'notes', 'timer', 'mind', 'clipboard', 'shelf', 'downloads', 'notifications', 'whatsapp', 'media', 'devices', 'clock', 'pc', 'bills', 'routine', 'bot', 'radial', 'look', 'settings'];
const WORK_HIDDEN = ['bills', 'routine', 'bot'];
const WORK_COLORS = ['#8ecbff', '#ff9a5a'];

let settings: () => Settings;
let update: (patch: object) => void = () => {};

const stored = () => get<Stored | null>('modes', null);
export const modes = (): Mode[] => stored()?.list ?? [];
export const activeMode = (): Mode | undefined => modes().find((m) => m.id === stored()?.active) ?? modes()[0];
export const modesKey = () => JSON.stringify([stored()?.active, modes().map((m) => [m.id, m.name, m.icon])]);

function snapshot(): Saved {
  const { focus, compactMode, mediaTheme, modules, ui } = settings();
  return structuredClone({
    settings: { focus, compactMode, mediaTheme, modules, ui: { tabOrder: ui?.tabOrder ?? [], hiddenTabs: ui?.hiddenTabs ?? [] } },
    accent: get<string | null>('accent', null),
    look: get<unknown>('look', null),
    home: get<unknown>('home', null),
    favorites: radialConfig().favorites,
  });
}

function apply(saved: Saved): void {
  set('accent', saved.accent);
  set('look', saved.look);
  set('home', saved.home);
  set('radial', { ...get<object>('radial', {}), favorites: saved.favorites });
  update(saved.settings);
}

/** Guarda o estado atual no modo ligado e devolve a lista. */
const kept = (): Mode[] => {
  const now = activeMode()?.id;
  return modes().map((m) => (m.id === now ? { ...m, saved: snapshot() } : m));
};

export function switchMode(id: string): Mode | undefined {
  const next = modes().find((m) => m.id === id);
  if (!next || next.id === activeMode()?.id) return activeMode();
  set('modes', { active: id, list: kept() });
  if (next.saved) apply(next.saved);
  return next;
}

export function nextMode(): Mode | undefined {
  const list = modes();
  const i = list.findIndex((m) => m.id === activeMode()?.id);
  return list.length > 1 ? switchMode(list[(i + 1) % list.length].id) : undefined;
}

/** O modo novo começa igual ao que está na tela, já ligado. */
export function addMode(name: string, icon: IconName): void {
  const text = name.trim().slice(0, MAX_NAME);
  if (!text || modes().length >= MAX_MODES) return;
  const id = crypto.randomUUID();
  set('modes', { active: id, list: [...kept(), { id, name: text, icon, saved: null }] });
}

export function editMode(id: string, patch: Partial<Pick<Mode, 'name' | 'icon'>>): void {
  const name = patch.name?.trim().slice(0, MAX_NAME);
  set('modes', { active: activeMode()?.id, list: modes().map((m) => (m.id === id ? { ...m, icon: patch.icon ?? m.icon, name: name || m.name } : m)) });
}

export function removeMode(id: string): void {
  if (modes().length < 2) return;
  if (id === activeMode()?.id) switchMode(modes().find((m) => m.id !== id)!.id);
  set('modes', { active: activeMode()?.id, list: modes().filter((m) => m.id !== id) });
}

/** Primeira vez: cria Pessoal (o que já está na tela, com os ícones em ordem) e Trabalho. */
export async function initModes(host: { settings: () => Settings; update: (patch: object) => void }): Promise<void> {
  settings = host.settings;
  update = host.update;
  // Só cria se os dados foram lidos mesmo; numa falha, criar apagaria os modos da pessoa.
  const all = await native<Record<string, unknown>>('data_all');
  if (!all || all.modes) return;
  const now = snapshot();
  const work: Saved = {
    ...now,
    accent: WORK_COLORS.find((c) => c !== now.accent)!,
    settings: { ...now.settings, ui: { tabOrder: WORK, hiddenTabs: [...new Set([...now.settings.ui.hiddenTabs, ...WORK_HIDDEN])] } },
  };
  set('modes', {
    active: 'personal',
    list: [
      { id: 'personal', name: 'Pessoal', icon: 'person', saved: null },
      { id: 'work', name: 'Trabalho', icon: 'briefcase', saved: work },
    ],
  });
  update({ ui: { tabOrder: PERSONAL } });
}
