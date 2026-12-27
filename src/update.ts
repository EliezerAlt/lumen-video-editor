import { getVersion } from '@tauri-apps/api/app';
import { relaunch } from '@tauri-apps/plugin-process';
import { check } from '@tauri-apps/plugin-updater';

import type { UpdateInfo, UpdateProgress } from './components/UpdateModal';

const DISMISSED_KEY = 'lumen_dismissed_update';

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
 * Consulta el manifiesto `latest.json` configurado para el actualizador y devuelve
 * la información de actualización si hay una versión más nueva que la instalada.
 * Cualquier fallo de red o del manifiesto se ignora: la app debe seguir funcionando
 * sin conexión.
 *
 * Devuelve la actualización aunque el usuario la haya pospuesto: el inicio seguirá
 * ofreciendo el botón «Actualizar ahora» hasta que se instale.
 */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  try {
    const update = await check();
    if (!update) {
      // Ya está actualizado: cualquier aviso pospuesto de versiones anteriores sobra.
      clearDismissedUpdate();
      return null;
    }
    const info: UpdateInfo = {
      currentVersion: update.currentVersion,
      latestVersion: update.version.replace(/^v/i, ''),
      notes: update.body?.trim() || undefined,
    };
    // `check()` reserva un recurso en Rust; si no se va a instalar hay que liberarlo.
    await update.close();
    return info;
  } catch {
    return null;
  }
}

/**
 * Descarga la actualización firmada y la instala dentro de la app, sin que el
 * usuario tenga que abrir ni ejecutar ningún instalador.
 *
 * En Windows el plugin ejecuta el instalador en silencio y el propio instalador
 * reinicia Lumen al terminar; el proceso actual se cierra en ese momento, por lo
 * que la promesa no llega a resolverse. En macOS/Linux se relanza la app aquí.
 */
export async function installUpdateNow(
  onProgress: (progress: UpdateProgress) => void,
): Promise<void> {
  onProgress({ phase: 'checking', downloaded: 0, total: null });
  const update = await check();
  if (!update) {
    throw new Error(
      'No se encontró una actualización disponible. Inténtalo de nuevo en unos minutos.',
    );
  }

  let downloaded = 0;
  let total: number | null = null;
  try {
    await update.downloadAndInstall((event) => {
      if (event.event === 'Started') {
        total = event.data.contentLength ?? null;
        downloaded = 0;
        onProgress({ phase: 'downloading', downloaded, total });
      } else if (event.event === 'Progress') {
        downloaded += event.data.chunkLength;
        onProgress({ phase: 'downloading', downloaded, total });
      } else if (event.event === 'Finished') {
        onProgress({ phase: 'installing', downloaded: total ?? downloaded, total });
      }
    });
  } catch (error) {
    // Si la descarga o la instalación fallan, liberamos el recurso del actualizador.
    await update.close().catch(() => undefined);
    throw error;
  }

  // En Windows el proceso ya se habrá cerrado dentro de `downloadAndInstall`.
  onProgress({ phase: 'restarting', downloaded: total ?? downloaded, total });
  await relaunch();
}
