// Mascote em pixel art inspirado no Clawd do Claude Code. Cada sessão ganha uma cor;
// a animação muda conforme o estado (trabalhando, precisa de você, concluído, ocioso).
import type { ClaudeStatus } from '../shared/types';

/** Paleta das sessões. A primeira é o laranja do Claude. */
const PALETTE = ['#d97757', '#5ac8fa', '#bf5af2', '#ffd60a', '#ff6482', '#30d158', '#64d2ff', '#ff9f0a'];

/**
 * Cor fixa da sessão, calculada a partir do id. É a mesma em qualquer janela (ilha e
 * card separado) e não muda quando outras sessões abrem ou fecham.
 */
export function sessionColor(sessionId: string): string {
  let hash = 0;
  for (let i = 0; i < sessionId.length; i++) hash = (hash * 31 + sessionId.charCodeAt(i)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

// Grade 12 x 8. Corpo com olhos em fenda, bracinhos e quatro perninhas.
const SVG = `
<svg class="mascot" viewBox="0 0 12 8" shape-rendering="crispEdges" aria-hidden="true">
  <g class="mc-body">
    <rect class="mc-fill" x="2" y="0" width="8" height="5"/>
    <rect class="mc-arm mc-arm-l mc-fill" x="0" y="2" width="2" height="1"/>
    <rect class="mc-arm mc-arm-r mc-fill" x="10" y="2" width="2" height="1"/>
    <g class="mc-eyes"><rect x="3" y="1" width="1" height="2"/><rect x="8" y="1" width="1" height="2"/></g>
  </g>
  <rect class="mc-leg mc-leg-a mc-fill" x="3" y="5" width="1" height="2"/>
  <rect class="mc-leg mc-leg-b mc-fill" x="4" y="5" width="1" height="2"/>
  <rect class="mc-leg mc-leg-a mc-fill" x="7" y="5" width="1" height="2"/>
  <rect class="mc-leg mc-leg-b mc-fill" x="8" y="5" width="1" height="2"/>
</svg>`;

export function mascot(status: ClaudeStatus, color: string, className = ''): SVGSVGElement {
  const template = document.createElement('template');
  template.innerHTML = SVG.trim();
  const svg = template.content.firstElementChild as SVGSVGElement;
  svg.classList.add(`mc-${status}`);
  if (className) svg.classList.add(...className.split(' '));
  svg.style.setProperty('--m-color', color);
  return svg;
}
