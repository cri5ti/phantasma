// @name  Film grain
// @desc  moving grain, stronger in the shadows
// @param amount  number 0.18 0 1
// @param size    number 1.5 0.5 8 0.1 hint="grain size, stage px"
// @param shadows number 0.5 0 1 label="Favour shadows"
// @param colored bool   false label="Colour grain"

float h(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }

void main(){
  vec4 c = src(vUv);
  vec2 cell = floor(gl_FragCoord.xy / max(1.0, u_size * uPx));
  float frame = mod(floor(uTime * uFps + 0.5), 997.0);
  float n = h(vec3(cell, frame));
  vec3 g = u_colored > 0.5 ? vec3(n, h(vec3(cell, frame + 313.0)), h(vec3(cell, frame + 631.0))) : vec3(n);
  float w = mix(1.0, 1.0 - luma(c.rgb), u_shadows);
  outColor = vec4(clamp(c.rgb + (g - 0.5) * u_amount * 2.0 * w, 0.0, 1.0), c.a);
}
