//! Ícone na bandeja do Windows: mostrar/ocultar, modo foco, reservar espaço, configurações,
//! atualizações e Sair.

use crate::{hub, island};
use serde_json::json;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager, Wry};

pub fn create(app: &App) -> tauri::Result<()> {
    let menu = build_menu(app.handle())?;
    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().expect("ícone do app"))
        .tooltip("Dynamic Island")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .on_tray_icon_event(|_tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                island::set_visible(!island::is_visible());
            }
        })
        .build(app)?;
    Ok(())
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let (focus, docked) = {
        let s = hub::settings();
        (s.bool("/focus"), s.bool("/docked"))
    };
    Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, "toggle", "Mostrar / ocultar", true, None::<&str>)?,
            &CheckMenuItem::with_id(app, "focus", "Modo foco (sem avisos)", true, focus, None::<&str>)?,
            &CheckMenuItem::with_id(app, "docked", "Reservar espaço no topo", true, docked, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "settings", "Configurações", true, None::<&str>)?,
            &MenuItem::with_id(app, "updates", "Verificar atualizações", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?,
        ],
    )
}

/// Recria o menu quando uma opção marcável muda por outro caminho (ex.: pela ilha).
pub fn refresh(app: &AppHandle) {
    if let (Some(tray), Ok(menu)) = (app.tray_by_id("main"), build_menu(app)) {
        let _ = tray.set_menu(Some(menu));
    }
}

fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "toggle" => island::set_visible(!island::is_visible()),
        "focus" => {
            let focus = !hub::settings().bool("/focus");
            crate::commands::apply_settings(json!({ "focus": focus }));
        }
        "docked" => {
            let docked = !hub::settings().bool("/docked");
            crate::commands::apply_settings(json!({ "docked": docked }));
        }
        "settings" => {
            island::set_visible(true);
            hub::emit("island:open-tab", "settings");
        }
        "updates" => {
            island::set_visible(true);
            hub::emit("island:open-tab", "settings");
            hub::emit("app:check-updates", true);
        }
        "quit" => {
            island::dispose();
            app.exit(0);
        }
        _ => {}
    }
    let _ = app.get_webview_window("island");
}
