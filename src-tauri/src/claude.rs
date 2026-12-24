//! Agentes do Claude Code: sessões, espera pela sua resposta, detecção, histórico, hooks
//! e sessão nova.
//!
//! Os hooks chamam este mesmo executável com `--claude-hook` (ver `run_hook`), que repassa
//! o evento para um servidor HTTP local (só 127.0.0.1):
//!   POST /claude        monitoramento: responde na hora.
//!   POST /claude/wait   PermissionRequest e Stop: a resposta fica aberta até você decidir
//!                       na ilha ou o tempo acabar.
//!
//! O PermissionRequest segura o Claude (é ele quem decide a permissão). O Stop NÃO pode
//! segurar: um hook de Stop comum deixa o terminal preso em "running Stop hooks…" pelo tempo
//! todo da espera. Por isso ele roda com `asyncRewake`: fica em segundo plano, o terminal é
//! liberado na hora e, se você responder pela ilha, o hook sai com código 2 e acorda o Claude
//! com a sua resposta.

use crate::hub::{self, lock};
use crate::model::{ClaudeHistoryItem, ClaudePending, ClaudeResponse, ClaudeSession};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, SystemTime};

pub const PORT: u16 = 47823;
const MAX_BODY: u64 = 1024 * 1024;
const MAX_MESSAGE: usize = 6000;
const STALE_WORKING_MS: i64 = 30 * 60 * 1000;
const FORGET_MS: i64 = 2 * 60 * 60 * 1000;
const DETECTED_WORKING_MS: u128 = 20_000;
const DENY_MESSAGE: &str = "O usuário negou esta ação pela Orla.";
/// Tempo-limite (s) dos hooks que esperam resposta: cobre a espera máxima de 10 min.
const WAIT_TIMEOUT_S: u64 = 660;
const HOOK_FLAG: &str = "--claude-hook";
/// Eventos cuja espera roda em segundo plano (`asyncRewake`), sem prender o terminal.
const REWAKE_EVENTS: [&str; 1] = ["Stop"];
/// Hooks antigos (versão Electron/Node), substituídos ao atualizar.
const OLD_MARKER: &str = "claude-hook.mjs";

const MONITOR_EVENTS: [&str; 6] = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Notification", "SessionEnd"];
const WAITING_EVENTS: [&str; 2] = ["PermissionRequest", "Stop"];
const TOOL_EVENTS: [&str; 3] = ["PreToolUse", "PostToolUse", "PermissionRequest"];
const NEEDS_YOU: [&str; 3] = ["permission_prompt", "elicitation_dialog", "agent_needs_input"];

struct Waiter {
    request: tiny_http::Request,
    expires_at: i64,
}

static SESSIONS: Mutex<Vec<ClaudeSession>> = Mutex::new(Vec::new());
static WAITERS: Mutex<Option<HashMap<String, Waiter>>> = Mutex::new(None);

pub fn snapshot() -> Vec<ClaudeSession> {
    let mut list = lock(&SESSIONS).clone();
    list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    list
}

fn emit_change() {
    hub::emit("claude:sessions", snapshot());
}

fn reply_wait_ms() -> i64 {
    (hub::settings().num("/claudeReplyWait").clamp(0.0, 600.0) * 1000.0) as i64
}

fn one_line(text: &str, max: usize) -> String {
    let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.chars().count() > max {
        clean.chars().take(max - 1).collect::<String>() + "…"
    } else {
        clean
    }
}

fn basename(path: &str) -> String {
    Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

fn describe_tool(tool: &str, input: &Value) -> String {
    let s = |key: &str| input.get(key).and_then(Value::as_str).unwrap_or_default();
    let file = [s("file_path"), s("notebook_path"), s("path")].into_iter().find(|f| !f.is_empty()).unwrap_or_default();
    match tool {
        "Bash" | "PowerShell" => format!("$ {}", one_line(s("command"), 80)),
        "Read" => format!("Lendo {}", basename(file)),
        "Edit" | "MultiEdit" | "NotebookEdit" => format!("Editando {}", basename(file)),
        "Write" => format!("Criando {}", basename(file)),
        "Grep" | "Glob" => format!("Buscando {}", one_line(s("pattern"), 60)),
        "WebFetch" => format!("Abrindo {}", one_line(s("url"), 60)),
        "WebSearch" => format!("Pesquisando {}", one_line(s("query"), 60)),
        "Task" | "Agent" => format!("Subagente: {}", one_line(s("description"), 60)),
        other => other.to_string(),
    }
}

// ------------------------------------------------------------------ Respostas pendentes

/// Responde ao hook que está esperando (se houver).
fn close_waiter(id: &str, body: &str) {
    let waiter = lock(&WAITERS).get_or_insert_with(HashMap::new).remove(id);
    if let Some(waiter) = waiter {
        let header = tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).expect("header");
        let _ = waiter.request.respond(tiny_http::Response::from_string(body).with_header(header));
    }
}

fn release(id: &str, body: &str) {
    close_waiter(id, body);
    if let Some(session) = lock(&SESSIONS).iter_mut().find(|s| s.id == id) {
        session.pending = None;
    }
}

/// Sua resposta pela ilha.
pub fn respond(id: &str, response: ClaudeResponse) {
    let body = {
        let mut sessions = lock(&SESSIONS);
        let Some(session) = sessions.iter_mut().find(|s| s.id == id) else { return };
        let Some(pending) = session.pending.clone() else { return };
        let body = match (&pending, &response) {
            (ClaudePending::Permission { .. }, ClaudeResponse::Allow) => {
                session.status = "working".into();
                session.activity = "Permitido pela ilha".into();
                json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": { "behavior": "allow" } } })
                    .to_string()
            }
            (ClaudePending::Permission { .. }, ClaudeResponse::Deny) => {
                session.status = "working".into();
                session.activity = "Negado pela ilha".into();
                json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest",
                    "decision": { "behavior": "deny", "message": DENY_MESSAGE } } })
                .to_string()
            }
            (ClaudePending::Reply { .. }, ClaudeResponse::Reply { text }) if !text.trim().is_empty() => {
                // "block" no Stop faz o Claude continuar, usando o texto como próxima instrução.
                session.status = "working".into();
                session.prompt = one_line(text, 160);
                session.activity = "Pensando…".into();
                session.started_at = hub::now_ms();
                json!({ "decision": "block", "reason": text.trim() }).to_string()
            }
            (ClaudePending::Permission { .. }, _) => {
                session.activity = "Responda no terminal".into();
                String::new()
            }
            _ => String::new(),
        };
        session.pending = None;
        session.updated_at = hub::now_ms();
        body
    };
    close_waiter(id, &body);
    emit_change();
}

pub fn dismiss(id: &str) {
    release(id, "");
    lock(&SESSIONS).retain(|s| s.id != id);
    emit_change();
}

// ------------------------------------------------------------------ Eventos dos hooks

/// Atualiza a sessão com um evento. Retorna true se o hook deve esperar sua resposta.
fn apply(event: &Value, can_wait: bool) -> bool {
    let s = |key: &str| event.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
    let id = s("session_id");
    if id.is_empty() {
        return false;
    }
    let name = s("hook_event_name");
    if name == "SessionEnd" {
        dismiss(&id);
        return false;
    }
    let now = hub::now_ms();
    let cwd = s("cwd");
    let wait_ms = reply_wait_ms();
    let wait = can_wait && wait_ms > 0;

    let (waits, alert) = {
        let mut sessions = lock(&SESSIONS);
        if !sessions.iter().any(|x| x.id == id) {
            sessions.push(ClaudeSession {
                id: id.clone(),
                project: if cwd.is_empty() { "Claude".into() } else { basename(&cwd) },
                cwd: cwd.clone(),
                status: "idle".into(),
                activity: "Sessão iniciada".into(),
                prompt: String::new(),
                last_message: String::new(),
                pending: None,
                detected: false,
                started_at: now,
                updated_at: now,
            });
        }
        let session = sessions.iter_mut().find(|x| x.id == id).expect("sessão");
        session.detected = false;
        let previous = session.status.clone();
        let mut waits = false;

        match name.as_str() {
            "SessionStart" => {
                session.status = "idle".into();
                session.activity = "Sessão iniciada".into();
            }
            "UserPromptSubmit" => {
                session.status = "working".into();
                session.prompt = one_line(&s("prompt"), 160);
                session.activity = "Pensando…".into();
                session.started_at = now;
                session.pending = None;
            }
            "PreToolUse" => {
                session.status = "working".into();
                session.activity = describe_tool(&s("tool_name"), event.get("tool_input").unwrap_or(&Value::Null));
            }
            "PostToolUse" => session.status = "working".into(),
            "PermissionRequest" => {
                let tool = s("tool_name");
                let detail = describe_tool(&tool, event.get("tool_input").unwrap_or(&Value::Null));
                session.status = "waiting".into();
                session.activity = format!("Pede permissão: {detail}");
                if wait {
                    session.pending = Some(ClaudePending::Permission { tool, detail, expires_at: now + wait_ms });
                    waits = true;
                }
            }
            "Notification" => {
                // Só conta como "precisa de você" quando é um pedido de verdade.
                if !NEEDS_YOU.contains(&s("notification_type").as_str()) || session.pending.is_some() {
                    return false;
                }
                session.status = "waiting".into();
                let message = s("message");
                session.activity = one_line(if message.is_empty() { "Precisa da sua atenção" } else { &message }, 120);
            }
            "Stop" => {
                session.status = "done".into();
                session.activity = "Concluído".into();
                let last = s("last_assistant_message");
                if !last.is_empty() {
                    session.last_message = last.chars().take(MAX_MESSAGE).collect();
                }
                if wait {
                    session.pending = Some(ClaudePending::Reply { expires_at: now + wait_ms });
                    waits = true;
                }
            }
            _ => return false,
        }
        if !cwd.is_empty() {
            session.cwd = cwd.clone();
            session.project = basename(&cwd);
        }
        session.updated_at = now;
        let alert = (session.status != previous && (session.status == "waiting" || session.status == "done"))
            .then(|| session.clone());
        (waits, alert)
    };
    // Você respondeu pelo terminal: o hook de Stop que esperava em segundo plano pode sair.
    if name == "UserPromptSubmit" {
        close_waiter(&id, "");
    }
    emit_change();
    if let Some(session) = alert {
        hub::emit("claude:alert", session);
    }
    waits
}

fn serve() {
    let server = match tiny_http::Server::http(("127.0.0.1", PORT)) {
        Ok(server) => server,
        Err(error) => {
            eprintln!("[claude] porta {PORT}: {error}");
            return;
        }
    };
    for mut request in server.incoming_requests() {
        let waits = request.url() == "/claude/wait";
        if *request.method() != tiny_http::Method::Post || (request.url() != "/claude" && !waits) {
            let _ = request.respond(tiny_http::Response::empty(404));
            continue;
        }
        let mut body = String::new();
        if request.as_reader().take(MAX_BODY).read_to_string(&mut body).is_err() {
            let _ = request.respond(tiny_http::Response::empty(400));
            continue;
        }
        let Ok(event) = serde_json::from_str::<Value>(&body) else {
            let _ = request.respond(tiny_http::Response::empty(400));
            continue;
        };
        if !hub::settings().module("claude") {
            let _ = request.respond(tiny_http::Response::empty(200));
            continue;
        }
        let id = event.get("session_id").and_then(Value::as_str).unwrap_or_default().to_string();
        if apply(&event, waits) && !id.is_empty() {
            close_waiter(&id, "");
            let expires_at = hub::now_ms() + reply_wait_ms();
            lock(&WAITERS).get_or_insert_with(HashMap::new).insert(id, Waiter { request, expires_at });
        } else {
            let _ = request.respond(tiny_http::Response::empty(200));
        }
    }
}

/// Libera esperas vencidas e limpa sessões antigas.
fn housekeeping() {
    loop {
        thread::sleep(Duration::from_millis(400));
        let now = hub::now_ms();
        let expired: Vec<String> = lock(&WAITERS)
            .get_or_insert_with(HashMap::new)
            .iter()
            .filter(|(_, w)| w.expires_at <= now)
            .map(|(id, _)| id.clone())
            .collect();
        let mut changed = !expired.is_empty();
        for id in expired {
            release(&id, "");
            if let Some(session) = lock(&SESSIONS).iter_mut().find(|s| s.id == id) {
                if session.status == "waiting" {
                    session.activity = "Responda no terminal".into();
                }
            }
        }
        {
            let waiting: Vec<String> = lock(&WAITERS).get_or_insert_with(HashMap::new).keys().cloned().collect();
            let mut sessions = lock(&SESSIONS);
            let before = sessions.len();
            sessions.retain(|s| now - s.updated_at < FORGET_MS || waiting.contains(&s.id));
            changed |= sessions.len() != before;
            for session in sessions.iter_mut() {
                if session.status == "working" && !session.detected && now - session.updated_at > STALE_WORKING_MS {
                    session.status = "idle".into();
                    session.activity = "Sem atividade".into();
                    changed = true;
                }
            }
        }
        if changed {
            emit_change();
        }
    }
}

// ------------------------------------------------------------------ Detecção de sessões

fn projects_dir() -> Option<PathBuf> {
    dirs::home_dir().map(|h| h.join(".claude").join("projects"))
}

/// Quantas sessões do Claude Code estão abertas: o claude.exe do terminal, as do Claude
/// Desktop (pasta claude-code) e a instalação via npm. Ficam de fora os processos internos do
/// Desktop (--type=) e automações iniciadas por outros programas (ex.: claude-mem via bun).
fn count_sessions(system: &mut sysinfo::System) -> usize {
    use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, UpdateKind};
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_cmd(UpdateKind::OnlyIfNotSet).with_exe(UpdateKind::OnlyIfNotSet),
    );
    let processes = system.processes();
    processes
        .values()
        .filter(|p| {
            let name = p.name().to_string_lossy().to_lowercase();
            let cmd = p.cmd().iter().map(|c| c.to_string_lossy()).collect::<Vec<_>>().join(" ");
            let exe = p.exe().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            if cmd.contains("--type=") {
                return false;
            }
            let is_claude = (name == "claude.exe" && (exe.contains("\\.local\\bin\\") || exe.contains("\\claude-code\\")))
                || (name == "node.exe" && cmd.contains("@anthropic-ai") && cmd.contains("claude-code"));
            if !is_claude {
                return false;
            }
            let parent = p.parent().and_then(|pid| processes.get(&pid)).map(|pp| pp.name().to_string_lossy().to_lowercase());
            !matches!(parent.as_deref(), Some("bun.exe") | Some("node.exe"))
        })
        .count()
}

/// Lê o `cwd` do começo do transcript.
fn read_cwd(file: &Path) -> Option<String> {
    let mut head = vec![0u8; 64 * 1024];
    let mut f = fs::File::open(file).ok()?;
    let n = f.read(&mut head).ok()?;
    let text = String::from_utf8_lossy(&head[..n]);
    for line in text.lines() {
        if let Ok(value) = serde_json::from_str::<Value>(line) {
            if let Some(cwd) = value.get("cwd").and_then(Value::as_str) {
                return Some(cwd.to_string());
            }
        }
    }
    None
}

/// Transcripts recentes (id, arquivo, modificado), mais novos primeiro. Sem automações.
fn recent_transcripts(max_age: Duration) -> Vec<(String, PathBuf, SystemTime)> {
    let Some(root) = projects_dir() else { return Vec::new() };
    let mut out = Vec::new();
    for dir in fs::read_dir(root).into_iter().flatten().flatten() {
        let dir_name = dir.file_name().to_string_lossy().to_lowercase();
        if dir_name.contains("claude-mem") || dir_name.contains("observer") {
            continue;
        }
        for entry in fs::read_dir(dir.path()).into_iter().flatten().flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let Ok(modified) = entry.metadata().and_then(|m| m.modified()) else { continue };
            if modified.elapsed().map(|e| e <= max_age).unwrap_or(false) {
                let id = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
                out.push((id, path, modified));
            }
        }
    }
    out.sort_by(|a, b| b.2.cmp(&a.2));
    out
}

fn detect(system: &mut sysinfo::System) {
    let count = count_sessions(system);
    let found = recent_transcripts(Duration::from_secs(24 * 3600)).into_iter().take(count).collect::<Vec<_>>();
    let now = hub::now_ms();
    let ids: Vec<&String> = found.iter().map(|(id, _, _)| id).collect();
    let mut changed = false;
    {
        let mut sessions = lock(&SESSIONS);
        for (id, path, modified) in &found {
            let age = modified.elapsed().map(|e| e.as_millis()).unwrap_or(u128::MAX);
            let modified_ms = now - age.min(i64::MAX as u128) as i64;
            if sessions.iter().any(|s| &s.id == id && !s.detected) {
                continue;
            }
            let working = age < DETECTED_WORKING_MS;
            let minutes = age / 60_000;
            let activity = if working {
                "Trabalhando".to_string()
            } else if minutes < 1 {
                "Aberta · última atividade agora".to_string()
            } else if minutes < 60 {
                format!("Aberta · última atividade há {minutes} min")
            } else {
                format!("Aberta · última atividade há {} h", minutes / 60)
            };
            let status = if working { "working" } else { "idle" };
            match sessions.iter_mut().find(|s| &s.id == id) {
                Some(existing) => {
                    if existing.status != status || existing.activity != activity {
                        existing.status = status.into();
                        existing.activity = activity;
                        existing.updated_at = modified_ms;
                        changed = true;
                    }
                }
                None => {
                    let cwd = read_cwd(path).unwrap_or_default();
                    sessions.push(ClaudeSession {
                        id: id.clone(),
                        project: if cwd.is_empty() { "Claude".into() } else { basename(&cwd) },
                        cwd,
                        status: status.into(),
                        activity,
                        prompt: String::new(),
                        last_message: String::new(),
                        pending: None,
                        detected: true,
                        started_at: modified_ms,
                        updated_at: modified_ms,
                    });
                    changed = true;
                }
            }
        }
        let before = sessions.len();
        sessions.retain(|s| !s.detected || ids.contains(&&s.id));
        changed |= sessions.len() != before;
    }
    if changed {
        emit_change();
    }
}

pub fn start() {
    hub::worker("claude-hooks", serve);
    hub::worker("claude-limpeza", housekeeping);
    hub::worker("claude-sessoes", || {
        let mut system = sysinfo::System::new();
        loop {
            if hub::settings().module("claude") {
                detect(&mut system);
            }
            thread::sleep(Duration::from_secs(10));
        }
    });
}

// ------------------------------------------------------------------ Histórico

fn text_of(content: &Value) -> String {
    let raw = match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter(|p| p.get("type").and_then(Value::as_str) == Some("text"))
            .filter_map(|p| p.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    };
    strip_tags(&raw).trim().to_string()
}

/// Remove blocos internos (<system-reminder>, <command-…>, <local-command-…>).
fn strip_tags(text: &str) -> String {
    let mut out = text.to_string();
    for tag in ["system-reminder", "command-name", "command-message", "command-args", "local-command-stdout", "local-command-caveat"] {
        let open = format!("<{tag}>");
        let close = format!("</{tag}>");
        while let Some(start) = out.find(&open) {
            match out[start..].find(&close) {
                Some(end) => out.replace_range(start..start + end + close.len(), ""),
                None => break,
            }
        }
    }
    out
}

/// Últimas mensagens da conversa (formato do transcript é interno: o que não for entendido
/// é ignorado). Lê só o fim do arquivo.
pub fn history(id: &str) -> Vec<ClaudeHistoryItem> {
    let valid = id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    if !valid {
        return Vec::new();
    }
    let Some(root) = projects_dir() else { return Vec::new() };
    let Some(file) = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .map(|d| d.path().join(format!("{id}.jsonl")))
        .find(|p| p.exists())
    else {
        return Vec::new();
    };
    let Ok(mut f) = fs::File::open(&file) else { return Vec::new() };
    let size = f.metadata().map(|m| m.len()).unwrap_or(0);
    let start = size.saturating_sub(2 * 1024 * 1024);
    let _ = f.seek(SeekFrom::Start(start));
    let mut bytes = Vec::new();
    let _ = f.read_to_end(&mut bytes);
    let mut text = String::from_utf8_lossy(&bytes).into_owned();
    if start > 0 {
        if let Some(nl) = text.find('\n') {
            text = text[nl + 1..].to_string();
        }
    }
    let mut items: Vec<ClaudeHistoryItem> = Vec::new();
    for line in text.lines() {
        let Ok(entry) = serde_json::from_str::<Value>(line) else { continue };
        let kind = entry.get("type").and_then(Value::as_str).unwrap_or_default();
        if entry.get("isMeta").and_then(Value::as_bool).unwrap_or(false) || (kind != "user" && kind != "assistant") {
            continue;
        }
        let body = text_of(entry.pointer("/message/content").unwrap_or(&Value::Null));
        if body.is_empty() {
            continue;
        }
        let time = entry
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(parse_iso_ms);
        items.push(ClaudeHistoryItem { role: kind.into(), text: body.chars().take(4000).collect(), time });
    }
    let skip = items.len().saturating_sub(30);
    items.into_iter().skip(skip).collect()
}

/// "2026-11-10T21:19:59.123Z" -> epoch ms (só UTC "Z", que é o que o Claude Code grava).
fn parse_iso_ms(s: &str) -> Option<i64> {
    let s = s.strip_suffix('Z')?;
    let (date, time) = s.split_once('T')?;
    let mut d = date.split('-').map(|x| x.parse::<i64>().ok());
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let (hms, frac) = time.split_once('.').unwrap_or((time, "0"));
    let mut t = hms.split(':').map(|x| x.parse::<i64>().ok());
    let (hh, mm, ss) = (t.next()??, t.next()??, t.next()??);
    let ms: i64 = format!("{:0<3}", &frac[..frac.len().min(3)]).parse().ok()?;
    // Dias desde 1970-01-01 (algoritmo de Howard Hinnant).
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    Some(((days * 86_400 + hh * 3600 + mm * 60 + ss) * 1000) + ms)
}

// ------------------------------------------------------------------ Hooks

fn settings_path() -> Option<PathBuf> {
    dirs::home_dir().map(|h| h.join(".claude").join("settings.json"))
}

fn is_ours(hook: &Value) -> bool {
    let command = hook.get("command").and_then(Value::as_str).unwrap_or_default();
    command.contains(HOOK_FLAG) || command.contains(OLD_MARKER)
}

fn read_settings() -> Result<(Value, Option<String>), String> {
    let Some(path) = settings_path() else { return Err("pasta do usuário não encontrada".into()) };
    match fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str(&raw).map(|v| (v, Some(raw))).map_err(|_| "settings.json inválido; nada foi alterado".into()),
        Err(_) => Ok((json!({}), None)),
    }
}

fn ours_for(settings: &Value, event: &str) -> Vec<Value> {
    settings
        .pointer(&format!("/hooks/{event}"))
        .and_then(Value::as_array)
        .map(|entries| {
            entries
                .iter()
                .flat_map(|e| e.get("hooks").and_then(Value::as_array).cloned().unwrap_or_default())
                .filter(is_ours)
                .collect()
        })
        .unwrap_or_default()
}

/// Todos os eventos instalados, na versão atual (executável do app, tempo-limite novo)?
pub fn hooks_installed() -> bool {
    let Ok((settings, _)) = read_settings() else { return false };
    MONITOR_EVENTS.iter().chain(WAITING_EVENTS.iter()).all(|event| {
        let ours = ours_for(&settings, event);
        !ours.is_empty() && ours.iter().all(|h| h.get("command").and_then(Value::as_str).unwrap_or_default().contains(HOOK_FLAG))
    })
}

/// Instalados por uma versão anterior (faltando eventos, Node, tempo-limite menor, Stop bloqueante)?
pub fn hooks_outdated() -> bool {
    let Ok((settings, _)) = read_settings() else { return false };
    let any = MONITOR_EVENTS.iter().chain(WAITING_EVENTS.iter()).any(|e| !ours_for(&settings, e).is_empty());
    if !any {
        return false;
    }
    let exe = hook_command();
    MONITOR_EVENTS.iter().chain(WAITING_EVENTS.iter()).any(|event| {
        let ours = ours_for(&settings, event);
        ours.is_empty()
            || ours.iter().any(|h| h.get("command").and_then(Value::as_str) != Some(exe.as_str()))
            || (WAITING_EVENTS.contains(event) && ours.iter().any(|h| h.get("timeout").and_then(Value::as_u64).unwrap_or(0) < WAIT_TIMEOUT_S))
            // Stop bloqueante (versões antigas) prende o terminal durante a espera.
            || (REWAKE_EVENTS.contains(event) && ours.iter().any(|h| h.get("asyncRewake").and_then(Value::as_bool) != Some(true)))
    })
}

fn hook_command() -> String {
    let exe = std::env::current_exe().map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default();
    format!("\"{exe}\" {HOOK_FLAG}")
}

/// Instala (ou remove) os hooks em ~/.claude/settings.json. Faz backup antes e só mexe nas
/// entradas da ilha.
pub fn set_hooks(install: bool) -> Result<(), String> {
    let (mut settings, raw) = read_settings()?;
    let path = settings_path().ok_or("pasta do usuário não encontrada")?;
    if let Some(raw) = &raw {
        let stamp = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let _ = fs::write(path.with_file_name(format!("settings.json.bak-{stamp}")), raw);
    }
    let command = hook_command();
    let hooks = settings
        .as_object_mut()
        .ok_or("settings.json inválido")?
        .entry("hooks")
        .or_insert_with(|| json!({}));
    let hooks = hooks.as_object_mut().ok_or("settings.json inválido")?;

    for event in MONITOR_EVENTS.iter().chain(WAITING_EVENTS.iter()) {
        let mut kept: Vec<Value> = hooks
            .get(*event)
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|mut entry| {
                let list: Vec<Value> = entry.get("hooks").and_then(Value::as_array).cloned().unwrap_or_default();
                let others: Vec<Value> = list.into_iter().filter(|h| !is_ours(h)).collect();
                if others.is_empty() {
                    return None;
                }
                entry["hooks"] = Value::Array(others);
                Some(entry)
            })
            .collect();
        if install {
            let hook = if REWAKE_EVENTS.contains(event) {
                json!({ "type": "command", "command": command, "timeout": WAIT_TIMEOUT_S, "asyncRewake": true })
            } else if WAITING_EVENTS.contains(event) {
                json!({ "type": "command", "command": command, "timeout": WAIT_TIMEOUT_S })
            } else {
                json!({ "type": "command", "command": command, "timeout": 5, "async": true })
            };
            let mut entry = Map::new();
            if TOOL_EVENTS.contains(event) {
                entry.insert("matcher".into(), json!("*"));
            }
            entry.insert("hooks".into(), json!([hook]));
            kept.push(Value::Object(entry));
        }
        if kept.is_empty() {
            hooks.remove(*event);
        } else {
            hooks.insert(event.to_string(), Value::Array(kept));
        }
    }
    if hooks.is_empty() {
        settings.as_object_mut().map(|o| o.remove("hooks"));
    }
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    fs::write(&path, serde_json::to_string_pretty(&settings).unwrap_or_default() + "\n").map_err(|e| e.to_string())
}

// ------------------------------------------------------------------ Hook (modo linha de comando)

/// Executado quando o Claude Code chama `dynamic-island.exe --claude-hook`.
///
/// Regras: nunca imprime nada além da decisão e, se a ilha estiver fechada, sai na hora. Sai
/// com código 0, exceto quando você respondeu a um Stop pela ilha: aí a resposta vai para
/// stderr com código 2, que é o que acorda o Claude (`asyncRewake`) e o faz continuar.
pub fn run_hook() {
    let mut input = String::new();
    let _ = std::io::stdin().read_to_string(&mut input);
    let event = serde_json::from_str::<Value>(&input)
        .ok()
        .and_then(|v| v.get("hook_event_name").and_then(Value::as_str).map(String::from))
        .unwrap_or_default();
    let waits = WAITING_EVENTS.contains(&event.as_str());
    let path = if waits { "/claude/wait" } else { "/claude" };

    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], PORT));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(300)) else { return };
    let read_timeout = if waits { Duration::from_secs(WAIT_TIMEOUT_S - 20) } else { Duration::from_millis(800) };
    let _ = stream.set_read_timeout(Some(read_timeout));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{input}",
        input.len()
    );
    if stream.write_all(request.as_bytes()).is_err() {
        return;
    }
    let mut response = String::new();
    let _ = stream.read_to_string(&mut response);
    if !waits {
        return;
    }
    // Só a decisão (um objeto JSON) vai para stdout.
    if let Some((_, body)) = response.split_once("\r\n\r\n") {
        let body = body.trim();
        if REWAKE_EVENTS.contains(&event.as_str()) {
            let reply = serde_json::from_str::<Value>(body)
                .ok()
                .and_then(|v| v.get("reason").and_then(Value::as_str).map(String::from))
                .unwrap_or_default();
            if !reply.trim().is_empty() {
                eprint!("O usuário respondeu pela Orla. Trate como a próxima mensagem dele:
{}", reply.trim());
                let _ = std::io::stderr().flush();
                std::process::exit(2);
            }
            return;
        }
        if body.starts_with('{') {
            print!("{body}");
            let _ = std::io::stdout().flush();
        }
    }
}

// ------------------------------------------------------------------ Sessão nova

fn claude_exe() -> Option<PathBuf> {
    let local = dirs::home_dir()?.join(".local").join("bin").join("claude.exe");
    if local.exists() {
        return Some(local);
    }
    std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths).flat_map(|dir| [dir.join("claude.exe"), dir.join("claude.cmd")]).find(|p| p.exists())
    })
}

/// Abre o Claude Code numa janela nova do terminal, na pasta escolhida, já com o pedido.
pub fn new_session(cwd: &str, prompt: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
    let dir = Path::new(cwd);
    if !dir.is_dir() {
        return Err("Pasta não encontrada.".into());
    }
    let exe = claude_exe().ok_or("Não encontrei o Claude Code (claude.exe) neste computador.")?;
    let mut command = std::process::Command::new(&exe);
    command.current_dir(dir).creation_flags(CREATE_NEW_CONSOLE);
    if !prompt.trim().is_empty() {
        command.arg(prompt.trim());
    }
    command.spawn().map(|_| ()).map_err(|e| format!("Não consegui abrir o Claude Code: {e}"))
}

/// Pastas usadas recentemente com o Claude (sessões atuais e transcripts recentes).
pub fn recent_dirs() -> Vec<String> {
    let mut dirs: Vec<String> = snapshot().into_iter().map(|s| s.cwd).filter(|c| !c.is_empty()).collect();
    for (_, path, _) in recent_transcripts(Duration::from_secs(30 * 24 * 3600)).into_iter().take(40) {
        if let Some(cwd) = read_cwd(&path) {
            dirs.push(cwd);
        }
    }
    let mut unique = Vec::new();
    for dir in dirs {
        if !unique.contains(&dir) && Path::new(&dir).is_dir() {
            unique.push(dir);
        }
        if unique.len() >= 8 {
            break;
        }
    }
    unique
}
