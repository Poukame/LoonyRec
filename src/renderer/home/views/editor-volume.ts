/** Volume of the editor's preview. */
export interface PreviewVolume {
  /** 0 = muted, 100 = unchanged, above = amplified. */
  set(percent: number): void;
  destroy(): void;
}

/**
 * A <video> cannot play louder than its file, so its sound goes through Web Audio once the volume is raised:
 * a gain, then a limiter close to the one of the export. Up to 100 % the element's own volume is enough.
 */
export function createVolume(video: HTMLVideoElement): PreviewVolume {
  let audio: { context: AudioContext; gain: GainNode } | null = null;

  const amplifier = (): { context: AudioContext; gain: GainNode } => {
    if (audio) return audio;
    const context = new AudioContext();
    const gain = context.createGain();
    const limiter = new DynamicsCompressorNode(context, { threshold: -1, knee: 0, ratio: 20, attack: 0.002, release: 0.05 });
    context.createMediaElementSource(video).connect(gain).connect(limiter).connect(context.destination);
    audio = { context, gain };
    return audio;
  };

  return {
    set(percent) {
      video.volume = Math.min(percent, 100) / 100;
      if (percent > 100 || audio) amplifier().gain.gain.value = Math.max(percent, 100) / 100;
    },
    destroy() {
      void audio?.context.close().catch(() => undefined);
      audio = null;
    },
  };
}
