//! Chamadas Win32: tela cheia, AppBar (reservar o topo), cursor e criptografia (DPAPI).

use windows::core::PCWSTR;
use windows::Win32::Foundation::{LocalFree, HLOCAL, HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPT_INTEGER_BLOB};
use windows::Win32::UI::Shell::{
    SHAppBarMessage, SHQueryUserNotificationState, ABE_TOP, ABM_NEW, ABM_QUERYPOS, ABM_REMOVE, ABM_SETPOS, APPBARDATA,
    QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetClassNameW, GetCursorPos, GetForegroundWindow, GetWindowLongPtrW, GetWindowRect, GWL_STYLE, WS_CAPTION, WS_THICKFRAME,
};

/// Traz a janela para o primeiro plano com o foco do teclado.
///
/// O Windows só deixa um app pegar o foco se ele já estiver em primeiro plano (o atalho
/// global dá essa permissão; um clique na ilha, que não ativa, não dá). Ligando a fila de
/// entrada à do app em primeiro plano por um instante, o pedido é aceito.
/// Precisa rodar na thread da janela (a principal).
pub fn force_foreground(hwnd: isize) {
    use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows::Win32::UI::Input::KeyboardAndMouse::SetFocus;
    use windows::Win32::UI::WindowsAndMessaging::{BringWindowToTop, GetWindowThreadProcessId, SetForegroundWindow};
    let hwnd = HWND(hwnd as *mut _);
    unsafe {
        let foreground = GetForegroundWindow();
        if foreground == hwnd {
            let _ = SetFocus(Some(hwnd));
            return;
        }
        let me = GetCurrentThreadId();
        let other = GetWindowThreadProcessId(foreground, None);
        let attached = other != 0 && other != me && AttachThreadInput(me, other, true).as_bool();
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        let _ = SetFocus(Some(hwnd));
        if attached {
            let _ = AttachThreadInput(me, other, false);
        }
    }
}

/// Posição do cursor em pixels físicos.
pub fn cursor() -> (i32, i32) {
    let mut point = POINT::default();
    unsafe {
        let _ = GetCursorPos(&mut point);
    }
    (point.x, point.y)
}

fn class_name(hwnd: HWND) -> String {
    let mut buffer = [0u16; 256];
    let len = unsafe { GetClassNameW(hwnd, &mut buffer) };
    String::from_utf16_lossy(&buffer[..len.max(0) as usize])
}

/// Há um app em tela cheia cobrindo o monitor `monitor` (retângulo físico)?
///
/// Regra: a janela em primeiro plano cobre o monitor inteiro e não tem barra de título nem
/// borda redimensionável (janelas maximizadas têm). Jogos em modo exclusivo vêm pelo shell.
pub fn is_fullscreen(monitor: (i32, i32, i32, i32), own: isize) -> bool {
    unsafe {
        if let Ok(state) = SHQueryUserNotificationState() {
            if state == QUNS_RUNNING_D3D_FULL_SCREEN {
                return true;
            }
        }
        let hwnd = GetForegroundWindow();
        if hwnd.0.is_null() || hwnd.0 as isize == own {
            return false;
        }
        let class = class_name(hwnd);
        if matches!(class.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
            return false;
        }
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
        if style & WS_CAPTION.0 == WS_CAPTION.0 || style & WS_THICKFRAME.0 != 0 {
            return false;
        }
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if !GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut info).as_bool() {
            return false;
        }
        let m = info.rcMonitor;
        if (m.left, m.top, m.right, m.bottom) != monitor {
            return false;
        }
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_err() {
            return false;
        }
        rect.left <= m.left && rect.top <= m.top && rect.right >= m.right && rect.bottom >= m.bottom
    }
}

/// AppBar: reserva uma faixa no topo do monitor (as janelas maximizadas começam abaixo).
pub struct AppBar {
    hwnd: isize,
    registered: bool,
}

impl AppBar {
    pub fn new(hwnd: isize) -> Self {
        AppBar { hwnd, registered: false }
    }

    fn data(&self, rect: RECT) -> APPBARDATA {
        APPBARDATA {
            cbSize: std::mem::size_of::<APPBARDATA>() as u32,
            hWnd: HWND(self.hwnd as *mut _),
            uCallbackMessage: 0x8001,
            uEdge: ABE_TOP,
            rc: rect,
            lParam: LPARAM(0),
        }
    }

    /// `rect` em pixels físicos.
    pub fn dock(&mut self, rect: (i32, i32, i32, i32)) {
        let (left, top, right, bottom) = rect;
        let mut data = self.data(RECT { left, top, right, bottom });
        unsafe {
            if !self.registered {
                SHAppBarMessage(ABM_NEW, &mut data);
                self.registered = true;
            }
            SHAppBarMessage(ABM_QUERYPOS, &mut data);
            data.rc.bottom = data.rc.top + (bottom - top);
            SHAppBarMessage(ABM_SETPOS, &mut data);
        }
    }

    pub fn undock(&mut self) {
        if !self.registered {
            return;
        }
        let mut data = self.data(RECT::default());
        unsafe {
            SHAppBarMessage(ABM_REMOVE, &mut data);
        }
        self.registered = false;
    }
}

/// Abre um link ou arquivo com o programa padrão do Windows (sem passar por um shell).
pub fn open(target: &str) -> bool {
    use windows::core::HSTRING;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let result = unsafe { ShellExecuteW(None, &HSTRING::from("open"), &HSTRING::from(target), None, None, SW_SHOWNORMAL) };
    result.0 as isize > 32
}

/// Criptografa com a conta do Windows (DPAPI): só este usuário, neste PC, consegue abrir.
pub fn protect(plain: &[u8]) -> Option<Vec<u8>> {
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: plain.len() as u32, pbData: plain.as_ptr() as *mut u8 };
        let mut output = CRYPT_INTEGER_BLOB::default();
        CryptProtectData(&input, PCWSTR::null(), None, None, None, 0, &mut output).ok()?;
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData as *mut _)));
        Some(bytes)
    }
}

pub fn unprotect(cipher: &[u8]) -> Option<Vec<u8>> {
    unsafe {
        let input = CRYPT_INTEGER_BLOB { cbData: cipher.len() as u32, pbData: cipher.as_ptr() as *mut u8 };
        let mut output = CRYPT_INTEGER_BLOB::default();
        CryptUnprotectData(&input, None, None, None, None, 0, &mut output).ok()?;
        let bytes = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData as *mut _)));
        Some(bytes)
    }
}

