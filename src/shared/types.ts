import type { Layout } from './layout';

/** Nomes dos canais IPC. */
export const IPC = {
  init: 'island:init',
  state: 'island:state',
  sizes: 'island:sizes',
  togglePin: 'island:toggle-pin',

  settings: 'settings:changed',
  updateSettings: 'settings:update',

  track: 'media:track',
  thumb: 'media:thumb',
  mediaCommand: 'media:command',

  notifications: 'notifications:list',
  notificationNew: 'notifications:new',
  notificationsClear: 'notifications:clear',

  claude: 'claude:sessions',
  claudeAlert: 'claude:alert',
  claudeDismiss: 'claude:dismiss',
  claudeHooks: 'claude:hooks',
  claudeConnect: 'claude:connect',
  claudeRespond: 'claude:respond',
  claudeHistory: 'claude:history',
  readerOpen: 'claude:reader-open',
  readerClose: 'claude:reader-close',
  keyboard: 'island:keyboard',

  spotifyExtras: 'spotify:extras',
  spotifyConnection: 'spotify:connection',
  spotifyConnect: 'spotify:connect',
  spotifyDisconnect: 'spotify:disconnect',
  openExternal: 'app:open-external',
  openUrl: 'app:open-url',
  copyText: 'app:copy-text',

  devices: 'devices:list',

  shelf: 'shelf:list',
  shelfAdd: 'shelf:add',
  shelfRemove: 'shelf:remove',
  shelfClear: 'shelf:clear',
  shelfOpen: 'shelf:open',
  shelfDrag: 'shelf:drag',

  calendar: 'calendar:events',
  calendarState: 'calendar:state',
  github: 'github:data',
  githubState: 'github:state',
  setSecret: 'secrets:set',
  refresh: 'integrations:refresh',

  clipboard: 'clipboard:list',
  clipboardCopy: 'clipboard:copy',
  clipboardRemove: 'clipboard:remove',
  clipboardClear: 'clipboard:clear',
} as const;

// Configurações

export type CompactMode = 'auto' | 'clock' | 'media' | 'claude';

/** Fundo da ilha quando há música: verde do Spotify, capa desfocada ou preto. */
/** Fundo da ilha com música: verde do Spotify, capa com blur, cor da capa ou preto. */
export type MediaTheme = 'spotify' | 'artwork' | 'color' | 'black';

export interface SpotifySettings {
  /** Client ID do app criado em developer.spotify.com (necessário para fila e playlist). */
  clientId: string;
  showNext: boolean;
  showPlaylist: boolean;
}

/** Personalização da ilha. */
export interface UiSettings {
  /** Tamanho da ilha (1 = padrão). */
  scale: number;
  /** Distância do topo da tela, em px. */
  topOffset: number;
  /** Ordem das abas (vazia = padrão). */
  tabOrder: string[];
  /** Abas escondidas. */
  hiddenTabs: string[];
}

export interface Settings {
  /** Avisos do WhatsApp aberto na ilha. */
  whatsappNotify?: boolean;
  /** Fonte da música: qualquer app ou só o Spotify. */
  mediaSource?: 'any' | 'spotify';
  /** Modo foco: sem prévias (peeks) nem som do timer. */
  focus?: boolean;
  /** Atalho global para abrir a ilha (ex.: CommandOrControl+Alt+Space). */
  shortcut?: string;
  /** Em qual monitor: primary, cursor (segue o mouse) ou o nome do monitor. */
  monitor?: string;
  ui?: UiSettings;
  /** Pasta padrão para novas sessões do Claude. */
  claudeDefaultDir?: string;
  updates?: { auto: boolean };
  /** Letra da música: ligada, na ilha fechada e na ilha aberta (o card abre por botão). */
  lyrics?: { enabled: boolean; compact: boolean; expanded: boolean };
  /** Rolar sobre a barra de abas (ou deslizar para o lado no touchpad) troca de aba. */
  tabScroll: boolean;
  spotify: SpotifySettings;
  /**
   * Quanto tempo (s) um agente do Claude espera você responder pela ilha quando
   * termina ou pede permissão. 0 desliga: tudo fica no terminal.
   */
  claudeReplyWait: number;
  mediaTheme: MediaTheme;
  /** Abre junto com o Windows (só no app instalado). */
  launchAtLogin: boolean;
  /** Reserva a faixa do topo (AppBar), empurrando as janelas para baixo. */
  docked: boolean;
  /** O que a ilha fechada mostra. */
  compactMode: CompactMode;
  /** Mostra um "peek" quando chega notificação ou um agente do Claude precisa de você. */
  peek: boolean;
  modules: {
    media: boolean;
    notifications: boolean;
    claude: boolean;
    clipboard: boolean;
    devices: boolean;
    calendar: boolean;
    github: boolean;
    shelf: boolean;
    privacy?: boolean;
    downloads?: boolean;
    notes?: boolean;
  };
}

export type SettingsPatch = Partial<Omit<Settings, 'modules' | 'spotify'>> & {
  modules?: Partial<Settings['modules']>;
  spotify?: Partial<SpotifySettings>;
};

/** Dados extras da Web API do Spotify (precisam de login). */
export interface SpotifyExtras {
  next: { title: string; artist: string } | null;
  /** Nome da playlist (ou álbum) que está tocando. */
  context: string | null;
}

export type SpotifyConnection = 'no-client-id' | 'disconnected' | 'connecting' | 'connected' | 'error';

// Música

export type MediaCommand = 'toggle' | 'next' | 'prev';

export interface Track {
  /** título|artista|álbum. Casa a faixa com a capa. */
  key: string;
  title: string;
  artist: string;
  album: string;
  /** Ex.: "Playing", "Paused". */
  status: string;
  /** Segundos, medidos em `positionAt`. */
  position: number;
  duration: number;
  /** Epoch em ms. Usado para extrapolar o progresso. */
  positionAt: number;
  /** App que está tocando (Spotify, Chrome, Edge…). */
  source?: string;
}

export interface Thumb {
  key: string;
  dataUrl: string;
}

// Notificações do Windows

export type NotificationKind = 'whatsapp' | 'discord' | 'claude' | 'other';

export interface NotificationItem {
  id: string;
  app: string;
  appId: string;
  kind: NotificationKind;
  title: string;
  body: string;
  /** Epoch em ms. */
  time: number;
  icon: string | null;
}

// Agentes do Claude Code

export type ClaudeStatus = 'idle' | 'working' | 'waiting' | 'done';

/** O agente está esperando você responder pela ilha. */
export type ClaudePending =
  | { kind: 'permission'; tool: string; detail: string; expiresAt: number }
  | { kind: 'reply'; expiresAt: number };

export interface ClaudeSession {
  id: string;
  project: string;
  cwd: string;
  status: ClaudeStatus;
  /** O que está fazendo agora, em uma linha. */
  activity: string;
  /** Último pedido feito ao agente. */
  prompt: string;
  /** Última resposta do agente (texto). */
  lastMessage: string;
  pending: ClaudePending | null;
  /** Encontrada no computador (sem evento dos hooks ainda). */
  detected: boolean;
  startedAt: number;
  updatedAt: number;
}

/** Uma mensagem da conversa de uma sessão (lida do transcript, melhor esforço). */
export interface ClaudeHistoryItem {
  role: 'user' | 'assistant';
  text: string;
  /** Epoch em ms, se o transcript tiver. */
  time: number | null;
}

/** Sua resposta pela ilha. */
export type ClaudeResponse =
  | { action: 'allow' }
  | { action: 'deny' }
  | { action: 'reply'; text: string }
  /** Libera o agente sem decidir (a pergunta volta para o terminal). */
  | { action: 'skip' };

// Área de transferência

export interface AppVolume {
  /** 0 a 1 */
  level: number;
  muted: boolean;
  /** true = só o app; false = volume geral do sistema. */
  app: boolean;
}

export interface ClipboardItem {
  id: string;
  kind: 'text' | 'image';
  /** Texto (cortado para exibição). */
  text?: string;
  /** Miniatura da imagem (data URL). */
  preview?: string;
  width?: number;
  height?: number;
  createdAt: number;
}

// Dispositivos Bluetooth (fones etc.)

export interface DeviceInfo {
  id: string;
  name: string;
  connected: boolean;
  /** 0–100, quando o aparelho informa. */
  battery: number | null;
}

// Prateleira de arquivos (arrastar e soltar)

export interface ShelfItem {
  id: string;
  path: string;
  name: string;
  size: number;
  /** Ícone do arquivo (data URL). */
  icon: string | null;
}

// Calendário (link iCal)

export interface CalendarEvent {
  id: string;
  title: string;
  /** Epoch em ms. */
  start: number;
  end: number;
  allDay: boolean;
  location: string;
  /** Link de reunião (Meet, Teams, Zoom), se houver. */
  meetingUrl: string | null;
}

// GitHub

export type CheckState = 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | 'EXPECTED' | null;

export interface GitHubPr {
  id: string;
  title: string;
  url: string;
  repo: string;
  number: number;
  author: string;
  checks: CheckState;
}

export interface GitHubData {
  login: string;
  /** PRs esperando sua revisão. */
  reviewRequests: GitHubPr[];
  /** Seus PRs abertos, com o status do CI. */
  myPrs: GitHubPr[];
}

/** Estado de uma integração que depende de configuração sua. */
export type IntegrationState = 'needs-config' | 'loading' | 'ok' | 'error';

/** Segredos guardados criptografados (nunca voltam para a interface). */
export type SecretName = 'githubToken' | 'calendarUrl';

// Letra da música (LRCLIB)

export interface LyricLine {
  /** Momento da linha, em ms (null quando a letra não é sincronizada). */
  time: number | null;
  text: string;
}

export interface Lyrics {
  /** Mesma chave da faixa (título|artista|álbum). */
  key: string;
  synced: boolean;
  lines: LyricLine[];
}

// Notas

export interface NoteGroup {
  id: string;
  name: string;
  color: string;
}

export interface Note {
  id: string;
  groupId: string;
  text: string;
  /** Cor própria; null usa a cor do grupo. */
  color: string | null;
  pinned: boolean;
  updatedAt: number;
}

export interface NotesData {
  groups: NoteGroup[];
  notes: Note[];
}

// Privacidade, downloads e monitores

/** Apps usando o microfone ou a câmera agora. */
export interface PrivacyState {
  microphone: string[];
  camera: string[];
}

export interface DownloadItem {
  id: string;
  name: string;
  bytes: number;
  /** Bytes por segundo. */
  speed: number;
}

export interface DownloadDone {
  name: string;
  path: string;
  bytes: number;
}

export interface MonitorInfo {
  name: string;
  label: string;
  primary: boolean;
}

// Ilha

export interface Size {
  width: number;
  height: number;
}

export interface IslandSizes {
  compact: Size;
  expanded: Size;
}

export interface IslandState {
  expanded: boolean;
  pinned: boolean;
  /** Há vídeo/jogo em tela cheia no monitor principal: a ilha some até o mouse chegar ao topo. */
  fullscreen: boolean;
}

export interface InitPayload {
  layout: Layout;
  state: IslandState;
  settings: Settings;
  track: Track | null;
  thumb: Thumb | null;
  notifications: NotificationItem[];
  claude: ClaudeSession[];
  clipboard: ClipboardItem[];
  /** Hooks da ilha instalados no Claude Code. */
  claudeHooks: boolean;
  /** Rodando como app instalado (algumas opções só valem nele). */
  isPackaged: boolean;
  /** Primeiro nome do usuário do Windows, para as mensagens do relógio. */
  userName: string;
  spotifyExtras: SpotifyExtras | null;
  spotifyConnection: SpotifyConnection;
  devices: DeviceInfo[];
  shelf: ShelfItem[];
  calendar: CalendarEvent[];
  calendarState: IntegrationState;
  github: GitHubData | null;
  githubState: IntegrationState;
  privacy?: PrivacyState;
  downloads?: DownloadItem[];
  monitors?: MonitorInfo[];
  appVersion?: string;
  lyrics?: Lyrics | null;
  notes?: NotesData | null;
}

/** API exposta ao renderer pelo preload (window.islandApi). */
export interface IslandApi {
  init(): Promise<InitPayload>;
  onState(callback: (state: IslandState) => void): void;
  onSettings(callback: (settings: Settings) => void): void;
  onTrack(callback: (track: Track | null) => void): void;
  onThumb(callback: (thumb: Thumb) => void): void;
  onNotifications(callback: (items: NotificationItem[]) => void): void;
  onNotificationNew(callback: (item: NotificationItem) => void): void;
  onClaude(callback: (sessions: ClaudeSession[]) => void): void;
  onClaudeAlert(callback: (session: ClaudeSession) => void): void;
  onClipboard(callback: (items: ClipboardItem[]) => void): void;
  onClaudeHooks(callback: (installed: boolean) => void): void;
  /** Liga ou desliga os hooks no Claude Code. */
  connectClaude(connect: boolean): void;
  respondClaude(sessionId: string, response: ClaudeResponse): void;
  /** Últimas mensagens da conversa de uma sessão. */
  claudeHistory(sessionId: string): Promise<ClaudeHistoryItem[]>;
  /** Abre o card separado (à direita da ilha) para ler e responder uma sessão. */
  openClaudeReader(sessionId: string): void;
  closeClaudeReader(): void;
  /**
   * A ilha não rouba o foco do teclado. Para digitar uma resposta, ela pede o foco
   * e fica aberta até devolver.
   */
  setKeyboard(active: boolean): void;

  onSpotifyExtras(callback: (extras: SpotifyExtras | null) => void): void;
  onSpotifyConnection(callback: (state: SpotifyConnection) => void): void;
  connectSpotify(): void;
  disconnectSpotify(): void;
  /** Abre um link conhecido no navegador (lista fixa no processo principal). */
  openExternal(target: 'spotify-dashboard' | 'github-tokens' | 'jira-tokens'): void;
  /** Abre um link do GitHub ou de reunião (o processo principal só aceita esses domínios). */
  openUrl(url: string): void;
  /** Copia um texto para a área de transferência. */
  copyText(text: string): void;

  onDevices(callback: (devices: DeviceInfo[]) => void): void;

  onShelf(callback: (items: ShelfItem[]) => void): void;
  addToShelf(paths: string[]): void;
  removeFromShelf(id: string): void;
  clearShelf(): void;
  openShelfItem(id: string): void;
  /** Começa a arrastar um arquivo da prateleira para outro app. */
  dragShelfItem(id: string): void;

  onCalendar(callback: (events: CalendarEvent[]) => void): void;
  onCalendarState(callback: (state: IntegrationState) => void): void;
  onGitHub(callback: (data: GitHubData | null) => void): void;
  onGitHubState(callback: (state: IntegrationState) => void): void;
  /** Guarda (ou apaga, com '') um segredo, criptografado. */
  setSecret(name: SecretName, value: string): void;
  refreshIntegrations(): void;

  onPrivacy(callback: (state: PrivacyState) => void): void;
  onDownloads(callback: (items: DownloadItem[]) => void): void;
  onDownloadDone(callback: (done: DownloadDone) => void): void;
  /** O atalho global abriu (true) ou fechou (false) a ilha. */
  onQuick(callback: (open: boolean) => void): void;
  /** Pedido para abrir uma aba (ex.: pela bandeja). */
  onOpenTab(callback: (tab: string) => void): void;
  onCheckUpdates(callback: () => void): void;
  /** Você clicou fora da ilha fixada: ela fechou. */
  onDismiss(callback: () => void): void;
  /** Arquivos sendo arrastados para cima da ilha. */
  onFileDrag(callback: (event: { type: 'enter' | 'leave' | 'drop'; paths: string[] }) => void): void;
  /** Abre uma sessão nova do Claude Code. Retorna uma mensagem de erro, ou vazio se deu certo. */
  claudeNewSession(cwd: string, prompt: string): Promise<string>;
  claudeRecentDirs(): Promise<string[]>;
  pickFolder(): Promise<string | null>;
  openDownload(path: string, reveal: boolean): void;
  listMonitors(): Promise<MonitorInfo[]>;
  /** O atalho global foi registrado (ok) ou outro programa já usa a combinação. */
  onShortcutStatus(callback: (status: { shortcut: string; ok: boolean }) => void): void;
  onLyrics(callback: (lyrics: Lyrics | null) => void): void;
  /** Abre (ou fecha) o card redimensionável da letra. */
  toggleLyricsCard(): void;
  closeLyricsCard(): void;
  onNotes(callback: (data: NotesData) => void): void;
  saveNotes(data: NotesData): void;

  setSizes(sizes: IslandSizes): void;
  togglePin(): void;
  updateSettings(patch: SettingsPatch): void;
  mediaCommand(command: MediaCommand): void;
  /** Volume do app que está tocando (ou do sistema, se o app não tiver áudio próprio). */
  getVolume(source: string): Promise<AppVolume | null>;
  setVolume(source: string, change: { level?: number; muted?: boolean }): Promise<AppVolume | null>;
  clearNotifications(): void;
  dismissClaude(id: string): void;
  copyClipboard(id: string): void;
  removeClipboard(id: string): void;
  clearClipboard(): void;
}

