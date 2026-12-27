import { IconClose, IconDownload } from './Icons';

export type UpdatePhase = 'checking' | 'downloading' | 'installing' | 'restarting';

export interface UpdateProgress {
  phase: UpdatePhase;
  downloaded: number;
  total: number | null;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  notes?: string;
}

interface UpdateModalProps {
  update: UpdateInfo;
  progress?: UpdateProgress | null;
  onClose: () => void;
  onUpdateNow: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function progressStatus(progress: UpdateProgress, version: string): string {
  switch (progress.phase) {
    case 'checking':
      return 'Comprobando la actualización…';
    case 'downloading': {
      if (progress.total && progress.total > 0) {
        const percent = Math.min(100, (progress.downloaded / progress.total) * 100);
        return `Descargando v${version}… ${percent.toFixed(0)} % · ${formatBytes(
          progress.downloaded,
        )} de ${formatBytes(progress.total)}`;
      }
      return `Descargando v${version}… ${formatBytes(progress.downloaded)}`;
    }
    case 'installing':
      return 'Instalando la actualización… La aplicación se reiniciará automáticamente.';
    case 'restarting':
      return 'Reiniciando Lumen Video Editor…';
  }
}

function progressPercent(progress: UpdateProgress): number {
  if (progress.phase === 'checking') return 8;
  if (progress.phase !== 'downloading') return 100;
  if (!progress.total || progress.total <= 0) return 0;
  return Math.min(100, (progress.downloaded / progress.total) * 100);
}

export default function UpdateModal({
  update,
  progress,
  onClose,
  onUpdateNow,
}: UpdateModalProps) {
  const busy = Boolean(progress);
  const actionLabel =
    progress?.phase === 'checking'
      ? 'Preparando…'
      : progress?.phase === 'downloading'
        ? 'Descargando…'
        : progress
          ? 'Instalando…'
          : 'Actualizar ahora';

  return (
    <div
      className="modal-backdrop"
      style={{
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        background: 'rgba(5, 7, 12, 0.76)',
        zIndex: 100,
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Nueva actualización disponible"
    >
      <div
        className="projects-modal"
        style={{
          width: 'min(420px, 100%)',
          textAlign: 'center',
          alignItems: 'center',
          padding: '26px 24px',
        }}
      >
        <div style={{ width: '100%', display: 'flex', justifyContent: 'flex-end' }}>
          <button
            className="icon-btn"
            onClick={onClose}
            aria-label="Cerrar"
            disabled={busy}
            title={busy ? 'La actualización se está instalando' : 'Cerrar'}
          >
            <IconClose size={16} />
          </button>
        </div>

        <h2 style={{ fontSize: 18, fontWeight: 700, marginTop: -8 }}>
          Nueva actualización disponible
        </h2>
        <p className="field-note" style={{ fontSize: 12.5 }}>
          Versión actual: <strong>v{update.currentVersion}</strong> → Nueva versión:{' '}
          <strong style={{ color: 'var(--cyan)' }}>v{update.latestVersion}</strong>
        </p>

        {update.notes && (
          <p
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: 10,
              background: 'var(--panel-2)',
              border: '1px solid var(--border)',
              fontSize: 12,
              color: 'var(--text-soft)',
              textAlign: 'left',
              whiteSpace: 'pre-wrap',
            }}
          >
            {update.notes}
          </p>
        )}

        {progress && (
          <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div
              className="progress-track"
              role="progressbar"
              aria-label="Progreso de la actualización"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={
                progress.phase === 'downloading' && progress.total
                  ? Math.round(progressPercent(progress))
                  : undefined
              }
            >
              <div
                className="progress-fill"
                style={{ width: `${progressPercent(progress)}%` }}
              />
            </div>
            <p className="field-note" style={{ fontSize: 12, textAlign: 'center' }}>
              {progressStatus(progress, update.latestVersion)}
            </p>
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, width: '100%', marginTop: 6 }}>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ flex: 1 }}
            onClick={onClose}
            disabled={busy}
          >
            Más tarde
          </button>
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 1 }}
            onClick={onUpdateNow}
            disabled={busy}
          >
            <IconDownload size={15} />
            {actionLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
