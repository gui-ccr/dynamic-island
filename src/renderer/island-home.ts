// Início da ilha: cena com fundo personalizado, dados do PC ao vivo, ações e avisos.
// Os números mudam no lugar (paint), sem refazer a tela.
import { accent, botArt, botConfig } from './bot-core';
import { h, type Child } from './dom';
import { icon, type IconName } from './icons';
import type { Scene as AnyScene } from './look';
import { pickImage, sceneImage, scenesReady } from './scene';
import { size, speed, uptime, type PcStats, type Plan, type Schedule } from './pc-format';
import { ALL, MAX_FAVORITES, type Item } from './radial-items';
import { sortable } from './sort';
import { get, listen, native, set } from './store';

type Metric = 'cpu' | 'memory' | 'net';
type Scene = Exclude<AnyScene, 'none'>;
interface HomeConfig {
  scene: Scene;
  dark: number;
  blur: number;
  place: 'top' | 'center' | 'bottom';
  metric: Metric;
  /** Botões de "Ações no computador". */
  actions: string[];
}
interface Host {
  render(): void;
  /** O Início está aberto na tela agora. */
  active(): boolean;
}

const BARS = 24;
const METRICS: [Metric, string][] = [
  ['cpu', 'Processador'],
  ['memory', 'Memória'],
  ['net', 'Internet'],
];
const SCENES: [Scene, string][] = [
  ['dunes', 'Dunas'],
  ['windows', 'Papel de parede'],
  ['mine', 'Minha imagem'],
  ['black', 'Preto'],
];

const config = (): HomeConfig => ({ scene: 'dunes', dark: 25, blur: 0, place: 'center', metric: 'cpu', actions: ['capture', 'lock', 'downloads', 'empty-bin', 'shutdown', 'panel:radial', 'maestri', 'passwords'], ...get<Partial<HomeConfig>>('home', {}) });

let host: Host = { render: () => {}, active: () => false };
let stats: PcStats | null = null;
let about: { os: string; cpu: string; gpu: string | null } | null = null;
let plans: Plan[] = [];
let schedule: Schedule | null = null;
let temp: { bytes: number; files: number } | null = null;
let measuring = false;
let slowAt = 0;
let picking: '' | 'image' | 'actions' = '';
let armed = '';
let status = '';
const history: Record<Metric, number[]> = { cpu: [], memory: [], net: [] };

const save = (patch: Partial<HomeConfig>) => {
  set('home', { ...config(), ...patch });
  host.render();
};

export function initHome(next: Host): void {
  host = next;
  void listen<Schedule | null>('pc:schedule', ({ payload }) => {
    schedule = payload;
    host.render();
  });
  void native<typeof about>('pc_about').then((a) => {
    about = a ?? null;
    host.render();
  });
  window.setInterval(() => void tick(), 2000);
  void tick();
}

let turn = 0;
let busy = false;
async function tick(): Promise<void> {
  turn += 1;
  const open = host.active();
  // Fechada: uma leitura leve a cada 10 s, só para o gráfico já nascer com história.
  if (busy || (!open && turn % 5 !== 1)) return;
  busy = true;
  const s = await native<PcStats>(open ? 'pc_stats' : 'pc_light');
  busy = false;
  if (!s) return;
  push('cpu', s.cpu);
  push('memory', (s.memory.used / s.memory.total) * 100);
  if (!open) return;
  push('net', s.down);
  stats = s;
  paint();
  if (Date.now() - slowAt > 5 * 60_000) {
    slowAt = Date.now();
    void refreshSlow();
  }
}

function push(metric: Metric, value: number): void {
  history[metric] = [...history[metric], value].slice(-BARS);
}

async function refreshSlow(): Promise<void> {
  const energy = await native<{ plans: Plan[]; schedule: Schedule | null }>('pc_energy');
  plans = energy?.plans ?? [];
  schedule = energy?.schedule ?? null;
  host.render();
}

export function homeKey(): string {
  const bot = botConfig();
  return JSON.stringify([config(), about, plans, schedule, temp, measuring, picking, armed, status, scenesReady(), bot, accent(), !!stats]);
}

function picker(): HTMLElement {
  const c = config();
  const row = <T,>(label: string, options: [T, string][], now: T, pick: (v: T) => void) =>
    h('div', {}, h('small', { text: label }), h('div', { class: 'ov-chips' }, ...options.map(([v, text]) => chip(text, v === now, () => pick(v)))));
  const mine = () =>
    void pickImage().then((ok) => ok && save({ scene: 'mine' }));
  return h(
    'div',
    { class: 'ov-picker' },
    h('div', { class: 'ov-row' }, h('b', { text: 'Imagem de fundo' }), round('x', 'Fechar', () => { picking = ''; host.render(); })),
    h('div', { class: 'ov-chips' }, ...SCENES.map(([id, text]) => chip(text, c.scene === id, () => (id === 'mine' ? mine() : save({ scene: id }))))),
    row('Escurecer', [[0, '0%'], [25, '25%'], [45, '45%'], [65, '65%']], c.dark, (dark) => save({ dark })),
    row('Desfocar', [[0, 'Nada'], [4, 'Leve'], [10, 'Médio'], [20, 'Forte']], c.blur, (blur) => save({ blur })),
    row('Posição', [['top', 'Em cima'], ['center', 'Centro'], ['bottom', 'Embaixo']] as [HomeConfig['place'], string][], c.place, (place) => save({ place }))
  );
}

// ------------------------------------------------------------------ Peças

const chip = (text: string, on: boolean, run: () => void) => h('button', { class: `ov-chip${on ? ' on' : ''}`, text, attrs: { type: 'button', 'aria-pressed': String(on) }, on: { click: run } });
const round = (name: IconName, label: string, run: () => void) => h('button', { class: 'ov-round', title: label, attrs: { type: 'button', 'aria-label': label }, on: { click: run } }, icon(name));
const pin = (cls: string, text: string, detail = '') => h('div', { class: `ov-pin ${cls}` }, h('i'), h('span', {}, text, detail && h('em', { text: detail })));

/** Primeiro toque pergunta, o segundo faz. */
function twice(id: string, run: () => void): void {
  if (armed === id) {
    armed = '';
    run();
    return;
  }
  armed = id;
  host.render();
  window.setTimeout(() => {
    if (armed !== id) return;
    armed = '';
    host.render();
  }, 4000);
}

function say(text: string): void {
  status = text;
  host.render();
  window.setTimeout(() => {
    if (status !== text) return;
    status = '';
    host.render();
  }, 5000);
}

/** Percorrer os temporários é pesado: só quando você pede. O segundo toque limpa. */
function clean(): void {
  if (measuring) return;
  if (!temp) {
    measuring = true;
    host.render();
    void native<{ bytes: number; files: number }>('pc_temp', { delete: false }).then((t) => {
      measuring = false;
      temp = t ?? null;
      host.render();
    });
    return;
  }
  twice('clean', () => {
    say('Limpando…');
    void native<{ bytes: number }>('pc_temp', { delete: true }).then((done) => {
      temp = null;
      say(done ? `Liberei ${size(done.bytes)}` : 'Não consegui limpar');
    });
  });
}

function power(): void {
  if (schedule) {
    void native('pc_schedule', { kind: 'shutdown', minutes: 0 });
    return;
  }
  twice('power', () => void native('pc_schedule', { kind: 'shutdown', minutes: 60 }));
}

function action(name: IconName, label: string, run: () => void, id = ''): HTMLElement {
  const asking = id !== '' && armed === id;
  return h('button', { class: `ov-action${asking ? ' ask' : ''}`, attrs: { type: 'button' }, on: { click: run } }, icon(asking ? 'check' : name), h('span', { text: asking ? 'Confirmar?' : label }));
}

/** Só existem no Início; o resto é a mesma lista do menu do mouse. */
const ACTIONS: Item[] = [
  ['empty-bin', 'Esvaziar lixeira', 'trash'],
  ['shutdown', 'Desligar em 1 h', 'timer'],
  ...ALL.map((item): Item => (item[0] === 'panel:radial' ? ['panel:radial', 'Menu do mouse', 'radial'] : item)),
];

function actions(): HTMLElement {
  const ids = config().actions.slice(0, MAX_FAVORITES);
  // Desligamento marcado: o botão de cancelar aparece mesmo se a pessoa tirou a ação.
  if (schedule && !ids.includes('shutdown')) ids.push('shutdown');
  const list = ids.map((id) => ACTIONS.find((a) => a[0] === id)).filter((a): a is Item => !!a);
  const el = h(
    'div',
    { class: `ov-actions${list.length > 8 ? ' tight' : list.length > 6 ? ' snug' : ''}` },
    ...list.map(([id, label, name]) => {
      if (id === 'empty-bin') return action(name, label, () => void native('pc_empty_bin'));
      if (id === 'shutdown') return action(name, schedule ? `Cancelar (${new Date(schedule.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })})` : label, power, 'power');
      return action(name, label.replace(/ \(.*\)$/, ''), run(id));
    }),
    !list.length && h('small', { text: 'Toque no lápis para escolher.' })
  );
  sortable({
    items: [...el.querySelectorAll<HTMLElement>('.ov-action')],
    done: (order) => save({ actions: order.map((i) => list[i][0]) }),
  });
  return el;
}

function actionPicker(): HTMLElement {
  const now = config().actions;
  const toggle = (id: string) => () => {
    const has = now.includes(id);
    if (!has && now.length >= MAX_FAVORITES) return say(`Cabem ${MAX_FAVORITES}. Tire um antes.`);
    save({ actions: has ? now.filter((x) => x !== id) : [...now, id] });
  };
  return h(
    'div',
    { class: 'ov-picker wide' },
    h('div', { class: 'ov-row' }, h('b', { text: `Ações no computador · ${now.length} de ${MAX_FAVORITES}` }), round('x', 'Fechar', () => { picking = ''; host.render(); })),
    h('small', { text: 'Toque para pôr ou tirar. Para mudar a ordem, arraste os botões no cartão ao lado.' }),
    h('div', { class: 'ov-chips' }, ...ACTIONS.map(([id, label]) => chip(label, now.includes(id), toggle(id))))
  );
}

const run = (id: string) => () => void native('radial_run', { id });

const meter = (cls: string, label: string, name: IconName, ...rest: Child[]) => h('div', { class: `ov-meter ${cls}` }, h('div', { class: 'ov-row' }, h('small', { text: label }), icon(name)), ...rest);

const SVG = 'http://www.w3.org/2000/svg';
function svg(tag: string, attrs: Record<string, string>, ...children: Element[]): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

const shortCpu = (s: string) => s.replace(/\((R|TM)\)/gi, '').replace(/\b(CPU|Processor|\d+-Core|with .*|\d+th Gen)\b/gi, '').replace(/@.*/, '').replace(/\s+/g, ' ').trim();
const shortGpu = (s: string) => s.replace(/\((R|TM)\)/gi, '').replace(/NVIDIA |Laptop GPU|Graphics$/gi, '').replace(/\s+/g, ' ').trim() || s;

// ------------------------------------------------------------------ Tela

export interface HomeParts {
  clock: string;
  date: string;
  greeting: string;
  /** Faixa de cartões sobre a cena: música, Claude, foco, treino. */
  tiles: HTMLElement[];
  notices: { app: string; title: string; when: string }[];
  openNotices(): void;
}

export function overview(parts: HomeParts): HTMLElement {
  const c = config();
  const image = sceneImage(c.scene, () => host.render(), c.blur);
  const bot = botConfig();
  const background = h('div', {
    class: 'ov-bg',
    css: {
      'background-image': image ? `url("${image}")` : 'none',
      'background-position': `center ${c.place}`,
    },
  });
  const el = h(
    'div',
    { class: 'ov' },
    h(
      'section',
      { class: 'ov-scene' },
      background,
      h('div', { class: 'ov-shade', css: { '--dark': `${c.dark}%` } }),
      h(
        'div',
        { class: 'ov-hello' },
        h('span', { class: 'js-greeting', text: parts.greeting }),
        h('b', { class: 'js-time', text: parts.clock }),
        h('small', { class: 'js-longdate', text: parts.date })
      ),
      h('div', { class: 'ov-bot' }, botArt({ color: bot.color, eyes: bot.eyes, accessory: bot.accessory, mood: 'normal' })),
      about && pin('p1', about.os.replace(/ ?\(.*/, ''), 'Sistema'),
      pin('p2', 'Ligado há …'),
      about && pin('p3 right', shortCpu(about.cpu), 'Processador'),
      about?.gpu && pin('p4 right', shortGpu(about.gpu), 'Vídeo'),
      h('div', { class: 'ov-corner' }, round('image', 'Imagem de fundo', () => { picking = picking === 'image' ? '' : 'image'; host.render(); })),
      h('div', { class: 'ov-tiles' }, ...parts.tiles),
      picking === 'image' ? picker() : picking === 'actions' && actionPicker()
    ),
    h(
      'section',
      { class: 'ov-card ov-disks' },
      h('div', {}, h('b', { text: 'Armazenamento' }), h('small', { text: 'Espaço dos seus discos' })),
      h('div', { class: 'ov-donut js-disks' })
    ),
    h(
      'section',
      { class: 'ov-card ov-graph' },
      h(
        'div',
        { class: 'ov-row' },
        h('div', {}, h('b', { text: METRICS.find((m) => m[0] === c.metric)?.[1] ?? '' }), h('small', {}, 'Ao vivo', h('em', { class: 'ov-peak js-peak' }))),
        h('div', { class: 'ov-chips' }, ...METRICS.map(([id, text]) => chip(text, c.metric === id, () => save({ metric: id }))))
      ),
      h('div', { class: 'ov-bars' }, ...Array.from({ length: BARS }, () => h('span', {}, h('i')))),
    ),
    h(
      'aside',
      { class: 'ov-side' },
      h('div', { class: 'ov-row' }, h('h3', { text: 'Visão geral' }), round('open', 'Abrir a aba PC', run('panel:pc'))),
      h(
        'div',
        { class: 'ov-meters' },
        meter('', 'Processador', 'pc', h('b', { class: 'js-cpu', text: '…' }), h('div', { class: 'ov-line js-line-cpu' })),
        meter('', 'Memória', 'grid', h('b', { class: 'js-memory', text: '…' }), h('div', { class: 'ov-line js-line-memory' })),
        meter('', 'Internet', 'globe', h('b', { class: 'small js-down', text: '…' }), h('small', { class: 'js-up' })),
        h('button', { class: 'ov-meter lime', attrs: { type: 'button' }, on: { click: clean } }, h('div', { class: 'ov-row' }, h('small', { text: armed === 'clean' ? 'Toque de novo' : temp ? 'Pode liberar' : 'Limpeza' }), icon('trash')), h('b', { class: 'small', text: armed === 'clean' ? 'Confirmar?' : temp ? size(temp.bytes) : measuring ? 'Medindo…' : 'Calcular' }), h('small', { text: temp ? 'Limpar temporários' : 'Arquivos temporários' }))
      ),
      h(
        'div',
        { class: 'ov-block' },
        h('small', { text: 'Plano de energia' }),
        plans.length
          ? h('div', { class: 'ov-plans' }, ...plans.slice(0, 3).map((p) => chip(p.name, p.active, () => void native<Plan[]>('pc_set_plan', { plan: p.id }).then((next) => { if (next) plans = next; host.render(); }))))
          : h('small', { text: 'Lendo…' })
      ),
      h(
        'div',
        { class: 'ov-block' },
        h('div', { class: 'ov-row' }, h('small', { text: 'Ações no computador' }), status && h('small', { class: 'ov-status', text: status }), h('button', { class: 'ov-edit', title: 'Escolher as ações', attrs: { type: 'button', 'aria-label': 'Escolher as ações' }, on: { click: () => { picking = picking === 'actions' ? '' : 'actions'; host.render(); } } }, icon('pencil'))),
        actions()
      ),
      h(
        'button',
        { class: 'ov-block ov-news', attrs: { type: 'button' }, on: { click: () => parts.openNotices() } },
        h('small', { text: parts.notices.length > 1 ? `Avisos recentes · ${parts.notices.length}` : 'Avisos recentes' }),
        ...parts.notices.slice(0, 1).map((n) => h('div', {}, h('b', { text: n.title || n.app }), h('small', { text: `${n.app} · ${n.when}` }))),
        !parts.notices.length && h('div', {}, h('b', { text: 'Tudo em dia' }), h('small', { text: 'Nenhum aviso novo' }))
      )
    )
  );
  paint(el);
  return el;
}

function text(root: ParentNode, selector: string, value: string): void {
  const el = root.querySelector(selector);
  if (el && el.textContent !== value) el.textContent = value;
}

function paint(root: ParentNode | null = document.querySelector('.ov')): void {
  if (!root) return;
  if (stats) {
    text(root, '.js-cpu', `${Math.round(stats.cpu)}%`);
    text(root, '.js-memory', `${Math.round((stats.memory.used / stats.memory.total) * 100)}%`);
    text(root, '.js-down', speed(stats.down));
    text(root, '.js-up', `Enviando ${speed(stats.up)}`);
    text(root, '.ov-pin.p2 span', `Ligado há ${uptime(stats.uptime)}`);
    paintDisks(root, stats.disks.slice(0, 3));
  }
  paintLine(root, '.js-line-cpu', history.cpu);
  paintLine(root, '.js-line-memory', history.memory);
  paintBars(root);
}

function paintLine(root: ParentNode, selector: string, values: number[]): void {
  const el = root.querySelector(selector);
  if (!el || values.length < 2) return;
  const points = values.map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(1)},${(30 - (Math.min(100, v) / 100) * 28).toFixed(1)}`).join(' ');
  el.replaceChildren(
    svg('svg', { viewBox: '0 0 100 30', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, svg('polygon', { points: `0,30 ${points} 100,30` }), svg('polyline', { points }))
  );
}

function paintBars(root: ParentNode): void {
  const metric = config().metric;
  const values = history[metric];
  const top = metric === 'net' ? Math.max(1, ...values) : 100;
  const best = values.length ? Math.max(...values) : 0;
  const peak = best > 0 ? values.lastIndexOf(best) : -1;
  root.querySelectorAll<HTMLElement>('.ov-bars i').forEach((bar, i) => {
    const at = i - (BARS - values.length);
    bar.style.setProperty('--v', String(Math.max(0.03, Math.min(1, (values[at] ?? 0) / top))));
    bar.classList.toggle('peak', at >= 0 && at === peak);
  });
  text(root, '.js-peak', peak < 0 ? '' : `Pico ${metric === 'net' ? speed(best) : `${Math.round(best)}%`}`);
}

function paintDisks(root: ParentNode, disks: PcStats['disks']): void {
  const el = root.querySelector<HTMLElement>('.js-disks');
  const key = JSON.stringify(disks.map((d) => [d.name, size(d.free)]));
  if (!el || el.dataset.key === key) return;
  el.dataset.key = key;
  const total = disks.reduce((sum, d) => sum + d.total, 0) || 1;
  const used = disks.reduce((sum, d) => sum + d.total - d.free, 0);
  const length = 2 * Math.PI * 44;
  const ring = (cls: string, share: number) =>
    svg('circle', { class: cls, cx: '55', cy: '55', r: '44', 'stroke-dasharray': `${(share * length).toFixed(1)} ${length.toFixed(1)}`, transform: 'rotate(-90 55 55)' });
  const label = svg('text', { x: '55', y: '62', 'text-anchor': 'middle' });
  label.textContent = `${Math.round((used / total) * 100)}%`;
  el.replaceChildren(
    svg('svg', { viewBox: '0 0 110 110', role: 'img', 'aria-label': 'Espaço usado' }, ring('back', 1), ring('used', used / total), label),
    h('ul', {}, ...disks.map((d) => h('li', {}, h('small', { text: `${d.name} livre` }), h('b', { text: size(d.free) }))))
  );
}
