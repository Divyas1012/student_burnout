"""
core/live_events.py
Thread-safe live monitoring event version tracker and recent activity log
so counselor dashboards automatically detect registrations, survey updates,
and status changes via authenticated polling.
"""

from collections import deque
from datetime import datetime, timezone
import threading
from typing import Any, Deque, Dict, List


class LiveEventHub:
    def __init__(self, max_events: int = 25):
        self._lock = threading.Lock()
        self._version: int = 1
        self._events: Deque[Dict[str, Any]] = deque(maxlen=max_events)

    def publish(self, event_type: str, summary: str, student_id: int = None) -> int:
        with self._lock:
            self._version += 1
            self._events.appendleft(
                {
                    "version": self._version,
                    "event_type": event_type,
                    "summary": summary,
                    "student_id": student_id,
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                }
            )
            return self._version

    def snapshot(self) -> Dict[str, Any]:
        with self._lock:
            recent: List[Dict[str, Any]] = list(self._events)[:10]
            return {
                "version": self._version,
                "latest_event": recent[0] if recent else None,
                "recent_events": recent,
            }


live_hub = LiveEventHub()
