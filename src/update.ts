import { getVersion } from '@tauri-apps/api/app';

import type { UpdateInfo } from './components/UpdateModal';

const RELEASES_LATEST =
  'https://api.github.com/repos/EliezerAlt/lumen-video-editor/releases/latest';
const DISMISSED_KEY = 'lumen_dismissed_update';

/** Compara dos versiones semánticas simples (`1.2.3`): >0 si `a` es mayor que `b`. */
export function compareVersions(a: string, b: string): number {
  const parse = (value: string) =>
    value
      .trim()
      .replace(/^v/i, '')
      .split(/[.\-+]/)
      .map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

interface GitHubRelease {
  tag_name?: string;
  body?: string;
  html_url?: string;
  assets?: Array<{ name?: string; browser_download_url?: string }>;
}

/** Versión instalada de la aplicación (null si no se puede consultar). */
export async function getAppVersion(): Promise<string | null> {
  try {
    return await getVersion();
  } catch {
    return null;
  }
}

/** Recuerda que el usuario pospuso una versión concreta («Actualizar más tarde»). */
export function dismissUpdate(version: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY, version);
  } catch {
    // Sin almacenamiento local: se volverá a avisar en el próximo inicio.
  }
}

/** Indica si el usuario pospuso el aviso modal para esa versión concreta. */
export function isUpdateDismissed(version: string): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === version;
  } catch {
    return false;
  }
}

function clearDismissedUpdate(): void {
  try {
    localStorage.removeItem(DISMISSED_KEY);
  } catch {
    // Sin almacenamiento local: nada que limpiar.
  }
}

/**
 * Consulta la última release publicada en GitHub y devuelve la información de
 * actualización si es más nueva que la versión instalada. Cualquier fallo de
 * red o de la API se ignora: la app debe seguir funcionando sin conexión.
 *
 * Devuelve la actualización aunque el usuario la haya pospuesto: el inicio
 * seguirá ofreciendo el botón «Actualizar ahora» hasta que se instale.
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  try {
    const currentVersion = await getVersion();
    const response = await fetch(RELEASES_LATEST, {
      headers: { Accept: 'application/vnd.github+json' },
      cache: 'no-store',
    });
    if (!response.ok) return null;
    const release = (await response.json()) as GitHubRelease;
    const latestVersion = String(release.tag_name ?? '').replace(/^v/i, '');
    if (!latestVersion || compareVersions(latestVersion, currentVersion) <= 0) {
      // Ya está actualizado: cualquier aviso pospuesto de versiones anteriores sobra.
      clearDismissedUpdate();
      return null;
    }

    const assets = Array.isArray(release.assets) ? release.assets : [];
    const setup =
      assets.find((asset) => /setup\.exe$/i.test(asset.name ?? '')) ??
      assets.find((asset) => /\.exe$/i.test(asset.name ?? '')) ??
      assets.find((asset) => /\.msi$/i.test(asset.name ?? ''));
    const downloadUrl =
      setup?.browser_download_url ??
      release.html_url ??
      'https://github.com/EliezerAlt/lumen-video-editor/releases/latest';

    return {
      currentVersion,
      latestVersion,
      notes: release.body?.trim() || undefined,
      downloadUrl,
    };
  } catch {
    return null;
  }
}
