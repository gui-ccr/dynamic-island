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

// ------------------------------------------------------------------ Karaokê
// O LRCLIB só dá o início de cada linha. O tempo cantado da linha é estimado pelo tamanho
// do texto (~13 letras por segundo), sem passar do início da próxima linha; as palavras
// acendem uma a uma nesse intervalo. Pausou, para; adiantou a música, acompanha.

const MS_PER_CHAR = 75;

/** Quanto da linha `index` já foi cantado agora (0 a 1). */
export function lineProgress(lyrics: Lyrics, index: number, positionMs: number): number {
  const line = lyrics.lines[index];
  if (!line || line.time === null) return 0;
  const next = lyrics.lines.slice(index + 1).find((l) => l.time !== null);
  const gap = next?.time != null ? next.time - line.time : 5000;
  const sung = Math.max(600, Math.min(gap * 0.92, line.text.length * MS_PER_CHAR + 400));
  return Math.min(1, Math.max(0, (positionMs + 250 - line.time) / sung));
}

/** Põe o texto da linha em palavras (uma vez por linha) para o karaokê. */
export function karaokeText(el: HTMLElement, text: string): boolean {
  if (el.dataset.karaoke === text) return false;
  el.dataset.karaoke = text;
  const parts = text.split(/(\s+)/);
  el.replaceChildren(
    ...parts.map((part) => (/^\s+$/.test(part) || !part ? document.createTextNode(part) : h('span', { class: 'kw', text: part })))
  );
  return true;
}

/** Acende as palavras até `progress` (proporcional ao número de letras). */
export function karaokePaint(el: HTMLElement, progress: number): void {
  const words = el.querySelectorAll<HTMLElement>('.kw');
  const total = [...words].reduce((sum, w) => sum + (w.textContent?.length ?? 0), 0) || 1;
  let before = 0;
  const sungChars = progress * total;
  words.forEach((word) => {
    const len = word.textContent?.length ?? 0;
    const p = Math.min(1, Math.max(0, (sungChars - before) / (len || 1)));
    before += len;
    const value = p.toFixed(3);
    if (word.style.getPropertyValue('--kp') !== value) word.style.setProperty('--kp', value);
  });
}

/** Volta a linha para texto simples (quando deixa de ser a cantada). */
export function karaokeClear(el: HTMLElement, text: string): void {
  if (el.dataset.karaoke === undefined) return;
  delete el.dataset.karaoke;
  el.textContent = text;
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

/** Atualiza as linhas dentro de `root`, a parte da ilha que está à vista (15x por segundo). */
export function tickLyrics(key: string | undefined, positionMs: number, root: ParentNode = document): void {
  const lyrics = lyricsFor(key);
  const set = (selector: string, text: string) =>
    root.querySelectorAll(selector).forEach((el) => {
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
  set('.js-ly-prev', index > 0 ? textAt(lyrics, index - 1) : '');
  set('.js-ly-next', textAt(lyrics, index + 1));

  // Linha cantada (ilha fechada e aberta): karaokê palavra por palavra.
  const progress = index >= 0 ? lineProgress(lyrics, index, positionMs) : 0;
  const sing = (selector: string, text: string, karaoke: boolean) =>
    root.querySelectorAll<HTMLElement>(selector).forEach((el) => {
      // Linha comprida na ilha aberta: fonte menor para caber sem rolagem.
      if (el.classList.contains('ly-cur')) {
        el.classList.toggle('long', text.length > 45 && text.length <= 80);
        el.classList.toggle('very-long', text.length > 80);
      }
      if (!karaoke) {
        if (el.dataset.karaoke !== undefined || el.textContent !== text) {
          delete el.dataset.karaoke;
          el.textContent = text;
          el.classList.remove('ly-anim');
          void el.offsetWidth;
          el.classList.add('ly-anim');
        }
        return;
      }
      if (karaokeText(el, text)) {
        el.classList.remove('ly-anim');
        void el.offsetWidth;
        el.classList.add('ly-anim');
      }
      karaokePaint(el, progress);
    });
  // Antes da primeira linha e nos trechos sem voz: "♪" em vez de sumir.
  const text = index >= 0 ? textAt(lyrics, index) : '';
  const voiced = index >= 0 && lyrics.lines[index].text.trim() !== '';
  sing('.js-lyric', voiced ? text : '♪', voiced);
  sing('.js-ly-cur', voiced ? text : index >= 0 ? '♪' : textAt(lyrics, 0), voiced);
}
