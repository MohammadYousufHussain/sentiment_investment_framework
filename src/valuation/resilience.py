"""Small retry helper shared by the flaky-network valuation fetchers."""
from __future__ import annotations

import logging
import time

logger = logging.getLogger(__name__)


def retry(fn, *, tries: int = 3, base_delay: float = 1.0, label: str = "call", exceptions=(Exception,)):
    """Call fn() up to `tries` times with exponential backoff; re-raise the last error."""
    last = None
    for attempt in range(1, tries + 1):
        try:
            return fn()
        except exceptions as exc:  # noqa: PERF203
            last = exc
            logger.warning("%s failed (attempt %d/%d): %s", label, attempt, tries, exc)
            if attempt < tries:
                time.sleep(base_delay * (2 ** (attempt - 1)))
    raise last
