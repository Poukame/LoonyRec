import { rename, rm } from 'node:fs/promises';
import { probeMedia, type MediaInfo } from '../system/ffprobe';
import type { SessionJournal } from '../session/store';
import { buildAssemblyArgs, segmentDurationSec, type AssemblyInput } from './args';
import { toAssemblyInputs } from './inputs';
import { runAssembly } from './run';

export interface AssembleDeps {
  probe(path: string): Promise<MediaInfo>;
  run(args: string[], totalSec: number, onProgress: (ratio: number) => void): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** L'assemblage a été interrompu volontairement (fermeture de l'appli) : pas de nouvel essai. */
  aborted(): boolean;
}

const defaultDeps: AssembleDeps = {
  probe: probeMedia,
  run: (args, totalSec, onProgress) => runAssembly(args, totalSec, onProgress),
  rename,
  remove: (p) => rm(p, { force: true }),
  aborted: () => false,
};

const MAIN_WEIGHT_WITH_WEBCAM = 0.7;

/** Noms finaux et noms temporaires (écrits par ffmpeg, renommés seulement après succès). */
export function outputPaths(outputBase: string): { main: string; webcam: string; mainPart: string; webcamPart: string } {
  return {
    main: `${outputBase}.mp4`,
    webcam: `${outputBase}_webcam.mp4`,
    mainPart: `${outputBase}.part.mp4`,
    webcamPart: `${outputBase}_webcam.part.mp4`,
  };
}

/**
 * Assemble une session (enregistrement arrêté ou interrompu) : vidéo principale puis fichier webcam,
 * progression pondérée 0.7 / 0.3 (1.0 sans webcam). ffmpeg écrit dans des fichiers `.part.mp4` ;
 * les noms finaux n'apparaissent qu'une fois les deux fichiers complets. En cas d'échec (ou
 * d'interruption), les `.part.mp4` sont supprimés et l'erreur est propagée.
 * Un encodage h264_vaapi en échec est relancé une fois en libx264 (logiciel), qui sert alors aussi
 * pour le fichier suivant : un pilote VAAPI cassé ne doit pas rendre la session irrécupérable.
 */
export async function assembleJournal(
  journal: SessionJournal,
  dir: string,
  onProgress: (ratio: number) => void,
  deps: Partial<AssembleDeps> = {},
): Promise<{ mainPath: string; webcamPath: string | null }> {
  const d = { ...defaultDeps, ...deps };
  const paths = outputPaths(journal.outputBase);
  const { main, webcam } = await toAssemblyInputs(journal, dir, d.probe);
  const totalSec = main.segments.reduce((t, s) => t + segmentDurationSec(s), 0);
  buildAssemblyArgs({ ...main, outPath: paths.mainPart }); // lève s'il n'y a aucun segment lisible
  const parts = webcam ? [paths.mainPart, paths.webcamPart] : [paths.mainPart];
  const wMain = webcam ? MAIN_WEIGHT_WITH_WEBCAM : 1;
  let software = false;
  const encode = async (input: AssemblyInput, outPath: string, progress: (r: number) => void): Promise<void> => {
    const encoder = software ? 'libx264' : input.encoder;
    try {
      await d.run(buildAssemblyArgs({ ...input, encoder, outPath }), totalSec, progress);
    } catch (e) {
      if (encoder !== 'h264_vaapi' || d.aborted()) throw e;
      console.warn('[assembly] échec en h264_vaapi, nouvel essai en libx264 :', e);
      software = true;
      await d.remove(outPath).catch(() => undefined);
      await d.run(buildAssemblyArgs({ ...input, encoder: 'libx264', outPath }), totalSec, progress);
    }
  };
  try {
    await encode(main, paths.mainPart, (r) => onProgress(r * wMain));
    if (webcam) await encode(webcam, paths.webcamPart, (r) => onProgress(wMain + r * (1 - wMain)));
    await d.rename(paths.mainPart, paths.main);
    if (webcam) await d.rename(paths.webcamPart, paths.webcam);
  } catch (e) {
    for (const p of parts) await d.remove(p).catch(() => undefined);
    throw e;
  }
  return { mainPath: paths.main, webcamPath: webcam ? paths.webcam : null };
}
