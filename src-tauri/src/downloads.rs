//! Downloads em andamento na pasta Downloads (Chrome, Edge, Firefox…).
//!
//! Os navegadores gravam um arquivo temporário (.crdownload, .part…) enquanto baixam. Aqui
//! acompanhamos o tamanho dele (para a velocidade) e avisamos quando vira o arquivo final.

use crate::hub::{self, lock};
use crate::model::{DownloadDone, DownloadItem};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

const POLL: Duration = Duration::from_millis(1500);
const TEMP_EXTENSIONS: [&str; 5] = ["crdownload", "part", "partial", "download", "opdownload"];

static LIST: Mutex<Vec<DownloadItem>> = Mutex::new(Vec::new());

pub fn snapshot() -> Vec<DownloadItem> {
    lock(&LIST).clone()
}

struct Tracked {
    bytes: u64,
    at: Instant,
    speed: u64,
}

/// Nome final: "arquivo.zip.crdownload" -> "arquivo.zip". O Chrome às vezes usa
/// "Unconfirmed 1234.crdownload" no começo; aí não dá para saber o nome ainda.
fn final_name(temp: &str) -> Option<String> {
    let (stem, ext) = temp.rsplit_once('.')?;
    TEMP_EXTENSIONS.contains(&ext.to_lowercase().as_str()).then(|| stem.to_string())
}

fn scan(dir: &PathBuf, tracked: &mut HashMap<String, Tracked>) -> (Vec<DownloadItem>, Vec<DownloadDone>) {
    let mut current = Vec::new();
    let mut seen = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(target) = final_name(&name) else { continue };
            let bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            let now = Instant::now();
            let speed = match tracked.get(&name) {
                Some(prev) => {
                    let secs = now.duration_since(prev.at).as_secs_f64().max(0.1);
                    let instant = (bytes.saturating_sub(prev.bytes) as f64 / secs) as u64;
                    // Média suave para o número não pular.
                    (prev.speed as f64 * 0.6 + instant as f64 * 0.4) as u64
                }
                None => 0,
            };
            tracked.insert(name.clone(), Tracked { bytes, at: now, speed });
            seen.push(name.clone());
            let display = if target.to_lowercase().starts_with("unconfirmed ") { "Novo download".into() } else { target };
            current.push(DownloadItem { id: name, name: display, bytes, speed });
        }
    }

    // Temporários que sumiram: se existe o arquivo final, o download terminou.
    let mut done = Vec::new();
    let gone: Vec<String> = tracked.keys().filter(|k| !seen.contains(k)).cloned().collect();
    for temp in gone {
        let info = tracked.remove(&temp);
        if let Some(target) = final_name(&temp) {
            let path = dir.join(&target);
            if let Ok(meta) = fs::metadata(&path) {
                done.push(DownloadDone {
                    name: target,
                    path: path.to_string_lossy().into_owned(),
                    bytes: meta.len().max(info.map(|i| i.bytes).unwrap_or(0)),
                });
            }
        }
    }
    current.sort_by(|a, b| a.name.cmp(&b.name));
    (current, done)
}

pub fn start() {
    let Some(dir) = dirs::download_dir() else { return };
    hub::worker("downloads", move || {
        let mut tracked: HashMap<String, Tracked> = HashMap::new();
        loop {
            thread::sleep(POLL);
            if !hub::settings().module("downloads") {
                if !lock(&LIST).is_empty() {
                    lock(&LIST).clear();
                    hub::emit("downloads:list", Vec::<DownloadItem>::new());
                }
                tracked.clear();
                continue;
            }
            let (current, done) = scan(&dir, &mut tracked);
            let changed = {
                let mut list = lock(&LIST);
                let changed = *list != current;
                *list = current.clone();
                changed
            };
            if changed {
                hub::emit("downloads:list", current);
            }
            for item in done {
                hub::emit("downloads:done", item);
            }
        }
    });
}

/// Abre o arquivo baixado, ou mostra na pasta. Só caminhos dentro de Downloads.
pub fn open(path: &str, reveal: bool) {
    let Some(dir) = dirs::download_dir() else { return };
    let target = PathBuf::from(path);
    if !target.starts_with(&dir) || !target.exists() {
        return;
    }
    if reveal {
        crate::shelf::reveal(path);
    } else {
        crate::win::open(path);
    }
}
