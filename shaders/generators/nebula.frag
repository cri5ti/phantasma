// @name  Nebula
// @desc  slow domain-warped clouds with stars
// @blend screen
// @travel                              speed / audio-drive params; uTravel runs on them
//
// @param scale        number 2.2 0.2 10 0.01 group=Look
// @param warp         number 1.6 0 6 0.01 group=Look
// @param contrast     number 1.6 0.2 5 0.01 group=Look
// @param bassBoost    number 0.8 0 4 0.01 group=Look label="Bass glow"
// @param stars        number 0.6 0 2 0.01 group=Look
// @param colorA       color  #0b0630 group=Color
// @param colorB       color  #7a2cff group=Color
// @param colorC       color  #ff9a5a group=Color
// @param gain         number 1 0 4 0.01 group=Color

void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5*uRes) / uRes.y * u_scale;
  float t = uTravel * 0.08;
  vec2 q = vec2(fbm(uv + t), fbm(uv + vec2(5.2,1.3) - t));
  vec2 r = vec2(fbm(uv + u_warp*q + vec2(1.7,9.2) + t*1.3), fbm(uv + u_warp*q + vec2(8.3,2.8)));
  float f = fbm(uv + u_warp * r);
  f = pow(clamp(f, 0.0, 1.0), u_contrast);
  vec3 col = mix(u_colorA.rgb, u_colorB.rgb, clamp(f*2.0, 0.0, 1.0));
  col = mix(col, u_colorC.rgb, clamp(length(q) * f * (0.6 + u_bassBoost * uBass), 0.0, 1.0));
  vec2 g = floor(gl_FragCoord.xy / 3.0);
  float st = step(0.997, hash(g)) * (0.5 + 0.5 * sin(uTime * 3.0 + hash(g + 3.1) * 40.0)) * u_stars;
  col += st * (0.6 + uHigh);
  outColor = vec4(col * u_gain, 1.0);
}
