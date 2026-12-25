//! Estado concurrente compartido entre comandos de Tauri.
//!
//! - El proyecto activo vive tras un `RwLock`: las lecturas son concurrentes y
//!   las mutaciones se aplican de forma **transaccional** (se trabaja sobre una
//!   copia y solo se confirma si la operación tiene éxito).
//! - El control de exportación usa un `Mutex` pequeño con un flag de cancelación
//!   (`AtomicBool`) que el motor consulta mientras FFmpeg se ejecuta.
//!
//! Los locks estándar se recuperan aunque estén "envenenados" (poisoned): como
//! las mutaciones solo se confirman al final, el estado sigue siendo consistente.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};

use crate::engine::VideoEngine;
use crate::error::{AppError, Result};
use crate::models::Project;

/// Control de la exportación en curso.
struct ExportControl {
    cancel: Arc<AtomicBool>,
    running: bool,
}

/// Estado global gestionado por Tauri (`app.manage(AppState::new(...))`).
pub struct AppState {
    project: RwLock<Project>,
    export: Mutex<ExportControl>,
    engine: Arc<dyn VideoEngine>,
}

impl AppState {
    /// Crea el estado con un proyecto vacío y el motor multimedia indicado.
    pub fn new(engine: Arc<dyn VideoEngine>) -> Self {
        Self {
            project: RwLock::new(Project::default()),
            export: Mutex::new(ExportControl {
                cancel: Arc::new(AtomicBool::new(false)),
                running: false,
            }),
            engine,
        }
    }

    /// Referencia clonada al motor multimedia (trait object).
    pub fn engine(&self) -> Arc<dyn VideoEngine> {
        Arc::clone(&self.engine)
    }

    /// Copia consistente del proyecto actual.
    pub fn snapshot(&self) -> Project {
        let guard = self
            .project
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.clone()
    }

    /// Aplica una mutación al proyecto de forma transaccional.
    ///
    /// Si `mutate` devuelve `Err`, el proyecto queda intacto. Si entra en pánico,
    /// el lock se envenena pero la copia de trabajo se descarta, de modo que el
    /// estado confirmado sigue siendo válido.
    pub fn mutate<T>(&self, mutate: impl FnOnce(&mut Project) -> Result<T>) -> Result<T> {
        let mut guard = self
            .project
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let mut candidate = guard.clone();
        let output = mutate(&mut candidate)?;
        *guard = candidate;
        Ok(output)
    }

    /// Reemplaza el proyecto completo (abrir proyecto, crear nuevo).
    pub fn replace_project(&self, project: Project) -> Result<()> {
        let export = self
            .export
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if export.running {
            return Err(AppError::ExportInProgress);
        }
        let mut guard = self
            .project
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = project;
        Ok(())
    }

    /// Reserva la exportación en curso y devuelve su flag de cancelación.
    pub fn begin_export(&self) -> Result<Arc<AtomicBool>> {
        let mut export = self
            .export
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if export.running {
            return Err(AppError::ExportInProgress);
        }
        export.running = true;
        export.cancel = Arc::new(AtomicBool::new(false));
        Ok(Arc::clone(&export.cancel))
    }

    /// Reserva la exportación en curso y devuelve un guardia RAII que libera la
    /// reserva automáticamente al soltarse (incluso ante pánicos o cancelación del futuro).
    pub fn begin_export_guard(&self) -> Result<ExportGuard<'_>> {
        let cancel = self.begin_export()?;
        Ok(ExportGuard {
            state: self,
            cancel,
        })
    }

    /// Libera la reserva de exportación (siempre debe llamarse tras `begin_export`).
    pub fn finish_export(&self) {
        let mut export = self
            .export
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        export.running = false;
        export.cancel.store(false, Ordering::SeqCst);
    }

    /// Solicita cancelar la exportación en curso.
    pub fn request_cancel(&self) -> Result<()> {
        let export = self
            .export
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if !export.running {
            return Err(AppError::NotFound(
                "No hay ninguna exportación en curso.".to_string(),
            ));
        }
        export.cancel.store(true, Ordering::SeqCst);
        Ok(())
    }

    /// `true` si hay una exportación en curso.
    pub fn is_exporting(&self) -> bool {
        self.export
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .running
    }
}

/// Guardia RAII para la reserva de exportación.
///
/// Garantiza que [`AppState::finish_export`] se ejecute siempre aunque la tarea
/// de exportación entre en pánico o sea cancelada/descartada antes de terminar.
pub struct ExportGuard<'a> {
    state: &'a AppState,
    cancel: Arc<AtomicBool>,
}

impl ExportGuard<'_> {
    /// Clona el flag cooperativo de cancelación asociado a esta exportación.
    pub fn cancel_flag(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.cancel)
    }
}

impl Drop for ExportGuard<'_> {
    fn drop(&mut self) {
        self.state.finish_export();
    }
}
