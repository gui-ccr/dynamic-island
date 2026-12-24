// Aba Jira: minhas tarefas, quadro (arrastar muda de coluna) e o trabalho da equipe.
// As consultas ficam em jira.rs; aqui só tela e estado.
import { invoke } from '@tauri-apps/api/core';
import { h, type Child } from './dom';
import { icon } from './icons';
import { ago, adfText, columnOf, daysLeft, dueText, groupMine, initials, matches, NO_FILTERS, quietDays, stepTo, STILL_DAYS, team, values, type Column, type Filters, type Issue, type Person, type Step } from './jira-format';
import { option, setTab } from './look';
import { card, pill, round, stage, tabChoice } from './stage';

interface Host {
  render(): void;
  active(): boolean;
  releaseKeyboard(): void;
  openTokens(): void;
  textField(options: { placeholder: string; label: string; value: string; onInput?: (value: string) => void; onSubmit: (value: string) => void }): HTMLInputElement;
}
interface Board {
  id: number;
  name: string;
  type: string;
  columns: Column[];
  issues: Issue[];
  more: boolean;
  sprints: { name: string; end: string | null; goal: string | null }[];
}
interface BoardRef {
  id: number;
  name: string;
  type: string;
  project: string | null;
}
interface User {
  id: string;
  name: string;
  photo?: string | null;
}
interface Detail extends Issue {
  description: unknown;
  /** Subtarefas, ou tarefas de um épico; null = não deu para carregar. */
  children: Issue[] | null;
  steps: Step[];
  comments: { author: string | null; authorId: string | null; photo: string | null; at: string; body: unknown }[];
}
type View = 'mine' | 'board' | 'team';

const FRESH_MS = 60_000;
/** O Jira pode demorar a mostrar uma mudança recente: até lá vale o que você fez aqui. */
const HOLD_MS = 45_000;
const PER_COLUMN = 40;

let host: Host;
let site: string | null | undefined;
let me: User | null = null;
let view: View | null = null;
let mine: { issues: Issue[]; more: boolean } | null = null;
let board: Board | null = null;
let boards: BoardRef[] | null = null;
let picking = false;
let filtering = false;
let open: Issue | null = null;
let detail: Detail | null = null;
let people: User[] | null = null;
let assigning = false;
let loading = 0;
let error = '';
let notice: { text: string; undo?: () => void } | null = null;
let armed = false;
let dragging = false;
let noticeTimer: number | undefined;
/** Conta conectada agora: resposta de uma conta que saiu é ignorada. */
let session = 0;
const loadedAt = { mine: 0, board: 0, me: 0, boards: 0 };
const busy = new Set<string>();
const form = { site: '', email: '', token: '' };
const comments = new Map<string, string>();
const held = new Map<string, { patch: Partial<Issue>; until: number }>();
const scrolls = new Map<string, number>();
let revision = 0;
let frozen = '';

const call = <T>(command: string, args?: Record<string, unknown>) => invoke<T>(`jira_${command}`, args);
const why = (e: unknown) => (typeof e === 'string' ? e : 'Algo deu errado ao falar com o Jira.');
const now = (): View => view ?? option<View>('jira', 'start', 'mine');
const filters = (): Filters => ({ ...NO_FILTERS, ...option<Partial<Filters>>('jira', 'filters', {}) });
const boardId = () => option<number>('jira', 'board', 0);

function paint(): void {
  revision += 1;
  host.render();
}

/** Durante o arrasto a tela não pode ser refeita: o cartão sumiria da mão. */
export function jiraKey(): string {
  if (!dragging) frozen = `${revision}|${Math.floor(Date.now() / 60_000)}`;
  return frozen;
}

export function initJira(next: Host): void {
  host = next;
  void call<string | null>('site').then(
    (s) => {
      site = s;
      paint();
    },
    () => {
      site = null;
      paint();
    }
  );
  // Só consulta com a aba na tela: fechada, não gasta nada.
  window.setInterval(() => host.active() && !dragging && ensure(), 15_000);
}

function say(text: string, undo?: () => void): void {
  notice = { text, undo };
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    notice = null;
    paint();
  }, 9000);
  paint();
}

function hold(key: string, patch: Partial<Issue>): void {
  held.set(key, { patch: { ...held.get(key)?.patch, ...patch }, until: Date.now() + HOLD_MS });
  settle();
}

/** Aplica por cima dos dados o que você acabou de mudar. */
function settle(): void {
  for (const [key, h] of held) if (h.until < Date.now()) held.delete(key);
  const fix = (i: Issue): Issue => ({ ...i, ...held.get(i.key)?.patch });
  if (mine) mine = { ...mine, issues: mine.issues.map(fix).filter((i) => i.stage !== 'done' && (!me || !i.whoId || i.whoId === me.id) && !(held.get(i.key) && i.whoId === null)) };
  if (board) board = { ...board, issues: board.issues.map(fix) };
  if (open) open = fix(open);
}

async function work(name: string, run: () => Promise<void>): Promise<void> {
  if (busy.has(name)) return;
  const turn = session;
  busy.add(name);
  loading += 1;
  try {
    await run();
    if (turn === session) error = '';
  } catch (e) {
    if (turn === session) error = why(e);
  }
  busy.delete(name);
  loading -= 1;
  paint();
}

/** A ilha acabou de abrir nesta aba: atualiza se os dados estiverem velhos. */
export const wakeJira = () => ensure();

/** Busca o que a tela atual precisa, se já passou do prazo. */
function ensure(force = false): void {
  if (!site) return;
  const turn = session;
  const old = (at: number) => force || Date.now() - at > FRESH_MS;
  // Deu erro: espera o prazo em vez de insistir a cada desenho da tela.
  if (!me && old(loadedAt.me)) {
    loadedAt.me = Date.now();
    void work('me', async () => {
      const found = await call<User>('me');
      if (turn === session) me = found;
    });
  }
  if (now() === 'mine') {
    if (old(loadedAt.mine) && !busy.has('mine')) {
      loadedAt.mine = Date.now();
      void work('mine', async () => {
        const found = await call<{ issues: Issue[]; more: boolean }>('mine');
        if (turn !== session) return;
        mine = found;
        settle();
      });
    }
    return;
  }
  const id = boardId();
  if (!id || picking) {
    if (!boards && old(loadedAt.boards)) {
      loadedAt.boards = Date.now();
      void work('boards', async () => {
        const found = await call<BoardRef[]>('boards');
        if (turn === session) boards = found;
      });
    }
    return;
  }
  if (old(loadedAt.board) && !busy.has(`board ${id}`)) {
    loadedAt.board = Date.now();
    void work(`board ${id}`, async () => {
      const found = await call<Board>('board', { id });
      if (turn !== session || boardId() !== id) return;
      board = found;
      settle();
    });
  }
}

// ------------------------------------------------------------------ Ações

const find = (key: string) => board?.issues.find((i) => i.key === key) ?? mine?.issues.find((i) => i.key === key);

function show(issue: Issue): void {
  open = issue;
  detail = null;
  assigning = false;
  people = null;
  paint();
  void work(`issue ${issue.key}`, async () => {
    const found = await call<Detail>('issue', { key: issue.key });
    if (open?.key !== issue.key) return;
    detail = found;
    // Aberta pelo atalho da tarefa principal, só tinha chave e título.
    open = found;
    settle();
  });
}

function close(): void {
  open = null;
  detail = null;
  assigning = false;
  paint();
}

/** Muda a tarefa de situação. Na tela a mudança é imediata; se o Jira recusar, volta. */
async function advance(issue: Issue, step: Step, undo: boolean): Promise<void> {
  const before = { statusId: issue.statusId, status: issue.status, stage: issue.stage };
  if (step.asks) {
    say(`“${step.name}” pede campos obrigatórios. Faça essa mudança no Jira.`);
    void call('open', { key: issue.key }).catch(() => {});
    return;
  }
  const same = board?.issues.find((i) => String(i.statusId) === String(step.toId));
  hold(issue.key, { statusId: step.toId, status: step.to, ...(same && { stage: same.stage }) });
  paint();
  try {
    await call('advance', { key: issue.key, step: step.id });
    if (open?.key === issue.key) show(find(issue.key) ?? open);
    say(`${issue.key} agora está em “${step.to}”.`, undo ? () => void back(issue.key, before) : undefined);
    // A situação "concluída" vem do Jira: confere logo em seguida.
    loadedAt.mine = 0;
    window.setTimeout(() => {
      loadedAt.board = 0;
      if (host.active()) ensure();
    }, 4000);
  } catch (e) {
    hold(issue.key, before);
    held.delete(issue.key);
    say(why(e));
  }
}

async function back(key: string, before: Pick<Issue, 'statusId' | 'status' | 'stage'>): Promise<void> {
  notice = null;
  const issue = find(key) ?? open;
  if (!issue || issue.key !== key) return;
  await moveTo(issue, { name: before.status ?? '', statuses: [String(before.statusId)], max: null }, false);
}

async function moveTo(issue: Issue, column: Column, undo = true): Promise<void> {
  const before = { statusId: issue.statusId, status: issue.status, stage: issue.stage };
  // O cartão já vai para a coluna enquanto o Jira diz quais mudanças permite.
  if (column.statuses[0]) hold(issue.key, { statusId: column.statuses[0] });
  paint();
  try {
    const step = stepTo(await call<Step[]>('steps', { key: issue.key }), column);
    hold(issue.key, before);
    held.delete(issue.key);
    if (step) await advance({ ...issue, ...before }, step, undo);
    else say(`O fluxo do Jira não deixa ${issue.key} ir de “${before.status}” para “${column.name}”.`);
  } catch (e) {
    hold(issue.key, before);
    held.delete(issue.key);
    say(why(e));
  }
}

async function assign(issue: Issue, person: User | null): Promise<void> {
  const before = { whoId: issue.whoId, who: issue.who, photo: issue.photo };
  assigning = false;
  hold(issue.key, { whoId: person?.id ?? null, who: person?.name ?? null, photo: person?.photo ?? null });
  paint();
  try {
    await call('assign', { key: issue.key, person: person?.id ?? null });
    loadedAt.mine = 0;
    say(person ? `${issue.key} agora é de ${person.name}.` : `${issue.key} ficou sem responsável.`);
  } catch (e) {
    hold(issue.key, before);
    held.delete(issue.key);
    say(why(e));
  }
}

function findPeople(issue: Issue, name = ''): void {
  void work(`people ${issue.key} ${name}`, async () => {
    const found = await call<User[]>('people', { key: issue.key, name });
    if (open?.key === issue.key) people = found;
  });
}

async function comment(issue: Issue): Promise<void> {
  const text = (comments.get(issue.key) ?? '').trim();
  if (!text || busy.has('comment')) return;
  host.releaseKeyboard();
  await work('comment', async () => {
    await call('comment', { key: issue.key, text });
    comments.delete(issue.key);
    say('Comentário enviado.');
    if (open?.key === issue.key) show(issue);
  });
}

function connect(): void {
  host.releaseKeyboard();
  void work('connect', async () => {
    const reply = await call<{ site: string; me: User }>('connect', { ...form });
    session += 1;
    site = reply.site;
    me = reply.me;
    form.token = '';
    loadedAt.mine = loadedAt.board = loadedAt.boards = 0;
  });
}

function disconnect(): void {
  if (!armed) {
    armed = true;
    window.setTimeout(() => {
      armed = false;
      paint();
    }, 4000);
    paint();
    return;
  }
  armed = false;
  void call('disconnect').then(() => {
    session += 1;
    site = null;
    me = mine = board = boards = open = detail = null;
    filtering = false;
    error = '';
    held.clear();
    photos.clear();
    setTab('jira', { board: 0, filters: NO_FILTERS });
    paint();
  });
}

// ------------------------------------------------------------------ Peças

const HUES = ['#7cc4ff', '#ffb86b', '#d3a4ff', '#7ee0b5', '#ff9d9d', '#f2dd6e', '#8fb0ff'];
/** Fotos já baixadas; '' = não tem ou não deu. A página não acessa a internet: quem baixa é o jira.rs. */
const photos = new Map<string, string>();
function photo(url: string): string {
  const found = photos.get(url);
  if (found !== undefined) return found;
  photos.set(url, '');
  void call<string>('photo', { url }).then(
    (data) => {
      photos.set(url, data);
      // Põe no lugar, sem refazer a tela.
      document.querySelectorAll<HTMLElement>('.jr-face').forEach((el) => el.dataset.photo === url && wear(el, data));
    },
    () => {}
  );
  return '';
}
function wear(el: HTMLElement, data: string): void {
  el.textContent = '';
  el.style.background = `center / cover url("${data}")`;
}

function face(name: string | null, id: string | null, url?: string | null): HTMLElement {
  if (!id) return h('i', { class: 'jr-face none', title: 'Sem responsável', text: '?' });
  const n = [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const el = h('i', { class: 'jr-face', title: name ?? '', text: initials(name ?? '?'), css: { background: HUES[n % HUES.length] } });
  if (url) {
    el.dataset.photo = url;
    const data = photo(url);
    if (data) wear(el, data);
  }
  return el;
}

function due(issue: Issue): Child {
  const days = daysLeft(issue.due);
  if (days === null || issue.stage === 'done') return null;
  return h('em', { class: days < 0 ? 'late' : days <= 1 ? 'soon' : '', text: dueText(issue.due) });
}

function ticket(issue: Issue, drag: boolean): HTMLElement {
  const quiet = issue.stage === 'indeterminate' ? quietDays(issue) : 0;
  const el = h(
    'button',
    { class: `jr-card${open?.key === issue.key ? ' on' : ''}`, attrs: { type: 'button', 'data-key': issue.key } },
    h('b', { text: issue.title, title: issue.title }),
    issue.isSub && issue.parent && h('small', { class: 'jr-up', text: `↳ ${issue.parent}`, title: `Subtarefa de ${issue.parentKey}: ${issue.parent}` }),
    h('span', {}, h('small', { text: [issue.key, drag ? issue.kind : issue.status].filter(Boolean).join(' · ') }), due(issue), quiet >= STILL_DAYS && h('em', { text: `${quiet} dias sem mudança` }), !!issue.subs && h('em', { text: `${issue.subsDone}/${issue.subs} subtarefas` }), drag && face(issue.who, issue.whoId, issue.photo))
  );
  if (drag) el.addEventListener('pointerdown', (event) => lift(event, el, issue));
  el.addEventListener('click', () => !el.classList.contains('lifted') && show(issue));
  return el;
}

/** Arrastar o cartão até outra coluna. Menos de 6 px de movimento é um clique. */
function lift(event: PointerEvent, el: HTMLElement, issue: Issue): void {
  if (event.button !== 0) return;
  const [x, y] = [event.clientX, event.clientY];
  const area = el.closest('.jr-board') as HTMLElement;
  let ghost: HTMLElement | null = null;
  let target: HTMLElement | null = null;
  const box = el.getBoundingClientRect();
  // A ilha usa zoom: a medida na tela não é a mesma do CSS.
  const zoom = box.width / el.offsetWidth || 1;
  const aim = (next: HTMLElement | null) => {
    if (next === target) return;
    target?.classList.remove('over');
    target = next;
    target?.classList.add('over');
  };
  const move = (e: PointerEvent) => {
    const [dx, dy] = [e.clientX - x, e.clientY - y];
    if (!ghost) {
      if (Math.hypot(dx, dy) < 6) return;
      dragging = true;
      el.classList.add('lifted');
      ghost = el.cloneNode(true) as HTMLElement;
      ghost.className = 'jr-card jr-ghost';
      ghost.style.width = `${el.offsetWidth}px`;
      const base = area.getBoundingClientRect();
      ghost.style.left = `${(box.left - base.left) / zoom + area.scrollLeft}px`;
      ghost.style.top = `${(box.top - base.top) / zoom}px`;
      area.append(ghost);
    }
    const edge = area.getBoundingClientRect();
    if (e.clientX > edge.right - 50) area.scrollLeft += 14;
    else if (e.clientX < edge.left + 50) area.scrollLeft -= 14;
    ghost.style.transform = `translate(${dx / zoom}px, ${dy / zoom}px) rotate(1.5deg)`;
    aim((document.elementFromPoint(e.clientX, e.clientY)?.closest('.jr-col') as HTMLElement | null) ?? null);
  };
  const stop = (drop: boolean) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('blur', cancel);
    if (!ghost) return;
    const to = target ? Number(target.dataset.column) : -1;
    aim(null);
    ghost.remove();
    // O clique vem logo depois de soltar: ainda não é para abrir a tarefa.
    window.setTimeout(() => el.classList.remove('lifted'), 0);
    dragging = false;
    if (drop && board && to >= 0 && to !== columnOf(board.columns, issue)) void moveTo(issue, board.columns[to]);
    else paint();
  };
  const up = () => stop(true);
  const cancel = () => stop(false);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('blur', cancel);
}

/** Lista que volta para onde estava depois de a tela ser refeita. */
function keep<T extends HTMLElement>(name: string, el: T): T {
  const at = scrolls.get(name) ?? 0;
  if (at) requestAnimationFrame(() => (el.scrollTop = at));
  el.addEventListener('scroll', () => scrolls.set(name, el.scrollTop), { passive: true });
  return el;
}

const blank = (title: string, text: string) => h('div', { class: 'empty' }, icon('board'), h('strong', { text: title }), h('span', { text }));

// ------------------------------------------------------------------ Telas

function mineView(): Child {
  if (!mine) return blank(error ? 'Não deu para abrir' : 'Buscando suas tarefas…', error);
  if (!mine.issues.length) return blank('Nada pendente com você', 'As tarefas atribuídas a você aparecem aqui.');
  const list = myIssues();
  if (!list.length) return blank('Nada com estes filtros', 'Limpe os filtros para ver todas.');
  return keep(
    'mine',
    h(
      'div',
      { class: 'jr-list' },
      ...groupMine(list).flatMap(([name, list]) => [h('h4', { class: name === 'Atrasadas' ? 'late' : '' }, name, h('em', { text: String(list.length) })), h('div', { class: 'jr-grid' }, ...list.map((i) => ticket(i, false)))]),
      mine.more && h('small', { text: 'Mostrando as 100 atualizadas mais recentemente.' })
    )
  );
}

function pickBoard(): Child {
  if (!boards) return blank(error ? 'Não deu para abrir' : 'Buscando os quadros…', error);
  if (!boards.length) return blank('Nenhum quadro encontrado', 'Sua conta não tem acesso a nenhum quadro neste site.');
  const rows = boards.map((b) =>
    h(
      'button',
      {
        class: 'jr-pick',
        attrs: { type: 'button' },
        on: {
          click: () => {
            host.releaseKeyboard();
            if (b.id !== boardId()) {
              board = null;
              setTab('jira', { filters: { ...filters(), who: [], parent: [] } });
              open = null;
            }
            picking = false;
            loadedAt.board = 0;
            setTab('jira', { board: b.id });
            paint();
          },
        },
      },
      icon('board'),
      h('b', { text: b.name }),
      h('small', { text: [b.project, b.type === 'scrum' ? 'Scrum' : b.type === 'kanban' ? 'Kanban' : ''].filter(Boolean).join(' · ') })
    )
  );
  const search = host.textField({
    placeholder: 'Procurar quadro…',
    label: 'Procurar quadro',
    value: '',
    // Filtra o que já está na tela, sem refazer (o campo perderia o cursor).
    onInput: (text) => rows.forEach((r) => (r.hidden = !r.textContent!.toLowerCase().includes(text.trim().toLowerCase()))),
    onSubmit: () => rows.find((r) => !r.hidden)?.click(),
  });
  return h('div', { class: 'jr-picker' }, boards.length > 8 && search, h('div', { class: 'jr-list' }, h('div', { class: 'jr-grid' }, ...rows)));
}

const shown = (b: Board) => b.issues.filter((i) => matches(i, filters()));

// ------------------------------------------------------------------ Filtros

type ListFilter = 'who' | 'kind' | 'priority' | 'parent';
function setFilters(patch: Partial<Filters>): void {
  setTab('jira', { filters: { ...filters(), ...patch } });
  paint();
}
const flip = (name: ListFilter, value: string) => () => {
  const now = filters()[name];
  setFilters({ [name]: now.includes(value) ? now.filter((x) => x !== value) : [...now, value] });
};
const MAX_FACES = 8;

/** Quem tem tarefa na lista: você primeiro, sem responsável por último. */
function crowd(issues: Issue[]): Person[] {
  const mineFirst = (p: Person) => (p.id === me?.id ? 0 : p.id ? 1 : 2);
  return team(issues).sort((a, b) => mineFirst(a) - mineFirst(b));
}

/** Fotos para filtrar com um clique + botão com os outros filtros. */
function filterBar(issues: Issue[], withPeople: boolean): Child[] {
  const f = filters();
  const all = withPeople ? crowd(issues) : [];
  const count = f.kind.length + f.priority.length + f.parent.length + Number(f.late) + (withPeople ? f.who.length : 0);
  return [
    all.length > 0 &&
      h(
        'div',
        { class: 'jr-faces' },
        ...all.slice(0, MAX_FACES).map((p) => {
          const on = f.who.includes(p.id ?? '');
          const text = p.id === me?.id ? `${p.name} (você)` : p.name;
          return h('button', { class: on ? 'on' : '', title: text, attrs: { type: 'button', 'aria-label': `Filtrar por ${text}`, 'aria-pressed': String(on) }, on: { click: flip('who', p.id ?? '') } }, face(p.name, p.id, p.photo));
        })
      ),
    pill(count ? `Filtros · ${count}` : 'Filtros', filtering || count > 0, () => {
      filtering = !filtering;
      paint();
    }),
    count > 0 && pill('Limpar', false, () => setFilters(withPeople ? NO_FILTERS : { ...NO_FILTERS, who: f.who })),
  ];
}

function filterPanel(issues: Issue[], withPeople: boolean): Child {
  if (!filtering) return null;
  const f = filters();
  const group = (title: string, name: ListFilter, list: [string, string, number][]) => {
    // Escolhido que sumiu da lista continua visível, para poder desmarcar.
    const gone = f[name].filter((v) => !list.some((x) => x[0] === v)).map((v): [string, string, number] => [v, name === 'who' ? 'Outra pessoa' : v || 'Nenhum', 0]);
    const options = [...list, ...gone];
    return (options.length > 1 || gone.length > 0) && h('div', {}, h('small', { text: title }), h('div', { class: 'ov-chips' }, ...options.map(([value, text, n]) => pill(`${text} ${n}`, f[name].includes(value), flip(name, value)))));
  };
  const plain = (pick: (i: Issue) => string | null, none: string) => values(issues, pick).map(([v, n]): [string, string, number] => [v, v || none, n]);
  return h(
    'div',
    { class: 'jr-filters' },
    withPeople && group('Responsável', 'who', crowd(issues).map((p) => [p.id ?? '', p.name, p.todo.length + p.doing.length + p.done.length])),
    group('Tipo', 'kind', plain((i) => i.kind, 'Sem tipo')),
    group('Prioridade', 'priority', plain((i) => i.priority, 'Sem prioridade')),
    group('Épico ou tarefa principal', 'parent', plain((i) => i.parent, 'Nenhum')),
    h('div', {}, h('small', { text: 'Prazo' }), h('div', { class: 'ov-chips' }, pill('Só atrasadas', f.late, () => setFilters({ late: !f.late }))))
  );
}
/** Em "Minhas tarefas" o responsável é sempre você. */
const myIssues = () => mine?.issues.filter((i) => matches(i, { ...filters(), who: [] })) ?? [];

function boardView(): Child {
  if (!board) return blank(error ? 'Não deu para abrir o quadro' : 'Abrindo o quadro…', error);
  const b = board;
  if (!b.issues.length) return blank(b.type === 'scrum' && !b.sprints.length ? 'Nenhum sprint ativo' : 'Quadro vazio', b.type === 'scrum' ? 'Inicie um sprint no Jira para ver as tarefas aqui.' : 'Não há tarefas neste quadro.');
  const list = shown(b);
  const el = h(
    'div',
    { class: 'jr-board' },
    ...b.columns.map((column, at) => {
      const inside = list.filter((i) => columnOf(b.columns, i) === at);
      return h(
        'section',
        { class: 'jr-col', attrs: { 'data-column': String(at) } },
        h('h4', { class: column.max && inside.length > column.max ? 'late' : '' }, column.name, h('em', { text: column.max ? `${inside.length}/${column.max}` : String(inside.length) })),
        keep(`column ${b.id} ${at}`, h('div', { class: 'jr-stack' }, ...inside.slice(0, PER_COLUMN).map((i) => ticket(i, true)), inside.length > PER_COLUMN && h('small', { text: `Mais ${inside.length - PER_COLUMN} no Jira` })))
      );
    })
  );
  const left = scrolls.get(`board ${b.id}`) ?? 0;
  if (left) requestAnimationFrame(() => (el.scrollLeft = left));
  el.addEventListener('scroll', () => scrolls.set(`board ${b.id}`, el.scrollLeft), { passive: true });
  // Rolar o quadro para o lado não pode trocar de aba.
  el.addEventListener('wheel', (e) => el.scrollWidth > el.clientWidth && Math.abs(e.deltaX) > Math.abs(e.deltaY) && e.stopPropagation(), { passive: true });
  return el;
}

function personCard(p: Person): HTMLElement {
  const count = (n: number, text: string, cls = '') => h('span', { class: cls }, h('b', { text: String(n) }), h('small', { text }));
  return h(
    'article',
    { class: 'jr-person' },
    h('header', {}, face(p.name, p.id, p.photo), h('b', { text: p.id && p.id === me?.id ? `${p.name} (você)` : p.name }), pill('Ver no quadro', false, () => { view = 'board'; setFilters({ who: [p.id ?? ''] }); })),
    h('div', { class: 'jr-counts' }, count(p.todo.length, 'a fazer'), count(p.doing.length, 'fazendo', 'doing'), count(p.done.length, 'concluídas')),
    ...p.doing.slice(0, 3).map((i) => {
      const quiet = quietDays(i);
      return h('button', { class: 'jr-line', attrs: { type: 'button' }, on: { click: () => show(i) } }, h('span', { text: i.title, title: i.title }), h('small', { class: quiet >= STILL_DAYS ? 'late' : '', text: quiet >= STILL_DAYS ? `${quiet} dias sem mudança` : ago(i.updated) }));
    }),
    p.doing.length > 3 && h('small', { text: `e mais ${p.doing.length - 3} em andamento` }),
    !p.doing.length && h('small', { text: 'Nada em andamento agora.' })
  );
}

function teamView(): Child {
  if (!board) return blank(error ? 'Não deu para abrir' : 'Buscando o trabalho da equipe…', error);
  const list = team(shown(board));
  if (!list.length) return board.issues.length ? blank('Nada com estes filtros', 'Limpe os filtros para ver todos.') : blank('Nada para mostrar', 'Este quadro não tem tarefas agora.');
  return keep('team', h('div', { class: 'jr-list' }, h('div', { class: 'jr-team' }, ...list.map(personCard))));
}

const STAGES: Record<string, string> = { done: 'done', indeterminate: 'doing' };
/** Tarefas de dentro desta. */
function childList(d: Detail): Child[] {
  if (!d.children) return [h('h5', { text: 'Subtarefas' }), h('small', { text: 'Não deu para carregar as subtarefas.' })];
  if (!d.children.length) return [];
  const all = d.children.map((c): Issue => ({ ...c, ...held.get(c.key)?.patch }));
  const done = all.filter((c) => c.stage === 'done').length;
  return [
    h('h5', { text: `${all.every((c) => c.isSub) ? 'Subtarefas' : 'Tarefas dentro desta'} · ${done} de ${all.length}` }),
    ...all.map((c) =>
      h(
        'button',
        { class: `jr-sub ${STAGES[c.stage ?? ''] ?? ''}`, title: `${c.key}: ${c.title}`, attrs: { type: 'button' }, on: { click: () => show(c) } },
        h('i', { class: 'jr-dot' }, c.stage === 'done' && icon('check')),
        h('span', {}, h('b', { text: c.title }), h('small', { text: [c.key, c.status].filter(Boolean).join(' · ') })),
        face(c.who, c.whoId, c.photo)
      )
    ),
  ];
}
/** Vai para a tarefa principal; o resto dos dados chega com a consulta. */
function showParent(key: string, title: string): void {
  show(find(key) ?? { key, title, statusId: null, status: null, stage: null, who: null, whoId: null, priority: null, kind: null, updated: null, due: null, project: null, parent: null } as unknown as Issue);
}

function detailSide(issue: Issue): Child[] {
  const d = detail?.key === issue.key ? detail : null;
  const text = d ? adfText(d.description) : '';
  const steps = d?.steps.filter((s) => String(s.toId) !== String(issue.statusId)) ?? [];
  const write = host.textField({
    placeholder: 'Escreva um comentário…',
    label: `Comentar em ${issue.key}`,
    value: comments.get(issue.key) ?? '',
    onInput: (value) => comments.set(issue.key, value),
    onSubmit: () => void comment(issue),
  });
  const person = (p: User | null) =>
    h('button', { class: 'st-line', attrs: { type: 'button' }, on: { click: () => void assign(issue, p) } }, face(p?.name ?? null, p?.id ?? null, p?.photo), h('span', { text: p?.name ?? 'Sem responsável' }));
  return [
    keep(
      `issue ${issue.key}`,
      card(
        'dark grow jr-detail',
        '',
        h('div', { class: 'ov-row' }, h('small', { text: [issue.key, issue.kind].filter(Boolean).join(' · ') }), h('div', { class: 'st-tools' }, round('open', 'Abrir no Jira', () => void call('open', { key: issue.key }).catch((e) => say(why(e)))), round('x', 'Fechar', close))),
        issue.parentKey && h('button', { class: 'jr-parent', title: `Abrir ${issue.parentKey}`, attrs: { type: 'button' }, on: { click: () => showParent(issue.parentKey!, issue.parent ?? '') } }, icon('back'), h('span', { text: `${issue.parentKey} · ${issue.parent ?? ''}` })),
        h('b', { text: issue.title }),
        h('div', { class: 'jr-facts' }, issue.status && h('em', { class: 'now', text: issue.status }), issue.priority && h('em', { text: issue.priority }), due(issue)),
        h('h5', { text: 'Responsável' }),
        h(
          'button',
          {
            class: 'st-line',
            title: 'Trocar o responsável',
            attrs: { type: 'button', 'aria-expanded': String(assigning) },
            on: {
              click: () => {
                assigning = !assigning;
                if (assigning && !people) findPeople(issue);
                paint();
              },
            },
          },
          face(issue.who, issue.whoId, issue.photo),
          h('span', { text: issue.who ?? 'Sem responsável' }),
          icon('pencil')
        ),
        assigning &&
          h(
            'div',
            { class: 'jr-people' },
            host.textField({ placeholder: 'Procurar pessoa e Enter', label: 'Procurar pessoa', value: '', onSubmit: (name) => { host.releaseKeyboard(); people = null; findPeople(issue, name.trim()); paint(); } }),
            me && me.id !== issue.whoId && person(me),
            ...(people ?? []).filter((p) => p.id !== issue.whoId && p.id !== me?.id).map(person),
            issue.whoId && person(null),
            !people && h('small', { text: 'Buscando pessoas…' })
          ),
        h('h5', { text: 'Mover para' }),
        d
          ? steps.length
            ? h('div', { class: 'ov-chips' }, ...steps.map((s) => pill(s.asks ? `${s.to} (no Jira)` : s.to, false, () => void advance(issue, s, true))))
            : h('small', { text: 'O fluxo do Jira não oferece mudanças para você nesta tarefa.' })
          : h('small', { text: busy.has(`issue ${issue.key}`) ? 'Carregando…' : 'Não deu para carregar.' }),
        ...(d ? childList(d) : []),
        text && h('h5', { text: 'Descrição' }),
        text && h('p', { text: text.length > 1500 ? `${text.slice(0, 1500)}…` : text }),
        d && h('h5', { text: d.comments.length ? 'Últimos comentários' : 'Sem comentários' }),
        ...(d?.comments ?? []).map((c) => h('div', { class: 'jr-note' }, h('div', {}, face(c.author, c.authorId, c.photo), h('small', { text: `${c.author ?? 'Alguém'} · ${ago(c.at)}` })), h('p', { text: adfText(c.body).slice(0, 600) })))
      )
    ),
    h('div', { class: 'jr-write' }, write, round('forward', 'Enviar comentário', () => void comment(issue))),
  ];
}

function login(): HTMLElement {
  const field = (key: keyof typeof form, label: string, placeholder: string) => {
    const input = host.textField({ placeholder, label, value: form[key], onInput: (value) => (form[key] = value), onSubmit: connect });
    if (key === 'token') input.type = 'password';
    return h('label', { class: 'bl-field' }, h('small', { text: label }), input);
  };
  const wait = busy.has('connect');
  return stage({
    tab: 'jira',
    kick: 'Tarefas da equipe',
    title: 'Jira',
    main: [
      h(
        'form',
        { class: 'jr-login', on: { submit: (e) => e.preventDefault() } },
        field('site', 'Site do Jira', 'minhaempresa.atlassian.net'),
        field('email', 'E-mail da sua conta Atlassian', 'voce@empresa.com.br'),
        field('token', 'Token de API', 'Cole aqui'),
        error && h('p', { class: 'jr-error', text: error, attrs: { role: 'alert' } }),
        h('button', { class: 'bl-save', text: wait ? 'Conectando…' : 'Conectar', attrs: { type: 'button', ...(wait && { disabled: '' }) }, on: { click: connect } })
      ),
    ],
    side: [
      card('lime', 'Como pegar o token', h('b', { text: 'Leva um minuto' }), h('span', { text: 'Na página da Atlassian, clique em “Create API token” (a opção sem “scopes”), dê um nome e copie.' }), h('button', { class: 'st-btn', text: 'Abrir a página', attrs: { type: 'button' }, on: { click: () => host.openTokens() } })),
      card('dark', 'Privacidade', h('span', { text: 'O token fica criptografado neste computador e só é enviado para o site do seu Jira. A ilha vê e faz apenas o que a sua conta já pode.' })),
    ],
  });
}

export function jiraPanel(): HTMLElement {
  if (site === undefined) return stage({ tab: 'jira', kick: 'Tarefas da equipe', title: 'Jira', main: [blank('Abrindo…', '')] });
  if (!site) return login();
  // Depois de montar a tela: buscar também redesenha.
  queueMicrotask(() => host.active() && ensure());
  const v = now();
  const choosing = v !== 'mine' && (picking || !boardId());
  const go = (next: View) => () => {
    view = next;
    picking = false;
    error = '';
    paint();
  };
  const tabs: [View, string][] = [['mine', 'Minhas tarefas'], ['board', 'Quadro'], ['team', 'Equipe']];
  const sprint = board?.sprints[0];
  const pool = choosing ? null : v === 'mine' ? mine?.issues : board?.issues;
  const hasError = error && (v === 'mine' ? mine : board);
  return stage({
    tab: 'jira',
    kick: v === 'mine' ? site : choosing ? 'Escolha um quadro' : [board?.name, sprint?.name, sprint?.end && dueText(sprint.end).replace('Vence', 'termina').replace('Prazo', 'até').replace('Venceu', 'terminou').replace('Atrasada', 'terminou')].filter(Boolean).join(' · ') || 'Quadro',
    title: v === 'mine' ? 'Minhas tarefas' : choosing ? 'Quadros' : v === 'board' ? 'Quadro' : 'Equipe',
    count: v === 'mine' ? mine && myIssues().length || undefined : choosing ? boards?.length : v === 'board' ? board && shown(board).length || undefined : undefined,
    actions: [
      ...tabs.map(([id, text]) => pill(text, id === v, go(id))),
      v !== 'mine' && round('board', 'Trocar de quadro', () => { picking = !picking; paint(); }, picking),
      round('refresh', loading ? 'Atualizando…' : 'Atualizar', () => { boards = choosing ? null : boards; ensure(true); }),
    ],
    main: [
      !!(notice || hasError || pool?.length) &&
        h(
          'div',
          { class: 'jr-bar', attrs: { 'aria-live': 'polite' } },
          ...(pool?.length ? filterBar(pool, v !== 'mine') : []),
          notice ? h('span', { class: 'jr-say', text: notice.text }) : hasError ? h('span', { class: 'jr-say late', text: error }) : null,
          notice?.undo && pill('Desfazer', false, notice.undo),
          !notice && !hasError && v === 'board' && !choosing && h('small', { text: board?.more ? 'Quadro muito grande: mostrando parte das tarefas.' : 'Arraste um cartão para mudar de coluna.' })
        ),
      pool?.length ? filterPanel(pool, v !== 'mine') : null,
      v === 'mine' ? mineView() : choosing ? pickBoard() : v === 'board' ? boardView() : teamView(),
    ],
    side: open && !choosing ? detailSide(open) : undefined,
    options: [
      tabChoice<View>('jira', 'start', 'Abrir em', tabs, 'mine'),
      h('div', { class: 'st-opt' }, h('small', { text: `Conectado em ${site}${me ? ` como ${me.name}` : ''}` }), h('div', { class: 'ov-chips' }, pill(armed ? 'Confirmar: desconectar' : 'Desconectar', armed, disconnect))),
    ],
  });
}
