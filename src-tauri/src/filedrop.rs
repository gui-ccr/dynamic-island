//! Arrastar arquivos para a ilha.
//!
//! O WebView2 recusa o arrasto antes de ele chegar no app (a janela que recebe o mouse é do
//! processo do WebView), então nem o receptor do Tauri nem um nosso na janela da ilha são
//! chamados. A solução: uma "pegadora" — janela Win32 simples, quase invisível (opacidade
//! 1/255), sem WebView — que aparece por cima da ilha só enquanto você arrasta algo de fora
//! para dentro dela. Ela recebe os arquivos e avisa a interface (entrou, saiu, soltou);
//! ao soltar o botão, some. Cliques normais na ilha não passam por ela.

use serde::Serialize;
use std::cell::Cell;
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::sync::atomic::{AtomicIsize, Ordering};
use windows::core::{implement, w, Ref, Result};
use windows::Win32::Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINTL, WPARAM};
use windows::Win32::System::Com::{IDataObject, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Ole::{
    IDropTarget, IDropTarget_Impl, RegisterDragDrop, ReleaseStgMedium, CF_HDROP, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE,
};
use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, RegisterClassW, SetLayeredWindowAttributes, SetWindowPos, HWND_TOPMOST, LWA_ALPHA,
    MA_NOACTIVATE, SWP_ASYNCWINDOWPOS, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW,
    WM_MOUSEACTIVATE, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
};

/// Janela pegadora (HWND guardado como número: HWND não pode ir entre threads).
static CATCHER: AtomicIsize = AtomicIsize::new(0);

#[derive(Serialize, Clone)]
struct FileDrag {
    #[serde(rename = "type")]
    kind: &'static str,
    paths: Vec<String>,
}

fn emit(kind: &'static str, paths: Vec<String>) {
    crate::hub::emit("island:file-drag", FileDrag { kind, paths });
}

/// Caminhos dos arquivos arrastados (vazio se não forem arquivos).
fn paths_of(data: &Ref<'_, IDataObject>) -> Vec<String> {
    let Some(data) = data.as_ref() else { return Vec::new() };
    let format = FORMATETC {
        cfFormat: CF_HDROP.0,
        ptd: std::ptr::null_mut(),
        dwAspect: DVASPECT_CONTENT.0,
        lindex: -1,
        tymed: TYMED_HGLOBAL.0 as u32,
    };
    let mut paths = Vec::new();
    unsafe {
        let Ok(mut medium) = data.GetData(&format) else { return paths };
        let hdrop = HDROP(medium.u.hGlobal.0 as _);
        let count = DragQueryFileW(hdrop, 0xFFFF_FFFF, None);
        for i in 0..count {
            let len = DragQueryFileW(hdrop, i, None) as usize;
            let mut buffer = vec![0u16; len + 1];
            DragQueryFileW(hdrop, i, Some(&mut buffer));
            paths.push(OsString::from_wide(&buffer[..len]).to_string_lossy().into_owned());
        }
        ReleaseStgMedium(&mut medium);
    }
    paths
}

#[implement(IDropTarget)]
struct IslandDrop {
    /// O arrasto atual tem arquivos (senão a ilha recusa).
    valid: Cell<bool>,
}

#[allow(non_snake_case)]
impl IDropTarget_Impl for IslandDrop_Impl {
    fn DragEnter(&self, data: Ref<'_, IDataObject>, _keys: MODIFIERKEYS_FLAGS, _pt: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        let paths = paths_of(&data);
        let valid = !paths.is_empty() && crate::hub::settings().module("shelf");
        self.valid.set(valid);
        unsafe { *effect = if valid { DROPEFFECT_COPY } else { DROPEFFECT_NONE } };
        if valid {
            emit("enter", paths);
        }
        Ok(())
    }

    fn DragOver(&self, _keys: MODIFIERKEYS_FLAGS, _pt: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        unsafe { *effect = if self.valid.get() { DROPEFFECT_COPY } else { DROPEFFECT_NONE } };
        Ok(())
    }

    fn DragLeave(&self) -> Result<()> {
        if self.valid.replace(false) {
            emit("leave", Vec::new());
        }
        Ok(())
    }

    fn Drop(&self, data: Ref<'_, IDataObject>, _keys: MODIFIERKEYS_FLAGS, _pt: &POINTL, effect: *mut DROPEFFECT) -> Result<()> {
        let valid = self.valid.replace(false);
        let paths = if valid { paths_of(&data) } else { Vec::new() };
        unsafe { *effect = if paths.is_empty() { DROPEFFECT_NONE } else { DROPEFFECT_COPY } };
        if valid {
            emit("drop", paths);
        }
        Ok(())
    }
}

unsafe extern "system" fn catcher_proc(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    // Nunca rouba o foco de quem está arrastando.
    if message == WM_MOUSEACTIVATE {
        return LRESULT(MA_NOACTIVATE as isize);
    }
    unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
}

/// Cria a pegadora (escondida). Precisa rodar na thread principal, que tem o OLE iniciado
/// pelo Tauri e processa as mensagens da janela.
pub fn create() {
    unsafe {
        let Ok(module) = GetModuleHandleW(None) else { return };
        let instance = HINSTANCE(module.0);
        let class = w!("DynamicIslandDropCatcher");
        let wc = WNDCLASSW { lpfnWndProc: Some(catcher_proc), hInstance: instance, lpszClassName: class, ..Default::default() };
        RegisterClassW(&wc);
        let Ok(hwnd) = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            class,
            w!(""),
            WS_POPUP,
            0,
            0,
            10,
            10,
            None,
            None,
            Some(instance),
            None,
        ) else {
            return;
        };
        // Opacidade 1/255: invisível, mas o Windows a enxerga sob o cursor (0 não enxergaria).
        let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), 1, LWA_ALPHA);
        let target: IDropTarget = IslandDrop { valid: Cell::new(false) }.into();
        if let Err(error) = RegisterDragDrop(hwnd, &target) {
            eprintln!("[filedrop] {error}");
            return;
        }
        CATCHER.store(hwnd.0 as isize, Ordering::Relaxed);
    }
}

/// Mostra a pegadora sobre `rect` (x, y, largura, altura em pixels físicos) ou esconde (None).
/// Assíncrono: pode ser chamado do loop da ilha sem esperar a thread principal.
pub fn show(rect: Option<(i32, i32, i32, i32)>) {
    let raw = CATCHER.load(Ordering::Relaxed);
    if raw == 0 {
        return;
    }
    let hwnd = HWND(raw as *mut _);
    unsafe {
        let _ = match rect {
            Some((x, y, w, h)) => {
                SetWindowPos(hwnd, Some(HWND_TOPMOST), x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_ASYNCWINDOWPOS)
            }
            None => SetWindowPos(
                hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_HIDEWINDOW | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
            ),
        };
    }
}
