"""Inbound pipeline: webhook payload → dedupe → identify sender → completion or task creation."""
from __future__ import annotations

import logging

from app import messages as M
from app.config import Settings
from app.db import Repository
from app.notifier import Notifier
from app.parser import (Completion, DirectMessageParser, GroupMessageParser, Inbound, InputParser,
                        StartWork, looks_like_assignment_attempt, normalize_number, parse_completion,
                        parse_start)
from app.timeutil import from_unix
from app.whatsapp import WhatsAppClient, mask

log = logging.getLogger("tasks")

LEADER_ROLES = {"team_leader", "manager", "admin"}


class InboundService:
    def __init__(self, repo: Repository, wa: WhatsAppClient, notifier: Notifier, settings: Settings):
        self.repo, self.wa, self.notifier, self.s = repo, wa, notifier, settings
        self.direct_parser: InputParser = DirectMessageParser(settings.default_country_code)
        self.group_parser: InputParser = GroupMessageParser(settings.default_country_code)

    # ================================================================ entry point
    async def handle_payload(self, payload: dict) -> None:
        if payload.get("object") != "whatsapp_business_account":
            return
        for entry in payload.get("entry", []):
            for change in entry.get("changes", []):
                if change.get("field") != "messages":
                    continue
                value = change.get("value") or {}
                to_number = (value.get("metadata") or {}).get("display_phone_number")
                for status in value.get("statuses", []):
                    await self._handle_status(status)
                for msg in value.get("messages", []):
                    try:
                        await self.handle_message(Inbound.from_webhook(msg), to_number)
                    except Exception:
                        log.exception("Unhandled error for message %s", msg.get("id"))

    async def _handle_status(self, st: dict) -> None:
        errors = st.get("errors") or []
        err = "; ".join(f"{e.get('code')} {e.get('title', '')} {(e.get('error_data') or {}).get('details', '')}"
                        .strip() for e in errors) or None
        try:
            await self.repo.apply_status(st.get("id", ""), st.get("status", ""), from_unix(st.get("timestamp")), err)
        except Exception:
            log.exception("Status update failed for %s", st.get("id"))
        if st.get("status") == "failed":
            log.error("Delivery failed to %s: %s", mask(st.get("recipient_id")), err)
            if any(e.get("code") == 131047 for e in errors) and self.s.template_mode != "never":
                await self._resend_as_template(st.get("id", ""))

    async def _resend_as_template(self, wa_message_id: str) -> None:
        """Meta refused a free-form message after accepting it (24-hour window closed): send the
        approved template once instead. Only reminders/assignments/escalations of pending tasks."""
        try:
            notif_id = await self.repo.requeue_as_template(wa_message_id)
            if notif_id:
                status = await self.notifier.send_now(notif_id)
                log.info("Resent %s as template after 131047: %s", notif_id, status)
        except Exception:
            # Left queued: the scheduler (every 5 minutes) sends it as a template.
            log.exception("Template resend failed for %s", wa_message_id)

    # ================================================================ messages
    async def handle_message(self, inbound: Inbound, to_number: str | None = None) -> None:
        inbound.from_number = normalize_number(inbound.from_number, self.s.default_country_code)
        rec = await self.repo.record_inbound(
            wa_message_id=inbound.wa_message_id, from_number=inbound.from_number, to_number=to_number,
            msg_type=inbound.msg_type, body=inbound.text, raw=inbound.raw, received_at=inbound.timestamp)
        if not rec.get("is_new"):
            log.info("Duplicate webhook for %s ignored", inbound.wa_message_id)
            return
        await self._process(rec["id"], inbound, rec.get("sender"))

    async def _process(self, msg_id: str, inbound: Inbound, sender: dict | None) -> None:
        try:
            status, task_id = await self._route(inbound, sender)
            await self.repo.mark_processed(msg_id, status, None, task_id)
        except Exception as exc:
            await self.repo.mark_processed(msg_id, "failed", f"{type(exc).__name__}: {exc}")
            raise

    async def recover_stuck(self) -> int:
        """Re-process inbound messages that were saved but never finished (restart / crash)."""
        rows = await self.repo.claim_stuck_messages(min_age_seconds=self.s.recovery_min_age_seconds,
                                                    limit=self.s.recovery_batch_size)
        directory = {e["whatsapp_number"]: e for e in await self.repo.get_directory()} if rows else {}
        done = 0
        for row in rows:
            try:
                inbound = Inbound.from_webhook(row["raw"] or {})
                inbound.from_number = normalize_number(inbound.from_number, self.s.default_country_code)
                await self._process(row["id"], inbound, directory.get(inbound.from_number))
                done += 1
            except Exception:
                log.exception("Recovery failed for message %s", row.get("id"))
        if rows:
            log.info("Recovered %d of %d stuck inbound messages", done, len(rows))
        return done

    async def _route(self, inbound: Inbound, sender: dict | None) -> tuple[str, str | None]:
        if not sender or not sender.get("is_active"):
            log.info("Unknown sender %s ignored", mask(inbound.from_number))
            await self.repo.log_activity(None, "unknown_sender_ignored", None,
                                         {"from": inbound.from_number, "wa_message_id": inbound.wa_message_id})
            return "ignored", None

        if inbound.group_id:
            if not self.s.groups_enabled:
                return "ignored", None
            cfg = await self.repo.get_group_config(inbound.group_id)
            if not cfg or not cfg.get("tasks_enabled"):
                # Not an authorized task group (e.g. a restaurant group): never run the task workflow.
                await self.repo.log_activity(None, "group_rejected_not_authorized", sender["id"],
                                             {"group_id": inbound.group_id, "wa_message_id": inbound.wa_message_id,
                                              "known_group": bool(cfg)})
                log.info("Message from non-authorized group %s ignored", inbound.group_id)
                return "ignored", None

        completion = parse_completion(inbound)
        if completion is not None:
            task_id = await self._handle_completion(inbound, sender, completion)
            return "processed", task_id

        start = parse_start(inbound)
        if start is not None:
            task_id = await self._handle_start(inbound, sender, start)
            return "processed", task_id

        is_leader = sender["role"] in LEADER_ROLES
        if inbound.msg_type == "text" and is_leader and not self.s.whatsapp_task_creation:
            # Tasks are created in the web app now; point leaders there instead of parsing the message.
            if looks_like_assignment_attempt(inbound.text):
                await self._reply(inbound, M.create_in_web_app(self.s.public_app_url))
                return "processed", None
            return await self._unknown_command(inbound)
        if inbound.msg_type == "text" and is_leader:
            parser = self.group_parser if inbound.group_id else self.direct_parser
            assignment = parser.parse_assignment(inbound, await self.repo.get_directory())
            if assignment is not None:
                task_id = await self._handle_assignment(inbound, sender, assignment)
                return "processed", task_id
            if looks_like_assignment_attempt(inbound.text):
                await self._reply(inbound, M.assign_help())
                return "processed", None
            return await self._unknown_command(inbound)

        if inbound.msg_type == "text" and looks_like_assignment_attempt(inbound.text):
            await self.repo.log_activity(None, "assignment_rejected_unauthorized", sender["id"],
                                         {"wa_message_id": inbound.wa_message_id})
            await self._reply(inbound, M.unauthorized_assign())
            return "processed", None
        return await self._unknown_command(inbound)

    async def _unknown_command(self, inbound: Inbound) -> tuple[str, str | None]:
        """Text we don't understand (direct chat only): explain the two replies."""
        if inbound.msg_type != "text" or not inbound.text or inbound.group_id:
            return "ignored", None
        await self._reply(inbound, M.employee_help())
        return "processed", None

    # ================================================================ task creation
    async def _handle_assignment(self, inbound: Inbound, sender: dict, a) -> str | None:
        if not a.assignee_ids:
            await self._reply(inbound, M.unknown_employee(a.unresolved))
            return None
        if not a.task_text:
            await self._reply(inbound, M.empty_task_text())
            return None

        created: list[dict] = []
        for assignee_id in a.assignee_ids:
            res = await self.repo.create_task(
                assigned_by=sender["id"], assigned_to=assignee_id, task_text=a.task_text,
                source_message_id=inbound.wa_message_id,
                channel="group" if inbound.group_id else "direct", group_id=inbound.group_id)
            if res.get("created"):
                created.append(res["task"])
                await self.notifier.send_now(res["notification_id"])   # Stage 2: instant notification
            elif res.get("error"):
                log.warning("create_task refused: %s", res["error"])

        if created and self.s.tl_confirmation:
            await self._reply(inbound, M.tl_confirmation(created, a.unresolved, self.s.thresholds))
        return created[0]["id"] if created else None

    # ================================================================ completion
    async def _handle_completion(self, inbound: Inbound, sender: dict, c: Completion) -> str | None:
        if c.task_id:
            return await self._complete(inbound, sender, c.task_id, None)

        if c.refs:
            last = None
            for ref in c.refs:
                task = await self.repo.get_task_by_ref(ref)
                if not task:
                    await self._reply(inbound, M.task_not_found(ref))
                    continue
                last = await self._complete(inbound, sender, task["id"], task) or last
            return last

        open_tasks = await self.repo.get_open_tasks(sender["id"])
        if not open_tasks:
            await self._reply(inbound, M.no_pending_tasks())
            return None
        if len(open_tasks) == 1:
            return await self._complete(inbound, sender, open_tasks[0]["id"], open_tasks[0])

        # Several pending tasks: never complete all of them. Ask which one.
        await self.repo.log_activity(None, "completion_disambiguation_sent", sender["id"],
                                     {"open_tasks": [t["short_ref"] for t in open_tasks]})
        rows = [(f"done:{t['id']}", t["short_ref"], t["task_text"]) for t in open_tasks[:10]]
        result = await self.wa.send_list(inbound.from_number, M.disambiguation_body(open_tasks),
                                         "Choose task", rows, header="Which task is done?")
        if not result.ok:
            await self._reply(inbound, M.disambiguation_text(open_tasks))
        return None

    # ================================================================ IN PROGRESS
    async def _handle_start(self, inbound: Inbound, sender: dict, w: StartWork) -> str | None:
        if w.task_id:
            return await self._start(inbound, sender, w.task_id, None)
        if w.refs:
            last = None
            for ref in w.refs:
                task = await self.repo.get_task_by_ref(ref)
                if not task:
                    await self._reply(inbound, M.task_not_found(ref))
                    continue
                last = await self._start(inbound, sender, task["id"], task) or last
            return last

        open_tasks = await self.repo.get_open_tasks(sender["id"])
        not_started = [t for t in open_tasks if t.get("progress") != "in_progress"]
        if not not_started:
            await self._reply(inbound, M.no_tasks_to_start(open_tasks))
            return None
        if len(not_started) == 1:
            return await self._start(inbound, sender, not_started[0]["id"], not_started[0])

        await self.repo.log_activity(None, "start_disambiguation_sent", sender["id"],
                                     {"open_tasks": [t["short_ref"] for t in not_started]})
        rows = [(f"start:{t['id']}", t["short_ref"], t.get("title") or t["task_text"]) for t in not_started[:10]]
        result = await self.wa.send_list(inbound.from_number, M.start_disambiguation_body(not_started),
                                         "Choose task", rows, header="Which task are you starting?")
        if not result.ok:
            await self._reply(inbound, M.start_disambiguation_text(not_started))
        return None

    async def _start(self, inbound: Inbound, sender: dict, task_id: str, task: dict | None) -> str | None:
        res = await self.repo.start_task(task_id, sender["id"], inbound.wa_message_id)
        result, t = res.get("result"), res.get("task") or task or {}
        ref = t.get("short_ref", "this task")
        if result == "started":
            await self._reply(inbound, M.started_ack(sender["name"], ref, t.get("title") or t.get("task_text") or "-"))
            return task_id
        if result == "already_in_progress":
            await self._reply(inbound, M.already_in_progress(ref))
        elif result == "unauthorized":
            await self._reply(inbound, M.unauthorized_complete(ref, (t.get("assignee") or {}).get("name", "someone else")))
        elif result == "already_completed":
            await self._reply(inbound, M.already_completed(ref))
        elif result == "cancelled":
            await self._reply(inbound, M.task_cancelled(ref))
        else:
            await self._reply(inbound, M.task_not_found(ref))
        return None

    async def _complete(self, inbound: Inbound, sender: dict, task_id: str, task: dict | None) -> str | None:
        res = await self.repo.complete_task(task_id, sender["id"], inbound.wa_message_id)
        result, t = res.get("result"), res.get("task") or task or {}
        ref = t.get("short_ref", "this task")
        if result == "completed":
            if res.get("ack_notification_id"):
                await self.notifier.send_now(res["ack_notification_id"])
            for nid in res.get("completion_notice_ids") or []:      # creator + reporting manager
                await self.notifier.send_now(nid)
            return task_id
        if result == "unauthorized":
            await self._reply(inbound, M.unauthorized_complete(ref, (t.get("assignee") or {}).get("name", "someone else")))
        elif result == "already_completed":
            await self._reply(inbound, M.already_completed(ref))
        elif result == "cancelled":
            await self._reply(inbound, M.task_cancelled(ref))
        elif result == "not_found":
            await self._reply(inbound, M.task_not_found(ref))
        return None

    # ================================================================ replies
    async def _reply(self, inbound: Inbound, text: str) -> None:
        """Free-form reply: always inside the 24h window because the person just messaged us."""
        if inbound.group_id and self.s.groups_enabled:
            result = await self.wa.send_group_text(inbound.group_id, text)
        else:
            result = await self.wa.send_text(inbound.from_number, text)
        if not result.ok:
            log.warning("Reply to %s failed: %s", mask(inbound.from_number), result.error)
