"""
services/counselor_service.py
Business logic for Live Student Monitoring Dashboard, Advanced Search/Filters,
Complete Individual Student Profiles, Alert Triage, and Counselor Communications.
"""

from datetime import date, datetime, timezone
import json
import re
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status as http_status
from sqlalchemy.orm import Session

from ..core.live_events import live_hub
from ..database import db_transaction
from ..models import (
    Conversation,
    CounselorAlert,
    CounselorCommunication,
    CounselorNote,
    Message,
    StudentProfile,
    User,
)
from ..schemas import (
    AlertStatusUpdateSchema,
    AssessmentRecordResponse,
    CallLogCreateSchema,
    CohortStatsResponse,
    CounselorAlertResponse,
    CounselorCommunicationCreateSchema,
    CounselorCommunicationResponse,
    CounselorNoteResponse,
    StudentCounselorStatusUpdateSchema,
    StudentDetailResponse,
)
from .audit_service import record_audit_log
from .survey_service import build_assessment_response, survey_to_history_item

PHONE_REGEX = re.compile(r"^[+]?[0-9\s\-().]{6,25}$")


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _parse_iso_date(raw: Optional[str], field_name: str) -> Optional[date]:
    if not raw or not raw.strip():
        return None
    try:
        return date.fromisoformat(raw.strip())
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid {field_name} format. Expected YYYY-MM-DD.",
        ) from exc


def _authorized_students_query(db: Session, counselor: Optional[User]):
    q = db.query(StudentProfile)
    if counselor is not None and counselor.role != "admin":
        q = q.filter(StudentProfile.assigned_counselor_id == counselor.id)
    return q


def _assert_counselor_student_access(counselor: Optional[User], student: StudentProfile) -> None:
    if counselor is None or counselor.role == "admin":
        return
    if student.assigned_counselor_id != counselor.id:
        raise HTTPException(
            status_code=http_status.HTTP_403_FORBIDDEN,
            detail="Access denied: student is not assigned to you.",
        )


def _serialize_alert(alert: CounselorAlert) -> CounselorAlertResponse:
    student = alert.student
    user = student.user if student else None
    notes_list = [
        CounselorNoteResponse(
            id=n.id,
            counselor_name=n.counselor_name,
            note_content=n.note_content,
            action_taken=n.action_taken,
            created_at=n.created_at,
        )
        for n in alert.notes
    ]
    contributing = []
    if alert.assessment and alert.assessment.top_drivers:
        try:
            contributing = json.loads(alert.assessment.top_drivers)
        except Exception:
            contributing = []

    prev_score = None
    if student and student.surveys:
        assessed = [s.assessment for s in student.surveys if s.assessment is not None]
        if len(assessed) >= 2:
            prev_score = round(float(assessed[1].risk_score), 1)

    return CounselorAlertResponse(
        id=alert.id,
        student_id=alert.student_id,
        student_name=user.name if user else "Unknown Student",
        student_id_number=student.student_id_number if student else "N/A",
        department=student.department if student else "General",
        phone=student.phone if student else None,
        parent_contact=student.parent_contact if student else None,
        risk_score=alert.risk_score,
        previous_risk_score=prev_score,
        risk_level=alert.risk_level,
        status=alert.status,
        alert_reason=alert.alert_reason,
        contributing_factors=contributing,
        created_at=alert.created_at,
        updated_at=alert.updated_at,
        notes_count=len(notes_list),
        recent_notes=notes_list,
    )


def _compute_student_monitoring(student: StudentProfile, stale_days: int = 7) -> Dict[str, Any]:
    """Computes live monitoring metrics, risk trajectory, staleness, and attention flags."""
    now = datetime.now(timezone.utc)
    user = student.user
    surveys = student.surveys or []
    assessed_surveys = [s for s in surveys if s.assessment is not None]

    latest_survey = assessed_surveys[0] if len(assessed_surveys) >= 1 else (surveys[0] if surveys else None)
    latest_assessment = latest_survey.assessment if (latest_survey and latest_survey.assessment) else None
    prev_assessment = assessed_surveys[1].assessment if len(assessed_surveys) >= 2 else None

    current_risk_level = latest_assessment.risk_level if latest_assessment else "Unassessed"
    current_risk_score = round(float(latest_assessment.risk_score), 1) if latest_assessment else None
    current_risk_color = latest_assessment.risk_color if latest_assessment else "#9CA3AF"
    previous_risk_score = round(float(prev_assessment.risk_score), 1) if prev_assessment else None

    risk_delta: Optional[float] = None
    risk_trend = "No Assessments"
    if current_risk_score is not None and previous_risk_score is not None:
        risk_delta = round(current_risk_score - previous_risk_score, 1)
        if risk_delta >= 5.0:
            risk_trend = "Worsening"
        elif risk_delta <= -5.0:
            risk_trend = "Improving"
        else:
            risk_trend = "Stable"
    elif current_risk_score is not None:
        risk_trend = "Baseline"

    last_assessment_dt = _as_utc(latest_survey.created_at) if latest_survey else None
    last_activity_dt = _as_utc(
        student.last_activity_at
        or (user.last_login_at if user else None)
        or (latest_survey.created_at if latest_survey else None)
        or (user.created_at if user else None)
    )

    days_since_update: Optional[int] = None
    if last_assessment_dt is not None:
        days_since_update = max(0, (now - last_assessment_dt).days)

    needs_recent_update = (last_assessment_dt is None) or (
        days_since_update is not None and days_since_update >= stale_days
    )

    counselor_status = student.counselor_status or "Pending"
    open_alerts = [
        a
        for a in (student.alerts or [])
        if a.status in ("NEW", "IN_REVIEW", "New Alert", "Under Review", "Follow-up Required")
    ]

    attention_reasons: List[str] = []
    if current_risk_level == "High" and counselor_status != "Resolved":
        attention_reasons.append(f"High Risk ({current_risk_score:.0f}%)")
    if risk_delta is not None and risk_delta >= 10.0 and counselor_status != "Resolved":
        attention_reasons.append(f"Risk escalated (+{risk_delta:.1f}%)")
    if len(open_alerts) > 0:
        attention_reasons.append(f"{len(open_alerts)} open alert(s)")
    if last_assessment_dt is None:
        attention_reasons.append("No initial assessment submitted")
    elif days_since_update is not None and days_since_update >= stale_days and current_risk_level in ("Moderate", "High"):
        attention_reasons.append(f"No update in {days_since_update}d ({current_risk_level} risk)")

    requires_attention = len(attention_reasons) > 0

    return {
        "id": student.id,
        "user_id": student.user_id,
        "usn": student.student_id_number,
        "student_id_number": student.student_id_number,
        "name": user.name if user else "Student",
        "email": user.email if user else "",
        "department": student.department or "General",
        "year_of_study": student.year_of_study or 1,
        "semester": student.semester or max(1, ((student.year_of_study or 1) * 2) - 1),
        "phone": student.phone,
        "parent_contact": student.parent_contact,
        "counselor_status": counselor_status,
        "latest_risk_level": current_risk_level,
        "latest_risk_score": current_risk_score if current_risk_score is not None else 0.0,
        "latest_risk_score_value": current_risk_score,
        "latest_risk_color": current_risk_color,
        "previous_risk_score": previous_risk_score,
        "risk_delta": risk_delta,
        "risk_trend": risk_trend,
        "sleep_hours": latest_survey.sleep_hours_per_night if latest_survey else None,
        "stress_level": latest_survey.self_reported_stress if latest_survey else None,
        "mood_energy": latest_survey.mood_energy if latest_survey else None,
        "total_assessments": len(assessed_surveys),
        "open_alerts_count": len(open_alerts),
        "last_check_in": (
            last_assessment_dt.strftime("%Y-%m-%d %H:%M") if last_assessment_dt else "Never"
        ),
        "last_assessment_at": last_assessment_dt.isoformat() if last_assessment_dt else None,
        "last_activity_at": last_activity_dt.isoformat() if last_activity_dt else None,
        "days_since_update": days_since_update,
        "needs_recent_update": needs_recent_update,
        "requires_attention": requires_attention,
        "attention_reasons": attention_reasons,
    }


def get_counselor_alerts(
    db: Session, status: Optional[str] = None, counselor: Optional[User] = None
) -> List[CounselorAlertResponse]:
    """Fetches high-risk alert queue scoped to authorized counselor students."""
    authorized_ids = [s.id for s in _authorized_students_query(db, counselor).all()]
    if not authorized_ids:
        return []

    query = (
        db.query(CounselorAlert)
        .filter(CounselorAlert.student_id.in_(authorized_ids))
        .order_by(CounselorAlert.created_at.desc())
    )
    if status and status.upper() != "ALL":
        raw = status.strip()
        upper_map = {
            "NEW": ["NEW", "New Alert"],
            "NEW ALERT": ["NEW", "New Alert"],
            "IN_REVIEW": ["IN_REVIEW", "Under Review"],
            "UNDER REVIEW": ["IN_REVIEW", "Under Review"],
            "CONTACTED": ["CONTACTED", "Student Contacted", "Parent Contacted"],
            "STUDENT CONTACTED": ["Student Contacted", "CONTACTED"],
            "PARENT CONTACTED": ["Parent Contacted"],
            "FOLLOW-UP REQUIRED": ["Follow-up Required"],
            "MONITORING": ["Monitoring", "IN_REVIEW"],
            "RESOLVED": ["RESOLVED", "Resolved"],
        }
        matched = upper_map.get(raw.upper())
        if not matched:
            raise HTTPException(
                status_code=400,
                detail="Invalid alert status filter.",
            )
        query = query.filter(CounselorAlert.status.in_(matched))

    return [_serialize_alert(a) for a in query.all()]


def update_counselor_alert_status(
    db: Session,
    alert_id: int,
    payload: AlertStatusUpdateSchema,
    actor: User,
) -> CounselorAlertResponse:
    """Updates alert triage status, syncs student counselor_status, records case notes and audit trail."""
    alert = db.query(CounselorAlert).filter(CounselorAlert.id == alert_id).first()
    if not alert:
        raise HTTPException(status_code=404, detail="Alert not found.")
    if alert.student:
        _assert_counselor_student_access(actor, alert.student)

    counselor_display = (payload.counselor_name or "").strip() or actor.name
    now = datetime.now(timezone.utc)
    status_sync_map = {
        "NEW": "New Alert",
        "New Alert": "New Alert",
        "IN_REVIEW": "Under Review",
        "Under Review": "Under Review",
        "CONTACTED": "Student Contacted",
        "Student Contacted": "Student Contacted",
        "Parent Contacted": "Parent Contacted",
        "Follow-up Required": "Follow-up Required",
        "Monitoring": "Monitoring",
        "RESOLVED": "Resolved",
        "Resolved": "Resolved",
    }

    with db_transaction(db):
        alert.status = payload.status
        alert.updated_at = now
        if alert.student:
            alert.student.counselor_status = status_sync_map.get(payload.status, payload.status)

        if payload.note_content and payload.note_content.strip():
            note = CounselorNote(
                alert_id=alert.id,
                counselor_name=counselor_display,
                note_content=payload.note_content.strip(),
                action_taken=(payload.action_taken or "").strip() or f"Status set to {alert.status}",
                created_at=now,
            )
            db.add(note)

        record_audit_log(
            db,
            actor=actor,
            action="UPDATE_ALERT_STATUS",
            target_type="counselor_alert",
            target_id=alert.id,
            details=f"status={alert.status}",
        )

    db.refresh(alert)
    student_name = alert.student.user.name if (alert.student and alert.student.user) else "Student"
    live_hub.publish(
        "alert_updated",
        f"Alert for {student_name} updated to {alert.status}",
        student_id=alert.student_id,
    )
    return _serialize_alert(alert)


def update_student_counselor_status(
    db: Session,
    student_id: int,
    payload: StudentCounselorStatusUpdateSchema,
    actor: User,
) -> Dict[str, Any]:
    """Updates a student's centralized counselor tracking status and logs audit entry."""
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    _assert_counselor_student_access(actor, student)

    now = datetime.now(timezone.utc)
    with db_transaction(db):
        student.counselor_status = payload.counselor_status
        if payload.note_content and payload.note_content.strip():
            comm = CounselorCommunication(
                student_id=student.id,
                alert_id=student.alerts[0].id if student.alerts else None,
                counselor_name=actor.name,
                channel="Portal",
                summary=payload.note_content.strip(),
                action_taken=(payload.action_taken or "").strip()
                or f"Counselor status set to {payload.counselor_status}",
                created_at=now,
            )
            db.add(comm)
        record_audit_log(
            db,
            actor=actor,
            action="UPDATE_STUDENT_STATUS",
            target_type="student",
            target_id=student.id,
            details=f"counselor_status={student.counselor_status}",
        )

    db.refresh(student)
    student_name = student.user.name if student.user else student.student_id_number
    live_hub.publish(
        "status_updated",
        f"{student_name} status marked {student.counselor_status}",
        student_id=student.id,
    )
    return _compute_student_monitoring(student)


def log_call_action(
    db: Session,
    student_id: int,
    payload: CallLogCreateSchema,
    actor: User,
) -> Dict[str, Any]:
    """
    Validates contact number and records an intentional counselor click-to-call outreach attempt
    in communications & audit logs. Never initiates calls automatically.
    """
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    _assert_counselor_student_access(actor, student)

    raw_number = (
        (payload.phone_number or "").strip()
        or (student.phone if payload.target == "student" else student.parent_contact)
        or ""
    ).strip()

    if not raw_number or not PHONE_REGEX.match(raw_number):
        raise HTTPException(
            status_code=400,
            detail=f"No valid {payload.target} contact number is on file.",
        )

    sanitized_tel = re.sub(r"[^\d+]", "", raw_number)
    now = datetime.now(timezone.utc)
    target_label = "Student" if payload.target == "student" else "Parent / Guardian"
    new_status = "Student Contacted" if payload.target == "student" else "Parent Contacted"

    with db_transaction(db):
        comm = CounselorCommunication(
            student_id=student.id,
            alert_id=student.alerts[0].id if student.alerts else None,
            counselor_name=actor.name,
            channel="Phone" if payload.target == "student" else "Parent Outreach",
            summary=(
                (payload.notes or "").strip()
                or f"Initiated click-to-call outreach to {target_label} ({raw_number})."
            ),
            action_taken=f"{target_label} Call Logged",
            created_at=now,
        )
        db.add(comm)
        if payload.update_status:
            student.counselor_status = new_status
        record_audit_log(
            db,
            actor=actor,
            action="CLICK_TO_CALL_OUTREACH",
            target_type="student",
            target_id=student.id,
            details=f"target={payload.target}, number={raw_number}",
        )

    student_name = student.user.name if student.user else student.student_id_number
    live_hub.publish(
        "call_logged",
        f"{actor.name} initiated call to {target_label} for {student_name}",
        student_id=student.id,
    )
    return {
        "student_id": student.id,
        "target": payload.target,
        "phone_number": raw_number,
        "tel_uri": f"tel:{sanitized_tel}",
        "counselor_status": student.counselor_status,
    }


def log_student_communication(
    db: Session,
    student_id: int,
    payload: CounselorCommunicationCreateSchema,
    actor: User,
) -> CounselorCommunicationResponse:
    """Logs a counselor communication / follow-up entry directly against a student profile."""
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    _assert_counselor_student_access(actor, student)

    now = datetime.now(timezone.utc)
    with db_transaction(db):
        comm = CounselorCommunication(
            student_id=student.id,
            alert_id=student.alerts[0].id if student.alerts else None,
            counselor_name=actor.name,
            channel=payload.channel,
            summary=payload.summary.strip(),
            action_taken=(payload.action_taken or "").strip() or "Follow-up Logged",
            follow_up_date=(payload.follow_up_date or "").strip() or None,
            created_at=now,
        )
        db.add(comm)
        if payload.counselor_status:
            student.counselor_status = payload.counselor_status
        db.flush()
        record_audit_log(
            db,
            actor=actor,
            action="LOG_COMMUNICATION",
            target_type="student",
            target_id=student.id,
            details=f"channel={comm.channel}",
        )

    db.refresh(comm)
    student_name = student.user.name if student.user else student.student_id_number
    live_hub.publish(
        "communication_logged",
        f"{actor.name} logged {comm.channel} outreach with {student_name}",
        student_id=student.id,
    )

    return CounselorCommunicationResponse(
        id=comm.id,
        source_type="communication",
        counselor_name=comm.counselor_name,
        channel=comm.channel,
        summary=comm.summary,
        action_taken=comm.action_taken,
        follow_up_date=comm.follow_up_date,
        alert_id=comm.alert_id,
        created_at=comm.created_at,
    )


def get_filter_options(db: Session, counselor: Optional[User] = None) -> Dict[str, Any]:
    """Returns distinct registered departments and semesters for filter dropdowns."""
    students = _authorized_students_query(db, counselor).all()
    departments = sorted({(s.department or "General").strip() for s in students if s.department})
    semesters = sorted(
        {
            s.semester or max(1, ((s.year_of_study or 1) * 2) - 1)
            for s in students
        }
    )
    return {"departments": departments, "semesters": semesters}


def list_monitored_students(
    db: Session,
    counselor: Optional[User] = None,
    risk_filter: Optional[str] = None,
    status_filter: Optional[str] = None,
    department: Optional[str] = None,
    semester: Optional[int] = None,
    usn: Optional[str] = None,
    name: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    attention_only: bool = False,
    stale_only: bool = False,
    stale_days: int = 7,
    search: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Returns centralized live monitoring roster with advanced search and filtering."""
    parsed_from = _parse_iso_date(date_from, "date_from")
    parsed_to = _parse_iso_date(date_to, "date_to")

    students = _authorized_students_query(db, counselor).order_by(StudentProfile.id.desc()).all()
    results: List[Dict[str, Any]] = []

    for s in students:
        row = _compute_student_monitoring(s, stale_days=stale_days)

        if risk_filter and risk_filter.upper() != "ALL":
            if row["latest_risk_level"].upper() != risk_filter.strip().upper():
                continue

        if status_filter and status_filter.upper() != "ALL":
            if row["counselor_status"].upper() != status_filter.strip().upper():
                continue

        if department and department.strip().upper() != "ALL":
            if department.strip().lower() not in (row["department"] or "").lower():
                continue

        if semester is not None and semester > 0:
            if int(row["semester"]) != int(semester):
                continue

        if usn and usn.strip():
            if usn.strip().lower() not in (row["usn"] or "").lower():
                continue

        if name and name.strip():
            if name.strip().lower() not in (row["name"] or "").lower():
                continue

        if parsed_from is not None or parsed_to is not None:
            survey_dates = [
                _as_utc(sur.created_at).date()
                for sur in (s.surveys or [])
                if sur.created_at is not None
            ]
            matched_date = any(
                (parsed_from is None or d >= parsed_from)
                and (parsed_to is None or d <= parsed_to)
                for d in survey_dates
            )
            if not matched_date:
                continue

        if attention_only and not row["requires_attention"]:
            continue

        if stale_only and not row["needs_recent_update"]:
            continue

        if search and search.strip():
            q = search.strip().lower()
            haystack = " ".join(
                [
                    row["name"] or "",
                    row["email"] or "",
                    row["usn"] or "",
                    row["department"] or "",
                    row["phone"] or "",
                    row["parent_contact"] or "",
                ]
            ).lower()
            if q not in haystack:
                continue

        results.append(row)

    results.sort(
        key=lambda r: (
            1 if r["requires_attention"] else 0,
            r["latest_risk_score_value"] if r["latest_risk_score_value"] is not None else -1.0,
            r["last_activity_at"] or "",
        ),
        reverse=True,
    )
    return results


def get_student_detail_profile(
    db: Session, student_id: int, stale_days: int = 7, counselor: Optional[User] = None
) -> StudentDetailResponse:
    """Fetches complete individual student profile including all assessments, lifestyle, wellness, recommendations, and communications."""
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    _assert_counselor_student_access(counselor, student)
    if counselor is not None:
        record_audit_log(
            db,
            actor=counselor,
            action="VIEW_STUDENT_PROFILE",
            target_type="student",
            target_id=student.id,
            commit=True,
        )

    monitoring = _compute_student_monitoring(student, stale_days=stale_days)
    surveys = student.surveys or []
    latest_survey = surveys[0] if surveys else None
    latest_assessment = latest_survey.assessment if (latest_survey and latest_survey.assessment) else None

    latest_resp = (
        build_assessment_response(latest_survey, latest_assessment)
        if (latest_survey and latest_assessment)
        else None
    )

    assessments_resp: List[AssessmentRecordResponse] = []
    for sur in surveys:
        ass = sur.assessment
        if not ass:
            continue
        drivers = json.loads(ass.top_drivers) if ass.top_drivers else []
        protective = json.loads(ass.protective_factors) if ass.protective_factors else []
        assessments_resp.append(
            AssessmentRecordResponse(
                assessment_id=ass.id,
                survey_id=sur.id,
                created_at=sur.created_at,
                risk_score=ass.risk_score,
                risk_level=ass.risk_level,
                risk_color=ass.risk_color,
                model_used=ass.model_version,
                primary_drivers=drivers,
                protective_factors=protective,
                gpa=sur.gpa,
                study_hours_per_day=sur.study_hours_per_day,
                academic_workload=sur.academic_workload,
                exam_pressure=sur.exam_pressure,
                attendance_percentage=sur.attendance_percentage,
                sleep_hours_per_night=sur.sleep_hours_per_night,
                sleep_quality=sur.sleep_quality,
                screen_time_hours=sur.screen_time_hours,
                exercise_days=sur.exercise_days,
                social_support=sur.social_support,
                mood_energy=sur.mood_energy,
                self_reported_stress=sur.self_reported_stress,
                feeling_overwhelmed=sur.feeling_overwhelmed,
                notes=sur.notes,
            )
        )

    history_resp = [survey_to_history_item(s) for s in reversed(surveys)]
    alerts_resp = [_serialize_alert(a) for a in (student.alerts or [])]

    comms_resp: List[CounselorCommunicationResponse] = []
    for c in (student.communications or []):
        comms_resp.append(
            CounselorCommunicationResponse(
                id=c.id,
                source_type="communication",
                counselor_name=c.counselor_name,
                channel=c.channel,
                summary=c.summary,
                action_taken=c.action_taken,
                follow_up_date=c.follow_up_date,
                alert_id=c.alert_id,
                created_at=c.created_at,
            )
        )

    for a in (student.alerts or []):
        for n in (a.notes or []):
            comms_resp.append(
                CounselorCommunicationResponse(
                    id=n.id,
                    source_type="alert_note",
                    counselor_name=n.counselor_name,
                    channel="Alert Triage",
                    summary=n.note_content,
                    action_taken=n.action_taken,
                    follow_up_date=None,
                    alert_id=a.id,
                    created_at=n.created_at,
                )
            )

    comms_resp.sort(key=lambda item: _as_utc(item.created_at) or datetime.min.replace(tzinfo=timezone.utc), reverse=True)

    return StudentDetailResponse(
        id=student.id,
        name=monitoring["name"],
        email=monitoring["email"],
        usn=monitoring["usn"],
        student_id_number=monitoring["student_id_number"],
        department=monitoring["department"],
        year_of_study=monitoring["year_of_study"],
        semester=monitoring["semester"],
        phone=monitoring["phone"],
        parent_contact=monitoring["parent_contact"],
        counselor_status=monitoring["counselor_status"],
        latest_risk_level=monitoring["latest_risk_level"],
        latest_risk_score=monitoring["latest_risk_score_value"],
        previous_risk_score=monitoring["previous_risk_score"],
        risk_delta=monitoring["risk_delta"],
        risk_trend=monitoring["risk_trend"],
        last_assessment_at=latest_survey.created_at if latest_survey else None,
        last_activity_at=student.last_activity_at or (student.user.last_login_at if student.user else None),
        days_since_update=monitoring["days_since_update"],
        needs_recent_update=monitoring["needs_recent_update"],
        requires_attention=monitoring["requires_attention"],
        attention_reasons=monitoring["attention_reasons"],
        latest_assessment=latest_resp,
        assessments=assessments_resp,
        history=history_resp,
        alerts=alerts_resp,
        communications=comms_resp,
    )


def get_cohort_summary(
    db: Session, stale_days: int = 7, counselor: Optional[User] = None
) -> CohortStatsResponse:
    """Computes genuine cohort-level KPIs, attention/overdue counts, and department breakdown."""
    students = _authorized_students_query(db, counselor).all()
    student_ids = [s.id for s in students]
    total_students = len(students)

    low_count = 0
    mod_count = 0
    high_count = 0
    attention_count = 0
    overdue_count = 0
    total_stress = 0.0
    total_sleep = 0.0
    total_burnout = 0.0
    assessed_count = 0
    dept_stats: Dict[str, Dict[str, int]] = {}

    for s in students:
        monitoring = _compute_student_monitoring(s, stale_days=stale_days)
        if monitoring["requires_attention"]:
            attention_count += 1
        if monitoring["needs_recent_update"]:
            overdue_count += 1

        dept = s.department or "General"
        if dept not in dept_stats:
            dept_stats[dept] = {"total": 0, "high_risk": 0, "moderate_risk": 0, "low_risk": 0}
        dept_stats[dept]["total"] += 1

        if s.surveys:
            latest_survey = s.surveys[0]
            latest_assessment = latest_survey.assessment
            if latest_assessment:
                assessed_count += 1
                total_stress += latest_survey.self_reported_stress
                total_sleep += latest_survey.sleep_hours_per_night
                total_burnout += latest_assessment.risk_score

                if latest_assessment.risk_level == "High":
                    high_count += 1
                    dept_stats[dept]["high_risk"] += 1
                elif latest_assessment.risk_level == "Moderate":
                    mod_count += 1
                    dept_stats[dept]["moderate_risk"] += 1
                else:
                    low_count += 1
                    dept_stats[dept]["low_risk"] += 1

    active_alerts = (
        db.query(CounselorAlert)
        .filter(
            CounselorAlert.student_id.in_(student_ids) if student_ids else False,
            CounselorAlert.status.in_(["NEW", "IN_REVIEW", "New Alert", "Under Review", "Follow-up Required"]),
        )
        .count()
        if student_ids
        else 0
    )

    avg_stress = round(total_stress / assessed_count, 1) if assessed_count > 0 else 0.0
    avg_sleep = round(total_sleep / assessed_count, 1) if assessed_count > 0 else 0.0
    avg_burnout = round(total_burnout / assessed_count, 1) if assessed_count > 0 else 0.0

    return CohortStatsResponse(
        total_students=total_students,
        assessed_students=assessed_count,
        low_risk_count=low_count,
        moderate_risk_count=mod_count,
        high_risk_count=high_count,
        active_alerts=active_alerts,
        attention_required_count=attention_count,
        overdue_updates_count=overdue_count,
        average_stress=avg_stress,
        average_sleep=avg_sleep,
        average_burnout_score=avg_burnout,
        department_breakdown=dept_stats,
    )


def _evaluate_student_monitoring_compliance(
    student: StudentProfile,
    counselor_msg_count: int = 0,
    last_counselor_msg_at: Optional[datetime] = None,
    stale_days: int = 7,
) -> Dict[str, Any]:
    """Evaluates whether an assigned student is being actively and properly monitored."""
    m = _compute_student_monitoring(student, stale_days=stale_days)
    open_statuses = {"NEW", "IN_REVIEW", "New Alert", "Under Review", "Follow-up Required"}
    open_alerts = [a for a in (student.alerts or []) if a.status in open_statuses]
    unreviewed_alerts = [
        a
        for a in open_alerts
        if a.status in ("NEW", "New Alert") and len(a.notes or []) == 0
    ]

    comms = student.communications or []
    alert_notes = [n for a in (student.alerts or []) for n in (a.notes or [])]
    followups = student.follow_ups or []
    interventions = student.wellbeing_interventions or []
    pending_support = [
        sr
        for sr in (student.support_requests or [])
        if sr.status in ("Pending", "New")
    ]

    outreach_count = (
        len(comms) + len(alert_notes) + len(followups) + len(interventions) + counselor_msg_count
    )

    outreach_dates = [
        _as_utc(d)
        for d in (
            [c.created_at for c in comms]
            + [n.created_at for n in alert_notes]
            + [f.created_at for f in followups]
            + [w.created_at for w in interventions]
            + ([last_counselor_msg_at] if last_counselor_msg_at else [])
        )
        if d is not None
    ]
    last_outreach_dt = max(outreach_dates) if outreach_dates else None

    counselor_status = student.counselor_status or "Pending"
    monitoring_gaps: List[str] = []

    if unreviewed_alerts:
        monitoring_gaps.append(
            f"{len(unreviewed_alerts)} new risk alert(s) awaiting counselor triage/note"
        )
    if (
        m["latest_risk_level"] == "High"
        and counselor_status == "Pending"
        and outreach_count == 0
    ):
        monitoring_gaps.append("High-risk student still Pending with no outreach logged")
    elif (
        m["requires_attention"]
        and counselor_status == "Pending"
        and outreach_count == 0
        and not unreviewed_alerts
    ):
        monitoring_gaps.append("Flagged student awaiting initial counselor contact")
    if (
        m["needs_recent_update"]
        and bool(student.surveys)
        and counselor_status in ("Pending", "")
        and outreach_count == 0
    ):
        monitoring_gaps.append("Overdue check-in with no counselor follow-up")
    if pending_support:
        monitoring_gaps.append(
            f"{len(pending_support)} open support request(s) awaiting response"
        )

    is_properly_monitored = len(monitoring_gaps) == 0
    if is_properly_monitored:
        if outreach_count > 0:
            monitoring_note = f"Monitored ({outreach_count} outreach/note action(s), status: {counselor_status})"
        elif counselor_status != "Pending":
            monitoring_note = f"Active oversight (status: {counselor_status})"
        else:
            monitoring_note = "Up to date (low risk / no pending actions)"
    else:
        monitoring_note = "; ".join(monitoring_gaps)

    return {
        "student_id": student.id,
        "name": m["name"],
        "usn": m["usn"],
        "department": m["department"],
        "year_of_study": m["year_of_study"],
        "semester": m["semester"],
        "phone": m["phone"],
        "latest_risk_level": m["latest_risk_level"],
        "latest_risk_score": m["latest_risk_score_value"],
        "counselor_status": counselor_status,
        "requires_attention": m["requires_attention"],
        "needs_recent_update": m["needs_recent_update"],
        "open_alerts_count": len(open_alerts),
        "outreach_count": outreach_count,
        "last_outreach_at": last_outreach_dt.isoformat() if last_outreach_dt else None,
        "last_check_in_at": m["last_assessment_at"],
        "is_properly_monitored": is_properly_monitored,
        "monitoring_gaps": monitoring_gaps,
        "monitoring_note": monitoring_note,
    }


def get_admin_counselor_monitoring(
    db: Session,
    stale_days: int = 7,
) -> Dict[str, Any]:
    """
    Administrator oversight report: lists every counselor, how many students are assigned
    to each counselor, and whether each student is being properly monitored.
    """
    counselors = (
        db.query(User)
        .filter(User.role == "counselor", User.is_active.is_(True))
        .order_by(User.name.asc())
        .all()
    )
    all_students = db.query(StudentProfile).order_by(StudentProfile.id.desc()).all()

    conversations = db.query(Conversation).all()
    conv_msg_stats: Dict[int, Dict[str, Any]] = {}
    for conv in conversations:
        c_msgs = [m for m in (conv.messages or []) if m.sender_role == "counselor"]
        conv_msg_stats[conv.student_id] = {
            "count": len(c_msgs),
            "last_at": max((m.created_at for m in c_msgs), default=None),
        }

    counselor_reports: List[Dict[str, Any]] = []
    total_assigned = 0
    total_properly_monitored = 0
    total_gaps = 0
    compliant_counselors = 0
    counselors_with_gaps = 0

    for c in counselors:
        assigned = [s for s in all_students if s.assigned_counselor_id == c.id]
        student_rows = []
        for s in assigned:
            msg_info = conv_msg_stats.get(s.id, {"count": 0, "last_at": None})
            student_rows.append(
                _evaluate_student_monitoring_compliance(
                    s,
                    counselor_msg_count=msg_info["count"],
                    last_counselor_msg_at=msg_info["last_at"],
                    stale_days=stale_days,
                )
            )

        assigned_count = len(student_rows)
        monitored_ok = sum(1 for r in student_rows if r["is_properly_monitored"])
        gap_count = assigned_count - monitored_ok
        high_risk_count = sum(1 for r in student_rows if r["latest_risk_level"] == "High")
        attention_count = sum(1 for r in student_rows if r["requires_attention"])
        open_alerts_count = sum(r["open_alerts_count"] for r in student_rows)
        total_outreach = sum(r["outreach_count"] for r in student_rows)
        compliance_rate = (
            round((monitored_ok / assigned_count) * 100.0, 1)
            if assigned_count > 0
            else 100.0
        )

        if assigned_count == 0:
            verdict = "No Students Assigned"
            compliant_counselors += 1
        elif gap_count == 0:
            verdict = "Monitoring Properly"
            compliant_counselors += 1
        else:
            verdict = "Monitoring Gaps"
            counselors_with_gaps += 1

        total_assigned += assigned_count
        total_properly_monitored += monitored_ok
        total_gaps += gap_count

        counselor_reports.append(
            {
                "counselor_id": c.id,
                "name": c.name,
                "email": c.email,
                "last_login_at": c.last_login_at.isoformat() if c.last_login_at else None,
                "assigned_students_count": assigned_count,
                "properly_monitored_count": monitored_ok,
                "gap_students_count": gap_count,
                "high_risk_count": high_risk_count,
                "attention_required_count": attention_count,
                "open_alerts_count": open_alerts_count,
                "total_outreach_actions": total_outreach,
                "compliance_rate": compliance_rate,
                "monitoring_verdict": verdict,
                "students": student_rows,
            }
        )

    unassigned = [s for s in all_students if s.assigned_counselor_id is None]
    unassigned_rows = [
        {
            "student_id": s.id,
            "name": s.user.name if s.user else s.student_id_number,
            "usn": s.student_id_number,
            "department": s.department or "General",
            "year_of_study": s.year_of_study,
            "semester": s.semester,
        }
        for s in unassigned
    ]

    return {
        "total_counselors": len(counselor_reports),
        "compliant_counselors": compliant_counselors,
        "counselors_with_gaps": counselors_with_gaps,
        "total_assigned_students": total_assigned,
        "total_unassigned_students": len(unassigned_rows),
        "total_properly_monitored": total_properly_monitored,
        "total_monitoring_gaps": total_gaps,
        "counselors": counselor_reports,
        "unassigned_students": unassigned_rows,
    }
