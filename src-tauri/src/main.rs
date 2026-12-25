//! Binario de escritorio de ClipForge.
//!
//! En release se oculta la consola auxiliar en Windows; toda la lógica vive en
//! la librería `clipforge_lib` (reutilizable desde móvil en el futuro).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    clipforge_lib::run();
}
