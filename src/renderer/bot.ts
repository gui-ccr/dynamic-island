// O bot na tela: balão, menu, arrastar, lembretes, foco, brincadeiras e a vigia do PC.
import { getCurrentWindow, currentMonitor } from '@tauri-apps/api/window';
import { parseCalendar } from '../shared/ical';
import type { CalendarEvent } from '../shared/types';
import { GAMES, SIZES, accent, botArt, botConfig, saveBot, type BotConfig, type Mood, type Say } from './bot-core';
import { Watcher, inWindow, isDue, type Alert, type WatchSample } from './bot-rules';
import { h, replace } from './dom';
import * as rt from './routine';
import { get, listen, loadStore, native, onStore, set } from './store';

type Point = [x: number, y: number];
type Buttons = [action: string, label: string][];
interface Message {
  text: string;
  buttons?: Buttons;
  ms: number;
  mood?: Mood;
  /** true = já tratei o clique. */
  on?: (action: string) => boolean | void;
}
/** O que já foi feito hoje; recomeça a cada dia. */
interface BotDay {
  date: string;
  off: string[];
  shown: string[];
  invites: number;
  noInvites: boolean;
}

const byId = (id: string) => document.getElementById(id) as HTMLElement;
const actor = byId('actor');
const body = byId('body');
const bubble = byId('bubble');
const clockEl = byId('clock');
const root = document.documentElement.style;
const win = getCurrentWindow();

const W = 520;
const H = 320;
const MIN = 60_000;
const wait = (ms: number) => new Promise<void>((done) => window.setTimeout(done, ms));
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];

let config: BotConfig;
let idle = 0;
let mood: Mood | null = null;
let moodTimer: number | undefined;
let angryUntil = 0;
let bubbleTimer: number | undefined;
let current: Message | null = null;
let queue: Message[] = [];
let playing = false;
let dragging = false;
let focus: { until: number; rest: boolean } | null = null;
let events: CalendarEvent[] = [];
let drawn = '';
const used: Record<'water' | 'stretch' | 'eyes', number> = { water: 0, stretch: 0, eyes: 0 };

// ------------------------------------------------------------------ Aparência

const size = () => SIZES[config.size];
const loose = () => config.place !== 'bar';
/** Centro dele na janela (os mesmos números de bot.css e bot.rs). */
const center = (): Point => (loose() ? [260, 160] : [160, 16 + size() / 2]);

function paint(): void {
  const now: Mood = Date.now() < angryUntil ? 'angry' : (mood ?? (idle > 600 ? 'asleep' : 'normal'));
  document.body.classList.toggle('loose', loose());
  document.body.classList.toggle('asleep', now === 'asleep');
  document.body.classList.toggle('angry', now === 'angry');
  root.setProperty('--acc', accent());
  root.setProperty('--size', `${size()}px`);
  const key = [config.color, config.eyes, config.accessory, accent(), now].join();
  if (key === drawn) return;
  drawn = key;
  body.replaceChildren(botArt({ color: config.color, eyes: config.eyes, accessory: config.accessory, mood: now }));
  body.setAttribute('aria-label', config.name);
}

function feel(next: Mood, ms: number): void {
  mood = next;
  paint();
  window.clearTimeout(moodTimer);
  moodTimer = window.setTimeout(() => {
    mood = null;
    paint();
  }, ms);
}

/** Diz ao lado nativo qual pedaço da janela recebe cliques; o resto deixa passar. */
function area(): void {
  const parts = [actor, ...(current ? [bubble] : []), ...(focus ? [clockEl] : [])].map((el) => el.getBoundingClientRect());
  const x = Math.min(...parts.map((r) => r.left));
  const y = Math.min(...parts.map((r) => r.top));
  void native('bot_area', { x, y, w: Math.max(...parts.map((r) => r.right)) - x, h: Math.max(...parts.map((r) => r.bottom)) - y });
}

/** Para que lado o balão abre, conforme a metade da tela em que ele está. */
async function side(): Promise<void> {
  if (!loose()) return;
  try {
    const [pos, monitor] = await Promise.all([win.outerPosition(), currentMonitor()]);
    if (!monitor) return;
    const s = monitor.scaleFactor;
    document.body.classList.toggle('left', pos.x + 260 * s > monitor.position.x + monitor.size.width / 2);
    document.body.classList.toggle('up', pos.y + 160 * s > monitor.position.y + monitor.size.height * 0.6);
  } catch (error) {
    console.warn('[lado do balão]', error);
  }
}

function sendPlace(): void {
  const { place: mode, corner, x, y, dodge } = config;
  void native('bot_place', { place: { mode, corner, x, y, dodge } });
  window.setTimeout(() => void side().then(area), 700);
}

// ------------------------------------------------------------------ Balão

function hush(): void {
  window.clearTimeout(bubbleTimer);
  current = null;
  bubble.classList.remove('on');
  window.setTimeout(area, 220);
}

/** Mostra agora, no lugar do que estiver aberto. */
function say(text: string, ms = 2600, buttons?: Buttons, on?: Message['on'], look?: Mood): void {
  const message: Message = { text, ms, buttons, on, mood: look };
  window.clearTimeout(bubbleTimer);
  current = message;
  if (look) feel(look, 4000);
  // **destaque**: o texto nunca vira HTML.
  const parts = text.split('**').map((part, i) => (i % 2 ? h('b', { text: part }) : part));
  replace(
    bubble,
    h('div', { css: { 'white-space': 'pre-line' } }, ...parts),
    buttons &&
      h(
        'div',
        { class: 'buttons' },
        ...buttons.map(([action, label]) =>
          h('button', {
            text: label,
            attrs: { type: 'button' },
            on: {
              click: () => {
                hush();
                if (!message.on?.(action)) act(action);
              },
            },
          })
        )
      )
  );
  void side().then(() => {
    bubble.classList.add('on');
    window.requestAnimationFrame(area);
  });
  bubbleTimer = window.setTimeout(hush, ms);
}

/** Aviso: espera a vez se ele estiver ocupado ou escondido. */
function tell(text: string, ms: number, buttons?: Buttons, on?: Message['on'], look: Mood = 'happy'): void {
  if (queue.length < 6) queue.push({ text, ms, buttons, on, mood: look });
  void next();
}

async function next(): Promise<void> {
  if (!queue.length || current || playing || dragging) return;
  // Escondido (tela cheia, painel aberto): guarda para quando ele voltar.
  if (!(await win.isVisible().catch(() => true)) || current) return;
  const m = queue.shift();
  if (m) say(m.text, m.ms, m.buttons, m.on, m.mood);
}

// ------------------------------------------------------------------ Ações

function act(action: string): void {
  if (action.startsWith('game:')) {
    void native('games_open', { game: action.slice(5) });
    say('Boa sorte! 🍀', 1500);
    return;
  }
  switch (action) {
    case 'summary':
      return daySummary();
    case 'games':
      return say('Qual vai ser?', 20_000, [...GAMES.map(([id, label]): [string, string] => [`game:${id}`, label]), ['close', 'Agora não']]);
    case 'focus':
      return startFocus(25);
    case 'stop-focus':
      return stopFocus();
    case 'customize':
      void native('panel_open', { tab: 'bot' });
      return;
    case 'downloads':
      void native('open_downloads_folder');
      return;
    case 'hide':
      saveBot({ on: false });
  }
}

function menu(): void {
  if (focus) {
    say(`${focus.rest ? 'Pausa' : 'Foco'}: faltam **${clockText()}**.`, 8000, [['close', 'Continuar'], ['stop-focus', focus.rest ? 'Encerrar a pausa' : 'Parar o foco']]);
    return;
  }
  const hour = new Date().getHours();
  const hi = hour < 5 || hour >= 18 ? 'Boa noite' : hour < 12 ? 'Bom dia' : 'Boa tarde';
  say(`${hi}! **O que vamos fazer?**`, 9000, [
    ['summary', 'Resumo do dia'],
    ['games', 'Joguinhos'],
    ['focus', 'Foco 25 min'],
    ['customize', 'Me personalizar'],
    ['hide', 'Ocultar'],
  ]);
}

/** Lembretes e agenda de hoje, no balão e em voz alta. */
function daySummary(): void {
  const today = rt.dayKey();
  const now = rt.clock();
  const items = [
    ...rt.reminders().filter((r) => r.date === today && !r.done).map((r) => ({ time: r.time, text: r.text })),
    ...events.filter((e) => rt.dayKey(new Date(e.start)) === today).map((e) => ({ time: e.allDay ? '' : rt.clock(new Date(e.start)), text: e.title })),
  ]
    .filter((x) => !x.time || x.time >= now)
    .sort((a, b) => a.time.localeCompare(b.time));
  const trained = rt.gym()[today] === 1;
  const lines = items.slice(0, 4).map((x) => `${x.time || 'Hoje'} · ${x.text}`);
  if (items.length > 4) lines.push(`e mais ${items.length - 4}`);
  const intro = items.length ? `Hoje você tem **${items.length} ${items.length === 1 ? 'coisa' : 'coisas'}**` : 'Nada marcado para o resto do dia.';
  const gymLine = trained ? 'Treino de hoje: feito 💪' : 'Treino de hoje: ainda não marcado.';
  say([intro, ...lines, gymLine].join('\n'), 14_000, [['close', 'Valeu']]);
  speak(`${items.length ? `Hoje você tem ${items.length === 1 ? 'uma coisa' : `${items.length} coisas`}. ${items.slice(0, 4).map((x) => `${x.time ? `Às ${x.time}, ` : ''}${x.text}`).join('. ')}.` : 'Nada marcado para o resto do dia.'} ${trained ? 'O treino de hoje já está feito.' : ''}`);
}

function speak(text: string): void {
  if (!('speechSynthesis' in window)) return;
  const voice = new SpeechSynthesisUtterance(text);
  voice.lang = 'pt-BR';
  // Só vozes instaladas no PC: as online mandariam o texto para fora.
  const local = speechSynthesis.getVoices().find((v) => v.localService && v.lang.startsWith('pt'));
  if (!local) return;
  voice.voice = local;
  speechSynthesis.cancel();
  speechSynthesis.speak(voice);
}

// ------------------------------------------------------------------ Foco

function clockText(): string {
  const left = Math.max(0, Math.ceil(((focus?.until ?? 0) - Date.now()) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

function startFocus(min: number, rest = false): void {
  focus = { until: Date.now() + min * MIN, rest };
  clockEl.classList.add('on');
  clockEl.textContent = clockText();
  say(rest ? `☕ **${min} min de pausa.** Respira.` : `⏳ **Foco por ${min} min.** Eu aviso quando acabar.`);
}

function stopFocus(): void {
  focus = null;
  clockEl.classList.remove('on');
  area();
}

function tickFocus(): void {
  if (!focus) return;
  clockEl.textContent = clockText();
  if (Date.now() < focus.until) return;
  const { rest } = focus;
  stopFocus();
  if (rest) tell('Pausa encerrada. **Mais uma rodada?**', 60_000, [['focus', 'Foco 25 min'], ['close', 'Agora não']]);
  else tell('🎉 **Acabou o foco!** Que tal 5 min de pausa?', 60_000, [['rest', 'Pausa de 5 min'], ['close', 'Agora não']], (a) => (a === 'rest' ? (startFocus(5, true), true) : false));
}

// ------------------------------------------------------------------ Lembretes

function day(): BotDay {
  const saved = get<BotDay | null>('botDay', null);
  const date = rt.dayKey();
  return saved?.date === date ? saved : { date, off: [], shown: [], invites: 0, noInvites: false };
}

/** Marca como avisado hoje; false se já estava. */
function once(key: string): boolean {
  const d = day();
  if (d.shown.includes(key)) return false;
  set('botDay', { ...d, shown: [...d.shown, key] });
  return true;
}

function remind(text: string, done?: () => void): void {
  tell(`⏰ **${text.replaceAll('**', '')}**`, 5 * MIN, [['done', 'Feito'], ['later', 'Daqui 15 min']], (action) => {
    if (action === 'done') done?.();
    if (action === 'later') window.setTimeout(() => remind(text, done), 15 * MIN);
    return true;
  });
}

const CARE = {
  water: { text: '💧 **Hora da água!** Um copo já ajuda.', yes: 'Bebi' },
  stretch: { text: '🙆 **Levanta um pouco?** Estica as costas e os ombros.', yes: 'Alonguei' },
  eyes: { text: '👀 **Descanse os olhos:** olhe para longe por 20 segundos.', yes: 'Ok' },
} as const;

function tickCare(stepMs: number): void {
  const { care } = config;
  const now = rt.clock();
  if (inWindow(now, care.from, care.to)) {
    for (const kind of ['water', 'stretch', 'eyes'] as const) {
      const option = care[kind];
      if (!option.on || day().off.includes(kind)) {
        used[kind] = 0;
        continue;
      }
      if (idle < 120) used[kind] += stepMs;
      if (used[kind] < option.every * MIN) continue;
      used[kind] = 0;
      const buttons: Buttons = [['ok', CARE[kind].yes], ...(kind === 'eyes' ? [] : ([['later', 'Daqui 15 min'], ['off', 'Hoje não']] as Buttons))];
      tell(CARE[kind].text, kind === 'eyes' ? 25_000 : 2 * MIN, buttons, (action) => {
        if (action === 'later') used[kind] = Math.max(0, option.every - 15) * MIN;
        if (action === 'off') set('botDay', { ...day(), off: [...day().off, kind] });
        if (action === 'ok' && kind !== 'eyes') say('Boa! 💪', 1500);
        return true;
      });
    }
    if (care.meals.on) {
      for (const at of care.meals.at.split(', ').filter(Boolean)) {
        if (isDue(now, at) && once(`meal ${at}`)) tell('🍽️ **Hora de comer!** O PC espera.', 5 * MIN, [['close', 'Indo']]);
      }
    }
  }
  for (const d of config.daily) if (isDue(now, d.time) && once(`daily ${d.time} ${d.text}`)) remind(d.text);
  for (const r of rt.dueReminders()) remind(r.text, () => rt.change('reminders', r.id, { done: true, doneOn: rt.dayKey() }));
}

// ------------------------------------------------------------------ Brincadeiras

async function cursor(): Promise<Point | null> {
  return (await native<Point | null>('bot_cursor')) ?? null;
}

let offset: Point = [0, 0];

/** Pula sem sair da janela dele. */
function jumpBy(dx: number, dy: number): void {
  const [cx, cy] = center();
  const half = size() / 2 + 4;
  offset = [Math.max(half - cx, Math.min(W - half - cx, dx)), Math.max(half - cy, Math.min(H - half - cy, dy))];
  root.setProperty('--jx', `${offset[0]}px`);
  root.setProperty('--jy', `${offset[1]}px`);
  window.setTimeout(area, 400);
}

function look(c: Point | null): void {
  const eyes = body.querySelector<SVGGElement>('.bot-eyes');
  if (!eyes) return;
  if (!c) {
    eyes.removeAttribute('transform');
    return;
  }
  const [dx, dy] = [c[0] - center()[0] - offset[0], c[1] - center()[1] - offset[1]];
  const d = Math.hypot(dx, dy) || 1;
  const reach = Math.min(1, d / 60);
  eyes.setAttribute('transform', `translate(${((dx / d) * 8 * reach).toFixed(1)} ${((dy / d) * 5 * reach).toFixed(1)})`);
}

const near = (c: Point, r: number) => Math.hypot(c[0] - center()[0] - offset[0], c[1] - center()[1] - offset[1]) < r;

/** Acompanha o mouse até `stop` dizer que chega. */
async function follow(ms: number, stop: (c: Point) => boolean | void): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end && !dragging; ) {
    const c = await cursor();
    if (c) {
      look(c);
      if (stop(c)) return true;
    }
    await wait(90);
  }
  return false;
}

const PLAYS: Record<string, () => Promise<void>> = {
  async eyes() {
    say('👀', 1500);
    await follow(7000, (c) => {
      if (near(c, 80) && !mood) feel('happy', 1500);
    });
  },
  async jump() {
    const c = await cursor();
    if (!c || !near(c, 380)) return PLAYS.eyes();
    feel('happy', 3000);
    look(c);
    await wait(300);
    jumpBy(c[0] - center()[0], c[1] - center()[1]);
    await wait(450);
    const after = await cursor();
    say(after && near(after, 60) ? '**Te peguei!** 😆' : 'Ah, quase! 😅', 1800);
    await wait(1500);
  },
  async run() {
    say('Aposto que você não me pega! 😜', 2500);
    let escapes = 0;
    await follow(9000, (c) => {
      if (!near(c, 70)) return;
      if (escapes++ >= 3) {
        angryUntil = Date.now() + 3000;
        paint();
        window.setTimeout(paint, 3050);
        say('Tá bom, **você venceu!** 😤', 2200);
        return true;
      }
      const [dx, dy] = [center()[0] + offset[0] - c[0], center()[1] + offset[1] - c[1]];
      const d = Math.hypot(dx, dy) || 1;
      jumpBy(offset[0] + (dx / d) * 110, offset[1] + (dy / d) * 70);
    });
  },
  async dead() {
    if (!(await follow(10_000, (c) => near(c, 150)))) return;
    feel('asleep', 2600);
    root.setProperty('--turn', '90deg');
    await wait(2600);
    root.setProperty('--turn', '0deg');
    feel('happy', 2500);
    say('Era brincadeira! 😄', 1800);
    await wait(1600);
  },
};

async function play(): Promise<void> {
  if (playing || dragging || current || focus) return;
  playing = true;
  document.body.classList.add('playing');
  try {
    await pick(Object.values(PLAYS))();
  } finally {
    playing = false;
    document.body.classList.remove('playing');
    look(null);
    jumpBy(0, 0);
    root.setProperty('--turn', '0deg');
  }
}

let sincePlay = 0;
let sinceInvite = 0;

function tickPlay(stepMs: number): void {
  if (idle > 60 || current || focus || queue.length || idle > 600) return;
  sincePlay += stepMs;
  sinceInvite += stepMs;
  const d = day();
  // O primeiro convite só depois de 1 h e meia de uso.
  if (config.invite && !d.noInvites && d.invites < 2 && sinceInvite >= 90 * MIN) {
    sinceInvite = 0;
    set('botDay', { ...d, invites: d.invites + 1 });
    tell('🎮 **Pausa rápida?** Topa um joguinho?', 30_000, [['games', 'Jogar'], ['close', 'Agora não'], ['never', 'Hoje não']], (a) => {
      if (a !== 'never') return false;
      set('botDay', { ...day(), noInvites: true });
      say('Combinado, amanhã eu chamo. 😉', 2200);
      return true;
    });
  } else if (config.play && sincePlay >= config.playEvery * MIN) {
    sincePlay = 0;
    void win.isVisible().then((shown) => {
      if (shown) void play();
    });
  }
}

// ------------------------------------------------------------------ Vigia do PC

const watcher = new Watcher();
const appLabel = (exe: string) => exe.replace(/\.exe$/i, '').replace(/^./, (c) => c.toUpperCase());

function warn(alert: Alert): void {
  switch (alert.kind) {
    case 'download':
      return tell('📥 Parece que **o download terminou.**', 60_000, [['downloads', 'Abrir Downloads'], ['close', 'Ok']]);
    case 'program':
      return tell(`🎬 **${appLabel(config.watch.program)} terminou** o trabalho pesado.`, 2 * MIN, [['close', 'Ok']]);
    case 'sameApp':
      return tell(`⏱️ Já são **${alert.minutes / 60}h no ${appLabel(alert.app)}.** Bora uma pausa?`, 60_000, [['rest', 'Pausa de 5 min'], ['close', 'Depois']], (a) => (a === 'rest' ? (startFocus(5, true), true) : false));
    case 'hot':
      return tell(`🔥 **O PC está em ${alert.value} °C.** Vale fechar algo pesado.`, 60_000, [['close', 'Ok']], undefined, 'angry');
    case 'battery':
      return tell(`🪫 **Bateria em ${alert.value}%.** Hora do carregador.`, 60_000, [['close', 'Ok']], undefined, 'thinking');
  }
}

async function tickWatch(): Promise<void> {
  const { watch } = config;
  if (!watch.download && !watch.program && !watch.sameApp && !watch.heat) return;
  const sample = await native<WatchSample>('bot_watch', { exe: watch.program || null, heat: watch.heat });
  if (sample) watcher.feed(Date.now(), idle, sample, watch).forEach(warn);
}

// ------------------------------------------------------------------ Clique e arrastar

let clicks: number[] = [];
let clickTimer: number | undefined;

function poke(): void {
  const now = Date.now();
  if (now < angryUntil) return say('**Hum.** Ainda estou bravo.', 2200);
  clicks = [...clicks.filter((t) => now - t < 2500), now];
  window.clearTimeout(clickTimer);
  if (config.grumpy && clicks.length >= 6) {
    clicks = [];
    angryUntil = now + 30_000;
    paint();
    window.setTimeout(paint, 30_050);
    return say('**Ei, chega!** Vou ficar emburrado.', 4000);
  }
  clickTimer = window.setTimeout(() => {
    if (clicks.length <= 2) menu();
    else say('Oi, oi! Estou aqui.', 1800);
    clicks = [];
  }, 320);
}

function setupPointer(): void {
  body.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || playing) return;
    body.setPointerCapture(event.pointerId);
    const start: Point = [event.screenX, event.screenY];
    const grabbed = native<Point | null>('bot_grab');
    let moved = false;
    let lastX = event.screenX;
    let swing = 0;
    const stop = new AbortController();
    const move = async (e: PointerEvent) => {
      if (!moved && Math.hypot(e.screenX - start[0], e.screenY - start[1]) < 5) return;
      if (!moved) {
        moved = true;
        dragging = true;
        hush();
        document.body.classList.add('dragging');
      }
      swing = Math.max(-28, Math.min(28, swing * 0.75 + (e.screenX - lastX) * 1.2));
      lastX = e.screenX;
      root.setProperty('--swing', `${swing.toFixed(1)}deg`);
      const from = await grabbed;
      if (!from || !dragging) return;
      const s = window.devicePixelRatio;
      void native('bot_drag', { x: Math.round(from[0] + (e.screenX - start[0]) * s), y: Math.round(from[1] + (e.screenY - start[1]) * s) });
    };
    const end = async (e: PointerEvent) => {
      stop.abort();
      dragging = false;
      document.body.classList.remove('dragging');
      root.setProperty('--swing', '0deg');
      await grabbed;
      // Sem arrastar também solta: o lado nativo ficou esperando.
      if (!moved) {
        void native('bot_place', { place: { mode: config.place, corner: config.corner, x: config.x, y: config.y, dodge: config.dodge } });
        if (e.type === 'pointerup') poke();
        return;
      }
      const out = (await native<{ corner?: BotConfig['corner']; x?: number; y?: number }>('bot_release')) ?? {};
      if (out.corner) {
        const changed = out.corner !== config.corner;
        config = saveBot({ corner: out.corner });
        if (changed) window.setTimeout(() => say('Boa vista. **Fico neste canto.**', 3000), 700);
      } else if (out.x !== undefined && out.y !== undefined) {
        config = saveBot({ x: out.x, y: out.y });
        say('Certo, **agora moro aqui.**');
      }
      window.setTimeout(() => void side().then(area), 800);
    };
    body.addEventListener('pointermove', (e) => void move(e), { signal: stop.signal });
    body.addEventListener('pointerup', (e) => void end(e), { signal: stop.signal });
    body.addEventListener('pointercancel', (e) => void end(e), { signal: stop.signal });
  });
  window.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    say(`Quer que eu saia da tela?\nVolto pelo painel ou pelo ícone perto do relógio.`, 9000, [['hide', 'Ocultar'], ['close', 'Ficar']]);
  });
}

function blink(): void {
  window.setTimeout(() => {
    const eyes = body.querySelector('.bot-eyes');
    const calm = !mood && Date.now() >= angryUntil && idle <= 600;
    if (eyes && calm && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      eyes.animate([{ transform: 'none' }, { transform: 'scaleY(0.1)' }, { transform: 'none' }], { duration: 170 });
    }
    blink();
  }, 3500 + Math.random() * 4000);
}

// ------------------------------------------------------------------ Início

async function start(): Promise<void> {
  await loadStore();
  config = botConfig();
  paint();
  setupPointer();
  sendPlace();
  area();
  blink();

  onStore((key) => {
    if (key === 'accent') paint();
    if (key !== 'bot') return;
    const before = JSON.stringify([config.place, config.corner, config.x, config.y, config.dodge]);
    config = botConfig();
    paint();
    if (JSON.stringify([config.place, config.corner, config.x, config.y, config.dodge]) !== before) sendPlace();
    else area();
  });
  void listen<Say>('bot:say', ({ payload }) => {
    if (payload.mood) feel(payload.mood, payload.ms ?? 4000);
    if (payload.text) say(payload.text, payload.ms ?? 8000, payload.buttons);
  });
  void listen('bot:play', () => {
    hush();
    void play();
  });
  void listen<{ min: number }>('bot:focus', ({ payload }) => startFocus(payload.min));

  const read = (ics: string | null | undefined) => {
    try {
      events = ics ? parseCalendar(ics) : [];
    } catch (error) {
      console.warn('[agenda]', error);
    }
  };
  void listen<string>('calendar:ics', ({ payload }) => read(payload));
  void native<{ calendarIcs?: string }>('snapshot').then((s) => read(s?.calendarIcs));

  window.setInterval(() => {
    tickFocus();
    void next();
  }, 1000);
  window.setInterval(() => void tickWatch(), 5000);
  let last = Date.now();
  window.setInterval(async () => {
    const now = Date.now();
    // PC dormiu: o buraco não conta como tempo de uso.
    const step = Math.min(now - last, 30_000);
    last = now;
    idle = (await native<number>('idle_seconds')) ?? 0;
    paint();
    tickCare(step);
    tickPlay(step);
  }, 10_000);

  window.setTimeout(() => {
    if (get('lastGreeting', '') === rt.dayKey()) return;
    set('lastGreeting', rt.dayKey());
    tell(`Oi! Eu sou ${config.name}. **Quer o resumo do dia?**`, 30_000, [['summary', 'Quero'], ['close', 'Agora não']]);
  }, 15_000);
}

void start();
