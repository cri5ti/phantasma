// @name  Synth Grid
// @desc  retro horizon: sun, sky and a perspective grid
// @blend screen
// @travel                              speed / audio-drive params; uTravel runs on them
//
// @param horizon      number 0.55 0.1 0.9 0.005 group=Look
// @param density      number 10 1 40 0.1 group=Look
// @param lineWidth    number 0.03 0.002 0.2 0.001 group=Look
// @param sunSize      number 0.28 0 0.8 0.005 group=Look
// @param terrain      number 0.6 0 3 0.01 group=Look label="Spectrum hills"
// @param gridColor    color  #ff3ad1 group=Color
// @param skyA         color  #07001a group=Color
// @param skyB         color  #3a0b52 group=Color
// @param sunA         color  #ffd34f group=Color
// @param sunB         color  #ff2d95 group=Color

void main(){
  vec2 uv = gl_FragCoord.xy / uRes;
  float asp = uRes.x / uRes.y;
  vec3 col;
  if (uv.y > u_horizon) {
    float k = (uv.y - u_horizon) / (1.0 - u_horizon);
    col = mix(u_skyB.rgb, u_skyA.rgb, k);
    vec2 sp = vec2((uv.x - 0.5) * asp, uv.y - u_horizon - u_sunSize * 0.55);
    float d = length(sp);
    float sz = u_sunSize * (1.0 + 0.08 * uBass);
    if (d < sz) {
      float sy = (sp.y / sz) * 0.5 + 0.5;
      float bars = step(0.5, fract(sy * 10.0 + uTravel * 0.3)) + step(0.55, sy);
      col = mix(col, mix(u_sunB.rgb, u_sunA.rgb, sy), clamp(bars, 0.0, 1.0));
    }
    col += u_sunB.rgb * 0.25 * exp(-d * 6.0) * (1.0 + uRms);
  } else {
    float y = (u_horizon - uv.y) / u_horizon;
    float z = 1.0 / max(y, 1e-3);
    float x = (uv.x - 0.5) * asp * z;
    float hill = spec(clamp(abs(uv.x - 0.5) * 2.0, 0.0, 1.0)) * u_terrain * smoothstep(0.0, 0.5, abs(uv.x - 0.5));
    float gz = fract((z + uTravel) * u_density * 0.1);
    float gx = fract(x * u_density * 0.1 + hill * 0.3);
    float w = u_lineWidth * z * 0.4;
    float line = max(smoothstep(w, 0.0, min(gz, 1.0 - gz)), smoothstep(w, 0.0, min(gx, 1.0 - gx)));
    float fade = smoothstep(0.0, 0.25, y);
    col = mix(u_skyA.rgb * 0.5, u_gridColor.rgb * (1.2 + uPulse), line * fade);
  }
  outColor = vec4(col, 1.0);
}
