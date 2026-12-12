import * as T from 'three';
import { gunzipSync, strFromU8 } from 'three/addons/libs/fflate.module.js';
import { loadAircraft } from './aircraft-model.js';
import { rotatePropeller } from './aircraft.js';
import { updateControlSurfaces } from './control-surfaces.js';
import { distanceKm, DEG } from './geo.js';
import { getLocale, t, number } from './i18n.js';
import {
  project,
  geographic,
  contains,
  bearing,
  makeTerrain,
  origin,
  places,
  routes,
} from './chengdu-geo.js';
import { terrainMesh, landmarks, boundaries, relief } from './chengdu-scenery.js';

import { localSky, noiseTexture } from './flight-sky.js';
import { loadSkyline } from './chengdu-skyline.js';

const $ = (id) => document.getElementById(id);
const directory = '/assets/chengdu/';
const placeName = (id) => places[id][getLocale() === 'zh' ? 0 : 1];
const point = (id) => places[id].slice(2);
async function resource(file) {
  const response = await fetch(directory + file);
  if (!response.ok) throw Error('Cannot load ' + file);
  return response;
}
export async function createChengdu(renderer, scene, camera, state, notify) {
  const loader = new T.TextureLoader();
  const [atlas, buffer, surface, flightSurface, centre, model, roads] = await Promise.all([
    resource('atlas.json').then((r) => r.json()),
    resource('height.bin').then((r) => r.arrayBuffer()),
    loader.loadAsync(directory + 'surface.webp'),
    loader.loadAsync(directory + 'flight-rgb.webp'),
    loader.loadAsync('/assets/streets-v1/chengdu-rgb.webp'),
    loadAircraft(scene),
    fetch('/assets/streets-v1/arteries.gzdata')
      .then((r) => r.arrayBuffer())
      .then((b) => JSON.parse(strFromU8(gunzipSync(new Uint8Array(b))))),
  ]);
  const heights = new Int16Array(buffer),
    terrain = makeTerrain(atlas, heights);
  const { aircraft, propeller, controls } = model;
  const groundAt = (x, z) => terrain.meters(x / 1000, z / 1000);
  const sky = localSky(scene, false);
  const skyline = await loadSkyline(groundAt, 0.001, relief, sky.uniforms.night);
  const borders = boundaries(atlas, terrain);
  const land = terrainMesh(atlas, terrain, heights, flightSurface);
  centre.colorSpace = T.SRGBColorSpace;
  centre.anisotropy = 4;
  // The centre texture and the street pack share a 12 km frame, north edge at -1200 m.
  const mask = document.createElement('canvas');
  mask.width = mask.height = 1536;
  const ctx = mask.getContext('2d');
  ctx.scale(mask.width / 12000, mask.height / 12000);
  ctx.translate(0, 1200);
  ctx.lineJoin = ctx.lineCap = 'round';
  for (const [ink, padding] of [
    ['#406037', 18],
    ['#fff', 0],
  ]) {
    ctx.strokeStyle = ink;
    for (const [width, x, z, ...line] of roads) {
      ctx.lineWidth = width + padding;
      ctx.beginPath();
      ctx.moveTo(x, z);
      for (let k = 0; k < line.length; k += 2) ctx.lineTo(line[k], line[k + 1]);
      ctx.stroke();
    }
  }
  const terrainNoise = noiseTexture();
  const showCentre = { value: 1 };
  land.material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      centre: { value: centre },
      streets: { value: new T.CanvasTexture(mask) },
      showCentre,
      landUse: { value: surface },
      grain: { value: terrainNoise },
      dark: sky.uniforms.night,
    });
    shader.vertexShader =
      'varying vec2 cityUv;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\ncityUv=vec2(position.x,10.8-position.z)/12.;',
      );
    shader.fragmentShader =
      'varying vec2 cityUv;uniform sampler2D centre,landUse,grain,streets;uniform float showCentre,dark;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
      vec2 edge=min(cityUv,1.-cityUv);
      float blend=smoothstep(0.,.065,min(edge.x,edge.y))*showCentre;
      if(blend>0.) diffuseColor.rgb=mix(diffuseColor.rgb,texture2D(centre,cityUv).rgb,blend);
      vec2 km=cityUv*12.;
      float fine=texture2D(grain,km*.91).r-.5;
      float coarse=texture2D(grain,km*.17).r-.5;
      float forest=0., crowns=0.;
      if(showCentre>.5){
        // Resolve the high-frequency albedo left in the source image and soften the acquisition seam.
        vec3 broad=textureLod(map,vMapUv,2.).rgb;
        if(blend>0.) broad=mix(broad,textureLod(centre,cityUv,2.).rgb,blend);
        diffuseColor.rgb=max(vec3(.009),diffuseColor.rgb*1.15-broad*.15);
        diffuseColor.rgb=(diffuseColor.rgb+vec3(.032,.042,.048))*(1.+fine*.31+coarse*.23);
        vec3 cover=texture2D(landUse,vMapUv).rgb;
        // Tree cover is class 10 in the existing WorldCover chart. Keep rock and fields clear.
        forest=1.-smoothstep(.018,.095,length(cover-vec3(.058,.184,.109)));
        crowns=texture2D(grain,km*.48+fine*.004).r-.5;
        diffuseColor.rgb*=1.+forest*(.68*crowns+.17*coarse);
        diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.76,1.14,.85),forest*.69);
        if(blend>0.){
          vec4 line=texture2D(streets,cityUv);
          vec3 verge=mix(vec3(.039,.096,.051),vec3(.188,.183,.17),line.b);
          diffuseColor.rgb=mix(diffuseColor.rgb,verge,blend*line.a*.84);
          totalEmissiveRadiance+=vec3(1.,.56,.21)*dark*line.b*line.a*blend*(.25+.18*fine);
        }
        if(dark>.5){
          totalEmissiveRadiance+=vec3(.008,.014,.022);
          // The existing chart encodes OSM arterials in ochre and WorldCover built-up in grey.

          float road=smoothstep(.13,.44,cover.r-cover.b)*smoothstep(.47,.68,cover.r);
          float built=1.-smoothstep(.035,.12,length(cover-vec3(.44,.445,.38)));
          totalEmissiveRadiance+=vec3(1.,.51,.18)*(road*(.066+.14*coarse)+built*(.013+.62*smoothstep(.27,.48,coarse)));
        }
      }`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
      #include <normal_fragment_maps>
      if(showCentre>.5){
        vec3 bump=vec3(fine+forest*crowns,.0,coarse-forest*crowns)*.32;
        normal=normalize(normal+mat3(viewMatrix)*bump);
      }`,
        )
        .replace(
          '#include <fog_fragment>',
          `
      #include <fog_fragment>
      #ifdef USE_FOG
        // Extra extinction on low sight lines through the basin. Distances here are km.
        float elevation=(cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz).y;
        float haze=(1.-exp(-max(0.,vFogDepth-.65)*.074))*exp(-max(elevation-1.,0.)*.13);
        gl_FragColor.rgb=mix(gl_FragColor.rgb,mix(vec3(.54,.61,.69),vec3(.10,.15,.24),dark),haze*.63*(1.-fogFactor));
      #endif`,
        );
  };
  surface.colorSpace = T.SRGBColorSpace;
  surface.anisotropy = 4;
  scene.add(land, skyline.group, borders);
  landmarks(scene, terrain, atlas, sky.uniforms.night);
  aircraft.scale.setScalar(0.084);

  const sun = new T.DirectionalLight(0xffc78c, 2.5),
    ambient = new T.HemisphereLight(0xb9d8ff, 0x857469, 1.15);
  sun.position.copy(sky.sunDirection);
  scene.add(sun, ambient);
  const fog = new T.FogExp2(0xcac6c1, 0.02);

  const mapCamera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 400);
  mapCamera.up.set(0, 0, -1);
  const chart = $('chart-ink'),
    ink = chart.getContext('2d'),
    projected = new T.Vector3();
  const forward = new T.Vector3(),
    desired = new T.Vector3(),
    look = new T.Vector3(),
    cameraLook = new T.Vector3();
  const current = { x: 0, z: 0, altitude: 0, heading: 0, travelled: 0 };
  let route = 'west',
    leg = 0,
    visited = 0,
    finished = false,
    district = null,
    ground = 0,
    previousView = -1,
    hudTime = 0;
  let mapSignature = '';
  const path = () => routes[route],
    target = () => path()[leg];
  function chartPoint(coord) {
    const [x, z] = project(coord);
    projected.set(x, 0, z).project(mapCamera);
    return [((projected.x + 1) * innerWidth) / 2, ((1 - projected.y) * innerHeight) / 2];
  }
  function map() {
    const signature = [
      innerWidth,
      innerHeight,
      current.x,
      current.z,
      current.heading,
      route,
      leg,
      getLocale(),
    ].join('/');
    if (signature === mapSignature) return;
    mapSignature = signature;
    const ratio = innerWidth / innerHeight;
    const h = Math.max(
      (terrain.bottom - terrain.top) * 1.22,
      ((terrain.right - terrain.left) * 1.09) / ratio,
    );
    mapCamera.left = (-h * ratio) / 2;
    mapCamera.right = (h * ratio) / 2;
    mapCamera.top = h / 2;
    mapCamera.bottom = -h / 2;
    const x = (terrain.left + terrain.right) / 2,
      z = (terrain.top + terrain.bottom) / 2;
    mapCamera.position.set(x, 150, z);
    mapCamera.lookAt(x, 0, z);
    mapCamera.updateProjectionMatrix();
    mapCamera.updateMatrixWorld();
    const dpr = Math.min(devicePixelRatio, 2);
    chart.width = innerWidth * dpr;
    chart.height = innerHeight * dpr;
    ink.scale(dpr, dpr);
    // Subdue the buffer outside the municipality while retaining neighbouring terrain.
    const footprint = new Path2D();
    for (const polygon of atlas.areas[0].polygons)
      for (const ring of polygon) {
        ring.forEach((coordinate, index) => {
          const [px, py] = chartPoint(coordinate);
          if (index === 0) footprint.moveTo(px, py);
          else footprint.lineTo(px, py);
        });
        footprint.closePath();
      }
    const outside = new Path2D(footprint);
    const [west, south, east, north] = atlas.bounds;
    const [left, top] = chartPoint([west, north]),
      [right, bottom] = chartPoint([east, south]);
    outside.rect(left, top, right - left, bottom - top);
    ink.fillStyle = '#142e3a78';
    ink.fill(outside, 'evenodd');
    ink.strokeStyle = '#f4deb2';
    ink.lineWidth = 1.3;
    ink.stroke(footprint);
    const here = chartPoint(geographic(current.x, current.z));
    ink.beginPath();
    ink.moveTo(...here);
    for (const id of path().slice(leg)) ink.lineTo(...chartPoint(point(id)));
    ink.strokeStyle = '#ffe66a';
    ink.lineWidth = 2;
    ink.setLineDash([5, 4]);
    ink.stroke();
    ink.setLineDash([]);
    const reserved = [];
    const visible = [
      ...new Set([
        target(),
        ...path(),
        'square',
        'fish',
        'xiling',
        'tianfu',
        'pengzhou',
        'pujiang',
        'jianyang',
        'shuangliu',
      ]),
    ];
    for (const id of visible) {
      const [cx, cy] = chartPoint(point(id)),
        active = id === target();
      ink.fillStyle = active ? '#ffe66a' : '#eff7e9';
      ink.beginPath();
      ink.arc(cx, cy, active ? 4 : 2.5, 0, 2 * Math.PI);
      ink.fill();
      ink.font = (active ? 'bold ' : '') + (innerWidth < 600 ? 10 : 13) + 'px system-ui';
      const label = placeName(id),
        w = ink.measureText(label).width + 8;
      const lx = Math.min(innerWidth - w - 2, cx + 6);
      if (reserved.some(([a, b, c]) => Math.abs(b - cy) < 15 && a < lx + w && lx < c)) continue;
      reserved.push([lx, cy, lx + w]);
      ink.fillStyle = '#153736dd';
      ink.fillRect(lx, cy - 9, w, 17);
      ink.fillStyle = active ? '#ffeb88' : 'white';
      ink.fillText(label, lx + 4, cy + 4);
    }
    ink.save();
    ink.translate(...here);
    ink.rotate(current.heading * DEG);
    ink.fillStyle = '#ff884c';
    ink.strokeStyle = '#fff';
    ink.lineWidth = 1.8;
    ink.beginPath();
    ink.moveTo(0, -9);
    ink.lineTo(6, 7);
    ink.lineTo(0, 4);
    ink.lineTo(-6, 7);
    ink.closePath();
    ink.fill();
    ink.stroke();
    ink.restore();
    const scaleKm = 20,
      pixels = (scaleKm * innerHeight) / h;
    const sx = 16,
      sy = innerHeight - 26;
    ink.fillStyle = '#123737';
    ink.fillRect(sx - 5, sy - 18, pixels + 11, 28);
    ink.fillStyle = 'white';
    ink.font = '11px system-ui';
    ink.fillText('20 km', sx, sy - 4);
    ink.fillRect(sx, sy, pixels, 2);
  }
  function hud() {
    const coord = geographic(current.x, current.z);
    $('slow-entry').href =
      '/?region=chengdu&lon=' +
      coord[0].toFixed(6) +
      '&lat=' +
      coord[1].toFixed(6) +
      '&hdg=' +
      Math.round(current.heading);
    district = atlas.areas.slice(1).find((a) => contains(a, coord));
    const id = target();
    state.distance = distanceKm(coord, point(id));
    $('destination').textContent = placeName(id);
    $('destination-country').textContent = t('route.' + route);
    $('distance').textContent = state.distance.toFixed(1) + ' km';
    $('score').textContent = finished
      ? t('cd.complete')
      : String(leg + 1) +
        ' / ' +
        path().length +
        ' · ' +
        Math.round(bearing(coord, point(id))) +
        '°';
    $('country-name').textContent = district?.[getLocale()] || t('cd.outside');
    $('city-coordinate').textContent = coord[1].toFixed(3) + '° N  ' + coord[0].toFixed(3) + '° E';
    $('speed').textContent = number(state.speed * 235);
    $('altitude').textContent = number(current.altitude - ground);
    $('needle').style.transform = 'rotate(' + -current.heading + 'deg)';
    $('target-label').textContent = placeName(id);
    $('globe').title = t('cd.map');
    $('globe').setAttribute('aria-label', t('cd.map'));
  }
  function selectRoute(value) {
    route = value;
    leg = 0;
    finished = false;
    $('city-route').value = value;
    mapSignature = '';
    hud();
  }
  function reset() {
    [current.x, current.z] = project(origin);
    ground = terrain.meters(current.x, current.z);
    current.altitude = ground + 630;
    state.bank = state.pitch = 0;
    state.speed = state.throttle;
    visited = 0;
    current.travelled = 0;
    selectRoute($('city-route').value || 'west');
    current.heading = bearing(origin, point(target()));
    previousView = -1;
  }
  function step(dt, input) {
    state.throttle = T.MathUtils.clamp(state.throttle + input.accelerate * dt * 0.3, 0.3, 1.7);
    state.speed = T.MathUtils.damp(state.speed, state.throttle * (input.boost ? 2.2 : 1), 2, dt);
    state.bank = T.MathUtils.damp(state.bank, input.turn * 0.48, 4.5, dt);
    state.pitch = T.MathUtils.damp(state.pitch, input.climb * 0.24, 4.5, dt);
    current.heading = (current.heading + (input.turn * 0.7 * dt) / DEG + 360) % 360;
    const angle = current.heading * DEG,
      travel = state.speed * Math.cos(state.pitch) * 1.65 * dt;
    current.x += Math.sin(angle) * travel;
    current.z -= Math.cos(angle) * travel;
    current.travelled += travel;
    if (
      current.x < terrain.left + 0.35 ||
      current.x > terrain.right - 0.35 ||
      current.z < terrain.top + 0.35 ||
      current.z > terrain.bottom - 0.35
    ) {
      current.x = T.MathUtils.clamp(current.x, terrain.left + 0.36, terrain.right - 0.36);
      current.z = T.MathUtils.clamp(current.z, terrain.top + 0.36, terrain.bottom - 0.36);
      current.heading = bearing(geographic(current.x, current.z), origin);
      notify('cd.edge');
    }
    ground = terrain.meters(current.x, current.z);
    current.altitude = T.MathUtils.clamp(
      current.altitude + Math.sin(state.pitch) * state.speed * 1100 * dt,
      ground + 235,
      ground + 3800,
    );
    if (!finished && distanceKm(geographic(current.x, current.z), point(target())) < 1.65) {
      visited++;
      const name = placeName(target());
      if (leg + 1 === path().length) finished = true;
      else leg++;
      notify(finished ? 'cd.finished' : 'cd.reached', { name });
      hud();
    }
  }
  function render(dt, input) {
    const inFlight = !state.map && !state.paused;
    if (inFlight) {
      state.elapsed += dt;
      const n = Math.ceil(dt * 120);
      for (let i = 0; i < n; i++) step(dt / n, input);
      rotatePropeller(propeller, dt, state.speed);
    }
    const angle = current.heading * DEG;
    forward.set(Math.sin(angle), 0, -Math.cos(angle));
    aircraft.position.set(current.x, current.altitude * relief, current.z);
    aircraft.rotation.set(-state.pitch, Math.PI - angle, state.bank, 'YXZ');
    updateControlSurfaces(controls, state.bank / 0.48, state.night ? 1 : 0, inFlight ? dt : 0);
    aircraft.visible = !state.map;
    skyline.group.visible = !state.map;
    showCentre.value = state.map ? 0 : 1;
    land.material.map = state.map ? surface : flightSurface;
    borders.visible = state.map && $('border-toggle').checked;
    scene.fog = state.map ? null : fog;
    scene.background = state.map ? mapBackground : null;
    const dark = state.night && !state.map;

    sun.intensity = state.map ? 2.5 : dark ? 0.35 : 4.5;
    ambient.intensity = state.map ? 1.15 : dark ? 0.62 : 1.95;
    fog.color.setHex(dark ? 0x27384d : 0xcac6c1);
    if (state.map) {
      sky.update(camera, state.elapsed, false, true, false);
      map();
      renderer.render(scene, mapCamera);
      previousView = -1;
      return;
    }
    const portrait = innerWidth < innerHeight,
      view = state.view;
    camera.near = 0.027;
    camera.far = 210;
    camera.fov = portrait ? 63 : 49;
    camera.updateProjectionMatrix();
    desired
      .copy(aircraft.position)
      .addScaledVector(forward, view === 0 ? (portrait ? -1.65 : -1.3) : view === 1 ? 1.6 : -0.001);
    desired.y += view === 2 ? 3.1 : portrait ? 0.84 : 0.59;
    desired.y = Math.max(desired.y, terrain.meters(desired.x, desired.z) * relief + 0.22);
    look
      .copy(aircraft.position)
      .addScaledVector(forward, view === 1 ? -0.85 : view === 2 ? 0.01 : 1.2);
    look.y += view === 2 ? 0 : 0.05;
    const mix = previousView === view ? 1 - Math.exp(-dt * 8) : 1;
    camera.position.lerp(desired, mix);
    cameraLook.lerp(look, mix);
    camera.up.set(0, 1, 0);
    if (view === 2) camera.up.copy(forward);
    camera.lookAt(cameraLook);
    camera.updateMatrixWorld();
    sky.update(camera, state.elapsed, dark, false, $('cloud-toggle').checked);
    skyline.update(current.x * 1000, current.z * 1000, 16000);
    previousView = view;
    const [tx, tz] = project(point(target()));
    projected.set(tx, terrain.meters(tx, tz) * relief + 0.4, tz).project(camera);
    const visible =
      !finished &&
      Math.abs(projected.x) < 0.88 &&
      Math.abs(projected.y) < 0.68 &&
      projected.z < 1 &&
      projected.z > -1;
    $('target').style.display = visible ? 'block' : 'none';
    if (visible) {
      $('target').style.left = (projected.x + 1) * 50 + '%';
      $('target').style.top = (1 - projected.y) * 50 + '%';
    }
    hudTime += dt;
    if (hudTime > 0.22) {
      hud();
      hudTime = 0;
    }
    renderer.render(scene, camera);
  }
  const mapBackground = new T.Color(0x214542);
  reset();
  const params = new URLSearchParams(location.search);
  const co = [Number(params.get('lon')), Number(params.get('lat'))];
  if (params.has('lon') && params.has('lat') && contains(atlas.areas[0], co)) {
    [current.x, current.z] = project(co);
    ground = terrain.meters(current.x, current.z);
    current.altitude = ground + 630;
    current.heading = Number(params.get('hdg')) || 0;
  }
  return {
    render,
    reset,
    selectRoute,
    hud,
    inspect() {
      return {
        region: 'chengdu',
        coordinate: geographic(current.x, current.z),
        heading: current.heading,
        district: district?.zh,
        ground,
        altitude: current.altitude,
        clearance: current.altitude - ground,
        travelled: current.travelled,
        route,
        waypoint: target(),
        visited,
        finished,
        target: point(target()),
        distance: distanceKm(geographic(current.x, current.z), point(target())),
        pitch: state.pitch,
        bank: state.bank,
      };
    },
  };
}
