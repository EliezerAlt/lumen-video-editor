//! ClipForge — núcleo de la aplicación de escritorio.
//!
//! Arquitectura en capas:
//! - [`models`]: modelo de dominio serializable (proyecto, pistas, clips, recursos).
//! - [`engine`]: trait [`engine::VideoEngine`] + implementación FFmpeg/FFprobe.
//! - [`state`]: estado concurrente compartido entre comandos.
//! - [`commands`]: superficie IPC que consume el frontend.
//! - [`error`]: errores tipados que cruzan la frontera IPC como `{ code, message }`.

pub mod commands;
pub mod engine;
pub mod error;
pub mod models;
pub mod state;

use std::path::PathBuf;
use std::sync::Arc;

use engine::ffmpeg::FfmpegEngine;
use engine::VideoEngine;
use state::AppState;
use tauri::Manager;

/// Arranca la aplicación Tauri.
///
/// El motor se inyecta aquí: para migrar a `ffmpeg-next`, `wgpu` u otro backend
/// basta con construir otra implementación de [`VideoEngine`] y pasarla a
/// [`AppState::new`], sin tocar comandos ni frontend.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Actualizador integrado: descarga el instalador firmado, lo ejecuta en
        // silencio y la app se reinicia con la nueva versión (sin .exe manual).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            // En producción, FFmpeg/FFprobe viajan dentro del instalador y se
            // resuelven desde el directorio de recursos; en desarrollo o si no
            // existen, se usan las variables de entorno / PATH.
            let resource_dir = app
                .path()
                .resource_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let engine: Arc<dyn VideoEngine> =
                Arc::new(FfmpegEngine::with_bundled_dir(&resource_dir));
            app.manage(AppState::new(engine));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::media::get_project,
            commands::media::engine_status,
            commands::media::import_media,
            commands::media::add_clip_to_timeline,
            commands::media::update_clip,
            commands::media::remove_clip,
            commands::media::split_clip,
            commands::media::duplicate_clip,
            commands::media::move_clip,
            commands::media::remove_asset,
            commands::media::set_aspect_ratio,
            commands::media::update_export_settings,
            commands::media::export_project,
            commands::media::cancel_export,
            commands::project::save_project,
            commands::project::open_project,
            commands::project::new_project,
            commands::system::open_external_url,
        ])
        .run(tauri::generate_context!());

    if let Err(error) = result {
        eprintln!("[clipforge] error fatal al iniciar la aplicación: {error}");
        std::process::exit(1);
    }
}
