"""
api/followups.py
Counselor Follow-Up Scheduling & Student Schedule Endpoints.
"""

from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..core.security import require_role
from ..database import get_db
from ..models import User
from ..schemas import FollowUpCreateSchema, FollowUpResponse, FollowUpUpdateSchema
from ..services.followup_service import (
    list_counselor_followups,
    list_student_followups,
    schedule_followup,
    update_followup,
)

router = APIRouter(tags=["Follow-Ups"])


@router.get("/api/counselor/followups", response_model=List[FollowUpResponse])
def counselor_list_followups(
    status: Optional[str] = Query(None),
    student_id: Optional[int] = Query(None),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    return list_counselor_followups(db, current_user, status_filter=status, student_id=student_id)


@router.post("/api/counselor/followups", response_model=FollowUpResponse)
def counselor_create_followup(
    payload: FollowUpCreateSchema,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    return schedule_followup(db, current_user, payload)


@router.patch("/api/counselor/followups/{followup_id}", response_model=FollowUpResponse)
def counselor_update_followup(
    followup_id: int,
    payload: FollowUpUpdateSchema,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    return update_followup(db, current_user, followup_id, payload)


@router.get("/api/followups/my", response_model=List[FollowUpResponse])
def student_get_followups(
    current_user: User = Depends(require_role("student")),
    db: Session = Depends(get_db),
):
    return list_student_followups(db, current_user)
