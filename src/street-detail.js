import * as T from 'three';

const roadTypes = new Set(['street', 'motor', 'main', 'bridge']);
function noise(x, z) {
  const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

// A junction must have three or more incident street segments. A bend or a
// crossing of unconnected grade-separated roads doesn't create a crosswalk.
export function roadSegments(records) {
  const nodes = new Map(),
    segments = [];
  function node(x, z, width) {
    const key = x + ',' + z;
    if (!nodes.has(key)) nodes.set(key, { x, z, count: 0, width });
    const n = nodes.get(key);
    n.count++;
    n.width = Math.max(width, n.width);
    return n;
  }
  for (const [kind, name, width, rings] of records) {
    if (!roadTypes.has(kind) || width < 4) continue;
    for (const path of rings) {
      for (let k = 2; k < path.length; k += 2) {
        const x = path[k - 2],
          z = path[k - 1],
          dx = path[k] - x,
          dz = path[k + 1] - z,
          length = Math.hypot(dx, dz);
        if (length < 0.5) continue;
        segments.push({
          a: node(x, z, width),
          b: node(x + dx, z + dz, width),
          width,
          kind,
          name,
          length,
          dx: dx / length,
          dz: dz / length,
        });
      }
    }
  }
  return segments;
}

// Reserve mapped features first. This metre-scale working mask is discarded
// after sampling. Never distribute trees across the generic 'green' category:
// the source also includes agricultural fields and sports grounds.
function plantingMask(records, landscape, size, trace) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size / 2;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  c.scale(0.5, 0.5);
  c.strokeStyle = c.fillStyle = 'black';
  c.lineJoin = c.lineCap = 'round';
  for (const [kind, , w, rings] of records) {
    if (kind === 'p' || kind === 'green') continue;
    const line = roadTypes.has(kind) || kind === 'river' || kind === 'path';
    trace(c, rings, !line);
    if (!line) c.fill('evenodd');
    c.lineWidth = line ? w : 4;
    c.stroke();
  }
  for (const [kind, path] of landscape) {
    if (['pitch', 'swimming_pool', 'fountain', 'track', 'flowerbed'].includes(kind)) {
      trace(c, [path], true);
      c.fill();
    }
  }
  const data = c.getImageData(0, 0, canvas.width, canvas.height).data;
  canvas.width = 1;
  return (x, z) => {
    if (x < 1 || z < 1 || x >= size - 1 || z >= size - 1) return false;
    const n = (Math.floor(x / 2) + (Math.floor(z / 2) * size) / 2) * 4 + 3;
    if (data[n] > 80) return false;
    for (let m = -1; m <= 1; m++)
      for (let k = -1; k <= 1; k++) data[n + 4 * k + 2 * size * m] = 255;
    return true;
  };
}

function distanceToTile(x, z, size) {
  return Math.hypot(
    Math.max(0, Math.abs(x - size / 2) - size / 2),
    Math.max(0, Math.abs(z - size / 2) - size / 2),
  );
}
function grove(group, trees, ground, light, grain, size) {
  const count = trees.length;
  if (!count) return () => {};
  const obj = new T.Object3D(),
    colour = new T.Color();
  function batch(geo, n) {
    const mesh = new T.InstancedMesh(
      geo,
      new T.MeshLambertMaterial({ vertexColors: !!geo.attributes.color }),
      n,
    );
    if (geo.attributes.color)
      mesh.material.onBeforeCompile = (shader) => {
        shader.uniforms.grain = { value: grain };
        shader.vertexShader =
          'varying vec3 canopyPoint;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
      canopyPoint=(instanceMatrix*vec4(position,1.)).xyz;`,
          );
        shader.fragmentShader =
          'varying vec3 canopyPoint;uniform sampler2D grain;\n' +
          shader.fragmentShader.replace(
            '#include <color_fragment>',
            `#include <color_fragment>
      vec2 uv=canopyPoint.xz+canopyPoint.y*vec2(.61,-.87);
      float speck=texture2D(grain,uv*.038).r;
      float leaf=texture2D(grain,uv*.011).r;
      float light=smoothstep(.16,.8,leaf*.64+speck*.36);
      diffuseColor.rgb*=.5+light;
      totalEmissiveRadiance+=diffuseColor.rgb*.12;
      if(speck<.24&&leaf<.46)discard;`,
          );
      };
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  }
  function crown(detail) {
    const geo = new T.IcosahedronGeometry(1, detail),
      p = geo.attributes.position,
      colors = [];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i),
        v = noise(x + 3 * y, z);
      const r = 0.88 + 0.22 * v;
      p.setXYZ(i, x * r, y * r, z * r);
      const tint = 0.72 + 0.34 * y + 0.22 * v;
      colors.push(tint * (1 + 0.16 * y), tint, tint * 0.86);
    }
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    return geo;
  }
  const mass = batch(crown(0), count),
    trunks = batch(new T.CylinderGeometry(0.13, 0.22, 4.8, 4), count);
  mass.castShadow = true;
  const lobes = light ? 3 : 5;
  const leaves = batch(crown(light ? 0 : 1), count * lobes);
  const samples = [];
  for (const [i, [x, z]] of trees.entries()) {
    const v = noise(x, z),
      r = 2.35 + v * 1.55,
      y = ground(x, z) + r + 1.8,
      ratio = 0.9 + 0.45 * noise(z, x);
    obj.position.set(x, y, z);
    obj.scale.set(r, r * ratio, r);
    obj.rotation.y = x;
    obj.updateMatrix();
    mass.setMatrixAt(i, obj.matrix);
    colour.setHex(
      [0x506d44, 0x617942, 0x426349, 0x76834b, 0x4b683b][Math.floor(noise(x + 5, z) * 5)],
    );
    mass.setColorAt(i, colour);
    trunks.setMatrixAt(i, obj.matrix.makeTranslation(x, ground(x, z) + 2.25, z));
    trunks.setColorAt(i, colour.setHex(0x574637));
    samples.push({ x, y, z, r, ratio });
  }
  // One distant crown per tree. Only build the overlapping, brighter tips near the pilot.
  let px = Infinity,
    pz = Infinity;
  return (cx, cz) => {
    if (Math.hypot(cx - px, cz - pz) < 38) return;
    px = cx;
    pz = cz;
    const distance = distanceToTile(cx, cz, size);
    trunks.visible = distance < (light ? 310 : 560);
    mass.visible = distance < (light ? 800 : 1400);
    let n = 0;
    for (let i = 0; i < count; i++) {
      const { x, y, z, r, ratio } = samples[i];
      if (Math.hypot(x - cx, z - cz) > (light ? 220 : 365)) continue;
      for (let j = 0; j < lobes; j++) {
        const a = x + j * 2.4,
          dy = j === 0 ? 0.57 : 0.25 * Math.sin(z + j),
          s = j === 0 ? 0.61 : 0.54;
        const offset = j === 0 ? 0 : r * 0.62;
        obj.position.set(x + Math.sin(a) * offset, y + dy * r, z + Math.cos(a) * offset);
        obj.scale.set(r * s, r * s * ratio, r * s);
        obj.rotation.y = a;
        obj.updateMatrix();
        leaves.setMatrixAt(n, obj.matrix);
        mass.getColorAt(i, colour);
        leaves.setColorAt(n++, colour.multiplyScalar(1.04 + 0.34 * noise(x, j)));
      }
    }
    leaves.count = n;
    leaves.visible = n > 0;
    if (n) {
      leaves.instanceMatrix.needsUpdate = leaves.instanceColor.needsUpdate = true;
      leaves.boundingSphere = null;
    }
  };
}

export function streetDetail({
  records,
  landscape,
  trees,
  ground,
  size,
  trace,
  inside,
  light,
  night,
  grain,
}) {
  const group = new T.Group();
  const free = plantingMask(records, landscape, size, trace);
  for (const [x, z] of trees) free(x, z);
  function plant(x, z) {
    if (free(x, z)) trees.push([x, z]);
  }
  for (const [kind, name, , rings] of records) {
    if (kind !== 'green' || !/(公园|游园|花园|园林|树林|森林)/.test(name)) continue;
    const r = rings[0];
    const xs = r.filter((_, n) => n % 2 === 0),
      zs = r.filter((_, n) => n % 2);
    const maxX = Math.min(size, Math.max(...xs)),
      maxZ = Math.min(size, Math.max(...zs));
    for (let i = Math.max(0, Math.min(...xs)); i < maxX; i += 12)
      for (let j = Math.max(0, Math.min(...zs)); j < maxZ; j += 12) {
        const x = i + 10 * noise(i, j),
          z = j + 10 * noise(j, i + 12);
        if (
          noise(i + 7, j) < 0.69 &&
          inside(x, z, r) &&
          !rings.slice(1).some((h) => inside(x, z, h))
        )
          plant(x, z);
      }
  }
  const coords = [],
    colors = [],
    vec = new T.Color();
  function quad(a, b, c, d, color) {
    coords.push(...a, ...b, ...c, ...a, ...c, ...d);
    vec.setHex(color);
    for (let n = 0; n < 6; n++) colors.push(vec.r, vec.g, vec.b);
  }
  for (const { a, b, width, dx, dz, length, kind, name } of roadSegments(records)) {
    if (length < 5) continue;
    const major = width >= 8,
      bridge = kind === 'bridge',
      half = width * 0.5;
    const start = a.count >= 3 ? a.width * 0.5 + 1 : 0,
      end = length - (b.count >= 3 ? b.width * 0.5 + 1 : 0);
    if (end - start < 4) continue;
    function at(t, u, h) {
      const x = a.x + dx * t - dz * u,
        z = a.z + dz * t + dx * u;
      return [x, ground(x, z) + h, z];
    }
    function stripe(t, l, u, w, color, h = 0.083) {
      quad(
        at(t, u - w / 2, h),
        at(t + l, u - w / 2, h),
        at(t + l, u + w / 2, h),
        at(t, u + w / 2, h),
        color,
      );
    }
    if (major) {
      const crossingA = !bridge && a.count >= 3 && end - start > 15;
      const crossingB = !bridge && b.count >= 3 && end - start > 21;
      const first = start + (crossingA ? 4 : 0),
        last = end - (crossingB ? 4 : 0);
      for (let u = -half + 0.7; u < half - 0.4; u += 0.88) {
        if (crossingA) stripe(start, 3, u, 0.47, 0xd4d0bd);
        if (crossingB) stripe(end - 3, 3, u, 0.47, 0xd4d0bd);
      }
      const lanes = Math.min(6, Math.max(2, Math.round(width / 3.35)));
      for (let lane = 1; lane < lanes; lane++) {
        const u = (width * lane) / lanes - half;
        if (lanes === 2) stripe(first, last - first, u, 0.19, 0xd6b16a);
        else
          for (let t = first; t < last - 1; t += 9)
            stripe(t, Math.min(last - t, 4), u, 0.2, 0xdedacc);
      }
      for (const side of [-1, 1]) {
        stripe(first, last - first, side * (half - 0.37), 0.17, 0xc6c4b9);
        if (!bridge) stripe(start, end - start, side * (half + 0.24), 0.48, 0xc6bfb0, 0.13);
      }
      // Street furniture is schematic. Keep the bridge deck clear of plantings.
      if (bridge) continue;
      for (let t = start + 6; t < end - 3; t += 32) {
        const u = half + 1.38;
        const [x, , z] = at(t, u, 0);
        if (!free(x, z)) continue;
        quad(
          at(t - 0.085, u, 0),
          at(t + 0.085, u, 0),
          at(t + 0.085, u, 7),
          at(t - 0.085, u, 7),
          0x596266,
        );
        quad(
          at(t, u + 0.08, 0),
          at(t, u - 0.08, 0),
          at(t, u - 0.08, 7),
          at(t, u + 0.08, 7),
          0x596266,
        );
        quad(at(t, u, 6.85), at(t, u, 7), at(t, u - 2.2, 7.55), at(t, u - 2.2, 7.4), 0x596266);
        stripe(t - 0.25, 0.5, u - 2.2, 1.22, 0xfff1ce, 7.44);
      }
      // Sparse traffic silhouettes, fixed in a lane, with contrasting cabin glazing.
      for (let t = first + 8; t < last - 5; t += 36 + noise(a.x, t) * 50) {
        const u = half - (width / lanes) * 0.5;
        const coat = [0xb5b7b5, 0x536371, 0xc5c1b7, 0x8f4440, 0x484d56][
          Math.floor(noise(a.z, t) * 5)
        ];
        const corners = [
          [0, -0.88],
          [4.45, -0.88],
          [4.45, 0.88],
          [0, 0.88],
        ];
        const base = corners.map(([v, w]) => at(t + v, u + w, 0.15));
        const belt = corners.map(([v, w]) => at(t + v, u + w, 0.91));
        const top = corners.map(([v, w]) => at(t + 0.85 + v * 0.51, u + w * 0.86, 1.52));
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          quad(base[i], base[j], belt[j], belt[i], coat);
          quad(belt[i], belt[j], top[j], top[i], 0x2e4149);
        }
        quad(...top, coat);
      }
    }
    if (!bridge && (major || name)) {
      for (const side of [-1, 1]) {
        for (let t = start + 4 + noise(a.x, side) * 4; t < end - 2; t += major ? 11 : 18) {
          const [x, , z] = at(t, side * (half + 2.65), 0);
          plant(x, z);
        }
      }
    }
  }
  const crowns = grove(group, trees, ground, light, grain, size);
  let furniture;
  if (coords.length) {
    const geom = new T.BufferGeometry();
    geom.setAttribute('position', new T.Float32BufferAttribute(coords, 3));
    geom.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    geom.computeVertexNormals();
    const mat = new T.MeshLambertMaterial({
      vertexColors: true,
      side: T.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.night = night;
      shader.fragmentShader =
        'uniform float night;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
    totalEmissiveRadiance+=vec3(2.,1.32,.45)*night*step(.98,diffuseColor.r);`,
        );
    };
    const mesh = (furniture = new T.Mesh(geom, mat));
    mesh.receiveShadow = mesh.castShadow = true;
    group.add(mesh);
  }
  return {
    group,
    update(x, z) {
      crowns(x, z);
      if (furniture) furniture.visible = distanceToTile(x, z, size) < (light ? 380 : 690);
    },
    dispose() {
      for (const mesh of group.children) {
        mesh.geometry.dispose();
        mesh.material.dispose();
        mesh.dispose?.();
      }
    },
  };
}
