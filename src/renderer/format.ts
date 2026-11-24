const timeFmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDateFmt = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', day: 'numeric' });

export const clockTime = (date = new Date()): string => timeFmt.format(date);

export const seconds = (date = new Date()): string => date.getSeconds().toString().padStart(2, '0');

export function longDate(date = new Date()): string {
  const text = dateFmt.format(date);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Ex.: "ter. 10" */
export const shortDate = (date = new Date()): string => shortDateFmt.format(date).replace(',', '');

export function greeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 5) return 'Boa madrugada';
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

/** 3:07 */
export function duration(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(total / 60)}:${(total % 60).toString().padStart(2, '0')}`;
}

/** "agora", "5 min", "2 h", "ontem" ou a data. */
export function relative(time: number, now = Date.now()): string {
  const diff = Math.max(0, now - time);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  if (hours < 48) return 'ontem';
  return new Date(time).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });
}

/** Tamanho em bytes: "512 KB", "3.4 MB". */
export function bytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${Math.round(value / 1024)} KB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${(value / 1024 ** 3).toFixed(1)} GB`;
}

/** Duração em segundos como "3 h 20 min" ou "45 min". */
export function hoursMinutes(totalSeconds: number): string {
  const minutes = Math.round(totalSeconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

/** Tempo restante até `until`: "25 s", "1:40". */
export function remaining(until: number, now = Date.now()): string {
  const secs = Math.max(0, Math.ceil((until - now) / 1000));
  return secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)}:${(secs % 60).toString().padStart(2, '0')}`;
}

const weekdayFmt = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' });
const monthFmt = new Intl.DateTimeFormat('pt-BR', { month: 'short' });

/** Data do topo da ilha aberta: "SEG 24 NOV". */
export function topDate(date = new Date()): string {
  const clean = (text: string) => text.replace('.', '').slice(0, 3).toUpperCase();
  return `${clean(weekdayFmt.format(date))} ${date.getDate().toString().padStart(2, '0')} ${clean(monthFmt.format(date))}`;
}

/** Cronômetro: "0:04", "12:30", "1:02:03". */
export function stopwatch(since: number, now = Date.now()): string {
  const secs = Math.max(0, Math.floor((now - since) / 1000));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = (secs % 60).toString().padStart(2, '0');
  return h ? `${h}:${m.toString().padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Tempo decorrido curto: "12s", "4m", "1h 20m". */
export function elapsed(since: number, now = Date.now()): string {
  const secs = Math.max(0, Math.floor((now - since) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}
