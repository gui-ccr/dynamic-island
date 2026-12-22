// Menu radial: anel com até 10 itens. No centro, os botões que trocam o anel (janelas abertas,
// ajustes, ferramentas) e a busca.
import { accent } from './bot-core';
import { h, replace } from './dom';
import { icon, type IconName } from './icons';
import { ALL, MAX_FAVORITES, SETTINGS, TOOLS, radialConfig, type Item } from './radial-items';
import { listen, loadStore, native } from './store';

interface OpenWindow {
  id: number;
  title: string;
  exe: string;
}
interface Entry {
  label: string;
  icon?: IconName;
  letter?: string;
  run?: () => void;
}

type Page = '' | 'windows' | 'settings' | 'tools';

const RING = 176;
/** Passar por cima a caminho do anel não troca de página; parar em cima, sim. */
const DWELL_MS = 160;
/** Mais curto que isto é um toque: o menu fica aberto esperando o clique. */
const HOLD_MS = 350;

const menu = document.getElementById('menu') as HTMLElement;
const search = document.getElementById('search') as HTMLElement;
const query = document.getElementById('query') as HTMLInputElement;
const results = document.getElementById('results') as HTMLElement;

let windows: OpenWindow[] = [];
let openedAt = 0;
let isOpen = false;
let released = true;
let page: Page = '';
let dwell: number | undefined;
let target: Entry | null = null;
let found: Entry[] = [];
let pick = 0;

const appName = (exe: string) => exe.replace(/\.exe$/i, '').replace(/^./, (c) => c.toUpperCase());
const fromItem = ([id, label, name]: Item): Entry => ({ label, icon: name, run: () => void native('radial_run', { id }) });
const fromWindow = (w: OpenWindow): Entry => ({ label: w.title, letter: appName(w.exe)[0], run: () => void native('radial_focus', { id: w.id }) });

function entries(): Entry[] {
  if (page === 'settings') return SETTINGS.map(fromItem);
  if (page === 'tools') return TOOLS.map(fromItem);
  // Uma bolinha por programa: a primeira janela dele é a usada por último.
  if (page === 'windows') return windows.filter((w, i) => windows.findIndex((x) => x.exe === w.exe) === i).slice(0, MAX_FAVORITES).map(fromWindow);
  return radialConfig()
    .favorites.map((id) => ALL.find((x) => x[0] === id))
    .filter((x): x is Item => !!x)
    .slice(0, MAX_FAVORITES)
    .map(fromItem);
}

/** Troca o que está no anel. O centro não é refeito: o botão continua debaixo do mouse. */
function turn(next: Page): void {
  window.clearTimeout(dwell);
  page = next;
  target = null;
  draw();
}

function close(): void {
  isOpen = false;
  menu.classList.remove('on');
  search.hidden = true;
  void native('radial_close');
}

function choose(entry: Entry | null): void {
  if (!entry) return close();
  isOpen = false;
  menu.classList.remove('on');
  entry.run?.();
}

function point(entry: Entry | null): void {
  target = entry;
  const label = document.getElementById('label');
  if (label) label.textContent = entry?.label ?? '';
}

function bubble(entry: Entry, angle: number, order: number): HTMLElement {
  return h(
    'button',
    {
      class: `it${entry.letter ? ' app' : ''}`,
      css: { '--x': `${(Math.cos(angle) * RING).toFixed(1)}px`, '--y': `${(Math.sin(angle) * RING).toFixed(1)}px`, '--n': String(order) },
      attrs: { type: 'button', 'aria-label': entry.label },
      on: { pointerenter: () => point(entry), pointerleave: () => point(null), click: () => choose(entry) },
    },
    entry.icon ? icon(entry.icon) : (entry.letter ?? '')
  );
}

const PAGES: [Page, string, IconName][] = [
  ['windows', 'Janelas abertas', 'window'],
  ['settings', 'Ajustes do Windows', 'settings'],
  ['tools', 'Ferramentas', 'bolt'],
];

function center(): HTMLElement {
  const label = (text: string) => {
    const el = document.getElementById('label');
    if (el) el.textContent = text;
  };
  const small = (name: IconName, text: string, id: string, run: () => void, wait: () => void) =>
    h(
      'button',
      {
        attrs: { type: 'button', 'aria-label': text, 'data-page': id },
        on: {
          pointerenter: () => {
            label(text);
            window.clearTimeout(dwell);
            dwell = window.setTimeout(wait, DWELL_MS);
          },
          pointerleave: () => {
            window.clearTimeout(dwell);
            label('');
          },
          click: run,
        },
      },
      icon(name)
    );
  const now = new Date();
  return h(
    'div',
    { class: 'center' },
    h('b', { text: now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) }),
    h('small', { text: now.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'short' }) }),
    h('i', { attrs: { id: 'label' } }),
    h(
      'nav',
      {},
      small('search', 'Buscar', 'search', () => startSearch(''), () => {}),
      ...PAGES.map(([id, text, name]) => small(name, text, id, () => turn(page === id ? '' : id), () => page !== id && turn(id)))
    )
  );
}

function draw(): void {
  const list = entries();
  menu.querySelectorAll('.it, .none').forEach((el) => el.remove());
  if (!menu.querySelector('.center')) menu.append(h('div', { class: 'disc' }), center());
  menu.querySelectorAll<HTMLElement>('nav button').forEach((el) => el.classList.toggle('active', el.dataset.page === page));
  menu.append(...list.map((e, i) => bubble(e, (i / list.length) * Math.PI * 2 - Math.PI / 2, i)));
  if (!list.length) menu.append(h('p', { class: 'none', text: page === 'windows' ? 'Nenhuma janela aberta' : 'Escolha os itens em Ferramentas › Editar este menu' }));
}

function open(): void {
  document.documentElement.style.setProperty('--acc', accent());
  openedAt = Date.now();
  isOpen = true;
  released = false;
  target = null;
  page = '';
  window.clearTimeout(dwell);
  windows = [];
  search.hidden = true;
  menu.classList.remove('searching');
  // Refaz tudo: hora nova e nenhum botão marcado.
  replace(menu);
  draw();
  // Força a entrada a recomeçar a cada abertura.
  void menu.offsetWidth;
  menu.classList.add('on');
  void native<OpenWindow[]>('radial_windows').then((list) => {
    windows = list ?? [];
    // Já está apontando para algo: não troca as posições debaixo do mouse.
    if (isOpen && page === 'windows' && !target && search.hidden) draw();
  });
}

// ------------------------------------------------------------------ Busca

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

function startSearch(text: string): void {
  search.hidden = false;
  menu.classList.add('searching');
  query.value = text;
  query.focus();
  find();
}

function find(): void {
  const wanted = plain(query.value.trim());
  const pool = [...windows.map(fromWindow), ...ALL.map(fromItem)];
  found = (wanted ? pool.filter((e) => plain(e.label).includes(wanted)) : pool).slice(0, 7);
  pick = 0;
  drawResults();
}

function drawResults(): void {
  replace(
    results,
    ...found.map((e, i) => h('button', { class: i === pick ? 'on' : '', attrs: { type: 'button' }, on: { click: () => choose(e) } }, h('span', {}, e.icon ? icon(e.icon) : (e.letter ?? '')), e.label)),
    !found.length && h('p', { text: 'Nada encontrado.' })
  );
}

query.addEventListener('input', find);

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') return page && search.hidden ? turn('') : close();
  if (search.hidden) {
    if (event.key.length === 1 && event.key.trim() && !event.ctrlKey && !event.altKey && !event.metaKey) {
      event.preventDefault();
      startSearch(event.key);
    }
    return;
  }
  if (event.key === 'Enter') choose(found[pick] ?? null);
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    pick = (pick + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % Math.max(1, found.length);
    drawResults();
  }
});
window.addEventListener('wheel', (event) => {
  if (!(event.target as HTMLElement).closest('.center')) return;
  const up = event.deltaY < 0;
  void native('radial_volume', { up });
  const label = document.getElementById('label');
  if (label) label.textContent = up ? 'Volume +' : 'Volume −';
});
document.addEventListener('click', (event) => {
  if (!(event.target as HTMLElement).closest('button, #search, .center')) close();
});
// O foco pode piscar entre a janela e a página: só fecha se continuar sem ele.
window.addEventListener('blur', () => {
  window.setTimeout(() => {
    if (isOpen && !document.hasFocus()) close();
  }, 200);
});
window.addEventListener('contextmenu', (event) => event.preventDefault());

void loadStore().then(() => {
  void listen('radial:open', open);
  void listen('radial:release', () => {
    if (!isOpen || released) return;
    released = true;
    if (Date.now() - openedAt >= HOLD_MS && target) choose(target);
  });
  // Atalho apertado antes de a página carregar.
  void native<boolean>('radial_is_open').then((visible) => visible && !isOpen && open());
});
