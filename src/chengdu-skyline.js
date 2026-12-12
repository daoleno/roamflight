import * as T from 'three';
import { gunzipSync } from 'three/addons/libs/fflate.module.js';

// Keep the compressed city's metre coordinates. Expand only chunks within the view distance.
export async function loadSkyline(ground, unitsPerMetre, verticalScale, night) {
  const response = await fetch('/assets/streets-v1/skyline.gzdata');
  if (!response.ok) throw Error('Skyline ' + response.status);
  const bytes = gunzipSync(new Uint8Array(await response.arrayBuffer()));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const cells = [],
    group = new T.Group();
  const material = new T.MeshLambertMaterial({ color: 0xb0bab8, side: T.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.regional = { value: unitsPerMetre < 1 ? 1 : 0 };
    shader.uniforms.night = night;
    shader.vertexShader =
      'attribute vec2 elevation;varying vec2 facade;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      facade=elevation;`,
      );
    shader.fragmentShader =
      'varying vec2 facade;uniform float night,regional;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
      vec2 cell=facade/vec2(4.2,3.45);
      float aa=1.-smoothstep(.15,.68,max(fwidth(cell.x),fwidth(cell.y)));
      if(facade.y>=0.){
        float glass=mix(.58,step(.12,fract(cell.y))*step(.14,fract(cell.x)),aa);
        float room=fract(52.982*fract(dot(floor(cell),vec2(.06711,.00584))));
        diffuseColor.rgb*=mix(vec3(.86,.77,.67),vec3(.29,.44,.51),glass)*(.68+.32*smoothstep(0.,32.,facade.y));
        totalEmissiveRadiance+=vec3(1.,.59,.27)*night*glass*mix(.082,.47*step(.82,room),aa);
      }else diffuseColor.rgb*=vec3(.66,.59,.51);`,
        )
        .replace(
          '#include <fog_fragment>',
          `#include <fog_fragment>
      #ifdef USE_FOG
        float distanceHaze=regional*(1.-exp(-max(0.,vFogDepth-.6)*.097));
        gl_FragColor.rgb=mix(gl_FragColor.rgb,mix(vec3(.54,.61,.69),vec3(.10,.15,.24),night),distanceHaze*.84*(1.-fogFactor));
      #endif`,
        );
  };
  for (let offset = 0; offset < bytes.length;) {
    const i = view.getInt32(offset, true),
      j = view.getInt32(offset + 4, true),
      length = view.getInt32(offset + 8, true);
    offset += 12;
    cells.push({
      i,
      j,
      key: i + ',' + j,
      raw: new Int16Array(bytes.buffer, bytes.byteOffset + offset, length),
      mesh: null,
    });
    offset += length * 2;
  }
  let anchorX = Infinity,
    anchorZ = Infinity,
    lastGeneration = -1;
  return {
    group,
    update(x, z, radius, nearTiles, generation = 0) {
      if (lastGeneration === generation && Math.hypot(x - anchorX, z - anchorZ) < radius * 0.04)
        return;
      anchorX = x;
      anchorZ = z;
      lastGeneration = generation;
      for (const cell of cells) {
        const { i, j, raw } = cell;
        const visible =
          Math.hypot((i + 0.5) * 1200 - x, (j + 0.5) * 1200 - z) < radius &&
          !nearTiles?.has(cell.key);
        if (visible && !cell.mesh) {
          const pos = new Float32Array(raw.length);
          for (let k = 0; k < pos.length; k += 3) {
            const mx = i * 1200 + raw[k],
              mz = j * 1200 + raw[k + 2];
            pos[k] = mx * unitsPerMetre;
            pos[k + 1] = (ground(mx, mz) + raw[k + 1]) * verticalScale;
            pos[k + 2] = mz * unitsPerMetre;
          }
          const elevation = new Float32Array((raw.length / 3) * 2);
          for (let k = 0; k < raw.length; k += 9) {
            const roof = raw[k + 1] > 0 && raw[k + 4] > 0 && raw[k + 7] > 0;
            const alongX = Math.abs(raw[k] - raw[k + 3]) > Math.abs(raw[k + 2] - raw[k + 5]);
            for (let l = k; l < k + 9; l += 3) {
              elevation[(l / 3) * 2] = raw[l + (alongX ? 0 : 2)];
              elevation[(l / 3) * 2 + 1] = roof ? -1 : raw[l + 1];
            }
          }
          const geo = new T.BufferGeometry();
          geo.setAttribute('elevation', new T.BufferAttribute(elevation, 2));
          geo.setAttribute('position', new T.BufferAttribute(pos, 3));
          geo.computeVertexNormals();
          geo.computeBoundingSphere();
          cell.mesh = new T.Mesh(geo, material);
          group.add(cell.mesh);
        } else if (cell.mesh && !visible) {
          group.remove(cell.mesh);
          cell.mesh.geometry.dispose();
          cell.mesh = null;
        }
      }
    },
  };
}
