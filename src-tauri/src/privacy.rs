//! Indicador de microfone e câmera em uso (as "bolinhas" do iPhone).
//!
//! O Windows registra cada app que usa o microfone/câmera em
//! HKCU\...\CapabilityAccessManager\ConsentStore\{microphone,webcam}. Um app está usando
//! agora quando LastUsedTimeStart > 0 e LastUsedTimeStop == 0.

use crate::hub::{self, lock};
use crate::model::PrivacyState;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

const POLL: Duration = Duration::from_secs(2);
const BASE: &str = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore";

static STATE: Mutex<Option<PrivacyState>> = Mutex::new(None);

pub fn snapshot() -> PrivacyState {
    lock(&STATE).clone().unwrap_or_default()
}

/// Registros "em uso" mais velhos que isso são lixo: o app fechou (ou travou) sem avisar o
/// Windows, e o registro fica marcado para sempre (ex.: um jogo fechado em junho).
const MAX_SESSION: Duration = Duration::from_secs(12 * 3600);

/// Agora, no formato FILETIME (intervalos de 100 ns desde 1601), como no registro.
fn filetime_now() -> u64 {
    let unix = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    (unix.as_nanos() / 100) as u64 + 116_444_736_000_000_000
}

fn in_use(key: &RegKey) -> bool {
    let start: u64 = key.get_value("LastUsedTimeStart").unwrap_or(0);
    let stop: u64 = key.get_value("LastUsedTimeStop").unwrap_or(1);
    let max_age = MAX_SESSION.as_nanos() as u64 / 100;
    start > 0 && stop == 0 && filetime_now().saturating_sub(start) < max_age
}

/// Caminhos (em minúsculas) dos programas abertos agora. Só é consultado quando o registro
/// diz que algum programa comum (não da Store) está usando o microfone ou a câmera.
fn running_exes(system: &mut sysinfo::System) -> Vec<String> {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, UpdateKind};
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet));
    system
        .processes()
        .values()
        .filter_map(|p| p.exe().map(|e| e.to_string_lossy().to_lowercase()))
        .collect()
}

/// "Microsoft.WindowsCamera_8wekyb3d8bbwe" -> "WindowsCamera"; "C:#...#chrome.exe" -> "Chrome".
fn pretty(name: &str, packaged: bool) -> String {
    let raw = if packaged {
        let family = name.split('_').next().unwrap_or(name);
        family.rsplit('.').next().unwrap_or(family).to_string()
    } else {
        let file = name.rsplit('#').next().unwrap_or(name);
        file.trim_end_matches(".exe").trim_end_matches(".EXE").to_string()
    };
    let mut chars = raw.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => raw,
    }
}

fn apps_using(capability: &str, system: &mut sysinfo::System) -> Vec<String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(base) = hkcu.open_subkey(format!(r"{BASE}\{capability}")) else { return Vec::new() };
    let mut apps = Vec::new();
    let mut running: Option<Vec<String>> = None;
    for name in base.enum_keys().flatten() {
        if name == "NonPackaged" {
            if let Ok(non_packaged) = base.open_subkey(&name) {
                for exe in non_packaged.enum_keys().flatten() {
                    if !non_packaged.open_subkey(&exe).map(|k| in_use(&k)).unwrap_or(false) {
                        continue;
                    }
                    // "C:#Pasta#app.exe" -> "c:\pasta\app.exe": só conta se o programa está aberto.
                    let path = exe.replace('#', "\\").to_lowercase();
                    let running = running.get_or_insert_with(|| running_exes(system));
                    if running.iter().any(|p| *p == path) {
                        apps.push(pretty(&exe, false));
                    }
                }
            }
        } else if base.open_subkey(&name).map(|k| in_use(&k)).unwrap_or(false) {
            apps.push(pretty(&name, true));
        }
    }
    apps.sort();
    apps.dedup();
    apps
}

pub fn start() {
    hub::worker("privacy", || loop {
        let state = if hub::settings().module("privacy") {
            let mut system = sysinfo::System::new();
            PrivacyState { microphone: apps_using("microphone", &mut system), camera: apps_using("webcam", &mut system) }
        } else {
            PrivacyState::default()
        };
        let changed = {
            let mut current = lock(&STATE);
            let changed = current.as_ref() != Some(&state);
            *current = Some(state.clone());
            changed
        };
        if changed {
            hub::emit("privacy:state", state);
        }
        thread::sleep(POLL);
    });
}
