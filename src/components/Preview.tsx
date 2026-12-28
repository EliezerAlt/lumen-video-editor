import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

import { assetUrl } from '../api';
import type {
  AspectRatio,
  Clip,
  ClipPatch,
  MediaAsset,
  PreviewOverlay,
  VoiceEffectId,
} from '../types';
import { createVoiceEffectChain, type VoiceEffectChain } from '../voiceEffects';
import {
  aspectOption,
  clamp,
  clipDuration,
  clipIntensity,
  fadeOverlayOpacity,
  formatTime,
  normalizeRotation,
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
  /** Hay un clip después del actual en la misma pista (la reproducción continúa). */
  hasNextClip?: boolean;
  textOverlay?: string | null;
  /** Videos superpuestos (pista Superposición) activos para dibujar en el cuadro. */
  overlays?: PreviewOverlay[];
  onClearText?: () => void;
  onTogglePlay: () => void;
  onTimeUpdate: (timelineTime: number) => void;
  onEnded: () => void;
  /** El navegador no pudo iniciar la reproducción (no es el fin natural del clip). */
  onPlaybackFailed?: () => void;
  onAspectChange: (aspect: AspectRatio) => void;
  /** Aplica cambios al clip seleccionado (arrastrar/centrar el video en el lienzo). */
  onPatchClip?: (clipId: string, patch: ClipPatch) => void;
  /** `true` si el clip seleccionado es de la pista de video y se puede mover en el lienzo. */
  canvasEditable?: boolean;
}

/**
 * Vista previa de un video superpuesto (picture-in-picture): sigue el cabezal del
 * timeline, se coloca según `overlay_x`/`overlay_y` (% del cuadro) y se escala
 * según `overlay_scale` (% del ancho), igual que el filtro `overlay` de FFmpeg.
 */
function OverlayPreviewVideo({
  overlay,
  playhead,
  isPlaying,
}: {
  overlay: PreviewOverlay;
  playhead: number;
  isPlaying: boolean;
}) {
  const { clip, asset } = overlay;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const speed = clip.speed > 0 ? clip.speed : 1;
  const end = clip.timeline_start + clipDuration(clip);
  const active = playhead >= clip.timeline_start - 1e-6 && playhead < end + 1e-6;
  const sourceTime = clamp(
    clip.trim_start + (playhead - clip.timeline_start) * speed,
    clip.trim_start,
    clip.trim_end,
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !active) return;
    video.playbackRate = clamp(speed, 0.0625, 16);
    if (isPlaying) {
      if (Math.abs(video.currentTime - sourceTime) > 0.35) {
        try {
          video.currentTime = sourceTime;
        } catch {
          // Sin metadatos todavía.
        }
      }
      const attempt = video.play();
      if (attempt) attempt.catch(() => undefined);
    } else {
      video.pause();
      if (Number.isFinite(sourceTime) && Math.abs(video.currentTime - sourceTime) > 0.05) {
        try {
          video.currentTime = sourceTime;
        } catch {
          // Sin metadatos todavía.
        }
      }
    }
    // `sourceTime` cambia en cada fotograma durante la reproducción; solo se usa
    // para sincronizar al entrar en reproducción o al buscar con el cabezal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, isPlaying, clip.id, speed]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !active || isPlaying) return;
    if (Number.isFinite(sourceTime) && Math.abs(video.currentTime - sourceTime) > 0.05) {
      try {
        video.currentTime = sourceTime;
      } catch {
        // Sin metadatos todavía.
      }
    }
  }, [active, isPlaying, sourceTime]);

  if (!active) return null;
  const rotation = normalizeRotation(clip.rotation);
  const flipX = clip.flip_h ? -1 : 1;
  const flipY = clip.flip_v ? -1 : 1;
  return (
    <video
      ref={videoRef}
      className="preview-overlay-video"
      src={assetUrl(asset.path)}
      muted
      playsInline
      preload="auto"
      style={{
        position: 'absolute',
        left: `${clamp(clip.overlay_x, 0, 100)}%`,
        top: `${clamp(clip.overlay_y, 0, 100)}%`,
        width: `${clamp(clip.overlay_scale, 5, 100)}%`,
        transform: `translate(-50%, -50%) rotate(${rotation}deg) scale(${flipX}, ${flipY})`,
        filter: previewFilter(clip),
        borderRadius: 6,
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.55)',
        pointerEvents: 'none',
      }}
    />
  );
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
  hasNextClip = false,
  textOverlay,
  overlays = [],
  onClearText,
  onTogglePlay,
  onTimeUpdate,
  onEnded,
  onPlaybackFailed,
  onAspectChange,
  onPatchClip,
  canvasEditable = false,
}: PreviewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const audioGraphRef = useRef<{
    ctx: AudioContext;
    source: MediaElementAudioSourceNode;
    gain: GainNode;
    voice: VoiceEffectChain;
    effect: VoiceEffectId;
    intensity: number;
    video: HTMLVideoElement;
  } | null>(null);
  // Arrastre del video dentro del lienzo: posición provisional mientras se mueve
  // y úlitmo valor calculado (para confirmarlo al soltar).
  const [canvasDrag, setCanvasDrag] = useState<{ clipId: string; x: number; y: number } | null>(
    null,
  );
  const canvasDragRef = useRef<{
    clipId: string;
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);
  const suppressCanvasClickRef = useRef(false);
  const clipRef = useRef<Clip | null>(clip);
  const playheadRef = useRef(playhead);
  // Evita que el fin de un clip se notifique dos veces (RAF + evento timeupdate).
  const endedRef = useRef(false);
  const isPlayingRef = useRef(isPlaying);
  const hasNextClipRef = useRef(hasNextClip);
  clipRef.current = clip;
  playheadRef.current = playhead;
  isPlayingRef.current = isPlaying;
  hasNextClipRef.current = hasNextClip;
  const hasClip = Boolean(clip && asset);
  const failPlayback = () => {
    if (onPlaybackFailed) onPlaybackFailed();
    else onEnded();
  };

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

  // 1b) Cadena de audio (Web Audio) para el elemento <video>, que se mantiene
  //     entre clips: permite ganancias > 1 (+20 dB), algo imposible con
  //     `HTMLMediaElement.volume`, limitado a 0…1, y aplica el modificador de
  //     voz con el mismo grafo que la exportación. Reutilizarla entre clips
  //     evita cerrar/reabrir el AudioContext en cada corte (sin cortes de audio).
  useEffect(() => {
    const existing = audioGraphRef.current;
    if (!hasClip) {
      if (existing) {
        audioGraphRef.current = null;
        existing.voice.cleanup();
        void existing.ctx.close().catch(() => undefined);
      }
      return;
    }
    const video = videoRef.current;
    if (!video || !clip) return;
    const effect = clip.voice_effect ?? 'none';
    const intensity = clipIntensity(clip.voice_intensity);
    // Reutiliza el grafo si es el mismo elemento <video> (StrictMode vuelve a
    // ejecutar el efecto); un <video> solo puede conectarse a un AudioContext.
    if (existing && existing.video === video && existing.ctx.state !== 'closed') {
      if (existing.effect !== effect || Math.abs(existing.intensity - intensity) > 1e-4) {
        try {
          existing.source.disconnect();
        } catch {
          // Ya estaba desconectado.
        }
        existing.voice.cleanup();
        const voice = createVoiceEffectChain(existing.ctx, effect, intensity);
        existing.source.connect(voice.input);
        voice.output.connect(existing.gain);
        existing.voice = voice;
        existing.effect = effect;
        existing.intensity = intensity;
      }
      return;
    }
    if (existing) {
      audioGraphRef.current = null;
      existing.voice.cleanup();
      void existing.ctx.close().catch(() => undefined);
    }
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor) {
        const ctx = new Ctor();
        const source = ctx.createMediaElementSource(video);
        const gain = ctx.createGain();
        gain.connect(ctx.destination);
        const voice = createVoiceEffectChain(ctx, effect, intensity);
        source.connect(voice.input);
        voice.output.connect(gain);
        audioGraphRef.current = { ctx, source, gain, voice, effect, intensity, video };
      }
    } catch {
      audioGraphRef.current = null;
    }
  }, [hasClip]);

  // 1c) Cambio del modificador de voz o de su intensidad sin recargar el video:
  //     se reemplaza solo el tramo de filtros entre la fuente y la ganancia.
  useEffect(() => {
    const video = videoRef.current;
    const graph = audioGraphRef.current;
    if (!video || !clip || !graph || graph.video !== video) return;
    const effect = clip.voice_effect ?? 'none';
    const intensity = clipIntensity(clip.voice_intensity);
    if (graph.effect === effect && Math.abs(graph.intensity - intensity) <= 1e-4) return;
    try {
      graph.source.disconnect();
    } catch {
      // Ya estaba desconectado.
    }
    graph.voice.cleanup();
    const voice = createVoiceEffectChain(graph.ctx, effect, intensity);
    graph.source.connect(voice.input);
    voice.output.connect(graph.gain);
    graph.voice = voice;
    graph.effect = effect;
    graph.intensity = intensity;
  }, [clip?.voice_effect, clip?.voice_intensity, clip?.id]);

  // 2) La vista previa reproduce a la velocidad y volumen del clip.
  //    Volumen: ganancia lineal real (0.1 = -20 dB, 10 = +20 dB) con Web Audio;
  //    si el navegador no lo admite, se cae al volumen limitado del elemento.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !clip) return;
    video.playbackRate = clamp(clip.speed, 0.0625, 16);
    video.muted = clip.muted;
    const base = Number.isFinite(clip.volume) ? Math.max(0, clip.volume) : 1;
    const gainValue = clip.muted ? 0 : base;
    const graph = audioGraphRef.current;
    if (graph) {
      video.volume = 1;
      graph.gain.gain.value = gainValue;
    } else {
      video.volume = clamp(gainValue, 0, 1);
    }
  }, [clip?.id, clip?.speed, clip?.volume, clip?.muted, clip?.voice_effect, seekToken]);

  // Al cambiar de clip o pulsar reproducir, se permite notificar un nuevo fin.
  useEffect(() => {
    endedRef.current = false;
  }, [clip?.id, isPlaying]);

  // 3) Play / pausa.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !clip) return;
    if (isPlaying) {
      const graph = audioGraphRef.current;
      if (graph && graph.ctx.state === 'suspended') {
        void graph.ctx.resume().catch(() => undefined);
      }
      const attempt = video.play();
      if (attempt) {
        attempt.catch((error: unknown) => {
          // AbortError = otra llamada a play()/pause() la interrumpió (p. ej. doble efecto en StrictMode).
          if ((error as { name?: string } | null)?.name !== 'AbortError') failPlayback();
        });
      }
    } else {
      video.pause();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, clip?.id, onEnded, onPlaybackFailed]);

  // 4) Actualización fluida del cabezal con requestAnimationFrame durante la reproducción.
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const video = videoRef.current;
      const current = clipRef.current;
      if (video && current) {
        const speed = current.speed > 0 ? current.speed : 1;
        const end = current.timeline_start + (current.trim_end - current.trim_start) / speed;
        // `video.ended` cubre el caso en que el clip llega al final real del
        // archivo: el elemento se pausa solo y hay que avanzar igualmente.
        if (video.ended || video.currentTime >= current.trim_end - 1e-4) {
          if (!endedRef.current) {
            endedRef.current = true;
            // Si hay otro clip en la pista no se pausa: el siguiente clip
            // arranca exactamente donde termina este (sin huecos ni saltos).
            if (!hasNextClipRef.current) video.pause();
            onTimeUpdate(end);
            onEnded();
          }
          return;
        }
        if (!video.paused) {
          const timelineTime =
            current.timeline_start + (video.currentTime - current.trim_start) / speed;
          onTimeUpdate(clamp(timelineTime, current.timeline_start, end));
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
    // `clip?.id` reinicia el bucle al pasar de un clip al siguiente para que el
    // cabezal siga avanzando a 60 fps en todos los tramos (no solo en el primero).
  }, [isPlaying, clip?.id, onTimeUpdate, onEnded]);

  const handleLoadedMetadata = () => {
    const video = videoRef.current;
    const current = clipRef.current;
    if (!video || !current) return;
    video.playbackRate = clamp(current.speed, 0.0625, 16);
    seekToPlayhead(true);
  };

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    const current = clipRef.current;
    if (!video || !current) return;
    const speed = current.speed > 0 ? current.speed : 1;
    const end = current.timeline_start + (current.trim_end - current.trim_start) / speed;

    // Fin del recorte: detener y fijar el cabezal en el final del clip. Solo se
    // notifica como "fin" si de verdad se estaba reproduciendo (al buscar con
    // el video en pausa hasta el borde del clip no debe avanzar al siguiente).
    if (video.currentTime >= current.trim_end - 1e-4) {
      if (isPlayingRef.current && !endedRef.current) {
        endedRef.current = true;
        if (!hasNextClipRef.current) video.pause();
        onTimeUpdate(end);
        onEnded();
      } else if (!endedRef.current) {
        onTimeUpdate(end);
      }
      return;
    }

    const timelineTime = current.timeline_start + (video.currentTime - current.trim_start) / speed;
    onTimeUpdate(clamp(timelineTime, current.timeline_start, end));
  };

  const isAudio = asset?.kind === 'audio';
  const frame = aspectOption(aspect);
  const fadeOpacity = clip ? fadeOverlayOpacity(clip, playhead) : 0;
  const frameRatio = frame.width / frame.height;
  const liveCanvas = clip && canvasDrag && canvasDrag.clipId === clip.id ? canvasDrag : null;
  const transformClip =
    clip && liveCanvas ? { ...clip, canvas_x: liveCanvas.x, canvas_y: liveCanvas.y } : clip;
  const canvasDraggable = Boolean(canvasEditable && !isAudio && clip && onPatchClip);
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
                ref={videoRef}
                className={`preview-video ${canvasDraggable ? 'canvas-editable' : ''} ${
                  liveCanvas ? 'canvas-dragging' : ''
                }`}
                style={{
                  filter: previewFilter(clip),
                  transform: transformClip ? previewTransform(transformClip, frameRatio) : undefined,
                }}
                crossOrigin="anonymous"
                src={assetUrl(asset.path)}
                preload="auto"
                playsInline
                title={
                  canvasDraggable
                    ? 'Arrastra para mover el video en el lienzo · doble clic para centrarlo'
                    : undefined
                }
                onLoadedMetadata={handleLoadedMetadata}
                onTimeUpdate={handleTimeUpdate}
                onClick={() => {
                  if (suppressCanvasClickRef.current) {
                    suppressCanvasClickRef.current = false;
                    return;
                  }
                  onTogglePlay();
                }}
                onPointerDown={(event) => {
                  if (!canvasDraggable || event.button !== 0) return;
                  const rect = stageRef.current
                    ?.querySelector('.preview-frame')
                    ?.getBoundingClientRect();
                  if (!rect || rect.width <= 0 || rect.height <= 0) return;
                  canvasDragRef.current = {
                    clipId: clip.id,
                    pointerId: event.pointerId,
                    startX: event.clientX,
                    startY: event.clientY,
                    baseX: clamp(Number.isFinite(clip.canvas_x) ? clip.canvas_x : 0, -100, 100),
                    baseY: clamp(Number.isFinite(clip.canvas_y) ? clip.canvas_y : 0, -100, 100),
                    lastX: clamp(Number.isFinite(clip.canvas_x) ? clip.canvas_x : 0, -100, 100),
                    lastY: clamp(Number.isFinite(clip.canvas_y) ? clip.canvas_y : 0, -100, 100),
                    moved: false,
                  };
                  suppressCanvasClickRef.current = false;
                  try {
                    event.currentTarget.setPointerCapture(event.pointerId);
                  } catch {
                    // Sin captura de puntero: se sigue arrastrando por eventos del elemento.
                  }
                }}
                onPointerMove={(event) => {
                  const drag = canvasDragRef.current;
                  if (!drag || drag.clipId !== clip.id) return;
                  const rect = stageRef.current
                    ?.querySelector('.preview-frame')
                    ?.getBoundingClientRect();
                  if (!rect || rect.width <= 0 || rect.height <= 0) return;
                  const dx = event.clientX - drag.startX;
                  const dy = event.clientY - drag.startY;
                  if (!drag.moved && Math.hypot(dx, dy) < 3) return;
                  drag.moved = true;
                  drag.lastX =
                    Math.round(clamp(drag.baseX + (dx / rect.width) * 100, -100, 100) * 10) / 10;
                  drag.lastY =
                    Math.round(clamp(drag.baseY + (dy / rect.height) * 100, -100, 100) * 10) / 10;
                  setCanvasDrag({ clipId: clip.id, x: drag.lastX, y: drag.lastY });
                }}
                onPointerUp={(event) => {
                  const drag = canvasDragRef.current;
                  if (!drag || drag.clipId !== clip.id) return;
                  canvasDragRef.current = null;
                  try {
                    event.currentTarget.releasePointerCapture(drag.pointerId);
                  } catch {
                    // Ya liberado.
                  }
                  setCanvasDrag(null);
                  if (drag.moved) {
                    suppressCanvasClickRef.current = true;
                    window.setTimeout(() => {
                      suppressCanvasClickRef.current = false;
                    }, 0);
                    onPatchClip?.(drag.clipId, { canvas_x: drag.lastX, canvas_y: drag.lastY });
                  }
                }}
                onPointerCancel={() => {
                  const drag = canvasDragRef.current;
                  if (!drag || drag.clipId !== clip.id) return;
                  canvasDragRef.current = null;
                  setCanvasDrag(null);
                }}
                onDoubleClick={(event) => {
                  if (!canvasDraggable || !onPatchClip) return;
                  event.stopPropagation();
                  suppressCanvasClickRef.current = true;
                  window.setTimeout(() => {
                    suppressCanvasClickRef.current = false;
                  }, 0);
                  onPatchClip(clip.id, { canvas_x: 0, canvas_y: 0, canvas_scale: 1 });
                }}
              />
              {isAudio && <div className="preview-audio-badge">Pista de audio</div>}
              {overlays
                .filter((overlay) => overlay.clip.id !== clip.id)
                .map((overlay) => (
                  <OverlayPreviewVideo
                    key={overlay.clip.id}
                    overlay={overlay}
                    playhead={playhead}
                    isPlaying={isPlaying}
                  />
                ))}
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
