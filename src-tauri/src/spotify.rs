//! Web API do Spotify: próxima da fila e playlist tocando. Login com PKCE (sem senha nem
//! segredo no app); o token fica criptografado com a conta do Windows.

use crate::hub::{self, lock};
use crate::model::{SpotifyExtras, SpotifyNext};
use crate::secrets;
use base64::Engine;
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::thread;
use std::time::Duration;

const REDIRECT_PORT: u16 = 47824;
const REDIRECT_URI: &str = "http://127.0.0.1:47824/callback";
const SCOPES: &str = "user-read-playback-state user-read-currently-playing playlist-read-private";
const TOKEN_FILE: &str = "spotify-token.bin";
const REFRESH_EVERY: Duration = Duration::from_secs(30);

struct State {
    connection: &'static str,
    extras: Option<SpotifyExtras>,
    playlist_names: HashMap<String, Option<String>>,
    playing_key: Option<String>,
}

static STATE: LazyLock<Mutex<State>> = LazyLock::new(|| {
    Mutex::new(State { connection: "no-client-id", extras: None, playlist_names: HashMap::new(), playing_key: None })
});

pub fn snapshot() -> Value {
    let state = lock(&STATE);
    json!({ "spotifyExtras": state.extras, "spotifyConnection": state.connection })
}

fn client_id() -> String {
    hub::settings().str("/spotify/clientId").trim().to_string()
}

fn set_connection(connection: &'static str) {
    let changed = {
        let mut state = lock(&STATE);
        let changed = state.connection != connection;
        state.connection = connection;
        changed
    };
    if changed {
        hub::emit("spotify:connection", connection);
    }
}

fn set_extras(extras: Option<SpotifyExtras>) {
    let changed = {
        let mut state = lock(&STATE);
        let changed = state.extras != extras;
        state.extras = extras.clone();
        changed
    };
    if changed {
        hub::emit("spotify:extras", extras);
    }
}

/// Tokens salvos para o Client ID atual.
fn tokens() -> Option<Value> {
    let saved = secrets::read_json(TOKEN_FILE)?;
    (saved.get("clientId").and_then(Value::as_str) == Some(client_id().as_str())).then_some(saved)
}

/// Chame quando as configurações mudarem.
pub fn refresh_connection() {
    let id = client_id();
    if id.is_empty() || !hub::settings().module("media") {
        set_connection("no-client-id");
        set_extras(None);
        return;
    }
    let connected = tokens().is_some();
    if lock(&STATE).connection != "connecting" || connected {
        set_connection(if connected { "connected" } else { "disconnected" });
    }
}

fn http() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder().timeout(Duration::from_secs(15)).build().expect("cliente HTTP")
}

fn token_request(params: &[(&str, &str)]) -> Result<Value, String> {
    let id = client_id();
    let mut form: Vec<(&str, &str)> = params.to_vec();
    form.push(("client_id", id.as_str()));
    let response = http()
        .post("https://accounts.spotify.com/api/token")
        .form(&form)
        .send()
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    let data: Value = response.json().map_err(|e| e.to_string())?;
    let previous_refresh = tokens().and_then(|t| t.get("refresh").and_then(Value::as_str).map(String::from));
    let saved = json!({
        "clientId": id,
        "access": data.get("access_token").and_then(Value::as_str).unwrap_or_default(),
        // O Spotify às vezes não manda um refresh token novo; mantém o anterior.
        "refresh": data.get("refresh_token").and_then(Value::as_str).map(String::from).or(previous_refresh).unwrap_or_default(),
        "expiresAt": hub::now_ms() + data.get("expires_in").and_then(Value::as_i64).unwrap_or(3600) * 1000,
    });
    secrets::write_json(TOKEN_FILE, Some(&saved));
    Ok(saved)
}

fn access_token() -> Option<String> {
    let saved = tokens()?;
    if saved.get("expiresAt").and_then(Value::as_i64).unwrap_or(0) > hub::now_ms() + 60_000 {
        return saved.get("access").and_then(Value::as_str).map(String::from);
    }
    let refresh = saved.get("refresh").and_then(Value::as_str)?.to_string();
    match token_request(&[("grant_type", "refresh_token"), ("refresh_token", &refresh)]) {
        Ok(new) => new.get("access").and_then(Value::as_str).map(String::from),
        Err(error) => {
            eprintln!("[spotify] refresh: {error}");
            disconnect();
            set_connection("error");
            None
        }
    }
}

fn api(path: &str) -> Option<Value> {
    let token = access_token()?;
    let response = http().get(format!("https://api.spotify.com/v1{path}")).bearer_auth(token).send().ok()?;
    if response.status().as_u16() == 204 || !response.status().is_success() {
        return None;
    }
    response.json().ok()
}

fn update() {
    // A Web API leva um instante para refletir a troca de música.
    thread::sleep(Duration::from_millis(1200));
    let next = api("/me/player/queue").and_then(|queue| {
        let item = queue.pointer("/queue/0")?;
        let title = item.get("name")?.as_str()?.to_string();
        let artist = item
            .get("artists")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|x| x.get("name").and_then(Value::as_str)).collect::<Vec<_>>().join(", "))
            .filter(|s| !s.is_empty())
            .or_else(|| item.pointer("/show/name").and_then(Value::as_str).map(String::from))
            .unwrap_or_default();
        Some(SpotifyNext { title, artist })
    });
    let context = api("/me/player").and_then(|player| {
        let kind = player.pointer("/context/type").and_then(Value::as_str)?.to_string();
        match kind.as_str() {
            "playlist" => {
                let id = player.pointer("/context/uri").and_then(Value::as_str)?.rsplit(':').next()?.to_string();
                let cached = lock(&STATE).playlist_names.get(&id).cloned();
                let name = match cached {
                    Some(name) => name,
                    None => {
                        // Playlists criadas pelo próprio Spotify podem não estar na API (404).
                        let name = api(&format!("/playlists/{id}?fields=name"))
                            .and_then(|p| p.get("name").and_then(Value::as_str).map(String::from));
                        lock(&STATE).playlist_names.insert(id, name.clone());
                        name
                    }
                };
                Some(name.unwrap_or_else(|| "Playlist".into()))
            }
            "album" => Some(
                player
                    .pointer("/item/album/name")
                    .and_then(Value::as_str)
                    .map(|n| format!("Álbum · {n}"))
                    .unwrap_or_else(|| "Álbum".into()),
            ),
            "artist" => Some("Rádio do artista".into()),
            "collection" => Some("Músicas Curtidas".into()),
            _ => None,
        }
    });
    set_extras(Some(SpotifyExtras { next, context }));
}

/// Música mudou (ou parou): atualiza a fila e a playlist enquanto toca.
pub fn track_changed(key: Option<String>, playing: bool) {
    let mut state = lock(&STATE);
    state.playing_key = if playing { key } else { None };
}

pub fn start() {
    thread::spawn(|| {
        let mut last_key: Option<String> = None;
        let mut waited = Duration::ZERO;
        loop {
            thread::sleep(Duration::from_secs(1));
            waited += Duration::from_secs(1);
            let key = lock(&STATE).playing_key.clone();
            let connected = lock(&STATE).connection == "connected";
            if !connected || key.is_none() {
                last_key = None;
                continue;
            }
            if key != last_key || waited >= REFRESH_EVERY {
                last_key = key;
                waited = Duration::ZERO;
                update();
            }
        }
    });
}

pub fn disconnect() {
    secrets::write_json(TOKEN_FILE, None);
    lock(&STATE).playlist_names.clear();
    set_extras(None);
    set_connection(if client_id().is_empty() { "no-client-id" } else { "disconnected" });
}

/// Abre o navegador para você autorizar; um servidor local recebe o retorno.
pub fn connect() {
    let id = client_id();
    if id.is_empty() {
        return set_connection("no-client-id");
    }
    let engine = base64::engine::general_purpose::URL_SAFE_NO_PAD;
    let mut random = [0u8; 48];
    rand::thread_rng().fill_bytes(&mut random);
    let verifier = engine.encode(random);
    let challenge = engine.encode(Sha256::digest(verifier.as_bytes()));
    let mut state_bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut state_bytes);
    let expected_state = engine.encode(state_bytes);

    let server = match tiny_http::Server::http(("127.0.0.1", REDIRECT_PORT)) {
        Ok(server) => server,
        Err(error) => {
            eprintln!("[spotify] porta {REDIRECT_PORT}: {error}");
            return set_connection("error");
        }
    };

    let mut authorize = url::Url::parse("https://accounts.spotify.com/authorize").expect("url");
    authorize
        .query_pairs_mut()
        .append_pair("client_id", &id)
        .append_pair("response_type", "code")
        .append_pair("redirect_uri", REDIRECT_URI)
        .append_pair("code_challenge_method", "S256")
        .append_pair("code_challenge", &challenge)
        .append_pair("scope", SCOPES)
        .append_pair("state", &expected_state);
    set_connection("connecting");
    crate::win::open(authorize.as_str());

    thread::spawn(move || {
        // Espera até 5 minutos você autorizar.
        let Ok(Some(request)) = server.recv_timeout(Duration::from_secs(300)) else {
            if lock(&STATE).connection == "connecting" {
                set_connection("disconnected");
            }
            return;
        };
        let url = url::Url::parse(&format!("http://127.0.0.1{}", request.url())).ok();
        let param = |name: &str| {
            url.as_ref().and_then(|u| u.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned()))
        };
        let code = param("code");
        let ok = code.is_some() && param("state").as_deref() == Some(expected_state.as_str());
        let message = if ok { "Spotify conectado. Pode fechar esta aba." } else { "Não foi possível conectar. Tente de novo pela ilha." };
        let html = format!(
            "<!doctype html><meta charset=\"utf-8\"><title>Dynamic Island</title><body style=\"font-family:system-ui;background:#000;color:#fff;display:grid;place-items:center;height:100vh;margin:0\"><p>{message}</p>"
        );
        let header = tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"text/html; charset=utf-8"[..]).expect("header");
        let _ = request.respond(tiny_http::Response::from_string(html).with_header(header));
        if !ok {
            return set_connection("error");
        }
        let code = code.unwrap_or_default();
        match token_request(&[
            ("grant_type", "authorization_code"),
            ("code", &code),
            ("redirect_uri", REDIRECT_URI),
            ("code_verifier", &verifier),
        ]) {
            Ok(_) => set_connection("connected"),
            Err(error) => {
                eprintln!("[spotify] token: {error}");
                set_connection("error");
            }
        }
    });
}
