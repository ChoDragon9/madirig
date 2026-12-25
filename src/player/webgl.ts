// WebGL 1로 그린다. 외부 라이브러리 없이 셰이더 하나로 배우마다 한 번씩 그린다. 브라우저 전용.
import type { Actor, Character } from './actor.js';

/** 화면을 보는 자리: 화면 점 = (세상 점 - (x, y)) * zoom + (originX, originY) */
export interface Camera { x: number; y: number; zoom: number; originX: number; originY: number }

export interface Painter {
  readonly kind: 'webgl' | 'canvas';
  /** 한 장면을 시작한다. width와 height는 CSS px. */
  begin(width: number, height: number, ratio: number, camera: Camera, background: [number, number, number, number] | null): void;
  draw(actor: Actor): void;
  end(): void;
  dispose(): void;
}

const VERTEX = `
attribute vec2 aPos; attribute vec2 aUv; attribute float aAlpha;
uniform vec4 uView; varying vec2 vUv; varying float vAlpha;
void main() { vUv = aUv; vAlpha = aAlpha; gl_Position = vec4(aPos * uView.xy + uView.zw, 0.0, 1.0); }`;
const FRAGMENT = `
precision mediump float;
uniform sampler2D uTex; uniform float uAlpha; varying vec2 vUv; varying float vAlpha;
void main() { gl_FragColor = texture2D(uTex, vUv) * (vAlpha * uAlpha); }`;

interface CharacterGpu { tex: WebGLTexture; uv: WebGLBuffer; alpha: WebGLBuffer }
interface ActorGpu { pos: WebGLBuffer; index: WebGLBuffer; version: number }

export class WebGLPainter implements Painter {
  readonly kind = 'webgl' as const;
  private readonly gl: WebGLRenderingContext;
  private program: WebGLProgram | null = null;
  private at = { pos: 0, uv: 0, alpha: 0 };
  private uni: Record<'uView' | 'uAlpha' | 'uTex', WebGLUniformLocation | null> = { uView: null, uAlpha: null, uTex: null };
  private chars = new Map<Character, CharacterGpu>();
  private actors = new WeakMap<Actor, ActorGpu>();
  private lost = false;
  private readonly canvas: HTMLCanvasElement;
  private readonly onLost = (e: Event): void => { e.preventDefault(); this.lost = true; };
  /** 그래픽 장치가 끊겼다 돌아오면(탭 전환, 절전) 그림과 버퍼를 새로 올린다. */
  private readonly onBack = (): void => { this.lost = false; this.chars = new Map(); this.actors = new WeakMap(); this.setup(); };

  constructor(canvas: HTMLCanvasElement, gl: WebGLRenderingContext) {
    this.canvas = canvas; this.gl = gl;
    canvas.addEventListener('webglcontextlost', this.onLost); canvas.addEventListener('webglcontextrestored', this.onBack);
    this.setup();
  }

  private static works: boolean | null = null;
  /** 이 브라우저에서 WebGL과 이 재생기의 셰이더가 되는지. 한 번만 본다. */
  private static usable(): boolean {
    if (typeof document === 'undefined') return true;
    if (WebGLPainter.works === null) {
      WebGLPainter.works = false;
      try {
        const c = document.createElement('canvas'), gl = c.getContext('webgl') as WebGLRenderingContext | null;
        if (gl) { new WebGLPainter(c, gl).dispose(); WebGLPainter.works = true; gl.getExtension('WEBGL_lose_context')?.loseContext(); }
      } catch { /* 셰이더가 안 되는 기기: 2D 캔버스로 그린다 */ }
    }
    return WebGLPainter.works;
  }

  /** WebGL을 쓸 수 없으면 null. */
  static create(canvas: HTMLCanvasElement, transparent = true): WebGLPainter | null {
    const o: WebGLContextAttributes = { alpha: transparent, premultipliedAlpha: true, antialias: true, depth: false, stencil: false };
    // 한 캔버스는 한 가지 방식으로만 쓸 수 있다. 셰이더까지 되는지 다른 캔버스로 먼저 보고, 안 되면 이 캔버스는 건드리지 않는다.
    if (!WebGLPainter.usable()) return null;
    const gl = canvas.getContext('webgl', o) as WebGLRenderingContext | null;
    return gl ? new WebGLPainter(canvas, gl) : null;
  }

  private setup(): void {
    const gl = this.gl, make = (type: number, src: string): WebGLShader => {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`셰이더를 만들지 못했어요: ${gl.getShaderInfoLog(s) ?? ''}`);
      return s;
    };
    const p = gl.createProgram()!; gl.attachShader(p, make(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`셰이더를 잇지 못했어요: ${gl.getProgramInfoLog(p) ?? ''}`);
    this.program = p;
    this.at = { pos: gl.getAttribLocation(p, 'aPos'), uv: gl.getAttribLocation(p, 'aUv'), alpha: gl.getAttribLocation(p, 'aAlpha') };
    for (const k of ['uView', 'uAlpha', 'uTex'] as const) this.uni[k] = gl.getUniformLocation(p, k);
  }

  begin(width: number, height: number, ratio: number, c: Camera, bg: [number, number, number, number] | null): void {
    const gl = this.gl; if (this.lost) return;
    gl.viewport(0, 0, Math.round(width * ratio), Math.round(height * ratio));
    if (bg) { gl.clearColor(bg[0] * bg[3], bg[1] * bg[3], bg[2] * bg[3], bg[3]); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.useProgram(this.program); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.CULL_FACE); gl.disable(gl.DEPTH_TEST);
    const sx = 2 * c.zoom / width, sy = -2 * c.zoom / height;
    gl.uniform4f(this.uni.uView, sx, sy, (c.originX - c.x * c.zoom) * 2 / width - 1, 1 - (c.originY - c.y * c.zoom) * 2 / height);
    gl.activeTexture(gl.TEXTURE0); gl.uniform1i(this.uni.uTex, 0);
    for (const k of [this.at.pos, this.at.uv, this.at.alpha]) gl.enableVertexAttribArray(k);
  }

  private character(ch: Character): CharacterGpu {
    let g = this.chars.get(ch); if (g) return g;
    const gl = this.gl, buf = (data: Float32Array): WebGLBuffer => { const b = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
    if (!ch.image) throw new Error(`${ch.name}의 그림을 아직 읽지 않았어요. load로 읽거나 image를 넣어 주세요.`);
    const tex = gl.createTexture()!; gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ch.image as TexImageSource);
    const [w, h] = ch.data.imageSize, pot = (w & (w - 1)) === 0 && (h & (h - 1)) === 0;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, pot ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (pot) gl.generateMipmap(gl.TEXTURE_2D);
    g = { tex, uv: buf(ch.uvs), alpha: buf(ch.alphas) }; this.chars.set(ch, g); return g;
  }

  draw(a: Actor): void {
    if (this.lost || a.alpha <= 0) return;
    const gl = this.gl, c = this.character(a.character);
    if (a.character.vertexCount > 65535) throw new Error('정점이 65535개보다 많은 캐릭터는 그릴 수 없어요.');
    let g = this.actors.get(a);
    if (!g) { g = { pos: gl.createBuffer()!, index: gl.createBuffer()!, version: -1 }; this.actors.set(a, g); }
    gl.bindTexture(gl.TEXTURE_2D, c.tex); gl.uniform1f(this.uni.uAlpha, Math.min(1, a.alpha));
    gl.bindBuffer(gl.ARRAY_BUFFER, g.pos); gl.bufferData(gl.ARRAY_BUFFER, a.positions, gl.DYNAMIC_DRAW); gl.vertexAttribPointer(this.at.pos, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, c.uv); gl.vertexAttribPointer(this.at.uv, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, c.alpha); gl.vertexAttribPointer(this.at.alpha, 1, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.index);
    if (g.version !== a.indexVersion) { gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(a.indices), gl.STATIC_DRAW); g.version = a.indexVersion; }
    gl.drawElements(gl.TRIANGLES, a.indices.length, gl.UNSIGNED_SHORT, 0);
  }

  end(): void { /* 할 일 없음: 그리기는 이미 끝났다. */ }

  dispose(): void {
    const gl = this.gl; this.canvas.removeEventListener('webglcontextlost', this.onLost); this.canvas.removeEventListener('webglcontextrestored', this.onBack);
    for (const g of this.chars.values()) { gl.deleteTexture(g.tex); gl.deleteBuffer(g.uv); gl.deleteBuffer(g.alpha); }
    this.chars.clear(); if (this.program) gl.deleteProgram(this.program); this.program = null; this.lost = true;
  }
}
