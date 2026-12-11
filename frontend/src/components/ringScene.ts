import {
  AmbientLight,
  DirectionalLight,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  QuadraticBezierCurve3,
  Scene,
  SphereGeometry,
  TubeGeometry,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'

/**
 * A money-mule ring in 3D: payers on the left, payees on the right, the
 * collecting account between them. A ring looks like an hourglass; a shop or a
 * payroll run is only half of one.
 *
 * Nothing runs on a timer here. The scene redraws when the caller moves it to a
 * new moment, or when the person drags it.
 */

export interface RingPayment {
  /** Milliseconds; only differences matter. */
  at: number
  sender: string
  receiver: string
  amount: number
}

export interface RingScene {
  /** 0 = before the first payment, 1 = after the last. */
  show(progress: number): void
  dispose(): void
}

// Same palette as tailwind.config.js; three cannot read CSS classes.
const PAYER = '#7dd3fc'
const PAYEE = '#c8a0f0'
const HUB = '#e0e8f0'
const FLAGGED = '#ff6b6b'

const REACH = 6
const SPREAD = 3
const TRAVEL = 0.14
const CAMERA = new Vector3(3, 3.5, 13)

export function createRingScene(
  host: HTMLElement,
  hubs: string[],
  payments: RingPayment[],
  flagged: ReadonlySet<string>,
): RingScene {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  host.append(renderer.domElement)

  const scene = new Scene()
  const camera = new PerspectiveCamera(42, 1, 0.1, 100)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableZoom = false
  controls.enablePan = false
  // Let a finger scroll the page past the canvas instead of trapping it.
  renderer.domElement.style.touchAction = 'pan-y'

  const sun = new DirectionalLight('#ffffff', 2)
  sun.position.set(4, 8, 10)
  scene.add(new AmbientLight('#ffffff', 1.2), sun)

  const sphere = new SphereGeometry(1, 24, 16)
  const hubSet = new Set(hubs)
  const payers = [...new Set(payments.filter((p) => !hubSet.has(p.sender)).map((p) => p.sender))]
  const payees = [...new Set(payments.map((p) => p.receiver))].filter(
    (id) => !hubSet.has(id) && !payers.includes(id),
  )

  const nodes = new Map<string, Mesh<SphereGeometry, MeshStandardMaterial>>()
  const restColor = new Map<string, string>()
  const place = (id: string, at: Vector3, radius: number, color: string) => {
    const node = new Mesh(sphere, new MeshStandardMaterial({ color, roughness: 0.45 }))
    node.position.copy(at)
    node.scale.setScalar(radius)
    nodes.set(id, node)
    restColor.set(id, color)
    scene.add(node)
  }
  const circle = (ids: string[], x: number, color: string) =>
    ids.forEach((id, i) => {
      const angle = (2 * Math.PI * i) / ids.length + Math.PI / 2
      place(id, new Vector3(x, SPREAD * Math.sin(angle), SPREAD * Math.cos(angle)), 0.28, color)
    })
  circle(payers, -REACH, PAYER)
  circle(payees, REACH, PAYEE)
  hubs.forEach((id, i) => place(id, new Vector3(0, (i - (hubs.length - 1) / 2) * 2.4, 0), 0.6, HUB))

  const start = Math.min(...payments.map((p) => p.at))
  const span = Math.max(...payments.map((p) => p.at)) - start || 1
  const lanes = new Group()
  scene.add(lanes)
  const trips = payments.map((payment) => {
    const from = nodes.get(payment.sender)!.position
    const to = nodes.get(payment.receiver)!.position
    const color = hubSet.has(payment.receiver) ? PAYER : PAYEE
    const bend = from.clone().lerp(to, 0.5).multiplyScalar(0.85)
    const curve = new QuadraticBezierCurve3(from, bend, to)
    const lane = new Mesh(
      new TubeGeometry(curve, 24, 0.035, 6),
      new MeshBasicMaterial({ color, transparent: true }),
    )
    const coin = new Mesh(sphere, new MeshBasicMaterial({ color: '#ffffff' }))
    coin.scale.setScalar(0.14)
    lanes.add(lane, coin)
    const leaves = ((payment.at - start) / span) * (1 - TRAVEL)
    return { payment, curve, lane, coin, leaves }
  })
  const collected = new Map(
    hubs.map((id) => [
      id,
      payments.reduce((sum, p) => sum + (p.receiver === id ? p.amount : 0), 0) || 1,
    ]),
  )

  const draw = () => renderer.render(scene, camera)

  const show = (progress: number) => {
    const held = new Map(hubs.map((id) => [id, 0]))
    for (const { payment, curve, lane, coin, leaves } of trips) {
      const along = (progress - leaves) / TRAVEL
      coin.visible = along > 0 && along < 1
      if (coin.visible) curve.getPoint(along, coin.position)
      lane.material.opacity = along >= 1 ? 0.8 : 0.15
      if (along >= 1 && held.has(payment.receiver)) {
        held.set(payment.receiver, held.get(payment.receiver)! + payment.amount)
      }
      if (along > 0 && held.has(payment.sender)) {
        held.set(payment.sender, held.get(payment.sender)! - payment.amount)
      }
    }
    for (const id of hubs) {
      const share = Math.max(0, held.get(id)!) / collected.get(id)!
      nodes.get(id)!.scale.setScalar(0.6 + 0.7 * Math.sqrt(share))
    }
    for (const [id, node] of nodes) {
      node.material.color.set(progress >= 1 && flagged.has(id) ? FLAGGED : restColor.get(id)!)
    }
    // A slow turn as the replay plays, so the depth reads from across a room.
    scene.rotation.y = 0.5 * (1 - progress)
    draw()
  }

  const fit = () => {
    const { clientWidth: width, clientHeight: height } = host
    if (!width || !height) return
    renderer.setSize(width, height)
    camera.aspect = width / height
    // Pull back on narrow screens so both ends stay in view.
    camera.position.copy(CAMERA).multiplyScalar(Math.max(1, 1.6 / camera.aspect))
    camera.updateProjectionMatrix()
    controls.update()
    draw()
  }
  const resized = new ResizeObserver(fit)
  resized.observe(host)
  controls.addEventListener('change', draw)
  fit()

  return {
    show,
    dispose() {
      resized.disconnect()
      controls.dispose()
      scene.traverse((object) => {
        if (object instanceof Mesh) {
          object.geometry.dispose()
          object.material.dispose()
        }
      })
      renderer.dispose()
      // Free the GPU context now: browsers cap how many a page may hold.
      renderer.forceContextLoss()
      renderer.domElement.remove()
    },
  }
}
