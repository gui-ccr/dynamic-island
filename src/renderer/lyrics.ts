// Letra da música tocando (LRCLIB, buscada pelo app nativo). Três formas de ver, cada uma
// opcional: uma linha na ilha fechada, a letra na ilha aberta e um card redimensionável.
import type { Lyrics } from '../shared/types';
import { h } from './dom';

let current: Lyrics | null = null;

export function setLyrics(lyrics: Lyrics | null): void {
  current = lyrics;
}

/** Letra da faixa `key`, se já chegou. */
export function lyricsFor(key: string | undefined): Lyrics | null {
  return current && key && current.key === key && current.lines.length ? current : null;
}

/** Letra sincronizada da faixa: só ela serve para a linha da ilha fechada. */
export function syncedLyricsFor(key: string | undefined): Lyrics | null {
  const lyrics = lyricsFor(key);
  return lyrics?.synced ? lyrics : null;
}

/** Índice da linha cantada agora (letra sincronizada), ou -1. */
export function lineAt(lyrics: Lyrics, positionMs: number): number {
  if (!lyrics.synced) return -1;
  let index = -1;
  for (let i = 0; i < lyrics.lines.length; i++) {
    const time = lyrics.lines[i].time;
    if (time !== null && time <= positionMs + 250) index = i;
    else if (time !== null) break;
  }
  return index;
}

function textAt(lyrics: Lyrics, index: number): string {
  const line = lyrics.lines[index];
  return line ? line.text || '♪' : '';
}

/** Linha da ilha fechada. */
export function compactLyric(): HTMLElement {
  return h('span', { class: 'c-lyric js-lyric' });
}

/** Letra na ilha aberta: linha anterior, atual (grande) e próxima. */
export function lyricsView(lyrics: Lyrics): HTMLElement {
  if (!lyrics.synced) {
    return h(
      'div',
      { class: 'ly ly-plain' },
      ...lyrics.lines.slice(0, 60).map((line) => h('div', { class: 'ly-line', text: line.text || ' ' }))
    );
  }
  return h(
    'div',
    { class: 'ly' },
    h('div', { class: 'ly-prev js-ly-prev' }),
    h('div', { class: 'ly-cur js-ly-cur' }),
    h('div', { class: 'ly-next js-ly-next' })
  );
}

/** Atualiza as linhas visíveis (chamado várias vezes por segundo). */
export function tickLyrics(key: string | undefined, positionMs: number): void {
  const lyrics = lyricsFor(key);
  const set = (selector: string, text: string) =>
    document.querySelectorAll(selector).forEach((el) => {
      if (el.textContent !== text) {
        el.textContent = text;
        el.classList.remove('ly-anim');
        void (el as HTMLElement).offsetWidth;
        el.classList.add('ly-anim');
      }
    });
  if (!lyrics) {
    set('.js-lyric', '');
    return;
  }
  const index = lineAt(lyrics, positionMs);
  // Antes da primeira linha e nos trechos sem voz: "♪" em vez de sumir.
  set('.js-lyric', index >= 0 ? textAt(lyrics, index) : '♪');
  set('.js-ly-prev', index > 0 ? textAt(lyrics, index - 1) : '');
  set('.js-ly-cur', index >= 0 ? textAt(lyrics, index) : textAt(lyrics, 0));
  set('.js-ly-next', textAt(lyrics, index + 1));
}
