"""
test_api_endpoints.py
Comprehensive Integration Tests for FastAPI REST Endpoints, Authentication,
Role-Based Access Control, ML Inference, Counselor Workflows, and Static/PWA Assets.
Uses an isolated temporary SQLite database.
"""

import os
import sys
import tempfile
import unittest
import uuid

TEST_DB_FILE = tempfile.NamedTemporaryFile(suffix="_api.db", delete=False).name
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB_FILE}"

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from fastapi.testclient import TestClient
from backend.app.main import app


class TestAPIEndpoints(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.client_ctx = TestClient(app)
        cls.client = cls.client_ctx.__enter__()

        # Authenticate seeded demo counselor and student
        res_counselor = cls.client.post(
            "/api/auth/login",
            json={"email": "s.jenkins@university.edu", "password": "password123"},
        )
        assert res_counselor.status_code == 200, res_counselor.text
        cls.counselor_token = res_counselor.json()["access_token"]
        cls.counselor_headers = {"Authorization": f"Bearer {cls.counselor_token}"}

        res_student = cls.client.post(
            "/api/auth/login",
            json={"email": "alex.chen@student.university.edu", "password": "password123"},
        )
        assert res_student.status_code == 200, res_student.text
        cls.student_user = res_student.json()["user"]
        cls.student_token = res_student.json()["access_token"]
        cls.student_headers = {"Authorization": f"Bearer {cls.student_token}"}

        res_student2 = cls.client.post(
            "/api/auth/login",
            json={"email": "p.sharma@student.university.edu", "password": "password123"},
        )
        assert res_student2.status_code == 200, res_student2.text
        cls.student2_user = res_student2.json()["user"]

    @classmethod
    def tearDownClass(cls):
        cls.client_ctx.__exit__(None, None, None)
        from backend.app.database import engine
        engine.dispose()
        if os.path.exists(TEST_DB_FILE):
            try:
                os.remove(TEST_DB_FILE)
            except OSError:
                pass

    def test_01_static_and_pwa_assets(self):
        """Tests root UI, health check, PWA manifest, service worker, offline page, and modular JS/CSS."""
        paths = [
            "/",
            "/health",
            "/manifest.json",
            "/sw.js",
            "/offline.html",
            "/static/css/tokens.css",
            "/static/css/components.css",
            "/static/css/styles.css",
            "/static/js/state.js",
            "/static/js/ui.js",
            "/static/js/ragLlmEngine.js",
            "/static/js/localMlEngine.js",
            "/static/js/localBackend.js",
            "/static/js/api.js",
            "/static/js/charts.js",
            "/static/js/modals.js",
            "/static/js/navigation.js",
            "/static/js/notifications.js",
            "/static/js/assignments.js",
            "/static/js/wellbeingReports.js",
            "/static/js/counselorConnect.js",
            "/static/js/pwa.js",
            "/static/js/auth.js",
            "/static/js/studentDashboard.js",
            "/static/js/counselorDashboard.js",
            "/static/js/app.js",
            "/static/icons/app-icon.png",
            "/static/icons/logo-mark.png",
            "/static/icons/logo-full.png",
            "/static/icons/icon-192.png",
            "/static/icons/icon-512.png",
            "/static/icons/favicon-32.png",
        ]
        for path in paths:
            res = self.client.get(path)
            self.assertEqual(res.status_code, 200, f"Asset {path} failed with {res.status_code}")

    def test_02_authorization_enforced(self):
        """Tests that unauthenticated requests return 401 and students cannot access counselor/other student endpoints."""
        # Unauthenticated requests -> 401
        self.assertEqual(self.client.get("/api/auth/me").status_code, 401)
        self.assertEqual(self.client.get("/api/auth/users").status_code, 401)
        self.assertEqual(self.client.get("/api/counselor/alerts").status_code, 401)
        self.assertEqual(self.client.get("/api/analytics/cohort-summary").status_code, 401)
        self.assertEqual(self.client.get(f"/api/surveys/history/{self.student_user['student_id']}").status_code, 401)

        # Tampered token -> 401
        bad_headers = {"Authorization": "Bearer invalid.token.signature"}
        self.assertEqual(self.client.get("/api/auth/me", headers=bad_headers).status_code, 401)

        # Student accessing counselor endpoints -> 403
        self.assertEqual(self.client.get("/api/auth/users", headers=self.student_headers).status_code, 403)
        self.assertEqual(self.client.get("/api/counselor/alerts", headers=self.student_headers).status_code, 403)
        self.assertEqual(self.client.get("/api/counselor/students", headers=self.student_headers).status_code, 403)
        self.assertEqual(self.client.get("/api/analytics/cohort-summary", headers=self.student_headers).status_code, 403)

        # Student accessing another student's survey history -> 403
        other_sid = self.student2_user["student_id"]
        self.assertEqual(
            self.client.get(f"/api/surveys/history/{other_sid}", headers=self.student_headers).status_code,
            403,
        )

    def test_03_model_info_and_evaluate_preview(self):
        """Tests model benchmark info and stateless risk preview."""
        res_info = self.client.get("/api/predict/model-info")
        self.assertEqual(res_info.status_code, 200)
        info = res_info.json()
        self.assertIn("best_model", info)
        self.assertIn("models_benchmark", info)
        self.assertIn("Logistic Regression", info["models_benchmark"])

        payload = {
            "gpa": 8.4,
            "study_hours_per_day": 5.5,
            "academic_workload": 6,
            "exam_pressure": 3,
            "attendance_percentage": 88.0,
            "sleep_hours_per_night": 7.0,
            "sleep_quality": 7,
            "screen_time_hours": 5.0,
            "exercise_days": 3,
            "social_support": 7,
            "mood_energy": 7,
            "self_reported_stress": 4,
            "feeling_overwhelmed": 3,
        }
        res_eval = self.client.post("/api/predict/evaluate", json=payload)
        self.assertEqual(res_eval.status_code, 200)
        data = res_eval.json()
        self.assertIn("risk_level", data)
        self.assertIn("risk_score", data)
        self.assertIn("primary_drivers", data)
        self.assertIn("recommendations", data)
        self.assertIn("submission_feedback", data)
        fb = data["submission_feedback"]
        self.assertIn("summary", fb)
        self.assertEqual(len(fb["areas_to_improve"]) + len(fb["perfect_areas"]), 13)

    def test_04_submit_survey_history_and_latest(self):
        """Tests authenticated survey submission, full 13-feature history, and latest assessment."""
        student_id = self.student_user["student_id"]
        survey_payload = {
            "gpa": 7.4,
            "study_hours_per_day": 9.0,
            "academic_workload": 9,
            "exam_pressure": 8,
            "attendance_percentage": 68.0,
            "sleep_hours_per_night": 4.2,
            "sleep_quality": 3,
            "screen_time_hours": 9.5,
            "exercise_days": 0,
            "social_support": 2,
            "mood_energy": 2,
            "self_reported_stress": 9,
            "feeling_overwhelmed": 9,
            "notes": "Finals week stress test",
        }
        res = self.client.post(
            f"/api/surveys/submit/{student_id}",
            json=survey_payload,
            headers=self.student_headers,
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["risk_level"], "High")
        self.assertIn("submission_feedback", data)
        self.assertGreater(len(data["submission_feedback"]["areas_to_improve"]), 0)
        self.assertGreater(len(data["submission_feedback"]["rag_sources"]), 0)
        self.assertTrue(bool(data["submission_feedback"]["llm_narrative"]))

        res_hist = self.client.get(f"/api/surveys/history/{student_id}", headers=self.student_headers)
        self.assertEqual(res_hist.status_code, 200)
        history = res_hist.json()
        self.assertGreater(len(history), 0)
        latest_hist = history[-1]
        self.assertEqual(latest_hist["academic_workload"], 9)
        self.assertEqual(latest_hist["exercise_days"], 0)
        self.assertEqual(latest_hist["notes"], "Finals week stress test")

        res_latest = self.client.get(f"/api/surveys/latest/{student_id}", headers=self.student_headers)
        self.assertEqual(res_latest.status_code, 200)
        self.assertEqual(res_latest.json()["risk_level"], "High")
        self.assertIn("submission_feedback", res_latest.json())
        self.assertGreater(len(res_latest.json()["submission_feedback"]["areas_to_improve"]), 0)

    def test_05_counselor_alerts_roster_and_drilldown(self):
        """Tests counselor alert triage, roster search/filter, drilldown, and analytics."""
        res_alerts = self.client.get("/api/counselor/alerts?status=ALL", headers=self.counselor_headers)
        self.assertEqual(res_alerts.status_code, 200)
        alerts = res_alerts.json()
        self.assertGreater(len(alerts), 0)

        alert_id = alerts[0]["id"]
        update_payload = {
            "status": "CONTACTED",
            "counselor_name": "Dr. Sarah Jenkins",
            "note_content": "Scheduled follow-up meeting via campus email.",
            "action_taken": "Consultation Scheduled",
        }
        res_update = self.client.patch(
            f"/api/counselor/alerts/{alert_id}/status",
            json=update_payload,
            headers=self.counselor_headers,
        )
        self.assertEqual(res_update.status_code, 200)
        self.assertEqual(res_update.json()["status"], "CONTACTED")

        res_summary = self.client.get("/api/analytics/cohort-summary", headers=self.counselor_headers)
        self.assertEqual(res_summary.status_code, 200)
        summary = res_summary.json()
        self.assertIn("department_breakdown", summary)
        self.assertGreater(summary["assessed_students"], 0)

        res_roster = self.client.get(
            "/api/counselor/students?risk_filter=ALL&search=Alex",
            headers=self.counselor_headers,
        )
        self.assertEqual(res_roster.status_code, 200)
        roster = res_roster.json()
        self.assertGreater(len(roster), 0)

        sid = roster[0]["id"]
        res_detail = self.client.get(f"/api/counselor/students/{sid}", headers=self.counselor_headers)
        self.assertEqual(res_detail.status_code, 200)
        self.assertIn("latest_assessment", res_detail.json())

    def test_06_registration_profile_and_password_change(self):
        """Tests student & counselor registration, duplicate rejection, profile update, and password change."""
        uid = uuid.uuid4().hex[:6]
        student_payload = {
            "name": f"Jordan Lee {uid}",
            "email": f"Jordan.Lee_{uid}@student.university.edu",
            "password": "SecurePassword123!",
            "role": "student",
            "student_id_number": f"CS2026_{uid}",
            "department": "Artificial Intelligence",
            "year_of_study": 3,
        }
        res_reg = self.client.post("/api/auth/register", json=student_payload)
        self.assertEqual(res_reg.status_code, 200)
        reg_data = res_reg.json()
        self.assertIn("access_token", reg_data)
        self.assertEqual(reg_data["user"]["role"], "student")
        new_headers = {"Authorization": f"Bearer {reg_data['access_token']}"}

        # Duplicate case-insensitive registration -> 400
        res_dup = self.client.post("/api/auth/register", json=student_payload)
        self.assertEqual(res_dup.status_code, 400)

        # New student has 0 surveys (no fake initial data)
        new_sid = reg_data["user"]["student_id"]
        res_hist = self.client.get(f"/api/surveys/history/{new_sid}", headers=new_headers)
        self.assertEqual(res_hist.status_code, 200)
        self.assertEqual(res_hist.json(), [])

        # Profile update
        res_patch = self.client.patch(
            "/api/auth/me",
            json={"department": "Robotics & Control", "year_of_study": 4},
            headers=new_headers,
        )
        self.assertEqual(res_patch.status_code, 200)
        self.assertEqual(res_patch.json()["department"], "Robotics & Control")

        # Change password & login with new password
        res_pwd = self.client.post(
            "/api/auth/change-password",
            json={"current_password": "SecurePassword123!", "new_password": "NewStrongPassword456!"},
            headers=new_headers,
        )
        self.assertEqual(res_pwd.status_code, 200)
        res_relogin = self.client.post(
            "/api/auth/login",
            json={"email": student_payload["email"], "password": "NewStrongPassword456!"},
        )
        self.assertEqual(res_relogin.status_code, 200)

        # Counselor registration
        counselor_payload = {
            "name": f"Dr. Marcus Brody {uid}",
            "email": f"m.brody_{uid}@university.edu",
            "password": "FacultyPassword456!",
            "role": "counselor",
        }
        res_creg = self.client.post("/api/auth/register", json=counselor_payload)
        self.assertEqual(res_creg.status_code, 200)
        self.assertEqual(res_creg.json()["user"]["role"], "counselor")
        self.assertNotIn("student_id", res_creg.json()["user"])

    def test_07_error_handling_and_validation(self):
        """Tests 404, 401, and 422 validation error responses."""
        res_bad_login = self.client.post(
            "/api/auth/login",
            json={"email": "alex.chen@student.university.edu", "password": "WrongPassword!"},
        )
        self.assertEqual(res_bad_login.status_code, 401)

        res_404 = self.client.get("/api/counselor/students/999999", headers=self.counselor_headers)
        self.assertEqual(res_404.status_code, 404)

        res_422_email = self.client.post(
            "/api/auth/register",
            json={"name": "Bad Email", "email": "not-an-email", "password": "password123", "role": "student"},
        )
        self.assertEqual(res_422_email.status_code, 422)

        res_422_survey = self.client.post(
            "/api/predict/evaluate",
            json={"gpa": 99.0},
        )
        self.assertEqual(res_422_survey.status_code, 422)

    def test_08_live_student_monitoring_dashboard(self):
        """Tests live registration propagation, risk delta tracking, stale/attention filtering, and counselor status updates."""
        live_before = self.client.get("/api/counselor/live-status", headers=self.counselor_headers)
        self.assertEqual(live_before.status_code, 200)
        version_before = live_before.json()["version"]

        # Register a new student with USN, Semester, Phone, and Parent Contact
        uid = uuid.uuid4().hex[:6]
        reg_payload = {
            "name": f"Aarav Patel {uid}",
            "email": f"aarav.patel_{uid}@student.university.edu",
            "password": "StrongPassword123!",
            "role": "student",
            "student_id_number": f"USN2026_{uid}",
            "department": "Computer Science & AI",
            "year_of_study": 2,
            "semester": 4,
            "phone": "+1-555-0244",
            "parent_contact": "+1-555-0299",
        }
        res_reg = self.client.post("/api/auth/register", json=reg_payload)
        self.assertEqual(res_reg.status_code, 200)
        new_student_id = res_reg.json()["user"]["student_id"]
        new_headers = {"Authorization": f"Bearer {res_reg.json()['access_token']}"}

        # Live event version should automatically increment
        live_after_reg = self.client.get("/api/counselor/live-status", headers=self.counselor_headers)
        self.assertGreater(live_after_reg.json()["version"], version_before)

        # Centralized allocation list automatically includes newly registered student as Unassigned
        alloc_res = self.client.get(
            f"/api/assignments/allocation?usn=USN2026_{uid}&assignment_status=Unassigned",
            headers=self.counselor_headers,
        )
        self.assertEqual(alloc_res.status_code, 200)
        self.assertEqual(len(alloc_res.json()), 1)
        self.assertEqual(alloc_res.json()[0]["assignment_status"], "Unassigned")

        # Counselor assigns student via Assign to Me -> appears in monitored roster
        self.assertEqual(
            self.client.post(
                "/api/assignments/assign-to-me",
                json={"student_ids": [new_student_id]},
                headers=self.counselor_headers,
            ).status_code,
            200,
        )

        # Counselor roster includes the assigned student with Unassessed & Pending status
        res_roster = self.client.get(
            f"/api/counselor/students?search=USN2026_{uid}",
            headers=self.counselor_headers,
        )
        self.assertEqual(res_roster.status_code, 200)
        rows = res_roster.json()
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row["usn"], f"USN2026_{uid}")
        self.assertEqual(row["semester"], 4)
        self.assertEqual(row["phone"], "+1-555-0244")
        self.assertEqual(row["parent_contact"], "+1-555-0299")
        self.assertEqual(row["counselor_status"], "Pending")
        self.assertTrue(row["needs_recent_update"])
        self.assertTrue(row["requires_attention"])

        # Student submits 1st (Low Risk) then 2nd (High Risk) check-in -> Risk Worsening detected
        low_survey = {
            "gpa": 9.0, "study_hours_per_day": 4.0, "academic_workload": 4, "exam_pressure": 1,
            "attendance_percentage": 95.0, "sleep_hours_per_night": 8.0, "sleep_quality": 8,
            "screen_time_hours": 4.0, "exercise_days": 4, "social_support": 8,
            "mood_energy": 8, "self_reported_stress": 2, "feeling_overwhelmed": 2,
        }
        high_survey = {
            "gpa": 6.8, "study_hours_per_day": 10.0, "academic_workload": 9, "exam_pressure": 9,
            "attendance_percentage": 64.0, "sleep_hours_per_night": 4.0, "sleep_quality": 3,
            "screen_time_hours": 10.0, "exercise_days": 0, "social_support": 2,
            "mood_energy": 2, "self_reported_stress": 9, "feeling_overwhelmed": 9,
        }
        self.assertEqual(
            self.client.post(f"/api/surveys/submit/{new_student_id}", json=low_survey, headers=new_headers).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(f"/api/surveys/submit/{new_student_id}", json=high_survey, headers=new_headers).status_code,
            200,
        )

        # Verify individual profile shows worsening trend, risk delta, and contact info
        detail = self.client.get(f"/api/counselor/students/{new_student_id}", headers=self.counselor_headers).json()
        self.assertEqual(detail["latest_risk_level"], "High")
        self.assertEqual(detail["risk_trend"], "Worsening")
        self.assertGreater(detail["risk_delta"], 20.0)
        self.assertFalse(detail["needs_recent_update"])
        self.assertTrue(detail["requires_attention"])

        # Student cannot update counselor status -> 403
        self.assertEqual(
            self.client.patch(
                f"/api/counselor/students/{new_student_id}/status",
                json={"counselor_status": "Contacted"},
                headers=new_headers,
            ).status_code,
            403,
        )

        # Counselor updates status to Contacted -> Monitoring -> Resolved
        for next_status in ["Contacted", "Monitoring", "Resolved"]:
            res_st = self.client.patch(
                f"/api/counselor/students/{new_student_id}/status",
                json={"counselor_status": next_status},
                headers=self.counselor_headers,
            )
            self.assertEqual(res_st.status_code, 200)
            self.assertEqual(res_st.json()["counselor_status"], next_status)

        # Stale-only filter should return students missing recent updates
        res_stale = self.client.get("/api/counselor/students?stale_only=true&stale_days=7", headers=self.counselor_headers)
        self.assertEqual(res_stale.status_code, 200)
        self.assertTrue(all(s["needs_recent_update"] for s in res_stale.json()))

    def test_09_advanced_filters_and_complete_student_profile(self):
        """Tests partial USN/name search, dept, semester, date range, attention filter, and complete student profile + communications."""
        # Filter options endpoint
        res_opts = self.client.get("/api/counselor/filter-options", headers=self.counselor_headers)
        self.assertEqual(res_opts.status_code, 200)
        self.assertIn("departments", res_opts.json())
        self.assertIn("semesters", res_opts.json())
        self.assertEqual(self.client.get("/api/counselor/filter-options", headers=self.student_headers).status_code, 403)

        # Partial USN matching
        res_usn = self.client.get("/api/counselor/students?usn=202409", headers=self.counselor_headers)
        self.assertEqual(res_usn.status_code, 200)
        self.assertTrue(any(s["usn"] == "CS2024098" for s in res_usn.json()))

        # Partial Name + Department + Semester + Risk + Attention
        res_combo = self.client.get(
            "/api/counselor/students?name=lex&department=Computer&semester=5&risk_filter=High&attention_only=true",
            headers=self.counselor_headers,
        )
        self.assertEqual(res_combo.status_code, 200)
        self.assertEqual(len(res_combo.json()), 1)
        alex_id = res_combo.json()[0]["id"]

        # Assessment Date filter (today's date matches newly submitted survey from test_04)
        from datetime import datetime, timezone
        today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        res_date = self.client.get(
            f"/api/counselor/students?date_from={today_str}&date_to={today_str}",
            headers=self.counselor_headers,
        )
        self.assertEqual(res_date.status_code, 200)
        self.assertTrue(any(s["id"] == alex_id for s in res_date.json()))

        # Invalid date format -> 400
        self.assertEqual(
            self.client.get("/api/counselor/students?date_from=invalid-date", headers=self.counselor_headers).status_code,
            400,
        )

        # Complete profile contains all assessments, sleep/lifestyle, emotional wellness, recommendations & communications
        profile_res = self.client.get(f"/api/counselor/students/{alex_id}", headers=self.counselor_headers)
        self.assertEqual(profile_res.status_code, 200)
        prof = profile_res.json()
        self.assertGreaterEqual(len(prof["assessments"]), 4)
        self.assertIn("sleep_hours_per_night", prof["assessments"][0])
        self.assertIn("mood_energy", prof["assessments"][0])
        self.assertIn("primary_drivers", prof["assessments"][0])
        self.assertGreater(len(prof["communications"]), 0)
        self.assertGreater(len(prof["latest_assessment"]["recommendations"]), 0)

        # Log a new counselor communication + follow-up date
        comm_payload = {
            "channel": "Phone",
            "summary": "Called student to confirm counseling session and academic deadline extension.",
            "action_taken": "Phone Outreach Completed",
            "follow_up_date": "2026-12-20",
            "counselor_status": "Contacted",
        }
        res_comm = self.client.post(
            f"/api/counselor/students/{alex_id}/communications",
            json=comm_payload,
            headers=self.counselor_headers,
        )
        self.assertEqual(res_comm.status_code, 200)
        self.assertEqual(res_comm.json()["channel"], "Phone")

        # Verify student cannot log communications -> 403
        self.assertEqual(
            self.client.post(
                f"/api/counselor/students/{alex_id}/communications",
                json=comm_payload,
                headers=self.student_headers,
            ).status_code,
            403,
        )

        # Verify communication persisted in profile and status updated
        prof_after = self.client.get(f"/api/counselor/students/{alex_id}", headers=self.counselor_headers).json()
        self.assertEqual(prof_after["counselor_status"], "Contacted")
        self.assertTrue(any("Called student to confirm" in c["summary"] for c in prof_after["communications"]))

    def test_10_wellbeing_checkin_and_wellness_monitoring(self):
        """Tests student quick daily wellbeing check-ins and counselor Student Wellness Activity feed."""
        checkin_res = self.client.post(
            "/api/wellbeing/checkin",
            json={"status_choice": "I need support", "note": "Midterm exam week sleep dropped"},
            headers=self.student_headers,
        )
        self.assertEqual(checkin_res.status_code, 200)
        self.assertEqual(checkin_res.json()["status_choice"], "I need support")

        my_hist = self.client.get("/api/wellbeing/my", headers=self.student_headers)
        self.assertEqual(my_hist.status_code, 200)
        self.assertGreater(len(my_hist.json()), 0)

        # Counselor sees checkin in wellness monitoring with non-diagnostic inactivity notice
        wellness_res = self.client.get("/api/counselor/wellness-activity?stale_days=7", headers=self.counselor_headers)
        self.assertEqual(wellness_res.status_code, 200)
        data = wellness_res.json()
        self.assertIn("inactivity_notice", data)
        self.assertIn("not", data["inactivity_notice"].lower())
        self.assertTrue(any("Midterm exam week" in u["summary"] for u in data["latest_updates"]))

        # Student cannot access counselor wellness monitoring -> 403
        self.assertEqual(
            self.client.get("/api/counselor/wellness-activity", headers=self.student_headers).status_code,
            403,
        )

    def test_11_priority_alerts_click_to_call_and_case_statuses(self):
        """Tests 7 case statuses on alerts and validated click-to-call outreach logging."""
        alerts = self.client.get("/api/counselor/alerts?status=ALL", headers=self.counselor_headers).json()
        self.assertGreater(len(alerts), 0)
        alert_id = alerts[0]["id"]
        student_id = alerts[0]["student_id"]

        for status_val in [
            "New Alert",
            "Under Review",
            "Student Contacted",
            "Parent Contacted",
            "Follow-up Required",
            "Monitoring",
            "Resolved",
        ]:
            upd = self.client.patch(
                f"/api/counselor/alerts/{alert_id}/status",
                json={"status": status_val, "counselor_name": "Dr. Sarah Jenkins", "note_content": f"Moved to {status_val}"},
                headers=self.counselor_headers,
            )
            self.assertEqual(upd.status_code, 200, f"Status {status_val} failed: {upd.text}")
            self.assertEqual(upd.json()["status"], status_val)

        # Click-to-call validated phone & parent contact
        call_res = self.client.post(
            f"/api/counselor/students/{student_id}/call-log",
            json={"target": "student", "phone_number": "+1-555-0192", "update_status": True},
            headers=self.counselor_headers,
        )
        self.assertEqual(call_res.status_code, 200)
        self.assertTrue(call_res.json()["tel_uri"].startswith("tel:"))

        # Invalid phone rejected -> 400
        bad_call = self.client.post(
            f"/api/counselor/students/{student_id}/call-log",
            json={"target": "student", "phone_number": "not-a-phone!!", "update_status": False},
            headers=self.counselor_headers,
        )
        self.assertEqual(bad_call.status_code, 400)

        # Student cannot log calls -> 403
        self.assertEqual(
            self.client.post(
                f"/api/counselor/students/{student_id}/call-log",
                json={"target": "student", "phone_number": "+1-555-0192"},
                headers=self.student_headers,
            ).status_code,
            403,
        )

    def test_12_private_student_counselor_messaging_and_privacy(self):
        """Tests private 2-way student-counselor chat, search, read tracking, flagging, and isolation."""
        alex_id = self.student_user["student_id"]

        # Student sends private message
        send_res = self.client.post(
            "/api/messages/my-thread",
            json={"body": "Hello Dr. Jenkins, I would like to discuss my workload this week."},
            headers=self.student_headers,
        )
        self.assertEqual(send_res.status_code, 200)
        self.assertEqual(send_res.json()["sender_role"], "student")

        # Counselor finds thread by USN/name search
        convs_res = self.client.get(
            f"/api/counselor/messages?search={self.student_user['student_id_number']}",
            headers=self.counselor_headers,
        )
        self.assertEqual(convs_res.status_code, 200)
        self.assertTrue(any(c["student_id"] == alex_id for c in convs_res.json()))

        # Counselor flags thread and replies
        flag_res = self.client.patch(f"/api/counselor/messages/{alex_id}/flag", headers=self.counselor_headers)
        self.assertEqual(flag_res.status_code, 200)
        self.assertTrue(flag_res.json()["flagged_for_followup"])

        reply_res = self.client.post(
            f"/api/counselor/messages/{alex_id}",
            json={"body": "Hi Alex, let's meet tomorrow at 2 PM to adjust your schedule."},
            headers=self.counselor_headers,
        )
        self.assertEqual(reply_res.status_code, 200)
        self.assertEqual(reply_res.json()["sender_role"], "counselor")

        # Student2 has isolated thread and cannot see Alex's messages or access counselor message endpoints
        s2_login = self.client.post(
            "/api/auth/login",
            json={"email": "p.sharma@student.university.edu", "password": "password123"},
        ).json()
        s2_headers = {"Authorization": f"Bearer {s2_login['access_token']}"}

        s2_thread = self.client.get("/api/messages/my-thread", headers=s2_headers).json()
        self.assertFalse(any("workload this week" in m["body"] for m in s2_thread["messages"]))
        self.assertEqual(self.client.get(f"/api/counselor/messages/{alex_id}", headers=s2_headers).status_code, 403)

    def test_13_announcements_targeting_edit_archive_and_dedup(self):
        """Tests announcements targeting ALL/DEPARTMENT/SEMESTER/SELECTED, edit, archive/withdraw, and read tracking."""
        uid = uuid.uuid4().hex[:6]
        # 1) Publish ALL announcement
        all_ann = self.client.post(
            "/api/counselor/announcements",
            json={
                "title": f"Campus Wellness Workshop {uid}",
                "description": "Join our mindfulness and study pacing workshop this Friday.",
                "priority": "High",
                "target_type": "ALL",
            },
            headers=self.counselor_headers,
        )
        self.assertEqual(all_ann.status_code, 200)
        ann_id = all_ann.json()["id"]
        self.assertGreaterEqual(all_ann.json()["total_recipients"], 2)

        # Student sees announcement and marks read
        st_anns = self.client.get("/api/announcements/my", headers=self.student_headers).json()
        self.assertTrue(any(a["id"] == ann_id for a in st_anns))
        read_res = self.client.post(f"/api/announcements/{ann_id}/read", headers=self.student_headers)
        self.assertEqual(read_res.status_code, 200)

        # Verify persistent notification delivered without duplicate entries for same announcement
        notifs = self.client.get("/api/notifications", headers=self.student_headers).json()["items"]
        matching = [n for n in notifs if n["reference_type"] == "announcement" and n["reference_id"] == ann_id]
        self.assertEqual(len(matching), 1)

        # 2) Edit & withdraw announcement
        edit_res = self.client.patch(
            f"/api/counselor/announcements/{ann_id}",
            json={"title": f"Updated Workshop {uid}"},
            headers=self.counselor_headers,
        )
        self.assertEqual(edit_res.status_code, 200)
        self.assertEqual(edit_res.json()["title"], f"Updated Workshop {uid}")

        withdraw_res = self.client.patch(
            f"/api/counselor/announcements/{ann_id}",
            json={"status": "Withdrawn"},
            headers=self.counselor_headers,
        )
        self.assertEqual(withdraw_res.status_code, 200)
        st_anns_after = self.client.get("/api/announcements/my", headers=self.student_headers).json()
        self.assertFalse(any(a["id"] == ann_id for a in st_anns_after))

        # 3) Selected student targeting scopes only to chosen student
        alex_id = self.student_user["student_id"]
        sel_ann = self.client.post(
            "/api/counselor/announcements",
            json={
                "title": f"Selected Check-In {uid}",
                "description": "Direct follow-up group invite.",
                "priority": "Normal",
                "target_type": "SELECTED",
                "target_student_ids": [alex_id],
            },
            headers=self.counselor_headers,
        )
        self.assertEqual(sel_ann.status_code, 200)
        self.assertEqual(sel_ann.json()["total_recipients"], 1)

    def test_14_followup_schedule_completion_and_reopen(self):
        """Tests scheduling student follow-ups, student visibility, completion, and case reopening."""
        alex_id = self.student_user["student_id"]
        fu_res = self.client.post(
            "/api/counselor/followups",
            json={
                "student_id": alex_id,
                "scheduled_for": "2026-12-22T14:30:00Z",
                "title": "Post-Midterm Recovery Session",
                "contact_method": "In-Person",
                "notes": "Review sleep buffer & workload plan.",
            },
            headers=self.counselor_headers,
        )
        self.assertEqual(fu_res.status_code, 200)
        fu_id = fu_res.json()["id"]

        # Student sees scheduled follow-up
        st_fus = self.client.get("/api/followups/my", headers=self.student_headers).json()
        self.assertTrue(any(f["id"] == fu_id and f["status"] == "Pending" for f in st_fus))

        # Counselor marks completed then reopens
        comp_res = self.client.patch(
            f"/api/counselor/followups/{fu_id}",
            json={"status": "Completed", "outcome_notes": "Student agreed to reduced credit load."},
            headers=self.counselor_headers,
        )
        self.assertEqual(comp_res.status_code, 200)
        self.assertEqual(comp_res.json()["status"], "Completed")

        reopen_res = self.client.patch(
            f"/api/counselor/followups/{fu_id}",
            json={"reopen_case": True, "outcome_notes": "Reopened for finals check-in."},
            headers=self.counselor_headers,
        )
        self.assertEqual(reopen_res.status_code, 200)
        self.assertEqual(reopen_res.json()["status"], "Pending")

        prof_reopened = self.client.get(f"/api/counselor/students/{alex_id}", headers=self.counselor_headers).json()
        self.assertEqual(prof_reopened["counselor_status"], "Follow-up Required")

        # Student cannot create followups -> 403
        self.assertEqual(
            self.client.post(
                "/api/counselor/followups",
                json={"student_id": alex_id, "scheduled_for": "2026-12-23T10:00:00Z", "title": "Unauthorized"},
                headers=self.student_headers,
            ).status_code,
            403,
        )

    def test_15_notification_lifecycle_and_audit_trail(self):
        """Tests persistent notification read state, unread live polling endpoint, and counselor audit logs."""
        live = self.client.get("/api/notifications/live", headers=self.student_headers)
        self.assertEqual(live.status_code, 200)
        self.assertGreater(live.json()["unread_count"], 0)

        items = self.client.get("/api/notifications", headers=self.student_headers).json()["items"]
        first_unread = next(n for n in items if not n["is_read"])

        read_one = self.client.post(f"/api/notifications/{first_unread['id']}/read", headers=self.student_headers)
        self.assertEqual(read_one.status_code, 200)
        self.assertTrue(read_one.json()["is_read"])

        mark_all = self.client.post("/api/notifications/read-all", headers=self.student_headers)
        self.assertEqual(mark_all.status_code, 200)

        live_after = self.client.get("/api/notifications/live", headers=self.student_headers).json()
        self.assertEqual(live_after["unread_count"], 0)

        # Counselor audit logs contain actions recorded across tests
        audit_res = self.client.get("/api/counselor/audit-logs?limit=20", headers=self.counselor_headers)
        self.assertEqual(audit_res.status_code, 200)
        self.assertGreater(len(audit_res.json()), 0)

    def test_16_counselor_student_assignment_workflow(self):
        """
        Tests end-to-end Counselor-Student Assignment rules:
        - Newly registered student starts Unassigned and visible in all counselors' allocation lists
        - Counselor A searches by USN and claims via Assign to Me
        - Student disappears from Unassigned list, appears in Counselor A's My Students
        - Counselor B cannot assign the already-assigned student or access private records
        - Student receives notification, sees assigned counselor name, and can message them
        """
        uid = uuid.uuid4().hex[:6]
        # Register Counselor B
        c_b_res = self.client.post(
            "/api/auth/register",
            json={
                "name": f"Dr. Elena Vance {uid}",
                "email": f"elena_{uid}@university.edu",
                "password": "Password123!",
                "role": "counselor",
            },
        )
        self.assertEqual(c_b_res.status_code, 200)
        counselor_b_headers = {"Authorization": f"Bearer {c_b_res.json()['access_token']}"}
        counselor_b_id = c_b_res.json()["user"]["id"]

        # 1. Register new student -> initially Unassigned
        st_usn = f"AI2026_{uid}"
        st_res = self.client.post(
            "/api/auth/register",
            json={
                "name": f"Maya Kapoor {uid}",
                "email": f"maya_{uid}@student.university.edu",
                "password": "Password123!",
                "role": "student",
                "student_id_number": st_usn,
                "department": "AI & Data Science",
                "year_of_study": 2,
                "semester": 4,
            },
        )
        self.assertEqual(st_res.status_code, 200)
        st_user = st_res.json()["user"]
        st_id = st_user["student_id"]
        st_headers = {"Authorization": f"Bearer {st_res.json()['access_token']}"}
        self.assertEqual(st_user["assignment_status"], "Unassigned")
        self.assertIsNone(st_user["assigned_counselor_id"])

        # Cannot message before assignment
        pre_msg = self.client.post(
            "/api/messages/my-thread",
            json={"body": "Can I talk before assignment?"},
            headers=st_headers,
        )
        self.assertEqual(pre_msg.status_code, 400)

        # Student submits survey while unassigned so historical telemetry exists later
        sv_res = self.client.post(
            f"/api/surveys/submit/{st_id}",
            json={
                "gpa": 7.9,
                "study_hours_per_day": 7.0,
                "academic_workload": 8,
                "exam_pressure": 7,
                "attendance_percentage": 82.0,
                "sleep_hours_per_night": 5.5,
                "sleep_quality": 5,
                "screen_time_hours": 7.5,
                "exercise_days": 2,
                "social_support": 5,
                "mood_energy": 5,
                "self_reported_stress": 7,
                "feeling_overwhelmed": 7,
                "notes": "Baseline pre-assignment check-in",
            },
            headers=st_headers,
        )
        self.assertEqual(sv_res.status_code, 200)

        # 2. Both Counselor A & Counselor B see Maya in Unassigned allocation list
        alloc_a = self.client.get(
            f"/api/assignments/allocation?usn={st_usn}&assignment_status=Unassigned",
            headers=self.counselor_headers,
        )
        alloc_b = self.client.get(
            f"/api/assignments/allocation?usn={st_usn}&assignment_status=Unassigned",
            headers=counselor_b_headers,
        )
        self.assertEqual(alloc_a.status_code, 200)
        self.assertTrue(any(r["student_id"] == st_id for r in alloc_a.json()))
        self.assertTrue(any(r["student_id"] == st_id for r in alloc_b.json()))

        # Neither owns Maya in My Students yet -> cannot open private profile
        self.assertEqual(
            self.client.get(f"/api/counselor/students/{st_id}", headers=counselor_b_headers).status_code,
            403,
        )

        # 3 & 4 & 5. Counselor A clicks "Assign to Me"
        assign_res = self.client.post(
            "/api/assignments/assign-to-me",
            json={"student_ids": [st_id]},
            headers=self.counselor_headers,
        )
        self.assertEqual(assign_res.status_code, 200)
        self.assertEqual(assign_res.json()["assigned_ids"], [st_id])

        # 6. Disappears from Unassigned list for everyone
        unassigned_after = self.client.get(
            f"/api/assignments/allocation?usn={st_usn}&assignment_status=Unassigned",
            headers=counselor_b_headers,
        ).json()
        self.assertFalse(any(r["student_id"] == st_id for r in unassigned_after))

        # 7. Appears in Counselor A's My Students
        my_a = self.client.get("/api/assignments/my-students", headers=self.counselor_headers).json()
        self.assertTrue(any(r["id"] == st_id for r in my_a))

        # 8 & 9. Counselor B sees Assigned in ALL filter & gets 409 trying to assign, and 403 on private endpoints
        all_b = self.client.get(
            f"/api/assignments/allocation?usn={st_usn}&assignment_status=ALL",
            headers=counselor_b_headers,
        ).json()
        self.assertEqual(all_b[0]["assignment_status"], "Assigned")
        self.assertEqual(
            self.client.post(
                "/api/assignments/assign-to-me",
                json={"student_ids": [st_id]},
                headers=counselor_b_headers,
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.get(f"/api/counselor/students/{st_id}", headers=counselor_b_headers).status_code,
            403,
        )
        self.assertEqual(
            self.client.get(f"/api/surveys/history/{st_id}", headers=counselor_b_headers).status_code,
            403,
        )

        # 10 & 11. Student gets assignment notification, sees counselor name, and can message Counselor A
        me_after = self.client.get("/api/auth/me", headers=st_headers).json()
        self.assertEqual(me_after["assignment_status"], "Assigned")
        self.assertEqual(me_after["assigned_counselor_name"], "Dr. Sarah Jenkins")

        st_notifs = self.client.get("/api/notifications", headers=st_headers).json()["items"]
        self.assertTrue(any("assigned successfully" in n["message"].lower() for n in st_notifs))

        msg_res = self.client.post(
            "/api/messages/my-thread",
            json={"body": "Hello Dr. Jenkins, excited to check in!"},
            headers=st_headers,
        )
        self.assertEqual(msg_res.status_code, 200)

        # 12 & 13. Administrator reassigns Maya from Counselor A to Counselor B preserving all data
        adm_res = self.client.post(
            "/api/auth/register",
            json={
                "name": f"Admin Director {uid}",
                "email": f"admin_{uid}@university.edu",
                "password": "AdminPassword123!",
                "role": "admin",
            },
        )
        self.assertEqual(adm_res.status_code, 200)
        admin_headers = {"Authorization": f"Bearer {adm_res.json()['access_token']}"}

        # Counselor A cannot call admin reassign -> 403
        self.assertEqual(
            self.client.post(
                "/api/assignments/admin/reassign",
                json={"student_id": st_id, "new_counselor_id": counselor_b_id},
                headers=self.counselor_headers,
            ).status_code,
            403,
        )

        # Admin checks overview & reassigns to Counselor B
        ov = self.client.get("/api/assignments/overview", headers=admin_headers).json()
        self.assertGreaterEqual(len(ov["counselors"]), 2)

        re_res = self.client.post(
            "/api/assignments/admin/reassign",
            json={"student_id": st_id, "new_counselor_id": counselor_b_id, "notes": "Balancing caseload"},
            headers=admin_headers,
        )
        self.assertEqual(re_res.status_code, 200)
        self.assertEqual(re_res.json()["assigned_counselor_id"], counselor_b_id)

        # Verify Counselor B now owns Maya and ALL survey + message history is preserved!
        detail_b = self.client.get(f"/api/counselor/students/{st_id}", headers=counselor_b_headers).json()
        self.assertGreaterEqual(len(detail_b["assessments"]), 1)
        thread_b = self.client.get(f"/api/counselor/messages/{st_id}", headers=counselor_b_headers).json()
        self.assertTrue(any("excited to check in!" in m["body"] for m in thread_b["messages"]))

        # Counselor B submits a REASSIGN request targeting Counselor A -> Admin approves -> Maya transfers back to Counselor A!
        counselor_a_id = self.client.get("/api/auth/me", headers=self.counselor_headers).json()["id"]
        xfer_req = self.client.post(
            "/api/assignments/requests",
            json={
                "student_id": st_id,
                "request_type": "REASSIGN",
                "target_counselor_id": counselor_a_id,
                "reason": "Transfer back for specialized sleep recovery",
            },
            headers=counselor_b_headers,
        )
        self.assertEqual(xfer_req.status_code, 200, xfer_req.text)
        xfer_id = xfer_req.json()["id"]
        xfer_rev = self.client.post(
            f"/api/assignments/requests/{xfer_id}/review",
            json={"decision": "Approved", "review_notes": "Approved transfer to Counselor A"},
            headers=admin_headers,
        )
        self.assertEqual(xfer_rev.status_code, 200, xfer_rev.text)
        self.assertEqual(xfer_rev.json()["status"], "Approved")
        my_a = self.client.get("/api/assignments/my-students", headers=self.counselor_headers).json()
        self.assertTrue(any(s["id"] == st_id for s in my_a))
        my_b_after = self.client.get("/api/assignments/my-students", headers=counselor_b_headers).json()
        self.assertFalse(any(s["id"] == st_id for s in my_b_after))

        # Direct release by Counselor A returns Maya back to Unassigned registration list!
        rel_direct = self.client.post(
            f"/api/assignments/students/{st_id}/unassign",
            json={"notes": "Released by counselor"},
            headers=self.counselor_headers,
        )
        self.assertEqual(rel_direct.status_code, 200, rel_direct.text)
        self.assertEqual(rel_direct.json()["assignment_status"], "Unassigned")
        self.assertIsNone(rel_direct.json()["assigned_counselor_id"])
        unassigned_list = self.client.get(
            "/api/assignments/allocation?assignment_status=Unassigned", headers=counselor_b_headers
        ).json()
        self.assertTrue(any(s["student_id"] == st_id for s in unassigned_list))

        # Counselor B claims Maya again, then submits a RELEASE request and Admin approves -> returns to Unassigned
        claim_again = self.client.post(
            "/api/assignments/assign-to-me", json={"student_ids": [st_id]}, headers=counselor_b_headers
        )
        self.assertEqual(claim_again.status_code, 200)
        req_res = self.client.post(
            "/api/assignments/requests",
            json={"student_id": st_id, "request_type": "RELEASE", "reason": "Term rotation complete"},
            headers=counselor_b_headers,
        )
        self.assertEqual(req_res.status_code, 200)
        req_id = req_res.json()["id"]

        rev_res = self.client.post(
            f"/api/assignments/requests/{req_id}/review",
            json={"decision": "Approved", "review_notes": "Approved for next rotation"},
            headers=admin_headers,
        )
        self.assertEqual(rev_res.status_code, 200)
        self.assertEqual(rev_res.json()["status"], "Approved")

        # Assignment history tracks full audit trail
        hist_res = self.client.get(f"/api/assignments/history?student_id={st_id}", headers=admin_headers)
        self.assertEqual(hist_res.status_code, 200)
        actions = [h["action"] for h in hist_res.json()]
        self.assertIn("ASSIGNED", actions)
        self.assertIn("REASSIGNED", actions)
        self.assertIn("UNASSIGNED", actions)

    def test_17_wellbeing_report_progress_and_interventions(self):
        """
        Tests full 5-section Student Wellbeing & Progress Report replacement for Daily Pulse:
        - Weekly cadence status & configurable frequency
        - Report submission (Sections A-E) -> automatic counselor notification & Support Request
        - Progress comparison (Report 1 vs Report 2) + non-diagnostic lifestyle hints
        - Independent Request Counselor Support flow
        - Counselor Wellbeing Monitoring Dashboard, interventions, additional report request & RBAC
        """
        alex_id = self.student_user["student_id"]

        # 1. Check student weekly cadence status
        st_status = self.client.get("/api/wellbeing/reports/status", headers=self.student_headers)
        self.assertEqual(st_status.status_code, 200)
        self.assertEqual(st_status.json()["frequency_days"], 7)

        # 2. Submit Report #1 (high stress, backlog, poor sleep, support requested)
        rep1 = {
            "emotional_state": "Stressed",
            "stress_level": 8,
            "motivation_level": 4,
            "concentration_difficulty": "Moderate",
            "loneliness_level": "Often",
            "daily_activity_interest": "Low",
            "wants_counselor_discussion": True,
            "emotional_private_note": "Feeling stretched thin before deadlines.",
            "subject_understanding_difficulty": 7,
            "assignment_completion_status": "Significant Backlog",
            "exam_prep_difficulty": 8,
            "academic_workload_level": "High",
            "attendance_difficulty": "Occasional",
            "time_management_rating": 4,
            "project_practical_difficulty": 7,
            "academic_motivation": 4,
            "academic_progress_satisfaction": 4,
            "biggest_academic_difficulties": ["Assignment backlog", "Examination pressure"],
            "sleep_hours": 5.0,
            "sleep_quality_rating": "Poor",
            "meal_regularity": "Irregular",
            "appetite_changes": "Decreased",
            "physical_activity_level": "Low (0-1 days)",
            "daily_screen_time_hours": 9.0,
            "social_interaction_level": "Limited",
            "energy_level": 4,
            "routine_consistency": "Disrupted",
            "personal_concerns": ["Difficulty balancing personal life and academics"],
            "social_support_availability": "Limited",
            "personal_private_note": "Balancing part-time duties.",
            "support_options": ["I want to speak with my counselor.", "I need help managing stress."],
            "private_message_to_counselor": "Please help me plan my weekly deadlines.",
        }
        r1 = self.client.post("/api/wellbeing/reports", json=rep1, headers=self.student_headers)
        self.assertEqual(r1.status_code, 200)
        self.assertTrue(r1.json()["support_requested"])
        self.assertEqual(r1.json()["management_category"], "Support Requested")
        self.assertGreater(len(r1.json()["lifestyle_support_highlights"]), 0)

        # Counselor receives automatic persistent notification with USN & support flag
        c_notifs = self.client.get("/api/notifications", headers=self.counselor_headers).json()["items"]
        self.assertTrue(
            any("Wellbeing Report:" in n["title"] and "[Support Requested]" in n["title"] for n in c_notifs)
        )

        # 3. Submit Report #2 showing concrete improvements
        rep2 = {
            **rep1,
            "emotional_state": "Balanced & Steady",
            "stress_level": 4,
            "motivation_level": 8,
            "concentration_difficulty": "Mild",
            "wants_counselor_discussion": False,
            "assignment_completion_status": "On Track",
            "academic_workload_level": "Moderate",
            "sleep_hours": 7.5,
            "sleep_quality_rating": "Improving",
            "meal_regularity": "Regular",
            "physical_activity_level": "Moderate (2-3 days)",
            "social_interaction_level": "Improved",
            "energy_level": 8,
            "routine_consistency": "Consistent",
            "personal_concerns": [],
            "support_options": ["I am doing fine currently."],
            "private_message_to_counselor": None,
        }
        r2 = self.client.post("/api/wellbeing/reports", json=rep2, headers=self.student_headers)
        self.assertEqual(r2.status_code, 200)
        self.assertFalse(r2.json()["support_requested"])

        # 4. Student inspects progress history & side-by-side comparison
        my_prog = self.client.get("/api/wellbeing/reports/my", headers=self.student_headers).json()
        self.assertEqual(my_prog["cadence"]["total_reports"], 2)
        comp = my_prog["comparison"]
        self.assertTrue(comp["has_comparison"])
        self.assertIn("Motivation improved", comp["areas_improved"])
        self.assertIn("Academic workload reduced", comp["areas_improved"])

        # 5. Student sends independent Support Request outside assessment
        sr_res = self.client.post(
            "/api/wellbeing/support-requests",
            json={
                "support_types": ["I need time-management guidance."],
                "message": "Could we review my finals revision calendar this Thursday?",
            },
            headers=self.student_headers,
        )
        self.assertEqual(sr_res.status_code, 200)
        sr_id = sr_res.json()["id"]
        self.assertEqual(sr_res.json()["status"], "New Request")

        # 6. Counselor inspects Wellbeing Monitoring Dashboard & Complete Profile
        wb_dash = self.client.get("/api/counselor/wellbeing/dashboard?stale_days=7", headers=self.counselor_headers).json()
        self.assertGreater(wb_dash["summary"]["submitted_reports_count"], 0)
        self.assertIn("category_notice", wb_dash)

        wb_prof = self.client.get(f"/api/counselor/wellbeing/student/{alex_id}", headers=self.counselor_headers).json()
        self.assertEqual(len(wb_prof["reports"]), 2)
        self.assertTrue(wb_prof["comparison"]["has_comparison"])

        # 7. Counselor updates support request status & records intervention -> student notified
        iv_res = self.client.patch(
            f"/api/counselor/wellbeing/support-requests/{sr_id}",
            json={
                "status": "Student Contacted",
                "action_type": "Scheduled Consultation",
                "notes": "Booked 30-min time-management coaching slot.",
                "follow_up_date": "2026-12-24",
            },
            headers=self.counselor_headers,
        )
        self.assertEqual(iv_res.status_code, 200)
        self.assertEqual(iv_res.json()["status"], "Student Contacted")
        self.assertGreater(len(iv_res.json()["interventions"]), 0)

        # 8. Counselor configures cadence & requests additional report -> student notified
        freq_res = self.client.patch(
            "/api/wellbeing/settings/frequency",
            json={"frequency_days": 14, "student_id": alex_id},
            headers=self.counselor_headers,
        )
        self.assertEqual(freq_res.status_code, 200)
        self.assertEqual(freq_res.json()["frequency_days"], 14)

        req_rep_res = self.client.post(
            f"/api/counselor/wellbeing/request-report/{alex_id}",
            json={"note": "Please share a quick check before winter break."},
            headers=self.counselor_headers,
        )
        self.assertEqual(req_rep_res.status_code, 200)
        self.assertTrue(self.client.get("/api/wellbeing/reports/status", headers=self.student_headers).json()["counselor_requested_additional"])

        # Student cannot call counselor wellbeing endpoints -> 403
        self.assertEqual(
            self.client.get("/api/counselor/wellbeing/dashboard", headers=self.student_headers).status_code,
            403,
        )

    def test_18_static_admin_and_counselor_monitoring(self):
        """Tests static admin/admin1234 credentials and admin-only counselor compliance monitoring."""
        # Old password must fail
        self.assertEqual(
            self.client.post("/api/auth/login", json={"email": "admin", "password": "admin"}).status_code,
            401,
        )
        login_res = self.client.post(
            "/api/auth/login",
            json={"email": "admin", "password": "admin1234"},
        )
        self.assertEqual(login_res.status_code, 200, login_res.text)
        admin_data = login_res.json()
        self.assertEqual(admin_data["user"]["email"], "admin")
        self.assertEqual(admin_data["user"]["role"], "admin")
        admin_headers = {"Authorization": f"Bearer {admin_data['access_token']}"}

        # Counselor and student must be rejected (403)
        self.assertEqual(
            self.client.get("/api/counselor/admin/counselor-monitoring", headers=self.counselor_headers).status_code,
            403,
        )
        self.assertEqual(
            self.client.get("/api/counselor/admin/counselor-monitoring", headers=self.student_headers).status_code,
            403,
        )

        # Admin gets counselor counts, caseloads, and per-student monitoring compliance
        mon_res = self.client.get(
            "/api/counselor/admin/counselor-monitoring",
            headers=admin_headers,
        )
        self.assertEqual(mon_res.status_code, 200, mon_res.text)
        payload = mon_res.json()
        self.assertGreaterEqual(payload["total_counselors"], 1)
        self.assertGreaterEqual(payload["total_assigned_students"], 1)
        first_c = payload["counselors"][0]
        self.assertIn("assigned_students_count", first_c)
        self.assertIn("properly_monitored_count", first_c)
        self.assertIn("gap_students_count", first_c)
        self.assertIn("monitoring_verdict", first_c)
        self.assertIsInstance(first_c["students"], list)
        if first_c["students"]:
            self.assertIn("is_properly_monitored", first_c["students"][0])
            self.assertIn("monitoring_note", first_c["students"][0])

        # Counselor can update rich institutional settings (phone, dept, designation, etc.)
        upd = self.client.patch(
            "/api/auth/me",
            json={
                "phone": "+91 98765 00001",
                "department": "Student Wellness & Psychology",
                "designation": "Lead Campus Counselor",
                "specialization": "Burnout & Sleep Recovery",
                "office_location": "Wellness Center Room 102",
                "office_hours": "Mon-Fri 9:00 AM - 5:00 PM",
                "max_caseload": 30,
                "bio": "Dedicated to supporting student mental health.",
            },
            headers=self.counselor_headers,
        )
        self.assertEqual(upd.status_code, 200, upd.text)
        u_json = upd.json()
        self.assertEqual(u_json["phone"], "+91 98765 00001")
        self.assertEqual(u_json["department"], "Student Wellness & Psychology")
        self.assertEqual(u_json["designation"], "Lead Campus Counselor")
        self.assertEqual(u_json["max_caseload"], 30)

        # Newly registered student starts unassigned with zero default surveys/records
        new_stu_email = f"isolated_{uuid.uuid4().hex[:6]}@student.university.edu"
        reg_stu = self.client.post(
            "/api/auth/register",
            json={
                "name": "Isolated Student",
                "email": new_stu_email,
                "password": "password123",
                "role": "student",
                "student_id_number": f"ISO{uuid.uuid4().hex[:5].upper()}",
                "department": "Computer Science",
                "year_of_study": 2,
                "semester": 3,
            },
        )
        self.assertEqual(reg_stu.status_code, 200, reg_stu.text)
        iso_user = reg_stu.json()["user"]
        iso_headers = {"Authorization": f"Bearer {reg_stu.json()['access_token']}"}
        self.assertIsNone(iso_user.get("assigned_counselor_id"))
        self.assertEqual(iso_user.get("assignment_status"), "Unassigned")
        self.assertEqual(
            self.client.get(f"/api/surveys/history/{iso_user['student_id']}", headers=iso_headers).json(),
            [],
        )
        self.assertIsNone(
            self.client.get("/api/messages/my-thread", headers=iso_headers).json().get("counselor_id")
        )
        msg_block = self.client.post(
            "/api/messages/my-thread",
            json={"body": "Need to talk to counselor"},
            headers=iso_headers,
        )
        self.assertEqual(msg_block.status_code, 400)
        self.assertIn("not assigned to any counselor", msg_block.json()["detail"].lower())
        sr_block = self.client.post(
            "/api/wellbeing/support-requests",
            json={"support_types": ["I want to speak with my counselor."], "message": "Please help"},
            headers=iso_headers,
        )
        self.assertEqual(sr_block.status_code, 400)
        self.assertIn("not assigned to any counselor", sr_block.json()["detail"].lower())


if __name__ == "__main__":
    unittest.main()
