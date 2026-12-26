"""
services/followup_service.py
Counselor follow-up scheduling, completion/rescheduling, student response logging,
and case resolution/reopening.
"""

from datetime import datetime, timezone
from typing import List, Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from ..core.live_events import live_hub
from ..database import db_transaction
from ..models import CounselorCommunication, FollowUpSchedule, StudentProfile, User
from ..schemas import FollowUpCreateSchema, FollowUpResponse, FollowUpUpdateSchema
from .audit_service import record_audit_log
from .notification_service import create_notification


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _serialize_followup(f: FollowUpSchedule) -> FollowUpResponse:
    student = f.student
    return FollowUpResponse(
        id=f.id,
        student_id=f.student_id,
        student_name=(student.user.name if (student and student.user) else "Student"),
        usn=(student.student_id_number if student else "N/A"),
        counselor_id=f.counselor_id,
        counselor_name=(f.counselor.name if f.counselor else "Campus Counselor"),
        alert_id=f.alert_id,
        scheduled_for=f.scheduled_for,
        title=f.title,
        notes=f.notes,
        contact_method=f.contact_method,
        status=f.status,
        outcome_notes=f.outcome_notes,
        completed_at=f.completed_at,
        created_at=f.created_at,
    )


def schedule_followup(
    db: Session, counselor: User, payload: FollowUpCreateSchema
) -> FollowUpResponse:
    student = db.query(StudentProfile).filter(StudentProfile.id == payload.student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    if student.assigned_counselor_id is not None and student.assigned_counselor_id != counselor.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")

    now = datetime.now(timezone.utc)
    sched_dt = _as_utc(payload.scheduled_for)

    with db_transaction(db):
        fu = FollowUpSchedule(
            student_id=student.id,
            counselor_id=counselor.id,
            alert_id=payload.alert_id,
            scheduled_for=sched_dt,
            title=payload.title.strip(),
            notes=(payload.notes or "").strip() or None,
            contact_method=payload.contact_method,
            status="Pending",
            created_at=now,
            updated_at=now,
        )
        db.add(fu)
        db.flush()

        if student.counselor_status in ("Pending", "New Alert", "Under Review"):
            student.counselor_status = "Follow-up Required"

        db.add(
            CounselorCommunication(
                student_id=student.id,
                alert_id=payload.alert_id,
                counselor_name=counselor.name,
                channel=payload.contact_method if payload.contact_method in ("Email", "Phone", "In-Person", "Parent Outreach") else "Portal",
                summary=f"Scheduled follow-up: {fu.title}" + (f" — {fu.notes}" if fu.notes else ""),
                action_taken="Follow-up Scheduled",
                follow_up_date=sched_dt.strftime("%Y-%m-%d"),
                created_at=now,
            )
        )

        if student.user_id:
            create_notification(
                db=db,
                user_id=student.user_id,
                category="followup",
                title="Counselor scheduled a follow-up",
                message=f"{counselor.name} scheduled '{fu.title}' ({fu.contact_method}) on {sched_dt.strftime('%b %d, %Y at %H:%M UTC')}.",
                target_page="followups",
                reference_type="followup",
                reference_id=fu.id,
            )

        record_audit_log(
            db,
            actor=counselor,
            action="SCHEDULE_FOLLOWUP",
            target_type="follow_up",
            target_id=fu.id,
            details=f"student_id={student.id}, method={fu.contact_method}",
        )

    db.refresh(fu)
    live_hub.publish(
        "followup_scheduled",
        f"Follow-up scheduled for {student.user.name if student.user else student.student_id_number}",
        student_id=student.id,
    )
    return _serialize_followup(fu)


def list_counselor_followups(
    db: Session, counselor: User, status_filter: Optional[str] = None, student_id: Optional[int] = None
) -> List[FollowUpResponse]:
    q = db.query(FollowUpSchedule).filter(FollowUpSchedule.counselor_id == counselor.id)
    if status_filter and status_filter.upper() != "ALL":
        q = q.filter(FollowUpSchedule.status == status_filter)
    if student_id is not None:
        q = q.filter(FollowUpSchedule.student_id == student_id)
    items = q.order_by(FollowUpSchedule.scheduled_for.asc()).all()
    return [_serialize_followup(f) for f in items]


def update_followup(
    db: Session, counselor: User, followup_id: int, payload: FollowUpUpdateSchema
) -> FollowUpResponse:
    fu = (
        db.query(FollowUpSchedule)
        .filter(FollowUpSchedule.id == followup_id, FollowUpSchedule.counselor_id == counselor.id)
        .first()
    )
    if not fu:
        raise HTTPException(status_code=404, detail="Follow-up record not found.")

    now = datetime.now(timezone.utc)
    with db_transaction(db):
        if payload.scheduled_for is not None:
            fu.scheduled_for = _as_utc(payload.scheduled_for)
        if payload.notes is not None:
            fu.notes = payload.notes.strip() or None
        if payload.outcome_notes is not None:
            fu.outcome_notes = payload.outcome_notes.strip() or None
        if payload.status is not None:
            fu.status = payload.status
            if payload.status == "Completed":
                fu.completed_at = now
                if fu.student and fu.student.counselor_status == "Follow-up Required":
                    fu.student.counselor_status = "Monitoring"
            elif payload.status in ("Pending", "Rescheduled"):
                fu.completed_at = None

        if payload.reopen_case and fu.student:
            fu.student.counselor_status = "Follow-up Required"
            fu.status = "Pending"
            fu.completed_at = None

        fu.updated_at = now

        if payload.outcome_notes and fu.student:
            db.add(
                CounselorCommunication(
                    student_id=fu.student.id,
                    alert_id=fu.alert_id,
                    counselor_name=counselor.name,
                    channel="Portal",
                    summary=f"Follow-up ({fu.status}): {payload.outcome_notes.strip()}",
                    action_taken=f"Follow-up {fu.status}",
                    created_at=now,
                )
            )

        record_audit_log(
            db,
            actor=counselor,
            action="UPDATE_FOLLOWUP",
            target_type="follow_up",
            target_id=fu.id,
            details=f"status={fu.status}, reopen={payload.reopen_case}",
        )

    db.refresh(fu)
    live_hub.publish("followup_updated", f"Follow-up #{fu.id} updated to {fu.status}", student_id=fu.student_id)
    return _serialize_followup(fu)


def list_student_followups(db: Session, student_user: User) -> List[FollowUpResponse]:
    if not student_user.student_profile:
        return []
    items = (
        db.query(FollowUpSchedule)
        .filter(FollowUpSchedule.student_id == student_user.student_profile.id)
        .order_by(FollowUpSchedule.scheduled_for.desc())
        .all()
    )
    return [_serialize_followup(f) for f in items]
