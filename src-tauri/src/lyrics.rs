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

/// Diferença máxima de duração (segundos) entre a faixa tocando e o candidato.
const DURATION_TOLERANCE: f64 = 8.0;

/// Palavras que, num sufixo "- …", indicam versão ou vídeo (já normalizadas).
const VERSION_TAGS: &[&str] = &[
    "remaster", "remastered", "live", "ao vivo", "radio edit", "remix", "mix", "edit", "version", "versao", "official",
    "video", "audio", "lyric", "lyrics", "clipe", "clip", "mono", "stereo", "acoustic", "acustico", "demo", "deluxe",
    "single", "instrumental", "karaoke", "explicit", "bonus", "anniversary", "session",
];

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

/// Para comparar: minúsculas, sem acento e sem pontuação.
fn norm(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.to_lowercase().chars() {
        let c = match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            'ñ' => 'n',
            c if c.is_alphanumeric() => c,
            _ => ' ',
        };
        out.push(c);
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `hay` contém `needle` como palavra(s) inteira(s). Ambos já normalizados.
fn contains_words(hay: &str, needle: &str) -> bool {
    format!(" {hay} ").contains(&format!(" {needle} "))
}

/// Divide pelo separador sem diferenciar maiúsculas (ASCII preserva os índices).
fn split_ci(text: &str, sep: &str) -> Vec<String> {
    let lower = text.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut start = 0;
    while let Some(i) = lower[start..].find(sep) {
        out.push(text[start..start + i].to_string());
        start += i + sep.len();
    }
    out.push(text[start..].to_string());
    out
}

/// "A, B & C feat. D" -> ["A", "B", "C", "D"] (sem partes vazias).
fn artist_parts(artist: &str) -> Vec<String> {
    let mut parts = vec![artist.trim().to_string()];
    for sep in [",", "&", " - ", " / ", " feat", " ft.", " x ", " e ", " and ", " with "] {
        parts = parts.iter().flat_map(|p| split_ci(p, sep)).collect();
    }
    parts.into_iter().map(|p| p.trim().to_string()).filter(|p| !norm(p).is_empty()).collect()
}

/// Primeiro artista da lista, usado na busca.
fn main_part(artist: &str) -> String {
    artist_parts(artist).into_iter().next().unwrap_or_default()
}

/// Tira sufixos de canal do YouTube: "Artista - Topic", "ArtistaVEVO", "Artista Official".
fn clean_artist(artist: &str) -> String {
    let mut out = artist.trim().to_string();
    loop {
        let lower = out.to_ascii_lowercase();
        let Some(suffix) = [" - topic", "vevo", " official", " oficial"].into_iter().find(|s| lower.ends_with(s)) else { break };
        if out.len() <= suffix.len() + 1 {
            break;
        }
        out.truncate(out.len() - suffix.len());
        out = out.trim_end().to_string();
    }
    out
}

/// Tira o que é de vídeo e não faz parte do nome: "(…)", "[…]", "| …", "feat. …".
fn strip_noise(title: &str) -> String {
    let mut out = String::new();
    let mut depth = 0;
    for c in title.chars() {
        match c {
            '(' | '[' => depth += 1,
            ')' | ']' if depth > 0 => depth -= 1,
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    // Marcas ASCII: o índice achado em minúsculas vale no texto original.
    let lower = out.to_ascii_lowercase();
    let mut cut = out.len();
    for mark in [" | ", " feat. ", " feat ", " ft. ", " ft ", " featuring "] {
        if let Some(i) = lower.find(mark) {
            cut = cut.min(i);
        }
    }
    let cleaned = out[..cut].split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.is_empty() {
        title.split_whitespace().collect::<Vec<_>>().join(" ")
    } else {
        cleaned
    }
}

/// Sufixo "- Remastered 2011", "- Ao Vivo", "- Official Video" etc. (curto e de versão).
fn is_version_tag(tag: &str) -> bool {
    let words = norm(tag);
    let padded = format!(" {words} ");
    words.split(' ').count() <= 3 && VERSION_TAGS.iter().any(|t| padded.contains(&format!(" {t} ")))
}

/// "Música - Remastered 2011" -> "Música"; mantém "A - B" quando o final não é versão.
fn drop_version_suffix(text: &str) -> String {
    let text = text.trim();
    if let Some((head, tail)) = text.rsplit_once(" - ") {
        if is_version_tag(tail) {
            return head.trim().to_string();
        }
    }
    text.to_string()
}

/// Pares (artista, título) a tentar, do mais provável ao mais geral.
/// "Artista - Música" (vídeo do YouTube com canal como artista) vira (Artista, Música).
fn track_pairs(title: &str, artist: &str) -> Vec<(String, String)> {
    let base = strip_noise(title);
    let mut pairs = Vec::new();
    // "Yesterday - Remastered 2009" não é "artista - música": o lado direito é versão.
    if let Some((left, right)) = base.split_once(" - ").filter(|(_, right)| !is_version_tag(right)) {
        let (artist_q, title_q) = (main_part(left), drop_version_suffix(right));
        if !artist_q.is_empty() && !title_q.is_empty() {
            pairs.push((artist_q, title_q));
        }
    }
    let (artist_q, title_q) = (main_part(&clean_artist(artist)), drop_version_suffix(&base));
    if !artist_q.is_empty() && !title_q.is_empty() {
        pairs.push((artist_q, title_q));
    }
    pairs.dedup();
    pairs
}

/// Título do candidato bate com o pedido: igual, ou o pedido contido com poucas palavras a mais.
fn title_matches(candidate: &str, wanted: &str) -> bool {
    let (a, b) = (norm(candidate), norm(wanted));
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a == b {
        return true;
    }
    let (short, long) = if a.len() <= b.len() { (&a, &b) } else { (&b, &a) };
    let extra = long.split(' ').count().saturating_sub(short.split(' ').count());
    short.len() >= 4 && extra <= 3 && contains_words(long, short)
}

/// Nomes de artista iguais, ou um contido no outro com no máximo uma palavra a mais.
fn same_name(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    short.len() >= 3 && long.split(' ').count() <= short.split(' ').count() + 1 && contains_words(long, short)
}

/// Algum artista do pedido bate com o artista do candidato, ou aparece no título dele
/// (uploads "Música - Artista").
fn artist_matches(candidate_artist: &str, candidate_track: &str, artist: &str) -> bool {
    let have: Vec<String> = artist_parts(candidate_artist).iter().map(|p| norm(p)).collect();
    let track = norm(candidate_track);
    artist_parts(artist).iter().map(|p| norm(p)).any(|w| {
        have.iter().any(|h| same_name(&w, h)) || (w.len() >= 4 && contains_words(&track, &w))
    })
}

/// Candidato da busca serve só se título, artista e duração baterem (e não for instrumental).
fn is_valid_candidate(candidate: &Value, title: &str, artist: &str, duration: f64) -> bool {
    if candidate.get("instrumental").and_then(Value::as_bool).unwrap_or(false) {
        return false;
    }
    let track = candidate.get("trackName").or_else(|| candidate.get("name")).and_then(Value::as_str).unwrap_or("");
    let cand_artist = candidate.get("artistName").and_then(Value::as_str).unwrap_or("");
    let cand_duration = candidate.get("duration").and_then(Value::as_f64).unwrap_or(0.0);
    let duration_ok = duration <= 0.0 || cand_duration <= 0.0 || (cand_duration - duration).abs() <= DURATION_TOLERANCE;
    title_matches(track, title) && artist_matches(cand_artist, track, artist) && duration_ok
}

/// "[01:23.45] texto" ou letra simples; `None` se não houver texto.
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

/// Escolhe o melhor candidato válido: letra sincronizada primeiro, depois duração mais próxima.
fn best_candidate(key: &str, list: &[Value], title: &str, artist: &str, duration: f64) -> Option<Lyrics> {
    let mut valid: Vec<&Value> = list.iter().filter(|c| is_valid_candidate(c, title, artist, duration)).collect();
    valid.sort_by_key(|c| {
        let synced = c.get("syncedLyrics").and_then(Value::as_str).map(|s| !s.is_empty()).unwrap_or(false);
        let diff = c
            .get("duration")
            .and_then(Value::as_f64)
            .filter(|d| *d > 0.0 && duration > 0.0)
            .map(|d| ((d - duration).abs() * 10.0) as i64)
            .unwrap_or(0);
        (!synced, diff)
    });
    valid.into_iter().find_map(|c| to_lyrics(key, c))
}

/// Uma chamada a /api/search. `Err` = falha de rede/servidor.
fn search(client: &reqwest::blocking::Client, query: &[(&str, &str)]) -> Result<Vec<Value>, ()> {
    let response = client.get("https://lrclib.net/api/search").query(query).send().map_err(|_| ())?;
    if !response.status().is_success() {
        return Err(());
    }
    let body = response.json::<Value>().map_err(|_| ())?;
    Ok(body.as_array().cloned().unwrap_or_default())
}

/// `Err` = falha de rede/servidor (tenta de novo depois); `Ok(None)` = a música não tem letra.
fn fetch(key: &str, title: &str, artist: &str, album: &str, duration: f64) -> Result<Option<Lyrics>, ()> {
    let client = reqwest::blocking::Client::builder()
        .user_agent("DynamicIsland/0.2 (Windows)")
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| ())?;
    let pairs = track_pairs(title, artist);
    if pairs.is_empty() {
        return Ok(None);
    }
    let duration_text = format!("{}", duration.round() as i64);

    // 1) Busca exata. A API pede duração; álbum só entra se souber. 404 = não achou.
    if duration > 0.0 {
        for (artist_q, title_q) in &pairs {
            let mut query = vec![
                ("track_name", title_q.as_str()),
                ("artist_name", artist_q.as_str()),
                ("duration", duration_text.as_str()),
            ];
            if !album.is_empty() {
                query.push(("album_name", album));
            }
            let response = client.get("https://lrclib.net/api/get").query(&query).send().map_err(|_| ())?;
            if response.status().is_success() {
                let body = response.json::<Value>().ok();
                // Instrumental não tem letra: para por aqui.
                if body.as_ref().and_then(|b| b.get("instrumental")).and_then(Value::as_bool) == Some(true) {
                    return Ok(None);
                }
                if let Some(found) = body.as_ref().and_then(|b| to_lyrics(key, b)) {
                    return Ok(Some(found));
                }
            } else if response.status() != reqwest::StatusCode::NOT_FOUND {
                return Err(());
            }
        }
    }

    // 2) Busca aberta por título e artista; só aceita candidato que bata com o pedido.
    for (artist_q, title_q) in &pairs {
        let list = search(&client, &[("track_name", title_q.as_str()), ("artist_name", artist_q.as_str())])?;
        if let Some(found) = best_candidate(key, &list, title_q, artist_q, duration) {
            return Ok(Some(found));
        }
    }

    // 3) Texto livre "artista título" (pega uploads com o nome no título). Mesma validação.
    for (artist_q, title_q) in &pairs {
        let query = format!("{artist_q} {title_q}");
        let list = search(&client, &[("q", query.as_str())])?;
        if let Some(found) = best_candidate(key, &list, title_q, artist_q, duration) {
            return Ok(Some(found));
        }
    }
    // Sem candidato confiável: sem letra é melhor que letra de outra música.
    Ok(None)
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
        // O SMTC costuma informar duração 0 na troca de faixa: espera a duração chegar (até ~3 s).
        let mut duration = duration;
        for _ in 0..6 {
            if duration > 0.0 || !wanted(&key) {
                break;
            }
            thread::sleep(Duration::from_millis(500));
            if let (Some(track), _) = crate::media::snapshot() {
                if track.key == key {
                    duration = track.duration;
                }
            }
        }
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cand(track: &str, artist: &str, duration: f64) -> Value {
        json!({ "trackName": track, "artistName": artist, "duration": duration, "instrumental": false, "plainLyrics": "la" })
    }

    fn pair(a: &str, t: &str) -> (String, String) {
        (a.to_string(), t.to_string())
    }

    #[test]
    fn normaliza_sem_acento_e_pontuacao() {
        assert_eq!(norm("Ação, Coração!"), "acao coracao");
        assert_eq!(norm("  Don't   Stop "), "don t stop");
    }

    #[test]
    fn remove_sufixos_de_video_e_feat() {
        assert_eq!(strip_noise("Música (Official Video)"), "Música");
        assert_eq!(strip_noise("Música [Official Audio]"), "Música");
        assert_eq!(strip_noise("Música | Clipe Oficial"), "Música");
        assert_eq!(strip_noise("Música feat. Fulano"), "Música");
        assert_eq!(strip_noise("Música (Ao Vivo) feat. Fulano"), "Música");
    }

    #[test]
    fn so_corta_sufixo_de_versao() {
        assert_eq!(drop_version_suffix("Yesterday - Remastered 2009"), "Yesterday");
        assert_eq!(drop_version_suffix("Song - Ao Vivo"), "Song");
        assert_eq!(drop_version_suffix("Artista - Música"), "Artista - Música");
    }

    #[test]
    fn limpa_nome_de_canal() {
        assert_eq!(clean_artist("ArtistaVEVO"), "Artista");
        assert_eq!(clean_artist("Artista - Topic"), "Artista");
        assert_eq!(main_part("Simone e Simaria"), "Simone");
        assert_eq!(main_part("Ana, Bia"), "Ana");
    }

    #[test]
    fn separa_artista_e_titulo_no_formato_a_b() {
        let pairs = track_pairs("Artista - Música (Official Video)", "ArtistaVEVO");
        assert_eq!(pairs[0], pair("Artista", "Música"));
        assert_eq!(pairs.len(), 2);
    }

    #[test]
    fn nao_quebra_titulo_com_hifen_de_versao() {
        let pairs = track_pairs("Yesterday - Remastered 2009", "The Beatles");
        assert!(pairs.contains(&pair("The Beatles", "Yesterday")));
        let pairs = track_pairs("Banda - Live and Let Die", "Banda");
        assert!(pairs.contains(&pair("Banda", "Live and Let Die")));
    }

    #[test]
    fn aceita_candidato_correto() {
        assert!(is_valid_candidate(&cand("Yesterday - Remastered 2009", "The Beatles", 125.0), "Yesterday", "The Beatles", 125.0));
        // Duração desconhecida no candidato: não rejeita.
        assert!(is_valid_candidate(&cand("Yesterday", "The Beatles", 0.0), "Yesterday", "The Beatles", 125.0));
        // Uploads com o nome no título (busca por q).
        assert!(is_valid_candidate(&cand("098 - YESTERDAY - THE BEATLES", "YESTERDAY", 124.0), "Yesterday", "The Beatles", 125.0));
        // Artista com "feat." e canal "- Topic".
        assert!(is_valid_candidate(&cand("Yesterday", "The Beatles - Topic", 125.0), "Yesterday", "The Beatles", 125.0));
    }

    #[test]
    fn rejeita_video_qualquer_e_outra_musica() {
        // Vlog de canal qualquer não pode virar letra de música.
        assert!(!is_valid_candidate(&cand("Yesterday Reaction", "Canal Qualquer", 600.0), "Yesterday", "The Beatles", 125.0));
        // Mesmo título, outro artista.
        assert!(!is_valid_candidate(&cand("Yesterday", "Other Band", 125.0), "Yesterday", "The Beatles", 125.0));
        // Mesmo artista, outra música.
        assert!(!is_valid_candidate(&cand("Help", "The Beatles", 125.0), "Yesterday", "The Beatles", 125.0));
        // Palavra solta contida no título ("Love" x "Love Story") com duração diferente.
        assert!(!is_valid_candidate(&cand("Love Story", "The Beatles", 240.0), "Love", "The Beatles", 125.0));
        // Mesmo título e artista, mas duração muito diferente.
        assert!(!is_valid_candidate(&cand("Yesterday", "The Beatles", 300.0), "Yesterday", "The Beatles", 125.0));
        // Artista só parecido ("Beatles Tribute Band" não é "Beatles").
        assert!(!is_valid_candidate(&cand("Yesterday", "Beatles Tribute Band", 125.0), "Yesterday", "Beatles", 125.0));
    }

    #[test]
    fn instrumental_nao_tem_letra() {
        let mut instrumental = cand("Yesterday", "The Beatles", 125.0);
        instrumental["instrumental"] = json!(true);
        assert!(!is_valid_candidate(&instrumental, "Yesterday", "The Beatles", 125.0));
    }
}
