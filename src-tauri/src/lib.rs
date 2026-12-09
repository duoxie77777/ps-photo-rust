// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use std::fs;

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[derive(Deserialize)]
struct ExportFile {
    name: String,
    /// base64 编码的图片数据
    data: String,
}

#[derive(Serialize)]
struct ExportOutcome {
    saved: usize,
    cancelled: bool,
    failed: Vec<String>,
}

fn write_export_file(path: &std::path::Path, data: &str) -> Result<(), String> {
    let bytes = STANDARD
        .decode(data)
        .map_err(|e| format!("数据解码失败：{e}"))?;
    fs::write(path, bytes).map_err(|e| format!("写入失败：{e}"))
}

/// 导出图片：单张弹「另存为」对话框，多张弹「选择文件夹」后全部写入。
#[tauri::command]
fn save_files(files: Vec<ExportFile>) -> ExportOutcome {
    let mut outcome = ExportOutcome {
        saved: 0,
        cancelled: false,
        failed: Vec::new(),
    };

    if files.is_empty() {
        return outcome;
    }

    if files.len() == 1 {
        let f = &files[0];
        let Some(path) = rfd::FileDialog::new().set_file_name(&f.name).save_file() else {
            outcome.cancelled = true;
            return outcome;
        };
        match write_export_file(&path, &f.data) {
            Ok(_) => outcome.saved = 1,
            Err(e) => outcome.failed.push(format!("{}（{}）", f.name, e)),
        }
    } else {
        let Some(dir) = rfd::FileDialog::new().pick_folder() else {
            outcome.cancelled = true;
            return outcome;
        };
        for f in &files {
            let path = dir.join(&f.name);
            match write_export_file(&path, &f.data) {
                Ok(_) => outcome.saved += 1,
                Err(e) => outcome.failed.push(format!("{}（{}）", f.name, e)),
            }
        }
    }

    outcome
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        // 自动更新：检查 / 下载 / 静默安装（Windows 走 NSIS），配合 plugin-process 重启
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![greet, save_files])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
