// @name  Material (PBR)
// @desc  physically based surface for a clip: a face normal, metal / roughness / clear coat, bump, a key light and an environment picture it reflects
// @tex   env  optional=yes wrap=repeat label="Environment picture"
// @param nx         number 0.25 -1 1 0.01 label="Normal X" group=Surface hint="which way the surface faces, in the camera's space: x = to the right. Any length is fine, it is normalised"
// @param ny         number 0.12 -1 1 0.01 label="Normal Y" group=Surface hint="y = up"
// @param nz         number 0.95 -1 1 0.01 label="Normal Z" group=Surface hint="z = toward the camera: (0, 0, 1) faces the camera head-on"
// @param fov        number 30 2 120 0.5 label="Perspective" group=Surface hint="the angle the picture spans seen from the camera, degrees: small = flat and far (the surface looks the same everywhere), large = close and wide (it changes across it)"
// @param tint       color  #ffffff label="Base colour" group=Material hint="multiplies the picture, which is the surface's colour. For a metal it is also the colour of the reflection"
// @param metal      number 0 0 1 0.01 label="Metallic" group=Material hint="0 = dielectric (plastic, glass, paint), 1 = metal: no diffuse colour, the reflection takes the colour of the picture"
// @param rough      number 0.25 0 1 0.01 label="Roughness" group=Material hint="0 = a mirror, 1 = matte"
// @param spec       number 0.5 0 1 0.01 label="Specular" group=Material hint="reflectivity straight on, for non-metals: 0.5 is 4 % (glass, plastic), 0 none, 1 = 16 % (gems)"
// @param aniso      number 0 0 1 0.01 label="Anisotropy" group=Material hint="stretches the highlight across the grain, like brushed metal or satin"
// @param anisoRot   number 0 -90 90 1 label="Grain angle" group=Material hint="degrees, in the picture: 0 = the grain runs left to right"
// @param lit        number 0 0 1 0.01 label="Lit picture" group=Material hint="0 = the picture is a light of its own (a screen: only the reflection is added). 1 = the picture is paint or print, lit by the key light and the environment"
// @param drive      select none options=none,roughness,metallic,reflectivity label="Picture drives" group=Material hint="the picture's brightness changes this property: bright areas of a print can be glossy while dark ones stay matte"
// @param driveAmt   number 1 0 1 0.01 label="Drive amount" group=Material
// @param driveInv   bool   false label="Invert" group=Material
// @param coat       number 0 0 1 0.01 label="Clear coat" group=Coat hint="a thin glossy layer on top of everything, like varnish or a car's paint: 4 % reflection and its own roughness"
// @param coatRough  number 0.05 0 1 0.01 label="Coat roughness" group=Coat
// @param bumpFrom   select none options=none,picture,grain,brushed,hammered label="Bump from" group=Bump hint="picture: the picture's brightness is a relief. The others are surface textures"
// @param bumpAmt    number 0.2 0 1 0.01 label="Bump strength" group=Bump hint="how far the relief tilts the surface"
// @param bumpSize   number 1 0.2 8 0.05 label="Bump size" group=Bump hint="picture: pixels of blur. Textures: size of the features, about 24 px at 1.0"
// @param light      number 2.5 0 20 0.05 label="Key light" group=Light hint="brightness of the light. The highlight it gives on the surface moves with the normal"
// @param lightAz    number 30 -180 180 1 label="Direction" group=Light hint="where the light is, seen from the surface: degrees to the right of straight behind the camera"
// @param lightEl    number 35 -30 89 1 label="Height" group=Light hint="degrees above the camera's level"
// @param lightSize  number 0.25 0 1 0.01 label="Softness" group=Light hint="0 = a point (tiny hard highlight), 1 = a big softbox"
// @param lightColor color  #fff4e6 label="Light colour" group=Light
// @param ambient    number 0.35 0 3 0.01 label="Ambient" group=Light hint="even light on a lit picture, from the environment's overall colour"
// @param envMode    select panorama options=panorama,picture,none label="Environment" group=Environment hint="panorama: a 360° picture (2:1) all around. picture: an ordinary photo hanging behind the camera. none: a soft studio sky"
// @param envSize    number 90 20 180 1 label="Picture width" group=Environment hint="picture mode: the angle the photo spans seen from the surface, degrees"
// @param envYaw     number 0 -180 180 1 label="Turn" group=Environment hint="turns the environment around the vertical axis, degrees"
// @param envPitch   number 0 -90 90 1 label="Tilt" group=Environment hint="turns the environment up or down, degrees"
// @param envExp     number 1 0 8 0.01 label="Exposure" group=Environment hint="brightness of what is reflected"
// @param envHdr     number 0.35 0 1 0.01 label="HDR boost" group=Environment hint="an ordinary picture tops out at white. This lets its brightest parts (lamps, windows, the sun) reflect far brighter"
// @param envFlip    bool   false label="Mirror left-right" group=Environment hint="the reflection of a picture is mirrored; turn on if text in it should read the other way"
// @param skyTop     color  #7f9cc4 label="Sky (no picture)" group=Environment hint="the colours of the studio sky used without a picture"
// @param skyHorizon color  #dfe6ee label="Horizon (no picture)" group=Environment
// @param skyGround  color  #3a3733 label="Ground (no picture)" group=Environment
// @param exposure   number 1 0 4 0.01 label="Exposure" group=Output hint="multiplies the reflections and highlights"
// @param amount     number 1 0 1 0.01 label="Amount" group=Output hint="mixes the effect with the untouched picture"
// @param view       select final options=final,reflection,normal label="View" group=Output hint="reflection: the added light only, on black. normal: the surface normal as colour (after the bump)"
// @param keep       bool   true label="Only on the picture" group=Output hint="off: reflections also light transparent parts of the clip, as glass in front of what is behind"

const float PI = 3.14159265;

vec3 dirOf(float az, float el) {
  az = radians(az); el = radians(el);
  return vec3(sin(az) * cos(el), sin(el), cos(az) * cos(el));       // x right, y up, z toward the camera
}

vec3 rotY(vec3 d, float a) { float c = cos(a), s = sin(a); return vec3(c * d.x + s * d.z, d.y, -s * d.x + c * d.z); }
vec3 rotX(vec3 d, float a) { float c = cos(a), s = sin(a); return vec3(d.x, c * d.y - s * d.z, s * d.y + c * d.z); }

vec3 skyAt(vec3 d) {
  float h = d.y;
  vec3 up = mix(u_skyHorizon.rgb, u_skyTop.rgb, smoothstep(0.0, 0.85, h));
  vec3 dn = mix(u_skyHorizon.rgb * 0.7, u_skyGround.rgb, smoothstep(0.0, -0.45, h));
  vec3 c = h > 0.0 ? up : dn;
  return c * (0.65 + 0.35 * smoothstep(-0.3, 0.5, d.z));            // a little brighter behind the camera
}

// the environment seen along direction d (camera space), blurred for roughness `rg` (0 mirror … 1 matte)
vec3 envAt(vec3 d, float rg) {
  d = rotX(rotY(d, radians(u_envYaw)), radians(u_envPitch));
  if (u_envFlip > 0.5) d.x = -d.x;
  vec3 c;
  bool has = t_env_size.x > 0.5 && u_envMode < 1.5;
  if (!has) {
    c = skyAt(d);
  } else {
    float mx = log2(max(t_env_size.x, t_env_size.y));
    if (u_envMode < 0.5) {
      // panorama: longitude 0 is straight behind the camera (+z), latitude from the horizon
      vec2 uv = vec2(0.5 + atan(d.x, d.z) / (2.0 * PI), 0.5 + asin(clamp(d.y, -1.0, 1.0)) / PI);
      float lod = clamp(mx * 0.95 * pow(rg, 0.7) - 0.5, 0.0, mx);
      c = textureLod(t_env, uv, lod).rgb;
    } else {
      // picture: a flat photo hanging behind the camera, spanning envSize degrees
      float tz = max(d.z, 1e-3);
      float ar = t_env_size.x / t_env_size.y;
      float tn = tan(radians(u_envSize) * 0.5);
      vec2 p = vec2(d.x / tz / tn, d.y / tz / tn * ar) * 0.5 + 0.5;
      float edge = smoothstep(0.0, 0.04 + 0.3 * rg, min(min(p.x, 1.0 - p.x), min(p.y, 1.0 - p.y)));
      float lod = clamp(mx * 0.8 * pow(rg, 0.7), 0.0, mx);
      vec3 pic = textureLod(t_env, clamp(p, 0.0, 1.0), lod).rgb;
      c = mix(skyAt(d), pic, edge * smoothstep(0.0, 0.15, d.z));
    }
    // an 8-bit picture stops at white: stretch its brightest parts so lamps and windows reflect like lights
    float l = luma(c);
    c *= 1.0 + u_envHdr * 12.0 * pow(clamp(l, 0.0, 1.0), 4.0);
  }
  return c * u_envExp;
}

// bump height at picture pixel position p (gl_FragCoord units)
float heightAt(vec2 px) {
  float s = 24.0 * u_bumpSize * uPx;
  if (u_bumpFrom > 3.5) {                                           // hammered: dimples
    vec2 q = px / s;
    return 1.0 - abs(2.0 * noise(q) - 1.0) * 0.5 - 0.5 * noise(q * 2.3 + 7.0);
  }
  if (u_bumpFrom > 1.5 && u_bumpFrom < 2.5) {                       // grain
    return fbm(px / s * 2.0);
  }
  if (u_bumpFrom > 2.5) {                                           // brushed: long thin streaks
    float a = radians(u_anisoRot);
    vec2 q = vec2(cos(a) * px.x + sin(a) * px.y, -sin(a) * px.x + cos(a) * px.y);
    return fbm(vec2(q.x / (s * 14.0), q.y / (s * 0.12)));
  }
  return luma(src(px / uRes).rgb);                                  // picture
}

void main() {
  vec4 base = src(vUv);
  vec3 alb = base.rgb * u_tint.rgb;
  float asp = uRes.x / uRes.y;
  vec2 q = (vUv - 0.5) * 2.0;
  vec2 px = gl_FragCoord.xy;

  // ---- surface: normal, with the bump tilted in ----
  vec3 N = vec3(u_nx, u_ny, u_nz);
  N = length(N) < 1e-3 ? vec3(0.0, 0.0, 1.0) : normalize(N);
  if (u_bumpFrom > 0.5 && u_bumpAmt > 0.0) {
    float e = u_bumpFrom < 1.5 ? 1.5 * u_bumpSize * uPx : 24.0 * u_bumpSize * uPx * 0.35;
    float gx = heightAt(px + vec2(e, 0.0)) - heightAt(px - vec2(e, 0.0));
    float gy = heightAt(px + vec2(0.0, e)) - heightAt(px - vec2(0.0, e));
    float k = u_bumpFrom < 1.5 ? 4.0 : 0.4;                          // a picture's brightness changes slowly: boost it
    N = normalize(N + u_bumpAmt * k * vec3(-gx, -gy, 0.0) * 1.5);
  }

  vec3 vray = normalize(vec3(q.x * tan(radians(u_fov) * 0.5), q.y * tan(radians(u_fov) * 0.5) / asp, -1.0));
  vec3 V = -vray;
  float NV = dot(N, V);
  vec3 R = reflect(vray, N);

  // ---- material: the picture can drive one property ----
  float rg = u_rough, mt = u_metal, rf = 1.0;
  float dv = luma(base.rgb);
  dv = u_driveInv > 0.5 ? 1.0 - dv : dv;
  if (u_drive > 2.5) rf = mix(1.0, dv, u_driveAmt);
  else if (u_drive > 1.5) mt = mix(mt, dv, u_driveAmt);
  else if (u_drive > 0.5) rg = mix(rg, dv, u_driveAmt);
  rg = clamp(rg, 0.0, 1.0);

  vec3 F0 = mix(vec3(0.16 * u_spec), alb, mt);
  float fr = pow(1.0 - clamp(NV, 0.0, 1.0), 5.0) * smoothstep(0.0, 0.1, NV);
  vec3 F = (F0 + (max(vec3(1.0 - rg), F0) - F0) * fr) * smoothstep(0.0, 0.1, NV);   // Schlick, softened by roughness

  // ---- environment: what the surface reflects, and what lights it ----
  vec3 spec = F * envAt(R, rg) * rf;
  vec3 irr = envAt(N, 1.0);                                        // the whole environment, blurred away

  // ---- the key light: anisotropic GGX highlight ----
  vec3 L = normalize(dirOf(u_lightAz, u_lightEl));
  vec3 H = normalize(L + V);
  float NL = max(dot(N, L), 0.0), NH = max(dot(N, H), 0.0), LH = max(dot(L, H), 0.0);
  vec3 T0 = abs(N.y) > 0.99 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), N));
  vec3 B0 = cross(N, T0);
  float ar = radians(u_anisoRot);
  vec3 T = normalize(cos(ar) * vec3(1.0, 0.0, 0.0) - sin(ar) * vec3(0.0, 1.0, 0.0));
  T = normalize(T - N * dot(T, N));
  vec3 B = cross(N, T);
  float a = max(rg * rg, 0.002) + u_lightSize * 0.3;
  float ax = max(a * (1.0 + u_aniso), 0.002), ay = max(a * (1.0 - u_aniso), 0.002);
  float dT = dot(H, T) / ax, dB = dot(H, B) / ay;
  float dd = dT * dT + dB * dB + NH * NH;
  float D = 1.0 / (PI * ax * ay * dd * dd);
  float vis = 0.25 / max(LH * LH, 0.05);
  vec3 Fl = F0 + (vec3(1.0) - F0) * pow(1.0 - LH, 5.0);
  vec3 lightSpec = Fl * D * vis * NL * u_light * u_lightColor.rgb * rf * 0.12;
  spec += lightSpec;

  // ---- clear coat on top ----
  float fc = (0.04 + 0.96 * fr) * u_coat * smoothstep(0.0, 0.1, NV);
  if (u_coat > 0.0) {
    float cr = u_coatRough;
    float ac = max(cr * cr, 0.002) + u_lightSize * 0.3;
    float dc = NH * NH * (ac * ac - 1.0) + 1.0;
    float Dc = ac * ac / (PI * dc * dc);
    float cl = (0.04 + 0.96 * pow(1.0 - LH, 5.0)) * Dc * vis * NL * u_light * 0.12 * u_coat;
    spec = spec * (1.0 - fc) + fc * envAt(R, cr) * rf + cl * u_lightColor.rgb;
  }

  // ---- diffuse: the picture, lit or self-lit ----
  vec3 lightD = u_ambient * irr * 0.5 + u_light * NL * 0.25 * u_lightColor.rgb;
  vec3 diff = alb * mix(vec3(1.0), (1.0 - mt) * lightD * (1.0 - F) * (1.0 - fc), u_lit);

  vec3 add = spec * u_exposure;
  vec3 soft = 1.0 - exp(-add);                                      // a soft shoulder instead of a hard clip
  soft += (hash(gl_FragCoord.xy) - 0.5) * (1.5 / 255.0) * step(0.002, luma(soft));   // against banding

  float k8 = u_keep > 0.5 ? base.a : 1.0;
  vec3 lit = clamp(diff, 0.0, 1.0);
  vec3 col;
  if (u_view > 1.5) col = N * 0.5 + 0.5;
  else if (u_view > 0.5) col = soft;
  else col = 1.0 - (1.0 - lit * base.a) * (1.0 - clamp(soft, 0.0, 1.0) * k8);   // premultiplied: picture, then the light screened on
  float al = u_keep > 0.5 ? base.a : max(base.a, max(soft.r, max(soft.g, soft.b)));
  if (u_view > 0.5) al = 1.0;
  vec4 res = vec4(col / max(al, 1e-4), al);
  outColor = mix(base, res, u_amount);
}
