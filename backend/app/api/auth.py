"""
api/auth.py
Authentication, Registration, Profile Settings, and Role-Protected User Endpoints.
"""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..core.security import get_current_user, require_role
from ..database import get_db
from ..models import User
from ..schemas import (
    AuthResponse,
    PasswordChangeSchema,
    UserLoginRequest,
    UserProfileUpdateSchema,
    UserRegisterRequest,
)
from ..services.auth_service import (
    authenticate_user,
    change_user_password,
    register_new_user,
    serialize_user,
    update_user_profile,
)

router = APIRouter(prefix="/api/auth", tags=["Authentication & Profiles"])


@router.post("/register", response_model=AuthResponse)
def register_user(req: UserRegisterRequest, db: Session = Depends(get_db)):
    """Registers a new student or counselor account and issues a bearer token."""
    return register_new_user(db, req)


@router.post("/login", response_model=AuthResponse)
def login_user(req: UserLoginRequest, db: Session = Depends(get_db)):
    """Authenticates a user by email and password and issues a bearer token."""
    return authenticate_user(db, req)


@router.get("/me")
def get_my_profile(current_user: User = Depends(get_current_user)):
    """Returns the currently authenticated user's profile."""
    return serialize_user(current_user)


@router.patch("/me")
def update_my_profile(
    payload: UserProfileUpdateSchema,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Updates editable profile fields for the authenticated user."""
    return update_user_profile(db, current_user, payload)


@router.post("/change-password")
def update_my_password(
    payload: PasswordChangeSchema,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Changes password for the currently authenticated user."""
    return change_user_password(db, current_user, payload)


@router.get("/users")
def list_users(
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Returns registered users scoped safely: admins see all; counselors see themselves + assigned students."""
    if current_user.role == "admin":
        users = db.query(User).order_by(User.id.asc()).all()
        return [serialize_user(u) for u in users]

    users = db.query(User).order_by(User.id.asc()).all()
    filtered = [
        u
        for u in users
        if u.id == current_user.id
        or (u.role == "student" and u.student_profile and u.student_profile.assigned_counselor_id == current_user.id)
    ]
    return [serialize_user(u) for u in filtered]


@router.get("/current-user/{user_id}")
def get_user_profile(
    user_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Fetches profile of a user (restricted to self, admin, or assigned counselor)."""
    if current_user.role not in ("counselor", "admin") and current_user.id != user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: cannot view another user's profile.",
        )

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    if (
        current_user.role == "counselor"
        and user.id != current_user.id
        and (not user.student_profile or user.student_profile.assigned_counselor_id != current_user.id)
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: student is not assigned to you.",
        )
    return serialize_user(user)
