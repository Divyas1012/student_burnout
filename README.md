# MindPulse AI: Student Burnout & Mental Health Risk Prediction System

> **Proactive Early-Warning Screening & Clinical Decision-Support Framework for Higher Education**

[![Python 3.11+](https://img.shields.io/badge/Python-3.11+-blue.svg)](https://www.python.org/downloads/)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688.svg)](https://fastapi.tiangolo.com/)
[![Scikit-Learn](https://img.shields.io/badge/ML-Scikit--Learn-orange.svg)](https://scikit-learn.org/)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

---

## Project Overview

**MindPulse AI** is an AI-powered early-warning risk screening system that predicts student burnout and mental health risk from 13 multi-dimensional academic, lifestyle, and psychological indicators. It classifies risk into three actionable tiers:

- **Low Risk**: Balanced lifestyle and stress indicators.
- **Moderate Risk**: Early warning signs detected; personalized self-care routines recommended.
- **High Risk**: Significant burnout trajectory; automated counselor alert escalation for confidential human outreach.

The system operates strictly as an **educational risk-screening and decision-support tool** with human-in-the-loop oversight and non-diagnostic safeguards.

---

## Key Features

1. **Multi-Dimensional Screening (13 Features)**:
   - **Academic**: CGPA, daily study hours, perceived workload, upcoming exam pressure, lecture attendance.
   - **Lifestyle**: Sleep duration, sleep quality, screen time, exercise frequency, social support.
   - **Psychological**: Daytime mood & energy, perceived stress, feeling overwhelmed.
2. **Explainable ML Pipeline**:
   - Benchmarks **Logistic Regression (Champion)**, **Support Vector Machine (RBF)**, **Random Forest**, and optional **XGBoost** with 5-Fold Stratified Cross-Validation.
   - Surfaces primary risk drivers, protective buffers, and tailored action recommendations.
3. **Role-Protected Dual Dashboards**:
   - **Student Portal**: Burnout risk overview, historical assessment trends, 6-dimension lifestyle balance radar, assessment history log, 60s Daily Pulse, 10-Factor AI Simulator, Academic Pressure Spikes planner (Google Calendar & `.ICS` export), and Profile/Password management.
   - **Counselor / Admin Portal**: Cohort KPIs, risk proportion & department breakdown charts, early-warning alert triage queue, intervention case notes, student directory search/filtering, student drill-down, and CSV/print audit reports.
4. **Security & Privacy Controls**:
   - Salted PBKDF2-HMAC-SHA256 password hashing (200,000 iterations) with automatic legacy hash upgrade.
   - Signed HMAC-SHA256 bearer token authentication with expiration and role-based access control (`student` vs `counselor`).
   - Environment-configured CORS and SQLite foreign-key enforcement.
5. **Responsive Progressive Web App (PWA)**:
   - Installable desktop/mobile PWA with service worker caching and offline crisis helpline fallback.

---

## Quick Start

### 1. Install Dependencies

```bash
python -m pip install -r requirements.txt
```

### 2. Optional Environment Configuration

Copy `.env.example` to `.env` and customize if deploying beyond localhost:

```bash
cp .env.example .env
```

### 3. Run the Application

```bash
python run.py
```

By default, the server starts at:
- **Web UI**: `http://127.0.0.1:8080`
- **Swagger API Docs**: `http://127.0.0.1:8080/docs`
- **Health Check**: `http://127.0.0.1:8080/health`

*(Override `HOST` and `PORT` via environment variables or `.env` as needed.)*

### 4. Run Automated Tests

```bash
python -m unittest discover -v tests
```

---

## Project Directory Structure

```text
student_burnout-main/
├── backend/
│   ├── __init__.py
│   └── app/
│       ├── api/                     # FastAPI HTTP routers (RBAC protected)
│       │   ├── analytics.py         # Counselor cohort analytics
│       │   ├── auth.py              # Registration, login, profile & password endpoints
│       │   ├── counselor.py         # Alert triage, case notes & student roster
│       │   ├── predict.py           # Real-time ML risk evaluation & benchmark info
│       │   └── surveys.py           # Student check-ins, history & latest assessment
│       ├── core/
│       │   ├── config.py            # Environment-based configuration
│       │   ├── logging_config.py    # Structured logging setup
│       │   ├── passwords.py         # PBKDF2-HMAC-SHA256 password hashing
│       │   └── security.py          # Bearer token creation/validation & RBAC guards
│       ├── db/
│       │   └── migrations.py        # Safe, non-destructive index & schema checks
│       ├── services/
│       │   ├── auth_service.py      # Auth & user profile business logic
│       │   ├── counselor_service.py # Cohort analytics & alert triage service
│       │   ├── prediction_service.py# ML prediction & benchmark service
│       │   └── survey_service.py    # Survey persistence & alert escalation service
│       ├── database.py              # SQLAlchemy engine & transaction helper
│       ├── main.py                  # FastAPI entrypoint, CORS, exception handlers
│       ├── models.py                # SQLAlchemy ORM models
│       ├── recommendations.py       # Contextual intervention generator
│       ├── schemas.py               # Pydantic v2 validation schemas
│       └── seed_data.py             # Initial demo cohort seeder (empty DB only)
├── frontend/
│   └── static/
│       ├── css/
│       │   ├── tokens.css           # Centralized design system tokens
│       │   ├── components.css       # Reusable cards, buttons, tables, badges, modals
│       │   └── styles.css           # Layout, sliders, responsive & print styles
│       ├── icons/                   # App & PWA icons
│       ├── js/
│       │   ├── api.js               # Authenticated REST client
│       │   ├── app.js               # Application bootstrapper
│       │   ├── auth.js              # Landing auth, registration & session hydration
│       │   ├── charts.js            # Chart.js visualizations & empty states
│       │   ├── counselorDashboard.js# Counselor surveillance, triage & CSV export
│       │   ├── modals.js            # Assessment, drilldown, benchmark & crisis modals
│       │   ├── navigation.js        # Multi-page SPA router & mobile bottom nav
│       │   ├── pwa.js               # Service worker & install prompt lifecycle
│       │   ├── state.js             # Centralized state & token storage
│       │   ├── studentDashboard.js  # Student dashboard, history, pulse, survey, profile
│       │   └── ui.js                # Escaping, toasts, date formatters, chart empty states
│       ├── index.html               # Single-page application shell
│       ├── manifest.json            # PWA manifest
│       ├── offline.html             # Offline fallback with 24/7 crisis hotlines
│       └── sw.js                    # Service worker
├── ml/
│   ├── data/                        # Generated synthetic dataset CSV
│   ├── saved_models/                # Trained .joblib model & metrics JSON
│   ├── dataset_generator.py         # Psychometrically grounded synthetic generator
│   ├── predictor.py                 # Inference & XAI risk driver attribution
│   └── train_models.py              # Model training & 5-fold CV benchmark
├── tests/
│   ├── test_api_endpoints.py        # Auth, RBAC, API, validation & asset tests
│   └── test_pipeline.py             # ML pipeline & DB integrity tests
├── .env.example
├── Dockerfile
├── requirements.txt
└── run.py                           # Single-command launcher
```

---

## Ethical & Non-Diagnostic Notice

MindPulse AI is designed exclusively as an educational risk-screening and early-warning support tool. It does not provide medical or psychiatric diagnoses.
