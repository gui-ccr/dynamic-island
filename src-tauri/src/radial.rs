//! Menu radial: abre em volta do mouse com o atalho (padrão Alt+Q). Segure, aponte e solte.

use crate::hub::{self, lock};
use crate::{bot, data, win};
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use windows::core::{BOOL, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
use windows::Win32::UI::WindowsAndMessaging::*;

/// Lado da janela (igual ao radial.css).
const SIZE: f64 = 640.0;
pub const SHORTCUTS: [&str; 3] = ["Alt+Q", "Alt+W", "Ctrl+Alt+Q"];

static CURRENT: Mutex<Option<String>> = Mutex::new(None);

/// Liga o atalho salvo. Devolve false se outro programa já usa a combinação.
pub fn register() -> bool {
    let app = hub::app();
    let config = data::get("radial");
    let mut current = lock(&CURRENT);
    if let Some(old) = current.take() {
        let _ = app.global_shortcut().unregister(old.as_str());
    }
    if !config.get("on").and_then(Value::as_bool).unwrap_or(true) {
        return true;
    }
    let wanted = config.get("shortcut").and_then(Value::as_str).filter(|s| SHORTCUTS.contains(s)).unwrap_or(SHORTCUTS[0]).to_string();
    let result = app.global_shortcut().on_shortcut(wanted.as_str(), |_app, _shortcut, event| match event.state {
        ShortcutState::Pressed => {
            // Criar janela aqui (thread principal) trava: vai para outra.
            std::thread::spawn(open);
        }
        ShortcutState::Released => hub::emit("radial:release", ()),
    });
    match result {
        Ok(()) => {
            *current = Some(wanted);
            std::thread::spawn(window);
            true
        }
        Err(error) => {
            eprintln!("[radial] {wanted}: {error}");
            false
        }
    }
}

static CREATING: Mutex<()> = Mutex::new(());

/// A janela, criada escondida se ainda não existe. Criar um WebView tira o foco do que está
/// na frente por um instante: por isso ela nasce junto com o app, e não na hora do atalho.
fn window() -> Option<WebviewWindow> {
    let _one = lock(&CREATING);
    let app = hub::app();
    if let Some(w) = app.get_webview_window("radial") {
        return Some(w);
    }
    WebviewWindowBuilder::new(app, "radial", WebviewUrl::App("radial.html".into()))
        .title("Menu · Orla")
        .inner_size(SIZE, SIZE)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .focused(false)
        .additional_browser_args(&crate::webview_args())
        .build()
        .map_err(|error| eprintln!("[radial] {error}"))
        .ok()
}

pub fn is_open() -> bool {
    hub::app().get_webview_window("radial").is_some_and(|w| w.is_visible().unwrap_or(false))
}

fn open() {
    let app = hub::app();
    let (x, y) = win::cursor();
    let Some(w) = window() else { return };
    if w.is_visible().unwrap_or(false) {
        // Tecla segurada repete o atalho: já está aberto.
        return;
    }
    let monitor = app
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .find(|m| {
            let (p, s) = (m.position(), m.size());
            x >= p.x && y >= p.y && x < p.x + s.width as i32 && y < p.y + s.height as i32
        });
    if let Some(m) = monitor {
        // Perto da borda, o menu entra inteiro na tela.
        let side = (SIZE * m.scale_factor()) as i32;
        let (p, s) = (m.position(), m.size());
        let fit = |v: i32, start: i32, size: u32| (v - side / 2).clamp(start, (start + size as i32 - side).max(start));
        let _ = w.set_position(PhysicalPosition::new(fit(x, p.x, s.width), fit(y, p.y, s.height)));
    }
    let _ = w.show();
    let _ = w.set_focus();
    if let Ok(hwnd) = w.hwnd() {
        win::force_foreground(hwnd.0 as isize);
    }
    hub::emit("radial:open", ());
}

pub fn close() {
    if let Some(w) = hub::app().get_webview_window("radial") {
        let _ = w.hide();
    }
}

/// Programas instalados: nome do executável e onde costuma ficar (variável do Windows + caminho).
type Places = &'static [(&'static str, &'static str)];
fn program(id: &str) -> Option<(&'static str, Places)> {
    match id {
        "maestri" => Some(("Maestri.exe", &[("LOCALAPPDATA", r"Programs\Maestri\Maestri.exe"), ("ProgramFiles", r"Maestri\Maestri.exe")])),
        "passwords" => Some(("KeePassXC.exe", &[("ProgramFiles", r"KeePassXC\KeePassXC.exe"), ("LOCALAPPDATA", r"Programs\KeePassXC\KeePassXC.exe")])),
        _ => None,
    }
}

fn installed(places: Places) -> Option<std::path::PathBuf> {
    places.iter().filter_map(|(var, rest)| std::env::var_os(var).map(|base| std::path::Path::new(&base).join(rest))).find(|p| p.is_file())
}

/// Já aberto: traz a janela para a frente. Fechado (ou só na bandeja): abre pelo executável.
fn open_program(exe: &str, places: Places) {
    let open = windows().into_iter().find(|w| w["exe"].as_str().is_some_and(|e| e.eq_ignore_ascii_case(exe)));
    if let Some(id) = open.and_then(|w| w["id"].as_i64()) {
        return focus(id);
    }
    match installed(places) {
        Some(path) => {
            win::open(&path.to_string_lossy());
        }
        None => eprintln!("[radial] {exe} não encontrado"),
    }
}

/// O que cada botão faz. A interface só manda o nome; endereço nenhum vem de fora.
pub fn run(id: &str) {
    if let Some(tab) = id.strip_prefix("panel:") {
        return bot::open_panel(hub::app(), tab);
    }
    if id == "mode" {
        // Quem guarda os modos é a ilha (modes.ts).
        return hub::emit("mode:next", ());
    }
    if let Some((exe, places)) = program(id) {
        return open_program(exe, places);
    }
    let target = match id {
        "explorer" => "shell:MyComputerFolder",
        "downloads" => "shell:Downloads",
        "desktop" => "shell:Desktop",
        "documents" => "shell:Personal",
        "trash" => "shell:RecycleBinFolder",
        "google" => "https://www.google.com",
        "youtube" => "https://www.youtube.com",
        "gmail" => "https://mail.google.com",
        "chatgpt" => "https://chatgpt.com",
        "claude" => "https://claude.ai",
        "whatsapp" => "https://web.whatsapp.com",
        "spotify" => "spotify:",
        "steam" => "steam://open/games",
        "calculator" => "calculator:",
        "clock" => "ms-clock:",
        "photos" => "ms-photos:",
        "capture" => "ms-screenclip:",
        "wifi" => "ms-settings:network-wifi",
        "bluetooth" => "ms-settings:bluetooth",
        "sound" => "ms-settings:sound",
        "display" => "ms-settings:display",
        "power" => "ms-settings:powersleep",
        "settings" => "ms-settings:",
        "update" => "ms-settings:windowsupdate",
        "apps" => "ms-settings:appsfeatures",
        "storage" => "ms-settings:storagesense",
        "personalize" => "ms-settings:personalization",
        "lock" => {
            let _ = std::process::Command::new("rundll32.exe").args(["user32.dll,LockWorkStation"]).spawn();
            return;
        }
        _ => return,
    };
    win::open(target);
}

/// Sobe ou desce o volume do sistema, como as teclas do teclado.
pub fn volume(up: bool) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYEVENTF_KEYUP, VK_VOLUME_DOWN, VK_VOLUME_UP};
    let key = if up { VK_VOLUME_UP } else { VK_VOLUME_DOWN }.0 as u8;
    unsafe {
        keybd_event(key, 0, Default::default(), 0);
        keybd_event(key, 0, KEYEVENTF_KEYUP, 0);
    }
}

// ------------------------------------------------------------------ Janelas abertas

fn exe_name(hwnd: HWND) -> Option<String> {
    use windows::Win32::System::Threading::*;
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 || pid == std::process::id() {
            return None;
        }
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buffer = [0u16; 520];
        let mut len = buffer.len() as u32;
        let read = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut len);
        let _ = CloseHandle(process);
        read.ok()?;
        let path = String::from_utf16_lossy(&buffer[..len as usize]);
        Some(path.rsplit('\\').next()?.to_string())
    }
}

/// Janela escondida pelo Windows (app da loja suspenso, outra área de trabalho).
fn cloaked(hwnd: HWND) -> bool {
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    let mut value = 0u32;
    unsafe { DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut value as *mut u32 as *mut _, 4) }.is_ok() && value != 0
}

unsafe extern "system" fn collect(hwnd: HWND, list: LPARAM) -> BOOL {
    let list = &mut *(list.0 as *mut Vec<Value>);
    let tool = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0;
    if IsWindowVisible(hwnd).as_bool() && !tool && !cloaked(hwnd) {
        let mut buffer = [0u16; 256];
        let len = GetWindowTextW(hwnd, &mut buffer).max(0) as usize;
        let title = String::from_utf16_lossy(&buffer[..len]);
        if !title.is_empty() && title != "Program Manager" {
            if let Some(exe) = exe_name(hwnd) {
                list.push(json!({ "id": hwnd.0 as i64, "title": title, "exe": exe }));
            }
        }
    }
    true.into()
}

pub fn windows() -> Vec<Value> {
    let mut list: Vec<Value> = Vec::new();
    let _ = unsafe { EnumWindows(Some(collect), LPARAM(&mut list as *mut _ as isize)) };
    list
}

pub fn focus(id: i64) {
    // Só janelas que estão na lista: o número vem da interface.
    if !windows().iter().any(|w| w["id"].as_i64() == Some(id)) {
        return;
    }
    let hwnd = HWND(id as isize as *mut _);
    unsafe {
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
    }
    win::force_foreground(id as isize);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn acha_so_programa_que_existe() {
        assert!(program("maestri").is_some() && program("passwords").is_some() && program("cmd").is_none());
        assert!(installed(&[("SystemRoot", r"System32\notepad.exe")]).is_some());
        assert!(installed(&[("SystemRoot", r"nao-existe.exe"), ("VARIAVEL_QUE_NAO_EXISTE", "x.exe")]).is_none());
    }
}
