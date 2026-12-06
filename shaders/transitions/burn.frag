// @name  Burn
// @desc  the next clip burns through in ragged patches with a glowing rim
// @param scale    number 3.5 0.5 20 0.1 hint="size of the patches (bigger = smaller)"
// @param softness number 0.03 0 0.5 0.005
// @param rim      number 0.09 0 0.5 0.005 label="Rim width"
// @param glow     color  #ff8a2a

void main(){
  float n = clamp((fbm(vUv * vec2(uRes.x / uRes.y, 1.0) * u_scale) - 0.2) / 0.6, 0.0, 1.0);
  float s = max(u_softness, 0.0005), th = mix(-s - u_rim, 1.0 + s + u_rim, uProgress);
  vec4 a = from(vUv), b = to(vUv);
  vec4 c = mix(a, b, 1.0 - smoothstep(th - s, th + s, n));
  float e = u_rim > 0.0 ? 1.0 - smoothstep(0.0, u_rim, abs(n - th)) : 0.0;
  float cover = max(a.a, b.a) * u_glow.a;
  c = mix(c, vec4(u_glow.rgb + 0.5 * e * e, 1.0) * cover, e * u_glow.a);
  outColor = c;
}
