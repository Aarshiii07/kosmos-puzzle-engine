import {repairMesh,dovetails,inspect} from './mechanics.mjs';
import init from './vendor/manifold.js';
import {zipSync} from './vendor/browser.js';
import {STLLoader} from './vendor/STLLoader.js';
import {OBJLoader} from './vendor/OBJLoader.js';
import {GLTFLoader} from './vendor/GLTFLoader.js';
import {LoadingManager, Vector3} from './vendor/three.module.min.js';

async function loadSolid(file, api, report) {
  const {Manifold, Mesh} = api;
  if (!file) return Manifold.sphere(1).scale([.8,.65,1]);
  const data = await file.arrayBuffer();
  const ext = file.name.split('.').pop().toLowerCase();
  const positions = [], indices = [];
  function add(geometry, matrix) {
    const attr = geometry.getAttribute('position');
    const base = positions.length / 3;
    const point = new Vector3();
    const count = geometry.index?.count ?? attr.count;
    if (indices.length + count > 450000) throw Error('Simplify your model to 150,000 triangles or fewer.');
    for (let i = 0; i < attr.count; i++) {
      point.fromBufferAttribute(attr,i);
      if (matrix) point.applyMatrix4(matrix);
      positions.push(point.x,point.y,point.z);
    }
    const reverse = matrix && matrix.determinant() < 0;
    for (let i = 0; i < count; i++) {
      const j = reverse ? i + [0,1,-1][i%3] : i;
      indices.push(base + (geometry.index?.getX(j) ?? j));
    }
  }
  if (ext === 'stl') add(new STLLoader().parse(data));
  else {
    const manager = new LoadingManager();
    manager.setURLModifier(url => {
      if (!/^(blob|data):/.test(url)) throw Error('Embed all resources in the GLB file.');
      return url;
    });
    const root = ext === 'obj' ? new OBJLoader().parse(new TextDecoder().decode(data))
      : (await new GLTFLoader(manager).parseAsync(data,'')).scene;
    root.updateMatrixWorld(true);
    root.traverse(node => {
      if (node.isInstancedMesh || node.isSkinnedMesh) throw Error('Apply instances and rigging before export.');
      if (node.isMesh) add(node.geometry,node.matrixWorld);
    });
  }
  if (!indices.length || !positions.every(Number.isFinite)) throw Error('No usable triangles in this file.');
  const clean = report ? repairMesh(positions,indices,report) : {positions,indices};
  const mesh = new Mesh({numProp:3,vertProperties:new Float32Array(clean.positions),triVerts:new Uint32Array(clean.indices)});
  let solid = new Manifold(mesh.merge());
  if (report && solid.volume()<0) {
    for (let i=0;i<clean.indices.length;i+=3) {
      const a=clean.indices[i];
      clean.indices[i]=clean.indices[i+1];
      clean.indices[i+1]=a;
    }
    report.flipped=clean.indices.length/3-report.flipped;
    solid = new Manifold(new Mesh({numProp:3,vertProperties:new Float32Array(clean.positions),triVerts:new Uint32Array(clean.indices)}));
  }
  if (solid.isEmpty() || solid.volume() <= 0) throw Error('Check the mesh volume and outward normals.');
  return solid;
}

function grid(solid, lo, hi, count, gap, parts) {
  if (count === 1) return parts.push(solid);
  const size = hi.map((n,i)=>n-lo[i]);
  const axis = size.indexOf(Math.max(...size));
  const left = Math.floor(count/2);
  const cut = lo[axis]+size[axis]*left/count;
  for (const sign of [-1,1]) {
    const a = [...lo], b = [...hi];
    (sign < 0 ? b : a)[axis] = cut;
    const normal = [0,0,0];
    normal[axis] = sign;
    grid(solid.trimByPlane(normal,sign*cut+gap/2),a,b,sign < 0 ? left : count-left,gap,parts);
  }
}

function divide(solid, size, {mode,count,seed,axis,gap}) {
  const parts = [];
  if (mode === 'grid') {
    grid(solid,size.map(n=>-n/2),size.map(n=>n/2),count,gap,parts);
  } else if (mode === 'layered') {
    const step = size[axis]/count;
    if (step <= gap) throw Error('Reduce the gap or choose fewer layers.');
    const normal = [0,0,0];
    normal[axis] = 1;
    for (let i=0; i<count; i++) {
      const low = i*step-size[axis]/2;
      let layer = solid;
      if (i) layer = layer.trimByPlane(normal,low+gap/2);
      if (i+1<count) layer = layer.trimByPlane(normal.map(n=>-n),-low-step+gap/2);
      parts.push(layer);
    }
  } else {
    function random() {
      seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
      return seed/4294967296;
    }
    const sites = Array.from({length:count},()=>size.map(n=>n*(random()-.5)*.65));
    for (const a of sites) {
      let cell = solid;
      for (const b of sites) {
        if (a === b) continue;
        const delta = a.map((x,i)=>x-b[i]);
        const distance = Math.hypot(...delta);
        const normal = delta.map(x=>x/distance);
        const offset = normal.reduce((sum,n,i)=>sum+n*(a[i]+b[i])/2,0);
        cell = cell.trimByPlane(normal,offset+gap/2);
      }
      parts.push(cell);
    }
  }
  return parts;
}

function stl(vertices, triangles) {
  const bytes = new Uint8Array(84+50*triangles.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(80,triangles.length,true);
  let offset = 84;
  for (const triangle of triangles) {
    const [a,b,c] = triangle.map(i=>new Vector3(...vertices[i]));
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    for (const value of [...normal,...a,...b,...c]) {
      view.setFloat32(offset,value,true);
      offset += 4;
    }
    offset += 2;
  }
  return bytes;
}

export async function generate(options) {
  const api = await init();
  api.setup();
  const repair = options.file && options.repair !== false ? {holes:0} : null;
  const source = (await loadSolid(options.file,api,repair)).rotate([options.rotation,0,0]);
  const {min,max} = source.boundingBox();
  const scale = options.height/(max[2]-min[2]);
  const dimensions = max.map((x,i)=>(x-min[i])*scale);
  const solid = source.translate(min.map((x,i)=>-(x+max[i])/2)).scale(scale);
  const files = {}, pieces = [];
  let volume = 0, disconnected = 0;
  const parts = divide(solid,dimensions,options).filter(p=>!p.isEmpty() && p.volume()>=1e-6);
  let slide;
  if (options.joint === 'dovetail') {
    if (options.mode!=='layered' || parts.length!==options.count) throw Error('Dovetails require continuous layers.');
    slide=dovetails(api.Manifold,solid,parts,dimensions,options);
  }
  for (const part of parts) {
    const bounds = part.boundingBox();
    const center = bounds.min.map((n,i)=>(n+bounds.max[i])/2);
    const mesh = part.getMesh();
    const vertices = [], triangles = [];
    for (let i=0; i<mesh.vertProperties.length; i+=mesh.numProp)
      vertices.push(Array.from(mesh.vertProperties.subarray(i,i+3)));
    for (let i=0; i<mesh.triVerts.length; i+=3)
      triangles.push(Array.from(mesh.triVerts.subarray(i,i+3)));
    if (part.decompose().length > 1) disconnected++;
    volume += part.volume();
    pieces.push({vertices,triangles,center});
    files['piece-'+String(pieces.length).padStart(2,'0')+'.stl'] = stl(vertices,triangles);
  }
  if (!pieces.length) throw Error('No solid pieces. Reduce the gap or change the pattern.');
  const checks=inspect(api.Manifold,parts,slide,disconnected);
  if (checks.steps.length) delete checks.steps[0].from;
  const joints=slide===undefined ? 0 : parts.length-1;
  return {pieces,dimensions,volume,disconnected,checks,repair,joints,zip:zipSync(files,{level:1})};
}
