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

fn in_use(key: &RegKey) -> bool {
    let start: u64 = key.get_value("LastUsedTimeStart").unwrap_or(0);
    let stop: u64 = key.get_value("LastUsedTimeStop").unwrap_or(1);
    start > 0 && stop == 0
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

fn apps_using(capability: &str) -> Vec<String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(base) = hkcu.open_subkey(format!(r"{BASE}\{capability}")) else { return Vec::new() };
    let mut apps = Vec::new();
    for name in base.enum_keys().flatten() {
        if name == "NonPackaged" {
            if let Ok(non_packaged) = base.open_subkey(&name) {
                for exe in non_packaged.enum_keys().flatten() {
                    if non_packaged.open_subkey(&exe).map(|k| in_use(&k)).unwrap_or(false) {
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
    thread::spawn(|| loop {
        let state = if hub::settings().module("privacy") {
            PrivacyState { microphone: apps_using("microphone"), camera: apps_using("webcam") }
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
