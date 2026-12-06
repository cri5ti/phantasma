// @name  Zoom through
// @desc  rushes into the current clip and out of the next one
// @param amount number 0.5 0 0.95
// @param blur   number 0.25 0 0.6 0.005

void main(){
  float p = uProgress, mid = sin(3.14159265 * p), j = hash(gl_FragCoord.xy);
  vec2 d = vUv - 0.5;
  float mixer = smoothstep(0.35, 0.65, p), s = u_blur * mid;
  vec4 acc = vec4(0.0);
  for (int i = 0; i < 24; i++) {
    float k = 1.0 - s * ((float(i) + (s > 0.0 ? j : 0.0)) / 24.0);
    vec4 a = from(0.5 + d * k * (1.0 - u_amount * p));
    vec4 b = to(0.5 + d * k * (1.0 - u_amount * (1.0 - p)));
    acc += mix(a, b, mixer);
  }
  outColor = acc / 24.0;
}
