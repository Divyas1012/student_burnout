"""
api/notifications.py
Persistent Notification Center endpoints for both students and counselors.
"""

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..core.security import get_current_user
from ..database import get_db
from ..models import User
from ..schemas import NotificationResponse, NotificationsListResponse
from ..services.notification_service import (
    get_notification_summary,
    list_user_notifications,
    mark_all_notifications_read,
    mark_notification_read,
)

router = APIRouter(prefix="/api/notifications", tags=["Notifications"])


@router.get("", response_model=NotificationsListResponse)
def get_notifications(
    unread_only: bool = Query(False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return list_user_notifications(db, current_user.id, unread_only=unread_only)


@router.get("/live")
def get_notifications_live_status(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return get_notification_summary(db, current_user.id)


@router.post("/{notification_id}/read", response_model=NotificationResponse)
def read_notification(
    notification_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return mark_notification_read(db, current_user.id, notification_id)


@router.post("/read-all")
def read_all_notifications(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return mark_all_notifications_read(db, current_user.id)
