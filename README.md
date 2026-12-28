# Lumen Video Editor

> **Software propietario — Todos los derechos reservados.** Este repositorio no es de código abierto. Su código fuente, recursos e instaladores son propiedad exclusiva de EliezerAlt; su copia, modificación, redistribución o uso comercial están prohibidos sin autorización previa por escrito (ver [`LICENSE`](LICENSE)).

## Descargar

Instaladores para Windows x64 en **[Releases v1.0.6](https://github.com/EliezerAlt/lumen-video-editor/releases/tag/v1.0.6)**:

- `Lumen.Video.Editor_1.0.6_x64-setup.exe` (recomendado, NSIS)
- `Lumen.Video.Editor_1.0.6_x64_en-US.msi` (MSI)

Ambos incluyen FFmpeg y FFprobe; no hace falta instalarlos aparte. El instalador no está firmado: si SmartScreen avisa, elige «Más información» > «Ejecutar de todas formas».

**Actualizaciones dentro de la app (desde v1.0.6):** la app consulta el manifiesto `latest.json` de la última release de GitHub en cada inicio. Si hay una versión más nueva muestra el aviso con las notas; al pulsar «Actualizar ahora» descarga el instalador firmado, muestra el progreso y lo instala en silencio dentro de la propia app, que se reinicia sola con la nueva versión (no hay que abrir el navegador ni ejecutar otro `.exe`). Si se elige «Más tarde», el botón «Actualizar ahora» queda visible en la pantalla de inicio, encima de la versión instalada, hasta que se instale la nueva versión. Si no hay conexión, la comprobación falla en silencio. Las actualizaciones se verifican con la clave pública del actualizador (minisign), así que solo se instala un paquete firmado con la clave privada del proyecto.

> **Nota:** las versiones 1.0.5 y anteriores no incluyen el actualizador integrado, por lo que para pasar a la 1.0.6 hay que instalar ese instalador una última vez. A partir de la 1.0.6 las siguientes versiones se actualizan desde la propia app.

**Novedades 1.0.6:** actualizador integrado con botón «Actualizar ahora» que descarga, instala y reinicia la app automáticamente (progreso de descarga e instalación en el aviso de actualización), sin abrir el navegador ni pedir otro instalador manual. Los instaladores se firman con la clave del actualizador y cada release publica `latest.json` con el paquete NSIS y su firma. La vista previa ya no se detiene al terminar un clip: al acabar el clip seleccionado continúa automáticamente con el siguiente de la misma pista y ambos se reproducen completos, sin saltos ni cortes (se mantiene un único reproductor y el mismo grafo de audio entre clips, y al llegar al final del tramo el siguiente arranca justo donde termina el anterior) hasta el último tramo de video de la timeline, donde se detiene. La pestaña **Modificador de voz** del panel Audio deja de ser un marcador: incluye 8 efectos funcionales (Grave, Aguda, Teléfono, Radio, Eco, Cueva, Coro y Robot) que se escuchan en la vista previa con Web Audio y se aplican en la exportación con filtros FFmpeg (`bass`/`treble`, `highpass`/`lowpass`, `asoftclip`/`acompressor`, `aecho`, `chorus`, `tremolo`), combinables con el volumen y los fundidos.

**Novedades 1.0.5:** la vista previa vuelve a reproducir el audio del clip (el grafo de Web Audio carga el recurso con `crossOrigin="anonymous"`, compatible con el protocolo `asset` de Tauri), el deslizador de volumen aplica de verdad la ganancia de −20 a +20 dB, ajustar el volumen ya no provoca un salto en la reproducción, la etiqueta del panel muestra solo «Volumen» y se eliminó el recuadro flotante «Arrastra un video aquí para superponerlo (PiP)» (la pista *Superposición* vuelve a mostrarse en su sitio de la timeline; el choque de clases CSS con el modal de exportación está corregido).

Editor de video ligero de escritorio estilo CapCut: importa clips, recorta, divide, duplica, reordena, cambia velocidad y volumen (−20 a +20 dB), aplica efectos de voz, rotación, espejo, color y fundidos, superpone videos (picture-in-picture) sobre el video principal, mezcla la pista de audio del timeline con el audio de los clips, y exporta con un diálogo de opciones (MP4/MOV/MKV, H.264/H.265, 6 relaciones de aspecto, fps, calidad CRF, preset, bitrate de audio, mezcla de pista y sin audio) con progreso real y cancelación.

- **Frontend:** React 19 + TypeScript + Vite (tema oscuro propio, sin librería de UI).
- **Escritorio:** Tauri v2.
- **Backend:** Rust (edition 2021) con FFmpeg/FFprobe por CLI asíncrona (`tokio::process`) detrás del trait `VideoEngine`.

---

## Árbol de archivos

```text
CapCup pro/
├── .gitignore
├── index.html
├── package.json
├── package-lock.json
├── README.md
├── tsconfig.json
├── vite.config.ts
├── scripts/
│   └── make-icons.mjs              # Genera iconos PNG/ICO/ICNS sin dependencias (node scripts/make-icons.mjs)
├── src/                            # Frontend React/TypeScript
│   ├── main.tsx                    # Punto de entrada
│   ├── App.tsx                     # Estado de UI, IPC, atajos, toasts, flujo de exportación
│   ├── api.ts                      # Cliente IPC tipado (invoke, eventos, errores, assetUrl)
│   ├── types.ts                    # Espejo TypeScript de los modelos Rust
│   ├── update.ts                   # Actualizador integrado (check, descarga, instalación y reinicio)
│   ├── voiceEffects.ts             # Catálogo de efectos de voz y grafo Web Audio de la vista previa
│   ├── utils.ts                    # Tiempo, duración de clips, formato, redondeo
│   ├── styles.css                  # Tema oscuro completo
│   ├── vite-env.d.ts
│   └── components/
│       ├── TopBar.tsx              # Marca, Nuevo/Abrir/Guardar/Exportar (sin indicador de motor)
│       ├── MediaPanel.tsx          # Biblioteca de medios, importar, añadir, quitar
│       ├── Preview.tsx             # Reproductor continuo de la timeline + selector rápido 16:9 / 9:16
│       ├── Timeline.tsx            # Pistas video/audio, cabezal, recorte por asas, drag & drop, zoom
│       ├── PropertiesPanel.tsx     # Clip, recorte, velocidad, transformar, color, fundidos, audio, modificador de voz y resumen de exportación
│       ├── ExportDialog.tsx        # Diálogo de configuración de exportación (formato, aspecto, códec, fps, calidad, audio)
│       ├── ExportOverlay.tsx       # Diálogo modal de progreso de exportación con cancelar
│       ├── UpdateModal.tsx         # Aviso de nueva versión con progreso y botón «Actualizar ahora»
│       └── Icons.tsx               # Iconos SVG inline
└── src-tauri/                      # Backend Tauri/Rust
    ├── Cargo.toml
    ├── build.rs
    ├── tauri.conf.json
    ├── capabilities/
    │   └── default.json            # Permisos: core:default + dialog + updater + process
    ├── icons/
    │   ├── 32x32.png
    │   ├── 128x128.png
    │   ├── 128x128@2x.png
    │   ├── icon.png
    │   ├── icon.ico
    │   └── icon.icns
    └── src/
        ├── main.rs                 # Binario de escritorio → clipforge_lib::run()
        ├── lib.rs                  # Builder de Tauri, estado y registro de los comandos
        ├── error.rs                # AppError tipado → { code, message }
        ├── models/
        │   ├── mod.rs
        │   └── project.rs          # Project, Track, Clip, MediaAsset, ExportSettings, patches + tests
        ├── engine/
        │   ├── mod.rs              # trait VideoEngine, ExportRequest/Progress/Result, EngineStatus
        │   └── ffmpeg.rs           # FfmpegEngine (ffprobe, miniaturas, render + concat, progreso) + tests
        ├── state/
        │   └── mod.rs              # AppState: proyecto con RwLock, control de exportación, motor
        └── commands/
            ├── mod.rs
            ├── media.rs            # Importación, timeline, ajustes, exportación/cancelación
            ├── project.rs          # Guardar / abrir / nuevo proyecto (.clipforge)
            └── system.rs           # Abrir URLs externas en el navegador del sistema
```

---

## Requisitos

| Herramienta | Versión / notas |
|---|---|
| **Node.js** | 20 o superior (probado con Node 26 y npm 11). |
| **Rust** | Toolchain estable ≥ 1.77.2 (`rustup`). En Windows, instalar además **Visual Studio Build Tools** con el componente *Desktop development with C++* y Windows SDK. |
| **Tauri CLI** | Se instala con `npm install` (`@tauri-apps/cli` está en `devDependencies`). |
| **FFmpeg + FFprobe** | Deben estar en el `PATH`, o indicar su ruta con las variables de entorno `CLIPFORGE_FFMPEG` y `CLIPFORGE_FFPROBE`. Se recomienda FFmpeg 6 o superior con `libx264` y `aac`. |
| **WebView2** | Windows 10/11 (normalmente ya instalado). |

### Verificar / instalar FFmpeg

```powershell
ffmpeg -version
ffprobe -version
```

- **Windows:** `winget install Gyan.FFmpeg` (o descargar de <https://ffmpeg.org/download.html>).
- **macOS:** `brew install ffmpeg`.
- **Linux:** `sudo apt install ffmpeg` (Debian/Ubuntu) o el paquete equivalente.

Si FFmpeg no está en el `PATH`, define las variables antes de lanzar la app:

```powershell
$env:CLIPFORGE_FFMPEG  = "C:\ffmpeg\bin\ffmpeg.exe"
$env:CLIPFORGE_FFPROBE = "C:\ffmpeg\bin\ffprobe.exe"
npm run tauri dev
```

La barra superior ya no muestra ningún indicador de FFmpeg: si el motor no está disponible aparece un aviso claro bajo la barra y las operaciones devuelven el error `ffmpeg_not_installed`.

---

## Puesta en marcha

```powershell
npm install            # dependencias del frontend y la CLI de Tauri
npm run tauri dev      # desarrollo: Vite en :1420 + ventana Tauri con recarga en caliente
npm run tauri build    # build de producción + instaladores (MSI/NSIS, .app/.dmg, .deb/.AppImage…)
```

Comandos auxiliares:

```powershell
npm run build          # tsc --noEmit && vite build  → genera dist/
npm run tauri icon ruta/a/icono.png   # regenerar iconos con la CLI oficial (opcional)
node scripts/make-icons.mjs           # regenerar los iconos incluidos (PNG, ICO, ICNS)
cd src-tauri; cargo test              # tests unitarios de modelos y filtros de FFmpeg
cd src-tauri; cargo clippy --all-targets
```

> `tauri.conf.json` usa `beforeDevCommand: "npm run dev"` y `beforeBuildCommand: "npm run build"`, por lo que `dist/` debe poder generarse antes de compilar Rust.

---

## Cómo se usa

1. **Importar:** pulsa *Importar video o audio* (MP4, MOV, MKV, M4V, WEBM; MP3, WAV, M4A, AAC, FLAC, OGG). FFprobe extrae duración, resolución, fps y códecs; para videos se genera una miniatura JPEG en la caché de la app.
2. **Añadir al timeline:** botón **+** de cada tarjeta o **arrastra la tarjeta desde Medios hasta la pista** deseada (los videos van a *Video* o a *Superposición*; los audios a *Audio*). Al soltar en una pista se inserta en la posición/tiempo más cercanos al punto de soltado. La timeline ocupa toda la franja inferior de la ventana.
3. **Editar:**
   - Clic en un clip para seleccionarlo; clic en el fondo/regla del timeline para mover el cabezal (también se puede arrastrar).
   - **Recortar:** arrastra las asas del clip seleccionado o usa los sliders *Inicio* / *Fin* del panel de propiedades.
   - **Reordenar:** arrastra un clip y suéltalo antes de otro o al final de la pista.
   - **Dividir:** botón *Dividir* o tecla `S` (corta en el cabezal; mínimo 0,05 s desde los bordes).
   - **Eliminar:** botón *Eliminar* o teclas `Supr` / `Backspace`.
   - **Velocidad** (0,25×–4× con botones rápidos; deslizador y modelo hasta 10×) y **volumen** (−20 a +20 dB en el deslizador, con valor en dB, botón 0 dB y silencio; la vista previa aplica la ganancia real con Web Audio y la exportación con el filtro `volume`).
   - **Duplicar:** botón *Duplicar* del panel (copia justo detrás con todos sus ajustes y efectos).
   - **Transformar:** girar 90° a izquierda/derecha (rotación 0/90/180/270), espejo horizontal y vertical.
   - **Color:** brillo (−100…+100), contraste (0–200 %) y saturación (0–300 %), con restablecer.
   - **Fundidos:** de entrada y de salida a negro (también en el audio del clip); se reajustan solos al recortar, acelerar o dividir.
   - **Superposición (PiP):** arrastra un video a la pista *Superposición* (o muévelo allí). En el panel de propiedades ajusta su inicio en el timeline, posición X/Y (0–100 % del cuadro), tamaño (5–100 % del ancho) y presets de esquina/centro. La vista previa lo dibuja sobre el video y la exportación lo compone con el filtro `overlay` de FFmpeg.
4. **Formato:** el selector rápido **16:9 / 9:16** del reproductor cambia la vista previa y la relación de salida (y muestra la relación activa si es otra); las 6 relaciones (16:9, 9:16, 1:1, 4:5, 4:3 y 3:4) se eligen en la ventana de exportación.
5. **Exportar:** pulsa *Exportar* (`Ctrl+E`): se abre la ventana **Exportar video** con formato (MP4/MOV/MKV), relación de aspecto y resolución, códec (H.264/H.265), fps (24/25/30/50/60), calidad CRF (18/23/28 o deslizador 14–35), preset de codificación, audio AAC con bitrate (96–320 kbps) o sin audio. Al confirmar se elige el archivo de destino (con la extensión del formato) y se muestra el progreso real; puedes cancelar en cualquier momento.
6. **Proyecto:** *Guardar* (`Ctrl+S`) escribe un `.clipforge` (JSON legible); *Abrir* (`Ctrl+O`) lo carga y valida; *Nuevo* crea un proyecto vacío.

Atajos: `Espacio` reproducir/pausar · `S` dividir · `Supr` eliminar · `Ctrl+S` guardar · `Ctrl+O` abrir · `Ctrl+E` exportar.

---

## Arquitectura

### Capas del backend

```text
commands/ (IPC Tauri)  →  state/ (AppState)  →  models/ (dominio)   +   engine/ (trait VideoEngine) → ffmpeg.rs
```

- **`models::Project`**: documento raíz serializable a JSON (`schema_version`, `assets`, `tracks`, `export`). Los clips viven en secuencia dentro de su pista y su `timeline_start` es **derivado** (`Track::recompute`), de modo que reordenar, recortar, dividir o cambiar la velocidad nunca deja huecos. La duración de un clip en el timeline es `(trim_end - trim_start) / speed`.
- **`state::AppState`**: `RwLock<Project>` (mutaciones transaccionales sobre una copia que solo se confirma si tienen éxito), `Mutex` con el flag de cancelación de exportación y `Arc<dyn VideoEngine>`.
- **`engine::VideoEngine`**: trait `async` y compatible con `dyn` (`async_trait`) con `status`, `probe`, `generate_thumbnail` y `export`. La única implementación actual es `FfmpegEngine` (CLI de FFmpeg/FFprobe con `tokio::process::Command`, `kill_on_drop`, sin ventana de consola en Windows). Para migrar a `ffmpeg-next` o `wgpu` basta con crear otra implementación e inyectarla en `AppState::new` desde `lib.rs`.
- **Errores:** `AppError` se serializa como `{ code, message }`; códigos: `ffmpeg_not_installed`, `ffmpeg_failed`, `invalid_metadata`, `file_not_found`, `unsupported_format`, `not_found`, `invalid_project`, `export_in_progress`, `export_cancelled`, `io_error`, `json_error`, `internal_error`.

### Comandos IPC (17)

| Comando | Args (JS) | Devuelve |
|---|---|---|
| `get_project` | — | `Project` |
| `engine_status` | — | `EngineStatus` |
| `import_media` | `{ path }` | `{ asset, project, thumbnail_warning }` |
| `add_clip_to_timeline` | `{ assetId, trackKind?, insertIndex?, timelineTime? }` | `Project` |
| `update_clip` | `{ clipId, patch }` (`trim_start`, `trim_end`, `speed`, `volume`, `muted`, `voice_effect`, `name`, `rotation`, `flip_h`, `flip_v`, `brightness`, `contrast`, `saturation`, `fade_in`, `fade_out`, `overlay_start`, `overlay_x`, `overlay_y`, `overlay_scale`) | `Project` |
| `remove_clip` | `{ clipId }` | `Project` |
| `split_clip` | `{ clipId, timelineTime }` | `Project` |
| `duplicate_clip` | `{ clipId }` | `Project` |
| `move_clip` | `{ clipId, targetIndex, targetKind? }` | `Project` |
| `remove_asset` | `{ assetId }` | `Project` |
| `set_aspect_ratio` | `{ aspect }` (`landscape` / `portrait` / `square` / `feed` / `classic` / `tall`) | `Project` |
| `update_export_settings` | `{ patch }` (`aspect`, `fps`, `crf`, `preset`, `format`, `codec`, `audio_bitrate`, `include_audio`, `mix_timeline_audio`) | `Project` |
| `export_project` | `{ outputPath }` | `ExportResult` (y eventos `export://progress`) |
| `cancel_export` | — | `null` |
| `save_project` | `{ path }` | ruta final escrita |
| `open_project` | `{ path }` | `Project` |
| `new_project` | — | `Project` |

Tauri convierte los argumentos camelCase del frontend a los parámetros snake_case de Rust; los campos de `patch` y el JSON del proyecto usan snake_case.

### Pipeline de exportación

1. Se valida el proyecto y que existan los archivos de la pista de video.
2. Se crea un directorio temporal `clipforge-export-<uuid>` (se borra siempre al terminar o cancelar).
3. **Render por clip** (un proceso FFmpeg por clip, salida intermedia MP4 normalizada):
   - Entrada: `-ss <trim_start> -t <trim_end - trim_start> -i <archivo>`.
   - Video: `setpts=(PTS-STARTPTS)/speed`, rotación (`transpose`) y espejos (`hflip`/`vflip`), `fps=<fps>`, `scale=W:H:force_original_aspect_ratio=decrease:flags=lanczos`, `pad=W:H:(ow-iw)/2:(oh-ih)/2:color=black`, `setsar=1`; si hay ajustes de color, `eq=brightness=…:contrast=…:saturation=…`; fundidos `fade=t=in/out:st=…:d=…`; `format=yuv420p`.
   - Audio: `aresample=48000, asetpts=PTS-STARTPTS`, cadena de `atempo` (factores 0,5–2,0 encadenados, conserva el tono), filtros del modificador de voz (`bass`/`treble`, `highpass`/`lowpass`, `asoftclip`/`acompressor`, `aecho`, `chorus`, `tremolo`), `volume`, fundidos `afade`; con efecto de voz se recorta la cola con `atrim=duration=…,asetpts=PTS-STARTPTS` para no desfasar el timeline. Si el video no tiene audio se sintetiza silencio con `anullsrc` + `atrim`; si la exportación es **sin audio**, los segmentos son solo video.
   - Mezcla de pista: con `mix_timeline_audio` activo, los clips de la pista *Audio* (y el audio de las superposiciones) se procesan con `adelay` según su posición y se suman al audio de los videos con `amix` (`normalize=0`, duración del video) en la concatenación final, conservando el video por copia (`-c:v copy`).
   - Superposiciones: cada clip de la pista *Superposición* se renderiza aparte escalado a `overlay_scale` % del ancho (sin relleno), y la composición final encadena filtros `overlay` en la posición `overlay_x`/`overlay_y` con `setpts=PTS+inicio/TB`, codificando video y audio en una sola pasada.
   - Salida: `libx264` (H.264) o `libx265` (H.265, con `-tag:v hvc1`), `-preset <preset> -crf <crf> -pix_fmt yuv420p`; AAC `-b:a <bitrate>k -ar 48000 -ac 2`.
   - Progreso: `-progress pipe:1` → se lee `out_time_us` y se mapea al tramo **0–92 %**.
4. **Concatenación** con el demuxer `concat` y `-c copy` en el contenedor elegido (`-f mp4`, `-f mov` o `-f matroska`); MP4/MOV llevan `-movflags +faststart` (**92–100 %** del progreso).
5. Se emite `export://progress` con `{ stage, percent, clip_index, clip_count, message }` en cada actualización (`preparing`, `rendering`, `concatenating`, `done`).
6. La cancelación activa un `AtomicBool`; el motor mata el proceso FFmpeg en curso, limpia los temporales y devuelve `export_cancelled`.

Relaciones de aspecto: `landscape` 1920×1080 · `portrait` 1080×1920 · `square` 1080×1080 · `feed` 1080×1350 · `classic` 1440×1080 · `tall` 1080×1440. Ajustes por defecto: MP4, H.264, `landscape`, 30 fps, CRF 23, preset `veryfast`, audio AAC 192 kbps incluido. Límites validados: fps 1–120, CRF 0–51, presets de `X264_PRESETS`, bitrates de audio {96, 128, 192, 256, 320}.

### Persistencia (`.clipforge`)

Es el JSON de `Project` con `serde_json::to_string_pretty`. Al abrir se comprueba `schema_version`, se recalcula el timeline a partir del orden de los clips y se validan todas las invariantes (referencias a recursos, duración mínima, rangos de velocidad/volumen, ajustes de exportación). Los archivos originales nunca se modifican ni se copian; las miniaturas van a la caché de la app (`app_cache_dir()/thumbnails`) y se sirven al webview con el protocolo `asset` (`convertFileSrc`).

---

## Estado de verificación

- ✅ **Frontend:** `npm run build` (`tsc --noEmit` con `strict`, `noUnusedLocals`, `noUnusedParameters` + `vite build`) pasa sin errores y genera `dist/`.
- ✅ **Backend Rust:** `cargo check` sin errores; `cargo test` → **33/33 tests superados** (modelos de timeline, división, duplicado, fundidos, compatibilidad con JSON heredado, volumen ±20 dB, efectos de voz y filtros generados, pista de superposición, inserción por índice, validación de ajustes y filtros de video/audio y cadenas `atempo`), incluidas exportaciones reales MP4, con mezcla de pista de audio y con **superposición PiP + volumen a +20 dB**. Probado en Windows con Rust 1.101, Visual Studio Build Tools 2022 y FFmpeg 9.1 (build de Gyan).
- ✅ **Configuración:** `tauri info` reconoce el proyecto (Tauri 2.13, plugin dialog 2.9, React + Vite, `frontendDist: ../dist`); la feature `protocol-asset` de Tauri está activada en `Cargo.toml` para servir miniaturas y videos al webview.
- ✅ **Prueba real de la interfaz (WebView2 vía CDP):** con dos videos generados con FFmpeg (`1280×720` con audio y `480×640` sin audio) se importaron, añadieron al timeline y editaron desde la UI real: girar 90°, espejo H, brillo/contraste/saturación, fundido de salida, recorte, velocidad 2×, volumen/silencio, dividir con clic real, duplicar y eliminar; el diálogo de exportación mostró las 3/6/2/5/4/9/5 opciones y actualizó el resumen en vivo; Escape cerró sin tocar el proyecto. Sin errores de consola.
- ✅ **Prueba real de audio y volumen (v1.0.5, WebView2 vía CDP):** con un video de prueba con audio se comprobó que el grafo Web Audio queda `running`, la señal de audio tiene pico no nulo, el deslizador de volumen guarda el valor en el proyecto y aplica la ganancia real (`-6 dB → 0.5×`, `+12 dB → 3.98×`, `0 dB → 1×`), y que la pista *Superposición* está dentro de la timeline sin el recuadro flotante «Arrastra un video aquí para superponerlo (PiP)».
- ✅ **Prueba real de reproducción continua (v1.0.6, WebView2 vía CDP):** con dos clips completos de 5 s del mismo video la vista previa reproduce el primero de 0,00 a 4,99 s y el segundo de 0,01 a 5,00 s sin pausarse en el corte, el cabezal llega a `00:10.0` y se detiene al final; con un clip partido en dos tramos contiguos (0–2,5 s y 2,5–5 s) el mismo `<video>` sigue de 2,48 a 2,51 s sin recargarse, sin retroceder a 0 y sin huecos hasta 5,00 s. Sin saltos hacia atrás ni pausas intermedias.
- ✅ **Prueba real del modificador de voz (v1.0.6, WebView2 vía CDP):** la pestaña muestra «Original» y los 8 efectos (Grave, Aguda, Teléfono, Radio, Eco, Cueva, Coro y Robot); aplicar **Eco** lo guarda en el proyecto (`voice_effect: "eco"`), marca la fila como «Aplicado» y el grafo Web Audio queda `running` con señal no nula (pico 0,0225). Las exportaciones reales sin efecto y con Eco/Cueva duran 10,02 s y sus audios son distintos (MD5 `96f744…` vs `2e963b…`, volumen medio −24,1 dB vs −24,8 dB), ambos con audio AAC no silencioso.
- ✅ **Prueba real del actualizador integrado (v1.0.6 → v1.0.7, WebView2 vía CDP):** con la v1.0.6 instalada y un manifiesto de prueba que anunciaba una build 1.0.7 firmada con la clave del proyecto, la pantalla de inicio mostró el botón «Actualizar ahora» encima de «Versión 1.0.6» tras posponer el aviso; un clic real en ese botón descargó el instalador (125 MB), mostró el modal con barra de progreso («Comprobando…», «Descargando v1.0.7… 12 % · 14,6 MB de 124,7 MB»), lo instaló en silencio en `D:\Lumen\Lumen Video Editor`, cerró la app y la reinició sola: la nueva instancia informó `1.0.7`, sin aviso ni botón de actualización. La release y el manifiesto de prueba se eliminaron después, se restauró `latest.json` de la v1.0.6 y la máquina volvió a instalar la v1.0.6 publicada.
- ✅ **Exportación real desde la app:** ajustes `MOV · H.264 · 4:5 (1080×1350) · 25 fps · CRF 24 · AAC 128 kbps` sobre el proyecto editado → `ffprobe` confirmó `1080×1350`, 25 fps, `h264` + `aac` 48 kHz estéreo, 4,56 s, 537 KB.
- 🔧 **Correcciones incluidas:** se eliminó el indicador de FFmpeg de la cabecera; el marco de vista previa ya no desborda ni tapa el panel de propiedades con ninguna relación de aspecto (se ajusta al escenario con `ResizeObserver`); la vista previa aplica rotación, espejos, color y fundidos; el panel de propiedades usa un borrador local para los sliders y solo confirma al soltar.
- 🧪 **Pendiente de probar a fondo:** el selector nativo de archivo (Guardar/Abrir/Importar/Elegir destino) requiere interacción manual; el resto del flujo está verificado.

---

## Limitaciones conocidas y próximos pasos

- **La pista de audio se mezcla en la exportación** si *Mezclar pista de audio del timeline* está activo (por defecto). El audio propio de cada clip de video se recorta, acelera y mezcla con su volumen/silencio; los clips de la pista *Audio* (música/efectos) se suman con `amix` respetando su posición (`adelay`), velocidad, volumen, silencio y fundidos. La vista previa todavía no reproduce la pista de audio junto con el video.
- **La vista previa reproduce la pista del clip seleccionado de forma continua**: al terminar un clip avanza automáticamente al siguiente de la misma pista y se detiene en el último tramo; aplica rotación, espejo, color, fundidos y el modificador de voz. Todavía no es una composición de todas las pistas a la vez (la pista de audio del timeline y el audio PiP no suenan en la vista previa); el cabezal se sincroniza con el timeline al hacer clic o al reproducir.
- En la vista previa, la velocidad se aplica con `playbackRate` (el audio cambia de tono); la exportación usa `atempo`, que conserva el tono.
- **Pipeline de exportación secuencial y por segmentos** (un FFmpeg por clip + concat sin recomprimir): es robusto y predecible, pero para proyectos largos conviene explorar render en paralelo, caché de segmentos, aceleración por hardware (`h264_nvenc`, `h264_videotoolbox`, `h264_qsv`) y una barra de progreso compuesta más fina.
- **Transiciones encadenadas, subtítulos, texto y recortes con huecos** no forman parte de este MVP. Los efectos disponibles por clip son rotación, espejo, brillo/contraste/saturación, fundidos a negro y efectos de voz (Grave, Aguda, Teléfono, Radio, Eco, Cueva, Coro y Robot). La pista de superposición (PiP) es la única pista visual adicional a la principal.
- **El formato MOV/MKV usa los mismos códecs H.264/H.265 y AAC**; no hay códecs de audio alternativos (MP3, PCM) ni exportación por hardware (NVENC/QSV/VideoToolbox).
- **FFmpeg y FFprobe viajan dentro del instalador** como recursos de Tauri (`resources/ffmpeg.exe` y `resources/ffprobe.exe`): no hace falta instalarlos aparte. En desarrollo se pueden sobreescribir con `CLIPFORGE_FFMPEG` / `CLIPFORGE_FFPROBE` o resolviéndolos desde el `PATH`.
- Si se compila en macOS, el `icon.icns` ya está incluido; si se cambia el diseño, regenerar con `node scripts/make-icons.mjs` o `npm run tauri icon`.
