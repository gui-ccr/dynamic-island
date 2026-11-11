// Ponte entre a interface e o app nativo (Tauri/Rust): comandos (invoke) e eventos.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { parseCalendar } from '../shared/ical';
import { LAYOUT } from '../shared/layout';
import { IPC, type AppVolume, type CalendarEvent, type InitPayload, type IslandApi } from '../shared/types';

/** Chama um comando nativo. Falhas viram aviso no console, nunca uma tela quebrada. */
function call<T = void>(command: string, args?: Record<string, unknown>): Promise<T | undefined> {
  return invoke<T>(command, args).catch((error) => {
    console.warn(`[${command}]`, error);
    return undefined;
  });
}

function on<T>(event: string) {
  return (callback: (payload: T) => void) => {
    void listen<T>(event, (e) => callback(e.payload));
  };
}

/** Valores padrão para o que o lado nativo ainda não mandou. */
const DEFAULTS = {
  notifications: [],
  claude: [],
  clipboard: [],
  claudeHooks: false,
  spotifyExtras: null,
  spotifyConnection: 'no-client-id',
  devices: [],
  shelf: [],
  calendar: [],
  calendarState: 'needs-config',
  github: null,
  githubState: 'needs-config',
  privacy: { microphone: [], camera: [] },
  downloads: [],
  monitors: [],
  appVersion: '',
  isPackaged: true,
  userName: '',
  track: null,
  thumb: null,
  lyrics: null,
  notes: null,
};

function parseIcs(ics: string | null | undefined): CalendarEvent[] {
  if (!ics) return [];
  try {
    return parseCalendar(ics);
  } catch (error) {
    console.warn('[calendar] .ics inválido', error);
    return [];
  }
}

function createTauriApi(): IslandApi {
  const fileDrag = (callback: (event: { type: 'enter' | 'leave' | 'drop'; paths: string[] }) => void) => {
    void getCurrentWebviewWindow().onDragDropEvent((event) => {
      const payload = event.payload;
      if (payload.type === 'enter') callback({ type: 'enter', paths: payload.paths });
      else if (payload.type === 'leave') callback({ type: 'leave', paths: [] });
      else if (payload.type === 'drop') callback({ type: 'drop', paths: payload.paths });
    });
    // Receptor próprio da ilha (Rust, filedrop.rs): é por ele que o arrasto chega de verdade.
    void listen<{ type: 'enter' | 'leave' | 'drop'; paths: string[] }>('island:file-drag', (e) => callback(e.payload));
  };

  return {
    init: async () => {
      const snapshot = ((await call<Record<string, unknown>>('snapshot')) ?? {}) as Record<string, unknown>;
      const merged = { ...DEFAULTS, ...snapshot } as Record<string, unknown>;
      merged.calendar = parseIcs(snapshot.calendarIcs as string | undefined);
      return { layout: LAYOUT, ...merged } as unknown as InitPayload;
    },
    onState: on(IPC.state),
    onSettings: on(IPC.settings),
    onTrack: on(IPC.track),
    onThumb: on(IPC.thumb),
    onNotifications: on(IPC.notifications),
    onNotificationNew: on(IPC.notificationNew),
    onClaude: on(IPC.claude),
    onClaudeAlert: on(IPC.claudeAlert),
    onClipboard: on(IPC.clipboard),
    onClaudeHooks: on(IPC.claudeHooks),
    onSpotifyExtras: on(IPC.spotifyExtras),
    onSpotifyConnection: on(IPC.spotifyConnection),
    onDevices: on(IPC.devices),
    onShelf: on(IPC.shelf),
    onCalendar: (callback) => on<string>('calendar:ics')((ics) => callback(parseIcs(ics))),
    onCalendarState: on(IPC.calendarState),
    onGitHub: on(IPC.github),
    onGitHubState: on(IPC.githubState),
    onPrivacy: on('privacy:state'),
    onDownloads: on('downloads:list'),
    onDownloadDone: on('downloads:done'),
    onQuick: on('island:quick'),
    onOpenTab: on('island:open-tab'),
    onCheckUpdates: on('app:check-updates'),
    onDismiss: on('island:dismiss'),
    onFileDrag: fileDrag,

    setSizes: (sizes) => void call('set_sizes', { sizes }),
    togglePin: () => void call('toggle_pin'),
    updateSettings: (patch) => void call('update_settings', { patch }),
    mediaCommand: (command) => void call('media_command', { command }),
    getVolume: async (source) => (await call<AppVolume | null>('volume_get', { source })) ?? null,
    setVolume: async (source, change) =>
      (await call<AppVolume | null>('volume_set', { source, level: change.level ?? null, muted: change.muted ?? null })) ?? null,
    clearNotifications: () => void call('notifications_clear'),
    dismissClaude: (id) => void call('claude_dismiss', { id }),
    copyClipboard: (id) => void call('clipboard_copy', { id }),
    removeClipboard: (id) => void call('clipboard_remove', { id }),
    clearClipboard: () => void call('clipboard_clear'),
    connectClaude: (connect) => void call('claude_connect', { connect }),
    respondClaude: (sessionId, response) => void call('claude_respond', { id: sessionId, response }),
    claudeHistory: async (sessionId) => (await call('claude_history', { id: sessionId })) ?? [],
    openClaudeReader: (sessionId) => void call('reader_open', { id: sessionId }),
    closeClaudeReader: () => void call('reader_close'),
    setKeyboard: (active) => void call('set_keyboard', { active }),
    connectSpotify: () => void call('spotify_connect'),
    disconnectSpotify: () => void call('spotify_disconnect'),
    openExternal: (target) => void call('open_external', { target }),
    openUrl: (url) => void call('open_url', { url }),
    copyText: (text) => void call('copy_text', { text }),
    addToShelf: (paths) => void call('shelf_add', { paths }),
    removeFromShelf: (id) => void call('shelf_remove', { id }),
    clearShelf: () => void call('shelf_clear'),
    openShelfItem: (id) => void call('shelf_open', { id }),
    dragShelfItem: (id) => void call('shelf_drag', { id }),
    setSecret: (name, value) => void call('set_secret', { name, value }),
    refreshIntegrations: () => void call('refresh_integrations'),
    claudeNewSession: (cwd, prompt) => call<string>('claude_new_session', { cwd, prompt }).then((r) => r ?? ''),
    claudeRecentDirs: async () => (await call<string[]>('claude_recent_dirs')) ?? [],
    pickFolder: async () => (await call<string | null>('pick_folder')) ?? null,
    openDownload: (path, reveal) => void call('open_download', { path, reveal }),
    listMonitors: async () => (await call('list_monitors')) ?? [],
    onShortcutStatus: on('shortcut:status'),
    onLyrics: on('media:lyrics'),
    toggleLyricsCard: () => void call('lyrics_card_toggle'),
    closeLyricsCard: () => void call('lyrics_card_close'),
    onNotes: on('notes:data'),
    saveNotes: (data) => void call('notes_save', { data }),
  };
}

export const api: IslandApi = createTauriApi();
