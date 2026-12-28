"""
services/wellbeing_report_service.py
Comprehensive Student Wellbeing & Progress Monitoring System:
- Structured 5-Section Weekly Wellbeing Reports (Emotional, Academic, Lifestyle, Personal, Support)
- Weekly Cadence Status, Configurable Frequency & Counselor Additional Report Requests
- Student Progress Tracking & Evidence-Based Historical Report Comparisons
- Counselor Wellbeing Monitoring Dashboard (5 support-management categories, real-time updates)
- Counselor Support Requests & Complete Intervention History + Persistent Notifications
"""

from datetime import datetime, timedelta, timezone
import json
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from ..core.live_events import live_hub
from ..database import db_transaction
from ..models import (
    CounselorCommunication,
    FollowUpSchedule,
    StudentProfile,
    SupportRequest,
    User,
    WellbeingIntervention,
    WellbeingReport,
)
from ..schemas import (
    AdditionalReportRequestSchema,
    ReportComparisonResponse,
    SupportRequestCreateSchema,
    SupportRequestResponse,
    SupportRequestUpdateSchema,
    WeeklyCadenceStatusResponse,
    WellbeingFrequencyUpdateSchema,
    WellbeingInterventionResponse,
    WellbeingReportCreateSchema,
    WellbeingReportResponse,
)
from .audit_service import record_audit_log
from .counselor_service import _assert_counselor_student_access, _authorized_students_query
from .notification_service import create_notification

NO_SUPPORT_OPTIONS = {"I am doing fine currently."}


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _loads_list(raw: Optional[str]) -> List[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        return [str(x) for x in parsed] if isinstance(parsed, list) else []
    except Exception:
        return []


def _lifestyle_highlights(r: WellbeingReport) -> List[str]:
    """Identifies lifestyle areas where supportive guidance may help—never medical conclusions."""
    hints: List[str] = []
    if r.sleep_hours < 6.5 or r.sleep_quality_rating == "Poor":
        hints.append("Sleep rest & circadian wind-down support may be helpful")
    if r.meal_regularity != "Regular":
        hints.append("Routine meal regularity support suggested")
    if r.physical_activity_level == "Low (0-1 days)":
        hints.append("Light regular physical movement may support energy")
    if r.daily_screen_time_hours >= 8.0:
        hints.append("Reducing late-evening screen exposure may help rest")
    if r.social_interaction_level == "Limited":
        hints.append("Peer or campus community connection opportunities recommended")
    if r.routine_consistency == "Disrupted":
        hints.append("Weekly routine anchoring support recommended")
    return hints


def _classify_report(payload: WellbeingReportCreateSchema) -> tuple[bool, str, str]:
    """
    Determines whether support was requested and assigns non-diagnostic
    support-management category & status.
    """
    active_support_opts = [o for o in payload.support_options if o not in NO_SUPPORT_OPTIONS]
    support_requested = bool(
        active_support_opts
        or payload.wants_counselor_discussion
        or (payload.private_message_to_counselor and payload.private_message_to_counselor.strip())
    )

    has_difficulties = (
        payload.stress_level >= 7
        or payload.motivation_level <= 4
        or payload.concentration_difficulty in ("Moderate", "Severe")
        or payload.assignment_completion_status in ("Significant Backlog", "At Risk")
        or payload.academic_workload_level in ("High", "Overwhelming")
        or payload.sleep_quality_rating == "Poor"
        or payload.attendance_difficulty == "Frequent"
        or len(payload.personal_concerns) > 0
    )

    if support_requested:
        return True, "New Request", "Support Requested"
    if has_difficulties:
        return False, "Under Review", "Needs Attention"
    return False, "Resolved", "Doing Well"


def _serialize_report(r: WellbeingReport) -> WellbeingReportResponse:
    s = r.student
    u = s.user if s else None
    c = r.counselor
    return WellbeingReportResponse(
        id=r.id,
        student_id=r.student_id,
        student_name=u.name if u else (s.student_id_number if s else "Student"),
        usn=s.student_id_number if s else "",
        department=s.department if s else "",
        semester=s.semester if s else 0,
        counselor_id=r.counselor_id,
        counselor_name=c.name if c else None,
        emotional_state=r.emotional_state,
        stress_level=r.stress_level,
        motivation_level=r.motivation_level,
        concentration_difficulty=r.concentration_difficulty,
        loneliness_level=r.loneliness_level,
        daily_activity_interest=r.daily_activity_interest,
        wants_counselor_discussion=r.wants_counselor_discussion,
        emotional_private_note=r.emotional_private_note,
        subject_understanding_difficulty=r.subject_understanding_difficulty,
        assignment_completion_status=r.assignment_completion_status,
        exam_prep_difficulty=r.exam_prep_difficulty,
        academic_workload_level=r.academic_workload_level,
        attendance_difficulty=r.attendance_difficulty,
        time_management_rating=r.time_management_rating,
        project_practical_difficulty=r.project_practical_difficulty,
        academic_motivation=r.academic_motivation,
        academic_progress_satisfaction=r.academic_progress_satisfaction,
        biggest_academic_difficulties=_loads_list(r.biggest_academic_difficulties),
        sleep_hours=r.sleep_hours,
        sleep_quality_rating=r.sleep_quality_rating,
        meal_regularity=r.meal_regularity,
        appetite_changes=r.appetite_changes,
        physical_activity_level=r.physical_activity_level,
        daily_screen_time_hours=r.daily_screen_time_hours,
        social_interaction_level=r.social_interaction_level,
        energy_level=r.energy_level,
        routine_consistency=r.routine_consistency,
        personal_concerns=_loads_list(r.personal_concerns),
        social_support_availability=r.social_support_availability,
        personal_private_note=r.personal_private_note,
        support_options=_loads_list(r.support_options),
        private_message_to_counselor=r.private_message_to_counselor,
        support_requested=r.support_requested,
        support_status=r.support_status,
        management_category=r.management_category,
        is_requested_followup=r.is_requested_followup,
        lifestyle_support_highlights=_lifestyle_highlights(r),
        created_at=r.created_at,
    )


def _serialize_intervention(iv: WellbeingIntervention) -> WellbeingInterventionResponse:
    return WellbeingInterventionResponse(
        id=iv.id,
        student_id=iv.student_id,
        support_request_id=iv.support_request_id,
        report_id=iv.report_id,
        counselor_name=iv.counselor.name if iv.counselor else "Counselor",
        status_after=iv.status_after,
        action_type=iv.action_type,
        notes=iv.notes,
        follow_up_date=iv.follow_up_date,
        created_at=iv.created_at,
    )


def _serialize_support_request(sr: SupportRequest) -> SupportRequestResponse:
    s = sr.student
    u = s.user if s else None
    return SupportRequestResponse(
        id=sr.id,
        student_id=sr.student_id,
        student_name=u.name if u else (s.student_id_number if s else "Student"),
        usn=s.student_id_number if s else "",
        counselor_id=sr.counselor_id,
        counselor_name=sr.counselor.name if sr.counselor else None,
        report_id=sr.report_id,
        support_types=_loads_list(sr.support_types),
        message=sr.message,
        status=sr.status,
        follow_up_date=sr.follow_up_date,
        created_at=sr.created_at,
        updated_at=sr.updated_at,
        interventions=[_serialize_intervention(iv) for iv in (sr.interventions or [])],
    )


def _motivation_bucket(val: int) -> str:
    if val >= 8:
        return "High"
    if val >= 5:
        return "Moderate"
    return "Low"


def compare_reports(reports: List[WellbeingReport]) -> ReportComparisonResponse:
    """
    Compares latest and previous submitted WellbeingReports side-by-side.
    Never infers improvement from missing/unsubmitted reports.
    """
    if not reports:
        return ReportComparisonResponse(
            has_comparison=False,
            comparison_note="Submit your first Student Wellbeing & Progress Report to begin tracking progress.",
        )

    ordered = sorted(reports, key=lambda r: _as_utc(r.created_at) or datetime.min.replace(tzinfo=timezone.utc))
    latest = ordered[-1]

    areas_needing_support: List[str] = []
    if latest.academic_workload_level in ("High", "Overwhelming") or latest.assignment_completion_status in ("Significant Backlog", "At Risk"):
        areas_needing_support.append("Academic workload & assignment pacing")
    if latest.sleep_quality_rating == "Poor" or latest.sleep_hours < 6.0:
        areas_needing_support.append("Sleep quality & rest recovery")
    if latest.stress_level >= 7:
        areas_needing_support.append("Stress management")
    if latest.motivation_level <= 4 or latest.academic_motivation <= 4:
        areas_needing_support.append("Motivation & engagement")
    if latest.social_interaction_level == "Limited":
        areas_needing_support.append("Social connection & campus support")
    areas_needing_support.extend(_lifestyle_highlights(latest))
    areas_needing_support = list(dict.fromkeys(areas_needing_support))

    if len(ordered) < 2:
        return ReportComparisonResponse(
            has_comparison=False,
            latest_report_date=latest.created_at,
            areas_needing_support=areas_needing_support,
            comparison_note="Baseline wellbeing report recorded. A second report will unlock trend comparisons.",
        )

    prev = ordered[-2]
    prev_mot = _motivation_bucket(prev.motivation_level)
    lat_mot = _motivation_bucket(latest.motivation_level)

    metrics = [
        {
            "metric": "Academic Pressure",
            "previous": prev.academic_workload_level,
            "latest": latest.academic_workload_level,
        },
        {
            "metric": "Sleep Quality",
            "previous": f"{prev.sleep_quality_rating} ({prev.sleep_hours:.1f}h)",
            "latest": f"{latest.sleep_quality_rating} ({latest.sleep_hours:.1f}h)",
        },
        {
            "metric": "Motivation",
            "previous": f"{prev_mot} ({prev.motivation_level}/10)",
            "latest": f"{lat_mot} ({latest.motivation_level}/10)",
        },
        {
            "metric": "Social Interaction",
            "previous": prev.social_interaction_level,
            "latest": latest.social_interaction_level,
        },
        {
            "metric": "Stress Level",
            "previous": f"{prev.stress_level}/10",
            "latest": f"{latest.stress_level}/10",
        },
    ]

    areas_improved: List[str] = []
    workload_rank = {"Low": 1, "Moderate": 2, "High": 3, "Overwhelming": 4}
    sleep_rank = {"Poor": 1, "Fair": 2, "Improving": 3, "Good": 4}
    social_rank = {"Limited": 1, "Moderate": 2, "Improved": 3, "Strong": 4}

    if workload_rank.get(latest.academic_workload_level, 2) < workload_rank.get(prev.academic_workload_level, 2):
        areas_improved.append("Academic workload reduced")
    if sleep_rank.get(latest.sleep_quality_rating, 2) > sleep_rank.get(prev.sleep_quality_rating, 2) or (latest.sleep_hours - prev.sleep_hours >= 0.8):
        areas_improved.append("Sleep quality / duration improved")
    if latest.motivation_level > prev.motivation_level:
        areas_improved.append("Motivation improved")
    if social_rank.get(latest.social_interaction_level, 2) > social_rank.get(prev.social_interaction_level, 2):
        areas_improved.append("Social interaction increased")
    if latest.stress_level < prev.stress_level:
        areas_improved.append("Reported stress level decreased")

    return ReportComparisonResponse(
        has_comparison=True,
        previous_report_date=prev.created_at,
        latest_report_date=latest.created_at,
        metrics=metrics,
        areas_improved=areas_improved,
        areas_needing_support=areas_needing_support,
        comparison_note="Comparison reflects actual self-reported changes between your previous and latest submitted reports.",
    )


def submit_wellbeing_report(
    db: Session, student_user: User, payload: WellbeingReportCreateSchema
) -> WellbeingReportResponse:
    if not student_user.student_profile:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    student = student_user.student_profile
    now = datetime.now(timezone.utc)
    counselor_id = student.assigned_counselor_id

    support_requested, support_status, mgmt_cat = _classify_report(payload)
    was_followup_requested = bool(student.additional_report_requested)

    with db_transaction(db):
        report = WellbeingReport(
            student_id=student.id,
            counselor_id=counselor_id,
            emotional_state=payload.emotional_state,
            stress_level=payload.stress_level,
            motivation_level=payload.motivation_level,
            concentration_difficulty=payload.concentration_difficulty,
            loneliness_level=payload.loneliness_level,
            daily_activity_interest=payload.daily_activity_interest,
            wants_counselor_discussion=payload.wants_counselor_discussion,
            emotional_private_note=(payload.emotional_private_note or "").strip() or None,
            subject_understanding_difficulty=payload.subject_understanding_difficulty,
            assignment_completion_status=payload.assignment_completion_status,
            exam_prep_difficulty=payload.exam_prep_difficulty,
            academic_workload_level=payload.academic_workload_level,
            attendance_difficulty=payload.attendance_difficulty,
            time_management_rating=payload.time_management_rating,
            project_practical_difficulty=payload.project_practical_difficulty,
            academic_motivation=payload.academic_motivation,
            academic_progress_satisfaction=payload.academic_progress_satisfaction,
            biggest_academic_difficulties=json.dumps(payload.biggest_academic_difficulties),
            sleep_hours=payload.sleep_hours,
            sleep_quality_rating=payload.sleep_quality_rating,
            meal_regularity=payload.meal_regularity,
            appetite_changes=payload.appetite_changes,
            physical_activity_level=payload.physical_activity_level,
            daily_screen_time_hours=payload.daily_screen_time_hours,
            social_interaction_level=payload.social_interaction_level,
            energy_level=payload.energy_level,
            routine_consistency=payload.routine_consistency,
            personal_concerns=json.dumps(payload.personal_concerns),
            social_support_availability=payload.social_support_availability,
            personal_private_note=(payload.personal_private_note or "").strip() or None,
            support_options=json.dumps(payload.support_options),
            private_message_to_counselor=(payload.private_message_to_counselor or "").strip() or None,
            support_requested=support_requested,
            support_status=support_status,
            management_category=mgmt_cat,
            is_requested_followup=was_followup_requested,
            created_at=now,
            updated_at=now,
        )
        db.add(report)
        db.flush()

        student.last_activity_at = now
        student.additional_report_requested = False
        student.additional_report_request_note = None

        if support_requested:
            if student.counselor_status in ("Pending", "Resolved"):
                student.counselor_status = "Follow-up Required"
            sr = SupportRequest(
                student_id=student.id,
                counselor_id=counselor_id,
                report_id=report.id,
                support_types=json.dumps(payload.support_options),
                message=(payload.private_message_to_counselor or payload.emotional_private_note or "Support requested via Weekly Wellbeing Report").strip(),
                status="New Request",
                created_at=now,
                updated_at=now,
            )
            db.add(sr)

        if counselor_id:
            req_tag = " [Support Requested]" if support_requested else ""
            create_notification(
                db=db,
                user_id=counselor_id,
                category="wellness",
                title=f"Wellbeing Report: {student_user.name}{req_tag}",
                message=(
                    f"{student_user.name} ({student.student_id_number}) submitted a wellbeing report "
                    f"on {now.strftime('%b %d, %Y %H:%M UTC')}. Status: {mgmt_cat}."
                ),
                target_page="counselor:wellness",
                reference_type="wellbeing_report",
                reference_id=report.id,
            )

    db.refresh(report)
    live_hub.publish(
        "wellbeing_report_submitted",
        f"{student_user.name} ({student.student_id_number}) submitted Wellbeing Report ({mgmt_cat})",
        student_id=student.id,
    )
    return _serialize_report(report)


def create_standalone_support_request(
    db: Session, student_user: User, payload: SupportRequestCreateSchema
) -> SupportRequestResponse:
    if not student_user.student_profile:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    student = student_user.student_profile
    now = datetime.now(timezone.utc)
    counselor_id = student.assigned_counselor_id
    if not counselor_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You are not able to send this message because you are not assigned to any counselor.",
        )

    with db_transaction(db):
        sr = SupportRequest(
            student_id=student.id,
            counselor_id=counselor_id,
            report_id=None,
            support_types=json.dumps(payload.support_types or ["I want to speak with my counselor."]),
            message=payload.message.strip(),
            status="New Request",
            created_at=now,
            updated_at=now,
        )
        db.add(sr)
        db.flush()

        student.last_activity_at = now
        if student.counselor_status in ("Pending", "Resolved"):
            student.counselor_status = "Follow-up Required"

        if counselor_id:
            create_notification(
                db=db,
                user_id=counselor_id,
                category="wellness",
                title=f"Support Requested: {student_user.name}",
                message=f"{student_user.name} ({student.student_id_number}) requested counselor support: {payload.message.strip()[:120]}",
                target_page="counselor:wellness",
                reference_type="support_request",
                reference_id=sr.id,
            )

    db.refresh(sr)
    live_hub.publish(
        "support_requested",
        f"{student_user.name} ({student.student_id_number}) requested counselor support",
        student_id=student.id,
    )
    return _serialize_support_request(sr)


def get_student_weekly_cadence(db: Session, student_user: User) -> WeeklyCadenceStatusResponse:
    if not student_user.student_profile:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    student = student_user.student_profile
    freq = student.wellbeing_report_frequency_days or 7
    reports = (
        db.query(WellbeingReport)
        .filter(WellbeingReport.student_id == student.id)
        .order_by(WellbeingReport.created_at.desc())
        .all()
    )

    last_dt = _as_utc(reports[0].created_at) if reports else None
    now = datetime.now(timezone.utc)
    submitted_this_period = False
    next_dt = None
    if last_dt is not None:
        next_dt = last_dt + timedelta(days=freq)
        submitted_this_period = (now - last_dt) < timedelta(days=freq)

    if student.additional_report_requested:
        reminder = student.additional_report_request_note or "Your counselor requested an updated wellbeing & progress report."
    elif last_dt is None:
        reminder = "Welcome! Please complete your initial Student Wellbeing & Progress Report so your counselor can understand how best to support you."
    elif not submitted_this_period:
        reminder = f"Your weekly ({freq}-day) Student Wellbeing & Progress Report is due. Share how things are going."
    else:
        reminder = f"Latest report submitted. Next scheduled weekly report is recommended after {next_dt.strftime('%b %d, %Y')}, or submit anytime if things change."

    return WeeklyCadenceStatusResponse(
        frequency_days=freq,
        last_submitted_at=last_dt,
        next_recommended_at=next_dt,
        submitted_this_period=submitted_this_period,
        total_reports=len(reports),
        counselor_requested_additional=bool(student.additional_report_requested),
        additional_report_request_note=student.additional_report_request_note,
        reminder_message=reminder,
    )


def list_student_reports_and_progress(db: Session, student_user: User) -> Dict[str, Any]:
    if not student_user.student_profile:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    student = student_user.student_profile
    reports = (
        db.query(WellbeingReport)
        .filter(WellbeingReport.student_id == student.id)
        .order_by(WellbeingReport.created_at.desc())
        .all()
    )
    support_reqs = (
        db.query(SupportRequest)
        .filter(SupportRequest.student_id == student.id)
        .order_by(SupportRequest.created_at.desc())
        .all()
    )
    comparison = compare_reports(reports)
    cadence = get_student_weekly_cadence(db, student_user)
    return {
        "cadence": cadence.model_dump(),
        "comparison": comparison.model_dump(),
        "reports": [_serialize_report(r).model_dump() for r in reports],
        "support_requests": [_serialize_support_request(sr).model_dump() for sr in support_reqs],
    }


def update_wellbeing_frequency(
    db: Session, actor: User, payload: WellbeingFrequencyUpdateSchema
) -> Dict[str, Any]:
    with db_transaction(db):
        if payload.student_id is not None:
            student = db.query(StudentProfile).filter(StudentProfile.id == payload.student_id).first()
            if not student:
                raise HTTPException(status_code=404, detail="Student not found.")
            _assert_counselor_student_access(actor, student)
            student.wellbeing_report_frequency_days = payload.frequency_days
            updated_count = 1
        else:
            q = _authorized_students_query(db, actor)
            updated_count = q.update(
                {"wellbeing_report_frequency_days": payload.frequency_days},
                synchronize_session=False,
            )
        record_audit_log(
            db,
            actor=actor,
            action="UPDATE_WELLBEING_FREQUENCY",
            target_type="wellbeing_config",
            target_id=payload.student_id,
            details=f"frequency_days={payload.frequency_days}, updated_students={updated_count}",
        )
    return {"frequency_days": payload.frequency_days, "updated_students": int(updated_count)}


def request_additional_student_report(
    db: Session, counselor: User, student_id: int, payload: AdditionalReportRequestSchema
) -> Dict[str, Any]:
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    _assert_counselor_student_access(counselor, student)

    note_txt = (payload.note or "").strip() or f"{counselor.name} requested a follow-up wellbeing & progress report."
    with db_transaction(db):
        student.additional_report_requested = True
        student.additional_report_request_note = note_txt
        if student.user_id:
            create_notification(
                db=db,
                user_id=student.user_id,
                category="assessment",
                title="Follow-Up Wellbeing Report Requested",
                message=note_txt,
                target_page="wellbeing",
                reference_type="wellbeing_followup_request",
                reference_id=student.id,
            )
        record_audit_log(
            db,
            actor=counselor,
            action="REQUEST_ADDITIONAL_WELLBEING_REPORT",
            target_type="student",
            target_id=student.id,
            details=note_txt,
        )
    live_hub.publish("wellbeing_report_requested", f"Requested follow-up report for {student.student_id_number}", student_id=student.id)
    return {"student_id": student.id, "requested": True, "note": note_txt}


def update_support_request_and_intervene(
    db: Session,
    counselor: User,
    support_request_id: int,
    payload: SupportRequestUpdateSchema,
) -> SupportRequestResponse:
    sr = db.query(SupportRequest).filter(SupportRequest.id == support_request_id).first()
    if not sr:
        raise HTTPException(status_code=404, detail="Support request not found.")
    student = sr.student
    if student:
        _assert_counselor_student_access(counselor, student)

    now = datetime.now(timezone.utc)
    note_txt = (payload.notes or "").strip() or f"Support status updated to {payload.status}"

    with db_transaction(db):
        sr.status = payload.status
        sr.updated_at = now
        if payload.follow_up_date:
            sr.follow_up_date = payload.follow_up_date

        if sr.report:
            sr.report.support_status = payload.status
            if payload.status == "Resolved":
                sr.report.management_category = "Doing Well"
            elif payload.status in ("Follow-up Required", "Monitoring", "Under Review", "Student Contacted"):
                sr.report.management_category = "Follow-up Pending"

        iv = WellbeingIntervention(
            student_id=sr.student_id,
            support_request_id=sr.id,
            report_id=sr.report_id,
            counselor_id=counselor.id,
            status_after=payload.status,
            action_type=payload.action_type,
            notes=note_txt,
            follow_up_date=payload.follow_up_date,
            created_at=now,
        )
        db.add(iv)

        if student:
            student.counselor_status = payload.status if payload.status != "New Request" else "Under Review"
            db.add(
                CounselorCommunication(
                    student_id=student.id,
                    counselor_name=counselor.name,
                    channel="Portal",
                    summary=f"[{payload.action_type}] {note_txt}",
                    action_taken=f"Support {payload.status}",
                    follow_up_date=payload.follow_up_date,
                    created_at=now,
                )
            )
            if student.user_id:
                create_notification(
                    db=db,
                    user_id=student.user_id,
                    category="followup" if payload.follow_up_date else "general",
                    title=f"Counselor Support Update: {payload.status}",
                    message=f"{counselor.name} updated your support request ({payload.status}).",
                    target_page="wellbeing",
                    reference_type="support_request_update",
                    reference_id=sr.id,
                )

        record_audit_log(
            db,
            actor=counselor,
            action="SUPPORT_INTERVENTION",
            target_type="support_request",
            target_id=sr.id,
            details=f"status={payload.status}, action={payload.action_type}",
        )

    db.refresh(sr)
    live_hub.publish(
        "wellbeing_intervention_updated",
        f"Support request #{sr.id} -> {payload.status}",
        student_id=sr.student_id,
    )
    return _serialize_support_request(sr)


def get_counselor_wellbeing_dashboard(
    db: Session, counselor: User, stale_days: int = 7
) -> Dict[str, Any]:
    students = _authorized_students_query(db, counselor).all()
    now = datetime.now(timezone.utc)

    doing_well: List[Dict[str, Any]] = []
    needs_attention: List[Dict[str, Any]] = []
    support_requested_list: List[Dict[str, Any]] = []
    followup_pending_list: List[Dict[str, Any]] = []
    no_recent_update_list: List[Dict[str, Any]] = []
    improved_wellbeing_count = 0
    submitted_reports_count = 0
    reporting_difficulties_count = 0

    all_reports_feed: List[Dict[str, Any]] = []
    student_ids = [s.id for s in students]

    open_support_requests = (
        db.query(SupportRequest)
        .filter(SupportRequest.student_id.in_(student_ids) if student_ids else False)
        .order_by(SupportRequest.created_at.desc())
        .all()
    )
    pending_reqs_by_sid: Dict[int, List[SupportRequest]] = {}
    for sr in open_support_requests:
        if sr.status != "Resolved":
            pending_reqs_by_sid.setdefault(sr.student_id, []).append(sr)

    for s in students:
        reports = sorted(
            s.wellbeing_reports or [],
            key=lambda r: _as_utc(r.created_at) or datetime.min.replace(tzinfo=timezone.utc),
        )
        latest = reports[-1] if reports else None
        freq = stale_days or (s.wellbeing_report_frequency_days or 7)
        u_name = s.user.name if s.user else s.student_id_number
        comp = compare_reports(reports)

        if latest:
            submitted_reports_count += 1
            all_reports_feed.append(_serialize_report(latest).model_dump())

        if comp.has_comparison and len(comp.areas_improved) > 0:
            improved_wellbeing_count += 1

        days_since = (
            int((now - (_as_utc(latest.created_at) or now)).total_seconds() // 86400)
            if latest
            else None
        )
        has_open_req = bool(pending_reqs_by_sid.get(s.id))
        pending_fu = any(fu.status == "Pending" for fu in (s.follow_ups or []))

        if not latest or (days_since is not None and days_since >= freq):
            category = "No Recent Update"
        elif has_open_req or (latest and latest.support_requested and latest.support_status == "New Request"):
            category = "Support Requested"
        elif pending_fu or (latest and latest.support_status in ("Follow-up Required", "Under Review", "Student Contacted", "Monitoring")):
            category = "Follow-up Pending"
        elif latest and latest.management_category == "Needs Attention":
            category = "Needs Attention"
        else:
            category = "Doing Well"

        if latest and (latest.management_category in ("Needs Attention", "Support Requested") or len(comp.areas_needing_support) > 0):
            reporting_difficulties_count += 1

        card = {
            "student_id": s.id,
            "name": u_name,
            "usn": s.student_id_number,
            "department": s.department,
            "semester": s.semester,
            "phone": s.phone,
            "parent_contact": s.parent_contact,
            "category": category,
            "counselor_status": s.counselor_status,
            "latest_report_id": latest.id if latest else None,
            "latest_submitted_at": latest.created_at.isoformat() if latest else None,
            "emotional_state": latest.emotional_state if latest else "No Report",
            "stress_level": latest.stress_level if latest else None,
            "motivation_level": latest.motivation_level if latest else None,
            "support_requested": has_open_req or (latest.support_requested if latest else False),
            "private_message": latest.private_message_to_counselor if latest else None,
            "areas_improved": comp.areas_improved,
            "areas_needing_support": comp.areas_needing_support,
            "days_since_report": days_since,
        }

        if category == "Doing Well":
            doing_well.append(card)
        elif category == "Needs Attention":
            needs_attention.append(card)
        elif category == "Support Requested":
            support_requested_list.append(card)
        elif category == "Follow-up Pending":
            followup_pending_list.append(card)
        else:
            no_recent_update_list.append(card)

    all_reports_feed.sort(key=lambda r: r["created_at"], reverse=True)

    return {
        "summary": {
            "total_assigned_students": len(students),
            "submitted_reports_count": submitted_reports_count,
            "no_recent_report_count": len(no_recent_update_list),
            "reporting_difficulties_count": reporting_difficulties_count,
            "support_requested_count": len(support_requested_list),
            "followup_pending_count": len(followup_pending_list),
            "improved_wellbeing_count": improved_wellbeing_count,
        },
        "categories": {
            "doing_well": doing_well,
            "needs_attention": needs_attention,
            "support_requested": support_requested_list,
            "followup_pending": followup_pending_list,
            "no_recent_update": no_recent_update_list,
        },
        "support_requests": [_serialize_support_request(sr).model_dump() for sr in open_support_requests],
        "recent_reports": all_reports_feed[:30],
        "category_notice": "Support-management categories and lifestyle indicators guide outreach only and are not medical diagnoses. Missing reports are operational engagement gaps, never evidence of clinical improvement or distress.",
    }


def get_counselor_student_wellbeing_profile(
    db: Session, counselor: User, student_id: int
) -> Dict[str, Any]:
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")
    _assert_counselor_student_access(counselor, student)

    reports = (
        db.query(WellbeingReport)
        .filter(WellbeingReport.student_id == student.id)
        .order_by(WellbeingReport.created_at.desc())
        .all()
    )
    support_requests = (
        db.query(SupportRequest)
        .filter(SupportRequest.student_id == student.id)
        .order_by(SupportRequest.created_at.desc())
        .all()
    )
    interventions = (
        db.query(WellbeingIntervention)
        .filter(WellbeingIntervention.student_id == student.id)
        .order_by(WellbeingIntervention.created_at.desc())
        .all()
    )
    comparison = compare_reports(reports)

    return {
        "student": {
            "id": student.id,
            "name": student.user.name if student.user else student.student_id_number,
            "usn": student.student_id_number,
            "department": student.department,
            "semester": student.semester,
            "phone": student.phone,
            "parent_contact": student.parent_contact,
            "assigned_counselor_name": student.assigned_counselor.name if student.assigned_counselor else "Unassigned",
            "counselor_status": student.counselor_status,
            "additional_report_requested": bool(student.additional_report_requested),
        },
        "latest_report": _serialize_report(reports[0]).model_dump() if reports else None,
        "reports": [_serialize_report(r).model_dump() for r in reports],
        "comparison": comparison.model_dump(),
        "support_requests": [_serialize_support_request(sr).model_dump() for sr in support_requests],
        "interventions": [_serialize_intervention(iv).model_dump() for iv in interventions],
    }
