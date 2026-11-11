//! Volume do app que está tocando (Spotify, Chrome…), pelo mixer do Windows.
//!
//! Cada app tem uma "sessão de áudio" com volume próprio (o mesmo do Mixer de volume do
//! Windows). Mudar aqui só mexe naquele app e não precisa de Spotify Premium. Se o app não
//! tiver sessão de áudio, usa o volume geral do sistema.

use serde::Serialize;
use windows::core::{Interface, Result, PWSTR};
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{
    eMultimedia, eRender, IAudioSessionControl2, IAudioSessionManager2, IMMDevice, IMMDeviceEnumerator, ISimpleAudioVolume,
    MMDeviceEnumerator,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};
use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};

#[derive(Serialize, Clone, Copy)]
pub struct Volume {
    /// 0.0 a 1.0
    pub level: f32,
    pub muted: bool,
    /// true = volume só do app; false = volume geral do sistema.
    pub app: bool,
}

/// "Spotify" -> "spotify"; "Microsoft Edge" -> "edge" (casa com msedge.exe).
fn token(source: &str) -> String {
    let clean: String = source.to_lowercase().chars().filter(|c| c.is_alphanumeric() || *c == ' ').collect();
    clean.split_whitespace().last().unwrap_or_default().to_string()
}

fn process_file(pid: u32) -> Option<String> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buffer = [0u16; 520];
        let mut len = buffer.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut len).is_ok();
        let _ = CloseHandle(handle);
        ok.then(|| {
            let path = String::from_utf16_lossy(&buffer[..len as usize]).to_lowercase();
            path.rsplit('\\').next().unwrap_or_default().to_string()
        })
    }
}

fn device() -> Result<IMMDevice> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let enumerator: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia)
    }
}

/// Sessões de áudio do app (pode haver várias: o Chrome abre uma por aba/processo).
fn app_sessions(device: &IMMDevice, source: &str) -> Result<Vec<ISimpleAudioVolume>> {
    let token = token(source);
    if token.is_empty() {
        return Ok(Vec::new());
    }
    unsafe {
        let manager: IAudioSessionManager2 = device.Activate(CLSCTX_ALL, None)?;
        let list = manager.GetSessionEnumerator()?;
        let mut found = Vec::new();
        for i in 0..list.GetCount()? {
            let Ok(control) = list.GetSession(i) else { continue };
            let Ok(control2) = control.cast::<IAudioSessionControl2>() else { continue };
            let Ok(pid) = control2.GetProcessId() else { continue };
            if pid == 0 {
                continue;
            }
            if process_file(pid).is_some_and(|file| file.contains(&token)) {
                if let Ok(volume) = control.cast::<ISimpleAudioVolume>() {
                    found.push(volume);
                }
            }
        }
        Ok(found)
    }
}

pub fn get(source: &str) -> Option<Volume> {
    let device = device().ok()?;
    unsafe {
        if let Some(session) = app_sessions(&device, source).ok()?.first() {
            return Some(Volume {
                level: session.GetMasterVolume().ok()?,
                muted: session.GetMute().ok()?.as_bool(),
                app: true,
            });
        }
        let endpoint: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None).ok()?;
        Some(Volume {
            level: endpoint.GetMasterVolumeLevelScalar().ok()?,
            muted: endpoint.GetMute().ok()?.as_bool(),
            app: false,
        })
    }
}

/// Muda o volume (e tira do mudo ao subir). `muted` = Some(..) só muda o mudo.
pub fn set(source: &str, level: Option<f32>, muted: Option<bool>) -> Option<Volume> {
    let device = device().ok()?;
    let level = level.map(|l| l.clamp(0.0, 1.0));
    let mute = muted.or(level.map(|l| l <= 0.0));
    unsafe {
        let sessions = app_sessions(&device, source).ok()?;
        if !sessions.is_empty() {
            for session in &sessions {
                if let Some(level) = level {
                    let _ = session.SetMasterVolume(level, std::ptr::null());
                }
                if let Some(mute) = mute {
                    let _ = session.SetMute(mute, std::ptr::null());
                }
            }
        } else {
            let endpoint: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None).ok()?;
            if let Some(level) = level {
                let _ = endpoint.SetMasterVolumeLevelScalar(level, std::ptr::null());
            }
            if let Some(mute) = mute {
                let _ = endpoint.SetMute(mute, std::ptr::null());
            }
        }
    }
    get(source)
}
