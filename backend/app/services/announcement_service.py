"""
services/announcement_service.py
Counselor announcement creation, audience targeting (All, Department, Semester, Selected),
editing/archiving/withdrawing, delivery & read tracking, and persistent student notifications.
"""

from datetime import datetime, timezone
import json
from typing import List, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..core.live_events import live_hub
from ..database import db_transaction
from ..models import Announcement, AnnouncementRecipient, Notification, StudentProfile, User
from ..schemas import (
    AnnouncementCreateSchema,
    AnnouncementResponse,
    AnnouncementUpdateSchema,
    StudentAnnouncementResponse,
)
from .audit_service import record_audit_log
from .notification_service import create_notification


def _as_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _resolve_target_students(
    db: Session,
    counselor: User,
    target_type: str,
    target_value: Optional[str],
    target_student_ids: Optional[List[int]],
) -> List[StudentProfile]:
    base_q = db.query(StudentProfile).filter(
        (StudentProfile.assigned_counselor_id == counselor.id)
        | (StudentProfile.assigned_counselor_id.is_(None))
    )
    all_students = base_q.all()

    if target_type == "ALL":
        return all_students
    if target_type == "DEPARTMENT":
        val = (target_value or "").strip().lower()
        return [s for s in all_students if val and val in (s.department or "").lower()]
    if target_type == "SEMESTER":
        try:
            sem = int(str(target_value or "").strip())
        except ValueError:
            raise HTTPException(status_code=400, detail="Semester target_value must be an integer.")
        return [s for s in all_students if int(s.semester or 0) == sem]
    if target_type == "SELECTED":
        id_set = set(target_student_ids or [])
        return [s for s in all_students if s.id in id_set]
    return []


def _serialize_announcement(a: Announcement) -> AnnouncementResponse:
    total = len(a.recipients or [])
    read_cnt = sum(1 for r in (a.recipients or []) if r.is_read)
    target_ids = json.loads(a.target_student_ids) if a.target_student_ids else []
    return AnnouncementResponse(
        id=a.id,
        counselor_id=a.counselor_id,
        counselor_name=a.counselor.name if a.counselor else "Campus Counselor",
        title=a.title,
        description=a.description,
        priority=a.priority,
        target_type=a.target_type,
        target_value=a.target_value,
        target_student_ids=target_ids,
        attachment_name=a.attachment_name,
        attachment_url=a.attachment_url,
        status=a.status,
        publish_at=a.publish_at,
        expires_at=a.expires_at,
        total_recipients=total,
        read_count=read_cnt,
        created_at=a.created_at,
    )


def _deliver_to_recipients(db: Session, ann: Announcement, targets: List[StudentProfile]) -> None:
    existing_map = {r.student_id: r for r in (ann.recipients or [])}
    now = datetime.now(timezone.utc)
    pub_dt = _as_utc(ann.publish_at) or now
    is_due = ann.status == "Published" and pub_dt <= now

    for s in targets:
        if s.id not in existing_map:
            rec = AnnouncementRecipient(
                announcement_id=ann.id,
                student_id=s.id,
                is_read=False,
                created_at=now,
            )
            db.add(rec)
        if is_due and s.user_id:
            create_notification(
                db=db,
                user_id=s.user_id,
                category="announcement",
                title=f"Announcement: {ann.title}",
                message=ann.description[:180] + ("…" if len(ann.description) > 180 else ""),
                target_page="announcements",
                reference_type="announcement",
                reference_id=ann.id,
                deduplicate=True,
            )


def create_announcement(
    db: Session, counselor: User, payload: AnnouncementCreateSchema
) -> AnnouncementResponse:
    now = datetime.now(timezone.utc)
    pub_at = _as_utc(payload.publish_at) or now
    exp_at = _as_utc(payload.expires_at)
    status_val = "Scheduled" if pub_at > now else "Published"

    targets = _resolve_target_students(
        db,
        counselor,
        payload.target_type,
        payload.target_value,
        payload.target_student_ids,
    )
    if not targets:
        raise HTTPException(status_code=400, detail="No registered students match the target audience.")

    with db_transaction(db):
        ann = Announcement(
            counselor_id=counselor.id,
            title=payload.title.strip(),
            description=payload.description.strip(),
            priority=payload.priority,
            target_type=payload.target_type,
            target_value=(payload.target_value or "").strip() or None,
            target_student_ids=json.dumps(payload.target_student_ids) if payload.target_student_ids else None,
            attachment_name=(payload.attachment_name or "").strip() or None,
            attachment_url=(payload.attachment_url or "").strip() or None,
            status=status_val,
            publish_at=pub_at,
            expires_at=exp_at,
            created_at=now,
            updated_at=now,
        )
        db.add(ann)
        db.flush()
        _deliver_to_recipients(db, ann, targets)
        record_audit_log(
            db,
            actor=counselor,
            action="PUBLISH_ANNOUNCEMENT",
            target_type="announcement",
            target_id=ann.id,
            details=f"Target={payload.target_type}, recipients={len(targets)}",
        )

    db.refresh(ann)
    live_hub.publish(
        "announcement_published",
        f"Announcement '{ann.title}' ({status_val}) -> {len(targets)} student(s)",
    )
    return _serialize_announcement(ann)


def list_counselor_announcements(db: Session, counselor: User) -> List[AnnouncementResponse]:
    items = (
        db.query(Announcement)
        .filter(Announcement.counselor_id == counselor.id)
        .order_by(Announcement.created_at.desc())
        .all()
    )
    return [_serialize_announcement(a) for a in items]


def update_announcement(
    db: Session, counselor: User, announcement_id: int, payload: AnnouncementUpdateSchema
) -> AnnouncementResponse:
    ann = (
        db.query(Announcement)
        .filter(Announcement.id == announcement_id, Announcement.counselor_id == counselor.id)
        .first()
    )
    if not ann:
        raise HTTPException(status_code=404, detail="Announcement not found.")

    now = datetime.now(timezone.utc)
    with db_transaction(db):
        if payload.title is not None:
            ann.title = payload.title.strip()
        if payload.description is not None:
            ann.description = payload.description.strip()
        if payload.priority is not None:
            ann.priority = payload.priority
        if payload.attachment_name is not None:
            ann.attachment_name = payload.attachment_name.strip() or None
        if payload.attachment_url is not None:
            ann.attachment_url = payload.attachment_url.strip() or None
        if payload.publish_at is not None:
            ann.publish_at = _as_utc(payload.publish_at)
        if payload.expires_at is not None:
            ann.expires_at = _as_utc(payload.expires_at)
        if payload.status is not None:
            ann.status = payload.status
        ann.updated_at = now

        if payload.target_type is not None:
            ann.target_type = payload.target_type
            ann.target_value = (payload.target_value or "").strip() or None
            ann.target_student_ids = (
                json.dumps(payload.target_student_ids) if payload.target_student_ids else None
            )
            targets = _resolve_target_students(
                db, counselor, ann.target_type, ann.target_value, payload.target_student_ids
            )
            _deliver_to_recipients(db, ann, targets)
        elif ann.status == "Published":
            # Ensure notifications exist if transitioning from Scheduled -> Published
            targets = [r.student for r in (ann.recipients or []) if r.student]
            _deliver_to_recipients(db, ann, targets)

        record_audit_log(
            db,
            actor=counselor,
            action="UPDATE_ANNOUNCEMENT",
            target_type="announcement",
            target_id=ann.id,
            details=f"status={ann.status}",
        )

    db.refresh(ann)
    live_hub.publish("announcement_updated", f"Updated announcement '{ann.title}' ({ann.status})")
    return _serialize_announcement(ann)


def deliver_pending_announcements_for_student(db: Session, student: StudentProfile) -> None:
    """Ensures a student (including newly registered ones) receives active published announcements matching their cohort."""
    now = datetime.now(timezone.utc)
    active_anns = (
        db.query(Announcement)
        .filter(Announcement.status.in_(["Published", "Scheduled"]))
        .all()
    )

    changed = False
    for ann in active_anns:
        pub_dt = _as_utc(ann.publish_at) or now
        exp_dt = _as_utc(ann.expires_at)
        if ann.status == "Scheduled" and pub_dt <= now:
            ann.status = "Published"
            changed = True
        if ann.status != "Published" or pub_dt > now:
            continue
        if exp_dt is not None and exp_dt < now:
            continue
        is_admin_ann = bool(ann.counselor and ann.counselor.role == "admin")
        if not is_admin_ann and student.assigned_counselor_id != ann.counselor_id:
            continue

        matches = False
        if ann.target_type == "ALL":
            matches = True
        elif ann.target_type == "DEPARTMENT":
            matches = bool(ann.target_value and ann.target_value.lower() in (student.department or "").lower())
        elif ann.target_type == "SEMESTER":
            try:
                matches = int(ann.target_value or 0) == int(student.semester or 0)
            except ValueError:
                matches = False
        elif ann.target_type == "SELECTED":
            ids = json.loads(ann.target_student_ids) if ann.target_student_ids else []
            matches = student.id in ids

        if matches:
            existing_rec = (
                db.query(AnnouncementRecipient)
                .filter(
                    AnnouncementRecipient.announcement_id == ann.id,
                    AnnouncementRecipient.student_id == student.id,
                )
                .first()
            )
            if not existing_rec:
                db.add(
                    AnnouncementRecipient(
                        announcement_id=ann.id,
                        student_id=student.id,
                        is_read=False,
                        created_at=now,
                    )
                )
                changed = True
            if student.user_id:
                create_notification(
                    db=db,
                    user_id=student.user_id,
                    category="announcement",
                    title=f"Announcement: {ann.title}",
                    message=ann.description[:180] + ("…" if len(ann.description) > 180 else ""),
                    target_page="announcements",
                    reference_type="announcement",
                    reference_id=ann.id,
                    deduplicate=True,
                )
                changed = True

    if changed:
        db.commit()


def list_student_announcements(db: Session, student_user: User) -> List[StudentAnnouncementResponse]:
    if not student_user.student_profile:
        return []
    student = student_user.student_profile
    deliver_pending_announcements_for_student(db, student)

    now = datetime.now(timezone.utc)
    recs = (
        db.query(AnnouncementRecipient)
        .filter(AnnouncementRecipient.student_id == student.id)
        .order_by(AnnouncementRecipient.id.desc())
        .all()
    )

    results: List[StudentAnnouncementResponse] = []
    for rec in recs:
        ann = rec.announcement
        if not ann or ann.status != "Published":
            continue
        pub_dt = _as_utc(ann.publish_at) or now
        exp_dt = _as_utc(ann.expires_at)
        if pub_dt > now:
            continue
        if exp_dt is not None and exp_dt < now:
            continue

        results.append(
            StudentAnnouncementResponse(
                id=ann.id,
                title=ann.title,
                description=ann.description,
                priority=ann.priority,
                counselor_name=ann.counselor.name if ann.counselor else "Campus Counselor",
                attachment_name=ann.attachment_name,
                attachment_url=ann.attachment_url,
                publish_at=ann.publish_at,
                expires_at=ann.expires_at,
                is_read=rec.is_read,
                read_at=rec.read_at,
            )
        )
    return results


def mark_student_announcement_read(db: Session, student_user: User, announcement_id: int) -> dict:
    if not student_user.student_profile:
        raise HTTPException(status_code=404, detail="Student profile not found.")
    rec = (
        db.query(AnnouncementRecipient)
        .filter(
            AnnouncementRecipient.announcement_id == announcement_id,
            AnnouncementRecipient.student_id == student_user.student_profile.id,
        )
        .first()
    )
    if not rec:
        raise HTTPException(status_code=404, detail="Announcement not found for this student.")

    now = datetime.now(timezone.utc)
    with db_transaction(db):
        if not rec.is_read:
            rec.is_read = True
            rec.read_at = now
        # Also mark matching persistent notification as read
        (
            db.query(Notification)
            .filter(
                Notification.user_id == student_user.id,
                Notification.reference_type == "announcement",
                Notification.reference_id == announcement_id,
                Notification.is_read.is_(False),
            )
            .update({"is_read": True, "read_at": now}, synchronize_session=False)
        )
    return {"announcement_id": announcement_id, "is_read": True}
