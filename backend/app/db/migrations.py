"""
db/migrations.py
Idempotent, non-destructive database schema checks and safe migrations.
Never deletes existing user records or assessment history.
"""

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine

from ..core.logging_config import logger


def _add_column_if_missing(conn, existing_cols: set, table: str, column: str, ddl: str) -> None:
    if column not in existing_cols:
        conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}"))
        logger.info("Migrated table '%s': added column '%s'", table, column)


def run_safe_migrations(engine: Engine) -> None:
    """
    Verifies columns, defaults, and indexes on existing databases without
    dropping or resetting any existing user records or assessment history.
    """
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())

    with engine.begin() as conn:
        if "users" in tables:
            user_cols = {c["name"] for c in inspector.get_columns("users")}
            _add_column_if_missing(conn, user_cols, "users", "last_login_at", "DATETIME")
            _add_column_if_missing(conn, user_cols, "users", "phone", "VARCHAR(30)")
            _add_column_if_missing(conn, user_cols, "users", "department", "VARCHAR(120)")
            _add_column_if_missing(conn, user_cols, "users", "designation", "VARCHAR(120)")
            _add_column_if_missing(conn, user_cols, "users", "specialization", "VARCHAR(200)")
            _add_column_if_missing(conn, user_cols, "users", "office_location", "VARCHAR(160)")
            _add_column_if_missing(conn, user_cols, "users", "office_hours", "VARCHAR(160)")
            _add_column_if_missing(conn, user_cols, "users", "max_caseload", "INTEGER DEFAULT 25")
            _add_column_if_missing(conn, user_cols, "users", "bio", "TEXT")

        if "student_profiles" in tables:
            profile_cols = {c["name"] for c in inspector.get_columns("student_profiles")}
            _add_column_if_missing(
                conn,
                profile_cols,
                "student_profiles",
                "assigned_counselor_id",
                "INTEGER REFERENCES users(id) ON DELETE SET NULL",
            )
            _add_column_if_missing(
                conn,
                profile_cols,
                "student_profiles",
                "assignment_status",
                "VARCHAR(30) DEFAULT 'Unassigned'",
            )
            _add_column_if_missing(conn, profile_cols, "student_profiles", "semester", "INTEGER DEFAULT 5")
            _add_column_if_missing(conn, profile_cols, "student_profiles", "phone", "VARCHAR(30)")
            _add_column_if_missing(conn, profile_cols, "student_profiles", "parent_contact", "VARCHAR(30)")
            _add_column_if_missing(
                conn,
                profile_cols,
                "student_profiles",
                "counselor_status",
                "VARCHAR(40) DEFAULT 'Pending'",
            )
            _add_column_if_missing(
                conn,
                profile_cols,
                "student_profiles",
                "wellbeing_report_frequency_days",
                "INTEGER DEFAULT 7",
            )
            _add_column_if_missing(
                conn,
                profile_cols,
                "student_profiles",
                "additional_report_requested",
                "BOOLEAN DEFAULT 0",
            )
            _add_column_if_missing(
                conn,
                profile_cols,
                "student_profiles",
                "additional_report_request_note",
                "TEXT",
            )
            _add_column_if_missing(conn, profile_cols, "student_profiles", "last_activity_at", "DATETIME")

            conn.execute(
                text(
                    "UPDATE student_profiles SET counselor_status = 'Pending' "
                    "WHERE counselor_status IS NULL OR TRIM(counselor_status) = ''"
                )
            )
            conn.execute(
                text(
                    "UPDATE student_profiles SET semester = (year_of_study * 2 - 1) "
                    "WHERE semester IS NULL"
                )
            )
            conn.execute(
                text(
                    "UPDATE student_profiles SET assignment_status = 'Assigned' "
                    "WHERE assigned_counselor_id IS NOT NULL AND (assignment_status IS NULL OR assignment_status != 'Assigned')"
                )
            )
            conn.execute(
                text(
                    "UPDATE student_profiles SET assignment_status = 'Unassigned' "
                    "WHERE assigned_counselor_id IS NULL AND (assignment_status IS NULL OR assignment_status != 'Unassigned')"
                )
            )
            if "counselor_student_assignments" in tables:
                conn.execute(
                    text(
                        "INSERT OR IGNORE INTO counselor_student_assignments "
                        "(student_id, counselor_id, assigned_by_user_id, assignment_status, assigned_at) "
                        "SELECT sp.id, sp.assigned_counselor_id, sp.assigned_counselor_id, 'Assigned', CURRENT_TIMESTAMP "
                        "FROM student_profiles sp "
                        "WHERE sp.assigned_counselor_id IS NOT NULL "
                        "AND NOT EXISTS (SELECT 1 FROM counselor_student_assignments csa WHERE csa.student_id = sp.id)"
                    )
                )
            conn.execute(
                text(
                    "UPDATE student_profiles SET last_activity_at = ("
                    "  SELECT COALESCE(MAX(s.created_at), u.created_at) "
                    "  FROM users u LEFT JOIN survey_check_ins s ON s.student_id = student_profiles.id "
                    "  WHERE u.id = student_profiles.user_id"
                    ") WHERE last_activity_at IS NULL"
                )
            )

        index_statements = []
        if "survey_check_ins" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_survey_check_ins_student_created ON survey_check_ins (student_id, created_at)"
            )
        if "risk_assessments" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_risk_assessments_student_created ON risk_assessments (student_id, created_at)"
            )
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_risk_assessments_survey_id ON risk_assessments (survey_id)"
            )
        if "counselor_alerts" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_counselor_alerts_status ON counselor_alerts (status)"
            )
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_counselor_alerts_student_id ON counselor_alerts (student_id)"
            )
        if "counselor_notes" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_counselor_notes_alert_id ON counselor_notes (alert_id)"
            )
        if "counselor_communications" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_counselor_communications_student_id ON counselor_communications (student_id)"
            )
        if "messages" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_messages_conv_read ON messages (conversation_id, is_read)"
            )
        if "notifications" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_notifications_user_read ON notifications (user_id, is_read, created_at)"
            )
        if "announcement_recipients" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_announcement_recipients_student ON announcement_recipients (student_id, is_read)"
            )
        if "follow_ups" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_follow_ups_student_status ON follow_ups (student_id, status)"
            )
        if "student_profiles" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_student_profiles_assignment_status ON student_profiles (assignment_status)"
            )
        if "counselor_student_assignments" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_csa_counselor_id ON counselor_student_assignments (counselor_id)"
            )
        if "assignment_history" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_assignment_history_student ON assignment_history (student_id, created_at)"
            )
        if "assignment_requests" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_assignment_requests_status ON assignment_requests (status, student_id)"
            )
        if "wellbeing_reports" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_wellbeing_reports_student_created ON wellbeing_reports (student_id, created_at)"
            )
        if "support_requests" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_support_requests_status_student ON support_requests (status, student_id)"
            )
        if "wellbeing_interventions" in tables:
            index_statements.append(
                "CREATE INDEX IF NOT EXISTS ix_wellbeing_interventions_student ON wellbeing_interventions (student_id, created_at)"
            )

        for stmt in index_statements:
            conn.execute(text(stmt))

    logger.debug("Database schema & safe migration verification complete.")
