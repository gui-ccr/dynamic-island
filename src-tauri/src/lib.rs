//! Orla para Windows (Tauri). A interface (HTML/CSS/TS) é a mesma da versão
//! Electron; aqui ficam a janela, a bandeja e a integração com o Windows.

mod bot;
mod claude;
mod clipboard;
mod commands;
mod data;
mod devices;
mod downloads;
mod filedrop;
mod hub;
mod integrations;
mod island;
mod jira;
mod lyrics;
mod media;
mod model;
mod notes;
mod notifications;
mod pc;
mod privacy;
mod radial;
mod secrets;
mod settings;
mod shelf;
mod spotify;
mod tray;
mod volume;
mod whatsapp;
mod win;

/// Modo hook do Claude Code (`dynamic-island.exe --claude-hook`): repassa o evento e sai.
pub fn run_claude_hook() {
    claude::run_hook();
}

use std::sync::Mutex;
use tauri::{Manager, RunEvent};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// Argumentos do WebView2 (iguais em todas as janelas, que compartilham o mesmo navegador).
/// Com a placa de vídeo: aberta, a ilha é grande, e por software a animação caía a 30 quadros/s.
const WEBVIEW_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-extensions --no-first-run";

/// Em desenvolvimento, DYNAMIC_ISLAND_WEBVIEW_ARGS troca os argumentos (para medir desempenho).
pub fn webview_args() -> String {
    #[cfg(debug_assertions)]
    if let Ok(args) = std::env::var("DYNAMIC_ISLAND_WEBVIEW_ARGS") {
        return args;
    }
    WEBVIEW_ARGS.into()
}

/// Inicializa o WinRT na thread atual (necessário para as APIs de mídia e notificações).
pub fn winrt_init() {
    unsafe {
        let _ = windows::Win32::System::WinRT::RoInitialize(windows::Win32::System::WinRT::RO_INIT_MULTITHREADED);
    }
}

/// Primeiro nome do usuário do Windows (ex.: "guilherme.silva" -> "Guilherme").
pub fn first_name() -> String {
    let user = std::env::var("USERNAME").unwrap_or_default();
    let raw = user.split(['.', ' ', '_', '-']).next().unwrap_or_default();
    let mut chars = raw.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + &chars.as_str().to_lowercase(),
        None => String::new(),
    }
}

pub fn set_autostart(enabled: bool) {
    // Em desenvolvimento o executável é temporário: só o app instalado entra na inicialização.
    if cfg!(debug_assertions) {
        return;
    }
    let autostart = hub::app().autolaunch();
    let _ = if enabled { autostart.enable() } else { autostart.disable() };
}

static SHORTCUT: Mutex<Option<String>> = Mutex::new(None);

/// Registra o atalho global das configurações (padrão Ctrl+Shift+Espaço): abre e fixa a ilha.
/// Avisa a interface se outro programa já usa a combinação.
pub fn register_shortcut() {
    let app = hub::app();
    let wanted = hub::settings().str("/shortcut");
    let mut current = hub::lock(&SHORTCUT);
    if let Some(old) = current.take() {
        let _ = app.global_shortcut().unregister(old.as_str());
    }
    if wanted.is_empty() {
        return;
    }
    let result = app.global_shortcut().on_shortcut(wanted.as_str(), |_app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            island::set_visible(true);
            let open = island::toggle_open();
            hub::emit("island:quick", open);
        }
    });
    match result {
        Ok(()) => {
            hub::emit("shortcut:status", serde_json::json!({ "shortcut": wanted, "ok": true }));
            *current = Some(wanted);
        }
        Err(error) => {
            eprintln!("[atalho] não consegui registrar {wanted}: {error}");
            hub::emit("shortcut:status", serde_json::json!({ "shortcut": wanted, "ok": false }));
        }
    }
}

/// Configurações da versão Electron, na primeira vez que a versão Tauri abre.
fn migrate_settings(dir: &std::path::Path) {
    let target = dir.join("settings.json");
    if target.exists() {
        return;
    }
    if let Some(roaming) = dirs::config_dir() {
        let old = roaming.join("Dynamic Island").join("settings.json");
        if old.exists() {
            let _ = std::fs::create_dir_all(dir);
            let _ = std::fs::copy(old, target);
        }
    }
}

pub fn run() {
    tauri::Builder::default()
        // Uma instância só: abrir de novo apenas mostra a ilha.
        .plugin(tauri_plugin_single_instance::init(|_app, _args, _cwd| island::set_visible(true)))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            migrate_settings(&dir);
            hub::init(app.handle().clone(), settings::Settings::load(dir));
            island::create(app)?;
            tray::create(app)?;
            media::start();
            notifications::start();
            devices::start();
            privacy::start();
            clipboard::start();
            downloads::start();
            shelf::load();
            integrations::start();
            spotify::refresh_connection();
            spotify::start();
            claude::start();
            // Hooks de uma versão anterior (Node/Electron, tempo-limite menor): atualiza.
            // Em desenvolvimento, não: eles passariam a apontar para o executável temporário.
            std::thread::spawn(|| {
                if !cfg!(debug_assertions) && claude::hooks_outdated() {
                    let _ = claude::set_hooks(true);
                }
            });
            bot::start();
            radial::register();
            whatsapp::start();
            register_shortcut();
            set_autostart(hub::settings().bool("/launchAtLogin"));
            // Só em desenvolvimento: DYNAMIC_ISLAND_TABS=media,notes abre a ilha e passa pelas
            // abas (uma a cada 3 s; "-" fecha), para conferir a interface sem mexer no mouse.
            #[cfg(debug_assertions)]
            if let Ok(tabs) = std::env::var("DYNAMIC_ISLAND_TABS") {
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(4));
                    for tab in tabs.split(',') {
                        if tab.trim() == "-" {
                            island::toggle_open();
                        } else {
                            hub::emit("island:open-tab", tab.trim().to_string());
                        }
                        std::thread::sleep(std::time::Duration::from_secs(3));
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::snapshot,
            commands::set_sizes,
            commands::toggle_pin,
            commands::set_keyboard,
            commands::update_settings,
            commands::media_command,
            commands::volume_get,
            commands::volume_set,
            commands::list_monitors,
            commands::open_url,
            commands::open_external,
            commands::notifications_clear,
            commands::clipboard_copy,
            commands::clipboard_remove,
            commands::clipboard_clear,
            commands::copy_text,
            commands::claude_dismiss,
            commands::claude_respond,
            commands::claude_history,
            commands::claude_connect,
            commands::claude_new_session,
            commands::claude_recent_dirs,
            commands::pick_folder,
            commands::reader_open,
            commands::reader_close,
            commands::shelf_add,
            commands::shelf_remove,
            commands::shelf_clear,
            commands::shelf_open,
            commands::shelf_drag,
            commands::open_download,
            commands::set_secret,
            jira::jira_connect,
            jira::jira_disconnect,
            jira::jira_site,
            jira::jira_me,
            jira::jira_mine,
            jira::jira_boards,
            jira::jira_board,
            jira::jira_issue,
            jira::jira_steps,
            jira::jira_advance,
            jira::jira_people,
            jira::jira_assign,
            jira::jira_comment,
            jira::jira_open,
            jira::jira_photo,
            commands::refresh_integrations,
            commands::spotify_connect,
            commands::spotify_disconnect,
            commands::notes_save,
            commands::lyrics_card_toggle,
            commands::lyrics_card_close,
            commands::data_all,
            commands::data_set,
            commands::panel_open,
            commands::games_open,
            commands::bot_power,
            commands::bot_place,
            commands::bot_area,
            commands::bot_grab,
            commands::bot_drag,
            commands::bot_release,
            commands::bot_cursor,
            commands::bot_watch,
            commands::bot_programs,
            commands::idle_seconds,
            commands::open_downloads_folder,
            commands::pc_stats,
            commands::pc_light,
            commands::pc_about,
            commands::background_get,
            commands::background_pick,
            commands::pc_close_app,
            commands::pc_temp,
            commands::pc_empty_bin,
            commands::pc_energy,
            commands::pc_set_plan,
            commands::pc_schedule,
            commands::whatsapp_show,
            commands::whatsapp_hide,
            commands::whatsapp_open,
            commands::whatsapp_reload,
            commands::radial_register,
            commands::radial_is_open,
            commands::radial_close,
            commands::radial_run,
            commands::radial_volume,
            commands::radial_windows,
            commands::radial_focus,
        ])
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o app")
        .run(|_app, event| {
            if let RunEvent::Exit = event {
                island::dispose();
            }
        });
}
