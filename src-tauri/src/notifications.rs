//! Notificações do Windows (WhatsApp, Discord e outros) pelo UserNotificationListener.

use crate::hub::{self, lock};
use crate::model::NotificationItem;
use base64::Engine;
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use windows::core::Interface;
use windows::Foundation::Size;
use windows::UI::Notifications::Management::{UserNotificationListener, UserNotificationListenerAccessStatus};
use windows::UI::Notifications::{KnownNotificationBindings, NotificationKinds, UserNotification};

const POLL: Duration = Duration::from_millis(1000);
const MAX_ITEMS: usize = 40;
const EPOCH_DIFF: i64 = 116_444_736_000_000_000;

static ITEMS: Mutex<Vec<NotificationItem>> = Mutex::new(Vec::new());

pub fn snapshot() -> Vec<NotificationItem> {
    lock(&ITEMS).clone()
}

pub fn clear() {
    lock(&ITEMS).clear();
    hub::emit("notifications:list", Vec::<NotificationItem>::new());
}

fn kind_of(app: &str, app_id: &str) -> &'static str {
    let name = format!("{app} {app_id}").to_lowercase();
    if name.contains("whatsapp") {
        "whatsapp"
    } else if name.contains("discord") {
        "discord"
    } else if name.contains("claude") {
        "claude"
    } else {
        "other"
    }
}

fn read(n: &UserNotification, icons: &mut HashMap<String, Option<String>>) -> windows::core::Result<NotificationItem> {
    let info = n.AppInfo()?;
    let display = info.DisplayInfo()?;
    let app = display.DisplayName()?.to_string();
    let app_id = info.AppUserModelId()?.to_string();

    let mut texts = Vec::new();
    if let Ok(binding) = n.Notification()?.Visual()?.GetBinding(&KnownNotificationBindings::ToastGeneric()?) {
        for element in binding.GetTextElements()? {
            texts.push(element.Text()?.to_string());
        }
    }
    let title = texts.first().cloned().unwrap_or_default();
    let body = texts.iter().skip(1).cloned().collect::<Vec<_>>().join("\n");

    let ticks = n.CreationTime()?.UniversalTime;
    let time = if ticks > EPOCH_DIFF { (ticks - EPOCH_DIFF) / 10_000 } else { hub::now_ms() };

    let icon = icons
        .entry(app_id.clone())
        .or_insert_with(|| {
            let logo = display.GetLogo(Size { Width: 64.0, Height: 64.0 }).ok()?;
            let (mime, bytes) = crate::media::read_stream(&logo.cast().ok()?).ok()?;
            Some(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
        })
        .clone();

    Ok(NotificationItem {
        id: n.Id()?.to_string(),
        kind: kind_of(&app, &app_id).into(),
        app,
        app_id,
        title,
        body,
        time,
        icon,
    })
}

pub fn start() {
    thread::spawn(|| {
        crate::winrt_init();
        let mut seen: HashSet<u32> = HashSet::new();
        let mut icons: HashMap<String, Option<String>> = HashMap::new();
        let mut first_pass = true;
        let mut listener: Option<UserNotificationListener> = None;

        loop {
            thread::sleep(POLL);
            if !hub::settings().module("notifications") {
                if !lock(&ITEMS).is_empty() {
                    clear();
                }
                continue;
            }
            if listener.is_none() {
                listener = (|| -> windows::core::Result<UserNotificationListener> {
                    let l = UserNotificationListener::Current()?;
                    let access = l.RequestAccessAsync()?.get()?;
                    if access != UserNotificationListenerAccessStatus::Allowed {
                        return Err(windows::core::Error::from_hresult(windows::core::HRESULT(0x80070005u32 as i32)));
                    }
                    Ok(l)
                })()
                .map_err(|e| eprintln!("[notificações] sem acesso: {e}"))
                .ok();
                if listener.is_none() {
                    thread::sleep(Duration::from_secs(30));
                    continue;
                }
            }
            let Some(l) = listener.as_ref() else { continue };
            let Ok(list) = l.GetNotificationsAsync(NotificationKinds::Toast).and_then(|op| op.get()) else { continue };

            let mut fresh = Vec::new();
            for n in list {
                let Ok(id) = n.Id() else { continue };
                if !seen.insert(id) {
                    continue;
                }
                match read(&n, &mut icons) {
                    Ok(item) => fresh.push(item),
                    Err(error) => eprintln!("[notificações] {error}"),
                }
            }
            if fresh.is_empty() {
                first_pass = false;
                continue;
            }

            let list = {
                let mut items = lock(&ITEMS);
                for item in &fresh {
                    items.retain(|n| n.id != item.id);
                    items.push(item.clone());
                }
                items.sort_by(|a, b| b.time.cmp(&a.time));
                items.truncate(MAX_ITEMS);
                items.clone()
            };
            hub::emit("notifications:list", list);
            if !first_pass {
                for item in fresh {
                    hub::emit("notifications:new", item);
                }
            }
            first_pass = false;
        }
    });
}
