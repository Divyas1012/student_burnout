"""
services/wellbeing_service.py
Student Quick Daily Wellbeing Check-In ("I'm doing fine", "I need support", "I want to talk to my counselor")
and Counselor Student Wellness Activity monitoring feed.
"""

from datetime import datetime, timezone
from typing import Any, Dict, List

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..core.live_events import live_hub
from ..database import db_transaction
from ..models import FollowUpSchedule, StudentProfile, StudentWellbeingStatus, User
from ..schemas import WellbeingCheckInCreateSchema, WellbeingCheckInResponse
from .counselor_service import _compute_student_monitoring
from .notification_service import create_notification


def submit_wellbeing_checkin(
    db: Session, student_user: User, payload: WellbeingCheckInCreateSchema
) -> WellbeingCheckInResponse:
    if not student_user.student_profile:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    student = student_user.student_profile
    now = datetime.now(timezone.utc)

    with db_transaction(db):
        record = StudentWellbeingStatus(
            student_id=student.id,
            status_choice=payload.status_choice,
            note=(payload.note or "").strip() or None,
            created_at=now,
        )
        db.add(record)
        db.flush()
        student.last_activity_at = now

        counselor_id = student.assigned_counselor_id

        if payload.status_choice in ("I need support", "I want to talk to my counselor") and counselor_id:
            if student.counselor_status in ("Pending", "Resolved"):
                student.counselor_status = "Follow-up Required"
            create_notification(
                db=db,
                user_id=counselor_id,
                category="wellness",
                title=f"Support request from {student_user.name}",
                message=f"{student_user.name} ({student.student_id_number}) checked in: \"{payload.status_choice}\".",
                target_page="counselor:wellness",
                reference_type="wellbeing_status",
                reference_id=record.id,
            )

    db.refresh(record)
    live_hub.publish(
        "wellbeing_checkin",
        f"{student_user.name}: {record.status_choice}",
        student_id=student.id,
    )
    return WellbeingCheckInResponse(
        id=record.id,
        student_id=record.student_id,
        status_choice=record.status_choice,
        note=record.note,
        created_at=record.created_at,
    )


def list_my_wellbeing_checkins(db: Session, student_user: User) -> List[WellbeingCheckInResponse]:
    if not student_user.student_profile:
        return []
    rows = (
        db.query(StudentWellbeingStatus)
        .filter(StudentWellbeingStatus.student_id == student_user.student_profile.id)
        .order_by(StudentWellbeingStatus.created_at.desc())
        .limit(20)
        .all()
    )
    return [
        WellbeingCheckInResponse(
            id=r.id,
            student_id=r.student_id,
            status_choice=r.status_choice,
            note=r.note,
            created_at=r.created_at,
        )
        for r in rows
    ]


def get_counselor_wellness_activity(
    db: Session, counselor: User, stale_days: int = 7
) -> Dict[str, Any]:
    """
    Aggregates Student Wellness Activity for continuous counselor monitoring:
    - latest_updates (assessments + quick wellbeing check-ins)
    - recent_changes (significant risk score changes)
    - missing_updates (operational inactivity notice — never treated alone as clinical diagnosis)
    - requiring_followup (pending follow-ups or support requests)
    - improved_students (risk score improved)
    - continued_monitoring (students under active monitoring)
    """
    q = db.query(StudentProfile)
    if counselor.role != "admin":
        q = q.filter(StudentProfile.assigned_counselor_id == counselor.id)
    students = q.all()

    latest_updates: List[Dict[str, Any]] = []
    recent_changes: List[Dict[str, Any]] = []
    missing_updates: List[Dict[str, Any]] = []
    requiring_followup: List[Dict[str, Any]] = []
    improved_students: List[Dict[str, Any]] = []
    continued_monitoring: List[Dict[str, Any]] = []

    pending_followups_by_sid = {
        fu.student_id
        for fu in db.query(FollowUpSchedule)
        .filter(FollowUpSchedule.counselor_id == counselor.id, FollowUpSchedule.status == "Pending")
        .all()
    }

    for s in students:
        m = _compute_student_monitoring(s, stale_days=stale_days)
        latest_wb = s.wellbeing_statuses[0] if (s.wellbeing_statuses) else None
        latest_survey = s.surveys[0] if (s.surveys) else None

        if latest_wb:
            latest_updates.append(
                {
                    "student_id": s.id,
                    "name": m["name"],
                    "usn": m["usn"],
                    "update_type": "Wellbeing Check-In",
                    "summary": latest_wb.status_choice + (f" — {latest_wb.note}" if latest_wb.note else ""),
                    "needs_support": latest_wb.status_choice != "I'm doing fine",
                    "timestamp": latest_wb.created_at.isoformat(),
                }
            )
        if latest_survey and latest_survey.assessment:
            signals = []
            if latest_survey.sleep_hours_per_night < 6.0:
                signals.append(f"Sleep deficit ({latest_survey.sleep_hours_per_night}h)")
            if latest_survey.academic_workload >= 8 or latest_survey.exam_pressure >= 7:
                signals.append("High academic pressure")
            latest_updates.append(
                {
                    "student_id": s.id,
                    "name": m["name"],
                    "usn": m["usn"],
                    "update_type": "Burnout Assessment",
                    "summary": f"{m['latest_risk_level']} Risk ({m['latest_risk_score']:.0f}%)"
                    + (f" • {', '.join(signals)}" if signals else ""),
                    "needs_support": m["latest_risk_level"] == "High",
                    "timestamp": latest_survey.created_at.isoformat(),
                }
            )

        if m["risk_delta"] is not None and abs(m["risk_delta"]) >= 5.0:
            recent_changes.append(m)

        if m["needs_recent_update"]:
            missing_updates.append(m)

        if (
            s.id in pending_followups_by_sid
            or m["counselor_status"] == "Follow-up Required"
            or (latest_wb and latest_wb.status_choice != "I'm doing fine")
        ):
            requiring_followup.append(
                {
                    **m,
                    "wellbeing_status": latest_wb.status_choice if latest_wb else None,
                }
            )

        if m["risk_trend"] == "Improving":
            improved_students.append(m)

        if m["counselor_status"] in ("Monitoring", "Under Review") or m["latest_risk_level"] == "Moderate":
            continued_monitoring.append(m)

    latest_updates.sort(key=lambda x: x["timestamp"], reverse=True)

    return {
        "inactivity_notice": (
            "Note: Missing check-in updates indicate an operational scheduling gap only and should not be interpreted alone as evidence of a mental health condition."
        ),
        "latest_updates": latest_updates[:15],
        "recent_changes": recent_changes,
        "missing_updates": missing_updates,
        "requiring_followup": requiring_followup,
        "improved_students": improved_students,
        "continued_monitoring": continued_monitoring,
    }
