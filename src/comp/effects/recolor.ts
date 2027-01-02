// Replace colour: the pixels whose hue is near one colour are painted in another, each at its own brightness, so shading
// and texture stay. Made for light that spilled where a key cannot take it out (green in glasses and along a face) and good
// for any change of colour. A plain pixel step: after a Green screen it sees the picture without its screen.
import { parseColor, type ParamDef, type Values } from '../../core/params';
import { getGL } from '../../gen/shaders';

export const RECOLOR_PARAMS: ParamDef[] = [
  { key: 'from', label: 'Replace', type: 'color', default: '#5fae4a', group: 'Colours', static: true, hint: 'the colour to look for: only its hue counts. A grey, black or white looks for pixels without colour' },
  { key: 'to', label: 'With', type: 'color', default: '#b98f7c', group: 'Colours', static: true, hint: 'the colour it becomes. A grey takes the colour out' },
  { key: 'amount', label: 'Amount', type: 'number', default: 1, min: 0, max: 1, step: 0.01, group: 'Colours' },
  { key: 'keepSat', label: 'Keep saturation', type: 'number', default: 0, min: 0, max: 1, step: 0.01, group: 'Colours', hint: '0 = as colourful as the new colour · 1 = as colourful as the pixel was, only the hue changes' },
  { key: 'bright', label: 'Match brightness', type: 'number', default: 0, min: 0, max: 1, step: 0.01, group: 'Colours', hint: '0 = every pixel keeps its brightness · 1 = lighter or darker by as much as the two colours differ' },
  { key: 'range', label: 'Hue range', type: 'number', default: 40, min: 0, max: 180, step: 1, group: 'Which pixels', hint: 'how far from the colour\'s hue still counts, in degrees each way' },
  { key: 'soft', label: 'Softness', type: 'number', default: 25, min: 0, max: 120, step: 1, group: 'Which pixels', hint: 'degrees past the range over which the change fades out' },
  { key: 'satMin', label: 'Least colourful', type: 'number', default: 0.05, min: 0, max: 1, step: 0.01, group: 'Which pixels', hint: 'pixels greyer than this are left alone' },
  { key: 'satMax', label: 'Most colourful', type: 'number', default: 1, min: 0, max: 1, step: 0.01, group: 'Which pixels', hint: 'pixels more vivid than this are left alone: lower it to change a faint glow and not the strong colours of the same hue' },
  { key: 'area', label: 'Only in an area', type: 'bool', default: false, group: 'Area', static: true, hint: 'an oval, in parts of the clip\'s picture; Selection shows it' },
  { key: 'areaX', label: 'Area X', type: 'number', default: 0.5, min: 0, max: 1, step: 0.005, group: 'Area' },
  { key: 'areaY', label: 'Area Y', type: 'number', default: 0.5, min: 0, max: 1, step: 0.005, group: 'Area' },
  { key: 'areaW', label: 'Area width', type: 'number', default: 0.4, min: 0.01, max: 2, step: 0.005, group: 'Area' },
  { key: 'areaH', label: 'Area height', type: 'number', default: 0.4, min: 0.01, max: 2, step: 0.005, group: 'Area' },
  { key: 'areaSoft', label: 'Area softness', type: 'number', default: 0.3, min: 0, max: 1, step: 0.01, group: 'Area', hint: 'how much of the oval, from its edge inwards, fades out' },
];

type RGB = [number, number, number];
export interface RecolorSpec {
  from: RGB; to: RGB;
  amount: number; keepSat: number; bright: number;
  /** degrees */
  range: number; soft: number;
  satMin: number; satMax: number;
  /** centre and size in parts of the picture, softness */
  area: { x: number; y: number; w: number; h: number; soft: number } | null;
}

/** an evaluated effect as a spec */
export function recolorSpec(v: Values): RecolorSpec {
  const n = (k: string, lo: number, hi: number) => {
    const d = RECOLOR_PARAMS.find((p) => p.key === k)!.default as number;
    return Math.min(hi, Math.max(lo, typeof v[k] === 'number' && Number.isFinite(v[k]) ? (v[k] as number) : d));
  };
  const col = (k: string): RGB => {
    const [r, g, b] = parseColor(String(v[k] ?? RECOLOR_PARAMS.find((p) => p.key === k)!.default));
    return [r / 255, g / 255, b / 255];
  };
  return {
    from: col('from'), to: col('to'), amount: n('amount', 0, 1), keepSat: n('keepSat', 0, 1), bright: n('bright', 0, 1),
    range: n('range', 0, 180), soft: n('soft', 0, 180), satMin: n('satMin', 0, 1), satMax: n('satMax', 0, 1),
    area: v.area === true ? { x: n('areaX', -1, 2), y: n('areaY', -1, 2), w: n('areaW', 0.001, 4), h: n('areaH', 0.001, 4), soft: n('areaSoft', 0, 1) } : null,
  };
}

const FRAG = `
uniform sampler2D uSrc;
uniform vec3 uFrom, uTo;
uniform vec3 uMix;     // amount, keep saturation, match brightness
uniform vec4 uPick;    // hue range, softness (degrees), least, most colourful
uniform vec4 uArea;    // centre, half size (0 = everywhere)
uniform float uAreaSoft, uShow;
const vec3 LUMA = vec3(.2126, .7152, .0722);
vec3 ycc(vec3 c){ float y = dot(c, LUMA); return vec3(y, (c.b - y) / 1.8556, (c.r - y) / 1.5748); }
vec3 rgb(vec3 k){ float r = k.x + 1.5748 * k.z, b = k.x + 1.8556 * k.y; return vec3(r, (k.x - LUMA.r * r - LUMA.b * b) / LUMA.g, b); }
// 0 grey .. 1 pure; dark pixels are judged more mildly, their hue is mostly noise
float colourful(vec3 c){ float hi = max(c.r, max(c.g, c.b)); return (hi - min(c.r, min(c.g, c.b))) / max(hi, .15); }
void main(){
  vec4 p = texture(uSrc, vUv);
  vec3 a = ycc(p.rgb), f = ycc(uFrom), t = ycc(uTo);
  float s = colourful(p.rgb), la = length(a.yz), lf = length(f.yz), lt = length(t.yz), w;
  if (colourful(uFrom) < .06) w = 1. - smoothstep(uPick.x / 180., (uPick.x + uPick.y) / 180. + .004, s);
  else {
    float ang = la < 1e-4 ? 180. : degrees(acos(clamp(dot(a.yz, f.yz) / (la * lf), -1., 1.)));
    w = 1. - smoothstep(uPick.x, uPick.x + uPick.y + .5, ang);
    if (uPick.z > 0.) w *= smoothstep(uPick.z * .5, uPick.z, s);
  }
  if (uPick.w < 1.) w *= 1. - smoothstep(uPick.w, uPick.w + .1, s);
  if (uArea.z > 0.) {
    float d = length((vec2(vUv.x, 1. - vUv.y) - uArea.xy) / uArea.zw);
    w *= 1. - smoothstep(1. - uAreaSoft - .001, 1., d);
  }
  if (uShow > .5) { outColor = vec4(vec3(w * p.a), 1.); return; }
  float y = a.x * mix(1., clamp(t.x / max(f.x, .02), 0., 8.), uMix.z);
  y = min(y, 1.);
  vec2 dir = lt < .004 ? vec2(0.) : t.yz / lt;
  vec3 c = rgb(vec3(y, dir * mix(lt * y / max(t.x, .02), la, uMix.y)));
  // a colour too strong for its brightness loses saturation, not its shade
  float over = max(max(c.r, max(c.g, c.b)) - y, 1e-5), under = max(y - min(c.r, min(c.g, c.b)), 1e-5);
  c = y + (c - y) * min(1., min((1. - y) / over, y / under));
  outColor = vec4(mix(p.rgb, clamp(c, 0., 1.), w * uMix.x), p.a);
}`;

/** `img` (w × h) with its colour replaced, into `out` (same size). `show`: what is selected instead, in white */
export function applyRecolor(s: RecolorSpec, img: TexImageSource, w: number, h: number, out: CanvasRenderingContext2D, show = false) {
  const glr = getGL();
  const canvas = glr.render('fx:recolor', FRAG, w, h, (u, gl) => {
    glr.upload(0, 'fx:input', img);
    gl.uniform1i(u('uSrc'), 0);
    gl.uniform3f(u('uFrom'), ...s.from);
    gl.uniform3f(u('uTo'), ...s.to);
    gl.uniform3f(u('uMix'), s.amount, s.keepSat, s.bright);
    gl.uniform4f(u('uPick'), s.range, s.soft, s.satMin, s.satMax);
    gl.uniform4f(u('uArea'), s.area?.x ?? 0, s.area?.y ?? 0, (s.area?.w ?? 0) / 2, (s.area?.h ?? 0) / 2);
    gl.uniform1f(u('uAreaSoft'), s.area?.soft ?? 0);
    gl.uniform1f(u('uShow'), show ? 1 : 0);
  });
  out.drawImage(canvas, 0, 0, w, h);
}
