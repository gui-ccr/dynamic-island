//! Prateleira: solte arquivos na ilha para guardar por um tempo. Guarda só o caminho.

use crate::hub::{self, lock};
use crate::model::ShelfItem;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;

const MAX_ITEMS: usize = 30;

struct Shelf {
    items: Vec<ShelfItem>,
    next_id: u64,
}

static SHELF: Mutex<Shelf> = Mutex::new(Shelf { items: Vec::new(), next_id: 1 });

fn store_file() -> Option<PathBuf> {
    hub::app().path().app_data_dir().ok().map(|d| d.join("shelf.json"))
}

pub fn snapshot() -> Vec<ShelfItem> {
    lock(&SHELF).items.clone()
}

fn save_and_emit() {
    let items = snapshot();
    if let Some(file) = store_file() {
        let paths: Vec<&String> = items.iter().map(|i| &i.path).collect();
        if let Ok(text) = serde_json::to_string(&paths) {
            let _ = fs::write(file, text);
        }
    }
    hub::emit("shelf:list", items);
}

pub fn load() {
    let paths: Vec<String> = store_file()
        .and_then(|f| fs::read_to_string(f).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    add(paths);
}

pub fn add(paths: Vec<String>) {
    {
        let mut shelf = lock(&SHELF);
        for path in paths {
            let p = Path::new(&path);
            if !p.is_absolute() || shelf.items.iter().any(|i| i.path == path) {
                continue;
            }
            let Ok(meta) = fs::metadata(p) else { continue };
            let id = shelf.next_id;
            shelf.next_id += 1;
            shelf.items.insert(
                0,
                ShelfItem {
                    id: id.to_string(),
                    name: p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| path.clone()),
                    size: if meta.is_file() { meta.len() } else { 0 },
                    icon: None,
                    path,
                },
            );
        }
        shelf.items.truncate(MAX_ITEMS);
    }
    save_and_emit();
}

pub fn remove(id: &str) {
    lock(&SHELF).items.retain(|i| i.id != id);
    save_and_emit();
}

pub fn clear() {
    lock(&SHELF).items.clear();
    save_and_emit();
}

pub fn path_of(id: &str) -> Option<String> {
    lock(&SHELF).items.iter().find(|i| i.id == id).map(|i| i.path.clone())
}

pub fn open(id: &str) {
    if let Some(path) = path_of(id) {
        crate::win::open(&path);
    }
}

/// Mostra o arquivo selecionado no Explorer.
pub fn reveal(path: &str) {
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new("explorer.exe").raw_arg(format!("/select,\"{path}\"")).spawn();
}
