// @name  Tunnel
// @desc  a ringed tunnel that drives with the audio
// @blend screen
// @travel                              speed / audio-drive params; uTravel runs on them
//
// @param rings        number 6 1 30 0.1 group=Look
// @param segments     number 12 0 64 1 group=Look
// @param twist        number 0.3 -3 3 0.01 group=Look
// @param thickness    number 0.08 0.005 0.5 0.005 group=Look
// @param pulse        number 0.6 0 3 0.01 group=Look label="Beat pulse"
// @param cx           number 0.5 0 1 0.005 group=Look label="Center X"
// @param cy           number 0.5 0 1 0.005 group=Look label="Center Y"
// @param colorA       color  #ff4fd8 group=Color
// @param colorB       color  #3ad7ff group=Color
// @param fog          number 1.2 0 5 0.01 group=Color
// @param gain         number 1 0 4 0.01 group=Color

void main(){
  vec2 uv = (gl_FragCoord.xy - vec2(u_cx, u_cy)*uRes) / uRes.y;
  float r = length(uv); float a = atan(uv.y, uv.x);
  float z = 0.35 / max(r, 1e-3);
  float zz = z + uTravel;
  // anti-aliased lines of roughly constant on-screen width (thickness ≈ px / 25)
  float rv = zz * u_rings / 6.0;
  float ring = 0.5 - abs(fract(rv) - 0.5);
  float w = u_thickness * 25.0 * (1.0 + u_pulse * uPulse);
  float line = 1.0 - smoothstep(0.0, w * fwidth(rv) + 1e-4, ring);
  float sv = (a / 6.2831 + zz * u_twist * 0.1) * u_segments;
  float sd = 0.5 - abs(fract(sv) - 0.5);
  float seg = u_segments > 0.5 ? 1.0 - smoothstep(0.0, w * 0.6 * fwidth(sv) + 1e-4, sd) : 0.0;
  float s = spec(fract(a / 6.2831 + 0.5));
  vec3 col = mix(u_colorA.rgb, u_colorB.rgb, 0.5 + 0.5 * sin(zz * 0.7 + a * 2.0 * u_twist));
  float v = (line + seg * 0.6) * (0.6 + 1.4 * s) ;
  float fog = exp(-u_fog * max(z - 0.4, 0.0) * 0.6) * smoothstep(0.0, 0.08, r);
  vec3 c = min(col * v * fog * u_gain * (1.0 + 0.6 * uBass), vec3(1.0));
  outColor = vec4(c, max(c.r, max(c.g, c.b)));
}
