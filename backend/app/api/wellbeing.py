"""
api/wellbeing.py
Student Quick Wellbeing Check-In & Counselor Wellness Activity Endpoints.
"""

from typing import List
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..core.security import require_role
from ..database import get_db
from ..models import User
from ..schemas import (
    AdditionalReportRequestSchema,
    SupportRequestCreateSchema,
    SupportRequestResponse,
    SupportRequestUpdateSchema,
    WeeklyCadenceStatusResponse,
    WellbeingCheckInCreateSchema,
    WellbeingCheckInResponse,
    WellbeingFrequencyUpdateSchema,
    WellbeingReportCreateSchema,
    WellbeingReportResponse,
)
from ..services.wellbeing_report_service import (
    create_standalone_support_request,
    get_counselor_student_wellbeing_profile,
    get_counselor_wellbeing_dashboard,
    get_student_weekly_cadence,
    list_student_reports_and_progress,
    request_additional_student_report,
    submit_wellbeing_report,
    update_support_request_and_intervene,
    update_wellbeing_frequency,
)
from ..services.wellbeing_service import (
    get_counselor_wellness_activity,
    list_my_wellbeing_checkins,
    submit_wellbeing_checkin,
)

router = APIRouter(tags=["Wellbeing Activity"])


@router.post("/api/wellbeing/checkin", response_model=WellbeingCheckInResponse)
def student_wellbeing_checkin(
    payload: WellbeingCheckInCreateSchema,
    current_user: User = Depends(require_role("student")),
    db: Session = Depends(get_db),
):
    return submit_wellbeing_checkin(db, current_user, payload)


@router.get("/api/wellbeing/my", response_model=List[WellbeingCheckInResponse])
def student_wellbeing_history(
    current_user: User = Depends(require_role("student")),
    db: Session = Depends(get_db),
):
    return list_my_wellbeing_checkins(db, current_user)


@router.get("/api/counselor/wellness-activity")
def counselor_wellness_activity(
    stale_days: int = Query(7, ge=1, le=90),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    return get_counselor_wellness_activity(db, current_user, stale_days=stale_days)


# =========================================================================
# STRUCTURED 5-SECTION STUDENT WELLBEING & PROGRESS MONITORING ENDPOINTS
# =========================================================================

@router.post("/api/wellbeing/reports", response_model=WellbeingReportResponse)
def student_submit_wellbeing_report(
    payload: WellbeingReportCreateSchema,
    current_user: User = Depends(require_role("student")),
    db: Session = Depends(get_db),
):
    """Submits a structured 5-section Student Wellbeing & Progress Report."""
    return submit_wellbeing_report(db, current_user, payload)


@router.get("/api/wellbeing/reports/my")
def student_get_reports_and_progress(
    current_user: User = Depends(require_role("student")),
    db: Session = Depends(get_db),
):
    """Returns student's cadence status, previous reports, progress comparisons, and support requests."""
    return list_student_reports_and_progress(db, current_user)


@router.get("/api/wellbeing/reports/status", response_model=WeeklyCadenceStatusResponse)
def student_weekly_cadence_status(
    current_user: User = Depends(require_role("student")),
    db: Session = Depends(get_db),
):
    return get_student_weekly_cadence(db, current_user)


@router.post("/api/wellbeing/support-requests", response_model=SupportRequestResponse)
def student_request_support(
    payload: SupportRequestCreateSchema,
    current_user: User = Depends(require_role("student")),
    db: Session = Depends(get_db),
):
    """Independent Request Counselor Support button outside the weekly report form."""
    return create_standalone_support_request(db, current_user, payload)


@router.get("/api/counselor/wellbeing/dashboard")
def counselor_wellbeing_monitoring_dashboard(
    stale_days: int = Query(7, ge=1, le=90),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Counselor Wellbeing Monitoring dashboard with 5 support-management categories and reports feed."""
    return get_counselor_wellbeing_dashboard(db, current_user, stale_days=stale_days)


@router.get("/api/counselor/wellbeing/student/{student_id}")
def counselor_student_wellbeing_detail(
    student_id: int,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Complete wellbeing profile, side-by-side historical comparison, support requests & interventions."""
    return get_counselor_student_wellbeing_profile(db, current_user, student_id)


@router.post("/api/counselor/wellbeing/request-report/{student_id}")
def counselor_request_additional_report(
    student_id: int,
    payload: AdditionalReportRequestSchema,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Requests an additional follow-up wellbeing report from an assigned student."""
    return request_additional_student_report(db, current_user, student_id, payload)


@router.patch("/api/counselor/wellbeing/support-requests/{support_request_id}", response_model=SupportRequestResponse)
def counselor_intervene_support_request(
    support_request_id: int,
    payload: SupportRequestUpdateSchema,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Updates support request status, records confidential intervention notes, and sets follow-up date."""
    return update_support_request_and_intervene(db, current_user, support_request_id, payload)


@router.patch("/api/wellbeing/settings/frequency")
def configure_wellbeing_frequency(
    payload: WellbeingFrequencyUpdateSchema,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Configures weekly submission cadence days (per student or across authorized students)."""
    return update_wellbeing_frequency(db, current_user, payload)
