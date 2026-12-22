//! Janela da ilha: posição no monitor escolhido, hover pela posição do cursor, tela cheia,
//! reserva do topo (AppBar) e foco do teclado quando você digita.
//!
//! A janela tem tamanho fixo e só recebe cliques quando o cursor está sobre a ilha; fora
//! dela os cliques passam para os apps de baixo.

use crate::hub::{self, lock};
use crate::model::{IslandSizes, IslandState, MonitorInfo, Size};
use crate::win;
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{Manager, Monitor, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Janela transparente fixa (DIP): cabe a ilha expandida com sombra e "orelhas".
const BASE_W: f64 = 1200.0;
const BASE_H: f64 = 740.0;
/// Faixa reservada no topo quando "Reservar espaço" está ligado (DIP).
const BAR_H: f64 = 34.0;
/// Em tela cheia a ilha some; esta faixa no topo faz ela abrir.
const HOT_ZONE: Size = Size { width: 320.0, height: 4.0 };
const POLL: Duration = Duration::from_millis(30);
const FULLSCREEN_EVERY: Duration = Duration::from_millis(800);
const MONITOR_EVERY: Duration = Duration::from_millis(500);

#[derive(Clone, Copy, Debug, PartialEq)]
struct MonitorRect {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    scale: f64,
}

struct Core {
    state: IslandState,
    keyboard: bool,
    interactive: bool,
    sizes: IslandSizes,
    monitor: Option<MonitorRect>,
    docked: bool,
    /// Distância do topo (DIP), copiada das configurações em place().
    top_offset: f64,
    /// Janela visível (guardado aqui para não consultar a janela a cada 30 ms).
    visible: bool,
    appbar: Option<win::AppBar>,
}

static CORE: OnceLock<Mutex<Core>> = OnceLock::new();

fn core() -> std::sync::MutexGuard<'static, Core> {
    lock(CORE.get().expect("island::create não foi chamado"))
}

fn window() -> Option<WebviewWindow> {
    hub::app().get_webview_window("island")
}

pub fn state() -> IslandState {
    core().state
}

pub fn create(app: &tauri::App) -> tauri::Result<()> {
    let _ = CORE.set(Mutex::new(Core {
        state: IslandState::default(),
        keyboard: false,
        interactive: false,
        sizes: IslandSizes {
            compact: Size { width: 200.0, height: 34.0 },
            expanded: Size { width: 1140.0, height: 680.0 },
        },
        monitor: None,
        docked: false,
        top_offset: 0.0,
        visible: true,
        appbar: None,
    }));

    let win = WebviewWindowBuilder::new(app, "island", WebviewUrl::App("index.html".into()))
        .title("Dynamic Island")
        .inner_size(BASE_W, BASE_H)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(false)
        .additional_browser_args(&crate::webview_args())
        .build()?;
    let _ = win.set_ignore_cursor_events(true);
    // Arrastar arquivos: janela "pegadora" que aparece sobre a ilha durante o arrasto (filedrop.rs).
    crate::filedrop::create();

    place();
    let _ = win.show();

    thread::spawn(poll_loop);
    Ok(())
}

// ------------------------------------------------------------------ Monitores

fn rect_of(monitor: &Monitor) -> MonitorRect {
    let pos = monitor.position();
    let size = monitor.size();
    MonitorRect { x: pos.x, y: pos.y, w: size.width as i32, h: size.height as i32, scale: monitor.scale_factor() }
}

fn contains(rect: &MonitorRect, x: i32, y: i32) -> bool {
    x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h
}

pub fn monitors() -> Vec<MonitorInfo> {
    let app = hub::app();
    let primary = app.primary_monitor().ok().flatten().and_then(|m| m.name().cloned());
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let name = m.name().cloned().unwrap_or_else(|| format!("monitor-{i}"));
            let size = m.size();
            MonitorInfo {
                label: format!("Monitor {} · {}×{}", i + 1, size.width, size.height),
                primary: Some(&name) == primary.as_ref(),
                name,
            }
        })
        .collect()
}

/// Monitor onde a ilha deve ficar, conforme a configuração "monitor".
fn target_monitor() -> Option<MonitorRect> {
    let app = hub::app();
    let choice = hub::settings().str("/monitor");
    let all = app.available_monitors().unwrap_or_default();
    match choice.as_str() {
        "cursor" => {
            let (x, y) = win::cursor();
            all.iter().map(rect_of).find(|r| contains(r, x, y))
        }
        "primary" | "" => app.primary_monitor().ok().flatten().map(|m| rect_of(&m)),
        name => all
            .iter()
            .find(|m| m.name().map(|n| n == name).unwrap_or(false))
            .map(rect_of)
            .or_else(|| app.primary_monitor().ok().flatten().map(|m| rect_of(&m))),
    }
}

fn ui_scale() -> f64 {
    let scale = hub::settings().num("/ui/scale");
    if (0.7..=1.5).contains(&scale) {
        scale
    } else {
        1.0
    }
}

/// Posiciona a janela no topo do monitor escolhido e aplica a reserva do topo.
pub fn place() {
    let Some(monitor) = target_monitor() else { return };
    let Some(win) = window() else { return };
    // Lê tudo das configurações antes (o Mutex não é reentrante).
    let scale = ui_scale();
    let (top_offset, docked) = {
        let s = hub::settings();
        (s.num("/ui/topOffset").clamp(0.0, 40.0), s.bool("/docked"))
    };
    // Tela pequena: encolhe para caber (a mesma conta de uiScale() no main.ts).
    let fit = (monitor.w as f64 / monitor.scale / BASE_W).min(monitor.h as f64 / monitor.scale / BASE_H);
    let k = monitor.scale * scale.min(fit);
    let width = (BASE_W * k).round() as i32;
    let height = (BASE_H * k).round() as i32;
    let x = monitor.x + (monitor.w - width) / 2;
    let y = monitor.y + (top_offset * monitor.scale).round() as i32;
    let _ = win.set_size(PhysicalSize::new(width as u32, height as u32));
    let _ = win.set_position(PhysicalPosition::new(x, y));

    let hwnd = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    // A AppBar conversa com o Explorer e com a própria janela (mensagens síncronas):
    // nunca com o Mutex da ilha travado, senão a thread principal pode esperar para sempre.
    let mut appbar = {
        let mut core = core();
        core.monitor = Some(monitor);
        core.docked = docked;
        core.top_offset = top_offset;
        core.appbar.take().unwrap_or_else(|| win::AppBar::new(hwnd))
    };
    if docked {
        let bottom = monitor.y + (BAR_H * monitor.scale).round() as i32;
        appbar.dock((monitor.x, monitor.y, monitor.x + monitor.w, bottom));
    } else {
        appbar.undock();
    }
    core().appbar = Some(appbar);
}

fn undock() {
    let appbar = CORE.get().and_then(|cell| lock(cell).appbar.take());
    if let Some(mut appbar) = appbar {
        appbar.undock();
        if let Some(cell) = CORE.get() {
            lock(cell).appbar = Some(appbar);
        }
    }
}

pub fn dispose() {
    undock();
}

// ------------------------------------------------------------------ Estado

fn emit_state(state: IslandState) {
    hub::emit("island:state", state);
}

pub fn set_sizes(sizes: IslandSizes) {
    let valid = |s: &Size| s.width > 0.0 && s.height > 0.0 && s.width <= BASE_W * 1.5 && s.height <= BASE_H * 1.5;
    if valid(&sizes.compact) && valid(&sizes.expanded) {
        core().sizes = sizes;
    }
}

pub fn toggle_pin() {
    let state = {
        let mut core = core();
        core.state.pinned = !core.state.pinned;
        core.state
    };
    emit_state(state);
}

/// Abre e fixa a ilha (atalho global). Retorna se ficou aberta.
pub fn toggle_open() -> bool {
    let state = {
        let mut core = core();
        let open = !(core.state.pinned && core.state.expanded);
        core.state.pinned = open;
        core.state.expanded = open || core.state.expanded;
        core.state
    };
    emit_state(state);
    state.pinned
}

/// Para digitar, a ilha pede o foco do teclado e fica aberta até devolver.
pub fn set_keyboard(active: bool) {
    {
        let mut core = core();
        if core.keyboard == active {
            return;
        }
        core.keyboard = active;
    }
    if let Some(win) = window() {
        let _ = win.set_focusable(active);
        if active {
            let _ = win.set_ignore_cursor_events(false);
            let hwnd = win.hwnd().map(|h| h.0 as isize).unwrap_or(0);
            let focus_win = win.clone();
            // Na thread principal: pega o primeiro plano e depois põe o foco no WebView.
            let _ = win.run_on_main_thread(move || {
                win::force_foreground(hwnd);
                let _ = focus_win.set_focus();
            });
        }
    }
    // A janela está recebendo cliques agora; o loop volta a deixá-los passar quando o
    // cursor sair da ilha (antes isso não acontecia e a área ficava bloqueada).
    core().interactive = true;
}

pub fn set_visible(visible: bool) {
    core().visible = visible;
    if let Some(win) = window() {
        if visible {
            let _ = win.show();
            place();
        } else {
            let _ = win.hide();
            undock();
        }
    }
}

pub fn is_visible() -> bool {
    core().visible
}

/// Clique fora da ilha: fecha a ilha fixada e devolve o teclado.
fn dismiss() {
    let (state, had_keyboard) = {
        let mut core = core();
        let had_keyboard = core.keyboard;
        core.state.pinned = false;
        (core.state, had_keyboard)
    };
    if had_keyboard {
        set_keyboard(false);
    }
    emit_state(state);
    hub::emit("island:dismiss", true);
}

fn left_button_down() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    unsafe { (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000) != 0 }
}

// ------------------------------------------------------------------ Hover e tela cheia

fn hit_rect(core: &Core) -> Option<(i32, i32, i32, i32)> {
    let monitor = core.monitor?;
    let size = if core.state.expanded {
        core.sizes.expanded
    } else if core.state.fullscreen {
        HOT_ZONE
    } else {
        core.sizes.compact
    };
    let w = (size.width * monitor.scale).round() as i32;
    let h = (size.height * monitor.scale).round() as i32;
    let x = monitor.x + (monitor.w - w) / 2;
    let y = monitor.y + (core.top_offset * monitor.scale).round() as i32;
    Some((x, y, w, h))
}

/// Retângulo da ilha aberta (pixels físicos): onde a pegadora de arquivos fica.
fn expanded_rect(core: &Core) -> Option<(i32, i32, i32, i32)> {
    let monitor = core.monitor?;
    let w = (core.sizes.expanded.width * monitor.scale).round() as i32;
    let h = (core.sizes.expanded.height * monitor.scale).round() as i32;
    let x = monitor.x + (monitor.w - w) / 2;
    let y = monitor.y + (core.top_offset * monitor.scale).round() as i32;
    Some((x, y, w, h))
}

/// Ilha aberta em pixels físicos, com a escala usada (tela × tamanho escolhido).
pub fn open_area() -> Option<(i32, i32, i32, i32, f64)> {
    let (x, y, w, h) = expanded_rect(&core())?;
    Some((x, y, w, h, w as f64 / 1140.0))
}

fn inside(rect: Option<(i32, i32, i32, i32)>, (cx, cy): (i32, i32)) -> bool {
    rect.map(|(x, y, w, h)| cx >= x && cx <= x + w && cy >= y && cy <= y + h).unwrap_or(false)
}

fn poll_loop() {
    let mut last_fullscreen = Instant::now();
    let mut last_monitor = Instant::now();
    let mut was_down = false;
    // Arrastar arquivos: o botão foi apertado fora da ilha e o cursor entrou nela segurando.
    let mut pressed_outside = false;
    let mut catcher_on = false;
    let mut released_at: Option<Instant> = None;
    // Guardado: perguntar à janela a cada volta passa pela thread principal.
    let own = window().and_then(|w| w.hwnd().ok()).map(|h| h.0 as isize).unwrap_or(0);
    let mut last_enforce = Instant::now();
    loop {
        thread::sleep(POLL);
        if !is_visible() {
            continue;
        }
        let cursor = win::cursor();

        // Clique fora da ilha (fixada ou digitando): fecha, como no Mac.
        let down = left_button_down();
        if down && !was_down {
            let (open, outside) = {
                let core = core();
                (core.state.pinned || core.keyboard, !inside(hit_rect(&core), cursor))
            };
            pressed_outside = outside;
            if open && outside {
                dismiss();
            }
        }
        was_down = down;

        // Arrasto vindo de fora chegou na ilha: a pegadora cobre a ilha aberta até soltar.
        if down && pressed_outside && !catcher_on {
            let rect = {
                let core = core();
                inside(hit_rect(&core), cursor).then(|| expanded_rect(&core)).flatten()
            };
            if rect.is_some() {
                crate::filedrop::show(rect);
                catcher_on = true;
                released_at = None;
            }
        }
        if catcher_on && !down {
            // Espera o "soltar" terminar antes de esconder.
            let since = *released_at.get_or_insert_with(Instant::now);
            if since.elapsed() >= Duration::from_millis(400) {
                crate::filedrop::show(None);
                catcher_on = false;
                released_at = None;
            }
        }

        // "Seguir o mouse": troca de monitor só com a ilha fechada.
        if last_monitor.elapsed() >= MONITOR_EVERY {
            last_monitor = Instant::now();
            let (expanded, current) = {
                let core = core();
                (core.state.expanded, core.monitor)
            };
            if !expanded && hub::settings().str("/monitor") == "cursor" {
                if let Some(target) = target_monitor() {
                    if Some(target) != current {
                        place();
                    }
                }
            }
        }

        if last_fullscreen.elapsed() >= FULLSCREEN_EVERY {
            last_fullscreen = Instant::now();
            let monitor = core().monitor;
            if let Some(m) = monitor {
                let fullscreen = win::is_fullscreen((m.x, m.y, m.x + m.w, m.y + m.h), own);
                let changed = {
                    let mut core = core();
                    let changed = core.state.fullscreen != fullscreen;
                    core.state.fullscreen = fullscreen;
                    changed.then_some(core.state)
                };
                if let Some(state) = changed {
                    emit_state(state);
                }
            }
        }

        let chatting = crate::whatsapp::in_use(own);
        let (changed, interactive_change) = {
            let mut core = core();
            let hit = inside(hit_rect(&core), cursor);
            let should_expand = core.state.pinned || core.keyboard || hit || chatting;
            let mut changed = None;
            if should_expand != core.state.expanded {
                core.state.expanded = should_expand;
                changed = Some(core.state);
            }
            let interactive = core.keyboard || inside(hit_rect(&core), cursor);
            let interactive_change = (interactive != core.interactive).then(|| {
                core.interactive = interactive;
                interactive
            });
            (changed, interactive_change)
        };
        if let Some(interactive) = interactive_change {
            if let Some(win) = window() {
                let _ = win.set_ignore_cursor_events(!interactive);
            }
        }
        if let Some(state) = changed {
            if !state.expanded {
                crate::whatsapp::hide();
            }
            emit_state(state);
        } else if last_enforce.elapsed() >= Duration::from_millis(300) && !core().state.expanded {
            last_enforce = Instant::now();
            crate::whatsapp::enforce_closed();
        }
    }
}
