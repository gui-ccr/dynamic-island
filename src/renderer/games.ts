// Joguinhos com o bot: pega-anéis, jogo da velha e memória. Recordes ficam em `games`.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ACCESSORIES, GAMES, accent, botArt, botConfig, botSvg, type Mood } from './bot-core';
import { h, replace } from './dom';
import { icon } from './icons';
import { get, listen, loadStore, onStore, set } from './store';

interface Records {
  rings: number;
  wins: number;
  losses: number;
  draws: number;
  /** Melhor tempo da memória, em segundos (0 = nenhum). */
  memory: number;
}

const byId = (id: string) => document.getElementById(id) as HTMLElement;
const stage = byId('stage');
const records = (): Records => ({ rings: 0, wins: 0, losses: 0, draws: 0, memory: 0, ...get<Partial<Records>>('games', {}) });
const record = (patch: Partial<Records>) => set('games', { ...records(), ...patch });
const info = (text: string) => (byId('info').textContent = text);

let stop = () => {};

function look(mood: Mood) {
  const c = botConfig();
  return { color: c.color, eyes: c.eyes, accessory: c.accessory, mood };
}

function foot(mood: Mood, tip: string, again?: string): void {
  replace(byId('face'), botArt(look(mood)));
  byId('tip').textContent = tip;
  replace(byId('again'), again ? h('button', { class: 'go', text: 'De novo', attrs: { type: 'button' }, on: { click: () => open(again) } }) : null);
}

function open(id: string): void {
  stop();
  stop = () => {};
  const [key, label] = GAMES.find((g) => g[0] === id) ?? GAMES[0];
  byId('title').textContent = label;
  replace(
    byId('tabs'),
    ...GAMES.map(([g, text]) => h('button', { class: g === key ? 'on' : '', text, attrs: { type: 'button' }, on: { click: () => open(g) } }))
  );
  ({ rings, tictactoe, memory })[key as 'rings' | 'tictactoe' | 'memory']();
}

// ------------------------------------------------------------------ Pega-anéis

type Ring = { x: number; y: number; speed: number; kind: 'good' | 'bad' | 'gold' };

function rings(): void {
  const W = 380;
  const H = 360;
  const scale = Math.max(2, window.devicePixelRatio);
  const canvas = h('canvas', { css: { width: `${W}px`, height: `${H}px` } });
  canvas.width = W * scale;
  canvas.height = H * scale;
  replace(stage, canvas);
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  g.scale(scale, scale);
  const image = (mood: Mood) => {
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(botSvg(look(mood)))}`;
    return img;
  };
  const faces = { normal: image('normal'), happy: image('happy'), angry: image('angry') };
  const color = { good: accent(), bad: '#ff7463', gold: '#ffd36b' };
  const keys = new Set<string>();
  let [x, goal] = [W / 2, W / 2];
  let points = 0;
  let lives = 3;
  let falling: Ring[] = [];
  let last = performance.now();
  let nextAt = 0;
  let face: keyof typeof faces = 'normal';
  let faceUntil = 0;
  let frame = 0;

  const score = () => info(`${points} pts · ${'♥'.repeat(lives)} · recorde ${records().rings}`);
  score();
  foot('happy', 'Ande com o mouse ou ← →. Pegue os anéis da cor do tema e os dourados. Fuja dos vermelhos.');
  canvas.addEventListener('pointermove', (e) => (goal = e.clientX - canvas.getBoundingClientRect().left));
  const quit = new AbortController();
  window.addEventListener('keydown', (e) => keys.add(e.key), { signal: quit.signal });
  window.addEventListener('keyup', (e) => keys.delete(e.key), { signal: quit.signal });

  const step = (t: number) => {
    const dt = Math.min(50, t - last) / 1000;
    last = t;
    if (keys.has('ArrowLeft')) goal -= 420 * dt;
    if (keys.has('ArrowRight')) goal += 420 * dt;
    goal = Math.max(30, Math.min(W - 30, goal));
    x += (goal - x) * Math.min(1, dt * 14);
    if (t > nextAt) {
      const roll = Math.random();
      const kind = roll > 0.95 ? 'gold' : roll < 0.22 + Math.min(0.18, points / 200) ? 'bad' : 'good';
      falling.push({ kind, x: 20 + Math.random() * (W - 40), y: -16, speed: (90 + Math.random() * 60) * (1 + points / 25) });
      nextAt = t + Math.max(260, 900 - points * 12);
    }
    g.clearRect(0, 0, W, H);
    g.lineWidth = 5;
    falling = falling.filter((r) => {
      r.y += r.speed * dt;
      g.strokeStyle = color[r.kind];
      g.beginPath();
      g.arc(r.x, r.y, r.kind === 'gold' ? 11 : 9, 0, Math.PI * 2);
      g.stroke();
      if (r.y <= H - 64 || r.y >= H - 20 || Math.abs(r.x - x) >= 34) return r.y < H + 20;
      if (r.kind === 'bad') lives--;
      else points += r.kind === 'gold' ? 3 : 1;
      face = r.kind === 'bad' ? 'angry' : 'happy';
      faceUntil = t + 500;
      score();
      return false;
    });
    if (t > faceUntil) face = 'normal';
    if (faces[face].complete) g.drawImage(faces[face], x - 36, H - 78, 72, 72);
    if (lives > 0) frame = requestAnimationFrame(step);
    else end();
  };
  const end = () => {
    const best = points > records().rings;
    if (best) record({ rings: points });
    score();
    stage.append(
      h('div', { class: 'over' }, botArt(look(best ? 'happy' : 'normal')), h('b', { text: `${points} ${points === 1 ? 'ponto' : 'pontos'}` }), h('span', { text: best ? 'Recorde novo! 🎉' : `Recorde: ${records().rings}` }))
    );
    foot(best ? 'happy' : 'normal', best ? 'Mandou muito bem!' : 'Mais uma?', 'rings');
  };
  frame = requestAnimationFrame(step);
  stop = () => {
    cancelAnimationFrame(frame);
    quit.abort();
  };
}

// ------------------------------------------------------------------ Jogo da velha

const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

function tictactoe(): void {
  const board: ('' | 'x' | 'o')[] = Array(9).fill('');
  const { name } = botConfig();
  let yours = true;
  let timer: number | undefined;
  const won = (b: string[], who: string) => LINES.find((l) => l.every((i) => b[i] === who));
  const score = () => {
    const r = records();
    info(`Você ${r.wins} × ${r.losses} ${name}${r.draws ? ` · ${r.draws} empates` : ''}`);
  };

  /** Ganha se puder, quase sempre bloqueia, prefere centro e cantos. Dá para vencer. */
  const choose = () => {
    const free = board.flatMap((v, i) => (v ? [] : [i]));
    const finishing = (who: 'x' | 'o') => free.find((i) => won(board.map((v, j) => (j === i ? who : v)), who));
    return (
      finishing('o') ??
      (Math.random() < 0.85 ? finishing('x') : undefined) ??
      (Math.random() < 0.75 ? [4, 0, 2, 6, 8].find((i) => free.includes(i)) : undefined) ??
      free[Math.floor(Math.random() * free.length)]
    );
  };
  const finish = (): boolean => {
    const line = won(board, 'x') ?? won(board, 'o');
    if (!line && !board.every(Boolean)) return false;
    yours = false;
    const r = records();
    if (!line) {
      record({ draws: r.draws + 1 });
      foot('normal', 'Empate! Deu velha.', 'tictactoe');
    } else if (board[line[0]] === 'x') {
      record({ wins: r.wins + 1 });
      foot('angry', 'Você ganhou! 🎉 Quero revanche.', 'tictactoe');
    } else {
      record({ losses: r.losses + 1 });
      foot('happy', `${name} ganhou! 😎`, 'tictactoe');
    }
    score();
    paint(line);
    return true;
  };
  const put = (i: number) => {
    board[i] = 'x';
    yours = false;
    paint();
    if (finish()) return;
    foot('thinking', 'Hum, deixa eu ver…');
    timer = window.setTimeout(() => {
      board[choose()] = 'o';
      yours = true;
      paint();
      if (!finish()) foot('normal', 'Sua vez.');
    }, 650);
  };
  const paint = (line?: number[]) =>
    replace(
      stage,
      h(
        'div',
        { class: 'board' },
        ...board.map((v, i) => {
          const cell = h('button', { class: `${v}${line?.includes(i) ? ' win' : ''}`, text: v === 'x' ? '✕' : v === 'o' ? '○' : '', attrs: { type: 'button', 'aria-label': `Casa ${i + 1}${v ? `: ${v}` : ''}` }, on: { click: () => put(i) } });
          cell.disabled = !!v || !yours;
          return cell;
        })
      )
    );
  score();
  paint();
  foot('happy', 'Você é o ✕ e começa.');
  stop = () => window.clearTimeout(timer);
}

// ------------------------------------------------------------------ Memória

function memory(): void {
  const deck = [...ACCESSORIES, ...ACCESSORIES].map(([id]) => id).filter((id) => id !== 'none');
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  const time = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  let started = 0;
  let pairs = 0;
  let first = -1;
  let locked = false;
  let ticker: number | undefined;
  let flip: number | undefined;
  const seconds = () => (started ? Math.floor((Date.now() - started) / 1000) : 0);
  const score = () => info(`${time(seconds())} · ${pairs}/6${records().memory ? ` · melhor ${time(records().memory)}` : ''}`);

  const cards = deck.map((accessory, i) =>
    h('button', { attrs: { type: 'button', 'aria-label': `Carta ${i + 1}` }, on: { click: () => turn(i) } }, h('span', { class: 'inner' }, h('span', { class: 'front' }, h('i'), h('i')), h('span', { class: 'back' }, botArt({ ...look('normal'), accessory }))))
  );
  const turn = (i: number) => {
    if (locked || i === first || cards[i].classList.contains('ok')) return;
    if (!started) {
      started = Date.now();
      ticker = window.setInterval(score, 500);
    }
    cards[i].classList.add('up');
    if (first < 0) {
      first = i;
      return;
    }
    const pair = [cards[first], cards[i]];
    const match = deck[first] === deck[i];
    first = -1;
    if (!match) {
      locked = true;
      foot('thinking', 'Essa não era…');
      flip = window.setTimeout(() => {
        pair.forEach((c) => c.classList.remove('up'));
        locked = false;
      }, 750);
      return;
    }
    pair.forEach((c) => c.classList.add('ok'));
    pairs++;
    if (pairs < 6) {
      foot('happy', ['Boa!', 'Achou!', 'Que memória!'][pairs % 3]);
      return score();
    }
    window.clearInterval(ticker);
    const total = Math.max(1, seconds());
    const best = !records().memory || total < records().memory;
    if (best) record({ memory: total });
    score();
    foot('happy', `Terminou em ${time(total)}.${best ? ' Recorde novo! 🎉' : ''}`, 'memory');
  };
  replace(stage, h('div', { class: 'deck' }, ...cards));
  score();
  foot('normal', 'Ache os pares de acessórios.');
  stop = () => {
    window.clearInterval(ticker);
    window.clearTimeout(flip);
  };
}

async function start(): Promise<void> {
  const close = () => void getCurrentWindow().close();
  byId('close').append(icon('x'));
  byId('close').addEventListener('click', close);
  window.addEventListener('keydown', (e) => e.key === 'Escape' && close());
  await loadStore();
  const theme = () => document.documentElement.style.setProperty('--acc', accent());
  theme();
  onStore((key) => key === 'accent' && theme());
  void listen<string>('games:open', ({ payload }) => open(payload));
  open(new URLSearchParams(location.search).get('game') ?? 'rings');
}

void start();
