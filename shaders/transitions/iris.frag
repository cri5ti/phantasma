// @name  Iris
// @desc  a circle opens onto the next clip
// @param cx       number 0.5 0 1 label="Center X"
// @param cy       number 0.5 0 1 label="Center Y"
// @param softness number 0.06 0 0.6 0.005

void main(){
  vec2 asp = vec2(uRes.x / uRes.y, 1.0), c = vec2(u_cx, u_cy);
  float far = length(max(c, 1.0 - c) * asp), s = max(u_softness, 0.0005);
  float r = mix(-s, far + s, uProgress), d = length((vUv - c) * asp);
  outColor = mix(from(vUv), to(vUv), 1.0 - smoothstep(r - s, r + s, d));
}
