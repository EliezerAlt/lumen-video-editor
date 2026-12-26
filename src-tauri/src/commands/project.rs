//! Comandos de persistencia del proyecto (`.clipforge`).
//!
//! El archivo de proyecto es simplemente el JSON de [`Project`] serializado con
//! `serde_json`, lo que facilita inspeccionarlo, versionarlo y migrarlo.

use std::path::PathBuf;

use tauri::State;

use crate::error::{AppError, Result};
use crate::models::{Project, PROJECT_SCHEMA_VERSION};
use crate::state::AppState;

/// Extensión canónica de los archivos de proyecto.
pub const PROJECT_EXTENSION: &str = "clipforge";

/// Guarda el proyecto activo en `path` (añade la extensión `.clipforge` si falta).
/// Devuelve la ruta final escrita.
#[tauri::command]
pub async fn save_project(state: State<'_, AppState>, path: String) -> Result<String> {
    let mut project = state.snapshot();
    project.touch();
    project.validate().map_err(AppError::InvalidProject)?;

    let mut target = PathBuf::from(&path);
    let has_extension = target
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case(PROJECT_EXTENSION))
        .unwrap_or(false);
    if !has_extension {
        target.set_extension(PROJECT_EXTENSION);
    }
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            tokio::fs::create_dir_all(parent).await?;
        }
    }

    let json = serde_json::to_string_pretty(&project)?;
    tokio::fs::write(&target, json).await?;
    Ok(target.to_string_lossy().into_owned())
}

/// Abre un archivo `.clipforge`, lo valida, recalcula el timeline y lo convierte en el proyecto activo.
#[tauri::command]
pub async fn open_project(state: State<'_, AppState>, path: String) -> Result<Project> {
    let raw = tokio::fs::read_to_string(&path).await.map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            AppError::FileNotFound(path.clone())
        } else {
            AppError::Io(error)
        }
    })?;

    let mut project: Project = serde_json::from_str(&raw).map_err(|error| {
        AppError::InvalidProject(format!(
            "El archivo no es un proyecto ClipForge válido: {error}"
        ))
    })?;

    if project.schema_version > PROJECT_SCHEMA_VERSION {
        return Err(AppError::InvalidProject(format!(
            "El proyecto usa el esquema v{} y esta versión de ClipForge solo admite hasta v{PROJECT_SCHEMA_VERSION}.",
            project.schema_version
        )));
    }

    // El orden de los clips manda: se recalculan las posiciones antes de validar.
    // Los proyectos de versiones anteriores no tenían pista de superposición.
    project.ensure_overlay_track();
    project.recompute_timeline();
    project.validate().map_err(AppError::InvalidProject)?;

    state.replace_project(project.clone())?;
    Ok(project)
}

/// Descarta el proyecto actual y crea uno nuevo vacío.
#[tauri::command]
pub fn new_project(state: State<'_, AppState>) -> Result<Project> {
    let project = Project::new("Proyecto sin título");
    state.replace_project(project.clone())?;
    Ok(project)
}
