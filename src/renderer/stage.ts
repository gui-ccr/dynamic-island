// Molde das abas: cena com título grande, área principal, coluna lateral e a engrenagem com as
// opções da aba (fundo + o que for próprio dela).
import { h, type Child } from './dom';
import { icon, type IconName } from './icons';
import { backdrop, option, resetTab, setTab, type Scene } from './look';
import { pickImage, sceneImage, scenesReady } from './scene';

interface Stage {
  tab: string;
  title: string;
  /** Linha pequena acima do título. */
  kick: string;
  count?: number | string;
  actions?: Child[];
  main: Child[];
  side?: Child[];
  /** Opções próprias da aba, dentro da engrenagem. */
  options?: Child[];
}

let render = () => {};
let tuning = '';

export const initStage = (run: () => void) => void (render = run);
export const stageKey = () => `${tuning}|${scenesReady()}`;
export const closeTuning = () => void (tuning = '');

const SCENES: [Scene, string][] = [
  ['none', 'Vidro'],
  ['dunes', 'Dunas'],
  ['windows', 'Papel de parede'],
  ['mine', 'Minha imagem'],
  ['black', 'Preto'],
];

export const pill = (text: string, on: boolean, run: () => void) =>
  h('button', { class: `ov-chip${on ? ' on' : ''}`, text, attrs: { type: 'button', 'aria-pressed': String(on) }, on: { click: run } });

export const round = (name: IconName, label: string, run: () => void, on = false) =>
  h('button', { class: `ov-round${on ? ' on' : ''}`, title: label, attrs: { type: 'button', 'aria-label': label, 'aria-pressed': String(on) }, on: { click: run } }, icon(name));

export function choice<T>(label: string, options: [T, string][], now: T, pick: (value: T) => void): HTMLElement {
  return h('div', { class: 'st-opt' }, h('small', { text: label }), h('div', { class: 'ov-chips' }, ...options.map(([v, text]) => pill(text, v === now, () => pick(v)))));
}

/** Escolha guardada na própria aba. */
export function tabChoice<T>(tab: string, name: string, label: string, options: [T, string][], fallback: T): HTMLElement {
  return choice(label, options, option(tab, name, fallback), (value) => {
    setTab(tab, { [name]: value });
    render();
  });
}

export function card(cls: string, label: string, ...children: Child[]): HTMLElement {
  return h('div', { class: `st-card ${cls}` }, label && h('small', { text: label }), ...children);
}

function drawer(tab: string, options: Child[]): HTMLElement {
  const b = backdrop(tab);
  const save = (patch: Parameters<typeof setTab>[1]) => {
    setTab(tab, patch);
    render();
  };
  const scene = (id: Scene) => (id === 'mine' ? void pickImage().then((ok) => ok && save({ scene: 'mine' })) : save({ scene: id }));
  return h(
    'aside',
    { class: 'st-drawer', attrs: { 'aria-label': 'Personalizar esta aba' } },
    h('div', { class: 'ov-row' }, h('h3', { text: 'Personalizar' }), round('x', 'Fechar', toggle(tab))),
    ...options,
    choice('Fundo desta aba', SCENES, b.scene, scene),
    b.scene !== 'none' && b.scene !== 'black' && choice('Escurecer', [[0, '0%'], [20, '20%'], [35, '35%'], [55, '55%'], [75, '75%']], b.dark, (dark) => save({ dark })),
    b.scene !== 'none' && b.scene !== 'black' && choice('Desfocar', [[0, 'Nada'], [4, 'Leve'], [10, 'Médio'], [20, 'Forte']], b.blur, (blur) => save({ blur })),
    h('button', { class: 'st-reset', text: 'Voltar ao padrão', attrs: { type: 'button' }, on: { click: () => { resetTab(tab); render(); } } })
  );
}

const toggle = (tab: string) => () => {
  tuning = tuning === tab ? '' : tab;
  render();
};

/** Só a imagem de fundo e a sombra por cima dela. */
export function scenery(tab: string): Child {
  const b = backdrop(tab);
  if (b.scene === 'none') return null;
  const image = sceneImage(b.scene, () => render(), b.blur);
  return h(
    'div',
    { class: 'st-back', attrs: { 'aria-hidden': 'true' } },
    h('div', { class: 'st-image', css: { 'background-image': image ? `url("${image}")` : 'none' } }),
    h('div', { class: 'st-shade', css: { opacity: String(b.dark / 100) } })
  );
}

export function stage(s: Stage): HTMLElement {
  const open = tuning === s.tab;
  const side = open ? drawer(s.tab, s.options ?? []) : s.side?.length ? h('aside', { class: 'st-side' }, ...s.side) : null;
  return h(
    'div',
    { class: `st st-${s.tab}${side ? '' : ' wide'}` },
    scenery(s.tab),
    h(
      'section',
      { class: 'st-main' },
      h(
        'header',
        { class: 'st-head' },
        h('div', {}, h('small', { text: s.kick }), h('h2', {}, s.title, s.count !== undefined && h('em', { text: String(s.count) }))),
        h('div', { class: 'st-tools' }, ...(s.actions ?? []), round('tune', 'Personalizar esta aba', toggle(s.tab), open))
      ),
      ...s.main
    ),
    side
  );
}
