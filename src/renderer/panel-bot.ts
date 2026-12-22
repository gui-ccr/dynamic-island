// Aba do bot: Personalizar, Funções e Memória, mais a coluna com o estado dele na tela.
import { getCurrentWindow } from '@tauri-apps/api/window';
import { embedded } from './embed';
import {
  ACCESSORIES,
  COLORS,
  EYES,
  GAMES,
  MOODS,
  accent,
  botArt,
  botConfig,
  saveBot,
  type BotConfig,
  type Corner,
  type Look,
  type Mood,
} from './bot-core';
import { h, type Child } from './dom';
import { icon } from './icons';
import { draw, toast } from './panel';
import { newId } from './routine';
import { emit, get, native, set } from './store';

interface Memory {
  id: string;
  text: string;
  group: string;
  at: number;
}

type Sub = 'look' | 'jobs' | 'memory';

const SUBS: [Sub, string][] = [
  ['look', 'Personalizar'],
  ['jobs', 'Funções'],
  ['memory', 'Memória'],
];
const GROUPS: [string, string][] = [
  ['Pessoal', '#c8f169'],
  ['Trabalho', '#86acd2'],
  ['PC', '#e08450'],
  ['Preferência', '#c4b38f'],
];
const SPOTS: [Corner, string, string][] = [
  ['tl', '6%', '10%'],
  ['t', '46%', '12%'],
  ['tr', '86%', '10%'],
  ['l', '6%', '42%'],
  ['r', '86%', '42%'],
  ['bl', '6%', '74%'],
  ['b', '46%', '74%'],
  ['br', '86%', '74%'],
];

const ui = { sub: 'look' as Sub, mood: 'happy' as Mood, programs: null as string[] | null, wipe: false };

const look = (c: BotConfig): Look => ({ color: c.color, eyes: c.eyes, accessory: c.accessory });
const memories = () => get<Memory[]>('memory', []);
const duration = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${min % 60 ? min % 60 : ''}`);
const appName = (exe: string) => exe.replace(/\.exe$/i, '').replace(/^./, (c) => c.toUpperCase());

function save(patch: Partial<BotConfig>): void {
  saveBot(patch);
  draw();
}

// ------------------------------------------------------------------ Peças

const lab = (text: string) => h('div', { class: 'lab', text });
const box = (...children: Child[]) => h('section', { class: 'box' }, ...children);
const heading = (text: string, detail?: Child) => h('div', { class: 'row' }, h('b', { text }), typeof detail === 'string' ? h('span', { class: 'lab', text: detail }) : detail);

function chip(text: string, on: boolean, run: () => void): HTMLElement {
  return h('button', { class: `tp${on ? ' on' : ''}`, text, attrs: { type: 'button' }, on: { click: run } });
}

function choices<T extends string | number>(options: [T, string][], current: T, pick: (value: T) => void): HTMLElement {
  return h('div', { class: 'chips' }, ...options.map(([value, label]) => chip(label, value === current, () => pick(value))));
}

function switchRow(text: string, detail: string, on: boolean, change: (on: boolean) => void): HTMLElement {
  return h(
    'button',
    { class: 'line', attrs: { type: 'button', role: 'switch', 'aria-checked': String(on) }, on: { click: () => change(!on) } },
    h('div', {}, h('div', { text }), lab(detail)),
    h('span', { class: `sw${on ? ' on' : ''}` }, h('i'))
  );
}

function input(value: string, name: string, change?: (value: string) => void, attrs: Record<string, string> = {}): HTMLInputElement {
  const el = h('input', { class: 'fi', attrs: { type: 'text', 'aria-label': name, spellcheck: 'false', ...attrs } });
  el.value = value;
  if (change) {
    el.addEventListener('change', () => change(el.value.trim()));
    el.addEventListener('keydown', (e) => e.key === 'Enter' && el.blur());
  }
  return el;
}

const remove = (label: string, run: () => void) => h('button', { class: 'bin', title: label, attrs: { type: 'button', 'aria-label': label }, on: { click: run } }, icon('trash'));
const local = (text: string) => h('span', { class: 'local' }, icon('lock'), text);

// ------------------------------------------------------------------ Personalizar

function lookTab(c: BotConfig): HTMLElement {
  const moods = MOODS.map(([mood, label]) =>
    chip(label, ui.mood === mood, () => {
      ui.mood = mood;
      draw();
    })
  );
  return h(
    'div',
    { class: 'look' },
    h('section', { class: 'box stage' }, botArt({ ...look(c), mood: ui.mood }, 'big'), h('div', { class: 'name' }, h('b', { text: c.name }), lab('Seu ajudante na tela')), h('div', { class: 'chips center' }, ...moods)),
    h(
      'div',
      { class: 'col' },
      box(heading('Nome', 'Aparece no balão e na aba'), input(c.name, 'Nome do bot', (v) => save({ name: v || 'Nino' }), { maxlength: '20' })),
      box(
        heading('Cor do corpo', COLORS.find((x) => x[0] === c.color)?.[1]),
        h(
          'div',
          { class: 'swatches' },
          ...COLORS.map(([id, label, top, bottom]) =>
            h('button', { class: c.color === id ? 'on' : '', title: label, css: { background: `linear-gradient(${top}, ${bottom})` }, attrs: { type: 'button', 'aria-label': label }, on: { click: () => save({ color: id }) } })
          )
        )
      ),
      box(
        heading('Cor dos olhos', 'O primeiro segue a cor do tema'),
        h(
          'div',
          { class: 'swatches' },
          ...EYES.map(([id, color]) =>
            h('button', { class: `eye${c.eyes === id ? ' on' : ''}`, css: { '--c': color || accent() }, attrs: { type: 'button', 'aria-label': `Olhos ${id}` }, on: { click: () => save({ eyes: id }) } })
          )
        )
      ),
      box(
        heading('Acessórios', 'Um por vez'),
        h(
          'div',
          { class: 'wear' },
          ...ACCESSORIES.map(([id, label]) =>
            h('button', { class: c.accessory === id ? 'on' : '', attrs: { type: 'button' }, on: { click: () => save({ accessory: id }) } }, botArt({ ...look(c), accessory: id }), h('span', { text: label }))
          )
        )
      )
    )
  );
}

// ------------------------------------------------------------------ Funções

function placeBox(c: BotConfig): HTMLElement {
  const text = {
    bar: 'Fica pendurado no meio, embaixo da ilha. Se arrastar, ele volta.',
    corner: 'Clique num lugar da telinha ou arraste: ele vai para o canto mais perto.',
    free: 'Arraste para onde quiser: ele passa a morar onde você soltar.',
  }[c.place];
  return box(
    heading(`Onde ${c.name} fica`, 'ou arraste na tela'),
    h(
      'div',
      { class: 'screen' },
      ...SPOTS.map(([corner, left, top]) => {
        const on = c.place === 'corner' && c.corner === corner;
        return h('button', {
          class: on ? 'on' : '',
          title: 'Colocar aqui',
          css: { left, top },
          attrs: { type: 'button', 'aria-label': `Canto ${corner}` },
          on: {
            click: () => {
              save({ place: 'corner', corner });
              if (!c.on) toast(`Ligue ${c.name} na tela para ver.`);
            },
          },
        }, on && botArt(look(c)));
      }),
      h('i', { class: c.place === 'bar' ? 'on' : '' })
    ),
    choices([['bar', 'Embaixo da ilha'], ['corner', 'Num canto'], ['free', 'Onde eu soltar']], c.place, (place) => save({ place })),
    lab(text),
    switchRow('Sumir em tela cheia', 'Some em vídeos, jogos e apresentações', c.dodge, (dodge) => save({ dodge }))
  );
}

function playBox(c: BotConfig): HTMLElement {
  const tryIt = () => {
    if (!c.on) return toast(`Ligue ${c.name} na tela primeiro.`);
    // Ele fica escondido com o painel aberto: minimiza e espera ele voltar para a tela.
    if (!embedded) void getCurrentWindow().minimize();
    window.setTimeout(() => void emit('bot:play'), 1200);
  };
  return box(
    heading('Brincadeiras e joguinhos'),
    switchRow('Brincar com o mouse', 'Olha, pula, foge ou finge de morto. Nunca atrapalha clique.', c.play, (play) => save({ play })),
    c.play && lab('Mais ou menos a cada'),
    c.play && choices([[15, '15 min'], [30, '30 min'], [60, '1 hora']], c.playEvery, (playEvery) => save({ playEvery })),
    switchRow('Convidar para jogar', 'Sempre pergunta antes. No máximo 2 vezes por dia.', c.invite, (invite) => save({ invite })),
    h('div', { class: 'chips' }, c.play && chip('Testar brincadeira', false, tryIt), ...GAMES.map(([id, label]) => chip(label, true, () => void native('games_open', { game: id }))))
  );
}

function careBox(c: BotConfig): HTMLElement {
  const care = c.care;
  const set = (patch: Partial<BotConfig['care']>) => save({ care: { ...care, ...patch } });
  const text = input('', 'O que lembrar', undefined, { placeholder: 'O que lembrar', maxlength: '80' });
  const time = input('09:00', 'Horário', undefined, { type: 'time' });
  const add = (event: Event) => {
    event.preventDefault();
    if (!text.value.trim() || !time.value) return toast('Escreva o lembrete e o horário.');
    toast(`Lembrete criado: todo dia às ${time.value}.`);
    save({ daily: [...c.daily, { text: text.value.trim(), time: time.value }] });
  };
  const meals = (value: string) =>
    set({ meals: { ...care.meals, at: value.split(/[ ,;]+/).filter((x) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(x)).map((x) => x.padStart(5, '0')).join(', ') } });
  return box(
    heading('Lembretes do dia a dia', `aparecem no balão de ${c.name}`),
    switchRow('💧 Beber água', `a cada ${duration(care.water.every)} de uso`, care.water.on, (on) => set({ water: { ...care.water, on } })),
    care.water.on && choices([[30, '30 min'], [60, '1h'], [90, '1h30']], care.water.every, (every) => set({ water: { on: true, every } })),
    switchRow('🙆 Alongar e levantar', `a cada ${duration(care.stretch.every)} de uso`, care.stretch.on, (on) => set({ stretch: { ...care.stretch, on } })),
    care.stretch.on && choices([[30, '30 min'], [50, '50 min'], [90, '1h30']], care.stretch.every, (every) => set({ stretch: { on: true, every } })),
    switchRow('👀 Descansar os olhos', 'a cada 20 min: olhe longe por 20 s', care.eyes.on, (on) => set({ eyes: { ...care.eyes, on } })),
    switchRow('🍽️ Almoço e jantar', 'nos horários abaixo', care.meals.on, (on) => set({ meals: { ...care.meals, on } })),
    care.meals.on && input(care.meals.at, 'Horários das refeições', meals, { placeholder: '12:30, 19:30' }),
    h('div', { class: 'between' }, h('span', { class: 'lab', text: 'Só entre' }), input(care.from, 'Começo', (from) => set({ from: from || '00:00' }), { type: 'time' }), h('span', { class: 'lab', text: 'e' }), input(care.to, 'Fim', (to) => set({ to: to || '23:59' }), { type: 'time' })),
    lab('Meus lembretes de todo dia (ex.: tomar remédio)'),
    ...c.daily.map((d, i) => h('div', { class: 'line' }, h('div', {}, h('div', { text: `⏰ ${d.text}` }), lab(`todo dia ${d.time}`)), remove('Apagar', () => save({ daily: c.daily.filter((_, j) => j !== i) })))),
    h('form', { class: 'between', on: { submit: add } }, text, time, h('button', { class: 'tp on', text: 'Criar', attrs: { type: 'submit' } }))
  );
}

function watchBox(c: BotConfig): HTMLElement {
  const watch = c.watch;
  const set = (patch: Partial<BotConfig['watch']>) => save({ watch: { ...watch, ...patch } });
  if (!ui.programs) {
    ui.programs = [];
    void native<string[]>('bot_programs').then((list) => {
      ui.programs = list ?? [];
      if (ui.sub === 'jobs' && document.body.dataset.tab === 'bot') draw();
    });
  }
  const options = [...new Set([...(watch.program ? [watch.program] : []), ...ui.programs])];
  const select = h('select', { class: 'fi', attrs: { 'aria-label': 'Programa' }, on: { change: () => set({ program: select.value }) } }, h('option', { text: 'Nenhum', attrs: { value: '' } }), ...options.map((exe) => h('option', { text: appName(exe), attrs: { value: exe } })));
  select.value = watch.program;
  const focus = () => {
    if (!c.on) return toast(`Ligue ${c.name} na tela primeiro.`);
    void emit('bot:focus', { min: 25 });
    toast(`Foco de 25 min começou. O tempo aparece embaixo de ${c.name}.`);
  };
  return box(
    heading('Ficar de olho em…', local('Não grava a tela')),
    switchRow('📥 Download acabar', 'Avisa quando a internet para de baixar', watch.download, (download) => set({ download })),
    h('div', { class: 'line' }, h('div', {}, h('div', { text: '🎬 Programa pesado terminar' }), lab('render, exportar vídeo, compactar')), select),
    h('div', { class: 'line' }, h('div', {}, h('div', { text: '⏱️ Muito tempo no mesmo app' }), lab('“Bora uma pausa?”'))),
    choices([[0, 'Desligado'], [60, '1h'], [120, '2h'], [180, '3h']], watch.sameApp, (sameApp) => set({ sameApp })),
    switchRow('🔥 PC quente ou bateria fraca', 'Avisa antes de travar ou desligar', watch.heat, (heat) => set({ heat })),
    h('div', { class: 'chips' }, chip('⏳ Foco 25 min', true, focus), lab(`${c.name} conta o tempo embaixo dele`)),
    lab('Só olha números do PC: velocidade da internet, uso do programa, nome do app aberto e temperatura. Não lê o que você escreve e não manda nada para a internet.')
  );
}

// ------------------------------------------------------------------ Memória

function graph(c: BotConfig, list: Memory[]): HTMLElement {
  const shown = list.slice(-14);
  const points = shown.map((m, i) => {
    const angle = (i / Math.max(1, shown.length)) * Math.PI * 2 - 1.2;
    const radius = 24 + (i % 3) * 8;
    return { x: 50 + Math.cos(angle) * radius * 1.15, y: 50 + Math.sin(angle) * radius, color: GROUPS.find((g) => g[0] === m.group)?.[1] ?? GROUPS[0][1], text: m.text };
  });
  const template = document.createElement('template');
  template.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${points
    .map((p) => `<line x1="50" y1="50" x2="${p.x}" y2="${p.y}" stroke="#fff" stroke-opacity=".16" stroke-width=".4"/>`)
    .join('')}</svg>`;
  return h('div', { class: 'graph' }, template.content.firstElementChild, ...points.map((p) => h('i', { title: p.text, css: { left: `${p.x}%`, top: `${p.y}%`, '--c': p.color } })), botArt({ ...look(c), accessory: 'none', mood: 'thinking' }));
}

function memoryTab(c: BotConfig): HTMLElement {
  const list = memories();
  const text = input('', 'O que lembrar', undefined, { placeholder: 'Ex.: Gosto de respostas curtas', maxlength: '200' });
  const group = h('select', { class: 'fi', attrs: { 'aria-label': 'Assunto' } }, ...GROUPS.map(([g]) => h('option', { text: g })));
  const add = (event: Event) => {
    event.preventDefault();
    const value = text.value.trim().replace(/[.!]+$/, '');
    if (!value) return toast('Escreva o que lembrar.');
    if (list.some((m) => m.text.toLowerCase() === value.toLowerCase())) return toast('Isso já está guardado.');
    set('memory', [...list, { id: newId(), text: value[0].toUpperCase() + value.slice(1), group: group.value, at: Date.now() }].slice(-300));
    toast('Guardado na memória.');
    draw();
  };
  const wipe = () => {
    if (ui.wipe) {
      set('memory', []);
      toast('Memória apagada.');
    } else {
      window.setTimeout(() => {
        ui.wipe = false;
        if (ui.sub === 'memory' && document.body.dataset.tab === 'bot' && !document.activeElement?.matches('input, select')) draw();
      }, 4000);
    }
    ui.wipe = !ui.wipe;
    draw();
  };
  const copy = () => {
    void native('copy_text', { text: list.map((m) => `- ${m.text}`).join('\n').slice(0, 1900) });
    toast('Lembranças copiadas.');
  };
  return h(
    'div',
    { class: 'pair' },
    box(
      heading(`O que ${c.name} lembra`, local('Fica só neste PC')),
      graph(c, list),
      h('form', { class: 'between', on: { submit: add } }, text, group, h('button', { class: 'tp on', text: 'Guardar', attrs: { type: 'submit' } })),
      lab('As lembranças ficam guardadas aqui, prontas para ir junto da pergunta quando o assistente de IA entrar no app.')
    ),
    box(
      heading('Lembranças', `${list.length} no total${c.memoryOn ? '' : ' · pausada'}`),
      h(
        'div',
        { class: 'memories' },
        ...(list.length
          ? [...list].reverse().map((m) =>
              h(
                'div',
                { class: 'line' },
                h('i', { class: 'mark', css: { background: GROUPS.find((g) => g[0] === m.group)?.[1] ?? GROUPS[0][1] } }),
                h('div', {}, h('div', { text: m.text }), lab(`${m.group} · ${new Date(m.at).toLocaleDateString('pt-BR')}`)),
                remove('Apagar', () => {
                  set('memory', list.filter((x) => x.id !== m.id));
                  draw();
                })
              )
            )
          : [lab('Ainda não guardei nada. Ensine algo pelo campo ao lado.')])
      ),
      h('div', { class: 'chips' }, chip('Copiar tudo', false, copy), chip(c.memoryOn ? 'Pausar memória' : 'Memória pausada', !c.memoryOn, () => save({ memoryOn: !c.memoryOn })), chip(ui.wipe ? 'Toque de novo para apagar' : 'Apagar tudo', ui.wipe, wipe))
    )
  );
}

export function botScene(): HTMLElement {
  const c = botConfig();
  const body =
    ui.sub === 'memory'
      ? memoryTab(c)
      : ui.sub === 'jobs'
        ? h('div', { class: 'pair' }, h('div', { class: 'col' }, placeBox(c), playBox(c)), h('div', { class: 'col' }, careBox(c), watchBox(c)))
        : lookTab(c);
  const subs = SUBS.map(([id, label]) =>
    h('button', {
      class: ui.sub === id ? 'on' : '',
      text: label,
      attrs: { type: 'button', role: 'tab', 'aria-selected': String(ui.sub === id) },
      on: {
        click: () => {
          ui.sub = id;
          draw();
        },
      },
    })
  );
  return h('div', { class: 'bot-tab' }, h('div', { class: 'subs', attrs: { role: 'tablist' } }, ...subs), body);
}

export function botRail(): HTMLElement {
  const c = botConfig();
  const where = { bar: 'embaixo da ilha', corner: 'num canto', free: 'onde você soltou' }[c.place];
  const power = (on: boolean) => {
    save({ on });
    toast(on ? `${c.name} de volta na tela.` : `${c.name} desligado. Para trazer de volta: esta aba ou o ícone perto do relógio.`);
  };
  return h(
    'div',
    { class: 'col' },
    h('div', { class: 'row head' }, h('h2', { text: `${c.name} na tela` }), h('span', { class: 'lab', text: c.on ? where : 'escondido' })),
    h('section', { class: 'box live' }, botArt({ ...look(c), mood: c.on ? 'normal' : 'asleep' }), h('div', {}, h('b', { text: c.on ? 'Tudo certo' : 'Descansando' }), lab(c.on ? 'Clique nele para o menu. Clique direito para ocultar.' : 'Ligue abaixo para ele aparecer.'))),
    box(switchRow(`Mostrar ${c.name} na tela`, c.on ? 'Desligue para ele sumir de vez' : 'Desligado: não aparece e não gasta nada do PC', c.on, power)),
    box(switchRow('Ficar bravo com muito clique', '6 cliques seguidos: 30 s emburrado', c.grumpy, (grumpy) => save({ grumpy }))),
    box(
      lab('Tamanho'),
      choices([['s', 'Pequeno'], ['m', 'Médio'], ['l', 'Grande']], c.size, (size) => save({ size })),
      lab(`${c.name} some quando este painel está aberto. Onde ele fica, lembretes e joguinhos: em Funções.`)
    )
  );
}
