/** Cliente IPC tipado para los comandos de Tauri. */
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';

import type {
  AspectRatio,
  ClipPatch,
  EngineStatus,
  ExportProgress,
  ExportResult,
  ExportSettingsPatch,
  ImportResult,
  Project,
  TrackKind,
} from './types';

/** Nombre del evento de progreso de exportación (debe coincidir con `EXPORT_PROGRESS_EVENT` en Rust). */
export const EXPORT_PROGRESS_EVENT = 'export://progress';

/** Error normalizado procedente del backend (`{ code, message }`). */
export class ClipForgeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ClipForgeError';
    this.code = code;
  }
}

/** Convierte cualquier rechazo de `invoke` en un `ClipForgeError`. */
export function normalizeError(error: unknown): ClipForgeError {
  if (error instanceof ClipForgeError) return error;
  if (typeof error === 'string') {
    try {
      const parsed: unknown = JSON.parse(error);
      if (parsed && typeof parsed === 'object' && 'message' in parsed) return normalizeError(parsed);
    } catch {
      // El backend devolvió texto plano.
    }
    return new ClipForgeError('unknown', error);
  }
  if (error && typeof error === 'object') {
    const record = error as { code?: unknown; message?: unknown };
    const code = typeof record.code === 'string' ? record.code : 'unknown';
    const message =
      typeof record.message === 'string' ? record.message : 'Error desconocido en la operación.';
    return new ClipForgeError(code, message);
  }
  return new ClipForgeError('unknown', 'Error desconocido en la operación.');
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw normalizeError(error);
  }
}

/** Convierte una ruta local en URL servida por el protocolo `asset` de Tauri. */
export function assetUrl(path: string): string {
  return convertFileSrc(path);
}

export const api = {
  getProject: () => call<Project>('get_project'),

  engineStatus: () => call<EngineStatus>('engine_status'),

  importMedia: (path: string) => call<ImportResult>('import_media', { path }),

  addClipToTimeline: (
    assetId: string,
    trackKind?: TrackKind,
    insertIndex?: number,
    timelineTime?: number,
  ) =>
    call<Project>('add_clip_to_timeline', {
      assetId,
      trackKind: trackKind ?? null,
      insertIndex: insertIndex ?? null,
      timelineTime: timelineTime ?? null,
    }),

  updateClip: (clipId: string, patch: ClipPatch) =>
    call<Project>('update_clip', { clipId, patch }),

  removeClip: (clipId: string) => call<Project>('remove_clip', { clipId }),

  splitClip: (clipId: string, timelineTime: number) =>
    call<Project>('split_clip', { clipId, timelineTime }),

  duplicateClip: (clipId: string) => call<Project>('duplicate_clip', { clipId }),

  moveClip: (clipId: string, targetIndex: number, targetKind?: TrackKind) =>
    call<Project>('move_clip', { clipId, targetIndex, targetKind: targetKind ?? null }),

  removeAsset: (assetId: string) => call<Project>('remove_asset', { assetId }),

  setAspectRatio: (aspect: AspectRatio) => call<Project>('set_aspect_ratio', { aspect }),

  updateExportSettings: (patch: ExportSettingsPatch) =>
    call<Project>('update_export_settings', { patch }),

  exportProject: (outputPath: string) =>
    call<ExportResult>('export_project', { outputPath }),

  cancelExport: () => call<void>('cancel_export'),

  saveProject: (path: string) => call<string>('save_project', { path }),

  openProject: (path: string) => call<Project>('open_project', { path }),

  newProject: () => call<Project>('new_project'),

  /** Abre una URL http(s) en el navegador predeterminado del sistema. */
  openExternalUrl: (url: string) => call<void>('open_external_url', { url }),

  /** Suscribe un handler a los eventos de progreso de exportación. */
  onExportProgress: (handler: (progress: ExportProgress) => void): Promise<UnlistenFn> =>
    listen<ExportProgress>(EXPORT_PROGRESS_EVENT, (event) => handler(event.payload)),
};
