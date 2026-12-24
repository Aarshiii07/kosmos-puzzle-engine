// Weld identical positions, remove repeated faces and orient connected triangles.
export function repairMesh(positions, indices, report) {
  const unique = new Map(), points = [], ids = [];
  for (let i=0; i<positions.length; i+=3) {
    const point = positions.slice(i,i+3);
    const key = point.join(',');
    if (!unique.has(key)) {
      unique.set(key,points.length);
      points.push(point);
    }
    ids.push(unique.get(key));
  }
  const faces = [], seen = new Set(), edges = new Map();
  function addFace(face) {
    const index = faces.length;
    faces.push(face);
    for (let i=0; i<3; i++) {
      const a=face[i], b=face[(i+1)%3];
      const key = a<b ? a+','+b : b+','+a;
      if (!edges.has(key)) edges.set(key,[]);
      edges.get(key).push({index,a,b});
    }
  }
  for (let i=0; i<indices.length; i+=3) {
    const face = indices.slice(i,i+3).map(n=>ids[n]);
    const key = [...face].sort((a,b)=>a-b).join(',');
    if (new Set(face).size<3 || seen.has(key)) continue;
    seen.add(key);
    addFace(face);
  }
  report.removed = indices.length/3-faces.length;
  const boundary = new Map();
  for (const list of edges.values()) {
    if (list.length!==1) continue;
    const {a,b} = list[0];
    for (const [u,v] of [[a,b],[b,a]]) {
      if (!boundary.has(u)) boundary.set(u,[]);
      boundary.get(u).push(v);
    }
  }
  // Close only unambiguous triangular openings.
  for (const [a,neighbors] of boundary) {
    const [b,c] = neighbors;
    if (neighbors.length===2 && a<b && a<c && boundary.get(b).length===2 &&
        boundary.get(c).length===2 && boundary.get(b).includes(c) &&
        !seen.has([a,b,c].sort((x,y)=>x-y).join(','))) {
      addFace([a,b,c]);
      report.holes++;
    }
  }
  const links = faces.map(()=>[]);
  for (const list of edges.values()) {
    if (list.length!==2) throw Error('Open or branching edges remain. Close larger holes and remove non-manifold edges before import.');
    const [a,b]=list;
    links[a.index].push([b.index,a.a===b.a]);
    links[b.index].push([a.index,a.a===b.a]);
  }
  const flip = [];
  for (let i=0; i<faces.length; i++) {
    if (flip[i]!==undefined) continue;
    flip[i]=false;
    const queue=[i];
    for (const index of queue) {
      for (const [next,opposite] of links[index]) {
        const value = flip[index]!==opposite;
        if (flip[next]===undefined) {
          flip[next]=value;
          queue.push(next);
        } else if (flip[next]!==value) throw Error('The mesh has inconsistent surface topology.');
      }
    }
    if (queue.filter(n=>flip[n]).length>queue.length/2) {
      for (const n of queue) flip[n]=!flip[n];
    }
  }
  report.flipped = flip.filter(Boolean).length;
  report.welded = positions.length/3-points.length;
  return {positions:points.flat(),indices:faces.flatMap((f,i)=>flip[i]?f.reverse():f)};
}

export function dovetails(Manifold, solid, parts, size, options) {
  const {axis,gap,depth,width,clearance}=options;
  const slide=(axis+1)%3, cross=(axis+2)%3;
  const step=size[axis]/parts.length;
  if (depth+gap+clearance+1 >= step || width+2*clearance+2 >= size[cross] ||
      width*.2 <= clearance) throw Error('Use fewer layers, a smaller joint or less clearance. Leave 1 mm of backing and a positive undercut.');
  for (let i=1; i<parts.length; i++) {
    const plane = i*step-size[axis]/2;
    function tool(extra) {
      const corners=[];
      for (const end of [-1,1]) for (const side of [-1,1]) {
        for (const h of [-gap-.4,depth+extra]) {
          const point=[0,0,0];
          point[axis]=plane+gap/2+h;
          point[slide]=end*size[slide];
          point[cross]=side*(width*(.3+.2*Math.max(0,h)/depth)+extra);
          corners.push(point);
        }
      }
      return Manifold.hull(corners);
    }
    const rail=solid.intersect(tool(0));
    const upper=parts[i], lower=parts[i-1];
    const socket=tool(clearance);
    const engagement=upper.intersect(rail);
    const cut=upper.subtract(socket);
    const joined=lower.add(rail);
    if (engagement.volume()<width*depth || cut.isEmpty() || joined.decompose().length!==1 ||
        cut.decompose().length!==1 || rail.intersect(lower).volume()<.01) {
      throw Error('Joint '+i+' lacks a continuous seat. Try fewer layers, a different axis or smaller dimensions.');
    }
    // Verify a wider head is trapped by the shoulders on both sides.
    for (const sign of [-1,1]) {
      const shift=[0,0,0];
      shift[axis]=-depth*.8;
      const caught=engagement.translate(shift).intersect(cut);
      const normal=[0,0,0];
      normal[cross]=sign;
      if (caught.trimByPlane(normal,0).volume()<.001)
        throw Error('Joint '+i+' has insufficient retaining shoulders. Adjust width, depth or axis.');
    }
    parts[i-1]=joined;
    parts[i]=cut;
  }
  return slide;
}

function overlaps(a,b) {
  return a.min.every((n,i)=>Math.min(a.max[i],b.max[i])-Math.max(n,b.min[i])>1e-6);
}

export function inspect(Manifold, parts, slide, disconnected) {
  const boxes=parts.map(p=>p.boundingBox());
  const collisions=[], steps=[];
  for (let i=0;i<parts.length;i++) for (let j=0;j<i;j++) {
    if (!overlaps(boxes[i],boxes[j])) continue;
    const common=parts[i].intersect(parts[j]);
    if (common.volume()>1e-5) collisions.push([j+1,i+1]);
    common.delete();
  }
  if (collisions.length || disconnected) return {collisions,steps,verified:false};
  const left=new Set(parts.map((_,i)=>i));
  // A through-slot is constant along its slide axis. Every translated rail
  // stays inside its matching void. All other layer interiors are disjoint.
  if (slide!==undefined) {
    for (let i=0;i<parts.length;i++) steps.push({piece:i+1,from:'+'+'XYZ'[slide]});
    return {collisions,steps,verified:true};
  }
  // A swept convex hull encloses every point of a straight translation.
  // A blocked hull is inconclusive for concave pieces.
  let budget=180;
  while (left.size>1) {
    let move;
    for (const i of left) {
      for (const axis of [2,0,1]) for (const sign of [1,-1]) {
        const box=boxes[i];
        const path={min:[...box.min],max:[...box.max]};
        const far=sign>0?'max':'min';
        path[far][axis]=sign*Infinity;
        const nearby=[...left].filter(j=>j!==i && overlaps(path,boxes[j]));
        if (nearby.length) {
          if (move || budget<=0 || parts[i].numTri()>5000) continue;
          budget--;
          const shift=[0,0,0];
          shift[axis]=sign*(1+Math.max(...nearby.map(j=>Math.abs(boxes[j][far][axis]-box[sign>0?'min':'max'][axis]))));
          const end=parts[i].translate(shift);
          const sweep=Manifold.hull([parts[i],end]);
          const blocked=nearby.some(j=>{
            const hit=sweep.intersect(parts[j]);
            const collision=hit.volume()>1e-5;
            hit.delete();
            return collision;
          });
          sweep.delete();
          end.delete();
          if (blocked) continue;
        }
        move={piece:i+1,from:(sign>0?'+':'-')+'XYZ'[axis]};
      }
      if (move) break;
    }
    if (!move) return {collisions,steps:[],verified:false};
    left.delete(move.piece-1);
    steps.push(move);
  }
  steps.push({piece:[...left][0]+1});
  return {collisions,steps:steps.reverse(),verified:true};
}
