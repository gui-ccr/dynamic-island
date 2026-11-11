//! Segredos (token do GitHub, link do calendário, token do Spotify) criptografados com a
//! conta do Windows (DPAPI). A interface só sabe se existem.

use crate::hub;
use serde_json::{Map, Value};
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

fn file(name: &str) -> Option<PathBuf> {
    hub::app().path().app_data_dir().ok().map(|dir| dir.join(name))
}

/// Lê um arquivo criptografado como JSON.
pub fn read_json(name: &str) -> Option<Value> {
    let bytes = fs::read(file(name)?).ok()?;
    let plain = crate::win::unprotect(&bytes)?;
    serde_json::from_slice(&plain).ok()
}

/// Grava um JSON criptografado. `None` apaga o arquivo.
pub fn write_json(name: &str, value: Option<&Value>) {
    let Some(path) = file(name) else { return };
    match value {
        None => {
            let _ = fs::remove_file(path);
        }
        Some(value) => {
            if let Some(cipher) = crate::win::protect(value.to_string().as_bytes()) {
                if let Some(dir) = path.parent() {
                    let _ = fs::create_dir_all(dir);
                }
                let _ = fs::write(path, cipher);
            }
        }
    }
}

pub fn get(name: &str) -> String {
    read_json("secrets.bin")
        .and_then(|v| v.get(name).and_then(Value::as_str).map(String::from))
        .unwrap_or_default()
}

/// Guarda o segredo; vazio apaga.
pub fn set(name: &str, value: &str) {
    let mut all = read_json("secrets.bin").and_then(|v| v.as_object().cloned()).unwrap_or_else(Map::new);
    if value.is_empty() {
        all.remove(name);
    } else {
        all.insert(name.to_string(), Value::String(value.to_string()));
    }
    write_json("secrets.bin", Some(&Value::Object(all)));
}
