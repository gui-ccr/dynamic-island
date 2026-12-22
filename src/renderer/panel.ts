// O painel: janela maior com a Rotina, o bot e o mapa mental.
import { embedded } from './embed';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { parseCalendar } from '../shared/ical';
import type { CalendarEvent } from '../shared/types';
import { ACCENTS, accent, botConfig } from './bot-core';
import { h, replace } from './dom';
import { icon, type IconName } from './icons';
import { botRail, botScene } from './panel-bot';
import { onAccent } from './look';
import { mindMounted, mindRail, mindScene } from './panel-mind';
import { pcScene, startPc, stopPc } from './panel-pc';
import { radialScene } from './panel-radial';
import { routineScene } from './panel-routine';
import { emit, flush, listen, loadStore, native, onStore, set } from './store';

const TABS = ['routine', 'bot', 'mind', 'pc', 'radial'] as const;
type Tab = (typeof TABS)[number];

const byId = (id: string) => document.getElementById(id) as HTMLElement;
const scene = byId('scene');
const rail = byId('rail');
const win = getCurrentWindow();

let tab: Tab = 'routine';
let events: CalendarEvent[] = [];
let stale = false;
let toastTimer: number | undefined;

export function toast(text: string): void {
  const el = byId('toast');
  el.textContent = text;
  el.classList.add('on');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('on'), 2600);
}

const typing = () => {
  const el = document.activeElement;
  return el instanceof HTMLElement && el.matches('input, textarea, select') && scene.contains(el);
};

export function draw(): void {
  stale = false;
  document.documentElement.style.setProperty('--acc', accent());
  document.documentElement.style.setProperty('--on-acc', onAccent());
  const top = scene.scrollTop;
  document.body.dataset.tab = tab;
  drawChrome();
  if (tab === 'routine') replace(scene, routineScene(events));
  else if (tab === 'bot') replace(scene, botScene());
  else if (tab === 'pc') replace(scene, pcScene());
  else if (tab === 'radial') replace(scene, radialScene());
  else replace(scene, mindScene());
  replace(rail, tab === 'bot' ? botRail() : tab === 'mind' ? mindRail() : null);
  scene.scrollTop = top;
  if (tab === 'mind') mindMounted();
}

/** Mudou por fora (outra janela, relógio): redesenha sem atrapalhar quem está digitando. */
function refresh(): void {
  if (typing()) stale = true;
  else draw();
}

function go(next: Tab): void {
  if (next === tab) {
    if (tab === 'pc') startPc();
    return;
  }
  tab = next;
  if (tab === 'pc') startPc();
  else stopPc();
  scene.classList.add('enter');
  scene.scrollTop = 0;
  draw();
  window.setTimeout(() => scene.classList.remove('enter'), 700);
}

function drawChrome(): void {
  const tabs: [Tab, IconName, string][] = [
    ['routine', 'routine', 'Rotina'],
    ['bot', 'bot', botConfig().name],
    ['mind', 'mind', 'Mapa mental'],
    ['pc', 'pc', 'PC'],
    ['radial', 'radial', 'Menu'],
  ];
  replace(
    byId('nav'),
    ...tabs.map(([id, name, label]) =>
      h('button', { class: tab === id ? 'on' : '', attrs: { type: 'button', role: 'tab', 'aria-selected': String(tab === id) }, on: { click: () => go(id) } }, icon(name), label)
    )
  );
  replace(
    byId('accents'),
    ...ACCENTS.map((color) =>
      h('button', {
        class: accent() === color ? 'on' : '',
        title: 'Cor de destaque',
        css: { '--c': color },
        attrs: { type: 'button', 'aria-label': `Cor ${color}` },
        on: {
          click: () => {
            set('accent', color);
            draw();
          },
        },
      })
    )
  );
}

function setupControls(): void {
  const button = (name: IconName, label: string, run: () => void) =>
    h('button', { title: label, attrs: { type: 'button', 'aria-label': label }, on: { click: run } }, icon(name));
  byId('controls').append(
    button('minus', 'Minimizar', () => void win.minimize()),
    button('window', 'Maximizar ou restaurar', () => void win.toggleMaximize()),
    button('x', 'Fechar', () => void flush().then(() => win.close()))
  );
}

async function start(): Promise<void> {
  if (embedded) {
    Object.assign(window, { __panelGo: go, __panelRest: stopPc });
  }
  const wanted = new URLSearchParams(location.search).get('tab');
  tab = TABS.find((t) => t === wanted) ?? 'routine';
  setupControls();
  await loadStore();
  onStore((key) => {
    // O mapa só muda por aqui: redesenhar tiraria o foco do cartão.
    if (key !== 'mind') refresh();
  });
  void listen<Tab>('panel:tab', ({ payload }) => go(payload));
  scene.addEventListener('focusout', () => window.setTimeout(() => stale && !typing() && draw(), 150));

  scene.classList.add('enter');
  draw();
  if (tab === 'pc') startPc();
  window.setTimeout(() => scene.classList.remove('enter'), 900);

  // Agenda (link iCal que a ilha já usa): de um mês atrás até dois à frente.
  const read = (ics: string | null | undefined) => {
    if (!ics) return;
    try {
      const now = Date.now();
      events = parseCalendar(ics, now, { from: now - 31 * 864e5, to: now + 62 * 864e5 });
      if (tab === 'routine') refresh();
    } catch (error) {
      console.warn('[agenda]', error);
    }
  };
  void listen<string>('calendar:ics', ({ payload }) => read(payload));
  void native<{ calendarIcs?: string }>('snapshot').then((s) => read(s?.calendarIcs));

  // "Em 12 min", a barra do próximo lembrete e a virada do dia.
  window.setInterval(() => tab === 'routine' && refresh(), 60_000);
  void emit('panel:ready');
}

void start();
