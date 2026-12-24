# Kosmos Puzzle Engine

A local prototype that turns a closed 3D mesh into numbered, millimetre-scale STL pieces.

## Run on macOS

Install Node.js 22 or newer and Blender 4.2 or newer. The prototype was verified with Node.js 24 and Blender 5.3.1. From this folder, run:

```sh
node server.mjs
```

Open [Puzzle Engine](http://127.0.0.1:4173). The app generates a sample on startup. If Blender is installed elsewhere, set `KOSMOS_BLENDER` to its executable path. Set `KOSMOS_PORT` to use a different port. The app binds only to loopback and keeps the latest five exports in memory until the server stops.

## Generate a puzzle

1. Use the sample or import one closed mesh as STL, OBJ, or GLB. The upload limit is 20 MB and the source limit is 150,000 faces.
2. Set the finished height in millimetres and choose a target of 2–32 pieces. **Layered** stacks horizontal slices, **Grid** recursively splits along the longest axis, and **Voronoi** splits the bounding volume around points generated from a repeatable seed. A region that misses the source contributes no piece.
3. Select **Generate pieces** after changing settings. Drag to orbit, scroll to zoom, or focus the preview and use arrow keys and plus or minus. Move the exploded-view slider or select a numbered piece to isolate it.
4. Select **Export STL ZIP** and import the numbered files into your slicer in millimetres. The pieces retain their original assembly coordinates.

Blender welds coincident vertices, checks that the source and resulting piece surfaces are closed, and computes solid intersections with the cut regions. The prototype produces cut geometry with shared mating surfaces. Connectors, fit clearance, collision and solvability checks, slicer validation, and physical print testing are still pending. An irregular model can yield a piece with multiple disconnected shells.
