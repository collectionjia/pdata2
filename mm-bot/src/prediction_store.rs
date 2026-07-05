use std::path::PathBuf;

use crate::monitor::PredictionRecord;

const MAX_ENTRIES: usize = 300;

pub fn history_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join(".run")
        .join("prediction_history.json")
}

pub fn load() -> Vec<PredictionRecord> {
    let path = history_path();
    if !path.exists() {
        return Vec::new();
    }
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub fn save(records: &[PredictionRecord]) {
    let path = history_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let trimmed: Vec<_> = records.iter().take(MAX_ENTRIES).cloned().collect();
    if let Ok(json) = serde_json::to_string_pretty(&trimmed) {
        let _ = std::fs::write(path, json);
    }
}
