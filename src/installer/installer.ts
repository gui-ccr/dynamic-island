// Janela do instalador: escolher, instalar, pronto. Quem instala é installer/src/main.rs.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ACCENTS, botArt, type Mood } from '../renderer/bot-core';
import { h, replace, type Child } from '../renderer/dom';
import { icon, type IconName } from '../renderer/icons';

interface Choices {
  accent: string;
  start: 'home' | 'last';
  autostart: boolean;
  desktop: boolean;
}
interface About {
  version: string;
  installed: string | null;
  choices: Choices;
}

const COLOR_NAMES = ['Verde', 'Laranja', 'Azul', 'Lilás', 'Rosa', 'Amarelo', 'Turquesa', 'Vermelho', 'Areia', 'Branco'];
const STEPS = ['Copiando os arquivos', 'Guardando as suas opções', 'Abrindo a ilha'];
const TABS: IconName[] = ['home', 'music', 'calendar', 'board', 'routine'];

const root = document.querySelector<HTMLElement>('#app')!;
let about: About;
let choices: Choices;
let phase: 'choose' | 'work' | 'done' | 'error' = 'choose';
let step = 0;
let problem = '';

const nino = h('div', { class: 'nino' });
const dock = h('div', { class: 'mini-dock' });
const side = h('section', { class: 'side' });
let mood: Mood | null = null;

/** Nino e a mini ilha acompanham as escolhas. */
function paintStage(): void {
  root.style.setProperty('--acc', choices.accent);
  const wanted: Mood = phase === 'done' ? 'happy' : phase === 'work' ? 'thinking' : phase === 'error' ? 'asleep' : 'normal';
  if (wanted !== mood) replace(nino, botArt({ mood: (mood = wanted) }));
  const active = choices.start === 'home' ? 0 : 1;
  [...dock.children].forEach((el, i) => el.classList.toggle('on', i === active));
}

function change(patch: Partial<Choices>): void {
  choices = { ...choices, ...patch };
  paintStage();
}

/** Grupo de opções em que só uma vale; atualiza no lugar, para o foco do teclado não se perder. */
function radios<T extends string>(label: string, className: string, options: { value: T; name: string; css?: Record<string, string>; children?: Child[] }[], value: T, pick: (v: T) => void): HTMLElement {
  const buttons = options.map((o) =>
    h(
      'button',
      {
        title: o.children ? undefined : o.name,
        css: o.css,
        attrs: { type: 'button', role: 'radio', 'aria-label': o.name, 'aria-checked': String(o.value === value) },
        on: {
          click: () => {
            buttons.forEach((b, i) => b.setAttribute('aria-checked', String(options[i].value === o.value)));
            pick(o.value);
          },
        },
      },
      ...(o.children ?? [])
    )
  );
  return h('div', { class: className, attrs: { role: 'radiogroup', 'aria-label': label } }, ...buttons);
}

function toggle(label: string, on: boolean, set: (on: boolean) => void): HTMLElement {
  const button = h('button', {
    class: 'line',
    attrs: { type: 'button', role: 'switch', 'aria-checked': String(on) },
    on: {
      click: () => {
        on = !on;
        button.setAttribute('aria-checked', String(on));
        set(on);
      },
    },
  }, h('span', { text: label }), h('i', { class: 'switch' }));
  return button;
}

const main = (text: string, click: () => void) => h('button', { class: 'main', text, attrs: { type: 'button' }, on: { click } });
const close = () => void getCurrentWindow().close();

function chooseView(): Child[] {
  const { installed, version } = about;
  const again = installed === version;
  const colors = ACCENTS.map((value, i) => ({ value, name: COLOR_NAMES[i], css: { '--c': value } }));
  if (!ACCENTS.includes(choices.accent)) colors.push({ value: choices.accent, name: 'A sua cor', css: { '--c': choices.accent } });
  return [
    h('h1', { text: !installed ? 'Deixe do seu jeito' : again ? 'Já está instalada' : 'Tem versão nova' }),
    h('p', { text: !installed ? 'Dá para mudar tudo depois, em Configurações.' : again ? `A versão ${version} já está neste computador. Instalar de novo não apaga nada.` : `Da ${installed} para a ${version}. Seus dados e contas continuam.` }),
    h('h2', { text: 'Cor' }),
    radios('Cor', 'colors', colors, choices.accent, (accent) => change({ accent })),
    h('h2', { text: 'Ao abrir a ilha, mostrar' }),
    radios('Ao abrir a ilha, mostrar', 'seg', [
      { value: 'home', name: 'Sempre o Início', children: ['Sempre o Início'] },
      { value: 'last', name: 'Onde eu parei', children: ['Onde eu parei'] },
    ], choices.start, (start) => change({ start })),
    h('div', { class: 'lines' },
      toggle('Iniciar com o Windows', choices.autostart, (autostart) => change({ autostart })),
      toggle('Atalho na área de trabalho', choices.desktop, (desktop) => change({ desktop }))
    ),
    h('div', { class: 'foot' }, main(!installed ? 'Instalar' : again ? 'Instalar de novo' : 'Atualizar', () => void start()), h('small', { text: installed ? 'A ilha fecha e abre de novo sozinha.' : 'Instala só para o seu usuário. Não pede senha de administrador.' })),
  ];
}

function workView(): Child[] {
  return [
    h('h1', { text: about.installed ? 'Atualizando' : 'Instalando' }),
    h('p', { text: 'Leva alguns segundos.' }),
    h('ol', { class: 'steps', attrs: { 'aria-live': 'polite' } }, ...STEPS.map((text, i) => h('li', { class: i < step ? 'ok' : i === step ? 'now' : '' }, h('i', {}, i < step && icon('check')), h('span', { text })))),
  ];
}

function doneView(): Child[] {
  return [
    h('h1', { text: 'Pronto' }),
    h('p', { text: 'A ilha já está no topo da sua tela. Passe o mouse nela para abrir.' }),
    h('p', { text: 'Para fechar ou esconder, use o ícone perto do relógio.' }),
    h('div', { class: 'foot' }, main('Fechar', close)),
  ];
}

function errorView(): Child[] {
  return [
    h('h1', { text: 'Não deu certo' }),
    h('p', { class: 'problem', text: problem, attrs: { role: 'alert' } }),
    h('div', { class: 'foot' }, main('Tentar de novo', () => void start())),
  ];
}

function render(): void {
  root.dataset.phase = phase;
  paintStage();
  const view = { choose: chooseView, work: workView, done: doneView, error: errorView }[phase]();
  replace(side, h('div', { class: 'view' }, ...view));
  side.querySelector<HTMLElement>('.main')?.focus({ preventScroll: true });
}

async function start(): Promise<void> {
  phase = 'work';
  step = 0;
  render();
  try {
    await invoke('install', { choices });
    phase = 'done';
  } catch (error) {
    problem = String(error);
    phase = 'error';
  }
  render();
}

async function boot(): Promise<void> {
  about = await invoke<About>('about');
  choices = about.choices;
  await listen<number>('step', ({ payload }) => {
    if (phase !== 'work' || payload === step) return;
    step = payload;
    // Troca só a lista: refazer a tela repetiria a entrada.
    side.querySelector('.steps')?.replaceWith(workView()[2] as HTMLElement);
  });
  const drag = { 'data-tauri-drag-region': '' };
  dock.append(...TABS.map((name) => h('i', {}, icon(name))));
  replace(
    root,
    h('section', { class: 'stage', attrs: drag }, h('div', { class: 'mini' }, dock), nino, h('div', { class: 'brand' }, h('b', { text: 'Orla' }), h('small', { text: `Versão ${about.version}` }))),
    side,
    h('div', { class: 'grip', attrs: drag }),
    h('div', { class: 'tools' },
      h('button', { title: 'Minimizar', attrs: { type: 'button', 'aria-label': 'Minimizar' }, on: { click: () => void getCurrentWindow().minimize() } }, icon('minus')),
      h('button', { class: 'close', title: 'Fechar', attrs: { type: 'button', 'aria-label': 'Fechar' }, on: { click: close } }, icon('x'))
    )
  );
  render();
}

void boot().catch((error) => {
  replace(root, h('p', { class: 'problem', text: `Não consegui abrir o instalador: ${error}` }));
});
