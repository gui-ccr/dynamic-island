// Aba Menu: liga o menu radial, escolhe o atalho e os favoritos do anel.
import { h } from './dom';
import { icon } from './icons';
import { draw, toast } from './panel';
import { ALL, APPS, MAX_FAVORITES, SETTINGS, TOOLS, radialConfig, type Item, type RadialConfig } from './radial-items';
import { sortable } from './sort';
import { native, set } from './store';

const SHORTCUTS = ['Alt+Q', 'Alt+W', 'Ctrl+Alt+Q'];

function save(patch: Partial<RadialConfig>): void {
  const next = { ...radialConfig(), ...patch };
  set('radial', next);
  draw();
  if (patch.favorites) return;
  // Dá tempo de a configuração chegar ao disco antes de o lado nativo ler.
  window.setTimeout(() => {
    void native<boolean>('radial_register').then((ok) => {
      if (ok === false) toast(`Outro programa já usa ${next.shortcut}. Escolha outro atalho.`);
    });
  }, 200);
}

export function radialScene(): HTMLElement {
  const c = radialConfig();
  const chosen = c.favorites.map((id) => ALL.find((x) => x[0] === id)).filter((x): x is Item => !!x);
  const toggle = (id: string) => {
    const has = c.favorites.includes(id);
    if (!has && c.favorites.length >= MAX_FAVORITES) return toast(`Cabem ${MAX_FAVORITES} favoritos. Tire um antes.`);
    save({ favorites: has ? c.favorites.filter((x) => x !== id) : [...c.favorites, id] });
  };
  const group = (title: string, items: Item[]) =>
    h(
      'section',
      { class: 'box' },
      h('b', { text: title }),
      h('div', { class: 'picks' }, ...items.map(([id, label, name]) => h('button', { class: c.favorites.includes(id) ? 'on' : '', attrs: { type: 'button', 'aria-pressed': String(c.favorites.includes(id)) }, on: { click: () => toggle(id) } }, icon(name), label)))
    );
  const spot = (i: number): [string, string] => {
    const a = (i / chosen.length) * Math.PI * 2 - Math.PI / 2;
    return [`${50 + Math.cos(a) * 40}%`, `${50 + Math.sin(a) * 40}%`];
  };
  const dots = chosen.map(([id, label, name], i) =>
    h('button', { title: `${label}: arraste para mudar de lugar, clique para tirar`, css: { left: spot(i)[0], top: spot(i)[1] }, attrs: { type: 'button', 'aria-label': `Tirar ${label}` }, on: { click: () => toggle(id) } }, icon(name))
  );
  sortable({
    items: dots,
    place: (list) =>
      list.forEach((el, i) => {
        [el.style.left, el.style.top] = spot(i);
      }),
    done: (order) => save({ favorites: order.map((i) => chosen[i][0]) }),
  });
  return h(
    'div',
    { class: 'look radial-tab' },
    h(
      'section',
      { class: 'box stage' },
      h(
        'div',
        { class: 'dial' },
        ...dots,
        h('div', {}, h('b', { text: c.shortcut }), h('span', { class: 'lab', text: c.on ? 'abre o menu' : 'desligado' }))
      ),
      h('div', { class: 'lab center-text', text: 'Arraste os ícones para organizar; clique em um para tirar. Para usar: segure o atalho, aponte e solte. Role no centro para o volume. Digite para buscar.' })
    ),
    h(
      'div',
      { class: 'col' },
      h(
        'section',
        { class: 'box' },
        h('button', { class: 'line first', attrs: { type: 'button', role: 'switch', 'aria-checked': String(c.on) }, on: { click: () => save({ on: !c.on }) } }, h('div', {}, h('div', { text: 'Menu radial' }), h('div', { class: 'lab', text: 'Abre em volta do mouse, em qualquer programa' })), h('span', { class: `sw${c.on ? ' on' : ''}` }, h('i'))),
        h('div', { class: 'chips' }, h('span', { class: 'lab', text: 'Atalho' }), ...SHORTCUTS.map((s) => h('button', { class: `tp${c.shortcut === s ? ' on' : ''}`, text: s, attrs: { type: 'button' }, on: { click: () => save({ shortcut: s }) } })))
      ),
      h('div', { class: 'row head' }, h('h2', { text: 'Favoritos do anel' }), h('span', { class: 'lab', text: `${chosen.length} de ${MAX_FAVORITES}` })),
      group('Apps e pastas', APPS),
      group('Ajustes do Windows', SETTINGS),
      group('Ferramentas', TOOLS)
    )
  );
}
