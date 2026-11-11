// Mensagens do relógio: saudação com o seu nome e uma frase que muda com o horário,
// o dia da semana e o que está acontecendo (agentes, música).
import { greeting } from './format';

export interface MessageContext {
  name: string;
  now: Date;
  /** Agentes do Claude esperando você. */
  waiting: number;
  /** Agentes do Claude trabalhando. */
  working: number;
  /** Artista tocando agora, se houver. */
  artist: string | null;
}

const BY_PERIOD: Record<'night' | 'morning' | 'afternoon' | 'evening', string[]> = {
  night: [
    'Já passou da meia-noite. Que tal descansar?',
    'Codando de madrugada? Lembra de beber água.',
    'O código ainda vai estar aqui amanhã.',
  ],
  morning: [
    'Café primeiro, código depois.',
    'Que seu dia seja produtivo.',
    'Bom começo de dia pra você.',
    'Uma tarefa de cada vez.',
  ],
  afternoon: [
    'Uma pausa de 5 minutos faz bem.',
    'Hidrate-se!',
    'Tarde produtiva pela frente.',
    'Levanta e estica um pouco as costas.',
  ],
  evening: [
    'Hora de desacelerar.',
    'Fechando o dia com chave de ouro?',
    'Não esquece de descansar.',
    'Bom trabalho hoje.',
  ],
};

function period(hour: number): keyof typeof BY_PERIOD {
  if (hour < 5) return 'night';
  if (hour < 12) return 'morning';
  if (hour < 18) return 'afternoon';
  return 'evening';
}

function byDay(now: Date): string[] {
  const day = now.getDay();
  const hour = now.getHours();
  if (day === 1 && hour < 12) return ['Segunda-feira: semana nova, metas novas.'];
  if (day === 5) return ['Sextou! Falta pouco pro fim de semana.'];
  if (day === 6) return ['Sábado: aproveite o fim de semana.'];
  if (day === 0) return ['Domingo é dia de recarregar.'];
  return [];
}

export function clockGreeting(ctx: MessageContext): string {
  const base = greeting(ctx.now);
  return ctx.name ? `${base}, ${ctx.name}` : base;
}

/** Frase do momento. Muda a cada 2 minutos; o contexto atual tem prioridade. */
export function clockMessage(ctx: MessageContext): string {
  if (ctx.waiting > 0) {
    return ctx.waiting === 1 ? 'Um agente do Claude está esperando você.' : `${ctx.waiting} agentes do Claude esperando você.`;
  }

  const pool = [...byDay(ctx.now), ...BY_PERIOD[period(ctx.now.getHours())]];
  if (ctx.working > 0) {
    pool.unshift(
      ctx.working === 1
        ? 'Seu agente está trabalhando. Pode pegar um café.'
        : `${ctx.working} agentes trabalhando por você.`
    );
  }
  if (ctx.artist) pool.push(`Tocando ${ctx.artist}. Boa escolha.`);

  const slot = Math.floor(ctx.now.getTime() / 120_000);
  return pool[slot % pool.length];
}
