/** Utilidades puras de tiempo y timeline (compartidas por App y componentes). */
import { ASPECT_OPTIONS, type AspectRatio, type Clip, type Project } from './types';

/** Duración mínima editable de un clip (debe coincidir con `MIN_CLIP_DURATION` en Rust). */
export const MIN_CLIP_DURATION = 0.05;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Velocidad saneada de un clip. */
export function clipSpeed(clip: Clip): number {
  return Number.isFinite(clip.speed) && clip.speed > 0 ? clip.speed : 1;
}

/** Duración del clip medida en el timeline: `(trim_end - trim_start) / speed`. */
export function clipDuration(clip: Clip): number {
  return Math.max(0, clip.trim_end - clip.trim_start) / clipSpeed(clip);
}

/** Instante del timeline en que termina el clip. */
export function clipEnd(clip: Clip): number {
  return clip.timeline_start + clipDuration(clip);
}

/** Volumen lineal mínimo/máximo editables (`0.1 = -20 dB`, `10 = +20 dB`). */
export const MIN_VOLUME = 0.1;
export const MAX_VOLUME = 10;
export const MIN_VOLUME_DB = -20;
export const MAX_VOLUME_DB = 20;

/** Convierte volumen lineal (1 = original) a dB. `0` devuelve `-Infinity`. */
export function volumeToDb(volume: number): number {
  if (!Number.isFinite(volume) || volume <= 0) return -Infinity;
  return 20 * Math.log10(volume);
}

/** Convierte dB a volumen lineal redondeado a milésimas. */
export function dbToVolume(db: number): number {
  const safe = Number.isFinite(db) ? Math.min(Math.max(db, MIN_VOLUME_DB), MAX_VOLUME_DB) : 0;
  return Math.round(10 ** (safe / 20) * 1000) / 1000;
}

/** Texto legible de un volumen lineal en dB (`-∞ dB`, `-6.0 dB`, `+20.0 dB`). */
export function formatVolumeDb(volume: number): string {
  const db = volumeToDb(volume);
  if (!Number.isFinite(db)) return '-∞ dB';
  const rounded = Math.round(db * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} dB`;
}

/** Duración total del proyecto (fin del clip más lejano de cualquier pista). */
export function projectDuration(project: Project): number {
  return project.tracks.reduce((longest, track) => {
    for (const clip of track.clips) {
      const end = clipEnd(clip);
      if (end > longest) longest = end;
    }
    return longest;
  }, 0);
}

/** Busca un clip por id en cualquier pista. */
export function findClip(project: Project, clipId: string | null | undefined): Clip | null {
  if (!clipId) return null;
  for (const track of project.tracks) {
    const found = track.clips.find((clip) => clip.id === clipId);
    if (found) return found;
  }
  return null;
}

/** Clip que ocupa un instante del timeline, priorizando la pista de video. */
export function findClipAtTime(project: Project, time: number): Clip | null {
  const videoTrack = project.tracks.find((track) => track.kind === 'video');
  if (videoTrack) {
    const hit = videoTrack.clips.find(
      (clip) => time >= clip.timeline_start && time < clipEnd(clip),
    );
    if (hit) return hit;
  }
  for (const track of project.tracks) {
    const hit = track.clips.find((clip) => time >= clip.timeline_start && time < clipEnd(clip));
    if (hit) return hit;
  }
  return null;
}

/**
 * Arrastrar un recurso desde Medios a la timeline: la timeline lo detecta por
 * estos MIME personalizados (el tipo indica si es video o audio).
 */
export const ASSET_MIME_VIDEO = 'application/x-lumen-asset-video';
export const ASSET_MIME_AUDIO = 'application/x-lumen-asset-audio';
export const ASSET_MIME = ASSET_MIME_VIDEO;

/** Formatea segundos como `mm:ss`, `hh:mm:ss` o con décimas (`mm:ss.d`). */
export function formatTime(seconds: number, withTenths = false): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const totalTenths = Math.round(safe * 10);
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const secs = totalSeconds % 60;
  const mins = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (value: number) => String(value).padStart(2, '0');
  const base = hours > 0 ? `${pad(hours)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  return withTenths ? `${base}.${tenths}` : base;
}

/** Formatea un tamaño en bytes de forma legible. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value.toFixed(exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}

/** Redondea a milisegundos (evita ruido flotante en los patches). */
export function roundMs(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Ajusta unos grados cualesquiera al múltiplo de 90° más cercano en `0..360`. */
export function normalizeRotation(degrees: number): number {
  if (!Number.isFinite(degrees)) return 0;
  return ((((Math.round(degrees / 90) * 90) % 360) + 360) % 360);
}

/** Opción de relación de aspecto con su resolución de salida. */
export function aspectOption(aspect: AspectRatio) {
  return ASPECT_OPTIONS.find((option) => option.value === aspect) ?? ASPECT_OPTIONS[0];
}

/** Resolución de salida de una relación de aspecto (`16:9` → `1920×1080`). */
export function aspectDimensions(aspect: AspectRatio): [number, number] {
  const option = aspectOption(aspect);
  return [option.width, option.height];
}

/** Escala de lienzo saneada (`0.1..=3`, 1 = encaje original). */
export function clipCanvasScale(clip: Clip): number {
  const value = Number.isFinite(clip.canvas_scale) ? clip.canvas_scale : 1;
  return clamp(value, 0.1, 3);
}

/** Intensidad saneada de un efecto configurable (`0..=1`). */
export function clipIntensity(value: number | undefined): number {
  return clamp(Number.isFinite(value) ? (value as number) : 1, 0, 1);
}

/**
 * Transformación CSS de la vista previa: posición y escala en el lienzo,
 * rotación (reloj) y espejos.
 * El `<video>` usa `object-fit: contain` y ocupa todo el marco, así que el
 * `translate` en porcentaje se mide respecto al cuadro (igual que `canvas_x` /
 * `canvas_y` en la exportación) y la escala se aplica tras rotar y encajar.
 */
export function previewTransform(clip: Clip, frameRatio: number): string {
  const rotation = normalizeRotation(clip.rotation);
  const parts: string[] = [];
  const offsetX = Number.isFinite(clip.canvas_x) ? clamp(clip.canvas_x, -100, 100) : 0;
  const offsetY = Number.isFinite(clip.canvas_y) ? clamp(clip.canvas_y, -100, 100) : 0;
  if (Math.abs(offsetX) > 1e-4 || Math.abs(offsetY) > 1e-4) {
    parts.push(`translate(${offsetX.toFixed(2)}%, ${offsetY.toFixed(2)}%)`);
  }
  parts.push(`rotate(${rotation}deg)`);
  // Al girar 90°/270° el recuadro del video también gira: se reduce para que
  // siga cabiendo entero dentro del marco (sin recortes).
  let fit = rotation % 180 === 0 ? 1 : Math.min(frameRatio, 1 / frameRatio);
  if (!Number.isFinite(fit) || fit <= 0) fit = 1;
  const scale = fit * clipCanvasScale(clip);
  const flipX = clip.flip_h ? -1 : 1;
  const flipY = clip.flip_v ? -1 : 1;
  const sx = scale * flipX;
  const sy = scale * flipY;
  if (Math.abs(sx - 1) > 1e-6 || Math.abs(sy - 1) > 1e-6) {
    parts.push(`scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`);
  }
  return parts.join(' ');
}

/** Filtro CSS equivalente a los ajustes de color del clip para la vista previa. */
export function previewFilter(clip: Clip): string {
  const k = clipIntensity(clip.color_intensity);
  const rawBrightness = Number.isFinite(clip.brightness) ? clip.brightness : 0;
  const rawContrast = Number.isFinite(clip.contrast) ? clip.contrast : 1;
  const rawSaturation = Number.isFinite(clip.saturation) ? clip.saturation : 1;
  const brightness = Math.max(0, 1 + rawBrightness * k);
  const contrast = Math.max(0, 1 + (rawContrast - 1) * k);
  const saturate = Math.max(0, 1 + (rawSaturation - 1) * k);
  if (Math.abs(brightness - 1) < 1e-6 && Math.abs(contrast - 1) < 1e-6 && Math.abs(saturate - 1) < 1e-6) {
    return 'none';
  }
  return `brightness(${brightness.toFixed(3)}) contrast(${contrast.toFixed(3)}) saturate(${saturate.toFixed(3)})`;
}

/** Opacidad del velo negro de fundido en un instante del timeline (0 = sin fundido). */
export function fadeOverlayOpacity(clip: Clip, timelineTime: number): number {
  const relative = clamp(timelineTime - clip.timeline_start, 0, clipDuration(clip));
  let opacity = 0;
  if (clip.fade_in > 1e-9 && relative < clip.fade_in) {
    opacity = Math.max(opacity, 1 - relative / clip.fade_in);
  }
  const remaining = clipDuration(clip) - relative;
  if (clip.fade_out > 1e-9 && remaining < clip.fade_out) {
    opacity = Math.max(opacity, 1 - Math.max(0, remaining) / clip.fade_out);
  }
  return clamp(opacity, 0, 1);
}

/** `true` si el clip tiene algún efecto visual, de lienzo, fundido o voz activo. */
export function clipHasEffects(clip: Clip): boolean {
  const colorActive =
    clipIntensity(clip.color_intensity) > 1e-9 &&
    (Math.abs(clip.brightness) > 1e-9 ||
      Math.abs(clip.contrast - 1) > 1e-9 ||
      Math.abs(clip.saturation - 1) > 1e-9);
  const canvasActive =
    Math.abs(clipCanvasScale(clip) - 1) > 1e-6 ||
    (Number.isFinite(clip.canvas_x) && Math.abs(clip.canvas_x) > 1e-6) ||
    (Number.isFinite(clip.canvas_y) && Math.abs(clip.canvas_y) > 1e-6);
  const voiceActive = clip.voice_effect !== 'none' && clipIntensity(clip.voice_intensity) > 1e-9;
  return (
    normalizeRotation(clip.rotation) !== 0 ||
    clip.flip_h ||
    clip.flip_v ||
    colorActive ||
    canvasActive ||
    clip.fade_in > 1e-9 ||
    clip.fade_out > 1e-9 ||
    voiceActive
  );
}

/**
 * Siguiente clip reproducible dentro de la misma pista que `clipId` (o `null` si
 * ya es el último). Los clips de una pista son contiguos, así que basta con el
 * siguiente de la lista.
 */
export function nextClipInTrack(project: Project, clipId: string): Clip | null {
  for (const track of project.tracks) {
    const index = track.clips.findIndex((clip) => clip.id === clipId);
    if (index < 0) continue;
    const current = track.clips[index];
    const next = track.clips[index + 1] ?? null;
    if (!next) return null;
    return next.timeline_start >= clipEnd(current) - 1e-4 ? next : null;
  }
  return null;
}
