"""
api/assignments.py
Counselor-Student Assignment System Endpoints:
- Centralized Registration & Unassigned Allocation List
- Counselor Self-Assignment ("Assign to Me") & My Students Supervision Requests
- Administrator Oversight (Counselor Workload, Specific Assign, Reassign, Unassign, Request Review, History)
"""

from typing import List, Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..core.security import require_role
from ..database import get_db
from ..models import User
from ..schemas import (
    AdminAssignRequest,
    AdminReassignRequest,
    AllocationStudentResponse,
    AssignToMeRequest,
    AssignmentActionResponse,
    AssignmentHistoryResponse,
    AssignmentOverviewResponse,
    AssignmentRequestCreateSchema,
    AssignmentRequestResponse,
    AssignmentRequestReviewSchema,
    UnassignRequest,
)
from ..services.assignment_service import (
    _perform_reassignment,
    assign_students_to_counselor,
    create_assignment_request,
    get_assignment_overview,
    list_allocation_students,
    list_assignment_history,
    list_assignment_requests,
    review_assignment_request,
    unassign_student,
)
from ..services.counselor_service import list_monitored_students

router = APIRouter(prefix="/api/assignments", tags=["Student Allocation & Assignments"])


@router.get("/overview", response_model=AssignmentOverviewResponse)
def assignment_overview(
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Returns student allocation counts and counselor-wise workload."""
    return get_assignment_overview(db)


@router.get("/allocation", response_model=List[AllocationStudentResponse])
def get_allocation_list(
    search: Optional[str] = Query(None),
    usn: Optional[str] = Query(None),
    name: Optional[str] = Query(None),
    department: Optional[str] = Query(None),
    semester: Optional[int] = Query(None, ge=1, le=12),
    assignment_status: Optional[str] = Query("Unassigned", description="Unassigned, Assigned, or ALL"),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Centralized registration list showing unassigned (or all) students to authorized counselors and admins."""
    return list_allocation_students(
        db=db,
        search=search,
        usn=usn,
        name=name,
        department=department,
        semester=semester,
        assignment_status=assignment_status,
    )


@router.post("/assign-to-me", response_model=AssignmentActionResponse)
def assign_to_me(
    payload: AssignToMeRequest,
    current_user: User = Depends(require_role("counselor")),
    db: Session = Depends(get_db),
):
    """Allows a counselor to atomically assign one or multiple unassigned students to themselves."""
    return assign_students_to_counselor(
        db=db,
        student_ids=payload.student_ids,
        counselor_id=current_user.id,
        actor=current_user,
        notes="Self-assigned from Student Allocation",
    )


@router.get("/my-students")
def get_my_assigned_students(
    risk_filter: Optional[str] = Query(None),
    status_filter: Optional[str] = Query(None),
    department: Optional[str] = Query(None),
    semester: Optional[int] = Query(None, ge=1, le=12),
    search: Optional[str] = Query(None),
    stale_days: int = Query(7, ge=1, le=90),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Returns students assigned to the logged-in counselor (or all students for admin)."""
    return list_monitored_students(
        db=db,
        counselor=current_user,
        risk_filter=risk_filter,
        status_filter=status_filter,
        department=department,
        semester=semester,
        stale_days=stale_days,
        search=search,
    )


@router.post("/admin/assign", response_model=AssignmentActionResponse)
def admin_assign_students(
    payload: AdminAssignRequest,
    current_user: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    """Administrator-only endpoint to assign unassigned students to a chosen counselor."""
    return assign_students_to_counselor(
        db=db,
        student_ids=payload.student_ids,
        counselor_id=payload.counselor_id,
        actor=current_user,
        notes=payload.notes,
    )


@router.post("/admin/reassign", response_model=AllocationStudentResponse)
def admin_reassign_student(
    payload: AdminReassignRequest,
    current_user: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    """Administrator-only endpoint to reassign a student between counselors while preserving all history."""
    return _perform_reassignment(
        db=db,
        student_id=payload.student_id,
        new_counselor_id=payload.new_counselor_id,
        actor=current_user,
        notes=payload.notes,
    )


@router.post("/students/{student_id}/unassign", response_model=AllocationStudentResponse)
def remove_assignment(
    student_id: int,
    payload: Optional[UnassignRequest] = None,
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Removes assignment (admin can override any; counselor can only release their own student)."""
    return unassign_student(
        db=db,
        student_id=student_id,
        actor=current_user,
        notes=payload.notes if payload else None,
    )


@router.post("/requests", response_model=AssignmentRequestResponse)
def request_reassignment(
    payload: AssignmentRequestCreateSchema,
    current_user: User = Depends(require_role("counselor")),
    db: Session = Depends(get_db),
):
    """Counselor submits a reassignment or release request for one of their assigned students."""
    return create_assignment_request(db, current_user, payload)


@router.get("/requests", response_model=List[AssignmentRequestResponse])
def get_assignment_requests(
    status: Optional[str] = Query(None),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Lists pending/reviewed reassignment requests scoped to counselor or all for admin."""
    return list_assignment_requests(db, current_user, status_filter=status)


@router.post("/requests/{request_id}/review", response_model=AssignmentRequestResponse)
def admin_review_request(
    request_id: int,
    payload: AssignmentRequestReviewSchema,
    current_user: User = Depends(require_role("admin")),
    db: Session = Depends(get_db),
):
    """Administrator reviews (Approve/Reject) a counselor reassignment/release request."""
    return review_assignment_request(db, current_user, request_id, payload)


@router.get("/history", response_model=List[AssignmentHistoryResponse])
def get_assignment_history(
    student_id: Optional[int] = Query(None),
    limit: int = Query(100, ge=1, le=200),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Returns audit trail of student allocation, reassignments, and releases."""
    return list_assignment_history(db, current_user, student_id=student_id, limit=limit)
