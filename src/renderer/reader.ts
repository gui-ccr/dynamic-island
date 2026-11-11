// Card separado para ler a conversa de uma sessão do Claude e responder.
//
// O campo de resposta é criado uma vez e nunca é recriado enquanto você digita: só o
// cabeçalho e a conversa se atualizam. Assim nada pula e o texto não se perde.
import type { ClaudeHistoryItem, ClaudeSession, ClaudeStatus } from '../shared/types';
import { h, replace } from './dom';
import * as fmt from './format';
import { icon } from './icons';
import { mascot, sessionColor } from './mascot';
import { api } from './platform';

const sessionId = new URLSearchParams(location.search).get('session') ?? '';

const root = document.getElementById('reader') as HTMLElement;
const headEl = document.getElementById('r-head') as HTMLElement;
const chatEl = document.getElementById('r-chat') as HTMLElement;
const footEl = document.getElementById('r-foot') as HTMLElement;

const LABEL: Record<ClaudeStatus, string> = {
  working: 'Trabalhando',
  waiting: 'Precisa de você',
  done: 'Concluído',
  idle: 'Ocioso',
};

let session: ClaudeSession | null = null;
let hooksConnected = false;
let history: ClaudeHistoryItem[] | null = null;
let lastHeadKey = '';
let lastChatKey = '';
let lastFootKey = '';
let lastUpdatedAt = 0;
let chatShown = false;
let sentAt = 0;

// Campo de resposta: um só, reaproveitado.
const textarea = h('textarea', {
  class: 'r-text',
  attrs: { placeholder: 'Escreva a próxima instrução para o Claude…', rows: '3', 'aria-label': 'Resposta' },
  on: {
    keydown: (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        send();
      }
    },
    input: () => autosize(),
  },
});

function autosize(): void {
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.min(180, textarea.scrollHeight)}px`;
}

function send(): void {
  const text = textarea.value.trim();
  if (!text || session?.pending?.kind !== 'reply') return;
  api.respondClaude(sessionId, { action: 'reply', text });
  textarea.value = '';
  autosize();
  sentAt = Date.now();
}

function button(label: string, kind: string, run: () => void): HTMLElement {
  return h('button', { class: `btn ${kind}`, text: label, attrs: { type: 'button' }, on: { click: run } });
}

function countdown(expiresAt: number): HTMLElement {
  return h('span', {
    class: 'c-countdown',
    title: 'Depois disso, a pergunta volta para o terminal',
    attrs: { 'data-until': String(expiresAt) },
    text: fmt.remaining(expiresAt),
  });
}

// ------------------------------------------------------------------ Partes da tela

function renderHead(): void {
  const key = JSON.stringify([session?.status, session?.activity, session?.project]);
  if (key === lastHeadKey) return;
  lastHeadKey = key;

  const close = h(
    'button',
    {
      class: 'icon-btn',
      title: 'Fechar (Esc)',
      attrs: { type: 'button', 'aria-label': 'Fechar' },
      on: { click: () => api.closeClaudeReader() },
    },
    icon('x')
  );

  if (!session) {
    replace(headEl, h('div', { class: 'r-title' }, h('div', { class: 'r-project', text: 'Sessão encerrada' })), close);
    return;
  }
  replace(
    headEl,
    mascot(session.status, sessionColor(session.id)),
    h(
      'div',
      { class: 'r-title' },
      h(
        'div',
        { class: 'r-project' },
        h('span', { text: session.project, title: session.cwd }),
        h('span', { class: `c-pill`, text: LABEL[session.status] })
      ),
      h('div', { class: 'r-sub', text: session.activity, title: session.activity })
    ),
    close
  );
  root.className = `status-${session.status}`;
}

function renderChat(): void {
  const items = history ?? [];
  // Se o transcript ainda não tem a última resposta, mostra a que veio do hook.
  const last = session?.lastMessage;
  const showLast = last && !items.some((item) => item.role === 'assistant' && item.text.trim() === last.trim());
  const key = JSON.stringify([items.length, items[items.length - 1]?.time, items[items.length - 1]?.text.length, showLast ? last?.length : 0]);
  if (key === lastChatKey) return;
  lastChatKey = key;

  const atBottom = chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < 60;
  const bubbles = items.map((item) =>
    h(
      'div',
      { class: `bubble ${item.role}` },
      h('div', { class: 'bubble-text', text: item.text }),
      item.time !== null && h('div', { class: 'bubble-time', text: fmt.clockTime(new Date(item.time)) })
    )
  );
  if (showLast) bubbles.push(h('div', { class: 'bubble assistant' }, h('div', { class: 'bubble-text', text: last })));

  if (history === null) replace(chatEl, h('div', { class: 'r-empty', text: 'Carregando conversa…' }));
  else if (!bubbles.length) replace(chatEl, h('div', { class: 'r-empty', text: 'Ainda não há mensagens para mostrar.' }));
  else replace(chatEl, ...bubbles);

  // Fica no fim só na primeira vez ou se você já estava lá (não interrompe a leitura).
  if (atBottom || !chatShown) chatEl.scrollTop = chatEl.scrollHeight;
  if (history !== null) chatShown = true;
}

function renderFoot(): void {
  const pending = session?.pending ?? null;
  const key = JSON.stringify([session ? 'on' : 'off', pending?.kind, pending?.expiresAt, hooksConnected, session?.status, sentAt > 0]);
  if (key === lastFootKey) return;
  lastFootKey = key;

  if (!session) {
    replace(footEl, h('div', { class: 'r-note', text: 'Esta sessão foi fechada.' }));
    return;
  }

  if (pending?.kind === 'permission') {
    replace(
      footEl,
      h('div', { class: 'r-label', text: 'O Claude pede permissão para:' }),
      h('div', { class: 'r-ask', text: pending.detail }),
      h(
        'div',
        { class: 'r-row' },
        button('Permitir', 'primary', () => api.respondClaude(sessionId, { action: 'allow' })),
        button('Negar', 'danger', () => api.respondClaude(sessionId, { action: 'deny' })),
        button('Responder no terminal', 'ghost', () => api.respondClaude(sessionId, { action: 'skip' })),
        countdown(pending.expiresAt)
      )
    );
    return;
  }

  if (pending?.kind === 'reply') {
    replace(
      footEl,
      textarea,
      h(
        'div',
        { class: 'r-row' },
        button('Enviar', 'primary', send),
        button('Dispensar', 'ghost', () => api.respondClaude(sessionId, { action: 'skip' })),
        h('span', { class: 'r-hint', text: 'Ctrl+Enter envia' }),
        countdown(pending.expiresAt)
      )
    );
    window.setTimeout(() => textarea.focus(), 50);
    return;
  }

  if (!hooksConnected) {
    replace(
      footEl,
      h(
        'div',
        { class: 'r-note' },
        'Para responder por aqui, ',
        h('button', {
          class: 'link-btn',
          text: 'conecte ao Claude Code',
          attrs: { type: 'button' },
          on: { click: () => api.connectClaude(true) },
        }),
        ' (Configurações → Claude).'
      )
    );
    return;
  }

  replace(
    footEl,
    sentAt && Date.now() - sentAt < 15_000 && session.status === 'working'
      ? h('div', { class: 'r-sent', text: 'Resposta enviada. O Claude está trabalhando nela.' })
      : h('div', {
          class: 'r-note',
          text:
            session.status === 'working'
              ? 'Trabalhando… quando ele terminar ou pedir permissão, você responde aqui.'
              : 'Você pode responder aqui assim que ele terminar uma tarefa ou pedir permissão.',
        })
  );
}

function render(): void {
  if (session) root.style.setProperty('--m-color', sessionColor(session.id));
  renderHead();
  renderChat();
  renderFoot();
}

async function loadHistory(): Promise<void> {
  try {
    history = await api.claudeHistory(sessionId);
  } catch {
    history = [];
  }
  render();
}

function applySessions(sessions: ClaudeSession[]): void {
  session = sessions.find((s) => s.id === sessionId) ?? null;
  if (session && session.updatedAt !== lastUpdatedAt) {
    lastUpdatedAt = session.updatedAt;
    void loadHistory();
  }
  render();
}

async function start(): Promise<void> {
  const init = await api.init();
  hooksConnected = init.claudeHooks;
  applySessions(init.claude);
  api.onClaude(applySessions);
  api.onClaudeHooks((installed) => {
    hooksConnected = installed;
    render();
  });
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') api.closeClaudeReader();
});

setInterval(() => {
  document.querySelectorAll<HTMLElement>('[data-until]').forEach((el) => {
    el.textContent = fmt.remaining(Number(el.dataset.until));
  });
}, 1000);

void start();
