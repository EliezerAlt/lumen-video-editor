//! Comandos del sistema operativo (abrir URLs externas, etc.).

use std::process::Command;

/// Valida que la URL sea `http(s)` y no contenga caracteres que puedan
/// interpretarse como opciones o separadores en la línea de comandos.
fn validate_external_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("la URL está vacía".into());
    }
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("solo se permiten URLs http(s)".into());
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || matches!(c, '"' | '\'' | '`'))
    {
        return Err("la URL contiene caracteres no permitidos".into());
    }
    Ok(())
}

/// Abre una URL en el navegador predeterminado del sistema.
///
/// Se usa para el botón «Actualizar ahora»: dentro del WebView un enlace
/// `target="_blank"` no siempre abre el navegador del sistema.
#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let url = url.trim().to_string();
    validate_external_url(&url)?;

    let spawned = if cfg!(target_os = "windows") {
        // `FileProtocolHandler` abre la URL con el navegador predeterminado sin
        // pasar por `cmd`, evitando que caracteres como `&` se interpreten.
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
    } else if cfg!(target_os = "macos") {
        Command::new("open").arg(&url).spawn()
    } else {
        Command::new("xdg-open").arg(&url).spawn()
    };

    spawned
        .map(|_| ())
        .map_err(|error| format!("no se pudo abrir el navegador: {error}"))
}

#[cfg(test)]
mod tests {
    use super::validate_external_url;

    #[test]
    fn accepts_http_and_https_urls() {
        assert!(
            validate_external_url("https://github.com/EliezerAlt/lumen-video-editor/releases")
                .is_ok()
        );
        assert!(validate_external_url("http://example.com/file.exe?a=1&b=2").is_ok());
    }

    #[test]
    fn rejects_other_schemes_and_unsafe_characters() {
        assert!(validate_external_url("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("https://example.com/a b").is_err());
        assert!(validate_external_url("https://example.com/\"x\"").is_err());
        assert!(validate_external_url("").is_err());
    }
}
