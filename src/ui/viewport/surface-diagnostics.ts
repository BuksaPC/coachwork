import * as THREE from 'three';

export type SurfaceView = 'paint' | 'zebra' | 'curvature';

/** World-fixed stripe environment reflected by the interpolated surface normal, not painted UV stripes. */
export function diagnosticMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'Surface diagnostics', side: THREE.DoubleSide, toneMapped: false,
    uniforms: { curvatureView: { value: false } },
    vertexShader: `
      varying vec3 worldPoint;
      varying vec3 worldNormal;
      void main() {
        vec4 p = modelMatrix * vec4(position, 1.0);
        worldPoint = p.xyz;
        worldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * p;
      }`,
    fragmentShader: `
      uniform bool curvatureView;
      varying vec3 worldPoint;
      varying vec3 worldNormal;
      void main() {
        vec3 n = normalize(worldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
        vec3 colour;
        if (curvatureView) {
          // Screen derivative estimate of normal change per metre. Diagnostic, not signed Gaussian curvature.
          float k = length(dFdx(n)) / max(length(dFdx(worldPoint)), 0.00001)
                  + length(dFdy(n)) / max(length(dFdy(worldPoint)), 0.00001);
          float t = clamp(log2(1.0 + k) / 4.0, 0.0, 1.0);
          colour = t < 0.5 ? mix(vec3(0.05,0.2,0.95), vec3(0.05,0.9,0.35), t*2.0)
                           : mix(vec3(0.05,0.9,0.35), vec3(1.0,0.12,0.03), t*2.0-1.0);
        } else {
          vec3 r = reflect(normalize(worldPoint - cameraPosition), n);
          float phase = atan(r.y, r.x) * 12.0 + r.z * 5.0;
          float wave = sin(phase);
          float aa = max(fwidth(phase), 0.005);
          float stripe = smoothstep(-aa, aa, wave);
          colour = mix(vec3(0.025), vec3(0.96), stripe);
        }
        gl_FragColor = vec4(colour, 1.0);
      }`
  });
}
