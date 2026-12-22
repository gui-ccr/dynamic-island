// Regras do bot sem tela: horários, contagem de uso e a vigia do PC. Testável no Node.
const minutesOf = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
};

/** `from` maior que `to` atravessa a meia-noite (22:00 às 06:00). */
export function inWindow(now: string, from: string, to: string): boolean {
  return from <= to ? now >= from && now <= to : now >= from || now <= to;
}

/** Já deu a hora, com tolerância: o PC pode ter acordado um pouco depois. */
export function isDue(now: string, at: string, grace = 30): boolean {
  const late = minutesOf(now) - minutesOf(at);
  return late >= 0 && late <= grace;
}

export interface WatchSample {
  /** Bytes por segundo baixando. */
  down: number;
  /** Programa vigiado: existe? e uso (100 = um núcleo). */
  program: [exists: boolean, cpu: number] | null;
  foreground: string;
  temperature: number | null;
  battery: [percent: number, charging: boolean] | null;
}
export interface WatchOptions {
  download: boolean;
  program: string;
  /** Minutos; 0 = desligado. */
  sameApp: number;
  heat: boolean;
}
export type Alert =
  | { kind: 'download' }
  | { kind: 'program' }
  | { kind: 'sameApp'; app: string; minutes: number }
  | { kind: 'hot'; value: number }
  | { kind: 'battery'; value: number };

const MB = 1_000_000;
const HEAT_REPEAT = 30 * 60_000;

/** Conta por quanto tempo uma condição vale sem parar. */
class Held {
  private since: number | null = null;
  check(now: number, on: boolean): number {
    if (!on) this.since = null;
    else this.since ??= now;
    return this.since === null ? 0 : now - this.since;
  }
}

/** Recebe uma leitura a cada poucos segundos e devolve só o que merece aviso. */
export class Watcher {
  private fast = new Held();
  private slow = new Held();
  private downloading = false;
  private busy = new Held();
  private calm = new Held();
  private working = false;
  private program = '';
  private app = '';
  private appMs = 0;
  private last = 0;
  private quietUntil: Record<string, number> = {};

  feed(now: number, idleSeconds: number, s: WatchSample, o: WatchOptions): Alert[] {
    const alerts: Alert[] = [];
    // Buraco grande entre leituras (PC dormiu): não conta como uso.
    const step = Math.min(now - (this.last || now), 30_000);
    this.last = now;

    if (this.fast.check(now, s.down > MB) >= 30_000) this.downloading = true;
    if (this.slow.check(now, s.down < 60_000) >= 20_000 && this.downloading) {
      this.downloading = false;
      if (o.download) alerts.push({ kind: 'download' });
    }

    if (o.program !== this.program) {
      this.program = o.program;
      this.working = false;
      this.busy = new Held();
      this.calm = new Held();
    }
    if (o.program && s.program) {
      const [exists, cpu] = s.program;
      if (this.busy.check(now, exists && cpu >= 50) >= 30_000) this.working = true;
      const calm = this.calm.check(now, !exists || cpu < 15);
      if (this.working && (!exists || calm >= 20_000)) {
        this.working = false;
        alerts.push({ kind: 'program' });
      }
    }

    if (s.foreground !== this.app) {
      this.app = s.foreground;
      this.appMs = 0;
    } else if (idleSeconds < 300) {
      this.appMs += step;
    } else {
      this.appMs = 0;
    }
    if (o.sameApp && this.app && this.appMs >= o.sameApp * 60_000) {
      this.appMs = 0;
      alerts.push({ kind: 'sameApp', app: this.app, minutes: o.sameApp });
    }

    const again = (key: string) => {
      if ((this.quietUntil[key] ?? 0) > now) return false;
      this.quietUntil[key] = now + HEAT_REPEAT;
      return true;
    };
    if (o.heat && s.temperature !== null && s.temperature >= 90 && again('hot')) alerts.push({ kind: 'hot', value: Math.round(s.temperature) });
    if (o.heat && s.battery && !s.battery[1] && s.battery[0] <= 15 && again('battery')) alerts.push({ kind: 'battery', value: s.battery[0] });
    return alerts;
  }
}
