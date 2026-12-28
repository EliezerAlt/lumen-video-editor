/**
 * Tipos espejo de los modelos Rust (`src-tauri/src/models/project.rs` y `engine/mod.rs`).
 * Los nombres de campo coinciden exactamente con la serialización de `serde`
 * (snake_case); no se renombran para evitar desincronizaciones con el backend.
 */

export type AspectRatio = 'landscape' | 'portrait' | 'square' | 'feed' | 'classic' | 'tall';
export type MediaKind = 'video' | 'audio';
export type TrackKind = 'video' | 'overlay' | 'audio';
export type OutputFormat = 'mp4' | 'mov' | 'mkv';
export type VideoCodec = 'h264' | 'hevc';

export interface MediaAsset {
  id: string;
  name: string;
  path: string;
  kind: MediaKind;
  duration: number;
  width: number;
  height: number;
  fps: number;
  video_codec: string | null;
  audio_codec: string | null;
  has_audio: boolean;
  thumbnail_path: string | null;
  file_size: number;
  thumbnail_time: number;
}

/** Modificadores de voz disponibles (deben coincidir con `VoiceEffect` en Rust). */
export type VoiceEffectId =
  | 'none'
  | 'grave'
  | 'aguda'
  | 'telefono'
  | 'radio'
  | 'eco'
  | 'cueva'
  | 'coro'
  | 'robot';

export interface Clip {
  id: string;
  asset_id: string;
  name: string;
  timeline_start: number;
  trim_start: number;
  trim_end: number;
  speed: number;
  volume: number;
  muted: boolean;
  /** Efecto de voz aplicado al audio del clip. */
  voice_effect: VoiceEffectId;
  /** Rotación en sentido horario: 0, 90, 180 o 270 grados. */
  rotation: number;
  flip_h: boolean;
  flip_v: boolean;
  /** Brillo `-1..1` (0 = original). */
  brightness: number;
  /** Contraste `0..2` (1 = original). */
  contrast: number;
  /** Saturación `0..3` (1 = original). */
  saturation: number;
  /** Fundido de entrada desde negro (segundos del timeline). */
  fade_in: number;
  /** Fundido de salida a negro (segundos del timeline). */
  fade_out: number;
  /** Instante del timeline (s) donde empieza el clip en una pista de superposición. */
  overlay_start: number;
  /** Centro horizontal de la superposición en porcentaje del cuadro (`0..=100`). */
  overlay_x: number;
  /** Centro vertical de la superposición en porcentaje del cuadro (`0..=100`). */
  overlay_y: number;
  /** Ancho de la superposición en porcentaje del cuadro (`5..=100`). */
  overlay_scale: number;
  /** Escala del video dentro del lienzo (`0.1..=3`, 1 = encaje original). */
  canvas_scale: number;
  /** Desplazamiento horizontal en % del ancho del cuadro (`-100..=100`). */
  canvas_x: number;
  /** Desplazamiento vertical en % del alto del cuadro (`-100..=100`). */
  canvas_y: number;
  /** Intensidad del ajuste de color (`0..=1`, 1 = efecto completo). */
  color_intensity: number;
  /** Intensidad del modificador de voz (`0..=1`, 1 = efecto completo). */
  voice_intensity: number;
}

/** Clip y recurso de una superposición activa, para dibujarla en la vista previa. */
export interface PreviewOverlay {
  clip: Clip;
  asset: MediaAsset;
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  locked: boolean;
  clips: Clip[];
}

export interface ExportSettings {
  aspect: AspectRatio;
  fps: number;
  /** Calidad x264/x265 (0 = máxima, 51 = peor). */
  crf: number;
  /** Preset de codificación (`ultrafast` … `veryslow`). */
  preset: string;
  format: OutputFormat;
  codec: VideoCodec;
  /** Bitrate del audio AAC en kbps. */
  audio_bitrate: number;
  include_audio: boolean;
  mix_timeline_audio: boolean;
}

export interface Project {
  schema_version: number;
  id: string;
  name: string;
  created_at: number;
  modified_at: number;
  assets: MediaAsset[];
  tracks: Track[];
  export: ExportSettings;
}

/** Cambios parciales de un clip (campo ausente = conservar valor actual). */
export interface ClipPatch {
  trim_start?: number;
  trim_end?: number;
  speed?: number;
  volume?: number;
  muted?: boolean;
  voice_effect?: VoiceEffectId;
  name?: string;
  rotation?: number;
  flip_h?: boolean;
  flip_v?: boolean;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  fade_in?: number;
  fade_out?: number;
  overlay_start?: number;
  overlay_x?: number;
  overlay_y?: number;
  overlay_scale?: number;
  canvas_scale?: number;
  canvas_x?: number;
  canvas_y?: number;
  color_intensity?: number;
  voice_intensity?: number;
}

/** Cambios parciales de los ajustes de exportación. */
export interface ExportSettingsPatch {
  aspect?: AspectRatio;
  fps?: number;
  crf?: number;
  preset?: string;
  format?: OutputFormat;
  codec?: VideoCodec;
  audio_bitrate?: number;
  include_audio?: boolean;
  mix_timeline_audio?: boolean;
}

export interface ImportResult {
  asset: MediaAsset;
  project: Project;
  thumbnail_warning: string | null;
}

export interface EngineStatus {
  ffmpeg_available: boolean;
  ffprobe_available: boolean;
  ffmpeg_version: string | null;
  message: string | null;
}

export type ExportStage = 'preparing' | 'rendering' | 'concatenating' | 'done';

export interface ExportProgress {
  stage: ExportStage;
  percent: number;
  clip_index: number;
  clip_count: number;
  message: string;
}

export interface ExportResult {
  output_path: string;
  duration_secs: number;
  timeline_duration: number;
  file_size: number;
  width: number;
  height: number;
}

/** Forma del error que serializa `AppError` al cruzar el IPC. */
export interface ApiError {
  code: string;
  message: string;
}

// ---------------------------------------------------------------------------
// Catálogos de opciones (deben coincidir con las validaciones de Rust)
// ---------------------------------------------------------------------------

/** Presets de codificación ofrecidos en la UI (válidos para libx264 y libx265). */
export const X264_PRESETS = [
  'ultrafast',
  'superfast',
  'veryfast',
  'faster',
  'fast',
  'medium',
  'slow',
  'slower',
  'veryslow',
] as const;

export const PRESET_LABELS: Record<string, string> = {
  ultrafast: 'Ultra rápida (menor compresión)',
  superfast: 'Muy rápida',
  veryfast: 'Muy rápida (recomendada)',
  faster: 'Rápida+',
  fast: 'Rápida',
  medium: 'Equilibrada (más lenta)',
  slow: 'Lenta (mejor compresión)',
  slower: 'Muy lenta',
  veryslow: 'Máxima compresión (la más lenta)',
};

export interface AspectOption {
  value: AspectRatio;
  label: string;
  width: number;
  height: number;
  name: string;
  hint: string;
}

export const ASPECT_OPTIONS: AspectOption[] = [
  { value: 'landscape', label: '16:9', width: 1920, height: 1080, name: 'Horizontal', hint: 'YouTube, TV, escritorio' },
  { value: 'portrait', label: '9:16', width: 1080, height: 1920, name: 'Vertical', hint: 'Shorts, Reels, TikTok' },
  { value: 'square', label: '1:1', width: 1080, height: 1080, name: 'Cuadrado', hint: 'Feed y publicaciones' },
  { value: 'feed', label: '4:5', width: 1080, height: 1350, name: 'Feed vertical', hint: 'Instagram / Facebook' },
  { value: 'classic', label: '4:3', width: 1440, height: 1080, name: 'Clásico', hint: 'Formato tradicional' },
  { value: 'tall', label: '3:4', width: 1080, height: 1440, name: 'Retrato', hint: 'Tablet y retratos' },
];

export interface FormatOption {
  value: OutputFormat;
  label: string;
  extension: string;
  description: string;
  mime: string;
}

export const OUTPUT_FORMATS: FormatOption[] = [
  { value: 'mp4', label: 'MP4', extension: 'mp4', description: 'Máxima compatibilidad (redes, móviles, web)', mime: 'video/mp4' },
  { value: 'mov', label: 'MOV', extension: 'mov', description: 'QuickTime: ideal para editores y Apple', mime: 'video/quicktime' },
  { value: 'mkv', label: 'MKV', extension: 'mkv', description: 'Matroska: contenedor abierto y flexible', mime: 'video/x-matroska' },
];

export interface CodecOption {
  value: VideoCodec;
  label: string;
  name: string;
  description: string;
}

export const VIDEO_CODECS: CodecOption[] = [
  { value: 'h264', label: 'H.264', name: 'H.264 / AVC', description: 'Compatible con todo, rápido de codificar' },
  { value: 'hevc', label: 'H.265', name: 'H.265 / HEVC', description: 'Menor tamaño de archivo, más lento' },
];

/** Bitrates de audio AAC admitidos (kbps). */
export const AUDIO_BITRATES = [96, 128, 192, 256, 320] as const;

/** Fotogramas por segundo sugeridos (el backend admite 1–120). */
export const FPS_OPTIONS = [24, 25, 30, 50, 60] as const;

/** Calidades predefinidas (CRF). Menor CRF = más calidad y tamaño. */
export const QUALITY_PRESETS = [
  { value: 18, label: 'Alta', description: 'CRF 18 · máxima fidelidad' },
  { value: 23, label: 'Equilibrada', description: 'CRF 23 · recomendada' },
  { value: 28, label: 'Compacta', description: 'CRF 28 · archivos pequeños' },
] as const;

export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'mkv', 'm4v', 'webm'];
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'];
export const MEDIA_EXTENSIONS = [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS];
