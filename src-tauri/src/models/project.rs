//! Modelo de dominio y persistencia del proyecto ClipForge.
//!
//! Un proyecto es un documento JSON (extensión `.clipforge`) que contiene:
//!
//! - [`MediaAsset`]: recursos importados (video/audio) con sus metadatos.
//! - [`Track`]: pistas en secuencia (video y audio). Cada [`Clip`] vive dentro de
//!   una pista y su posición en el timeline (`timeline_start`) **se deriva** del
//!   orden y de la duración efectiva de los clips anteriores
//!   (`(trim_end - trim_start) / speed`). Así, reordenar, recortar, dividir o
//!   cambiar la velocidad nunca deja huecos huérfanos en el timeline.
//! - [`ExportSettings`]: relación de aspecto (16:9 / 9:16), fps, CRF y preset.
//!
//! Todas las magnitudes de tiempo están en segundos (`f64`). Los identificadores
//! son UUID v4 en texto para mantener el JSON legible y estable.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Versión del esquema del archivo `.clipforge`.
pub const PROJECT_SCHEMA_VERSION: u32 = 1;
/// Duración mínima editable de un clip (segundos).
pub const MIN_CLIP_DURATION: f64 = 0.05;
/// Velocidad mínima admitida (cámara lenta 10x).
pub const MIN_SPEED: f64 = 0.1;
/// Velocidad máxima admitida (time-lapse 10x).
pub const MAX_SPEED: f64 = 10.0;
/// Ganancia máxima de volumen (10.0 = +20 dB).
pub const MAX_VOLUME: f64 = 10.0;
/// Ganancia mínima de volumen editable desde la interfaz (0.1 = -20 dB).
pub const MIN_VOLUME: f64 = 0.1;
/// Escala mínima de una superposición (porcentaje del ancho del cuadro).
pub const MIN_OVERLAY_SCALE: f64 = 5.0;
/// Escala máxima de una superposición (porcentaje del ancho del cuadro).
pub const MAX_OVERLAY_SCALE: f64 = 100.0;
/// Brillo máximo del filtro de color (rango `-1.0..=1.0`; 0 = sin cambio).
pub const MAX_BRIGHTNESS: f64 = 1.0;
/// Contraste máximo del filtro de color (1.0 = sin cambio).
pub const MAX_CONTRAST: f64 = 2.0;
/// Saturación máxima del filtro de color (1.0 = sin cambio).
pub const MAX_SATURATION: f64 = 3.0;
/// Escala mínima del video dentro del lienzo (1.0 = encaje original).
pub const MIN_CANVAS_SCALE: f64 = 0.1;
/// Escala máxima del video dentro del lienzo.
pub const MAX_CANVAS_SCALE: f64 = 3.0;
/// Desplazamiento máximo del video respecto al centro (porcentaje del cuadro).
pub const MAX_CANVAS_OFFSET: f64 = 100.0;
/// Intensidad máxima de un efecto configurable (1.0 = efecto completo).
pub const MAX_EFFECT_INTENSITY: f64 = 1.0;
/// Tolerancia para comparaciones de tiempo (1 ms).
pub const CLIP_EPSILON: f64 = 1e-3;

/// Identificador único (UUID v4 en formato texto).
pub type Id = String;

fn new_id() -> String {
    Uuid::new_v4().to_string()
}

fn now_unix() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn default_schema_version() -> u32 {
    PROJECT_SCHEMA_VERSION
}

fn default_project_name() -> String {
    "Proyecto sin título".to_string()
}

fn round_ms(value: f64) -> f64 {
    (value * 1000.0).round() / 1000.0
}

// ---------------------------------------------------------------------------
// Relación de aspecto
// ---------------------------------------------------------------------------

/// Relación de aspecto de salida del proyecto. Cada una tiene una resolución fija
/// orientada a redes sociales (horizontal, vertical, cuadrado, feed, clásico…).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum AspectRatio {
    /// 16:9 horizontal (1920×1080).
    #[default]
    Landscape,
    /// 9:16 vertical (1080×1920), pensado para Shorts / Reels / TikTok.
    Portrait,
    /// 1:1 cuadrado (1080×1080).
    Square,
    /// 4:5 vertical para feed (1080×1350).
    Feed,
    /// 4:3 clásico (1440×1080).
    Classic,
    /// 3:4 retrato (1080×1440).
    Tall,
}

impl AspectRatio {
    /// Todas las relaciones disponibles, en el orden en que se muestran en la UI.
    pub const ALL: [Self; 6] = [
        Self::Landscape,
        Self::Portrait,
        Self::Square,
        Self::Feed,
        Self::Classic,
        Self::Tall,
    ];

    /// Resolución de exportación asociada.
    pub const fn dimensions(self) -> (u32, u32) {
        match self {
            Self::Landscape => (1920, 1080),
            Self::Portrait => (1080, 1920),
            Self::Square => (1080, 1080),
            Self::Feed => (1080, 1350),
            Self::Classic => (1440, 1080),
            Self::Tall => (1080, 1440),
        }
    }

    /// Etiqueta corta para mensajes y UI.
    pub const fn label(self) -> &'static str {
        match self {
            Self::Landscape => "16:9",
            Self::Portrait => "9:16",
            Self::Square => "1:1",
            Self::Feed => "4:5",
            Self::Classic => "4:3",
            Self::Tall => "3:4",
        }
    }
}

// ---------------------------------------------------------------------------
// Efectos de voz
// ---------------------------------------------------------------------------

/// Filtro de voz aplicado al audio del clip (vista previa y exportación).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum VoiceEffect {
    /// Sin modificación.
    #[default]
    None,
    /// Voz más grave y cálida (refuerzo de graves y atenuación de agudos).
    Grave,
    /// Voz más aguda y brillante.
    Aguda,
    /// Timbre telefónico (banda estrecha 300–3400 Hz).
    Telefono,
    /// Voz de radio: banda estrecha, saturación suave y compresión.
    Radio,
    /// Eco clásico con dos repeticiones.
    Eco,
    /// Cueva: reverberación con varios reflejos y agudos apagados.
    Cueva,
    /// Coro: voz duplicada con ligeras desafinaciones.
    Coro,
    /// Robot: modulación metálica de la voz.
    Robot,
}

impl VoiceEffect {
    /// Todos los efectos disponibles, en el orden en que se muestran en la UI.
    pub const ALL: [Self; 9] = [
        Self::None,
        Self::Grave,
        Self::Aguda,
        Self::Telefono,
        Self::Radio,
        Self::Eco,
        Self::Cueva,
        Self::Coro,
        Self::Robot,
    ];

    /// Etiqueta corta para mensajes y UI.
    pub const fn label(self) -> &'static str {
        match self {
            Self::None => "Original",
            Self::Grave => "Grave",
            Self::Aguda => "Aguda",
            Self::Telefono => "Teléfono",
            Self::Radio => "Radio",
            Self::Eco => "Eco",
            Self::Cueva => "Cueva",
            Self::Coro => "Coro",
            Self::Robot => "Robot",
        }
    }
}

// ---------------------------------------------------------------------------
// Recursos multimedia
// ---------------------------------------------------------------------------

/// Naturaleza del recurso importado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MediaKind {
    Video,
    Audio,
}

/// Recurso multimedia importado al proyecto y ya analizado con `ffprobe`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaAsset {
    pub id: Id,
    /// Nombre visible (por defecto, el nombre del archivo).
    pub name: String,
    /// Ruta absoluta al archivo original; nunca se modifica ni se copia.
    pub path: String,
    pub kind: MediaKind,
    /// Duración total del archivo en segundos.
    pub duration: f64,
    /// Ancho del stream de video en píxeles (0 para audio).
    #[serde(default)]
    pub width: u32,
    /// Alto del stream de video en píxeles (0 para audio).
    #[serde(default)]
    pub height: u32,
    /// Fotogramas por segundo (0.0 para audio).
    #[serde(default)]
    pub fps: f64,
    /// Códec de video detectado (p. ej. `h264`, `hevc`).
    #[serde(default)]
    pub video_codec: Option<String>,
    /// Códec de audio detectado (p. ej. `aac`).
    #[serde(default)]
    pub audio_codec: Option<String>,
    /// `true` si el archivo tiene al menos un stream de audio.
    #[serde(default)]
    pub has_audio: bool,
    /// Ruta a la miniatura JPEG en la caché de la app (`None` si es audio o falló).
    #[serde(default)]
    pub thumbnail_path: Option<String>,
    /// Tamaño del archivo en bytes.
    #[serde(default)]
    pub file_size: u64,
    /// Instante (s) del archivo usado para generar la miniatura.
    #[serde(default)]
    pub thumbnail_time: f64,
}

impl MediaAsset {
    /// `true` si el recurso aporta imagen a la pista de video.
    pub fn is_visual(&self) -> bool {
        self.kind == MediaKind::Video
    }
}

/// Longitud máxima del texto superpuesto (caracteres).
pub const MAX_TEXT_LENGTH: usize = 500;

fn default_text_x() -> f64 {
    50.0
}

fn default_text_y() -> f64 {
    80.0
}

/// Texto superpuesto sobre todo el video exportado.
///
/// `x` e `y` son el centro del texto en porcentaje del ancho y alto del cuadro
/// (0–100), igual que en la vista previa.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TextOverlay {
    #[serde(default)]
    pub text: String,
    #[serde(default = "default_text_x")]
    pub x: f64,
    #[serde(default = "default_text_y")]
    pub y: f64,
}

impl TextOverlay {
    /// Normaliza el texto (recorta extremos, unifica saltos de línea) y las
    /// coordenadas (finitas y dentro de 0–100). Devuelve `None` si queda vacío.
    pub fn sanitized(self) -> Option<Self> {
        let text: String = self
            .text
            .replace("\r\n", "\n")
            .replace('\r', "\n")
            .trim()
            .chars()
            .take(MAX_TEXT_LENGTH)
            .collect();
        if text.is_empty() {
            return None;
        }
        let x = if self.x.is_finite() {
            self.x.clamp(0.0, 100.0)
        } else {
            default_text_x()
        };
        let y = if self.y.is_finite() {
            self.y.clamp(0.0, 100.0)
        } else {
            default_text_y()
        };
        Some(Self { text, x, y })
    }
}

// ---------------------------------------------------------------------------
// Clips y pistas
// ---------------------------------------------------------------------------

/// Tipo de pista del timeline.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrackKind {
    Video,
    /// Videos superpuestos (picture-in-picture) sobre el video principal.
    Overlay,
    Audio,
}

impl TrackKind {
    /// Una pista de video o superposición solo admite videos; una de audio, audio.
    pub fn accepts(self, asset_kind: MediaKind) -> bool {
        matches!(
            (self, asset_kind),
            (Self::Video, MediaKind::Video)
                | (Self::Overlay, MediaKind::Video)
                | (Self::Audio, MediaKind::Audio)
        )
    }

    /// `true` si la pista aporta imagen a la composición.
    pub fn is_visual(self) -> bool {
        matches!(self, Self::Video | Self::Overlay)
    }

    /// Nombre por defecto de la pista.
    pub const fn default_name(self) -> &'static str {
        match self {
            Self::Video => "Video principal",
            Self::Overlay => "Superposición",
            Self::Audio => "Audio",
        }
    }
}

/// Un clip es una ventana `[trim_start, trim_end]` de un recurso, colocada en
/// secuencia dentro de su pista, con velocidad y volumen propios.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Clip {
    pub id: Id,
    /// Recurso del que proviene el clip.
    pub asset_id: Id,
    /// Nombre visible del clip en el timeline.
    pub name: String,
    /// Posición de inicio en el timeline (s). **Derivada**: la recalcula
    /// [`Track::recompute`] a partir del orden de los clips.
    #[serde(default)]
    pub timeline_start: f64,
    /// Segundo (en el archivo original) donde empieza el clip.
    pub trim_start: f64,
    /// Segundo (en el archivo original) donde termina el clip.
    pub trim_end: f64,
    /// Multiplicador de velocidad: 0.5 = mitad de velocidad, 2.0 = doble.
    #[serde(default = "default_speed")]
    pub speed: f64,
    /// Ganancia lineal de volumen: 0.0 = silencio, 1.0 = original, 10.0 = +20 dB.
    #[serde(default = "default_volume")]
    pub volume: f64,
    /// Silencia el clip por completo sin perder el valor de `volume`.
    #[serde(default)]
    pub muted: bool,
    /// Efecto de voz aplicado al audio del clip (`none` = original).
    #[serde(default)]
    pub voice_effect: VoiceEffect,
    /// Rotación en sentido horario: 0, 90, 180 o 270 grados.
    #[serde(default)]
    pub rotation: i32,
    /// Espejo horizontal.
    #[serde(default)]
    pub flip_h: bool,
    /// Espejo vertical.
    #[serde(default)]
    pub flip_v: bool,
    /// Brillo del filtro de color (`-1.0..=1.0`, 0 = original).
    #[serde(default)]
    pub brightness: f64,
    /// Contraste del filtro de color (`0.0..=2.0`, 1.0 = original).
    #[serde(default = "default_contrast")]
    pub contrast: f64,
    /// Saturación del filtro de color (`0.0..=3.0`, 1.0 = original).
    #[serde(default = "default_saturation")]
    pub saturation: f64,
    /// Fundido de entrada desde negro (segundos del timeline).
    #[serde(default)]
    pub fade_in: f64,
    /// Fundido de salida a negro (segundos del timeline).
    #[serde(default)]
    pub fade_out: f64,
    /// Instante del timeline (s) donde empieza el clip en una pista de superposición.
    /// En las pistas de video/audio la posición se deriva del orden (`timeline_start`).
    #[serde(default)]
    pub overlay_start: f64,
    /// Centro horizontal de la superposición en porcentaje del cuadro (`0..=100`).
    #[serde(default = "default_overlay_x")]
    pub overlay_x: f64,
    /// Centro vertical de la superposición en porcentaje del cuadro (`0..=100`).
    #[serde(default = "default_overlay_y")]
    pub overlay_y: f64,
    /// Ancho de la superposición en porcentaje del ancho del cuadro (`5..=100`).
    #[serde(default = "default_overlay_scale")]
    pub overlay_scale: f64,
    /// Escala del video dentro del lienzo (`0.1..=3.0`, 1.0 = encaje original).
    #[serde(default = "default_canvas_scale")]
    pub canvas_scale: f64,
    /// Desplazamiento horizontal del video en % del ancho del cuadro (`-100..=100`).
    #[serde(default)]
    pub canvas_x: f64,
    /// Desplazamiento vertical del video en % del alto del cuadro (`-100..=100`).
    #[serde(default)]
    pub canvas_y: f64,
    /// Intensidad del ajuste de color (`0.0..=1.0`, 1.0 = efecto completo).
    #[serde(default = "default_effect_intensity")]
    pub color_intensity: f64,
    /// Intensidad del modificador de voz (`0.0..=1.0`, 1.0 = efecto completo).
    #[serde(default = "default_effect_intensity")]
    pub voice_intensity: f64,
}

fn default_canvas_scale() -> f64 {
    1.0
}

fn default_effect_intensity() -> f64 {
    1.0
}

fn default_overlay_x() -> f64 {
    75.0
}

fn default_overlay_y() -> f64 {
    75.0
}

fn default_overlay_scale() -> f64 {
    30.0
}

fn default_speed() -> f64 {
    1.0
}

fn default_volume() -> f64 {
    1.0
}

fn default_contrast() -> f64 {
    1.0
}

fn default_saturation() -> f64 {
    1.0
}

/// Ajusta unos grados cualesquiera al múltiplo de 90° más cercano en `0..360`.
pub fn normalize_rotation(degrees: i32) -> i32 {
    let snapped = ((f64::from(degrees) / 90.0).round() as i64) * 90;
    snapped.rem_euclid(360) as i32
}

impl Clip {
    /// Crea un clip con el recurso completo, velocidad 1x y volumen original.
    pub fn new(asset: &MediaAsset) -> Self {
        Self {
            id: new_id(),
            asset_id: asset.id.clone(),
            name: asset.name.clone(),
            timeline_start: 0.0,
            trim_start: 0.0,
            trim_end: asset.duration,
            speed: 1.0,
            volume: 1.0,
            muted: false,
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
            overlay_x: default_overlay_x(),
            overlay_y: default_overlay_y(),
            overlay_scale: default_overlay_scale(),
            canvas_scale: default_canvas_scale(),
            canvas_x: 0.0,
            canvas_y: 0.0,
            color_intensity: default_effect_intensity(),
            voice_intensity: default_effect_intensity(),
        }
    }

    /// Escala del lienzo saneada (`MIN_CANVAS_SCALE..=MAX_CANVAS_SCALE`).
    pub fn safe_canvas_scale(&self) -> f64 {
        if self.canvas_scale.is_finite() {
            self.canvas_scale.clamp(MIN_CANVAS_SCALE, MAX_CANVAS_SCALE)
        } else {
            1.0
        }
    }

    /// `true` si el video tiene escala o posición personalizadas dentro del lienzo.
    pub fn has_canvas_transform(&self) -> bool {
        (self.safe_canvas_scale() - 1.0).abs() > 1e-6
            || (self.canvas_x.is_finite() && self.canvas_x.abs() > 1e-6)
            || (self.canvas_y.is_finite() && self.canvas_y.abs() > 1e-6)
    }

    /// Intensidad saneada del ajuste de color (`0.0..=1.0`).
    pub fn safe_color_intensity(&self) -> f64 {
        if self.color_intensity.is_finite() {
            self.color_intensity.clamp(0.0, MAX_EFFECT_INTENSITY)
        } else {
            1.0
        }
    }

    /// Intensidad saneada del modificador de voz (`0.0..=1.0`).
    pub fn safe_voice_intensity(&self) -> f64 {
        if self.voice_intensity.is_finite() {
            self.voice_intensity.clamp(0.0, MAX_EFFECT_INTENSITY)
        } else {
            1.0
        }
    }

    /// Ajustes de color efectivos tras aplicar `color_intensity`:
    /// `(brillo, contraste, saturación)`. Con intensidad 0 devuelve los neutros.
    pub fn effective_color(&self) -> (f64, f64, f64) {
        let k = self.safe_color_intensity();
        let brightness = if self.brightness.is_finite() { self.brightness } else { 0.0 };
        let contrast = if self.contrast.is_finite() { self.contrast } else { 1.0 };
        let saturation = if self.saturation.is_finite() { self.saturation } else { 1.0 };
        let round3 = |value: f64| (value * 1000.0).round() / 1000.0;
        let round2 = |value: f64| (value * 100.0).round() / 100.0;
        (
            round3(brightness * k),
            round2(1.0 + (contrast - 1.0) * k),
            round2(1.0 + (saturation - 1.0) * k),
        )
    }

    /// `true` si el clip tiene algún ajuste de color/brillo/saturación distinto del original.
    pub fn has_color_adjustments(&self) -> bool {
        if self.safe_color_intensity() <= 1e-9 {
            return false;
        }
        self.brightness.abs() > 1e-9
            || (self.contrast - 1.0).abs() > 1e-9
            || (self.saturation - 1.0).abs() > 1e-9
    }

    /// `true` si el clip tiene rotación o espejo aplicados.
    pub fn has_geometry_effects(&self) -> bool {
        self.rotation.rem_euclid(360) != 0 || self.flip_h || self.flip_v
    }

    /// `true` si el clip tiene un efecto de voz distinto del original (y audible).
    pub fn has_voice_effect(&self) -> bool {
        self.voice_effect != VoiceEffect::None && self.safe_voice_intensity() > 1e-9
    }

    /// `true` si el clip tiene cualquier efecto visual (geometría, color, lienzo o fundido).
    pub fn has_visual_effects(&self) -> bool {
        self.has_geometry_effects()
            || self.has_color_adjustments()
            || self.has_canvas_transform()
            || self.fade_in > 1e-9
            || self.fade_out > 1e-9
    }

    /// Reajusta `fade_in` y `fade_out` para que quepan en la duración actual del
    /// clip en el timeline (suma ≤ duración). Se llama tras cambiar recorte o velocidad.
    pub fn clamp_fades(&mut self) {
        let duration = self.timeline_duration().max(0.0);
        let mut fade_in = if self.fade_in.is_finite() {
            self.fade_in.clamp(0.0, duration)
        } else {
            0.0
        };
        let mut fade_out = if self.fade_out.is_finite() {
            self.fade_out.clamp(0.0, duration)
        } else {
            0.0
        };
        let total = fade_in + fade_out;
        if total > duration && total > 0.0 {
            let factor = duration / total;
            fade_in *= factor;
            fade_out *= factor;
        }
        // Se redondea hacia abajo al milisegundo para no superar nunca la duración.
        self.fade_in = (fade_in * 1000.0).floor().max(0.0) / 1000.0;
        self.fade_out = (fade_out * 1000.0).floor().max(0.0) / 1000.0;
    }

    /// Velocidad saneada (siempre dentro de `[MIN_SPEED, MAX_SPEED]`).
    pub fn safe_speed(&self) -> f64 {
        if self.speed.is_finite() && self.speed > 0.0 {
            self.speed.clamp(MIN_SPEED, MAX_SPEED)
        } else {
            1.0
        }
    }

    /// Duración del clip medida en el archivo original.
    pub fn source_duration(&self) -> f64 {
        (self.trim_end - self.trim_start).max(0.0)
    }

    /// Duración que el clip ocupa en el timeline (la velocidad la comprime/estira).
    pub fn timeline_duration(&self) -> f64 {
        self.source_duration() / self.safe_speed()
    }

    /// Instante del timeline en que termina el clip.
    pub fn timeline_end(&self) -> f64 {
        self.timeline_start + self.timeline_duration()
    }

    /// Convierte un instante del archivo original a instante del timeline.
    pub fn source_to_timeline(&self, source_time: f64) -> f64 {
        self.timeline_start + (source_time - self.trim_start) / self.safe_speed()
    }

    /// Convierte un instante del timeline a instante del archivo original.
    pub fn timeline_to_source(&self, timeline_time: f64) -> f64 {
        self.trim_start + (timeline_time - self.timeline_start) * self.safe_speed()
    }

    /// `true` si el instante del timeline cae dentro del clip.
    pub fn contains_timeline_time(&self, timeline_time: f64) -> bool {
        timeline_time >= self.timeline_start && timeline_time < self.timeline_end()
    }

    /// Comprueba las invariantes del clip frente a su recurso.
    pub fn validate_against(&self, asset: &MediaAsset) -> Result<(), String> {
        if !self.trim_start.is_finite() || !self.trim_end.is_finite() {
            return Err("los tiempos de recorte no son números finitos".into());
        }
        if self.trim_start < -CLIP_EPSILON {
            return Err("trim_start no puede ser negativo".into());
        }
        if self.trim_end > asset.duration + CLIP_EPSILON {
            return Err(format!(
                "trim_end ({:.3}s) supera la duración del recurso ({:.3}s)",
                self.trim_end, asset.duration
            ));
        }
        if self.source_duration() < MIN_CLIP_DURATION - CLIP_EPSILON {
            return Err(format!(
                "la duración del clip es menor al mínimo de {MIN_CLIP_DURATION}s"
            ));
        }
        if !self.speed.is_finite()
            || self.speed < MIN_SPEED - CLIP_EPSILON
            || self.speed > MAX_SPEED + CLIP_EPSILON
        {
            return Err(format!(
                "velocidad fuera de rango ({MIN_SPEED}x–{MAX_SPEED}x)"
            ));
        }
        if !self.volume.is_finite() || self.volume < 0.0 || self.volume > MAX_VOLUME + CLIP_EPSILON
        {
            return Err(format!("volumen fuera de rango (0.0–{MAX_VOLUME})"));
        }
        if !self.overlay_start.is_finite() || self.overlay_start < -CLIP_EPSILON {
            return Err("overlay_start no puede ser negativo".into());
        }
        if !self.overlay_x.is_finite()
            || self.overlay_x < -CLIP_EPSILON
            || self.overlay_x > 100.0 + CLIP_EPSILON
        {
            return Err("overlay_x fuera de rango (0–100)".into());
        }
        if !self.overlay_y.is_finite()
            || self.overlay_y < -CLIP_EPSILON
            || self.overlay_y > 100.0 + CLIP_EPSILON
        {
            return Err("overlay_y fuera de rango (0–100)".into());
        }
        if !self.overlay_scale.is_finite()
            || self.overlay_scale < MIN_OVERLAY_SCALE - CLIP_EPSILON
            || self.overlay_scale > MAX_OVERLAY_SCALE + CLIP_EPSILON
        {
            return Err(format!(
                "overlay_scale fuera de rango ({MIN_OVERLAY_SCALE}–{MAX_OVERLAY_SCALE})"
            ));
        }
        if !matches!(self.rotation, 0 | 90 | 180 | 270) {
            return Err(format!("rotación no válida ({}°)", self.rotation));
        }
        if !self.brightness.is_finite() || self.brightness.abs() > MAX_BRIGHTNESS + CLIP_EPSILON {
            return Err(format!(
                "brillo fuera de rango (-{MAX_BRIGHTNESS}–{MAX_BRIGHTNESS})"
            ));
        }
        if !self.contrast.is_finite()
            || self.contrast < -CLIP_EPSILON
            || self.contrast > MAX_CONTRAST + CLIP_EPSILON
        {
            return Err(format!("contraste fuera de rango (0.0–{MAX_CONTRAST})"));
        }
        if !self.saturation.is_finite()
            || self.saturation < -CLIP_EPSILON
            || self.saturation > MAX_SATURATION + CLIP_EPSILON
        {
            return Err(format!("saturación fuera de rango (0.0–{MAX_SATURATION})"));
        }
        if !self.canvas_scale.is_finite()
            || self.canvas_scale < MIN_CANVAS_SCALE - CLIP_EPSILON
            || self.canvas_scale > MAX_CANVAS_SCALE + CLIP_EPSILON
        {
            return Err(format!(
                "escala de lienzo fuera de rango ({MIN_CANVAS_SCALE}–{MAX_CANVAS_SCALE})"
            ));
        }
        if !self.canvas_x.is_finite()
            || self.canvas_x < -MAX_CANVAS_OFFSET - CLIP_EPSILON
            || self.canvas_x > MAX_CANVAS_OFFSET + CLIP_EPSILON
        {
            return Err(format!(
                "posición horizontal del lienzo fuera de rango (-{MAX_CANVAS_OFFSET}–{MAX_CANVAS_OFFSET})"
            ));
        }
        if !self.canvas_y.is_finite()
            || self.canvas_y < -MAX_CANVAS_OFFSET - CLIP_EPSILON
            || self.canvas_y > MAX_CANVAS_OFFSET + CLIP_EPSILON
        {
            return Err(format!(
                "posición vertical del lienzo fuera de rango (-{MAX_CANVAS_OFFSET}–{MAX_CANVAS_OFFSET})"
            ));
        }
        if !self.color_intensity.is_finite()
            || self.color_intensity < -CLIP_EPSILON
            || self.color_intensity > MAX_EFFECT_INTENSITY + CLIP_EPSILON
        {
            return Err(format!(
                "intensidad del color fuera de rango (0.0–{MAX_EFFECT_INTENSITY})"
            ));
        }
        if !self.voice_intensity.is_finite()
            || self.voice_intensity < -CLIP_EPSILON
            || self.voice_intensity > MAX_EFFECT_INTENSITY + CLIP_EPSILON
        {
            return Err(format!(
                "intensidad de voz fuera de rango (0.0–{MAX_EFFECT_INTENSITY})"
            ));
        }
        if !self.fade_in.is_finite()
            || !self.fade_out.is_finite()
            || self.fade_in < 0.0
            || self.fade_out < 0.0
        {
            return Err("los fundidos deben ser números positivos".into());
        }
        if self.fade_in + self.fade_out > self.timeline_duration() + CLIP_EPSILON {
            return Err("la suma de los fundidos supera la duración del clip".into());
        }
        if !self.timeline_start.is_finite() || self.timeline_start < -CLIP_EPSILON {
            return Err("timeline_start inválido".into());
        }
        Ok(())
    }
}

/// Cambios parciales que el frontend puede aplicar a un clip.
/// Los campos ausentes (`None`) conservan su valor actual.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct ClipPatch {
    pub trim_start: Option<f64>,
    pub trim_end: Option<f64>,
    pub speed: Option<f64>,
    pub volume: Option<f64>,
    pub muted: Option<bool>,
    pub voice_effect: Option<VoiceEffect>,
    pub name: Option<String>,
    pub rotation: Option<i32>,
    pub flip_h: Option<bool>,
    pub flip_v: Option<bool>,
    pub brightness: Option<f64>,
    pub contrast: Option<f64>,
    pub saturation: Option<f64>,
    pub fade_in: Option<f64>,
    pub fade_out: Option<f64>,
    pub overlay_start: Option<f64>,
    pub overlay_x: Option<f64>,
    pub overlay_y: Option<f64>,
    pub overlay_scale: Option<f64>,
    pub canvas_scale: Option<f64>,
    pub canvas_x: Option<f64>,
    pub canvas_y: Option<f64>,
    pub color_intensity: Option<f64>,
    pub voice_intensity: Option<f64>,
}

/// Pista del timeline: una secuencia ordenada de clips sin huecos.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Track {
    pub id: Id,
    pub kind: TrackKind,
    pub name: String,
    /// Silencia toda la pista (útil para la pista de audio).
    #[serde(default)]
    pub muted: bool,
    /// Una pista bloqueada rechaza modificaciones (edición, reordenado, borrado).
    #[serde(default)]
    pub locked: bool,
    #[serde(default)]
    pub clips: Vec<Clip>,
}

impl Track {
    /// Crea una pista vacía con nombre por defecto.
    pub fn new(kind: TrackKind) -> Self {
        Self {
            id: new_id(),
            kind,
            name: kind.default_name().to_string(),
            muted: false,
            locked: false,
            clips: Vec::new(),
        }
    }

    /// Recalcula `timeline_start` de cada clip.
    ///
    /// - Pistas de video/audio: secuencia contigua según orden y duración efectiva.
    /// - Pista de superposición: cada clip se coloca libremente en `overlay_start`.
    pub fn recompute(&mut self) {
        if self.kind == TrackKind::Overlay {
            for clip in &mut self.clips {
                clip.timeline_start = round_ms(clip.overlay_start.max(0.0));
            }
            return;
        }
        let mut cursor = 0.0;
        for clip in &mut self.clips {
            clip.timeline_start = round_ms(cursor);
            cursor += clip.timeline_duration();
        }
    }

    /// Duración total de la pista (fin del clip más lejano).
    pub fn duration(&self) -> f64 {
        self.clips
            .iter()
            .map(Clip::timeline_end)
            .fold(0.0, f64::max)
    }

    /// Busca el clip que ocupa un instante del timeline.
    pub fn clip_at(&self, timeline_time: f64) -> Option<&Clip> {
        self.clips
            .iter()
            .find(|c| c.contains_timeline_time(timeline_time))
    }

    /// Posición `(pista, clip)` de un clip por id.
    pub fn position_of(&self, clip_id: &str) -> Option<usize> {
        self.clips.iter().position(|c| c.id == clip_id)
    }
}

// ---------------------------------------------------------------------------
// Ajustes de exportación
// ---------------------------------------------------------------------------

/// Formato de contenedor del archivo exportado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum OutputFormat {
    /// MP4 (H.264/H.265 + AAC): máxima compatibilidad.
    #[default]
    Mp4,
    /// MOV (QuickTime): ideal para editores y ecosistema Apple.
    Mov,
    /// MKV (Matroska): contenedor abierto y flexible.
    Mkv,
}

impl OutputFormat {
    /// Todas las opciones, en orden de UI.
    pub const ALL: [Self; 3] = [Self::Mp4, Self::Mov, Self::Mkv];

    /// Extensión canónica del archivo (sin punto).
    pub const fn extension(self) -> &'static str {
        match self {
            Self::Mp4 => "mp4",
            Self::Mov => "mov",
            Self::Mkv => "mkv",
        }
    }

    /// Nombre del muxer de FFmpeg (`-f`) para forzar el contenedor aunque la ruta
    /// tenga otra extensión.
    pub const fn muxer(self) -> &'static str {
        match self {
            Self::Mp4 => "mp4",
            Self::Mov => "mov",
            Self::Mkv => "matroska",
        }
    }

    /// Etiqueta corta para mensajes y UI.
    pub const fn label(self) -> &'static str {
        match self {
            Self::Mp4 => "MP4",
            Self::Mov => "MOV",
            Self::Mkv => "MKV",
        }
    }

    /// MP4 y MOV admiten `-movflags +faststart` (índice al principio del archivo).
    pub const fn supports_faststart(self) -> bool {
        !matches!(self, Self::Mkv)
    }
}

/// Códec de video de la exportación.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum VideoCodec {
    /// H.264 / AVC (`libx264`): compatible con prácticamente todo.
    #[default]
    H264,
    /// H.265 / HEVC (`libx265`): mejor compresión, más lento de codificar.
    Hevc,
}

impl VideoCodec {
    /// Todas las opciones, en orden de UI.
    pub const ALL: [Self; 2] = [Self::H264, Self::Hevc];

    /// Etiqueta corta para mensajes y UI.
    pub const fn label(self) -> &'static str {
        match self {
            Self::H264 => "H.264",
            Self::Hevc => "H.265 (HEVC)",
        }
    }

    /// Nombre del encoder de FFmpeg.
    pub const fn encoder(self) -> &'static str {
        match self {
            Self::H264 => "libx264",
            Self::Hevc => "libx265",
        }
    }
}

/// Bitrates de audio AAC admitidos (kbps).
pub const AUDIO_BITRATES: [u32; 5] = [96, 128, 192, 256, 320];

/// Ajustes de exportación del proyecto (se guardan dentro del `.clipforge`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ExportSettings {
    /// Relación de aspecto / resolución de salida (16:9, 9:16, 1:1, 4:5, 4:3, 3:4).
    pub aspect: AspectRatio,
    /// Fotogramas por segundo de salida.
    pub fps: u32,
    /// Calidad del códec (0 = máxima calidad, 51 = peor). 18–28 es el rango útil.
    pub crf: u8,
    /// Preset de codificación (ultrafast … veryslow).
    pub preset: String,
    /// Contenedor de salida: MP4, MOV o MKV.
    pub format: OutputFormat,
    /// Códec de video: H.264 o H.265 (HEVC).
    pub codec: VideoCodec,
    /// Bitrate del audio AAC en kbps (ver [`AUDIO_BITRATES`]).
    pub audio_bitrate: u32,
    /// Si es `false`, el video exportado no lleva pista de audio.
    pub include_audio: bool,
    pub mix_timeline_audio: bool,
}

impl Default for ExportSettings {
    fn default() -> Self {
        Self {
            aspect: AspectRatio::Landscape,
            fps: 30,
            crf: 23,
            preset: "veryfast".to_string(),
            format: OutputFormat::Mp4,
            codec: VideoCodec::H264,
            audio_bitrate: 192,
            include_audio: true,
            mix_timeline_audio: true,
        }
    }
}

/// Presets de codificación aceptados por libx264/libx265.
pub const X264_PRESETS: [&str; 9] = [
    "ultrafast",
    "superfast",
    "veryfast",
    "faster",
    "fast",
    "medium",
    "slow",
    "slower",
    "veryslow",
];

impl ExportSettings {
    /// Resolución de salida asociada a la relación de aspecto.
    pub const fn resolution(&self) -> (u32, u32) {
        self.aspect.dimensions()
    }

    /// Valida los ajustes antes de pasarlos a FFmpeg.
    pub fn validate(&self) -> Result<(), String> {
        if !(1..=120).contains(&self.fps) {
            return Err(format!("fps fuera de rango (1–120): {}", self.fps));
        }
        if self.crf > 51 {
            return Err(format!("CRF fuera de rango (0–51): {}", self.crf));
        }
        if !X264_PRESETS.contains(&self.preset.as_str()) {
            return Err(format!(
                "preset de codificación no válido: '{}'",
                self.preset
            ));
        }
        if !AUDIO_BITRATES.contains(&self.audio_bitrate) {
            return Err(format!(
                "bitrate de audio no admitido: {} kbps (válidos: {:?})",
                self.audio_bitrate, AUDIO_BITRATES
            ));
        }
        Ok(())
    }
}

/// Cambios parciales de los ajustes de exportación.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct ExportSettingsPatch {
    pub aspect: Option<AspectRatio>,
    pub fps: Option<u32>,
    pub crf: Option<u8>,
    pub preset: Option<String>,
    pub format: Option<OutputFormat>,
    pub codec: Option<VideoCodec>,
    pub audio_bitrate: Option<u32>,
    pub include_audio: Option<bool>,
    pub mix_timeline_audio: Option<bool>,
}

// ---------------------------------------------------------------------------
// Proyecto
// ---------------------------------------------------------------------------

fn default_tracks() -> Vec<Track> {
    vec![
        Track::new(TrackKind::Video),
        Track::new(TrackKind::Overlay),
        Track::new(TrackKind::Audio),
    ]
}

/// Documento raíz del proyecto ClipForge.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Project {
    /// Versión del esquema (para migraciones futuras).
    #[serde(default = "default_schema_version")]
    pub schema_version: u32,
    #[serde(default = "new_id")]
    pub id: Id,
    #[serde(default = "default_project_name")]
    pub name: String,
    /// Marca de tiempo UNIX (segundos) de creación.
    #[serde(default = "now_unix")]
    pub created_at: u64,
    /// Marca de tiempo UNIX (segundos) de la última modificación.
    #[serde(default = "now_unix")]
    pub modified_at: u64,
    /// Recursos importados al proyecto.
    #[serde(default)]
    pub assets: Vec<MediaAsset>,
    /// Pistas del timeline (por defecto: una de video y una de audio).
    #[serde(default = "default_tracks")]
    pub tracks: Vec<Track>,
    /// Texto superpuesto global (se exporta con `drawtext`).
    #[serde(default)]
    pub text_overlay: Option<TextOverlay>,
    /// Ajustes de exportación.
    #[serde(default)]
    pub export: ExportSettings,
}

impl Default for Project {
    fn default() -> Self {
        Self::new(default_project_name())
    }
}

impl Project {
    /// Crea un proyecto vacío con una pista de video y una de audio.
    pub fn new(name: impl Into<String>) -> Self {
        let now = now_unix();
        Self {
            schema_version: PROJECT_SCHEMA_VERSION,
            id: new_id(),
            name: name.into(),
            created_at: now,
            modified_at: now,
            assets: Vec::new(),
            tracks: default_tracks(),
            text_overlay: None,
            export: ExportSettings::default(),
        }
    }

    /// Reemplaza el texto superpuesto global (o lo quita con `None`) y lo sanea.
    pub fn set_text_overlay(&mut self, overlay: Option<TextOverlay>) -> Option<TextOverlay> {
        self.text_overlay = overlay.and_then(TextOverlay::sanitized);
        self.touch();
        self.text_overlay.clone()
    }

    /// Actualiza `modified_at`.
    pub fn touch(&mut self) {
        self.modified_at = now_unix();
    }

    // ----- Recursos ---------------------------------------------------------

    /// Busca un recurso por id.
    pub fn asset(&self, asset_id: &str) -> Option<&MediaAsset> {
        self.assets.iter().find(|a| a.id == asset_id)
    }

    /// Busca un recurso por ruta de archivo (para no duplicar importaciones).
    pub fn find_asset_by_path(&self, path: &str) -> Option<&MediaAsset> {
        self.assets
            .iter()
            .find(|a| Path::new(&a.path) == Path::new(path))
    }

    /// Elimina un recurso y todos los clips que lo referencian.
    pub fn remove_asset(&mut self, asset_id: &str) -> Result<MediaAsset, String> {
        let position = self
            .assets
            .iter()
            .position(|a| a.id == asset_id)
            .ok_or_else(|| format!("Recurso no encontrado: {asset_id}"))?;
        for track in &mut self.tracks {
            if track.locked && track.clips.iter().any(|c| c.asset_id == asset_id) {
                return Err(format!(
                    "No se puede eliminar el recurso: la pista '{}' está bloqueada.",
                    track.name
                ));
            }
        }
        for track in &mut self.tracks {
            track.clips.retain(|c| c.asset_id != asset_id);
            track.recompute();
        }
        let removed = self.assets.remove(position);
        self.touch();
        Ok(removed)
    }

    // ----- Pistas -----------------------------------------------------------

    /// Índice de la primera pista del tipo indicado.
    pub fn track_for_kind(&self, kind: TrackKind) -> Option<usize> {
        self.tracks.iter().position(|t| t.kind == kind)
    }

    /// Devuelve el índice de la pista del tipo indicado, creándola si no existe.
    /// La pista de superposición se inserta justo después de la de video.
    fn ensure_track(&mut self, kind: TrackKind) -> usize {
        match self.track_for_kind(kind) {
            Some(index) => index,
            None => {
                let index = match kind {
                    TrackKind::Overlay => self
                        .track_for_kind(TrackKind::Video)
                        .map(|video| video + 1)
                        .unwrap_or(self.tracks.len()),
                    _ => self.tracks.len(),
                }
                .min(self.tracks.len());
                self.tracks.insert(index, Track::new(kind));
                index
            }
        }
    }

    /// Garantiza que el proyecto tenga pista de superposición (para archivos de
    /// versiones anteriores que solo traían las pistas de video y audio).
    pub fn ensure_overlay_track(&mut self) {
        self.ensure_track(TrackKind::Overlay);
    }

    /// Recalcula `timeline_start` en todas las pistas.
    pub fn recompute_timeline(&mut self) {
        for track in &mut self.tracks {
            track.recompute();
        }
    }

    /// Duración total del proyecto: fin del clip más lejano de cualquier pista.
    pub fn duration(&self) -> f64 {
        self.tracks.iter().map(Track::duration).fold(0.0, f64::max)
    }

    // ----- Clips ------------------------------------------------------------

    /// Posición `(pista, clip)` de un clip por id.
    pub fn locate_clip(&self, clip_id: &str) -> Option<(usize, usize)> {
        self.tracks
            .iter()
            .enumerate()
            .find_map(|(track_index, track)| {
                track
                    .position_of(clip_id)
                    .map(|clip_index| (track_index, clip_index))
            })
    }

    /// Busca un clip por id en cualquier pista.
    pub fn find_clip(&self, clip_id: &str) -> Option<&Clip> {
        self.locate_clip(clip_id)
            .map(|(t, c)| &self.tracks[t].clips[c])
    }

    /// Busca el clip que ocupa un instante del timeline, priorizando la pista de video.
    pub fn clip_at_time(&self, timeline_time: f64) -> Option<&Clip> {
        let video_first = self
            .track_for_kind(TrackKind::Video)
            .and_then(|idx| self.tracks[idx].clip_at(timeline_time));
        video_first.or_else(|| self.tracks.iter().find_map(|t| t.clip_at(timeline_time)))
    }

    /// Añade un clip al final de la pista correspondiente al tipo de recurso.
    ///
    /// `track_kind` permite forzar la pista destino; si se omite, los videos van
    /// a la pista de video y los audios a la de audio.
    pub fn add_clip_from_asset(
        &mut self,
        asset_id: &str,
        track_kind: Option<TrackKind>,
    ) -> Result<Clip, String> {
        self.add_clip_from_asset_at(asset_id, track_kind, None, None)
    }

    /// Añade un clip indicando opcionalmente dónde colocarlo.
    ///
    /// - `insert_index`: posición dentro de la pista (0 = inicio; al final si se omite).
    ///   En pistas secuenciales (video/audio) desplaza los clips posteriores.
    /// - `timeline_time`: instante del timeline donde colocar el clip; en la pista
    ///   de superposición fija `overlay_start` (si se omite, al principio).
    pub fn add_clip_from_asset_at(
        &mut self,
        asset_id: &str,
        track_kind: Option<TrackKind>,
        insert_index: Option<usize>,
        timeline_time: Option<f64>,
    ) -> Result<Clip, String> {
        let asset = self
            .asset(asset_id)
            .cloned()
            .ok_or_else(|| format!("Recurso no encontrado: {asset_id}"))?;
        if asset.duration < MIN_CLIP_DURATION {
            return Err(format!(
                "El recurso '{}' es demasiado corto para el timeline (mínimo {MIN_CLIP_DURATION}s).",
                asset.name
            ));
        }
        let target_kind = track_kind.unwrap_or(match asset.kind {
            MediaKind::Video => TrackKind::Video,
            MediaKind::Audio => TrackKind::Audio,
        });
        if !target_kind.accepts(asset.kind) {
            return Err(format!(
                "El recurso '{}' no es compatible con la pista '{}'.",
                asset.name,
                target_kind.default_name()
            ));
        }
        let track_index = self.ensure_track(target_kind);
        let clip = {
            let track = &mut self.tracks[track_index];
            if track.locked {
                return Err(format!("La pista '{}' está bloqueada.", track.name));
            }
            let mut clip = Clip::new(&asset);
            if target_kind == TrackKind::Overlay {
                let start = timeline_time
                    .filter(|value| value.is_finite())
                    .unwrap_or(0.0);
                clip.overlay_start = round_ms(start.max(0.0));
            }
            let position = insert_index
                .unwrap_or(track.clips.len())
                .min(track.clips.len());
            track.clips.insert(position, clip);
            track.recompute();
            track.clips[position].clone()
        };
        self.touch();
        Ok(clip)
    }

    /// Elimina un clip del timeline.
    pub fn remove_clip(&mut self, clip_id: &str) -> Result<Clip, String> {
        let (track_index, clip_index) = self
            .locate_clip(clip_id)
            .ok_or_else(|| format!("Clip no encontrado: {clip_id}"))?;
        if self.tracks[track_index].locked {
            return Err(format!(
                "La pista '{}' está bloqueada.",
                self.tracks[track_index].name
            ));
        }
        let removed = self.tracks[track_index].clips.remove(clip_index);
        self.tracks[track_index].recompute();
        self.touch();
        Ok(removed)
    }

    /// Aplica un [`ClipPatch`] a un clip, saneando los valores resultantes.
    ///
    /// - `trim_start` se limita a `[0, duración - MIN_CLIP_DURATION]`.
    /// - `trim_end` se limita a `[trim_start + MIN_CLIP_DURATION, duración]`.
    /// - `speed` se limita a `[MIN_SPEED, MAX_SPEED]` y `volume` a `[0, MAX_VOLUME]`
    ///   (0.0–10.0, equivalente a silencio…+20 dB).
    pub fn update_clip(&mut self, clip_id: &str, patch: ClipPatch) -> Result<Clip, String> {
        let (track_index, clip_index) = self
            .locate_clip(clip_id)
            .ok_or_else(|| format!("Clip no encontrado: {clip_id}"))?;
        if self.tracks[track_index].locked {
            return Err(format!(
                "La pista '{}' está bloqueada.",
                self.tracks[track_index].name
            ));
        }

        let current = self.tracks[track_index].clips[clip_index].clone();
        let asset_duration = self
            .asset(&current.asset_id)
            .map(|a| a.duration)
            .ok_or_else(|| {
                format!(
                    "El clip '{}' referencia un recurso inexistente.",
                    current.name
                )
            })?;
        if asset_duration < MIN_CLIP_DURATION {
            return Err("El recurso del clip es demasiado corto para editarse.".into());
        }

        let mut next = current;

        if let Some(name) = patch.name {
            let trimmed = name.trim();
            if !trimmed.is_empty() {
                next.name = trimmed.chars().take(120).collect();
            }
        }
        if let Some(volume) = patch.volume {
            if !volume.is_finite() {
                return Err("El volumen debe ser un número válido.".into());
            }
            next.volume = (volume.clamp(0.0, MAX_VOLUME) * 100.0).round() / 100.0;
        }
        if let Some(speed) = patch.speed {
            if !speed.is_finite() || speed <= 0.0 {
                return Err("La velocidad debe ser mayor que 0.".into());
            }
            next.speed = round_ms(speed.clamp(MIN_SPEED, MAX_SPEED));
        }
        if let Some(muted) = patch.muted {
            next.muted = muted;
        }
        if let Some(voice_effect) = patch.voice_effect {
            next.voice_effect = voice_effect;
        }
        if let Some(rotation) = patch.rotation {
            next.rotation = normalize_rotation(rotation);
        }
        if let Some(flip_h) = patch.flip_h {
            next.flip_h = flip_h;
        }
        if let Some(flip_v) = patch.flip_v {
            next.flip_v = flip_v;
        }
        if let Some(brightness) = patch.brightness {
            if !brightness.is_finite() {
                return Err("El brillo debe ser un número válido.".into());
            }
            next.brightness =
                (brightness.clamp(-MAX_BRIGHTNESS, MAX_BRIGHTNESS) * 100.0).round() / 100.0;
        }
        if let Some(contrast) = patch.contrast {
            if !contrast.is_finite() {
                return Err("El contraste debe ser un número válido.".into());
            }
            next.contrast = (contrast.clamp(0.0, MAX_CONTRAST) * 100.0).round() / 100.0;
        }
        if let Some(saturation) = patch.saturation {
            if !saturation.is_finite() {
                return Err("La saturación debe ser un número válido.".into());
            }
            next.saturation = (saturation.clamp(0.0, MAX_SATURATION) * 100.0).round() / 100.0;
        }
        if let Some(fade_in) = patch.fade_in {
            if !fade_in.is_finite() || fade_in < 0.0 {
                return Err("El fundido de entrada no puede ser negativo.".into());
            }
            next.fade_in = fade_in;
        }
        if let Some(fade_out) = patch.fade_out {
            if !fade_out.is_finite() || fade_out < 0.0 {
                return Err("El fundido de salida no puede ser negativo.".into());
            }
            next.fade_out = fade_out;
        }
        if let Some(overlay_start) = patch.overlay_start {
            if !overlay_start.is_finite() {
                return Err("El inicio de la superposición debe ser un número válido.".into());
            }
            next.overlay_start = round_ms(overlay_start.max(0.0));
        }
        if let Some(overlay_x) = patch.overlay_x {
            if !overlay_x.is_finite() {
                return Err("La posición horizontal de la superposición no es válida.".into());
            }
            next.overlay_x = (overlay_x.clamp(0.0, 100.0) * 10.0).round() / 10.0;
        }
        if let Some(overlay_y) = patch.overlay_y {
            if !overlay_y.is_finite() {
                return Err("La posición vertical de la superposición no es válida.".into());
            }
            next.overlay_y = (overlay_y.clamp(0.0, 100.0) * 10.0).round() / 10.0;
        }
        if let Some(overlay_scale) = patch.overlay_scale {
            if !overlay_scale.is_finite() {
                return Err("El tamaño de la superposición no es válido.".into());
            }
            next.overlay_scale =
                (overlay_scale.clamp(MIN_OVERLAY_SCALE, MAX_OVERLAY_SCALE) * 10.0).round() / 10.0;
        }
        if let Some(canvas_scale) = patch.canvas_scale {
            if !canvas_scale.is_finite() {
                return Err("La escala del lienzo debe ser un número válido.".into());
            }
            next.canvas_scale = (canvas_scale.clamp(MIN_CANVAS_SCALE, MAX_CANVAS_SCALE) * 100.0)
                .round()
                / 100.0;
        }
        if let Some(canvas_x) = patch.canvas_x {
            if !canvas_x.is_finite() {
                return Err("La posición horizontal del lienzo no es válida.".into());
            }
            next.canvas_x = (canvas_x.clamp(-MAX_CANVAS_OFFSET, MAX_CANVAS_OFFSET) * 10.0)
                .round()
                / 10.0;
        }
        if let Some(canvas_y) = patch.canvas_y {
            if !canvas_y.is_finite() {
                return Err("La posición vertical del lienzo no es válida.".into());
            }
            next.canvas_y = (canvas_y.clamp(-MAX_CANVAS_OFFSET, MAX_CANVAS_OFFSET) * 10.0)
                .round()
                / 10.0;
        }
        if let Some(color_intensity) = patch.color_intensity {
            if !color_intensity.is_finite() {
                return Err("La intensidad del color debe ser un número válido.".into());
            }
            next.color_intensity = (color_intensity.clamp(0.0, MAX_EFFECT_INTENSITY) * 100.0)
                .round()
                / 100.0;
        }
        if let Some(voice_intensity) = patch.voice_intensity {
            if !voice_intensity.is_finite() {
                return Err("La intensidad de voz debe ser un número válido.".into());
            }
            next.voice_intensity = (voice_intensity.clamp(0.0, MAX_EFFECT_INTENSITY) * 100.0)
                .round()
                / 100.0;
        }

        let requested_start = patch.trim_start.unwrap_or(next.trim_start);
        let requested_end = patch.trim_end.unwrap_or(next.trim_end);
        if !requested_start.is_finite() || !requested_end.is_finite() {
            return Err("Los tiempos de recorte deben ser números válidos.".into());
        }

        let max_start = (asset_duration - MIN_CLIP_DURATION).max(0.0);
        let trim_start = round_ms(requested_start.clamp(0.0, max_start));
        let min_end = (trim_start + MIN_CLIP_DURATION).min(asset_duration);
        let trim_end = round_ms(requested_end.clamp(min_end, asset_duration));
        if trim_end - trim_start < MIN_CLIP_DURATION - CLIP_EPSILON {
            return Err(format!(
                "El clip resultante sería demasiado corto (mínimo {MIN_CLIP_DURATION}s)."
            ));
        }
        next.trim_start = trim_start;
        next.trim_end = trim_end;
        // La duración efectiva pudo cambiar (recorte o velocidad): los fundidos se reajustan.
        next.clamp_fades();

        self.tracks[track_index].clips[clip_index] = next;
        self.tracks[track_index].recompute();
        self.touch();
        Ok(self.tracks[track_index].clips[clip_index].clone())
    }

    /// Divide un clip en el instante `timeline_time` (segundos absolutos del timeline).
    ///
    /// El clip original conserva su id y se queda con la primera mitad; la segunda
    /// mitad es un clip nuevo insertado justo después, con la misma velocidad y volumen.
    /// Devuelve `(mitad_izquierda, mitad_derecha)`.
    pub fn split_clip(
        &mut self,
        clip_id: &str,
        timeline_time: f64,
    ) -> Result<(Clip, Clip), String> {
        if !timeline_time.is_finite() {
            return Err("El instante de corte no es válido.".into());
        }
        let (track_index, clip_index) = self
            .locate_clip(clip_id)
            .ok_or_else(|| format!("Clip no encontrado: {clip_id}"))?;
        if self.tracks[track_index].locked {
            return Err(format!(
                "La pista '{}' está bloqueada.",
                self.tracks[track_index].name
            ));
        }

        let clip = self.tracks[track_index].clips[clip_index].clone();
        let local = timeline_time - clip.timeline_start;
        let timeline_duration = clip.timeline_duration();
        let min_local = MIN_CLIP_DURATION / clip.safe_speed();

        if local <= min_local - CLIP_EPSILON
            || local >= timeline_duration - min_local + CLIP_EPSILON
        {
            return Err(
                "El cabezal debe estar dentro del clip, a una distancia mínima de 0,05 s de sus bordes."
                    .into(),
            );
        }

        let source_split = round_ms(clip.trim_start + local * clip.safe_speed());

        let mut left = clip.clone();
        left.trim_end = source_split;
        // El fundido de entrada se queda en la primera mitad; el de salida, en la segunda.
        left.fade_out = 0.0;
        left.clamp_fades();

        let mut right = clip;
        right.id = new_id();
        right.trim_start = source_split;
        right.fade_in = 0.0;
        // En la pista de superposición la segunda mitad empieza en el punto de corte.
        right.overlay_start = round_ms(timeline_time.max(0.0));
        right.clamp_fades();

        if left
            .validate_against(
                self.asset(&left.asset_id)
                    .ok_or_else(|| "El clip referencia un recurso inexistente.".to_string())?,
            )
            .is_err()
            || right
                .validate_against(
                    self.asset(&right.asset_id)
                        .ok_or_else(|| "El clip referencia un recurso inexistente.".to_string())?,
                )
                .is_err()
        {
            return Err("No se pudo dividir el clip en ese punto.".into());
        }

        self.tracks[track_index].clips[clip_index] = left.clone();
        self.tracks[track_index]
            .clips
            .insert(clip_index + 1, right.clone());
        self.tracks[track_index].recompute();
        self.touch();

        // Devolver las copias con el timeline_start ya recalculado.
        let stored_left = self.tracks[track_index].clips[clip_index].clone();
        let stored_right = self.tracks[track_index].clips[clip_index + 1].clone();
        Ok((stored_left, stored_right))
    }

    /// Duplica un clip justo después de sí mismo (mismo recurso, recorte, velocidad,
    /// volumen y efectos, con id nuevo). Devuelve la copia insertada.
    pub fn duplicate_clip(&mut self, clip_id: &str) -> Result<Clip, String> {
        let (track_index, clip_index) = self
            .locate_clip(clip_id)
            .ok_or_else(|| format!("Clip no encontrado: {clip_id}"))?;
        if self.tracks[track_index].locked {
            return Err(format!(
                "La pista '{}' está bloqueada.",
                self.tracks[track_index].name
            ));
        }

        let original = self.tracks[track_index].clips[clip_index].clone();
        let asset = self
            .asset(&original.asset_id)
            .ok_or_else(|| "El clip referencia un recurso inexistente.".to_string())?;
        original
            .validate_against(asset)
            .map_err(|reason| format!("No se pudo duplicar el clip: {reason}"))?;

        let mut copy = original.clone();
        copy.id = new_id();
        // En superposiciones la copia se coloca justo después de la original.
        if self.tracks[track_index].kind == TrackKind::Overlay {
            copy.overlay_start = round_ms(original.timeline_end());
        }
        self.tracks[track_index].clips.insert(clip_index + 1, copy);
        self.tracks[track_index].recompute();
        self.touch();
        Ok(self.tracks[track_index].clips[clip_index + 1].clone())
    }

    /// Reordena un clip dentro de su pista o lo mueve a otra.
    ///
    /// `target_index` es la posición deseada **en la lista original de la pista
    /// destino** (0..=len): si el clip ya estaba antes en esa misma pista, el
    /// índice se ajusta para compensar su extracción. Pasar `target_kind` mueve
    /// el clip a la primera pista de ese tipo (creándola si no existe).
    pub fn move_clip(
        &mut self,
        clip_id: &str,
        target_index: usize,
        target_kind: Option<TrackKind>,
    ) -> Result<(), String> {
        let (source_track, source_index) = self
            .locate_clip(clip_id)
            .ok_or_else(|| format!("Clip no encontrado: {clip_id}"))?;
        if self.tracks[source_track].locked {
            return Err(format!(
                "La pista '{}' está bloqueada.",
                self.tracks[source_track].name
            ));
        }

        let asset_id = self.tracks[source_track].clips[source_index]
            .asset_id
            .clone();
        let asset_kind = self
            .asset(&asset_id)
            .map(|a| a.kind)
            .ok_or_else(|| "El clip referencia un recurso inexistente.".to_string())?;
        let source_kind = self.tracks[source_track].kind;
        let destination_kind = target_kind.unwrap_or(source_kind);
        if !destination_kind.accepts(asset_kind) {
            return Err(format!(
                "Un clip de {} no puede moverse a una pista de {}.",
                match asset_kind {
                    MediaKind::Video => "video",
                    MediaKind::Audio => "audio",
                },
                match destination_kind {
                    TrackKind::Video => "video",
                    TrackKind::Overlay => "superposición",
                    TrackKind::Audio => "audio",
                }
            ));
        }

        let destination_track = self.ensure_track(destination_kind);
        if self.tracks[destination_track].locked {
            return Err(format!(
                "La pista '{}' está bloqueada.",
                self.tracks[destination_track].name
            ));
        }

        let same_track = source_track == destination_track;
        if same_track && (target_index == source_index || target_index == source_index + 1) {
            return Ok(()); // ya está en esa posición
        }

        let mut clip = self.tracks[source_track].clips.remove(source_index);
        // Al mover un video a la pista de superposición conserva su instante del timeline.
        if destination_kind == TrackKind::Overlay && source_kind != TrackKind::Overlay {
            clip.overlay_start = round_ms(clip.timeline_start.max(0.0));
        }
        let mut insert_at = target_index;
        if same_track && target_index > source_index {
            insert_at -= 1;
        }
        let destination_len = self.tracks[destination_track].clips.len();
        self.tracks[destination_track]
            .clips
            .insert(insert_at.min(destination_len), clip);

        self.tracks[source_track].recompute();
        self.tracks[destination_track].recompute();
        self.touch();
        Ok(())
    }

    // ----- Exportación y validación -----------------------------------------

    /// Cambia la relación de aspecto del proyecto (16:9 / 9:16).
    pub fn set_aspect_ratio(&mut self, aspect: AspectRatio) -> AspectRatio {
        self.export.aspect = aspect;
        self.touch();
        aspect
    }

    /// Aplica un [`ExportSettingsPatch`] validando el resultado antes de guardarlo.
    pub fn apply_export_patch(
        &mut self,
        patch: ExportSettingsPatch,
    ) -> Result<ExportSettings, String> {
        let mut next = self.export.clone();
        if let Some(aspect) = patch.aspect {
            next.aspect = aspect;
        }
        if let Some(fps) = patch.fps {
            next.fps = fps;
        }
        if let Some(crf) = patch.crf {
            next.crf = crf;
        }
        if let Some(preset) = patch.preset {
            next.preset = preset.trim().to_ascii_lowercase();
        }
        if let Some(format) = patch.format {
            next.format = format;
        }
        if let Some(codec) = patch.codec {
            next.codec = codec;
        }
        if let Some(audio_bitrate) = patch.audio_bitrate {
            next.audio_bitrate = audio_bitrate;
        }
        if let Some(include_audio) = patch.include_audio {
            next.include_audio = include_audio;
        }
        next.validate()?;
        self.export = next.clone();
        self.touch();
        Ok(next)
    }

    /// Valida todas las invariantes del proyecto (se usa al abrir y al exportar).
    pub fn validate(&self) -> Result<(), String> {
        if self.schema_version == 0 || self.schema_version > PROJECT_SCHEMA_VERSION {
            return Err(format!(
                "versión de esquema no soportada (v{}); esta app admite hasta v{PROJECT_SCHEMA_VERSION}",
                self.schema_version
            ));
        }
        self.export.validate()?;
        if let Some(overlay) = &self.text_overlay {
            if !overlay.x.is_finite() || !overlay.y.is_finite() {
                return Err("el texto superpuesto tiene una posición inválida".into());
            }
        }

        for asset in &self.assets {
            if asset.id.is_empty() || asset.path.is_empty() {
                return Err("hay un recurso sin id o sin ruta".into());
            }
            if !asset.duration.is_finite() || asset.duration <= 0.0 {
                return Err(format!(
                    "el recurso '{}' tiene una duración inválida",
                    asset.name
                ));
            }
        }

        for track in &self.tracks {
            for clip in &track.clips {
                let Some(asset) = self.asset(&clip.asset_id) else {
                    return Err(format!(
                        "el clip '{}' referencia un recurso inexistente ({})",
                        clip.name, clip.asset_id
                    ));
                };
                if !track.kind.accepts(asset.kind) {
                    return Err(format!(
                        "el clip '{}' no es compatible con la pista '{}'",
                        clip.name, track.name
                    ));
                }
                clip.validate_against(asset)
                    .map_err(|reason| format!("clip '{}': {reason}", clip.name))?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn demo_asset(seconds: f64) -> MediaAsset {
        MediaAsset {
            id: new_id(),
            name: "demo.mp4".into(),
            path: "/tmp/demo.mp4".into(),
            kind: MediaKind::Video,
            duration: seconds,
            width: 1920,
            height: 1080,
            fps: 30.0,
            video_codec: Some("h264".into()),
            audio_codec: Some("aac".into()),
            has_audio: true,
            thumbnail_path: None,
            file_size: 1,
            thumbnail_time: 0.0,
        }
    }

    fn project_with_clip(seconds: f64) -> (Project, Clip) {
        let mut project = Project::new("demo");
        let asset = demo_asset(seconds);
        project.assets.push(asset);
        let asset_id = project.assets[0].id.clone();
        let clip = project.add_clip_from_asset(&asset_id, None).expect("clip");
        (project, clip)
    }

    #[test]
    fn timeline_positions_follow_order_and_speed() {
        let (mut project, first) = project_with_clip(10.0);
        let asset_id = project.assets[0].id.clone();
        let second = project
            .add_clip_from_asset(&asset_id, None)
            .expect("second clip");

        assert_eq!(first.timeline_start, 0.0);
        assert_eq!(second.timeline_start, 10.0);
        assert_eq!(project.duration(), 20.0);

        project
            .update_clip(
                &first.id,
                ClipPatch {
                    speed: Some(2.0),
                    ..Default::default()
                },
            )
            .expect("speed");
        assert_eq!(project.duration(), 15.0);
        assert_eq!(project.find_clip(&second.id).unwrap().timeline_start, 5.0);
    }

    #[test]
    fn update_clip_clamps_trim_and_keeps_minimum_duration() {
        let (mut project, clip) = project_with_clip(10.0);
        let updated = project
            .update_clip(
                &clip.id,
                ClipPatch {
                    trim_start: Some(9.99),
                    trim_end: Some(10.0),
                    ..Default::default()
                },
            )
            .expect("trim");
        assert!((updated.trim_start - (10.0 - MIN_CLIP_DURATION)).abs() < 1e-6);
        assert_eq!(updated.trim_end, 10.0);
    }

    #[test]
    fn split_clip_produces_two_contiguous_clips() {
        let (mut project, clip) = project_with_clip(10.0);
        let (left, right) = project.split_clip(&clip.id, 4.0).expect("split");
        assert_eq!(left.trim_start, 0.0);
        assert_eq!(left.trim_end, 4.0);
        assert_eq!(right.trim_start, 4.0);
        assert_eq!(right.trim_end, 10.0);
        assert_eq!(right.timeline_start, 4.0);
        assert_ne!(left.id, right.id);
        assert_eq!(project.duration(), 10.0);
    }

    #[test]
    fn split_clip_rejects_cut_near_edges() {
        let (mut project, clip) = project_with_clip(10.0);
        assert!(project.split_clip(&clip.id, 0.01).is_err());
        assert!(project.split_clip(&clip.id, 9.99).is_err());
        assert!(project.duration() == 10.0);
    }

    #[test]
    fn move_clip_adjusts_index_within_same_track() {
        let (mut project, first) = project_with_clip(5.0);
        let asset_id = project.assets[0].id.clone();
        let second = project.add_clip_from_asset(&asset_id, None).unwrap();
        let third = project.add_clip_from_asset(&asset_id, None).unwrap();

        // Mover el primero "antes del tercero" (índice 2 en la lista original).
        project.move_clip(&first.id, 2, None).expect("move");
        let ids: Vec<String> = project.tracks[0]
            .clips
            .iter()
            .map(|c| c.id.clone())
            .collect();
        assert_eq!(
            ids,
            vec![second.id.clone(), first.id.clone(), third.id.clone()]
        );
    }

    #[test]
    fn validate_rejects_missing_asset_reference() {
        let (mut project, _) = project_with_clip(5.0);
        project.assets.clear();
        assert!(project.validate().is_err());
    }

    #[test]
    fn duplicate_clip_inserts_copy_right_after_and_keeps_effects() {
        let (mut project, clip) = project_with_clip(5.0);
        let updated = project
            .update_clip(
                &clip.id,
                ClipPatch {
                    speed: Some(2.0),
                    volume: Some(0.5),
                    rotation: Some(90),
                    brightness: Some(0.2),
                    contrast: Some(1.3),
                    saturation: Some(0.8),
                    fade_in: Some(0.25),
                    fade_out: Some(0.5),
                    ..Default::default()
                },
            )
            .expect("efectos");
        assert_eq!(updated.rotation, 90);

        let copy = project.duplicate_clip(&clip.id).expect("duplicar");
        assert_ne!(copy.id, clip.id);
        assert_eq!(copy.trim_start, updated.trim_start);
        assert_eq!(copy.trim_end, updated.trim_end);
        assert_eq!(copy.speed, 2.0);
        assert_eq!(copy.volume, 0.5);
        assert_eq!(copy.rotation, 90);
        assert_eq!(copy.brightness, 0.2);
        assert_eq!(copy.contrast, 1.3);
        assert_eq!(copy.saturation, 0.8);
        assert_eq!(copy.fade_in, 0.25);
        assert_eq!(copy.fade_out, 0.5);
        assert_eq!(project.tracks[0].clips.len(), 2);
        // El original ocupa 2.5 s en el timeline (5 s / 2x) y la copia empieza justo después.
        assert_eq!(project.tracks[0].clips[0].id, clip.id);
        assert_eq!(copy.timeline_start, 2.5);
        project.validate().expect("proyecto válido tras duplicar");
    }

    #[test]
    fn fades_are_clamped_when_trim_or_speed_shortens_the_clip() {
        let (mut project, clip) = project_with_clip(10.0);
        let with_fades = project
            .update_clip(
                &clip.id,
                ClipPatch {
                    fade_in: Some(1.0),
                    fade_out: Some(1.0),
                    ..Default::default()
                },
            )
            .expect("fundidos iniciales");
        assert_eq!(with_fades.fade_in, 1.0);
        assert_eq!(with_fades.fade_out, 1.0);

        // Recortar a 3 s obliga a repartir los fundidos (suma ≤ 3 s).
        let shortened = project
            .update_clip(
                &clip.id,
                ClipPatch {
                    trim_start: Some(0.0),
                    trim_end: Some(3.0),
                    ..Default::default()
                },
            )
            .expect("recorte");
        assert!(shortened.fade_in + shortened.fade_out <= 3.0 + 1e-9);
        assert!(shortened.fade_in > 0.0 && shortened.fade_out > 0.0);
        project.validate().expect("proyecto válido");

        // Acelerar a 4x deja 0.75 s en el timeline: los fundidos se reducen otra vez.
        let fast = project
            .update_clip(
                &clip.id,
                ClipPatch {
                    speed: Some(4.0),
                    ..Default::default()
                },
            )
            .expect("velocidad");
        assert!(fast.fade_in + fast.fade_out <= fast.timeline_duration() + 1e-6);
        assert!(fast.fade_in + fast.fade_out <= 0.75 + 1e-9);
        project.validate().expect("proyecto válido tras acelerar");
    }

    #[test]
    fn split_clip_keeps_entrance_fade_on_left_and_exit_fade_on_right() {
        let (mut project, clip) = project_with_clip(10.0);
        project
            .update_clip(
                &clip.id,
                ClipPatch {
                    fade_in: Some(0.5),
                    fade_out: Some(0.75),
                    ..Default::default()
                },
            )
            .expect("fundidos");
        let (left, right) = project.split_clip(&clip.id, 4.0).expect("dividir");
        assert_eq!(left.fade_in, 0.5);
        assert_eq!(left.fade_out, 0.0);
        assert_eq!(right.fade_in, 0.0);
        assert_eq!(right.fade_out, 0.75);
        project.validate().expect("proyecto válido tras dividir");
    }

    #[test]
    fn legacy_project_json_without_new_fields_still_deserializes() {
        let legacy = r#"{
            "schema_version": 1,
            "name": "antiguo",
            "assets": [{
                "id": "a1", "name": "v.mp4", "path": "/tmp/v.mp4", "kind": "video", "duration": 4.0
            }],
            "tracks": [{
                "id": "t1", "kind": "video", "name": "Video principal",
                "clips": [{
                    "id": "c1", "asset_id": "a1", "name": "v.mp4",
                    "trim_start": 0.0, "trim_end": 4.0
                }]
            }],
            "export": { "aspect": "portrait", "fps": 24, "crf": 20, "preset": "fast" }
        }"#;
        let project: Project = serde_json::from_str(legacy).expect("JSON heredado");
        let clip = &project.tracks[0].clips[0];
        assert_eq!(clip.speed, 1.0);
        assert!(project.text_overlay.is_none());
        assert_eq!(clip.voice_effect, VoiceEffect::None);
        assert_eq!(clip.volume, 1.0);
        assert_eq!(clip.rotation, 0);
        assert!(!clip.flip_h && !clip.flip_v && !clip.muted);
        assert_eq!(clip.contrast, 1.0);
        assert_eq!(clip.saturation, 1.0);
        assert_eq!(clip.brightness, 0.0);
        assert_eq!((clip.fade_in, clip.fade_out), (0.0, 0.0));
        assert_eq!(clip.canvas_scale, 1.0);
        assert_eq!((clip.canvas_x, clip.canvas_y), (0.0, 0.0));
        assert_eq!((clip.color_intensity, clip.voice_intensity), (1.0, 1.0));
        assert!(!clip.has_canvas_transform());
        assert_eq!(project.export.aspect, AspectRatio::Portrait);
        assert_eq!(project.export.format, OutputFormat::Mp4);
        assert_eq!(project.export.codec, VideoCodec::H264);
        assert_eq!(project.export.audio_bitrate, 192);
        assert!(project.export.include_audio);
        project.validate().expect("proyecto heredado válido");
    }

    #[test]
    fn voice_effect_patch_roundtrips_all_presets() {
        let mut project = Project::new("voz");
        project.assets.push(MediaAsset {
            id: "a1".into(),
            name: "v.mp4".into(),
            path: "/tmp/v.mp4".into(),
            kind: MediaKind::Video,
            duration: 4.0,
            width: 1920,
            height: 1080,
            fps: 30.0,
            video_codec: Some("h264".into()),
            audio_codec: Some("aac".into()),
            has_audio: true,
            thumbnail_path: None,
            file_size: 1,
            thumbnail_time: 0.0,
        });
        let clip = project
            .add_clip_from_asset("a1", None)
            .expect("clip en timeline");
        for effect in VoiceEffect::ALL {
            let updated = project
                .update_clip(
                    &clip.id,
                    ClipPatch {
                        voice_effect: Some(effect),
                        ..Default::default()
                    },
                )
                .expect("aplicar efecto de voz");
            assert_eq!(updated.voice_effect, effect);
            assert_eq!(updated.has_voice_effect(), effect != VoiceEffect::None);
            // Se serializa con el nombre snake_case que consume el frontend.
            let json = serde_json::to_value(&updated).expect("serializar clip");
            let expected = serde_json::to_value(effect).expect("serializar efecto");
            assert_eq!(json["voice_effect"], expected);
        }
        // El patch vacío conserva el último efecto aplicado.
        let kept = project
            .update_clip(&clip.id, ClipPatch::default())
            .expect("patch vacío");
        assert_eq!(kept.voice_effect, VoiceEffect::Robot);
    }

    #[test]
    fn canvas_transform_and_effect_intensities_are_sanitized() {
        let (mut project, clip) = project_with_clip(5.0);
        let updated = project
            .update_clip(
                &clip.id,
                ClipPatch {
                    canvas_scale: Some(1.756),
                    canvas_x: Some(150.0),
                    canvas_y: Some(-45.26),
                    color_intensity: Some(0.4),
                    voice_intensity: Some(2.0),
                    brightness: Some(0.5),
                    contrast: Some(1.5),
                    saturation: Some(1.8),
                    voice_effect: Some(VoiceEffect::Eco),
                    ..Default::default()
                },
            )
            .expect("patch de lienzo e intensidades");
        assert_eq!(updated.canvas_scale, 1.76);
        assert_eq!(updated.canvas_x, 100.0);
        assert_eq!(updated.canvas_y, -45.3);
        assert_eq!(updated.color_intensity, 0.4);
        assert_eq!(updated.voice_intensity, 1.0);
        assert!(updated.has_canvas_transform());
        // Con intensidad 0.4 el ajuste de color se mezcla con el original.
        let (brightness, contrast, saturation) = updated.effective_color();
        assert!((brightness - 0.2).abs() < 1e-6, "{brightness}");
        assert!((contrast - 1.2).abs() < 1e-6, "{contrast}");
        assert!((saturation - 1.32).abs() < 1e-6, "{saturation}");
        project.validate().expect("proyecto válido con lienzo");

        // Intensidad 0: color y voz vuelven al original (sin efecto activo).
        let off = project
            .update_clip(
                &clip.id,
                ClipPatch {
                    color_intensity: Some(0.0),
                    voice_intensity: Some(0.0),
                    ..Default::default()
                },
            )
            .expect("intensidades a cero");
        assert!(!off.has_color_adjustments());
        assert!(!off.has_voice_effect());
        assert_eq!(off.effective_color(), (0.0, 1.0, 1.0));

        let low = project
            .update_clip(
                &clip.id,
                ClipPatch {
                    canvas_scale: Some(0.01),
                    canvas_x: Some(-500.0),
                    canvas_y: Some(500.0),
                    ..Default::default()
                },
            )
            .expect("límites de lienzo");
        assert_eq!(low.canvas_scale, MIN_CANVAS_SCALE);
        assert_eq!(low.canvas_x, -MAX_CANVAS_OFFSET);
        assert_eq!(low.canvas_y, MAX_CANVAS_OFFSET);
        project.validate().expect("proyecto válido en límites");
    }

    #[test]
    fn export_patch_validates_new_options() {
        let mut project = Project::new("export");
        project
            .apply_export_patch(ExportSettingsPatch {
                aspect: Some(AspectRatio::Square),
                fps: Some(60),
                crf: Some(18),
                preset: Some("SLOW".into()),
                format: Some(OutputFormat::Mov),
                codec: Some(VideoCodec::Hevc),
                audio_bitrate: Some(256),
                include_audio: Some(false),
                mix_timeline_audio: Some(false),
            })
            .expect("ajustes válidos");
        assert_eq!(project.export.aspect, AspectRatio::Square);
        assert_eq!(project.export.resolution(), (1080, 1080));
        assert_eq!(project.export.preset, "slow");
        assert_eq!(project.export.format, OutputFormat::Mov);
        assert_eq!(project.export.codec, VideoCodec::Hevc);
        assert_eq!(project.export.audio_bitrate, 256);
        assert!(!project.export.include_audio);

        let bad_bitrate = project.apply_export_patch(ExportSettingsPatch {
            audio_bitrate: Some(123),
            ..Default::default()
        });
        assert!(bad_bitrate.is_err());
        // Un patch inválido no debe modificar los ajustes ya confirmados.
        assert_eq!(project.export.audio_bitrate, 256);

        for (aspect, expected) in [
            (AspectRatio::Landscape, (1920, 1080)),
            (AspectRatio::Portrait, (1080, 1920)),
            (AspectRatio::Square, (1080, 1080)),
            (AspectRatio::Feed, (1080, 1350)),
            (AspectRatio::Classic, (1440, 1080)),
            (AspectRatio::Tall, (1080, 1440)),
        ] {
            assert_eq!(aspect.dimensions(), expected);
        }
        let bad_format = project.apply_export_patch(ExportSettingsPatch {
            fps: Some(0),
            ..Default::default()
        });
        assert!(bad_format.is_err());
        assert_eq!(project.export.fps, 60);
    }

    #[test]
    fn volume_accepts_minus_20_to_plus_20_db() {
        let (mut project, clip) = project_with_clip(5.0);
        let max = project
            .update_clip(
                &clip.id,
                ClipPatch {
                    volume: Some(10.0),
                    ..Default::default()
                },
            )
            .expect("+20 dB");
        assert_eq!(max.volume, 10.0);
        let above = project
            .update_clip(
                &clip.id,
                ClipPatch {
                    volume: Some(50.0),
                    ..Default::default()
                },
            )
            .expect("limitado a +20 dB");
        assert_eq!(above.volume, 10.0);
        let low = project
            .update_clip(
                &clip.id,
                ClipPatch {
                    volume: Some(0.1),
                    ..Default::default()
                },
            )
            .expect("-20 dB");
        assert_eq!(low.volume, 0.1);
        project
            .validate()
            .expect("proyecto válido con volumen a +20 dB");
    }

    #[test]
    fn overlay_track_positions_clips_at_arbitrary_times() {
        let (mut project, _) = project_with_clip(10.0);
        let asset_id = project.assets[0].id.clone();
        let overlay = project
            .add_clip_from_asset_at(&asset_id, Some(TrackKind::Overlay), None, Some(3.5))
            .expect("superposición");
        assert_eq!(overlay.timeline_start, 3.5);
        assert_eq!(overlay.overlay_start, 3.5);
        // La duración del proyecto no cambia (3.5 + 10 = 13.5 sí supera al video,
        // pero la exportación usa la pista de video como duración maestra).
        assert_eq!(project.tracks[0].clips.len(), 1);
        let overlay_track = project
            .tracks
            .iter()
            .find(|track| track.kind == TrackKind::Overlay)
            .expect("pista de superposición");
        assert_eq!(overlay_track.clips.len(), 1);

        // Actualizar la posición y el tamaño de la superposición.
        let moved = project
            .update_clip(
                &overlay.id,
                ClipPatch {
                    overlay_start: Some(1.25),
                    overlay_x: Some(130.0),
                    overlay_y: Some(-5.0),
                    overlay_scale: Some(250.0),
                    ..Default::default()
                },
            )
            .expect("ajustes de superposición");
        assert_eq!(moved.timeline_start, 1.25);
        assert_eq!(moved.overlay_x, 100.0);
        assert_eq!(moved.overlay_y, 0.0);
        assert_eq!(moved.overlay_scale, 100.0);
        project
            .validate()
            .expect("proyecto válido con superposición");
    }

    #[test]
    fn add_clip_inserts_at_requested_index() {
        let (mut project, first) = project_with_clip(5.0);
        let asset_id = project.assets[0].id.clone();
        let inserted = project
            .add_clip_from_asset_at(&asset_id, Some(TrackKind::Video), Some(0), None)
            .expect("insertar al inicio");
        assert_eq!(project.tracks[0].clips[0].id, inserted.id);
        assert_eq!(project.tracks[0].clips[1].id, first.id);
        assert_eq!(project.tracks[0].clips[1].timeline_start, 5.0);
        assert_eq!(inserted.timeline_start, 0.0);
    }

    #[test]
    fn overlay_split_and_duplicate_keep_contiguous_times() {
        let (mut project, _) = project_with_clip(10.0);
        let asset_id = project.assets[0].id.clone();
        let overlay = project
            .add_clip_from_asset_at(&asset_id, Some(TrackKind::Overlay), None, Some(2.0))
            .expect("superposición");
        let (left, right) = project
            .split_clip(&overlay.id, 6.0)
            .expect("dividir superposición");
        assert_eq!(left.timeline_start, 2.0);
        assert_eq!(left.timeline_end(), 6.0);
        assert_eq!(right.timeline_start, 6.0);
        assert_eq!(right.timeline_end(), 12.0);

        let copy = project
            .duplicate_clip(&left.id)
            .expect("duplicar superposición");
        assert_eq!(copy.overlay_start, left.timeline_end());
        project.validate().expect("proyecto válido");
    }

    #[test]
    fn move_clip_to_overlay_keeps_timeline_time() {
        let (mut project, first) = project_with_clip(5.0);
        let asset_id = project.assets[0].id.clone();
        let second = project
            .add_clip_from_asset(&asset_id, None)
            .expect("segundo clip");
        // Mover el segundo clip (empieza en 5 s) a la pista de superposición.
        project
            .move_clip(&second.id, 0, Some(TrackKind::Overlay))
            .expect("mover a superposición");
        let moved = project.find_clip(&second.id).unwrap().clone();
        assert_eq!(moved.timeline_start, 5.0);
        assert_eq!(moved.overlay_start, 5.0);
        assert_eq!(project.tracks[0].clips.len(), 1);
        assert_eq!(project.tracks[0].clips[0].id, first.id);
        project.validate().expect("proyecto válido tras mover");
    }
}
