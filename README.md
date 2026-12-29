# LoonyRec

A personal Loom-style screen recorder for Linux/X11. It records full screen, a window or an area, with a webcam bubble that can blur its background (strength set with a slider under "Blur background"), the microphone and system audio, and blurred areas (Blur). Output is MP4. Everything stays on your machine: no account, no cloud (LoonyRec only contacts GitHub, to look for updates).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/editor-dark.png">
    <img src="screenshots/editor-light.png" width="860" alt="The LoonyRec editor: a demo recording with a camera bubble and blurred email addresses, above a timeline with one removed part and an outro">
  </picture>
  <br><em>The editor: cut, reorder, add an intro or an outro</em>
</p>

<p align="center">
  <img src="screenshots/home-dark.png" width="340" alt="The home screen in the dark theme: camera, bubble shape, microphone, recording mode and Start button">
  &nbsp;&nbsp;
  <img src="screenshots/home-light.png" width="340" alt="The same home screen in the light theme">
  <br><em>The home screen, in the dark and light themes</em>
</p>

## Requirements

- Linux with X11 (tested on Linux Mint 22 Cinnamon)
- `ffmpeg`, `pactl`, `xdotool`, `xwininfo`, `setpriv`
  - `setpriv` (util-linux package) ties the ffmpeg processes to the app: if the app crashes, capture stops and any running assembly is killed. Without it the app still works, but an ffmpeg process could outlive a crash (a warning is logged).
- Node.js and npm

## Installation

```sh
npm install
# If the Electron binary was not downloaded:
node node_modules/electron/install.js
```

## Running

- `npm run dev`: development mode.
- `npm start`: runs the built app (run `npm run build` first).
- `scripts/install-desktop-entry.sh`: builds the app and installs a "LoonyRec" launcher in the applications menu (`~/.local/share/applications/LoonyRec.desktop`). Safe to run again. The launcher remembers the folder of the Node.js version in use: **run the script again after changing Node versions** (nvm, upgrade), otherwise the launcher no longer starts.
- `npm run dist:appimage`: builds `dist/LoonyRec-<version>-x86_64.AppImage` (and its `.sha256`, used by updates), a single file that runs without Node.js or the source folder (`chmod +x`, then double-click it or run `./LoonyRec-…AppImage`). The system tools listed under Requirements (`ffmpeg`, `pactl`, `xdotool`, `xwininfo`, `setpriv`) are still needed. It also needs `libfuse2` (package `libfuse2t64` on Mint 22 / Ubuntu 24.04); without it, run it with `--appimage-extract-and-run`. Settings and sessions are shared with the development version (`~/.config/LoonyRec/`).
- **Screens**: the screen layout is read at startup. After plugging in or unplugging a screen, **restart the app**.

## Language, theme, menu and version

- **Language**: English (en_US) by default; French (fr_FR) and Spanish (es_ES) can be picked in Settings → Language. The change applies as soon as the settings are saved, without restarting. All texts live in `src/shared/i18n.ts` (a test checks that the three languages have the same keys).
- **Theme**: Settings → Theme: same as the system (default), light or dark. The control bar and the areas drawn over the screen while recording always stay dark.
- **Menu**: File only (About LoonyRec, Quit `Ctrl+Q`). In development (`npm run dev`), a View menu adds reload and developer tools.
- **About**: File → About, or the link under Start and at the bottom of Settings: version, updates, what's new, links to the GitHub repository and the changelog.

## Updates

LoonyRec looks for a new version on GitHub when it starts and once a day (this can be turned off in About). A notification announces each new version once, never during a recording. In About, **Update** downloads the new AppImage, checks its SHA-256 and puts it in place of the current one, under the same file name; **Restart now** opens it. When LoonyRec runs from source (`npm start`), the button opens the download page instead.

### Releasing

The app reads the public GitHub API: the repository must be public.

1. Set the version in `package.json` (`npm version <version> --no-git-tag-version`) and add its section at the top of `CHANGELOG.md`: `## <version> (<date>)`.
2. `npm run dist:appimage` writes `dist/LoonyRec-<version>-x86_64.AppImage` and its `.sha256`; `npm run dist:extension` writes `dist/LoonyRec-Blur-Browser-Extension-<version>.zip`.
3. Create the GitHub release `v<version>`, not a draft or pre-release, with the three files, and the notes under exactly `## What's new`. Without the `.sha256`, the app refuses to update.

## Default shortcuts

Can be changed in Settings. A shortcut must include Ctrl, Alt or Super (Shift alone is not enough, it would get in the way of typing), except for keys F1 to F24. While a shortcut is being entered in Settings, the app's shortcuts are suspended.

| Action | Shortcut |
| --- | --- |
| Start / stop | `CommandOrControl+Shift+R` |
| Pause / resume | `CommandOrControl+Shift+P` |
| Blur | `CommandOrControl+Shift+B` |
| Hide / show the camera bubble | `CommandOrControl+Shift+C` |

## While recording

- **Control bar** (Pause/Resume, Blur, Stop): it is placed outside the recorded area (on another screen, or next to the area on the same screen), so it does not appear in the video. Drag it by its left part (handle, red dot, duration) to move it; the chosen position is reused for the next recordings until the app is closed. Careful: if you drag it into the recorded area, it will be in the video.
- **No room outside the recorded area** (full screen with a single screen, for example): it depends on the "When the bar cannot go on another screen" setting:
  - "Hide the bar" (default): no bar; use the shortcuts or the menu of the LoonyRec icon in the notification area (Pause/Resume, Blur, Stop);
  - "Compact bar": a small icon bar in the bottom-right corner of the recorded area. It **appears in the video**.
- The notification area icon is there for the whole recording, whatever the bar setting.

## Closing the window

Closing the LoonyRec window keeps the app running in the notification area: the camera bubble disappears and the camera is released, and the global shortcuts still work. **Open LoonyRec** in the icon's menu (or starting LoonyRec again) brings the window and the bubble back; **Quit** in the same menu, or `Ctrl+Q` in the window, closes the app. Only one LoonyRec runs at a time.

## Microphone level

**Settings → Microphone** sets the gain added to the microphone, from -12 to +30 dB (+11 dB by default, which brings a quiet USB microphone to a normal level). It is applied while recording, so a change only affects the next recordings. Peaks are limited to about -1 dB so a loud voice does not clip. The computer audio is never amplified, and the microphone volume of the system is not touched. At 0 dB the sound is recorded as is.

## Files

- Final videos go to the output folder, `~/Desktop` by default, which can be changed in Settings. Names: `LoonyRec_YYYY-MM-DD_HH-MM-SS.mp4` (and `..._webcam.mp4` for the webcam).
- Raw session files are written as recording goes in `~/.config/LoonyRec/sessions/<id>/` (a folder only you can read). On the first launch under the LoonyRec name, settings and unfinished sessions from the old `~/.config/my-loom/` folder are picked up automatically. **Raw files are not blurred**: Blur areas are only applied during assembly. They are deleted once the final MP4 files are written; if assembly fails they are kept (finalize or delete them from the home window).
- Crash recovery: if the app stops during a recording, the raw files stay in place and the session can be recovered from the home window. A session with no segment at all (stopped right after the countdown) is deleted at startup.
- Assembly: if the hardware encoder (VAAPI) fails, assembly is automatically retried with software encoding (libx264).

## Editing after recording

On the "Video ready" screen, **Publish to YouTube** shows the video in its folder and opens YouTube's upload page in your browser: drag the file onto the page. You sign in on YouTube itself; LoonyRec never accesses your Google account.

On the same screen, **Edit** opens a simple editor for the video you just recorded (only that one: it is not available for older files). The camera bubble is hidden while the editor is open and comes back when you leave it.

- **Split here** (`S`) cuts the video at the playhead. Click a part (or move the playhead into it) and press **Delete** to remove it, **Restore** to bring it back. The two handles at the ends of the timeline trim the start and the end.
- **Space** plays or pauses (removed parts are skipped, as in the final video), the arrow keys move the playhead by 0.1 s (1 s with Shift), `Ctrl+Z` / `Ctrl+Shift+Z` undo and redo.
- Under the timeline, the **waveform** shows the sound level: silences are flat, a hand clap is a tall thin spike, so you can see where to cut. It is read from the video's audio with ffmpeg when the editor opens (a few seconds for a long video).
- **Zoom** (the − / + buttons, the slider, `+` / `-`, or `Ctrl` + wheel on the timeline) enlarges the timeline and the waveform together, up to ×32, with a time ruler above them; `0` or **Show all** goes back to the whole video. While zoomed, the wheel scrolls sideways, the thin strip above shows which part of the video is displayed (press it, or the time ruler, to move the playhead there), and the view follows the playhead during playback.
- **Moving a part**: drag it along the bar; a yellow mark shows where it will land, `Esc` puts it back. Split first to move only a piece of a video, even between two others. When there are several parts, drag on the waveform or the ruler to scrub.
- **+ Videos at the start** / **+ Videos at the end** adds other video files (mp4, mov, m4v, webm or mkv) to the timeline: an intro, an outro, a template. Several can be picked at once, or dropped on the editor from the file manager (they go at the end); they are sorted by name. Its parts are shown in another colour and can be split, deleted and trimmed like the recording; **Remove this video** (shown when the playhead is in it) takes it out again, with all its parts, and `Ctrl+Z` brings it back. Playback goes from one video to the next. In the export, an added video is scaled to the size of the recording without distortion (black bars when the shapes differ), at 30 fps; a video without sound gets silence. The preview plays what Chromium can read (H.264, VP8/VP9, AV1): a file it cannot play still exports, as long as ffmpeg reads it.
- **Volume** sets the sound level of the whole result, from 0% (muted) to 400% (100% = unchanged), and is heard in the preview. Above 100%, peaks are limited to about -1 dB so they do not clip.
- **File name**, next to Export, is the name of the new file (`..._edited` unless you change it). If that name is already taken, a number is added.
- **Export** writes a new file next to the original, `..._edited.mp4` (then `_edited-2`, `_edited-3`…, never overwriting anything). The original is left untouched. If a separate webcam file exists, it is cut the same way (`..._webcam_edited.mp4`, or `<name>_webcam.mp4` with a chosen name); added videos are not in it, and it is not written when every part of the recording was removed.
- Cuts are exact to the frame: the export re-encodes the video (same encoder as the assembly, with the same fallback to software encoding), so it takes a bit of time.
- Out of scope: titles, transitions, music, zooming into the picture, automatic detection of silences or claps.

### Editing without a recording

**Edit videos**, under Start on the home screen, opens the same editor empty: drop video files on it or choose them, reorder, cut and export. The result goes in the recordings folder (`LoonyRec_<date>_edited.mp4` unless you name it), at the size of the first video kept; the others are fitted to it without distortion. The files themselves are never changed.

## Blur

Two modes:

- **Screen areas**: rectangles whose content is pixelated then blurred (block size proportional to the area). Their dotted frames stay visible on screen during the recording; they are filmed but, being inside the area, only show up in the video as an unreadable blurred trace. Blur pauses the recording while the areas are edited, so no unblurred frame gets out. Starting is not possible while an area selection or a Blur edit is open. When the recording stops, the areas disappear from the screen and are not reused for the next recording.
- **"LoonyRec Blur" Chromium extension**: blurs page elements (see the next section).

The camera bubble can also blur its own background (home screen). Two cut-out qualities: **Standard** uses MediaPipe's `selfie_segmenter` model; **High** uses MediaPipe's `selfie_multiclass_256x256` model (Google, Apache-2.0), which cuts hair and background objects more cleanly at the cost of a few frames per second. If the High model cannot load, the bubble falls back to Standard.

The bubble shape (circle, squircle, portrait 9:16, landscape 16:9) and an optional coloured outline are set on the home screen; both show in the main video, not in the separate `_webcam.mp4`.

Resize the bubble with the mouse wheel or its handle: its longest side goes from 120 to 720 pixels, within the recorded area. The camera films in 1280×720; in **Webcam only** mode it switches to 1920×1080 if it can do so at 24 frames per second or more.

The **Cut-out** shape removes the background: only you are shown, directly over the screen content, in a transparent 16:9 window (no outline, no blur; High quality recommended). During a recording, clicks go through the silhouette so the filmed app stays usable, so place it before you start; it can be moved again while paused. As an MP4 cannot hold transparency, the separate `_webcam.mp4` (and the Webcam only mode) gets the full camera picture, blurred if background blur is on.

## Blur extension

It works in Chromium-based browsers (Chrome, Brave, Edge, Chromium…).

1. Download `LoonyRec-Blur-Browser-Extension-<version>.zip` from the [latest release](https://github.com/Poukame/LoonyRec/releases/latest) and unzip it somewhere it can stay: the browser reads the extension from that folder every time it starts.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `LoonyRec-Blur` folder.
3. `Alt+Shift+B` (or a click on the icon) opens the toolbar: clicking an element blurs it, clicking it again removes the blur, "Clear" removes everything, "Done" or Esc closes the toolbar and keeps the blurs. Blurs are remembered per page for the browser session.

The browser does not update an extension installed this way: to update it, replace the contents of the folder with those of the new zip, then click the reload button in `chrome://extensions`. To build it from source: `npm run build:ext` writes `extension/dist/`, `npm run dist:extension` also makes the zip in `dist/`.

The blur is applied through a style sheet injected as soon as the page starts loading: an element that the page renders again is blurred as soon as it appears.

Limitations: sites drawn in a `<canvas>` cannot be blurred element by element, and content inside a shadow DOM is not handled. In selection mode, clicks are intercepted in the capture phase on `window`; a capture listener that the page registered on `window` earlier cannot be fully blocked.

## Development

- `MYLOOM_FAKE_MEDIA=1`: fake camera and microphone (development only).
- `npm test`: unit and integration tests (vitest).
- `npm run typecheck`: TypeScript checks.

## License

LoonyRec is free software, released under the [GNU General Public License v3.0 or later](LICENSE).
