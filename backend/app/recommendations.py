"""
recommendations.py
Evidence-based AI Personalized Recommendation Engine.
Produces targeted, actionable lifestyle and academic coping interventions
tailored to specific risk drivers, burnout severity, and per-factor submission feedback.
"""

from typing import Dict, Any, List
from .rag_llm import enrich_feedback_with_rag_llm


def _format_factor_list(names: List[str], limit: int = 3) -> str:
    """Formats a concise human-readable list of factor names."""
    if not names:
        return ""
    shown = names[:limit]
    remaining = len(names) - len(shown)
    if remaining > 0:
        return f"{', '.join(shown)}, and {remaining} more"
    if len(shown) == 1:
        return shown[0]
    if len(shown) == 2:
        return f"{shown[0]} and {shown[1]}"
    return f"{', '.join(shown[:-1])}, and {shown[-1]}"


def evaluate_submission_factors(
    risk_level: str,
    input_data: Dict[str, Any],
    use_external_llm: bool = True,
) -> Dict[str, Any]:
    """
    Evaluates all 13 submitted 10-Factor AI indicators and partitions them into
    areas that need improvement vs. areas that are already in the optimal/perfect zone.
    """
    gpa = float(input_data.get("gpa", 7.5))
    study_hours = float(input_data.get("study_hours_per_day", 5.0))
    workload = int(input_data.get("academic_workload", 5))
    exam_pressure = int(input_data.get("exam_pressure", 3))
    attendance = float(input_data.get("attendance_percentage", 85.0))
    sleep = float(input_data.get("sleep_hours_per_night", 7.0))
    sleep_q = int(input_data.get("sleep_quality", 6))
    screen = float(input_data.get("screen_time_hours", 5.0))
    exercise = int(input_data.get("exercise_days", 2))
    social = int(input_data.get("social_support", 6))
    mood = int(input_data.get("mood_energy", 6))
    stress = int(input_data.get("self_reported_stress", 5))
    overwhelmed = int(input_data.get("feeling_overwhelmed", 4))

    areas_to_improve: List[Dict[str, Any]] = []
    perfect_areas: List[Dict[str, Any]] = []

    def add_improvement(
        factor: str,
        category: str,
        current_value: str,
        target_value: str,
        priority: str,
        recommendation: str,
    ) -> None:
        areas_to_improve.append({
            "factor": factor,
            "category": category,
            "current_value": current_value,
            "target_value": target_value,
            "priority": priority,
            "recommendation": recommendation,
        })

    def add_perfect(
        factor: str,
        category: str,
        current_value: str,
        target_value: str,
        message: str,
    ) -> None:
        perfect_areas.append({
            "factor": factor,
            "category": category,
            "current_value": current_value,
            "target_value": target_value,
            "message": message,
        })

    # 1. Sleep Duration
    if 7.0 <= sleep <= 9.5:
        add_perfect(
            "Sleep Duration",
            "Sleep",
            f"{sleep:.1f} hrs/night",
            "7.0 – 9.0 hrs/night",
            f"Your sleep duration ({sleep:.1f} hrs/night) is right in the optimal cognitive recovery zone.",
        )
    elif sleep < 7.0:
        add_improvement(
            "Sleep Duration",
            "Sleep",
            f"{sleep:.1f} hrs/night",
            "7.0 – 9.0 hrs/night",
            "High" if sleep < 6.0 else "Moderate",
            f"You are averaging {sleep:.1f} hrs/night. Move bedtime 30–45 minutes earlier and set a screen curfew 30 minutes before sleep.",
        )
    else:
        add_improvement(
            "Sleep Duration",
            "Sleep",
            f"{sleep:.1f} hrs/night",
            "7.0 – 9.0 hrs/night",
            "Moderate",
            f"Sleeping {sleep:.1f} hrs/night can indicate fragmented rest or fatigue. Keep a consistent wake-up time every morning.",
        )

    # 2. Sleep Quality
    if sleep_q >= 7:
        add_perfect(
            "Sleep Quality",
            "Sleep",
            f"{sleep_q} / 10",
            "7 – 10 / 10",
            f"Restorative sleep quality ({sleep_q}/10) is helping your memory consolidation and emotional resilience.",
        )
    else:
        add_improvement(
            "Sleep Quality",
            "Sleep",
            f"{sleep_q} / 10",
            "7 – 10 / 10",
            "High" if sleep_q <= 4 else "Moderate",
            f"Sleep quality is {sleep_q}/10. Avoid caffeine after 2:00 PM, dim overhead lights at night, and keep your room cool and dark.",
        )

    # 3. Perceived Stress
    if stress <= 4:
        add_perfect(
            "Perceived Stress",
            "Wellbeing",
            f"{stress} / 10",
            "1 – 4 / 10",
            f"Your perceived stress ({stress}/10) is calm and well-regulated.",
        )
    else:
        add_improvement(
            "Perceived Stress",
            "Wellbeing",
            f"{stress} / 10",
            "1 – 4 / 10",
            "High" if stress >= 7 else "Moderate",
            f"Stress is elevated at {stress}/10. Use daily 5-minute breathing resets, schedule recovery buffers, and reach out to your counselor if it stays high.",
        )

    # 4. Feeling Overwhelmed
    if overwhelmed <= 4:
        add_perfect(
            "Emotional Composure",
            "Wellbeing",
            f"{overwhelmed} / 10 overwhelm",
            "1 – 4 / 10",
            f"Low overwhelm ({overwhelmed}/10) shows you feel in steady control of your commitments.",
        )
    else:
        add_improvement(
            "Feeling Overwhelmed",
            "Wellbeing",
            f"{overwhelmed} / 10",
            "1 – 4 / 10",
            "High" if overwhelmed >= 7 else "Moderate",
            f"Overwhelm is at {overwhelmed}/10. Break large assignments into 25-minute single-task blocks and drop non-essential tasks this week.",
        )

    # 5. Daytime Vitality / Mood & Energy
    if mood >= 7:
        add_perfect(
            "Daytime Vitality",
            "Wellbeing",
            f"{mood} / 10",
            "7 – 10 / 10",
            f"Strong daytime mood and energy ({mood}/10) supports sustained focus without burnout.",
        )
    else:
        add_improvement(
            "Daytime Vitality",
            "Wellbeing",
            f"{mood} / 10",
            "7 – 10 / 10",
            "High" if mood <= 3 else "Moderate",
            f"Daytime vitality is low ({mood}/10). Prioritize morning sunlight, regular hydration, short outdoor walks, and restorative sleep.",
        )

    # 6. Screen Time
    if screen <= 6.0:
        add_perfect(
            "Daily Screen Time",
            "Digital Balance",
            f"{screen:.1f} hrs/day",
            "≤ 6.0 hrs/day",
            f"Healthy screen exposure ({screen:.1f} hrs/day) prevents eye fatigue and cognitive drain.",
        )
    else:
        add_improvement(
            "Daily Screen Time",
            "Digital Balance",
            f"{screen:.1f} hrs/day",
            "≤ 6.0 hrs/day",
            "High" if screen >= 9.0 else "Moderate",
            f"Screen time is high ({screen:.1f} hrs/day). Follow the 20-20-20 eye break rule and use app limits during study and wind-down hours.",
        )

    # 7. Physical Exercise
    if exercise >= 3:
        add_perfect(
            "Physical Activity",
            "Physical",
            f"{exercise} days/week",
            "3 – 7 days/week",
            f"Exercising {exercise} days/week actively lowers cortisol and protects against burnout.",
        )
    else:
        add_improvement(
            "Physical Activity",
            "Physical",
            f"{exercise} days/week",
            "3 – 7 days/week",
            "High" if exercise == 0 else "Moderate",
            f"You logged {exercise} exercise day(s)/week. Add at least 3 sessions of 20–30 minutes of brisk walking, cycling, or stretching.",
        )

    # 8. Peer & Social Support
    if social >= 7:
        add_perfect(
            "Peer & Social Support",
            "Social",
            f"{social} / 10",
            "7 – 10 / 10",
            f"Strong peer and social support ({social}/10) acts as a major emotional buffer.",
        )
    else:
        add_improvement(
            "Peer & Social Support",
            "Social",
            f"{social} / 10",
            "7 – 10 / 10",
            "High" if social <= 3 else "Moderate",
            f"Social support is {social}/10. Schedule an offline catch-up with a friend, join a study group, or connect with your campus counselor.",
        )

    # 9. Daily Study Hours
    if 2.5 <= study_hours <= 8.0:
        add_perfect(
            "Daily Study Hours",
            "Academic",
            f"{study_hours:.1f} hrs/day",
            "2.5 – 8.0 hrs/day",
            f"Your daily study pace ({study_hours:.1f} hrs/day) is sustainable and balanced.",
        )
    elif study_hours > 8.0:
        add_improvement(
            "Daily Study Hours",
            "Academic",
            f"{study_hours:.1f} hrs/day",
            "2.5 – 8.0 hrs/day",
            "High" if study_hours >= 10.0 else "Moderate",
            f"Studying {study_hours:.1f} hrs/day risks mental exhaustion. Cap deep study at 6–8 hours using 25/5 Pomodoro cycles with real breaks.",
        )
    else:
        add_improvement(
            "Daily Study Hours",
            "Academic",
            f"{study_hours:.1f} hrs/day",
            "2.5 – 8.0 hrs/day",
            "Moderate",
            f"Daily study time ({study_hours:.1f} hrs/day) is light. Build a steady 3–5 hour daily study block to avoid last-minute deadline stress.",
        )

    # 10. Perceived Course Workload
    if workload <= 6:
        add_perfect(
            "Course Workload",
            "Academic",
            f"{workload} / 10",
            "1 – 6 / 10",
            f"Your perceived course workload ({workload}/10) is well within a manageable range.",
        )
    else:
        add_improvement(
            "Course Workload",
            "Academic",
            f"{workload} / 10",
            "1 – 6 / 10",
            "High" if workload >= 8 else "Moderate",
            f"Course workload feels heavy ({workload}/10). Use the Eisenhower Matrix to prioritize urgent tasks and ask TAs or advisors for pacing help.",
        )

    # 11. Upcoming Exam & Deadline Pressure
    if exam_pressure <= 4:
        add_perfect(
            "Exam & Deadline Load",
            "Academic",
            f"{exam_pressure} / 10",
            "0 – 4 / 10",
            f"Upcoming exam and deadline pressure ({exam_pressure}/10) is under control.",
        )
    else:
        add_improvement(
            "Exam & Deadline Pressure",
            "Academic",
            f"{exam_pressure} / 10",
            "0 – 4 / 10",
            "High" if exam_pressure >= 7 else "Moderate",
            f"Exam/deadline pressure is elevated ({exam_pressure}/10). Add your exams to Pressure Spikes & Buffers and start spaced review early.",
        )

    # 12. Lecture & Lab Attendance
    if attendance >= 80.0:
        add_perfect(
            "Lecture & Lab Attendance",
            "Academic",
            f"{attendance:.0f}%",
            "80% – 100%",
            f"Consistent attendance ({attendance:.0f}%) keeps you aligned with coursework and reduces exam cramming.",
        )
    else:
        add_improvement(
            "Lecture & Lab Attendance",
            "Academic",
            f"{attendance:.0f}%",
            "80% – 100%",
            "High" if attendance < 70.0 else "Moderate",
            f"Attendance is at {attendance:.0f}%. Aim for 80%+ attendance and review missed lecture notes promptly with peers or faculty.",
        )

    # 13. Current CGPA
    if gpa >= 7.5:
        add_perfect(
            "Current CGPA",
            "Academic",
            f"{gpa:.1f} / 10",
            "7.5 – 10.0",
            f"Your CGPA ({gpa:.1f}) reflects strong academic performance.",
        )
    else:
        add_improvement(
            "Current CGPA",
            "Academic",
            f"{gpa:.1f} / 10",
            "7.5 – 10.0",
            "High" if gpa < 6.0 else "Moderate",
            f"CGPA is {gpa:.1f}. Attend faculty office hours early on tough topics and pair active recall with steady sleep for better retention.",
        )

    # Prioritize High priority improvements first
    priority_rank = {"High": 0, "Moderate": 1, "Low": 2}
    areas_to_improve.sort(key=lambda item: priority_rank.get(item["priority"], 2))

    improve_names = [item["factor"] for item in areas_to_improve]
    perfect_names = [item["factor"] for item in perfect_areas]

    if areas_to_improve and perfect_areas:
        summary = (
            f"You have to improve {_format_factor_list(improve_names)} — "
            f"while {_format_factor_list(perfect_names)} "
            f"{'is' if len(perfect_names) == 1 and len(perfect_names) <= 3 else 'are'} perfect."
        )
    elif not areas_to_improve:
        summary = (
            f"All {len(perfect_areas)} submitted indicators are in the optimal range — "
            "everything is perfect! Keep maintaining your balanced routine."
        )
    else:
        summary = (
            f"You have to improve {_format_factor_list(improve_names)}. "
            "Start with the high-priority adjustments below to bring your burnout risk down."
        )

    if risk_level == "High" and areas_to_improve:
        summary += " Because your overall burnout risk is High, please also connect with your campus counselor."

    rag_llm_data = enrich_feedback_with_rag_llm(
        risk_level=risk_level,
        input_data=input_data,
        areas_to_improve=areas_to_improve,
        perfect_areas=perfect_areas,
        use_external_llm=use_external_llm,
    )

    return {
        "summary": summary,
        "areas_to_improve": areas_to_improve,
        "perfect_areas": perfect_areas,
        **rag_llm_data,
    }


def generate_recommendations(risk_level: str, input_data: Dict[str, Any]) -> List[Dict[str, Any]]:
    """
    Generates structured, tailored recommendations based on risk level and individual feature deficits.
    """
    recommendations = []

    sleep = float(input_data.get("sleep_hours_per_night", 7))
    sleep_q = int(input_data.get("sleep_quality", 5))
    stress = int(input_data.get("self_reported_stress", 5))
    overwhelmed = int(input_data.get("feeling_overwhelmed", 5))
    screen = float(input_data.get("screen_time_hours", 5))
    exercise = int(input_data.get("exercise_days", 2))
    social = int(input_data.get("social_support", 5))
    exam_pressure = int(input_data.get("exam_pressure", 3))
    workload = int(input_data.get("academic_workload", 5))

    # 1. Mandatory Intervention for High Risk
    if risk_level == "High":
        recommendations.append({
            "title": "Campus Human Counseling & Crisis Support",
            "category": "Mental Health",
            "priority": "High",
            "icon": "shield-alert",
            "action_steps": [
                "Schedule a confidential 1-on-1 session with a campus psychologist or academic counselor.",
                "Reach out to your faculty academic advisor to discuss deadline adjustments or course accommodations.",
                "If experiencing acute distress, call India's 24/7 Mental Health Helplines: 14416 / 1800-891-4416 (Tele-MANAS), 1800-599-0019 (KIRAN), or 112 (Emergency)."
            ]
        })

    # 2. Sleep Optimization
    if sleep < 6.5 or sleep_q <= 5:
        recommendations.append({
            "title": "Sleep Hygiene & Circadian Recovery",
            "category": "Sleep",
            "priority": "High" if sleep < 5.5 else "Moderate",
            "icon": "moon",
            "action_steps": [
                f"Aim to incrementally extend sleep by 45 minutes; current duration ({sleep}h) is below the 7-9h optimal cognitive recovery zone.",
                "Implement a 30-minute 'digital sunset' before bed: turn off blue-light devices to trigger natural melatonin release.",
                "Avoid caffeine and energy drinks after 2:00 PM to improve deep restorative sleep phases."
            ]
        })

    # 3. Academic Workload & Exam Stress Management
    if exam_pressure >= 6 or workload >= 7 or overwhelmed >= 7:
        recommendations.append({
            "title": "Cognitive Load Pacing & Exam Strategy",
            "category": "Academic",
            "priority": "High" if overwhelmed >= 8 else "Moderate",
            "icon": "book-open",
            "action_steps": [
                "Utilize the 25/5 Pomodoro Technique: 25 minutes of single-task focus followed by a 5-minute cognitive reset.",
                "Apply the Eisenhower Matrix: Break assignments into 'Urgent/Important' vs non-essential tasks to prevent paralysis.",
                "Attend professor or teaching assistant office hours early rather than cramming before deadlines."
            ]
        })

    # 4. Digital Screen Fatigue
    if screen >= 8.0:
        recommendations.append({
            "title": "Digital Detox & Visual Reset",
            "category": "Digital Detox",
            "priority": "Moderate",
            "icon": "smartphone",
            "action_steps": [
                f"Current non-study screen time ({screen}h) elevates neural exhaustion and eye strain.",
                "Apply the 20-20-20 rule: Every 20 minutes of screen work, look at an object 20 feet away for 20 seconds.",
                "Set screen time limits on non-essential social media apps during active study blocks."
            ]
        })

    # 5. Physical Activity & Movement
    if exercise <= 1:
        recommendations.append({
            "title": "Physical Movement & Stress Release",
            "category": "Physical",
            "priority": "Moderate",
            "icon": "activity",
            "action_steps": [
                "Engage in a 20-minute brisk walk across campus or light cardiovascular exercise at least 3 days a week.",
                "Physical movement lowers circulating cortisol (stress hormone) and promotes neuroplasticity for learning.",
                "Incorporate simple 5-minute desk stretching sessions between long study blocks."
            ]
        })

    # 6. Social & Emotional Buffering
    if social <= 4:
        recommendations.append({
            "title": "Peer Support & Social Buffering",
            "category": "Social",
            "priority": "Moderate",
            "icon": "users",
            "action_steps": [
                "Join a campus study group or peer mentorship circle to share course workload perspectives.",
                "Schedule one intentional offline social lunch or coffee with a friend or family member this week.",
                "Remember that academic stress is shared; talking openly reduces isolation and cognitive burden."
            ]
        })

    # 7. Low-Risk Maintenance Strategy
    if risk_level == "Low" and len(recommendations) == 0:
        recommendations.append({
            "title": "Resilience & Wellness Maintenance",
            "category": "General",
            "priority": "General",
            "icon": "smile",
            "action_steps": [
                "Maintain your balanced routine: your current sleep, activity, and workload habits are protective.",
                "Continue weekly well-being check-ins to catch early signs of exam-cycle fatigue before it escalates.",
                "Support peers who may be navigating difficult academic periods."
            ]
        })

    return recommendations[:4]
