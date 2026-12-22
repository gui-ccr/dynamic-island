// Dados do painel (rotina, bot, mapa mental), guardados pelo lado nativo em data.json e
// iguais em todas as janelas. `get` lê da memória; `set` grava e avisa as outras janelas.
import { invoke } from '@tauri-apps/api/core';
import { emit, listen as tauriListen, type EventCallback } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';

const cache = new Map<string, unknown>();
const pending = new Map<string, number>();
const watchers = new Set<(key: string) => void>();

/** Chama um comando nativo. Falhas viram aviso no console, nunca uma tela quebrada. */
export function native<T = void>(command: string, args?: Record<string, unknown>): Promise<T | undefined> {
  return invoke<T>(command, args).catch((error) => {
    console.warn(`[${command}]`, error);
    return undefined;
  });
}

/** Ouve um evento nativo. Dentro da ilha, para de ouvir quando o quadro sai da memória. */
export async function listen<T>(event: string, run: EventCallback<T>): Promise<void> {
  const stop = await tauriListen<T>(event, run);
  if (window.parent !== window) window.addEventListener('pagehide', () => stop());
}

/** Telas do painel abertas dentro da ilha dividem a mesma janela: uma avisa a outra direto. */
interface Peer extends Window {
  __storeApply?: (key: string, value: unknown) => void;
}
function peers(): Peer[] {
  if (window.parent !== window) return [window.parent as Peer];
  return [...document.querySelectorAll('iframe')].flatMap((f) => (f.contentWindow ? [f.contentWindow as Peer] : []));
}
(window as Peer).__storeApply = (key, value) => {
  cache.set(key, value);
  for (const run of watchers) run(key);
};

export async function loadStore(): Promise<void> {
  const self = getCurrentWebviewWindow().label;
  await listen<{ key: string; value: unknown; from: string }>('data:changed', ({ payload }) => {
    if (payload.from === self) return;
    cache.set(payload.key, payload.value);
    for (const run of watchers) run(payload.key);
  });
  const all = (await native<Record<string, unknown>>('data_all')) ?? {};
  for (const [key, value] of Object.entries(all)) cache.set(key, value);
  // Fechou a janela com algo ainda na espera: grava antes de sair.
  window.addEventListener('pagehide', () => void flush());
  window.addEventListener('blur', () => void flush());
}

export function get<T>(key: string, fallback: T): T {
  const value = cache.get(key);
  return value === undefined || value === null ? fallback : (value as T);
}

function write(key: string): Promise<unknown> {
  window.clearTimeout(pending.get(key));
  pending.delete(key);
  return native('data_set', { key, value: cache.get(key) });
}

/** `delay`: junta gravações seguidas (digitar, arrastar) numa só. */
export function set(key: string, value: unknown, delay = 0): void {
  cache.set(key, value);
  for (const peer of peers()) peer.__storeApply?.(key, value);
  window.clearTimeout(pending.get(key));
  if (!delay) {
    void write(key);
    return;
  }
  pending.set(
    key,
    window.setTimeout(() => void write(key), delay)
  );
}

export async function flush(): Promise<void> {
  await Promise.all([...pending.keys()].map(write));
}

/** Avisa quando outra janela muda alguma coisa. */
export function onStore(run: (key: string) => void): void {
  watchers.add(run);
}

export { emit };
