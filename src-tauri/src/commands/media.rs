//! Comandos de Tauri relacionados con recursos, timeline y exportación.
//!
//! Todos devuelven el [`Project`] actualizado (salvo `import_media`, `export_project`,
//! `engine_status` y `cancel_export`) para que el frontend tenga una única fuente
//! de verdad tras cada operación.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::engine::{EngineStatus, ExportProgress, ExportRequest, ExportResult, ProgressCallback};
use crate::error::{AppError, Result};
use crate::models::{
    AspectRatio, ClipPatch, ExportSettingsPatch, MediaAsset, MediaKind, Project, TrackKind,
};
use crate::state::AppState;

/// Evento Tauri por el que se emite [`ExportProgress`] durante la exportación.
pub const EXPORT_PROGRESS_EVENT: &str = "export://progress";

/// Extensiones de video aceptadas por el importador.
const VIDEO_EXTENSIONS: [&str; 5] = ["mp4", "mov", "mkv", "m4v", "webm"];
/// Extensiones de audio aceptadas por el importador.
const AUDIO_EXTENSIONS: [&str; 6] = ["mp3", "wav", "m4a", "aac", "flac", "ogg"];

/// Respuesta de `import_media`.
#[derive(Debug, Clone, Serialize)]
pub struct ImportResult {
    /// Recurso importado (o el ya existente si el archivo ya estaba en el proyecto).
    pub asset: MediaAsset,
    /// Proyecto actualizado.
    pub project: Project,
    /// Aviso no fatal (por ejemplo, no se pudo generar la miniatura).
    pub thumbnail_warning: Option<String>,
}

fn is_supported_extension(extension: &str) -> bool {
    VIDEO_EXTENSIONS.contains(&extension) || AUDIO_EXTENSIONS.contains(&extension)
}

// ---------------------------------------------------------------------------
// Proyecto y motor
// ---------------------------------------------------------------------------

/// Devuelve el proyecto activo completo (recursos, pistas y ajustes de exportación).
#[tauri::command]
pub fn get_project(state: State<'_, AppState>) -> Result<Project> {
    Ok(state.snapshot())
}

/// Comprueba si FFmpeg y FFprobe están disponibles e informa de la versión.
#[tauri::command]
pub async fn engine_status(state: State<'_, AppState>) -> Result<EngineStatus> {
    Ok(state.engine().status().await)
}

// ---------------------------------------------------------------------------
// Importación de medios
// ---------------------------------------------------------------------------

/// Importa un archivo de video o audio:
///
/// 1. Valida ruta y extensión.
/// 2. Extrae duración, resolución, fps y códecs con `ffprobe`.
/// 3. Genera una miniatura JPEG en la caché de la app (solo video).
/// 4. Registra el recurso en el proyecto (sin duplicar si ya estaba importado).
#[tauri::command]
pub async fn import_media(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<ImportResult> {
    let source = PathBuf::from(&path);
    if !source.is_file() {
        return Err(AppError::FileNotFound(path));
    }
    let extension = source
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .unwrap_or_default();
    if !is_supported_extension(&extension) {
        return Err(AppError::UnsupportedFormat(format!(
            ".{extension} (admitidos: {}, {})",
            VIDEO_EXTENSIONS.join(", "),
            AUDIO_EXTENSIONS.join(", ")
        )));
    }

    // Si el archivo ya está en el proyecto, no se vuelve a analizar ni a copiar.
    if let Some(existing) = state.snapshot().find_asset_by_path(&path).cloned() {
        return Ok(ImportResult {
            asset: existing,
            project: state.snapshot(),
            thumbnail_warning: None,
        });
    }

    let engine = state.engine();
    let mut asset = engine.probe(&source).await?;
    let mut thumbnail_warning: Option<String> = None;

    // Miniatura: un fallo aquí no debe impedir la importación.
    if asset.kind == MediaKind::Video {
        let cache_dir = app.path().app_cache_dir().map_err(|error| {
            AppError::Internal(format!(
                "No se pudo resolver el directorio de caché de la aplicación: {error}"
            ))
        })?;
        let thumbnail = cache_dir
            .join("thumbnails")
            .join(format!("{}.jpg", asset.id));
        // Un poco dentro del video (máx. 1 s) para evitar el típico primer fotograma negro.
        let preferred_seek = (asset.duration * 0.1).clamp(0.0, 1.0);
        let mut used_seek = preferred_seek;
        let mut generated = engine
            .generate_thumbnail(&source, preferred_seek, &thumbnail)
            .await;
        // Si el primer intento falla (p. ej. clip muy corto), se reintenta en el segundo 0.
        if generated.is_err() && preferred_seek > 0.0 {
            used_seek = 0.0;
            generated = engine.generate_thumbnail(&source, 0.0, &thumbnail).await;
        }
        match generated {
            Ok(()) => {
                asset.thumbnail_path = Some(thumbnail.to_string_lossy().into_owned());
                asset.thumbnail_time = used_seek;
            }
            Err(error) => {
                thumbnail_warning = Some(format!(
                    "El archivo se importó, pero no se pudo generar la miniatura: {error}"
                ));
            }
        }
    }

    // Inserción con deduplicación por ruta (protege ante importaciones concurrentes).
    let asset_path = PathBuf::from(&asset.path);
    let candidate = asset.clone();
    state.mutate(|project| {
        if project
            .assets
            .iter()
            .any(|existing| Path::new(&existing.path) == asset_path.as_path())
        {
            return Ok(());
        }
        project.assets.push(candidate);
        project.touch();
        Ok(())
    })?;

    let project = state.snapshot();
    let stored = project
        .assets
        .iter()
        .find(|existing| Path::new(&existing.path) == asset_path.as_path())
        .cloned()
        .ok_or_else(|| {
            AppError::Internal("El recurso importado no aparece en el proyecto.".to_string())
        })?;

    Ok(ImportResult {
        asset: stored,
        project,
        thumbnail_warning,
    })
}

// ---------------------------------------------------------------------------
// Edición del timeline
// ---------------------------------------------------------------------------

/// Añade un recurso al timeline.
///
/// - `track_kind`: pista destino (`video`, `overlay` o `audio`); si se omite, los
///   videos van a la pista de video y los audios a la de audio.
/// - `insert_index`: posición dentro de la pista (al final si se omite).
/// - `timeline_time`: instante del timeline donde colocar el clip; en la pista de
///   superposición fija su inicio (`overlay_start`).
#[tauri::command]
pub fn add_clip_to_timeline(
    state: State<'_, AppState>,
    asset_id: String,
    track_kind: Option<TrackKind>,
    insert_index: Option<usize>,
    timeline_time: Option<f64>,
) -> Result<Project> {
    state.mutate(|project| {
        project
            .add_clip_from_asset_at(&asset_id, track_kind, insert_index, timeline_time)
            .map_err(AppError::InvalidProject)?;
        Ok(())
    })?;
    Ok(state.snapshot())
}

/// Aplica cambios parciales a un clip: recorte, velocidad, volumen, silencio o nombre.
#[tauri::command]
pub fn update_clip(
    state: State<'_, AppState>,
    clip_id: String,
    patch: ClipPatch,
) -> Result<Project> {
    state.mutate(|project| {
        project
            .update_clip(&clip_id, patch)
            .map_err(AppError::InvalidProject)?;
        Ok(())
    })?;
    Ok(state.snapshot())
}

/// Elimina un clip del timeline.
#[tauri::command]
pub fn remove_clip(state: State<'_, AppState>, clip_id: String) -> Result<Project> {
    state.mutate(|project| {
        project
            .remove_clip(&clip_id)
            .map_err(AppError::InvalidProject)?;
        Ok(())
    })?;
    Ok(state.snapshot())
}

/// Divide un clip en el instante `timeline_time` (segundos absolutos del timeline).
#[tauri::command]
pub fn split_clip(
    state: State<'_, AppState>,
    clip_id: String,
    timeline_time: f64,
) -> Result<Project> {
    state.mutate(|project| {
        project
            .split_clip(&clip_id, timeline_time)
            .map_err(AppError::InvalidProject)?;
        Ok(())
    })?;
    Ok(state.snapshot())
}

/// Duplica un clip justo después de sí mismo (con sus efectos y ajustes).
#[tauri::command]
pub fn duplicate_clip(state: State<'_, AppState>, clip_id: String) -> Result<Project> {
    state.mutate(|project| {
        project
            .duplicate_clip(&clip_id)
            .map_err(AppError::InvalidProject)?;
        Ok(())
    })?;
    Ok(state.snapshot())
}

/// Reordena un clip dentro de su pista o lo mueve a otra (`target_kind`).
///
/// `target_index` es el índice deseado en la lista original de la pista destino
/// (ver [`Project::move_clip`]).
#[tauri::command]
pub fn move_clip(
    state: State<'_, AppState>,
    clip_id: String,
    target_index: usize,
    target_kind: Option<TrackKind>,
) -> Result<Project> {
    state.mutate(|project| {
        project
            .move_clip(&clip_id, target_index, target_kind)
            .map_err(AppError::InvalidProject)?;
        Ok(())
    })?;
    Ok(state.snapshot())
}

/// Quita un recurso del panel de medios y todos los clips que lo usan.
#[tauri::command]
pub fn remove_asset(state: State<'_, AppState>, asset_id: String) -> Result<Project> {
    state.mutate(|project| {
        project
            .remove_asset(&asset_id)
            .map_err(AppError::InvalidProject)?;
        Ok(())
    })?;
    Ok(state.snapshot())
}

// ---------------------------------------------------------------------------
// Ajustes de exportación
// ---------------------------------------------------------------------------

/// Cambia la relación de aspecto del proyecto (16:9 ↔ 9:16). Afecta a la vista previa y a la exportación.
#[tauri::command]
pub fn set_aspect_ratio(state: State<'_, AppState>, aspect: AspectRatio) -> Result<Project> {
    state.mutate(|project| {
        project.set_aspect_ratio(aspect);
        Ok(())
    })?;
    Ok(state.snapshot())
}

/// Actualiza fps, CRF, preset y/o relación de aspecto de la exportación.
#[tauri::command]
pub fn update_export_settings(
    state: State<'_, AppState>,
    patch: ExportSettingsPatch,
) -> Result<Project> {
    state.mutate(|project| {
        project
            .apply_export_patch(patch)
            .map_err(AppError::InvalidProject)?;
        Ok(())
    })?;
    Ok(state.snapshot())
}

// ---------------------------------------------------------------------------
// Exportación
// ---------------------------------------------------------------------------

/// Exporta la pista de video al formato/calidad elegidos en `project.export`.
///
/// La promesa se resuelve cuando termina la exportación. Mientras tanto, el motor
/// emite eventos `export://progress` con [`ExportProgress`] (porcentaje real leído
/// de FFmpeg). Puede cancelarse llamando a `cancel_export`.
#[tauri::command]
pub async fn export_project(
    app: AppHandle,
    state: State<'_, AppState>,
    output_path: String,
) -> Result<ExportResult> {
    let project = state.snapshot();
    if project
        .track_for_kind(TrackKind::Video)
        .map(|index| project.tracks[index].clips.is_empty())
        .unwrap_or(true)
    {
        return Err(AppError::InvalidProject(
            "Agrega al menos un clip a la pista de video antes de exportar.".to_string(),
        ));
    }
    project.validate().map_err(AppError::InvalidProject)?;

    // Reserva exclusiva con guardia RAII: garantiza liberar la reserva incluso ante pánicos.
    let export_guard = state.begin_export_guard()?;
    let cancel = export_guard.cancel_flag();
    let engine = state.engine();

    let emitter = app.clone();
    let progress: ProgressCallback = Arc::new(move |update: ExportProgress| {
        if let Err(error) = emitter.emit(EXPORT_PROGRESS_EVENT, &update) {
            eprintln!("[clipforge] no se pudo emitir el progreso de exportación: {error}");
        }
    });

    let request = ExportRequest {
        project: project.clone(),
        output_path: PathBuf::from(output_path),
        progress,
        cancel,
        mix_timeline_audio: project.export.mix_timeline_audio,
    };

    engine.export(request).await
}

/// Solicita cancelar la exportación en curso (FFmpeg se detiene y se limpian los temporales).
#[tauri::command]
pub fn cancel_export(state: State<'_, AppState>) -> Result<()> {
    state.request_cancel()
}
