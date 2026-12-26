"""
services/messaging_service.py
Private two-way Student-to-Counselor messaging with strict conversation-level authorization,
unread message indicators, reply notifications, and follow-up flagging.
"""

from datetime import datetime, timezone
from typing import List, Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from ..core.live_events import live_hub
from ..database import db_transaction
from ..models import Conversation, Message, StudentProfile, User
from ..schemas import (
    ConversationDetailResponse,
    ConversationSummaryResponse,
    MessageResponse,
)
from .audit_service import record_audit_log
from .notification_service import create_notification


def _resolve_counselor_for_student(db: Session, student: StudentProfile) -> Optional[User]:
    if not student.assigned_counselor_id:
        return None
    return (
        db.query(User)
        .filter(User.id == student.assigned_counselor_id, User.is_active.is_(True))
        .first()
    )


def _get_or_create_conversation(db: Session, student: StudentProfile, counselor_id: Optional[int]) -> Conversation:
    conv = db.query(Conversation).filter(Conversation.student_id == student.id).first()
    if conv:
        if counselor_id and not conv.counselor_id:
            conv.counselor_id = counselor_id
            db.commit()
            db.refresh(conv)
        return conv

    with db_transaction(db):
        conv = Conversation(
            student_id=student.id,
            counselor_id=counselor_id,
            flagged_for_followup=False,
            last_message_at=datetime.now(timezone.utc),
            created_at=datetime.now(timezone.utc),
        )
        db.add(conv)
    db.refresh(conv)
    return conv


def _serialize_message(m: Message) -> MessageResponse:
    return MessageResponse(
        id=m.id,
        conversation_id=m.conversation_id,
        sender_user_id=m.sender_user_id,
        sender_name=m.sender.name if m.sender else "User",
        sender_role=m.sender_role,
        body=m.body,
        is_read=m.is_read,
        read_at=m.read_at,
        created_at=m.created_at,
    )


def _assert_counselor_owns_student(counselor: User, student: StudentProfile) -> None:
    if counselor.role == "admin":
        return
    if student.assigned_counselor_id != counselor.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: this student is not assigned to you.",
        )


def get_student_thread(db: Session, student_user: User) -> ConversationDetailResponse:
    if not student_user.student_profile:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    student = student_user.student_profile
    counselor = _resolve_counselor_for_student(db, student)
    conv = _get_or_create_conversation(db, student, counselor.id if counselor else None)

    unread = sum(1 for m in conv.messages if m.sender_role == "counselor" and not m.is_read)
    return ConversationDetailResponse(
        id=conv.id,
        student_id=student.id,
        student_name=student_user.name,
        usn=student.student_id_number,
        student_phone=student.phone,
        counselor_id=counselor.id if counselor else None,
        counselor_name=counselor.name if counselor else "Unassigned (Awaiting Counselor Allocation)",
        flagged_for_followup=conv.flagged_for_followup,
        unread_count=unread,
        messages=[_serialize_message(m) for m in conv.messages],
    )


def send_student_message(db: Session, student_user: User, body: str) -> MessageResponse:
    if not student_user.student_profile:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    student = student_user.student_profile
    counselor = _resolve_counselor_for_student(db, student)
    if not counselor:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You are not able to send this message because you are not assigned to any counselor.",
        )
    conv = _get_or_create_conversation(db, student, counselor.id if counselor else None)
    now = datetime.now(timezone.utc)

    with db_transaction(db):
        msg = Message(
            conversation_id=conv.id,
            sender_user_id=student_user.id,
            sender_role="student",
            body=body.strip(),
            is_read=False,
            created_at=now,
        )
        db.add(msg)
        db.flush()
        conv.last_message_at = now
        student.last_activity_at = now

        if counselor:
            create_notification(
                db=db,
                user_id=counselor.id,
                category="message",
                title=f"New message from {student_user.name}",
                message=f"{student_user.name} ({student.student_id_number}) sent a private message.",
                target_page="counselor:messages",
                reference_type="message",
                reference_id=msg.id,
            )

    db.refresh(msg)
    live_hub.publish(
        "student_message",
        f"New private message from {student_user.name} ({student.student_id_number})",
        student_id=student.id,
    )
    return _serialize_message(msg)


def mark_student_thread_read(db: Session, student_user: User) -> dict:
    if not student_user.student_profile:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    conv = db.query(Conversation).filter(Conversation.student_id == student_user.student_profile.id).first()
    if not conv:
        return {"marked_read": 0}

    now = datetime.now(timezone.utc)
    with db_transaction(db):
        updated = (
            db.query(Message)
            .filter(
                Message.conversation_id == conv.id,
                Message.sender_role == "counselor",
                Message.is_read.is_(False),
            )
            .update({"is_read": True, "read_at": now}, synchronize_session=False)
        )
    return {"marked_read": int(updated)}


def list_counselor_conversations(
    db: Session, counselor: User, search: Optional[str] = None
) -> List[ConversationSummaryResponse]:
    """Lists conversations with students assigned to this counselor (or all for admin), searchable by name or USN."""
    q = db.query(StudentProfile)
    if counselor.role != "admin":
        q = q.filter(StudentProfile.assigned_counselor_id == counselor.id)
    students = q.all()
    student_ids = [s.id for s in students]
    if not student_ids:
        return []

    convs = (
        db.query(Conversation)
        .filter(Conversation.student_id.in_(student_ids))
        .order_by(Conversation.last_message_at.desc())
        .all()
    )

    results: List[ConversationSummaryResponse] = []
    q = (search or "").strip().lower()
    for c in convs:
        if not c.messages:
            continue
        student = c.student
        user = student.user if student else None
        s_name = user.name if user else "Student"
        usn = student.student_id_number if student else "N/A"
        dept = student.department if student else "General"

        if q and q not in s_name.lower() and q not in usn.lower():
            continue

        unread = sum(1 for m in c.messages if m.sender_role == "student" and not m.is_read)
        last_msg = c.messages[-1]
        preview = last_msg.body[:90] + ("…" if len(last_msg.body) > 90 else "")
        results.append(
            ConversationSummaryResponse(
                id=c.id,
                student_id=c.student_id,
                student_name=s_name,
                usn=usn,
                department=dept,
                flagged_for_followup=c.flagged_for_followup,
                unread_count=unread,
                last_message_preview=preview,
                last_message_at=c.last_message_at,
            )
        )
    return results


def get_counselor_thread(db: Session, counselor: User, student_id: int) -> ConversationDetailResponse:
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    _assert_counselor_owns_student(counselor, student)

    conv = _get_or_create_conversation(db, student, counselor.id)
    unread = sum(1 for m in conv.messages if m.sender_role == "student" and not m.is_read)
    return ConversationDetailResponse(
        id=conv.id,
        student_id=student.id,
        student_name=student.user.name if student.user else "Student",
        usn=student.student_id_number,
        student_phone=student.phone,
        counselor_id=counselor.id,
        counselor_name=counselor.name,
        flagged_for_followup=conv.flagged_for_followup,
        unread_count=unread,
        messages=[_serialize_message(m) for m in conv.messages],
    )


def send_counselor_reply(db: Session, counselor: User, student_id: int, body: str) -> MessageResponse:
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    _assert_counselor_owns_student(counselor, student)

    conv = _get_or_create_conversation(db, student, counselor.id)
    now = datetime.now(timezone.utc)

    with db_transaction(db):
        msg = Message(
            conversation_id=conv.id,
            sender_user_id=counselor.id,
            sender_role="counselor",
            body=body.strip(),
            is_read=False,
            created_at=now,
        )
        db.add(msg)
        db.flush()
        conv.last_message_at = now
        conv.counselor_id = counselor.id

        if student.user_id:
            create_notification(
                db=db,
                user_id=student.user_id,
                category="message",
                title="Counselor replied to you",
                message=f"{counselor.name} sent you a private message.",
                target_page="messages",
                reference_type="message",
                reference_id=msg.id,
            )

        record_audit_log(
            db,
            actor=counselor,
            action="SENT_PRIVATE_MESSAGE",
            target_type="student",
            target_id=student.id,
            details=f"Sent private message ({len(body.strip())} chars)",
        )

    db.refresh(msg)
    live_hub.publish(
        "counselor_reply",
        f"{counselor.name} replied to {student.user.name if student.user else student.student_id_number}",
        student_id=student.id,
    )
    return _serialize_message(msg)


def mark_counselor_thread_read(db: Session, counselor: User, student_id: int) -> dict:
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    _assert_counselor_owns_student(counselor, student)

    conv = db.query(Conversation).filter(Conversation.student_id == student.id).first()
    if not conv:
        return {"marked_read": 0}

    now = datetime.now(timezone.utc)
    with db_transaction(db):
        updated = (
            db.query(Message)
            .filter(
                Message.conversation_id == conv.id,
                Message.sender_role == "student",
                Message.is_read.is_(False),
            )
            .update({"is_read": True, "read_at": now}, synchronize_session=False)
        )
    return {"marked_read": int(updated)}


def toggle_conversation_flag(db: Session, counselor: User, student_id: int, flagged: Optional[bool] = None) -> dict:
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    _assert_counselor_owns_student(counselor, student)

    conv = _get_or_create_conversation(db, student, counselor.id)
    with db_transaction(db):
        conv.flagged_for_followup = (not conv.flagged_for_followup) if flagged is None else flagged
        record_audit_log(
            db,
            actor=counselor,
            action="FLAG_MESSAGE_THREAD",
            target_type="conversation",
            target_id=conv.id,
            details=f"flagged_for_followup={conv.flagged_for_followup}",
        )
    return {"student_id": student.id, "flagged_for_followup": conv.flagged_for_followup}
