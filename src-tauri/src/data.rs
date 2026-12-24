//! Dados do painel (rotina, bot, mapa mental) num arquivo só: data.json.
//!
//! Cada janela manda uma chave por vez; aqui gravamos e avisamos as outras janelas. O nome
//! de quem gravou vai junto no aviso, para a própria janela não receber de volta um valor
//! antigo enquanto a pessoa ainda digita.

use crate::hub;
use serde_json::{json, Map, Value};
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tauri::Manager;

const MAX_BYTES: usize = 4 * 1024 * 1024;
const KEYS: [&str; 19] = [
    "accent", "bills", "bot", "botDay", "games", "gym", "gymReasons", "home", "look", "lastGreeting", "memory", "mind", "modes", "notes", "radial", "reminders",
    "remindersShown", "routine", "routineForm",
];

static DATA: OnceLock<Mutex<Map<String, Value>>> = OnceLock::new();

fn file() -> Option<PathBuf> {
    hub::app().path().app_data_dir().ok().map(|d| d.join("data.json"))
}

fn load() -> Map<String, Value> {
    let Some(path) = file() else { return Map::new() };
    let Ok(text) = fs::read_to_string(&path) else { return Map::new() };
    match serde_json::from_str::<Value>(&text) {
        Ok(Value::Object(map)) => map,
        _ => {
            // Arquivo estragado: guarda uma cópia em vez de gravar por cima.
            let _ = fs::copy(&path, path.with_extension("corrupt.json"));
            Map::new()
        }
    }
}

fn data() -> &'static Mutex<Map<String, Value>> {
    DATA.get_or_init(|| Mutex::new(load()))
}

pub fn all() -> Value {
    Value::Object(hub::lock(data()).clone())
}

pub fn get(key: &str) -> Value {
    hub::lock(data()).get(key).cloned().unwrap_or(Value::Null)
}

pub fn set(key: &str, value: Value, from: &str) -> Result<(), String> {
    if !KEYS.contains(&key) {
        return Err(format!("chave desconhecida: {key}"));
    }
    {
        let mut map = hub::lock(data());
        let previous = map.insert(key.to_string(), value.clone());
        if let Err(error) = save(&map) {
            // Não deixa a memória diferente do arquivo.
            match previous {
                Some(old) => map.insert(key.to_string(), old),
                None => map.remove(key),
            };
            return Err(error);
        }
    }
    hub::emit("data:changed", json!({ "key": key, "value": value, "from": from }));
    Ok(())
}

fn save(map: &Map<String, Value>) -> Result<(), String> {
    let text = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
    if text.len() > MAX_BYTES {
        return Err("dados grandes demais".into());
    }
    let path = file().ok_or("pasta do app não encontrada")?;
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    // Grava num temporário e troca: um desligamento no meio não corrompe os dados.
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}
