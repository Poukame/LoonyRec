import type { DisplayInfo, Rect, Size } from './types'

export function intersect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const r = Math.min(a.x + a.w, b.x + b.w)
  const bt = Math.min(a.y + a.h, b.y + b.h)
  if (r <= x || bt <= y) return null
  return { x, y, w: r - x, h: bt - y }
}

const evenDown = (n: number): number => Math.floor(n / 2) * 2
const evenUp = (n: number): number => Math.ceil(n / 2) * 2

export function evenRect(r: Rect): Rect {
  return { x: r.x, y: r.y, w: evenDown(r.w), h: evenDown(r.h) }
}

export function clampRectInside(inner: Rect, outer: Rect): Rect {
  let { w, h } = inner
  if (w > outer.w || h > outer.h) {
    const s = Math.min(outer.w / w, outer.h / h)
    w = Math.floor(w * s)
    h = Math.floor(h * s)
  }
  const x = Math.min(Math.max(inner.x, outer.x), outer.x + outer.w - w)
  const y = Math.min(Math.max(inner.y, outer.y), outer.y + outer.h - h)
  return { x: Math.floor(x), y: Math.floor(y), w, h }
}

export function toLocalRect(zone: Rect, capture: Rect): Rect | null {
  if (zone.w < 8 || zone.h < 8) return null
  const lx = zone.x - capture.x
  const ly = zone.y - capture.y
  const left = evenDown(lx)
  const top = evenDown(ly)
  const right = evenUp(lx + zone.w)
  const bottom = evenUp(ly + zone.h)
  const clipped = intersect(
    { x: left, y: top, w: right - left, h: bottom - top },
    { x: 0, y: 0, w: capture.w, h: capture.h }
  )
  if (!clipped) return null
  // Never drop a drawn zone that merely touches the edge: grow inward to 8 px.
  let { x, y, w, h } = clipped
  if (w < 8) {
    w = Math.min(8, capture.w)
    x = Math.max(0, Math.min(x, capture.w - w))
  }
  if (h < 8) {
    h = Math.min(8, capture.h)
    y = Math.max(0, Math.min(y, capture.h - h))
  }
  return { x, y, w, h }
}

export function fitWithin1080(w: number, h: number): Size {
  const s = Math.min(1, 1920 / w, 1080 / h)
  return { w: evenDown(w * s), h: evenDown(h * s) }
}

export function unionRect(rects: Rect[]): Rect {
  if (rects.length === 0) return { x: 0, y: 0, w: 0, h: 0 }
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  const r = Math.max(...rects.map((q) => q.x + q.w))
  const b = Math.max(...rects.map((q) => q.y + q.h))
  return { x, y, w: r - x, h: b - y }
}

export function placeControlBar(
  displays: DisplayInfo[],
  capture: Rect | null,
  bar: Size
): { x: number; y: number } | null {
  const bottomCentre = (d: Rect): { x: number; y: number } => ({
    x: Math.floor(d.x + (d.w - bar.w) / 2),
    y: d.y + d.h - bar.h - 40
  })
  if (displays.length === 0) return null
  if (!capture) return bottomCentre(displays[0].bounds)

  const other = displays.find((d) => !intersect(d.bounds, capture))
  if (other) return bottomCentre(other.bounds)

  let host: Rect | null = null
  let best = 0
  for (const d of displays) {
    const i = intersect(d.bounds, capture)
    if (i && i.w * i.h > best) {
      best = i.w * i.h
      host = d.bounds
    }
  }
  if (!host) return null
  const x = Math.floor(
    Math.min(Math.max(capture.x + (capture.w - bar.w) / 2, host.x), host.x + host.w - bar.w)
  )
  const below = capture.y + capture.h + 16
  if (below + bar.h <= host.y + host.h) return { x, y: below }
  const above = capture.y - 16 - bar.h
  if (above >= host.y) return { x, y: above }
  return null
}

export const BUBBLE_MIN_SIZE = 120
export const BUBBLE_MAX_SIZE = 720
export interface BubbleGeometry { x: number; y: number; size: number }
/** Forme de la bulle vue par la géométrie : portrait (9:16), paysage et détouré (16:9) ne sont pas carrés. */
export type BubbleAspect = 'circle' | 'portrait' | 'landscape' | 'squircle' | 'cutout'

/** Dimensions de la fenêtre de la bulle ; `size` est toujours son plus grand côté. */
export function bubbleDims(size: number, shape: BubbleAspect = 'circle'): { w: number; h: number } {
  const short = Math.round((size * 9) / 16)
  if (shape === 'portrait') return { w: short, h: size }
  if (shape === 'landscape' || shape === 'cutout') return { w: size, h: short }
  return { w: size, h: size }
}

/** Bulle contenue dans `bounds` (rétrécie si `bounds` est plus petit qu'elle, en gardant ses proportions). */
export function constrainBubble(g: BubbleGeometry, bounds: Rect, shape: BubbleAspect = 'circle'): BubbleGeometry {
  const d = bubbleDims(g.size, shape)
  const r = clampRectInside({ x: g.x, y: g.y, w: d.w, h: d.h }, bounds)
  if (r.w === d.w && r.h === d.h) return { x: r.x, y: r.y, size: g.size }
  // Rétrécie : le plus grand côté dont les dimensions tiennent encore dans `bounds`.
  let size = Math.max(r.w, r.h)
  const fits = (n: number): boolean => { const k = bubbleDims(n, shape); return k.w <= bounds.w && k.h <= bounds.h }
  while (size > 1 && !fits(size)) size--
  const k = bubbleDims(size, shape)
  const fit = clampRectInside({ x: r.x, y: r.y, w: k.w, h: k.h }, bounds)
  return { x: fit.x, y: fit.y, size }
}

/** Taille + delta bornée à 120–720 (centre fixe, la bulle reste sous le curseur), puis contenue dans `bounds`. */
export function resizeBubble(g: BubbleGeometry, delta: number, bounds: Rect, shape: BubbleAspect = 'circle'): BubbleGeometry {
  const size = Math.min(BUBBLE_MAX_SIZE, Math.max(BUBBLE_MIN_SIZE, Math.round(g.size + delta)))
  const before = bubbleDims(g.size, shape)
  const after = bubbleDims(size, shape)
  const shiftX = Math.round((before.w - after.w) / 2)
  const shiftY = Math.round((before.h - after.h) / 2)
  return constrainBubble({ x: g.x + shiftX, y: g.y + shiftY, size }, bounds, shape)
}

/** Position pendant un glissement : curseur − point de prise dans la bulle, contenue dans `bounds`. */
export function dragBubble(
  cursor: { x: number; y: number },
  grab: { x: number; y: number },
  size: number,
  bounds: Rect,
  shape: BubbleAspect = 'circle'
): BubbleGeometry {
  return constrainBubble({ x: cursor.x - grab.x, y: cursor.y - grab.y, size }, bounds, shape)
}

/** Position d'une fenêtre de taille `size` glissée : curseur − point de prise, contenue dans `bounds`. */
export function dragRect(
  cursor: { x: number; y: number },
  grab: { x: number; y: number },
  size: Size,
  bounds: Rect
): { x: number; y: number } {
  const r = clampRectInside({ x: cursor.x - grab.x, y: cursor.y - grab.y, w: size.w, h: size.h }, bounds)
  return { x: r.x, y: r.y }
}

// --- Overlay (zone, Blur, cadres) ------------------------------------------
export interface Point { x: number; y: number }

/** Taille minimale (px) d'une zone tracée ; en dessous, le tracé est ignoré (cf. toLocalRect). */
export const MIN_ZONE_SIZE = 8
/** Les cadres pointillés sont dessinés à l'intérieur des zones, à 3 px du bord (donc floutés). */
export const FRAME_INSET = 3

/** Rectangle normalisé (pixels entiers) entre deux points d'un glissé, dans n'importe quel sens. */
export function rectFromPoints(a: Point, b: Point): Rect {
  const x1 = Math.round(Math.min(a.x, b.x))
  const y1 = Math.round(Math.min(a.y, b.y))
  const x2 = Math.round(Math.max(a.x, b.x))
  const y2 = Math.round(Math.max(a.y, b.y))
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }
}

export function isDrawableZone(r: Rect): boolean {
  return r.w >= MIN_ZONE_SIZE && r.h >= MIN_ZONE_SIZE
}

/** Zone lue d'une source non fiable (réglages, renderer) : rectangle d'entiers dessinable, sinon null. */
export function parseZone(v: unknown): Rect | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const { x, y, w, h } = v as Record<string, unknown>
  if (![x, y, w, h].every((n) => typeof n === 'number' && Number.isSafeInteger(n))) return null
  const r = { x: x as number, y: y as number, w: w as number, h: h as number }
  return isDrawableZone(r) ? r : null
}

/** La zone tient-elle dans l'ensemble des écrans (leur rectangle englobant) ? */
export function zoneFitsScreens(zone: Rect, screens: Rect[]): boolean {
  if (screens.length === 0) return false
  const u = unionRect(screens)
  return zone.x >= u.x && zone.y >= u.y && zone.x + zone.w <= u.x + u.w && zone.y + zone.h <= u.y + u.h
}

/** Rectangle du cadre pointillé d'une zone : la zone réduite de FRAME_INSET de chaque côté. */
export function frameRect(zone: Rect): Rect {
  return { x: zone.x + FRAME_INSET, y: zone.y + FRAME_INSET, w: zone.w - 2 * FRAME_INSET, h: zone.h - 2 * FRAME_INSET }
}

/** Coordonnées page de la fenêtre overlay → coordonnées écran (origine = coin haut-gauche de la fenêtre). */
export function pageToScreen(r: Rect, origin: Point): Rect {
  return { x: r.x + origin.x, y: r.y + origin.y, w: r.w, h: r.h }
}

export function screenToPage(r: Rect, origin: Point): Rect {
  return { x: r.x - origin.x, y: r.y - origin.y, w: r.w, h: r.h }
}
