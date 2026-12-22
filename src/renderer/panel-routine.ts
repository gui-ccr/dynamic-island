// Aba Rotina: grade de cartões claros e escuros (resumo, academia, calendário, lembretes, anotações).
import type { CalendarEvent } from '../shared/types';
import { botConfig } from './bot-core';
import { h, type Child } from './dom';
import { icon, type IconName } from './icons';
import { draw, toast } from './panel';
import * as rt from './routine';
import { get, set } from './store';

type Editing = { kind: 'note' | 'reminder' | 'missed'; id: string } | null;

const ui = {
  selected: '',
  year: 0,
  month: -1,
  editing: null as Editing,
  form: 'note' as 'note' | 'reminder',
  /** O que está sendo escrito no cartão "Anotar rápido" e em "Faltas" (sobrevive ao redesenho). */
  draft: { text: '', date: '', time: '' },
  missed: { date: '', reason: '' },
};

const KIND_LABEL: Record<rt.DayItem['kind'], string> = {
  gym: 'Academia',
  missed: 'Falta',
  reminder: 'Lembrete',
  agenda: 'Agenda',
  note: 'Anotação',
};
const DAY_MINUTES = 1440;
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

// ------------------------------------------------------------------ Peças

const small = (text: string, extra = '') => h('div', { class: `s ${extra}`, text });
const title = (text: string) => h('b', { class: 't', text });

function card(classes: string, ...children: Child[]): HTMLElement {
  return h('section', { class: `rc ${classes}` }, ...children);
}

function round(name: IconName, label: string, run: () => void, extra = ''): HTMLElement {
  return h('button', { class: `ib ${extra}`, title: label, attrs: { type: 'button', 'aria-label': label }, on: { click: run } }, icon(name));
}

function button(text: string, classes: string, run: () => void, name?: IconName): HTMLElement {
  return h('button', { class: classes, attrs: { type: 'button' }, on: { click: run } }, name && icon(name), h('span', { text }));
}

/** Roda e redesenha. */
const then = (run: () => void) => () => {
  run();
  draw();
};

function ring(value: number, size: number, dark = false): HTMLElement {
  const r = (size - 6) / 2;
  const length = 2 * Math.PI * r;
  const template = document.createElement('template');
  const circle = (cls: string, dash = '') =>
    `<circle class="${cls}" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke-width="6" ${dash}/>`;
  template.innerHTML = `<svg width="${size}" height="${size}" aria-hidden="true">${circle('bg')}${circle(
    'fg',
    `stroke-linecap="round" stroke-dasharray="${length}" stroke-dashoffset="${length * (1 - Math.max(0, Math.min(1, value)))}" transform="rotate(-90 ${size / 2} ${size / 2})"`
  )}</svg>`;
  return h('div', { class: `ring${dark ? ' dark' : ''}` }, template.content.firstElementChild, h('b', { text: `${Math.round(value * 100)}%` }));
}

function field(props: { type?: string; value: string; placeholder?: string; max?: string; length?: number; name: string; onInput?: (value: string) => void }): HTMLInputElement {
  const input = h('input', {
    class: 'in',
    attrs: { type: props.type ?? 'text', 'aria-label': props.name, spellcheck: 'false', ...(props.max ? { max: props.max } : {}), ...(props.length ? { maxlength: String(props.length) } : {}) },
  });
  input.value = props.value;
  input.placeholder = props.placeholder ?? '';
  if (props.onInput) input.addEventListener('input', () => props.onInput?.(input.value));
  return input;
}

/** Linha em edição: Enter salva, Esc cancela. */
function editor(inputs: HTMLInputElement[], save: () => string | null): HTMLElement {
  const finish = () => {
    const error = save();
    if (error) {
      toast(error);
      return;
    }
    ui.editing = null;
    toast('Salvo.');
    draw();
  };
  const cancel = then(() => (ui.editing = null));
  const row = h(
    'form',
    { class: 'edit', on: { submit: (e) => (e.preventDefault(), finish()), keydown: (e) => e.key === 'Escape' && cancel() } },
    ...inputs,
    h('button', { class: 'ib ok', title: 'Salvar', attrs: { type: 'submit', 'aria-label': 'Salvar' } }, icon('check')),
    round('x', 'Cancelar', cancel)
  );
  window.setTimeout(() => inputs.find((i) => i.type === 'text')?.select(), 0);
  return row;
}

const edit = (kind: 'note' | 'reminder' | 'missed', id: string) => round('pencil', 'Editar', then(() => (ui.editing = { kind, id })), 'ghost');
const isEditing = (kind: string, id: string) => ui.editing?.kind === kind && ui.editing.id === id;

function tick(done: boolean, on: string, off: string, run: () => void): HTMLElement {
  return h('button', { class: 'ck', title: done ? on : off, attrs: { type: 'button', 'aria-pressed': String(done), 'aria-label': done ? on : off }, on: { click: run } }, done && icon('check'));
}

function wentOrMissed(key: string, labels: [string, string], clear: boolean): HTMLElement {
  const value = rt.gym()[key];
  const mark = (next: 0 | 1) =>
    then(() => {
      rt.markGym(key, value === next ? null : next);
      if (next === 1 && value !== 1 && key === rt.dayKey()) toast('Treino de hoje marcado.');
    });
  return h(
    'div',
    { class: 'two' },
    button(labels[0], value === 1 ? 'on' : '', mark(1)),
    button(labels[1], value === 0 ? 'on miss' : '', mark(0)),
    clear && value !== undefined && button('Limpar', '', then(() => rt.markGym(key, null)))
  );
}

// ------------------------------------------------------------------ Cartões

function summaryCard(): HTMLElement {
  const s = rt.summary({ gym: rt.gym(), reminders: rt.reminders(), notes: rt.notes(), goal: rt.goal() });
  const today = rt.dayKey();
  const line = (label: string, value: string, extra = '') => h('div', {}, h('span', { class: 's', text: label }), h('b', { text: value }, extra && h('small', { class: 's', text: extra })));
  return card(
    'light wide',
    h('div', { class: 'row' }, h('div', {}, title('Resumo da produtividade'), small('Últimos 7 dias')), ring(s.score, 62, true)),
    h(
      'div',
      { class: 'sum' },
      h(
        'div',
        { class: 'bars' },
        ...s.days.map((d) =>
          h(
            'span',
            { class: `${d.count ? 'on' : ''}${d.key === today ? ' today' : ''}`, title: `${d.count} ${plural(d.count, 'feito', 'feitos')}` },
            h('i', { css: { '--h': String(d.count ? Math.max(0.18, d.count / s.max) : 0.06) } }),
            h('em', { text: d.letter })
          )
        )
      ),
      h(
        'div',
        { class: 'lines' },
        line('Treinos', String(s.workouts), ` meta ${rt.goal()}/sem`),
        line('Lembretes feitos', `${s.remindersDone} de ${s.remindersTotal}`),
        line('Anotações riscadas', String(s.notesDone))
      )
    )
  );
}

function gymCard(): HTMLElement {
  const step = (by: number) => then(() => rt.setGoal(rt.goal() + by));
  return card(
    'light',
    h(
      'div',
      { class: 'row' },
      h('span', { class: 'dot' }, icon('flame')),
      round('open', 'Ver as faltas', () => document.getElementById('missed')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 'ghost')
    ),
    h('div', {}, title('Academia'), small('Meta por semana'), h('div', { class: 'goal' }, round('minus', 'Menos', step(-1), 'sm'), h('b', { text: `${rt.goal()}x` }), round('plus', 'Mais', step(1), 'sm'))),
    wentOrMissed(rt.dayKey(), ['Fui hoje', 'Faltei'], false)
  );
}

function nextCard(next: rt.Reminder[]): HTMLElement {
  const first = next[0];
  const left = first ? rt.minutesTo(first) : null;
  return card(
    'dark',
    small('Próximo lembrete'),
    h('b', { class: 'big2', text: first ? rt.whenLabel(first) : 'Nada marcado' }),
    first
      ? h(
          'div',
          { class: 'row end' },
          h('div', { class: 'min' }, small(first.time || 'dia todo'), h('b', { class: 't2', text: first.text, title: first.text })),
          next.length > 1 && small(`+${next.length - 1} depois`)
        )
      : small('Crie um no cartão Anotar rápido.'),
    // Enche nas últimas 2 horas antes do lembrete.
    h('i', { class: 'fuse', css: { '--p': String(left === null ? 0 : Math.max(0.04, 1 - Math.min(left, 120) / 120)) } })
  );
}

function calendarCard(events: CalendarEvent[]): HTMLElement {
  const today = rt.dayKey();
  const days = rt.gym();
  const month = (by: number) =>
    then(() => {
      const d = new Date(ui.year, ui.month + by, 1);
      ui.year = d.getFullYear();
      ui.month = d.getMonth();
    });
  const total = new Date(ui.year, ui.month + 1, 0).getDate();
  const blank = (new Date(ui.year, ui.month, 1).getDay() + 6) % 7;
  const cells: HTMLElement[] = Array.from({ length: blank }, () => h('i'));
  for (let day = 1; day <= total; day++) {
    const key = rt.dayKey(new Date(ui.year, ui.month, day));
    const kinds = [...new Set(rt.dayItems(key, events).map((x) => x.kind))].filter((k) => k !== 'gym' && k !== 'missed');
    const classes = ['day', key === today && 'today', days[key] === 1 && 'went', days[key] === 0 && 'missed', key > today && 'future', key === ui.selected && 'sel'];
    cells.push(
      h(
        'button',
        { class: classes.filter(Boolean).join(' '), title: rt.prettyDay(key), attrs: { type: 'button' }, on: { click: then(() => (ui.selected = key)) } },
        String(day),
        kinds.length > 0 && h('span', { class: 'dots' }, ...kinds.slice(0, 3).map((k) => h('b', { class: `k-${k}` })))
      )
    );
  }
  const key = (cls: string, text: string) => h('span', {}, h('i', { class: cls }), text);
  return card(
    'dark wide tall',
    h('div', { class: 'row' }, title('Calendário'), h('div', { class: 'months' }, round('back', 'Mês anterior', month(-1)), h('span', { class: 'chip', text: `${rt.MONTHS[ui.month]} ${ui.year}` }), round('ahead', 'Próximo mês', month(1)))),
    h('div', {}, h('div', { class: 'week' }, ...['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map((x) => h('span', { text: x }))), h('div', { class: 'days' }, ...cells)),
    h('div', { class: 'legend' }, key('k-gym', 'Fui'), key('k-missed ring-only', 'Faltei'), key('k-reminder', 'Lembrete'), key('k-agenda', 'Agenda'), key('k-note', 'Anotação'), h('em', { class: 's', text: 'Toque num dia' }))
  );
}

function dayCard(events: CalendarEvent[]): HTMLElement {
  const today = rt.dayKey();
  const key = ui.selected;
  const item = (kind: string, text: string, detail: string, done = false) =>
    h('div', { class: `it${done ? ' done' : ''}` }, h('i', { class: `k-${kind}` }), h('div', {}, h('b', { text }), small(detail)));
  const items = rt.dayItems(key, events).map((x) => item(x.kind, x.text, [x.time, KIND_LABEL[x.kind]].filter(Boolean).join(' · '), x.done));
  if (key === today) {
    const bot = botConfig();
    items.push(...bot.daily.map((d) => item('bot', d.text, `${d.time} · todo dia · ${bot.name}`)));
  }
  return card(
    'light tall1',
    h('div', {}, small(key === today ? 'Hoje' : key > today ? 'Dia que vem' : 'Dia que passou'), h('b', { class: 't cap', text: rt.prettyDay(key) })),
    h('div', { class: 'items' }, ...(items.length ? items : [small('Nada neste dia.')])),
    key <= today && wentOrMissed(key, ['Fui', 'Faltei'], true)
  );
}

function frequencyCard(went: number, missed: number): HTMLElement {
  const marked = went + missed;
  return card('dark', h('div', {}, small('Frequência'), h('b', { class: 't2', text: 'Academia no mês' }), small(marked ? `${went} de ${marked} dias` : 'Sem marcação', 'acc')), ring(marked ? went / marked : 0, 64));
}

function missedCard(thisMonth: number): HTMLElement {
  const today = rt.dayKey();
  const all = Object.keys(rt.gym()).filter((k) => rt.gym()[k] === 0).sort().reverse();
  const date = field({ type: 'date', name: 'Dia da falta', value: ui.missed.date || today, max: today, onInput: (v) => (ui.missed.date = v) });
  const reason = field({ name: 'Motivo', placeholder: 'Motivo', length: 60, value: ui.missed.reason, onInput: (v) => (ui.missed.reason = v) });
  const add = (event: Event) => {
    event.preventDefault();
    const key = date.value || today;
    if (key > today) return toast('Escolha um dia que já passou.');
    rt.markGym(key, 0);
    rt.setReason(key, reason.value.trim());
    ui.missed = { date: '', reason: '' };
    toast('Falta marcada.');
    draw();
  };
  const row = (key: string) => {
    if (isEditing('missed', key)) {
      const day = field({ type: 'date', name: 'Dia', value: key, max: today });
      const why = field({ name: 'Motivo', placeholder: 'Motivo', length: 60, value: rt.reasons()[key] ?? '' });
      return editor([day, why], () => {
        const next = day.value || key;
        if (next > today) return 'Escolha um dia que já passou.';
        if (next !== key) rt.markGym(key, null);
        rt.markGym(next, 0);
        rt.setReason(next, why.value.trim());
        return null;
      });
    }
    const d = rt.fromKey(key);
    return h(
      'div',
      { class: 'miss-row' },
      h('span', { class: 'date' }, h('b', { text: String(d.getDate()) }), h('small', { text: rt.MONTHS[d.getMonth()].slice(0, 3).toLowerCase() })),
      h('div', { class: 'min' }, h('b', { class: 'cap', text: rt.WEEKDAYS[d.getDay()] }), small(rt.reasons()[key] || 'Sem motivo')),
      edit('missed', key),
      round('x', 'Tirar a falta', then(() => (rt.setReason(key, ''), rt.markGym(key, null))), 'ghost')
    );
  };
  const el = card(
    'dark wide',
    h('div', { class: 'row' }, h('div', {}, title('Faltas na academia'), small(`${thisMonth} neste mês${all.length ? ` · ${all.length} no total` : ''}`)), h('b', { class: 'big miss', text: String(thisMonth) })),
    h('form', { class: 'fields', on: { submit: add } }, date, reason, h('button', { class: 'btn', attrs: { type: 'submit' } }, icon('plus'), 'Faltei')),
    h('div', { class: 'list' }, ...(all.length ? all.slice(0, 4).map(row) : [small('Nenhuma falta marcada.')]))
  );
  el.id = 'missed';
  return el;
}

function weekCard(): HTMLElement {
  const today = rt.dayKey();
  const days = rt.gym();
  const week = rt.weekKeys();
  const went = week.filter((k) => days[k] === 1).length;
  const left = rt.goal() - went;
  return card(
    'light',
    h('div', { class: 'row' }, h('span', { class: 'dot sm' }, icon('flame')), h('b', { class: 'big3', text: String(went) }, h('small', { text: `/${rt.goal()}` }))),
    h(
      'div',
      { class: 'bars' },
      ...week.map((k) =>
        h(
          'span',
          { class: `${days[k] === 1 ? 'on' : days[k] === 0 ? 'off' : ''}${k === today ? ' today' : ''}` },
          h('i', { css: { '--h': String(days[k] === 1 ? 1 : days[k] === 0 ? 0.22 : k === today ? 0.5 : 0.08) } }),
          h('em', { text: rt.WEEK_LETTERS[rt.fromKey(k).getDay()] })
        )
      )
    ),
    small(left <= 0 ? 'Meta da semana batida' : `${plural(left, 'Falta', 'Faltam')} ${left} ${plural(left, 'treino', 'treinos')} na semana`, 'center')
  );
}

function streakCard(now: number, best: number): HTMLElement {
  const p = String(best ? Math.min(1, now / best) : 0);
  const days = (n: number) => plural(n, 'dia', 'dias');
  return card(
    'light',
    small('Sequência atual'),
    h('b', { class: 'big3', text: String(now) }, h('small', { text: ` ${days(now)}` })),
    h('div', { class: 'track', css: { '--p': p } }, h('i'), h('b')),
    h('div', { class: 'row' }, small('Recorde'), h('span', { class: 'chip ink', text: `${best} ${days(best)}` }))
  );
}

function riskCard(streak: number): HTMLElement {
  const now = new Date();
  const passed = now.getHours() * 60 + now.getMinutes();
  const left = DAY_MINUTES - passed;
  return card(
    'dark',
    h('div', { class: 's acc flex' }, icon('flame'), streak ? 'Sequência em risco' : 'Comece hoje'),
    small(`${streak ? `${streak} ${plural(streak, 'dia seguido', 'dias seguidos')}` : 'Nenhum dia seguido'} · faltam ${Math.floor(left / 60)}h${String(left % 60).padStart(2, '0')} do dia`),
    h('button', { class: 'pill', attrs: { type: 'button' }, css: { '--p': String(passed / DAY_MINUTES) }, on: { click: then(() => rt.markGym(rt.dayKey(), 1)) } }, h('i'), h('span', { text: 'Marcar que fui' }))
  );
}

function counter(value: number, label: string): HTMLElement {
  return h('span', { class: 'count' }, h('b', { text: String(value) }), h('small', { text: label }));
}

function notesCard(): HTMLElement {
  const all = rt.notes();
  const row = (n: rt.QuickNote) => {
    if (isEditing('note', n.id)) {
      const text = field({ name: 'Anotação', value: n.text, length: 120 });
      return editor([text], () => (text.value.trim() ? (rt.change('notes', n.id, { text: text.value.trim() }), null) : 'Escreva a anotação.'));
    }
    return h(
      'div',
      { class: `li${n.done ? ' done' : ''}` },
      tick(n.done, 'Desmarcar', 'Riscar', then(() => rt.change('notes', n.id, rt.toggled(n.done)))),
      h('span', { class: 'txt', text: n.text, title: n.text }),
      edit('note', n.id),
      round('x', 'Apagar', then(() => rt.change('notes', n.id, null)), 'ghost')
    );
  };
  return card(
    'light wide',
    h('div', { class: 'row' }, title('Anotações'), counter(all.filter((n) => !n.done).length, 'abertas')),
    h('div', { class: 'list scroll' }, ...(all.length ? [...all].reverse().map(row) : [small('Nada anotado ainda.')]))
  );
}

function remindersCard(next: rt.Reminder[]): HTMLElement {
  const today = rt.dayKey();
  const all = rt.reminders().filter((r) => !r.done || r.date >= today);
  const row = (r: rt.Reminder) => {
    if (isEditing('reminder', r.id)) {
      const text = field({ name: 'Lembrete', value: r.text, length: 120 });
      const date = field({ type: 'date', name: 'Dia', value: r.date });
      const time = field({ type: 'time', name: 'Hora', value: r.time });
      return editor([text, date, time], () => {
        if (!text.value.trim()) return 'Escreva o lembrete.';
        rt.change('reminders', r.id, { text: text.value.trim(), date: date.value || r.date, time: time.value });
        return null;
      });
    }
    return h(
      'div',
      { class: `li${r.done ? ' done' : ''}` },
      tick(r.done, 'Desmarcar', 'Feito', then(() => rt.change('reminders', r.id, rt.toggled(r.done)))),
      h('span', { class: 'chip ink', text: r.done ? 'Feito' : rt.whenLabel(r) }),
      h('span', { class: 'txt', text: r.text, title: r.text }),
      h('span', { class: 's', text: r.time }),
      !rt.isBill(r) && edit('reminder', r.id),
      !rt.isBill(r) && round('x', 'Apagar', then(() => rt.change('reminders', r.id, null)), 'ghost')
    );
  };
  return card(
    'light wide',
    h('div', { class: 'row' }, title('Lembretes'), counter(next.length, 'próximos')),
    h('div', { class: 'list scroll' }, ...(all.length ? all.map(row) : [small(`Nenhum lembrete. ${botConfig().name} avisa na hora marcada.`)]))
  );
}

function addCard(): HTMLElement {
  const today = rt.dayKey();
  const d = ui.draft;
  const reminder = ui.form === 'reminder';
  const text = field({ name: reminder ? 'Lembrete' : 'Anotação', placeholder: reminder ? 'O que lembrar?' : 'Escreva uma anotação…', length: 120, value: d.text, onInput: (v) => (d.text = v) });
  text.id = 'quick-text';
  const date = field({ type: 'date', name: 'Dia', value: d.date || (ui.selected > today ? ui.selected : today), onInput: (v) => (d.date = v) });
  const time = field({ type: 'time', name: 'Hora', value: d.time, onInput: (v) => (d.time = v) });
  const add = (event: Event) => {
    event.preventDefault();
    const value = text.value.trim();
    if (!value) return toast(reminder ? 'Escreva o lembrete.' : 'Escreva a anotação.');
    if (reminder) rt.addReminder(value, date.value, time.value);
    else rt.addNote(value);
    ui.draft = { text: '', date: '', time: '' };
    toast(reminder ? 'Lembrete anotado.' : 'Anotado.');
    draw();
  };
  const pick = (form: 'note' | 'reminder') => () => {
    ui.form = form;
    set('routineForm', form);
    draw();
    document.getElementById('quick-text')?.focus();
  };
  return card(
    'dark wide',
    h('div', { class: 'row' }, title('Anotar rápido'), h('div', { class: 'seg' }, button('Anotação', reminder ? '' : 'on', pick('note')), button('Lembrete', reminder ? 'on' : '', pick('reminder')))),
    h('form', { class: 'quick', on: { submit: add } }, text, reminder && h('div', { class: 'fields' }, date, time), h('button', { class: 'btn', attrs: { type: 'submit' } }, icon('plus'), 'Adicionar'))
  );
}

export function routineScene(events: CalendarEvent[]): HTMLElement {
  const now = new Date();
  const today = rt.dayKey(now);
  if (!ui.selected) ui.form = get<'note' | 'reminder'>('routineForm', 'note');
  ui.selected ||= today;
  if (ui.month < 0) [ui.year, ui.month] = [now.getFullYear(), now.getMonth()];
  const days = rt.gym();
  const month = Object.keys(days).filter((k) => k.startsWith(today.slice(0, 7)) && k <= today);
  const missed = month.filter((k) => days[k] === 0).length;
  const streak = rt.streak(days);
  const next = rt.upcoming(rt.reminders(), now);
  const cards = [
    summaryCard(),
    gymCard(),
    nextCard(next),
    calendarCard(events),
    dayCard(events),
    frequencyCard(month.length - missed, missed),
    missedCard(missed),
    weekCard(),
    streakCard(streak, Math.max(streak, rt.bestStreak(days))),
    notesCard(),
    days[today] === undefined && riskCard(streak),
    remindersCard(next),
    addCard(),
  ];
  return h('div', { class: 'rg' }, ...cards.map((c, i) => c && (c.style.setProperty('--n', String(i)), c)));
}
