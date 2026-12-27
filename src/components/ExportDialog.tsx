import { useEffect, useMemo, useState, type FormEvent } from 'react';

import {
  ASPECT_OPTIONS,
  AUDIO_BITRATES,
  FPS_OPTIONS,
  OUTPUT_FORMATS,
  PRESET_LABELS,
  QUALITY_PRESETS,
  VIDEO_CODECS,
  X264_PRESETS,
  type ExportSettings,
} from '../types';
import { formatTime } from '../utils';
import { IconClose, IconDownload } from './Icons';

interface ExportDialogProps {
  /** Ajustes actuales del proyecto (se usan como borrador inicial). */
  settings: ExportSettings;
  /** Duración total del timeline (solo informativa). */
  duration: number;
  /** Devuelve `true` si los ajustes se guardaron y el diálogo puede cerrarse. */
  onConfirm: (settings: ExportSettings) => Promise<boolean>;
  onClose: () => void;
}

const CRF_MIN = 14;
const CRF_MAX = 35;
const CRF_DEFAULT = 23;

function fpsOptionsFor(current: number): number[] {
  const options: number[] = [...FPS_OPTIONS];
  if (!options.includes(current)) {
    options.push(current);
    options.sort((a, b) => a - b);
  }
  return options;
}

function presetOptionsFor(current: string): string[] {
  const options: string[] = [...X264_PRESETS];
  if (!options.includes(current)) options.push(current);
  return options;
}

/**
 * Diálogo de configuración de exportación.
 *
 * Se abre al pulsar «Exportar» y concentra todas las opciones antes de elegir el
 * archivo de destino: contenedor, relación de aspecto/resolución, códec, calidad,
 * fps, velocidad de codificación y audio. El resumen inferior se actualiza en vivo.
 */
export default function ExportDialog({ settings, duration, onConfirm, onClose }: ExportDialogProps) {
  const [draft, setDraft] = useState<ExportSettings>(settings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sincroniza el borrador si el proyecto cambia mientras el diálogo está abierto.
  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, onClose]);

  const patch = (changes: Partial<ExportSettings>) => {
    setError(null);
    setDraft((current) => ({ ...current, ...changes }));
  };

  const aspect = useMemo(
    () => ASPECT_OPTIONS.find((option) => option.value === draft.aspect) ?? ASPECT_OPTIONS[0],
    [draft.aspect],
  );
  const format = useMemo(
    () => OUTPUT_FORMATS.find((option) => option.value === draft.format) ?? OUTPUT_FORMATS[0],
    [draft.format],
  );
  const codec = useMemo(
    () => VIDEO_CODECS.find((option) => option.value === draft.codec) ?? VIDEO_CODECS[0],
    [draft.codec],
  );
  const qualityPreset = QUALITY_PRESETS.find((option) => option.value === draft.crf) ?? null;
  const fpsOptions = fpsOptionsFor(draft.fps);
  const presetOptions = presetOptionsFor(draft.preset);

  const summary = [
    format.label,
    codec.label,
    `${aspect.width}×${aspect.height}`,
    `${draft.fps} fps`,
    `CRF ${draft.crf}`,
    draft.include_audio ? `Audio AAC ${draft.audio_bitrate} kbps` : 'Sin audio',
  ].join(' · ');

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const accepted = await onConfirm(draft);
      if (!accepted) setBusy(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo iniciar la exportación.');
      setBusy(false);
    }
  };

  return (
    <div className="modal-overlay export-dialog-overlay" role="presentation">
      <form
        className="export-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-dialog-title"
        onSubmit={(event) => void handleSubmit(event)}
      >
        <header className="export-dialog-head">
          <div>
            <h2 id="export-dialog-title">Exportar video</h2>
            <p>
              Configura el formato y la calidad de la salida
              {duration > 0 ? ` · duración ${formatTime(duration, true)}` : ''}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={busy}
            aria-label="Cerrar configuración de exportación"
            title="Cerrar (Esc)"
          >
            <IconClose size={16} />
          </button>
        </header>

        <div className="export-dialog-body">
          <section className="export-section">
            <h3>Formato de archivo</h3>
            <div className="option-grid cols-3">
              {OUTPUT_FORMATS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`option-card ${draft.format === option.value ? 'active' : ''}`}
                  onClick={() => patch({ format: option.value })}
                  aria-pressed={draft.format === option.value}
                >
                  <strong>.{option.extension}</strong>
                  <span>{option.label}</span>
                  <small>{option.description}</small>
                </button>
              ))}
            </div>
          </section>

          <section className="export-section">
            <h3>Resolución y relación de aspecto</h3>
            <div className="option-grid cols-3">
              {ASPECT_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`option-card aspect-card ${draft.aspect === option.value ? 'active' : ''}`}
                  onClick={() => patch({ aspect: option.value })}
                  aria-pressed={draft.aspect === option.value}
                >
                  <span className="aspect-shape" data-ratio={option.label} aria-hidden="true" />
                  <strong>
                    {option.label} · {option.width}×{option.height}
                  </strong>
                  <span>{option.name}</span>
                  <small>{option.hint}</small>
                </button>
              ))}
            </div>
          </section>

          <div className="export-two-col">
            <section className="export-section">
              <h3>Códec de video</h3>
              <div className="option-grid cols-2">
                {VIDEO_CODECS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`option-card ${draft.codec === option.value ? 'active' : ''}`}
                    onClick={() => patch({ codec: option.value })}
                    aria-pressed={draft.codec === option.value}
                  >
                    <strong>{option.name}</strong>
                    <small>{option.description}</small>
                  </button>
                ))}
              </div>
            </section>

            <section className="export-section">
              <h3>Fotogramas por segundo</h3>
              <div className="segmented wrap">
                {fpsOptions.map((fps) => (
                  <button
                    key={fps}
                    type="button"
                    className={draft.fps === fps ? 'active' : ''}
                    onClick={() => patch({ fps })}
                    aria-pressed={draft.fps === fps}
                  >
                    {fps} fps
                  </button>
                ))}
              </div>
              <p className="field-note">24 para cine, 30 para redes, 60 para movimiento rápido.</p>
            </section>
          </div>

          <section className="export-section">
            <div className="export-section-head">
              <h3>Calidad de imagen</h3>
              <span className="value-pill">CRF {draft.crf}</span>
            </div>
            <div className="option-grid cols-4">
              {QUALITY_PRESETS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`option-card compact ${draft.crf === option.value ? 'active' : ''}`}
                  onClick={() => patch({ crf: option.value })}
                  aria-pressed={draft.crf === option.value}
                >
                  <strong>{option.label}</strong>
                  <small>{option.description}</small>
                </button>
              ))}
              <button
                type="button"
                className={`option-card compact ${qualityPreset === null ? 'active' : ''}`}
                onClick={() =>
                  patch({
                    crf: draft.crf >= CRF_MIN && draft.crf <= CRF_MAX ? draft.crf : CRF_DEFAULT,
                  })
                }
                aria-pressed={qualityPreset === null}
              >
                <strong>Personalizada</strong>
                <small>Ajusta el CRF manualmente</small>
              </button>
            </div>
            <label className="field">
              <div className="field-head">
                <span>CRF (menor = más calidad y tamaño)</span>
                <output>{draft.crf}</output>
              </div>
              <input
                type="range"
                min={CRF_MIN}
                max={CRF_MAX}
                step={1}
                value={Math.min(CRF_MAX, Math.max(CRF_MIN, draft.crf))}
                onChange={(event) => patch({ crf: Number(event.target.value) })}
                aria-label="Calidad CRF"
              />
            </label>
          </section>

          <div className="export-two-col">
            <section className="export-section">
              <h3>Velocidad de codificación</h3>
              <select
                className="select"
                value={draft.preset}
                onChange={(event) => patch({ preset: event.target.value })}
                aria-label="Velocidad de codificación"
              >
                {presetOptions.map((preset) => (
                  <option key={preset} value={preset}>
                    {PRESET_LABELS[preset] ?? preset}
                  </option>
                ))}
              </select>
              <p className="field-note">
                Más rápida tarda menos en exportar; más lenta consigue mejor compresión.
              </p>
            </section>

            <section className="export-section">
              <div className="export-section-head">
                <h3>Audio</h3>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.include_audio}
                  className={`switch ${draft.include_audio ? 'on' : ''}`}
                  onClick={() => patch({ include_audio: !draft.include_audio })}
                  title={draft.include_audio ? 'Quitar el audio del video' : 'Incluir audio'}
                >
                  <span />
                  {draft.include_audio ? 'Incluido' : 'Sin audio'}
                </button>
              </div>
              <div className="export-section-head">
                <span>Mezclar pista de audio del timeline</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.mix_timeline_audio}
                  className={`switch ${draft.mix_timeline_audio ? 'on' : ''}`}
                  disabled={!draft.include_audio}
                  onClick={() => patch({ mix_timeline_audio: !draft.mix_timeline_audio })}
                  title={
                    draft.mix_timeline_audio
                      ? 'Exportar solo con el audio de los clips'
                      : 'Mezclar la pista de audio del timeline con el audio de los clips'
                  }
                >
                  <span />
                  {draft.mix_timeline_audio ? 'Mezclando' : 'Sin mezclar'}
                </button>
              </div>
              <label className="field">
                <div className="field-head">
                  <span>Bitrate del audio (AAC)</span>
                  <output>{draft.audio_bitrate} kbps</output>
                </div>
                <select
                  className="select"
                  value={draft.audio_bitrate}
                  disabled={!draft.include_audio}
                  onChange={(event) => patch({ audio_bitrate: Number(event.target.value) })}
                  aria-label="Bitrate del audio"
                >
                  {AUDIO_BITRATES.map((bitrate) => (
                    <option key={bitrate} value={bitrate}>
                      {bitrate} kbps
                    </option>
                  ))}
                </select>
              </label>
              <p className="field-note">
                {draft.include_audio
                  ? 'Se usa el audio propio de cada clip (volumen, silencio y fundidos).'
                  : 'Sin pista de audio en la exportación'}
                {draft.mix_timeline_audio && draft.include_audio ? ' · Se mezclará la pista de audio del timeline' : ''}
              </p>
            </section>
          </div>

          {error && (
            <p className="export-error" role="alert">
              {error}
            </p>
          )}
        </div>

        <footer className="export-dialog-foot">
          <div className="export-summary" title={summary}>
            <span>Resumen</span>
            <strong>{summary}</strong>
          </div>
          <div className="export-dialog-actions">
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <IconDownload />
              {busy ? 'Abriendo destino…' : 'Elegir destino y exportar'}
            </button>
          </div>
        </footer>
      </form>
    </div>
  );
}
