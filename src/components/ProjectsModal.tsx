import { useState } from 'react';
import { formatTime } from '../utils';
import { IconClose, IconPlus, IconTrash } from './Icons';

export interface SavedProjectMeta {
  id: string;
  name: string;
  path: string;
  duration: number;
  updatedAt: number;
  clipCount: number;
}

export interface LocalAccount {
  name: string;
  email: string;
  userId: string;
}

interface ProjectsModalProps {
  projects: SavedProjectMeta[];
  account: LocalAccount | null;
  onClose: () => void;
  onNewProject: () => void;
  onOpenRecent: (path: string) => void;
  onDeleteRecent: (path: string) => void;
  onLogin: (account: LocalAccount) => void;
  onLogout: () => void;
}

export default function ProjectsModal({
  projects,
  account,
  onClose,
  onNewProject,
  onOpenRecent,
  onDeleteRecent,
  onLogin,
  onLogout,
}: ProjectsModalProps) {
  const [query, setQuery] = useState('');
  const [authMode, setAuthMode] = useState<'none' | 'login' | 'signup'>('none');
  const [nameInput, setNameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');

  const filtered = projects.filter((p) =>
    p.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const submitAuth = (e: React.FormEvent) => {
    e.preventDefault();
    const email = emailInput.trim();
    const name = nameInput.trim() || email.split('@')[0] || 'Usuario';
    if (!email) return;
    onLogin({
      name,
      email,
      userId: String(Math.floor(1000000000 + Math.random() * 9000000000)),
    });
    setAuthMode('none');
    setNameInput('');
    setEmailInput('');
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Proyectos y cuenta">
      <div className="projects-modal">
        <header className="projects-modal-head">
          <div className="account-card">
            <div className="account-avatar" aria-hidden="true">
              {account ? account.name.slice(0, 2).toUpperCase() : 'CF'}
            </div>
            <div className="account-meta">
              <strong>{account ? account.name : 'Invitado (local)'}</strong>
              <span>{account ? `ID: ${account.userId}` : 'Sin sesión iniciada'}</span>
            </div>
            {account ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onLogout}>
                Cerrar sesión
              </button>
            ) : (
              <div className="account-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setAuthMode(authMode === 'login' ? 'none' : 'login')}
                >
                  Iniciar sesión
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setAuthMode(authMode === 'signup' ? 'none' : 'signup')}
                >
                  Crear cuenta
                </button>
              </div>
            )}
          </div>

          <button className="icon-btn" onClick={onClose} aria-label="Cerrar">
            <IconClose size={16} />
          </button>
        </header>

        {authMode !== 'none' && !account && (
          <form className="auth-inline-form" onSubmit={submitAuth}>
            <h3>{authMode === 'signup' ? 'Crear cuenta local' : 'Iniciar sesión local'}</h3>
            <p className="field-note">
              Perfil guardado localmente en este equipo (sin servidor externo todavía).
            </p>
            <div className="auth-fields">
              {authMode === 'signup' && (
                <input
                  className="text-input"
                  type="text"
                  placeholder="Nombre de usuario"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                />
              )}
              <input
                className="text-input"
                type="email"
                placeholder="correo@ejemplo.com"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                required
              />
              <button type="submit" className="btn btn-primary btn-sm">
                {authMode === 'signup' ? 'Registrarse' : 'Entrar'}
              </button>
            </div>
          </form>
        )}

        <div className="projects-toolbar">
          <h2>Proyectos</h2>
          <input
            className="text-input projects-search"
            type="search"
            placeholder="Buscar proyectos..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              onNewProject();
              onClose();
            }}
          >
            <IconPlus size={14} />
            Nuevo proyecto
          </button>
        </div>

        <div className="projects-grid">
          {filtered.length === 0 ? (
            <div className="empty-panel" style={{ gridColumn: '1 / -1' }}>
              <strong>No hay proyectos guardados aún</strong>
              <span>
                Guarda tu proyecto con Ctrl+S para que aparezca aquí como acceso rápido.
              </span>
            </div>
          ) : (
            filtered.map((item) => (
              <article key={item.path} className="project-tile">
                <button
                  type="button"
                  className="project-tile-open"
                  onClick={() => {
                    onOpenRecent(item.path);
                    onClose();
                  }}
                >
                  <div className="project-tile-thumb">
                    <span className="project-tile-badge">
                      {item.clipCount} {item.clipCount === 1 ? 'clip' : 'clips'}
                    </span>
                  </div>
                  <div className="project-tile-info">
                    <strong title={item.path}>{item.name}</strong>
                    <span>{formatTime(item.duration)}</span>
                  </div>
                </button>
                <button
                  type="button"
                  className="icon-btn danger project-tile-del"
                  aria-label={`Quitar ${item.name} de recientes`}
                  onClick={() => onDeleteRecent(item.path)}
                >
                  <IconTrash size={13} />
                </button>
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
