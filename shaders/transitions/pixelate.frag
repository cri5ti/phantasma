// @name  Pixelate
// @desc  breaks into blocks and sharpens up as the next clip
// @param size number 90 4 300 1 hint="biggest block, stage px"

void main(){
  float p = uProgress, cell = u_size * uPx * sin(3.14159265 * p);
  vec2 uv = vUv;
  if (cell > 1.0) uv = ((floor((gl_FragCoord.xy - 0.5 * uRes) / cell) + 0.5) * cell + 0.5 * uRes) / uRes;
  outColor = mix(from(uv), to(uv), smoothstep(0.4, 0.6, p));
}
