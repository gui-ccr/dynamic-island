// Card redimensionável da letra: a letra inteira, com a linha cantada em destaque e
// rolagem automática. Arraste pelo cabeçalho; redimensione pelas bordas.
import type { Lyrics, Track } from '../shared/types';
import { h, replace } from './dom';
import { karaokeClear, karaokePaint, karaokeText, lineAt, lineProgress } from './lyrics';
import { api } from './platform';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const linesEl = $<HTMLElement>('lc-lines');
const songEl = $<HTMLElement>('lc-song');
const artistEl = $<HTMLElement>('lc-artist');
const artEl = $<HTMLImageElement>('lc-art');

let track: Track | null = null;
let lyrics: Lyrics | null = null;
let thumbs = new Map<string, string>();
let current = -2;
let fontSize = Number(localStorageSafe('lc-font') ?? 18);
/** Você rolou a letra com o mouse: a rolagem automática pausa por uns segundos. */
let userScrollUntil = 0;

function localStorageSafe(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function applyFont(): void {
  fontSize = Math.max(12, Math.min(40, fontSize));
  document.documentElement.style.setProperty('--lc-font', `${fontSize}px`);
  localStorageSafe('lc-font', String(fontSize));
}

function position(): number {
  if (!track) return 0;
  const since = track.status === 'Playing' ? Date.now() - track.positionAt : 0;
  return track.position * 1000 + since;
}

function renderHead(): void {
  songEl.textContent = track?.title ?? 'Nada tocando';
  artistEl.textContent = track?.artist ?? '';
  const src = track ? thumbs.get(track.key) : undefined;
  if (src) artEl.src = src;
  else artEl.removeAttribute('src');
}

function renderLines(): void {
  current = -2;
  const valid = lyrics && track && lyrics.key === track.key && lyrics.lines.length;
  if (!valid) {
    replace(linesEl, h('div', { class: 'lc-empty', text: track ? 'Procurando a letra…' : 'Dê play numa música.' }));
    return;
  }
  replace(
    linesEl,
    ...(lyrics as Lyrics).lines.map((line, i) => h('div', { class: 'lc-line', text: line.text || '♪', attrs: { 'data-i': String(i) } }))
  );
  linesEl.classList.toggle('plain', !(lyrics as Lyrics).synced);
  tick();
}

function tick(): void {
  if (!lyrics || !track || lyrics.key !== track.key) return;
  const now = position();
  const index = lineAt(lyrics, now);
  const line = linesEl.querySelector<HTMLElement>(`.lc-line[data-i="${index}"]`);
  // Karaokê: as palavras da linha cantada acendem conforme a música.
  if (line && lyrics.lines[index].text.trim()) {
    karaokeText(line, lyrics.lines[index].text);
    karaokePaint(line, lineProgress(lyrics, index, now));
  }
  if (index === current) return;
  const previous = linesEl.querySelector<HTMLElement>(`.lc-line[data-i="${current}"]`);
  if (previous) karaokeClear(previous, lyrics.lines[current]?.text || '♪');
  current = index;
  linesEl.querySelectorAll('.lc-line.on').forEach((el) => el.classList.remove('on'));
  if (!line) return;
  line.classList.add('on');
  if (Date.now() > userScrollUntil) {
    linesEl.scrollTo({ top: line.offsetTop - linesEl.clientHeight / 2 + line.clientHeight / 2, behavior: 'smooth' });
  }
}

async function start(): Promise<void> {
  const init = await api.init();
  track = init.track;
  if (init.thumb) thumbs.set(init.thumb.key, init.thumb.dataUrl);
  lyrics = init.lyrics ?? null;
  applyFont();
  renderHead();
  renderLines();

  api.onTrack((next) => {
    const changed = next?.key !== track?.key;
    track = next;
    renderHead();
    if (changed) renderLines();
  });
  api.onThumb((thumb) => {
    thumbs.set(thumb.key, thumb.dataUrl);
    if (thumbs.size > 6) thumbs = new Map([...thumbs].slice(-6));
    renderHead();
  });
  api.onLyrics((next) => {
    lyrics = next;
    renderLines();
  });
}

$('lc-close').addEventListener('click', () => api.closeLyricsCard());
$('lc-bigger').addEventListener('click', () => {
  fontSize += 2;
  applyFont();
});
$('lc-smaller').addEventListener('click', () => {
  fontSize -= 2;
  applyFont();
});
linesEl.addEventListener('wheel', () => (userScrollUntil = Date.now() + 4000), { passive: true });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') api.closeLyricsCard();
});

// 15 quadros/s com a música tocando; parada, basta conferir de vez em quando.
let beat = 0;
setInterval(() => {
  beat += 1;
  if (track?.status === 'Playing' || beat % 8 === 0) tick();
}, 66);
void start();
