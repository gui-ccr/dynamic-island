//! Letra da música tocando, pelo LRCLIB (lrclib.net): serviço gratuito de letras
//! sincronizadas, sem chave. Só o título, o artista, o álbum e a duração são enviados.

use crate::hub::{self, lock};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::thread;
use std::time::Duration;

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub time: Option<i64>,
    pub text: String,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Lyrics {
    pub key: String,
    pub synced: bool,
    pub lines: Vec<LyricLine>,
}

struct State {
    current: Option<Lyrics>,
    /// Já buscadas nesta sessão (None = não achou), para não repetir pedidos.
    cache: HashMap<String, Option<Lyrics>>,
    wanted: Option<String>,
}

static STATE: LazyLock<Mutex<State>> = LazyLock::new(|| Mutex::new(State { current: None, cache: HashMap::new(), wanted: None }));

pub fn snapshot() -> Option<Lyrics> {
    lock(&STATE).current.clone()
}

fn publish(lyrics: Option<Lyrics>) {
    lock(&STATE).current = lyrics.clone();
    hub::emit("media:lyrics", lyrics);
}

/// "[01:23.45] texto" (pode ter vários tempos na mesma linha).
fn parse_lrc(text: &str) -> Vec<LyricLine> {
    let mut lines = Vec::new();
    for raw in text.lines() {
        let mut rest = raw.trim();
        let mut times = Vec::new();
        while let Some(stripped) = rest.strip_prefix('[') {
            let Some(end) = stripped.find(']') else { break };
            let stamp = &stripped[..end];
            rest = stripped[end + 1..].trim_start();
            let Some((min, sec)) = stamp.split_once(':') else { continue };
            if let (Ok(min), Ok(sec)) = (min.parse::<i64>(), sec.parse::<f64>()) {
                times.push(min * 60_000 + (sec * 1000.0) as i64);
            }
        }
        for time in times {
            lines.push(LyricLine { time: Some(time), text: rest.to_string() });
        }
    }
    lines.sort_by_key(|l| l.time);
    lines
}

/// Tira "- Ao Vivo", "(Remastered)", "feat. …" para achar a letra.
fn clean_title(title: &str) -> String {
    let mut out = title.to_string();
    for cut in [" - ", " (", " [", " feat.", " ft."] {
        if let Some(i) = out.find(cut) {
            if i > 0 {
                out.truncate(i);
            }
        }
    }
    out.trim().to_string()
}

fn to_lyrics(key: &str, body: &Value) -> Option<Lyrics> {
    if let Some(synced) = body.get("syncedLyrics").and_then(Value::as_str).filter(|s| !s.trim().is_empty()) {
        let lines = parse_lrc(synced);
        if !lines.is_empty() {
            return Some(Lyrics { key: key.into(), synced: true, lines });
        }
    }
    let plain = body.get("plainLyrics").and_then(Value::as_str).filter(|s| !s.trim().is_empty())?;
    Some(Lyrics {
        key: key.into(),
        synced: false,
        lines: plain.lines().map(|l| LyricLine { time: None, text: l.to_string() }).collect(),
    })
}

/// `Err` = falha de rede/servidor (tenta de novo depois); `Ok(None)` = a música não tem letra.
fn fetch(key: &str, title: &str, artist: &str, album: &str, duration: f64) -> Result<Option<Lyrics>, ()> {
    let client = reqwest::blocking::Client::builder()
        .user_agent("DynamicIsland/0.2 (Windows)")
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| ())?;
    let artist_main = artist.split([',', '&']).next().unwrap_or(artist).trim();

    // 1) Busca exata (título, artista, álbum e duração). 404 = não achou, segue para a busca.
    let response = client
        .get("https://lrclib.net/api/get")
        .query(&[
            ("track_name", title),
            ("artist_name", artist_main),
            ("album_name", album),
            ("duration", &format!("{}", duration.round() as i64)),
        ])
        .send()
        .map_err(|_| ())?;
    if response.status().is_success() {
        if let Some(found) = response.json::<Value>().ok().as_ref().and_then(|b| to_lyrics(key, b)) {
            return Ok(Some(found));
        }
    } else if response.status() != reqwest::StatusCode::NOT_FOUND {
        return Err(());
    }

    // 2) Busca aberta com o título limpo; prefere letra sincronizada e duração parecida.
    let response = client
        .get("https://lrclib.net/api/search")
        .query(&[("track_name", clean_title(title).as_str()), ("artist_name", artist_main)])
        .send()
        .map_err(|_| ())?;
    if !response.status().is_success() {
        return Err(());
    }
    let results = response.json::<Value>().map_err(|_| ())?;
    let Some(list) = results.as_array() else { return Ok(None) };
    let mut candidates: Vec<&Value> = list.iter().collect();
    candidates.sort_by_key(|c| {
        let synced = c.get("syncedLyrics").and_then(Value::as_str).map(|s| !s.is_empty()).unwrap_or(false);
        let diff = (c.get("duration").and_then(Value::as_f64).unwrap_or(0.0) - duration).abs() as i64;
        (!synced as i64, diff)
    });
    Ok(candidates.into_iter().find_map(|c| to_lyrics(key, c)))
}

/// Música mudou: busca a letra (uma vez por faixa) se a opção estiver ligada.
pub fn track_changed(key: &str, title: &str, artist: &str, album: &str, duration: f64) {
    let enabled = {
        let s = hub::settings();
        s.module("media") && s.value().pointer("/lyrics/enabled").and_then(Value::as_bool).unwrap_or(true)
    };
    if !enabled {
        if lock(&STATE).current.is_some() {
            publish(None);
        }
        return;
    }
    {
        let mut state = lock(&STATE);
        if state.wanted.as_deref() == Some(key) {
            return;
        }
        state.wanted = Some(key.to_string());
        if let Some(cached) = state.cache.get(key).cloned() {
            drop(state);
            publish(cached);
            return;
        }
    }
    publish(None);
    let (key, title, artist, album) = (key.to_string(), title.to_string(), artist.to_string(), album.to_string());
    thread::spawn(move || {
        let wanted = |key: &str| lock(&STATE).wanted.as_deref() == Some(key);
        // Falha de rede não vira "sem letra": tenta de novo enquanto a música continua tocando.
        let mut found = None;
        for wait in [0u64, 5, 15, 45] {
            thread::sleep(Duration::from_secs(wait));
            if !wanted(&key) {
                return;
            }
            if let Ok(result) = fetch(&key, &title, &artist, &album, duration) {
                let mut state = lock(&STATE);
                if state.cache.len() > 200 {
                    state.cache.clear();
                }
                state.cache.insert(key.clone(), result.clone());
                found = Some(result);
                break;
            }
        }
        if let Some(result) = found {
            if wanted(&key) {
                publish(result);
            }
        }
    });
}
