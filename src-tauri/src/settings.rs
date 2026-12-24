//! Configurações do app (settings.json na pasta de dados). Mesmo formato da interface.
//!
//! Guardadas como JSON e lidas por campo: assim uma atualização que acrescenta opções
//! não perde nada do que já estava salvo, e patches parciais da interface são mesclados.

use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;

pub fn defaults() -> Value {
    json!({
        "tabScroll": true,
        "spotify": { "clientId": "", "showNext": true, "showPlaylist": true },
        "claudeReplyWait": 30,
        "mediaTheme": "spotify",
        "mediaSource": "any",
        "launchAtLogin": true,
        "docked": false,
        "compactMode": "auto",
        "peek": true,
        "focus": false,
        "shortcut": "CommandOrControl+Shift+Space",
        "monitor": "primary",
        "claudeDefaultDir": "",
        "ui": { "scale": 1.0, "topOffset": 0, "tabOrder": [], "hiddenTabs": [] },
        "updates": { "auto": true },
        "whatsappNotify": true,
        "lyrics": { "enabled": true, "compact": true, "expanded": true },
        "modules": {
            "media": true, "notifications": true, "claude": true, "clipboard": true,
            "devices": true, "calendar": true, "github": true, "shelf": true,
            "privacy": true, "downloads": true, "notes": true
        }
    })
}

/// Mescla `patch` em `base`: objetos são mesclados campo a campo; o resto é substituído.
pub fn merge(base: &mut Value, patch: &Value) {
    match (base, patch) {
        (Value::Object(base), Value::Object(patch)) => {
            for (key, value) in patch {
                match base.get_mut(key) {
                    Some(existing) if existing.is_object() && value.is_object() => merge(existing, value),
                    _ => {
                        base.insert(key.clone(), value.clone());
                    }
                }
            }
        }
        (base, patch) => *base = patch.clone(),
    }
}

pub struct Settings {
    path: PathBuf,
    value: Value,
}

impl Settings {
    pub fn load(dir: PathBuf) -> Self {
        let path = dir.join("settings.json");
        let mut value = defaults();
        if let Ok(text) = fs::read_to_string(&path) {
            if let Ok(saved) = serde_json::from_str::<Value>(&text) {
                merge(&mut value, &saved);
            }
        }
        Settings { path, value }
    }

    pub fn value(&self) -> &Value {
        &self.value
    }

    pub fn apply(&mut self, patch: &Value) {
        merge(&mut self.value, patch);
        self.save();
    }

    fn save(&self) {
        if let Some(dir) = self.path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let Ok(text) = serde_json::to_string_pretty(&self.value) {
            let _ = fs::write(&self.path, text);
        }
    }

    pub fn bool(&self, pointer: &str) -> bool {
        self.value.pointer(pointer).and_then(Value::as_bool).unwrap_or(false)
    }

    pub fn str(&self, pointer: &str) -> String {
        self.value.pointer(pointer).and_then(Value::as_str).unwrap_or_default().to_string()
    }

    pub fn num(&self, pointer: &str) -> f64 {
        self.value.pointer(pointer).and_then(Value::as_f64).unwrap_or(0.0)
    }

    pub fn module(&self, name: &str) -> bool {
        self.bool(&format!("/modules/{name}"))
    }
}
