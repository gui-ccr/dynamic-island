// Aba PC: uso ao vivo, programas pesados, limpeza, plano de energia e desligamento programado.
import { h, replace, type Child } from './dom';
import { icon } from './icons';
import { draw, toast } from './panel';
import { appName, size, speed, uptime, type PcStats as Stats, type Plan, type PowerKind as Kind, type Schedule } from './pc-format';
import { listen, native } from './store';


const KINDS: [Kind, string, string][] = [
  ['shutdown', 'Desligar', 'desliga'],
  ['restart', 'Reiniciar', 'reinicia'],
  ['sleep', 'Suspender', 'suspende'],
];

let stats: Stats | null = null;
let history: number[] = [];
let temp: { bytes: number; files: number } | null = null;
let plans: Plan[] = [];
let schedule: Schedule | null = null;
let kind: Kind = 'shutdown';
let armed = '';
let cleaning = false;
let timer: number | undefined;

/** Comando que pode falhar com uma explicação: mostra a mensagem. */
async function attempt<T>(command: string, args: Record<string, unknown>): Promise<T | undefined> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(command, args).catch((error) => {
    toast(String(error));
    return undefined;
  });
}

const small = (text: string, cls = '') => h('div', { class: `s ${cls}`, text });
const card = (cls: string, ...children: Child[]) => h('section', { class: `rc ${cls}` }, ...children);
const button = (text: string, cls: string, run: () => void) => h('button', { class: cls, text, attrs: { type: 'button' }, on: { click: run } });
const bar = (value: number) => h('div', { class: 'bar', css: { '--p': String(Math.max(0, Math.min(1, value))) } });

/** Segundo toque confirma; sem ele, desarma sozinho. */
function confirmTap(id: string, message: string): boolean {
  if (armed === id) {
    armed = '';
    return true;
  }
  armed = id;
  toast(message);
  window.setTimeout(() => {
    if (armed === id) armed = '';
  }, 4000);
  return false;
}

function live(): HTMLElement[] {
  const s = stats;
  if (!s) return [card('dark wide', small('Lendo o PC…'))];
  const memory = s.memory.used / s.memory.total;
  const hours = Math.floor(s.uptime / 3600);
  const close = (exe: string) => {
    if (!confirmTap(`close ${exe}`, `Toque de novo para fechar ${appName(exe)}`)) return;
    void attempt('pc_close_app', { exe }).then(() => window.setTimeout(() => void tick(), 800));
  };
  return [
    card(
      'dark wide',
      h('div', { class: 'row' }, h('div', {}, h('b', { class: 't', text: 'Processador' }), small('Último minuto')), h('b', { class: 'big acc-text', text: `${Math.round(s.cpu)}%` })),
      h('div', { class: 'spark' }, ...Array.from({ length: 30 }, (_, i) => h('i', { css: { '--h': String(Math.max(0.04, (history[history.length - 30 + i] ?? 0) / 100)) } })))
    ),
    card('light', small('Memória'), h('b', { class: 'big', text: `${Math.round(memory * 100)}%` }), h('div', {}, bar(memory), small(`${size(s.memory.used)} de ${size(s.memory.total)}`))),
    card('light', small('Internet'), h('div', {}, h('b', { class: 'big2', text: speed(s.down) }), small('baixando')), h('div', {}, h('b', { class: 't2', text: speed(s.up) }), small('enviando'))),
    card('dark', small('Ligado há'), h('b', { class: 'big2', text: uptime(s.uptime) }), small(hours >= 72 ? 'Reiniciar pode ajudar' : 'Tudo certo')),
    card(
      'light',
      small('Armazenamento'),
      ...s.disks.slice(0, 3).map((d) => h('div', {}, h('div', { class: 'row' }, h('b', { text: d.name }), small(`${size(d.free)} livres`)), bar(1 - d.free / d.total)))
    ),
    card(
      'dark wide tall1',
      h('div', {}, h('b', { class: 't', text: 'Programas mais pesados' }), small('Por memória')),
      h(
        'div',
        { class: 'list' },
        ...s.apps.map((a) =>
          h('div', { class: 'app-row' }, h('b', { text: appName(a.exe) }), small(`${Math.round(a.cpu)}% CPU`), small(size(a.memory)), h('button', { class: 'ib ghost', title: `Fechar ${appName(a.exe)}`, attrs: { type: 'button', 'aria-label': `Fechar ${appName(a.exe)}` }, on: { click: () => close(a.exe) } }, icon('x')))
        )
      )
    ),
  ];
}

function cleanCard(): HTMLElement {
  const clean = () => {
    if (cleaning || !temp?.files || !confirmTap('temp', 'Toque de novo para confirmar a limpeza')) return;
    cleaning = true;
    draw();
    void native<{ bytes: number; files: number }>('pc_temp', { delete: true }).then(async (done) => {
      cleaning = false;
      if (done) toast(`Liberei ${size(done.bytes)} (${done.files.toLocaleString('pt-BR')} arquivos).`);
      temp = (await native<{ bytes: number; files: number }>('pc_temp', { delete: false })) ?? null;
      draw();
    });
  };
  return card(
    'lime wide',
    h('div', {}, h('b', { class: 't', text: 'Limpeza' }), small('Temporários parados há mais de 24 horas')),
    h('b', { class: 'big', text: cleaning ? 'Limpando…' : temp ? size(temp.bytes) : 'Medindo…' }),
    h('div', { class: 'two' }, button('Limpar temporários', 'on', clean), button('Esvaziar lixeira', '', () => void native('pc_empty_bin')))
  );
}

function energyCard(): HTMLElement {
  return card(
    'light wide',
    h('div', {}, h('b', { class: 't', text: 'Energia' }), small('Plano do Windows')),
    h(
      'div',
      { class: 'plans' },
      ...plans.slice(0, 4).map((p) =>
        button(p.name, p.active ? 'on' : '', () => {
          void attempt<Plan[]>('pc_set_plan', { plan: p.id }).then((next) => {
            if (next) plans = next;
            draw();
          });
        })
      )
    )
  );
}

function scheduleCard(): HTMLElement {
  const send = (minutes: number) =>
    void attempt<Schedule | null>('pc_schedule', { kind, minutes }).then((next) => {
      if (next === undefined) return;
      schedule = next;
      draw();
    });
  if (schedule) {
    const at = new Date(schedule.at);
    const verb = KINDS.find((k) => k[0] === schedule?.kind)?.[2];
    return card(
      'dark wide4',
      h('div', {}, h('b', { class: 't', text: `O PC ${verb} às ${at.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` }), small('Aviso 1 minuto antes. Se houver algo por salvar, o Windows pergunta.')),
      h('b', { class: 'big acc-text js-left', text: leftText() }),
      h('div', { class: 'chips' }, button('+15 min', 'tp', () => { kind = (schedule as Schedule).kind; send(Math.min(1440, Math.ceil(((schedule as Schedule).at - Date.now()) / 60_000) + 15)); }), button('Cancelar', 'tp on', () => send(0)))
    );
  }
  return card(
    'dark wide4',
    h('div', { class: 'row' }, h('div', {}, h('b', { class: 't', text: 'Desligamento programado' }), small('O app precisa ficar aberto')), h('div', { class: 'seg' }, ...KINDS.map(([id, label]) => button(label, kind === id ? 'on' : '', () => { kind = id; draw(); })))),
    h('div', { class: 'chips' }, ...([[15, '15 min'], [30, '30 min'], [60, '1 hora'], [120, '2 horas'], [240, '4 horas']] as [number, string][]).map(([m, label]) => button(label, 'tp', () => send(m))))
  );
}

function leftText(): string {
  const s = Math.max(0, Math.round(((schedule?.at ?? 0) - Date.now()) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

const liveBox = h('div', { class: 'pc-live' });

export function pcScene(): HTMLElement {
  replace(liveBox, ...live());
  return h('div', { class: 'rg' }, liveBox, cleanCard(), energyCard(), scheduleCard());
}

async function tick(): Promise<void> {
  const next = await native<Stats>('pc_stats');
  if (!next || timer === undefined) return;
  stats = next;
  history = [...history, next.cpu].slice(-30);
  replace(liveBox, ...live());
  const left = document.querySelector('.js-left');
  if (left) left.textContent = leftText();
}

export function startPc(): void {
  if (timer !== undefined) return;
  timer = window.setInterval(() => void tick(), 2000);
  void tick();
  void native<{ plans: Plan[]; schedule: Schedule | null }>('pc_energy').then((e) => {
    plans = e?.plans ?? [];
    schedule = e?.schedule ?? null;
    draw();
  });
  void native<{ bytes: number; files: number }>('pc_temp', { delete: false }).then((t) => {
    temp = t ?? null;
    draw();
  });
}

export function stopPc(): void {
  window.clearInterval(timer);
  timer = undefined;
}

void listen<Schedule | null>('pc:schedule', ({ payload }) => {
  schedule = payload;
  if (timer !== undefined) draw();
});
