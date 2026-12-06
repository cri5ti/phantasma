// @name Shader
// A project shader used as a generator clip, recompiled on save. See src/gen/userShaders.ts for everything available.
//
// Header lines → inspector controls + injected uniforms (don't declare them yourself):
//   @tex plate        → sampler2D t_plate, vec2 t_plate_size (px) — pick the image in the inspector
//   @param gain ...   → float u_gain        @param tint color ... → vec4 u_tint
//
// @param colorA  color  #14083a
// @param colorB  color  #ff7a4d
// @param scale   number 3 0.5 12
// @param gain    number 1 0 4
// @param loopSec number 8 0.5 60 group=Loop hint="the animation repeats exactly every N seconds"

void main(){
  float ph = fract(uTime / u_loopSec);           // 0..1 loop phase: build all motion from it for seamless loops
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y * u_scale;
  vec2 drift = vec2(cos(6.2831853 * ph), sin(6.2831853 * ph)) * 0.6;
  float n = fbm(uv + drift + fbm(uv - drift));
  vec3 c = mix(u_colorA.rgb, u_colorB.rgb, smoothstep(0.25, 0.75, n)) * u_gain;
  c *= 1.0 + 0.3 * uPulse;                       // a kick on each beat
  outColor = vec4(c, 1.0);
}
