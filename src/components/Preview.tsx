import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

import { assetUrl } from '../api';
import type { AspectRatio, Clip, MediaAsset } from '../types';
import {
  aspectOption,
  clamp,
  fadeOverlayOpacity,
  formatTime,
  previewFilter,
  previewTransform,
} from '../utils';
import { IconFilm, IconPause, IconPlay } from './Icons';

interface PreviewProps {
  clip: Clip | null;
  asset: MediaAsset | null;
  aspect: AspectRatio;
  /** Instante actual del timeline (segundos). */
  playhead: number;
  isPlaying: boolean;
  /** Cambia cuando App quiere forzar una nueva búsqueda (clic en timeline, edición…). */
  seekToken: number;
  totalDuration: number;
  textOverlay?: string | null;
  onClearText?: () => void;
  onTogglePlay: () => void;
  onTimeUpdate: (timelineTime: number) => void;
  onEnded: () => void;
  onAspectChange: (aspect: AspectRatio) => void;
}

/**
 * Vista previa del clip seleccionado.
 *
 * El MVP reproduce el clip seleccionado (no una composición continua de todos los
 * clips): es suficiente para revisar recortes, velocidad y volumen antes de exportar.
 * El `<video>` se remonta con `key={clip.id}` para que cada clip cargue su propio archivo.
 */
export default function Preview({
  clip,
  asset,
  aspect,
  playhead,
  isPlaying,
  seekToken,
  totalDuration,
  textOverlay,
  onClearText,
  onTogglePlay,
  onTimeUpdate,
  onEnded,
  onAspectChange,
}: PreviewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const clipRef = useRef<Clip | null>(clip);
  const playheadRef = useRef(playhead);
  clipRef.current = clip;
  playheadRef.current = playhead;

  // Posición libre (%) y modo de edición del cuadro de texto superpuesto sobre el video.
  const [textPos, setTextPos] = useState({ x: 50, y: 80 });
  const [editingText, setEditingText] = useState(false);
  const [draggingText, setDraggingText] = useState(false);

  useEffect(() => {
    if (!draggingText) return;
    const onMove = (e: PointerEvent) => {
      const parent = stageRef.current?.querySelector('.preview-frame') as HTMLElement | null;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      setTextPos({
        x: clamp(((e.clientX - rect.left) / rect.width) * 100, 6, 94),
        y: clamp(((e.clientY - rect.top) / rect.height) * 100, 6, 94),
      });
    };
    const onUp = () => setDraggingText(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [draggingText]);

  // Tamaño real del escenario para encajar el marco en cualquier relación de
  // aspecto (16:9, 9:16, 1:1, 4:5, 4:3, 3:4) sin desbordar ni tapar paneles.
  const [stage, setStage] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;
    const update = () => setStage({ width: element.clientWidth, height: element.clientHeight });
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  /** Coloca el `<video>` en el fotograma que corresponde al cabezal del timeline. */
  const seekToPlayhead = useCallback((force = false) => {
    const video = videoRef.current;
    const current = clipRef.current;
    if (!video || !current) return;
    // Evita saltos/re-búsquedas innecesarias al fotograma clave mientras el video se reproduce.
    if (!force && !video.paused) return;
    const speed = current.speed > 0 ? current.speed : 1;
    const end = current.timeline_start + (current.trim_end - current.trim_start) / speed;
    const timeline = clamp(playheadRef.current, current.timeline_start, end);
    const target = clamp(
      current.trim_start + (timeline - current.timeline_start) * speed,
      current.trim_start,
      current.trim_end,
    );
    if (!Number.isFinite(target)) return;
    if (Math.abs(video.currentTime - target) > 0.05) {
      try {
        video.currentTime = target;
      } catch {
        // El metadata aún no está disponible; se reintenta en onLoadedMetadata.
      }
    }
  }, []);

  // 1) Clip nuevo o búsqueda explícita: recolocar el video.
  useEffect(() => {
    seekToPlayhead(seekToken > 0);
  }, [clip?.id, seekToken, seekToPlayhead]);

  // 2) La vista previa reproduce a la velocidad y volumen del clip.
  //    (El audio cambia de tono en la vista previa; la exportación usa `atempo`, que lo conserva).
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !clip) return;
    video.playbackRate = clamp(clip.speed, 0.0625, 16);
    video.muted = clip.muted;
    video.volume = clamp(clip.volume, 0, 1);
  }, [clip?.id, clip?.speed, clip?.volume, clip?.muted]);

  // 3) Play / pausa.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !clip) return;
    if (isPlaying) {
      const attempt = video.play();
      if (attempt) {
        attempt.catch((error: unknown) => {
          // AbortError = otra llamada a play()/pause() la interrumpió (p. ej. doble efecto en StrictMode).
          if ((error as { name?: string } | null)?.name !== 'AbortError') onEnded();
        });
      }
    } else {
      video.pause();
    }
  }, [isPlaying, clip?.id, onEnded]);

  // 4) Actualización fluida del cabezal con requestAnimationFrame durante la reproducción.
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const video = videoRef.current;
      const current = clipRef.current;
      if (video && current && !video.paused) {
        const speed = current.speed > 0 ? current.speed : 1;
        const end = current.timeline_start + (current.trim_end - current.trim_start) / speed;
        if (video.currentTime >= current.trim_end - 0.015) {
          video.pause();
          onTimeUpdate(end);
          onEnded();
          return;
        }
        const timelineTime =
          current.timeline_start + (video.currentTime - current.trim_start) / speed;
        onTimeUpdate(clamp(timelineTime, current.timeline_start, end));
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, onTimeUpdate, onEnded]);

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    const current = clipRef.current;
    if (!video || !current) return;
    video.playbackRate = clamp(current.speed, 0.0625, 16);
    if (video.paused) seekToPlayhead(false);
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    const current = clipRef.current;
    if (!video || !current) return;
    const speed = current.speed > 0 ? current.speed : 1;
    const end = current.timeline_start + (current.trim_end - current.trim_start) / speed;

    // Fin del recorte: detener y fijar el cabezal en el final del clip.
    if (video.currentTime >= current.trim_end - 0.015) {
      video.pause();
      onTimeUpdate(end);
      onEnded();
      return;
    }

    const timelineTime = current.timeline_start + (video.currentTime - current.trim_start) / speed;
    onTimeUpdate(clamp(timelineTime, current.timeline_start, end));
  };

  const hasClip = Boolean(clip && asset);
  const isAudio = asset?.kind === 'audio';
  const frame = aspectOption(aspect);
  const fadeOpacity = clip ? fadeOverlayOpacity(clip, playhead) : 0;
  const frameRatio = frame.width / frame.height;
  let frameStyle: CSSProperties = { aspectRatio: `${frame.width} / ${frame.height}` };
  if (stage.width > 0 && stage.height > 0) {
    let width = stage.width;
    let height = width / frameRatio;
    if (height > stage.height) {
      height = stage.height;
      width = height * frameRatio;
    }
    frameStyle = { width: Math.floor(width), height: Math.floor(height) };
  }

  return (
    <section className="preview">
      <div className="preview-stage" ref={stageRef}>
        <div className={`preview-frame ${aspect}`} style={frameStyle}>
          {hasClip && clip && asset ? (
            <>
              <video
                key={clip.id}
                ref={videoRef}
                className="preview-video"
                style={{
                  filter: previewFilter(clip),
                  transform: previewTransform(clip, frameRatio),
                }}
                src={assetUrl(asset.path)}
                preload="auto"
                playsInline
                onLoadedMetadata={handleLoadedMetadata}
                onTimeUpdate={handleTimeUpdate}
                onClick={onTogglePlay}
              />
              {isAudio && <div className="preview-audio-badge">Pista de audio</div>}
              {textOverlay && (
                <div
                  className="preview-text-overlay"
                  style={{
                    position: 'absolute',
                    left: `${textPos.x}%`,
                    top: `${textPos.y}%`,
                    transform: 'translate(-50%, -50%)',
                    padding: '6px 12px',
                    background: 'transparent',
                    border: editingText ? '1.5px solid rgba(255,255,255,0.95)' : '1px solid rgba(255,255,255,0.72)',
                    color: '#fff',
                    fontSize: 'clamp(18px, 2.6vw, 32px)',
                    fontWeight: 700,
                    textAlign: 'center',
                    maxWidth: '88%',
                    textShadow: '0 2px 10px rgba(0,0,0,0.95)',
                    cursor: editingText ? 'text' : draggingText ? 'grabbing' : 'move',
                    userSelect: editingText ? 'text' : 'none',
                  }}
                  title="Arrastra para mover · Doble clic para editar"
                  onPointerDown={(e) => {
                    if (editingText || (e.target as HTMLElement).tagName === 'BUTTON') return;
                    e.stopPropagation();
                    e.preventDefault();
                    setDraggingText(true);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditingText(true);
                  }}
                >
                  {/* Botón × en la esquina superior izquierda estilo CapCut */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingText(false);
                      onClearText?.();
                    }}
                    title="Quitar texto"
                    aria-label="Quitar texto"
                    style={{
                      position: 'absolute',
                      top: '-9px',
                      left: '-9px',
                      width: '18px',
                      height: '18px',
                      borderRadius: '50%',
                      border: 'none',
                      background: '#e5e7eb',
                      color: '#111827',
                      fontSize: '12px',
                      fontWeight: 700,
                      lineHeight: '18px',
                      padding: 0,
                      cursor: 'pointer',
                    }}
                  >
                    ×
                  </button>
                  {/* Puntos de esquina estilo CapCut */}
                  <span style={{ position: 'absolute', top: '-4px', right: '-4px', width: '8px', height: '8px', borderRadius: '50%', background: '#fff', pointerEvents: 'none' }} />
                  <span style={{ position: 'absolute', bottom: '-4px', left: '-4px', width: '8px', height: '8px', borderRadius: '50%', background: '#fff', pointerEvents: 'none' }} />
                  <span style={{ position: 'absolute', bottom: '-4px', right: '-4px', width: '8px', height: '8px', borderRadius: '50%', background: '#fff', pointerEvents: 'none' }} />

                  <span
                    contentEditable={editingText}
                    suppressContentEditableWarning
                    spellCheck={false}
                    onBlur={() => setEditingText(false)}
                    style={{
                      outline: 'none',
                      wordBreak: 'break-word',
                      overflowWrap: 'anywhere',
                      whiteSpace: 'pre-wrap',
                      minWidth: 0,
                    }}
                  >
                    {textOverlay}
                  </span>
                </div>
              )}
              {fadeOpacity > 0.001 && (
                <div
                  className="preview-fade"
                  style={{ opacity: fadeOpacity }}
                  aria-hidden="true"
                />
              )}
            </>
          ) : (
            <div className="preview-empty">
              <div className="preview-empty-icon">
                <IconFilm size={28} />
              </div>
              <strong>Sin nada que previsualizar</strong>
              <span>Importa un video y añádelo al timeline para empezar.</span>
            </div>
          )}
        </div>
      </div>

      <div className="preview-bar">
        <button
          className="play-btn"
          onClick={onTogglePlay}
          disabled={!hasClip}
          title="Reproducir / pausar (Espacio)"
          aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
        >
          {isPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}
        </button>

        <div className="preview-time">
          <span className="time-current">{formatTime(playhead, true)}</span>
          <span className="time-total">/ {formatTime(totalDuration, true)}</span>
        </div>

        {clip && (
          <div className="preview-clip" title={clip.name}>
            {clip.name}
            {Math.abs(clip.speed - 1) > 1e-6 && <em>{clip.speed}x</em>}
          </div>
        )}

        <div className="spacer" />

        <div className="segmented" role="group" aria-label="Relación de aspecto">
          <button
            className={aspect === 'landscape' ? 'active' : ''}
            onClick={() => onAspectChange('landscape')}
            title="Horizontal 16:9 · 1920×1080"
          >
            16:9
          </button>
          <button
            className={aspect === 'portrait' ? 'active' : ''}
            onClick={() => onAspectChange('portrait')}
            title="Vertical 9:16 · 1080×1920"
          >
            9:16
          </button>
          {aspect !== 'landscape' && aspect !== 'portrait' && (
            <span className="segmented-current" title="Relación elegida en la ventana de exportación">
              {frame.label}
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
