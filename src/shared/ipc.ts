// Noms des canaux IPC. Les tâches suivantes y ajoutent leurs canaux.
export const IPC = {
  /** Réponse d'un renderer à une requête du main (voir requestRenderer). */
  rendererReply: 'renderer:reply',
  bubbleDragStart: 'bubble:drag-start',
  bubbleDragEnd: 'bubble:drag-end',
  bubbleResize: 'bubble:resize',
  bubbleSetCamera: 'bubble:set-camera',
  bubbleSetBlur: 'bubble:set-blur',
  webcamStartSegment: 'webcam:start-segment',
  webcamChunk: 'webcam:chunk',
  webcamStopSegment: 'webcam:stop-segment',
  webcamLost: 'webcam:lost',
} as const;

/** Requête main → renderer. */
export interface RendererRequest<P = unknown> { requestId: number; payload: P }
/** Réponse renderer → main sur `IPC.rendererReply`. */
export type RendererReply =
  | { requestId: number; ok: true; value: unknown }
  | { requestId: number; ok: false; error: string };
