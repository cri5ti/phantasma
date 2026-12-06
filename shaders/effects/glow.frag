// @name  Glow
// @desc  bright parts bloom into their surroundings
// @mipmaps
// @param threshold number 0.6 0 0.99 hint="how bright a pixel has to be to glow"
// @param intensity number 1.4 0 6
// @param radius    number 48 2 240 1 hint="stage px"
// @param tint      color  #ffffff
// @param bass      number 0.5 0 4 label="Bass boost"

void main(){
  vec4 base = src(vUv);
  float rad = u_radius * uPx, lod = log2(max(1.0, rad / 10.0));
  float turn = hash(gl_FragCoord.xy) * 6.2831;
  vec3 acc = vec3(0.0);
  float sum = 0.0;
  for (int i = 0; i < 64; i++) {
    float f = (float(i) + 0.5) / 64.0, r = sqrt(f) * rad, a = float(i) * 2.39996 + turn * 0.15;
    vec4 s = textureLod(uSrc, vUv + vec2(cos(a), sin(a)) * r / uRes, lod);
    float k = max(luma(s.rgb) - u_threshold, 0.0) / (1.0 - u_threshold), w = 1.0 - 0.8 * f;
    acc += s.rgb * s.a * k * w;
    sum += w;
  }
  vec3 glow = clamp(acc / sum * u_intensity * (1.0 + u_bass * uBass) * u_tint.rgb, 0.0, 1.0);
  vec3 pm = screenB(base.rgb * base.a, glow);
  float al = max(base.a, max(glow.r, max(glow.g, glow.b)));
  outColor = vec4(pm / max(al, 1e-4), al);
}
