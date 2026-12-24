# Message copy & WhatsApp templates

Source of truth: `backend/app/messages.py`. JSON for submission: `backend/whatsapp_templates/whatsapp_templates.json`
(regenerate with `cd backend; python -m scripts.templates export`).

## Delivery rules

| Message | To | Free-form or template |
|---|---|---|
| Assignment | Employee | Template `task_assignment_v1`; free-form if the employee messaged in the last 24h |
| Reminder 1 / 2 | Employee | Template `task_reminder_v2`; free-form inside the window |
| Final reminder | Employee | Template `task_final_reminder_v2`; free-form inside the window |
| Escalation | Team leader | Free-form if the TL messaged in the last 24h (usual: they created the task), else template `task_escalation_v1` |
| TL task-created confirmation | Team leader | Free-form (reply to their message) |
| Completion confirmation | Whoever sent Done | Free-form (reply) |
| “Which task?” prompt | Employee | Interactive list, free-form (reply); text fallback |
| Unauthorized / not found / help | Sender | Free-form (reply) |
| Unknown sender | — | No reply (logged only) |

## Templates to create (Category: Utility · Language: English `en`)

### task_assignment_v1
```
Hi {{1}}, a new task has been assigned by {{2}}.

Task: {{3}}
Ref: {{4}}

Reply Done when completed.
```
Samples: `Ravi` · `Arun` · `Create beta report` · `T-0142`

### task_reminder_v2
```
Task update: the task assigned to you is still open. This is reminder {{1}}.

Task: {{2}}
Ref: {{3}}

Reply Done once it is completed.
```
Samples: `1` · `Create beta report` · `T-0142`

### task_final_reminder_v2
```
Task update: the task assigned to you is still open and is now overdue. This is the final reminder.

Task: {{1}}
Ref: {{2}}

Reply Done once it is completed.
```
Samples: `Create beta report` · `T-0142`

### task_escalation_v1
```
Task Escalation Alert! Task assigned to {{1}} has not been completed within 4 hours.

Task: {{2}} ({{3}})
Assigned at: {{4}}

Please connect with {{5}} and resolve any issues.
```
Samples: `Ravi` · `Create beta report` · `T-0142` · `03 Dec 2026, 10:15 AM IST` · `Ravi`

If Meta rejects or re-categorises a template: keep the wording transactional (no offers or
promotional words), then submit a new version with a new name (`…_v2`) and update `TEMPLATES` in
`backend/app/messages.py`.

## Free-form copy

- TL confirmation: `✅ Task created` / `• T-0142 → Ravi: Create beta report` / `Reminders at 1h, 2h, 3h. Escalation to you at 4h if still pending.`
- Completion: `Task completed successfully. Thank you!` + `T-0142: Create beta report`
- Several tasks: `You have 2 pending tasks. Which one did you complete?` + list button **Choose task**
- Unauthorized completion: `⛔ You can't close T-0142: it's assigned to Ravi.`
- Employee tries to assign: `Only team leaders can assign tasks. …`
- Unknown employee: `⚠️ I couldn't find @Suresh in the team list. …`
- Ref not found: `⚠️ No task found with reference T-9999. …`
- Already completed: `ℹ️ T-0142 is already completed.`
- No pending tasks: `You have no pending tasks. 👍`
- TL help: `To assign a task, send: TASK @Ravi Create beta report …`

## Accepted commands

| Who | Message | Result |
|---|---|---|
| TL/admin | `TASK @Ravi Create beta report` · `@Ravi Create beta report` · `Please create beta report @Ravi` · `/task 9198XXXXXXXX Create beta report` · `@Ravi @Priya …` | Task(s) created |
| Anyone | `Done` / `Completed` / `Task done ✅` | Completes the sender's only pending task, or shows the list |
| Assignee, assigner, assignee's TL, admin | `Done T-0142` · `Completed 142` · `Done T-0001, T-0002` | Completes those tasks |
