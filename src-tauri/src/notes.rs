//! Notas (grupos e notas) num arquivo do app: notes.json. A interface manda o conteúdo
//! inteiro a cada mudança (é pequeno); aqui só validamos e salvamos.

use crate::hub;
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use tauri::Manager;

const MAX_BYTES: usize = 2 * 1024 * 1024;

fn file() -> Option<PathBuf> {
    hub::app().path().app_data_dir().ok().map(|d| d.join("notes.json"))
}

pub fn snapshot() -> Value {
    file()
        .and_then(|f| fs::read_to_string(f).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or(Value::Null)
}

pub fn save(data: Value) -> Result<(), String> {
    let valid = data.get("groups").map(Value::is_array).unwrap_or(false) && data.get("notes").map(Value::is_array).unwrap_or(false);
    if !valid {
        return Err("formato inválido".into());
    }
    let text = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    if text.len() > MAX_BYTES {
        return Err("notas grandes demais".into());
    }
    let path = file().ok_or("pasta do app não encontrada")?;
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    // Grava num temporário e troca: um desligamento no meio não corrompe as notas.
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    hub::emit("notes:data", data);
    Ok(())
}
