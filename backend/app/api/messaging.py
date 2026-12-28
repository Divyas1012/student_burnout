"""
api/messaging.py
Private two-way Student-to-Counselor messaging endpoints.
"""

from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..core.security import require_role
from ..database import get_db
from ..models import User
from ..schemas import (
    ConversationDetailResponse,
    ConversationSummaryResponse,
    MessageCreateSchema,
    MessageResponse,
)
from ..services.messaging_service import (
    get_counselor_thread,
    get_student_thread,
    list_counselor_conversations,
    mark_counselor_thread_read,
    mark_student_thread_read,
    send_counselor_reply,
    send_student_message,
    toggle_conversation_flag,
)

router = APIRouter(tags=["Private Messaging"])


# Student Messaging Routes
@router.get("/api/messages/my-thread", response_model=ConversationDetailResponse)
def student_get_thread(
    current_user: User = Depends(require_role("student")),
    db: Session = Depends(get_db),
):
    return get_student_thread(db, current_user)


@router.post("/api/messages/my-thread", response_model=MessageResponse)
def student_send_message(
    payload: MessageCreateSchema,
    current_user: User = Depends(require_role("student")),
    db: Session = Depends(get_db),
):
    return send_student_message(db, current_user, payload.body)


@router.post("/api/messages/my-thread/read")
def student_mark_read(
    current_user: User = Depends(require_role("student")),
    db: Session = Depends(get_db),
):
    return mark_student_thread_read(db, current_user)


# Counselor Messaging Routes
@router.get("/api/counselor/messages", response_model=List[ConversationSummaryResponse])
def counselor_list_messages(
    search: Optional[str] = Query(None, description="Search by student name or USN"),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    return list_counselor_conversations(db, current_user, search=search)


@router.get("/api/counselor/messages/{student_id}", response_model=ConversationDetailResponse)
def counselor_get_thread(
    student_id: int,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    return get_counselor_thread(db, current_user, student_id)


@router.post("/api/counselor/messages/{student_id}", response_model=MessageResponse)
def counselor_reply(
    student_id: int,
    payload: MessageCreateSchema,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    return send_counselor_reply(db, current_user, student_id, payload.body)


@router.post("/api/counselor/messages/{student_id}/read")
def counselor_mark_read(
    student_id: int,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    return mark_counselor_thread_read(db, current_user, student_id)


@router.patch("/api/counselor/messages/{student_id}/flag")
def counselor_flag_thread(
    student_id: int,
    flagged: Optional[bool] = Query(None),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    return toggle_conversation_flag(db, current_user, student_id, flagged=flagged)
