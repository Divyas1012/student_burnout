"""
models.py
SQLAlchemy ORM Entities for MindPulse AI & Counselor Connect:
Users, Student Profiles, Survey Check-Ins, Risk Assessments, Counselor Alerts,
Case Notes, Counselor Communications, Wellbeing Quick Check-Ins,
Private Conversations & Messages, Announcements & Recipients,
Persistent Notifications, Follow-Up Schedules, and Audit Logs.
"""

from datetime import datetime, timezone
from sqlalchemy import (
    Boolean, Column, DateTime, Float, ForeignKey, Integer, String, Text
)
from sqlalchemy.orm import relationship

from .database import Base
from .core.passwords import hash_password, verify_password  # re-exported for compatibility


def utc_now():
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    email = Column(String(120), unique=True, index=True, nullable=False)
    hashed_password = Column(String(255), nullable=True)
    role = Column(String(50), default="student", nullable=False)  # 'student' or 'counselor'
    phone = Column(String(30), nullable=True)
    department = Column(String(120), nullable=True)
    designation = Column(String(120), nullable=True)
    specialization = Column(String(200), nullable=True)
    office_location = Column(String(160), nullable=True)
    office_hours = Column(String(160), nullable=True)
    max_caseload = Column(Integer, default=25, nullable=True)
    bio = Column(Text, nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=utc_now)
    last_login_at = Column(DateTime, nullable=True)

    student_profile = relationship(
        "StudentProfile",
        back_populates="user",
        foreign_keys="StudentProfile.user_id",
        uselist=False,
        cascade="all, delete-orphan",
    )


class StudentProfile(Base):
    __tablename__ = "student_profiles"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False)
    assigned_counselor_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    assignment_status = Column(String(30), default="Unassigned", nullable=False, index=True)  # Unassigned | Assigned
    student_id_number = Column(String(50), unique=True, index=True, nullable=False)  # USN
    department = Column(String(100), default="Computer Science & Engineering")
    year_of_study = Column(Integer, default=3)
    semester = Column(Integer, default=5)
    phone = Column(String(30), nullable=True)
    parent_contact = Column(String(30), nullable=True)
    counselor_status = Column(String(40), default="Pending", nullable=False)
    wellbeing_report_frequency_days = Column(Integer, default=7, nullable=False)
    additional_report_requested = Column(Boolean, default=False, nullable=False)
    additional_report_request_note = Column(Text, nullable=True)
    last_activity_at = Column(DateTime, default=utc_now)
    avatar_color = Column(String(20), default="#355f4d")

    user = relationship("User", back_populates="student_profile", foreign_keys=[user_id])
    assigned_counselor = relationship("User", foreign_keys=[assigned_counselor_id])
    surveys = relationship(
        "SurveyCheckIn",
        back_populates="student",
        order_by="desc(SurveyCheckIn.created_at)",
        cascade="all, delete-orphan",
    )
    alerts = relationship(
        "CounselorAlert",
        back_populates="student",
        order_by="desc(CounselorAlert.created_at)",
        cascade="all, delete-orphan",
    )
    communications = relationship(
        "CounselorCommunication",
        back_populates="student",
        order_by="desc(CounselorCommunication.created_at)",
        cascade="all, delete-orphan",
    )
    wellbeing_statuses = relationship(
        "StudentWellbeingStatus",
        back_populates="student",
        order_by="desc(StudentWellbeingStatus.created_at)",
        cascade="all, delete-orphan",
    )
    wellbeing_reports = relationship(
        "WellbeingReport",
        back_populates="student",
        order_by="desc(WellbeingReport.created_at)",
        cascade="all, delete-orphan",
    )
    support_requests = relationship(
        "SupportRequest",
        back_populates="student",
        order_by="desc(SupportRequest.created_at)",
        cascade="all, delete-orphan",
    )
    wellbeing_interventions = relationship(
        "WellbeingIntervention",
        back_populates="student",
        order_by="desc(WellbeingIntervention.created_at)",
        cascade="all, delete-orphan",
    )
    follow_ups = relationship(
        "FollowUpSchedule",
        back_populates="student",
        order_by="desc(FollowUpSchedule.scheduled_for)",
        cascade="all, delete-orphan",
    )
    assignment = relationship(
        "CounselorStudentAssignment",
        back_populates="student",
        uselist=False,
        cascade="all, delete-orphan",
    )
    assignment_history = relationship(
        "AssignmentHistory",
        back_populates="student",
        order_by="desc(AssignmentHistory.created_at)",
        cascade="all, delete-orphan",
    )
    assignment_requests = relationship(
        "AssignmentRequest",
        back_populates="student",
        order_by="desc(AssignmentRequest.created_at)",
        cascade="all, delete-orphan",
    )


class SurveyCheckIn(Base):
    __tablename__ = "survey_check_ins"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False, index=True)

    # Academic Factors
    gpa = Column(Float, nullable=False)
    study_hours_per_day = Column(Float, nullable=False)
    academic_workload = Column(Integer, nullable=False)
    exam_pressure = Column(Integer, nullable=False)
    attendance_percentage = Column(Float, nullable=False)

    # Lifestyle Factors
    sleep_hours_per_night = Column(Float, nullable=False)
    sleep_quality = Column(Integer, nullable=False)
    screen_time_hours = Column(Float, nullable=False)
    exercise_days = Column(Integer, nullable=False)
    social_support = Column(Integer, nullable=False)

    # Psychological Factors
    mood_energy = Column(Integer, nullable=False)
    self_reported_stress = Column(Integer, nullable=False)
    feeling_overwhelmed = Column(Integer, nullable=False)

    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utc_now, index=True)

    student = relationship("StudentProfile", back_populates="surveys")
    assessment = relationship(
        "RiskAssessment",
        back_populates="survey",
        uselist=False,
        cascade="all, delete-orphan",
    )


class RiskAssessment(Base):
    __tablename__ = "risk_assessments"

    id = Column(Integer, primary_key=True, index=True)
    survey_id = Column(Integer, ForeignKey("survey_check_ins.id", ondelete="CASCADE"), unique=True, nullable=False)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False, index=True)

    risk_score = Column(Float, nullable=False)
    risk_level = Column(String(20), nullable=False)
    risk_color = Column(String(20), default="#10B981")
    top_drivers = Column(Text, nullable=True)
    protective_factors = Column(Text, nullable=True)
    model_version = Column(String(100), default="Logistic Regression")
    created_at = Column(DateTime, default=utc_now, index=True)

    survey = relationship("SurveyCheckIn", back_populates="assessment")
    alert = relationship(
        "CounselorAlert",
        back_populates="assessment",
        uselist=False,
        cascade="all, delete-orphan",
    )


class CounselorAlert(Base):
    __tablename__ = "counselor_alerts"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    risk_assessment_id = Column(Integer, ForeignKey("risk_assessments.id", ondelete="SET NULL"), nullable=True)

    risk_score = Column(Float, nullable=False)
    risk_level = Column(String(20), nullable=False)
    status = Column(String(50), default="NEW", index=True)
    alert_reason = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utc_now, index=True)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now)

    student = relationship("StudentProfile", back_populates="alerts")
    assessment = relationship("RiskAssessment", back_populates="alert")
    notes = relationship(
        "CounselorNote",
        back_populates="alert",
        order_by="desc(CounselorNote.created_at)",
        cascade="all, delete-orphan",
    )


class CounselorNote(Base):
    __tablename__ = "counselor_notes"

    id = Column(Integer, primary_key=True, index=True)
    alert_id = Column(Integer, ForeignKey("counselor_alerts.id", ondelete="CASCADE"), nullable=False, index=True)
    counselor_name = Column(String(100), default="Campus Counseling Team")
    note_content = Column(Text, nullable=False)
    action_taken = Column(String(100), default="Initial Consultation Scheduled")
    created_at = Column(DateTime, default=utc_now)

    alert = relationship("CounselorAlert", back_populates="notes")


class CounselorCommunication(Base):
    __tablename__ = "counselor_communications"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    alert_id = Column(Integer, ForeignKey("counselor_alerts.id", ondelete="SET NULL"), nullable=True)
    counselor_name = Column(String(100), nullable=False)
    channel = Column(String(40), default="Email", nullable=False)
    summary = Column(Text, nullable=False)
    action_taken = Column(String(120), default="Follow-up Logged")
    follow_up_date = Column(String(30), nullable=True)
    created_at = Column(DateTime, default=utc_now, index=True)

    student = relationship("StudentProfile", back_populates="communications")


class StudentWellbeingStatus(Base):
    __tablename__ = "student_wellbeing_statuses"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    status_choice = Column(String(60), nullable=False)  # "I'm doing fine", "I need support", "I want to talk to my counselor"
    note = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utc_now, index=True)

    student = relationship("StudentProfile", back_populates="wellbeing_statuses")


class Conversation(Base):
    __tablename__ = "conversations"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), unique=True, nullable=False, index=True)
    counselor_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    flagged_for_followup = Column(Boolean, default=False, nullable=False)
    last_message_at = Column(DateTime, default=utc_now, index=True)
    created_at = Column(DateTime, default=utc_now)

    student = relationship("StudentProfile")
    counselor = relationship("User", foreign_keys=[counselor_id])
    messages = relationship(
        "Message",
        back_populates="conversation",
        order_by="asc(Message.created_at)",
        cascade="all, delete-orphan",
    )


class Message(Base):
    __tablename__ = "messages"

    id = Column(Integer, primary_key=True, index=True)
    conversation_id = Column(Integer, ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False, index=True)
    sender_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    sender_role = Column(String(30), nullable=False)
    body = Column(Text, nullable=False)
    is_read = Column(Boolean, default=False, nullable=False, index=True)
    read_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utc_now, index=True)

    conversation = relationship("Conversation", back_populates="messages")
    sender = relationship("User", foreign_keys=[sender_user_id])


class Announcement(Base):
    __tablename__ = "announcements"

    id = Column(Integer, primary_key=True, index=True)
    counselor_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=False)
    priority = Column(String(20), default="Normal", nullable=False)      # Low, Normal, High, Urgent
    target_type = Column(String(30), default="ALL", nullable=False)      # ALL, DEPARTMENT, SEMESTER, SELECTED
    target_value = Column(String(200), nullable=True)
    target_student_ids = Column(Text, nullable=True)                     # JSON list of student_id ints
    attachment_name = Column(String(255), nullable=True)
    attachment_url = Column(String(500), nullable=True)
    status = Column(String(30), default="Published", nullable=False, index=True)  # Published, Scheduled, Archived, Withdrawn
    publish_at = Column(DateTime, default=utc_now)
    expires_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utc_now, index=True)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now)

    counselor = relationship("User", foreign_keys=[counselor_id])
    recipients = relationship(
        "AnnouncementRecipient",
        back_populates="announcement",
        cascade="all, delete-orphan",
    )


class AnnouncementRecipient(Base):
    __tablename__ = "announcement_recipients"

    id = Column(Integer, primary_key=True, index=True)
    announcement_id = Column(Integer, ForeignKey("announcements.id", ondelete="CASCADE"), nullable=False, index=True)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    is_read = Column(Boolean, default=False, nullable=False)
    read_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utc_now)

    announcement = relationship("Announcement", back_populates="recipients")
    student = relationship("StudentProfile")


class Notification(Base):
    __tablename__ = "notifications"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    category = Column(String(40), default="general", nullable=False, index=True)
    title = Column(String(200), nullable=False)
    message = Column(Text, nullable=False)
    target_page = Column(String(50), default="dashboard", nullable=False)
    reference_type = Column(String(50), nullable=True)
    reference_id = Column(Integer, nullable=True)
    is_read = Column(Boolean, default=False, nullable=False, index=True)
    read_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utc_now, index=True)

    user = relationship("User", foreign_keys=[user_id])


class FollowUpSchedule(Base):
    __tablename__ = "follow_ups"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    counselor_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    alert_id = Column(Integer, ForeignKey("counselor_alerts.id", ondelete="SET NULL"), nullable=True)
    scheduled_for = Column(DateTime, nullable=False, index=True)
    title = Column(String(200), nullable=False)
    notes = Column(Text, nullable=True)
    contact_method = Column(String(40), default="In-Person", nullable=False)
    status = Column(String(30), default="Pending", nullable=False, index=True)  # Pending, Completed, Rescheduled, Cancelled
    outcome_notes = Column(Text, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utc_now)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now)

    student = relationship("StudentProfile", back_populates="follow_ups")
    counselor = relationship("User", foreign_keys=[counselor_id])


class CounselorStudentAssignment(Base):
    __tablename__ = "counselor_student_assignments"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(
        Integer,
        ForeignKey("student_profiles.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
        index=True,
    )
    counselor_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    assigned_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    assignment_status = Column(String(30), default="Assigned", nullable=False, index=True)
    assigned_at = Column(DateTime, default=utc_now, nullable=False)
    reassigned_at = Column(DateTime, nullable=True)
    previous_counselor_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    student = relationship("StudentProfile", back_populates="assignment")
    counselor = relationship("User", foreign_keys=[counselor_id])
    assigned_by = relationship("User", foreign_keys=[assigned_by_user_id])
    previous_counselor = relationship("User", foreign_keys=[previous_counselor_id])


class AssignmentHistory(Base):
    __tablename__ = "assignment_history"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    counselor_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    previous_counselor_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    action = Column(String(40), nullable=False, index=True)
    performed_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utc_now, nullable=False, index=True)

    student = relationship("StudentProfile", back_populates="assignment_history")
    counselor = relationship("User", foreign_keys=[counselor_id])
    previous_counselor = relationship("User", foreign_keys=[previous_counselor_id])
    performed_by = relationship("User", foreign_keys=[performed_by_user_id])


class AssignmentRequest(Base):
    __tablename__ = "assignment_requests"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    requesting_counselor_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    target_counselor_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    request_type = Column(String(30), default="REASSIGN", nullable=False)  # REASSIGN | RELEASE
    reason = Column(Text, nullable=False)
    status = Column(String(30), default="Pending", nullable=False, index=True)  # Pending | Approved | Rejected
    reviewed_by_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    review_notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utc_now, nullable=False, index=True)
    reviewed_at = Column(DateTime, nullable=True)

    student = relationship("StudentProfile", back_populates="assignment_requests")
    requesting_counselor = relationship("User", foreign_keys=[requesting_counselor_id])
    target_counselor = relationship("User", foreign_keys=[target_counselor_id])
    reviewed_by = relationship("User", foreign_keys=[reviewed_by_user_id])


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    actor_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    actor_role = Column(String(30), nullable=False)
    action = Column(String(80), nullable=False, index=True)
    target_type = Column(String(50), nullable=False)
    target_id = Column(Integer, nullable=True)
    details = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utc_now, index=True)


class WellbeingReport(Base):
    __tablename__ = "wellbeing_reports"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    counselor_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)

    # Section A: Emotional & Personal Wellbeing
    emotional_state = Column(String(50), nullable=False)
    stress_level = Column(Integer, nullable=False)
    motivation_level = Column(Integer, nullable=False)
    concentration_difficulty = Column(String(30), nullable=False)
    loneliness_level = Column(String(30), nullable=False)
    daily_activity_interest = Column(String(30), nullable=False)
    wants_counselor_discussion = Column(Boolean, default=False, nullable=False)
    emotional_private_note = Column(Text, nullable=True)

    # Section B: Academic Performance & Pressure
    subject_understanding_difficulty = Column(Integer, nullable=False)
    assignment_completion_status = Column(String(40), nullable=False)
    exam_prep_difficulty = Column(Integer, nullable=False)
    academic_workload_level = Column(String(30), nullable=False)
    attendance_difficulty = Column(String(30), nullable=False)
    time_management_rating = Column(Integer, nullable=False)
    project_practical_difficulty = Column(Integer, nullable=False)
    academic_motivation = Column(Integer, nullable=False)
    academic_progress_satisfaction = Column(Integer, nullable=False)
    biggest_academic_difficulties = Column(Text, nullable=True)  # JSON list

    # Section C: Lifestyle & Daily Routine
    sleep_hours = Column(Float, nullable=False)
    sleep_quality_rating = Column(String(30), nullable=False)
    meal_regularity = Column(String(30), nullable=False)
    appetite_changes = Column(String(40), nullable=False)
    physical_activity_level = Column(String(30), nullable=False)
    daily_screen_time_hours = Column(Float, nullable=False)
    social_interaction_level = Column(String(30), nullable=False)
    energy_level = Column(Integer, nullable=False)
    routine_consistency = Column(String(30), nullable=False)

    # Section D: Personal & Family Challenges (Optional Confidential)
    personal_concerns = Column(Text, nullable=True)  # JSON list
    social_support_availability = Column(String(30), nullable=True)
    personal_private_note = Column(Text, nullable=True)

    # Section E: Support Requirements
    support_options = Column(Text, nullable=True)  # JSON list
    private_message_to_counselor = Column(Text, nullable=True)
    support_requested = Column(Boolean, default=False, nullable=False, index=True)
    support_status = Column(String(40), default="Doing Well", nullable=False, index=True)
    management_category = Column(String(40), default="Doing Well", nullable=False, index=True)
    is_requested_followup = Column(Boolean, default=False, nullable=False)

    created_at = Column(DateTime, default=utc_now, nullable=False, index=True)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now, nullable=False)

    student = relationship("StudentProfile", back_populates="wellbeing_reports")
    counselor = relationship("User", foreign_keys=[counselor_id])


class SupportRequest(Base):
    __tablename__ = "support_requests"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    counselor_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    report_id = Column(Integer, ForeignKey("wellbeing_reports.id", ondelete="SET NULL"), nullable=True)
    support_types = Column(Text, nullable=True)  # JSON list
    message = Column(Text, nullable=True)
    status = Column(String(40), default="New Request", nullable=False, index=True)
    follow_up_date = Column(String(30), nullable=True)
    created_at = Column(DateTime, default=utc_now, nullable=False, index=True)
    updated_at = Column(DateTime, default=utc_now, onupdate=utc_now, nullable=False)

    student = relationship("StudentProfile", back_populates="support_requests")
    counselor = relationship("User", foreign_keys=[counselor_id])
    report = relationship("WellbeingReport", foreign_keys=[report_id])
    interventions = relationship(
        "WellbeingIntervention",
        back_populates="support_request",
        order_by="desc(WellbeingIntervention.created_at)",
        cascade="all, delete-orphan",
    )


class WellbeingIntervention(Base):
    __tablename__ = "wellbeing_interventions"

    id = Column(Integer, primary_key=True, index=True)
    student_id = Column(Integer, ForeignKey("student_profiles.id", ondelete="CASCADE"), nullable=False, index=True)
    support_request_id = Column(Integer, ForeignKey("support_requests.id", ondelete="CASCADE"), nullable=True, index=True)
    report_id = Column(Integer, ForeignKey("wellbeing_reports.id", ondelete="SET NULL"), nullable=True)
    counselor_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    status_after = Column(String(40), nullable=False)
    action_type = Column(String(50), default="Intervention Note", nullable=False)
    notes = Column(Text, nullable=False)
    follow_up_date = Column(String(30), nullable=True)
    created_at = Column(DateTime, default=utc_now, nullable=False, index=True)

    student = relationship("StudentProfile", back_populates="wellbeing_interventions")
    support_request = relationship("SupportRequest", back_populates="interventions")
    counselor = relationship("User", foreign_keys=[counselor_id])
