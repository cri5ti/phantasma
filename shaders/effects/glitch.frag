// @name  Glitch
// @desc  rows tearing sideways with colour fringes, on the beat or all the time
// @param amount number 0.7 0 1
// @param rows   number 22 2 120 1
// @param shift  number 140 0 800 1 hint="stage px"
// @param fringe number 14 0 80 0.5 hint="colour split, stage px"
// @param rate   number 12 1 30 1 hint="changes per second"
// @param onBeat number 0.8 0 1 label="Only on beats" hint="0 = all the time, 1 = bursts on the beat"

float h(vec2 p){ p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }

void main(){
  float k = u_amount * mix(1.0, clamp(uPulse * 1.6, 0.0, 1.0), u_onBeat);
  float tick = mod(floor(uTime * u_rate), 911.0);
  float row = floor(vUv.y * u_rows), fine = floor(vUv.y * u_rows * 4.3);
  float on = step(1.0 - 0.55 * k, h(vec2(row, tick))), thin = step(1.0 - 0.25 * k, h(vec2(fine, tick + 41.0)));
  float dx = ((h(vec2(row + 7.0, tick)) - 0.5) * 2.0 * on + (h(vec2(fine + 3.0, tick)) - 0.5) * thin) * u_shift * k * uPx / uRes.x;
  float f = u_fringe * k * (0.35 + on) * uPx / uRes.x;
  vec2 uv = vec2(fract(vUv.x + dx), vUv.y);
  vec4 r = src(uv + vec2(f, 0.0)), g = src(uv), b = src(uv - vec2(f, 0.0));
  outColor = vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
}
