import { blurred } from './scene';
import { LAYOUT, type Layout } from '../shared/layout';
import type {
  ClaudeSession,
  ClaudeStatus,
  ClipboardItem,
  CompactMode,
  DownloadItem,
  MonitorInfo,
  NotesData,
  IslandSizes,
  IslandState,
  MediaCommand,
  MediaTheme,
  NotificationItem,
  Settings,
  SettingsPatch,
  Size,
  SpotifyConnection,
  SpotifyExtras,
  Track,
  AppVolume,
} from '../shared/types';
import { css, dominantColor, withLightness, type Rgb } from './color';
import { h, replace, type Child } from './dom';
import * as fmt from './format';
import { icon, type IconName } from './icons';
import { mascot, sessionColor } from './mascot';
import { api } from './platform';
import { clockGreeting, clockMessage, type MessageContext } from './messages';
import {
  batteryBadge,
  calendarPanel,
  devicesPanel,
  extra,
  formatTimer,
  githubPanel,
  initExtras,
  meetingLabel,
  setCalendar,
  setDevices,
  setGitHub,
  shelfPanel,
  tickExtras,
  timerActive,
  timerDone,
  timerLeft,
  timerPanel,
  downloadsPanel,
  timerPaused,
  upcomingMeeting,
  type InfoPeek,
  setDownloadDone,
  startTimerMinutes,
  pauseTimer,
  resumeTimer,
  resetTimer,
  timerPick,
} from './extras';
import { compactLyric, lyricsFor, lyricsView, setLyrics, syncedLyricsFor, tickLyrics } from './lyrics';
import { ACCENTS, accent } from './bot-core';
import { activeMode, addMode, editMode, initModes, MAX_MODES, MAX_NAME, MODE_ICONS, modes, modesKey, nextMode, removeMode, switchMode, type Mode } from './modes';
import { sortable, sorting } from './sort';
import { initJira, jiraKey, jiraPanel, wakeJira } from './island-jira';
import { agendaBills, billsKey, billsPanel, initBills } from './island-bills';
import { homeKey, initHome, overview } from './island-home';
import { gymTile, initRoutine, nextTile, routineKey } from './island-routine';
import { listen, native, set } from './store';
import { showEmbed } from './embed-host';
import { look, lookKey, onAccent, option, setLook } from './look';
import { card, choice, closeTuning, initStage, pill, round, stage, stageKey, tabChoice } from './stage';
import { createMorph } from './morph';
import { initNotes, notesEditing, notesKey, notesPanel, quickNote, setNotes } from './notes';
import { check as checkUpdate } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';

type Tab =
  | 'home'
  | 'media'
  | 'notifications'
  | 'claude'
  | 'calendar'
  | 'github'
  | 'clipboard'
  | 'notes'
  | 'routine'
  | 'bot'
  | 'mind'
  | 'pc'
  | 'radial'
  | 'downloads'
  | 'look'
  | 'bills'
  | 'jira'
  | 'whatsapp'
  | 'shelf'
  | 'timer'
  | 'devices'
  | 'clock'
  | 'settings';
type CompactView =
  | 'hidden'
  | 'clock'
  | 'media'
  | 'claude'
  | 'claude-media'
  | 'claude-waiting'
  | 'timer'
  | 'timer-done'
  | 'meeting'
  | 'download'
  | 'peek';
type Peek = { kind: 'notification'; item: NotificationItem } | { kind: 'claude'; session: ClaudeSession } | InfoPeek;


const islandEl = document.getElementById('island') as HTMLDivElement;
const morph = createMorph(islandEl);
const compactEl = document.getElementById('compact') as HTMLDivElement;
const tabsEl = document.getElementById('tabs') as HTMLElement;
const topLeftEl = document.getElementById('top-left') as HTMLDivElement;
const topDotsEl = document.getElementById('top-dots') as HTMLDivElement;
const topRightEl = document.getElementById('top-right') as HTMLDivElement;
const panelEl = document.getElementById('panel') as HTMLElement;
const artBgEl = document.getElementById('art-bg') as HTMLImageElement;

const PEEK_MS = 5000;
const COPIED_MS = 1200;

/** `short`: rótulo da aba ativa na barra de baixo (fonte mono, maiúsculas). */
const TABS: { id: Tab; icon: IconName; label: string; short: string }[] = [
  { id: 'home', icon: 'home', label: 'Início', short: 'Início' },
  { id: 'media', icon: 'music', label: 'Música', short: 'Música' },
  { id: 'notifications', icon: 'bell', label: 'Notificações', short: 'Avisos' },
  { id: 'claude', icon: 'spark', label: 'Agentes do Claude', short: 'Claude' },
  { id: 'whatsapp', icon: 'chat', label: 'WhatsApp', short: 'WhatsApp' },
  { id: 'calendar', icon: 'calendar', label: 'Agenda', short: 'Agenda' },
  { id: 'bills', icon: 'wallet', label: 'Contas a pagar', short: 'Contas' },
  { id: 'jira', icon: 'board', label: 'Jira', short: 'Jira' },
  { id: 'github', icon: 'git', label: 'GitHub', short: 'GitHub' },
  { id: 'clipboard', icon: 'clipboard', label: 'Área de transferência', short: 'Cópias' },
  { id: 'notes', icon: 'note', label: 'Notas', short: 'Notas' },
  { id: 'routine', icon: 'routine', label: 'Rotina', short: 'Rotina' },
  { id: 'bot', icon: 'bot', label: 'Bot', short: 'Bot' },
  { id: 'mind', icon: 'mind', label: 'Mapa mental', short: 'Mapa' },
  { id: 'pc', icon: 'pc', label: 'PC', short: 'PC' },
  { id: 'shelf', icon: 'shelf', label: 'Arquivos', short: 'Arquivos' },
  { id: 'downloads', icon: 'download', label: 'Downloads', short: 'Downloads' },
  { id: 'timer', icon: 'timer', label: 'Timer', short: 'Foco' },
  { id: 'devices', icon: 'headphones', label: 'Bateria e dispositivos', short: 'Bateria' },
  { id: 'clock', icon: 'clock', label: 'Relógio', short: 'Relógio' },
  { id: 'radial', icon: 'radial', label: 'Menu do mouse', short: 'Menu' },
  { id: 'look', icon: 'palette', label: 'Aparência', short: 'Aparência' },
  { id: 'settings', icon: 'settings', label: 'Configurações', short: 'Ajustes' },
];

/** Telas do painel grande, mostradas dentro da ilha. */
const EMBED = new Set<Tab>(['routine', 'bot', 'mind', 'pc', 'radial']);

const CLAUDE_LABEL: Record<ClaudeStatus, string> = {
  working: 'Trabalhando',
  waiting: 'Precisa de você',
  done: 'Concluído',
  idle: 'Ocioso',
};

// ------------------------------------------------------------------ Estado

const app = {
  layout: null as Layout | null,
  state: { expanded: false, pinned: false, fullscreen: false } as IslandState,
  settings: null as Settings | null,
  track: null as Track | null,
  thumbs: new Map<string, string>(),
  accent: null as Rgb | null,
  notifications: [] as NotificationItem[],
  unseen: 0,
  claude: [] as ClaudeSession[],
  clipboard: [] as ClipboardItem[],
  tab: 'clock' as Tab,
  tabChosen: false,
  openTo: null as Tab | null,
  peek: null as Peek | null,
  copiedId: null as string | null,
  /** Notificações abertas (texto inteiro). */
  openNotifications: new Set<string>(),
  claudeHooks: false,
  /** Você está digitando uma resposta (a ilha tem o foco do teclado). */
  keyboard: false,
  isPackaged: false,
  userName: '',
  spotifyExtras: null as SpotifyExtras | null,
  spotifyConnection: 'no-client-id' as SpotifyConnection,
  monitors: [] as MonitorInfo[],
  appVersion: '',
  /** Aba de música mostrando a letra em vez da capa. */
  lyricsView: null as boolean | null,
  /** Barra rápida aberta pelo atalho global. */
  quick: false,
  quickText: '',
  shortcutOk: true,
  /** Formulário de sessão nova do Claude. */
  claudeForm: false,
  claudeDirs: [] as string[],
  claudeDir: '',
  claudePrompt: '',
  claudeError: '',
  /** Estado da verificação de atualização. */
  update: '' as '' | 'checking' | 'none' | 'available' | 'installing' | 'error' | 'off',
  updateVersion: '',
};

function toggleNotification(id: string): void {
  if (app.openNotifications.has(id)) app.openNotifications.delete(id);
  else app.openNotifications.add(id);
  render();
}

let peekTimer: number | undefined;
let copiedTimer: number | undefined;
let lastCompactKey = '';
let lastPanelKey = '';
let lastTabsKey = '';
let lastTopKey = '';
let lastSizes = '';

const settings = (): Settings => app.settings as Settings;
const focusOn = () => settings().focus === true;
const lyricsOn = () => settings().lyrics?.enabled === true;
/** Linha da letra na ilha fechada: opção ligada e letra sincronizada da faixa já carregada. */
const compactLyricOn = () => lyricsOn() && settings().lyrics?.compact === true && syncedLyricsFor(app.track?.key) !== null;
const uiScale = () => {
  const scale = settings().ui?.scale ?? 1;
  const wanted = scale >= 0.7 && scale <= 1.5 ? scale : 1;
  // Tela pequena: encolhe para caber (a mesma conta de place() em island.rs).
  return Math.min(wanted, screen.width / LAYOUT.windowWidth, screen.height / LAYOUT.windowHeight);
};
const thumbFor = (track: Track | null) => (track ? app.thumbs.get(track.key) : undefined);
const playing = () => app.track?.status === 'Playing';
const hasMedia = () => settings().modules.media && app.track !== null;
const claudeWith = (status: ClaudeStatus) =>
  settings().modules.claude ? app.claude.filter((s) => s.status === status) : [];

function orderedTabs(): Tab[] {
  const order = (settings().ui?.tabOrder ?? []).filter((id): id is Tab => TABS.some((t) => t.id === id));
  return [...order, ...TABS.map((t) => t.id).filter((id) => !order.includes(id))];
}

function visibleTabs(): Tab[] {
  const { modules } = settings();
  const hidden = settings().ui?.hiddenTabs ?? [];
  return orderedTabs().filter((id) => {
    if (id !== 'settings' && hidden.includes(id)) return false;
    if (id === 'notes') return modules.notes !== false;
    if (id === 'media') return modules.media;
    if (id === 'notifications') return modules.notifications;
    if (id === 'claude') return modules.claude;
    if (id === 'clipboard') return modules.clipboard;
    if (id === 'calendar') return modules.calendar;
    if (id === 'github') return modules.github;
    if (id === 'shelf') return modules.shelf;
    if (id === 'downloads') return modules.downloads !== false;
    if (id === 'devices') return modules.devices;
    return true;
  });
}

function currentTab(): Tab {
  const tabs = visibleTabs();
  return tabs.includes(app.tab) ? app.tab : tabs.includes('home') ? 'home' : 'clock';
}

/** O que a ilha fechada mostra agora. */
function compactView(): CompactView {
  if (app.state.fullscreen) return 'hidden';
  if (app.peek) return 'peek';
  // O fim do timer aparece em qualquer modo, até você ver.
  if (timerDone()) return 'timer-done';

  const media = hasMedia();
  const working = claudeWith('working').length > 0;
  const waiting = claudeWith('waiting').length > 0;
  const mode: CompactMode = settings().compactMode;

  if (mode === 'clock') return timerActive() ? 'timer' : 'clock';
  if (mode === 'media') return media ? 'media' : 'clock';
  if (mode === 'claude') return waiting ? 'claude-waiting' : working ? 'claude' : 'clock';

  // Automático: o que for mais importante agora.
  if (waiting) return 'claude-waiting';
  if (timerActive()) return 'timer';
  if (settings().modules.calendar && upcomingMeeting()) return 'meeting';
  if (settings().modules.downloads !== false && extra.downloads.length) return 'download';
  if (working && media && playing()) return 'claude-media';
  if (working) return 'claude';
  if (media) return 'media';
  return 'clock';
}

/** A música está em evidência (então o tema de música vale)? */
function mediaInFocus(): boolean {
  if (!hasMedia()) return false;
  if (app.state.expanded) return currentTab() === 'media';
  const view = compactView();
  return view === 'media' || view === 'claude-media';
}

// ------------------------------------------------------------------ Tamanho, tema e classes

function sizes(): { visual: Size; hit: IslandSizes } {
  const layout = app.layout as Layout;
  const view = compactView();
  const withLyric = (view === 'media' || view === 'claude-media') && compactLyricOn();
  const plain: Size =
    view === 'peek'
      ? layout.compact.peek
      : view === 'clock'
        ? layout.compact.idle
        : view === 'hidden'
          ? layout.fullscreenHotZone
          : withLyric
            ? layout.compact.lyrics
            : layout.compact.activity;
  // Microfone/câmera em uso: a ilha cresce um pouco para os ícones caberem ao lado.
  const base: Size = view === 'hidden' ? plain : { width: plain.width + privacyWidth(), height: plain.height };
  // Personalizar: tamanho da ilha. A faixa de tela cheia não muda.
  const k = view === 'hidden' ? 1 : uiScale();
  const compact: Size = { width: base.width * k, height: base.height * k };
  const open: Size = { width: layout.expanded.width, height: app.quick ? layout.expandedQuick : layout.expanded.height };
  const expanded: Size = { width: open.width * uiScale(), height: open.height * uiScale() };
  const visual = app.state.expanded ? open : view === 'hidden' ? { width: 160, height: 0 } : base;
  return { visual, hit: { compact, expanded } };
}

function renderShell(): void {
  const { visual, hit } = sizes();
  morph({ w: visual.width, h: visual.height, r: app.state.expanded ? 34 : 14 });
  if (!app.state.expanded) {
    islandEl.style.setProperty('--cw', `${visual.width}px`);
    islandEl.style.setProperty('--ch', `${visual.height}px`);
  }

  if (app.state.expanded) islandEl.style.setProperty('--ex-h', `${visual.height}px`);

  const hitKey = JSON.stringify(hit);
  if (hitKey !== lastSizes) {
    lastSizes = hitKey;
    api.setSizes(hit);
  }

  islandEl.classList.toggle('expanded', app.state.expanded);
  islandEl.classList.toggle('fs-hidden', app.state.fullscreen && !app.state.expanded);
  islandEl.classList.toggle('playing', playing());
  islandEl.classList.toggle('focus', focusOn());
  islandEl.classList.toggle('mic-on', extra.privacy.microphone.length > 0);
  islandEl.classList.toggle('cam-on', extra.privacy.camera.length > 0);
  document.documentElement.style.setProperty('zoom', String(uiScale()));

  applyTheme();
}

/** Capa que está (ou estará) no fundo desfocado. */
let artBgFrom: string | undefined;

function applyTheme(): void {
  // Vidro da ilha aberta: brilho na cor da aba (na música e no início, a cor da capa).
  const tab = currentTab();
  islandEl.dataset.tab = tab;
  const cover = app.accent && hasMedia() ? css(withLightness(app.accent, 0.42)) : null;
  const glow = tab === 'media' ? (cover ?? '#5b5b66') : accent();
  islandEl.style.setProperty('--glow', glow);

  let theme: MediaTheme | 'none' = mediaInFocus() ? settings().mediaTheme : 'none';
  if (theme === 'spotify' && app.track?.source && app.track.source !== 'Spotify') theme = 'artwork';
  islandEl.dataset.skin = theme;

  // A cor do tema é a mesma do painel grande e do bot.
  islandEl.style.setProperty('--acc', accent());
  islandEl.style.setProperty('--on-acc', onAccent());
  const style = look();
  islandEl.dataset.bar = style.bar;
  islandEl.dataset.back = style.back;
  islandEl.dataset.cards = style.cards;
  islandEl.dataset.closed = style.closed;
  islandEl.classList.toggle('soft', style.corners === 'soft');
  islandEl.classList.toggle('names', style.names);
  islandEl.classList.toggle('still', !style.motion);
  let color = '#ffffff';
  let tint = '#000000';
  if (theme === 'spotify') {
    color = '#1ed760';
  } else if (app.accent && hasMedia()) {
    color = css(withLightness(app.accent, 0.62));
    tint = css(withLightness(app.accent, 0.16));
  }
  islandEl.style.setProperty('--accent', color);
  islandEl.style.setProperty('--art-tint', tint);
  // Tema "cor da capa": a cor principal da capa, escura o bastante para o texto branco
  // (mesma luminosidade do verde do tema Spotify). Sem capa, fica preto.
  if (theme === 'color') {
    const cover = app.accent && hasMedia() ? app.accent : null;
    islandEl.style.setProperty('--cover-top', cover ? css(withLightness(cover, 0.26)) : '#000');
    islandEl.style.setProperty('--cover-mid', cover ? css(withLightness(cover, 0.2)) : '#000');
  }

  const src = theme === 'artwork' ? thumbFor(app.track) : undefined;
  if (src !== artBgFrom) {
    artBgFrom = src;
    if (!src) artBgEl.removeAttribute('src');
    else
      void blurred(src, 9, 160, 1.5)
        .catch(() => src)
        .then((url) => {
          if (artBgFrom === src) artBgEl.src = url;
        });
  }
}

async function updateAccent(): Promise<void> {
  const src = thumbFor(app.track);
  app.accent = src ? await dominantColor(src) : null;
  applyTheme();
}

// ------------------------------------------------------------------ Compacta

function eq(): HTMLElement {
  return h('div', { class: 'eq' }, h('i'), h('i'), h('i'), h('i'));
}

function art(className: string): HTMLElement {
  const src = thumbFor(app.track);
  return src
    ? h('img', { class: className, attrs: { src, alt: '' } })
    : h('div', { class: `${className} placeholder` }, icon('music'));
}

/** Ícones de microfone/câmera em uso: espaço próprio no fim da ilha fechada (não ficam por cima de nada). */
function privacyIcons(): HTMLElement | null {
  const mic = extra.privacy.microphone;
  const cam = extra.privacy.camera;
  if (!mic.length && !cam.length) return null;
  const who = (list: string[]) => list.join(', ');
  return h(
    'div',
    { class: 'c-priv' },
    mic.length > 0 && h('span', { class: 'c-priv-mic', title: `Microfone: ${who(mic)}` }, icon('mic')),
    cam.length > 0 && h('span', { class: 'c-priv-cam', title: `Câmera: ${who(cam)}` }, icon('camera'))
  );
}

/** Largura extra da ilha fechada para os ícones de microfone/câmera. */
function privacyWidth(): number {
  const count = (extra.privacy.microphone.length > 0 ? 1 : 0) + (extra.privacy.camera.length > 0 ? 1 : 0);
  return count ? 8 + count * 18 : 0;
}

function renderCompact(): void {
  renderCompactContent();
  // Coloca/atualiza os ícones de privacidade na linha que estiver na ilha fechada.
  const row = compactEl.querySelector<HTMLElement>(':scope > .c-row, :scope > .c-peek');
  const key = `${extra.privacy.microphone.length > 0}|${extra.privacy.camera.length > 0}|${extra.privacy.microphone.join()}|${extra.privacy.camera.join()}`;
  if (!row || row.dataset.priv === key) return;
  row.dataset.priv = key;
  row.querySelector(':scope > .c-priv')?.remove();
  const icons = privacyIcons();
  if (icons) row.append(icons);
}

function renderCompactContent(): void {
  const view = compactView();
  const working = claudeWith('working');
  const waiting = claudeWith('waiting');
  const key = [
    view,
    app.track?.key,
    thumbFor(app.track) ? 1 : 0,
    working.map((s) => s.id).join(','),
    waiting.map((s) => s.id).join(','),
    app.peek?.kind === 'notification'
      ? app.peek.item.id
      : app.peek?.kind === 'claude'
        ? app.peek.session.updatedAt
        : app.peek?.title,
    upcomingMeeting()?.id,
    extra.downloads.length,
    compactLyricOn() ? 'ly' : '',
    settings().compactMode,
  ].join('|');
  if (key === lastCompactKey) return;
  lastCompactKey = key;

  switch (view) {
    case 'hidden':
      replace(compactEl);
      return;

    case 'clock':
      // Automático e sem nada acontecendo: só os olhos piscando (como na foto de referência).
      // No modo "Relógio", data e hora.
      replace(
        compactEl,
        settings().compactMode === 'auto'
          ? h('div', { class: 'c-row c-idle', title: `${fmt.longDate()} · ${fmt.clockTime()}` }, eyes('c-eyes'))
          : h(
              'div',
              { class: 'c-row' },
              h('span', { class: 'c-date js-date', text: fmt.shortDate() }),
              h('span', { class: 'c-time js-time', text: fmt.clockTime() })
            )
      );
      return;

    case 'media': {
      const showLyric = compactLyricOn();
      replace(compactEl, h('div', { class: 'c-row' }, art('c-art'), showLyric && compactLyric(), eq()));
      return;
    }

    case 'download': {
      const total = extra.downloads.reduce((sum, d) => sum + d.speed, 0);
      const label = extra.downloads.length > 1 ? `${extra.downloads.length} downloads` : extra.downloads[0].name;
      replace(
        compactEl,
        h(
          'div',
          { class: 'c-row' },
          icon('download', 'icon c-dl-icon'),
          h('span', { class: 'c-label c-dl', title: label, text: total ? `${label} · ${fmt.bytes(total)}/s` : label })
        )
      );
      return;
    }

    case 'claude-media':
      replace(
        compactEl,
        // Música + Claude trabalhando: com letra, capa + letra + mascote; sem letra, os
        // mascotes das sessões ativas dançam no meio da ilha.
        compactLyricOn()
          ? h('div', { class: 'c-row' }, art('c-art'), compactLyric(), mascot('working', sessionColor(working[0].id)))
          : h(
              'div',
              { class: 'c-row' },
              art('c-art'),
              h('div', { class: 'c-dancers' }, ...working.slice(0, 3).map((s) => mascot('working', sessionColor(s.id), 'mc-dance'))),
              eq()
            )
      );
      return;

    case 'claude': {
      const label = working.length > 1 ? `${working.length} agentes` : working[0]?.project ?? 'Trabalhando';
      replace(
        compactEl,
        h(
          'div',
          { class: 'c-row' },
          mascot('working', sessionColor(working[0].id)),
          h('span', { class: 'c-label', text: label })
        )
      );
      return;
    }

    case 'claude-waiting': {
      // O mascote assume a cor da sessão que precisa de você.
      const session = waiting[0];
      const color = sessionColor(session.id);
      const label = h('span', {
        class: 'c-label',
        text: waiting.length > 1 ? `${waiting.length} precisam de você` : `${session.project} · você`,
      });
      label.style.color = color;
      replace(compactEl, h('div', { class: 'c-row' }, mascot('waiting', color), label));
      return;
    }

    case 'timer':
      replace(
        compactEl,
        h(
          'div',
          { class: 'c-row' },
          icon('timer', 'icon c-timer-icon'),
          h('span', { class: 'c-timer js-timer', text: formatTimer(timerLeft()) })
        )
      );
      return;

    case 'timer-done':
      replace(
        compactEl,
        h(
          'div',
          { class: 'c-row' },
          icon('timer', 'icon c-timer-icon done'),
          h('span', { class: 'c-label c-timer-done', text: 'Tempo esgotado!' })
        )
      );
      return;

    case 'meeting': {
      const event = upcomingMeeting();
      if (!event) return;
      replace(
        compactEl,
        h(
          'div',
          { class: 'c-row' },
          icon(event.meetingUrl ? 'video' : 'calendar', 'icon c-meeting-icon'),
          h('span', { class: 'c-label c-meeting', title: event.title }, meetingLabel(event), ` · ${event.title}`)
        )
      );
      return;
    }

    case 'peek':
      replace(compactEl, peekContent(app.peek as Peek));
      return;
  }
}

function peekContent(peek: Peek): HTMLElement {
  if (peek.kind === 'info') {
    const badge = h('div', { class: 'p-icon p-info' }, icon(peek.icon));
    badge.style.color = peek.color;
    return h(
      'div',
      { class: 'c-peek' },
      badge,
      h(
        'div',
        { class: 'p-text' },
        h('div', { class: 'p-app', text: peek.app }),
        h('div', { class: 'p-title', text: peek.title }),
        peek.body && h('div', { class: 'p-body', text: peek.body })
      )
    );
  }
  if (peek.kind === 'notification') {
    const { item } = peek;
    return h(
      'div',
      { class: 'c-peek' },
      notificationIcon(item, 'p-icon'),
      h(
        'div',
        { class: 'p-text' },
        h('div', { class: 'p-app', text: item.app }),
        h('div', { class: 'p-title', text: item.title || item.app }),
        item.body && h('div', { class: 'p-body', text: item.body.replace(/\s+/g, ' ') })
      )
    );
  }
  const { session } = peek;
  const status = session.pending?.kind === 'reply' ? 'Terminou — responder?' : CLAUDE_LABEL[session.status];
  const body = session.status === 'done' && session.lastMessage ? session.lastMessage : session.activity;
  return h(
    'div',
    { class: 'c-peek' },
    h('div', { class: 'p-icon' }, mascot(session.status, sessionColor(session.id), 'lg')),
    h(
      'div',
      { class: 'p-text' },
      h('div', { class: 'p-app', text: 'Claude' }),
      h('div', { class: 'p-title', text: `${session.project} · ${status}` }),
      h('div', { class: 'p-body', text: body.replace(/\s+/g, ' ') })
    )
  );
}

// ------------------------------------------------------------------ Expandida

function renderExpanded(): void {
  if (sorting()) return;
  const tab = currentTab();

  // Barra de abas e botões do topo: só recria quando algo neles muda. Recriar sem
  // necessidade troca o botão debaixo do mouse e o clique se perde.
  const tabsKey = `${visibleTabs().join(',')}|${tab}|${app.unseen}|${look().names}`;
  if (tabsKey !== lastTabsKey) {
    lastTabsKey = tabsKey;
    replace(
    tabsEl,
    ...visibleTabs().map((id) => {
      const meta = TABS.find((t) => t.id === id) as (typeof TABS)[number];
      const badge = id === 'notifications' && app.unseen > 0 ? Math.min(app.unseen, 99) : 0;
      return h(
        'button',
        {
          class: `tab${id === tab ? ' active' : ''}`,
          title: meta.label,
          attrs: { type: 'button', 'aria-label': meta.label, 'aria-pressed': String(id === tab) },
          on: { click: () => selectTab(id) },
        },
        icon(meta.icon),
        // A aba ativa vira uma pílula com o nome, como nas fotos de referência.
        (id === tab || look().names) && h('span', { class: 'tab-label', text: meta.short }),
        badge > 0 && h('span', { class: 'badge', text: String(badge) })
      );
    })
    );
    sortable({
      items: [...tabsEl.querySelectorAll<HTMLElement>('.tab')],
      done: (order) => {
        const shown = visibleTabs();
        const next = order.map((i) => shown[i]);
        // As escondidas ficam onde estavam; as visíveis ocupam os lugares na ordem nova.
        setUi({ tabOrder: orderedTabs().map((id) => (shown.includes(id) ? (next.shift() as Tab) : id)) });
      },
    });
    // Aba ativa visível na barra (rola só a barra; scrollIntoView rolaria a ilha inteira).
    const active = tabsEl.querySelector<HTMLElement>('.tab.active');
    if (active) {
      const left = active.offsetLeft - tabsEl.offsetLeft;
      if (left < tabsEl.scrollLeft) tabsEl.scrollLeft = left;
      else if (left + active.offsetWidth > tabsEl.scrollLeft + tabsEl.clientWidth) {
        tabsEl.scrollLeft = left + active.offsetWidth - tabsEl.clientWidth;
      }
    }
  }

  const b = extra.battery;
  const sessionDots = settings().modules.claude ? app.claude.filter((s) => s.status !== 'idle').slice(0, 4) : [];
  const topKey = JSON.stringify([
    extra.privacy,
    modesKey(),
    modeMenu,
    focusOn(),
    app.state.pinned,
    b && [b.level, b.charging],
    sessionDots.map((s) => `${s.id}:${s.status}`),
    playing(),
    timerActive(),
  ]);
  if (topKey !== lastTopKey) {
    lastTopKey = topKey;
    // Esquerda: data em fonte mono (como "SEG 24 NOV") e a bateria.
    replace(topLeftEl, h('span', { class: 'top-date js-topdate', text: fmt.topDate() }), batteryBadge());
    // Centro: pontinhos do que está vivo agora (agentes, música, timer, microfone/câmera).
    replace(
      topDotsEl,
      ...sessionDots.map((s) => {
        const dot = h('span', { class: `top-dot status-${s.status}`, title: `${s.project} · ${CLAUDE_LABEL[s.status]}` });
        dot.style.setProperty('--dot', sessionColor(s.id));
        return dot;
      }),
      playing() && h('span', { class: 'top-dot music', title: 'Tocando' }),
      timerActive() && h('span', { class: 'top-dot timer', title: 'Timer rodando' }),
      extra.privacy.microphone.length > 0 &&
        h('span', { class: 'pv-dot mic', title: `Microfone em uso: ${extra.privacy.microphone.join(', ')}` }),
      extra.privacy.camera.length > 0 &&
        h('span', { class: 'pv-dot cam', title: `Câmera em uso: ${extra.privacy.camera.join(', ')}` })
    );
    replace(
    topRightEl,
    modeButton(),
    h(
      'button',
      {
        class: `icon-btn${focusOn() ? ' active' : ''}`,
        title: focusOn() ? 'Modo foco ligado (sem avisos)' : 'Ligar modo foco',
        attrs: { type: 'button', 'aria-pressed': String(focusOn()) },
        on: { click: () => api.updateSettings({ focus: !focusOn() }) },
      },
      icon('moon')
    ),
    h(
      'button',
      {
        class: `icon-btn${app.state.pinned ? ' active' : ''}`,
        title: app.state.pinned ? 'Soltar' : 'Manter aberta',
        attrs: { type: 'button', 'aria-pressed': String(app.state.pinned) },
        on: { click: () => api.togglePin() },
      },
      icon('pin')
    ),
    h('span', { class: 'top-time js-time', text: fmt.clockTime() })
    );
  }

  // Não recria o painel enquanto você digita (perderia o cursor e a seleção).
  // Notas: a própria chave da aba ignora o texto que está sendo digitado.
  // (A barra rápida abrindo/fechando sempre redesenha: ela pede o teclado ao abrir.)
  const quickChanged = !lastPanelKey.startsWith(`${app.quick}|`);
  if (app.keyboard && !quickChanged && ['claude', 'settings', 'timer', 'calendar', 'github', 'jira', 'look'].includes(tab)) return;
  showEmbed(app.state.expanded && !app.quick && EMBED.has(tab) ? tab : null);
  const key = `${app.quick}|${panelKey(tab)}|${stageKey()}|${lookKey()}|${tab === 'look' ? modesKey() + JSON.stringify(modeForm) : ''}`;
  if (key === lastPanelKey) return;
  const sameTab = lastPanelKey.startsWith(`${app.quick}|${tab}|`);
  const scroller = panelEl.querySelector<HTMLElement>('.scroll, .cb-grid, .settings');
  const scrollTop = sameTab && scroller ? scroller.scrollTop : 0;
  lastPanelKey = key;

  replace(panelEl, app.quick ? quickBar() : buildPanel(tab));
  const next = panelEl.querySelector<HTMLElement>('.scroll, .cb-grid, .settings');
  if (next && scrollTop) next.scrollTop = scrollTop;
  // Mesma aba redesenhada: sem animação de entrada de novo (as infinitas continuam).
  // Pronta com a ilha fechada: também sem entrada, abrir já é a animação.
  if (sameTab || !app.state.expanded) {
    panelEl
      .getAnimations({ subtree: true })
      .filter((a) => a.effect?.getTiming().iterations !== Infinity)
      .forEach((a) => a.finish());
  }
  tickProgress();
  if (tab === 'media') {
    paintVolume();
    refreshVolume();
  }
}

function panelKey(tab: Tab): string {
  switch (tab) {
    case 'home': {
      const s = homeSession();
      return `home|${app.track?.key}|${app.track?.status}|${thumbFor(app.track) ? 1 : 0}|${s && `${s.id}:${s.status}:${s.activity}:${s.startedAt}`}|${timerActive()}|${timerDone()}|${timerPaused()}|${app.claude.length}|${routineKey()}|${homeKey()}|${app.notifications.slice(0, 2).map((n) => n.id).join(',')}`;
    }
    case 'media':
      return `media|${app.track?.key}|${app.track?.status}|${thumbFor(app.track) ? 1 : 0}|${JSON.stringify(
        app.spotifyExtras
      )}|${JSON.stringify(app.settings?.spotify)}|${app.lyricsView}|${lyricsOn()}|${lyricsFor(app.track?.key) ? 1 : 0}|${app.track?.source}`;
    case 'notifications':
      return `notifications|${app.notifications.map((n) => n.id).join(',')}|${[...app.openNotifications].join(',')}`;
    case 'claude':
      return `claude|${app.claude
        .map((s) => `${s.id}:${s.status}:${s.activity}:${s.prompt}:${s.lastMessage.length}:${s.pending?.kind}`)
        .join(',')}|${app.claudeHooks}|${app.claudeForm}|${app.claudeDirs.join(',')}|${app.claudeDir}|${app.claudeError}`;
    case 'clipboard':
      return `clipboard|${app.clipboard.map((c) => c.id).join(',')}|${app.copiedId}`;
    case 'settings':
      return `settings|${JSON.stringify(app.settings)}|${app.claudeHooks}|${app.spotifyConnection}|${app.update}|${app.shortcutOk}|${app.monitors.length}`;
    case 'clock':
      return 'clock|';
    case 'timer':
      return `timer|${timerActive()}|${timerDone()}|${timerPaused()}`;
    case 'devices':
      return `devices|${JSON.stringify(extra.devices)}|${JSON.stringify(extra.battery)}|${JSON.stringify(extra.privacy)}`;
    case 'calendar':
      return `calendar|${extra.calendarState}|${JSON.stringify(extra.calendar)}|${Math.floor(Date.now() / 60_000)}|${billsKey()}`;
    case 'bills':
      return `bills|${billsKey()}`;
    case 'jira':
      return `jira|${jiraKey()}`;
    case 'whatsapp':
      return 'whatsapp';
    case 'github':
      return `github|${extra.githubState}|${JSON.stringify(extra.github)}`;
    case 'shelf':
      return `shelf|${extra.shelf.map((i) => i.id).join(',')}|${extra.dragging}|${JSON.stringify(extra.downloads)}|${extra.recentDownloads.length}`;
    case 'notes':
      return `notes|${notesKey()}`;
    case 'downloads':
      return `downloads|${JSON.stringify([extra.downloads, extra.recentDownloads])}`;
    case 'look':
      return `look|${accent()}|${JSON.stringify(app.settings)}`;
    case 'routine':
    case 'bot':
    case 'mind':
    case 'pc':
    case 'radial':
      return tab;
  }
}

function buildPanel(tab: Tab): HTMLElement {
  switch (tab) {
    case 'home':
      return homePanel();
    case 'media':
      return mediaPanel();
    case 'notifications':
      return notificationsPanel();
    case 'claude':
      return claudePanel();
    case 'clipboard':
      return clipboardPanel();
    case 'clock':
      return clockPanel();
    case 'settings':
      return settingsPanel();
    case 'timer':
      return timerPanel();
    case 'devices':
      return devicesPanel();
    case 'calendar':
      return h('div', { class: 'ag' }, calendarPanel(), agendaBills());
    case 'bills':
      return billsPanel();
    case 'jira':
      return jiraPanel();
    case 'whatsapp':
      return whatsappPanel();
    case 'github':
      return githubPanel();
    case 'shelf':
      return shelfPanel();
    case 'notes':
      return notesPanel();
    case 'downloads':
      return downloadsPanel();
    case 'look':
      return lookPanel();
    case 'routine':
    case 'bot':
    case 'mind':
    case 'pc':
    case 'radial':
      // O quadro com a tela fica por cima (embed-host.ts).
      return h('div');
  }
}

function selectTab(tab: Tab): void {
  closeTuning();
  if (app.quick) {
    app.quick = false;
    releaseKeyboard();
  }
  app.tab = tab;
  app.tabChosen = true;
  if (tab === 'notifications') app.unseen = 0;
  render();
}

/** Vai para a aba seguinte (1) ou anterior (-1), dando a volta no fim. */
function stepTab(direction: 1 | -1): void {
  const tabs = visibleTabs();
  const index = tabs.indexOf(currentTab());
  selectTab(tabs[(index + direction + tabs.length) % tabs.length]);
}

/**
 * Trocar de aba rolando: a roda do mouse sobre a barra de abas, ou deslizar para o
 * lado no touchpad em qualquer lugar. Rolar para cima/baixo nas listas continua rolando a lista.
 */
function setupTabScroll(): void {
  const THRESHOLD = 40;
  const COOLDOWN_MS = 220;
  let accumulated = 0;
  let lastSwitch = 0;

  islandEl.addEventListener(
    'wheel',
    (event) => {
      if (!app.state.expanded || !settings().tabScroll || app.keyboard) return;
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      const overTabs = (event.target as HTMLElement).closest('.dock, .topbar') !== null;
      if (!horizontal && !overTabs) return;
      event.preventDefault();

      accumulated += horizontal ? event.deltaX : event.deltaY;
      const now = performance.now();
      if (Math.abs(accumulated) < THRESHOLD || now - lastSwitch < COOLDOWN_MS) return;
      stepTab(accumulated > 0 ? 1 : -1);
      accumulated = 0;
      lastSwitch = now;
    },
    { passive: false }
  );
}

/** Botões nas pontas da barra de abas: "+" abre a barra rápida; a seta vai para a próxima aba. */
function setupDock(): void {
  const plus = document.getElementById('dock-plus') as HTMLButtonElement;
  const next = document.getElementById('dock-next') as HTMLButtonElement;
  plus.append(icon('plus'));
  next.append(icon('forward'));
  plus.addEventListener('click', () => {
    app.quick = !app.quick;
    app.quickText = '';
    if (app.quick) requestKeyboard();
    else releaseKeyboard();
    render();
  });
  next.addEventListener('click', () => {
    if (app.quick) {
      app.quick = false;
      releaseKeyboard();
    }
    stepTab(1);
  });
}

function empty(name: IconName, title: string, ...detail: Child[]): HTMLElement {
  return h('div', { class: 'empty' }, icon(name), h('strong', { text: title }), h('span', {}, ...detail));
}

// ------------------------------------------------------------------ Início
// Grade de cartões: relógio e Claude, música no meio, foco e treino. Clique no cartão abre a aba.

/** Olhos brilhantes (o "rosto" da ilha, como nas fotos de referência). */
function eyes(className = ''): HTMLElement {
  return h('div', { class: `eyes ${className}`.trim(), attrs: { 'aria-hidden': 'true' } }, h('i'), h('i'));
}

/** A sessão do Claude que mais importa agora: quem precisa de você, depois quem trabalha. */
function homeSession(): ClaudeSession | null {
  if (!settings().modules.claude) return null;
  const rank: Record<ClaudeStatus, number> = { waiting: 0, working: 1, done: 2, idle: 3 };
  return [...app.claude].sort((a, b) => rank[a.status] - rank[b.status] || b.updatedAt - a.updatedAt)[0] ?? null;
}

function homeCard(className: string, tab: Tab, ...children: Child[]): HTMLElement {
  return h(
    'div',
    {
      class: `hc ${className}`,
      attrs: { role: 'button', tabindex: '0' },
      on: {
        click: (event) => {
          if (!(event.target as HTMLElement).closest('button')) selectTab(tab);
        },
        keydown: (event) => {
          if (event.key === 'Enter' && event.target === event.currentTarget) selectTab(tab);
        },
      },
    },
    ...children
  );
}

function roundButton(name: IconName, label: string, run: () => void): HTMLElement {
  return h('button', { class: 'hc-play', title: label, attrs: { type: 'button', 'aria-label': label }, on: { click: run } }, icon(name));
}

function homePanel(): HTMLElement {
  const session = homeSession();
  const live = session && (session.status === 'working' || session.status === 'waiting');
  const claude = homeCard(
    `hc-claude${session ? ` status-${session.status}` : ' off'}`,
    'claude',
    h('div', { class: 'hc-label', text: 'Claude' }),
    eyes(session?.status === 'working' ? 'busy' : session?.status === 'waiting' ? 'alert' : ''),
    h('div', { class: 'hc-foot' }, h('div', { class: 'hc-info' },
      live
        ? h('div', { class: 'hc-big', text: fmt.stopwatch(session.startedAt), attrs: { 'data-watch': String(session.startedAt) } })
        : h('div', { class: 'hc-big', text: String(app.claude.length) }),
      h('div', {
        class: 'hc-sub',
        text: session ? (live ? session.activity || CLAUDE_LABEL[session.status] : `${session.project} · ${CLAUDE_LABEL[session.status]}`) : 'Nenhum agente',
        title: session?.activity,
      })
    ))
  );

  const track = hasMedia() ? app.track : null;
  const media = track
    && homeCard(
        'hc-media',
        'media',
        art('hc-art'),
        h('div', { class: 'hc-shade' }),
        h('div', { class: 'hc-label', text: track.source || 'Música' }),
        h(
          'div',
          { class: 'hc-foot' },
          h('div', { class: 'hc-info' },
            h('div', { class: 'hc-title', text: track.title, title: track.title }),
            h('div', { class: 'hc-sub', text: track.artist, title: track.artist })
          ),
          roundButton(playing() ? 'pause' : 'play', playing() ? 'Pausar' : 'Tocar', () => api.mediaCommand('toggle'))
        )
      )
    ;

  const active = timerActive();
  const state = timerDone() ? 'Acabou!' : !active ? 'Pronto' : timerPaused() ? 'Pausado' : 'Rodando';
  const focus = homeCard(
    `hc-focus${active ? ' on' : ''}${timerDone() ? ' done' : ''}`,
    'timer',
    h('div', { class: 'hc-label', text: 'Foco' }),
    h(
      'div',
      { class: 'hc-foot' },
      h('div', { class: 'hc-info' },
        h('div', { class: `hc-big${active || timerDone() ? ' js-timer' : ''}`, text: formatTimer(active || timerDone() ? timerLeft() : timerPick() * 60_000) }),
        h('div', { class: 'hc-sub', text: state })
      ),
      timerDone()
        ? roundButton('check', 'Ok', resetTimer)
        : !active
          ? roundButton('play', `Iniciar ${timerPick()} min`, () => startTimerMinutes(timerPick()))
          : timerPaused()
            ? roundButton('play', 'Continuar', resumeTimer)
            : roundButton('pause', 'Pausar', pauseTimer)
    )
  );

  // Sem música, o próximo lembrete entra no lugar dela.
  return overview({
    clock: fmt.clockTime(),
    date: fmt.longDate(),
    greeting: clockGreeting(messageContext()),
    tiles: [media || nextTile(), claude, focus, gymTile()],
    notices: app.notifications.map((n) => ({ app: n.app, title: n.title, when: fmt.relative(n.time) })),
    openNotices: () => selectTab('notifications'),
  });
}

// Música

function mediaButton(name: IconName, label: string, command: MediaCommand, extra = ''): HTMLElement {
  return h(
    'button',
    {
      class: `m-btn ${extra}`,
      title: label,
      attrs: { type: 'button', 'aria-label': label },
      on: { click: () => api.mediaCommand(command) },
    },
    icon(name)
  );
}

// ------------------------------------------------------------------ Volume do app tocando

let volume: AppVolume | null = null;
let volumeTimer: number | undefined;

/** Atualiza o controle de volume que estiver na tela (sem redesenhar o painel). */
function paintVolume(): void {
  const wrap = panelEl.querySelector<HTMLElement>('.m-vol');
  if (!wrap) return;
  const range = wrap.querySelector<HTMLInputElement>('input');
  const button = wrap.querySelector<HTMLElement>('button');
  wrap.hidden = volume === null;
  if (!volume || !range || !button) return;
  const percent = volume.muted ? 0 : Math.round(volume.level * 100);
  if (document.activeElement !== range) range.value = String(percent);
  wrap.style.setProperty('--vol', `${percent}%`);
  const source = app.track?.source || 'o app';
  wrap.title = volume.app ? `Volume do ${source}: ${percent}%` : `Volume do sistema: ${percent}%`;
  button.replaceChildren(icon(percent === 0 ? 'volumeOff' : 'volume'));
}

function refreshVolume(): void {
  const source = app.track?.source;
  if (!source) return;
  void api.getVolume(source).then((v) => {
    volume = v;
    paintVolume();
  });
}

function setVolume(change: { level?: number; muted?: boolean }): void {
  const source = app.track?.source;
  if (!source) return;
  if (volume && change.level !== undefined) volume = { ...volume, level: change.level, muted: change.level <= 0 };
  if (volume && change.muted !== undefined) volume = { ...volume, muted: change.muted };
  paintVolume();
  // Arrastando, manda no máximo ~20 vezes por segundo.
  window.clearTimeout(volumeTimer);
  volumeTimer = window.setTimeout(() => {
    void api.setVolume(source, change).then((v) => {
      if (v) volume = v;
      paintVolume();
    });
  }, 50);
}

function volumeControl(): HTMLElement {
  const range = h('input', {
    class: 'm-vol-range',
    attrs: { type: 'range', min: '0', max: '100', step: '1', 'aria-label': 'Volume' },
    on: { input: () => setVolume({ level: Number(range.value) / 100 }) },
  });
  const wrap = h(
    'div',
    {
      class: 'm-vol',
      on: {
        // Rodinha em cima do volume: sobe/desce de 5 em 5.
        wheel: (event) => {
          event.preventDefault();
          event.stopPropagation();
          const current = volume ? (volume.muted ? 0 : volume.level) : 0.5;
          setVolume({ level: Math.min(1, Math.max(0, Math.round((current - Math.sign(event.deltaY) * 0.05) * 100) / 100)) });
        },
      },
    },
    h(
      'button',
      {
        class: 'icon-btn m-vol-btn',
        title: 'Mudo',
        attrs: { type: 'button', 'aria-label': 'Mudo' },
        on: {
          click: () => {
            if (!volume) return;
            const silent = volume.muted || volume.level <= 0;
            setVolume(silent ? { muted: false, level: volume.level > 0 ? volume.level : 0.3 } : { muted: true });
          },
        },
      },
      icon('volume')
    ),
    range
  );
  wrap.hidden = volume === null;
  return wrap;
}

function mediaPanel(): HTMLElement {
  const track = app.track;
  const s = settings();
  const lyricsSettings = s.lyrics ?? { enabled: true, compact: true, expanded: true };
  const options = [
    tabChoice('media', 'art', 'Capa', [['cover', 'Capa grande'], ['vinyl', 'Disco girando'], ['small', 'Só o som']], 'cover'),
    choice('Tocar de', [['any', 'Qualquer app'], ['spotify', 'Só Spotify']], s.mediaSource ?? 'any', (mediaSource) => api.updateSettings({ mediaSource: mediaSource as 'any' | 'spotify' })),
    choice<MediaTheme>('Fundo com música', [['spotify', 'Verde'], ['artwork', 'Capa desfocada'], ['color', 'Cor da capa'], ['black', 'Preto']], s.mediaTheme, (mediaTheme) => api.updateSettings({ mediaTheme })),
    choice('Letra', [[true, 'Ligada'], [false, 'Desligada']], lyricsSettings.enabled, (enabled) => api.updateSettings({ lyrics: { ...lyricsSettings, enabled } })),
    choice('Letra com a ilha fechada', [[true, 'Mostrar'], [false, 'Esconder']], lyricsSettings.compact, (compact) => api.updateSettings({ lyrics: { ...lyricsSettings, compact } })),
  ];
  if (!track) {
    return stage({ tab: 'media', kick: 'Tocando agora', title: 'Música', options, main: [empty('music', 'Nada tocando', 'Dê play no Spotify, YouTube ou outro app para ver aqui.')] });
  }
  const lyrics = lyricsOn() ? lyricsFor(track.key) : null;
  const source = track.source || 'Spotify';
  const { showNext, showPlaylist } = s.spotify;
  const extras = app.spotifyExtras;
  const context = showPlaylist && source === 'Spotify' ? extras?.context : null;
  const next = showNext && source === 'Spotify' ? extras?.next : null;
  const style = option('media', 'art', 'cover');

  return stage({
    tab: 'media',
    kick: context ? `${source} · ${context}` : source,
    title: 'Música',
    options,
    actions: lyricsOn() ? [round('window', 'Abrir a letra num card separado', () => api.toggleLyricsCard())] : [],
    main: [
      h(
        'div',
        { class: `mu ${style}` },
        h(
          'div',
          { class: 'mu-cover' },
          art('m-art'),
          h('div', { class: 'mu-name' }, h('b', { text: track.title, title: track.title }), h('span', { text: track.artist, title: track.artist }))
        ),
        h(
          'div',
          { class: 'mu-play' },
          h('div', { class: 'm-progress' }, h('div', { class: 'm-fill js-fill' })),
          h('div', { class: 'm-times' }, h('span', { class: 'js-position', text: fmt.duration(position()) }), h('span', { text: fmt.duration(track.duration) })),
          h('div', { class: 'm-controls' }, mediaButton('prev', 'Faixa anterior', 'prev'), mediaButton(playing() ? 'pause' : 'play', playing() ? 'Pausar' : 'Tocar', 'toggle', 'primary'), mediaButton('next', 'Próxima faixa', 'next'), volumeControl())
        )
      ),
    ],
    side: [
      h(
        'div',
        { class: 'st-card dark grow mu-lyrics' },
        h('small', { text: 'Letra' }),
        lyrics ? lyricsView(lyrics) : h('p', { text: lyricsOn() ? 'Não achei a letra desta faixa.' : 'A letra está desligada. Ligue na engrenagem.' })
      ),
      next && card('light', 'A seguir', h('b', { text: next.title }), h('span', { text: next.artist })),
      card('lime', track.album && track.album !== track.title ? 'Álbum' : 'Tocando em', h('b', { text: track.album && track.album !== track.title ? track.album : source })),
    ],
  });
}

// Notificações

function notificationIcon(item: NotificationItem, className: string): HTMLElement {
  return item.icon
    ? h('img', { class: className, attrs: { src: item.icon, alt: '' } })
    : h('div', { class: className, text: (item.app[0] ?? '?').toUpperCase() });
}

function notificationsPanel(): HTMLElement {
  const s = settings();
  const list = app.notifications;
  const apps = new Map<string, number>();
  for (const n of list) apps.set(n.app, (apps.get(n.app) ?? 0) + 1);
  const size = option('notifications', 'size', 'normal');
  return stage({
    tab: 'notifications',
    kick: 'Do Windows',
    title: 'Avisos',
    count: list.length,
    options: [
      tabChoice('notifications', 'size', 'Tamanho', [['compact', 'Compacto'], ['normal', 'Normal']], 'normal'),
      choice('Prévia quando chega um aviso', [[true, 'Mostrar'], [false, 'Não mostrar']], s.peek, (peek) => api.updateSettings({ peek })),
      choice('Modo foco', [[true, 'Ligado'], [false, 'Desligado']], focusOn(), (focus) => api.updateSettings({ focus })),
    ],
    actions: list.length ? [pill('Limpar tudo', false, () => api.clearNotifications())] : [],
    main: [
      list.length
        ? h(
            'div',
            { class: `scroll nf ${size}` },
            ...list.map((item) => {
              const open = app.openNotifications.has(item.id);
              return h(
                'div',
                {
                  class: `n-card kind-${item.kind}${open ? ' open' : ''}`,
                  title: open ? 'Clique para recolher' : 'Clique para ver tudo',
                  attrs: { role: 'button', tabindex: '0', 'aria-expanded': String(open) },
                  on: { click: () => toggleNotification(item.id) },
                },
                h('div', { class: 'n-icon-wrap' }, notificationIcon(item, 'n-icon')),
                h(
                  'div',
                  { class: 'n-main' },
                  h('div', { class: 'n-head' }, h('span', { class: 'n-app', text: item.app }), h('span', { class: 'n-time', text: fmt.relative(item.time), attrs: { 'data-time': String(item.time) } })),
                  item.title && h('div', { class: 'n-title', text: item.title }),
                  item.body && h('div', { class: 'n-text', text: item.body }),
                  open &&
                    item.appId === 'ilha-whatsapp' &&
                    h('button', { class: 'ov-chip on n-open', text: 'Abrir conversa', attrs: { type: 'button' }, on: { click: (event) => { event.stopPropagation(); void native('whatsapp_open', { id: item.id }); selectTab('whatsapp'); } } })
                )
              );
            })
          )
        : empty('bell', 'Nenhum aviso', 'Os novos do WhatsApp, Discord e outros apps aparecem aqui.'),
    ],
    side: [
      card('lime', 'Guardados aqui', h('b', { class: 'big', text: String(list.length) })),
      apps.size > 0 && h('div', { class: 'st-card dark grow' }, h('small', { text: 'De onde vieram' }), ...[...apps].sort((a, b) => b[1] - a[1]).map(([name, n]) => h('div', { class: 'st-line' }, h('span', { text: name }), h('b', { text: String(n) })))),
      card('light', 'Modo foco', h('b', { text: focusOn() ? 'Ligado' : 'Desligado' }), h('button', { class: 'st-btn', text: focusOn() ? 'Voltar a avisar' : 'Silenciar avisos', attrs: { type: 'button' }, on: { click: () => api.updateSettings({ focus: !focusOn() }) } })),
    ],
  });
}

// Claude

/**
 * Campo de texto. A ilha não tem o teclado normalmente; ao clicar no campo ela pede o
 * foco, e devolve ao enviar, apertar Esc ou clicar fora.
 */
function textField(options: {
  placeholder: string;
  label: string;
  value: string;
  onInput?: (value: string) => void;
  onSubmit: (value: string) => void;
}): HTMLInputElement {
  const input = h('input', {
    class: 'c-input',
    attrs: { type: 'text', placeholder: options.placeholder, 'aria-label': options.label, spellcheck: 'false' },
    on: {
      pointerdown: () => {
        if (app.keyboard) return;
        app.keyboard = true;
        api.setKeyboard(true);
        window.setTimeout(() => input.focus(), 60);
      },
      input: () => options.onInput?.(input.value),
      keydown: (event) => {
        if (event.key === 'Enter') options.onSubmit(input.value);
        if (event.key === 'Escape') releaseKeyboard();
      },
      // Espera um pouco: um clique em "Enviar"/"Salvar" chega depois do blur.
      blur: () => window.setTimeout(() => {
        if (document.activeElement?.tagName !== 'INPUT') releaseKeyboard();
      }, 200),
    },
  });
  input.value = options.value;
  return input;
}

function releaseKeyboard(): void {
  if (!app.keyboard) return;
  app.keyboard = false;
  api.setKeyboard(false);
  (document.activeElement as HTMLElement | null)?.blur();
  render();
}

function actionButton(label: string, kind: string, run: () => void): HTMLElement {
  return h('button', { class: `btn ${kind}`, text: label, attrs: { type: 'button' }, on: { click: run } });
}

function countdown(expiresAt: number): HTMLElement {
  return h('span', {
    class: 'c-countdown',
    title: 'Depois disso, responda no terminal',
    attrs: { 'data-until': String(expiresAt) },
    text: fmt.remaining(expiresAt),
  });
}

function claudeCard(session: ClaudeSession): HTMLElement {
  const color = sessionColor(session.id);
  const pending = session.pending;
  const open = () => api.openClaudeReader(session.id);

  const card = h(
    'div',
    {
      class: `c-card status-${session.status}${pending ? ' has-pending' : ''}`,
      title: 'Clique para abrir a conversa ao lado',
      attrs: { role: 'button', tabindex: '0' },
      on: {
        click: (event) => {
          if ((event.target as HTMLElement).closest('button')) return;
          open();
        },
        keydown: (event) => {
          if (event.key === 'Enter' && event.target === event.currentTarget) open();
        },
      },
    },
    mascot(session.status, color, 'lg'),
    h(
      'div',
      { class: 'c-main' },
      h(
        'div',
        { class: 'c-top' },
        h('span', { class: 'c-project', text: session.project, title: session.cwd }),
        h('span', { class: 'c-pill', text: CLAUDE_LABEL[session.status] })
      ),
      h('div', { class: 'c-activity', text: session.activity, title: session.activity }),
      // Só um trecho: a resposta inteira abre no card ao lado.
      session.lastMessage && h('div', { class: 'c-message', text: session.lastMessage }),

      pending?.kind === 'permission' &&
        h(
          'div',
          { class: 'c-actions' },
          actionButton('Permitir', 'primary', () => api.respondClaude(session.id, { action: 'allow' })),
          actionButton('Negar', 'danger', () => api.respondClaude(session.id, { action: 'deny' })),
          actionButton('Ver detalhes', 'ghost', open),
          countdown(pending.expiresAt)
        ),

      pending?.kind === 'reply' &&
        h(
          'div',
          { class: 'c-actions' },
          actionButton('Responder', 'primary', open),
          actionButton('Dispensar', 'ghost', () => api.respondClaude(session.id, { action: 'skip' })),
          countdown(pending.expiresAt)
        )
    ),
    h(
      'div',
      { class: 'c-side' },
      h('span', {
        class: 'c-elapsed',
        text: fmt.elapsed(session.startedAt),
        attrs: { 'data-since': String(session.startedAt) },
      }),
      session.status !== 'working' &&
        !pending &&
        h(
          'button',
          {
            class: 'icon-btn',
            title: 'Remover da lista',
            attrs: { type: 'button', 'aria-label': 'Remover da lista' },
            on: { click: () => api.dismissClaude(session.id) },
          },
          icon('x')
        )
    )
  );
  card.style.setProperty('--m-color', color);
  return card;
}

// Etapas do pedido atual (Ler → Editar → Rodar → Pronto), deduzidas da atividade. Guarda a
// mais avançada já vista para a barra não voltar quando o agente lê outro arquivo.
const STEPS = ['Ler', 'Editar', 'Rodar', 'Pronto'];
const stepMemory = new Map<string, { prompt: string; max: number }>();

function claudeStep(session: ClaudeSession): number {
  const a = session.activity;
  const now =
    session.status === 'done' || session.status === 'idle'
      ? 3
      : /^(Editando|Criando)/.test(a)
        ? 1
        : /^\$ /.test(a)
          ? 2
          : 0;
  const memory = stepMemory.get(session.id);
  const max = memory && memory.prompt === session.prompt ? Math.max(memory.max, now) : now;
  stepMemory.set(session.id, { prompt: session.prompt, max: session.status === 'working' ? Math.min(max, 2) : max });
  return session.status === 'working' ? Math.min(max, 2) : max;
}

/** Uma sessão só: visão grande, com olhos, cronômetro, atividade e etapas. */
function claudeHero(session: ClaudeSession): HTMLElement {
  const color = sessionColor(session.id);
  const pending = session.pending;
  const step = claudeStep(session);
  const open = () => api.openClaudeReader(session.id);
  const live = session.status === 'working' || session.status === 'waiting';
  const hero = h(
    'div',
    { class: `ch status-${session.status}` },
    h(
      'div',
      { class: 'ch-side' },
      eyes(`ch-eyes${session.status === 'working' ? ' busy' : session.status === 'waiting' ? ' alert' : ''}`),
      h('div', { class: 'ch-watch', text: fmt.stopwatch(session.startedAt), attrs: live ? { 'data-watch': String(session.startedAt) } : {} }),
      h('div', { class: 'ch-status' }, h('i'), CLAUDE_LABEL[session.status])
    ),
    h(
      'div',
      { class: 'ch-main' },
      h('div', { class: 'ch-title', text: session.prompt || session.project, title: session.prompt }),
      h(
        'div',
        {
          class: 'ch-term',
          title: 'Clique para abrir a conversa ao lado',
          attrs: { role: 'button', tabindex: '0' },
          on: { click: (event) => { if (!(event.target as HTMLElement).closest('button')) open(); } },
        },
        h(
          'div',
          { class: 'ch-term-head' },
          h('span', { text: session.project, title: session.cwd }),
          h('span', { class: 'ch-term-time', text: fmt.elapsed(session.startedAt), attrs: { 'data-since': String(session.startedAt) } })
        ),
        h('div', { class: `ch-line${session.activity.startsWith('$ ') ? ' cmd' : ''}`, text: session.activity }),
        session.lastMessage && h('div', { class: 'ch-msg', text: session.lastMessage })
      ),
      pending?.kind === 'permission'
        ? h(
            'div',
            { class: 'c-actions' },
            actionButton('Permitir', 'primary', () => api.respondClaude(session.id, { action: 'allow' })),
            actionButton('Negar', 'danger', () => api.respondClaude(session.id, { action: 'deny' })),
            actionButton('Ver detalhes', 'ghost', open),
            countdown(pending.expiresAt)
          )
        : pending?.kind === 'reply'
          ? h(
              'div',
              { class: 'c-actions' },
              actionButton('Responder', 'primary', open),
              actionButton('Dispensar', 'ghost', () => api.respondClaude(session.id, { action: 'skip' })),
              countdown(pending.expiresAt)
            )
          : h(
              'div',
              { class: 'ch-steps' },
              ...STEPS.map((label, i) =>
                h('div', { class: `ch-step${i < step || (i === step && i === 3) ? ' done' : i === step ? ' now' : ''}` }, h('i'), h('span', { text: label }))
              )
            )
    )
  );
  hero.style.setProperty('--m-color', color);
  return hero;
}

function openClaudeForm(): void {
  app.claudeForm = true;
  app.claudeError = '';
  app.claudeDir = settings().claudeDefaultDir || app.claudeDir;
  void api.claudeRecentDirs().then((dirs) => {
    app.claudeDirs = dirs;
    if (!app.claudeDir) app.claudeDir = dirs[0] ?? '';
    render();
  });
  render();
}

function startClaudeSession(): void {
  const dir = app.claudeDir;
  if (!dir) {
    app.claudeError = 'Escolha a pasta do projeto.';
    render();
    return;
  }
  void api.claudeNewSession(dir, app.claudePrompt).then((error) => {
    app.claudeError = error;
    if (!error) {
      app.claudeForm = false;
      app.claudePrompt = '';
      releaseKeyboard();
    }
    render();
  });
}

function claudeFormPanel(): HTMLElement {
  const short = (dir: string) => dir.split(/[\\/]/).filter(Boolean).slice(-2).join('/');
  return h(
    'div',
    { class: 'list-panel cn' },
    h(
      'div',
      { class: 'head' },
      h('h3', { text: 'Nova sessão do Claude Code' }),
      h('button', { class: 'link-btn', text: 'Cancelar', attrs: { type: 'button' }, on: { click: () => { app.claudeForm = false; releaseKeyboard(); render(); } } })
    ),
    h(
      'div',
      { class: 'cn-dirs' },
      ...app.claudeDirs.map((dir) =>
        h('button', {
          class: `chip small${dir === app.claudeDir ? ' active' : ''}`,
          text: short(dir),
          title: dir,
          attrs: { type: 'button' },
          on: { click: () => { app.claudeDir = dir; render(); } },
        })
      ),
      h('button', {
        class: 'chip small',
        text: 'Escolher pasta…',
        attrs: { type: 'button' },
        on: {
          click: () =>
            void api.pickFolder().then((dir) => {
              if (dir) app.claudeDir = dir;
              render();
            }),
        },
      })
    ),
    app.claudeDir && h('div', { class: 'cn-dir', text: app.claudeDir }),
    h(
      'div',
      { class: 'c-reply' },
      textField({
        placeholder: 'O que o Claude deve fazer? (opcional)',
        label: 'Pedido para o Claude',
        value: app.claudePrompt,
        onInput: (value) => (app.claudePrompt = value),
        onSubmit: startClaudeSession,
      }),
      actionButton('Abrir', 'primary', startClaudeSession)
    ),
    app.claudeError && h('div', { class: 'cn-error', text: app.claudeError })
  );
}

function claudePanel(): HTMLElement {
  const all = app.claude;
  const count = (status: ClaudeStatus) => all.filter((s) => s.status === status).length;
  const wait = settings().claudeReplyWait;
  return stage({
    tab: 'claude',
    kick: 'Claude Code',
    title: 'Agentes',
    count: all.length,
    options: [
      choice('Esperar sua resposta pela ilha', [[0, 'Não'], [30, '30 s'], [120, '2 min'], [300, '5 min'], [600, '10 min']], wait, (claudeReplyWait) => api.updateSettings({ claudeReplyWait })),
      choice('Claude Code', [[true, 'Conectado'], [false, 'Desconectado']], app.claudeHooks, (on) => on !== app.claudeHooks && api.connectClaude(on)),
    ],
    actions: app.claudeForm ? [] : [pill('+ Nova sessão', true, openClaudeForm)],
    main: [claudeContent()],
    side: [
      card('lime', 'Trabalhando', h('b', { class: 'big', text: String(count('working')) })),
      card('light', 'Esperando você', h('b', { class: 'big', text: String(all.filter((s) => s.pending || s.status === 'waiting').length) })),
      card('dark grow', 'Concluídos', h('b', { class: 'big', text: String(count('done')) }), h('span', { text: app.claudeHooks ? 'Dá para responder por aqui quando um agente parar.' : 'Conecte ao Claude Code na engrenagem para responder por aqui.' })),
    ],
  });
}

function claudeContent(): HTMLElement {
  if (app.claudeForm) return claudeFormPanel();
  if (!app.claude.length) {
    return h(
      'div',
      { class: 'empty' },
      mascot('idle', '#d97757', 'xl'),
      h('strong', { text: 'Nenhum agente ativo' }),
      app.claudeHooks
        ? h('span', { text: 'Sessões novas do Claude Code aparecem aqui.' })
        : h(
            'span',
            {},
            'Conecte ao Claude Code para acompanhar e responder seus agentes por aqui. ',
            h('button', {
              class: 'link-btn',
              text: 'Conectar',
              attrs: { type: 'button' },
              on: { click: () => api.connectClaude(true) },
            })
          )
    );
  }
  if (app.claude.length === 1 && app.claudeHooks) {
    const [only] = app.claude;
    return h(
      'div',
      { class: 'list-panel' },
      claudeHero(only),
      only.status !== 'working' &&
        !only.pending &&
        h('button', { class: 'link-btn', text: 'Remover', attrs: { type: 'button' }, on: { click: () => api.dismissClaude(only.id) } })
    );
  }
  return h(
    'div',
    { class: 'list-panel' },
    h(
      'div',
      { class: 'scroll' },
      !app.claudeHooks &&
        h(
          'div',
          { class: 'c-hint' },
          'Sessões detectadas no computador. Para ver as respostas e responder por aqui, ',
          h('button', {
            class: 'link-btn',
            text: 'conecte ao Claude Code',
            attrs: { type: 'button' },
            on: { click: () => api.connectClaude(true) },
          })
        ),
      ...app.claude.map(claudeCard)
    )
  );
}

// Área de transferência

function copyItem(id: string): void {
  api.copyClipboard(id);
  app.copiedId = id;
  window.clearTimeout(copiedTimer);
  copiedTimer = window.setTimeout(() => {
    app.copiedId = null;
    render();
  }, COPIED_MS);
  render();
}

let clipKind: 'all' | 'text' | 'image' = 'all';

function clipboardPanel(): HTMLElement {
  const all = app.clipboard;
  const images = all.filter((c) => c.kind === 'image').length;
  const shown = all.filter((c) => clipKind === 'all' || (clipKind === 'image') === (c.kind === 'image'));
  const filter = (kind: typeof clipKind, text: string, n: number) =>
    h('button', { class: `st-line${clipKind === kind ? ' on' : ''}`, attrs: { type: 'button', 'aria-pressed': String(clipKind === kind) }, on: { click: () => { clipKind = kind; lastPanelKey = ''; render(); } } }, h('span', { text }), h('b', { text: String(n) }));
  return stage({
    tab: 'clipboard',
    kick: 'Área de transferência',
    title: 'Cópias',
    count: all.length,
    options: [tabChoice('clipboard', 'cols', 'Colunas', [[2, '2'], [3, '3'], [4, '4']], 3)],
    actions: all.length ? [pill('Limpar tudo', false, () => api.clearClipboard())] : [],
    main: [
      shown.length
        ? h(
      'div',
      { class: `cb-grid cols-${option('clipboard', 'cols', 3)}` },
      ...shown.map((item) =>
        h(
          'div',
          {
            class: `cb-tile ${item.kind}`,
            title: 'Clique para copiar',
            attrs: { role: 'button', tabindex: '0' },
            on: {
              click: () => copyItem(item.id),
              keydown: (event) => {
                if (event.key === 'Enter' || event.key === ' ') copyItem(item.id);
              },
            },
          },
          item.kind === 'image'
            ? h('img', { class: 'cb-img', attrs: { src: item.preview ?? '', alt: '' } })
            : h('div', { class: 'cb-text', text: item.text ?? '' }),
          item.kind === 'image' && h('span', { class: 'cb-meta', text: `${item.width}×${item.height}` }),
          h(
            'button',
            {
              class: 'cb-remove',
              title: 'Remover',
              attrs: { type: 'button', 'aria-label': 'Remover' },
              on: {
                click: (event) => {
                  event.stopPropagation();
                  api.removeClipboard(item.id);
                },
              },
            },
            icon('x')
          ),
          app.copiedId === item.id && h('div', { class: 'cb-copied' }, icon('check'), 'Copiado')
        )
      )
    )
        : empty('clipboard', 'Nada copiado ainda', 'Textos e imagens que você copiar aparecem aqui. Clique para copiar de novo.'),
    ],
    side: [
      card('lime', 'Para colar de novo', h('b', { text: 'Clique na cópia' }), h('span', { text: 'Depois é só usar Ctrl + V.' })),
      h('div', { class: 'st-card dark grow' }, h('small', { text: 'Mostrar' }), filter('all', 'Tudo', all.length), filter('text', 'Textos', all.length - images), filter('image', 'Imagens', images)),
    ],
  });
}

// Relógio

function messageContext(now = new Date()): MessageContext {
  return {
    name: app.userName,
    now,
    waiting: claudeWith('waiting').length,
    working: claudeWith('working').length,
    artist: hasMedia() && playing() ? (app.track?.artist ?? null) : null,
  };
}

function clockPanel(): HTMLElement {
  const ctx = messageContext();
  const size = option('clock', 'size', 'big');
  return stage({
    tab: 'clock',
    kick: fmt.longDate(),
    title: 'Relógio',
    options: [
      tabChoice('clock', 'size', 'Tamanho', [['small', 'Pequeno'], ['big', 'Grande'], ['huge', 'Gigante']], 'big'),
      tabChoice('clock', 'place', 'Posição', [['left', 'Esquerda'], ['center', 'Centro']], 'center'),
      tabChoice('clock', 'seconds', 'Segundos', [[true, 'Mostrar'], [false, 'Esconder']], true),
      tabChoice('clock', 'words', 'Frase', [[true, 'Mostrar'], [false, 'Esconder']], true),
    ],
    main: [
      h(
        'div',
        { class: `clock ${size} ${option('clock', 'place', 'center')}` },
        h('div', { class: 'k-greet js-greeting', text: clockGreeting(ctx) }),
        h('div', { class: 'k-time' }, h('span', { class: 'js-time', text: fmt.clockTime() }), option('clock', 'seconds', true) && h('span', { class: 'k-sec js-seconds', text: fmt.seconds() })),
        h('div', { class: 'k-date js-longdate', text: fmt.longDate() }),
        option('clock', 'words', true) && h('div', { class: 'k-message js-message', text: clockMessage(ctx) })
      ),
    ],
  });
}

// Configurações

function segmented<T extends string>(options: [T, string][], current: T, pick: (value: T) => void): HTMLElement {
  return h(
    'div',
    { class: 'seg', attrs: { role: 'radiogroup' } },
    ...options.map(([value, label]) =>
      h('button', {
        class: value === current ? 'active' : '',
        text: label,
        attrs: { type: 'button', role: 'radio', 'aria-checked': String(value === current) },
        on: { click: () => pick(value) },
      })
    )
  );
}

function toggle(on: boolean, change: (value: boolean) => void): HTMLElement {
  return h(
    'button',
    {
      class: 'switch',
      attrs: { type: 'button', role: 'switch', 'aria-checked': String(on) },
      on: { click: () => change(!on) },
    },
    h('span', { class: 'knob' })
  );
}

function row(label: string, control: HTMLElement): HTMLElement {
  return h('div', { class: 's-row' }, h('span', { class: 's-label', text: label }), control);
}

const SPOTIFY_REDIRECT = 'http://127.0.0.1:47824/callback';
let clientIdDraft = '';

const SPOTIFY_STATUS: Record<SpotifyConnection, string> = {
  'no-client-id': '',
  disconnected: 'Não conectado',
  connecting: 'Autorize no navegador…',
  connected: 'Conectado',
  error: 'Falhou. Tente de novo.',
};

/** Fila e playlist precisam da Web API do Spotify (login com o seu app de desenvolvedor). */
function spotifyRows(s: Settings): HTMLElement[] {
  const update = (patch: SettingsPatch) => api.updateSettings(patch);

  if (!s.spotify.clientId) {
    const save = () => {
      const id = clientIdDraft.trim();
      if (!/^[0-9a-f]{32}$/i.test(id)) return;
      clientIdDraft = '';
      releaseKeyboard();
      update({ spotify: { clientId: id } });
    };
    return [
      h(
        'div',
        { class: 's-block' },
        h('div', { class: 's-label', text: 'Fila e playlist do Spotify' }),
        h(
          'ol',
          { class: 's-steps' },
          h(
            'li',
            {},
            'Crie um app no ',
            h('button', {
              class: 'link-btn inline',
              text: 'painel de desenvolvedor do Spotify',
              attrs: { type: 'button' },
              on: { click: () => api.openExternal('spotify-dashboard') },
            })
          ),
          h('li', {}, 'Em Redirect URIs, adicione ', h('code', { text: SPOTIFY_REDIRECT })),
          h('li', { text: 'Marque "Web API", salve e cole o Client ID aqui:' })
        ),
        h(
          'div',
          { class: 'c-reply' },
          textField({
            placeholder: 'Client ID (32 caracteres)',
            label: 'Client ID do Spotify',
            value: clientIdDraft,
            onInput: (value) => (clientIdDraft = value),
            onSubmit: save,
          }),
          actionButton('Salvar', 'primary', save)
        )
      ),
    ];
  }

  const connected = app.spotifyConnection === 'connected';
  const id = s.spotify.clientId;
  const help = !connected
    ? h(
        'div',
        { class: 's-block s-help' },
        h(
          'div',
          { class: 's-help-line' },
          'App em uso: Client ID ',
          h('code', { text: `${id.slice(0, 4)}…${id.slice(-4)}` }),
          ' — confira se é o mesmo app que você editou no painel.'
        ),
        h(
          'div',
          { class: 's-help-line' },
          'Redirect URI (tem que ser exatamente este): ',
          h('code', { text: SPOTIFY_REDIRECT }),
          h('button', {
            class: 'link-btn inline',
            text: 'Copiar',
            attrs: { type: 'button' },
            on: {
              click: (event) => {
                api.copyText(SPOTIFY_REDIRECT);
                (event.currentTarget as HTMLElement).textContent = 'Copiado!';
              },
            },
          })
        ),
        app.spotifyConnection === 'error' &&
          h('div', {
            class: 's-help-line warn',
            text: 'No painel: Settings → Edit → cole em Redirect URIs → Add → Save (no fim da página). Depois clique em Conectar de novo.',
          })
      )
    : null;

  return [
    help as HTMLElement,
    row(
      `Conta do Spotify${SPOTIFY_STATUS[app.spotifyConnection] ? ` · ${SPOTIFY_STATUS[app.spotifyConnection]}` : ''}`,
      h(
        'div',
        { class: 's-actions' },
        actionButton(connected ? 'Desconectar' : 'Conectar', connected ? 'ghost' : 'primary', () =>
          connected ? api.disconnectSpotify() : api.connectSpotify()
        ),
        h('button', {
          class: 'link-btn',
          text: 'Trocar app',
          title: 'Usar outro Client ID',
          attrs: { type: 'button' },
          on: { click: () => update({ spotify: { clientId: '' } }) },
        })
      )
    ),
    row('Mostrar próxima da fila', toggle(s.spotify.showNext, (showNext) => update({ spotify: { showNext } }))),
    row('Mostrar playlist tocando', toggle(s.spotify.showPlaylist, (showPlaylist) => update({ spotify: { showPlaylist } }))),
  ].filter(Boolean);
}

/** Seção das configurações: título com ícone e as linhas dela. */
function section(id: string, iconName: IconName, title: string, ...rows: Child[]): HTMLElement {
  return h(
    'section',
    { class: 's-section', attrs: { id: `s-${id}` } },
    h('div', { class: 's-section-title' }, h('i', {}, icon(iconName)), h('b', { text: title })),
    h('div', { class: 's-section-body' }, ...rows)
  );
}

const SETTINGS_SECTIONS: [string, string, IconName][] = [
  ['geral', 'Geral', 'settings'],
  ['musica', 'Música', 'music'],
  ['claude', 'Claude', 'spark'],
  ['avisos', 'Avisos e foco', 'bell'],
  ['produtividade', 'Produtividade', 'calendar'],
  ['dispositivos', 'Dispositivos', 'headphones'],
];

/** "CommandOrControl+Shift+Space" -> "Ctrl + Shift + Espaço" */
function shortcutLabel(accelerator: string): string {
  const names: Record<string, string> = { CommandOrControl: 'Ctrl', Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Space: 'Espaço', Super: 'Win' };
  return accelerator ? accelerator.split('+').map((part) => names[part] ?? part).join(' + ') : 'Desligado';
}

let recordingShortcut = false;

/** Grava um atalho novo: a próxima combinação com Ctrl/Alt + tecla. Esc cancela. */
function recordShortcut(): void {
  recordingShortcut = true;
  app.keyboard = true;
  api.setKeyboard(true);
  lastPanelKey = '';
  render();
  const finish = (accelerator: string) => {
    window.removeEventListener('keydown', onKey, true);
    recordingShortcut = false;
    releaseKeyboard();
    if (accelerator) api.updateSettings({ shortcut: accelerator });
    lastPanelKey = '';
    render();
  };
  const onKey = (event: KeyboardEvent) => {
    event.preventDefault();
    if (event.key === 'Escape') return finish('');
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
    if (!event.ctrlKey && !event.altKey && !event.metaKey) return;
    const key = event.code === 'Space' ? 'Space' : event.code.replace(/^Key|^Digit/, '');
    const parts = [event.ctrlKey && 'CommandOrControl', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean);
    finish(parts.join('+'));
  };
  window.addEventListener('keydown', onKey, true);
}

async function runUpdateCheck(manual: boolean): Promise<void> {
  app.update = 'checking';
  render();
  try {
    const found = await checkUpdate();
    if (!found) {
      app.update = 'none';
    } else {
      app.update = 'available';
      app.updateVersion = found.version;
      render();
      if (manual || settings().updates?.auto !== false) {
        app.update = 'installing';
        render();
        await found.downloadAndInstall();
        await relaunch();
      }
    }
  } catch (error) {
    // Sem repositório de versões configurado ainda, ou sem internet.
    console.warn('[atualização]', error);
    const text = String(error).toLowerCase();
    app.update = text.includes('endpoint') || text.includes('pubkey') || text.includes('not active') ? 'off' : 'error';
  }
  render();
}

const UPDATE_LABEL: Record<typeof app.update, string> = {
  '': '',
  checking: 'Verificando…',
  none: 'Você está na versão mais recente.',
  available: 'Nova versão disponível.',
  installing: 'Instalando a nova versão…',
  error: 'Não consegui verificar agora.',
  off: 'Desligadas: o repositório é privado. Instale a versão nova por cima.',
};

/** Personalizar: ordem e visibilidade das abas. */
/** Ordem e quais abas aparecem. */
function tabsEditor(): HTMLElement {
  const order = orderedTabs();
  const hidden = settings().ui?.hiddenTabs ?? [];
  const move = (index: number, delta: number) => {
    const next = [...order];
    const [item] = next.splice(index, 1);
    next.splice(Math.max(0, Math.min(next.length, index + delta)), 0, item);
    setUi({ tabOrder: next });
  };
  const el = h(
    'div',
    { class: 'lk-tabs' },
    ...order.map((id, index) => {
      const meta = TABS.find((t) => t.id === id) as (typeof TABS)[number];
      const visible = id === 'settings' || !hidden.includes(id);
      return h(
        'div',
        { class: `lk-tab${visible ? '' : ' off'}` },
        h('button', { class: 'lk-name', title: id === 'settings' ? 'Sempre visível' : visible ? 'Esconder' : 'Mostrar', attrs: { type: 'button', 'aria-pressed': String(visible) }, on: { click: () => id !== 'settings' && setUi({ hiddenTabs: visible ? [...hidden, id] : hidden.filter((t) => t !== id) }) } }, icon(meta.icon), h('span', { text: meta.label })),
        h('button', { class: 'lk-move', title: 'Mais para a esquerda', attrs: { type: 'button', 'aria-label': `${meta.label}: para a esquerda` }, on: { click: () => move(index, -1) } }, icon('back')),
        h('button', { class: 'lk-move', title: 'Mais para a direita', attrs: { type: 'button', 'aria-label': `${meta.label}: para a direita` }, on: { click: () => move(index, 1) } }, icon('forward'))
      );
    })
  );
  sortable({ items: [...el.children] as HTMLElement[], done: (next) => setUi({ tabOrder: next.map((i) => order[i]) }) });
  return el;
}

function setUi(patch: Partial<NonNullable<Settings['ui']>>): void {
  api.updateSettings({ ui: { scale: 1, topOffset: 0, tabOrder: [], hiddenTabs: [], ...settings().ui, ...patch } });
}

/** Cartões com uma miniatura desenhada em CSS. */
function samples<T extends string>(kind: string, options: [T, string, string][], now: T, pick: (value: T) => void): HTMLElement {
  return h(
    'div',
    { class: `lk-samples ${kind}` },
    ...options.map(([id, name, detail]) =>
      h('button', { class: `lk-sample${id === now ? ' on' : ''}`, attrs: { type: 'button', 'aria-pressed': String(id === now) }, on: { click: () => { pick(id); render(); } } }, h('i', { class: `lk-pic v-${id}` }, h('u'), h('u'), h('u'), h('u')), h('b', { text: name }), h('small', { text: detail }))
    )
  );
}

// ------------------------------------------------------------------ Modos

let modeMenu = false;
/** Formulário aberto em Aparência; id vazio = modo novo. */
let modeForm: { id: string; name: string; icon: IconName; sure: boolean } | null = null;

function turnMode(id: string): void {
  modeMenu = false;
  modeForm = null;
  switchMode(id);
  render();
}

/** Botão do topo: mostra o modo ligado e abre a lista. */
function modeButton(): HTMLElement | null {
  const now = activeMode();
  if (!now) return null;
  const item = (m: Mode) =>
    h('button', { class: m.id === now.id ? 'on' : '', attrs: { type: 'button', role: 'menuitemradio', 'aria-checked': String(m.id === now.id) }, on: { click: () => turnMode(m.id) } }, icon(m.icon), h('span', { text: m.name }));
  return h(
    'div',
    { class: 'mode' },
    h(
      'button',
      {
        class: `icon-btn${modeMenu ? ' active' : ''}`,
        title: `Modo: ${now.name}`,
        attrs: { type: 'button', 'aria-label': `Modo: ${now.name}. Trocar`, 'aria-haspopup': 'menu', 'aria-expanded': String(modeMenu) },
        on: { click: () => { modeMenu = !modeMenu; render(); } },
      },
      icon(now.icon)
    ),
    modeMenu &&
      h(
        'div',
        { class: 'mode-menu', attrs: { role: 'menu' } },
        ...modes().map(item),
        h('button', { class: 'edit', attrs: { type: 'button', role: 'menuitem' }, on: { click: () => { modeMenu = false; selectTab('look'); } } }, icon('pencil'), h('span', { text: 'Criar e editar' }))
      )
  );
}

function modesEditor(): HTMLElement {
  const now = activeMode();
  const form = modeForm;
  const open = (next: typeof modeForm) => () => {
    releaseKeyboard();
    modeForm = next;
    render();
  };
  const save = () => {
    if (!form) return;
    if (!form.name.trim()) return;
    if (form.id) editMode(form.id, form);
    else addMode(form.name, form.icon);
    open(null)();
  };
  const input = form && textField({ placeholder: 'Nome do modo', label: 'Nome do modo', value: form.name, onInput: (name) => { form.name = name; }, onSubmit: save });
  input?.setAttribute('maxlength', String(MAX_NAME));
  return h(
    'div',
    { class: 'md' },
    h('p', { text: 'Cada modo guarda as abas, as cores, os fundos, o Início e o anel do mouse. O que você mudar agora fica no modo ligado.' }),
    h(
      'div',
      { class: 'md-list' },
      ...modes().map((m) =>
        h(
          'div',
          { class: `md-item${m.id === now?.id ? ' on' : ''}` },
          h('button', { class: 'md-pick', attrs: { type: 'button', 'aria-pressed': String(m.id === now?.id) }, on: { click: () => turnMode(m.id) } }, icon(m.icon), h('b', { text: m.name })),
          h('button', { class: 'md-edit', title: `Editar ${m.name}`, attrs: { type: 'button', 'aria-label': `Editar ${m.name}` }, on: { click: open(form?.id === m.id ? null : { id: m.id, name: m.name, icon: m.icon, sure: false }) } }, icon('pencil'))
        )
      ),
      modes().length < MAX_MODES && h('button', { class: 'md-new', attrs: { type: 'button' }, on: { click: open(form?.id === '' ? null : { id: '', name: '', icon: 'flame', sure: false }) } }, icon('plus'), 'Novo modo')
    ),
    form &&
      h(
        'div',
        { class: 'md-form' },
        input,
        h('div', { class: 'md-icons', attrs: { role: 'group', 'aria-label': 'Ícone' } }, ...MODE_ICONS.map((name) => h('button', { class: form.icon === name ? 'on' : '', attrs: { type: 'button', 'aria-label': `Ícone ${name}`, 'aria-pressed': String(form.icon === name) }, on: { click: open({ ...form, icon: name }) } }, icon(name)))),
        h('button', { class: 'ov-chip on', text: form.id ? 'Salvar' : 'Criar com o que está na tela', attrs: { type: 'button' }, on: { click: save } }),
        form.id && modes().length > 1 && h('button', { class: 'ov-chip', text: form.sure ? 'Excluir mesmo?' : 'Excluir', attrs: { type: 'button' }, on: { click: () => { if (!form.sure) return open({ ...form, sure: true })(); removeMode(form.id); open(null)(); } } })
      )
  );
}

function lookPanel(): HTMLElement {
  const l = look();
  const s = settings();
  const ui = s.ui ?? { scale: 1, topOffset: 0 };
  const change = (patch: Parameters<typeof setLook>[0]) => {
    setLook(patch);
    render();
  };
  const group = (title: string, ...children: Child[]) => h('section', { class: 'lk-group' }, h('h3', { text: title }), ...children);
  return stage({
    tab: 'look',
    kick: 'Personalizar',
    title: 'Aparência',
    main: [
      h(
        'div',
        { class: 'scroll lk' },
        group('Modos', modesEditor()),
        group(
          'Cor de destaque',
          h('div', { class: 'lk-colors' }, ...ACCENTS.map((color) => h('button', { class: accent() === color ? 'on' : '', css: { '--c': color }, attrs: { type: 'button', 'aria-label': `Cor ${color}`, 'aria-pressed': String(accent() === color) }, on: { click: () => { set('accent', color); render(); } } })))
        ),
        group('Barra de abas', samples('bar', [['glass', 'Vidro', 'Discreta'], ['light', 'Clara', 'Aba aberta em preto'], ['accent', 'Colorida', 'Na cor de destaque'], ['dark', 'Preta', 'Contorno colorido']], l.bar, (bar) => setLook({ bar }))),
        group('Fundo da ilha', samples('back', [['aurora', 'Aurora', 'Cor em cima, laranja embaixo'], ['night', 'Noite', 'Preto quase puro'], ['graphite', 'Grafite', 'Cinza neutro'], ['accent', 'Na sua cor', 'Banho da cor de destaque']], l.back, (back) => setLook({ back }))),
        group('Ilha fechada', samples('closed', [['black', 'Preta', 'Como o notch do Mac'], ['glass', 'Grafite', 'Mais clara'], ['accent', 'Colorida', 'Toda na cor de destaque'], ['neon', 'Neon', 'Contorno aceso']], l.closed, (closed) => setLook({ closed }))),
        group('Abas: ordem e quais aparecem', tabsEditor())
      ),
    ],
    side: [
      h(
        'div',
        { class: 'st-card dark grow lk-more' },
        choice('Cartões', [['mixed', 'Misturados'], ['dark', 'Escuros'], ['glass', 'Vidro']], l.cards, (cards) => change({ cards: cards as typeof l.cards })),
        choice('Cantos', [['round', 'Redondos'], ['soft', 'Suaves']], l.corners, (corners) => change({ corners: corners as typeof l.corners })),
        choice('Nomes nas abas', [[false, 'Só na aberta'], [true, 'Em todas']], l.names, (names) => change({ names })),
        choice('Animações passivas', [[true, 'Ligadas'], [false, 'Desligadas']], l.motion, (motion) => change({ motion })),
        choice<CompactMode>('Fechada mostra', [['auto', 'Automático'], ['clock', 'Relógio'], ['media', 'Música'], ['claude', 'Claude']], s.compactMode, (compactMode) => api.updateSettings({ compactMode })),
        choice('Tamanho', [[0.9, 'Pequena'], [1, 'Normal'], [1.1, 'Grande'], [1.2, 'Maior']], ui.scale, (scale) => setUi({ scale })),
        choice('Distância do topo', [[0, 'Colada'], [4, '4 px'], [8, '8 px'], [14, '14 px']], ui.topOffset, (topOffset) => setUi({ topOffset }))
      ),
      h('button', { class: 'st-btn wide', text: 'Voltar tudo ao padrão', attrs: { type: 'button' }, on: { click: () => change({ bar: 'glass', names: false, back: 'aurora', cards: 'mixed', corners: 'round', closed: 'black', motion: true }) } }),
    ],
  });
}

function settingsPanel(): HTMLElement {
  const s = settings();
  const update = (patch: SettingsPatch) => api.updateSettings(patch);
  const lyrics = s.lyrics ?? { enabled: true, compact: true, expanded: true };

  const monitorOptions: [string, string][] = [
    ['primary', 'Principal'],
    ['cursor', 'Seguir o mouse'],
    ...app.monitors.map((m): [string, string] => [m.name, m.label.replace(/^Monitor /, 'Tela ')]),
  ];

  const scroller = h(
    'div',
    { class: 'settings' },
    section(
      'geral',
      'settings',
      'Geral',
      row(
        app.isPackaged ? 'Iniciar com o Windows' : 'Iniciar com o Windows (só no app instalado)',
        toggle(s.launchAtLogin, (launchAtLogin) => update({ launchAtLogin }))
      ),
      row(
        app.shortcutOk ? 'Atalho para abrir a ilha' : 'Atalho em uso por outro programa: grave outro',
        h(
          'div',
          { class: 's-actions' },
          h('code', { class: `kbd${app.shortcutOk ? '' : ' warn'}`, text: recordingShortcut ? 'Pressione as teclas…' : shortcutLabel(s.shortcut ?? '') }),
          actionButton(recordingShortcut ? 'Esc cancela' : 'Gravar', 'ghost', () => {
            if (!recordingShortcut) recordShortcut();
          })
        )
      ),
      // Só aparece com mais de um monitor.
      app.monitors.length > 1 &&
        row('Monitor da ilha', segmented<string>(monitorOptions, s.monitor ?? 'primary', (monitor) => update({ monitor }))),
      row(
        'Ao abrir a ilha, mostrar',
        segmented<string>([['home', 'Sempre o Início'], ['last', 'Onde eu parei']], look().start, (start) => {
          setLook({ start: start as 'home' | 'last' });
          render();
        })
      ),
      row('Trocar de aba rolando', toggle(s.tabScroll, (tabScroll) => update({ tabScroll }))),
      row('Reservar espaço no topo', toggle(s.docked, (docked) => update({ docked }))),
      row(
        `Atualizações${app.appVersion ? ` · versão ${app.appVersion}` : ''}`,
        h(
          'div',
          { class: 's-actions' },
          h('span', { class: 'r-hint', text: UPDATE_LABEL[app.update] }),
          actionButton('Verificar', 'ghost', () => void runUpdateCheck(true))
        )
      ),
    ),
    section(
      'musica',
      'music',
      'Música',
      row('Mostrar música', toggle(s.modules.media, (media) => update({ modules: { media } }))),
      s.modules.media &&
        row(
          'Tocar de',
          segmented<string>(
            [
              ['any', 'Qualquer app'],
              ['spotify', 'Só Spotify'],
            ],
            s.mediaSource ?? 'any',
            (mediaSource) => update({ mediaSource: mediaSource as 'any' | 'spotify' })
          )
        ),
      s.modules.media &&
        row(
          'Fundo com música',
          segmented<MediaTheme>(
            [
              ['spotify', 'Spotify'],
              ['artwork', 'Capa com blur'],
              ['color', 'Cor da capa'],
              ['black', 'Preto'],
            ],
            s.mediaTheme,
            (mediaTheme) => update({ mediaTheme })
          )
        ),
      s.modules.media && row('Letra da música (LRCLIB)', toggle(lyrics.enabled, (enabled) => update({ lyrics: { ...lyrics, enabled } }))),
      s.modules.media && lyrics.enabled && row('Letra na ilha fechada', toggle(lyrics.compact, (compact) => update({ lyrics: { ...lyrics, compact } }))),
      s.modules.media && lyrics.enabled && row('Letra na ilha aberta', toggle(lyrics.expanded, (expanded) => update({ lyrics: { ...lyrics, expanded } }))),
      ...(s.modules.media ? spotifyRows(s) : [])
    ),
    section(
      'claude',
      'spark',
      'Claude',
      row('Agentes do Claude', toggle(s.modules.claude, (claude) => update({ modules: { claude } }))),
      s.modules.claude &&
        row(
          app.claudeHooks ? 'Claude Code conectado' : 'Conectar ao Claude Code',
          h('button', {
            class: 'link-btn',
            text: app.claudeHooks ? 'Desconectar' : 'Conectar',
            title: 'Adiciona os hooks da ilha em ~/.claude/settings.json (com backup)',
            attrs: { type: 'button' },
            on: { click: () => api.connectClaude(!app.claudeHooks) },
          })
        ),
      s.modules.claude &&
        row(
          'Esperar sua resposta pela ilha',
          segmented<string>(
            [
              ['0', 'Não'],
              ['30', '30 s'],
              ['120', '2 min'],
              ['300', '5 min'],
              ['600', '10 min'],
            ],
            String(s.claudeReplyWait),
            (value) => update({ claudeReplyWait: Number(value) })
          )
        )
    ),
    section(
      'avisos',
      'bell',
      'Avisos e foco',
      row('Modo foco (sem prévias nem som)', toggle(focusOn(), (focus) => update({ focus }))),
      row('Prévia quando algo acontece', toggle(s.peek, (peek) => update({ peek }))),
      row('Notificações do Windows', toggle(s.modules.notifications, (notifications) => update({ modules: { notifications } }))),
      row('Avisos do WhatsApp da ilha', toggle(s.whatsappNotify !== false, (whatsappNotify) => update({ whatsappNotify })))
    ),
    section(
      'produtividade',
      'calendar',
      'Produtividade',
      row('Notas', toggle(s.modules.notes !== false, (notes) => update({ modules: { notes } }))),
      row('Agenda (link iCal)', toggle(s.modules.calendar, (calendar) => update({ modules: { calendar } }))),
      row('GitHub', toggle(s.modules.github, (github) => update({ modules: { github } }))),
      row('Área de transferência', toggle(s.modules.clipboard, (clipboard) => update({ modules: { clipboard } }))),
      row('Prateleira de arquivos', toggle(s.modules.shelf, (shelf) => update({ modules: { shelf } }))),
      row('Downloads', toggle(s.modules.downloads !== false, (downloads) => update({ modules: { downloads } })))
    ),
    section(
      'dispositivos',
      'headphones',
      'Dispositivos',
      row('Fones e aparelhos Bluetooth', toggle(s.modules.devices, (devices) => update({ modules: { devices } }))),
      row('Microfone e câmera em uso', toggle(s.modules.privacy !== false, (privacy) => update({ modules: { privacy } })))
    )
  );

  const on = Object.values(s.modules).filter(Boolean).length;
  return stage({
    tab: 'settings',
    kick: `Orla${app.appVersion ? ` ${app.appVersion}` : ''}`,
    title: 'Configurações',
    main: [scroller],
    side: [
      h(
        'nav',
        { class: 'st-card dark grow s-index', attrs: { 'aria-label': 'Seções' } },
        h('small', { text: 'Ir para' }),
        ...SETTINGS_SECTIONS.map(([id, label, name]) =>
          h(
            'button',
            {
              class: 'st-line',
              attrs: { type: 'button' },
              on: {
                // Rola só a lista (scrollIntoView rolaria também as camadas da ilha).
                click: () => {
                  const target = scroller.querySelector<HTMLElement>(`#s-${id}`);
                  if (target) scroller.scrollTo({ top: target.offsetTop - scroller.offsetTop, behavior: 'smooth' });
                },
              },
            },
            icon(name),
            h('span', { text: label })
          )
        )
      ),
      card('lime', 'Cores, abas e fundos', h('b', { text: 'Aparência' }), h('button', { class: 'st-btn', text: 'Personalizar', attrs: { type: 'button' }, on: { click: () => selectTab('look') } })),
      card('light', 'Recursos ligados', h('b', { class: 'big', text: `${on}` }, h('em', { text: `/${Object.keys(s.modules).length}` }))),
    ],
  });
}

// ------------------------------------------------------------------ Barra rápida (atalho global)

const QUICK_HINTS: [string, string][] = [
  ['timer 25', 'inicia um timer'],
  ['foco', 'liga/desliga o modo foco'],
  ['claude <pedido>', 'abre uma sessão nova do Claude'],
  ['notas, agenda, música…', 'abre a aba'],
];

function closeQuick(): void {
  app.quick = false;
  app.quickText = '';
  releaseKeyboard();
  if (app.state.pinned) api.togglePin();
  render();
}

/** Comandos rápidos digitados depois do atalho global. */
function runQuick(text: string): void {
  const raw = text.trim();
  const lower = raw.toLowerCase();
  if (!raw) return closeQuick();

  const timer = /^timer\s*(\d+(?:[.,]\d+)?)$|^(\d+(?:[.,]\d+)?)\s*min$/.exec(lower);
  if (timer) {
    startTimerMinutes(Number((timer[1] ?? timer[2]).replace(',', '.')));
    app.tab = 'timer';
    return closeQuick();
  }
  if (lower === 'foco') {
    api.updateSettings({ focus: !focusOn() });
    return closeQuick();
  }
  const claude = /^claude\s+(.+)$/i.exec(raw);
  if (claude) {
    const dir = settings().claudeDefaultDir || app.claudeDirs[0] || '';
    if (dir) {
      void api.claudeNewSession(dir, claude[1]);
      return closeQuick();
    }
    app.quick = false;
    app.claudePrompt = claude[1];
    app.tab = 'claude';
    releaseKeyboard();
    openClaudeForm();
    return;
  }
  const tab = TABS.find((t) => t.label.toLowerCase().startsWith(lower) || t.id === lower);
  if (tab) {
    app.tab = tab.id;
    app.quick = false;
    releaseKeyboard();
    render();
    return;
  }
  // Qualquer outro texto vira uma nota nova.
  quickNote(raw);
  closeQuick();
}

function quickBar(): HTMLElement {
  const input = textField({
    placeholder: 'Digite um comando: timer 25, foco, claude <pedido>, notas…',
    label: 'Comando rápido',
    value: app.quickText,
    onInput: (value) => (app.quickText = value),
    onSubmit: runQuick,
  });
  window.setTimeout(() => input.focus(), 80);
  return h(
    'div',
    { class: 'quick' },
    h('div', { class: 'quick-row' }, icon('keyboard'), input),
    h(
      'div',
      { class: 'quick-hints' },
      ...QUICK_HINTS.map(([cmd, text]) => h('div', { class: 'quick-hint' }, h('code', { text: cmd }), ` ${text}`)),
      h('div', { class: 'quick-hint muted', text: 'Outro texto vira uma nota. Esc fecha.' })
    )
  );
}

// ------------------------------------------------------------------ Atualizações periódicas

function position(): number {
  const track = app.track;
  if (!track) return 0;
  const since = track.status === 'Playing' ? (Date.now() - track.positionAt) / 1000 : 0;
  return Math.min(track.duration, Math.max(0, track.position + since));
}

function tickProgress(): void {
  const track = app.track;
  // Só com a aba de música aberta: fora dela não há barra visível para atualizar.
  if (!track || !app.state.expanded || currentTab() !== 'media') return;
  const pos = position();
  const percent = track.duration > 0 ? (pos / track.duration) * 100 : 0;
  document.querySelectorAll<HTMLElement>('.js-fill').forEach((el) => (el.style.width = `${percent}%`));
  document.querySelectorAll('.js-position').forEach((el) => (el.textContent = fmt.duration(pos)));
}

function tickClock(): void {
  const now = new Date();
  const set = (selector: string, text: string) =>
    document.querySelectorAll(selector).forEach((el) => {
      if (el.textContent !== text) el.textContent = text;
    });
  set('.js-time', fmt.clockTime(now));
  set('.js-date', fmt.shortDate(now));
  set('.js-topdate', fmt.topDate(now));
  document.querySelectorAll<HTMLElement>('[data-watch]').forEach((el) => {
    const text = fmt.stopwatch(Number(el.dataset.watch), now.getTime());
    if (el.textContent !== text) el.textContent = text;
  });
  set('.js-seconds', fmt.seconds(now));
  set('.js-longdate', fmt.longDate(now));
  if (document.querySelector('.js-greeting')) {
    const ctx = messageContext(now);
    set('.js-greeting', clockGreeting(ctx));
    set('.js-message', clockMessage(ctx));
  }
  document.querySelectorAll<HTMLElement>('[data-since]').forEach((el) => {
    el.textContent = fmt.elapsed(Number(el.dataset.since));
  });
  document.querySelectorAll<HTMLElement>('[data-until]').forEach((el) => {
    el.textContent = fmt.remaining(Number(el.dataset.until));
  });
  document.querySelectorAll<HTMLElement>('[data-time]').forEach((el) => {
    el.textContent = fmt.relative(Number(el.dataset.time));
  });
}

// ------------------------------------------------------------------ Eventos

function render(): void {
  if (!app.settings || !app.layout) return;
  renderShell();
  renderCompact();
  renderExpanded();
  syncWhatsapp();
}

let whatsappOn = false;
let whatsappTimer: number | undefined;
let whatsappAsking = false;
/** Quando a ilha abriu: o WhatsApp só espera o que falta da animação. */
let openedAt = 0;

/** O WhatsApp é uma janela por cima desta: entra depois da animação e sai na hora. */
function syncWhatsapp(): void {
  const want = app.state.expanded && !app.quick && currentTab() === 'whatsapp';
  if (want === whatsappOn) return;
  whatsappOn = want;
  window.clearTimeout(whatsappTimer);
  if (want) whatsappTimer = window.setTimeout(() => void askWhatsapp(), Math.max(30, 420 - (performance.now() - openedAt)));
  else void native('whatsapp_hide');
}

/** Pede a janela. Se ela já está no lugar, o lado nativo não faz nada. */
async function askWhatsapp(): Promise<void> {
  if (whatsappAsking || !whatsappOn) return;
  whatsappAsking = true;
  await native('whatsapp_show');
  whatsappAsking = false;
}

/** Fica atrás do WhatsApp. O texto só aparece se ele demorar (theme.css). */
function whatsappPanel(): HTMLElement {
  return h(
    'div',
    { class: 'wa' },
    icon('chat'),
    h('b', { class: 'wa-soon', text: 'Abrindo o WhatsApp…' }),
    h('button', { class: 'ov-chip on wa-late', text: 'Tentar de novo', attrs: { type: 'button' }, on: { click: () => void native('whatsapp_reload') } })
  );
}

function showPeek(peek: Peek): void {
  // Modo foco: nada de prévias (o fim do timer continua aparecendo na ilha fechada).
  const important = peek.kind === 'info' && peek.important === true;
  if (!settings().peek || (focusOn() && !important) || app.state.expanded || app.state.fullscreen) return;
  app.peek = peek;
  window.clearTimeout(peekTimer);
  peekTimer = window.setTimeout(() => {
    app.peek = null;
    render();
  }, PEEK_MS);
}

function clearPeek(): void {
  app.peek = null;
  window.clearTimeout(peekTimer);
}

/** Aba em que a ilha estava quando fechou. */
let lastTab: Tab = 'home';
const startTab = (): Tab => (look().start === 'last' ? lastTab : 'home');

/** Com a ilha fechada, deixa a aba inicial montada e desenhado: abrir só revela. */
function prepareHome(): void {
  if (app.state.expanded || app.keyboard || !app.settings) return;
  app.tab = startTab();
  render();
  // Um instante quase invisível basta para a placa de vídeo já ter tudo pronto.
  const layer = islandEl.querySelector('.layer-expanded');
  layer?.classList.add('warm');
  window.setTimeout(() => layer?.classList.remove('warm'), 400);
}

/** Ao abrir, vai direto para o que pediu atenção; sem nada pendente, para a aba escolhida. */
function onExpand(): void {
  if (app.openTo) {
    // Pedida de fora (bandeja, atalho): vai direto para ela.
    app.tab = app.openTo;
    app.openTo = null;
  } else if (app.peek?.kind === 'info') {
    app.tab = app.peek.tab;
  } else if (timerDone()) {
    app.tab = 'timer';
  } else if (app.peek) {
    // Abriu em cima de um aviso que estava aparecendo: vai para ele.
    app.tab = app.peek.kind === 'notification' ? 'notifications' : 'claude';
  } else if (claudeWith('waiting').some((s) => s.pending)) {
    // Só pula para o Claude quando um agente está de fato esperando sua resposta pela ilha.
    app.tab = 'claude';
  } else {
    app.tab = startTab();
  }
  clearPeek();
  if (currentTab() === 'notifications') app.unseen = 0;
}

/** Solte arquivos em cima da ilha: ela abre na Prateleira e guarda os arquivos. */
function setupDragAndDrop(): void {
  api.onFileDrag((event) => {
    if (!settings().modules.shelf) return;
    if (event.type === 'enter') {
      extra.dragging = true;
      app.tab = 'shelf';
    } else if (event.type === 'leave') {
      extra.dragging = false;
    } else {
      extra.dragging = false;
      if (event.paths.length) api.addToShelf(event.paths);
    }
    render();
  });
}

async function start(): Promise<void> {
  initExtras({ api, render, peek: showPeek, textField, releaseKeyboard, actionButton, empty, focus: focusOn });
  const init = await api.init();
  app.layout = init.layout;
  app.state = init.state;
  app.settings = init.settings;
  app.track = init.track;
  if (init.thumb) app.thumbs.set(init.thumb.key, init.thumb.dataUrl);
  app.notifications = init.notifications;
  app.claude = init.claude;
  app.clipboard = init.clipboard;
  app.claudeHooks = init.claudeHooks;
  app.isPackaged = init.isPackaged;
  app.userName = init.userName;
  app.spotifyExtras = init.spotifyExtras;
  app.spotifyConnection = init.spotifyConnection;

  islandEl.style.setProperty('--ex-w', `${init.layout.expanded.width}px`);
  islandEl.style.setProperty('--ex-h', `${init.layout.expanded.height}px`);
  islandEl.style.setProperty('--ear', `${init.layout.earRadius}px`);

  window.setTimeout(prepareHome, 1200);
  api.onState((state) => {
    const opening = state.expanded && !app.state.expanded;
    const closing = !state.expanded && app.state.expanded;
    app.state = state;
    if (closing) {
      lastTab = currentTab();
      modeMenu = false;
      modeForm = null;
    }
    if (opening) {
      openedAt = performance.now();
      // Ao fechar, o lado nativo esconde o WhatsApp por conta própria: abrir sempre pede de novo.
      whatsappOn = false;
      onExpand();
      if (currentTab() === 'jira') wakeJira();
      // O volume pode ter mudado por fora (teclado, mixer do Windows).
      refreshVolume();
    }
    if (state.fullscreen) clearPeek();
    render();
    if (closing) window.setTimeout(prepareHome, 500);
  });

  // Clicar fora fecha a lista de modos.
  document.addEventListener('pointerdown', (event) => {
    if (!modeMenu || (event.target as HTMLElement).closest('.mode')) return;
    modeMenu = false;
    render();
  });
  void listen('mode:next', () => {
    const mode = nextMode();
    if (mode) showPeek({ kind: 'info', icon: mode.icon, color: accent(), app: 'Modo', title: mode.name, body: 'Ligado agora', tab: 'look', important: true });
    render();
  });

  api.onSettings((next) => {
    app.settings = next;
    render();
  });

  api.onTrack((track) => {
    const changed = track?.key !== app.track?.key;
    app.track = track;
    if (changed) void updateAccent();
    render();
  });

  api.onThumb((thumb) => {
    app.thumbs.set(thumb.key, thumb.dataUrl);
    while (app.thumbs.size > 8) app.thumbs.delete(app.thumbs.keys().next().value as string);
    if (thumb.key === app.track?.key) void updateAccent();
    render();
  });

  api.onNotifications((items) => {
    app.notifications = items;
    if (!items.length) app.unseen = 0;
    render();
  });

  api.onNotificationNew((item) => {
    if (!(app.state.expanded && currentTab() === 'notifications')) app.unseen += 1;
    showPeek({ kind: 'notification', item });
    render();
  });

  api.onClaude((sessions) => {
    app.claude = sessions;
    render();
  });

  api.onClaudeAlert((session) => {
    showPeek({ kind: 'claude', session });
    render();
  });

  api.onSpotifyExtras((extras) => {
    app.spotifyExtras = extras;
    render();
  });

  api.onSpotifyConnection((state) => {
    app.spotifyConnection = state;
    render();
  });

  api.onClaudeHooks((installed) => {
    app.claudeHooks = installed;
    render();
  });

  api.onClipboard((items) => {
    const newest = items[0];
    const isNew = newest && newest.id !== app.clipboard[0]?.id && !app.clipboard.some((c) => c.id === newest.id);
    app.clipboard = items;
    if (isNew && settings().modules.clipboard) {
      showPeek({
        kind: 'info',
        icon: 'clipboard',
        color: '#64d2ff',
        app: 'Área de transferência',
        title: 'Copiado',
        body:
          newest.kind === 'image'
            ? `Imagem${newest.width && newest.height ? ` ${newest.width}×${newest.height}` : ''}`
            : (newest.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 90),
        tab: 'clipboard',
      });
    }
    render();
  });

  extra.shelf = init.shelf;
  extra.calendar = init.calendar;
  extra.calendarState = init.calendarState;
  extra.githubState = init.githubState;
  setDevices(init.devices, true);
  setGitHub(init.github, true);

  api.onDevices((devices) => {
    setDevices(devices);
    render();
  });
  api.onShelf((items) => {
    extra.shelf = items;
    render();
  });
  api.onCalendar((events) => {
    setCalendar(events);
    render();
  });
  api.onCalendarState((state) => {
    extra.calendarState = state;
    render();
  });
  api.onGitHub((data) => {
    setGitHub(data);
    render();
  });
  api.onGitHubState((state) => {
    extra.githubState = state;
    render();
  });

  // Recursos novos (Tauri).
  app.monitors = init.monitors ?? [];
  app.appVersion = init.appVersion ?? '';
  if (init.privacy) extra.privacy = init.privacy;
  extra.downloads = init.downloads ?? [];
  setLyrics(init.lyrics ?? null);
  initRoutine({ loaded: () => void initModes({ settings, update: (patch) => api.updateSettings(patch as Partial<Settings>) }).then(render), openTab: selectTab, render, peek: showPeek });
  Object.assign(window, { __islandKeyboard: (on: boolean) => (on ? requestKeyboard() : releaseKeyboard()) });
  initStage(render);
  initJira({ render, releaseKeyboard, textField, active: () => app.state.expanded && !app.quick && currentTab() === 'jira', openTokens: () => api.openExternal('jira-tokens') });
  initBills({ render, releaseKeyboard, textField, openTab: () => selectTab('bills') });
  initHome({ render, active: () => app.state.expanded && currentTab() === 'home' });
  initNotes(
    {
      save: (data: NotesData) => api.saveNotes(data),
      render,
      keyboard: (active) => (active ? requestKeyboard() : releaseKeyboard()),
    },
    init.notes ?? null
  );

  api.onPrivacy((state) => {
    extra.privacy = state;
    render();
  });
  api.onDownloads((items: DownloadItem[]) => {
    extra.downloads = items;
    render();
  });
  api.onDownloadDone((done) => {
    setDownloadDone(done);
    render();
  });
  api.onLyrics((lyrics) => {
    setLyrics(lyrics);
    render();
  });
  api.onNotes((data) => {
    if (!notesEditing()) setNotes(data);
    render();
  });
  api.onShortcutStatus((status) => {
    app.shortcutOk = status.ok;
    render();
  });
  // Atalho global: abre a ilha com a barra de comandos.
  api.onQuick((open) => {
    app.quick = open;
    app.quickText = '';
    if (open) requestKeyboard();
    else releaseKeyboard();
    render();
  });
  // Bandeja: "Configurações".
  api.onOpenTab((tab) => {
    app.tab = tab as Tab;
    app.tabChosen = true;
    if (!app.state.expanded) app.openTo = app.tab;
    if (!app.state.pinned) api.togglePin();
    render();
  });
  api.onCheckUpdates(() => void runUpdateCheck(true));
  // Clique fora da ilha: ela fecha (e solta o teclado, se você estava digitando).
  api.onDismiss(() => {
    app.quick = false;
    if (app.keyboard) {
      app.keyboard = false;
      (document.activeElement as HTMLElement | null)?.blur();
    }
    lastPanelKey = '';
    render();
  });

  setupDragAndDrop();
  setupTabScroll();
  setupDock();
  void updateAccent();
  render();

}

/** Pede o teclado para a ilha (para digitar). */
function requestKeyboard(): void {
  if (app.keyboard) return;
  app.keyboard = true;
  api.setKeyboard(true);
}

setInterval(() => {
  tickClock();
  tickExtras();
  // Aba do WhatsApp aberta: confere se a janela dele está mesmo na tela.
  if (performance.now() - openedAt > 1000) void askWhatsapp();
}, 1000);
setInterval(tickProgress, 250);
/** Letra: 15 quadros/s tocando, 2 parada, e só na parte da ilha que está à vista. */
let lyricBeat = 0;
function tickLyric(): void {
  lyricBeat += 1;
  if (!app.track || !lyricsOn() || (!playing() && lyricBeat % 8 !== 0)) return;
  if (app.state.expanded ? currentTab() !== 'media' : app.state.fullscreen) return;
  tickLyrics(app.track.key, position() * 1000, app.state.expanded ? panelEl : compactEl);
}
setInterval(tickLyric, 66);

/** Equalizador a 15 quadros/s, só quando está visível e a música toca. */
const EQ_SPEED = [3.1, 4.3, 2.6, 3.7];
function tickEq(): void {
  if (app.state.expanded || app.state.fullscreen || !playing()) return;
  const bars = compactEl.querySelectorAll<HTMLElement>('.eq i');
  if (!bars.length) return;
  const t = performance.now() / 1000;
  bars.forEach((bar, i) => {
    const wave = Math.abs(Math.sin(t * EQ_SPEED[i % 4] + i * 1.7)) * 0.75 + Math.abs(Math.sin(t * 1.3 + i)) * 0.25;
    bar.style.transform = `scaleY(${(0.25 + wave * 0.75).toFixed(2)})`;
  });
}
setInterval(tickEq, 66);
void start();
