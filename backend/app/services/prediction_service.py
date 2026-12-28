"""
services/prediction_service.py
Service wrapper around the ML BurnoutPredictor and recommendation engine.
"""

import json
import os
from typing import Any, Dict

from ml.predictor import get_predictor
from ..core.config import PROJECT_ROOT
from ..recommendations import evaluate_submission_factors, generate_recommendations
from ..schemas import (
    RecommendationItem,
    RiskAssessmentResponse,
    SubmissionFeedback,
    SurveyInputSchema,
)


def evaluate_burnout_risk(input_data: SurveyInputSchema) -> RiskAssessmentResponse:
    """Runs stateless real-time ML inference and recommendation generation."""
    payload = input_data.model_dump()
    predictor = get_predictor()
    pred_result = predictor.predict(payload)
    recs_raw = generate_recommendations(pred_result["risk_level"], payload)
    feedback_raw = evaluate_submission_factors(
        pred_result["risk_level"], payload, use_external_llm=False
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
        risk_level=pred_result["risk_level"],
        risk_score=pred_result["risk_score"],
        risk_color=pred_result["risk_color"],
        probabilities=pred_result["probabilities"],
        primary_drivers=pred_result["primary_drivers"],
        protective_factors=pred_result["protective_factors"],
        model_used=pred_result["model_used"],
        recommendations=recs,
        submission_feedback=SubmissionFeedback(**feedback_raw),
    )


def get_model_benchmark_info() -> Dict[str, Any]:
    """Loads saved ML benchmark metrics or runs training if missing."""
    metrics_path = PROJECT_ROOT / "ml" / "saved_models" / "model_metrics.json"
    if not metrics_path.exists():
        from ml.train_models import train_and_evaluate_all

        return train_and_evaluate_all()

    with open(metrics_path, "r", encoding="utf-8") as f:
        return json.load(f)
