/** Gain added to the microphone while recording, in whole dB (Settings → Microphone). */
export const MIC_GAIN_MIN = -12;
export const MIC_GAIN_MAX = 30;
/** Brings a typical USB microphone (average -34 dB, peak -12 dB) to a normal level (-23 dB, -1 dB). */
export const MIC_GAIN_DEFAULT = 11;

export function isMicGain(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= MIC_GAIN_MIN && v <= MIC_GAIN_MAX;
}

export const micGainLabel = (db: number): string => `${db > 0 ? '+' : ''}${db} dB`;
