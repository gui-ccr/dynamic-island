//! Instalador com a cara da ilha. Por dentro, roda em silêncio o instalador NSIS gerado
//! pelo Tauri (arquivos, registro e desinstalador são com ele) e depois grava as escolhas
//! da pessoa nos arquivos que o app lê ao abrir.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::fs;
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager};
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

// Definidos por scripts/installer.mjs.
const SETUP: &[u8] = include_bytes!(env!("ISLAND_SETUP"));
const NAME: &str = env!("ISLAND_NAME");
/// Nome do app antes da 0.4.0: a instalação antiga sai depois que a nova entra.
const OLD_NAME: &str = env!("ISLAND_OLD_NAME");
const ID: &str = env!("ISLAND_ID");
const VERSION: &str = env!("ISLAND_VERSION");
const EXE: &str = "dynamic-island.exe";
const TEMP_PREFIX: &str = "dynamic-island-instalador-";

static BUSY: AtomicBool = AtomicBool::new(false);

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
struct Choices {
    accent: String,
    start: String,
    autostart: bool,
    desktop: bool,
}

#[derive(Serialize)]
struct About {
    version: &'static str,
    installed: Option<String>,
    choices: Choices,
}

fn registry(name: &str, value: &str) -> Option<String> {
    let key = format!(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\{name}");
    let text: String = RegKey::predef(HKEY_CURRENT_USER).open_subkey(key).ok()?.get_value(value).ok()?;
    Some(text.trim_matches('"').to_string())
}

fn app_exe(name: &str) -> Option<PathBuf> {
    registry(name, "InstallLocation").map(|dir| Path::new(&dir).join(EXE)).filter(|exe| exe.is_file())
}

fn desktop_link(name: &str) -> Option<PathBuf> {
    dirs::desktop_dir().map(|d| d.join(format!("{name}.lnk")))
}

/// Tira a instalação com o nome antigo: fecha o app, apaga arquivos, atalhos e registro.
/// Os dados da pessoa ficam em outra pasta e continuam lá.
fn remove_old() {
    let Some(dir) = app_exe(OLD_NAME).and_then(|exe| exe.parent().map(Path::to_path_buf)) else { return };
    let uninstall = dir.join("uninstall.exe");
    // `_?=` faz o desinstalador esperar terminar, em vez de continuar por uma cópia.
    // Precisa ser o último argumento e sem aspas, mesmo com espaços no caminho.
    let done = Command::new(&uninstall).arg("/S").raw_arg(format!("_?={}", dir.display())).status().is_ok_and(|s| s.success());
    if done {
        let _ = fs::remove_file(uninstall);
        // Só apaga a pasta se ficou vazia.
        let _ = fs::remove_dir(dir);
    }
}

fn data_dir() -> Result<PathBuf, String> {
    dirs::data_dir().map(|d| d.join(ID)).ok_or_else(|| "Não encontrei a sua pasta de dados.".into())
}

/// Arquivo que não existe = vazio. Estragado = None: o app é que decide o que fazer com ele.
fn read(path: &Path) -> Option<Map<String, Value>> {
    match fs::read_to_string(path) {
        Ok(text) => serde_json::from_str(&text).ok(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(Map::new()),
        Err(_) => None,
    }
}

fn write(path: &Path, map: &Map<String, Value>) -> Result<(), String> {
    let temp = path.with_extension("json.novo");
    let text = serde_json::to_string(map).map_err(|e| e.to_string())?;
    fs::write(&temp, text).and_then(|_| fs::rename(&temp, path)).map_err(|e| format!("Não consegui salvar as suas opções: {e}"))
}

fn is_color(text: &str) -> bool {
    text.len() == 7 && text.starts_with('#') && text[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

/// O que já está salvo, para uma atualização abrir com as opções atuais marcadas.
fn current(dir: &Path, installed: bool, link: bool) -> Choices {
    let data = read(&dir.join("data.json")).unwrap_or_default();
    let settings = read(&dir.join("settings.json")).unwrap_or_default();
    let accent = data.get("accent").and_then(Value::as_str).filter(|c| is_color(c)).unwrap_or("#c8f169");
    let last = data.get("look").and_then(|l| l.get("start")).and_then(Value::as_str) == Some("last");
    Choices {
        accent: accent.into(),
        start: if last { "last" } else { "home" }.into(),
        autostart: settings.get("launchAtLogin").and_then(Value::as_bool).unwrap_or(true),
        desktop: !installed || link,
    }
}

/// Troca só as opções desta tela; todo o resto dos arquivos fica como está.
fn save(dir: &Path, c: &Choices) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("Não consegui criar a pasta de dados: {e}"))?;
    let path = dir.join("data.json");
    if let Some(mut data) = read(&path) {
        let before = data.clone();
        data.insert("accent".into(), json!(c.accent));
        match data.get_mut("look").and_then(Value::as_object_mut) {
            Some(look) => {
                look.insert("start".into(), json!(c.start));
            }
            None => {
                data.insert("look".into(), json!({ "start": c.start }));
            }
        }
        if data != before {
            write(&path, &data)?;
        }
    }
    let path = dir.join("settings.json");
    if let Some(mut settings) = read(&path) {
        if settings.insert("launchAtLogin".into(), json!(c.autostart)) != Some(json!(c.autostart)) {
            write(&path, &settings)?;
        }
    }
    Ok(())
}

/// Pasta temporária só desta execução; as que sobraram de outras vezes são apagadas.
fn work_dir() -> std::io::Result<PathBuf> {
    let temp = std::env::temp_dir();
    for entry in fs::read_dir(&temp)?.flatten() {
        if entry.file_name().to_string_lossy().starts_with(TEMP_PREFIX) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let dir = temp.join(format!("{TEMP_PREFIX}{}-{nanos}", std::process::id()));
    fs::create_dir(&dir)?;
    Ok(dir)
}

fn extract(dir: &Path) -> Result<PathBuf, String> {
    let path = dir.join("setup.exe");
    let _ = fs::remove_file(&path);
    let put = || fs::OpenOptions::new().write(true).create_new(true).open(&path)?.write_all(SETUP);
    put().map_err(|e| format!("Não consegui preparar os arquivos: {e}"))?;
    Ok(path)
}

struct Work(PathBuf);

#[tauri::command(async)]
fn about() -> Result<About, String> {
    let name = if app_exe(NAME).is_some() { NAME } else { OLD_NAME };
    let installed = app_exe(name).and_then(|_| registry(name, "DisplayVersion"));
    let link = desktop_link(name).is_some_and(|l| l.exists());
    Ok(About { version: VERSION, choices: current(&data_dir()?, installed.is_some(), link), installed })
}

fn run(app: &tauri::AppHandle, work: &Path, choices: &Choices) -> Result<(), String> {
    let step = |n: u8| {
        let _ = app.emit("step", n);
    };
    step(0);
    let setup = extract(work)?;
    let status = Command::new(&setup).arg("/S").status().map_err(|e| format!("O Windows não deixou instalar: {e}"))?;
    let _ = fs::remove_file(&setup);
    if !status.success() {
        return Err("A instalação não terminou. Feche a ilha (ícone perto do relógio, Sair) e tente de novo.".into());
    }
    let exe = app_exe(NAME).ok_or("A instalação terminou, mas não encontrei o app. O antivírus pode ter bloqueado.")?;
    remove_old();
    step(1);
    save(&data_dir()?, choices)?;
    if !choices.desktop {
        if let Some(link) = desktop_link(NAME) {
            let _ = fs::remove_file(link);
        }
    }
    step(2);
    let mut open = Command::new(&exe);
    if let Some(dir) = exe.parent() {
        open.current_dir(dir);
    }
    open.spawn().map_err(|e| format!("Instalei, mas não consegui abrir: {e}"))?;
    Ok(())
}

#[tauri::command(async)]
fn install(app: tauri::AppHandle, work: tauri::State<Work>, choices: Choices) -> Result<(), String> {
    if !is_color(&choices.accent) || !["home", "last"].contains(&choices.start.as_str()) {
        return Err("Opção inválida.".into());
    }
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err("A instalação já está em andamento.".into());
    }
    let result = run(&app, &work.0, &choices);
    BUSY.store(false, Ordering::SeqCst);
    result
}

fn main() {
    let work = work_dir().unwrap_or_else(|_| std::env::temp_dir());
    // Sem o WebView2 esta janela não abre. O instalador padrão abre, e baixa o que falta.
    if tauri::webview_version().is_err() {
        if let Ok(setup) = extract(&work) {
            let _ = Command::new(setup).status();
        }
        return;
    }
    let web = work.join("web");
    tauri::Builder::default()
        .manage(Work(work))
        .invoke_handler(tauri::generate_handler![about, install])
        .setup(move |app| {
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
                .title("Instalar a Orla")
                .inner_size(880.0, 560.0)
                .center()
                .resizable(false)
                .maximizable(false)
                .decorations(false)
                .shadow(false)
                .transparent(true)
                .data_directory(web)
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Fechar no meio deixaria a instalação pela metade.
                if BUSY.load(Ordering::SeqCst) {
                    api.prevent_close();
                } else {
                    window.app_handle().exit(0);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("não foi possível abrir o instalador");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ilha-teste-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }
    fn pick() -> Choices {
        Choices { accent: "#8ecbff".into(), start: "last".into(), autostart: false, desktop: false }
    }

    #[test]
    fn instalacao_nova_guarda_as_escolhas() {
        let dir = folder("nova");
        assert_eq!(current(&dir, false, false), Choices { accent: "#c8f169".into(), start: "home".into(), autostart: true, desktop: true });
        save(&dir, &pick()).unwrap();
        assert_eq!(current(&dir, true, false), pick());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn atualizacao_nao_mexe_no_resto() {
        let dir = folder("resto");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("data.json"), r#"{"bills":[1,2],"look":{"bar":"dark","tabs":{"jira":{"board":7}}}}"#).unwrap();
        fs::write(dir.join("settings.json"), r#"{"shortcut":"Alt+I","ui":{"scale":1.2}}"#).unwrap();
        save(&dir, &pick()).unwrap();
        let data = read(&dir.join("data.json")).unwrap();
        assert_eq!(Value::Object(data), json!({"bills":[1,2],"accent":"#8ecbff","look":{"bar":"dark","start":"last","tabs":{"jira":{"board":7}}}}));
        let settings = read(&dir.join("settings.json")).unwrap();
        assert_eq!(Value::Object(settings), json!({"shortcut":"Alt+I","ui":{"scale":1.2},"launchAtLogin":false}));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn arquivo_estragado_fica_como_esta() {
        let dir = folder("ruim");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("data.json"), "{quebrado").unwrap();
        save(&dir, &pick()).unwrap();
        assert_eq!(fs::read_to_string(dir.join("data.json")).unwrap(), "{quebrado");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cor_valida() {
        assert!(is_color("#c8f169") && !is_color("c8f1690") && !is_color("#c8f16") && !is_color("#zzzzzz") && !is_color("#ção12"));
    }
}
