"""
api/analytics.py
Role-protected Cohort-Level Mental Health Analytics & Risk Distribution Statistics.
"""

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from ..core.security import require_role
from ..database import get_db
from ..models import User
from ..schemas import CohortStatsResponse
from ..services.counselor_service import get_cohort_summary

router = APIRouter(prefix="/api/analytics", tags=["Cohort Analytics"])


@router.get("/cohort-summary", response_model=CohortStatsResponse)
def cohort_summary(
    stale_days: int = Query(7, ge=1, le=90),
    current_user: User = Depends(require_role("counselor", "admin")),
    db: Session = Depends(get_db),
):
    """Returns cohort KPI cards and department breakdown scoped to authorized students."""
    return get_cohort_summary(db, stale_days=stale_days, counselor=current_user)
