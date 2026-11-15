//! Loading and saving the bridge's config file.
//!
//! The file has its own small model so its layout does not change when the wire types do.

use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use trainer_core::config::{HubConfig, RememberedDevice};
use trainer_core::wire::{Metric, Sources};

const FILE_NAME: &str = "bridge.toml";
const APP_NAME: &str = "cycling-game";

const METRICS: [(Metric, &str); 5] = [
    (Metric::Power, "power"),
    (Metric::Cadence, "cadence"),
    (Metric::HeartRate, "heartRate"),
    (Metric::Speed, "speed"),
    (Metric::Control, "control"),
];

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct FileModel {
    /// Device id per metric, for the metrics the user pinned to a device.
    sources: BTreeMap<String, String>,
    /// Bluetooth devices to reconnect to at start.
    devices: Vec<RememberedDevice>,
}

/// The per-user config location, e.g. `~/Library/Application Support/cycling-game/bridge.toml`.
pub fn default_path() -> PathBuf {
    match directories::ProjectDirs::from("", "", APP_NAME) {
        Some(dirs) => dirs.config_dir().join(FILE_NAME),
        None => PathBuf::from(APP_NAME).join(FILE_NAME),
    }
}

/// Reads the config. A missing or unreadable file gives the default, so the bridge always starts.
pub fn load(path: &Path) -> HubConfig {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return HubConfig::default(),
        Err(error) => {
            tracing::warn!(path = %path.display(), %error, "cannot read the config file, starting empty");
            return HubConfig::default();
        }
    };
    let model: FileModel = match toml::from_str(&text) {
        Ok(model) => model,
        Err(error) => {
            tracing::warn!(path = %path.display(), %error, "the config file is not valid, starting empty");
            return HubConfig::default();
        }
    };
    let mut source_overrides = Sources::default();
    for (metric, key) in METRICS {
        source_overrides.set(metric, model.sources.get(key).cloned());
    }
    HubConfig { simulator_mode: false, remembered: model.devices, source_overrides }
}

/// Writes the config, creating the folder if needed. The file is replaced in one step.
pub fn save(path: &Path, config: &HubConfig) -> io::Result<()> {
    let model = FileModel {
        sources: METRICS
            .iter()
            .filter_map(|(metric, key)| Some(((*key).to_owned(), config.source_overrides.get(*metric)?.to_owned())))
            .collect(),
        devices: config.remembered.clone(),
    };
    let text = toml::to_string_pretty(&model).map_err(io::Error::other)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let temporary = path.with_extension("toml.tmp");
    std::fs::write(&temporary, text)?;
    std::fs::rename(&temporary, path)
}
