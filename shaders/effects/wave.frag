// @name  Wave
// @desc  ripples bending the picture, bigger with the bass
// @param amplitude  number 14 0 200 0.5 hint="stage px"
// @param wavelength number 220 20 1200 1 hint="stage px"
// @param speed      number 0.6 -8 8 0.05 hint="waves per second"
// @param angle      number 0 -180 180 1 hint="the direction pixels move in"
// @param rings      bool   false hint="circular ripples from the centre"
// @param bass       number 1 0 6 label="Bass boost"

void main(){
  vec2 p = (vUv - 0.5) * uRes / uPx;                                 // stage px from the centre
  float a = radians(u_angle);
  vec2 dir = u_rings > 0.5 ? p / max(length(p), 1.0) : vec2(cos(a), sin(a));
  float along = u_rings > 0.5 ? length(p) : dot(p, vec2(-sin(a), cos(a)));
  vec2 off = dir * sin(6.2831853 * (along / u_wavelength - uTime * u_speed)) * u_amplitude * (1.0 + u_bass * uBass);
  vec2 uv = vUv + off * uPx / uRes;
  outColor = src(1.0 - abs(mod(uv, 2.0) - 1.0));
}
