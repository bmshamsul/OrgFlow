# Test cases: attendance rules, day outcomes and explanations (delivery 1)

PO decisions of 2026-12-24 10:05 and 10:23 (`docs/planning/decision-register.md`). This delivery covers the **rules**, how a day is
**classified**, and **explanations**. It does not change pay by itself: Payroll receives the counts (`late_count`, `half_days`, `absent_unapproved_days`) and applies them only through the company's own rules, which are off by default (delivery 2, test cases section J of `test-cases-phase-3-payroll.md`, Settings → Payroll → Attendance effects).

Accounts are the ZOJE demo accounts in `docs/testing/test-accounts.md` (all `@zoje.test`, passwords in the PO's environment file).
Time zone Asia/Dhaka, weekly off Friday and Saturday, default shift **General 09:00 to 18:00**.

## The rules in one place

| Item | Default | Meaning |
|---|---|---|
| On time for | 10 minutes | An arrival up to 09:10 is on time |
| Late band ends after | 30 minutes | Shown as the end of the late band (09:30); changes nothing else |
| Very late after | 60 minutes | An arrival after 10:00 is very late |
| Early leave before the end | 30 minutes | Leaving before 17:30 is an early leave |
| Time to explain | end of the next month | Or a number of days after the day |
| Explanation needed for | very late and early leave (each on or off) | |

| What happened | Day shows | Counts as |
|---|---|---|
| Arrived by 09:10, left at 17:30 or later | On time | Normal day |
| Arrived 09:11 to 10:00 | Late | Counts as late |
| Arrived after 10:00 | Very late | Waiting for an explanation, then half a day if not explained or rejected; Counts as late when accepted |
| Left before 17:30 | Left early | Waiting for an explanation, then half a day; Normal day when accepted |
| Very late and left early | Very late and left early | Counts as absent when neither is accepted, half a day when one is, Counts as late when both are |
| No check-in, no leave, a working day | Absent, no leave | Counts as absent |
| Holiday, weekly off, approved leave | the day's own name | not graded |

Waiting for an explanation turns into half a day (or absent) **after the last day to explain**, or at once when the explanation is rejected.

## Setup for an existing database

1. `ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py migrate` (attendance `0004_attendance_policy`: the old "late after"
   becomes the grace, the new bands are added in order, new tables).
2. Sign in as `owner`, Administration > Modules: Attendance on. Feature "Explanations of late arrival and early leave" is on by default.
3. Days to test on a **test database only**. Run this from `backend/` with `ORGFLOW_ENV=development` (it refuses to run elsewhere).
   It writes five past working days (Sunday to Thursday) of `store` (Kamrul Islam, reports to `warehouse`) and removes nothing:

```
uv run python manage.py shell -c "
import datetime as dt
from django.conf import settings
assert settings.ORGFLOW_ENV in ('development', 'test')
from orgflow.modules.accounts.models import User
from orgflow.modules.attendance import timeutil
from orgflow.modules.attendance.models import AttendanceRecord
person = User.objects.get(email='store@zoje.test').employee
off = timeutil.weekly_off_indexes()
days, d = [], timeutil.today()
while len(days) < 5:
    d -= dt.timedelta(days=1)
    if d.weekday() not in off: days.append(d)
plan = [('09:05','18:00'), ('09:30','18:00'), ('10:30','18:00'), ('09:00','16:00'), ('10:30','16:00')]
for day, (a, b) in zip(days, plan):
    s, e = (timeutil.at_local(day, dt.time.fromisoformat(x)) for x in (a, b))
    AttendanceRecord.objects.get_or_create(employee=person, work_date=day, defaults=dict(check_in_at=s, check_out_at=e, source='mobile', received_at=s, out_received_at=e))
    print(day, a, b)
"
```

   The five days, newest first, are: **D1** on time (09:05 to 18:00), **D2** late (09:30), **D3** very late (10:30 to 18:00),
   **D4** early leave (09:00 to 16:00), **D5** both (10:30 to 16:00). Write down the dates the command prints.

## A. The rules (`hr.head`, who holds Attendance settings)

| # | Steps | Expected |
|---|---|---|
| A1 | Sign in as `hr.head`. Attendance settings > tab **Late and early leave** | A card "Company rules" with 10, 30, 60, 30 minutes, "Until the end of the next month" and both explanation switches on. A card "Shift General" that says it uses the company rules |
| A2 | Read the example under "How a day with this shift is counted" | "Shift 09:00: on time until 09:10, late until 10:00, after 10:00 half a day unless explained." and "Leaving before 17:30 is an early leave" |
| A3 | Change "On time for" to 15 (do not save) | The example now says on time until 09:15 |
| A4 | Set "On time for" to 40 and Save | The server refuses (grace, late band and very late must grow in that order); nothing is saved |
| A5 | Set 15 and Save | "Rules saved". Reload: 15 stays. The Settings tab no longer has "Late after" or "Left early before" |
| A6 | In the card of shift General switch off "Use the company rules", set "Very late after" 90, Save | The example for the shift says late until 10:30. The company card still says 10:00 |
| A7 | Switch "Use the company rules" back on and Save | The shift card follows the company rules again |
| A8 | Time to explain: choose "A number of days after the day", 5 days, Save | The example says people can explain for 5 days after the day. Put it back to the end of the next month afterwards |
| A9 | Switch off "Early leaves need an explanation", Save | The example adds that explanations are not required for some of these. Switch it on again |
| A10 | Sign in as `service.engineer` and open `/attendance/settings` | "Page not found". The API answers 403 for `GET /api/v1/attendance/policy` |
| A11 | `admin` (Administrator) opens Attendance settings | Not offered. Attendance is not an Administrator right |

## B. Days of one person (`store`)

| # | Steps | Expected |
|---|---|---|
| B1 | Sign in as `store`, My attendance, pick D1 | Status Present, no rule note |
| B2 | Pick D2 | A note with "Late", "Counts as late" and "Arrived 30 minutes after the shift started." No Explain button |
| B3 | Pick D3 | "Very late", "Waiting for an explanation", "Arrived 90 minutes after the shift started.", "You can explain until ... (end of next month)" and the button **Explain late arrival**. The calendar cell says Explain |
| B4 | Pick D4 | "Left early", "Left 120 minutes before the shift ended." and **Explain early leave** |
| B5 | Pick D5 | "Very late and left early" with both buttons |
| B6 | Pick a Friday or Saturday | Day off, no rule note |
| B7 | Pick a day with no record (a working day in the past) | Absent, no leave, "Counts as absent" is not shown (the status is Absent) |
| B8 | The summary above the calendar | Unchanged numbers (present, late, absent, on leave) |

## C. Explanations

| # | Steps | Expected |
|---|---|---|
| C1 | As `store`, D3: Explain late arrival, leave the reason empty | The Send button stays off |
| C2 | Type a reason, optionally attach a file, Send | "Explanation sent". The day shows "Explanation of late arrival: Waiting for approval" and no Explain button |
| C3 | Sign in as `warehouse`, Approvals | A request "Explanation of late arrival from Kamrul Islam" with the day, what was recorded, the reason, the file and "Could be sent until" |
| C4 | Approve it | Request approved |
| C5 | As `store`, D3 | "Counts as late", "Explanation of late arrival: Accepted". Day status Late |
| C6 | As `store`, D4: explain the early leave. As `warehouse` reject it with a comment | `store` sees "Not accepted" with the comment, **Half day** at once, and cannot send another explanation for D4 |
| C7 | As `store`, D5: explain only the early leave; `warehouse` accepts it | The day shows Waiting for an explanation (the late arrival still has none) |
| C8 | Explain the late arrival of D5 and accept it | "Counts as late" |
| C9 | Send the same explanation twice (two tabs) | The second answers "You have already explained this." |
| C10 | `store` withdraws a waiting explanation from the approval request | The explanation is gone and can be sent again |
| C11 | As `service.engineer` try to explain a day with nothing to explain (API `POST /api/v1/attendance/me/explanations`) | 400, code NOT_NEEDED |
| C12 | `store` sends an explanation for D3 while `warehouse` is on approved leave | The request goes to the next person up the reporting line (the chain of command of approvals) |

## D. Deadlines and the expiry job

| # | Steps | Expected |
|---|---|---|
| D1 | As `hr.head` set the time to explain to 1 day. Do not touch D3 (not yet explained) | D3 changes at once from "Waiting for an explanation" to "Half day"; Explain is gone; sending says "The time to explain this day has passed." |
| D2 | `store` has a waiting explanation for a day whose deadline has passed. Run `uv run python manage.py shell -c "from orgflow.modules.attendance import explanations; print(explanations.expire_overdue())"` | Prints 1. The explanation shows "Not decided in time", the approval request is closed, `store` gets a notification "Your explanation of ... was not decided in time", the day is **Half day** |
| D3 | Put the deadline back to the end of next month | Days not yet past their deadline return to Waiting for an explanation (an expired one stays expired) |

## E. Notifications

| # | Steps | Expected |
|---|---|---|
| E1 | `uv run python manage.py shell -c "from orgflow.modules.attendance import explanations; print(explanations.send_prompts(days_back=10))"` | Prints the number sent. `store` has "Please explain your late arrival on <date>" for D3 and D5 and "Please explain your early leave on <date>" for D4 and D5 (the days still open) |
| E2 | Run it again | Prints 0: each day and kind is asked once |
| E3 | `warehouse` accepts or rejects an explanation | Only `store` gets the outcome ("Request approved" or "Request rejected"). Nobody else (not `warehouse`, not `country.manager`, not `hr.head`) gets a notification about the decision |
| E4 | A push message (phone, if push is set up) | Carries the notification title as for other notifications |

## F. Who sees what

| # | Account | Steps | Expected |
|---|---|---|---|
| F1 | `warehouse` | Team attendance > tab **Explanations**, status Waiting | `store`'s waiting explanations with the reason and a link "Open the request" |
| F2 | `warehouse` | Team attendance board, the day of D3 (choose the date) | `store`'s row shows "Very late" and the outcome |
| F3 | `service.engineer` | Team attendance is not in the menu (no one below him). Open `/attendance/team?tab=explanations` | Only his own explanations (the Employee level holds the attendance view right for himself only) |
| F4 | `store` | `GET /api/v1/attendance/explanations` | 200 with his own explanations only, never `warehouse`'s or anyone else's |
| F5 | `country.manager` | Explanations tab | Dhaka Office people: `store` appears (branch scope) |
| F6 | `chairman` | Explanations tab | Everyone's explanations (organization scope) |
| F7 | `admin` | `GET /api/v1/attendance/explanations`, `GET /api/v1/attendance/me/explanations` | 403, and an empty own list (no employee record): no business data |
| F8 | `owner` | The same pages | Everything the other accounts see |
| F9 | Switch the feature "Explanations" off (Administration > Modules) | `store`: no Explain buttons; `GET /api/v1/attendance/me/explanations` answers 403 | Days still show their class, but nothing can be sent |

## G. Counts handed to Payroll (no pay effect yet)

| # | Steps | Expected |
|---|---|---|
| G1 | With the days above and D3 accepted, D4 rejected, D5 unexplained after its deadline: `uv run python manage.py shell -c "import datetime as dt; from orgflow.modules.accounts.models import User; from orgflow.modules.attendance import payroll_source as p, timeutil; e = User.objects.get(email='store@zoje.test').employee; t = timeutil.today(); print(p.month_values([e.pk], t - dt.timedelta(days=30), t))"` | `late_count` includes D2 and D3 (late, and very late with an accepted explanation), `half_days` D4, `policy_absent_days` D5, `absent_unapproved_days` the working days without a record |
| G2 | Payroll > Attendance inputs for the month | The numbers payroll already showed (present, absent, late) are unchanged in meaning; nothing is deducted for half days |

## H. Android (`store`)

| # | Steps | Expected |
|---|---|---|
| H1 | Me > Attendance > My attendance, pick D3 | The same note as on the web: "Very late", the outcome, minutes and "You can explain until ..." and the button "Explain late arrival" |
| H2 | Press it | The Explain screen "Explain late arrival on ..." with a reason field and "A document (optional)". Send with an empty reason | "Say what happened." |
| H3 | Write a reason, optionally add a file from Files or Gallery, Send | "Explanation sent for approval." and back on the month |
| H4 | `warehouse` on the phone: Approvals | The request appears like any other; approve it |
| H5 | `store`: D3 again | "Explanation of late arrival: Accepted", "Counts as late", no Explain button |
| H6 | A day whose explanation was rejected | "Not accepted" with the manager's comment |

## I. Migration (developers)

| # | Steps | Expected |
|---|---|---|
| I1 | On a copy of an installation that had "Late after 20" set, run the migration | Grace 20, late band to 30 (kept in order), very late 60, early leave unchanged; `late_after_minutes` in the API still answers (same value as the grace) |
| I2 | A copy where "Late after" was 90 | Grace, late band and very late are all 90 (the order is kept) |
| I3 | `uv run pytest backend/tests/test_attendance_policy.py` | All pass, including the migration test |
