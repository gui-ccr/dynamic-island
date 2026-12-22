// Aba de Notas: grupos (criar, renomear, colorir, excluir) e notas (editar, colorir, fixar,
// mover de grupo, excluir). Os dados ficam num arquivo do app (notes.json), salvos pelo
// app nativo um instante depois de cada mudança.
import type { Note, NotesData } from '../shared/types';
import { h, type Child } from './dom';
import * as fmt from './format';
import { icon } from './icons';
import { option } from './look';
import { card, stage, tabChoice } from './stage';

export const NOTE_COLORS = ['#ffd60a', '#ff9f0a', '#ff453a', '#ff6482', '#bf5af2', '#0a84ff', '#30d158', '#8e8e93'];

export interface NotesContext {
  save(data: NotesData): void;
  render(): void;
  /** Pede (true) ou devolve (false) o teclado da ilha. */
  keyboard(active: boolean): void;
}

let ctx: NotesContext;
let data: NotesData = { groups: [], notes: [] };
let activeGroup = '';
let editingNote: string | null = null;
let editingGroup = false;
let saveTimer: number | undefined;

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export function initNotes(context: NotesContext, initial: NotesData | null): void {
  ctx = context;
  setNotes(initial);
}

export function setNotes(next: NotesData | null): void {
  data = next && next.groups.length ? next : { groups: [{ id: 'geral', name: 'Geral', color: NOTE_COLORS[0] }], notes: [] };
  // Notas vazias que sobraram (ex.: criadas e nunca escritas) não aparecem.
  data.notes = data.notes.filter((n) => n.text.trim() !== '' || n.id === editingNote);
  if (!data.groups.some((g) => g.id === activeGroup)) activeGroup = data.groups[0].id;
}

/** Algo está sendo editado (a ilha não deve recriar o painel). */
export const notesEditing = (): boolean => editingNote !== null || editingGroup;

/**
 * Chave para saber quando redesenhar a aba. Editando, o texto digitado (nota ou nome do
 * grupo) fica de fora: redesenhar no meio da digitação perderia o cursor. Abrir/fechar a
 * edição, cor, grupo e fixar continuam redesenhando.
 */
export const notesKey = (): string => {
  if (!notesEditing()) return JSON.stringify([data, activeGroup, editingNote, editingGroup]);
  const groups = data.groups.map((g) => [g.id, g.color]);
  const notes = data.notes.map((n) => [n.id, n.groupId, n.color, n.pinned]);
  return JSON.stringify([groups, notes, activeGroup, editingNote, editingGroup]);
};

function persist(): void {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => ctx.save(data), 400);
}

function update(change: () => void): void {
  change();
  persist();
  ctx.render();
}

function stopEditing(): void {
  editingNote = null;
  editingGroup = false;
  // Notas vazias não ficam.
  data.notes = data.notes.filter((n) => n.text.trim() !== '');
  persist();
  ctx.keyboard(false);
  ctx.render();
}

function startEditing(noteId: string | null, group = false): void {
  editingNote = noteId;
  editingGroup = group;
  ctx.keyboard(true);
  ctx.render();
}

function swatches(current: string | null, pick: (color: string) => void): HTMLElement {
  return h(
    'div',
    { class: 'nt-swatches' },
    ...NOTE_COLORS.map((color) => {
      const dot = h('button', {
        class: `nt-swatch${color === current ? ' active' : ''}`,
        title: 'Cor',
        attrs: { type: 'button', 'aria-label': `Cor ${color}` },
        on: { click: () => pick(color) },
      });
      dot.style.background = color;
      return dot;
    })
  );
}

function textarea(value: string, placeholder: string, onInput: (value: string) => void): HTMLTextAreaElement {
  const el = h('textarea', {
    class: 'nt-text',
    attrs: { placeholder, rows: '4' },
    on: {
      input: () => onInput(el.value),
      keydown: (event) => {
        if (event.key === 'Escape' || (event.key === 'Enter' && (event.ctrlKey || event.metaKey))) stopEditing();
      },
    },
  });
  el.value = value;
  window.setTimeout(() => {
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, 80);
  return el;
}

// ------------------------------------------------------------------ Grupos

function groupBar(): HTMLElement {
  const group = data.groups.find((g) => g.id === activeGroup);
  const chips = data.groups.map((g) => {
    const count = data.notes.filter((n) => n.groupId === g.id).length;
    const chip = h(
      'button',
      {
        class: `nt-group${g.id === activeGroup ? ' active' : ''}`,
        title: g.id === activeGroup ? 'Clique de novo para editar o grupo' : g.name,
        attrs: { type: 'button' },
        on: {
          click: () => {
            if (g.id === activeGroup) startEditing(null, true);
            else {
              activeGroup = g.id;
              ctx.render();
            }
          },
        },
      },
      h('span', { class: 'nt-dot' }),
      g.name,
      count > 0 && h('span', { class: 'nt-count', text: String(count) })
    );
    chip.style.setProperty('--nt-color', g.color);
    return chip;
  });

  const add = h(
    'button',
    {
      class: 'nt-group add',
      title: 'Novo grupo',
      attrs: { type: 'button', 'aria-label': 'Novo grupo' },
      on: {
        click: () =>
          update(() => {
            const g = { id: uid(), name: 'Novo grupo', color: NOTE_COLORS[(data.groups.length + 4) % NOTE_COLORS.length] };
            data.groups.push(g);
            activeGroup = g.id;
            editingGroup = true;
            ctx.keyboard(true);
          }),
      },
    },
    '+'
  );

  const bar = h('div', { class: 'nt-groups' }, ...chips, add);
  if (!editingGroup || !group) return bar;

  // Editando o grupo ativo: nome, cor e excluir.
  const name = h('input', {
    class: 'c-input',
    attrs: { type: 'text', 'aria-label': 'Nome do grupo', maxlength: '30' },
    on: {
      input: () => {
        group.name = name.value.trim() || 'Sem nome';
        persist();
      },
      keydown: (event) => {
        if (event.key === 'Enter' || event.key === 'Escape') stopEditing();
      },
    },
  });
  name.value = group.name;
  window.setTimeout(() => name.select(), 80);

  return h(
    'div',
    {},
    bar,
    h(
      'div',
      { class: 'nt-group-edit' },
      name,
      swatches(group.color, (color) => update(() => (group.color = color))),
      data.groups.length > 1 &&
        h('button', {
          class: 'btn danger',
          text: 'Excluir grupo',
          title: 'As notas vão para o primeiro grupo',
          attrs: { type: 'button' },
          on: {
            click: () =>
              update(() => {
                const fallback = data.groups.find((g) => g.id !== group.id) as typeof group;
                data.notes.forEach((n) => {
                  if (n.groupId === group.id) n.groupId = fallback.id;
                });
                data.groups = data.groups.filter((g) => g.id !== group.id);
                activeGroup = fallback.id;
                editingGroup = false;
                ctx.keyboard(false);
              }),
          },
        }),
      h('button', { class: 'btn primary', text: 'Pronto', attrs: { type: 'button' }, on: { click: stopEditing } })
    )
  );
}

// ------------------------------------------------------------------ Notas

function noteCard(note: Note): HTMLElement {
  const color = note.color ?? data.groups.find((g) => g.id === note.groupId)?.color ?? NOTE_COLORS[0];
  if (editingNote === note.id) {
    const card = h(
      'div',
      { class: 'nt-card editing' },
      textarea(note.text, 'Escreva sua nota…', (value) => {
        note.text = value;
        note.updatedAt = Date.now();
        persist();
      }),
      h(
        'div',
        { class: 'nt-tools' },
        swatches(color, (c) => update(() => (note.color = c))),
        h(
          'select',
          {
            class: 'nt-move',
            title: 'Mover para o grupo',
            on: {
              change: (event) =>
                update(() => {
                  note.groupId = (event.target as HTMLSelectElement).value;
                }),
            },
          },
          ...data.groups.map((g) => {
            const option = h('option', { text: g.name, attrs: { value: g.id } });
            option.selected = g.id === note.groupId;
            return option;
          })
        ),
        h(
          'button',
          {
            class: 'icon-btn',
            title: 'Excluir nota',
            attrs: { type: 'button', 'aria-label': 'Excluir nota' },
            on: {
              click: () => {
                data.notes = data.notes.filter((n) => n.id !== note.id);
                stopEditing();
              },
            },
          },
          icon('x')
        ),
        h('button', { class: 'btn primary', text: 'Pronto', attrs: { type: 'button' }, on: { click: stopEditing } })
      )
    );
    card.style.setProperty('--nt-color', color);
    return card;
  }

  const card = h(
    'div',
    {
      class: `nt-card${note.pinned ? ' pinned' : ''}`,
      title: 'Clique para editar',
      attrs: { role: 'button', tabindex: '0' },
      on: {
        click: (event) => {
          if ((event.target as HTMLElement).closest('button')) return;
          startEditing(note.id);
        },
      },
    },
    h('div', { class: 'nt-body', text: note.text }),
    h(
      'div',
      { class: 'nt-foot' },
      h('span', { class: 'nt-time', text: fmt.relative(note.updatedAt) }),
      h(
        'button',
        {
          class: `icon-btn nt-pin${note.pinned ? ' active' : ''}`,
          title: note.pinned ? 'Desafixar' : 'Fixar no topo',
          attrs: { type: 'button', 'aria-label': 'Fixar' },
          on: { click: () => update(() => (note.pinned = !note.pinned)) },
        },
        icon('pin')
      )
    )
  );
  card.style.setProperty('--nt-color', color);
  return card;
}

/** Nota rápida (barra de comandos): vai para o grupo aberto. */
export function quickNote(text: string): void {
  data.notes.push({ id: uid(), groupId: activeGroup, text, color: null, pinned: false, updatedAt: Date.now() });
  persist();
}

export function notesPanel(): HTMLElement {
  const notes = data.notes
    .filter((n) => n.groupId === activeGroup)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);

  const addTile = h(
    'button',
    {
      class: 'nt-card nt-add',
      attrs: { type: 'button' },
      on: {
        click: () => {
          const note: Note = { id: uid(), groupId: activeGroup, text: '', color: null, pinned: false, updatedAt: Date.now() };
          data.notes.push(note);
          startEditing(note.id);
        },
      },
    },
    '+ Nova nota'
  );

  const cards: Child[] = notes.map(noteCard);
  const group = data.groups.find((g) => g.id === activeGroup);
  return stage({
    tab: 'notes',
    kick: 'Suas notas',
    title: group?.name ?? 'Notas',
    count: notes.length,
    options: [
      tabChoice('notes', 'style', 'Estilo', [['solid', 'Cor cheia'], ['soft', 'Cor suave'], ['line', 'Só a borda']], 'solid'),
      tabChoice('notes', 'cols', 'Colunas', [[2, '2'], [3, '3'], [4, '4']], 3),
      tabChoice('notes', 'text', 'Tamanho do texto', [['s', 'Pequeno'], ['m', 'Médio'], ['l', 'Grande']], 'm'),
    ],
    main: [h('div', { class: `nt-grid cols-${option('notes', 'cols', 3)} nt-${option('notes', 'style', 'solid')} text-${option('notes', 'text', 'm')}` }, addTile, ...cards)],
    side: [
      h('div', { class: 'st-card dark grow notes' }, h('small', { text: 'Grupos' }), groupBar()),
      card('light', 'No total', h('b', { class: 'big', text: String(data.notes.length) }), h('span', { text: data.notes.length === 1 ? 'nota guardada' : 'notas guardadas' })),
    ],
  });
}
