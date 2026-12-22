//! Aba WhatsApp: o WhatsApp Web numa janela própria, encaixada dentro da ilha aberta.
//!
//! É o site oficial: a pessoa entra com o QR code dela e a sessão fica no perfil do app.
//! O Tauri recusa comandos vindos de páginas externas, e aqui a janela só navega em
//! endereços do WhatsApp; o resto abre no navegador.

use crate::{hub, island, win};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::webview::NewWindowResponse;
use tauri::{Manager, PhysicalPosition, PhysicalSize, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, GetForegroundWindow, IsWindowVisible, ShowWindowAsync, GA_ROOTOWNER, SW_HIDE, SW_SHOWNOACTIVATE};

/// Margens dentro da ilha aberta (DIP): abas em cima, a mesma borda dos outros lados.
const TOP: f64 = 64.0;
const SIDE: f64 = 14.0;

static CREATING: Mutex<()> = Mutex::new(());
/// A aba está na tela (o pedido mais recente vale, mesmo com a janela ainda nascendo).
static WANTED: AtomicBool = AtomicBool::new(false);

fn is_whatsapp(url: &Url) -> bool {
    if matches!(url.scheme(), "about" | "blob" | "data") {
        return true;
    }
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https" && (host == "whatsapp.com" || host.ends_with(".whatsapp.com"))
}

fn open_outside(url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let url = url.to_string();
        std::thread::spawn(move || win::open(&url));
    }
}

fn window() -> Option<WebviewWindow> {
    let _one = hub::lock(&CREATING);
    let app = hub::app();
    if let Some(w) = app.get_webview_window("whatsapp") {
        return Some(w);
    }
    let owner = app.get_webview_window("island")?;
    let url = Url::parse("https://web.whatsapp.com/").ok()?;
    let w = WebviewWindowBuilder::new(app, "whatsapp", WebviewUrl::External(url))
        .title("WhatsApp · Dynamic Island")
        .owner(&owner)
        .ok()?
        .inner_size(1112.0, 602.0)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible(false)
        .focused(false)
        .background_color(tauri::window::Color(17, 27, 33, 255))
        .additional_browser_args(&crate::webview_args())
        .on_navigation(|url| {
            let inside = is_whatsapp(url);
            if !inside {
                open_outside(url);
            }
            inside
        })
        .on_new_window(|url, _| {
            open_outside(&url);
            NewWindowResponse::Deny
        })
        .build()
        .map_err(|error| eprintln!("[whatsapp] {error}"))
        .ok()?;
    round_corners(&w);
    Some(w)
}

fn round_corners(w: &WebviewWindow) {
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
    if let Ok(hwnd) = w.hwnd() {
        let value = DWMWCP_ROUND;
        let _ = unsafe { DwmSetWindowAttribute(HWND(hwnd.0), DWMWA_WINDOW_CORNER_PREFERENCE, &value as *const _ as *const _, 4) };
    }
}

pub fn show() {
    WANTED.store(true, Ordering::Relaxed);
    let Some(w) = window() else { return };
    let Some((x, y, width, height, k)) = island::open_area() else { return };
    let (top, side) = ((TOP * k).round() as i32, (SIDE * k).round() as i32);
    let _ = w.set_position(PhysicalPosition::new(x + side, y + top));
    let _ = w.set_size(PhysicalSize::new((width - 2 * side).max(1) as u32, (height - top - side).max(1) as u32));
    // Já saiu da aba enquanto a janela nascia.
    if !WANTED.load(Ordering::Relaxed) {
        return;
    }
    // Sem roubar o teclado: só passar o mouse na ilha não pode tirar você do que digita.
    set_visible(&w, true);
    // Fechou no meio do caminho: o último pedido vale.
    if !WANTED.load(Ordering::Relaxed) {
        set_visible(&w, false);
    }
}

/// Mostrar e esconder sempre pelo Windows. O `hide()` do Tauri não faz nada numa janela
/// mostrada por fora dele: para ele, ela já está oculta.
fn set_visible(w: &WebviewWindow, visible: bool) {
    if let Ok(hwnd) = w.hwnd() {
        let _ = unsafe { ShowWindowAsync(HWND(hwnd.0), if visible { SW_SHOWNOACTIVATE } else { SW_HIDE }) };
    }
}

pub fn hide() {
    WANTED.store(false, Ordering::Relaxed);
    if let Some(w) = hub::app().get_webview_window("whatsapp") {
        set_visible(&w, false);
    }
}

/// Trava: com a ilha fechada, a janela nunca fica na tela.
pub fn enforce_closed() {
    if let Some(w) = hub::app().get_webview_window("whatsapp") {
        if w.hwnd().is_ok_and(|h| unsafe { IsWindowVisible(HWND(h.0)) }.as_bool()) {
            hide();
        }
    }
}

/// Digitando no WhatsApp (ou escolhendo um arquivo nele): a ilha fica aberta.
pub fn in_use(island: isize) -> bool {
    WANTED.load(Ordering::Relaxed)
        && unsafe {
            let front = GetForegroundWindow();
            !front.is_invalid() && front.0 as isize != island && GetAncestor(front, GA_ROOTOWNER).0 as isize == island
        }
}

pub fn reload() {
    if let Some(w) = hub::app().get_webview_window("whatsapp") {
        if let Ok(url) = Url::parse("https://web.whatsapp.com/") {
            let _ = w.navigate(url);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn so_navega_no_whatsapp() {
        let ok = |s: &str| is_whatsapp(&Url::parse(s).unwrap());
        assert!(ok("https://web.whatsapp.com/") && ok("https://faq.whatsapp.com/x") && ok("blob:https://web.whatsapp.com/1"));
        assert!(!ok("http://web.whatsapp.com/") && !ok("https://whatsapp.com.evil.com/") && !ok("https://evilwhatsapp.com/") && !ok("http://tauri.localhost/"));
    }
}
