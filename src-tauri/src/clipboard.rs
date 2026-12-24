//! Histórico da área de transferência (texto e imagens). Só em memória, nunca vai para disco.

use crate::hub::{self, lock};
use crate::model::ClipboardItem;
use base64::Engine;
use image::{imageops::FilterType, ImageBuffer, ImageFormat, Rgba};
use std::borrow::Cow;
use std::io::Cursor;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use windows::core::w;
use windows::Win32::System::DataExchange::{GetClipboardSequenceNumber, IsClipboardFormatAvailable, RegisterClipboardFormatW};

const POLL: Duration = Duration::from_millis(700);
const MAX_ITEMS: usize = 24;
const MAX_PREVIEW_CHARS: usize = 600;
const THUMB_WIDTH: u32 = 240;

struct Stored {
    item: ClipboardItem,
    full_text: Option<String>,
    /// (largura, altura, RGBA)
    image: Option<(usize, usize, Vec<u8>)>,
}

struct Store {
    items: Vec<Stored>,
    last_sequence: u32,
    next_id: u64,
}

static STORE: Mutex<Store> = Mutex::new(Store { items: Vec::new(), last_sequence: 0, next_id: 1 });

pub fn snapshot() -> Vec<ClipboardItem> {
    lock(&STORE).items.iter().map(|s| s.item.clone()).collect()
}

fn emit() {
    hub::emit("clipboard:list", snapshot());
}

/// Gerenciadores de senha marcam o conteúdo para não entrar em históricos.
fn is_private() -> bool {
    unsafe {
        [w!("ExcludeClipboardContentFromMonitorProcessing"), w!("Clipboard Viewer Ignore")].iter().any(|name| {
            let format = RegisterClipboardFormatW(*name);
            format != 0 && IsClipboardFormatAvailable(format).is_ok()
        })
    }
}

fn thumbnail(width: usize, height: usize, rgba: &[u8]) -> Option<String> {
    let image: ImageBuffer<Rgba<u8>, _> = ImageBuffer::from_raw(width as u32, height as u32, rgba.to_vec())?;
    let thumb = if width as u32 > THUMB_WIDTH {
        let h = (height as f64 * THUMB_WIDTH as f64 / width as f64).round().max(1.0) as u32;
        image::imageops::resize(&image, THUMB_WIDTH, h, FilterType::Triangle)
    } else {
        image
    };
    let mut png = Vec::new();
    thumb.write_to(&mut Cursor::new(&mut png), ImageFormat::Png).ok()?;
    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)))
}

fn add(stored: Stored) {
    let mut store = lock(&STORE);
    let id = store.next_id;
    store.next_id += 1;
    let mut stored = stored;
    stored.item.id = id.to_string();
    store.items.insert(0, stored);
    store.items.truncate(MAX_ITEMS);
}

fn capture(clipboard: &mut arboard::Clipboard) {
    if let Ok(image) = clipboard.get_image() {
        let (w, h) = (image.width, image.height);
        let Some(preview) = thumbnail(w, h, &image.bytes) else { return };
        if lock(&STORE).items.first().and_then(|s| s.item.preview.as_deref()) == Some(preview.as_str()) {
            return;
        }
        add(Stored {
            item: ClipboardItem {
                id: String::new(),
                kind: "image".into(),
                text: None,
                preview: Some(preview),
                width: Some(w as u32),
                height: Some(h as u32),
                created_at: hub::now_ms(),
            },
            full_text: None,
            image: Some((w, h, image.bytes.into_owned())),
        });
        emit();
        return;
    }
    let Ok(text) = clipboard.get_text() else { return };
    if text.trim().is_empty() {
        return;
    }
    lock(&STORE).items.retain(|s| s.full_text.as_deref() != Some(text.as_str()));
    add(Stored {
        item: ClipboardItem {
            id: String::new(),
            kind: "text".into(),
            text: Some(text.chars().take(MAX_PREVIEW_CHARS).collect()),
            preview: None,
            width: None,
            height: None,
            created_at: hub::now_ms(),
        },
        full_text: Some(text),
        image: None,
    });
    emit();
}

pub fn start() {
    lock(&STORE).last_sequence = unsafe { GetClipboardSequenceNumber() };
    hub::worker("clipboard", || {
        let mut clipboard = arboard::Clipboard::new().ok();
        loop {
            thread::sleep(POLL);
            if !hub::settings().module("clipboard") {
                if !lock(&STORE).items.is_empty() {
                    clear();
                }
                continue;
            }
            let sequence = unsafe { GetClipboardSequenceNumber() };
            {
                let mut store = lock(&STORE);
                if sequence == store.last_sequence {
                    continue;
                }
                store.last_sequence = sequence;
            }
            if is_private() {
                continue;
            }
            if clipboard.is_none() {
                clipboard = arboard::Clipboard::new().ok();
            }
            if let Some(cb) = clipboard.as_mut() {
                capture(cb);
            }
        }
    });
}

pub fn copy(id: &str) {
    let Ok(mut clipboard) = arboard::Clipboard::new() else { return };
    {
        let mut store = lock(&STORE);
        let Some(index) = store.items.iter().position(|s| s.item.id == id) else { return };
        let item = store.items.remove(index);
        let ok = match (&item.full_text, &item.image) {
            (Some(text), _) => clipboard.set_text(text.clone()).is_ok(),
            (_, Some((w, h, bytes))) => clipboard
                .set_image(arboard::ImageData { width: *w, height: *h, bytes: Cow::Borrowed(bytes) })
                .is_ok(),
            _ => false,
        };
        store.items.insert(0, item);
        // A própria cópia não deve virar item novo.
        if ok {
            store.last_sequence = unsafe { GetClipboardSequenceNumber() };
        }
    }
    emit();
}

pub fn remove(id: &str) {
    lock(&STORE).items.retain(|s| s.item.id != id);
    emit();
}

pub fn clear() {
    lock(&STORE).items.clear();
    emit();
}

pub fn copy_text(text: &str) {
    if let Ok(mut clipboard) = arboard::Clipboard::new() {
        let _ = clipboard.set_text(text.to_string());
    }
}
