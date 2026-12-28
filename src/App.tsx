import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ask, open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';

import { api, normalizeError } from './api';
import ExportDialog from './components/ExportDialog';
import ExportOverlay from './components/ExportOverlay';
import HomeScreen from './components/HomeScreen';
import { IconClose } from './components/Icons';
import MediaPanel from './components/MediaPanel';
import Preview from './components/Preview';
import ProjectsModal, { type LocalAccount, type SavedProjectMeta } from './components/ProjectsModal';
import PropertiesPanel from './components/PropertiesPanel';
import Timeline from './components/Timeline';
import TopBar from './components/TopBar';
import UpdateModal, { type UpdateInfo, type UpdateProgress } from './components/UpdateModal';
import {
  checkForUpdate,
  dismissUpdate,
  getAppVersion,
  installUpdateNow,
  isUpdateDismissed,
} from './update';
import type {
  AspectRatio,
  ClipPatch,
  EngineStatus,
  ExportProgress,
  ExportSettings,
  PreviewOverlay,
  Project,
  TrackKind,
} from './types';
import { MEDIA_EXTENSIONS, OUTPUT_FORMATS } from './types';
import {
  clamp,
  clipEnd,
  findClip,
  findClipAtTime,
  formatBytes,
  formatTime,
  nextClipInTrack,
  projectDuration,
} from './utils';

interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  message: string;
}

/** Raíz de la aplicación: mantiene el estado de UI y orquesta las llamadas IPC. */
export default function App() {
  const [project, setProject] = useState<Project | null>(null);
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [seekToken, setSeekToken] = useState(0);
  const [importing, setImporting] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [view, setView] = useState<'home' | 'editor'>('home');
  const [textOverlay, setTextOverlay] = useState<{ name: string; text: string } | null>(null);
  const [projectsModalOpen, setProjectsModalOpen] = useState(false);
  const [recentProjects, setRecentProjects] = useState<SavedProjectMeta[]>(() => {
    try {
      const raw = localStorage.getItem('clipforge_recent_projects');
      return raw ? (JSON.parse(raw) as SavedProjectMeta[]) : [];
    } catch {
      return [];
    }
  });
  const [account, setAccount] = useState<LocalAccount | null>(() => {
    try {
      const raw = localStorage.getItem('clipforge_local_account');
      return raw ? (JSON.parse(raw) as LocalAccount) : null;
    } catch {
      return null;
    }
  });
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null);

  // El cabezal, el proyecto y el clip seleccionado también viven en refs para
  // leerlos desde callbacks/efectos sin closures obsoletos.
  const playheadRef = useRef(playhead);
  playheadRef.current = playhead;
  const projectRef = useRef(project);
  projectRef.current = project;
  const selectedClipIdRef = useRef(selectedClipId);
  selectedClipIdRef.current = selectedClipId;

  const selectedClip = useMemo(
    () => (project ? findClip(project, selectedClipId) : null),
    [project, selectedClipId],
  );
  const selectedAsset = useMemo(() => {
    if (!project || !selectedClip) return null;
    return project.assets.find((asset) => asset.id === selectedClip.asset_id) ?? null;
  }, [project, selectedClip]);
  const totalDuration = useMemo(() => (project ? projectDuration(project) : 0), [project]);
  const hasNextClip = useMemo(
    () => Boolean(project && selectedClip && nextClipInTrack(project, selectedClip.id)),
    [project, selectedClip],
  );

  // ----- Notificaciones ------------------------------------------------------

  const showToast = useCallback((kind: Toast['kind'], message: string) => {
    setToast({ id: Date.now(), kind, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(
      () => setToast((current) => (current && current.id === toast.id ? null : current)),
      toast.kind === 'error' ? 10000 : 5000,
    );
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const reportError = useCallback(
    (error: unknown) => {
      const normalized = normalizeError(error);
      showToast('error', normalized.message);
    },
    [showToast],
  );

  // ----- Carga inicial y eventos de exportación ------------------------------

  useEffect(() => {
    let disposed = false;
    void (async () => {
      try {
        const [loaded, engine] = await Promise.all([api.getProject(), api.engineStatus()]);
        if (disposed) return;
        setProject(loaded);
        setStatus(engine);
        const first = loaded.tracks.find((track) => track.kind === 'video')?.clips[0];
        if (first) {
          setSelectedClipId(first.id);
          setPlayhead(first.timeline_start);
        }
      } catch (error) {
        if (!disposed) reportError(error);
      }
    })();
    return () => {
      disposed = true;
    };
  }, [reportError]);

  // Versión instalada (se muestra en la pantalla de inicio).
  useEffect(() => {
    let disposed = false;
    void (async () => {
      const version = await getAppVersion();
      if (!disposed && version) setAppVersion(version);
    })();
    return () => {
      disposed = true;
    };
  }, []);

  // Busca actualizaciones publicadas en GitHub en cada inicio (silencioso sin red).
  // Si el usuario pospuso esa versión, no se reabre el modal, pero el botón
  // «Actualizar ahora» sigue visible hasta instalar la nueva versión.
  useEffect(() => {
    let disposed = false;
    void (async () => {
      const info = await checkForUpdate();
      if (disposed || !info) return;
      setUpdateInfo(info);
      if (!isUpdateDismissed(info.latestVersion)) setUpdateModalOpen(true);
    })();
    return () => {
      disposed = true;
    };
  }, []);

  // «Actualizar ahora»: descarga e instala la nueva versión dentro de la propia
  // app (sin abrir el navegador ni ejecutar manualmente otro .exe). En Windows
  // el instalador silencioso reinicia Lumen al terminar.
  const handleUpdateNow = useCallback(async () => {
    if (!updateInfo || updateProgress) return;
    setUpdateModalOpen(true);
    try {
      await installUpdateNow(setUpdateProgress);
    } catch (error) {
      setUpdateProgress(null);
      reportError(error);
    }
  }, [updateInfo, updateProgress, reportError]);

  useEffect(() => {
    const onAddText = (event: Event) => {
      const detail = (event as CustomEvent<{ name: string; text: string }>).detail;
      if (detail?.text) {
        setTextOverlay({ name: detail.name, text: detail.text });
        showToast('success', `Texto añadido: ${detail.name}`);
      }
    };
    window.addEventListener('clipforge:add-text', onAddText);
    return () => window.removeEventListener('clipforge:add-text', onAddText);
  }, [showToast]);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    api
      .onExportProgress((progress) => setExportProgress(progress))
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch((error: unknown) => {
        if (!disposed) reportError(error);
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [reportError]);

  // ----- Invariantes de selección y cabezal ----------------------------------

  useEffect(() => {
    if (!project) return;

    // Si el clip seleccionado desapareció (borrado, recurso eliminado…), elegir otro.
    if (!selectedClipId || !findClip(project, selectedClipId)) {
      const fallback =
        project.tracks.find((track) => track.kind === 'video')?.clips[0] ??
        project.tracks.flatMap((track) => track.clips)[0] ??
        null;
      if (fallback) {
        setSelectedClipId(fallback.id);
        setPlayhead(fallback.timeline_start);
        setSeekToken((n) => n + 1);
      } else {
        setSelectedClipId(null);
        setPlayhead(0);
      }
      setIsPlaying(false);
      return;
    }

    // Mantener el cabezal dentro del clip seleccionado tras recortes o reordenados.
    const clip = findClip(project, selectedClipId);
    if (!clip) return;
    const current = playheadRef.current;
    const start = clip.timeline_start;
    const end = clipEnd(clip);
    if (current < start - 1e-6 || current > end + 1e-6) {
      setPlayhead(clamp(current, start, end));
      setSeekToken((n) => n + 1);
    }
  }, [project, selectedClipId]);

  // ----- Adopción de proyectos devueltos por el backend ----------------------

  const adoptProject = useCallback((next: Project, preferClipId?: string | null) => {
    setProject(next);
    setSelectedClipId((current) => {
      const wanted = preferClipId === undefined ? current : preferClipId;
      if (wanted && findClip(next, wanted)) return wanted;
      const fallback =
        next.tracks.find((track) => track.kind === 'video')?.clips[0] ??
        next.tracks.flatMap((track) => track.clips)[0];
      return fallback?.id ?? null;
    });
  }, []);

  // ----- Acciones sobre clips -------------------------------------------------

  const patchClip = useCallback(
    async (clipId: string, patch: ClipPatch): Promise<boolean> => {
      try {
        const next = await api.updateClip(clipId, patch);
        adoptProject(next);
        // Solo los cambios de recorte/velocidad alteran el fotograma que corresponde
        // al cabezal. Subir o bajar el volumen no debe provocar un salto de la
        // reproducción (ni cortar el audio) mientras se ajusta el clip.
        if ('trim_start' in patch || 'trim_end' in patch || 'speed' in patch) {
          setSeekToken((n) => n + 1);
        }
        return true;
      } catch (error) {
        reportError(error);
        return false;
      }
    },
    [adoptProject, reportError],
  );

  const addAssetToTimeline = useCallback(
    async (
      assetId: string,
      trackKind?: TrackKind,
      insertIndex?: number,
      timelineTime?: number,
    ) => {
      if (!project) return;
      const before = new Set(project.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
      try {
        const next = await api.addClipToTimeline(assetId, trackKind, insertIndex, timelineTime);
        let newClipId: string | null = null;
        for (const track of next.tracks) {
          for (const clip of track.clips) {
            if (!before.has(clip.id)) newClipId = clip.id;
          }
        }
        adoptProject(next, newClipId);
        setSeekToken((n) => n + 1);
      } catch (error) {
        reportError(error);
      }
    },
    [project, adoptProject, reportError],
  );

  const removeAsset = useCallback(
    async (assetId: string) => {
      try {
        const next = await api.removeAsset(assetId);
        adoptProject(next);
        setSeekToken((n) => n + 1);
      } catch (error) {
        reportError(error);
      }
    },
    [adoptProject, reportError],
  );

  const moveClip = useCallback(
    async (clipId: string, targetIndex: number, targetKind: TrackKind) => {
      try {
        const next = await api.moveClip(clipId, targetIndex, targetKind);
        adoptProject(next, clipId);
        setSeekToken((n) => n + 1);
      } catch (error) {
        reportError(error);
      }
    },
    [adoptProject, reportError],
  );

  const deleteSelectedClip = useCallback(async () => {
    if (!selectedClipId) return;
    setIsPlaying(false);
    try {
      const next = await api.removeClip(selectedClipId);
      adoptProject(next);
      setSeekToken((n) => n + 1);
    } catch (error) {
      reportError(error);
    }
  }, [selectedClipId, adoptProject, reportError]);

  const duplicateSelectedClip = useCallback(async () => {
    if (!project || !selectedClipId || exporting) return;
    const before = new Set(project.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
    try {
      const next = await api.duplicateClip(selectedClipId);
      let copyId: string | null = null;
      for (const track of next.tracks) {
        for (const clip of track.clips) {
          if (!before.has(clip.id)) copyId = clip.id;
        }
      }
      adoptProject(next, copyId);
      setSeekToken((n) => n + 1);
    } catch (error) {
      reportError(error);
    }
  }, [project, selectedClipId, exporting, adoptProject, reportError]);

  const splitAtPlayhead = useCallback(async () => {
    if (!project) return;
    const time = playheadRef.current;
    const insideSelected =
      selectedClip !== null &&
      time > selectedClip.timeline_start + 1e-6 &&
      time < clipEnd(selectedClip) - 1e-6;
    const target = insideSelected ? selectedClip : findClipAtTime(project, time);
    if (!target) {
      showToast('info', 'Coloca el cabezal dentro de un clip para dividirlo.');
      return;
    }
    setIsPlaying(false);
    try {
      const next = await api.splitClip(target.id, time);
      // El clip original conserva su id y se queda con la primera mitad.
      adoptProject(next, target.id);
      setSeekToken((n) => n + 1);
    } catch (error) {
      reportError(error);
    }
  }, [project, selectedClip, adoptProject, reportError, showToast]);

  // ----- Reproducción y búsqueda ---------------------------------------------

  const selectClip = useCallback(
    (clipId: string, timelineTime?: number) => {
      if (!project) return;
      const clip = findClip(project, clipId);
      if (!clip) return;
      setIsPlaying(false);
      setSelectedClipId(clipId);
      setPlayhead(clamp(timelineTime ?? clip.timeline_start, clip.timeline_start, clipEnd(clip)));
      setSeekToken((n) => n + 1);
    },
    [project],
  );

  const seekTo = useCallback(
    (time: number, clipId?: string) => {
      if (!project) return;
      const bounded = clamp(time, 0, projectDuration(project));
      const target =
        (clipId ? findClip(project, clipId) : null) ?? findClipAtTime(project, bounded);
      if (target) {
        setSelectedClipId(target.id);
        setPlayhead(clamp(bounded, target.timeline_start, clipEnd(target)));
      } else {
        setPlayhead(bounded);
      }
      setSeekToken((n) => n + 1);
    },
    [project],
  );

  const togglePlay = useCallback(() => {
    if (!selectedClip || !selectedAsset) return;
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    const projectNow = projectRef.current;
    // Si el cabezal está al final del clip, continuar con el siguiente clip de la
    // pista (o reiniciar el clip si ya es el último tramo del timeline).
    if (playheadRef.current >= clipEnd(selectedClip) - 0.02) {
      const next = projectNow ? nextClipInTrack(projectNow, selectedClip.id) : null;
      if (next) {
        setSelectedClipId(next.id);
        setPlayhead(next.timeline_start);
      } else {
        setPlayhead(selectedClip.timeline_start);
      }
      setSeekToken((n) => n + 1);
    }
    setIsPlaying(true);
  }, [selectedClip, selectedAsset, isPlaying]);

  /**
   * Fin natural de un clip en la vista previa: si la pista tiene un clip
   * siguiente, se selecciona y se sigue reproduciendo sin pausar hasta agotar
   * la pista (el último tramo de video de la timeline). Si era el último, se
   * detiene la reproducción al final.
   */
  const handleEnded = useCallback(() => {
    const projectNow = projectRef.current;
    const currentId = selectedClipIdRef.current;
    const current = projectNow && currentId ? findClip(projectNow, currentId) : null;
    const next = projectNow && current ? nextClipInTrack(projectNow, current.id) : null;
    if (next) {
      setSelectedClipId(next.id);
      setPlayhead(next.timeline_start);
      setSeekToken((n) => n + 1);
      setIsPlaying(true);
      return;
    }
    setIsPlaying(false);
  }, []);

  const handlePlaybackFailed = useCallback(() => setIsPlaying(false), []);
  const handleTimeUpdate = useCallback((timelineTime: number) => setPlayhead(timelineTime), []);

  // ----- Ajustes de exportación ----------------------------------------------

  const changeAspect = useCallback(
    async (aspect: AspectRatio) => {
      if (!project || project.export.aspect === aspect) return;
      try {
        const next = await api.setAspectRatio(aspect);
        adoptProject(next);
      } catch (error) {
        reportError(error);
      }
    },
    [project, adoptProject, reportError],
  );

  // ----- Exportación ---------------------------------------------------------

  const videoClipCount = useMemo(
    () => project?.tracks.find((track) => track.kind === 'video')?.clips.length ?? 0,
    [project],
  );

  /** Pista a la que pertenece el clip seleccionado (para los ajustes de superposición). */
  const selectedTrackKind = useMemo<TrackKind | null>(() => {
    if (!project || !selectedClipId) return null;
    for (const track of project.tracks) {
      if (track.clips.some((clip) => clip.id === selectedClipId)) return track.kind;
    }
    return null;
  }, [project, selectedClipId]);

  /** Superposiciones activas (pista Superposición) que se dibujan encima en la vista previa. */
  const previewOverlays = useMemo(() => {
    if (!project) return [];
    const result: PreviewOverlay[] = [];
    for (const track of project.tracks) {
      if (track.kind !== 'overlay' || track.muted) continue;
      for (const clip of track.clips) {
        if (clip.muted) continue;
        const asset = project.assets.find((item) => item.id === clip.asset_id);
        if (asset) result.push({ clip, asset });
      }
    }
    return result;
  }, [project]);

  /** Abre la ventana de configuración de exportación (formato, calidad, fps, audio…). */
  const openExportDialog = useCallback(() => {
    if (!project || exporting) return;
    if (status && (!status.ffmpeg_available || !status.ffprobe_available)) {
      showToast(
        'error',
        status.message ?? 'FFmpeg/FFprobe no están disponibles. Instálalos y reinicia Lumen.',
      );
      return;
    }
    if (videoClipCount === 0) {
      showToast('info', 'Añade al menos un clip a la pista de video antes de exportar.');
      return;
    }
    setIsPlaying(false);
    setExportDialogOpen(true);
  }, [project, exporting, status, videoClipCount, showToast]);

  // ----- Importación ---------------------------------------------------------

  const importFiles = useCallback(async () => {
    if (importing || exporting) return;
    let selection: string | string[] | null;
    try {
      selection = await openDialog({
        title: 'Importar video o audio',
        multiple: true,
        filters: [{ name: 'Video o audio', extensions: MEDIA_EXTENSIONS }],
      });
    } catch (error) {
      reportError(error);
      return;
    }
    const paths: string[] = Array.isArray(selection) ? selection : selection ? [selection] : [];
    if (paths.length === 0) return;

    setImporting(true);
    let imported = 0;
    try {
      for (const path of paths) {
        try {
          const result = await api.importMedia(path);
          adoptProject(result.project);
          imported += 1;
          if (result.thumbnail_warning) showToast('info', result.thumbnail_warning);
        } catch (error) {
          reportError(error);
        }
      }
    } finally {
      setImporting(false);
    }
    if (imported > 0) {
      showToast(
        'success',
        imported === 1
          ? 'Archivo importado. Pulsa «+» en la tarjeta para añadirlo al timeline.'
          : `${imported} archivos importados.`,
      );
    }
  }, [importing, exporting, adoptProject, reportError, showToast]);

  // ----- Proyecto: guardar / abrir / nuevo -----------------------------------

  const handleSaveProject = useCallback(async () => {
    if (!project || exporting) return;
    let target: string | null;
    try {
      target = await saveDialog({
        title: 'Guardar proyecto Lumen',
        defaultPath: `${project.name || 'proyecto'}.clipforge`,
        filters: [{ name: 'Proyecto Lumen', extensions: ['clipforge'] }],
      });
    } catch (error) {
      reportError(error);
      return;
    }
    if (!target) return;
    try {
      const savedPath = await api.saveProject(target);
      const entry: SavedProjectMeta = {
        id: project.id,
        name: project.name || 'Proyecto sin título',
        path: savedPath,
        duration: projectDuration(project),
        updatedAt: Date.now(),
        clipCount: project.tracks.reduce((sum, t) => sum + t.clips.length, 0),
      };
      setRecentProjects((prev) => {
        const next = [entry, ...prev.filter((p) => p.path !== savedPath)].slice(0, 30);
        try {
          localStorage.setItem('clipforge_recent_projects', JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
      showToast('success', `Proyecto guardado en ${savedPath}`);
    } catch (error) {
      reportError(error);
    }
  }, [project, exporting, reportError, showToast]);

  const handleOpenProject = useCallback(async () => {
    if (exporting) return;
    let selection: string | string[] | null;
    try {
      selection = await openDialog({
        title: 'Abrir proyecto Lumen',
        multiple: false,
        directory: false,
        filters: [{ name: 'Proyecto Lumen', extensions: ['clipforge'] }],
      });
    } catch (error) {
      reportError(error);
      return;
    }
    const target = Array.isArray(selection) ? selection[0] : selection;
    if (!target) return;
    try {
      const opened = await api.openProject(target);
      setIsPlaying(false);
      setProject(opened);
      setSelectedClipId(null);
      setPlayhead(0);
      setSeekToken((n) => n + 1);
      showToast('success', `Proyecto abierto: ${opened.name}`);
    } catch (error) {
      reportError(error);
    }
  }, [exporting, reportError, showToast]);

  const handleNewProject = useCallback(async () => {
    if (!project || exporting) return;
    const hasWork =
      project.assets.length > 0 || project.tracks.some((track) => track.clips.length > 0);
    if (hasWork) {
      let confirmed = false;
      try {
        confirmed = await ask('Se descartará el proyecto actual sin guardar. ¿Quieres continuar?', {
          title: 'Nuevo proyecto',
          kind: 'warning',
        });
      } catch (error) {
        reportError(error);
        return;
      }
      if (!confirmed) return;
    }
    try {
      const fresh = await api.newProject();
      setIsPlaying(false);
      setProject(fresh);
      setSelectedClipId(null);
      setPlayhead(0);
      setSeekToken((n) => n + 1);
      showToast('info', 'Proyecto nuevo creado.');
    } catch (error) {
      reportError(error);
    }
  }, [project, exporting, reportError, showToast]);

  // ----- Exportación ---------------------------------------------------------

  /** Arranca la exportación con los ajustes ya guardados y abre el overlay de progreso. */
  const startExport = useCallback(
    async (outputPath: string) => {
      const videoClips = project?.tracks.find((track) => track.kind === 'video')?.clips ?? [];
      setIsPlaying(false);
      setCancelling(false);
      setExportProgress({
        stage: 'preparing',
        percent: 0,
        clip_index: 0,
        clip_count: videoClips.length,
        message: 'Preparando exportación…',
      });
      setExporting(true);
      try {
        const result = await api.exportProject(outputPath);
        if (project) {
          const entry: SavedProjectMeta = {
            id: project.id,
            name: project.name || 'Proyecto exportado',
            path: result.output_path,
            duration: result.timeline_duration,
            updatedAt: Date.now(),
            clipCount: project.tracks.reduce((sum, t) => sum + t.clips.length, 0),
          };
          setRecentProjects((prev) => {
            const next = [entry, ...prev.filter((p) => p.path !== entry.path)].slice(0, 30);
            try {
              localStorage.setItem('clipforge_recent_projects', JSON.stringify(next));
            } catch {
              // ignore storage errors
            }
            return next;
          });
        }
        showToast(
          'success',
          `Video exportado (${formatBytes(result.file_size)}, ${result.width}×${result.height}, ${formatTime(result.timeline_duration)} de video en ${result.duration_secs.toFixed(1)} s): ${result.output_path}`,
        );
      } catch (error) {
        const normalized = normalizeError(error);
        if (normalized.code === 'export_cancelled') showToast('info', 'Exportación cancelada.');
        else showToast('error', normalized.message);
      } finally {
        setExporting(false);
        setExportProgress(null);
        setCancelling(false);
      }
    },
    [project, showToast],
  );

  /**
   * Confirmación del diálogo de exportación: guarda los ajustes elegidos en el
   * proyecto, pide la ruta de destino con la extensión del formato y lanza la
   * exportación. Devuelve `false` si el usuario cancela el selector de archivo
   * para mantener el diálogo abierto y poder reintentar.
   */
  const confirmExport = useCallback(
    async (settings: ExportSettings): Promise<boolean> => {
      if (!project || exporting) return false;
      const formatOption =
        OUTPUT_FORMATS.find((option) => option.value === settings.format) ?? OUTPUT_FORMATS[0];
      try {
        const next = await api.updateExportSettings(settings);
        adoptProject(next);
      } catch (error) {
        reportError(error);
        return false;
      }
      let target: string | null;
      try {
        target = await saveDialog({
          title: `Exportar video ${formatOption.label}`,
          defaultPath: `clipforge-${settings.aspect}-${settings.fps}fps.${formatOption.extension}`,
          filters: [{ name: `Video ${formatOption.label}`, extensions: [formatOption.extension] }],
        });
      } catch (error) {
        reportError(error);
        return false;
      }
      if (!target) return false;
      const suffix = `.${formatOption.extension}`;
      const outputPath = target.toLowerCase().endsWith(suffix) ? target : `${target}${suffix}`;
      setExportDialogOpen(false);
      void startExport(outputPath);
      return true;
    },
    [project, exporting, adoptProject, reportError, startExport],
  );

  const cancelExport = useCallback(async () => {
    setCancelling(true);
    try {
      await api.cancelExport();
    } catch (error) {
      setCancelling(false);
      reportError(error);
    }
  }, [reportError]);

  // ----- Atajos de teclado ---------------------------------------------------

  /** F11: alterna la pantalla completa del editor (ventana Tauri nativa). */
  const toggleFullscreen = useCallback(async () => {
    try {
      const win = getCurrentWindow();
      const isFullscreen = await win.isFullscreen();
      await win.setFullscreen(!isFullscreen);
    } catch {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // El entorno no permite cambiar el modo de pantalla completa.
      }
    }
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable),
      );

      if (event.key === 'F11' || event.code === 'F11') {
        event.preventDefault();
        if (!event.repeat) void toggleFullscreen();
        return;
      }

      if (exportDialogOpen) return;
      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === 'e') {
          event.preventDefault();
          openExportDialog();
        } else if (key === 's') {
          event.preventDefault();
          void handleSaveProject();
        } else if (key === 'o') {
          event.preventDefault();
          void handleOpenProject();
        }
        return;
      }
      if (typing || exporting) return;

      if (event.code === 'Space') {
        event.preventDefault();
        togglePlay();
      } else if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        void splitAtPlayhead();
      } else if ((event.key === 'Delete' || event.key === 'Backspace') && selectedClipId) {
        event.preventDefault();
        void deleteSelectedClip();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [
    exporting,
    togglePlay,
    splitAtPlayhead,
    deleteSelectedClip,
    selectedClipId,
    exportDialogOpen,
    openExportDialog,
    handleSaveProject,
    handleOpenProject,
    toggleFullscreen,
  ]);

  // ----- Render --------------------------------------------------------------

  const engineReady = status ? status.ffmpeg_available && status.ffprobe_available : true;

  if (view === 'home') {
    return (
      <HomeScreen
        projects={recentProjects}
        account={account}
        version={appVersion}
        updateInfo={updateInfo}
        updating={Boolean(updateProgress)}
        onUpdateNow={() => void handleUpdateNow()}
        onCreateProject={() => setView('editor')}
        onOpenFile={() => {
          void handleOpenProject().then(() => setView('editor'));
        }}
        onOpenRecent={(path) => {
          void (async () => {
            try {
              const opened = await api.openProject(path);
              setIsPlaying(false);
              setProject(opened);
              setSelectedClipId(null);
              setPlayhead(0);
              setSeekToken((n) => n + 1);
              setView('editor');
              showToast('success', `Proyecto abierto: ${opened.name}`);
            } catch (error) {
              reportError(error);
            }
          })();
        }}
        onDeleteRecent={(path) => {
          setRecentProjects((prev) => {
            const next = prev.filter((p) => p.path !== path);
            try {
              localStorage.setItem('clipforge_recent_projects', JSON.stringify(next));
            } catch {
              // ignore
            }
            return next;
          });
        }}
        onLogin={(nextAccount) => {
          setAccount(nextAccount);
          try {
            localStorage.setItem('clipforge_local_account', JSON.stringify(nextAccount));
          } catch {
            // ignore
          }
        }}
        onLogout={() => {
          setAccount(null);
          try {
            localStorage.removeItem('clipforge_local_account');
          } catch {
            // ignore
          }
        }}
      />
    );
  }

  return (
    <div className="app">
      <TopBar
        project={project}
        busy={exporting}
        accountName={account?.name ?? null}
        onNew={() => void handleNewProject()}
        onOpen={() => void handleOpenProject()}
        onSave={() => void handleSaveProject()}
        onExport={openExportDialog}
        onOpenProjects={() => setView('home')}
      />

      {status && !engineReady && (
        <div className="banner banner-error" role="alert">
          <strong>El motor multimedia no está disponible.</strong>
          <span>
            {status.message ??
              'Instala FFmpeg (incluye FFprobe), reinicia Lumen o define CLIPFORGE_FFMPEG / CLIPFORGE_FFPROBE.'}
          </span>
        </div>
      )}

      {!project ? (
        <div className="loading">
          <div className="spinner" />
          Cargando proyecto…
        </div>
      ) : (
        <main className="workspace">
          <MediaPanel
            assets={project.assets}
            importing={importing}
            busy={exporting}
            selectedClip={selectedClip}
            onImport={() => void importFiles()}
            onAdd={(assetId) => void addAssetToTimeline(assetId)}
            onRemove={(assetId) => void removeAsset(assetId)}
            onPatchClip={patchClip}
          />

          <div className="center-column">
            <Preview
              clip={selectedClip}
              asset={selectedAsset}
              aspect={project.export.aspect}
              playhead={playhead}
              isPlaying={isPlaying}
              seekToken={seekToken}
              totalDuration={totalDuration}
              hasNextClip={hasNextClip}
              textOverlay={textOverlay?.text ?? null}
              overlays={previewOverlays}
              onClearText={() => setTextOverlay(null)}
              onTogglePlay={togglePlay}
              onTimeUpdate={handleTimeUpdate}
              onEnded={handleEnded}
              onPlaybackFailed={handlePlaybackFailed}
              onAspectChange={(aspect) => void changeAspect(aspect)}
              onPatchClip={(clipId, patch) => {
                void patchClip(clipId, patch);
              }}
              canvasEditable={selectedTrackKind === 'video'}
            />
          </div>

          <Timeline
            project={project}
            selectedClipId={selectedClipId}
            playhead={playhead}
            exporting={exporting}
            onSelectClip={selectClip}
            onSeek={seekTo}
            onPatchClip={(clipId, patch) => {
              void patchClip(clipId, patch);
            }}
            onMoveClip={(clipId, index, kind) => void moveClip(clipId, index, kind)}
            onAddAsset={(assetId, trackKind, insertIndex, timelineTime) => {
              void addAssetToTimeline(assetId, trackKind, insertIndex, timelineTime);
            }}
            onSplit={() => void splitAtPlayhead()}
            onDuplicate={() => void duplicateSelectedClip()}
            onDelete={() => void deleteSelectedClip()}
          />

          <PropertiesPanel
            project={project}
            clip={selectedClip}
            asset={selectedAsset}
            trackKind={selectedTrackKind}
            busy={exporting}
            onPatchClip={patchClip}
            onOpenExport={openExportDialog}
          />
        </main>
      )}

      {projectsModalOpen && (
        <ProjectsModal
          projects={recentProjects}
          account={account}
          onClose={() => setProjectsModalOpen(false)}
          onNewProject={() => void handleNewProject()}
          onOpenRecent={(path) => {
            void (async () => {
              try {
                const opened = await api.openProject(path);
                setIsPlaying(false);
                setProject(opened);
                setSelectedClipId(null);
                setPlayhead(0);
                setSeekToken((n) => n + 1);
                showToast('success', `Proyecto abierto: ${opened.name}`);
              } catch (error) {
                reportError(error);
              }
            })();
          }}
          onDeleteRecent={(path) => {
            setRecentProjects((prev) => {
              const next = prev.filter((p) => p.path !== path);
              try {
                localStorage.setItem('clipforge_recent_projects', JSON.stringify(next));
              } catch {
                // ignore
              }
              return next;
            });
          }}
          onLogin={(nextAccount) => {
            setAccount(nextAccount);
            try {
              localStorage.setItem('clipforge_local_account', JSON.stringify(nextAccount));
            } catch {
              // ignore
            }
          }}
          onLogout={() => {
            setAccount(null);
            try {
              localStorage.removeItem('clipforge_local_account');
            } catch {
              // ignore
            }
          }}
        />
      )}

      {exportDialogOpen && project && !exporting && (
        <ExportDialog
          settings={project.export}
          duration={totalDuration}
          onConfirm={confirmExport}
          onClose={() => setExportDialogOpen(false)}
        />
      )}

      {exporting && (
        <ExportOverlay
          progress={exportProgress}
          cancelling={cancelling}
          onCancel={() => void cancelExport()}
        />
      )}

      {updateInfo && updateModalOpen && (
        <UpdateModal
          update={updateInfo}
          progress={updateProgress}
          onUpdateNow={() => void handleUpdateNow()}
          onClose={() => {
            dismissUpdate(updateInfo.latestVersion);
            setUpdateModalOpen(false);
          }}
        />
      )}

      {toast && (
        <div className={`toast toast-${toast.kind}`} role="status" aria-live="polite">
          <span className="toast-dot" />
          <p>{toast.message}</p>
          <button className="icon-btn" onClick={() => setToast(null)} aria-label="Cerrar notificación">
            <IconClose size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
