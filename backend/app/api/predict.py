"""
api/predict.py
FastAPI Router for Real-time AI Risk Inference and Model Introspection.
"""

from fastapi import APIRouter, HTTPException

from ..core.logging_config import logger
from ..schemas import RiskAssessmentResponse, SurveyInputSchema
from ..services.prediction_service import evaluate_burnout_risk, get_model_benchmark_info

router = APIRouter(prefix="/api/predict", tags=["AI Risk Prediction"])


@router.post("/evaluate", response_model=RiskAssessmentResponse)
def evaluate_risk(input_data: SurveyInputSchema):
    """
    Calculates student burnout risk on-the-fly without database commitment.
    Used for instant simulator and sensitivity exploration.
    """
    try:
        return evaluate_burnout_risk(input_data)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.exception("Prediction evaluation failed")
        raise HTTPException(status_code=500, detail="Prediction evaluation failed.") from e


@router.get("/model-info")
def get_model_benchmark():
    """
    Retrieves comparative metrics across Logistic Regression, Random Forest,
    XGBoost, and SVM, as well as feature importance rankings.
    """
    try:
        return get_model_benchmark_info()
    except Exception as e:
        logger.exception("Failed to load model benchmark metrics")
        raise HTTPException(status_code=500, detail="Unable to load model benchmark info.") from e
