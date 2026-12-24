//! Aba WhatsApp: o WhatsApp Web numa janela própria, encaixada dentro da ilha aberta.
//!
//! É o site oficial: a pessoa entra com o QR code dela e a sessão fica no perfil do app.
//! O Tauri recusa comandos vindos de páginas externas, e aqui a janela só navega em
//! endereços do WhatsApp; o resto abre no navegador.

use crate::model::NotificationItem;
use crate::{hub, island, notifications, win};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::webview::NewWindowResponse;
use tauri::{Manager, PhysicalPosition, PhysicalSize, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Controller, ICoreWebView2Notification, ICoreWebView2Profile4, ICoreWebView2_13, ICoreWebView2_19, ICoreWebView2_24, ICoreWebView2_8,
    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL, COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS,
    COREWEBVIEW2_PERMISSION_STATE_ALLOW, COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
};
use webview2_com::{take_pwstr, NotificationReceivedEventHandler, ProcessFailedEventHandler, SetPermissionStateCompletedHandler};
use webview_core::{Interface, PWSTR};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, GetForegroundWindow, IsWindowVisible, ShowWindowAsync, GA_ROOTOWNER, SW_HIDE, SW_SHOWNOACTIVATE};

/// Margens dentro da ilha aberta (DIP): abas em cima, a mesma borda dos outros lados.
const TOP: f64 = 64.0;
const SIDE: f64 = 14.0;

static CREATING: Mutex<()> = Mutex::new(());
/// A aba está na tela (o pedido mais recente vale, mesmo com a janela ainda nascendo).
static WANTED: AtomicBool = AtomicBool::new(false);

/// Escondido por este tempo, o WhatsApp fecha e devolve a memória (perto de 1 GB). Até lá
/// ele fica em modo de economia, ainda avisando das mensagens.
const CLOSE_AFTER: Duration = Duration::from_secs(30 * 60);
/// Desde quando está escondido. Vazio: está na tela ou não existe.
static HIDDEN_SINCE: Mutex<Option<Instant>> = Mutex::new(None);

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
        .title("WhatsApp · Orla")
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
    hear(&w);
    // Nasce escondido; quem chamou mostra se for o caso.
    *hub::lock(&HIDDEN_SINCE) = Some(Instant::now());
    Some(w)
}

/// Fecha a janela de verdade e espera ela sumir, para a próxima nascer limpa.
/// Não chamar na thread principal: é ela que fecha a janela.
fn close() {
    let _one = hub::lock(&CREATING);
    let app = hub::app();
    let Some(w) = app.get_webview_window("whatsapp") else { return };
    *hub::lock(&HIDDEN_SINCE) = None;
    let _ = app.run_on_main_thread(|| KEPT.with_borrow_mut(Vec::clear));
    let _ = w.destroy();
    for _ in 0..100 {
        if app.get_webview_window("whatsapp").is_none() {
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    eprintln!("[whatsapp] a janela não fechou");
}

/// Em desenvolvimento, DYNAMIC_ISLAND_WA_CLOSE troca o tempo (segundos), para testar o fechamento.
fn close_after() -> Duration {
    #[cfg(debug_assertions)]
    if let Some(secs) = std::env::var("DYNAMIC_ISLAND_WA_CLOSE").ok().and_then(|s| s.parse().ok()) {
        return Duration::from_secs(secs);
    }
    CLOSE_AFTER
}

/// Escondido há muito tempo: fecha. Tocando áudio (uma chamada, um recado), espera.
fn close_when_idle() {
    loop {
        std::thread::sleep(Duration::from_secs(30));
        let idle = hub::lock(&HIDDEN_SINCE).is_some_and(|since| since.elapsed() >= close_after());
        if idle && !WANTED.load(Ordering::Relaxed) && !playing_audio() {
            close();
        }
    }
}

fn playing_audio() -> bool {
    let Some(w) = hub::app().get_webview_window("whatsapp") else { return false };
    let (tx, rx) = std::sync::mpsc::channel();
    let _ = w.with_webview(move |webview| {
        let playing = unsafe {
            let mut on = Default::default();
            webview.controller().CoreWebView2().and_then(|c| c.cast::<ICoreWebView2_8>()).and_then(|c| c.IsDocumentPlayingAudio(&mut on)).is_ok() && on.as_bool()
        };
        let _ = tx.send(playing);
    });
    rx.recv_timeout(Duration::from_secs(5)).unwrap_or(false)
}

/// Escondida, a página para de desenhar e solta o que puder da memória.
fn set_resting(w: &WebviewWindow, resting: bool) {
    let _ = w.with_webview(move |webview| {
        let result = unsafe {
            let controller = webview.controller();
            controller.SetIsVisible(!resting).and_then(|_| controller.CoreWebView2()?.cast::<ICoreWebView2_19>()?.SetMemoryUsageTargetLevel(if resting {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            }))
        };
        if let Err(error) = result {
            eprintln!("[whatsapp] economia: {error}");
        }
    });
}

/// Os avisos só chegam com o WhatsApp carregado: quem já usou a aba tem ele em segundo
/// plano desde que o app abre.
pub fn start() {
    static CLOSER: std::sync::Once = std::sync::Once::new();
    CLOSER.call_once(|| hub::worker("whatsapp", close_when_idle));
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(8));
        if wants_notices() && used_before() {
            if let Some(w) = window() {
                if !WANTED.load(Ordering::Relaxed) {
                    set_resting(&w, true);
                }
            }
        }
    });
}

fn wants_notices() -> bool {
    let settings = hub::settings();
    settings.bool("/whatsappNotify") && settings.module("notifications")
}

fn used_before() -> bool {
    let Ok(dir) = hub::app().path().app_local_data_dir() else { return false };
    dir.join("EBWebView/Default/IndexedDB/https_web.whatsapp.com_0.indexeddb.leveldb").exists()
}

const MAX_KEPT: usize = 40;
thread_local! {
    /// Avisos do site, para um clique na ilha abrir a conversa certa. Só na thread da interface.
    static KEPT: std::cell::RefCell<Vec<(String, ICoreWebView2Notification)>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Deixa o site do WhatsApp avisar e traz os avisos para a ilha, em vez do aviso do Windows.
fn hear(w: &WebviewWindow) {
    let result = w.with_webview(|webview| {
        if let Err(error) = unsafe { connect(&webview.controller()) } {
            eprintln!("[whatsapp] sem avisos: {error}");
        }
    });
    if let Err(error) = result {
        eprintln!("[whatsapp] {error}");
    }
}

unsafe fn connect(controller: &ICoreWebView2Controller) -> webview_core::Result<()> {
    let core = controller.CoreWebView2()?;
    let profile: ICoreWebView2Profile4 = core.cast::<ICoreWebView2_13>()?.Profile()?.cast()?;
    profile.SetPermissionState(
        COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS,
        webview_core::w!("https://web.whatsapp.com"),
        COREWEBVIEW2_PERMISSION_STATE_ALLOW,
        &SetPermissionStateCompletedHandler::create(Box::new(|result| result)),
    )?;
    let mut token = 0;
    // A página caiu (falta de memória, por exemplo): fecha, e a aba abre uma nova.
    core.add_ProcessFailed(
        &ProcessFailedEventHandler::create(Box::new(|_, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(args) = args {
                args.ProcessFailedKind(&mut kind)?;
            }
            if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                std::thread::spawn(close);
            }
            Ok(())
        })),
        &mut token,
    )?;
    core.cast::<ICoreWebView2_24>()?.add_NotificationReceived(
        &NotificationReceivedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            args.SetHandled(true)?;
            if !wants_notices() {
                return Ok(());
            }
            let notice = args.Notification()?;
            let (mut title, mut body) = (PWSTR::null(), PWSTR::null());
            notice.Title(&mut title)?;
            notice.Body(&mut body)?;
            let _ = notice.ReportShown();
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let id = format!("ilha-{}", NEXT.fetch_add(1, Ordering::Relaxed));
            KEPT.with_borrow_mut(|kept| {
                kept.push((id.clone(), notice));
                if kept.len() > MAX_KEPT {
                    kept.remove(0);
                }
            });
            notifications::push(NotificationItem {
                id,
                app: "WhatsApp".into(),
                app_id: "ilha-whatsapp".into(),
                kind: "whatsapp".into(),
                title: take_pwstr(title),
                body: take_pwstr(body),
                time: hub::now_ms(),
                icon: None,
            });
            Ok(())
        })),
        &mut token,
    )
}

/// Avisa o site que a pessoa clicou: ele abre a conversa.
pub fn open(id: String) {
    let _ = hub::app().run_on_main_thread(move || {
        KEPT.with_borrow(|kept| {
            if let Some((_, notice)) = kept.iter().find(|(k, _)| *k == id) {
                let _ = unsafe { notice.ReportClicked() };
            }
        });
    });
}

fn round_corners(w: &WebviewWindow) {
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
    if let Ok(hwnd) = w.hwnd() {
        let value = DWMWCP_ROUND;
        let _ = unsafe { DwmSetWindowAttribute(HWND(hwnd.0), DWMWA_WINDOW_CORNER_PREFERENCE, &value as *const _ as *const _, 4) };
    }
}

/// Põe a janela na tela. A aba pede de novo a cada segundo: se já está tudo certo, não faz nada.
pub fn show() {
    let state = island::state();
    if !state.expanded {
        // A interface acha que a ilha está aberta e não está: conta o estado de agora.
        hub::emit("island:state", state);
        return;
    }
    WANTED.store(true, Ordering::Relaxed);
    let Some(w) = window() else { return };
    if on_screen(&w) {
        return;
    }
    let Some((x, y, width, height, k)) = island::open_area() else { return };
    let (top, side) = ((TOP * k).round() as i32, (SIDE * k).round() as i32);
    let _ = w.set_position(PhysicalPosition::new(x + side, y + top));
    let _ = w.set_size(PhysicalSize::new((width - 2 * side).max(1) as u32, (height - top - side).max(1) as u32));
    // Já saiu da aba enquanto a janela nascia.
    if !WANTED.load(Ordering::Relaxed) {
        return;
    }
    *hub::lock(&HIDDEN_SINCE) = None;
    set_resting(&w, false);
    // Sem roubar o teclado: só passar o mouse na ilha não pode tirar você do que digita.
    set_visible(&w, true);
    // Fechou no meio do caminho: o último pedido vale.
    if !WANTED.load(Ordering::Relaxed) {
        put_away(&w);
    }
}

fn on_screen(w: &WebviewWindow) -> bool {
    w.hwnd().is_ok_and(|h| unsafe { IsWindowVisible(HWND(h.0)) }.as_bool())
}

fn put_away(w: &WebviewWindow) {
    set_visible(w, false);
    set_resting(w, true);
    hub::lock(&HIDDEN_SINCE).get_or_insert_with(Instant::now);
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
        put_away(&w);
    }
}

/// Trava: com a ilha fechada, a janela nunca fica na tela.
pub fn enforce_closed() {
    if let Some(w) = hub::app().get_webview_window("whatsapp") {
        if on_screen(&w) {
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

/// "Tentar de novo": joga a janela fora e abre outra. Só recarregar a página não resolvia
/// quando a janela estava escondida ou nem existia.
pub fn reload() {
    close();
    show();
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
