# my-loom (appli desktop) — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une appli Electron pour Linux/X11 qui enregistre l'écran (plein écran, fenêtre, zone) ou la webcam seule, avec une bulle caméra ronde au fond flouté, des zones Blur, pause/reprise, puis assemble au Stop un MP4 fidèle à ce que l'utilisateur voyait, et un MP4 webcam séparé.

**Architecture:** Pendant l'enregistrement, chaque « segment » (intervalle entre deux pauses) produit des fichiers bruts écrits au fil de l'eau : `capture_<i>.mkv` (ffmpeg x11grab + audio pulse, même processus, donc synchronisés) et `webcam_<i>.webm` (MediaRecorder sur le canvas déjà traité de la bulle). La bulle est une vraie fenêtre à l'écran, donc capturée telle quelle par x11grab (fidélité gratuite) ; en modes Fenêtre/Zone elle est contrainte à l'intérieur du rectangle capturé. Un journal JSON décrit la session (segments, zones par segment, horodatages). Au Stop, ffmpeg assemble : zones floutées par segment, concaténation, encodage H.264/AAC (VAAPI si dispo).

**Tech Stack:** Electron 45.x, TypeScript (strict), electron-vite 6, vitest 5, @mediapipe/tasks-vision 1.2.x, ffmpeg/ffprobe 6.1 système, pactl (PipeWire-pulse), xwininfo, xdotool.

**Spec:** `docs/superpowers/specs/2026-12-02-my-loom-design.md` (le lire avant de commencer). L'extension Chromium Blur a son propre plan : `docs/superpowers/plans/2026-12-02-blur-extension.md`.

## Global Constraints

- Linux Mint 22.3 Cinnamon, **X11 uniquement**. `DISPLAY` lu depuis l'environnement. Facteur d'échelle d'écran supposé = 1 (logguer un avertissement si `display.scaleFactor !== 1`).
- Machine : 2 écrans 1920×1080 (HDMI-1 externe à gauche `+0+0`, eDP-1 portable à droite `+1920+0`), Intel Iris Xe, VAAPI `/dev/dri/renderD128`, ffmpeg 6.1.1 (`x11grab`, `pulse`, `h264_vaapi`, `libx264`, `libvpx`).
- Aucun accès réseau à l'exécution, aucun cloud, aucun compte.
- Textes de l'interface **en français**.
- Vidéo finale : MP4, H.264 + AAC 160 kb/s, 30 fps, `+faststart`. Taille : réduite pour tenir dans 1920×1080 si la source est plus grande, jamais agrandie, dimensions paires.
- Noms : `my-loom_YYYY-MM-DD_HH-MM-SS.mp4` et `my-loom_YYYY-MM-DD_HH-MM-SS_webcam.mp4` (heure locale de début), suffixe `-2`, `-3`… en cas de collision.
- Dossier de sortie par défaut : `app.getPath('desktop')` (= `/home/poukame/Desktop`), modifiable.
- Fichiers bruts dans `${app.getPath('userData')}/sessions/<id>/`, écrits progressivement ; supprimés **uniquement** après écriture réussie des MP4 finaux.
- La barre de commandes et les cadres pointillés ne doivent jamais être lisibles dans la vidéo (sauf option « barre discrète »).
- Aucune image d'une zone Blur ne doit sortir non floutée : les zones ne changent que pendant une pause (Blur met en pause), donc l'ensemble des zones est constant sur un segment.

## Décisions de plan (prises par Claude, cohérentes avec la spec)

- **Mode Fenêtre** = capture du rectangle de la fenêtre au moment du démarrage (la fenêtre est mise au premier plan). Si l'utilisateur déplace la fenêtre pendant l'enregistrement, la capture ne la suit pas. Ce qui passe par-dessus la fenêtre (dont la bulle) est capturé.
- **Bulle hors zone** : en modes Fenêtre/Zone, la fenêtre de la bulle est empêchée de sortir du rectangle capturé (à l'écran, donc aussi dans la vidéo).
- **Bulle au-dessus d'une zone Blur** : la partie de la bulle qui recouvre une zone est floutée elle aussi (la vidéo est floutée par rectangle d'écran).
- **Les zones Blur restent** d'un enregistrement à l'autre tant que l'utilisateur ne les efface pas (elles sont visibles en pointillés).
- Flou d'arrière-plan : activé/désactivé (pas de niveaux). Bulle : taille par défaut 220 px, min 120, max 480.
- Webcam traitée : 1280×720, 30 fps. Raccourcis par défaut : `CommandOrControl+Shift+R` (démarrer/arrêter), `CommandOrControl+Shift+P` (pause/reprendre), `CommandOrControl+Shift+B` (Blur).
- Écran par défaut en Plein écran : le dernier choisi, sinon le premier écran non interne (`display.internal === false`), sinon le principal.

## Review Focus

1. **Webcam débranchée ou occupée** (avant ou pendant l'enregistrement) : l'enregistrement continue sans webcam, un message prévient, rien ne plante. → tests Task 8 `continues without webcam when camera is lost`.
2. **Le processus ffmpeg de capture meurt** en cours de route (disque plein, VAAPI en échec) : on arrête proprement, on garde ce qui a été enregistré et on assemble. → Task 8 `stops and assembles when capture exits unexpectedly`.
3. **Dossier de sortie absent ou non inscriptible** : refus **avant** de démarrer, pas après 10 minutes. → Task 3 `validateOutputDir` + Task 8 `refuses to start when output dir is invalid`.
4. **Zone Blur dégénérée** (clic sans glisser, zone en partie hors capture, dimensions impaires) : ignorée ou rognée, jamais de crash ffmpeg. → Task 2 `toLocalRect` + Task 7 `ignores zones outside capture`.
5. **Stop pendant le compte à rebours ou enregistrement < 1 s** : aucun fichier cassé, retour à l'accueil. → Task 8 `stop during countdown cancels` + Task 7 `assembles a very short segment`.

---

## File Structure

```
package.json, tsconfig*.json, electron.vite.config.ts, vitest.config.ts
resources/models/selfie_segmenter.tflite      (téléchargé, Task 9)
resources/tray-idle.png, resources/tray-rec.png
scripts/copy-mediapipe.mjs                     (copie le wasm MediaPipe)
scripts/install-desktop-entry.sh
src/shared/types.ts         Rect, CaptureMode, Settings, CaptureEncoder, RecState…
src/shared/geometry.ts      calculs de rectangles (purs)
src/shared/ipc.ts           noms des canaux IPC
src/main/index.ts           démarrage, câblage
src/main/settings.ts        lecture/écriture des réglages, validation dossier, noms de fichiers
src/main/shortcuts.ts       raccourcis globaux
src/main/system/pactl.ts    micros, moniteur du son système
src/main/system/x11.ts      xwininfo, xdotool, id de source fenêtre
src/main/system/ffprobe.ts  probeMedia
src/main/system/encoder.ts  detectEncoder
src/main/capture/args.ts    buildCaptureArgs (pur)
src/main/capture/process.ts startCapture (spawn ffmpeg)
src/main/session/store.ts   SessionStore (journal JSON atomique)
src/main/assembly/args.ts   buildAssemblyArgs (pur), blurZoneFilter
src/main/assembly/inputs.ts toAssemblyInputs (journal → entrées)
src/main/assembly/run.ts    runAssembly (progression)
src/main/recording/controller.ts  RecordingController (machine à états)
src/main/windows/{home,bubble,overlay,controlbar}.ts, src/main/tray.ts
src/main/windows/request.ts requestRenderer (requête/réponse vers un renderer)
src/preload/index.ts        API exposée `window.myloom`
src/renderer/home/          accueil + réglages + progression + reprise après crash
src/renderer/bubble/        segmenter.ts, compositor.ts, webcam-recorder.ts, main.ts
src/renderer/overlay/       sélection de zone, édition Blur, cadres, compte à rebours
src/renderer/controlbar/
tests/unit/*.test.ts, tests/integration/*.test.ts (ffmpeg réel)
```

---

### Task 1: Squelette du projet

**Files:**
- Create: `package.json`, `tsconfig.json`, `tsconfig.node.json`, `electron.vite.config.ts`, `vitest.config.ts`, `.gitignore`, `src/shared/types.ts`, `src/shared/ipc.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/home/index.html`, `src/renderer/home/main.ts`, `tests/unit/smoke.test.ts`

**Interfaces:**
- Produces (`src/shared/types.ts`) :
```ts
export interface Rect { x: number; y: number; w: number; h: number }
export interface Size { w: number; h: number }
export type CaptureMode = 'fullscreen' | 'window' | 'zone' | 'webcam';
export type CaptureEncoder = 'h264_vaapi' | 'libx264';
export type RecState = 'idle' | 'countdown' | 'recording' | 'paused' | 'blurEditing' | 'assembling';
export interface Shortcuts { startStop: string; pauseResume: string; blur: string }
export interface Settings {
  outputDir: string;
  shortcuts: Shortcuts;
  singleScreenBar: 'hidden' | 'discreet';
  last: {
    cameraId: string | null; micName: string | null; systemAudio: boolean;
    mode: CaptureMode; displayId: number | null;
    bubble: { x: number; y: number; size: number }; backgroundBlur: boolean;
  };
}
export interface DisplayInfo { id: number; bounds: Rect; internal: boolean; label: string }
```
- `src/shared/ipc.ts` : `export const IPC = { ... } as const` — les tâches suivantes y ajoutent leurs canaux.

- [ ] **Step 1:** `git checkout -b feat/desktop-app`. `npm init -y`, puis installer : `npm i -D electron@45 electron-vite@6 vite typescript vitest@5 @types/node` et `npm i @mediapipe/tasks-vision@1.2`. Scripts : `"dev": "electron-vite dev"`, `"build": "electron-vite build"`, `"start": "electron-vite preview"`, `"test": "vitest run"`, `"typecheck": "tsc --noEmit -p tsconfig.json"`.
- [ ] **Step 2:** Configurer electron-vite : main `src/main/index.ts`, preload `src/preload/index.ts`, renderer avec 4 entrées HTML (`home`, `bubble`, `overlay`, `controlbar`, sous `src/renderer/<nom>/index.html`). vitest : `tests/**/*.test.ts`, environnement `node`. `.gitignore` : `node_modules`, `out`, `dist`.
- [ ] **Step 3:** Écrire `tests/unit/smoke.test.ts` qui importe `Rect` et vérifie `const r: Rect = {x:0,y:0,w:1,h:1}; expect(r.w).toBe(1)`. Run `npm test` → PASS.
- [ ] **Step 4:** `src/main/index.ts` ouvre la fenêtre d'accueil (`home`, 420×640, titre « my-loom ») ; `session.defaultSession.setPermissionRequestHandler` autorise `media`. Run `npm run dev` → une fenêtre « my-loom » s'ouvre. `npm run typecheck` → 0 erreur.
- [ ] **Step 5:** Commit `chore: squelette Electron + TypeScript + vitest`.

---

### Task 2: Géométrie

**Files:**
- Create: `src/shared/geometry.ts`, `tests/unit/geometry.test.ts`

**Interfaces:**
- Consumes: `Rect`, `Size`, `DisplayInfo` (Task 1).
- Produces :
```ts
export function intersect(a: Rect, b: Rect): Rect | null;
export function evenRect(r: Rect): Rect;                       // w,h arrondis à l'entier pair inférieur
export function clampRectInside(inner: Rect, outer: Rect): Rect; // déplace inner dans outer ; s'il est trop grand, le réduit en gardant ses proportions
export function toLocalRect(zone: Rect, capture: Rect): Rect | null; // zone (coords écran) → coords de la capture ; bords agrandis VERS L'EXTÉRIEUR à des valeurs paires (jamais réduits : pas de bande non floutée), puis rognée à la capture ; null si vide ou < 8×8
export function fitWithin1080(w: number, h: number): Size;     // ≤ 1920×1080, ratio conservé, pair, jamais agrandi
export function unionRect(rects: Rect[]): Rect;
export function placeControlBar(displays: DisplayInfo[], capture: Rect | null, bar: Size): { x: number; y: number } | null;
```

- [ ] **Step 1: Écrire les tests**
```ts
test('evenRect rounds down to even', () => expect(evenRect({x:3,y:5,w:301,h:199})).toEqual({x:3,y:5,w:300,h:198}));
test('clampRectInside moves inside', () => expect(clampRectInside({x:1900,y:-10,w:200,h:200},{x:0,y:0,w:1920,h:1080})).toEqual({x:1720,y:0,w:200,h:200}));
test('clampRectInside shrinks when too big', () => expect(clampRectInside({x:0,y:0,w:300,h:300},{x:10,y:10,w:200,h:100})).toEqual({x:10,y:10,w:100,h:100})); // réduit en gardant les proportions
test('toLocalRect clips to capture', () => expect(toLocalRect({x:1900,y:100,w:100,h:50},{x:0,y:0,w:1920,h:1080})).toEqual({x:1900,y:100,w:20,h:50}));
test('toLocalRect offsets into capture', () => expect(toLocalRect({x:2000,y:100,w:100,h:50},{x:1920,y:0,w:1920,h:1080})).toEqual({x:80,y:100,w:100,h:50}));
test('toLocalRect expands odd edges outward', () => expect(toLocalRect({x:101,y:51,w:100,h:50},{x:0,y:0,w:1920,h:1080})).toEqual({x:100,y:50,w:102,h:52}));
test('toLocalRect ignores zones outside or tiny', () => { expect(toLocalRect({x:5000,y:0,w:10,h:10},{x:0,y:0,w:1920,h:1080})).toBeNull(); expect(toLocalRect({x:10,y:10,w:5,h:40},{x:0,y:0,w:1920,h:1080})).toBeNull(); });
test('fitWithin1080 keeps 1080p', () => expect(fitWithin1080(1920,1080)).toEqual({w:1920,h:1080}));
test('fitWithin1080 downsizes 1440p', () => expect(fitWithin1080(2560,1440)).toEqual({w:1920,h:1080}));
test('fitWithin1080 never upscales, evens', () => expect(fitWithin1080(801,601)).toEqual({w:800,h:600}));
test('placeControlBar uses the other display', () => {
  const d = [{id:1,bounds:{x:0,y:0,w:1920,h:1080},internal:false,label:'HDMI-1'},{id:2,bounds:{x:1920,y:0,w:1920,h:1080},internal:true,label:'eDP-1'}];
  expect(placeControlBar(d,{x:0,y:0,w:1920,h:1080},{w:300,h:48})).toEqual({x:1920+810,y:1080-48-40});
});
test('placeControlBar returns null when single display is captured', () => expect(placeControlBar([{id:1,bounds:{x:0,y:0,w:1920,h:1080},internal:true,label:''}],{x:0,y:0,w:1920,h:1080},{w:300,h:48})).toBeNull());
test('placeControlBar goes below a zone on the same display', () => expect(placeControlBar([{id:1,bounds:{x:0,y:0,w:1920,h:1080},internal:true,label:''}],{x:100,y:100,w:800,h:500},{w:300,h:48})).toEqual({x:350,y:616}));
```
- [ ] **Step 2:** `npx vitest run tests/unit/geometry.test.ts` → FAIL (module absent).
- [ ] **Step 3:** Implémenter. `placeControlBar` : (1) premier écran qui n'intersecte pas `capture` → centré horizontalement, 40 px au-dessus du bas ; (2) sinon, sur l'écran contenant la capture : sous la capture (16 px d'écart, centré sur la capture), puis au-dessus, si ça tient dans l'écran ; (3) sinon `null`. `capture === null` (mode webcam) → écran principal (premier de la liste), bas-centre.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: géométrie (zones, bulle, placement de la barre)`.

---

### Task 3: Réglages, validation du dossier, noms de fichiers, raccourcis (logique)

**Files:**
- Create: `src/main/settings.ts`, `tests/unit/settings.test.ts`

**Interfaces:**
- Consumes: `Settings`, `Shortcuts` (Task 1).
- Produces :
```ts
export function defaultSettings(desktopDir: string): Settings;
export async function loadSettings(file: string, desktopDir: string): Promise<Settings>; // fusion profonde avec les défauts ; fichier absent/corrompu → défauts
export async function saveSettings(file: string, s: Settings): Promise<void>;           // écriture atomique (tmp + rename)
export async function validateOutputDir(dir: string): Promise<string | null>;            // null = OK, sinon message FR
export function outputBaseName(date: Date): string;                                      // 'my-loom_2026-12-02_14-30-05'
export async function nextOutputBase(dir: string, date: Date, exists: (p: string) => Promise<boolean>): Promise<string>; // chemin complet sans extension
export function keyEventToAccelerator(e: { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }): string | null;
export function findDuplicateShortcuts(s: Shortcuts): Array<keyof Shortcuts>;
```

- [ ] **Step 1: Écrire les tests**
```ts
test('defaults', () => { const s = defaultSettings('/home/u/Desktop'); expect(s.outputDir).toBe('/home/u/Desktop'); expect(s.shortcuts).toEqual({startStop:'CommandOrControl+Shift+R',pauseResume:'CommandOrControl+Shift+P',blur:'CommandOrControl+Shift+B'}); expect(s.singleScreenBar).toBe('hidden'); expect(s.last.bubble.size).toBe(220); expect(s.last.mode).toBe('fullscreen'); });
test('load merges partial file with defaults', /* écrit {"outputDir":"/tmp/x"} dans un tmp → outputDir '/tmp/x', shortcuts = défauts */);
test('load returns defaults on corrupt json', /* écrit '{oops' → égal à defaultSettings */);
test('validateOutputDir', /* dossier tmp → null ; chemin inexistant → message contenant 'introuvable' ; dossier chmod 0o555 → message contenant 'écriture' */);
test('outputBaseName', () => expect(outputBaseName(new Date(2026,11,2,14,30,5))).toBe('my-loom_2026-12-02_14-30-05'));
test('nextOutputBase adds suffix on collision', /* exists renvoie true pour '/d/my-loom_…-05.mp4' → '/d/my-loom_2026-12-02_14-30-05-2' */);
test('keyEventToAccelerator', () => {
  expect(keyEventToAccelerator({key:'r',ctrlKey:true,shiftKey:true,altKey:false,metaKey:false})).toBe('CommandOrControl+Shift+R');
  expect(keyEventToAccelerator({key:'F9',ctrlKey:false,shiftKey:false,altKey:false,metaKey:false})).toBe('F9');
  expect(keyEventToAccelerator({key:'r',ctrlKey:false,shiftKey:false,altKey:false,metaKey:false})).toBeNull(); // lettre sans modificateur
  expect(keyEventToAccelerator({key:'Shift',ctrlKey:false,shiftKey:true,altKey:false,metaKey:false})).toBeNull(); // modificateur seul
});
test('findDuplicateShortcuts', () => expect(findDuplicateShortcuts({startStop:'F9',pauseResume:'F9',blur:'F10'})).toEqual(['startStop','pauseResume']));
```
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implémenter. Messages : `"Le dossier de sortie est introuvable : <dir>"`, `"Impossible d'écrire dans le dossier de sortie : <dir>"`. Accélérateur : ordre `CommandOrControl`, `Alt`, `Shift`, `Super`, puis la touche (lettre en majuscule ; `F1`–`F24`, chiffres, `Space`, flèches gardées telles quelles).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: réglages, validation du dossier de sortie, raccourcis`.

---

### Task 4: Sondes système (micros, fenêtres X11, ffprobe, encodeur)

**Files:**
- Create: `src/main/system/pactl.ts`, `src/main/system/x11.ts`, `src/main/system/ffprobe.ts`, `src/main/system/encoder.ts`, `tests/unit/pactl.test.ts`, `tests/unit/x11.test.ts`, `tests/integration/probe.test.ts`, `tests/fixtures/pactl-sources.json`, `tests/fixtures/xwininfo.txt`

**Interfaces:**
- Produces :
```ts
// pactl.ts
export interface AudioSource { name: string; label: string }
export function parseMicSources(json: string): AudioSource[];     // exclut les moniteurs (monitor_source non vide ou nom finissant par '.monitor')
export async function listMics(): Promise<AudioSource[]>;           // `pactl -f json list sources`
export async function defaultMicName(): Promise<string | null>;     // `pactl get-default-source`
export async function systemAudioSource(): Promise<string | null>;  // `${pactl get-default-sink}.monitor`
// x11.ts
export function parseWindowSourceId(id: string): number | null;     // 'window:12345:0' → 12345
export function parseXwininfo(text: string): Rect;                  // 'Absolute upper-left X/Y', 'Width', 'Height'
export async function getWindowRect(xid: number): Promise<Rect>;    // `xwininfo -id <xid>`
export async function activateWindow(xid: number): Promise<void>;   // `xdotool windowactivate --sync <xid>`
// ffprobe.ts
export interface MediaInfo { durationSec: number; startSec: number; hasVideo: boolean; hasAudio: boolean; width: number | null; height: number | null }
export async function probeMedia(path: string): Promise<MediaInfo>; // ffprobe -v error -print_format json -show_format -show_streams ; rejette si illisible
// encoder.ts
export async function detectEncoder(): Promise<CaptureEncoder>;     // essai d'encodage 1 image h264_vaapi vers /dev/null ; échec → 'libx264'
```

- [ ] **Step 1:** Créer les fixtures : `tests/fixtures/pactl-sources.json` = sortie réelle de `pactl -f json list sources` (la capturer sur la machine) ; `tests/fixtures/xwininfo.txt` = sortie réelle de `xwininfo -id $(xdotool getactivewindow)`.
- [ ] **Step 2: Écrire les tests**
```ts
test('parseMicSources excludes monitors', () => { const m = parseMicSources(fixture); expect(m.every(s => !s.name.endsWith('.monitor'))).toBe(true); expect(m.map(s=>s.label)).toContain('USB 2.0 Camera Mono'); });
test('parseWindowSourceId', () => { expect(parseWindowSourceId('window:12345:0')).toBe(12345); expect(parseWindowSourceId('screen:0:0')).toBeNull(); });
test('parseXwininfo', /* valeurs attendues lues dans la fixture */);
// integration (ffmpeg réel) :
test('probeMedia reads duration and streams', /* génère 1 s : ffmpeg -f lavfi -i testsrc2=s=320x240:r=30 -f lavfi -i sine -t 1 x.mkv → durationSec ≈ 1 (±0.1), hasVideo, hasAudio, width 320 */);
test('probeMedia rejects unreadable file', /* fichier texte → rejects */);
test('detectEncoder returns a known encoder', async () => expect(['h264_vaapi','libx264']).toContain(await detectEncoder()));
```
- [ ] **Step 3:** Run → FAIL. Implémenter (via `execFile`, jamais de shell). Run → PASS.
- [ ] **Step 4:** Commit `feat: sondes système (micros, fenêtres, ffprobe, encodeur)`.

---

### Task 5: Capture d'un segment (ffmpeg x11grab + pulse)

**Files:**
- Create: `src/main/capture/args.ts`, `src/main/capture/process.ts`, `tests/unit/capture-args.test.ts`, `tests/integration/capture.test.ts`

**Interfaces:**
- Consumes: `Rect`, `CaptureEncoder`.
- Produces :
```ts
export interface CaptureArgsInput { display: string; rect: Rect | null; micSource: string | null; systemSource: string | null; encoder: CaptureEncoder; outPath: string }
export function buildCaptureArgs(i: CaptureArgsInput): string[] | null; // null si ni écran ni audio
export interface CaptureHandle { readonly spawnEpochMs: number; stop(): Promise<void>; onExit(cb: (code: number | null) => void): void }
export function startCapture(args: string[]): CaptureHandle;            // spawn('ffmpeg', args, stdin pipe) ; stop = écrire 'q\n', attendre la fin (5 s max puis SIGINT)
```

- [ ] **Step 1: Écrire les tests (purs)**
```ts
const base = { display: ':0', encoder: 'libx264' as const, outPath: '/s/capture_0.mkv' };
test('screen + mic', () => { const a = buildCaptureArgs({...base, rect:{x:0,y:0,w:1920,h:1080}, micSource:'mic', systemSource:null})!;
  expect(a.join(' ')).toContain('-use_wallclock_as_timestamps 1 -f x11grab -framerate 30 -draw_mouse 1 -video_size 1920x1080 -i :0+0,0');
  expect(a.join(' ')).toContain('-use_wallclock_as_timestamps 1 -f pulse -i mic');
  expect(a.join(' ')).toContain('-map 0:v -map 1:a'); expect(a).toContain('-copyts'); expect(a.at(-1)).toBe('/s/capture_0.mkv'); });
test('mic + system are mixed', () => { const a = buildCaptureArgs({...base, rect:{x:0,y:0,w:1920,h:1080}, micSource:'mic', systemSource:'sink.monitor'})!.join(' ');
  expect(a).toContain('amix=inputs=2:duration=longest:normalize=0'); expect(a).toContain('-map [a]'); });
test('zone offset on second display', () => expect(buildCaptureArgs({...base, rect:{x:1980,y:40,w:800,h:600}, micSource:null, systemSource:null})!.join(' ')).toContain('-video_size 800x600 -i :0+1980,40'));
test('audio only (webcam mode)', () => { const a = buildCaptureArgs({...base, rect:null, micSource:'mic', systemSource:null})!.join(' '); expect(a).not.toContain('x11grab'); expect(a).toContain('-map 0:a'); });
test('nothing to capture', () => expect(buildCaptureArgs({...base, rect:null, micSource:null, systemSource:null})).toBeNull());
test('x264 settings', () => expect(buildCaptureArgs({...base, rect:{x:0,y:0,w:640,h:480}, micSource:null, systemSource:null})!.join(' ')).toContain('-c:v libx264 -preset ultrafast -crf 18'));
test('vaapi settings', () => { const a = buildCaptureArgs({...base, encoder:'h264_vaapi', rect:{x:0,y:0,w:640,h:480}, micSource:null, systemSource:null})!.join(' ');
  expect(a).toContain('-vaapi_device /dev/dri/renderD128'); expect(a).toContain('-vf format=nv12,hwupload -c:v h264_vaapi -qp 18'); });
```
Autres valeurs fixées : `-hide_banner -loglevel warning -y` en tête ; `-thread_queue_size 1024` avant chaque entrée ; audio `-c:a flac -af aresample=async=1` (si une seule source) ; conteneur `.mkv`.
- [ ] **Step 2:** Run → FAIL. Implémenter `buildCaptureArgs`. Run → PASS.
- [ ] **Step 3: Test d'intégration** (`describe.skipIf(!process.env.DISPLAY)`) : `startCapture` sur `{x:0,y:0,w:320,h:240}` sans audio pendant 2 s, `stop()` → le fichier existe, `probeMedia` : `hasVideo`, `durationSec` entre 1.5 et 2.5, **`startSec > 1e9`** (horodatage « wallclock » conservé par `-copyts`). Run → PASS.
- [ ] **Step 4: Vérification manuelle de la synchro (clap test).** Script jetable : capturer 10 s plein écran HDMI-1 + micro réel pendant qu'on claque des mains devant une fenêtre `ffplay` de la webcam. Ouvrir le mkv : le son du clap tombe sur l'image du clap (décalage < 100 ms). Noter le résultat dans le message de commit. Si `startSec` n'est pas un horodatage d'époque, retirer `-copyts` et utiliser `spawnEpochMs` comme repère (Task 6 le prévoit).
- [ ] **Step 5:** Commit `feat: capture d'un segment écran+audio via ffmpeg`.

---

### Task 6: Journal de session et reprise après crash

**Files:**
- Create: `src/main/session/store.ts`, `tests/unit/session-store.test.ts`

**Interfaces:**
- Consumes: `Rect`, `CaptureMode`, `CaptureEncoder`.
- Produces :
```ts
export interface JournalSegment { index: number; captureFile: string | null; captureSpawnEpochMs: number | null; webcamFile: string | null; webcamStartEpochMs: number | null; zones: Rect[] }
export interface SessionJournal {
  version: 1; id: string; createdAt: string; status: 'recording' | 'stopped' | 'finalized';
  mode: CaptureMode; captureRect: Rect | null; encoder: CaptureEncoder;
  audio: { mic: string | null; system: string | null }; hasWebcam: boolean;
  outputBase: string; // chemin complet sans extension, ex. '/home/poukame/Desktop/my-loom_2026-12-02_14-30-05'
  segments: JournalSegment[];
}
export class SessionStore {
  constructor(root: string);
  create(init: Omit<SessionJournal, 'version' | 'id' | 'createdAt' | 'status' | 'segments'>): Promise<SessionJournal>;
  update(id: string, mutate: (j: SessionJournal) => void): Promise<SessionJournal>; // écriture atomique journal.json.tmp → journal.json
  dir(id: string): string;
  listUnfinished(): Promise<SessionJournal[]>; // status !== 'finalized', journaux illisibles ignorés
  remove(id: string): Promise<void>;           // rm -r du dossier
}
```

- [ ] **Step 1: Écrire les tests** (dossier tmp) : `create then update persists` (relire le fichier → segment ajouté présent) ; `listUnfinished returns recording and stopped sessions only` ; `listUnfinished skips corrupt journal` ; `update is atomic` (aucun `journal.json.tmp` restant après update) ; `remove deletes the folder`.
- [ ] **Step 2:** Run → FAIL. Implémenter (`id` = `outputBaseName(new Date())` + 4 caractères aléatoires). Run → PASS.
- [ ] **Step 3:** Commit `feat: journal de session persistant`.

---

### Task 7: Assemblage final (ffmpeg)

**Files:**
- Create: `src/main/assembly/args.ts`, `src/main/assembly/inputs.ts`, `src/main/assembly/run.ts`, `tests/unit/assembly-args.test.ts`, `tests/integration/assembly.test.ts`, `tests/integration/helpers.ts`

**Interfaces:**
- Consumes: `toLocalRect`, `fitWithin1080`, `evenRect` (Task 2), `probeMedia`, `MediaInfo` (Task 4), `SessionJournal` (Task 6).
- Produces :
```ts
// args.ts
export interface AssemblySegment {
  capture: { path: string; hasVideo: boolean; hasAudio: boolean; startSec: number; durationSec: number } | null;
  webcam: { path: string; startSec: number; durationSec: number } | null;
  zones: Rect[]; // coordonnées écran
}
export interface AssemblyInput { kind: 'main' | 'webcam'; mode: CaptureMode; captureRect: Rect | null; segments: AssemblySegment[]; encoder: CaptureEncoder; outPath: string }
export function blurZoneFilter(local: Rect): string;      // chaîne appliquée au crop de la zone
export function segmentDurationSec(s: AssemblySegment): number; // capture.durationSec si capture, sinon webcam.durationSec
export function buildAssemblyArgs(i: AssemblyInput): string[];
// inputs.ts
export async function toAssemblyInputs(j: SessionJournal, dir: string, probe: (p: string) => Promise<MediaInfo>): Promise<{ main: AssemblyInput; webcam: AssemblyInput | null }>;
// run.ts
export function runAssembly(args: string[], totalSec: number, onProgress: (ratio: number) => void): Promise<void>; // lit `out_time_us=` sur stdout (-progress pipe:1)
```

Règles de `buildAssemblyArgs` :
- Une entrée `-i` par fichier existant (capture puis webcam, segment par segment).
- Source vidéo d'un segment : `kind==='main' && mode!=='webcam'` → vidéo de la capture ; sinon → vidéo webcam. Webcam alignée sur la capture : `offset = webcam.startSec − capture.startSec` (0 sans capture) ; `offset > 0` → `tpad=start_duration=<offset>:start_mode=clone` ; `offset < 0` → `trim=start=<−offset>` ; puis `setpts=PTS-STARTPTS`.
- Chaque segment : `trim=duration=D,setpts=PTS-STARTPTS,fps=30` (D = `segmentDurationSec`).
- Zones (vidéo de capture uniquement) : pour chaque `toLocalRect(zone, captureRect)` non nul : `[v]split[b][z];[z]crop=W:H:X:Y,<blurZoneFilter>[zb];[b][zb]overlay=X:Y[v']`.
- `blurZoneFilter({w,h})` = `scale=<ceil(w/16)>:<ceil(h/16)>:flags=area,scale=<w>:<h>:flags=neighbor,boxblur=luma_radius=<r>:luma_power=1:chroma_radius=<c>:chroma_power=1` avec `r = min(4, floor(min(w,h)/2))` et `c = floor(r/2)` (le plan chroma yuv420p est moitié moins grand) ; `boxblur` omis si `c < 1`.
- Mise à l'échelle : vidéo principale → `scale=<fitWithin1080(w,h)>` ; webcam → taille native rendue paire.
- Audio : `[k:a]atrim=duration=D,asetpts=PTS-STARTPTS` depuis la capture si `hasAudio` ; si aucun segment n'a d'audio → pas de piste audio ; si certains seulement → `anullsrc=r=48000:cl=stereo,atrim=duration=D` pour les autres.
- `concat=n=<N>:v=1:a=<0|1>`. Sortie : libx264 `-c:v libx264 -preset medium -crf 20 -pix_fmt yuv420p` ou VAAPI `-vaapi_device /dev/dri/renderD128 … ,format=nv12,hwupload` + `-c:v h264_vaapi -qp 20` ; `-c:a aac -b:a 160k -movflags +faststart -progress pipe:1 -nostats -y <outPath>`.

Règles de `toAssemblyInputs` : sonde chaque fichier ; fichier absent/illisible → ignoré ; segment sans aucun fichier lisible → retiré. `capture.startSec` = `MediaInfo.startSec` si > 1e9, sinon `captureSpawnEpochMs/1000`. `webcam.startSec = webcamStartEpochMs/1000`. Sorties : `<outputBase>.mp4` ; webcam `<outputBase>_webcam.mp4`, `null` si `!hasWebcam`, `mode==='webcam'` ou aucun fichier webcam.

- [ ] **Step 1: Tests unitaires** : `blurZoneFilter({x:0,y:0,w:200,h:100})` → `'scale=13:7:flags=area,scale=200:100:flags=neighbor,boxblur=luma_radius=4:luma_power=1:chroma_radius=2:chroma_power=1'` ; `blurZoneFilter` sur 8×8 → se termine par `chroma_radius=2:chroma_power=1` et l'intégration `blur zone 8x8 encodes without error` passe ; `buildAssemblyArgs` 2 segments → contient `concat=n=2:v=1:a=1` ; `ignores zones outside capture` (zone hors rect → pas de `crop`) ; webcam décalée de +0.5 s → contient `tpad=start_duration=0.5` ; aucun audio → `concat=n=1:v=1:a=0` et pas de `-c:a` ; VAAPI → contient `h264_vaapi -qp 20`.
- [ ] **Step 2:** Run → FAIL. Implémenter `args.ts`. Run → PASS.
- [ ] **Step 3: Tests d'intégration** (libx264, fichiers générés par `helpers.ts` avec `ffmpeg -f lavfi testsrc2` + `sine`, `-c:v libx264 -c:a flac` en `.mkv`) :
  - `assembles two segments with summed duration` : segments de 2 s et 1 s → durée de sortie 3.0 ± 0.15, audio présent, 320×240.
  - `blur zone makes region unreadable and keeps the rest` : source 640×360, zone `{x:100,y:100,w:200,h:100}` ; extraire l'image à t=1 s de la source et de la sortie, comparer avec le filtre `psnr` sur le crop de la zone (**PSNR < 20 dB**) et sur `crop=90:90:0:0` (**PSNR > 30 dB**).
  - `scales 2560x1440 down to 1920x1080`.
  - `webcam output aligned to capture duration` : capture 2 s, webcam 2 s commençant 0.5 s plus tard → durée de `_webcam.mp4` 2.0 ± 0.15.
  - `assembles a very short segment` : segment de 0.3 s → MP4 valide (`probeMedia` OK).
  - `blur zone 8x8 encodes without error` : zone minimale `{x:10,y:10,w:8,h:8}` → ffmpeg sort avec le code 0.
  - `toAssemblyInputs skips a missing capture file` : journal à 2 segments dont un fichier supprimé → 1 segment.
  - `runAssembly reports progress up to 1`.
- [ ] **Step 4:** Run `npx vitest run tests/integration/assembly.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat: assemblage final (flou des zones, concaténation, encodage)`.

---

### Task 8: Contrôleur d'enregistrement

**Files:**
- Create: `src/main/recording/controller.ts`, `tests/unit/controller.test.ts`

**Interfaces:**
- Consumes: `SessionStore` (6), `buildCaptureArgs`, `CaptureHandle` (5), `toAssemblyInputs`, `buildAssemblyArgs`, `runAssembly` (7), `validateOutputDir`, `nextOutputBase` (3).
- Produces :
```ts
export interface RecordingConfig { mode: CaptureMode; captureRect: Rect | null; micSource: string | null; systemSource: string | null; withWebcam: boolean; outputDir: string }
export interface ControllerDeps {
  store: Pick<SessionStore, 'create' | 'update' | 'dir' | 'remove'>;
  encoder: CaptureEncoder; display: string;
  validateOutputDir(dir: string): Promise<string | null>;
  nextOutputBase(dir: string): Promise<string>;
  startCapture(args: string[]): CaptureHandle;
  webcam: { startSegment(index: number, path: string): Promise<number>; stopSegment(): Promise<void> }; // startSegment → epoch ms du début
  countdown(): Promise<boolean>;                    // false = annulé
  assemble(sessionId: string, onProgress: (r: number) => void): Promise<{ mainPath: string; webcamPath: string | null }>;
  now(): number;
  events: { state(s: RecState): void; elapsed(ms: number): void; error(msg: string): void; done(r: { mainPath: string; webcamPath: string | null }): void; progress(r: number): void };
}
export class RecordingController {
  constructor(deps: ControllerDeps);
  get state(): RecState;
  zones: Rect[];                       // zones courantes (persistent entre enregistrements)
  start(cfg: RecordingConfig): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;               // en countdown → annule ; sinon ferme le segment, status 'stopped', assemble, remove si succès
  beginBlurEdit(): Promise<void>;      // si recording → pause d'abord ; état 'blurEditing'
  endBlurEdit(zones: Rect[]): void;    // remplace zones ; état ← 'paused' si une session est en cours, sinon 'idle'
  onWebcamLost(): Promise<void>;
}
```
Comportement : chaque `resume`/`start` ouvre un segment `i` : capture (`capture_<i>.mkv`) et webcam (`webcam_<i>.webm`) lancées en parallèle, `zones` copiées dans le segment, journal mis à jour avant le lancement. Si `startCapture` sort avec un code ≠ 0 alors qu'on enregistre → `events.error('L\'enregistrement de l\'écran s\'est arrêté de façon inattendue. Ce qui a été enregistré va être assemblé.')` puis `stop()`. `elapsed` = somme des durées des segments (horloge `now()`), émis chaque seconde.

- [ ] **Step 1: Écrire les tests** (dépendances factices, `vi.useFakeTimers()`) :
  - `pause and resume create two segments` → `store.update` contient 2 segments ; `stop` → `assemble` appelé une fois, `store.remove` appelé après succès, `events.done` reçu.
  - `zones edited during blur apply to next segment only` → segment 0 zones `[A]`, segment 1 zones `[B]`.
  - `beginBlurEdit while recording pauses capture` → `capture.stop` appelé, état `blurEditing` ; `endBlurEdit` → état `paused` (pas de reprise auto).
  - `stop during countdown cancels` → `countdown` résout `false` ou `stop()` appelé pendant le countdown → aucun `store.create`, état `idle`.
  - `refuses to start when output dir is invalid` → `validateOutputDir` renvoie un message → `events.error(message)`, aucun `startCapture`, état `idle`.
  - `stops and assembles when capture exits unexpectedly` → le handle émet `onExit(1)` → `events.error` contenant `inattendue`, puis `assemble` appelé.
  - `continues without webcam when camera is lost` → `webcam.startSegment` rejette → l'enregistrement continue (`state === 'recording'`), `webcamFile: null`, `events.error` contenant `caméra` ; `onWebcamLost()` → segments suivants sans webcam.
  - `keeps session when assembly fails` → `assemble` rejette → `events.error`, `store.remove` **non** appelé, état `idle`.
- [ ] **Step 2:** Run → FAIL. Implémenter. Run → PASS.
- [ ] **Step 3:** Commit `feat: contrôleur d'enregistrement (segments, pause, blur, erreurs)`.

---

### Task 9: Bulle caméra (aperçu, flou d'arrière-plan, déplacement, enregistrement webcam)

**Files:**
- Create: `scripts/copy-mediapipe.mjs`, `resources/models/selfie_segmenter.tflite`, `src/main/windows/bubble.ts`, `src/main/windows/request.ts`, `src/renderer/bubble/{index.html,main.ts,segmenter.ts,compositor.ts,webcam-recorder.ts,style.css}`
- Modify: `package.json` (`"postinstall": "node scripts/copy-mediapipe.mjs"`), `src/shared/ipc.ts`, `src/preload/index.ts`

**Interfaces:**
- Consumes: `clampRectInside` (2), `Settings.last.bubble`.
- Produces :
```ts
// request.ts — requête/réponse main → renderer avec requestId et délai max
export function requestRenderer<T>(win: BrowserWindow, channel: string, payload: unknown, timeoutMs: number): Promise<T>;
// bubble.ts
export interface BubbleWindow {
  show(): void; hide(): void;
  setCamera(deviceId: string | null): void;       // null → bulle masquée, caméra libérée
  setBackgroundBlur(on: boolean): void;
  setConstraint(rect: Rect | null): void;          // clampRectInside immédiat + à chaque déplacement/redimensionnement
  getGeometry(): { x: number; y: number; size: number };
  webcam: ControllerDeps['webcam'];                // startSegment/stopSegment via IPC
  onCameraLost(cb: () => void): void;
}
export function createBubbleWindow(initial: { x: number; y: number; size: number }, onGeometry: (g: { x: number; y: number; size: number }) => void): BubbleWindow;
```
Canaux IPC (ajouter à `IPC`) : `bubble:drag-start`, `bubble:drag-end`, `bubble:resize` (`{delta:number}`), `bubble:set-camera`, `bubble:set-blur`, `webcam:start-segment` (`{index, path}` → réponse `startEpochMs`), `webcam:chunk` (`{index, data: ArrayBuffer}`), `webcam:stop-segment` (→ réponse après le dernier chunk), `webcam:lost`.

- [ ] **Step 1:** `scripts/copy-mediapipe.mjs` copie `node_modules/@mediapipe/tasks-vision/wasm/*` vers `src/renderer/bubble/public/mediapipe/`. Télécharger le modèle : `curl -L -o resources/models/selfie_segmenter.tflite https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite` (≈ 250 Ko). Vérifier : `ls -l resources/models/selfie_segmenter.tflite` → taille > 100 Ko.
- [ ] **Step 2:** Fenêtre bulle : `BrowserWindow({ transparent: true, frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, hasShadow: false, focusable: true })`, `setAlwaysOnTop(true, 'screen-saver')`, `setVisibleOnAllWorkspaces(true)`, carrée (`size`×`size`). Le contenu est un disque (CSS `border-radius: 50%; overflow: hidden`) contenant le canvas en `object-fit: cover`.
- [ ] **Step 3:** `segmenter.ts` : `createSegmenter(wasmBase: string, modelPath: string): Promise<{ segment(video: HTMLVideoElement, tsMs: number): Float32Array | null }>` avec `ImageSegmenter` (`runningMode: 'VIDEO'`, `outputConfidenceMasks: true`, délégué `GPU`, repli `CPU`). `compositor.ts` : `drawFrame(ctx, video, mask | null, blurOn)` → canvas 1280×720 : si `blurOn`, fond = vidéo avec `ctx.filter = 'blur(14px)'`, puis personne (vidéo masquée par le masque de confiance) par-dessus ; sinon vidéo brute. Boucle `requestVideoFrameCallback`.
- [ ] **Step 4:** Déplacement : `mousedown` → `bubble:drag-start` ; le main suit `screen.getCursorScreenPoint()` à 60 Hz et appelle `setBounds(clampRectInside(..., constraint ?? écranCourant))` ; `mouseup` → `bubble:drag-end`. Redimensionnement : molette (±20 px) et poignée en bas à droite (visible au survol), taille bornée 120–480 puis contrainte. `onGeometry` appelé à la fin de chaque geste (persisté dans `settings.last.bubble` par le câblage de la Task 12).
- [ ] **Step 5:** `webcam-recorder.ts` : `MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 6_000_000 })`, `start(1000)`, `onstart` → répondre `Date.now()`, chaque `dataavailable` → `webcam:chunk`. Côté main : file d'écriture séquentielle (`fs.promises.appendFile`) par segment. Piste vidéo `ended` ou erreur `getUserMedia` → `webcam:lost`.
- [ ] **Step 6: Vérification manuelle** (`npm run dev`, câblage provisoire dans `index.ts`) : la bulle ronde s'affiche, se déplace, se redimensionne, reste au-dessus d'un terminal en plein écran ; flou activé → fond flou, visage net, ≥ 25 i/s (compteur en console) ; appeler `webcam.startSegment(0, '/tmp/w.webm')` puis `stopSegment()` après 5 s → `ffprobe /tmp/w.webm` lit ~5 s de vidéo 1280×720 ; débrancher la webcam USB → `onCameraLost` déclenché.
- [ ] **Step 7:** Commit `feat: bulle caméra ronde avec flou d'arrière-plan`.

---

### Task 10: Fenêtre overlay (zone, Blur, cadres, compte à rebours)

**Files:**
- Create: `src/main/windows/overlay.ts`, `src/renderer/overlay/{index.html,main.ts,style.css}`
- Modify: `src/shared/ipc.ts`, `src/preload/index.ts`

**Interfaces:**
- Consumes: `unionRect` (2).
- Produces :
```ts
export interface OverlayWindow {
  selectRegion(): Promise<Rect | null>;               // null = Échap
  editBlur(zones: Rect[]): Promise<Rect[]>;           // renvoie les zones à la fin (« Terminé » ou Échap)
  showFrames(zones: Rect[]): void;                    // cadres pointillés, clics traversants
  countdown(target: Rect | null): Promise<boolean>;   // 3-2-1 centré sur target (ou écran principal) ; false si Échap
  hide(): void;
}
export function createOverlayWindow(displays: DisplayInfo[]): OverlayWindow;
```
- La fenêtre couvre `unionRect` de tous les écrans (transparente, sans bordure, `alwaysOnTop 'screen-saver'`). Coordonnées écran = coordonnées page + origine de la fenêtre. Modes non interactifs → `setIgnoreMouseEvents(true)` ; interactifs → `false` + focus.
- Sélection de zone : voile sombre léger, rectangle tracé à la souris avec ses dimensions affichées ; relâcher valide (si ≥ 8×8).
- Édition Blur : bandeau en haut de l'écran sous la souris : « Tracez les zones à flouter — Tout effacer — Terminé » ; chaque zone a un bouton × ; zones < 8×8 ignorées.
- Cadres : pointillés 2 px blancs/noirs dessinés **à l'intérieur** de chaque zone (inset 3 px).
- Compte à rebours : chiffres 3, 2, 1 (1 s chacun), puis la fenêtre repasse en mode cadres et la promesse se résout **après** 150 ms (le chiffre ne doit pas être capturé).

- [ ] **Step 1:** Implémenter fenêtre + renderer.
- [ ] **Step 2: Vérification manuelle** : sélection d'une zone à cheval sur les deux écrans → rect correct en coordonnées écran (log) ; édition Blur : tracer 2 zones, en supprimer une, Terminé → 1 zone renvoyée ; cadres visibles et les clics passent à travers vers les applis ; compte à rebours puis disparition des chiffres.
- [ ] **Step 3:** Commit `feat: overlay (sélection de zone, zones Blur, compte à rebours)`.

---

### Task 11: Accueil et réglages

**Files:**
- Create: `src/main/windows/home.ts`, `src/renderer/home/{main.ts,style.css}` (remplace le squelette), `src/renderer/home/views/{setup.ts,settings.ts,progress.ts,done.ts,recovery.ts}`
- Modify: `src/shared/ipc.ts`, `src/preload/index.ts`

**Interfaces:**
- Consumes: `listMics`, `defaultMicName` (4), `Settings`, `keyEventToAccelerator`, `findDuplicateShortcuts`, `validateOutputDir` (3), `parseWindowSourceId` (4), `DisplayInfo`.
- Produces (API preload `window.myloom`, toutes en `invoke`) : `getSettings()`, `saveSettings(s)`, `listMics()`, `listDisplays()`, `listWindows()` (→ `{ xid, title, thumbnailDataUrl }[]`, sans les fenêtres de my-loom), `pickOutputDir()`, `selectZone()`, `editBlur()`, `startRecording(cfg)`, `finalizeSession(id)`, `discardSession(id)`, `listUnfinished()`, `openFolder(path)` ; événements `onState`, `onProgress`, `onDone`, `onError`.

Écran d'accueil (vue `setup`), de haut en bas :
- Caméra (liste `enumerateDevices` videoinput + « Aucune caméra ») · interrupteur « Flouter l'arrière-plan ».
- Micro (liste `listMics` + « Aucun micro ») · interrupteur « Son de l'ordinateur ».
- Mode : 4 boutons « Plein écran », « Fenêtre », « Webcam seule », « Zone ». Sous-choix : écran (Plein écran), vignettes des fenêtres (Fenêtre), bouton « Choisir la zone » + dimensions (Zone).
- Bouton **Blur** (ouvre `editBlur`, affiche le nombre de zones actives).
- Bouton principal **Démarrer** (rappel du raccourci) · lien **Réglages**.
- Bandeau de reprise si `listUnfinished()` non vide : « Un enregistrement interrompu a été trouvé (date). Finaliser · Supprimer » (Supprimer demande confirmation).

Vue `settings` : dossier de sortie (chemin + « Changer… »), les 3 raccourcis (champ qui capture la combinaison via `keyEventToAccelerator`, doublons signalés), « Quand la barre ne peut pas aller sur un autre écran : Cacher la barre / Barre discrète ». Enregistrer → `saveSettings` ; un raccourci refusé par le système est signalé (« Ce raccourci est déjà utilisé par une autre application »).

Vue `progress` : « Assemblage de la vidéo… » + barre de progression. Vue `done` : nom du fichier, « Ouvrir le dossier », « Nouvel enregistrement ».

Les choix sont persistés dans `settings.last` à chaque changement.

- [ ] **Step 1:** Implémenter.
- [ ] **Step 2: Vérification manuelle** : listes de caméras et micros correctes (USB 2.0 Camera visible), vignettes des fenêtres, changement de dossier persistant après redémarrage, raccourci en double signalé.
- [ ] **Step 3:** Commit `feat: écran d'accueil et réglages`.

---

### Task 12: Barre de commandes, icône de notification, raccourcis, câblage complet

**Files:**
- Create: `src/main/windows/controlbar.ts`, `src/renderer/controlbar/{index.html,main.ts,style.css}`, `src/main/tray.ts`, `src/main/shortcuts.ts`, `resources/tray-idle.png`, `resources/tray-rec.png`
- Modify: `src/main/index.ts`

**Interfaces:**
- Consumes: tout ce qui précède.
- Produces :
```ts
export function applyShortcuts(s: Shortcuts, h: { startStop(): void; pauseResume(): void; blur(): void }): Array<keyof Shortcuts>; // unregisterAll puis register ; renvoie ceux refusés
export interface ControlBar { showAt(p: { x: number; y: number } | 'discreet', capture: Rect | null): void; hide(): void; setState(s: RecState, elapsedMs: number): void }
```

- [ ] **Step 1:** Icônes : `ffmpeg -f lavfi -i "color=c=black@0:s=22x22,format=rgba,geq=r=220:g=40:b=40:a='if(lt(hypot(X-11,Y-11),9),255,0)'" -frames:v 1 resources/tray-rec.png` et même commande avec `r=160:g=160:b=160` pour `tray-idle.png`.
- [ ] **Step 2:** Barre : fenêtre 300×48 sans bordure, `alwaysOnTop`, contenu : point rouge + durée `mm:ss`, Pause/Reprendre, Blur, Stop. Variante discrète 132×32 (icônes seules), placée dans le coin bas-droit de la capture. Placement : `placeControlBar(displays, captureRect, {w:300,h:48})` ; si `null` → `settings.singleScreenBar` (`'hidden'` → pas de barre ; `'discreet'` → variante discrète).
- [ ] **Step 3:** Tray (pendant l'enregistrement uniquement) : icône rouge, menu « Pause / Reprendre », « Blur », « Arrêter ».
- [ ] **Step 4:** Câblage `index.ts` : au démarrage, `detectEncoder`, `loadSettings`, `applyShortcuts`, création des fenêtres (accueil, bulle, overlay), `listUnfinished`. `startRecording(cfg)` : calculer `captureRect` (Plein écran → `bounds` de l'écran ; Fenêtre → `getWindowRect` + `activateWindow`, puis `evenRect` après rognage à l'écran ; Zone → zone choisie `evenRect` ; Webcam → `null`), `bubble.setConstraint(captureRect ?? null)`, masquer l'accueil, afficher les cadres, puis `controller.start`. `assemble` = `toAssemblyInputs` + `buildAssemblyArgs` + `runAssembly` (principal puis webcam, progression pondérée 0.7/0.3). À la fin : réafficher l'accueil (vue done), `new Notification({ title: 'Vidéo prête', body: <nom> })`, masquer barre/tray.
- [ ] **Step 5: Vérification de bout en bout (manuelle, chaque point coché) :**
  - Plein écran HDMI-1, micro, bulle avec flou : 30 s, bouger la bulle → la vidéo finale montre la bulle exactement là où elle était, voix synchro ; la barre est sur l'écran du portable et n'apparaît pas dans la vidéo.
  - Pause 5 s puis reprise → la pause est absente, durée = temps enregistré.
  - Blur pendant l'enregistrement (raccourci) → passe en pause, tracer une zone sur un texte, reprendre → dans la vidéo, le texte est illisible **dès la première image** du segment suivant ; le cadre pointillé n'est pas lisible.
  - Zone sur l'écran du portable → bulle bloquée dans la zone ; vidéo à la taille de la zone.
  - Fenêtre (un terminal) → vidéo = rectangle du terminal.
  - Webcam seule → vidéo webcam 1280×720 avec flou, pas de fichier `_webcam`.
  - Son de l'ordinateur activé → une vidéo YouTube jouée s'entend en plus du micro.
  - `_webcam.mp4` : même durée que la vidéo principale (± 0.2 s), voix synchro.
  - `kill -9` de l'appli en cours d'enregistrement → relance → bandeau de reprise → Finaliser → MP4 produit, dossier de session supprimé.
  - Débrancher l'écran HDMI, refaire un plein écran → barre cachée (réglage par défaut), pilotage par raccourcis et tray.
  - `top` pendant un enregistrement plein écran : Claude Code reste fluide ; noter la charge CPU.
- [ ] **Step 6:** Commit `feat: barre de commandes, raccourcis, câblage complet`.

---

### Task 13: Lanceur

**Files:**
- Create: `scripts/install-desktop-entry.sh`, `README.md`

- [ ] **Step 1:** `scripts/install-desktop-entry.sh` : `npm run build`, puis écrit `~/.local/share/applications/my-loom.desktop` (`Exec=` lance `npx electron-vite preview` dans le dossier du projet, `Icon=` `resources/tray-rec.png`, `Categories=AudioVideo;`).
- [ ] **Step 2:** `README.md` : lancement, raccourcis par défaut, emplacement des fichiers, installation de l'extension (renvoi vers son plan/README).
- [ ] **Step 3:** Vérifier : « my-loom » apparaît dans le menu Cinnamon et se lance. `npm test` → tout passe, `npm run typecheck` → 0 erreur.
- [ ] **Step 4:** Commit `chore: lanceur de bureau et README`.
