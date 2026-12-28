"""
api/counselor.py
Role-protected Counselor & Administrator Live Student Monitoring,
Advanced Search/Filters, Complete Student Profiles, Click-to-Call Outreach,
Audit Trail, and Case Management Endpoints.
"""

from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..core.live_events import live_hub
from ..core.security import require_role
from ..database import get_db
from ..models import User
from ..schemas import (
    AlertStatusUpdateSchema,
    AuditLogResponse,
    CallLogCreateSchema,
    CounselorAlertResponse,
    CounselorCommunicationCreateSchema,
    CounselorCommunicationResponse,
    StudentCounselorStatusUpdateSchema,
    StudentDetailResponse,
)
from ..services.audit_service import list_audit_logs
from ..services.counselor_service import (
    get_admin_counselor_monitoring,
    get_counselor_alerts,
    get_filter_options,
    get_student_detail_profile,
    list_monitored_students,
    log_call_action,
    log_student_communication,
    update_counselor_alert_status,
    update_student_counselor_status,
)

router = APIRouter(prefix="/api/counselor", tags=["Counselor Portal"])


@router.get("/live-status")
def get_live_monitoring_status(
    current_user: User = Depends(require_role("counselor", "admin")),
):
    """Returns monotonic event version and recent student/alert activity for auto-refresh."""
    return live_hub.snapshot()


@router.get("/filter-options")
def get_counselor_filter_options(
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Returns distinct registered departments and semesters for advanced filters."""
    return get_filter_options(db, counselor=current_user)


@router.get("/audit-logs", response_model=List[AuditLogResponse])
def get_counselor_audit_logs(
    limit: int = Query(50, ge=1, le=200),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Returns recent counselor audit trail entries."""
    return list_audit_logs(db, current_user, limit=limit)


@router.get("/alerts", response_model=List[CounselorAlertResponse])
def get_alerts(
    status: Optional[str] = Query(None, description="Filter by status"),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Fetches high-risk alert queue for counselor triage."""
    return get_counselor_alerts(db, status, counselor=current_user)


@router.patch("/alerts/{alert_id}/status", response_model=CounselorAlertResponse)
def update_alert_status(
    alert_id: int,
    payload: AlertStatusUpdateSchema,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Updates alert triage status and optionally records an intervention case note."""
    return update_counselor_alert_status(db, alert_id, payload, current_user)


@router.get("/students")
def list_students(
    risk_filter: Optional[str] = Query(None, description="Low, Moderate, High, Unassessed, or All"),
    status_filter: Optional[str] = Query(None, description="Counselor status filter"),
    department: Optional[str] = Query(None, description="Department name or All"),
    semester: Optional[int] = Query(None, ge=1, le=12, description="Semester number"),
    usn: Optional[str] = Query(None, description="Partial USN filter"),
    name: Optional[str] = Query(None, description="Partial student name filter"),
    date_from: Optional[str] = Query(None, description="Assessment date from (YYYY-MM-DD)"),
    date_to: Optional[str] = Query(None, description="Assessment date to (YYYY-MM-DD)"),
    attention_only: bool = Query(False, description="Only students requiring counselor attention"),
    stale_only: bool = Query(False, description="Only students missing recent wellness updates"),
    stale_days: int = Query(7, ge=1, le=90, description="Days threshold for recent update tracking"),
    search: Optional[str] = Query(None, description="Unified partial search across USN, name, dept, phone"),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Returns centralized live monitoring roster with advanced search and filtering."""
    return list_monitored_students(
        db=db,
        counselor=current_user,
        risk_filter=risk_filter,
        status_filter=status_filter,
        department=department,
        semester=semester,
        usn=usn,
        name=name,
        date_from=date_from,
        date_to=date_to,
        attention_only=attention_only,
        stale_only=stale_only,
        stale_days=stale_days,
        search=search,
    )


@router.get("/students/{student_id}", response_model=StudentDetailResponse)
def get_student_detail(
    student_id: int,
    stale_days: int = Query(7, ge=1, le=90),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Complete individual student profile including academic info, assessments, sleep/lifestyle, wellness, recommendations, and communications."""
    return get_student_detail_profile(db, student_id, stale_days=stale_days, counselor=current_user)


@router.patch("/students/{student_id}/status")
def update_student_status(
    student_id: int,
    payload: StudentCounselorStatusUpdateSchema,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Updates a student's counselor tracking status."""
    return update_student_counselor_status(db, student_id, payload, current_user)


@router.post("/students/{student_id}/communications", response_model=CounselorCommunicationResponse)
def create_student_communication(
    student_id: int,
    payload: CounselorCommunicationCreateSchema,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Logs a counselor communication / intervention follow-up on a student's profile."""
    return log_student_communication(db, student_id, payload, current_user)


@router.post("/students/{student_id}/call-log")
def record_click_to_call(
    student_id: int,
    payload: CallLogCreateSchema,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Validates phone number, logs intentional counselor click-to-call outreach, and returns sanitized tel: URI."""
    return log_call_action(db, student_id, payload, current_user)


@router.get("/admin/counselor-monitoring")
def admin_counselor_monitoring(
    stale_days: int = Query(7, ge=1, le=90),
    current_user: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    """Admin-only report tracking every counselor, their assigned student count, and monitoring compliance."""
    return get_admin_counselor_monitoring(db, stale_days=stale_days)
