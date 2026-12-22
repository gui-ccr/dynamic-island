// Aba Mapa mental: cartões ligados por linhas. Arraste o fundo para andar e o topo do cartão para mover.
import { h, replace } from './dom';
import { icon } from './icons';
import { toast } from './panel';
import { get, set } from './store';

interface MindNode {
  id: number;
  parent: number;
  x: number;
  y: number;
  title: string;
  body: string;
  color: number;
}
interface MindMap {
  x: number;
  y: number;
  next: number;
  nodes: MindNode[];
}

const COLORS = ['#c8f169', '#86acd2', '#d9713a', '#c4b38f', '#94949c'];
const CARD_W = 210;
const SVG = 'http://www.w3.org/2000/svg';
const SAVE_MS = 300;

const starter = (): MindMap => ({
  x: 40,
  y: 30,
  next: 4,
  nodes: [
    { id: 1, parent: 0, x: 60, y: 120, title: 'Minhas ideias', body: 'Arraste o cartão pelo topo. Toque em + filho para criar um cartão ligado a este.', color: 0 },
    { id: 2, parent: 1, x: 340, y: 50, title: 'Tarefas', body: 'O que preciso fazer hoje', color: 1 },
    { id: 3, parent: 1, x: 340, y: 250, title: 'Lembretes', body: 'Anote aqui o que não pode esquecer', color: 2 },
  ],
});

let map: MindMap | null = null;
let selected = 0;
let confirming = 0;
let clearing = false;
let centered = false;

const field = h('div', { class: 'mind' });
const world = h('div', { class: 'world' });
const lines = document.createElementNS(SVG, 'svg');
const cards = new Map<number, HTMLElement>();
const listEl = h('div', { class: 'mind-list' });
const countEl = h('span', { class: 'lab' });
const clearButton = h('button', { class: 'tp', text: 'Limpar tudo', attrs: { type: 'button' }, on: { click: clearAll } });

const data = (): MindMap => {
  if (!map) {
    const saved = get<MindMap | null>('mind', null);
    map = saved && Array.isArray(saved.nodes) && saved.nodes.length ? structuredClone(saved) : starter();
  }
  return map;
};
const save = () => set('mind', data(), SAVE_MS);
const colorOf = (n: MindNode) => COLORS[n.color % COLORS.length];

function pan(): void {
  world.style.transform = `translate(${data().x}px, ${data().y}px)`;
}

function svg(tag: string, attrs: Record<string, string | number>): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

function drawLines(): void {
  const parts: SVGElement[] = [];
  for (const n of data().nodes) {
    const parent = data().nodes.find((p) => p.id === n.parent);
    const from = parent && cards.get(parent.id);
    const to = cards.get(n.id);
    if (!parent || !from || !to) continue;
    const [x1, y1, x2, y2] = [parent.x + from.offsetWidth, parent.y + from.offsetHeight / 2, n.x, n.y + to.offsetHeight / 2];
    const bend = Math.max(40, (x2 - x1) / 2);
    parts.push(
      svg('path', { d: `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}` }),
      svg('circle', { cx: x1, cy: y1, r: 4.5, fill: colorOf(parent) }),
      svg('circle', { cx: x2, cy: y2, r: 4.5, fill: colorOf(n) })
    );
  }
  lines.replaceChildren(...parts);
}

function drawList(): void {
  const { nodes } = data();
  countEl.textContent = `${nodes.length} no mapa`;
  replace(
    listEl,
    ...nodes.map((n) =>
      h('button', { attrs: { type: 'button' }, css: { '--c': colorOf(n) }, on: { click: () => focusOn(n) } }, h('i'), h('span', { text: n.title || 'Sem título' }))
    )
  );
}

function grow(area: HTMLTextAreaElement): void {
  area.style.height = 'auto';
  area.style.height = `${Math.max(58, area.scrollHeight)}px`;
}

function select(id: number): void {
  selected = id;
  for (const [key, el] of cards) el.classList.toggle('sel', key === id);
}

/** Segue o mouse até soltar. */
function drag(event: PointerEvent, move: (dx: number, dy: number) => void): void {
  event.preventDefault();
  (document.activeElement as HTMLElement | null)?.blur();
  const { clientX, clientY } = event;
  const stop = new AbortController();
  const end = () => {
    stop.abort();
    field.classList.remove('panning');
    save();
  };
  window.addEventListener('pointermove', (e) => move(e.clientX - clientX, e.clientY - clientY), { signal: stop.signal });
  window.addEventListener('pointerup', end, { signal: stop.signal });
  window.addEventListener('pointercancel', end, { signal: stop.signal });
}

function cardFor(n: MindNode): HTMLElement {
  const title = h('input', { attrs: { placeholder: 'Título', maxlength: '60', 'aria-label': 'Título', spellcheck: 'false' } });
  title.value = n.title;
  title.addEventListener('input', () => {
    n.title = title.value;
    save();
    drawList();
  });
  const body = h('textarea', { attrs: { placeholder: 'Escreva sua anotação…', maxlength: '1500', 'aria-label': 'Anotação', spellcheck: 'false' } });
  body.value = n.body;
  body.addEventListener('input', () => {
    n.body = body.value;
    grow(body);
    save();
    drawLines();
  });
  const action = (text: string, label: string, run: () => void) => h('button', { text, title: label, attrs: { type: 'button' }, on: { click: run } });
  const el = h(
    'div',
    { class: `mn${selected === n.id ? ' sel' : ''}`, css: { left: `${n.x}px`, top: `${n.y}px`, '--c': colorOf(n) } },
    h('div', { class: 'grip' }, h('i'), title),
    body,
    h(
      'div',
      { class: 'acts' },
      action('cor', 'Mudar a cor', () => {
        n.color = (n.color + 1) % COLORS.length;
        save();
        drawMap();
      }),
      action('+ filho', 'Criar um cartão ligado a este', () => addCard(n)),
      action(confirming === n.id ? 'certeza?' : '×', 'Apagar este cartão e os ligados a ele', () => askRemove(n.id))
    )
  );
  el.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
    select(n.id);
    const target = event.target as HTMLElement;
    if (event.button !== 0 || !target.closest('.grip') || target === title) return;
    const { x, y } = n;
    drag(event, (dx, dy) => {
      n.x = Math.round(x + dx);
      n.y = Math.round(y + dy);
      el.style.left = `${n.x}px`;
      el.style.top = `${n.y}px`;
      drawLines();
    });
  });
  return el;
}

function drawMap(): void {
  cards.clear();
  for (const n of data().nodes) cards.set(n.id, cardFor(n));
  replace(world, lines, ...cards.values());
  world.querySelectorAll('textarea').forEach(grow);
  pan();
  drawLines();
  drawList();
}

function addCard(parent?: MindNode): void {
  const m = data();
  const id = m.next++;
  const base = { id, title: 'Novo cartão', body: '' };
  if (parent) {
    const siblings = m.nodes.filter((n) => n.parent === parent.id).length;
    m.nodes.push({ ...base, parent: parent.id, x: parent.x + 270, y: parent.y + siblings * 170 - 20, color: parent.color });
  } else {
    // No meio da tela, com um pequeno desvio para não cair em cima do anterior.
    const shift = (m.nodes.length % 6) * 30;
    m.nodes.push({ ...base, parent: 0, x: Math.round(field.clientWidth / 2 - m.x - CARD_W / 2) + shift, y: Math.round(field.clientHeight / 2 - m.y - 60) + shift, color: id % COLORS.length });
  }
  selected = id;
  save();
  drawMap();
  cards.get(id)?.querySelector('input')?.select();
}

function askRemove(id: number): void {
  if (confirming !== id) {
    confirming = id;
    drawMap();
    window.setTimeout(() => {
      if (confirming !== id) return;
      confirming = 0;
      // Só o texto do botão volta: redesenhar tiraria o foco de quem já está digitando.
      const button = cards.get(id)?.querySelector('.acts button:last-child');
      if (button) button.textContent = '×';
    }, 2500);
    return;
  }
  const m = data();
  const gone = new Set([id]);
  for (let size = 0; size !== gone.size; ) {
    size = gone.size;
    for (const n of m.nodes) if (gone.has(n.parent)) gone.add(n.id);
  }
  m.nodes = m.nodes.filter((n) => !gone.has(n.id));
  confirming = 0;
  if (!m.nodes.length) map = starter();
  save();
  drawMap();
}

function clearAll(): void {
  if (!clearing) {
    clearing = true;
    clearButton.textContent = 'Toque de novo para limpar';
    window.setTimeout(() => {
      clearing = false;
      clearButton.textContent = 'Limpar tudo';
    }, 3000);
    return;
  }
  map = starter();
  save();
  drawMap();
  center();
  toast('Mapa limpo.');
}

function center(): void {
  const m = data();
  const xs = m.nodes.map((n) => n.x);
  const ys = m.nodes.map((n) => n.y);
  m.x = Math.round(field.clientWidth / 2 - (Math.min(...xs) + Math.max(...xs) + CARD_W) / 2);
  m.y = Math.round(field.clientHeight / 2 - (Math.min(...ys) + Math.max(...ys) + 120) / 2);
  save();
  pan();
}

function focusOn(n: MindNode): void {
  const m = data();
  m.x = Math.round(field.clientWidth / 2 - n.x - CARD_W / 2);
  m.y = Math.round(field.clientHeight / 2 - n.y - 60);
  select(n.id);
  save();
  pan();
}

/** O mapa em lista com recuo, para colar em qualquer lugar. */
function asText(parent = 0, depth = 0): string {
  return data()
    .nodes.filter((n) => n.parent === parent)
    .map((n) => `${'  '.repeat(depth)}- ${n.title || 'Sem título'}${n.body ? `: ${n.body.replace(/\s+/g, ' ')}` : ''}\n${asText(n.id, depth + 1)}`)
    .join('');
}

function copy(): void {
  navigator.clipboard.writeText(asText()).then(
    () => toast('Mapa copiado como texto.'),
    () => toast('Não consegui copiar.')
  );
}

field.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  const { x, y } = data();
  field.classList.add('panning');
  drag(event, (dx, dy) => {
    data().x = Math.round(x + dx);
    data().y = Math.round(y + dy);
    pan();
  });
});
field.append(world);

export function mindScene(): HTMLElement {
  return h(
    'div',
    { class: 'mind-tab' },
    field,
    h(
      'div',
      { class: 'mind-bar' },
      h('button', { class: 'tp on', attrs: { type: 'button' }, on: { click: () => addCard() } }, icon('plus'), 'Novo cartão'),
      h('button', { class: 'tp', text: 'Centralizar', attrs: { type: 'button' }, on: { click: center } }),
      h('button', { class: 'tp', text: 'Copiar texto', attrs: { type: 'button' }, on: { click: copy } }),
      clearButton
    )
  );
}

/** Depois de entrar na tela: só então as medidas dos cartões existem. */
export function mindMounted(): void {
  drawMap();
  if (!centered) {
    centered = true;
    center();
  }
}

export function mindRail(): HTMLElement {
  return h(
    'div',
    { class: 'col' },
    h('div', { class: 'row head' }, h('h2', { text: 'Seus cartões' }), countEl),
    listEl,
    h('section', { class: 'box' }, h('b', { text: 'Dica' }), h('div', { class: 'lab', text: 'Arraste o fundo para andar pelo mapa e o topo de cada cartão para mover. Tudo é salvo neste PC sozinho.' }))
  );
}
