// Regras da rotina: academia, lembretes, anotações e o resumo da semana. Sem tela aqui.
import type { CalendarEvent } from '../shared/types';
import { bills, dues, money, payBill, type Due } from './bills';
import { get, set } from './store';

export interface Reminder {
  id: string;
  text: string;
  /** AAAA-MM-DD e HH:MM (vazio = dia todo). */
  date: string;
  time: string;
  done: boolean;
  doneOn: string;
}

export interface QuickNote {
  id: string;
  text: string;
  done: boolean;
  doneOn: string;
}

/** Hora do aviso das contas. */
const BILL_TIME = '09:00';

/** 1 = fui, 0 = faltei. */
export type Gym = Record<string, 0 | 1>;

export const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
export const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export const WEEK_LETTERS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

const pad = (n: number) => String(n).padStart(2, '0');
export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const clock = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** Meio-dia: somar ou subtrair dias nunca cai na virada do horário de verão. */
export const fromKey = (key: string) => new Date(`${key}T12:00`);
const minutes = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

export function shiftDay(key: string, days: number): string {
  const d = fromKey(key);
  d.setDate(d.getDate() + days);
  return dayKey(d);
}

export function prettyDay(key: string): string {
  const d = fromKey(key);
  return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} de ${MONTHS[d.getMonth()].toLowerCase()}`;
}

// ------------------------------------------------------------------ Dados

export const gym = () => get<Gym>('gym', {});
export const reasons = () => get<Record<string, string>>('gymReasons', {});
export const goal = () => get<{ goal: number }>('routine', { goal: 4 }).goal;
export const notes = () => get<QuickNote[]>('notes', []);
const BILL = 'conta:';
export const isBill = (r: { id: string }) => r.id.startsWith(BILL);
const billText = (d: Due) => `Pagar ${d.bill.name} · ${money(d.bill.cents)}`;

/** As contas como lembretes: em aberto até 35 dias à frente e as pagas há pouco. */
function billReminders(today = dayKey()): Reminder[] {
  return dues(bills(), shiftDay(today, 35))
    .filter((d) => !d.paidOn || d.date >= shiftDay(today, -31))
    .map((d) => ({ id: `${BILL}${d.bill.id}:${d.date}`, text: billText(d), date: d.date, time: BILL_TIME, done: !!d.paidOn, doneOn: d.paidOn }));
}

/** Avisos de hoje: véspera, no dia e, depois, uma vez por dia até pagar. */
export function billNotices(today = dayKey()): Reminder[] {
  return dues(bills(), shiftDay(today, 1))
    .filter((d) => !d.paidOn)
    .map((d) => ({ id: `${BILL}${d.bill.id}:${d.date}`, text: `${billText(d)}${d.date > today ? ' (vence amanhã)' : d.date < today ? ' (atrasada)' : ' (vence hoje)'}`, date: today, time: BILL_TIME, done: false, doneOn: '' }));
}

export const reminders = () =>
  [...get<Reminder[]>('reminders', []), ...billReminders()].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

export function setGoal(value: number): void {
  set('routine', { goal: Math.max(1, Math.min(7, value)) });
}

export function markGym(key: string, value: 0 | 1 | null): void {
  const next = { ...gym() };
  if (value === null) delete next[key];
  else next[key] = value;
  set('gym', next);
  if (value !== 0 && reasons()[key]) setReason(key, '');
}

export function setReason(key: string, text: string): void {
  const next = { ...reasons() };
  if (text) next[key] = text.slice(0, 60);
  else delete next[key];
  set('gymReasons', next);
}

export function addNote(text: string): void {
  set('notes', [...notes(), { id: newId(), text: text.slice(0, 120), done: false, doneOn: '' }]);
}

export function addReminder(text: string, date: string, time: string): void {
  const item: Reminder = { id: newId(), text: text.slice(0, 120), date: date || dayKey(), time, done: false, doneOn: '' };
  set('reminders', [...get<Reminder[]>('reminders', []), item]);
}

/** Muda (ou apaga, com null) um item da lista. */
export function change(list: 'notes' | 'reminders', id: string, patch: Partial<Reminder> | null): void {
  if (list === 'reminders' && isBill({ id })) {
    // conta:<id>:<vencimento> — marcar o lembrete é pagar a conta.
    const [, bill, date] = id.split(':');
    if (patch && patch.done !== undefined) payBill(bill, date, patch.done ? patch.doneOn || dayKey() : '');
    return;
  }
  const items = get<(QuickNote | Reminder)[]>(list, []);
  set(list, patch ? items.map((x) => (x.id === id ? { ...x, ...patch } : x)) : items.filter((x) => x.id !== id));
}

export const toggled = (done: boolean) => ({ done: !done, doneOn: done ? '' : dayKey() });

// ------------------------------------------------------------------ Contas

/** Dias seguidos de treino até hoje. Hoje ainda sem marcar não quebra a sequência. */
export function streak(days: Gym, today = dayKey()): number {
  let key = days[today] === 1 ? today : shiftDay(today, -1);
  let count = 0;
  while (days[key] === 1) {
    count++;
    key = shiftDay(key, -1);
  }
  return count;
}

export function bestStreak(days: Gym): number {
  let best = 0;
  let current = 0;
  let previous = '';
  for (const key of Object.keys(days).filter((k) => days[k] === 1).sort()) {
    current = previous && shiftDay(previous, 1) === key ? current + 1 : 1;
    previous = key;
    best = Math.max(best, current);
  }
  return best;
}

/** Segunda a domingo da semana atual. */
export function weekKeys(today = dayKey()): string[] {
  const monday = shiftDay(today, -((fromKey(today).getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => shiftDay(monday, i));
}

export function upcoming(list: Reminder[], now = new Date()): Reminder[] {
  const today = dayKey(now);
  const time = clock(now);
  return list.filter((r) => !r.done && (r.date > today || (r.date === today && (!r.time || r.time >= time))));
}

/** Minutos até o lembrete, se for hoje e tiver hora. */
export function minutesTo(r: Reminder, now = new Date()): number | null {
  return r.date === dayKey(now) && r.time ? minutes(r.time) - (now.getHours() * 60 + now.getMinutes()) : null;
}

export function whenLabel(r: Reminder, now = new Date()): string {
  const today = dayKey(now);
  if (r.date === today) {
    const left = minutesTo(r, now);
    if (left === null) return 'Hoje';
    if (left < 0) return 'Passou';
    return left < 60 ? `Em ${left} min` : `Em ${Math.floor(left / 60)}h${pad(left % 60)}`;
  }
  const days = Math.round((fromKey(r.date).getTime() - fromKey(today).getTime()) / 864e5);
  return days < 0 ? 'Passou' : days === 1 ? 'Amanhã' : `Em ${days} dias`;
}

export interface Summary {
  days: { key: string; count: number; letter: string }[];
  max: number;
  workouts: number;
  remindersDone: number;
  remindersTotal: number;
  notesDone: number;
  /** Média (0 a 1) do que existe: meta de treino, lembretes feitos, anotações riscadas. */
  score: number;
}

/** Produtividade dos últimos 7 dias. */
export function summary(data: { gym: Gym; reminders: Reminder[]; notes: QuickNote[]; goal: number }, today = dayKey()): Summary {
  const first = shiftDay(today, -6);
  const days = Array.from({ length: 7 }, (_, i) => {
    const key = shiftDay(first, i);
    const doneOn = (x: { done: boolean; doneOn: string }) => x.done && x.doneOn === key;
    return {
      key,
      count: (data.gym[key] === 1 ? 1 : 0) + data.reminders.filter(doneOn).length + data.notes.filter(doneOn).length,
      letter: WEEK_LETTERS[fromKey(key).getDay()],
    };
  });
  const workouts = days.filter((d) => data.gym[d.key] === 1).length;
  const week = data.reminders.filter((r) => r.date >= first && r.date <= today);
  const remindersDone = week.filter((r) => r.done).length;
  const notesDone = data.notes.filter((n) => n.done && n.doneOn >= first).length;
  const notesOpen = data.notes.filter((n) => !n.done).length;
  const parts = [Math.min(1, workouts / (data.goal || 1))];
  if (week.length) parts.push(remindersDone / week.length);
  if (notesDone + notesOpen) parts.push(notesDone / (notesDone + notesOpen));
  return {
    days,
    max: Math.max(1, ...days.map((d) => d.count)),
    workouts,
    remindersDone,
    remindersTotal: week.length,
    notesDone,
    score: parts.reduce((a, b) => a + b, 0) / parts.length,
  };
}

export interface DayItem {
  kind: 'gym' | 'missed' | 'reminder' | 'agenda' | 'note';
  text: string;
  time?: string;
  done?: boolean;
}

/** Tudo o que cai num dia: academia, lembretes, agenda e anotações riscadas. */
export function dayItems(key: string, events: CalendarEvent[]): DayItem[] {
  const items: DayItem[] = [];
  const mark = gym()[key];
  if (mark === 1) items.push({ kind: 'gym', text: 'Fui na academia' });
  if (mark === 0) items.push({ kind: 'missed', text: `Faltei na academia${reasons()[key] ? ` · ${reasons()[key]}` : ''}` });
  for (const d of dues(bills(), key)) if (d.date === key) items.push({ kind: 'reminder', text: billText(d), done: !!d.paidOn });
  for (const r of reminders()) if (r.date === key && !isBill(r)) items.push({ kind: 'reminder', text: r.text, time: r.time, done: r.done });
  for (const e of events) {
    const start = new Date(e.start);
    if (dayKey(start) === key) items.push({ kind: 'agenda', text: e.title, time: e.allDay ? '' : clock(start) });
  }
  for (const n of notes()) if (n.done && n.doneOn === key) items.push({ kind: 'note', text: `Riscou: ${n.text}`, done: true });
  return items;
}

/** Lembretes com hora que venceram há pouco e ainda não foram avisados. Marca como avisados. */
export function dueReminders(now = new Date()): Reminder[] {
  const today = dayKey(now);
  const shown = get<string[]>('remindersShown', []);
  // Mudou o dia ou a hora: avisa de novo.
  const mark = (r: Reminder) => `${r.id} ${r.date} ${r.time}`;
  const due = [...reminders().filter((r) => !isBill(r)), ...billNotices(today)].filter((r) => {
    if (r.done || !r.time || r.date !== today || shown.includes(mark(r))) return false;
    const late = minutes(clock(now)) - minutes(r.time);
    // Conta não pode passar batido porque o PC estava desligado às 9h.
    return late >= 0 && (late <= 30 || isBill(r));
  });
  if (due.length) set('remindersShown', [...shown, ...due.map(mark)].slice(-200));
  return due;
}
