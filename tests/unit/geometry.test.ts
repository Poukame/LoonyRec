import { describe, expect, test } from 'vitest'
import {
  clampRectInside, evenRect, fitWithin1080, intersect, placeControlBar, toLocalRect, unionRect
} from '../../src/shared/geometry'

const screen = { x: 0, y: 0, w: 1920, h: 1080 }
const one = [{ id: 1, bounds: screen, internal: true, label: '' }]

describe('geometry', () => {
  test('intersect', () => {
    expect(intersect({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toEqual({ x: 5, y: 5, w: 5, h: 5 })
    expect(intersect({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 5, h: 5 })).toBeNull()
  })
  test('unionRect', () => expect(unionRect([{ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 5, w: 10, h: 10 }])).toEqual({ x: 0, y: 0, w: 30, h: 15 }))
  test('evenRect rounds down to even', () => expect(evenRect({ x: 3, y: 5, w: 301, h: 199 })).toEqual({ x: 3, y: 5, w: 300, h: 198 }))
  test('clampRectInside moves inside', () => expect(clampRectInside({ x: 1900, y: -10, w: 200, h: 200 }, screen)).toEqual({ x: 1720, y: 0, w: 200, h: 200 }))
  test('clampRectInside shrinks when too big', () => expect(clampRectInside({ x: 0, y: 0, w: 300, h: 300 }, { x: 10, y: 10, w: 200, h: 100 })).toEqual({ x: 10, y: 10, w: 100, h: 100 }))
  test('toLocalRect clips to capture', () => expect(toLocalRect({ x: 1900, y: 100, w: 100, h: 50 }, screen)).toEqual({ x: 1900, y: 100, w: 20, h: 50 }))
  test('toLocalRect offsets into capture', () => expect(toLocalRect({ x: 2000, y: 100, w: 100, h: 50 }, { x: 1920, y: 0, w: 1920, h: 1080 })).toEqual({ x: 80, y: 100, w: 100, h: 50 }))
  test('toLocalRect expands odd edges outward', () => expect(toLocalRect({ x: 101, y: 51, w: 100, h: 50 }, screen)).toEqual({ x: 100, y: 50, w: 102, h: 52 }))
  test('toLocalRect ignores zones outside or tiny', () => {
    expect(toLocalRect({ x: 5000, y: 0, w: 10, h: 10 }, screen)).toBeNull()
    expect(toLocalRect({ x: 10, y: 10, w: 5, h: 40 }, screen)).toBeNull()
  })
  test('toLocalRect grows a thin right-edge sliver inward to 8px', () => expect(toLocalRect({ x: 1916, y: 0, w: 100, h: 100 }, screen)).toEqual({ x: 1912, y: 0, w: 8, h: 100 }))
  test('toLocalRect grows a thin bottom-edge sliver inward to 8px', () => expect(toLocalRect({ x: 0, y: 1076, w: 100, h: 100 }, screen)).toEqual({ x: 0, y: 1072, w: 100, h: 8 }))
  test('toLocalRect grows a thin top-edge sliver inward to 8px', () => expect(toLocalRect({ x: 0, y: -96, w: 100, h: 100 }, screen)).toEqual({ x: 0, y: 0, w: 100, h: 8 }))
  test('toLocalRect clips zone left of / above capture', () => expect(toLocalRect({ x: -50, y: -30, w: 200, h: 100 }, screen)).toEqual({ x: 0, y: 0, w: 150, h: 70 }))
  test('toLocalRect with odd capture offset', () => expect(toLocalRect({ x: 2001, y: 51, w: 100, h: 50 }, { x: 1921, y: 1, w: 800, h: 600 })).toEqual({ x: 80, y: 50, w: 100, h: 50 }))
  test('toLocalRect 7 vs 8 drawn-size boundary', () => {
    expect(toLocalRect({ x: 100, y: 100, w: 7, h: 50 }, screen)).toBeNull()
    expect(toLocalRect({ x: 100, y: 100, w: 8, h: 50 }, screen)).not.toBeNull()
    expect(toLocalRect({ x: 100, y: 100, w: 50, h: 7 }, screen)).toBeNull()
    expect(toLocalRect({ x: 100, y: 100, w: 50, h: 8 }, screen)).not.toBeNull()
  })
  test('fitWithin1080 keeps 1080p', () => expect(fitWithin1080(1920, 1080)).toEqual({ w: 1920, h: 1080 }))
  test('fitWithin1080 downsizes 1440p', () => expect(fitWithin1080(2560, 1440)).toEqual({ w: 1920, h: 1080 }))
  test('fitWithin1080 never upscales, evens', () => expect(fitWithin1080(801, 601)).toEqual({ w: 800, h: 600 }))
  test('placeControlBar uses the other display', () => {
    const d = [
      { id: 1, bounds: screen, internal: false, label: 'HDMI-1' },
      { id: 2, bounds: { x: 1920, y: 0, w: 1920, h: 1080 }, internal: true, label: 'eDP-1' }
    ]
    expect(placeControlBar(d, screen, { w: 300, h: 48 })).toEqual({ x: 1920 + 810, y: 1080 - 48 - 40 })
  })
  test('placeControlBar returns null when single display is captured', () => expect(placeControlBar(one, screen, { w: 300, h: 48 })).toBeNull())
  test('placeControlBar goes below a zone on the same display', () => expect(placeControlBar(one, { x: 100, y: 100, w: 800, h: 500 }, { w: 300, h: 48 })).toEqual({ x: 350, y: 616 }))
  test('placeControlBar goes above when no room below', () => expect(placeControlBar(one, { x: 100, y: 500, w: 800, h: 560 }, { w: 300, h: 48 })).toEqual({ x: 350, y: 436 }))
  test('placeControlBar webcam mode uses first display bottom-centre', () => expect(placeControlBar(one, null, { w: 300, h: 48 })).toEqual({ x: 810, y: 992 }))
})
