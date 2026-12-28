/**
 * localMlEngine.js
 * Client-side mirror of the trained Scikit-Learn Logistic Regression Burnout Classifier,
 * XAI driver attribution, and 13-factor submission recommendation engine (powered by RAG + LLM).
 * Enables 100% accurate ML inference on static hosting (Firebase Spark) & offline PWA.
 */

import { enrichFeedbackWithRagLlm } from "./ragLlmEngine.js";

const FEATURE_COLS = [
  "gpa",
  "study_hours_per_day",
  "academic_workload",
  "exam_pressure",
  "attendance_percentage",
  "sleep_hours_per_night",
  "sleep_quality",
  "screen_time_hours",
  "exercise_days",
  "social_support",
  "mood_energy",
  "self_reported_stress",
  "feeling_overwhelmed",
];

const LABELS = ["Low", "Moderate", "High"];

const SCALER_MEAN = [
  7.862100000000001, 4.540375, 5.885, 3.450625, 78.19575, 6.8580000000000005,
  5.473125, 6.0234375, 2.63, 6.106875, 4.830625, 3.775625, 3.94625,
];

const SCALER_SCALE = [
  1.0659873779740547, 1.9504377353237914, 1.945, 1.8500167862414114,
  12.452908071510848, 1.3892483579259687, 1.6440887246055185, 2.132344820518893,
  1.2482387592123552, 2.0558946311460127, 1.68394985358086, 1.4778466968447708,
  1.4524499776240143,
];

const LR_COEF = [
  [
    -0.14375768432925937, -0.6650847686442177, -1.22545920962801,
    -0.9824745998675408, 0.20527314459785587, 1.6369295351364765,
    0.7040374663668962, -0.6123253938770832, 0.4897626403122496,
    0.7020539256042797, 0.7891338594477031, -1.3029499437149903,
    -0.8491215372527414,
  ],
  [
    -0.030665534952311387, -0.07249611466078713, 0.07007260544239331,
    -0.05127242303677935, -0.009722198518517158, -0.09094114467109651,
    0.010406418304097319, 0.07040591128327017, -0.0325799327041092,
    -0.08301674355906696, 0.06677951162751856, -0.2893875560778165,
    0.047500749628527995,
  ],
  [
    0.17442321928156612, 0.7375808833050109, 1.1553866041856231,
    1.0337470229043266, -0.19555094607934137, -1.545988390465367,
    -0.7144438846709947, 0.54191948259381, -0.457182707608144,
    -0.6190371820452176, -0.8559133710752237, 1.5923374997928095,
    0.8016207876242126,
  ],
];

const LR_INTERCEPT = [3.3556112699372993, 3.91974161649503, -7.2753528864323265];

export const MODEL_BENCHMARK_INFO = {
  best_model: "Logistic Regression",
  feature_names: FEATURE_COLS,
  class_labels: LABELS,
  models_benchmark: {
    "Logistic Regression": {
      accuracy: 0.8875,
      precision_macro: 0.87,
      recall_macro: 0.7651,
      f1_macro: 0.8036,
      f1_weighted: 0.8862,
      feature_importances: {
        sleep_hours_per_night: 1.0913,
        self_reported_stress: 1.0616,
        academic_workload: 0.817,
        exam_pressure: 0.6892,
        mood_energy: 0.5706,
        feeling_overwhelmed: 0.5661,
        study_hours_per_day: 0.4917,
        sleep_quality: 0.4763,
        social_support: 0.468,
        screen_time_hours: 0.4082,
        exercise_days: 0.3265,
        attendance_percentage: 0.1368,
        gpa: 0.1163,
      },
    },
    "Random Forest": {
      accuracy: 0.8525,
      precision_macro: 0.9024,
      recall_macro: 0.6454,
      f1_macro: 0.6847,
      f1_weighted: 0.8472,
    },
  },
};

function softmax(logits) {
  const maxLogit = Math.max(...logits);
  const exps = logits.map((v) => Math.exp(v - maxLogit));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / sum);
}

function extractRiskDrivers(data) {
  const drivers = [];
  const protective = [];
  const sleep = Number(data.sleep_hours_per_night ?? 7);
  const sleepQ = Number(data.sleep_quality ?? 5);
  const stress = Number(data.self_reported_stress ?? 5);
  const overwhelmed = Number(data.feeling_overwhelmed ?? 5);
  const screen = Number(data.screen_time_hours ?? 5);
  const exercise = Number(data.exercise_days ?? 2);
  const social = Number(data.social_support ?? 5);
  const examPressure = Number(data.exam_pressure ?? 3);
  const workload = Number(data.academic_workload ?? 5);
  const attendance = Number(data.attendance_percentage ?? 85);
  const mood = Number(data.mood_energy ?? 5);

  if (sleep < 6.0) drivers.push(`Severe Sleep Deprivation (${sleep}h/night; healthy target: 7-9h)`);
  if (sleepQ <= 4) drivers.push(`Poor Sleep Quality (${sleepQ}/10 restorative rating)`);
  if (stress >= 7) drivers.push(`Elevated Self-Perceived Stress Level (${stress}/10)`);
  if (overwhelmed >= 7) drivers.push(`Cognitive & Emotional Overwhelm (${overwhelmed}/10)`);
  if (examPressure >= 7) drivers.push(`High Immediate Exam & Deadline Pressure (${examPressure} active assessments)`);
  if (workload >= 8) drivers.push(`High Academic Course Load Strain (${workload}/10)`);
  if (screen >= 8.5) drivers.push(`Excessive Screen Time Fatigue (${screen}h daily)`);
  if (exercise === 0) drivers.push("Sedentary Routine (0 days physical activity/week)");
  if (social <= 3) drivers.push(`Low Social Support & Peer Connection (${social}/10)`);
  if (attendance < 70.0) drivers.push(`Attendance Vulnerability (${attendance}% attended)`);

  if (sleep >= 7.5) protective.push(`Sufficient Restful Sleep (${sleep}h/night)`);
  if (exercise >= 3) protective.push(`Consistent Physical Activity (${exercise} days/week)`);
  if (social >= 7) protective.push(`Strong Peer & Social Support Network (${social}/10)`);
  if (mood >= 7) protective.push(`Positive Baseline Energy & Mood (${mood}/10)`);
  if (attendance >= 85.0) protective.push(`High Academic Attendance & Class Engagement (${attendance}%)`);

  if (!drivers.length) drivers.push("All primary academic and lifestyle metrics within balanced ranges.");
  if (!protective.length) protective.push("Opportunity to establish proactive exercise and sleep routines.");

  return { drivers: drivers.slice(0, 4), protective: protective.slice(0, 3) };
}

function formatFactorList(names, limit = 3) {
  if (!names.length) return "";
  const shown = names.slice(0, limit);
  const remaining = names.length - shown.length;
  if (remaining > 0) return `${shown.join(", ")}, and ${remaining} more`;
  if (shown.length === 1) return shown[0];
  if (shown.length === 2) return `${shown[0]} and ${shown[1]}`;
  return `${shown.slice(0, -1).join(", ")}, and ${shown[shown.length - 1]}`;
}

export function evaluateSubmissionFactors(riskLevel, inputData) {
  const gpa = Number(inputData.gpa ?? 7.5);
  const studyHours = Number(inputData.study_hours_per_day ?? 5.0);
  const workload = Number(inputData.academic_workload ?? 5);
  const examPressure = Number(inputData.exam_pressure ?? 3);
  const attendance = Number(inputData.attendance_percentage ?? 85.0);
  const sleep = Number(inputData.sleep_hours_per_night ?? 7.0);
  const sleepQ = Number(inputData.sleep_quality ?? 6);
  const screen = Number(inputData.screen_time_hours ?? 5.0);
  const exercise = Number(inputData.exercise_days ?? 2);
  const social = Number(inputData.social_support ?? 6);
  const mood = Number(inputData.mood_energy ?? 6);
  const stress = Number(inputData.self_reported_stress ?? 5);
  const overwhelmed = Number(inputData.feeling_overwhelmed ?? 4);

  const areasToImprove = [];
  const perfectAreas = [];

  const addImprove = (factor, category, current_value, target_value, priority, recommendation) => {
    areasToImprove.push({ factor, category, current_value, target_value, priority, recommendation });
  };
  const addPerfect = (factor, category, current_value, target_value, message) => {
    perfectAreas.push({ factor, category, current_value, target_value, message });
  };

  if (sleep >= 7.0 && sleep <= 9.5) {
    addPerfect("Sleep Duration", "Sleep", `${sleep.toFixed(1)} hrs/night`, "7.0 – 9.0 hrs/night",
      `Your sleep duration (${sleep.toFixed(1)} hrs/night) is right in the optimal cognitive recovery zone.`);
  } else if (sleep < 7.0) {
    addImprove("Sleep Duration", "Sleep", `${sleep.toFixed(1)} hrs/night`, "7.0 – 9.0 hrs/night",
      sleep < 6.0 ? "High" : "Moderate",
      `You are averaging ${sleep.toFixed(1)} hrs/night. Move bedtime 30–45 minutes earlier and set a screen curfew 30 minutes before sleep.`);
  } else {
    addImprove("Sleep Duration", "Sleep", `${sleep.toFixed(1)} hrs/night`, "7.0 – 9.0 hrs/night", "Moderate",
      `Sleeping ${sleep.toFixed(1)} hrs/night can indicate fragmented rest or fatigue. Keep a consistent wake-up time every morning.`);
  }

  if (sleepQ >= 7) {
    addPerfect("Sleep Quality", "Sleep", `${sleepQ} / 10`, "7 – 10 / 10",
      `Restorative sleep quality (${sleepQ}/10) is helping your memory consolidation and emotional resilience.`);
  } else {
    addImprove("Sleep Quality", "Sleep", `${sleepQ} / 10`, "7 – 10 / 10", sleepQ <= 4 ? "High" : "Moderate",
      `Sleep quality is ${sleepQ}/10. Avoid caffeine after 2:00 PM, dim overhead lights at night, and keep your room cool and dark.`);
  }

  if (stress <= 4) {
    addPerfect("Perceived Stress", "Wellbeing", `${stress} / 10`, "1 – 4 / 10",
      `Your perceived stress (${stress}/10) is calm and well-regulated.`);
  } else {
    addImprove("Perceived Stress", "Wellbeing", `${stress} / 10`, "1 – 4 / 10", stress >= 7 ? "High" : "Moderate",
      `Stress is elevated at ${stress}/10. Use daily 5-minute breathing resets, schedule recovery buffers, and reach out to your counselor if it stays high.`);
  }

  if (overwhelmed <= 4) {
    addPerfect("Emotional Composure", "Wellbeing", `${overwhelmed} / 10 overwhelm`, "1 – 4 / 10",
      `Low overwhelm (${overwhelmed}/10) shows you feel in steady control of your commitments.`);
  } else {
    addImprove("Feeling Overwhelmed", "Wellbeing", `${overwhelmed} / 10`, "1 – 4 / 10", overwhelmed >= 7 ? "High" : "Moderate",
      `Overwhelm is at ${overwhelmed}/10. Break large assignments into 25-minute single-task blocks and drop non-essential tasks this week.`);
  }

  if (mood >= 7) {
    addPerfect("Daytime Vitality", "Wellbeing", `${mood} / 10`, "7 – 10 / 10",
      `Strong daytime mood and energy (${mood}/10) supports sustained focus without burnout.`);
  } else {
    addImprove("Daytime Vitality", "Wellbeing", `${mood} / 10`, "7 – 10 / 10", mood <= 3 ? "High" : "Moderate",
      `Daytime vitality is low (${mood}/10). Prioritize morning sunlight, regular hydration, short outdoor walks, and restorative sleep.`);
  }

  if (screen <= 6.0) {
    addPerfect("Daily Screen Time", "Digital Balance", `${screen.toFixed(1)} hrs/day`, "≤ 6.0 hrs/day",
      `Healthy screen exposure (${screen.toFixed(1)} hrs/day) prevents eye fatigue and cognitive drain.`);
  } else {
    addImprove("Daily Screen Time", "Digital Balance", `${screen.toFixed(1)} hrs/day`, "≤ 6.0 hrs/day", screen >= 9.0 ? "High" : "Moderate",
      `Screen time is high (${screen.toFixed(1)} hrs/day). Follow the 20-20-20 eye break rule and use app limits during study and wind-down hours.`);
  }

  if (exercise >= 3) {
    addPerfect("Physical Activity", "Physical", `${exercise} days/week`, "3 – 7 days/week",
      `Exercising ${exercise} days/week actively lowers cortisol and protects against burnout.`);
  } else {
    addImprove("Physical Activity", "Physical", `${exercise} days/week`, "3 – 7 days/week", exercise === 0 ? "High" : "Moderate",
      `You logged ${exercise} exercise day(s)/week. Add at least 3 sessions of 20–30 minutes of brisk walking, cycling, or stretching.`);
  }

  if (social >= 7) {
    addPerfect("Peer & Social Support", "Social", `${social} / 10`, "7 – 10 / 10",
      `Strong peer and social support (${social}/10) acts as a major emotional buffer.`);
  } else {
    addImprove("Peer & Social Support", "Social", `${social} / 10`, "7 – 10 / 10", social <= 3 ? "High" : "Moderate",
      `Social support is ${social}/10. Schedule an offline catch-up with a friend, join a study group, or connect with your campus counselor.`);
  }

  if (studyHours >= 2.5 && studyHours <= 8.0) {
    addPerfect("Daily Study Hours", "Academic", `${studyHours.toFixed(1)} hrs/day`, "2.5 – 8.0 hrs/day",
      `Your daily study pace (${studyHours.toFixed(1)} hrs/day) is sustainable and balanced.`);
  } else if (studyHours > 8.0) {
    addImprove("Daily Study Hours", "Academic", `${studyHours.toFixed(1)} hrs/day`, "2.5 – 8.0 hrs/day", studyHours >= 10.0 ? "High" : "Moderate",
      `Studying ${studyHours.toFixed(1)} hrs/day risks mental exhaustion. Cap deep study at 6–8 hours using 25/5 Pomodoro cycles with real breaks.`);
  } else {
    addImprove("Daily Study Hours", "Academic", `${studyHours.toFixed(1)} hrs/day`, "2.5 – 8.0 hrs/day", "Moderate",
      `Daily study time (${studyHours.toFixed(1)} hrs/day) is light. Build a steady 3–5 hour daily study block to avoid last-minute deadline stress.`);
  }

  if (workload <= 6) {
    addPerfect("Course Workload", "Academic", `${workload} / 10`, "1 – 6 / 10",
      `Your perceived course workload (${workload}/10) is well within a manageable range.`);
  } else {
    addImprove("Course Workload", "Academic", `${workload} / 10`, "1 – 6 / 10", workload >= 8 ? "High" : "Moderate",
      `Course workload feels heavy (${workload}/10). Use the Eisenhower Matrix to prioritize urgent tasks and ask TAs or advisors for pacing help.`);
  }

  if (examPressure <= 4) {
    addPerfect("Exam & Deadline Load", "Academic", `${examPressure} / 10`, "0 – 4 / 10",
      `Upcoming exam and deadline pressure (${examPressure}/10) is under control.`);
  } else {
    addImprove("Exam & Deadline Pressure", "Academic", `${examPressure} / 10`, "0 – 4 / 10", examPressure >= 7 ? "High" : "Moderate",
      `Exam/deadline pressure is elevated (${examPressure}/10). Add your exams to Pressure Spikes & Buffers and start spaced review early.`);
  }

  if (attendance >= 80.0) {
    addPerfect("Lecture & Lab Attendance", "Academic", `${attendance.toFixed(0)}%`, "80% – 100%",
      `Consistent attendance (${attendance.toFixed(0)}%) keeps you aligned with coursework and reduces exam cramming.`);
  } else {
    addImprove("Lecture & Lab Attendance", "Academic", `${attendance.toFixed(0)}%`, "80% – 100%", attendance < 70.0 ? "High" : "Moderate",
      `Attendance is at ${attendance.toFixed(0)}%. Aim for 80%+ attendance and review missed lecture notes promptly with peers or faculty.`);
  }

  if (gpa >= 7.5) {
    addPerfect("Current CGPA", "Academic", `${gpa.toFixed(1)} / 10`, "7.5 – 10.0",
      `Your CGPA (${gpa.toFixed(1)}) reflects strong academic performance.`);
  } else {
    addImprove("Current CGPA", "Academic", `${gpa.toFixed(1)} / 10`, "7.5 – 10.0", gpa < 6.0 ? "High" : "Moderate",
      `CGPA is ${gpa.toFixed(1)}. Attend faculty office hours early on tough topics and pair active recall with steady sleep for better retention.`);
  }

  const rank = { High: 0, Moderate: 1, Low: 2 };
  areasToImprove.sort((a, b) => (rank[a.priority] ?? 2) - (rank[b.priority] ?? 2));

  const improveNames = areasToImprove.map((i) => i.factor);
  const perfectNames = perfectAreas.map((i) => i.factor);

  let summary = "";
  if (areasToImprove.length && perfectAreas.length) {
    summary = `You have to improve ${formatFactorList(improveNames)} — while ${formatFactorList(perfectNames)} ${
      perfectNames.length === 1 ? "is" : "are"
    } perfect.`;
  } else if (!areasToImprove.length) {
    summary = `All ${perfectAreas.length} submitted indicators are in the optimal range — everything is perfect! Keep maintaining your balanced routine.`;
  } else {
    summary = `You have to improve ${formatFactorList(improveNames)}. Start with the high-priority adjustments below to bring your burnout risk down.`;
  }
  if (riskLevel === "High" && areasToImprove.length) {
    summary += " Because your overall burnout risk is High, please also connect with your campus counselor.";
  }

  const ragLlmData = enrichFeedbackWithRagLlm(riskLevel, inputData, areasToImprove, perfectAreas);

  return {
    summary,
    areas_to_improve: areasToImprove,
    perfect_areas: perfectAreas,
    ...ragLlmData,
  };
}

export function generateRecommendations(riskLevel, inputData) {
  const recommendations = [];
  const sleep = Number(inputData.sleep_hours_per_night ?? 7);
  const sleepQ = Number(inputData.sleep_quality ?? 5);
  const overwhelmed = Number(inputData.feeling_overwhelmed ?? 5);
  const screen = Number(inputData.screen_time_hours ?? 5);
  const exercise = Number(inputData.exercise_days ?? 2);
  const social = Number(inputData.social_support ?? 5);
  const examPressure = Number(inputData.exam_pressure ?? 3);
  const workload = Number(inputData.academic_workload ?? 5);

  if (riskLevel === "High") {
    recommendations.push({
      title: "Campus Human Counseling & Crisis Support",
      category: "Mental Health",
      priority: "High",
      icon: "shield-alert",
      action_steps: [
        "Schedule a confidential 1-on-1 session with a campus psychologist or academic counselor.",
        "Reach out to your faculty academic advisor to discuss deadline adjustments or course accommodations.",
        "If experiencing acute distress, call India's 24/7 Mental Health Helplines: 14416 / 1800-891-4416 (Tele-MANAS), 1800-599-0019 (KIRAN), or 112 (Emergency).",
      ],
    });
  }
  if (sleep < 6.5 || sleepQ <= 5) {
    recommendations.push({
      title: "Sleep Hygiene & Circadian Recovery",
      category: "Sleep",
      priority: sleep < 5.5 ? "High" : "Moderate",
      icon: "moon",
      action_steps: [
        `Aim to incrementally extend sleep by 45 minutes; current duration (${sleep}h) is below the 7-9h optimal cognitive recovery zone.`,
        "Implement a 30-minute 'digital sunset' before bed: turn off blue-light devices to trigger natural melatonin release.",
        "Avoid caffeine and energy drinks after 2:00 PM to improve deep restorative sleep phases.",
      ],
    });
  }
  if (examPressure >= 6 || workload >= 7 || overwhelmed >= 7) {
    recommendations.push({
      title: "Cognitive Load Pacing & Exam Strategy",
      category: "Academic",
      priority: overwhelmed >= 8 ? "High" : "Moderate",
      icon: "book-open",
      action_steps: [
        "Utilize the 25/5 Pomodoro Technique: 25 minutes of single-task focus followed by a 5-minute cognitive reset.",
        "Apply the Eisenhower Matrix: Break assignments into 'Urgent/Important' vs non-essential tasks to prevent paralysis.",
        "Attend professor or teaching assistant office hours early rather than cramming before deadlines.",
      ],
    });
  }
  if (screen >= 8.0) {
    recommendations.push({
      title: "Digital Detox & Visual Reset",
      category: "Digital Detox",
      priority: "Moderate",
      icon: "smartphone",
      action_steps: [
        `Current non-study screen time (${screen}h) elevates neural exhaustion and eye strain.`,
        "Apply the 20-20-20 rule: Every 20 minutes of screen work, look at an object 20 feet away for 20 seconds.",
        "Set screen time limits on non-essential social media apps during active study blocks.",
      ],
    });
  }
  if (exercise <= 1) {
    recommendations.push({
      title: "Physical Movement & Stress Release",
      category: "Physical",
      priority: "Moderate",
      icon: "activity",
      action_steps: [
        "Engage in a 20-minute brisk walk across campus or light cardiovascular exercise at least 3 days a week.",
        "Physical movement lowers circulating cortisol (stress hormone) and promotes neuroplasticity for learning.",
        "Incorporate simple 5-minute desk stretching sessions between long study blocks.",
      ],
    });
  }
  if (social <= 4) {
    recommendations.push({
      title: "Peer Support & Social Buffering",
      category: "Social",
      priority: "Moderate",
      icon: "users",
      action_steps: [
        "Join a campus study group or peer mentorship circle to share course workload perspectives.",
        "Schedule one intentional offline social lunch or coffee with a friend or family member this week.",
        "Remember that academic stress is shared; talking openly reduces isolation and cognitive burden.",
      ],
    });
  }
  if (riskLevel === "Low" && recommendations.length === 0) {
    recommendations.push({
      title: "Resilience & Wellness Maintenance",
      category: "General",
      priority: "General",
      icon: "smile",
      action_steps: [
        "Maintain your balanced routine: your current sleep, activity, and workload habits are protective.",
        "Continue weekly well-being check-ins to catch early signs of exam-cycle fatigue before it escalates.",
        "Support peers who may be navigating difficult academic periods.",
      ],
    });
  }
  return recommendations.slice(0, 4);
}

export function predictLocalBurnout(inputData) {
  const scaled = FEATURE_COLS.map((col, idx) => {
    const val = Number(inputData[col]);
    if (Number.isNaN(val)) throw new Error(`Missing required feature: ${col}`);
    return (val - SCALER_MEAN[idx]) / SCALER_SCALE[idx];
  });

  const logits = LR_COEF.map((weights, clsIdx) =>
    weights.reduce((acc, w, fIdx) => acc + w * scaled[fIdx], LR_INTERCEPT[clsIdx])
  );
  const probs = softmax(logits);
  let bestIdx = 0;
  for (let i = 1; i < probs.length; i++) {
    if (probs[i] > probs[bestIdx]) bestIdx = i;
  }

  const probabilities = {
    Low: Number(probs[0].toFixed(4)),
    Moderate: Number(probs[1].toFixed(4)),
    High: Number(probs[2].toFixed(4)),
  };

  const weighted = probabilities.Low * 15 + probabilities.Moderate * 55 + probabilities.High * 95;
  const risk_score = Number(Math.min(99.0, Math.max(5.0, weighted)).toFixed(1));
  const risk_level = LABELS[bestIdx];
  const risk_color = risk_level === "High" ? "#EF4444" : risk_level === "Moderate" ? "#F59E0B" : "#10B981";
  const { drivers, protective } = extractRiskDrivers(inputData);

  return {
    risk_level,
    risk_score,
    risk_color,
    probabilities,
    primary_drivers: drivers,
    protective_factors: protective,
    model_used: "Logistic Regression",
    recommendations: generateRecommendations(risk_level, inputData),
    submission_feedback: evaluateSubmissionFactors(risk_level, inputData),
  };
}
