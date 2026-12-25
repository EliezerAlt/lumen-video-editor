//! Errores tipados de ClipForge.
//!
//! `AppError` es el único tipo de error que cruza la frontera IPC. Se serializa
//! como `{ code, message }` para que el frontend pueda distinguir casos
//! concretos (por ejemplo `ffmpeg_not_installed`) sin parsear textos.

use serde::{Serialize, Serializer};

/// Alias de resultado usado en todo el backend.
pub type Result<T> = std::result::Result<T, AppError>;

/// Errores de dominio de la aplicación.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error(
        "FFmpeg no está instalado o no se encontró en el PATH. Instálalo (https://ffmpeg.org/download.html), \
         reinicia Lumen o define la variable de entorno CLIPFORGE_FFMPEG con la ruta al ejecutable."
    )]
    FfmpegNotInstalled,

    #[error(
        "FFprobe no está instalado o no se encontró en el PATH. Viene incluido con FFmpeg: instálalo, \
         reinicia Lumen o define la variable de entorno CLIPFORGE_FFPROBE con la ruta al ejecutable."
    )]
    FfprobeNotInstalled,

    /// FFmpeg arrancó pero terminó con código de salida distinto de cero.
    #[error("FFmpeg falló: {0}")]
    FfmpegFailed(String),

    /// El archivo existe pero ffprobe no devolvió metadatos utilizables.
    #[error("No se pudo leer la información del archivo: {0}")]
    InvalidMetadata(String),

    #[error("El archivo no existe o no es accesible: {0}")]
    FileNotFound(String),

    #[error("Formato no soportado: {0}")]
    UnsupportedFormat(String),

    #[error("No se encontró: {0}")]
    NotFound(String),

    /// El proyecto no cumple las invariantes del modelo (timeline vacío, tiempos fuera de rango…).
    #[error("Proyecto inválido: {0}")]
    InvalidProject(String),

    #[error("Ya hay una exportación en curso. Espera a que termine o cancélala.")]
    ExportInProgress,

    #[error("La exportación fue cancelada.")]
    ExportCancelled,

    #[error("Error de entrada/salida: {0}")]
    Io(#[from] std::io::Error),

    #[error("Error de serialización JSON: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Error interno: {0}")]
    Internal(String),
}

impl AppError {
    /// Código estable (independiente del idioma) para ramificar en el frontend.
    pub fn code(&self) -> &'static str {
        match self {
            Self::FfmpegNotInstalled | Self::FfprobeNotInstalled => "ffmpeg_not_installed",
            Self::FfmpegFailed(_) => "ffmpeg_failed",
            Self::InvalidMetadata(_) => "invalid_metadata",
            Self::FileNotFound(_) => "file_not_found",
            Self::UnsupportedFormat(_) => "unsupported_format",
            Self::NotFound(_) => "not_found",
            Self::InvalidProject(_) => "invalid_project",
            Self::ExportInProgress => "export_in_progress",
            Self::ExportCancelled => "export_cancelled",
            Self::Io(_) => "io_error",
            Self::Json(_) => "json_error",
            Self::Internal(_) => "internal_error",
        }
    }
}

/// Representación JSON del error que recibe el frontend.
#[derive(Debug, Clone, Serialize)]
pub struct ErrorPayload {
    pub code: &'static str,
    pub message: String,
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        ErrorPayload {
            code: self.code(),
            message: self.to_string(),
        }
        .serialize(serializer)
    }
}
