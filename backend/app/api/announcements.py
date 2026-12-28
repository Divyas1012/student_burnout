"""
api/announcements.py
Counselor Announcements & Student Updates endpoints.
"""

from typing import List
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..core.security import require_role
from ..database import get_db
from ..models import User
from ..schemas import (
    AnnouncementCreateSchema,
    AnnouncementResponse,
    AnnouncementUpdateSchema,
    StudentAnnouncementResponse,
)
from ..services.announcement_service import (
    create_announcement,
    list_counselor_announcements,
    list_student_announcements,
    mark_student_announcement_read,
    update_announcement,
)

router = APIRouter(tags=["Announcements"])


@router.get("/api/counselor/announcements", response_model=List[AnnouncementResponse])
def counselor_get_announcements(
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    return list_counselor_announcements(db, current_user)


@router.post("/api/counselor/announcements", response_model=AnnouncementResponse)
def counselor_create_announcement(
    payload: AnnouncementCreateSchema,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    return create_announcement(db, current_user, payload)


@router.patch("/api/counselor/announcements/{announcement_id}", response_model=AnnouncementResponse)
def counselor_update_announcement(
    announcement_id: int,
    payload: AnnouncementUpdateSchema,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    return update_announcement(db, current_user, announcement_id, payload)


@router.get("/api/announcements/my", response_model=List[StudentAnnouncementResponse])
def student_get_announcements(
    current_user: User = Depends(require_role("student")),
    db: Session = Depends(get_db),
):
    return list_student_announcements(db, current_user)


@router.post("/api/announcements/{announcement_id}/read")
def student_read_announcement(
    announcement_id: int,
    current_user: User = Depends(require_role("student")),
    db: Session = Depends(get_db),
):
    return mark_student_announcement_read(db, current_user, announcement_id)
