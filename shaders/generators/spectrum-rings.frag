// @name  Spectrum Rings
// @desc  concentric rings lit by the spectrum
// @blend screen
// @travel                              speed / audio-drive params; uTravel runs on them
//
// @param rings        number 18 2 60 1 group=Look
// @param radius       number 0.45 0.05 1.5 0.005 group=Look
// @param sharp        number 0.35 0.01 1 0.01 group=Look label="Sharpness"
// @param cx           number 0.5 0 1 0.005 group=Look label="Center X"
// @param cy           number 0.5 0 1 0.005 group=Look label="Center Y"
// @param colorA       color  #00f0ff group=Color
// @param colorB       color  #ff2fa0 group=Color
// @param gain         number 1.2 0 4 0.01 group=Color

void main(){
  vec2 uv = (gl_FragCoord.xy - vec2(u_cx,u_cy)*uRes) / uRes.y;
  float r = length(uv) / u_radius;
  float k = r * u_rings;
  float idx = floor(k);
  float s = spec(idx / u_rings);
  float band = smoothstep(u_sharp, 0.0, abs(fract(k - uTravel*0.5) - 0.5)) * step(r, 1.0);
  vec3 col = mix(u_colorA.rgb, u_colorB.rgb, idx / u_rings);
  vec3 c = col * band * pow(s, 1.5) * u_gain * (1.0 + 0.5*uPulse);
  outColor = vec4(c, clamp(max(c.r, max(c.g, c.b)), 0.0, 1.0));
}
