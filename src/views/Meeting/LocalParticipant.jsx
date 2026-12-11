import { useRef, useMemo, useEffect, useCallback } from 'react'
import { Capsule } from 'three/examples/jsm/math/Capsule.js'
import { Euler, Raycaster, Vector2, Vector3 } from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import useKeyboard from './useKeyboard'
import { PointerLockControls } from '@react-three/drei'
import FloorReticle from './FloorReticle'

const HEIGHT = 1.30; // Standing eye height = RADIUS (0.35) + HEIGHT (1.30) = 1.65m
const RADIUS = 0.35;
const SPAWN_X = -0.75;
const SPAWN_Y = 0.35; // Rests flush on y=0 floor for a seamless transition from LandingAvatarScene
const SPAWN_Z = -0.5;
const GRAVITY = 30;
const FRAME_STEPS = 5;
const MOVE_EMIT_INTERVAL_MS = 33; // ~30 Hz max for network & React updates
const POSITION_EPSILON = 0.002;
const ROTATION_EPSILON = 0.002;
const DRAG_LOOK_SENSITIVITY = 0.0032;
const WASD_LOOK_SENSITIVITY = 0.002;
const DRAG_THRESHOLD_PX = 5;
const MAX_PITCH = Math.PI / 2 - 0.08;
const MAX_GLIDE_SPEED = 3.5;
const MIN_GLIDE_SPEED = 0.85;
const ARRIVAL_RADIUS = 0.08;

export default function LocalParticipant({
  octree,
  navigationMode = 'click',
  cursorLocked,
  controlsRef,
  onMove,
  onCameraUpdate,
  onLock,
  onUnlock,
  onRequestLock,
  onClickModeInteract,
}) {
  const { camera, gl } = useThree()
  const playerOnFloor = useRef(true)
  const controlsEl = useRef(null)
  const playerVelocity = useMemo(() => new Vector3(), [])
  const playerDirection = useMemo(() => new Vector3(), [])
  const deltaPosition = useMemo(() => new Vector3(), [])
  const dragEuler = useMemo(() => new Euler(0, 0, 0, 'YXZ'), [])
  const raycaster = useMemo(() => new Raycaster(), [])
  const ndcVec = useMemo(() => new Vector2(), [])
  const hitNormal = useMemo(() => new Vector3(), [])
  const testCapsule = useMemo(() => new Capsule(new Vector3(), new Vector3(), RADIUS), [])

  const isDraggingRef = useRef(false)
  const dragMovedRef = useRef(0)
  const lastPointerRef = useRef({ x: 0, y: 0 })
  const lastFreeLookRef = useRef(null)
  const pointerPosRef = useRef({ x: 0, y: 0, inside: false })
  const hoverDirtyRef = useRef(false)
  const lastCursorRef = useRef('')
  const lastEmitTime = useRef(0)
  const lastEmitted = useRef(null)
  const clockRef = useRef(0)

  const hoverRef = useRef({ active: false, x: 0, y: 0, z: 0 })
  const destinationRef = useRef({ active: false, x: 0, y: 0, z: 0, startedAt: 0 })
  const moveTargetRef = useRef(null)

  const capsule = useMemo(
    () => new Capsule(new Vector3(SPAWN_X, SPAWN_Y, SPAWN_Z), new Vector3(SPAWN_X, SPAWN_Y + HEIGHT, SPAWN_Z), RADIUS),
    []
  )

  const keyboardRef = useKeyboard()

  // Expose PointerLockControls instance to parent (Meeting/HUD) when in WASD mode
  // and sync its internal isLocked flag if requestPointerLock() resolved before mount.
  useEffect(() => {
    if (controlsRef) {
      controlsRef.current = navigationMode === 'wasd' ? controlsEl.current : null
    }
    if (navigationMode === 'wasd' && controlsEl.current) {
      controlsEl.current.isLocked = document.pointerLockElement === gl.domElement
    }
    return () => {
      if (controlsRef) controlsRef.current = null
    }
  }, [controlsRef, navigationMode, gl])

  // Clean up mode-specific state when switching between Point & Click and WASD
  useEffect(() => {
    isDraggingRef.current = false
    dragMovedRef.current = 0
    lastFreeLookRef.current = null
    moveTargetRef.current = null
    destinationRef.current.active = false
    hoverRef.current.active = false
    playerVelocity.set(0, 0, 0)

    if (navigationMode === 'click') {
      if (document.pointerLockElement && document.exitPointerLock) {
        try {
          document.exitPointerLock()
        } catch (_) {}
      }
      gl.domElement.style.cursor = 'grab'
    } else {
      gl.domElement.style.cursor = ''
    }

    return () => {
      gl.domElement.style.cursor = ''
    }
  }, [navigationMode, gl, playerVelocity])

  // Raycast against the room octree to find a valid, unobstructed walkable floor position
  const pickFloorTarget = useCallback((clientX, clientY) => {
    if (!octree) return null
    const rect = gl.domElement.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null

    ndcVec.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    )
    raycaster.setFromCamera(ndcVec, camera)
    const hit = octree.rayIntersect(raycaster.ray)
    if (!hit) return null

    hit.triangle.getNormal(hitNormal)
    // Accept reconstructed floor triangles (which can have slightly tilted normals on carpet bumps)
    const isNearGroundPlane = hit.position.y >= -0.18 && hit.position.y <= 0.24
    const floorT = raycaster.ray.direction.y < -0.02 ? -raycaster.ray.origin.y / raycaster.ray.direction.y : Infinity
    const matchesFloorDepth = Math.abs(hit.distance - floorT) < 0.45
    if (!isNearGroundPlane) return null
    if (hitNormal.y < 0.35 && !matchesFloorDepth) return null
    if (hit.distance < 0.35 || hit.distance > 14) return null

    // Validate standing capsule clearance (and gently nudge away from nearby walls/furniture)
    const floorY = Math.max(0, Math.min(0.06, hit.position.y))
    const baseY = floorY + RADIUS + 0.03
    testCapsule.start.set(hit.position.x, baseY, hit.position.z)
    testCapsule.end.set(hit.position.x, baseY + HEIGHT, hit.position.z)

    for (let iter = 0; iter < 3; iter++) {
      const col = octree.capsuleIntersect(testCapsule)
      if (!col) break
      if (col.normal.y < 0.5) {
        testCapsule.start.x += col.normal.x * col.depth
        testCapsule.start.z += col.normal.z * col.depth
        testCapsule.end.x += col.normal.x * col.depth
        testCapsule.end.z += col.normal.z * col.depth
      }
    }

    // Reject spots deeply wedged inside solid obstacles
    const pushedDist = Math.hypot(
      testCapsule.start.x - hit.position.x,
      testCapsule.start.z - hit.position.z
    )
    if (pushedDist > 0.60) return null

    return {
      x: testCapsule.start.x,
      y: floorY,
      z: testCapsule.start.z,
    }
  }, [octree, gl, camera, ndcVec, raycaster, hitNormal, testCapsule])

  // Pointer interactions:
  // - In 'click' mode: hover updates 3D floor ring, click glides to floor target, drag rotates camera.
  // - In 'wasd' mode: drag-look fallback when pointer lock is unavailable (e.g., Steam Deck Gamescope).
  useEffect(() => {
    const domElement = gl.domElement

    const setCursor = (next) => {
      if (lastCursorRef.current !== next) {
        lastCursorRef.current = next
        domElement.style.cursor = next
      }
    }

    const onPointerDown = (e) => {
      if (document.pointerLockElement) return
      if (e.button !== 0) return
      if (navigationMode === 'wasd') {
        // Clicking the canvas in WASD mode engages/upgrades to Pointer Lock & active cursor-look
        onRequestLock?.()
        return
      }
      pointerPosRef.current.inside = true
      pointerPosRef.current.x = e.clientX
      pointerPosRef.current.y = e.clientY
      isDraggingRef.current = true
      dragMovedRef.current = 0
      lastPointerRef.current = { x: e.clientX, y: e.clientY }
    }

    const onPointerMove = (e) => {
      if (document.pointerLockElement) {
        lastFreeLookRef.current = null
        return
      }
      pointerPosRef.current.x = e.clientX
      pointerPosRef.current.y = e.clientY

      // Active unlocked WASD fallback (e.g., when Pointer Lock is declined by browser/OS):
      // simply moving the cursor over the canvas rotates the camera like normal WASD mode.
      if (navigationMode === 'wasd') {
        if (!cursorLocked || e.target !== domElement) {
          lastFreeLookRef.current = null
          return
        }
        const prev = lastFreeLookRef.current
        lastFreeLookRef.current = { x: e.clientX, y: e.clientY }
        if (!prev) return
        const dx = e.clientX - prev.x
        const dy = e.clientY - prev.y
        if (dx === 0 && dy === 0) return
        dragEuler.setFromQuaternion(camera.quaternion)
        dragEuler.y -= dx * WASD_LOOK_SENSITIVITY
        dragEuler.x -= dy * WASD_LOOK_SENSITIVITY
        dragEuler.x = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, dragEuler.x))
        camera.quaternion.setFromEuler(dragEuler)
        return
      }

      if (!isDraggingRef.current) {
        if (navigationMode === 'click') {
          // Track inside state directly from pointermove so cursors already over the canvas
          // when entering the meeting don't miss pointerenter and lose the floor ring
          const overCanvas = e.target === domElement
          pointerPosRef.current.inside = overCanvas
          if (overCanvas) {
            hoverDirtyRef.current = true
          } else {
            hoverRef.current.active = false
            hoverDirtyRef.current = false
          }
        }
        return
      }

      const dx = e.clientX - lastPointerRef.current.x
      const dy = e.clientY - lastPointerRef.current.y
      lastPointerRef.current = { x: e.clientX, y: e.clientY }
      dragMovedRef.current += Math.hypot(dx, dy)

      if (navigationMode === 'click') {
        if (dragMovedRef.current < DRAG_THRESHOLD_PX) return
        hoverRef.current.active = false
        hoverDirtyRef.current = false
        setCursor('grabbing')
        onClickModeInteract?.()
        // Grab-and-drag convention: dragging right pulls the scene right (panning view left)
        dragEuler.setFromQuaternion(camera.quaternion)
        dragEuler.y += dx * DRAG_LOOK_SENSITIVITY
        dragEuler.x += dy * DRAG_LOOK_SENSITIVITY
        dragEuler.x = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, dragEuler.x))
        camera.quaternion.setFromEuler(dragEuler)
      }
    }

    const onPointerUp = (e) => {
      if (!isDraggingRef.current) return
      const wasClick = dragMovedRef.current < DRAG_THRESHOLD_PX
      isDraggingRef.current = false
      dragMovedRef.current = 0

      if (navigationMode === 'click') {
        if (wasClick && e && typeof e.clientX === 'number') {
          const target = pickFloorTarget(e.clientX, e.clientY)
          if (target) {
            moveTargetRef.current = {
              x: target.x,
              y: target.y,
              z: target.z,
              lastDist: Infinity,
              stuckTime: 0,
            }
            destinationRef.current = {
              active: true,
              x: target.x,
              y: target.y,
              z: target.z,
              startedAt: clockRef.current,
            }
            onClickModeInteract?.()
          }
        }
        const overCanvas = e?.target === domElement
        if (overCanvas) {
          pointerPosRef.current.inside = true
          pointerPosRef.current.x = e.clientX
          pointerPosRef.current.y = e.clientY
        }
        if (pointerPosRef.current.inside) {
          hoverDirtyRef.current = true
        } else {
          hoverRef.current.active = false
          setCursor('grab')
        }
      }
    }

    const onPointerEnter = (e) => {
      pointerPosRef.current.inside = true
      pointerPosRef.current.x = e.clientX
      pointerPosRef.current.y = e.clientY
      if (!isDraggingRef.current && navigationMode === 'click') {
        hoverDirtyRef.current = true
      }
    }

    const onPointerLeave = () => {
      pointerPosRef.current.inside = false
      hoverDirtyRef.current = false
      lastFreeLookRef.current = null
      if (!isDraggingRef.current) {
        hoverRef.current.active = false
      }
    }

    domElement.addEventListener('pointerdown', onPointerDown)
    domElement.addEventListener('pointerenter', onPointerEnter)
    domElement.addEventListener('pointerleave', onPointerLeave)
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('blur', onPointerUp)
    return () => {
      domElement.removeEventListener('pointerdown', onPointerDown)
      domElement.removeEventListener('pointerenter', onPointerEnter)
      domElement.removeEventListener('pointerleave', onPointerLeave)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('blur', onPointerUp)
    }
  }, [camera, gl, dragEuler, navigationMode, cursorLocked, pickFloorTarget, onRequestLock, onClickModeInteract])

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

  function applyWasdControls(cam, delta, vel, onFloor, dir) {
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

  function applyClickGlide(delta, cap, vel) {
    const target = moveTargetRef.current
    if (!target) return

    const dx = target.x - cap.start.x
    const dz = target.z - cap.start.z
    const dist = Math.hypot(dx, dz)

    if (dist <= ARRIVAL_RADIUS) {
      moveTargetRef.current = null
      destinationRef.current.active = false
      vel.x *= 0.25
      vel.z *= 0.25
      return
    }

    // Stop gracefully if blocked by an obstacle along the path
    if (dist >= target.lastDist - 0.002) {
      target.stuckTime += delta
      if (target.stuckTime > 0.35) {
        moveTargetRef.current = null
        destinationRef.current.active = false
        vel.x = 0
        vel.z = 0
        return
      }
    } else {
      target.stuckTime = 0
      target.lastDist = dist
    }

    const desiredSpeed = Math.min(MAX_GLIDE_SPEED, Math.max(MIN_GLIDE_SPEED, dist * 4.2))
    const desiredVx = (dx / dist) * desiredSpeed
    const desiredVz = (dz / dist) * desiredSpeed
    const blend = 1 - Math.exp(-14 * delta)
    vel.x += (desiredVx - vel.x) * blend
    vel.z += (desiredVz - vel.z) * blend
  }

  function updatePlayer(cam, delta, oct, cap, vel, onFloor, isGliding) {
    if (!isGliding) {
      let damping = Math.exp(-10 * delta) - 1
      if (!onFloor) {
        vel.y -= GRAVITY * delta
        damping *= 0.1 // small air resistance
      }
      vel.addScaledVector(vel, damping)
    } else if (!onFloor) {
      vel.y -= GRAVITY * delta
    }
    deltaPosition.copy(vel).multiplyScalar(delta)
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
      moveTargetRef.current = null
      destinationRef.current.active = false
      cap.start.set(SPAWN_X, SPAWN_Y, SPAWN_Z)
      cap.end.set(SPAWN_X, SPAWN_Y + HEIGHT, SPAWN_Z)
      cam.position.copy(cap.end)
      cam.rotation.set(0, 0, 0)
    }
  }

  useFrame(({ camera: activeCam, clock }, delta) => {
    clockRef.current = clock.elapsedTime
    const clampedDelta = Math.min(0.05, delta)

    if (navigationMode === 'wasd') {
      applyWasdControls(activeCam, clampedDelta, playerVelocity, playerOnFloor.current, playerDirection)
    } else {
      applyClickGlide(clampedDelta, capsule, playerVelocity)
    }

    const isGliding = navigationMode === 'click' && Boolean(moveTargetRef.current)
    const deltaSteps = clampedDelta / FRAME_STEPS
    for (let i = 0; i < FRAME_STEPS; i++) {
      playerOnFloor.current = updatePlayer(
        activeCam,
        deltaSteps,
        octree,
        capsule,
        playerVelocity,
        playerOnFloor.current,
        isGliding
      )
    }
    teleportPlayerIfOob(activeCam, capsule, playerVelocity)

    // Run Point & Click floor raycast at most once per animation frame (not on every raw pointermove)
    if (
      navigationMode === 'click' &&
      pointerPosRef.current.inside &&
      !isDraggingRef.current &&
      (hoverDirtyRef.current || isGliding)
    ) {
      hoverDirtyRef.current = false
      const target = pickFloorTarget(pointerPosRef.current.x, pointerPosRef.current.y)
      if (target) {
        hoverRef.current.active = true
        hoverRef.current.x = target.x
        hoverRef.current.y = target.y
        hoverRef.current.z = target.z
        if (lastCursorRef.current !== 'pointer') {
          lastCursorRef.current = 'pointer'
          gl.domElement.style.cursor = 'pointer'
        }
      } else {
        hoverRef.current.active = false
        if (lastCursorRef.current !== 'grab') {
          lastCursorRef.current = 'grab'
          gl.domElement.style.cursor = 'grab'
        }
      }
    }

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
    <>
      {navigationMode === 'wasd' && (
        <PointerLockControls
          ref={controlsEl}
          domElement={gl.domElement}
          onLock={onLock}
          onUnlock={onUnlock}
          selector="[data-pointer-lock-manual]"
        />
      )}
      <FloorReticle
        hoverRef={hoverRef}
        destinationRef={destinationRef}
        visible={navigationMode === 'click'}
      />
    </>
  )
}
