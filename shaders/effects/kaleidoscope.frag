// @name  Kaleidoscope
// @desc  the picture folded into mirrored wedges
// @param segments int    6 2 24
// @param angle    number 0 -180 180 1
// @param spin     number 6 -180 180 1 hint="degrees per second"
// @param zoom     number 1 0.2 4
// @param cx       number 0.5 0 1 label="Center X"
// @param cy       number 0.5 0 1 label="Center Y"

void main(){
  vec2 asp = vec2(uRes.x / uRes.y, 1.0), c = vec2(u_cx, u_cy);
  vec2 p = (vUv - c) * asp / u_zoom;
  float seg = 6.2831853 / max(2.0, floor(u_segments + 0.5));
  float a = atan(p.y, p.x) + radians(u_angle + u_spin * uLayerT);
  a = abs(mod(a, seg) - 0.5 * seg);
  vec2 uv = vec2(cos(a), sin(a)) * length(p) / asp + c;
  outColor = src(1.0 - abs(mod(uv, 2.0) - 1.0));
}
