import { describe, expect, test } from 'vitest'
import {
  BUBBLE_MAX_SIZE, BUBBLE_MIN_SIZE, constrainBubble, dragBubble, dragRect, resizeBubble
} from '../../src/shared/geometry'

const screen = { x: 0, y: 0, w: 1920, h: 1080 }
const right = { x: 1920, y: 0, w: 1920, h: 1080 }

describe('bubble geometry', () => {
  test('size bounds are 120–480', () => {
    expect(BUBBLE_MIN_SIZE).toBe(120)
    expect(BUBBLE_MAX_SIZE).toBe(480)
  })
  test('resizeBubble grows by delta around the centre', () =>
    expect(resizeBubble({ x: 100, y: 200, size: 220 }, 20, screen)).toEqual({ x: 90, y: 190, size: 240 }))
  test('resizeBubble shrinks by a negative delta around the centre', () =>
    expect(resizeBubble({ x: 100, y: 200, size: 220 }, -20, screen)).toEqual({ x: 110, y: 210, size: 200 }))
  test('resizeBubble never goes below 120', () =>
    expect(resizeBubble({ x: 100, y: 200, size: 130 }, -20, screen)).toEqual({ x: 105, y: 205, size: 120 }))
  test('resizeBubble never goes above 480', () =>
    expect(resizeBubble({ x: 100, y: 200, size: 470 }, 20, screen)).toEqual({ x: 95, y: 195, size: 480 }))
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
