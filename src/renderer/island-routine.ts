// Rotina dentro da ilha: treino, próximo lembrete, anotações e o bot. O resto fica no painel grande.
// Também avisa os lembretes na própria ilha quando o bot está desligado.
import { h, type Child } from './dom';
import type { InfoPeek } from './extras';
import { accent, botConfig } from './bot-core';
import * as rt from './routine';
import { listen, loadStore, onStore } from './store';

let ready = false;
let rerender = () => {};

export function initRoutine(host: { loaded(): void; render(): void; peek(peek: InfoPeek): void; openTab: typeof openPanel }): void {
  openPanel = host.openTab;
  rerender = host.render;
  onStore(() => host.render());
  void listen<string>('pc:last-minute', ({ payload }) => {
    const what = payload === 'restart' ? 'reiniciar' : payload === 'sleep' ? 'suspender' : 'desligar';
    host.peek({ kind: 'info', icon: 'pc', color: '#ff7463', app: 'Energia', title: `O PC vai ${what} em 1 minuto`, body: 'Cancele no painel, aba PC.', tab: 'routine', important: true });
    host.render();
  });
  void loadStore().then(() => {
    ready = true;
    host.loaded();
    host.render();
    window.setInterval(() => {
      if (!botConfig().on) {
        for (const r of rt.dueReminders()) {
          host.peek({ kind: 'info', icon: 'routine', color: accent(), app: 'Lembrete', title: r.text, body: r.time, tab: 'routine', important: true });
        }
      }
      host.render();
    }, 10_000);
  });
}

const next = () => rt.upcoming(rt.reminders());
type Page = 'routine' | 'bot' | 'mind';
let openPanel: (tab: Page) => void = () => {};

export function routineKey(): string {
  const c = botConfig();
  const first = next()[0];
  return JSON.stringify([ready, rt.dayKey(), rt.gym(), rt.goal(), rt.notes(), first && [first.id, first.text, rt.whenLabel(first)], next().length, c.on, c.name, c.color, c.eyes, c.accessory, accent()]);
}

/** Cartão que abre a aba dele (os botões de dentro continuam funcionando). */
function tile(cls: string, tab: Page, label: string, ...children: Child[]): HTMLElement {
  return h(
    'div',
    {
      class: `hc ${cls}`,
      attrs: { role: 'button', tabindex: '0' },
      on: {
        click: (e) => !(e.target as HTMLElement).closest('button') && openPanel(tab),
        keydown: (e) => e.key === 'Enter' && e.target === e.currentTarget && openPanel(tab),
      },
    },
    h('div', { class: 'hc-label', text: label }),
    ...children
  );
}

/** Treinos da semana, com "Fui hoje" e "Faltei". */
export function gymTile(): HTMLElement {
  const today = rt.dayKey();
  const days = rt.gym();
  const week = rt.weekKeys();
  const went = week.filter((k) => days[k] === 1).length;
  const mark = (text: string, value: 0 | 1) =>
    h('button', {
      class: days[today] === value ? (value ? 'on' : 'on miss') : '',
      text,
      attrs: { type: 'button', 'aria-pressed': String(days[today] === value) },
      on: {
        click: () => {
          rt.markGym(today, days[today] === value ? null : value);
          rerender();
        },
      },
    });
  return tile(
    'rt-gym',
    'routine',
    'Treino da semana',
    h('div', { class: 'rt-week' }, h('b', { class: 'hc-big' }, String(went), h('small', { text: `/${rt.goal()}` })), h('div', { class: 'rt-dots' }, ...week.map((k) => h('i', { class: `${days[k] === 1 ? 'went' : days[k] === 0 ? 'missed' : ''}${k === today ? ' today' : ''}`, title: rt.prettyDay(k) })))),
    h('div', { class: 'rt-marks' }, mark('Fui hoje', 1), mark('Faltei', 0))
  );
}

export function nextTile(): HTMLElement {
  const [first, ...rest] = next();
  return tile(
    'rt-next',
    'routine',
    'Próximo lembrete',
    h(
      'div',
      { class: 'hc-info' },
      h('div', { class: 'hc-title', text: first ? rt.whenLabel(first) : 'Nada marcado' }),
      h('div', { class: 'hc-sub', text: first ? [first.time, first.text].filter(Boolean).join(' · ') : 'Toque para criar um' }),
      rest.length > 0 && h('div', { class: 'hc-sub', text: `+${rest.length} depois` })
    )
  );
}
