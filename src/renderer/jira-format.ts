// Contas e textos da aba Jira, sem tela (testáveis).
export interface Issue {
  key: string;
  title: string;
  statusId: string | null;
  status: string | null;
  /** new = a fazer, indeterminate = em andamento, done = concluído. */
  stage: string | null;
  who: string | null;
  whoId: string | null;
  priority: string | null;
  kind: string | null;
  updated: string | null;
  due: string | null;
  project: string | null;
  parent: string | null;
  photo?: string | null;
  parentKey?: string | null;
  isSub?: boolean | null;
  /** Subtarefas: total e concluídas. */
  subs?: number;
  subsDone?: number;
}
/** Nenhum valor numa lista = sem filtro. Responsável '' = sem responsável. */
export interface Filters {
  who: string[];
  kind: string[];
  priority: string[];
  parent: string[];
  late: boolean;
}
export interface Column {
  name: string;
  statuses: string[];
  max: number | null;
}
export interface Step {
  id: string;
  name: string;
  toId: string;
  to: string;
  /** Pede um campo obrigatório: só dá para fazer no Jira. */
  asks: boolean;
}
export interface Person {
  id: string | null;
  name: string;
  photo?: string | null;
  todo: Issue[];
  doing: Issue[];
  done: Issue[];
  /** Em andamento e sem nenhuma mudança há dias. */
  still: Issue[];
}

const DAY = 864e5;
export const STILL_DAYS = 3;

/** Texto simples de um documento do Jira (ADF). */
export function adfText(node: unknown): string {
  const walk = (n: any): string => {
    if (!n || typeof n !== 'object') return '';
    const inner = Array.isArray(n.content) ? n.content.map(walk) : [];
    switch (n.type) {
      case 'text':
        return String(n.text ?? '');
      case 'hardBreak':
        return '\n';
      case 'mention':
      case 'emoji':
        return String(n.attrs?.text ?? n.attrs?.shortName ?? '');
      case 'inlineCard':
      case 'blockCard':
        return String(n.attrs?.url ?? '');
      case 'media':
        return '[anexo]';
      case 'listItem':
      case 'taskItem':
        return `• ${inner.join('').trim()}\n`;
      case 'tableCell':
      case 'tableHeader':
        return `${inner.join('').trim()}  `;
      case 'paragraph':
      case 'heading':
      case 'codeBlock':
      case 'tableRow':
      case 'mediaSingle':
        return `${inner.join('')}\n`;
      default:
        return inner.join('');
    }
  };
  return walk(node).replace(/\n{3,}/g, '\n\n').trim();
}

export const columnOf = (columns: Column[], issue: Issue): number => columns.findIndex((c) => c.statuses.includes(String(issue.statusId)));

/** O passo do fluxo que leva a tarefa para a coluna; prefere um que não peça campos. */
export function stepTo(steps: Step[], column: Column): Step | undefined {
  const fit = steps.filter((s) => column.statuses.includes(String(s.toId)));
  return fit.find((s) => !s.asks) ?? fit[0];
}

/** Dias de calendário até o prazo (negativo = atrasada). */
export function daysLeft(due: string | null, now = new Date()): number | null {
  const m = due?.match(/^(\d{4})-(\d\d)-(\d\d)/);
  if (!m) return null;
  return Math.round((new Date(+m[1], +m[2] - 1, +m[3]).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / DAY);
}

export function dueText(due: string | null, now = new Date()): string {
  const days = daysLeft(due, now);
  if (days === null) return '';
  if (days < 0) return days === -1 ? 'Venceu ontem' : `Atrasada há ${-days} dias`;
  if (days === 0) return 'Vence hoje';
  if (days === 1) return 'Vence amanhã';
  return days < 7 ? `Vence em ${days} dias` : `Prazo ${due!.slice(8, 10)}/${due!.slice(5, 7)}`;
}

/** O Jira manda "+0000" sem dois-pontos. */
export const time = (iso: string | null) => (iso ? Date.parse(iso.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : NaN);

export function quietDays(issue: Issue, now = Date.now()): number {
  const at = time(issue.updated);
  return Number.isNaN(at) ? 0 : Math.max(0, Math.floor((now - at) / DAY));
}

export function ago(iso: string | null, now = Date.now()): string {
  const min = Math.floor((now - time(iso)) / 60_000);
  if (Number.isNaN(min)) return '';
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  if (min < 1440) return `há ${Math.floor(min / 60)} h`;
  const days = Math.floor(min / 1440);
  return days === 1 ? 'ontem' : `há ${days} dias`;
}

export function team(issues: Issue[], now = Date.now()): Person[] {
  const people = new Map<string, Person>();
  for (const issue of issues) {
    const id = issue.whoId ?? '';
    const p = people.get(id) ?? { id: issue.whoId, name: issue.who ?? 'Sem responsável', photo: issue.photo, todo: [], doing: [], done: [], still: [] };
    people.set(id, p);
    if (issue.stage === 'done') p.done.push(issue);
    else if (issue.stage === 'indeterminate') {
      p.doing.push(issue);
      if (quietDays(issue, now) >= STILL_DAYS) p.still.push(issue);
    } else p.todo.push(issue);
  }
  // Sem responsável por último.
  return [...people.values()].sort((a, b) => Number(!a.id) - Number(!b.id) || a.name.localeCompare(b.name, 'pt-BR'));
}

export const NO_FILTERS: Filters = { who: [], kind: [], priority: [], parent: [], late: false };
export const isLate = (issue: Issue, now = new Date()) => issue.stage !== 'done' && (daysLeft(issue.due, now) ?? 0) < 0;

/** Dentro de um filtro vale qualquer um dos escolhidos; entre filtros, todos. */
export function matches(issue: Issue, f: Filters, now = new Date()): boolean {
  const fits = (wanted: string[], value: string | null) => !wanted.length || wanted.includes(value ?? '');
  return fits(f.who, issue.whoId) && fits(f.kind, issue.kind) && fits(f.priority, issue.priority) && fits(f.parent, issue.parent) && (!f.late || isLate(issue, now));
}

/** Valores que existem na lista, do mais usado para o menos usado. */
export function values(issues: Issue[], pick: (i: Issue) => string | null): [string, number][] {
  const count = new Map<string, number>();
  for (const i of issues) count.set(pick(i) ?? '', (count.get(pick(i) ?? '') ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'pt-BR'));
}

/** Minhas tarefas: atrasadas primeiro, depois em andamento, depois a fazer; por prazo dentro de cada grupo. */
export function groupMine(issues: Issue[], now = new Date()): [string, Issue[]][] {
  const late = (i: Issue) => (daysLeft(i.due, now) ?? 0) < 0;
  const byDue = (a: Issue, b: Issue) => (a.due ?? '9').localeCompare(b.due ?? '9');
  const groups: [string, Issue[]][] = [
    ['Atrasadas', issues.filter(late)],
    ['Em andamento', issues.filter((i) => !late(i) && i.stage === 'indeterminate')],
    ['A fazer', issues.filter((i) => !late(i) && i.stage !== 'indeterminate')],
  ];
  return groups.filter(([, list]) => list.length).map(([name, list]) => [name, [...list].sort(byDue)]);
}

export const initials = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
};
