# Kosmos Puzzle Engine

A local prototype that turns a closed 3D mesh into numbered, millimetre-scale STL pieces.

## Run on macOS

Install Node.js 22 or newer. Browser generation uses bundled Manifold, Three.js and fflate. Blender is optional for the legacy /generate endpoint. The prototype was verified with Node.js 24 and Blender 5.3.1. From this folder, run:

```sh
node server.mjs
```

Open [Puzzle Engine](http://127.0.0.1:4173). The app generates a sample on startup. If Blender is installed elsewhere, set `KOSMOS_BLENDER` to its executable path. Set `KOSMOS_PORT` to use a different port. The app binds only to loopback and keeps the latest five exports in memory until the server stops.

## Generate a puzzle

1. Use the sample or import one closed mesh as STL, OBJ, or GLB. The upload limit is 20 MB and the source limit is 150,000 triangles.
2. Set the finished height in millimetres and choose a target of 2–64 pieces. **Layered** stacks slices along X, Y or Z, **Grid** recursively splits along the longest axis, and **Voronoi** splits the bounding volume around points generated from a repeatable seed. A region that misses the source contributes no piece.
3. Select **Generate pieces** after changing settings. Drag to orbit, scroll to zoom, or focus the preview and use arrow keys and plus or minus. Move the exploded-view slider or select a numbered piece to isolate it.
4. Select **Export STL ZIP** and import the numbered files into your slicer in millimetres. The pieces retain their original assembly coordinates.

The browser processes models locally. A gap in millimetres removes half the chosen spacing from each side of a cut. Recheck the final size after changing the X rotation. Material mass assumes a solid print. Use a slicer for infill, support and print-time estimates.

## Fit and assembly

Select **Sliding dovetail** to switch to layered cuts. The rail runs along X for Z layers, Y for X layers, and Z for Y layers. Width sets the head size, depth sets penetration into the next layer, and clearance expands the socket. Calibrate fit on a test print. A through-slot can slide out along its length.

Auto-repair welds exact matches, removes duplicate and collapsed faces, closes isolated triangular openings, and corrects inconsistent winding. Larger openings and branching edges can require manual repair. Disable auto-repair to keep the original faces.

Assembly checks compare solid volumes in the assembled position with a 0.00001 mm³ overlap threshold. Dovetails use a constant through-slot along the indicated slide axis. Other joints use bounding boxes and conservative swept convex hulls for straight moves along X, Y or Z. The solver limits expensive hull tests to 180 and skips them above 5,000 triangles per piece. An unverified result can indicate a concave shape, disconnected shells, or a solution involving rotation. The order lists the side each piece enters from. These geometric checks omit friction, printer variation, and deformation.

Run `node check-mechanics.mjs` to exercise the geometry checks, mesh repair and STL round trips.
