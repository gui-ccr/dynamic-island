// O bot: opções, valores padrão e o desenho (SVG feito aqui, sem imagens).
// O rosto é uma ilha: a mesma pílula preta do topo da tela, com dois olhos em cápsula.
import { emit, get, native, set } from './store';

export const COLORS: [id: string, label: string, top: string, bottom: string][] = [
  ['graphite', 'Grafite', '#3a3c44', '#1d1e23'],
  ['white', 'Branco', '#f6f5f0', '#cfcdc4'],
  ['lime', 'Verde-limão', '#cbee6a', '#86a92c'],
  ['orange', 'Laranja', '#e58350', '#a94f24'],
  ['ice', 'Azul gelo', '#9ac0e2', '#5a80a8'],
  ['sand', 'Areia', '#d8c7a4', '#a08c66'],
  ['grape', 'Uva', '#a795f5', '#6756c4'],
];

/** O primeiro acompanha a cor do tema. */
export const EYES: [id: string, color: string][] = [
  ['theme', ''],
  ['white', '#f5f5f2'],
  ['orange', '#ffa066'],
  ['ice', '#a6d6ff'],
  ['pink', '#ff94cb'],
];

export const ACCESSORIES: [Accessory, string][] = [
  ['none', 'Nenhum'],
  ['headphones', 'Fone'],
  ['cap', 'Boné'],
  ['glasses', 'Óculos'],
  ['beanie', 'Gorro'],
  ['leaf', 'Folhinha'],
  ['tie', 'Gravatinha'],
];

export const MOODS: [Mood, string][] = [
  ['normal', 'Normal'],
  ['happy', 'Feliz'],
  ['angry', 'Bravo'],
  ['asleep', 'Dormindo'],
  ['listening', 'Ouvindo'],
  ['thinking', 'Pensando'],
];

export const GAMES: [id: string, label: string][] = [
  ['rings', 'Pega-anéis'],
  ['tictactoe', 'Jogo da velha'],
  ['memory', 'Memória'],
];

export const SIZES = { s: 76, m: 96, l: 124 } as const;
export const ACCENTS = ['#c8f169', '#ff9a5a', '#8ecbff', '#b39bff', '#ff8dc0', '#ffd84d', '#5fe3c0', '#ff6b5e', '#d8c7a4', '#f1f0ea'];

export type Mood = 'normal' | 'happy' | 'angry' | 'asleep' | 'listening' | 'thinking';
export type Accessory = 'none' | 'headphones' | 'cap' | 'glasses' | 'beanie' | 'leaf' | 'tie';
export type Corner = 'tl' | 't' | 'tr' | 'l' | 'r' | 'bl' | 'b' | 'br';

export interface BotConfig {
  on: boolean;
  name: string;
  color: string;
  eyes: string;
  accessory: Accessory;
  grumpy: boolean;
  size: keyof typeof SIZES;
  place: 'bar' | 'corner' | 'free';
  corner: Corner;
  x: number | null;
  y: number | null;
  /** Some quando há algo em tela cheia. */
  dodge: boolean;
  play: boolean;
  playEvery: number;
  invite: boolean;
  care: {
    water: { on: boolean; every: number };
    stretch: { on: boolean; every: number };
    eyes: { on: boolean; every: number };
    meals: { on: boolean; at: string };
    from: string;
    to: string;
  };
  daily: { text: string; time: string }[];
  watch: { download: boolean; program: string; sameApp: number; heat: boolean };
  memoryOn: boolean;
}

export const DEFAULTS: BotConfig = {
  on: true,
  name: 'Nino',
  color: 'graphite',
  eyes: 'theme',
  accessory: 'none',
  grumpy: true,
  size: 'm',
  place: 'bar',
  corner: 'br',
  x: null,
  y: null,
  dodge: true,
  play: true,
  playEvery: 30,
  invite: true,
  care: {
    water: { on: true, every: 60 },
    stretch: { on: true, every: 50 },
    eyes: { on: false, every: 20 },
    meals: { on: false, at: '12:30, 19:30' },
    from: '08:00',
    to: '22:00',
  },
  daily: [],
  watch: { download: true, program: '', sameApp: 120, heat: true },
  memoryOn: true,
};

type Plain = Record<string, unknown>;
const isPlain = (v: unknown): v is Plain => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Completa o que foi salvo com o padrão, em todos os níveis. */
function fill<T>(base: T, saved: unknown): T {
  if (!isPlain(base) || !isPlain(saved)) return (saved ?? base) as T;
  const out: Plain = { ...saved };
  for (const [key, value] of Object.entries(base)) out[key] = saved[key] === undefined ? value : fill(value, saved[key]);
  return out as T;
}

export const botConfig = (): BotConfig => structuredClone(fill(DEFAULTS, get('bot', {})));

export function saveBot(patch: Partial<BotConfig>): BotConfig {
  const before = botConfig();
  const next = { ...before, ...patch };
  set('bot', next);
  if (next.on !== before.on) void native('bot_power', { on: next.on });
  return next;
}

export const accent = () => get('accent', ACCENTS[0]);

export interface Say {
  /** Trechos entre ** ** saem em destaque. */
  text?: string;
  mood?: Mood;
  buttons?: [action: string, label: string][];
  ms?: number;
}
export const botSay = (say: Say) => void emit('bot:say', say);

// ------------------------------------------------------------------ Desenho

const BODY = 'M60 24C88 24 102 47 102 75V98C102 109 91 110 86.500 102.500 82 95 77.500 95 73 102.500 68 110 52 110 47 102.500 42.500 95 38 95 33.500 102.500 29 110 18 109 18 98V75C18 47 32 24 60 24Z';

function face(mood: Mood, e: string): string {
  const line = `fill="none" stroke="${e}" stroke-width="5" stroke-linecap="round"`;
  switch (mood) {
    case 'happy':
      return `<path d="M39 70q6-10 12 0M69 70q6-10 12 0" ${line}/><path d="M55 73q5 5 10 0" ${line.replace('"5"', '"3"')}/>`;
    case 'angry':
      return `<path d="M40 60l11 5v7h-11zM80 60l-11 5v7h11z" fill="${e}" stroke="${e}" stroke-width="2" stroke-linejoin="round"/>`;
    case 'asleep':
      return `<path d="M39 66q6 6 12 0M69 66q6 6 12 0" ${line.replace('"5"', '"4"')} opacity=".75"/>`;
    case 'thinking':
      return `<rect x="45" y="55" width="8" height="12" rx="4" fill="${e}"/><rect x="73" y="55" width="8" height="12" rx="4" fill="${e}"/>`;
    default:
      return `<rect x="41" y="58" width="8" height="16" rx="4" fill="${e}"/><rect x="71" y="58" width="8" height="16" rx="4" fill="${e}"/>`;
  }
}

function around(mood: Mood, e: string): string {
  const stroke = `fill="none" stroke-width="3" stroke-linecap="round"`;
  if (mood === 'angry') return `<path d="M96 20c5-1 7-6 4-10M104 27c5 2 10-1 11-6" stroke="#ff7d5c" ${stroke}/>`;
  if (mood === 'asleep') return `<path d="M94 24h9l-9 10h9M108 8h6l-6 7h6" stroke="${e}" stroke-linejoin="round" ${stroke}/>`;
  if (mood === 'thinking') return `<g fill="${e}"><circle cx="97" cy="27" r="2.500"/><circle cx="104" cy="18" r="3.500"/><circle cx="113" cy="8" r="5"/></g>`;
  if (mood === 'listening') return `<path d="M8 58q-6 9 0 18M112 58q6 9 0 18" stroke="${e}" ${stroke}/>`;
  return '';
}

function wear(item: Accessory, e: string): string {
  switch (item) {
    case 'headphones':
      return `<path d="M17 66C15 6 105 6 103 66" fill="none" stroke="#141416" stroke-width="7"/><rect x="8" y="56" width="17" height="25" rx="7" fill="#141416"/><rect x="95" y="56" width="17" height="25" rx="7" fill="#141416"/><path d="M13 63v11M107 63v11" stroke="${e}" stroke-width="3" stroke-linecap="round"/>`;
    case 'cap':
      return `<path d="M29 42C33 12 87 12 91 42Z" fill="#17181c"/><path d="M62 36c22-2 44 2 50 10-14 1-34 0-50-3z" fill="#26282e"/><rect x="52" y="25" width="16" height="7" rx="3.500" fill="${e}"/>`;
    case 'glasses':
      return `<g fill="${e}" fill-opacity=".14" stroke="#e9e9e4" stroke-width="3"><circle cx="45" cy="66" r="14"/><circle cx="75" cy="66" r="14"/></g><path d="M59 64q1-2 2 0" stroke="#e9e9e4" stroke-width="3" fill="none"/>`;
    case 'beanie':
      return `<path d="M28 42C30 8 90 8 92 42Z" fill="#3f6f8f"/><path d="M44 18l6 20M60 14v24M76 18l-6 20" stroke="#31586f" stroke-width="3"/><rect x="24" y="37" width="72" height="11" rx="5.500" fill="#e8e4d8"/><circle cx="60" cy="13" r="7.500" fill="#e8e4d8"/>`;
    case 'leaf':
      return `<path d="M60 26C59 18 61 13 64 9" fill="none" stroke="#4f8a34" stroke-width="3" stroke-linecap="round"/><path d="M63 12C66-1 82-3 91 3 88 15 74 20 63 12Z" fill="#83c653"/><path d="M66 11q10-1 18-6" fill="none" stroke="#4f8a34" stroke-width="1.500"/>`;
    case 'tie':
      return `<path d="M60 91l-15-7v14zM60 91l15-7v14z" fill="${e}" stroke="${e}" stroke-width="2" stroke-linejoin="round"/><circle cx="60" cy="91" r="4.500" fill="#141416"/>`;
    default:
      return '';
  }
}

let serial = 0;

export interface Look {
  color?: string;
  eyes?: string;
  accessory?: Accessory;
  mood?: Mood;
}

/** O texto do SVG. Só entram constantes deste arquivo e a cor do tema (validada). */
export function botSvg(look: Look): string {
  const id = `bot${++serial}`;
  const [, , top, bottom] = COLORS.find((c) => c[0] === look.color) ?? COLORS[0];
  const theme = /^#[0-9a-f]{6}$/i.test(accent()) ? accent() : ACCENTS[0];
  const e = EYES.find((x) => x[0] === look.eyes)?.[1] || theme;
  const mood = look.mood ?? 'normal';
  return `<svg xmlns="http://www.w3.org/2000/svg" class="bot-art" viewBox="-6 -8 132 132" aria-hidden="true">
<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>
<ellipse cx="60" cy="117" rx="32" ry="3.500" fill="#000" opacity=".28"/>
<path d="M20 74q-13 3-10 16M100 74q13 3 10 16" fill="none" stroke="${bottom}" stroke-width="8" stroke-linecap="round"/>
<path d="${BODY}" fill="url(#${id})"/>
<path d="M33 47Q41 33 57 31" fill="none" stroke="#fff" stroke-opacity=".32" stroke-width="4" stroke-linecap="round"/>
<rect x="28" y="49" width="64" height="34" rx="17" fill="#08080a"/>
<g class="bot-eyes">${face(mood, e)}</g>${wear(look.accessory ?? 'none', e)}${around(mood, e)}
</svg>`;
}

export function botArt(look: Look, className = ''): SVGSVGElement {
  const template = document.createElement('template');
  template.innerHTML = botSvg(look);
  const svg = template.content.firstElementChild as SVGSVGElement;
  if (className) svg.classList.add(...className.split(' '));
  return svg;
}
