// @name  Wipe
// @desc  an edge sweeps across, uncovering the next clip
// @param angle    number 0 -180 180 1 hint="the direction the edge travels (0 = left → right)"
// @param softness number 0.08 0 1

void main(){
  float a = radians(u_angle), asp = uRes.x / uRes.y;
  vec2 dir = vec2(cos(a), sin(a)), p = (vUv - 0.5) * vec2(asp, 1.0);
  float ext = 0.5 * (abs(dir.x) * asp + abs(dir.y));
  float t = (dot(p, dir) + ext) / (2.0 * ext), s = max(u_softness * 0.5, 0.0005);
  float edge = mix(-s, 1.0 + s, uProgress);
  outColor = mix(from(vUv), to(vUv), 1.0 - smoothstep(edge - s, edge + s, t));
}
