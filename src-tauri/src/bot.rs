//! O bot na tela: uma janela transparente que só recebe cliques em cima dele (o resto passa
//! para os apps de baixo), mais o painel e a janela dos joguinhos.
//!
//! Lugares: pendurado embaixo da ilha ("bar"), num dos 8 cantos ("corner") ou onde a pessoa
//! soltar ("free"). As medidas em DIP são as mesmas do bot.css.

use crate::hub::{self, lock};
use crate::{data, island, win};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};
use sysinfo::{Components, Networks, Pid, ProcessRefreshKind, ProcessesToUpdate, System};
use tauri::{AppHandle, Manager, Monitor, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const W: f64 = 520.0;
const H: f64 = 320.0;
/// Centro do bot dentro da janela: pendurado fica à esquerda (o balão abre à direita).
const HANG_X: f64 = 160.0;
const FREE: (f64, f64) = (260.0, 160.0);
/// Distância do centro do bot até a borda da tela, nos cantos.
const MARGIN: f64 = 74.0;
const POLL: Duration = Duration::from_millis(40);

#[derive(Clone, Deserialize)]
pub struct Place {
    mode: String,
    corner: String,
    x: Option<i32>,
    y: Option<i32>,
    dodge: bool,
}

struct State {
    place: Place,
    /// Parte da janela que recebe cliques (DIP, relativa à janela).
    area: Option<(f64, f64, f64, f64)>,
    dragging: bool,
}

static STATE: Mutex<State> = Mutex::new(State {
    place: Place { mode: String::new(), corner: String::new(), x: None, y: None, dodge: true },
    area: None,
    dragging: false,
});

fn window() -> Option<WebviewWindow> {
    hub::app().get_webview_window("bot")
}

/// Liga o bot ao abrir o app, se ele não foi desligado.
pub fn start() {
    let config = data::get("bot");
    if config.get("on").and_then(Value::as_bool).unwrap_or(true) {
        if let Err(error) = create(hub::app()) {
            eprintln!("[bot] {error}");
        }
    }
    thread::spawn(poll_loop);
}

fn create(app: &AppHandle) -> tauri::Result<()> {
    if app.get_webview_window("bot").is_some() {
        return Ok(());
    }
    lock(&STATE).area = None;
    let win = WebviewWindowBuilder::new(app, "bot", WebviewUrl::App("bot.html".into()))
        .title("Bot · Dynamic Island")
        .inner_size(W, H)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .visible(false)
        .additional_browser_args(&crate::webview_args())
        .build()?;
    let _ = win.set_ignore_cursor_events(true);
    Ok(())
}

pub fn power(app: &AppHandle, on: bool) {
    if on {
        if let Err(error) = create(app) {
            eprintln!("[bot] {error}");
        }
    } else if let Some(win) = window() {
        let _ = win.close();
    }
}

// ------------------------------------------------------------------ Lugar

/// Monitor (posição, tamanho, área útil e escala) em pixels físicos.
fn bounds(monitor: &Monitor) -> (f64, f64, f64, f64, f64) {
    let area = monitor.work_area();
    (
        area.position.x as f64,
        area.position.y as f64,
        area.size.width as f64,
        area.size.height as f64,
        monitor.scale_factor(),
    )
}

fn corner_center(monitor: &Monitor, corner: &str) -> (f64, f64) {
    let (x, y, w, h, s) = bounds(monitor);
    let m = MARGIN * s;
    let cx = match corner {
        "tl" | "l" | "bl" => x + m,
        "t" | "b" => x + w / 2.0,
        _ => x + w - m,
    };
    let cy = match corner {
        "tl" | "tr" => y + m,
        // No meio do topo fica a ilha: o bot desce um pouco.
        "t" => y + m + 40.0 * s,
        "l" | "r" => y + h / 2.0,
        _ => y + h - m,
    };
    (cx, cy)
}

const CORNERS: [&str; 8] = ["tl", "t", "tr", "l", "r", "bl", "b", "br"];

fn island_monitor(app: &AppHandle) -> Option<Monitor> {
    app.get_webview_window("island")
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
}

/// Onde a janela deve estar agora (pixels físicos).
fn target(place: &Place) -> Option<PhysicalPosition<i32>> {
    let app = hub::app();
    let monitor = island_monitor(app)?;
    let scale = monitor.scale_factor();
    let round = |x: f64, y: f64| PhysicalPosition::new(x.round() as i32, y.round() as i32);
    if place.mode == "free" {
        if let (Some(x), Some(y)) = (place.x, place.y) {
            // Só vale se o centro do bot ainda cai em algum monitor (tela desligada, resolução nova).
            let visible = app.available_monitors().unwrap_or_default().iter().any(|m| {
                let s = m.scale_factor();
                let (cx, cy) = (x as f64 + FREE.0 * s, y as f64 + FREE.1 * s);
                let (p, z) = (m.position(), m.size());
                cx >= p.x as f64 && cy >= p.y as f64 && cx < p.x as f64 + z.width as f64 && cy < p.y as f64 + z.height as f64
            });
            if visible {
                return Some(PhysicalPosition::new(x, y));
            }
        }
    }
    if place.mode == "bar" {
        let offset = hub::settings().num("/ui/topOffset").clamp(0.0, 40.0);
        let (pos, size) = (monitor.position(), monitor.size());
        return Some(round(
            pos.x as f64 + size.width as f64 / 2.0 - HANG_X * scale,
            pos.y as f64 + (offset + 32.0) * scale,
        ));
    }
    let (cx, cy) = corner_center(&monitor, &place.corner);
    Some(round(cx - FREE.0 * scale, cy - FREE.1 * scale))
}

pub fn place(place: Place) {
    let mut state = lock(&STATE);
    state.place = place;
    state.dragging = false;
}

pub fn set_area(x: f64, y: f64, w: f64, h: f64) {
    lock(&STATE).area = Some((x, y, w, h));
}

/// Começa a arrastar: devolve a posição atual da janela.
pub fn grab() -> Option<(i32, i32)> {
    let pos = window()?.outer_position().ok()?;
    lock(&STATE).dragging = true;
    Some((pos.x, pos.y))
}

pub fn drag_to(x: i32, y: i32) {
    if lock(&STATE).dragging {
        if let Some(win) = window() {
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
    }
}

/// Soltou: no modo canto, escolhe o canto mais perto; no modo livre, fica ali.
pub fn release() -> Value {
    let Some(win) = window() else { return json!({}) };
    let place = lock(&STATE).place.clone();
    let mut out = json!({});
    if let Ok(pos) = win.outer_position() {
        if place.mode == "free" {
            out = json!({ "x": pos.x, "y": pos.y });
            let mut state = lock(&STATE);
            state.place.x = Some(pos.x);
            state.place.y = Some(pos.y);
        } else if place.mode == "corner" {
            if let Some(monitor) = island_monitor(hub::app()) {
                let s = monitor.scale_factor();
                let (cx, cy) = (pos.x as f64 + FREE.0 * s, pos.y as f64 + FREE.1 * s);
                let distance = |c: &str| {
                    let (x, y) = corner_center(&monitor, c);
                    (x - cx).powi(2) + (y - cy).powi(2)
                };
                if let Some(corner) = CORNERS.into_iter().min_by(|a, b| distance(a).total_cmp(&distance(b))) {
                    lock(&STATE).place.corner = corner.to_string();
                    out = json!({ "corner": corner });
                }
            }
        }
    }
    lock(&STATE).dragging = false;
    out
}

/// Cursor relativo à janela do bot (DIP).
pub fn cursor() -> Option<(f64, f64)> {
    let win = window()?;
    let pos = win.outer_position().ok()?;
    let scale = win.scale_factor().ok()?;
    let (x, y) = win::cursor();
    Some(((x - pos.x) as f64 / scale, (y - pos.y) as f64 / scale))
}

fn poll_loop() {
    let mut shown = false;
    let mut interactive = false;
    let mut panel_open = false;
    let mut last_slow: Option<Instant> = None;
    loop {
        thread::sleep(POLL);
        let Some(win) = window() else {
            // Desligado: quase nada para fazer.
            (shown, interactive) = (false, false);
            thread::sleep(Duration::from_millis(400));
            continue;
        };
        let (place, area, dragging) = {
            let state = lock(&STATE);
            (state.place.clone(), state.area, state.dragging)
        };
        // A interface ainda não disse onde ele fica nem o tamanho dele.
        if place.mode.is_empty() || area.is_none() {
            continue;
        }
        let slow = last_slow.map(|t| t.elapsed() >= Duration::from_millis(500)).unwrap_or(true);
        if slow {
            last_slow = Some(Instant::now());
            panel_open = hub::app()
                .get_webview_window("panel")
                .map(|p| p.is_visible().unwrap_or(false) && !p.is_minimized().unwrap_or(false))
                .unwrap_or(false);
        }
        let isle = island::state();
        let hidden = panel_open
            || (place.dodge && isle.fullscreen)
            || (place.mode == "bar" && (isle.expanded || !island::is_visible()));
        let visible = dragging || !hidden;

        if !dragging && (slow || visible != shown) {
            if let (Some(goal), Ok(now)) = (target(&place), win.outer_position()) {
                if goal != now {
                    let _ = win.set_position(goal);
                }
            }
        }
        if visible != shown {
            let _ = if visible { win.show() } else { win.hide() };
            shown = visible;
        }
        let over = visible
            && (dragging
                || match (cursor(), area) {
                    (Some((cx, cy)), Some((x, y, w, h))) => cx >= x && cy >= y && cx <= x + w && cy <= y + h,
                    _ => false,
                });
        if over != interactive {
            let _ = win.set_ignore_cursor_events(!over);
            interactive = over;
        }
    }
}

// ------------------------------------------------------------------ Painel e joguinhos

const PANEL_TABS: [&str; 5] = ["routine", "bot", "mind", "pc", "radial"];
const GAMES: [&str; 3] = ["rings", "tictactoe", "memory"];

pub fn open_panel(app: &AppHandle, tab: &str) {
    let tab = if PANEL_TABS.contains(&tab) { tab } else { "routine" };
    if let Some(win) = app.get_webview_window("panel") {
        hub::emit("panel:tab", tab.to_string());
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }
    // Cabe em telas pequenas: nunca maior que a área útil.
    let (mut w, mut h) = (1140.0, 720.0);
    if let Some(monitor) = island_monitor(app) {
        let (_, _, mw, mh, s) = bounds(&monitor);
        w = f64::min(w, mw / s - 24.0);
        h = f64::min(h, mh / s - 24.0);
    }
    let built = WebviewWindowBuilder::new(app, "panel", WebviewUrl::App(format!("panel.html?tab={tab}").into()))
        .title("Painel · Dynamic Island")
        .inner_size(w, h)
        .min_inner_size(520.0, 420.0)
        .center()
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(true)
        .additional_browser_args(&crate::webview_args())
        .build();
    match built {
        Ok(win) => {
            let _ = win.set_focus();
        }
        Err(error) => eprintln!("[painel] {error}"),
    }
}

pub fn open_games(app: &AppHandle, game: &str) {
    let game = if GAMES.contains(&game) { game } else { "rings" };
    if let Some(win) = app.get_webview_window("games") {
        hub::emit("games:open", game.to_string());
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }
    let built = WebviewWindowBuilder::new(app, "games", WebviewUrl::App(format!("games.html?game={game}").into()))
        .title("Joguinhos · Dynamic Island")
        .inner_size(420.0, 560.0)
        .center()
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .additional_browser_args(&crate::webview_args())
        .build();
    if let Ok(win) = built {
        let _ = win.set_focus();
    }
}

// ------------------------------------------------------------------ Ficar de olho (só números do PC)

/// Segundos sem mexer no mouse nem no teclado.
pub fn idle_seconds() -> u64 {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    unsafe {
        if !GetLastInputInfo(&mut info).as_bool() {
            return 0;
        }
        (GetTickCount().wrapping_sub(info.dwTime) / 1000) as u64
    }
}

#[derive(Serialize)]
pub struct Watch {
    /// Bytes por segundo chegando na placa de rede mais ocupada.
    down: f64,
    fullscreen: bool,
    /// Programa vigiado: existe? Uso de processador (100 = um núcleo inteiro).
    program: Option<(bool, f32)>,
    foreground: String,
    temperature: Option<f32>,
    battery: Option<(u8, bool)>,
}

struct Meter {
    system: System,
    networks: Networks,
    at: Instant,
}

static METER: Mutex<Option<Meter>> = Mutex::new(None);

fn foreground_pid() -> u32 {
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid)) };
    pid
}

fn battery() -> Option<(u8, bool)> {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut status = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut status).ok()? };
    // 255 = desconhecido; 128 = sem bateria (PC de mesa).
    (status.BatteryLifePercent <= 100 && status.BatteryFlag & 128 == 0).then_some((status.BatteryLifePercent, status.ACLineStatus == 1))
}

pub fn watch(exe: Option<String>, heat: bool) -> Watch {
    let mut guard = lock(&METER);
    let meter = guard.get_or_insert_with(|| Meter {
        system: System::new(),
        networks: Networks::new_with_refreshed_list(),
        at: Instant::now(),
    });
    let seconds = meter.at.elapsed().as_secs_f64();
    meter.networks.refresh(true);
    meter.at = Instant::now();
    // A mesma conexão aparece em várias placas virtuais: vale a mais ocupada, sem somar.
    let received = meter.networks.iter().map(|(_, n)| n.received()).max().unwrap_or(0);
    let down = if seconds > 0.5 { received as f64 / seconds } else { 0.0 };

    let front = Pid::from_u32(foreground_pid());
    let kind = ProcessRefreshKind::nothing().with_cpu();
    let program = match exe.filter(|e| !e.is_empty()) {
        Some(exe) => {
            meter.system.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
            let matching: Vec<f32> = meter
                .system
                .processes()
                .values()
                .filter(|p| p.name().to_string_lossy().eq_ignore_ascii_case(&exe))
                .map(|p| p.cpu_usage())
                .collect();
            Some((!matching.is_empty(), matching.iter().sum()))
        }
        None => {
            meter.system.refresh_processes_specifics(ProcessesToUpdate::Some(&[front]), true, kind);
            None
        }
    };
    let foreground = meter.system.process(front).map(|p| p.name().to_string_lossy().into_owned()).unwrap_or_default();
    let temperature = heat
        .then(|| Components::new_with_refreshed_list().iter().filter_map(|c| c.temperature()).fold(None, |a: Option<f32>, t| Some(a.map_or(t, |a| a.max(t)))))
        .flatten();
    Watch {
        down,
        fullscreen: island::state().fullscreen,
        program,
        foreground,
        temperature,
        battery: if heat { battery() } else { None },
    }
}

/// Programas que mais pesam agora, para escolher qual vigiar.
pub fn programs() -> Vec<String> {
    let mut system = System::new();
    let kind = ProcessRefreshKind::nothing().with_cpu().with_memory();
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
    thread::sleep(sysinfo::MINIMUM_CPU_UPDATE_INTERVAL);
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
    let mut by_name: std::collections::HashMap<String, (f32, u64)> = std::collections::HashMap::new();
    for p in system.processes().values() {
        let name = p.name().to_string_lossy().into_owned();
        if name.to_lowercase().ends_with(".exe") && !name.eq_ignore_ascii_case("svchost.exe") && !name.to_lowercase().contains("dynamic") {
            let entry = by_name.entry(name).or_default();
            entry.0 += p.cpu_usage();
            entry.1 += p.memory();
        }
    }
    let mut list: Vec<_> = by_name.into_iter().collect();
    list.sort_by(|a, b| b.1 .0.total_cmp(&a.1 .0));
    let mut names: Vec<String> = list.iter().take(6).map(|(n, _)| n.clone()).collect();
    list.sort_by(|a, b| b.1 .1.cmp(&a.1 .1));
    for (name, _) in list {
        if names.len() >= 12 {
            break;
        }
        if !names.contains(&name) {
            names.push(name);
        }
    }
    names
}
