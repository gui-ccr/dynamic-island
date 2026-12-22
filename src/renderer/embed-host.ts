// Quadro com as telas do painel (Rotina, bot, mapa mental, PC, menu do mouse) dentro da ilha.
import { h } from './dom';

type Inner = Window & { __panelGo?: (tab: string) => void; __panelRest?: () => void };

/** Depois de um tempo sem uso o quadro sai da memória. */
const KEEP_MS = 3 * 60_000;

let frame: HTMLIFrameElement | null = null;
let current: string | null = null;
let gone: number | undefined;

export function showEmbed(tab: string | null): void {
  if (tab === current) return;
  current = tab;
  window.clearTimeout(gone);
  const box = document.getElementById('embed') as HTMLElement;
  box.hidden = tab === null;
  if (tab === null) {
    (frame?.contentWindow as Inner | null)?.__panelRest?.();
    gone = window.setTimeout(() => {
      frame?.remove();
      frame = null;
    }, KEEP_MS);
    return;
  }
  if (frame) {
    // Ainda carregando: o `load` abaixo abre a aba certa.
    (frame.contentWindow as Inner | null)?.__panelGo?.(tab);
    return;
  }
  const created = h('iframe', { attrs: { src: `panel.html?tab=${tab}`, title: 'Painel' } });
  created.addEventListener('load', () => current && (created.contentWindow as Inner | null)?.__panelGo?.(current));
  frame = created;
  box.append(created);
}
