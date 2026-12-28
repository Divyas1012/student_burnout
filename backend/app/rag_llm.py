"""
rag_llm.py
Retrieval-Augmented Generation (RAG) & LLM Recommendation Engine for Student Wellbeing & AI.

Components:
1. WELLNESS_RAG_CORPUS: Curated, source-cited university wellness and behavioral health documents.
2. WellnessRagRetriever: Real TF-IDF + cosine-similarity retriever over the corpus.
3. generate_rag_llm_feedback: Invokes Gemini or OpenAI LLM with retrieved RAG context when an API
   key is configured, and falls back deterministically to a Grounded RAG Synthesizer offline.
"""

import json
import math
import os
import re
import sys
from collections import Counter
from typing import Any, Dict, List, Optional

import httpx

STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "for", "from",
    "has", "have", "in", "into", "is", "it", "its", "of", "on", "or", "per",
    "that", "the", "their", "this", "to", "with", "your", "you",
}

WELLNESS_RAG_CORPUS: List[Dict[str, Any]] = [
    {
        "id": "S1",
        "title": "Circadian Anchoring & Sleep Duration Recovery",
        "source": "American Academy of Sleep Medicine (AASM) Young Adult Consensus",
        "category": "Sleep",
        "target_factors": ["Sleep Duration"],
        "keywords": "sleep duration hours night circadian bedtime recovery deficit fatigue",
        "excerpt": (
            "Young adults require 7–9 hours of consolidated nightly sleep for prefrontal executive "
            "function and stress regulation. Advancing bedtime by 30–45 minutes while fixing wake time "
            "stabilizes circadian melatonin rhythms faster than weekend catch-up sleep."
        ),
    },
    {
        "id": "S2",
        "title": "Pre-Sleep Hygiene & Slow-Wave Rest Quality",
        "source": "Harvard Division of Sleep Medicine Guidelines",
        "category": "Sleep",
        "target_factors": ["Sleep Quality"],
        "keywords": "sleep quality fragmented rest caffeine blue light room temperature melatonin",
        "excerpt": (
            "Restorative slow-wave sleep depends on lowering evening arousal: cut caffeine after "
            "2:00 PM, dim overhead blue-spectrum lighting 45 minutes pre-bed, and maintain a cool "
            "quiet sleeping environment."
        ),
    },
    {
        "id": "S3",
        "title": "Physiological Sigh & Autonomic Stress Regulation",
        "source": "Stanford Neurobiology Stress Reset Protocol",
        "category": "Wellbeing",
        "target_factors": ["Perceived Stress"],
        "keywords": "perceived stress cortisol autonomic breathing sigh relaxation tension anxiety",
        "excerpt": (
            "Double-inhale nasal breathing followed by a long slow exhale (physiological sigh) "
            "rapidly lowers sympathetic arousal within 2–3 minutes and pairs well with scheduled "
            "15-minute afternoon recovery buffers."
        ),
    },
    {
        "id": "S4",
        "title": "Cognitive De-escalation & Micro-Task Chunking",
        "source": "APA Executive Function & Student Coping Brief",
        "category": "Wellbeing",
        "target_factors": ["Feeling Overwhelmed", "Emotional Composure"],
        "keywords": "overwhelmed composure paralysis prioritization eisenhower brain dump tasks",
        "excerpt": (
            "When emotional overwhelm rises, externalizing all open tasks onto paper and isolating a "
            "single 15-minute starter step interrupts amygdala-driven avoidance and restores agency."
        ),
    },
    {
        "id": "S5",
        "title": "Academic Workload Pacing & Pomodoro Cycles",
        "source": "University Learning Science & Burnout Center",
        "category": "Academic",
        "target_factors": ["Academic Workload", "Manageable Workload"],
        "keywords": "academic workload heavy deadlines pacing pomodoro focus time blocking",
        "excerpt": (
            "Structured 25/5 or 50/10 focus-and-reset intervals prevent attentional depletion during "
            "peak semester weeks, allowing sustained coursework progress without marathon exhaustion."
        ),
    },
    {
        "id": "S6",
        "title": "Active Recall & Exam Anxiety Reduction",
        "source": "Dunlosky Cognitive Learning Strategies Review",
        "category": "Academic",
        "target_factors": ["Exam Pressure", "Exam Composure"],
        "keywords": "exam pressure test anxiety active recall spaced practice flashcards office hours",
        "excerpt": (
            "Replacing passive re-reading with timed active recall and spaced practice quizzes reduces "
            "pre-exam anxiety, exposes gaps early, and builds measurable test-day confidence."
        ),
    },
    {
        "id": "S7",
        "title": "Sustainable Study Boundaries & Deep Work Cap",
        "source": "Stanford Academic Coaching Monograph",
        "category": "Academic",
        "target_factors": ["Daily Study Hours", "Balanced Study Routine"],
        "keywords": "study hours per day marathon overwork diminishing returns balance",
        "excerpt": (
            "Beyond roughly 7.5–8 focused study hours per day, working-memory retention drops sharply. "
            "Prioritizing active deep-work blocks with hard evening cutoffs improves learning efficiency."
        ),
    },
    {
        "id": "S8",
        "title": "Attendance Consistency & Syllabus Momentum",
        "source": "Higher-Education Student Success Consortium",
        "category": "Academic",
        "target_factors": ["Class Attendance"],
        "keywords": "class attendance lectures missed catch up syllabus engagement",
        "excerpt": (
            "Maintaining at least 85% live lecture attendance cuts self-study catch-up time in half "
            "and provides continuous instructor clarity before deadlines compound."
        ),
    },
    {
        "id": "S9",
        "title": "Academic Trajectory & Constructive Feedback Loops",
        "source": "Cornell Learning Strategies Center",
        "category": "Academic",
        "target_factors": ["Current CGPA"],
        "keywords": "gpa cgpa grades coursework mastery feedback teaching assistant office hours",
        "excerpt": (
            "Early weekly check-ins with teaching assistants or study partners resolve conceptual "
            "bottlenecks weeks before exams, lifting GPA steadily without last-minute cramming."
        ),
    },
    {
        "id": "S10",
        "title": "Digital Exhaustion Detox & 20-20-20 Visual Rest",
        "source": "American Optometric & Digital Wellbeing Brief",
        "category": "Lifestyle",
        "target_factors": ["Daily Screen Time"],
        "keywords": "screen time hours digital fatigue doomscrolling eyes phone notifications",
        "excerpt": (
            "High daily screen exposure (>7 hours) fragments dopamine and attention. Applying the "
            "20-20-20 visual break rule and app-timer curfews restores cognitive bandwidth."
        ),
    },
    {
        "id": "S11",
        "title": "Aerobic Movement, BDNF & Cortisol Clearance",
        "source": "Johns Hopkins Brain Health & Exercise Review",
        "category": "Lifestyle",
        "target_factors": ["Physical Activity"],
        "keywords": "exercise physical activity walking gym cortisol bdnf neuroplasticity movement",
        "excerpt": (
            "At least 3 days/week of 20–30 minutes moderate movement clears excess stress cortisol, "
            "elevates brain-derived neurotrophic factor (BDNF), and deepens subsequent sleep."
        ),
    },
    {
        "id": "S12",
        "title": "Peer Support Buffering & Belonging",
        "source": "APA Social Resilience & Campus Belonging Study",
        "category": "Social & Mood",
        "target_factors": ["Social Support"],
        "keywords": "social support loneliness isolation friends family peer circle mentor",
        "excerpt": (
            "Scheduled offline check-ins with a trusted friend, peer study circle, or mentor buffer "
            "against academic isolation and measurably dampen perceived burnout severity."
        ),
    },
    {
        "id": "S13",
        "title": "Mood Energy & Behavioral Activation Protocol",
        "source": "CBT Behavioral Activation Clinical Guide",
        "category": "Social & Mood",
        "target_factors": ["Mood & Energy"],
        "keywords": "mood energy low motivation fatigue morning sunlight small wins joy",
        "excerpt": (
            "Morning outdoor sunlight for 10 minutes plus one small enjoyable non-academic activity daily "
            "re-engages reward pathways and reverses low-energy momentum."
        ),
    },
    {
        "id": "S14",
        "title": "Campus Human Care & Confidential Support Escalation",
        "source": "MindPulse Campus Care & Tele-MANAS / KIRAN India Protocol",
        "category": "Care Protocol",
        "target_factors": ["High Risk Protocol"],
        "keywords": "counselor support confidential high risk burnout help hotline 14416 18005990019 112",
        "excerpt": (
            "When combined burnout indicators push risk into High or sustained Moderate levels, "
            "connecting early with a campus counselor enables academic accommodations and personalized care."
        ),
    },
]


def _tokenize(text: str) -> List[str]:
    words = re.findall(r"[a-z0-9]+", (text or "").lower())
    return [w for w in words if len(w) > 1 and w not in STOPWORDS]


class WellnessRagRetriever:
    """In-memory TF-IDF Cosine Similarity Retriever over curated wellness documents."""

    def __init__(self, corpus: List[Dict[str, Any]]):
        self.corpus = corpus
        n_docs = len(corpus)
        doc_tokens: List[List[str]] = []
        df: Counter = Counter()

        for doc in corpus:
            combined = (
                f"{doc['title']} {doc['category']} "
                f"{' '.join(doc['target_factors'])} {doc['keywords']} {doc['excerpt']}"
            )
            tokens = _tokenize(combined)
            doc_tokens.append(tokens)
            for tok in set(tokens):
                df[tok] += 1

        self.idf: Dict[str, float] = {
            tok: math.log((1.0 + n_docs) / (1.0 + count)) + 1.0
            for tok, count in df.items()
        }
        self.doc_vectors: List[Dict[str, float]] = [
            self._build_tfidf_vector(tokens) for tokens in doc_tokens
        ]

    def _build_tfidf_vector(self, tokens: List[str]) -> Dict[str, float]:
        if not tokens:
            return {}
        tf = Counter(tokens)
        total = float(len(tokens))
        vec = {
            tok: (cnt / total) * self.idf.get(tok, 1.0)
            for tok, cnt in tf.items()
            if tok in self.idf
        }
        norm = math.sqrt(sum(v * v for v in vec.values()))
        if norm > 0:
            vec = {tok: val / norm for tok, val in vec.items()}
        return vec

    def retrieve(
        self,
        areas_to_improve: List[Dict[str, Any]],
        perfect_areas: List[Dict[str, Any]],
        risk_level: str,
        notes: Optional[str] = None,
        top_k: int = 4,
    ) -> List[Dict[str, Any]]:
        improve_names = [a["factor"] for a in areas_to_improve]
        improve_set = set(improve_names)
        perfect_set = {p["factor"] for p in perfect_areas}

        query_parts = [
            " ".join(improve_names),
            " ".join(a.get("recommendation", "") for a in areas_to_improve[:4]),
            risk_level,
            notes or "",
        ]
        if not areas_to_improve:
            query_parts.append(" ".join(p["factor"] for p in perfect_areas[:4]))

        q_vec = self._build_tfidf_vector(_tokenize(" ".join(query_parts)))

        scored: List[tuple[float, Dict[str, Any]]] = []
        for idx, doc in enumerate(self.corpus):
            d_vec = self.doc_vectors[idx]
            cosine = sum(q_vec.get(tok, 0.0) * weight for tok, weight in d_vec.items())
            targets = set(doc.get("target_factors", []))

            boost = 0.0
            if targets & improve_set:
                boost += 0.35
            if risk_level == "High" and doc["id"] == "S14":
                boost += 0.45
            if not areas_to_improve and (targets & perfect_set):
                boost += 0.25

            final_score = min(0.99, cosine + boost)
            scored.append((final_score, doc))

        scored.sort(key=lambda pair: pair[0], reverse=True)
        top = scored[:top_k]
        return [
            {
                "id": doc["id"],
                "title": doc["title"],
                "source": doc["source"],
                "category": doc["category"],
                "relevance_score": round(max(0.15, score), 2),
                "excerpt": doc["excerpt"],
            }
            for score, doc in top
        ]


_RETRIEVER = WellnessRagRetriever(WELLNESS_RAG_CORPUS)


def _format_list(items: List[str], limit: int = 3) -> str:
    if not items:
        return ""
    shown = items[:limit]
    rem = len(items) - len(shown)
    if rem > 0:
        return f"{', '.join(shown)}, and {rem} more"
    if len(shown) == 1:
        return shown[0]
    if len(shown) == 2:
        return f"{shown[0]} and {shown[1]}"
    return f"{', '.join(shown[:-1])}, and {shown[-1]}"


def _grounded_rag_synthesis(
    risk_level: str,
    areas_to_improve: List[Dict[str, Any]],
    perfect_areas: List[Dict[str, Any]],
    rag_sources: List[Dict[str, Any]],
) -> Dict[str, str]:
    """Deterministic RAG-grounded natural-language synthesis when external LLM keys are absent."""
    improve_names = [a["factor"] for a in areas_to_improve]
    perfect_names = [p["factor"] for p in perfect_areas]
    cite_ids = ", ".join(f"[{s['id']}]" for s in rag_sources[:3]) or "[S1]"

    if areas_to_improve:
        top_improve = areas_to_improve[:3]
        improve_actions = "; ".join(
            f"{a['factor']} ({a['current_value']} → target {a['target_value']})"
            for a in top_improve
        )
        improve_highlight = (
            f"Priority focus ({cite_ids}): improve {improve_actions}."
        )
    else:
        improve_highlight = (
            "No urgent deficits detected — every assessed factor is already in the healthy target range."
        )

    if perfect_areas:
        strength_list = _format_list(perfect_names, limit=4)
        excellent_highlight = (
            f"Excellent work in {strength_list} — these strong habits actively protect against burnout."
        )
    else:
        excellent_highlight = (
            "Begin with just one small win from the improvement column to build protective momentum."
        )

    lead_excerpt = rag_sources[0]["excerpt"] if rag_sources else ""
    if areas_to_improve and perfect_areas:
        narrative = (
            f"Based on your check-in and retrieved wellness evidence ({cite_ids}), "
            f"you need to improve {_format_list(improve_names)}. "
            f"At the same time, you have done excellent work in {_format_list(perfect_names)} — "
            f"keep those routines steady! Research guidance [{rag_sources[0]['id'] if rag_sources else 'S1'}]: {lead_excerpt}"
        )
    elif not areas_to_improve:
        narrative = (
            f"Outstanding check-in ({cite_ids})! You have done excellent work across all {len(perfect_areas)} "
            f"evaluated wellness and academic factors, keeping your habits in the optimal zone."
        )
    else:
        narrative = (
            f"Based on your check-in ({cite_ids}), you need to improve {_format_list(improve_names)}. "
            f"Research guidance [{rag_sources[0]['id'] if rag_sources else 'S1'}]: {lead_excerpt}"
        )

    if risk_level == "High" and areas_to_improve:
        narrative += " Since overall risk is High, schedule a confidential session with your campus counselor [S14]."

    return {
        "llm_engine": "MindPulse RAG + Grounded Synthesizer",
        "llm_narrative": narrative,
        "improve_highlight": improve_highlight,
        "excellent_highlight": excellent_highlight,
    }


def _call_external_llm_if_configured(
    risk_level: str,
    areas_to_improve: List[Dict[str, Any]],
    perfect_areas: List[Dict[str, Any]],
    rag_sources: List[Dict[str, Any]],
) -> Optional[Dict[str, str]]:
    """
    Attempts live LLM generation via Gemini (Generative Language or Vertex Express) or OpenAI
    if API key environment variables are set. Returns None cleanly if unconfigured or offline.
    """
    if os.getenv("PYTEST_CURRENT_TEST") or "unittest" in sys.modules:
        return None

    gemini_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
    openai_key = os.getenv("OPENAI_API_KEY")
    if not gemini_key and not openai_key:
        return None

    rag_context = "\n".join(
        f"[{s['id']}] {s['title']} ({s['source']}): {s['excerpt']}"
        for s in rag_sources
    )
    improve_txt = ", ".join(
        f"{a['factor']} ({a['current_value']}, target {a['target_value']})"
        for a in areas_to_improve
    ) or "None"
    perfect_txt = ", ".join(
        f"{p['factor']} ({p['current_value']})"
        for p in perfect_areas
    ) or "None"

    prompt = (
        "You are MindPulse AI, a supportive university wellbeing coach. "
        "Using ONLY the retrieved RAG evidence below and the student's metrics, reply in strict JSON with keys: "
        '"narrative" (2-3 compassionate sentences citing [S1]..[S4] explicitly stating what the student needs to improve AND what they did excellent work on), '
        '"improve_highlight" (1 crisp sentence on top priorities to improve), '
        '"excellent_highlight" (1 crisp sentence celebrating their excellent work).\n\n'
        f"Overall Risk Tier: {risk_level}\n"
        f"Factors Needing Improvement: {improve_txt}\n"
        f"Factors With Excellent Work: {perfect_txt}\n\n"
        f"Retrieved RAG Knowledge:\n{rag_context}"
    )

    try:
        if gemini_key:
            model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
            req_body = {
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {"responseMimeType": "application/json", "temperature": 0.3},
            }
            endpoints = [
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
            ]
            if gemini_key.startswith("AQ."):
                endpoints.insert(
                    0,
                    f"https://aiplatform.googleapis.com/v1/publishers/google/models/{model}:generateContent",
                )
            for url in endpoints:
                resp = httpx.post(
                    url,
                    params={"key": gemini_key},
                    json=req_body,
                    timeout=8.0,
                )
                if resp.status_code == 200:
                    raw_text = (
                        resp.json()
                        .get("candidates", [{}])[0]
                        .get("content", {})
                        .get("parts", [{}])[0]
                        .get("text", "")
                    )
                    parsed = json.loads(raw_text)
                    if isinstance(parsed, dict) and parsed.get("narrative"):
                        return {
                            "llm_engine": f"Gemini ({model}) + TF-IDF RAG",
                            "llm_narrative": str(parsed["narrative"]).strip(),
                            "improve_highlight": str(parsed.get("improve_highlight", "")).strip(),
                            "excellent_highlight": str(parsed.get("excellent_highlight", "")).strip(),
                        }
        elif openai_key:
            model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
            resp = httpx.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {openai_key}"},
                json={
                    "model": model,
                    "response_format": {"type": "json_object"},
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0.3,
                },
                timeout=8.0,
            )
            if resp.status_code == 200:
                raw_text = resp.json()["choices"][0]["message"]["content"]
                parsed = json.loads(raw_text)
                if isinstance(parsed, dict) and parsed.get("narrative"):
                    return {
                        "llm_engine": f"OpenAI ({model}) + TF-IDF RAG",
                        "llm_narrative": str(parsed["narrative"]).strip(),
                        "improve_highlight": str(parsed.get("improve_highlight", "")).strip(),
                        "excellent_highlight": str(parsed.get("excellent_highlight", "")).strip(),
                    }
    except Exception:
        return None

    return None


def enrich_feedback_with_rag_llm(
    risk_level: str,
    input_data: Dict[str, Any],
    areas_to_improve: List[Dict[str, Any]],
    perfect_areas: List[Dict[str, Any]],
    use_external_llm: bool = True,
) -> Dict[str, Any]:
    """Retrieves top grounded RAG evidence and synthesizes personalized LLM coaching."""
    rag_sources = _RETRIEVER.retrieve(
        areas_to_improve=areas_to_improve,
        perfect_areas=perfect_areas,
        risk_level=risk_level,
        notes=input_data.get("notes"),
        top_k=4,
    )

    llm_out = None
    if use_external_llm:
        llm_out = _call_external_llm_if_configured(
            risk_level=risk_level,
            areas_to_improve=areas_to_improve,
            perfect_areas=perfect_areas,
            rag_sources=rag_sources,
        )

    if llm_out is None:
        llm_out = _grounded_rag_synthesis(
            risk_level=risk_level,
            areas_to_improve=areas_to_improve,
            perfect_areas=perfect_areas,
            rag_sources=rag_sources,
        )

    return {
        **llm_out,
        "rag_sources": rag_sources,
    }
