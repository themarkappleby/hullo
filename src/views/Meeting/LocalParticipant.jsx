import { useRef, useMemo, useEffect } from 'react'
import { Capsule } from 'three/examples/jsm/math/Capsule.js'
import { Euler, Vector3 } from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import useKeyboard from './useKeyboard'
import { PointerLockControls } from '@react-three/drei'
import { ROOM_SPAWN } from './Stage'

const HEIGHT = 0.75;
const RADIUS = 0.35;
const SPAWN_X = ROOM_SPAWN.x;
const SPAWN_Y = ROOM_SPAWN.y;
const SPAWN_Z = ROOM_SPAWN.z;
const SPAWN_YAW = ROOM_SPAWN.yaw;
const GRAVITY = 30;
const FRAME_STEPS = 5;
const MOVE_EMIT_INTERVAL_MS = 33; // ~30 Hz max for network & React updates
const POSITION_EPSILON = 0.002;
const ROTATION_EPSILON = 0.002;
const DRAG_LOOK_SENSITIVITY = 0.003;
const MAX_PITCH = Math.PI / 2 - 0.05;

export default function LocalParticipant({
  octree,
  cursorLocked,
  controlsRef,
  onMove,
  onCameraUpdate,
  onLock,
  onUnlock,
}) {
  const { camera, gl } = useThree()
  const playerOnFloor = useRef(true)
  const controlsEl = useRef(null)
  const playerVelocity = useMemo(() => new Vector3(), [])
  const playerDirection = useMemo(() => new Vector3(), [])
  const dragEuler = useMemo(() => new Euler(0, 0, 0, 'YXZ'), [])
  const isDraggingRef = useRef(false)
  const lastPointerRef = useRef({ x: 0, y: 0 })
  const lastEmitTime = useRef(0)
  const lastEmitted = useRef(null)
  const capsule = useMemo(
    () => new Capsule(new Vector3(SPAWN_X, SPAWN_Y, SPAWN_Z), new Vector3(SPAWN_X, SPAWN_Y + HEIGHT, SPAWN_Z), RADIUS),
    []
  )

  const keyboardRef = useKeyboard()

  // Set initial camera orientation facing the room & TV on mount
  useEffect(() => {
    camera.position.set(SPAWN_X, SPAWN_Y + HEIGHT, SPAWN_Z)
    camera.rotation.order = 'YXZ'
    camera.rotation.set(0, SPAWN_YAW, 0)
  }, [camera])

  // Expose PointerLockControls instance to parent (Meeting/HUD) for direct user-gesture locking
  useEffect(() => {
    if (controlsRef) {
      controlsRef.current = controlsEl.current
    }
    return () => {
      if (controlsRef) controlsRef.current = null
    }
  }, [controlsRef])

  // Fallback click-and-drag camera look when pointer lock isn't active (e.g., Steam Deck Gamescope / trackpad)
  useEffect(() => {
    const domElement = gl.domElement
    const onPointerDown = (e) => {
      if (document.pointerLockElement) return
      if (e.button !== 0) return
      isDraggingRef.current = true
      lastPointerRef.current = { x: e.clientX, y: e.clientY }
    }
    const onPointerMove = (e) => {
      if (document.pointerLockElement || !isDraggingRef.current) return
      const dx = e.clientX - lastPointerRef.current.x
      const dy = e.clientY - lastPointerRef.current.y
      lastPointerRef.current = { x: e.clientX, y: e.clientY }

      dragEuler.setFromQuaternion(camera.quaternion)
      dragEuler.y -= dx * DRAG_LOOK_SENSITIVITY
      dragEuler.x -= dy * DRAG_LOOK_SENSITIVITY
      dragEuler.x = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, dragEuler.x))
      camera.quaternion.setFromEuler(dragEuler)
    }
    const onPointerUp = () => {
      isDraggingRef.current = false
    }

    domElement.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('blur', onPointerUp)
    return () => {
      domElement.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('blur', onPointerUp)
    }
  }, [camera, gl, dragEuler])

  function getForwardVector(cam, dir) {
    cam.getWorldDirection(dir)
    dir.y = 0
    dir.normalize()
    return dir
  }

  function getSideVector(cam, dir) {
    cam.getWorldDirection(dir)
    dir.y = 0
    dir.normalize()
    dir.cross(cam.up)
    return dir
  }

  function controls(cam, delta, vel, onFloor, dir) {
    const speedDelta = delta * (onFloor ? 25 : 8)
    const keyboard = keyboardRef.current
    if (cursorLocked) {
      if (keyboard['KeyW'] || keyboard['ArrowUp']) {
        vel.add(getForwardVector(cam, dir).multiplyScalar(speedDelta));
      }
      if (keyboard['KeyA'] || keyboard['ArrowLeft']) {
        vel.add(getSideVector(cam, dir).multiplyScalar(-speedDelta));
      }
      if (keyboard['KeyS'] || keyboard['ArrowDown']) {
        vel.add(getForwardVector(cam, dir).multiplyScalar(-speedDelta));
      }
      if (keyboard['KeyD'] || keyboard['ArrowRight']) {
        vel.add(getSideVector(cam, dir).multiplyScalar(speedDelta));
      }
    }
  }

  function updatePlayer(cam, delta, oct, cap, vel, onFloor) {
    let damping = Math.exp(-10 * delta) - 1
    if (!onFloor) {
      vel.y -= GRAVITY * delta
      damping *= 0.1 // small air resistance
    }
    vel.addScaledVector(vel, damping)
    const deltaPosition = vel.clone().multiplyScalar(delta)
    cap.translate(deltaPosition)
    onFloor = playerCollisions(cap, oct, vel)
    cam.position.copy(cap.end)
    return onFloor
  }

  function playerCollisions(cap, oct, vel) {
    const result = oct.capsuleIntersect(cap)
    let onFloor = false
    if (result) {
      onFloor = result.normal.y > 0
      if (!onFloor) {
        vel.addScaledVector(result.normal, -result.normal.dot(vel))
      } else if (vel.y < 0) {
        vel.y = 0
      }
      cap.translate(result.normal.multiplyScalar(result.depth))
    }
    return onFloor
  }

  function teleportPlayerIfOob(cam, cap, vel) {
    if (cap.start.y <= -3 || cam.position.y <= -3) {
      vel.set(0, 0, 0)
      cap.start.set(SPAWN_X, SPAWN_Y, SPAWN_Z)
      cap.end.set(SPAWN_X, SPAWN_Y + HEIGHT, SPAWN_Z)
      cam.position.copy(cap.end)
      cam.rotation.order = 'YXZ'
      cam.rotation.set(0, SPAWN_YAW, 0)
    }
  }

  useFrame(({ camera: activeCam }, delta) => {
    controls(activeCam, delta, playerVelocity, playerOnFloor.current, playerDirection)
    const deltaSteps = Math.min(0.05, delta) / FRAME_STEPS
    for (let i = 0; i < FRAME_STEPS; i++) {
      playerOnFloor.current = updatePlayer(activeCam, deltaSteps, octree, capsule, playerVelocity, playerOnFloor.current)
    }
    teleportPlayerIfOob(activeCam, capsule, playerVelocity)

    onCameraUpdate?.(activeCam)

    const now = performance.now()
    if (now - lastEmitTime.current >= MOVE_EMIT_INTERVAL_MS) {
      const px = activeCam.position.x
      const py = activeCam.position.y
      const pz = activeCam.position.z
      const rx = activeCam.rotation.x
      const ry = activeCam.rotation.y
      const rz = activeCam.rotation.z
      const prev = lastEmitted.current
      const changed =
        !prev ||
        Math.abs(px - prev[0]) > POSITION_EPSILON ||
        Math.abs(py - prev[1]) > POSITION_EPSILON ||
        Math.abs(pz - prev[2]) > POSITION_EPSILON ||
        Math.abs(rx - prev[3]) > ROTATION_EPSILON ||
        Math.abs(ry - prev[4]) > ROTATION_EPSILON ||
        Math.abs(rz - prev[5]) > ROTATION_EPSILON

      if (changed) {
        lastEmitTime.current = now
        lastEmitted.current = [px, py, pz, rx, ry, rz]
        onMove({
          position: [px, py, pz],
          rotation: [rx, ry, rz],
        })
      }
    }
  })

  return (
    <PointerLockControls ref={controlsEl} onLock={onLock} onUnlock={onUnlock} selector="[data-pointer-lock-manual]" />
  )
}
