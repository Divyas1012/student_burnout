"""
services/assignment_service.py
Counselor-Student Assignment System:
- Centralized Registration & Unassigned Allocation List (visible to all authorized counselors & admins)
- Atomic Self-Assignment ("Assign to Me") with race-condition prevention
- Counselor My Students view, Reassignment Requests & Supervision Release
- Administrator Allocation Control (Assign, Reassign preserving all history, Unassign, Request Review)
- Persistent Student & Counselor Notifications + Audit Trail
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..core.live_events import live_hub
from ..database import db_transaction
from ..models import (
    AssignmentHistory,
    AssignmentRequest,
    Conversation,
    CounselorAlert,
    CounselorStudentAssignment,
    FollowUpSchedule,
    StudentProfile,
    User,
)
from ..schemas import (
    AdminAssignRequest,
    AdminReassignRequest,
    AllocationStudentResponse,
    AssignmentActionResponse,
    AssignmentHistoryResponse,
    AssignmentOverviewResponse,
    AssignmentRequestCreateSchema,
    AssignmentRequestResponse,
    AssignmentRequestReviewSchema,
    CounselorWorkloadResponse,
)
from .audit_service import record_audit_log
from .notification_service import create_notification


def _serialize_allocation_student(s: StudentProfile) -> AllocationStudentResponse:
    user = s.user
    assignment = s.assignment
    assigned_counselor = s.assigned_counselor
    return AllocationStudentResponse(
        student_id=s.id,
        user_id=s.user_id,
        name=user.name if user else s.student_id_number,
        email=user.email if user else "",
        usn=s.student_id_number,
        department=s.department,
        year_of_study=s.year_of_study,
        semester=s.semester,
        phone=s.phone,
        registered_at=user.created_at if user else None,
        assignment_status=s.assignment_status or ("Assigned" if s.assigned_counselor_id else "Unassigned"),
        assigned_counselor_id=s.assigned_counselor_id,
        assigned_counselor_name=assigned_counselor.name if assigned_counselor else None,
        assigned_at=assignment.assigned_at if assignment else None,
    )


def _serialize_history(h: AssignmentHistory) -> AssignmentHistoryResponse:
    return AssignmentHistoryResponse(
        id=h.id,
        student_id=h.student_id,
        student_name=h.student.user.name if (h.student and h.student.user) else (h.student.student_id_number if h.student else "Student"),
        usn=h.student.student_id_number if h.student else "",
        counselor_id=h.counselor_id,
        counselor_name=h.counselor.name if h.counselor else None,
        previous_counselor_id=h.previous_counselor_id,
        previous_counselor_name=h.previous_counselor.name if h.previous_counselor else None,
        action=h.action,
        performed_by_name=h.performed_by.name if h.performed_by else None,
        notes=h.notes,
        created_at=h.created_at,
    )


def _serialize_request(r: AssignmentRequest) -> AssignmentRequestResponse:
    return AssignmentRequestResponse(
        id=r.id,
        student_id=r.student_id,
        student_name=r.student.user.name if (r.student and r.student.user) else (r.student.student_id_number if r.student else "Student"),
        usn=r.student.student_id_number if r.student else "",
        requesting_counselor_id=r.requesting_counselor_id,
        requesting_counselor_name=r.requesting_counselor.name if r.requesting_counselor else "Counselor",
        target_counselor_id=r.target_counselor_id,
        target_counselor_name=r.target_counselor.name if r.target_counselor else None,
        request_type=r.request_type,
        reason=r.reason,
        status=r.status,
        reviewed_by_name=r.reviewed_by.name if r.reviewed_by else None,
        review_notes=r.review_notes,
        created_at=r.created_at,
        reviewed_at=r.reviewed_at,
    )


def list_allocation_students(
    db: Session,
    search: Optional[str] = None,
    usn: Optional[str] = None,
    name: Optional[str] = None,
    department: Optional[str] = None,
    semester: Optional[int] = None,
    assignment_status: Optional[str] = "Unassigned",
) -> List[AllocationStudentResponse]:
    """
    Centralized registered students list for Student Allocation.
    Notice: Intentionally excludes private clinical risk scores/messages so all counselors
    can view unassigned registration records without accessing other counselors' private student data.
    """
    students = db.query(StudentProfile).order_by(StudentProfile.id.desc()).all()
    results: List[AllocationStudentResponse] = []

    search_q = (search or "").strip().lower()
    usn_q = (usn or "").strip().lower()
    name_q = (name or "").strip().lower()
    dept_q = (department or "").strip()
    status_q = (assignment_status or "").strip().lower()

    for s in students:
        s_status = (s.assignment_status or ("Assigned" if s.assigned_counselor_id else "Unassigned")).lower()
        if status_q and status_q != "all":
            if status_q == "unassigned" and s.assigned_counselor_id is not None:
                continue
            elif status_q == "assigned" and s.assigned_counselor_id is None:
                continue
            elif status_q not in ("unassigned", "assigned") and s_status != status_q:
                continue

        if dept_q and dept_q.upper() != "ALL" and s.department.lower() != dept_q.lower():
            continue
        if semester is not None and s.semester != semester:
            continue

        u_name = (s.user.name if s.user else "").lower()
        u_email = (s.user.email if s.user else "").lower()
        s_usn = (s.student_id_number or "").lower()

        if usn_q and usn_q not in s_usn:
            continue
        if name_q and name_q not in u_name:
            continue
        if search_q:
            haystack = f"{u_name} {u_email} {s_usn} {s.department.lower()} {s.phone or ''}"
            if search_q not in haystack:
                continue

        results.append(_serialize_allocation_student(s))

    return results


def _assign_single_unassigned_atomic(
    db: Session,
    student_id: int,
    counselor: User,
    actor: User,
    notes: Optional[str] = None,
) -> tuple[bool, Optional[str]]:
    """
    Atomically assigns an unassigned student using conditional WHERE assigned_counselor_id IS NULL
    plus UNIQUE constraint on counselor_student_assignments.student_id.
    """
    now = datetime.now(timezone.utc)
    updated_rows = (
        db.query(StudentProfile)
        .filter(
            StudentProfile.id == student_id,
            StudentProfile.assigned_counselor_id.is_(None),
        )
        .update(
            {
                "assigned_counselor_id": counselor.id,
                "assignment_status": "Assigned",
            },
            synchronize_session=False,
        )
    )
    if updated_rows == 0:
        exists = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
        if not exists:
            return False, "Student record not found."
        return False, "Student is already assigned to another counselor."

    try:
        db.add(
            CounselorStudentAssignment(
                student_id=student_id,
                counselor_id=counselor.id,
                assigned_by_user_id=actor.id,
                assignment_status="Assigned",
                assigned_at=now,
            )
        )
        db.flush()
    except IntegrityError:
        return False, "Student is already assigned to another counselor."

    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if student:
        # Preserve any pre-existing conversation history and route it to the assigned counselor
        conv = db.query(Conversation).filter(Conversation.student_id == student.id).first()
        if conv:
            conv.counselor_id = counselor.id

        db.add(
            AssignmentHistory(
                student_id=student.id,
                counselor_id=counselor.id,
                previous_counselor_id=None,
                action="ASSIGNED",
                performed_by_user_id=actor.id,
                notes=notes or f"Assigned to {counselor.name}",
                created_at=now,
            )
        )
        if student.user_id:
            create_notification(
                db=db,
                user_id=student.user_id,
                category="general",
                title="Student Counselor Assigned",
                message=f"Your student counselor has been assigned successfully ({counselor.name}). You can now contact your counselor through MindPulse AI.",
                target_page="messages",
                reference_type="assignment",
                reference_id=student.id,
            )
        record_audit_log(
            db,
            actor=actor,
            action="ASSIGN_STUDENT",
            target_type="student",
            target_id=student.id,
            details=f"student_id={student.id}, counselor_id={counselor.id}",
        )

    return True, None


def assign_students_to_counselor(
    db: Session,
    student_ids: List[int],
    counselor_id: int,
    actor: User,
    notes: Optional[str] = None,
) -> AssignmentActionResponse:
    """Assigns one or multiple unassigned students atomically."""
    counselor = (
        db.query(User)
        .filter(User.id == counselor_id, User.role == "counselor", User.is_active.is_(True))
        .first()
    )
    if not counselor:
        raise HTTPException(status_code=404, detail="Target active counselor not found.")

    unique_ids = list(dict.fromkeys(student_ids))
    assigned_ids: List[int] = []
    skipped: List[Dict[str, Any]] = []

    for sid in unique_ids:
        with db_transaction(db):
            ok, reason = _assign_single_unassigned_atomic(db, sid, counselor, actor, notes=notes)
            if ok:
                assigned_ids.append(sid)
            else:
                skipped.append({"student_id": sid, "reason": reason})

    if not assigned_ids and len(unique_ids) == 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=skipped[0]["reason"] if skipped else "Unable to assign student.",
        )

    if assigned_ids:
        live_hub.publish(
            "student_assigned",
            f"{len(assigned_ids)} student(s) assigned to {counselor.name}",
        )

    msg = (
        f"Assigned {len(assigned_ids)} student(s) to {counselor.name}."
        if assigned_ids
        else "No eligible unassigned students were assigned."
    )
    if skipped:
        msg += f" {len(skipped)} skipped (already assigned or unavailable)."

    return AssignmentActionResponse(assigned_ids=assigned_ids, skipped=skipped, message=msg)


def _perform_reassignment(
    db: Session,
    student_id: int,
    new_counselor_id: int,
    actor: User,
    notes: Optional[str] = None,
) -> AllocationStudentResponse:
    """
    Reassigns a student while preserving ALL historical assessments, messages, alerts,
    communications, wellbeing check-ins, and follow-ups.
    """
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")

    new_counselor = (
        db.query(User)
        .filter(User.id == new_counselor_id, User.role == "counselor", User.is_active.is_(True))
        .first()
    )
    if not new_counselor:
        raise HTTPException(status_code=404, detail="Target counselor not found.")

    if student.assigned_counselor_id == new_counselor.id:
        raise HTTPException(status_code=400, detail="Student is already assigned to this counselor.")

    prev_counselor_id = student.assigned_counselor_id
    now = datetime.now(timezone.utc)

    with db_transaction(db):
        student.assigned_counselor_id = new_counselor.id
        student.assignment_status = "Assigned"

        assignment = db.query(CounselorStudentAssignment).filter(
            CounselorStudentAssignment.student_id == student.id
        ).first()
        if assignment:
            assignment.previous_counselor_id = prev_counselor_id
            assignment.counselor_id = new_counselor.id
            assignment.assigned_by_user_id = actor.id
            assignment.assignment_status = "Assigned"
            assignment.reassigned_at = now
        else:
            assignment = CounselorStudentAssignment(
                student_id=student.id,
                counselor_id=new_counselor.id,
                assigned_by_user_id=actor.id,
                assignment_status="Assigned",
                assigned_at=now,
                reassigned_at=now,
                previous_counselor_id=prev_counselor_id,
            )
            db.add(assignment)

        # Preserve full conversation thread while routing future messages to the new counselor
        conv = db.query(Conversation).filter(Conversation.student_id == student.id).first()
        if conv:
            conv.counselor_id = new_counselor.id

        # Route open pending follow-ups so continuity isn't lost
        (
            db.query(FollowUpSchedule)
            .filter(
                FollowUpSchedule.student_id == student.id,
                FollowUpSchedule.status == "Pending",
            )
            .update({"counselor_id": new_counselor.id, "updated_at": now}, synchronize_session=False)
        )

        db.add(
            AssignmentHistory(
                student_id=student.id,
                counselor_id=new_counselor.id,
                previous_counselor_id=prev_counselor_id,
                action="REASSIGNED" if prev_counselor_id else "ASSIGNED",
                performed_by_user_id=actor.id,
                notes=(notes or "").strip() or f"Assigned to {new_counselor.name}",
                created_at=now,
            )
        )

        if student.user_id:
            if prev_counselor_id:
                notif_title = "Student Counselor Updated"
                notif_msg = f"Your assigned counselor has been updated to {new_counselor.name}. All your history remains intact and you can message them now."
            else:
                notif_title = "Student Counselor Assigned"
                notif_msg = f"Your student counselor has been assigned successfully ({new_counselor.name}). You can now contact your counselor through MindPulse AI."
            create_notification(
                db=db,
                user_id=student.user_id,
                category="general",
                title=notif_title,
                message=notif_msg,
                target_page="messages",
                reference_type="reassignment",
                reference_id=new_counselor.id,
            )

        record_audit_log(
            db,
            actor=actor,
            action="REASSIGN_STUDENT",
            target_type="student",
            target_id=student.id,
            details=f"prev_counselor_id={prev_counselor_id}, new_counselor_id={new_counselor.id}",
        )

    db.refresh(student)
    live_hub.publish(
        "student_reassigned",
        f"Student {student.student_id_number} assigned to {new_counselor.name}",
        student_id=student.id,
    )
    return _serialize_allocation_student(student)


def unassign_student(
    db: Session,
    student_id: int,
    actor: User,
    notes: Optional[str] = None,
) -> AllocationStudentResponse:
    """
    Removes counselor assignment while preserving all historical data.
    Allowed for administrators or the currently assigned counselor releasing their own supervision.
    """
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")

    if actor.role != "admin" and student.assigned_counselor_id != actor.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only an administrator or the currently assigned counselor can remove this assignment.",
        )

    if student.assigned_counselor_id is None:
        raise HTTPException(status_code=400, detail="Student is already unassigned.")

    prev_counselor_id = student.assigned_counselor_id
    now = datetime.now(timezone.utc)

    with db_transaction(db):
        student.assigned_counselor_id = None
        student.assignment_status = "Unassigned"

        db.query(CounselorStudentAssignment).filter(
            CounselorStudentAssignment.student_id == student.id
        ).delete(synchronize_session=False)

        db.add(
            AssignmentHistory(
                student_id=student.id,
                counselor_id=None,
                previous_counselor_id=prev_counselor_id,
                action="UNASSIGNED",
                performed_by_user_id=actor.id,
                notes=(notes or "").strip() or "Supervision removed; student returned to Unassigned pool.",
                created_at=now,
            )
        )

        if student.user_id:
            create_notification(
                db=db,
                user_id=student.user_id,
                category="general",
                title="Counselor Assignment Updated",
                message="Your counselor allocation is currently pending reassignment by administration.",
                target_page="dashboard",
                reference_type="unassignment",
                reference_id=student.id,
            )

        record_audit_log(
            db,
            actor=actor,
            action="UNASSIGN_STUDENT",
            target_type="student",
            target_id=student.id,
            details=f"prev_counselor_id={prev_counselor_id}",
        )

    db.refresh(student)
    live_hub.publish(
        "student_unassigned",
        f"Student {student.student_id_number} returned to Unassigned pool",
        student_id=student.id,
    )
    return _serialize_allocation_student(student)


def create_assignment_request(
    db: Session, counselor: User, payload: AssignmentRequestCreateSchema
) -> AssignmentRequestResponse:
    student = db.query(StudentProfile).filter(StudentProfile.id == payload.student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student not found.")

    if student.assigned_counselor_id != counselor.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only request reassignment or release for students currently assigned to you.",
        )

    if payload.target_counselor_id:
        target_c = (
            db.query(User)
            .filter(User.id == payload.target_counselor_id, User.role == "counselor", User.is_active.is_(True))
            .first()
        )
        if not target_c:
            raise HTTPException(status_code=404, detail="Target counselor not found.")
        if target_c.id == counselor.id:
            raise HTTPException(status_code=400, detail="Target counselor must be different from current counselor.")

    now = datetime.now(timezone.utc)
    with db_transaction(db):
        req = AssignmentRequest(
            student_id=student.id,
            requesting_counselor_id=counselor.id,
            target_counselor_id=payload.target_counselor_id,
            request_type=payload.request_type,
            reason=payload.reason.strip(),
            status="Pending",
            created_at=now,
        )
        db.add(req)
        db.flush()

        db.add(
            AssignmentHistory(
                student_id=student.id,
                counselor_id=payload.target_counselor_id,
                previous_counselor_id=counselor.id,
                action="REQUESTED_REASSIGNMENT",
                performed_by_user_id=counselor.id,
                notes=f"{payload.request_type}: {payload.reason.strip()}",
                created_at=now,
            )
        )

        # Notify admins of pending request
        admins = db.query(User).filter(User.role == "admin", User.is_active.is_(True)).all()
        for adm in admins:
            create_notification(
                db=db,
                user_id=adm.id,
                category="general",
                title="Pending Student Reassignment Request",
                message=f"{counselor.name} requested {payload.request_type.lower()} for {student.student_id_number}.",
                target_page="counselor:allocation",
                reference_type="assignment_request",
                reference_id=req.id,
            )

        record_audit_log(
            db,
            actor=counselor,
            action="CREATE_ASSIGNMENT_REQUEST",
            target_type="assignment_request",
            target_id=req.id,
            details=f"student_id={student.id}, type={payload.request_type}",
        )

    db.refresh(req)
    live_hub.publish("assignment_requested", f"Assignment request #{req.id} submitted", student_id=student.id)
    return _serialize_request(req)


def list_assignment_requests(
    db: Session, actor: User, status_filter: Optional[str] = None
) -> List[AssignmentRequestResponse]:
    q = db.query(AssignmentRequest).order_by(AssignmentRequest.created_at.desc())
    if actor.role != "admin":
        q = q.filter(
            (AssignmentRequest.requesting_counselor_id == actor.id)
            | (AssignmentRequest.target_counselor_id == actor.id)
        )
    if status_filter and status_filter.upper() != "ALL":
        q = q.filter(AssignmentRequest.status == status_filter)
    return [_serialize_request(r) for r in q.all()]


def review_assignment_request(
    db: Session, admin: User, request_id: int, payload: AssignmentRequestReviewSchema
) -> AssignmentRequestResponse:
    req = db.query(AssignmentRequest).filter(AssignmentRequest.id == request_id).first()
    if not req:
        raise HTTPException(status_code=404, detail="Assignment request not found.")
    if req.status != "Pending":
        raise HTTPException(status_code=400, detail="This assignment request has already been reviewed.")

    now = datetime.now(timezone.utc)
    resolved_target_id: Optional[int] = req.target_counselor_id
    if payload.decision == "Approved":
        if req.request_type == "RELEASE":
            unassign_student(db, req.student_id, admin, notes=payload.review_notes or req.reason)
            resolved_target_id = None
        else:
            target_id = payload.target_counselor_id or req.target_counselor_id
            if not target_id:
                raise HTTPException(
                    status_code=400,
                    detail="Target counselor ID is required to approve a reassignment request.",
                )
            resolved_target_id = target_id
            _perform_reassignment(
                db, req.student_id, target_id, admin, notes=payload.review_notes or req.reason
            )

    with db_transaction(db):
        req.status = payload.decision
        req.target_counselor_id = resolved_target_id
        req.reviewed_by_user_id = admin.id
        req.review_notes = (payload.review_notes or "").strip() or None
        req.reviewed_at = now

        db.add(
            AssignmentHistory(
                student_id=req.student_id,
                counselor_id=resolved_target_id,
                previous_counselor_id=req.requesting_counselor_id,
                action="REQUEST_APPROVED" if payload.decision == "Approved" else "REQUEST_REJECTED",
                performed_by_user_id=admin.id,
                notes=req.review_notes or payload.decision,
                created_at=now,
            )
        )
        create_notification(
            db=db,
            user_id=req.requesting_counselor_id,
            category="general",
            title=f"Assignment Request {payload.decision}",
            message=f"Your request for student #{req.student_id} was {payload.decision.lower()} by {admin.name}.",
            target_page="counselor:allocation",
            reference_type="assignment_request",
            reference_id=req.id,
        )
        if payload.decision == "Approved" and req.request_type != "RELEASE" and resolved_target_id:
            create_notification(
                db=db,
                user_id=resolved_target_id,
                category="general",
                title="New Student Transferred to You",
                message=f"Student #{req.student_id} has been transferred to your supervision by {admin.name}.",
                target_page="counselor:my-students",
                reference_type="reassignment",
                reference_id=req.student_id,
            )
        record_audit_log(
            db,
            actor=admin,
            action="REVIEW_ASSIGNMENT_REQUEST",
            target_type="assignment_request",
            target_id=req.id,
            details=f"decision={payload.decision}",
        )

    db.refresh(req)
    return _serialize_request(req)


def list_assignment_history(
    db: Session, actor: User, student_id: Optional[int] = None, limit: int = 100
) -> List[AssignmentHistoryResponse]:
    q = db.query(AssignmentHistory).order_by(AssignmentHistory.created_at.desc())
    if student_id is not None:
        q = q.filter(AssignmentHistory.student_id == student_id)
    if actor.role != "admin":
        my_ids = [
            s.id
            for s in db.query(StudentProfile).filter(StudentProfile.assigned_counselor_id == actor.id).all()
        ]
        q = q.filter(
            (AssignmentHistory.counselor_id == actor.id)
            | (AssignmentHistory.previous_counselor_id == actor.id)
            | (AssignmentHistory.performed_by_user_id == actor.id)
            | (AssignmentHistory.student_id.in_(my_ids) if my_ids else False)
        )
    return [_serialize_history(h) for h in q.limit(limit).all()]


def get_assignment_overview(db: Session) -> AssignmentOverviewResponse:
    students = db.query(StudentProfile).all()
    counselors = db.query(User).filter(User.role == "counselor", User.is_active.is_(True)).order_by(User.name.asc()).all()
    pending_reqs = db.query(AssignmentRequest).filter(AssignmentRequest.status == "Pending").count()

    assigned_count = sum(1 for s in students if s.assigned_counselor_id is not None)
    unassigned_count = len(students) - assigned_count

    open_alert_statuses = {"NEW", "IN_REVIEW", "New Alert", "Under Review", "Follow-up Required"}
    all_alerts = db.query(CounselorAlert).all()
    alerts_by_student: Dict[int, int] = {}
    for a in all_alerts:
        if a.status in open_alert_statuses:
            alerts_by_student[a.student_id] = alerts_by_student.get(a.student_id, 0) + 1

    workloads: List[CounselorWorkloadResponse] = []
    for c in counselors:
        c_students = [s for s in students if s.assigned_counselor_id == c.id]
        c_alerts = sum(alerts_by_student.get(s.id, 0) for s in c_students)
        workloads.append(
            CounselorWorkloadResponse(
                counselor_id=c.id,
                name=c.name,
                email=c.email,
                assigned_count=len(c_students),
                pending_alerts=c_alerts,
            )
        )

    return AssignmentOverviewResponse(
        total_students=len(students),
        assigned_count=assigned_count,
        unassigned_count=unassigned_count,
        pending_requests_count=pending_reqs,
        counselors=workloads,
    )
