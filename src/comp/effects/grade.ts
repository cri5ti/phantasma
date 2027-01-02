// A colour effect on the GPU, for when a pixel effect comes after it: the same math as its SVG filter (ColorDef in
// MV.tsx), so moving an effect in the list changes the order and nothing else.
import { getGL } from '../../gen/shaders';
import type { GradeSpec } from '../common';

const FRAG = `
uniform sampler2D uSrc, uLut, uPost;
uniform mat3 uM;
uniform vec3 uOff;
uniform float uHasLut, uHasPost, uVib;
vec3 saturation(vec3 c, float s) {
  return mat3(0.213 + 0.787 * s, 0.213 - 0.213 * s, 0.213 - 0.213 * s,
              0.715 - 0.715 * s, 0.715 + 0.285 * s, 0.715 - 0.715 * s,
              0.072 - 0.072 * s, 0.072 - 0.072 * s, 0.072 + 0.928 * s) * c;
}
vec3 curve(sampler2D t, vec3 c) {
  ivec3 i = ivec3(c * 255.0 + 0.5);
  return vec3(texelFetch(t, ivec2(i.r, 0), 0).r, texelFetch(t, ivec2(i.g, 0), 0).g, texelFetch(t, ivec2(i.b, 0), 0).b);
}
void main() {
  vec4 p = texture(uSrc, vUv);
  vec3 c = p.rgb;
  if (uHasLut > 0.5) c = curve(uLut, c);
  c = clamp(uM * c + uOff, 0.0, 1.0);
  if (uVib != 0.0) {
    vec3 other = clamp(saturation(c, uVib > 0.0 ? 2.2 : 0.0), 0.0, 1.0);
    float chroma = (abs(c.r - c.g) + abs(c.g - c.b) + abs(c.b - c.r)) * 0.5;
    c = mix(c, other, clamp(abs(uVib) * (1.0 - chroma), 0.0, 1.0));
  }
  if (uHasPost > 0.5) c = curve(uPost, clamp(c, 0.0, 1.0));
  outColor = vec4(c, p.a);
}`;

/** three transfer tables as a 256 × 1 picture (interpolated the way feComponentTransfer reads them) */
function lut(tables: [string, string, string]): ImageData {
  const d = new ImageData(256, 1);
  tables.forEach((table, ch) => {
    const v = table.split(' ').map(Number);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * (v.length - 1), k = Math.min(v.length - 2, Math.floor(x));
      d.data[i * 4 + ch] = Math.round((v[k] + (x - k) * (v[k + 1] - v[k])) * 255);
    }
  });
  for (let i = 0; i < 256; i++) d.data[i * 4 + 3] = 255;
  return d;
}

export function applyGrade(g: GradeSpec, img: TexImageSource, w: number, h: number, out: CanvasRenderingContext2D) {
  const glr = getGL();
  // feColorMatrix values: 4 rows of 5; the colour part is the top-left 3 × 3, the last column an offset
  const m = g.matrix?.trim().split(/\s+/).map(Number);
  const mat = m ? [0, 1, 2].flatMap((r) => [m[r * 5], m[r * 5 + 1], m[r * 5 + 2]]) : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const off = m ? [m[4], m[9], m[14]] : [0, 0, 0];
  const canvas = glr.render('fx:grade', FRAG, w, h, (u, gl) => {
    glr.upload(0, 'fx:input', img);
    gl.uniform1i(u('uSrc'), 0);
    if (g.tables) glr.upload(1, 'fx:lut', lut(g.tables));
    else glr.bindEmpty(1);
    gl.uniform1i(u('uLut'), 1);
    gl.uniform1f(u('uHasLut'), g.tables ? 1 : 0);
    if (g.post) glr.upload(2, 'fx:lut2', lut(g.post));
    else glr.bindEmpty(2);
    gl.uniform1i(u('uPost'), 2);
    gl.uniform1f(u('uHasPost'), g.post ? 1 : 0);
    gl.uniformMatrix3fv(u('uM'), true, mat);
    gl.uniform3f(u('uOff'), off[0], off[1], off[2]);
    gl.uniform1f(u('uVib'), g.vibrance);
  });
  out.drawImage(canvas, 0, 0, w, h);
}
