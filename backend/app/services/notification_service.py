"""
services/notification_service.py
Persistent, deduplicated notification delivery for both students and counselors.
"""

from datetime import datetime, timezone
from typing import Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..core.live_events import live_hub
from ..database import db_transaction
from ..models import Notification
from ..schemas import NotificationResponse, NotificationsListResponse


def _serialize_notification(n: Notification) -> NotificationResponse:
    return NotificationResponse(
        id=n.id,
        category=n.category,
        title=n.title,
        message=n.message,
        target_page=n.target_page,
        reference_type=n.reference_type,
        reference_id=n.reference_id,
        is_read=n.is_read,
        read_at=n.read_at,
        created_at=n.created_at,
    )


def create_notification(
    db: Session,
    user_id: int,
    category: str,
    title: str,
    message: str,
    target_page: str = "dashboard",
    reference_type: Optional[str] = None,
    reference_id: Optional[int] = None,
    deduplicate: bool = True,
) -> Optional[Notification]:
    """
    Creates a persistent notification row (added to current session without committing
    unless caller commits), guarding against duplicate notifications for the same reference.
    """
    if deduplicate and reference_type is not None and reference_id is not None:
        existing = (
            db.query(Notification)
            .filter(
                Notification.user_id == user_id,
                Notification.category == category,
                Notification.reference_type == reference_type,
                Notification.reference_id == reference_id,
            )
            .first()
        )
        if existing:
            return existing

    notif = Notification(
        user_id=user_id,
        category=category,
        title=title[:200],
        message=message,
        target_page=target_page,
        reference_type=reference_type,
        reference_id=reference_id,
        is_read=False,
        created_at=datetime.now(timezone.utc),
    )
    db.add(notif)
    return notif


def list_user_notifications(
    db: Session, user_id: int, unread_only: bool = False, limit: int = 50
) -> NotificationsListResponse:
    """Returns persistent notifications and total unread count for a user."""
    query = db.query(Notification).filter(Notification.user_id == user_id)
    unread_count = query.filter(Notification.is_read.is_(False)).count()

    if unread_only:
        query = query.filter(Notification.is_read.is_(False))

    items = query.order_by(Notification.created_at.desc()).limit(limit).all()
    return NotificationsListResponse(
        unread_count=unread_count,
        items=[_serialize_notification(n) for n in items],
    )


def get_notification_summary(db: Session, user_id: int) -> dict:
    """Lightweight poll payload for real-time bell icon updates."""
    unread_count = (
        db.query(Notification)
        .filter(Notification.user_id == user_id, Notification.is_read.is_(False))
        .count()
    )
    latest = (
        db.query(Notification)
        .filter(Notification.user_id == user_id)
        .order_by(Notification.id.desc())
        .first()
    )
    return {
        "unread_count": unread_count,
        "latest_id": latest.id if latest else 0,
        "hub_version": live_hub.snapshot()["version"],
    }


def mark_notification_read(db: Session, user_id: int, notification_id: int) -> NotificationResponse:
    notif = (
        db.query(Notification)
        .filter(Notification.id == notification_id, Notification.user_id == user_id)
        .first()
    )
    if not notif:
        raise HTTPException(status_code=404, detail="Notification not found.")

    if not notif.is_read:
        with db_transaction(db):
            notif.is_read = True
            notif.read_at = datetime.now(timezone.utc)
        db.refresh(notif)

    return _serialize_notification(notif)


def mark_all_notifications_read(db: Session, user_id: int) -> dict:
    now = datetime.now(timezone.utc)
    with db_transaction(db):
        updated = (
            db.query(Notification)
            .filter(Notification.user_id == user_id, Notification.is_read.is_(False))
            .update({"is_read": True, "read_at": now}, synchronize_session=False)
        )
    return {"marked_read": int(updated)}
