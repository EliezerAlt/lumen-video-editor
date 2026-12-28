import { useState } from 'react';

import { assetUrl } from '../api';
import type { Clip, ClipPatch, MediaAsset } from '../types';
import {
  ASSET_MIME_AUDIO,
  ASSET_MIME_VIDEO,
  formatTime,
} from '../utils';
import { IconClose, IconFilm, IconMusic, IconPlus, IconUpload } from './Icons';

interface MediaPanelProps {
  assets: MediaAsset[];
  importing: boolean;
  busy: boolean;
  selectedClip?: Clip | null;
  onImport: () => void;
  onAdd: (assetId: string) => void;
  onRemove: (assetId: string) => void;
  onPatchClip?: (clipId: string, patch: ClipPatch) => Promise<boolean>;
}

type MediaTab = 'media' | 'effects' | 'filters' | 'text' | 'transitions';

const MEDIA_TABS: { id: MediaTab; label: string; glyph: string }[] = [
  { id: 'media', label: 'Medios', glyph: '▶' },
  { id: 'effects', label: 'Efectos', glyph: '✦' },
  { id: 'filters', label: 'Filtros', glyph: '◐' },
  { id: 'text', label: 'Texto', glyph: 'T' },
  { id: 'transitions', label: 'Trans.', glyph: '⧗' },
];

const COLOR_PRESETS: { name: string; desc: string; patch: ClipPatch; swatch: string }[] = [
  {
    name: 'Original',
    desc: 'Restablecer color',
    patch: { brightness: 0, contrast: 1, saturation: 1, color_intensity: 1 },
    swatch: 'linear-gradient(135deg, #334155, #64748b)',
  },
  {
    name: 'Cinematográfico',
    desc: 'Contraste alto y tono rico',
    patch: { brightness: -0.04, contrast: 1.22, saturation: 1.15 },
    swatch: 'linear-gradient(135deg, #0f172a, #0e7490, #f59e0b)',
  },
  {
    name: 'Vívido',
    desc: 'Colores intensos y brillantes',
    patch: { brightness: 0.05, contrast: 1.12, saturation: 1.45 },
    swatch: 'linear-gradient(135deg, #ec4899, #8b5cf6, #06b6d4)',
  },
  {
    name: 'Blanco y Negro',
    desc: 'Monocromo clásico',
    patch: { brightness: 0.02, contrast: 1.25, saturation: 0 },
    swatch: 'linear-gradient(135deg, #09090b, #71717a, #f4f4f5)',
  },
  {
    name: 'Vintage',
    desc: 'Contraste suave y desaturado',
    patch: { brightness: 0.04, contrast: 0.92, saturation: 0.65 },
    swatch: 'linear-gradient(135deg, #78350f, #b45309, #fde68a)',
  },
  {
    name: 'Oscuro',
    desc: 'Estilo moody con sombras',
    patch: { brightness: -0.14, contrast: 1.28, saturation: 0.85 },
    swatch: 'linear-gradient(135deg, #020617, #1e293b, #334155)',
  },
  {
    name: 'Cálido',
    desc: 'Luz dorada y acogedora',
    patch: { brightness: 0.06, contrast: 1.08, saturation: 1.25 },
    swatch: 'linear-gradient(135deg, #9a3412, #ea580c, #fde047)',
  },
  {
    name: 'Frío',
    desc: 'Tono azul limpio',
    patch: { brightness: 0.02, contrast: 1.1, saturation: 0.9 },
    swatch: 'linear-gradient(135deg, #0c4a6e, #0284c7, #bae6fd)',
  },
  {
    name: 'Sepia',
    desc: 'Clásico fotográfico',
    patch: { brightness: 0.03, contrast: 1.05, saturation: 0.35 },
    swatch: 'linear-gradient(135deg, #451a03, #92400e, #d6d3d1)',
  },
  {
    name: 'Neón',
    desc: 'Saturación cyberpunk',
    patch: { brightness: 0.04, contrast: 1.35, saturation: 1.9 },
    swatch: 'linear-gradient(135deg, #701a75, #db2777, #22d3ee)',
  },
  {
    name: 'Mate',
    desc: 'Contraste bajo moderno',
    patch: { brightness: 0.07, contrast: 0.82, saturation: 0.8 },
    swatch: 'linear-gradient(135deg, #3f3f46, #71717a, #d4d4d8)',
  },
  {
    name: 'HDR',
    desc: 'Máximo detalle y punch',
    patch: { brightness: 0.02, contrast: 1.42, saturation: 1.35 },
    swatch: 'linear-gradient(135deg, #0f172a, #2563eb, #f97316)',
  },
];

const QUICK_EFFECTS: { name: string; desc: string; patch: ClipPatch }[] = [
  { name: 'Fundido suave', desc: 'Entrada y salida 0.5 s', patch: { fade_in: 0.5, fade_out: 0.5 } },
  { name: 'Entrada larga', desc: 'Fundido inicial 1.2 s', patch: { fade_in: 1.2, fade_out: 0 } },
  { name: 'Salida dramática', desc: 'Fundido final 1.2 s', patch: { fade_in: 0, fade_out: 1.2 } },
  { name: 'Quitar fundidos', desc: 'Corte directo limpio', patch: { fade_in: 0, fade_out: 0 } },
  { name: 'Espejo horizontal', desc: 'Invierte de izq. a der.', patch: { flip_h: true } },
  { name: 'Espejo vertical', desc: 'Invierte arriba / abajo', patch: { flip_v: true } },
  { name: 'Rotar 90° derecha', desc: 'Giro vertical / horizontal', patch: { rotation: 90 } },
  { name: 'Cámara lenta 0.5x', desc: 'Mitad de velocidad', patch: { speed: 0.5 } },
  { name: 'Cámara lenta 0.25x', desc: 'Ultra lenta', patch: { speed: 0.25 } },
  { name: 'Rápido 2x', desc: 'Doble de velocidad', patch: { speed: 2 } },
  { name: 'Time-lapse 4x', desc: 'Cuádruple de velocidad', patch: { speed: 4 } },
  { name: 'Silenciar clip', desc: 'Volumen en silencio', patch: { muted: true } },
];

export default function MediaPanel({
  assets,
  importing,
  busy,
  selectedClip,
  onImport,
  onAdd,
  onRemove,
  onPatchClip,
}: MediaPanelProps) {
  const [tab, setTab] = useState<MediaTab>('media');
  const shownAssets = assets;

  const applyPreset = (patch: ClipPatch) => {
    if (!selectedClip || !onPatchClip || busy) return;
    void onPatchClip(selectedClip.id, patch);
  };

  return (
    <aside className="media-panel">
      <nav className="cap-nav" aria-label="Categorías de medios">
        {MEDIA_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`cap-nav-btn ${tab === item.id ? 'active' : ''}`}
            onClick={() => setTab(item.id)}
          >
            <span className="cap-nav-glyph" aria-hidden="true">
              {item.glyph}
            </span>
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      {tab === 'media' && (
        <>
          <div className="panel-head">
            <h2>Medios</h2>
            {shownAssets.length > 0 && <span className="count-pill">{shownAssets.length}</span>}
          </div>

          <button className="btn btn-primary btn-block" onClick={onImport} disabled={importing || busy}>
            <IconUpload />
            {importing ? 'Importando…' : 'Importar video o audio'}
          </button>
          <p className="panel-hint">
            MP4, MOV, MKV, WEBM · MP3, WAV, M4A… · Arrastra una tarjeta al timeline o pulsa «+».
          </p>

          <div className="asset-list">
            {shownAssets.length === 0 ? (
              <div className="empty-panel">
                <div className="empty-icon">
                  <IconFilm size={24} />
                </div>
                <strong>Tu biblioteca está vacía</strong>
                <span>
                  Importa un video o audio para extraer su duración, resolución y miniatura automáticamente.
                </span>
              </div>
            ) : (
              shownAssets.map((asset) => {
                const fps = asset.fps > 0 ? asset.fps.toFixed(Number.isInteger(asset.fps) ? 0 : 2) : '';
                return (
                  <article
                    className="asset-card"
                    key={asset.id}
                    draggable={!busy}
                    title="Arrastra al timeline o pulsa «+» para añadirlo"
                    onDragStart={(event) => {
                      if (busy) {
                        event.preventDefault();
                        return;
                      }
                      const mime = asset.kind === 'video' ? ASSET_MIME_VIDEO : ASSET_MIME_AUDIO;
                      event.dataTransfer.setData(mime, asset.id);
                      event.dataTransfer.effectAllowed = 'copy';
                    }}
                  >
                    <div className="asset-thumb">
                      {asset.thumbnail_path ? (
                        <img
                          src={assetUrl(asset.thumbnail_path)}
                          alt=""
                          draggable={false}
                          loading="lazy"
                        />
                      ) : (
                        <div className={`asset-thumb-fallback ${asset.kind}`}>
                          {asset.kind === 'video' ? <IconFilm size={22} /> : <IconMusic size={22} />}
                        </div>
                      )}
                      <span className="asset-duration">{formatTime(asset.duration)}</span>
                    </div>

                    <div className="asset-info">
                      <div className="asset-name" title={asset.path}>
                        {asset.name}
                      </div>
                      <div className="asset-meta">
                        {asset.kind === 'video'
                          ? `${asset.width}×${asset.height} · ${fps} fps`
                          : 'Audio'}
                        {asset.kind === 'video' && asset.has_audio ? ' · con audio' : ''}
                      </div>
                    </div>

                    <div className="asset-actions">
                      <button
                        className="icon-btn accent"
                        onClick={() => onAdd(asset.id)}
                        disabled={busy}
                        title="Añadir al final del timeline"
                        aria-label={`Añadir ${asset.name} al timeline`}
                      >
                        <IconPlus size={15} />
                      </button>
                      <button
                        className="icon-btn danger"
                        onClick={() => onRemove(asset.id)}
                        disabled={busy}
                        title="Quitar del proyecto (también sus clips)"
                        aria-label={`Quitar ${asset.name} del proyecto`}
                      >
                        <IconClose size={14} />
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </>
      )}

      {tab === 'filters' && (
        <>
          <div className="panel-head">
            <h2>Filtros rápidos</h2>
            <span className="chip">{selectedClip ? 'Clip activo' : 'Sin clip'}</span>
          </div>
          <p className="panel-hint">
            Aplica estilos de color reales directamente al clip seleccionado y a la exportación.
          </p>
          <div className="preset-grid">
            {COLOR_PRESETS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                className="preset-card"
                disabled={busy || !selectedClip}
                onClick={() => applyPreset(preset.patch)}
              >
                <div className="preset-swatch" style={{ background: preset.swatch }} />
                <strong>{preset.name}</strong>
                <span>{preset.desc}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {tab === 'effects' && (
        <>
          <div className="panel-head">
            <h2>Efectos rápidos</h2>
            <span className="chip">{selectedClip ? 'Clip activo' : 'Sin clip'}</span>
          </div>
          <p className="panel-hint">
            Fundidos, espejo y velocidad en un clic sobre el clip seleccionado.
          </p>
          <button
            type="button"
            className="btn btn-danger-ghost btn-block"
            disabled={busy || !selectedClip}
            onClick={() =>
              applyPreset({
                fade_in: 0,
                fade_out: 0,
                flip_h: false,
                flip_v: false,
                rotation: 0,
                speed: 1,
                brightness: 0,
                contrast: 1,
                saturation: 1,
                color_intensity: 1,
                canvas_scale: 1,
                canvas_x: 0,
                canvas_y: 0,
                voice_effect: 'none',
                voice_intensity: 1,
                muted: false,
                volume: 1,
              })
            }
          >
            Quitar todos los efectos
          </button>
          <div className="preset-list">
            {QUICK_EFFECTS.map((effect) => (
              <button
                key={effect.name}
                type="button"
                className="preset-row"
                disabled={busy || !selectedClip}
                onClick={() => applyPreset(effect.patch)}
              >
                <div>
                  <strong>{effect.name}</strong>
                  <span>{effect.desc}</span>
                </div>
                <span className="preset-apply">Aplicar</span>
              </button>
            ))}
          </div>
        </>
      )}

      {(tab === 'text') && (
        <>
          <div className="panel-head">
            <h2>Texto y títulos</h2>
            <span className="chip">{selectedClip ? 'Listo' : 'Sin clip'}</span>
          </div>
          <p className="panel-hint">
            Añade títulos y subtítulos sobre la vista previa del video.
          </p>
          <div className="preset-list">
            {[
              { name: 'Título principal', desc: 'Grande, centrado y en negrita', text: 'TÍTULO PRINCIPAL' },
              { name: 'Subtítulo limpio', desc: 'Estilo inferior para diálogos', text: 'Subtítulo de ejemplo' },
              { name: 'Etiqueta cian', desc: 'Acento moderno estilo CapCut', text: 'NUEVO VIDEO' },
              { name: 'Cita minimalista', desc: 'Frase discreta en el centro', text: '“Momento clave”' },
              { name: 'Banner superior', desc: 'Texto en la parte alta', text: 'CAPÍTULO 1' },
              { name: 'Llamada a la acción', desc: 'Final para redes sociales', text: 'SÍGUEME PARA MÁS' },
            ].map((tpl) => (
              <button
                key={tpl.name}
                type="button"
                className="preset-row"
                disabled={busy}
                onClick={() => {
                  const ev = new CustomEvent('clipforge:add-text', { detail: tpl });
                  window.dispatchEvent(ev);
                }}
              >
                <div>
                  <strong>{tpl.name}</strong>
                  <span>{tpl.desc}</span>
                </div>
                <span className="preset-apply">Añadir</span>
              </button>
            ))}
          </div>
        </>
      )}

      {tab === 'transitions' && (
        <>
          <div className="panel-head">
            <h2>Transiciones</h2>
            <span className="chip">{selectedClip ? 'Clip activo' : 'Sin clip'}</span>
          </div>
          <p className="panel-hint">
            Aplica transiciones de entrada y salida reales al clip seleccionado.
          </p>
          <div className="preset-grid">
            {[
              { name: 'Corte directo', desc: 'Sin transición', patch: { fade_in: 0, fade_out: 0 } },
              { name: 'Fundido corto', desc: '0.3s in / out', patch: { fade_in: 0.3, fade_out: 0.3 } },
              { name: 'Fundido medio', desc: '0.6s in / out', patch: { fade_in: 0.6, fade_out: 0.6 } },
              { name: 'Fundido largo', desc: '1.2s in / out', patch: { fade_in: 1.2, fade_out: 1.2 } },
              { name: 'Entrada suave', desc: 'Solo inicio 0.5s', patch: { fade_in: 0.5, fade_out: 0 } },
              { name: 'Entrada lenta', desc: 'Solo inicio 1.0s', patch: { fade_in: 1.0, fade_out: 0 } },
              { name: 'Salida suave', desc: 'Solo final 0.5s', patch: { fade_in: 0, fade_out: 0.5 } },
              { name: 'Salida cine', desc: 'Solo final 1.2s', patch: { fade_in: 0, fade_out: 1.2 } },
              { name: 'Flash rápido', desc: 'Destello 0.15s', patch: { fade_in: 0.15, fade_out: 0.15 } },
            ].map((tr) => (
              <button
                key={tr.name}
                type="button"
                className="preset-card"
                disabled={busy || !selectedClip}
                onClick={() => applyPreset(tr.patch)}
              >
                <div
                  className="preset-swatch"
                  style={{
                    background:
                      tr.patch.fade_in === 0 && tr.patch.fade_out === 0
                        ? 'linear-gradient(90deg, #1e293b 50%, #334155 50%)'
                        : 'linear-gradient(90deg, #000 0%, #22d3ee 50%, #000 100%)',
                  }}
                />
                <strong>{tr.name}</strong>
                <span>{tr.desc}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}
