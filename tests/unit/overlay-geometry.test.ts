import { describe, expect, test } from 'vitest'
import { frameRect, isDrawableZone, pageToScreen, rectFromPoints, screenToPage } from '../../src/shared/geometry'

describe('overlay geometry', () => {
  test('rectFromPoints normalises a drag in any direction', () => {
    const r = { x: 10, y: 20, w: 30, h: 40 }
    expect(rectFromPoints({ x: 10, y: 20 }, { x: 40, y: 60 })).toEqual(r) // ↘
    expect(rectFromPoints({ x: 40, y: 60 }, { x: 10, y: 20 })).toEqual(r) // ↖
    expect(rectFromPoints({ x: 40, y: 20 }, { x: 10, y: 60 })).toEqual(r) // ↙
    expect(rectFromPoints({ x: 10, y: 60 }, { x: 40, y: 20 })).toEqual(r) // ↗
  })
  test('rectFromPoints rounds fractional pointer positions to whole pixels', () => {
    expect(rectFromPoints({ x: 10.4, y: 20.6 }, { x: 40.5, y: 60.2 })).toEqual({ x: 10, y: 21, w: 31, h: 39 })
  })
  test('a click without drag gives an empty rect', () => {
    expect(rectFromPoints({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual({ x: 5, y: 5, w: 0, h: 0 })
  })

  test('zones smaller than 8×8 are not drawable', () => {
    expect(isDrawableZone({ x: 0, y: 0, w: 8, h: 8 })).toBe(true)
    expect(isDrawableZone({ x: 0, y: 0, w: 7, h: 100 })).toBe(false)
    expect(isDrawableZone({ x: 0, y: 0, w: 100, h: 7 })).toBe(false)
    expect(isDrawableZone({ x: 0, y: 0, w: 0, h: 0 })).toBe(false)
  })

  test('frameRect is the zone inset by 3 px on every side', () => {
    expect(frameRect({ x: 100, y: 50, w: 200, h: 80 })).toEqual({ x: 103, y: 53, w: 194, h: 74 })
    expect(frameRect({ x: 0, y: 0, w: 8, h: 8 })).toEqual({ x: 3, y: 3, w: 2, h: 2 })
  })

  test('page ↔ screen conversion uses the window origin', () => {
    const origin = { x: -1920, y: 0 } // overlay starting on a monitor left of the primary one
    const page = { x: 1900, y: 100, w: 60, h: 40 } // straddles the two monitors
    expect(pageToScreen(page, origin)).toEqual({ x: -20, y: 100, w: 60, h: 40 })
    expect(screenToPage({ x: -20, y: 100, w: 60, h: 40 }, origin)).toEqual(page)
    expect(pageToScreen({ x: 10, y: 20, w: 5, h: 5 }, { x: 0, y: 0 })).toEqual({ x: 10, y: 20, w: 5, h: 5 })
  })
})
