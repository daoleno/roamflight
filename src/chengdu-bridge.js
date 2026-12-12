import * as T from 'three';

// Midpoints of the two 16 x 5 m end edges in the metre-quantized OSM deck.
// Keep all ornamental geometry inside the original 12 m flight envelope.
export const bridgeCentre = [7973.5, 6208];
export function coveredBridge(night) {
  const points = [],
    colors = [],
    tint = new T.Color();
  const stone = 0xb3aa98,
    trim = 0xe0d7bf,
    wood = 0x893f27,
    beam = 0x542d23,
    tile = 0x40474a,
    ridge = 0x65665c;
  const length = Math.hypot(25, 81),
    half = length / 2,
    dx = 25 / length,
    dz = -81 / length;
  const at = (u, v, h) => [u * dx - v * dz, h, u * dz + v * dx];
  function quad(a, b, c, d, color) {
    points.push(...a, ...b, ...c, ...a, ...c, ...d);
    tint.setHex(color);
    for (let k = 0; k < 6; k++) colors.push(tint.r, tint.g, tint.b);
  }
  function box(u, v, y, w, d, h, color) {
    const top = [],
      bottom = [];
    for (const [a, b] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      top.push(at(u + (a * w) / 2, v + (b * d) / 2, y + h));
      bottom.push(at(u + (a * w) / 2, v + (b * d) / 2, y));
    }
    quad(...top, color);
    for (let k = 0; k < 4; k++) {
      const n = (k + 1) % 4;
      quad(bottom[k], bottom[n], top[n], top[k], color);
    }
  }
  // Three arch barrels with a continuous soffit, voussoirs and stone spandrels.
  const span = length / 3;
  for (const mid of [-span, 0, span]) {
    function arch(i, v, extra = 0) {
      const a = (Math.PI * i) / 20;
      return at(
        mid - (span * 0.443 + extra) * Math.cos(a),
        v,
        -0.28 + (2.87 + extra) * Math.sin(a),
      );
    }
    for (let i = 0; i < 20; i++) {
      quad(arch(i, -8.36), arch(i, 8.36), arch(i + 1, 8.36), arch(i + 1, -8.36), 0x716859);
      for (const s of [-1, 1]) {
        const v = s * 8.36;
        quad(
          arch(i, v),
          arch(i + 1, v),
          arch(i + 1, v, 0.42),
          arch(i, v, 0.42),
          i % 2 ? trim : stone,
        );
        const a = arch(i, v, 0.42),
          b = arch(i + 1, v, 0.42);
        quad(a, b, [b[0], 3.44, b[2]], [a[0], 3.44, a[2]], stone);
      }
    }
  }
  for (let i = 0; i <= 3; i++)
    box(i * span - half, 0, -0.45, i === 0 || i === 3 ? 2.3 : 2.45, 16.72, 3.89, stone);
  box(0, 0, 3.44, length, 16.72, 0.3, trim);
  // Steps descend to the mapped bank paths at both ends.
  for (const end of [-1, 1])
    for (let n = 0; n < 12; n++) {
      box(end * (half + 0.27 + n * 0.54), 0, -0.15, 0.55, 13.6, 3.6 - n * 0.29, stone);
    }
  // The gallery has two parallel pitched roofs. Raise the hips at either end.
  for (const s of [-1, 1]) {
    const v = s * 6.53;
    box(0, v, 3.74, 78, 0.45, 0.63, stone);
    box(0, v, 4.43, 78, 0.25, 0.15, wood);
    box(0, v, 6.68, 78, 0.54, 0.32, beam);
    box(0, v, 7.01, 78, 0.34, 0.48, wood);
    box(0, v, 8.94, 78, 0.6, 0.35, wood);
    box(0, s * 5.85, 7.47, 77.8, 0.15, 1.47, 0x594539);
    for (let u = -39; u <= 39; u += 3) {
      box(u, v, 3.74, 0.31, 0.38, 5.67, wood);
      box(u, v, 6.32, 0.84, 0.53, 0.29, beam);
      box(u, v, 8.64, 0.91, 0.56, 0.3, beam);
      box(u, v, 3.74, 0.54, 0.54, 0.79, trim);
      if (u < 39) box(u + 1.5, v, 4.59, 0.12, 0.13, 0.33, wood);
      if (u < 39) box(u + 1.5, v, 4.92, 3, 0.19, 0.11, wood);
      if (u % 6 === 0) box(u, v + s * 0.49, 5.82, 0.35, 0.34, 0.52, 0xffac51);
    }
    for (let u = -40; u < 40; u += 1) {
      const lift = (t) => Math.pow(Math.abs(t) / 40, 14);
      const corner = (t, y, z) => at(t, s * z, y + lift(t) * 0.78);
      quad(
        corner(u, 6.68, 8.32),
        corner(u + 1, 6.68, 8.32),
        corner(u + 1, 7.48, 5.84),
        corner(u, 7.48, 5.84),
        tile,
      );
      for (const edge of [0, 8.32]) {
        const peak = (t) => at(t * 0.94, s * 4.16, 11.33 + 0.39 * lift(t));
        quad(
          corner(u, 9.12, edge),
          corner(u + 1, 9.12, edge),
          peak(u + 1),
          peak(u),
          u % 2 ? tile : 0x495055,
        );
      }
      quad(
        corner(u, 8.92, 8.32),
        corner(u + 1, 8.92, 8.32),
        corner(u + 1, 9.12, 8.32),
        corner(u, 9.12, 8.32),
        ridge,
      );
    }
    box(0, s * 4.16, 11.31, 76, 0.32, 0.24, ridge);
    for (const end of [-1, 1]) {
      const point = at(end * 37.6, s * 4.16, 11.72);
      quad(at(end * 40, 0, 9.9), at(end * 40, s * 8.32, 9.9), point, point, tile);
      box(end * 38, s * 4.16, 11.52, 0.46, 0.47, 0.43, ridge);
    }
  }
  const geom = new T.BufferGeometry();
  geom.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geom.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geom.computeVertexNormals();
  const mat = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.night = night;
    shader.fragmentShader =
      'uniform float night;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
   totalEmissiveRadiance+=vec3(1.,.44,.13)*night*(.38*diffuseColor.r+2.*step(.99,diffuseColor.r));`,
      );
  };
  const mesh = new T.Mesh(geom, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
