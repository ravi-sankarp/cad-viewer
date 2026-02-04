import initOpenCascade from 'opencascade.js'
import occtWasm from 'opencascade.js/dist/opencascade.full.wasm'

let occtModulePromise = null
let currentShape = null
let currentOcct = null
let faceShapes = []
let faceEdges = []

async function getOcctModule() {
  if (!occtModulePromise) {
    occtModulePromise = initOpenCascade({
      locateFile: () => occtWasm
    })
  }
  return occtModulePromise
}

function writeFileToFs(occt, path, data) {
  const fs = occt.FS
  if (fs.analyzePath(path).exists) {
    fs.unlink(path)
  }
  fs.createDataFile('/', path.replace(/^\//, ''), data, true, true)
}

function ensureRetDone(occt, status) {
  if (status !== occt.IFSelect_ReturnStatus.IFSelect_RetDone) {
    throw new Error('Failed to read STEP/IGES file (OpenCascade).')
  }
}

function createStepReader(occt) {
  if (!occt.STEPControl_Reader_1) {
    throw new Error('STEPControl_Reader_1 is unavailable in this OpenCascade.js build.')
  }
  return new occt.STEPControl_Reader_1()
}

function createIgesReader(occt) {
  if (!occt.IGESControl_Reader_1) {
    throw new Error('IGESControl_Reader_1 is unavailable in this OpenCascade.js build.')
  }
  return new occt.IGESControl_Reader_1()
}

function createProgressRange(occt) {
  if (!occt.Message_ProgressRange_1) {
    throw new Error('Message_ProgressRange_1 is unavailable in this OpenCascade.js build.')
  }
  return new occt.Message_ProgressRange_1()
}

function getMeshPurpose(occt) {
  if (occt.Poly_MeshPurpose && occt.Poly_MeshPurpose.Poly_MeshPurpose_NONE !== undefined) {
    return occt.Poly_MeshPurpose.Poly_MeshPurpose_NONE
  }
  return 0
}

function clearTopologyCache() {
  faceEdges.forEach(edges => {
    edges.forEach(edge => edge.delete())
  })
  faceShapes.forEach(face => face.delete())
  faceShapes = []
  faceEdges = []
}

function collectEdges(occt, face) {
  const edges = []
  const explorer = new occt.TopExp_Explorer_2(
    face,
    occt.TopAbs_ShapeEnum.TopAbs_EDGE,
    occt.TopAbs_ShapeEnum.TopAbs_SHAPE
  )

  while (explorer.More()) {
    const edge = occt.TopoDS.Edge_1(explorer.Current())
    edges.push(edge)
    explorer.Next()
  }

  explorer.delete()
  return edges
}

function tessellateShape(occt, shape) {
  const positions = []
  const triangleToFace = []
  const meshPurpose = getMeshPurpose(occt)

  const explorer = new occt.TopExp_Explorer_2(
    shape,
    occt.TopAbs_ShapeEnum.TopAbs_FACE,
    occt.TopAbs_ShapeEnum.TopAbs_SHAPE
  )

  let faceIndex = 0
  while (explorer.More()) {
    const face = occt.TopoDS.Face_1(explorer.Current())
    const location = new occt.TopLoc_Location_1()
    const triangulationHandle = occt.BRep_Tool.Triangulation(face, location, meshPurpose)

    if (!triangulationHandle.IsNull()) {
      const triangulation = triangulationHandle.get()
      const nbTriangles = triangulation.NbTriangles()
      const trsf = location.Transformation()
      const isReversed = face.Orientation_1() === occt.TopAbs_Orientation.TopAbs_REVERSED

      for (let i = 1; i <= nbTriangles; i += 1) {
        const tri = triangulation.Triangle(i)
        const indices = [tri.Value(1), tri.Value(2), tri.Value(3)]
        if (isReversed) indices.reverse()

        indices.forEach(nodeIndex => {
          const point = triangulation.Node(nodeIndex)
          if (!location.IsIdentity()) {
            point.Transform(trsf)
          }
          positions.push(point.X(), point.Y(), point.Z())
          point.delete()
        })

        tri.delete()
        triangleToFace.push(faceIndex)
      }

      trsf.delete()
    }

    triangulationHandle.delete()
    location.delete()

    faceShapes.push(face)
    faceEdges[faceIndex] = collectEdges(occt, face)
    faceIndex += 1
    explorer.Next()
  }

  explorer.delete()

  return { positions, triangleToFace }
}

export function createOcctKernel() {
  return {
    kind: 'occt',
    unit: 'mm',
    async loadFile(file) {
      if (!file) {
        throw new Error('Select a STEP/IGES file before loading.')
      }

      const occt = await getOcctModule()
      const data = new Uint8Array(await file.arrayBuffer())
      const inputPath = `/input-${Date.now()}`

      writeFileToFs(occt, inputPath, data)

      let reader = null
      const isIges = /\.(igs|iges)$/i.test(file.name)
      if (isIges) {
        reader = createIgesReader(occt)
        ensureRetDone(occt, reader.ReadFile(inputPath))
      } else {
        reader = createStepReader(occt)
        ensureRetDone(occt, reader.ReadFile(inputPath))
      }

      const progress = createProgressRange(occt)
      reader.TransferRoots(progress)
      const shape = reader.OneShape()

      clearTopologyCache()
      currentShape = shape
      currentOcct = occt

      return {
        shape,
        occt
      }
    },
    async tessellate({ shape, occt }) {
      const linearDeflection = 0.4
      const angularDeflection = 0.5
      if (occt.BRepMesh_IncrementalMesh_2) {
        new occt.BRepMesh_IncrementalMesh_2(shape, linearDeflection, false, angularDeflection, false)
      } else {
        new occt.BRepMesh_IncrementalMesh(shape, linearDeflection, false, angularDeflection)
      }

      clearTopologyCache()
      const { positions, triangleToFace } = tessellateShape(occt, shape)

      return {
        positions,
        triangleToFace
      }
    },
    getFaceCount() {
      return faceShapes.length
    },
    findClosestEdge(faceId, point) {
      if (!currentShape || !currentOcct) {
        throw new Error('OpenCascade shape is not ready yet.')
      }
      const occt = currentOcct
      const edges = faceEdges[faceId] || []
      if (!edges.length) return null

      const queryPoint = new occt.gp_Pnt_3(point.x, point.y, point.z)
      const vertexMaker = new occt.BRepBuilderAPI_MakeVertex(queryPoint)
      const vertex = vertexMaker.Vertex()

      let best = null
      let bestDistance = Infinity

      edges.forEach((edge, index) => {
        const dist = new occt.BRepExtrema_DistShapeShape_1()
        dist.LoadS1(vertex)
        dist.LoadS2(edge)
        const progress = createProgressRange(occt)
        dist.Perform(progress)
        if (dist.IsDone() && dist.NbSolution() > 0) {
          const value = dist.Value()
          if (value < bestDistance) {
            bestDistance = value
            best = {
              edgeIndex: index,
              distance: value,
              pointOnEdge: dist.PointOnShape2(1)
            }
          }
        }
        progress.delete()
        dist.delete()
      })

      vertex.delete()
      vertexMaker.delete()
      queryPoint.delete()

      if (!best) return null

      const pointOnEdge = best.pointOnEdge
      const result = {
        edgeIndex: best.edgeIndex,
        distance: best.distance,
        pointOnEdge: {
          x: pointOnEdge.X(),
          y: pointOnEdge.Y(),
          z: pointOnEdge.Z()
        }
      }
      pointOnEdge.delete()

      return result
    },
    projectPointToFace(faceId, point) {
      if (!currentShape || !currentOcct) {
        throw new Error('OpenCascade shape is not ready yet.')
      }
      const occt = currentOcct
      const face = faceShapes[faceId]
      if (!face) {
        throw new Error('Selected face is unavailable.')
      }

      const queryPoint = new occt.gp_Pnt_3(point.x, point.y, point.z)
      const vertexMaker = new occt.BRepBuilderAPI_MakeVertex(queryPoint)
      const vertex = vertexMaker.Vertex()

      const dist = new occt.BRepExtrema_DistShapeShape_1()
      dist.LoadS1(vertex)
      dist.LoadS2(face)
      const progress = createProgressRange(occt)
      dist.Perform(progress)

      if (!dist.IsDone() || dist.NbSolution() < 1) {
        vertex.delete()
        vertexMaker.delete()
        dist.delete()
        progress.delete()
        queryPoint.delete()
        throw new Error('Failed to project point onto face.')
      }

      const projected = dist.PointOnShape2(1)
      const result = {
        x: projected.X(),
        y: projected.Y(),
        z: projected.Z(),
        deviation: dist.Value()
      }

      projected.delete()
      vertex.delete()
      vertexMaker.delete()
      dist.delete()
      progress.delete()
      queryPoint.delete()

      return result
    },
    distanceBetweenEntities(entityA, entityB) {
      if (!currentShape || !currentOcct) {
        throw new Error('OpenCascade shape is not ready yet.')
      }
      const occt = currentOcct
      const shapeA =
        entityA.type === 'face'
          ? faceShapes[entityA.faceId]
          : faceEdges[entityA.faceId]?.[entityA.edgeIndex]
      const shapeB =
        entityB.type === 'face'
          ? faceShapes[entityB.faceId]
          : faceEdges[entityB.faceId]?.[entityB.edgeIndex]

      if (!shapeA || !shapeB) {
        throw new Error('Selected entities are unavailable.')
      }

      const dist = new occt.BRepExtrema_DistShapeShape_1()
      dist.LoadS1(shapeA)
      dist.LoadS2(shapeB)
      const progress = createProgressRange(occt)
      dist.Perform(progress)

      if (!dist.IsDone() || dist.NbSolution() < 1) {
        progress.delete()
        dist.delete()
        throw new Error('Failed to compute entity distance.')
      }

      const pointA = dist.PointOnShape1(1)
      const pointB = dist.PointOnShape2(1)
      const result = {
        distance: dist.Value(),
        pointA: { x: pointA.X(), y: pointA.Y(), z: pointA.Z() },
        pointB: { x: pointB.X(), y: pointB.Y(), z: pointB.Z() }
      }

      pointA.delete()
      pointB.delete()
      progress.delete()
      dist.delete()

      return result
    },
    projectPointToShape(point) {
      if (!currentShape || !currentOcct) {
        throw new Error('OpenCascade shape is not ready yet.')
      }

      const occt = currentOcct
      const queryPoint = new occt.gp_Pnt_3(point.x, point.y, point.z)
      const vertexMaker = new occt.BRepBuilderAPI_MakeVertex(queryPoint)
      const vertex = vertexMaker.Vertex()

      const dist = new occt.BRepExtrema_DistShapeShape_1()
      dist.LoadS1(vertex)
      dist.LoadS2(currentShape)
      const progress = createProgressRange(occt)
      dist.Perform(progress)

      if (!dist.IsDone() || dist.NbSolution() < 1) {
        vertex.delete()
        vertexMaker.delete()
        dist.delete()
        progress.delete()
        queryPoint.delete()
        throw new Error('Failed to project point onto STEP shape.')
      }

      const projected = dist.PointOnShape2(1)
      const result = {
        x: projected.X(),
        y: projected.Y(),
        z: projected.Z(),
        deviation: dist.Value()
      }

      projected.delete()
      vertex.delete()
      vertexMaker.delete()
      dist.delete()
      progress.delete()
      queryPoint.delete()

      return result
    },
    distanceBetweenPoints(pointA, pointB) {
      if (!currentOcct) {
        throw new Error('OpenCascade kernel is not ready yet.')
      }
      const occt = currentOcct
      const p1 = new occt.gp_Pnt_3(pointA.x, pointA.y, pointA.z)
      const p2 = new occt.gp_Pnt_3(pointB.x, pointB.y, pointB.z)
      const value = p1.Distance(p2)
      p1.delete()
      p2.delete()
      return value
    }
  }
}
