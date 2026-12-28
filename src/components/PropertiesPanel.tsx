import { useCallback, useState, type ReactNode } from 'react';

import {
  OUTPUT_FORMATS,
  QUALITY_PRESETS,
  VIDEO_CODECS,
  type Clip,
  type ClipPatch,
  type MediaAsset,
  type Project,
  type TrackKind,
} from '../types';
import {
  MIN_CLIP_DURATION,
  MAX_VOLUME_DB,
  MIN_VOLUME_DB,
  aspectDimensions,
  aspectOption,
  clamp,
  clipCanvasScale,
  clipDuration,
  clipHasEffects,
  clipIntensity,
  dbToVolume,
  formatTime,
  normalizeRotation,
  projectDuration,
  roundMs,
  volumeToDb,
} from '../utils';
import { VOICE_EFFECTS, voiceEffectPreset } from '../voiceEffects';
import {
  IconFlipH,
  IconFlipV,
  IconRotateLeft,
  IconRotateRight,
  IconSettings,
  IconSpeaker,
  IconSpeakerOff,
} from './Icons';

interface PropertiesPanelProps {
  project: Project;
  clip: Clip | null;
  asset: MediaAsset | null;
  /** Pista del clip seleccionado (`overlay` muestra los ajustes de superposición). */
  trackKind?: TrackKind | null;
  busy: boolean;
  /** Devuelve `true` si el backend aceptó el cambio. */
  onPatchClip: (clipId: string, patch: ClipPatch) => Promise<boolean>;
  onOpenExport: () => void;
}

type InspectorTab = 'video' | 'audio' | 'speed' | 'adjust' | 'export';

const INSPECTOR_TABS: { id: InspectorTab; label: string }[] = [
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
  { id: 'speed', label: 'Velocidad' },
  { id: 'adjust', label: 'Ajustar' },
  { id: 'export', label: 'Exportar' },
];

const SPEED_MIN = 0.1;
const SPEED_MAX = 10;
const SPEED_SLIDER_MAX = 4;
const SPEED_PRESETS = [0.1, 0.25, 0.5, 1, 1.5, 2, 4, 8];

/** Redondea un valor en dB a una décima dentro de `[-20, +20]`. */
function clampDb(value: number): number {
  const safe = Number.isFinite(value) ? value : 0;
  return clamp(Math.round(safe * 10) / 10, MIN_VOLUME_DB, MAX_VOLUME_DB);
}

/** Etiqueta de un valor en dB ya redondeado (`+6.0 dB`, `-20.0 dB`). */
function formatDb(db: number): string {
  const rounded = clampDb(db);
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)} dB`;
}

function useDraft<T>(key: string, source: T): [T, (next: T) => void, () => void] {
  const [state, setState] = useState<{ key: string; value: T } | null>(null);
  const value = state && state.key === key ? state.value : source;
  const set = useCallback((next: T) => setState({ key, value: next }), [key]);
  const reset = useCallback(() => setState(null), []);
  return [value, set, reset];
}

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="prop-section">
      <div className="prop-section-head">
        <h3>{title}</h3>
        {aside}
      </div>
      {children}
    </div>
  );
}

function stepSeconds(value: number): number {
  return Math.round(value * 20) / 20;
}

export default function PropertiesPanel({
  project,
  clip,
  asset,
  trackKind,
  busy,
  onPatchClip,
  onOpenExport,
}: PropertiesPanelProps) {
  const [tab, setTab] = useState<InspectorTab>('audio');
  const [audioSubTab, setAudioSubTab] = useState<'basic' | 'voice'>('basic');

  // --- Borradores ---
  const trimKey = clip ? `${clip.id}:${clip.trim_start}:${clip.trim_end}` : 'none';
  const speedKey = clip ? `${clip.id}:${clip.speed}` : 'none';
  const volumeKey = clip ? `${clip.id}:${clip.volume}` : 'none';
  const brightnessKey = clip ? `${clip.id}:${clip.brightness}` : 'none';
  const contrastKey = clip ? `${clip.id}:${clip.contrast}` : 'none';
  const saturationKey = clip ? `${clip.id}:${clip.saturation}` : 'none';
  const fadeKey = clip
    ? `${clip.id}:${clip.fade_in}:${clip.fade_out}:${clip.speed}:${clip.trim_end}`
    : 'none';
  const canvasKey = clip
    ? `${clip.id}:${clip.canvas_scale}:${clip.canvas_x}:${clip.canvas_y}`
    : 'none';
  const colorIntensityKey = clip ? `${clip.id}:${clip.color_intensity}` : 'none';
  const voiceIntensityKey = clip ? `${clip.id}:${clip.voice_intensity}` : 'none';

  const [trim, setTrim, resetTrim] = useDraft(trimKey, {
    start: clip?.trim_start ?? 0,
    end: clip?.trim_end ?? 0,
  });
  const [speed, setSpeed, resetSpeed] = useDraft(
    speedKey,
    clip ? clamp(clip.speed, SPEED_MIN, SPEED_MAX) : 1,
  );
  const [volumeDb, setVolumeDb, resetVolumeDb] = useDraft(
    volumeKey,
    clip ? (clip.volume > 0 ? clampDb(volumeToDb(clip.volume)) : MIN_VOLUME_DB) : 0,
  );
  const overlayKey = clip
    ? `${clip.id}:${clip.overlay_x}:${clip.overlay_y}:${clip.overlay_scale}:${clip.overlay_start}`
    : 'none';
  const [overlayX, setOverlayX, resetOverlayX] = useDraft(overlayKey, clip?.overlay_x ?? 75);
  const [overlayY, setOverlayY, resetOverlayY] = useDraft(overlayKey, clip?.overlay_y ?? 75);
  const [overlayScale, setOverlayScale, resetOverlayScale] = useDraft(
    overlayKey,
    clip?.overlay_scale ?? 30,
  );
  const [overlayStart, setOverlayStart, resetOverlayStart] = useDraft(
    overlayKey,
    clip?.overlay_start ?? 0,
  );
  const [brightness, setBrightness, resetBrightness] = useDraft(
    brightnessKey,
    clip ? Math.round(clip.brightness * 100) : 0,
  );
  const [contrast, setContrast, resetContrast] = useDraft(
    contrastKey,
    clip ? Math.round(clip.contrast * 100) : 100,
  );
  const [saturation, setSaturation, resetSaturation] = useDraft(
    saturationKey,
    clip ? Math.round(clip.saturation * 100) : 100,
  );
  const [fadeIn, setFadeIn, resetFadeIn] = useDraft(fadeKey, clip?.fade_in ?? 0);
  const [fadeOut, setFadeOut, resetFadeOut] = useDraft(fadeKey, clip?.fade_out ?? 0);
  const [canvasScale, setCanvasScale, resetCanvasScale] = useDraft(
    canvasKey,
    clip ? Math.round(clipCanvasScale(clip) * 100) : 100,
  );
  const [canvasX, setCanvasX, resetCanvasX] = useDraft(
    canvasKey,
    clip ? clamp(Number.isFinite(clip.canvas_x) ? clip.canvas_x : 0, -100, 100) : 0,
  );
  const [canvasY, setCanvasY, resetCanvasY] = useDraft(
    canvasKey,
    clip ? clamp(Number.isFinite(clip.canvas_y) ? clip.canvas_y : 0, -100, 100) : 0,
  );
  const [colorIntensity, setColorIntensity, resetColorIntensity] = useDraft(
    colorIntensityKey,
    clip ? Math.round(clipIntensity(clip.color_intensity) * 100) : 100,
  );
  const [voiceIntensity, setVoiceIntensity, resetVoiceIntensity] = useDraft(
    voiceIntensityKey,
    clip ? Math.round(clipIntensity(clip.voice_intensity) * 100) : 100,
  );

  // ----- Commits -----

  const commitTrim = async () => {
    if (!clip || !asset) return;
    const start = roundMs(trim.start);
    const end = roundMs(trim.end);
    const unchanged =
      Math.abs(start - clip.trim_start) < 1e-4 && Math.abs(end - clip.trim_end) < 1e-4;
    if (!unchanged) await onPatchClip(clip.id, { trim_start: start, trim_end: end });
    resetTrim();
  };

  const commitSpeed = async () => {
    if (!clip) return;
    const next = Math.round(speed * 100) / 100;
    if (Math.abs(next - clip.speed) > 1e-4) await onPatchClip(clip.id, { speed: next });
    resetSpeed();
  };

  const applySpeed = async (value: number) => {
    if (!clip) return;
    await onPatchClip(clip.id, { speed: value });
    resetSpeed();
  };

  const commitVolume = async (explicitDb?: number) => {
    if (!clip) return;
    const db = clampDb(
      typeof explicitDb === 'number' && Number.isFinite(explicitDb) ? explicitDb : volumeDb,
    );
    const linear = dbToVolume(db);
    if (Math.abs(linear - clip.volume) > 1e-4) {
      await onPatchClip(clip.id, { volume: linear });
    }
    resetVolumeDb();
  };

  const commitOverlayX = async (explicit?: number) => {
    if (!clip || trackKind !== 'overlay') return;
    const value = clamp(Math.round((explicit ?? overlayX) * 10) / 10, 0, 100);
    if (Math.abs(value - clip.overlay_x) > 1e-4) {
      await onPatchClip(clip.id, { overlay_x: value });
    }
    resetOverlayX();
  };

  const commitOverlayY = async (explicit?: number) => {
    if (!clip || trackKind !== 'overlay') return;
    const value = clamp(Math.round((explicit ?? overlayY) * 10) / 10, 0, 100);
    if (Math.abs(value - clip.overlay_y) > 1e-4) {
      await onPatchClip(clip.id, { overlay_y: value });
    }
    resetOverlayY();
  };

  const commitOverlayScale = async (explicit?: number) => {
    if (!clip || trackKind !== 'overlay') return;
    const value = clamp(Math.round((explicit ?? overlayScale) * 10) / 10, 5, 100);
    if (Math.abs(value - clip.overlay_scale) > 1e-4) {
      await onPatchClip(clip.id, { overlay_scale: value });
    }
    resetOverlayScale();
  };

  const commitOverlayStart = async (explicit?: number) => {
    if (!clip || trackKind !== 'overlay') return;
    const value = Math.max(0, roundMs(explicit ?? overlayStart));
    if (Math.abs(value - clip.overlay_start) > 1e-4) {
      await onPatchClip(clip.id, { overlay_start: value });
    }
    resetOverlayStart();
  };

  const commitBrightness = async () => {
    if (!clip) return;
    const value = clamp(Math.round(brightness), -100, 100) / 100;
    if (Math.abs(value - clip.brightness) > 1e-4) {
      await onPatchClip(clip.id, { brightness: value });
    }
    resetBrightness();
  };

  const commitContrast = async () => {
    if (!clip) return;
    const value = clamp(Math.round(contrast), 0, 200) / 100;
    if (Math.abs(value - clip.contrast) > 1e-4) {
      await onPatchClip(clip.id, { contrast: value });
    }
    resetContrast();
  };

  const commitSaturation = async () => {
    if (!clip) return;
    const value = clamp(Math.round(saturation), 0, 300) / 100;
    if (Math.abs(value - clip.saturation) > 1e-4) {
      await onPatchClip(clip.id, { saturation: value });
    }
    resetSaturation();
  };

  const commitFadeIn = async () => {
    if (!clip) return;
    const duration = clipDuration(clip);
    const max = Math.max(0, duration - clip.fade_out);
    const value = roundMs(clamp(fadeIn, 0, max));
    if (Math.abs(value - clip.fade_in) > 1e-4) {
      await onPatchClip(clip.id, { fade_in: value });
    }
    resetFadeIn();
  };

  const commitFadeOut = async () => {
    if (!clip) return;
    const duration = clipDuration(clip);
    const max = Math.max(0, duration - clip.fade_in);
    const value = roundMs(clamp(fadeOut, 0, max));
    if (Math.abs(value - clip.fade_out) > 1e-4) {
      await onPatchClip(clip.id, { fade_out: value });
    }
    resetFadeOut();
  };

  const commitCanvasScale = async (explicit?: number) => {
    if (!clip) return;
    const value = clamp(Math.round(explicit ?? canvasScale), 10, 300) / 100;
    if (Math.abs(value - clipCanvasScale(clip)) > 1e-4) {
      await onPatchClip(clip.id, { canvas_scale: value });
    }
    resetCanvasScale();
  };

  const commitCanvasX = async (explicit?: number) => {
    if (!clip) return;
    const value = clamp(Math.round((explicit ?? canvasX) * 10) / 10, -100, 100);
    if (Math.abs(value - (Number.isFinite(clip.canvas_x) ? clip.canvas_x : 0)) > 1e-4) {
      await onPatchClip(clip.id, { canvas_x: value });
    }
    resetCanvasX();
  };

  const commitCanvasY = async (explicit?: number) => {
    if (!clip) return;
    const value = clamp(Math.round((explicit ?? canvasY) * 10) / 10, -100, 100);
    if (Math.abs(value - (Number.isFinite(clip.canvas_y) ? clip.canvas_y : 0)) > 1e-4) {
      await onPatchClip(clip.id, { canvas_y: value });
    }
    resetCanvasY();
  };

  const commitColorIntensity = async (explicit?: number) => {
    if (!clip) return;
    const value = clamp(Math.round(explicit ?? colorIntensity), 0, 100) / 100;
    if (Math.abs(value - clipIntensity(clip.color_intensity)) > 1e-4) {
      await onPatchClip(clip.id, { color_intensity: value });
    }
    resetColorIntensity();
  };

  const commitVoiceIntensity = async (explicit?: number) => {
    if (!clip) return;
    const value = clamp(Math.round(explicit ?? voiceIntensity), 0, 100) / 100;
    if (Math.abs(value - clipIntensity(clip.voice_intensity)) > 1e-4) {
      await onPatchClip(clip.id, { voice_intensity: value });
    }
    resetVoiceIntensity();
  };

  // ----- Valores derivados -----

  const assetDuration = asset?.duration ?? 0;
  const clipTimelineDuration = clip ? clipDuration(clip) : 0;
  const fitStep = (value: number) => Math.max(0, Math.floor(value * 20 + 1e-6) / 20);
  const maxFadeIn = clip ? fitStep(Math.max(0, clipTimelineDuration - clip.fade_out)) : 0;
  const maxFadeOut = clip ? fitStep(Math.max(0, clipTimelineDuration - clip.fade_in)) : 0;
  const fadeInValue = clamp(fadeIn, 0, maxFadeIn);
  const fadeOutValue = clamp(fadeOut, 0, maxFadeOut);

  const rotation = clip ? normalizeRotation(clip.rotation) : 0;
  const geometryAdjusted = Boolean(clip && (rotation !== 0 || clip.flip_h || clip.flip_v));
  const hasColorValues = Boolean(
    clip &&
      (Math.abs(clip.brightness) > 1e-9 ||
        Math.abs(clip.contrast - 1) > 1e-9 ||
        Math.abs(clip.saturation - 1) > 1e-9),
  );
  const colorAdjusted = Boolean(
    clip && (hasColorValues || Math.abs(clipIntensity(clip.color_intensity) - 1) > 1e-4),
  );
  const canvasAdjusted = Boolean(
    clip &&
      (Math.abs(clipCanvasScale(clip) - 1) > 1e-4 ||
        Math.abs(Number.isFinite(clip.canvas_x) ? clip.canvas_x : 0) > 1e-4 ||
        Math.abs(Number.isFinite(clip.canvas_y) ? clip.canvas_y : 0) > 1e-4),
  );
  const audioAdjusted = Boolean(
    clip &&
      (Math.abs(clip.volume - 1) > 1e-4 ||
        clip.fade_in > 1e-9 ||
        clip.fade_out > 1e-9 ||
        clip.muted ||
        clip.voice_effect !== 'none' ||
        Math.abs(clipIntensity(clip.voice_intensity) - 1) > 1e-4),
  );
  const activeVoice = voiceEffectPreset(clip?.voice_effect);

  const [exportWidth, exportHeight] = aspectDimensions(project.export.aspect);
  const exportAspect = aspectOption(project.export.aspect);
  const exportFormat = OUTPUT_FORMATS.find((option) => option.value === project.export.format);
  const exportCodec = VIDEO_CODECS.find((option) => option.value === project.export.codec);
  const exportQuality =
    QUALITY_PRESETS.find((option) => option.value === project.export.crf)?.label ??
    `CRF ${project.export.crf}`;
  const audioBitrate = project.export.audio_bitrate;
  const overlayMaxStart = Math.max(10, projectDuration(project));

  return (
    <aside className="properties">
      <div className="inspector-tabs" role="tablist" aria-label="Propiedades del clip">
        {INSPECTOR_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`inspector-tab ${tab === item.id ? 'active' : ''}`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="properties-scroll">
        {tab === 'export' ? (
          <Section
            title="Exportación"
            aside={<span className="chip">{project.export.format.toUpperCase()}</span>}
          >
            <div className="info-grid">
              <div>
                <span>Formato</span>
                <strong>
                  {exportFormat?.label ?? project.export.format.toUpperCase()} ·{' '}
                  {exportCodec?.label ?? project.export.codec}
                </strong>
              </div>
              <div>
                <span>Resolución</span>
                <strong>
                  {exportWidth}×{exportHeight} ({exportAspect.label})
                </strong>
              </div>
              <div>
                <span>Fotogramas</span>
                <strong>{project.export.fps} fps</strong>
              </div>
              <div>
                <span>Calidad</span>
                <strong>
                  {exportQuality} · {project.export.preset}
                </strong>
              </div>
              <div>
                <span>Audio</span>
                <strong>
                  {project.export.include_audio ? `AAC ${audioBitrate} kbps` : 'Sin pista de audio'}
                </strong>
              </div>
              <div>
                <span>Relación</span>
                <strong>
                  {exportAspect.name} {exportAspect.label}
                </strong>
              </div>
            </div>
            <button className="btn btn-primary btn-block" disabled={busy} onClick={onOpenExport}>
              <IconSettings size={15} />
              Configurar exportación…
            </button>
            <p className="field-note">
              El diálogo de exportación permite cambiar formato, resolución, códec, calidad, fps y
              audio antes de elegir el archivo de destino.
            </p>
          </Section>
        ) : !clip || !asset ? (
          <div className="empty-props">
            <p>Selecciona un clip del timeline para ajustar su video, audio, velocidad y color.</p>
          </div>
        ) : (
          <>
            {trackKind === 'overlay' && (
              <Section
                title="Superposición (PiP)"
                aside={<span className="chip chip-on">Sobre el video</span>}
              >
                <label className="field">
                  <div className="field-head">
                    <span>Inicio en el timeline</span>
                    <output className="cap-value-box">
                      {formatTime(clamp(overlayStart, 0, overlayMaxStart), true)}
                    </output>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={overlayMaxStart}
                    step={0.05}
                    value={clamp(overlayStart, 0, overlayMaxStart)}
                    disabled={busy}
                    onChange={(event) => setOverlayStart(Number(event.target.value))}
                    onPointerUp={(event) =>
                      void commitOverlayStart(Number(event.currentTarget.value))
                    }
                    onKeyUp={(event) => void commitOverlayStart(Number(event.currentTarget.value))}
                    aria-label="Inicio de la superposición"
                  />
                </label>
                <label className="field">
                  <div className="field-head">
                    <span>Posición horizontal</span>
                    <output className="cap-value-box">{Math.round(overlayX)}%</output>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={0.5}
                    value={clamp(overlayX, 0, 100)}
                    disabled={busy}
                    onChange={(event) => setOverlayX(Number(event.target.value))}
                    onPointerUp={(event) =>
                      void commitOverlayX(Number(event.currentTarget.value))
                    }
                    onKeyUp={(event) => void commitOverlayX(Number(event.currentTarget.value))}
                    aria-label="Posición horizontal de la superposición"
                  />
                </label>
                <label className="field">
                  <div className="field-head">
                    <span>Posición vertical</span>
                    <output className="cap-value-box">{Math.round(overlayY)}%</output>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={0.5}
                    value={clamp(overlayY, 0, 100)}
                    disabled={busy}
                    onChange={(event) => setOverlayY(Number(event.target.value))}
                    onPointerUp={(event) =>
                      void commitOverlayY(Number(event.currentTarget.value))
                    }
                    onKeyUp={(event) => void commitOverlayY(Number(event.currentTarget.value))}
                    aria-label="Posición vertical de la superposición"
                  />
                </label>
                <label className="field">
                  <div className="field-head">
                    <span>Tamaño (ancho del cuadro)</span>
                    <output className="cap-value-box">{Math.round(overlayScale)}%</output>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={100}
                    step={1}
                    value={clamp(overlayScale, 5, 100)}
                    disabled={busy}
                    onChange={(event) => setOverlayScale(Number(event.target.value))}
                    onPointerUp={(event) =>
                      void commitOverlayScale(Number(event.currentTarget.value))
                    }
                    onKeyUp={(event) =>
                      void commitOverlayScale(Number(event.currentTarget.value))
                    }
                    aria-label="Tamaño de la superposición"
                  />
                </label>
                <div className="chip-row">
                  {[
                    { label: '↖', x: 18, y: 18 },
                    { label: '↗', x: 82, y: 18 },
                    { label: 'Centro', x: 50, y: 50 },
                    { label: '↙', x: 18, y: 82 },
                    { label: '↘', x: 82, y: 82 },
                  ].map((spot) => (
                    <button
                      key={spot.label}
                      type="button"
                      className="chip-btn"
                      disabled={busy}
                      onClick={() =>
                        void onPatchClip(clip.id, { overlay_x: spot.x, overlay_y: spot.y })
                      }
                      title={`Colocar en ${spot.label} (${spot.x}% / ${spot.y}%)`}
                    >
                      {spot.label}
                    </button>
                  ))}
                </div>
                <p className="field-note">
                  El video se superpone al de la pista principal en la posición y tamaño
                  indicados (% del cuadro).
                </p>
              </Section>
            )}

            {tab === 'video' && (
              <>
                <Section
                  title="Clip"
                  aside={
                    clipHasEffects(clip) ? <span className="chip chip-on">Con efectos</span> : undefined
                  }
                >
                  <input
                    key={`${clip.id}:${clip.name}`}
                    className="text-input"
                    type="text"
                    defaultValue={clip.name}
                    maxLength={120}
                    disabled={busy}
                    aria-label="Nombre del clip"
                    onBlur={(event) => {
                      const value = event.target.value.trim();
                      if (value && value !== clip.name) void onPatchClip(clip.id, { name: value });
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur();
                    }}
                  />
                  <div className="info-grid">
                    <div>
                      <span>En el timeline</span>
                      <strong>
                        {formatTime(clip.timeline_start, true)} →{' '}
                        {formatTime(clip.timeline_start + clipTimelineDuration, true)}
                      </strong>
                    </div>
                    <div>
                      <span>Duración</span>
                      <strong>{formatTime(clipTimelineDuration, true)}</strong>
                    </div>
                    <div>
                      <span>Recorte origen</span>
                      <strong>
                        {formatTime(clip.trim_start, true)} → {formatTime(clip.trim_end, true)}
                      </strong>
                    </div>
                    <div>
                      <span>Archivo</span>
                      <strong>
                        {asset.kind === 'video'
                          ? `${asset.width}×${asset.height} · ${asset.fps} fps`
                          : 'Solo audio'}
                      </strong>
                    </div>
                  </div>
                </Section>

                <Section
                  title="Recorte"
                  aside={<span className="muted small">{formatTime(assetDuration)} origen</span>}
                >
                  <label className="field">
                    <div className="field-head">
                      <span>Inicio</span>
                      <output className="cap-value-box">{formatTime(trim.start, true)}</output>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, assetDuration - MIN_CLIP_DURATION)}
                      step={0.01}
                      value={clamp(trim.start, 0, Math.max(0, assetDuration - MIN_CLIP_DURATION))}
                      disabled={busy}
                      onChange={(event) => {
                        const maxStart = Math.max(0, trim.end - MIN_CLIP_DURATION);
                        setTrim({
                          start: clamp(Number(event.target.value), 0, maxStart),
                          end: trim.end,
                        });
                      }}
                      onPointerUp={() => void commitTrim()}
                      onKeyUp={() => void commitTrim()}
                    />
                  </label>
                  <label className="field">
                    <div className="field-head">
                      <span>Fin</span>
                      <output className="cap-value-box">{formatTime(trim.end, true)}</output>
                    </div>
                    <input
                      type="range"
                      min={MIN_CLIP_DURATION}
                      max={Math.max(MIN_CLIP_DURATION, assetDuration)}
                      step={0.01}
                      value={clamp(
                        trim.end,
                        MIN_CLIP_DURATION,
                        Math.max(MIN_CLIP_DURATION, assetDuration),
                      )}
                      disabled={busy}
                      onChange={(event) => {
                        const minEnd = trim.start + MIN_CLIP_DURATION;
                        setTrim({
                          start: trim.start,
                          end: clamp(Number(event.target.value), minEnd, Math.max(minEnd, assetDuration)),
                        });
                      }}
                      onPointerUp={() => void commitTrim()}
                      onKeyUp={() => void commitTrim()}
                    />
                  </label>
                </Section>

                <Section
                  title="Transformar"
                  aside={
                    <button
                      type="button"
                      className="link-btn"
                      disabled={busy || !geometryAdjusted}
                      onClick={() =>
                        void onPatchClip(clip.id, { rotation: 0, flip_h: false, flip_v: false })
                      }
                    >
                      Restablecer
                    </button>
                  }
                >
                  <div className="icon-grid">
                    <button
                      type="button"
                      className="tool-btn"
                      disabled={busy}
                      onClick={() =>
                        void onPatchClip(clip.id, { rotation: normalizeRotation(rotation + 270) })
                      }
                    >
                      <IconRotateLeft size={17} />
                      <span>90° izq.</span>
                    </button>
                    <button
                      type="button"
                      className="tool-btn"
                      disabled={busy}
                      onClick={() =>
                        void onPatchClip(clip.id, { rotation: normalizeRotation(rotation + 90) })
                      }
                    >
                      <IconRotateRight size={17} />
                      <span>90° der.</span>
                    </button>
                    <button
                      type="button"
                      className={`tool-btn ${clip.flip_h ? 'active' : ''}`}
                      disabled={busy}
                      onClick={() => void onPatchClip(clip.id, { flip_h: !clip.flip_h })}
                    >
                      <IconFlipH size={17} />
                      <span>Espejo H</span>
                    </button>
                    <button
                      type="button"
                      className={`tool-btn ${clip.flip_v ? 'active' : ''}`}
                      disabled={busy}
                      onClick={() => void onPatchClip(clip.id, { flip_v: !clip.flip_v })}
                    >
                      <IconFlipV size={17} />
                      <span>Espejo V</span>
                    </button>
                  </div>
                </Section>

                {trackKind === 'video' && asset.kind === 'video' && (
                  <Section
                    title="Lienzo"
                    aside={
                      <button
                        type="button"
                        className="link-btn"
                        disabled={busy || !canvasAdjusted}
                        onClick={() =>
                          void onPatchClip(clip.id, {
                            canvas_scale: 1,
                            canvas_x: 0,
                            canvas_y: 0,
                          })
                        }
                      >
                        Restablecer
                      </button>
                    }
                  >
                    <label className="field">
                      <div className="field-head">
                        <span>Escala</span>
                        <output className="cap-value-box">{Math.round(canvasScale)}%</output>
                      </div>
                      <input
                        type="range"
                        min={10}
                        max={300}
                        step={1}
                        value={clamp(canvasScale, 10, 300)}
                        disabled={busy}
                        onChange={(event) => setCanvasScale(Number(event.target.value))}
                        onPointerUp={(event) =>
                          void commitCanvasScale(Number(event.currentTarget.value))
                        }
                        onKeyUp={(event) => {
                          setCanvasScale(Number(event.currentTarget.value));
                          void commitCanvasScale(Number(event.currentTarget.value));
                        }}
                        aria-label="Escala del video en el lienzo"
                      />
                    </label>
                    <label className="field">
                      <div className="field-head">
                        <span>Posición horizontal</span>
                        <output className="cap-value-box">
                          {canvasX > 0 ? '+' : ''}
                          {Math.round(canvasX)}%
                        </output>
                      </div>
                      <input
                        type="range"
                        min={-100}
                        max={100}
                        step={0.5}
                        value={clamp(canvasX, -100, 100)}
                        disabled={busy}
                        onChange={(event) => setCanvasX(Number(event.target.value))}
                        onPointerUp={(event) => void commitCanvasX(Number(event.currentTarget.value))}
                        onKeyUp={(event) => {
                          setCanvasX(Number(event.currentTarget.value));
                          void commitCanvasX(Number(event.currentTarget.value));
                        }}
                        aria-label="Posición horizontal del video en el lienzo"
                      />
                    </label>
                    <label className="field">
                      <div className="field-head">
                        <span>Posición vertical</span>
                        <output className="cap-value-box">
                          {canvasY > 0 ? '+' : ''}
                          {Math.round(canvasY)}%
                        </output>
                      </div>
                      <input
                        type="range"
                        min={-100}
                        max={100}
                        step={0.5}
                        value={clamp(canvasY, -100, 100)}
                        disabled={busy}
                        onChange={(event) => setCanvasY(Number(event.target.value))}
                        onPointerUp={(event) => void commitCanvasY(Number(event.currentTarget.value))}
                        onKeyUp={(event) => {
                          setCanvasY(Number(event.currentTarget.value));
                          void commitCanvasY(Number(event.currentTarget.value));
                        }}
                        aria-label="Posición vertical del video en el lienzo"
                      />
                    </label>
                    <div className="chip-row">
                      {[
                        { label: 'Centro', x: 0, y: 0 },
                        { label: '←', x: -25, y: 0 },
                        { label: '→', x: 25, y: 0 },
                        { label: '↑', x: 0, y: -25 },
                        { label: '↓', x: 0, y: 25 },
                      ].map((spot) => (
                        <button
                          key={spot.label}
                          type="button"
                          className={`chip-btn ${
                            Math.abs((Number.isFinite(clip.canvas_x) ? clip.canvas_x : 0) - spot.x) < 0.05 &&
                            Math.abs((Number.isFinite(clip.canvas_y) ? clip.canvas_y : 0) - spot.y) < 0.05
                              ? 'active'
                              : ''
                          }`}
                          disabled={busy}
                          onClick={() =>
                            void onPatchClip(clip.id, { canvas_x: spot.x, canvas_y: spot.y })
                          }
                          title={`Mover a ${spot.label} (${spot.x}% / ${spot.y}%)`}
                        >
                          {spot.label}
                        </button>
                      ))}
                    </div>
                    <p className="field-note">
                      También puedes arrastrar el video directamente en la vista previa; doble clic
                      lo centra y restablece la escala.
                    </p>
                  </Section>
                )}
              </>
            )}

            {tab === 'audio' && (
              <>
                <div className="subtabs">
                  <button
                    type="button"
                    className={`subtab ${audioSubTab === 'basic' ? 'active' : ''}`}
                    onClick={() => setAudioSubTab('basic')}
                  >
                    Básico
                  </button>
                  <button
                    type="button"
                    className={`subtab ${audioSubTab === 'voice' ? 'active' : ''}`}
                    onClick={() => setAudioSubTab('voice')}
                  >
                    Modificador de voz
                  </button>
                </div>

                {audioSubTab === 'basic' ? (
                  <>
                    <Section
                      title="Básico"
                      aside={
                        <div className="inline-actions">
                          <button
                            className={`icon-btn ${clip.muted ? 'danger' : ''}`}
                            disabled={busy || !asset.has_audio}
                            onClick={() => void onPatchClip(clip.id, { muted: !clip.muted })}
                            title={clip.muted ? 'Reactivar audio' : 'Silenciar clip'}
                          >
                            {clip.muted ? <IconSpeakerOff size={15} /> : <IconSpeaker size={15} />}
                          </button>
                          <button
                            type="button"
                            className="link-btn"
                            disabled={busy || !audioAdjusted}
                            onClick={() =>
                              void onPatchClip(clip.id, {
                                volume: 1,
                                muted: false,
                                fade_in: 0,
                                fade_out: 0,
                                voice_effect: 'none',
                                voice_intensity: 1,
                              })
                            }
                          >
                            ↺
                          </button>
                        </div>
                      }
                    >
                      <label className="field">
                        <div className="field-head">
                          <span>Volumen</span>
                          <output className="cap-value-box">
                            {clip.muted
                              ? '-∞ dB'
                              : clip.volume <= 0 && volumeDb <= MIN_VOLUME_DB
                                ? '-∞ dB'
                                : formatDb(volumeDb)}
                          </output>
                        </div>
                        <input
                          type="range"
                          min={MIN_VOLUME_DB}
                          max={MAX_VOLUME_DB}
                          step={0.5}
                          value={clampDb(volumeDb)}
                          disabled={busy || clip.muted || !asset.has_audio}
                          onChange={(event) => setVolumeDb(clampDb(Number(event.target.value)))}
                          onPointerUp={(event) =>
                            void commitVolume(Number(event.currentTarget.value))
                          }
                          onTouchEnd={(event) =>
                            void commitVolume(Number(event.currentTarget.value))
                          }
                          onKeyUp={(event) => void commitVolume(Number(event.currentTarget.value))}
                          onBlur={(event) => void commitVolume(Number(event.currentTarget.value))}
                          aria-label="Volumen en decibelios"
                        />
                        <div className="field-head">
                          <span className="muted small">−20 dB</span>
                          <button
                            type="button"
                            className="link-btn"
                            disabled={busy || Math.abs(clip.volume - 1) < 1e-4}
                            onClick={() => void onPatchClip(clip.id, { volume: 1 })}
                            title="Restablecer volumen original (0 dB)"
                          >
                            0 dB
                          </button>
                          <span className="muted small">+20 dB</span>
                        </div>
                      </label>

                      <label className="field">
                        <div className="field-head">
                          <span>Aparición progresiva</span>
                          <output className="cap-value-box">{fadeInValue.toFixed(1)}s</output>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0.05, maxFadeIn)}
                          step={0.05}
                          value={fadeInValue}
                          disabled={busy || maxFadeIn <= 0}
                          onChange={(event) => setFadeIn(stepSeconds(Number(event.target.value)))}
                          onPointerUp={() => void commitFadeIn()}
                          onKeyUp={() => void commitFadeIn()}
                        />
                      </label>

                      <label className="field">
                        <div className="field-head">
                          <span>Desaparición progresiva</span>
                          <output className="cap-value-box">{fadeOutValue.toFixed(1)}s</output>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0.05, maxFadeOut)}
                          step={0.05}
                          value={fadeOutValue}
                          disabled={busy || maxFadeOut <= 0}
                          onChange={(event) => setFadeOut(stepSeconds(Number(event.target.value)))}
                          onPointerUp={() => void commitFadeOut()}
                          onKeyUp={() => void commitFadeOut()}
                        />
                      </label>

                      {!asset.has_audio && (
                        <p className="field-note">Este recurso no tiene pista de audio.</p>
                      )}
                    </Section>

                    <div className="cap-feature-row">
                      <div>
                        <strong>Normalizar la intensidad</strong>
                        <p className="field-note">
                          Próximamente: normaliza el volumen objetivo del clip al exportar.
                        </p>
                      </div>
                      <span className="cap-badge-soon">Pronto</span>
                    </div>

                  </>
                ) : (
                  <Section
                    title="Modificador de voz"
                    aside={<span className="cap-value-box">{activeVoice.name}</span>}
                  >
                    <div className="preset-list" role="group" aria-label="Efectos de voz">
                      {VOICE_EFFECTS.map((preset) => {
                        const active = clip.voice_effect === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            className={`preset-row ${active ? 'active' : ''}`}
                            aria-pressed={active}
                            disabled={busy || !asset.has_audio}
                            onClick={() => {
                              if (!active) void onPatchClip(clip.id, { voice_effect: preset.id });
                            }}
                          >
                            <span>
                              <strong>{preset.name}</strong>
                              <span>{preset.description}</span>
                            </span>
                            <span className="preset-apply">{active ? 'Aplicado' : 'Usar'}</span>
                          </button>
                        );
                      })}
                    </div>
                    <label className="field">
                      <div className="field-head">
                        <span>Intensidad del efecto</span>
                        <output className="cap-value-box">{Math.round(voiceIntensity)}%</output>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={clamp(voiceIntensity, 0, 100)}
                        disabled={busy || !asset.has_audio || clip.voice_effect === 'none'}
                        onChange={(event) => setVoiceIntensity(Number(event.target.value))}
                        onPointerUp={(event) =>
                          void commitVoiceIntensity(Number(event.currentTarget.value))
                        }
                        onKeyUp={(event) => {
                          setVoiceIntensity(Number(event.currentTarget.value));
                          void commitVoiceIntensity(Number(event.currentTarget.value));
                        }}
                        aria-label="Intensidad del modificador de voz"
                      />
                    </label>
                    {!asset.has_audio && (
                      <p className="field-note">Este recurso no tiene pista de audio.</p>
                    )}
                    <p className="field-note">
                      El efecto se escucha en la vista previa y se aplica al exportar. Combínalo
                      con el volumen y los fundidos de la pestaña <strong>Básico</strong>.
                    </p>
                  </Section>
                )}
              </>
            )}

            {tab === 'speed' && (
              <Section
                title="Velocidad"
                aside={<span className="cap-value-box">{speed.toFixed(2)}x</span>}
              >
                <input
                  type="range"
                  min={SPEED_MIN}
                  max={SPEED_MAX}
                  step={0.05}
                  value={speed}
                  disabled={busy}
                  onChange={(event) => setSpeed(Number(event.target.value))}
                  onPointerUp={() => void commitSpeed()}
                  onKeyUp={() => void commitSpeed()}
                  aria-label="Velocidad del clip"
                />
                <div className="chip-row">
                  {SPEED_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      className={`chip-btn ${Math.abs(clip.speed - preset) < 0.005 ? 'active' : ''}`}
                      disabled={busy}
                      onClick={() => void applySpeed(preset)}
                    >
                      {preset}x
                    </button>
                  ))}
                </div>
                {speed > SPEED_SLIDER_MAX && (
                  <p className="field-note">
                    Valor alto ({speed.toFixed(2)}x): usa los botones rápidos para mayor precisión.
                  </p>
                )}
                <p className="field-note">
                  Duración resultante: {formatTime(clipTimelineDuration, true)}
                </p>
              </Section>
            )}

            {tab === 'adjust' && (
              <Section
                title="Color y ajustes"
                aside={
                  <button
                    type="button"
                    className="link-btn"
                    disabled={busy || !colorAdjusted}
                    onClick={() =>
                      void onPatchClip(clip.id, {
                        brightness: 0,
                        contrast: 1,
                        saturation: 1,
                        color_intensity: 1,
                      })
                    }
                  >
                    Restablecer
                  </button>
                }
              >
                <label className="field">
                  <div className="field-head">
                    <span>Intensidad del efecto</span>
                    <output className="cap-value-box">{Math.round(colorIntensity)}%</output>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={clamp(colorIntensity, 0, 100)}
                    disabled={busy || !hasColorValues}
                    onChange={(event) => setColorIntensity(Number(event.target.value))}
                    onPointerUp={(event) =>
                      void commitColorIntensity(Number(event.currentTarget.value))
                    }
                    onKeyUp={(event) => {
                      setColorIntensity(Number(event.currentTarget.value));
                      void commitColorIntensity(Number(event.currentTarget.value));
                    }}
                    aria-label="Intensidad del ajuste de color"
                  />
                </label>
                <label className="field">
                  <div className="field-head">
                    <span>Brillo</span>
                    <output className="cap-value-box">
                      {brightness > 0 ? '+' : ''}
                      {brightness}
                    </output>
                  </div>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    step={1}
                    value={clamp(brightness, -100, 100)}
                    disabled={busy}
                    onChange={(event) => setBrightness(Number(event.target.value))}
                    onPointerUp={() => void commitBrightness()}
                    onKeyUp={() => void commitBrightness()}
                  />
                </label>
                <label className="field">
                  <div className="field-head">
                    <span>Contraste</span>
                    <output className="cap-value-box">{contrast}%</output>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    step={1}
                    value={clamp(contrast, 0, 200)}
                    disabled={busy}
                    onChange={(event) => setContrast(Number(event.target.value))}
                    onPointerUp={() => void commitContrast()}
                    onKeyUp={() => void commitContrast()}
                  />
                </label>
                <label className="field">
                  <div className="field-head">
                    <span>Saturación</span>
                    <output className="cap-value-box">{saturation}%</output>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={300}
                    step={1}
                    value={clamp(saturation, 0, 300)}
                    disabled={busy}
                    onChange={(event) => setSaturation(Number(event.target.value))}
                    onPointerUp={() => void commitSaturation()}
                    onKeyUp={() => void commitSaturation()}
                  />
                </label>
              </Section>
            )}

          </>
        )}
      </div>
    </aside>
  );
}
