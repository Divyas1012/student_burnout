"""
services/auth_service.py
Business logic for User Registration, Authentication, Legacy Password Migration,
Activity Tracking, and Profile/Password Management.
"""

from datetime import datetime, timezone
from typing import Any, Dict

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from ..core.live_events import live_hub
from ..core.logging_config import logger
from ..core.security import (
    create_access_token,
    hash_password,
    needs_rehash,
    verify_password,
)
from ..database import db_transaction
from ..models import StudentProfile, User
from .announcement_service import deliver_pending_announcements_for_student
from .notification_service import create_notification
from ..schemas import (
    AuthResponse,
    PasswordChangeSchema,
    UserLoginRequest,
    UserProfileUpdateSchema,
    UserRegisterRequest,
)


def serialize_user(user: User) -> Dict[str, Any]:
    """Serializes User + optional StudentProfile without exposing hashed_password."""
    payload: Dict[str, Any] = {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": user.role,
        "phone": user.phone,
        "department": user.department,
        "designation": user.designation,
        "specialization": user.specialization,
        "office_location": user.office_location,
        "office_hours": user.office_hours,
        "max_caseload": user.max_caseload if user.max_caseload is not None else 25,
        "bio": user.bio,
        "created_at": user.created_at.isoformat() if user.created_at else None,
        "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None,
    }
    if user.role == "student" and user.student_profile:
        p = user.student_profile
        payload["student_id"] = p.id
        payload["usn"] = p.student_id_number
        payload["student_id_number"] = p.student_id_number
        payload["department"] = p.department
        payload["year_of_study"] = p.year_of_study
        payload["semester"] = p.semester
        payload["phone"] = p.phone
        payload["parent_contact"] = p.parent_contact
        payload["counselor_status"] = p.counselor_status
        payload["assignment_status"] = p.assignment_status or ("Assigned" if p.assigned_counselor_id else "Unassigned")
        payload["assigned_counselor_id"] = p.assigned_counselor_id
        payload["assigned_counselor_name"] = (
            p.assigned_counselor.name if p.assigned_counselor else None
        )
        payload["last_activity_at"] = p.last_activity_at.isoformat() if p.last_activity_at else None
    return payload


def register_new_user(db: Session, req: UserRegisterRequest) -> AuthResponse:
    """Registers a new student or counselor account atomically."""
    email_clean = req.email.strip().lower()
    existing_user = db.query(User).filter(User.email == email_clean).first()
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="An account with this email address already exists.",
        )

    now = datetime.now(timezone.utc)
    created_profile = None

    with db_transaction(db):
        new_user = User(
            name=req.name.strip(),
            email=email_clean,
            hashed_password=hash_password(req.password),
            role=req.role,
            is_active=True,
            created_at=now,
            last_login_at=now,
        )
        db.add(new_user)
        db.flush()

        if req.role == "student":
            raw_id = (req.student_id_number or "").strip()
            student_id_num = raw_id if raw_id else f"USN{new_user.id:04d}"

            existing_profile = (
                db.query(StudentProfile)
                .filter(StudentProfile.student_id_number == student_id_num)
                .first()
            )
            if existing_profile:
                student_id_num = f"{student_id_num}_{new_user.id}"

            year = req.year_of_study or 3
            semester = req.semester if req.semester is not None else max(1, (year * 2) - 1)

            created_profile = StudentProfile(
                user_id=new_user.id,
                assigned_counselor_id=None,
                assignment_status="Unassigned",
                student_id_number=student_id_num,
                department=(req.department or "").strip() or "Computer Science & Engineering",
                year_of_study=year,
                semester=semester,
                phone=(req.phone or "").strip() or None,
                parent_contact=(req.parent_contact or "").strip() or None,
                counselor_status="Pending",
                last_activity_at=now,
                avatar_color="#355f4d",
            )
            db.add(created_profile)
            db.flush()
            create_notification(
                db=db,
                user_id=new_user.id,
                category="assessment",
                title="Complete your initial wellness assessment",
                message="Submit your 10-Factor AI Survey to calibrate your dashboard and baseline wellness plan.",
                target_page="survey",
                reference_type="onboarding",
                reference_id=new_user.id,
            )

    db.refresh(new_user)
    if created_profile is not None:
        deliver_pending_announcements_for_student(db, created_profile)
        live_hub.publish(
            "student_registered",
            f"New student registered: {new_user.name} ({created_profile.student_id_number})",
            student_id=created_profile.id,
        )

    token = create_access_token(user_id=new_user.id, role=new_user.role)
    logger.info("Registered new %s account (user_id=%s)", new_user.role, new_user.id)
    return AuthResponse(access_token=token, token_type="bearer", user=serialize_user(new_user))


def authenticate_user(db: Session, req: UserLoginRequest) -> AuthResponse:
    """Authenticates user credentials, upgrades legacy password formats, and logs activity."""
    email_clean = req.email.strip().lower()
    user = db.query(User).filter(User.email == email_clean).first()
    if not user or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    valid = False
    if user.hashed_password:
        valid = verify_password(req.password, user.hashed_password)
    else:
        if verify_password(req.password, "password123"):
            valid = True

    if not valid:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )

    now = datetime.now(timezone.utc)
    with db_transaction(db):
        if needs_rehash(user.hashed_password):
            user.hashed_password = hash_password(req.password)
        user.last_login_at = now
        if user.role == "student" and user.student_profile:
            user.student_profile.last_activity_at = now

    if user.role == "student" and user.student_profile:
        live_hub.publish(
            "student_activity",
            f"{user.name} signed in",
            student_id=user.student_profile.id,
        )

    token = create_access_token(user_id=user.id, role=user.role)
    logger.info("User authenticated (user_id=%s, role=%s)", user.id, user.role)
    return AuthResponse(access_token=token, token_type="bearer", user=serialize_user(user))


def update_user_profile(
    db: Session, user: User, payload: UserProfileUpdateSchema
) -> Dict[str, Any]:
    """Updates authenticated user's editable profile fields and activity timestamp."""
    now = datetime.now(timezone.utc)
    if payload.email is not None:
        email_clean = payload.email.strip().lower()
        if email_clean != user.email:
            clash = db.query(User).filter(User.email == email_clean, User.id != user.id).first()
            if clash:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="An account with this email address already exists.",
                )

    with db_transaction(db):
        if payload.name is not None:
            user.name = payload.name.strip()
        if payload.email is not None and payload.email.strip():
            user.email = payload.email.strip().lower()
        if user.role in ("counselor", "admin"):
            if payload.phone is not None:
                user.phone = payload.phone.strip() or None
            if payload.department is not None:
                user.department = payload.department.strip() or None
            if payload.designation is not None:
                user.designation = payload.designation.strip() or None
            if payload.specialization is not None:
                user.specialization = payload.specialization.strip() or None
            if payload.office_location is not None:
                user.office_location = payload.office_location.strip() or None
            if payload.office_hours is not None:
                user.office_hours = payload.office_hours.strip() or None
            if payload.max_caseload is not None:
                user.max_caseload = payload.max_caseload
            if payload.bio is not None:
                user.bio = payload.bio.strip() or None
        if user.role == "student" and user.student_profile:
            p = user.student_profile
            if payload.department is not None:
                p.department = payload.department.strip()
            if payload.year_of_study is not None:
                p.year_of_study = payload.year_of_study
            if payload.semester is not None:
                p.semester = payload.semester
            if payload.phone is not None:
                p.phone = payload.phone.strip() or None
            if payload.parent_contact is not None:
                p.parent_contact = payload.parent_contact.strip() or None
            p.last_activity_at = now

    db.refresh(user)
    if user.role == "student" and user.student_profile:
        live_hub.publish(
            "profile_updated",
            f"Profile updated: {user.name}",
            student_id=user.student_profile.id,
        )
    return serialize_user(user)


def change_user_password(
    db: Session, user: User, payload: PasswordChangeSchema
) -> Dict[str, str]:
    """Verifies current password and stores a new PBKDF2-HMAC-SHA256 password hash."""
    if not user.hashed_password or not verify_password(payload.current_password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )

    with db_transaction(db):
        user.hashed_password = hash_password(payload.new_password)

    return {"message": "Password updated successfully."}


def ensure_static_admin_user(db: Session) -> User:
    """Ensures a built-in static administrator account (admin / admin1234) exists."""
    existing = db.query(User).filter(User.email == "admin").first()
    if existing:
        updated = False
        with db_transaction(db):
            if existing.role != "admin":
                existing.role = "admin"
                updated = True
            if not existing.is_active:
                existing.is_active = True
                updated = True
            if existing.hashed_password and verify_password("admin", existing.hashed_password):
                existing.hashed_password = hash_password("admin1234")
                updated = True
        if updated:
            db.refresh(existing)
        return existing

    now = datetime.now(timezone.utc)
    with db_transaction(db):
        admin_user = User(
            name="System Administrator",
            email="admin",
            hashed_password=hash_password("admin1234"),
            role="admin",
            is_active=True,
            created_at=now,
        )
        db.add(admin_user)
    db.refresh(admin_user)
    logger.info("Static administrator account ensured (username=admin).")
    return admin_user
