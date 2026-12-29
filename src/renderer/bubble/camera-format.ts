/** Resolution asked of the camera: 720p for the bubble, 1080p when the camera is the video itself ("Webcam only"). */
export interface Format { width: number; height: number }
export const HD: Format = { width: 1280, height: 720 };
export const FULL_HD: Format = { width: 1920, height: 1080 };

/** Below this, a camera that reaches 1080p only by slowing down goes back to 720p. */
export const MIN_FPS = 24;

export const videoConstraints = (deviceId: string | undefined, fullHd: boolean): MediaTrackConstraints => {
  const f = fullHd ? FULL_HD : HD;
  return {
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    width: { ideal: f.width }, height: { ideal: f.height }, frameRate: { ideal: 30 },
  };
};

export type FormatTrack = Pick<MediaStreamTrack, 'applyConstraints' | 'getSettings'>;

/** Switches a running camera to the wanted format; returns the size to render and record (never an enlarged picture). */
export async function applyFormat(track: FormatTrack, fullHd: boolean): Promise<Format> {
  const { deviceId } = track.getSettings();
  await track.applyConstraints(videoConstraints(deviceId, fullHd));
  if (!fullHd) return HD;
  const s = track.getSettings();
  const bigEnough = (s.width ?? 0) >= FULL_HD.width && (s.height ?? 0) >= FULL_HD.height;
  if (bigEnough && (s.frameRate ?? 30) >= MIN_FPS) return FULL_HD;
  await track.applyConstraints(videoConstraints(deviceId, false));
  return HD;
}
