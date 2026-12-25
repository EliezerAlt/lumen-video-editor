import type { Project } from '../types';
import lumenLogo from '../assets/lumen-logo.jpg';
import { IconDownload, IconFilePlus } from './Icons';

interface TopBarProps {
  project: Project | null;
  busy: boolean;
  accountName?: string | null;
  onNew: () => void;
  onOpen: () => void;
  onSave: () => void;
  onExport: () => void;
  onOpenProjects: () => void;
}

export default function TopBar({
  project,
  busy,
  accountName,
  onNew,
  onExport,
  onOpenProjects,
}: TopBarProps) {
  return (
    <header className="topbar">
      <button
        type="button"
        className="brand"
        onClick={onOpenProjects}
        disabled={busy}
        title="Volver al inicio"
        style={{ border: 'none', background: 'transparent', padding: 0, cursor: 'pointer' }}
      >
        <img
          src={lumenLogo}
          alt="Lumen"
          style={{ width: 32, height: 32, borderRadius: 8, objectFit: 'cover' }}
        />
        <div className="brand-text">
          <strong>Lumen</strong>
          <span>Video Editor</span>
        </div>
      </button>

      <div className="topbar-divider" />

      <div className="project-title" title={project?.name ?? ''}>
        {project ? project.name : 'Cargando…'}
      </div>

      <div className="spacer" />

      <div className="topbar-actions">
        <button className="btn btn-ghost" onClick={onOpenProjects} disabled={busy} title="Proyectos y cuenta">
          {accountName ? `Proyectos · ${accountName}` : 'Proyectos'}
        </button>
        <button className="btn btn-ghost" onClick={onNew} disabled={busy || !project} title="Nuevo proyecto">
          <IconFilePlus />
          Nuevo
        </button>
        <button
          className="btn btn-primary"
          onClick={onExport}
          disabled={busy || !project}
          title="Exportar video (Ctrl+E)"
        >
          <IconDownload />
          Exportar
        </button>
      </div>
    </header>
  );
}
