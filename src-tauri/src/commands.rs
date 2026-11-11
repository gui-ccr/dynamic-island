//! Comandos chamados pela interface (invoke) e reações às mudanças de configuração.
//!
//! Todos os comandos são `async`: rodam fora da thread principal. No Windows, um comando
//! síncrono que cria janela (card da letra, card do Claude) trava a thread principal para
//! sempre, e um que espera um Mutex segura a janela e a bandeja junto.

use crate::model::{ClaudeResponse, IslandSizes};
use crate::{claude, clipboard, devices, downloads, hub, integrations, island, lyrics, media, notes, notifications, privacy, secrets, shelf, spotify, tray};
use serde_json::{json, Value};
use tauri::{Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

/// Aplica um patch nas configurações e reage ao que mudou.
pub fn apply_settings(patch: Value) {
    let value = {
        let mut settings = hub::settings();
        settings.apply(&patch);
        settings.value().clone()
    };
    let touches = |key: &str| patch.get(key).is_some();
    if touches("docked") || touches("monitor") || touches("ui") {
        island::place();
    }
    if touches("launchAtLogin") {
        crate::set_autostart(value.get("launchAtLogin").and_then(Value::as_bool).unwrap_or(false));
    }
    if touches("shortcut") {
        crate::register_shortcut();
    }
    if touches("focus") || touches("docked") {
        tray::refresh(hub::app());
    }
    if touches("spotify") || touches("modules") {
        spotify::refresh_connection();
    }
    if touches("modules") {
        integrations::refresh();
    }
    hub::emit("settings:changed", value);
}

#[tauri::command(async)]
pub fn snapshot() -> Value {
    let (track, thumb) = media::snapshot();
    let mut out = json!({
        "state": island::state(),
        "settings": hub::settings().value().clone(),
        "track": track,
        "thumb": thumb,
        "notifications": notifications::snapshot(),
        "claude": claude::snapshot(),
        "claudeHooks": claude::hooks_installed(),
        "clipboard": clipboard::snapshot(),
        "devices": devices::snapshot(),
        "privacy": privacy::snapshot(),
        "downloads": downloads::snapshot(),
        "shelf": shelf::snapshot(),
        "lyrics": lyrics::snapshot(),
        "notes": notes::snapshot(),
        "monitors": island::monitors(),
        "isPackaged": !cfg!(debug_assertions),
        "userName": crate::first_name(),
        "appVersion": hub::app().package_info().version.to_string(),
    });
    for extra in [integrations::snapshot(), spotify::snapshot()] {
        if let (Some(out), Some(extra)) = (out.as_object_mut(), extra.as_object()) {
            out.extend(extra.clone());
        }
    }
    out
}

#[tauri::command(async)]
pub fn set_sizes(sizes: IslandSizes) {
    island::set_sizes(sizes);
}

#[tauri::command(async)]
pub fn toggle_pin() {
    island::toggle_pin();
}

#[tauri::command(async)]
pub fn set_keyboard(active: bool) {
    island::set_keyboard(active);
}

#[tauri::command(async)]
pub fn update_settings(patch: Value) {
    apply_settings(patch);
}

#[tauri::command(async)]
pub fn media_command(command: String) {
    std::thread::spawn(move || media::command(&command));
}

/// Volume do app que está tocando (`source` = nome do app, ex.: "Spotify").
#[tauri::command(async)]
pub fn volume_get(source: String) -> Option<crate::volume::Volume> {
    crate::volume::get(&source)
}

#[tauri::command(async)]
pub fn volume_set(source: String, level: Option<f32>, muted: Option<bool>) -> Option<crate::volume::Volume> {
    crate::volume::set(&source, level, muted)
}

#[tauri::command(async)]
pub fn list_monitors() -> Value {
    json!(island::monitors())
}

// ------------------------------------------------------------------ Notificações e área de transferência

#[tauri::command(async)]
pub fn notifications_clear() {
    notifications::clear();
}

#[tauri::command(async)]
pub fn clipboard_copy(id: String) {
    std::thread::spawn(move || clipboard::copy(&id));
}

#[tauri::command(async)]
pub fn clipboard_remove(id: String) {
    clipboard::remove(&id);
}

#[tauri::command(async)]
pub fn clipboard_clear() {
    clipboard::clear();
}

#[tauri::command(async)]
pub fn copy_text(text: String) {
    if text.len() < 2000 {
        std::thread::spawn(move || clipboard::copy_text(&text));
    }
}

// ------------------------------------------------------------------ Claude

#[tauri::command(async)]
pub fn claude_dismiss(id: String) {
    claude::dismiss(&id);
}

#[tauri::command(async)]
pub fn claude_respond(id: String, response: ClaudeResponse) {
    claude::respond(&id, response);
}

#[tauri::command(async)]
pub fn claude_history(id: String) -> Value {
    json!(claude::history(&id))
}

#[tauri::command(async)]
pub fn claude_connect(connect: bool) {
    if let Err(error) = claude::set_hooks(connect) {
        eprintln!("[claude] hooks: {error}");
    }
    hub::emit("claude:hooks", claude::hooks_installed());
}

#[tauri::command(async)]
pub fn claude_new_session(cwd: String, prompt: String) -> String {
    match claude::new_session(&cwd, &prompt) {
        Ok(()) => {
            crate::commands::apply_settings(json!({ "claudeDefaultDir": cwd }));
            String::new()
        }
        Err(error) => error,
    }
}

#[tauri::command(async)]
pub fn claude_recent_dirs() -> Value {
    json!(claude::recent_dirs())
}

#[tauri::command(async)]
pub fn pick_folder(app: tauri::AppHandle) -> Option<String> {
    use tauri_plugin_dialog::DialogExt;
    island::set_keyboard(true);
    let folder = app.dialog().file().set_title("Pasta do projeto").blocking_pick_folder();
    island::set_keyboard(false);
    folder.and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned())
}

/// Card separado, à direita da ilha, para ler e responder uma sessão.
#[tauri::command(async)]
pub fn reader_open(app: tauri::AppHandle, id: String) {
    if !claude::snapshot().iter().any(|s| s.id == id) {
        return;
    }
    let url = format!("reader.html?session={id}");
    let position = island_right_edge(&app);
    if let Some(win) = app.get_webview_window("reader") {
        let _ = win.navigate(tauri::Url::parse(&format!("http://tauri.localhost/{url}")).expect("url"));
        if let Some(pos) = position {
            let _ = win.set_position(pos);
        }
        let _ = win.show();
        let _ = win.set_focus();
        return;
    }
    let builder = WebviewWindowBuilder::new(&app, "reader", WebviewUrl::App(url.into()))
        .title("Claude · Dynamic Island")
        .inner_size(440.0, 600.0)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .additional_browser_args(crate::WEBVIEW_ARGS);
    if let Ok(win) = builder.build() {
        if let Some(pos) = position {
            let _ = win.set_position(pos);
        }
    }
}

fn island_right_edge(app: &tauri::AppHandle) -> Option<PhysicalPosition<i32>> {
    let island = app.get_webview_window("island")?;
    let monitor = island.current_monitor().ok()??;
    let scale = monitor.scale_factor();
    let (mx, my) = (monitor.position().x, monitor.position().y);
    let mw = monitor.size().width as i32;
    let width = (440.0 * scale) as i32;
    let x = (mx + mw / 2 + (290.0 * scale) as i32 + (16.0 * scale) as i32).min(mx + mw - width - (8.0 * scale) as i32);
    Some(PhysicalPosition::new(x, my + (10.0 * scale) as i32))
}

#[tauri::command(async)]
pub fn reader_close(app: tauri::AppHandle) {
    // Fecha de verdade: a janela não fica consumindo memória escondida.
    if let Some(win) = app.get_webview_window("reader") {
        let _ = win.close();
    }
}

// ------------------------------------------------------------------ Prateleira e downloads

#[tauri::command(async)]
pub fn shelf_add(paths: Vec<String>) {
    if hub::settings().module("shelf") {
        shelf::add(paths);
    }
}

#[tauri::command(async)]
pub fn shelf_remove(id: String) {
    shelf::remove(&id);
}

#[tauri::command(async)]
pub fn shelf_clear() {
    shelf::clear();
}

#[tauri::command(async)]
pub fn shelf_open(id: String) {
    shelf::open(&id);
}

/// Arrastar da ilha para outro app: mostra o arquivo selecionado no Explorer.
#[tauri::command(async)]
pub fn shelf_drag(id: String) {
    if let Some(path) = shelf::path_of(&id) {
        shelf::reveal(&path);
    }
}

#[tauri::command(async)]
pub fn open_download(path: String, reveal: bool) {
    downloads::open(&path, reveal);
}

// ------------------------------------------------------------------ Integrações

#[tauri::command(async)]
pub fn set_secret(name: String, value: String) {
    if name != "githubToken" && name != "calendarUrl" {
        return;
    }
    secrets::set(&name, value.trim());
    integrations::refresh();
}

#[tauri::command(async)]
pub fn refresh_integrations() {
    integrations::refresh();
}

#[tauri::command(async)]
pub fn spotify_connect() {
    spotify::connect();
}

#[tauri::command(async)]
pub fn spotify_disconnect() {
    spotify::disconnect();
}

#[tauri::command(async)]
pub fn notes_save(data: Value) -> Result<(), String> {
    notes::save(data)
}

/// Card redimensionável da letra. Abre ao lado da ilha; clicar de novo fecha.
#[tauri::command(async)]
pub fn lyrics_card_toggle(app: tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("lyrics") {
        let _ = win.close();
        return;
    }
    let position = island_right_edge(&app);
    let builder = WebviewWindowBuilder::new(&app, "lyrics", WebviewUrl::App("lyrics.html".into()))
        .title("Letra · Dynamic Island")
        .inner_size(400.0, 560.0)
        .min_inner_size(280.0, 240.0)
        .decorations(false)
        .resizable(true)
        .shadow(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .additional_browser_args(crate::WEBVIEW_ARGS);
    if let Ok(win) = builder.build() {
        if let Some(pos) = position {
            let _ = win.set_position(pos);
        }
    }
}

#[tauri::command(async)]
pub fn lyrics_card_close(app: tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("lyrics") {
        let _ = win.close();
    }
}

/// Só GitHub e links de reunião (Meet, Teams, Zoom).
fn allowed_url(raw: &str) -> bool {
    let Ok(url) = url::Url::parse(raw) else { return false };
    if url.scheme() != "https" {
        return false;
    }
    let host = url.host_str().unwrap_or_default();
    matches!(host, "github.com" | "meet.google.com" | "teams.microsoft.com" | "teams.live.com" | "zoom.us")
        || host.ends_with(".zoom.us")
}

#[tauri::command(async)]
pub fn open_url(url: String) {
    if allowed_url(&url) {
        crate::win::open(&url);
    }
}

#[tauri::command(async)]
pub fn open_external(target: String) {
    let url = match target.as_str() {
        "spotify-dashboard" => "https://developer.spotify.com/dashboard",
        "github-tokens" => "https://github.com/settings/tokens/new?scopes=repo&description=Dynamic%20Island",
        _ => return,
    };
    crate::win::open(url);
}
