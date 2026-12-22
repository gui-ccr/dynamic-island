// Tipos e textos do PC, usados pela aba PC do painel e pelo Início da ilha.
export interface PcStats {
  cpu: number;
  memory: { used: number; total: number };
  disks: { name: string; total: number; free: number }[];
  down: number;
  up: number;
  uptime: number;
  apps: { exe: string; cpu: number; memory: number }[];
}
export interface Plan {
  id: string;
  name: string;
  active: boolean;
}
export type PowerKind = 'shutdown' | 'restart' | 'sleep';
export interface Schedule {
  kind: PowerKind;
  at: number;
}

const GB = 1024 ** 3;
const comma = (n: number, digits = 1) => n.toFixed(digits).replace('.', ',');
export const size = (b: number) => (b >= 100 * GB ? `${Math.round(b / GB)} GB` : b >= GB ? `${comma(b / GB)} GB` : `${Math.round(b / 1024 ** 2)} MB`);
export const speed = (b: number) => (b >= 1e6 ? `${comma(b / 1e6)} MB/s` : `${Math.round(b / 1e3)} KB/s`);
export const appName = (exe: string) => exe.replace(/\.exe$/i, '').replace(/^./, (c) => c.toUpperCase());
export function uptime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  return hours >= 24 ? `${Math.floor(hours / 24)}d ${hours % 24}h` : `${hours}h ${Math.floor((seconds % 3600) / 60)}min`;
}
