// @name  Chromatic aberration
// @desc  red and blue pulled apart, kicking on the beat
// @param split  number 8 0 80 0.5 hint="stage px (at the edges when radial)"
// @param radial bool   true hint="outward from the centre, like a lens; off = along the angle"
// @param angle  number 0 -180 180 1
// @param kick   number 1 0 4 label="Beat kick"

void main(){
  float a = radians(u_angle);
  vec2 dir = u_radial > 0.5 ? (vUv - 0.5) * 2.0 : vec2(cos(a), sin(a));
  vec2 off = dir * u_split * uPx * (1.0 + u_kick * uPulse) / uRes;
  vec4 r = src(vUv - off), g = src(vUv), b = src(vUv + off);
  outColor = vec4(r.r, g.g, b.b, max(g.a, max(r.a, b.a)));
}
