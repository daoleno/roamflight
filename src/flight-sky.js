import * as THREE from 'three';

// A repeatable density field. Hardware filtering keeps oblique clouds stable in motion.
export function noiseTexture() {
  const data = new Uint8Array(256 * 256);
  let seed = 3477;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  const t = new THREE.DataTexture(data, 256, 256, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = t.needsUpdate = true;
  return t;
}

const densityField = `
      uniform sampler2D noiseMap;
      float density(vec2 p) {
        mat2 rot=mat2(1.65,1.24,-1.24,1.65);
        float sum=0.,weight=.48;
        for(int i=0;i<OCTAVES;i++){
          sum+=weight*texture2D(noiseMap,p/256.).r;
          p=rot*p+17.2;
          weight*=.54;
        }
        return sum*(.46/.48)/(1.-weight/.48);
      }
`;

// Thin cloud banks on a shell below the aircraft. Keep depth testing against mountains.
export function globeClouds(scene, sky, radius) {
  const clouds = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 128, 64),
    new THREE.ShaderMaterial({
      uniforms: sky.material.uniforms,
      defines: sky.material.defines,
      transparent: true,
      depthWrite: false,
      vertexShader: `
        varying vec3 point;
        void main(){
          point=position;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        ${densityField}
        varying vec3 point;
        uniform vec3 sun;
        uniform float night,time;
        void main(){
          vec3 n=normalize(point);
          vec2 uv=vec2(n.x+n.z*.42,n.y-n.z*.31)*64.+vec2(.016,.009)*time;
          float mass=density(uv);
          float alpha=smoothstep(.57,.78,mass);
          vec2 offset=vec2(sun.x+sun.z*.42,sun.y-sun.z*.31);
          float side=clamp(.65+(mass-density(uv+offset*.38))*3.4,0.,1.);
          vec3 color=mix(vec3(.26,.33,.45),vec3(1.7,1.34,1.03),side);
          color*=mix(1.,.055,night);
          float distanceFade=smoothstep(17.,38.,distance(cameraPosition,point));
          gl_FragColor=vec4(color,alpha*(.51+.43*distanceFade));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  scene.add(clouds);
  return clouds;
}

export function skyDome(scene, lighting, scale) {
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 16),
    new THREE.ShaderMaterial({
      defines: { OCTAVES: scene.userData.graphics.tier === 'light' ? 4 : 6 },
      uniforms: {
        ...lighting,
        noiseMap: { value: noiseTexture() },
        up: { value: new THREE.Vector3(0, 1, 0) },
        cloudCover: { value: true },
        scale: { value: scale },
      },
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `varying vec3 direction;
      void main(){ direction=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_Position.z=gl_Position.w;
      }`,
      fragmentShader: `
      varying vec3 direction;
      uniform vec3 up,sun;
      uniform float night,time,scale;
      uniform bool cloudCover;
      ${densityField}
      void main(){
        vec3 d=normalize(direction);
        float height=dot(d,up);
        // Dip of the visible horizon from the globe's chase camera.
        float dip=scale==0.?sqrt(max(0.,1.-10000./dot(cameraPosition,cameraPosition))):0.;
        float h=max(height+dip,0.);
        float mu=dot(d,sun),forward=max(mu,0.);
        float angle=length(d-sun);
        float warmth=pow(forward,5.);
        vec3 gold=vec3(1.,.55,.24);
        vec3 horizon=mix(vec3(.83,.72,.63),vec3(1.7,.82,.30),warmth);
        vec3 blue=mix(vec3(.118,.32,.59),vec3(.026,.10,.25),smoothstep(.12,.9,h));
        vec3 sky=mix(blue,horizon,exp(-h*10.));
        sky+=gold*(.016/(.008+angle*angle)+.002/(.00015+angle*angle));
        sky+=vec3(8.,6.,3.)*(1.-smoothstep(.008,.010,angle));
        if(cloudCover && h>.003){
          // Project onto a high layer in world space. Sample sunward for optical depth.
          vec3 ray=d+dip*up;
          vec3 p=scale==0.?up*24.+ray*5./(h+.34):cameraPosition*scale+ray*max(1.4,3.2-cameraPosition.y*scale)/(h+.045);
          vec2 uv=vec2(p.x+p.y*.34,p.z-p.y*.6)+time*vec2(.008,.003);
          float mass=density(uv);
          vec2 toward=vec2(sun.x+.34*sun.y,sun.z-.6*sun.y);
          float shadow=density(uv+toward*.38);
          float edge=clamp(.48+(mass-shadow)*4.-(mass-.57)*1.9,0.,1.);
          vec3 cloud=mix(vec3(.23,.26,.34),vec3(1.65,1.18,.83),edge);
          cloud+=gold*warmth*(edge*1.4+.14);
          sky=mix(sky,cloud,smoothstep(.49,.65,mass)*smoothstep(.01,.13,h)*.94);
        }
        vec3 dusk=vec3(.003,.009,.026)+vec3(.025,.036,.056)*exp(-h*6.);
        gl_FragColor=vec4(mix(sky,dusk+min(sky,vec3(1.))*.013,night),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    }),
  );
  sky.frustumCulled = false;
  sky.renderOrder = 10;
  scene.add(sky);
  return sky;
}

export function localSky(scene, street) {
  const uniforms = {
    sun: { value: new THREE.Vector3(-0.85, 0.155, -0.49).normalize() },
    night: { value: 0 },
    time: { value: 0 },
  };
  const sky = skyDome(scene, uniforms, street ? 0.001 : 1);
  return {
    uniforms,
    sunDirection: uniforms.sun.value,
    update(camera, elapsed, dark, chart, visible) {
      sky.visible = !chart;
      sky.position.copy(camera.position);
      uniforms.night.value = Number(dark);
      uniforms.time.value = elapsed;
      sky.material.uniforms.cloudCover.value = visible;
    },
  };
}

// Low-frequency sky radiance for glossy surfaces. The sun lobe is evaluated separately.
export const skyReflection = `
vec3 skyLight(vec3 ray,vec3 zenith, vec3 lightDir){
  float elevation=dot(ray,zenith);
  float facing=pow(max(dot(ray,lightDir),0.),8.);
  vec3 horizon=vec3(.75,.68,.59)+vec3(1.3,.58,.18)*facing;
  vec3 sky=mix(horizon,vec3(.145,.34,.59),smoothstep(0.,.65,elevation));
  return mix(vec3(.048,.063,.074),sky,smoothstep(-.18,.10,elevation));
}`;
