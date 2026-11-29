"""Event history."""
from __future__ import annotations

import logging
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_session
from ..models import Event, to_utc_naive
from ..pipeline.manager import event_to_dict

router = APIRouter(prefix="/api/events", tags=["events"])
log = logging.getLogger(__name__)


def _filter(q, camera=None, label=None, rule=None, since=None, unacknowledged=False):
    if camera:
        q = q.where(Event.camera_id == camera)
    if label:
        q = q.where(Event.label == label)
    if rule:
        q = q.where(Event.rule_id == rule)
    if since:
        q = q.where(Event.created_at >= to_utc_naive(since))
    if unacknowledged:
        q = q.where(Event.acknowledged.is_(False))
    return q


@router.get("")
def list_events(
    camera: str | None = None,
    label: str | None = None,
    rule: str | None = None,
    since: datetime | None = None,
    unacknowledged: bool = False,
    limit: int = 50,
    offset: int = 0,
    session: Session = Depends(get_session),
):
    q = _filter(select(Event), camera, label, rule, since, unacknowledged)
    total = session.scalar(select(func.count()).select_from(q.subquery()))
    rows = session.scalars(q.order_by(Event.created_at.desc()).limit(min(limit, 500)).offset(offset)).all()
    return {"total": total, "items": [event_to_dict(e) for e in rows]}


@router.get("/stats")
def stats(session: Session = Depends(get_session)):
    by_label = session.execute(select(Event.label, func.count()).group_by(Event.label)).all()
    by_camera = session.execute(select(Event.camera_id, func.count()).group_by(Event.camera_id)).all()
    open_count = session.scalar(select(func.count()).where(Event.acknowledged.is_(False)))
    return {
        "by_label": dict(by_label),
        "by_camera": dict(by_camera),
        "unacknowledged": open_count,
    }


@router.post("/ack-all")
def acknowledge_all(camera: str | None = None, session: Session = Depends(get_session)):
    """Clear open alerts by marking them acknowledged. History is kept on the Events page."""
    q = update(Event).where(Event.acknowledged.is_(False)).values(acknowledged=True)
    if camera:
        q = q.where(Event.camera_id == camera)
    cleared = session.execute(q).rowcount
    session.commit()
    return {"cleared": cleared}


class DeleteIn(BaseModel):
    ids: list[int] = Field(default_factory=list, description="Events to delete")
    # all_matching=true deletes every event matching the filters below instead of `ids`
    # (the Events page's "select all N matching"). No filters + all_matching = delete all events.
    all_matching: bool = False
    camera: str | None = None
    label: str | None = None
    rule: str | None = None
    unacknowledged: bool = False


def _remove_media(rel: str | None) -> bool:
    """Delete a snapshot/clip file. Only files inside the snapshots folder are ever touched."""
    if not rel:
        return False
    path = (settings.data_dir / rel).resolve()
    if not path.is_relative_to(settings.snapshot_dir.resolve()):
        log.warning("Not deleting %s: outside the snapshots folder", rel)
        return False
    try:
        path.unlink(missing_ok=True)
        return True
    except OSError as exc:
        log.warning("Could not delete %s: %s", rel, exc)
        return False


@router.post("/delete")
def delete_events(body: DeleteIn, session: Session = Depends(get_session)):
    """Permanently delete events and their snapshot images (cannot be undone).
    Search sightings are kept: they are the footage index, not alerts."""
    if body.all_matching:
        q = _filter(select(Event.id, Event.snapshot_path, Event.clip_path),
                    body.camera, body.label, body.rule, None, body.unacknowledged)
    elif body.ids:
        q = select(Event.id, Event.snapshot_path, Event.clip_path).where(Event.id.in_(body.ids))
    else:
        return {"deleted": 0, "files": 0}
    rows = session.execute(q).all()
    ids = [r.id for r in rows]
    for i in range(0, len(ids), 500):  # SQLite limits the number of bound parameters
        session.execute(delete(Event).where(Event.id.in_(ids[i:i + 500])))
    session.commit()
    files = sum(_remove_media(r.snapshot_path) + _remove_media(r.clip_path) for r in rows)
    log.info("Deleted %d event(s) and %d file(s)", len(ids), files)
    return {"deleted": len(ids), "files": files}


@router.get("/{event_id}")
def get_event(event_id: int, session: Session = Depends(get_session)):
    e = session.get(Event, event_id)
    if not e:
        raise HTTPException(404, "Event not found")
    return event_to_dict(e)


@router.post("/{event_id}/ack")
def acknowledge(event_id: int, session: Session = Depends(get_session)):
    e = session.get(Event, event_id)
    if not e:
        raise HTTPException(404, "Event not found")
    e.acknowledged = True
    session.commit()
    return event_to_dict(e)
