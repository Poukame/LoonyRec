import { BG_RADIUS, bgSigma, gaussianHalfKernel } from './blur-math';
import { MASK_H, MASK_W, OUT_H, OUT_W, coverCrop } from './compositor';

/**
 * Composition WebGL2 du flou d'arrière-plan, sur le modèle des visioconférences :
 *  1. lissage temporel du masque (moins de scintillement sur les bords) ;
 *  2. affinage du masque guidé par l'image (filtre bilatéral joint) : le contour suit les vrais
 *     bords (cheveux, épaules) au lieu des gros pixels du masque ;
 *  3. flou du fond « sans halo » (convolution normalisée) : la personne est retirée avant de flouter,
 *     ses couleurs ne bavent donc pas autour d'elle ;
 *  4. mélange final image nette / fond flouté selon le masque affiné.
 * Sans masque (segmentation pas encore prête), toute l'image est floutée.
 * Mode détouré : après `draw`, `cutout()` redessine la personne seule sur fond transparent, à partir
 * du masque affiné de la même image (le composite complet a pu être copié entre-temps pour l'enregistrement).
 */
export interface GlCompositor {
  /** `strength` : intensité du flou du fond, 0–100. */
  /** Un masque fourni est toujours affiné (le détourage en a besoin même sans flou). */
  draw(video: HTMLVideoElement, mask: Float32Array | null, blurOn: boolean, strength: number): void;
  /** Personne seule, fond transparent (alpha prémultiplié) ; false sans masque pour cette image. */
  cutout(): boolean;
  clear(): void;
}

// Tailles de travail fixes, même en 1080p : même rendu du flou, et le coût ne monte que pour l'image finale.
const REFINE_W = OUT_W / 2;
const REFINE_H = OUT_H / 2;
const BG_W = OUT_W / 4;
const BG_H = OUT_H / 4;

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const HEAD = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform vec4 uCrop; // recadrage « cover » de la vidéo : (x0, y0, largeur, hauteur) en coordonnées de texture
vec2 crop(vec2 uv) { return uCrop.xy + uv * uCrop.zw; }
`;

/** Lissage temporel : poids de la nouvelle valeur selon l'écart (cf. temporalWeight). */
const TEMPORAL = `${HEAD}
uniform sampler2D uNew;
uniform sampler2D uPrev;
uniform float uReset;
void main() {
  float n = texture(uNew, vUv).r;
  float p = texture(uPrev, vUv).r;
  float a = uReset > 0.5 ? 1.0 : clamp(abs(n - p) * 2.0, 0.35, 0.9);
  outColor = vec4(mix(p, n, a));
}`;

/** Filtre bilatéral joint 5×5 guidé par la vidéo, puis resserrement du contour. */
const REFINE = `${HEAD}
uniform sampler2D uMask;
uniform sampler2D uVideo;
uniform vec2 uStep;
void main() {
  vec3 c0 = texture(uVideo, crop(vUv)).rgb;
  float sum = 0.0;
  float wsum = 0.0;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      vec2 o = vec2(float(x), float(y)) * uStep;
      float m = texture(uMask, vUv + o).r;
      vec3 d = texture(uVideo, crop(vUv + o)).rgb - c0;
      float w = exp(-float(x * x + y * y) / 4.5) * exp(-dot(d, d) / 0.02);
      sum += m * w;
      wsum += w;
    }
  }
  outColor = vec4(smoothstep(0.3, 0.7, sum / wsum));
}`;

/** Préparation du fond : couleur pondérée par « fond » (personne quasi exclue), poids en alpha. */
const BG_PREP = `${HEAD}
uniform sampler2D uVideo;
uniform sampler2D uMask;
uniform float uHasMask;
uniform vec2 uTexel;
void main() {
  // Réduction ×4 : moyenne de 4 échantillons pour limiter le crénelage avant le flou.
  vec2 t = uTexel * 0.25;
  vec3 c = (texture(uVideo, crop(vUv + vec2(-t.x, -t.y))).rgb + texture(uVideo, crop(vUv + vec2(t.x, -t.y))).rgb
          + texture(uVideo, crop(vUv + vec2(-t.x, t.y))).rgb + texture(uVideo, crop(vUv + vec2(t.x, t.y))).rgb) * 0.25;
  float m = uHasMask > 0.5 ? texture(uMask, vUv).r : 0.0;
  float w = pow(1.0 - m, 4.0);
  outColor = vec4(c * w, w);
}`;

/** Flou gaussien séparable (une direction par passe), sur les couleurs prémultipliées + poids. */
const BLUR = `${HEAD}
uniform sampler2D uSrc;
uniform vec2 uDir;
uniform float uW[${BG_RADIUS + 1}];
void main() {
  vec4 acc = texture(uSrc, vUv) * uW[0];
  for (int i = 1; i <= ${BG_RADIUS}; i++) {
    vec2 o = uDir * float(i);
    acc += (texture(uSrc, vUv + o) + texture(uSrc, vUv - o)) * uW[i];
  }
  outColor = acc;
}`;

/** Mélange final : vidéo nette sur la personne, fond flouté (convolution normalisée) ailleurs. */
const FINAL = `${HEAD}
uniform sampler2D uVideo;
uniform sampler2D uBg;
uniform sampler2D uMask;
uniform float uHasMask;
void main() {
  vec3 v = texture(uVideo, crop(vUv)).rgb;
  vec4 b = texture(uBg, vUv);
  vec3 bg = b.a > 0.0005 ? b.rgb / b.a : v;
  float m = uHasMask > 0.5 ? texture(uMask, vUv).r : 0.0;
  outColor = vec4(mix(bg, v, m), 1.0);
}`;

/** Détouré : la personne seule, alpha = masque affiné (prémultiplié). */
const CUTOUT = `${HEAD}
uniform sampler2D uVideo;
uniform sampler2D uMask;
void main() {
  vec3 v = texture(uVideo, crop(vUv)).rgb;
  float m = texture(uMask, vUv).r;
  outColor = vec4(v * m, m);
}`;

const PLAIN = `${HEAD}
uniform sampler2D uVideo;
void main() { outColor = vec4(texture(uVideo, crop(vUv)).rgb, 1.0); }`;

interface Target { tex: WebGLTexture; fb: WebGLFramebuffer; w: number; h: number }
type Program = { prog: WebGLProgram; loc: (name: string) => WebGLUniformLocation | null };

export function createGlCompositor(canvas: HTMLCanvasElement): GlCompositor | null {
  // alpha : nécessaire au détourage ; les autres modes écrivent alpha = 1 (rendu inchangé).
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true, preserveDrawingBuffer: false });
  if (!gl) return null;
  let impl = build(gl);
  if (!impl) return null;
  // Le processus graphique peut redémarrer : sans reconstruction, la bulle resterait figée.
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    impl = null;
    console.error('[bubble] contexte WebGL perdu, en attente de restauration');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    impl = build(gl);
    console.info(`[bubble] contexte WebGL restauré${impl ? '' : ' mais reconstruction impossible'}`);
  });
  return {
    draw: (video, mask, blurOn, strength) => impl?.draw(video, mask, blurOn, strength),
    cutout: () => impl?.cutout() ?? false,
    clear: () => impl?.clear(),
  };
}

/** Crée programmes, textures et cibles dans `gl` ; null si les shaders ne compilent pas. */
function build(gl: WebGL2RenderingContext): GlCompositor | null {
  const halfFloat = !!gl.getExtension('EXT_color_buffer_float');

  const compile = (type: number, src: string): WebGLShader => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader : ${gl.getShaderInfoLog(s)}`);
    return s;
  };
  const vert = compile(gl.VERTEX_SHADER, VERT);
  const program = (frag: string): Program => {
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vert);
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`programme : ${gl.getProgramInfoLog(prog)}`);
    const cache = new Map<string, WebGLUniformLocation | null>();
    return { prog, loc: (n) => { if (!cache.has(n)) cache.set(n, gl.getUniformLocation(prog, n)); return cache.get(n)!; } };
  };

  let temporal: Program; let refine: Program; let bgPrep: Program; let blur: Program; let final: Program; let plain: Program; let cut: Program;
  try {
    temporal = program(TEMPORAL); refine = program(REFINE); bgPrep = program(BG_PREP);
    blur = program(BLUR); final = program(FINAL); plain = program(PLAIN); cut = program(CUTOUT);
  } catch (e) {
    console.error('[bubble] WebGL indisponible pour le flou, repli 2D :', e);
    return null;
  }

  // Triangle couvrant tout l'écran.
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const texture = (w: number, h: number, internal: number, format: number, type: number): WebGLTexture => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const target = (w: number, h: number, float: boolean): Target => {
    const tex = float && halfFloat
      ? texture(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT)
      : texture(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb, w, h };
  };

  const videoTex = texture(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE);
  const maskTex = texture(MASK_W, MASK_H, gl.R8, gl.RED, gl.UNSIGNED_BYTE);
  const smooth = [target(MASK_W, MASK_H, false), target(MASK_W, MASK_H, false)];
  const refined = target(REFINE_W, REFINE_H, false);
  const bgA = target(BG_W, BG_H, true);
  const bgB = target(BG_W, BG_H, true);
  let weights = gaussianHalfKernel(BG_RADIUS, bgSigma(50));
  let weightsFor = 50;
  const maskBytes = new Uint8Array(MASK_W * MASK_H);
  let cur = 0;
  let hasHistory = false;
  // Dernière image dessinée : reprise par cutout().
  let lastCrop: number[] | null = null;
  let lastHasMask = false;

  const bindTex = (p: Program, name: string, unit: number, tex: WebGLTexture): void => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(p.loc(name), unit);
  };
  const pass = (p: Program, to: Target | null, crop: number[]): void => {
    gl.useProgram(p.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.fb : null);
    gl.viewport(0, 0, to ? to.w : gl.canvas.width, to ? to.h : gl.canvas.height);
    gl.uniform4fv(p.loc('uCrop'), crop);
  };
  const run = (): void => gl.drawArrays(gl.TRIANGLES, 0, 3);

  return {
    draw(video, mask, blurOn, strength) {
      if (strength !== weightsFor) {
        weights = gaussianHalfKernel(BG_RADIUS, bgSigma(strength));
        weightsFor = strength;
      }
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh || gl.isContextLost()) return;
      const c = coverCrop(vw, vh, OUT_W, OUT_H);
      // Avec UNPACK_FLIP_Y, v=0 est le bas de l'image ; le recadrage étant centré, il est symétrique.
      const crop = [c.sx / vw, c.sy / vh, c.sw / vw, c.sh / vh];
      const id = [0, 0, 1, 1];

      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, videoTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

      const hasMask = !!mask && mask.length === MASK_W * MASK_H;
      let maskOut: WebGLTexture = refined.tex;
      if (hasMask) {
        // Retournement vertical fait ici (même orientation que la vidéo), sans dépendre de UNPACK_FLIP_Y.
        for (let y = 0; y < MASK_H; y++) {
          const src = (MASK_H - 1 - y) * MASK_W;
          const dst = y * MASK_W;
          for (let x = 0; x < MASK_W; x++) maskBytes[dst + x] = mask![src + x] * 255;
        }
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, maskTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, MASK_W, MASK_H, 0, gl.RED, gl.UNSIGNED_BYTE, maskBytes);

        // 1. Lissage temporel (ping-pong).
        const next = 1 - cur;
        pass(temporal, smooth[next], id);
        bindTex(temporal, 'uNew', 1, maskTex);
        bindTex(temporal, 'uPrev', 2, smooth[cur].tex);
        gl.uniform1f(temporal.loc('uReset'), hasHistory ? 0 : 1);
        run();
        cur = next;
        hasHistory = true;

        // 2. Affinage guidé par l'image.
        pass(refine, refined, crop);
        bindTex(refine, 'uMask', 1, smooth[cur].tex);
        bindTex(refine, 'uVideo', 0, videoTex);
        gl.uniform2f(refine.loc('uStep'), 1 / MASK_W, 1 / MASK_H);
        run();
        maskOut = refined.tex;
      } else {
        hasHistory = false;
      }
      lastCrop = crop;
      lastHasMask = hasMask;


      if (!blurOn) {
        pass(plain, null, crop);
        bindTex(plain, 'uVideo', 0, videoTex);
        run();
        return;
      }

      // 3. Fond sans halo : préparation puis flou séparable.
      pass(bgPrep, bgA, crop);
      bindTex(bgPrep, 'uVideo', 0, videoTex);
      bindTex(bgPrep, 'uMask', 1, maskOut);
      gl.uniform1f(bgPrep.loc('uHasMask'), hasMask ? 1 : 0);
      gl.uniform2f(bgPrep.loc('uTexel'), 1 / BG_W, 1 / BG_H);
      run();
      pass(blur, bgB, id);
      bindTex(blur, 'uSrc', 2, bgA.tex);
      gl.uniform2f(blur.loc('uDir'), 1 / BG_W, 0);
      gl.uniform1fv(blur.loc('uW'), weights);
      run();
      pass(blur, bgA, id);
      bindTex(blur, 'uSrc', 2, bgB.tex);
      gl.uniform2f(blur.loc('uDir'), 0, 1 / BG_H);
      gl.uniform1fv(blur.loc('uW'), weights);
      run();

      // 4. Mélange final dans le canvas (enregistré tel quel).
      pass(final, null, crop);
      bindTex(final, 'uVideo', 0, videoTex);
      bindTex(final, 'uBg', 2, bgA.tex);
      bindTex(final, 'uMask', 1, maskOut);
      gl.uniform1f(final.loc('uHasMask'), hasMask ? 1 : 0);
      run();
    },
    cutout() {
      if (!lastHasMask || !lastCrop || gl.isContextLost()) return false;
      pass(cut, null, lastCrop);
      bindTex(cut, 'uVideo', 0, videoTex);
      bindTex(cut, 'uMask', 1, refined.tex);
      run();
      return true;
    },
    clear() {
      if (gl.isContextLost()) return;
      hasHistory = false;
      lastHasMask = false;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    },
  };
}
