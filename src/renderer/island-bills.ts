// Aba Contas da ilha e a lista de contas que aparece ao lado da agenda.
import { bills, dues, googleLink, money, parseDay, parseMoney, payBill, removeBill, saveBill, showDay, type Due } from './bills';
import { h, type Child } from './dom';
import { icon, type IconName } from './icons';
import { dayKey, fromKey, MONTHS, newId, shiftDay } from './routine';
import { native } from './store';

interface Host {
  render(): void;
  releaseKeyboard(): void;
  openTab(): void;
  textField(options: { placeholder: string; label: string; value: string; onInput?: (value: string) => void; onSubmit: (value: string) => void }): HTMLInputElement;
}

const TIMES: [number, string][] = [
  [1, 'Só uma vez'],
  [0, 'Todo mês'],
  [2, '2x'],
  [3, '3x'],
  [6, '6x'],
  [10, '10x'],
  [12, '12x'],
];
const blank = () => ({ id: '', name: '', value: '', day: '', times: '1' });

let host: Host;
let draft = blank();
let error = '';
let armed = '';

export const initBills = (next: Host) => void (host = next);
export const billsKey = () => JSON.stringify([dayKey(), bills(), error, armed, draft.id]);

function save(): void {
  const cents = parseMoney(draft.value);
  const first = parseDay(draft.day, dayKey());
  const times = Number(draft.times);
  error = !draft.name.trim()
    ? 'Escreva de qual conta se trata.'
    : cents === null
      ? 'Confira o valor. Exemplo: 129,90'
      : !first
        ? 'Confira a data. Exemplo: 10/01'
        : !Number.isInteger(times) || times < 0 || times > 480 || draft.times.trim() === ''
          ? 'Quantas vezes? Use um número de 1 a 480.'
          : '';
  if (!error && cents !== null && first) {
    const old = bills().find((b) => b.id === draft.id);
    saveBill({ id: old?.id ?? newId(), name: draft.name.trim().slice(0, 60), cents, first, times, paid: old?.paid ?? {} });
    draft = blank();
    host.releaseKeyboard();
  }
  host.render();
}

const round = (name: IconName, label: string, cls: string, run: () => void) =>
  h('button', { class: `bl-btn ${cls}`, title: label, attrs: { type: 'button', 'aria-label': label }, on: { click: run } }, icon(name));

function when(due: Due, today: string): string {
  if (due.paidOn) return 'Paga';
  const days = Math.round((fromKey(due.date).getTime() - fromKey(today).getTime()) / 864e5);
  if (days < 0) return days === -1 ? 'Venceu ontem' : `Atrasada há ${-days} dias`;
  return days === 0 ? 'Vence hoje' : days === 1 ? 'Vence amanhã' : `Em ${days} dias`;
}

const repeats = (due: Due) => (due.bill.times === 1 ? 'Só uma vez' : due.bill.times ? `Parcela ${due.number} de ${due.bill.times}` : 'Todo mês');

function dateBox(date: string): HTMLElement {
  return h('div', { class: 'bl-date' }, h('b', { text: String(Number(date.slice(8))) }), h('small', { text: MONTHS[Number(date.slice(5, 7)) - 1].slice(0, 3) }));
}

function row(due: Due, today: string): HTMLElement {
  const { bill, date, paidOn } = due;
  const state = paidOn ? 'paid' : date < today ? 'late' : date <= shiftDay(today, 1) ? 'soon' : '';
  const erase = () => {
    if (armed === bill.id) {
      armed = '';
      if (draft.id === bill.id) draft = blank();
      removeBill(bill.id);
    } else {
      armed = bill.id;
      window.setTimeout(() => {
        if (armed !== bill.id) return;
        armed = '';
        host.render();
      }, 4000);
    }
    host.render();
  };
  return h(
    'div',
    { class: `bl-row ${state}` },
    dateBox(date),
    h('div', { class: 'bl-info' }, h('b', { text: bill.name, title: bill.name }), h('small', { text: `${when(due, today)} · ${repeats(due)}` })),
    h('b', { class: 'bl-value', text: money(bill.cents) }),
    h('button', { class: 'bl-pay', text: paidOn ? 'Desfazer' : 'Paguei', attrs: { type: 'button' }, on: { click: () => { payBill(bill.id, date, paidOn ? '' : today); host.render(); } } }),
    round('calendar', 'Pôr no Google Agenda', '', () => void native('open_url', { url: googleLink(bill) })),
    round('pencil', 'Editar', '', () => {
      draft = { id: bill.id, name: bill.name, value: (bill.cents / 100).toFixed(2).replace('.', ','), day: showDay(bill.first), times: String(bill.times) };
      error = '';
      host.render();
    }),
    armed === bill.id
      ? h('button', { class: 'bl-pay danger', text: 'Apagar?', attrs: { type: 'button' }, on: { click: erase } })
      : round('trash', 'Apagar a conta e as repetições', '', erase)
  );
}

/** Atrasadas, a próxima de cada conta e as que já foram pagas neste mês. */
function visible(today: string): Due[] {
  const month = today.slice(0, 7);
  const next = new Set<string>();
  return dues(bills(), shiftDay(today, 400)).filter((d) => {
    if (d.paidOn) return d.date.startsWith(month);
    if (d.date < today || d.date.startsWith(month)) return true;
    if (next.has(d.bill.id)) return false;
    next.add(d.bill.id);
    return true;
  });
}

export function billsPanel(): HTMLElement {
  const today = dayKey();
  const month = today.slice(0, 7);
  const list = visible(today);
  const inMonth = list.filter((d) => d.date.startsWith(month));
  const sum = (items: Due[]) => items.reduce((total, d) => total + d.bill.cents, 0);
  const open = inMonth.filter((d) => !d.paidOn);
  const late = list.filter((d) => !d.paidOn && d.date < today);
  const card = (cls: string, label: string, items: Due[], none: string) =>
    h('div', { class: `bl-card ${cls}` }, h('small', { text: label }), h('b', { text: money(sum(items)) }), h('small', { text: items.length ? `${items.length} ${items.length === 1 ? 'conta' : 'contas'}` : none }));

  const input = (key: 'name' | 'value' | 'day' | 'times', label: string, placeholder: string) =>
    h('label', { class: `bl-field ${key}` }, h('small', { text: label }), host.textField({ placeholder, label, value: key === 'times' && draft.times === '0' ? '' : draft[key], onInput: (value) => { draft[key] = value; if (key === 'times') mark(); }, onSubmit: save }));
  const times = input('times', 'Ou digite', 'Ex.: 24');
  const chips = TIMES.map(([n, text]) =>
    h('button', {
      class: 'ov-chip',
      text,
      attrs: { type: 'button', 'data-n': String(n) },
      on: {
        click: () => {
          draft.times = String(n);
          const field = times.querySelector('input');
          if (field) field.value = n ? String(n) : '';
          mark();
        },
      },
    })
  );
  const mark = () => chips.forEach((c) => c.classList.toggle('on', c.dataset.n === draft.times.trim()));
  mark();

  const sections: Child[] = [
    late.length > 0 && h('h4', { text: 'Atrasadas' }),
    ...late.map((d) => row(d, today)),
    list.some((d) => !d.paidOn && d.date >= today) && h('h4', { text: 'Próximas' }),
    ...list.filter((d) => !d.paidOn && d.date >= today).map((d) => row(d, today)),
    inMonth.some((d) => d.paidOn) && h('h4', { text: 'Pagas neste mês' }),
    ...inMonth.filter((d) => d.paidOn).map((d) => row(d, today)),
  ];
  return h(
    'div',
    { class: 'bl' },
    h('div', { class: 'bl-cards' }, card('lime', `Falta pagar em ${MONTHS[Number(month.slice(5)) - 1].toLowerCase()}`, open, 'Nada a pagar'), card('dark', 'Pago neste mês', inMonth.filter((d) => d.paidOn), 'Nada ainda'), card(late.length ? 'late' : 'dark', 'Atrasado', late, 'Nenhuma atrasada')),
    h('div', { class: 'bl-list' }, ...(list.length ? sections : [h('div', { class: 'bl-none' }, h('b', { text: 'Nenhuma conta ainda' }), h('small', { text: 'Coloque a primeira ao lado: você recebe o lembrete na véspera e no dia.' }))])),
    h(
      'form',
      { class: 'bl-form', on: { submit: (event) => event.preventDefault() } },
      h('h3', { text: draft.id ? 'Editar conta' : 'Nova conta' }),
      input('name', 'Conta', 'Ex.: Internet'),
      h('div', { class: 'bl-two' }, input('value', 'Valor', '129,90'), input('day', 'Vencimento', '10/01')),
      h('div', { class: 'bl-field' }, h('small', { text: 'Quantas vezes se repete' }), h('div', { class: 'ov-chips' }, ...chips)),
      times,
      error && h('p', { text: error, attrs: { role: 'alert' } }),
      h('button', { class: 'bl-save', text: draft.id ? 'Salvar' : 'Adicionar conta', attrs: { type: 'button' }, on: { click: save } }),
      draft.id && h('button', { class: 'bl-cancel', text: 'Cancelar edição', attrs: { type: 'button' }, on: { click: () => { draft = blank(); error = ''; host.releaseKeyboard(); host.render(); } } }),
      h('small', { class: 'bl-hint', text: 'O lembrete chega às 9h: na véspera, no dia e enquanto estiver atrasada.' })
    )
  );
}

/** Coluna ao lado da agenda. */
export function agendaBills(): HTMLElement {
  const today = dayKey();
  const list = dues(bills(), shiftDay(today, 31)).filter((d) => !d.paidOn);
  return h(
    'aside',
    { class: 'bl-agenda' },
    h('div', { class: 'ov-row' }, h('h3', { text: 'Contas a pagar' }), h('button', { class: 'ov-chip', text: 'Abrir', attrs: { type: 'button' }, on: { click: () => host.openTab() } })),
    ...list.slice(0, 8).map((d) => h('div', { class: `bl-row${d.date < today ? ' late' : ''}` }, dateBox(d.date), h('div', { class: 'bl-info' }, h('b', { text: d.bill.name }), h('small', { text: when(d, today) })), h('b', { class: 'bl-value', text: money(d.bill.cents) }))),
    !list.length && h('small', { text: 'Nada vence nos próximos 31 dias.' })
  );
}
