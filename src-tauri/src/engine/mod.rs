//! Motor multimedia: contrato [`VideoEngine`] e implementación con FFmpeg/FFprobe.
//!
//! El resto de la aplicación solo depende del trait, nunca de FFmpeg directamente.
//! Para migrar en el futuro a bindings nativos (`ffmpeg-next`) o a una pipeline GPU
//! (`wgpu`) basta con crear otra implementación de [`VideoEngine`] e inyectarla en
//! [`crate::state::AppState::new`].

pub mod ffmpeg;

use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};

use crate::error::Result;
use crate::models::{MediaAsset, Project};

/// Estado de disponibilidad de los binarios del motor.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineStatus {
    pub ffmpeg_available: bool,
    pub ffprobe_available: bool,
    /// Primera línea de `ffmpeg -version` (p. ej. `ffmpeg version 7.1 ...`).
    pub ffmpeg_version: Option<String>,
    /// Mensaje accionable para el usuario si algo falta.
    pub message: Option<String>,
}

impl EngineStatus {
    /// `true` si el motor puede analizar y exportar.
    pub fn is_ready(&self) -> bool {
        self.ffmpeg_available && self.ffprobe_available
    }
}

/// Etapa actual de una exportación.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExportStage {
    Preparing,
    Rendering,
    Concatenating,
    Done,
}

/// Evento de progreso emitido al frontend (`export://progress`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportProgress {
    pub stage: ExportStage,
    /// Porcentaje global 0–100.
    pub percent: f64,
    /// Índice (0-based) del clip que se está renderizando.
    pub clip_index: usize,
    /// Total de clips de la pista de video.
    pub clip_count: usize,
    pub message: String,
}

/// Resultado de una exportación completada.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportResult {
    pub output_path: String,
    /// Tiempo real que tardó la exportación (segundos).
    pub duration_secs: f64,
    /// Duración del video exportado (segundos de timeline).
    pub timeline_duration: f64,
    pub file_size: u64,
    pub width: u32,
    pub height: u32,
}

/// Callback de progreso invocado desde el hilo del motor.
pub type ProgressCallback = Arc<dyn Fn(ExportProgress) + Send + Sync>;

/// Todo lo que el motor necesita para exportar un proyecto.
pub struct ExportRequest {
    /// Instantánea inmutable del proyecto a exportar.
    pub project: Project,
    /// Ruta del MP4 de salida.
    pub output_path: PathBuf,
    /// Callback de progreso (el comando de Tauri lo conecta con `app.emit`).
    pub progress: ProgressCallback,
    /// Flag cooperativo de cancelación.
    pub cancel: Arc<AtomicBool>,
    /// Si se debe mezclar la pista de audio del timeline con el audio de los clips.
    pub mix_timeline_audio: bool,
}

/// Contrato del motor multimedia.
///
/// Se usa `#[async_trait]` para que el trait siga siendo compatible con `dyn`
/// y pueda guardarse como `Arc<dyn VideoEngine>` en el estado de la aplicación.
#[async_trait]
pub trait VideoEngine: Send + Sync {
    /// Nombre corto de la implementación (diagnóstico).
    fn name(&self) -> &'static str;

    /// Comprueba que los binarios necesarios existen y responde.
    async fn status(&self) -> EngineStatus;

    /// Analiza un archivo y devuelve un [`MediaAsset`] con id nuevo y sin miniatura.
    async fn probe(&self, path: &Path) -> Result<MediaAsset>;

    /// Genera una miniatura JPEG del instante `at_secs` del archivo `source`.
    async fn generate_thumbnail(&self, source: &Path, at_secs: f64, output: &Path) -> Result<()>;

    /// Exporta el proyecto al formato elegido (MP4/MOV/MKV) informando del progreso real y respetando la cancelación.
    async fn export(&self, request: ExportRequest) -> Result<ExportResult>;
}
