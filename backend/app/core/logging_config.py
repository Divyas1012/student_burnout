"""
core/logging_config.py
Structured application logging configuration.
"""

import logging
import sys
from .config import settings


def configure_logging() -> logging.Logger:
    level = getattr(logging, settings.LOG_LEVEL, logging.INFO)
    formatter = logging.Formatter(
        fmt="%(asctime)s | %(levelname)-8s | %(name)s | %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )

    root_logger = logging.getLogger()
    root_logger.setLevel(level)

    if not root_logger.handlers:
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(formatter)
        root_logger.addHandler(handler)
    else:
        for handler in root_logger.handlers:
            handler.setFormatter(formatter)

    return logging.getLogger("mindpulse")


logger = configure_logging()
