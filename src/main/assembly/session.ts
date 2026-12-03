import { probeMedia, type MediaInfo } from '../system/ffprobe';
import type { SessionJournal } from '../session/store';
import { buildAssemblyArgs, segmentDurationSec } from './args';
import { toAssemblyInputs } from './inputs';
import { runAssembly } from './run';

export interface AssembleDeps {
  probe(path: string): Promise<MediaInfo>;
  run(args: string[], totalSec: number, onProgress: (ratio: number) => void): Promise<void>;
}

const MAIN_WEIGHT_WITH_WEBCAM = 0.7;

/**
 * Assemble une session (enregistrement arrêté ou interrompu) : vidéo principale puis fichier webcam,
 * progression pondérée 0.7 / 0.3 (1.0 sans webcam).
 */
export async function assembleJournal(
  journal: SessionJournal,
  dir: string,
  onProgress: (ratio: number) => void,
  deps: AssembleDeps = { probe: probeMedia, run: runAssembly },
): Promise<{ mainPath: string; webcamPath: string | null }> {
  const { main, webcam } = await toAssemblyInputs(journal, dir, deps.probe);
  const totalSec = main.segments.reduce((t, s) => t + segmentDurationSec(s), 0);
  const mainArgs = buildAssemblyArgs(main); // lève s'il n'y a aucun segment lisible
  const wMain = webcam ? MAIN_WEIGHT_WITH_WEBCAM : 1;
  await deps.run(mainArgs, totalSec, (r) => onProgress(r * wMain));
  if (!webcam) return { mainPath: main.outPath, webcamPath: null };
  await deps.run(buildAssemblyArgs(webcam), totalSec, (r) => onProgress(wMain + r * (1 - wMain)));
  return { mainPath: main.outPath, webcamPath: webcam.outPath };
}
