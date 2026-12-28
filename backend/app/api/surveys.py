"""
api/surveys.py
Protected endpoints for submitting well-being surveys, logging AI risk assessments,
auto-triggering counselor alerts on high-risk scores, and fetching survey history.
"""

from typing import List, Optional
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..core.security import assert_student_access, get_current_user
from ..database import get_db
from ..models import User
from ..schemas import RiskAssessmentResponse, SurveyHistoryResponse, SurveyInputSchema
from ..services.survey_service import (
    get_latest_student_assessment,
    get_student_survey_history,
    submit_student_survey,
)

router = APIRouter(prefix="/api/surveys", tags=["Surveys & Assessments"])


@router.post("/submit/{student_id}", response_model=RiskAssessmentResponse)
def submit_survey(
    student_id: int,
    input_data: SurveyInputSchema,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """
    Persists student check-in survey, executes AI model inference,
    stores the assessment record, and triggers a Counselor Alert if High Risk.
    """
    assert_student_access(current_user, student_id, db=db)
    return submit_student_survey(db, student_id, input_data)


@router.get("/history/{student_id}", response_model=List[SurveyHistoryResponse])
def get_survey_history(
    student_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Retrieves chronological survey check-ins and risk scores for trend graphs."""
    assert_student_access(current_user, student_id, db=db)
    return get_student_survey_history(db, student_id)


@router.get("/latest/{student_id}", response_model=Optional[RiskAssessmentResponse])
def get_latest_assessment(
    student_id: int,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Retrieves the student's most recent full AI assessment and recommendations."""
    assert_student_access(current_user, student_id, db=db)
    return get_latest_student_assessment(db, student_id)
