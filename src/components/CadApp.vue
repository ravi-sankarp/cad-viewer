<template>
  <div class="app-shell">
    <header class="app-header">
      <div class="title-block">
        <h1>STEP / IGES Viewer</h1>
        <p>Select faces or edges to get exact OCCT distances.</p>
      </div>
      <div class="toolbar">
        <label class="file-input">
          <input type="file" accept=".step,.stp,.iges,.igs" @change="onFileChange">
          Choose STEP/IGES
        </label>
        <div class="mode-toggle">
          <button
            class="toggle-btn"
            :class="{ active: selectionMode === 'face' }"
            type="button"
            @click="setSelectionMode('face')"
          >
            Face Mode
          </button>
          <button
            class="toggle-btn"
            :class="{ active: selectionMode === 'edge' }"
            type="button"
            @click="setSelectionMode('edge')"
          >
            Edge Mode
          </button>
        </div>
      </div>
    </header>

    <main class="app-main">
      <section class="viewer-panel">
        <div ref="viewer" class="viewer"></div>
        <button class="reset-btn canvas-btn" type="button" @click="resetView">Reset View</button>
        <div class="status">
          <div>
            <strong>Kernel:</strong> {{ kernel.kind }}
          </div>
          <div>
            <strong>Unit:</strong> {{ kernel.unit }}
          </div>
          <div>
            <strong>Mode:</strong> {{ selectionModeLabel }}
          </div>
          <div>
            <strong>Selection:</strong> {{ selectionSummary }}
          </div>
          <div>
            <strong>Distance:</strong>
            <span v-if="distanceLabel">{{ distanceLabel }}</span>
            <span v-else>Pick two entities</span>
          </div>
        </div>
      </section>

      <aside class="side-panel">
        <section class="card">
          <h2>Event Log</h2>
          <div class="log">
            <div v-for="(line, index) in logs" :key="index">{{ line }}</div>
          </div>
        </section>
      </aside>
    </main>
  </div>
</template>

<script>
import * as THREE from 'three'
import { createKernel } from '../cad/kernel'
import { createRenderer } from '../cad/renderer/threeRenderer'

export default {
  name: 'CadApp',
  data() {
    return {
      kernel: createKernel(),
      file: null,
      renderer: null,
      raycaster: new THREE.Raycaster(),
      selectionMode: 'edge',
      selectedEntities: [],
      triangleToFace: [],
      distance: null,
      logs: ['Viewer initialized. Load a STEP/IGES file to begin.'],
      animationFrame: null
    }
  },
  computed: {
    distanceLabel() {
      if (this.distance == null) return ''
      return `${this.distance.toFixed(3)} ${this.kernel.unit}`
    },
    selectionModeLabel() {
      return this.selectionMode === 'edge' ? 'Edges' : 'Faces'
    },
    selectionSummary() {
      if (!this.selectedEntities.length) return 'None'
      return this.selectedEntities.map(entity => entity.label).join(' / ')
    }
  },
  mounted() {
    this.initScene()
    window.addEventListener('resize', this.onResize)
    this.loadDefaultModel()
  },
  beforeDestroy() {
    window.removeEventListener('resize', this.onResize)
    if (this.animationFrame) cancelAnimationFrame(this.animationFrame)
    if (this.renderer && this.renderer.renderer) {
      this.renderer.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown)
    }
  },
  methods: {
    initScene() {
      const viewer = this.$refs.viewer
      this.renderer = createRenderer(viewer)
      this.onResize()
      this.startLoop()
      this.renderer.renderer.domElement.addEventListener('pointerdown', this.onPointerDown)
    },
    async loadDefaultModel() {
      if (this.file) return
      try {
        const defaultName = 'PCS-FSB-17-1-ON.STEP'
        const response = await fetch(`${process.env.BASE_URL}${defaultName}`)
        if (!response.ok) {
          this.log('Default STEP file not found in public folder.')
          return
        }
        const blob = await response.blob()
        this.file = new File([blob], defaultName, { type: blob.type })
        this.log(`Default file loaded: ${defaultName}`)
        await this.loadModel()
      } catch (error) {
        this.log('Failed to load default STEP file.')
      }
    },
    startLoop() {
      const tick = () => {
        if (this.renderer) {
          this.renderer.render()
        }
        this.animationFrame = requestAnimationFrame(tick)
      }
      tick()
    },
    onResize() {
      if (!this.renderer) return
      this.renderer.resize()
    },
    onFileChange(event) {
      const [file] = event.target.files
      if (!file) return
      this.file = file
      this.log(`File selected: ${file.name}`)
      this.loadModel()
    },
    async loadModel() {
      try {
        const payload = await this.kernel.loadFile(this.file)
        const tessellation = await this.kernel.tessellate(payload)
        const geometry = new THREE.BufferGeometry()
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(tessellation.positions, 3))
        geometry.computeVertexNormals()

        this.renderer.setModel(geometry)
        this.renderer.fitToModel()
        this.triangleToFace = tessellation.triangleToFace || []
        this.clearMeasurement()
        this.log('Model loaded and tessellated with face mapping.')
      } catch (error) {
        this.log(error.message)
      }
    },
    setSelectionMode(mode) {
      if (this.selectionMode === mode) return
      this.selectionMode = mode
      this.clearMeasurement()
      this.log(`Selection mode set to ${mode}.`)
    },
    resetView() {
      if (!this.renderer) return
      this.renderer.fitToModel()
      this.log('View reset to fit model.')
    },
    onPointerDown(event) {
      if (!this.renderer) return
      const mesh = this.renderer.getModelMesh()
      if (!mesh) return

      const rect = this.renderer.renderer.domElement.getBoundingClientRect()
      const pointer = new THREE.Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1
      )

      this.raycaster.setFromCamera(pointer, this.renderer.camera)
      const intersections = this.raycaster.intersectObject(mesh)
      if (!intersections.length) return

      const hit = intersections[0]
      const faceId = this.triangleToFace[hit.faceIndex]
      if (faceId === undefined) return

      const entity = this.selectionMode === 'edge'
        ? this.pickEdgeEntity(faceId, hit.point, mesh)
        : this.pickFaceEntity(faceId, hit.point, mesh)

      if (!entity) return

      if (this.selectedEntities.length === 2) {
        this.clearMeasurement()
      }

      if (this.isDuplicateSelection(entity)) {
        this.log('That entity is already selected.')
        return
      }

      this.selectedEntities.push(entity)
      this.updateSelectionPreview()
      if (entity.deviation != null) {
        this.log(`Selected ${entity.label} (snap ${entity.deviation.toFixed(3)} ${this.kernel.unit}).`)
      } else {
        this.log(`Selected ${entity.label}.`)
      }

      if (this.selectedEntities.length === 2) {
        this.measureEntities()
      }
    },
    pickFaceEntity(faceId, worldPoint, mesh) {
      const localPoint = mesh.worldToLocal(worldPoint.clone())
      let projected = null
      try {
        projected = this.kernel.projectPointToFace(faceId, {
          x: localPoint.x,
          y: localPoint.y,
          z: localPoint.z
        })
      } catch (error) {
        this.log(error.message)
        return null
      }

      const preview = mesh.localToWorld(new THREE.Vector3(projected.x, projected.y, projected.z))
      return {
        type: 'face',
        faceId,
        label: `Face ${faceId + 1}`,
        preview,
        deviation: projected.deviation,
        pointLocal: { x: projected.x, y: projected.y, z: projected.z }
      }
    },
    pickEdgeEntity(faceId, worldPoint, mesh) {
      const localPoint = mesh.worldToLocal(worldPoint.clone())
      let edgeInfo = null
      try {
        edgeInfo = this.kernel.findClosestEdge(faceId, {
          x: localPoint.x,
          y: localPoint.y,
          z: localPoint.z
        })
      } catch (error) {
        this.log(error.message)
        return null
      }
      if (!edgeInfo) {
        this.log('No edge found on the selected face.')
        return null
      }
      const preview = mesh.localToWorld(
        new THREE.Vector3(edgeInfo.pointOnEdge.x, edgeInfo.pointOnEdge.y, edgeInfo.pointOnEdge.z)
      )
      return {
        type: 'edge',
        faceId,
        edgeIndex: edgeInfo.edgeIndex,
        label: `Edge ${edgeInfo.edgeIndex + 1} (Face ${faceId + 1})`,
        preview,
        deviation: edgeInfo.distance
      }
    },
    isDuplicateSelection(candidate) {
      if (candidate.type === 'face' && this.selectionMode === 'face') {
        return false
      }
      return this.selectedEntities.some(entity => {
        if (entity.type !== candidate.type) return false
        if (entity.faceId !== candidate.faceId) return false
        return entity.type !== 'edge' || entity.edgeIndex === candidate.edgeIndex
      })
    },
    measureEntities() {
      if (this.selectedEntities.length !== 2) return
      if (this.selectionMode === 'face') {
        const [first, second] = this.selectedEntities
        if (!first.pointLocal || !second.pointLocal) {
          this.log('Face points are unavailable for distance.')
          return
        }
        this.distance = this.kernel.distanceBetweenPoints(first.pointLocal, second.pointLocal)
        this.renderer.setMeasurement([first.preview, second.preview])
        this.log(`Measured face point distance: ${this.distance.toFixed(3)} ${this.kernel.unit}.`)
        return
      }

      let result = null
      try {
        result = this.kernel.distanceBetweenEntities(this.selectedEntities[0], this.selectedEntities[1])
      } catch (error) {
        this.log(error.message)
        return
      }

      this.distance = result.distance
      const mesh = this.renderer.getModelMesh()
      const pointA = mesh.localToWorld(new THREE.Vector3(result.pointA.x, result.pointA.y, result.pointA.z))
      const pointB = mesh.localToWorld(new THREE.Vector3(result.pointB.x, result.pointB.y, result.pointB.z))
      this.renderer.setMeasurement([pointA, pointB])

      this.log(`Measured distance: ${this.distance.toFixed(3)} ${this.kernel.unit}.`)
    },
    updateSelectionPreview() {
      if (!this.renderer) return
      const points = this.selectedEntities
        .map(entity => entity.preview)
        .filter(Boolean)
      this.renderer.setSelectionPoints(points)
    },
    clearMeasurement() {
      this.selectedEntities = []
      this.distance = null
      if (this.renderer) {
        this.renderer.setSelectionPoints([])
        this.renderer.setMeasurement([])
      }
    },
    log(message) {
      this.logs.unshift(`${new Date().toLocaleTimeString()} - ${message}`)
      this.logs = this.logs.slice(0, 10)
    }
  }
}
</script>

<style scoped>
.app-shell {
  min-height: 100vh;
  background: radial-gradient(circle at top left, #f7f2ea, #efe5d6 60%, #e6dccb);
  color: #111017;
  font-family: "Space Grotesk", "Segoe UI", sans-serif;
}

.app-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 24px 32px;
  border-bottom: 1px solid rgba(17, 16, 23, 0.1);
}

.title-block h1 {
  margin: 0 0 6px;
  font-size: 28px;
  letter-spacing: -0.02em;
}

.title-block p {
  margin: 0;
  color: rgba(17, 16, 23, 0.7);
}

.toolbar {
  display: flex;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
}

.file-input {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  background: #111017;
  color: #f4f1ea;
  border-radius: 999px;
  cursor: pointer;
  font-size: 13px;
}

.file-input input {
  display: none;
}

.mode-toggle {
  display: inline-flex;
  background: rgba(17, 16, 23, 0.08);
  border-radius: 999px;
  padding: 4px;
  gap: 4px;
}

.toggle-btn {
  border: none;
  background: transparent;
  padding: 8px 14px;
  border-radius: 999px;
  font-size: 12px;
  cursor: pointer;
  color: rgba(17, 16, 23, 0.7);
  font-weight: 600;
}

.toggle-btn.active {
  background: #e26d5a;
  color: #fefaf3;
}

.reset-btn {
  border: none;
  border-radius: 999px;
  padding: 8px 14px;
  background: rgba(17, 16, 23, 0.08);
  color: #111017;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.reset-btn:hover {
  background: rgba(17, 16, 23, 0.16);
}

.canvas-btn {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 2;
  background: rgba(244, 241, 234, 0.9);
}

.app-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 20px;
  padding: 24px 32px 32px;
  min-height: calc(85vh);
  align-items: stretch;
}

.viewer-panel {
  position: relative;
  min-height: 0;
  height: 100%;
  background: #f4f1ea;
  border-radius: 24px;
  overflow: hidden;
  box-shadow: 0 20px 60px rgba(17, 16, 23, 0.12);
}

.viewer {
  position: absolute;
  inset: 0;
}

.status {
  position: absolute;
  left: 20px;
  bottom: 20px;
  background: rgba(244, 241, 234, 0.9);
  padding: 12px 16px;
  border-radius: 12px;
  font-size: 12px;
  line-height: 1.4;
}

.side-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.card {
  background: rgba(244, 241, 234, 0.9);
  padding: 16px;
  border-radius: 16px;
  box-shadow: 0 12px 30px rgba(17, 16, 23, 0.08);
}

.card h2 {
  margin: 0 0 10px;
  font-size: 16px;
}

.log {
  display: grid;
  gap: 6px;
  font-size: 12px;
  color: rgba(17, 16, 23, 0.7);
  max-height: 140px;
  overflow: auto;
}

@media (max-width: 1024px) {
  .app-main {
    grid-template-columns: 1fr;
  }

  .side-panel {
    flex-direction: row;
    flex-wrap: wrap;
  }

  .card {
    flex: 1 1 260px;
  }
}

@media (max-width: 640px) {
  .app-header {
    flex-direction: column;
    align-items: flex-start;
    gap: 16px;
  }

  .toolbar {
    width: 100%;
  }

  .viewer-panel {
    min-height: 420px;
  }
}
</style>
