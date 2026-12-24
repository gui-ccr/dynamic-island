// Recursos extras da ilha: timer, bateria, aparelhos Bluetooth, calendário, GitHub e
// prateleira de arquivos. O main.ts cuida da navegação; aqui ficam o estado, os painéis
// e os avisos (peeks) de cada recurso.
import type {
  CalendarEvent,
  CheckState,
  DeviceInfo,
  DownloadDone,
  DownloadItem,
  GitHubData,
  GitHubPr,
  IntegrationState,
  IslandApi,
  PrivacyState,
  ShelfItem,
} from '../shared/types';
import { h, type Child } from './dom';
import * as fmt from './format';
import { option } from './look';
import { card, choice, pill, round, stage, tabChoice } from './stage';
import { native } from './store';
import { icon, type IconName } from './icons';

export type ExtraTab = 'timer' | 'devices' | 'calendar' | 'github' | 'shelf' | 'downloads';

/** Aviso genérico na ilha fechada. */
export interface InfoPeek {
  kind: 'info';
  icon: IconName;
  color: string;
  app: string;
  title: string;
  body: string;
  tab: ExtraTab | 'clipboard' | 'routine' | 'look';
  /** Aparece mesmo com o Não perturbe ligado (bateria, como no iPhone). */
  important?: boolean;
}

export interface ExtrasContext {
  api: IslandApi;
  render(): void;
  peek(peek: InfoPeek): void;
  textField(options: {
    placeholder: string;
    label: string;
    value: string;
    onInput?: (value: string) => void;
    onSubmit: (value: string) => void;
  }): HTMLInputElement;
  releaseKeyboard(): void;
  actionButton(label: string, kind: string, run: () => void): HTMLElement;
  empty(name: IconName, title: string, ...detail: Child[]): HTMLElement;
  /** Modo foco ligado (sem som nem prévias). */
  focus(): boolean;
}

interface BatteryInfo {
  level: number;
  charging: boolean;
  /** Segundos até descarregar (Infinity se desconhecido). */
  dischargingTime: number;
}

export const extra = {
  devices: [] as DeviceInfo[],
  privacy: { microphone: [], camera: [] } as PrivacyState,
  downloads: [] as DownloadItem[],
  /** Downloads concluídos nesta sessão (mais recentes primeiro). */
  recentDownloads: [] as DownloadDone[],
  battery: null as BatteryInfo | null,
  shelf: [] as ShelfItem[],
  dragging: false,
  calendar: [] as CalendarEvent[],
  calendarState: 'needs-config' as IntegrationState,
  github: null as GitHubData | null,
  githubState: 'needs-config' as IntegrationState,
};

let ctx: ExtrasContext;

export function initExtras(context: ExtrasContext): void {
  ctx = context;
  void initBattery();
}

const LOW_BATTERY = 20;
const CRITICAL_BATTERY = 10;

// ------------------------------------------------------------------ Bateria do PC

interface BatteryManagerLike extends EventTarget {
  level: number;
  charging: boolean;
  chargingTime: number;
  dischargingTime: number;
}

async function initBattery(): Promise<void> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManagerLike> };
  if (!nav.getBattery) return;
  const battery = await nav.getBattery();
  const update = () => {
    const level = Math.round(battery.level * 100);
    // Desktop sem bateria aparece como "100%, carregando, tempo 0": trata como sem bateria.
    const present = !(battery.charging && battery.level === 1 && battery.chargingTime === 0);
    const previous = extra.battery;
    extra.battery = present ? { level, charging: battery.charging, dischargingTime: battery.dischargingTime } : null;
    if (present) batteryPeek(previous, extra.battery as BatteryInfo);
    ctx.render();
  };
  for (const name of ['levelchange', 'chargingchange', 'dischargingtimechange']) battery.addEventListener(name, update);
  update();
}

/** Avisos da bateria: carregador conectado/desconectado, carregada, fraca e crítica. */
function batteryPeek(previous: BatteryInfo | null, now: BatteryInfo): void {
  if (!previous) return; // primeira leitura: só estado, sem aviso
  const peek = (icon: IconName, color: string, title: string, body: string) =>
    ctx.peek({ kind: 'info', icon, color, app: 'Bateria', title, body, tab: 'devices', important: true });

  if (now.charging !== previous.charging) {
    if (now.charging) {
      peek('bolt', '#30d158', 'Carregando', `${now.level}% · carregador conectado`);
    } else {
      const left = Number.isFinite(now.dischargingTime) && now.dischargingTime > 0 ? ` · ${fmt.hoursMinutes(now.dischargingTime)} restantes` : '';
      peek('battery', now.level <= LOW_BATTERY ? '#ff453a' : '#ffffff', 'Na bateria', `${now.level}%${left}`);
    }
    return;
  }
  if (now.charging) {
    if (now.level >= 100 && previous.level < 100) peek('bolt', '#30d158', 'Bateria carregada', '100% · pode desconectar o carregador');
    return;
  }
  if (now.level <= CRITICAL_BATTERY && previous.level > CRITICAL_BATTERY) {
    peek('battery', '#ff453a', 'Bateria crítica', `${now.level}% restante. Conecte o carregador agora.`);
  } else if (now.level <= LOW_BATTERY && previous.level > LOW_BATTERY) {
    peek('battery', '#ff9f0a', 'Bateria fraca', `${now.level}% restante. Conecte o carregador.`);
  }
}

/** Indicador pequeno de bateria para o topo da ilha aberta. */
export function batteryBadge(): HTMLElement | null {
  const b = extra.battery;
  if (!b) return null;
  const el = h(
    'span',
    { class: `bat${b.level <= LOW_BATTERY && !b.charging ? ' low' : ''}`, title: b.charging ? 'Carregando' : 'Na bateria' },
    b.charging ? icon('bolt', 'icon bat-bolt') : icon('battery'),
    `${b.level}%`
  );
  return el;
}

// ------------------------------------------------------------------ Aparelhos Bluetooth

export function setDevices(next: DeviceInfo[], initial = false): void {
  const before = new Map(extra.devices.map((d) => [d.id, d]));
  if (!initial) {
    for (const device of next) {
      const old = before.get(device.id);
      if (device.connected && old && !old.connected) {
        ctx.peek({
          kind: 'info',
          icon: 'headphones',
          color: '#5ac8fa',
          app: 'Bluetooth',
          title: device.name,
          body: device.battery !== null ? `Conectado · ${device.battery}% de bateria` : 'Conectado',
          tab: 'devices',
        });
      } else if (
        device.connected &&
        device.battery !== null &&
        device.battery <= LOW_BATTERY &&
        (old?.battery ?? 100) > LOW_BATTERY
      ) {
        ctx.peek({
          kind: 'info',
          icon: 'headphones',
          color: '#ff453a',
          app: 'Bluetooth',
          title: `${device.name}: bateria fraca`,
          body: `${device.battery}% restante`,
          tab: 'devices',
        });
      }
    }
  }
  extra.devices = next;
}

function levelBar(level: number, low: boolean): HTMLElement {
  const fill = h('div', { class: `lv-fill${low ? ' low' : ''}` });
  fill.style.width = `${Math.max(2, level)}%`;
  return h('div', { class: 'lv' }, fill);
}

export function devicesPanel(): HTMLElement {
  const b = extra.battery;
  const connected = extra.devices.filter((d) => d.connected);
  const others = extra.devices.filter((d) => !d.connected);

  const pc = b
    ? h(
        'div',
        { class: 'dv-card' },
        h('div', { class: 'dv-icon' }, b.charging ? icon('bolt') : icon('battery')),
        h(
          'div',
          { class: 'dv-main' },
          h('div', { class: 'dv-name', text: 'Este computador' }),
          h('div', {
            class: 'dv-sub',
            text: b.charging
              ? 'Carregando'
              : Number.isFinite(b.dischargingTime) && b.dischargingTime > 0
                ? `Na bateria · cerca de ${fmt.hoursMinutes(b.dischargingTime)} restantes`
                : 'Na bateria',
          }),
          levelBar(b.level, b.level <= LOW_BATTERY && !b.charging)
        ),
        h('div', { class: 'dv-level', text: `${b.level}%` })
      )
    : null;

  const deviceRow = (d: DeviceInfo) =>
    h(
      'div',
      { class: `dv-card${d.connected ? '' : ' off'}` },
      h('div', { class: 'dv-icon' }, icon('headphones')),
      h(
        'div',
        { class: 'dv-main' },
        h('div', { class: 'dv-name', text: d.name }),
        h('div', { class: 'dv-sub', text: d.connected ? (d.battery !== null ? 'Conectado' : 'Conectado · bateria não informada') : 'Desconectado' }),
        d.connected && d.battery !== null && levelBar(d.battery, d.battery <= LOW_BATTERY)
      ),
      d.connected && d.battery !== null && h('div', { class: 'dv-level', text: `${d.battery}%` })
    );

  const { microphone, camera } = extra.privacy;
  const privacyRows = [
    microphone.length > 0 &&
      h('div', { class: 'dv-card pv mic' }, h('div', { class: 'dv-icon' }, icon('mic')), h('div', { class: 'dv-main' }, h('div', { class: 'dv-name', text: 'Microfone em uso' }), h('div', { class: 'dv-sub', text: microphone.join(', ') }))),
    camera.length > 0 &&
      h('div', { class: 'dv-card pv cam' }, h('div', { class: 'dv-icon' }, icon('camera')), h('div', { class: 'dv-main' }, h('div', { class: 'dv-name', text: 'Câmera em uso' }), h('div', { class: 'dv-sub', text: camera.join(', ') }))),
  ];

  const cards = [...privacyRows, pc, ...connected.map(deviceRow), ...(option('devices', 'off', true) ? others.map(deviceRow) : [])].filter(Boolean);
  return stage({
    tab: 'devices',
    kick: 'Computador e Bluetooth',
    title: 'Bateria',
    count: connected.length || undefined,
    options: [tabChoice('devices', 'off', 'Aparelhos desconectados', [[true, 'Mostrar'], [false, 'Esconder']], true)],
    main: [cards.length ? h('div', { class: 'scroll dv-grid' }, ...cards) : ctx.empty('headphones', 'Nada por aqui', 'Bateria do computador e aparelhos Bluetooth pareados aparecem aqui.')],
    side: [
      b && card('lime', b.charging ? 'Carregando' : 'Na bateria', h('b', { class: 'big', text: `${b.level}%` }), !b.charging && Number.isFinite(b.dischargingTime) && b.dischargingTime > 0 && h('span', { text: `Cerca de ${fmt.hoursMinutes(b.dischargingTime)}` })),
      card('light', 'Conectados', h('b', { class: 'big', text: String(connected.length) })),
      card('dark grow', 'Microfone e câmera', h('b', { text: microphone.length || camera.length ? 'Em uso' : 'Livres' }), h('span', { text: [...microphone, ...camera].join(', ') || 'Nenhum programa usando agora.' })),
    ],
  });
}

// ------------------------------------------------------------------ Timer

const PRESETS = [5, 10, 15, 25, 45, 60];
const timer = { duration: 0, endsAt: null as number | null, pausedLeft: null as number | null, done: false };

export const timerActive = (): boolean => timer.endsAt !== null || timer.pausedLeft !== null;
export const timerDone = (): boolean => timer.done;
export const timerPaused = (): boolean => timer.pausedLeft !== null;

export function timerLeft(now = Date.now()): number {
  if (timer.endsAt !== null) return Math.max(0, timer.endsAt - now);
  return timer.pausedLeft ?? 0;
}

export function formatTimer(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = (total % 60).toString().padStart(2, '0');
  return hours ? `${hours}:${minutes.toString().padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

/** Inicia um timer (usado também pela barra rápida). */
export function startTimerMinutes(minutes: number): void {
  startTimer(minutes);
}

function startTimer(minutes: number): void {
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 24 * 60) return;
  timer.duration = minutes * 60_000;
  timer.endsAt = Date.now() + timer.duration;
  timer.pausedLeft = null;
  timer.done = false;
  ctx.render();
}

/** Minutos escolhidos na régua do timer (antes de iniciar). */
let pickMinutes = 25;
export const timerPick = (): number => pickMinutes;

export function pauseTimer(): void {
  if (timer.endsAt === null) return;
  timer.pausedLeft = timerLeft();
  timer.endsAt = null;
  ctx.render();
}

export function resumeTimer(): void {
  if (timer.pausedLeft === null) return;
  timer.endsAt = Date.now() + timer.pausedLeft;
  timer.pausedLeft = null;
  ctx.render();
}

export function resetTimer(): void {
  timer.endsAt = null;
  timer.pausedLeft = null;
  timer.done = false;
  ctx.render();
}

function addMinute(): void {
  timer.duration += 60_000;
  if (timer.endsAt !== null) timer.endsAt += 60_000;
  else if (timer.pausedLeft !== null) timer.pausedLeft += 60_000;
  ctx.render();
}

/** Toque curto ao terminar (três bipes suaves). */
function chime(): void {
  try {
    const audio = new AudioContext();
    [0, 0.28, 0.56].forEach((offset) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, audio.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.25, audio.currentTime + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + offset + 0.22);
      osc.connect(gain).connect(audio.destination);
      osc.start(audio.currentTime + offset);
      osc.stop(audio.currentTime + offset + 0.25);
    });
    window.setTimeout(() => void audio.close(), 1500);
  } catch {
    // Sem áudio: o aviso visual basta.
  }
}

/** Chamado a cada segundo. Atualiza os textos e detecta o fim do timer. */
export function tickExtras(now = Date.now()): void {
  if (timer.endsAt !== null && now >= timer.endsAt) {
    timer.endsAt = null;
    timer.done = true;
    if (!ctx.focus()) chime();
    ctx.peek({
      kind: 'info',
      icon: 'timer',
      color: '#ff9f0a',
      app: 'Timer',
      title: 'Tempo esgotado!',
      body: `Timer de ${formatTimer(timer.duration)} terminou.`,
      tab: 'timer',
    });
    ctx.render();
  }

  const left = formatTimer(timerLeft(now));
  document.querySelectorAll('.js-timer').forEach((el) => {
    if (el.textContent !== left) el.textContent = left;
  });
  const percent = timer.duration ? (timerLeft(now) / timer.duration) * 100 : 0;
  document.querySelectorAll<HTMLElement>('.js-timer-bar').forEach((el) => (el.style.width = `${percent}%`));
  paintRuler(now);
  document.querySelectorAll<HTMLElement>('[data-starts]').forEach((el) => {
    el.textContent = startsIn(Number(el.dataset.starts), now);
  });

  checkCalendar(now);
}

// Régua de 0 a 60 minutos: arraste ou clique para escolher o tempo (rodinha ajusta de 1 em 1).
// Com o timer rodando, o marcador mostra quanto falta.

const RULER_MAX = 60;
const endFmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** "Termina às 10:17" (ou o estado, se pausado/acabou). */
function timerEndText(now = Date.now()): string {
  if (timer.done) return 'Tempo esgotado';
  if (timer.pausedLeft !== null) return 'Pausado';
  const end = timer.endsAt ?? now + pickMinutes * 60_000;
  return `Termina às ${endFmt.format(end)}`;
}

function paintRuler(now = Date.now()): void {
  const minutes = timerActive() ? timerLeft(now) / 60_000 : timer.done ? 0 : pickMinutes;
  const pos = Math.min(1, Math.max(0, minutes / RULER_MAX)).toFixed(4);
  document.querySelectorAll<HTMLElement>('.js-ruler').forEach((el) => {
    if (el.style.getPropertyValue('--pos') !== pos) el.style.setProperty('--pos', pos);
  });
  const end = timerEndText(now);
  document.querySelectorAll('.js-timer-end').forEach((el) => {
    if (el.textContent !== end) el.textContent = end;
  });
}

function setPick(minutes: number): void {
  pickMinutes = Math.min(RULER_MAX, Math.max(1, Math.round(minutes)));
  const text = formatTimer(pickMinutes * 60_000);
  document.querySelectorAll('.js-timer-pick').forEach((el) => (el.textContent = text));
  paintRuler();
}

function ruler(interactive: boolean): HTMLElement {
  const ticks = h('div', { class: 'tm-ticks' });
  for (let m = 0; m <= RULER_MAX; m++) {
    ticks.append(h('i', { class: m % 10 === 0 ? 'major' : m % 5 === 0 ? 'mid' : '' }));
  }
  const labels = h('div', { class: 'tm-nums' }, ...[0, 10, 20, 30, 40, 50, 60].map((m) => h('span', { text: String(m) })));
  const pickAt = (event: PointerEvent) => {
    const rect = ticks.getBoundingClientRect();
    setPick(((event.clientX - rect.left) / rect.width) * RULER_MAX);
  };
  const el = h(
    'div',
    {
      class: `tm-ruler js-ruler${interactive ? ' interactive' : ''}`,
      on: interactive
        ? {
            pointerdown: (event) => {
              el.setPointerCapture(event.pointerId);
              pickAt(event);
            },
            pointermove: (event) => {
              if (el.hasPointerCapture(event.pointerId)) pickAt(event);
            },
            wheel: (event) => {
              event.preventDefault();
              event.stopPropagation();
              setPick(pickMinutes - Math.sign(event.deltaY || event.deltaX));
            },
          }
        : {},
    },
    ticks,
    h('div', { class: 'tm-marker' }),
    labels
  );
  return el;
}

export function timerPanel(): HTMLElement {
  const active = timerActive();
  const running = active || timer.done;
  const controls = timer.done
    ? [ctx.actionButton('Repetir', 'ghost', () => startTimer(timer.duration / 60_000)), ctx.actionButton('Ok', 'primary', resetTimer)]
    : active
      ? [
          ctx.actionButton('+1 min', 'ghost', addMinute),
          ctx.actionButton('Cancelar', 'ghost', resetTimer),
          timerPaused() ? ctx.actionButton('Continuar', 'primary', resumeTimer) : ctx.actionButton('Pausar', 'primary', pauseTimer),
        ]
      : [ctx.actionButton('Iniciar', 'primary', () => startTimer(pickMinutes))];

  const panel = h(
    'div',
    { class: `tm ${option('timer', 'color', 'lime')}${timer.done ? ' done' : ''}${active ? ' on' : ''}` },
    h(
      'div',
      { class: 'tm-top' },
      h(
        'div',
        { class: 'tm-head' },
        h('div', {
          class: `tm-time ${running ? 'js-timer' : 'js-timer-pick'}`,
          text: formatTimer(running ? timerLeft() : pickMinutes * 60_000),
        }),
        h('div', { class: 'tm-end js-timer-end', text: timerEndText() })
      ),
      h('div', { class: 'tm-controls' }, ...controls)
    ),
    ruler(!running)
  );
  requestAnimationFrame(() => paintRuler());
  return stage({
    tab: 'timer',
    kick: timer.done ? 'Tempo esgotado' : timerPaused() ? 'Pausado' : active ? 'Contando' : 'Arraste a régua ou escolha um tempo',
    title: 'Foco',
    options: [
      tabChoice('timer', 'color', 'Cartão', [['dark', 'Escuro'], ['lime', 'Colorido'], ['light', 'Claro']], 'lime'),
      choice('Silenciar avisos', [[true, 'Sim'], [false, 'Não']], ctx.focus(), (focus) => ctx.api.updateSettings({ focus })),
    ],
    main: [panel],
    side: [
      h('div', { class: 'st-card dark grow tm-presets' }, h('small', { text: 'Começar já' }), ...PRESETS.map((m) => h('button', { attrs: { type: 'button', 'aria-label': `${m} minutos` }, on: { click: () => startTimer(m) } }, h('b', { text: String(m) }), h('small', { text: 'min' })))),
      card('light', 'Modo foco', h('b', { text: ctx.focus() ? 'Ligado' : 'Desligado' }), h('span', { text: 'Sem prévias nem som enquanto você trabalha.' })),
    ],
  });
}

// ------------------------------------------------------------------ Calendário

const MEETING_PEEK_MS = 5 * 60_000;
const MEETING_SOON_MS = 10 * 60_000;
const peekedMeetings = new Set<string>();

export function setCalendar(events: CalendarEvent[]): void {
  extra.calendar = events;
}

/** Próxima reunião começando em até 10 minutos (para a ilha fechada). */
export function upcomingMeeting(now = Date.now()): CalendarEvent | null {
  return extra.calendar.find((e) => !e.allDay && e.start > now && e.start - now <= MEETING_SOON_MS) ?? null;
}

function startsIn(start: number, now = Date.now()): string {
  const diff = start - now;
  if (diff <= 0) return 'agora';
  const minutes = Math.ceil(diff / 60_000);
  if (minutes < 60) return `em ${minutes} min`;
  return `às ${fmt.clockTime(new Date(start))}`;
}

export function meetingLabel(event: CalendarEvent): HTMLElement {
  return h('span', { attrs: { 'data-starts': String(event.start) }, text: startsIn(event.start) });
}

function checkCalendar(now: number): void {
  for (const event of extra.calendar) {
    if (event.allDay || peekedMeetings.has(event.id)) continue;
    if (event.start > now && event.start - now <= MEETING_PEEK_MS) {
      peekedMeetings.add(event.id);
      ctx.peek({
        kind: 'info',
        icon: event.meetingUrl ? 'video' : 'calendar',
        color: '#0a84ff',
        app: 'Calendário',
        title: event.title,
        body: `Começa ${startsIn(event.start, now)} (${fmt.clockTime(new Date(event.start))})`,
        tab: 'calendar',
      });
    }
  }
}

function dayLabel(time: number): string {
  const day = new Date(time);
  day.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  if (diff <= 0) return 'Hoje';
  if (diff === 1) return 'Amanhã';
  return fmt.longDate(day);
}

let calendarDraft = '';

export function calendarPanel(): HTMLElement {
  if (extra.calendarState === 'needs-config') {
    const save = () => {
      const url = calendarDraft.trim();
      if (!/^(https|webcal):\/\//i.test(url)) return;
      calendarDraft = '';
      ctx.releaseKeyboard();
      ctx.api.setSecret('calendarUrl', url);
    };
    return stage({ tab: 'calendar', kick: 'Google Agenda ou Outlook', title: 'Agenda', main: [h(
      'div',
      { class: 'setup' },
      h('div', { class: 's-label', text: 'Conectar sua agenda' }),
      h(
        'ol',
        { class: 's-steps' },
        h('li', { text: 'Google Agenda: Configurações → sua agenda → "Endereço secreto no formato iCal".' }),
        h('li', { text: 'Outlook: Configurações → Calendário → Calendários compartilhados → Publicar → link ICS.' }),
        h('li', { text: 'Cole o link abaixo. Ele fica criptografado neste computador.' })
      ),
      h(
        'div',
        { class: 'c-reply' },
        ctx.textField({
          placeholder: 'https://calendar.google.com/calendar/ical/…/basic.ics',
          label: 'Link iCal da agenda',
          value: calendarDraft,
          onInput: (value) => (calendarDraft = value),
          onSubmit: save,
        }),
        ctx.actionButton('Salvar', 'primary', save)
      )
    )] });
  }

  const actions = [round('refresh', 'Atualizar', () => ctx.api.refreshIntegrations()), pill('Trocar agenda', false, () => ctx.api.setSecret('calendarUrl', ''))];
  if (extra.calendarState === 'error') {
    return stage({ tab: 'calendar', kick: 'Hoje e amanhã', title: 'Agenda', actions, main: [ctx.empty('calendar', 'Não consegui ler a agenda', 'Confira se o link iCal está certo e se você está online.')] });
  }

  const now = Date.now();
  const upcoming = extra.calendar.filter((e) => e.end > now);
  const groups = new Map<string, CalendarEvent[]>();
  for (const event of upcoming) {
    const label = dayLabel(event.start);
    groups.set(label, [...(groups.get(label) ?? []), event]);
  }

  const row = (event: CalendarEvent) => {
    const ongoing = event.start <= now && now < event.end;
    return h(
      'div',
      { class: `ev${ongoing ? ' now' : ''}` },
      h(
        'div',
        { class: 'ev-time' },
        event.allDay
          ? 'Dia todo'
          : h('span', {}, fmt.clockTime(new Date(event.start)), h('span', { class: 'ev-end', text: fmt.clockTime(new Date(event.end)) }))
      ),
      h(
        'div',
        { class: 'ev-main' },
        h('div', { class: 'ev-title', text: event.title, title: event.title }),
        (event.location || !event.allDay) &&
          h(
            'div',
            { class: 'ev-sub' },
            !event.allDay && (ongoing ? h('span', { class: 'ev-badge', text: 'Agora' }) : meetingLabel(event)),
            event.location && !event.location.startsWith('http') && h('span', { text: ` · ${event.location}` })
          )
      ),
      event.meetingUrl &&
        h(
          'button',
          {
            class: 'btn primary ev-join',
            attrs: { type: 'button' },
            on: { click: () => ctx.api.openUrl(event.meetingUrl as string) },
          },
          icon('video'),
          'Entrar'
        )
    );
  };

  const next = upcoming.find((e) => !e.allDay);
  const today = upcoming.filter((e) => dayLabel(e.start) === dayLabel(now)).length;
  return stage({
    tab: 'calendar',
    kick: 'Hoje e amanhã',
    title: 'Agenda',
    count: upcoming.length || undefined,
    actions,
    main: [
      upcoming.length
        ? h('div', { class: 'scroll' }, ...[...groups.entries()].flatMap(([label, events]) => [h('div', { class: 'ev-day', text: label }), ...events.map(row)]))
        : ctx.empty('calendar', extra.calendarState === 'loading' ? 'Carregando agenda…' : 'Nada marcado', 'Hoje e amanhã livres.'),
    ],
    side: [
      card('lime', next && next.start <= now ? 'Acontecendo agora' : 'Próximo', h('b', { text: next ? next.title : 'Nada marcado' }), next && h('span', { text: `${fmt.clockTime(new Date(next.start))} às ${fmt.clockTime(new Date(next.end))}` })),
      card('light', 'Hoje', h('b', { class: 'big', text: String(today) })),
    ],
  });
}

// ------------------------------------------------------------------ GitHub

export function setGitHub(data: GitHubData | null, initial = false): void {
  const previous = extra.github;
  if (!initial && previous && data) {
    const known = new Set(previous.reviewRequests.map((pr) => pr.id));
    for (const pr of data.reviewRequests) {
      if (known.has(pr.id)) continue;
      ctx.peek({
        kind: 'info',
        icon: 'git',
        color: '#bf5af2',
        app: 'GitHub · revisão pedida',
        title: pr.title,
        body: `${pr.repo} #${pr.number} · ${pr.author}`,
        tab: 'github',
      });
    }
    const before = new Map(previous.myPrs.map((pr) => [pr.id, pr.checks]));
    for (const pr of data.myPrs) {
      const was = before.get(pr.id);
      if ((pr.checks === 'FAILURE' || pr.checks === 'ERROR') && was !== pr.checks && was !== undefined) {
        ctx.peek({
          kind: 'info',
          icon: 'git',
          color: '#ff453a',
          app: 'GitHub · CI falhou',
          title: pr.title,
          body: `${pr.repo} #${pr.number}`,
          tab: 'github',
        });
      }
    }
  }
  extra.github = data;
}

const CHECK_LABEL: Record<Exclude<CheckState, null>, string> = {
  SUCCESS: 'CI passou',
  FAILURE: 'CI falhou',
  ERROR: 'CI com erro',
  PENDING: 'CI rodando',
  EXPECTED: 'CI aguardando',
};

let githubDraft = '';

export function githubPanel(): HTMLElement {
  if (extra.githubState === 'needs-config') {
    const save = () => {
      const token = githubDraft.trim();
      if (token.length < 20) return;
      githubDraft = '';
      ctx.releaseKeyboard();
      ctx.api.setSecret('githubToken', token);
    };
    return stage({ tab: 'github', kick: 'Pull requests', title: 'GitHub', main: [h(
      'div',
      { class: 'setup' },
      h('div', { class: 's-label', text: 'Conectar ao GitHub' }),
      h(
        'ol',
        { class: 's-steps' },
        h(
          'li',
          {},
          'Crie um ',
          h('button', {
            class: 'link-btn inline gh',
            text: 'token pessoal (classic)',
            attrs: { type: 'button' },
            on: { click: () => ctx.api.openExternal('github-tokens') },
          }),
          ' com o escopo "repo".'
        ),
        h('li', { text: 'Cole o token abaixo. Ele fica criptografado neste computador.' })
      ),
      h(
        'div',
        { class: 'c-reply' },
        ctx.textField({
          placeholder: 'ghp_…',
          label: 'Token do GitHub',
          value: githubDraft,
          onInput: (value) => (githubDraft = value),
          onSubmit: save,
        }),
        ctx.actionButton('Salvar', 'primary', save)
      )
    )] });
  }

  const actions = [round('refresh', 'Atualizar', () => ctx.api.refreshIntegrations()), pill('Desconectar', false, () => ctx.api.setSecret('githubToken', ''))];
  const data = extra.github;
  if (extra.githubState === 'error' || !data) {
    return stage({
      tab: 'github',
      kick: 'Pull requests',
      title: 'GitHub',
      actions,
      main: [extra.githubState === 'error' ? ctx.empty('git', 'Não consegui falar com o GitHub', 'Confira o token (escopo "repo") e se você está online.') : ctx.empty('git', 'Carregando…')],
    });
  }

  const prRow = (pr: GitHubPr, mine: boolean) =>
    h(
      'div',
      {
        class: 'gh-pr',
        title: 'Abrir no GitHub',
        attrs: { role: 'button', tabindex: '0' },
        on: { click: () => ctx.api.openUrl(pr.url) },
      },
      mine
        ? h('span', { class: `gh-check ${(pr.checks ?? 'none').toLowerCase()}`, title: pr.checks ? CHECK_LABEL[pr.checks] : 'Sem CI' })
        : icon('git', 'icon gh-icon'),
      h(
        'div',
        { class: 'gh-main' },
        h('div', { class: 'gh-title', text: pr.title }),
        h('div', { class: 'gh-sub', text: mine ? `${pr.repo} #${pr.number}` : `${pr.repo} #${pr.number} · ${pr.author}` })
      )
    );

  const column = (title: string, list: GitHubPr[], mine: boolean, none: string) =>
    h('div', { class: 'gh-col' }, h('div', { class: 'ov-row' }, h('b', { text: title }), h('em', { text: String(list.length) })), h('div', { class: 'scroll' }, ...(list.length ? list.map((pr) => prRow(pr, mine)) : [h('div', { class: 'gh-none', text: none })])));
  const failing = data.myPrs.filter((pr) => pr.checks === 'FAILURE' || pr.checks === 'ERROR').length;
  return stage({
    tab: 'github',
    kick: `Conectado como ${data.login}`,
    title: 'GitHub',
    actions,
    main: [h('div', { class: 'gh-cols' }, column('Para você revisar', data.reviewRequests, false, 'Nenhum PR esperando você.'), column('Seus PRs', data.myPrs, true, 'Nenhum PR aberto.'))],
    side: [card('lime', 'Esperando sua revisão', h('b', { class: 'big', text: String(data.reviewRequests.length) })), card('light', 'Seus PRs abertos', h('b', { class: 'big', text: String(data.myPrs.length) })), card('dark grow', 'Testes falhando', h('b', { class: 'big', text: String(failing) }), h('span', { text: failing ? 'Abra o PR para ver o erro.' : 'Tudo certo por enquanto.' }))],
  });
}

// ------------------------------------------------------------------ Prateleira

function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function speed(bytesPerSecond: number): string {
  return bytesPerSecond > 0 ? `${fileSize(bytesPerSecond)}/s` : '';
}

export function setDownloadDone(done: DownloadDone): void {
  extra.recentDownloads = [done, ...extra.recentDownloads.filter((d) => d.path !== done.path)].slice(0, 6);
  ctx.peek({
    kind: 'info',
    icon: 'download',
    color: '#30d158',
    app: 'Download concluído',
    title: done.name,
    body: fileSize(done.bytes),
    tab: 'downloads',
  });
}

/** Downloads em andamento e concluídos, no topo da aba de arquivos. */
function downloadsStrip(): HTMLElement | null {
  if (!extra.downloads.length && !extra.recentDownloads.length) return null;
  const running = extra.downloads.map((d) =>
    h(
      'div',
      { class: 'dl-row running' },
      icon('download', 'icon dl-icon'),
      h('div', { class: 'dl-main' }, h('div', { class: 'dl-name', text: d.name }), h('div', { class: 'dl-sub', text: [fileSize(d.bytes), speed(d.speed)].filter(Boolean).join(' · ') })),
      h('div', { class: 'dl-bar' }, h('i'))
    )
  );
  const done = extra.recentDownloads.map((d) =>
    h(
      'div',
      { class: 'dl-row' },
      icon('check', 'icon dl-icon ok'),
      h('div', { class: 'dl-main' }, h('div', { class: 'dl-name', text: d.name }), h('div', { class: 'dl-sub', text: fileSize(d.bytes) })),
      h('button', { class: 'link-btn', text: 'Abrir', attrs: { type: 'button' }, on: { click: () => ctx.api.openDownload(d.path, false) } }),
      h('button', { class: 'link-btn', text: 'Na pasta', attrs: { type: 'button' }, on: { click: () => ctx.api.openDownload(d.path, true) } })
    )
  );
  return h('div', { class: 'dl' }, ...running, ...done);
}

export function shelfPanel(): HTMLElement {
  const files = extra.shelf;
  const total = files.reduce((sum, f) => sum + (f.size || 0), 0);
  return stage({
    tab: 'shelf',
    kick: 'Prateleira',
    title: 'Arquivos',
    count: files.length,
    options: [tabChoice('shelf', 'cols', 'Colunas', [[3, '3'], [4, '4'], [5, '5']], 4)],
    actions: files.length ? [pill('Limpar tudo', false, () => ctx.api.clearShelf())] : [],
    main: [
      files.length
        ? h(
      'div',
      { class: `cb-grid shelf-grid cols-${option('shelf', 'cols', 4)}${extra.dragging ? ' dropping' : ''}` },
      ...files.map((item) =>
        h(
          'div',
          {
            class: 'sh-tile',
            title: `${item.path}\nClique para abrir · arraste para usar em outro app`,
            attrs: { draggable: 'true', role: 'button', tabindex: '0' },
            on: {
              click: () => ctx.api.openShelfItem(item.id),
              dragstart: (event) => {
                event.preventDefault();
                ctx.api.dragShelfItem(item.id);
              },
            },
          },
          item.icon ? h('img', { class: 'sh-icon', attrs: { src: item.icon, alt: '', draggable: 'false' } }) : icon('file', 'icon sh-icon'),
          h('div', { class: 'sh-name', text: item.name }),
          h('div', { class: 'sh-size', text: item.size ? fileSize(item.size) : 'Pasta' }),
          h(
            'button',
            {
              class: 'cb-remove',
              title: 'Tirar da prateleira',
              attrs: { type: 'button', 'aria-label': 'Tirar da prateleira' },
              on: {
                click: (event) => {
                  event.stopPropagation();
                  ctx.api.removeFromShelf(item.id);
                },
              },
            },
            icon('x')
          )
        )
      )
    )
        : h('div', { class: `drop${extra.dragging ? ' active' : ''}` }, icon('shelf'), h('strong', { text: extra.dragging ? 'Solte aqui' : 'Arraste arquivos para cá' }), h('span', { text: 'Guarde arquivos na ilha e arraste de volta para qualquer app.' })),
    ],
    side: [card('lime', 'Guardados', h('b', { class: 'big', text: String(files.length) })), card('light', 'Tamanho total', h('b', { text: fileSize(total) })), card('dark grow', 'Como usar', h('span', { text: 'Arraste um arquivo até a ilha para guardar. Arraste daqui para outro programa para usar.' }))],
  });
}

export function downloadsPanel(): HTMLElement {
  const strip = downloadsStrip();
  const { downloads, recentDownloads } = extra;
  return stage({
    tab: 'downloads',
    kick: 'Do navegador',
    title: 'Downloads',
    count: downloads.length || undefined,
    main: [strip ? h('div', { class: 'scroll' }, strip) : ctx.empty('download', 'Nenhum download agora', 'Quando você baixar algo, o progresso aparece aqui.')],
    side: [
      card('lime', 'Baixando', h('b', { class: 'big', text: String(downloads.length) })),
      card('light', 'Concluídos agora há pouco', h('b', { class: 'big', text: String(recentDownloads.length) })),
      card('dark grow', 'Pasta', h('b', { text: 'Downloads' }), h('button', { class: 'st-btn', text: 'Abrir a pasta', attrs: { type: 'button' }, on: { click: () => void native('radial_run', { id: 'downloads' }) } })),
    ],
  });
}
