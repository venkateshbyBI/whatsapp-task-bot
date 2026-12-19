"""Scheduled run (every 5 minutes via pg_cron → POST /trigger-reminders).

Claims due notifications in batches (FOR UPDATE SKIP LOCKED in Postgres, so overlapping runs never
double-send), delivers each, and stops when nothing is due or the time budget is used.
"""
from __future__ import annotations

import logging
import time
from collections import Counter

from app.config import Settings
from app.db import Repository
from app.notifier import Notifier

log = logging.getLogger("scheduler")


class Scheduler:
    def __init__(self, repo: Repository, notifier: Notifier, settings: Settings, inbound=None):
        self.repo, self.notifier, self.s = repo, notifier, settings
        self.inbound = inbound            # InboundService, used to recover unprocessed messages

    async def _recover(self) -> int:
        if self.inbound is None:
            return 0
        try:
            return await self.inbound.recover_stuck()
        except Exception:                 # recovery must never block reminders
            log.exception("Message recovery failed")
            return 0

    async def run(self) -> dict:
        started = time.monotonic()
        stats: Counter = Counter()
        recovered = await self._recover()
        while time.monotonic() - started < self.s.scheduler_time_budget_seconds:
            batch = await self.repo.claim_due(thresholds=self.s.thresholds, limit=self.s.scheduler_batch_size,
                                              lease_seconds=self.s.lease_seconds,
                                              max_attempts=self.s.max_send_attempts)
            if not batch:
                break
            for notif in batch:
                try:
                    stats[await self.notifier.deliver(notif)] += 1
                    stats[notif["kind"]] += 1
                except Exception:   # one bad row must not stop the run; its lease expires and it is retried
                    log.exception("Delivery crashed for notification %s", notif.get("id"))
                    stats["error"] += 1
            if len(batch) < self.s.scheduler_batch_size:
                break
        result = {"claimed": sum(v for k, v in stats.items() if k in
                                 ("sent", "retry", "failed", "skipped", "error")), **stats,
                  "recovered_messages": recovered, "duration_ms": int((time.monotonic() - started) * 1000)}
        log.info("Scheduler run: %s", result)
        return result
