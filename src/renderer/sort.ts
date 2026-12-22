// Arrastar para organizar: barra de abas, anel do menu do mouse e ações do Início.
// As posições são medidas uma vez, no começo; o item vai para a mais perto do mouse.

let moving = false;
/** Enquanto arrasta, a tela não pode ser refeita. */
export const sorting = () => moving;

interface Options {
  /** Itens que podem ser arrastados, na ordem da tela. */
  items: HTMLElement[];
  /** Põe os itens na nova ordem. Sem isto, só muda a posição deles dentro do elemento pai. */
  place?: (items: HTMLElement[]) => void;
  /** Soltou numa ordem diferente: índices antigos na ordem nova. */
  done: (order: number[]) => void;
}

/** Ordem nova depois de levar o item `from` para a posição `to`. */
export function shift<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function nearest(points: [number, number][], x: number, y: number): number {
  let best = 0;
  points.forEach(([px, py], i) => {
    if (Math.hypot(px - x, py - y) < Math.hypot(points[best][0] - x, points[best][1] - y)) best = i;
  });
  return best;
}

export function sortable({ items, place, done }: Options): void {
  const after = place ? null : items[items.length - 1]?.nextSibling;
  /** Só o item arrastado muda de lugar: mexer nos outros reiniciaria as animações deles. */
  const settle = (list: HTMLElement[], el: HTMLElement) => {
    if (place) place(list);
    else el.parentElement?.insertBefore(el, list[list.indexOf(el) + 1] ?? after ?? null);
  };
  for (const el of items) {
    el.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || items.length < 2 || moving) return;
      const [x, y] = [event.clientX, event.clientY];
      let slots: [number, number][] = [];
      let order = items;
      let live = false;
      const move = (e: PointerEvent) => {
        if (!live) {
          // Pouco movimento ainda é um clique.
          if (Math.hypot(e.clientX - x, e.clientY - y) < 7) return;
          live = moving = true;
          slots = items.map((i) => {
            const box = i.getBoundingClientRect();
            return [box.left + box.width / 2, box.top + box.height / 2];
          });
          el.classList.add('sorting');
        }
        const from = order.indexOf(el);
        const to = nearest(slots, e.clientX, e.clientY);
        if (from === to) return;
        order = shift(order, from, to);
        settle(order, el);
      };
      const stop = (keep: boolean) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('blur', cancel);
        if (!live) return;
        moving = false;
        el.classList.remove('sorting');
        // O clique que vem ao soltar não é um clique de verdade.
        const eat = (e: Event) => {
          e.stopPropagation();
          e.preventDefault();
        };
        window.addEventListener('click', eat, { capture: true, once: true });
        window.setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 50);
        if (!keep && order !== items) settle(items, el);
        else if (order.some((o, i) => o !== items[i])) done(order.map((o) => items.indexOf(o)));
      };
      const up = () => stop(true);
      const cancel = () => stop(false);
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('blur', cancel);
    });
  }
}
