import { IconClose, IconDownload } from './Icons';

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  notes?: string;
  downloadUrl: string;
}

interface UpdateModalProps {
  update: UpdateInfo;
  onClose: () => void;
}

export default function UpdateModal({ update, onClose }: UpdateModalProps) {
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
          <button className="icon-btn" onClick={onClose} aria-label="Cerrar">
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

        <div style={{ display: 'flex', gap: 10, width: '100%', marginTop: 6 }}>
          <button type="button" className="btn btn-secondary" style={{ flex: 1 }} onClick={onClose}>
            Más tarde
          </button>
          <a
            href={update.downloadUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary"
            style={{ flex: 1, textDecoration: 'none' }}
          >
            <IconDownload size={15} />
            Actualizar ahora
          </a>
        </div>
      </div>
    </div>
  );
}
