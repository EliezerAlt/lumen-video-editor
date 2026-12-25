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

/** Duración total del proyecto (fin del clip más lejano). */
export function projectDuration(project: Project): number {
  return project.tracks.reduce((longest, track) => {
    const last = track.clips[track.clips.length - 1];
    return last ? Math.max(longest, clipEnd(last)) : longest;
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

/**
 * Transformación CSS de la vista previa: rotación (reloj) y espejos.
 * El `<video>` usa `object-fit: contain`, así que al rotar 90°/270° el contenido
 * ya cabe dentro del marco sin recortarse.
 */
export function previewTransform(clip: Clip, frameRatio: number): string {
  const rotation = normalizeRotation(clip.rotation);
  const parts = [`rotate(${rotation}deg)`];
  // Al girar 90°/270° el recuadro del video también gira: se reduce para que
  // siga cabiendo entero dentro del marco (sin recortes).
  let scale = rotation % 180 === 0 ? 1 : Math.min(frameRatio, 1 / frameRatio);
  if (!Number.isFinite(scale) || scale <= 0) scale = 1;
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
  const brightness = Math.max(0, 1 + (Number.isFinite(clip.brightness) ? clip.brightness : 0));
  const contrast = Math.max(0, Number.isFinite(clip.contrast) ? clip.contrast : 1);
  const saturate = Math.max(0, Number.isFinite(clip.saturation) ? clip.saturation : 1);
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

/** `true` si el clip tiene algún efecto visual o de fundido distinto del original. */
export function clipHasEffects(clip: Clip): boolean {
  return (
    normalizeRotation(clip.rotation) !== 0 ||
    clip.flip_h ||
    clip.flip_v ||
    Math.abs(clip.brightness) > 1e-9 ||
    Math.abs(clip.contrast - 1) > 1e-9 ||
    Math.abs(clip.saturation - 1) > 1e-9 ||
    clip.fade_in > 1e-9 ||
    clip.fade_out > 1e-9
  );
}
