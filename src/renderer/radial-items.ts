// O que cabe no menu radial. O id é o mesmo de radial.rs, que decide o que abrir.
import type { IconName } from './icons';
import { get } from './store';

export type Item = [id: string, label: string, icon: IconName];

export const APPS: Item[] = [
  ['maestri', 'Maestri', 'terminal'],
  ['passwords', 'Senhas (KeePassXC)', 'key'],
  ['explorer', 'Explorador', 'folder'],
  ['downloads', 'Downloads', 'download'],
  ['desktop', 'Área de trabalho', 'home'],
  ['documents', 'Documentos', 'file'],
  ['trash', 'Lixeira', 'trash'],
  ['google', 'Google', 'globe'],
  ['youtube', 'YouTube', 'play'],
  ['gmail', 'Gmail', 'mail'],
  ['whatsapp', 'WhatsApp', 'chat'],
  ['chatgpt', 'ChatGPT', 'spark'],
  ['claude', 'Claude', 'spark'],
  ['spotify', 'Spotify', 'music'],
  ['steam', 'Steam', 'game'],
  ['calculator', 'Calculadora', 'calculator'],
  ['clock', 'Relógio', 'clock'],
  ['photos', 'Fotos', 'image'],
];
export const SETTINGS: Item[] = [
  ['wifi', 'Wi-Fi', 'wifi'],
  ['bluetooth', 'Bluetooth', 'bluetooth'],
  ['sound', 'Som', 'volume'],
  ['display', 'Tela', 'pc'],
  ['power', 'Energia', 'bolt'],
  ['lock', 'Bloquear o PC', 'lock'],
  ['settings', 'Configurações', 'settings'],
  ['update', 'Atualizações', 'refresh'],
];
export const TOOLS: Item[] = [
  ['capture', 'Captura de tela', 'camera'],
  ['mode', 'Trocar de modo', 'swap'],
  ['panel:pc', 'Meu PC', 'pc'],
  ['panel:routine', 'Rotina', 'routine'],
  ['panel:mind', 'Mapa mental', 'mind'],
  ['panel:bot', 'Bot', 'bot'],
  ['apps', 'Programas instalados', 'grid'],
  ['storage', 'Armazenamento', 'shelf'],
  ['panel:radial', 'Editar este menu', 'pencil'],
];
export const ALL = [...APPS, ...SETTINGS, ...TOOLS];
/** Itens de um menu de ações: anel do mouse e cartão do Início. */
export const MAX_FAVORITES = 10;

export interface RadialConfig {
  on: boolean;
  shortcut: string;
  favorites: string[];
}

export const radialConfig = (): RadialConfig => ({
  on: true,
  shortcut: 'Alt+Q',
  favorites: ['explorer', 'downloads', 'google', 'spotify', 'whatsapp', 'maestri', 'passwords', 'capture', 'calculator', 'panel:routine'],
  ...get<Partial<RadialConfig>>('radial', {}),
});
