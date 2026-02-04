import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls'

export function createRenderer(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(window.devicePixelRatio || 1)
  renderer.setClearColor(0xf4f1ea, 1)
  container.appendChild(renderer.domElement)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0xf4f1ea)

  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 2000)
  camera.position.set(120, 120, 120)

  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.1

  const keyLight = new THREE.DirectionalLight(0xffffff, 0.8)
  keyLight.position.set(120, 160, 120)
  scene.add(keyLight)

  const fillLight = new THREE.AmbientLight(0xffffff, 0.4)
  scene.add(fillLight)

  const grid = new THREE.GridHelper(200, 20, 0xc8c2b7, 0xe0d8cc)
  grid.position.y = -25
  scene.add(grid)

  let modelMesh = null
  let selectionGroup = null
  let measurementGroup = null

  function setModel(geometry) {
    if (modelMesh) scene.remove(modelMesh)

    const material = new THREE.MeshStandardMaterial({
      color: 0xe26d5a,
      roughness: 0.35,
      metalness: 0.1
    })

    modelMesh = new THREE.Mesh(geometry, material)
    scene.add(modelMesh)
  }

  function fitToModel() {
    if (!modelMesh) return

    const box = new THREE.Box3().setFromObject(modelMesh)
    if (box.isEmpty()) return

    const size = new THREE.Vector3()
    const center = new THREE.Vector3()
    box.getSize(size)
    box.getCenter(center)

    const maxDim = Math.max(size.x, size.y, size.z)
    const fov = (camera.fov * Math.PI) / 180
    const distance = maxDim / (2 * Math.tan(fov / 2))
    const offset = distance * 1.2

    controls.target.copy(center)
    camera.position.copy(center.clone().add(new THREE.Vector3(offset, offset, offset)))
    camera.near = Math.max(0.1, distance / 100)
    camera.far = distance * 100
    camera.updateProjectionMatrix()
    controls.update()
  }

  function buildMarkerGroup(points, color) {
    const group = new THREE.Group()
    const markerGeometry = new THREE.SphereGeometry(1.6, 16, 16)
    const markerMaterial = new THREE.MeshStandardMaterial({
      color,
      depthTest: false,
      depthWrite: false
    })

    points.forEach(point => {
      const marker = new THREE.Mesh(markerGeometry, markerMaterial)
      marker.position.copy(point)
      group.add(marker)
    })

    return group
  }

  function setSelectionPoints(points) {
    if (selectionGroup) scene.remove(selectionGroup)

    if (!points || points.length === 0) {
      selectionGroup = null
      return
    }

    selectionGroup = buildMarkerGroup(points, 0x111017)
    scene.add(selectionGroup)
  }

  function setMeasurement(points) {
    if (measurementGroup) scene.remove(measurementGroup)

    if (!points || points.length === 0) {
      measurementGroup = null
      return
    }

    const group = buildMarkerGroup(points, 0x2b59c3)

    if (points.length === 2) {
      const lineGeometry = new THREE.BufferGeometry().setFromPoints(points)
      const lineMaterial = new THREE.LineBasicMaterial({ color: 0x2b59c3, depthTest: false })
      const line = new THREE.Line(lineGeometry, lineMaterial)
      group.add(line)
    }

    measurementGroup = group
    scene.add(measurementGroup)
  }

  function resize() {
    const { clientWidth, clientHeight } = container
    camera.aspect = clientWidth / clientHeight
    camera.updateProjectionMatrix()
    renderer.setSize(clientWidth, clientHeight)
  }

  function render() {
    controls.update()
    renderer.render(scene, camera)
  }

  return {
    renderer,
    scene,
    camera,
    controls,
    resize,
    render,
    setModel,
    fitToModel,
    setSelectionPoints,
    setMeasurement,
    getModelMesh: () => modelMesh
  }
}
