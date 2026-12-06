// @name  VHS / CRT
// @desc  scanlines, tape wobble, colour bleed and a curved tube
// @param lines  number 0.35 0 1 label="Scanlines"
// @param pitch  number 5 2 24 0.5 hint="scanline spacing, stage px"
// @param wobble number 5 0 60 0.5 hint="line jitter, stage px"
// @param bleed  number 5 0 40 0.5 hint="colour bleed, stage px"
// @param noisy  number 0.1 0 1 label="Noise"
// @param curve  number 0.1 0 0.6 label="Tube curve"

void main(){
  vec2 d = vUv - 0.5, uv = 0.5 + d * (1.0 + u_curve * dot(d, d) * 2.0);
  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  float y = uv.y * uRes.y / uPx;                                    // stage px
  float j = (noise(vec2(y * 0.08, uTime * 9.0)) - 0.5) * 2.0;
  j += 3.0 * smoothstep(0.035, 0.0, abs(fract(uv.y + uTime * 0.17) - 0.5));   // a rolling tear
  float w = j * u_wobble * uPx / uRes.x, b = u_bleed * uPx / uRes.x;
  vec4 r = src(uv + vec2(w + b, 0.0)), g = src(uv + vec2(w, 0.0)), bl = src(uv + vec2(w - b, 0.0));
  vec3 c = vec3(r.r, g.g, bl.b);
  c *= 1.0 - u_lines * (0.5 + 0.5 * cos(y / u_pitch * 6.2831853));
  c += (hash(floor(gl_FragCoord.xy / max(1.0, 2.0 * uPx)) + fract(uTime * 7.31) * 91.0) - 0.5) * u_noisy;
  c *= 1.0 - u_curve * dot(d, d) * 1.6;
  outColor = vec4(clamp(c, 0.0, 1.0), max(g.a, max(r.a, bl.a)) * inside);
}
