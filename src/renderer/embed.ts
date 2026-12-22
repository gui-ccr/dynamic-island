// O painel dentro da ilha: usa a ponte com o app nativo da janela de fora. Precisa ser o
// primeiro import de panel.ts, antes de qualquer chamada ao Tauri.
type Bridge = Window & Record<string, unknown> & { __islandKeyboard?: (active: boolean) => void };

const inner = window as unknown as Bridge;
export const embedded = window.parent !== window;

if (embedded) {
  const outer = window.parent as unknown as Bridge;
  inner.__TAURI_INTERNALS__ ??= outer.__TAURI_INTERNALS__;
  inner.__TAURI_EVENT_PLUGIN_INTERNALS__ ??= outer.__TAURI_EVENT_PLUGIN_INTERNALS__;
  document.documentElement.classList.add('embedded');

  // A ilha não recebe teclado até alguém pedir: os campos daqui pedem por ela.
  const editable = 'input, textarea, select, [contenteditable="true"]';
  let holding = false;
  document.addEventListener('pointerdown', (event) => {
    const field = (event.target as HTMLElement).closest<HTMLElement>(editable);
    if (!field || holding) return;
    holding = true;
    outer.__islandKeyboard?.(true);
    window.setTimeout(() => field.focus(), 80);
  });
  document.addEventListener('focusin', (event) => {
    if (holding || !(event.target as HTMLElement).matches(editable)) return;
    holding = true;
    outer.__islandKeyboard?.(true);
  });
  document.addEventListener('focusout', () =>
    window.setTimeout(() => {
      if (!holding || document.activeElement?.matches(editable)) return;
      holding = false;
      outer.__islandKeyboard?.(false);
    }, 250)
  );
}
