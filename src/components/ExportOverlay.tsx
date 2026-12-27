import type { ExportProgress } from '../types';

interface ExportOverlayProps {
  progress: ExportProgress | null;
  cancelling: boolean;
  onCancel: () => void;
}

const STAGE_LABELS: Record<ExportProgress['stage'], string> = {
  preparing: 'Preparando',
  rendering: 'Renderizando clips',
  concatenating: 'Uniendo el resultado',
  done: 'Finalizando',
};

export default function ExportOverlay({ progress, cancelling, onCancel }: ExportOverlayProps) {
  const percent = Math.max(0, Math.min(100, progress?.percent ?? 0));
  const stage = STAGE_LABELS[progress?.stage ?? 'preparing'];
  const clipCount = progress?.clip_count ?? 0;

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Exportando video">
      <div className="export-card">
        <div className="export-head">
          <div>
            <h2>Exportando video</h2>
            <p>{stage}</p>
          </div>
          <div className="export-percent">{percent.toFixed(1)}%</div>
        </div>

        <div
          className="progress-track"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(percent)}
        >
          <div className="progress-fill" style={{ width: `${percent}%` }} />
        </div>

        <p className="export-message">{progress?.message ?? 'Iniciando exportación…'}</p>

        <div className="export-foot">
          <span className="muted small">
            {clipCount > 0
              ? `Clip ${Math.min((progress?.clip_index ?? 0) + 1, clipCount)} de ${clipCount}`
              : ''}
          </span>
          <button className="btn btn-danger" onClick={onCancel} disabled={cancelling}>
            {cancelling ? 'Cancelando…' : 'Cancelar exportación'}
          </button>
        </div>
      </div>
    </div>
  );
}
