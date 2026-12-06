// @name  Vignette
// @desc  darkens (or tints) the picture toward its edges
// @param amount   number 0.65 0 1
// @param size     number 0.75 0 1.5 0.01 hint="where it sits: 0 = centre, 1 = the corners"
// @param softness number 0.4 0.01 1
// @param round    number 1 0 1 0.01 label="Roundness" hint="1 = a circle, 0 = follows the frame"
// @param color    color  #000000
// @param kick     number 0 0 1 label="Beat pulse"

void main(){
  vec4 c = src(vUv);
  vec2 asp = vec2(mix(1.0, uRes.x / uRes.y, u_round), 1.0);
  float d = length((vUv - 0.5) * 2.0 * asp) / length(asp);          // 0 centre → 1 corner
  float v = smoothstep(u_size - u_softness, u_size + u_softness, d);
  float k = clamp(v * u_amount * (1.0 + u_kick * uPulse) * u_color.a, 0.0, 1.0);
  outColor = vec4(mix(c.rgb, u_color.rgb, k), c.a);
}
