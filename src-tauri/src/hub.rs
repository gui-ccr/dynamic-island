//! Ponto central: guarda o AppHandle para que as threads dos módulos possam avisar a
//! interface, e dá acesso às configurações.

use crate::settings::Settings;
use serde::Serialize;
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

static APP: OnceLock<AppHandle> = OnceLock::new();
static SETTINGS: OnceLock<Mutex<Settings>> = OnceLock::new();

pub fn init(app: AppHandle, settings: Settings) {
    let _ = APP.set(app);
    let _ = SETTINGS.set(Mutex::new(settings));
}

pub fn app() -> &'static AppHandle {
    APP.get().expect("hub::init não foi chamado")
}

pub fn settings() -> MutexGuard<'static, Settings> {
    SETTINGS.get().expect("hub::init não foi chamado").lock().unwrap_or_else(|e| e.into_inner())
}

/// Envia um evento para todas as janelas (ilha e card do Claude).
pub fn emit<T: Serialize + Clone>(event: &str, payload: T) {
    if let Some(app) = APP.get() {
        let _ = app.emit(event, payload);
    }
}

/// Thread de um módulo, com nome: no Gerenciador de Tarefas e nos medidores dá para ver
/// qual deles está gastando processador.
pub fn worker(name: &str, run: impl FnOnce() + Send + 'static) {
    if let Err(error) = std::thread::Builder::new().name(name.into()).spawn(run) {
        eprintln!("[{name}] {error}");
    }
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Trava um Mutex mesmo que outra thread tenha entrado em pânico com ele.
pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}
