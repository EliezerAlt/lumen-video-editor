//! Motor multimedia basado en la CLI de FFmpeg y FFprobe.
//!
//! # Pipeline de exportación
//!
//! 1. **Validación**: el proyecto debe tener al menos un clip en la pista de
//!    video y todos los archivos fuente deben existir.
//! 2. **Render por clip**: cada clip se procesa en un segmento MP4 normalizado
//!    (misma resolución, fps, códec y formato de audio) aplicando en una sola
//!    pasada: recorte (`-ss` / `-t`), velocidad (`setpts` + `atempo`), volumen,
//!    rotación/espejo, escala con relleno negro (`pad`) a la relación elegida,
//!    ajustes de color (`eq`) y fundidos (`fade` / `afade`). Si el recurso no
//!    tiene audio se sintetiza silencio para que todos los segmentos sean
//!    homogéneos; si la exportación es sin audio, todos son solo video.
//! 3. **Concatenación**: los segmentos se unen sin recomprimir con el demuxer
//!    `concat` (`-c copy`) en el contenedor elegido (MP4, MOV o MKV), lo que
//!    hace casi instantánea esta fase.
//!
//! El progreso se lee en tiempo real de `-progress pipe:1` (`out_time_us`) y se
//! traduce a porcentaje global: 0–92 % renderizado de clips, 92–100 % concatenación.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;

use async_trait::async_trait;
use serde::Deserialize;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::process::{Child, Command};
use uuid::Uuid;

use crate::error::{AppError, Result};
use crate::models::{
    Clip, MediaAsset, MediaKind, OutputFormat, TrackKind, VideoCodec, VoiceEffect,
    MAX_CANVAS_OFFSET, MAX_OVERLAY_SCALE, MAX_SPEED, MAX_VOLUME, MIN_OVERLAY_SCALE, MIN_SPEED,
};

use super::{
    EngineStatus, ExportProgress, ExportRequest, ExportResult, ExportStage, ProgressCallback,
    VideoEngine,
};

/// Variable de entorno para usar un FFmpeg concreto (ruta absoluta al ejecutable).
const FFMPEG_ENV: &str = "CLIPFORGE_FFMPEG";
/// Variable de entorno para usar un FFprobe concreto.
const FFPROBE_ENV: &str = "CLIPFORGE_FFPROBE";
/// Ancho de las miniaturas generadas (el alto se calcula manteniendo proporción).
const THUMBNAIL_WIDTH: u32 = 360;
/// Calidad JPEG de la miniatura (escala `-q:v` de ffmpeg: 2 = mejor, 31 = peor).
const THUMBNAIL_QUALITY: &str = "4";
/// FPS asumidos cuando el contenedor no declara una tasa válida.
const FPS_FALLBACK: f64 = 30.0;
/// Frecuencia de muestreo del audio de salida.
const AUDIO_RATE: u32 = 48_000;
/// Porcentaje del progreso dedicado al renderizado de clips (el resto: concatenación).
const RENDER_SHARE: f64 = 92.0;
/// Máximo de caracteres de `stderr` que se devuelven al usuario.
const STDERR_TAIL_CHARS: usize = 600;

/// Motor FFmpeg/FFprobe. Los binarios se resuelven por variable de entorno o PATH.
#[derive(Debug, Clone)]
pub struct FfmpegEngine {
    ffmpeg: PathBuf,
    ffprobe: PathBuf,
}

impl FfmpegEngine {
    /// Usa `CLIPFORGE_FFMPEG` / `CLIPFORGE_FFPROBE` o, en su defecto, `ffmpeg` / `ffprobe` del PATH.
    pub fn new() -> Self {
        Self {
            ffmpeg: std::env::var_os(FFMPEG_ENV)
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("ffmpeg")),
            ffprobe: std::env::var_os(FFPROBE_ENV)
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("ffprobe")),
        }
    }

    /// Busca primero los binarios incluidos junto a la app (`resource_dir` del
    /// instalador) y, si no existen, cae a la resolución habitual (variables de
    /// entorno o PATH). Así el instalador funciona en equipos sin FFmpeg.
    pub fn with_bundled_dir(resource_dir: &Path) -> Self {
        let ffmpeg_name = if cfg!(windows) {
            "ffmpeg.exe"
        } else {
            "ffmpeg"
        };
        let ffprobe_name = if cfg!(windows) {
            "ffprobe.exe"
        } else {
            "ffprobe"
        };
        let ffmpeg = [
            resource_dir.join(ffmpeg_name),
            resource_dir.join("resources").join(ffmpeg_name),
        ]
        .into_iter()
        .find(|candidate| candidate.is_file());
        match ffmpeg {
            Some(ffmpeg_path) => {
                let sibling_probe = ffmpeg_path.with_file_name(ffprobe_name);
                let ffprobe = if sibling_probe.is_file() {
                    sibling_probe
                } else {
                    PathBuf::from(ffprobe_name)
                };
                Self::with_binaries(ffmpeg_path, ffprobe)
            }
            None => Self::new(),
        }
    }

    /// Permite inyectar rutas explícitas (útil en tests o si el usuario configura ajustes).
    pub fn with_binaries(ffmpeg: impl Into<PathBuf>, ffprobe: impl Into<PathBuf>) -> Self {
        Self {
            ffmpeg: ffmpeg.into(),
            ffprobe: ffprobe.into(),
        }
    }
}

impl Default for FfmpegEngine {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------
// Utilidades de proceso
// ---------------------------------------------------------------------------

/// Crea un `Command` de Tokio con stdio controlado y sin ventana de consola en Windows.
fn build_command(program: &Path) -> Command {
    let mut command = Command::new(program);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        // Si la tarea que espera al hijo se cancela (p. ej. cierre de la app), el proceso muere.
        .kill_on_drop(true);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Traduce un fallo de `spawn` a un error tipado y accionable.
fn map_spawn_error(program: &Path, error: std::io::Error) -> AppError {
    if error.kind() == std::io::ErrorKind::NotFound {
        let name = program
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("ffmpeg")
            .to_ascii_lowercase();
        if name.contains("ffprobe") {
            AppError::FfprobeNotInstalled
        } else {
            AppError::FfmpegNotInstalled
        }
    } else {
        AppError::Internal(format!(
            "No se pudo ejecutar '{}': {error}",
            program.display()
        ))
    }
}

/// Últimos `max_chars` caracteres de un texto (los errores de FFmpeg están al final).
fn tail_chars(text: &str, max_chars: usize) -> String {
    let trimmed = text.trim();
    let count = trimmed.chars().count();
    if count <= max_chars {
        trimmed.to_string()
    } else {
        trimmed.chars().skip(count - max_chars).collect()
    }
}

/// Resumen legible de `stderr` para incluirlo en un [`AppError::FfmpegFailed`].
fn failure_detail(stderr: &[u8], fallback: &str) -> String {
    let text = String::from_utf8_lossy(stderr);
    let detail = tail_chars(&text, STDERR_TAIL_CHARS);
    if detail.is_empty() {
        fallback.to_string()
    } else {
        detail
    }
}

/// Primera línea de `<binario> -version`, o `None` si no está instalado / no responde.
async fn binary_version(program: &Path) -> Option<String> {
    let output = build_command(program).arg("-version").output().await.ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    stdout
        .lines()
        .next()
        .map(|line| line.trim().to_string())
        .filter(|line| !line.is_empty())
}

// ---------------------------------------------------------------------------
// FFprobe: metadatos
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct ProbeOutput {
    #[serde(default)]
    streams: Vec<ProbeStream>,
    #[serde(default)]
    format: Option<ProbeFormat>,
}

#[derive(Debug, Deserialize)]
struct ProbeFormat {
    #[serde(default)]
    duration: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ProbeStream {
    #[serde(default)]
    codec_type: Option<String>,
    #[serde(default)]
    codec_name: Option<String>,
    #[serde(default)]
    width: Option<u32>,
    #[serde(default)]
    height: Option<u32>,
    #[serde(default)]
    avg_frame_rate: Option<String>,
    #[serde(default)]
    r_frame_rate: Option<String>,
    #[serde(default)]
    duration: Option<String>,
}

fn round_ms(value: f64) -> f64 {
    (value * 1000.0).round() / 1000.0
}

fn round_tenth(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

/// Interpreta un número positivo; ignora `"N/A"`, vacíos y valores no finitos.
fn parse_positive(raw: Option<&str>) -> Option<f64> {
    let value = raw?.trim().parse::<f64>().ok()?;
    (value.is_finite() && value > 0.0).then_some(value)
}

/// Convierte una tasa racional de FFprobe (`"30000/1001"`) en `f64`.
fn parse_rational(raw: &str) -> Option<f64> {
    let (numerator, denominator) = raw.trim().split_once('/')?;
    let numerator: f64 = numerator.trim().parse().ok()?;
    let denominator: f64 = denominator.trim().parse().ok()?;
    if denominator == 0.0 {
        return None;
    }
    let value = numerator / denominator;
    (value.is_finite() && value > 0.0).then_some(value)
}

/// Obtiene unos fps razonables del stream (`avg_frame_rate` y, como respaldo, `r_frame_rate`).
fn stream_fps(stream: &ProbeStream) -> Option<f64> {
    [
        stream.avg_frame_rate.as_deref(),
        stream.r_frame_rate.as_deref(),
    ]
    .into_iter()
    .flatten()
    .filter_map(parse_rational)
    .find(|fps| (1.0..=240.0).contains(fps))
}

/// Ejecuta `ffprobe` y construye el [`MediaAsset`] (id nuevo, sin miniatura todavía).
async fn probe_media(ffprobe: &Path, path: &Path) -> Result<MediaAsset> {
    if !path.is_file() {
        return Err(AppError::FileNotFound(path.display().to_string()));
    }

    let output = build_command(ffprobe)
        .arg("-v")
        .arg("error")
        .arg("-print_format")
        .arg("json")
        .arg("-show_format")
        .arg("-show_streams")
        .arg(path)
        .output()
        .await
        .map_err(|error| map_spawn_error(ffprobe, error))?;

    if !output.status.success() {
        let detail = failure_detail(&output.stderr, "ffprobe no pudo analizar el archivo");
        return Err(AppError::InvalidMetadata(detail));
    }

    let parsed: ProbeOutput = serde_json::from_slice(&output.stdout).map_err(|error| {
        AppError::InvalidMetadata(format!("salida JSON inesperada de ffprobe: {error}"))
    })?;

    let video = parsed
        .streams
        .iter()
        .find(|s| s.codec_type.as_deref() == Some("video") && s.width.unwrap_or(0) > 0);
    let audio = parsed
        .streams
        .iter()
        .find(|s| s.codec_type.as_deref() == Some("audio"));

    if video.is_none() && audio.is_none() {
        return Err(AppError::UnsupportedFormat(
            "el archivo no contiene pistas de video ni de audio".to_string(),
        ));
    }

    // La duración del contenedor es la más fiable; si falta, se usa la mayor de los streams.
    let format_duration = parsed
        .format
        .as_ref()
        .and_then(|format| parse_positive(format.duration.as_deref()));
    let stream_duration = parsed
        .streams
        .iter()
        .filter_map(|stream| parse_positive(stream.duration.as_deref()))
        .fold(0.0_f64, f64::max);
    let duration = format_duration.unwrap_or(stream_duration);
    if !duration.is_finite() || duration <= 0.0 {
        return Err(AppError::InvalidMetadata(
            "no se pudo determinar la duración del archivo".to_string(),
        ));
    }

    let kind = if video.is_some() {
        MediaKind::Video
    } else {
        MediaKind::Audio
    };
    let fps = if kind == MediaKind::Video {
        video.and_then(stream_fps).unwrap_or(FPS_FALLBACK)
    } else {
        0.0
    };
    let file_size = tokio::fs::metadata(path)
        .await
        .map(|meta| meta.len())
        .unwrap_or(0);
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("archivo")
        .to_string();

    Ok(MediaAsset {
        id: Uuid::new_v4().to_string(),
        name,
        path: path.to_string_lossy().into_owned(),
        kind,
        duration: round_ms(duration),
        width: if kind == MediaKind::Video {
            video.and_then(|stream| stream.width).unwrap_or(0)
        } else {
            0
        },
        height: if kind == MediaKind::Video {
            video.and_then(|stream| stream.height).unwrap_or(0)
        } else {
            0
        },
        fps: if kind == MediaKind::Video {
            round_ms(fps)
        } else {
            0.0
        },
        video_codec: video.and_then(|stream| stream.codec_name.clone()),
        audio_codec: audio.and_then(|stream| stream.codec_name.clone()),
        has_audio: audio.is_some(),
        thumbnail_path: None,
        file_size,
        thumbnail_time: 0.0,
    })
}

// ---------------------------------------------------------------------------
// Construcción de filtros del timeline
// ---------------------------------------------------------------------------

/// Parámetros técnicos de la exportación.
#[derive(Debug, Clone)]
struct RenderSpec {
    width: u32,
    height: u32,
    fps: u32,
    crf: u8,
    preset: String,
    video_codec: VideoCodec,
    audio_bitrate: u32,
    include_audio: bool,
    mix_timeline_audio: bool,
    output_format: OutputFormat,
}

/// Un clip listo para renderizarse.
struct ExportJob {
    clip: Clip,
    source: PathBuf,
    has_audio: bool,
}

/// Prefijo común de filtros de video de un clip (hasta el encaje al cuadro):
///
/// 1. Velocidad (`setpts`).
/// 2. Geometría: rotación (90°/180°/270°) y espejos.
/// 3. fps de salida y escala proporcional que encaja el video en el cuadro.
fn push_clip_base_filters(filters: &mut Vec<String>, clip: &Clip, spec: &RenderSpec) {
    let speed = clip.safe_speed();
    filters.push(format!("setpts=(PTS-STARTPTS)/{speed:.6}"));

    // Rotación en sentido horario: transpose=1 gira 90° horario; 270° = 90° antihorario.
    match clip.rotation.rem_euclid(360) {
        90 => filters.push("transpose=1".to_string()),
        180 => {
            filters.push("transpose=1".to_string());
            filters.push("transpose=1".to_string());
        }
        270 => filters.push("transpose=2".to_string()),
        _ => {}
    }
    if clip.flip_h {
        filters.push("hflip".to_string());
    }
    if clip.flip_v {
        filters.push("vflip".to_string());
    }

    filters.push(format!("fps={}", spec.fps));
    filters.push(format!(
        "scale={w}:{h}:force_original_aspect_ratio=decrease:flags=lanczos",
        w = spec.width,
        h = spec.height
    ));
}

/// Color efectivo del clip (`eq`) con su `color_intensity` aplicado solo al
/// contenido, antes de añadir barras negras o superponerlo al lienzo.
fn push_clip_color_filter(filters: &mut Vec<String>, clip: &Clip) {
    if clip.has_color_adjustments() {
        let (brightness, contrast, saturation) = clip.effective_color();
        filters.push(format!(
            "eq=brightness={brightness:.3}:contrast={contrast:.3}:saturation={saturation:.3}"
        ));
    }
}

/// Fundidos a negro (`fade`) en segundos del timeline y formato de salida `yuv420p`.
fn push_clip_fade_format_filters(filters: &mut Vec<String>, clip: &Clip) {
    let timeline_duration = clip.timeline_duration();
    if clip.fade_in > 1e-9 {
        filters.push(format!("fade=t=in:st=0:d={:.3}", clip.fade_in));
    }
    if clip.fade_out > 1e-9 {
        let start = (timeline_duration - clip.fade_out).max(0.0);
        filters.push(format!("fade=t=out:st={start:.3}:d={:.3}", clip.fade_out));
    }
    filters.push("format=yuv420p".to_string());
}

/// Cadena de filtros de video del clip (sin transformación de lienzo):
///
/// 1. Velocidad (`setpts`).
/// 2. Geometría: rotación (90°/180°/270°) y espejos.
/// 3. fps de salida y escala proporcional al contenido.
/// 4. Color (`eq`, escalado por `color_intensity`) solo si hay ajustes distintos del original.
/// 5. Relleno negro (`pad`) a la relación elegida (las barras no se ven afectadas por el color).
/// 6. Fundidos a negro (`fade`) en segundos del timeline y formato `yuv420p`.
fn build_video_filter(clip: &Clip, spec: &RenderSpec) -> String {
    let mut filters: Vec<String> = Vec::new();
    push_clip_base_filters(&mut filters, clip, spec);
    push_clip_color_filter(&mut filters, clip);
    filters.push(format!(
        "pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black",
        w = spec.width,
        h = spec.height
    ));
    filters.push("setsar=1".to_string());
    push_clip_fade_format_filters(&mut filters, clip);
    filters.join(",")
}

/// Grafo `filter_complex` del clip principal: devuelve `[v]` a tamaño de salida.
///
/// Sin transformación de lienzo usa la cadena lineal de [`build_video_filter`].
/// Con escala o posición personalizadas escala el video ya encajado, lo coloca
/// sobre un fondo negro del tamaño de salida con `overlay` (equivalente al
/// `translate`/`scale` de la vista previa) y aplica color y fundidos al cuadro.
fn build_video_graph(clip: &Clip, spec: &RenderSpec) -> String {
    if !clip.has_canvas_transform() {
        return format!("[0:v:0]{}[v]", build_video_filter(clip, spec));
    }

    let scale = clip.safe_canvas_scale();
    let offset_x =
        clip.canvas_x.clamp(-MAX_CANVAS_OFFSET, MAX_CANVAS_OFFSET) / 100.0;
    let offset_y =
        clip.canvas_y.clamp(-MAX_CANVAS_OFFSET, MAX_CANVAS_OFFSET) / 100.0;
    let timeline_duration = clip.timeline_duration().max(0.01);

    let mut foreground: Vec<String> = Vec::new();
    push_clip_base_filters(&mut foreground, clip, spec);
    // Zoom del video ya encajado; el ancho se mantiene par por el formato yuv420p.
    foreground.push(format!(
        "scale=w='max(2,trunc(iw*{scale:.4}/2)*2)':h=-2:flags=lanczos"
    ));
    push_clip_color_filter(&mut foreground, clip);
    foreground.push("setsar=1".to_string());

    let mut tail: Vec<String> = Vec::new();
    push_clip_fade_format_filters(&mut tail, clip);

    format!(
        "[0:v:0]{fg}[fg];\
         color=c=black:s={w}x{h}:r={fps}:d={duration:.3}[bg];\
         [bg][fg]overlay=x='(W-w)/2+W*({ox:.4})':y='(H-h)/2+H*({oy:.4})':\
         eof_action=pass:shortest=1[comp];\
         [comp]{tail}[v]",
        fg = foreground.join(","),
        w = spec.width,
        h = spec.height,
        fps = spec.fps,
        duration = timeline_duration,
        ox = offset_x,
        oy = offset_y,
        tail = tail.join(","),
    )
}

/// Ancho en píxeles (par) de una superposición según su escala porcentual.
fn overlay_width(clip: &Clip, spec: &RenderSpec) -> u32 {
    let scale = clip
        .overlay_scale
        .clamp(MIN_OVERLAY_SCALE, MAX_OVERLAY_SCALE);
    let width = (f64::from(spec.width) * scale / 100.0).round() as u32;
    width.clamp(2, spec.width.max(2)) & !1
}

/// Cadena de filtros de video de un clip de la pista de superposición
/// (picture-in-picture): no rellena a la resolución de salida; se escala al
/// ancho de la superposición y se deja que `overlay` la posicione en el cuadro.
fn build_overlay_video_filter(clip: &Clip, spec: &RenderSpec) -> String {
    let speed = clip.safe_speed();
    let timeline_duration = clip.timeline_duration();
    let mut filters: Vec<String> = Vec::new();

    filters.push(format!("setpts=(PTS-STARTPTS)/{speed:.6}"));
    match clip.rotation.rem_euclid(360) {
        90 => filters.push("transpose=1".to_string()),
        180 => {
            filters.push("transpose=1".to_string());
            filters.push("transpose=1".to_string());
        }
        270 => filters.push("transpose=2".to_string()),
        _ => {}
    }
    if clip.flip_h {
        filters.push("hflip".to_string());
    }
    if clip.flip_v {
        filters.push("vflip".to_string());
    }
    filters.push(format!("fps={}", spec.fps));
    filters.push(format!(
        "scale={}:-2:flags=lanczos",
        overlay_width(clip, spec)
    ));
    filters.push("setsar=1".to_string());

    if clip.has_color_adjustments() {
        let (brightness, contrast, saturation) = clip.effective_color();
        filters.push(format!(
            "eq=brightness={brightness:.3}:contrast={contrast:.3}:saturation={saturation:.3}"
        ));
    }
    if clip.fade_in > 1e-9 {
        filters.push(format!("fade=t=in:st=0:d={:.3}", clip.fade_in));
    }
    if clip.fade_out > 1e-9 {
        let start = (timeline_duration - clip.fade_out).max(0.0);
        filters.push(format!("fade=t=out:st={start:.3}:d={:.3}", clip.fade_out));
    }
    filters.push("format=yuv420p".to_string());

    filters.join(",")
}

/// Expresiones `x`/`y` del filtro `overlay` para centrar la superposición en
/// `(overlay_x %, overlay_y %)` del cuadro de salida.
fn overlay_position(clip: &Clip) -> (String, String) {
    let x = clip.overlay_x.clamp(0.0, 100.0) / 100.0;
    let y = clip.overlay_y.clamp(0.0, 100.0) / 100.0;
    (format!("(W-w)*{x:.4}"), format!("(H-h)*{y:.4}"))
}

/// Cadena `atempo` equivalente a multiplicar la velocidad por `speed`.
///
/// `atempo` solo acepta factores de 0.5 a 2.0 (conservando el tono), así que para
/// velocidades fuera de ese rango se encadenan varios filtros.
fn atempo_chain(speed: f64) -> Vec<String> {
    let mut filters = Vec::new();
    let mut remaining = speed.clamp(MIN_SPEED, MAX_SPEED);
    if (remaining - 1.0).abs() < 1e-6 {
        return filters;
    }
    while remaining > 2.0 + 1e-9 {
        filters.push("atempo=2.0".to_string());
        remaining /= 2.0;
    }
    while remaining < 0.5 - 1e-9 {
        filters.push("atempo=0.5".to_string());
        remaining /= 0.5;
    }
    filters.push(format!("atempo={remaining:.6}"));
    filters
}

/// Filtros FFmpeg del modificador de voz del clip (`None` no añade nada).
///
/// `intensity` (`0.0..=1.0`) escala la profundidad del efecto: con 0 no se
/// añade filtro (voz original) y con 1 se aplica el efecto completo. Los
/// mismos efectos se reproducen en la vista previa con Web Audio
/// (`src/voiceEffects.ts`), así que ambos caminos deben sonar parecidos.
fn build_voice_filter(effect: VoiceEffect, intensity: f64) -> Option<String> {
    let k = if intensity.is_finite() {
        intensity.clamp(0.0, 1.0)
    } else {
        1.0
    };
    if effect == VoiceEffect::None || k <= 1e-4 {
        return None;
    }
    let chain = match effect {
        VoiceEffect::None => return None,
        // Refuerzo de graves y agudos apagados.
        VoiceEffect::Grave => format!(
            "bass=g={:.2}:f=110,treble=g={:.2}:f=3200,lowpass=f={:.0}",
            7.0 * k,
            -3.0 * k,
            20000.0 - 11000.0 * k
        ),
        // Agudos brillantes y graves recortados.
        VoiceEffect::Aguda => format!(
            "highpass=f={:.0},bass=g={:.2}:f=120,treble=g={:.2}:f=2800",
            20.0 + 160.0 * k,
            -3.0 * k,
            6.0 * k
        ),
        // Banda telefónica clásica.
        VoiceEffect::Telefono => format!(
            "highpass=f={:.0},lowpass=f={:.0}",
            20.0 + 280.0 * k,
            20000.0 - 16600.0 * k
        ),
        // Radio: banda estrecha, saturación suave, compresión y refuerzo.
        VoiceEffect::Radio => format!(
            "highpass=f={:.0},lowpass=f={:.0},\
             asoftclip=type=tanh:threshold={:.2},\
             acompressor=threshold=-18dB:ratio={:.2}:attack=5:release=80:makeup={:.2},\
             volume={:.2}",
            20.0 + 430.0 * k,
            20000.0 - 17000.0 * k,
            1.0 - 0.4 * k,
            1.0 + 3.0 * k,
            1.0 + 1.0 * k,
            1.0 + 0.2 * k
        ),
        // Eco con dos repeticiones.
        VoiceEffect::Eco => format!(
            "aecho={:.3}:{:.3}:250|500:{:.3}|{:.3}",
            1.0 - 0.2 * k,
            0.85 * k,
            0.35 * k,
            0.18 * k
        ),
        // Cueva: tres reflejos y agudos apagados.
        VoiceEffect::Cueva => format!(
            "aecho={:.3}:{:.3}:120|240|360:{:.3}|{:.3}|{:.3},lowpass=f={:.0}",
            1.0 - 0.2 * k,
            0.9 * k,
            0.45 * k,
            0.3 * k,
            0.15 * k,
            20000.0 - 16500.0 * k
        ),
        // Coro: dos voces ligeramente moduladas.
        VoiceEffect::Coro => format!(
            "chorus={:.3}:{:.3}:55|70:{:.3}|{:.3}:0.25|0.4:{:.2}|{:.2}",
            1.0 - 0.3 * k,
            0.9 * k,
            0.4 * k,
            0.32 * k,
            2.0 * k,
            1.8 * k
        ),
        // Robot: modulación de amplitud metálica.
        VoiceEffect::Robot => format!("tremolo=f=30:d={:.3}", 0.9 * k),
    };
    Some(chain)
}

/// Cadena de filtros de audio del clip (para recursos que sí tienen audio).
fn build_audio_filter(clip: &Clip) -> String {
    let timeline_duration = clip.timeline_duration();
    let mut filters: Vec<String> = Vec::new();
    filters.push(format!("aresample={AUDIO_RATE}"));
    filters.push("asetpts=PTS-STARTPTS".to_string());
    filters.extend(atempo_chain(clip.safe_speed()));
    if let Some(voice) = build_voice_filter(clip.voice_effect, clip.safe_voice_intensity()) {
        filters.push(voice);
    }
    let gain = if clip.muted {
        0.0
    } else {
        clip.volume.clamp(0.0, MAX_VOLUME)
    };
    filters.push(format!("volume={gain:.4}"));
    if clip.fade_in > 1e-9 {
        filters.push(format!("afade=t=in:st=0:d={:.3}", clip.fade_in));
    }
    if clip.fade_out > 1e-9 {
        let start = (timeline_duration - clip.fade_out).max(0.0);
        filters.push(format!("afade=t=out:st={start:.3}:d={:.3}", clip.fade_out));
    }
    // Los efectos con cola (eco, cueva, coro) pueden alargar el audio más allá
    // de la duración del clip; se recorta para que el segmento dure exactamente
    // lo mismo que su video y el timeline no se desfase.
    if clip.has_voice_effect() {
        filters.push(format!(
            "atrim=duration={:.3},asetpts=PTS-STARTPTS",
            timeline_duration.max(0.01)
        ));
    }
    filters.join(",")
}

/// Grafo `filter_complex` que mezcla el audio ya concatenado de los clips de video
/// (`[0:a:0]`) con cada clip de la pista de audio, respetando su posición en el
/// timeline (`adelay`), su velocidad, volumen y fundidos.
///
/// `input_offset` es el número de entradas adicionales de video (superposiciones)
/// que van antes de las entradas de audio en la misma orden de FFmpeg.
fn build_timeline_mix_graph(audio_jobs: &[ExportJob], input_offset: usize) -> String {
    let mut graph = format!(
        "[0:a:0]aresample={rate},asetpts=PTS-STARTPTS,\
         aformat=sample_fmts=fltp:channel_layouts=stereo[base];",
        rate = AUDIO_RATE
    );
    let mut labels = String::from("[base]");
    for (index, job) in audio_jobs.iter().enumerate() {
        let label = format!("a{}", index + 1);
        let delay_ms = (job.clip.timeline_start.max(0.0) * 1000.0).round() as i64;
        let chain = build_audio_filter(&job.clip);
        graph.push_str(&format!(
            "[{input}:a:0]{chain},adelay={delay_ms}:all=1,\
             aformat=sample_fmts=fltp:channel_layouts=stereo[{label}];",
            input = input_offset + index + 1,
        ));
        labels.push_str(&format!("[{label}]"));
    }
    graph.push_str(&format!(
        "{labels}amix=inputs={count}:duration=first:dropout_transition=0:normalize=0[mix]",
        count = audio_jobs.len() + 1
    ));
    graph
}

/// Fuente de silencio de la duración exacta del clip en el timeline (para videos sin audio).
fn build_silence_source(timeline_duration: f64) -> String {
    format!(
        "anullsrc=channel_layout=stereo:sample_rate={AUDIO_RATE},\
         atrim=duration={:.3},asetpts=PTS-STARTPTS",
        timeline_duration.max(0.01)
    )
}

// ---------------------------------------------------------------------------
// Progreso de FFmpeg
// ---------------------------------------------------------------------------

/// Ejecuta un proceso FFmpeg y sigue su progreso real mediante `-progress pipe:1`.
///
/// - `expected_seconds`: duración de medios que se espera procesar en esta ejecución.
/// - `base_percent` / `span_percent`: tramo del porcentaje global que cubre esta ejecución.
///
/// Devuelve `ExportCancelled` si se activa `cancel` (matando el proceso) y
/// `FfmpegFailed` con el final del `stderr` si FFmpeg termina con error.
#[allow(clippy::too_many_arguments)]
async fn run_with_progress(
    mut command: Command,
    program: &Path,
    expected_seconds: f64,
    base_percent: f64,
    span_percent: f64,
    clip_index: usize,
    clip_count: usize,
    stage: ExportStage,
    message: &str,
    progress: &ProgressCallback,
    cancel: &Arc<AtomicBool>,
) -> Result<()> {
    let mut child: Child = command
        .spawn()
        .map_err(|error| map_spawn_error(program, error))?;

    let stdout = child.stdout.take().ok_or_else(|| {
        AppError::Internal("No se pudo leer el progreso de FFmpeg (stdout).".to_string())
    })?;
    let stderr = child.stderr.take().ok_or_else(|| {
        AppError::Internal("No se pudo leer la salida de error de FFmpeg (stderr).".to_string())
    })?;

    // Se drena stderr en paralelo para que el proceso nunca se bloquee por el buffer lleno.
    let stderr_task = tokio::spawn(async move {
        let mut buffer = Vec::new();
        let mut reader = BufReader::new(stderr);
        let _ = reader.read_to_end(&mut buffer).await;
        buffer
    });

    let expected = expected_seconds.max(0.001);
    let mut lines = BufReader::new(stdout).lines();
    let mut cancelled = false;

    loop {
        if cancel.load(Ordering::Relaxed) {
            cancelled = true;
            let _ = child.kill().await;
            break;
        }
        // Leer la próxima línea del progreso de FFmpeg.
        // Si no hay más líneas, el proceso terminó.
        match lines.next_line().await {
            Ok(Some(line)) => {
                // `-progress` emite bloques `clave=valor`; `out_time_us` es el tiempo de salida en microsegundos.
                if let Some(raw) = line.strip_prefix("out_time_us=") {
                    if let Ok(micros) = raw.trim().parse::<i64>() {
                        if micros >= 0 {
                            let elapsed = micros as f64 / 1_000_000.0;
                            let fraction = (elapsed / expected).clamp(0.0, 1.0);
                            let percent = (base_percent + fraction * span_percent).clamp(0.0, 99.9);
                            progress(ExportProgress {
                                stage,
                                percent: round_tenth(percent),
                                clip_index,
                                clip_count,
                                message: message.to_string(),
                            });
                        }
                    }
                }
            }
            Ok(None) => break,
            Err(_) => break,
        }
    }

    let status = child.wait().await?;
    let stderr_bytes = stderr_task.await.unwrap_or_default();

    if cancelled || cancel.load(Ordering::Relaxed) {
        return Err(AppError::ExportCancelled);
    }
    if !status.success() {
        return Err(AppError::FfmpegFailed(failure_detail(
            &stderr_bytes,
            "FFmpeg terminó con un error sin mensaje",
        )));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Motor
// ---------------------------------------------------------------------------

impl FfmpegEngine {
    /// Genera la miniatura JPEG del instante indicado.
    async fn make_thumbnail(&self, source: &Path, at_secs: f64, output: &Path) -> Result<()> {
        if !source.is_file() {
            return Err(AppError::FileNotFound(source.display().to_string()));
        }
        if let Some(parent) = output.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }

        let seek = if at_secs.is_finite() {
            at_secs.max(0.0)
        } else {
            0.0
        };
        let scale = format!("scale={THUMBNAIL_WIDTH}:-2:force_original_aspect_ratio=decrease");

        let result = build_command(&self.ffmpeg)
            .arg("-hide_banner")
            .arg("-loglevel")
            .arg("error")
            .arg("-nostdin")
            .arg("-y")
            .arg("-ss")
            .arg(format!("{seek:.3}"))
            .arg("-i")
            .arg(source)
            .arg("-frames:v")
            .arg("1")
            .arg("-vf")
            .arg(&scale)
            .arg("-q:v")
            .arg(THUMBNAIL_QUALITY)
            .arg("-an")
            .arg("-sn")
            .arg(output)
            .output()
            .await
            .map_err(|error| map_spawn_error(&self.ffmpeg, error))?;

        if !result.status.success() {
            let detail = failure_detail(&result.stderr, "ffmpeg no pudo generar la miniatura");
            return Err(AppError::FfmpegFailed(format!(
                "miniatura de '{}': {detail}",
                source.display()
            )));
        }
        if !output.is_file() {
            return Err(AppError::FfmpegFailed(format!(
                "ffmpeg no generó la miniatura '{}'",
                output.display()
            )));
        }
        Ok(())
    }

    /// Comprueba los binarios y devuelve su versión.
    async fn engine_status(&self) -> EngineStatus {
        let ffmpeg_version = binary_version(&self.ffmpeg).await;
        let ffprobe_available = binary_version(&self.ffprobe).await.is_some();
        let ffmpeg_available = ffmpeg_version.is_some();
        let message = match (ffmpeg_available, ffprobe_available) {
            (true, true) => None,
            (false, _) => Some(AppError::FfmpegNotInstalled.to_string()),
            (true, false) => Some(AppError::FfprobeNotInstalled.to_string()),
        };
        EngineStatus {
            ffmpeg_available,
            ffprobe_available,
            ffmpeg_version,
            message,
        }
    }

    /// Exporta el proyecto completo: renderiza cada clip y concatena los segmentos.
    async fn run_export(&self, request: ExportRequest) -> Result<ExportResult> {
        let ExportRequest {
            project,
            output_path,
            progress,
            cancel,
            ..
        } = request;
        let started = Instant::now();

        // --- 1. Validaciones previas (sin lanzar aún ningún proceso) ---
        project.validate().map_err(AppError::InvalidProject)?;
        project
            .export
            .validate()
            .map_err(AppError::InvalidProject)?;
        let (width, height) = project.export.resolution();
        let spec = RenderSpec {
            width,
            height,
            fps: project.export.fps,
            crf: project.export.crf,
            preset: project.export.preset.clone(),
            video_codec: project.export.codec,
            audio_bitrate: project.export.audio_bitrate,
            include_audio: project.export.include_audio,
            mix_timeline_audio: project.export.mix_timeline_audio,
            output_format: project.export.format,
        };

        let track_index = project.track_for_kind(TrackKind::Video).ok_or_else(|| {
            AppError::InvalidProject("El proyecto no tiene una pista de video.".to_string())
        })?;
        let video_track = &project.tracks[track_index];
        if video_track.clips.is_empty() {
            return Err(AppError::InvalidProject(
                "Agrega al menos un clip a la pista de video antes de exportar.".to_string(),
            ));
        }
        if output_path.as_os_str().is_empty() {
            return Err(AppError::InvalidProject(
                "La ruta de salida está vacía.".to_string(),
            ));
        }
        if output_path.is_dir() {
            return Err(AppError::InvalidProject(format!(
                "La ruta de salida es una carpeta, no un archivo: {}",
                output_path.display()
            )));
        }

        let mut jobs: Vec<ExportJob> = Vec::with_capacity(video_track.clips.len());
        for clip in &video_track.clips {
            let asset = project.asset(&clip.asset_id).ok_or_else(|| {
                AppError::InvalidProject(format!(
                    "El clip '{}' referencia un recurso inexistente.",
                    clip.name
                ))
            })?;
            if asset.kind != MediaKind::Video {
                return Err(AppError::InvalidProject(format!(
                    "El clip '{}' no proviene de un video y no puede renderizarse en la pista de video.",
                    clip.name
                )));
            }
            let source = PathBuf::from(&asset.path);
            if !source.is_file() {
                return Err(AppError::FileNotFound(asset.path.clone()));
            }
            jobs.push(ExportJob {
                clip: clip.clone(),
                source,
                has_audio: asset.has_audio,
            });
        }

        // Videos de la pista de superposición (picture-in-picture sobre el video principal).
        let mut overlay_jobs: Vec<ExportJob> = Vec::new();
        for track in &project.tracks {
            if track.kind != TrackKind::Overlay || track.muted {
                continue;
            }
            for clip in &track.clips {
                let asset = project.asset(&clip.asset_id).ok_or_else(|| {
                    AppError::InvalidProject(format!(
                        "El clip superpuesto '{}' referencia un recurso inexistente.",
                        clip.name
                    ))
                })?;
                if asset.kind != MediaKind::Video {
                    return Err(AppError::InvalidProject(format!(
                        "El clip superpuesto '{}' no proviene de un video.",
                        clip.name
                    )));
                }
                let source = PathBuf::from(&asset.path);
                if !source.is_file() {
                    return Err(AppError::FileNotFound(asset.path.clone()));
                }
                overlay_jobs.push(ExportJob {
                    clip: clip.clone(),
                    source,
                    has_audio: asset.has_audio,
                });
            }
        }

        // Clips de las pistas de audio (y de audio de las superposiciones) que se
        // mezclarán con el audio de los videos.
        let mut audio_jobs: Vec<ExportJob> = Vec::new();
        if spec.include_audio && spec.mix_timeline_audio {
            for track in &project.tracks {
                if !matches!(track.kind, TrackKind::Audio | TrackKind::Overlay) || track.muted {
                    continue;
                }
                for clip in &track.clips {
                    if clip.muted {
                        continue;
                    }
                    let asset = project.asset(&clip.asset_id).ok_or_else(|| {
                        AppError::InvalidProject(format!(
                            "El clip de audio '{}' referencia un recurso inexistente.",
                            clip.name
                        ))
                    })?;
                    if !asset.has_audio {
                        continue;
                    }
                    let source = PathBuf::from(&asset.path);
                    if !source.is_file() {
                        return Err(AppError::FileNotFound(asset.path.clone()));
                    }
                    audio_jobs.push(ExportJob {
                        clip: clip.clone(),
                        source,
                        has_audio: true,
                    });
                }
            }
        }

        let total_duration = video_track.duration();
        if !total_duration.is_finite() || total_duration <= 0.0 {
            return Err(AppError::InvalidProject(
                "La duración del timeline es cero.".to_string(),
            ));
        }

        progress(ExportProgress {
            stage: ExportStage::Preparing,
            percent: 0.0,
            clip_index: 0,
            clip_count: jobs.len(),
            message: format!(
                "Preparando exportación {} ({}×{} a {} fps)…",
                project.export.aspect.label(),
                spec.width,
                spec.height,
                spec.fps
            ),
        });

        // --- 2. Directorio temporal de trabajo (limpieza garantizada incluso ante pánico/drop) ---
        struct WorkDirGuard(PathBuf);
        impl Drop for WorkDirGuard {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }

        let work_dir = std::env::temp_dir().join(format!("clipforge-export-{}", Uuid::new_v4()));
        tokio::fs::create_dir_all(&work_dir).await?;
        let work_dir_guard = WorkDirGuard(work_dir.clone());

        // --- 3. Render + concatenación (o composición con superposiciones) ---
        let has_overlays = !overlay_jobs.is_empty();
        let main_share = if has_overlays { 76.0 } else { RENDER_SHARE };
        let outcome: Result<()> = async {
            let segments = self
                .render_segments(
                    &jobs,
                    total_duration,
                    &work_dir,
                    &spec,
                    &progress,
                    &cancel,
                    main_share,
                )
                .await?;
            if !has_overlays {
                self.concatenate(
                    &segments,
                    &audio_jobs,
                    &work_dir,
                    &output_path,
                    total_duration,
                    &spec,
                    &progress,
                    &cancel,
                )
                .await
            } else {
                let overlay_segments = self
                    .render_overlay_segments(
                        &overlay_jobs,
                        &work_dir,
                        &spec,
                        &progress,
                        &cancel,
                        main_share,
                        86.0 - main_share,
                    )
                    .await?;
                self.compose_with_overlays(
                    &segments,
                    &overlay_jobs,
                    &overlay_segments,
                    &audio_jobs,
                    &work_dir,
                    &output_path,
                    total_duration,
                    &spec,
                    &progress,
                    &cancel,
                )
                .await
            }
        }
        .await;

        let _ = tokio::fs::remove_dir_all(&work_dir_guard.0).await;
        drop(work_dir_guard);
        outcome?;

        // --- 4. Resultado ---
        let file_size = tokio::fs::metadata(&output_path)
            .await
            .map(|meta| meta.len())
            .unwrap_or(0);
        progress(ExportProgress {
            stage: ExportStage::Done,
            percent: 100.0,
            clip_index: jobs.len(),
            clip_count: jobs.len(),
            message: "Exportación completada".to_string(),
        });

        Ok(ExportResult {
            output_path: output_path.to_string_lossy().into_owned(),
            duration_secs: round_ms(started.elapsed().as_secs_f64()),
            timeline_duration: round_ms(total_duration),
            file_size,
            width: spec.width,
            height: spec.height,
        })
    }

    /// Renderiza cada clip en un segmento MP4 normalizado dentro de `work_dir`.
    /// `share` es el porcentaje global que cubre todo el renderizado de clips.
    #[allow(clippy::too_many_arguments)]
    async fn render_segments(
        &self,
        jobs: &[ExportJob],
        total_duration: f64,
        work_dir: &Path,
        spec: &RenderSpec,
        progress: &ProgressCallback,
        cancel: &Arc<AtomicBool>,
        share: f64,
    ) -> Result<Vec<PathBuf>> {
        let clip_count = jobs.len();
        let mut completed = 0.0_f64;
        let mut segments: Vec<PathBuf> = Vec::with_capacity(clip_count);

        for (index, job) in jobs.iter().enumerate() {
            if cancel.load(Ordering::Relaxed) {
                return Err(AppError::ExportCancelled);
            }

            let clip = &job.clip;
            let source_duration = clip.source_duration();
            let timeline_duration = clip.timeline_duration();
            let segment = work_dir.join(format!("segment_{index:04}.mp4"));
            let message = format!(
                "Renderizando clip {} de {} — {}",
                index + 1,
                clip_count,
                clip.name
            );

            // Tramo de progreso que cubre este clip.
            let base_percent = (completed / total_duration * share).clamp(0.0, share);
            let span_percent =
                (timeline_duration / total_duration * share).min(share - base_percent);
            let span_percent = span_percent.max(0.0);

            progress(ExportProgress {
                stage: ExportStage::Rendering,
                percent: round_tenth(base_percent),
                clip_index: index,
                clip_count,
                message: message.clone(),
            });

            let video_graph = build_video_graph(clip, spec);
            let graph = if !spec.include_audio {
                // Sin pista de audio: todos los segmentos son solo video.
                video_graph
            } else if job.has_audio {
                let audio_chain = build_audio_filter(clip);
                format!("{video_graph};[0:a:0]{audio_chain}[a]")
            } else {
                // Videos sin pista de audio: se sintetiza silencio para que todos
                // los segmentos tengan exactamente la misma estructura.
                let silence = build_silence_source(timeline_duration);
                format!("{video_graph};{silence}[a]")
            };

            let mut command = build_command(&self.ffmpeg);
            command
                .arg("-hide_banner")
                .arg("-loglevel")
                .arg("error")
                .arg("-nostdin")
                .arg("-nostats")
                .arg("-y")
                // -ss y -t antes de -i: recorte de precisión por re-codificación.
                .arg("-ss")
                .arg(format!("{:.3}", clip.trim_start))
                .arg("-t")
                .arg(format!("{source_duration:.3}"))
                .arg("-i")
                .arg(&job.source)
                .arg("-filter_complex")
                .arg(&graph)
                .arg("-map")
                .arg("[v]");
            if spec.include_audio {
                command.arg("-map").arg("[a]");
            }
            command
                .arg("-c:v")
                .arg(spec.video_codec.encoder())
                .arg("-preset")
                .arg(&spec.preset)
                .arg("-crf")
                .arg(spec.crf.to_string())
                .arg("-pix_fmt")
                .arg("yuv420p");
            if spec.video_codec == VideoCodec::Hevc {
                // Etiqueta compatible con reproductores Apple/QuickTime.
                command.arg("-tag:v").arg("hvc1");
            }
            if spec.include_audio {
                command
                    .arg("-c:a")
                    .arg("aac")
                    .arg("-b:a")
                    .arg(format!("{}k", spec.audio_bitrate))
                    .arg("-ar")
                    .arg(AUDIO_RATE.to_string())
                    .arg("-ac")
                    .arg("2");
            }
            command
                .arg("-movflags")
                .arg("+faststart")
                .arg("-progress")
                .arg("pipe:1")
                .arg(&segment);

            run_with_progress(
                command,
                &self.ffmpeg,
                timeline_duration,
                base_percent,
                span_percent,
                index,
                clip_count,
                ExportStage::Rendering,
                &message,
                progress,
                cancel,
            )
            .await?;

            if !segment.is_file() {
                return Err(AppError::FfmpegFailed(format!(
                    "FFmpeg no generó el segmento '{}'.",
                    segment.display()
                )));
            }

            completed += timeline_duration;
            segments.push(segment);

            let percent = round_tenth((completed / total_duration * share).clamp(0.0, share));
            progress(ExportProgress {
                stage: ExportStage::Rendering,
                percent,
                clip_index: index + 1,
                clip_count,
                message: format!("Clip {} de {} listo", index + 1, clip_count),
            });
        }

        Ok(segments)
    }

    /// Renderiza cada clip de la pista de superposición como un segmento MP4 de
    /// solo video, escalado al tamaño que ocupará dentro del cuadro.
    #[allow(clippy::too_many_arguments)]
    async fn render_overlay_segments(
        &self,
        jobs: &[ExportJob],
        work_dir: &Path,
        spec: &RenderSpec,
        progress: &ProgressCallback,
        cancel: &Arc<AtomicBool>,
        base_share: f64,
        span_share: f64,
    ) -> Result<Vec<PathBuf>> {
        let clip_count = jobs.len();
        let total_overlay_duration: f64 = jobs
            .iter()
            .map(|job| job.clip.timeline_duration())
            .sum::<f64>()
            .max(1e-6);
        let mut completed = 0.0_f64;
        let mut segments: Vec<PathBuf> = Vec::with_capacity(clip_count);

        for (index, job) in jobs.iter().enumerate() {
            if cancel.load(Ordering::Relaxed) {
                return Err(AppError::ExportCancelled);
            }
            let clip = &job.clip;
            let timeline_duration = clip.timeline_duration();
            let segment = work_dir.join(format!("overlay_{index:04}.mp4"));
            let message = format!(
                "Renderizando superposición {} de {} — {}",
                index + 1,
                clip_count,
                clip.name
            );
            let base_percent = base_share + completed / total_overlay_duration * span_share;
            let span_percent = (timeline_duration / total_overlay_duration * span_share)
                .min(base_share + span_share - base_percent)
                .max(0.0);

            progress(ExportProgress {
                stage: ExportStage::Rendering,
                percent: round_tenth(base_percent),
                clip_index: index,
                clip_count,
                message: message.clone(),
            });

            let chain = build_overlay_video_filter(clip, spec);
            let graph = format!("[0:v:0]{chain}[v]");
            let mut command = build_command(&self.ffmpeg);
            command
                .arg("-hide_banner")
                .arg("-loglevel")
                .arg("error")
                .arg("-nostdin")
                .arg("-nostats")
                .arg("-y")
                .arg("-ss")
                .arg(format!("{:.3}", clip.trim_start))
                .arg("-t")
                .arg(format!("{:.3}", clip.source_duration()))
                .arg("-i")
                .arg(&job.source)
                .arg("-filter_complex")
                .arg(&graph)
                .arg("-map")
                .arg("[v]")
                .arg("-an")
                .arg("-c:v")
                .arg(spec.video_codec.encoder())
                .arg("-preset")
                .arg(&spec.preset)
                .arg("-crf")
                .arg(spec.crf.to_string())
                .arg("-pix_fmt")
                .arg("yuv420p");
            if spec.video_codec == VideoCodec::Hevc {
                command.arg("-tag:v").arg("hvc1");
            }
            command
                .arg("-movflags")
                .arg("+faststart")
                .arg("-progress")
                .arg("pipe:1")
                .arg(&segment);

            run_with_progress(
                command,
                &self.ffmpeg,
                timeline_duration,
                base_percent,
                span_percent,
                index,
                clip_count,
                ExportStage::Rendering,
                &message,
                progress,
                cancel,
            )
            .await?;

            if !segment.is_file() {
                return Err(AppError::FfmpegFailed(format!(
                    "FFmpeg no generó el segmento de superposición '{}'.",
                    segment.display()
                )));
            }
            completed += timeline_duration;
            segments.push(segment);

            progress(ExportProgress {
                stage: ExportStage::Rendering,
                percent: round_tenth((base_percent + span_percent).min(base_share + span_share)),
                clip_index: index + 1,
                clip_count,
                message: format!("Superposición {} de {} lista", index + 1, clip_count),
            });
        }

        Ok(segments)
    }

    /// Une los segmentos normalizados en el archivo final sin recomprimir (`-c copy`).
    ///
    /// El contenedor se fuerza con `-f <muxer>` según el formato elegido (MP4, MOV o MKV);
    /// `-movflags +faststart` solo se aplica a MP4/MOV (Matroska no lo admite).
    #[allow(clippy::too_many_arguments)]
    async fn concatenate(
        &self,
        segments: &[PathBuf],
        audio_jobs: &[ExportJob],
        work_dir: &Path,
        output_path: &Path,
        total_duration: f64,
        spec: &RenderSpec,
        progress: &ProgressCallback,
        cancel: &Arc<AtomicBool>,
    ) -> Result<()> {
        if segments.is_empty() {
            return Err(AppError::Internal(
                "No hay segmentos que concatenar.".to_string(),
            ));
        }
        if cancel.load(Ordering::Relaxed) {
            return Err(AppError::ExportCancelled);
        }

        // Lista del demuxer concat con nombres relativos (el proceso corre dentro de work_dir).
        let mut list = String::new();
        for segment in segments {
            let name = segment
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or_else(|| AppError::Internal("Nombre de segmento inválido.".to_string()))?;
            list.push_str(&format!("file '{name}'\n"));
        }
        tokio::fs::write(work_dir.join("concat.txt"), list).await?;

        if let Some(parent) = output_path.parent() {
            if !parent.as_os_str().is_empty() {
                tokio::fs::create_dir_all(parent).await?;
            }
        }

        let clip_count = segments.len();
        let message = "Uniendo los clips en el archivo final…";
        progress(ExportProgress {
            stage: ExportStage::Concatenating,
            percent: RENDER_SHARE,
            clip_index: clip_count,
            clip_count,
            message: message.to_string(),
        });

        let mut command = build_command(&self.ffmpeg);
        command
            .current_dir(work_dir)
            .arg("-hide_banner")
            .arg("-loglevel")
            .arg("error")
            .arg("-nostdin")
            .arg("-nostats")
            .arg("-y")
            .arg("-f")
            .arg("concat")
            .arg("-safe")
            .arg("0")
            .arg("-i")
            .arg("concat.txt");

        if audio_jobs.is_empty() {
            // Sin pista de audio que mezclar: copia directa de los segmentos.
            command.arg("-c").arg("copy");
        } else {
            // Cada clip de la pista de audio entra como una fuente adicional y se
            // mezcla con el audio de los videos mediante `amix`.
            for job in audio_jobs {
                command
                    .arg("-ss")
                    .arg(format!("{:.3}", job.clip.trim_start))
                    .arg("-t")
                    .arg(format!("{:.3}", job.clip.source_duration()))
                    .arg("-i")
                    .arg(&job.source);
            }
            command
                .arg("-filter_complex")
                .arg(build_timeline_mix_graph(audio_jobs, 0))
                .arg("-map")
                .arg("0:v:0")
                .arg("-map")
                .arg("[mix]")
                .arg("-c:v")
                .arg("copy")
                .arg("-c:a")
                .arg("aac")
                .arg("-b:a")
                .arg(format!("{}k", spec.audio_bitrate))
                .arg("-ar")
                .arg(AUDIO_RATE.to_string())
                .arg("-ac")
                .arg("2");
        }

        if spec.video_codec == VideoCodec::Hevc && spec.output_format != OutputFormat::Mkv {
            command.arg("-tag:v").arg("hvc1");
        }
        if spec.output_format.supports_faststart() {
            command.arg("-movflags").arg("+faststart");
        }
        command
            .arg("-f")
            .arg(spec.output_format.muxer())
            .arg("-progress")
            .arg("pipe:1")
            .arg(output_path);

        run_with_progress(
            command,
            &self.ffmpeg,
            total_duration,
            RENDER_SHARE,
            100.0 - RENDER_SHARE,
            clip_count,
            clip_count,
            ExportStage::Concatenating,
            message,
            progress,
            cancel,
        )
        .await
    }

    /// Une los segmentos principales y compone encima las superposiciones
    /// (picture-in-picture) en una sola pasada de codificación.
    ///
    /// - Entrada 0: lista `concat` de los segmentos principales (video + audio).
    /// - Entradas 1..=N: segmentos de superposición ya escalados.
    /// - Entradas siguientes: clips de audio del timeline y de las superposiciones.
    #[allow(clippy::too_many_arguments)]
    async fn compose_with_overlays(
        &self,
        segments: &[PathBuf],
        overlay_jobs: &[ExportJob],
        overlay_segments: &[PathBuf],
        audio_jobs: &[ExportJob],
        work_dir: &Path,
        output_path: &Path,
        total_duration: f64,
        spec: &RenderSpec,
        progress: &ProgressCallback,
        cancel: &Arc<AtomicBool>,
    ) -> Result<()> {
        if segments.is_empty() || overlay_segments.len() != overlay_jobs.len() {
            return Err(AppError::Internal(
                "No hay segmentos que componer.".to_string(),
            ));
        }
        if cancel.load(Ordering::Relaxed) {
            return Err(AppError::ExportCancelled);
        }

        let mut list = String::new();
        for segment in segments {
            let name = segment
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or_else(|| AppError::Internal("Nombre de segmento inválido.".to_string()))?;
            list.push_str(&format!("file '{name}'\n"));
        }
        tokio::fs::write(work_dir.join("concat.txt"), list).await?;

        if let Some(parent) = output_path.parent() {
            if !parent.as_os_str().is_empty() {
                tokio::fs::create_dir_all(parent).await?;
            }
        }

        // Grafo de video: encadena un filtro `overlay` por cada superposición.
        let mut video_graph = String::new();
        let mut current = "0:v:0".to_string();
        for (index, job) in overlay_jobs.iter().enumerate() {
            let label = format!("ov{index}");
            let output = format!("v{index}");
            let start = job.clip.timeline_start.max(0.0);
            let (x, y) = overlay_position(&job.clip);
            video_graph.push_str(&format!(
                "[{input}:v:0]setpts=PTS+{start:.3}/TB[{label}];",
                input = index + 1
            ));
            video_graph.push_str(&format!(
                "[{current}][{label}]overlay=x='{x}':y='{y}':eof_action=pass[{output}];"
            ));
            current = output;
        }
        video_graph.push_str(&format!("[{current}]format=yuv420p[vout]"));

        let clip_count = segments.len();
        let message = "Componiendo superposiciones y audio…";
        let base_percent = 86.0;
        progress(ExportProgress {
            stage: ExportStage::Concatenating,
            percent: base_percent,
            clip_index: clip_count,
            clip_count,
            message: message.to_string(),
        });

        let mut command = build_command(&self.ffmpeg);
        command
            .current_dir(work_dir)
            .arg("-hide_banner")
            .arg("-loglevel")
            .arg("error")
            .arg("-nostdin")
            .arg("-nostats")
            .arg("-y")
            .arg("-f")
            .arg("concat")
            .arg("-safe")
            .arg("0")
            .arg("-i")
            .arg("concat.txt");
        for segment in overlay_segments {
            command.arg("-i").arg(segment);
        }
        for job in audio_jobs {
            command
                .arg("-ss")
                .arg(format!("{:.3}", job.clip.trim_start))
                .arg("-t")
                .arg(format!("{:.3}", job.clip.source_duration()))
                .arg("-i")
                .arg(&job.source);
        }

        let mut filter_complex = video_graph;
        if spec.include_audio && !audio_jobs.is_empty() {
            filter_complex.push(';');
            filter_complex.push_str(&build_timeline_mix_graph(
                audio_jobs,
                overlay_segments.len(),
            ));
        }
        command
            .arg("-filter_complex")
            .arg(&filter_complex)
            .arg("-map")
            .arg("[vout]");

        if !spec.include_audio {
            command.arg("-an");
        } else if audio_jobs.is_empty() {
            command.arg("-map").arg("0:a:0").arg("-c:a").arg("copy");
        } else {
            command
                .arg("-map")
                .arg("[mix]")
                .arg("-c:a")
                .arg("aac")
                .arg("-b:a")
                .arg(format!("{}k", spec.audio_bitrate))
                .arg("-ar")
                .arg(AUDIO_RATE.to_string())
                .arg("-ac")
                .arg("2");
        }

        command
            .arg("-c:v")
            .arg(spec.video_codec.encoder())
            .arg("-preset")
            .arg(&spec.preset)
            .arg("-crf")
            .arg(spec.crf.to_string())
            .arg("-pix_fmt")
            .arg("yuv420p")
            .arg("-t")
            .arg(format!("{total_duration:.3}"));
        if spec.video_codec == VideoCodec::Hevc && spec.output_format != OutputFormat::Mkv {
            command.arg("-tag:v").arg("hvc1");
        }
        if spec.output_format.supports_faststart() {
            command.arg("-movflags").arg("+faststart");
        }
        command
            .arg("-f")
            .arg(spec.output_format.muxer())
            .arg("-progress")
            .arg("pipe:1")
            .arg(output_path);

        run_with_progress(
            command,
            &self.ffmpeg,
            total_duration,
            base_percent,
            100.0 - base_percent,
            clip_count,
            clip_count,
            ExportStage::Concatenating,
            message,
            progress,
            cancel,
        )
        .await
    }
}

#[async_trait]
impl VideoEngine for FfmpegEngine {
    fn name(&self) -> &'static str {
        "ffmpeg-cli"
    }

    async fn status(&self) -> EngineStatus {
        self.engine_status().await
    }

    async fn probe(&self, path: &Path) -> Result<MediaAsset> {
        probe_media(&self.ffprobe, path).await
    }

    async fn generate_thumbnail(&self, source: &Path, at_secs: f64, output: &Path) -> Result<()> {
        self.make_thumbnail(source, at_secs, output).await
    }

    async fn export(&self, request: ExportRequest) -> Result<ExportResult> {
        self.run_export(request).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ClipPatch, ExportSettingsPatch, Project};

    fn plain_clip(speed: f64, volume: f64, muted: bool) -> Clip {
        Clip {
            id: "clip".into(),
            asset_id: "asset".into(),
            name: "demo".into(),
            timeline_start: 0.0,
            trim_start: 1.0,
            trim_end: 5.0,
            speed,
            volume,
            muted,
            voice_effect: VoiceEffect::None,
            rotation: 0,
            flip_h: false,
            flip_v: false,
            brightness: 0.0,
            contrast: 1.0,
            saturation: 1.0,
            fade_in: 0.0,
            fade_out: 0.0,
            overlay_start: 0.0,
            overlay_x: 75.0,
            overlay_y: 75.0,
            overlay_scale: 30.0,
            canvas_scale: 1.0,
            canvas_x: 0.0,
            canvas_y: 0.0,
            color_intensity: 1.0,
            voice_intensity: 1.0,
        }
    }

    fn spec_with(format: OutputFormat, codec: VideoCodec, include_audio: bool) -> RenderSpec {
        RenderSpec {
            width: 1080,
            height: 1920,
            fps: 30,
            crf: 23,
            preset: "veryfast".into(),
            video_codec: codec,
            audio_bitrate: 192,
            include_audio,
            mix_timeline_audio: false,
            output_format: format,
        }
    }

    fn spec() -> RenderSpec {
        spec_with(OutputFormat::Mp4, VideoCodec::H264, true)
    }

    #[test]
    fn atempo_chain_is_identity_at_normal_speed() {
        assert!(atempo_chain(1.0).is_empty());
    }

    #[test]
    fn atempo_chain_keeps_factors_within_supported_range() {
        for speed in [0.1, 0.25, 0.5, 1.5, 2.0, 4.0, 10.0] {
            let filters = atempo_chain(speed);
            let mut product = 1.0_f64;
            for filter in &filters {
                let value: f64 = filter
                    .trim_start_matches("atempo=")
                    .parse()
                    .expect("factor numérico");
                assert!(
                    (0.5..=2.0).contains(&value),
                    "factor fuera de rango: {value}"
                );
                product *= value;
            }
            assert!((product - speed).abs() < 1e-3, "{speed} => {product}");
        }
    }

    #[test]
    fn video_filter_scales_pads_and_applies_speed() {
        let filter = build_video_filter(&plain_clip(2.0, 1.0, false), &spec());
        assert!(filter.contains("setpts=(PTS-STARTPTS)/2.000000"));
        assert!(filter.contains("fps=30"));
        assert!(filter.contains("scale=1080:1920:force_original_aspect_ratio=decrease"));
        assert!(filter.contains("pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black"));
        assert!(filter.ends_with("format=yuv420p"));
        // Sin efectos no se añaden filtros de color, geometría ni fundido.
        assert!(!filter.contains("eq="));
        assert!(!filter.contains("transpose"));
        assert!(!filter.contains("fade="));
    }

    #[test]
    fn video_filter_applies_geometry_color_and_fades() {
        let mut clip = plain_clip(1.0, 1.0, false);
        clip.rotation = 90;
        clip.flip_h = true;
        clip.brightness = 0.1;
        clip.contrast = 1.2;
        clip.saturation = 1.4;
        clip.fade_in = 0.5;
        clip.fade_out = 1.0;
        let filter = build_video_filter(&clip, &spec());
        assert!(filter.contains("transpose=1"));
        assert!(filter.contains("hflip"));
        assert!(filter.contains("eq=brightness=0.100:contrast=1.200:saturation=1.400"));
        // Duración en el timeline = 4 s → el fundido de salida empieza en 3 s.
        assert!(filter.contains("fade=t=in:st=0:d=0.500"));
        assert!(filter.contains("fade=t=out:st=3.000:d=1.000"));
    }

    #[test]
    fn video_filter_rotates_180_and_270() {
        let mut clip = plain_clip(1.0, 1.0, false);
        clip.rotation = 180;
        let filter = build_video_filter(&clip, &spec());
        assert_eq!(filter.matches("transpose=1").count(), 2);

        clip.rotation = 270;
        let filter = build_video_filter(&clip, &spec());
        assert!(filter.contains("transpose=2"));
    }

    #[test]
    fn audio_filter_respects_mute_volume_and_fades() {
        let muted = build_audio_filter(&plain_clip(1.0, 1.5, true));
        assert!(muted.ends_with("volume=0.0000"));
        let mut clip = plain_clip(3.0, 1.5, false);
        clip.fade_in = 0.25;
        clip.fade_out = 0.5;
        let loud = build_audio_filter(&clip);
        // 4 s de origen a 3x → 1.333 s en el timeline; el fundido de salida empieza en 0.833 s.
        assert!(loud.contains("atempo=2.0,atempo=1.500000"));
        assert!(loud.contains("volume=1.5000"));
        assert!(loud.contains("afade=t=in:st=0:d=0.250"));
        assert!(loud.contains("afade=t=out:st=0.833:d=0.500"));
    }

    #[test]
    fn audio_filter_supports_boost_up_to_plus_20_db() {
        let boosted = build_audio_filter(&plain_clip(1.0, 10.0, false));
        assert!(boosted.contains("volume=10.0000"), "{boosted}");
        let cut = build_audio_filter(&plain_clip(1.0, 0.1, false));
        assert!(cut.contains("volume=0.1000"), "{cut}");
        // Por encima de +20 dB se limita al máximo permitido.
        let clamped = build_audio_filter(&plain_clip(1.0, 25.0, false));
        assert!(clamped.contains("volume=10.0000"), "{clamped}");
    }

    #[test]
    fn audio_filter_applies_each_voice_effect_and_trims_the_tail() {
        // Sin efecto no se añade ningún filtro de voz ni recorte extra.
        let plain = plain_clip(1.0, 1.0, false);
        let chain = build_audio_filter(&plain);
        assert!(!chain.contains("atrim="), "{chain}");

        let expected: [(VoiceEffect, &str); 8] = [
            (VoiceEffect::Grave, "bass=g=7.00:f=110"),
            (VoiceEffect::Aguda, "treble=g=6.00:f=2800"),
            (VoiceEffect::Telefono, "highpass=f=300,lowpass=f=3400"),
            (VoiceEffect::Radio, "asoftclip=type=tanh:threshold=0.60"),
            (VoiceEffect::Eco, "aecho=0.800:0.850:250|500:0.350|0.180"),
            (VoiceEffect::Cueva, "aecho=0.800:0.900:120|240|360"),
            (VoiceEffect::Coro, "chorus=0.700:0.900:55|70"),
            (VoiceEffect::Robot, "tremolo=f=30:d=0.900"),
        ];
        for (effect, needle) in expected {
            let mut clip = plain_clip(1.0, 1.0, false);
            clip.voice_effect = effect;
            let chain = build_audio_filter(&clip);
            assert!(chain.contains(needle), "{effect:?} => {chain}");
            // El clip dura 4 s en el timeline: la cola de eco/coro se recorta.
            assert!(
                chain.ends_with("atrim=duration=4.000,asetpts=PTS-STARTPTS"),
                "{effect:?} => {chain}"
            );
        }
    }

    #[test]
    fn video_filter_applies_color_intensity() {
        let mut clip = plain_clip(1.0, 1.0, false);
        clip.brightness = 0.2;
        clip.contrast = 1.5;
        clip.saturation = 2.0;
        clip.color_intensity = 0.5;
        let filter = build_video_filter(&clip, &spec());
        assert!(
            filter.contains("eq=brightness=0.100:contrast=1.250:saturation=1.500"),
            "{filter}"
        );
        // Intensidad 0: el color vuelve al original y no se añade `eq`.
        clip.color_intensity = 0.0;
        let neutral = build_video_filter(&clip, &spec());
        assert!(!neutral.contains("eq="), "{neutral}");
    }

    #[test]
    fn video_graph_composes_canvas_scale_and_position() {
        let mut clip = plain_clip(1.0, 1.0, false);
        // Sin transformación de lienzo el grafo es la cadena lineal con `pad`.
        let plain = build_video_graph(&clip, &spec());
        assert!(plain.starts_with("[0:v:0]"), "{plain}");
        assert!(plain.ends_with("[v]"), "{plain}");
        assert!(plain.contains("pad=1080:1920"), "{plain}");

        // Con escala y desplazamiento se compone sobre fondo negro con `overlay`.
        clip.canvas_scale = 0.8;
        clip.canvas_x = 12.5;
        clip.canvas_y = -25.0;
        clip.brightness = 0.1;
        let graph = build_video_graph(&clip, &spec());
        assert!(graph.contains("color=c=black:s=1080x1920:r=30"), "{graph}");
        assert!(graph.contains("trunc(iw*0.8000/2)*2"), "{graph}");
        assert!(
            graph.contains("overlay=x='(W-w)/2+W*(0.1250)':y='(H-h)/2+H*(-0.2500)'"),
            "{graph}"
        );
        // El color se aplica solo al video (antes de superponerlo sobre el negro).
        let eq_pos = graph.find("eq=brightness=0.100:contrast=1.000:saturation=1.000").expect("eq presente");
        let fg_end = graph.find("[fg]").expect("etiqueta fg");
        assert!(eq_pos < fg_end, "{graph}");
        assert!(graph.ends_with("format=yuv420p[v]"), "{graph}");
        assert!(!graph.contains("pad="), "{graph}");
    }

    #[test]
    fn voice_filter_scales_with_intensity_and_disables_at_zero() {
        let mut clip = plain_clip(1.0, 1.0, false);
        clip.voice_effect = VoiceEffect::Grave;
        clip.voice_intensity = 0.5;
        let chain = build_audio_filter(&clip);
        assert!(chain.contains("bass=g=3.50:f=110"), "{chain}");
        assert!(chain.contains("treble=g=-1.50:f=3200"), "{chain}");
        assert!(chain.contains("lowpass=f=14500"), "{chain}");

        // A intensidad 0 no se añade filtro de voz ni recorte de cola.
        clip.voice_intensity = 0.0;
        let plain = build_audio_filter(&clip);
        assert!(!plain.contains("bass="), "{plain}");
        assert!(!plain.contains("atrim="), "{plain}");

        // Eco al 50 %: menos repeticiones y más voz seca.
        clip.voice_effect = VoiceEffect::Eco;
        clip.voice_intensity = 0.5;
        let echo = build_audio_filter(&clip);
        assert!(
            echo.contains("aecho=0.900:0.425:250|500:0.175|0.090"),
            "{echo}"
        );
    }

    #[test]
    fn overlay_filter_scales_without_pad_and_positions() {
        let mut clip = plain_clip(1.0, 1.0, false);
        let mut landscape = spec();
        landscape.width = 1920;
        landscape.height = 1080;
        clip.overlay_scale = 30.0;
        let filter = build_overlay_video_filter(&clip, &landscape);
        // 30 % de 1920 = 576 px de ancho, alto proporcional (par) y sin relleno.
        assert!(filter.contains("scale=576:-2:flags=lanczos"), "{filter}");
        assert!(!filter.contains("pad="), "{filter}");
        assert!(filter.ends_with("format=yuv420p"));

        clip.overlay_x = 25.0;
        clip.overlay_y = 80.0;
        let (x, y) = overlay_position(&clip);
        assert_eq!(x, "(W-w)*0.2500");
        assert_eq!(y, "(H-h)*0.8000");

        // La escala se limita al rango válido (5–100 %).
        clip.overlay_scale = 500.0;
        assert_eq!(overlay_width(&clip, &landscape), 1920);
        clip.overlay_scale = 1.0;
        assert_eq!(overlay_width(&clip, &landscape), 96);
    }

    #[test]
    fn rational_parsing_handles_ntsc_rates_and_garbage() {
        assert!((parse_rational("30000/1001").unwrap() - 29.97).abs() < 0.01);
        assert_eq!(parse_rational("0/0"), None);
        assert_eq!(parse_rational("N/A"), None);
        assert_eq!(parse_positive(Some("12.5")), Some(12.5));
        assert_eq!(parse_positive(Some("N/A")), None);
    }

    // -----------------------------------------------------------------------
    // Pruebas de integración reales con FFmpeg (se omiten si no está instalado)
    // -----------------------------------------------------------------------

    /// Directorio temporal propio que se elimina al salir del ámbito.
    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Self {
            let path =
                std::env::temp_dir().join(format!("clipforge-test-{label}-{}", Uuid::new_v4()));
            std::fs::create_dir_all(&path).expect("crear directorio temporal");
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    async fn run_ffmpeg(engine: &FfmpegEngine, args: &[&str]) -> bool {
        let output = build_command(&engine.ffmpeg)
            .args(args)
            .output()
            .await
            .expect("ejecutar ffmpeg");
        if !output.status.success() {
            eprintln!(
                "ffmpeg {:?} falló: {}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
        }
        output.status.success()
    }

    /// Genera un proyecto con dos videos sintéticos (con y sin audio) y efectos.
    async fn sample_project(engine: &FfmpegEngine, dir: &Path) -> (FfmpegEngine, Project) {
        let first = dir.join("clip_a.mp4");
        let second = dir.join("clip_b.mp4");
        // 3 s, 640×360, 30 fps, con tono de audio.
        assert!(
            run_ffmpeg(
                engine,
                &[
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc2=size=640x360:rate=30:duration=3",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=440:sample_rate=48000:duration=3",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:a",
                    "aac",
                    "-shortest",
                    first.to_str().unwrap(),
                ],
            )
            .await,
            "generar clip_a.mp4"
        );
        // 2 s, 360×640, 25 fps, SIN audio.
        assert!(
            run_ffmpeg(
                engine,
                &[
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    "testsrc=size=360x640:rate=25:duration=2",
                    "-c:v",
                    "libx264",
                    "-preset",
                    "ultrafast",
                    "-pix_fmt",
                    "yuv420p",
                    "-an",
                    second.to_str().unwrap(),
                ],
            )
            .await,
            "generar clip_b.mp4"
        );

        let engine = FfmpegEngine::new();
        let mut project = Project::new("prueba de exportación");
        let asset_a = engine.probe(&first).await.expect("probe clip_a");
        let asset_b = engine.probe(&second).await.expect("probe clip_b");
        let (id_a, id_b) = (asset_a.id.clone(), asset_b.id.clone());
        project.assets.push(asset_a);
        project.assets.push(asset_b);
        let clip_a = project
            .add_clip_from_asset(&id_a, None)
            .expect("añadir clip_a");
        project
            .add_clip_from_asset(&id_b, None)
            .expect("añadir clip_b");

        // Efectos y edición variados sobre el primer clip.
        let patch = ClipPatch {
            trim_start: Some(0.5),
            trim_end: Some(2.5),
            speed: Some(1.5),
            volume: Some(0.8),
            voice_effect: Some(VoiceEffect::Radio),
            rotation: Some(90),
            flip_h: Some(true),
            brightness: Some(0.1),
            contrast: Some(1.1),
            saturation: Some(1.2),
            fade_in: Some(0.2),
            fade_out: Some(0.2),
            canvas_scale: Some(0.85),
            canvas_x: Some(10.0),
            canvas_y: Some(-5.0),
            color_intensity: Some(0.8),
            voice_intensity: Some(0.75),
            ..Default::default()
        };
        project
            .update_clip(&clip_a.id, patch)
            .expect("aplicar efectos");
        (engine, project)
    }

    #[tokio::test]
    async fn exports_real_mp4_with_effects_and_silent_clip() {
        let engine = FfmpegEngine::new();
        let status = engine.status().await;
        if !status.is_ready() {
            eprintln!("FFmpeg no disponible: prueba de exportación omitida");
            return;
        }
        let dir = TempDir::new("export-mp4");
        let (engine, mut project) = sample_project(&engine, &dir.0).await;
        // Dividir el primer clip por la mitad de su duración en el timeline (2 s / 1.5x).
        let first = project.tracks[0].clips[0].clone();
        let cut = first.timeline_start + first.timeline_duration() / 2.0;
        project.split_clip(&first.id, cut).expect("dividir clip");

        let output = dir.0.join("salida.mp4");
        let progress: ProgressCallback = Arc::new(|_update: ExportProgress| {});
        let result = engine
            .export(ExportRequest {
                project: project.clone(),
                output_path: output.clone(),
                progress,
                cancel: Arc::new(AtomicBool::new(false)),
                mix_timeline_audio: false,
            })
            .await
            .expect("exportar MP4");

        assert_eq!((result.width, result.height), (1920, 1080));
        assert!(
            result.file_size > 0,
            "el archivo exportado no puede estar vacío"
        );
        let info = engine.probe(&output).await.expect("probe salida");
        assert_eq!((info.width, info.height), (1920, 1080));
        assert_eq!(info.video_codec.as_deref(), Some("h264"));
        assert!(
            info.has_audio,
            "la salida debe tener audio (clip mudo sintetizado)"
        );
        assert_eq!(info.audio_codec.as_deref(), Some("aac"));
        // Duración esperada: (2 s / 1.5) + 2 s = 3.333 s.
        assert!(
            (info.duration - 3.333).abs() < 0.35,
            "duración inesperada: {}",
            info.duration
        );
    }

    #[tokio::test]
    async fn exports_with_picture_in_picture_overlay_and_boosted_volume() {
        let engine = FfmpegEngine::new();
        if !engine.status().await.is_ready() {
            eprintln!("FFmpeg no disponible: prueba de exportación omitida");
            return;
        }
        let dir = TempDir::new("export-overlay");
        let (engine, mut project) = sample_project(&engine, &dir.0).await;
        let overlay_asset = project.assets[1].id.clone();
        // Superponer el segundo video a partir del segundo 1, a 1/3 del ancho.
        let overlay = project
            .add_clip_from_asset_at(&overlay_asset, Some(TrackKind::Overlay), None, Some(1.0))
            .expect("añadir superposición");
        assert_eq!(overlay.timeline_start, 1.0);
        project
            .update_clip(
                &overlay.id,
                ClipPatch {
                    overlay_scale: Some(35.0),
                    overlay_x: Some(20.0),
                    overlay_y: Some(20.0),
                    ..Default::default()
                },
            )
            .expect("ajustar superposición");
        // Volumen al máximo (+20 dB): 10.0 lineal.
        let first_id = project.tracks[0].clips[0].id.clone();
        let boosted = project
            .update_clip(
                &first_id,
                ClipPatch {
                    volume: Some(10.0),
                    ..Default::default()
                },
            )
            .expect("subir volumen");
        assert_eq!(boosted.volume, 10.0);

        let output = dir.0.join("salida_overlay.mp4");
        let progress: ProgressCallback = Arc::new(|_update: ExportProgress| {});
        let result = engine
            .export(ExportRequest {
                project: project.clone(),
                output_path: output.clone(),
                progress,
                cancel: Arc::new(AtomicBool::new(false)),
                mix_timeline_audio: true,
            })
            .await
            .expect("exportar MP4 con superposición");

        assert_eq!((result.width, result.height), (1920, 1080));
        let info = engine.probe(&output).await.expect("probe salida overlay");
        assert_eq!((info.width, info.height), (1920, 1080));
        assert_eq!(info.video_codec.as_deref(), Some("h264"));
        assert!(
            info.has_audio,
            "la salida con superposición conserva el audio"
        );
        assert!(
            (info.duration - 3.333).abs() < 0.35,
            "duración inesperada: {}",
            info.duration
        );
    }

    #[tokio::test]
    async fn exports_mixing_timeline_audio_track() {
        let engine = FfmpegEngine::new();
        if !engine.status().await.is_ready() {
            eprintln!("FFmpeg no disponible: prueba de exportación omitida");
            return;
        }
        let dir = TempDir::new("export-mix");
        let (engine, mut project) = sample_project(&engine, &dir.0).await;

        // Pista de música sintética de 2 s añadida a la pista de audio.
        let music = dir.0.join("music.wav");
        assert!(
            run_ffmpeg(
                &engine,
                &[
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=frequency=880:sample_rate=48000:duration=2",
                    "-c:a",
                    "pcm_s16le",
                    music.to_str().unwrap(),
                ],
            )
            .await,
            "generar music.wav"
        );
        let audio_asset = engine.probe(&music).await.expect("probe music.wav");
        assert_eq!(audio_asset.kind, MediaKind::Audio);
        let audio_id = audio_asset.id.clone();
        project.assets.push(audio_asset);
        project
            .add_clip_from_asset(&audio_id, None)
            .expect("añadir clip de audio");

        let output = dir.0.join("salida_mezclada.mp4");
        let progress: ProgressCallback = Arc::new(|_update: ExportProgress| {});
        engine
            .export(ExportRequest {
                project: project.clone(),
                output_path: output.clone(),
                progress,
                cancel: Arc::new(AtomicBool::new(false)),
                mix_timeline_audio: true,
            })
            .await
            .expect("exportar MP4 con mezcla de audio");

        let info = engine.probe(&output).await.expect("probe salida mezclada");
        assert!(info.has_audio, "la salida mezclada debe conservar el audio");
        assert_eq!(info.audio_codec.as_deref(), Some("aac"));
        assert!(
            (info.duration - 3.333).abs() < 0.4,
            "duración inesperada tras mezclar: {}",
            info.duration
        );
    }

    #[tokio::test]
    async fn exports_other_formats_codecs_and_fps() {
        if std::env::var_os("CLIPFORGE_SLOW_TESTS").is_none() {
            eprintln!("CLIPFORGE_SLOW_TESTS no definido: prueba lenta omitida");
            return;
        }
        let probe_engine = FfmpegEngine::new();
        if !probe_engine.status().await.is_ready() {
            eprintln!("FFmpeg no disponible: prueba de exportación omitida");
            return;
        }
        let dir = TempDir::new("export-matrix");

        // MOV + H.265 (HEVC) + 9:16 + 24 fps + audio 128k.
        let (engine, mut project) = sample_project(&probe_engine, &dir.0).await;
        project
            .apply_export_patch(ExportSettingsPatch {
                aspect: Some(crate::models::AspectRatio::Portrait),
                fps: Some(24),
                codec: Some(VideoCodec::Hevc),
                format: Some(OutputFormat::Mov),
                audio_bitrate: Some(128),
                ..Default::default()
            })
            .expect("ajustes MOV/HEVC");
        let mov = dir.0.join("salida.mov");
        let progress: ProgressCallback = Arc::new(|_update: ExportProgress| {});
        engine
            .export(ExportRequest {
                project: project.clone(),
                output_path: mov.clone(),
                progress: progress.clone(),
                cancel: Arc::new(AtomicBool::new(false)),
                mix_timeline_audio: false,
            })
            .await
            .expect("exportar MOV HEVC");
        let mov_info = engine.probe(&mov).await.expect("probe MOV");
        assert_eq!((mov_info.width, mov_info.height), (1080, 1920));
        assert_eq!(mov_info.video_codec.as_deref(), Some("hevc"));
        assert!((mov_info.fps - 24.0).abs() < 0.2, "fps: {}", mov_info.fps);

        // MKV + H.264 + 1:1 + sin audio.
        project
            .apply_export_patch(ExportSettingsPatch {
                aspect: Some(crate::models::AspectRatio::Square),
                fps: Some(30),
                codec: Some(VideoCodec::H264),
                format: Some(OutputFormat::Mkv),
                include_audio: Some(false),
                ..Default::default()
            })
            .expect("ajustes MKV");
        let mkv = dir.0.join("salida.mkv");
        engine
            .export(ExportRequest {
                project,
                output_path: mkv.clone(),
                progress,
                cancel: Arc::new(AtomicBool::new(false)),
                mix_timeline_audio: false,
            })
            .await
            .expect("exportar MKV sin audio");
        let mkv_info = engine.probe(&mkv).await.expect("probe MKV");
        assert_eq!((mkv_info.width, mkv_info.height), (1080, 1080));
        assert_eq!(mkv_info.video_codec.as_deref(), Some("h264"));
        assert!(
            !mkv_info.has_audio,
            "la exportación sin audio no debe tener pista de audio"
        );
    }
}
