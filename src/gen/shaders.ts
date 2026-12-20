// The shared WebGL2 canvas the fullscreen GLSL passes run on (project and library shaders, effects), blitted into 2D
// canvases by whoever asks.
import type { ParamDef, Values } from '../core/params';
import { parseColor } from '../core/params';
import type { FrameCtx } from './types';

const VERT = `#version 300 es
in vec2 p; out vec2 vUv;
void main(){ vUv = p*0.5+0.5; gl_Position = vec4(p,0.,1.); }`;

export const HEADER = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 outColor;
uniform vec2 uRes; uniform float uTime, uTravel, uBeat, uPulse, uBar, uBass, uMid, uHigh, uRms, uOnset;
uniform float uSpec[32];
float spec(float x){ x = clamp(x,0.,1.)*31.; int i = int(floor(x)); int j = min(i+1,31); return mix(uSpec[i], uSpec[j], fract(x)); }
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
float fbm(vec2 p){ float v=0., a=.5; for(int i=0;i<6;i++){ v+=a*noise(p); p=p*2.03+vec2(1.7,9.2); a*=.5; } return v; }
`;

export type Wrap = 'clamp' | 'repeat' | 'mirror';

/** an offscreen picture a pass can render into and later passes sample */
export interface Target { tex: WebGLTexture; fb: WebGLFramebuffer; w: number; h: number; /** 16-bit float channels (flow fields) */ float?: boolean }

export class GL {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  programs = new Map<string, { prog: WebGLProgram; loc: Map<string, WebGLUniformLocation | null> }>();
  textures = new WeakMap<TexImageSource, WebGLTexture>();
  private uploads = new Map<string, WebGLTexture>();
  private targets = new Map<string, Target>();
  constructor() {
    this.canvas = document.createElement('canvas');
    const gl = this.canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, alpha: true });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  }
  program(id: string, frag: string) {
    let p = this.programs.get(id);
    if (p) return p;
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader ${id}: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, HEADER + frag));
    gl.bindAttribLocation(prog, 0, 'p');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`link ${id}: ${gl.getProgramInfoLog(prog)}`);
    p = { prog, loc: new Map() };
    this.programs.set(id, p);
    return p;
  }
  /** drop compiled programs whose id starts with prefix (shader hot-reload) */
  forget(prefix: string) {
    for (const [id, p] of this.programs) {
      if (!id.startsWith(prefix)) continue;
      this.gl.deleteProgram(p.prog);
      this.programs.delete(id);
    }
  }
  /** Bind an image to texture unit `unit` (uploaded once per image, mipmapped, uv origin bottom-left like vUv). */
  bindTexture(unit: number, img: TexImageSource, wrap: Wrap = 'clamp') {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    let tex = this.textures.get(img);
    if (!tex) {
      tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      this.textures.set(img, tex);
    } else gl.bindTexture(gl.TEXTURE_2D, tex);
    const w = wrap === 'repeat' ? gl.REPEAT : wrap === 'mirror' ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, w);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, w);
  }
  private newTexture(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  /**
   * Bind a picture that changes between calls (video frame, canvas): uploaded every time into the texture of `slot`,
   * uv origin bottom-left. `premultiply`: the colours arrive multiplied by alpha. `mip`: with mipmaps.
   */
  upload(unit: number, slot: string, img: TexImageSource, opts: { premultiply?: boolean; mip?: boolean } = {}) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    let tex = this.uploads.get(slot);
    if (!tex) this.uploads.set(slot, (tex = this.newTexture()));
    else gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !!opts.premultiply);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (opts.mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, opts.mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  }
  /** bind what `upload` last put into `slot`, without sending it again */
  rebind(unit: number, slot: string) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, this.uploads.get(slot) ?? null);
  }
  /** a transparent 1×1 picture (the input of an effect shader used on its own) */
  bindEmpty(unit: number) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    let tex = this.uploads.get('empty');
    if (!tex) {
      this.uploads.set('empty', (tex = this.newTexture()));
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    } else gl.bindTexture(gl.TEXTURE_2D, tex);
  }
  /** can passes render into 16-bit float pictures here (signed values: flow fields)? */
  canFloat(): boolean {
    const gl = this.gl;
    return !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  }
  /** the offscreen target of `name` at w × h (float: 16-bit float channels, see canFloat) */
  target(name: string, w: number, h: number, float = false): Target {
    const gl = this.gl;
    let t = this.targets.get(name);
    if (t && t.w === w && t.h === h && !!t.float === float) return t;
    if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    gl.activeTexture(gl.TEXTURE0);
    const tex = this.newTexture();
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    t = { tex, fb, w, h, float };
    this.targets.set(name, t);
    return t;
  }
  bindTarget(unit: number, t: Target) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, t.tex);
  }
  /** run a fragment shader over `to` (an offscreen target), or over the shared canvas at w × h (returned) */
  render(id: string, frag: string, w: number, h: number, set: (u: (name: string) => WebGLUniformLocation | null, gl: WebGL2RenderingContext) => void, to: Target | null = null) {
    const gl = this.gl;
    if (!to && (this.canvas.width !== w || this.canvas.height !== h)) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    const p = this.program(id, frag);
    gl.viewport(0, 0, w, h);
    gl.useProgram(p.prog);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const u = (name: string) => {
      if (!p!.loc.has(name)) p!.loc.set(name, gl.getUniformLocation(p!.prog, name));
      return p!.loc.get(name)!;
    };
    set(u, gl);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fb ?? null);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return this.canvas;
  }
}

let shared: GL | null = null;
export const getGL = () => (shared ??= new GL());

const spec32 = new Float32Array(32);

type U = (name: string) => WebGLUniformLocation | null;

/** The uniforms every shader gets (declared in HEADER). */
export function setStdUniforms(u: U, gl: WebGL2RenderingContext, f: FrameCtx, w: number, h: number, travel: number) {
  const a = f.audio;
  if (a) a.bars(f.t, 32, 0.08, 0, 0.95, spec32);
  else spec32.fill(0);
  gl.uniform2f(u('uRes'), w, h);
  gl.uniform1f(u('uTime'), f.t);
  gl.uniform1f(u('uTravel'), travel);
  gl.uniform1f(u('uBeat'), f.beat.beat);
  gl.uniform1f(u('uPulse'), Math.exp(-f.beat.sinceBeat / 0.15));
  gl.uniform1f(u('uBar'), Math.exp(-f.beat.sinceBar / 0.4));
  gl.uniform1f(u('uBass'), a ? a.scalar('bass', f.t, 0.1) : 0);
  gl.uniform1f(u('uMid'), a ? a.scalar('mid', f.t, 0.1) : 0);
  gl.uniform1f(u('uHigh'), a ? a.scalar('high', f.t, 0.1) : 0);
  gl.uniform1f(u('uRms'), a ? a.scalar('rms', f.t, 0.1) : 0);
  gl.uniform1f(u('uOnset'), a ? a.scalar('onset', f.t, 0.05) : 0);
  gl.uniform1fv(u('uSpec[0]'), spec32);
}

/** number → float u_<key>, bool → float 0/1, color → vec4 u_<key> (0..1). */
export function setParamUniforms(u: U, gl: WebGL2RenderingContext, defs: ParamDef[], p: Values) {
  for (const d of defs) {
    if (d.type === 'number') gl.uniform1f(u(`u_${d.key}`), Number(p[d.key]) || 0);
    else if (d.type === 'bool') gl.uniform1f(u(`u_${d.key}`), p[d.key] ? 1 : 0);
    else if (d.type === 'color') {
      const c = parseColor(String(p[d.key]));
      gl.uniform4f(u(`u_${d.key}`), c[0] / 255, c[1] / 255, c[2] / 255, c[3]);
    }
  }
}
