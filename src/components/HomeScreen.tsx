import { useState } from 'react';
import lumenLogo from '../assets/lumen-logo.jpg';
import type { LocalAccount, SavedProjectMeta } from './ProjectsModal';
import type { UpdateInfo } from './UpdateModal';
import { formatTime } from '../utils';
import { IconDownload, IconPlus, IconTrash } from './Icons';

interface HomeScreenProps {
  projects: SavedProjectMeta[];
  account: LocalAccount | null;
  /** Versión instalada que se muestra en la parte inferior de la barra lateral. */
  version?: string | null;
  /** Actualización pendiente (si existe, se ofrece el botón «Actualizar ahora»). */
  updateInfo?: UpdateInfo | null;
  /** Hay una actualización descargándose/instalándose en este momento. */
  updating?: boolean;
  onUpdateNow?: () => void;
  onCreateProject: () => void;
  onOpenRecent: (path: string) => void;
  onDeleteRecent: (path: string) => void;
  onOpenFile: () => void;
  onLogin: (account: LocalAccount) => void;
  onLogout: () => void;
}

export default function HomeScreen({
  projects,
  account,
  version,
  updateInfo,
  updating,
  onUpdateNow,
  onCreateProject,
  onOpenRecent,
  onDeleteRecent,
  onOpenFile,
  onLogin,
  onLogout,
}: HomeScreenProps) {
  const [query, setQuery] = useState('');
  const [nav, setNav] = useState<'home' | 'templates' | 'library'>('home');
  const [showAuth, setShowAuth] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [nameInput, setNameInput] = useState('');

  const filtered = projects.filter((p) =>
    p.name.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;

  const handleGoogleSignIn = () => {
    if (!googleClientId) {
      setShowAuth(true);
      return;
    }
    const redirectUri = encodeURIComponent(window.location.origin);
    const scope = encodeURIComponent('openid email profile');
    const url = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(
      googleClientId,
    )}&redirect_uri=${redirectUri}&response_type=token&scope=${scope}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleLocalLogin = (e: React.FormEvent) => {
    e.preventDefault();
    const email = emailInput.trim();
    if (!email) return;
    onLogin({
      name: nameInput.trim() || email.split('@')[0] || 'Usuario',
      email,
      userId: String(Math.floor(1000000000 + Math.random() * 9000000000)),
    });
    setShowAuth(false);
    setEmailInput('');
    setNameInput('');
  };

  return (
    <div className="home-screen">
      <aside className="home-sidebar">
        <div className="home-brand">
          <img
            src={lumenLogo}
            alt="Lumen"
            style={{ width: 34, height: 34, borderRadius: 8, objectFit: 'cover' }}
          />
          <strong>Lumen</strong>
        </div>

        <div className="home-account">
          <div className="account-avatar" aria-hidden="true">
            {account ? account.name.slice(0, 2).toUpperCase() : 'CF'}
          </div>
          <div className="account-meta">
            <strong>{account ? account.name : 'Sin sesión'}</strong>
            <span>{account ? `ID: ${account.userId}` : 'Cuenta local / Google'}</span>
          </div>
        </div>

        {account ? (
          <button type="button" className="btn btn-secondary btn-block btn-sm" onClick={onLogout}>
            Cerrar sesión
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-secondary btn-block btn-sm"
            onClick={handleGoogleSignIn}
            title="Configura VITE_GOOGLE_CLIENT_ID en .env para OAuth real"
          >
            Continuar con Google
          </button>
        )}

        <nav className="home-nav" aria-label="Inicio">
          <button
            type="button"
            className={`home-nav-item ${nav === 'home' ? 'active' : ''}`}
            onClick={() => setNav('home')}
          >
            Inicio
          </button>
          <button
            type="button"
            className={`home-nav-item ${nav === 'templates' ? 'active' : ''}`}
            onClick={() => setNav('templates')}
          >
            Plantillas
          </button>
          <button
            type="button"
            className={`home-nav-item ${nav === 'library' ? 'active' : ''}`}
            onClick={() => setNav('library')}
          >
            Biblioteca
          </button>
        </nav>

        <div className="spacer" />
        <button type="button" className="btn btn-ghost btn-block btn-sm" onClick={onOpenFile}>
          Abrir archivo (.clipforge)
        </button>
        {updateInfo && onUpdateNow && (
          <button
            type="button"
            className="btn btn-primary btn-block btn-sm home-update-btn"
            onClick={onUpdateNow}
            disabled={updating}
            title={`Descargar e instalar Lumen Video Editor v${updateInfo.latestVersion} dentro de la app`}
          >
            <IconDownload size={14} />
            {updating ? 'Actualizando…' : 'Actualizar ahora'}
          </button>
        )}
        <div className="home-version" title="Versión instalada de Lumen Video Editor">
          {version ? `Versión ${version}` : 'Versión …'}
        </div>
      </aside>

      <main className="home-main">
        <button type="button" className="home-hero-cta" onClick={onCreateProject}>
          <span className="home-hero-plus">
            <IconPlus size={18} />
          </span>
          <span>Crear proyecto</span>
        </button>

        {showAuth && !account && (
          <form className="auth-inline-form" onSubmit={handleLocalLogin}>
            <h3>Iniciar sesión con Google / Cuenta local</h3>
            <p className="field-note">
              Para activar el OAuth oficial de Google, añade <code>VITE_GOOGLE_CLIENT_ID</code> en
              un archivo <code>.env</code> en la raíz del proyecto. Mientras tanto puedes usar una
              sesión local:
            </p>
            <div className="auth-fields">
              <input
                className="text-input"
                type="text"
                placeholder="Nombre"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
              />
              <input
                className="text-input"
                type="email"
                placeholder="correo@gmail.com"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                required
              />
              <button type="submit" className="btn btn-primary btn-sm">
                Entrar
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowAuth(false)}
              >
                Cerrar
              </button>
            </div>
          </form>
        )}

        <section className="home-projects">
          <div className="projects-toolbar">
            <h2>Proyectos</h2>
            <input
              className="text-input projects-search"
              type="search"
              placeholder="Buscar proyectos..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="projects-grid">
            {filtered.length === 0 ? (
              <div className="empty-panel" style={{ gridColumn: '1 / -1' }}>
                <strong>No hay proyectos guardados aún</strong>
                <span>Pulsa «Crear proyecto» para abrir el editor y empezar a editar.</span>
              </div>
            ) : (
              filtered.map((item) => (
                <article key={item.path} className="project-tile">
                  <button
                    type="button"
                    className="project-tile-open"
                    onClick={() => onOpenRecent(item.path)}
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
        </section>
      </main>
    </div>
  );
}
