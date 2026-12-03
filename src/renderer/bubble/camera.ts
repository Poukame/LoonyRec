/** Caméra de la bulle : ouverture, perte (piste terminée) et réouverture, sans dépendance au DOM. */

export interface TrackLike {
  readyState: string;
  onended: ((ev: Event) => unknown) | null;
  stop(): void;
  getSettings(): { deviceId?: string };
}
export interface StreamLike {
  getVideoTracks(): TrackLike[];
  getTracks(): TrackLike[];
}

export interface CameraDeps {
  open(deviceId: string): Promise<StreamLike>;
  /** Branche le flux (vidéo + boucle de rendu) ; rejette si la lecture échoue. */
  attach(stream: StreamLike): Promise<void>;
  /** Arrête la boucle de rendu et débranche la vidéo (plus d'image figée). */
  detach(): void;
  /** La caméra filme : la bulle peut être affichée. */
  ready(deviceId: string): void;
  /** Caméra perdue (débranchée, refusée) : elle est déjà libérée. */
  lost(): void;
}

export interface Camera {
  /** null libère la caméra ; un id la (ré)ouvre sauf si elle filme déjà. */
  set(deviceId: string | null): void;
  /** Une piste vidéo en direct existe (condition pour enregistrer un segment). */
  isLive(): boolean;
}

export function createCamera(deps: CameraDeps): Camera {
  let stream: StreamLike | null = null;
  let generation = 0; // invalide les ouvertures devenues obsolètes

  const liveTrack = (): TrackLike | null => {
    const t = stream?.getVideoTracks()[0];
    return t && t.readyState === 'live' ? t : null;
  };

  const stop = (): void => {
    generation++;
    deps.detach();
    stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    stream = null;
  };

  const start = async (deviceId: string): Promise<void> => {
    stop();
    const gen = generation;
    try {
      const s = await deps.open(deviceId);
      if (gen !== generation) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s;
      const track = s.getVideoTracks()[0];
      if (!track) throw new Error('aucune piste vidéo');
      track.onended = () => {
        if (gen !== generation) return;
        console.warn('[bubble] piste caméra terminée');
        stop();
        deps.lost();
      };
      await deps.attach(s);
      if (gen !== generation) return;
      deps.ready(deviceId);
    } catch (e) {
      if (gen !== generation) return;
      console.error('[bubble] ouverture de la caméra :', e);
      stop();
      deps.lost();
    }
  };

  return {
    set(deviceId) {
      if (deviceId === null) { stop(); return; }
      const t = liveTrack();
      if (!t || t.getSettings().deviceId !== deviceId) void start(deviceId);
    },
    isLive: () => liveTrack() !== null,
  };
}
