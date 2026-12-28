"""
schemas.py
Pydantic v2 Models for Input Validation, Data Serialization, and API Responses.
"""

import re
from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator


EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class SurveyInputSchema(BaseModel):
    # Academic
    gpa: float = Field(..., ge=0.0, le=10.0, description="Current Cumulative Grade Point Average (CGPA 0.0 - 10.0)")
    study_hours_per_day: float = Field(..., ge=0.0, le=18.0, description="Average daily study hours")
    academic_workload: int = Field(..., ge=1, le=10, description="Perceived course workload (1-10)")
    exam_pressure: int = Field(..., ge=0, le=10, description="Immediate exams or major deadlines (0-10)")
    attendance_percentage: float = Field(..., ge=0.0, le=100.0, description="Class attendance percentage")

    # Lifestyle
    sleep_hours_per_night: float = Field(..., ge=1.0, le=14.0, description="Average night sleep duration in hours")
    sleep_quality: int = Field(..., ge=1, le=10, description="Subjective sleep quality rating (1-10)")
    screen_time_hours: float = Field(..., ge=0.0, le=20.0, description="Daily leisure/total screen exposure")
    exercise_days: int = Field(..., ge=0, le=7, description="Days of moderate-to-vigorous physical exercise")
    social_support: int = Field(..., ge=1, le=10, description="Sense of peer and community support (1-10)")

    # Psychological
    mood_energy: int = Field(..., ge=1, le=10, description="Overall vitality and emotional mood (1-10)")
    self_reported_stress: int = Field(..., ge=1, le=10, description="Perceived stress level (1-10)")
    feeling_overwhelmed: int = Field(..., ge=1, le=10, description="Frequency of feeling overwhelmed (1-10)")

    notes: Optional[str] = Field(None, max_length=2000, description="Optional personal reflection notes")


class RecommendationItem(BaseModel):
    title: str
    category: str
    priority: str
    action_steps: List[str]
    icon: str


class FactorImprovementItem(BaseModel):
    factor: str
    category: str
    current_value: str
    target_value: str
    priority: str
    recommendation: str


class FactorPerfectItem(BaseModel):
    factor: str
    category: str
    current_value: str
    target_value: str
    message: str


class RagSourceItem(BaseModel):
    id: str
    title: str
    source: str
    category: str
    relevance_score: float
    excerpt: str


class SubmissionFeedback(BaseModel):
    summary: str
    areas_to_improve: List[FactorImprovementItem] = []
    perfect_areas: List[FactorPerfectItem] = []
    llm_engine: Optional[str] = None
    llm_narrative: Optional[str] = None
    improve_highlight: Optional[str] = None
    excellent_highlight: Optional[str] = None
    rag_sources: List[RagSourceItem] = []


class RiskAssessmentResponse(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    id: Optional[int] = None
    risk_level: str
    risk_score: float
    risk_color: str
    probabilities: Dict[str, float]
    primary_drivers: List[str]
    protective_factors: List[str]
    model_used: str
    recommendations: List[RecommendationItem]
    submission_feedback: Optional[SubmissionFeedback] = None
    created_at: Optional[datetime] = None


class SurveyHistoryResponse(BaseModel):
    id: int
    created_at: datetime
    gpa: float
    study_hours_per_day: float
    academic_workload: int
    exam_pressure: int
    attendance_percentage: float
    sleep_hours_per_night: float
    sleep_quality: int
    screen_time_hours: float
    exercise_days: int
    social_support: int
    mood_energy: int
    self_reported_stress: int
    feeling_overwhelmed: int
    notes: Optional[str] = None
    risk_score: Optional[float] = None
    risk_level: Optional[str] = None
    risk_color: Optional[str] = None


class CounselorNoteResponse(BaseModel):
    id: int
    counselor_name: str
    note_content: str
    action_taken: str
    created_at: datetime


class CounselorAlertResponse(BaseModel):
    id: int
    student_id: int
    student_name: str
    student_id_number: str
    department: str
    phone: Optional[str] = None
    parent_contact: Optional[str] = None
    risk_score: float
    previous_risk_score: Optional[float] = None
    risk_level: str
    status: str
    alert_reason: Optional[str] = None
    contributing_factors: List[str] = []
    created_at: datetime
    updated_at: datetime
    notes_count: int
    recent_notes: List[CounselorNoteResponse] = []


class AlertStatusUpdateSchema(BaseModel):
    status: Literal[
        "NEW",
        "IN_REVIEW",
        "CONTACTED",
        "RESOLVED",
        "New Alert",
        "Under Review",
        "Student Contacted",
        "Parent Contacted",
        "Follow-up Required",
        "Monitoring",
        "Resolved",
    ] = Field(..., description="Alert / Case status")
    counselor_name: Optional[str] = Field(None, max_length=100)
    note_content: Optional[str] = Field(None, max_length=2000)
    action_taken: Optional[str] = Field(None, max_length=100)

    @field_validator("status", mode="before")
    @classmethod
    def normalize_status(cls, v: Any) -> str:
        raw = str(v or "").strip()
        upper_legacy = {"NEW", "IN_REVIEW", "CONTACTED", "RESOLVED"}
        if raw in upper_legacy:
            return raw
        title_map = {
            "new alert": "New Alert",
            "under review": "Under Review",
            "student contacted": "Student Contacted",
            "parent contacted": "Parent Contacted",
            "follow-up required": "Follow-up Required",
            "monitoring": "Monitoring",
            "resolved": "Resolved",
        }
        return title_map.get(raw.lower(), raw)


class StudentCounselorStatusUpdateSchema(BaseModel):
    counselor_status: Literal[
        "Pending",
        "Contacted",
        "Monitoring",
        "Resolved",
        "New Alert",
        "Under Review",
        "Student Contacted",
        "Parent Contacted",
        "Follow-up Required",
    ] = Field(..., description="Counselor tracking case status")
    note_content: Optional[str] = Field(None, max_length=2000)
    action_taken: Optional[str] = Field(None, max_length=100)

    @field_validator("counselor_status", mode="before")
    @classmethod
    def normalize_counselor_status(cls, v: Any) -> str:
        raw = str(v or "").strip().lower()
        mapping = {
            "pending": "Pending",
            "contacted": "Contacted",
            "monitoring": "Monitoring",
            "resolved": "Resolved",
            "new alert": "New Alert",
            "under review": "Under Review",
            "student contacted": "Student Contacted",
            "parent contacted": "Parent Contacted",
            "follow-up required": "Follow-up Required",
        }
        return mapping.get(raw, str(v).strip())


class CohortStatsResponse(BaseModel):
    total_students: int
    assessed_students: int
    low_risk_count: int
    moderate_risk_count: int
    high_risk_count: int
    active_alerts: int
    attention_required_count: int = 0
    overdue_updates_count: int = 0
    average_stress: float
    average_sleep: float
    average_burnout_score: float
    department_breakdown: Dict[str, Dict[str, int]] = {}


class CounselorCommunicationCreateSchema(BaseModel):
    channel: Literal["Email", "Phone", "In-Person", "Parent Outreach", "Portal"] = "Email"
    summary: str = Field(..., min_length=2, max_length=2000)
    action_taken: Optional[str] = Field("Follow-up Logged", max_length=120)
    follow_up_date: Optional[str] = Field(None, max_length=30)
    counselor_status: Optional[
        Literal[
            "Pending",
            "Contacted",
            "Monitoring",
            "Resolved",
            "New Alert",
            "Under Review",
            "Student Contacted",
            "Parent Contacted",
            "Follow-up Required",
        ]
    ] = None


class CallLogCreateSchema(BaseModel):
    target: Literal["student", "parent"] = "student"
    phone_number: Optional[str] = Field(None, max_length=30)
    notes: Optional[str] = Field(None, max_length=500)
    update_status: bool = True


class WellbeingCheckInCreateSchema(BaseModel):
    status_choice: Literal[
        "I'm doing fine",
        "I need support",
        "I want to talk to my counselor",
    ]
    note: Optional[str] = Field(None, max_length=1000)


class WellbeingCheckInResponse(BaseModel):
    id: int
    student_id: int
    status_choice: str
    note: Optional[str] = None
    created_at: datetime


class MessageCreateSchema(BaseModel):
    body: str = Field(..., min_length=1, max_length=3000)


class MessageResponse(BaseModel):
    id: int
    conversation_id: int
    sender_user_id: int
    sender_name: str
    sender_role: str
    body: str
    is_read: bool
    read_at: Optional[datetime] = None
    created_at: datetime


class ConversationSummaryResponse(BaseModel):
    id: int
    student_id: int
    student_name: str
    usn: str
    department: str
    flagged_for_followup: bool
    unread_count: int
    last_message_preview: str
    last_message_at: Optional[datetime] = None


class ConversationDetailResponse(BaseModel):
    id: int
    student_id: int
    student_name: str
    usn: str
    student_phone: Optional[str] = None
    counselor_id: Optional[int] = None
    counselor_name: str
    flagged_for_followup: bool
    unread_count: int
    messages: List[MessageResponse] = []


class AnnouncementCreateSchema(BaseModel):
    title: str = Field(..., min_length=3, max_length=200)
    description: str = Field(..., min_length=3, max_length=5000)
    priority: Literal["Low", "Normal", "High", "Urgent"] = "Normal"
    target_type: Literal["ALL", "DEPARTMENT", "SEMESTER", "SELECTED"] = "ALL"
    target_value: Optional[str] = Field(None, max_length=200)
    target_student_ids: Optional[List[int]] = None
    attachment_name: Optional[str] = Field(None, max_length=255)
    attachment_url: Optional[str] = Field(None, max_length=500)
    publish_at: Optional[datetime] = None
    expires_at: Optional[datetime] = None


class AnnouncementUpdateSchema(BaseModel):
    title: Optional[str] = Field(None, min_length=3, max_length=200)
    description: Optional[str] = Field(None, min_length=3, max_length=5000)
    priority: Optional[Literal["Low", "Normal", "High", "Urgent"]] = None
    target_type: Optional[Literal["ALL", "DEPARTMENT", "SEMESTER", "SELECTED"]] = None
    target_value: Optional[str] = Field(None, max_length=200)
    target_student_ids: Optional[List[int]] = None
    attachment_name: Optional[str] = Field(None, max_length=255)
    attachment_url: Optional[str] = Field(None, max_length=500)
    publish_at: Optional[datetime] = None
    expires_at: Optional[datetime] = None
    status: Optional[Literal["Published", "Scheduled", "Archived", "Withdrawn"]] = None


class AnnouncementResponse(BaseModel):
    id: int
    counselor_id: int
    counselor_name: str
    title: str
    description: str
    priority: str
    target_type: str
    target_value: Optional[str] = None
    target_student_ids: List[int] = []
    attachment_name: Optional[str] = None
    attachment_url: Optional[str] = None
    status: str
    publish_at: datetime
    expires_at: Optional[datetime] = None
    total_recipients: int = 0
    read_count: int = 0
    created_at: datetime


class StudentAnnouncementResponse(BaseModel):
    id: int
    title: str
    description: str
    priority: str
    counselor_name: str
    attachment_name: Optional[str] = None
    attachment_url: Optional[str] = None
    publish_at: datetime
    expires_at: Optional[datetime] = None
    is_read: bool
    read_at: Optional[datetime] = None


class NotificationResponse(BaseModel):
    id: int
    category: str
    title: str
    message: str
    target_page: str
    reference_type: Optional[str] = None
    reference_id: Optional[int] = None
    is_read: bool
    read_at: Optional[datetime] = None
    created_at: datetime


class NotificationsListResponse(BaseModel):
    unread_count: int
    items: List[NotificationResponse] = []


class FollowUpCreateSchema(BaseModel):
    student_id: int
    alert_id: Optional[int] = None
    scheduled_for: datetime
    title: str = Field(..., min_length=2, max_length=200)
    notes: Optional[str] = Field(None, max_length=2000)
    contact_method: Literal["In-Person", "Phone", "Video", "Email", "Parent Outreach"] = "In-Person"


class FollowUpUpdateSchema(BaseModel):
    status: Optional[Literal["Pending", "Completed", "Rescheduled", "Cancelled"]] = None
    scheduled_for: Optional[datetime] = None
    outcome_notes: Optional[str] = Field(None, max_length=2000)
    notes: Optional[str] = Field(None, max_length=2000)
    reopen_case: bool = False


class FollowUpResponse(BaseModel):
    id: int
    student_id: int
    student_name: str
    usn: str
    counselor_id: int
    counselor_name: str
    alert_id: Optional[int] = None
    scheduled_for: datetime
    title: str
    notes: Optional[str] = None
    contact_method: str
    status: str
    outcome_notes: Optional[str] = None
    completed_at: Optional[datetime] = None
    created_at: datetime


class AuditLogResponse(BaseModel):
    id: int
    actor_user_id: Optional[int] = None
    actor_role: str
    action: str
    target_type: str
    target_id: Optional[int] = None
    details: Optional[str] = None
    created_at: datetime


class CounselorCommunicationResponse(BaseModel):
    id: int
    source_type: str = "communication"  # 'communication' or 'alert_note'
    counselor_name: str
    channel: str
    summary: str
    action_taken: str
    follow_up_date: Optional[str] = None
    alert_id: Optional[int] = None
    created_at: datetime


class AssessmentRecordResponse(BaseModel):
    model_config = ConfigDict(protected_namespaces=())

    assessment_id: int
    survey_id: int
    created_at: datetime
    risk_score: float
    risk_level: str
    risk_color: str
    model_used: str
    primary_drivers: List[str] = []
    protective_factors: List[str] = []
    gpa: float
    study_hours_per_day: float
    academic_workload: int
    exam_pressure: int
    attendance_percentage: float
    sleep_hours_per_night: float
    sleep_quality: int
    screen_time_hours: float
    exercise_days: int
    social_support: int
    mood_energy: int
    self_reported_stress: int
    feeling_overwhelmed: int
    notes: Optional[str] = None


class StudentDetailResponse(BaseModel):
    id: int
    name: str
    email: str
    usn: str
    student_id_number: str
    department: str
    year_of_study: int
    semester: int
    phone: Optional[str] = None
    parent_contact: Optional[str] = None
    counselor_status: str = "Pending"
    latest_risk_level: str = "Unassessed"
    latest_risk_score: Optional[float] = None
    previous_risk_score: Optional[float] = None
    risk_delta: Optional[float] = None
    risk_trend: str = "No Assessments"
    last_assessment_at: Optional[datetime] = None
    last_activity_at: Optional[datetime] = None
    days_since_update: Optional[int] = None
    needs_recent_update: bool = True
    requires_attention: bool = False
    attention_reasons: List[str] = []
    latest_assessment: Optional[RiskAssessmentResponse] = None
    assessments: List[AssessmentRecordResponse] = []
    history: List[SurveyHistoryResponse] = []
    alerts: List[CounselorAlertResponse] = []
    communications: List[CounselorCommunicationResponse] = []


class UserRegisterRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=120)
    password: str = Field(..., min_length=6, max_length=100)
    role: Literal["student", "counselor", "admin"] = Field("student", description="'student', 'counselor', or 'admin'")
    student_id_number: Optional[str] = Field(None, max_length=50, description="Unique Student Number (USN)")
    department: Optional[str] = Field("Computer Science & Engineering", max_length=100)
    year_of_study: Optional[int] = Field(3, ge=1, le=6)
    semester: Optional[int] = Field(None, ge=1, le=12)
    phone: Optional[str] = Field(None, max_length=30)
    parent_contact: Optional[str] = Field(None, max_length=30)

    @field_validator("email")
    @classmethod
    def validate_email_format(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if not EMAIL_REGEX.match(cleaned):
            raise ValueError("Please provide a valid email address.")
        return cleaned

    @field_validator("role", mode="before")
    @classmethod
    def normalize_role(cls, v: Any) -> str:
        return str(v or "student").strip().lower()


class UserLoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=120)
    password: str = Field(..., min_length=1, max_length=100)

    @field_validator("email")
    @classmethod
    def clean_email(cls, v: str) -> str:
        return v.strip().lower()


class UserProfileUpdateSchema(BaseModel):
    name: Optional[str] = Field(None, min_length=2, max_length=120)
    email: Optional[str] = Field(None, min_length=3, max_length=120)
    department: Optional[str] = Field(None, min_length=2, max_length=120)
    year_of_study: Optional[int] = Field(None, ge=1, le=6)
    semester: Optional[int] = Field(None, ge=1, le=12)
    phone: Optional[str] = Field(None, max_length=30)
    parent_contact: Optional[str] = Field(None, max_length=30)
    designation: Optional[str] = Field(None, max_length=120)
    specialization: Optional[str] = Field(None, max_length=200)
    office_location: Optional[str] = Field(None, max_length=160)
    office_hours: Optional[str] = Field(None, max_length=160)
    max_caseload: Optional[int] = Field(None, ge=1, le=500)
    bio: Optional[str] = Field(None, max_length=1000)


class PasswordChangeSchema(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=100)
    new_password: str = Field(..., min_length=6, max_length=100)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: Dict[str, Any]


class AllocationStudentResponse(BaseModel):
    student_id: int
    user_id: int
    name: str
    email: str
    usn: str
    department: str
    year_of_study: int
    semester: int
    phone: Optional[str] = None
    registered_at: Optional[datetime] = None
    assignment_status: str
    assigned_counselor_id: Optional[int] = None
    assigned_counselor_name: Optional[str] = None
    assigned_at: Optional[datetime] = None


class AssignToMeRequest(BaseModel):
    student_ids: List[int] = Field(..., min_length=1, max_length=200)


class AdminAssignRequest(BaseModel):
    student_ids: List[int] = Field(..., min_length=1, max_length=200)
    counselor_id: int
    notes: Optional[str] = Field(None, max_length=500)


class AdminReassignRequest(BaseModel):
    student_id: int
    new_counselor_id: int
    notes: Optional[str] = Field(None, max_length=500)


class UnassignRequest(BaseModel):
    notes: Optional[str] = Field(None, max_length=500)


class AssignmentActionResponse(BaseModel):
    assigned_ids: List[int] = []
    skipped: List[Dict[str, Any]] = []
    message: str


class AssignmentRequestCreateSchema(BaseModel):
    student_id: int
    request_type: Literal["REASSIGN", "RELEASE"] = "REASSIGN"
    target_counselor_id: Optional[int] = None
    reason: str = Field(..., min_length=3, max_length=1000)


class AssignmentRequestReviewSchema(BaseModel):
    decision: Literal["Approved", "Rejected"]
    target_counselor_id: Optional[int] = None
    review_notes: Optional[str] = Field(None, max_length=1000)


class AssignmentRequestResponse(BaseModel):
    id: int
    student_id: int
    student_name: str
    usn: str
    requesting_counselor_id: int
    requesting_counselor_name: str
    target_counselor_id: Optional[int] = None
    target_counselor_name: Optional[str] = None
    request_type: str
    reason: str
    status: str
    reviewed_by_name: Optional[str] = None
    review_notes: Optional[str] = None
    created_at: datetime
    reviewed_at: Optional[datetime] = None


class AssignmentHistoryResponse(BaseModel):
    id: int
    student_id: int
    student_name: str
    usn: str
    counselor_id: Optional[int] = None
    counselor_name: Optional[str] = None
    previous_counselor_id: Optional[int] = None
    previous_counselor_name: Optional[str] = None
    action: str
    performed_by_name: Optional[str] = None
    notes: Optional[str] = None
    created_at: datetime


class CounselorWorkloadResponse(BaseModel):
    counselor_id: int
    name: str
    email: str
    assigned_count: int
    pending_alerts: int = 0


class AssignmentOverviewResponse(BaseModel):
    total_students: int
    assigned_count: int
    unassigned_count: int
    pending_requests_count: int
    counselors: List[CounselorWorkloadResponse] = []


class WellbeingReportCreateSchema(BaseModel):
    # Section A: Emotional and Personal Wellbeing
    emotional_state: str = Field(..., min_length=2, max_length=50)
    stress_level: int = Field(..., ge=1, le=10)
    motivation_level: int = Field(..., ge=1, le=10)
    concentration_difficulty: Literal["None", "Mild", "Moderate", "Severe"]
    loneliness_level: Literal["Rarely", "Sometimes", "Often", "Always"]
    daily_activity_interest: Literal["High", "Moderate", "Low"]
    wants_counselor_discussion: bool = False
    emotional_private_note: Optional[str] = Field(None, max_length=2000)

    # Section B: Academic Performance and Pressure
    subject_understanding_difficulty: int = Field(..., ge=1, le=10)
    assignment_completion_status: Literal["On Track", "Slightly Behind", "Significant Backlog", "At Risk"]
    exam_prep_difficulty: int = Field(..., ge=1, le=10)
    academic_workload_level: Literal["Low", "Moderate", "High", "Overwhelming"]
    attendance_difficulty: Literal["None", "Occasional", "Frequent"]
    time_management_rating: int = Field(..., ge=1, le=10)
    project_practical_difficulty: int = Field(..., ge=1, le=10)
    academic_motivation: int = Field(..., ge=1, le=10)
    academic_progress_satisfaction: int = Field(..., ge=1, le=10)
    biggest_academic_difficulties: List[str] = Field(default_factory=list)

    # Section C: Lifestyle and Daily Routine
    sleep_hours: float = Field(..., ge=1.0, le=14.0)
    sleep_quality_rating: Literal["Good", "Fair", "Improving", "Poor"]
    meal_regularity: Literal["Regular", "Irregular", "Often Skipped"]
    appetite_changes: Literal["No Change", "Decreased", "Increased", "Fluctuating"]
    physical_activity_level: Literal["Active (4+ days)", "Moderate (2-3 days)", "Low (0-1 days)"]
    daily_screen_time_hours: float = Field(..., ge=0.0, le=20.0)
    social_interaction_level: Literal["Strong", "Moderate", "Improved", "Limited"]
    energy_level: int = Field(..., ge=1, le=10)
    routine_consistency: Literal["Consistent", "Somewhat Irregular", "Disrupted"]

    # Section D: Personal and Family Challenges (Optional Confidential)
    personal_concerns: List[str] = Field(default_factory=list)
    social_support_availability: Optional[Literal["Strong", "Moderate", "Limited", "None"]] = None
    personal_private_note: Optional[str] = Field(None, max_length=2000)

    # Section E: Support Requirements
    support_options: List[str] = Field(default_factory=list)
    private_message_to_counselor: Optional[str] = Field(None, max_length=2000)


class WellbeingReportResponse(BaseModel):
    id: int
    student_id: int
    student_name: str
    usn: str
    department: str
    semester: int
    counselor_id: Optional[int] = None
    counselor_name: Optional[str] = None

    emotional_state: str
    stress_level: int
    motivation_level: int
    concentration_difficulty: str
    loneliness_level: str
    daily_activity_interest: str
    wants_counselor_discussion: bool
    emotional_private_note: Optional[str] = None

    subject_understanding_difficulty: int
    assignment_completion_status: str
    exam_prep_difficulty: int
    academic_workload_level: str
    attendance_difficulty: str
    time_management_rating: int
    project_practical_difficulty: int
    academic_motivation: int
    academic_progress_satisfaction: int
    biggest_academic_difficulties: List[str] = []

    sleep_hours: float
    sleep_quality_rating: str
    meal_regularity: str
    appetite_changes: str
    physical_activity_level: str
    daily_screen_time_hours: float
    social_interaction_level: str
    energy_level: int
    routine_consistency: str

    personal_concerns: List[str] = []
    social_support_availability: Optional[str] = None
    personal_private_note: Optional[str] = None

    support_options: List[str] = []
    private_message_to_counselor: Optional[str] = None
    support_requested: bool
    support_status: str
    management_category: str
    is_requested_followup: bool
    lifestyle_support_highlights: List[str] = []
    created_at: datetime


class WeeklyCadenceStatusResponse(BaseModel):
    frequency_days: int
    last_submitted_at: Optional[datetime] = None
    next_recommended_at: Optional[datetime] = None
    submitted_this_period: bool
    total_reports: int
    counselor_requested_additional: bool
    additional_report_request_note: Optional[str] = None
    reminder_message: str


class SupportRequestCreateSchema(BaseModel):
    support_types: List[str] = Field(default_factory=list)
    message: str = Field(..., min_length=3, max_length=2000)


class SupportRequestUpdateSchema(BaseModel):
    status: Literal[
        "New Request",
        "Under Review",
        "Student Contacted",
        "Follow-up Required",
        "Monitoring",
        "Resolved",
    ]
    action_type: str = Field("Status Update", max_length=50)
    notes: Optional[str] = Field(None, max_length=2000)
    follow_up_date: Optional[str] = Field(None, max_length=30)


class WellbeingInterventionResponse(BaseModel):
    id: int
    student_id: int
    support_request_id: Optional[int] = None
    report_id: Optional[int] = None
    counselor_name: str
    status_after: str
    action_type: str
    notes: str
    follow_up_date: Optional[str] = None
    created_at: datetime


class SupportRequestResponse(BaseModel):
    id: int
    student_id: int
    student_name: str
    usn: str
    counselor_id: Optional[int] = None
    counselor_name: Optional[str] = None
    report_id: Optional[int] = None
    support_types: List[str] = []
    message: Optional[str] = None
    status: str
    follow_up_date: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    interventions: List[WellbeingInterventionResponse] = []


class WellbeingFrequencyUpdateSchema(BaseModel):
    frequency_days: int = Field(..., ge=1, le=30)
    student_id: Optional[int] = None


class AdditionalReportRequestSchema(BaseModel):
    note: Optional[str] = Field(None, max_length=500)


class ReportComparisonResponse(BaseModel):
    has_comparison: bool
    previous_report_date: Optional[datetime] = None
    latest_report_date: Optional[datetime] = None
    metrics: List[Dict[str, str]] = []
    areas_improved: List[str] = []
    areas_needing_support: List[str] = []
    comparison_note: str
