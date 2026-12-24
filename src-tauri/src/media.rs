//! Mídia tocando agora, de qualquer app (Spotify, navegador, VLC…), pela sessão de mídia do
//! Windows (SMTC). Substitui o helper em PowerShell.

use crate::hub::{self, lock};
use crate::model::{Thumb, Track};
use base64::Engine;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
};
use windows::Storage::Streams::{DataReader, IRandomAccessStreamReference};

const POLL: Duration = Duration::from_millis(1000);
/// Diferença entre o relógio do Windows (1601) e o Unix (1970), em unidades de 100 ns.
const EPOCH_DIFF: i64 = 116_444_736_000_000_000;

struct Cache {
    track: Option<Track>,
    thumb: Option<Thumb>,
}

static CACHE: Mutex<Cache> = Mutex::new(Cache { track: None, thumb: None });

pub fn snapshot() -> (Option<Track>, Option<Thumb>) {
    let cache = lock(&CACHE);
    let thumb = match (&cache.track, &cache.thumb) {
        (Some(track), Some(thumb)) if track.key == thumb.key => Some(thumb.clone()),
        _ => None,
    };
    (cache.track.clone(), thumb)
}

pub fn start() {
    hub::worker("media", || {
        crate::winrt_init();
        let mut last_key = String::new();
        let mut last_track_key = String::new();
        // O gerenciador de sessões é criado uma vez e reaproveitado (criar a cada leitura é caro).
        let mut manager: Option<Manager> = None;
        loop {
            if hub::settings().module("media") {
                if manager.is_none() {
                    manager = Manager::RequestAsync().and_then(|op| op.get()).ok();
                }
                if let Some(m) = manager.as_ref() {
                    if let Err(error) = poll(m, &mut last_key, &mut last_track_key) {
                        eprintln!("[media] {error}");
                        manager = None;
                    }
                }
            } else if !last_key.is_empty() {
                clear(&mut last_key, &mut last_track_key);
            }
            thread::sleep(POLL);
        }
    });
}

fn clear(last_key: &mut String, last_track_key: &mut String) {
    last_key.clear();
    last_track_key.clear();
    let mut cache = lock(&CACHE);
    cache.track = None;
    cache.thumb = None;
    drop(cache);
    crate::spotify::track_changed(None, false);
    hub::emit::<Option<Track>>("media:track", None);
}

/// Nome amigável do app a partir do AppUserModelId.
fn source_name(app_id: &str) -> String {
    let lower = app_id.to_lowercase();
    for (needle, name) in [
        ("spotify", "Spotify"),
        ("chrome", "Chrome"),
        ("msedge", "Edge"),
        ("firefox", "Firefox"),
        ("brave", "Brave"),
        ("opera", "Opera"),
        ("vlc", "VLC"),
        ("zunemusic", "Media Player"),
        ("deezer", "Deezer"),
        ("tidal", "Tidal"),
        ("youtube", "YouTube Music"),
    ] {
        if lower.contains(needle) {
            return name.to_string();
        }
    }
    let base = app_id.split('!').next().unwrap_or(app_id);
    let base = base.rsplit(['\\', '/', '.']).find(|part| !part.is_empty() && *part != "exe").unwrap_or(base);
    base.to_string()
}

fn pick_session(manager: &Manager) -> windows::core::Result<Option<Session>> {
    let spotify_only = hub::settings().str("/mediaSource") == "spotify";
    let sessions: Vec<Session> = manager.GetSessions()?.into_iter().collect();
    if spotify_only {
        return Ok(sessions.into_iter().find(|s| {
            s.SourceAppUserModelId().map(|id| id.to_string().to_lowercase().contains("spotify")).unwrap_or(false)
        }));
    }
    // Qualquer app: prefere o que está tocando; senão, a sessão atual do Windows.
    let playing = sessions.iter().find(|s| {
        s.GetPlaybackInfo().and_then(|p| p.PlaybackStatus()).map(|st| st == Status::Playing).unwrap_or(false)
    });
    if let Some(session) = playing {
        return Ok(Some(session.clone()));
    }
    Ok(manager.GetCurrentSession().ok())
}

fn status_name(status: Status) -> &'static str {
    match status {
        Status::Playing => "Playing",
        Status::Paused => "Paused",
        Status::Stopped => "Stopped",
        Status::Changing => "Changing",
        Status::Opened => "Opened",
        _ => "Closed",
    }
}

pub fn read_stream(reference: &IRandomAccessStreamReference) -> windows::core::Result<(String, Vec<u8>)> {
    let stream = reference.OpenReadAsync()?.get()?;
    let size = stream.Size()? as u32;
    let mime = stream.ContentType().map(|m| m.to_string()).unwrap_or_default();
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    reader.LoadAsync(size)?.get()?;
    let mut buffer = vec![0u8; size as usize];
    reader.ReadBytes(&mut buffer)?;
    Ok((if mime.is_empty() { "image/png".into() } else { mime }, buffer))
}

fn poll(manager: &Manager, last_key: &mut String, last_track_key: &mut String) -> windows::core::Result<()> {
    let Some(session) = pick_session(manager)? else {
        if !last_key.is_empty() {
            clear(last_key, last_track_key);
        }
        return Ok(());
    };

    let props = session.TryGetMediaPropertiesAsync()?.get()?;
    let title = props.Title()?.to_string();
    if title.is_empty() {
        return Ok(());
    }
    let artist = props.Artist()?.to_string();
    let album = props.AlbumTitle()?.to_string();
    let status = status_name(session.GetPlaybackInfo()?.PlaybackStatus()?);
    let timeline = session.GetTimelineProperties()?;
    let position = (timeline.Position()?.Duration as f64 / 1e7 * 10.0).round() / 10.0;
    let duration = (timeline.EndTime()?.Duration as f64 / 1e7 * 10.0).round() / 10.0;
    let updated = timeline.LastUpdatedTime()?.UniversalTime;
    let position_at = if updated > EPOCH_DIFF { (updated - EPOCH_DIFF) / 10_000 } else { hub::now_ms() };
    let source = source_name(&session.SourceAppUserModelId()?.to_string());

    let track_key = format!("{title}|{artist}|{album}");
    let key = format!("{track_key}|{status}|{position}|{duration}");
    if key != *last_key {
        *last_key = key;
        let track = Track { key: track_key.clone(), title, artist, album, status: status.into(), position, duration, position_at, source };
        lock(&CACHE).track = Some(track.clone());
        // Fila e playlist (Web API do Spotify) só fazem sentido com o Spotify tocando.
        let is_spotify = track.source == "Spotify";
        crate::spotify::track_changed(is_spotify.then(|| track.key.clone()), is_spotify && track.status == "Playing");
        hub::emit("media:track", Some(track));
    }

    if track_key != *last_track_key {
        *last_track_key = track_key.clone();
        crate::lyrics::track_changed(&track_key, &props.Title()?.to_string(), &props.Artist()?.to_string(), &props.AlbumTitle()?.to_string(), duration);
        if let Ok(reference) = props.Thumbnail() {
            if let Ok((mut mime, bytes)) = read_stream(&reference) {
                if mime == "image/png" && bytes.starts_with(&[0xFF, 0xD8]) {
                    mime = "image/jpeg".into();
                }
                let data_url = format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes));
                let thumb = Thumb { key: track_key, data_url };
                lock(&CACHE).thumb = Some(thumb.clone());
                hub::emit("media:thumb", thumb);
            }
        }
    }
    Ok(())
}

/// toggle | next | prev, na sessão que a ilha está mostrando.
pub fn command(command: &str) {
    crate::winrt_init();
    let result = (|| -> windows::core::Result<()> {
        let manager = Manager::RequestAsync()?.get()?;
        let Some(session) = pick_session(&manager)? else { return Ok(()) };
        match command {
            "toggle" => {
                session.TryTogglePlayPauseAsync()?.get()?;
            }
            "next" => {
                session.TrySkipNextAsync()?.get()?;
            }
            "prev" => {
                session.TrySkipPreviousAsync()?.get()?;
            }
            _ => {}
        }
        Ok(())
    })();
    if let Err(error) = result {
        eprintln!("[media] comando {command}: {error}");
    }
}

