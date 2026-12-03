import { run } from './exec';

/**
 * Lancement d'ffmpeg lié à la vie de l'appli (`setpriv --pdeathsig`, util-linux).
 *
 * PR_SET_PDEATHSIG est envoyé à chaque fois que le *thread* parent meurt : un enfant direct de l'appli
 * (des dizaines de threads) reçoit donc le signal plusieurs fois quand elle est tuée, et ffmpeg traite
 * un second SIGINT comme « sortie immédiate » (fichier non finalisé). Pour un arrêt propre, ffmpeg est
 * l'enfant d'un `sh` intermédiaire (un seul thread) : l'appli meurt → `sh` reçoit SIGKILL → ffmpeg
 * reçoit un seul SIGINT et finalise son fichier. stdin (commande « q ») et stderr sont hérités.
 */
export interface Launch { bin: string; args: string[] }

/** `sig` : signal reçu par ffmpeg une seule fois à la mort de l'appli ('INT' = arrêt propre, 'KILL'). */
export function parentDeathLaunch(ffmpegArgs: string[], sig: 'INT' | 'KILL'): Launch {
  return {
    bin: 'setpriv',
    // `; exit $?` empêche sh de remplacer son processus par la commande (il doit rester le parent).
    args: ['--pdeathsig', 'KILL', 'sh', '-c', `setpriv --pdeathsig ${sig} -- "$@"; exit $?`, 'sh', 'ffmpeg', ...ffmpegArgs],
  };
}

/** setpriv --pdeathsig est-il utilisable ? */
export function canUseParentDeathSignal(): Promise<boolean> {
  return run('setpriv', ['--pdeathsig', 'INT', 'true']).then(() => true, () => false);
}
