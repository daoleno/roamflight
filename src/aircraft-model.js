import { skyReflection } from './flight-sky.js';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { mergeGroups } from 'three/addons/utils/BufferGeometryUtils.js';
import { preparePropeller } from './aircraft.js';
import { prepareControlSurfaces } from './control-surfaces.js';

function finish(material, globe, glass) {
  // Resolve the reflection in world coordinates so bank and pitch move the highlight.
  material.defines = {
    ...material.defines,
    GLOBE_FLIGHT: Number(globe),
    COCKPIT_GLASS: Number(glass),
  };
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader =
      skyReflection +
      '\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `
      vec3 view=normalize(vViewPosition);
      vec3 ray=inverseTransformDirection(reflect(-view,normal),viewMatrix);
      vec3 zenith=GLOBE_FLIGHT==1?normalize(cameraPosition):vec3(0.,1.,0.);
      vec3 sunDir=inverseTransformDirection(directionalLights[0].direction,viewMatrix);
      float dayLight=clamp(directionalLights[0].color.r*.38,.06,1.);
      float edge=pow(1.-max(dot(view,normal),0.),4.);
      vec3 env=skyLight(ray,zenith,sunDir)*dayLight;
      outgoingLight+=env*(COCKPIT_GLASS==1?.44+edge*.44:.06+edge*.30);
      #include <opaque_fragment>`,
      );
  };
}

export async function loadAircraft(scene, globe = false) {
  const plane = await new FBXLoader().loadAsync('/assets/plane.fbx');
  const yellow = new THREE.MeshPhysicalMaterial({
    color: 0xffc414,
    roughness: 0.29,
    metalness: 0.08,
    clearcoat: 0.75,
    clearcoatRoughness: 0.19,
  });
  const gold = new THREE.MeshStandardMaterial({ color: 0xf2aa06, roughness: 0.58 });
  const red = new THREE.MeshStandardMaterial({ color: 0xf34a27, roughness: 0.55 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x313936, roughness: 0.74 });
  const windowMaterial = new THREE.MeshPhysicalMaterial({
    color: 0x416f7c,
    roughness: 0.12,
    metalness: 0.3,
    clearcoat: 1,
  });
  for (const m of [yellow, gold, red, windowMaterial]) finish(m, globe, m === windowMaterial);
  const propellerMaterial = new THREE.MeshBasicMaterial({
    color: 0xd7e3d8,
    transparent: true,
    opacity: 0.1,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  plane.traverse((o) => {
    if (!o.isMesh) return;
    if (o.geometry.groups.length > 1) mergeGroups(o.geometry);
    const old = o.material;
    if (o.name === 'Prop_circle') o.material = propellerMaterial;
    else if (o.name === 'Window') o.material = windowMaterial;
    else if (/Wheel|Prop$/.test(o.name)) o.material = dark;
    else if (Array.isArray(old))
      o.material = old.map((m) => (m.name === 'C' ? red : m.name === 'Flaps' ? gold : yellow));
    else o.material = /Circle|Support/.test(o.name) ? gold : yellow;
  });
  // The FBX wing spans local X with chord along Y. Filter the recessed panel joins
  // in that frame so they follow the aircraft even on the globe.
  const wings = plane.getObjectByName('Wings');
  if (Array.isArray(wings?.material)) {
    const skin = yellow.clone();
    finish(skin, globe, false);
    const coat = skin.onBeforeCompile;
    skin.onBeforeCompile = (shader) => {
      coat(shader);
      shader.vertexShader =
        'varying vec2 wingUv;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nwingUv=position.xy;',
        );
      shader.fragmentShader =
        'varying vec2 wingUv;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `
        #include <color_fragment>
        vec2 joint=abs(fract(wingUv*vec2(1.1,1.3)+vec2(.5,.12))-.5);
        vec2 footprint=max(fwidth(wingUv),vec2(.005));
        vec2 seam=(1.-smoothstep(vec2(.0),footprint,joint))*min(.018/footprint,vec2(1.));
        diffuseColor.rgb*=1.-.48*max(seam.x,seam.y);
        diffuseColor.rgb*=.90+.10*smoothstep(.0,.55,abs(wingUv.x));
      `,
        );
    };
    wings.material = wings.material.map((m) => (m === yellow ? skin : m));
  }
  const propeller = preparePropeller(plane);
  const controls = prepareControlSurfaces(plane);
  plane.scale.setScalar(0.042);
  plane.position.y = -0.8;
  const aircraft = new THREE.Group();
  aircraft.add(plane);
  scene.add(aircraft);
  return { aircraft, plane, propeller, controls };
}
