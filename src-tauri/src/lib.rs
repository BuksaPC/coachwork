//! Desktop shell for Coachwork. The whole editor is the web app; Rust only adds what a browser can't do well:
//! finding BeamNG's mods folder and writing an unpacked mod into it.
use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(serde::Deserialize)]
struct ModFile {
    /// Path inside the mod, e.g. "vehicles/cw_coupe/cw_coupe.jbeam"
    path: String,
    /// Text files (jbeam, dae, json) travel as strings; small binaries (PNG previews) as byte arrays.
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    bytes: Option<Vec<u8>>,
}

/// Candidate BeamNG "mods" folders on this machine, most likely first. Only folders that exist are returned.
#[tauri::command]
fn beamng_mods_dirs() -> Vec<String> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(local) = dirs::data_local_dir() {
        // Windows: %LOCALAPPDATA%\BeamNG.drive ; Linux native build: ~/.local/share/BeamNG.drive
        roots.push(local.join("BeamNG.drive"));
        roots.push(local.join("BeamNG").join("BeamNG.drive"));
    }
    if let Some(home) = dirs::home_dir() {
        // Linux via Steam Proton (app id 284160)
        for steam in [".steam/steam", ".local/share/Steam", ".var/app/com.valvesoftware.Steam/.local/share/Steam"] {
            let user = home
                .join(steam)
                .join("steamapps/compatdata/284160/pfx/drive_c/users/steamuser/AppData/Local");
            roots.push(user.join("BeamNG.drive"));
            roots.push(user.join("BeamNG").join("BeamNG.drive"));
        }
    }
    let mut out = Vec::new();
    for root in roots {
        let Ok(entries) = fs::read_dir(&root) else { continue };
        // User folders are versioned (e.g. 0.36/mods) or "current/mods"; newest first.
        let mut versions: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.join("mods").is_dir())
            .collect();
        versions.sort();
        versions.reverse();
        for v in versions {
            out.push(v.join("mods").to_string_lossy().into_owned());
        }
        if root.join("mods").is_dir() {
            out.push(root.join("mods").to_string_lossy().into_owned());
        }
    }
    out
}

/// Opens a native folder picker.
#[tauri::command]
async fn pick_folder(start: Option<String>) -> Option<String> {
    let mut dialog = rfd::AsyncFileDialog::new().set_title("Choose BeamNG's mods folder");
    if let Some(start) = start {
        dialog = dialog.set_directory(start);
    }
    dialog.pick_folder().await.map(|f| f.path().to_string_lossy().into_owned())
}

fn safe_join(base: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel = Path::new(rel);
    if rel.is_absolute() || rel.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(format!("Refusing unsafe path {}", rel.display()));
    }
    Ok(base.join(rel))
}

/// Writes the unpacked mod to <mods>/unpacked/<mod_name>/..., replacing that mod folder only. Returns the folder.
#[tauri::command]
fn write_mod(mods_dir: String, mod_name: String, files: Vec<ModFile>) -> Result<String, String> {
    let mods = PathBuf::from(&mods_dir);
    if !mods.is_dir() {
        return Err(format!("{} is not a folder", mods.display()));
    }
    if mod_name.is_empty() || !mod_name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Err("Mod name may only contain letters, digits, _ and -".into());
    }
    let target = mods.join("unpacked").join(&mod_name);
    if target.exists() {
        fs::remove_dir_all(&target).map_err(|e| e.to_string())?;
    }
    for file in files {
        let path = safe_join(&target, &file.path)?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        match (&file.text, &file.bytes) {
            (Some(text), _) => fs::write(&path, text.as_bytes()),
            (None, Some(bytes)) => fs::write(&path, bytes),
            (None, None) => fs::write(&path, b""),
        }
        .map_err(|e| e.to_string())?;
    }
    Ok(target.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![beamng_mods_dirs, pick_folder, write_mod])
        .run(tauri::generate_context!())
        .expect("error while running Coachwork");
}
