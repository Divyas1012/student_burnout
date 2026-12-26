"""
test_pipeline.py
Automated Unit Tests for Student Burnout ML Prediction System,
Data Generation, Feature Attribution, Recommendations, and Database ORM Integrity.
Uses an isolated temporary SQLite database.
"""

import os
import sys
import tempfile
import unittest

TEST_DB_FILE = tempfile.NamedTemporaryFile(suffix="_pipeline.db", delete=False).name
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_FILE}"

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from ml.dataset_generator import generate_student_burnout_dataset
from ml.predictor import BurnoutPredictor
from backend.app.recommendations import evaluate_submission_factors, generate_recommendations


class TestBurnoutSystem(unittest.TestCase):

    @classmethod
    def tearDownClass(cls):
        from backend.app.database import engine
        engine.dispose()
        if os.path.exists(TEST_DB_FILE):
            try:
                os.remove(TEST_DB_FILE)
            except OSError:
                pass

    def test_01_dataset_generator(self):
        """Tests synthetic data generation for valid ranges and distributions."""
        df = generate_student_burnout_dataset(num_samples=100, random_seed=99)
        self.assertEqual(len(df), 100)
        self.assertIn("burnout_index", df.columns)
        self.assertIn("risk_level", df.columns)
        self.assertTrue((df["risk_level"] >= 0).all() and (df["risk_level"] <= 2).all())
        self.assertTrue((df["gpa"] >= 3.0).all() and (df["gpa"] <= 10.0).all())
        self.assertTrue((df["sleep_hours_per_night"] >= 2.5).all())

    def test_02_predictor_high_risk(self):
        """Tests predictor response for a severely overwhelmed, sleep-deprived student."""
        predictor = BurnoutPredictor()
        high_stress_input = {
            "gpa": 5.2,
            "study_hours_per_day": 10.0,
            "academic_workload": 9,
            "exam_pressure": 8,
            "attendance_percentage": 62.0,
            "sleep_hours_per_night": 4.0,
            "sleep_quality": 3,
            "screen_time_hours": 9.5,
            "exercise_days": 0,
            "social_support": 2,
            "mood_energy": 2,
            "self_reported_stress": 9,
            "feeling_overwhelmed": 9,
        }
        res = predictor.predict(high_stress_input)
        self.assertEqual(res["risk_level"], "High")
        self.assertGreaterEqual(res["risk_score"], 65.0)
        self.assertTrue(len(res["primary_drivers"]) > 0)

        recs = generate_recommendations(res["risk_level"], high_stress_input)
        self.assertTrue(any("Counseling" in r["title"] or "Sleep" in r["title"] for r in recs))

    def test_03_predictor_moderate_risk(self):
        """Tests predictor response for a moderately strained student."""
        predictor = BurnoutPredictor()
        mod_input = {
            "gpa": 7.8,
            "study_hours_per_day": 6.5,
            "academic_workload": 7,
            "exam_pressure": 5,
            "attendance_percentage": 82.0,
            "sleep_hours_per_night": 5.8,
            "sleep_quality": 5,
            "screen_time_hours": 7.5,
            "exercise_days": 1,
            "social_support": 5,
            "mood_energy": 5,
            "self_reported_stress": 6,
            "feeling_overwhelmed": 6,
        }
        res = predictor.predict(mod_input)
        self.assertEqual(res["risk_level"], "Moderate")
        self.assertGreaterEqual(res["risk_score"], 35.0)
        self.assertLess(res["risk_score"], 85.0)

    def test_04_predictor_low_risk(self):
        """Tests predictor response for a well-rested, balanced student."""
        predictor = BurnoutPredictor()
        low_stress_input = {
            "gpa": 8.9,
            "study_hours_per_day": 4.0,
            "academic_workload": 4,
            "exam_pressure": 1,
            "attendance_percentage": 95.0,
            "sleep_hours_per_night": 8.0,
            "sleep_quality": 8,
            "screen_time_hours": 4.5,
            "exercise_days": 4,
            "social_support": 8,
            "mood_energy": 8,
            "self_reported_stress": 2,
            "feeling_overwhelmed": 2,
        }
        res = predictor.predict(low_stress_input)
        self.assertEqual(res["risk_level"], "Low")
        self.assertLess(res["risk_score"], 45.0)
        self.assertTrue(len(res["protective_factors"]) > 0)

    def test_04b_submission_factor_feedback(self):
        """Tests per-factor 'areas to improve' vs 'perfect areas' recommendation generation."""
        # Mixed submission: some optimal, some needing improvement
        mixed_input = {
            "gpa": 8.6,
            "study_hours_per_day": 5.5,
            "academic_workload": 5,
            "exam_pressure": 3,
            "attendance_percentage": 92.0,
            "sleep_hours_per_night": 5.0,  # improve
            "sleep_quality": 4,            # improve
            "screen_time_hours": 9.5,      # improve
            "exercise_days": 4,            # perfect
            "social_support": 8,           # perfect
            "mood_energy": 8,              # perfect
            "self_reported_stress": 8,     # improve
            "feeling_overwhelmed": 3,      # perfect
        }
        feedback = evaluate_submission_factors("Moderate", mixed_input)
        improve_factors = {item["factor"] for item in feedback["areas_to_improve"]}
        perfect_factors = {item["factor"] for item in feedback["perfect_areas"]}
        self.assertEqual(len(improve_factors) + len(perfect_factors), 13)
        self.assertIn("Sleep Duration", improve_factors)
        self.assertIn("Sleep Quality", improve_factors)
        self.assertIn("Daily Screen Time", improve_factors)
        self.assertIn("Perceived Stress", improve_factors)
        self.assertIn("Current CGPA", perfect_factors)
        self.assertIn("Physical Activity", perfect_factors)
        self.assertIn("You have to improve", feedback["summary"])
        self.assertIn("perfect", feedback["summary"].lower())
        self.assertIn("excellent work", feedback["llm_narrative"].lower())
        self.assertIn("need to improve", feedback["llm_narrative"].lower())
        self.assertGreaterEqual(len(feedback["rag_sources"]), 3)
        self.assertIn("relevance_score", feedback["rag_sources"][0])

        # All optimal submission
        perfect_input = {
            "gpa": 9.0,
            "study_hours_per_day": 5.0,
            "academic_workload": 4,
            "exam_pressure": 2,
            "attendance_percentage": 95.0,
            "sleep_hours_per_night": 8.0,
            "sleep_quality": 8,
            "screen_time_hours": 4.0,
            "exercise_days": 5,
            "social_support": 8,
            "mood_energy": 8,
            "self_reported_stress": 2,
            "feeling_overwhelmed": 2,
        }
        all_ok = evaluate_submission_factors("Low", perfect_input)
        self.assertEqual(len(all_ok["areas_to_improve"]), 0)
        self.assertEqual(len(all_ok["perfect_areas"]), 13)
        self.assertIn("perfect", all_ok["summary"].lower())

    def test_05_database_and_fk_integrity(self):
        """Tests database schema creation, user/profile creation, and FK enforcement."""
        from sqlalchemy.exc import IntegrityError
        from backend.app.database import Base, SessionLocal, engine
        from backend.app.models import StudentProfile, User, hash_password

        Base.metadata.create_all(bind=engine)
        db = SessionLocal()
        try:
            test_user = User(
                name="Test Student",
                email="test.pipeline@univ.edu",
                hashed_password=hash_password("SecurePass123"),
                role="student",
            )
            db.add(test_user)
            db.commit()
            db.refresh(test_user)

            profile = StudentProfile(
                user_id=test_user.id,
                student_id_number="TEST999",
                department="Computer Science",
                year_of_study=3,
            )
            db.add(profile)
            db.commit()
            self.assertIsNotNone(test_user.id)

            # Verify FK constraint rejects orphan StudentProfile
            orphan = StudentProfile(
                user_id=999999,
                student_id_number="ORPHAN01",
                department="Math",
                year_of_study=1,
            )
            db.add(orphan)
            with self.assertRaises(IntegrityError):
                db.commit()
            db.rollback()
        finally:
            db.close()


if __name__ == "__main__":
    unittest.main()
