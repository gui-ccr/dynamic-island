// Contas a pagar: vencimento, valor e repetição mensal. Só regras, sem tela.
// Lembretes e agenda são calculados daqui (routine.ts), nunca copiados.
import { get, set } from './store';

export interface Bill {
  id: string;
  name: string;
  cents: number;
  /** Primeiro vencimento, AAAA-MM-DD. */
  first: string;
  /** Quantas vezes se repete, uma por mês. 0 = todo mês, sem fim. */
  times: number;
  /** Vencimento → dia em que foi paga. */
  paid: Record<string, string>;
}

export interface Due {
  bill: Bill;
  date: string;
  /** Parcela, começando em 1. */
  number: number;
  paidOn: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Vencimento de `index` meses depois. Dia 31 vira o último dia nos meses curtos. */
export function dueDate(first: string, index: number): string {
  const [y, m, d] = first.split('-').map(Number);
  const month = new Date(y, m - 1 + index, 1);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  return `${month.getFullYear()}-${pad(month.getMonth() + 1)}-${pad(Math.min(d, last))}`;
}

/** Todos os vencimentos até `until`, do mais antigo ao mais novo. */
export function dues(list: Bill[], until: string): Due[] {
  const out: Due[] = [];
  for (const bill of list) {
    // 600 meses: trava de segurança para uma data absurda.
    for (let i = 0; i < (bill.times || 600) && i < 600; i++) {
      const date = dueDate(bill.first, i);
      if (date > until) break;
      out.push({ bill, date, number: i + 1, paidOn: bill.paid[date] ?? '' });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.bill.name.localeCompare(b.bill.name));
}

export const bills = () => get<Bill[]>('bills', []);

export function saveBill(bill: Bill): void {
  const all = bills();
  set('bills', all.some((b) => b.id === bill.id) ? all.map((b) => (b.id === bill.id ? bill : b)) : [...all, bill]);
}

export const removeBill = (id: string) => set('bills', bills().filter((b) => b.id !== id));

/** `on`: dia do pagamento; vazio desmarca. */
export function payBill(id: string, date: string, on: string): void {
  const bill = bills().find((b) => b.id === id);
  if (!bill) return;
  const paid = { ...bill.paid };
  if (on) paid[date] = on;
  else delete paid[date];
  saveBill({ ...bill, paid });
}

export const money = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** "1.234,56", "1234.56", "R$ 89,9" ou "120" em centavos. Null se não for um valor. */
export function parseMoney(text: string): number | null {
  let s = text.replace(/r\$|\s/gi, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  return cents > 0 && cents < 1e11 ? cents : null;
}

/** "5/1", "05/01/2027" → AAAA-MM-DD. Sem ano: a próxima vez que esse dia chega. */
export function parseDay(text: string, today: string): string | null {
  const m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(text.trim());
  if (!m) return null;
  const build = (year: number) => {
    const d = new Date(year, Number(m[2]) - 1, Number(m[1]));
    return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[1]) ? `${year}-${pad(Number(m[2]))}-${pad(Number(m[1]))}` : null;
  };
  if (m[3]) return build(Number(m[3].length === 2 ? `20${m[3]}` : m[3]));
  const year = Number(today.slice(0, 4));
  const now = build(year);
  return now && now >= today ? now : (build(year + 1) ?? now);
}

export const showDay = (key: string) => key.split('-').reverse().join('/');

/** Link do Google Agenda com o evento já preenchido (a pessoa só confirma lá). */
export function googleLink(bill: Bill): string {
  const day = bill.first.replace(/-/g, '');
  const [y, m, d] = bill.first.split('-').map(Number);
  const next = new Date(y, m - 1, d + 1);
  const end = `${next.getFullYear()}${pad(next.getMonth() + 1)}${pad(next.getDate())}`;
  const q = new URLSearchParams({ action: 'TEMPLATE', text: `Pagar ${bill.name} (${money(bill.cents)})`, dates: `${day}/${end}` });
  if (bill.times !== 1) {
    // Dias 29 a 31: o último desses dias que existir no mês.
    const days = Array.from({ length: d - 27 }, (_, i) => 28 + i);
    q.set('recur', `RRULE:FREQ=MONTHLY${bill.times ? `;COUNT=${bill.times}` : ''}${d > 28 ? `;BYMONTHDAY=${days.join(',')};BYSETPOS=-1` : ''}`);
  }
  return `https://calendar.google.com/calendar/render?${q}`;
}
