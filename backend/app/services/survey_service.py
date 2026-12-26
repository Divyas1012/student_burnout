"""
services/survey_service.py
Business logic for student well-being check-ins, risk persistence,
automated counselor alerts, live hub event publication, and history retrieval.
"""

import json
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ml.predictor import get_predictor
from ..core.live_events import live_hub
from ..database import db_transaction
from ..models import CounselorAlert, RiskAssessment, StudentProfile, SurveyCheckIn, User
from ..recommendations import evaluate_submission_factors, generate_recommendations
from .notification_service import create_notification
from ..schemas import (
    RecommendationItem,
    RiskAssessmentResponse,
    SubmissionFeedback,
    SurveyHistoryResponse,
    SurveyInputSchema,
)


def survey_to_history_item(s: SurveyCheckIn) -> SurveyHistoryResponse:
    """Converts a SurveyCheckIn ORM object into a complete SurveyHistoryResponse."""
    return SurveyHistoryResponse(
        id=s.id,
        created_at=s.created_at,
        gpa=s.gpa,
        study_hours_per_day=s.study_hours_per_day,
        academic_workload=s.academic_workload,
        exam_pressure=s.exam_pressure,
        attendance_percentage=s.attendance_percentage,
        sleep_hours_per_night=s.sleep_hours_per_night,
        sleep_quality=s.sleep_quality,
        screen_time_hours=s.screen_time_hours,
        exercise_days=s.exercise_days,
        social_support=s.social_support,
        mood_energy=s.mood_energy,
        self_reported_stress=s.self_reported_stress,
        feeling_overwhelmed=s.feeling_overwhelmed,
        notes=s.notes,
        risk_score=s.assessment.risk_score if s.assessment else None,
        risk_level=s.assessment.risk_level if s.assessment else None,
        risk_color=s.assessment.risk_color if s.assessment else None,
    )


def build_assessment_response(
    survey: SurveyCheckIn,
    assessment: RiskAssessment,
    probabilities: Optional[dict] = None,
    use_external_llm: bool = False,
) -> RiskAssessmentResponse:
    """Builds a full RiskAssessmentResponse from persisted survey + assessment rows."""
    drivers = json.loads(assessment.top_drivers) if assessment.top_drivers else []
    protective = json.loads(assessment.protective_factors) if assessment.protective_factors else []

    survey_dict = {
        "gpa": survey.gpa,
        "study_hours_per_day": survey.study_hours_per_day,
        "academic_workload": survey.academic_workload,
        "exam_pressure": survey.exam_pressure,
        "attendance_percentage": survey.attendance_percentage,
        "sleep_hours_per_night": survey.sleep_hours_per_night,
        "sleep_quality": survey.sleep_quality,
        "screen_time_hours": survey.screen_time_hours,
        "exercise_days": survey.exercise_days,
        "social_support": survey.social_support,
        "mood_energy": survey.mood_energy,
        "self_reported_stress": survey.self_reported_stress,
        "feeling_overwhelmed": survey.feeling_overwhelmed,
    }
    recs_raw = generate_recommendations(assessment.risk_level, survey_dict)
    feedback_raw = evaluate_submission_factors(
        assessment.risk_level, survey_dict, use_external_llm=use_external_llm
    )
    recs = [
        RecommendationItem(
            title=r["title"],
            category=r["category"],
            priority=r["priority"],
            action_steps=r["action_steps"],
            icon=r["icon"],
        )
        for r in recs_raw
    ]

    return RiskAssessmentResponse(
        id=assessment.id,
        risk_level=assessment.risk_level,
        risk_score=assessment.risk_score,
        risk_color=assessment.risk_color,
        probabilities=probabilities or {},
        primary_drivers=drivers,
        protective_factors=protective,
        model_used=assessment.model_version,
        recommendations=recs,
        submission_feedback=SubmissionFeedback(**feedback_raw),
        created_at=assessment.created_at,
    )


def submit_student_survey(
    db: Session, student_id: int, input_data: SurveyInputSchema
) -> RiskAssessmentResponse:
    """Persists survey, executes ML inference, stores assessment, and triggers high-risk alert atomically."""
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student profile not found.")

    payload = input_data.model_dump()
    predictor = get_predictor()
    pred_result = predictor.predict(payload)
    now = datetime.now(timezone.utc)
    student_name = student.user.name if student.user else student.student_id_number

    prev_assessment = (
        db.query(RiskAssessment)
        .filter(RiskAssessment.student_id == student.id)
        .order_by(RiskAssessment.created_at.desc())
        .first()
    )
    prev_score = float(prev_assessment.risk_score) if prev_assessment else None
    risk_delta = round(float(pred_result["risk_score"]) - prev_score, 1) if prev_score is not None else None
    significant_increase = risk_delta is not None and risk_delta >= 10.0

    counselor_id = student.assigned_counselor_id

    with db_transaction(db):
        survey_record = SurveyCheckIn(
            student_id=student.id,
            gpa=input_data.gpa,
            study_hours_per_day=input_data.study_hours_per_day,
            academic_workload=input_data.academic_workload,
            exam_pressure=input_data.exam_pressure,
            attendance_percentage=input_data.attendance_percentage,
            sleep_hours_per_night=input_data.sleep_hours_per_night,
            sleep_quality=input_data.sleep_quality,
            screen_time_hours=input_data.screen_time_hours,
            exercise_days=input_data.exercise_days,
            social_support=input_data.social_support,
            mood_energy=input_data.mood_energy,
            self_reported_stress=input_data.self_reported_stress,
            feeling_overwhelmed=input_data.feeling_overwhelmed,
            notes=input_data.notes,
            created_at=now,
        )
        db.add(survey_record)
        db.flush()

        assessment_record = RiskAssessment(
            survey_id=survey_record.id,
            student_id=student.id,
            risk_score=pred_result["risk_score"],
            risk_level=pred_result["risk_level"],
            risk_color=pred_result["risk_color"],
            top_drivers=json.dumps(pred_result["primary_drivers"]),
            protective_factors=json.dumps(pred_result["protective_factors"]),
            model_version=pred_result["model_used"],
            created_at=now,
        )
        db.add(assessment_record)
        db.flush()

        student.last_activity_at = now
        should_alert = pred_result["risk_level"] == "High" or significant_increase
        if should_alert:
            if student.counselor_status in ("Pending", "Resolved"):
                student.counselor_status = "New Alert"
            reason_parts = []
            if pred_result["risk_level"] == "High":
                reason_parts.append(f"High burnout risk score ({pred_result['risk_score']}%)")
            if significant_increase:
                reason_parts.append(f"Risk escalated (+{risk_delta}% from {prev_score}%)")
            if input_data.sleep_hours_per_night < 5.0:
                reason_parts.append(f"Sleep deficit ({input_data.sleep_hours_per_night}h)")
            reason_text = "; ".join(reason_parts) + " — human counselor review recommended."

            alert = CounselorAlert(
                student_id=student.id,
                risk_assessment_id=assessment_record.id,
                risk_score=pred_result["risk_score"],
                risk_level=pred_result["risk_level"],
                status="NEW",
                alert_reason=reason_text,
                created_at=now,
                updated_at=now,
            )
            db.add(alert)
            db.flush()

            if counselor_id:
                create_notification(
                    db=db,
                    user_id=counselor_id,
                    category="risk_alert",
                    title=f"Risk Review Alert: {student_name}",
                    message=f"{student_name} ({student.student_id_number}) requires human counselor review ({pred_result['risk_level']}, {pred_result['risk_score']}%).",
                    target_page="counselor:alerts",
                    reference_type="counselor_alert",
                    reference_id=alert.id,
                )

        if student.user_id:
            create_notification(
                db=db,
                user_id=student.user_id,
                category="wellness",
                title="Please review your latest wellness update",
                message="Your latest assessment and personalized recovery suggestions are ready on your dashboard.",
                target_page="dashboard",
                reference_type="assessment",
                reference_id=assessment_record.id,
            )

    db.refresh(survey_record)
    db.refresh(assessment_record)

    live_hub.publish(
        "survey_submitted",
        f"{student_name} completed check-in ({pred_result['risk_level']} Risk, {pred_result['risk_score']}%)",
        student_id=student.id,
    )

    return build_assessment_response(
        survey_record,
        assessment_record,
        probabilities=pred_result["probabilities"],
        use_external_llm=True,
    )


def get_student_survey_history(db: Session, student_id: int) -> List[SurveyHistoryResponse]:
    """Retrieves chronological survey check-ins for a student."""
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student profile not found.")

    surveys = (
        db.query(SurveyCheckIn)
        .filter(SurveyCheckIn.student_id == student_id)
        .order_by(SurveyCheckIn.created_at.asc())
        .all()
    )
    return [survey_to_history_item(s) for s in surveys]


def get_latest_student_assessment(
    db: Session, student_id: int
) -> Optional[RiskAssessmentResponse]:
    """Returns the student's latest RiskAssessment with recommendations, or None if unassessed."""
    student = db.query(StudentProfile).filter(StudentProfile.id == student_id).first()
    if not student:
        raise HTTPException(status_code=404, detail="Student profile not found.")

    latest_survey = (
        db.query(SurveyCheckIn)
        .filter(SurveyCheckIn.student_id == student_id)
        .order_by(SurveyCheckIn.created_at.desc())
        .first()
    )
    if not latest_survey or not latest_survey.assessment:
        return None

    return build_assessment_response(latest_survey, latest_survey.assessment)
