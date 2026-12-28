import {
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import { assetUrl } from '../api';
import type { Clip, ClipPatch, MediaAsset, MediaKind, Project, Track, TrackKind } from '../types';
import {
  ASSET_MIME_AUDIO,
  ASSET_MIME_VIDEO,
  MIN_CLIP_DURATION,
  clamp,
  clipDuration,
  clipEnd,
  findClip,
  formatTime,
  roundMs,
} from '../utils';
import { IconCopy, IconSpeaker, IconSpeakerOff, IconSplit, IconTrash } from './Icons';

interface TimelineProps {
  project: Project;
  selectedClipId: string | null;
  playhead: number;
  exporting: boolean;
  onSelectClip: (clipId: string, timelineTime?: number) => void;
  onSeek: (timelineTime: number) => void;
  onPatchClip: (clipId: string, patch: ClipPatch) => void;
  onMoveClip: (clipId: string, targetIndex: number, targetKind: TrackKind) => void;
  /** Añade un recurso soltado desde el panel de medios. */
  onAddAsset: (
    assetId: string,
    trackKind?: TrackKind,
    insertIndex?: number,
    timelineTime?: number,
  ) => void;
  onSplit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

const ZOOM_MIN = 4;
const ZOOM_MAX = 240;
const ZOOM_DEFAULT = 72;
/** Segundos extra al final del lienzo para poder desplazar y soltar clips cómodamente. */
const TAIL_SECONDS = 30;
const RULER_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];

interface TrimDraft {
  clipId: string;
  trimStart: number;
  trimEnd: number;
}

interface TrimSession {
  pointerId: number;
  clipId: string;
  edge: 'start' | 'end';
  startX: number;
  originalStart: number;
  originalEnd: number;
  assetDuration: number;
  speed: number;
}

interface DropTarget {
  trackKind: TrackKind;
  index: number;
}

/**
 * Timeline multipista (video + audio) con clips en secuencia.
 *
 * - Clic en el fondo/ruler: mueve el cabezal (y hace scrubbing al arrastrar).
 * - Clic en un clip: lo selecciona y coloca el cabezal donde se hizo clic.
 * - Tirar de los bordes del clip seleccionado: recorta `trim_start` / `trim_end`.
 * - Arrastrar y soltar un clip: lo reordena dentro de su pista (soltar sobre otro
 *   clip lo inserta antes; soltar al final lo añade al final).
 */
export default function Timeline({
  project,
  selectedClipId,
  playhead,
  exporting,
  onSelectClip,
  onSeek,
  onPatchClip,
  onMoveClip,
  onAddAsset,
  onSplit,
  onDuplicate,
  onDelete,
}: TimelineProps) {
  const [pps, setPps] = useState(ZOOM_DEFAULT);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [draft, setDraftState] = useState<TrimDraft | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [draggingClipId, setDraggingClipId] = useState<string | null>(null);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const draftRef = useRef<TrimDraft | null>(null);
  const trimRef = useRef<TrimSession | null>(null);
  const scrubbingRef = useRef(false);
  const draggingClipRef = useRef<string | null>(null);

  const setDraft = (next: TrimDraft | null) => {
    draftRef.current = next;
    setDraftState(next);
  };

  const assets = useMemo(() => {
    const map = new Map<string, MediaAsset>();
    for (const asset of project.assets) map.set(asset.id, asset);
    return map;
  }, [project.assets]);

  const duration = useMemo(
    () =>
      project.tracks.reduce(
        (longest, track) =>
          track.clips.reduce((max, clip) => Math.max(max, clipEnd(clip)), longest),
        0,
      ),
    [project.tracks],
  );

  const canvasWidth = Math.max(640, Math.ceil((duration + TAIL_SECONDS) * pps));

  const rulerStep = useMemo(
    () => RULER_STEPS.find((step) => step * pps >= 64) ?? 600,
    [pps],
  );

  const rulerTicks = useMemo(() => {
    const ticks: number[] = [];
    const limit = duration + TAIL_SECONDS;
    for (let time = 0; time <= limit + 1e-6; time += rulerStep) {
      ticks.push(Math.round(time * 1000) / 1000);
    }
    return ticks;
  }, [duration, rulerStep]);

  // ----- Cabezal / scrubbing -------------------------------------------------

  const emitSeek = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const maxTime = Math.max(duration, 0);
    const time = clamp((clientX - rect.left) / pps, 0, maxTime);
    onSeek(time);

    // Auto-scroll horizontal al arrastrar el cabezal cerca de los bordes del timeline.
    const scroller = scrollRef.current;
    if (scroller) {
      const sRect = scroller.getBoundingClientRect();
      const edge = 48;
      if (clientX > sRect.right - edge) scroller.scrollLeft += 18;
      else if (clientX < sRect.left + edge) scroller.scrollLeft -= 18;
    }
  };

  const handleCanvasPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as Element).closest('.clip')) return;
    event.preventDefault();
    canvasRef.current?.setPointerCapture(event.pointerId);
    scrubbingRef.current = true;
    emitSeek(event.clientX);
  };

  const handleCanvasPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubbingRef.current) emitSeek(event.clientX);
  };

  const handleCanvasPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    try {
      canvasRef.current?.releasePointerCapture(event.pointerId);
    } catch {
      // La captura ya se había liberado.
    }
  };

  // ----- Selección de clips --------------------------------------------------

  const handleClipPointerDown = (event: ReactPointerEvent<HTMLDivElement>, clip: Clip) => {
    if (event.button !== 0) return;
    if ((event.target as Element).closest('.trim-handle')) return;
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const offset = clamp((event.clientX - rect.left) / pps, 0, clipDuration(clip));
    onSelectClip(clip.id, clip.timeline_start + offset);
  };

  // ----- Recorte (trim) ------------------------------------------------------

  const beginTrim = (
    event: ReactPointerEvent<HTMLDivElement>,
    clip: Clip,
    asset: MediaAsset | undefined,
    edge: 'start' | 'end',
  ) => {
    if (event.button !== 0 || exporting || !asset) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    trimRef.current = {
      pointerId: event.pointerId,
      clipId: clip.id,
      edge,
      startX: event.clientX,
      originalStart: clip.trim_start,
      originalEnd: clip.trim_end,
      assetDuration: asset.duration,
      speed: clip.speed > 0 ? clip.speed : 1,
    };
    setDraft({ clipId: clip.id, trimStart: clip.trim_start, trimEnd: clip.trim_end });
  };

  const moveTrim = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = trimRef.current;
    if (!session || event.pointerId !== session.pointerId) return;
    // px de pantalla → segundos del timeline → segundos del archivo original.
    const deltaSource = ((event.clientX - session.startX) / pps) * session.speed;
    let trimStart = session.originalStart;
    let trimEnd = session.originalEnd;
    if (session.edge === 'start') {
      trimStart = clamp(session.originalStart + deltaSource, 0, session.originalEnd - MIN_CLIP_DURATION);
    } else {
      trimEnd = clamp(
        session.originalEnd + deltaSource,
        session.originalStart + MIN_CLIP_DURATION,
        session.assetDuration,
      );
    }
    setDraft({ clipId: session.clipId, trimStart: roundMs(trimStart), trimEnd: roundMs(trimEnd) });
  };

  const finishTrim = (event: ReactPointerEvent<HTMLDivElement>, commit: boolean) => {
    const session = trimRef.current;
    if (!session || event.pointerId !== session.pointerId) return;
    trimRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // La captura ya se había liberado.
    }
    const finalDraft = draftRef.current;
    setDraft(null);
    if (!commit || !finalDraft) return;
    const unchanged =
      Math.abs(finalDraft.trimStart - session.originalStart) < 1e-4 &&
      Math.abs(finalDraft.trimEnd - session.originalEnd) < 1e-4;
    if (unchanged) return;
    if (session.edge === 'start') onPatchClip(session.clipId, { trim_start: finalDraft.trimStart });
    else onPatchClip(session.clipId, { trim_end: finalDraft.trimEnd });
  };

  // ----- Arrastrar y soltar (reordenar y añadir desde Medios) ----------------

  const trackAcceptsKind = (track: Track, kind: MediaKind): boolean =>
    (track.kind === 'video' && kind === 'video') ||
    (track.kind === 'overlay' && kind === 'video') ||
    (track.kind === 'audio' && kind === 'audio');

  const draggedAssetKind = (transfer: DataTransfer): MediaKind | null => {
    const types = Array.from(transfer.types);
    if (types.includes(ASSET_MIME_VIDEO)) return 'video';
    if (types.includes(ASSET_MIME_AUDIO)) return 'audio';
    return null;
  };

  const timeFromClientX = (clientX: number): number => {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    return clamp((clientX - rect.left) / pps, 0, Math.max(duration, 0));
  };

  /** Índice de inserción en pistas secuenciales según el instante soltado. */
  const insertionIndexAt = (track: Track, time: number): number => {
    if (track.kind === 'overlay') return track.clips.length;
    const index = track.clips.findIndex((clip) => time < clipEnd(clip) - 0.02);
    return index === -1 ? track.clips.length : index;
  };

  const snapTime = (time: number): number =>
    snapEnabled ? Math.round(time * 10) / 10 : roundMs(time);

  const canDropOn = (track: Track, clipId: string | null): boolean => {
    if (!clipId) return false;
    const clip = findClip(project, clipId);
    const kind = clip ? assets.get(clip.asset_id)?.kind : undefined;
    if (!kind) return false;
    return trackAcceptsKind(track, kind);
  };

  const handleDragStart = (event: DragEvent<HTMLDivElement>, clip: Clip) => {
    if (exporting) {
      event.preventDefault();
      return;
    }
    draggingClipRef.current = clip.id;
    setDraggingClipId(clip.id);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', clip.id);
  };

  const handleDragEnd = () => {
    draggingClipRef.current = null;
    setDraggingClipId(null);
    setDropTarget(null);
  };

  /** ¿El evento de arrastre trae un recurso desde Medios? */
  const handleAssetDragOver = (event: DragEvent<HTMLDivElement>, track: Track): boolean => {
    if (draggingClipRef.current || exporting || track.locked) return false;
    const kind = draggedAssetKind(event.dataTransfer);
    if (!kind || !trackAcceptsKind(track, kind)) return false;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    const time = timeFromClientX(event.clientX);
    const index = insertionIndexAt(track, time);
    if (!dropTarget || dropTarget.trackKind !== track.kind || dropTarget.index !== index) {
      setDropTarget({ trackKind: track.kind, index });
    }
    return true;
  };

  const handleAssetDrop = (event: DragEvent<HTMLDivElement>, track: Track): boolean => {
    if (draggingClipRef.current || exporting || track.locked) return false;
    const kind = draggedAssetKind(event.dataTransfer);
    if (!kind || !trackAcceptsKind(track, kind)) return false;
    const mime = kind === 'video' ? ASSET_MIME_VIDEO : ASSET_MIME_AUDIO;
    const assetId = event.dataTransfer.getData(mime);
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(null);
    if (!assetId) return true;
    const time = timeFromClientX(event.clientX);
    if (track.kind === 'overlay') {
      onAddAsset(assetId, 'overlay', undefined, snapTime(time));
    } else {
      onAddAsset(assetId, track.kind, insertionIndexAt(track, time), undefined);
    }
    return true;
  };

  const allowDrop = (event: DragEvent<HTMLDivElement>, track: Track, index: number) => {
    const clipId = draggingClipRef.current;
    if (!clipId || !canDropOn(track, clipId) || track.locked || exporting) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    if (!dropTarget || dropTarget.trackKind !== track.kind || dropTarget.index !== index) {
      setDropTarget({ trackKind: track.kind, index });
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>, track: Track, index: number) => {
    if (!draggingClipRef.current && draggedAssetKind(event.dataTransfer)) {
      handleAssetDrop(event, track);
      return;
    }
    const clipId = draggingClipRef.current ?? event.dataTransfer.getData('text/plain');
    event.preventDefault();
    event.stopPropagation();
    setDropTarget(null);
    draggingClipRef.current = null;
    setDraggingClipId(null);
    if (!clipId || !canDropOn(track, clipId) || track.locked || exporting) return;
    onMoveClip(clipId, index, track.kind);
  };

  return (
    <section className="timeline">
      <div className="timeline-toolbar">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onSplit}
          disabled={exporting || !selectedClipId}
          title="Dividir en el cabezal (S)"
          aria-label="Dividir clip"
        >
          <IconSplit size={14} />
          <span>Dividir</span>
        </button>
        <button
          className="icon-btn"
          onClick={() => {
            const clip = selectedClipId ? findClip(project, selectedClipId) : null;
            if (!clip) return;
            const local = (playhead - clip.timeline_start) * (clip.speed > 0 ? clip.speed : 1);
            const nextStart = roundMs(clamp(clip.trim_start + local, 0, clip.trim_end - MIN_CLIP_DURATION));
            onPatchClip(clip.id, { trim_start: nextStart });
          }}
          disabled={exporting || !selectedClipId}
          title="Cortar izquierda hasta el cabezal"
          aria-label="Cortar izquierda"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="5" y1="4" x2="5" y2="20" />
            <polyline points="19 6 11 12 19 18" />
          </svg>
        </button>
        <button
          className="icon-btn"
          onClick={() => {
            const clip = selectedClipId ? findClip(project, selectedClipId) : null;
            if (!clip) return;
            const local = (playhead - clip.timeline_start) * (clip.speed > 0 ? clip.speed : 1);
            const nextEnd = roundMs(clamp(clip.trim_start + local, clip.trim_start + MIN_CLIP_DURATION, clip.trim_end));
            onPatchClip(clip.id, { trim_end: nextEnd });
          }}
          disabled={exporting || !selectedClipId}
          title="Cortar derecha hasta el cabezal"
          aria-label="Cortar derecha"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="19" y1="4" x2="19" y2="20" />
            <polyline points="5 6 13 12 5 18" />
          </svg>
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onDuplicate}
          disabled={exporting || !selectedClipId}
          title="Duplicar clip"
          aria-label="Duplicar clip"
        >
          <IconCopy size={14} />
          <span>Duplicar</span>
        </button>
        <button
          type="button"
          className="btn btn-danger-ghost btn-sm"
          onClick={onDelete}
          disabled={exporting || !selectedClipId}
          title="Eliminar clip (Supr)"
          aria-label="Eliminar clip"
        >
          <IconTrash size={14} />
          <span>Eliminar</span>
        </button>

        <div className="toolbar-sep" />
        <span className="timeline-hint">
          Clic para mover el cabezal · arrastra bordes para recortar · arrastra clips para
          reordenar · arrastra videos o audios desde Medios al timeline
        </span>

        <div className="spacer" />
        <button
          type="button"
          className={`cap-toggle-btn ${snapEnabled ? 'active' : ''}`}
          onClick={() => setSnapEnabled((v) => !v)}
          title={snapEnabled ? 'Imán magnético activo' : 'Imán magnético desactivado'}
          aria-pressed={snapEnabled}
          aria-label="Imán magnético"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M6 3v7a6 6 0 0 0 12 0V3" />
            <line x1="4" y1="3" x2="8" y2="3" />
            <line x1="16" y1="3" x2="20" y2="3" />
            <line x1="6" y1="7" x2="8" y2="7" />
            <line x1="16" y1="7" x2="18" y2="7" />
          </svg>
        </button>
        <span className="timeline-total" title="Duración total del timeline">
          {formatTime(duration, true)}
        </span>

        <div className="zoom">
          <button
            className="icon-btn"
            onClick={() => setPps((value) => clamp(value / 1.3, ZOOM_MIN, ZOOM_MAX))}
            title="Alejar"
            aria-label="Alejar timeline"
          >
            −
          </button>
          <input
            type="range"
            min={ZOOM_MIN}
            max={ZOOM_MAX}
            step={1}
            value={pps}
            onChange={(event) => setPps(Number(event.target.value))}
            aria-label="Zoom del timeline"
          />
          <button
            className="icon-btn"
            onClick={() => setPps((value) => clamp(value * 1.3, ZOOM_MIN, ZOOM_MAX))}
            title="Acercar"
            aria-label="Acercar timeline"
          >
            +
          </button>
        </div>
      </div>

      <div className="timeline-body">
        <div className="timeline-labels">
          <div className="ruler-spacer" />
          {project.tracks.map((track) => (
            <div key={track.id} className={`track-label ${track.kind}`}>
              <span className="track-dot" />
              <div className="track-label-text">
                <strong>
                  {track.kind === 'video'
                    ? 'Video'
                    : track.kind === 'overlay'
                      ? 'Superposición'
                      : 'Audio'}
                </strong>
                <span>
                  {track.clips.length} {track.clips.length === 1 ? 'clip' : 'clips'}
                </span>
              </div>
              <div className="track-header-icons" aria-hidden="true">
                <span title={track.locked ? 'Pista bloqueada' : 'Pista desbloqueada'}>
                  {track.locked ? (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="11" width="18" height="11" rx="2" />
                      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                    </svg>
                  ) : (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="11" width="18" height="11" rx="2" />
                      <path d="M7 11V7a5 5 0 0 1 9.9-1" />
                    </svg>
                  )}
                </span>
                <span title={track.muted ? 'Silenciada' : 'Con sonido'}>
                  {track.muted ? <IconSpeakerOff size={13} /> : <IconSpeaker size={13} />}
                </span>
              </div>
            </div>
          ))}
        </div>

        <div
          ref={scrollRef}
          className="timeline-scroll"
          onDragLeave={(event) => {
            const next = event.relatedTarget as Node | null;
            if (!next || !event.currentTarget.contains(next)) setDropTarget(null);
          }}
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && scrollRef.current) {
              scrollRef.current.scrollLeft += e.deltaY;
            }
          }}
        >
          <div
            ref={canvasRef}
            className="timeline-canvas"
            style={{ width: canvasWidth, ['--pps' as string]: `${pps}px` } as CSSProperties}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
          >
            <div className="ruler" style={{ backgroundSize: `${rulerStep * pps}px 100%` }}>
              {rulerTicks.map((tick) => (
                <span key={tick} className="ruler-tick" style={{ left: tick * pps }}>
                  {tick > 0 ? formatTime(tick) : ''}
                </span>
              ))}
            </div>

            {project.tracks.map((track) => {
              const dropAtEnd =
                dropTarget !== null &&
                dropTarget.trackKind === track.kind &&
                dropTarget.index >= track.clips.length;

              return (
                <div
                  key={track.id}
                  className={[
                    'track-row',
                    track.kind,
                    dropAtEnd ? 'drop-end' : '',
                    dropTarget !== null &&
                    dropTarget.trackKind === track.kind &&
                    draggingClipId === null &&
                    !dropAtEnd
                      ? 'drag-over'
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onDragOver={(event) => {
                    if (!handleAssetDragOver(event, track)) {
                      allowDrop(event, track, track.clips.length);
                    }
                  }}
                  onDrop={(event) => {
                    if (!handleAssetDrop(event, track)) {
                      handleDrop(event, track, track.clips.length);
                    }
                  }}
                >
                  {track.clips.length === 0 && track.kind !== 'overlay' && (
                    <div className="track-empty">
                      {track.kind === 'video'
                        ? 'Arrastra un video aquí o pulsa «+» en Medios'
                        : 'Arrastra música o efectos aquí'}
                    </div>
                  )}

                  {track.clips.map((clip, index) => {
                    const asset = assets.get(clip.asset_id);
                    const activeDraft = draft && draft.clipId === clip.id ? draft : null;
                    const trimStart = activeDraft ? activeDraft.trimStart : clip.trim_start;
                    const trimEnd = activeDraft ? activeDraft.trimEnd : clip.trim_end;
                    const speed = clip.speed > 0 ? clip.speed : 1;
                    const shownDuration = Math.max(0, trimEnd - trimStart) / speed;
                    const left = clip.timeline_start * pps;
                    const width = Math.max(8, shownDuration * pps);
                    const selected = clip.id === selectedClipId;
                    const dropBefore =
                      dropTarget !== null &&
                      dropTarget.trackKind === track.kind &&
                      dropTarget.index === index &&
                      draggingClipId !== clip.id;
                    const thumb = asset?.thumbnail_path ? assetUrl(asset.thumbnail_path) : null;
                    const canEdit = selected && !exporting && !track.locked;

                    const style: CSSProperties = { left, width };
                    if (thumb) {
                      style.backgroundImage = `linear-gradient(180deg, rgba(6, 8, 14, 0.18) 0%, rgba(6, 8, 14, 0.86) 100%), url("${thumb}")`;
                      style.backgroundSize = 'auto 100%, auto 100%';
                      style.backgroundRepeat = 'no-repeat, repeat-x';
                      style.backgroundPosition = 'left center, left center';
                    }

                    return (
                      <div
                        key={clip.id}
                        className={[
                          'clip',
                          track.kind,
                          selected ? 'selected' : '',
                          draggingClipId === clip.id ? 'dragging' : '',
                          dropBefore ? 'drop-before' : '',
                          activeDraft ? 'trimming' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        style={style}
                        title={`${clip.name} · ${formatTime(shownDuration, true)}`}
                        draggable={!exporting && !track.locked}
                        onPointerDown={(event) => handleClipPointerDown(event, clip)}
                        onDragStart={(event) => handleDragStart(event, clip)}
                        onDragEnd={handleDragEnd}
                        onDragOver={(event) => allowDrop(event, track, index)}
                        onDrop={(event) => handleDrop(event, track, index)}
                      >
                        <div className="clip-body">
                          <div className="clip-name">{clip.name}</div>
                          <div className="clip-meta">
                            <span>{formatTime(shownDuration, true)}</span>
                            {Math.abs(speed - 1) > 1e-6 && (
                              <span className="clip-badge">{speed}x</span>
                            )}
                            {clip.muted && <span className="clip-badge muted">silenciado</span>}
                          </div>
                        </div>

                        {canEdit && (
                          <>
                            <div
                              className="trim-handle left"
                              title="Recortar inicio"
                              onPointerDown={(event) => beginTrim(event, clip, asset, 'start')}
                              onPointerMove={moveTrim}
                              onPointerUp={(event) => finishTrim(event, true)}
                              onPointerCancel={(event) => finishTrim(event, false)}
                            >
                              <span />
                            </div>
                            <div
                              className="trim-handle right"
                              title="Recortar fin"
                              onPointerDown={(event) => beginTrim(event, clip, asset, 'end')}
                              onPointerMove={moveTrim}
                              onPointerUp={(event) => finishTrim(event, true)}
                              onPointerCancel={(event) => finishTrim(event, false)}
                            >
                              <span />
                            </div>
                            {activeDraft && (
                              <div className="trim-tooltip">{formatTime(shownDuration, true)}</div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}

            <div
              className="playhead"
              style={{ transform: `translateX(${playhead * pps}px)` }}
            >
              <span
                className="playhead-knob"
                title="Arrastra para mover el cabezal"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  canvasRef.current?.setPointerCapture(e.pointerId);
                  scrubbingRef.current = true;
                  emitSeek(e.clientX);
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
