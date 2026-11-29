import { useEffect, useState } from 'react'
import { api } from '../api'
import EventCard from './EventCard.jsx'

const PAGE = 24

export default function EventsPage({ liveEvents }) {
  const [filters, setFilters] = useState({ camera: '', label: '', unacknowledged: false })
  const [data, setData] = useState({ total: 0, items: [] })
  const [offset, setOffset] = useState(0)
  const [cameras, setCameras] = useState([])
  const [selected, setSelected] = useState(() => new Set()) // event ids
  const [allMatching, setAllMatching] = useState(false) // every event matching the filters, not just this page
  const [deleting, setDeleting] = useState(false)
  const [message, setMessage] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => { api.cameras().then(setCameras).catch(() => {}) }, [])

  useEffect(() => {
    const params = { limit: PAGE, offset }
    if (filters.camera) params.camera = filters.camera
    if (filters.label) params.label = filters.label
    if (filters.unacknowledged) params.unacknowledged = true
    api.events(params).then(setData).catch(() => {})
  }, [filters, offset, liveEvents.length, reloadKey])

  const clearSelection = () => { setSelected(new Set()); setAllMatching(false) }
  const set = (k, v) => { setOffset(0); clearSelection(); setFilters((f) => ({ ...f, [k]: v })) }

  const pageIds = data.items.map((e) => e.id)
  const pageAllSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id))
  const count = allMatching ? data.total : selected.size

  const toggle = (id) => {
    setAllMatching(false)
    setSelected((s) => {
      const n = new Set(allMatching ? pageIds : s) // leaving "all matching": keep this page selected
      n.has(id) ? n.delete(id) : n.add(id)
      return n
    })
  }
  const togglePage = () => {
    setAllMatching(false)
    setSelected((s) => {
      const n = new Set(s)
      pageIds.forEach((id) => (pageAllSelected ? n.delete(id) : n.add(id)))
      return n
    })
  }

  const remove = async () => {
    const what = count === 1 ? '1 event' : `${count} events`
    if (!window.confirm(`Delete ${what} and their snapshot images?\n\nThis cannot be undone.`)) return
    setDeleting(true)
    setMessage(null)
    try {
      const body = allMatching
        ? { all_matching: true, camera: filters.camera || null, label: filters.label || null, unacknowledged: filters.unacknowledged }
        : { ids: [...selected] }
      const res = await api.deleteEvents(body)
      setMessage({ error: false, text: `Deleted ${res.deleted} event${res.deleted === 1 ? '' : 's'}.` })
      clearSelection()
      setOffset(0)
      setReloadKey((k) => k + 1)
    } catch (err) {
      setMessage({ error: true, text: err.message })
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div>
      <div className="toolbar">
        <h2>Events <span className="muted">({data.total})</span></h2>
        <select value={filters.camera} onChange={(e) => set('camera', e.target.value)}>
          <option value="">All cameras</option>
          {cameras.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={filters.label} onChange={(e) => set('label', e.target.value)}>
          <option value="">All objects</option>
          {['person', 'car', 'truck', 'bus', 'motorcycle', 'bicycle'].map((l) => <option key={l}>{l}</option>)}
        </select>
        <label className="check">
          <input type="checkbox" checked={filters.unacknowledged} onChange={(e) => set('unacknowledged', e.target.checked)} />
          Open only
        </label>
      </div>

      {data.items.length > 0 && (
        <div className="select-bar">
          <label className="check">
            <input type="checkbox" checked={pageAllSelected} onChange={togglePage} />
            Select all on this page
          </label>
          {count > 0 && <span className="muted">{count} selected</span>}
          {pageAllSelected && !allMatching && data.total > pageIds.length && (
            <button className="link" onClick={() => setAllMatching(true)}>Select all {data.total} matching events</button>
          )}
          {count > 0 && <button className="link" onClick={clearSelection}>Clear selection</button>}
          <button className="btn small danger" onClick={remove} disabled={count === 0 || deleting}>
            {deleting ? 'Deleting...' : count ? `Delete ${count}` : 'Delete'}
          </button>
        </div>
      )}

      {message && <div className={`banner ${message.error ? 'error' : 'success'}`}>{message.text}</div>}

      <div className="event-grid">
        {data.items.map((e) => {
          const isSel = allMatching || selected.has(e.id)
          return (
            <div key={e.id} className={`selectable ${isSel ? 'selected' : ''}`}>
              <input type="checkbox" className="select-box" checked={isSel} onChange={() => toggle(e.id)}
                aria-label={`Select event ${e.rule_name}`} />
              <EventCard event={e} />
            </div>
          )
        })}
      </div>
      {data.items.length === 0 && <p className="muted">No events match.</p>}

      <div className="pager">
        <button className="btn ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>← Newer</button>
        <span className="muted">{data.total ? `${offset + 1}-${Math.min(offset + PAGE, data.total)} of ${data.total}` : ''}</span>
        <button className="btn ghost" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>Older →</button>
      </div>
    </div>
  )
}
