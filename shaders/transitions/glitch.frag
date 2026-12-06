// @name  Glitch cut
// @desc  blocks tear and flip over to the next clip
// @param rows   number 18 2 80 1
// @param shift  number 0.18 0 1 hint="how far blocks jump (of the width)"
// @param fringe number 0.012 0 0.1 0.001

float h(vec2 p){ p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }

void main(){
  float p = uProgress, mid = sin(3.14159265 * p), tick = mod(floor(uTime * 18.0), 911.0);
  float row = floor(vUv.y * u_rows), col = floor(vUv.x * (2.0 + floor(h(vec2(row, tick)) * 5.0)));
  float flip = step(h(vec2(row, col)) * 0.8 + 0.1, p);
  float dx = (h(vec2(row + 5.0, tick)) - 0.5) * 2.0 * u_shift * mid * step(0.45, h(vec2(row, tick + 9.0)));
  vec2 uv = vec2(fract(vUv.x + dx), vUv.y), f = vec2(u_fringe * mid, 0.0);
  if (flip > 0.5) { vec4 g = to(uv); outColor = vec4(to(uv + f).r, g.g, to(uv - f).b, g.a); }
  else { vec4 g = from(uv); outColor = vec4(from(uv + f).r, g.g, from(uv - f).b, g.a); }
}
