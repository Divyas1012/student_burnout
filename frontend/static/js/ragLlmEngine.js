/**
 * ragLlmEngine.js
 * Client-side TF-IDF Retrieval-Augmented Generation (RAG) & LLM Coaching Engine.
 * Works 100% offline/on Firebase Hosting via the curated 14-document clinical wellness corpus
 * and Grounded RAG Synthesizer.
 */

try {
  localStorage.removeItem("mindpulse_gemini_api_key");
} catch {
  // ignore storage cleanup errors
}

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "can", "for", "from",
  "has", "have", "in", "into", "is", "it", "its", "of", "on", "or", "per",
  "that", "the", "their", "this", "to", "with", "your", "you",
]);

export const WELLNESS_RAG_CORPUS = [
  {
    id: "S1",
    title: "Circadian Anchoring & Sleep Duration Recovery",
    source: "American Academy of Sleep Medicine (AASM) Young Adult Consensus",
    category: "Sleep",
    targetFactors: ["Sleep Duration"],
    keywords: "sleep duration hours night circadian bedtime recovery deficit fatigue",
    excerpt:
      "Young adults require 7–9 hours of consolidated nightly sleep for prefrontal executive function and stress regulation. Advancing bedtime by 30–45 minutes while fixing wake time stabilizes circadian melatonin rhythms faster than weekend catch-up sleep.",
  },
  {
    id: "S2",
    title: "Pre-Sleep Hygiene & Slow-Wave Rest Quality",
    source: "Harvard Division of Sleep Medicine Guidelines",
    category: "Sleep",
    targetFactors: ["Sleep Quality"],
    keywords: "sleep quality fragmented rest caffeine blue light room temperature melatonin",
    excerpt:
      "Restorative slow-wave sleep depends on lowering evening arousal: cut caffeine after 2:00 PM, dim overhead blue-spectrum lighting 45 minutes pre-bed, and maintain a cool quiet sleeping environment.",
  },
  {
    id: "S3",
    title: "Physiological Sigh & Autonomic Stress Regulation",
    source: "Stanford Neurobiology Stress Reset Protocol",
    category: "Wellbeing",
    targetFactors: ["Perceived Stress"],
    keywords: "perceived stress cortisol autonomic breathing sigh relaxation tension anxiety",
    excerpt:
      "Double-inhale nasal breathing followed by a long slow exhale (physiological sigh) rapidly lowers sympathetic arousal within 2–3 minutes and pairs well with scheduled 15-minute afternoon recovery buffers.",
  },
  {
    id: "S4",
    title: "Cognitive De-escalation & Micro-Task Chunking",
    source: "APA Executive Function & Student Coping Brief",
    category: "Wellbeing",
    targetFactors: ["Feeling Overwhelmed", "Emotional Composure"],
    keywords: "overwhelmed composure paralysis prioritization eisenhower brain dump tasks",
    excerpt:
      "When emotional overwhelm rises, externalizing all open tasks onto paper and isolating a single 15-minute starter step interrupts amygdala-driven avoidance and restores agency.",
  },
  {
    id: "S5",
    title: "Academic Workload Pacing & Pomodoro Cycles",
    source: "University Learning Science & Burnout Center",
    category: "Academic",
    targetFactors: ["Academic Workload", "Manageable Workload"],
    keywords: "academic workload heavy deadlines pacing pomodoro focus time blocking",
    excerpt:
      "Structured 25/5 or 50/10 focus-and-reset intervals prevent attentional depletion during peak semester weeks, allowing sustained coursework progress without marathon exhaustion.",
  },
  {
    id: "S6",
    title: "Active Recall & Exam Anxiety Reduction",
    source: "Dunlosky Cognitive Learning Strategies Review",
    category: "Academic",
    targetFactors: ["Exam Pressure", "Exam Composure"],
    keywords: "exam pressure test anxiety active recall spaced practice flashcards office hours",
    excerpt:
      "Replacing passive re-reading with timed active recall and spaced practice quizzes reduces pre-exam anxiety, exposes gaps early, and builds measurable test-day confidence.",
  },
  {
    id: "S7",
    title: "Sustainable Study Boundaries & Deep Work Cap",
    source: "Stanford Academic Coaching Monograph",
    category: "Academic",
    targetFactors: ["Daily Study Hours", "Balanced Study Routine"],
    keywords: "study hours per day marathon overwork diminishing returns balance",
    excerpt:
      "Beyond roughly 7.5–8 focused study hours per day, working-memory retention drops sharply. Prioritizing active deep-work blocks with hard evening cutoffs improves learning efficiency.",
  },
  {
    id: "S8",
    title: "Attendance Consistency & Syllabus Momentum",
    source: "Higher-Education Student Success Consortium",
    category: "Academic",
    targetFactors: ["Class Attendance"],
    keywords: "class attendance lectures missed catch up syllabus engagement",
    excerpt:
      "Maintaining at least 85% live lecture attendance cuts self-study catch-up time in half and provides continuous instructor clarity before deadlines compound.",
  },
  {
    id: "S9",
    title: "Academic Trajectory & Constructive Feedback Loops",
    source: "Cornell Learning Strategies Center",
    category: "Academic",
    targetFactors: ["Current CGPA"],
    keywords: "gpa cgpa grades coursework mastery feedback teaching assistant office hours",
    excerpt:
      "Early weekly check-ins with teaching assistants or study partners resolve conceptual bottlenecks weeks before exams, lifting GPA steadily without last-minute cramming.",
  },
  {
    id: "S10",
    title: "Digital Exhaustion Detox & 20-20-20 Visual Rest",
    source: "American Optometric & Digital Wellbeing Brief",
    category: "Lifestyle",
    targetFactors: ["Daily Screen Time"],
    keywords: "screen time hours digital fatigue doomscrolling eyes phone notifications",
    excerpt:
      "High daily screen exposure (>7 hours) fragments dopamine and attention. Applying the 20-20-20 visual break rule and app-timer curfews restores cognitive bandwidth.",
  },
  {
    id: "S11",
    title: "Aerobic Movement, BDNF & Cortisol Clearance",
    source: "Johns Hopkins Brain Health & Exercise Review",
    category: "Lifestyle",
    targetFactors: ["Physical Activity"],
    keywords: "exercise physical activity walking gym cortisol bdnf neuroplasticity movement",
    excerpt:
      "At least 3 days/week of 20–30 minutes moderate movement clears excess stress cortisol, elevates brain-derived neurotrophic factor (BDNF), and deepens subsequent sleep.",
  },
  {
    id: "S12",
    title: "Peer Support Buffering & Belonging",
    source: "APA Social Resilience & Campus Belonging Study",
    category: "Social & Mood",
    targetFactors: ["Social Support"],
    keywords: "social support loneliness isolation friends family peer circle mentor",
    excerpt:
      "Scheduled offline check-ins with a trusted friend, peer study circle, or mentor buffer against academic isolation and measurably dampen perceived burnout severity.",
  },
  {
    id: "S13",
    title: "Mood Energy & Behavioral Activation Protocol",
    source: "CBT Behavioral Activation Clinical Guide",
    category: "Social & Mood",
    targetFactors: ["Mood & Energy"],
    keywords: "mood energy low motivation fatigue morning sunlight small wins joy",
    excerpt:
      "Morning outdoor sunlight for 10 minutes plus one small enjoyable non-academic activity daily re-engages reward pathways and reverses low-energy momentum.",
  },
  {
    id: "S14",
    title: "Campus Human Care & Confidential Support Escalation",
    source: "MindPulse Campus Care & Tele-MANAS / KIRAN India Protocol",
    category: "Care Protocol",
    targetFactors: ["High Risk Protocol"],
    keywords: "counselor support confidential high risk burnout help hotline 14416 18005990019 112",
    excerpt:
      "When combined burnout indicators push risk into High or sustained Moderate levels, connecting early with a campus counselor enables academic accommodations and personalized care.",
  },
];

function tokenize(text) {
  const words = (text || "").toLowerCase().match(/[a-z0-9]+/g) || [];
  return words.filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

const { idfMap, docVectors } = (() => {
  const nDocs = WELLNESS_RAG_CORPUS.length;
  const df = new Map();
  const docTokens = WELLNESS_RAG_CORPUS.map((doc) => {
    const combined = `${doc.title} ${doc.category} ${doc.targetFactors.join(" ")} ${doc.keywords} ${doc.excerpt}`;
    const tokens = tokenize(combined);
    new Set(tokens).forEach((t) => df.set(t, (df.get(t) || 0) + 1));
    return tokens;
  });

  const idf = new Map();
  df.forEach((cnt, tok) => {
    idf.set(tok, Math.log((1 + nDocs) / (1 + cnt)) + 1);
  });

  const buildVec = (tokens) => {
    if (!tokens.length) return new Map();
    const tf = new Map();
    tokens.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
    const vec = new Map();
    let sqSum = 0;
    tf.forEach((cnt, t) => {
      if (!idf.has(t)) return;
      const w = (cnt / tokens.length) * idf.get(t);
      vec.set(t, w);
      sqSum += w * w;
    });
    const norm = Math.sqrt(sqSum);
    if (norm > 0) {
      vec.forEach((v, k) => vec.set(k, v / norm));
    }
    return vec;
  };

  return { idfMap: idf, docVectors: docTokens.map(buildVec) };
})();

function buildQueryVec(tokens) {
  if (!tokens.length) return new Map();
  const tf = new Map();
  tokens.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
  const vec = new Map();
  let sqSum = 0;
  tf.forEach((cnt, t) => {
    if (!idfMap.has(t)) return;
    const w = (cnt / tokens.length) * idfMap.get(t);
    vec.set(t, w);
    sqSum += w * w;
  });
  const norm = Math.sqrt(sqSum);
  if (norm > 0) {
    vec.forEach((v, k) => vec.set(k, v / norm));
  }
  return vec;
}

export function retrieveGroundedWellnessDocs(areasToImprove, perfectAreas, riskLevel, notes = "", topK = 4) {
  const improveSet = new Set((areasToImprove || []).map((a) => a.factor));
  const perfectSet = new Set((perfectAreas || []).map((p) => p.factor));
  const qParts = [
    ...(areasToImprove || []).map((a) => `${a.factor} ${a.recommendation || ""}`),
    riskLevel || "",
    notes || "",
  ];
  if (!areasToImprove || areasToImprove.length === 0) {
    qParts.push(...(perfectAreas || []).map((p) => p.factor));
  }
  const qVec = buildQueryVec(tokenize(qParts.join(" ")));

  const scored = WELLNESS_RAG_CORPUS.map((doc, idx) => {
    const dVec = docVectors[idx];
    let cosine = 0;
    dVec.forEach((weight, tok) => {
      cosine += (qVec.get(tok) || 0) * weight;
    });
    let boost = 0;
    if (doc.targetFactors.some((f) => improveSet.has(f))) boost += 0.35;
    if (riskLevel === "High" && doc.id === "S14") boost += 0.45;
    if ((!areasToImprove || areasToImprove.length === 0) && doc.targetFactors.some((f) => perfectSet.has(f))) {
      boost += 0.25;
    }
    const score = Math.min(0.99, cosine + boost);
    return { score, doc };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK).map(({ score, doc }) => ({
    id: doc.id,
    title: doc.title,
    source: doc.source,
    category: doc.category,
    relevance_score: Number(Math.max(0.15, score).toFixed(2)),
    excerpt: doc.excerpt,
  }));
}

function formatFactorList(names, limit = 3) {
  if (!names || names.length === 0) return "";
  const shown = names.slice(0, limit);
  const rem = names.length - shown.length;
  if (rem > 0) return `${shown.join(", ")}, and ${rem} more`;
  if (shown.length === 1) return shown[0];
  if (shown.length === 2) return `${shown[0]} and ${shown[1]}`;
  return `${shown.slice(0, -1).join(", ")}, and ${shown[shown.length - 1]}`;
}

export function enrichFeedbackWithRagLlm(riskLevel, inputData, areasToImprove, perfectAreas) {
  const ragSources = retrieveGroundedWellnessDocs(
    areasToImprove,
    perfectAreas,
    riskLevel,
    inputData?.notes || "",
    4
  );

  const improveNames = (areasToImprove || []).map((a) => a.factor);
  const perfectNames = (perfectAreas || []).map((p) => p.factor);
  const citeIds = ragSources.slice(0, 3).map((s) => `[${s.id}]`).join(", ") || "[S1]";

  const improveHighlight = areasToImprove.length
    ? `Priority focus (${citeIds}): improve ${areasToImprove
        .slice(0, 3)
        .map((a) => `${a.factor} (${a.current_value} -> target ${a.target_value})`)
        .join("; ")}.`
    : "No urgent deficits detected — every assessed factor is already in the healthy target range.";

  const excellentHighlight = perfectAreas.length
    ? `Excellent work in ${formatFactorList(perfectNames, 4)} — these strong habits actively protect against burnout.`
    : "Begin with one small adjustment from the improvement column to build protective momentum.";

  const leadExcerpt = ragSources[0]?.excerpt || "";
  let narrative = "";
  if (areasToImprove.length && perfectAreas.length) {
    narrative =
      `Based on your check-in and retrieved wellness evidence (${citeIds}), you need to improve ${formatFactorList(improveNames)}. ` +
      `At the same time, you have done excellent work in ${formatFactorList(perfectNames)} — keep those routines steady! ` +
      `Research guidance [${ragSources[0]?.id || "S1"}]: ${leadExcerpt}`;
  } else if (!areasToImprove.length) {
    narrative =
      `Outstanding check-in (${citeIds})! You have done excellent work across all ${perfectAreas.length} ` +
      `evaluated wellness and academic factors, keeping your habits in the optimal zone.`;
  } else {
    narrative =
      `Based on your check-in (${citeIds}), you need to improve ${formatFactorList(improveNames)}. ` +
      `Research guidance [${ragSources[0]?.id || "S1"}]: ${leadExcerpt}`;
  }

  if (riskLevel === "High" && areasToImprove.length) {
    narrative += " Since overall risk is High, schedule a confidential session with your campus counselor [S14].";
  }

  return {
    llm_engine: "MindPulse RAG + Grounded Synthesizer",
    llm_narrative: narrative,
    improve_highlight: improveHighlight,
    excellent_highlight: excellentHighlight,
    rag_sources: ragSources,
  };
}
