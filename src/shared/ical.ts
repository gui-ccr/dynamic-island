// Leitura do link iCal (Google Agenda, Outlook, iCloud) em eventos de hoje e amanhã.
// Eventos recorrentes, ocorrências remarcadas e fusos ficam por conta da ical.js.
// Roda na interface: o processo nativo só baixa o texto do .ics.
import ICAL from 'ical.js';
import type { CalendarEvent } from './types';

/** Janela de eventos: desde 1 h atrás até o fim de amanhã. */
const PAST_MS = 60 * 60 * 1000;
/** Contadas desde o começo da série: um evento diário de anos atrás passa de mil. */
const MAX_OCCURRENCES = 5000;
const MEETING_URL = /https:\/\/(?:meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|[\w-]+\.zoom\.us|zoom\.us)\/[^\s"<>)\\]+/i;

function windowEnd(now: number): number {
  const end = new Date(now);
  end.setDate(end.getDate() + 2);
  end.setHours(0, 0, 0, 0);
  return end.getTime();
}

function meetingLink(...texts: (string | null | undefined)[]): string | null {
  for (const text of texts) {
    const match = text ? MEETING_URL.exec(text) : null;
    if (match) return match[0];
  }
  return null;
}

/** Converte o texto .ics em eventos dentro da janela (padrão: de 1 h atrás até o fim de amanhã). */
export function parseCalendar(
  ics: string,
  now = Date.now(),
  range: { from: number; to: number } = { from: now - PAST_MS, to: windowEnd(now) }
): CalendarEvent[] {
  const root = new ICAL.Component(ICAL.parse(ics));
  for (const tz of root.getAllSubcomponents('vtimezone')) ICAL.TimezoneService.register(tz);

  const { from, to } = range;
  const events: CalendarEvent[] = [];

  // Ocorrências alteradas de eventos recorrentes vêm como VEVENT com RECURRENCE-ID.
  const vevents = root.getAllSubcomponents('vevent');
  const masters = new Map<string, ICAL.Event>();
  const exceptions: ICAL.Component[] = [];
  for (const vevent of vevents) {
    if (vevent.hasProperty('recurrence-id')) exceptions.push(vevent);
    else {
      const event = new ICAL.Event(vevent);
      masters.set(event.uid, event);
    }
  }
  for (const exception of exceptions) {
    const master = masters.get(String(exception.getFirstPropertyValue('uid')));
    if (master) master.relateException(exception);
  }

  const push = (event: ICAL.Event, start: ICAL.Time, end: ICAL.Time) => {
    const startMs = start.toJSDate().getTime();
    const endMs = end.toJSDate().getTime();
    if (endMs < from || startMs > to) return;
    if (String(event.component.getFirstPropertyValue('status') ?? '').toUpperCase() === 'CANCELLED') return;
    const description = String(event.description ?? '');
    const url = String(event.component.getFirstPropertyValue('url') ?? '');
    events.push({
      id: `${event.uid}:${startMs}`,
      title: event.summary || '(sem título)',
      start: startMs,
      end: endMs,
      allDay: start.isDate,
      location: String(event.location ?? ''),
      meetingUrl: meetingLink(event.location, url, description),
    });
  };

  for (const event of masters.values()) {
    if (!event.isRecurring()) {
      push(event, event.startDate, event.endDate);
      continue;
    }
    const iterator = event.iterator();
    for (let i = 0, next = iterator.next(); next && i < MAX_OCCURRENCES; i++, next = iterator.next()) {
      if (next.toJSDate().getTime() > to) break;
      const details = event.getOccurrenceDetails(next);
      push(details.item, details.startDate, details.endDate);
    }
  }

  return events.sort((a, b) => a.start - b.start);
}
