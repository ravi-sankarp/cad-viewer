# AGENT.MD: Web-Based CAD Viewer for STEP Files

## High-Level Goal
Build a web-based CAD viewer that can:
- Open open CAD formats (STEP, IGES)
- View the model interactively
- Select topological entities (edges, faces)
- Measure exact distances between edges
- Add persistent annotations
- Re-render annotations correctly on camera changes
- All using OSS only.

## Objective 1: CAD Geometry Import (Authoritative Geometry)
### Objective
Load STEP (and similar) into a true B-rep kernel, not a mesh.

### Why This Matters
- Measurements must be exact
- Edge-to-edge distance cannot be done reliably on meshes
- Annotations must reference topology, not triangles

### Approach
Use Open CASCADE compiled to WebAssembly.

### Implementation Notes
- Load STEP into Emscripten FS
- Read using STEPControl_Reader
- Store the resulting TopoDS_Shape
- Keep this as the single source of truth

### OSS Libraries
- OpenCascade.js

### OCCT APIs to Use
- STEPControl_Reader
- TopoDS_Shape
- TopExp_Explorer

## Objective 2: Tessellation for Rendering (Visualization Only)
### Objective
Convert CAD geometry into renderable triangles without losing topology mapping.

### Why This Matters
- Rendering needs triangles
- Picking needs triangle → topology mapping

### Approach
Tessellate using OCCT. While tessellating, record triangle → face → edge mappings.

### Implementation Notes
- Use BRepMesh_IncrementalMesh
- For each face:
  - Extract triangulation
  - Assign a face ID
- Maintain lookup tables:
  - triangle → face
  - face → edges
- Do not discard topology during tessellation.

### OSS Libraries
- OpenCascade.js

## Objective 3: Web Rendering
### Objective
Display the tessellated geometry in the browser.

### Why This Is Separate
OCCT does geometry, not pixels.

### Approach
Feed triangles to a WebGL renderer. Use it only for visualization.

### Implementation Notes
- Use BufferGeometry
- Enable raycasting for picking
- No geometry math here

### OSS Libraries
- Three.js or Babylon.js

## Objective 4: Topology-Aware Picking (Critical)
### Objective
Allow the user to select edges and faces, not triangles.

### Why This Is Hard
WebGL only sees triangles. CAD works on topology.

### Approach
- Raycast in renderer
- Identify hit triangle
- Map triangle → OCCT face
- Resolve face → candidate edges
- Determine closest edge in OCCT space

### Implementation Notes
- This mapping must be built during tessellation
- Cache IDs aggressively
- Expect edge cases on curved surfaces

### OSS Libraries
- Three.js
- OpenCascade.js

## Objective 5: Exact Distance Measurement Between Edges
### Objective
Measure true minimum distance between two selected edges.

### Why Mesh Distance Is Unacceptable
- Curved edges
- Skew edges
- Precision loss

### Approach
Perform measurement inside OCCT, not the renderer.

### OCCT Tools to Use
- BRepExtrema_DistShapeShape
- Geom_Curve
- TopoDS_Edge

### Implementation Notes
- Inputs: two TopoDS_Edge
- Output:
  - Distance value
  - Closest points (3D)
- Units come from STEP metadata or assumed (e.g., mm)

### OSS Libraries
- OpenCascade.js

## Objective 6: Annotation Data Model (Persistence)
### Objective
Store annotations so they can be:
- Re-rendered
- Serialized
- Recomputed if needed

### Correct Approach
Annotations must reference topology, not screen pixels.

### Recommended Structure
```json
{
  "id": "dim_001",
  "type": "edge_distance",
  "edgeA": "edge_12",
  "edgeB": "edge_47",
  "value": 23.417,
  "unit": "mm",
  "anchors": {
    "a": { "u": 0.32 },
    "b": { "u": 0.71 }
  }
}
```

### Key Points
- Store edge IDs
- Store curve parameters or 3D points
- Never store pixel coordinates

## Objective 7: Annotation Rendering (Visual Layer)
### Objective
Draw dimensions and notes that:
- Follow the model
- Update on camera move
- Stay readable

### Approach
- Separate data from presentation
- Recompute anchor points every frame or camera change
- Project 3D → 2D

### Rendering Options
- HTML canvas overlay (recommended)
- Three.js lines + sprites

### Implementation Notes
- Use OCCT to recompute anchor points
- Use renderer matrices to project to screen
- Keep text rendering out of WebGL if possible

### OSS Libraries
- Three.js
- Browser Canvas API

## Objective 8: Re-rendering and Consistency
### Objective
Ensure annotations remain correct when:
- Camera moves
- Model is reloaded
- Viewport resizes

### Approach
- Treat annotations as derived views
- Always recompute from geometry + camera
- Never cache screen-space output

## Objective 9: Validation Against Real Projects
### Reference Implementations (OSS)
Use these to study patterns, not copy blindly:

#### CascadeStudio
- STEP import
- OCCT in WASM
- Basic measurement logic

#### FreeCAD
- Desktop reference for:
  - Topology handling
  - Measurement algorithms
  - Annotation concepts