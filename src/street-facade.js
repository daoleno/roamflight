// OSM categories take priority. For untagged shells only, choose a visual treatment
// from plan area and height. Never feed these guesses back into ground clearance.
export function facadePlan(use, area, height, source, seed) {
  const office = seed % 3 === 0 ? 3 : 4;
  const style =
    { h: 1, r: 2, o: office, m: 5, s: 6 }[use] ??
    (area > 3400 && height < 42 ? 5 : height <= 12 ? 1 : height >= 110 || area > 1250 ? office : 2);
  const storey = source === 2 ? 3.2 : [0, 3.3, 3.05, 3.95, 3.8, 4.8, 5][style];
  const colours = [
    [],
    [0xbba994, 0xaea79b, 0xb9b7a9, 0xc6bbac, 0xa58b77],
    [0xc2b8a7, 0xb0aa9c, 0xc5c2b6, 0xb3b9b5, 0xc6b39f],
    [0x8a9fa6, 0x71868c, 0x98a5a1],
    [0x7998a1, 0x788b94, 0x9f9b90, 0x708b95],
    [0xbcafa0, 0x9a9289, 0x9c988f],
    [0x888986, 0x9b9a94],
  ][style];
  return {
    style,
    floors: Math.max(1, Math.round(height / storey)),
    bay: [0, 3.15, 3.6, 2.65, 2.15, 4.8, 6][style] + (seed % 7) * 0.14,
    wall: colours[(seed >>> 4) % colours.length],
    roof: [0x8d8881, 0x767a79, 0x969187, 0x7d8283, 0xaba596][(seed >>> 7) % 5],
  };
}

// Cell coordinates count whole bays and floors, including the last one at a corner.
// Filter thin bands in screen space before fading the entire pattern to its average.
export const facadeShader = `
float band(float v,float center,float halfWidth,float aa){
  return 1.-smoothstep(halfWidth-aa,halfWidth+aa,abs(v-center));
}
float hashRoom(vec2 p){
  return fract(52.982*fract(dot(p,vec2(.06711,.00584))));
}
void clad(inout vec3 wall,inout vec3 emission,vec3 normal,vec3 view){
  vec2 cell=vFacade.xy, f=fract(cell), id=floor(cell);
  float style=floor(vFacade.w+.001),seed=floor((vFacade.w-style)*128.+.5);
  vec2 d=clamp(fwidth(cell)*.57,.004,.5);
  float fade=1.-smoothstep(.085,.39,max(d.x,d.y));
  float row=hashRoom(vec2(seed,id.y)), room=hashRoom(id+seed);
  float column=hashRoom(vec2(id.x,seed));
  float y=cell.y;
  float base=1.-smoothstep(.9,1.,y);
  float cap=1.-smoothstep(.055,.16,vFacade.z-y);
  float home=1.-step(2.5,style);
  float glassTower=step(2.5,style)*(1.-step(4.5,style));
  float loggia=home*step(1.5,style)*(1.-base)*step(.62,column);
  float pier=step(.8,fract((id.x+seed)*.2));
  float w=.275+.08*column, h=.245+.045*row;
  if(style==2.){ w=.325+.105*loggia; h=.29+.11*loggia; }
  if(style==3.){ w=.473; h=.355; }
  if(style==4.){ w=.486-.085*pier; h=.47; }
  if(style==5.){ w=.47; h=.16+.19*step(.62,column); }
  if(style==6.){ w=.35; h=.105; }
  if(style>=3. && style<6.){w=mix(w,.465,base);h=mix(h,.405,base);}
  float opening=band(f.x,.5,w,d.x)*band(f.y,.54,h,d.y);
  float frame=band(f.x,.5,.014,d.x)+band(f.y,.69,.013,d.y);
  float pane=opening*(1.-.72*min(1.,frame));
  float reveal=band(f.x,.5,w+.025,d.x)*band(f.y,.535,h+.035,d.y);
  vec3 trim=wall;
  // Recesses, sill highlights, structural piers, balcony guards and split AC condensers.
  wall*=1.-fade*(.48*reveal+.22*band(f.y,.92,.024,d.y));
  wall*=1.-.22*pier*fade;
  wall*=1.+.24*fade*band(f.y,.51-h,.023,d.y)*band(f.x,.5,w+.025,d.x);
  if(style==5.)wall*=1.-.31*fade*band(f.x,.03,.02,d.x);
  float blinds=step(.7,room)*smoothstep(.92-.44*room,1.-.44*room,f.y)*fade;
  float balcony=loggia*band(f.x,.5,.47,d.x);
  float railing=balcony*(band(f.y,.32,.018,d.y)+band(f.y,.17,.14,d.y)*band(fract(f.x*9.),.5,.08,d.x*9.));
  float unit=home*step(.60,fract(room*12.))*band(f.x,.787,.128,d.x)*band(f.y,.163,.09,d.y);
  float fan=band(length((f-vec2(.756,.163))*vec2(1.1,1.)),0.,.064,d.x);
  float slab=balcony*band(f.y,.052,.048,d.y);
  float guard=max(slab,railing);
  wall=mix(wall,trim*(1.-.8*railing),fade*guard);
  wall=mix(wall,vec3(.53-.43*fan),fade*unit);
  float glass=mix(3.55*w*h,pane*(1.-max(guard,unit)),fade)*(1.-cap);
  vec3 ray=reflect(-view,normal)*mat3(viewMatrix);
  float horizon=clamp(.4+ray.y+.09*y,0.,1.);
  vec3 sky=skyLight(ray,vec3(0.,1.,0.),sun);
  float fresnel=.067+.34*pow(1.-max(dot(view,normal),0.),3.);
  float light=.54+.29*row+.26*room+.16*column;
  vec3 tint=mix(vec3(.12,.17,.18),vec3(.055,.135,.18),glassTower);
  wall=mix(wall,trim*(tint+blinds*.265),glass);
  vec3 reflection=sky*fresnel*(.55+glassTower*.72)*(.35+.65*horizon)*mix(.88,light,fade);
  float lit=mix(.135,smoothstep(.68,.96,room)*(.56+.44*row),fade);
  vec3 lamp=mix(vec3(.64,.76,.84),vec3(1.,.51,.15),fract(room*7.));
  emission+=glass*mix(reflection,lit*mix(vec3(.9,.61,.38),lamp,fade)*.62,night)*(1.-.64*blinds);
  wall*=mix(.55,1.,smoothstep(0.,min(4.,vFacade.z*.64),y))*(1.-.28*cap);
}
`;
