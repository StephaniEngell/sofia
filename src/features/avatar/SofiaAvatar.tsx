import { Canvas, useFrame, useLoader } from '@react-three/fiber'
import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { MathUtils, Mesh, MeshBasicMaterial, OrthographicCamera } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { useStore } from '../../store'

const MODEL_URL = '/sofia-avatar-frontal.glb'
const PORTRAIT_URL = '/sofia-portrait.webp'
const BLINK_SECONDS = 0.22
const FIRST_BLINK_SECONDS = 1.8
const MIN_BLINK_INTERVAL = 3.2
const MAX_BLINK_INTERVAL = 5.8

class AvatarBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? null : this.props.children }
}

function AvatarMesh({ ready }: { ready: (value: boolean) => void }) {
  const { scene } = useLoader(GLTFLoader, MODEL_URL)
  const rig = useMemo(() => {
    const model = scene.clone(true)
    const face = model.children.find((object) => object instanceof Mesh && object.morphTargetDictionary?.blink !== undefined)
    if (!(face instanceof Mesh) || !face.morphTargetInfluences || face.morphTargetDictionary?.mouthOpen === undefined) {
      throw new Error('O modelo da Sofia está sem controles faciais.')
    }
    if (!(face.material instanceof MeshBasicMaterial) || !face.material.map) {
      throw new Error('A textura original da Sofia não foi carregada.')
    }
    model.traverse((object) => {
      if (object instanceof Mesh) object.renderOrder = object === face ? 2 : 1
    })
    return { model, weights: face.morphTargetInfluences, channels: face.morphTargetDictionary }
  }, [scene])
  const blinkAt = useRef(FIRST_BLINK_SECONDS)
  const start = useRef<number | null>(null)

  useEffect(() => {
    ready(true)
    return () => ready(false)
  }, [ready])

  useFrame(({ clock, camera, size }, delta) => {
    start.current ??= clock.elapsedTime
    const time = clock.elapsedTime - start.current
    if (camera instanceof OrthographicCamera) {
      const aspect = size.width / size.height
      if (camera.right !== aspect || camera.top !== 1) {
        camera.left = -aspect
        camera.right = aspect
        camera.top = 1
        camera.bottom = -1
        camera.updateProjectionMatrix()
      }
    }

    if (time > blinkAt.current + BLINK_SECONDS) {
      blinkAt.current = time + MathUtils.randFloat(MIN_BLINK_INTERVAL, MAX_BLINK_INTERVAL)
    }
    const blinkProgress = MathUtils.clamp((time - blinkAt.current) / BLINK_SECONDS, 0, 1)
    rig.weights[rig.channels.blink] = Math.sin(Math.PI * blinkProgress) ** 1.6

    const { phase, level } = useStore.getState()
    const mouth = phase === 'speaking' ? MathUtils.clamp(level * 1.65, 0, 1) : 0
    rig.weights[rig.channels.mouthOpen] = MathUtils.damp(rig.weights[rig.channels.mouthOpen], mouth, 24, delta)
  })

  return <primitive object={rig.model} scale={1.03} />
}

export function SofiaAvatar() {
  const [loaded, setLoaded] = useState(false)
  return (
    <div className="dashboard-avatar" data-ready={loaded}>
      <img className="dashboard-core-image" src={PORTRAIT_URL} alt="" />
      <div className="dashboard-avatar-surface">
        <AvatarBoundary>
          <Canvas flat orthographic dpr={[1, 1.5]}
            gl={{ alpha: true, antialias: true }} camera={{ position: [0, 0, 4], near: 0.1, far: 10 }}
            fallback={null}>
            <Suspense fallback={null}><AvatarMesh ready={setLoaded} /></Suspense>
          </Canvas>
        </AvatarBoundary>
      </div>
    </div>
  )
}
