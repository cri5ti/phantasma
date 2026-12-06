// @name  Zoom blur
// @desc  streaks rushing out from a point, punching on the beat
// @param amount number 0.06 0 0.6 0.005
// @param kick   number 2 0 8 label="Beat kick"
// @param cx     number 0.5 0 1 label="Center X"
// @param cy     number 0.5 0 1 label="Center Y"

void main(){
  vec2 c = vec2(u_cx, u_cy), d = vUv - c;
  float s = min(0.9, u_amount * (1.0 + u_kick * uPulse)), j = hash(gl_FragCoord.xy);
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 40; i++) {
    vec4 v = src(c + d * (1.0 - s * (float(i) + j) / 40.0));
    acc += vec4(v.rgb * v.a, v.a);
  }
  acc /= 40.0;
  outColor = vec4(acc.rgb / max(acc.a, 1e-4), acc.a);
}
