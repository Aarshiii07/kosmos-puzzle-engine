"""Headless Blender worker for Kosmos Puzzle Engine."""
import json
import math
import random
import struct
import sys
import zipfile
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector


def bounds(vertices):
    return tuple(Vector([fn(v[i] for v in vertices) for i in range(3)])
                 for fn in (min, max))


def cleaned(mesh):
    bm = bmesh.new()
    try:
        bm.from_mesh(mesh)
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=1e-6)
        if not bm.faces or any(not e.is_manifold for e in bm.edges) or any(not v.is_manifold for v in bm.verts):
            raise ValueError("Use a closed mesh with no holes or non-manifold edges.")
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(mesh)
    finally:
        bm.free()


def source(path, height):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    match path.suffix.lower():
        case ".stl": bpy.ops.wm.stl_import(filepath=str(path))
        case ".obj": bpy.ops.wm.obj_import(filepath=str(path))
        case ".glb": bpy.ops.import_scene.gltf(filepath=str(path))
        case _:
            bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3)
            for v in bpy.context.object.data.vertices:
                x, y, z = v.co
                v.co = (x * (0.88 + 0.23*z), y * (0.70 + 0.16*z), z * 1.12)
    objects = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if len(objects) != 1:
        raise ValueError("Import a file containing one mesh object.")
    obj = objects[0]
    mesh = obj.data
    if len(mesh.polygons) > 150000:
        raise ValueError("Simplify the source mesh to at most 150,000 faces.")
    coords = [obj.matrix_world @ v.co for v in mesh.vertices]
    if not coords or any(not math.isfinite(n) for v in coords for n in v):
        raise ValueError("The source has no usable coordinates.")
    lo, hi = bounds(coords)
    if min(hi - lo) <= 0:
        raise ValueError("The model must have volume along all three axes.")
    center = (lo + hi) / 2
    scale = height / (hi.z - lo.z)
    for vertex, co in zip(mesh.vertices, coords):
        vertex.co = (co - center) * scale
    cleaned(mesh)
    normalized = bpy.data.objects.new("Source", mesh)
    bpy.context.collection.objects.link(normalized)
    return normalized


def box(lo, hi):
    p = [Vector((x,y,z)) for z in (lo.z,hi.z) for y in (lo.y,hi.y) for x in (lo.x,hi.x)]
    return [[p[i] for i in face] for face in
            [(0,2,3,1),(4,5,7,6),(0,1,5,4),(2,6,7,3),(0,4,6,2),(1,3,7,5)]]


def clip(faces, normal, distance):
    """Clip a convex cutter to one half-space and close its cut face."""
    result, cap = [], {}
    for face in faces:
        polygon = []
        for a, b in zip(face, face[1:] + face[:1]):
            da, db = normal.dot(a) - distance, normal.dot(b) - distance
            if da <= 0:
                polygon.append(a)
            if (da < 0 < db) or (db < 0 < da):
                p = a.lerp(b, da / (da - db))
                polygon.append(p)
                cap[tuple(round(x, 6) for x in p)] = p
        if len(polygon) >= 3:
            result.append(polygon)
    if len(cap) >= 3:
        points = list(cap.values())
        center = sum(points, Vector((0,0,0))) / len(points)
        u = normal.orthogonal().normalized()
        v = normal.cross(u)
        points.sort(key=lambda p: math.atan2((p-center).dot(v), (p-center).dot(u)))
        result.append(points)
    return result


def grid(lo, hi, count):
    if count == 1:
        yield box(lo, hi)
        return
    axis = max(range(3), key=lambda i: hi[i] - lo[i])
    left = count // 2
    cut = lo[axis] + (hi[axis] - lo[axis]) * left / count
    upper_left, lower_right = hi.copy(), lo.copy()
    upper_left[axis] = lower_right[axis] = cut
    yield from grid(lo, upper_left, left)
    yield from grid(lower_right, hi, count-left)


def cutters(lo, hi, count, mode, seed):
    outer_lo, outer_hi = lo - Vector((1,1,1)), hi + Vector((1,1,1))
    if mode == "grid":
        yield from grid(outer_lo, outer_hi, count)
    elif mode == "layered":
        step = (hi.z - lo.z) / count
        for i in range(count):
            a, b = outer_lo.copy(), outer_hi.copy()
            a.z = lo.z + i*step if i else outer_lo.z
            b.z = lo.z + (i+1)*step if i+1 < count else outer_hi.z
            yield box(a,b)
    else:
        rng = random.Random(seed)
        def point():
            return Vector([rng.uniform(lo[i],hi[i]) for i in range(3)])
        # Choose the farthest of several candidates to spread sites through the bounds.
        sites = [point()]
        while len(sites) < count:
            sites.append(max((point() for _ in range(32)),
                             key=lambda p: min((p-q).length_squared for q in sites)))
        for site in sites:
            faces = box(outer_lo, outer_hi)
            for other in sites:
                if other is site:
                    continue
                normal = (other-site).normalized()
                faces = clip(faces, normal, normal.dot((site+other)/2))
            yield faces


def intersection(obj, faces):
    cutter_mesh = bpy.data.meshes.new("Cutter")
    bm = bmesh.new()
    try:
        for face in faces:
            for point in face:
                bm.verts.new(point)
        bmesh.ops.remove_doubles(bm, verts=list(bm.verts), dist=0.00015)
        if len(bm.verts) < 4:
            bpy.data.meshes.remove(cutter_mesh)
            return bpy.data.meshes.new("Empty")
        hull = bmesh.ops.convex_hull(bm, input=list(bm.verts))
        unused = [v for v in {*hull["geom_unused"], *hull["geom_interior"]}
                  if isinstance(v, bmesh.types.BMVert) and v.is_valid]
        bmesh.ops.delete(bm, geom=unused, context="VERTS")
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(cutter_mesh)
    finally:
        bm.free()
    cutter = bpy.data.objects.new("Cutter", cutter_mesh)
    bpy.context.collection.objects.link(cutter)
    mod = obj.modifiers.new("Cut", "BOOLEAN")
    mod.operation, mod.solver, mod.object = "INTERSECT", "EXACT", cutter
    try:
        return bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    finally:
        obj.modifiers.remove(mod)
        bpy.data.objects.remove(cutter, do_unlink=True)
        bpy.data.meshes.remove(cutter_mesh)


def write_piece(mesh, index, archive):
    cleaned(mesh)
    mesh.calc_loop_triangles()
    data = bytearray(struct.pack("<80sI", b"Kosmos Puzzle Engine / millimetres", len(mesh.loop_triangles)))
    for tri in mesh.loop_triangles:
        coords = [n for i in tri.vertices for n in mesh.vertices[i].co]
        data.extend(struct.pack("<12fH", *tri.normal, *coords, 0))
    name = f"piece-{index:02d}.stl"
    archive.writestr(name, data)
    vertices = [v.co.copy() for v in mesh.vertices]
    lo, hi = bounds(vertices)
    return {"name": name, "center": list((lo+hi)/2),
            "vertices": [[round(n, 5) for n in v] for v in vertices],
            "triangles": [list(t.vertices) for t in mesh.loop_triangles]}


def run(folder, path, mode, count, seed, height):
    obj = source(path, height)
    lo, hi = bounds([v.co for v in obj.data.vertices])
    pieces = []
    with zipfile.ZipFile(folder / "pieces.zip", "w", zipfile.ZIP_DEFLATED) as archive:
        for faces in cutters(lo, hi, count, mode, seed):
            mesh = intersection(obj, faces)
            try:
                if mesh.polygons:
                    pieces.append(write_piece(mesh, len(pieces)+1, archive))
            finally:
                bpy.data.meshes.remove(mesh)
    if not pieces:
        raise ValueError("The selected cut produced no solid pieces.")
    return {"dimensions": list(hi-lo), "pieces": pieces}


if __name__ == "__main__":
    folder, path, mode, count, seed, height = sys.argv[sys.argv.index("--")+1:]
    folder = Path(folder)
    try:
        result = run(folder, Path(path), mode, int(count), int(seed), float(height))
    except ValueError as error:
        result = {"error": str(error)}
    (folder / "result.json").write_text(json.dumps(result, separators=(",", ":")))
