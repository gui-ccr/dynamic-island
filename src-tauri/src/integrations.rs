//! Agenda (link iCal) e GitHub (GraphQL). Os dois usam segredos criptografados.
//!
//! A agenda só é baixada aqui; a interface interpreta o .ics (ical.js, já testada).

use crate::hub::{self, lock};
use crate::model::{GitHubData, GitHubPr};
use crate::secrets;
use serde_json::{json, Value};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

const CALENDAR_EVERY: Duration = Duration::from_secs(10 * 60);
const GITHUB_EVERY: Duration = Duration::from_secs(3 * 60);

struct Cache {
    calendar_ics: Option<String>,
    calendar_state: &'static str,
    github: Option<GitHubData>,
    github_state: &'static str,
}

static CACHE: Mutex<Cache> = Mutex::new(Cache {
    calendar_ics: None,
    calendar_state: "needs-config",
    github: None,
    github_state: "needs-config",
});

static WAKE: OnceLock<Sender<()>> = OnceLock::new();

pub fn snapshot() -> Value {
    let cache = lock(&CACHE);
    json!({
        "calendarIcs": cache.calendar_ics,
        "calendarState": cache.calendar_state,
        "github": cache.github,
        "githubState": cache.github_state,
    })
}

/// Pede para atualizar agora (botão Atualizar, ou um segredo novo).
pub fn refresh() {
    if let Some(wake) = WAKE.get() {
        let _ = wake.send(());
    }
}

fn http() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .user_agent("dynamic-island")
        .timeout(Duration::from_secs(20))
        .build()
        .expect("cliente HTTP")
}

fn set_calendar(state: &'static str, ics: Option<String>) {
    let (state_changed, ics_changed) = {
        let mut cache = lock(&CACHE);
        let state_changed = cache.calendar_state != state;
        cache.calendar_state = state;
        let ics_changed = ics.is_some() && cache.calendar_ics != ics || (state == "needs-config" && cache.calendar_ics.is_some());
        if ics.is_some() || state == "needs-config" {
            cache.calendar_ics = ics.clone();
        }
        (state_changed, ics_changed)
    };
    if ics_changed {
        hub::emit("calendar:ics", ics.unwrap_or_default());
    }
    if state_changed {
        hub::emit("calendar:state", state);
    }
}

fn refresh_calendar(client: &reqwest::blocking::Client) {
    let url = secrets::get("calendarUrl");
    if url.is_empty() || !hub::settings().module("calendar") {
        return set_calendar("needs-config", None);
    }
    if lock(&CACHE).calendar_state != "ok" {
        set_calendar("loading", None);
    }
    // Links webcal:// são o mesmo endereço em https.
    let url = if url.to_lowercase().starts_with("webcal:") { format!("https:{}", &url[7..]) } else { url };
    match client.get(&url).send().and_then(|r| r.error_for_status()).and_then(|r| r.text()) {
        Ok(text) => set_calendar("ok", Some(text)),
        Err(error) => {
            eprintln!("[agenda] {error}");
            set_calendar("error", None);
        }
    }
}

const QUERY: &str = r#"
query {
  viewer {
    login
    pullRequests(states: OPEN, first: 15, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { ...pr } }
  }
  search(query: "is:open is:pr review-requested:@me archived:false", type: ISSUE, first: 15) {
    nodes { ... on PullRequest { ...pr } }
  }
}
fragment pr on PullRequest {
  id title url number
  repository { nameWithOwner }
  author { login }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
}"#;

fn to_pr(node: &Value) -> Option<GitHubPr> {
    Some(GitHubPr {
        id: node.get("id")?.as_str()?.to_string(),
        title: node.pointer("/title").and_then(Value::as_str).unwrap_or_default().to_string(),
        url: node.get("url")?.as_str()?.to_string(),
        repo: node.pointer("/repository/nameWithOwner").and_then(Value::as_str).unwrap_or_default().to_string(),
        number: node.get("number").and_then(Value::as_i64).unwrap_or(0),
        author: node.pointer("/author/login").and_then(Value::as_str).unwrap_or_default().to_string(),
        checks: node
            .pointer("/commits/nodes/0/commit/statusCheckRollup/state")
            .and_then(Value::as_str)
            .map(String::from),
    })
}

fn set_github(state: &'static str, data: Option<Option<GitHubData>>) {
    let (state_changed, data_changed) = {
        let mut cache = lock(&CACHE);
        let state_changed = cache.github_state != state;
        cache.github_state = state;
        let data_changed = match &data {
            Some(new) if *new != cache.github => {
                cache.github = new.clone();
                true
            }
            _ => false,
        };
        (state_changed, data_changed)
    };
    if data_changed {
        hub::emit("github:data", lock(&CACHE).github.clone());
    }
    if state_changed {
        hub::emit("github:state", state);
    }
}

fn refresh_github(client: &reqwest::blocking::Client) {
    let token = secrets::get("githubToken");
    if token.is_empty() || !hub::settings().module("github") {
        return set_github("needs-config", Some(None));
    }
    if lock(&CACHE).github_state != "ok" {
        set_github("loading", None);
    }
    let result = client
        .post("https://api.github.com/graphql")
        .bearer_auth(&token)
        .json(&json!({ "query": QUERY }))
        .send()
        .and_then(|r| r.error_for_status())
        .and_then(|r| r.json::<Value>());
    match result {
        Ok(body) if body.pointer("/data/viewer").is_some() => {
            let list = |pointer: &str| -> Vec<GitHubPr> {
                body.pointer(pointer).and_then(Value::as_array).map(|a| a.iter().filter_map(to_pr).collect()).unwrap_or_default()
            };
            let data = GitHubData {
                login: body.pointer("/data/viewer/login").and_then(Value::as_str).unwrap_or_default().to_string(),
                my_prs: list("/data/viewer/pullRequests/nodes"),
                review_requests: list("/data/search/nodes"),
            };
            set_github("ok", Some(Some(data)));
        }
        Ok(body) => {
            eprintln!("[github] resposta inesperada: {}", body.pointer("/errors/0/message").and_then(Value::as_str).unwrap_or("?"));
            set_github("error", None);
        }
        Err(error) => {
            eprintln!("[github] {error}");
            set_github("error", None);
        }
    }
}

pub fn start() {
    let (tx, rx) = channel::<()>();
    let _ = WAKE.set(tx);
    thread::spawn(move || {
        let client = http();
        let mut last_calendar: Option<Instant> = None;
        let mut last_github: Option<Instant> = None;
        let mut forced = true;
        loop {
            if forced || last_calendar.map(|t| t.elapsed() >= CALENDAR_EVERY).unwrap_or(true) {
                refresh_calendar(&client);
                last_calendar = Some(Instant::now());
            }
            if forced || last_github.map(|t| t.elapsed() >= GITHUB_EVERY).unwrap_or(true) {
                refresh_github(&client);
                last_github = Some(Instant::now());
            }
            forced = match rx.recv_timeout(Duration::from_secs(30)) {
                Ok(()) => true,
                Err(RecvTimeoutError::Timeout) => false,
                Err(RecvTimeoutError::Disconnected) => return,
            };
        }
    });
}
