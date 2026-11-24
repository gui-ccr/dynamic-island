// Ícones SVG. As strings são constantes deste arquivo, então podem ir por innerHTML.

const STROKE = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

const PATHS = {
  music: `<g ${STROKE}><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></g>`,
  bell: `<g ${STROKE}><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></g>`,
  spark: `<g ${STROKE}><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/></g>`,
  clipboard: `<g ${STROKE}><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></g>`,
  clock: `<g ${STROKE}><circle cx="12" cy="12" r="9.5"/><path d="M12 7v5l3 2"/></g>`,
  settings: `<g ${STROKE}><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></g>`,
  x: `<g ${STROKE}><path d="M18 6 6 18M6 6l12 12"/></g>`,
  back: `<g ${STROKE}><path d="m15 18-6-6 6-6"/></g>`,
  calendar: `<g ${STROKE}><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></g>`,
  git: `<g ${STROKE}><circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7M6 9v12"/></g>`,
  shelf: `<g ${STROKE}><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></g>`,
  timer: `<g ${STROKE}><path d="M10 2h4M12 14l3-3"/><circle cx="12" cy="14" r="8"/></g>`,
  battery: `<g ${STROKE}><rect x="2" y="7" width="16" height="10" rx="2"/><path d="M22 11v2"/></g>`,
  headphones: `<g ${STROKE}><path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/></g>`,
  video: `<g ${STROKE}><path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/></g>`,
  refresh: `<g ${STROKE}><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></g>`,
  file: `<g ${STROKE}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></g>`,
  bolt: `<path fill="currentColor" d="M13 2 3 14h8l-1 8 10-12h-8z"/>`,
  note: `<g ${STROKE}><path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5z"/><path d="M15 3v6h6M7 13h8M7 17h5"/></g>`,
  mic: `<g ${STROKE}><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v1a7 7 0 0 1-14 0v-1M12 18v4"/></g>`,
  camera: `<g ${STROKE}><path d="m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 11"/><rect x="2" y="6" width="14" height="12" rx="2"/></g>`,
  volume: `<g ${STROKE}><path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></g>`,
  volumeOff: `<g ${STROKE}><path d="M11 5 6 9H2v6h4l5 4z"/><path d="m23 9-6 6M17 9l6 6"/></g>`,
  moon:`<g ${STROKE}><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/></g>`,
  download: `<g ${STROKE}><path d="M12 3v12M7 10l5 5 5-5M5 21h14"/></g>`,
  lyrics: `<g ${STROKE}><path d="M4 6h16M4 12h10M4 18h7"/><circle cx="18" cy="17" r="2.5"/><path d="M20.5 17V9"/></g>`,
  up: `<g ${STROKE}><path d="m18 15-6-6-6 6"/></g>`,
  down: `<g ${STROKE}><path d="m6 9 6 6 6-6"/></g>`,
  window: `<g ${STROKE}><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/></g>`,
  keyboard: `<g ${STROKE}><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></g>`,
  check: `<g ${STROKE}><path d="M20 6 9 17l-5-5"/></g>`,
  pin: `<g ${STROKE}><path d="M12 17v5M9 10.76V6h6v4.76l2 3.24H7z"/><path d="M8 2h8"/></g>`,
  home: `<g ${STROKE}><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></g>`,
  plus: `<g ${STROKE}><path d="M12 5v14M5 12h14"/></g>`,
  forward: `<g ${STROKE}><path d="M5 12h14M13 6l6 6-6 6"/></g>`,
  prev: `<path fill="currentColor" d="M6 6h2.2v12H6zm3.6 6 8.4 6V6z"/>`,
  next: `<path fill="currentColor" d="M15.8 6H18v12h-2.2zM6 18l8.4-6L6 6z"/>`,
  play: `<path fill="currentColor" d="M8 5.3v13.4L18.6 12z"/>`,
  pause: `<path fill="currentColor" d="M6.5 5h3.8v14H6.5zm7.2 0h3.8v14h-3.8z"/>`,
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, className = 'icon'): SVGSVGElement {
  const template = document.createElement('template');
  template.innerHTML = `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name]}</svg>`;
  return template.content.firstElementChild as SVGSVGElement;
}
