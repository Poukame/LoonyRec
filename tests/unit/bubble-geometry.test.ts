import { describe, expect, test } from 'vitest'
import {
  BUBBLE_MAX_SIZE, BUBBLE_MIN_SIZE, bubbleDims, constrainBubble, dragBubble, dragRect, resizeBubble
} from '../../src/shared/geometry'

const screen = { x: 0, y: 0, w: 1920, h: 1080 }
const right = { x: 1920, y: 0, w: 1920, h: 1080 }

describe('bubble geometry', () => {
  test('size bounds are 120–720', () => {
    expect(BUBBLE_MIN_SIZE).toBe(120)
    expect(BUBBLE_MAX_SIZE).toBe(720)
  })
  test('resizeBubble grows by delta around the centre', () =>
    expect(resizeBubble({ x: 100, y: 200, size: 220 }, 20, screen)).toEqual({ x: 90, y: 190, size: 240 }))
  test('resizeBubble shrinks by a negative delta around the centre', () =>
    expect(resizeBubble({ x: 100, y: 200, size: 220 }, -20, screen)).toEqual({ x: 110, y: 210, size: 200 }))
  test('resizeBubble never goes below 120', () =>
    expect(resizeBubble({ x: 100, y: 200, size: 130 }, -20, screen)).toEqual({ x: 105, y: 205, size: 120 }))
  test('resizeBubble never goes above 720', () =>
    expect(resizeBubble({ x: 100, y: 200, size: 710 }, 20, screen)).toEqual({ x: 95, y: 195, size: 720 }))
  test('resizeBubble rounds fractional deltas', () =>
    expect(resizeBubble({ x: 100, y: 100, size: 200 }, 7.6, screen)).toEqual({ x: 96, y: 96, size: 208 }))
  test('resizeBubble pushes the grown bubble back inside the bounds', () =>
    expect(resizeBubble({ x: 1700, y: 860, size: 200 }, 40, screen)).toEqual({ x: 1680, y: 840, size: 240 }))
  test('resizeBubble shrinks to fit a constraint smaller than the bubble', () =>
    expect(resizeBubble({ x: 10, y: 10, size: 200 }, 20, { x: 0, y: 0, w: 300, h: 150 })).toEqual({ x: 0, y: 0, size: 150 }))

  test('dragBubble places the bubble at cursor minus grab offset', () =>
    expect(dragBubble({ x: 500, y: 400 }, { x: 30, y: 40 }, 220, screen)).toEqual({ x: 470, y: 360, size: 220 }))
  test('dragBubble keeps the bubble inside the bounds', () =>
    expect(dragBubble({ x: 5, y: 1075 }, { x: 110, y: 110 }, 220, screen)).toEqual({ x: 0, y: 860, size: 220 }))
  test('dragBubble works on a screen with an offset origin', () =>
    expect(dragBubble({ x: 3830, y: 10 }, { x: 0, y: 0 }, 200, right)).toEqual({ x: 3640, y: 10, size: 200 }))
  test('dragBubble respects a capture-zone constraint', () =>
    expect(dragBubble({ x: 50, y: 50 }, { x: 10, y: 10 }, 200, { x: 300, y: 200, w: 800, h: 600 })).toEqual({ x: 300, y: 200, size: 200 }))

  test('constrainBubble leaves a bubble already inside untouched', () =>
    expect(constrainBubble({ x: 100, y: 100, size: 220 }, screen)).toEqual({ x: 100, y: 100, size: 220 }))
  test('constrainBubble moves a bubble into a zone', () =>
    expect(constrainBubble({ x: 1800, y: 0, size: 220 }, { x: 200, y: 200, w: 600, h: 400 })).toEqual({ x: 580, y: 200, size: 220 }))
  test('constrainBubble shrinks a bubble to a zone smaller than it', () =>
    expect(constrainBubble({ x: 0, y: 0, size: 220 }, { x: 50, y: 60, w: 400, h: 100 })).toEqual({ x: 50, y: 60, size: 100 }))
})

describe('dragRect', () => {
  const screen = { x: 0, y: 0, w: 1920, h: 1080 };
  test('places the window at cursor minus grab offset', () =>
    expect(dragRect({ x: 500, y: 400 }, { x: 20, y: 10 }, { w: 300, h: 48 }, screen)).toEqual({ x: 480, y: 390 }));
  test('keeps the window inside the display', () =>
    expect(dragRect({ x: 1910, y: 1075 }, { x: 5, y: 5 }, { w: 300, h: 48 }, screen)).toEqual({ x: 1620, y: 1032 }));
  test('works on a display with a non-zero origin', () =>
    expect(dragRect({ x: 1925, y: 3 }, { x: 10, y: 10 }, { w: 300, h: 48 }, { x: 1920, y: 0, w: 1920, h: 1080 })).toEqual({ x: 1920, y: 0 }));
});

describe('portrait (9:16) bubble geometry', () => {
  test('width is 9/16 of the height', () => {
    expect(bubbleDims(320, 'portrait')).toEqual({ w: 180, h: 320 })
    expect(bubbleDims(320, 'circle')).toEqual({ w: 320, h: 320 })
    expect(bubbleDims(320, 'squircle')).toEqual({ w: 320, h: 320 })
  })
  test('constrainBubble uses the portrait width near the right edge', () =>
    expect(constrainBubble({ x: 1800, y: 100, size: 320 }, screen, 'portrait')).toEqual({ x: 1740, y: 100, size: 320 }))
  test('constrainBubble shrinks a portrait bubble to fit a short zone', () => {
    const g = constrainBubble({ x: 0, y: 0, size: 320 }, { x: 0, y: 0, w: 800, h: 200 }, 'portrait')
    expect(g).toEqual({ x: 0, y: 0, size: 200 })
  })
  test('constrainBubble shrinks a portrait bubble to fit a narrow zone', () => {
    const g = constrainBubble({ x: 0, y: 0, size: 320 }, { x: 0, y: 0, w: 90, h: 600 }, 'portrait')
    expect(bubbleDims(g.size, 'portrait').w).toBeLessThanOrEqual(90)
    expect(g.size).toBe(160)
  })
  test('resizeBubble stays centred in portrait', () =>
    // 320×180 → 352×198 : centre (190, 260) gardé.
    expect(resizeBubble({ x: 100, y: 100, size: 320 }, 32, screen, 'portrait')).toEqual({ x: 91, y: 84, size: 352 }))
  test('dragBubble keeps a portrait bubble inside the bounds', () =>
    expect(dragBubble({ x: 1915, y: 500 }, { x: 0, y: 0 }, 320, screen, 'portrait')).toEqual({ x: 1740, y: 500, size: 320 }))
})

describe('landscape (16:9) bubble geometry', () => {
  test('height is 9/16 of the width, at most 720×405', () => {
    expect(bubbleDims(320, 'landscape')).toEqual({ w: 320, h: 180 })
    expect(bubbleDims(BUBBLE_MAX_SIZE, 'landscape')).toEqual({ w: 720, h: 405 })
  })
  test('constrainBubble uses the landscape height near the bottom edge', () =>
    expect(constrainBubble({ x: 100, y: 1000, size: 320 }, screen, 'landscape')).toEqual({ x: 100, y: 900, size: 320 }))
  test('constrainBubble shrinks a landscape bubble to fit a low zone', () => {
    const g = constrainBubble({ x: 0, y: 0, size: 320 }, { x: 0, y: 0, w: 800, h: 90 }, 'landscape')
    expect(bubbleDims(g.size, 'landscape').h).toBeLessThanOrEqual(90)
    expect(g.size).toBe(160)
  })
  test('resizeBubble stays centred in landscape', () =>
    // 320×180 → 352×198 : centre (260, 190) gardé.
    expect(resizeBubble({ x: 100, y: 100, size: 320 }, 32, screen, 'landscape')).toEqual({ x: 84, y: 91, size: 352 }))
  test('dragBubble keeps a landscape bubble inside the bounds', () =>
    expect(dragBubble({ x: 1915, y: 1075 }, { x: 0, y: 0 }, 320, screen, 'landscape')).toEqual({ x: 1600, y: 900, size: 320 }))
})

describe('cutout bubble geometry', () => {
  test('uses the 16:9 landscape window', () => {
    expect(bubbleDims(320, 'cutout')).toEqual(bubbleDims(320, 'landscape'))
    expect(constrainBubble({ x: 100, y: 1000, size: 320 }, screen, 'cutout')).toEqual({ x: 100, y: 900, size: 320 })
  })
})
