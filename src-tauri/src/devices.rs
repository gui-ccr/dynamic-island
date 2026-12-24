//! Aparelhos Bluetooth pareados (fones, headsets): conectado e bateria.
//!
//! Em fones clássicos a bateria fica num nó filho (ex.: "Hands-Free AG", classe System) com o
//! mesmo endereço do aparelho; por isso há duas consultas.

use crate::hub::{self, lock};
use crate::model::DeviceInfo;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use windows::core::{Interface, HSTRING};
use windows::Devices::Enumeration::Pnp::{PnpObject, PnpObjectType};
use windows_collections::{IIterable, IMapView};
use windows::Foundation::IPropertyValue;
use windows::core::IInspectable;

const POLL: Duration = Duration::from_secs(15);
const BLUETOOTH_CLASS: &str = "{e0cbf06c-cd8b-4647-bb8a-263b43f0f974}";
const SYSTEM_CLASS: &str = "{4d36e97d-e325-11ce-bfc1-08002be10318}";
const KEY_NAME: &str = "System.ItemNameDisplay";
const KEY_CONNECTED: &str = "{83DA6326-97A6-4088-9453-A1923F573B29} 15";
const KEY_BATTERY: &str = "{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2";

static DEVICES: Mutex<Vec<DeviceInfo>> = Mutex::new(Vec::new());

pub fn snapshot() -> Vec<DeviceInfo> {
    lock(&DEVICES).clone()
}

fn prop(props: &IMapView<HSTRING, IInspectable>, key: &str) -> Option<IPropertyValue> {
    let key = HSTRING::from(key);
    if !props.HasKey(&key).ok()? {
        return None;
    }
    props.Lookup(&key).ok()?.cast::<IPropertyValue>().ok()
}

fn query(class: &str, keys: &[&str]) -> windows::core::Result<Vec<(String, IMapView<HSTRING, IInspectable>)>> {
    let wanted: IIterable<HSTRING> = keys.iter().map(|k| HSTRING::from(*k)).collect::<Vec<_>>().into();
    let aqs = HSTRING::from(format!("System.Devices.ClassGuid:=\"{class}\""));
    let found = PnpObject::FindAllAsyncAqsFilter(PnpObjectType::Device, &wanted, &aqs)?.get()?;
    let mut out = Vec::new();
    for object in found {
        out.push((object.Id()?.to_string(), object.Properties()?));
    }
    Ok(out)
}

fn scan() -> windows::core::Result<Vec<DeviceInfo>> {
    let devices = query(BLUETOOTH_CLASS, &[KEY_NAME, KEY_CONNECTED])?;
    let mut battery_nodes: Option<Vec<(String, IMapView<HSTRING, IInspectable>)>> = None;
    let mut out = Vec::new();

    for (id, props) in devices {
        let upper = id.to_uppercase();
        // Só os aparelhos de verdade (DEV_<endereço>), não os serviços e perfis internos.
        let Some(rest) = upper.strip_prefix("BTHENUM\\DEV_").or_else(|| upper.strip_prefix("BTHLE\\DEV_")) else { continue };
        let address: String = rest.chars().take(12).collect();
        let name = prop(&props, KEY_NAME).and_then(|v| v.GetString().ok()).map(|s| s.to_string()).unwrap_or_default();
        if name.is_empty() {
            continue;
        }
        let connected = prop(&props, KEY_CONNECTED).and_then(|v| v.GetBoolean().ok()).unwrap_or(false);

        let mut battery = None;
        if connected {
            let nodes = battery_nodes.get_or_insert_with(|| query(SYSTEM_CLASS, &[KEY_BATTERY]).unwrap_or_default());
            battery = nodes
                .iter()
                .filter(|(node_id, _)| node_id.to_uppercase().starts_with("BTH") && node_id.to_uppercase().contains(&address))
                .find_map(|(_, p)| prop(p, KEY_BATTERY).and_then(|v| v.GetUInt8().ok()));
        }
        out.push(DeviceInfo { id, name, connected, battery });
    }
    out.sort_by(|a, b| b.connected.cmp(&a.connected).then(a.name.cmp(&b.name)));
    Ok(out)
}

pub fn start() {
    hub::worker("devices", || {
        crate::winrt_init();
        loop {
            if hub::settings().module("devices") {
                match scan() {
                    Ok(devices) => {
                        let changed = {
                            let mut current = lock(&DEVICES);
                            let changed = *current != devices;
                            *current = devices.clone();
                            changed
                        };
                        if changed {
                            hub::emit("devices:list", devices);
                        }
                    }
                    Err(error) => eprintln!("[dispositivos] {error}"),
                }
            } else if !lock(&DEVICES).is_empty() {
                lock(&DEVICES).clear();
                hub::emit("devices:list", Vec::<DeviceInfo>::new());
            }
            thread::sleep(POLL);
        }
    });
}
