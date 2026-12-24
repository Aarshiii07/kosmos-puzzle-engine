const el = id => document.getElementById(id);
const canvas = el('viewport');
const gl = canvas.getContext('webgl', {alpha: true, antialias: true});
const palette = ['#64dfc7','#739cf6','#efa571','#ad9af4','#e98fad','#73c9ec','#ddc66f','#87d89a',
  '#de9187','#7eb9d8','#badd80','#caa7ee'];
let file, model, buffers = [], selection = -1, animation = null;
let yaw = -.55, pitch = -.28, zoom = 1, drag;
let program, vertex, normal, uniforms;

function initializeViewport() {
  if (!gl) return;
  const shader = (type, source) => {
    const item = gl.createShader(type);
    gl.shaderSource(item, source);
    gl.compileShader(item);
    if (!gl.getShaderParameter(item, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(item));
    return item;
  };
  program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, `
    attribute vec3 vertex, normal;
    uniform vec3 shift;
    uniform vec2 angles, aspect;
    uniform float scale;
    varying float light;
    vec3 rotate(vec3 p) {
      float c = cos(angles.x), s = sin(angles.x);
      vec3 q = vec3(c*p.x+s*p.y, p.z, c*p.y-s*p.x);
      c = cos(angles.y); s = sin(angles.y);
      return vec3(q.x, c*q.y-s*q.z, s*q.y+c*q.z);
    }
    void main() {
      vec3 p = rotate((vertex+shift)*scale);
      vec3 n = normalize(rotate(normal));
      light = 0.52 + 0.48*max(0.0,dot(n,normalize(vec3(-0.5,0.8,0.65))));
      gl_Position = vec4(p.xy*aspect, -p.z*0.18, 1.0);
    }`));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, `
    precision mediump float;
    uniform vec3 color; uniform float opacity;
    varying float light;
    void main() { gl_FragColor = vec4(color*light,opacity); }
  `));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  vertex = gl.getAttribLocation(program, 'vertex');
  normal = gl.getAttribLocation(program, 'normal');
  uniforms = Object.fromEntries(['shift','angles','aspect','scale','color'].map(name => [name, gl.getUniformLocation(program, name)]));
  gl.enableVertexAttribArray(vertex);
  gl.enableVertexAttribArray(normal);
  gl.enable(gl.DEPTH_TEST);
}

function uploadPieces() {
  if (!gl) return;
  buffers.forEach(({buffer}) => gl.deleteBuffer(buffer));
  buffers = model.pieces.map(piece => {
    const data = new Float32Array(piece.triangles.length * 54);
    let offset = 0;
    for (const triangle of piece.triangles) {
      const [a,b,c] = triangle.map(i => piece.vertices[i]);
      const u = b.map((x,i) => x-a[i]), v = c.map((x,i) => x-a[i]);
      const n = [u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
      for (const point of [a,b,c]) {
        data.set(point, offset);
        data.set(n, offset+3);
        offset += 6;
      }
    }
    const solidSize = offset;
    for (let i=0; i<solidSize; i+=18) {
      for (const j of [0,6,6,12,12,0]) {
        data.set(data.subarray(i+j,i+j+6),offset);
        offset += 6;
      }
    }
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return {buffer, count: solidSize/6};
  });
}

function draw() {
  if (!gl || !program) return;
  const width = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio));
  const height = Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  gl.viewport(0,0,width,height);
  const ghost = el('view').value === 'ghost';
  gl.depthMask(true);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  if (!model) return;
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(!ghost);
  gl.uniform1f(gl.getUniformLocation(program,'opacity'),ghost ? .32 : 1);
  const span = Math.max(...model.dimensions);
  const spread = Number(el('explode').value)/100;
  gl.uniform1f(uniforms.scale, 1.19*zoom/span);
  gl.uniform2f(uniforms.angles, yaw,pitch);
  gl.uniform2f(uniforms.aspect, Math.min(1,height/width), Math.min(1,width/height));
  buffers.forEach(({buffer,count}, index) => {
    if (selection >= 0 && selection !== index) return;
    const color = palette[index % palette.length];
    const {center} = model.pieces[index];
    const length = Math.hypot(...center) || 1;
    const shift = center.map(n => n/length*span*spread*.31);
    gl.uniform3fv(uniforms.shift, shift);
    gl.uniform3fv(uniforms.color, [1,3,5].map(i => parseInt(color.slice(i,i+2),16)/255));
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.vertexAttribPointer(vertex,3,gl.FLOAT,false,24,0);
    gl.vertexAttribPointer(normal,3,gl.FLOAT,false,24,12);
    if (el('view').value === 'wire') gl.drawArrays(gl.LINES,count,count*2);
    else gl.drawArrays(gl.TRIANGLES,0,count);
  });
}

function selectPiece(index) {
  selection = index;
  el('all').setAttribute('aria-pressed', index === -1);
  [...el('pieceList').children].forEach((item,i) => item.setAttribute('aria-pressed', i === index));
  draw();
}

function renderResult(result, label) {
  if (model) URL.revokeObjectURL(model.download);
  model = result;

  updateStats();
  uploadPieces();
  el('pieceList').replaceChildren(...model.pieces.map((piece,index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'piece';
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.backgroundColor = palette[index % palette.length];
    button.append(swatch, `Piece ${String(index+1).padStart(2,'0')}`);
    button.onclick = () => selectPiece(selection === index ? -1 : index);
    return button;
  }));
  el('dimensions').textContent = model.dimensions.map(n => n.toFixed(1)).join(' × ') + ' mm';
  el('total').textContent = model.pieces.length;
  const link = el('export');
  link.href = model.download;
  link.inert = false;
  link.removeAttribute('aria-disabled');
  showChecks(result);
  const target = Number(el('count').value);
  const count = model.pieces.length;
  status(`${label} · ${count} ${count === 1 ? 'piece' : 'pieces'}` +
    (count < target ? `. ${target-count} cut regions were empty.` : '') + (model.disconnected ? ' Check disconnected shells in '+model.disconnected+' pieces.' : ''));
  selectPiece(-1);
}

function status(message, error = false) {
  el('status').textContent = message;
  el('status').dataset.error = error;
}

async function generate() {
  if (!el('settings').reportValidity() || el('generate').disabled) return;
  const source = file;
  const ext = source ? source.name.split('.').pop().toLowerCase() : 'demo';
  if (!['stl','obj','glb','demo'].includes(ext) || (source && ext === 'demo')) {
    return status('Select an STL, OBJ or GLB file.', true);
  }
  if (source?.size > 20*1024*1024) return status('Model files must be 20 MB or smaller.', true);
  const label = source?.name || 'Kosmos sample';
  const options = {file:source,mode:el('mode').value,joint:el('joint').value,repair:el('repair').checked};
  for (const id of ['height','rotation','count','seed','axis','gap','width','depth','clearance']) options[id] = Number(el(id).value);
  const controls = [...el('settings').querySelectorAll('input, select, button'),el('file'),el('sample')];
  controls.forEach(control=>control.disabled=true);
  status('Cutting '+label+'…');
  el('export').inert = true;
  el('export').setAttribute('aria-disabled','true');
  let worker;
  try {
    worker = new Worker('/worker.js',{type:'module'});
    const result = await new Promise((resolve,reject)=>{
      worker.onmessage = event => resolve(event.data);
      worker.onerror = () => reject(Error('Unable to load the cutting engine. Reload the page.'));
      worker.postMessage(options);
    });
    if (result.error) throw Error(result.error);
    result.download = URL.createObjectURL(new Blob([result.zip],{type:'application/zip'}));
    renderResult(result,label);
  } catch (error) {
    status(error.message + (model ? ' Showing the previous preview.' : ''),true);
  } finally {
    worker?.terminate();
    controls.forEach(control=>control.disabled=false);
    updateSeed();
  }
}

function showChecks({checks,repair,joints,disconnected}) {
  el('repairs').textContent = repair
    ? [repair.welded+' vertices welded',repair.removed+' faces removed',repair.flipped+' faces reoriented',repair.holes+' holes closed'].join(' · ')
    : '';
  el('collision').textContent = checks.collisions.length
    ? 'Overlap between pieces '+checks.collisions.map(pair=>pair.join(' and ')).join(', ')
    : 'No solid overlap detected.'+(joints ? ' '+joints+' dovetails.' : '');
  el('solve').textContent = checks.verified
    ? 'Straight-slide assembly verified in the model.'
    : disconnected ? 'Separate shells found. Assembly unverified.' : 'No verified path. Try another pattern or fewer pieces.';
  el('solve').className = checks.verified ? 'pass' : 'warning';
  el('guide').hidden = !checks.verified;
  el('steps').replaceChildren(...checks.steps.map(({piece,from})=>{
    const item=document.createElement('li');
    item.textContent=from ? 'Slide '+piece+' from '+from : 'Place piece '+piece;
    return item;
  }));
  if (checks.collisions.length) {
    el('export').inert=true;
    el('export').setAttribute('aria-disabled','true');
  }
}

function updateStats() {
  if (!model) return;
  const mass = model.volume/1000*Number(el('material').value);
  const triangles = model.pieces.reduce((n,p)=>n+p.triangles.length,0);
  el('stats').textContent = triangles.toLocaleString()+' triangles · '+mass.toFixed(1)+' g if solid';
}

function dirty() {
  el('export').inert = true;
  el('export').setAttribute('aria-disabled','true');
  status('Generate pieces to apply changes.');
}

el('settings').oninput = event => event.target.id === 'material' ? updateStats() : dirty();
el('shuffle').onclick = () => {
  el('seed').value = Math.floor(Math.random()*2147483647);
  generate();
};
el('defaults').onclick = () => {
  el('settings').reset();
  updateSeed();
  generate();
};
el('view').onchange = draw;

function updateSeed() {
  const active=el('joint').value==='dovetail';
  el('jointSettings').hidden=!active;
  for (const id of ['width','depth','clearance']) el(id).disabled=!active;
  const available = el('mode').value === 'voronoi';
  el('seedField').hidden = !available;
  el('seed').disabled = !available;
  el('shuffle').hidden = !available;
  el('axisField').hidden = el('mode').value !== 'layered';
}

function setSpread(value) {
  el('explode').value = value;
  el('amount').value = value + '%';
  draw();
}

function stopAnimation() {
  if (animation !== null) cancelAnimationFrame(animation);
  animation = null;
  el('animate').textContent = '▶ Animate';
  el('animate').setAttribute('aria-pressed','false');
}

el('settings').onsubmit = event => { event.preventDefault(); generate(); };
el('file').onchange = () => {
  if (!el('file').files.length) return;
  dirty();
  file = el('file').files[0];
  el('filename').textContent = file.name;
  generate();
};
el('sample').onclick = () => {
  file = undefined;
  el('file').value = '';
  el('filename').textContent = 'Kosmos sample';
  generate();
};
el('mode').onchange = () => {
  if (el('mode').value!=='layered') el('joint').value='none';
  updateSeed();
};
el('joint').onchange = () => {
  if (el('joint').value==='dovetail') el('mode').value='layered';
  updateSeed();
};
el('all').onclick = () => selectPiece(-1);
el('reset').onclick = () => { yaw = -.55; pitch = -.28; zoom = 1; draw(); };
el('explode').oninput = () => { stopAnimation(); setSpread(el('explode').value); };
el('animate').onclick = () => {
  if (animation !== null) return stopAnimation();
  const start = performance.now();
  const phase = Math.acos(1-2*Number(el('explode').value)/100);
  el('animate').textContent = 'Ⅱ Pause';
  el('animate').setAttribute('aria-pressed','true');
  const step = now => {
    setSpread(Math.round(50-50*Math.cos(phase+(now-start)/650)));
    animation = requestAnimationFrame(step);
  };
  animation = requestAnimationFrame(step);
};

function orbit(dx,dy) {
  yaw += dx;
  pitch = Math.max(-1.55, Math.min(1.55,pitch+dy));
  draw();
}
function changeZoom(factor) {
  zoom = Math.max(.35,Math.min(2.6,zoom*factor));
  draw();
}
canvas.onpointerdown = event => {
  if (drag || event.button !== 0) return;
  drag = event;
  canvas.setPointerCapture(event.pointerId);
};
canvas.onpointermove = event => {
  if (drag?.pointerId !== event.pointerId) return;
  orbit((event.clientX-drag.clientX)*.01,(event.clientY-drag.clientY)*.01);
  drag = event;
};
canvas.onlostpointercapture = () => { drag = undefined; };
canvas.addEventListener('wheel', event => {
  event.preventDefault();
  changeZoom(Math.exp(-event.deltaY*.001));
}, {passive:false});
canvas.onkeydown = event => {
  const direction = {ArrowLeft:[-.12,0], ArrowRight:[.12,0], ArrowUp:[0,-.12], ArrowDown:[0,.12]}[event.key];
  if (direction) orbit(...direction);
  else if (event.key === '+' || event.key === '=') changeZoom(1.12);
  else if (event.key === '-') changeZoom(1/1.12);
  else return;
  event.preventDefault();
};
initializeViewport();
if (!gl) el('viewport').parentElement.insertAdjacentHTML('beforeend','<p style="position:relative;padding:1rem">Enable WebGL to preview pieces.</p>');
new ResizeObserver(draw).observe(canvas);
updateSeed();
generate();
