import { useEffect, useState } from 'react'
import { api } from '../api'

// Live camera picture made of short snapshot requests, one after another.
// MJPEG <img> streams never end, and browsers allow only 6 open connections per server, so with
// more than ~5 cameras the extra tiles and every other API call (e.g. "Reload cameras") would wait forever.
// Each request here finishes at once, the next starts only after the previous frame arrived (no pile-up),
// it pauses while the tab is hidden, and it recovers by itself after a camera restart.
export default function LiveImage({ cameraId, alt, interval = 500 }) {
  const [src, setSrc] = useState(null)

  useEffect(() => {
    let stopped = false
    let timer
    let current = null
    const schedule = (ms) => { if (!stopped) timer = setTimeout(next, ms) }

    async function next() {
      if (document.hidden) return schedule(1000)
      try {
        const res = await fetch(`${api.snapshotUrl(cameraId)}&t=${Date.now()}`, { cache: 'no-store' })
        if (!res.ok) throw new Error(res.status) // 503 while the camera (re)connects
        const url = URL.createObjectURL(await res.blob())
        if (stopped) return URL.revokeObjectURL(url)
        if (current) URL.revokeObjectURL(current)
        current = url
        setSrc(url)
        schedule(interval)
      } catch {
        schedule(2000)
      }
    }

    next()
    return () => {
      stopped = true
      clearTimeout(timer)
      if (current) URL.revokeObjectURL(current)
    }
  }, [cameraId, interval])

  return src ? <img className="live" src={src} alt={alt} /> : <div className="live offline">Loading...</div>
}
