import { expect, test, vi } from 'vitest';
import { FULL_HD, HD, applyFormat, videoConstraints } from '../../src/renderer/bubble/camera-format';

/** A camera able to deliver `max` at `fps`. */
function fakeTrack(max: { width: number; height: number }, fps = 30) {
  let settings: MediaTrackSettings = { deviceId: 'cam', ...HD, frameRate: 30 };
  const applyConstraints = vi.fn(async (c?: MediaTrackConstraints) => {
    const width = Math.min((c!.width as { ideal: number }).ideal, max.width);
    const height = Math.min((c!.height as { ideal: number }).ideal, max.height);
    settings = { deviceId: 'cam', width, height, frameRate: height >= 1080 ? fps : 30 };
  });
  return { applyConstraints, getSettings: () => settings };
}

test('1080p when the camera delivers it, 720p again afterwards', async () => {
  const t = fakeTrack(FULL_HD);
  expect(await applyFormat(t, true)).toEqual(FULL_HD);
  expect(await applyFormat(t, false)).toEqual(HD);
  expect(t.getSettings()).toMatchObject(HD);
});
test('a 720p camera stays at 720p: the picture is not enlarged', async () => {
  expect(await applyFormat(fakeTrack(HD), true)).toEqual(HD);
});
test('a camera too slow in 1080p goes back to 720p', async () => {
  const t = fakeTrack(FULL_HD, 5);
  expect(await applyFormat(t, true)).toEqual(HD);
  expect(t.getSettings()).toMatchObject({ ...HD, frameRate: 30 });
});
test('the chosen camera is always named in the request', async () => {
  const t = fakeTrack(FULL_HD);
  await applyFormat(t, true);
  expect(t.applyConstraints).toHaveBeenCalledWith(videoConstraints('cam', true));
  expect(videoConstraints('cam', false)).toMatchObject({ deviceId: { exact: 'cam' }, width: { ideal: 1280 } });
});
