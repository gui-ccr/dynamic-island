//! Aba PC: leitura de uso, fechar programas, limpeza de temporários, plano de energia e
//! desligamento programado. Nada aqui força: programas com trabalho aberto podem recusar.

use crate::hub::{self, lock};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::os::windows::fs::MetadataExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant, SystemTime};
use sysinfo::{Disks, Networks, ProcessRefreshKind, ProcessesToUpdate, System};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const REPARSE_POINT: u32 = 0x400;
/// Só mexe em temporários parados há mais que isto: os recentes podem estar em uso.
const TEMP_AGE: Duration = Duration::from_secs(24 * 3600);

fn run(program: &str, args: &[&str]) -> Result<String, String> {
    let out = Command::new(program).args(args).creation_flags(CREATE_NO_WINDOW).output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    if out.status.success() {
        Ok(text)
    } else {
        Err(format!("{program}: código {}", out.status.code().unwrap_or(-1)))
    }
}

// ------------------------------------------------------------------ Leitura

struct Meter {
    system: System,
    networks: Networks,
    at: Instant,
    /// Listar programas e discos é a parte cara: não precisa ser a cada leitura.
    apps_at: Option<Instant>,
    disks: Option<(Instant, Vec<Value>)>,
}

const APPS_EVERY: Duration = Duration::from_secs(5);
const DISKS_EVERY: Duration = Duration::from_secs(60);

static METER: Mutex<Option<Meter>> = Mutex::new(None);

pub fn stats() -> Value {
    let mut guard = lock(&METER);
    let meter = guard.get_or_insert_with(|| Meter {
        system: System::new(),
        networks: Networks::new_with_refreshed_list(),
        at: Instant::now(),
        apps_at: None,
        disks: None,
    });
    let seconds = meter.at.elapsed().as_secs_f64().max(0.2);
    meter.at = Instant::now();
    meter.networks.refresh(true);
    meter.system.refresh_cpu_usage();
    meter.system.refresh_memory();
    if meter.apps_at.is_none_or(|t| t.elapsed() >= APPS_EVERY) {
        meter.apps_at = Some(Instant::now());
        let kind = ProcessRefreshKind::nothing().with_cpu().with_memory();
        meter.system.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
    }

    let cores = meter.system.cpus().len().max(1) as f32;
    let mut apps: HashMap<String, (f32, u64)> = HashMap::new();
    for p in meter.system.processes().values() {
        let name = p.name().to_string_lossy().into_owned();
        if closable(&name) {
            let entry = apps.entry(name).or_default();
            entry.0 += p.cpu_usage() / cores;
            entry.1 += p.memory();
        }
    }
    let mut apps: Vec<_> = apps.into_iter().collect();
    apps.sort_by(|a, b| b.1 .1.cmp(&a.1 .1));
    let top: Vec<Value> = apps.iter().take(6).map(|(exe, (cpu, memory))| json!({ "exe": exe, "cpu": cpu, "memory": memory })).collect();

    // Cada placa virtual repete o tráfego: vale a mais ocupada, sem somar.
    let rate = |bytes: u64| bytes as f64 / seconds;
    let down = meter.networks.iter().map(|(_, n)| n.received()).max().unwrap_or(0);
    let up = meter.networks.iter().map(|(_, n)| n.transmitted()).max().unwrap_or(0);
    if meter.disks.as_ref().is_none_or(|(t, _)| t.elapsed() >= DISKS_EVERY) {
        let list = Disks::new_with_refreshed_list()
            .iter()
            .filter(|d| !d.is_removable() && d.total_space() > 0)
            .map(|d| json!({ "name": d.mount_point().to_string_lossy().trim_end_matches('\\'), "total": d.total_space(), "free": d.available_space() }))
            .collect();
        meter.disks = Some((Instant::now(), list));
    }
    let disks = meter.disks.as_ref().map(|(_, list)| list.clone()).unwrap_or_default();
    json!({
        "cpu": meter.system.global_cpu_usage(),
        "memory": { "used": meter.system.used_memory(), "total": meter.system.total_memory() },
        "disks": disks,
        "down": rate(down),
        "up": rate(up),
        "uptime": System::uptime(),
        "apps": top,
    })
}

/// Leitura leve para o gráfico da ilha fechada: sem programas nem discos.
pub fn light() -> Value {
    let mut guard = lock(&METER);
    let meter = guard.get_or_insert_with(|| Meter {
        system: System::new(),
        networks: Networks::new_with_refreshed_list(),
        at: Instant::now(),
        apps_at: None,
        disks: None,
    });
    meter.system.refresh_cpu_usage();
    meter.system.refresh_memory();
    json!({ "cpu": meter.system.global_cpu_usage(), "memory": { "used": meter.system.used_memory(), "total": meter.system.total_memory() } })
}

/// Nome do Windows, do processador e da placa de vídeo.
pub fn about() -> Value {
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    let mut system = System::new();
    system.refresh_cpu_list(sysinfo::CpuRefreshKind::nothing());
    let cpu = system.cpus().first().map(|c| c.brand().trim().to_string()).unwrap_or_default();
    let adapters = "SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}";
    // Notebook tem duas placas: a dedicada costuma ser a segunda.
    let gpus: Vec<String> = (0..4)
        .filter_map(|i| RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(format!("{adapters}\\{i:04}")).ok())
        .filter_map(|k| k.get_value::<String, _>("DriverDesc").ok())
        .filter(|name| !name.to_lowercase().contains("basic") && !name.to_lowercase().contains("virtual"))
        .collect();
    let gpu = gpus.iter().find(|g| ["nvidia", "radeon rx", "arc"].iter().any(|k| g.to_lowercase().contains(k))).or(gpus.first());
    json!({ "os": System::long_os_version().unwrap_or_default(), "cpu": cpu, "gpu": gpu })
}

// ------------------------------------------------------------------ Imagem de fundo do Início

const MAX_IMAGE: u64 = 25 * 1024 * 1024;

fn my_image() -> Option<PathBuf> {
    use tauri::Manager;
    hub::app().path().app_data_dir().ok().map(|d| d.join("fundo.img"))
}

fn image_mime(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0xFF, 0xD8, ..] => Some("jpeg"),
        [0x89, b'P', b'N', b'G', ..] => Some("png"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("webp"),
        [b'B', b'M', ..] => Some("bmp"),
        _ => None,
    }
}

fn read_image(path: &Path) -> Option<Vec<u8>> {
    if fs::metadata(path).ok()?.len() > MAX_IMAGE {
        return None;
    }
    fs::read(path).ok().filter(|b| image_mime(b).is_some())
}

/// "windows" (papel de parede atual) ou "mine" (a imagem escolhida), como data URL.
pub fn background(kind: &str) -> Option<String> {
    use base64::Engine;
    let path = match kind {
        "windows" => dirs::config_dir()?.join("Microsoft\\Windows\\Themes\\TranscodedWallpaper"),
        "mine" => my_image()?,
        _ => return None,
    };
    let bytes = read_image(&path)?;
    let mime = image_mime(&bytes)?;
    Some(format!("data:image/{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// Guarda uma cópia da imagem: continua valendo se o original mudar de lugar.
pub fn save_background(from: &Path) -> Result<(), String> {
    let bytes = read_image(from).ok_or("Use uma imagem JPG, PNG, WEBP ou BMP de até 25 MB.")?;
    let to = my_image().ok_or("Pasta do app não encontrada.")?;
    if let Some(dir) = to.parent() {
        let _ = fs::create_dir_all(dir);
    }
    fs::write(to, bytes).map_err(|e| e.to_string())
}

// ------------------------------------------------------------------ Fechar programa

/// Partes do Windows e o próprio app nunca aparecem para fechar.
fn closable(exe: &str) -> bool {
    const SYSTEM: [&str; 22] = [
        "system", "registry", "svchost.exe", "csrss.exe", "wininit.exe", "winlogon.exe", "services.exe", "lsass.exe",
        "smss.exe", "dwm.exe", "explorer.exe", "fontdrvhost.exe", "sihost.exe", "taskhostw.exe", "runtimebroker.exe",
        "memory compression", "msmpeng.exe", "searchhost.exe", "startmenuexperiencehost.exe", "shellexperiencehost.exe",
        "msedgewebview2.exe", "audiodg.exe",
    ];
    let name = exe.to_lowercase();
    name.ends_with(".exe") && !SYSTEM.contains(&name.as_str()) && !name.starts_with("dynamic-island") && !name.starts_with("dynamic island")
}

/// Pede para o programa fechar (como clicar no X): ele ainda pode perguntar se quer salvar.
pub fn close_app(exe: &str) -> Result<(), String> {
    let plain = exe.chars().all(|c| c.is_alphanumeric() || " ._-+()".contains(c));
    if !plain || !closable(exe) {
        return Err("Este programa não pode ser fechado por aqui.".into());
    }
    run("taskkill", &["/IM", exe]).map(|_| ()).map_err(|_| "O programa não aceitou fechar.".into())
}

// ------------------------------------------------------------------ Limpeza

fn temp_dir() -> Option<PathBuf> {
    // Só a pasta Temp do usuário: se TEMP apontar para outro lugar, não mexe em nada.
    let dir = dirs::data_local_dir()?.join("Temp");
    dir.is_dir().then_some(dir)
}

/// Passa por arquivos velhos, sem nunca seguir atalhos de pasta. Devolve (bytes, arquivos).
fn sweep(dir: &Path, delete: bool, now: SystemTime) -> (u64, u64) {
    let mut total = (0, 0);
    let Ok(entries) = fs::read_dir(dir) else { return total };
    for entry in entries.flatten() {
        // Já veio na listagem da pasta (e não segue atalhos): sem abrir arquivo por arquivo.
        let Ok(meta) = entry.metadata() else { continue };
        let path = entry.path();
        if meta.file_attributes() & REPARSE_POINT != 0 {
            continue;
        }
        if meta.is_dir() {
            let inner = sweep(&path, delete, now);
            total = (total.0 + inner.0, total.1 + inner.1);
            continue;
        }
        let old = meta.modified().ok().and_then(|m| now.duration_since(m).ok()).is_some_and(|age| age > TEMP_AGE);
        // Arquivo em uso: o Windows recusa e ele fica.
        if old && (!delete || fs::remove_file(&path).is_ok()) {
            total = (total.0 + meta.len(), total.1 + 1);
        }
    }
    total
}

pub fn temp(delete: bool) -> Value {
    let (bytes, files) = temp_dir().map(|d| sweep(&d, delete, SystemTime::now())).unwrap_or_default();
    json!({ "bytes": bytes, "files": files })
}

/// Esvazia a lixeira. O próprio Windows pergunta antes de apagar.
pub fn empty_bin() {
    use windows::Win32::UI::Shell::SHEmptyRecycleBinW;
    let _ = unsafe { SHEmptyRecycleBinW(None, None, 0) };
}

// ------------------------------------------------------------------ Energia

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct Plan {
    id: String,
    name: String,
    active: bool,
}

/// Lê a saída do powercfg: "...: <guid>  (Nome) *". O asterisco marca o plano em uso.
fn parse_plans(text: &str) -> Vec<Plan> {
    let guid = |w: &&str| w.len() == 36 && w.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    text.lines()
        .filter_map(|line| {
            let id = line.split_whitespace().find(guid)?;
            let (from, to) = (line.find('(')?, line.rfind(')')?);
            Some(Plan { id: id.to_string(), name: line.get(from + 1..to)?.to_string(), active: line.trim_end().ends_with('*') })
        })
        .collect()
}

/// Os planos que este PC tem (muitos notebooks só trazem o Equilibrado).
pub fn plans() -> Vec<Plan> {
    // 65001: nomes com acento em UTF-8.
    parse_plans(&run("cmd", &["/C", "chcp 65001>nul & powercfg /list"]).unwrap_or_default())
}

pub fn set_plan(id: &str) -> Result<Vec<Plan>, String> {
    if !plans().iter().any(|p| p.id == id) {
        return Err("Este PC não tem esse plano de energia.".into());
    }
    run("powercfg", &["/setactive", id]).map_err(|_| "O Windows não deixou trocar o plano.".to_string())?;
    Ok(plans())
}

#[derive(Clone)]
struct Schedule {
    kind: String,
    at: i64,
    warned: bool,
}

static SCHEDULE: Mutex<Option<Schedule>> = Mutex::new(None);

pub fn schedule_now() -> Value {
    lock(&SCHEDULE).as_ref().map(|s| json!({ "kind": s.kind, "at": s.at })).unwrap_or(Value::Null)
}

/// Agenda (ou cancela, com `minutes` 0). Um minuto antes avisa todas as janelas.
pub fn schedule(kind: &str, minutes: u32) -> Result<Value, String> {
    if !["shutdown", "restart", "sleep"].contains(&kind) || minutes > 24 * 60 {
        return Err("Agendamento inválido.".into());
    }
    let mut current = lock(&SCHEDULE);
    let idle = current.is_none();
    *current = (minutes > 0).then(|| Schedule { kind: kind.into(), at: hub::now_ms() + minutes as i64 * 60_000, warned: false });
    let start = idle && current.is_some();
    drop(current);
    hub::emit("pc:schedule", schedule_now());
    if start {
        thread::spawn(wait_schedule);
    }
    Ok(schedule_now())
}

fn wait_schedule() {
    loop {
        thread::sleep(Duration::from_millis(500));
        let mut guard = lock(&SCHEDULE);
        let Some(item) = guard.as_mut() else { return };
        let left = item.at - hub::now_ms();
        if left > 0 {
            if left <= 60_000 && !item.warned {
                item.warned = true;
                hub::emit("pc:last-minute", item.kind.clone());
            }
            continue;
        }
        let kind = item.kind.clone();
        *guard = None;
        drop(guard);
        hub::emit("pc:schedule", Value::Null);
        // Passou muito da hora: o PC estava dormindo. Não desliga ao acordar.
        if left > -120_000 {
            finish(&kind);
        }
        return;
    }
}

fn finish(kind: &str) {
    // `/t 0` sem `/f`: programas com algo por salvar seguram o desligamento.
    let result = match kind {
        "shutdown" => run("shutdown", &["/s", "/t", "0"]).map(|_| ()),
        "restart" => run("shutdown", &["/r", "/t", "0"]).map(|_| ()),
        _ => {
            use windows::Win32::System::Power::SetSuspendState;
            unsafe { SetSuspendState(false, false, false) };
            Ok(())
        }
    };
    if let Err(error) = result {
        eprintln!("[energia] {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protege_o_sistema() {
        assert!(!closable("explorer.exe") && !closable("LSASS.exe") && !closable("dynamic-island.exe"));
        assert!(closable("chrome.exe"));
        assert!(close_app("a.exe\" /F").is_err());
    }

    #[test]
    fn le_os_planos() {
        let text = "Esquemas (* Ativos)\r\n---\r\nGUID: 268bb6aa-1077-46dc-af78-a97ebe2f660f  (Desempenho Máximo)\r\nGUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Equilibrado) *\r\n";
        let plans = parse_plans(text);
        assert_eq!(plans.len(), 2);
        assert_eq!((plans[0].name.as_str(), plans[0].active), ("Desempenho Máximo", false));
        assert_eq!((plans[1].name.as_str(), plans[1].active), ("Equilibrado", true));
    }

    #[test]
    fn limpeza_so_apaga_arquivo_velho() {
        let dir = std::env::temp_dir().join(format!("ilha-teste-{}", std::process::id()));
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::write(dir.join("sub").join("a.tmp"), b"12345").unwrap();
        assert_eq!(sweep(&dir, true, SystemTime::now()), (0, 0));
        assert!(dir.join("sub").join("a.tmp").exists());
        let later = SystemTime::now() + Duration::from_secs(48 * 3600);
        assert_eq!(sweep(&dir, false, later), (5, 1));
        assert!(dir.join("sub").join("a.tmp").exists());
        assert_eq!(sweep(&dir, true, later), (5, 1));
        assert!(!dir.join("sub").join("a.tmp").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
