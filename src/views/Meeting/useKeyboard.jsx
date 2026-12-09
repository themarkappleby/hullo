import { useEffect, useRef } from 'react'

export default function useKeyboard() {
  const keyMap = useRef({})

  useEffect(() => {
    const onDocumentKey = (e) => {
      keyMap.current[e.code] = e.type === 'keydown'
    }
    const clearKeys = () => {
      keyMap.current = {}
    }
    const onVisibilityChange = () => {
      if (document.hidden) clearKeys()
    }

    document.addEventListener('keydown', onDocumentKey)
    document.addEventListener('keyup', onDocumentKey)
    window.addEventListener('blur', clearKeys)
    document.addEventListener('visibilitychange', onVisibilityChange)

    return () => {
      document.removeEventListener('keydown', onDocumentKey)
      document.removeEventListener('keyup', onDocumentKey)
      window.removeEventListener('blur', clearKeys)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])

  return keyMap
}
