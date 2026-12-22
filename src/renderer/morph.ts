// Abrir, fechar e mudar o tamanho da ilha sem recalcular a tela a cada quadro.
// A ilha assume logo o maior dos dois tamanhos e um recorte revela (ou esconde) o resto:
// o conteúdo é desenhado uma vez só.
interface Shape {
  w: number;
  h: number;
  /** Raio dos cantos de baixo. */
  r: number;
}

const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)';
const OPEN_MS = 340;
const CLOSE_MS = 240;

const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

export function createMorph(island: HTMLElement): (to: Shape) => void {
  const surface = island.querySelector('.surface') as HTMLElement;
  const left = island.querySelector('.ear-left') as HTMLElement;
  const right = island.querySelector('.ear-right') as HTMLElement;
  let from: Shape | null = null;
  let to: Shape | null = null;
  let running: Animation[] = [];

  const settle = (s: Shape) => {
    island.style.setProperty('--w', `${s.w}px`);
    island.style.setProperty('--h', `${s.h}px`);
    island.classList.remove('morphing');
  };

  /** Onde a forma está agora, mesmo no meio de uma animação. */
  const current = (): Shape | null => {
    const k = running[0]?.effect?.getComputedTiming().progress;
    if (!from || !to || k === null || k === undefined) return to;
    return { w: mix(from.w, to.w, k), h: mix(from.h, to.h, k), r: mix(from.r, to.r, k) };
  };

  return (next) => {
    if (to && next.w === to.w && next.h === to.h && next.r === to.r) return;
    const start = current();
    running.forEach((a) => a.cancel());
    running = [];
    from = start;
    to = next;
    if (!start || calm.matches) {
      settle(next);
      return;
    }
    const box = { w: Math.max(start.w, next.w), h: Math.max(start.h, next.h) };
    const clip = (s: Shape) => {
      const side = (box.w - s.w) / 2;
      return `inset(0px ${side}px ${box.h - s.h}px ${side}px round 0px 0px ${s.r}px ${s.r}px)`;
    };
    const ear = (s: Shape, side: number) => `translateX(${(side * (box.w - s.w)) / 2}px)`;
    island.classList.add('morphing');
    island.style.setProperty('--w', `${box.w}px`);
    island.style.setProperty('--h', `${box.h}px`);
    const growing = next.w * next.h >= start.w * start.h;
    const options: KeyframeAnimationOptions = { duration: growing ? OPEN_MS : CLOSE_MS, easing: EASE, fill: 'both' };
    running = [
      surface.animate({ clipPath: [clip(start), clip(next)] }, options),
      left.animate({ transform: [ear(start, 1), ear(next, 1)] }, options),
      right.animate({ transform: [ear(start, -1), ear(next, -1)] }, options),
    ];
    const mine = running;
    mine[0].onfinish = () => {
      if (running !== mine) return;
      settle(next);
      running = [];
      mine.forEach((a) => a.cancel());
    };
  };
}
