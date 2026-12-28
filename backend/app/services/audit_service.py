"""
services/audit_service.py
Persistent audit trail for sensitive counselor actions.
"""

from datetime import datetime, timezone
from typing import List, Optional

from sqlalchemy.orm import Session

from ..models import AuditLog, User
from ..schemas import AuditLogResponse


def record_audit_log(
    db: Session,
    actor: User,
    action: str,
    target_type: str,
    target_id: Optional[int] = None,
    details: Optional[str] = None,
    commit: bool = False,
) -> AuditLog:
    """Appends an audit entry for sensitive counselor or administrative actions."""
    entry = AuditLog(
        actor_user_id=actor.id,
        actor_role=actor.role,
        action=action,
        target_type=target_type,
        target_id=target_id,
        details=details,
        created_at=datetime.now(timezone.utc),
    )
    db.add(entry)
    if commit:
        db.commit()
        db.refresh(entry)
    return entry


def list_audit_logs(db: Session, actor: User, limit: int = 50) -> List[AuditLogResponse]:
    """Returns recent audit log entries for the authenticated counselor."""
    logs = (
        db.query(AuditLog)
        .filter(AuditLog.actor_user_id == actor.id)
        .order_by(AuditLog.created_at.desc())
        .limit(limit)
        .all()
    )
    return [
        AuditLogResponse(
            id=l.id,
            actor_user_id=l.actor_user_id,
            actor_role=l.actor_role,
            action=l.action,
            target_type=l.target_type,
            target_id=l.target_id,
            details=l.details,
            created_at=l.created_at,
        )
        for l in logs
    ]
